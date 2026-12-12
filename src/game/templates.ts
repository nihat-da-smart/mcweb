// StructureTemplateManager and the parts of StructureTemplate that work on the live world: the templates a world saves
// (its "generated" folder, kept in its store as the gzipped NBT files the game writes), those of its data packs, and the
// game's own (whose blocks only the generator has); fillFromWorld, which takes a template from the world, and the
// conversion of a template's file into what the generator places it from.
import type { Game } from '../engine/game';
import { type Compound, type Tag, compound, put, list, int, double, str, fromPlain } from './cmd/tag';
import { readNbt, writeNbt } from './cmd/nbtio';
import { templateFromNbt, templateSize, type TemplateJson } from '../gen/struct/templatefile';
import { blockEntityData } from './cmd/bedata';
import { entityData } from './cmd/entitydata';
import { F } from '../shared/stateinfo';
import { hasDynamicShape } from '../gen/struct/jigsaw';

interface StoreLike { getMeta<T>(k: string): Promise<T | undefined>; setMeta(k: string, v: unknown): Promise<unknown> }

/** a template as the world keeps it */
export interface Tmpl {
  /** what its file holds (StructureTemplate.save), or null for one of the game's own while only the generator has its blocks */
  tag: Compound | null;
  size: [number, number, number];
  /** StructureTemplate.author: kept while the template is loaded, never written to its file */
  author: string;
}

