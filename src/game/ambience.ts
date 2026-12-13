// The sounds of where the player is (LocalPlayer's ambient sound handlers): the loop and its additions under water
// (UnderwaterAmbientSoundHandler, UnderLiquidAmbientSoundInstance), the whoosh of a bubble column
// (BubbleColumnAmbientSoundHandler), and the biome's own loop, its additions and its mood sound in the dark
// (BiomeAmbientSoundsHandler) from the audio/ambient_sounds environment attribute.
import type { Game } from '../engine/game';

type Handle = { set(volume: number, pitch: number, x?: number, y?: number, z?: number): void; stop(): void; readonly done: boolean };
interface Mood { sound: string; tick_delay?: number; block_search_extent?: number; offset?: number }
interface Addition { sound: string; tick_chance: number }
interface AmbientSounds { loop?: string; mood?: Mood; additions?: Addition | Addition[] }
const fr = Math.fround;
const short = (id: string) => id.replace('minecraft:', '');

/** BiomeAmbientSoundsHandler.LoopSoundInstance: a loop that fades in and out over 40 ticks */
class BiomeLoop {
  private fade = 0; private dir = 0; stopped = false;
  constructor(private h: Handle | null) {}
  tick() {
    if (this.fade < 0) this.stop();
    this.fade += this.dir;
    if (!this.stopped) this.h?.set(Math.min(Math.max(this.fade / 40, 0), 1), 1);
  }
  fadeOut() { this.fade = Math.min(this.fade, 40); this.dir = -1; }
  fadeIn() { this.fade = Math.max(0, this.fade); this.dir = 1; }
  stop() { if (!this.stopped) { this.stopped = true; this.h?.stop(); } }
}
/** UnderLiquidAmbientSoundInstance: the loop under water, in over 40 ticks and out twice as fast */
interface WaterLoop { h: Handle | null; fade: number }

