// The debug key combinations (KeyboardHandler.handleDebugKeys): what the keys do while the debug modifier (F3) is held,
// and the line overlays some of them switch on (entity hit boxes, chunk borders).
import type { Game } from './game';
import { GameModeSwitcherScreen } from '../ui/screens';
import { reducedInfo, toggleDebugOptions, DebugOptionsScreen } from '../ui/debugscreen';
import { javaFixed } from '../game/cmd/javanum';
import type { GameMode } from '../game/survival';

export interface LineBatch { rgba: number[]; /** camera relative end points, two per line */ pts: number[]; }
const box = (out: number[], x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
  for (const [a, b, c] of [[x0, y0, z0], [x0, y1, z0], [x0, y0, z1], [x0, y1, z1]]) out.push(a, b, c, x1, b, c);
  for (const [a, b, c] of [[x0, y0, z0], [x1, y0, z0], [x0, y0, z1], [x1, y0, z1]]) out.push(a, b, c, a, y1, c);
  for (const [a, b, c] of [[x0, y0, z0], [x1, y0, z0], [x0, y1, z0], [x1, y1, z0]]) out.push(a, b, c, a, b, z1);
};

export class DebugKeys {
  /** DebugScreenEntries.ENTITY_HITBOXES and CHUNK_BORDERS, as the debug screen's list has them now */
  get hitboxes() { return this.game.debugOverlay.list.isCurrentlyEnabled('entity_hitboxes'); }
  get chunkBorders() { return this.game.debugOverlay.list.isCurrentlyEnabled('chunk_borders'); }
  constructor(private game: Game) {}
  private say(key: string, ...a: (string | number)[]) { this.game.debugChat(this.game.uiAssets.tr(key, ...a)); }
  private clip(text: string) { void navigator.clipboard?.writeText(text).catch(() => {}); }

