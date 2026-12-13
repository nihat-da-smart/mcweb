// Cushions (Cushion, CushionItem, BlockAttachedEntity): a cushion of a colour is put on top of a block (the face that is
// clicked must be its top; a cauldron, hopper or composter is clicked by its collision shape), at the height clicked, turned
// the way the player faces, where something holds it up from below and it is neither buried nor smothered, and not on another
// cushion. A player sits on it with a use (not while sneaking, and not where someone already sits) and gets up by sneaking.
// It breaks and drops itself (with its name) when hit, in fire or lava, struck by lightning, in a blast, when pushed, and when
// what held it up is gone (looked at every five seconds).
import type { Game, Hit } from '../engine/game';
import type { ItemStack } from './items';
import { F } from '../shared/stateinfo';
import { Pose } from '../engine/pose';
import { lightWord } from '../engine/dynamic';
import { CULL } from '../engine/geom';
import type { DynBatch } from '../engine/dynamic';

const COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
/** EntityTypes.CUSHION: a block wide, a quarter of one high; the seat is its top, the player's feet 0.6 below that */
const W = 1, H = 0.25, SEAT = H - 0.6;
/** Direction.fromYRot(...).toYRot: the nearest of the four ways */
const quarter = (yaw: number) => (((Math.floor(yaw / 90 + 0.5) & 3) * 90) % 360);

export interface Cushion {
  id: number; x: number; y: number; z: number; yRot: number; color: string;
  removed: boolean; check: number;
  /** the uuid and tags (where the views of entities look for them), and its name */
  data: Record<string, unknown>; name?: string; customData?: unknown;
}

export class Cushions {
  list: Cushion[] = [];
  private nextId = 1; private pose = new Pose();
  constructor(private g: Game) {}
  /** the colour of a cushion item (the cushion/color component) */
  colorOf(id: string): string | null { const c = this.g.itemData.get(id, 'cushion/color'); return typeof c === 'string' ? c : id.endsWith('_cushion') && COLORS.includes(id.slice(0, -8)) ? id.slice(0, -8) : null; }
  box(c: Cushion): number[] { return [c.x - W / 2, c.y, c.z - W / 2, c.x + W / 2, c.y + H, c.z + W / 2]; }
  add(x: number, y: number, z: number, yRot: number, color: string): Cushion {
    const c: Cushion = { id: this.nextId++, x, y, z, yRot, color, removed: false, check: 0, data: {} };
    this.list.push(c); return c;
  }

  // ---------------- where one may lie (Cushion.canBePlacedAt)
  private outline(x: number, y: number, z: number): ArrayLike<number> { const s = this.g.world.getState(x, y, z), info = this.g.info; return info.shapes[info.outline[s]] ?? []; }
  /** hasAnchorBelow: a block whose shape reaches into the thin slice under it (looked for down to an eighth below) */
  private anchored(b: number[]): boolean {
    const a = [b[0], b[1] - 0.015625, b[2], b[3] - 1e-9, b[1], b[5] - 1e-9];
    for (let x = Math.floor(a[0]); x <= Math.floor(a[3]); x++) for (let z = Math.floor(a[2]); z <= Math.floor(a[5]); z++) for (let y = Math.floor(a[1] - 0.125); y <= Math.floor(a[4]); y++) {
      const sh = this.outline(x, y, z); if (!sh.length) continue;
      // (the bounds of the shape, moved to its block)
      let x0 = 1, y0 = 1, z0 = 1, x1 = 0, y1 = 0, z1 = 0;
      for (let i = 0; i < sh.length; i += 6) { x0 = Math.min(x0, sh[i]); y0 = Math.min(y0, sh[i + 1]); z0 = Math.min(z0, sh[i + 2]); x1 = Math.max(x1, sh[i + 3]); y1 = Math.max(y1, sh[i + 4]); z1 = Math.max(z1, sh[i + 5]); }
      if (x + x0 < a[3] && x + x1 > a[0] && y + y0 < a[4] && y + y1 > a[1] && z + z0 < a[5] && z + z1 > a[2]) return true;
    }
    return false;
  }
  /** isCoveredBySuffocatingBlocks: every block it is in smothers */
  private smothered(b: number[]): boolean {
    const g = this.g, e = 1e-7;
    for (let x = Math.floor(b[0] + e); x <= Math.floor(b[3] - e); x++) for (let y = Math.floor(b[1] + e); y <= Math.floor(b[4] - e); y++) for (let z = Math.floor(b[2] + e); z <= Math.floor(b[5] - e); z++) {
      const s = g.world.getState(x, y, z); if (!(g.info.flags[s] & F.SOLID) || !(g.info.flags[s] & F.FULL_COLLISION)) return false;
    }
    return true;
  }
  /** isAnchorBuried: the collision of the blocks covers all of the slice it rests on */
  private buried(b: number[]): boolean {
    const g = this.g, y = b[1] + 0.0078125, by = Math.floor(y), info = g.info;
    for (let i = 0; i < 8; i++) for (let k = 0; k < 8; k++) {
      const px = b[0] + (i + 0.5) / 8 * (b[3] - b[0]), pz = b[2] + (k + 0.5) / 8 * (b[5] - b[2]), bx = Math.floor(px), bz = Math.floor(pz);
      const sh = info.shapes[info.collision[g.world.getState(bx, by, bz)]] ?? [];
      let inside = false;
      for (let q = 0; q < sh.length && !inside; q += 6) inside = px - bx > sh[q] && px - bx < sh[q + 3] && y - by > sh[q + 1] && y - by < sh[q + 4] && pz - bz > sh[q + 2] && pz - bz < sh[q + 5];
      if (!inside) return false;
    }
    return true;
  }
  wouldSurvive(b: number[]): boolean { return this.anchored(b) && !this.smothered(b); }
  canPlace(b: number[]): boolean { return this.wouldSurvive(b) && !this.buried(b); }

