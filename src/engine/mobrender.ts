// Mob rendering: LivingEntityRenderer.submit with the models and animations of the farm animals (QuadrupedModel,
// ChickenModel, SheepModel with its wool layers) and of the monsters (ZombieModel, CreeperModel, SpiderModel with its eyes),
// drawn into the same per texture batches as the block entities.
import type { Mob } from '../game/mobs/entity';
import { lightWord } from './dynamic';
import { ModelSet, ModelPart, EntityBatches, NO_CULL, DECAL, OV_NONE, OV_HURT, OV_WHITE, Sink } from './geom';
import { Pose } from './pose';
import { DYE } from './special';

const RAD = Math.PI / 180;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Mth.rotLerp */
const rotLerp = (t: number, a: number, b: number) => { let d = (b - a) % 360; if (d >= 180) d -= 360; if (d < -180) d += 360; return a + t * d; };

export class MobRenderer {
  private pose = new Pose(); private sink: Sink = { batch: null as any, r: 1, g: 1, b: 1, a: 1, light: 0 };
  constructor(private models: ModelSet) {}
  private layer(m: Mob): [string, string] {
    const t = m.def.type, v = m.data.variant ?? 'temperate', baby = m.baby;
    if (t === 'sheep') return baby ? ['sheep_baby#main', 'sheep/sheep_baby'] : ['sheep#main', 'sheep/sheep'];
    if (t === 'zombie') return baby ? ['zombie_baby#main', 'zombie/zombie_baby'] : ['zombie#main', 'zombie/zombie'];
    if (t === 'creeper') return ['creeper#main', 'creeper/creeper'];
    if (t === 'spider') return ['spider#main', 'spider/spider'];
    const tex = `${t}/${t}_${v}${baby ? '_baby' : ''}`;
    if (t === 'pig') return [baby ? 'pig_baby#main' : v === 'cold' ? 'cold_pig#main' : 'pig#main', tex];
    if (t === 'cow') return [(v === 'temperate' ? 'cow' : v + '_cow') + (baby ? '_baby' : '') + '#main', tex];
    return [baby ? 'chicken_baby#main' : v === 'cold' ? 'cold_chicken#main' : 'chicken#main', tex];
  }
  /** the model's setupAnim for one layer root */
  private anim(root: ModelPart, m: Mob, partial: number, headYaw: number, headPitch: number) {
    root.resetAll();
    const kid = (n: string) => root.children.get(n);
    // a dead mob stands still (LivingEntityRenderer.extractRenderState)
    const pos = m.alive ? (m.walkPos - m.walkSpeed * (1 - partial)) * (m.baby ? 3 : 1) : 0, speed = m.alive ? Math.min(lerp(m.walkSpeedO, m.walkSpeed, partial), 1) : 0, swing = (o: number) => Math.cos(pos * 0.6662 + o) * 1.4 * speed;
    const head = kid('head'), type = m.def.type;
    if (type === 'zombie') {
      // HumanoidModel.setupAnim, then ZombieModel: the arms are held out, higher when it is about to strike
      const ra = kid('right_arm'), la = kid('left_arm'), rl = kid('right_leg'), ll = kid('left_leg'), body = kid('body');
      if (head) { head.xRot = headPitch * RAD; head.yRot = headYaw * RAD; }
      if (!ra || !la || !rl || !ll || !body) return;
      rl.xRot = Math.cos(pos * 0.6662) * 1.4 * speed; ll.xRot = Math.cos(pos * 0.6662 + Math.PI) * 1.4 * speed;
      rl.yRot = 0.005; ll.yRot = -0.005; rl.zRot = 0.005; ll.zRot = -0.005;
      const sw = m.swingTime >= 0 ? Math.min((m.swingTime + partial) / 6, 1) : 0, scale = m.baby ? 0.5 : 1;
      if (sw > 0) {
        body.yRot = Math.sin(Math.sqrt(sw) * Math.PI * 2) * 0.2;
        ra.z = Math.sin(body.yRot) * 5 * scale; ra.x = -Math.cos(body.yRot) * 5 * scale; la.z = -Math.sin(body.yRot) * 5 * scale; la.x = Math.cos(body.yRot) * 5 * scale;
      }
      // AnimationUtils.animateZombieArms and bobArms
      const drop = -Math.PI / (m.aggressive ? 1.5 : 2.25), ay = Math.sin(sw * Math.PI), ax = Math.sin((1 - (1 - sw) * (1 - sw)) * Math.PI);
      const xr = drop + ay * 1.2 - ax * 0.4, yr = 0.1 - ay * 0.6, age = m.tickCount + partial, bz = Math.cos(age * 0.09) * 0.05 + 0.05, bx = Math.sin(age * 0.067) * 0.05;
      ra.xRot = xr + bx; ra.yRot = -yr; ra.zRot = bz; la.xRot = xr - bx; la.yRot = yr; la.zRot = -bz;
      return;
    }
    if (type === 'spider') {
      if (head) { head.xRot = headPitch * RAD; head.yRot = headYaw * RAD; }
      const p = pos * 0.6662, legs = ['hind', 'middle_hind', 'middle_front', 'front'], phase = [0, Math.PI, Math.PI / 2, (Math.PI * 3) / 2];
      for (let i = 0; i < 4; i++) {
        const sw = -(Math.cos(p * 2 + phase[i]) * 0.4) * speed, st = Math.abs(Math.sin(p + phase[i]) * 0.4) * speed, r = kid(`right_${legs[i]}_leg`), l = kid(`left_${legs[i]}_leg`);
        if (r) { r.yRot += sw; r.zRot += st; } if (l) { l.yRot -= sw; l.zRot -= st; }
      }
      return;
    }
    if (m.def.type === 'chicken') {
      const d = m.data, flap = lerp(d.oFlap ?? 0, d.flap ?? 0, partial), fs = lerp(d.oFlapSpeed ?? 0, d.flapSpeed ?? 0, partial), angle = (Math.sin(flap) + 1) * fs;
      const rl = kid('right_leg'), ll = kid('left_leg'), rw = kid('right_wing'), lw = kid('left_wing');
      if (rl) rl.xRot = swing(0); if (ll) ll.xRot = swing(Math.PI); if (rw) rw.zRot = angle; if (lw) lw.zRot = -angle;
      if (head) { head.xRot = headPitch * RAD; head.yRot = headYaw * RAD; }
      return;
    }
    if (head) { head.xRot = headPitch * RAD; head.yRot = headYaw * RAD; }
    const rh = kid('right_hind_leg'), lh = kid('left_hind_leg'), rf = kid('right_front_leg'), lf = kid('left_front_leg');
    if (rh) rh.xRot = swing(0); if (lh) lh.xRot = swing(Math.PI); if (rf) rf.xRot = swing(Math.PI); if (lf) lf.xRot = swing(0);
    if (m.def.type === 'sheep' && head) {
      // Sheep.getHeadEatPositionScale / getHeadEatAngleScale
      const t = m.data.eatAnim ?? 0;
      const posScale = t <= 0 ? 0 : t >= 4 && t <= 36 ? 1 : t < 4 ? (t - partial) / 4 : -(t - 40 - partial) / 4;
      const angle = t > 4 && t <= 36 ? Math.PI / 5 + 0.21991149 * Math.sin(((t - 4 - partial) / 32) * 28.7) : t > 0 ? Math.PI / 5 : headPitch * RAD;
      head.y += posScale * 9 * (m.baby ? 0.5 : 1); head.xRot = angle;
    }
  }
  draw(m: Mob, out: EntityBatches, cx: number, cy: number, cz: number, partial: number, light: number) {
    const P = this.pose, s = this.sink, M = this.models, [layer, tex] = this.layer(m);
    if (!M.has(layer)) return;
    const x = lerp(m.ox, m.x, partial), y = lerp(m.oy, m.y, partial), z = lerp(m.oz, m.z, partial);
    const headRot = rotLerp(partial, m.yHeadRotO, m.yHeadRot), bodyRot = rotLerp(partial, m.yBodyRotO, m.yBodyRot);
    let headYaw = (headRot - bodyRot) % 360; if (headYaw >= 180) headYaw -= 360; if (headYaw < -180) headYaw += 360;
    const headPitch = lerp(m.xRotO, m.xRot, partial);
    P.reset(); P.translate(x - cx, y - cy, z - cz);
    P.rotate(1, 180 - bodyRot);
    // the dying mob tips over (a spider onto its back: getFlipDegrees)
    if (m.deathTime > 0) { const f = Math.min(Math.sqrt(Math.max(((m.deathTime + partial - 1) / 20) * 1.6, 0)), 1); P.rotate(2, f * (m.def.type === 'spider' ? 180 : 90)); }
    P.scale(-1, -1, 1);
    // OverlayTexture: red for a hurt or dying mob, flashing white for a creeper whose fuse burns
    let overlay = m.hurtTime > 0 || m.deathTime > 0 ? OV_HURT : OV_NONE;
    if (m.def.type === 'creeper') {
      // CreeperRenderer.scale and getWhiteOverlayProgress
      const g0 = lerp(m.data.oldSwell ?? 0, m.data.swell ?? 0, partial) / 28, wobble = 1 + Math.sin(g0 * 100) * g0 * 0.01;
      let g = Math.min(Math.max(g0, 0), 1); g *= g; g *= g;
      const sc = (1 + g * 0.4) * wobble; P.scale(sc, (1 + g * 0.1) / wobble, sc);
      if (overlay === OV_NONE && Math.trunc(g0 * 10) % 2 !== 0) overlay = OV_WHITE + Math.trunc(Math.min(Math.max(g0, 0.5), 1) * 15);
    }
    P.translate(0, -1.501, 0);
    const part = (lay: string, texture: string, color: number, eyes = false) => {
      if (!M.has(lay)) return;
      const root = M.get(lay); this.anim(root, m, partial, headYaw, headPitch);
      // RenderType.eyes: blended over the model, unshaded and at full brightness
      s.batch = eyes ? out.get(texture, DECAL) : out.get(texture, NO_CULL, overlay); s.light = eyes ? lightWord(255) : lightWord(light); s.a = 1; s.flat = eyes;
      s.r = ((color >> 16) & 255) / 255; s.g = ((color >> 8) & 255) / 255; s.b = (color & 255) / 255;
      root.render(P, s); s.flat = false;
    };
    part(layer, tex, 0xffffff);
    if (m.def.type === 'spider') part('spider#main', 'spider/spider_eyes', 0xffffff, true);
    if (m.def.type === 'sheep') {
      // Sheep wool colour: the dye colour at three quarters, white stays a light grey
      const name = m.data.color ?? 'white', c = DYE[name] ?? 0xffffff;
      const wool = name === 'white' ? 0xe6e6e6 : (Math.floor(((c >> 16) & 255) * 0.75) << 16) | (Math.floor(((c >> 8) & 255) * 0.75) << 8) | Math.floor((c & 255) * 0.75);
      if (!m.baby && name !== 'white') part('sheep#wool_undercoat', 'sheep/sheep_wool_undercoat', wool);
      if (!m.data.sheared) part(m.baby ? 'sheep_baby#wool' : 'sheep#wool', m.baby ? 'sheep/sheep_wool_baby' : 'sheep/sheep_wool', wool);
    }
  }
}
