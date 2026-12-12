// The player riding a server's entity (Entity.startRiding on a client, LocalPlayer as a passenger). A boat the player sits
// first in, a saddled horse, a pig or strider with its stick, a harnessed happy ghast or a tame nautilus is driven here, as
// the game does (the vehicle is the client's to move: isLocalInstanceAuthoritative) and the server is told where it went
// every tick (ServerboundMoveVehiclePacket, the paddles of a boat); a minecart or anything else is carried where the
// server moves it. Getting off is the server's to decide: the sneak key goes to it with the other keys.
import type { RemoteSession } from './session';
import type { REntity } from './entities';
import type { Boat, BoatPeer } from '../game/boats';
import type { Cart, CartPeer } from '../game/carts';
import type { Mob } from '../game/mobs/entity';
import { Horse } from '../game/mobs/equine';
import { SteerableMob } from '../game/mobs/steerable';
import { HappyGhast } from '../game/mobs/happyghast';
import { AbstractNautilus } from '../game/mobs/nautilus';

export class RemoteRiding {
  /** what the player rides */
  vehicle: REntity | null = null;
  /** the player drives it */
  driving = false;
  private wasJumping = false;
  constructor(readonly s: RemoteSession) {}
  private get g() { return this.s.g; }

  /** ClientboundSetPassengersPacket with (or without) the player: on, or off */
  set(e: REntity | null) {
    if (e === this.vehicle) return;
    if (this.vehicle) this.off();
    if (e) this.on(e);
  }
  private on(e: REntity) {
    const g = this.g, p = g.player;
    this.vehicle = e; this.wasJumping = false;
    const key = g.keyLabel(g.options.keys.shift), say = () => { const msg = g.uiAssets.tr('mount.onboard', key); g.overlayMessage(msg === 'mount.onboard' ? `Press ${key} to Dismount` : msg); };
    switch (e.puppet.kind) {
      case 'boat': {
        const b = e.puppet.boat;
        g.boats.boats.startRiding(b, p as unknown as BoatPeer, true);
        // (into a boat the view turns with it)
        p.yaw = b.yRot; p.rideStart(); say();
        break;
      }
      case 'cart': { const c = e.puppet.cart; c.rider = p as unknown as CartPeer; (p as unknown as { vehicle: unknown }).vehicle = c; p.rideStart(); say(); break; }
      case 'mob': {
        const m = e.puppet.mob;
        if (m instanceof Horse) g.mounts.mount(m);
        else if (m instanceof SteerableMob || m instanceof HappyGhast || m instanceof AbstractNautilus) g.mounts.ride(m);
        else { (p as unknown as { vehicle: unknown }).vehicle = m; p.rideStart(); say(); }
        break;
      }
      default: p.rideStart(); say();
    }
    this.driving = this.drives();
    e.local = this.driving;
  }
  private off() {
    const g = this.g, p = g.player, e = this.vehicle!;
    this.vehicle = null; this.driving = false; e.local = false;
    switch (e.puppet.kind) {
      case 'boat': g.boats.boats.stopRiding(e.puppet.boat, p as unknown as BoatPeer); break;
      case 'cart': { const c = e.puppet.cart; if (c.rider === (p as unknown)) c.rider = null; (p as unknown as { vehicle: unknown }).vehicle = null; break; }
      case 'mob': if (g.mounts.steed) g.mounts.dismount(); else (p as unknown as { vehicle: unknown }).vehicle = null; break;
      default: (p as unknown as { vehicle: unknown }).vehicle = null;
    }
  }
  /** Entity.isLocalInstanceAuthoritative of the vehicle: the player is the one who steers it */
  private drives(): boolean {
    const e = this.vehicle; if (!e) return false;
    if (e.puppet.kind === 'boat') return this.g.boats.boats.controller(e.puppet.boat) === (this.g.player as unknown as BoatPeer);
    if (e.puppet.kind === 'mob') {
      const m = e.puppet.mob;
      if (m instanceof Horse) return m.controlled;
      return m instanceof SteerableMob || m instanceof HappyGhast || m instanceof AbstractNautilus;
    }
    return false;
  }