  // ---------------- placing, breaking, sitting
  /** CushionItem.useOn: 0 when it does nothing, 1 when used (the arm swings), -1 when it fails */
  place(h: Hit, held: ItemStack): number {
    const g = this.g, color = this.colorOf(held.id); if (!color) return 0;
    let face = h.face, py = h.py;
    // (recalculateContextForSpecialCollisionShapes: a cauldron, hopper or composter is clicked by its collision shape)
    const clicked = g.world.getState(h.x, h.y, h.z), name = g.blocks.name(clicked);
    if (name === 'hopper' || name === 'composter' || name.endsWith('cauldron')) {
      const re = this.clipCollision(h.x, h.y, h.z, clicked); if (re) { face = re[0]; py = re[1]; }
    }
    if (face !== 1) return -1;
    // BlockPlaceContext: the block clicked when it may be replaced, else the one above it
    const replace = (g.info.flags[clicked] & F.REPLACEABLE) !== 0, bx = h.x, by = replace ? h.y : h.y + 1, bz = h.z;
    const x = bx + 0.5, y = py, z = bz + 0.5, b = [x - W / 2, y, z - W / 2, x + W / 2, y + H, z + W / 2];
    if (!this.canPlace(b)) return -1;
    if (this.list.some((o) => !o.removed && this.meets(this.box(o), b))) return -1;
    const c = this.add(x, y, z, quarter(g.player.yaw), color);
    if (held.name !== undefined) c.name = held.name;
    if (this.inFire(c)) { this.kill(c, null); return 1; }
    g.sounds.play('entity.cushion.place', 0.75, 0.8, [x, y, z]);
    g.vibes.post('entity_place', x, y, z, g.mobs.player);
    g.survival.consumeHeld();
    return 1;
  }
  /** where the look meets the collision shape of the clicked block: the face and the height */
  private clipCollision(bx: number, by: number, bz: number, state: number): [number, number] | null {
    const g = this.g, p = g.player, ey = p.y + p.eyeHeight, d = p.look(), sh = g.info.shapes[g.info.collision[state]] ?? [];
    let best = Infinity, face = -1;
    for (let q = 0; q < sh.length; q += 6) {
      const lo = [bx + sh[q], by + sh[q + 1], bz + sh[q + 2]], hi = [bx + sh[q + 3], by + sh[q + 4], bz + sh[q + 5]], o = [p.x, ey, p.z];
      let t0 = 0, t1 = 8, f = -1;
      for (let a = 0; a < 3 && t0 <= t1; a++) {
        if (Math.abs(d[a]) < 1e-9) { if (o[a] < lo[a] || o[a] > hi[a]) t0 = Infinity; continue; }
        const ta = (lo[a] - o[a]) / d[a], tb = (hi[a] - o[a]) / d[a], near = Math.min(ta, tb);
        if (near > t0) { t0 = near; f = a === 1 ? (d[a] > 0 ? 0 : 1) : a === 0 ? (d[a] > 0 ? 4 : 5) : d[a] > 0 ? 2 : 3; }
        t1 = Math.min(t1, Math.max(ta, tb));
      }
      if (t0 <= t1 && t0 < best && f >= 0) { best = t0; face = f; }
    }
    return face < 0 ? null : [face, ey + d[1] * best];
  }
  private meets(a: number[], b: number[]): boolean { return a[0] < b[3] && a[3] > b[0] && a[1] < b[4] && a[4] > b[1] && a[2] < b[5] && a[5] > b[2]; }
  /** destroyIfInFire: fire in what it fills */
  private inFire(c: Cushion): boolean {
    const g = this.g, b = this.box(c), e = 1e-7;
    for (let x = Math.floor(b[0] + e); x <= Math.floor(b[3] - e); x++) for (let y = Math.floor(b[1] + e); y <= Math.floor(b[4] - e); y++) for (let z = Math.floor(b[2] + e); z <= Math.floor(b[5] - e); z++) {
      const n = g.blocks.name(g.world.getState(x, y, z)); if (n === 'fire' || n === 'soul_fire') return true;
    }
    return false;
  }
  /**
   * BlockAttachedEntity.hurtServer and kill, then Cushion.dropItem: the sound and the wool's dust, and the cushion (with its
   * name; none for a creative player); without the game rule entity_drops no drop
   */
  kill(c: Cushion, by: 'player' | null, died = true) {
    if (c.removed) return;
    c.removed = true;
    const g = this.g;
    if (g.player.vehicle === c) this.dismount(false);
    // (26.4: GameEvent.ENTITY_DIE from the cushion itself; whoever broke it is behind it, getLastDamagingEntity)
    if (died) g.vibes.post('entity_die', c.x, c.y, c.z, { thing: 'attached', owner: by === 'player' ? g.mobs.player : null });
    g.sounds.play('entity.cushion.break', 1, 1, [c.x, c.y, c.z]);
    const wool = g.blocks.id(c.color + '_wool'), gauss = () => { let s = 0; for (let i = 0; i < 6; i++) s += Math.random(); return (s - 3) / 1.2; };
    for (let i = 0; i < 10; i++) g.effects.blockDust(wool, c.x + gauss() * W / 4, c.y + H * 0.6666667 + gauss() * H / 4, c.z + gauss() * W / 4, gauss() * 0.05, gauss() * 0.05, gauss() * 0.05, Math.floor(c.x), Math.floor(c.y), Math.floor(c.z));
    if (!g.rules.entityDrops || (by === 'player' && g.survival.creative)) return;
    const st: ItemStack = { id: c.color + '_cushion', count: 1 }; if (c.name !== undefined) st.name = c.name;
    g.survival.entities.spawn(c.x, c.y, c.z, st);
  }
  /** Player.attack on a cushion: broken unless the player may not build */
  attack(c: Cushion) { if (this.g.survival.mayBuild) this.kill(c, 'player'); }
  /** Cushion.interact: sat on (not while sneaking, nor where someone sits, nor just after getting off something) */
  interact(c: Cushion): boolean {
    const g = this.g, p = g.player;
    if (g.input.shift || p.vehicle || this.ridden(c)) return false;
    if (p.boardingCooldown > 0) return true;
    p.vehicle = c; p.rideStart();
    p.x = p.ox = c.x; p.y = p.oy = c.y + SEAT; p.z = p.oz = c.z;
    g.sounds.play('entity.cushion.sit', 1, 1, [c.x, c.y, c.z]);
    g.vibes.post('entity_mount', c.x, c.y, c.z, g.mobs.player);
    // Gui.setOverlayMessage("mount.onboard"): how to get up again
    const key = g.keyLabel(g.options.keys.shift), msg = g.uiAssets.tr('mount.onboard', key);
    g.overlayMessage(msg === 'mount.onboard' ? `Press ${key} to Dismount` : msg);
    return true;
  }
  private ridden(c: Cushion): boolean { return this.g.player.vehicle === c; }
  riding(): Cushion | null { const v = this.g.player.vehicle as Cushion | null; return v && this.list.includes(v) ? v : null; }
  /** Entity.stopRiding: onto its top (getDismountLocationForPassenger), with the sound of getting up */
  dismount(sound = true) {
    const g = this.g, p = g.player, c = this.riding(); if (!c) return;
    p.vehicle = null; p.boardingCooldown = 60;
    p.setPos(c.x, c.y + H, c.z);
    if (sound) g.sounds.play('entity.cushion.get_up', 1, 1, [c.x, c.y, c.z]);
    g.vibes.post('entity_dismount', c.x, c.y, c.z, g.mobs.player);
  }
  /** a blast (BlockAttachedEntity: broken by what it hurts) */
  blast(hit: (x: number, y: number, z: number, eyeY: number, bb: number[]) => unknown, by: 'player' | null) {
    for (const c of this.list) if (!c.removed && hit(c.x, c.y, c.z, c.y, this.box(c))) this.kill(c, by);
  }
  /** pushed or moved (by a piston): it breaks */
  pushed(c: Cushion) { this.kill(c, null, false); }
  /** a lightning bolt: broken, its drop untouchable for a second */
  struck(c: Cushion) { this.kill(c, null); }
  /** before the entities move: a rider keeps where it was for the camera */
  preTick() { if (this.riding()) this.g.player.rideTick(); }
  tick() {
    const g = this.g, w = g.world;
    for (const c of this.list) {
      if (c.removed || !w.isLoaded(Math.floor(c.x), Math.floor(c.z))) continue;
      // BlockAttachedEntity.tick: every five seconds, lava or fire breaks it, and so does losing what holds it up
      if (c.check++ >= 100) {
        c.check = 0;
        const fl = g.info.fluid[w.getState(Math.floor(c.x), Math.floor(c.y), Math.floor(c.z))];
        if ((fl & 3) === 2 || this.inFire(c)) this.kill(c, null);
        else if (!this.wouldSurvive(this.box(c))) this.kill(c, null, false);
      }
    }
    // the one sat on holds the player at its seat; sneaking gets the player off
    const c = this.riding();
    if (c) {
      if (g.input.shift || g.survival.dead) this.dismount();
      else { const p = g.player; p.x = c.x; p.y = c.y + SEAT; p.z = c.z; p.vx = p.vy = p.vz = 0; }
    }
    if (this.list.some((q) => q.removed)) this.list = this.list.filter((q) => !q.removed);
  }
  pick(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, reach: number): { cushion: Cushion; dist: number } | null {
    let best: Cushion | null = null, bd = reach;
    for (const c of this.list) {
      if (c.removed || this.riding() === c) continue;
      const b = this.box(c); let t0 = 0, t1 = bd, hit = true; const o = [ox, oy, oz], d = [dx, dy, dz];
      for (let a = 0; a < 3 && hit; a++) {
        if (Math.abs(d[a]) < 1.0e-9) { if (o[a] < b[a] || o[a] > b[a + 3]) hit = false; continue; }
        let ta = (b[a] - o[a]) / d[a], tb = (b[a + 3] - o[a]) / d[a]; if (ta > tb) { const t = ta; ta = tb; tb = t; }
        if (ta > t0) t0 = ta; if (tb < t1) t1 = tb; if (t0 > t1) hit = false;
      }
      if (hit && t0 < bd) { bd = t0; best = c; }
    }
    return best ? { cushion: best, dist: bd } : null;
  }
  /** Cushion.getPickResult */
  pickResult(c: Cushion): ItemStack { return { id: c.color + '_cushion', count: 1 }; }
  /** CushionRenderer: the model turned to its way, upside down and a quarter up (the model hangs from its top) */
  draw(cx: number, cy: number, cz: number) {
    const g = this.g, P = this.pose, M = g.entityModels;
    if (!M.has('cushion#main')) return;
    const root = M.get('cushion#main');
    for (const c of this.list) {
      if (c.removed || !g.world.isLoaded(Math.floor(c.x), Math.floor(c.z))) continue;
      if ((c.x - cx) ** 2 + (c.y - cy) ** 2 + (c.z - cz) ** 2 > 160 * 160) continue;
      const l = g.world.getLight(Math.floor(c.x), Math.floor(c.y), Math.floor(c.z));
      P.reset(); P.translate(c.x - cx, c.y - cy, c.z - cz); P.rotate(1, 180 - c.yRot); P.rotate(0, 180); P.translate(0, -0.25, 0);
      root.resetAll();
      root.render(P, { batch: g.special.batches.get('cushion/' + c.color + '_cushion', CULL) as DynBatch, r: 1, g: 1, b: 1, a: 1, light: lightWord(l < 0 ? 0xf0 : l) });
    }
  }
  save(data: (c: Cushion) => unknown): unknown { return this.list.filter((c) => !c.removed).map((c) => data(c)); }
  load(o: unknown, read: (c: Cushion, nbt: unknown) => void) {
    this.list = [];
    if (!Array.isArray(o)) return;
    for (const s of o) { const c = this.add(0, 0, 0, 0, 'white'); read(c, s); }
  }
}
