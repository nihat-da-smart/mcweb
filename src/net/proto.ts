// The protocol up to play: the handshake, the status ping of the server list (ServerStatusPinger), the login (offline
// servers: no encryption and no session) and the configuration phase (known packs, registries, tags, features).
import { Connection } from './connection';
import { Reader, Writer } from './buf';
import { readTag } from './nbt';
import { PROTOCOL_VERSION, GAME_VERSION } from './packets';
import { intentHost, type ServerAddress } from './address';
import type { Tag } from '../game/cmd/tag';

/** a component's NBT as the JSON-like value text rendering takes (strings, numbers, objects, lists) */
export function nbtJson(t: Tag | null): unknown {
  if (!t) return '';
  switch (t.t) {
    case 'string': return t.v;
    case 'byte': case 'short': case 'int': case 'float': case 'double': return t.v;
    case 'long': return Number(t.v);
    case 'list': return t.v.map(nbtJson);
    case 'byte_array': case 'int_array': return [...t.v];
    case 'long_array': return t.v.map(Number);
    case 'compound': { const o: Record<string, unknown> = {}; for (const [k, v] of t.v) o[k] = nbtJson(v); return o; }
  }
}
/** a component (ComponentSerialization's stream codecs: NBT) */
export const readComponent = (r: Reader): unknown => nbtJson(readTag(r));

/** ClientIntentionPacket: the host as ServerConnectionDetails gives it and the port that was reached */
function handshake(c: Connection, a: ServerAddress, intent: 1 | 2 | 3) {
  const to = c.resolved ?? { host: a.host, port: a.port };
  c.send('intention', (w) => { w.varInt(PROTOCOL_VERSION); w.str(intentHost(a, to)); w.i16(to.port & 0xffff); w.varInt(intent); });
}

export interface ServerStatus { motd: unknown; online: number; max: number; sample: string[]; version: string; protocol: number; favicon: string | null; ping: number; secureChat: boolean }
/** ServerStatusPinger.pingServer: the status, then a ping for the round trip */
export async function pingServer(a: ServerAddress): Promise<ServerStatus> {
  const c = await Connection.open(a.host, a.port, 10000);
  return new Promise<ServerStatus>((resolve, reject) => {
    let status: ServerStatus | null = null, sent = 0;
    const timer = setTimeout(() => { c.close(); reject(new Error('Timed out')); }, 10000);
    c.onClose = (why) => { clearTimeout(timer); if (status) resolve(status); else reject(new Error(why)); };
    c.onPacket = (name, r) => {
      if (name === 'status_response') {
        const json = JSON.parse(r.str(32767));
        const ver = json.version ?? {}, pl = json.players ?? {};
        status = {
          motd: json.description ?? '', online: pl.online ?? 0, max: pl.max ?? 0, sample: Array.isArray(pl.sample) ? pl.sample.map((s: { name?: string }) => String(s.name ?? '')) : [],
          version: String(ver.name ?? '?'), protocol: Number(ver.protocol ?? -1), favicon: typeof json.favicon === 'string' && json.favicon.startsWith('data:image/png;base64,') ? json.favicon : null,
          ping: -1, secureChat: !!json.enforcesSecureChat,
        };
        sent = performance.now();
        c.send('ping_request', (w) => w.i64(BigInt(Date.now())));
      } else if (name === 'pong_response') {
        if (status) status.ping = Math.round(performance.now() - sent);
        clearTimeout(timer); c.close(); if (status) resolve(status);
      }
    };
    handshake(c, a, 1); c.phase = 'status';
    c.send('status_request');
  });
}

