// The smaller commands: /ride, /rotate, /damage, /version, /random, /playsound, /stopsound, /particle, /swing and /kick,
// as RideCommand, RotateCommand, DamageCommand, VersionCommand, RandomCommand, PlaySoundCommand, StopSoundCommand,
// ParticleCommand, SwingCommand and KickCommand run them.
import { command, Tracker, javaFloat, javaDouble, type Cmd } from '../engine';
import { getEntity, getEntities, getPlayers, posOf, rotOf, type Coords, type Rot, type Selector } from '../selector';
import type { Ent } from '../ents';
import type { Mob } from '../../mobs/entity';
import type { BoatPeer } from '../../boats';
import type { CartPeer } from '../../carts';
import { Horse } from '../../mobs/equine';
import { Xoroshiro } from '../../../gen/random';
import { md5 } from '../../../gen/num';
import { wrapDegrees } from '../source';
import { NORMAL, FORCE } from '../../../engine/dynamic';
import { isDisplayType, type Display } from '../../displays';

const short = (id: string) => id.replace(/^minecraft:/, '');
const mobOf = (e: Ent) => ('def' in e.ref ? (e.ref as Mob) : null);

// ---------------- /ride
/** Entity.getVehicle, as an entity of commands */
function vehicleOf(c: Cmd, e: Ent): Ent | null { return c.g.cmdEntities.of(e.isPlayer ? c.g.player.vehicle : (e.ref as { vehicle?: unknown }).vehicle); }
/** the passengers of an entity, all the way up */
function riders(c: Cmd, e: Ent): Ent[] {
  const r = e.ref as { riders?: unknown[]; rider?: unknown }, list: unknown[] = Array.isArray(r.riders) ? [...r.riders] : r.rider ? [r.rider] : [];
  if (c.g.player.vehicle === e.ref && !list.includes(c.g.player)) list.push(c.g.player);
  for (const d of c.g.displays.list) if (!d.removed && d.vehicle === e.ref) list.push(d);
  const out: Ent[] = [];
  for (const o of list) { const v = c.g.cmdEntities.of(o); if (v) { out.push(v); out.push(...riders(c, v)); } }
  return out;
}
/** Entity.startRiding with force: a boat, a minecart, or a mob (the player only on a mount it can steer) */
function startRiding(c: Cmd, target: Ent, vehicle: Ent): boolean {
  const g = c.g, v = vehicle.ref, peer = target.isPlayer ? g.player : target.ref;
  // a display, interaction or marker goes along on anything but a marker (Marker.canAddPassenger)
  if (isDisplayType(target.type)) { if (vehicle.type === 'marker') return false; (target.ref as Display).vehicle = vehicle.ref; return true; }
  if (!target.isPlayer && !mobOf(target)) return false;
  if (g.boats.boats.list.includes(v as never)) return g.boats.boats.startRiding(v as never, peer as unknown as BoatPeer, true);
  if (g.carts.carts.list.includes(v as never)) {
    const ok = g.carts.carts.mount(v as never, peer as unknown as CartPeer); if (ok && target.isPlayer) g.player.rideStart();
    return ok;
  }
  const vm = mobOf(vehicle); if (!vm) return false;
  if (target.isPlayer) {
    if (vm instanceof Horse) return g.mounts.mount(vm);
    return 'ridden' in vm && typeof (g.mounts as { ride?: unknown }).ride === 'function' && ['pig', 'strider', 'happy_ghast', 'nautilus', 'zombie_nautilus'].includes(vm.def.type) ? g.mounts.ride(vm as never) : false;
  }
  g.mobs.ride(mobOf(target)!, vm); return true;
}
/** Entity.stopRiding */
function stopRiding(c: Cmd, target: Ent) {
  const g = c.g;
  if (isDisplayType(target.type)) { (target.ref as Display).vehicle = null; return; }
  if (target.isPlayer) {
    const v = g.player.vehicle;
    if (g.boats.boats.list.includes(v as never)) g.boats.boats.stopRiding(v as never, g.player as unknown as BoatPeer);
    else if (g.carts.carts.list.includes(v as never)) g.carts.carts.eject(v as never);
    else g.mounts.dismount();
    return;
  }
  const m = mobOf(target)!, v = m.vehicle;
  if (g.boats.boats.list.includes(v as never)) g.boats.boats.stopRiding(v as never, m as unknown as BoatPeer);
  else if (g.carts.carts.list.includes(v as never)) g.carts.carts.eject(v as never);
  else g.mobs.dismount(m);
}
command('ride target mount vehicle', (c) => {
  const target = getEntity(c.get<Selector>('target'), c.src), vehicle = getEntity(c.get<Selector>('vehicle'), c.src), cur = vehicleOf(c, target);
  if (cur) throw c.fail('commands.ride.already_riding', target.display(), cur.display());
  if (vehicle.isPlayer) throw c.fail('commands.ride.mount.failure.cant_ride_players');
  if (target === vehicle || riders(c, target).includes(vehicle)) throw c.fail('commands.ride.mount.failure.loop');
  if (!startRiding(c, target, vehicle)) throw c.fail('commands.ride.mount.failure.generic', target.display(), vehicle.display());
  c.ok('commands.ride.mount.success', true, target.display(), vehicle.display());
  return 1;
});
command('ride target dismount', (c) => {
  const target = getEntity(c.get<Selector>('target'), c.src), v = vehicleOf(c, target);
  if (!v) throw c.fail('commands.ride.not_riding', target.display());
  stopRiding(c, target);
  c.ok('commands.ride.dismount.success', true, target.display(), v.display());
  return 1;
});