export class Ambience {
  /** LocalPlayer.wasUnderwater: the eyes were in water when this tick began */
  underwater = false;
  /** BiomeAmbientSoundsHandler.moodiness: it grows in the dark until the mood sound plays */
  moodiness = 0;
  private loops = new Map<string, BiomeLoop>(); private prevLoop: string | null = null;
  private waterLoops: WaterLoop[] = []; private subs: Handle[] = []; private waterDelay = 0;
  private inColumn = false; private firstTick = true;
  constructor(private game: Game) {}
  /** a new level: whatever still plays stops (Minecraft.updateLevelInEngines) and the handlers start afresh */
  dispose() {
    for (const l of this.loops.values()) l.stop();
    for (const l of this.waterLoops) l.h?.stop();
    for (const s of this.subs) s.stop();
    this.loops.clear(); this.waterLoops = []; this.subs = []; this.prevLoop = null; this.underwater = false; this.inColumn = false; this.firstTick = true; this.moodiness = 0;
  }
  /** LocalPlayer.tick after the player moved: whether it is under water, then the three handlers, then the sounds they keep going */
  tick() {
    const g = this.game, p = g.player, spectator = g.survival.spectator;
    // LocalPlayer.updateIsUnderwater (at the start of Player.tick: the eyes as the last tick left them)
    const was = this.underwater; this.underwater = p.wasEyeInWater;
    if (!spectator) {
      if (!was && this.underwater) {
        g.sounds.play('ambient.underwater.enter', 1, 1, [p.x, p.y, p.z]);
        this.waterLoops.push({ h: g.sounds.loop('ambient.underwater.loop'), fade: 0 });
      }
      if (was && !this.underwater) g.sounds.play('ambient.underwater.exit', 1, 1, [p.x, p.y, p.z]);
    }
    this.tickWater(); this.tickColumn(); this.tickBiome();
    this.tickSounds();
  }
  /** UnderwaterAmbientSoundHandler: now and then a sound under water, rarer ones more seldom */
  private tickWater() {
    this.waterDelay--;
    if (this.waterDelay > 0 || !this.underwater) return;
    const r = fr(Math.random());
    const ev = r < 1.0e-4 ? 'ambient.underwater.loop.additions.ultra_rare' : r < 0.001 ? 'ambient.underwater.loop.additions.rare' : r < 0.01 ? 'ambient.underwater.loop.additions' : null;
    if (!ev) return;
    this.waterDelay = 0;
    // UnderLiquidSubSound: heard everywhere, stopped when the player comes up
    const h = this.game.sounds.loop(ev, false); if (h) { h.set(1, 1); this.subs.push(h); }
  }
  /** BubbleColumnAmbientSoundHandler: the sound of a bubble column once on the way in */
  private tickColumn() {
    const g = this.game, p = g.player, w = g.world, b = p.box(), e = 1.0e-6;
    // the box without 0.4 at the top and bottom, a hair smaller all round (getBlockStatesIfLoaded)
    const x0 = Math.floor(b[0] + e), y0 = Math.floor(b[1] + 0.4 + e), z0 = Math.floor(b[2] + e), x1 = Math.floor(b[3] - e), y1 = Math.floor(b[4] - 0.4 - e), z1 = Math.floor(b[5] - e);
    let found = -1;
    for (let z = z0; z <= z1 && found < 0; z++) for (let y = y0; y <= y1 && found < 0; y++) for (let x = x0; x <= x1; x++) {
      const s = w.getState(x, y, z); if (g.blocks.name(s) === 'bubble_column') { found = s; break; }
    }
    if (found >= 0) {
      if (!this.inColumn && !this.firstTick && !g.survival.spectator) g.sounds.play(g.blocks.get(found, 'drag') === 'true' ? 'block.bubble_column.whirlpool_inside' : 'block.bubble_column.upwards_inside', 1, 1, [p.x, p.y, p.z]);
      this.inColumn = true;
    } else this.inColumn = false;
    this.firstTick = false;
  }
  /** BiomeAmbientSoundsHandler: the loop of the biome the player stands in, its additions and its mood */
  private tickBiome() {
    const g = this.game, p = g.player, w = g.world;
    for (const [k, l] of this.loops) if (l.stopped) this.loops.delete(k);
    // (26.4: the biome of the block the player is in)
    const amb = g.env.point('audio/ambient_sounds', g.biomeIndexAt(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z))) as AmbientSounds;
    const loop = amb.loop ? short(amb.loop) : null;
    if (loop !== this.prevLoop) {
      this.prevLoop = loop;
      for (const l of this.loops.values()) l.fadeOut();
      if (loop) { let l = this.loops.get(loop); if (!l) { l = new BiomeLoop(g.sounds.loop(loop)); this.loops.set(loop, l); } l.fadeIn(); }
    }
    // SimpleSoundInstance.forAmbientAddition: heard everywhere
    const adds = amb.additions ? (Array.isArray(amb.additions) ? amb.additions : [amb.additions]) : [];
    for (const a of adds) if (Math.random() < a.tick_chance) g.sounds.play(short(a.sound), 1, 1);
    const m = amb.mood; if (!m) return;
    const ext = m.block_search_extent ?? 8, span = ext * 2 + 1, delay = m.tick_delay ?? 6000, eyeY = p.y + p.eyeHeight;
    const rnd = () => Math.floor(Math.random() * span);
    const bx = Math.floor(p.x + rnd() - ext), by = Math.floor(eyeY + rnd() - ext), bz = Math.floor(p.z + rnd() - ext);
    const light = w.getLight(bx, by, bz); if (light < 0) return;
    const sky = light >> 4, block = light & 15;
    // daylight makes the mood recover slowly; in the dark it grows, the faster the darker
    if (sky > 0) this.moodiness = fr(this.moodiness - fr(fr(sky / 15) * fr(0.001)));
    else this.moodiness = fr(this.moodiness - fr((block - 1) / delay));
    if (this.moodiness >= 1) {
      // SimpleSoundInstance.forAmbientMood: from the dark block's direction, a little further away than it is
      const dx = bx + 0.5 - p.x, dy = by + 0.5 - eyeY, dz = bz + 0.5 - p.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz), at = d + (m.offset ?? 2);
      g.sounds.play(short(m.sound), 1, 1, [p.x + (dx / d) * at, eyeY + (dy / d) * at, p.z + (dz / d) * at]);
      this.moodiness = 0;
    } else this.moodiness = Math.max(this.moodiness, 0);
  }
  /** SoundEngine.tickInGameSound for the sounds these handlers keep: fades, and what stops when the player comes up */
  private tickSounds() {
    for (const l of this.loops.values()) l.tick();
    this.waterLoops = this.waterLoops.filter((l) => {
      if (l.fade < 0) { l.h?.stop(); return false; }
      l.fade = Math.min(this.underwater ? l.fade + 1 : l.fade - 2, 40);
      l.h?.set(Math.max(0, Math.min(l.fade / 40, 1)), 1);
      return true;
    });
    this.subs = this.subs.filter((h) => { if (!this.underwater) { h.stop(); return false; } return !h.done; });
  }
}
