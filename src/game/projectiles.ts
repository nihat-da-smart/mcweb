// The entities of the world that are neither mobs nor dropped items: arrows (AbstractArrow with Projectile) and primed
// TNT (PrimedTnt). They move, hit and go off here; who gets hurt and how is the business of the mobs and the player.
import type { Cart } from './carts';
import type { Boat } from './boats';
import type { Game } from '../engine/game';
import { ALWAYS_SHOW } from '../engine/dynamic';
import { limitPistonMovement, type Pushed } from './pistonpush';
import { F } from '../shared/stateinfo';
import { potionEffects, potionColor, type Effect, type EffectHolder } from './effects';
import type { HurtSource, Mob, Target } from './mobs/entity';
import { clipBox, clipLine, noCollision, type LineHit } from './mobs/physics';
import { triangle } from './combat';
import { EnderDragon, partBox, type DragonPart } from './mobs/dragon';
import { collisionFaceFull } from './mobs/shulker';
import { Axolotl } from './mobs/axolotl';
import type { Crystal } from './endfight';
import type { FireworkExplosion, ItemStack } from './items';
import { campfireSmoke } from './blockentity';
import type { Arrival } from './portal';

/** who shot an arrow or lit a fuse: a mob, the player, or nobody */
export type Owner = Mob | 'player' | null;
export interface Arrow {
  id: number; x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number;
  yRot: number; xRot: number; yRotO: number; xRotO: number; tickCount: number; dead: boolean;
  inGround: boolean; inGroundTime: number; /** ticks spent stuck (it vanishes after a minute) */ life: number; /** the quiver after it struck */ shake: number;
  baseDamage: number; crit: boolean; /** AbstractArrow.Pickup: 0 nobody, 1 anybody, 2 creative players only */ pickup: number;
  owner: Owner; /** the arrow has left its owner's reach, so it can hit them too */ leftOwner: boolean;
  fireTicks: number; /** the item it was shot as and can be picked up as */ item: string; /** the block it stuck in */ lastState: number;
  /** AbstractArrow.firedFromWeapon: the bow it came from, whose enchantments (power, punch) it carries */
  weapon?: ItemStack;
  /** Entity.portalCooldown */
  portalCooldown?: number;
  /** Arrow.addEffect: what a tipped arrow (or a stray's) does to whatever it hits */
  effects?: Effect[];
  /** AbstractArrow.soundEvent: the sound of its hit (a crossbow's bolt has its own) */
  hitSound?: string;
  /** the potion of a tipped arrow (it comes back with the arrow when it is picked up) */
  potion?: string;
  /** AbstractArrow.pierceLevel: how many more it may go through (a crossbow's piercing), and those it went through already */
  pierce?: number; pierced?: Set<unknown>;
  /** AbstractArrow.piercedAndKilledEntities: what a piercing arrow killed so far */
  killed?: Mob[];
  /** ThrownTrident: the trident it is (picked up as it was), its loyalty, whether it struck, and its flight back */
  trident?: { stack: ItemStack; loyalty: number; dealt: boolean; returning: boolean; ret: number };
  /** Projectile.lastDeflectedBy: what turned it back last (it turns it no more) */
  deflectedBy?: Target | null;
}
/**
 * FireworkRocketEntity: a rocket that rises faster and faster (or flies straight on, when a crossbow or a dispenser shot it at
 * an angle) and bursts into the stars it was made with when its time is up, or when it runs into something.
 */