// ---------------- /rotate: to a rotation (relative to its own with ~), or to face a point or an entity
// (Mob.forceSetRotation, 26.4: a mob turned so keeps its look control off for the tick)
function rotateTo(e: Ent, yaw: number, pitch: number) { e.teleport(e.x, e.y, e.z, wrapDegrees(yaw), Math.max(-90, Math.min(90, pitch))); mobOf(e)?.disableLookControlThisTick?.(); }
command('rotate target rotation', (c) => {
  // (Coordinates.getRotation: a relative part goes on from the source's turn, whatever the entity's was)
  const e = getEntity(c.get<Selector>('target'), c.src), [ry, rx] = rotOf(c.get<Rot>('rotation'), c.src);
  rotateTo(e, ry, rx);
  c.ok('commands.rotate.success', true, e.display()); return 1;
});
/** LookAt.perform: turned so its eyes (or feet) face the point */
function face(e: Ent, p: [number, number, number], eyes = true) {
  const fy = eyes ? e.y + e.eyeHeight : e.y, dx = p[0] - e.x, dy = p[1] - fy, dz = p[2] - e.z, h = Math.sqrt(dx * dx + dz * dz), D = 180 / Math.PI;
  rotateTo(e, Math.fround(Math.atan2(dz, dx) * D) - 90, Math.fround(-(Math.atan2(dy, h) * D)));
}
command('rotate target facing facingLocation', (c) => { const e = getEntity(c.get<Selector>('target'), c.src); face(e, posOf(c.get<Coords>('facingLocation'), c.src)); c.ok('commands.rotate.success', true, e.display()); return 1; });
for (const [path, anchor] of [['rotate target facing entity facingEntity', 'feet'], ['rotate target facing entity facingEntity facingAnchor', '']] as const) command(path, (c) => {
  const e = getEntity(c.get<Selector>('target'), c.src), to = getEntity(c.get<Selector>('facingEntity'), c.src), a = anchor || c.get<string>('facingAnchor');
  face(e, [to.x, a === 'eyes' ? to.y + to.eyeHeight : to.y, to.z]); c.ok('commands.rotate.success', true, e.display()); return 1;
});

