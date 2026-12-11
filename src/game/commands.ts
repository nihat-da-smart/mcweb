// Commands typed into the chat: a small part of the game's command set with the game's syntax and feedback messages.
// What the port has no notion of (teams, scoreboards, data packs, ...) is reported as an unknown command.
import { sample, RAIN_DELAY, RAIN_DURATION, THUNDER_DURATION } from './weather';
import { parseCompound, SnbtError } from './snbt';
import { boatKind } from './boats';
import { EFFECTS } from './effects';
const INSTANT_EFFECTS = new Set(['instant_health', 'instant_damage', 'saturation']);
import type { Game } from '../engine/game';
import type { AdvNode } from './advancements';
import { GAME_MODES, type GameMode } from './survival';
import type { ItemStack } from './items';
import { F } from '../shared/stateinfo';
import { AVAILABLE_RULES, getRule, parseRule, setRule, serializeRule } from './gamerules';

/** CommandSyntaxException: the message, and where in the input the reading stopped */
class Fail extends Error { constructor(msg: string, public cursor = -1) { super(msg); } }
const short = (id: string) => (id.startsWith('minecraft:') ? id.slice(10) : id);
const MARKERS: Record<string, number> = { day: 1000, noon: 6000, night: 13000, midnight: 18000 };

/** a reader over the command text (StringReader) */
class Reader {
  pos = 0;
  constructor(public text: string) {}
  get done() { return this.pos >= this.text.length; }
  peek() { return this.text[this.pos]; }
  /** the next word, up to a space */
  word(): string { const s = this.pos; while (!this.done && this.peek() !== ' ') this.pos++; return this.text.slice(s, this.pos); }
  skip() { if (this.peek() === ' ') this.pos++; }
  rest(): string { const s = this.text.slice(this.pos); this.pos = this.text.length; return s; }
}

export class Commands {
  constructor(private game: Game) {}
  private tr(key: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(key, ...a); }
  /** CommandSourceStack.sendSuccess for the player: shown unless the game rule send_command_feedback is off */
  private ok(key: string, ...a: (string | number)[]) { if (this.game.rules.sendCommandFeedback) this.game.chat(this.tr(key, ...a)); }
  private get playerName() { return this.game.playerName; }

  /** the commands a player may use: all of them with cheats, a few without */
  private allowed(name: string): boolean { return this.game.cheats || ['help', 'me', 'seed', 'msg', 'tell', 'w'].includes(name); }
  /** ClientPacketListener.sendCommand, then the dispatcher: the text comes without its slash */
  run(input: string) {
    const g = this.game, r = new Reader(input), name = r.word();
    try {
      const fn = (this.table as Record<string, ((r: Reader) => void) | undefined>)[name];
      if (!fn || !this.allowed(name)) throw new Fail(this.tr('command.unknown.command'), 0);
      r.skip();
      fn.call(this, r);
      if (!r.done) throw new Fail(this.tr('command.unknown.argument'), r.pos);
    } catch (e) {
      if (!(e instanceof Fail)) { g.chat('§c' + this.tr('command.failed')); console.error(e); return; }
      g.chat('§c' + e.message);
      if (e.cursor >= 0) {
        // CommandSyntaxException.getContext: the ten characters before the error, what follows it, and the marker
        const c = Math.min(e.cursor, input.length), from = Math.max(0, c - 10);
        g.chat('§7' + (from > 0 ? '...' : '') + input.slice(from, c) + '§c§n' + input.slice(c) + '§r§c§o' + this.tr('command.context.here'));
      }
    }
  }

