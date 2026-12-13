// What the server makes heard and seen in the world (ClientPacketListener): sounds at a place or on an entity, particles,
// explosions, the cracks others dig, cooldowns, boss bars, the world border, and the player's death.
import type { RemoteSession } from './session';
import type { Reader } from './buf';
import { readParticle, type Particle } from './entitydata';
import { NORMAL, ALWAYS_SHOW, FORCE } from '../engine/dynamic';
import { DeathScreen } from '../ui/screens';

/** SoundSource by its id, as the port names the categories */
const SOURCES = ['master', 'music', 'record', 'weather', 'block', 'hostile', 'neutral', 'player', 'ambient', 'voice', 'ui'];
const BAR_COLORS = ['pink', 'blue', 'red', 'green', 'yellow', 'purple', 'white'];
const BAR_OVERLAYS = ['progress', 'notched_6', 'notched_10', 'notched_12', 'notched_20'];
const gauss = () => { let u = 0; while (u === 0) u = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random()); };

export interface RemoteBar { id: string; name: string; color: string; progress: number; darken: boolean; overlay?: string; music: boolean; fog: boolean }

export class RemoteWorld {
  /** the boss bars the server shows (ClientboundBossEventPacket), in the order they came */
  readonly bars = new Map<string, RemoteBar>();
  constructor(readonly s: RemoteSession) {}
  private get g() { return this.s.g; }

