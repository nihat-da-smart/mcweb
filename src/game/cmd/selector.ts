// What a command argument reads into: entity selectors (EntitySelector), ranges (MinMaxBounds) and coordinates
// (WorldCoordinates, LocalCoordinates), with how each is turned into entities or a position for the source running it.
import type { Game } from '../../engine/game';
import type { Box, Ent } from './ents';
import { CmdError, type Source, type Vec3 } from './source';
import { sinT, cosT } from '../../gen/num';

/** MinMaxBounds: either end may be open */
export interface Range { min?: number; max?: number }
export const inRange = (r: Range, v: number) => !(r.min !== undefined && r.min > v) && !(r.max !== undefined && r.max < v);
/** matchesSqr: against a squared distance */
export const inRangeSqr = (r: Range, d2: number) => !(r.min !== undefined && r.min * r.min > d2) && !(r.max !== undefined && r.max * r.max < d2);

export type Pred = (e: Ent, g: Game) => boolean;
export type Order = 'arbitrary' | 'nearest' | 'furthest' | 'random';
/** EntitySelector as EntitySelectorParser.getSelector builds it */
export interface Selector {
  max: number; includesEntities: boolean; worldLimited: boolean; preds: Pred[]; distance: Range | null;
  x?: number; y?: number; z?: number; /** the box, relative to the position */ aabb: Box | null; order: Order;
  current: boolean; playerName: string | null; uuid: string | null; /** limitToType */ type: string | null; usesSelector: boolean;
}

/** findEntities: names and uuids directly, @s from the source, else everything that passes, sorted and limited */
export function findEntities(sel: Selector, src: Source): Ent[] {
  const ents = src.game.cmdEntities;
  if (!sel.includesEntities) return findPlayers(sel, src);
  if (sel.playerName !== null) return sel.playerName === src.game.playerName ? [ents.player()] : [];
  if (sel.uuid !== null) { const e = ents.byUuid(sel.uuid); return e ? [e] : []; }
  const pos = position(sel, src), box = absoluteBox(sel, pos), test = predicate(sel, pos, box, src.game);
  if (sel.current) return src.entity && test(src.entity) ? [src.entity] : [];
  const limit = sel.order === 'arbitrary' ? sel.max : Infinity, out: Ent[] = [];
  for (const e of ents.all()) { if (out.length >= limit) break; if ((sel.type === null || e.type === sel.type) && test(e)) out.push(e); }
  return sortAndLimit(sel, pos, out);
}
/** findPlayers: the one player, when it passes */
export function findPlayers(sel: Selector, src: Source): Ent[] {
  const g = src.game, ents = g.cmdEntities;
  if (sel.playerName !== null) return sel.playerName === g.playerName ? [ents.player()] : [];
  if (sel.uuid !== null) { const p = ents.player(); return p.uuid === sel.uuid ? [p] : []; }
  const pos = position(sel, src), box = absoluteBox(sel, pos), test = predicate(sel, pos, box, g);
  if (sel.current) return src.entity?.isPlayer && test(src.entity) ? [src.entity] : [];
  const p = ents.player();
  return test(p) ? sortAndLimit(sel, pos, [p]) : [];
}
const position = (sel: Selector, src: Source): Vec3 => [sel.x ?? src.pos[0], sel.y ?? src.pos[1], sel.z ?? src.pos[2]];
const absoluteBox = (sel: Selector, p: Vec3): Box | null => (sel.aabb ? [sel.aabb[0] + p[0], sel.aabb[1] + p[1], sel.aabb[2] + p[2], sel.aabb[3] + p[0], sel.aabb[4] + p[1], sel.aabb[5] + p[2]] : null);
function predicate(sel: Selector, pos: Vec3, box: Box | null, g: Game): (e: Ent) => boolean {
  return (e) => {
    for (const p of sel.preds) if (!p(e, g)) return false;
    if (box) { const b = e.box(); if (!(box[0] < b[3] && box[3] > b[0] && box[1] < b[4] && box[4] > b[1] && box[2] < b[5] && box[5] > b[2])) return false; }
    if (sel.distance) { const dx = e.x - pos[0], dy = e.y - pos[1], dz = e.z - pos[2]; if (!inRangeSqr(sel.distance, dx * dx + dy * dy + dz * dz)) return false; }
    return true;
  };
}
function sortAndLimit(sel: Selector, p: Vec3, list: Ent[]): Ent[] {
  if (list.length > 1) {
    const d = (e: Ent) => (e.x - p[0]) ** 2 + (e.y - p[1]) ** 2 + (e.z - p[2]) ** 2;
    if (sel.order === 'nearest') list.sort((a, b) => d(a) - d(b));
    else if (sel.order === 'furthest') list.sort((a, b) => d(b) - d(a));
    else if (sel.order === 'random') for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  }
  return list.slice(0, Math.min(sel.max, list.length));
}
/** checkPermissions: selectors (anything starting with @) need the rights of a game master */
function checkPerm(sel: Selector, src: Source) { if (sel.usesSelector && !src.has(2)) throw new CmdError(src.game.uiAssets.tr('argument.entity.selector.not_allowed')); }
/** EntityArgument.getEntities: at least one */
export function getEntities(sel: Selector, src: Source): Ent[] {
  checkPerm(sel, src); const l = findEntities(sel, src);
  if (!l.length) throw new CmdError(src.game.uiAssets.tr('argument.entity.notfound.entity'));
  return l;
}
/** EntityArgument.getOptionalEntities: possibly none */
export function getOptionalEntities(sel: Selector, src: Source): Ent[] { checkPerm(sel, src); return findEntities(sel, src); }
/** EntityArgument.getEntity: exactly one */
export function getEntity(sel: Selector, src: Source): Ent {
  checkPerm(sel, src); const l = findEntities(sel, src);
  if (!l.length) throw new CmdError(src.game.uiAssets.tr('argument.entity.notfound.entity'));
  if (l.length > 1) throw new CmdError(src.game.uiAssets.tr('argument.entity.toomany'));
  return l[0];
}
/** EntityArgument.getPlayers: at least one player */
export function getPlayers(sel: Selector, src: Source): Ent[] {
  checkPerm(sel, src); const l = findPlayers(sel, src);
  if (!l.length) throw new CmdError(src.game.uiAssets.tr('argument.entity.notfound.player'));
  return l;
}
/** EntityArgument.getOptionalPlayers: possibly none */
export function getOptionalPlayers(sel: Selector, src: Source): Ent[] { checkPerm(sel, src); return findPlayers(sel, src); }
/** EntityArgument.getPlayer: the one player */
export function getPlayer(sel: Selector, src: Source): Ent {
  checkPerm(sel, src); const l = findPlayers(sel, src);
  if (l.length !== 1) throw new CmdError(src.game.uiAssets.tr('argument.entity.notfound.player'));
  return l[0];
}
/** the selector of @s (what an omitted target means) */
export const SELF: Selector = { max: 1, includesEntities: true, worldLimited: false, preds: [], distance: null, aabb: null, order: 'arbitrary', current: true, playerName: null, uuid: null, type: null, usesSelector: false };

