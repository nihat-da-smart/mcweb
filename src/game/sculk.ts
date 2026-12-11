// The sculk of the deep dark: sculk sensors and calibrated sensors (SculkSensorBlockEntity and its VibrationUser), sculk
// shriekers (SculkShriekerBlockEntity: the warnings, the darkness, the warden that answers the fourth), sculk catalysts
// (SculkCatalystBlockEntity.CatalystListener: a death nearby blooms and spreads sculk with the experience it would have
// dropped, through the level's SculkSpreader, its charge cursors, sculk veins and growths) and the player's
// WardenSpawnTracker. The blocks' own ticks and signals are the simulation's (Redstone.behaviours).
import type { Game } from '../engine/game';
import type { BlockEntity } from './blockentity';
import type { Core } from '../gen/feat/core';
import { Mob, type Target } from './mobs/entity';
import { type GListener, type GSource, type VibData, type VibUser, newVibData, frequency, strengthForDistance, isLiving } from './vibrations';
import { spreadAll, mfConfig, hasFace, shuffle, type MfConfig } from '../gen/feat/multiface';
import { F } from '../shared/stateinfo';

const f = Math.fround;
const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0], OPP = [1, 0, 3, 2, 5, 4];
const DIRN = ['down', 'up', 'north', 'south', 'west', 'east'];
/** SculkShriekerBlockEntity.SOUND_BY_LEVEL: what answers a warning of each level */
const NEARBY = ['', 'entity.warden.nearby_close', 'entity.warden.nearby_closer', 'entity.warden.nearby_closest', 'entity.warden.listening_angry'];
/** SculkSpreader.ChargeCursor.NON_CORNER_NEIGHBOURS in BlockPos.betweenClosed order */
const NEIGHBOURS: number[][] = [];
for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if ((x === 0 || y === 0 || z === 0) && !(x === 0 && y === 0 && z === 0)) NEIGHBOURS.push([x, y, z]);

/** SculkSpreader.ChargeCursor: charge on its way through sculk, and the faces of the vein it was last on */
export interface Cursor { x: number; y: number; z: number; charge: number; decay: number; update: number; facings: number[] | null }
/** WardenSpawnTracker: how close a player is to the warden coming (warning level 0 to 4), how long since the last warning, the cooldown */
export interface SpawnTracker { since: number; level: number; cooldown: number }
interface Ctl { listener: GListener; user: VibUser }

export class Sculk {
  private ctl = new WeakMap<BlockEntity, Ctl>();
  /** the listeners registered, for taking them away again with their block entity */
  private active = new Map<BlockEntity, GListener>();
  /** the player's WardenSpawnTracker */
  tracker: SpawnTracker = { since: 0, level: 0, cooldown: 0 };
  constructor(private g: Game) {}
  private get b() { return this.g.blocks; }
  private state(e: BlockEntity): number { return this.g.world.getState(e.x, e.y, e.z); }
  private on(s: number, p: string): boolean { return this.b.get(s, p) === 'true'; }

  // ---------------- block entities
  /** the listener of a sculk block entity, made the first time it is needed and registered with the dispatcher */
  private control(e: BlockEntity): Ctl {
    let c = this.ctl.get(e);
    if (!c) {
      c = e.type === 'sculk_catalyst' ? this.catalystControl(e) : e.type === 'sculk_shrieker' ? this.shriekerControl(e) : this.sensorControl(e);
      this.ctl.set(e, c);
    }
    if (!this.active.has(e)) { this.g.vibes.add(c.listener); this.active.set(e, c.listener); }
    return c;
  }
  /** a sculk block entity came into the world: its listener is registered */
  attach(e: BlockEntity) { this.control(e); }
  /** a sculk block entity went away (with its block, or with its chunk) */
  removed(e: BlockEntity) { const l = this.active.get(e); if (l) { this.g.vibes.remove(l); this.active.delete(e); } }
  clear() { this.active.clear(); }
  /** a block entity of one of the sculk blocks ticks (their tickers: the vibration's way, the catalyst's charge) */
  tick(e: BlockEntity) {
    const c = this.control(e);
    if (e.type === 'sculk_catalyst') { this.updateCursors(e); return; }
    this.g.vibes.tick(this.data(e), c.user);
  }
  /** the vibration data of a block entity (VibrationSystem.Data; read back from what was saved the first time it is needed) */
  private data(e: BlockEntity): VibData {
    if (!this.seen.has(e)) { this.seen.add(e); e.listener = e.listener ? this.g.vibes.restore(e.listener) : newVibData(); }
    return e.listener!;
  }
  private seen = new WeakSet<BlockEntity>();
  /** the states of sensors (1) and shriekers (2), for what stands on them */
  private kinds: Uint8Array | null = null;
  private changed(e: BlockEntity) { this.g.world.markUnsaved(e.x, e.z); }

