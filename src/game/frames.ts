// Item frames and glow item frames (ItemFrame, GlowItemFrame, HangingEntity, BlockAttachedEntity, ItemFrameItem): a frame
// hangs on any face of a solid block, takes one item from the player and turns it an eighth at every use, gives it back
// when hit and drops itself when hit again, when its block goes (looked at every five seconds) or in a blast. A comparator
// behind its block reads how far the item is turned.
import type { Game, Hit } from '../engine/game';
import type { ItemStack } from './items';
import { F } from '../shared/stateinfo';
import { collectBoxes, intersectsAny } from './mobs/physics';
import { Pose } from '../engine/pose';
import { drawMapSurface } from '../engine/maprender';
import { lightWord } from '../engine/dynamic';

/** Direction: down, up, north, south, west, east */
const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0];
/** Direction.get2DDataValue of the horizontal directions (south 0, west 1, north 2, east 3) */
const D2 = [-1, -1, 2, 0, 1, 3];
/** Direction steps: down, up, north, south, west, east */
const STEP = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];

export interface Frame {
  id: number; glow: boolean;
  /** the block it hangs in, and the way it faces (away from the block it hangs on) */
  x: number; y: number; z: number; dir: number;
  item: ItemStack | null; rotation: number; dropChance: number; fixed: boolean; invisible: boolean;
  /** BlockAttachedEntity.ticksSinceLastCheck */
  check: number; removed: boolean;
}