  /** SoundEvent.STREAM_CODEC: a registry id, or a sound given whole (its name and maybe a fixed range) */
  private sound(r: Reader): string {
    const id = r.varInt();
    if (id !== 0) return this.s.ids.name('sound_event', id - 1);
    const name = r.id(); r.opt(() => r.f32());
    return name.replace(/^minecraft:/, '');
  }
  /** ClientboundSoundPacket: at a place (in eighths of a block) */
  soundAt(r: Reader) {
    const ev = this.sound(r), src = SOURCES[r.varInt()] ?? 'master', x = r.i32() / 8, y = r.i32() / 8, z = r.i32() / 8, vol = r.f32(), pitch = r.f32(); r.i64();
    this.g.sounds.play(ev, vol, pitch, [x, y, z], src);
  }
  /** ClientboundSoundEntityPacket: where an entity is (the player's own when it is the player) */
  soundOn(r: Reader) {
    const ev = this.sound(r), src = SOURCES[r.varInt()] ?? 'master', id = r.varInt(), vol = r.f32(), pitch = r.f32(); r.i64();
    const p = this.g.player, e = id === this.s.playerId ? null : this.s.ents.get(id);
    if (id !== this.s.playerId && !e) return;
    this.g.sounds.play(ev, vol, pitch, e ? [e.x, e.y, e.z] : [p.x, p.y, p.z], src);
  }
  /** ClientboundStopSoundPacket: a category, a sound, both or everything */
  stopSound(r: Reader) {
    const flags = r.u8(), src = flags & 1 ? SOURCES[r.varInt()] ?? null : null, name = flags & 2 ? r.id().replace(/^minecraft:/, '') : null;
    this.g.sounds.stop(name, src);
  }
  /** a particle of the server's, with its options (ClientLevel.addParticle) */
  particle(p: Particle, x: number, y: number, z: number, xa: number, ya: number, za: number, mode = NORMAL) {
    const fx = this.g.effects, rgb = (c: number) => [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];
    switch (p.type) {
      case 'block': case 'block_marker': case 'falling_dust': case 'dust_pillar': {
        if (!p.state) return;
        if (p.type === 'block_marker') fx.marker(p.state, x, y, z);
        else fx.blockDust(p.state, x, y, z, xa, ya, za, Math.floor(x), Math.floor(y), Math.floor(z), mode, p.type);
        return;
      }
      case 'block_crumble': if (p.state) fx.crumble(x, y, z, p.state, mode); return;
      case 'item': { const it = p.item as { id: string } | undefined; if (it) fx.item(it.id, x, y, z, xa, ya, za, 1, mode); return; }
      case 'dust': fx.spawn('dust', x, y, z, xa, ya, za, rgb(p.color ?? 0xff0000), p.scale ?? 1, mode); return;
      case 'dust_color_transition': fx.spawn('dust', x, y, z, xa, ya, za, rgb(p.color ?? 0xff0000), p.scale ?? 1, mode); return;
      case 'entity_effect': case 'tinted_leaves': case 'flash': fx.spawn(p.type, x, y, z, xa, ya, za, rgb(p.color ?? 0xffffff), 1, mode); return;
      case 'effect': case 'instant_effect': fx.spawn(p.type, x, y, z, xa, ya, za, rgb(p.color ?? 0xffffff), p.power ?? 1, mode); return;
      case 'trail': if (p.target) fx.trail(x, y, z, p.target[0], p.target[1], p.target[2], p.color ?? 0xffffff, p.duration ?? 20, mode); return;
      case 'geyser': case 'geyser_plume': fx.spawn(p.type, x, y, z, xa, ya, za, undefined, p.water ?? 1, mode); return;
      case 'geyser_base': case 'geyser_poof': fx.spawn(p.type, x, y, z, xa, ya, za, undefined, p.water ?? 1, mode); return;
      case 'dragon_breath': fx.spawn(p.type, x, y, z, xa, ya, za, undefined, p.power ?? 1, mode); return;
      case 'current_down': fx.spawn(p.type, x, y, z, xa, ya, za, undefined, p.power ?? 0.5, mode); return;
      case 'bubble_column_up': fx.spawn(p.type, x, y, z, xa, ya, za, undefined, p.power ?? 0, mode); return;
      case 'vibration': return;
      default: fx.spawn(p.type, x, y, z, xa, ya, za, undefined, 1, mode);
    }
  }
  /** ClientboundLevelParticlesPacket: one with its speed, or a number spread about (around in a gaussian, or alternatively in a box) */
  levelParticles(r: Reader) {
    // (ClientPacketListener.handleParticleEvent: the limiter overridden, or always shown)
    const p = readParticle(r, this.s.ctx), force = r.bool(), always = r.bool(), mode = force ? FORCE : always ? ALWAYS_SHOW : NORMAL;
    const x = r.f64(), y = r.f64(), z = r.f64(), dx = r.f32(), dy = r.f32(), dz = r.f32(), sx = r.f32(), sy = r.f32(), sz = r.f32(), count = r.varInt(), kind = r.varInt();
    if (count === 0) { this.particle(p, x, y, z, sx * dx, sy * dy, sz * dz, mode); return; }
    for (let i = 0; i < Math.min(count, 2000); i++) {
      if (kind !== 0) {
        const k = kind === 2;
        this.particle(p, x + Math.random() * dx, y + Math.random() * dy, z + Math.random() * dz, sx * (k ? Math.random() : 1), sy * (k ? Math.random() : 1), sz * (k ? Math.random() : 1), mode);
      } else this.particle(p, x + gauss() * dx, y + gauss() * dy, z + gauss() * dz, gauss() * sx, gauss() * sy, gauss() * sz, mode);
    }
  }
  /** ClientboundExplodePacket: the sound and the big puff, the bits of blocks about, and the push it gives the player */
  explode(r: Reader) {
    // (26.4: the particle and the sound may be left out, and the player's push comes as add_entity_motion)
    const x = r.f64(), y = r.f64(), z = r.f64(), radius = r.f32(), blocks = r.i32();
    const big = r.opt(() => readParticle(r, this.s.ctx)), snd = r.opt(() => this.sound(r));
    const bits = r.list(() => { const p = readParticle(r, this.s.ctx), scaling = r.f32(), speed = r.f32(); return { p, scaling, speed, weight: r.varInt() }; });
    if (snd) this.g.sounds.play(snd, 4, (1 + (Math.random() - Math.random()) * 0.2) * 0.7, [x, y, z], 'block');
    if (big) this.particle(big, x, y, z, 1, 0, 0);
    // ClientLevel.trackExplosionEffects: a few of the weighted particles around, more for a bigger blast
    const total = bits.reduce((a, b) => a + b.weight, 0);
    if (total > 0) for (let i = 0; i < Math.min(blocks, 100); i++) {
      let w = Math.random() * total, b = bits[0]; for (const c of bits) { w -= c.weight; if (w < 0) { b = c; break; } }
      const ox = (Math.random() * 2 - 1) * radius, oy = (Math.random() * 2 - 1) * radius, oz = (Math.random() * 2 - 1) * radius, d = Math.hypot(ox, oy, oz) || 1;
      const sp = b.speed * (0.5 / (d / radius + 0.1)) * (Math.random() * Math.random() + 0.3);
      this.particle(b.p, x + ox * b.scaling, y + oy * b.scaling, z + oz * b.scaling, (ox / d) * sp, (oy / d) * sp, (oz / d) * sp);
    }
  }
  /** ClientboundBlockDestructionPacket: the cracks another digger makes (10 or more, or less than nothing: gone) */
  destruction(r: Reader) {
    const id = r.varInt(), [x, y, z] = r.pos(), progress = r.u8();
    if (progress >= 0 && progress < 10) this.g.mobCracks.set(-1 - id, [x, y, z, progress]); else this.g.mobCracks.delete(-1 - id);
  }
  /** ClientboundCooldownPacket: an item group's cooldown */
  cooldown(r: Reader) { const group = r.id().replace(/^minecraft:/, ''), ticks = r.varInt(); this.g.survival.addCooldown(group, ticks); }
  /** ClientboundBossEventPacket: add, remove, or change the progress, name, style or flags of a bar */
  bossEvent(r: Reader) {
    const id = r.uuid(), op = r.varInt(), bars = this.bars;
    const flags = (b: RemoteBar, f: number) => { b.darken = (f & 1) !== 0; b.music = (f & 2) !== 0; b.fog = (f & 4) !== 0; };
    const style = (b: RemoteBar) => { b.color = BAR_COLORS[r.varInt()] ?? 'pink'; const o = BAR_OVERLAYS[r.varInt()] ?? 'progress'; b.overlay = o === 'progress' ? undefined : o; };
    switch (op) {
      case 0: { const b: RemoteBar = { id, name: this.s.text(this.s.component(r)), progress: r.f32(), color: 'pink', darken: false, music: false, fog: false }; style(b); flags(b, r.u8()); bars.set(id, b); break; }
      case 1: bars.delete(id); break;
      case 2: { const v = r.f32(), b = bars.get(id); if (b) b.progress = v; break; }
      case 3: { const n = this.s.text(this.s.component(r)), b = bars.get(id); if (b) b.name = n; break; }
      case 4: { const b = bars.get(id) ?? ({ id, name: '', progress: 0, color: 'pink', darken: false, music: false, fog: false } as RemoteBar); style(b); break; }
      case 5: { const f = r.u8(), b = bars.get(id); if (b) flags(b, f); break; }
    }
  }
  // ---- the world border
  initBorder(r: Reader) {
    const b = this.g.border, cx = r.f64(), cz = r.f64(), from = r.f64(), to = r.f64(), time = Number(r.varLong()), abs = r.varInt(), blocks = r.varInt(), wt = r.varInt();
    b.setCenter(cx, cz);
    if (time > 0) b.lerpSizeBetween(from, to, time, this.g.gameTime); else b.setSize(to);
    b.setAbsoluteMaxSize(abs); b.setWarningBlocks(blocks); b.setWarningTime(wt);
  }
  borderCenter(r: Reader) { this.g.border.setCenter(r.f64(), r.f64()); }
  borderLerp(r: Reader) { const from = r.f64(), to = r.f64(), t = Number(r.varLong()); this.g.border.lerpSizeBetween(from, to, t, this.g.gameTime); }
  borderSize(r: Reader) { this.g.border.setSize(r.f64()); }
  borderWarningDelay(r: Reader) { this.g.border.setWarningTime(r.varInt()); }
  borderWarningDistance(r: Reader) { this.g.border.setWarningBlocks(r.varInt()); }
  /** ClientboundPlayerCombatKillPacket: the death screen with what killed the player (or back at once, with immediate respawn) */
  combatKill(r: Reader) {
    const id = r.varInt(), msg = this.s.text(this.s.component(r));
    if (id !== this.s.playerId) return;
    const g = this.g, sv = g.survival;
    sv.dead = true; sv.health = 0; sv.deathMessage = msg;
    if (this.s.immediateRespawn) { this.s.clientCommand(0); return; }
    g.ui.open(new DeathScreen(g, msg));
  }
}