// ---------------- /damage: a damage type (generic unless given), from a place or by an entity
function damage(c: Cmd, type: string, by: Ent | null, at: [number, number, number] | null) {
  const g = c.g, e = getEntity(c.get<Selector>('target'), c.src), amount = Math.fround(c.get<number>('amount'));
  const src = by ? { by: by.isPlayer ? g.mobs.player : (by.ref as Mob), x: by.x, y: by.y, z: by.z } : at ? { by: null, x: at[0], y: at[1], z: at[2] } : null;
  let hurt = false;
  if (e.isPlayer) hurt = g.survival.hurt(type, amount, src as never) !== false;
  else { const m = mobOf(e); if (m) hurt = m.hurt(type, amount, (src?.by ?? undefined) as never) !== false; }
  if (!hurt) throw c.fail('commands.damage.invulnerable');
  c.ok('commands.damage.success', true, javaFloat(amount), e.display()); return 1;
}
const dtype = (c: Cmd) => short(c.get<string>('damageType'));
command('damage target amount', (c) => damage(c, 'generic', null, null));
command('damage target amount damageType', (c) => damage(c, dtype(c), null, null));
command('damage target amount damageType at location', (c) => damage(c, dtype(c), null, posOf(c.get<Coords>('location'), c.src)));
command('damage target amount damageType by entity', (c) => damage(c, dtype(c), getEntity(c.get<Selector>('entity'), c.src), null));
command('damage target amount damageType by entity from cause', (c) => damage(c, dtype(c), getEntity(c.get<Selector>('cause'), c.src), null));

// ---------------- /version
/** Date.toString in Java's form (the zone as its short name) */
function javaDate(d: Date): string {
  const day = d.toLocaleString('en-US', { weekday: 'short' }), mon = d.toLocaleString('en-US', { month: 'short' }), p = (n: number) => String(n).padStart(2, '0');
  const zone = d.toLocaleTimeString('en-US', { timeZoneName: 'short' }).split(' ').pop() ?? 'UTC';
  return `${day} ${mon} ${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${zone} ${d.getFullYear()}`;
}
command('version', (c) => {
  const s = (k: string, ...a: (string | number)[]) => c.src.sendSystem(c.tr(k, ...a));
  s('commands.version.header'); s('commands.version.id', '26.4'); s('commands.version.name', '26.4'); s('commands.version.data', 5136); s('commands.version.series', 'main');
  s('commands.version.protocol', 778, '0x' + (778).toString(16)); s('commands.version.build_time', javaDate(new Date('2026-12-08T09:53:28+00:00')));
  s('commands.version.pack.resource', '104.0'); s('commands.version.pack.data', '129.0'); s('commands.version.stable.yes');
  return 1;
});

