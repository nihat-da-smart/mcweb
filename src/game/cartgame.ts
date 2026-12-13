// Minecarts in the game: what the movement code in carts.ts needs from the world (who is in the way, what a cart drops,
// what it blows up), and what the player does with carts: placing, riding, hitting, opening, fuelling.
import type { Game } from '../engine/game';
import { Carts, CART_TYPES, CART_HEIGHT, type Cart, type CartPeer, type CartType } from './carts';
import { ChestMenu, HopperMenu } from './menu';
import { ChestScreen, HopperScreen } from '../ui/containers';
import { collectBoxes, intersectsAny } from './mobs/physics';
import type { Mob } from './mobs/entity';
import type { GSource } from './vibrations';
import { Source } from './cmd/source';
import { CommandBlockEditScreen } from '../ui/commandblock';

type Loop = { set(volume: number, pitch: number, x?: number, y?: number, z?: number): void; stop(): void };
const scratch: number[] = [];
/** Direction.fromYRot: 0 south, 1 west, 2 north, 3 east, as (x, z) steps */
const STEP2D = [[0, 1], [-1, 0], [0, -1], [1, 0]];

export class CartGame {
  carts: Carts;
  /** the cart whose items the open menu shows */
  private menuCart: Cart | null = null;
  /** MinecartSoundInstance: one rolling sound per cart that moves, louder the faster it goes */
  private rolling = new Map<number, { h: Loop; pitch: number }>(); private inside: Loop | null = null;
  constructor(private g: Game) {
    const sv = g.survival;
    this.carts = new Carts({
      blocks: g.blocks, info: g.info, level: g.world, rails: g.sim.rails, fluids: g.player, fastLava: () => g.sim.fastLava,
      peers: () => this.peers(),
      touch: (b) => g.touchBox(b),
      random: Math.random,
      containerSignal: (items) => sv.transfer.signalOf(items),
      onDestroy: (c, drop) => this.destroyed(c, drop),
      onHurt: (c, by) => g.vibes.post('entity_damage', c.x, c.y, c.z, (by as GSource | null) ?? null),
      onExplode: (c, power) => g.mobs.explode({ x: c.x, y: c.y, z: c.z, radius: power, kind: 'tnt', owner: null, keepRails: true }),
      onSound: (name, x, y, z, volume, pitch) => g.sounds.play(name, volume, pitch, [x, y, z]),
      onParticle: (name, x, y, z) => g.effects.spawn(name, x, y, z, 0, 0, 0),
      onSuck: (c) => sv.transfer.suckCart(c),
      onEject: (c, rider) => this.dismount(c, rider),
      onMount: (c, rider, on) => g.vibes.post(on ? 'entity_mount' : 'entity_dismount', c.x, c.y, c.z, rider.isPlayer ? g.mobs.player : (rider as unknown as Mob)),
      rulesTnt: () => g.rules.tntExplodes,
      onCommandRail: (c) => this.runCommand(c),
      onSpawnerTick: (c) => g.spawners.cartTick(c),
    });
    const R = g.sim.rails;
    R.cartCount = (x0, y0, z0, x1, y1, z1) => { let n = 0; for (const c of this.carts.inBox(x0, y0, z0, x1, y1, z1)) { void c; n++; } return n; };
    R.cartSignal = (x0, y0, z0, x1, y1, z1) => { for (const c of this.carts.inBox(x0, y0, z0, x1, y1, z1)) if (c.items) return sv.transfer.signalOf(c.items); return -1; };
  }
  /** the living things carts deal with: the mobs, and the player unless a spectator or dead */
  private *peers(): Iterable<CartPeer> {
    const g = this.g, sv = g.survival;
    if (!sv.spectator && !sv.dead) yield g.player as unknown as CartPeer;
    for (const m of g.mobs.list) if (m.alive) yield m as unknown as CartPeer;
  }

