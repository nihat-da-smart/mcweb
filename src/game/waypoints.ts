// Waypoints and the locator bar (WaypointTransmitter, ServerWaypointManager, TrackedWaypoint, LocatorBar, WaypointStyle):
// living things whose waypoint transmit range reaches the player show as dots on the locator bar, in the direction they
// are from the camera: at their eyes while their chunk is within the view distance, at the middle of their chunk beyond
// that, and only by their bearing when they are more than 332 blocks away.
import type { Game } from '../engine/game';
import { Mob } from './mobs/entity';
import { kindBase } from './attributes';

/** Waypoint.Icon: a style of waypoint_style (minecraft:default unless set) and a colour of its own (else the team's, else one from the UUID) */
export interface WaypointIcon { style?: string; color?: number }
export interface TrackedWaypoint { mob: Mob | null; uuid: string; style: string; color: number; angle: number; pitch: -1 | 0 | 1; dist: number }
/** a waypoint a server tracks for the player (ClientboundTrackedWaypointPacket's TrackedWaypoint): where it is, by kind */
export interface ServerWaypoint {
  /** its UUID (a living thing's), or a name */
  id: string; byUuid: boolean;
  style: string; color: number | null;
  kind: 'empty' | 'vec3i' | 'chunk' | 'azimuth';
  x: number; y: number; z: number; angle: number;
}
/** String.hashCode */
const stringHash = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; return h; };

/** TeamColor.rgb (black is drawn a dark grey) */
export const TEAM_RGB: Record<string, number> = {
  black: 0x303030, dark_blue: 0x0000aa, dark_green: 0x00aa00, dark_aqua: 0x00aaaa, dark_red: 0xaa0000, dark_purple: 0xaa00aa, gold: 0xffaa00, gray: 0xaaaaaa,
  dark_gray: 0x555555, blue: 0x5555ff, green: 0x55ff55, aqua: 0x55ffff, red: 0xff5555, light_purple: 0xff55ff, yellow: 0xffff55, white: 0xffffff,
};
/** UUID.hashCode: the two halves of the 128 bits folded together */
export function uuidHash(uuid: string): number {
  const h = uuid.replace(/-/g, '').padStart(32, '0');
  const hi = BigInt.asIntN(64, BigInt('0x' + h.slice(0, 16))), lo = BigInt.asIntN(64, BigInt('0x' + h.slice(16))), x = hi ^ lo;
  return Number(BigInt.asIntN(32, x >> 32n)) ^ Number(BigInt.asIntN(32, x));
}
/** ARGB.setBrightness: the colour's hue and saturation at another brightness */
export function setBrightness(color: number, brightness: number): number {
  const f = Math.fround, r = (color >> 16) & 255, g = (color >> 8) & 255, b = color & 255, max = Math.max(r, g, b), min = Math.min(r, g, b), range = f(max - min);
  const sat = max !== 0 ? f(range / max) : 0;
  let hue = 0;
  if (sat !== 0) {
    const cr = f((max - r) / range), cg = f((max - g) / range), cb = f((max - b) / range);
    hue = r === max ? f(cb - cg) : g === max ? f(2 + cr - cb) : f(4 + cg - cr);
    hue = f(hue / 6); if (hue < 0) hue = f(hue + 1);
  }
  const round = (v: number) => Math.floor(f(v * 255) + 0.5);
  if (sat === 0) { const v = round(brightness); return (v << 16) | (v << 8) | v; }
  const seg = f((hue - Math.floor(hue)) * 6), off = f(seg - Math.floor(seg));
  const p = f(brightness * f(1 - sat)), q = f(brightness * f(1 - f(sat * off))), t = f(brightness * f(1 - f(sat * f(1 - off))));
  const B = round(brightness), P = round(p), Q = round(q), T = round(t);
  switch (Math.trunc(seg)) {
    case 0: return (B << 16) | (T << 8) | P;
    case 1: return (Q << 16) | (B << 8) | P;
    case 2: return (P << 16) | (B << 8) | T;
    case 3: return (P << 16) | (Q << 8) | B;
    case 4: return (T << 16) | (P << 8) | B;
    default: return (B << 16) | (P << 8) | Q;
  }
}
/** Mth.wrapDegrees */
const wrap = (d: number) => { d %= 360; if (d >= 180) d -= 360; if (d < -180) d += 360; return d; };
/** ChunkTrackingView.isWithinDistance: in view, one chunk of slack each way, a circle */
const inView = (cx: number, cz: number, px: number, pz: number, d: number) => { const dx = Math.max(0, Math.abs(cx - px) - 1), dz = Math.max(0, Math.abs(cz - pz) - 1); return dx * dx + dz * dz < d * d; };