// ---------------- /random: a value (or a roll for everyone to see) from the level's randomness or a named sequence
const M64 = (1n << 64n) - 1n;
const stafford = (z: bigint) => { z &= M64; z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & M64; z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & M64; return z ^ (z >> 31n); };
const u64 = (v: bigint) => BigInt.asUintN(64, v);
/** RandomSequence.createSequence: the seed made 128 bits, the sequence's id hashed into it, mixed */
function sequenceRandom(seed: bigint, id: string | null): Xoroshiro {
  let lo = u64(seed ^ 0x6A09E667F3BCC909n), hi = u64(lo + 0x9E3779B97F4A7C15n);
  if (id !== null) { const h = new DataView(md5(id).buffer); lo ^= h.getBigUint64(0, false); hi ^= h.getBigUint64(8, false); }
  const a = stafford(lo), b = stafford(hi), w = (v: bigint, s: bigint) => Number(BigInt.asIntN(32, v >> s));
  return new Xoroshiro(w(a, 32n), w(a, 0n), w(b, 32n), w(b, 0n));
}
/** RandomSequences: the world's named sequences, and how new ones are seeded */
interface Sequences { salt: number; worldSeed: boolean; sequenceId: boolean; list: Map<string, Xoroshiro> }
function sequences(c: Cmd): Sequences { const g = c.g as unknown as { randomSequences?: Sequences }; return (g.randomSequences ??= { salt: 0, worldSeed: true, sequenceId: true, list: new Map() }); }
function sequence(c: Cmd, id: string, d = sequences(c)): Xoroshiro {
  let r = d.list.get(id);
  if (!r) { r = sequenceRandom((d.worldSeed ? BigInt(c.g.save_?.seed ?? 0) : 0n) ^ BigInt(d.salt), d.sequenceId ? id : null); d.list.set(id, r); }
  return r;
}
function random(c: Cmd, announce: boolean, seq: string | null) {
  const range = c.get<{ min?: number; max?: number }>('range'), min = range.min ?? -2147483648, max = range.max ?? 2147483647, span = max - min;
  if (span === 0) throw c.fail('commands.random.error.range_too_small');
  if (span >= 2147483647) throw c.fail('commands.random.error.range_too_large');
  // Mth.randomBetweenInclusive
  const value = seq ? sequence(c, seq).nextIntB(max - min + 1) + min : Math.floor(Math.random() * (max - min + 1)) + min;
  if (announce) c.g.chat(c.tr('commands.random.roll', c.src.display, value, min, max));
  else c.ok('commands.random.sample.success', false, value);
  return value;
}
for (const [word, announce] of [['value', false], ['roll', true]] as const) {
  command(`random ${word} range`, (c) => random(c, announce, null));
  command(`random ${word} range sequence`, (c) => random(c, announce, c.get<string>('sequence')));
}
const resetOne = (c: Cmd, salt: number | null, ws: boolean, sid: boolean) => {
  const id = c.get<string>('sequence'), d = sequences(c), seed = BigInt(c.g.save_?.seed ?? 0);
  d.list.set(id, salt === null ? sequenceRandom((d.worldSeed ? seed : 0n) ^ BigInt(d.salt), d.sequenceId ? id : null) : sequenceRandom((ws ? seed : 0n) ^ BigInt(salt), sid ? id : null));
  c.ok('commands.random.reset.success', false, id); return 1;
};
command('random reset sequence', (c) => resetOne(c, null, true, true));
command('random reset sequence seed', (c) => resetOne(c, c.get<number>('seed'), true, true));
command('random reset sequence seed includeWorldSeed', (c) => resetOne(c, c.get<number>('seed'), c.get<boolean>('includeWorldSeed'), true));
command('random reset sequence seed includeWorldSeed includeSequenceId', (c) => resetOne(c, c.get<number>('seed'), c.get<boolean>('includeWorldSeed'), c.get<boolean>('includeSequenceId')));
const resetAll = (c: Cmd, salt: number | null, ws = true, sid = true) => {
  const d = sequences(c); if (salt !== null) { d.salt = salt; d.worldSeed = ws; d.sequenceId = sid; }
  const n = d.list.size; d.list.clear();
  c.ok('commands.random.reset.all.success', false, n); return n;
};
command('random reset *', (c) => resetAll(c, null));
command('random reset * seed', (c) => resetAll(c, c.get<number>('seed')));
command('random reset * seed includeWorldSeed', (c) => resetAll(c, c.get<number>('seed'), c.get<boolean>('includeWorldSeed')));
command('random reset * seed includeWorldSeed includeSequenceId', (c) => resetAll(c, c.get<number>('seed'), c.get<boolean>('includeWorldSeed'), c.get<boolean>('includeSequenceId')));

