// Block entity renderers: chests, shulker boxes, banners, skulls, decorated pots, bells, the books of enchanting tables and
// lecterns. Ports of ChestRenderer, ShulkerBoxRenderer, BannerRenderer, SkullBlockRenderer, DecoratedPotRenderer, BellRenderer,
// EnchantTableRenderer and LecternRenderer with their models (ChestModel, BannerFlagModel, SkullModel, BellModel, BookModel)
// and the client side animation state (ChestLidController, EnchantingTableBlockEntity.bookAnimationTick, BellBlockEntity).
import type { Blocks } from '../shared/blocks';
import { SP_CHEST, SP_SHULKER, SP_BANNER, SP_SKULL, SP_POT, SP_BELL, SP_ENCHANT, SP_LECTERN, SP_END_PORTAL, SP_END_GATEWAY, SP_STATUE, SP_CONDUIT, specialKinds } from '../shared/special';
import { F, type StateInfo } from '../shared/stateinfo';
import { lightWord } from './dynamic';
import { ModelSet, ModelPart, EntityBatches, CULL, NO_CULL, DECAL, END_PORTAL, END_GATEWAY, Sink, CapturedQuad } from './geom';
import { Pose } from './pose';

const PI = Math.PI;
/** Quaternionf.rotationAxis about a (normalised) axis, as a column-major 4x4 matrix */
function axisRotation(ax: number, ay: number, az: number, angle: number): number[] {
  const l = Math.hypot(ax, ay, az), x = ax / l, y = ay / l, z = az / l, c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  return [t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0, t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0, t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0, 0, 0, 0, 1];
}
// Direction.toYRot
const YROT: Record<string, number> = { south: 0, west: 90, north: 180, east: 270 };
const STEP: Record<string, number[]> = { south: [0, 1], west: [-1, 0], north: [0, -1], east: [1, 0] };
const OPPOSITE: Record<string, string> = { south: 'north', north: 'south', west: 'east', east: 'west' };
const CLOCKWISE: Record<string, string> = { north: 'east', east: 'south', south: 'west', west: 'north' };
// DyeColor.getTextureDiffuseColor
export const DYE: Record<string, number> = {
  white: 16383998, orange: 16351261, magenta: 13061821, light_blue: 3847130, yellow: 16701501, lime: 8439583, pink: 15961002, gray: 4673362,
  light_gray: 10329495, cyan: 1481884, purple: 8991416, blue: 3949738, brown: 8606770, green: 6192150, red: 11546150, black: 1908001,
};
// SkullBlockRenderer.SKIN_BY_TYPE and the model layer of each skull type
const SKULLS: Record<string, [string, string]> = {
  skeleton: ['skeleton_skull#main', 'skeleton/skeleton'], wither_skeleton: ['wither_skeleton_skull#main', 'skeleton/wither_skeleton'], player: ['player_head#main', 'player/wide/steve'],
  zombie: ['zombie_head#main', 'zombie/zombie'], creeper: ['creeper_head#main', 'creeper/creeper'], dragon: ['dragon_skull#main', 'enderdragon/dragon'], piglin: ['piglin_head#main', 'piglin/piglin'],
};
/** CopperGolemStatueSpecialRenderer.Unbaked.getModel: the model layer of a pose */
const statueLayer = (pose: string) => (pose === 'standing' ? 'copper_golem#main' : `copper_golem_${pose}#main`);
/** CopperGolemOxidationLevels: the golem texture of a statue's stage (waxed or not) */
const statueTex = (name: string) => { const n = name.replace('waxed_', ''), st = n.startsWith('exposed') ? '_exposed' : n.startsWith('weathered') ? '_weathered' : n.startsWith('oxidized') ? '_oxidized' : ''; return 'copper_golem/copper_golem' + st; };
const frac = (v: number) => v - Math.floor(v);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const wrap = (a: number) => { while (a >= PI) a -= 2 * PI; while (a < -PI) a += 2 * PI; return a; };

/** what a block state needs from its renderer, worked out once */
interface Info { kind: number; facing: string; tex: string; layer: string; type: string; rot: number; color: number; wall: boolean; powered: boolean; skull: string; }
interface Lid { open: number; oOpen: number; should: boolean; }
interface Book { open: number; oOpen: number; rot: number; oRot: number; tRot: number; flip: number; oFlip: number; flipT: number; flipA: number; time: number; seen: number; }
interface Bell { ticks: number; dir: string; }
export interface ItemPart { tex: string; mode: number; quads: CapturedQuad[]; }
/** a banner pattern layer as drawn: the pattern's texture (under banner/ or shield/) and the dye's texture colour */
export interface BannerTex { tex: string; color: number; }
export interface SpecialLevel { getState(x: number, y: number, z: number): number; getLight(x: number, y: number, z: number): number; special(cx: number, cz: number): Int32Array | null; }