export class Frames {
  list: Frame[] = []; private nextId = 1; private pose = new Pose();
  constructor(private g: Game) {}
  clear() { this.list = []; }
  /** ItemFrame.createBoundingBox: three quarters of a block across and a sixteenth deep, against the block behind */
  box(f: Frame): number[] {
    const [cx, cy, cz] = this.center(f), sx = DX[f.dir] ? 0.0625 : 0.75, sy = DY[f.dir] ? 0.0625 : 0.75, sz = DZ[f.dir] ? 0.0625 : 0.75;
    return [cx - sx / 2, cy - sy / 2, cz - sz / 2, cx + sx / 2, cy + sy / 2, cz + sz / 2];
  }
  /** the entity's position: the middle of its block pushed back against the wall (HangingEntity.recalculateBoundingBox) */
  center(f: Frame): [number, number, number] { return [f.x + 0.5 - DX[f.dir] * 0.46875, f.y + 0.5 - DY[f.dir] * 0.46875, f.z + 0.5 - DZ[f.dir] * 0.46875]; }
  make(x: number, y: number, z: number, dir: number, glow: boolean): Frame {
    return { id: this.nextId++, glow, x, y, z, dir, item: null, rotation: 0, dropChance: 1, fixed: false, invisible: false, check: 0, removed: false };
  }
  private sound(f: Frame, what: 'place' | 'break' | 'add_item' | 'remove_item' | 'rotate_item') {
    const [x, y, z] = this.center(f);
    this.g.sounds.play(`entity.${f.glow ? 'glow_item_frame' : 'item_frame'}.${what}`, 1, 1, [x, y, z]);
  }
  /** ItemFrame.survives: room for its box, a solid block behind it (or a repeater or comparator for one on a side), no other frame there facing the same way */
  survives(f: Frame): boolean {
    if (f.fixed) return true;
    const g = this.g, w = g.world, b = this.box(f), out: number[] = [], hook = g.info.entityBoxes;
    // Level.noBlockCollision: the blocks alone
    g.info.entityBoxes = null;
    try { collectBoxes(w, g.blocks, g.info, b, out); } finally { g.info.entityBoxes = hook; }
    if (intersectsAny(b, out)) return false;
    const s = w.getState(f.x - DX[f.dir], f.y - DY[f.dir], f.z - DZ[f.dir]);
    if (!(g.info.flags[s] & F.SOLID) && !(f.dir >= 2 && g.info.isA(g.blocks.name(s), 'DiodeBlock'))) return false;
    if (this.list.some((o) => o !== f && !o.removed && o.dir === f.dir && this.meets(this.box(o), b))) return false;
    // (nor a painting facing the same way: HangingEntity.canCoexist)
    return !g.paintings?.list.some((o) => !o.removed && o.dir === f.dir && this.meets(g.paintings.box(o), b));
  }
  private meets(a: number[], b: number[]): boolean { return a[0] < b[3] && a[3] > b[0] && a[1] < b[4] && a[4] > b[1] && a[2] < b[5] && a[5] > b[2]; }
  /** ItemFrameItem.useOn: a frame in front of the face that was clicked, inside the build height */
  place(h: Hit, glow: boolean): number {
    const g = this.g, x = h.x + DX[h.face], y = h.y + DY[h.face], z = h.z + DZ[h.face];
    if (y < g.world.minY || y >= g.world.minY + 384 || !g.survival.mayBuild) return 0;
    const f = this.make(x, y, z, h.face, glow);
    if (!this.survives(f)) return 1;
    this.sound(f, 'place');
    this.list.push(f);
    g.survival.consumeHeld();
    { const c = this.center(f); g.vibes.post('entity_place', c[0], c[1], c[2], g.mobs.player); }
    return 1;
  }
  /** a frame a structure put there (the elytra of an end ship) */
  fromStructure(e: { x: number; y: number; z: number; nbt: any }) {
    const n = e.nbt ?? {}, d2 = n.Facing2D ?? 0, dir = [3, 4, 2, 5][d2 & 3];
    const f = this.make(n.TileX ?? Math.floor(e.x), n.TileY ?? Math.floor(e.y), n.TileZ ?? Math.floor(e.z), dir, String(n.id).includes('glow'));
    if (n.Item?.id) f.item = { id: String(n.Item.id).replace('minecraft:', ''), count: 1 };
    this.list.push(f);
  }
  /** ItemFrame.setItem: one of the stack, with a sound; a comparator behind it notices */
  private setItem(f: Frame, item: ItemStack | null) {
    f.item = item ? { ...item, count: 1 } : null;
    if (item) this.sound(f, 'add_item');
    this.outputChanged(f);
  }
  private outputChanged(f: Frame) { const g = this.g; g.sim.updateNeighbourForOutputSignal(f.x, f.y, f.z, g.blocks.block('air')); }
  /** ItemFrame.interact: an empty frame takes what the hand holds; a full one turns its item */
  interact(f: Frame): boolean {
    if (f.fixed || f.removed) return false;
    const sv = this.g.survival, held = sv.inv.held;
    if (!f.item) {
      if (!held) return false;
      this.setItem(f, held);
      this.changed(f, true);
      sv.consumeHeld();
      return true;
    }
    this.sound(f, 'rotate_item');
    f.rotation = (f.rotation + 1) % 8;
    this.outputChanged(f);
    this.changed(f, true);
    return true;
  }
  /** GameEvent.BLOCK_CHANGE at the frame, from the player or no one */
  private changed(f: Frame, player: boolean) { const c = this.center(f); this.g.vibes.post('block_change', c[0], c[1], c[2], player ? this.g.mobs.player : null); }
  /** ItemFrame.hurtServer from the player's blow: the item comes out first, then the frame itself */
  attack(f: Frame) {
    const creative = this.g.survival.creative;
    if (f.fixed) { if (creative) this.kill(f, 'player'); return; }
    if (f.item) { this.dropItem(f, 'player', false); this.changed(f, true); this.sound(f, 'remove_item'); return; }
    this.kill(f, 'player');
  }
  /**
   * BlockAttachedEntity.hurtServer (GameEvent.ENTITY_DIE from whoever broke it), or a frame that lost its wall (`died`
   * false): gone, with the break sound and what it drops (ItemFrame.dropItem, GameEvent.BLOCK_CHANGE)
   */
  kill(f: Frame, by: 'player' | null, died = true) {
    if (f.removed) return;
    f.removed = true;
    const c = this.center(f);
    // (26.4: GameEvent.ENTITY_DIE from the frame itself; whoever broke it is behind it, getLastDamagingEntity)
    if (died) this.g.vibes.post('entity_die', c[0], c[1], c[2], { thing: 'attached', owner: by === 'player' ? this.g.mobs.player : null });
    this.sound(f, 'break'); this.dropItem(f, by, true);
    this.changed(f, by === 'player');
  }
  /**
   * ItemFrame.dropItem: nothing for a creative player, nor without the game rule entity_drops; the frame (when broken) and
   * the item it held
   */
  private dropItem(f: Frame, by: 'player' | null, withFrame: boolean) {
    if (f.fixed) return;
    const g = this.g, item = f.item;
    f.item = null; this.outputChanged(f);
    // ItemFrame.removeFramedMap: a map taken out of the frame loses its frame marker (with no drops only when no one broke it)
    if (!g.rules.entityDrops) { if (item && by === null) g.maps?.removedFromFrame(item, f); return; }
    if (item) g.maps?.removedFromFrame(item, f);
    if (by === 'player' && g.survival.creative) return;
    // HangingEntity.spawnAtLocation: a little out from the wall (26.4: a quarter lower from a frame facing down)
    const F15 = Math.fround(0.15), [x, y, z] = this.center(f), sx = x + DX[f.dir] * F15, sz = z + DZ[f.dir] * F15, sy = y + (f.dir === 0 ? -0.25 : 0);
    if (withFrame) g.survival.entities.spawn(sx, sy, sz, { id: f.glow ? 'glow_item_frame' : 'item_frame', count: 1 });
    if (item && Math.random() < f.dropChance) g.survival.entities.spawn(sx, sy, sz, { ...item, count: 1 });
  }
  /** the frames a blast reaches break with everything in them (ServerExplosion.hurtEntities) */
  blast(hit: (x: number, y: number, z: number, eyeY: number, bb: number[]) => unknown, by: 'player' | null) {
    for (const f of this.list) {
      if (f.removed || f.fixed) continue;
      const [x, y, z] = this.center(f);
      if (hit(x, y, z, y, this.box(f))) this.kill(f, by);
    }
  }
  /** BlockAttachedEntity.tick: every five seconds it looks whether it can still hang there */
  tick() {
    const g = this.g, w = g.world;
    for (const f of this.list) {
      if (f.removed || !w.isLoaded(f.x, f.z)) continue;
      if (f.y < w.minY - 64) { f.removed = true; continue; }
      if (f.check++ >= 100) { f.check = 0; if (!this.survives(f)) this.kill(f, null, false); }
    }
    if (this.list.some((f) => f.removed)) this.list = this.list.filter((f) => !f.removed);
  }
  /** what a comparator reads through a block from the one frame facing its way in a block (ComparatorBlock.getItemFrame) */
  signal(x: number, y: number, z: number, dir: number): number {
    const l = this.list.filter((f) => !f.removed && f.dir === dir && this.meets(this.box(f), [x, y, z, x + 1, y + 1, z + 1]));
    return l.length === 1 ? (l[0].item ? (l[0].rotation % 8) + 1 : 0) : -Infinity;
  }
  /** the frame the crosshair is on, with its distance along the look */
  pick(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, reach: number): { frame: Frame; dist: number } | null {
    let best: Frame | null = null, bd = reach;
    for (const f of this.list) {
      if (f.removed) continue;
      const b = this.box(f); let t0 = 0, t1 = bd, hit = true; const o = [ox, oy, oz], d = [dx, dy, dz];
      for (let a = 0; a < 3 && hit; a++) {
        if (Math.abs(d[a]) < 1.0e-9) { if (o[a] < b[a] || o[a] > b[a + 3]) hit = false; continue; }
        let ta = (b[a] - o[a]) / d[a], tb = (b[a + 3] - o[a]) / d[a]; if (ta > tb) { const t = ta; ta = tb; tb = t; }
        if (ta > t0) t0 = ta; if (tb < t1) t1 = tb; if (t0 > t1) hit = false;
      }
      if (hit && t0 < bd) { bd = t0; best = f; }
    }
    return best ? { frame: best, dist: bd } : null;
  }
  /** ItemFrame.getPickResult: the item in it, or the frame */
  pickResult(f: Frame): ItemStack { return f.item ? { ...f.item, count: 1 } : { id: f.glow ? 'glow_item_frame' : 'item_frame', count: 1 }; }
  /**
   * ItemFrameRenderer: back to the middle of its block, turned to face its way, the frame model and the item a little in
   * front of it, turned by its rotation at half its size. A glow frame shows its item at full brightness.
   */
  draw(cx: number, cy: number, cz: number) {
    const g = this.g, P = this.pose, out = g.effects.solid;
    for (const f of this.list) {
      // (the chunk it hangs in is not there to see)
      if (f.removed || !g.world.isLoaded(f.x, f.z)) continue;
      const x = f.x + 0.5 - cx, y = f.y + 0.5 - cy, z = f.z + 0.5 - cz;
      // (ItemFrame.shouldRenderAtSqrDistance: as if it were sixteen blocks big)
      if (!g.entityShown(f.glow ? 'glow_item_frame' : 'item_frame', f.x + 0.5, f.y + 0.5, f.z + 0.5, 16, { x: cx, y: cy, z: cz })) continue;
      const l = g.world.getLight(f.x, f.y, f.z), light = l < 0 ? 0xf0 : f.glow ? (l & 0xf0) | Math.max(5, l & 15) : l;
      P.reset(); P.translate(x, y, z);
      if (f.dir >= 2) P.rotate(1, 180 - D2[f.dir] * 90); else { P.rotate(0, f.dir === 1 ? -90 : 90); P.rotate(1, 180); }
      // ItemFrameRenderer: a map (with its data) fills the frame, which takes its map model; turned by quarters
      const look = f.item?.map !== undefined ? g.maps.look(f.item.map) : null;
      if (!f.invisible) { P.push(); P.translate(-0.5, -0.5, -0.5); g.hand.emitModel(P, out, (f.glow ? 'block/glow_item_frame' : 'block/item_frame') + (look ? '_map' : ''), light); P.pop(); }
      P.translate(0, 0, f.invisible ? 0.5 : 0.4375);
      if (look) {
        P.rotate(2, ((f.rotation % 4) * 2 * 360) / 8); P.rotate(2, 180);
        P.scale(0.0078125, 0.0078125, 0.0078125); P.translate(-64, -64, 0); P.translate(0, 0, -1);
        // (a glow frame's map at block light 13 under full sky)
        drawMapSurface(P, g.special.batches, look, true, lightWord(f.glow ? 0xfd : light), -0.2, g.hand.mapText);
      } else if (f.item) {
        P.rotate(2, (f.rotation * 360) / 8); P.scale(0.5, 0.5, 0.5);
        // (a compass or clock in a frame turns with the frame: ItemFrame.getVisualRotationYInDegrees, the frame's own seed)
        const st = STEP[f.dir], yaw = 180 + D2[f.dir] * 90 + f.rotation * 45 + (f.dir === 0 ? -90 : f.dir === 1 ? 90 : 0);
        const v = g.needles.variant(f.item, { x: f.x + 0.5 - st[0] * 0.46875, y: f.y + 0.5 - st[1] * 0.46875, z: f.z + 0.5 - st[2] * 0.46875, yaw, local: false }, f.id);
        g.hand.emitFixed(P, out, g.special.batches, f.item.id, f.glow ? 0xff : light, f.item, false, v === -1 ? -2 : v);
      }
    }
  }
  save(): unknown {
    return this.list.filter((f) => !f.removed).map((f) => ({ p: [f.x, f.y, f.z], d: f.dir, g: f.glow ? 1 : undefined, i: f.item ?? undefined, r: f.rotation || undefined, c: f.dropChance !== 1 ? f.dropChance : undefined, fx: f.fixed ? 1 : undefined, v: f.invisible ? 1 : undefined }));
  }
  load(o: unknown) {
    this.list = [];
    if (!Array.isArray(o)) return;
    for (const s of o as any[]) {
      if (!Array.isArray(s?.p)) continue;
      const f = this.make(s.p[0], s.p[1], s.p[2], s.d ?? 3, !!s.g);
      f.item = s.i?.id ? s.i : null; f.rotation = s.r ?? 0; f.dropChance = s.c ?? 1; f.fixed = !!s.fx; f.invisible = !!s.v;
      this.list.push(f);
    }
  }
}
