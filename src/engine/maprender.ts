// MapRenderer: a map's picture on 128 by 128 units of the pose (y down the map), and the marks on it, each turned by its
// sixteenths and twice the size of a pixel block.
import type { Pose } from './pose';
import { EntityBatches, NO_CULL, DECAL, NAME } from './geom';
import type { MapLook } from '../game/maps';
import type { WorldText } from './worldtext';

const WHITE = 0xffffffff >>> 0;
/** one quad of the pose's space: corners as x, y, z, u, v */
export function poseQuad(P: Pose, out: EntityBatches, tex: string, mode: number, lw: number, c: number[][], col = WHITE) {
  const b = out.get(tex, mode), m = P.m;
  for (const k of [0, 1, 2, 0, 2, 3]) {
    const [x, y, z, u, v] = c[k];
    b.vert(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14], u, v, col, lw);
  }
}
/**
 * MapRenderer.render: the picture just in front of the pose (z -0.01), then its marks (only those that show in a frame when
 * `onlyFrame`) a little further out, each later one a hair nearer; `decorZ` how far out they are (in a frame further than
 * the game's, so that they keep in front from afar)
 */
export function drawMapSurface(P: Pose, out: EntityBatches, look: MapLook, onlyFrame: boolean, lw: number, decorZ = -0.02, text: WorldText | null = null) {
  poseQuad(P, out, look.tex, NO_CULL, lw, [[0, 128, -0.01, 0, 1], [128, 128, -0.01, 1, 1], [128, 0, -0.01, 1, 0], [0, 0, -0.01, 0, 0]]);
  let n = 0;
  for (const d of look.decorations) {
    if (onlyFrame && !d.frame) continue;
    P.push();
    P.translate(d.x / 2 + 64, d.y / 2 + 64, decorZ);
    P.rotate(2, (d.rot * 360) / 16);
    P.scale(4, 4, 3);
    P.translate(-0.125, 0.125, 0);
    const z = n * -0.001;
    poseQuad(P, out, d.sprite, DECAL, lw, [[-1, 1, z, 0, 0], [1, 1, z, 1, 0], [1, -1, z, 1, 1], [-1, -1, z, 0, 1]]);
    P.pop();
    // a banner's name under its mark, small enough to fit 25 units, on a dark plate
    if (d.name && text) {
      const w = text.width(d.name), sc = Math.min(Math.max(25 / w, 0), 6 / 9);
      P.push();
      P.translate(d.x / 2 + 64 - (w * sc) / 2, d.y / 2 + 64 + 4, decorZ - 0.005);
      P.scale(sc, sc, -1); P.translate(0, 0, 0.1);
      poseQuad(P, out, '#white', DECAL, lw, [[-1, -1, 0.05, 0, 0], [w, -1, 0.05, 1, 0], [w, 9, 0.05, 1, 1], [-1, 9, 0.05, 0, 1]], 0x80000000 >>> 0);
      text.draw(out, P, d.name, 0, 0, 0xffffffff, lw, 0, NAME);
      P.pop();
    }
    n++;
  }
}