export class SpecialBlocks {
  batches = new EntityBatches(); kinds: Uint8Array;
  private infos = new Map<number, Info>(); private pose = new Pose(); private sink: Sink = { batch: null as any, r: 1, g: 1, b: 1, a: 1, light: 0 };
  private lids = new Map<string, Lid>(); private books = new Map<string, Book>(); private bells = new Map<string, Bell>(); private ticks = 0;
  // models
  private chest: Record<string, { root: ModelPart; lid: ModelPart; lock: ModelPart }> = {};
  private shulker: { root: ModelPart; lid: ModelPart } | null = null;
  private book: { root: ModelPart; leftLid: ModelPart; rightLid: ModelPart; leftPages: ModelPart; rightPages: ModelPart; flip1: ModelPart; flip2: ModelPart } | null = null;
  christmas: boolean;
  constructor(private blocks: Blocks, private stateInfo: StateInfo, private models: ModelSet, private level: SpecialLevel) {
    this.kinds = specialKinds(blocks, stateInfo);
    // SpecialDates.isExtendedChristmas
    const d = new Date(); this.christmas = d.getMonth() === 11 && d.getDate() >= 24 && d.getDate() <= 26;
  }
  clear() { this.lids.clear(); this.books.clear(); this.bells.clear(); }

  private info(state: number): Info {
    let i = this.infos.get(state); if (i) return i;
    const b = this.blocks, name = b.name(state), kind = this.kinds[state], get = (p: string) => b.get(state, p);
    i = { kind, facing: get('facing') ?? 'north', tex: '', layer: '', type: 'single', rot: +(get('rotation') ?? 0), color: 0xffffff, wall: false, powered: get('powered') === 'true', skull: '' };
    if (kind === SP_CHEST) {
      i.type = get('type') ?? 'single';
      // ChestRenderer.getChestMaterial
      const base = name.replace('waxed_', '');
      const mat = base === 'ender_chest' ? 'ender' : base === 'copper_chest' ? 'copper' : base.endsWith('_copper_chest') ? 'copper_' + base.slice(0, -13) : this.christmas ? 'christmas' : base === 'trapped_chest' ? 'trapped' : 'normal';
      i.tex = 'chest/' + mat + (i.type === 'single' ? '' : '_' + i.type);
      i.layer = i.type === 'left' ? 'double_chest_left#main' : i.type === 'right' ? 'double_chest_right#main' : 'chest#main';
    } else if (kind === SP_SHULKER) {
      i.facing = get('facing') ?? 'up';
      i.tex = 'shulker/shulker' + (name === 'shulker_box' ? '' : '_' + name.slice(0, -12));
    } else if (kind === SP_BANNER) {
      i.wall = name.endsWith('_wall_banner'); i.color = DYE[name.slice(0, name.length - (i.wall ? 12 : 7))] ?? 0xffffff;
    } else if (kind === SP_SKULL) {
      i.wall = name.includes('_wall_'); i.skull = name.replace('_wall', '').replace(/_(skull|head)$/, '');
    } else if (kind === SP_STATUE) {
      // CopperGolemStatueBlockRenderer: the golem model of its pose, the texture of its stage of weathering
      i.tex = statueTex(name); i.layer = statueLayer(get('copper_golem_pose') ?? 'standing');
    }
    this.infos.set(state, i); return i;
  }
  private chestModel(layer: string) {
    let m = this.chest[layer];
    if (!m) { const root = this.models.bake(layer); m = this.chest[layer] = { root, lid: root.child('lid'), lock: root.child('lock') }; }
    return m;
  }

  // ---------------- state changes from the game
  /** ContainerOpenersCounter: the lid of a chest follows whether somebody has it open */
  setOpen(x: number, y: number, z: number, open: boolean) {
    const k = x + ',' + y + ',' + z; let l = this.lids.get(k);
    if (!l) { if (!open) return; l = { open: 0, oOpen: 0, should: false }; this.lids.set(k, l); }
    l.should = open;
  }
  /** a lid that is not shut (ShulkerBoxBlockEntity.AnimationStatus other than CLOSED) */
  lidOpen(x: number, y: number, z: number): boolean { const l = this.lids.get(x + ',' + y + ',' + z); return !!l && (l.open > 0 || l.should); }
  /** ChestBlockEntity.getOpenCount: the player is the only one who opens chests */
  openCount(x: number, y: number, z: number): number { return this.lids.get(x + ',' + y + ',' + z)?.should ? 1 : 0; }
  /** BellBlockEntity.onHit */
  ring(x: number, y: number, z: number, dir: string) { this.bells.set(x + ',' + y + ',' + z, { ticks: 0, dir }); }