  // ---------------- sensors
  /** SculkSensorBlockEntity.VibrationUser (CalibratedSculkSensorBlockEntity's for a calibrated one: sixteen blocks, a frequency filter) */
  private sensorControl(e: BlockEntity): Ctl {
    const g = this.g, self = this;
    const calibrated = () => g.blocks.hasProp(self.state(e), 'facing');
    const user: VibUser = {
      get radius() { return calibrated() ? 16 : 8; },
      pos: () => [e.x + 0.5, e.y + 0.5, e.z + 0.5],
      listens: 'vibrations', adjacent: true, avoidable: true,
      canReceive(bx, by, bz, event) {
        // CalibratedSculkSensorBlockEntity: a signal at its back lets only that frequency through
        if (calibrated()) { const want = g.sim.redstone.sculkBackSignal(e.x, e.y, e.z); if (want !== 0 && frequency(event) !== want) return false; }
        // (its own block placed or broken is no vibration to it)
        if (bx === e.x && by === e.y && bz === e.z && (event === 'block_destroy' || event === 'block_place')) return false;
        return frequency(event) !== 0 && self.canActivate(self.state(e));
      },
      onReceive(_bx, _by, _bz, event, src, _owner, dist) {
        if (!self.canActivate(self.state(e))) return;
        const freq = frequency(event); e.freq = freq;
        g.sim.redstone.sculkActivate(e.x, e.y, e.z, strengthForDistance(dist, this.radius), freq, src);
      },
      changed: () => self.changed(e),
    };
    return { user, listener: { pos: user.pos, get radius() { return user.radius; }, handle: (ev, src, st, x, y, z) => g.vibes.hear(self.data(e), user, ev, src, st, x, y, z) } };
  }
  /** SculkSensorBlock.canActivate */
  private canActivate(s: number): boolean { return this.b.get(s, 'sculk_sensor_phase') === 'inactive'; }
  /** SculkSensorBlockEntity.getLastVibrationFrequency */
  frequencyAt(x: number, y: number, z: number): number { return this.g.survival.blockEntities.get(x, y, z)?.freq ?? 0; }

  /**
   * Block.stepOn for the sculk blocks underfoot (a fifth of a block down): a sensor takes the step at once (not from a
   * warden), sneaking or not; a shrieker shrieks for the player behind whoever stands on it
   */
  stepOn(x: number, y: number, z: number, src: GSource, px: number, py: number, pz: number) {
    const g = this.g, s = g.world.getState(x, y, z);
    if (!this.kinds) { const k = (this.kinds = new Uint8Array(g.info.count)); for (let i = 0; i < k.length; i++) { const n = g.blocks.name(i); k[i] = g.info.isA(n, 'SculkSensorBlock') ? 1 : n === 'sculk_shrieker' ? 2 : 0; } }
    const kind = this.kinds[s];
    if (kind === 1) {
      if (!this.canActivate(s) || (src instanceof Mob && src.def.type === 'warden')) return;
      const e = g.survival.blockEntities.ensure(x, y, z); if (!e) return;
      const c = this.control(e);
      if (c.user.canReceive(x, y, z, 'step', null, s)) g.vibes.force(this.data(e), c.user, 'step', src, px, py, pz);
    } else if (kind === 2) {
      const p = this.playerOf(src); if (!p) return;
      const e = g.survival.blockEntities.ensure(x, y, z); if (e) this.tryShriek(e, p);
    }
  }