// ---------------- coordinates
/** WorldCoordinate: a number, or ~ and an offset */
export interface WC { rel: boolean; v: number }
/** WorldCoordinates (x y z), or LocalCoordinates (^left ^up ^forwards) */
export type Coords = { local: false; x: WC; y: WC; z: WC } | { local: true; left: number; up: number; fwd: number };
/** Coordinates.getPosition */
export function posOf(c: Coords, src: Source): Vec3 {
  if (!c.local) { const p = src.pos; return [c.x.rel ? p[0] + c.x.v : c.x.v, c.y.rel ? p[1] + c.y.v : c.y.v, c.z.rel ? p[2] + c.z.v : c.z.v]; }
  // LocalCoordinates.XYZ.getPosition: along the source's facing, from its anchored position (Mth.sin and cos: the table)
  const [yaw, pitch] = src.rot, p = src.anchored(), f = Math.fround, R = f(Math.PI / 180);
  const yc = cosT(f(f(yaw + 90) * R)), ys = sinT(f(f(yaw + 90) * R)), xc = cosT(f(-pitch * R)), xs = sinT(f(-pitch * R));
  const xcu = cosT(f(f(-pitch + 90) * R)), xsu = sinT(f(f(-pitch + 90) * R));
  const fw: Vec3 = [yc * xc, xs, ys * xc], up: Vec3 = [yc * xcu, xsu, ys * xcu];
  const left: Vec3 = [-(fw[1] * up[2] - fw[2] * up[1]), -(fw[2] * up[0] - fw[0] * up[2]), -(fw[0] * up[1] - fw[1] * up[0])];
  return [0, 1, 2].map((i) => p[i] + (fw[i] * c.fwd + up[i] * c.up + left[i] * c.left)) as Vec3;
}
/** Vec2Argument and ColumnPosArgument: x and z, or (26.4) ^left ^forwards along the source's facing */
export type Coords2 = [WC, WC] | { local: true; left: number; fwd: number };
/** Coordinates.getPosition of two coordinates: x and z (LocalCoordinates.XZ.apply: only the yaw counts, the height stays) */
export function xzOf(c: Coords2, src: Source): [number, number] {
  if (Array.isArray(c)) { const p = src.pos; return [c[0].rel ? p[0] + c[0].v : c[0].v, c[1].rel ? p[2] + c[1].v : c[1].v]; }
  const p = src.anchored(), f = Math.fround, a = f(f(src.rot[0] + 90) * f(Math.PI / 180)), yc = cosT(a), ys = sinT(a);
  // (forwards (cos, 0, sin); left, its cross with up turned round: (sin, 0, -cos))
  return [p[0] + (yc * c.fwd + ys * c.left), p[2] + (ys * c.fwd + -yc * c.left)];
}
/** Coordinates.getBlockPos: the block the position is in */
export const blockPosOf = (c: Coords, src: Source): Vec3 => posOf(c, src).map(Math.floor) as Vec3;
/** RotationArgument: yaw and pitch, ~ from the source's */
export interface Rot { yaw: WC; pitch: WC }
export const rotOf = (r: Rot, src: Source): [number, number] => [Math.fround(r.yaw.rel ? src.rot[0] + r.yaw.v : r.yaw.v), Math.fround(r.pitch.rel ? src.rot[1] + r.pitch.v : r.pitch.v)];
