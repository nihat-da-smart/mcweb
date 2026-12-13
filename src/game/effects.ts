// Status effects (MobEffect, MobEffectInstance, LivingEntity.tickEffects) for the player and the mobs, and the potions
// (Potions) that carry them.
import type { HurtSource } from './mobs/entity';

/** MobEffects: colour and category (1 beneficial, 0 neutral, -1 harmful) of every effect */
export const EFFECTS: Record<string, { color: number; cat: number }> = {
  speed: { color: 3402751, cat: 1 }, slowness: { color: 9154528, cat: -1 }, haste: { color: 14270531, cat: 1 }, mining_fatigue: { color: 4866583, cat: -1 },
  strength: { color: 16762624, cat: 1 }, instant_health: { color: 16262179, cat: 1 }, instant_damage: { color: 11101546, cat: -1 }, jump_boost: { color: 16646020, cat: 1 },
  nausea: { color: 5578058, cat: -1 }, regeneration: { color: 13458603, cat: 1 }, resistance: { color: 9520880, cat: 1 }, fire_resistance: { color: 16750848, cat: 1 },
  water_breathing: { color: 10017472, cat: 1 }, invisibility: { color: 16185078, cat: 1 }, blindness: { color: 2039587, cat: -1 }, night_vision: { color: 12779366, cat: 1 },
  hunger: { color: 5797459, cat: -1 }, weakness: { color: 4738376, cat: -1 }, poison: { color: 8889187, cat: -1 }, wither: { color: 7561558, cat: -1 },
  health_boost: { color: 16284963, cat: 1 }, absorption: { color: 2445989, cat: 1 }, saturation: { color: 16262179, cat: 1 }, glowing: { color: 9740385, cat: 0 },
  levitation: { color: 13565951, cat: -1 }, luck: { color: 5882118, cat: 1 }, unluck: { color: 12624973, cat: -1 }, slow_falling: { color: 15978425, cat: 1 },
  conduit_power: { color: 1950417, cat: 1 }, dolphins_grace: { color: 8954814, cat: 1 }, bad_omen: { color: 745784, cat: 0 }, hero_of_the_village: { color: 4521796, cat: 1 },
  darkness: { color: 2696993, cat: -1 }, trial_omen: { color: 1484454, cat: 0 }, raid_omen: { color: 14565464, cat: 0 }, wind_charged: { color: 12438015, cat: -1 },
  weaving: { color: 7891290, cat: -1 }, oozing: { color: 10092451, cat: -1 }, infested: { color: 9214860, cat: -1 }, breath_of_the_nautilus: { color: 65518, cat: 1 },
  freezing: { color: 10415854, cat: -1 },
};
/**
 * MobEffect.particleFactory: the effects with a particle of their own; the rest swirl in their colour (entity_effect)
 */
