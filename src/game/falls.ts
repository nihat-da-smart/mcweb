// Block.fallOn: what the block a fall ends on makes of it, for the player and for mobs alike.
import type { Blocks } from '../shared/blocks';
import type { StateInfo } from '../shared/stateinfo';

export interface FallOn {
  /** the distance and damage multiplier LivingEntity.causeFallDamage is called with, and the kind of damage */
  dist: number; mult: number; type: 'fall' | 'stalagmite';
  /** HoneyBlock.fallOn: the slide sound and its particles first, and the block's fall sound once more if the fall hurts */
  honey: boolean;
}

/**
 * Block.fallOn and its overrides (SlimeBlock, HayBlock, HoneyBlock, PowderSnowBlock, PointedDripstoneBlock, IcicleBlock; farmland and
 * turtle eggs only add to the default, and their callers do that part). Null when the block takes the whole fall: powder
 * snow (whose fall sound `powderSnowSound` gives) and a slime block landed on while sneaking.
 */
export function fallOn(blocks: Blocks, info: StateInfo, state: number, dist: number, suppressingBounce: boolean): FallOn | null {
  const name = blocks.name(state);
  switch (name) {
    case 'slime_block': return suppressingBounce ? null : { dist, mult: 0, type: 'fall', honey: false };
    case 'hay_block': return { dist, mult: Math.fround(0.2), type: 'fall', honey: false };
    case 'honey_block': return { dist, mult: Math.fround(0.2), type: 'fall', honey: true };
    case 'powder_snow': return null;
    case 'pointed_dripstone': case 'icicle':
      // SpeleothemBlock.fallOnDamage (pointed dripstone and, 26.4, icicles): a stalagmite's tip: two and a half blocks more,
      // twice the damage
      if (blocks.get(state, 'vertical_direction') === 'up' && blocks.get(state, 'thickness') === 'tip') return { dist: dist + 2.5, mult: 2, type: 'stalagmite', honey: false };
      break;
  }
  return { dist: dist * (1 - info.fallReduction(name)), mult: 1, type: 'fall', honey: false };
}

/** PowderSnowBlock.fallOn: no harm, but a fall of four blocks or more still sounds (the big one from seven) */
export function powderSnowSound(dist: number, small: string, big: string): string | null { return dist < 4 ? null : dist < 7 ? small : big; }

/** Random.nextGaussian for what only shows (the client's randomness) */
export const gaussian = () => { let u = 0, v = 0; while (u === 0) u = Math.random(); while (v === 0) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

/** LivingEntity.calculateFallDamage: whole points past the safe distance, scaled */
export function fallDamage(dist: number, mult: number, safe = 3, attrMult = 1): number { return Math.floor((dist + 1.0e-6 - safe) * mult * attrMult); }

/**
 * LivingEntity.checkFallDamage: a hard landing throws up dust of the block landed on, more the harder it was, from the edge
 * of that block nearest the faller when it stands over another one. Calls `dust` for each particle with its place and speed.
 */
export function landingDust(x: number, y: number, z: number, dist: number, safe: number, bx: number, bz: number, dust: (x: number, y: number, z: number, xa: number, ya: number, za: number) => void, gauss: () => number) {
  const power = Math.max(0, Math.floor(dist + 1.0e-6 - safe));
  if (power <= 0) return;
  if (bx !== Math.floor(x) || bz !== Math.floor(z)) {
    const xd = x - bx - 0.5, zd = z - bz - 0.5, m = Math.max(Math.abs(xd), Math.abs(zd));
    x = bx + 0.5 + (xd / m) * 0.5; z = bz + 0.5 + (zd / m) * 0.5;
  }
  const scale = Math.min(Math.fround(0.2) + power / 15, 2.5), n = Math.trunc(150 * scale), sp = Math.fround(0.15);
  // ServerLevel.sendParticles with no spread: each particle at the point, with a gaussian speed
  for (let i = 0; i < n; i++) dust(x, y, z, gauss() * sp, gauss() * sp, gauss() * sp);
}

/** what the splash and the bounce need of the game */
export interface FxHost {
  blocks: Blocks;
  sounds: { play(event: string, volume?: number, pitch?: number, pos?: [number, number, number]): void };
  effects: { spawn(kind: string, x: number, y: number, z: number, xa?: number, ya?: number, za?: number): void };
  vibes: { post(event: string, x: number, y: number, z: number, src?: any, state?: number): void };
}

/**
 * Entity.doWaterSplashEffect: the sound of going into water (the high-speed one from a quarter volume on), bubbles and drops
 * around the spot, and GameEvent.SPLASH. `volMod` is a fifth for one that splashes by itself (0.9 when a rider steers it).
 */
export function splashEffect(g: FxHost, x: number, y: number, z: number, vx: number, vy: number, vz: number, width: number, volMod: number, splash: string, highSplash: string, src: unknown, surface = Math.floor(y) + 1) {
  const F2 = Math.fround(0.2), sp = Math.min(1, Math.fround(Math.fround(Math.sqrt(vx * vx * F2 + vy * vy + vz * vz * F2)) * Math.fround(volMod)));
  if (sp > 0) g.sounds.play(sp < 0.25 ? splash : highSplash, sp, 1 + (Math.random() - Math.random()) * 0.4, [x, y, z]);
  // (26.4: the drops come up at the surface of the water it went into: `surface`, the top of the last block of water the box
  // reaches, EntityFluidInteraction's tracker position)
  const yt = Math.fround(surface), n = Math.fround(1 + Math.fround(Math.fround(width) * 20));
  for (let i = 0; i < n; i++) g.effects.spawn('bubble', x + (Math.random() * 2 - 1) * width, yt, z + (Math.random() * 2 - 1) * width, vx, vy - Math.random() * F2, vz);
  for (let i = 0; i < n; i++) g.effects.spawn('splash', x + (Math.random() * 2 - 1) * width, yt, z + (Math.random() * 2 - 1) * width, vx, vy, vz);
  g.vibes.post('splash', x, y, z, src);
}

/** Block.bounceOn: of the blocks only a shelf mushroom answers a bounce, with a sound (not for a dropped item or lit TNT) */
export function bounceOn(g: FxHost, effect: number, x: number, y: number, z: number, sounds: boolean) {
  if (sounds && g.blocks.name(effect) === 'shelf_mushroom') g.sounds.play('block.shelf_mushroom.bounce', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
}

/**
 * Entity.restituteMovementAfterCollisions, the bounce off the ground: the new vertical speed of a landing at `vy` of which the
 * part `moved` was made before the ground stopped it, or null for no bounce. `rest` is the block's restitution (four fifths of
 * it for what is not alive), `grav` the effective gravity and `drag` the air drag of the one landing.
 */
export function bounceSpeed(vy: number, moved: number, rest: number, grav: number, drag: number): number | null {
  if (rest <= 0 || -vy <= grav) return null;
  const part = moved / vy;
  return (part * grav - vy) * (1 + part * (drag - 1)) * rest;
}
