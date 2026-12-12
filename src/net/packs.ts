// A server's resource packs (ClientCommonPacketListenerImpl.handleResourcePackPush and DownloadedPackSource). The player is
// asked first (unless the server's entry says to take them, or to refuse those that are not required); a pack taken is
// fetched through the bridge (a browser may not fetch it from another site itself), checked against its SHA-1, put over the
// player's packs and the resources are loaded again. The server hears each step: accepted, downloaded, then loaded (or
// declined, failed to download, invalid address, failed to load, discarded).
import type { Game } from '../engine/game';
import { YesNoScreen } from '../ui/screens';
import { SystemToast } from '../ui/toasts';
import { GAME_VERSION } from './packets';
import { resourceFormatName } from '../engine/resourcepacks';

/** ServerboundResourcePackPacket.Action */
export const PACK = { LOADED: 0, DECLINED: 1, FAILED_DOWNLOAD: 2, ACCEPTED: 3, DOWNLOADED: 4, INVALID_URL: 5, FAILED_RELOAD: 6, DISCARDED: 7 } as const;
/** the server entry's choice for its packs (ServerData.ServerPackStatus) */
export type PackStatus = 'enabled' | 'disabled' | 'prompt';

interface Pending { id: string; url: string; hash: string }
/** the prompts on screen (PackConfirmScreen), which a second pack offered while one is open joins: the screen under it, the packs it asks about */
const prompts = new WeakMap<object, { parent: Game['ui']['screen']; requests: Pending[] }>();

export class ServerPacks {
  /** ServerPackManager.PackPromptStatus for this connection: what to do with a pack offered (PENDING asks) */
  private prompt: 'pending' | 'allowed' | 'declined';
  /** the packs this connection put in use or is fetching, by their ids (a pack pushed again under its id replaces it) */
  private live = new Map<string, number>();
  private serial = 0;
  private reload: Promise<void> | null = null;
  /** the download toast (DownloadedPackSource.createDownloadNotifier): its own toast for each batch of fetches, how many in it, begun, ended, failed */
  private batch: { id: string; total: number; count: number; done: number; failed: number } | null = null;
  private batches = 0;
  constructor(private g: Game, private answer: (id: string, action: number) => void, private status: () => PackStatus, private setStatus: (s: PackStatus) => void, private disconnect: (why: string) => void, private text: (c: unknown) => string, private who: { name: string; uuid: string }) {
    const s = status();
    this.prompt = s === 'enabled' ? 'allowed' : s === 'disabled' ? 'declined' : 'pending';
  }

