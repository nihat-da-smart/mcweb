// WebGL2 renderer: terrain (solid/cutout + translucent), sky (disc, sunrise, sun, moon, stars), fog, block outline.
import { res, entityUrl, dynamicTextures } from './resourcepacks';
import { PostEffects } from './postchain';
import { translateGlsl, linkProgram } from './glsl';
import { aabbVisible, frustumPlanes, invert, mul, perspective, program, rotX, rotY, rotZ, scale, translate, uniforms, viewRot, Mat, ident } from './gl';
import { EntityBatch, CULL, DECAL, SHADOW, SWIRL, PARTICLE, END_PORTAL, END_GATEWAY, RAYS, SEE_THROUGH, NAME, GLINT, WATER_MASK, OV_HURT, OV_WHITE } from './geom';
import type { Chunk, MeshSink } from './world';
import { Atlas, type AtlasImage } from './atlas';
import type { AssetsJson } from '../shared/models';
import { Env, MOON_PHASES } from './env';
import { LegacyRandom } from '../gen/random';
import { Clouds } from './clouds';
import { DynBatch } from './dynamic';

const STRIDE = 28;
/** a program of a resource pack's shaders, and where its uniforms are */
interface PackProgram { p: WebGLProgram; loc: Record<string, WebGLUniformLocation | null> }
/** what the game's terrain shaders read: Projection, TerrainUniform, Fog, Globals, ChunkSection and the samplers */
const PACK_TERRAIN_UNIFORMS = ['ProjMat', 'ModelViewMat', 'TextureSize', 'FogColor', 'FogEnvironmentalStart', 'FogEnvironmentalEnd', 'FogRenderDistanceStart', 'FogRenderDistanceEnd', 'FogSkyEnd', 'FogCloudsEnd', 'CameraBlockPos', 'GlintAlpha', 'CameraOffset', 'GameTime', 'ScreenSize', 'MenuBlurRadius', 'UseRgss', 'ChunkPosition', 'ChunkVisibility', 'Sampler0', 'Sampler2', 'SkySampler'];
/**
 * The terrain's vertex shader as WebGL can run it: 26.4's reads the chunks' packed vertices out of a texture buffer
 * (decodeVertex from TerrainVertexBuffer), which WebGL 2 has not, so a pack's fragment shader is given 26.3's, from the
 * vertex attributes, with the same outputs and 26.4's light coordinate (sample_lightmap with the coordinate over 255)
 */
const packTerrainVs = (lightOver255: boolean) => `#version 330
#include <minecraft:fog.glsl>
#include <minecraft:globals.glsl>
#include <minecraft:projection.glsl>
#include <minecraft:sample_lightmap.glsl>
#include <minecraft:terrainglobals.glsl>
#include <minecraft:chunksection.glsl>
layout(location = 0) in vec3 Position;
layout(location = 1) in vec4 Color;
layout(location = 2) in vec2 UV0;
layout(location = 3) in ivec2 UV2;
uniform sampler2D Sampler2;
layout(location = 0) out float sphericalVertexDistance;
layout(location = 1) out float cylindricalVertexDistance;
layout(location = 2) out vec4 vertexColor;
layout(location = 3) out vec2 texCoord0;
layout(location = 4) out float chunkVisibility;
void main() {
    vec3 pos = Position + (ChunkPosition - CameraBlockPos) + CameraOffset;
    gl_Position = ProjMat * ModelViewMat * vec4(pos, 1.0);
    sphericalVertexDistance = fog_spherical_distance(pos);
    cylindricalVertexDistance = fog_cylindrical_distance(pos);
    vertexColor = Color * sample_lightmap(Sampler2, ${lightOver255 ? 'vec2(UV2) / 255.0' : 'UV2'});
    texCoord0 = UV0;
    const float chunkFullyVisibleRange = 16.0;
    float dist = length(pos);
    chunkVisibility = mix(1.0, ChunkVisibility, clamp((dist - chunkFullyVisibleRange) / chunkFullyVisibleRange, 0.0, 1.0));
}`;
export class GLMesh {
  constructor(private gl: WebGL2RenderingContext, public vao: WebGLVertexArrayObject, public buf: WebGLBuffer, public count: number) {}
  free() { this.gl.deleteVertexArray(this.vao); this.gl.deleteBuffer(this.buf); }
}
const FOG = `
uniform vec4 uFogColor; uniform vec4 uFog; // envStart, envEnd, rdStart, rdEnd
float linFog(float d, float s, float e) { return d <= s ? 0.0 : (d >= e ? 1.0 : (d - s) / (e - s)); }
vec3 applyFog(vec3 c, float sph, float cyl) { float f = max(linFog(sph, uFog.x, uFog.y), linFog(cyl, uFog.z, uFog.w)); return mix(c, uFogColor.rgb, f * uFogColor.a); }`;
const TERRAIN_VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec2 aUV; layout(location=2) in vec4 aColor; layout(location=3) in vec2 aLight;
uniform mat4 uProj; uniform mat4 uView; uniform vec3 uOffset; uniform sampler2D uLightmap; uniform vec4 uOverlay; uniform float uChunkVis;
out vec2 vUV; out vec4 vColor; out vec3 vAdd; out float vSph; out float vCyl; out float vVis;
void main() {
  vec3 pos = aPos + uOffset;
  gl_Position = uProj * uView * vec4(pos, 1.0);
  vSph = length(pos); vCyl = max(length(pos.xz), abs(pos.y));
  // terrain.vsh: a chunk fading in is whole within 16 blocks, and as faded as it is from 32 on
  vVis = mix(1.0, uChunkVis, clamp((vSph - 16.0) / 16.0, 0.0, 1.0));
  // (sample_lightmap.glsl, 26.4: the light coordinate over 255)
  vec2 lm = clamp(aLight / 255.0 + 0.5 / 16.0, vec2(0.5 / 16.0), vec2(15.5 / 16.0));
  vec4 lc = texture(uLightmap, lm);
  // entity.fsh: mix(overlay.rgb, texture * colour, overlay.a) and then the light map; uOverlay.a is the share of the overlay
  vColor = aColor * lc; vColor.rgb *= 1.0 - uOverlay.a; vAdd = uOverlay.rgb * uOverlay.a * lc.rgb;
  vUV = aUV;
}`;
const TERRAIN_FS = `#version 300 es
precision highp float;
uniform sampler2D uAtlas; uniform float uCutout; uniform sampler2D uMask; uniform float uDissolve; uniform float uSolidLeaves;
/** (26.4) the chunks drawn with improved fog (1), and the sky drawn behind them (SkySampler) */
uniform int uImprovedFog; uniform sampler2D uSky;
/** the chunks' sampling (texture_sampling.glsl): 0 the texture as it is (everything else drawn with this), 1 sampleNearest, 2 sampleRGSS; the atlas's size */
uniform int uSampling; uniform vec2 uTexSize;
in vec2 vUV; in vec4 vColor; in vec3 vAdd; in float vSph; in float vCyl; in float vVis; out vec4 o;
${FOG}
vec4 sampleNearest(vec2 uv, vec2 pixelSize, vec2 du, vec2 dv, vec2 texelScreenSize) {
  // the texture coordinate in texels and how far it is past the middle of its texel
  vec2 uvTexelCoords = uv / pixelSize;
  vec2 texelCenter = round(uvTexelCoords) - 0.5;
  vec2 texelOffset = uvTexelCoords - texelCenter;
  // closer to the middle as the texel is larger on the screen
  texelOffset = clamp((texelOffset - 0.5) * pixelSize / texelScreenSize + 0.5, 0.0, 1.0);
  return textureGrad(uAtlas, (texelCenter + texelOffset) * pixelSize, du, dv);
}
vec4 sampleNearest(vec2 uv, vec2 pixelSize) {
  vec2 du = dFdx(uv), dv = dFdy(uv);
  return sampleNearest(uv, pixelSize, du, dv, sqrt(du * du + dv * dv));
}
// Rotated Grid Super-Sampling
vec4 sampleRGSS(vec2 uv, vec2 pixelSize) {
  vec2 du = dFdx(uv), dv = dFdy(uv);
  vec2 texelScreenSize = sqrt(du * du + dv * dv);
  float maxTexelSize = max(texelScreenSize.x, texelScreenSize.y), minPixelSize = min(pixelSize.x, pixelSize.y);
  float blendFactor = smoothstep(minPixelSize, minPixelSize * 2.0, maxTexelSize);
  float duLength = length(du), dvLength = length(dv);
  float effectiveDerivative = sqrt(min(duLength, dvLength) * max(duLength, dvLength));
  float mipLevelExact = max(0.0, log2(effectiveDerivative / minPixelSize));
  float mipLevelLow = floor(mipLevelExact), mipLevelHigh = mipLevelLow + 1.0, mipBlend = fract(mipLevelExact);
  const vec2 offsets[4] = vec2[](vec2(0.125, 0.375), vec2(-0.125, -0.375), vec2(0.375, -0.125), vec2(-0.375, 0.125));
  vec4 low = vec4(0.0), high = vec4(0.0);
  for (int i = 0; i < 4; ++i) {
    vec2 sampleUV = uv + offsets[i] * pixelSize;
    low += textureLod(uAtlas, sampleUV, mipLevelLow);
    high += textureLod(uAtlas, sampleUV, mipLevelHigh);
  }
  vec4 rgssColor = mix(low * 0.25, high * 0.25, mipBlend);
  return mix(sampleNearest(uv, pixelSize, du, dv, texelScreenSize), rgssColor, blendFactor);
}
void main() {
  vec4 t = uSampling == 0 ? texture(uAtlas, vUV) : uSampling == 2 ? sampleRGSS(vUV, 1.0 / uTexSize) : sampleNearest(vUV, 1.0 / uTexSize), c = t * vColor;
  // entity.fsh with DISSOLVE (the dying dragon): the colour's alpha says how much is left of the mask, and is not translucency
  if (uDissolve > 0.5) { if (t.a < 0.1 || vColor.a < texture(uMask, vUV).a) discard; c = vec4(t.rgb * vColor.rgb, t.a); }
  // (the terrain's solid leaves, their vertices' alpha 254: drawn whole, ModelBlockRenderer.forceOpaque)
  else if (uSolidLeaves > 0.5 && vColor.a < 0.999) c.a = 1.0;
  else if (c.a < uCutout) discard;
  // terrain.fsh (26.4) with IMPROVED_FOG: the far terrain fades into the sky behind it, the fog's colour giving way to the sky
  // as the render distance's fog (or the last tenth of the environment's) sets in, and a chunk fading in comes out of the sky
  if (uImprovedFog == 1) {
    float env = linFog(vSph, uFog.x, uFog.y), rd = linFog(vCyl, uFog.z, uFog.w);
    float fogValue = max(env, rd), bgFog = max(smoothstep(0.9, 1.0, env), rd);
    vec3 col = c.rgb + vAdd;
    if (bgFog > 0.0 || vVis < 1.0) {
      vec3 bg = texelFetch(uSky, ivec2(gl_FragCoord.xy), 0).rgb;
      o = vec4(mix(bg, mix(col, mix(uFogColor.rgb, bg, bgFog), fogValue), vVis), c.a);
    } else o = vec4(mix(col, uFogColor.rgb, fogValue), c.a);
    return;
  }
  // terrain.fsh: a chunk fading in comes out of the fog's colour
  c = mix(vec4(uFogColor.rgb, uFogColor.a * c.a), c, vVis);
  o = vec4(applyFog(c.rgb + vAdd, vSph, vCyl), c.a);
}`;
/** rendertype_outline: the model's texture cut out, in one colour (white: no team) */
const OUTLINE_VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec2 aUV; layout(location=2) in vec4 aColor;
uniform mat4 uProj; uniform mat4 uView; out vec2 vUV; out vec3 vCol;
void main() { gl_Position = uProj * uView * vec4(aPos, 1.0); vUV = aUV; vCol = aColor.rgb; }`;
const OUTLINE_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex; in vec2 vUV; in vec3 vCol; out vec4 o;
void main() { if (texture(uTex, vUV).a < 0.1) discard; o = vec4(vCol, 1.0); }`;
/** core/screenquad: a quad over the target, with the texture coordinates of the target */
const SCREEN_VS = `#version 300 es
layout(location=0) in vec3 aPos; out vec2 texCoord;
void main() { gl_Position = vec4(aPos.xy, 0.0, 1.0); texCoord = aPos.xy * 0.5 + 0.5; }`;
/** post/entity_sobel: where the silhouette's alpha changes, its colour */
const SOBEL_FS = `#version 300 es
precision highp float;
uniform sampler2D uIn; uniform vec2 uInSize; uniform vec2 uDir; in vec2 texCoord; out vec4 fragColor;
void main() {
  vec2 oneTexel = 1.0 / uInSize;
  vec4 center = texture(uIn, texCoord), left = texture(uIn, texCoord - vec2(oneTexel.x, 0.0)), right = texture(uIn, texCoord + vec2(oneTexel.x, 0.0));
  vec4 up = texture(uIn, texCoord - vec2(0.0, oneTexel.y)), down = texture(uIn, texCoord + vec2(0.0, oneTexel.y));
  float total = clamp(abs(center.a - left.a) + abs(center.a - right.a) + abs(center.a - up.a) + abs(center.a - down.a), 0.0, 1.0);
  vec3 outColor = center.rgb * center.a + left.rgb * left.a + right.rgb * right.a + up.rgb * up.a + down.rgb * down.a;
  fragColor = vec4(outColor * 0.2, total);
}`;
/** post/entity_outline_box_blur: a blur of radius two along one axis, with linear sampling; the alpha is summed, not averaged */
const OUTLINE_BLUR_FS = `#version 300 es
precision highp float;
uniform sampler2D uIn; uniform vec2 uInSize; uniform vec2 uDir; in vec2 texCoord; out vec4 fragColor;
void main() {
  vec2 sampleStep = (1.0 / uInSize) * uDir; vec4 blurred = vec4(0.0); float radius = 2.0;
  for (float a = -radius + 0.5; a <= radius; a += 2.0) blurred += texture(uIn, texCoord + sampleStep * a);
  blurred += texture(uIn, texCoord + sampleStep * radius) / 2.0;
  fragColor = vec4((blurred / (radius + 0.5)).rgb, blurred.a);
}`;
/** post/blit */
const BLIT_FS = `#version 300 es
precision highp float;
uniform sampler2D uIn; uniform vec2 uInSize; uniform vec2 uDir; in vec2 texCoord; out vec4 fragColor;
void main() { fragColor = texture(uIn, texCoord); }`;
/**
 * rendertype_end_portal: the sky texture and 15 (16 for a gateway) layers of the portal texture, each scaled, turned and
 * drifting with the game time, all placed by where the fragment is on the screen (projection_from_position)
 */
const PORTAL_VS = `#version 300 es
layout(location=0) in vec3 aPos; uniform mat4 uProj; uniform mat4 uView; out vec4 vProj; out float vSph; out float vCyl;
void main() { gl_Position = uProj * uView * vec4(aPos, 1.0); vec4 p = gl_Position * 0.5; vProj = vec4(p.x + p.w, p.y + p.w, gl_Position.z, gl_Position.w); vSph = length(aPos); vCyl = max(length(aPos.xz), abs(aPos.y)); }`;
const PORTAL_FS = `#version 300 es
precision highp float;
uniform sampler2D uSky; uniform sampler2D uPortal; uniform float uTime; uniform int uLayers;
in vec4 vProj; in float vSph; in float vCyl; out vec4 o;
${FOG}
const vec3 COLORS[16] = vec3[](vec3(0.022087, 0.098399, 0.110818), vec3(0.011892, 0.095924, 0.089485), vec3(0.027636, 0.101689, 0.100326), vec3(0.046564, 0.109883, 0.114838),
  vec3(0.064901, 0.117696, 0.097189), vec3(0.063761, 0.086895, 0.123646), vec3(0.084817, 0.111994, 0.166380), vec3(0.097489, 0.154120, 0.091064),
  vec3(0.106152, 0.131144, 0.195191), vec3(0.097721, 0.110188, 0.187229), vec3(0.133516, 0.138278, 0.148582), vec3(0.070006, 0.243332, 0.235792),
  vec3(0.196766, 0.142899, 0.214696), vec3(0.047281, 0.315338, 0.321970), vec3(0.204675, 0.390010, 0.302066), vec3(0.080955, 0.314821, 0.661491));
