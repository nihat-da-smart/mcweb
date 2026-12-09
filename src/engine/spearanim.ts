// SpearAnimations: how a spear is held out, swayed and lowered while it charges, and how it stabs, in first and third person.
import type { Pose } from './pose';

const f = Math.fround, clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
/** Mth.inverseLerp clamped to 0..1 */
const progress = (t: number, a: number, b: number) => clamp((t - a) / (b - a), 0, 1);
// Ease
export const ease = {
  inQuad: (x: number) => x * x,
  inOutSine: (x: number) => -(Math.cos(Math.PI * x) - 1) / 2,
  outBack: (x: number) => 1 + 2.70158 * (x - 1) ** 3 + 1.70158 * (x - 1) ** 2,
  outQuart: (x: number) => 1 - (1 - x) ** 4,
  outCubic: (x: number) => 1 - (1 - x) ** 3,
  inOutExpo: (x: number) => (x < 0.5 ? (x === 0 ? 0 : Math.pow(2, 20 * x - 10) / 2) : x === 1 ? 1 : (2 - Math.pow(2, -20 * x + 10)) / 2),
  outCirc: (x: number) => Math.sqrt(1 - (x - 1) ** 2),
  inCirc: (x: number) => -Math.sqrt(1 - x * x) + 1,
  inOutBack: (x: number) => { if (x < 0.5) return (4 * x * x * (7.189819 * x - 2.5949094)) / 2; const dt = 2 * x - 2; return (dt * dt * (3.5949094 * dt + 2.5949094) + 2) / 2; },
  inOutElastic: (x: number) => {
    if (x === 0) return 0; if (x === 1) return 1;
    const s = Math.sin((20 * x - 11.125) * f(Math.PI) * 4 / 9);
    return x < 0.5 ? -(Math.pow(2, 20 * x - 10) * s) / 2 : (Math.pow(2, -20 * x + 10) * s) / 2 + 1;
  },
};
/** the kinetic_weapon component as the animations read it */
export interface Kinetic { delay_ticks?: number; dismount_conditions?: { max_duration_ticks?: number }; knockback_conditions?: { max_duration_ticks?: number }; damage_conditions?: { max_duration_ticks?: number }; forward_movement?: number }
/** SpearAnimations.UseParams: how far along the raise, the sway, the lowering and the raise back a charge is */
export function useParams(kw: Kinetic, time: number) {
  const raiseEnd = kw.delay_ticks ?? 0, swayEnd = (kw.dismount_conditions?.max_duration_ticks ?? 0) + raiseEnd, swayStart = swayEnd - 20;
  const lowerEnd = (kw.knockback_conditions?.max_duration_ticks ?? 0) + raiseEnd, lowerStart = lowerEnd - 40, backEnd = (kw.damage_conditions?.max_duration_ticks ?? 0) + raiseEnd;
  const raise = progress(time, 0, raiseEnd), raiseStart = progress(raise, 0, 0.5), raiseMiddle = progress(raise, 0.5, 0.8), raiseEndP = progress(raise, 0.8, 1);
  const sway = progress(time, swayStart, swayEnd), lower = ease.outCubic(ease.inOutElastic(progress(time - 20, lowerStart, lowerEnd))), back = progress(time, backEnd - 5, backEnd);
  const intensity = 2 * ease.outCirc(sway) - 2 * ease.inCirc(back);
  return {
    raise, raiseStart, raiseMiddle, raiseEnd: raiseEndP, sway, lower, back, intensity,
    slow: Math.sin(time * 19 * (Math.PI / 180)) * intensity, fast: Math.sin(time * 30 * (Math.PI / 180)) * intensity,
  };
}
/** SpearAnimations.hitFeedbackAmount: the jolt of a charge that struck something */
export function hitFeedback(ticks: number): number { return 0.4 * (ease.outQuart(progress(ticks, 1, 3)) - ease.inOutSine(progress(ticks, 3, 10))); }
/** SpearAnimations.firstPersonUse: raised to the shoulder, held level, swaying, then lowered as the charge runs out */
export function firstPersonUse(P: Pose, kw: Kinetic, time: number, feedback: number, m: number) {
  const q = useParams(kw, time);
  P.translate(m * (q.raise * 0.15 + q.raiseEnd * -0.05 + q.sway * -0.1 + q.slow * 0.005), q.raise * -0.075 + q.raiseMiddle * 0.075 + q.fast * 0.01, q.raiseStart * 0.05 + q.raiseEnd * -0.05 + q.slow * 0.005);
  P.rotateAround(0, -65 * ease.inOutBack(q.raise) - 35 * q.lower + 100 * q.back + -0.5 * q.fast, 0, 0.1, 0);
  // (Axis.YN: about the negative y axis)
  P.rotateAround(1, -(m * (-90 * progress(q.raise, 0.5, 0.55) + 90 * q.sway + 2 * q.slow)), m * 0.15, 0, 0);
  P.translate(0, -hitFeedback(feedback), 0);
}
/** SpearAnimations.firstPersonAttack: drawn back, thrust forward, and returned */
export function firstPersonAttack(P: Pose, attack: number, m: number) {
  const s = ease.inOutSine(progress(attack, 0, 0.05)), mid = ease.outBack(progress(attack, 0.05, 0.2)), e = ease.inOutExpo(progress(attack, 0.4, 1));
  P.translate(m * 0.1 * (s - mid), -0.075 * (s - e), 0.65 * (s - mid));
  P.rotate(0, -70 * (s - e));
  P.translate(0, 0, -0.25 * (e - mid));
}
/** a part's rotations as the humanoid models keep them */
interface Arm { xRot: number; yRot: number; zRot: number }
/**
 * SpearAnimations.thirdPersonHandUse: the arm of a held spear points along the look, a little low; while it charges it rises,
 * sways and drops with the charge (`time` > 0 only for the hand that uses it)
 */
