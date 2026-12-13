// The game's shaders (GLSL 3.30 with std140 uniform blocks, #include <namespace:file.glsl>, and the shader defines of a
// pipeline) turned into GLSL ES 3.00 for WebGL 2: includes in place (each once), the uniform blocks as plain uniforms (their
// members' names kept, so the drawing code sets each by name), no layout locations (attributes are bound by name), the
// defines after the version line. GLSL ES has none of desktop GLSL's quiet conversions from int to float: with
// `relaxInts` the integer vectors become float ones (a block position, a texture size, an attribute of light
// coordinates), which is what the game's own shaders need, and what most shaders made from them need.

export interface GlslTranslation { src: string; blocks: Map<string, string[]> }
const ns = (id: string) => (id.includes(':') ? id : 'minecraft:' + id);

/** the arguments of a call whose name ends at `open` (the index of its '('): their spans, and the index of its ')' */
function callArgs(s: string, open: number): { args: [number, number][]; close: number } | null {
  let depth = 0, start = open + 1; const args: [number, number][] = [];
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === '(') depth++;
    else if (c === ')') { depth--; if (depth === 0) { args.push([start, i]); return { args, close: i }; } }
    else if (c === ',' && depth === 1) { args.push([start, i]); start = i + 1; }
  }
  return null;
}
/** each call of `name`: its arguments rewritten by `f` (the calls inside first) */
function rewriteCalls(s: string, name: string, f: (args: string[]) => string): string {
  const re = new RegExp('\\b' + name + '\\s*\\(', 'g');
  let out = '', last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const open = m.index + m[0].length - 1, call = callArgs(s, open); if (!call) break;
    const args = call.args.map(([a, b]) => rewriteCalls(s.slice(a, b), name, f));
    out += s.slice(last, m.index) + f(args);
    last = call.close + 1; re.lastIndex = last;
  }
  return out + s.slice(last);
}

/** the definitions of functions that, with their integer vectors made float, have the very signature of another: left out */
function dropRelaxedOverloads(src: string): string {
  const head = /\b(\w+)\s+(\w+)\s*\(([^()]*)\)\s*\{/g, defs: { start: number; end: number; key: string; ints: boolean }[] = [];
  let m: RegExpExecArray | null;
  while ((m = head.exec(src))) {
    if (/^(if|for|while|switch|return|else)$/.test(m[1]) || /^(if|for|while|switch)$/.test(m[2])) continue;
    // the body: to its closing brace
    let depth = 0, i = m.index + m[0].length - 1;
    for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) break; }
    const params = m[3].split(',').map((p) => p.trim().replace(/\s+\w+$/, '').replace(/\b(in|const|highp|mediump|lowp)\s+/g, '')).join(',');
    defs.push({ start: m.index, end: i + 1, key: m[2] + '(' + params.replace(/\b[iu]vec([234])\b/g, 'vec$1') + ')', ints: /\b[iu]vec[234]\b/.test(params) });
    head.lastIndex = i + 1;
  }
  const drop = defs.filter((d) => d.ints && defs.some((o) => o !== d && !o.ints && o.key === d.key));
  for (const d of drop.sort((a, b) => b.start - a.start)) src = src.slice(0, d.start) + src.slice(d.end);
  return src;
}

export function translateGlsl(src: string, includes: Record<string, string>, defines: Record<string, string | number> = {}, relaxInts = false): GlslTranslation {
  const blocks = new Map<string, string[]>(), seen = new Set<string>();
  // #include <id> (and #moj_import, as packs for older versions write it), each file once
  const expand = (text: string, depth: number): string => text.replace(/#\s*(?:include|moj_import)\s*[<"]([^>"]+)[>"]/g, (_, id: string) => {
    const k = ns(id.trim()); if (seen.has(k) || depth > 16) return ''; seen.add(k);
    return expand(includes[k] ?? '', depth + 1);
  });
  src = expand(src, 0);
  src = src.replace(/#version[^\n]*\n/g, '').replace(/#extension[^\n]*\n/g, '');
  src = src.replace(/layout\s*\(\s*std140\s*\)\s*uniform\s+(\w+)\s*\{([^}]*)\}\s*;/g, (_, name: string, body: string) => {
    const members: string[] = [], decls: string[] = [];
    for (const d of body.split(';').map((x) => x.trim()).filter(Boolean)) { const m = /(\w+)\s*(\[\s*\d+\s*\])?$/.exec(d); if (m) members.push(m[1]); decls.push('uniform ' + d + ';'); }
    blocks.set(name, members);
    return decls.join('\n');
  });
  src = src.replace(/layout\s*\(\s*location\s*=\s*\d+\s*\)\s*/g, '').replace(/\bgl_VertexIndex\b/g, 'gl_VertexID');
  if (relaxInts) {
    // (a function with an integer vector overload beside a float one, as sample_lightmap has since 26.4, would be defined
    // twice once the integers are floats: the integer one goes)
    src = dropRelaxedOverloads(src);
    src = src.replace(/\b[iu]vec([234])\b/g, 'vec$1');
    // (what has to stay integer: the texel a texelFetch takes, and textureSize's answer used as floats)
    src = rewriteCalls(src, 'texelFetch', (a) => 'texelFetch(' + a.map((x, i) => (i === 1 ? 'ivec2(' + x + ')' : x)).join(',') + ')');
    src = rewriteCalls(src, 'textureSize', (a) => 'vec2(textureSize(' + a.join(',') + '))');
  }
  const defs = Object.entries(defines).map(([k, v]) => '#define ' + k + (v === '' ? '' : ' ' + v)).join('\n');
  return { src: '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\n' + (defs ? defs + '\n' : '') + src, blocks };
}

/** a program from two translated shaders, with its attributes at the locations given (null, and a warning, when it fails) */
export function linkProgram(gl: WebGL2RenderingContext, vs: string, fs: string, attribs: Record<string, number>, label: string): WebGLProgram | null {
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn(label, type === gl.VERTEX_SHADER ? 'vertex shader' : 'fragment shader', gl.getShaderInfoLog(s)); gl.deleteShader(s); return null; }
    return s;
  };
  const v = sh(gl.VERTEX_SHADER, vs), f = v ? sh(gl.FRAGMENT_SHADER, fs) : null;
  if (!v || !f) { if (v) gl.deleteShader(v); return null; }
  const p = gl.createProgram()!; gl.attachShader(p, v); gl.attachShader(p, f);
  for (const [name, loc] of Object.entries(attribs)) gl.bindAttribLocation(p, loc, name);
  gl.linkProgram(p); gl.deleteShader(v); gl.deleteShader(f);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn(label, gl.getProgramInfoLog(p)); gl.deleteProgram(p); return null; }
  return p;
}
