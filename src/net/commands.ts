// ClientboundCommandsPacket: the server's command tree, as the player may use it (the server leaves out what the player
// may not run). Its nodes come as a list, each with its children and redirect by index; the port's Dispatcher is built
// from the tree written out as the game's commands report has it, so the suggestions, the usage and the colours in the
// chat work from the server's commands. Arguments whose suggestions are the server's (ask_server) are asked of it.
import type { Reader } from './buf';
import type { IdNames } from './items';
import { readTag } from './nbt';

/** the argument types whose ids are brigadier's own */
const BRIGADIER = new Set(['bool', 'float', 'double', 'integer', 'long']);
/** 26.4's three string types: StringArgumentType.StringType as the report names it */
const STRINGS: Record<string, string> = { word: 'word', quoted_string: 'phrase', greedy_string: 'greedy' };

interface Entry { flags: number; children: number[]; redirect: number; name: string; parser?: string; props?: Record<string, unknown>; suggestions?: string; values?: string[] }

export function readCommands(r: Reader, ids: IdNames): unknown {
  const nodes: Entry[] = r.list(() => {
    const flags = r.u8(), children = r.list(() => r.varInt()), redirect = flags & 8 ? r.varInt() : -1, type = flags & 3;
    const e: Entry = { flags, children, redirect, name: '' };
    if (type === 1) e.name = r.str();
    else if (type === 2) {
      // (26.4: ArgumentNodeStubWithSuggestion and WithoutSuggestion, the argument by SerializableArgumentTypes and the
      // suggestions by SerializableSuggestionTypes)
      e.name = r.str();
      const t = ids.name('command_argument_type', r.varInt()).replace(/^minecraft:/, '');
      e.parser = STRINGS[t] ? 'brigadier:string' : (BRIGADIER.has(t) ? 'brigadier:' : 'minecraft:') + t;
      e.props = props(r, t, ids);
      if (flags & 16) {
        const kind = ids.name('command_suggestion_type', r.varInt()).replace(/^minecraft:/, '');
        e.suggestions = 'minecraft:' + kind;
        // (SuggestLiteralString: the words it offers)
        if (kind === 'literal') e.values = r.list(() => r.str());
      }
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
    if (n.values) j.suggestion_values = n.values;
    if (n.redirect >= 0) j.redirect = paths.get(n.redirect) ?? [];
    if (seen.has(i)) return j;
    seen.add(i);
    if (n.children.length) { const ch: Record<string, unknown> = {}; for (const c of n.children) if (nodes[c]) ch[nodes[c].name] = build(c); j.children = ch; }
    return j;
  };
  return build(root);
}

/** SerializableArgument.Type.streamCodec of each kind (26.4), as the properties the report writes */
function props(r: Reader, t: string, ids: IdNames): Record<string, unknown> | undefined {
  // (MinMaxBounds.Bounds.createStreamCodec: flags, then the bounds there are)
  const bounds = (read: () => number) => { const f = r.u8(), o: Record<string, unknown> = {}; if (f & 1) o.min = read(); if (f & 2) o.max = read(); return o; };
  switch (t) {
    case 'float': return bounds(() => r.f32());
    case 'double': return bounds(() => r.f64());
    case 'integer': return bounds(() => r.i32());
    case 'long': return bounds(() => Number(r.i64()));
    case 'word': case 'quoted_string': case 'greedy_string': return { type: STRINGS[t] };
    case 'entity': { const f = r.u8(); return { amount: f & 1 ? 'single' : 'multiple', type: f & 2 ? 'players' : 'entities' }; }
    case 'score_holder': return { amount: r.bool() ? 'multiple' : 'single' };
    // (TimeArgument: no lower bound is Integer.MIN_VALUE)
    case 'time': { const o = bounds(() => r.i32()); if (o.min === undefined) o.min = -2147483648; return o; }
    case 'resource_or_tag': case 'resource': case 'resource_selector': { const id = r.id(); return { registry: id.includes(':') ? id : 'minecraft:' + id }; }
    case 'vec2': case 'vec3': return { auto_center: r.bool() };
    // (ValidatableArgument: the loot context the value is checked for)
    case 'loot_table': case 'loot_modifier': case 'loot_predicate': case 'slot_source': case 'context_float_provider': case 'context_int_provider':
      return { context: ids.name('context_key_set', r.varInt()) };
    // (PatternStringArgument: the pattern and the message when it does not match)
    case 'pattern': { const pattern = r.str(); if (r.bool()) skipComponent(r); return { pattern }; }
    default: return undefined;
  }
}
/** ComponentSerialization.TRUSTED_OPTIONAL_STREAM_CODEC's component: an NBT tag, read past */
function skipComponent(r: Reader) { readTag(r); }