/** what the configuration phase leaves for play: the synced registries (entry ids in order), the tags, the features */
export interface Configured {
  registries: Map<string, string[]>;
  /** a registry's entries that came with their data (not from a pack both sides know) */
  registryData: Map<string, Map<string, Tag>>;
  tags: Map<string, Map<string, number[]>>;
  features: string[];
  /** the server's links, when it sent them while configuring */
  serverLinks?: { label: unknown; url: string }[];
  /** BrandPayload: what the server calls itself (the debug screen shows it) */
  serverBrand?: string;
  profile: { uuid: string; name: string };
}
export interface LoginHooks {
  status(text: string): void;
  /** the login is done and the configuration begins (a disconnect from here on is a lost connection, not a failed one) */
  configuring?(): void;
  /** a code of conduct to accept (ClientboundCodeOfConductPacket); resolves true to accept */
  codeOfConduct(text: string): Promise<boolean>;
  /** a resource pack the server offers (ClientboundResourcePackPushPacket): the answers go on the connection */
  resourcePack?(c: Connection, id: string, url: string, hash: string, required: boolean, prompt: unknown | null): void;
  /** the server takes one of its packs (or all, null) away (ClientboundResourcePackPopPacket) */
  resourcePackPop?(c: Connection, id: string | null): void;
}
/** the offline UUID of a name (UUIDUtil.createOfflinePlayerUUID: a name-based v3 UUID of "OfflinePlayer:" + name) */
export async function offlineUuid(name: string): Promise<string> {
  const md5 = md5Bytes(new TextEncoder().encode('OfflinePlayer:' + name));
  md5[6] = (md5[6] & 0x0f) | 0x30; md5[8] = (md5[8] & 0x3f) | 0x80;
  const h = Array.from(md5, (x) => x.toString(16).padStart(2, '0')).join('');
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
}

/**
 * ConnectScreen and ClientHandshakePacketListenerImpl through ClientConfigurationPacketListenerImpl: connects, logs in
 * as `name` and answers the configuration phase. Resolves with the connection in the play phase.
 */
/** ClientboundServerLinksPacket (ClientCommonPacketListenerImpl.handleServerLinks): a known kind or a name of its own, and an address; those that are not http or https are dropped */
export function readServerLinks(r: Reader): { label: unknown; url: string }[] {
  const links: { label: unknown; url: string }[] = [], KNOWN = ['report_bug', 'community_guidelines', 'support', 'status', 'feedback', 'community', 'website', 'forums', 'news', 'announcements'];
  const n = r.varInt();
  for (let i = 0; i < n; i++) {
    const known = r.bool(), label = known ? { translate: 'known_server_link.' + (KNOWN[r.varInt()] ?? 'report_bug') } : readComponent(r), url = r.str();
    try { const u = new URL(url); if (u.protocol === 'http:' || u.protocol === 'https:') links.push({ label, url }); } catch { /* (an address that does not parse) */ }
  }
  return links;
}
/** ClientboundTransferPacket: the server sends the player on to another (ConnectScreen.startConnecting with a TransferState) */
/** ClientboundTransferPacket: where the player is sent (26.4: with the properties the new address carries) */
export class TransferError extends Error { constructor(readonly address: ServerAddress) { super('Transferred to ' + address.host + ':' + address.port); } }
/** ClientboundTransferPacket's address: the host, the port, then the properties (26.4) */
export function readTransfer(r: Reader): ServerAddress {
  const host = r.str(), port = r.varInt(), props = new Map<string, string>(), n = r.varInt();
  for (let i = 0; i < n; i++) { const k = r.str(); props.set(k, r.str()); }
  return { host, port, props };
}
/** the cookies servers stored (ClientboundStoreCookiePacket), carried to a server the player is transferred to */
export type Cookies = Map<string, Uint8Array>;
/** ServerboundCookieResponsePacket: the cookie kept under the key, if any */
export function answerCookie(c: { send: Connection['send'] }, cookies: Cookies, key: string) {
  const k = key.includes(':') ? key : 'minecraft:' + key, v = cookies.get(k);
  c.send('cookie_response', (w) => { w.str(k); w.bool(!!v); if (v) { w.varInt(v.length); w.bytes(v); } });
}
/** ClientboundStoreCookiePacket: kept for this server and those it transfers the player to (5120 bytes at most) */
export function storeCookie(cookies: Cookies, key: string, payload: Uint8Array) { if (payload.length <= 5120) cookies.set(key.includes(':') ? key : 'minecraft:' + key, payload.slice()); }