export interface Rocket {
  id: number; x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number;
  yRot: number; xRot: number; yRotO: number; xRotO: number; life: number; lifetime: number; item: ItemStack;
  /** shotAtAngle: no lift of its own, and it is drawn along its flight */
  angled: boolean; owner: Owner; leftOwner: boolean; dead: boolean; tickCount: number; hcol: boolean; portalCooldown?: number;
  /** attachedToEntity: a rocket a gliding player set off, which drives them on */
  attached?: boolean;
  deflectedBy?: Target | null;
}
/** FireworkParticles.Starter: the burst of a rocket, one star every other tick (no picture of its own) */
interface Burst { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; lifetime: number; explosions: FireworkExplosion[]; twinkle: boolean; dead: boolean }
/** FireworkParticles.Starter: the outlines of the star and the creeper face, as x and y steps */
const STAR_COORDS = [[0.0, 1.0], [0.3455, 0.309], [0.9511, 0.309], [Math.fround(0.37959182), Math.fround(-0.12653062)], [Math.fround(0.6122449), Math.fround(-0.8040816)], [0.0, Math.fround(-0.35918367)]];
const CREEPER_COORDS = [[0.0, 0.2], [0.2, 0.2], [0.2, 0.6], [0.6, 0.6], [0.6, 0.2], [0.2, 0.2], [0.2, 0.0], [0.4, 0.0], [0.4, -0.6], [0.2, -0.6], [0.2, -0.4], [0.0, -0.4]];
/** DyeColor.BLACK.getFireworkColor: the colour of a star made without one */
const BLACK_FIREWORK = 1973019;
export interface PrimedTnt {
  id: number; x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number;
  fuse: number; owner: Owner; onGround: boolean; dead: boolean;
  /** Entity.portalCooldown, and PrimedTnt.usedPortal: one that came through a portal does not break nether portal blocks */
  portalCooldown?: number; usedPortal?: boolean;
}
const DEG = Math.PI / 180, RAD = 180 / Math.PI, f = Math.fround;
// Direction steps by index: down, up, north, south, west, east
const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0];
const gaussian = () => { let u = 0, v = 0; while (u === 0) u = Math.random(); while (v === 0) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
/** BlockState.entityCanStandOn: the top of the collision shape is whole */
const collisionTopFull = (g: Game, state: number) => collisionFaceFull(g.mobs.world, state, 1);
/** Projectile.lerpRotation: a fifth of the way towards the new angle, the short way round */
function lerpRotation(rotO: number, rot: number): number {
  while (rot - rotO < -180) rotO -= 360;
  while (rot - rotO >= 180) rotO += 360;
  return rotO + 0.2 * (rot - rotO);
}

/** EyeOfEnder: a thrown eye flying toward a stronghold, then breaking or dropping */
export interface Eye { id?: number; x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number; tx: number; ty: number; tz: number; life: number; survive: boolean; item: ItemStack; dead: boolean; tickCount: number }
/** a thrown item (ThrowableItemProjectile): snowballs, eggs, ender pearls, bottles o' enchanting, splash and lingering potions */
/**
 * Entity.checkInsideBlocks along the movement: the box swept from where a fast projectile was to where it is, so that it
 * does not fly through the thin middle of a portal between two ticks
 */
function swept(o: { x: number; y: number; z: number; ox: number; oy: number; oz: number }, half: number, h: number): number[] {
  return [Math.min(o.x, o.ox) - half, Math.min(o.y, o.oy), Math.min(o.z, o.oz) - half, Math.max(o.x, o.ox) + half, Math.max(o.y, o.oy) + h, Math.max(o.z, o.oz) + half];
}
export interface Thrown { id: number; x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number; item: string; potion: string; owner: Owner; leftOwner: boolean; dead: boolean; tickCount: number; deflectedBy?: Target | null; /** Entity.portalCooldown */ portalCooldown?: number; }
/**
 * A fireball (AbstractHurtingProjectile): a ghast's large one, which blows up where it hits, or the small one of a blaze or
 * a dispenser, which sets fire. It needs no gravity: its motion grows along itself by the acceleration power every tick.
 */
export interface Fireball {
  id: number; x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number;
  small: boolean; /** LargeFireball.explosionPower */ power: number; /** accelerationPower */ accel: number;
  owner: Owner; leftOwner: boolean; dead: boolean; tickCount: number; portalCooldown?: number;
  /** a DragonFireball: a trail of breath, and a cloud of it where it lands */
  dragon?: boolean;
  /** a WindCharge: straight on at its speed, a gust where it hits (`noDeflect`: the ticks before a blow can turn it) */
  wind?: boolean;
  /** a BreezeWindCharge: a breeze's, whose gust is wider (a radius of three) and pushes less hard */
  breeze?: boolean;
  deflectedBy?: Target | null;
  /** a WitherSkull (a blue one is dangerous), turned towards where it flies (ProjectileUtil.rotateTowardsMovement) */
  skull?: { dangerous: boolean; yRot: number; xRot: number; yRotO: number; xRotO: number };
}
/** ShulkerBullet: homes in on its target along the block grid, one axis at a time */
export interface Bullet {
  id: number; x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number;
  yRot: number; xRot: number; yRotO: number; xRotO: number;
  owner: Mob | null; target: Target | null; leftOwner: boolean; dead: boolean; tickCount: number; portalCooldown?: number;
  /** currentMoveDirection (-1: none), flightSteps and the wanted motion */
  dir: number; steps: number; tdx: number; tdy: number; tdz: number;
  deflectedBy?: Target | null;
}
const BDX = [0, 0, 0, 0, -1, 1], BDY = [-1, 1, 0, 0, 0, 0], BDZ = [0, 0, -1, 1, 0, 0];
/** Direction.getAxis of each direction (0 x, 1 y, 2 z) */
export const AXIS_OF = [1, 1, 2, 2, 0, 0];
/** AreaEffectCloud: what a lingering potion leaves where it broke */
export interface Cloud {
  id: number; x: number; y: number; z: number; radius: number; potion: string; color: number; tickCount: number; dead: boolean; owner: Owner; victims: Map<unknown, number>;
  /** AreaEffectCloud's settings where they are not a lingering potion's: waitTime, duration, radiusPerTick, radiusOnUse, potionDurationScale */
  wait?: number; duration?: number; perTick?: number; onUse?: number; scale?: number;
  /** its own effects (id, duration, amplifier) and particle (dragon's breath) */
  effects?: [string, number, number][]; particle?: string;
}
/** a dragon part or an end crystal as something a projectile can hit */
type PartTarget = Target & { dragonPart?: DragonPart; crystal?: Crystal };
const partTarget = (p: DragonPart): PartTarget => ({ x: p.x, y: p.y, z: p.z, eyeY: p.y + p.h * 0.85, width: p.w, height: p.h, alive: true, creative: false, sneaking: false, isPlayer: false, dragonPart: p });
const crystalTarget = (c: Crystal): PartTarget => ({ x: c.x, y: c.y, z: c.z, eyeY: c.y + 1.7, width: 2, height: 2, alive: !c.dead, creative: false, sneaking: false, isPlayer: false, crystal: c });
/** ThrowableItemProjectile.getDefaultGravity of each kind */
const THROWN_GRAVITY: Record<string, number> = { splash_potion: 0.05, lingering_potion: 0.05, experience_bottle: 0.07 };
/** how each throwable leaves the hand (the item's use): its sound, the upward tilt and the speed */
export const THROWABLE: Record<string, [string, number, number]> = {
  snowball: ['entity.snowball.throw', 0, 1.5], egg: ['entity.egg.throw', 0, 1.5], blue_egg: ['entity.egg.throw', 0, 1.5], brown_egg: ['entity.egg.throw', 0, 1.5],
  // (26.4: IceBallItem)
  ice_ball: ['entity.ice_ball.throw', 0, 1.5],
  ender_pearl: ['entity.ender_pearl.throw', 0, 1.5], experience_bottle: ['entity.experience_bottle.throw', -20, 0.7],
  splash_potion: ['entity.splash_potion.throw', -20, 0.5], lingering_potion: ['entity.lingering_potion.throw', -20, 0.5],
};
const EGG_VARIANT: Record<string, string> = { egg: 'temperate', blue_egg: 'cold', brown_egg: 'warm' };
export class Projectiles {
  arrows: Arrow[] = []; tnt: PrimedTnt[] = []; thrown: Thrown[] = []; spits: Thrown[] = []; clouds: Cloud[] = []; fireballs: Fireball[] = []; rockets: Rocket[] = []; eyes: Eye[] = []; bullets: Bullet[] = []; nextId = 1;
  /** the bursts of rockets that went off (client particles), and sounds that wait for the time sound takes to get here */
  private bursts: Burst[] = []; private delayed: { ticks: number; id: string; vol: number; pitch: number; at: [number, number, number] }[] = [];
  constructor(private game: Game) {}
  clear() { this.arrows = []; this.tnt = []; this.thrown = []; this.spits = []; this.clouds = []; this.fireballs = []; this.rockets = []; this.eyes = []; this.bullets = []; this.bursts = []; this.delayed = []; }
  /** the living thing behind an owner, as something that can be hurt or blamed */
  target(o: Owner): Target | null { return o === 'player' ? this.game.mobs.world.player : o; }
  /** Projectile.tick: GameEvent.PROJECTILE_SHOOT on its first tick, from whoever shot it */
  private shot(p: { x: number; y: number; z: number; tickCount: number; owner: Owner }) { if (p.tickCount === 0) this.game.vibes.post('projectile_shoot', p.x, p.y, p.z, this.target(p.owner)); }
  /**
   * Projectile.onHit: GameEvent.PROJECTILE_LAND, from the projectile (its owner known to the listeners): where it struck a
   * living thing, or at the middle of the block it struck, with that block
   */
  /**
   * Projectile.mayInteract and mayBreak (26.4): an impact projectile (entity type tag impact_projectiles), where the game rule
   * projectiles_can_break_blocks lets it, whose owner may change the world (ownerCanBreakBlock): a player not in adventure mode,
   * a mob where mobs may grief, no one outside a world of adventure
   */
  mayBreak(owner: Owner, type: string): boolean {
    const g = this.game, impact = (g.survival.gameData.entityTags?.impact_projectiles ?? ['arrow', 'spectral_arrow', 'firework_rocket', 'ice_ball', 'snowball', 'fireball', 'small_fireball', 'egg', 'trident', 'dragon_fireball', 'wither_skull', 'wind_charge', 'breeze_wind_charge']) as string[];
    if (!impact.map((t) => t.replace(/^minecraft:/, '')).includes(type) || !g.rules.projectilesCanBreakBlocks) return false;
    if (owner === null) return (g.save_?.defaultMode ?? g.save_?.mode) !== 'adventure';
    if (owner === 'player') return g.survival.mode !== 'adventure';
    return g.rules.mobGriefing !== false;
  }
  /**
   * Projectile.onHitBlock: what the block makes of being hit (Sim.projectileHit), with the owner behind it; `type` is the
   * projectile's entity type. A chorus flower breaks, a decorated pot cracks and breaks (with mayBreak)
   */
  blockHit(owner: Owner, bx: number, by: number, bz: number, face: number, hitY: number, burning = false, fastTrident = false, type = '') {
    const g = this.game, was = g.sim.actor, by0 = this.target(owner), may = this.mayBreak(owner, type), state = g.world.getState(bx, by, bz), name = g.blocks.name(state);
    g.sim.actor = by0?.isPlayer ? by0 : null;
    try {
      g.sim.projectileHit(bx, by, bz, face, hitY, burning, fastTrident, may);
      // ChorusFlowerBlock.onProjectileHit
      if (name === 'chorus_flower' && may) g.sim.destroyBlock(bx, by, bz, true);
      // DecoratedPotBlock.onProjectileHit: it cracks and breaks, scattering its sherds and what it held
      if (g.info.isA(name, 'DecoratedPotBlock') && may) { g.sim.setBlock(bx, by, bz, g.blocks.with(state, 'cracked', 'true'), 260); g.sim.destroyBlock(bx, by, bz, true); }
    } finally { g.sim.actor = was; }
  }
  /**
   * CollisionGetter.clipIncludingBorder: the first block on the way; but a flight from inside the world border that would end
   * outside it stops at the border, the point pulled back inside (BlockHitResult.isWorldBorderHit, facing the way it flew)
   */
  private clip(px: number, py: number, pz: number, ex: number, ey: number, ez: number): (LineHit & { border?: true }) | null {
    const g = this.game, hit = clipLine(g.world, g.blocks, g.info, px, py, pz, ex, ey, ez);
    const hx = hit ? hit.x : ex, hy = hit ? hit.y : ey, hz = hit ? hit.z : ez, at = g.border.clipLine(px, pz, hx, hz);
    if (!at) return hit;
    // Direction.getApproximateNearest of the move (north when it is nothing)
    const d = [hx - px, hy - py, hz - pz], N = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
    let face = 2, top = Math.fround(1.4e-45);
    for (let i = 0; i < 6; i++) { const dot = Math.fround(N[i][0] * d[0] + N[i][1] * d[1] + N[i][2] * d[2]); if (dot > top) { top = dot; face = i; } }
    const len = Math.hypot(ex - px, ey - py, ez - pz), bx = Math.floor(at[0]), by = Math.floor(hy), bz = Math.floor(at[1]);
    return { t: len > 0 ? Math.min(1, Math.hypot(at[0] - px, hy - py, at[1] - pz) / len) : 0, x: at[0], y: hy, z: at[1], bx, by, bz, state: g.world.getState(bx, by, bz), face, border: true };
  }
  private landEvent(p: { x: number; y: number; z: number; owner: Owner; dead: boolean }, block: { bx: number; by: number; bz: number; state: number } | null) {
    const src = { thing: 'projectile' as const, owner: this.target(p.owner), gone: () => p.dead };
    if (block) this.game.vibes.post('projectile_land', block.bx + 0.5, block.by + 0.5, block.bz + 0.5, src, block.state);
    else this.game.vibes.post('projectile_land', p.x, p.y, p.z, src);
  }

  // ---------------- arrows
  /** new Arrow(level, x, y, z): 0.5 wide and high, base damage 2 */
  newArrow(x: number, y: number, z: number, owner: Owner, item: string, pickup: number): Arrow {
    const a: Arrow = {
      id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, yRot: 0, xRot: 0, yRotO: 0, xRotO: 0, tickCount: 0, dead: false,
      inGround: false, inGroundTime: 0, life: 0, shake: 0, baseDamage: 2, crit: false, pickup, owner, leftOwner: false, fireTicks: 0, item, lastState: 0,
    };
    this.arrows.push(a); return a;
  }
  /** Projectile.shoot: a direction, a speed, and how far off the mark a shot may go */
  private shoot(a: Arrow, dx: number, dy: number, dz: number, pow: number, uncertainty: number) {
    const l = Math.hypot(dx, dy, dz), n = l < 1.0e-5 ? 0 : 1 / l, u = 0.0172275 * uncertainty;
    a.vx = (dx * n + triangle(0, u)) * pow; a.vy = (dy * n + triangle(0, u)) * pow; a.vz = (dz * n + triangle(0, u)) * pow;
    a.yRot = a.yRotO = f(Math.atan2(a.vx, a.vz) * RAD); a.xRot = a.xRotO = f(Math.atan2(a.vy, Math.hypot(a.vx, a.vz)) * RAD);
    a.life = 0;
  }
  /** ProjectileDispenseBehavior for arrows: nobody's shot, anybody may pick it up (ArrowItem.asProjectile) */
  dispenseArrow(x: number, y: number, z: number, dx: number, dy: number, dz: number, item: string, pow = 1.1, uncertainty = 6): Arrow {
    const a = this.newArrow(x, y, z, null, item, 1);
    this.shoot(a, dx, dy, dz, pow, uncertainty);
    return a;
  }
  /** a mob's shot (Projectile.spawnProjectileUsingShoot) */
  shootFrom(owner: Mob, x: number, y: number, z: number, dx: number, dy: number, dz: number, pow: number, uncertainty: number, baseDamage: number, effects?: Effect[]): Arrow {
    const a = this.newArrow(x, y, z, owner, 'arrow', 0);
    a.baseDamage = baseDamage; if (effects) a.effects = effects; this.shoot(a, dx, dy, dz, pow, uncertainty);
    return a;
  }
  /**
   * ArrowItem.createArrow for the player: from just below the eyes, as the ammunition it was (a tipped arrow keeps its potion),
   * carrying the weapon it came from (EnchantmentHelper.onProjectileSpawned: flame sets it alight; piercing lets it go through)
   */
  private playerArrow(ammo: ItemStack, pickup: number, weapon?: ItemStack): Arrow {
    const p = this.game.player, a = this.newArrow(p.x, p.y + p.eyeHeight - 0.10000000149011612, p.z, 'player', ammo.id, pickup);
    if (ammo.potion) a.potion = ammo.potion;
    if (weapon) {
      a.weapon = weapon;
      const sv = this.game.survival;
      for (const [id, l] of sv.ench.of(weapon)) for (const e of sv.ench.defs[id]?.effects?.['minecraft:projectile_spawned'] ?? []) if (String(e.effect?.type).endsWith('ignite')) a.fireTicks = Math.max(a.fireTicks, Math.floor(sv.ench.value(e.effect.duration, l) * 20));
      // EnchantmentHelper.getPiercingCount, with the arrow as the item in question
      const n = Math.max(0, Math.trunc(sv.ench.modify(weapon, 'projectile_piercing', 0, { tool: ammo }, sv.erand)));
      if (n > 0) a.pierce = n;
    }
    return a;
  }
  /** ThrownTrident(level, owner, stack): from just below the eyes, carrying the trident's loyalty (its return acceleration) */
  newTrident(x: number, y: number, z: number, owner: Owner, stack: ItemStack, pickup: number): Arrow {
    const sv = this.game.survival, a = this.newArrow(x, y, z, owner, 'trident', pickup);
    const loyalty = Math.min(Math.max(Math.trunc(sv.ench.modify(stack, 'trident_return_acceleration', 0, {}, sv.erand)), 0), 127);
    a.trident = { stack, loyalty, dealt: false, returning: false, ret: 0 };
    a.hitSound = 'item.trident.hit_ground';
    return a;
  }
  /** TridentItem.releaseUsing: the trident thrown at 2.5 along the view, with the player's motion (a creative player's is for show) */
  throwTrident(stack: ItemStack, creative: boolean): Arrow {
    const p = this.game.player, a = this.newTrident(p.x, p.y + p.eyeHeight - 0.10000000149011612, p.z, 'player', stack, creative ? 2 : 1);
    const xr = f(p.pitch * DEG), yr = f(p.yaw * DEG);
    this.shoot(a, -Math.sin(yr) * Math.cos(xr), -Math.sin(xr), Math.cos(yr) * Math.cos(xr), 2.5, 1);
    a.vx += p.x - p.ox; if (!p.onGround) a.vy += p.y - p.oy; a.vz += p.z - p.oz;
    return a;
  }
  /** Drowned.performRangedAttack: at a third of the target's height, aimed higher with the distance, at 1.6 (nobody picks it up) */
  mobTrident(owner: Mob, t: { x: number; y: number; z: number; height: number }, difficulty: number) {
    const a = this.newTrident(owner.x, owner.y + owner.eyeHeight - 0.10000000149011612, owner.z, owner, { id: 'trident', count: 1 }, 0);
    const xd = t.x - owner.x, yd = t.y + t.height * 0.3333333432674408 - a.y, zd = t.z - owner.z, dist = Math.sqrt(xd * xd + zd * zd);
    this.shoot(a, xd, yd + dist * 0.2, zd, 1.6, 14 - difficulty * 4);
  }
  /**
   * ThrownTrident.tick before the arrow's: one that struck (or lay still a while) with loyalty flies back to its owner, through
   * anything, faster the more loyal; false when it is gone (its owner is dead: it drops)
   */
  private tridentReturn(a: Arrow): boolean {
    const g = this.game, sv = g.survival, t = a.trident!;
    if (a.inGroundTime > 4) t.dealt = true;
    if (!(t.loyalty > 0 && (t.dealt || t.returning) && a.owner)) return true;
    const mob = a.owner === 'player' ? null : (a.owner as Mob);
    if (mob ? mob.removed || !mob.alive : sv.dead || sv.spectator) {
      if (a.pickup === 1) sv.entities.spawn(a.x, a.y + 0.1, a.z, sv.items.copy(t.stack));
      a.dead = true; return false;
    }
    const ex = mob ? mob.x : g.player.x, ey = mob ? mob.y + mob.eyeHeight : g.player.y + g.player.eyeHeight, ez = mob ? mob.z : g.player.z;
    if (mob && Math.hypot(ex - a.x, ey - a.y, ez - a.z) < mob.width + 1) { a.dead = true; return false; }
    t.returning = true; a.inGround = false;
    const dx = ex - a.x, dy = ey - a.y, dz = ez - a.z, len = Math.hypot(dx, dy, dz) || 1, acc = 0.05 * t.loyalty;
    a.y += dy * 0.015 * t.loyalty;
    a.vx = a.vx * 0.95 + (dx / len) * acc; a.vy = a.vy * 0.95 + (dy / len) * acc; a.vz = a.vz * 0.95 + (dz / len) * acc;
    if (t.ret === 0) g.sounds.play('item.trident.return', 10, 1, [a.x, a.y, a.z]);
    t.ret++;
    return true;
  }
  /** BowItem.shootProjectile: from just below the player's eyes along the view, with the player's own motion on top (Projectile.shootFromRotation) */
  shootFromPlayer(pow: number, uncertainty: number, crit: boolean, ammo: ItemStack, pickup: number, weapon?: ItemStack): Arrow {
    const p = this.game.player, a = this.playerArrow(ammo, pickup, weapon);
    const xr = f(p.pitch * DEG), yr = f(p.yaw * DEG);
    this.shoot(a, -Math.sin(yr) * Math.cos(xr), -Math.sin(xr), Math.cos(yr) * Math.cos(xr), pow, uncertainty);
    a.vx += p.x - p.ox; if (!p.onGround) a.vy += p.y - p.oy; a.vz += p.z - p.oz;
    a.crit = crit;
    return a;
  }
  /**
   * CrossbowItem.createProjectile and shootProjectile for the player: a critical bolt with the crossbow's own hit sound, or a
   * rocket shot at an angle from a little lower. It leaves along the view turned by `angle` degrees about the player's up
   * (multishot), without the player's motion. An arrow that cost nothing (multishot, creative) is for creative players only.
   */
  shootCrossbow(proj: ItemStack, weapon: ItemStack, power: number, uncertainty: number, angle: number) {
    const p = this.game.player, xr = f(p.pitch * DEG), yr = f(-p.yaw * DEG), xu = f((p.pitch - 90) * DEG);
    // Entity.calculateViewVector for the view and for the up vector, then the view turned about the up vector
    const vx = Math.sin(yr) * Math.cos(xr), vy = -Math.sin(xr), vz = Math.cos(yr) * Math.cos(xr);
    const ux = Math.sin(yr) * Math.cos(xu), uy = -Math.sin(xu), uz = Math.cos(yr) * Math.cos(xu);
    const c = Math.cos(f(angle * DEG)), sn = Math.sin(f(angle * DEG));
    const dx = vx * c + (uy * vz - uz * vy) * sn, dy = vy * c + (uz * vx - ux * vz) * sn, dz = vz * c + (ux * vy - uy * vx) * sn;
    if (proj.id === 'firework_rocket') {
      const r = this.newRocket(p.x, p.y + p.eyeHeight - f(0.15), p.z, proj, 'player', true);
      this.aimRocket(r, dx, dy, dz, power, uncertainty);
      return;
    }
    const a = this.playerArrow(proj, proj.intangible ? 2 : 1, weapon);
    a.crit = true; a.hitSound = 'item.crossbow.hit';
    this.shoot(a, dx, dy, dz, power, uncertainty);
  }
  private arrowBox(a: Arrow): number[] { return [a.x - 0.25, a.y, a.z - 0.25, a.x + 0.25, a.y + 0.5, a.z + 0.25]; }
  /** the fluid the point of an arrow is in: 1 water, 2 lava, 0 neither */
  private fluidAt(x: number, y: number, z: number): number {
    const g = this.game, bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z), kind = g.info.fluid[g.world.getState(bx, by, bz)] & 3;
    return kind && y < by + g.player.fluidHeightAt(bx, by, bz, kind) ? kind : 0;
  }
  private tickArrow(a: Arrow) {
    const g = this.game, w = g.world, info = g.info, b = g.blocks;
    if (!w.isLoaded(Math.floor(a.x), Math.floor(a.z))) return;
    this.shot(a);
    a.ox = a.x; a.oy = a.y; a.oz = a.z; a.yRotO = a.yRot; a.xRotO = a.xRot; a.tickCount++;
    if (a.trident && !this.tridentReturn(a)) return;
    // a returning trident has no physics: it goes straight through, turned the way it came from, with no gravity
    if (a.trident?.returning) {
      a.inGroundTime = 0; if (a.shake > 0) a.shake--;
      a.xRot = lerpRotation(a.xRot, f(Math.atan2(a.vy, Math.hypot(a.vx, a.vz)) * RAD)); a.yRot = lerpRotation(a.yRot, f(Math.atan2(-a.vx, -a.vz) * RAD));
      const x0 = a.x, y0 = a.y, z0 = a.z;
      a.x += a.vx; a.y += a.vy; a.z += a.vz;
      this.ignite(a, x0, y0, z0);
      a.vx *= f(0.99); a.vy *= f(0.99); a.vz *= f(0.99);
      if (a.fireTicks > 0) a.fireTicks--;
      return;
    }
    const bx = Math.floor(a.x), by = Math.floor(a.y), bz = Math.floor(a.z), state = w.getState(bx, by, bz);
    // an arrow whose tip is inside a block's shape is stuck in it
    if (!(info.flags[state] & F.AIR) && info.collision[state] !== 0) {
      const sh = info.shapes[info.collision[state]], o = info.flags[state] & F.OFFSET ? info.offset(b.name(state), bx, bz) : null, lx = a.x - bx - (o ? o[0] : 0), ly = a.y - by, lz = a.z - bz - (o ? o[2] : 0);
      for (let i = 0; i < sh.length; i += 6) if (lx >= sh[i] && lx < sh[i + 3] && ly >= sh[i + 1] && ly < sh[i + 4] && lz >= sh[i + 2] && lz < sh[i + 5]) { a.vx = a.vy = a.vz = 0; a.inGround = true; break; }
    }
    if (a.shake > 0) a.shake--;
    const fluid = this.fluidAt(a.x, a.y, a.z);
    if (fluid === 1) a.fireTicks = 0;
    if (a.inGround) {
      // the block it stuck in is gone: it drops (AbstractArrow.shouldFall); else it waits out its minute
      const E = 0.06;
      if (a.lastState !== state && noCollision(w, b, info, [a.x - E, a.y - E, a.z - E, a.x + E, a.y + E, a.z + E])) {
        a.inGround = false; a.vx *= Math.random() * 0.2; a.vy *= Math.random() * 0.2; a.vz *= Math.random() * 0.2; a.life = 0;
      } else if (++a.life >= 1200 && !(a.trident && a.trident.loyalty > 0 && a.pickup === 1)) a.dead = true;
      a.inGroundTime++;
      return;
    }
    a.inGroundTime = 0;
    const px = a.x, py = a.y, pz = a.z;
    if (fluid === 1) {
      // (AbstractArrow.getWaterInertia: a trident keeps its speed in water)
      const k = a.trident ? f(0.99) : f(0.6); a.vx *= k; a.vy *= k; a.vz *= k;
      for (let i = 0; i < 4; i++) g.effects.spawn('bubble', px - a.vx * 0.25, py - a.vy * 0.25, pz - a.vz * 0.25, a.vx, a.vy, a.vz);
    }
    if (a.crit) for (let i = 0; i < 4; i++) g.effects.spawn('crit', px + (a.vx * i) / 4, py + (a.vy * i) / 4, pz + (a.vz * i) / 4, -a.vx, -a.vy + 0.2, -a.vz);
    a.xRot = lerpRotation(a.xRot, f(Math.atan2(a.vy, Math.hypot(a.vx, a.vz)) * RAD)); a.yRot = lerpRotation(a.yRot, f(Math.atan2(a.vx, a.vz) * RAD));
    this.checkLeftOwner(a);
    // AbstractArrow.stepMoveAndHit: up to the first block in the way, or whatever living thing comes before it
    // (an arrow that pierces goes on through what it hit, towards the block, and may hit more on the way)
    const hit = this.clip(px, py, pz, px + a.vx, py + a.vy, pz + a.vz), tx = hit ? hit.x : px + a.vx, ty = hit ? hit.y : py + a.vy, tz = hit ? hit.z : pz + a.vz;
    for (let step = 0; step < 16 && !a.dead; step++) {
      const x0 = a.x, y0 = a.y, z0 = a.z, hits = this.findHitEntities(a, x0, y0, z0, tx, ty, tz);
      if (hits.length) { a.x = hits[0].x; a.y = hits[0].y; a.z = hits[0].z; } else { a.x = tx; a.y = ty; a.z = tz; }
      // Entity.applyEffectsFromBlocks: fire and lava on the way set it alight
      this.ignite(a, x0, y0, z0);
      if (!hits.length) {
        // (Projectile.hitTargetOrDeflectSelf: an arrow bounces back off the world border, ProjectileDeflection.REVERSE at a fifth)
        if (hit?.border) { const rot = 170 + Math.random() * 20; a.vx *= -0.1; a.vy *= -0.1; a.vz *= -0.1; a.yRot = f(a.yRot + rot); a.yRotO += rot; }
        else if (hit) { this.onHitBlock(a, hit.bx, hit.by, hit.bz, hit.state, hit.x, hit.y, hit.z, hit.face); this.landEvent(a, hit); }
        break;
      }
      let deflected = false;
      for (const h of hits) { deflected = this.onHitEntity(a, h.t); this.landEvent(a, null); if (a.dead || deflected) break; }
      if (!(a.pierce && !deflected)) break;
    }
    if (a.dead) return;
    if (fluid !== 1) { a.vx *= f(0.99); a.vy *= f(0.99); a.vz *= f(0.99); }
    if (!a.inGround) a.vy -= 0.05;
    // Entity.baseTick
    if (a.fireTicks > 0) a.fireTicks--;
    if (a.y < -64 - 64) a.dead = true;
    // SpectralArrow.tick: a white speck of an effect where it flies
    if (a.item === 'spectral_arrow' && !a.inGround) g.effects.spawn('effect', a.x, a.y, a.z, 0, 0, 0, [1, 1, 1]);
  }
  /** fire and lava in the cells an arrow crossed in this tick */
  private ignite(a: Arrow, px: number, py: number, pz: number) {
    const g = this.game, w = g.world;
    for (const t of [0.5, 1]) {
      const x = px + (a.x - px) * t, y = py + (a.y - py) * t, z = pz + (a.z - pz) * t;
      if (this.fluidAt(x, y, z) === 2) { a.fireTicks = Math.max(a.fireTicks, 300); continue; }
      const n = g.blocks.name(w.getState(Math.floor(x), Math.floor(y), Math.floor(z)));
      if (n === 'fire' || n === 'soul_fire') a.fireTicks = Math.max(a.fireTicks, 160);
    }
  }
  private ownerBox(o: Owner): number[] | null {
    if (o === 'player') return this.game.survival.dead ? null : this.game.player.box();
    return o && !o.removed ? o.box() : null;
  }
  /** Projectile.checkLeftOwner: the arrow's sweep for this tick, grown by a block, no longer touches whoever shot it */
  private checkLeftOwner(a: Arrow) {
    if (a.leftOwner) return;
    const ob = this.ownerBox(a.owner); if (!ob) { a.leftOwner = true; return; }
    const s = this.sweep(a);
    a.leftOwner = !(s[0] < ob[3] && s[3] > ob[0] && s[1] < ob[4] && s[4] > ob[1] && s[2] < ob[5] && s[5] > ob[2]);
  }
  /** the box of an arrow stretched along its motion and inflated by one */
  private sweep(a: Arrow): number[] {
    const q = this.arrowBox(a);
    return [Math.min(q[0], q[0] + a.vx) - 1, Math.min(q[1], q[1] + a.vy) - 1, Math.min(q[2], q[2] + a.vz) - 1, Math.max(q[3], q[3] + a.vx) + 1, Math.max(q[4], q[4] + a.vy) + 1, Math.max(q[5], q[5] + a.vz) + 1];
  }
  /** ProjectileUtil.getManyEntityHitResult: everything alive the flight path runs through (or near, after the first ticks), nearest first */
  private findHitEntities(a: Arrow, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): { t: Target; x: number; y: number; z: number }[] {
    // ThrownTrident.findHitEntities: nothing once it has struck, else the nearest only
    if (a.trident) { if (a.trident.dealt) return []; const r = this.findHitEntities_(a, x0, y0, z0, x1, y1, z1); return r.slice(0, 1); }
    return this.findHitEntities_(a, x0, y0, z0, x1, y1, z1);
  }
  private findHitEntities_(a: Arrow, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): { t: Target; x: number; y: number; z: number }[] {
    const g = this.game, sv = g.survival, out: { t: Target; x: number; y: number; z: number; d: number }[] = [], s = this.sweep(a);
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, margin = Math.max(0, Math.min(0.3, (a.tickCount - 2) / 20));
    const test = (t: Target, bb: number[]) => {
      if (!(s[0] < bb[3] && s[3] > bb[0] && s[1] < bb[4] && s[4] > bb[1] && s[2] < bb[5] && s[5] > bb[2])) return;
      let k = clipBox(x0, y0, z0, dx, dy, dz, bb), hx = 0, hy = 0, hz = 0;
      if (k >= 0) { hx = x0 + dx * k; hy = y0 + dy * k; hz = z0 + dz * k; }
      else if (margin > 0) {
        // a near miss counts when the gap to the box is open air
        k = clipBox(x0, y0, z0, dx, dy, dz, [bb[0] - margin, bb[1] - margin, bb[2] - margin, bb[3] + margin, bb[4] + margin, bb[5] + margin]); if (k < 0) return;
        hx = x0 + dx * k; hy = y0 + dy * k; hz = z0 + dz * k;
        let cx = (bb[0] + bb[3]) / 2, cy = (bb[1] + bb[4]) / 2, cz = (bb[2] + bb[5]) / 2;
        const wall = clipLine(g.world, g.blocks, g.info, hx, hy, hz, cx, cy, cz); if (wall) { cx = wall.x; cy = wall.y; cz = wall.z; }
        if (clipBox(hx, hy, hz, cx - hx, cy - hy, cz - hz, bb) < 0) return;
      } else return;
      out.push({ t, x: hx, y: hy, z: hz, d: (t.x - x0) ** 2 + (t.y - y0) ** 2 + (t.z - z0) ** 2 });
    };
    // Projectile.canHitEntity: not the one who shot it, until the arrow has left them; AbstractArrow.canHitEntity: nor what it pierced
    const done = a.pierced;
    for (const m of g.mobs.list) {
      if (!m.alive || !m.pickable() || (m === a.owner && !a.leftOwner) || done?.has(m)) continue;
      // the dragon is hit by its parts (EnderDragonPart.isPickable), never by its body
      if (m instanceof EnderDragon) { for (const part of m.parts) test(partTarget(part), partBox(part)); continue; }
      if (Math.abs(m.x - x0) < 8 && Math.abs(m.z - z0) < 8) test(m, m.box());
    }
    for (const c of g.endFight.list) if (!c.dead && !done?.has(c) && Math.abs(c.x - x0) < 8 && Math.abs(c.z - z0) < 8) test(crystalTarget(c), g.endFight.box(c));
    if (!sv.dead && !sv.spectator && !(a.owner === 'player' && !a.leftOwner) && !done?.has(g.mobs.world.player)) test(g.mobs.world.player, g.player.box());
    // minecarts can be shot
    if (g.carts) for (const c of g.carts.carts.list) if (!c.dead && !done?.has(c) && Math.abs(c.x - x0) < 8 && Math.abs(c.z - z0) < 8) test({ x: c.x, y: c.y, z: c.z, isPlayer: false, cart: c } as unknown as Target, g.carts.carts.box(c));
    // and boats, though not the shooter's own until the arrow has left it (Projectile.canHitEntity, isPassengerOfSameVehicle)
    const rides = a.owner === 'player' ? g.player.vehicle : (a.owner as Mob | null)?.vehicle;
    if (g.boats) for (const b of g.boats.boats.list) if (!b.dead && !done?.has(b) && !(rides === b && !a.leftOwner) && Math.abs(b.x - x0) < 8 && Math.abs(b.z - z0) < 8) test({ x: b.x, y: b.y, z: b.z, isPlayer: false, boat: b } as unknown as Target, g.boats.boats.box(b));
    out.sort((p, q) => p.d - q.d);
    return out;
  }
  /**
   * ThrownTrident.onHitEntity: eight damage and impaling against what lives in water, channeling's lightning in a
   * thunderstorm under the open sky, then it falls back off the target (ProjectileDeflection.REVERSE, slowed hard)
   */
  private onTridentHit(a: Arrow, t: Target): boolean {
    const g = this.game, sv = g.survival, tr = a.trident!;
    const crystal = (t as PartTarget).crystal;
    // (Entity.projectileReceivesSideEffectsOnHit: an enderman that was not hurt lets it fly on, Enderman)
    let sideEffects = true;
    if (crystal) { g.endFight.hurt(crystal, a.owner === 'player' ? 'player' : (a.owner as Mob | null)); tr.dealt = true; }
    else {
      const part = (t as PartTarget).dragonPart; if (part) { t = part.dragon; part.dragon.hitPart = part; }
      const cart = (t as unknown as { cart?: Cart }).cart, boat = (t as unknown as { boat?: Boat }).boat;
      const tType = t.isPlayer ? 'player' : (t as Mob).def?.type, ectx = { damage: 'trident', direct: false, entity: tType, attacker: a.owner === 'player' ? 'player' : undefined, directAttacker: 'trident', tool: tr.stack };
      const dmg = sv.ench.modify(tr.stack, 'damage', 8, ectx, sv.erand);
      tr.dealt = true;
      if (cart) g.carts.carts.hurt(cart, dmg, a.owner === 'player' && sv.creative, false, this.target(a.owner));
      else if (boat) g.boats.boats.hurt(boat, dmg, a.owner === 'player' && sv.creative, this.target(a.owner));
      else {
        const src: HurtSource = { by: this.target(a.owner), x: a.x, y: a.y, z: a.z, mx: a.vx, mz: a.vz, arrow: a };
        const mob = t.isPlayer ? null : (t as Mob), hurt = mob ? mob.hurt('trident', dmg, src) : sv.hurt('trident', dmg, src);
        if (!hurt && mob?.def.type === 'enderman') sideEffects = false;
        if (hurt) {
          // EnchantmentHelper.doPostAttackEffects with the trident: channeling calls down lightning on a target under the open
          // sky while it thunders
          if (sv.ench.level(tr.stack, 'channeling') > 0 && g.weather.isThundering() && g.weather.canSeeSky(Math.floor(t.x), Math.floor(t.y), Math.floor(t.z))) {
            g.weather.strike(t.x, t.y, t.z, false, a.owner === 'player');
            g.sounds.play('item.trident.thunder', 5, 1, [t.x, t.y, t.z]);
          }
          // AbstractArrow.doKnockback with the trident's own knockback enchantments
          if (mob) { const kb = sv.ench.modify(tr.stack, 'knockback', 0, ectx, sv.erand), h = Math.hypot(a.vx, a.vz); if (kb > 0 && h > 0) { const k = (kb * 0.6) / h; mob.vx += a.vx * k; mob.vy += 0.1; mob.vz += a.vz * k; } }
        }
      }
    }
    if (!sideEffects) return false;
    g.sounds.play('item.trident.hit', 1, 1, [a.x, a.y, a.z]);
    const rot = 170 + Math.random() * 20;
    a.vx *= -0.5 * 0.02; a.vy *= -0.5 * 0.2; a.vz *= -0.5 * 0.02; a.yRot += rot; a.yRotO += rot;
    return true;
  }
  /** AbstractArrow.onHitEntity: true when the arrow bounced off */
  private onHitEntity(a: Arrow, t: Target): boolean {
    if (this.deflects(t)) { this.deflectOff(a, t); return true; }
    if (a.trident) return this.onTridentHit(a, t);
    const g = this.game, sv = g.survival, pow = Math.hypot(a.vx, a.vy, a.vz);
    // EndCrystal.hurtServer: whatever the damage, it goes up (and the arrow with it)
    const crystal = (t as PartTarget).crystal;
    if (crystal) {
      if (g.endFight.hurt(crystal, a.owner === 'player' ? 'player' : (a.owner as Mob | null))) {
        g.sounds.play(a.hitSound ?? 'entity.arrow.hit', 1, 1.2 / (Math.random() * 0.2 + 0.9), [a.x, a.y, a.z]);
        if (!a.pierce) a.dead = true; else (a.pierced ??= new Set()).add(crystal);
        return false;
      }
      return false;
    }
    // EnderDragonPart.hurtServer: the blow goes to the dragon, through the part
    const part = (t as PartTarget).dragonPart; if (part) t = part.dragon;
    // EnchantmentHelper.modifyDamage with the bow it came from (power)
    const tType = t.isPlayer ? 'player' : (t as Mob).def?.type, ectx = { damage: 'arrow', direct: false, entity: tType, attacker: a.owner === 'player' ? 'player' : undefined, directAttacker: a.item === 'spectral_arrow' ? 'spectral_arrow' : 'arrow', tool: a.weapon ?? null };
    const base = a.weapon ? sv.ench.modify(a.weapon, 'damage', a.baseDamage, ectx, sv.erand) : a.baseDamage;
    let damage = Math.ceil(Math.min(Math.max(pow * base, 0), 2147483647));
    const cart = (t as unknown as { cart?: Cart }).cart, boat = (t as unknown as { boat?: Boat }).boat;
    // an arrow that pierces counts what it went through; past its level it is gone
    if (a.pierce) {
      a.pierced ??= new Set();
      if (a.pierced.size >= a.pierce + 1) { a.dead = true; return false; }
      a.pierced.add(cart ?? boat ?? t);
    }
    // a critical arrow adds up to half as much again, and two
    if (a.crit) damage = Math.min(Math.floor(Math.random() * (Math.trunc(damage / 2) + 2)) + damage, 2147483647);
    if (cart) {
      // VehicleEntity.hurtServer; MinecartTNT.hurtServer: a burning arrow sets it off at once, the harder the faster the arrow
      if (a.fireTicks > 0 && cart.type === 'tnt_minecart') g.carts.carts.explode(cart, pow * pow);
      else g.carts.carts.hurt(cart, damage, a.owner === 'player' && sv.creative, false, this.target(a.owner));
      g.sounds.play(a.hitSound ?? 'entity.arrow.hit', 1, 1.2 / (Math.random() * 0.2 + 0.9), [a.x, a.y, a.z]);
      if (!a.pierce) a.dead = true;
      return false;
    }
    if (boat) {
      // VehicleEntity.hurtServer (a burning arrow sets the boat alight for five seconds first)
      if (a.fireTicks > 0) boat.fire = Math.max(boat.fire, 100);
      g.boats.boats.hurt(boat, damage, a.owner === 'player' && sv.creative, this.target(a.owner));
      g.sounds.play(a.hitSound ?? 'entity.arrow.hit', 1, 1.2 / (Math.random() * 0.2 + 0.9), [a.x, a.y, a.z]);
      if (!a.pierce) a.dead = true;
      return false;
    }
    const src: HurtSource = { by: this.target(a.owner), x: a.x, y: a.y, z: a.z, mx: a.vx, mz: a.vz, arrow: a };
    const mob = t.isPlayer ? null : (t as Mob), fireBefore = mob ? mob.fireTicks : sv.fireTicks;
    if (part) part.dragon.hitPart = part;
    // a burning arrow sets what it hits alight for five seconds
    if (a.fireTicks > 0) { if (mob) mob.fireTicks = Math.max(mob.fireTicks, 100); else sv.fireTicks = Math.max(sv.fireTicks, sv.invulnerable ? 1 : 100); }
    if (mob ? mob.hurt('arrow', damage, src) : sv.hurt('arrow', damage, src)) {
      // LivingEntity.setArrowCount: one that does not pierce stays in the body (only a player's are drawn)
      if (!mob && !a.pierce) sv.arrowCount++;
      // Arrow.doPostHurtEffects: its effects go into the target (a tipped arrow's potion for an eighth of the time);
      // SpectralArrow.doPostHurtEffects: ten seconds of glowing
      if (a.effects) for (const e of a.effects) (mob ? mob.effects : sv.effects).add({ ...e });
      if (a.item === 'spectral_arrow') (mob ? mob.effects : sv.effects).add({ id: 'glowing', dur: 200, amp: 0 });
      if (a.potion) {
        const scale = g.itemData.get(a.item, 'potion_duration_scale') ?? 1;
        for (const [id, dur, amp] of potionEffects(a.potion)) (mob ? mob.effects : sv.effects).add({ id, dur: dur === -1 ? -1 : Math.max(Math.floor(dur * scale), 1), amp });
      }
      // AbstractArrow.doKnockback: punch pushes the mob along the arrow's flight
      if (mob && a.weapon) {
        const kb = sv.ench.modify(a.weapon, 'knockback', 0, ectx, sv.erand), h = Math.hypot(a.vx, a.vz);
        if (kb > 0 && h > 0) { const k = (kb * 0.6) / h; mob.vx += a.vx * k; mob.vy += 0.1; mob.vz += a.vz * k; }
      }
      // KILLED_BY_ARROW for the player who shot it: a piercing arrow's kills so far, or what it killed now
      if (mob && a.owner === 'player') {
        const adv = g.advancements;
        if (a.pierce) { if (!mob.alive) (a.killed ??= []).push(mob); adv.killedByArrow(a.killed?.map((m) => adv.mobEnt(m)) ?? [], a.weapon ?? null); }
        else if (!mob.alive) adv.killedByArrow([adv.mobEnt(mob)], a.weapon ?? null);
      }
      g.sounds.play(a.hitSound ?? 'entity.arrow.hit', 1, 1.2 / (Math.random() * 0.2 + 0.9), [a.x, a.y, a.z]);
      if (!a.pierce) a.dead = true;
      return false;
    }
    // it did no harm (a shield, a creative player, the moment after another blow): it bounces off (ProjectileDeflection.REVERSE)
    if (mob) mob.fireTicks = fireBefore; else sv.fireTicks = fireBefore;
    const rot = 170 + Math.random() * 20;
    a.vx *= -0.1; a.vy *= -0.1; a.vz *= -0.1; a.yRot += rot; a.yRotO += rot;
    if (a.vx * a.vx + a.vy * a.vy + a.vz * a.vz < 1.0e-7) { if (a.pickup === 1) sv.entities.spawn(a.x, a.y + 0.1, a.z, this.pickupStack(a)); a.dead = true; }
    return true;
  }
  /** AbstractArrow.getPickupItem: the arrow as it was shot (a tipped arrow with its potion; a trident as it was) */
  private pickupStack(a: Arrow): ItemStack { if (a.trident) return this.game.survival.items.copy(a.trident.stack); const s: ItemStack = { id: a.item, count: 1 }; if (a.potion) s.potion = a.potion; return s; }
  /** AbstractArrow.onHitBlock: the arrow sticks a little short of the block, quivering */
  private onHitBlock(a: Arrow, bx: number, by: number, bz: number, state: number, hx = a.x, hy = a.y, hz = a.z, face = 1) {
    const g = this.game;
    a.lastState = state;
    this.blockHit(a.owner, bx, by, bz, face, hy - by, a.fireTicks > 0, !!a.trident && Math.hypot(a.vx, a.vy, a.vz) > 0.6, a.trident ? 'trident' : a.item === 'spectral_arrow' ? 'spectral_arrow' : 'arrow');
    // TargetBlock.onProjectileHit: a signal that says how close to the middle the arrow landed (the target_hit statistic of
    // the player who shot it)
    if (g.blocks.name(state) === 'target') { const sig = g.sim.redstone.targetHit(bx, by, bz, hx, hy, hz, face, true); if (a.owner === 'player') { g.survival.stats.custom('target_hit'); g.advancements.targetHit(sig, { type: a.trident ? 'trident' : a.item === 'spectral_arrow' ? 'spectral_arrow' : 'arrow', x: a.x, y: a.y, z: a.z }); } }
    // TntBlock.onProjectileHit: a burning arrow lights it (a mob's arrow only where mobs may change the world)
    if (a.fireTicks > 0 && g.blocks.name(state) === 'tnt' && (a.owner === null || a.owner === 'player' || g.rules.mobGriefing) && this.prime(bx, by, bz, a.owner)) g.sim.setBlock(bx, by, bz, 0, 3);
    // ThrownTrident.hitBlockEnchantmentEffects: channeling brings lightning down on a lightning rod under the open sky in a
    // thunderstorm, where the trident struck it
    if (a.trident && g.survival.ench.level(a.trident.stack, 'channeling') > 0 && g.weather.isThundering() && g.info.isA(g.blocks.name(state), 'LightningRodBlock') && g.weather.canSeeSky(bx, by, bz)) {
      const e = 1.0e-5, cx = Math.min(Math.max(hx, bx + e), bx + 1 - e), cy = Math.min(Math.max(hy, by + e), by + 1 - e), cz = Math.min(Math.max(hz, bz + e), bz + 1 - e);
      g.weather.strike(cx, cy, cz, false, a.owner === 'player');
      g.sounds.play('item.trident.thunder', 5, 1, [cx, cy, cz]);
    }
    const back = f(0.05);
    a.x -= Math.sign(a.vx) * back; a.y -= Math.sign(a.vy) * back; a.z -= Math.sign(a.vz) * back;
    a.vx = a.vy = a.vz = 0;
    g.sounds.play(a.hitSound ?? 'entity.arrow.hit', 1, 1.2 / (Math.random() * 0.2 + 0.9), [a.x, a.y, a.z]);
    a.inGround = true; a.shake = 7; a.crit = false;
    // resetPiercedEntities: what it went through no longer counts
    a.pierced = undefined;
  }
  /** AbstractArrow.playerTouch: an arrow at rest goes back into the inventory of whoever walks over it */
  private pickUp() {
    const g = this.game, sv = g.survival, p = g.player;
    if (sv.dead || sv.spectator) return;
    const b = p.box(), q = [b[0] - 1, b[1] - 0.5, b[2] - 1, b[3] + 1, b[4] + 0.5, b[5] + 1];
    for (const a of this.arrows) {
      // (a trident is picked up only by whoever threw it, or by anyone when nobody did; one flying back is caught)
      if (a.dead || !(a.inGround || a.trident?.returning) || a.shake > 0 || (a.pickup === 0 && !a.trident?.returning)) continue;
      if (a.trident && a.owner !== null && a.owner !== 'player') continue;
      const ab = this.arrowBox(a);
      if (!(ab[0] < q[3] && ab[3] > q[0] && ab[1] < q[4] && ab[4] > q[1] && ab[2] < q[5] && ab[5] > q[2])) continue;
      if (a.pickup === 0 || a.pickup === 2 ? !(a.pickup === 2 && sv.creative) && !(a.trident?.returning && sv.inv.add(this.pickupStack(a))) : !sv.inv.add(this.pickupStack(a))) continue;
      g.sounds.play('entity.item.pickup', 0.2, (Math.random() - Math.random()) * 1.4 + 2.0, [a.x, a.y, a.z]);
      g.pickedUp({ kind: 'arrow', a }, p);
      a.dead = true;
    }
  }

  // ---------------- primed TNT
  /**
   * TntBlock.prime: the block at a position becomes a primed TNT entity that hops off in a random direction.
   * False when the game rule tnt_explodes forbids it. `fuse` in ticks (80, or the short fuse of a chain reaction).
   */
  prime(bx: number, by: number, bz: number, owner: Owner, fuse = 80, sound = true): boolean {
    const g = this.game; if (!g.rules.tntExplodes) return false;
    // (new PrimedTnt: a random push sideways, from the level's random)
    const rot = g.sim.random.nextDouble() * f(Math.PI * 2), x = bx + 0.5, z = bz + 0.5;
    this.tnt.push({ id: this.nextId++, x, y: by, z, ox: x, oy: by, oz: z, vx: -Math.sin(rot) * 0.02, vy: f(0.2), vz: -Math.cos(rot) * 0.02, fuse, owner, onGround: false, dead: false });
    // TntBlock.prime: the sound, and GameEvent.PRIME_FUSE by whoever lit it (not for TNT set off by a blast)
    if (sound) { g.sounds.play('entity.tnt.primed', 1, 1, [x, by, z]); g.vibes.post('prime_fuse', x, by + 0.5, z, this.target(owner)); }
    return true;
  }
  /** primed TNT as a piston sees it (Entity.move with MoverType.PISTON): this is what makes a TNT cannon aim */
  *pushed(): Iterable<Pushed> {
    const sim = this.game.sim, W = 0.49, box = (t: PrimedTnt) => [t.x - W, t.y, t.z - W, t.x + W, t.y + 0.98, t.z + W];
    for (const t of this.tnt) {
      if (t.dead) continue;
      yield {
        get x() { return t.x; }, get y() { return t.y; }, get z() { return t.z; }, get onGround() { return t.onGround; },
        box: () => box(t),
        pistonMove: (axis, amount, gameTime) => {
          amount = limitPistonMovement(t as PrimedTnt & { pistonDeltas?: number[]; pistonTime?: number }, axis, amount, gameTime); if (amount === 0) return;
          const mv = [0, 0, 0]; mv[axis] = amount;
          const m = sim.collideBox(box(t), mv[0], mv[1], mv[2]);
          t.x += m[0]; t.y += m[1]; t.z += m[2];
          t.onGround = m[1] !== mv[1] && mv[1] < 0;
        },
        setVel: (axis, v) => { if (axis === 0) t.vx = v; else if (axis === 1) t.vy = v; else t.vz = v; },
      };
    }
  }
  private tickTnt(t: PrimedTnt) {
    const g = this.game, W = 0.49;
    if (!g.world.isLoaded(Math.floor(t.x), Math.floor(t.z))) return;
    t.ox = t.x; t.oy = t.y; t.oz = t.z;
    t.vy -= 0.04;
    // Entity.move for a 0.98 cube
    const m = g.sim.collideBox([t.x - W, t.y, t.z - W, t.x + W, t.y + 0.98, t.z + W], t.vx, t.vy, t.vz);
    const hx = Math.abs(m[0] - t.vx) > 1.0e-9, hy = Math.abs(m[1] - t.vy) > 1.0e-9, hz = Math.abs(m[2] - t.vz) > 1.0e-9;
    t.x += m[0]; t.y += m[1]; t.z += m[2];
    t.onGround = hy && t.vy < 0;
    if (hx) t.vx = 0; if (hz) t.vz = 0; if (hy) t.vy = 0;
    t.vx *= f(0.98); t.vy *= f(0.98); t.vz *= f(0.98);
    if (t.onGround) { t.vx *= 0.7; t.vy *= -0.5; t.vz *= 0.7; }
    if (--t.fuse <= 0) {
      t.dead = true;
      // PrimedTnt.explode: power 4, from a sixteenth of the way up
      if (g.rules.tntExplodes) g.mobs.explode({ x: t.x, y: t.y + 0.98 * 0.0625, z: t.z, radius: 4, kind: 'tnt', owner: this.target(t.owner), tnt: t, usedPortal: t.usedPortal });
    } else {
      g.effects.spawn('smoke', t.x, t.y + 0.5, t.z, 0, 0, 0);
      if (t.y < -64 - 64) t.dead = true;
    }
  }

  // ---------------- tick
  // ---------------- eyes of ender
  /** EnderEyeItem.use: an eye leaves the player's middle toward the stronghold's corner (EyeOfEnder.signalTo) */
  throwEye(item: ItemStack, x: number, y: number, z: number, tx: number, ty: number, tz: number) {
    const e: Eye = { id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, tx, ty, tz, life: 0, survive: Math.floor(Math.random() * 5) > 0, item: { ...item, count: 1 }, dead: false, tickCount: 0 };
    // too far off: a point twelve blocks along the way and eight up
    const dx = tx - x, dz = tz - z, h = Math.sqrt(dx * dx + dz * dz);
    if (h > 12) { e.tx = x + (dx / h) * 12; e.ty = y + 8; e.tz = z + (dz / h) * 12; }
    // GameEvent.PROJECTILE_SHOOT where the eye sets off, from the player
    this.game.vibes.post('projectile_shoot', x, y, z, this.game.mobs.player);
    this.eyes.push(e);
  }
  /** EyeOfEnder.tick: it steers for its point, trailing portal particles (bubbles under water); after 80 ticks it breaks or drops */
  private tickEye(e: Eye) {
    const g = this.game;
    e.ox = e.x; e.oy = e.y; e.oz = e.z; e.tickCount++;
    const nx = e.x + e.vx, ny = e.y + e.vy, nz = e.z + e.vz;
    // updateDeltaMovement
    const hx = e.tx - nx, hz = e.tz - nz, hl = Math.sqrt(hx * hx + hz * hz);
    let speed = Math.sqrt(e.vx * e.vx + e.vz * e.vz); speed = speed + 0.0025 * (hl - speed);
    let my = e.vy;
    if (hl < 1) { speed *= 0.8; my *= 0.8; }
    const want = ny - e.vy < e.ty ? 1 : -1;
    // (a target right above it leaves the horizontal part at rest)
    const k = hl > 0 ? speed / hl : 0;
    const vx = hx * k, vz = hz * k, vy = my + (want - my) * 0.015;
    // the particles, a quarter of the movement back
    const px = nx - vx * 0.25, py = ny - vy * 0.25, pz = nz - vz * 0.25;
    if ((g.info.fluid[g.world.getState(Math.floor(e.x), Math.floor(e.y), Math.floor(e.z))] & 3) === 1) for (let i = 0; i < 4; i++) g.effects.spawn('bubble', px, py, pz, vx, vy, vz);
    else g.effects.spawn('portal', px + Math.random() * 0.6 - 0.3, py - 0.5, pz + Math.random() * 0.6 - 0.3, vx, vy, vz);
    e.vx = vx; e.vy = vy; e.vz = vz;
    e.x = nx; e.y = ny; e.z = nz;
    if (++e.life > 80) {
      g.sounds.play('entity.ender_eye.death', 1, 1, [e.x, e.y, e.z]);
      e.dead = true;
      if (e.survive) g.survival.entities.spawn(e.x, e.y, e.z, e.item);
      else {
        // level event 2003: the eye shatters, portal particles rush in from a ring of five blocks
        const bx = Math.floor(e.x) + 0.5, by = Math.floor(e.y), bz = Math.floor(e.z) + 0.5, gs = () => { let u = 0, v = 0; while (u === 0) u = Math.random(); while (v === 0) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
        for (let i = 0; i < 8; i++) g.effects.item(e.item.id, bx, by, bz, gs() * 0.15, Math.random() * 0.2, gs() * 0.15);
        for (let a = 0; a < Math.PI * 2; a += Math.PI / 20) {
          g.effects.spawn('portal', bx + Math.cos(a) * 5, by - 0.4, bz + Math.sin(a) * 5, Math.cos(a) * -5, 0, Math.sin(a) * -5);
          g.effects.spawn('portal', bx + Math.cos(a) * 5, by - 0.4, bz + Math.sin(a) * 5, Math.cos(a) * -7, 0, Math.sin(a) * -7);
        }
      }
    }
  }

  // ---------------- thrown potions
  /** Projectile.spawnProjectileUsingShoot: a splash potion from just below a mob's eyes */
  throwPotion(owner: Mob, potion: string, dx: number, dy: number, dz: number, pow: number, uncertainty: number) {
    const t: Thrown = { id: this.nextId++, x: owner.x, y: owner.eyeY - 0.10000000149011612, z: owner.z, ox: owner.x, oy: owner.eyeY - 0.10000000149011612, oz: owner.z, vx: 0, vy: 0, vz: 0, item: 'splash_potion', potion, owner, leftOwner: false, dead: false, tickCount: 0 };
    const l = Math.hypot(dx, dy, dz), n = l < 1.0e-5 ? 0 : 1 / l, u = 0.0172275 * uncertainty;
    t.vx = (dx * n + triangle(0, u)) * pow; t.vy = (dy * n + triangle(0, u)) * pow; t.vz = (dz * n + triangle(0, u)) * pow;
    this.thrown.push(t);
  }
  /**
   * Item.use of a throwable: Projectile.spawnProjectileFromRotation from just below the player's eyes, along the look tilted
   * by the item's angle, with the player's own movement added (not the vertical part on the ground)
   */
  throwFromPlayer(stack: ItemStack): Thrown {
    const p = this.game.player, [, tilt, pow] = THROWABLE[stack.id], y = p.y + p.eyeHeight - f(0.1);
    const t: Thrown = { id: this.nextId++, x: p.x, y, z: p.z, ox: p.x, oy: y, oz: p.z, vx: 0, vy: 0, vz: 0, item: stack.id, potion: stack.potion ?? '', owner: 'player', leftOwner: false, dead: false, tickCount: 0 };
    const xr = f(p.pitch * DEG), yr = f(p.yaw * DEG), xr2 = f((p.pitch + tilt) * DEG);
    this.aim(t, -Math.sin(yr) * Math.cos(xr), -Math.sin(xr2), Math.cos(yr) * Math.cos(xr), pow, 1);
    t.vx += p.x - p.ox; if (!p.onGround) t.vy += p.y - p.oy; t.vz += p.z - p.oz;
    this.thrown.push(t); return t;
  }
  /** ProjectileDispenseBehavior for throwables: from 0.7 out of the dispenser's middle, with no thrower */
  dispenseThrown(stack: ItemStack, x: number, y: number, z: number, dx: number, dy: number, dz: number, pow: number, uncertainty: number) {
    const t: Thrown = { id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, item: stack.id, potion: stack.potion ?? '', owner: null, leftOwner: true, dead: false, tickCount: 0 };
    this.aim(t, dx, dy, dz, pow, uncertainty); this.thrown.push(t);
  }
  /** a mob's throw of an item (a snow golem's snowball): Projectile.spawnProjectileUsingShoot from just below its eyes */
  throwFromMob(owner: Mob, item: string, x: number, y: number, z: number, dx: number, dy: number, dz: number, pow: number, uncertainty: number) {
    const t: Thrown = { id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, item, potion: '', owner, leftOwner: false, dead: false, tickCount: 0 };
    this.aim(t, dx, dy, dz, pow, uncertainty); this.thrown.push(t);
  }
  /** Projectile.shoot */
  private aim(t: Thrown, dx: number, dy: number, dz: number, pow: number, uncertainty: number) {
    const l = Math.hypot(dx, dy, dz), n = l < 1.0e-5 ? 0 : 1 / l, u = 0.0172275 * uncertainty;
    t.vx = (dx * n + triangle(0, u)) * pow; t.vy = (dy * n + triangle(0, u)) * pow; t.vz = (dz * n + triangle(0, u)) * pow;
  }
  /** what a thrown item does where it lands (onHitEntity and onHit of each kind) */
  private landThrown(t: Thrown, target: Target | null, margin: number, ox: number, oy: number, oz: number) {
    const g = this.game, sv = g.survival, R = Math.random, by = this.target(t.owner), src: HurtSource = { by: (by as Mob) ?? undefined, x: t.x, y: t.y, z: t.z };
    const gauss = () => { let u = 0; while (u === 0) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
    // the blow of a snowball, an egg or a pearl: nothing (three for a blaze from a snowball), but a knock and a flinch;
    // (26.4: ThrowableBallProjectile, the ball itself is the weapon: a snowball knocks a player back even for nothing)
    const hitWith = (dmg: number) => {
      if (!target) return;
      // an end crystal goes up whatever hits it; a dragon's part passes the blow on
      const pt = target as PartTarget;
      if (pt.crystal) { g.endFight.hurt(pt.crystal, t.owner === 'player' ? 'player' : (t.owner as Mob | null)); return; }
      if (pt.dragonPart) { pt.dragonPart.dragon.hitPart = pt.dragonPart; pt.dragonPart.dragon.hurt('thrown', dmg, src); return; }
      // (the thrown thing as the direct entity of the blow: what the advancements look at, an ice ball killing a frostbite)
      const wsrc: HurtSource = { ...src, direct: t.item.endsWith('egg') ? 'egg' : t.item, weapon: t.item === 'snowball' || t.item === 'ice_ball' ? t.item : undefined };
      if (target === g.mobs.world.player) sv.hurt('thrown', dmg, wsrc); else (target as Mob).hurt('thrown', target && (target as Mob).def?.type === 'blaze' && t.item === 'snowball' ? 3 : dmg, wsrc);
    };
    switch (t.item) {
      case 'splash_potion': this.splash(t, margin); return;
      case 'lingering_potion': this.linger(t); return;
      case 'snowball': hitWith(0); for (let i = 0; i < 8; i++) g.effects.item('snowball', t.x, t.y, t.z, 0, 0, 0); return;
      // IceBall (26.4): a point and a third for its speed, rounded up; crumbs of ice and the sound of it breaking
      case 'ice_ball': {
        hitWith(Math.ceil(Math.min(Math.max(Math.fround(Math.fround(Math.hypot(t.vx, t.vy, t.vz)) * Math.fround(1.3)), 0), 2.1474836e9)));
        for (let i = 0; i < 8; i++) g.effects.item('ice_ball', t.x, t.y, t.z, 0, 0, 0);
        g.sounds.play('entity.ice_ball.break', 0.5, 0.4 / (Math.fround(R()) * 0.4 + 0.8), [t.x, t.y, t.z], 'neutral');
        return;
      }
      case 'egg': case 'blue_egg': case 'brown_egg': {
        hitWith(0);
        // ThrownEgg.onHit: one time in eight a chick hatches, one time in 32 of those four of them
        if (Math.floor(R() * 8) === 0) {
          const n = Math.floor(R() * 32) === 0 ? 4 : 1;
          for (let i = 0; i < n; i++) { const c = g.mobs.spawn('chicken', t.x, t.y, t.z, true, Math.atan2(-t.vx, t.vz) * RAD); if (c) { c.age = -24000; c.data.variant = EGG_VARIANT[t.item]; } }
        }
        for (let i = 0; i < 8; i++) g.effects.item(t.item, t.x, t.y, t.z, 0, 0, 0);
        return;
      }
      case 'ender_pearl': {
        hitWith(0);
        for (let i = 0; i < 32; i++) g.effects.spawn('portal', t.x, t.y + R() * 2, t.z, gauss(), 0, gauss());
        // ThrownEnderpearl.onHit: the thrower, alive and awake, goes to where the pearl was at the start of this tick
        if (t.owner === 'player' && !sv.dead && !g.sleep.sleeping) {
          const p = g.player;
          if (R() < 0.05 && g.rules.spawnMonsters !== false) g.mobs.spawn('endermite', p.x, p.y, p.z, false, p.yaw);
          if (p.vehicle) g.mounts.dismount();
          p.setPos(ox, oy, oz); p.vx = p.vy = p.vz = 0; p.fallDistance = 0;
          sv.hurt('ender_pearl', 5, null);
          g.sounds.play('entity.player.teleport', 1, 1, [ox, oy, oz]);
        }
        return;
      }
      case 'experience_bottle': {
        // ThrownExperienceBottle.onHitAsPotion: the burst of a water bottle, and three to eleven points of experience
        this.burst(t, 0x385dc6, false);
        g.survival.orbs.award(t.x, t.y, t.z, 3 + Math.floor(R() * 5) + Math.floor(R() * 5));
        return;
      }
    }
  }
  /** level events 2002 and 2007: the glass, the coloured spray and the breaking sound where a bottle broke */
  private burst(t: Thrown, color: number, instant: boolean) {
    const g = this.game, R = Math.random;
    const gauss = () => { let u = 0; while (u === 0) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
    const bx = Math.floor(t.x), by0 = Math.floor(t.y), bz = Math.floor(t.z), x = bx + 0.5, y = by0, z = bz + 0.5;
    for (let i = 0; i < 8; i++) g.effects.item(t.item === 'experience_bottle' ? 'experience_bottle' : 'splash_potion', x, y, z, gauss() * 0.15, R() * 0.2, gauss() * 0.15);
    const r = ((color >> 16) & 255) / 255, gr = ((color >> 8) & 255) / 255, b = (color & 255) / 255;
    for (let i = 0; i < 100; i++) {
      const dist = R() * 4, ang = R() * Math.PI * 2, xs = Math.cos(ang) * dist, ys = 0.01 + R() * 0.5, zs = Math.sin(ang) * dist, k = 0.75 + R() * 0.25;
      g.effects.spawn(instant ? 'instant_effect' : 'effect', x + xs * 0.1, y + 0.3, z + zs * 0.1, xs, ys, zs, [r * k, gr * k, b * k], dist);
    }
    g.sounds.play('entity.splash_potion.break', 1, R() * 0.1 + 0.9, [bx + 0.5, by0 + 0.5, bz + 0.5]);
  }
  /** ThrownLingeringPotion.onHitAsPotion: a cloud of radius 3 that waits half a second and shrinks away over thirty seconds */
  /** AbstractThrownPotion.douseFire in front of the face that was hit, the block behind that, and around the front one */
  private douseAround(t: Thrown, bx: number, by: number, bz: number, face: number) {
    const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0];
    const fx = bx + DX[face], fy = by + DY[face], fz = bz + DZ[face];
    this.douseFire(t, fx, fy, fz); this.douseFire(t, bx, by, bz);
    for (const d of [2, 3, 4, 5]) this.douseFire(t, fx + DX[d], fy, fz + DZ[d]);
  }
  /** AbstractThrownPotion.douseFire: fire is put out, lit candles and campfires go out */
  private douseFire(t: Thrown, x: number, y: number, z: number) {
    const g = this.game, b = g.blocks, sim = g.sim, s = g.world.getState(x, y, z), name = b.name(s), at: [number, number, number] = [x + 0.5, y + 0.5, z + 0.5];
    if (name === 'fire' || name === 'soul_fire') {
      const was = sim.actor; sim.actor = { thing: 'projectile', owner: this.target(t.owner), gone: () => t.dead };
      try { sim.destroyBlock(x, y, z, false); } finally { sim.actor = was; }
    } else if (g.info.isA(name, 'AbstractCandleBlock') && b.get(s, 'lit') === 'true') {
      // AbstractCandleBlock.extinguish
      sim.setBlock(x, y, z, b.with(s, 'lit', 'false'), 11);
      g.sounds.play('block.candle.extinguish', 1, 1, at);
      g.vibes.atBlock('block_change', x, y, z);
    } else if (g.info.isA(name, 'CampfireBlock') && b.get(s, 'lit') === 'true') {
      // level event 1009 (the hiss), CampfireBlock.douse (smoke, GameEvent.BLOCK_CHANGE from the thrower), and out
      g.sounds.play('block.fire.extinguish', 0.5, 2.6 + (Math.random() - Math.random()) * 0.8, at);
      for (let i = 0; i < 20; i++) campfireSmoke(g.effects, x, y, z, b.get(s, 'signal_fire') === 'true', true);
      g.vibes.atBlock('block_change', x, y, z, this.target(t.owner));
      sim.setBlock(x, y, z, b.with(s, 'lit', 'false'), 3);
    }
  }
  private linger(t: Thrown) {
    const effects = potionEffects(t.potion), color = potionColor(effects);
    this.burst(t, color, effects.some((e) => e[0] === 'instant_health' || e[0] === 'instant_damage'));
    this.clouds.push({ id: this.nextId++, x: t.x, y: t.y, z: t.z, radius: 3, potion: t.potion, color, tickCount: 0, dead: false, owner: t.owner, victims: new Map() });
  }
  /**
   * AreaEffectCloud.tick: every quarter second whoever stands inside it (not touched within the last second) gets a quarter
   * of the potion's effects, and the cloud shrinks half a block for each; the specks of its colour rise from it
   */
  private tickCloud(c: Cloud) {
    const g = this.game, sv = g.survival, R = Math.random, WAIT = c.wait ?? 10, DURATION = c.duration ?? 600, PER_TICK = c.perTick ?? -3 / 600, ON_USE = c.onUse ?? -0.5, SCALE = c.scale ?? 0.25;
    c.tickCount++;
    const waiting = c.tickCount < WAIT;
    // the particles (the client's half): while it waits, on every other tick, two specks at its middle
    if (!waiting || R() < 0.5) {
      const rad = waiting ? 0.2 : c.radius, n = waiting ? 2 : Math.ceil(Math.PI * c.radius * c.radius), col = [((c.color >> 16) & 255) / 255, ((c.color >> 8) & 255) / 255, (c.color & 255) / 255];
      for (let i = 0; i < n; i++) {
        const a = R() * Math.PI * 2, d = Math.sqrt(R()) * rad, x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
        // (AreaEffectCloud.clientTick: addAlwaysVisibleParticle)
        if (c.particle) { if (waiting) g.effects.spawn(c.particle, x, c.y, z, 0, 0, 0, undefined, 1, ALWAYS_SHOW); else g.effects.spawn(c.particle, x, c.y, z, (0.5 - R()) * 0.15, 0.01, (0.5 - R()) * 0.15, undefined, 1, ALWAYS_SHOW); }
        else if (waiting) g.effects.spawn('entity_effect', x, c.y, z, 0, 0, 0, R() < 0.5 ? [1, 1, 1] : col, 1, ALWAYS_SHOW);
        else g.effects.spawn('entity_effect', x, c.y, z, 0, 0, 0, col, 1, ALWAYS_SHOW);
      }
    }
    if (c.tickCount - WAIT >= DURATION) { c.dead = true; return; }
    if (waiting) return;
    if (PER_TICK !== 0) { c.radius += PER_TICK; if (c.radius < 0.5) { c.dead = true; return; } }
    if (c.tickCount % 5 !== 0) return;
    for (const [k, until] of c.victims) if (c.tickCount >= until) c.victims.delete(k);
    const effects = c.effects ?? potionEffects(c.potion); if (!effects.length) { c.victims.clear(); return; }
    const by = this.target(c.owner), src = { by, x: c.x, y: c.y, z: c.z };
    const inside = (bb: number[]) => bb[3] > c.x - c.radius && bb[0] < c.x + c.radius && bb[4] > c.y && bb[1] < c.y + 0.5 && bb[5] > c.z - c.radius && bb[2] < c.z + c.radius;
    const touch = (key: unknown, x: number, z: number, bb: number[], holder: EffectHolder) => {
      if (c.dead || c.victims.has(key) || !inside(bb) || (x - c.x) ** 2 + (z - c.z) ** 2 > c.radius * c.radius) return;
      c.victims.set(key, c.tickCount + 20);
      for (const [id, dur, amp] of effects) {
        if (id === 'instant_health' || id === 'instant_damage' || id === 'saturation') { holder.instant(id, amp, 0.5, src); continue; }
        holder.add({ id, dur: dur === -1 ? -1 : Math.max(1, Math.trunc(dur * SCALE)), amp });
      }
      if (ON_USE !== 0) { c.radius += ON_USE; if (c.radius < 0.5) c.dead = true; }
    };
    if (!sv.dead && !sv.spectator) touch('player', g.player.x, g.player.z, g.player.box(), sv.effects);
    for (const m of g.mobs.list) if (m.alive) touch(m, m.x, m.z, m.box(), m.effects);
  }
  // ---------------- fireballs
  /** new LargeFireball or SmallFireball: at a point, moving along a direction at the acceleration power (0.1) */
  shootFireball(owner: Owner, x: number, y: number, z: number, dx: number, dy: number, dz: number, small: boolean, power = 1): Fireball {
    const l = Math.hypot(dx, dy, dz), n = l < 1.0e-5 ? 0 : 1 / l;
    const b: Fireball = { id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: dx * n * 0.1, vy: dy * n * 0.1, vz: dz * n * 0.1, small, power, accel: 0.1, owner, leftOwner: false, dead: false, tickCount: 0 };
    this.fireballs.push(b); return b;
  }
  /**
   * WindChargeItem.use: a wind charge from the player's eyes along the view at 1.5, with the player's own motion on top
   * (Projectile.shootFromRotation); it neither speeds up nor slows down (AbstractWindCharge: no acceleration, inertia 1)
   */
  throwWindCharge(): Fireball {
    const p = this.game.player, x = p.x, y = p.y + p.eyeHeight, z = p.z;
    const b: Fireball = { id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, small: false, power: 1.2, accel: 0, owner: 'player', leftOwner: false, dead: false, tickCount: 0, wind: true };
    const xr = f(p.pitch * DEG), yr = f(p.yaw * DEG), u = 0.0172275;
    let dx = -Math.sin(yr) * Math.cos(xr), dy = -Math.sin(xr), dz = Math.cos(yr) * Math.cos(xr); const l = Math.hypot(dx, dy, dz);
    dx = dx / l + triangle(0, u); dy = dy / l + triangle(0, u); dz = dz / l + triangle(0, u);
    b.vx = dx * 1.5 + (p.x - p.ox); b.vy = dy * 1.5 + (p.onGround ? 0 : p.y - p.oy); b.vz = dz * 1.5 + (p.z - p.oz);
    this.fireballs.push(b); return b;
  }
  /** WindChargeItem.asProjectile from a dispenser: a block out of its middle, about a block a tick along the facing, a little off */
  dispenseWindCharge(x: number, y: number, z: number, dx: number, dy: number, dz: number, pow = 1, uncertainty = 6.6666665): Fireball {
    // WindChargeItem.asProjectile: pointed a little off the facing (the level's random), then shot (Projectile.shoot: the
    // charge's own random) along the facing
    const r = this.game.sim.random, w = f(0.11485), tri = (mode: number) => mode + w * (r.nextDouble() - r.nextDouble());
    const b: Fireball = { id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: tri(dx), vy: tri(dy), vz: tri(dz), small: false, power: 1.2, accel: 0, owner: null, leftOwner: true, dead: false, tickCount: 0, wind: true };
    this.shootHurting(b, dx, dy, dz, pow, uncertainty);
    this.fireballs.push(b); return b;
  }
  /** FireChargeItem.asProjectile: a small fireball pointed a little off the facing (the level's random), then shot along it */
  dispenseFireCharge(x: number, y: number, z: number, dx: number, dy: number, dz: number, pow = 1, uncertainty = 6.6666665): Fireball {
    const r = this.game.sim.random, w = f(0.11485), tri = (mode: number) => mode + w * (r.nextDouble() - r.nextDouble());
    const b = this.shootFireball(null, x, y, z, tri(dx), tri(dy), tri(dz), true); b.leftOwner = true;
    this.shootHurting(b, dx, dy, dz, pow, uncertainty);
    return b;
  }
  /** Projectile.shoot for a fireball or a wind charge: along the direction, off by the uncertainty, at the power */
  private shootHurting(b: Fireball, dx: number, dy: number, dz: number, pow: number, uncertainty: number) {
    const l = Math.hypot(dx, dy, dz), n = l < f(1.0e-5) ? 0 : 1 / l, u = 0.0172275 * uncertainty, p = f(pow);
    b.vx = (dx * n + triangle(0, u)) * p; b.vy = (dy * n + triangle(0, u)) * p; b.vz = (dz * n + triangle(0, u)) * p;
  }
  /**
   * new BreezeWindCharge(breeze) shot by Projectile.spawnProjectileUsingShoot: from its firing height along a direction at the
   * power, off by the uncertainty (Projectile.getMovementToShoot); then straight on at that speed like any wind charge
   */
  shootBreezeCharge(owner: Mob, x: number, y: number, z: number, dx: number, dy: number, dz: number, pow: number, uncertainty: number): Fireball {
    const b: Fireball = { id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, small: false, power: 3, accel: 0, owner, leftOwner: false, dead: false, tickCount: 0, wind: true, breeze: true };
    const l = Math.hypot(dx, dy, dz), n = l < f(1.0e-5) ? 0 : 1 / l, u = 0.0172275 * uncertainty, p = f(pow);
    b.vx = (dx * n + triangle(0, u)) * p; b.vy = (dy * n + triangle(0, u)) * p; b.vz = (dz * n + triangle(0, u)) * p;
    this.fireballs.push(b); return b;
  }
  /**
   * WindCharge.explode: a gust of 1.2 that harms nothing, pushes everything near (1.22 times) and works doors, buttons and
   * the like (ExplosionInteraction.TRIGGER); BreezeWindCharge.explode: a gust of 3 with an ordinary push and its own sound
   */
  private windBurst(b: Fireball, x: number, y: number, z: number) {
    if (b.breeze) this.game.mobs.explode({ x, y, z, radius: 3, kind: 'trigger', owner: null, wind: { knockback: 1, small: 'gust_emitter_small', large: 'gust_emitter_large', sound: 'entity.breeze.wind_burst' } });
    else this.game.mobs.explode({ x, y, z, radius: 1.2, kind: 'trigger', owner: null, wind: { knockback: 1.22, small: 'gust_emitter_small', large: 'gust_emitter_large', sound: 'entity.wind_charge.wind_burst', windCharge: true } });
    b.dead = true;
  }
  /** Entity.deflection: a breeze (the deflects_projectiles tag) turns back what flies at it, but for wind charges */
  private deflects(t: Target | null): t is Mob { return !!t && !t.isPlayer && !!(t as Mob).def?.tags?.has('deflects_projectiles'); }
  /**
   * Projectile.hitTargetOrDeflectSelf with Breeze.PROJECTILE_DEFLECTION: its sound, then ProjectileDeflection.REVERSE (back
   * at half the speed, turned half way round), once for each thing that turns it; it hits nothing
   */
  private deflectOff(p: { vx: number; vy: number; vz: number; yRot?: number; yRotO?: number; deflectedBy?: Target | null }, t: Mob): boolean {
    if (p.deflectedBy === t) return false;
    this.game.sounds.play('entity.breeze.deflect', 1, 1, [t.x, t.y, t.z]);
    const rot = 170 + f(Math.random()) * 20;
    p.vx *= -0.5; p.vy *= -0.5; p.vz *= -0.5;
    if (p.yRot !== undefined) { p.yRot = f(p.yRot + rot); p.yRotO = (p.yRotO ?? 0) + rot; }
    p.deflectedBy = t; return true;
  }
  /** new WitherSkull(level, wither, direction): from one of its heads, at the acceleration power along the direction */
  shootWitherSkull(owner: Mob, x: number, y: number, z: number, dx: number, dy: number, dz: number, dangerous: boolean): Fireball {
    const b = this.shootFireball(owner, x, y, z, dx, dy, dz, false); b.skull = { dangerous, yRot: 0, xRot: 0, yRotO: 0, xRotO: 0 }; return b;
  }
  /**
   * WitherSkull.onHitEntity and onHit: eight damage from the wither (which heals five if it killed), or five of magic with no
   * owner, and ten seconds of wither II on Normal (forty on Hard); then a blast of 1 where it is (a blue one breaks even the toughest blocks
   * but what a wither cannot break)
   */
  private skullHit(b: Fireball, target: Target | null) {
    const g = this.game, sv = g.survival, owner = b.owner && b.owner !== 'player' ? (b.owner as Mob & { heal?(n: number): void }) : null;
    if (target) {
      const isPlayer = target === g.mobs.world.player, src: HurtSource = { by: owner ?? undefined, x: b.x, y: b.y, z: b.z };
      let hurt: boolean;
      if (owner) {
        hurt = isPlayer ? sv.hurt('wither_skull', 8, src) : (target as Mob).hurt('wither_skull', 8, src);
        if (hurt && !(isPlayer ? !sv.dead : (target as Mob).alive)) owner.heal?.(5);
      } else hurt = isPlayer ? sv.hurt('magic', 5, null) : (target as Mob).hurt('magic', 5, null);
      const secs = [0, 0, 10, 40][g.difficulty];
      if (hurt && secs > 0 && (isPlayer ? !sv.dead : (target as Mob).alive)) (isPlayer ? sv.effects : (target as Mob).effects).add({ id: 'wither', dur: secs * 20, amp: 1 });
    }
    g.mobs.explode({ x: b.x, y: b.y, z: b.z, radius: 1, kind: 'mob', source: null, owner: owner ?? null, maxResistance: b.skull!.dangerous ? 0.8 : undefined, witherSkull: true });
    b.dead = true;
  }
  /** new DragonFireball(level, dragon, direction): at a point, moving along a direction at the acceleration power */
  shootDragonFireball(owner: Mob, x: number, y: number, z: number, dx: number, dy: number, dz: number): Fireball {
    const b = this.shootFireball(owner, x, y, z, dx, dy, dz, false); b.dragon = true; return b;
  }
  /**
   * Creeper.spawnLingeringCloud: the effects of a creeper that blew up, in a cloud of 2.5 that waits half a second and
   * shrinks to nothing over fifteen seconds (half a block for each one it touches), giving a quarter of each effect's time
   */
  creeperCloud(owner: Owner, x: number, y: number, z: number, effects: [string, number, number][]): Cloud {
    const c: Cloud = { id: this.nextId++, x, y, z, radius: 2.5, potion: '', color: potionColor(effects), tickCount: 0, dead: false, owner, victims: new Map(), wait: 10, duration: 300, perTick: -2.5 / 300, onUse: -0.5, scale: 0.25, effects };
    this.clouds.push(c); return c;
  }
  /** an AreaEffectCloud of the dragon's breath (DragonSittingFlamingPhase, DragonFireball.onHit): instant damage, waiting a second first */
  dragonCloud(owner: Owner, x: number, y: number, z: number, radius: number, duration: number, perTick: number, amp: number): Cloud {
    const c: Cloud = { id: this.nextId++, x, y, z, radius, potion: '', color: 0, tickCount: 0, dead: false, owner, victims: new Map(), wait: 20, duration, perTick, onUse: 0, scale: 0.25, effects: [['instant_damage', 1, amp]], particle: 'dragon_breath' };
    this.clouds.push(c); return c;
  }
  /**
   * DragonFireball.onHit (not on its own dragon): a cloud of breath of radius 3 that spreads to 7 over thirty seconds, on
   * whoever is within four blocks if anybody is, with level event 2006 (a burst of breath and the sound)
   */
  private dragonBurst(b: Fireball) {
    const g = this.game, R = Math.random, q = [b.x - 0.5 - 4, b.y - 2, b.z - 0.5 - 4, b.x + 0.5 + 4, b.y + 1 + 2, b.z + 0.5 + 4];
    const near = (bb: number[]) => q[0] < bb[3] && q[3] > bb[0] && q[1] < bb[4] && q[4] > bb[1] && q[2] < bb[5] && q[5] > bb[2];
    let cx = b.x, cy = b.y, cz = b.z;
    const cands: { x: number; y: number; z: number }[] = [];
    if (!g.survival.dead && !g.survival.spectator && near(g.player.box())) cands.push(g.player);
    for (const m of g.mobs.list) if (m.alive && near(m.box())) cands.push(m);
    for (const e of cands) if ((e.x - b.x) ** 2 + (e.y - b.y) ** 2 + (e.z - b.z) ** 2 < 16) { cx = e.x; cy = e.y; cz = e.z; break; }
    const bx = Math.floor(b.x), by = Math.floor(b.y), bz = Math.floor(b.z);
    for (let i = 0; i < 200; i++) {
      const dist = Math.fround(R() * 4), ang = R() * Math.PI * 2, vx = Math.cos(ang) * dist, vy = 0.01 + R() * 0.5, vz = Math.sin(ang) * dist;
      g.effects.spawn('dragon_breath', bx + vx * 0.1, by + 0.3, bz + vz * 0.1, vx, vy, vz, undefined, dist);
    }
    g.sounds.play('entity.dragon_fireball.explode', 1, R() * 0.1 + 0.9, [bx + 0.5, by + 0.5, bz + 0.5]);
    this.dragonCloud(b.owner, cx, cy, cz, 3, 600, (7 - 3) / 600, 1);
    b.dead = true;
  }
  /** Projectile.deflect with ProjectileDeflection.AIM_DEFLECT by the player's blow: off where the player looks, the player's now */
  deflect(b: Fireball) {
    const p = this.game.player, e = p.look();
    b.vx = e[0]; b.vy = e[1]; b.vz = e[2]; b.owner = 'player';
    // AbstractHurtingProjectile.onDeflection: a blow sets the acceleration back to its start
    b.accel = 0.1;
  }
  /** the large fireball the crosshair is on (a pick radius of one block), with its distance along the look */
  pickFireball(x: number, y: number, z: number, dx: number, dy: number, dz: number, reach: number): { ball: Fireball; dist: number } | null {
    let best: { ball: Fireball; dist: number } | null = null;
    for (const b of this.fireballs) {
      if (b.dead || b.small || b.dragon || b.wind) continue;
      const k = clipBox(x, y, z, dx * reach, dy * reach, dz * reach, [b.x - 1.5, b.y - 1, b.z - 1.5, b.x + 1.5, b.y + 2, b.z + 1.5]);
      if (k >= 0 && (!best || k * reach < best.dist)) best = { ball: b, dist: k * reach };
    }
    return best;
  }
  /** AbstractHurtingProjectile.tick */
  private tickFireball(b: Fireball) {
    const g = this.game, w = g.world, info = g.info, sm = b.small || !!b.skull || !!b.wind, half = sm ? 0.15625 : 0.5, h = sm ? 0.3125 : 1;
    this.shot(b);
    b.ox = b.x; b.oy = b.y; b.oz = b.z;
    // a fireball whose mob is gone, or that flies into unloaded land, is gone too
    if ((b.owner && b.owner !== 'player' && b.owner.removed) || !w.isLoaded(Math.floor(b.x), Math.floor(b.z))) { b.dead = true; return; }
    // AbstractHurtingProjectile.killIfTooHigh (26.4, for all of them): thirty blocks over the top of the world it ends
    // (killFromHeight): a wind charge bursts, a large fireball and a wither skull go off where they are, the rest are gone
    if (Math.floor(b.y) > w.buildTop - 1 + 30) {
      if (b.wind) { this.windBurst(b, b.x, b.y, b.z); return; }
      const by = this.target(b.owner);
      if (b.skull) g.mobs.explode({ x: b.x, y: b.y, z: b.z, radius: 1, kind: 'mob', source: null, owner: by ?? null, maxResistance: b.skull.dangerous ? 0.8 : undefined, witherSkull: true });
      else if (!b.small && !b.dragon) g.mobs.explode({ x: b.x, y: b.y, z: b.z, radius: b.power, kind: 'mob', source: null, owner: by, fire: g.rules.mobGriefing !== false });
      b.dead = true; return;
    }
    // applyInertia: faster along its way by the acceleration power, then slowed by the air (or more by water, with bubbles;
    // a wind charge keeps its speed in both)
    // (WitherSkull.getInertia: a blue skull slows down quickly)
    const water = (info.fluid[w.getState(Math.floor(b.x), Math.floor(b.y + h / 2), Math.floor(b.z))] & 3) === 1, k = b.wind ? 1 : water ? f(0.8) : b.skull?.dangerous ? f(0.73) : f(0.95);
    if (water) for (let i = 0; i < 4; i++) g.effects.spawn('bubble', b.x - b.vx * 0.25, b.y - b.vy * 0.25, b.z - b.vz * 0.25, b.vx, b.vy, b.vz);
    const l = Math.hypot(b.vx, b.vy, b.vz), n = l < 1.0e-5 ? 0 : 1 / l;
    b.vx = (b.vx + b.vx * n * b.accel) * k; b.vy = (b.vy + b.vy * n * b.accel) * k; b.vz = (b.vz + b.vz * n * b.accel) * k;
    // ProjectileUtil.getHitResultOnMoveVector: the blocks in the way, then whatever living thing is nearer
    const px = b.x, py = b.y, pz = b.z, margin = Math.max(0, Math.min(0.3, (b.tickCount - 2) / 20));
    const hit = this.clip(px, py, pz, px + b.vx, py + b.vy, pz + b.vz);
    let ex = hit ? hit.x : px + b.vx, ey = hit ? hit.y : py + b.vy, ez = hit ? hit.z : pz + b.vz;
    const area = [Math.min(px - half, px - half + b.vx) - 1, Math.min(py, py + b.vy) - 1, Math.min(pz - half, pz - half + b.vz) - 1, Math.max(px + half, px + half + b.vx) + 1, Math.max(py + h, py + h + b.vy) + 1, Math.max(pz + half, pz + half + b.vz) + 1];
    let best: Target | null = null, bestK = Infinity;
    const test = (tg: Target, bb: number[]) => {
      if (!(area[0] < bb[3] && area[3] > bb[0] && area[1] < bb[4] && area[4] > bb[1] && area[2] < bb[5] && area[5] > bb[2])) return;
      const kk = clipBox(px, py, pz, ex - px, ey - py, ez - pz, [bb[0] - margin, bb[1] - margin, bb[2] - margin, bb[3] + margin, bb[4] + margin, bb[5] + margin]);
      if (kk >= 0 && kk < bestK) { bestK = kk; best = tg; }
    };
    if (!g.survival.dead && !g.survival.spectator && (b.leftOwner || b.owner !== 'player')) test(g.mobs.world.player, g.player.box());
    // (AbstractHurtingProjectile.canHitEntity: nothing without physics, so not the dragon)
    for (const m of g.mobs.list) if (m.alive && !m.noPhysics && (b.leftOwner || m !== b.owner)) test(m, m.box());
    if (best) { ex = px + (ex - px) * bestK; ey = py + (ey - py) * bestK; ez = pz + (ez - pz) * bestK; }
    b.x = ex; b.y = ey; b.z = ez;
    // Projectile.checkLeftOwner, after the hit was looked for
    if (!b.leftOwner) {
      const ob = this.ownerBox(b.owner), q = [b.x - half, b.y, b.z - half, b.x + half, b.y + h, b.z + half];
      const s = [Math.min(q[0], q[0] + b.vx) - 1, Math.min(q[1], q[1] + b.vy) - 1, Math.min(q[2], q[2] + b.vz) - 1, Math.max(q[3], q[3] + b.vx) + 1, Math.max(q[4], q[4] + b.vy) + 1, Math.max(q[5], q[5] + b.vz) + 1];
      if (!ob || !(s[0] < ob[3] && s[3] > ob[0] && s[1] < ob[4] && s[4] > ob[1] && s[2] < ob[5] && s[5] > ob[2])) b.leftOwner = true;
    }
    b.tickCount++;
    // ProjectileUtil.rotateTowardsMovement: a skull turns a fifth of the way to where it flies
    if (b.skull) {
      const sk = b.skull; sk.yRotO = sk.yRot; sk.xRotO = sk.xRot;
      if (b.vx || b.vy || b.vz) {
        let yr = f(Math.atan2(b.vz, b.vx) * (180 / Math.PI) + 90), xr = f(Math.atan2(Math.hypot(b.vx, b.vz), b.vy) * (180 / Math.PI) - 90);
        while (xr - sk.xRotO < -180) sk.xRotO -= 360; while (xr - sk.xRotO >= 180) sk.xRotO += 360;
        while (yr - sk.yRotO < -180) sk.yRotO -= 360; while (yr - sk.yRotO >= 180) sk.yRotO += 360;
        sk.xRot = sk.xRotO + 0.2 * (xr - sk.xRotO); sk.yRot = sk.yRotO + 0.2 * (yr - sk.yRotO); void yr; void xr;
      }
    }
    // (AbstractHurtingProjectile.onDeflection: what a breeze turns back loses half its acceleration)
    if (!b.wind && this.deflects(best)) {
      const sk = b.skull, rp = { vx: b.vx, vy: b.vy, vz: b.vz, yRot: sk?.yRot, yRotO: sk?.yRotO, deflectedBy: b.deflectedBy };
      if (this.deflectOff(rp, best)) {
        b.accel *= 0.5; b.vx = rp.vx; b.vy = rp.vy; b.vz = rp.vz; b.deflectedBy = rp.deflectedBy;
        if (sk) { sk.yRot = rp.yRot!; sk.yRotO = rp.yRotO!; }
      }
    } else if (best || hit) { if (!best && hit) this.blockHit(b.owner, hit.bx, hit.by, hit.bz, hit.face, hit.y - hit.by, false, false, b.dragon ? 'dragon_fireball' : b.wind ? (b.breeze ? 'breeze_wind_charge' : 'wind_charge') : b.skull ? 'wither_skull' : b.small ? 'small_fireball' : 'fireball'); if (b.dragon) this.dragonBurst(b); else if (b.wind) this.windHit(b, best, best ? null : hit); else if (b.skull) this.skullHit(b, best); else this.fireballHit(b, best, best ? null : hit); this.landEvent(b, best ? null : hit); }
    // createParticleTrail (DragonFireball.getTrailParticle: dragon's breath; a wind charge leaves none)
    if (!b.dead && !b.wind) { if (b.dragon) g.effects.spawn('dragon_breath', b.x, b.y + 0.5, b.z, 0, 0, 0, undefined, 1); else g.effects.spawn('smoke', b.x, b.y + 0.5, b.z); }
    if (b.y < w.minY - 128) b.dead = true;
  }
  /**
   * AbstractWindCharge.onHitEntity (a point of damage, then the gust where it is) and onHitBlock (the gust a quarter of a
   * block out from the face it hit)
   */
  private windHit(b: Fireball, target: Target | null, block: LineHit | null) {
    const g = this.game, sv = g.survival, by = this.target(b.owner), src: HurtSource = { by: by ?? undefined, x: b.x, y: b.y, z: b.z };
    if (target) {
      if (b.owner === 'player' && target !== g.mobs.world.player) { sv.lastHurtMob = target as Mob; sv.lastHurtMobStamp = g.gameTime; }
      if (target === g.mobs.world.player) sv.hurt('wind_charge', 1, src); else (target as Mob).hurt('wind_charge', 1, src);
      this.windBurst(b, b.x, b.y, b.z);
    } else if (block) this.windBurst(b, block.x + DX[block.face] * 0.25, block.y + DY[block.face] * 0.25, block.z + DZ[block.face] * 0.25);
  }
  /** LargeFireball.onHit (six points to whatever it hit, then the blast) and SmallFireball.onHit (five and fire, or fire on the block) */
  private fireballHit(b: Fireball, target: Target | null, block: LineHit | null) {
    const g = this.game, sv = g.survival, by = this.target(b.owner), src: HurtSource = { by: by ?? undefined, x: b.x, y: b.y, z: b.z, fireball: !b.small };
    const hurt = (dmg: number): boolean => (target === g.mobs.world.player ? sv.hurt('fireball', dmg, src) : (target as Mob).hurt('fireball', dmg, src));
    if (target) {
      if (!b.small) hurt(6);
      else {
        // SmallFireball.onHitEntity: five seconds of fire, which it keeps only if the blow landed
        const isPlayer = target === g.mobs.world.player, before = isPlayer ? sv.fireTicks : (target as Mob).fireTicks;
        if (isPlayer) g.mobs.world.ignitePlayer(5); else if (!(target as Mob).fireImmune()) (target as Mob).fireTicks = Math.max((target as Mob).fireTicks, 100);
        if (!hurt(5)) { if (isPlayer) sv.fireTicks = before; else (target as Mob).fireTicks = before; }
      }
    } else if (block && b.small) {
      // SmallFireball.onHitBlock: fire in front of the face it hit (not from a mob where mob griefing is off)
      if (!(b.owner && b.owner !== 'player') || g.rules.mobGriefing !== false) {
        const fx = block.bx + DX[block.face], fy = block.by + DY[block.face], fz = block.bz + DZ[block.face];
        if (g.info.flags[g.world.getState(fx, fy, fz)] & F.AIR) g.sim.setBlock(fx, fy, fz, g.sim.fire.stateAt(fx, fy, fz), 3);
      }
    }
    if (!b.small) g.mobs.explode({ x: b.x, y: b.y, z: b.z, radius: b.power, kind: 'mob', source: null, owner: by, fire: g.rules.mobGriefing !== false });
    b.dead = true;
  }
  // ---------------- shulker bullets (ShulkerBullet)
  /** new ShulkerBullet(level, shulker, target, axis): from the middle of the shulker, first off any axis but the one it hangs on */
  shootBullet(owner: Mob, target: Target, avoidAxis: number): Bullet {
    const b = owner.box(), x = (b[0] + b[3]) / 2, y = (b[1] + b[4]) / 2, z = (b[2] + b[5]) / 2;
    const u: Bullet = { id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, yRot: 0, xRot: 0, yRotO: 0, xRotO: 0, owner, target, leftOwner: false, dead: false, tickCount: 0, dir: 1, steps: 0, tdx: 0, tdy: 0, tdz: 0 };
    this.selectBulletDirection(u, avoidAxis, target);
    this.bullets.push(u); return u;
  }
  /** ShulkerBullet.selectNextMoveDirection: a step along an axis towards the target (not the axis to avoid) through air, or anywhere */
  private selectBulletDirection(u: Bullet, avoidAxis: number, target: Target | null) {
    const w = this.game.world, R = Math.random, air = (x: number, y: number, z: number) => this.game.info.flags[w.getState(x, y, z)] & F.AIR;
    let yOffset = 0.5, tx: number, ty: number, tz: number;
    if (!target) { tx = Math.floor(u.x); ty = Math.floor(u.y) - 1; tz = Math.floor(u.z); }
    else { yOffset = target.height * 0.5; tx = Math.floor(target.x); ty = Math.floor(target.y + yOffset); tz = Math.floor(target.z); }
    let gx = tx + 0.5, gy = ty + yOffset, gz = tz + 0.5, sel = -1;
    if (!((tx + 0.5 - u.x) ** 2 + (ty + 0.5 - u.y) ** 2 + (tz + 0.5 - u.z) ** 2 < 4)) {
      const cx = Math.floor(u.x), cy = Math.floor(u.y), cz = Math.floor(u.z), options: number[] = [];
      if (avoidAxis !== 0) { if (cx < tx && air(cx + 1, cy, cz)) options.push(5); else if (cx > tx && air(cx - 1, cy, cz)) options.push(4); }
      if (avoidAxis !== 1) { if (cy < ty && air(cx, cy + 1, cz)) options.push(1); else if (cy > ty && air(cx, cy - 1, cz)) options.push(0); }
      if (avoidAxis !== 2) { if (cz < tz && air(cx, cy, cz + 1)) options.push(3); else if (cz > tz && air(cx, cy, cz - 1)) options.push(2); }
      sel = Math.floor(R() * 6);
      if (!options.length) { for (let attempts = 5; !air(cx + BDX[sel], cy + BDY[sel], cz + BDZ[sel]) && attempts > 0; attempts--) sel = Math.floor(R() * 6); }
      else sel = options[Math.floor(R() * options.length)];
      gx = u.x + BDX[sel]; gy = u.y + BDY[sel]; gz = u.z + BDZ[sel];
    }
    u.dir = sel;
    const xa = gx - u.x, ya = gy - u.y, za = gz - u.z, d = Math.sqrt(xa * xa + ya * ya + za * za);
    if (d === 0) { u.tdx = u.tdy = u.tdz = 0; } else { u.tdx = (xa / d) * 0.15; u.tdy = (ya / d) * 0.15; u.tdz = (za / d) * 0.15; }
    u.steps = 10 + Math.floor(R() * 5) * 10;
  }
  /** the bullet the crosshair is on (it can be shot down: isPickable), with its distance along the look */
  pickBullet(x: number, y: number, z: number, dx: number, dy: number, dz: number, reach: number): { bullet: Bullet; dist: number } | null {
    let best: { bullet: Bullet; dist: number } | null = null;
    for (const u of this.bullets) {
      if (u.dead) continue;
      const k = clipBox(x, y, z, dx * reach, dy * reach, dz * reach, [u.x - 0.15625, u.y, u.z - 0.15625, u.x + 0.15625, u.y + 0.3125, u.z + 0.15625]);
      if (k >= 0 && (!best || k * reach < best.dist)) best = { bullet: u, dist: k * reach };
    }
    return best;
  }
  /** ShulkerBullet.hurtServer: any blow destroys it, with a burst of crits */
  hurtBullet(u: Bullet) {
    const g = this.game;
    g.sounds.play('entity.shulker_bullet.hurt', 1, 1, [u.x, u.y, u.z]);
    for (let i = 0; i < 15; i++) g.effects.spawn('crit', u.x + gaussian() * 0.2, u.y + gaussian() * 0.2, u.z + gaussian() * 0.2, 0, 0, 0);
    this.destroyBullet(u);
  }
  /** ShulkerBullet.destroy: gone, with GameEvent.ENTITY_DAMAGE from itself */
  private destroyBullet(u: Bullet) { u.dead = true; this.game.vibes.post('entity_damage', u.x, u.y, u.z, { thing: 'projectile', owner: u.owner ?? null, gone: () => true }); }
  /** ShulkerBullet.tick */
  private tickBullet(u: Bullet) {
    this.shot(u);
    const g = this.game, w = g.world, info = g.info, t = u.target, half = 0.15625, h = 0.3125;
    u.ox = u.x; u.oy = u.y; u.oz = u.z; u.yRotO = u.yRot; u.xRotO = u.xRot;
    if (!w.isLoaded(Math.floor(u.x), Math.floor(u.z))) { u.dead = true; return; }
    // Projectile.checkLeftOwner
    if (!u.leftOwner) {
      const ob = u.owner && !u.owner.removed ? u.owner.box() : null, q = [u.x - half, u.y, u.z - half, u.x + half, u.y + h, u.z + half];
      const sw = [Math.min(q[0], q[0] + u.vx) - 1, Math.min(q[1], q[1] + u.vy) - 1, Math.min(q[2], q[2] + u.vz) - 1, Math.max(q[3], q[3] + u.vx) + 1, Math.max(q[4], q[4] + u.vy) + 1, Math.max(q[5], q[5] + u.vz) + 1];
      if (!ob || !(sw[0] < ob[3] && sw[3] > ob[0] && sw[1] < ob[4] && sw[4] > ob[1] && sw[2] < ob[5] && sw[5] > ob[2])) u.leftOwner = true;
    }
    const live = t && t.alive && !(t.isPlayer && g.survival.spectator);
    if (t && !t.alive && !t.isPlayer) u.target = null;
    if (!live) u.vy -= 0.04;
    else {
      u.tdx = Math.min(Math.max(u.tdx * 1.025, -1), 1); u.tdy = Math.min(Math.max(u.tdy * 1.025, -1), 1); u.tdz = Math.min(Math.max(u.tdz * 1.025, -1), 1);
      u.vx += (u.tdx - u.vx) * 0.2; u.vy += (u.tdy - u.vy) * 0.2; u.vz += (u.tdz - u.vz) * 0.2;
    }
    // ProjectileUtil.getHitResultOnMoveVector: a block in the way, then whatever is nearer along the move
    const px = u.x, py = u.y, pz = u.z, margin = Math.max(0, Math.min(0.3, (u.tickCount - 2) / 20));
    const hit = this.clip(px, py, pz, px + u.vx, py + u.vy, pz + u.vz);
    const ex = hit ? hit.x : px + u.vx, ey = hit ? hit.y : py + u.vy, ez = hit ? hit.z : pz + u.vz;
    const area = [Math.min(px - half, px - half + u.vx) - 1, Math.min(py, py + u.vy) - 1, Math.min(pz - half, pz - half + u.vz) - 1, Math.max(px + half, px + half + u.vx) + 1, Math.max(py + h, py + h + u.vy) + 1, Math.max(pz + half, pz + half + u.vz) + 1];
    let best: Target | null = null, bestK = Infinity;
    const test = (tg: Target, bb: number[]) => {
      if (!(area[0] < bb[3] && area[3] > bb[0] && area[1] < bb[4] && area[4] > bb[1] && area[2] < bb[5] && area[5] > bb[2])) return;
      const kk = clipBox(px, py, pz, ex - px, ey - py, ez - pz, [bb[0] - margin, bb[1] - margin, bb[2] - margin, bb[3] + margin, bb[4] + margin, bb[5] + margin]);
      if (kk >= 0 && kk < bestK) { bestK = kk; best = tg; }
    };
    if (!g.survival.dead && !g.survival.spectator) test(g.mobs.world.player, g.player.box());
    for (const m of g.mobs.list) if (m.alive && !m.noPhysics && (u.leftOwner || m !== u.owner)) test(m, m.box());
    u.x += u.vx; u.y += u.vy; u.z += u.vz;
    u.tickCount++;
    const target = best as Target | null;
    if (this.deflects(target)) this.deflectOff(u, target);
    else if (target) {
      // onHitEntity: four points of mob projectile damage, and ten seconds of levitation if it hurt
      const src: HurtSource = { by: u.owner ?? undefined, x: u.x, y: u.y, z: u.z, mx: u.vx, mz: u.vz, bullet: true };
      const isPlayer = target === g.mobs.world.player;
      if (isPlayer ? g.survival.hurt('mob_projectile', 4, src) : (target as Mob).hurt('mob_projectile', 4, src)) g.mobs.world.giveEffect(target, { id: 'levitation', amp: 0, dur: 200 });
      this.destroyBullet(u); return;
    } else if (hit) {
      this.blockHit(u.owner ?? null, hit.bx, hit.by, hit.bz, hit.face, hit.y - hit.by, false, false, 'shulker_bullet');
      // onHitBlock: two puffs of an explosion and the sound
      for (let i = 0; i < 2; i++) g.effects.spawn('explosion', u.x + gaussian() * 0.2, u.y + gaussian() * 0.2, u.z + gaussian() * 0.2, 0, 0, 0);
      g.sounds.play('entity.shulker_bullet.hit', 1, 1, [u.x, u.y, u.z]);
      this.destroyBullet(u); return;
    }
    // ProjectileUtil.rotateTowardsMovement(0.5)
    if (u.vx * u.vx + u.vy * u.vy + u.vz * u.vz !== 0) {
      let yr = f(Math.atan2(u.vz, u.vx) * RAD + 90), xr = f(Math.atan2(Math.hypot(u.vx, u.vz), u.vy) * RAD - 90);
      while (xr - u.xRotO < -180) u.xRotO -= 360; while (xr - u.xRotO >= 180) u.xRotO += 360;
      while (yr - u.yRotO < -180) u.yRotO -= 360; while (yr - u.yRotO >= 180) u.yRotO += 360;
      xr = u.xRotO + 0.5 * (xr - u.xRotO); yr = u.yRotO + 0.5 * (yr - u.yRotO);
      u.xRot = xr; u.yRot = yr;
    }
    g.effects.spawn('end_rod', u.x - u.vx, u.y - u.vy + 0.15, u.z - u.vz, 0, 0, 0);
    const tg = u.target;
    if (tg) {
      if (u.steps > 0 && --u.steps === 0) this.selectBulletDirection(u, u.dir < 0 ? -1 : AXIS_OF[u.dir], tg);
      if (u.dir >= 0) {
        const cx = Math.floor(u.x), cy = Math.floor(u.y), cz = Math.floor(u.z), axis = AXIS_OF[u.dir], nx = cx + BDX[u.dir], ny = cy + BDY[u.dir], nz = cz + BDZ[u.dir];
        // Level.loadedAndEntityCanStandOn: a block with a full top in the way; else in line with the target along this axis
        if (w.isLoaded(nx, nz) && collisionTopFull(g, w.getState(nx, ny, nz))) this.selectBulletDirection(u, axis, tg);
        else if ([cx, cy, cz][axis] === [Math.floor(tg.x), Math.floor(tg.y), Math.floor(tg.z)][axis]) this.selectBulletDirection(u, axis, tg);
      }
    }
    if (u.y < w.minY - 128) u.dead = true;
  }
  // ---------------- firework rockets (FireworkRocketEntity)
  /** Fireworks.flightDuration of a rocket item (the item's own default when the stack does not say) */
  private flightOf(item: ItemStack): number { return item.fireworks ? item.fireworks.flight : this.game.itemData.get(item.id, 'fireworks')?.flight_duration ?? 0; }
  /** new FireworkRocketEntity(level, x, y, z, item): a little sideways drift and a slow start upwards; it lives ten ticks per flight level and more */
  newRocket(x: number, y: number, z: number, item: ItemStack, owner: Owner, angled = false): Rocket {
    const R = Math.random, copy = this.game.survival.items.copy(item, 1);
    const r: Rocket = {
      id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: triangle(0, 0.002297), vy: 0.05, vz: triangle(0, 0.002297), yRot: 0, xRot: 0, yRotO: 0, xRotO: 0,
      life: 0, lifetime: 10 * (1 + this.flightOf(copy)) + Math.floor(R() * 6) + Math.floor(R() * 7), item: copy, angled, owner, leftOwner: false, dead: false, tickCount: 0, hcol: false,
    };
    this.rockets.push(r); return r;
  }
  /** Projectile.shoot for a rocket */
  private aimRocket(r: Rocket, dx: number, dy: number, dz: number, pow: number, uncertainty: number) {
    const l = Math.hypot(dx, dy, dz), n = l < 1.0e-5 ? 0 : 1 / l, u = 0.0172275 * uncertainty;
    r.vx = (dx * n + triangle(0, u)) * pow; r.vy = (dy * n + triangle(0, u)) * pow; r.vz = (dz * n + triangle(0, u)) * pow;
    r.yRot = r.yRotO = f(Math.atan2(r.vx, r.vz) * RAD); r.xRot = r.xRotO = f(Math.atan2(r.vy, Math.hypot(r.vx, r.vz)) * RAD);
  }
  /** new FireworkRocketEntity(level, stack, player): stuck to the gliding player */
  boostRocket(item: ItemStack) {
    const p = this.game.player, r = this.newRocket(p.x, p.y, p.z, item, 'player');
    r.attached = true;
  }
  /** FireworkRocketItem.useOn: the rocket goes up from where the block was clicked, a little out from its face */
  launchRocket(item: ItemStack, x: number, y: number, z: number) { this.newRocket(x, y, z, item, 'player'); }
  /** a rocket a mob sends up (CelebrateVillagersSurvivedRaid: villagers cheering a raid's end) */
  mobRocket(item: ItemStack, x: number, y: number, z: number) { this.newRocket(x, y, z, item, null); }
  /** FireworkRocketItem.asProjectile for a dispenser: shot at an angle, at half speed, from just outside the dispenser's face */
  dispenseRocket(item: ItemStack, x: number, y: number, z: number, dx: number, dy: number, dz: number, pow = 0.5, uncertainty = 1) {
    const r = this.newRocket(x, y, z, item, null, true); r.leftOwner = true;
    this.aimRocket(r, dx, dy, dz, pow, uncertainty);
  }
  private tickRocket(r: Rocket) {
    const g = this.game, R = Math.random;
    if (!g.world.isLoaded(Math.floor(r.x), Math.floor(r.z))) return;
    this.shot(r);
    r.ox = r.x; r.oy = r.y; r.oz = r.z; r.yRotO = r.yRot; r.xRotO = r.xRot;
    if (r.attached) { this.tickAttachedRocket(r); return; }
    // Projectile.checkLeftOwner
    if (!r.leftOwner) {
      const ob = this.ownerBox(r.owner), q = [r.x - 0.125, r.y, r.z - 0.125, r.x + 0.125, r.y + 0.25, r.z + 0.125];
      const sw = [Math.min(q[0], q[0] + r.vx) - 1, Math.min(q[1], q[1] + r.vy) - 1, Math.min(q[2], q[2] + r.vz) - 1, Math.max(q[3], q[3] + r.vx) + 1, Math.max(q[4], q[4] + r.vy) + 1, Math.max(q[5], q[5] + r.vz) + 1];
      if (!ob || !(sw[0] < ob[3] && sw[3] > ob[0] && sw[1] < ob[4] && sw[4] > ob[1] && sw[2] < ob[5] && sw[5] > ob[2])) r.leftOwner = true;
    }
    // a rocket of its own climbs faster and faster, sideways too until it runs into a wall
    if (!r.angled) { const k = r.hcol ? 1 : 1.15; r.vx *= k; r.vz *= k; r.vy += 0.04; }
    const mx = r.vx, my = r.vy, mz = r.vz;
    // ProjectileUtil.getHitResultOnMoveVector: the first block on the way, or a living thing before it
    const px = r.x, py = r.y, pz = r.z, margin = Math.max(0, Math.min(0.3, (r.tickCount - 2) / 20));
    const hit = this.clip(px, py, pz, px + mx, py + my, pz + mz);
    const ex = hit ? hit.x : px + mx, ey = hit ? hit.y : py + my, ez = hit ? hit.z : pz + mz;
    const area = [Math.min(px, px + mx) - 1.125, Math.min(py, py + my) - 1, Math.min(pz, pz + mz) - 1.125, Math.max(px, px + mx) + 1.125, Math.max(py, py + my) + 1.25, Math.max(pz, pz + mz) + 1.125];
    let best: Target | null = null, bestK = Infinity;
    const test = (tg: Target, bb: number[]) => {
      if (!(area[0] < bb[3] && area[3] > bb[0] && area[1] < bb[4] && area[4] > bb[1] && area[2] < bb[5] && area[5] > bb[2])) return;
      const kk = clipBox(px, py, pz, ex - px, ey - py, ez - pz, [bb[0] - margin, bb[1] - margin, bb[2] - margin, bb[3] + margin, bb[4] + margin, bb[5] + margin]);
      if (kk >= 0 && kk < bestK) { bestK = kk; best = tg; }
    };
    if (!g.survival.dead && !g.survival.spectator && (r.leftOwner || r.owner !== 'player')) test(g.mobs.world.player, g.player.box());
    for (const m of g.mobs.list) if (m.alive && (r.leftOwner || m !== r.owner) && Math.abs(m.x - px) < 8 && Math.abs(m.z - pz) < 8) test(m, m.box());
    // Entity.move: the rocket's own box is stopped by blocks, but it keeps the motion it had
    const m = g.sim.collideBox([r.x - 0.125, r.y, r.z - 0.125, r.x + 0.125, r.y + 0.25, r.z + 0.125], mx, my, mz);
    r.x += m[0]; r.y += m[1]; r.z += m[2]; r.hcol = Math.abs(m[0] - mx) > 1.0e-5 || Math.abs(m[2] - mz) > 1.0e-5;
    r.vx = mx; r.vy = my; r.vz = mz;
    r.tickCount++;
    // onHitEntity: it goes off against anything alive; onHitBlock: only one with stars goes off against a block
    const target = best as Target | null;
    if (this.deflects(target)) this.deflectOff(r, target);
    else if (target) { this.explodeRocket(r); return; }
    else if (hit) {
      // (Projectile.onHitBlock: what the block makes of it, FireworkRocketEntity.onHitBlock)
      this.blockHit(r.owner, hit.bx, hit.by, hit.bz, hit.face, hit.y - hit.by, false, false, 'firework_rocket');
      if (g.blocks.name(hit.state) === 'target') { const sig = g.sim.redstone.targetHit(hit.bx, hit.by, hit.bz, hit.x, hit.y, hit.z, hit.face, true); if (r.owner === 'player') { g.survival.stats.custom('target_hit'); g.advancements.targetHit(sig, { type: 'firework_rocket', x: r.x, y: r.y, z: r.z }); } }
      if (r.item.fireworks?.explosions.length) { this.explodeRocket(r); return; }
    }
    // Projectile.updateRotation
    r.xRot = lerpRotation(r.xRotO, f(Math.atan2(r.vy, Math.hypot(r.vx, r.vz)) * RAD)); r.yRot = lerpRotation(r.yRotO, f(Math.atan2(r.vx, r.vz) * RAD));
    if (r.life === 0) g.sounds.play('entity.firework_rocket.launch', 3, 1, [r.x, r.y, r.z]);
    r.life++;
    // the sparks it leaves behind
    const gauss = () => { let u = 0; while (u === 0) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
    g.effects.spark(r.x, r.y, r.z, gauss() * 0.05, -r.vy * 0.5, gauss() * 0.05, 0xffffff, -1, false, false);
    if (r.life > r.lifetime) this.explodeRocket(r);
    if (r.y < -128) r.dead = true;
  }
  /**
   * FireworkRocketEntity.tick for a rocket on a gliding player: the player is driven along the look towards one and a half
   * blocks a tick; the rocket sits at the hand that held it and goes off when its time is up (hurting the player with stars)
   */
  private tickAttachedRocket(r: Rocket) {
    const g = this.game, p = g.player, sv = g.survival, R = Math.random;
    if (sv.dead) { r.dead = true; return; }
    let hx = 0, hz = 0;
    if (p.fallFlying) {
      const DEGF = f(Math.PI / 180), xr = f(p.pitch * DEGF), yr = f(-p.yaw * DEGF), lx = f(Math.sin(yr) * Math.cos(xr)), ly = -Math.sin(xr), lz = f(Math.cos(yr) * Math.cos(xr));
      p.vx += lx * 0.1 + (lx * 1.5 - p.vx) * 0.5; p.vy += ly * 0.1 + (ly * 1.5 - p.vy) * 0.5; p.vz += lz * 0.1 + (lz * 1.5 - p.vz) * 0.5;
      // LivingEntity.getHandHoldingItemAngle: half a block out to the side of the hand that holds rockets
      const held = sv.inv.items[sv.inv.selected]?.id === 'firework_rocket' || sv.inv.items[40]?.id === 'firework_rocket';
      if (held) { const right = sv.inv.items[sv.inv.selected]?.id === 'firework_rocket', a = -(p.yaw + (right ? 80 : -80)) * (Math.PI / 180); hx = Math.sin(a) * 0.5; hz = Math.cos(a) * 0.5; }
    }
    r.x = p.x + hx; r.y = p.y; r.z = p.z + hz; r.vx = p.vx; r.vy = p.vy; r.vz = p.vz;
    r.xRot = lerpRotation(r.xRotO, f(Math.atan2(r.vy, Math.hypot(r.vx, r.vz)) * RAD)); r.yRot = lerpRotation(r.yRotO, f(Math.atan2(r.vx, r.vz) * RAD));
    if (r.life === 0) g.sounds.play('entity.firework_rocket.launch', 3, 1, [r.x, r.y, r.z]);
    r.life++; r.tickCount++;
    const gauss = () => { let u = 0; while (u === 0) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
    g.effects.spark(r.x, r.y, r.z, gauss() * 0.05, -r.vy * 0.5, gauss() * 0.05, 0xffffff, -1, false, false);
    if (r.life > r.lifetime) {
      // dealExplosionDamage: the player it is stuck to takes the whole of it
      const stars = r.item.fireworks?.explosions ?? [];
      if (stars.length) sv.hurt('fireworks', 5 + stars.length * 2, { by: g.mobs.world.player, x: r.x, y: r.y, z: r.z });
      this.explodeRocket(r, true);
    }
  }
  /**
   * FireworkRocketEntity.explode: the burst (entity event 17), and with stars the blast: everything alive within five blocks
   * that it can see (its feet or its middle) takes 5 and 2 per star, less the further off.
   */
  private explodeRocket(r: Rocket, skipPlayer = false) {
    const g = this.game, sv = g.survival, stars = r.item.fireworks?.explosions ?? [];
    r.dead = true;
    this.fireworks(r.x, r.y, r.z, r.vx, r.vy, r.vz, stars);
    // GameEvent.EXPLODE, from whoever sent it up
    g.vibes.post('explode', r.x, r.y, r.z, this.target(r.owner));
    if (!stars.length) return;
    const amount = 5 + stars.length * 2, src: HurtSource = { by: this.target(r.owner), x: r.x, y: r.y, z: r.z };
    const sees = (x: number, y: number, z: number, h: number) => { for (let i = 0; i < 2; i++) if (!clipLine(g.world, g.blocks, g.info, r.x, r.y, r.z, x, y + h * 0.5 * i, z)) return true; return false; };
    const blast = (x: number, y: number, z: number, h: number, hurt: (d: number) => void) => {
      const d2 = (x - r.x) ** 2 + (y - r.y) ** 2 + (z - r.z) ** 2;
      if (d2 > 25 || !sees(x, y, z, h)) return;
      hurt(amount * f(Math.sqrt((5 - Math.sqrt(d2)) / 5)));
    };
    const near = (bb: number[]) => bb[3] > r.x - 0.125 - 5 && bb[0] < r.x + 0.125 + 5 && bb[4] > r.y - 5 && bb[1] < r.y + 0.25 + 5 && bb[5] > r.z - 0.125 - 5 && bb[2] < r.z + 0.125 + 5;
    if (!skipPlayer && !sv.dead && !sv.spectator && near(g.player.box())) blast(g.player.x, g.player.y, g.player.z, g.player.height, (d) => sv.hurt('fireworks', d, src));
    for (const m of g.mobs.list) if (m.alive && near(m.box())) blast(m.x, m.y, m.z, m.height, (d) => m.hurt('fireworks', d, src));
  }
  /** ClientLevel.createFireworks: a rocket without stars just puffs; otherwise a Starter sets off its stars */
  fireworks(x: number, y: number, z: number, vx: number, vy: number, vz: number, stars: FireworkExplosion[]) {
    const g = this.game, R = Math.random, gauss = () => { let u = 0; while (u === 0) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
    if (!stars.length) { for (let i = 0; i < Math.floor(R() * 3) + 2; i++) g.effects.spawn('poof', x, y, z, gauss() * 0.05, 0.005, gauss() * 0.05); return; }
    const twinkle = stars.some((e) => e.twinkle);
    this.bursts.push({ x, y, z, vx, vy, vz, life: 0, lifetime: stars.length * 2 - 1 + (twinkle ? 15 : 0), explosions: stars, twinkle, dead: false });
  }
  /** ClientLevel.playLocalSound with the distance delay: farther than ten blocks, a sound takes a fortieth of a second a block */
  private soundFromAfar(id: string, vol: number, pitch: number, at: [number, number, number]) {
    const c = this.game.camera, d2 = c ? (c.x - at[0]) ** 2 + (c.y - at[1]) ** 2 + (c.z - at[2]) ** 2 : 0;
    if (d2 > 100) this.delayed.push({ ticks: Math.trunc((Math.sqrt(d2) / 40) * 20), id, vol, pitch, at }); else this.game.sounds.play(id, vol, pitch, at);
  }
  /** FireworkParticles.Starter.tick */
  private tickBurst(b: Burst) {
    const g = this.game, R = Math.random, c = g.camera, far = !!c && (c.x - b.x) ** 2 + (c.y - b.y) ** 2 + (c.z - b.z) ** 2 >= 256;
    if (b.life === 0) {
      const large = b.explosions.length >= 3 || b.explosions.some((e) => e.shape === 'large_ball');
      this.soundFromAfar('entity.firework_rocket.' + (large ? 'large_blast' : 'blast') + (far ? '_far' : ''), 20, 0.95 + R() * 0.1, [b.x, b.y, b.z]);
    }
    if (b.life % 2 === 0 && b.life / 2 < b.explosions.length) {
      const e = b.explosions[b.life / 2], colors = e.colors.length ? e.colors : [BLACK_FIREWORK], fade = e.fade, trail = !!e.trail, tw = !!e.twinkle;
      const spark = (xa: number, ya: number, za: number) => g.effects.spark(b.x, b.y, b.z, xa, ya, za, colors[Math.floor(R() * colors.length)], fade.length ? fade[Math.floor(R() * fade.length)] : -1, trail, tw);
      if (e.shape === 'small_ball' || e.shape === 'large_ball') {
        // createParticleBall: the shell of a cube of directions, each to a sphere of the base speed
        const speed = e.shape === 'large_ball' ? 0.5 : 0.25, steps = e.shape === 'large_ball' ? 4 : 2;
        const gauss = () => { let u = 0; while (u === 0) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
        for (let ys = -steps; ys <= steps; ys++) for (let xs = -steps; xs <= steps; xs++) for (let zs = -steps; zs <= steps; zs++) {
          const xa = xs + (R() - R()) * 0.5, ya = ys + (R() - R()) * 0.5, za = zs + (R() - R()) * 0.5, len = Math.sqrt(xa * xa + ya * ya + za * za) / speed + gauss() * 0.05;
          spark(xa / len, ya / len, za / len);
          if (ys !== -steps && ys !== steps && xs !== -steps && xs !== steps) zs += steps * 2 - 1;
        }
      } else if (e.shape === 'star' || e.shape === 'creeper') {
        // createParticleShape: the outline, mirrored, at three angles (all nearly in one plane for the creeper's flat face)
        const coords = e.shape === 'star' ? STAR_COORDS : CREEPER_COORDS, speed = 0.5, flat = e.shape === 'creeper';
        spark(coords[0][0] * speed, coords[0][1] * speed, 0);
        const base = f(R() * Math.PI), mod = flat ? 0.034 : 0.34;
        for (let step = 0; step < 3; step++) {
          const angle = base + step * f(Math.PI) * mod;
          let ox = coords[0][0], oy = coords[0][1];
          for (let i = 1; i < coords.length; i++) {
            const tx = coords[i][0], ty = coords[i][1];
            for (let sub = 0.25; sub <= 1.0; sub += 0.25) {
              let xa = (ox + (tx - ox) * sub) * speed; const ya = (oy + (ty - oy) * sub) * speed, za = xa * Math.sin(angle);
              xa *= Math.cos(angle);
              for (let flip = -1; flip <= 1; flip += 2) spark(xa * flip, ya, za * flip);
            }
            ox = tx; oy = ty;
          }
        }
      } else {
        // createParticleBurst: a fountain thrown along the rocket's own motion
        const gauss = () => { let u = 0; while (u === 0) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
        const bx = gauss() * 0.05, bz = gauss() * 0.05;
        for (let i = 0; i < 70; i++) spark(b.vx * 0.5 + gauss() * 0.15 + bx, b.vy * 0.5 + R() * 0.5, b.vz * 0.5 + gauss() * 0.15 + bz);
      }
      g.effects.flash(b.x, b.y, b.z, colors[0]);
    }
    b.life++;
    if (b.life > b.lifetime) {
      if (b.twinkle) this.soundFromAfar('entity.firework_rocket.twinkle' + (far ? '_far' : ''), 20, 0.9 + R() * 0.15, [b.x, b.y, b.z]);
      b.dead = true;
    }
  }
  /** the client side of rockets: their bursts and the sounds on their way (they go on while the world is paused for nobody) */
  tickClientFireworks() {
    if (this.bursts.length) { for (const b of this.bursts) if (!b.dead) this.tickBurst(b); this.bursts = this.bursts.filter((b) => !b.dead); }
    if (this.delayed.length) {
      for (const d of this.delayed) if (--d.ticks <= 0) this.game.sounds.play(d.id, d.vol, d.pitch, d.at);
      this.delayed = this.delayed.filter((d) => d.ticks > 0);
    }
  }

  // ---------------- llama spit
  /** LlamaSpit: from beside the llama's head (half its width and a half out along its body's facing), shot at 1.5 with an uncertainty of 10 */
  spit(owner: Mob, tx: number, ty: number, tz: number) {
    const g = this.game, a = Math.fround(owner.yBodyRot * (Math.PI / 180)), r = (owner.width + 1) * 0.5;
    const x = owner.x - r * Math.sin(a), y = owner.eyeY - Math.fround(0.1), z = owner.z + r * Math.cos(a);
    const t: Thrown = { id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, item: 'llama_spit', potion: '', owner, leftOwner: false, dead: false, tickCount: 0 };
    const dx = tx - owner.x, dz = tz - owner.z, dy = ty - y + Math.sqrt(dx * dx + dz * dz) * Math.fround(0.2);
    const l = Math.hypot(dx, dy, dz), n = l < 1.0e-5 ? 0 : 1 / l, u = 0.0172275 * 10;
    t.vx = (dx * n + triangle(0, u)) * 1.5; t.vy = (dy * n + triangle(0, u)) * 1.5; t.vz = (dz * n + triangle(0, u)) * 1.5;
    // recreateFromPacket: the spray as it leaves
    for (let i = 0; i < 7; i++) { const k = 0.4 + 0.1 * i; g.effects.spawn('spit', x, y, z, t.vx * k, t.vy, t.vz * k); }
    this.spits.push(t);
  }
  /** LlamaSpit.tick: what it hits on the way takes one point of spit damage from the llama; it is gone in a block or in water */
  private tickSpit(t: Thrown) {
    this.shot(t);
    const g = this.game, w = g.world, px = t.x, py = t.y, pz = t.z, margin = Math.max(0, Math.min(0.3, (t.tickCount - 2) / 20));
    t.ox = px; t.oy = py; t.oz = pz;
    const hit = this.clip(px, py, pz, px + t.vx, py + t.vy, pz + t.vz);
    const ex = hit ? hit.x : px + t.vx, ey = hit ? hit.y : py + t.vy, ez = hit ? hit.z : pz + t.vz;
    let best: Target | null = null, bestK = Infinity;
    const test = (tg: Target, bb: number[]) => {
      const kk = clipBox(px, py, pz, ex - px, ey - py, ez - pz, [bb[0] - margin, bb[1] - margin, bb[2] - margin, bb[3] + margin, bb[4] + margin, bb[5] + margin]);
      if (kk >= 0 && kk < bestK) { bestK = kk; best = tg; }
    };
    if (!g.survival.dead && !g.survival.spectator) test(g.mobs.world.player, g.player.box());
    for (const m of g.mobs.list) if (m.alive && (t.leftOwner || m !== t.owner) && Math.abs(m.x - px) < 4 && Math.abs(m.z - pz) < 4) test(m, m.box());
    t.tickCount++;
    if (!t.leftOwner) { const ob = this.ownerBox(t.owner); if (!ob || !(t.x + 1.125 > ob[0] && t.x - 1.125 < ob[3] && t.y + 1.25 > ob[1] && t.y - 1 < ob[4] && t.z + 1.125 > ob[2] && t.z - 1.125 < ob[5])) t.leftOwner = true; }
    const target = best as Target | null;
    // (a breeze turns it back, but LlamaSpit.tick carries on with the motion it had before)
    if (this.deflects(target)) { const v = [t.vx, t.vy, t.vz]; this.deflectOff(t, target); t.vx = v[0]; t.vy = v[1]; t.vz = v[2]; }
    else if (target) {
      const src: HurtSource = { by: t.owner as Mob, x: t.x, y: t.y, z: t.z };
      if (target === g.mobs.world.player) g.survival.hurt('spit', 1, src); else (target as Mob).hurt('spit', 1, src);
      t.dead = true; return;
    } else if (hit) { this.blockHit(t.owner, hit.bx, hit.by, hit.bz, hit.face, hit.y - hit.by, false, false, 'llama_spit'); t.dead = true; return; }
    // a block other than air in its box, or water: gone; else drag 0.99 and gravity 0.06
    const bx = Math.floor(ex), by = Math.floor(ey), bz = Math.floor(ez), st = w.getState(bx, by, bz);
    if ((st !== 0 && !(g.info.flags[st] & F.AIR)) || (g.info.fluid[st] & 3) === 1) { t.dead = true; return; }
    t.vx *= 0.99; t.vy *= 0.99; t.vz *= 0.99; t.vy -= 0.06;
    t.x = ex; t.y = ey; t.z = ez;
    if (t.y < -128) t.dead = true;
  }
  /** ThrowableProjectile.tick: gravity, then drag, then the move and whatever it hits on the way */
  private tickThrown(t: Thrown) {
    const g = this.game, w = g.world;
    // ThrownEnderpearl.tick: the pearl of a player who died is gone (the game rule ender_pearls_vanish_on_death)
    if (t.item === 'ender_pearl' && t.owner === 'player' && g.survival.dead && g.rules.enderPearlsVanishOnDeath) { t.dead = true; return; }
    this.shot(t);
    t.ox = t.x; t.oy = t.y; t.oz = t.z;
    t.vy -= THROWN_GRAVITY[t.item] ?? 0.03;
    const water = (g.info.fluid[w.getState(Math.floor(t.x), Math.floor(t.y), Math.floor(t.z))] & 3) === 1, k = water ? 0.8 : 0.99;
    if (water) for (let i = 0; i < 4; i++) g.effects.spawn('bubble', t.x - t.vx * 0.25, t.y - t.vy * 0.25, t.z - t.vz * 0.25, t.vx, t.vy, t.vz);
    t.vx *= k; t.vy *= k; t.vz *= k;
    // ProjectileUtil.getHitResultOnMoveVector: blocks first, then the nearest living thing before that point (the thrower
    // only once the potion has got away from it), with a margin that grows over the first ticks
    const px = t.x, py = t.y, pz = t.z, margin = Math.max(0, Math.min(0.3, (t.tickCount - 2) / 20));
    const hit = this.clip(px, py, pz, px + t.vx, py + t.vy, pz + t.vz);
    let ex = hit ? hit.x : px + t.vx, ey = hit ? hit.y : py + t.vy, ez = hit ? hit.z : pz + t.vz;
    const area = [Math.min(px, px + t.vx) - 1.125, Math.min(py, py + t.vy) - 1, Math.min(pz, pz + t.vz) - 1.125, Math.max(px, px + t.vx) + 1.125, Math.max(py, py + t.vy) + 1.25, Math.max(pz, pz + t.vz) + 1.125];
    let best: Target | null = null, bestK = Infinity;
    const test = (tg: Target, bb: number[]) => {
      if (!(area[0] < bb[3] && area[3] > bb[0] && area[1] < bb[4] && area[4] > bb[1] && area[2] < bb[5] && area[5] > bb[2])) return;
      const kk = clipBox(px, py, pz, ex - px, ey - py, ez - pz, [bb[0] - margin, bb[1] - margin, bb[2] - margin, bb[3] + margin, bb[4] + margin, bb[5] + margin]);
      if (kk >= 0 && kk < bestK) { bestK = kk; best = tg; }
    };
    if (!g.survival.dead && !g.survival.spectator && (t.leftOwner || t.owner !== 'player')) test(g.mobs.world.player, g.player.box());
    for (const m of g.mobs.list) {
      if (!m.alive || (!t.leftOwner && m === t.owner)) continue;
      if (m instanceof EnderDragon) { for (const part of m.parts) test(partTarget(part), partBox(part)); } else test(m, m.box());
    }
    for (const c of g.endFight.list) if (!c.dead) test(crystalTarget(c), g.endFight.box(c));
    if (best) { ex = px + (ex - px) * bestK; ey = py + (ey - py) * bestK; ez = pz + (ez - pz) * bestK; }
    t.x = ex; t.y = ey; t.z = ez;
    // Projectile.tick: checkLeftOwner (the box swept by the motion, grown by a block) and the age
    if (!t.leftOwner) {
      const ob = this.ownerBox(t.owner), q = [t.x - 0.125, t.y, t.z - 0.125, t.x + 0.125, t.y + 0.25, t.z + 0.125];
      const s = [Math.min(q[0], q[0] + t.vx) - 1, Math.min(q[1], q[1] + t.vy) - 1, Math.min(q[2], q[2] + t.vz) - 1, Math.max(q[3], q[3] + t.vx) + 1, Math.max(q[4], q[4] + t.vy) + 1, Math.max(q[5], q[5] + t.vz) + 1];
      if (!ob || !(s[0] < ob[3] && s[3] > ob[0] && s[1] < ob[4] && s[4] > ob[1] && s[2] < ob[5] && s[5] > ob[2])) t.leftOwner = true;
    }
    t.tickCount++;
    if (this.deflects(best)) this.deflectOff(t, best);
    else if (best || hit) {
      if (!best && hit) {
        this.blockHit(t.owner, hit.bx, hit.by, hit.bz, hit.face, hit.y - hit.by, false, false, t.item.endsWith('egg') ? 'egg' : t.item);
        // TargetBlock.onProjectileHit: a snowball, an egg or a potion gives a short signal
        if (g.blocks.name(hit.state) === 'target') { const sig = g.sim.redstone.targetHit(hit.bx, hit.by, hit.bz, hit.x, hit.y, hit.z, hit.face, false); if (t.owner === 'player') { g.survival.stats.custom('target_hit'); g.advancements.targetHit(sig, { type: t.item, x: t.x, y: t.y, z: t.z }); } }
        // AbstractThrownPotion.onHitBlock: water puts out fire around the face it hit
        if ((t.item === 'splash_potion' || t.item === 'lingering_potion') && t.potion === 'water') this.douseAround(t, hit.bx, hit.by, hit.bz, hit.face);
      }
      this.landThrown(t, best, margin, t.ox, t.oy, t.oz); this.landEvent(t, best ? null : hit); t.dead = true; return;
    }
    if (t.y < -128) t.dead = true;
  }
  /**
   * AbstractThrownPotion.onHit and ThrownSplashPotion.onHitAsPotion: everything whose box comes within four blocks of the
   * potion's gets the effects, the less the further off; then the coloured burst, the glass and the sound
   */
  private splash(t: Thrown, margin: number) {
    const g = this.game, sv = g.survival, effects = potionEffects(t.potion), by = this.target(t.owner), src = { by, x: t.x, y: t.y, z: t.z };
    const pb = [t.x - 0.125, t.y, t.z - 0.125, t.x + 0.125, t.y + 0.25, t.z + 0.125];
    const apply = (bb: number[], holder: EffectHolder) => {
      const q = [bb[0] - margin, bb[1] - margin, bb[2] - margin, bb[3] + margin, bb[4] + margin, bb[5] + margin];
      const dx = Math.max(pb[0] - q[3], q[0] - pb[3], 0), dy = Math.max(pb[1] - q[4], q[1] - pb[4], 0), dz = Math.max(pb[2] - q[5], q[2] - pb[5], 0), d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= 16) return;
      const e = 1 - Math.sqrt(d2) / 4;
      for (const [id, dur, amp] of effects) {
        if (id === 'instant_health' || id === 'instant_damage' || id === 'saturation') { holder.instant(id, amp, e, src); continue; }
        const n = dur === -1 ? -1 : Math.trunc(e * dur + 0.5); if (n === -1 || n > 20) holder.add({ id, dur: n, amp });
      }
    };
    const near = (bb: number[]) => bb[3] > pb[0] - 4 && bb[0] < pb[3] + 4 && bb[4] > pb[1] - 2 && bb[1] < pb[4] + 2 && bb[5] > pb[2] - 4 && bb[2] < pb[5] + 4;
    if (!sv.dead && !sv.spectator && near(g.player.box())) apply(g.player.box(), sv.effects);
    for (const m of g.mobs.list) if (m.alive && near(m.box())) apply(m.box(), m.effects);
    // AbstractThrownPotion.affectEntitiesAround: water puts out what burns within four blocks, hurts what water hurts, and
    // wets every axolotl in reach
    if (t.potion === 'water') {
      const close = (x: number, y: number, z: number) => (x - t.x) ** 2 + (y - t.y) ** 2 + (z - t.z) ** 2 < 16;
      for (const m of g.mobs.list) {
        if (!m.alive || !near(m.box())) continue;
        if (close(m.x, m.y, m.z)) { if (m.def.waterSensitive) m.hurt('indirect_magic', 1, src as HurtSource); if (m.fireTicks > 0 && m.alive) m.fireTicks = 0; }
        if (m instanceof Axolotl) m.rehydrate();
      }
      const p = g.player; if (!sv.dead && sv.fireTicks > 0 && near(p.box()) && close(p.x, p.y, p.z)) sv.fireTicks = 0;
    }
    // level event 2002 (2007 for a potion with an instant effect) at the bottom centre of its block, and 1053 for the sound
    const color = potionColor(effects), instant = effects.some((e) => e[0] === 'instant_health' || e[0] === 'instant_damage');
    const bx = Math.floor(t.x), by0 = Math.floor(t.y), bz = Math.floor(t.z), x = bx + 0.5, y = by0, z = bz + 0.5, R = Math.random;
    const gauss = () => { let u = 0; while (u === 0) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
    for (let i = 0; i < 8; i++) g.effects.item('splash_potion', x, y, z, gauss() * 0.15, R() * 0.2, gauss() * 0.15);
    const r = ((color >> 16) & 255) / 255, gr = ((color >> 8) & 255) / 255, b = (color & 255) / 255;
    for (let i = 0; i < 100; i++) {
      const dist = R() * 4, ang = R() * Math.PI * 2, xs = Math.cos(ang) * dist, ys = 0.01 + R() * 0.5, zs = Math.sin(ang) * dist, k = 0.75 + R() * 0.25;
      g.effects.spawn(instant ? 'instant_effect' : 'effect', x + xs * 0.1, y + 0.3, z + zs * 0.1, xs, ys, zs, [r * k, gr * k, b * k], dist);
    }
    g.sounds.play('entity.splash_potion.break', 1, R() * 0.1 + 0.9, [bx + 0.5, by0 + 0.5, bz + 0.5]);
  }

  tick() {
    if (this.clouds.length) { for (const c of this.clouds) if (!c.dead) this.tickCloud(c); this.clouds = this.clouds.filter((c) => !c.dead); }
    if (this.fireballs.length) { for (const b of this.fireballs) if (!b.dead) { this.tickFireball(b); if (!b.dead) { const s = b.small || b.skull || b.wind ? 0.3125 : 1; this.portalOf('fireball', b, s, s); } } if (this.fireballs.some((b) => b.dead)) this.fireballs = this.fireballs.filter((b) => !b.dead); }
    if (this.thrown.length) { for (const t of this.thrown) if (!t.dead) { this.tickThrown(t); if (!t.dead) this.portalThrown(t); } if (this.thrown.some((t) => t.dead)) this.thrown = this.thrown.filter((t) => !t.dead); }
    if (this.spits.length) { for (const t of this.spits) if (!t.dead) { this.tickSpit(t); if (!t.dead) this.portalOf('spit', t, 0.25, 0.25); } this.spits = this.spits.filter((t) => !t.dead); }
    // (a rocket that drives a gliding player on stays with them)
    if (this.rockets.length) { for (const r of this.rockets) if (!r.dead) { this.tickRocket(r); if (!r.dead && !r.attached) this.portalOf('rocket', r, 0.25, 0.25); } if (this.rockets.some((r) => r.dead)) this.rockets = this.rockets.filter((r) => !r.dead); }
    if (this.eyes.length) { for (const e of this.eyes) if (!e.dead) this.tickEye(e); this.eyes = this.eyes.filter((e) => !e.dead); }
    if (this.bullets.length) { for (const u of this.bullets) if (!u.dead) { this.tickBullet(u); if (!u.dead) this.portalOf('bullet', u, 0.3125, 0.3125); } if (this.bullets.some((u) => u.dead)) this.bullets = this.bullets.filter((u) => !u.dead); }
    this.tickClientFireworks();
    if (this.arrows.length) {
      // (Entity.applyEffectsFromBlocks: what an arrow touches hears about it, flying or stuck)
      for (const a of this.arrows) if (!a.dead) { this.tickArrow(a); if (!a.dead) this.game.touchBox([a.x - 0.25, a.y, a.z - 0.25, a.x + 0.25, a.y + 0.5, a.z + 0.25]); if (!a.dead && !a.inGround) this.portalArrow(a); }
      this.pickUp();
      if (this.arrows.some((a) => a.dead)) this.arrows = this.arrows.filter((a) => !a.dead);
    }
    if (this.tnt.length) {
      // a fuse lit in this tick (a chain reaction) starts to burn in the next one
      const n = this.tnt.length;
      // (PrimedTnt.tick: the portal first; one that went through still moves and burns here this tick, and goes off here
      // too when its fuse runs out now)
      for (let i = 0; i < n; i++) { const t = this.tnt[i]; if (!t.dead) { this.portalOf('tnt', t, 0.98, 0.98); this.tickTnt(t); } }
      if (this.tnt.some((t) => t.dead)) this.tnt = this.tnt.filter((t) => !t.dead);
    }
  }
  /**
   * Entity.handlePortal for a flying arrow or thrown item: through a portal into another dimension it goes on flying there
   * (a mob's arrow belongs to nobody there). The player's ender pearl takes the player along at once (ThrownEnderpearl
   * teleports its owner across dimensions where it lands: the player waits at the way out until it does)
   */
  private portalArrow(a: Arrow) {
    const g = this.game, t = { x: a.x, y: a.y, z: a.z, vx: a.vx, vy: a.vy, vz: a.vz, yaw: a.yRot, width: 0.5, height: 0.5, box: swept(a, 0.25, 0.5), place: (x: number, y: number, z: number) => { a.x = a.ox = x; a.y = a.oy = y; a.z = a.oz = z; } };
    g.portals.entityTick(t, a.portalCooldown ?? 0, (n) => { a.portalCooldown = n; }, true, 'arrow', () => this.portable(a), () => { a.dead = true; });
  }
  private portalThrown(th: Thrown) {
    const g = this.game, t = { x: th.x, y: th.y, z: th.z, vx: th.vx, vy: th.vy, vz: th.vz, yaw: 0, width: 0.25, height: 0.25, box: swept(th, 0.125, 0.25), place: (x: number, y: number, z: number) => { th.x = th.ox = x; th.y = th.oy = y; th.z = th.oz = z; } };
    if (th.item === 'ender_pearl' && th.owner === 'player' && !g.player.vehicle && !(th.portalCooldown ?? 0)) { if (g.portals.vehicleTrip(t, 'pearl', () => this.portable(th), () => { th.dead = true; })) return; }
    g.portals.entityTick(t, th.portalCooldown ?? 0, (n) => { th.portalCooldown = n; }, true, 'thrown', () => this.portable(th), () => { th.dead = true; });
  }
  /** Entity.handlePortal for the other things that fly (fireballs, spit, rockets, shulker bullets) and primed TNT */
  private portalOf(kind: Arrival['what'], o: { x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number; yRot?: number; portalCooldown?: number; dead: boolean }, w: number, h: number) {
    const t = { x: o.x, y: o.y, z: o.z, vx: o.vx, vy: o.vy, vz: o.vz, yaw: o.yRot ?? 0, width: w, height: h, box: swept(o, w / 2, h), place: (x: number, y: number, z: number) => { o.x = o.ox = x; o.y = o.oy = y; o.z = o.oz = z; } };
    this.game.portals.entityTick(t, o.portalCooldown ?? 0, (n) => { o.portalCooldown = n; }, true, kind, () => this.portable(o), () => { o.dead = true; });
  }
  /**
   * a projectile as it travels in a save: the player stays its owner (and a shulker bullet's target), a mob does not, what
   * it went through is forgotten
   */
  private portable(o: object): any {
    const { owner, target, ...rest } = o as { owner?: unknown; target?: Target | null };
    const c: any = { ...rest, owner: owner === 'player' ? 'player' : null };
    if (target !== undefined) c.target = target?.isPlayer ? 'player' : null;
    delete c.pierced; delete c.killed; delete c.deflectedBy;
    return JSON.parse(JSON.stringify(c));
  }
  /** a projectile (or primed TNT) that came through a portal from another dimension, going on from the way out */
  arrive(kind: Arrival['what'], data: any, x: number, y: number, z: number, vel: [number, number, number]) {
    const o = { ...data, id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: vel[0], vy: vel[1], vz: vel[2], dead: false, portalCooldown: 300 };
    switch (kind) {
      case 'arrow': o.leftOwner = true; this.arrows.push(o as Arrow); break;
      case 'thrown': this.thrown.push(o as Thrown); break;
      case 'spit': o.leftOwner = true; this.spits.push(o as Thrown); break;
      case 'fireball': o.leftOwner = true; this.fireballs.push(o as Fireball); break;
      case 'rocket': o.leftOwner = true; this.rockets.push(o as Rocket); break;
      case 'bullet': o.leftOwner = true; o.target = data.target === 'player' ? this.game.mobs.world.player : null; this.bullets.push(o as Bullet); break;
      // PrimedTnt.teleport: setUsedPortal
      case 'tnt': o.usedPortal = true; o.onGround = false; this.tnt.push(o as PrimedTnt); break;
    }
  }
  /** a mob that is gone no longer owns anything (its arrows can hit anybody from then on) */
  forget(m: Mob) { for (const a of this.arrows) if (a.owner === m) { a.owner = null; a.leftOwner = true; } for (const t of this.tnt) if (t.owner === m) t.owner = null; for (const b of this.fireballs) if (b.owner === m) b.dead = true; for (const u of this.bullets) if (u.owner === m) u.owner = null; for (const r of this.rockets) if (r.owner === m) { r.owner = null; r.leftOwner = true; } }
  save(): unknown {
    return {
      a: this.arrows.filter((a) => !a.dead).map((a) => ({ p: [a.x, a.y, a.z], v: [a.vx, a.vy, a.vz], r: [a.yRot, a.xRot], g: a.inGround, l: a.life, d: a.baseDamage, c: a.crit, k: a.pickup, i: a.item, f: a.fireTicks, s: a.lastState, o: a.owner === 'player' ? 1 : 0, h: a.hitSound, pt: a.potion, pl: a.pierce, tr: a.trident ? { s: a.trident.stack, d: a.trident.dealt ? 1 : 0 } : undefined })),
      t: this.tnt.filter((t) => !t.dead).map((t) => ({ p: [t.x, t.y, t.z], v: [t.vx, t.vy, t.vz], f: t.fuse, o: t.owner === 'player' ? 1 : 0, u: t.usedPortal ? 1 : undefined })),
      b: this.fireballs.filter((b) => !b.dead).map((b) => ({ p: [b.x, b.y, b.z], v: [b.vx, b.vy, b.vz], s: b.small ? 1 : 0, e: b.power, a: b.accel, o: b.owner === 'player' ? 1 : 0, d: b.dragon ? 1 : undefined, w: b.wind ? (b.breeze ? 2 : 1) : undefined, k: b.skull ? (b.skull.dangerous ? 2 : 1) : undefined })),
      // FireworkRocketEntity.addAdditionalSaveData: Life, LifeTime, FireworksItem, ShotAtAngle
      r: this.rockets.filter((r) => !r.dead).map((r) => ({ p: [r.x, r.y, r.z], v: [r.vx, r.vy, r.vz], l: r.life, t: r.lifetime, i: r.item, a: r.angled ? 1 : 0, o: r.owner === 'player' ? 1 : 0, s: r.attached ? 1 : undefined })),
      // ShulkerBullet.addAdditionalSaveData: Target (the player, here), Dir, Steps, TXD, TYD, TZD
      u: this.bullets.filter((u) => !u.dead).map((u) => ({ p: [u.x, u.y, u.z], v: [u.vx, u.vy, u.vz], t: u.target?.isPlayer ? 1 : 0, d: u.dir, s: u.steps, w: [u.tdx, u.tdy, u.tdz] })),
    };
  }
  load(o: any) {
    this.clear(); if (!o || typeof o !== 'object') return;
    for (const s of Array.isArray(o.a) ? o.a : []) {
      if (!Array.isArray(s.p) || !Array.isArray(s.v)) continue;
      const a = this.newArrow(s.p[0], s.p[1], s.p[2], s.o ? 'player' : null, typeof s.i === 'string' ? s.i : 'arrow', s.k ?? 0);
      a.vx = s.v[0]; a.vy = s.v[1]; a.vz = s.v[2]; a.yRot = a.yRotO = s.r?.[0] ?? 0; a.xRot = a.xRotO = s.r?.[1] ?? 0; a.inGround = !!s.g; a.life = s.l ?? 0; a.baseDamage = s.d ?? 2; a.crit = !!s.c; a.fireTicks = s.f ?? 0; a.lastState = s.s ?? 0; if (typeof s.h === 'string') a.hitSound = s.h; if (typeof s.pt === 'string') a.potion = s.pt; if (s.pl > 0) a.pierce = s.pl;
      a.leftOwner = true; a.tickCount = 20;
      // ThrownTrident.readAdditionalSaveData: DealtDamage, and the loyalty again from the item
      if (s.tr?.s && typeof s.tr.s.id === 'string') { const sv = this.game.survival; a.trident = { stack: s.tr.s, loyalty: Math.min(Math.max(Math.trunc(sv.ench.modify(s.tr.s, 'trident_return_acceleration', 0, {}, sv.erand)), 0), 127), dealt: !!s.tr.d, returning: false, ret: 0 }; }
    }
    for (const s of Array.isArray(o.b) ? o.b : []) {
      if (!Array.isArray(s.p) || !Array.isArray(s.v)) continue;
      this.fireballs.push({ id: this.nextId++, x: s.p[0], y: s.p[1], z: s.p[2], ox: s.p[0], oy: s.p[1], oz: s.p[2], vx: s.v[0], vy: s.v[1], vz: s.v[2], small: !!s.s, power: s.e ?? 1, accel: s.a ?? 0.1, owner: s.o ? 'player' : null, leftOwner: true, dead: false, tickCount: 20, dragon: !!s.d, wind: !!s.w, breeze: s.w === 2 ? true : undefined, skull: s.k ? { dangerous: s.k === 2, yRot: 0, xRot: 0, yRotO: 0, xRotO: 0 } : undefined });
    }
    for (const s of Array.isArray(o.r) ? o.r : []) {
      if (!Array.isArray(s.p) || !Array.isArray(s.v) || !s.i || typeof s.i.id !== 'string') continue;
      const r = this.newRocket(s.p[0], s.p[1], s.p[2], s.i, s.o ? 'player' : null, !!s.a);
      r.vx = s.v[0]; r.vy = s.v[1]; r.vz = s.v[2]; r.life = s.l ?? 0; r.lifetime = s.t ?? 0; r.leftOwner = true; r.tickCount = 20; if (s.s) r.attached = true;
      r.yRot = r.yRotO = f(Math.atan2(r.vx, r.vz) * RAD); r.xRot = r.xRotO = f(Math.atan2(r.vy, Math.hypot(r.vx, r.vz)) * RAD);
    }
    for (const s of Array.isArray(o.u) ? o.u : []) {
      if (!Array.isArray(s.p) || !Array.isArray(s.v)) continue;
      this.bullets.push({ id: this.nextId++, x: s.p[0], y: s.p[1], z: s.p[2], ox: s.p[0], oy: s.p[1], oz: s.p[2], vx: s.v[0], vy: s.v[1], vz: s.v[2], yRot: 0, xRot: 0, yRotO: 0, xRotO: 0, owner: null, target: s.t ? this.game.mobs.world.player : null, leftOwner: true, dead: false, tickCount: 20, dir: s.d ?? -1, steps: s.s ?? 0, tdx: s.w?.[0] ?? 0, tdy: s.w?.[1] ?? 0, tdz: s.w?.[2] ?? 0 });
    }
    for (const s of Array.isArray(o.t) ? o.t : []) {
      if (!Array.isArray(s.p) || !Array.isArray(s.v)) continue;
      this.tnt.push({ id: this.nextId++, x: s.p[0], y: s.p[1], z: s.p[2], ox: s.p[0], oy: s.p[1], oz: s.p[2], vx: s.v[0], vy: s.v[1], vz: s.v[2], fuse: s.f ?? 80, owner: s.o ? 'player' : null, onGround: false, dead: false, ...(s.u ? { usedPortal: true } : {}) });
    }
  }
}
