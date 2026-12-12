// What a server's entity data means for the port's mobs: each synced field (by the class and field that define it,
// EntityDataAccessor) set where the port keeps that state for drawing, in the same form the port's own saves use
// (cmd/entitydata loadKind): names for variants and colours, flags on the mob's data.
import { PARROT_VARIANTS } from '../game/mobs/parrot';
import type { Mob } from '../game/mobs/entity';
import type { Mannequin } from '../game/mobs/mannequin';
import type { REntity, RemoteEntities } from './entities';
import type { Profile } from './entitydata';

const DYES = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
const AXOLOTL = ['lucy', 'wild', 'gold', 'cyan', 'blue'], PARROT = ['red_blue', 'blue', 'green', 'yellow_blue', 'gray'], LLAMA = ['creamy', 'white', 'brown', 'gray'];
const RABBIT: Record<number, string> = { 0: 'brown', 1: 'white', 2: 'black', 3: 'white_splotched', 4: 'gold', 5: 'salt', 99: 'evil' };
const HORSE_COLORS = ['white', 'creamy', 'chestnut', 'brown', 'black', 'gray', 'dark_brown'], HORSE_MARKINGS = ['none', 'white', 'white_field', 'white_dots', 'black_dots'];
const TROPICAL = ['kob', 'sunstreak', 'snooper', 'dasher', 'brinely', 'spotty', 'flopper', 'stripey', 'glitter', 'blockfish', 'betty', 'clayfish'];
const PANDA_GENES = ['normal', 'lazy', 'worried', 'playful', 'brown', 'weak', 'aggressive'];
const SALMON = ['small', 'medium', 'large'];
const MOOSHROOM = ['red', 'brown'];
const FOX = ['red', 'snow'];
/** Mannequin.VALID_POSES and the player's poses as a mannequin draws them */
const FIGURE_POSES = new Set(['standing', 'crouching', 'swimming', 'fall_flying', 'sleeping']);

const flag = (d: Record<string, unknown>, k: string, on: boolean) => { if (on) d[k] = true; else delete d[k]; };
const short_ = (s: string) => s.replace(/^minecraft:/, '');