  /** ClientCommonPacketListenerImpl.handleResourcePackPush */
  push(id: string, url: string, hash: string, required: boolean, prompt: unknown | null) {
    let u: URL | null = null;
    try { u = new URL(url); } catch { u = null; }
    if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) { this.answer(id, PACK.INVALID_URL); return; }
    const st = this.status();
    if (st !== 'prompt' && (!required || st !== 'disabled')) { this.pushPack(id, url, hash); return; }
    // PackConfirmScreen: one more pack offered while the question is up joins it
    const g = this.g, a = g.uiAssets, cur = g.ui.screen, open = cur ? prompts.get(cur) : undefined;
    const requests: Pending[] = open ? [...open.requests, { id, url, hash }] : [{ id, url, hash }];
    const parent = open ? open.parent : cur;
    const line2 = required ? '\u00a7e\u00a7l' + a.tr('multiplayer.requiredTexturePrompt.line2') + '\u00a7r' : a.tr('multiplayer.texturePrompt.line2');
    const msg = prompt ? a.tr('multiplayer.texturePrompt.serverPrompt', line2, '\u00a7r' + this.text(prompt)) : line2;
    const screen = new YesNoScreen(g, a.tr(required ? 'multiplayer.requiredTexturePrompt.line1' : 'multiplayer.texturePrompt.line1'), msg, (yes) => {
      g.ui.open(parent);
      if (yes) { this.setStatus('enabled'); this.allow(); }
      else {
        this.prompt = 'declined';
        if (required) this.disconnect(a.tr('multiplayer.requiredTexturePrompt.disconnect'));
        else this.setStatus('disabled');
      }
      for (const p of requests) this.pushPack(p.id, p.url, p.hash);
    }, a.tr(required ? 'gui.proceed' : 'gui.yes'), a.tr(required ? 'menu.disconnect' : 'gui.no'));
    prompts.set(screen, { parent, requests });
    g.ui.open(screen);
  }
  /** ServerPackManager.allowServerPacks */
  private allow() { this.prompt = 'allowed'; }
  /** ServerPackManager.pushPack: declined at once, or fetched, checked, put in use and the resources loaded again */
  private pushPack(id: string, url: string, hash: string) {
    if (this.prompt === 'declined') { this.answer(id, PACK.DECLINED); return; }
    // (the pack this one replaces goes without an answer)
    if (this.live.has(id)) this.g.resourcePacks.removeServer(id);
    const n = ++this.serial; this.live.set(id, n);
    this.answer(id, PACK.ACCEPTED);
    void this.fetchPack(id, n, url, hash);
  }
  private async fetchPack(id: string, n: number, url: string, hash: string) {
    if (!this.batch || this.batch.done >= this.batch.total) this.batch = { id: 'pack_download_' + ++this.batches, total: 0, count: 0, done: 0, failed: 0 };
    const b = this.batch; b.total++; b.count++;
    const toast = b.id, a = this.g.uiAssets, title = () => a.tr('download.pack.title', b.count, b.total);
    SystemToast.addOrUpdate(this.g, toast, title(), null);
    let zip: Uint8Array | null = null;
    try {
      // (vanilla's request headers: the bridge passes them on)
      const r = await fetch('/mcbridge/fetch?url=' + encodeURIComponent(url), { headers: { 'X-Mcweb-Bridge': '1', 'X-Minecraft-Username': this.who.name, 'X-Minecraft-UUID': this.who.uuid.replace(/-/g, ''), 'X-Minecraft-Version': GAME_VERSION, 'X-Minecraft-Version-ID': GAME_VERSION, 'X-Minecraft-Pack-Format': resourceFormatName() } });
      if (!r.ok || !r.body) throw new Error('HTTP ' + r.status);
      const total = Number(r.headers.get('content-length') ?? 0), parts: Uint8Array[] = [];
      let got = 0, shown = '';
      const reader = r.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value); got += value.length;
        if (this.live.get(id) !== n) { void reader.cancel(); b.done++; return; }
        // download.pack.progress.percent, or the bytes so far when the size is not known
        const msg = total > 0 ? a.tr('download.pack.progress.percent', Math.trunc((got * 100) / total)) : a.tr('download.pack.progress.bytes', humanBytes(got));
        if (msg !== shown) { shown = msg; SystemToast.addOrUpdate(this.g, toast, title(), msg); }
      }
      zip = new Uint8Array(got); let o = 0; for (const p of parts) { zip.set(p, o); o += p.length; }
      // (the SHA-1 the server gave, when it is one)
      if (/^[0-9a-f]{40}$/i.test(hash)) {
        const sum = [...new Uint8Array(await crypto.subtle.digest('SHA-1', zip.buffer as ArrayBuffer))].map((x) => x.toString(16).padStart(2, '0')).join('');
        if (sum !== hash.toLowerCase()) throw new Error('hash mismatch (' + sum + ')');
      }
    } catch (e) {
      console.warn('server resource pack', url, e);
      zip = null;
    }
    b.done++;
    if (this.live.get(id) !== n) return;
    if (!zip) b.failed++;
    if (b.done === b.total) {
      if (b.failed > 0) SystemToast.addOrUpdate(this.g, toast, a.tr('download.pack.failed', b.failed, b.total), null);
      else SystemToast.forceHide(this.g, toast);
    }
    if (!zip) { this.live.delete(id); this.answer(id, PACK.FAILED_DOWNLOAD); return; }
    this.answer(id, PACK.DOWNLOADED);
    // (a pack without its pack.mcmeta is not loaded: the activation fails)
    if (!this.g.resourcePacks.addServer(id, zip)) { this.live.delete(id); this.answer(id, PACK.FAILED_RELOAD); return; }
    await this.reloadOnce();
    if (this.live.get(id) === n) this.answer(id, PACK.LOADED);
  }
  /** the resources loaded again once for packs that are ready together (after a reload already under way, which began without them) */
  private reloadOnce(): Promise<void> {
    if (!this.reload) this.reload = (async () => {
      await new Promise((r) => setTimeout(r, 50));
      while (this.g.isReloading) await this.g.reloadResourcePacks();
      await this.g.reloadResourcePacks();
    })().finally(() => { this.reload = null; });
    return this.reload;
  }
  /** ClientCommonPacketListenerImpl.handleResourcePackPop: one pack, or all of them, taken out of use (the server hears nothing) */
  pop(id: string | null) {
    const list = id === null ? [...this.live.keys()] : [id];
    let changed = false;
    for (const p of list) { if (this.g.resourcePacks.removeServer(p)) changed = true; this.live.delete(p); }
    if (changed) void this.reloadOnce();
  }
  /** DownloadedPackSource.cleanupAfterDisconnect: the server's packs go, and the resources are loaded again without them */
  clear() {
    this.live.clear();
    if (this.g.resourcePacks.removeServer(null)) void this.reloadOnce();
  }
}
/** Unit.humanReadable: bytes as B, KiB, MiB or GiB */
function humanBytes(n: number): string {
  const u = ['B', 'KiB', 'MiB', 'GiB']; let i = 0, v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return i === 0 ? n + ' B' : v.toFixed(1) + ' ' + u[i];
}
