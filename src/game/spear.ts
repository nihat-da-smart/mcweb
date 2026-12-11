// Spears in the player's hands: the stab of the attack key (PiercingWeapon), which strikes everything along the weapon's
// reach, and the charge of the use key (KineticWeapon), which strikes what the spear runs into by the speed of the charge.
import type { Game } from '../engine/game';
import type { ItemStack } from './items';
import type { HurtSource, Mob } from './mobs/entity';
import { clipBox, clipLine } from './mobs/physics';

/** AttackRange */
interface Range { min_reach?: number; max_reach?: number; min_creative_reach?: number; max_creative_reach?: number; hitbox_margin?: number; mob_factor?: number }
/** KineticWeapon.Condition */
interface Cond { max_duration_ticks?: number; min_speed?: number; min_relative_speed?: number }
const DEG = Math.PI / 180, f = Math.fround;
const noNs = (id: string) => id.replace(/^minecraft:/, '');

export class Spears {
  /** LivingEntity.recentKineticEnemies: what the charge struck and when (kept only while the spear is held out) */
  recent: Map<Mob, number> | null = null;
  /** LivingEntity.lastKineticHitFeedbackTime: the last time the charge struck something (the spear jolts back, a sound) */
  lastFeedback = -2147483648;
  constructor(private game: Game) {}