/** one field of entity data (Class.FIELD) applied to a mob puppet */
export function applyMobData(ents: RemoteEntities, e: REntity, m: Mob, key: string, v: unknown) {
  const d = m.data, t = m.def.type, g = ents.s.g;
  switch (key) {
    // ---- Entity
    case 'Entity.DATA_SHARED_FLAGS_ID': {
      const f = v as number; m.remoteFlags = f;
      // (glowing: Entity.FLAG_GLOWING)
      flag(d, 'glowing', (f & 64) !== 0);
      return;
    }
    case 'Entity.DATA_CUSTOM_NAME': if (d.remotePlayer) return; if (v) d.customName = ents.s.text(v); else delete d.customName; return;
    case 'Entity.DATA_CUSTOM_NAME_VISIBLE': if (d.remotePlayer) return; flag(d, 'nameVisible', v === true); return;
    case 'Entity.DATA_SILENT': flag(d, 'silent', v === true); return;
    case 'Entity.DATA_NO_GRAVITY': flag(d, 'noGravity', v === true); return;
    case 'Entity.DATA_POSE': {
      const p = v as string;
      d.entityPose = p === 'standing' ? undefined : p;
      if (t === 'mannequin') (m as unknown as Mannequin).poseName = FIGURE_POSES.has(p) ? p : 'standing';
      else if (t === 'frog') d.pose = p === 'standing' ? undefined : p;
      else if (t === 'breeze') (m as unknown as { setPose(p: string): void }).setPose(p);
      return;
    }
    case 'Entity.DATA_TICKS_FROZEN': (m as { ticksFrozen?: number }).ticksFrozen = v as number; return;
    case 'Entity.DATA_AIR_SUPPLY_ID': m.airSupply = v as number; return;
    // ---- LivingEntity
    case 'LivingEntity.DATA_LIVING_ENTITY_FLAGS': {
      // using an item (a drawn bow, a raised shield), which hand, a riptide spin
      const f = v as number;
      if (f & 1) { if (m.useTicks < 0) m.useTicks = 0; } else m.useTicks = -1;
      flag(d, 'usingOffhand', (f & 2) !== 0); flag(d, 'spinAttack', (f & 4) !== 0);
      return;
    }
    case 'LivingEntity.DATA_HEALTH_ID': {
      const h = v as number;
      if (h > 0 && m.health <= 0) m.deathTime = 0;
      m.health = h;
      return;
    }
    case 'LivingEntity.DATA_EFFECT_PARTICLES': d.effectParticles = v; return;
    case 'LivingEntity.DATA_ARROW_COUNT_ID': d.arrows = (v as number) || undefined; return;
    case 'LivingEntity.DATA_STINGER_COUNT_ID': d.stingers = (v as number) || undefined; return;
    case 'LivingEntity.SLEEPING_POS_ID': {
      const p = v as [number, number, number] | null;
      if (p) { d.bed = p; d.bedFacing = g.blocks.get(g.world.getState(p[0], p[1], p[2]), 'facing'); }
      else { delete d.bed; delete d.bedFacing; }
      return;
    }
    // ---- Mob
    case 'Mob.DATA_MOB_FLAGS_ID': { const f = v as number; flag(d, 'noAi', (f & 1) !== 0); flag(d, 'leftHanded', (f & 2) !== 0); m.aggressive = (f & 4) !== 0; return; }
    // ---- the young
    case 'AgeableMob.DATA_BABY_ID': case 'Zombie.DATA_BABY_ID': case 'Piglin.DATA_BABY_ID': case 'Zoglin.DATA_BABY_ID':
      m.age = v === true ? -24000 : 0; return;
    case 'AgeableMob.AGE_LOCKED': case 'Tadpole.AGE_LOCKED': flag(d, 'ageLocked', v === true); return;
    // ---- the player's body (Avatar, Mannequin)
    case 'Avatar.DATA_PLAYER_MODE_CUSTOMISATION': if (t === 'mannequin') (m as unknown as Mannequin).parts = v as number; return;
    case 'Avatar.DATA_PLAYER_MAIN_HAND': if (t === 'mannequin') (m as unknown as Mannequin).leftMain = v === 0; return;
    case 'Mannequin.DATA_PROFILE': if (!d.remotePlayer) ents.profileSkin(m, v as Profile); return;
    case 'Mannequin.DATA_IMMOVABLE': (m as unknown as Mannequin).immovable = v === true; return;
    case 'Mannequin.DATA_DESCRIPTION': { const man = m as unknown as Mannequin; if (d.remotePlayer) return; man.description = v ? undefined : null; man.descriptionText = v ? ents.s.text(v) : undefined; return; }
    // ---- the kinds
    case 'Sheep.DATA_WOOL_ID': { const b = v as number; d.color = DYES[b & 15]; flag(d, 'sheared', (b & 16) !== 0); return; }
    case 'Cat.DATA_VARIANT_ID': case 'Wolf.DATA_VARIANT_ID': case 'Cow.DATA_VARIANT_ID': case 'Pig.DATA_VARIANT_ID': case 'Chicken.DATA_VARIANT_ID':
    case 'Frog.DATA_VARIANT_ID': case 'ZombieNautilus.DATA_VARIANT_ID':
      d.variant = short_(v as string); return;
    case 'Cat.DATA_SOUND_VARIANT_ID': d.voice = short_(v as string); return;
    case 'Wolf.DATA_SOUND_VARIANT_ID': case 'Cow.DATA_SOUND_VARIANT_ID': case 'Pig.DATA_SOUND_VARIANT_ID': case 'Chicken.DATA_SOUND_VARIANT_ID': d.sound = short_(v as string); return;
    case 'Cat.DATA_COLLAR_COLOR': case 'Wolf.DATA_COLLAR_COLOR': d.collar = DYES[v as number] ?? 'red'; return;
    case 'Cat.IS_LYING': flag(d, 'lying', v === true); return;
    case 'Cat.RELAX_STATE_ONE': flag(d, 'relaxed', v === true); return;
    // (in the sitting pose 1, tame 4: the port keeps the pose as data.pose)
    case 'TamableAnimal.DATA_FLAGS_ID': { const f = v as number; flag(d, 'pose', (f & 1) !== 0); flag(d, 'sitting', (f & 1) !== 0); flag(d, 'tame', (f & 4) !== 0); return; }
    case 'Wolf.DATA_ANGER_END_TIME': case 'Bee.DATA_ANGER_END_TIME': d.angerEnd = (v as number) > 0 ? (v as number) : undefined; return;
    case 'Wolf.DATA_INTERESTED_ID': flag(d, 'interested', v === true); return;
    case 'Fox.DATA_TYPE_ID': d.variant = FOX[v as number] ?? 'red'; return;
    case 'Fox.DATA_FLAGS_ID': {
      const f = v as number;
      flag(d, 'sitting', (f & 1) !== 0); flag(d, 'crouching', (f & 4) !== 0); flag(d, 'interested', (f & 8) !== 0); flag(d, 'pouncing', (f & 16) !== 0);
      flag(d, 'sleeping', (f & 32) !== 0); flag(d, 'faceplanted', (f & 64) !== 0); flag(d, 'defending', (f & 128) !== 0);
      return;
    }
    case 'Rabbit.DATA_TYPE_ID': d.variant = RABBIT[v as number] ?? 'brown'; return;
    case 'Parrot.DATA_VARIANT_ID': d.variant = PARROT[v as number] ?? 'red_blue'; return;
    case 'Axolotl.DATA_VARIANT_ID': d.variant = AXOLOTL[v as number] ?? 'lucy'; return;
    case 'Axolotl.DATA_PLAYING_DEAD': flag(d, 'playingDead', v === true); return;
    case 'Llama.DATA_VARIANT_ID': d.coat = LLAMA[v as number] ?? 'creamy'; return;
    case 'Llama.DATA_STRENGTH_ID': d.strength = v as number; return;
    case 'Horse.DATA_ID_TYPE_VARIANT': { const n = v as number; d.coat = HORSE_COLORS[(n & 255) % 7]; d.markings = HORSE_MARKINGS[((n >> 8) & 255) % 5]; return; }
    case 'AbstractHorse.DATA_ID_FLAGS': {
      // tame 2, saddled (old) 4, bred 8, eating 16, standing 32, open mouth 64
      const f = v as number; flag(d, 'tame', (f & 2) !== 0); flag(d, 'eating', (f & 16) !== 0); flag(d, 'standing', (f & 32) !== 0); flag(d, 'mouthOpen', (f & 64) !== 0);
      return;
    }
    case 'AbstractChestedHorse.DATA_ID_CHEST': flag(d, 'chest', v === true); return;
    case 'MushroomCow.DATA_TYPE': d.variant = MOOSHROOM[v as number] ?? 'red'; return;
    case 'Salmon.DATA_TYPE': d.variant = SALMON[v as number] ?? 'medium'; return;
    case 'TropicalFish.DATA_ID_TYPE_VARIANT': {
      const n = v as number, size = n & 255, idx = (n >> 8) & 255;
      d.pattern = TROPICAL[(size ? 6 : 0) + Math.min(idx, 5)] ?? 'kob'; d.base = DYES[(n >> 16) & 15] ?? 'white'; d.patternColor = DYES[(n >> 24) & 15] ?? 'white';
      return;
    }
    case 'Pufferfish.PUFF_STATE': d.puff = v as number; return;
    case 'Villager.DATA_VILLAGER_DATA': case 'ZombieVillager.DATA_VILLAGER_DATA': {
      const vd = v as { type: string; profession: string; level: number };
      d.vtype = short_(vd.type); d.prof = short_(vd.profession); d.vlevel = vd.level;
      return;
    }
    case 'ZombieVillager.DATA_CONVERTING_ID': if (v === true) d.cure = d.cure ?? 1; else delete d.cure; return;
    case 'Zombie.DATA_DROWNED_CONVERSION_ID': if (v === true) d.convert = d.convert ?? 1; else delete d.convert; return;
    case 'Skeleton.DATA_STRAY_CONVERSION_ID': if (v === true) d.freezeConvert = d.freezeConvert ?? 1; else delete d.freezeConvert; return;
    case 'AbstractCubeMob.ID_SIZE': {
      const n = v as number; (m as unknown as { setSize?: (n: number, heal: boolean) => void }).setSize?.(n, false); d.size = n;
      return;
    }
    case 'Phantom.ID_SIZE': d.size = v as number; return;
    case 'Creeper.DATA_SWELL_DIR': d.swellDir = v as number; return;
    case 'Creeper.DATA_IS_POWERED': flag(d, 'powered', v === true); return;
    case 'Creeper.DATA_IS_IGNITED': flag(d, 'ignited', v === true); return;
    case 'Enderman.DATA_CARRY_STATE': { const s = v as number | null; if (s) d.carried = g.blocks.name(s); else delete d.carried; return; }
    case 'Enderman.DATA_CREEPY': (m as unknown as { creepy: boolean }).creepy = v === true; return;
    case 'Enderman.DATA_STARED_AT': (m as unknown as { staredAt: boolean }).staredAt = v === true; return;
    case 'SnowGolem.DATA_PUMPKIN_ID': d.pumpkin = ((v as number) & 16) !== 0; return;
    case 'IronGolem.DATA_FLAGS_ID': flag(d, 'playerCreated', ((v as number) & 1) !== 0); return;
    case 'Shulker.DATA_ATTACH_FACE_ID': d.face = v as number; return;
    case 'Shulker.DATA_PEEK_ID': d.peek = (v as number) & 255; return;
    case 'Shulker.DATA_COLOR_ID': { const c = (v as number) & 255; if (c >= 16) delete d.color; else d.color = DYES[c]; return; }
    case 'Goat.DATA_IS_SCREAMING_GOAT': flag(d, 'screaming', v === true); return;
    case 'Goat.DATA_HAS_LEFT_HORN': d.leftHorn = v === true; return;
    case 'Goat.DATA_HAS_RIGHT_HORN': d.rightHorn = v === true; return;
    case 'Panda.MAIN_GENE_ID': d.mainGene = PANDA_GENES[v as number] ?? 'normal'; return;
    case 'Panda.HIDDEN_GENE_ID': d.hiddenGene = PANDA_GENES[v as number] ?? 'normal'; return;
    case 'Bee.DATA_FLAGS_ID': { const f = v as number; flag(d, 'rolling', (f & 2) !== 0); flag(d, 'stung', (f & 4) !== 0); flag(d, 'nectar', (f & 8) !== 0); return; }
    case 'Bat.DATA_ID_FLAGS': flag(d, 'resting', ((v as number) & 1) !== 0); return;
    case 'Blaze.DATA_FLAGS_ID': if ((v as number) & 1) m.remoteFlags |= 1; return;
    case 'Spider.DATA_FLAGS_ID': m.climbing = ((v as number) & 1) !== 0; return;
    case 'Vex.DATA_FLAGS_ID': flag(d, 'charging', ((v as number) & 1) !== 0); return;
    case 'Ghast.DATA_IS_CHARGING': flag(d, 'charging', v === true); return;
    case 'Guardian.DATA_ID_MOVING': flag(d, 'moving', v === true); return;
    case 'Guardian.DATA_ID_ATTACK_TARGET': d.beamTarget = (v as number) || undefined; return;
    case 'Witch.DATA_USING_ITEM': flag(d, 'drinking', v === true); return;
    case 'Raider.IS_CELEBRATING': flag(d, 'celebrating', v === true); return;
    case 'SpellcasterIllager.DATA_SPELL_CASTING_ID': d.spell = (v as number) || undefined; return;
    case 'Pillager.IS_CHARGING_CROSSBOW': case 'Piglin.DATA_IS_CHARGING_CROSSBOW': flag(d, 'chargingCrossbow', v === true); return;
    case 'Piglin.DATA_IS_DANCING': flag(d, 'dancing', v === true); return;
    case 'AbstractPiglin.DATA_IMMUNE_TO_ZOMBIFICATION': case 'Hoglin.DATA_IMMUNE_TO_ZOMBIFICATION': flag(d, 'immune', v === true); return;
    case 'PolarBear.DATA_STANDING_ID': flag(d, 'standing', v === true); return;
    case 'Strider.DATA_SUFFOCATING': flag(d, 'cold', v === true); return;
    case 'Strider.DATA_BOOST_TIME': case 'Pig.DATA_BOOST_TIME': d.boostTime = (v as number) || undefined; return;
    case 'Turtle.HAS_EGG': flag(d, 'egg', v === true); return;
    case 'Turtle.LAYING_EGG': flag(d, 'laying', v === true); return;
    case 'Dolphin.GOT_FISH': flag(d, 'gotFish', v === true); return;
    case 'Dolphin.MOISTNESS_LEVEL': d.moisture = v as number; return;
    case 'GlowSquid.DATA_DARK_TICKS_REMAINING': d.dark = (v as number) || undefined; return;
    case 'Sniffer.DATA_STATE': d.state = v; return;
    case 'Armadillo.ARMADILLO_STATE': d.state = v; return;
    case 'Camel.DASH': flag(d, 'dashing', v === true); return;
    case 'Camel.LAST_POSE_CHANGE_TICK': d.poseTick = v as number; return;
    case 'CopperGolem.DATA_WEATHER_STATE': (m as unknown as { weather: number }).weather = Math.max(0, ['unaffected', 'exposed', 'weathered', 'oxidized'].indexOf(v as string)); return;
    case 'CopperGolem.COPPER_GOLEM_STATE': d.golemState = v; return;
    case 'Creaking.IS_ACTIVE': flag(d, 'active', v === true); return;
    case 'Creaking.IS_TEARING_DOWN': flag(d, 'tearingDown', v === true); return;
    case 'Creaking.CAN_MOVE': flag(d, 'canMove', v === true); return;
    case 'Allay.DATA_DANCING': flag(d, 'dancing', v === true); return;
    case 'Warden.CLIENT_ANGER_LEVEL': d.anger = v as number; return;
    case 'WitherBoss.DATA_ID_INV': d.invul = (v as number) || undefined; return;
    case 'EnderDragon.DATA_PHASE': d.phase = v as number; return;
    case 'Bogged.DATA_SHEARED': flag(d, 'sheared', v === true); return;
    case 'Ocelot.DATA_TRUSTING': flag(d, 'trusting', v === true); return;
    case 'HappyGhast.STAYS_STILL': flag(d, 'staysStill', v === true); return;
    case 'HappyGhast.IS_LEASH_HOLDER': flag(d, 'leashHolder', v === true); return;
    case 'AbstractNautilus.DASH': flag(d, 'dashing', v === true); return;
    case 'Frog.DATA_TONGUE_TARGET_ID': d.tongueTarget = v ?? undefined; return;
    case 'AbstractFish.FROM_BUCKET': case 'Axolotl.FROM_BUCKET': flag(d, 'fromBucket', v === true); return;
    // ---- the armor stand
    case 'ArmorStand.DATA_CLIENT_FLAGS': {
      const f = v as number; flag(d, 'small', (f & 1) !== 0); flag(d, 'showArms', (f & 4) !== 0); flag(d, 'noBasePlate', (f & 8) !== 0); flag(d, 'marker', (f & 16) !== 0);
      return;
    }
    case 'ArmorStand.DATA_HEAD_POSE': case 'ArmorStand.DATA_BODY_POSE': case 'ArmorStand.DATA_LEFT_ARM_POSE': case 'ArmorStand.DATA_RIGHT_ARM_POSE':
    case 'ArmorStand.DATA_LEFT_LEG_POSE': case 'ArmorStand.DATA_RIGHT_LEG_POSE': {
      const part = { 'ArmorStand.DATA_HEAD_POSE': 'head', 'ArmorStand.DATA_BODY_POSE': 'body', 'ArmorStand.DATA_LEFT_ARM_POSE': 'left_arm', 'ArmorStand.DATA_RIGHT_ARM_POSE': 'right_arm', 'ArmorStand.DATA_LEFT_LEG_POSE': 'left_leg', 'ArmorStand.DATA_RIGHT_LEG_POSE': 'right_leg' }[key]!;
      const pose = (d.pose && typeof d.pose === 'object' ? d.pose : (d.pose = {})) as Record<string, number[]>;
      pose[part] = v as number[];
      return;
    }
    // ---- the player
    // (the parrots on the shoulders: their variants, which ParrotOnShoulderLayer draws)
    case 'Player.DATA_SHOULDER_PARROT_LEFT': case 'Player.DATA_SHOULDER_PARROT_RIGHT': {
      const sh = (Array.isArray(d.shoulder) ? d.shoulder : (d.shoulder = [null, null])) as (string | null)[];
      sh[key.endsWith('LEFT') ? 0 : 1] = typeof v === 'number' ? PARROT_VARIANTS[v] ?? 'red_blue' : null;
      return;
    }
  }
  void e; void t;
}