const mat4 SCALE_TRANSLATE = mat4(0.5, 0.0, 0.0, 0.25, 0.0, 0.5, 0.0, 0.25, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0);
mat2 rotZ(float r) { return mat2(cos(r), -sin(r), sin(r), cos(r)); }
mat4 portalLayer(float layer) {
  mat4 tr = mat4(1.0, 0.0, 0.0, 17.0 / layer, 0.0, 1.0, 0.0, (2.0 + layer / 1.5) * (uTime * 1.5), 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0);
  mat2 r = rotZ(radians((layer * layer * 4321.0 + layer * 9.0) * 2.0));
  mat2 s = mat2((4.5 - layer / 4.0) * 2.0);
  return mat4(s * r) * tr * SCALE_TRANSLATE;
}
void main() {
  vec3 c = textureProj(uSky, vProj).rgb * COLORS[0];
  for (int i = 0; i < 16; i++) { if (i >= uLayers) break; c += textureProj(uPortal, vProj * portalLayer(float(i + 1))).rgb * COLORS[i]; }
  o = vec4(applyFog(c, vSph, vCyl), 1.0);
}`;
/** the texture unit of the sky behind the chunks (improved fog) */
const SKY_UNIT = 6;
const SKY_VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec4 aColor; layout(location=2) in vec2 aUV;
uniform mat4 uMVP; out float vSph; out float vCyl; out vec4 vColor; out vec2 vUV;
void main() { gl_Position = uMVP * vec4(aPos, 1.0); vSph = length(aPos); vCyl = max(length(aPos.xz), abs(aPos.y)); vColor = aColor; vUV = aUV; }`;
const SKY_FS = `#version 300 es
precision highp float;
uniform vec4 uColor; uniform int uMode; uniform sampler2D uTex;
in float vSph; in float vCyl; in vec4 vColor; in vec2 vUV; out vec4 o;
${FOG}
void main() {
  if (uMode == 0) { o = vec4(applyFog(uColor.rgb, vSph, vCyl), uColor.a); }
  else if (uMode == 1) { o = vColor * uColor; }
  else { o = texture(uTex, vUV) * uColor; }
}`;
/**
 * sky_occluder (26.4): over the whole screen, the fog's colour as thick as the view's angle below the horizon is past the
 * start and end angles (smoothstep), the direction of each pixel unprojected through the camera's rotation and projection
 */
const OCCLUDER_VS = `#version 300 es
layout(location=0) in vec2 aPos; out vec2 vNdc;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); vNdc = aPos; }`;
const OCCLUDER_FS = `#version 300 es
precision highp float;
uniform mat4 uInvPV; uniform vec4 uColor; uniform vec2 uAngles; in vec2 vNdc; out vec4 o;
vec3 unproject(vec4 p) { vec4 u = uInvPV * p; return u.xyz / u.w; }
void main() {
  vec3 dir = normalize(unproject(vec4(vNdc, 1.0, 1.0)) - unproject(vec4(vNdc, -1.0, 1.0)));
  float angle = degrees(asin(clamp(dir.y, -1.0, 1.0)));
  // (smoothstep with the edges the other way round, as the game's GPUs take it)
  float t = clamp((angle - uAngles.x) / (uAngles.y - uAngles.x), 0.0, 1.0);
  o = vec4(uColor.rgb, t * t * (3.0 - 2.0 * t));
}`;
/** blit_screen: a texture over the whole screen (the sky drawn apart for improved fog) */
const SKY_BLIT_FS = `#version 300 es
precision highp float; uniform sampler2D uTex; in vec2 vNdc; out vec4 o;
void main() { o = texelFetch(uTex, ivec2(gl_FragCoord.xy), 0); }`;
const PANO_VS = `#version 300 es
layout(location=0) in vec3 aPos; uniform mat4 uMVP; out vec3 vDir; void main() { gl_Position = uMVP * vec4(aPos, 1.0); vDir = aPos; }`;
const PANO_FS = `#version 300 es
precision highp float; uniform samplerCube uCube; in vec3 vDir; out vec4 o; void main() { o = texture(uCube, vDir); }`;
const LINE_VS = `#version 300 es
layout(location=0) in vec3 aPos; uniform mat4 uMVP; void main() { gl_Position = uMVP * vec4(aPos, 1.0); gl_Position.z -= 0.0005 * gl_Position.w; }`;
const LINE_FS = `#version 300 es
precision highp float; uniform vec4 uColor; out vec4 o; void main() { o = uColor; }`;
/**
 * rendertype_lines.vsh: a line of some width in pixels: both ends projected, the quad widened across the line's direction on
 * the screen (the same side at both ends), the line pulled a 256th towards the eye (VIEW_SHRINK)
 */
const THICK_VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aOther; layout(location=2) in float aSide;
uniform mat4 uMVP; uniform vec2 uScreen; uniform float uWidth;
void main() {
  const float SHRINK = 1.0 - 1.0 / 256.0;
  vec4 a = uMVP * vec4(aPos * SHRINK, 1.0), b = uMVP * vec4(aOther * SHRINK, 1.0);
  vec3 na = a.xyz / a.w, nb = b.xyz / b.w;
  vec2 dir = normalize((nb.xy - na.xy) * uScreen);
  vec2 off = vec2(-dir.y, dir.x) * uWidth / uScreen;
  if (off.x < 0.0) off *= -1.0;
  gl_Position = vec4((na + vec3(off * aSide, 0.0)) * a.w, a.w);
  gl_Position.z -= 0.0005 * gl_Position.w;
}`;

/** THICK_VS with a colour for each line (the gizmos' lines) */
const THICKC_VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aOther; layout(location=2) in float aSide; layout(location=3) in vec4 aColor;
uniform mat4 uMVP; uniform vec2 uScreen; uniform float uWidth;
out vec4 vColor;
void main() {
  const float SHRINK = 1.0 - 1.0 / 256.0;
  vColor = aColor;
  vec4 a = uMVP * vec4(aPos * SHRINK, 1.0), b = uMVP * vec4(aOther * SHRINK, 1.0);
  vec3 na = a.xyz / a.w, nb = b.xyz / b.w;
  vec2 dir = normalize((nb.xy - na.xy) * uScreen);
  vec2 off = vec2(-dir.y, dir.x) * uWidth / uScreen;
  if (off.x < 0.0) off *= -1.0;
  gl_Position = vec4((na + vec3(off * aSide, 0.0)) * a.w, a.w);
  gl_Position.z -= 0.0005 * gl_Position.w;
}`;
/**
 * the outline of a small cube (an edge of the unit cube per instance's middle and half width, a colour each): what marks
 * an invisible block; a line with an end behind the eye is left out
 */
const MARK_VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aOther; layout(location=2) in float aSide;
layout(location=3) in vec4 iBox; layout(location=4) in vec4 iColor;
uniform mat4 uMVP; uniform vec2 uScreen; uniform float uWidth; uniform vec3 uOrigin;
out vec4 vColor;
void main() {
  const float SHRINK = 1.0 - 1.0 / 256.0;
  vColor = iColor;
  vec4 a = uMVP * vec4((uOrigin + iBox.xyz + aPos * iBox.w) * SHRINK, 1.0), b = uMVP * vec4((uOrigin + iBox.xyz + aOther * iBox.w) * SHRINK, 1.0);
  if (a.w < 0.01 || b.w < 0.01) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 na = a.xyz / a.w, nb = b.xyz / b.w;
  vec2 dir = normalize((nb.xy - na.xy) * uScreen);
  vec2 off = vec2(-dir.y, dir.x) * uWidth / uScreen;
  if (off.x < 0.0) off *= -1.0;
  gl_Position = vec4((na + vec3(off * aSide, 0.0)) * a.w, a.w);
  gl_Position.z -= 0.0005 * gl_Position.w;
}`;
const VCOLOR_FS = `#version 300 es
precision highp float; in vec4 vColor; out vec4 o; void main() { o = vColor; }`;
/** RenderPipelines.DEBUG_FILLED_BOX: coloured triangles (the filled boxes of the gizmos) */
const FILL_VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec4 aColor;
uniform mat4 uMVP; out vec4 vColor;
void main() { vColor = aColor; gl_Position = uMVP * vec4(aPos, 1.0); }`;

export interface Frame {
  x: number; y: number; z: number; yaw: number; pitch: number; fov: number; partial: number;
  /** the shader game time of the end portals: the game time of the last day, in parts of a day */
  portalTime?: number;
  /** a boss bar asks for fog (the ender dragon's) */
  bossFog?: boolean;
  /** the End's flash: its intensity and angles (EndFlashState), and what it adds to the sky light */
  endFlash?: [number, number, number]; skyBoost?: number;
  /** the end portal's stars over the whole picture (the screen in front asks for them) */
  portalScreen?: boolean;
  /** 0 air, 1 water, 2 lava */
  eyeFluid: number; waterVision: number; /** GameRenderer.getNightVisionScale (0 without night vision) and getDarkenWorldAmount (a boss that darkens the world) */ nightVision?: number; darken?: number; /** the camera is a spectator's */ spectator?: boolean; outline: number[][] | null; roll?: Mat | null;
  /** the lowest y of the dimension (the void darkens the view below it) */
  /** (26.4 SkyRenderer.isBelowMinY) the player's eyes, wherever the camera is */ playerEyeY?: number;
  minY?: number; /** ClientLevelData.isFlat: the horizon at the bottom of the world and the void's darkness only in its last block */ flat?: boolean;
  /** BlindnessFogEnvironment: the ticks of blindness left (-1 for ever), when the camera's player is blind */
  blind?: number | null;
  /** DarknessFogEnvironment: the blend factor of the darkness effect (undefined without it) */
  darkness?: number;
  /** LightmapRenderStateExtractor.calculateDarknessScale: how much the darkness effect takes off every light level now */
  darkScale?: number;
  /** what the darkness effect takes off the brightness (its blend factor times the darkness pulsing option) */
  darknessDim?: number;
  /** game time in ticks (clouds drift with it) */
  time?: number;
  /** camera relative geometry of this frame in the terrain vertex format (particles, falling blocks) */
  dynSolid?: DynBatch | null; dynTrans?: DynBatch | null; /** block breaking cracks */ dynCrack?: DynBatch | null;
  /** models with their own textures (block entities, mobs), sorted by draw mode */
  dynEntity?: EntityBatch[] | null;
  /** the models of what glows (the glowing effect), drawn again for their outline (OutlineBufferSource) */
  glowing?: EntityBatch[] | null;
  /** the post effects over the world, in order (and the menu blur option they may read) */
  postEffects?: string[] | null; menuBlur?: number;
  /** first person arm (player skin) and held item (block atlas) in view space, drawn on top with their own projection */
  handItems?: DynBatch | null; handSkin?: DynBatch | null; handEntity?: EntityBatch[] | null; handFov?: number;
  /** rain, snow and lightning (camera relative), how hard it rains and thunders, and how far the rain lets one see (AtmosphericFogEnvironment) */
  weather?: { rain: DynBatch; snow: DynBatch; bolt: DynBatch; level: number; thunder: number; fog: number } | null;
  /**
   * the world border (WorldBorderRenderState): its box part way through the tick, how strongly its wall shows, its colour
   * (BorderStatus) and how far the sides are drawn from the camera (the render distance in blocks)
   */
  border?: { minX: number; maxX: number; minZ: number; maxZ: number; alpha: number; tint: number; rd: number } | null;
  /** debug lines (hit boxes, chunk borders): camera relative end points, two per line, one colour per batch */
  lines?: { rgba: number[]; pts: number[] }[] | null;
  /** Gizmos: the boxes of structure blocks (camera relative segments, a colour each) and the marks of the invisible blocks in them */
  gizmos?: import('../game/structureblocks').StructureGizmos | null;
}