  /** LivingEntity.getTicksSinceLastKineticHitFeedback */
  ticksSinceFeedback(partial: number): number { return this.lastFeedback < 0 ? 0 : this.game.gameTime - this.lastFeedback + partial; }
  /** Entity.calculateViewVector for the player's look */
  private look(): [number, number, number] {
    const p = this.game.player, x = f(p.pitch * DEG), y = f(-p.yaw * DEG);
    return [Math.sin(y) * Math.cos(x), -Math.sin(x), Math.cos(y) * Math.cos(x)];
  }
  /** Player.cannotAttackWithItem: a weapon that needs a full swing (minimum_attack_charge) does nothing before it has recharged */
  cannotAttack(st: ItemStack | null | undefined, tolerance: number): boolean {
    const sv = this.game.survival, need = this.game.itemData.get(st?.id, 'minimum_attack_charge') ?? 0;
    return need > 0 && (sv.attackTicker + tolerance) / sv.attackDelay() < need;
  }
  /**
   * ProjectileUtil.getHitEntitiesAlong for the player and a weapon's AttackRange: what is on the line from the start of the
   * reach to its end (and as much further as the player moves along it), or within the hitbox margin of the line and in
   * plain sight of it. A block that cuts the line before the reach begins leaves nothing.
   */
  hitsAlong(st: ItemStack | null | undefined): Mob[] {
    const g = this.game, p = g.player, sv = g.survival, r: Range = g.itemData.get(st?.id, 'attack_range') ?? {};
    const reach = sv.attribute('entity_interaction_range', 3);
    const lo = st && g.itemData.get(st.id, 'attack_range') ? (sv.creative ? r.min_creative_reach ?? 0 : r.min_reach ?? 0) : 0;
    const hi = st && g.itemData.get(st.id, 'attack_range') ? (sv.creative ? r.max_creative_reach ?? reach : r.max_reach ?? reach) : reach;
    const margin = r.hitbox_margin ?? 0, [lx, ly, lz] = this.look(), ex = p.x, ey = p.y + p.eyeHeight, ez = p.z;
    const along = (p.x - p.ox) * lx + (p.y - p.oy) * ly + (p.z - p.oz) * lz, far = hi + Math.max(0, along);
    let tx = ex + lx * far, ty = ey + ly * far, tz = ez + lz * far;
    const block = clipLine(g.world, g.blocks, g.info, ex, ey, ez, tx, ty, tz);
    if (block) { tx = block.x; ty = block.y; tz = block.z; if ((tx - ex) ** 2 + (ty - ey) ** 2 + (tz - ez) ** 2 < lo * lo) return []; }
    const fx = ex + lx * lo, fy = ey + ly * lo, fz = ez + lz * lo, dx = tx - fx, dy = ty - fy, dz = tz - fz, out: Mob[] = [];
    for (const m of g.mobs.list) {
      // PiercingWeapon.canHitEntity: alive, not the one the player rides
      if (!m.alive || m === p.vehicle || Math.abs(m.x - ex) > far + 4 || Math.abs(m.z - ez) > far + 4) continue;
      const b = m.box();
      if (fx >= b[0] && fx <= b[3] && fy >= b[1] && fy <= b[4] && fz >= b[2] && fz <= b[5]) { out.push(m); continue; }
      if (clipBox(fx, fy, fz, dx, dy, dz, b) >= 0) { out.push(m); continue; }
      if (margin <= 0) continue;
      const k = clipBox(fx, fy, fz, dx, dy, dz, [b[0] - margin, b[1] - margin, b[2] - margin, b[3] + margin, b[4] + margin, b[5] + margin]); if (k < 0) continue;
      // within the margin: it counts when the box can be reached from there without a block in between
      const ox = fx + dx * k, oy = fy + dy * k, oz = fz + dz * k;
      let cx = (b[0] + b[3]) / 2, cy = (b[1] + b[4]) / 2, cz = (b[2] + b[5]) / 2;
      const wall = clipLine(g.world, g.blocks, g.info, ox, oy, oz, cx, cy, cz); if (wall) { cx = wall.x; cy = wall.y; cz = wall.z; }
      if (clipBox(ox, oy, oz, cx - ox, cy - oy, cz - oz, b) >= 0) out.push(m);
    }
    return out;
  }
  /**
   * Player.stabAttack: the blow of a spear. Outside its own charge it is scaled by how far the swing has recharged; the hurt
   * itself pushes nothing (the spear damage type), the knockback comes on top along the player's facing.
   */
  private stabAttack(m: Mob, held: ItemStack, base: number, deals: boolean, knock: boolean, dismounts: boolean, charging: boolean): boolean {
    const g = this.game, p = g.player, sv = g.survival, mobs = g.mobs;
    const ectx = { damage: 'spear', direct: true, entity: m.def.type, attacker: 'player', tool: held, onFire: m.fireTicks > 0 };
    let magic = sv.ench.modify(held, 'damage', base, ectx, sv.erand) - base;
    if (!charging) { const s = sv.attackStrengthScale(0.5); magic *= s; base *= 0.2 + s * s * 0.8; }
    const total = deals ? base + magic : 0, before = m.health, src: HurtSource = { by: mobs.world.player, x: p.x, y: p.y, z: p.z };
    const hurt = deals && m.hurt('spear', total, src);
    if (knock) {
      // causeExtraKnockback: half a block's worth, then the weapon's own knockback; it takes the sprint out of the player
      const yr = p.yaw * DEG, sin = Math.sin(yr), cos = Math.cos(yr);
      const extra = sv.ench.modify(held, 'knockback', sv.attribute('attack_knockback', 0), ectx, sv.erand) / 2;
      for (const [i, k] of [0.4, extra].entries()) if (k > 0) { m.knockback(k, sin, -cos, { by: mobs.world.player, damage: total, effect: i === 1 }); p.vx *= 0.6; p.vz *= 0.6; p.sprinting = false; }
    }
    // a mob riding a minecart is thrown out of it
    let dismounted = false;
    const cart = m.vehicle && g.carts ? g.carts.carts.list.find((c) => c.rider === m) : undefined;
    if (dismounts && cart) { g.carts.carts.eject(cart); dismounted = true; }
    if (!hurt && !knock && !dismounted) return false;
    // attackVisualEffects: no swing sound for a stab, the sparkles of an enchanted one
    if (magic > 0) mobs.magicCrit(m);
    sv.lastHurtMob = m; sv.lastHurtMobStamp = g.gameTime;
    // itemAttackInteraction: the weapon wears, its post attack effects
    if (hurt) mobs.afterPlayerHit(held, m);
    const weapon = g.itemData.get(held.id, 'weapon');
    if (weapon) sv.stats.award('used', held.id);
    if (weapon && !sv.creative) sv.damageSlot(sv.inv.selected, weapon.item_damage_per_attack ?? 1);
    // damageStatsAndHearts
    const dealt = before - Math.max(m.health, 0);
    sv.stats.custom('damage_dealt', Math.round(Math.fround(dealt * 10)));
    if (dealt > 2) for (let i = Math.trunc(dealt * 0.5); i > 0; i--) mobs.world.particle('damage_indicator', m.x + m.rnd.gaussian() * 0.1, m.y + m.height * 0.5, m.z + m.rnd.gaussian() * 0.1, m.rnd.gaussian() * 0.2, m.rnd.gaussian() * 0.2, m.rnd.gaussian() * 0.2);
    sv.exhaust(0.1);
    return true;
  }
  /**
   * PiercingWeapon.attack (the attack key with a spear): everything along the reach is struck with the attack damage; then
   * the lunge of an enchanted spear (EnchantmentHelper.doPostPiercingAttackEffects) and the sounds
   */
  stab(held: ItemStack) {
    const g = this.game, p = g.player, sv = g.survival, pw = g.itemData.get(held.id, 'piercing_weapon') ?? {};
    if (this.cannotAttack(held, 5)) return;
    const damage = sv.attribute('attack_damage', 1), at: [number, number, number] = [p.x, p.y, p.z];
    let hit = false;
    for (const m of this.hitsAlong(held)) hit = this.stabAttack(m, held, damage, true, pw.deals_knockback !== false, !!pw.dismounts, false) || hit;
    // Player.onAttack: the swing starts to recharge
    sv.attackTicker = 0;
    this.lunge(held);
    if (hit && pw.hit_sound) g.sounds.play(noNs(pw.hit_sound), 1, 1, at);
    if (pw.sound) g.sounds.play(noNs(pw.sound), 1, 1, at);
  }
  /**
   * Lunge (post_piercing_attack): on foot, out of the water, with food to spare (or in creative) the player is thrown along
   * the level of the look; it costs a point of the spear's durability and makes hungry
   */
  private lunge(held: ItemStack) {
    const g = this.game, p = g.player, sv = g.survival;
    for (const [id, l] of sv.ench.of(held)) for (const e of sv.ench.defs[id]?.effects?.['minecraft:post_piercing_attack'] ?? []) {
      if (p.vehicle || p.inWater || !(sv.creative || sv.food >= 7)) continue;
      const list = String(e.effect?.type).endsWith('all_of') ? e.effect.effects : [e.effect];
      for (const x of list) {
        const t = noNs(String(x.type));
        if (t === 'change_item_damage') sv.damageSlot(sv.inv.selected, Math.trunc(sv.ench.value(x.amount, l)));
        else if (t === 'apply_exhaustion') sv.exhaust(sv.ench.value(x.amount, l));
        else if (t === 'apply_impulse') {
          // the direction in the look's frame (forward is +z), scaled per axis and by the magnitude
          const [lx, ly, lz] = this.look(), d = x.direction ?? [0, 0, 1], s = x.coordinate_scale ?? [1, 1, 1], mag = sv.ench.value(x.magnitude, l);
          const yr = -p.yaw * DEG, xr = p.pitch * DEG, rx = Math.cos(yr), rz = -Math.sin(yr), ux = Math.sin(yr) * Math.sin(xr), uy = Math.cos(xr), uz = Math.cos(yr) * Math.sin(xr);
          const vx = rx * d[0] + ux * d[1] + lx * d[2], vy = uy * d[1] + ly * d[2], vz = rz * d[0] + uz * d[1] + lz * d[2];
          p.vx += vx * s[0] * mag; p.vy += vy * s[1] * mag; p.vz += vz * s[2] * mag;
        } else if (t === 'play_sound') {
          const snd: string[] = Array.isArray(x.sound) ? x.sound : [x.sound];
          g.sounds.play(noNs(snd[Math.min(Math.max(l - 1, 0), snd.length - 1)]), sv.ench.value(x.volume ?? 1, l), sv.ench.value(x.pitch ?? 1, l), [p.x, p.y, p.z]);
        }
      }
    }
  }
  /**
   * KineticWeapon.damageEntities, each tick a spear is held out: once it is up (delay_ticks), what it runs into along the
   * reach is struck, each thing at most every contact_cooldown_ticks, for damage, knockback and dismounting as long as the
   * charge is young enough and fast enough (the player's speed along the look, and that speed less the target's)
   */
  kineticTick(held: ItemStack, ticksUsed: number) {
    const g = this.game, p = g.player, kw = g.itemData.get(held.id, 'kinetic_weapon'); if (!kw) return;
    const delay = kw.delay_ticks ?? 0; if (ticksUsed < delay) return;
    const used = ticksUsed - delay, [lx, ly, lz] = this.look(), now = g.gameTime;
    const mine = ((p.x - p.ox) * lx + (p.y - p.oy) * ly + (p.z - p.oz) * lz) * 20;
    const test = (c: Cond | undefined, rel: number) => !!c && used <= (c.max_duration_ticks ?? 0) && mine >= (c.min_speed ?? 0) && rel >= (c.min_relative_speed ?? 0);
    let affected = false;
    for (const m of this.hitsAlong(held)) {
      const last = this.recent?.get(m), cool = kw.contact_cooldown_ticks ?? 10;
      if (last !== undefined && now - last < cool) continue;
      this.recent?.set(m, now);
      const rel = Math.max(0, mine - ((m.x - m.ox) * lx + (m.y - m.oy) * ly + (m.z - m.oz) * lz) * 20);
      const dis = test(kw.dismount_conditions, rel), kb = test(kw.knockback_conditions, rel), dmg = test(kw.damage_conditions, rel);
      if (!dis && !kb && !dmg) continue;
      // the base of the player's attack damage (one), and the speed of the charge
      affected = this.stabAttack(m, held, 1 + Math.floor(rel * (kw.damage_multiplier ?? 1)), dmg, kb, dis, true) || affected;
    }
    // SPEAR_MOBS with how many living things the use has stabbed
    if (affected) g.advancements.spearMobs(this.recent?.size ?? 0);
    // entity event 2 (LivingEntity.onKineticHit): the spear jolts and its hit sound plays, at most every ten ticks
    if (affected && now - this.lastFeedback > 10) {
      this.lastFeedback = now;
      if (kw.hit_sound) g.sounds.play(noNs(kw.hit_sound), 1, 1, [p.x, p.y, p.z]);
    }
  }
}