export async function login(a: ServerAddress, name: string, info: ClientInfo, hooks: LoginHooks, transfer: { cookies: Cookies; transferred: boolean } = { cookies: new Map(), transferred: false }): Promise<{ conn: Connection; config: Configured; early: [string, Uint8Array][] }> {
  const cookies = transfer.cookies;
  hooks.status('Connecting to the server...');
  const c = await Connection.open(a.host, a.port);
  const uuid = await offlineUuid(name);
  return new Promise((resolve, reject) => {
    const cfg: Configured = { registries: new Map(), registryData: new Map(), tags: new Map(), features: [], profile: { uuid, name } };
    let done = false, pendingThreshold: number | null = null;
    const fail = (why: string) => { if (done) return; done = true; c.close(why); reject(new Error(why)); };
    c.onClose = (why) => { if (!done) { done = true; reject(new Error(why)); } };
    c.onPacket = (pkt, r) => {
      try {
        switch (pkt) {
          case 'login_disconnect': fail(textOf(JSON.parse(r.str(262144)))); return;
          case 'key': {
            // ClientboundKeyPacket (26.4): an online server starts the key exchange of an encrypted, signed-in session (not
            // supported yet): salt, server id, its key, whether the player is checked with Mojang
            r.byteArray(); r.str(20); r.byteArray(); const auth = r.bool();
            fail(auth ? 'This server is in online mode: logging in with a Minecraft account is not supported yet (offline-mode servers work)' : 'Encrypted connections are not supported yet');
            return;
          }
          // ClientboundSetupCompressionPacket (26.4): the threshold, taken up when the login finishes with the compression flag
          case 'setup_compression': pendingThreshold = r.varInt(); return;
          // ClientboundApplyOptionsPacket: only after an encryption key, which an offline server does not send
          case 'apply_options': fail('Encrypted connections are not supported yet'); return;
          case 'custom_query': { const tx = r.varInt(); c.send('custom_query_answer', (w) => { w.varInt(tx); w.bool(false); }); return; }
          case 'cookie_request': answerCookie(c, cookies, r.id()); return;
          case 'login_finished': {
            cfg.profile = { uuid: r.uuid(), name: r.str(16) };
            // (26.4: the profile's properties, the session id, then the options the connection takes up:
            // ClientHandshakePacketListenerImpl.applyConnectionOptions, compression from the packets after this one in, and
            // after the acknowledgement out)
            r.list(() => { r.str(64); r.str(32767); r.opt(() => r.str(1024)); }); r.uuid();
            const options = r.u8();
            c.send('login_acknowledged');
            if ((options & 2) !== 0 && pendingThreshold !== null) c.setCompression(pendingThreshold);
            c.phase = 'configuration';
            hooks.status('Joining world...'); hooks.configuring?.();
            done = true;
            configure(c, cfg, info, hooks, cookies).then((early) => resolve({ conn: c, config: cfg, early }), reject);
            return;
          }
        }
      } catch (e) { fail('Packet error: ' + (e instanceof Error ? e.message : String(e))); }
    };
    handshake(c, a, transfer.transferred ? 3 : 2); c.phase = 'login';
    c.send('hello', (w) => { w.str(name); w.uuid(uuid); });
  });
}
/**
 * ClientConfigurationPacketListenerImpl: the configuration phase, after the login or when the server asks for it again
 * (a proxy moving the player to another server). After the login the brand and the client's settings go first
 * (ClientHandshakePacketListenerImpl.handleLoginFinished; `info` null: configured again, they are not sent); the registries,
 * tags and features fill `cfg`. Resolves, in the play phase, with the packets that came before the game takes over.
 */