// ---------------- /playsound and /stopsound
const SOURCES = ['master', 'music', 'record', 'weather', 'block', 'hostile', 'neutral', 'player', 'ambient', 'voice', 'ui'];
function playSound(c: Cmd, category: string, targets: Ent[] | null, pos: [number, number, number] | null, volume: number, pitch: number, minVolume: number) {
  const g = c.g, sound = c.get<string>('sound'), players = targets ?? [c.src.entity?.isPlayer ? c.src.entity : (() => { throw c.fail('permissions.requires.player'); })()];
  const at = pos ?? c.src.pos, range = volume > 1 ? 16 * volume : 16, t = new Tracker<Ent>();
  for (const p of players) {
    const dx = at[0] - p.x, dy = at[1] - p.y, dz = at[2] - p.z, d2 = dx * dx + dy * dy + dz * dz;
    let where: [number, number, number] = at, vol = volume;
    if (d2 > range * range) {
      // (out of range: heard faintly, two blocks away the way it came from, when a minimum volume is given)
      if (minVolume <= 0) continue;
      const d = Math.sqrt(d2); where = [p.x + (dx / d) * 2, p.y + (dy / d) * 2, p.z + (dz / d) * 2]; vol = minVolume;
    }
    g.sounds.play(short(sound), vol, pitch, where, category);
    t.track(p);
  }
  return t.send(c, true, (p) => c.tr('commands.playsound.success.single', sound, p.display()), (n) => c.tr('commands.playsound.success.multiple', sound, n), () => c.fail('commands.playsound.failed'));
}
command('playsound sound', (c) => playSound(c, 'master', null, null, 1, 1, 0));
for (const cat of SOURCES) {
  const p = `playsound sound ${cat}`;
  command(p, (c) => playSound(c, cat, null, null, 1, 1, 0));
  command(p + ' targets', (c) => playSound(c, cat, getPlayers(c.get<Selector>('targets'), c.src), null, 1, 1, 0));
  command(p + ' targets pos', (c) => playSound(c, cat, getPlayers(c.get<Selector>('targets'), c.src), posOf(c.get<Coords>('pos'), c.src), 1, 1, 0));
  command(p + ' targets pos volume', (c) => playSound(c, cat, getPlayers(c.get<Selector>('targets'), c.src), posOf(c.get<Coords>('pos'), c.src), c.get<number>('volume'), 1, 0));
  command(p + ' targets pos volume pitch', (c) => playSound(c, cat, getPlayers(c.get<Selector>('targets'), c.src), posOf(c.get<Coords>('pos'), c.src), c.get<number>('volume'), c.get<number>('pitch'), 0));
  command(p + ' targets pos volume pitch minVolume', (c) => playSound(c, cat, getPlayers(c.get<Selector>('targets'), c.src), posOf(c.get<Coords>('pos'), c.src), c.get<number>('volume'), c.get<number>('pitch'), c.get<number>('minVolume')));
}
function stopSound(c: Cmd, category: string | null, sound: string | null) {
  const targets = getPlayers(c.get<Selector>('targets'), c.src);
  c.g.sounds.stop?.(sound ? short(sound) : null, category);
  if (category !== null) { if (sound !== null) c.ok('commands.stopsound.success.source.sound', true, sound, category); else c.ok('commands.stopsound.success.source.any', true, category); }
  else if (sound !== null) c.ok('commands.stopsound.success.sourceless.sound', true, sound);
  else c.ok('commands.stopsound.success.sourceless.any', true);
  return targets.length;
}
command('stopsound targets', (c) => stopSound(c, null, null));
command('stopsound targets * sound', (c) => stopSound(c, null, c.get<string>('sound')));
for (const cat of SOURCES) { command(`stopsound targets ${cat}`, (c) => stopSound(c, cat, null)); command(`stopsound targets ${cat} sound`, (c) => stopSound(c, cat, c.get<string>('sound'))); }