  /**
   * ClientLevel.tickNonPassenger and tickPassenger: the vehicle the player drives moves first, by the keys of the tick before
   * (a boat's paddles go to the server as it does), then the player's own tick (LocalPlayer.aiStep: its keys, a charged jump let
   * go), then the vehicle puts it on its seat (positionRider), and last the keys go to a boat for its next tick
   */
  tick(inp: { forward: boolean; backward: boolean; left: boolean; right: boolean; jump: boolean; shift: boolean; sprint: boolean }) {
    const g = this.g, p = g.player, e = this.vehicle; if (!e) return;
    // (a horse saddled or unsaddled under the player: whether it is driven may change)
    const d = this.drives(); if (d !== this.driving) { this.driving = d; e.local = d; }
    this.pending = null;
    if (this.driving) {
      if (e.puppet.kind === 'boat') {
        const b = e.puppet.boat;
        g.boats.boats.tickOne(b);
        this.send('paddle_boat', (w) => { w.bool(b.paddle[0]); w.bool(b.paddle[1]); });
        this.pending = [b.x, b.y, b.z, b.yRot, 0, b.onGround];
      } else if (e.puppet.kind === 'mob') {
        // (the mount reads its rider's keys and look from the player as the mobs see it)
        const m = e.puppet.mob;
        g.mobs.syncPlayer();
        m.remoteDrive();
        this.pending = [m.x, m.y, m.z, m.yRot, m.xRot, m.onGround];
      }
      if (this.pending) { e.x = this.pending[0]; e.y = this.pending[1]; e.z = this.pending[2]; e.yRot = this.pending[3]; e.xRot = this.pending[4]; }
    }
    const canSprint = e.puppet.kind === 'mob' && e.puppet.mob instanceof Horse && e.puppet.mob.canSprint;
    p.rideTick(inp, canSprint);
    if (e.puppet.kind === 'mob') {
      // LocalPlayer.sendRidingJump: the jump a charged bar let go (a nautilus's dash too)
      const power = g.mounts.rideInput(this.wasJumping);
      if (power >= 0) this.send('player_command', (w) => { w.varInt(this.s.playerId); w.varInt(3); w.varInt(power); });
      this.wasJumping = inp.jump;
    }
    switch (e.puppet.kind) {
      case 'boat': {
        const b = e.puppet.boat;
        g.boats.boats.positionRiders(b);
        // LocalPlayer.rideTick: AbstractBoat.setInput
        if (this.driving) g.boats.input({ left: inp.left, right: inp.right, forward: inp.forward, backward: inp.backward });
        g.boats.passengerTurned();
        break;
      }
      case 'mob': { const m = e.puppet.mob; if (g.mounts.steed) g.mounts.positionRider(g.mounts.steed); else this.carry(m.x, m.y + m.height * 0.75); break; }
      case 'cart': g.carts.carts.positionRider(e.puppet.cart as Cart); break;
      default: this.carry(e.x, e.y + e.info[1] * 0.75);
    }
  }
  /** where the vehicle the player drives went this tick, for ServerboundMoveVehiclePacket */
  private pending: [number, number, number, number, number, boolean] | null = null;
  /** LocalPlayer.tick, after the passenger's ServerboundMovePlayerPacket.Rot: the vehicle it drives, where it went */
  flush() {
    const v = this.pending; this.pending = null;
    if (v && this.vehicle && this.driving) this.send('move_vehicle', (w) => { w.f64(v[0]); w.f64(v[1]); w.f64(v[2]); w.f32(v[3]); w.f32(v[4]); w.bool(v[5]); });
  }
  private carry(x: number, y: number) { const p = this.g.player; p.x = x; p.y = y - p.ridingOffset + 0.6; p.vx = p.vy = p.vz = 0; void this.vehicle; }
  /** ClientboundMoveVehiclePacket: the server puts the vehicle back where it says, and hears back from it */
  moved(x: number, y: number, z: number, yRot: number, xRot: number) {
    const e = this.vehicle; if (!e || !this.driving) return;
    const o = e.puppet.kind === 'boat' ? e.puppet.boat : e.puppet.kind === 'mob' ? e.puppet.mob : null; if (!o) return;
    const cur = o as unknown as { x: number; y: number; z: number; yRot: number; xRot?: number };
    if (Math.hypot(cur.x - x, cur.y - y, cur.z - z) > 1.0e-5) { cur.x = x; cur.y = y; cur.z = z; cur.yRot = yRot; if (cur.xRot !== undefined) cur.xRot = xRot; e.x = x; e.y = y; e.z = z; }
    const og = (o as { onGround: boolean }).onGround, v = [cur.x, cur.y, cur.z, cur.yRot, cur.xRot ?? 0] as const;
    this.send('move_vehicle', (w) => { w.f64(v[0]); w.f64(v[1]); w.f64(v[2]); w.f32(v[3]); w.f32(v[4]); w.bool(og); });
  }
  private send(name: string, body: Parameters<RemoteSession['conn']['send']>[1]) { this.s.conn.send(name, body); }
  /** the vehicle's mob, for the screens a rider opens (a horse's inventory) */
  get mount(): Mob | null { return this.vehicle?.puppet.kind === 'mob' ? this.vehicle.puppet.mob : null; }
  /** MultiPlayerGameMode.isServerControlledInventory: the vehicle has an inventory of its own (HasCustomInventoryScreen) */
  get hasInventory(): boolean {
    const e = this.vehicle; if (!e) return false;
    if (e.puppet.kind === 'boat') return e.puppet.boat.chest;
    return e.puppet.kind === 'mob' && (e.puppet.mob instanceof Horse || e.puppet.mob instanceof AbstractNautilus);
  }
}