  // ---------------- every game tick
  /** before the carts move: a riding player remembers where it was (the camera glides between the two places) */
  preTick() { const v = this.riding(); if (v) this.g.player.rideTick(); }
  /** Minecart.rotationOffset and playerRotationOffset of the cart the player rides (both start alike when they get in) */
  private rot: { cart: Cart; off: number; pOff: number } | null = null;
  /**
   * Minecart.tick and positionRider with the experimental movement: the turns of a cart that moves add up, and with
   * Rotate With Minecart on the player turns with them, half the way each tick
   */
  private rotateRider(c: Cart | null, lastYRot: number) {
    const g = this.g, p = g.player;
    if (!c || c.dead || !this.carts.experimental || this.riding() !== c) { this.rot = null; return; }
    const r = this.rot && this.rot.cart === c ? this.rot : (this.rot = { cart: c, off: 0, pOff: 0 });
    if (Math.hypot(c.x - c.xo, c.y - c.yo, c.z - c.zo) > 0.01) r.off = Math.fround(Math.fround(r.off + Math.fround((c.yRot - lastYRot) % 360.0)) % 360);
    if (!g.options.rotateWithMinecart) return;
    let d = (r.off - r.pOff) % 360; if (d >= 180) d -= 360; if (d < -180) d += 360;
    const yRot = Math.fround(r.pOff + 0.5 * d);
    p.yaw -= yRot - r.pOff; r.pOff = yRot;
  }
  /** the cart the player sits in (not a mob it rides) */
  riding(): Cart | null { const v = this.g.player.vehicle as Cart | null; return v && this.carts.list.includes(v) ? v : null; }
  /** a cart as its chunk saves it, without its rider */
  saveOne(c: Cart): any { const { rider, id, ...rest } = c; void rider; void id; return JSON.parse(JSON.stringify(rest)); }
  /** a cart out of its save at a place, facing and moving so (a trip through a portal) */
  restoreOne(o: any, x: number, y: number, z: number, yaw: number, vel: [number, number, number]): Cart {
    const c = this.carts.add(o.type, x, y, z);
    Object.assign(c, o, { id: c.id, rider: null, x, y, z, xo: x, yo: y, zo: z, yRot: yaw, yRotO: yaw, vx: vel[0], vy: vel[1], vz: vel[2], portalCooldown: 300, dead: false });
    this.g.world.markUnsaved(Math.floor(x), Math.floor(z));
    return c;
  }
  /** Entity.startRiding with force: the player into a minecart that came through a portal with them */
  seatPlayer(c: Cart) { const p = this.g.player; if (this.carts.mount(c, p as unknown as CartPeer)) p.rideStart(); }
  /** Entity.handlePortal for the minecarts: the one the player rides takes the player along; the others go by themselves (empty) */
  private portalTick() {
    const g = this.g, p = g.player;
    for (const c of this.carts.list) {
      if (c.dead) continue;
      const box = this.carts.box(c), t = { x: c.x, y: c.y, z: c.z, vx: c.vx, vy: c.vy, vz: c.vz, yaw: c.yRot, width: 0.98, height: 0.7, box, place: (x: number, y: number, z: number) => { c.x = c.xo = x; c.y = c.yo = y; c.z = c.zo = z; } };
      const gone = () => { c.dead = true; g.world.markUnsaved(Math.floor(c.x), Math.floor(c.z)); };
      if (c.rider === (p as unknown as CartPeer)) { g.portals.vehicleTrip(t, 'cart', () => this.saveOne(c), () => { this.carts.eject(c); gone(); }); continue; }
      if (c.rider) continue;
      g.portals.entityTick(t, c.portalCooldown ?? 0, (n) => { c.portalCooldown = n; }, true, 'cart', () => this.saveOne(c), gone);
    }
  }
  tick() {
    const g = this.g, p = g.player, carts = this.carts;
    const before = carts.list.map((c) => [c, c.x, c.z] as [Cart, number, number]);
    // (AbstractMinecart.useExperimentalMovement and the top speed its game rule sets)
    carts.experimental = g.datapacks.features.includes('minecraft:minecart_improvements'); carts.maxSpeedRule = g.rules.maxMinecartSpeed;
    const ridden = this.riding(), lastYRot = ridden?.yRot ?? 0;
    carts.tick();
    this.rotateRider(ridden, lastYRot);
    // a cart is saved with the chunk it is in: the chunks it moved in, left or vanished from have something new to save
    for (const [c, x, z] of before) if (c.dead || c.x !== x || c.z !== z) { g.world.markUnsaved(Math.floor(x), Math.floor(z)); if (!c.dead) g.world.markUnsaved(Math.floor(c.x), Math.floor(c.z)); }
    // LivingEntity.pushEntities: whoever walks into a cart shoves it (AbstractMinecart.push)
    if (carts.list.length) {
      for (const peer of this.peers()) {
        if (peer.vehicle) continue;
        const b = peer.box();
        for (const c of carts.inBox(b[0], b[1], b[2], b[3], b[4], b[5])) carts.push(c, peer);
      }
    }
    // Player.rideTick: the sneak key gets the player out
    { const c = this.riding(); if (c && (g.input.shift || g.survival.dead)) carts.eject(c); }
    this.portalTick();
    // a menu of a cart closes when the cart is gone or out of reach (ContainerEntity.isChestVehicleStillValid)
    if (this.menuCart) {
      const c = this.menuCart;
      if (!g.ui.screen) this.menuCart = null;
      else if (c.dead || Math.hypot(c.x - p.x, c.y + CART_HEIGHT / 2 - (p.y + p.eyeHeight), c.z - p.z) > g.reach + 4) { this.menuCart = null; g.ui.close(); }
    }
    this.sounds();
  }
  /**
   * MinecartSoundInstance and RidingMinecartSoundInstance: every cart that rolls near the player has its rolling sound,
   * louder with the speed (its pitch creeps up while it keeps going); the player in a cart hears the inside of it.
   */
  private sounds() {
    const g = this.g, p = g.player, live = new Set<number>();
    for (const c of this.carts.list) {
      if (c.dead) continue;
      const speed = Math.fround(Math.sqrt(c.vx * c.vx + c.vz * c.vz)), near = Math.abs(c.x - p.x) < 24 && Math.abs(c.z - p.z) < 24 && Math.abs(c.y - p.y) < 24;
      let r = this.rolling.get(c.id);
      if (!r) { if (!near || speed < 0.01) continue; const made = g.sounds.loop('entity.minecart.riding'); if (!made) continue; r = { h: made, pitch: 0 }; this.rolling.set(c.id, r); }
      else if (!near) continue;
      live.add(c.id);
      if (speed >= 0.01) { r.pitch = Math.min(1, Math.max(0, r.pitch + 0.0025)); r.h.set(Math.min(Math.max(speed, 0), 0.5) * 0.7, r.pitch, c.x, c.y, c.z); }
      else { r.pitch = 0; r.h.set(0, 0, c.x, c.y, c.z); }
    }
    for (const [id, r] of this.rolling) if (!live.has(id)) { r.h.stop(); this.rolling.delete(id); }
    const v = this.riding();
    if (v && !v.dead) {
      if (!this.inside) this.inside = g.sounds.loop('entity.minecart.inside');
      const speed = Math.fround(Math.sqrt(v.vx * v.vx + v.vz * v.vz));
      this.inside?.set(speed >= 0.01 && !p.eyeInWater ? Math.min(Math.max(speed, 0), 1) * 0.75 : 0, 1);
    } else if (this.inside) { this.inside.stop(); this.inside = null; }
  }