  /** client side block entity ticks */
  tick(px: number, py: number, pz: number) {
    this.ticks++;
    // ChestLidController.tickLid
    for (const [k, l] of this.lids) {
      l.oOpen = l.open;
      if (!l.should && l.open > 0) l.open = Math.max(l.open - 0.1, 0); else if (l.should && l.open < 1) l.open = Math.min(l.open + 0.1, 1);
      if (!l.should && l.open === 0 && l.oOpen === 0) this.lids.delete(k);
    }
    // BellBlockEntity.clientTick: the bell swings for 50 ticks
    for (const [k, b] of this.bells) if (++b.ticks >= 50) this.bells.delete(k);
    // EnchantingTableBlockEntity.bookAnimationTick
    for (const [k, e] of this.books) {
      if (this.ticks - e.seen > 200) { this.books.delete(k); continue; }
      const [x, y, z] = k.split(',').map(Number);
      e.oOpen = e.open; e.oRot = e.rot;
      const dx = px - (x + 0.5), dy = py - (y + 0.5), dz = pz - (z + 0.5);
      if (dx * dx + dy * dy + dz * dz < 9) {
        e.tRot = Math.atan2(dz, dx); e.open += 0.1;
        if (e.open < 0.5 || Math.floor(Math.random() * 40) === 0) { const old = e.flipT; do { e.flipT += Math.floor(Math.random() * 4) - Math.floor(Math.random() * 4); } while (old === e.flipT); }
      } else { e.tRot += 0.02; e.open -= 0.1; }
      e.rot = wrap(e.rot); e.tRot = wrap(e.tRot);
      e.rot += wrap(e.tRot - e.rot) * 0.4;
      e.open = clamp01(e.open); e.time++; e.oFlip = e.flip;
      const diff = Math.min(Math.max((e.flipT - e.flip) * 0.4, -0.2), 0.2);
      e.flipA += (diff - e.flipA) * 0.9; e.flip += e.flipA;
    }
  }

