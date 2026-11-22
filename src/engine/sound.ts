// Sound playback with the game's sound events (sounds.json): weighted variants, event references,
// distance attenuation and music scheduling (MusicManager).
type Entry = [string, number, number, number, number, number, number]; // name, volume, pitch, weight, stream, isEvent, attenuation
interface Rec { a: HTMLAudioElement; x: number; y: number; z: number; volume: number; gain: GainNode | null; pan: StereoPannerNode | null; }
export class Sounds {
  private ctx: AudioContext | null = null; private defs: Record<string, Entry[]> = {}; private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private master!: GainNode; available = false; masterVolume = 1; musicVolume = 1;
  private listener = { x: 0, y: 0, z: 0, yaw: 0 };
  /** the most recent events that were played (debugging and tests) */
  log: string[] = [];
  private music: HTMLAudioElement | null = null; private musicEvent = ''; private nextSong = 100; private playingEvent = '';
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
      const g = this.ctx.createGain(); g.gain.value = vol * this.masterVolume;
      const p = this.ctx.createStereoPanner(); p.pan.value = pan;
      src.connect(g); g.connect(p); p.connect(this.master); src.start();
    });
  }
  /**
   * A sound that plays round and round and is steered while it does (AbstractTickableSoundInstance with looping): the
   * rolling of a minecart. `set` gives it its volume, pitch and place each tick (no place: it is heard everywhere).
   */
  loop(event: string): { set(volume: number, pitch: number, x?: number, y?: number, z?: number): void; stop(): void } | null {
    if (!this.available) return null; this.ensure(); const ctx = this.ctx; if (!ctx) return null;
    const s = this.pick(event); if (!s) return null;
    const g = ctx.createGain(), p = ctx.createStereoPanner(); g.gain.value = 0; g.connect(p); p.connect(this.master);
    let src: AudioBufferSourceNode | null = null, stopped = false, rate = 1;
    void this.buffer(s.name).then((buf) => { if (!buf || stopped || !this.ctx) return; src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = true; src.playbackRate.value = rate; src.connect(g); src.start(); });
    return {
      set: (volume, pitch, x, y, z) => {
        let vol = Math.min(Math.max(volume * s.volume, 0), 1), pan = 0;
        if (x !== undefined && y !== undefined && z !== undefined) {
          const dx = x - this.listener.x, dy = y - this.listener.y, dz = z - this.listener.z, d = Math.hypot(dx, dy, dz), max = s.att * Math.max(volume, 1);
          vol = d >= max ? 0 : vol * (1 - d / max);
          if (d > 0.3) { const yr = (this.listener.yaw * Math.PI) / 180, rx = -Math.cos(yr), rz = -Math.sin(yr); pan = Math.max(-1, Math.min(1, (dx * rx + dz * rz) / d)); }
        }
        rate = Math.min(Math.max(pitch * s.pitch, 0.5), 2);
        g.gain.value = vol * this.masterVolume; p.pan.value = pan; if (src) src.playbackRate.value = rate;
      },
      stop: () => { stopped = true; try { src?.stop(); } catch { /* not started */ } g.disconnect(); },
    };
  }
  /** MusicManager.tick: start a track of the wanted event after a random delay between minDelay and maxDelay ticks */
  tickMusic(event: string, minDelay: number, maxDelay: number, replace: boolean) {
    if (!this.available) return;
    const playing = this.music && !this.music.ended && !this.music.paused;
    if (playing && replace && this.playingEvent !== event) { this.music!.pause(); this.music = null; this.nextSong = Math.floor(minDelay / 2 + Math.random() * (minDelay / 2)); }
    if (this.music && (this.music.ended || this.music.error)) { this.music = null; this.nextSong = Math.min(Number.MAX_SAFE_INTEGER, minDelay + Math.floor(Math.random() * (maxDelay - minDelay + 1))); }
    if (!this.music) {
      this.nextSong = Math.min(this.nextSong, minDelay + Math.floor(Math.random() * (maxDelay - minDelay + 1)));
      if (this.nextSong-- <= 0) {
        const s = this.pick(event); this.nextSong = Number.MAX_SAFE_INTEGER; this.musicEvent = event;
        if (!s) return;
        const a = new Audio(`sounds/${s.name}.ogg`); a.volume = Math.min(1, s.volume * this.musicVolume * this.masterVolume);
        a.onerror = () => { if (this.music === a) { this.music = null; this.nextSong = 200; } };
        this.music = a; this.playingEvent = event; void a.play().catch(() => { if (this.music === a) { this.music = null; this.nextSong = 40; } });
      }
    }
  }
  stopMusic() { this.music?.pause(); this.music = null; }
  // ---------------- jukeboxes: streams that belong to a place and can be stopped (LevelEvent 1010 and 1011)
  private records = new Map<string, Rec>();
  /** where a record is heard from: SimpleSoundInstance.forJukeboxSong plays at volume 4, so it carries 64 blocks and fades evenly */
  private placeRecord(r: Rec) {
    const dx = r.x - this.listener.x, dy = r.y - this.listener.y, dz = r.z - this.listener.z, d = Math.hypot(dx, dy, dz);
    const vol = Math.min(1, r.volume * 4) * Math.max(0, 1 - d / 64) * this.masterVolume;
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
  /** the listener moved: jukeboxes fade with the distance */
  tickRecords() { for (const r of this.records.values()) this.placeRecord(r); }
  /** the places where a record plays (tests) */
  get playingRecords(): string[] { return [...this.records.keys()]; }
}