/** Identifier.tryParse: "namespace:path" (minecraft when there is none), null when a character is not allowed */
export function parseId(s: string): string | null {
  const i = s.indexOf(':'), path = i >= 0 ? s.slice(i + 1) : s, ns = i > 0 ? s.slice(0, i) : 'minecraft';
  if (!/^[a-z0-9_.\-/]*$/.test(path) || !/^[a-z0-9_.-]*$/.test(ns) || ns === '..') return null;
  return ns + ':' + path;
}
/** FileUtil.RESERVED_WINDOWS_FILENAMES */
const RESERVED = /^(?:.*\.|(?:COM|CLOCK\$|CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?)$/i;
/** TemplatePathFactory.createAndValidatePathToStructure: whether the template can be a file (FileUtil.decomposePath, isPathPartPortable) */
function savable(id: string): boolean {
  for (const seg of ('structure/' + id.slice(id.indexOf(':') + 1) + '.nbt').split('/')) if (seg === '.' || seg === '..' || !/^[-._a-z0-9]+$/.test(seg) || RESERVED.test(seg)) return false;
  return true;
}
const intList = (v: number[]) => list(v.map((x) => int(x)));
/** StructureTemplate.save of a template with nothing in it */
const emptyTemplate = (): Compound => compound({ blocks: list([]), palette: list([]), entities: list([]), size: intList([0, 0, 0]), DataVersion: int(5023) });
const sizeOf = templateSize;

/** NbtUtils.writeBlockState: the block's id and, unless it has but one state, its properties */
export function stateTag(g: Game, s: number): Compound {
  const b = g.blocks, c = compound({ id: str('minecraft:' + b.name(s)) });
  const props = b.propsOf(s), keys = Object.keys(props).sort();
  if (keys.length) put(c, 'properties', compound(keys.map((k): [string, Tag] => [k, str(props[k])])));
  return c;
}
/** BlockEntityType of a block whose entity the port does not keep: its id (the data is only that) */
function otherBlockEntityId(name: string, isA: (c: string) => boolean): string {
  if (name === 'moving_piston') return 'piston';
  if (isA('AbstractSkullBlock')) return 'skull';
  return name;
}

export class TemplateManager {
  /** StructureTemplateManager.structureRepository: what was looked up (null when none of the sources had it) and what was made */
  private repo = new Map<string, Tmpl | null>();
  /** the world's own templates (its generated folder): the files, by id */
  private generated = new Map<string, Uint8Array>();
  /** the templates of the data packs in use (the highest pack's file for each id) */
  private packFiles = new Map<string, Uint8Array>();
  private store: StoreLike | null = null;
  private saving: Promise<unknown> = Promise.resolve();
  constructor(private g: Game) {}
  /** the templates a world saved, read from its store */
  async open(store: StoreLike | null) {
    this.store = store; this.repo.clear(); this.generated.clear();
    const names = store ? await store.getMeta<string[]>('structures') : undefined;
    if (store && Array.isArray(names)) for (const n of names) { const b = await store.getMeta<Uint8Array>('structure:' + n); if (b instanceof Uint8Array) this.generated.set(n, b); }
  }
  /** what is being written to the store, done */
  flush(): Promise<unknown> { return this.saving; }
  /** StructureTemplateManager.onResourceManagerReload: the packs' templates anew, and nothing kept of what was looked up (the generator too) */
  reload(files: Map<string, Uint8Array>) { this.packFiles = files; this.repo.clear(); this.g.world?.setTemplateFiles(this.files()); }
  /**
   * the template files the generator takes over its own templates (the packs', the world's over them): the same manager
   * serves the world's generation, so a template saved under the name of one of the game's own takes its place there too
   */
  files(): Record<string, Uint8Array> {
    const out: Record<string, Uint8Array> = {};
    for (const [id, b] of this.packFiles) out[id] = b;
    for (const [id, b] of this.generated) if (savable(id)) out[id] = b;
    return out;
  }
  /** the generator is told what a template now is (null: as its sources have it) */
  private tell(id: string, t: Tmpl | null) {
    const bytes = t?.tag ? writeNbt(t.tag, false) : (savable(id) ? this.generated.get(id) : undefined) ?? this.packFiles.get(id) ?? null;
    this.g.world?.setTemplateFile(id, bytes);
  }
  /** a kept template changed (StructureTemplate.fillFromWorld): what the generator places from it changes with it */
  changed(id: string) { const t = this.repo.get(id); if (t?.tag) this.tell(id, t); }
  /** StructureTemplateManager.get: what is kept, else the first source that has it (the world's, the packs', the game's own) */
  get(id: string): Tmpl | null {
    if (this.repo.has(id)) return this.repo.get(id)!;
    const t = this.tryLoad(id); this.repo.set(id, t); return t;
  }
  private tryLoad(id: string): Tmpl | null {
    for (const src of [savable(id) ? this.generated : null, this.packFiles]) {
      const b = src?.get(id); if (!b) continue;
      try { const tag = readNbt(b); return { tag, size: sizeOf(tag), author: '' }; } catch { /* a file that does not read: the next source */ }
    }
    const size = this.g.world.structInfo?.templates[id];
    return size ? { tag: null, size: [size[0], size[1], size[2]], author: '' } : null;
  }
  /** StructureTemplateManager.getOrCreate: the template, or a new empty one kept under the name */
  getOrCreate(id: string): Tmpl {
    const t = this.get(id); if (t) return t;
    const n: Tmpl = { tag: emptyTemplate(), size: [0, 0, 0], author: '' }; this.repo.set(id, n); return n;
  }
  /** StructureTemplateManager.remove: what is kept of it is let go (read again from its file the next time) */
  remove(id: string) { if (this.repo.delete(id)) this.tell(id, null); }
  /** StructureTemplateManager.save: the kept template written as the world's file (false when its name cannot be a file) */
  async save(id: string): Promise<boolean> {
    const t = this.repo.get(id); if (!t || !savable(id)) return false;
    // (one of the game's own templates, kept as it is: its blocks come from the generator)
    if (!t.tag) { const j = await this.g.world.ask({ type: 'templateJson', template: id }); if (!j?.json) return false; t.tag = fromBuiltin(this.g, j.json); }
    const bytes = writeNbt(t.tag);
    this.generated.set(id, bytes); this.g.world?.setTemplateFile(id, bytes);
    const s = this.store, names = [...this.generated.keys()];
    this.saving = this.saving.then(async () => { await s?.setMeta('structure:' + id, bytes); await s?.setMeta('structures', names); }).catch((e) => console.warn('structures', e));
    return true;
  }
  /** StructureTemplateManager.listTemplates: every template of a source, the world's first (the ids once each) */
  list(): string[] { return [...new Set([...[...this.generated.keys()].filter(savable), ...this.packFiles.keys(), ...Object.keys(this.g.world.structInfo?.templates ?? {})])]; }
  /** the world's own file of a template, if it saved one (for taking it out of the game) */
  file(id: string): Uint8Array | null { return this.generated.get(id) ?? null; }
}

/** the template file of one of the game's own templates (as the generator has it: plain data for its blocks and entities) */
function fromBuiltin(g: Game, j: any): Compound {
  const pals: string[][] = j.palettes ?? [], raw = Uint8Array.from(atob(j.blocks ?? ''), (c) => c.charCodeAt(0)), nbt = j.nbt ?? {};
  const palTag = (pal: string[]) => list(pal.map((q) => stateTag(g, g.blocks.parse(q))));
  const blocks: Tag[] = [];
  for (let i = 0; i < raw.length; i += 4) {
    const b = compound({ pos: intList([raw[i], raw[i + 1], raw[i + 2]]), state: int(raw[i + 3]) });
    if (nbt[i / 4]) put(b, 'nbt', fromPlain(nbt[i / 4]));
    blocks.push(b);
  }
  const c = compound({ blocks: list(blocks) });
  if (pals.length === 1) put(c, 'palette', palTag(pals[0])); else put(c, 'palettes', list(pals.map(palTag)));
  put(c, 'entities', list((j.entities ?? []).map((e: any) => compound({ pos: list(e.pos.map((v: number) => double(v))), blockPos: intList(e.blockPos), nbt: fromPlain(e.nbt) }))));
  put(c, 'size', intList(j.size)); put(c, 'DataVersion', int(5023));
  return c;
}

/**
 * StructureTemplate.fillFromWorld: the blocks of the box from `pos` (all but those of `ignore`, air too) with the data of
 * their block entities, full blocks first, then the rest, then those with data (each by y, x, z), one palette in the order
 * the states come; and, when asked, the entities there besides players. A size of less than one leaves it as it was.
 */
export function fillFromWorld(g: Game, t: Tmpl, pos: number[], size: number[], withEntities: boolean, ignore: Set<number>) {
  if (size[0] < 1 || size[1] < 1 || size[2] < 1) return;
  const w = g.world, b = g.blocks, info = g.info, bes = g.survival.blockEntities;
  const c2 = [pos[0] + size[0] - 1, pos[1] + size[1] - 1, pos[2] + size[2] - 1];
  const min = [0, 1, 2].map((i) => Math.min(pos[i], c2[i])), max = [0, 1, 2].map((i) => Math.max(pos[i], c2[i]));
  type Info = { x: number; y: number; z: number; s: number; nbt: Compound | null };
  const full: Info[] = [], other: Info[] = [], withData: Info[] = [];
  for (let y = min[1]; y <= max[1]; y++) for (let x = min[0]; x <= max[0]; x++) for (let z = min[2]; z <= max[2]; z++) {
    const s = w.getState(x, y, z); if (ignore.has(b.stateBlock[s])) continue;
    let nbt: Compound | null = null;
    if (info.flags[s] & F.BLOCK_ENTITY) {
      // BlockEntity.saveWithId: what its kind saves, its components and its id
      const e = bes.kindOf(s) ? bes.ensureRaw(x, y, z) : null;
      if (e) { const d = blockEntityData(g, e); nbt = compound([...d.v].filter(([k]) => k !== 'x' && k !== 'y' && k !== 'z')); }
      else { const n = b.name(s); nbt = compound({ components: compound(), id: str('minecraft:' + otherBlockEntityId(n, (cl) => info.isA(n, cl))) }); }
    }
    const i: Info = { x: x - min[0], y: y - min[1], z: z - min[2], s, nbt };
    (nbt ? withData : !hasDynamicShape(b.name(s)) && info.collision[s] === 1 ? full : other).push(i);
  }
  const cmp = (p: Info, q: Info) => p.y - q.y || p.x - q.x || p.z - q.z;
  const all = [...full.sort(cmp), ...other.sort(cmp), ...withData.sort(cmp)];
  // StructureTemplate.save: the palette in the order the states come in the block list
  const ids = new Map<number, number>(), palette: Tag[] = [], blocks: Tag[] = [];
  for (const i of all) {
    let id = ids.get(i.s); if (id === undefined) { ids.set(i.s, (id = palette.length)); palette.push(stateTag(g, i.s)); }
    const bt = compound({ pos: intList([i.x, i.y, i.z]), state: int(id) }); if (i.nbt) put(bt, 'nbt', i.nbt);
    blocks.push(bt);
  }
  let entities: Tag[] = [];
  if (withEntities) {
    // fillEntityList: the entities whose box reaches into the blocks' (not players), where they are from the corner
    const x1 = max[0] + 1, y1 = max[1] + 1, z1 = max[2] + 1;
    entities = g.cmdEntities.all().filter((e) => { if (e.isPlayer || !e.alive) return false; const bx = e.box(); return bx[0] < x1 && bx[3] > min[0] && bx[1] < y1 && bx[4] > min[1] && bx[2] < z1 && bx[5] > min[2]; }).map((e) => {
      const rx = e.x - min[0], ry = e.y - min[1], rz = e.z - min[2], ref = e.ref as { x?: number; y?: number; z?: number };
      // (a painting's block is its own; anything else is in the block its position is in)
      const bp = e.type === 'painting' ? [Math.floor(ref.x ?? 0) - min[0], Math.floor(ref.y ?? 0) - min[1], Math.floor(ref.z ?? 0) - min[2]] : [Math.floor(rx), Math.floor(ry), Math.floor(rz)];
      // Entity.save: its id and its data
      const nbt = compound({ id: str('minecraft:' + e.type) }); for (const [k, v] of entityData(g, e).v) put(nbt, k, v);
      return compound({ pos: list([double(rx), double(ry), double(rz)]), blockPos: intList(bp), nbt });
    });
  }
  t.size = [size[0], size[1], size[2]];
  t.tag = compound({ size: intList(t.size), entities: list(entities), blocks: list(blocks), palette: list(palette), DataVersion: int(5023) });
}

/** the template as the generator places it: its states for this game, its blocks packed, their data plain (with the tags they are kept as under `__t`) */
export function templateJson(g: Game, tag: Compound): TemplateJson { return templateFromNbt(tag, g.blocks); }