  // ---------------- item form
  private captured: ItemPart[] | null = null; private itemCache = new Map<string, ItemPart[] | null>();
  /**
   * The model a special item shows (SpecialModelRenderer): the block in the pose its item definition asks for, as unlit quads
   * in block space grouped by texture. null when the item has no block entity model.
   */
  /** a decorated pot at a position (DecoratedPotBlockEntity): its sides' textures and how far into a wobble it is */
  potAt: ((x: number, y: number, z: number, partial: number) => { sides: string[]; wobble: number } | null) | null = null;
  /** the side textures of a stack's pot_decorations (the item form of a decorated pot) */
  potTex: ((st: { pot?: string[] } | null | undefined) => string[]) | null = null;
  /** the pattern layers of the banner at a position (BannerBlockEntity), with their texture and colour */
  bannerAt: ((x: number, y: number, z: number) => BannerTex[] | null) | null = null;
  /** a conduit's state for ConduitRenderer (awake, its turn, its age, hunting) */
  conduitAt: ((x: number, y: number, z: number) => { active: boolean; rot: number; tick: number; hunting: boolean } | null) | null = null;
  /** the camera's turn (Camera.orientation): what the conduit's eye faces */
  camYaw = 0; camPitch = 0;
  /** a stack's patterns as textures and colours (the pattern's asset id, the dye's texture colour) */
  patternTex: ((layers: { pattern: string; color: string }[]) => BannerTex[]) | null = null;
  /** the skin a player head at a position is drawn in (SkullBlockRenderer with its profile), null for the default (Steve) */
  skullAt: ((x: number, y: number, z: number) => string | null) | null = null;
  /** the skin of a stack's profile (PlayerHeadSpecialRenderer), from its SNBT */
  skullTex: ((profile: string) => string) | null = null;
  itemParts(id: string, st?: { patterns?: { pattern: string; color: string }[]; baseColor?: string; pot?: string[]; blockState?: Record<string, string>; extra?: Record<string, string> } | null): ItemPart[] | null {
    const patterned = !!st && (!!st.patterns?.length || !!st.baseColor) && (id === 'shield' || id.endsWith('_banner'));
    // DecoratedPotSpecialRenderer: the sides of the stack's pot_decorations
    const potSides = id === 'decorated_pot' && this.potTex ? this.potTex(st) : null;
    const head = id === 'player_head' && st?.extra?.['minecraft:profile'] && this.skullTex ? this.skullTex(st.extra['minecraft:profile']) || null : null;
    const ck = patterned ? id + '#' + JSON.stringify([st!.baseColor ?? '', st!.patterns ?? []]) : potSides ? id + '#' + potSides.join(',') : head ? id + '#' + head : id;
    let r = this.itemCache.get(ck); if (r !== undefined) return r;
    r = null;
    const b = this.blocks, layers = patterned && st!.patterns && this.patternTex ? this.patternTex(st!.patterns).slice(0, 16) : [];
    // ShieldSpecialRenderer: the plate and the handle of ShieldModel in the plain texture, or with a banner on it its base
    // colour and patterns (BannerRenderer.submitPatterns with the shield's textures), turned the way its item definition
    // asks for (scaled by 1, -1, -1)
    if (id === 'shield' && this.models.has('shield#main')) {
      this.captured = r = []; this.pose.reset(); this.pose.scale(1, -1, -1);
      try {
        const model = this.models.get('shield#main');
        this.draw(model, patterned ? 'shield/shield_base' : 'shield/shield_base_nopattern', CULL, 0xf0);
        if (patterned) {
          this.draw(model, 'shield/base', DECAL, 0xf0, DYE[st!.baseColor ?? 'white'] ?? 0xffffff);
          for (const l of layers) this.draw(model, 'shield/' + l.tex, DECAL, 0xf0, l.color);
        }
      } finally { this.captured = null; this.sink.capture = null; }
      this.itemCache.set(ck, r); return r;
    }
    // ConduitSpecialRenderer: the shell (entitySolid), moved by 0.5, 0.5, 0.5 as its item definition asks
    if (id === 'conduit' && this.models.has('conduit#shell')) {
      this.captured = r = []; this.pose.reset(); this.pose.translate(0.5, 0.5, 0.5);
      try { this.draw(this.models.get('conduit#shell'), 'conduit/base', CULL, 0xf0); } finally { this.captured = null; this.sink.capture = null; }
      this.itemCache.set(id, r); return r;
    }
    // TridentSpecialRenderer: TridentModel in its texture, turned the way its item definition asks for (scaled by 1, -1, -1)
    if (id === 'trident' && this.models.has('trident#main')) {
      this.captured = r = []; this.pose.reset(); this.pose.scale(1, -1, -1);
      try { this.draw(this.models.get('trident#main'), 'trident/trident', CULL, 0xf0); } finally { this.captured = null; this.sink.capture = null; }
      this.itemCache.set(id, r); return r;
    }
    // CopperGolemStatueSpecialRenderer: the model of the stack's pose (its block_state) in the texture of the statue's stage,
    // with the item definition's transformation (moved by 0.5, 1.5, 0.5, scaled by 1, -1, -1)
    if (id.endsWith('copper_golem_statue') && this.models.has('copper_golem#main')) {
      const pose = st?.blockState?.copper_golem_pose ?? 'standing', sk = id + '#' + pose;
      let sr = this.itemCache.get(sk); if (sr !== undefined) return sr;
      this.captured = sr = []; this.pose.reset(); this.pose.translate(0.5, 1.5, 0.5); this.pose.scale(1, -1, -1);
      try { this.drawStatue(statueLayer(pose), statueTex(id), 0xf0); } finally { this.captured = null; this.sink.capture = null; }
      this.itemCache.set(sk, sr); return sr;
    }
    if (this.models.has('chest#main') && b.has(id)) {
      let state = b.id(id); const kind = this.kinds[state];
      // the transformation of each item definition equals one placement of the block
      const want: Record<number, [string, string]> = { [SP_CHEST]: ['facing', 'south'], [SP_SHULKER]: ['facing', 'up'], [SP_BANNER]: ['rotation', '0'], [SP_SKULL]: ['rotation', '8'], [SP_POT]: ['facing', 'north'] };
      const w = want[kind];
      if (w && b.hasProp(state, w[0])) {
        state = b.with(state, w[0], w[1]);
        this.captured = r = []; this.pose.reset();
        this.itemLayers = kind === SP_BANNER ? layers : null; this.itemPot = potSides; this.itemSkull = head;
        try { this.one(state, 0, 0, 0, 0, 0, 0xf0); } finally { this.captured = null; this.sink.capture = null; this.itemLayers = null; this.itemPot = null; this.itemSkull = null; }
      }
    }
    this.itemCache.set(ck, r); return r;
  }
  private statues: Record<string, ModelPart> = {};
  /** a statue's model (CopperGolemStatueModel: entityCutout) through the current pose */
  private drawStatue(layer: string, tex: string, light: number) {
    if (!this.models.has(layer)) return;
    const root = (this.statues[layer] ??= this.models.bake(layer));
    root.y = 0; root.zRot = PI;
    this.draw(root, tex, CULL, light);
  }
  /** the layers of the banner item being drawn (BannerSpecialRenderer: from the stack, not a block entity) */
  private itemLayers: BannerTex[] | null = null;
  /** the side textures of the decorated pot item being drawn */
  private itemPot: string[] | null = null;
  /** the skin of the player head item being drawn */
  private itemSkull: string | null = null;

