// Sound playback with the game's sound events (sounds.json): weighted variants, event references,
// distance attenuation and music scheduling (MusicManager). The resource packs' sounds.json and sound files go over the game's.
import { overrides, soundUrl } from './resourcepacks';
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
  private catVolume(event: string, source?: string): number { const c = source ?? this.categoryOf(event); return this.masterVolume * (c === 'master' ? 1 : this.volumes[c] ?? 1); }
  private listener = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
  /** SoundEventRegistration.subtitle: the closed caption of each event (subtitles.json) */
  private captions: Record<string, string> = {};
  /**
   * SoundEventListener (the SubtitleOverlay, while closed captions are on): told of each sound with a caption that starts,
   * with how far away it is heard (endless for one heard everywhere, which is at 0, 0, 0) and whether it loops
   */
  captionListener: ((key: string, range: number, x: number, y: number, z: number, looping: boolean) => void) | null = null;
  /** Options.directionalAudio: HRTF panning of the sounds in the world (Classic Stereo when off) */
  directional = false;
  /** the most recent events that were played (debugging and tests) */
  log: string[] = [];
  private music: HTMLAudioElement | null = null; private musicEvent = ''; private musicName = '';
  /** MusicManager.toastShown: the now playing toast was shown for the song that plays */
  private toastShown = false;
  /** the toasts are told when a song starts (ToastManager.showNowPlayingToast) and stops (hideNowPlayingToast) */
  onMusicToast: ((show: boolean) => void) | null = null;
  /** MusicManager.getCurrentMusicTranslationKey: the file of the song that plays (music/game/x), or null */
  get currentMusicKey(): string | null { return this.musicActive() ? this.musicName : null; } private nextSong = 100; private playingEvent = ''; private musicBase = 1; private musicGain = 1;
  /** the game's own events and captions as the setup wrote them (the resource packs' go over these) */
  private baseDefs: Record<string, Entry[]> = {}; private baseCaptions: Record<string, string> = {};
  async load(base = '') {
    try { const r = await fetch(base + 'sounds.json'); if (!r.ok) return; this.baseDefs = await r.json(); this.available = true; } catch { this.available = false; }
    try { const r = await fetch(base + 'subtitles.json'); if (r.ok) this.baseCaptions = await r.json(); } catch { /* no captions */ }
    this.applyPacks();
    const resume = () => { this.ensure(); void this.ctx?.resume(); };
    addEventListener('mousedown', resume); addEventListener('keydown', resume);
  }
  /** SoundManager.getAvailableSounds: the events of the game's and the packs' sounds.json */
  availableSounds(): string[] { return Object.keys(this.defs).map((k) => k.includes(':') ? k : 'minecraft:' + k); }
  /**
   * SoundManager.prepare: the packs' sounds.json over the game's, from the bottom up. An event a pack has for the first time,
   * or marks to replace, starts again with that pack's sounds and caption; otherwise the pack's sounds join those before.
   */
  applyPacks() {
    const defs: Record<string, Entry[]> = { ...this.baseDefs }, caps: Record<string, string> = { ...this.baseCaptions };
    for (const [ns, file] of overrides()?.soundDefs() ?? []) for (const [ev, d] of Object.entries(file)) {
      if (!d || typeof d !== 'object') continue;
      const key = ns === 'minecraft' ? ev : ns + ':' + ev, fresh = !defs[key] || d.replace === true;
      if (fresh) { if (typeof d.subtitle === 'string') caps[key] = d.subtitle; else delete caps[key]; }
      const add: Entry[] = (Array.isArray(d.sounds) ? d.sounds : []).map((s: any): Entry => {
        const name = (v: unknown) => { const n = String(v); return n.startsWith('minecraft:') ? n.slice(10) : n; };
        return typeof s === 'string' ? [name(s), 1, 1, 1, 0, 0, 16] : [name(s?.name), s?.volume ?? 1, s?.pitch ?? 1, s?.weight ?? 1, s?.stream ? 1 : 0, s?.type === 'event' ? 1 : 0, s?.attenuation_distance ?? 16];
      });
      defs[key] = fresh ? add : [...defs[key], ...add];
    }
    this.defs = defs; this.captions = caps; this.buffers.clear();
  }
  private ensure() {
    if (this.ctx || !this.available) return;
    try { this.ctx = new AudioContext(); this.master = this.ctx.createGain(); this.master.connect(this.ctx.destination); } catch { this.available = false; }
  }
  setListener(x: number, y: number, z: number, yaw: number, pitch = 0) { const l = this.listener; l.x = x; l.y = y; l.z = z; l.yaw = yaw; l.pitch = pitch; }
  /** SoundManager.getListenerTransform: where the camera is, the way it looks and its right hand (forward cross up) */
  listenerTransform(): { x: number; y: number; z: number; fx: number; fy: number; fz: number; rx: number; ry: number; rz: number } {
    const l = this.listener, y = (l.yaw * Math.PI) / 180, p = (l.pitch * Math.PI) / 180;
    return { x: l.x, y: l.y, z: l.z, fx: -Math.sin(y) * Math.cos(p), fy: -Math.sin(p), fz: Math.cos(y) * Math.cos(p), rx: -Math.cos(y), ry: 0, rz: -Math.sin(y) };
  }
  /**
   * SoundEngine.notifyListeners: a sound with a caption has started. Its range is its attenuation distance for the volume it
   * plays at (Sound.getAttenuationDistance), endless for a sound heard everywhere (relative, at 0, 0, 0).
   */
  private caption(event: string, att: number, volume: number, looping: boolean, x?: number, y?: number, z?: number) {
    const key = this.captions[event], hear = this.captionListener; if (!key || !hear) return;
    if (x === undefined || y === undefined || z === undefined) hear(key, Infinity, 0, 0, 0, looping);
    else hear(key, att * Math.max(volume, 1), x, y, z, looping);
  }
  /**
   * The gain and the panning of a sound in the world: linear attenuation to its range (OpenAL AL_LINEAR_DISTANCE with no
   * reference distance), and the side it is on; with directional audio the way to it for an HRTF panner instead
   */
  private place(x: number, y: number, z: number, max: number): { vol: number; pan: number; dir: [number, number, number] | null } {
    const l = this.listener, dx = x - l.x, dy = y - l.y, dz = z - l.z, d = Math.hypot(dx, dy, dz);
    const vol = d >= max ? 0 : 1 - d / max;
    if (d <= 0.3) return { vol, pan: 0, dir: null };
    const t = this.listenerTransform();
    if (this.directional) {
      // the direction in the listener's own frame: x to the right, y up, z behind (the Web Audio listener's default frame)
      const ux = t.fy * t.rz - t.fz * t.ry, uy = t.fz * t.rx - t.fx * t.rz, uz = t.fx * t.ry - t.fy * t.rx;
      return { vol, pan: 0, dir: [(dx * t.rx + dy * t.ry + dz * t.rz) / d, -(dx * ux + dy * uy + dz * uz) / d, -(dx * t.fx + dy * t.fy + dz * t.fz) / d] };
    }
    return { vol, pan: Math.max(-1, Math.min(1, (dx * t.rx + dz * t.rz) / d)), dir: null };
  }
  /** the node a sound goes through to the speakers: a stereo panner, or an HRTF panner for directional audio */
  private panner(ctx: AudioContext): { node: AudioNode; set(pan: number, dir: [number, number, number] | null): void } {
    if (this.directional) {
      const p = ctx.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 1; p.rolloffFactor = 0;
      return { node: p, set: (_pan, dir) => { const v = dir ?? [0, 0, -1]; p.positionX.value = v[0]; p.positionY.value = v[1]; p.positionZ.value = v[2]; } };
    }
    const p = ctx.createStereoPanner();
    return { node: p, set: (pan) => { p.pan.value = pan; } };
  }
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
      const url = soundUrl(name);
      p = (url ? fetch(url).then((r) => (r.ok ? r.arrayBuffer() : null)) : Promise.resolve(null)).then((b) => (b && this.ctx ? this.ctx.decodeAudioData(b) : null)).catch(() => null);
      this.buffers.set(name, p);
      void p.then((b) => { if (b && this.buffers.get(name) === p) this.bufferBytes.set(name, b.length * b.numberOfChannels * 2); });
    }
    return p;
  }
  /** the decoded sounds kept and what they hold as 16 bit samples (SoundBufferLibrary.enumerate, the debug screen) */
  private bufferBytes = new Map<string, number>();
  cacheStats(): [number, number] { let n = 0, bytes = 0; for (const [k, v] of this.bufferBytes) if (this.buffers.has(k)) { n++; bytes += v; } return [n, bytes]; }
  /** Library.getChannelDebugString: the sounds that play, the steered ones among them, and the music streamed */
  private steered = 0;
  channelsInUse(): [number, number] { return [this.playing.size + this.steered, this.music && !this.music.paused ? 1 : 0]; }
  /**
   * play a sound event. pos = world position for attenuation and panning; omit for UI sounds. source: the SoundSource when
   * it is not the one the event's name gives
   */
  /** `flat`: placed, but heard as loud at any distance (SoundInstance.Attenuation.NONE) */
  play(event: string, volume = 1, pitch = 1, pos?: [number, number, number], source?: string, flat = false) {
    if (!this.available) return;
    const s = this.pick(event); if (!s) return;
    // AbstractSoundInstance.getVolume: the volume asked for times the variant's; the range grows with it past 1
    const iv = volume * s.volume, max = s.att * Math.max(iv, 1);
    // the captions are told before the volume is looked at, so a sound that is too quiet or far still has its caption
    if (pos) this.caption(event, s.att, iv, false, pos[0], pos[1], pos[2]); else this.caption(event, s.att, iv, false);
    this.ensure(); const ctx = this.ctx; if (!ctx || ctx.state !== 'running') return;
    this.log.push(event); if (this.log.length > 32) this.log.shift();
    let vol = Math.min(Math.max(iv, 0), 1), pan = 0, dir: [number, number, number] | null = null;
    if (pos) {
      const at = this.place(pos[0], pos[1], pos[2], max);
      if (!flat) { if (at.vol <= 0) return; vol *= at.vol; }
      pan = at.pan; dir = at.dir;
    }
    const rate = Math.min(Math.max(pitch * s.pitch, 0.5), 2);
    void this.buffer(s.name).then((buf) => {
      if (!buf || !this.ctx) return;
      const src = this.ctx.createBufferSource(); src.buffer = buf; src.playbackRate.value = rate;
      const g = this.ctx.createGain(); g.gain.value = vol * this.catVolume(event, source);
      const p = this.panner(this.ctx); p.set(pan, dir);
      src.connect(g); g.connect(p.node); p.node.connect(this.master); src.start();
      // (kept while it plays, for SoundManager.stop)
      const playing = { event, cat: source ?? this.categoryOf(event), src }; this.playing.add(playing); src.onended = () => this.playing.delete(playing);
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
    const g = ctx.createGain(), p = this.panner(ctx); g.gain.value = 0; g.connect(p.node); p.node.connect(this.master);
    let src: AudioBufferSourceNode | null = null, stopped = false, rate = 1, ended = false, told = false;
    void this.buffer(s.name).then((buf) => {
      if (!buf || stopped || !this.ctx) { ended = true; return; }
      src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = repeat; src.playbackRate.value = rate; src.connect(g); src.start();
      this.steered++; let counted = true;
      const uncount = () => { if (counted) { counted = false; this.steered--; } };
      src.onended = () => { ended = true; uncount(); };
      if (stopped) uncount();
    });
    return {
      get done() { return ended || stopped; },
      set: (volume, pitch, x, y, z) => {
        const iv = volume * s.volume; let vol = Math.min(Math.max(iv, 0), 1), pan = 0, dir: [number, number, number] | null = null;
        const placed = x !== undefined && y !== undefined && z !== undefined;
        // a sound that is steered has its caption when it starts, where it first is
        if (!told) { told = true; if (placed) this.caption(event, s.att, iv, repeat, x, y, z); else this.caption(event, s.att, iv, repeat); }
        if (placed) { const at = this.place(x, y, z, s.att * Math.max(iv, 1)); vol *= at.vol; pan = at.pan; dir = at.dir; }
        rate = Math.min(Math.max(pitch * s.pitch, 0.5), 2);
        g.gain.value = vol * this.catVolume(event); p.set(pan, dir); if (src) src.playbackRate.value = rate;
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
    const a = new Audio(soundUrl(s.name)); this.musicBase = s.volume; a.volume = this.musicVol(); this.musicName = s.name;
    // SoundEngine.play: STARTED shows the now playing toast, STARTED_SILENTLY (no music volume) leaves it for later
    this.toastShown = this.musicVol() > 0; if (this.toastShown) this.onMusicToast?.(true);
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
  /** MusicManager.stopPlaying: the next song comes after a delay (and its toast goes) */
  stopMusic(m: Music | null = null) { if (this.music) this.onMusicToast?.(false); this.music?.pause(); this.music = null; this.nextSong = this.songDelay(m) + 100; }
  /** MusicManager.showNowPlayingToastIfNeeded: the music was turned up while a song played silently */
  showNowPlayingIfNeeded() { if (this.music && !this.toastShown) { this.toastShown = true; this.onMusicToast?.(true); } }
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
    const a = new Audio(soundUrl(s.name)), r: Rec = { a, x: pos[0], y: pos[1], z: pos[2], volume: s.volume, gain: null, pan: null };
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
  /** the sounds that play now, with their event and category */
  private playing = new Set<{ event: string; cat: string; src: AudioBufferSourceNode }>();
  /** SoundManager.stop (ClientboundStopSoundPacket): the sounds of an event and/or a category, or all of them (music and records too) */
  stop(event: string | null, category: string | null) {
    for (const p of [...this.playing]) if ((event === null || p.event === event) && (category === null || p.cat === category)) { try { p.src.stop(); } catch { /* done */ } this.playing.delete(p); }
    if ((category === null || category === 'music') && (event === null || event === this.playingEvent)) this.music?.pause();
    if ((category === null || category === 'record') && event === null) this.stopRecords();
  }
  /** the listener moved: jukeboxes fade with the distance */
  tickRecords() { for (const r of this.records.values()) this.placeRecord(r); }
  /** the places where a record plays (tests) */
  get playingRecords(): string[] { return [...this.records.keys()]; }
}
