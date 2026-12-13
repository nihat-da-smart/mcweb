// Advancements: the tree the data makes of them (AdvancementTree, laid out by TreeNodePosition), what the player has done of
// each (PlayerAdvancements, AdvancementProgress), which of them the player can see (AdvancementVisibilityEvaluator), the
// triggers that grant their criteria (CriteriaTriggers) and the predicates those test (EntityPredicate, ItemPredicate,
// LocationPredicate, DamagePredicate and the loot conditions around them). One player: the client's side
// (ClientAdvancements: the toasts) is folded in.
import { withHover } from '../ui/hover';
import type { Game } from '../engine/game';
import type { ItemStack } from './items';
import { Mob } from './mobs/entity';
import { runAsServer } from './cmd/functions';
import { playerSource } from './cmd/engine';

/** the minecraft namespace taken off every key and value, as the setup does to the game's own advancements */
export function stripNs(o: unknown): any {
  if (typeof o === 'string') return o.replace(/(^#?)minecraft:/, '$1');
  if (Array.isArray(o)) return o.map(stripNs);
  if (o && typeof o === 'object') { const r: Record<string, unknown> = {}; for (const k in o as Record<string, unknown>) r[k.startsWith('minecraft:') ? k.slice(10) : k] = stripNs((o as Record<string, unknown>)[k]); return r; }
  return o;
}
/** ArithmeticException: a number provider that cannot give an integer */
export class ArithmeticError extends Error {}
const short = (s: string) => (s.startsWith('minecraft:') ? s.slice(10) : s);
export type Frame = 'task' | 'challenge' | 'goal';
/** AdvancementType.getChatColor: green for tasks and goals, dark purple for challenges */
export const FRAME_COLOR: Record<Frame, string> = { task: 'a', challenge: '5', goal: 'a' };
/** DisplayInfo */
export interface Display {
  icon: ItemStack; title: unknown; description: unknown; frame: Frame;
  showToast: boolean; announce: boolean; hidden: boolean; background: string | null;
}
interface Criterion { trigger: string; conditions: any }
/** AdvancementNode with its Advancement: the parent, the children, where TreeNodePosition put it */
export interface AdvNode {
  id: string; parent: AdvNode | null; children: AdvNode[]; root: AdvNode; display: Display | null;
  criteria: Record<string, Criterion>; requirements: string[][];
  rewards: { experience?: number; recipes?: string[]; loot?: string[]; function?: string };
  x: number; y: number;
}

/** AdvancementProgress: when each criterion was met, against the requirements (lists of which one of each must be met) */
export class Progress {
  crit = new Map<string, number | null>();
  constructor(readonly req: string[][]) { for (const set of req) for (const n of set) if (!this.crit.has(n)) this.crit.set(n, null); }
  done(n: string): boolean { return this.crit.get(n) != null; }
  /** AdvancementRequirements.test: every list has a criterion that was met (never with no requirements) */
  isDone(): boolean { return this.req.length > 0 && this.req.every((s) => s.some((n) => this.done(n))); }
  /** countCompletedRequirements */
  count(): number { let c = 0; for (const s of this.req) if (s.some((n) => this.done(n))) c++; return c; }
  /** getPercent */
  percent(): number { return this.crit.size === 0 ? 0 : this.count() / this.req.length; }
  /** getProgressText: "3/5", only for more than one requirement */
  text(tr: (k: string, ...a: (string | number)[]) => string): string | null { if (!this.crit.size || this.req.length <= 1) return null; return tr('advancements.progress', this.count(), this.req.length); }
  grant(n: string, at = Date.now()): boolean { if (!this.crit.has(n) || this.done(n)) return false; this.crit.set(n, at); return true; }
  revoke(n: string): boolean { if (!this.done(n)) return false; this.crit.set(n, null); return true; }
  hasProgress(): boolean { for (const v of this.crit.values()) if (v != null) return true; return false; }
  first(): number | null { let m: number | null = null; for (const v of this.crit.values()) if (v != null && (m === null || v < m)) m = v; return m; }
}

/** what a predicate may ask of an entity: the player, a mob, a boat, a minecart, a projectile, a bolt of lightning */
export interface Ent {
  type: string; x: number; y: number; z: number;
  isPlayer?: boolean; living?: boolean;
  onGround?: boolean; onFire?: boolean; crouching?: boolean; sprinting?: boolean; swimming?: boolean; flying?: boolean; fallFlying?: boolean; inWater?: boolean; baby?: boolean;
  /** LivingEntity.getItemBySlot */
  slot?(s: string): ItemStack | null;
  vehicle?(): Ent | null; passengers?(): Ent[];
  /** the data components of the entity that predicates test (frog/variant, cat/variant, ...) */
  components?(): Record<string, string>;
  effects?(): Map<string, { amp: number; dur: number; ambient?: boolean; particles?: boolean }>;
  /** LightningBolt: how many fires it lit and what it struck */
  lightning?: { fires: number; hit: Ent[] };
}
/** DamageSource: its type, the entity that dealt it (an arrow) and the one behind it (who shot) */
export interface Dmg { type: string; direct?: Ent | null; source?: Ent | null }
/** LootContext of an advancement: the entity (THIS_ENTITY), where from (ORIGIN), a block (BLOCK_STATE) and a tool (TOOL) */
/** LootContext of an advancement or a command: the entity (THIS_ENTITY), where from (ORIGIN), a block (BLOCK_STATE), a tool (TOOL), and the score holder the entity is */
interface Ctx { ent?: Ent | null; origin?: [number, number, number]; state?: number; tool?: ItemStack | null; holder?: string | null; targetHolder?: string | null }
interface Listener { node: AdvNode; crit: string; cond: any; keys: string[] | null }

/** EnvironmentAttributeCheck's equality: numbers as floats, colours and vectors element by element */
function envEquals(have: unknown, want: unknown): boolean {
  if (have === undefined) return false;
  if (typeof have === 'number' && typeof want === 'number') return Math.fround(have) === Math.fround(want);
  if (Array.isArray(have) && Array.isArray(want)) return have.length === want.length && have.every((v, i) => envEquals(v, want[i]));
  if (typeof want === 'string' && typeof have === 'string') return want.replace('minecraft:', '') === have.replace('minecraft:', '');
  return JSON.stringify(have) === JSON.stringify(want);
}
/** WeightedListValue: an entry picked by its weight (data, weight) */
function pickWeighted(list: any[]): unknown {
  const total = list.reduce((a, e) => a + Math.max(0, Number(e?.weight ?? 1)), 0); if (total <= 0) return 0;
  let r = Math.floor(Math.random() * total);
  for (const e of list) { r -= Math.max(0, Number(e?.weight ?? 1)); if (r < 0) return e?.data ?? e?.value ?? 0; }
  return 0;
}
/** the date format of the saved progress (AdvancementProgress.OBTAINED_TIME_FORMAT: yyyy-MM-dd HH:mm:ss Z) */
function formatTime(ms: number): string {
  const d = new Date(ms), p = (n: number, w = 2) => String(Math.abs(n)).padStart(w, '0'), off = -d.getTimezoneOffset();
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${off < 0 ? '-' : '+'}${p(Math.trunc(Math.abs(off) / 60))}${p(Math.abs(off) % 60)}`;
}
function parseTime(s: unknown): number {
  const m = typeof s === 'string' ? /^(\d+)-(\d+)-(\d+) (\d+):(\d+):(\d+) ([+-])(\d\d)(\d\d)$/.exec(s) : null;
  if (!m) return Date.now();
  const off = (m[7] === '-' ? -1 : 1) * (+m[8] * 60 + +m[9]);
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - off * 60000;
}

/** MinMaxBounds: a number, or a range with a minimum and/or a maximum */
function bounds(b: any, v: number): boolean {
  if (b === undefined || b === null) return true;
  if (typeof b === 'number') return v === b;
  return (b.min === undefined || v >= b.min) && (b.max === undefined || v <= b.max);
}
/** MinMaxBounds.Doubles.matchesSqr: the bounds squared against a squared distance */
function boundsSqr(b: any, v2: number): boolean {
  if (b === undefined || b === null) return true;
  if (typeof b === 'number') return v2 === b * b;
  return (b.min === undefined || v2 >= (b.min < 0 ? -1 : b.min * b.min)) && (b.max === undefined || v2 <= b.max * b.max);
}
const list = (v: unknown): string[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v.map(String) : [String(v)]);

// ---------------- TreeNodePosition (the Walker tree layout), on a node's children in the order given
class Pos {
  children: Pos[] = []; ancestor: Pos; thread: Pos | null = null; x: number; y = -1; mod = 0; change = 0; shift = 0;
  constructor(readonly node: AdvNode, readonly parent: Pos | null, readonly prev: Pos | null, readonly index: number, depth: number) {
    this.ancestor = this; this.x = depth;
    let p: Pos | null = null;
    for (const c of node.children) p = this.addChild(c, p);
  }
  private addChild(n: AdvNode, prev: Pos | null): Pos | null {
    if (n.display) { prev = new Pos(n, this, prev, this.children.length + 1, this.x + 1); this.children.push(prev); }
    else for (const g of n.children) prev = this.addChild(g, prev);
    return prev;
  }
  firstWalk() {
    if (!this.children.length) { this.y = this.prev ? this.prev.y + 1 : 0; return; }
    let def: Pos | null = null;
    for (const c of this.children) { c.firstWalk(); def = c.apportion(def ?? c); }
    this.executeShifts();
    const mid = f((this.children[0].y + this.children[this.children.length - 1].y) / 2);
    if (this.prev) { this.y = this.prev.y + 1; this.mod = f(this.y - mid); } else this.y = mid;
  }
  secondWalk(modSum: number, depth: number, min: number): number {
    this.y = f(this.y + modSum); this.x = depth; if (this.y < min) min = this.y;
    for (const c of this.children) min = c.secondWalk(f(modSum + this.mod), depth + 1, min);
    return min;
  }
  thirdWalk(off: number) { this.y = f(this.y + off); for (const c of this.children) c.thirdWalk(off); }
  private executeShifts() {
    let shift = 0, change = 0;
    for (let i = this.children.length - 1; i >= 0; i--) {
      const c = this.children[i]; c.y = f(c.y + shift); c.mod = f(c.mod + shift); change = f(change + c.change); shift = f(shift + c.shift + change);
    }
  }
  private previousOrThread(): Pos | null { return this.thread ?? (this.children.length ? this.children[0] : null); }
  private nextOrThread(): Pos | null { return this.thread ?? (this.children.length ? this.children[this.children.length - 1] : null); }
  apportion(def: Pos): Pos {
    if (!this.prev) return def;
    let vir: Pos = this, vor: Pos = this, vil: Pos = this.prev, vol: Pos = this.parent!.children[0];
    let sir = this.mod, sor = this.mod, sil = vil.mod, sol = vol.mod;
    while (vil.nextOrThread() && vir.previousOrThread()) {
      vil = vil.nextOrThread()!; vir = vir.previousOrThread()!; vol = vol.previousOrThread()!; vor = vor.nextOrThread()!;
      vor.ancestor = this;
      const shift = f(vil.y + sil - (vir.y + sir) + 1);
      if (shift > 0) { vil.getAncestor(this, def).moveSubtree(this, shift); sir = f(sir + shift); sor = f(sor + shift); }
      sil = f(sil + vil.mod); sir = f(sir + vir.mod); sol = f(sol + vol.mod); sor = f(sor + vor.mod);
    }
    if (vil.nextOrThread() && !vor.nextOrThread()) { vor.thread = vil.nextOrThread(); vor.mod = f(vor.mod + sil - sor); }
    else {
      if (vir.previousOrThread() && !vol.previousOrThread()) { vol.thread = vir.previousOrThread(); vol.mod = f(vol.mod + sir - sol); }
      def = this;
    }
    return def;
  }
  private moveSubtree(right: Pos, shift: number) {
    const subtrees = right.index - this.index;
    if (subtrees !== 0) { right.change = f(right.change - shift / subtrees); this.change = f(this.change + shift / subtrees); }
    right.shift = f(right.shift + shift); right.y = f(right.y + shift); right.mod = f(right.mod + shift);
  }
  private getAncestor(other: Pos, def: Pos): Pos { return other.parent!.children.includes(this.ancestor) ? this.ancestor : def; }
  finalize() { this.node.x = this.x; this.node.y = this.y; for (const c of this.children) c.finalize(); }
  static run(root: AdvNode) {
    const r = new Pos(root, null, null, 1, 0);
    r.firstWalk();
    const min = r.secondWalk(0, 0, r.y);
    if (min < 0) r.thirdWalk(-min);
    r.finalize();
  }
}
const f = Math.fround;

/** the damage types dealt by a projectile, with the projectile's entity type (DamageSource.getDirectEntity) */
const DIRECT: Record<string, string> = { arrow: 'arrow', trident: 'trident', wind_charge: 'wind_charge', wither_skull: 'wither_skull', fireworks: 'firework_rocket', spit: 'llama_spit', mob_projectile: 'shulker_bullet', thrown: 'snowball', dragon_breath: 'dragon_fireball' };
/** the triggers whose listeners are found by a key (the item that changed, the recipe unlocked) rather than all tried */
const KEYED = new Set(['inventory_changed', 'recipe_unlocked']);

export class Advancements {
  nodes = new Map<string, AdvNode>(); roots: AdvNode[] = [];
  private progress = new Map<string, Progress>();
  /** the advancements the player can see (the client's tree) */
  visible = new Set<string>();
  private listeners = new Map<string, Map<string, Listener>>();
  private keyed = new Map<string, { by: Map<string, Set<Listener>>; rest: Set<Listener> }>();
  private rootsToUpdate = new Set<AdvNode>(); private changed = new Set<string>(); private firstPacket = true;
  /** the recipes the player has unlocked (ServerRecipeBook.known) */
  recipes = new Set<string>();
  /** the tab the screen shows (ClientAdvancements.selectedTab) */
  selectedTab: string | null = null;
  /** goes up whenever what the screen shows changes (ClientAdvancements.Listener.onAdvancementsUpdated) */
  version = 0;
  /** the world whose progress this is */
  saveId: string | null = null;
  private ready = false;
  // what the triggers kept between ticks: the inventory as it was, where a fall began, a levitation, a ride in lava
  private invSeen: string[] = [];
  private fallStart: [number, number, number] | null = null; private explosionImpact: [number, number, number] | null = null; private explosionCause: Ent | null = null;
  private levitationStart: [number, number, number] | null = null; private levitationTime = 0; private lavaStart: [number, number, number] | null = null;
  /** ServerPlayer.enteredNetherPosition: where the player was when they went into the nether */
  enteredNether: [number, number, number] | null = null;
  /** a change of dimension whose triggers wait for the player to be there */
  pendingDimension: { from: string; to: string } | null = null;
  private tickCount = 0; private lastVehicle: unknown = null;
  /** an advancement was made that shows a toast (the interface adds an AdvancementToast) */
  onToast: ((n: AdvNode) => void) | null = null;
  constructor(private g: Game) {}
  private tr(k: string, ...a: (string | number)[]) { return this.g.uiAssets.tr(k, ...a); }

  // ---------------- the tree
  /** the game's own advancements as the setup wrote them (the minecraft namespace left off) */
  private baseData: Record<string, any> | null = null;
  /** whether a pack's advancements are in the tree */
  private packsLaid = false;
  /** the saved progress of advancements that are not there (kept, for when the pack that has them is read) */
  private orphans: Record<string, unknown> = {};
  /** ServerAdvancementManager.apply: every advancement, each under its parent, then laid out root by root */
  async loadData() {
    this.baseData ??= (await fetch('advancements.json').then((r) => (r.ok ? r.json() : null)).catch(() => null)) ?? {};
    this.build(this.baseData!);
  }
  /**
   * ServerAdvancementManager after a reload: the game's advancements with those of the packs (a pack's in place of the
   * game's of the same id), then the player's progress read again (PlayerAdvancements.reload)
   */
  async reloadWith(extra: Map<string, unknown>) {
    if (!this.baseData) await this.loadData();
    const saved = this.saveId ? this.save() : null;
    const data: Record<string, any> = { ...this.baseData };
    // (Advancement.CODEC's checks: criteria, a background on a shown root and on no other, requirements that match the criteria)
    for (const [id, raw] of extra) {
      const a = stripNs(raw) as Record<string, any>, crit = a?.criteria && typeof a.criteria === 'object' ? Object.keys(a.criteria) : [];
      const bg = typeof a?.display?.background === 'string', root = typeof a?.parent !== 'string';
      const req: unknown = a?.requirements, reqOk = req === undefined || (Array.isArray(req) && req.every((r) => Array.isArray(r) && r.length > 0) && new Set((req as string[][]).flat()).size === crit.length && (req as string[][]).flat().every((n) => crit.includes(n)));
      const err = !crit.length ? 'Advancement criteria cannot be empty' : root && a.display && !bg ? 'Visible advancement roots must have background' : !root && bg ? 'Only advancement roots can have background' : !reqOk ? 'Advancement completion requirements did not exactly match specified criteria' : null;
      if (err) { console.warn(`Parsing error loading custom advancement ${id}: ${err}`); continue; }
      data[id] = a;
    }
    this.build(data); this.packsLaid = extra.size > 0;
    if (saved) this.applySaved(saved as Record<string, any>);
  }
  /** the tree is a server's (ClientAdvancements): no triggers of the port's own run on it */
  private remoteTree = false;
  /**
   * ClientAdvancements.update (ClientboundUpdateAdvancementsPacket): the server's advancements (anew on a reset), each where
   * the server put it, the ones it took away, and the progress of those that changed; one made now shows its toast
   */
  remoteUpdate(reset: boolean, added: { id: string; parent: string | null; display: Display | null; requirements: string[][]; x: number; y: number }[], removed: string[], progress: [string, [string, number | null][]][], show: boolean) {
    if (reset || !this.remoteTree) {
      this.nodes.clear(); this.roots = []; this.progress.clear(); this.visible.clear(); this.listeners.clear(); this.keyed.clear();
      this.rootsToUpdate.clear(); this.changed.clear(); this.recipes.clear(); this.selectedTab = null; this.remoteTree = true;
    }
    // AdvancementTree.remove: with everything under it
    const drop = (id: string) => { const n = this.nodes.get(id); if (!n) return; for (const c of [...n.children]) drop(c.id); this.nodes.delete(id); this.progress.delete(id); if (n.parent) n.parent.children = n.parent.children.filter((c) => c !== n); };
    for (const id of removed) drop(id);
    for (const a of added) {
      const node: AdvNode = { id: a.id, parent: null, children: [], root: null as unknown as AdvNode, display: a.display, criteria: {}, requirements: a.requirements, rewards: {}, x: a.x, y: a.y };
      (node as AdvNode & { parentId?: string | null }).parentId = a.parent;
      this.nodes.set(a.id, node);
    }
    // (AdvancementTree.addAll: under its parent once that is there, children in the order of their ids)
    for (const n of this.nodes.values()) { n.children = []; n.parent = null; }
    const ids = [...this.nodes.keys()].sort();
    for (const id of ids) { const n = this.nodes.get(id)! as AdvNode & { parentId?: string | null }, p = n.parentId ? this.nodes.get(n.parentId) : undefined; if (p) { n.parent = p; p.children.push(n); } }
    this.roots = [];
    for (const id of ids) { const n = this.nodes.get(id)!, pid = (n as AdvNode & { parentId?: string | null }).parentId; if (pid && !n.parent) continue; let r = n; while (r.parent) r = r.parent; n.root = r; if (!n.parent) this.roots.push(n); }
    const order = ['story/root', 'nether/root', 'end/root', 'adventure/root', 'husbandry/root'];
    this.roots.sort((a, b) => ((order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99)) || (a.id < b.id ? -1 : 1));
    for (const [id, crits] of progress) {
      const n = this.nodes.get(id); if (!n) continue;
      // AdvancementProgress.update: the criteria the requirements name, each met when it was or not yet
      const p = new Progress(n.requirements); for (const [c, t] of crits) if (p.crit.has(c)) p.crit.set(c, t);
      this.progress.set(id, p);
      if (!reset && p.isDone() && show && n.display?.showToast) this.onToast?.(n);
    }
    this.visible = new Set([...this.nodes.keys()].filter((id) => this.nodes.get(id)!.root));
    this.version++;
  }
  /** the game's own tree again, without the packs' (a world is left for another) */
  resetTree() { if (this.packsLaid && this.baseData) { this.build(this.baseData); this.packsLaid = false; } }
  private build(data: Record<string, any>) {
    this.nodes.clear(); this.roots = [];
    for (const [id, a] of Object.entries(data)) {
      const d = a.display;
      const node: AdvNode = {
        id, parent: null, children: [], root: null as unknown as AdvNode, x: 0, y: 0,
        display: d ? {
          icon: this.iconStack(d.icon), title: d.title ?? '', description: d.description ?? '', frame: d.frame === 'challenge' || d.frame === 'goal' ? d.frame : 'task',
          showToast: d.show_toast !== false, announce: d.announce_to_chat !== false, hidden: !!d.hidden, background: typeof d.background === 'string' ? d.background : null,
        } : null,
        criteria: a.criteria ?? {}, requirements: Array.isArray(a.requirements) ? a.requirements : Object.keys(a.criteria ?? {}).map((n) => [n]),
        rewards: a.rewards ?? {},
      };
      (node as AdvNode & { parentId?: string }).parentId = a.parent;
      this.nodes.set(id, node);
    }
    // AdvancementTree.addAll: one whose parent is not there is left out (and so are those under it)
    for (let dropped = true; dropped;) {
      dropped = false;
      for (const [id, n] of this.nodes) { const pid = (n as AdvNode & { parentId?: string }).parentId; if (pid && !this.nodes.has(pid)) { console.warn(`Couldn't load advancement ${id}: its parent ${pid} is missing`); this.nodes.delete(id); dropped = true; } }
    }
    // AdvancementNode.children is a set without an order of its own; here the children go by their ids
    const ids = [...this.nodes.keys()].sort();
    for (const id of ids) {
      const n = this.nodes.get(id)! as AdvNode & { parentId?: string }, p = n.parentId ? this.nodes.get(n.parentId) : undefined;
      if (p) { n.parent = p; p.children.push(n); }
    }
    for (const id of ids) { const n = this.nodes.get(id)!; let r = n; while (r.parent) r = r.parent; n.root = r; if (!n.parent) this.roots.push(n); }
    // (the tabs: story, nether, the end, adventure, husbandry; the root of the recipes shows nowhere)
    const order = ['story/root', 'nether/root', 'end/root', 'adventure/root', 'husbandry/root'];
    this.roots.sort((a, b) => ((order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99)) || (a.id < b.id ? -1 : 1));
    for (const r of this.roots) if (r.display) Pos.run(r);
    this.ready = true;
    this.version++;
  }
  /** ItemStackTemplate of an icon: the item with the components the port knows (a banner's patterns, a pot's sherds) */
  private iconStack(icon: any): ItemStack {
    const st: ItemStack = { id: short(String(icon?.id ?? 'air')), count: icon?.count ?? 1 };
    const c = icon?.components ?? {};
    if (Array.isArray(c.banner_patterns)) st.patterns = c.banner_patterns.map((l: any) => ({ pattern: short(String(l.pattern)), color: String(l.color) }));
    if (c.item_name?.translate) st.itemName = c.item_name.translate;
    if (c.rarity) st.rarity = c.rarity;
    if (c.pot_decorations) { const p = c.pot_decorations, side = (k: string) => (p[k]?.id ? short(String(p[k].id)) : 'brick'); st.pot = [side('back'), side('left'), side('right'), side('front')]; }
    return st;
  }
  /** a text component as plain text (the titles and descriptions are translations) */
  text(c: unknown): string {
    if (typeof c === 'string') return c;
    const o = c as { translate?: string; text?: string; with?: unknown[]; fallback?: string } | null;
    if (!o) return '';
    if (o.translate !== undefined) { const s = this.tr(o.translate, ...(o.with ?? []).map((w) => this.text(w))); return s === o.translate && o.fallback ? o.fallback : s; }
    return o.text ?? '';
  }
  /** the advancements option of a selector: each named advancement made (or not), or each named criterion of it done (or not) */
  matchesSelector(want: Map<string, boolean | Map<string, boolean>>): boolean {
    for (const [id, w] of want) {
      const n = this.nodes.get(id.replace(/^minecraft:/, '')); if (!n) return false;
      const p = this.progressOf(n);
      if (typeof w === 'boolean') { if (p.isDone() !== w) return false; }
      else for (const [c, v] of w) { if (!(c in n.criteria) || p.done(c) !== v) return false; }
    }
    return true;
  }
  progressOf(n: AdvNode): Progress {
    let p = this.progress.get(n.id);
    if (!p) { p = new Progress(n.requirements); this.progress.set(n.id, p); }
    return p;
  }
  done(id: string): boolean { const n = this.nodes.get(id); return !!n && this.progressOf(n).isDone(); }

  // ---------------- the player's progress
  /** PlayerAdvancements.load: what was saved, then the advancements without criteria, then the listeners */
  async load(store: { getMeta<T>(k: string): Promise<T | undefined> }, saveId: string) {
    // (after a server's tree, the game's own again)
    if (!this.ready || this.remoteTree) { this.remoteTree = false; this.packsLaid = false; await this.loadData(); }
    this.saveId = saveId;
    this.applySaved(((await store.getMeta<any>('advancements')) ?? {}) as Record<string, any>);
  }
  /** PlayerAdvancements.load from what was saved: the progress, the known recipes, then the listeners */
  private applySaved(saved: Record<string, any>) {
    this.progress.clear(); this.visible.clear(); this.listeners.clear(); this.keyed.clear(); this.rootsToUpdate.clear(); this.changed.clear(); this.recipes.clear();
    this.firstPacket = true; this.selectedTab = null; this.invSeen = []; this.pendingDimension = null; this.lastVehicle = null; this.fallStart = null; this.levitationStart = null; this.lavaStart = null; this.enteredNether = null;
    this.orphans = {};
    for (const [id, v] of Object.entries(saved.progress ?? {})) if (!this.nodes.has(id)) this.orphans[id] = v;
    // PlayerAdvancements.Data.forEach: in the order they were first made
    const entries = Object.entries(saved.progress ?? {}).filter(([id]) => this.nodes.has(id)).map(([id, v]) => {
      const p = new Progress(this.nodes.get(id)!.requirements);
      for (const [c, t] of Object.entries((v as any)?.criteria ?? {})) if (p.crit.has(c)) p.crit.set(c, parseTime(t));
      return [id, p] as const;
    });
    entries.sort((a, b) => { const x = a[1].first(), y = b[1].first(); return x === null ? (y === null ? 0 : 1) : y === null ? -1 : x - y; });
    for (const [id, p] of entries) { const n = this.nodes.get(id)!; this.progress.set(id, p); this.changed.add(id); this.rootsToUpdate.add(n.root); }
    if (Array.isArray(saved.recipes)) for (const r of saved.recipes) if (typeof r === 'string') this.recipes.add(r);
    if (Array.isArray(saved.enteredNether)) this.enteredNether = saved.enteredNether as [number, number, number];
    // checkForAutomaticTriggers: an advancement without criteria is made at once
    this.loading = true;
    for (const n of this.nodes.values()) if (!Object.keys(n.criteria).length) { this.award(n, ''); this.grantRewards(n); }
    this.loading = false;
    for (const n of this.nodes.values()) this.register(n);
    // ServerRecipeBook: the book's settings and new recipes, then every known recipe to the book at once
    this.g.recipeBook.load(saved);
    this.version++;
  }
  /** PlayerAdvancements.save: the advancements with any progress, the dates in the vanilla format */
  save(): unknown {
    const progress: Record<string, unknown> = { ...this.orphans };
    for (const [id, p] of this.progress) {
      if (!p.hasProgress()) continue;
      const criteria: Record<string, string> = {};
      for (const [c, t] of p.crit) if (t != null) criteria[c] = formatTime(t);
      progress[id] = { criteria, done: p.isDone() };
    }
    return { progress, recipes: [...this.recipes], ...this.g.recipeBook.save(), enteredNether: this.enteredNether ?? undefined };
  }
  /** PlayerAdvancements.award: a criterion is met; when that makes the advancement, its rewards and the chat announcement */
  award(n: AdvNode, crit: string): boolean {
    const p = this.progressOf(n), was = p.isDone();
    let result = false;
    if (p.grant(crit)) {
      this.unregister(n); this.changed.add(n.id); result = true;
      if (!was && p.isDone()) {
        this.grantRewards(n);
        if (n.display?.announce && this.g.rules.showAdvancementMessages) this.g.chat(this.tr('chat.type.advancement.' + n.display.frame, this.g.playerName, this.nameOf(n)));
      }
    }
    if (!was && p.isDone()) this.rootsToUpdate.add(n.root);
    return result;
  }
  /** PlayerAdvancements.revoke */
  revoke(n: AdvNode, crit: string): boolean {
    const p = this.progressOf(n), was = p.isDone();
    let result = false;
    if (p.revoke(crit)) { this.register(n); this.changed.add(n.id); result = true; }
    if (was && !p.isDone()) this.rootsToUpdate.add(n.root);
    return result;
  }
  /** Advancement.name: the title in square brackets in the colour of its frame */
  /**
   * Advancement.decorateName: the title in brackets in the colour of its frame; pointed at in the chat it shows the title
   * and the description (both in that colour)
   */
  nameOf(n: AdvNode, after = '§r'): string {
    // (Advancement.name: one with nothing shown goes by its id)
    if (!n.display) return n.id.includes(':') ? n.id : 'minecraft:' + n.id;
    const c = '§' + FRAME_COLOR[n.display.frame], title = this.text(n.display.title);
    return c + '[' + withHover('advancement:' + n.id, c + title + '\n' + c + this.text(n.display.description), title) + ']' + after;
  }
  /** AdvancementRewards.grant: experience, loot, recipes, then the function (run as the player, silent, as a game master) */
  private grantRewards(n: AdvNode) {
    const r = n.rewards, sv = this.g.survival;
    if (r.experience) sv.giveXp(r.experience);
    for (const t of list(r.loot)) {
      for (const st of sv.loot.table(short(t), { state: 0, x: Math.floor(this.g.player.x), y: Math.floor(this.g.player.y), z: Math.floor(this.g.player.z), tool: null, entity: true })) {
        if (sv.inv.add(st)) { const p = this.g.player; this.g.sounds.play('entity.item.pickup', 0.2, ((Math.random() - Math.random()) * 0.7 + 1) * 2, [p.x, p.y, p.z]); }
        else sv.throwItem(st, false, false);
      }
    }
    if (r.recipes?.length) this.awardRecipes(r.recipes.map(short));
    if (typeof r.function === 'string') {
      const id = r.function.includes(':') ? r.function : 'minecraft:' + r.function, f = this.g.functionLib?.functions.get(id);
      if (f) runAsServer(this.g, f, playerSource(this.g).withSuppressedOutput().withPermission(2));
    }
  }
  /**
   * ServerPlayer.awardRecipes (ServerRecipeBook.addRecipes): the recipes become known, new in the recipe book and told of with
   * a toast; special recipes never are. Returns how many displays the book gained.
   */
  awardRecipes(ids: string[]): number {
    const added: string[] = [], rb = this.g.recipeBook;
    let n = 0;
    for (const id of ids) {
      if (this.recipes.has(id) || !this.g.survival.gameData.recipes?.[id] || this.g.survival.recipes.isSpecial(id)) continue;
      this.recipes.add(id); added.push(id); n += rb.displayCount(id);
      // RecipeUnlockedTrigger
      this.fire('recipe_unlocked', (c) => list(c.recipes).includes(id), [id]);
    }
    if (added.length) { this.version++; rb.added(added, !this.loading); }
    return n;
  }
  /** ServerPlayer.resetRecipes (ServerRecipeBook.removeRecipes): returns how many displays the book lost */
  resetRecipes(ids: string[]): number {
    const removed: string[] = [], rb = this.g.recipeBook;
    let n = 0;
    for (const id of ids) if (this.recipes.delete(id)) { removed.push(id); n += rb.displayCount(id); }
    if (removed.length) { this.version++; rb.removed(removed); }
    return n;
  }
  /** while the saved progress is read (what it unlocks is not told of) */
  private loading = false;

  // ---------------- listeners (registerListeners and unregisterListeners)
  private register(n: AdvNode) {
    const p = this.progressOf(n);
    if (p.isDone()) return;
    for (const [name, c] of Object.entries(n.criteria)) {
      if (p.done(name) || !p.crit.has(name)) continue;
      const trigger = short(String(c.trigger ?? '')), key = n.id + '\n' + name;
      let m = this.listeners.get(trigger); if (!m) this.listeners.set(trigger, (m = new Map()));
      if (m.has(key)) continue;
      const l: Listener = { node: n, crit: name, cond: c.conditions ?? {}, keys: KEYED.has(trigger) ? this.keysOf(trigger, c.conditions ?? {}) : null };
      m.set(key, l);
      if (KEYED.has(trigger)) {
        let k = this.keyed.get(trigger); if (!k) this.keyed.set(trigger, (k = { by: new Map(), rest: new Set() }));
        if (l.keys) for (const x of l.keys) { let s = k.by.get(x); if (!s) k.by.set(x, (s = new Set())); s.add(l); } else k.rest.add(l);
      }
    }
  }
  private unregister(n: AdvNode) {
    const p = this.progressOf(n), all = p.isDone();
    for (const [name, c] of Object.entries(n.criteria)) {
      if (!all && !p.done(name)) continue;
      const trigger = short(String(c.trigger ?? '')), m = this.listeners.get(trigger), l = m?.get(n.id + '\n' + name);
      if (!m || !l) continue;
      m.delete(n.id + '\n' + name);
      const k = this.keyed.get(trigger);
      if (k) { if (l.keys) for (const x of l.keys) k.by.get(x)?.delete(l); else k.rest.delete(l); }
    }
  }
  /** the keys a listener is found by: the items a lone item predicate names, the recipe unlocked */
  private keysOf(trigger: string, c: any): string[] | null {
    if (trigger === 'recipe_unlocked') return c.recipes !== undefined && !list(c.recipes).some((r) => r.startsWith('#')) ? list(c.recipes) : null;
    const items = c.items;
    if (c.slots || !Array.isArray(items) || items.length !== 1) return null;
    const p = items[0];
    if (!p || typeof p !== 'object' || Object.keys(p).some((k) => k !== 'items') || p.items === undefined) return null;
    const out: string[] = [];
    for (const s of list(p.items)) {
      if (s.startsWith('#')) out.push(...(this.g.survival.gameData.itemTags?.[s.slice(1)] ?? []));
      else out.push(s);
    }
    return out;
  }
  /** SimpleCriterionTrigger.trigger: the listeners of a trigger whose conditions hold (the player's own last), then each is awarded */
  fire(trigger: string, match: (c: any) => boolean, keys?: Iterable<string>) {
    const m = this.listeners.get(trigger); if (!m || !m.size) return;
    let cands: Iterable<Listener> = m.values();
    const k = keys ? this.keyed.get(trigger) : undefined;
    if (k && keys) { const s = new Set<Listener>(k.rest); for (const x of keys) for (const l of k.by.get(x) ?? []) s.add(l); cands = s; }
    const hits: Listener[] = [];
    let pctx: Ctx | null = null;
    for (const l of cands) {
      if (!match(l.cond)) continue;
      if (l.cond.player !== undefined) { pctx ??= this.playerCtx(); if (!this.cond(l.cond.player, pctx)) continue; }
      hits.push(l);
    }
    for (const l of hits) this.award(l.node, l.crit);
  }

  // ---------------- the client's side: what can be seen, the toasts (flushDirty and ClientAdvancements.update)
  /** AdvancementVisibilityEvaluator: done, or a done one at most two up the tree, and nothing hidden between */
  private updateVisibility(root: AdvNode, added: Set<string>, removed: Set<string>) {
    const stack: ('show' | 'hide' | 'none')[] = ['none', 'none', 'none'];
    const visit = (n: AdvNode): boolean => {
      const self = this.progressOf(n).isDone();
      stack.push(!n.display ? 'hide' : self ? 'show' : n.display.hidden ? 'hide' : 'none');
      let any = self;
      for (const c of n.children) any = visit(c) || any;
      let vis = any;
      if (!vis) for (let i = 0; i <= 2; i++) { const r = stack[stack.length - 1 - i]; if (r === 'show') { vis = true; break; } if (r === 'hide') break; }
      stack.pop();
      if (vis) { if (!this.visible.has(n.id)) { this.visible.add(n.id); added.add(n.id); if (this.progress.has(n.id)) this.changed.add(n.id); } }
      else if (this.visible.delete(n.id)) removed.add(n.id);
      return any;
    };
    visit(root);
  }
  /** PlayerAdvancements.flushDirty, at the end of the player's tick: what changed of what can be seen goes to the client */
  flush(show = true) {
    if (!this.ready || !this.saveId) return;
    if (!this.firstPacket && !this.rootsToUpdate.size && !this.changed.size) return;
    const added = new Set<string>(), removed = new Set<string>();
    for (const r of this.rootsToUpdate) this.updateVisibility(r, added, removed);
    this.rootsToUpdate.clear();
    const progress: AdvNode[] = [];
    for (const id of this.changed) if (this.visible.has(id)) progress.push(this.nodes.get(id)!);
    this.changed.clear();
    const reset = this.firstPacket; this.firstPacket = false;
    if (!progress.length && !added.size && !removed.size) return;
    // ClientAdvancements.update: a toast for each one now made (not for what a fresh start sends)
    if (!reset && show) for (const n of progress) if (this.progressOf(n).isDone() && n.display?.showToast) this.onToast?.(n);
    this.version++;
  }

  // ---------------- the predicates
  private playerCtx(): Ctx { const e = this.ent(this.g.player)!; return { ent: e, origin: [e.x, e.y, e.z] }; }
  /** EntityPredicate.createContext: the entity, seen from where the player is */
  private entityCtx(e: Ent | null): Ctx { const p = this.g.player; return { ent: e, origin: [p.x, p.y, p.z] }; }
  /** LootItemCondition.test in an advancement's context */
  cond(c: any, ctx: Ctx): boolean {
    if (c === undefined || c === null) return true;
    if (Array.isArray(c)) return c.every((x) => this.cond(x, ctx));
    if (typeof c === 'string') { const p = this.g.survival.gameData.predicates?.[short(c)]; return p ? this.cond(p, ctx) : false; }
    switch (short(String(c.type ?? c.condition ?? ''))) {
      case 'all_of': return (c.terms ?? []).every((t: any) => this.cond(t, ctx));
      case 'any_of': return (c.terms ?? []).some((t: any) => this.cond(t, ctx));
      case 'inverted': return !this.cond(c.term, ctx);
      case 'entity_properties': {
        // only the entity of the context (an advancement's has no attacker)
        if ((c.entity ?? 'this') !== 'this') return false;
        return c.predicate === undefined ? !!ctx.ent : this.entity(c.predicate, ctx.ent ?? null, ctx.origin ?? null);
      }
      case 'location_check': {
        const o = ctx.origin; if (!o) return false;
        return c.predicate === undefined || this.location(c.predicate, o[0] + (c.offsetX ?? 0), o[1] + (c.offsetY ?? 0), o[2] + (c.offsetZ ?? 0));
      }
      // MatchBlock (BlockStatePropertyCondition): the block of the context
      case 'match_block': case 'block_state_property': return ctx.state !== undefined && this.blockMatches(c.blocks ?? c.block, c.state ?? c.properties, ctx.state);
      case 'match_tool': return ctx.tool !== undefined && (c.predicate === undefined || this.item(c.predicate, ctx.tool));
      case 'random_chance': return Math.random() < this.num(c.chance, ctx, false);
      // (no enchantment, explosion or killer in these contexts)
      case 'random_chance_with_enchanted_bonus': return Math.random() < this.num(c.unenchanted_chance ?? 0, ctx, false);
      case 'survives_explosion': return true;
      case 'table_bonus': return Math.random() < (Array.isArray(c.chances) ? c.chances[0] ?? 0 : 0);
      // EntityHasScoreCondition: the entity's score in each objective, within its range
      case 'entity_scores': {
        if ((c.entity ?? 'this') !== 'this' || !ctx.holder) return false;
        const sb = this.g.scoreboard;
        for (const [obj, range] of Object.entries(c.scores ?? {})) {
          if (!sb.objectives.has(obj)) return false;
          const s = sb.get(ctx.holder, obj); if (!s || !this.intRange(range, s.value, ctx)) return false;
        }
        return true;
      }
      // WeatherCheck: rain and thunder as the overworld has them
      case 'weather_check': {
        const w = this.g.weather;
        if (c.raining !== undefined && !!c.raining !== w.isRaining()) return false;
        return c.thundering === undefined || !!c.thundering === w.isThundering();
      }
      // TimeCheck: the ticks of a clock (the overworld's day, the End's), over a period, within a range
      case 'time_check': {
        const clock = short(String(c.clock ?? 'overworld'));
        let t = clock === 'the_end' ? this.g.endClock.total : this.g.dayTime;
        if (typeof c.period === 'number' && c.period !== 0) t %= c.period;
        return this.intRange(c.value, Math.trunc(t), ctx);
      }
      case 'int_value_check': return this.intRange(c.test, this.num(c.value, ctx, true), ctx);
      case 'float_value_check': return this.floatRange(c.test, this.num(c.value, ctx, false), ctx);
      // EnvironmentAttributeCheck: an environment attribute where the context is, equal to the value given
      case 'environment_attribute_check': return envEquals(this.envValue(c.attribute, ctx), c.value);
      // EnchantmentActiveCheck: only an enchantment's effect has an enchantment to be active or not
      case 'enchantment_active_check': return false;
    }
    return false;
  }
  /**
   * EnvironmentAttributeSystem.getValue for a context: the dimension's value with the modifier of the biome at its origin
   * (the player's place without one) and the timelines at the time of day; undefined for an attribute this port has not
   */
  private envValue(attr: unknown, ctx: Ctx): unknown {
    const g = this.g, name = short(String(attr ?? '')), o = ctx.origin ?? [g.player.x, g.player.y, g.player.z];
    const biome = g.world.biomeNames.indexOf(g.biomeNameAt(Math.floor(o[0]), Math.floor(o[1]), Math.floor(o[2])));
    try { return g.env.point(name, Math.max(0, biome), g.dayTime); } catch { return undefined; }
  }
  /** IntRangePredicate: one number (a provider), or a lower and an upper bound (each a provider) */
  private intRange(r: any, v: number, ctx: Ctx): boolean {
    if (r === undefined || r === null) return true;
    if (typeof r === 'object' && !Array.isArray(r) && r.type === undefined) return (r.min === undefined || v >= this.num(r.min, ctx, true)) && (r.max === undefined || v <= this.num(r.max, ctx, true));
    return v === this.num(r, ctx, true);
  }
  private floatRange(r: any, v: number, ctx: Ctx): boolean {
    if (r === undefined || r === null) return true;
    if (typeof r === 'object' && !Array.isArray(r) && r.type === undefined) return (r.min === undefined || v >= this.num(r.min, ctx, false)) && (r.max === undefined || v <= this.num(r.max, ctx, false));
    return v === this.num(r, ctx, false);
  }
  /**
   * ContextIntProvider and ContextFloatProvider: a number, a named one, or one worked out (a random one, a score, a number
   * in a storage, sums and products, a condition's choice). An integer that cannot be worked out (a division by zero, an
   * overflow) is 0 here (getInt), and an error from `numUnsafe` (getIntUnsafe)
   */
  num(p: any, ctx: Ctx, int: boolean): number {
    if (!int) return this.numF(p, ctx, 0);
    try { return this.numI(p, ctx, 0); } catch (e) { if (e instanceof ArithmeticError) return 0; throw e; }
  }
  numUnsafe(p: any, ctx: Ctx, int: boolean): number { return int ? this.numI(p, ctx, 0) : this.numF(p, ctx, 0); }
  private numI(p: any, ctx: Ctx, depth: number): number {
    if (depth > 64) return 0;
    if (typeof p === 'number') return p | 0;
    if (typeof p === 'string') return this.numI(this.g.survival.gameData.numbers?.[short(p)] ?? 0, ctx, depth + 1);
    if (!p || typeof p !== 'object') return 0;
    const n = (q: any) => this.numI(q, ctx, depth + 1), all = (): number[] => (Array.isArray(p.inputs) ? p.inputs.map(n) : []);
    const exact = (v: number) => { if (!Number.isFinite(v) || v !== (v | 0)) throw new ArithmeticError('integer overflow'); return v; };
    switch (short(String(p.type ?? 'constant'))) {
      case 'constant': return Number(p.value ?? 0) | 0;
      case 'uniform': { const lo = n(p.min), hi = n(p.max); return lo >= hi ? lo : lo + Math.floor(Math.random() * (hi - lo + 1)); }
      case 'binomial': { const k = n(p.n), pr = this.numF(p.p, ctx, depth + 1); let c = 0; for (let i = 0; i < k; i++) if (Math.random() < pr) c++; return c; }
      case 'add': return all().reduce((a, b) => (a + b) | 0, 0);
      case 'mul': return all().reduce((a, b) => Math.imul(a, b), 1);
      case 'min': { const v = all(); return v.length ? Math.min(...v) : 0; }
      case 'max': { const v = all(); return v.length ? Math.max(...v) : 0; }
      case 'avg': { const v = all(); if (!v.length) throw new ArithmeticError('/ by zero'); return Math.trunc(v.reduce((a, b) => a + b, 0) / v.length); }
      case 'sub': return (n(p.left) - n(p.right)) | 0;
      case 'div': { const l = n(p.left), r = n(p.right); if (r === 0) throw new ArithmeticError('/ by zero'); return Math.trunc(l / r) | 0; }
      case 'mod': { const l = n(p.left), r = n(p.right); if (r === 0) throw new ArithmeticError('/ by zero'); return l % r; }
      case 'floor_div': { const l = n(p.left), r = n(p.right); if (r === 0) throw new ArithmeticError('/ by zero'); return Math.floor(l / r); }
      case 'floor_mod': { const l = n(p.left), r = n(p.right); if (r === 0) throw new ArithmeticError('/ by zero'); return ((l % r) + r) % r; }
      case 'abs': return exact(Math.abs(n(p.input)));
      case 'negate': return exact(-n(p.input));
      case 'pow': return exact(Math.pow(n(p.base), n(p.exponent)));
      case 'from_float': { const v = this.numF(p.input ?? p.value, ctx, depth + 1); if (!Number.isFinite(v)) throw new ArithmeticError('Value ' + v + " can't be safely converted to int"); return exact(Math.trunc(v)); }
      case 'conditional': return this.cond(p.condition, ctx) ? n(p.on_true) : p.on_false === undefined ? 0 : n(p.on_false);
      case 'score': { const v = this.scoreOf(p, ctx); return v !== null ? v : p.fallback === undefined ? 0 : n(p.fallback); }
      case 'storage': { const v = this.storageNumber(String(p.storage ?? ''), String(p.path ?? '')); return v !== null ? Math.trunc(v) | 0 : p.fallback === undefined ? 0 : n(p.fallback); }
      // EnvironmentAttributeValue: a numeric environment attribute where the context is
      case 'environment_attribute': { const v = this.envValue(p.attribute, ctx); return typeof v === 'number' ? Math.trunc(v) | 0 : typeof v === 'boolean' ? (v ? 1 : 0) : 0; }
      // WeightedListValue: one of the values by weight
      case 'weighted_list': return n(pickWeighted(p.distribution ?? p.values ?? []));
      // NumberDispatcher: the value of the case that matches the dispatched number, else the default
      case 'number_dispatcher': return n(this.dispatch(p, ctx, true));
    }
    return 0;
  }
  /** NumberDispatcher: the first of the cases whose condition holds, else the fallback (default) */
  private dispatch(p: any, ctx: Ctx, _int: boolean): unknown {
    for (const k of Array.isArray(p.cases) ? p.cases : []) if (this.cond(k.condition ?? k.when, ctx)) return k.value ?? k.result;
    return p.default ?? p.fallback ?? 0;
  }
  private numF(p: any, ctx: Ctx, depth: number): number {
    if (depth > 64) return 0;
    const f = Math.fround;
    if (typeof p === 'number') return f(p);
    if (typeof p === 'string') return this.numF(this.g.survival.gameData.numbers?.[short(p)] ?? 0, ctx, depth + 1);
    if (!p || typeof p !== 'object') return 0;
    const n = (q: any) => this.numF(q, ctx, depth + 1), all = (): number[] => (Array.isArray(p.inputs) ? p.inputs.map(n) : []);
    switch (short(String(p.type ?? 'constant'))) {
      case 'constant': return f(Number(p.value ?? 0));
      case 'uniform': { const lo = n(p.min), hi = n(p.max); return lo >= hi ? lo : f(lo + Math.random() * (hi - lo)); }
      case 'add': return all().reduce((a, b) => f(a + b), 0);
      case 'mul': return all().reduce((a, b) => f(a * b), 1);
      case 'min': { const v = all(); return v.length ? Math.min(...v) : 0; }
      case 'max': { const v = all(); return v.length ? Math.max(...v) : 0; }
      case 'avg': { const v = all(); return v.length ? f(v.reduce((a, b) => a + b, 0) / v.length) : NaN; }
      case 'sub': return f(n(p.left) - n(p.right));
      case 'div': return f(n(p.left) / n(p.right));
      case 'mod': return f(n(p.left) % n(p.right));
      case 'abs': return Math.abs(n(p.input));
      case 'negate': return -n(p.input);
      case 'pow': return f(Math.pow(n(p.base), n(p.exponent)));
      case 'from_int': case 'from_integer': return f(this.num(p.input ?? p.value, ctx, true));
      case 'conditional': return this.cond(p.condition, ctx) ? n(p.on_true) : p.on_false === undefined ? 0 : n(p.on_false);
      case 'score': { const v = this.scoreOf(p, ctx); return v !== null ? f(v * (typeof p.scale === 'number' ? p.scale : 1)) : p.fallback === undefined ? 0 : n(p.fallback); }
      case 'storage': { const v = this.storageNumber(String(p.storage ?? ''), String(p.path ?? '')); return v !== null ? f(v) : p.fallback === undefined ? 0 : n(p.fallback); }
      case 'environment_attribute': { const v = this.envValue(p.attribute, ctx); return typeof v === 'number' ? f(v) : typeof v === 'boolean' ? (v ? 1 : 0) : 0; }
      case 'weighted_list': return n(pickWeighted(p.distribution ?? p.values ?? []));
      case 'number_dispatcher': return n(this.dispatch(p, ctx, false));
      // the float operations an int provider has not: rounding, trigonometry, roots, the length of a vector of inputs
      case 'floor': return Math.floor(n(p.input));
      case 'ceil': return Math.ceil(n(p.input));
      case 'round': return Math.round(n(p.input));
      case 'truncate': return Math.trunc(n(p.input));
      case 'sin': return f(Math.sin(n(p.input)));
      case 'cos': return f(Math.cos(n(p.input)));
      case 'sqrt': return f(Math.sqrt(n(p.input)));
      case 'length': return f(Math.sqrt(all().reduce((a, b) => a + b * b, 0)));
    }
    return 0;
  }
  /** ScoreboardValue: the score of the context's entity (or of a name given), or null when there is none */
  private scoreOf(p: any, ctx: Ctx): number | null {
    const t = p.target, type = typeof t === 'object' && t ? short(String(t.type ?? 'context')) : 'context';
    const target = typeof t === 'string' ? t : t?.target ?? 'this';
    const name = type === 'fixed' ? String(t.name ?? '') : target === 'this' ? ctx.holder ?? null : target === 'target_entity' ? ctx.targetHolder ?? null : null;
    if (name === null || !this.g.scoreboard.objectives.has(String(p.score))) return null;
    return this.g.scoreboard.get(name, String(p.score))?.value ?? null;
  }
  /** StoredNumberAccess: the one numeric tag at the path of a command storage */
  storageNumber: (storage: string, path: string) => number | null = () => null;
  /** ExecuteCommand.checkCustomPredicate: a predicate tested with the source's entity (THIS_ENTITY) and position (ORIGIN) */
  testPredicate(p: unknown, ent: unknown, origin: [number, number, number], holder: string | null): boolean {
    return this.cond(p, { ent: this.ent(ent), origin, holder });
  }
  /** ComputeCommand: a number provider worked out in a command's context (LootContextSources); an ArithmeticError when it cannot be */
  compute(p: unknown, int: boolean, c: { ent: unknown; origin: [number, number, number]; holder: string | null; state?: number; targetHolder?: string | null }): number {
    return this.numUnsafe(p, { ent: this.ent(c.ent), origin: c.origin, holder: c.holder, state: c.state, targetHolder: c.targetHolder }, int);
  }
  /** BlockPredicate's blocks and StatePropertiesPredicate against a state */
  private blockMatches(blocks: unknown, state: any, s: number): boolean {
    const b = this.g.blocks, name = b.name(s);
    if (blocks !== undefined) {
      const ok = list(blocks).some((x) => (x.startsWith('#') ? (this.g.worldgen.blockTags['minecraft:' + x.slice(1)] ?? []).some((n: string) => short(n) === name) : x === name));
      if (!ok) return false;
    }
    if (state) for (const k in state) {
      const want = state[k], have = b.get(s, k);
      if (have === undefined) return false;
      if (typeof want === 'object' && want !== null) {
        const num = (v: string) => (/^-?\d+$/.test(v) ? +v : v);
        if (want.min !== undefined && num(have) < num(String(want.min))) return false;
        if (want.max !== undefined && num(have) > num(String(want.max))) return false;
      } else if (String(want) !== have) return false;
    }
    return true;
  }
  /** LocationPredicate.matches at a point */
  location(p: any, x: number, y: number, z: number): boolean {
    const g = this.g;
    if (p.position && (!bounds(p.position.x, x) || !bounds(p.position.y, y) || !bounds(p.position.z, z))) return false;
    if (p.dimension !== undefined && short(String(p.dimension)) !== short(g.dim)) return false;
    const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    const loaded = !!g.world.get(bx >> 4, bz >> 4);
    if (p.biomes !== undefined) {
      if (!loaded) return false;
      const here = g.mobs.biomeAt(bx, by, bz);
      if (!list(p.biomes).some((b) => (b.startsWith('#') ? ((g.worldgen as { biomeTags?: Record<string, string[]> }).biomeTags?.['minecraft:' + b.slice(1)] ?? []).some((n: string) => short(n) === here) : b === here))) return false;
    }
    if (p.structures !== undefined) {
      if (!loaded) return false;
      const ids = list(p.structures).flatMap((s) => (s.startsWith('#') ? g.worldgen.structureTags?.['minecraft:' + s.slice(1)] ?? [] : ['minecraft:' + s]));
      if (!ids.some((id) => g.world.structureAt(bx, by, bz, id, true))) return false;
    }
    if (p.smokey !== undefined && (!loaded || !!p.smokey !== g.beehives.sedated(bx, by, bz))) return false;
    if (p.light !== undefined) { const l = g.world.getLight(bx, by, bz); if (l < 0 || !bounds(p.light.light, Math.max(l >> 4, l & 15))) return false; }
    if (p.block !== undefined) {
      const s = g.world.getState(bx, by, bz);
      if (!this.blockMatches(p.block.blocks, p.block.state, s)) return false;
      if (p.block.nbt !== undefined) return false;
    }
    if (p.fluid !== undefined) {
      const name = this.fluidName(g.world.getState(bx, by, bz));
      if (p.fluid.fluids !== undefined && !list(p.fluid.fluids).some((f) => (f.startsWith('#') ? (f === '#water' ? name.endsWith('water') : f === '#lava' ? name.endsWith('lava') : false) : f === name))) return false;
    }
    if (p.can_see_sky !== undefined) { const l = g.world.getLight(bx, by, bz); if (((l & 15) >= 15) !== !!p.can_see_sky) return false; }
    return true;
  }
  /** the fluid of a block: lava, water (also what is waterlogged) or none */
  private fluidName(s: number): string { const b = this.g.blocks, n = b.name(s); return n === 'lava' ? 'lava' : n === 'water' || n === 'bubble_column' || b.get(s, 'waterlogged') === 'true' ? 'water' : 'empty'; }
  /** DistancePredicate: the distances along each axis, across the ground and in all, from the first point to the second */
  distance(p: any, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
    const xd = f(x0 - x1), yd = f(y0 - y1), zd = f(z0 - z1);
    if (!bounds(p.x, Math.abs(xd)) || !bounds(p.y, Math.abs(yd)) || !bounds(p.z, Math.abs(zd))) return false;
    return boundsSqr(p.horizontal, f(f(xd * xd) + f(zd * zd))) && boundsSqr(p.absolute, f(f(f(xd * xd) + f(yd * yd)) + f(zd * zd)));
  }
  private entityTypeMatches(spec: unknown, type: string): boolean {
    const tags = this.g.survival.gameData.entityTags ?? {};
    return list(spec).some((s) => (s.startsWith('#') ? !!tags[s.slice(1)]?.includes(type) : s === type));
  }
  /** EntityPredicate: every part of it holds for the entity (one the port does not know of does not) */
  entity(p: any, e: Ent | null, origin: [number, number, number] | null): boolean {
    if (!e) return false;
    for (const key in p) {
      const v = p[key];
      switch (key) {
        case 'entity_type': if (!this.entityTypeMatches(v, e.type)) return false; break;
        case 'location': if (!this.location(v, e.x, e.y, e.z)) return false; break;
        case 'stepping_on': {
          if (!e.onGround) return false;
          // Entity.getOnPos: the block under the feet, at its centre
          if (!this.location(v, Math.floor(e.x) + 0.5, Math.floor(e.y - 0.2) + 0.5, Math.floor(e.z) + 0.5)) return false;
          break;
        }
        case 'distance': if (!origin || !this.distance(v, origin[0], origin[1], origin[2], e.x, e.y, e.z)) return false; break;
        case 'flags': {
          if (v.is_on_ground !== undefined && !!e.onGround !== v.is_on_ground) return false;
          if (v.is_on_fire !== undefined && !!e.onFire !== v.is_on_fire) return false;
          if (v.is_sneaking !== undefined && !!e.crouching !== v.is_sneaking) return false;
          if (v.is_sprinting !== undefined && !!e.sprinting !== v.is_sprinting) return false;
          if (v.is_swimming !== undefined && !!e.swimming !== v.is_swimming) return false;
          if (v.is_flying !== undefined && (!!e.living && !!e.flying) !== v.is_flying) return false;
          if (v.is_in_water !== undefined && !!e.inWater !== v.is_in_water) return false;
          if (v.is_fall_flying !== undefined && e.living && !!e.fallFlying !== v.is_fall_flying) return false;
          if (v.is_baby !== undefined && e.living && !!e.baby !== v.is_baby) return false;
          break;
        }
        case 'equipment': {
          if (!e.living || !e.slot) return false;
          // (26.4: the saddle slot too)
          for (const s of ['head', 'chest', 'legs', 'feet', 'body', 'saddle', 'mainhand', 'offhand']) if (v[s] !== undefined && !this.item(v[s], e.slot(s))) return false;
          break;
        }
        case 'vehicle': if (!this.entity(v, e.vehicle?.() ?? null, origin)) return false; break;
        case 'passenger': if (!(e.passengers?.() ?? []).some((x) => this.entity(v, x, origin))) return false; break;
        case 'components': { const c = e.components?.() ?? {}; for (const k in v) if (c[k] !== short(String(v[k]))) return false; break; }
        case 'effects': if (!this.effects(v, e.effects?.() ?? null)) return false; break;
        case 'type_specific/player': if (!e.isPlayer || !this.player(v)) return false; break;
        case 'type_specific/lightning': {
          if (!e.lightning) return false;
          if (!bounds(v.blocks_set_on_fire, e.lightning.fires)) return false;
          if (v.entity_struck !== undefined && !e.lightning.hit.some((h) => this.entity(v.entity_struck, h, origin))) return false;
          break;
        }
        default: return false;
      }
    }
    return true;
  }
  /** MobEffectsPredicate: each effect named is on, at a level and for a time in range */
  private effects(p: any, have: Map<string, { amp: number; dur: number; ambient?: boolean; particles?: boolean }> | null): boolean {
    if (!have) return false;
    for (const id in p) {
      const e = have.get(id), q = p[id] ?? {};
      if (!e) return false;
      if (!bounds(q.amplifier, e.amp) || !bounds(q.duration, e.dur)) return false;
      if (q.ambient !== undefined && !!e.ambient !== q.ambient) return false;
      if (q.visible !== undefined && (e.particles !== false) !== q.visible) return false;
    }
    return true;
  }
  /** PlayerPredicate: level, game mode, food, statistics, recipes, advancements, what the player looks at */
  private player(p: any): boolean {
    const g = this.g, sv = g.survival;
    if (!bounds(p.level, sv.xpLevel)) return false;
    if (p.gamemode !== undefined && !list(p.gamemode).includes(sv.mode)) return false;
    if (p.food && (!bounds(p.food.level, sv.food) || !bounds(p.food.saturation, sv.saturation))) return false;
    for (const s of p.stats ?? []) {
      const type = short(String(s.type ?? '')), stat = short(String(s.stat ?? ''));
      if (!bounds(s.value, sv.stats.get(type as never, stat))) return false;
    }
    for (const r in p.recipes ?? {}) if (this.recipes.has(r) !== !!p.recipes[r]) return false;
    for (const id in p.advancements ?? {}) {
      const n = this.nodes.get(id), want = p.advancements[id]; if (!n) return false;
      const pr = this.progressOf(n);
      if (typeof want === 'boolean') { if (pr.isDone() !== want) return false; }
      else for (const c in want) if (pr.done(c) !== !!want[c]) return false;
    }
    if (p.looking_at !== undefined) {
      const t = this.lookingAt(); if (!t || !this.entity(p.looking_at, t, [g.player.x, g.player.y, g.player.z])) return false;
    }
    return true;
  }
  /** PlayerPredicate.lookingAt: the entity a hundred blocks along the view that nothing solid hides */
  private lookingAt(): Ent | null {
    const g = this.g, p = g.player, d = p.look(), ey = p.y + p.eyeHeight;
    const hit = g.mobs.pick(p.x, ey, p.z, d[0], d[1], d[2], 100);
    if (!hit) return null;
    const m = hit.mob, block = g.clip(p.x, ey, p.z, m.x - p.x, m.eyeY - ey, m.z - p.z, Math.hypot(m.x - p.x, m.eyeY - ey, m.z - p.z), false, true);
    return block ? null : this.ent(m);
  }
  /** ItemPredicate: the item, the count, exact components and component predicates */
  item(p: any, st: ItemStack | null | undefined): boolean {
    if (!st || st.count <= 0) return false;
    const sv = this.g.survival;
    if (p.items !== undefined && !sv.items.matches(st.id, list(p.items))) return false;
    if (!bounds(p.count, st.count)) return false;
    for (const k in p.components ?? {}) if (!this.component(k, p.components[k], st)) return false;
    for (const k in p.predicates ?? {}) if (!this.componentPredicate(k, p.predicates[k], st)) return false;
    return true;
  }
  /** DataComponentExactPredicate: a component as given (what the port keeps of it) */
  private component(k: string, want: any, st: ItemStack): boolean {
    switch (k) {
      case 'damage': return (st.damage ?? 0) === want;
      case 'banner_patterns': return JSON.stringify((st.patterns ?? []).map((l) => [l.pattern, l.color])) === JSON.stringify((want as any[]).map((l) => [short(String(l.pattern)), String(l.color)]));
      case 'item_name': return (st.itemName ?? null) === (typeof want === 'string' ? want : want?.translate ?? null);
      case 'potion_contents': return (st.potion ?? null) === short(String(typeof want === 'string' ? want : want?.potion ?? ''));
      case 'rarity': return (st.rarity ?? this.g.itemData.get(st.id, 'rarity') ?? 'common') === want;
      case 'custom_name': return st.name !== undefined && st.name === (typeof want === 'string' ? want : want?.text);
    }
    return false;
  }
  /** a component predicate by its type, for the item predicates of commands */
  componentTest(k: string, want: unknown, st: ItemStack): boolean { return this.componentPredicate(k, want, st); }
  /** the component predicates (DataComponentPredicates): enchantments, a jukebox song, damage, a potion */
  private componentPredicate(k: string, want: any, st: ItemStack): boolean {
    const sv = this.g.survival;
    switch (k) {
      case 'enchantments': case 'stored_enchantments': {
        const have = (k === 'enchantments' ? st.ench : st.stored) ?? {};
        for (const e of want ?? []) {
          const ids = e.enchantments === undefined ? Object.keys(have) : list(e.enchantments).flatMap((x) => (x.startsWith('#') ? sv.ench.source(x) ?? [] : [x]));
          if (!ids.some((id: string) => (have[id] ?? 0) > 0 && bounds(e.levels, have[id]))) return false;
        }
        return true;
      }
      case 'jukebox_playable': return this.g.itemData.get(st.id, 'jukebox_playable') !== undefined && (want?.song === undefined || list(want.song).includes(short(String(this.g.itemData.get(st.id, 'jukebox_playable')))));
      case 'damage': { const max = this.g.itemData.get(st.id, 'max_damage') ?? 0; return bounds(want?.damage, st.damage ?? 0) && bounds(want?.durability, max - (st.damage ?? 0)); }
      case 'potion_contents': return list(want).includes(st.potion ?? '');
    }
    return false;
  }
  /** DamagePredicate: dealt, taken, who dealt it, blocked, and the kind of damage */
  private damage(p: any, d: Dmg, dealt: number, taken: number, blocked: boolean): boolean {
    if (!bounds(p.dealt, dealt) || !bounds(p.taken, taken)) return false;
    if (p.source_entity !== undefined && !this.entity(p.source_entity, d.source ?? null, this.here())) return false;
    if (p.blocked !== undefined && p.blocked !== blocked) return false;
    return p.type === undefined || this.damageSource(p.type, d);
  }
  private here(): [number, number, number] { const p = this.g.player; return [p.x, p.y, p.z]; }
  /** DamageSourcePredicate: the damage type's tags, the direct and the causing entity, whether those are one */
  private damageSource(p: any, d: Dmg): boolean {
    const tags = this.g.survival.gameData.damageTags ?? {};
    for (const t of p.tags ?? []) { const id = String(t.id).replace(/^#/, ''); if (!!tags[id]?.includes(d.type) !== !!t.expected) return false; }
    if (p.direct_entity !== undefined && !this.entity(p.direct_entity, d.direct ?? null, this.here())) return false;
    if (p.source_entity !== undefined && !this.entity(p.source_entity, d.source ?? null, this.here())) return false;
    if (p.is_direct !== undefined && ((d.direct ?? null) === (d.source ?? null)) !== p.is_direct) return false;
    return true;
  }

  // ---------------- entities as the predicates see them
  /** the player, a mob, a boat or a minecart as an Ent (an Ent as it is) */
  ent(x: unknown): Ent | null {
    if (!x) return null;
    const g = this.g;
    if (x === g.player || (x as { isPlayer?: boolean }).isPlayer === true) return this.playerEnt();
    if (x instanceof Mob) return this.mobEnt(x);
    const o = x as Record<string, any>;
    if (o.isBoat) return { type: String(o.item), x: o.x, y: o.y, z: o.z, onGround: o.onGround, onFire: (o.fire ?? 0) > 0, inWater: o.inWater, passengers: () => (o.riders as unknown[]).map((r) => this.ent(r)).filter((r): r is Ent => !!r) };
    if (typeof o.type === 'string' && 'onRails' in o) return { type: o.type, x: o.x, y: o.y, z: o.z, onGround: o.onGround, inWater: o.inWater, passengers: () => (o.rider ? [this.ent(o.rider)].filter((r): r is Ent => !!r) : []) };
    if (typeof o.type === 'string' && typeof o.x === 'number') return o as Ent;
    return null;
  }
  private playerEnt(): Ent {
    const g = this.g, p = g.player, sv = g.survival, inv = sv.inv.items;
    const SLOTS: Record<string, number> = { feet: 36, legs: 37, chest: 38, head: 39, offhand: 40 };
    return {
      type: 'player', isPlayer: true, living: true, x: p.x, y: p.y, z: p.z,
      onGround: p.onGround, onFire: sv.fireTicks > 0, crouching: p.crouching, sprinting: p.sprinting, swimming: p.swimming,
      flying: p.fallFlying || p.flying, fallFlying: p.fallFlying, inWater: p.inWater, baby: false,
      slot: (s) => (s === 'mainhand' ? inv[sv.inv.selected] : SLOTS[s] !== undefined ? inv[SLOTS[s]] : null) ?? null,
      vehicle: () => this.ent(p.vehicle), passengers: () => [],
      effects: () => sv.effects.list,
    };
  }
  mobEnt(m: Mob): Ent {
    const d = m.data, ar = (d.armor as (ItemStack | null)[] | undefined) ?? [];
    const one = (id: unknown): ItemStack | null => (typeof id === 'string' ? { id, count: 1 } : null);
    return {
      type: m.def.type, living: true, x: m.x, y: m.y, z: m.z,
      onGround: m.onGround, onFire: m.fireTicks > 0, sprinting: m.sprinting, inWater: m.inWater, baby: m.baby,
      slot: (s) => {
        switch (s) {
          case 'mainhand': return (d.handStack as ItemStack | undefined) ?? one(m.hand);
          case 'offhand': return (d.offStack as ItemStack | undefined) ?? one(d.offhand);
          case 'head': return ar[0] ?? (d.head as ItemStack | undefined) ?? null;
          case 'chest': return ar[1] ?? null;
          case 'legs': return ar[2] ?? null;
          case 'feet': return ar[3] ?? null;
          case 'body': return (d.body as ItemStack | undefined) ?? null;
          case 'saddle': return d.saddle && typeof d.saddle === 'object' ? (d.saddle as ItemStack) : d.saddle ? { id: 'saddle', count: 1 } : null;
        }
        return null;
      },
      vehicle: () => this.ent(m.vehicle), passengers: () => m.riders.map((r) => this.ent(r)).filter((r): r is Ent => !!r),
      components: () => this.g.mobs.componentsOf(m),
      effects: () => m.effects.list,
    };
  }
  /** a DamageSource from the port's damage type and source: who is behind it, and what dealt it (a projectile, or the same) */
  dmgOf(type: string, src: { by?: unknown; direct?: string; fireball?: boolean; x?: number; y?: number; z?: number } | null): Dmg {
    const by = src?.by ? this.ent(src.by) : null;
    const d = src?.direct ?? (type === 'fireball' ? (src?.fireball ? 'fireball' : 'small_fireball') : DIRECT[type]);
    return { type, source: by, direct: d ? Advancements.lite(d, src?.x ?? 0, src?.y ?? 0, src?.z ?? 0) : by };
  }
  /** a projectile or another thing that is no mob, with its entity type */
  static lite(type: string, x: number, y: number, z: number): Ent { return { type, x, y, z }; }

  // ---------------- the triggers
  private on(trigger: string): boolean { return !!this.listeners.get(trigger)?.size; }
  /** InventoryChangeTrigger: a slot of the player's inventory changed (as broadcastChanges reports it, once a tick) */
  private inventoryChanged(changed: ItemStack | null) {
    if (!this.on('inventory_changed')) return;
    const items = this.g.survival.inv.items, maxStack = (s: ItemStack) => this.g.survival.items.maxStack(s.id);
    // the inventory's 43 slots: the 41 of the port, the body and saddle slots a player never fills
    let full = 0, empty = 2, occupied = 0;
    for (const s of items) { if (!s || s.count <= 0) empty++; else { occupied++; if (s.count >= maxStack(s)) full++; } }
    this.fire('inventory_changed', (c) => {
      const sl = c.slots;
      if (sl && (!bounds(sl.full, full) || !bounds(sl.empty, empty) || !bounds(sl.occupied, occupied))) return false;
      const want: any[] = c.items ?? [];
      if (!want.length) return true;
      if (want.length === 1) return !!changed && changed.count > 0 && this.item(want[0], changed);
      const left = [...want];
      for (const s of items) { if (!left.length) return true; if (s && s.count > 0) for (let i = left.length - 1; i >= 0; i--) if (this.item(left[i], s)) left.splice(i, 1); }
      return !left.length;
    }, changed ? [changed.id] : []);
  }
  /** ServerPlayer.tick and doTick: the inventory, then TICK, LEVITATION, the fall and the ride in lava, LOCATION; then flushDirty */
  tick() {
    if (!this.ready || !this.saveId) return;
    const g = this.g, p = g.player;
    this.tickCount++;
    // AbstractContainerMenu.broadcastChanges: each slot that is not what it was
    const items = g.survival.inv.items;
    for (let i = 0; i < items.length; i++) {
      const s = items[i], key = s && s.count > 0 ? JSON.stringify(s) : '';
      if (this.invSeen[i] !== key) { const first = this.invSeen[i] === undefined; this.invSeen[i] = key; if (!first || key) this.inventoryChanged(s && s.count > 0 ? s : null); }
    }
    if (this.pendingDimension && g.spawned) { const d = this.pendingDimension; this.pendingDimension = null; this.changedDimension(d.from, d.to); }
    // Entity.startRiding: STARTED_RIDING once the player sits in something new
    const v = p.vehicle; if (v && v !== this.lastVehicle) this.startedRiding(); this.lastVehicle = v;
    if (!g.survival.dead) {
      this.fire('tick', () => true);
      // LevitationTrigger: how far up since the levitation began, and for how long
      if (g.survival.effects.has('levitation')) {
        if (!this.levitationStart) { this.levitationStart = [p.x, p.y, p.z]; this.levitationTime = this.tickCount; }
        const st = this.levitationStart, dur = this.tickCount - this.levitationTime;
        this.fire('levitation', (c) => (c.distance === undefined || this.distance(c.distance, st[0], st[1], st[2], p.x, p.y, p.z)) && bounds(c.duration, dur));
      } else this.levitationStart = null;
      this.trackFall();
      this.trackLava();
      if (this.tickCount % 20 === 0) this.fire('location', () => true);
    } else { this.fallStart = null; this.levitationStart = null; this.lavaStart = null; this.explosionImpact = null; }
    this.flush();
  }
  /**
   * ServerPlayer.resetFallDistance (a fall that ended: on the ground, in water, slowed) with FALL_FROM_HEIGHT from where it
   * began, unless it killed; then trackStartFallingPosition: where a new fall begins, and an explosion that threw the player
   * up from below it counts for FALL_AFTER_EXPLOSION
   */
  private trackFall() {
    const p = this.g.player;
    if (this.fallStart && p.fallDistance <= 0) { const st = this.fallStart; this.fallStart = null; if (this.g.survival.health > 0) this.distanceTrigger('fall_from_height', st); }
    if (p.fallDistance > 0 && !this.fallStart) {
      this.fallStart = [p.x, p.y, p.z];
      const imp = this.explosionImpact;
      if (imp && imp[1] <= p.y) { const cause = this.explosionCause, st = this.fallStart; this.fire('fall_after_explosion', (c) => (c.start_position === undefined || this.location(c.start_position, imp[0], imp[1], imp[2])) && (c.distance === undefined || this.distance(c.distance, imp[0], imp[1], imp[2], st[0], st[1], st[2])) && (c.cause === undefined || (!!cause && this.cond(c.cause, this.entityCtx(cause))))); }
      this.explosionImpact = null; this.explosionCause = null;
    }
  }
  /** an explosion (a wind charge) knocked the player away: a fall that starts above it later counts from it */
  explosionKnock(x: number, y: number, z: number, cause: Ent | null) { this.explosionImpact = [x, y, z]; this.explosionCause = cause; }
  /** ServerPlayer.trackEnteredOrExitedLavaOnVehicle: RIDE_ENTITY_IN_LAVA from where the vehicle went into the lava */
  private trackLava() {
    const p = this.g.player, v = p.vehicle as { inLava?: boolean } | null;
    if (v && v.inLava) { if (!this.lavaStart) this.lavaStart = [p.x, p.y, p.z]; else this.distanceTrigger('ride_entity_in_lava', this.lavaStart); }
    if (this.lavaStart && (!v || !v.inLava)) this.lavaStart = null;
  }
  /** DistanceTrigger: from a start position to where the player is */
  private distanceTrigger(trigger: string, st: [number, number, number]) {
    const p = this.g.player;
    this.fire(trigger, (c) => (c.start_position === undefined || this.location(c.start_position, st[0], st[1], st[2])) && (c.distance === undefined || this.distance(c.distance, st[0], st[1], st[2], p.x, p.y, p.z)));
  }
  /** ChangeDimensionTrigger and the nether's NETHER_TRAVEL (ServerPlayer.triggerDimensionChangeTriggers) */
  changedDimension(from: string, to: string) {
    this.fire('changed_dimension', (c) => (c.from === undefined || short(String(c.from)) === short(from)) && (c.to === undefined || short(String(c.to)) === short(to)));
    if (short(from) === 'the_nether' && short(to) === 'overworld' && this.enteredNether) this.distanceTrigger('nether_travel', this.enteredNether);
    if (short(to) !== 'the_nether') this.enteredNether = null;
  }
  /** KilledTrigger: PLAYER_KILLED_ENTITY (the player killed it), ENTITY_KILLED_PLAYER (it killed the player), or a kill near a catalyst */
  killed(trigger: 'player_killed_entity' | 'entity_killed_player' | 'kill_mob_near_sculk_catalyst', e: Ent, d: Dmg) {
    const ctx = this.entityCtx(e);
    this.fire(trigger, (c) => (c.killing_blow === undefined || this.damageSource(c.killing_blow, d)) && (c.entity === undefined || this.cond(c.entity, ctx)));
  }
  /** PlayerHurtEntityTrigger */
  playerHurtEntity(e: Ent, d: Dmg, dealt: number, taken: number, blocked: boolean) {
    const ctx = this.entityCtx(e);
    this.fire('player_hurt_entity', (c) => (c.damage === undefined || this.damage(c.damage, d, dealt, taken, blocked)) && (c.entity === undefined || this.cond(c.entity, ctx)));
  }
  /** EntityHurtPlayerTrigger */
  entityHurtPlayer(d: Dmg, dealt: number, taken: number, blocked: boolean) {
    this.fire('entity_hurt_player', (c) => c.damage === undefined || this.damage(c.damage, d, dealt, taken, blocked));
  }
  /** a trigger of an item with an entity (PlayerInteractTrigger, PickedUpItemTrigger and the like) */
  itemEntity(trigger: string, st: ItemStack | null, e: Ent | null) {
    const ctx = this.entityCtx(e);
    this.fire(trigger, (c) => (c.item === undefined || this.item(c.item, st)) && (c.entity === undefined || (!!e && this.cond(c.entity, ctx))));
  }
  /** a trigger with only an item (ConsumeItemTrigger, UsedTotemTrigger, ShotCrossbowTrigger, FilledBucketTrigger, ...) */
  itemOnly(trigger: string, st: ItemStack | null) { this.fire(trigger, (c) => c.item === undefined || this.item(c.item, st)); }
  /** a trigger with only an entity (SummonedEntityTrigger, TameAnimalTrigger, ...) */
  entityOnly(trigger: string, e: Ent) { const ctx = this.entityCtx(e); this.fire(trigger, (c) => c.entity === undefined || this.cond(c.entity, ctx)); }
  /** ItemUsedOnLocationTrigger: PLACED_BLOCK, ITEM_USED_ON_BLOCK, ALLAY_DROP_ITEM_ON_BLOCK (the block where it happened) */
  /**
   * ItemUsedOnLocationTrigger, DefaultBlockInteractionTrigger (a block used without the item, by the main hand) and
   * AnyBlockInteractionTrigger (any use of a block that did something): the `location` predicate at the block's middle
   */
  usedOnLocation(trigger: 'placed_block' | 'item_used_on_block' | 'allay_drop_item_on_block' | 'default_block_use' | 'any_block_use', x: number, y: number, z: number, tool: ItemStack | null) {
    if (!this.on(trigger)) return;
    const ctx: Ctx = { ent: this.playerEnt(), origin: [x + 0.5, y + 0.5, z + 0.5], state: this.g.world.getState(x, y, z) };
    if (trigger !== 'default_block_use') ctx.tool = tool ?? { id: 'air', count: 0 };
    this.fire(trigger, (c) => c.location === undefined || this.cond(c.location, ctx));
  }
  /** UsedEnderEyeTrigger: the square of the level distance from the player to the stronghold the eye flies to */
  usedEnderEye(sqr: number) { if (this.on('used_ender_eye')) this.fire('used_ender_eye', (c) => c.distance === undefined || boundsSqr(c.distance, sqr)); }
  /** a trigger of a block (EnterBlockTrigger, SlideDownBlockTrigger, BeeNestDestroyedTrigger): its kind and its state */
  private blockOk(c: any, s: number): boolean { return this.blockMatches(c.blocks, c.state, s); }
  enterBlock(s: number) { if (this.on('enter_block')) this.fire('enter_block', (c) => this.blockOk(c, s)); }
  slideDownBlock(s: number) { this.fire('slide_down_block', (c) => this.blockOk(c, s)); }
  /** BeeNestDestroyedTrigger: the nest or hive, the tool, how many bees were inside */
  beeNestDestroyed(s: number, tool: ItemStack | null, bees: number) {
    this.fire('bee_nest_destroyed', (c) => this.blockOk(c, s) && (c.item === undefined || this.item(c.item, tool)) && bounds(c.num_bees_inside, bees));
  }
  /** BredAnimalsTrigger: either way round for the parents */
  bredAnimals(a: Ent, b: Ent, child: Ent | null) {
    const pa = this.entityCtx(a), pb = this.entityCtx(b), pc = child ? this.entityCtx(child) : null;
    const m = (cond: any, ctx: Ctx) => cond === undefined || this.cond(cond, ctx);
    this.fire('bred_animals', (c) => (c.child === undefined || (!!pc && this.cond(c.child, pc))) && ((m(c.parent, pa) && m(c.partner, pb)) || (m(c.parent, pb) && m(c.partner, pa))));
  }
  /** EnchantedItemTrigger */
  enchantedItem(st: ItemStack, levels: number) { this.fire('enchanted_item', (c) => (c.item === undefined || this.item(c.item, st)) && bounds(c.levels, levels)); }
  /** BrewedPotionTrigger: the potion taken out of a brewing stand */
  brewedPotion(potion: string) { this.fire('brewed_potion', (c) => c.potion === undefined || list(c.potion).includes(short(potion))); }
  /** ConstructBeaconTrigger: the beacon's levels */
  constructBeacon(levels: number) { this.fire('construct_beacon', (c) => bounds(c.level, levels)); }
  /** CuredZombieVillagerTrigger */
  curedZombieVillager(zombie: Ent, villager: Ent) {
    const zc = this.entityCtx(zombie), vc = this.entityCtx(villager);
    this.fire('cured_zombie_villager', (c) => (c.zombie === undefined || this.cond(c.zombie, zc)) && (c.villager === undefined || this.cond(c.villager, vc)));
  }
  /** TradeTrigger */
  villagerTrade(trader: Ent, st: ItemStack) { const ctx = this.entityCtx(trader); this.fire('villager_trade', (c) => (c.villager === undefined || this.cond(c.villager, ctx)) && (c.item === undefined || this.item(c.item, st))); }
  /** ItemDurabilityTrigger: the item, its durability left, the change */
  itemDurabilityChanged(st: ItemStack, newDamage: number) {
    const max = this.g.itemData.get(st.id, 'max_damage') ?? 0, oldDamage = st.damage ?? 0;
    this.fire('item_durability_changed', (c) => (c.item === undefined || this.item(c.item, st)) && bounds(c.durability, max - newDamage) && bounds(c.delta, oldDamage - newDamage));
  }
  /** EffectsChangedTrigger: an effect on the player came, changed or went (with who gave it) */
  effectsChanged(source: unknown) {
    if (!this.on('effects_changed')) return;
    const src = source ? this.ent(source) : null, sctx = src ? this.entityCtx(src) : null, mine = this.g.survival.effects.list;
    this.fire('effects_changed', (c) => (c.effects === undefined || this.effects(c.effects, mine)) && (c.source === undefined || (!!sctx && this.cond(c.source, sctx))));
  }
  /** FishingRodHookedTrigger: the rod, what the hook held, each item caught */
  fishingRodHooked(rod: ItemStack, hooked: Ent | null, caught: ItemStack[]) {
    const ectx = this.entityCtx(hooked);
    this.fire('fishing_rod_hooked', (c) => {
      if (c.rod !== undefined && !this.item(c.rod, rod)) return false;
      if (c.entity !== undefined && !(hooked && this.cond(c.entity, ectx))) return false;
      if (c.item !== undefined && !caught.some((s) => this.item(c.item, s))) return false;
      return true;
    });
  }
  /** ChanneledLightningTrigger: every entity named is among those struck */
  channeledLightning(victims: Ent[]) {
    const ctxs = victims.map((v) => this.entityCtx(v));
    this.fire('channeled_lightning', (c) => (c.victims ?? []).every((cond: any) => ctxs.some((x) => this.cond(cond, x))));
  }
  /** KilledByArrowTrigger: the victims of one shot, how many kinds, the weapon it came from */
  killedByArrow(victims: Ent[], weapon: ItemStack | null) {
    const ctxs = victims.map((v) => this.entityCtx(v)), kinds = new Set(victims.map((v) => v.type)).size;
    this.fire('killed_by_arrow', (c) => {
      if (c.fired_from_weapon !== undefined && !(weapon && this.item(c.fired_from_weapon, weapon))) return false;
      const left = [...ctxs];
      for (const cond of c.victims ?? []) { const i = left.findIndex((x) => this.cond(cond, x)); if (i < 0) return false; left.splice(i, 1); }
      return bounds(c.unique_entity_types, kinds);
    });
  }
  /** TargetBlockTrigger: the signal of the hit and the projectile */
  targetHit(signal: number, projectile: Ent) { const ctx = this.entityCtx(projectile); this.fire('target_hit', (c) => bounds(c.signal_strength, signal) && (c.projectile === undefined || this.cond(c.projectile, ctx))); }
  /** LootTableTrigger: a container's loot table was rolled for the player */
  containerLoot(table: string) { const t = short(table); this.fire('player_generates_container_loot', (c) => list(c.loot_tables).includes(t)); }
  /** RecipeCraftedTrigger and the crafter's: the recipe, and items that had to be among the ingredients */
  recipeCrafted(trigger: 'recipe_crafted' | 'crafter_recipe_crafted', recipe: string, ingredients: (ItemStack | null)[]) {
    this.fire(trigger, (c) => {
      if (!list(c.recipes).includes(recipe)) return false;
      const left = ingredients.filter((s): s is ItemStack => !!s && s.count > 0);
      for (const want of c.ingredients ?? []) { const i = left.findIndex((s) => this.item(want, s)); if (i < 0) return false; left.splice(i, 1); }
      return true;
    });
  }
  /** RecipeCraftingHolder.awardUsedRecipes: RECIPE_CRAFTED, then the recipe becomes known (not a special one, which is none of the book's) */
  usedRecipe(id: string, ingredients: (ItemStack | null)[]) {
    this.recipeCrafted('recipe_crafted', id, ingredients);
    if (!this.g.survival.recipes.isSpecial(id)) this.awardRecipes([id]);
  }
  /** UsingItemTrigger: each tick an item is in use */
  usingItem(st: ItemStack) { if (this.on('using_item')) this.itemOnly('using_item', st); }
  /** LightningStrikeTrigger: a bolt near the player and what stood near it */
  lightningStrike(bolt: Ent, bystanders: Ent[]) {
    const bctx = this.entityCtx(bolt), ctxs = bystanders.map((b) => this.entityCtx(b));
    this.fire('lightning_strike', (c) => (c.lightning === undefined || this.cond(c.lightning, bctx)) && (c.bystander === undefined || ctxs.some((x) => this.cond(c.bystander, x))));
  }
  /** SpearMobsTrigger: how many a lunge of a spear struck */
  spearMobs(count: number) { this.fire('spear_mobs', (c) => bounds(c.count, count)); }
  /** PlayerTrigger: a trigger with no conditions of its own (slept_in_bed, hero_of_the_village, avoid_vibration, ...) */
  plain(trigger: string) { this.fire(trigger, () => true); }
  /** StartRidingTrigger */
  startedRiding() { this.plain('started_riding'); }
}