  /** the debug keys with no world (the title screen and its menus): the debug options and the debug screen's charts */
  handleMenu(key: string): boolean {
    const g = this.game, k = g.options.keys;
    let did = false;
    if (k.debugDebugOptions.matches(key)) { toggleDebugOptions(g); did = true; }
    if (k.debugFpsCharts.matches(key)) { g.debugOverlay.toggleFpsCharts(); did = true; }
    if (k.debugLightmapTexture.matches(key)) { g.debugOverlay.toggleLightmapTexture(); did = true; }
    for (const none of [k.debugProfilingChart, k.debugNetworkCharts]) if (none.matches(key)) did = true;
    if (did && g.ui.screen instanceof DebugOptionsScreen) g.ui.screen.refresh();
    return did;
  }
  /** true when the key did something: it then does not act as a normal key, and releasing F3 leaves the overlay alone */
  handle(key: string, e: KeyboardEvent): boolean {
    const g = this.game, k = g.options.keys, o = g.options, sv = g.survival, p = g.player;
    let did = false;
    if (k.debugReloadChunk.matches(key)) { g.world.reloadAll(); this.say('debug.reload_chunks.message'); did = true; }
    // (the debug renderers are entries of the debug screen's list: always on, or with the overlay while it shows)
    const list = g.debugOverlay.list, reduced = reducedInfo(g);
    if (k.debugShowHitboxes.matches(key) && !reduced) { this.say(list.toggleStatus('entity_hitboxes') ? 'debug.show_hitboxes.on' : 'debug.show_hitboxes.off'); did = true; }
    if (k.debugClearChat.matches(key)) { g.chatHud.clear(false); did = true; }
    if (k.debugShowChunkBorders.matches(key) && !reduced) { this.say(list.toggleStatus('chunk_borders') ? 'debug.chunk_boundaries.on' : 'debug.chunk_boundaries.off'); did = true; }
    if (k.debugShowAdvancedTooltips.matches(key)) { o.advancedItemTooltips = !o.advancedItemTooltips; this.say(o.advancedItemTooltips ? 'debug.advanced_tooltips.on' : 'debug.advanced_tooltips.off'); o.save(); did = true; }
    if (k.debugCopyRecreateCommand.matches(key)) { if (!reduced) this.copyRecreateCommand(); did = true; }
    if (k.debugSpectate.matches(key)) {
      // spectator and back to the mode before it
      if (!g.cheats) this.say('debug.creative_spectator.error');
      else if (!sv.spectator) g.setGameMode('spectator');
      else g.setGameMode(sv.previousMode ?? 'creative');
      did = true;
    }
    if (k.debugSwitchGameMode.matches(key) && !g.ui.screen) {
      if (g.cheats) g.ui.open(new GameModeSwitcherScreen(g)); else this.say('debug.gamemodes.error');
      did = true;
    }
    // F3 + F6: the debug options (DebugOptionsScreen), opened or closed
    if (k.debugDebugOptions.matches(key)) { toggleDebugOptions(g); did = true; }
    // texture dumps, the profiler and its chart, the network charts and the order of transparent things have no counterpart here
    // F3 + T: the resources loaded again (the packs read anew)
    if (k.debugReloadResourcePacks.matches(key)) { this.say('debug.reload_resourcepacks.message'); void g.reloadResourcePacks(); did = true; }
    for (const none of [k.debugDumpDynamicTextures, k.debugProfiling, k.debugProfilingChart, k.debugNetworkCharts, k.debugImprovedTransparency]) if (none.matches(key)) did = true;
    // F3 + 2: the frame (and tick) time charts; F3 + 4: the light map
    if (k.debugFpsCharts.matches(key)) { g.debugOverlay.toggleFpsCharts(); did = true; }
    if (k.debugLightmapTexture.matches(key)) { g.debugOverlay.toggleLightmapTexture(); did = true; }
    if (k.debugFocusPause.matches(key)) { o.pauseOnLostFocus = !o.pauseOnLostFocus; o.save(); this.say(o.pauseOnLostFocus ? 'debug.pause_focus.on' : 'debug.pause_focus.off'); did = true; }
    if (k.debugCopyLocation.matches(key) && !reduced) {
      this.say('debug.copy_location.message');
      const f2 = (v: number) => javaFixed(v, 2);
      this.clip(`/execute in ${g.world.dim} run tp @s ${f2(p.x)} ${f2(p.y)} ${f2(p.z)} ${f2(p.yaw)} ${f2(p.pitch)}`);
      did = true;
    }
    if (k.debugDumpVersion.matches(key)) {
      const v = g.uiAssets.version, tr = (key2: string, ...a: (string | number)[]) => g.chat(g.uiAssets.tr(key2, ...a), 'client');
      this.say('debug.version.header');
      if (v) {
        tr('commands.version.id', v.id); tr('commands.version.name', v.name); tr('commands.version.data', v.world_version); tr('commands.version.series', v.series_id);
        tr('commands.version.protocol', v.protocol_version, '0x' + Number(v.protocol_version).toString(16)); tr('commands.version.build_time', v.build_time);
        tr('commands.version.pack.resource', `${v.pack_version?.resource_major}.${v.pack_version?.resource_minor}`); tr('commands.version.pack.data', `${v.pack_version?.data_major}.${v.pack_version?.data_minor}`);
        tr(v.stable ? 'commands.version.stable.yes' : 'commands.version.stable.no');
      }
      did = true;
    }
    void e;
    // (KeyboardHandler: the debug options show what a debug key changed)
    if (did && g.ui.screen instanceof DebugOptionsScreen) g.ui.screen.refresh();
    return did;
  }
  /** F3 + I: the command that would recreate the block or the mob under the crosshair, on the clipboard */
  private copyRecreateCommand() {
    const g = this.game, h = g.hit, m = g.mobHit;
    if (m) { this.clip(`/summon minecraft:${m.def.type} ${javaFixed(m.x, 2)} ${javaFixed(m.y, 2)} ${javaFixed(m.z, 2)}`); this.say('debug.inspect.client.entity'); return; }
    if (!h) return;
    const props = Object.entries(g.blocks.propsOf(h.state)).map(([k, v]) => `${k}=${v}`).join(',');
    this.clip(`/setblock ${h.x} ${h.y} ${h.z} minecraft:${g.blocks.name(h.state)}${props ? '[' + props + ']' : ''}`);
    this.say('debug.inspect.client.block');
  }

