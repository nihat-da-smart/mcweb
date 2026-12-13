// SummonCommand for the kinds that are neither mobs, vehicles nor displays: projectiles of every kind, falling blocks, area
// effect clouds, evoker fangs, what hangs on walls, leash knots and ominous item spawners. Each is made as
// EntityType.loadEntityRecursive makes it: the defaults of its constructor, then its data (Entity.load: motion, rotation and
// the fields of its kind), and put where the command says.
import type { Game } from '../../engine/game';
import type { ItemStack } from '../items';
import type { Mob } from '../mobs/entity';
import type { Owner } from '../projectiles';
import { Knot } from '../mobs/leash';
import { EvokerFangs } from '../mobs/illager';
import { potionEffects } from '../effects';
import { type Compound, type Tag, getList, getNum, getBool, getInt, getShort, getFloat, getDouble, getString, getCompound, isNumeric, doubleValue, byteValue } from './tag';
import { stackOf } from './itemnbt';
import { uuidOfTag } from './entitydata';

const f = Math.fround;
const RAD = 180 / Math.PI;
/** the kinds handled here */
export const OTHER_SUMMONABLE = ['area_effect_cloud', 'arrow', 'spectral_arrow', 'trident', 'snowball', 'ice_ball', 'egg', 'ender_pearl', 'experience_bottle', 'splash_potion', 'lingering_potion', 'llama_spit', 'fireball', 'small_fireball', 'dragon_fireball', 'wither_skull', 'wind_charge', 'breeze_wind_charge', 'firework_rocket', 'shulker_bullet', 'eye_of_ender', 'evoker_fangs', 'falling_block', 'item_frame', 'glow_item_frame', 'painting', 'leash_knot', 'ominous_item_spawner'];
/** Direction by its 3D value (down, up, north, south, west, east) and by its 2D value (south, west, north, east) */
const FROM_2D = [3, 4, 2, 5];

