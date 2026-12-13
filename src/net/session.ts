// A session on a server (ClientPacketListener): the play phase's packets applied to the game, which runs as a client
// while it lasts (Game.remote): the server's chunks, blocks, time, weather, chat and the player's own state come in;
// the player's movement, chat and actions go out.
import { PARROT_VARIANTS } from '../game/mobs/parrot';
import { isHidden } from '../ui/social';
import type { Game } from '../engine/game';
import type { Connection } from './connection';
import type { ServerPacks } from './packs';
import { SkinLoader, type Skin } from './skins';
import { RecipeReader } from './recipes';
import { RemotePistons } from './pistons';
import type { ServerWaypoint } from '../game/waypoints';
import { BOOK_TYPES, type BookType, type RecipeDisplay, type RemoteBook } from '../game/recipebook';
import { Reader } from './buf';
import { readTag } from './nbt';
import { sinT, cosT } from '../gen/num';
import { readComponent, readTags, textOf, answerCookie, storeCookie, configure, readServerLinks, clientInfoOf, writeClientInfo, readTransfer, type Configured, type Cookies, type ClientInfo, type LoginHooks } from './proto';
import type { ServerAddress } from './address';
import { renderText } from '../game/cmd/text';
import { decorateChat } from '../game/chattypes';
import { blockArray } from '../shared/shared';
import { MIN_Y, HEIGHT } from '../engine/world';
import type { GameMode } from '../game/survival';
import { StackReader, type IdNames } from './items';
import { RemoteEntities, type REntity, type TypeInfo } from './entities';
import type { DataContext } from './entitydata';
import { RemoteContainers } from './containers';
import { RemoteWorld } from './world';
import { levelEvent, globalLevelEvent } from './levelevents';
import { DeathScreen, WinScreen } from '../ui/screens';
import { DialogScreen } from '../ui/dialogscreen';
import { StatsScreen } from '../ui/stats';
import { SystemToast } from '../ui/toasts';
import { nbtJson } from './proto';
import { RemoteRiding } from './riding';
import { RemoteScores } from './scores';
import { readCommands } from './commands';
import { Dispatcher, type Suggestion } from '../game/brigadier';
import { loadBlockEntityData } from '../game/cmd/bedata';
import type { Tag } from '../game/cmd/tag';

/** net.json (tools/java/NetDump): the network ids of the built-in registries, and each entity's data */
export interface NetData { registries: Record<string, string[]>; serializers: string[]; entityData: Record<string, [number, string, number, string][]>; entityTypes?: Record<string, TypeInfo> }
let netData: NetData | null = null;
export async function loadNetData(): Promise<NetData> {
  if (netData) return netData;
  const r = await fetch('net.json');
  if (!r.ok) throw new Error('Multiplayer needs data that setup makes: run npm run setup again');
  return (netData = (await r.json()) as NetData);
}

export interface ServerRef { name: string; host: string; port: number }
const GAME_MODES: GameMode[] = ['survival', 'creative', 'adventure', 'spectator'];
const VOL = 16 * 16 * HEIGHT;