  /** the line overlays of this frame, relative to the camera at (cx, cy, cz) */
  lines(cx: number, cy: number, cz: number, partial: number, showSelf: boolean): LineBatch[] {
    const out: LineBatch[] = [], g = this.game;
    if (this.hitboxes) {
      // EntityHitboxDebugRenderer: the box in white, the eye level in red, two blocks of the view direction in blue
      const white: number[] = [], red: number[] = [], blue: number[] = [];
      const add = (x: number, y: number, z: number, hw: number, h: number, eye: number | null, yaw: number, pitch: number) => {
        const rx = x - cx, ry = y - cy, rz = z - cz;
        box(white, rx - hw, ry, rz - hw, rx + hw, ry + h, rz + hw);
        if (eye === null) return;
        box(red, rx - hw, ry + eye - 0.01, rz - hw, rx + hw, ry + eye + 0.01, rz + hw);
        const yr = (yaw * Math.PI) / 180, pr = (pitch * Math.PI) / 180, c = Math.cos(pr), vx = -Math.sin(yr) * c * 2, vy = -Math.sin(pr) * 2, vz = Math.cos(yr) * c * 2;
        blue.push(rx, ry + eye, rz, rx + vx, ry + eye + vy, rz + vz);
      };
      for (const m of g.mobs.list) {
        if (m.removed || Math.abs(m.x - cx) > 96 || Math.abs(m.z - cz) > 96) continue;
        add(m.ox + (m.x - m.ox) * partial, m.oy + (m.y - m.oy) * partial, m.oz + (m.z - m.oz) * partial, m.width / 2, m.height, m.eyeHeight, m.yHeadRot, m.xRot);
      }
      for (const e of g.survival.entities.items) add(e.ox + (e.x - e.ox) * partial, e.oy + (e.y - e.oy) * partial, e.oz + (e.z - e.oz) * partial, 0.125, 0.25, null, 0, 0);
      if (showSelf) { const p = g.player; add(p.ox + (p.x - p.ox) * partial, p.oy + (p.y - p.oy) * partial, p.oz + (p.z - p.oz) * partial, 0.3, p.height, p.eyeHeight, p.yaw, p.pitch); }
      out.push({ rgba: [1, 1, 1, 1], pts: white }, { rgba: [1, 0, 0, 1], pts: red }, { rgba: [0, 0, 1, 1], pts: blue });
    }
    if (this.chunkBorders) {
      // ChunkBorderRenderer: the chunk the camera entity stands in
      const p = g.player, x0 = Math.floor(p.x / 16) * 16 - cx, z0 = Math.floor(p.z / 16) * 16 - cz, y0 = -64 - cy, y1 = 320 - cy;
      const redL: number[] = [], yellow: number[] = [], cyan: number[] = [], major: number[] = [];
      for (let x = -16; x <= 32; x += 16) for (let z = -16; z <= 32; z += 16) redL.push(x0 + x, y0, z0 + z, x0 + x, y1, z0 + z);
      for (let x = 2; x < 16; x += 2) { const l = x % 4 === 0 ? cyan : yellow; l.push(x0 + x, y0, z0, x0 + x, y1, z0, x0 + x, y0, z0 + 16, x0 + x, y1, z0 + 16); }
      for (let z = 2; z < 16; z += 2) { const l = z % 4 === 0 ? cyan : yellow; l.push(x0, y0, z0 + z, x0, y1, z0 + z, x0 + 16, y0, z0 + z, x0 + 16, y1, z0 + z); }
      const ring = (l: number[], y: number) => l.push(x0, y, z0, x0, y, z0 + 16, x0, y, z0 + 16, x0 + 16, y, z0 + 16, x0 + 16, y, z0 + 16, x0 + 16, y, z0, x0 + 16, y, z0, x0, y, z0);
      for (let y = -64; y <= 320; y += 2) ring(y % 8 === 0 ? cyan : yellow, y - cy);
      for (let x = 0; x <= 16; x += 16) for (let z = 0; z <= 16; z += 16) major.push(x0 + x, y0, z0 + z, x0 + x, y1, z0 + z);
      for (let y = -64; y <= 320; y += 16) ring(major, y - cy);
      const sy = Math.floor(p.y / 16) * 16 - cy; box(major, x0, sy, z0, x0 + 16, sy + 16, z0 + 16);
      out.push({ rgba: [1, 0, 0, 0.5], pts: redL }, { rgba: [1, 1, 0, 1], pts: yellow }, { rgba: [0, 155 / 255, 155 / 255, 1], pts: cyan }, { rgba: [0.25, 0.25, 1, 1], pts: major });
    }
    return out;
  }
}
export type { GameMode };
