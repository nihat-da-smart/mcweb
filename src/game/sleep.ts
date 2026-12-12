// Beds: AbstractBedBlock.useWithoutItem, ServerPlayer.startSleepInBed, LivingEntity.startSleeping / stopSleeping,
// the night skip of ServerLevel.tick and the respawn point a bed sets (ServerPlayer.RespawnConfig).
import type { Game } from '../engine/game';
import { F } from '../shared/stateinfo';
import { noCollision } from './mobs/physics';
import { InBedScreen } from '../ui/screens';
import { renderText } from './cmd/text';

/** BedRule (the environment attributes gameplay/bed_rule and gameplay/straw_bed_rule of the dimension) */
interface BedRule { can_sleep: string; can_set_spawn: string; destroy_on_use?: boolean; destroy_on_leave?: boolean; error_message?: unknown }
/** BedRule.CAN_SLEEP_WHEN_DARK, the attribute's default */
const WHEN_DARK: BedRule = { can_sleep: 'when_dark', can_set_spawn: 'always', error_message: { translate: 'block.minecraft.bed.no_sleep' } };

const STEP: Record<string, [number, number]> = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };
const CLOCKWISE: Record<string, string> = { north: 'east', east: 'south', south: 'west', west: 'north' };
const OPPOSITE: Record<string, string> = { north: 'south', south: 'north', west: 'east', east: 'west' };
// Direction.toYRot
const Y_ROT: Record<string, number> = { south: 0, west: 90, north: 180, east: 270 };
const wrap = (d: number) => { d %= 360; if (d >= 180) d -= 360; if (d < -180) d += 360; return d; };

export class Sleep {
  /** the head of the bed the player lies in */
  bed: [number, number, number] | null = null; facing = 'north';
  /** Player.sleepCounter: up to 100 while asleep, then on to 110 while the eyes open again */
  counter = 0;
  /** the bed that was used last (its head) and where the player looked at the time */
  respawn: { x: number; y: number; z: number; yaw: number; /** set by command: valid without a bed */ forced?: boolean; /** a respawn anchor's dimension (the overworld when absent) */ dim?: string } | null = null;
  /** a respawn at a bed whose chunk still has to load */
  private pending = false;
  private climbable: Set<string>;
  constructor(private game: Game) { this.climbable = new Set((game.worldgen.blockTags['minecraft:climbable'] ?? []).map((n: string) => n.replace('minecraft:', ''))); }
  get sleeping(): boolean { return this.bed !== null; }
  private isBed(state: number): boolean { return state !== 0 && this.game.info.isA(this.game.blocks.name(state), 'AbstractBedBlock'); }
  clear() { this.bed = null; this.counter = 0; this.respawn = null; this.pending = false; }
  /** /spawnpoint: the respawn position is set without a bed (ServerPlayer.setRespawnPosition, forced) */
  setRespawn(x: number, y: number, z: number, yaw: number) { this.respawn = { x, y, z, yaw, forced: true }; }
  save(): unknown { return { respawn: this.respawn }; }
  load(o: any) { this.clear(); const r = o?.respawn; if (r && typeof r.x === 'number') this.respawn = { x: r.x, y: r.y, z: r.z, yaw: r.yaw ?? 0, ...(r.forced ? { forced: true } : {}), ...(typeof r.dim === 'string' ? { dim: r.dim } : {}) }; }
  /** the dimension the player respawns in */
  get respawnDim(): string { return this.respawn?.dim ?? 'minecraft:overworld'; }