/** the camera the bar is drawn for: where it is and looks, and its field of view */
export interface WaypointCamera { x: number; y: number; z: number; yaw: number; pitch: number; fov: number; aspect: number }
/**
 * The waypoints the player tracks (ServerWaypointManager: transmitters whose range and the player's receive range both
 * reach), each with its angle to the camera (LocatorBar draws those within 60 degrees), whether it is above or below the
 * view, and its distance (for the style's sprite).
 */
export function trackedWaypoints(g: Game, partial: number, cam: WaypointCamera): TrackedWaypoint[] {
  const out: TrackedWaypoint[] = [];
  if (g.remote) return serverWaypoints(g, partial, cam);
  if (g.rules.locatorBar === false) return out;
  const p = g.player, sv = g.survival, spectator = sv.spectator;
  const receive = sv.attribute('waypoint_receive_range', kindBase('player', 'waypoint_receive_range') ?? 6.0e7);
  const pcx = Math.floor(p.x) >> 4, pcz = Math.floor(p.z) >> 4, view = g.options.renderDistance;
  const yr = (cam.yaw * Math.PI) / 180, pr = (cam.pitch * Math.PI) / 180, cot = 1 / Math.tan(((cam.fov / 2) * Math.PI) / 180);
  // the camera's axes: forward, up (Camera: yaw about y, then pitch)
  const fw = [-Math.sin(yr) * Math.cos(pr), -Math.sin(pr), Math.cos(yr) * Math.cos(pr)], up = [-Math.sin(yr) * Math.sin(pr), Math.cos(pr), Math.cos(yr) * Math.sin(pr)];
  const horizon = cam.pitch <= -90 ? -Infinity : cam.pitch >= 90 ? Infinity : Math.tan(pr) / Math.tan(((cam.fov / 2) * Math.PI) / 180);
  for (const m of g.mobs.list) {
    if (m.removed || !m.alive || !m.hasOwnAttrs) continue;
    // LivingEntity.isTransmittingWaypoint (a carved pumpkin or a head takes the range away)
    const transmit = m.attrValue('waypoint_transmit_range');
    if (!(transmit > 0)) continue;
    // WaypointTransmitter.doesSourceIgnoreReceiver: out of range of either (a spectator receives everything; never what one rides)
    const dist = Math.hypot(m.x - p.x, m.y - p.y, m.z - p.z);
    if (!spectator) { let v: unknown = p.vehicle, rides = false; while (v instanceof Mob) { if (v === m) { rides = true; break; } v = v.vehicle; } if (rides || dist >= Math.min(transmit, receive)) continue; }
    const icon = (m.data.waypoint ?? {}) as WaypointIcon, uuid = g.cmdEntities.mob(m).uuid;
    // Waypoint.Icon.cloneAndAssignStyle: its own colour, else its team's
    const team = g.scoreboard.teamOfHolder(uuid), teamRgb = team && team.color !== 'reset' ? TEAM_RGB[team.color] : undefined;
    const color = icon.color ?? teamRgb ?? setBrightness(uuidHash(uuid), 0.9);
    let angle: number, pitch: -1 | 0 | 1 = 0, d: number;
    const horizonPitch = (): -1 | 0 | 1 => (horizon < -1 ? -1 : horizon > 1 ? 1 : 0);
    if (dist > 332) {
      // AzimuthWaypoint: the bearing from the source to the player, turned a quarter
      const a = Math.fround(Math.atan2(p.x - m.x, -(p.z - m.z)));
      angle = wrap(Math.fround(a * Math.fround(180 / Math.PI)) - cam.yaw); pitch = horizonPitch(); d = Infinity;
    } else if (!inView(Math.floor(m.x) >> 4, Math.floor(m.z) >> 4, pcx, pcz, view)) {
      // ChunkWaypoint: the middle of its chunk at the camera's height
      const cx = (Math.floor(m.x) >> 4) * 16 + 8.5, cz = (Math.floor(m.z) >> 4) * 16 + 8.5, cy = Math.floor(cam.y) + 0.5;
      angle = wrap(Math.fround(Math.atan2(cam.x - cx, -(cam.z - cz))) * Math.fround(180 / Math.PI) - cam.yaw); pitch = horizonPitch();
      d = Math.hypot(p.x - cx, p.y - (Math.floor(p.y) + 0.5), p.z - cz);
    } else {
      // Vec3iWaypoint: at its eyes (the block it stands in for the distance)
      const ex = m.ox + (m.x - m.ox) * partial, ey = m.oy + (m.y - m.oy) * partial + m.eyeHeight, ez = m.oz + (m.z - m.oz) * partial;
      angle = wrap(Math.fround(Math.atan2(cam.x - ex, -(cam.z - ez))) * Math.fround(180 / Math.PI) - cam.yaw);
      const vx = ex - cam.x, vy = ey - cam.y, vz = ez - cam.z, zc = vx * fw[0] + vy * fw[1] + vz * fw[2], yc = vx * up[0] + vy * up[1] + vz * up[2];
      // (GameRenderer.projectPointToScreen: behind the camera the picture is upside down)
      const behind = zc < 0, y = zc !== 0 ? (yc * cot) / zc : 0, front = behind ? -y : y;
      pitch = front < -1 ? -1 : front > 1 ? 1 : behind ? (y > 0 ? 1 : y < 0 ? -1 : 0) : 0;
      d = Math.hypot(p.x - (Math.floor(m.x) + 0.5), p.y - (Math.floor(m.y) + 0.5), p.z - (Math.floor(m.z) + 0.5));
    }
    out.push({ mob: m, uuid, style: icon.style ?? 'minecraft:default', color, angle, pitch, dist: d });
  }
  return out;
}
/**
 * The waypoints a server sent (ClientWaypointManager.forEachWaypoint, farthest first), as LocatorBar reads them: the angle
 * to the camera (a living thing in view near its waypoint at its eyes), above or below the view, and the distance
 */
