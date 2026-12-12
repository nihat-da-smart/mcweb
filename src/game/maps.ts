// Maps (MapItem, EmptyMapItem, MapItemSavedData, MapColor): an empty map becomes a map of the 128 by 128 area around where
// it was used (each pixel one block, or 2, 4, 8 or 16 when zoomed out), drawn in while it is held: the top block's map
// colour, shaded by how the ground rises to the north, water by its depth. The holder shows as a pointer (at the edge when
// off the map), maps in frames as green markers, banners clicked with the map as flags; explorer maps point at a structure
// over a sketch of the coast. Kept with the world.
import type { Game } from '../engine/game';
import type { ItemStack } from './items';
import { F } from '../shared/stateinfo';
import { MIN_Y, HEIGHT } from '../engine/world';
import { sinT } from '../gen/num';

/** MapColor: the colour of each of the 62 map colours, by id (0 is none, drawn see-through) */
export const MAP_PALETTE = [0, 8368696, 16247203, 13092807, 16711680, 10526975, 10987431, 31744, 16777215, 10791096, 9923917, 7368816, 4210943, 9402184, 16776437, 14188339, 11685080, 6724056, 15066419, 8375321, 15892389, 5000268, 10066329, 5013401, 8339378, 3361970, 6704179, 6717235, 10040115, 1644825, 16445005, 6085589, 4882687, 55610, 8476209, 7340544, 13742497, 10441252, 9787244, 7367818, 12223780, 6780213, 10505550, 3746083, 8874850, 5725276, 8014168, 4996700, 4993571, 5001770, 9321518, 2430480, 12398641, 9715553, 6035741, 1474182, 3837580, 5647422, 1356933, 6579300, 14200723, 8365974];
/** MapColor.Brightness: LOW, NORMAL, HIGH, LOWEST */
const BRIGHT = [180, 220, 255, 135];
const LOW = 0, NORMAL = 1, HIGH = 2, LOWEST = 3;
const NONE = 0, WATER = 12, ORANGE = 15, BROWN = 26;
/** MapDecorationTypes: the sprite of each kind, whether it shows on a map in a frame, and whether it counts to the 256 */
export const DECORATIONS: Record<string, [string, boolean, boolean]> = {
  player: ['player', false, true], frame: ['frame', true, true], red_marker: ['red_marker', false, true], blue_marker: ['blue_marker', false, true],
  target_x: ['target_x', true, false], target_point: ['target_point', true, false], player_off_map: ['player_off_map', false, true], player_off_limits: ['player_off_limits', false, true],
  mansion: ['woodland_mansion', true, false], monument: ['ocean_monument', true, false], red_x: ['red_x', true, false],
  village_desert: ['desert_village', true, false], village_plains: ['plains_village', true, false], village_savanna: ['savanna_village', true, false], village_snowy: ['snowy_village', true, false], village_taiga: ['taiga_village', true, false],
  jungle_temple: ['jungle_temple', true, false], swamp_hut: ['swamp_hut', true, false], trial_chambers: ['trial_chambers', true, false], abandoned_camp: ['abandoned_camp', true, false],
  ancient_city: ['ancient_city', true, false], desert_pyramid: ['desert_pyramid', true, false], mineshaft: ['mineshaft', true, false], ocean_ruin_warm: ['warm_ocean_ruins', true, false],
};
for (const c of ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black']) DECORATIONS['banner_' + c] = [c + '_banner', true, true];

/** MapDecoration: its kind, where on the map (-128 to 127, half pixels from the middle), turned by sixteenths, its name */
export interface Decoration { type: string; x: number; y: number; rot: number; name?: string }
/** MapItemSavedData */
export interface MapData {
  id: number; centerX: number; centerZ: number; scale: number; dim: string;
  colors: Uint8Array; locked: boolean; tracking: boolean; unlimited: boolean;
  decorations: Map<string, Decoration>;
  /** banners marked on it (by their position: colour and name), and the frames it hangs in (by position: entity, facing) */
  banners: Map<string, { x: number; y: number; z: number; color: string; name?: string }>;
  frames: Map<string, { x: number; y: number; z: number; rot: number; entity: number }>;
  trackedCount: number;
  /** HoldingPlayer.step: which sixteenth of the columns is drawn in next */
  step: number;
  /** bumped on every change of the picture, and the picture as drawn last (for the texture) */
  version: number; rgba: Uint8Array | null; rgbaVersion: number; dirty: boolean;
}
/** a map's looks for drawing: its texture name and its decorations (with their sprites) */
export interface MapLook { tex: string; decorations: { sprite: string; x: number; y: number; rot: number; frame: boolean; name?: string }[] }

export class Maps {
  data = new Map<number, MapData>(); next = 0;
  /** the map colour id of every block state (BlockState.getMapColor) */
  private colorOf: Uint8Array;
  private metaDirty = false;
  constructor(private g: Game) {
    const info = g.info, byRgb = new Map<number, number>();
    MAP_PALETTE.forEach((c, i) => { if (i > 0) byRgb.set(c, i); });
    this.colorOf = new Uint8Array(info.count);
    for (let s = 0; s < info.count; s++) this.colorOf[s] = byRgb.get(info.mapColor[s]) ?? NONE;
  }
  clear() { this.data.clear(); this.next = 0; }
  /**
   * ClientboundMapItemDataPacket.applyToMap (ClientPacketListener.handleMapItemData): a server's map, made the first time with
   * its scale and lock; its decorations all anew (addClientSideDecorations), a rectangle of its colours
   */
  fromServer(id: number, scale: number, locked: boolean, decorations: Decoration[] | null, patch: { x: number; y: number; w: number; h: number; colors: Uint8Array } | null) {
    let d = this.data.get(id);
    if (!d) { d = this.fresh(id, 0, 0, scale, false, false, this.g.dim, locked); this.data.set(id, d); }
    if (decorations) {
      d.decorations.clear(); d.trackedCount = 0;
      decorations.forEach((e, i) => { d!.decorations.set('icon-' + i, e); if (DECORATIONS[e.type]?.[2]) d!.trackedCount++; });
    }
    if (patch) {
      for (let i = 0; i < patch.w; i++) for (let j = 0; j < patch.h; j++) d.colors[patch.x + i + (patch.y + j) * 128] = patch.colors[i + j * patch.w];
      d.version++;
    }
  }
  /** MapItem.getSavedData: the data of a stack's map_id component */
  of(st: ItemStack | null | undefined): MapData | null { return st && st.map !== undefined ? this.data.get(st.map) ?? null : null; }
  private fresh(id: number, x: number, z: number, scale: number, tracking: boolean, unlimited: boolean, dim: string, locked = false): MapData {
    return { id, centerX: x, centerZ: z, scale, dim, colors: new Uint8Array(16384), locked, tracking, unlimited, decorations: new Map(), banners: new Map(), frames: new Map(), trackedCount: 0, step: 0, version: 1, rgba: null, rgbaVersion: 0, dirty: true };
  }
  /** MapItemSavedData.createFresh: the map centred on the grid of its size that holds the point; and MapItem.createNewSavedData */
  create(x: number, z: number, scale: number, tracking: boolean, unlimited: boolean, dim = this.g.dim): MapData {
    const size = 128 * (1 << scale), ax = Math.floor((x + 64) / size), az = Math.floor((z + 64) / size);
    const d = this.fresh(this.next++, ax * size + (size >> 1) - 64, az * size + (size >> 1) - 64, scale, tracking, unlimited, dim);
    this.data.set(d.id, d); this.metaDirty = true;
    return d;
  }
  /** EmptyMapItem.use: a map of where the player stands, in their hand or the inventory */
  useEmpty(): number {
    const g = this.g, sv = g.survival, inv = sv.inv, held = inv.held; if (!held || held.id !== 'map') return 0;
    const p = g.player, d = this.create(Math.floor(p.x), Math.floor(p.z), 0, true, false);
    const map: ItemStack = { id: 'filled_map', count: 1, map: d.id };
    if (!sv.creative) held.count--;
    g.sounds.play('ui.cartography_table.take_result', 1, 1, [p.x, p.y, p.z]);
    if (held.count <= 0) inv.items[inv.heldSlot] = map;
    else { sv.inv.add(map); if (map.count > 0) sv.throwItem(map); }
    return 1;
  }

  // ---------------- what the holder sees
  /** Inventory.tick for the maps the player carries (MapItem.inventoryTick): their markers, and the ones in hand drawn in */
  tick() {
    const g = this.g, sv = g.survival, inv = sv.inv; if (sv.dead || sv.spectator) return;
    for (let i = 0; i < inv.items.length; i++) {
      const st = inv.items[i], d = this.of(st); if (!d) continue;
      this.tickCarried(d);
      if (st!.mapDecorations) this.addStatic(d, st!);
      if (!d.locked && (i === inv.selected || i === 40)) this.update(d);
    }
    // ServerEntity.sendChanges: every ten ticks the maps in frames are told where they hang
    if (g.gameTime % 10 === 0) for (const f of g.itemFrames.list) { const d = !f.removed ? this.of(f.item) : null; if (d) this.tickFrame(d, f); }
  }
  /** MapItemSavedData.tickCarriedBy for the player: their pointer while they have the map */
  private tickCarried(d: MapData) {
    const g = this.g, p = g.player;
    if (g.dim === d.dim && d.tracking) this.addDecoration(d, 'player', 'Player', p.x, p.z, p.yaw);
    else this.removeDecoration(d, 'Player');
    // MapDecorations (the target of an explorer map) are kept on the stack and copied in when missing
  }
  /** the decorations an explorer map carries (MAP_DECORATIONS), added to its data when missing */
  addStatic(d: MapData, st: ItemStack) {
    for (const [k, e] of Object.entries(st.mapDecorations ?? {})) if (!d.decorations.has(k)) this.addDecoration(d, k, k, e.x, e.z, e.rotation, e.type);
  }
  private tickFrame(d: MapData, f: { id: number; x: number; y: number; z: number; dir: number }) {
    if (!d.tracking) return;
    // (the frame's own block, the way it faces as Direction.get2DDataValue times 90)
    const rot = ([0, 0, 2, 0, 1, 3][f.dir] ?? 0) * 90, key = f.x + ',' + f.y + ',' + f.z, old = d.frames.get(key);
    if (old && old.entity !== f.id) this.removeDecoration(d, 'frame-' + old.entity);
    this.addDecoration(d, 'frame', 'frame-' + f.id, f.x, f.z, rot);
    if (!old || old.entity !== f.id || old.rot !== rot) { d.frames.set(key, { x: f.x, y: f.y, z: f.z, rot, entity: f.id }); this.metaDirty = true; d.dirty = true; }
  }
  /** MapItemSavedData.removedFromFrame */
  removedFromFrame(st: ItemStack | null, f: { id: number; x: number; y: number; z: number }) {
    const d = this.of(st); if (!d) return;
    this.removeDecoration(d, 'frame-' + f.id); d.frames.delete(f.x + ',' + f.y + ',' + f.z); d.dirty = true;
  }
  /** MapItemSavedData.addDecoration (the type given when the key is not one), with calculateDecorationLocationAndType */
  private addDecoration(d: MapData, typeOrKey: string, key: string, x: number, z: number, yRot: number, type = typeOrKey, name?: string) {
    const s = 1 << d.scale, dx = Math.fround((x - d.centerX) / s), dz = Math.fround((z - d.centerZ) / s);
    const inside = dx >= -63 && dz >= -63 && dx <= 63 && dz <= 63;
    let kind = type;
    if (type === 'player') { if (!inside) { if (Math.abs(dx) < 320 && Math.abs(dz) < 320) kind = 'player_off_map'; else if (d.unlimited) kind = 'player_off_limits'; else { this.removeDecoration(d, key); return; } } }
    else if (!inside && !d.unlimited) { this.removeDecoration(d, key); return; }
    const clamp = (v: number) => (v <= -63 ? -128 : v >= 63 ? 127 : Math.trunc(Math.fround(v * 2 + 0.5)) << 24 >> 24);
    const nd: Decoration = { type: kind, x: clamp(dx), y: clamp(dz), rot: this.rotation(d, yRot), name };
    const old = d.decorations.get(key);
    if (old && old.type === nd.type && old.x === nd.x && old.y === nd.y && old.rot === nd.rot && old.name === nd.name) return;
    if (old && DECORATIONS[old.type]?.[2]) d.trackedCount--;
    if (DECORATIONS[kind]?.[2]) d.trackedCount++;
    d.decorations.set(key, nd); d.version++;
  }
  private removeDecoration(d: MapData, key: string) {
    const old = d.decorations.get(key); if (!old) return;
    d.decorations.delete(key); if (DECORATIONS[old.type]?.[2]) d.trackedCount--;
    d.version++;
  }
  /** MapItemSavedData.calculateRotation: by sixteenths of the turn; in the Nether a needle that spins wildly */
  private rotation(d: MapData, yRot: number): number {
    if (d.dim === 'minecraft:the_nether') { const s = Math.trunc(this.g.gameTime / 10); return (Math.imul(Math.imul(s, s), 34187121) + s * 121) >> 15 & 15; }
    return Math.trunc(((yRot < 0 ? yRot - 8 : yRot + 8) * 16) / 360) << 24 >> 24;
  }

  // ---------------- drawing in (MapItem.update)
  /** the highest block that is not air in a column (Heightmap WORLD_SURFACE), for a loaded column */
  private surface(blocks: Uint16Array, lx: number, lz: number): number {
    const b = lz * 16 + lx, air = this.g.info.flags;
    for (let y = HEIGHT - 1; y >= 0; y--) { const s = blocks[y * 256 + b]; if (s !== 0 && !(air[s] & F.AIR)) return y + MIN_Y; }
    return MIN_Y - 1;
  }
  /** MapItem.update: a sixteenth of the columns around the holder each tick (and the next one too where something changed) */
  update(d: MapData) {
    const g = this.g, p = g.player, w = g.world, info = g.info; if (g.dim !== d.dim) return;
    const scale = 1 << d.scale, cx = d.centerX, cz = d.centerZ;
    const px = Math.trunc(Math.floor(p.x - cx) / scale) + 64, pz = Math.trunc(Math.floor(p.z - cz) / scale) + 64;
    const ceiling = !!g.dimType()?.has_ceiling;
    let radius = Math.trunc(128 / scale); if (ceiling) radius = Math.trunc(radius / 2);
    d.step++;
    let consecutive = false;
    for (let ix = px - radius + 1; ix < px + radius; ix++) {
      if ((ix & 15) !== (d.step & 15) && !consecutive) continue;
      consecutive = false;
      let prevHeight = 0;
      for (let iy = pz - radius - 1; iy < pz + radius; iy++) {
        if (ix < 0 || iy < -1 || ix >= 128 || iy >= 128) continue;
        const dist2 = (ix - px) * (ix - px) + (iy - pz) * (iy - pz), ditherBlack = dist2 > (radius - 2) * (radius - 2);
        const ax = (Math.trunc(cx / scale) + ix - 64) * scale, az = (Math.trunc(cz / scale) + iy - 64) * scale;
        const chunk = w.at(ax, az); if (!chunk || !chunk.blocks || !w.isLoaded(ax, az)) continue;
        const counts = new Map<number, number>(); let depth = 0, height = 0;
        const add = (c: number, n = 1) => counts.set(c, (counts.get(c) ?? 0) + n);
        if (ceiling) {
          // a ceiling over the world: a noise of dirt and stone
          let n = (ax + Math.imul(az, 231871)) | 0; n = (Math.imul(Math.imul(n, n), 31287121) + Math.imul(n, 11)) | 0;
          if (((n >> 20) & 1) === 0) add(this.colorOf[this.g.blocks.id('dirt')], 10); else add(this.colorOf[this.g.blocks.id('stone')], 100);
          height = 100;
        } else {
          for (let ddx = 0; ddx < scale; ddx++) for (let ddz = 0; ddz < scale; ddz++) {
            const bx = ax + ddx, bz = az + ddz, c = w.at(bx, bz); if (!c || !c.blocks) continue;
            const lx = bx & 15, lz = bz & 15, col = lz * 16 + lx;
            let y = this.surface(c.blocks, lx, lz) + 1, s: number;
            if (y <= MIN_Y) s = this.g.blocks.id('bedrock');
            else {
              do { y--; s = c.blocks[(y - MIN_Y) * 256 + col]; } while (this.colorOf[s] === NONE && y > MIN_Y);
              if (y > MIN_Y && info.fluid[s] !== 0) {
                // water depth: down to the first block without a fluid
                let sy = y - 1, below: number;
                do { below = c.blocks[(sy - MIN_Y) * 256 + col]; sy--; depth++; } while (sy > MIN_Y && info.fluid[below] !== 0);
                // MapItem.getCorrectStateForFluidBlock: a fluid in a block that is not solid on top shows as the fluid
                if (((info.sturdy[s] >> 1) & 1) === 0) s = (info.fluid[s] & 3) === 2 ? this.g.blocks.id('lava') : this.g.blocks.id('water');
              }
            }
            this.checkBanners(d, bx, bz);
            height += y / (scale * scale);
            add(this.colorOf[s]);
          }
        }
        depth = Math.trunc(depth / (scale * scale));
        // Multisets.copyHighestCountFirst: the most common colour (the first seen among equals)
        let color = NONE, best = 0; for (const [c, n] of counts) if (n > best) { best = n; color = c; }
        let br: number;
        if (color === WATER) { const diff = depth * 0.1 + ((ix + iy) & 1) * 0.2; br = diff < 0.5 ? HIGH : diff > 0.9 ? LOW : NORMAL; }
        else { const diff = ((height - prevHeight) * 4) / (scale + 4) + (((ix + iy) & 1) - 0.5) * 0.4; br = diff > 0.6 ? HIGH : diff < -0.6 ? LOW : NORMAL; }
        prevHeight = height;
        if (iy >= 0 && dist2 < radius * radius && (!ditherBlack || ((ix + iy) & 1) !== 0)) consecutive = this.updateColor(d, ix, iy, (color << 2) | br) || consecutive;
      }
    }
  }
  private updateColor(d: MapData, x: number, y: number, c: number): boolean {
    if (d.colors[x + y * 128] === c) return false;
    d.colors[x + y * 128] = c; d.version++; d.dirty = true; return true;
  }

  // ---------------- banners
  /** MapItem.useOn a banner (MapItemSavedData.toggleBanner): marks it on the map with its colour and name, or takes the mark off */
  toggleBanner(st: ItemStack, x: number, y: number, z: number): boolean {
    const d = this.of(st); if (!d) return false;
    const s = 1 << d.scale, xd = (x + 0.5 - d.centerX) / s, yd = (z + 0.5 - d.centerZ) / s;
    if (!(xd >= -63 && yd >= -63 && xd <= 63 && yd <= 63)) return false;
    const b = this.bannerAt(x, y, z); if (!b) return false;
    const key = 'banner-' + x + ',' + y + ',' + z, old = d.banners.get(key);
    if (old && old.color === b.color && old.name === b.name) { d.banners.delete(key); this.removeDecoration(d, key); d.dirty = true; return true; }
    if (d.trackedCount > 256) return false;
    d.banners.set(key, { x, y, z, color: b.color, name: b.name });
    this.addDecoration(d, 'banner_' + b.color, key, x + 0.5, z + 0.5, 180, 'banner_' + b.color, b.name);
    d.dirty = true;
    return true;
  }
  /** MapBanner.fromWorld: the banner's colour and the name it was given */
  private bannerAt(x: number, y: number, z: number): { color: string; name?: string } | null {
    const g = this.g, s = g.world.getState(x, y, z), name = g.blocks.name(s);
    if (!g.info.isA(name, 'AbstractBannerBlock')) return null;
    const e = g.survival.blockEntities.get(x, y, z);
    return { color: name.replace(/_wall_banner$|_banner$/, ''), name: e?.customName };
  }
  /** MapItemSavedData.checkBanners: a marked banner that has gone (or changed) loses its mark */
  private checkBanners(d: MapData, x: number, z: number) {
    if (!d.banners.size) return;
    for (const [key, b] of d.banners) {
      if (b.x !== x || b.z !== z) continue;
      const cur = this.bannerAt(b.x, b.y, b.z);
      if (!cur || cur.color !== b.color || cur.name !== b.name) { d.banners.delete(key); this.removeDecoration(d, key); d.dirty = true; }
    }
  }

  // ---------------- zooming, locking, copying (MapItem.onCraftedPostProcess)
  /** MapItem.onCraftedPostProcess: a map taken from a crafting table or cartography table to be zoomed out or locked gets its new map */
  postProcess(st: ItemStack) {
    const post = st.mapPost; if (!post) return;
    delete st.mapPost;
    const d = this.of(st); if (!d) return;
    if (post === 'scale') {
      // MapItem.scaleMap (MapItemSavedData.scaled): a new map one step further out around the same middle
      st.map = this.create(d.centerX, d.centerZ, Math.min(Math.max(d.scale + 1, 0), 4), d.tracking, d.unlimited, d.dim).id;
    } else {
      // MapItem.lockMap (MapItemSavedData.locked): a copy that is drawn in no more
      const n = this.fresh(this.next++, d.centerX, d.centerZ, d.scale, d.tracking, d.unlimited, d.dim, true);
      for (const [k, v] of d.banners) n.banners.set(k, { ...v });
      for (const [k, v] of d.decorations) n.decorations.set(k, { ...v });
      n.trackedCount = d.trackedCount; n.colors.set(d.colors);
      this.data.set(n.id, n); this.metaDirty = true;
      st.map = n.id;
    }
  }

  // ---------------- explorer maps (ExplorationMapFunction)
  /**
   * ExplorationMapFunction.run: a map of the nearest of the structures, zoomed out, with its mark and a sketch of the water
   * around. The structure is looked for by the generator: the map is there at once and shows the place when it is found
   * (an empty map if nothing is found within the search)
   */
  explore(st: ItemStack, destination: string, decoration: string, zoom: number, radius: number, x: number, y: number, z: number): ItemStack {
    const g = this.g, d = this.fresh(this.next++, 0, 0, zoom, true, true, g.dim);
    this.data.set(d.id, d); this.metaDirty = true;
    st.map = d.id;
    // (a #tag of structures, or one; the generator searches its usual hundred cells out, whatever the function's radius)
    const tag = destination.startsWith('#'), bare = tag ? destination.slice(1) : destination, full = bare.includes(':') ? bare : 'minecraft:' + bare;
    const ids: string[] = tag ? (g.worldgen.structureTags?.[full] ?? []).map(String) : [full];
    void radius;
    void g.world.ask({ type: 'locateStructure', ids, x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) }).then((res: any) => {
      const pos = res?.pos; if (!pos || this.data.get(d.id) !== d) return;
      const size = 128 * (1 << zoom), ax = Math.floor((pos[0] + 64) / size), az = Math.floor((pos[2] + 64) / size);
      d.centerX = ax * size + (size >> 1) - 64; d.centerZ = az * size + (size >> 1) - 64;
      st.mapDecorations = { ...(st.mapDecorations ?? {}), '+': { type: decoration, x: pos[0], z: pos[2], rotation: 180 } };
      this.addDecoration(d, '+', '+', pos[0], pos[2], 180, decoration);
      d.dirty = true; d.version++;
      void this.biomePreview(d);
    });
    return st;
  }
  /** MapItem.renderBiomePreviewMap: the water of the oceans, rivers and swamps around as an orange striped sketch with brown shores */
  private async biomePreview(d: MapData) {
    const g = this.g, scale = 1 << d.scale;
    const res: any = await g.world.ask({ type: 'mapBiomes', x0: (Math.trunc(d.centerX / scale) - 64) * scale, z0: (Math.trunc(d.centerZ / scale) - 64) * scale, step: scale, y: 63 });
    const names: string[] = g.world.biomeNames, full = (s: string) => (s.includes(':') ? s : 'minecraft:' + s);
    const watery = new Set((g.worldgen.biomeTags['minecraft:water_on_map_outlines'] ?? []).map(full));
    const bio: number[] | undefined = res?.biomes; if (!bio || this.data.get(d.id) !== d) return;
    const wet = new Uint8Array(16384); for (let i = 0; i < 16384; i++) wet[i] = watery.has(full(names[bio[i]] ?? '')) ? 1 : 0;
    const at = (x: number, z: number) => wet[z * 128 + x];
    for (let mx = 1; mx < 127; mx++) for (let mz = 1; mz < 127; mz++) {
      let n = 0; for (let dx = -1; dx < 2; dx++) for (let dz = -1; dz < 2; dz++) if ((dx !== 0 || dz !== 0) && at(mx + dx, mz + dz)) n++;
      let br = LOWEST, c = NONE;
      if (at(mx, mz)) {
        c = ORANGE;
        if (n > 7 && mz % 2 === 0) {
          const k = Math.trunc((mx + Math.trunc(Math.fround(sinT(Math.fround(mz)) * 7))) / 8) % 5;
          br = k === 0 || k === 4 ? LOW : k === 1 || k === 3 ? NORMAL : HIGH;
        } else if (n > 7) c = NONE;
        else if (n > 5) br = NORMAL;
        else if (n > 3) br = LOW;
        else if (n > 1) br = LOW;
      } else if (n > 0) { c = BROWN; br = n > 3 ? NORMAL : LOWEST; }
      if (c !== NONE) { d.colors[mx + mz * 128] = (c << 2) | br; }
    }
    d.version++; d.dirty = true;
  }

  // ---------------- looks
  /** the map's picture (MapColor.getColorFromPackedId for each pixel), as RGBA, made again when it changed */
  pixels(d: MapData): Uint8Array {
    if (d.rgba && d.rgbaVersion === d.version) return d.rgba;
    const out = d.rgba ?? new Uint8Array(16384 * 4);
    for (let i = 0; i < 16384; i++) {
      const v = d.colors[i], c = MAP_PALETTE[v >> 2] ?? 0, m = BRIGHT[v & 3], o = i * 4;
      if ((v >> 2) === NONE) { out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0; continue; }
      out[o] = Math.trunc((((c >> 16) & 255) * m) / 255); out[o + 1] = Math.trunc((((c >> 8) & 255) * m) / 255); out[o + 2] = Math.trunc(((c & 255) * m) / 255); out[o + 3] = 255;
    }
    d.rgba = out; d.rgbaVersion = d.version;
    return out;
  }
  /** what the renderers need of a map: its texture (handed to the renderer when it changed) and its decorations */
  look(id: number | undefined): MapLook | null {
    const d = id === undefined ? undefined : this.data.get(id); if (!d) return null;
    const tex = '$map' + d.id;
    if (d.rgbaVersion !== d.version || !d.rgba) this.g.renderer.dynamicTexture(tex, 128, 128, this.pixels(d));
    const decorations: MapLook['decorations'] = [];
    for (const e of d.decorations.values()) { const t = DECORATIONS[e.type]; if (t) decorations.push({ sprite: '_map/decorations/' + t[0], x: e.x, y: e.y, rot: e.rot, frame: t[1], name: e.name }); }
    return { tex, decorations };
  }
  /** MapId.addToTooltip: its number, locked, and with advanced tooltips its scale */
  tooltip(st: ItemStack, advanced: boolean): string[] {
    const g = this.g, tr = g.uiAssets.tr.bind(g.uiAssets), d = this.of(st), out: string[] = [];
    if (st.map === undefined) return out;
    if (!d) { out.push('§7' + tr('filled_map.unknown')); return out; }
    if (st.name === undefined && !st.mapPost) out.push('§7' + tr('filled_map.id', d.id));
    if (d.locked || st.mapPost === 'lock') out.push('§7' + tr('filled_map.locked', d.id));
    if (advanced) {
      const sc = Math.min(d.scale + (st.mapPost === 'scale' ? 1 : 0), 4);
      out.push('§7' + tr('filled_map.scale', 1 << sc), '§7' + tr('filled_map.level', sc, 4));
    }
    return out;
  }

  // ---------------- saving
  /** whether a picture, mark or map changed since the last save */
  needsSave(): boolean { return this.metaDirty || [...this.data.values()].some((d) => d.dirty); }
  save(): unknown {
    this.metaDirty = false; for (const d of this.data.values()) d.dirty = false;
    const out: any[] = [];
    for (const d of this.data.values()) out.push({
      id: d.id, x: d.centerX, z: d.centerZ, s: d.scale, dim: d.dim, c: d.colors, l: d.locked || undefined, t: d.tracking || undefined, u: d.unlimited || undefined,
      b: d.banners.size ? [...d.banners.values()] : undefined, f: d.frames.size ? [...d.frames.values()] : undefined,
      // the decorations of explorer maps stay (the rest are made again as the map is carried)
      dec: [...d.decorations].filter(([k, e]) => k === '+' || e.type.startsWith('banner_')),
    });
    return { next: this.next, maps: out };
  }
  load(o: any) {
    this.clear();
    if (!o || !Array.isArray(o.maps)) return;
    this.next = o.next ?? 0;
    for (const m of o.maps) {
      if (typeof m?.id !== 'number') continue;
      const d = this.fresh(m.id, m.x ?? 0, m.z ?? 0, m.s ?? 0, !!m.t, !!m.u, m.dim ?? 'minecraft:overworld', !!m.l);
      if (m.c instanceof Uint8Array && m.c.length === 16384) d.colors.set(m.c); else if (Array.isArray(m.c)) d.colors.set(m.c.slice(0, 16384));
      for (const b of m.b ?? []) d.banners.set('banner-' + b.x + ',' + b.y + ',' + b.z, b);
      for (const f of m.f ?? []) d.frames.set(f.x + ',' + f.y + ',' + f.z, f);
      for (const [k, e] of m.dec ?? []) { d.decorations.set(k, e); if (DECORATIONS[e.type]?.[2]) d.trackedCount++; }
      this.data.set(d.id, d); this.next = Math.max(this.next, d.id + 1);
    }
  }
}