export const EFFECT_PARTICLES: Record<string, string> = {
  trial_omen: 'trial_omen', raid_omen: 'raid_omen', wind_charged: 'small_gust', weaving: 'item_cobweb', oozing: 'item_slime', infested: 'infested', freezing: 'freezing',
};
/** MobEffect.withSoundOnAdded: the omens and the freezing effect sound when they come */
export const EFFECT_ADDED_SOUNDS: Record<string, string> = {
  bad_omen: 'event.mob_effect.bad_omen', raid_omen: 'event.mob_effect.raid_omen', trial_omen: 'event.mob_effect.trial_omen', freezing: 'event.mob_effect.freezing',
};
/** MobEffect.addAttributeModifier: the attribute an effect changes, by how much a level (AttributeTemplate.create), and how */
export const EFFECT_MODIFIERS: Record<string, [string, number, 'add_value' | 'add_multiplied_base' | 'add_multiplied_total']> = {
  speed: ['movement_speed', Math.fround(0.2), 'add_multiplied_total'], slowness: ['movement_speed', Math.fround(-0.15), 'add_multiplied_total'],
  haste: ['attack_speed', Math.fround(0.1), 'add_multiplied_total'], mining_fatigue: ['attack_speed', Math.fround(-0.1), 'add_multiplied_total'],
  strength: ['attack_damage', 3, 'add_value'], jump_boost: ['safe_fall_distance', 1, 'add_value'], invisibility: ['waypoint_transmit_range', -1, 'add_multiplied_total'],
  weakness: ['attack_damage', -4, 'add_value'], health_boost: ['max_health', 4, 'add_value'], absorption: ['max_absorption', 4, 'add_value'],
  luck: ['luck', 1, 'add_value'], unluck: ['luck', -1, 'add_value'],
};
/** MobEffect.isInstantaneous */
export const INSTANT_EFFECTS = new Set(['instant_health', 'instant_damage', 'saturation']);
/** MobEffect.setBlendDuration: the effects that fade in and out, and over how many ticks (MobEffects.DARKNESS) */
const BLEND: Record<string, number> = { darkness: 22 };
/** Potions: the name the potion is known by, and its effects [effect, ticks, amplifier] */
export const POTIONS: Record<string, [string, [string, number, number][]]> = {
  water: ['water', []], mundane: ['mundane', []], thick: ['thick', []], awkward: ['awkward', []],
  night_vision: ['night_vision', [['night_vision', 3600, 0]]], long_night_vision: ['night_vision', [['night_vision', 9600, 0]]],
  invisibility: ['invisibility', [['invisibility', 3600, 0]]], long_invisibility: ['invisibility', [['invisibility', 9600, 0]]],
  leaping: ['leaping', [['jump_boost', 3600, 0]]], long_leaping: ['leaping', [['jump_boost', 9600, 0]]], strong_leaping: ['leaping', [['jump_boost', 1800, 1]]],
  fire_resistance: ['fire_resistance', [['fire_resistance', 3600, 0]]], long_fire_resistance: ['fire_resistance', [['fire_resistance', 9600, 0]]],
  swiftness: ['swiftness', [['speed', 3600, 0]]], long_swiftness: ['swiftness', [['speed', 9600, 0]]], strong_swiftness: ['swiftness', [['speed', 1800, 1]]],
  slowness: ['slowness', [['slowness', 1800, 0]]], long_slowness: ['slowness', [['slowness', 4800, 0]]], strong_slowness: ['slowness', [['slowness', 400, 3]]],
  turtle_master: ['turtle_master', [['slowness', 400, 3], ['resistance', 400, 2]]], long_turtle_master: ['turtle_master', [['slowness', 800, 3], ['resistance', 800, 2]]],
  strong_turtle_master: ['turtle_master', [['slowness', 400, 5], ['resistance', 400, 3]]],
  water_breathing: ['water_breathing', [['water_breathing', 3600, 0]]], long_water_breathing: ['water_breathing', [['water_breathing', 9600, 0]]],
  healing: ['healing', [['instant_health', 1, 0]]], strong_healing: ['healing', [['instant_health', 1, 1]]],
  harming: ['harming', [['instant_damage', 1, 0]]], strong_harming: ['harming', [['instant_damage', 1, 1]]],
  poison: ['poison', [['poison', 900, 0]]], long_poison: ['poison', [['poison', 1800, 0]]], strong_poison: ['poison', [['poison', 432, 1]]],
  regeneration: ['regeneration', [['regeneration', 900, 0]]], long_regeneration: ['regeneration', [['regeneration', 1800, 0]]], strong_regeneration: ['regeneration', [['regeneration', 450, 1]]],
  strength: ['strength', [['strength', 3600, 0]]], long_strength: ['strength', [['strength', 9600, 0]]], strong_strength: ['strength', [['strength', 1800, 1]]],
  weakness: ['weakness', [['weakness', 1800, 0]]], long_weakness: ['weakness', [['weakness', 4800, 0]]], luck: ['luck', [['luck', 6000, 0]]],
  slow_falling: ['slow_falling', [['slow_falling', 1800, 0]]], long_slow_falling: ['slow_falling', [['slow_falling', 4800, 0]]],
  wind_charged: ['wind_charged', [['wind_charged', 3600, 0]]], weaving: ['weaving', [['weaving', 3600, 0]]], oozing: ['oozing', [['oozing', 3600, 0]]], infested: ['infested', [['infested', 3600, 0]]],
  freezing: ['freezing', [['freezing', 900, 0]]], long_freezing: ['freezing', [['freezing', 1800, 0]]],
};
/** PotionContents.getColor: the average of the effect colours weighted by their levels; water blue for none */
export function potionColor(effects: [string, number, number][]): number {
  let r = 0, g = 0, b = 0, n = 0;
  for (const [id, , amp] of effects) { const c = EFFECTS[id]?.color ?? 0, w = amp + 1; r += w * ((c >> 16) & 255); g += w * ((c >> 8) & 255); b += w * (c & 255); n += w; }
  return n === 0 ? 0x385dc6 : (Math.trunc(r / n) << 16) | (Math.trunc(g / n) << 8) | Math.trunc(b / n);
}