export function configure(c: Connection, cfg: Configured, info: ClientInfo | null, hooks: LoginHooks, cookies: Cookies): Promise<[string, Uint8Array][]> {
  return new Promise((resolve, reject) => {
    let done = false, commands: Uint8Array | null = null;
    const fail = (why: string) => { if (done) return; done = true; c.close(why); reject(new Error(why)); };
    c.onClose = (why) => { if (!done) { done = true; reject(new Error(why)); } };
    if (info) {
      c.send('custom_payload', (w) => { w.str('minecraft:brand'); w.str('vanilla'); });
      // (ModListPayload.createClient, 26.4: the vanilla client's list of mods, none)
      c.send('custom_payload', (w) => { w.str('minecraft:mod_list'); w.varInt(0); });
      c.send('client_information', (w) => writeClientInfo(w, info));
    }
    c.onPacket = (pkt, r) => {
      try {
        switch (pkt) {
          case 'disconnect': fail(textOf(readComponent(r))); return;
          case 'keep_alive': { const id = r.i64(); c.send('keep_alive', (w) => w.i64(id)); return; }
          case 'ping': { const id = r.i32(); c.send('pong', (w) => w.i32(id)); return; }
          case 'select_known_packs': {
            // ClientboundSelectKnownPacks: the game's own data is known, so its registries come as bare ids
            const packs = r.list(() => ({ ns: r.str(), id: r.str(), version: r.str() }));
            const known = packs.filter((p) => p.ns === 'minecraft' && p.id === 'core' && p.version === GAME_VERSION);
            c.send('select_known_packs', (w) => { w.varInt(known.length); for (const p of known) { w.str(p.ns); w.str(p.id); w.str(p.version); } });
            return;
          }
          case 'registry_data': {
            const reg = r.id().replace(/^minecraft:/, ''), ids: string[] = [], data = new Map<string, Tag>();
            const n = r.varInt();
            for (let i = 0; i < n; i++) { const id = r.id(); ids.push(id.replace(/^minecraft:/, '')); if (r.bool()) { const t = readTag(r); if (t) data.set(id.replace(/^minecraft:/, ''), t); } }
            cfg.registries.set(reg, ids); if (data.size) cfg.registryData.set(reg, data);
            return;
          }
          case 'update_tags': readTags(r, cfg.tags); return;
          case 'update_enabled_features': cfg.features = r.list(() => r.id()); return;
          case 'server_links': cfg.serverLinks = readServerLinks(r); return;
          case 'custom_payload': { if (r.id() === 'minecraft:brand') cfg.serverBrand = r.str(); else r.rest(); return; }
          case 'reset_chat': case 'custom_report_details': case 'clear_dialog': case 'show_dialog': case 'post_effects': return;
          // (ClientCommonPacketListenerImpl.handleCommands: 26.4's tree may come while configuring; the game reads it when it takes over)
          case 'commands': commands = r.b.slice(r.o); return;
          case 'cookie_request': answerCookie(c, cookies, r.id()); return;
          case 'store_cookie': { const key = r.id(); storeCookie(cookies, key, r.byteArray()); return; }
          case 'resource_pack_push': {
            const id = r.uuid(), url = r.str(), hash = r.str(40), required = r.bool(), prompt = r.opt(() => readComponent(r));
            if (hooks.resourcePack) hooks.resourcePack(c, id, url, hash, required, prompt);
            else c.send('resource_pack', (w) => { w.uuid(id); w.varInt(1); });
            return;
          }
          case 'resource_pack_pop': { const id = r.opt(() => r.uuid()); hooks.resourcePackPop?.(c, id); return; }
          case 'code_of_conduct': {
            const text = r.str();
            void hooks.codeOfConduct(text).then((ok) => { if (ok) c.send('accept_code_of_conduct'); else fail('Disconnected'); });
            return;
          }
          case 'transfer': {
            // (ClientCommonPacketListenerImpl.handleTransfer: this connection ends, a new one goes to the address)
            const to = readTransfer(r);
            if (done) return; done = true; c.close('Transferred'); reject(new TransferError(to)); return;
          }
          case 'finish_configuration': {
            c.send('finish_configuration'); c.phase = 'play'; done = true;
            // (what arrives before the game takes over is kept for it, in order)
            const early: [string, Uint8Array][] = commands ? [['commands', commands]] : [];
            c.onPacket = (n2, r2) => early.push([n2, r2.b.slice(r2.o)]);
            c.onClose = () => {};
            resolve(early);
            return;
          }
        }
      } catch (e) { fail('Packet error: ' + (e instanceof Error ? e.message : String(e))); }
    };
  });
}
/** TagNetworkSerialization: registry, then each tag's name and the ids in it */
export function readTags(r: Reader, into: Map<string, Map<string, number[]>>) {
  const n = r.varInt();
  for (let i = 0; i < n; i++) {
    const reg = r.id().replace(/^minecraft:/, ''), m = new Map<string, number[]>(), k = r.varInt();
    for (let j = 0; j < k; j++) { const name = r.id(); m.set(name.replace(/^minecraft:/, ''), r.list(() => r.varInt())); }
    into.set(reg, m);
  }
}
/** a component's plain text for messages outside the game's text rendering (disconnect reasons) */
export function textOf(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (Array.isArray(v)) return v.map(textOf).join('');
  const o = v as Record<string, unknown>;
  let s = typeof o.text === 'string' ? o.text : typeof o.translate === 'string' ? (o.fallback as string | undefined) ?? o.translate : '';
  if (Array.isArray(o.extra)) s += o.extra.map(textOf).join('');
  return s;
}