  // ---------------- respawn anchors
  /** RespawnAnchorBlock.useItemOn and useWithoutItem: glowstone charges it (up to four); a charged one sets the respawn point
   * where anchors work, and blows up anywhere else. 0 when the click goes on to the item. */
  useAnchor(x: number, y: number, z: number, state: number, held: { id: string } | null, hand: number): number {
    const g = this.game, b = g.blocks, sv = g.survival;
    state = g.world.getState(x, y, z); if (b.name(state) !== 'respawn_anchor') return 0;
    const charges = +(b.get(state, 'charges') ?? 0), at: [number, number, number] = [x + 0.5, y + 0.5, z + 0.5];
    if (held?.id === 'glowstone' && charges < 4) {
      // RespawnAnchorBlock.charge: GameEvent.BLOCK_CHANGE with the new state
      const ns = b.with(state, 'charges', String(charges + 1));
      g.sim.setBlock(x, y, z, ns, 3); g.vibes.atBlock('block_change', x, y, z, g.mobs.player, ns);
      g.sounds.play('block.respawn_anchor.charge', 1, 1, at);
      sv.consumeHeld();
      return 1;
    }
    // (glowstone in the off hand charges it on the off hand's turn)
    if (hand === 0 && sv.inv.items[40]?.id === 'glowstone' && charges < 4) return 0;
    if (hand !== 0 || charges === 0) return 0;
    if (!g.dimAttr('gameplay/respawn_anchor_works')) { this.explodeAnchor(x, y, z); return 1; }
    const r = this.respawn;
    if (!r || r.x !== x || r.y !== y || r.z !== z || this.respawnDim !== g.dim) {
      this.respawn = { x, y, z, yaw: 0, dim: g.dim };
      g.chat(g.uiAssets.tr('block.minecraft.set_spawn'));
      g.sounds.play('block.respawn_anchor.set_spawn', 1, 1, at);
    }
    return 1;
  }
  /** RespawnAnchorBlock.explode: a blast of five with fire (water next to it shields its own block) */
  private explodeAnchor(x: number, y: number, z: number) {
    const g = this.game;
    g.sim.setBlock(x, y, z, 0, 3);
    g.mobs.explode({ x: x + 0.5, y: y + 0.5, z: z + 0.5, radius: 5, kind: 'block', fire: true, damage: 'bad_respawn_point' });
  }
  /** RespawnAnchorBlock.findStandUpPosition: around it, then a level down, a level up, and on top; safe places first */
  private anchorStandUp(x: number, y: number, z: number): number[] | null {
    const H = [[0, -1], [-1, 0], [0, 1], [1, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]];
    const offsets = [...H.map(([dx, dz]) => [dx, 0, dz]), ...H.map(([dx, dz]) => [dx, -1, dz]), ...H.map(([dx, dz]) => [dx, 1, dz]), [0, 1, 0]];
    for (const careful of [true, false]) for (const [dx, dy, dz] of offsets) { const r = this.dismount(x + dx, y + dy, z + dz, careful); if (r) return r; }
    return null;
  }