export function thirdPersonHandUse(arm: Arm, head: Arm, right: boolean, kw: Kinetic | null, time: number, low: boolean) {
  const m = right ? 1 : -1, R = Math.PI / 180;
  arm.yRot = -0.1 * m + head.yRot;
  arm.xRot = -Math.PI / 2 + head.xRot + 0.8;
  if (low) arm.xRot -= 0.9599311;
  arm.yRot = R * clamp(arm.yRot / R, -60, 60);
  arm.xRot = R * clamp(arm.xRot / R, -120, 30);
  if (time > 0 && kw) {
    const q = useParams(kw, time);
    arm.yRot += -m * q.fast * R * q.intensity;
    arm.zRot += -m * q.slow * R * q.intensity * 0.5;
    arm.xRot += R * (-40 * q.raiseStart + 30 * q.raiseMiddle + -20 * q.raiseEnd + 20 * q.lower + 10 * q.back + 0.6 * q.slow * q.intensity);
  }
}
/** SpearAnimations.thirdPersonUseItem: the spear in a charging hand pushed forward and turned to lie along the arm */
export function thirdPersonUseItem(P: Pose, kw: Kinetic, time: number, swing: number, feedback: number, right: boolean) {
  if (time === 0) return;
  const attack = ease.inQuad(progress(swing, 0.05, 0.2)), retract = ease.inOutExpo(progress(swing, 0.4, 1)), q = useParams(kw, time), m = right ? 1 : -1;
  const raised = 1 - ease.outBack(1 - q.raise), hit = hitFeedback(feedback);
  P.translate(0, -hit * 0.4, -(kw.forward_movement ?? 0) * (raised - q.back) + hit);
  // (Axis.XN: about the negative x axis)
  P.rotateAround(0, -(70 * (q.raise - q.back) - 40 * (attack - retract)), 0, -0.03125, 0.125);
  P.rotateAround(1, m * 90 * (q.raise - q.sway + 3 * retract + attack), 0, 0, 0.125);
}
/** SpearAnimations.thirdPersonAttackHand: the arm drawn up, thrust and brought back (after the body's turn is taken out) */
export function thirdPersonAttackHand(ra: Arm, la: Arm, body: Arm, swing: number, right: boolean) {
  ra.yRot -= body.yRot; la.yRot -= body.yRot; la.xRot -= body.yRot;
  const prepare = ease.inOutSine(progress(swing, 0, 0.05)), attack = ease.inQuad(progress(swing, 0.05, 0.2)), retract = ease.inOutExpo(progress(swing, 0.4, 1));
  (right ? ra : la).xRot += (90 * prepare - 120 * attack + 30 * retract) * (Math.PI / 180);
}
/** SpearAnimations.thirdPersonAttackItem: the spear tipped up and pushed out along the arm by the stab */
export function thirdPersonAttackItem(P: Pose, swing: number, forward: number) {
  if (swing <= 0) return;
  const attack = ease.inQuad(progress(swing, 0.05, 0.2)), retract = ease.inOutExpo(progress(swing, 0.4, 1));
  P.rotateAround(0, -70 * (attack - retract), 0, -0.125, 0.125);
  P.translate(0, forward * (attack - retract), 0);
}