/** ClientInformation: what the client tells the server of its settings */
export interface ClientInfo { language: string; viewDistance: number; chatVisibility: number; chatColors: boolean; modelParts: number; mainHand: number; textFiltering: boolean; allowsListing: boolean; particles: number }
/** PlayerModelPart by its bit */
const MODEL_PART_BITS = ['cape', 'jacket', 'left_sleeve', 'right_sleeve', 'left_pants_leg', 'right_pants_leg', 'hat'];
/**
 * Options.buildPlayerInformation: the language, view distance, chat visibility (ChatVisiblity: full 0, system 1, hidden 2) and
 * colours, the parts of the skin shown (a bit each), the main hand (HumanoidArm: left 0, right 1), no text filtering, listed
 * among the server's players (allowServerListing) and the particles (ParticleStatus: all 0, decreased 1, minimal 2)
 */
export function clientInfoOf(o: { language: string; renderDistance: number; chatVisibility: string; chatColors: boolean; modelParts: Record<string, boolean>; mainHand: string; allowServerListing?: boolean; particles?: string }): ClientInfo {
  let parts = 0;
  MODEL_PART_BITS.forEach((p, i) => { if (o.modelParts[p] !== false) parts |= 1 << i; });
  return {
    language: o.language, viewDistance: o.renderDistance, chatVisibility: Math.max(0, ['full', 'system', 'hidden'].indexOf(o.chatVisibility)), chatColors: o.chatColors,
    modelParts: parts, mainHand: o.mainHand === 'left' ? 0 : 1, textFiltering: false, allowsListing: o.allowServerListing ?? true, particles: Math.max(0, ['all', 'decreased', 'minimal'].indexOf(o.particles ?? 'all')),
  };
}
export function writeClientInfo(w: Writer, i: ClientInfo) {
  w.str(i.language); w.u8(i.viewDistance); w.varInt(i.chatVisibility); w.bool(i.chatColors); w.u8(i.modelParts); w.varInt(i.mainHand); w.bool(i.textFiltering); w.bool(i.allowsListing); w.varInt(i.particles);
}

/** MD5 (RFC 1321), for the offline UUID */
function md5Bytes(msg: Uint8Array): Uint8Array {
  const s = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
  const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
  const len = msg.length, n = (((len + 8) >> 6) + 1) * 64, b = new Uint8Array(n);
  b.set(msg); b[len] = 0x80;
  const dv = new DataView(b.buffer); dv.setUint32(n - 8, (len * 8) >>> 0, true); dv.setUint32(n - 4, Math.floor((len * 8) / 2 ** 32), true);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let off = 0; off < n; off += 64) {
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number, g: number;
      if (i < 16) { F = (B & C) | (~B & D); g = i; } else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; } else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; } else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + dv.getUint32(off + g * 4, true)) >>> 0;
      A = D; D = C; C = B; B = (B + ((F << s[i]) | (F >>> (32 - s[i])))) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  const out = new Uint8Array(16), ov = new DataView(out.buffer);
  ov.setUint32(0, a0, true); ov.setUint32(4, b0, true); ov.setUint32(8, c0, true); ov.setUint32(12, d0, true);
  return out;
}
