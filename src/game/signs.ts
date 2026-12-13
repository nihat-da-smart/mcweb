// Signs: the text on both sides of a sign (SignBlockEntity), what dyes, glow ink, ink sacs and honeycomb do to it
// (SignBlock.useItemOn and the SignApplicator items), editing it (SignBlock.useWithoutItem and setPlacedBy, with
// AbstractSignEditScreen) and the text on the board (AbstractSignRenderer with StandingSignRenderer and HangingSignRenderer).
import type { Game, Hit } from '../engine/game';
import type { BlockEntity, SignText } from './blockentity';
import type { ItemStack } from './items';
import { Pose } from '../engine/pose';
import { lightWord } from '../engine/dynamic';
import { WorldText } from '../engine/worldtext';
import { SignEditScreen } from '../ui/signedit';
/** a line's text without its formatting codes */
const plainLine = (s: string) => (s.indexOf('\u00a7') < 0 ? s : s.replace(/\u00a7#[0-9a-fA-F]{6}|\u00a7./g, ''));
/** the formatting codes a line starts with (the style of its component) */
const leadingCodes = (s: string) => /^(?:\u00a7#[0-9a-fA-F]{6}|\u00a7.)*/.exec(s)?.[0] ?? '';

/** DyeColor.getTextColor */
export const TEXT_COLOR: Record<string, number> = {
  white: 0xffffff, orange: 0xff681f, magenta: 0xff00ff, light_blue: 0x9ac0cd, yellow: 0xffff00, lime: 0xbfff00, pink: 0xff69b4, gray: 0x808080,
  light_gray: 0xd3d3d3, cyan: 0x00ffff, purple: 0xa020f0, blue: 0x0000ff, brown: 0x8b4513, green: 0x00ff00, red: 0xff0000, black: 0x000000,
};
// Direction.toYRot
const YROT: Record<string, number> = { south: 0, west: 90, north: 180, east: 270 };
// the centre of a wall sign's box (WallSignBlock.getSignHitboxCenterPosition): against the block behind it
const WALL_CENTER: Record<string, number[]> = { north: [0.5, 0.53125, 0.9375], south: [0.5, 0.53125, 0.0625], west: [0.9375, 0.53125, 0.5], east: [0.0625, 0.53125, 0.5] };
const STANDING = 1, WALL = 2, CEILING_HANGING = 3, WALL_HANGING = 4;

export const emptySignText = (): SignText => ({ lines: ['', '', '', ''], color: 'black', glow: false });
const opaque = (rgb: number) => (rgb | 0xff000000) >>> 0;
/** AbstractSignRenderer.getDarkColor: the colour at four tenths, or a pale cream round black glowing text */
export function signDarkColor(t: SignText): number {
  const c = TEXT_COLOR[t.color] ?? 0;
  if (c === 0 && t.glow) return 0xfff0ebcc;
  return opaque((Math.trunc(((c >> 16) & 255) * 0.4) << 16) | (Math.trunc(((c >> 8) & 255) * 0.4) << 8) | Math.trunc((c & 255) * 0.4));
}
/** Mth.wrapDegrees */
const wrap = (d: number) => { let r = d % 360; if (r >= 180) r -= 360; if (r < -180) r += 360; return r; };

export class Signs {
  private P = new Pose(); private kinds: Uint8Array | null = null;
  readonly text: WorldText;
  constructor(private g: Game) { this.text = new WorldText(g.uiAssets); }
  /** the kind of sign a block state is (0: none) */
  kind(state: number): number {
    if (!this.kinds) {
      const g = this.g, k = (this.kinds = new Uint8Array(g.info.count));
      for (let s = 0; s < k.length; s++) {
        const n = g.blocks.name(s), is = (c: string) => g.info.isA(n, c);
        k[s] = is('StandingSignBlock') ? STANDING : is('WallSignBlock') ? WALL : is('CeilingHangingSignBlock') ? CEILING_HANGING : is('WallHangingSignBlock') ? WALL_HANGING : 0;
      }
    }
    return this.kinds[state];
  }
  hanging(state: number): boolean { return this.kind(state) >= CEILING_HANGING; }
  /** SignBlockEntity.getMaxTextLineWidth and getTextLineHeight */
  maxWidth(state: number): number { return this.hanging(state) ? 60 : 90; }
  lineHeight(state: number): number { return this.hanging(state) ? 9 : 10; }
  /** SignBlock.getWoodType: the wood of the block's name */
  wood(state: number): string { return this.g.blocks.name(state).replace(/_(wall_)?(hanging_)?sign$/, ''); }
  /** SignBlock.getYRotationDegrees */
  yRot(state: number): number {
    const b = this.g.blocks, k = this.kind(state);
    return k === WALL || k === WALL_HANGING ? YROT[b.get(state, 'facing') ?? 'north'] ?? 0 : +(b.get(state, 'rotation') ?? 0) * 22.5;
  }
  side(e: BlockEntity, front: boolean): SignText { return (front ? e.front : e.back) ?? emptySignText(); }
  /** SignBlockEntity.getSlotPlayerIsFacing: the front when the player is on its side of the sign */
  facingFront(e: BlockEntity, state: number): boolean {
    const p = this.g.player, c = this.kind(state) === WALL ? WALL_CENTER[this.g.blocks.get(state, 'facing') ?? 'north'] : [0.5, 0.5, 0.5];
    const xd = p.x - (e.x + c[0]), zd = p.z - (e.z + c[2]), playerYRot = (Math.atan2(zd, xd) * 180) / Math.PI - 90;
    return Math.abs(wrap(playerYRot - this.yRot(state))) <= 90;
  }
  /** SignText.hasMessage: a line with something in it (its formatting codes are not) */
  private hasMessage(t: SignText): boolean { return t.lines.some((l) => plainLine(l).length > 0); }
  /** SignBlockEntity.setText (markUpdated) */
  setSide(e: BlockEntity, front: boolean, t: SignText) { if (front) e.front = t; else e.back = t; this.g.world.markUnsaved(e.x, e.z); }

  /**
   * SignBlock.useItemOn, then useWithoutItem for the main hand: an applicator in the hand works on the side the player
   * faces, otherwise the side opens for editing. 0 when the sign lets the click go on to the item (a hanging sign hung under
   * another, a player who may not build).
   */
  use(h: Hit, held: ItemStack | null, hand: number): number {
    const g = this.g, sv = g.survival, k = this.kind(h.state); if (!k) return 0;
    const e = sv.blockEntities.ensure(h.x, h.y, h.z); if (!e) return 0;
    // CeilingHangingSignBlock and WallHangingSignBlock.shouldTryToChainAnotherHangingSign: a hanging sign goes under it
    if (held && k >= CEILING_HANGING && /_hanging_sign$/.test(held.id)) {
      const facing = ['down', 'up', 'north', 'south', 'west', 'east'].indexOf(g.blocks.get(h.state, 'facing') ?? 'north');
      if (k === CEILING_HANGING ? h.face === 0 : h.face >> 1 !== facing >> 1) return 0;
    }
    const front = this.facingFront(e, h.state), text = this.side(e, front), at: [number, number, number] = [h.x + 0.5, h.y + 0.5, h.z + 0.5];
    const app = held ? this.applicator(held) : null;
    if (app && sv.mayBuild && !e.waxed && app.can(text) && app.apply(e, front, text)) {
      g.sounds.play(app.sound, 1, 1, at);
      sv.stats.award('used', held!.id);
      sv.consumeHeld();
      // (SignBlock.useItemOn: GameEvent.BLOCK_CHANGE by the player)
      g.vibes.atBlock('block_change', h.x, h.y, h.z, g.mobs.player, h.state);
      return 1;
    }
    // useWithoutItem (TRY_WITH_EMPTY_HAND: the main hand only)
    if (hand !== 0) return 0;
    if (e.waxed) { g.sounds.play(this.hanging(h.state) ? 'block.hanging_sign.waxed_interact_fail' : 'block.sign.waxed_interact_fail', 1, 1, at); return 1; }
    if (!sv.mayBuild) return 0;
    this.openEdit(e, front);
    return 1;
  }
  /** the SignApplicator items: dyes colour the text, glow ink lights it, an ink sac darkens it again, honeycomb waxes the sign */
  private applicator(held: ItemStack): { can: (t: SignText) => boolean; apply: (e: BlockEntity, front: boolean, t: SignText) => boolean; sound: string } | null {
    const g = this.g, id = held.id, dye = /_dye$/.test(id) ? (g.itemData.get(id, 'dye') as string | undefined) : undefined;
    if (dye) return { can: (t) => this.hasMessage(t), sound: 'item.dye.use', apply: (e, f, t) => { if (t.color === dye) return false; this.setSide(e, f, { ...t, color: dye }); return true; } };
    if (id === 'glow_ink_sac') return { can: (t) => this.hasMessage(t), sound: 'item.glow_ink_sac.use', apply: (e, f, t) => { if (t.glow) return false; this.setSide(e, f, { ...t, glow: true }); return true; } };
    if (id === 'ink_sac') return { can: (t) => this.hasMessage(t), sound: 'item.ink_sac.use', apply: (e, f, t) => { if (!t.glow) return false; this.setSide(e, f, { ...t, glow: false }); return true; } };
    if (id === 'honeycomb') return {
      can: () => true, sound: 'item.honeycomb.wax_on',
      // SignBlockEntity.setWaxed, and level event 3003: wax shines off every face of the block
      apply: (e) => { if (e.waxed) return false; e.waxed = true; g.world.markUnsaved(e.x, e.z); this.waxParticles(e.x, e.y, e.z); return true; },
    };
    return null;
  }
  /** ParticleUtils.spawnParticlesOnBlockFaces with wax_on, three to five on each face */
  waxParticles(x: number, y: number, z: number) {
    const fx = this.g.effects, R = () => Math.random() - 0.5;
    for (const [sx, sy, sz] of [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]]) {
      const n = 3 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) {
        const vx = R(), vy = R(), vz = R();
        fx.spawn('wax_on', x + 0.5 + (sx === 0 ? R() : sx * 0.55), y + 0.5 + (sy === 0 ? R() : sy * 0.55), z + 0.5 + (sz === 0 ? R() : sz * 0.55), sx === 0 ? vx : 0, sy === 0 ? vy : 0, sz === 0 ? vz : 0);
      }
    }
  }
  /** SignBlock.setPlacedBy: a sign the player puts up opens for its front text */
  placed(state: number, x: number, y: number, z: number) {
    if (!this.kind(state)) return;
    const e = this.g.survival.blockEntities.ensure(x, y, z); if (!e || e.waxed) return;
    this.openEdit(e, true);
  }
  /** SignBlock.openTextEdit: SignEditScreen or HangingSignEditScreen for one side */
  /** `done`: on a server, the lines as the editor closes (ServerboundSignUpdatePacket) */
  openEdit(e: BlockEntity, front: boolean, done?: (lines: string[]) => void) {
    const g = this.g, state = g.world.getState(e.x, e.y, e.z), name = g.blocks.name(state), t = this.side(e, front);
    // (the editor has the lines' text; a line typed goes on in the style its component had, SignBlockEntity.setMessages)
    const lines = [0, 1, 2, 3].map((i) => plainLine(t.lines[i] ?? ''));
    g.survival.stopDestroy();
    g.ui.open(new SignEditScreen(g.uiAssets, {
      lines, maxWidth: this.maxWidth(state), lineHeight: this.lineHeight(state), hanging: this.hanging(state), wall: this.kind(state) === WALL, wood: this.wood(state), done,
      textColor: t.glow ? opaque(TEXT_COLOR[t.color] ?? 0) : signDarkColor(t),
      // AbstractSignEditScreen.setMessage: the sign shows the lines as they are typed
      set: (i, s) => { const cur = this.side(e, front); const l = cur.lines.slice(); l[i] = s ? leadingCodes(cur.lines[i] ?? '') + s : ''; this.setSide(e, front, { ...cur, lines: l }); },
      // isValid: the sign is still there and within reach (plus four blocks)
      valid: () => {
        if (g.survival.blockEntities.get(e.x, e.y, e.z) !== e || g.blocks.name(g.world.getState(e.x, e.y, e.z)) !== name || g.survival.dead) return false;
        const p = g.player, ex = p.x, ey = p.y + p.eyeHeight, ez = p.z, r = g.reach + 4;
        const dx = Math.max(e.x - ex, 0, ex - e.x - 1), dy = Math.max(e.y - ey, 0, ey - e.y - 1), dz = Math.max(e.z - ez, 0, ez - e.z - 1);
        return dx * dx + dy * dy + dz * dz < r * r;
      },
    }));
  }

  /** AbstractSignRenderer.submit for every sign with text within 64 blocks */
  draw(cx: number, cy: number, cz: number) {
    const g = this.g, out = g.special.batches, P = this.P, p = g.player, eye = [p.x, p.y + p.eyeHeight, p.z];
    for (const e of g.survival.blockEntities.signs()) {
      if (!e.front && !e.back) continue;
      const mx = e.x + 0.5, my = e.y + 0.5, mz = e.z + 0.5;
      if ((mx - cx) ** 2 + (my - cy) ** 2 + (mz - cz) ** 2 > 64 * 64 || !g.world.isLoaded(e.x, e.z)) continue;
      const st = g.world.getState(e.x, e.y, e.z), k = this.kind(st); if (!k) continue;
      const lh = this.lineHeight(st), maxW = this.maxWidth(st), angle = this.yRot(st), l = g.world.getLight(e.x, e.y, e.z), lw = lightWord(l < 0 ? 0xf0 : l);
      // isOutlineVisible: glowing text is outlined near the camera
      const near = (eye[0] - mx) ** 2 + (eye[1] - my) ** 2 + (eye[2] - mz) ** 2 < 256;
      for (const front of [true, false]) {
        const t = front ? e.front : e.back; if (!t || !this.hasMessage(t)) continue;
        P.reset(); P.translate(e.x - cx, e.y - cy, e.z - cz);
        if (k >= CEILING_HANGING) {
          // HangingSignRenderer.textTransformation
          P.translate(0.5, 0.9375, 0.5); P.rotate(1, -angle); P.translate(0, -0.3125, 0);
          if (!front) P.rotate(1, 180);
          P.translate(0, -0.32, 0.073); P.scale(0.0140625, -0.0140625, 0.0140625);
        } else {
          // StandingSignRenderer.textTransformation
          P.translate(0.5, 0.5, 0.5); P.rotate(1, -angle);
          if (k === WALL) P.translate(0, -0.3125, -0.4375);
          if (!front) P.rotate(1, 180);
          P.translate(0, 0.33333334, 0.046666667); P.scale(0.010416667, -0.010416667, 0.010416667);
        }
        // submitSignText: dark text in the light of the block, or glowing text in its own colour at full light
        const dark = signDarkColor(t), color = t.glow ? opaque(TEXT_COLOR[t.color] ?? 0) : dark;
        const outline = t.glow && ((TEXT_COLOR[t.color] ?? 0) === 0 || near) ? dark : 0, light = t.glow ? lightWord(0xff) : lw, mid = 2 * lh;
        for (let i = 0; i < 4; i++) {
          const line = this.text.fit(t.lines[i] ?? '', maxW);
          if (line) this.text.draw(out, P, line, -Math.floor(this.text.width(line) / 2), i * lh - mid, color, light, outline);
        }
      }
    }
  }
}
