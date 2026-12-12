// ClientboundCommandsPacket: the server's command tree, as the player may use it (the server leaves out what the player
// may not run). Its nodes come as a list, each with its children and redirect by index; the port's Dispatcher is built
// from the tree written out as the game's commands report has it, so the suggestions, the usage and the colours in the
// chat work from the server's commands. Arguments whose suggestions are the server's (ask_server) are asked of it.
import type { Reader } from './buf';
import type { IdNames } from './items';

/** StringArgumentType.StringType by its id, as the report names it */
const STRING_TYPES = ['word', 'phrase', 'greedy'];
/** the argument types whose ids are brigadier's own */
const BRIGADIER = new Set(['bool', 'float', 'double', 'integer', 'long', 'string']);

interface Entry { flags: number; children: number[]; redirect: number; name: string; parser?: string; props?: Record<string, unknown>; suggestions?: string }

/** the tree of the packet, as the commands report writes it (children by name, redirects as paths from the root) */
export function readCommands(r: Reader, ids: IdNames): unknown {
  const nodes: Entry[] = r.list(() => {
    const flags = r.u8(), children = r.list(() => r.varInt()), redirect = flags & 8 ? r.varInt() : -1, type = flags & 3;
    const e: Entry = { flags, children, redirect, name: '' };
    if (type === 1) e.name = r.str();
    else if (type === 2) {
      e.name = r.str();
      const t = ids.name('command_argument_type', r.varInt()).replace(/^minecraft:/, '');
      e.parser = (BRIGADIER.has(t) ? 'brigadier:' : 'minecraft:') + t;
      e.props = props(r, t);
      if (flags & 16) e.suggestions = r.id();
    }
    return e;
  });
  const root = r.varInt();
  // the path to each node from the root (what a redirect names)
  const paths = new Map<number, string[]>([[root, []]]), queue = [root];
  while (queue.length) {
    const i = queue.shift()!, p = paths.get(i)!;
    for (const c of nodes[i]?.children ?? []) if (!paths.has(c)) { paths.set(c, [...p, nodes[c].name]); queue.push(c); }
  }
  const seen = new Set<number>();
  const build = (i: number): Record<string, unknown> => {
    const n = nodes[i], type = (n.flags & 3) === 0 ? 'root' : (n.flags & 3) === 1 ? 'literal' : 'argument';
    const j: Record<string, unknown> = { type };
    if (n.flags & 4) j.executable = true;
    if (n.flags & 32) j.restricted = true;
    if (n.parser) { j.parser = n.parser; if (n.props) j.properties = n.props; }
    if (n.suggestions) j.suggestions = n.suggestions.includes(':') ? n.suggestions : 'minecraft:' + n.suggestions;
    if (n.redirect >= 0) j.redirect = paths.get(n.redirect) ?? [];
    if (seen.has(i)) return j;
    seen.add(i);
    if (n.children.length) { const ch: Record<string, unknown> = {}; for (const c of n.children) if (nodes[c]) ch[nodes[c].name] = build(c); j.children = ch; }
    return j;
  };
  return build(root);
}

/** ArgumentTypeInfo.deserializeFromNetwork, as the properties the report writes */
function props(r: Reader, t: string): Record<string, unknown> | undefined {
  switch (t) {
    case 'float': case 'double': case 'integer': case 'long': {
      const f = r.u8(), read = () => (t === 'float' ? r.f32() : t === 'double' ? r.f64() : t === 'integer' ? r.i32() : Number(r.i64()));
      const o: Record<string, unknown> = {};
      if (f & 1) o.min = read();
      if (f & 2) o.max = read();
      return o;
    }
    case 'string': return { type: STRING_TYPES[r.varInt()] ?? 'word' };
    case 'entity': { const f = r.u8(); return { amount: f & 1 ? 'single' : 'multiple', type: f & 2 ? 'players' : 'entities' }; }
    case 'score_holder': return { amount: r.u8() & 1 ? 'multiple' : 'single' };
    case 'time': return { min: r.i32() };
    case 'resource_or_tag': case 'resource_or_tag_key': case 'resource': case 'resource_key': case 'resource_selector': { const id = r.id(); return { registry: id.includes(':') ? id : 'minecraft:' + id }; }
    default: return undefined;
  }
}