  /** the player used one of the two halves of a bed */
  use(x: number, y: number, z: number, state: number) {
    const g = this.game, b = g.blocks, w = g.world, name = b.name(state), part = b.get(state, 'part'), facing = b.get(state, 'facing') ?? 'north', st = STEP[facing];
    // the other half has to be there: the head lies in the direction the foot faces
    const nd = part === 'foot' ? 1 : -1, other = w.getState(x + st[0] * nd, y, z + st[1] * nd);
    if (b.name(other) !== name || b.get(other, 'part') === part) return;
    if (part !== 'head') { x += st[0]; z += st[1]; state = other; }
    // AbstractBedBlock.useWithoutItem: the dimension's rule for the bed; one destroyed on use says why (if it has words for it)
    const rule = this.rule(name);
    if (rule.destroy_on_use) {
      const msg = this.ruleText(rule); if (msg) g.overlayMessage(msg);
      // StrawBedBlock.destroyOnUse: it falls apart; BedBlock.destroyOnUse: both halves go and it blows up where it was
      // (badRespawnPointExplosion, ExplosionInteraction.BLOCK, with fire)
      if (name === 'straw_bed') { this.destroyStrawBed(x, y, z); return; }
      g.sim.removeBlock(x, y, z); const ox = x - st[0], oz = z - st[1];
      if (b.name(w.getState(ox, y, oz)) === name) g.sim.removeBlock(ox, y, oz);
      g.mobs.explode({ x: x + 0.5, y: y + 0.5, z: z + 0.5, radius: 5, kind: 'block', fire: true, damage: 'bad_respawn_point' });
      return;
    }
    // (kickVillagerOutOfBed: a villager asleep in it is woken instead)
    if (b.get(state, 'occupied') === 'true') { if (!g.mobs.wakeVillagerIn(x, y, z)) g.overlayMessage(g.uiAssets.tr('block.minecraft.bed.occupied')); return; }
    const problem = this.start(x, y, z, state, facing, rule);
    if (problem) g.overlayMessage(problem);
  }
  /** AbstractBedBlock.getBedRule: the dimension's bed_rule (straw_bed_rule for a straw bed) */
  rule(blockName: string): BedRule {
    const r = this.game.dimAttr(blockName === 'straw_bed' ? 'gameplay/straw_bed_rule' : 'gameplay/bed_rule');
    return r && typeof r === 'object' && typeof r.can_sleep === 'string' ? (r as BedRule) : WHEN_DARK;
  }
  /** BedRule.Rule.test: always, when it is dark outside (Level.isDarkOutside: no fixed time and the sky darkened by four), never */
  private ruleHolds(r: string): boolean { const g = this.game; return r === 'always' || (r === 'when_dark' && !g.dimType()?.has_fixed_time && g.skyDarken() >= 4); }
  private ruleText(rule: BedRule): string | null { const g = this.game; return rule.error_message === undefined ? null : renderText(rule.error_message, { source: null, tr: (k, ...a) => g.uiAssets.tr(k, ...a) }); }
  /** StrawBedBlock.destroyBed: its sound, and the half used goes (the other follows it, BedBlock.updateShape) */
  destroyStrawBed(x: number, y: number, z: number) {
    const g = this.game;
    g.sounds.play('block.straw_bed.break_leave', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
    g.sim.setBlock(x, y, z, 0, 3);
  }
  /** ServerPlayer.startSleepInBed: what is in the way (its words), or null */
  private start(x: number, y: number, z: number, state: number, facing: string, rule: BedRule): string | null {
    const g = this.game, w = g.world, info = g.info, p = g.player, sv = g.survival, st = STEP[facing];
    if (this.bed || sv.dead) return null;
    const reach = (bx: number, bz: number) => Math.abs(p.x - (bx + 0.5)) <= 3 && Math.abs(p.y - y) <= 2 && Math.abs(p.z - (bz + 0.5)) <= 3;
    const tr = (k: string) => g.uiAssets.tr(k);
    const canSleep = this.ruleHolds(rule.can_sleep), canSetSpawn = this.ruleHolds(rule.can_set_spawn);
    if (!reach(x, z) && !reach(x - st[0], z - st[1])) return tr('block.minecraft.bed.too_far_away');
    const free = (bx: number, bz: number) => !(info.flags[w.getState(bx, y + 1, bz)] & F.SUFFOCATING);
    if (!free(x, z) || !free(x - st[0], z - st[1])) return tr('block.minecraft.bed.obstructed');
    // (the rule says whether the spawn point is set here, and whether one may sleep now; BedRule.asProblem: its message)
    if (canSetSpawn) {
      const old = this.respawn;
      this.respawn = { x, y, z, yaw: p.yaw, ...(g.dim !== 'minecraft:overworld' ? { dim: g.dim } : {}) };
      if (!old || old.x !== x || old.y !== y || old.z !== z) g.chat(tr('block.minecraft.set_spawn'));
    }
    if (!canSleep) return this.ruleText(rule);
    if (!sv.creative) {
      // Monster.isPreventingPlayerRest: any monster within 8 blocks sideways and 5 up or down of the bed
      const cx = x + 0.5, cz = z + 0.5;
      for (const m of g.mobs.list) {
        if (!m.def.monster || !m.alive) continue;
        const mb = m.box();
        if (mb[0] < cx + 8 && mb[3] > cx - 8 && mb[1] < y + 5 && mb[4] > y - 5 && mb[2] < cz + 8 && mb[5] > cz - 8) return tr('block.minecraft.bed.not_safe');
      }
    }
    // LivingEntity.startSleeping: onto the mattress, an eighth above the top of the bed
    const shape = info.shapes[info.outline[state]]; if (!shape || !shape.length) return null;
    let top = 0; for (let i = 0; i < shape.length; i += 6) top = Math.max(top, shape[i + 4]);
    p.setPos(x + 0.5, y + top + 0.125, z + 0.5); p.vx = p.vy = p.vz = 0; p.fallDistance = 0; p.sprinting = false;
    g.sim.setBlock(x, y, z, g.blocks.with(state, 'occupied', 'true'), 3);
    // ServerPlayer.startSleepInBed: the bed's sleeping statistic (a straw bed has its own); startSleeping: the time since the
    // last rest starts over
    this.bed = [x, y, z]; this.facing = facing; this.counter = 0; sv.timeSinceRest = 0;
    sv.stats.custom(g.blocks.name(state) === 'straw_bed' ? 'sleep_in_straw_bed' : 'sleep_in_bed');
    // (SLEPT_IN_BED only where the bed may set the spawn point)
    if (canSetSpawn) g.advancements.plain('slept_in_bed');
    // ServerPlayer.startSleepInBed: with the game rule players_sleeping_percentage over a hundred no night can be slept through
    if (g.rules.playersSleepingPercentage > 100) g.overlayMessage(g.uiAssets.tr('sleep.not_possible'));
    g.ui.open(new InBedScreen(g));
    return null;
  }
  /** Player.stopSleepInBed: `forceful` when something woke the player (damage) */
  stop(forceful: boolean) {
    const bed = this.bed; if (!bed) return;
    const g = this.game, w = g.world, p = g.player, s = w.getState(bed[0], bed[1], bed[2]);
    this.bed = null; this.counter = forceful ? 0 : 100;
    if (this.isBed(s)) {
      g.sim.setBlock(bed[0], bed[1], bed[2], g.blocks.with(s, 'occupied', 'false'), 3);
      // AbstractBedBlock.onStopSleeping: a bed whose rule destroys it on leaving (a straw bed in the overworld) falls apart
      const name = g.blocks.name(s);
      if (this.rule(name).destroy_on_leave && name === 'straw_bed') this.destroyStrawBed(bed[0], bed[1], bed[2]);
      const pos = this.standUp(bed[0], bed[1], bed[2], g.blocks.get(s, 'facing') ?? this.facing, p.yaw) ?? [bed[0] + 0.5, bed[1] + 1.1, bed[2] + 0.5];
      this.place(pos, bed);
    }
    if (g.ui.screen instanceof InBedScreen) g.ui.close();
  }
  /** puts the player at a stand up position, looking at the bed */
  private place(pos: number[], bed: number[]) {
    const p = this.game.player, dx = bed[0] + 0.5 - pos[0], dz = bed[2] + 0.5 - pos[2];
    p.setPos(pos[0], pos[1], pos[2]); p.vx = p.vy = p.vz = 0; p.fallDistance = 0;
    if (dx !== 0 || dz !== 0) p.yaw = wrap((Math.atan2(dz, dx) * 180) / Math.PI - 90);
    p.pitch = 0;
  }
  /** once per game tick, before the player moves */
  tick() {
    const g = this.game;
    if (this.pending) this.resolveRespawn();
    const bed = this.bed;
    if (!bed) { if (this.counter > 0 && ++this.counter >= 110) this.counter = 0; return; }
    // ServerLevel.tick: enough of the players (SleepStatus: the game rule players_sleeping_percentage of the one there is, so
    // one at most a hundred percent) have slept long enough: the clock jumps to the next morning when time advances (time
    // marker wake_up_from_sleep), everybody wakes up and the rain stops (resetWeatherCycle)
    const needed = Math.max(1, Math.ceil((1 * g.rules.playersSleepingPercentage) / 100));
    if (this.counter >= 100 && needed <= 1) {
      if (g.rules.advanceTime) g.dayTime = g.dayTime + 24000 - ((g.dayTime + 24000) % 24000);
      if (g.rules.advanceWeather && g.weather.isRaining()) g.weather.reset();
      this.stop(false); return;
    }
    // (Player.tick: the counter stops at a hundred while asleep)
    if (this.counter < 100) this.counter++;
    // the bed was broken under the sleeper, or it is not dark any more
    if (!this.isBed(g.world.getState(bed[0], bed[1], bed[2])) || g.skyDarken() < 4) this.stop(false);
  }
  /** Gui.renderSleepOverlay: how dark the screen is, 0 to 1 */
  veil(): number {
    const t = this.counter; if (t <= 0) return 0;
    const a = t / 100; return a > 1 ? 1 - (t - 100) / 10 : a;
  }
  /** Camera.setup for a sleeper: the yaw of the view while lying in the bed */
  viewYaw(): number { return Y_ROT[this.facing] - 180; }

  // ---------------- where to stand next to a bed
  /** AbstractBedBlock.findStandUpPosition */
  standUp(x: number, y: number, z: number, forward: string, yaw: number): number[] | null {
    const g = this.game, right = CLOCKWISE[forward], rs = STEP[right], yr = (yaw * Math.PI) / 180;
    // Direction.isFacingAngle: prefer the side the player does not look towards
    const side = rs[0] * -Math.sin(yr) + rs[1] * Math.cos(yr) > 0 ? OPPOSITE[right] : right, s = STEP[side], f = STEP[forward];
    const surround = [[s[0], s[1]], [s[0] - f[0], s[1] - f[1]], [s[0] - f[0] * 2, s[1] - f[1] * 2], [-f[0] * 2, -f[1] * 2], [-s[0] - f[0] * 2, -s[1] - f[1] * 2],
      [-s[0] - f[0], -s[1] - f[1]], [-s[0], -s[1]], [-s[0] + f[0], -s[1] + f[1]], [f[0], f[1]], [s[0] + f[0], s[1] + f[1]]];
    const above = [[0, 0], [-f[0], -f[1]]];
    const at = (by: number, offsets: number[][], careful: boolean) => { for (const o of offsets) { const r = this.dismount(x + o[0], by, z + o[1], careful); if (r) return r; } return null; };
    if (this.isBed(g.world.getState(x, y - 1, z))) {
      // a bunk bed: around it, then around the bed below, then on top
      return at(y, surround, true) ?? at(y - 1, surround, true) ?? at(y, above, true) ?? at(y, surround, false) ?? at(y - 1, surround, false) ?? at(y, above, false);
    }
    const all = surround.concat(above);
    return at(y, all, true) ?? at(y, all, false);
  }
  /** DismountHelper.findSafeDismountLocation for a player */
  private dismount(x: number, y: number, z: number, careful: boolean): number[] | null {
    const g = this.game, w = g.world, info = g.info, b = g.blocks;
    const dangerous = (s: number) => { const n = b.name(s); return n === 'fire' || n === 'soul_fire' || n === 'lava' || n === 'magma_block' || n === 'lava_cauldron' || n === 'wither_rose' || n === 'sweet_berry_bush' || n === 'cactus' || n === 'powder_snow' || (n.endsWith('campfire') && b.get(s, 'lit') === 'true'); };
    // the top of the collision shape, ignoring ladders, vines and open trapdoors
    const topOf = (s: number) => {
      const n = b.name(s);
      if (this.climbable.has(n) || (info.isA(n, 'TrapDoorBlock') && b.get(s, 'open') === 'true')) return -Infinity;
      const a = info.shapes[info.collision[s]]; let t = -Infinity; if (a) for (let i = 0; i < a.length; i += 6) t = Math.max(t, a[i + 4]);
      return t;
    };
    const here = w.getState(x, y, z);
    if (careful && dangerous(here)) return null;
    let floor = topOf(here);
    if (floor === -Infinity) { const below = topOf(w.getState(x, y - 1, z)); floor = below >= 1 ? below - 1 : -Infinity; }
    if (!Number.isFinite(floor) || floor >= 1) return null;
    if (careful && floor <= 0 && dangerous(w.getState(x, y - 1, z))) return null;
    const px = x + 0.5, py = y + floor, pz = z + 0.5;
    if (!noCollision(w, b, info, [px - 0.3, py, pz - 0.3, px + 0.3, py + 1.8, pz + 0.3])) return null;
    const bad = (s: number) => { const n = b.name(s); return n === 'end_portal' || n === 'end_gateway'; };
    if (bad(here) || bad(w.getState(x, y + 1, z))) return null;
    return [px, py, pz];
  }

  // ---------------- respawning
  /** ServerPlayer.findRespawnAndUseSpawnBlock: true when the player was put (or will be put) next to the bed */
  respawnAtBed(): boolean {
    const r = this.respawn; if (!r) return false;
    const g = this.game, p = g.player;
    if (!g.world.isLoaded(r.x, r.z)) {
      // the chunk of the bed has to arrive first: wait above it, the player does not move in chunks that are not there
      p.setPos(r.x + 0.5, r.y + 0.6, r.z + 0.5); p.vx = p.vy = p.vz = 0; this.pending = true; return true;
    }
    return this.resolveRespawn();
  }
  private resolveRespawn(): boolean {
    const r = this.respawn, g = this.game; if (!r) { this.pending = false; return false; }
    if (!g.world.isLoaded(r.x, r.z)) return true;
    this.pending = false;
    const s = g.world.getState(r.x, r.y, r.z), name = g.blocks.name(s);
    // ServerPlayer.findRespawnAndUseSpawnBlock: a charged anchor where anchors work gives up a charge to the player
    if (name === 'respawn_anchor' && (r.forced || +(g.blocks.get(s, 'charges') ?? 0) > 0) && g.dimAttr('gameplay/respawn_anchor_works')) {
      const pos = this.anchorStandUp(r.x, r.y, r.z);
      if (pos) {
        if (!r.forced) { g.sim.setBlock(r.x, r.y, r.z, g.blocks.with(s, 'charges', String(+(g.blocks.get(s, 'charges') ?? 1) - 1)), 3); g.sounds.play('block.respawn_anchor.deplete', 1, 1, [r.x, r.y, r.z]); }
        this.place(pos, [r.x, r.y, r.z]); return true;
      }
    }
    const pos = this.isBed(s) ? this.standUp(r.x, r.y, r.z, g.blocks.get(s, 'facing') ?? 'north', r.yaw) : null;
    if (pos) { this.place(pos, [r.x, r.y, r.z]); return true; }
    // a forced position needs no bed: the block and the one above it must leave room to stand
    if (r.forced && !this.isBed(s)) {
      const free = (st: number) => g.info.collision[st] === 0;
      if (free(s) && free(g.world.getState(r.x, r.y + 1, r.z))) { g.player.setPos(r.x + 0.5, r.y + 0.1, r.z + 0.5); g.player.yaw = r.yaw; g.player.pitch = 0; return true; }
    }
    // the bed or the anchor is gone, empty or boxed in: back to the world spawn (in the overworld)
    this.respawn = null;
    g.chat(g.uiAssets.tr('block.minecraft.spawn.not_valid'));
    if (g.dim !== 'minecraft:overworld') {
      const sp = g.worldSpawn ?? [0, 100, 0], p = g.player;
      void g.changeDimension({ dim: 'minecraft:overworld', x: sp[0] + 0.5, y: sp[1], z: sp[2] + 0.5, yaw: p.yaw, pitch: 0, vx: 0, vy: 0, vz: 0, respawn: true });
      return true;
    }
    g.survival.toWorldSpawn();
    return false;
  }
}