  // ---------------- drawing
  private lightAt(x: number, y: number, z: number) { return this.level.getLight(x, y, z); }
  private draw(part: ModelPart, tex: string, mode: number, light: number, color = 0xffffff, alpha = 1) {
    const s = this.sink; s.light = light;
    if (this.captured) { let g = this.captured.find((c) => c.tex === tex && c.mode === mode); if (!g) { g = { tex, mode, quads: [] }; this.captured.push(g); } s.capture = g.quads; }
    else { s.capture = null; s.batch = this.batches.get(tex, mode); } s.r = ((color >> 16) & 255) / 255; s.g = ((color >> 8) & 255) / 255; s.b = (color & 255) / 255; s.a = alpha;
    part.render(this.pose, s);
  }
  /** fills the batches with every special block within 64 blocks of the camera (BlockEntityRenderer.getViewDistance) */
  build(cx: number, cy: number, cz: number, partial: number, gameTime: number) {
    this.batches.reset();
    const lvl = this.level, c0x = Math.floor((cx - 64) / 16), c1x = Math.floor((cx + 64) / 16), c0z = Math.floor((cz - 64) / 16), c1z = Math.floor((cz + 64) / 16);
    for (let ccz = c0z; ccz <= c1z; ccz++) for (let ccx = c0x; ccx <= c1x; ccx++) {
      const list = lvl.special(ccx, ccz); if (!list) continue;
      for (let k = 0; k < list.length; k += 4) {
        const x = list[k], y = list[k + 1], z = list[k + 2];
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy, dz = z + 0.5 - cz;
        if (dx * dx + dy * dy + dz * dz >= 4096) continue;
        // the list is as old as the chunk mesh: the block may have changed since
        const state = lvl.getState(x, y, z); if (!this.kinds[state]) continue;
        const P = this.pose; P.reset(); P.translate(x - cx, y - cy, z - cz);
        this.one(state, x, y, z, partial, gameTime);
      }
    }
  }
  /** a special block drawn through a pose of the caller's, closed and with a given light (the chest in a minecart) */
  posed(state: number, m: number[], light: number) { this.pose.m = m.slice(); this.one(state, 0, -4096, 0, 0, 0, light); }
  /** one block with the pose at its corner; also used for the item form (ItemStackRenderer special models) */
  one(state: number, x: number, y: number, z: number, partial: number, gameTime: number, lightOverride = -2) {
    const i = this.info(state), P = this.pose, M = this.models;
    let light = lightOverride !== -2 ? lightWord(lightOverride) : lightWord(this.lightAt(x, y, z));
    switch (i.kind) {
      case SP_CHEST: {
        let open = 0; const l = this.lids.get(x + ',' + y + ',' + z); if (l) open = l.oOpen + (l.open - l.oOpen) * partial;
        if (i.type !== 'single' && lightOverride === -2) {
          // DoubleBlockCombiner: the more open lid and the brighter half count for both
          const dir = i.type === 'left' ? CLOCKWISE[i.facing] : OPPOSITE[CLOCKWISE[i.facing]], st = STEP[dir], ox = x + st[0], oz = z + st[1];
          const o = this.lids.get(ox + ',' + y + ',' + oz); if (o) open = Math.max(open, o.oOpen + (o.open - o.oOpen) * partial);
          const a = this.lightAt(x, y, z), b = this.lightAt(ox, y, oz);
          if (a >= 0 && b >= 0) light = lightWord((Math.max(a >> 4, b >> 4) << 4) | Math.max(a & 15, b & 15));
        }
        open = 1 - open; open = 1 - open * open * open;
        P.rotateAround(1, -YROT[i.facing], 0.5, 0, 0.5);
        const m = this.chestModel(i.layer); m.lid.xRot = -(open * (PI / 2)); m.lock.xRot = m.lid.xRot;
        this.draw(m.root, i.tex, CULL, light);
        break;
      }
      case SP_SHULKER: {
        if (!this.shulker) { const root = M.bake('shulker_box#main'); this.shulker = { root, lid: root.child('lid') }; }
        // ShulkerBoxRenderer.createModelTransform with Direction.getRotation
        P.translate(0.5, 0.5, 0.5); P.scale(0.9995, 0.9995, 0.9995);
        switch (i.facing) {
          case 'down': P.rotate(0, 180); break;
          case 'north': P.rotate(0, 90); P.rotate(2, 180); break;
          case 'south': P.rotate(0, 90); break;
          case 'west': P.rotate(0, 90); P.rotate(2, 90); break;
          case 'east': P.rotate(0, 90); P.rotate(2, -90); break;
        }
        P.scale(1, -1, -1); P.translate(0, -1, 0);
        // ShulkerBoxBlockEntity.getProgress: the lid rises and turns a tenth of the way a tick
        const lid = this.lids.get(x + ',' + y + ',' + z), progress = lid ? lid.oOpen + (lid.open - lid.oOpen) * partial : 0;
        this.shulker.lid.y = 24 - progress * 0.5 * 16; this.shulker.lid.yRot = 270 * progress * (PI / 180);
        this.draw(this.shulker.root, i.tex, NO_CULL, light);
        break;
      }
      case SP_BANNER: {
        const kind = i.wall ? 'wall_banner' : 'standing_banner', flagRoot = M.get(kind + '#flag');
        P.translate(0.5, 0, 0.5); P.rotate(1, -(i.wall ? YROT[i.facing] : i.rot * 22.5)); P.scale(2 / 3, -2 / 3, -2 / 3);
        const phase = ((((x * 7 + y * 9 + z * 13 + gameTime) % 100) + 100) % 100 + partial) / 100;
        flagRoot.child('flag').xRot = (-0.0125 + 0.01 * Math.cos(2 * PI * phase)) * PI;
        this.draw(M.get(kind + '#main'), 'banner/banner_base', CULL, light);
        this.draw(flagRoot, 'banner/banner_base', CULL, light);
        // the base colour is the first pattern layer, then the banner's own (at most sixteen)
        this.draw(flagRoot, 'banner/base', DECAL, light, i.color);
        const layers = lightOverride !== -2 ? this.itemLayers : this.bannerAt?.(x, y, z);
        if (layers) for (let k = 0; k < layers.length && k < 16; k++) this.draw(flagRoot, 'banner/' + layers[k].tex, DECAL, light, layers[k].color);
        break;
      }
      case SP_SKULL: {
        const def = SKULLS[i.skull]; if (!def) break;
        if (i.wall) { const st = STEP[i.facing]; P.translate(0.5 - st[0] * 0.25, 0.25, 0.5 - st[1] * 0.25); P.rotate(1, -YROT[OPPOSITE[i.facing]]); }
        else { P.translate(0.5, 0, 0.5); P.rotate(1, -i.rot * 22.5); }
        P.scale(-1, -1, 1);
        const root = M.get(def[0]), anim = i.powered ? gameTime + partial : 0;
        if (i.skull === 'dragon') root.child('head').child('jaw').xRot = (Math.sin(anim * PI * 0.2) + 1) * 0.2;
        else if (i.skull === 'piglin') { const h = root.child('head'); h.child('left_ear').zRot = -(Math.cos(anim * PI * 0.2 * 1.2) + 2.5) * 0.2; h.child('right_ear').zRot = (Math.cos(anim * PI * 0.2) + 2.5) * 0.2; }
        // (a player head in the skin of its profile)
        const skin = i.skull === 'player' ? (lightOverride !== -2 ? this.itemSkull : this.skullAt?.(x, y, z) ?? null) : null;
        this.draw(root, skin ?? def[1], NO_CULL, light);
        break;
      }
      case SP_POT: {
        // DecoratedPotRenderer.submit: turned to face its way, then the wobble: a turn back and forth that dies away (the
        // rocking of a POSITIVE wobble is never chosen, as the render state is not told the style)
        P.rotateAround(1, 180 - YROT[i.facing], 0.5, 0.5, 0.5);
        const pot = lightOverride !== -2 ? null : this.potAt?.(x, y, z, partial) ?? null;
        if (pot && pot.wobble >= 0 && pot.wobble <= 1) { const turn = Math.sin(-pot.wobble * 3 * PI) * 0.125 * (1 - pot.wobble); P.rotateAround(1, (turn * 180) / PI, 0.5, 0, 0.5); }
        this.draw(M.get('decorated_pot_base#main'), 'decorated_pot/decorated_pot_base', CULL, light);
        const sides = lightOverride !== -2 ? this.itemPot : pot?.sides, root = M.get('decorated_pot_sides#main');
        // (the sides in PotDecorations order: back, left, right, front)
        if (!sides) this.draw(root, 'decorated_pot/decorated_pot_side', CULL, light);
        else ['back', 'left', 'right', 'front'].forEach((n, k) => this.draw(root.child(n), sides[k] ?? 'decorated_pot/decorated_pot_side', CULL, light));
        break;
      }
      case SP_BELL: {
        const root = M.get('bell#main'), body = root.child('bell_body'), b = this.bells.get(x + ',' + y + ',' + z);
        let xr = 0, zr = 0;
        if (b) { const t = b.ticks + partial, base = Math.sin(t / PI) / (4 + t / 3); if (b.dir === 'north') xr = -base; else if (b.dir === 'south') xr = base; else if (b.dir === 'east') zr = -base; else if (b.dir === 'west') zr = base; }
        body.xRot = xr; body.zRot = zr;
        this.draw(root, 'bell/bell_body', CULL, light);
        break;
      }
      case SP_ENCHANT: {
        const key = x + ',' + y + ',' + z; let e = this.books.get(key);
        if (!e) { e = { open: 0, oOpen: 0, rot: 0, oRot: 0, tRot: 0, flip: 0, oFlip: 0, flipT: 0, flipA: 0, time: 0, seen: this.ticks }; this.books.set(key, e); }
        e.seen = this.ticks;
        const time = e.time + partial, flip = e.oFlip + (e.flip - e.oFlip) * partial, open = e.oOpen + (e.open - e.oOpen) * partial;
        P.translate(0.5, 0.75, 0.5); P.translate(0, 0.1 + Math.sin(time * 0.1) * 0.01, 0);
        P.rotateRad(1, -(e.oRot + wrap(e.rot - e.oRot) * partial)); P.rotate(2, 80);
        this.drawBook(time, clamp01(frac(flip + 0.25) * 1.6 - 0.3), clamp01(frac(flip + 0.75) * 1.6 - 0.3), open, light);
        break;
      }
      case SP_CONDUIT: {
        // ConduitRenderer.submit: a sleeping conduit is its shell (turned by the little it had turned); awake, its cage bobs and
        // turns about a slanted axis, two winds wrap it (along one of three axes each 66 ticks, the vertical wind on its side),
        // and its eye (open while it hunts) looks at the camera
        const c = this.conduitAt?.(x, y, z) ?? { active: false, rot: 0, tick: 0, hunting: false };
        const rot = (c.rot + (c.active ? partial : 0)) * -0.0375;
        if (!c.active) { P.translate(0.5, 0.5, 0.5); P.rotate(1, rot); this.draw(M.get('conduit#shell'), 'conduit/base', CULL, light); break; }
        const deg = rot * (180 / PI), t = c.tick + partial; let hh = Math.fround(Math.sin(t * 0.1) / 2 + 0.5); hh = hh * hh + hh;
        const base = P.m.slice(), phase = Math.trunc(c.tick / 66) % 3;
        P.translate(0.5, 0.3 + hh * 0.2, 0.5); P.mul(axisRotation(0.5, 1, 0.5, deg * (PI / 180)));
        this.draw(M.get('conduit#cage'), 'conduit/cage', CULL, light);
        // (the wind is animated like a block sprite: 22 frames of three ticks)
        const windTex = phase === 1 ? 'conduit/wind_vertical' : 'conduit/wind', frame = Math.floor(this.ticks / 3) % 22;
        this.sink.uvm = [1, 0, 0, 0, 1 / 22, frame / 22];
        try {
          P.m = base.slice(); P.translate(0.5, 0.5, 0.5); if (phase === 1) P.rotate(0, 90); else if (phase === 2) P.rotate(2, 90);
          this.draw(M.get('conduit#wind'), windTex, CULL, light);
          P.m = base.slice(); P.translate(0.5, 0.5, 0.5); P.scale(0.875, 0.875, 0.875); P.rotate(0, 180); P.rotate(2, 180);
          this.draw(M.get('conduit#wind'), windTex, CULL, light);
        } finally { this.sink.uvm = null; }
        P.m = base.slice(); P.translate(0.5, 0.3 + hh * 0.2, 0.5); P.scale(0.5, 0.5, 0.5);
        P.rotateRad(1, PI - this.camYaw * (PI / 180)); P.rotateRad(0, -this.camPitch * (PI / 180)); P.rotateRad(2, PI); P.rotateRad(1, PI); P.scale(4 / 3, 4 / 3, 4 / 3);
        this.draw(M.get('conduit#eye'), c.hunting ? 'conduit/open_eye' : 'conduit/closed_eye', CULL, light);
        break;
      }
      case SP_STATUE: {
        // CopperGolemStatueBlockRenderer.submit: at the middle of the block's bottom, turned away from where it faces; the model
        // upside down about z with its root at nought (CopperGolemStatueModel.setupAnim)
        P.translate(0.5, 0, 0.5); P.rotate(1, -YROT[OPPOSITE[i.facing]]);
        this.drawStatue(i.layer, i.tex, light);
        break;
      }
      case SP_LECTERN: {
        P.translate(0.5, 1.0625, 0.5); P.rotate(1, -YROT[CLOCKWISE[i.facing]]); P.rotate(2, 67.5); P.translate(0, -0.125, 0);
        this.drawBook(0, 0.1, 0.9, 1.2, light);
        break;
      }
      // TheEndPortalRenderer: the top and bottom of a slab from 6 to 12 sixteenths; TheEndGatewayRenderer: every face of the
      // block that shows (the stars are worked out on screen, so only the places matter)
      case SP_END_PORTAL: case SP_END_GATEWAY: {
        const portal = i.kind === SP_END_PORTAL, out = this.batches.get(portal ? '#end_portal' : '#end_gateway', portal ? END_PORTAL : END_GATEWAY);
        const m = P.m, y0 = portal ? 0.375 : 0, y1 = portal ? 0.75 : 1;
        const v = (px: number, py: number, pz: number) => out.vert(m[0] * px + m[4] * py + m[8] * pz + m[12], m[1] * px + m[5] * py + m[9] * pz + m[13], m[2] * px + m[6] * py + m[10] * pz + m[14], 0, 0, 0xffffffff, 0);
        const quad = (a: number[], b: number[], c: number[], d: number[]) => { for (const q of [a, b, c, a, c, d]) v(q[0], q[1], q[2]); };
        const shows = (dx: number, dy: number, dz: number) => portal ? dy !== 0 : this.faceShows(state, this.level.getState(x + dx, y + dy, z + dz));
        if (shows(0, -1, 0)) quad([0, y0, 0], [1, y0, 0], [1, y0, 1], [0, y0, 1]);
        if (shows(0, 1, 0)) quad([0, y1, 0], [0, y1, 1], [1, y1, 1], [1, y1, 0]);
        if (shows(0, 0, -1)) quad([0, y0, 0], [0, y1, 0], [1, y1, 0], [1, y0, 0]);
        if (shows(0, 0, 1)) quad([0, y0, 1], [1, y0, 1], [1, y1, 1], [0, y1, 1]);
        if (shows(-1, 0, 0)) quad([0, y0, 0], [0, y0, 1], [0, y1, 1], [0, y1, 0]);
        if (shows(1, 0, 0)) quad([1, y0, 0], [1, y1, 0], [1, y1, 1], [1, y0, 1]);
        break;
      }
    }
  }
  /** Block.shouldRenderFace for a gateway: not against another gateway, nor against a full opaque block */
  private faceShows(state: number, other: number): boolean {
    if (this.blocks.stateBlock[other] === this.blocks.stateBlock[state]) return false;
    return !(this.stateInfo.flags[other] & F.SOLID_RENDER);
  }
  /** BookModel.State.forAnimation and BookModel.setupAnim */
  private drawBook(progress: number, flip1: number, flip2: number, open: number, light: number) {
    if (!this.book) {
      const root = this.models.bake('book#main');
      this.book = { root, leftLid: root.child('left_lid'), rightLid: root.child('right_lid'), leftPages: root.child('left_pages'), rightPages: root.child('right_pages'), flip1: root.child('flip_page1'), flip2: root.child('flip_page2') };
    }
    const m = this.book, o = (Math.sin(progress * 0.02) * 0.1 + 1.25) * open, sx = Math.sin(o);
    m.leftLid.yRot = PI + o; m.rightLid.yRot = -o; m.leftPages.yRot = o; m.rightPages.yRot = -o;
    m.flip1.yRot = o - o * 2 * flip1; m.flip2.yRot = o - o * 2 * flip2;
    m.leftPages.x = sx; m.rightPages.x = sx; m.flip1.x = sx; m.flip2.x = sx;
    this.draw(m.root, 'enchantment/enchanting_table_book', CULL, light);
  }
}