/** the summoned thing, made from the data (`tag`, null for none) at a position; null when it cannot be (no such kind here) */
export function summonOther(g: Game, type: string, x: number, y: number, z: number, tag: Compound | null): object | null {
  const t = tag ?? ({ t: 'compound', v: new Map() } as Compound);
  const num = (l: Tag[] | undefined, i: number) => { const v = l?.[i]; return isNumeric(v) ? doubleValue(v) : 0; };
  const mo = getList(t, 'Motion'), ro = getList(t, 'Rotation');
  // (Entity.load: a motion over ten a tick in any direction is none)
  const lim = (v: number) => (Math.abs(v) > 10 ? 0 : v);
  const vx = lim(num(mo, 0)), vy = lim(num(mo, 1)), vz = lim(num(mo, 2)), yaw = f(num(ro, 0)), pitch = f(num(ro, 1));
  // Projectile.readAdditionalSaveData: the owner, when it is the player (or a mob that keeps that uuid)
  const ownerOf = (): Owner => {
    const u = uuidOfTag(t.v.get('Owner')); if (!u) return null;
    if (u === g.cmdEntities.player().uuid) return 'player';
    return (g.mobs.list.find((m) => !m.removed && g.cmdEntities.mob(m).uuid === u) as Mob | undefined) ?? null;
  };
  const item = (k: string): ItemStack | null => stackOf(t.v.get(k), (id) => !!g.assets.items?.[id]);
  const pr = g.projectiles;
  switch (type) {
    case 'arrow': case 'spectral_arrow': case 'trident': {
      // AbstractArrow.readAdditionalSaveData: who may pick it up (nobody when the data does not say), its damage, the rest
      const pickup = getNum(t, 'pickup') ? byteValue(getNum(t, 'pickup')!) : 0;
      const st = item('item');
      const a = type === 'trident' ? pr.newTrident(x, y, z, ownerOf(), st ?? { id: 'trident', count: 1 }, pickup) : pr.newArrow(x, y, z, ownerOf(), type, pickup);
      a.vx = vx; a.vy = vy; a.vz = vz; a.yRot = a.yRotO = yaw; a.xRot = a.xRotO = pitch;
      a.baseDamage = getDouble(t, 'damage', 2); a.crit = getBool(t, 'crit', false); a.life = getShort(t, 'life', 0); a.shake = getNum(t, 'shake') ? byteValue(getNum(t, 'shake')!) : 0;
      a.inGround = getBool(t, 'inGround', false); const pierce = getNum(t, 'PierceLevel'); if (pierce) a.pierce = byteValue(pierce);
      if (st && type !== 'trident') { a.item = st.id; if (st.potion) { a.potion = st.potion; a.effects = potionEffects(st.potion).map(([id, dur, amp]) => ({ id, dur: Math.max(1, Math.trunc(dur / 8)), amp })); } }
      const weapon = item('weapon'); if (weapon) a.weapon = weapon;
      if (a.trident) a.trident.dealt = getBool(t, 'DealtDamage', false);
      return a;
    }
    case 'snowball': case 'ice_ball': case 'egg': case 'ender_pearl': case 'experience_bottle': case 'splash_potion': case 'lingering_potion': case 'llama_spit': {
      // ThrowableItemProjectile: the item it is (its own kind's when the data has none)
      const st = item('Item'), own = type === 'llama_spit' ? 'llama_spit' : st && (type === 'egg' ? st.id.endsWith('egg') : true) ? st.id : type;
      const th = { id: pr.nextId++, x, y, z, ox: x, oy: y, oz: z, vx, vy, vz, item: own, potion: st?.potion ?? '', owner: ownerOf(), leftOwner: true, dead: false, tickCount: 0 };
      (type === 'llama_spit' ? pr.spits : pr.thrown).push(th);
      return th;
    }
    case 'fireball': case 'small_fireball': case 'dragon_fireball': case 'wither_skull': case 'wind_charge': case 'breeze_wind_charge': {
      // AbstractHurtingProjectile: still unless it has motion, speeding up along it by its acceleration power (none for a wind charge)
      const b = pr.shootFireball(ownerOf(), x, y, z, 0, 0, 0, type === 'small_fireball');
      b.vx = vx; b.vy = vy; b.vz = vz;
      const wind = type === 'wind_charge' || type === 'breeze_wind_charge';
      b.accel = getDouble(t, 'acceleration_power', wind ? 0 : 0.1);
      if (type === 'fireball') b.power = getNum(t, 'ExplosionPower') ? byteValue(getNum(t, 'ExplosionPower')!) : 1;
      if (type === 'dragon_fireball') b.dragon = true;
      if (type === 'wither_skull') b.skull = { dangerous: getBool(t, 'dangerous', false), yRot: yaw, xRot: pitch, yRotO: yaw, xRotO: pitch };
      if (wind) { b.wind = true; b.power = type === 'breeze_wind_charge' ? 3 : 1.2; if (type === 'breeze_wind_charge') b.breeze = true; b.leftOwner = true; }
      return b;
    }
    case 'firework_rocket': {
      // FireworkRocketEntity: its life so far and how long it lasts (no time at all unless the data says: it goes off at once)
      const st = item('FireworksItem') ?? { id: 'firework_rocket', count: 1 };
      const r = pr.newRocket(x, y, z, st, ownerOf(), getBool(t, 'ShotAtAngle', false));
      r.vx = vx; r.vy = vy; r.vz = vz; r.yRot = r.yRotO = yaw; r.xRot = r.xRotO = pitch;
      r.life = getInt(t, 'Life', 0); r.lifetime = getInt(t, 'LifeTime', 0); r.leftOwner = true;
      return r;
    }
    case 'shulker_bullet': {
      // ShulkerBullet.readAdditionalSaveData: its steps and the motion it wants (with no target it falls)
      const u = { id: pr.nextId++, x, y, z, ox: x, oy: y, oz: z, vx, vy, vz, yRot: yaw, xRot: pitch, yRotO: yaw, xRotO: pitch, owner: null, target: null, leftOwner: true, dead: false, tickCount: 0, dir: -1, steps: getInt(t, 'Steps', 0), tdx: getDouble(t, 'TXD', 0), tdy: getDouble(t, 'TYD', 0), tdz: getDouble(t, 'TZD', 0) };
      const dir = getNum(t, 'Dir'); if (dir) u.dir = byteValue(dir);
      pr.bullets.push(u);
      return u;
    }
    case 'eye_of_ender': {
      pr.throwEye(item('Item') ?? { id: 'ender_eye', count: 1 }, x, y, z, x, y, z);
      const e = pr.eyes[pr.eyes.length - 1]; e.vx = vx; e.vy = vy; e.vz = vz;
      return e;
    }
    case 'area_effect_cloud': {
      // AreaEffectCloud: a radius of three for half a minute after a second's wait, the effects of its potion contents
      const pc = getCompound(t, 'potion_contents'), potion = (getString(pc, 'potion') ?? '').replace(/^minecraft:/, '');
      const custom = (getList(pc, 'custom_effects') ?? []).flatMap((e): [string, number, number][] => (e.t === 'compound' && getString(e, 'id') ? [[getString(e, 'id')!.replace(/^minecraft:/, ''), getInt(e, 'duration', 0), getInt(e, 'amplifier', 0)]] : []));
      const c = {
        id: pr.nextId++, x, y, z, radius: getFloat(t, 'Radius', 3), potion, color: getInt(pc, 'custom_color', -1), tickCount: 0, dead: false, owner: ownerOf(), victims: new Map(),
        wait: getInt(t, 'WaitTime', 20), duration: getInt(t, 'Duration', 600), perTick: getFloat(t, 'RadiusPerTick', 0), onUse: getFloat(t, 'RadiusOnUse', 0), scale: getFloat(t, 'potion_duration_scale', 1),
        effects: [...potionEffects(potion), ...custom],
      };
      pr.clouds.push(c);
      return c;
    }
    case 'evoker_fangs': {
      const fangs = new EvokerFangs(x, y, z, yaw, getInt(t, 'Warmup', 0), null, g.mobs.world);
      g.mobs.fangs.push(fangs);
      return fangs;
    }
    case 'falling_block': {
      // FallingBlockEntity: sand unless the data names a block; it falls from where it is summoned
      const bs = getCompound(t, 'BlockState') ?? getCompound(t, 'block_state'), name = bs ? getString(bs, 'Name') : undefined;
      let s = name && g.blocks.has(name) ? g.blocks.id(name.replace(/^minecraft:/, '')) : g.blocks.id('sand');
      const props = getCompound(bs, 'Properties'); if (props) for (const [k, v] of props.v) if (v.t === 'string') { const n = g.blocks.with(s, k, v.v); if (n >= 0) s = n; }
      const e = { x, y, z, ox: x, oy: y, oz: z, vx, vy, vz, state: s, time: getInt(t, 'Time', 0), onGround: false, dead: false, cancelDrop: getBool(t, 'CancelDrop', false),
        hurt: getBool(t, 'HurtEntities', false) ? { perBlock: getFloat(t, 'FallHurtAmount', 0), max: getInt(t, 'FallHurtMax', 40), type: 'falling_block' } : undefined };
      g.sim.entities.push(e);
      return e;
    }
    case 'item_frame': case 'glow_item_frame': {
      // HangingEntity: in the block it is summoned in, facing south unless the data says another way
      const facing = getNum(t, 'Facing'), dir = facing ? Math.max(0, Math.min(5, byteValue(facing))) : 3;
      const fr = g.itemFrames.make(Math.floor(x), Math.floor(y), Math.floor(z), dir, type === 'glow_item_frame');
      fr.item = item('Item'); fr.rotation = getNum(t, 'ItemRotation') ? byteValue(getNum(t, 'ItemRotation')!) & 7 : 0;
      fr.dropChance = getFloat(t, 'ItemDropChance', 1); fr.invisible = getBool(t, 'Invisible', false); fr.fixed = getBool(t, 'Fixed', false);
      g.itemFrames.list.push(fr);
      return fr;
    }
    case 'painting': {
      const facing = getNum(t, 'facing'), v = (getString(t, 'variant') ?? 'minecraft:kebab').replace(/^minecraft:/, '');
      const p = { id: g.paintings.nextId++, x: Math.floor(x), y: Math.floor(y), z: Math.floor(z), dir: FROM_2D[facing ? byteValue(facing) & 3 : 0], variant: g.survival.gameData.paintings?.[v] ? v : 'kebab', check: 0, removed: false };
      g.paintings.list.push(p);
      return p;
    }
    case 'leash_knot': {
      const k = new Knot(Math.floor(x), Math.floor(y), Math.floor(z));
      g.mobs.knots.push(k);
      return k;
    }
    case 'ominous_item_spawner': {
      // OminousItemSpawner: what it lets go of after three to six seconds (or when its data says)
      const sp = { x, y, z, item: item('item'), spawnAt: getInt(t, 'spawn_item_after_ticks', 60 + Math.floor(Math.random() * 61)), tickCount: 0, dead: false };
      g.trials.itemSpawners.push(sp);
      return sp;
    }
  }
  void RAD;
  return null;
}