  // ---------------- command block carts
  /** MinecartCommandBlock.MinecartCommandBase: the cart runs its command as itself, from where it is, facing its way */
  private runCommand(c: Cart) {
    const g = this.g, d = c.cb, v = g.cmdEntities.of(c); if (!d || !v) return;
    g.commandBlocks.run(d, (out, cb) => new Source(g, out, [c.x, c.y, c.z], [c.yRot, c.xRot], g.dim, 2, v.name(), v.name(), v, false, cb));
  }
  /** ServerGamePacketListenerImpl.handleSetCommandMinecart: what its edit screen sends back */
  applyCommand(c: Cart, command: string, track: boolean) {
    const g = this.g, d = c.cb; if (!d) return;
    if (!g.commandBlocks.canUse()) { g.chat(g.uiAssets.tr('advMode.notAllowed')); return; }
    d.command = command; d.success = 0; d.track = track; if (!track) d.output = null;
    g.world.markUnsaved(Math.floor(c.x), Math.floor(c.z));
    if (command) g.chat(g.uiAssets.tr(g.rules.commandBlocksWork ? 'advMode.setCommand.success' : 'advMode.setCommand.disabled', command));
  }

  // ---------------- what a cart leaves behind
  /** VehicleEntity.destroy and AbstractMinecartContainer.remove: the cart as an item (unless a creative player broke it) and whatever it carried */
  /** ContainerEntity.unpackChestVehicleLootTable: the loot table rolls the first time anything looks at the items */
  unpack(c: Cart) {
    if (!c.lootTable || !c.items) return;
    const t = c.lootTable.replace(/^minecraft:/, ''), seed = BigInt(c.lootSeed ?? '0'); delete c.lootTable; delete c.lootSeed;
    const items = this.g.survival.loot.fill(t, seed, c.items.length, { state: 0, x: Math.floor(c.x), y: Math.floor(c.y), z: Math.floor(c.z), tool: null, entity: false });
    for (let i = 0; i < c.items.length; i++) if (!c.items[i] && items[i]) c.items[i] = items[i];
  }
  private destroyed(c: Cart, drop: boolean) {
    const sv = this.g.survival;
    this.unpack(c);
    // (the game rule entity_drops keeps the cart from dropping, and, 26.4: what it carried too, ContainerEntity.chestVehicleRemoved;
    // a player's own blow that destroys one with a container angers the piglins about whatever the rule)
    // (getDropItem: a command block or spawner cart leaves a plain minecart)
    if (drop && this.g.rules.entityDrops) sv.entities.spawn(c.x, c.y, c.z, { id: c.type === 'command_block_minecart' || c.type === 'spawner_minecart' ? 'minecart' : c.type, count: 1 });
    if (c.items && drop && c.byPlayer) this.g.mobs.angerPiglins(true);
    if (c.items && this.g.rules.entityDrops) for (const st of c.items) if (st) sv.entities.spawn(c.x, c.y + 0.3, c.z, st, (Math.random() - 0.5) * 0.2, 0.2, (Math.random() - 0.5) * 0.2);
    if (c.items) c.items.fill(null);
  }
  /**
   * AbstractMinecart.getDismountLocationForPassenger: beside the cart (seen along the way it travels) where there is
   * footing and room, else on top of it.
   */
  private dismount(c: Cart, rider: CartPeer) {
    const g = this.g, w = g.world, info = g.info, b = g.blocks;
    let d = Math.floor(c.yRot / 90.0 + 0.5) & 3;
    // OldMinecartBehavior.getMotionDirection: the cart looks sideways, the motion is a quarter turn on (or back, when flipped)
    d = c.flipped ? (d + 3) & 3 : (d + 1) & 3;
    const fw = STEP2D[d], right = STEP2D[(d + 1) & 3], left = [-right[0], -right[1]], back = [-fw[0], -fw[1]];
    const offsets = [right, left, [back[0] + right[0], back[1] + right[1]], [back[0] + left[0], back[1] + left[1]], [fw[0] + right[0], fw[1] + right[1]], [fw[0] + left[0], fw[1] + left[1]], back, fw];
    const bx = Math.floor(c.x), by = Math.floor(c.y), bz = Math.floor(c.z);
    const rb = rider.box(), half = Math.min(rb[3] - rb[0], 1) / 2, height = rb[4] - rb[1];
    const top = (x: number, y: number, z: number): number => {
      // the height of the collision shape, with climbable blocks and open trapdoors taken as nothing (DismountHelper.nonClimbableShape)
      const s = w.getState(x, y, z), name = b.name(s);
      if (name === 'ladder' || name.endsWith('vine') || name.endsWith('vines') || name.endsWith('vines_plant') || name === 'scaffolding' || (info.isA(name, 'TrapDoorBlock') && b.get(s, 'open') === 'true')) return -1;
      const sh = info.collision[s]; if (sh === 0) return -1;
      const a = info.shapes[sh]; let m = -1; for (let i = 0; i < a.length; i += 6) m = Math.max(m, a[i + 4]);
      return m;
    };
    let to: [number, number, number] | null = null;
    outer: for (const oy of [0, 1, -1]) for (const o of offsets) {
      const tx = bx + o[0], ty = by + oy, tz = bz + o[1];
      // Level.getBlockFloorHeight: the top of the shape in the block, or of a tall one below (a fence), counted from this block
      let floor = top(tx, ty, tz);
      if (floor < 0) { const below = top(tx, ty - 1, tz); floor = below >= 1.0 ? below - 1.0 : -Infinity; }
      if (!(floor > -Infinity) || !(floor < 1.0)) continue;
      const px = tx + 0.5, py = ty + floor, pz = tz + 0.5, box = [px - half, py, pz - half, px + half, py + height, pz + half];
      collectBoxes(w, b, info, box, scratch);
      // (DismountHelper.canDismountTo: inside the world border too)
      if (intersectsAny(box, scratch) || !this.g.border.withinBox(box)) continue;
      to = [px, py, pz]; break outer;
    }
    if (!to) to = [c.x, c.y + CART_HEIGHT, c.z];
    rider.x = to[0]; rider.y = to[1]; rider.z = to[2]; rider.vx = 0; rider.vy = 0; rider.vz = 0;
    if (rider.isPlayer) { const p = g.player; p.ox = p.x; p.oy = p.y; p.oz = p.z; p.fallDistance = 0; }
  }

