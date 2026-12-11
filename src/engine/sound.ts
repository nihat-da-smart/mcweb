// Sound playback with the game's sound events (sounds.json): weighted variants, event references,
// distance attenuation and music scheduling (MusicManager).
type Entry = [string, number, number, number, number, number, number]; // name, volume, pitch, weight, stream, isEvent, attenuation
/** Music: a sound event with the shortest and longest wait before it, and whether it replaces other music */
export interface Music { sound: string; min_delay: number; max_delay: number; replace_current_music?: boolean; }
interface Rec { a: HTMLAudioElement; x: number; y: number; z: number; volume: number; gain: GainNode | null; pan: StereoPannerNode | null; }
/** SoundSource: the categories the volumes are set for, in the order of the options screen */
export const SOUND_SOURCES = ['master', 'music', 'record', 'weather', 'block', 'hostile', 'neutral', 'player', 'ambient', 'voice', 'ui'];
export class Sounds {
  private ctx: AudioContext | null = null; private defs: Record<string, Entry[]> = {}; private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private master!: GainNode; available = false;
  /** Options.getSoundSourceVolume: each category's volume (0 to 1), all under the master volume */
  volumes: Record<string, number> = {};
  get masterVolume(): number { return this.volumes.master ?? 1; }
  get musicVolume(): number { return this.volumes.music ?? 1; }
  /** the kinds of mob that are monsters (Monster.getSoundSource: HOSTILE), set by the game */
  hostile = new Set<string>();
  /**
   * The SoundSource an event is played in, by its name: music, records and note blocks, weather, ambience, the interface,
   * blocks (and blasts), the player's own sounds and items, monsters and the other mobs
   */
  categoryOf(event: string): string {
    if (event.startsWith('music.')) return 'music';
    if (event.startsWith('music_disc.') || event.startsWith('block.note_block.')) return 'record';
    if (event.startsWith('weather.') || event.startsWith('entity.lightning_bolt.')) return 'weather';
    if (event.startsWith('ambient.')) return 'ambient';
    if (event.startsWith('ui.')) return 'ui';
    if (event.startsWith('block.') || event === 'entity.generic.explode' || event.startsWith('entity.tnt.')) return 'block';
    if (event.startsWith('entity.player.') || event.startsWith('item.') || event.startsWith('entity.experience_orb.') || event === 'entity.item.pickup' || event.startsWith('entity.generic.')) return 'player';
    if (event.startsWith('entity.')) return this.hostile.has(event.split('.')[1]) ? 'hostile' : 'neutral';
    return 'master';
  }
  /** the volume of an event's category under the master volume (SoundEngine.calculateVolume) */
  private catVolume(event: string): number { const c = this.categoryOf(event); return this.masterVolume * (c === 'master' ? 1 : this.volumes[c] ?? 1); }
  private listener = { x: 0, y: 0, z: 0, yaw: 0 };
  /** the most recent events that were played (debugging and tests) */
  log: string[] = [];
  private music: HTMLAudioElement | null = null; private musicEvent = ''; private nextSong = 100; private playingEvent = ''; private musicBase = 1; private musicGain = 1;
  async load(base = '') {
    try { const r = await fetch(base + 'sounds.json'); if (!r.ok) return; this.defs = await r.json(); this.available = true; } catch { this.available = false; }
    const resume = () => { this.ensure(); void this.ctx?.resume(); };
    addEventListener('mousedown', resume); addEventListener('keydown', resume);
  }
  private ensure() {
    if (this.ctx || !this.available) return;
    try { this.ctx = new AudioContext(); this.master = this.ctx.createGain(); this.master.connect(this.ctx.destination); } catch { this.available = false; }
  }
  setListener(x: number, y: number, z: number, yaw: number) { this.listener.x = x; this.listener.y = y; this.listener.z = z; this.listener.yaw = yaw; }
  /** resolve an event to a concrete sound file with its volume and pitch multipliers */
  private pick(event: string, depth = 0): { name: string; volume: number; pitch: number; stream: boolean; att: number } | null {
    const list = this.defs[event]; if (!list || !list.length || depth > 4) return null;
    let total = 0; for (const e of list) total += e[3];
    let r = Math.floor(Math.random() * total), e = list[0];
    for (const c of list) { r -= c[3]; if (r < 0) { e = c; break; } }
    if (e[5]) { const sub = this.pick(e[0], depth + 1); return sub ? { ...sub, volume: sub.volume * e[1], pitch: sub.pitch * e[2] } : null; }
    return { name: e[0], volume: e[1], pitch: e[2], stream: !!e[4], att: e[6] };
  }
  private buffer(name: string): Promise<AudioBuffer | null> {
    let p = this.buffers.get(name);
    if (!p) {
      p = fetch(`sounds/${name}.ogg`).then((r) => (r.ok ? r.arrayBuffer() : null)).then((b) => (b && this.ctx ? this.ctx.decodeAudioData(b) : null)).catch(() => null);
      this.buffers.set(name, p);
    }
    return p;
  }
  /** play a sound event. pos = world position for attenuation and panning; omit for UI sounds */
  play(event: string, volume = 1, pitch = 1, pos?: [number, number, number]) {
    if (!this.available) return; this.ensure(); const ctx = this.ctx; if (!ctx || ctx.state !== 'running') return;
    const s = this.pick(event); if (!s) return;
    this.log.push(event); if (this.log.length > 32) this.log.shift();
    let vol = Math.min(Math.max(volume * s.volume, 0), 1), pan = 0;
    if (pos) {
      const dx = pos[0] - this.listener.x, dy = pos[1] - this.listener.y, dz = pos[2] - this.listener.z, d = Math.hypot(dx, dy, dz), max = s.att * Math.max(volume, 1);
      if (d >= max) return; vol *= 1 - d / max;
      if (d > 0.3) { const yr = (this.listener.yaw * Math.PI) / 180, rx = -Math.cos(yr), rz = -Math.sin(yr); pan = Math.max(-1, Math.min(1, (dx * rx + dz * rz) / d)); }
    }
    const rate = Math.min(Math.max(pitch * s.pitch, 0.5), 2);
    void this.buffer(s.name).then((buf) => {
      if (!buf || !this.ctx) return;
      const src = this.ctx.createBufferSource(); src.buffer = buf; src.playbackRate.value = rate;
      const g = this.ctx.createGain(); g.gain.value = vol * this.catVolume(event);
      const p = this.ctx.createStereoPanner(); p.pan.value = pan;
      src.connect(g); g.connect(p); p.connect(this.master); src.start();
    });
  }
  /**
   * A sound that plays round and round and is steered while it does (AbstractTickableSoundInstance with looping): the
   * rolling of a minecart. `set` gives it its volume, pitch and place each tick (no place: it is heard everywhere).
   * repeat = false: a sound that plays once but can be stopped and steered while it does (`done` once it is over).
   */
  loop(event: string, repeat = true): { set(volume: number, pitch: number, x?: number, y?: number, z?: number): void; stop(): void; readonly done: boolean } | null {
    if (!this.available) return null; this.ensure(); const ctx = this.ctx; if (!ctx) return null;
    const s = this.pick(event); if (!s) return null;
    const g = ctx.createGain(), p = ctx.createStereoPanner(); g.gain.value = 0; g.connect(p); p.connect(this.master);
    let src: AudioBufferSourceNode | null = null, stopped = false, rate = 1, ended = false;
    void this.buffer(s.name).then((buf) => {
      if (!buf || stopped || !this.ctx) { ended = true; return; }
      src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = repeat; src.playbackRate.value = rate; src.connect(g); src.start();
      src.onended = () => { ended = true; };
    });
    return {
      get done() { return ended || stopped; },
      set: (volume, pitch, x, y, z) => {
        let vol = Math.min(Math.max(volume * s.volume, 0), 1), pan = 0;
        if (x !== undefined && y !== undefined && z !== undefined) {
          const dx = x - this.listener.x, dy = y - this.listener.y, dz = z - this.listener.z, d = Math.hypot(dx, dy, dz), max = s.att * Math.max(volume, 1);
          vol = d >= max ? 0 : vol * (1 - d / max);
          if (d > 0.3) { const yr = (this.listener.yaw * Math.PI) / 180, rx = -Math.cos(yr), rz = -Math.sin(yr); pan = Math.max(-1, Math.min(1, (dx * rx + dz * rz) / d)); }
        }
        rate = Math.min(Math.max(pitch * s.pitch, 0.5), 2);
        g.gain.value = vol * this.catVolume(event); p.pan.value = pan; if (src) src.playbackRate.value = rate;
      },
      stop: () => { stopped = true; try { src?.stop(); } catch { /* not started */ } g.disconnect(); },
    };
  }
  /** MusicManager.MusicFrequency: the most minutes between two songs (DEFAULT 20, FREQUENT 10, CONSTANT none) */
  musicFrequency: 'DEFAULT' | 'FREQUENT' | 'CONSTANT' = 'DEFAULT';
  /** MusicManager.MusicFrequency.getNextSongDelay */
  private songDelay(m: Music | null): number {
    const most = this.musicFrequency === 'FREQUENT' ? 12000 : this.musicFrequency === 'CONSTANT' ? 0 : 24000;
    if (!m) return most;
    if (this.musicFrequency === 'CONSTANT') return 100;
    const lo = Math.min(m.min_delay, most), hi = Math.min(m.max_delay, most);
    return lo >= hi ? lo : lo + Math.floor(Math.random() * (hi - lo + 1));
  }
  private musicVol(): number { return Math.min(1, this.musicBase * this.musicVolume * this.masterVolume * this.musicGain); }
  /** SoundManager.updateSourceVolume: the volumes changed (the music and the records follow at once) */
  refreshVolumes() { if (this.music) this.music.volume = this.musicVol(); this.tickRecords(); }
  /** SoundManager.isActive for the music: started and neither over nor stopped */
  private musicActive(): boolean { const a = this.music; return !!a && !a.ended && !a.paused && !a.error; }
  /**
   * MusicManager.tick, once a client tick: the music of the moment (Minecraft.getSituationalMusic, null for none), the
   * music volume of the place (the music fades toward it) and whether a level is loading (no song starts then)
   */
  tickMusic(m: Music | null, volume: number, loading: boolean) {
    if (!this.available) return;
    if (this.music && this.musicGain !== volume && !this.fadeMusic(volume, m)) return;
    if (!m) { this.nextSong = Math.max(this.nextSong, 100); return; }
    const event = m.sound.replace('minecraft:', '');
    if (this.music) {
      // canReplace: music that replaces whatever else is playing (the menu, the End)
      if (m.replace_current_music && event !== this.playingEvent) { this.music.pause(); this.nextSong = Math.floor(Math.random() * (Math.floor(m.min_delay / 2) + 1)); }
      if (!this.musicActive()) { this.music = null; this.nextSong = Math.min(this.nextSong, this.songDelay(m)); }
    }
    this.nextSong = Math.min(this.nextSong, m.max_delay);
    if (!this.music && !loading && --this.nextSong <= 0) this.startMusic(event, m);
  }
  /** MusicManager.startPlaying */
  private startMusic(event: string, m: Music) {
    const s = this.pick(event); this.nextSong = Number.MAX_SAFE_INTEGER; this.musicEvent = event;
    if (!s) { this.nextSong = this.songDelay(m); return; }
    const a = new Audio(`sounds/${s.name}.ogg`); this.musicBase = s.volume; a.volume = this.musicVol();
    a.onerror = () => { if (this.music === a) { this.music = null; this.nextSong = 200; } };
    // a browser may refuse to play before the page was used: try again shortly
    this.music = a; this.playingEvent = event; void a.play().catch(() => { if (this.music === a) { this.music = null; this.nextSong = 40; } });
  }
  /** MusicManager.fadePlaying: the gain of the music moves toward the volume; false once it has faded out and stopped */
  private fadeMusic(volume: number, m: Music | null): boolean {
    const fr = Math.fround; let g = this.musicGain;
    if (g < volume) { g = fr(g + Math.min(Math.max(g, 5.0e-4), 0.005)); if (g > volume) g = volume; }
    else { g = fr(fr(0.03 * volume) + fr(0.97 * g)); if (Math.abs(g - volume) < 1.0e-4 || g < volume) g = volume; }
    this.musicGain = g = Math.min(Math.max(g, 0), 1);
    if (g <= 1.0e-4) { this.stopMusic(m); return false; }
    if (this.music) this.music.volume = this.musicVol();
    return true;
  }
  /** MusicManager.stopPlaying: the next song comes after a delay */
  stopMusic(m: Music | null = null) { this.music?.pause(); this.music = null; this.nextSong = this.songDelay(m) + 100; }
  // ---------------- jukeboxes: streams that belong to a place and can be stopped (LevelEvent 1010 and 1011)
  private records = new Map<string, Rec>();
  /** where a record is heard from: SimpleSoundInstance.forJukeboxSong plays at volume 4, so it carries 64 blocks and fades evenly */
  private placeRecord(r: Rec) {
    const dx = r.x - this.listener.x, dy = r.y - this.listener.y, dz = r.z - this.listener.z, d = Math.hypot(dx, dy, dz);
    const vol = Math.min(1, r.volume * 4) * Math.max(0, 1 - d / 64) * this.masterVolume * (this.volumes.record ?? 1);
    let pan = 0;
    if (d > 0.3) { const yr = (this.listener.yaw * Math.PI) / 180, rx = -Math.cos(yr), rz = -Math.sin(yr); pan = Math.max(-1, Math.min(1, (dx * rx + dz * rz) / d)); }
    if (r.gain && r.pan) { r.gain.gain.value = vol; r.pan.pan.value = pan; } else r.a.volume = Math.min(1, vol);
  }
  playRecord(key: string, event: string, pos: [number, number, number]) {
    this.stopRecord(key);
    if (!this.available) return; this.ensure();
    const s = this.pick(event); if (!s) return;
    this.log.push(event); if (this.log.length > 32) this.log.shift();
    const a = new Audio(`sounds/${s.name}.ogg`), r: Rec = { a, x: pos[0], y: pos[1], z: pos[2], volume: s.volume, gain: null, pan: null };
    // through the audio graph when there is one, so the record is heard from its side
    const ctx = this.ctx;
    if (ctx && ctx.state === 'running') {
      try { const src = ctx.createMediaElementSource(a); r.gain = ctx.createGain(); r.pan = ctx.createStereoPanner(); src.connect(r.gain); r.gain.connect(r.pan); r.pan.connect(this.master); } catch { r.gain = r.pan = null; }
    }
    this.placeRecord(r);
    a.onended = a.onerror = () => { if (this.records.get(key) === r) this.records.delete(key); };
    this.records.set(key, r); void a.play().catch(() => {});
  }
  stopRecord(key: string) { const r = this.records.get(key); if (r) { r.a.pause(); this.records.delete(key); } }
  stopRecords() { for (const r of this.records.values()) r.a.pause(); this.records.clear(); }
  /** SoundManager.stop on a new level: the records and the music stop (the music manager notices on its next tick) */
  stopAll() { this.music?.pause(); this.stopRecords(); }
  /** the listener moved: jukeboxes fade with the distance */
  tickRecords() { for (const r of this.records.values()) this.placeRecord(r); }
  /** the places where a record plays (tests) */
  get playingRecords(): string[] { return [...this.records.keys()]; }
}