export class Renderer implements MeshSink {
  gl: WebGL2RenderingContext; atlas: Atlas; clouds: Clouds | null = null;
  /** the post effects (post_effects.json from the setup; none without it) */
  post: PostEffects | null = null;
  /** the shaders and post effects a resource pack gave (ShaderManager), by their keys */
  packShaders: string[] = [];
  /** the game time of the frame (Globals.GameTime) */
  private frameTime = 0;
  /**
   * A resource pack's terrain shader (core/terrain, or the game's with a pack's include), for the chunks: the program of
   * the solid and cutout chunks (ALPHA_CUTOUT 0.5, as the port draws them in one pass) and of the translucent ones (0.1),
   * their uniform blocks set as uniforms. The rest is drawn as the port draws it.
   */
  private packTerrain: { solid: PackProgram; trans: PackProgram } | null = null;
  /** the pack's terrain shaders the programs were made from, and whether with improved fog (IMPROVED_FOG) */
  private packTerrainSrc: { vs: string | null; fs: string | null; includes: Record<string, string> } | null = null; private packTerrainImproved = false;
  setTerrainShaders(s: { vs: string | null; fs: string | null; includes: Record<string, string> } | null) {
    const gl = this.gl;
    if (this.packTerrain) { gl.deleteProgram(this.packTerrain.solid.p); gl.deleteProgram(this.packTerrain.trans.p); this.packTerrain = null; }
    this.packTerrainSrc = s; this.packTerrainImproved = this.improvedFog;
    if (!s || !s.vs || !s.fs) return;
    // (26.4's own vertex shader, or one made from it, reads a texture buffer: 26.3's from the attributes in its place)
    const vsSrc = /\bTerrainVertexBuffer\b|\bdecodeVertex\s*\(/.test(s.vs) ? packTerrainVs(/sample_lightmap\s*\(\s*sampler2D\s+\w+\s*,\s*vec2\b/.test(s.includes['minecraft:sample_lightmap.glsl'] ?? '')) : s.vs;
    const make = (cutout: string): PackProgram | null => {
      const defs: Record<string, string> = { ALPHA_CUTOUT: cutout }; if (this.improvedFog) defs.IMPROVED_FOG = '';
      const v = translateGlsl(vsSrc, s.includes, defs, true), f = translateGlsl(s.fs!, s.includes, defs, true);
      const p = linkProgram(gl, v.src, f.src, { Position: 0, UV0: 1, Color: 2, UV2: 3 }, 'resource pack terrain shader'); if (!p) return null;
      const loc: Record<string, WebGLUniformLocation | null> = {};
      for (const n of PACK_TERRAIN_UNIFORMS) loc[n] = gl.getUniformLocation(p, n);
      return { p, loc };
    };
    const solid = make('0.5'), trans = solid ? make('0.1') : null;
    if (solid && trans) this.packTerrain = { solid, trans };
    else if (solid) gl.deleteProgram(solid.p);
  }
  /** a pack's terrain program in use, with the frame's uniforms (Projection, TerrainUniform, Fog, Globals, the samplers) */
  private usePackTerrain(pp: PackProgram, g: { proj: Mat; view: Mat; fog: number[]; fogEnds: number[]; cam: number[]; time: number; w: number; h: number; blur: number }) {
    const gl = this.gl, L = pp.loc, cb = g.cam.map(Math.floor);
    gl.useProgram(pp.p);
    gl.uniformMatrix4fv(L.ProjMat, false, g.proj); gl.uniformMatrix4fv(L.ModelViewMat, false, g.view);
    gl.uniform2f(L.TextureSize, this.atlas.width, this.atlas.height);
    gl.uniform4f(L.FogColor, g.fog[0], g.fog[1], g.fog[2], 1);
    gl.uniform1f(L.FogEnvironmentalStart, g.fogEnds[0]); gl.uniform1f(L.FogEnvironmentalEnd, g.fogEnds[1]); gl.uniform1f(L.FogRenderDistanceStart, g.fogEnds[2]); gl.uniform1f(L.FogRenderDistanceEnd, g.fogEnds[3]);
    gl.uniform1f(L.FogSkyEnd, g.fogEnds[3]); gl.uniform1f(L.FogCloudsEnd, g.fogEnds[3]);
    gl.uniform3f(L.CameraBlockPos, cb[0], cb[1], cb[2]); gl.uniform3f(L.CameraOffset, cb[0] - g.cam[0], cb[1] - g.cam[1], cb[2] - g.cam[2]);
    gl.uniform1f(L.GameTime, g.time); gl.uniform1f(L.GlintAlpha, 1); gl.uniform2f(L.ScreenSize, g.w, g.h); gl.uniform1i(L.MenuBlurRadius, g.blur);
    gl.uniform1i(L.UseRgss, this.atlas.padded && this.textureFiltering === 'rgss' ? 1 : 0);
    gl.uniform1i(L.Sampler0, 0); gl.uniform1i(L.Sampler2, 1); gl.uniform1i(L.SkySampler, SKY_UNIT);
  }
  setClouds(img: HTMLImageElement | null) { this.clouds = new Clouds(this.gl, img); this.clouds.range = this.cloudRange; }
  /** the cloud range option (chunks), kept for clouds made again */
  cloudRange = 128;
  private skinTex: WebGLTexture | null = null;
  /** player skin for the first person arm (entity textures are not mipmapped) */
  setSkin(img: HTMLImageElement | null) {
    if (!img) return;
    this.baseSkin = img;
    if (!this.skinPixels) this.uploadSkin();
  }
  private baseSkin: HTMLImageElement | null = null;
  private skinPixels: Uint8Array | null = null;
  /** a skin of the player's own from a server (64x64 RGBA) in place of the game's, or the game's again (null) */
  setSkinPixels(rgba: Uint8Array | null) { this.skinPixels = rgba; this.uploadSkin(); }
  private uploadSkin() {
    const gl = this.gl, img = this.baseSkin, px = this.skinPixels;
    if (!img && !px) return;
    if (this.skinTex) gl.deleteTexture(this.skinTex);
    this.skinTex = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.skinTex); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (px) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 64, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img!);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  private entityTex = new Map<string, WebGLTexture | null>();
  /** the fog colour of the frame (the glint draws with black fog and puts this back) */
  private fogRGB: number[] = [0, 0, 0];
  /** textures/entity/<name>.png, loaded on first use (null until it has arrived) */
  /** images the game already holds, drawn under a name that starts with @ (the sheets of the font, for text in the world) */
  private provided = new Map<string, TexImageSource>();
  provideTexture(name: string, img: TexImageSource) {
    this.provided.set(name, img);
    // (a picture given anew, the fonts' after the resource packs changed: its texture is made again)
    const t = this.entityTex.get(name); if (t) this.gl.deleteTexture(t); this.entityTex.delete(name);
  }
  /** pictures the game draws itself and changes (maps): uploaded again when they changed, under a name that starts with $ */
  private dynamic = new Map<string, { tex: WebGLTexture | null; w: number; h: number; data: Uint8Array; dirty: boolean }>();
  /** a texture the game made ($ names), as it is now (for the other GL contexts) */
  dynamicPixels(name: string): { w: number; h: number; data: Uint8Array } | null { const d = this.dynamic.get(name); return d ? { w: d.w, h: d.h, data: d.data } : null; }
  dynamicTexture(name: string, w: number, h: number, data: Uint8Array) {
    const d = this.dynamic.get(name);
    if (d) { d.w = w; d.h = h; d.data = data; d.dirty = true; } else this.dynamic.set(name, { tex: null, w, h, data, dirty: true });
  }
  private entityTexture(name: string): WebGLTexture | null {
    // block models drawn as entities (primed TNT) use the block atlas
    if (name === '#atlas') return this.atlas.tex;
    if (name[0] === '$') {
      const d = this.dynamic.get(name); if (!d) return null;
      if (d.tex && !d.dirty) return d.tex;
      const gl = this.gl; if (!d.tex) d.tex = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, d.tex); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, d.w, d.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, d.data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      d.dirty = false;
      return d.tex;
    }
    if (name === '#white') return this.whiteTexture();
    const t = this.entityTex.get(name); if (t !== undefined) return t;
    this.entityTex.set(name, null);
    if (name[0] === '@') {
      const img = this.provided.get(name); if (!img) return null;
      const gl = this.gl, tex = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.entityTex.set(name, tex);
      return tex;
    }
    const img = new Image();
    img.onload = () => {
      const gl = this.gl, tex = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_2D, this.atlas.tex);
      this.entityTex.set(name, tex);
    };
    img.src = entityUrl(name);
    return null;
  }
  /** the entity and repeating textures let go, to be loaded again (the resource packs changed) */
  clearTextures() {
    const gl = this.gl;
    for (const m of [this.entityTex, this.repeatTex]) { for (const [k, t] of m) if (t && k[0] !== '@') gl.deleteTexture(t); for (const k of [...m.keys()]) if (k[0] !== '@') m.delete(k); }
  }
  /** the block atlas built again (the resource packs changed its sprites) */
  replaceAtlas(info: AssetsJson['atlas'], atlasImg: AtlasImage, animImg: HTMLImageElement | null) {
    const old = this.atlas; this.atlas = new Atlas(this.gl, info, atlasImg, animImg); this.gl.deleteTexture(old.tex);
    this.atlas.setMipLevels(this.mipLevels);
  }
  /** the mipmap levels option, kept for an atlas built again */
  mipLevels = 4;
  /** textures that repeat (the rain and snow of WeatherEffectRenderer scroll over theirs), loaded on first use */
  private repeatTex = new Map<string, WebGLTexture | null>();
  private repeatTexture(name: string): WebGLTexture | null {
    const t = this.repeatTex.get(name); if (t !== undefined) return t;
    // (a name that starts with % is an image of the game's own, beside the page: the glint)
    const src = res(name[0] === '%' ? name.slice(1) + '.png' : 'entity/' + name + '.png');
    this.repeatTex.set(name, null);
    const img = new Image();
    img.onload = () => {
      const gl = this.gl, tex = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      // (the forcefield is a MipmappedTexture: smoothed as it gets smaller)
      if (name === '_env/forcefield') { gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); }
      gl.bindTexture(gl.TEXTURE_2D, this.atlas.tex);
      this.repeatTex.set(name, tex);
    };
    img.src = src;
    return null;
  }
  /**
   * WorldBorderRenderer: the sides of the border nearer than the render distance, the nearest first, as walls from the depth's
   * far distance below to as far above, around the camera's stretch of each side; the forcefield texture (two blocks to its
   * width, scrolling on both axes every three seconds) in the border's colour at its strength, added to what is behind
   * (BlendFunction.OVERLAY), pulled a little towards the camera, with no fog
   */
  private borderBatch = new DynBatch();
  private drawBorder(s: NonNullable<Frame['border']>, f: Frame, far: number, fogCol: number[]) {
    const tex = this.repeatTexture('_env/forcefield'); if (!tex) return;
    const gl = this.gl, b = this.borderBatch, rd = s.rd, cx = f.x, cy = f.y, cz = f.z; b.reset();
    const bMinX = s.minX + 0.01, bMaxX = s.maxX - 0.01, bMinZ = s.minZ + 0.01, bMaxZ = s.maxZ - 0.01;
    const minZ = Math.max(Math.floor(cz - rd), bMinZ), maxZ = Math.min(Math.ceil(cz + rd), bMaxZ), u0z = (Math.floor(minZ) & 1) * 0.5, u1z = Math.fround((maxZ - minZ) / 2);
    const minX = Math.max(Math.floor(cx - rd), bMinX), maxX = Math.min(Math.ceil(cx + rd), bMaxX), u0x = (Math.floor(minX) & 1) * 0.5, u1x = Math.fround((maxX - minX) / 2);
    const H = far, v0 = -(cy * 0.5 - Math.floor(cy * 0.5)), v1 = v0 + H, off = (performance.now() % 3000) / 3000;
    const r = (s.tint >> 16) & 255, gr = (s.tint >> 8) & 255, bl = s.tint & 255, a = Math.min(255, Math.max(0, Math.round(s.alpha * 255)));
    const col = ((a << 24) | (bl << 16) | (gr << 8) | r) >>> 0, ox = minX - cx, oz = minZ - cz;
    // the corners of a side (x z of the two ends, relative to minX minZ) and the u of its ends
    const quad = (xa: number, za: number, xb: number, zb: number, ua: number, ub: number) => {
      const p = [[xa, -H - cy, za, ua, v1], [xb, -H - cy, zb, ub, v1], [xb, H - cy, zb, ub, v0], [xa, H - cy, za, ua, v0]];
      for (const i of [0, 1, 2, 0, 2, 3]) { const q = p[i]; b.vert(q[0] + ox, q[1], q[2] + oz, q[3] + off, q[4] + off, col, 0); }
    };
    const sides: [number, number][] = [[2, cz - s.minZ], [0, s.maxZ - cz], [1, cx - s.minX], [3, s.maxX - cx]];
    sides.sort((p, q) => p[1] - q[1]);
    for (const [side, dist] of sides) {
      if (!(dist < rd)) continue;
      if (side === 0) quad(0, bMaxZ - minZ, maxX - minX, bMaxZ - minZ, u0x, u1x + u0x);
      else if (side === 1) quad(0, 0, 0, maxZ - minZ, u0z, u1z + u0z);
      else if (side === 2) quad(maxX - minX, 0, 0, 0, u0x, u1x + u0x);
      else quad(bMaxX - minX, maxZ - minZ, bMaxX - minX, 0, u0z, u1z + u0z);
    }
    if (!b.count) return;
    gl.useProgram(this.terrain); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ZERO);
    gl.depthMask(true); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-3, -3);
    gl.uniform1f(this.tu.uCutout, 0.0001); gl.uniform3f(this.tu.uOffset, 0, 0, 0); gl.uniform4f(this.tu.uOverlay, 0, 0, 0, 0);
    gl.uniform4f(this.tu.uFogColor, fogCol[0], fogCol[1], fogCol[2], 0);
    const white = this.whiteTexture();
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, white); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
    this.drawDyn(b);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.lightTex); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.atlas.tex);
    gl.uniform4f(this.tu.uFogColor, fogCol[0], fogCol[1], fogCol[2], 1);
    gl.disable(gl.POLYGON_OFFSET_FILL); gl.disable(gl.BLEND); gl.uniform1f(this.tu.uCutout, 0.5); gl.bindVertexArray(null);
  }
  /** one white texel, for geometry that has only colour (lightning) */
  private white: WebGLTexture | null = null;
  private whiteTexture(): WebGLTexture {
    if (this.white) return this.white;
    const gl = this.gl, tex = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return (this.white = tex);
  }
  /** entity models: cutout passes first, then the decals (banner patterns) blended over the same geometry */
  private drawEntities(list: EntityBatch[] | null | undefined) {
    if (!list || !list.length) return;
    const gl = this.gl; let any = false, decal = false, shadow = false, overlay = 0, noDepth = false, glint = false;
    for (const b of list) {
      if (!b.batch.count || b.mode === END_PORTAL || b.mode === END_GATEWAY) continue;
      // a texture key 'a|b' is drawn with b as the dissolve mask; '~a' is a texture that repeats (the crystal beam)
      const bar = b.tex.indexOf('|'), name = bar >= 0 ? b.tex.slice(0, bar) : b.tex;
      const tex = b.mode === RAYS ? this.whiteTexture() : b.mode === SWIRL || b.mode === GLINT || name[0] === '~' ? this.repeatTexture(name.replace('~', '')) : this.entityTexture(name); if (!tex) continue;
      const mask = bar >= 0 ? this.entityTexture(b.tex.slice(bar + 1)) : null; if (bar >= 0 && !mask) continue;
      if (!any) { any = true; gl.uniform1f(this.tu.uCutout, 0.1); gl.uniform3f(this.tu.uOffset, 0, 0, 0); gl.activeTexture(gl.TEXTURE0); }
      if (b.mode === WATER_MASK) {
        // RenderTypes.waterMask (RenderPipelines.WATER_MASK): only the depth, so that the water drawn later stays out of the boats
        if (noDepth) { noDepth = false; gl.enable(gl.DEPTH_TEST); }
        if (shadow) { gl.disable(gl.POLYGON_OFFSET_FILL); shadow = false; }
        gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND); gl.depthMask(true); gl.colorMask(false, false, false, false);
        gl.bindTexture(gl.TEXTURE_2D, this.whiteTexture());
        this.drawDyn(b.batch, true);
        gl.colorMask(true, true, true, true);
        if (decal) { gl.enable(gl.BLEND); gl.depthMask(false); }
        continue;
      }
      if (b.mode >= DECAL && !decal) { decal = true; gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
      // RenderType.entityShadow: no alpha test to speak of, and a depth bias like the crumbling overlay
      // RenderTypes.energySwirl: added on top (ADDITIVE_TRANSPARENCY)
      if (b.mode === SWIRL) { gl.blendFunc(gl.ONE, gl.ONE); if (shadow) { gl.disable(gl.POLYGON_OFFSET_FILL); shadow = false; } }
      if (b.mode === SHADOW && !shadow) { shadow = true; gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -10); gl.uniform1f(this.tu.uCutout, 0.004); }
      // particle.fsh: anything under a tenth of opacity is dropped; what is left is blended normally and writes depth
      if (b.mode === PARTICLE) { gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(true); gl.uniform1f(this.tu.uCutout, 0.1); if (shadow) { gl.disable(gl.POLYGON_OFFSET_FILL); shadow = false; } }
      if (b.mode === SEE_THROUGH && !noDepth) { noDepth = true; gl.disable(gl.DEPTH_TEST); if (shadow) { gl.disable(gl.POLYGON_OFFSET_FILL); shadow = false; } gl.uniform1f(this.tu.uCutout, 0.004); }
      if (b.mode === NAME && noDepth) { noDepth = false; gl.enable(gl.DEPTH_TEST); }
      if (b.overlay !== overlay) {
        // OverlayTexture: rows 0..7 are red at alpha 178, the rest white with alpha 1 - u / 15 * 0.75; the alpha is the share of the model's own colour
        overlay = b.overlay;
        if (overlay === OV_HURT) gl.uniform4f(this.tu.uOverlay, 1, 0, 0, 1 - 178 / 255);
        else if (overlay >= OV_WHITE) gl.uniform4f(this.tu.uOverlay, 1, 1, 1, 1 - Math.trunc((1 - ((overlay - OV_WHITE) / 15) * 0.75) * 255) / 255);
        else gl.uniform4f(this.tu.uOverlay, 0, 0, 0, 0);
      }
      // RenderTypes.dragonRays: the colour itself, added (no texture, no light map)
      if (b.mode === RAYS) { gl.blendFunc(gl.SRC_ALPHA, gl.ONE); gl.uniform1f(this.tu.uCutout, 0); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tex); gl.activeTexture(gl.TEXTURE0); }
      // the glint: the colour times itself added (GLINT_TRANSPARENCY), no light map, and fog that fades it out
      if (b.mode === GLINT && !glint) {
        // (EQUAL_DEPTH_TEST: only where the item itself was drawn, not through the holes of its texture)
        glint = true; gl.blendFuncSeparate(gl.SRC_COLOR, gl.ONE, gl.ZERO, gl.ONE); gl.uniform1f(this.tu.uCutout, 0.1); gl.depthMask(false); gl.depthFunc(gl.EQUAL);
        if (noDepth) { noDepth = false; gl.enable(gl.DEPTH_TEST); }
        if (shadow) { gl.disable(gl.POLYGON_OFFSET_FILL); shadow = false; }
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.whiteTexture()); gl.activeTexture(gl.TEXTURE0);
        gl.uniform4f(this.tu.uFogColor, 0, 0, 0, 1);
      }
      if (mask) { gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, mask); gl.activeTexture(gl.TEXTURE0); gl.uniform1f(this.tu.uDissolve, 1); }
      gl.bindTexture(gl.TEXTURE_2D, tex);
      this.drawDyn(b.batch, b.mode === CULL);
      if (mask) gl.uniform1f(this.tu.uDissolve, 0);
      if (b.mode === RAYS) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.lightTex); gl.activeTexture(gl.TEXTURE0); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.uniform1f(this.tu.uCutout, 0.1); }
    }
    if (!any) return;
    if (glint) { gl.depthFunc(gl.LEQUAL); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.lightTex); gl.activeTexture(gl.TEXTURE0); const c = this.fogRGB; gl.uniform4f(this.tu.uFogColor, c[0], c[1], c[2], 1); }
    if (noDepth) gl.enable(gl.DEPTH_TEST);
    if (overlay) gl.uniform4f(this.tu.uOverlay, 0, 0, 0, 0);
    if (shadow) gl.disable(gl.POLYGON_OFFSET_FILL);
    if (decal) { gl.disable(gl.BLEND); gl.depthMask(true); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
    gl.bindTexture(gl.TEXTURE_2D, this.atlas.tex); gl.uniform1f(this.tu.uCutout, 0.5);
  }
  /** the end portal and gateway faces of the special blocks, with their own program (RenderTypes.endPortal and endGateway) */
  private portalProg: WebGLProgram | null = null; private pu: Record<string, WebGLUniformLocation | null> = {};
  private drawPortals(list: EntityBatch[] | null | undefined, proj: Mat, view: Mat, fogCol: number[], fog: number[], time: number) {
    if (!list || !list.some((b) => (b.mode === END_PORTAL || b.mode === END_GATEWAY) && b.batch.count)) return;
    const sky = this.repeatTexture('_env/end_sky'), portal = this.repeatTexture('end_portal/end_portal'); if (!sky || !portal) return;
    const gl = this.gl;
    if (!this.portalProg) { this.portalProg = program(gl, PORTAL_VS, PORTAL_FS); this.pu = uniforms(gl, this.portalProg, ['uProj', 'uView', 'uSky', 'uPortal', 'uTime', 'uLayers', 'uFogColor', 'uFog']); }
    gl.useProgram(this.portalProg);
    gl.uniformMatrix4fv(this.pu.uProj, false, proj); gl.uniformMatrix4fv(this.pu.uView, false, view);
    gl.uniform4f(this.pu.uFogColor, fogCol[0], fogCol[1], fogCol[2], 1); gl.uniform4f(this.pu.uFog, fog[0], fog[1], fog[2], fog[3]);
    gl.uniform1f(this.pu.uTime, time);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, sky); gl.uniform1i(this.pu.uSky, 2);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, portal); gl.uniform1i(this.pu.uPortal, 3);
    gl.activeTexture(gl.TEXTURE0);
    for (const b of list) {
      if ((b.mode !== END_PORTAL && b.mode !== END_GATEWAY) || !b.batch.count) continue;
      gl.uniform1i(this.pu.uLayers, b.mode === END_PORTAL ? 15 : 16);
      this.drawDynRaw(b.batch);
    }
    gl.useProgram(this.terrain);
  }
  /** a per-frame batch with whatever program is bound (only its positions matter to the portal program) */
  private drawDynRaw(b: DynBatch) {
    const gl = this.gl;
    if (!this.dynVao) return;
    gl.bindVertexArray(this.dynVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.dynBuf);
    const data = b.f.subarray(0, b.n);
    if (data.byteLength > this.dynCap) { this.dynCap = b.f.byteLength; gl.bufferData(gl.ARRAY_BUFFER, this.dynCap, gl.DYNAMIC_DRAW); }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    gl.disable(gl.CULL_FACE); gl.drawArrays(gl.TRIANGLES, 0, b.count); gl.enable(gl.CULL_FACE);
  }
  private dynVao: WebGLVertexArrayObject | null = null; private dynBuf: WebGLBuffer | null = null; private dynCap = 0;
  /** draws a per-frame batch with the terrain program (which must be bound); culling is off because billboards have no fixed winding */
  private drawDyn(b: DynBatch | null | undefined, cull = false) {
    if (!b || !b.count) return;
    const gl = this.gl;
    if (!this.dynVao) {
      this.dynVao = gl.createVertexArray()!; this.dynBuf = gl.createBuffer()!;
      gl.bindVertexArray(this.dynVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.dynBuf);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, STRIDE, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, STRIDE, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, STRIDE, 20);
      gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.UNSIGNED_BYTE, false, STRIDE, 24);
    }
    gl.bindVertexArray(this.dynVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.dynBuf);
    const data = b.f.subarray(0, b.n);
    if (data.byteLength > this.dynCap) { this.dynCap = b.f.byteLength; gl.bufferData(gl.ARRAY_BUFFER, this.dynCap, gl.DYNAMIC_DRAW); }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    gl.uniform3f(this.tu.uOffset, 0, 0, 0);
    if (!cull) gl.disable(gl.CULL_FACE);
    gl.drawArrays(gl.TRIANGLES, 0, b.count); gl.enable(gl.CULL_FACE);
    this.tris += b.count / 3;
  }
  private terrain: WebGLProgram; private tu: Record<string, WebGLUniformLocation | null>;
  private sky: WebGLProgram; private su: Record<string, WebGLUniformLocation | null>;
  private line: WebGLProgram; private lu: Record<string, WebGLUniformLocation | null>;
  private lightTex: WebGLTexture; private lightData = new Uint8Array(16 * 16 * 4);
  /** the light map as last made (block light across, sky light up the rows; the debug screen shows it) */
  lightmapData(): Uint8Array { return this.lightData; }
  private celestial: WebGLTexture | null = null;
  private skyVao!: WebGLVertexArrayObject; private skyBuf!: WebGLBuffer; private skyRanges: Record<string, [number, number]> = {};
  private lineVao!: WebGLVertexArrayObject; private lineBuf!: WebGLBuffer;
  /** the block outline's lines of a width (LevelRenderer.submitHitOutline) */
  private thick: WebGLProgram | null = null; private thu: Record<string, WebGLUniformLocation | null> = {}; private thickVao: WebGLVertexArrayObject | null = null; private thickBuf: WebGLBuffer | null = null;
  /** Options.highContrastBlockOutline */
  highContrastOutline = false;
  renderDist = 8; tris = 0; drawn = 0;
  /** CloudStatus from the options: off, fast or fancy */
  cloudStatus = 'fancy';
  /** (26.4) Options.improvedFog: the sky drawn apart first (the "sky" target) and the far chunks faded into it */
  improvedFog = true; private improvedNow = false;
  /** the sky occluder (26.4) and the sky's blit, with the triangle that covers the screen */
  private occluder!: WebGLProgram; private occU!: Record<string, WebGLUniformLocation | null>;
  private skyBlit!: WebGLProgram; private sbu!: Record<string, WebGLUniformLocation | null>; private screenTri!: WebGLVertexArrayObject;
  /** the "sky" target of improved fog: its framebuffer, colour texture and size */
  private skyTarget: { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number } | null = null;
  /** LevelTargetBundle.sky: an RGBA8 texture as big as the screen, made again when the screen's size changes */
  private ensureSkyTarget(w: number, h: number) {
    const gl = this.gl;
    if (this.skyTarget && this.skyTarget.w === w && this.skyTarget.h === h) return this.skyTarget;
    if (this.skyTarget) { gl.deleteFramebuffer(this.skyTarget.fb); gl.deleteTexture(this.skyTarget.tex); }
    const tex = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    // (not left on the active unit: drawing into it while a program's sampler could read it is a feedback loop)
    gl.bindTexture(gl.TEXTURE_2D, null);
    return (this.skyTarget = { fb, tex, w, h });
  }
  private pano: { prog: WebGLProgram; mvp: WebGLUniformLocation | null; tex: WebGLTexture; vao: WebGLVertexArrayObject } | null = null;
  get hasPanorama() { return this.pano !== null; }
  /** title screen cube map: images are panorama_0..5; face order of CubeMapTexture is +X=_1, -X=_3, +Y=_5, -Y=_4, +Z=_0, -Z=_2 */
  setPanorama(images: HTMLImageElement[]) {
    // (the resource packs changed it: the old one let go)
    if (this.pano) { const o = this.pano; this.gl.deleteTexture(o.tex); this.gl.deleteProgram(o.prog); this.gl.deleteVertexArray(o.vao); this.pano = null; }
    const gl = this.gl, prog = program(gl, PANO_VS, PANO_FS), tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, tex);
    const order = [1, 3, 5, 4, 0, 2];
    // CubeMapTexture stacks the faces with copyRect(..., flipX false, flipY true)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    for (let f = 0; f < 6; f++) gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, images[order[f]]);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const q = [[-1, -1, 1], [-1, 1, 1], [1, 1, 1], [1, -1, 1], [1, -1, 1], [1, 1, 1], [1, 1, -1], [1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, -1], [-1, -1, -1], [-1, 1, -1], [-1, 1, 1], [-1, -1, 1], [-1, -1, -1], [-1, -1, 1], [1, -1, 1], [1, -1, -1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1], [1, 1, 1]];
    const v: number[] = []; for (let i = 0; i < 24; i += 4) for (const k of [0, 1, 2, 0, 2, 3]) v.push(...q[i + k]);
    const vao = gl.createVertexArray()!, buf = gl.createBuffer()!; gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0); gl.bindVertexArray(null);
    this.pano = { prog, mvp: gl.getUniformLocation(prog, 'uMVP'), tex, vao };
  }
  private gizmo: { prog: WebGLProgram; u: Record<string, WebGLUniformLocation | null>; vao: WebGLVertexArrayObject; buf: WebGLBuffer } | null = null;
  /** thickLines with a colour per segment (x, y, z, x, y, z each; r, g, b, a each) */
  private colouredLines(segs: number[], cols: number[], pv: Mat, w: number, h: number, width: number) {
    const gl = this.gl;
    if (!this.gizmo) {
      const prog = program(gl, THICKC_VS, VCOLOR_FS), vao = gl.createVertexArray()!, buf = gl.createBuffer()!;
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 44, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 44, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 44, 24);
      gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 44, 28);
      this.gizmo = { prog, u: uniforms(gl, prog, ['uMVP', 'uScreen', 'uWidth']), vao, buf };
    }
    const data: number[] = [], wOf = (x: number, y: number, z: number) => pv[3] * x + pv[7] * y + pv[11] * z + pv[15], EPS = 0.01;
    for (let i = 0, j = 0; i + 5 < segs.length; i += 6, j += 4) {
      let ax = segs[i], ay = segs[i + 1], az = segs[i + 2], bx = segs[i + 3], by = segs[i + 4], bz = segs[i + 5];
      const wa = wOf(ax, ay, az), wb = wOf(bx, by, bz);
      if (wa < EPS && wb < EPS) continue;
      if (wa < EPS) { const t = (EPS - wa) / (wb - wa); ax += (bx - ax) * t; ay += (by - ay) * t; az += (bz - az) * t; }
      else if (wb < EPS) { const t = (EPS - wb) / (wa - wb); bx += (ax - bx) * t; by += (ay - by) * t; bz += (az - bz) * t; }
      const r = cols[j], g = cols[j + 1], b = cols[j + 2], a = cols[j + 3];
      const v = (px: number, py: number, pz: number, ox: number, oy: number, oz: number, side: number) => data.push(px, py, pz, ox, oy, oz, side, r, g, b, a);
      v(ax, ay, az, bx, by, bz, 1); v(ax, ay, az, bx, by, bz, -1); v(bx, by, bz, ax, ay, az, 1);
      v(bx, by, bz, ax, ay, az, 1); v(ax, ay, az, bx, by, bz, -1); v(bx, by, bz, ax, ay, az, -1);
    }
    if (!data.length) return;
    const gz = this.gizmo;
    gl.useProgram(gz.prog); gl.bindVertexArray(gz.vao); gl.bindBuffer(gl.ARRAY_BUFFER, gz.buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
    gl.uniformMatrix4fv(gz.u.uMVP, false, pv); gl.uniform2f(gz.u.uScreen, w, h); gl.uniform1f(gz.u.uWidth, width);
    gl.disable(gl.CULL_FACE); gl.drawArrays(gl.TRIANGLES, 0, data.length / 11); gl.enable(gl.CULL_FACE);
  }
  private fillProg: { prog: WebGLProgram; u: Record<string, WebGLUniformLocation | null>; vao: WebGLVertexArrayObject; buf: WebGLBuffer } | null = null;
  /** GizmoStyle.fill: triangles of a colour each vertex (x, y, z, r, g, b, a) */
  private fills(data: number[], pv: Mat) {
    const gl = this.gl;
    if (!this.fillProg) {
      const prog = program(gl, FILL_VS, VCOLOR_FS), vao = gl.createVertexArray()!, buf = gl.createBuffer()!;
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
      this.fillProg = { prog, u: uniforms(gl, prog, ['uMVP']), vao, buf };
    }
    const fp = this.fillProg;
    gl.useProgram(fp.prog); gl.bindVertexArray(fp.vao); gl.bindBuffer(gl.ARRAY_BUFFER, fp.buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
    gl.uniformMatrix4fv(fp.u.uMVP, false, pv);
    gl.disable(gl.CULL_FACE); gl.drawArrays(gl.TRIANGLES, 0, data.length / 7); gl.enable(gl.CULL_FACE);
  }
  private markProg: { prog: WebGLProgram; u: Record<string, WebGLUniformLocation | null>; vao: WebGLVertexArrayObject; inst: WebGLBuffer; last: Float32Array | null } | null = null;
  /** the marks of invisible blocks: the twelve edges of a cube, drawn once for each mark */
  private marks(list: { ox: number; oy: number; oz: number; inst: Float32Array; n: number }[], pv: Mat, w: number, h: number, width: number) {
    const gl = this.gl;
    if (!this.markProg) {
      const prog = program(gl, MARK_VS, VCOLOR_FS), vao = gl.createVertexArray()!, edges = gl.createBuffer()!, inst = gl.createBuffer()!;
      // (an edge of the cube from -1 to 1: its two ends, as a quad of two triangles)
      const c = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
      const E = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]], d: number[] = [];
      for (const [i, j] of E) { const a = c[i], b = c[j]; d.push(...a, ...b, 1, ...a, ...b, -1, ...b, ...a, 1, ...b, ...a, 1, ...a, ...b, -1, ...b, ...a, -1); }
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, edges); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(d), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 28, 24);
      gl.bindBuffer(gl.ARRAY_BUFFER, inst);
      gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribDivisor(3, 1);
      gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(4, 1);
      gl.bindVertexArray(null);
      this.markProg = { prog, u: uniforms(gl, prog, ['uMVP', 'uScreen', 'uWidth', 'uOrigin']), vao, inst, last: null };
    }
    const mp = this.markProg;
    gl.useProgram(mp.prog); gl.bindVertexArray(mp.vao); gl.bindBuffer(gl.ARRAY_BUFFER, mp.inst);
    gl.uniformMatrix4fv(mp.u.uMVP, false, pv); gl.uniform2f(mp.u.uScreen, w, h); gl.uniform1f(mp.u.uWidth, width);
    gl.disable(gl.CULL_FACE);
    for (const m of list) {
      if (mp.last !== m.inst || list.length > 1) { gl.bufferData(gl.ARRAY_BUFFER, m.inst, gl.DYNAMIC_DRAW); mp.last = m.inst; }
      gl.uniform3f(mp.u.uOrigin, m.ox, m.oy, m.oz);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 72, m.n);
    }
    gl.enable(gl.CULL_FACE);
  }
  /** lines of a width in pixels: each segment a quad turned to the screen, cut at the near plane */
  private thickLines(pts: number[], pv: Mat, w: number, h: number, width: number, c: number[]) {
    const gl = this.gl;
    if (!this.thick) {
      this.thick = program(gl, THICK_VS, LINE_FS); this.thu = uniforms(gl, this.thick, ['uMVP', 'uColor', 'uScreen', 'uWidth']);
      this.thickVao = gl.createVertexArray()!; this.thickBuf = gl.createBuffer()!;
      gl.bindVertexArray(this.thickVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.thickBuf);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 28, 24);
    }
    const data: number[] = [], wOf = (x: number, y: number, z: number) => pv[3] * x + pv[7] * y + pv[11] * z + pv[15], EPS = 0.01;
    for (let i = 0; i + 5 < pts.length; i += 6) {
      let ax = pts[i], ay = pts[i + 1], az = pts[i + 2], bx = pts[i + 3], by = pts[i + 4], bz = pts[i + 5];
      const wa = wOf(ax, ay, az), wb = wOf(bx, by, bz);
      if (wa < EPS && wb < EPS) continue;
      // (an end behind the eye is moved along the line to just in front of it)
      if (wa < EPS) { const t = (EPS - wa) / (wb - wa); ax += (bx - ax) * t; ay += (by - ay) * t; az += (bz - az) * t; }
      else if (wb < EPS) { const t = (EPS - wb) / (wa - wb); bx += (ax - bx) * t; by += (ay - by) * t; bz += (az - bz) * t; }
      const v = (px: number, py: number, pz: number, ox: number, oy: number, oz: number, side: number) => data.push(px, py, pz, ox, oy, oz, side);
      v(ax, ay, az, bx, by, bz, 1); v(ax, ay, az, bx, by, bz, -1); v(bx, by, bz, ax, ay, az, 1);
      v(bx, by, bz, ax, ay, az, 1); v(ax, ay, az, bx, by, bz, -1); v(bx, by, bz, ax, ay, az, -1);
    }
    if (!data.length) return;
    gl.useProgram(this.thick); gl.bindVertexArray(this.thickVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.thickBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
    gl.uniformMatrix4fv(this.thu.uMVP, false, pv); gl.uniform4f(this.thu.uColor, c[0], c[1], c[2], c[3]); gl.uniform2f(this.thu.uScreen, w, h); gl.uniform1f(this.thu.uWidth, width);
    gl.disable(gl.CULL_FACE); gl.drawArrays(gl.TRIANGLES, 0, data.length / 7); gl.enable(gl.CULL_FACE);
    gl.bindVertexArray(this.lineVao);
  }
  /** CubeMap.render(10, -spin) */
  renderPanorama(spinDeg: number) {
    const pn = this.pano; if (!pn) return;
    const gl = this.gl, canvas = this.canvas, dpr = Math.min(window.devicePixelRatio || 1, 2), w = Math.floor(canvas.clientWidth * dpr), h = Math.floor(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.depthMask(false);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    const m = mul(perspective((85 * Math.PI) / 180, w / h, 0.05, 10), mul(rotX(Math.PI), mul(rotX((10 * Math.PI) / 180), rotY((-spinDeg * Math.PI) / 180))));
    gl.useProgram(pn.prog); gl.uniformMatrix4fv(pn.mvp, false, m);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_CUBE_MAP, pn.tex);
    gl.bindVertexArray(pn.vao); gl.drawArrays(gl.TRIANGLES, 0, 36); gl.bindVertexArray(null); gl.depthMask(true);
  }
  private meshes = new Map<Chunk, { solid: GLMesh | null; trans: GLMesh | null }>();

  constructor(public canvas: HTMLCanvasElement, info: AssetsJson['atlas'], atlasImg: AtlasImage, animImg: HTMLImageElement | null, celestialImg: HTMLImageElement | null) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.atlas = new Atlas(gl, info, atlasImg, animImg); this.atlas.setMipLevels(this.mipLevels);
    this.terrain = program(gl, TERRAIN_VS, TERRAIN_FS); this.tu = uniforms(gl, this.terrain, ['uProj', 'uView', 'uOffset', 'uLightmap', 'uAtlas', 'uCutout', 'uFogColor', 'uFog', 'uOverlay', 'uMask', 'uDissolve', 'uChunkVis', 'uSolidLeaves', 'uSampling', 'uTexSize', 'uImprovedFog', 'uSky']);
    gl.useProgram(this.terrain); gl.uniform1f(this.tu.uChunkVis, 1); gl.uniform1f(this.tu.uSolidLeaves, 0); gl.uniform1i(this.tu.uSampling, 0); gl.uniform1i(this.tu.uImprovedFog, 0); gl.uniform1i(this.tu.uSky, SKY_UNIT);
    this.anisotropy = gl.getExtension('EXT_texture_filter_anisotropic');
    dynamicTextures.get = (n) => this.dynamicPixels(n);
    this.sky = program(gl, SKY_VS, SKY_FS); this.su = uniforms(gl, this.sky, ['uMVP', 'uColor', 'uMode', 'uTex', 'uFogColor', 'uFog']);
    this.occluder = program(gl, OCCLUDER_VS, OCCLUDER_FS); this.occU = uniforms(gl, this.occluder, ['uInvPV', 'uColor', 'uAngles']);
    this.skyBlit = program(gl, OCCLUDER_VS, SKY_BLIT_FS); this.sbu = uniforms(gl, this.skyBlit, ['uTex']);
    // (fullscreen_triangle.glsl: one triangle over the screen)
    this.screenTri = gl.createVertexArray()!; gl.bindVertexArray(this.screenTri);
    const tb = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, tb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
    this.line = program(gl, LINE_VS, LINE_FS); this.lu = uniforms(gl, this.line, ['uMVP', 'uColor']);
    this.lightTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.lightTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 16, 16, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.lightData);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.setCelestial(celestialImg);
    // sky geometry: pos3, color4, uv2 (floats)
    this.buildSky();
  }
  /** the sun and the phases of the moon (a strip of them), taken anew when the resource packs change them */
  setCelestial(celestialImg: HTMLImageElement | null) {
    const gl = this.gl;
    if (this.celestial) { gl.deleteTexture(this.celestial); this.celestial = null; }
    if (celestialImg) {
      this.celestial = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, this.celestial);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, celestialImg);
      for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
  }
  private buildSky() {
    const gl = this.gl;
    const v: number[] = []; let n = 0;
    const range = (name: string, f: () => void) => { const s = n; f(); this.skyRanges[name] = [s, n - s]; };
    const vert = (x: number, y: number, z: number, r = 1, g = 1, b = 1, a = 1, u = 0, w = 0) => { v.push(x, y, z, r, g, b, a, u, w); n++; };
    const fan = (pts: number[][]) => { for (let i = 1; i + 1 < pts.length; i++) for (const p of [pts[0], pts[i], pts[i + 1]]) vert(p[0], p[1], p[2], p[3] ?? 1, p[4] ?? 1, p[5] ?? 1, p[6] ?? 1); };
    const disc = (yy: number) => { const x = Math.sign(yy) * 512, pts = [[0, yy, 0]]; for (let i = -180; i <= 180; i += 45) pts.push([x * Math.cos((i * Math.PI) / 180), yy, 512 * Math.sin((i * Math.PI) / 180)]); fan(pts); };
    // (26.4: no dark disc under the horizon any more, the sky occluder instead)
    range('top', () => disc(16));
    range('sunrise', () => { const pts = [[0, 100, 0, 1, 1, 1, 1]]; for (let i = 0; i <= 16; i++) { const a = (i * Math.PI * 2) / 16, s = Math.sin(a), c = Math.cos(a); pts.push([s * 120, c * 120, -c * 40, 1, 1, 1, 0]); } fan(pts); });
    const quad = (u0: number, v0: number, u1: number, v1: number, flip: boolean) => {
      const P = flip ? [[-1, -1, u1, v1], [1, -1, u0, v1], [1, 1, u0, v0], [-1, 1, u1, v0]] : [[-1, -1, u0, v0], [1, -1, u1, v0], [1, 1, u1, v1], [-1, 1, u0, v1]];
      for (const k of [0, 1, 2, 0, 2, 3]) vert(P[k][0], 0, P[k][1], 1, 1, 1, 1, P[k][2], P[k][3]);
    };
    // SkyRenderer.buildEndSky: the six faces of a box 200 blocks wide, the texture sixteen times over each
    range('endsky', () => {
      for (let i = 0; i < 6; i++) {
        const a = [0, Math.PI / 2, -Math.PI / 2, Math.PI, Math.PI / 2, -Math.PI / 2][i], c = Math.cos(a), sn = Math.sin(a);
        const rot = (x: number, y: number, z: number) => (i === 0 ? [x, y, z] : i <= 3 ? [x, y * c - z * sn, y * sn + z * c] : [x * c - y * sn, x * sn + y * c, z]);
        const P = [[-100, -100, -100, 0, 0], [-100, -100, 100, 0, 16], [100, -100, 100, 16, 16], [100, -100, -100, 16, 0]];
        for (const k of [0, 1, 2, 0, 2, 3]) { const q = rot(P[k][0], P[k][1], P[k][2]); vert(q[0], q[1], q[2], 1, 1, 1, 1, P[k][3], P[k][4]); }
      }
    });
    range('sun', () => quad(0, 0, 1 / 9, 1, false));
    // (SkyRenderer.buildEndFlashQuad: its own picture, whole)
    range('endflash', () => quad(0, 0, 1, 1, false));
    for (let p = 0; p < 8; p++) range('moon' + p, () => quad((p + 1) / 9, 0, (p + 2) / 9, 1, true));
    range('stars', () => {
      const rnd = new LegacyRandom(10842n), f = Math.fround;
      for (let i = 0; i < 1500; i++) {
        const x = f(f(rnd.nextFloat() * 2) - 1), y = f(f(rnd.nextFloat() * 2) - 1), z = f(f(rnd.nextFloat() * 2) - 1), size = f(0.15 + f(rnd.nextFloat() * 0.1)), l2 = x * x + y * y + z * z;
        if (l2 <= 0.010000001 || l2 >= 1) continue;
        const il = 100 / Math.sqrt(l2), cx = x * il, cy = y * il, cz = z * il, zr = rnd.nextDouble() * Math.PI * 2;
        // basis looking from the star toward the origin, up = +Y (Matrix3f.rotateTowards(-center, up)), then rotateZ(-zr)
        const dl = Math.hypot(cx, cy, cz), dx = -cx / dl, dy = -cy / dl, dz = -cz / dl;
        let lx = 1 * dz - 0 * dy, ly = 0, lz = 0 * dy - 1 * dx; // up x dir = (uy*dz - uz*dy, uz*dx - ux*dz, ux*dy - uy*dx)
        lx = dz; ly = 0; lz = -dx; const ll = Math.hypot(lx, ly, lz) || 1; lx /= ll; ly /= ll; lz /= ll;
        const ux = dy * lz - dz * ly, uy = dz * lx - dx * lz, uz = dx * ly - dy * lx;
        const c = Math.cos(-zr), s = Math.sin(-zr);
        const corner = (px: number, py: number) => { const rx = px * c - py * s, ry = px * s + py * c; return [cx + lx * rx + ux * ry, cy + ly * rx + uy * ry, cz + lz * rx + uz * ry]; };
        const q = [corner(size, -size), corner(size, size), corner(-size, size), corner(-size, -size)];
        for (const k of [0, 1, 2, 0, 2, 3]) vert(q[k][0], q[k][1], q[k][2]);
      }
    });
    this.skyVao = gl.createVertexArray()!; this.skyBuf = gl.createBuffer()!;
    gl.bindVertexArray(this.skyVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.skyBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 36, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 36, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 36, 28);
    this.lineVao = gl.createVertexArray()!; this.lineBuf = gl.createBuffer()!;
    gl.bindVertexArray(this.lineVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf); gl.bufferData(gl.ARRAY_BUFFER, 4096 * 12, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.bindVertexArray(null);
  }
  private make(data: ArrayBuffer, count: number): GLMesh | null {
    if (!count) return null;
    const gl = this.gl, vao = gl.createVertexArray()!, buf = gl.createBuffer()!;
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, STRIDE, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, STRIDE, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, STRIDE, 20);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.UNSIGNED_BYTE, false, STRIDE, 24);
    gl.bindVertexArray(null);
    return new GLMesh(gl, vao, buf, count);
  }
  upload(c: Chunk, solid: ArrayBuffer, solidCount: number, trans: ArrayBuffer, transCount: number) {
    const m = this.meshes.get(c); if (m) { m.solid?.free(); m.trans?.free(); }
    this.meshes.set(c, { solid: this.make(solid, solidCount), trans: this.make(trans, transCount) });
    // (SectionRenderDispatcher.RenderSection.updateUploadTime: when its first mesh came, which a new mesh keeps)
    if (!this.shownAt.has(c)) this.shownAt.set(c, performance.now());
  }
  drop(c: Chunk) { const m = this.meshes.get(c); if (m) { m.solid?.free(); m.trans?.free(); this.meshes.delete(c); } this.shownAt.delete(c); }
  /** the chunks drawn in the last frame (LevelRenderer.visibleSections), and whether a chunk's mesh has anything in it */
  visibleChunks = new Set<Chunk>();
  hasGeometry(c: Chunk): boolean { const m = this.meshes.get(c); return !!m && (!!m.solid || !!m.trans); }
  /** when each chunk's mesh first came (the chunk fade) */
  private shownAt = new Map<Chunk, number>();
  /** the chunk fade option, in seconds */
  chunkFade = 0.75;
  /** RenderSection.getVisibility: how far a chunk has faded in (1: fully) */
  /** the texture filtering option: none (sampleNearest), rgss, anisotropic; and the anisotropy (Options.maxAnisotropyValue) */
  textureFiltering = 'none'; maxAnisotropy = 4;
  private anisotropy: { TEXTURE_MAX_ANISOTROPY_EXT: number; MAX_TEXTURE_MAX_ANISOTROPY_EXT: number } | null = null;
  private chunkSampler: WebGLSampler | null = null; private chunkSamplerKey = '';
  /** the largest texture the GPU takes (for the atlas laid out again) */
  get maxTextureSize(): number { return Math.min(8192, this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number); }
  /**
   * LevelRenderer.chunkLayerSampler: the chunks drawn through a sampler of their own, linear and clamped, with the
   * anisotropy of the option (the atlas has room around the terrain's sprites for it); the terrain shader then picks its
   * texels with sampleNearest or sampleRGSS. Off again afterwards. An atlas without the room keeps the plain lookup
   */
  private chunkSampling(on: boolean) {
    const gl = this.gl;
    // (the chunks, and only they, fade into the sky with improved fog: terrain.fsh; the rest keeps the plain fog)
    gl.uniform1i(this.tu.uImprovedFog, on && this.improvedNow ? 1 : 0);
    if (!on || !this.atlas.padded) { gl.bindSampler(0, null); gl.uniform1i(this.tu.uSampling, 0); return; }
    const aniso = this.textureFiltering === 'anisotropic' && this.anisotropy ? Math.max(1, Math.min(this.maxAnisotropy, gl.getParameter(this.anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number)) : 1;
    const key = aniso + '';
    if (!this.chunkSampler || this.chunkSamplerKey !== key) {
      if (this.chunkSampler) gl.deleteSampler(this.chunkSampler);
      const s = (this.chunkSampler = gl.createSampler()!); this.chunkSamplerKey = key;
      gl.samplerParameteri(s, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.samplerParameteri(s, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.samplerParameteri(s, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.samplerParameteri(s, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      if (this.anisotropy) gl.samplerParameterf(s, this.anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, aniso);
    }
    gl.bindSampler(0, this.chunkSampler);
    gl.uniform1i(this.tu.uSampling, this.textureFiltering === 'rgss' ? 2 : 1);
    gl.uniform2f(this.tu.uTexSize, this.atlas.width, this.atlas.height);
  }
  chunkVisibility(c: Chunk, now: number): number {
    const t = this.shownAt.get(c), d = this.chunkFade * 1000; if (t === undefined) return 1;
    const e = now - t; return e >= d ? 1 : e / d;
  }
  tick() { this.atlas.tick(); }
  gamma = 0.5;

  render(f: Frame, env: Env) {
    const gl = this.gl, canvas = this.canvas, pt = f.partial;
    const dpr = Math.min(window.devicePixelRatio || 1, 2), w = Math.floor(canvas.clientWidth * dpr), h = Math.floor(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    const rdBlocks = this.renderDist * 16;
    // ---- fog (FogRenderer)
    let fogCol: number[]; let envStart: number, envEnd: number, skyEnd: number;
    const sunAngle = ((env.get('visual/sun_angle', pt) as number) * Math.PI) / 180;
    if (f.eyeFluid === 1) {
      fogCol = [...(env.get('visual/water_fog_color', pt) as number[])];
      envStart = env.get('visual/water_fog_start_distance', pt); envEnd = (env.get('visual/water_fog_end_distance', pt) as number) * Math.max(0.25, f.waterVision); skyEnd = envEnd;
    } else if (f.eyeFluid === 2) { fogCol = [0.6, 0.1, 0]; envStart = 0.25; envEnd = 1; skyEnd = envEnd; }
    // PowderedSnowFogEnvironment: two blocks of pale blue (a spectator sees further)
    else if (f.eyeFluid === 3) { fogCol = [0x9f / 255, 0xbb / 255, 0xcc / 255]; if (f.spectator) { envStart = -8; envEnd = this.renderDist * 16 * 0.5; } else { envStart = 0; envEnd = 2; } skyEnd = envEnd; }
    else {
      let fc = env.get('visual/fog_color', pt) as number[];
      if (this.renderDist >= 4) {
        const sunX = Math.sin(sunAngle) > 0 ? -1 : 1;
        // camera forward vector in world space
        const yr = (f.yaw * Math.PI) / 180, pr = (f.pitch * Math.PI) / 180, fx = -Math.sin(yr) * Math.cos(pr);
        const look = fx * sunX;
        if (look > 0) { const sc = env.get('visual/sunrise_sunset_color', pt) as number[]; if (sc[3] > 0) { const a = look * sc[3]; fc = fc.map((c, i) => c + a * (sc[i] - c)); } }
      }
      let skyC = env.get('visual/sky_color', pt) as number[];
      // AtmosphericFogEnvironment.applyWeatherDarken
      const wr = f.weather?.level ?? 0, wt = f.weather?.thunder ?? 0, cl = (v: number) => Math.min(Math.max(v, 0), 1);
      if (wr > 0) skyC = [cl(skyC[0] * (1 - wr * 0.5)), cl(skyC[1] * (1 - wr * 0.5)), cl(skyC[2] * (1 - wr * 0.4))];
      if (wt > 0) skyC = skyC.map((c) => cl(c * (1 - wt * 0.5)));
      const sfe = Math.min((env.get('visual/sky_fog_end_distance', pt) as number) / 16, this.renderDist);
      let mix = Math.min(Math.max(sfe / 32, 0.25), 1); mix = 1 - Math.pow(mix, 0.25);
      fogCol = fc.map((c, i) => c + mix * (skyC[i] - c));
      envStart = env.get('visual/fog_start_distance', pt); envEnd = env.get('visual/fog_end_distance', pt);
      const rf = f.weather?.fog ?? 0;
      if (rf > 0) { envStart += -160 * rf; envEnd = Math.max(Math.min(96, envEnd), envEnd - 256 * rf); }
      skyEnd = Math.min(rdBlocks, env.get('visual/sky_fog_end_distance', pt) as number);
      // BossHealthOverlay.shouldCreateWorldFog (the dragon's bar): the world closes in
      if (f.bossFog) { envStart = Math.min(envStart, 10); envEnd = Math.min(envEnd, 96); skyEnd = envEnd; }
    }
    // MobEffectFogEnvironment (blindness, then darkness; after lava and powder snow, before water and the air): how far one
    // sees; the fog gets as dark as the effect is strong
    const onset = f.flat ? 1 : 32;
    let dark = Math.min(Math.max((onset + (f.minY ?? -64) - f.y) / onset, 0), 1);
    const blind = f.blind, darkness = f.darkness ?? 0;
    if (f.eyeFluid !== 2 && f.eyeFluid !== 3) {
      if (blind !== undefined && blind !== null) {
        const d = blind === -1 ? 5 : rdBlocks + (5 - rdBlocks) * Math.min(1, blind / 20);
        envStart = d * 0.25; envEnd = d; skyEnd = d * 0.8;
      } else if (f.darkness !== undefined) {
        const d = rdBlocks + (15 - rdBlocks) * darkness;
        envStart = d * 0.75; envEnd = d; skyEnd = d;
      }
    }
    // FogEnvironment.getModifiedDarkness of the first mob effect that applies
    if (blind !== undefined && blind !== null) dark = blind !== -1 && blind <= 19 ? Math.max(blind / 20, dark) : 1;
    else if (f.darkness !== undefined) dark = Math.max(f.darkness, dark);
    if (dark > 0 && f.eyeFluid !== 2 && f.eyeFluid !== 3) { const b = (1 - dark) * (1 - dark); fogCol = fogCol.map((c) => c * b); }
    // FogRenderer.computeFogColor: a boss that darkens the world tints the fog, then the fog is brightened towards its brightest
    // colour by the water vision (in water) or by night vision
    const darken = f.darken ?? 0;
    if (darken > 0) fogCol = [fogCol[0] + darken * (fogCol[0] * 0.7 - fogCol[0]), fogCol[1] + darken * (fogCol[1] * 0.6 - fogCol[1]), fogCol[2] + darken * (fogCol[2] * 0.6 - fogCol[2])];
    const brighten = f.eyeFluid === 1 ? f.waterVision : f.nightVision ?? 0;
    if (brighten > 0 && fogCol[0] !== 0 && fogCol[1] !== 0 && fogCol[2] !== 0) { const t = 1 / Math.max(fogCol[0], fogCol[1], fogCol[2]); fogCol = fogCol.map((c) => c + brighten * (c * t - c)); }
    const span = Math.min(Math.max(rdBlocks / 10, 4), 64), rdStart = rdBlocks - span, rdEnd = rdBlocks;

    gl.clearColor(fogCol[0], fogCol[1], fogCol[2], 1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const proj = perspective((f.fov * Math.PI) / 180, w / h, 0.05, Math.max(rdBlocks * 4, 1024));
    let view = viewRot(f.yaw, f.pitch);
    if (f.roll) view = mul(f.roll, view);
    const pv = mul(proj, view);

    // ---- sky
    // LevelRenderer.shouldRenderSky: none in lava or powder snow, blinded or in darkness (doesMobEffectBlockSky), or while a
    // boss bar makes fog; with improved fog (26.4) it is drawn apart, into the sky target cleared to the fog's colour, and
    // then laid behind the world
    const skyOn = f.eyeFluid !== 2 && f.eyeFluid !== 3 && !(f.blind !== undefined && f.blind !== null) && f.darkness === undefined && !f.bossFog;
    const improved = this.improvedFog, mainFb = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    this.improvedNow = improved;
    // (a pack's terrain shader made again with or without IMPROVED_FOG when the option changed)
    if (this.packTerrainSrc && this.packTerrainImproved !== improved) this.setTerrainShaders(this.packTerrainSrc);
    if (improved) { gl.bindFramebuffer(gl.FRAMEBUFFER, this.ensureSkyTarget(w, h).fb); gl.viewport(0, 0, w, h); gl.clear(gl.COLOR_BUFFER_BIT); }
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.depthMask(false);
    gl.useProgram(this.sky); gl.bindVertexArray(this.skyVao);
    gl.uniform4f(this.su.uFogColor, fogCol[0], fogCol[1], fogCol[2], 1); gl.uniform4f(this.su.uFog, 0, skyEnd, skyEnd, skyEnd);
    const drawSky = (name: string, m: Mat, mode: number, col: number[]) => { const r = this.skyRanges[name]; gl.uniformMatrix4fv(this.su.uMVP, false, m); gl.uniform1i(this.su.uMode, mode); gl.uniform4f(this.su.uColor, col[0], col[1], col[2], col[3] ?? 1); gl.drawArrays(gl.TRIANGLES, r[0], r[1]); };
    // the End's sky: its texture tiled over a box around the camera, in dark grey (SkyRenderer.renderEndSky)
    // (GameRenderer: no sky at all while a boss bar makes fog)
    if (skyOn && env.skybox === 'end') {
      const t = this.repeatTexture('_env/end_sky');
      if (t) { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(this.su.uTex, 0); drawSky('endsky', pv, 2, [40 / 255, 40 / 255, 40 / 255, 1]); gl.disable(gl.BLEND); }
      // SkyRenderer.renderEndFlash: its picture 100 blocks out and 120 across, added on with its intensity
      const ef = f.endFlash, ft = ef && ef[0] > 1.0e-5 ? this.repeatTexture('_env/end_flash') : null;
      if (ef && ft) {
        gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ZERO);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, ft); gl.uniform1i(this.su.uTex, 0);
        const d = Math.PI / 180, m = mul(pv, mul(rotY((180 - ef[2]) * d), mul(rotX((-90 - ef[1]) * d), mul(translate(0, 100, 0), scale(60, 1, 60)))));
        drawSky('endflash', m, 2, [ef[0], ef[0], ef[0], ef[0]]);
        gl.disable(gl.BLEND);
      }
    }
    // the overworld's sky; the Nether has none (DimensionType.skybox)
    if (skyOn && env.skybox === 'overworld') {
      const skyC = env.get('visual/sky_color', pt) as number[];
      gl.disable(gl.BLEND);
      drawSky('top', pv, 0, [skyC[0], skyC[1], skyC[2], 1]);
      gl.enable(gl.BLEND);
      const sc = env.get('visual/sunrise_sunset_color', pt) as number[];
      if (sc[3] > 0.001) {
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        const ang = Math.sin(sunAngle) < 0 ? 180 : 0;
        const m = mul(pv, mul(rotX(Math.PI / 2), mul(rotZ(((ang + 90) * Math.PI) / 180), scale(1, 1, sc[3]))));
        drawSky('sunrise', m, 1, sc);
      }
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ZERO);
      const base = mul(pv, rotY(-Math.PI / 2));
      if (this.celestial) {
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.celestial); gl.uniform1i(this.su.uTex, 0);
        const body = (angle: number, size: number) => mul(base, mul(rotX(angle), mul(translate(0, 100, 0), scale(size, 1, size))));
        const rb = 1 - (f.weather?.level ?? 0);
        drawSky('sun', body(sunAngle, 30), 2, [1, 1, 1, rb]);
        const phase = Math.max(0, MOON_PHASES.indexOf(env.get('visual/moon_phase', pt)));
        drawSky('moon' + phase, body(((env.get('visual/moon_angle', pt) as number) * Math.PI) / 180, 20), 2, [1, 1, 1, rb]);
      }
      const sb = env.get('visual/star_brightness', pt) as number;
      if (sb > 0) drawSky('stars', mul(base, rotX(((env.get('visual/star_angle', pt) as number) * Math.PI) / 180)), 1, [sb, sb, sb, sb]);
      gl.disable(gl.BLEND);
      // SkyRenderer.renderSkyOccluder (26.4, visual/has_sky_occluder): the fog's colour from the start angle to the end angle
      // below (15 to 10 degrees up under the bottom of the world, 40 to 20 under water, else 1 to 8 below the horizon)
      if (env.get('visual/has_sky_occluder', pt)) {
        const [a0, a1] = (f.playerEyeY ?? f.y) < (f.minY ?? -64) ? [15, 10] : f.eyeFluid === 1 ? [40, 20] : [-1, -8];
        gl.useProgram(this.occluder); gl.bindVertexArray(this.screenTri);
        gl.uniformMatrix4fv(this.occU.uInvPV, false, invert(pv)); gl.uniform4f(this.occU.uColor, fogCol[0], fogCol[1], fogCol[2], 1); gl.uniform2f(this.occU.uAngles, a0, a1);
        gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.disable(gl.BLEND); gl.bindVertexArray(null);
      }
    }
    // (LevelRenderer.blitSky: the sky behind the world; the chunks also read it)
    if (improved) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, mainFb); gl.viewport(0, 0, w, h);
      gl.activeTexture(gl.TEXTURE0 + SKY_UNIT); gl.bindTexture(gl.TEXTURE_2D, this.skyTarget!.tex); gl.activeTexture(gl.TEXTURE0);
      if (skyOn && env.skybox !== 'none') { gl.useProgram(this.skyBlit); gl.uniform1i(this.sbu.uTex, SKY_UNIT); gl.bindVertexArray(this.screenTri); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null); }
    }

    // ---- terrain
    // LightmapRenderStateExtractor: the darkness effect takes brightness away and pulses the whole light map darker
    env.lightmap(this.lightData, pt, Math.max(0, this.gamma - (f.darknessDim ?? f.darkness ?? 0)), f.nightVision ?? 0, darken, f.darkScale ?? 0, f.skyBoost ?? 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.lightTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 16, 16, gl.RGBA, gl.UNSIGNED_BYTE, this.lightData);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.atlas.tex);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CCW);
    gl.useProgram(this.terrain);
    gl.uniformMatrix4fv(this.tu.uProj, false, proj); gl.uniformMatrix4fv(this.tu.uView, false, view);
    gl.uniform1i(this.tu.uAtlas, 0); gl.uniform1i(this.tu.uLightmap, 1); gl.uniform1i(this.tu.uMask, 4);
    gl.uniform4f(this.tu.uFogColor, fogCol[0], fogCol[1], fogCol[2], 1); gl.uniform4f(this.tu.uFog, envStart, envEnd, rdStart, rdEnd); this.fogRGB = fogCol;
    const planes = frustumPlanes(pv);
    const vis: { c: Chunk; m: { solid: GLMesh | null; trans: GLMesh | null }; ox: number; oz: number; d: number }[] = [];
    const ccx = Math.floor(f.x / 16), ccz = Math.floor(f.z / 16);
    for (const [c, m] of this.meshes) {
      if (Math.abs(c.cx - ccx) > this.renderDist || Math.abs(c.cz - ccz) > this.renderDist) continue;
      const ox = c.cx * 16 - f.x, oz = c.cz * 16 - f.z;
      if (!aabbVisible(planes, ox, -64 - f.y, oz, ox + 16, 320 - f.y, oz + 16)) continue;
      vis.push({ c, m, ox, oz, d: (ox + 8) * (ox + 8) + (oz + 8) * (oz + 8) });
    }
    vis.sort((a, b) => a.d - b.d);
    this.tris = 0; this.drawn = vis.length; this.visibleChunks = new Set(vis.map((v) => v.c));
    gl.disable(gl.BLEND); gl.uniform1f(this.tu.uCutout, 0.5);
    const now = performance.now(); gl.uniform1f(this.tu.uSolidLeaves, 1); this.chunkSampling(true);
    this.frameTime = f.portalTime ?? 0;
    const pt2 = this.packTerrain, frameU = { proj, view, fog: fogCol, fogEnds: [envStart, envEnd, rdStart, rdEnd], cam: [f.x, f.y, f.z], time: f.portalTime ?? 0, w, h, blur: f.menuBlur ?? 5 };
    // (a pack's terrain shader: ChunkSection per chunk, the chunk's column at its corner, its blocks' heights as they are)
    const chunkDraw = (pp: PackProgram | null, v: (typeof vis)[number], s: GLMesh) => {
      const vis2 = this.chunkVisibility(v.c, now);
      if (pp) { gl.uniform3f(pp.loc.ChunkPosition, v.c.cx * 16, 0, v.c.cz * 16); gl.uniform1f(pp.loc.ChunkVisibility, vis2); }
      else { gl.uniform1f(this.tu.uChunkVis, vis2); gl.uniform3f(this.tu.uOffset, v.ox, -f.y, v.oz); }
      gl.bindVertexArray(s.vao); gl.drawArrays(gl.TRIANGLES, 0, s.count); this.tris += s.count / 3;
    };
    if (pt2) this.usePackTerrain(pt2.solid, frameU);
    for (const v of vis) { const s = v.m.solid; if (s) chunkDraw(pt2?.solid ?? null, v, s); }
    if (pt2) gl.useProgram(this.terrain);
    gl.uniform1f(this.tu.uChunkVis, 1); gl.uniform1f(this.tu.uSolidLeaves, 0); this.chunkSampling(false);
    this.drawDyn(f.dynSolid);
    this.drawEntities(f.dynEntity);
    // the end portals and gateways (GlobalSettings.GameTime: the time of day of the game clock, in parts of a day)
    this.drawPortals(f.dynEntity, proj, view, fogCol, [envStart, envEnd, rdStart, rdEnd], f.portalTime ?? 0);
    // ---- block breaking cracks (RenderType.crumbling): darkens what is behind, pulled towards the camera
    if (f.dynCrack && f.dynCrack.count) {
      gl.enable(gl.BLEND); gl.blendFunc(gl.DST_COLOR, gl.SRC_COLOR); gl.depthMask(false); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -10);
      gl.uniform1f(this.tu.uCutout, 0.1); gl.uniform3f(this.tu.uOffset, 0, 0, 0);
      this.drawDyn(f.dynCrack);
      gl.disable(gl.POLYGON_OFFSET_FILL); gl.depthMask(true); gl.disable(gl.BLEND); gl.uniform1f(this.tu.uCutout, 0.5);
    }
    // ---- block outline and debug lines
    if (f.outline || (f.lines && f.lines.length)) {
      gl.useProgram(this.line); gl.bindVertexArray(this.lineVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
      gl.uniformMatrix4fv(this.lu.uMVP, false, pv);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      const draw = (pts: number[], c: number[]) => {
        gl.uniform4f(this.lu.uColor, c[0], c[1], c[2], c[3]);
        for (let o = 0; o < pts.length; o += 4096 * 3) { const part = pts.slice(o, o + 4096 * 3); gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(part)); gl.drawArrays(gl.LINES, 0, part.length / 3); }
      };
      for (const l of f.lines ?? []) if (l.pts.length) draw(l.pts, l.rgba);
      if (f.outline) {
        const pts: number[] = [];
        for (const b of f.outline) {
          const [x0, y0, z0, x1, y1, z1] = b.map((q, i) => q - (i % 3 === 0 ? f.x : i % 3 === 1 ? f.y : f.z));
          const e = [[x0, y0, z0, x1, y0, z0], [x0, y0, z1, x1, y0, z1], [x0, y1, z0, x1, y1, z0], [x0, y1, z1, x1, y1, z1], [x0, y0, z0, x0, y1, z0], [x1, y0, z0, x1, y1, z0], [x0, y0, z1, x0, y1, z1], [x1, y0, z1, x1, y1, z1], [x0, y0, z0, x0, y0, z1], [x1, y0, z0, x1, y0, z1], [x0, y1, z0, x0, y1, z1], [x1, y1, z0, x1, y1, z1]];
          for (const l of e) pts.push(...l);
        }
        // LevelRenderer.submitBlockOutline: black at two fifths, as wide as the window allows (2.5 pixels at 1920 and below);
        // in high contrast a wide black outline first, then a bright one over it
        const width = Math.max(2.5, (w / 1920) * 2.5);
        if (this.highContrastOutline) { this.thickLines(pts, pv, w, h, 7, [0, 0, 0, 1]); this.thickLines(pts, pv, w, h, width, [0x57 / 255, 1, 0xe1 / 255, 1]); }
        else this.thickLines(pts, pv, w, h, width, [0, 0, 0, 0.4]);
      }
      gl.useProgram(this.terrain);
    }
    // ---- gizmos: the boxes of structure blocks and the marks in them (GizmoStyle.stroke: 2.5 wide)
    if (f.gizmos) {
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      const width = Math.max(2.5, (w / 1920) * 2.5);
      if (f.gizmos.segs.length) this.colouredLines(f.gizmos.segs, f.gizmos.cols, pv, w, h, width);
      if (f.gizmos.marks.length) this.marks(f.gizmos.marks, pv, w, h, width);
      // (filled boxes: blended, tested against the depth but not writing it, both sides)
      if (f.gizmos.fills?.length) { gl.depthMask(false); this.fills(f.gizmos.fills, pv); gl.depthMask(true); }
      gl.disable(gl.BLEND); gl.bindVertexArray(null); gl.useProgram(this.terrain);
    }
    // ---- translucent, back to front
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.uniform1f(this.tu.uCutout, 0.004);
    this.chunkSampling(true);
    if (pt2) this.usePackTerrain(pt2.trans, frameU);
    for (let i = vis.length - 1; i >= 0; i--) { const v = vis[i], s = v.m.trans; if (s) chunkDraw(pt2?.trans ?? null, v, s); }
    if (pt2) gl.useProgram(this.terrain);
    gl.uniform1f(this.tu.uChunkVis, 1); this.chunkSampling(false);
    this.drawDyn(f.dynTrans);
    gl.depthMask(true); gl.disable(gl.BLEND); gl.bindVertexArray(null);
    // ---- clouds
    // (LevelRenderer: none with the clouds option off)
    if (this.clouds && this.cloudStatus !== 'off' && f.eyeFluid === 0 && env.skybox === 'overworld') {
      this.clouds.fancy = this.cloudStatus === 'fancy';
      this.clouds.render(pv, env.get('visual/cloud_color', pt) as number[], env.get('visual/cloud_height', pt) as number, env.get('visual/cloud_fog_end_distance', pt) as number, f.x, f.y, f.z, (f.time ?? 0) + pt);
      gl.useProgram(this.terrain);
    }
    // ---- weather (WeatherEffectRenderer) and lightning (RenderTypes.lightning: added light)
    const wx = f.weather;
    if (wx && (wx.rain.count || wx.snow.count || wx.bolt.count)) {
      gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      gl.uniform1f(this.tu.uCutout, 0.004); gl.uniform3f(this.tu.uOffset, 0, 0, 0); gl.activeTexture(gl.TEXTURE0);
      for (const [b, name] of [[wx.rain, 'rain'], [wx.snow, 'snow']] as [DynBatch, string][]) { if (!b.count) continue; const t = this.repeatTexture('_env/' + name); if (!t) continue; gl.bindTexture(gl.TEXTURE_2D, t); this.drawDyn(b); }
      if (wx.bolt.count) {
        // no texture and no light map: the colour itself, added
        const white = this.whiteTexture();
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE); gl.bindTexture(gl.TEXTURE_2D, white); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, white);
        this.drawDyn(wx.bolt);
        gl.bindTexture(gl.TEXTURE_2D, this.lightTex); gl.activeTexture(gl.TEXTURE0);
      }
      gl.bindTexture(gl.TEXTURE_2D, this.atlas.tex); gl.depthMask(true); gl.disable(gl.BLEND); gl.uniform1f(this.tu.uCutout, 0.5); gl.bindVertexArray(null);
    }
    // ---- the world border's forcefield (WorldBorderRenderer), with the weather
    if (f.border && f.border.alpha > 0) this.drawBorder(f.border, f, Math.max(rdBlocks * 4, 1024), fogCol);
    // ---- first person hand (GameRenderer.render3dHud): fresh depth buffer, fixed field of view, geometry already in view space
    const handEntity = !!f.handEntity && f.handEntity.some((b) => b.batch.count > 0);
    if ((f.handItems && f.handItems.count) || (f.handSkin && f.handSkin.count) || handEntity) {
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(this.tu.uProj, false, perspective(((f.handFov ?? 70) * Math.PI) / 180, w / h, 0.05, Math.max(rdBlocks * 4, 1024)));
      gl.uniformMatrix4fv(this.tu.uView, false, ident());
      gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.uniform1f(this.tu.uCutout, 0.1);
      gl.activeTexture(gl.TEXTURE0);
      this.drawDyn(f.handItems, true);
      if (this.skinTex && f.handSkin && f.handSkin.count) { gl.bindTexture(gl.TEXTURE_2D, this.skinTex); this.drawDyn(f.handSkin); gl.bindTexture(gl.TEXTURE_2D, this.atlas.tex); }
      gl.disable(gl.BLEND);
      if (handEntity) this.drawEntities(f.handEntity);
      gl.bindVertexArray(null);
    }
    // LevelRenderer.doEntityOutline: the outlines of what glows, over everything, the hand included
    if (f.glowing && f.glowing.some((b) => b.batch.count > 0)) this.drawOutline(f.glowing, proj, view, w, h);
    // GameRenderer.applyPostEffects: the player's own (/posteffect), then the view of a mob being spectated
    if (this.post && f.postEffects && f.postEffects.length) {
      this.post.apply(f.postEffects, w, h, { gameTime: f.portalTime ?? 0, menuBlurRadius: f.menuBlur ?? 5, glintAlpha: 1, camera: [f.x, f.y, f.z] });
      gl.useProgram(this.terrain); gl.bindTexture(gl.TEXTURE_2D, this.atlas.tex);
    }
    if (f.portalScreen) this.drawPortalScreen(f.portalTime ?? 0);
  }
  /**
   * The entity outline: the glowing models as white silhouettes (RenderTypes.outline: the texture's cutout, no depth test)
   * into a target of their own, then the post chain entity_outline (entity_sobel keeps the edges, two passes of
   * entity_outline_box_blur widen them) and the result blended over the screen (BlendFunction.ENTITY_OUTLINE_BLIT)
   */
  private outlineProg: WebGLProgram | null = null; private ou: Record<string, WebGLUniformLocation | null> = {};
  private postProgs: Record<string, WebGLProgram> = {}; private postU: Record<string, Record<string, WebGLUniformLocation | null>> = {};
  private outlineTargets: { fb: WebGLFramebuffer; tex: WebGLTexture }[] = []; private outlineSize = [0, 0];
  private drawOutline(list: EntityBatch[], proj: Mat, view: Mat, w: number, h: number) {
    const gl = this.gl;
    if (!this.outlineProg) {
      this.outlineProg = program(gl, OUTLINE_VS, OUTLINE_FS); this.ou = uniforms(gl, this.outlineProg, ['uProj', 'uView', 'uTex']);
      for (const [k, fs] of [['sobel', SOBEL_FS], ['blur', OUTLINE_BLUR_FS], ['blit', BLIT_FS]] as [string, string][]) { this.postProgs[k] = program(gl, SCREEN_VS, fs); this.postU[k] = uniforms(gl, this.postProgs[k], ['uIn', 'uInSize', 'uDir']); }
    }
    if (this.outlineSize[0] !== w || this.outlineSize[1] !== h) {
      for (const t of this.outlineTargets) { gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex); }
      this.outlineTargets = [0, 1].map(() => {
        const tex = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        const fb = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        return { fb, tex };
      });
      this.outlineSize = [w, h]; gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    const [A, B] = this.outlineTargets;
    // the silhouettes into A
    gl.bindFramebuffer(gl.FRAMEBUFFER, A.fb); gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    gl.useProgram(this.outlineProg); gl.uniformMatrix4fv(this.ou.uProj, false, proj); gl.uniformMatrix4fv(this.ou.uView, false, view); gl.uniform1i(this.ou.uTex, 0);
    gl.activeTexture(gl.TEXTURE0);
    for (const b of list) {
      if (!b.batch.count) continue;
      const name = b.tex, tex = name[0] === '~' ? this.repeatTexture(name.slice(1)) : this.entityTexture(name); if (!tex) continue;
      gl.bindTexture(gl.TEXTURE_2D, tex); this.drawDynRaw(b.batch);
    }
    // the post chain: A -> sobel -> B -> blur across -> A -> blur down -> B
    const pass = (k: string, from: { tex: WebGLTexture }, to: { fb: WebGLFramebuffer } | null, dir: number[]) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.fb : null); gl.viewport(0, 0, w, h);
      if (to) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
      const prog = this.postProgs[k], u = this.postU[k]; gl.useProgram(prog);
      gl.bindTexture(gl.TEXTURE_2D, from.tex); gl.uniform1i(u.uIn, 0); gl.uniform2f(u.uInSize, w, h); gl.uniform2f(u.uDir, dir[0], dir[1]);
      if (!this.screenQuad) { const q = new DynBatch(); for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) q.vert(x, y, 0, 0, 0, 0, 0); this.screenQuad = q; }
      this.drawDynRaw(this.screenQuad);
    };
    // (a resource pack's entity_outline effect or its shaders: the effect as the pack has it, over A)
    const packed = !!this.post && this.packShaders.some((k) => /entity_outline|entity_sobel|post\/blit|screenquad|^include:/.test(k));
    let out: { tex: WebGLTexture } = B;
    if (packed && this.post!.applyTo('minecraft:entity_outline', { 'minecraft:entity_outline': { fb: A.fb, tex: A.tex, w, h } }, w, h, { gameTime: this.frameTime, menuBlurRadius: 5, glintAlpha: 1, camera: [0, 0, 0] })) {
      out = A; gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    } else { pass('sobel', A, B, [0, 0]); pass('blur', B, A, [1, 0]); pass('blur', A, B, [0, 1]); }
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    pass('blit', out, null, [0, 0]);
    gl.disable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.bindVertexArray(null); gl.bindTexture(gl.TEXTURE_2D, this.atlas.tex); gl.useProgram(this.terrain);
  }
  /** a quad over the whole screen in clip space */
  private screenQuad: DynBatch | null = null;
  /** RenderPipelines.END_PORTAL over the whole screen (behind the credits, behind a trip to or from the End) */
  drawPortalScreen(time: number): boolean {
    const sky = this.repeatTexture('_env/end_sky'), portal = this.repeatTexture('end_portal/end_portal'); if (!sky || !portal) return false;
    const gl = this.gl;
    if (!this.portalProg) { this.portalProg = program(gl, PORTAL_VS, PORTAL_FS); this.pu = uniforms(gl, this.portalProg, ['uProj', 'uView', 'uSky', 'uPortal', 'uTime', 'uLayers', 'uFogColor', 'uFog']); }
    if (!this.screenQuad) { const b = new DynBatch(); for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) b.vert(x, y, 0, 0, 0, 0, 0); this.screenQuad = b; }
    gl.useProgram(this.portalProg);
    const id = ident(); gl.uniformMatrix4fv(this.pu.uProj, false, id); gl.uniformMatrix4fv(this.pu.uView, false, id);
    gl.uniform4f(this.pu.uFogColor, 0, 0, 0, 0); gl.uniform4f(this.pu.uFog, 1e9, 1e9, 1e9, 1e9); gl.uniform1f(this.pu.uTime, time); gl.uniform1i(this.pu.uLayers, 15);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, sky); gl.uniform1i(this.pu.uSky, 2);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, portal); gl.uniform1i(this.pu.uPortal, 3);
    gl.activeTexture(gl.TEXTURE0);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); this.drawDynRaw(this.screenQuad); gl.enable(gl.DEPTH_TEST);
    gl.bindVertexArray(null); gl.useProgram(this.terrain);
    return true;
  }
}