  // ---------------- arguments
  private need(r: Reader): string { if (r.done) throw new Fail(this.tr('command.unknown.command'), r.pos); const w = r.word(); r.skip(); return w; }
  private int(r: Reader, min = -2147483648, max = 2147483647): number {
    const at = r.pos, w = this.need(r);
    if (!/^-?\d+$/.test(w)) throw new Fail(w === '' ? 'Expected integer' : `Invalid integer '${w}'`, at);
    const v = parseInt(w, 10);
    if (v < min) throw new Fail(`Integer must not be less than ${min}, found ${v}`, at);
    if (v > max) throw new Fail(`Integer must not be more than ${max}, found ${v}`, at);
    return v;
  }
  /** TimeArgument: ticks, or a number with d (days), s (seconds) or t (ticks) */
  private time(r: Reader, min = 0): number {
    const at = r.pos, w = this.need(r), m = /^(-?\d+(?:\.\d+)?)([dst]?)$/.exec(w);
    if (!m) throw new Fail(this.tr('argument.time.invalid_unit'), at);
    const v = Math.round(parseFloat(m[1]) * (m[2] === 'd' ? 24000 : m[2] === 's' ? 20 : 1));
    if (v < min) throw new Fail(this.tr('argument.time.tick_count_too_low', min, v), at);
    return v;
  }
  /** one coordinate: a number, or ~ with an optional offset from the base; whole numbers mean the block's centre on x and z */
  private coord(r: Reader, base: number, centre: boolean): number {
    const at = r.pos; if (r.done) throw new Fail(this.tr('argument.pos.missing.double'), at);
    const w = this.need(r);
    if (w.startsWith('~')) { const o = w.length > 1 ? Number(w.slice(1)) : 0; if (Number.isNaN(o)) throw new Fail(this.tr('argument.pos.missing.double'), at); return base + o; }
    if (w.startsWith('^')) throw new Fail(this.tr('argument.pos.mixed'), at);
    const v = Number(w); if (w === '' || Number.isNaN(v)) throw new Fail(this.tr('argument.pos.missing.double'), at);
    return centre && !w.includes('.') ? v + 0.5 : v;
  }
  private vec3(r: Reader): [number, number, number] { const p = this.game.player; return [this.coord(r, p.x, true), this.coord(r, p.y, false), this.coord(r, p.z, true)]; }
  private blockPos(r: Reader): [number, number, number] {
    const p = this.game.player, at = r.pos; if (r.done) throw new Fail(this.tr('argument.pos.missing.int'), at);
    return [Math.floor(this.coord(r, p.x, false)), Math.floor(this.coord(r, p.y, false)), Math.floor(this.coord(r, p.z, false))];
  }
  /** an entity selector: @s @p @a @r (the player), @e with an optional [type=...], or the player's name */
  private targets(r: Reader, playersOnly: boolean): { player: boolean; mobs: import('./mobs/entity').Mob[]; items: import('./entities').ItemEntity[]; count: number } {
    const at = r.pos, w = this.need(r), g = this.game;
    const none = { player: false, mobs: [], items: [], count: 0 };
    if (w === '@s' || w === '@p' || w === '@a' || w === '@r' || w === this.playerName) return { ...none, player: true, count: 1 };
    const m = /^@e(?:\[(.*)\])?$/.exec(w);
    if (!m) throw new Fail(w.startsWith('@') ? this.tr('argument.entity.selector.unknown', w) : this.tr(playersOnly ? 'argument.entity.notfound.player' : 'argument.entity.notfound.entity'), at);
    if (playersOnly) return { ...none, player: true, count: 1 };
    let type: string | null = null, not = false, limit = Infinity;
    for (const opt of (m[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
      const [k, v] = opt.split('=').map((s) => s.trim());
      if (k === 'type' && v) { not = v.startsWith('!'); type = short(not ? v.slice(1) : v); if (type !== 'player' && type !== 'item' && !g.mobs.types().includes(type)) throw new Fail(this.tr('argument.entity.options.type.invalid', v), at); }
      else if (k === 'limit' && /^\d+$/.test(v ?? '')) limit = +v;
      else throw new Fail(this.tr('argument.entity.options.unknown', k), at);
    }
    const want = (t: string) => type === null || (t === type) !== not;
    const mobs = g.mobs.list.filter((mob) => mob.alive && want(mob.def.type)), items = want('item') ? g.survival.entities.items.slice() : [];
    const player = want('player') && !g.survival.dead;
    let left = limit; const take = <T>(l: T[]): T[] => { const o = l.slice(0, Math.max(0, left)); left -= o.length; return o; };
    const p = player && left-- > 0, mm = take(mobs), ii = take(items), count = (p ? 1 : 0) + mm.length + ii.length;
    if (count === 0) throw new Fail(this.tr('argument.entity.notfound.entity'), -1);
    return { player: p, mobs: mm, items: ii, count };
  }
  /** an item id (ItemArgument) */
  /** the components written after an item id, [enchantments={sharpness:5},damage=10] (the ones this port keeps) */
  private comps = '';
  private applyComponents(st: ItemStack) {
    const c = this.comps; if (!c) return;
    const map = (name: string) => { const m = new RegExp('(?:minecraft:)?' + name + '=\\{([^}]*)\\}').exec(c); if (!m) return undefined; const o: Record<string, number> = {}; for (const kv of m[1].split(',')) { const [k, v] = kv.split(':').length > 2 ? [kv.split(':').slice(0, 2).join(':'), kv.split(':')[2]] : kv.split(':'); if (k && v) o[short(k.trim().replace(/^["']|["']$/g, ''))] = parseInt(v, 10); } return o; };
    const e = map('enchantments'), se = map('stored_enchantments'), d = /(?:minecraft:)?damage=(\d+)/.exec(c), n = /(?:minecraft:)?custom_name=["']([^"']*)["']/.exec(c);
    if (e) st.ench = e; if (se) st.stored = se; if (d) st.damage = +d[1]; if (n) st.name = n[1];
  }
  private item(r: Reader): string {
    const at = r.pos, w = this.need(r), id = short(w.replace(/[[{].*$/, ''));
    this.comps = w.slice(w.replace(/[[{].*$/, '').length);
    if (w.startsWith('#')) throw new Fail(this.tr('argument.item.tag.disallowed'), at);
    if (!this.game.assets.items?.[id] || id === 'air') throw new Fail(this.tr('argument.item.id.invalid', 'minecraft:' + id), at);
    return id;
  }
  /** a block state: name[prop=value,...] (BlockStateParser) */
  private block(r: Reader): number {
    const at = r.pos, w = this.need(r), m = /^([a-z0-9_.:\/-]+)(?:\[(.*)\])?$/.exec(w), b = this.game.blocks;
    if (w.startsWith('#')) throw new Fail(this.tr('argument.block.tag.disallowed'), at);
    if (!m) { if (/\[[^\]]*$/.test(w)) throw new Fail(this.tr('argument.block.property.unclosed'), at); throw new Fail(this.tr('argument.block.id.invalid', w), at); }
    const name = short(m[1]); if (!b.has(name)) throw new Fail(this.tr('argument.block.id.invalid', 'minecraft:' + name), at);
    let s = b.id(name); const seen = new Set<string>();
    for (const part of (m[2] ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
      const [k, v] = part.split('=').map((x) => x.trim());
      if (!b.hasProp(s, k)) throw new Fail(this.tr('argument.block.property.unknown', 'minecraft:' + name, k), at);
      if (seen.has(k)) throw new Fail(this.tr('argument.block.property.duplicate', k, 'minecraft:' + name), at);
      if (v === undefined || v === '') throw new Fail(this.tr('argument.block.property.novalue', k, 'minecraft:' + name), at);
      const values = b.props[b.stateBlock[s]].find((p) => p[0] === k)![1];
      if (!values.includes(v)) throw new Fail(this.tr('argument.block.property.invalid', 'minecraft:' + name, v, k), at);
      s = b.with(s, k, v); seen.add(k);
    }
    return s;
  }
  /** BlockPredicateArgument: a block with the properties it must have, or a #tag of blocks */
  private blockPredicate(r: Reader): (s: number) => boolean {
    const at = r.pos, w = this.need(r), b = this.game.blocks, m = /^(#?)([a-z0-9_.:\/-]+)(?:\[(.*)\])?$/.exec(w);
    if (!m) throw new Fail(this.tr('argument.block.id.invalid', w), at);
    const id = m[2].includes(':') ? m[2] : 'minecraft:' + m[2], props = (m[3] ?? '').split(',').map((x) => x.split('=').map((y) => y.trim())).filter((p) => p[0]);
    let blocks: Set<number>;
    if (m[1]) {
      const tag = this.game.worldgen.blockTags?.[id] as string[] | undefined;
      if (!tag) throw new Fail(this.tr('arguments.block.tag.unknown', id), at);
      blocks = new Set(tag.filter((n) => b.has(short(n))).map((n) => b.block(short(n))));
    } else {
      if (!id.startsWith('minecraft:') || !b.has(short(id))) throw new Fail(this.tr('argument.block.id.invalid', id), at);
      const blk = b.block(short(id)), names = b.props[blk];
      for (const [k, v] of props) {
        const p = names.find((q) => q[0] === k);
        if (!p) throw new Fail(this.tr('argument.block.property.unknown', id, k), at);
        if (!p[1].includes(v)) throw new Fail(this.tr('argument.block.property.invalid', id, v, k), at);
      }
      blocks = new Set([blk]);
    }
    return (s) => blocks.has(b.stateBlock[s]) && props.every(([k, v]) => !b.hasProp(s, k) || b.get(s, k) === v);
  }
  /**
   * BlockInput.place for /setblock and /fill: the state takes the shape its neighbours ask for (unless strict), is set
   * without block updates, and the neighbours hear of it afterwards (Level.updateNeighboursOnBlockSet)
   */
  private place(x: number, y: number, z: number, state: number, strict: boolean): boolean {
    const sim = this.game.sim, info = this.game.info;
    let st = state;
    if (!strict) { st = sim.shapes.fromNeighbours(state, x, y, z, sim, sim, sim.random); if (info.flags[st] & F.AIR) st = state; }
    if (!sim.setBlock(x, y, z, st, strict ? 2 | 16 : 2)) return false;
    if (!strict) sim.updateNeighborsAt(x, y, z, sim.blocks.stateBlock[st]);
    return true;
  }
  private itemLabel(id: string): string { return '[' + this.game.itemName(id) + ']'; }
  private mobName(type: string): string { return this.tr('entity.minecraft.' + type); }

  // ---------------- the commands
  private table = {
    help(this: Commands, r: Reader) {
      r.rest();
      if (this.game.rules.sendCommandFeedback) for (const n of Object.keys(this.table).filter((k) => this.allowed(k)).sort()) this.game.chat('/' + n);
    },
    me(this: Commands, r: Reader) { const m = r.rest().trim(); if (!m) throw new Fail(this.tr('command.unknown.command'), r.pos); this.game.chatHud.add(this.tr('chat.type.emote', this.playerName, m), false); },
    say(this: Commands, r: Reader) { const m = r.rest().trim(); if (!m) throw new Fail(this.tr('command.unknown.command'), r.pos); this.game.chatHud.add(this.tr('chat.type.announcement', this.playerName, m), false); },
    seed(this: Commands) { this.ok('commands.seed.success', '[§a' + (this.game.save_?.seed ?? '') + '§r]'); },
    /**
     * LocateCommand.locateStructure: the nearest start of a structure (or of any in a #tag), searched by the generator 100
     * grid cells out; the answer names the block where it starts (the y left as ~) and how far it is across the ground
     */
    locate(this: Commands, r: Reader) {
      const at = r.pos, kind = this.need(r);
      if (kind !== 'structure') throw new Fail(this.tr('command.unknown.argument'), at);
      const at2 = r.pos, arg = this.need(r), g = this.game, tag = arg.startsWith('#'), id = (tag ? arg.slice(1) : arg).includes(':') ? (tag ? arg.slice(1) : arg) : 'minecraft:' + (tag ? arg.slice(1) : arg);
      const ids: string[] = tag ? g.worldgen.structureTags?.[id] ?? [] : [id], printable = (tag ? '#' : '') + id;
      if (tag && !g.worldgen.structureTags?.[id]) throw new Fail(this.tr('commands.locate.structure.invalid', printable), at2);
      const p = g.player, bx = Math.floor(p.x), by = Math.floor(p.y), bz = Math.floor(p.z), w0 = g.world;
      void g.world.ask({ type: 'locateStructure', ids, x: bx, y: by, z: bz }).then((res) => {
        if (g.world !== w0) return;
        if (res?.unknown) { g.chat('§c' + this.tr('commands.locate.structure.invalid', printable)); return; }
        const pos = res?.pos as [number, number, number, string] | null;
        if (!pos) { g.chat('§c' + this.tr('commands.locate.structure.not_found', printable)); return; }
        const name = tag ? `${printable} (${pos[3]})` : id, f = Math.fround, dx = f(pos[0] - bx), dz = f(pos[2] - bz);
        this.ok('commands.locate.structure.success', name, '§a[' + this.tr('chat.coordinates', pos[0], '~', pos[2]) + ']§r', Math.floor(f(Math.sqrt(f(f(dx * dx) + f(dz * dz))))));
      });
    },
    gamemode(this: Commands, r: Reader) {
      const at = r.pos, w = this.need(r);
      if (!GAME_MODES.includes(w as GameMode)) throw new Fail(this.tr('argument.gamemode.invalid', w), at);
      if (!r.done) this.targets(r, true);
      this.game.setGameMode(w as GameMode);
    },
    time(this: Commands, r: Reader) {
      const g = this.game, sub = this.need(r), clock = 'minecraft:overworld';
      if (sub === 'set') {
        const at = r.pos, w = r.done ? '' : r.text.slice(r.pos).split(' ')[0];
        if (/^-?\d/.test(w)) {
          const t = this.time(r);
          if (g.dayTime === t) throw new Fail(this.tr('commands.time.set.already_at_time', clock, t));
          g.dayTime = t; this.ok('commands.time.set.absolute', clock, t);
        } else {
          const name = short(this.need(r)), ticks = MARKERS[name];
          if (ticks === undefined) throw new Fail(this.tr('commands.time.no_time_marker_found', 'minecraft:' + name, clock), at);
          // ClockTimeMarker.resolveTimeToMoveTo: on to the next time of day with that name
          const cur = ((g.dayTime % 24000) + 24000) % 24000;
          if (cur === ticks) throw new Fail(this.tr('commands.time.set.already_at_time_marker', clock, 'minecraft:' + name));
          g.dayTime += (ticks - cur + 24000) % 24000;
          this.ok('commands.time.set.time_marker', clock, 'minecraft:' + name);
        }
      } else if (sub === 'add') { g.dayTime = Math.max(g.dayTime + this.time(r, -2147483648), 0); this.ok('commands.time.set.absolute', clock, g.dayTime); }
      else if (sub === 'query') {
        const what = this.need(r);
        if (what === 'gametime') this.ok('commands.time.query.gametime', g.gameTime);
        else if (what === 'time') this.ok('commands.time.query.absolute', clock, g.dayTime);
        else {
          // queryTimelineTicks / queryTimelineRepetitions: where the clock is in the timeline's period, or how many have gone
          const id = what.includes(':') ? what : 'minecraft:' + what, tl = g.worldgen.timelines?.[id] as { period_ticks?: number } | undefined;
          if (!tl) throw new Fail(this.tr('argument.resource.not_found', id, 'minecraft:timeline'), r.pos - what.length);
          const p = tl.period_ticks ?? 0;
          if (r.done) this.ok('commands.time.query.timeline', id, p ? ((g.dayTime % p) + p) % p : g.dayTime);
          else { const at2 = r.pos; if (this.need(r) !== 'repetition') throw new Fail(this.tr('command.unknown.argument'), at2); this.ok('commands.time.query.timeline.repetitions', id, p ? Math.floor(g.dayTime / p) : 0); }
        }
      } else if (sub === 'pause' || sub === 'resume') {
        const pause = sub === 'pause';
        if (g.rules.clockPaused === pause) throw new Fail(this.tr(pause ? 'commands.time.pause.already_paused' : 'commands.time.pause.already_running', clock));
        g.rules.clockPaused = pause; this.ok(pause ? 'commands.time.pause' : 'commands.time.resume', clock);
      } else throw new Fail(this.tr('command.unknown.argument'), 5);
    },
    // WeatherCommand: clear for a while, or rain or thunder for a while (a random length unless one is given)
    weather(this: Commands, r: Reader) {
      const g = this.game, kind = this.need(r), dur = (d: [number, number]) => (r.done ? sample(d) : this.time(r, 1));
      if (kind === 'clear') { g.weather.set(dur(RAIN_DELAY), 0, false, false); this.ok('commands.weather.set.clear'); }
      else if (kind === 'rain') { g.weather.set(0, dur(RAIN_DURATION), true, false); this.ok('commands.weather.set.rain'); }
      else if (kind === 'thunder') { g.weather.set(0, dur(THUNDER_DURATION), true, true); this.ok('commands.weather.set.thunder'); }
      else throw new Fail(this.tr('command.unknown.argument'), r.pos);
    },
    /** DifficultyCommand: the difficulty of the world, or a new one (even where it is locked) */
    difficulty(this: Commands, r: Reader) {
      const g = this.game, names = ['peaceful', 'easy', 'normal', 'hard'], label = (d: number) => this.tr('options.difficulty.' + names[d]);
      if (r.done) { this.ok('commands.difficulty.query', label(g.difficulty)); return; }
      const at = r.pos, d = names.indexOf(this.need(r));
      if (d < 0) throw new Fail(this.tr('command.unknown.argument'), at);
      if (g.difficulty === d) throw new Fail(this.tr('commands.difficulty.failure', label(d)));
      g.setDifficulty(d, true);
      this.ok('commands.difficulty.success', label(d));
    },
    /** EnchantCommand: an enchantment on the item in the player's main hand */
    enchant(this: Commands, r: Reader) {
      this.targets(r, true);
      const at = r.pos, name = short(this.need(r)), sv = this.game.survival, E = sv.ench;
      if (!E.defs[name]) throw new Fail(this.tr('argument.resource.not_found', 'minecraft:' + name, 'minecraft:enchantment'), at);
      const level = r.done ? 1 : this.int(r, 0);
      if (level > E.maxLevel(name)) throw new Fail(this.tr('commands.enchant.failed.level', level, E.maxLevel(name)));
      const held = sv.inv.held;
      if (!held) throw new Fail(this.tr('commands.enchant.failed.itemless', this.playerName));
      if (!E.supports(name, held.id) || Object.keys(held.ench ?? {}).some((o) => o !== name && !E.compatible(o, name))) throw new Fail(this.tr('commands.enchant.failed.incompatible', this.itemLabel(held.id)));
      E.enchant(held, name, level); if (held.ench) held.ench[name] = level;
      this.ok('commands.enchant.success.single', this.tr(E.name(name)) + (level !== 1 || E.maxLevel(name) !== 1 ? ' ' + this.tr('enchantment.level.' + level) : ''), this.playerName);
    },
    give(this: Commands, r: Reader) {
      this.targets(r, true);
      const id = this.item(r), count = r.done ? 1 : this.int(r, 1), g = this.game, sv = g.survival, max = sv.items.maxStack(id);
      if (count > max * 100) throw new Fail(this.tr('commands.give.failed.toomanyitems', max * 100, this.itemLabel(id)));
      // GiveCommand: stack by stack into the inventory; what does not fit is dropped at the player's feet
      for (let left = count; left > 0;) {
        const n = Math.min(max, left), st: ItemStack = { id, count: n }; left -= n;
        this.applyComponents(st);
        const before = st.count;
        sv.inv.add(st);
        if (st.count === 0 || st.count < before) g.sounds.play('entity.item.pickup', 0.2, ((Math.random() - Math.random()) * 0.7 + 1) * 2, [g.player.x, g.player.y, g.player.z]);
        if (st.count > 0) sv.entities.spawn(g.player.x, g.player.y + g.player.eyeHeight - 0.3, g.player.z, st, 0, 0, 0, 0);
      }
      this.ok('commands.give.success.single', count, this.itemLabel(id), this.playerName);
    },
    teleport(this: Commands, r: Reader) {
      const g = this.game, p = g.player, save = r.pos, first = r.done ? '' : r.text.slice(r.pos).split(' ')[0];
      // /tp <location>, or /tp <targets> <location>
      if (/^[@A-Za-z]/.test(first)) { const t = this.targets(r, false); if (!t.player || t.count !== 1) { r.pos = save; throw new Fail(this.tr('command.unknown.argument'), save); } }
      const [x, y, z] = this.vec3(r);
      let yaw = p.yaw, pitch = p.pitch;
      if (!r.done) { yaw = this.coord(r, p.yaw, false); pitch = this.coord(r, p.pitch, false); }
      if (Math.abs(x) > 3.0e7 || Math.abs(z) > 3.0e7 || y < -2.0e7 || y > 2.0e7) throw new Fail(this.tr('commands.teleport.invalidPosition'));
      g.teleport(x, y, z, yaw, pitch);
      // TeleportCommand.formatDouble: "%f", six decimals
      this.ok('commands.teleport.success.location.single', this.playerName, x.toFixed(6), y.toFixed(6), z.toFixed(6));
    },
    tp(this: Commands, r: Reader) { this.table.teleport.call(this, r); },
    // EffectCommands: effect give <targets> <effect> [seconds|infinite] [amplifier] [hideParticles], effect clear [targets] [effect]
    effect(this: Commands, r: Reader) {
      const g = this.game, sub = this.need(r);
      if (sub === 'give') {
        const t = this.targets(r, false), at = r.pos, id = short(this.need(r));
        if (!EFFECTS[id]) throw new Fail(this.tr('argument.resource.not_found', id, 'minecraft:mob_effect'), at);
        let dur = INSTANT_EFFECTS.has(id) ? 1 : 600, amp = 0, hide = false;
        if (!r.done) { const w = this.need(r); dur = w === 'infinite' ? -1 : INSTANT_EFFECTS.has(id) ? +w : +w * 20; }
        if (!r.done) amp = this.int(r, 0, 255);
        if (!r.done) hide = this.need(r) === 'true';
        let n = 0; const e = { id, dur, amp, particles: !hide };
        for (const m of t.mobs) if (m.effects.add({ ...e })) n++;
        if (t.player && g.survival.effects.add({ ...e })) n++;
        if (!n) throw new Fail(this.tr('commands.effect.give.failed'));
        const name = this.tr('effect.minecraft.' + id);
        if (t.count === 1) this.ok('commands.effect.give.success.single', name, t.player ? this.playerName : this.mobName(t.mobs[0].def.type)); else this.ok('commands.effect.give.success.multiple', name, n);
      } else if (sub === 'clear') {
        const t = r.done ? { player: true, mobs: [], items: [], count: 1 } : this.targets(r, false), id = r.done ? null : short(this.need(r));
        let n = 0;
        const clear = (h: import('./effects').EffectHolder) => { if (id ? h.has(id) : h.list.size) { if (id) h.remove(id); else h.clear(); n++; } };
        for (const m of t.mobs) clear(m.effects);
        if (t.player) clear(g.survival.effects);
        if (!n) throw new Fail(this.tr(id ? 'commands.effect.clear.specific.failed' : 'commands.effect.clear.everything.failed'));
        const who = t.player ? this.playerName : t.mobs.length ? this.mobName(t.mobs[0].def.type) : '';
        if (id) this.ok(t.count === 1 ? 'commands.effect.clear.specific.success.single' : 'commands.effect.clear.specific.success.multiple', this.tr('effect.minecraft.' + id), t.count === 1 ? who : n);
        else this.ok(t.count === 1 ? 'commands.effect.clear.everything.success.single' : 'commands.effect.clear.everything.success.multiple', t.count === 1 ? who : n);
      } else throw new Fail(this.tr('command.unknown.argument'), r.pos);
    },
    kill(this: Commands, r: Reader) {
      const g = this.game, t = r.done ? { player: true, mobs: [], items: [], count: 1 } : this.targets(r, false);
      let single = '';
      for (const m of t.mobs) { single = this.mobName(m.def.type); m.hurt('generic_kill', 3.4e38); }
      for (const it of t.items) { single = g.itemName(it.stack.id); g.survival.entities.remove(it); }
      if (t.player) { single = this.playerName; g.survival.kill(); }
      if (t.count === 1) this.ok('commands.kill.success.single', single); else this.ok('commands.kill.success.multiple', t.count);
    },
    summon(this: Commands, r: Reader) {
      const g = this.game, at = r.pos, type = short(this.need(r));
      // a bolt of lightning is an entity too
      if (type === 'lightning_bolt') {
        const [x, y, z] = r.done ? [g.player.x, g.player.y, g.player.z] : this.vec3(r); r.rest();
        g.weather.strike(x, y, z); this.ok('commands.summon.success', this.mobName(type)); return;
      }
      // EntityType.END_CRYSTAL: not a mob, but it can be summoned (with its base)
      if (type === 'end_crystal') {
        const [x, y, z] = r.done ? [g.player.x, g.player.y, g.player.z] : this.vec3(r); r.rest();
        g.endFight.add(x, y, z, true); this.ok('commands.summon.success', this.mobName(type)); return;
      }
      // boats and rafts (the turn they are summoned with is none)
      if (boatKind(type)) {
        const [x, y, z] = r.done ? [g.player.x, g.player.y, g.player.z] : this.vec3(r); r.rest();
        if (Math.abs(x) > 3.0e7 || Math.abs(z) > 3.0e7 || y < -2.0e7 || y > 2.0e7) throw new Fail(this.tr('commands.summon.invalidPosition'));
        g.boats.boats.add(type, x, y, z); this.ok('commands.summon.success', this.mobName(type)); return;
      }
      if (!g.mobs.types().includes(type)) throw new Fail(/^[a-z0-9_.:\/-]+$/.test(type) ? this.tr('commands.summon.failed') : this.tr('argument.id.invalid'), at);
      const [x, y, z] = r.done ? [g.player.x, g.player.y, g.player.z] : this.vec3(r);
      // the entity's data, as SNBT (CompoundTagArgument)
      const at2 = r.pos, text = r.rest(), lead = text.length - text.trimStart().length;
      let nbt: Record<string, unknown> | null = null;
      if (text.trim()) {
        if (text.trim()[0] !== '{') throw new Fail(this.tr('argument.nbt.expected.compound'), at2 + lead);
        try { nbt = parseCompound(text); } catch (e) { throw new Fail(e instanceof SnbtError ? e.message : String(e), at2 + (e instanceof SnbtError ? e.pos : 0)); }
      }
      if (Math.abs(x) > 3.0e7 || Math.abs(z) > 3.0e7 || y < -2.0e7 || y > 2.0e7) throw new Fail(this.tr('commands.summon.invalidPosition'));
      if (!g.mobs.canSpawnType(type)) throw new Fail(this.tr('commands.summon.failed.peaceful'));
      // SummonCommand.createEntity: facing south unless the data turns it; finalizeSpawn (its gear, its kind) only without data
      if (!g.mobs.spawn(type, x, y, z, false, 0, undefined, 'command', nbt ?? undefined, !nbt)) throw new Fail(this.tr('commands.summon.failed'));
      this.ok('commands.summon.success', this.mobName(type));
    },
    clear(this: Commands, r: Reader) {
      const g = this.game, sv = g.survival;
      if (!r.done) this.targets(r, true);
      // (an item, or a #tag of items: ItemPredicateArgument)
      let ids: Set<string> | null = null;
      if (!r.done && r.text[r.pos] === '#') {
        const at = r.pos, w = this.need(r), tag = short(w.slice(1)), list = sv.gameData.itemTags?.[tag] as string[] | undefined;
        if (!list) throw new Fail(this.tr('arguments.item.tag.unknown', w.slice(1).includes(':') ? w.slice(1) : 'minecraft:' + w.slice(1)), at);
        ids = new Set(list.map(short));
      } else if (!r.done) ids = new Set([this.item(r)]);
      const max = r.done ? -1 : this.int(r, 0);
      let n = 0;
      for (let i = 0; i < sv.inv.items.length; i++) {
        const s = sv.inv.items[i]; if (!s || (ids && !ids.has(s.id))) continue;
        if (max === 0) { n += s.count; continue; }
        const take = max < 0 ? s.count : Math.min(s.count, max - n); n += take; s.count -= take; if (s.count <= 0) sv.inv.items[i] = null;
        if (max > 0 && n >= max) break;
      }
      if (n === 0) throw new Fail(this.tr('clear.failed.single', this.playerName));
      this.ok(max === 0 ? 'commands.clear.test.single' : 'commands.clear.success.single', n, this.playerName);
    },
    setblock(this: Commands, r: Reader) {
      const g = this.game, [x, y, z] = this.blockPos(r), state = this.block(r), mode = r.done ? 'replace' : this.need(r);
      if (!['replace', 'destroy', 'keep', 'strict'].includes(mode)) throw new Fail(this.tr('command.unknown.argument'), r.pos - mode.length);
      if (y < -64 || y >= 320) throw new Fail(this.tr('argument.pos.outofworld'));
      if (!g.world.isLoaded(x, z)) throw new Fail(this.tr('argument.pos.unloaded'));
      if (mode === 'keep' && !(g.info.flags[g.world.getState(x, y, z)] & F.AIR)) throw new Fail(this.tr('commands.setblock.failed'));
      if (mode === 'destroy') g.sim.destroyBlock(x, y, z, true);
      if (!this.place(x, y, z, state, mode === 'strict') && mode !== 'destroy') throw new Fail(this.tr('commands.setblock.failed'));
      this.ok('commands.setblock.success', x, y, z);
    },
    fill(this: Commands, r: Reader) {
      const g = this.game, a = this.blockPos(r), b = this.blockPos(r), state = this.block(r);
      let mode = r.done ? 'replace' : this.need(r), filter: ((s: number) => boolean) | null = null;
      if (!['replace', 'destroy', 'keep', 'hollow', 'outline', 'strict'].includes(mode)) throw new Fail(this.tr('command.unknown.argument'), r.pos - mode.length);
      // replace <filter> [destroy|hollow|outline|strict]: only the blocks the filter takes
      if (mode === 'replace' && !r.done) {
        filter = this.blockPredicate(r);
        if (!r.done) { const at = r.pos; mode = this.need(r); if (!['destroy', 'hollow', 'outline', 'strict'].includes(mode)) throw new Fail(this.tr('command.unknown.argument'), at); }
      }
      const lo = [0, 1, 2].map((i) => Math.min(a[i], b[i])), hi = [0, 1, 2].map((i) => Math.max(a[i], b[i]));
      const volume = (hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1);
      // (the game rule max_block_modifications)
      const limit = g.rules.maxBlockModifications;
      if (volume > limit) throw new Fail(this.tr('commands.fill.toobig', limit, volume));
      if (lo[1] < -64 || hi[1] >= 320) throw new Fail(this.tr('argument.pos.outofworld'));
      for (let cx = lo[0] >> 4; cx <= hi[0] >> 4; cx++) for (let cz = lo[2] >> 4; cz <= hi[2] >> 4; cz++) if (!g.world.isLoaded(cx * 16, cz * 16)) throw new Fail(this.tr('argument.pos.unloaded'));
      let n = 0;
      for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
        const edge = x === lo[0] || x === hi[0] || y === lo[1] || y === hi[1] || z === lo[2] || z === hi[2];
        let st = state;
        if (filter && !filter(g.world.getState(x, y, z))) continue;
        if (mode === 'outline' && !edge) continue;
        if (mode === 'hollow' && !edge) st = 0;
        if (mode === 'keep' && !(g.info.flags[g.world.getState(x, y, z)] & F.AIR)) continue;
        if (mode === 'destroy') g.sim.destroyBlock(x, y, z, true);
        if (this.place(x, y, z, st, mode === 'strict')) n++;
      }
      if (n === 0) throw new Fail(this.tr('commands.fill.failed'));
      this.ok('commands.fill.success', n);
    },
    /**
     * AdvancementCommands: grant or revoke every advancement (no toasts then), one (or one criterion of it), or one with the
     * advancements after it (from), before it (until) or both (through)
     */
    advancement(this: Commands, r: Reader) {
      const at = r.pos, action = this.need(r), adv = this.game.advancements;
      if (action !== 'grant' && action !== 'revoke') throw new Fail(this.tr('command.unknown.argument'), at);
      this.targets(r, true);
      const at2 = r.pos, mode = this.need(r), grant = action === 'grant', who = this.playerName;
      const one = (n: AdvNode): boolean => {
        const p = adv.progressOf(n);
        if (grant) { if (p.isDone()) return false; for (const c of [...p.crit.keys()]) if (!p.done(c)) adv.award(n, c); return true; }
        if (!p.hasProgress()) return false;
        for (const c of [...p.crit.keys()]) if (p.done(c)) adv.revoke(n, c);
        return true;
      };
      const perform = (nodes: AdvNode[], show: boolean) => {
        // Action.perform: without the toasts, what was already due shows first and what this did shows without them
        if (!show) adv.flush(true);
        let count = 0; for (const n of nodes) if (one(n)) count++;
        if (!show) adv.flush(false);
        if (nodes.length === 1) {
          if (!count) throw new Fail(this.tr(`commands.advancement.${action}.one.to.one.failure`, adv.nameOf(nodes[0], '\u00a7r\u00a7c'), who));
          this.ok(`commands.advancement.${action}.one.to.one.success`, adv.nameOf(nodes[0]), who);
        } else {
          if (!count) throw new Fail(this.tr(`commands.advancement.${action}.many.to.one.failure`, nodes.length, who));
          this.ok(`commands.advancement.${action}.many.to.one.success`, nodes.length, who);
        }
      };
      if (mode === 'everything') { perform([...adv.nodes.values()], !grant); return; }
      if (!['only', 'from', 'through', 'until'].includes(mode)) throw new Fail(this.tr('command.unknown.argument'), at2);
      const at3 = r.pos, id = short(this.need(r)), node = adv.nodes.get(id);
      if (!node) throw new Fail(this.tr('advancement.advancementNotFound', id.includes(':') ? id : 'minecraft:' + id), at3);
      if (mode === 'only' && !r.done) {
        // performCriterion: one criterion of the advancement
        const crit = short(r.rest().trim());
        if (!(crit in node.criteria)) throw new Fail(this.tr('commands.advancement.criterionNotFound', adv.nameOf(node, '\u00a7r\u00a7c'), crit));
        if (!(grant ? adv.award(node, crit) : adv.revoke(node, crit))) throw new Fail(this.tr(`commands.advancement.${action}.criterion.to.one.failure`, crit, adv.nameOf(node, '\u00a7r\u00a7c'), who));
        this.ok(`commands.advancement.${action}.criterion.to.one.success`, crit, adv.nameOf(node), who);
        return;
      }
      // getAdvancements: the parents up to the root, the advancement, then all after it
      const nodes: AdvNode[] = [];
      if (mode === 'through' || mode === 'until') for (let p = node.parent; p; p = p.parent) nodes.push(p);
      nodes.push(node);
      const kids = (n: AdvNode) => { for (const c of n.children) { nodes.push(c); kids(c); } };
      if (mode === 'from' || mode === 'through') kids(node);
      perform(nodes, true);
    },
    /** RecipeCommand: give or take one recipe, or every recipe that can be learned (*); counts what the recipe book gained or lost */
    recipe(this: Commands, r: Reader) {
      const at = r.pos, action = this.need(r), g = this.game;
      if (action !== 'give' && action !== 'take') throw new Fail(this.tr('command.unknown.argument'), at);
      this.targets(r, true);
      const at2 = r.pos, what = this.need(r), all = g.survival.gameData.recipes ?? {}, recipes = g.survival.recipes;
      let ids: string[];
      if (what === '*') ids = Object.keys(all).sort().filter((id) => !recipes.isSpecial(id));
      else {
        const id = short(what);
        if (!all[id] || recipes.isSpecial(id)) throw new Fail(this.tr('recipe.notFound', what.includes(':') ? what : 'minecraft:' + what), at2);
        ids = [id];
      }
      const n = action === 'give' ? g.advancements.awardRecipes(ids) : g.advancements.resetRecipes(ids);
      if (!n) throw new Fail(this.tr(`commands.recipe.${action}.failed`));
      this.ok(`commands.recipe.${action}.success.single`, n, this.playerName);
    },
    /** GameRuleCommand: a rule by its id (with or without the namespace), its value shown or set */
    gamerule(this: Commands, r: Reader) {
      const at = r.pos, word = this.need(r), g = this.game;
      const rule = AVAILABLE_RULES.find((x) => x.id === word || 'minecraft:' + x.id === word);
      if (!rule) throw new Fail(this.tr('command.unknown.argument'), at);
      if (r.done) { this.ok('commands.gamerule.query', rule.id, serializeRule(getRule(g, rule.id))); return; }
      const vat = r.pos, w = this.need(r), parsed = parseRule(rule, w, (k, ...a) => this.tr(k, ...a));
      if (parsed.error !== undefined) throw new Fail(parsed.error, vat);
      const v = parsed.value!;
      if (getRule(g, rule.id) === v) throw new Fail(this.tr('commands.gamerule.not_set', rule.id, serializeRule(v)));
      setRule(g, rule.id, v); g.saveRules();
      this.ok('commands.gamerule.set', rule.id, serializeRule(v));
    },
    experience(this: Commands, r: Reader) {
      const sv = this.game.survival, sub = this.need(r);
      if (sub === 'query') { this.targets(r, true); const what = this.need(r); if (what !== 'levels' && what !== 'points') throw new Fail(this.tr('command.unknown.argument'), r.pos - what.length); this.ok('commands.experience.query.' + what, this.playerName, what === 'levels' ? sv.xpLevel : Math.round(sv.xpProgress * sv.xpForLevel())); return; }
      if (sub !== 'add' && sub !== 'set') throw new Fail(this.tr('command.unknown.argument'), 0);
      this.targets(r, true);
      const amount = this.int(r, sub === 'set' ? 0 : -2147483648), unit = r.done ? 'points' : this.need(r);
      if (unit !== 'levels' && unit !== 'points') throw new Fail(this.tr('command.unknown.argument'), r.pos - unit.length);
      if (sub === 'add') { if (unit === 'levels') sv.addLevels(amount); else sv.addPoints(amount); }
      else if (unit === 'levels') sv.setLevels(amount);
      else { if (amount > sv.xpForLevel()) throw new Fail(this.tr('commands.experience.set.points.invalid')); sv.setPoints(amount); }
      this.ok(`commands.experience.${sub}.${unit}.success.single`, amount, this.playerName);
    },
    xp(this: Commands, r: Reader) { this.table.experience.call(this, r); },
    spawnpoint(this: Commands, r: Reader) {
      const g = this.game, p = g.player;
      if (!r.done) this.targets(r, true);
      const [x, y, z] = r.done ? [Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)] : this.blockPos(r);
      // (a rotation after the position: the yaw and pitch, ~ from the player's)
      const [yaw, pitch] = r.done ? [p.yaw, p.pitch] : [this.coord(r, p.yaw, false), this.coord(r, p.pitch, false)];
      g.sleep.setRespawn(x, y, z, yaw);
      this.ok('commands.spawnpoint.success.single', x, y, z, yaw.toFixed(1), pitch.toFixed(1), 'minecraft:overworld', this.playerName);
    },
    setworldspawn(this: Commands, r: Reader) {
      const g = this.game, p = g.player, [x, y, z] = r.done ? [Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)] : this.blockPos(r);
      const [yaw, pitch] = r.done ? [0, 0] : [this.coord(r, p.yaw, false), this.coord(r, p.pitch, false)];
      g.worldSpawn = [x, y, z];
      this.ok('commands.setworldspawn.success', x, y, z, yaw.toFixed(1), pitch.toFixed(1), 'minecraft:overworld');
    },
  };
}