function serverWaypoints(g: Game, partial: number, cam: WaypointCamera): TrackedWaypoint[] {
  const r = g.remote!, p = g.player, out: TrackedWaypoint[] = [];
  const self = (g.spectated ? g.spectated.uuid : r.cfg.profile.uuid).replace(/-/g, '').toLowerCase();
  const pr = (cam.pitch * Math.PI) / 180, yr = (cam.yaw * Math.PI) / 180, cot = 1 / Math.tan(((cam.fov / 2) * Math.PI) / 180);
  const fw = [-Math.sin(yr) * Math.cos(pr), -Math.sin(pr), Math.cos(yr) * Math.cos(pr)], up = [-Math.sin(yr) * Math.sin(pr), Math.cos(pr), Math.cos(yr) * Math.sin(pr)];
  const horizon = cam.pitch <= -90 ? -Infinity : cam.pitch >= 90 ? Infinity : Math.tan(pr) / Math.tan(((cam.fov / 2) * Math.PI) / 180);
  const horizonPitch = (): -1 | 0 | 1 => (horizon < -1 ? -1 : horizon > 1 ? 1 : 0);
  const bearing = (x: number, z: number) => wrap(Math.fround(Math.atan2(cam.x - x, -(cam.z - z))) * Math.fround(180 / Math.PI) - cam.yaw);
  // (the entity a waypoint stands for, where the client has it)
  const at = (w: ServerWaypoint): Mob | null => (w.byUuid ? r.ents.mobOf(w.id) : null);
  for (const w of r.waypoints.values()) {
    if (w.kind === 'empty' || (w.byUuid && w.id.replace(/-/g, '').toLowerCase() === self)) continue;
    const color = w.color ?? setBrightness(w.byUuid ? uuidHash(w.id) : stringHash(w.id), 0.9);
    let angle: number, pitch: -1 | 0 | 1 = 0, dist: number, mob: Mob | null = null;
    if (w.kind === 'azimuth') { angle = wrap(Math.fround(w.angle * Math.fround(180 / Math.PI)) - cam.yaw); pitch = horizonPitch(); dist = Infinity; }
    else if (w.kind === 'chunk') {
      const cx = w.x * 16 + 8.5, cz = w.z * 16 + 8.5;
      angle = bearing(cx, cz); pitch = horizonPitch();
      dist = Math.hypot(p.x - cx, p.y - (Math.floor(p.y) + 0.5), p.z - cz);
    } else {
      // Vec3iWaypoint.position: the entity's eyes when it is within three blocks of its waypoint, else the waypoint's block
      const m = at(w);
      let ex = w.x + 0.5, ey = w.y + 0.5, ez = w.z + 0.5;
      if (m && Math.abs(Math.floor(m.x) - w.x) + Math.abs(Math.floor(m.y) - w.y) + Math.abs(Math.floor(m.z) - w.z) <= 3) {
        mob = m; ex = m.ox + (m.x - m.ox) * partial; ey = m.oy + (m.y - m.oy) * partial + m.eyeHeight; ez = m.oz + (m.z - m.oz) * partial;
      }
      angle = bearing(ex, ez);
      const vx = ex - cam.x, vy = ey - cam.y, vz = ez - cam.z, zc = vx * fw[0] + vy * fw[1] + vz * fw[2], yc = vx * up[0] + vy * up[1] + vz * up[2];
      const behind = zc < 0, y = zc !== 0 ? (yc * cot) / zc : 0, front = behind ? -y : y;
      pitch = front < -1 ? -1 : front > 1 ? 1 : behind ? (y > 0 ? 1 : y < 0 ? -1 : 0) : 0;
      dist = Math.hypot(p.x - (w.x + 0.5), p.y - (w.y + 0.5), p.z - (w.z + 0.5));
    }
    out.push({ mob, uuid: w.id, style: w.style, color, angle, pitch, dist });
  }
  // (farthest first: the near ones are drawn over them)
  return out.sort((a, b) => b.dist - a.dist);
}
/** WaypointStyle.sprite: the first sprite nearer than its near distance, the last from its far distance on, those between spread over the rest */
export function waypointSprite(style: { near_distance?: number; far_distance?: number; sprites: string[] } | undefined, dist: number): string {
  const sprites = style?.sprites?.length ? style.sprites : ['minecraft:default_0'], near = style?.near_distance ?? 128, far = style?.far_distance ?? 332;
  const loc = (s: string) => 'hud/locator_bar_dot/' + s.replace(/^minecraft:/, '');
  if (dist < near) return loc(sprites[0]);
  if (dist >= far) return loc(sprites[sprites.length - 1]);
  if (sprites.length === 1) return loc(sprites[0]);
  if (sprites.length === 3) return loc(sprites[1]);
  // Mth.lerpInt
  const t = Math.fround((dist - near) / (far - near)), i = 1 + Math.floor(t * (sprites.length - 1 - 1));
  return loc(sprites[i]);
}