// ---------------- /particle: one (or count of them spread about the place), seen by the viewers (and from afar when forced)
function particle(c: Cmd, pos: [number, number, number], delta: [number, number, number], speed: number, count: number, force: boolean, viewers: Ent[] | null) {
  const g = c.g, arg = c.get<{ id: string; opts: Record<string, unknown> | null }>('name'), kind = short(arg.id), list = viewers ?? (g.player ? [g.cmdEntities.player()] : []);
  // (the colour of a dust particle: three parts from 0 to 1, or one number)
  const col = arg.opts?.color, rgb = Array.isArray(col) ? (col as number[]).map(Number) : typeof col === 'number' ? [((col >> 16) & 255) / 255, ((col >> 8) & 255) / 255, (col & 255) / 255] : undefined;
  // ServerLevel.sendParticles: to each viewer within 32 blocks (512 when forced)
  const max = force ? 512 : 32, seen = list.filter((p) => (p.x - pos[0]) ** 2 + (p.y - pos[1]) ** 2 + (p.z - pos[2]) ** 2 <= max * max);
  if (!seen.length) throw c.fail('commands.particle.failed');
  const R = () => { let u = 0, v = 0; while (u === 0) u = Math.random(); while (v === 0) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  // ClientPacketListener.handleParticleEvent: none spread when the count is 0 (the delta is then its motion)
  // (sent with the limiter overridden when forced: ServerLevel.sendParticles)
  const mode = force ? FORCE : NORMAL;
  // (the options that come to the particle as its power: a whirlpool's radius, a bubble's pop chance, the dragon's breath)
  const o = arg.opts ?? {}, power = kind === 'current_down' ? Number(o.radius) : kind === 'bubble_column_up' ? Number(o.pop_chance ?? 0) : kind === 'dragon_breath' ? Number(o.power ?? 1) : 1;
  if (count === 0) g.effects.spawn(kind, pos[0], pos[1], pos[2], speed * delta[0], speed * delta[1], speed * delta[2], rgb, power, mode);
  else for (let i = 0; i < count; i++) g.effects.spawn(kind, pos[0] + R() * delta[0], pos[1] + R() * delta[1], pos[2] + R() * delta[2], R() * speed, R() * speed, R() * speed, rgb, power, mode);
  c.ok('commands.particle.success', true, arg.id); return seen.length;
}
command('particle name', (c) => particle(c, c.src.pos, [0, 0, 0], 0, 0, false, null));
command('particle name pos', (c) => particle(c, posOf(c.get<Coords>('pos'), c.src), [0, 0, 0], 0, 0, false, null));
const delta = (c: Cmd): [number, number, number] => posOf(c.get<Coords>('delta'), c.src) as [number, number, number];
command('particle name pos delta speed count', (c) => particle(c, posOf(c.get<Coords>('pos'), c.src), delta(c), c.get<number>('speed'), c.get<number>('count'), false, null));
for (const mode of ['force', 'normal'] as const) {
  command(`particle name pos delta speed count ${mode}`, (c) => particle(c, posOf(c.get<Coords>('pos'), c.src), delta(c), c.get<number>('speed'), c.get<number>('count'), mode === 'force', null));
  command(`particle name pos delta speed count ${mode} viewers`, (c) => particle(c, posOf(c.get<Coords>('pos'), c.src), delta(c), c.get<number>('speed'), c.get<number>('count'), mode === 'force', getPlayers(c.get<Selector>('viewers'), c.src)));
}

// ---------------- /swing: the arm of each living target swings
function swing(c: Cmd, targets: Ent[], hand: number, type = 'whack', duration = 6) {
  const g = c.g, t = new Tracker<Ent>();
  for (const e of targets) {
    if (e.isPlayer) { g.hand.swing(duration, hand, type); t.track(e); continue; }
    const m = mobOf(e); if (!m) continue;
    // (LivingEntity.swing: the arm starts over)
    m.swingTime = 0; void hand; t.track(e);
  }
  return t.send(c, true, (e) => c.tr('commands.swing.success.single', e.display()), (n) => c.tr('commands.swing.success.multiple', n), () => c.fail('commands.swing.failed.notliving'));
}
command('swing', (c) => { const e = c.src.entity; if (!e) throw c.fail('permissions.requires.entity'); return swing(c, [e], 0); });
command('swing targets', (c) => swing(c, getEntities(c.get<Selector>('targets'), c.src), 0));
command('swing targets mainhand', (c) => swing(c, getEntities(c.get<Selector>('targets'), c.src), 0));
command('swing targets offhand', (c) => swing(c, getEntities(c.get<Selector>('targets'), c.src), 1));
// (SwingAnimation: a kind of swing, six ticks long unless given)
for (const [name, hand] of [['mainhand', 0], ['offhand', 1]] as const) {
  command(`swing targets ${name} animation`, (c) => swing(c, getEntities(c.get<Selector>('targets'), c.src), hand, c.get<string>('animation')));
  command(`swing targets ${name} animation duration`, (c) => swing(c, getEntities(c.get<Selector>('targets'), c.src), hand, c.get<string>('animation'), c.get<number>('duration')));
}

// ---------------- /kick: not in a world nobody else can join
for (const p of ['kick targets', 'kick targets reason']) command(p, (c) => { getPlayers(c.get<Selector>('targets'), c.src); throw c.fail('commands.kick.singleplayer.failed'); });
void javaDouble;