  // ---------------- the player and carts
  /** the cart the view ray meets first within reach (ProjectileUtil.getEntityHitResult), not the one the player sits in */
  pick(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, reach: number): { cart: Cart; dist: number } | null {
    let best: Cart | null = null, bd = reach; const p = this.g.player;
    for (const c of this.carts.list) {
      if (c.dead || p.vehicle === c || Math.abs(c.x - ox) > reach + 2 || Math.abs(c.z - oz) > reach + 2) continue;
      const b = this.carts.box(c), o = [ox, oy, oz], d = [dx, dy, dz]; let t0 = 0, t1 = bd, hit = true;
      for (let a = 0; a < 3 && hit; a++) {
        if (Math.abs(d[a]) < 1.0e-9) { if (o[a] < b[a] || o[a] > b[a + 3]) hit = false; continue; }
        let ta = (b[a] - o[a]) / d[a], tb = (b[a + 3] - o[a]) / d[a]; if (ta > tb) { const t = ta; ta = tb; tb = t; }
        if (ta > t0) t0 = ta; if (tb < t1) t1 = tb; if (t0 > t1) hit = false;
      }
      if (hit && t0 < bd) { bd = t0; best = c; }
    }
    return best ? { cart: best, dist: bd } : null;
  }
  /** Player.attack on a cart: the hits add up (VehicleEntity.hurtServer) */
  attack(c: Cart) {
    const g = this.g, sv = g.survival, p = g.player;
    let dmg = sv.attribute('attack_damage', 1); const scale = sv.attackStrengthScale(0.5);
    dmg *= 0.2 + scale * scale * 0.8; sv.attackTicker = 0;
    if (!(dmg > 0)) return;
    const full = scale > 0.9, crit = full && p.fallDistance > 0 && !p.onGround && !p.inWater && !p.sprinting && !p.flying;
    if (crit) dmg *= 1.5;
    this.carts.hurt(c, dmg, sv.creative, false, g.mobs.player, true);
    g.sounds.play(crit ? 'entity.player.attack.crit' : full ? 'entity.player.attack.strong' : 'entity.player.attack.weak', 1, 1, [p.x, p.y, p.z]);
  }
  /** Entity.interact of each kind of cart; true when the click was used */
  interact(c: Cart): boolean {
    const g = this.g, sv = g.survival, p = g.player, a = g.uiAssets;
    switch (c.type) {
      case 'minecart':
        // Minecart.interact: get in, unless sneaking or the seat is taken
        if (g.input.shift || c.rider || p.vehicle) return false;
        if (!this.carts.mount(c, p as unknown as CartPeer)) return false;
        p.rideStart();
        // Gui.setOverlayMessage("mount.onboard"): how to get out again
        { const key = g.keyLabel(g.options.keys.shift), msg = a.tr('mount.onboard', key); g.overlayMessage(msg === 'mount.onboard' ? `Press ${key} to Dismount` : msg); }
        return true;
      case 'chest_minecart': case 'hopper_minecart': {
        // unpackChestVehicleLootTable for the player: GENERATE_LOOT
        if (c.lootTable) g.advancements.containerLoot(c.lootTable);
        this.unpack(c);
        const list = { items: c.items!, changed: () => {} }, title = a.tr('entity.minecraft.' + c.type);
        sv.stopDestroy(); this.menuCart = c;
        // MinecartChest.interact: piglins that see it mind; GameEvent.CONTAINER_OPEN, and CONTAINER_CLOSE where it is then (stopOpen)
        if (c.type === 'chest_minecart') { g.mobs.angerPiglins(true); g.vibes.post('container_open', c.x, c.y, c.z, g.mobs.player); }
        g.ui.open(c.type === 'chest_minecart' ? new ChestScreen(g, new ChestMenu(sv.host, [list], () => g.vibes.post('container_close', c.x, c.y, c.z, g.mobs.player)), title) : new HopperScreen(g, new HopperMenu(sv.host, list), title));
        return true;
      }
      case 'furnace_minecart': {
        // MinecartFurnace.addFuel: coal or charcoal burns for three minutes and pushes the cart away from the player
        const held = sv.inv.held;
        if (held && sv.items.inTag(held.id, 'furnace_minecart_fuel') && c.fuel! + 3600 <= 32000) {
          c.fuel! += 3600; c.pushX = c.x - p.x; c.pushY = 0; c.pushZ = c.z - p.z;
          sv.consumeHeld(1);
        }
        return true;
      }
      // MinecartCommandBlock.interact: a game master opens its screen
      case 'command_block_minecart':
        if (!g.commandBlocks.canUse()) return false;
        g.ui.open(new CommandBlockEditScreen(g, { cart: c }));
        return true;
      default: return false;
    }
  }
  /** MinecartItem.useOn: a cart item on a rail puts the cart there; 1 when it did */
  place(id: string, x: number, y: number, z: number, state: number): number {
    const R = this.g.sim.rails, shape = R.shape[state];
    if (shape < 0 || !(CART_TYPES as string[]).includes(id)) return 0;
    const carts = this.carts, c = carts.add(id as CartType, x + 0.5, y + 0.0625 + (shape >= 2 && shape <= 5 ? 0.5 : 0), z + 0.5);
    if (carts.experimental) {
      // (createMinecart sets it on its rails; with the experiment a cart is not put where another one already is)
      carts.placed(c);
      const b = carts.box(c);
      for (const o of carts.inBox(b[0], b[1], b[2], b[3], b[4], b[5])) if (o !== c) { carts.list.splice(carts.list.indexOf(c), 1); return 0; }
    }
    this.g.world.markUnsaved(x, z);
    this.g.survival.consumeHeld(1);
    // (MinecartItem.useOn: GameEvent.ENTITY_PLACE on the rail, with what is under it)
    this.g.vibes.atBlock('entity_place', x, y, z, this.g.mobs.player, this.g.world.getState(x, y - 1, z));
    return 1;
  }
  /** Entity.getPickResult */
  pickItem(c: Cart): string { return c.type === 'spawner_minecart' ? 'minecart' : c.type; }
  /** a blast reaches the carts: they break (TNT carts go off), and what stays is thrown about */
  blast(hit: (x: number, y: number, z: number, eyeY: number, bb: number[]) => [number, number, number, number] | null, source: Cart | null) {
    for (const c of this.carts.list.slice()) {
      if (c.dead || c === source) continue;
      const h = hit(c.x, c.y, c.z, c.y + CART_HEIGHT * 0.85, this.carts.box(c)); if (!h) continue;
      this.carts.hurt(c, h[0], false, true);
      if (!c.dead) { c.vx += h[1]; c.vy += h[2]; c.vz += h[3]; }
    }
  }
  /** carts as things a piston pushes */
  *pushed(): Iterable<{ x: number; y: number; z: number; onGround: boolean; box(): number[]; pistonMove(axis: number, amount: number, gameTime: number): void; setVel(axis: number, v: number): void }> {
    const carts = this.carts, g = this.g;
    for (const c of carts.list) {
      if (c.dead) continue;
      yield {
        get x() { return c.x; }, get y() { return c.y; }, get z() { return c.z; }, onGround: c.onGround, box: () => carts.box(c),
        pistonMove: (axis, amount) => {
          // Entity.move(MoverType.PISTON): as far as the blocks allow
          const mv = [0, 0, 0]; mv[axis] = amount;
          const bb = carts.box(c), r = g.sim.collideBox(bb, mv[0], mv[1], mv[2]);
          c.x += r[0]; c.y += r[1]; c.z += r[2];
        },
        setVel: (axis, v) => { if (axis === 0) c.vx = v; else if (axis === 1) c.vy = v; else c.vz = v; },
      };
    }
  }
  /** is a block position kept free of placed blocks by a cart (Entity.blocksBuilding) */
  blocks(x: number, y: number, z: number): boolean { for (const c of this.carts.inBox(x, y, z, x + 1, y + 1, z + 1)) { void c; return true; } return false; }
  clear() { for (const r of this.rolling.values()) r.h.stop(); this.rolling.clear(); this.inside?.stop(); this.inside = null; this.carts.clear(); this.menuCart = null; this.g.player.vehicle = null; }
}