export interface Effect { id: string; amp: number; dur: number; ambient?: boolean; particles?: boolean; icon?: boolean; }
/** what an effect holder needs from the living thing it belongs to */
export interface EffectHost {
  health: number; readonly maxHealth: number; readonly undead: boolean;
  hurt(type: string, amount: number, src?: HurtSource | null): void; heal(amount: number): void;
  /** LivingEntity.canBeAffected: effects this one shrugs off */
  canBeAffected?(id: string): boolean;
  /** Player.causeFoodExhaustion; FoodData eat for saturation */
  exhaust?(amount: number): void; feed?(food: number, saturation: number): void;
  /** absorption hearts */
  absorption: number;
  particle(id: string, color: number, ambient: boolean): void;
  /** MobEffect.onEffectAdded: the sound of an omen (withSoundOnAdded) */
  added?(id: string, amp: number): void;
  /** MobEffect.applyEffectTick of the effects that act on the world (the omens): false takes the effect away */
  special?(id: string, amp: number, dur: number): boolean;
  /** Entity.freezeForTicks (FreezingMobEffect: a tick of cold every tick) */
  freeze?(ticks: number): void;
}
export class EffectHolder {
  list = new Map<string, Effect>();
  /** MobEffectInstance.BlendState of the effects that blend: the factor now and the tick before */
  private blends = new Map<string, [number, number]>();
  /** MobEffectInstance.getBlendFactor (0 without the effect) */
  blendFactor(id: string, partial: number): number { const b = this.blends.get(id); if (!b || !this.list.has(id)) return 0; return b[1] + (b[0] - b[1]) * partial; }
  /** LivingEntity.onEffectAdded, onEffectUpdated and onEffectsRemoved: what is told of a change (with who caused it) */
  onChange: ((source: unknown) => void) | null = null;
  constructor(private host: EffectHost) {}
  amp(id: string): number { return this.list.get(id)?.amp ?? -1; }
  has(id: string): boolean { return this.list.has(id); }
  /** LivingEntity.addEffect and MobEffectInstance.update: a stronger level replaces, the same level lasts longer */
  add(e: Effect, source?: unknown): boolean {
    if (this.host.canBeAffected && !this.host.canBeAffected(e.id)) return false;
    // (an instantaneous effect added this way is kept like any other and does its work every tick it lasts:
    // InstantenousMobEffect.shouldApplyEffectTickThisTick; potions and splashes apply theirs at once with instant)
    const old = this.list.get(e.id);
    if (!old) { this.list.set(e.id, { ...e }); this.added(e); this.host.added?.(e.id, e.amp); this.onChange?.(source ?? null); return true; }
    let changed = false;
    if (e.amp > old.amp) { old.amp = e.amp; old.dur = e.dur; changed = true; }
    else if (e.amp === old.amp && (old.dur !== -1 && (e.dur === -1 || e.dur > old.dur))) { old.dur = e.dur; changed = true; }
    if (!e.ambient && old.ambient || changed) { old.ambient = e.ambient; old.particles = e.particles; old.icon = e.icon; changed = true; }
    if (changed) { this.added(old); this.onChange?.(source ?? null); }
    return changed;
  }
  /** MobEffect.onEffectStarted: absorption hearts */
  private added(e: Effect) { if (e.id === 'absorption') this.host.absorption = Math.max(this.host.absorption, 4 * (e.amp + 1)); }
  remove(id: string) { const e = this.list.get(id); this.list.delete(id); this.blends.delete(id); if (e?.id === 'absorption') this.host.absorption = 0; if (e) this.onChange?.(null); }
  clear() { for (const id of [...this.list.keys()]) this.remove(id); }
  /** HealOrHarmMobEffect and SaturationMobEffect: at once, scaled by how close a splash was */
  instant(id: string, amp: number, scale: number, src: HurtSource | null = null) {
    const h = this.host;
    if (id === 'saturation') { h.feed?.(amp + 1, 1); return; }
    // HealOrHarmMobEffect.applyInstantaneousEffect: a thrown potion is indirect magic from whoever threw it
    const heal = (id === 'instant_health') !== h.undead;
    if (heal) h.heal(Math.trunc(scale * (4 << amp) + 0.5));
    else h.hurt(src ? 'indirect_magic' : 'magic', Math.trunc(scale * (6 << amp) + 0.5), src);
  }
  /** LivingEntity.tickEffects: each effect does its work and runs down; the swirls of the visible ones */
  tick(tickCount: number) {
    const h = this.host;
    for (const [id, e] of this.list) {
      const amp = e.amp, d = e.dur === -1 ? tickCount : e.dur;
      if (id === 'poison') { const i = 25 >> amp; if ((i > 0 ? d % i === 0 : true) && h.health > 1) h.hurt('magic', 1); }
      else if (id === 'wither') { const i = 40 >> amp; if (i > 0 ? d % i === 0 : true) h.hurt('wither', 1); }
      else if (id === 'regeneration') { const i = 50 >> amp; if ((i > 0 ? d % i === 0 : true) && h.health < h.maxHealth) h.heal(1); }
      else if (id === 'hunger') h.exhaust?.(0.005 * (amp + 1));
      else if (id === 'freezing') h.freeze?.(1);
      else if (id === 'saturation') h.feed?.(amp + 1, 1);
      // HealOrHarmMobEffect.applyEffectTick: four (or six of magic) doubled by the level, every tick
      else if (id === 'instant_health' || id === 'instant_damage') { if ((id === 'instant_health') !== h.undead) h.heal(Math.max(4 << amp, 0)); else h.hurt('magic', 6 << amp); }
      // BadOmenMobEffect and RaidOmenMobEffect (every tick, and when one tick is left)
      else if ((id === 'bad_omen' || (id === 'raid_omen' && e.dur === 1)) && h.special && !h.special(id, amp, e.dur)) { this.remove(id); continue; }
      if (e.dur > 0) e.dur--;
      // BlendState.tick: towards full while more than the blend time is left, a step of a blend time a tick
      const bd = BLEND[id];
      if (bd) {
        let b = this.blends.get(id); if (!b) { b = [0, 0]; this.blends.set(id, b); }
        b[1] = b[0]; const target = e.dur === -1 || e.dur > bd ? 1 : 0;
        if (b[0] !== target) b[0] = Math.fround(b[0] + Math.min(Math.max(target - b[0], -1 / bd), 1 / bd));
      }
      if (e.dur === 0) { this.remove(id); continue; }
    }
    // the particles: now and then one of a visible effect, rarer when they are all ambient or the holder is invisible
    const vis = [...this.list.values()].filter((e) => e.particles !== false);
    if (vis.length) {
      const ambient = vis.every((e) => e.ambient), i = this.has('invisibility') ? 15 : 4, j = ambient ? 5 : 1;
      if (Math.floor(Math.random() * i * j) === 0) { const e = vis[Math.floor(Math.random() * vis.length)]; h.particle(e.id, EFFECTS[e.id]?.color ?? 0xffffff, ambient); }
    }
  }
  /**
   * the effects a server keeps as a client ticks them (LivingEntity.tickEffects on a client): they run down and blend in, but
   * do nothing and go only when the server says
   */
  remoteTick() {
    for (const [id, e] of this.list) {
      if (e.dur > 0) e.dur--;
      const bd = BLEND[id];
      if (bd) {
        let b = this.blends.get(id); if (!b) { b = [0, 0]; this.blends.set(id, b); }
        b[1] = b[0]; const target = e.dur === -1 || e.dur > bd ? 1 : 0;
        if (b[0] !== target) b[0] = Math.fround(b[0] + Math.min(Math.max(target - b[0], -1 / bd), 1 / bd));
      }
    }
  }
  /** an effect as the server sent it (LocalPlayer.forceAddEffect): it takes the place of what was there */
  put(e: Effect) { const had = this.list.has(e.id); this.list.set(e.id, { ...e }); if (!had) this.onChange?.(null); }
  save(): Effect[] { return [...this.list.values()].map((e) => ({ ...e })); }
  load(o: unknown) { this.list.clear(); if (Array.isArray(o)) for (const e of o as Effect[]) if (e && typeof e.id === 'string') this.list.set(e.id, { ...e }); }
  /** the movement speed multiplier of speed and slowness (ADD_MULTIPLIED_TOTAL) */
  speedFactor(): number { const s = this.amp('speed'), w = this.amp('slowness'); return (s >= 0 ? 1 + 0.2 * (s + 1) : 1) * (w >= 0 ? Math.max(0, 1 - 0.15 * (w + 1)) : 1); }
  /** the attack damage added by strength and taken by weakness */
  attackBonus(): number { const s = this.amp('strength'), w = this.amp('weakness'); return (s >= 0 ? 3 * (s + 1) : 0) - (w >= 0 ? 4 * (w + 1) : 0); }
  /** LivingEntity.getDamageAfterMagicAbsorb: resistance takes a fifth per level */
  resist(amount: number, type: string): number {
    const r = this.amp('resistance'); if (r < 0 || type === 'out_of_world' || type === 'generic_kill' || type === 'starve') return amount;
    return Math.max((amount * (25 - (r + 1) * 5)) / 25, 0);
  }
}
/** effects that keep things alive in fire and lava */
export const FIRE_DAMAGE = new Set(['in_fire', 'on_fire', 'lava', 'hot_floor', 'campfire', 'fireball', 'unattributed_fireball', 'lightning_bolt_fire']);

/** the effects of a potion by its id (PotionContents.getAllEffects without custom effects) */
export function potionEffects(potion: string): [string, number, number][] { return POTIONS[potion.replace(/^minecraft:/, '')]?.[1] ?? []; }