export class RemoteSession {
  playerId = 0;
  dimension = 'minecraft:overworld';
  dimType = 'overworld';
  /** the dimension type's lowest y and height: where the server's sections go in the chunk arrays */
  minY = -64; height = 384;
  chunkRadius = 8; simulationDistance = 8;
  hardcore = false; maxPlayers = 20; enforcesSecureChat = false; reducedDebugInfo = false;
  seaLevel = 63;
  motd: unknown = ''; tabHeader: unknown = ''; tabFooter: unknown = '';
  /** the world is open and the game is taking packets */
  live = false;
  /** the first position came: the player may move (until then the terrain screen stays up) */
  positioned = false;
  /** ServerboundPlayerLoadedPacket went out */
  private loadedSent = false;
  private queue: [string, Uint8Array][] = [];
  private biomeMap: Int16Array = new Int16Array(0);
  private dimTypes: string[] = [];
  /** LocalPlayer.sendPosition: what the server was last told */
  private last = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, onGround: false, collision: false };
  private positionReminder = 0; private lastInput = -1; private wasSprinting = false;
  /** the reason the session ended */
  ended: string | null = null;
  onEnded: (reason: string) => void = () => {};
  /** the names behind registry ids: the server's own registries (from the configuration), else the game's built-in ones */
  readonly ids: IdNames = {
    name: (reg, id) => (this.cfg.registries.get(reg) ?? this.net.registries[reg])?.[id] ?? reg + '#' + id,
    id: (reg, name) => (this.cfg.registries.get(reg) ?? this.net.registries[reg] ?? []).indexOf(name.replace(/^minecraft:/, '')),
  };
  readonly stacks = new StackReader(this.ids, (c) => this.text(c));
  readonly ctx: DataContext = { ids: this.ids, stacks: this.stacks, synced: (reg, id) => this.ids.name(reg, id) };
  /** the server's entities */
  readonly ents: RemoteEntities;
  /** what the player rides (ClientboundSetPassengersPacket with the player among the passengers) */
  readonly ride = new RemoteRiding(this);
  /** the server's scoreboard, into the game's own */
  readonly scores = new RemoteScores(this);
  /** ClientboundCommandsPacket: the server's commands, as the player may use them */
  commands: Dispatcher | null = null;
  /** ServerboundCommandSuggestionPacket's answers awaited, by their id */
  private asked = new Map<number, (start: number, end: number, list: Suggestion[]) => void>(); private askId = 0;
  /** ClientSuggestionProvider.customSuggestion: the server's suggestions for the command as far as the cursor */
  askSuggestions(command: string, done: (start: number, end: number, list: Suggestion[]) => void) {
    const id = ++this.askId; this.asked.clear(); this.asked.set(id, done);
    this.send('command_suggestion', (w) => { w.varInt(id); w.str(command); });
  }
  get riding(): REntity | null { return this.ride.vehicle; }
  /** the server's containers: the inventory and what is open */
  readonly boxes = new RemoteContainers(this);
  /** the sounds, particles, bars and border the server shows */
  readonly fx = new RemoteWorld(this);
  /** the game rule immediate_respawn (ClientboundGameEventPacket.IMMEDIATE_RESPAWN) */
  immediateRespawn = false;
  /** Player.doLimitedCrafting: only the recipes the player knows craft (the recipe book's say) */
  limitedCrafting = false;
  /** LocalPlayer.permissions: the server's operator level for the player (entity events 24 to 28) */
  permissionLevel = 0;

  constructor(readonly g: Game, readonly conn: Connection, readonly cfg: Configured, readonly net: NetData, readonly server: ServerRef, early: [string, Uint8Array][], readonly packs: ServerPacks | null = null) {
    this.queue.push(...early);
    conn.onPacket = (name, r) => {
      // (ClientboundStartConfigurationPacket: the connection goes into the configuration phase as it comes, the world goes when the game gets to it)
      if (name === 'start_configuration') { this.startConfiguration(); return; }
      this.queue.push([name, r.b.subarray(r.o)]);
    };
    conn.onClose = (why) => this.end(why);
    this.dimTypes = cfg.registries.get('dimension_type') ?? [];
    this.serverLinks = cfg.serverLinks ?? [];
    this.ents = new RemoteEntities(this, this.ctx);
    this.pistons = new RemotePistons(g);
    // (what the login sent: the options as they were then)
    this.sentInfo = JSON.stringify(clientInfoOf(g.options));
    g.options.onSave = this.onOptions;
    this.skins = new SkinLoader(g, (uuid, skin) => {
      if (this.ended !== null) return;
      if (uuid === this.cfg.profile.uuid.replace(/-/g, '').toLowerCase()) g.setSelfSkin(skin);
      this.ents.skinReady(uuid, skin);
    });
  }
  /** the players' skins (from their profiles' textures) */
  readonly skins: SkinLoader;
  /** what the configuration phase needs of the game (connect sets it): its settings, the prompts it shows */
  setup: { info: ClientInfo; hooks: LoginHooks } | null = null;
  /** the configuration the server asked for again, under way: the next session's registries and first packets */
  reconfiguration: Promise<{ cfg: Configured; early: [string, Uint8Array][] }> | null = null;
  /** the game hears that this session's world must go for a new configuration (connect sets it) */
  onReconfigure: (next: Promise<{ cfg: Configured; early: [string, Uint8Array][] }>) => void = () => {};
  /** ClientPacketListener.handleConfigurationStart: acknowledged at once, the configuration runs on the same connection */
  private startConfiguration() {
    if (this.reconfiguration || !this.setup) { this.end('The server asked to configure the game again'); return; }
    this.send('configuration_acknowledged'); this.conn.phase = 'configuration';
    const cfg: Configured = { registries: new Map(), registryData: new Map(), tags: new Map(), features: [], profile: this.cfg.profile };
    this.reconfiguration = configure(this.conn, cfg, null, this.setup.hooks, this.cookies).then((early) => ({ cfg, early }));
    this.queue.push(['@reconfigure', new Uint8Array(0)]);
  }
  /** ServerLinks: what the server links to (its bug tracker, guidelines, website...), for the server_links dialog */
  serverLinks: { label: unknown; url: string }[] = [];
  /** the words the server added to what chat suggests (ClientSuggestionProvider.customCompletionSuggestions) */
  readonly customCompletions = new Set<string>();
  /** getCustomTabSugggestions: the names of the players online, and the server's own words */
  customTabSuggestions(): string[] { const out = new Set<string>(); for (const p of this.ents.players.values()) out.add(p.name); for (const w of this.customCompletions) out.add(w); return [...out]; }
  /** what one connection and those it leads to (transfers, new configurations) share (TransferState, CommonListenerCookie) */
  chain: { warnedInsecure: boolean } = { warnedInsecure: false };
  /** the cookies servers stored (for this server and any it transfers the player to) */
  cookies: Cookies = new Map();
  /** where the server sent the player (ClientboundTransferPacket), set as the session ends for it */
  transfer: ServerAddress | null = null;
  /** ClientWaypointManager: the waypoints the server tracks for the player (the locator bar), by their ids */
  readonly waypoints = new Map<string, ServerWaypoint>();
  /** TransientBlock: blocks drawn for a while where they landed, with the chunk's revision that has them */
  private transients: { x: number; y: number; z: number; state: number; rev: number; until: number }[] = [];
  /** the transient blocks still to draw (those whose chunk has been meshed since, or whose second is up, go) */
  transientBlocks(): { x: number; y: number; z: number; state: number }[] | undefined {
    if (!this.transients.length) return undefined;
    const now = performance.now();
    this.transients = this.transients.filter((t) => { const c = this.g.world.at(t.x, t.z); return now < t.until && !!c && c.meshRev < t.rev; });
    return this.transients;
  }
  /** pistons moving on the client as the server's block events start them */
  readonly pistons: RemotePistons;
  /** the recipe book's packets read */
  readonly recipes = new RecipeReader(this.ids, this.stacks);
  /** what the recipe book tells the server */
  readonly book: RemoteBook = {
    seen: (id) => this.send('recipe_book_seen_recipe', (w) => w.varInt(id)),
    settings: (t, open, filtering) => this.send('recipe_book_change_settings', (w) => { w.varInt(BOOK_TYPES.indexOf(t)); w.bool(open); w.bool(filtering); }),
    place: (c, id, useMax) => this.send('place_recipe', (w) => { w.varInt(c); w.varInt(id); w.bool(useMax); }),
  };
  /** a text component (ComponentSerialization.TRUSTED_STREAM_CODEC: network NBT) */
  component(r: Reader): unknown { return readComponent(r); }
  /** the world's biomes by the server's ids: the game's own index of each */
  mapBiomes(names: string[]) {
    const ids = this.cfg.registries.get('worldgen/biome') ?? [], m = new Int16Array(ids.length).fill(0);
    ids.forEach((id, i) => { const k = names.indexOf('minecraft:' + id); m[i] = k >= 0 ? k : Math.max(0, names.indexOf('minecraft:plains')); });
    this.biomeMap = m;
  }
  /** ClientPacketListener.broadcastClientInformation: the options as the server last heard them, sent again when they change */
  private sentInfo = '';
  private onOptions = () => this.broadcastClientInfo();
  broadcastClientInfo() {
    if (this.ended !== null || !this.conn.isOpen || this.reconfiguration) return;
    const info = clientInfoOf(this.g.options), k = JSON.stringify(info);
    if (k === this.sentInfo) return;
    this.sentInfo = k; this.conn.send('client_information', (w) => writeClientInfo(w, info));
  }
  end(reason: string) {
    if (this.ended !== null) return;
    if (this.g.options.onSave === this.onOptions) this.g.options.onSave = null;
    this.ended = reason; this.live = false;
    if (this.conn.isOpen) this.conn.close(reason);
    // (the server's resource packs go with the connection, the player's skin from it and its recipe book)
    this.packs?.clear();
    if (this.g.selfSkin) this.g.setSelfSkin(null);
    if (this.g.recipeBook.remote === this.book) this.g.recipeBook.setRemote(null);
    this.onEnded(reason);
  }
  /** the packets that came since the last frame, in order (Minecraft.runAllTasks); `max` ms at most */
  drain(maxMs = 8) {
    const t0 = performance.now();
    while (this.queue.length && this.ended === null) {
      const [name, body] = this.queue.shift()!;
      try {
        const r = new Reader(body), done = this.handle(name, r);
        // (a packet read short of its end was misread: worth knowing while the formats are new)
        if (done !== false && r.left > 0) console.warn('packet ' + name + ' left ' + r.left + ' bytes unread');
      } catch (e) { console.error('packet ' + name, e); this.end('Packet error (' + name + '): ' + (e instanceof Error ? e.message : String(e))); return; }
      if (performance.now() - t0 > maxMs) break;
    }
  }
  /** the first packet a session waits for before the world opens: ClientboundLoginPacket */
  takeLogin(): boolean {
    const i = this.queue.findIndex(([n]) => n === 'login'); if (i < 0) return false;
    // (whatever came before it is common: keep-alives and the like)
    const before = this.queue.splice(0, i + 1);
    for (const [n, b] of before) this.handle(n, new Reader(b));
    return true;
  }
  /** a packet to the server */
  send(name: string, body?: Parameters<Connection['send']>[1]) { this.conn.send(name, body); }

  // ---------------- clientbound
  private handle(name: string, r: Reader): unknown {
    const g = this.g;
    switch (name) {
      case 'bundle_delimiter': return;
      case 'keep_alive': { const id = r.i64(); this.send('keep_alive', (w) => w.i64(id)); return; }
      case 'ping': { const id = r.i32(); this.send('pong', (w) => w.i32(id)); return; }
      case 'disconnect': this.end(this.text(readComponent(r))); return;
      case 'login': return this.onLogin(r);
      case 'respawn': return this.onRespawn(r);
      case 'level_chunk_with_light': return this.onChunk(r);
      case 'forget_level_chunk': { const v = r.i64(); g.world.forgetRemote(Number(BigInt.asIntN(32, v)), Number(BigInt.asIntN(32, v >> 32n))); return; }
      case 'chunk_batch_start': return;
      case 'chunk_batch_finished': r.varInt(); this.send('chunk_batch_received', (w) => w.f32(20)); return;
      case 'set_chunk_cache_center': r.varInt(); r.varInt(); return;
      case 'set_chunk_cache_radius': this.chunkRadius = r.varInt(); g.world.renderDist = Math.min(g.options.renderDistance, this.chunkRadius); return;
      case 'set_simulation_distance': this.simulationDistance = r.varInt(); return;
      case 'block_update': { const [x, y, z] = r.pos(), s = r.varInt(); this.setBlock(x, y, z, s); return; }
      case 'section_blocks_update': {
        const sp = r.i64(), sx = Number(BigInt.asIntN(22, sp >> 42n)), sy = Number(BigInt.asIntN(20, sp)), sz = Number(BigInt.asIntN(22, sp >> 20n));
        const n = r.varInt();
        for (let i = 0; i < n; i++) { const v = r.varLong(), rel = Number(v & 4095n), s = Number(v >> 12n); this.setBlock(sx * 16 + ((rel >> 8) & 15), sy * 16 + (rel & 15), sz * 16 + ((rel >> 4) & 15), s); }
        return;
      }
      case 'player_position': return this.onPosition(r);
      case 'player_rotation': {
        const yaw = r.f32(), relY = r.bool(), pitch = r.f32(), relX = r.bool(), p = g.player;
        p.yaw = relY ? p.yaw + yaw : yaw; p.pitch = relX ? p.pitch + pitch : pitch;
        return;
      }
      case 'set_time': return this.onTime(r);
      case 'game_event': return this.onGameEvent(r.u8(), r.f32());
      case 'system_chat': { const c = readComponent(r), overlay = r.bool(); if (overlay) g.overlayMessage(this.text(c)); else g.chat(this.text(c)); return; }
      case 'player_chat': return this.onPlayerChat(r);
      case 'disguised_chat': {
        const msg = readComponent(r), type = this.chatType(r), sender = readComponent(r), target = r.opt(() => readComponent(r));
        g.chat(decorateChat(g, type, this.text(sender), this.text(msg), target ? this.text(target) : ''));
        return;
      }
      case 'set_health': {
        const hp = r.f32(), food = r.varInt(), sat = r.f32(), sv = g.survival;
        // (LocalPlayer.hurtTo: a drop in health shows the hurt flash)
        if (hp < sv.health && hp > 0) sv.hurtTime = 10;
        sv.health = hp; sv.food = food; sv.saturation = sat;
        if (hp <= 0) sv.dead = true;
        return;
      }
      case 'set_experience': { const sv = g.survival; sv.xpProgress = r.f32(); sv.xpLevel = r.varInt(); sv.xpTotal = r.varInt(); return; }
      case 'set_held_slot': g.slot = Math.max(0, Math.min(8, r.varInt())); return;
      case 'player_abilities': {
        const flags = r.u8(), fly = r.f32(), walk = r.f32(), p = g.player;
        p.flying = (flags & 2) !== 0; p.mayFly = (flags & 4) !== 0; p.flySpeed = fly; void walk;
        return;
      }
      case 'change_difficulty': r.u8(); r.bool(); return;
      // (LevelData.RespawnData: the dimension and position, then the yaw and pitch one faces there)
      case 'set_default_spawn_position': { r.id(); const [x, y, z] = r.pos(); r.f32(); r.f32(); g.worldSpawn = [x, y, z]; return; }
      // (ClientboundServerDataPacket: the server's message of the day and its icon, which the server list shows when it pings)
      case 'server_data': this.motd = readComponent(r); r.opt(() => r.byteArray()); return;
      case 'tab_list': this.tabHeader = readComponent(r); this.tabFooter = readComponent(r); return;
      case 'set_action_bar_text': g.overlayMessage(this.text(readComponent(r))); return;
      case 'set_title_text': g.setTitle(this.text(readComponent(r))); return;
      case 'set_subtitle_text': g.setSubtitle(this.text(readComponent(r))); return;
      case 'set_titles_animation': g.setTitleTimes(r.i32(), r.i32(), r.i32()); return;
      case 'clear_titles': { const reset = r.bool(); g.title = null; g.subtitle = null; g.titleTime = 0; if (reset) g.setTitleTimes(10, 70, 20); return; }
      case 'update_tags': readTags(r, this.cfg.tags); return;
      // ---- entities
      case 'add_entity': this.ents.add(r); return;
      case 'remove_entities': this.ents.remove(r); return;
      case 'move_entity_pos': this.ents.move(r, true, false); return;
      case 'move_entity_pos_rot': this.ents.move(r, true, true); return;
      case 'move_entity_rot': this.ents.move(r, false, true); return;
      case 'teleport_entity': this.ents.teleport(r); return;
      case 'entity_position_sync': this.ents.sync(r); return;
      case 'rotate_head': this.ents.head(r); return;
      case 'set_entity_motion': this.ents.motion(r); return;
      case 'add_entity_motion': this.ents.motion(r, true); return;
      case 'set_entity_data': this.ents.setData(r); return;
      case 'set_equipment': this.ents.equipment(r); return;
      case 'animate': this.ents.animate(r); return;
      case 'hurt_animation': {
        const id = r.varInt(); r.f32();
        if (id === this.playerId) { g.survival.hurtTime = 10; return; }
        const m = this.ents.get(id)?.mob; if (m) { m.hurtTime = m.hurtDuration = 10; }
        return;
      }
      case 'damage_event': this.ents.damage(r); return;
      case 'entity_event': this.ents.event(r); return;
      case 'set_passengers': this.ents.passengers(r); return;
      case 'move_vehicle': { const x = r.f64(), y = r.f64(), z = r.f64(), yr = r.f32(), xr = r.f32(); this.ride.moved(x, y, z, yr, xr); return; }
      case 'mount_screen_open': { const id = r.varInt(), cols = r.varInt(), eid = r.i32(); this.boxes.openMount(id, cols, this.ents.get(eid)?.mob ?? null); return; }
      case 'take_item_entity': this.ents.take(r); return;
      case 'player_info_update': this.ents.playerInfo(r); return;
      case 'player_info_remove': this.ents.playerInfoRemove(r); return;
      case 'block_entity_data': { const [x, y, z] = r.pos(); r.varInt(); this.blockEntity(x, y, z, readTag(r)); return; }
      case 'light_update': r.varInt(); r.varInt(); this.skipLight(r); return;
      case 'update_mob_effect': {
        const id = r.varInt(), eff = this.ids.name('mob_effect', r.varInt()), amp = r.varInt(), dur = r.varInt(), flags = r.u8();
        const e = { id: eff, amp, dur, ambient: (flags & 1) !== 0, particles: (flags & 2) !== 0, icon: (flags & 4) !== 0 };
        if (id === this.playerId) g.survival.effects.put(e); else this.ents.get(id)?.mob?.effects.put(e);
        return;
      }
      case 'remove_mob_effect': {
        const id = r.varInt(), eff = this.ids.name('mob_effect', r.varInt());
        if (id === this.playerId) g.survival.effects.remove(eff); else this.ents.get(id)?.mob?.effects.remove(eff);
        return;
      }
      case 'update_attributes': return this.onAttributes(r);
      // ---- containers
      case 'container_set_content': this.boxes.content(r); return;
      case 'container_set_slot': this.boxes.slot(r); return;
      case 'set_cursor_item': this.boxes.cursor(r); return;
      case 'set_player_inventory': this.boxes.playerInventory(r); return;
      case 'container_set_data': this.boxes.data(r); return;
      case 'container_close': this.boxes.closed(r); return;
      case 'open_screen': this.boxes.openScreen(r); return;
      case 'merchant_offers': this.boxes.merchantOffers(r); return;
      case 'map_item_data': {
        // (MapDecoration: its kind, where, its turn in sixteenths, its name; MapPatch: a rectangle of colours, or none)
        const id = r.varInt(), scale = r.i8(), locked = r.bool();
        const decorations = r.opt(() => r.list(() => ({ type: this.ids.name('map_decoration_type', r.varInt()), x: r.i8(), y: r.i8(), rot: r.i8() & 15, name: r.opt(() => this.text(this.component(r))) ?? undefined }))) ?? null;
        const w = r.u8(), patch = w > 0 ? { w, h: r.u8(), x: r.u8(), y: r.u8(), colors: r.byteArray() } : null;
        g.maps.fromServer(id, scale, locked, decorations, patch);
        return;
      }
      case 'update_advancements': {
        // (the game keeps the game's own advancements without their namespace)
        const short = (id: string) => id.replace(/^minecraft:/, ''), FRAMES = ['task', 'challenge', 'goal'] as const;
        const reset = r.bool();
        const added = r.list(() => {
          const id = short(r.id()), parent = r.opt(() => short(r.id())) ?? null;
          const display = r.opt(() => {
            const title = this.component(r), description = this.component(r), icon = this.stacks.template(r), frame = FRAMES[r.varInt()] ?? 'task', flags = r.i32(), background = flags & 1 ? r.id() : null;
            return { icon, title, description, frame, showToast: (flags & 2) !== 0, announce: false, hidden: (flags & 4) !== 0, background };
          }) ?? null;
          const requirements = r.list(() => r.list(() => r.str())); r.bool();
          const x = r.f32(), y = r.f32();
          return { id, parent, display, requirements, x, y };
        });
        const removed = r.list(() => short(r.id()));
        const progress = r.list((): [string, [string, number | null][]] => [short(r.id()), r.list((): [string, number | null] => [r.str(), r.opt(() => Number(r.i64())) ?? null])]);
        const show = r.bool();
        g.advancements.remoteUpdate(reset, added, removed, progress, show);
        return;
      }
      case 'award_stats': {
        // (Stat: its type, and what it counts in that type's registry)
        const REG: Record<string, string> = { mined: 'block', crafted: 'item', used: 'item', broken: 'item', picked_up: 'item', dropped: 'item', killed: 'entity_type', killed_by: 'entity_type', custom: 'custom_stat' };
        const st = g.survival.stats, n = r.varInt();
        for (let i = 0; i < n; i++) {
          const type = this.ids.name('stat_type', r.varInt()), reg = REG[type], id = r.varInt(), v = r.varInt();
          if (reg) st.set(type as Parameters<typeof st.set>[0], this.ids.name(reg, id), v);
        }
        if (g.ui.screen instanceof StatsScreen) g.ui.screen.statsUpdated();
        return;
      }
      case 'select_advancements_tab': { const t = r.opt(() => r.id()); g.advancements.selectedTab = t ? t.replace(/^minecraft:/, '') : null; g.advancements.version++; return; }
      case 'commands': try { this.commands = new Dispatcher(readCommands(r, this.ids)); } catch (e) { console.warn('command tree', e); this.commands = null; r.rest(); } return;
      case 'command_suggestions': {
        // (Suggestions: the range they replace, each text with its tooltip)
        const id = r.varInt(), start = r.varInt(), length = r.varInt();
        const list = r.list(() => ({ text: r.str(), tooltip: r.opt(() => this.text(this.component(r))) ?? undefined }));
        const done = this.asked.get(id); this.asked.delete(id);
        done?.(start, start + length, list.map((s) => ({ start, end: start + length, text: s.text, tooltip: s.tooltip })));
        return;
      }
      // ---- the scoreboard
      case 'set_objective': this.scores.objective(r); return;
      case 'set_display_objective': this.scores.display(r); return;
      case 'set_score': this.scores.score(r); return;
      case 'reset_score': this.scores.reset(r); return;
      case 'set_player_team': this.scores.team(r); return;
      // ---- what is heard and seen
      case 'sound': this.fx.soundAt(r); return;
      case 'sound_entity': this.fx.soundOn(r); return;
      case 'stop_sound': this.fx.stopSound(r); return;
      case 'level_particles': this.fx.levelParticles(r); return;
      case 'explode': this.fx.explode(r); return;
      case 'block_destruction': this.fx.destruction(r); return;
      case 'cooldown': this.fx.cooldown(r); return;
      case 'boss_event': this.fx.bossEvent(r); return;
      case 'initialize_border': this.fx.initBorder(r); return;
      case 'set_border_center': this.fx.borderCenter(r); return;
      case 'set_border_lerp_size': this.fx.borderLerp(r); return;
      case 'set_border_size': this.fx.borderSize(r); return;
      case 'set_border_warning_delay': this.fx.borderWarningDelay(r); return;
      case 'set_border_warning_distance': this.fx.borderWarningDistance(r); return;
      case 'player_combat_kill': this.fx.combatKill(r); return;
      case 'block_event': {
        // BlockEntity.triggerEvent on a client: the lids of chests and shulker boxes, a note's speck, a bell's swing
        const [x, y, z] = r.pos(), a = r.u8(), b = r.u8(), block = this.ids.name('block', r.varInt());
        if (block === 'piston' || block === 'sticky_piston') this.pistons.trigger(x, y, z, a, b);
        else if (a === 1 && (block === 'chest' || block === 'trapped_chest' || block === 'ender_chest' || block.endsWith('shulker_box'))) g.special.setOpen(x, y, z, b > 0);
        else if (block === 'note_block') { const n = Number(g.blocks.get(g.world.getState(x, y, z), 'note') ?? 0); g.effects.spawn('note', x + 0.5, y + 1.2, z + 0.5, n / 24, 0, 0); }
        else if (block === 'bell' && a === 1) g.special.ring(x, y, z, ['down', 'up', 'north', 'south', 'west', 'east'][b] ?? 'north');
        return;
      }
      case 'level_event': {
        const type = r.i32(), [x, y, z] = r.pos(), data = r.i32(), global = r.bool();
        if (global) globalLevelEvent(g, type, x, y, z); else levelEvent(g, type, x, y, z, data);
        return;
      }
      case 'player_combat_enter': return;
      case 'player_combat_end': r.varInt(); return;
      // (the world goes, the configuration under way: the game opens the next world when it is done)
      case '@reconfigure': this.live = false; if (this.reconfiguration) this.onReconfigure(this.reconfiguration); return;
      // ---- screens the server opens, and what it changes of the view
      // (SignTextSlot: 0 the back, 1 the front)
      case 'open_sign_editor': { const [x, y, z] = r.pos(), front = r.varInt() === 1; this.openSign(x, y, z, front); return; }
      case 'open_book': this.openBook(r.varInt()); return;
      case 'player_look_at': return this.onLookAt(r);
      case 'set_camera': {
        // Minecraft.setCameraEntity: see through another entity (the player's own id: its own eyes again)
        const id = r.varInt(), m = id === this.playerId ? null : this.ents.get(id)?.mob ?? null;
        if (id === this.playerId) g.setCamera(null); else if (m) g.setCamera(g.cmdEntities.mob(m)); return;
      }
      case 'ticking_state': { const rate = r.f32(), frozen = r.bool(); g.tickRate.setRate(rate); g.tickRate.frozen = frozen; return; }
      case 'ticking_step': g.tickRate.stepTicks = r.varInt(); return;
      case 'chunks_biomes': return this.onChunksBiomes(r);
      case 'post_effects': g.survival.postEffects = r.list(() => r.id()).map((id) => (id.includes(':') ? id : 'minecraft:' + id)); return;
      case 'swing_animation': {
        // LivingEntity.swing with the item's own swing (a whack or a stab, and how long)
        const id = r.varInt(); r.varInt(); r.varInt(); r.varInt();
        const m = this.ents.get(id)?.mob; if (m) m.swingTime = 0; return;
      }
      case 'projectile_power': { const id = r.varInt(), power = r.f64(); this.ents.power(id, power); return; }
      case 'set_entity_link': { const src = r.i32(), dst = r.i32(); this.ents.link(src, dst); return; }
      case 'low_disk_space_warning': SystemToast.addOrUpdate(g, 'low_disk_space', g.uiAssets.tr('chat.disabled.lowDiskSpace.title') === 'chat.disabled.lowDiskSpace.title' ? 'Low disk space' : g.uiAssets.tr('chat.disabled.lowDiskSpace.title'), null); return;
      case 'show_dialog': {
        // Dialog.STREAM_CODEC: one of the server's dialogs by its id, or the dialog itself
        const id = r.varInt();
        if (id === 0) { const t = readTag(r); if (t) g.showDialog(nbtJson(t), g.ui.screen); }
        else g.showDialog('minecraft:' + this.ids.name('dialog', id - 1).replace(/^minecraft:/, ''), g.ui.screen);
        return;
      }
      case 'clear_dialog': if (g.ui.screen instanceof DialogScreen) g.ui.close(); return;
      // ---- what is answered or left alone
      case 'resource_pack_push': {
        const id = r.uuid(), url = r.str(), hash = r.str(40), required = r.bool(), prompt = r.opt(() => readComponent(r));
        if (this.packs) this.packs.push(id, url, hash, required, prompt);
        else this.send('resource_pack', (w) => { w.uuid(id); w.varInt(1); });
        return;
      }
      case 'resource_pack_pop': { const id = r.opt(() => r.uuid()); this.packs?.pop(id); return; }
      // ---- ClientboundTrackedWaypointPacket: track, untrack or update (an update keeps the icon it had)
      case 'waypoint': {
        const op = r.varInt(), byUuid = r.bool(), id = byUuid ? r.uuid() : r.str();
        const style = r.id(), color = r.opt(() => (r.u8() << 16) | (r.u8() << 8) | r.u8());
        const kind = (['empty', 'vec3i', 'chunk', 'azimuth'] as const)[r.varInt()] ?? 'empty';
        const w: ServerWaypoint = { id, byUuid, style, color, kind, x: 0, y: 0, z: 0, angle: 0 };
        if (kind === 'vec3i') { w.x = r.varInt(); w.y = r.varInt(); w.z = r.varInt(); }
        else if (kind === 'chunk') { w.x = r.varInt(); w.z = r.varInt(); }
        else if (kind === 'azimuth') w.angle = r.f32();
        const key = (byUuid ? 'u:' : 's:') + id, old = this.waypoints.get(key);
        if (op === 0) this.waypoints.set(key, w);
        else if (op === 1) this.waypoints.delete(key);
        else if (op === 2 && old && old.kind === kind) { old.x = w.x; old.y = w.y; old.z = w.z; old.angle = w.angle; }
        return;
      }
      // ---- the recipe book (ClientRecipeBook)
      case 'recipe_book_add': {
        const entries = r.list(() => { const display = this.recipes.entry(r), flags = r.u8(); return { display, flags }; }), replace = r.bool();
        g.recipeBook.remoteAdd(entries, replace); return;
      }
      case 'recipe_book_remove': g.recipeBook.remoteRemove(r.list(() => r.varInt())); return;
      case 'recipe_book_settings': {
        const s = {} as Record<BookType, { open: boolean; filtering: boolean }>;
        for (const t of BOOK_TYPES) { const open = r.bool(), filtering = r.bool(); s[t] = { open, filtering }; }
        g.recipeBook.remoteSettings(s); return;
      }
      case 'place_ghost_recipe': {
        const id = r.varInt(), d = this.recipes.display(r);
        const scr = g.ui.screen as { menu?: { remoteId?: number }; fillGhostRecipe?(d: RecipeDisplay): void } | null;
        if (scr?.fillGhostRecipe && scr.menu?.remoteId === id) scr.fillGhostRecipe({ ...d, id: -1, recipe: '', group: '', category: '', needs: null });
        return;
      }
      case 'cookie_request': answerCookie(this, this.cookies, r.id()); return;
      case 'store_cookie': { const key = r.id(); storeCookie(this.cookies, key, r.byteArray()); return; }
      // (BrandPayload: the server's name for itself; the rest are for mods)
      case 'custom_payload': { if (r.id() === 'minecraft:brand') this.cfg.serverBrand = r.str(); else r.rest(); return; }
      case 'block_changed_ack': this.ack(r.varInt()); return;
      case 'pong_response': r.i64(); return;
      case 'delete_chat': { const id = r.varInt() - 1; if (id < 0) r.bytes(256); return; }
      case 'add_transient_block': {
        // (ClientboundAddTransientBlockPacket: a falling block's landing, drawn for a second at most, until the chunk is meshed with it)
        const [x, y, z] = r.pos(), state = r.varInt(), c = g.world.at(x, z);
        this.transients.push({ x, y, z, state, rev: c ? c.rev : 0, until: performance.now() + 1000 });
        return;
      }
      case 'server_links': this.serverLinks = readServerLinks(r); return;
      case 'game_rule_values': case 'debug_sample': case 'custom_report_details': case 'tag_query': case 'test_instance_block_status':
      case 'game_test_highlight_pos': case 'move_minecart_along_track': r.rest(); return;
      // ClientSuggestionProvider.modifyCustomCompletions: ADD, REMOVE or SET the words chat suggests besides the players' names
      case 'custom_chat_completions': {
        const action = r.varInt(), words = r.list(() => r.str());
        if (action === 2) this.customCompletions.clear();
        for (const w of words) { if (action === 1) this.customCompletions.delete(w); else this.customCompletions.add(w); }
        return;
      }
      case 'transfer': {
        // (ClientCommonPacketListenerImpl.handleTransfer: the connection ends, and the game connects to the address with the cookies)
        this.transfer = readTransfer(r); this.end(g.uiAssets.tr('disconnect.transfer')); return;
      }
      default: return false;
    }
  }
  /** a component as the game's formatted text */
  text(c: unknown): string {
    const g = this.g;
    try { return renderText(c, { source: null, tr: (k, ...a) => g.uiAssets.tr(k, ...a) }); } catch { return textOf(c); }
  }
  /** ChatType.Bound's chat type: a registry reference (or an inline one, read and taken as plain chat) */
  private chatType(r: Reader): string {
    const id = r.varInt();
    if (id > 0) return 'minecraft:' + ((this.cfg.registries.get('chat_type') ?? [])[id - 1] ?? 'chat');
    // (an inline chat type: its decorations for chat and narration, each a translation key, parameters and style)
    for (let i = 0; i < 2; i++) { r.str(); r.list(() => r.varInt()); readTag(r); }
    return 'minecraft:chat';
  }
  private onPlayerChat(r: Reader) {
    const g = this.g;
    r.varInt(); const senderId = r.uuid(); r.varInt();
    if (r.bool()) r.bytes(256);
    const content = r.str(256); r.i64(); r.i64();
    const seen = r.varInt(); for (let i = 0; i < seen; i++) { if (r.varInt() === 0) r.bytes(256); }
    const unsigned = r.opt(() => readComponent(r));
    const mask = r.varInt(); if (mask === 2) r.bitSet();
    const type = this.chatType(r), sender = readComponent(r), target = r.opt(() => readComponent(r));
    // (fully filtered, or from a player the social interactions hid: Minecraft.isBlocked)
    if (mask === 1 || isHidden(senderId)) return;
    g.chat(decorateChat(g, type, this.text(sender), unsigned !== null ? this.text(unsigned) : content, target ? this.text(target) : ''), 'server');
  }

  /** CommonPlayerSpawnInfo: the dimension and the game mode (26.4: no seed and no debug flag) */
  private spawnInfo(r: Reader) {
    const dt = r.varInt(), dim = r.id();
    const mode = r.varInt(), prev = r.varInt(); void prev; r.bool();
    if (r.bool()) { r.id(); r.pos(); }
    r.varInt(); this.seaLevel = r.varInt();
    return { dimType: this.dimTypes[dt] ?? 'overworld', dim: dim.includes(':') ? dim : 'minecraft:' + dim, mode: GAME_MODES[mode] ?? 'survival' };
  }
  private onLogin(r: Reader) {
    this.playerId = r.i32(); this.hardcore = r.bool();
    r.list(() => r.id());
    this.maxPlayers = r.varInt(); this.chunkRadius = r.varInt(); this.simulationDistance = r.varInt();
    this.reducedDebugInfo = r.bool(); this.immediateRespawn = !r.bool(); this.limitedCrafting = r.bool();
    this.g.rules.reducedDebugInfo = this.reducedDebugInfo;
    const s = this.spawnInfo(r);
    r.bool(); this.enforcesSecureChat = r.bool();
    // (ClientPacketListener.handleLogin: without an account the chat cannot be verified, so this toast shows once for
    // the connection, a transfer or a new configuration included)
    if (!this.chain.warnedInsecure) {
      this.chain.warnedInsecure = true;
      const a = this.g.uiAssets;
      this.g.toasts.add(new SystemToast(this.g, 'unsecure_server_warning', a.tr('multiplayer.unsecureserver.toast.title'), a.tr('multiplayer.unsecureserver.toast'), 10000));
    }
    this.setDimension(s.dimType, s.dim);
    this.mode = s.mode;
    // (the game mode is set once the world is open: Game.openRemote)
  }
  /** the game mode the login or a respawn gave */
  mode: GameMode = 'survival';
  private setDimension(dimType: string, dim: string) {
    this.dimType = dimType; this.dimension = dim;
    const t = this.g.dimType(dim) ?? {};
    this.minY = typeof t.min_y === 'number' ? t.min_y : dim === 'minecraft:overworld' ? -64 : 0;
    this.height = typeof t.height === 'number' ? t.height : dim === 'minecraft:overworld' ? 384 : 256;
  }
  private onRespawn(r: Reader) {
    const s = this.spawnInfo(r), keep = r.u8();
    const g = this.g, sv = g.survival, changed = s.dim !== this.dimension;
    this.setDimension(s.dimType, s.dim); this.mode = s.mode;
    g.setGameMode(s.mode, true);
    // (a new player entity: alive, its effects gone; its attributes' bases unless they were kept: KEEP_ATTRIBUTE_MODIFIERS 1)
    sv.dead = false; sv.deathTime = 0; sv.hurtTime = 0; sv.health = sv.maxHealth; sv.effects.clear();
    if (!(keep & 1)) { sv.attrs.base.clear(); g.player.refreshScale(); }
    if (g.ui.screen instanceof DeathScreen) g.ui.close();
    this.boxes.learnInventory();
    if (changed) { this.ents.clear(); void g.remoteDimension(this); }
    this.positioned = false;
  }

  /** ClientboundLevelChunkWithLightPacket: the sections' blocks and biomes into the game's chunk arrays */
  private onChunk(r: Reader) {
    const g = this.g, cx = r.i32(), cz = r.i32();
    // heightmaps (the game works its own out)
    const nh = r.varInt(); for (let i = 0; i < nh; i++) { r.varInt(); const n = r.varInt(); r.bytes(n * 8); }
    const data = new Reader(r.byteArray());
    const blocks = blockArray(VOL), sections = this.height >> 4, first = (this.minY - MIN_Y) >> 4, pal = new Int32Array(256);
    const own = new Uint8Array(VOL);
    for (let s = 0; s < sections; s++) {
      data.i16(); data.i16();
      const sy = first + s, inRange = sy >= 0 && sy < 24;
      // block states: 4096 entries, 4 bits per axis
      readPaletted(data, 4096, 'blocks', pal, (i, v) => { if (inRange && v) blocks[sy * 4096 + i] = v; });
      // biomes (26.4): a biome for each block, 4096 entries too
      readPaletted(data, 4096, 'biomes', pal, (i, v) => { if (inRange) own[sy * 4096 + i] = this.biomeMap[v] ?? 0; });
    }
    const [biomes, blockBiomes] = this.chunkBiomes(own, first, sections);
    // the block entities (BlockEntityInfo: x and z packed in a byte, y, the type, the update tag)
    const bes = r.list(() => { const xz = r.u8(), y = r.i16(); r.varInt(); return { x: cx * 16 + (xz >> 4), y, z: cz * 16 + (xz & 15), tag: readTag(r) }; });
    this.skipLight(r);
    g.world.putRemote(cx, cz, blocks, biomes, blockBiomes);
    for (const be of bes) this.blockEntity(be.x, be.y, be.z, be.tag);
  }
  /** ClientboundChunksBiomesPacket: the biomes of loaded chunks anew (/fillbiome), every section's biome container */
  private onChunksBiomes(r: Reader) {
    const g = this.g, n = r.varInt(), pal = new Int32Array(256);
    for (let k = 0; k < n; k++) {
      const v = r.i64(), cx = Number(BigInt.asIntN(32, v)), cz = Number(BigInt.asIntN(32, v >> 32n)), data = new Reader(r.byteArray());
      const c = g.world.get(cx, cz); if (!c?.biomes) continue;
      const sections = this.height >> 4, first = (this.minY - MIN_Y) >> 4, own = new Uint8Array(VOL);
      for (let s = 0; s < sections; s++) {
        const sy = first + s, inRange = sy >= 0 && sy < 24;
        readPaletted(data, 4096, 'biomes', pal, (i, b) => { if (inRange) own[sy * 4096 + i] = this.biomeMap[b] ?? 0; });
      }
      const [biomes, blockBiomes] = this.chunkBiomes(own, first, sections);
      g.world.replaceBiomes(cx, cz, biomes, blockBiomes);
    }
  }
  /**
   * a chunk's biomes as the game keeps them: each block's (ChunkAccess.getBiome: above and below the dimension, those of its
   * top and bottom layer), and its quart cells' (what the port still reads by quarts: the block in the middle of each)
   */
  private chunkBiomes(own: Uint8Array, first: number, sections: number): [Uint8Array, Uint8Array] {
    const lo = Math.max(first, 0) * 16, hi = Math.min(first + sections, 24) * 16 - 1;
    if (lo > 0) for (let ly = 0; ly < lo; ly++) own.copyWithin(ly << 8, lo << 8, (lo + 1) << 8);
    if (hi < 383) for (let ly = hi + 1; ly < 384; ly++) own.copyWithin(ly << 8, hi << 8, (hi + 1) << 8);
    const biomes = new Uint8Array(16 * 96);
    for (let qy = 0; qy < 96; qy++) for (let qz = 0; qz < 4; qz++) for (let qx = 0; qx < 4; qx++)
      biomes[qy + (qx + qz * 4) * 96] = own[((qy * 4 + 2) << 8) | ((qz * 4 + 2) << 4) | (qx * 4 + 2)];
    return [biomes, own];
  }

  /** ClientboundOpenSignEditorPacket: the sign's editor; what was typed goes back as ServerboundSignUpdatePacket when it closes */
  private openSign(x: number, y: number, z: number, front: boolean) {
    const g = this.g, be = g.survival.blockEntities.ensureRaw(x, y, z); if (!be) return;
    g.signs.openEdit(be, front, (lines) => this.send('sign_update', (w) => { w.pos(x, y, z); for (let i = 0; i < 4; i++) w.str(lines[i] ?? ''); w.varInt(front ? 1 : 0); }));
  }
  /** ClientboundOpenBookPacket: the book in that hand, to read (BookViewScreen.BookAccess.fromItem) */
  private openBook(hand: number) {
    const g = this.g, inv = g.survival.inv, st = hand === 1 ? inv.items[40] : inv.items[inv.selected];
    if (st && (st.id === 'written_book' || st.id === 'writable_book')) g.books.read(st);
  }
  /** ClientboundPlayerLookAtPacket: the player turns to a point or to an entity's feet or eyes (Entity.lookAt) */
  private onLookAt(r: Reader) {
    const g = this.g, p = g.player, from = r.varInt();
    let x = r.f64(), y = r.f64(), z = r.f64();
    if (r.bool()) {
      const e = this.ents.get(r.varInt()), to = r.varInt();
      if (e) { x = e.x; y = e.y + (to === 1 ? e.info[2] : 0); z = e.z; }
    }
    const dx = x - p.x, dy = y - (from === 1 ? p.y + p.eyeHeight : p.y), dz = z - p.z, h = Math.sqrt(dx * dx + dz * dz);
    const wrap = (d: number) => { let v = d % 360; if (v >= 180) v -= 360; if (v < -180) v += 360; return v; };
    p.pitch = wrap(Math.fround(-(Math.atan2(dy, h) * 180 / Math.PI))); p.yaw = wrap(Math.fround(Math.atan2(dz, dx) * 180 / Math.PI) - 90);
  }
  /** ClientboundLightUpdatePacketData: four masks and the sky and block light arrays (the game lights the world itself) */
  private skipLight(r: Reader) {
    for (let i = 0; i < 4; i++) r.bitSet();
    for (let k = 0; k < 2; k++) { const n = r.varInt(); for (let i = 0; i < n; i++) r.byteArray(); }
  }
  /** a block entity's update tag (signs' text, banners' patterns, heads' profiles, what a campfire cooks) */
  private blockEntity(x: number, y: number, z: number, tag: Tag | null) {
    const g = this.g, be = g.survival.blockEntities.ensureRaw(x, y, z);
    if (!be || !tag || tag.t !== 'compound') return;
    try { loadBlockEntityData(g, be, tag); } catch (e) { console.warn('block entity at ' + x + ' ' + y + ' ' + z, e); }
  }
  private setBlock(x: number, y: number, z: number, s: number, verified = true) {
    const g = this.g;
    if (y < MIN_Y || y >= MIN_Y + HEIGHT) return;
    // (ClientLevel.setServerVerifiedBlockState: a block predicted here keeps the server's word for when it acknowledges)
    if (verified) { const pr = this.predicted.get(x + ',' + y + ',' + z); if (pr) { pr.state = s; return; } }
    this.pistons.replaced(x, y, z, s);
    g.world.setState(x, y, z, s);
  }
  /**
   * ClientboundPlayerPositionPacket (ClientPacketListener.handleMovePlayer): the position, motion and rotation, some relative
   * (Relative: x y z, the turns, the motion's parts, and ROTATE_DELTA turning the motion along), taken unless the player
   * rides something; then the answer with where the player is
   */
  private onPosition(r: Reader) {
    const g = this.g, p = g.player, id = r.varInt();
    const [x, y, z] = r.vec3(), [dx, dy, dz] = r.vec3(), yaw = r.f32(), pitch = r.f32(), rel = r.i32();
    const R = (bit: number) => (rel & (1 << bit)) !== 0, f = Math.fround;
    if (!this.ride.vehicle) {
      // (PositionMoveRotation.calculateAbsolute, then the old position the same way from where it was, without motion)
      const nyaw = f((R(3) ? p.yaw : 0) + yaw), npitch = Math.min(Math.max(f((R(4) ? p.pitch : 0) + pitch), -90), 90);
      let mx = p.vx, my = p.vy, mz = p.vz;
      if (R(8)) {
        // (Vec3.xRot then yRot by what the turn changed)
        const ax = f(f(p.pitch - npitch) * Math.PI / 180), ay = f(f(p.yaw - nyaw) * Math.PI / 180);
        let c = cosT(ax), s = sinT(ax); const y1 = my * c + mz * s, z1 = mz * c - my * s; my = y1; mz = z1;
        c = cosT(ay); s = sinT(ay); const x2 = mx * c + mz * s, z2 = mz * c - mx * s; mx = x2; mz = z2;
      }
      p.setPos((R(0) ? p.x : 0) + x, (R(1) ? p.y : 0) + y, (R(2) ? p.z : 0) + z);
      p.ox = (R(0) ? p.ox : 0) + x; p.oy = (R(1) ? p.oy : 0) + y; p.oz = (R(2) ? p.oz : 0) + z;
      p.vx = R(5) ? mx + dx : dx; p.vy = R(6) ? my + dy : dy; p.vz = R(7) ? mz + dz : dz;
      p.yaw = nyaw; p.pitch = npitch;
    }
    this.send('accept_teleportation', (w) => { w.varInt(id); w.f64(p.x); w.f64(p.y); w.f64(p.z); w.f32(p.yaw); w.f32(p.pitch); });
    // (BlockStatePredictionHandler.onTeleport, and the block being broken is let go)
    this.lastTeleportSeq = this.seq;
    g.survival.stopDestroy();
    if (!this.positioned) { this.positioned = true; g.spawned = true; }
  }
  /** ClientboundSetTimePacket: the game time, and the clocks (the overworld's is the time of day) */
  private onTime(r: Reader) {
    const g = this.g; g.gameTime = Number(r.i64());
    const clocks = this.cfg.registries.get('world_clock') ?? [], n = r.varInt();
    for (let i = 0; i < n; i++) {
      const id = r.varInt(), total = Number(r.varLong()), partial = r.f32(), rate = r.f32();
      const name = clocks[id] ?? '';
      if (name === 'overworld' || (i === 0 && name !== 'the_end')) { g.dayTime = total; g.dayPartial = partial; g.dayRate = rate; }
      else if (name === 'the_end') { g.endClock.total = total; g.endClock.partial = partial; g.endClock.rate = rate; }
    }
  }
  private onGameEvent(e: number, v: number) {
    const g = this.g, w = g.weather;
    switch (e) {
      case 1: w.raining = true; w.rainLevel = w.oRainLevel = 0; break;
      case 2: w.raining = false; w.rainLevel = w.oRainLevel = 1; break;
      case 3: g.setGameMode(GAME_MODES[Math.round(v)] ?? 'survival'); this.boxes.learnInventory(); break;
      // the arrow that hit another player, the pufferfish's sting, the elder guardian's curse
      case 6: g.sounds.play('entity.arrow.hit_player', 0.18, 0.45, [g.player.x, g.player.y + g.player.eyeHeight, g.player.z], 'player'); break;
      case 9: g.sounds.play('entity.puffer_fish.sting', 1, 1, [g.player.x, g.player.y, g.player.z], 'neutral'); break;
      case 10: g.elderGhosts.push(0); g.sounds.play('entity.elder_guardian.curse', 1, 1, [g.player.x, g.player.y, g.player.z], 'hostile'); break;
      case 11: this.immediateRespawn = v === 1; break;
      // NO_RESPAWN_BLOCK_AVAILABLE: the bed or anchor is gone
      case 0: g.chat(g.uiAssets.tr('block.minecraft.spawn.not_valid')); break;
      // WIN_GAME: the credits (unless seen), then the respawn they lead to
      case 4: if (v === 0) this.clientCommand(0); else g.ui.open(new WinScreen(g, true, () => { this.clientCommand(0); g.ui.close(); })); break;
      case 12: this.limitedCrafting = v === 1; break;
      case 7: w.rainLevel = w.oRainLevel = Math.max(0, Math.min(1, v)); break;
      case 8: w.thunderLevel = w.oThunderLevel = Math.max(0, Math.min(1, v)); break;
      default: break;
    }
  }

  /** entity data for the player's own entity: the flags, the pose, the absorption hearts */
  ownData(values: [number, unknown][]) {
    const g = this.g;
    for (const [i, v] of values) {
      switch (this.ents.fieldName('player', i)) {
        case 'Entity.DATA_SHARED_FLAGS_ID': this.ownFlags = v as number; break;
        case 'Player.DATA_PLAYER_ABSORPTION_ID': g.survival.absorption = v as number; break;
        case 'Entity.DATA_TICKS_FROZEN': g.survival.ticksFrozen = v as number; break;
        case 'Entity.DATA_AIR_SUPPLY_ID': g.survival.air = v as number; break;
        // (the parrots on the player's own shoulders, drawn by the avatar's ParrotOnShoulderLayer)
        case 'Player.DATA_SHOULDER_PARROT_LEFT': case 'Player.DATA_SHOULDER_PARROT_RIGHT': {
          const i2 = this.ents.fieldName('player', i)!.endsWith('LEFT') ? 0 : 1;
          g.survival.shoulder[i2] = typeof v === 'number' ? { t: 'parrot', d: { variant: PARROT_VARIANTS[v] ?? 'red_blue' } } : null;
          break;
        }
        // LocalPlayer.onSyncedDataUpdated: the server's word on whether an item is in use (and in which hand)
        case 'LivingEntity.DATA_LIVING_ENTITY_FLAGS': {
          const using = ((v as number) & 1) !== 0, sv = g.survival;
          if (!using && sv.usingItem) sv.stopUse();
          else if (using && !sv.usingItem) sv.remoteStartUse((v as number) & 2 ? 1 : 0);
          break;
        }
      }
    }
  }
  /** the player's own shared flags as the server keeps them (on fire 1, ...) */
  ownFlags = 0;
  /**
   * ClientboundUpdateAttributesPacket: each attribute's base and modifiers. The player keeps the bases (its own modifiers,
   * from what it wears and the effects on it, the game adds as it always does); a mob takes all of it
   */
  private onAttributes(r: Reader) {
    const g = this.g, id = r.varInt(), n = r.varInt(), list: [string, number, [string, number, string][]][] = [];
    const OPS = ['add_value', 'add_multiplied_base', 'add_multiplied_total'];
    for (let i = 0; i < n; i++) {
      const attr = this.ids.name('attribute', r.varInt()), base = r.f64();
      const mods = r.list(() => { const mid = r.id(), amount = r.f64(), op = OPS[r.varInt()] ?? 'add_value'; return [mid, amount, op] as [string, number, string]; });
      list.push([attr, base, mods]);
    }
    if (id === this.playerId) {
      for (const [attr, base] of list) g.survival.attrs.base.set(attr, base);
      g.player.refreshScale();
      return;
    }
    const m = this.ents.get(id)?.mob; if (!m) return;
    for (const [attr, base, mods] of list) {
      m.attrs.base.set(attr, base); m.attrs.mods.delete(attr);
      for (const [mid, amount, op] of mods) m.attrs.add(attr, mid, { amount, operation: op as 'add_value' });
    }
  }

  // ---------------- serverbound
  /** once a client tick (LocalPlayer.tick and Minecraft.tick's end) */
  tick() {
    if (!this.live || this.ended !== null) return;
    this.conn.tick();
    const g = this.g, p = g.player;
    this.ents.tick();
    if (this.positioned && !this.loadedSent && g.ready) { this.loadedSent = true; this.send('player_loaded'); }
    if (this.positioned) {
      // LocalPlayer.sendIsSprintingIfNeeded and the input packet (the movement keys, jump, sneak and sprint)
      const k = g.options.keys;
      const input = (k.up.isDown ? 1 : 0) | (k.down.isDown ? 2 : 0) | (k.left.isDown ? 4 : 0) | (k.right.isDown ? 8 : 0) | (k.jump.isDown ? 16 : 0) | (k.shift.isDown ? 32 : 0) | (k.sprint.isDown ? 64 : 0);
      // (a screen that opens lets go of the keys: KeyMapping.releaseAll, and the server hears of it)
      if (input !== this.lastInput) { this.lastInput = input; this.send('player_input', (w) => w.u8(input)); }
      // (a passenger tells where it looks, then where the vehicle it drives went, and its sprint only then)
      if (this.ride.vehicle) {
        const fl = (p.onGround ? 1 : 0) | (p.horizontalCollision ? 2 : 0);
        this.send('move_player_rot', (w) => { w.f32(p.yaw); w.f32(p.pitch); w.u8(fl); });
        if (this.ride.driving) { this.ride.flush(); this.sprintIfNeeded(); }
      } else { this.sprintIfNeeded(); if (!g.spectated) this.sendPosition(); }
    }
    this.send('client_tick_end');
  }
  /** LocalPlayer.sendIsSprintingIfNeeded */
  private sprintIfNeeded() {
    const p = this.g.player;
    if (p.sprinting !== this.wasSprinting) { this.wasSprinting = p.sprinting; this.send('player_command', (w) => { w.varInt(this.playerId); w.varInt(p.sprinting ? 1 : 2); w.varInt(0); }); }
  }
  /** LocalPlayer.sendPosition: what changed of the position and rotation, at least every second */
  private sendPosition() {
    const p = this.g.player, l = this.last;
    const dx = p.x - l.x, dy = p.y - l.y, dz = p.z - l.z, dyaw = p.yaw - l.yaw, dpitch = p.pitch - l.pitch;
    this.positionReminder++;
    const moved = dx * dx + dy * dy + dz * dz > 4.0e-8 || this.positionReminder >= 20, turned = dyaw !== 0 || dpitch !== 0;
    const flags = (p.onGround ? 1 : 0) | (p.horizontalCollision ? 2 : 0);
    if (moved && turned) this.send('move_player_pos_rot', (w) => { w.f64(p.x); w.f64(p.y); w.f64(p.z); w.f32(p.yaw); w.f32(p.pitch); w.u8(flags); });
    else if (moved) this.send('move_player_pos', (w) => { w.f64(p.x); w.f64(p.y); w.f64(p.z); w.u8(flags); });
    else if (turned) this.send('move_player_rot', (w) => { w.f32(p.yaw); w.f32(p.pitch); w.u8(flags); });
    else if (l.onGround !== p.onGround || l.collision !== p.horizontalCollision) this.send('move_player_status_only', (w) => w.u8(flags));
    if (moved) { l.x = p.x; l.y = p.y; l.z = p.z; this.positionReminder = 0; }
    if (turned) { l.yaw = p.yaw; l.pitch = p.pitch; }
    l.onGround = p.onGround; l.collision = p.horizontalCollision;
  }
  /** ClientPacketListener.sendChat and sendCommand (unsigned: offline servers take them) */
  chat(message: string) {
    if (message.startsWith('/')) { this.send('chat_command', (w) => w.str(message.slice(1))); return; }
    const salt = BigInt.asIntN(64, BigInt(Math.floor(Math.random() * 2 ** 32)) << 32n | BigInt(Math.floor(Math.random() * 2 ** 32)));
    this.send('chat', (w) => { w.str(message.slice(0, 256)); w.i64(BigInt(Date.now())); w.i64(salt); w.bool(false); w.varInt(0); w.bytes(new Uint8Array(3)); w.u8(0); });
  }
  /** ServerboundClientCommandPacket: respawn after death (0), or ask for the statistics (1) */
  clientCommand(action: 0 | 1) { this.send('client_command', (w) => w.varInt(action)); }
  /** ServerboundPlayerCommandPacket OPEN_INVENTORY: a rider's mount's inventory (the server opens it with mount_screen_open) */
  openMountInventory() { this.send('player_command', (w) => { w.varInt(this.playerId); w.varInt(5); w.varInt(0); }); }
  /** ServerboundSetCarriedItemPacket */
  carried(slot: number) { this.send('set_carried_item', (w) => w.i16(slot)); }
  /** ServerboundPlayerAbilitiesPacket: flying started or stopped */
  abilities(flying: boolean) { this.send('player_abilities', (w) => w.u8(flying ? 2 : 0)); }
  disconnect() { this.end('Disconnected'); }
  /** BlockStatePredictionHandler.currentSequence: each predicted action's number, which the server acknowledges */
  private seq = 0;
  /** BlockStatePredictionHandler.onTeleport: the sequence a teleport came at (predictions to it put no one back) */
  private lastTeleportSeq = -1;
  /**
   * ServerboundPlayerActionPacket for digging: START 0 and STOP 3 with the next sequence (a prediction), ABORT 2 and
   * CHANGE_DESTROY_DIRECTION 1 without one
   */
  dig(action: 0 | 1 | 2 | 3, x: number, y: number, z: number, face: number) {
    const s = action === 0 || action === 3 ? ++this.seq : 0;
    this.send('player_action', (w) => { w.varInt(action); w.pos(x, y, z); w.u8(face); w.varInt(s); });
  }
  /**
   * BlockStatePredictionHandler: the blocks this side changed ahead of the server, with the state the server last gave
   * each (its updates wait here until it acknowledges the action) and where the player was
   */
  private predicted = new Map<string, { seq: number; state: number; x: number; y: number; z: number; px: number; py: number; pz: number }>();
  /**
   * MultiPlayerGameMode.startPrediction: what `fn` changes of the world is a prediction under the next sequence (each block
   * keeping the server's state until the acknowledgement); the sequence goes with the packet that ends the prediction
   */
  predict<T>(fn: () => T): { seq: number; result: T } {
    const seq = ++this.seq, w = this.g.world, sim = this.g.sim, ge = sim.gameEvent;
    w.onEdit = (x, y, z, old) => this.retain(x, y, z, old);
    // (game events are the server's)
    sim.gameEvent = null;
    try { return { seq, result: fn() }; } finally { w.onEdit = null; sim.gameEvent = ge; }
  }
  /** retainKnownServerState: a block about to change by prediction keeps the server's state until the acknowledgement */
  private retain(x: number, y: number, z: number, state: number) {
    const k = x + ',' + y + ',' + z, old = this.predicted.get(k), p = this.g.player;
    if (old) old.seq = this.seq; else this.predicted.set(k, { seq: this.seq, state, x, y, z, px: p.x, py: p.y, pz: p.z });
  }
  /** ClientboundBlockChangedAckPacket: the predictions up to the sequence end, the server's states standing (ClientLevel.syncBlockState) */
  private ack(seq: number) {
    const g = this.g, p = g.player;
    for (const [k, v] of this.predicted) {
      if (v.seq > seq) continue;
      this.predicted.delete(k);
      if (g.world.getState(v.x, v.y, v.z) === v.state) continue;
      this.setBlock(v.x, v.y, v.z, v.state, false);
      // (Player.isColliding: a block put back where the player now stands sends the player back to where it stood then,
      // unless the player was teleported since)
      if (this.lastTeleportSeq >= seq) continue;
      const b = p.box(), sh = g.info.shapes[g.info.collision[v.state]] ?? [];
      let hit = false;
      for (let i = 0; i < sh.length && !hit; i += 6) hit = b[0] < v.x + sh[i + 3] && b[3] > v.x + sh[i] && b[1] < v.y + sh[i + 4] && b[4] > v.y + sh[i + 1] && b[2] < v.z + sh[i + 5] && b[5] > v.z + sh[i + 2];
      if (hit) { p.setPos(v.px, v.py, v.pz); p.ox = v.px; p.oy = v.py; p.oz = v.pz; }
    }
  }
  /** ServerboundPlayerActionPacket without a block: drop one (5) or the stack (4), swap with the off hand (7) */
  handAction(action: 4 | 5 | 7) { this.send('player_action', (w) => { w.varInt(action); w.pos(0, 0, 0); w.u8(0); w.varInt(0); }); }
  /** ServerboundSeenAdvancementsPacket: a tab opened (OPENED_TAB), or the screen closed (CLOSED_SCREEN) */
  seenAdvancements(tab: string | null) { this.send('seen_advancements', (w) => { if (tab === null) w.varInt(1); else { w.varInt(0); w.str(tab.includes(':') ? tab : 'minecraft:' + tab); } }); }
  /** ServerboundPlayerActionPacket RELEASE_USE_ITEM: the use key let go (a drawn bow shoots, a shield goes down) */
  releaseUse() { this.send('player_action', (w) => { w.varInt(6); w.pos(0, 0, 0); w.u8(0); w.varInt(0); }); }
  /** MultiPlayerGameMode.destroyBlock: the break as this side sees it until the server says (particles and sound, then air) */
  predictBreak(x: number, y: number, z: number) {
    const g = this.g, s = g.world.getState(x, y, z);
    if (!s) return;
    g.playBreak(s, x, y, z);
    this.retain(x, y, z, s);
    g.world.setState(x, y, z, 0);
  }
  /** ServerboundUseItemOnPacket: the hand, the block, the face and where on it, with the next sequence */
  useItemOn(hand: 0 | 1, x: number, y: number, z: number, face: number, px: number, py: number, pz: number, seq?: number) {
    const s = seq ?? ++this.seq;
    this.send('use_item_on', (w) => { w.varInt(hand); w.pos(x, y, z); w.varInt(face); w.f32(px - x); w.f32(py - y); w.f32(pz - z); w.bool(false); w.bool(false); w.varInt(s); });
  }
  /** ServerboundUseItemPacket: the hand and where the player looks */
  useItem(hand: 0 | 1) { const s = ++this.seq, p = this.g.player; this.send('use_item', (w) => { w.varInt(hand); w.varInt(s); w.f32(p.yaw); w.f32(p.pitch); }); }
  /** ServerboundPunchPacket: the main hand swings at nothing (or at what it hits) */
  punch() { this.send('punch'); }
  /** ServerboundAttackPacket (MultiPlayerGameMode.attack) */
  attack(id: number) { this.send('attack', (w) => w.varInt(id)); }
  /** ServerboundInteractPacket: the entity, the hand, where on it (from its feet), whether sneaking */
  interact(id: number, hand: 0 | 1, lx: number, ly: number, lz: number, sneaking: boolean) { this.send('interact', (w) => { w.varInt(id); w.varInt(hand); w.lpVec3(lx, ly, lz); w.bool(sneaking); }); }
  /** ServerboundSpectatorActionPacket: a spectator goes into what it clicked (or out, with none) */
  spectate(id: number | null) { this.send('spectator_action', (w) => w.varInt(id === null ? 0 : id + 1)); }
  /** ServerboundPickItemFromEntityPacket */
  pickEntity(id: number, data: boolean) { this.send('pick_item_from_entity', (w) => { w.varInt(id); w.bool(data); }); }
  /** ServerboundPickItemFromBlockPacket */
  pickBlock(x: number, y: number, z: number, data: boolean) { this.send('pick_item_from_block', (w) => { w.pos(x, y, z); w.bool(data); }); }
}