  // ---------------- shriekers
  /** SculkShriekerBlockEntity.tryGetPlayer: the player, the player riding it, a projectile's or a dropped item's owner */
  playerOf(src: GSource | null): Target | null {
    if (!src) return null;
    const p = this.g.mobs.player;
    if (isLiving(src)) return src.isPlayer ? src : this.g.player.vehicle === src ? p : null;
    return src.owner?.isPlayer ? src.owner : null;
  }
  /** SculkShriekerBlockEntity.VibrationUser: the clicking of sensors within eight blocks, when a player is behind them */
  private shriekerControl(e: BlockEntity): Ctl {
    const g = this.g, self = this;
    const user: VibUser = {
      radius: 8, listens: 'shrieker_can_listen', adjacent: true,
      pos: () => [e.x + 0.5, e.y + 0.5, e.z + 0.5],
      canReceive: (_bx, _by, _bz, _event, src) => !self.on(self.state(e), 'shrieking') && self.playerOf(src) !== null,
      onReceive: (_bx, _by, _bz, _event, src, owner) => { const p = self.playerOf(owner ?? src); if (p) self.tryShriek(e, p); },
      changed: () => self.changed(e),
    };
    return { user, listener: { pos: user.pos, radius: 8, handle: (ev, src, st, x, y, z) => g.vibes.hear(self.data(e), user, ev, src, st, x, y, z) } };
  }
  /** SculkShriekerBlockEntity.canRespond: a shrieker that can summon, not in peaceful, with wardens allowed */
  private canRespond(e: BlockEntity, s = this.state(e)): boolean { return this.on(s, 'can_summon') && this.g.difficulty !== 0 && this.g.rules.spawnWardens; }
  /** SculkShriekerBlockEntity.tryShriek: a warning first when it could summon (the shriek only if the warning counted) */
  tryShriek(e: BlockEntity, player: Target) {
    const s = this.state(e);
    if (this.g.blocks.name(s) !== 'sculk_shrieker' || this.on(s, 'shrieking')) return;
    e.warning = 0;
    if (!this.canRespond(e) || this.tryToWarn(e, player)) this.shriek(e, player);
  }
  private tryToWarn(e: BlockEntity, player: Target): boolean { const lv = this.tryWarn(e.x, e.y, e.z, player); if (lv < 0) return false; e.warning = lv; return true; }
  /** SculkShriekerBlockEntity.shriek: ninety ticks of shrieking (level event 3007), heard as a game event of its own */
  private shriek(e: BlockEntity, src: GSource | null) {
    const g = this.g, s = this.state(e);
    g.sim.setBlock(e.x, e.y, e.z, g.blocks.with(s, 'shrieking', 'true'), 2);
    g.sim.scheduleBlockTick(e.x, e.y, e.z, g.blocks.stateBlock[s], 90);
    g.sim.event(3007, e.x, e.y, e.z, 0);
    g.vibes.post('shriek', e.x + 0.5, e.y + 0.5, e.z + 0.5, src);
    this.changed(e);
  }
  /** SculkShriekerBlockEntity.tryRespond: a warden comes (at the fourth warning) or is heard nearby, and darkness falls around */
  tryRespond(x: number, y: number, z: number, s = this.g.world.getState(x, y, z)) {
    const g = this.g, e = g.survival.blockEntities.get(x, y, z); if (!e) return;
    if (!this.canRespond(e, s) || !((e.warning ?? 0) > 0)) return;
    if (!this.trySummonWarden(e)) this.wardenReply(e);
    this.darknessAround(x + 0.5, y + 0.5, z + 0.5, null, 40);
  }
  /** SculkShriekerBlockEntity.preRemoveSideEffects: a shrieker broken mid-shriek still answers */
  preRemove(e: BlockEntity, s: number) { if (this.on(s, 'shrieking')) this.tryRespond(e.x, e.y, e.z, s); }
  /** playWardenReplySound: somewhere within ten blocks, loud */
  private wardenReply(e: BlockEntity) {
    const snd = NEARBY[e.warning ?? 0]; if (!snd) return;
    const R = () => Math.floor(Math.random() * 21) - 10;
    this.g.sounds.play(snd, 5, 1, [e.x + R() + 0.5, e.y + R() + 0.5, e.z + R() + 0.5]);
  }
  /** trySummonWarden (SpawnUtil.trySpawnMob, twenty tries within five blocks across and six up or down) */
  private trySummonWarden(e: BlockEntity): boolean { return (e.warning ?? 0) >= 4 && !!this.g.mobs.summonWarden?.(e.x, e.y, e.z); }
  /**
   * Warden.applyDarknessAround (MobEffectUtil.addEffectToPlayersAround): darkness for thirteen seconds to a player in
   * survival or adventure within the radius who has none, or less than ten seconds of it left
   */
  darknessAround(x: number, y: number, z: number, _source: Mob | null, radius: number) {
    const g = this.g, sv = g.survival, p = g.player;
    if (sv.dead || !(sv.mode === 'survival' || sv.mode === 'adventure')) return;
    if (!((p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2 < radius * radius)) return;
    const cur = sv.effects.list.get('darkness');
    if (cur && !(cur.amp < 0) && !(cur.dur !== -1 && cur.dur <= 199)) return;
    sv.effects.add({ id: 'darkness', dur: 260, amp: 0, ambient: false, particles: false, icon: false });
  }

  // ---------------- the warden spawn tracker
  /** WardenSpawnTracker.tick (ServerPlayer.tick): the warning level falls by one every ten minutes without a warning */
  tickTracker() {
    const t = this.tracker;
    if (t.since >= 12000) { t.level = Math.max(0, t.level - 1); t.since = 0; } else t.since++;
    if (t.cooldown > 0) t.cooldown--;
  }
  /**
   * WardenSpawnTracker.tryWarn: no warning with a warden within 24 blocks, nor while the player's cooldown runs; otherwise
   * the level goes up by one (to four at most) with a cooldown of ten seconds. -1 for no warning
   */
  tryWarn(x: number, y: number, z: number, _player: Target): number {
    const g = this.g, cx = x + 0.5, cy = y + 0.5, cz = z + 0.5;
    for (const m of g.mobs.list) if (!m.removed && m.def.type === 'warden') { const b = m.box(); if (b[3] > cx - 24 && b[0] < cx + 24 && b[4] > cy - 24 && b[1] < cy + 24 && b[5] > cz - 24 && b[2] < cz + 24) return -1; }
    const t = this.tracker;
    if (t.cooldown > 0) return -1;
    t.since = 0; t.cooldown = 200; t.level = Math.min(4, Math.max(0, t.level + 1));
    return t.level;
  }
  saveTracker(): SpawnTracker | undefined { const t = this.tracker; return t.level || t.since || t.cooldown ? { ...t } : undefined; }
  loadTracker(o: unknown) { const t = o as Partial<SpawnTracker> | undefined; this.tracker = { since: Math.max(0, Math.trunc(+(t?.since ?? 0)) || 0), level: Math.min(4, Math.max(0, Math.trunc(+(t?.level ?? 0)) || 0)), cooldown: Math.max(0, Math.trunc(+(t?.cooldown ?? 0)) || 0) }; }

  // ---------------- catalysts
  /** SculkCatalystBlockEntity.CatalystListener: eight blocks, told by distance (the nearest catalyst takes the experience) */
  private catalystControl(e: BlockEntity): Ctl {
    const self = this;
    const listener: GListener = { pos: () => [e.x + 0.5, e.y + 0.5, e.z + 0.5], radius: 8, byDistance: true, handle: (ev, src, _st, x, y, z) => self.catalystHeard(e, ev, src, x, y, z) };
    return { listener, user: null as unknown as VibUser };
  }
  /**
   * CatalystListener.handleGameEvent: a living thing died near. The experience it would have dropped (none from the young)
   * becomes charge at where it died, it drops none, and the catalyst blooms
   */
  private catalystHeard(e: BlockEntity, event: string, src: GSource | null, x: number, y: number, z: number): boolean {
    if (event !== 'entity_die' || !isLiving(src)) return false;
    const g = this.g;
    if (!this.xpConsumed(src)) {
      const xp = this.xpReward(src);
      if (xp > 0) {
        this.addCursors(e, Math.floor(x), Math.floor(y + 0.5), Math.floor(z), xp); this.changed(e);
        // tryAwardItSpreadsAdvancement: the player who last hurt it, with the blow that killed it
        if (src instanceof Mob && src.lastHurtByMob?.isPlayer) g.advancements.killed('kill_mob_near_sculk_catalyst', g.advancements.mobEnt(src), g.advancements.dmgOf(src.lastDamageType ?? 'player_attack', src.lastSource ?? { by: g.mobs.player }));
      }
      this.consumeXp(src);
      this.bloom(e);
    }
    return true;
  }
  /** LivingEntity.wasExperienceConsumed */
  private xpConsumed(t: Target): boolean { return t instanceof Mob ? !!t.data.xpConsumed : this.g.survival.xpConsumed; }
  /** LivingEntity.skipDropExperience */
  private consumeXp(t: Target) { if (t instanceof Mob) t.data.xpConsumed = true; else this.g.survival.xpConsumed = true; }
  /**
   * shouldDropExperience and getExperienceReward: what a mob would give (nothing from the young of animals), and a dying
   * player's seven points a level up to a hundred (none kept with the inventory, none from a spectator)
   */
  private xpReward(t: Target): number {
    if (t instanceof Mob) return t.baby && !t.def.monster ? 0 : t.experienceReward();
    const g = this.g, sv = g.survival;
    return g.rules.keepInventory || sv.spectator ? 0 : Math.min(sv.xpLevel * 7, 100);
  }
  /** CatalystListener.bloom: for eight ticks, two sculk souls rise, the bloom sounds */
  private bloom(e: BlockEntity) {
    const g = this.g, s = this.state(e), R = Math.random;
    if (g.blocks.name(s) !== 'sculk_catalyst') return;
    g.sim.setBlock(e.x, e.y, e.z, g.blocks.with(s, 'bloom', 'true'), 3);
    g.sim.scheduleBlockTick(e.x, e.y, e.z, g.blocks.stateBlock[s], 8);
    const gauss = () => { let u = 0; while (u === 0) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
    for (let i = 0; i < 2; i++) g.effects.spawn('sculk_soul', e.x + 0.5 + gauss() * 0.2, e.y + 1.15, e.z + 0.5 + gauss() * 0.2, 0, 0, 0);
    g.sounds.play('block.sculk_catalyst.bloom', 2, 0.6 + Math.fround(R()) * 0.4, [e.x + 0.5, e.y + 0.5, e.z + 0.5]);
  }

  // ---------------- the level's sculk spreader (SculkSpreader.createLevelSpreader)
  /** SculkSpreader.addCursors: charge in parcels of up to a thousand, 32 cursors at most */
  private addCursors(e: BlockEntity, x: number, y: number, z: number, charge: number) {
    const list = (e.cursors ??= []);
    while (charge > 0) { const c = Math.min(charge, 1000); if (list.length < 32) list.push({ x, y, z, charge: c, decay: 1, update: 0, facings: null }); charge -= c; }
  }
  /** the live world as the world generation's multiface code expects it */
  private lvl: Core | null = null; private veinCfg: MfConfig | null = null; private sameCfg: MfConfig | null = null;
  private level(): Core {
    if (this.lvl) return this.lvl;
    const g = this.g, sim = g.sim, info = g.info, b = g.blocks;
    const L = {
      get: (x: number, y: number, z: number) => sim.get(x, y, z),
      // (MultifaceSpreader.DefaultSpreaderConfig.placeBlock: no neighbour updates)
      set: (x: number, y: number, z: number, s: number) => sim.setBlock(x, y, z, s, 2),
      isAir: (s: number) => (info.flags[s] & F.AIR) !== 0, fluid: info.fluid,
      sturdy: (s: number, dir: number, type = 0) => ((info.sturdy[s] >> (type * 6 + dir)) & 1) === 1,
      replaceable: (s: number) => (info.flags[s] & F.REPLACEABLE) !== 0, isSourceWater: (s: number) => (info.fluid[s] & 7) === 5,
      WATER: b.id('water'), markPost: () => {},
    };
    this.lvl = { L, blocks: b, info, rules: sim.rules, tag: (n: string) => sim.rules.tag(n) } as unknown as Core;
    const vein = b.block('sculk_vein'); this.veinCfg = mfConfig(this.lvl, vein); this.sameCfg = mfConfig(this.lvl, vein, [0]);
    return this.lvl;
  }
  /** SculkSpreader.updateCursors (the level's: cursors on one block merge, no charge spent near the catalyst grows anything) */
  private updateCursors(e: BlockEntity) {
    const list = e.cursors; if (!list || !list.length) return;
    const g = this.g;
    // ChargeCursor.shouldUpdate: only where blocks tick (around the catalyst)
    if (!g.mobs.world.isLoaded(e.x, e.z)) return;
    const kept: Cursor[] = [], at = new Map<string, Cursor>(), charge = new Map<string, number>();
    for (const c of list) {
      // isPosUnreasonable: a cursor more than 1024 blocks off is dropped
      if (Math.max(Math.abs(c.x - e.x), Math.abs(c.y - e.y), Math.abs(c.z - e.z)) > 1024) continue;
      this.updateCursor(c, e);
      if (c.charge <= 0) { g.sim.event(3006, c.x, c.y, c.z, 0); continue; }
      const k = c.x + ',' + c.y + ',' + c.z;
      charge.set(k, (charge.get(k) ?? 0) + c.charge);
      const ex = at.get(k);
      if (!ex) { at.set(k, c); kept.push(c); }
      else if (c.charge + ex.charge <= 1000) { ex.charge += c.charge; c.charge = 0; ex.update = Math.min(ex.update, c.update); }
      else { kept.push(c); if (c.charge < ex.charge) at.set(k, c); }
    }
    // level event 3006: the charge crawls over the faces it is on (a puff of it where it ran out)
    for (const [k, n] of charge) {
      const c = at.get(k), faces = c?.facings; if (!(n > 0) || !faces) continue;
      const count = Math.trunc(Math.log1p(n) / f(2.3)) + 1;
      let packed = 0; for (const d of faces) packed |= 1 << d;
      g.sim.event(3006, c!.x, c!.y, c!.z, (count << 6) + packed);
    }
    e.cursors = kept;
    this.changed(e);
  }
  /** SculkBehaviour of a block: 1 sculk, 2 a vein, 0 anything else (DEFAULT) */
  private behaviour(s: number): number { const n = this.b.name(s); return n === 'sculk' ? 1 : n === 'sculk_vein' ? 2 : 0; }
  /** SculkSpreader.ChargeCursor.update */
  private updateCursor(c: Cursor, e: BlockEntity) {
    if (c.charge <= 0) return;
    if (c.update > 0) { c.update--; return; }
    const g = this.g, sim = g.sim;
    let s = sim.get(c.x, c.y, c.z), kind = this.behaviour(s);
    if (this.attemptSpreadVein(kind, c, s)) {
      // (sculk itself does not change when veins grow off it)
      if (kind !== 1) { s = sim.get(c.x, c.y, c.z); kind = this.behaviour(s); }
      sim.sound('block.sculk.spread', c.x, c.y, c.z, 1, 1);
    }
    c.charge = this.useCharge(kind, c, e);
    if (c.charge <= 0) { this.discharged(kind, s, c.x, c.y, c.z); return; }
    const to = this.movementPos(c);
    if (to) { this.discharged(kind, s, c.x, c.y, c.z); c.x = to[0]; c.y = to[1]; c.z = to[2]; s = sim.get(c.x, c.y, c.z); }
    // (the cursor of the level stays where it is when it finds nowhere to go)
    if (this.behaviour(s) !== 0) { const faces: number[] = []; if (this.b.name(s) === 'sculk_vein') for (let d = 0; d < 6; d++) if (this.b.get(s, DIRN[d]) === 'true') faces.push(d); c.facings = faces; }
    c.decay = kind === 0 ? Math.max(c.decay - 1, 0) : 1;
    c.update = 1;
  }
  /** SculkBehaviour.attemptSpreadVein (SculkVeinBlock.regrow for the default behaviour with faces to grow on) */
  private attemptSpreadVein(kind: number, c: Cursor, s: number): boolean {
    const D = this.level(), sim = this.g.sim, b = this.b;
    if (kind !== 0) return spreadAll(D, this.veinCfg!, s, c.x, c.y, c.z, false) > 0;
    if (c.facings === null) return spreadAll(D, this.sameCfg!, sim.get(c.x, c.y, c.z), c.x, c.y, c.z, false) > 0;
    if (c.facings.length === 0) return spreadAll(D, this.veinCfg!, s, c.x, c.y, c.z, false) > 0;
    if (!(this.g.info.flags[s] & F.AIR) && (this.g.info.fluid[s] & 3) !== 1) return false;
    let ns = b.id('sculk_vein'), any = false;
    for (const d of c.facings) if (sim.rules.multifaceAttach(sim.get(c.x + DX[d], c.y + DY[d], c.z + DZ[d]), d)) { ns = b.with(ns, DIRN[d], 'true'); any = true; }
    if (!any) return false;
    if ((this.g.info.fluid[s] & 3) !== 0) ns = b.with(ns, 'waterlogged', 'true');
    sim.setBlock(c.x, c.y, c.z, ns, 3);
    return true;
  }
  /** SculkBehaviour.attemptUseCharge of sculk, veins, and anything else */
  private useCharge(kind: number, c: Cursor, e: BlockEntity): number {
    const g = this.g, sim = g.sim, r = sim.random;
    if (kind === 0) return c.decay > 0 ? c.charge : 0;
    if (kind === 2) {
      // SculkVeinBlock: the block behind the vein turns to sculk for a point of charge, or half the charge fades now and then
      if (this.placeSculk(c.x, c.y, c.z)) return c.charge - 1;
      return r.nextIntB(10) === 0 ? Math.floor(f(c.charge * 0.5)) : c.charge;
    }
    // SculkBlock: a growth on top (a sensor, or a shrieker that cannot summon) for ten charge, away from the catalyst and from
    // more than two other growths; else the charge fades, faster the further it went
    const charge = c.charge;
    if (!(charge !== 0 && r.nextIntB(10) === 0)) return charge;
    const dx = c.x - e.x, dy = c.y - e.y, dz = c.z - e.z, distSq = dx * dx + dy * dy + dz * dz, close = distSq < 16;
    if (!close && this.canPlaceGrowth(c.x, c.y, c.z)) {
      if (r.nextIntB(10) < charge) {
        const b = this.b; let s = r.nextIntB(11) === 0 ? b.id('sculk_shrieker', { can_summon: 'false' }) : b.id('sculk_sensor');
        if (b.hasProp(s, 'waterlogged') && (g.info.fluid[sim.get(c.x, c.y + 1, c.z)] & 3) !== 0) s = b.with(s, 'waterlogged', 'true');
        sim.setBlock(c.x, c.y + 1, c.z, s, 3);
        const t = g.info.soundTypes[g.info.blockData.get(b.name(s))?.sound ?? 0]; if (t) g.sounds.play(t[4], 1, 1, [c.x + 0.5, c.y + 0.5, c.z + 0.5]);
      }
      return Math.max(0, charge - 10);
    }
    if (r.nextIntB(5) !== 0) return charge;
    if (close) return charge - 1;
    // getDecayPenalty
    const outer = f(f(Math.sqrt(distSq)) - 4), factor = Math.min(1, f(f(outer * outer) / 400));
    return charge - Math.max(1, Math.trunc(f(f(charge * factor) * 0.5)));
  }
  /** SculkBlock.canPlaceGrowth: air or water above, at most two growths in the nine by three by nine about it */
  private canPlaceGrowth(x: number, y: number, z: number): boolean {
    const sim = this.g.sim, above = sim.get(x, y + 1, z), info = this.g.info;
    if (!((info.flags[above] & F.AIR) !== 0 || (this.b.name(above) === 'water' && (info.fluid[above] & 3) === 1))) return false;
    const inhibitors = sim.rules.tag('sculk_growth_inhibitors'); let n = 0;
    for (let dz = -4; dz <= 4; dz++) for (let dy = 0; dy <= 2; dy++) for (let dx = -4; dx <= 4; dx++) if (inhibitors[sim.get(x + dx, y + dy, z + dz)] && ++n > 2) return false;
    return true;
  }
  /** SculkVeinBlock.attemptPlaceSculk: a block the vein lies on becomes sculk, grows veins of its own, and the veins next to it discharge */
  private placeSculk(x: number, y: number, z: number): boolean {
    const g = this.g, sim = g.sim, b = this.b, D = this.level(), state = sim.get(x, y, z), dirs = [0, 1, 2, 3, 4, 5], repl = sim.rules.tag('sculk_replaceable');
    shuffle(dirs, sim.random);
    for (const d of dirs) {
      if (!hasFace(D, state, d)) continue;
      const sx = x + DX[d], sy = y + DY[d], sz = z + DZ[d];
      if (!repl[sim.get(sx, sy, sz)]) continue;
      const sculk = b.id('sculk');
      sim.setBlock(sx, sy, sz, sculk, 3);
      sim.sound('block.sculk.spread', sx, sy, sz, 1, 1);
      spreadAll(D, this.veinCfg!, sculk, sx, sy, sz, false);
      const skip = OPP[d];
      for (let k = 0; k < 6; k++) {
        if (k === skip) continue;
        const vx = sx + DX[k], vy = sy + DY[k], vz = sz + DZ[k], vs = sim.get(vx, vy, vz);
        if (b.name(vs) === 'sculk_vein') this.veinDischarged(vs, vx, vy, vz);
      }
      return true;
    }
    return false;
  }
  /** SculkVeinBlock.onDischarged: the faces against sculk go, and a vein with none left is gone */
  private veinDischarged(s: number, x: number, y: number, z: number) {
    const sim = this.g.sim, b = this.b;
    for (let d = 0; d < 6; d++) if (b.get(s, DIRN[d]) === 'true' && b.name(sim.get(x + DX[d], y + DY[d], z + DZ[d])) === 'sculk') s = b.with(s, DIRN[d], 'false');
    let any = false; for (let d = 0; d < 6; d++) if (b.get(s, DIRN[d]) === 'true') any = true;
    if (!any) s = (this.g.info.fluid[sim.get(x, y, z)] & 3) === 0 ? b.id('air') : b.id('water');
    sim.setBlock(x, y, z, s, 3);
  }
  private discharged(kind: number, s: number, x: number, y: number, z: number) { if (kind === 2 && this.b.name(s) === 'sculk_vein') this.veinDischarged(s, x, y, z); }
  /** ChargeCursor.getValidMovementPos: a neighbour (no corners) of sculk or vein that it can get to, one with a block to turn first */
  private movementPos(c: Cursor): number[] | null {
    const sim = this.g.sim, b = this.b, list = NEIGHBOURS.slice(), repl = sim.rules.tag('sculk_replaceable'), info = this.g.info;
    shuffle(list, sim.random);
    const unob = (d: number) => { const s = sim.get(c.x + DX[d], c.y + DY[d], c.z + DZ[d]); return !(((info.sturdy[s] >> OPP[d]) & 1) === 1); };
    let rx = c.x, ry = c.y, rz = c.z;
    for (const o of list) {
      const nx = c.x + o[0], ny = c.y + o[1], nz = c.z + o[2], t = sim.get(nx, ny, nz), kind = this.behaviour(t);
      if (kind === 0) continue;
      let free: boolean;
      if (Math.abs(o[0]) + Math.abs(o[1]) + Math.abs(o[2]) === 1) free = true;
      else {
        const dX = o[0] < 0 ? 4 : 5, dY = o[1] < 0 ? 0 : 1, dZ = o[2] < 0 ? 2 : 3;
        free = o[0] === 0 ? unob(dY) || unob(dZ) : o[1] === 0 ? unob(dX) || unob(dZ) : unob(dX) || unob(dY);
      }
      if (!free) continue;
      rx = nx; ry = ny; rz = nz;
      // SculkVeinBlock.hasSubstrateAccess
      if (kind === 2) { let access = false; for (let d = 0; d < 6; d++) if (b.get(t, DIRN[d]) === 'true' && repl[sim.get(nx + DX[d], ny + DY[d], nz + DZ[d])]) { access = true; break; } if (access) break; }
    }
    return rx === c.x && ry === c.y && rz === c.z ? null : [rx, ry, rz];
  }

  // ---------------- client side
  /**
   * level event 3006 (LevelEventHandler): charge on the faces of a block, more the more there is (with its sound now and
   * then), or where it ran out a pop of it all over
   */
  chargeEffect(x: number, y: number, z: number, data: number) {
    const g = this.g, fx = g.effects, R = Math.random, count = data >> 6;
    if (count > 0) {
      if (Math.fround(R()) < 0.3 + count * 0.1) g.sounds.play('block.sculk.charge', 0.15 + 0.02 * count * count * Math.fround(R()), 0.4 + 0.3 * count * Math.fround(R()), [x + 0.5, y + 0.5, z + 0.5]);
      const faces = data & 63, sp = () => -0.005 + R() * 0.01;
      const face = (d: number, roll: number, step: number) => {
        for (let i = Math.floor(R() * (count + 1)); i > 0; i--) {
          const sx = DX[d], sy = DY[d], sz = DZ[d];
          fx.spawn('sculk_charge', x + 0.5 + (sx === 0 ? R() - 0.5 : sx * step), y + 0.5 + (sy === 0 ? R() - 0.5 : sy * step), z + 0.5 + (sz === 0 ? R() - 0.5 : sz * step), sx === 0 ? sp() : 0, sy === 0 ? sp() : 0, sz === 0 ? sp() : 0, undefined, roll);
        }
      };
      if (faces === 0) for (let d = 0; d < 6; d++) face(d, d === 0 ? Math.PI : 0, d < 2 ? 0.65 : 0.57);
      else for (let d = 0; d < 6; d++) if (faces & (1 << d)) face(d, d === 1 ? Math.PI : 0, 0.35);
      return;
    }
    g.sounds.play('block.sculk.charge', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
    const solid = (g.info.flags[g.world.getState(x, y, z)] & F.FULL_COLLISION) !== 0, n = solid ? 40 : 20, spread = solid ? 0.45 : 0.25;
    for (let i = 0; i < n; i++) {
      const vx = 2 * Math.fround(R()) - 1, vy = 2 * Math.fround(R()) - 1, vz = 2 * Math.fround(R()) - 1;
      fx.spawn('sculk_charge_pop', x + 0.5 + vx * spread, y + 0.5 + vy * spread, z + 0.5 + vz * spread, vx * 0.07, vy * 0.07, vz * 0.07);
    }
  }
  /** level event 3007: ten rings rise from the shrieker five ticks apart, and the shriek sounds (not under water) */
  shriekEffect(x: number, y: number, z: number) {
    const g = this.g, s = g.world.getState(x, y, z);
    for (let i = 0; i < 10; i++) g.effects.spawn('shriek', x + 0.5, y + 0.5, z + 0.5, 0, 0, 0, undefined, i * 5);
    if (g.blocks.get(s, 'waterlogged') !== 'true') g.sounds.play('block.sculk_shrieker.shriek', 2, 0.6 + Math.fround(Math.random()) * 0.4, [x + 0.5, y + 0.5, z + 0.5]);
  }
  /** SculkSensorBlock.animateTick: an active sensor gives off red dust on its sides */
  sensorDust(s: number, x: number, y: number, z: number) {
    if (this.b.get(s, 'sculk_sensor_phase') !== 'active') return;
    const R = Math.random, d = Math.floor(R() * 6);
    if (d < 2) return;
    const px = x + 0.5 + (DX[d] === 0 ? 0.5 - R() : DX[d] * 0.6), py = y + 0.25, pz = z + 0.5 + (DZ[d] === 0 ? 0.5 - R() : DZ[d] * 0.6);
    // DustColorTransitionOptions.SCULK_TO_REDSTONE: from the sensor's teal to red
    this.g.effects.spawn('dust_color_transition', px, py, pz, 0, Math.fround(R()) * 0.04, 0, [0x39 / 255, 0xd6 / 255, 0xe0 / 255, 1, 0, 0]);
  }
}