/**
 * PalettedContainer.read: the bits per entry, the palette (one value; a list; none for the global palette), then the
 * packed longs (as many as the storage needs: values do not span longs). `globalBits` is the global palette's width.
 */
export function readPaletted(r: Reader, entries: number, kind: 'blocks' | 'biomes' | 'noise_biomes', pal: Int32Array, put: (i: number, v: number) => void) {
  const bits = r.u8();
  if (bits === 0) { const v = r.varInt(); for (let i = 0; i < entries; i++) put(i, v); return; }
  // (Strategy: blocks keep 1 to 4 bits as 4 and have a palette up to 8; 26.4's biomes of each block a palette up to 8 as
  // they come; the noise biomes up to 3; more: the global ids, as many bits as were given)
  let width = bits, global = false;
  if (kind === 'blocks') { if (bits <= 4) width = 4; else if (bits > 8) global = true; }
  else if (kind === 'biomes') { if (bits > 8) global = true; }
  else if (bits > 3) global = true;
  if (!global) { const n = r.varInt(); if (n > pal.length) throw new Error('palette too big'); for (let i = 0; i < n; i++) pal[i] = r.varInt(); }
  const per = Math.floor(64 / width), longs = Math.ceil(entries / per), mask = (1n << BigInt(width)) - 1n;
  let i = 0;
  for (let l = 0; l < longs; l++) {
    // (a long split into two 32-bit halves keeps the arithmetic in plain numbers where the width allows)
    const v = r.i64();
    if (width <= 16) {
      const lo = Number(BigInt.asUintN(32, v)), hi = Number(BigInt.asUintN(32, v >> 32n)), m = (1 << width) - 1;
      for (let k = 0; k < per && i < entries; k++, i++) {
        const off = k * width;
        let x: number;
        if (off + width <= 32) x = (lo >>> off) & m;
        else if (off >= 32) x = (hi >>> (off - 32)) & m;
        else x = ((lo >>> off) | (hi << (32 - off))) & m;
        put(i, global ? x : pal[x]);
      }
    } else {
      for (let k = 0; k < per && i < entries; k++, i++) { const x = Number((v >> BigInt(k * width)) & mask); put(i, global ? x : pal[x]); }
    }
  }
}
