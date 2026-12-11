// Orientation, the experimental redstone's: which way an update faces (front), which way is up and which side it leans to,
// one of 48, kept as its index. The order of the six neighbours it gives is the order the experimental wire updates
// them in. Directions are the game's ordinals: down, up, north, south, west, east.

const VEC = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
const OPP = [1, 0, 3, 2, 5, 4];
/** Direction.getAxis: x 0, y 1, z 2 */
const AXIS = [1, 1, 2, 2, 0, 0];
/** Direction.getAxisDirection().ordinal(): positive 0, negative 1 */
const AXIS_DIR = [1, 0, 1, 0, 1, 0];
/** Orientation.SideBias */
export const LEFT = 0, RIGHT = 1;

interface Orient {
  up: number; front: number; side: number; bias: number; index: number;
  /** getDirections, getHorizontalDirections, getVerticalDirections */
  neighbors: number[]; horizontal: number[]; vertical: number[];
  withFront: number[]; withUp: number[]; withBias: number[];
}

/** Orientation.generateIndex */
function generateIndex(up: number, front: number, bias: number): number {
  if (AXIS[up] === AXIS[front]) throw new Error('Up-vector and front-vector can not be on the same axis');
  const frontAxisKey = AXIS[up] === 1 ? (AXIS[front] === 0 ? 1 : 0) : AXIS[front] === 1 ? 1 : 0;
  const frontKey = (frontAxisKey << 1) | AXIS_DIR[front];
  return (((up << 2) + frontKey) << 1) + bias;
}
/** Direction.getNearest for a unit vector */
const nearest = (v: number[]) => VEC.findIndex((u) => u[0] === v[0] && u[1] === v[1] && u[2] === v[2]);

function make(up: number, front: number, bias: number): Orient {
  const f = VEC[front], u = VEC[up];
  // the side is front cross up (the right), or its opposite for a left bias
  const right = nearest([f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]]);
  const side = bias === RIGHT ? right : OPP[right];
  const neighbors = [OPP[front], front, side, OPP[side], OPP[up], up];
  return {
    up, front, side, bias, index: generateIndex(up, front, bias), neighbors,
    horizontal: neighbors.filter((d) => AXIS[d] !== AXIS[up]), vertical: neighbors.filter((d) => AXIS[d] === AXIS[up]),
    withFront: [], withUp: [], withBias: [],
  };
}

const ORIENTATIONS: Orient[] = new Array(48);
/** Orientation.generateContext: every orientation reachable from one, with the links between them */
function generateContext(self: Orient): number {
  if (ORIENTATIONS[self.index]) return self.index;
  ORIENTATIONS[self.index] = self;
  for (const bias of [LEFT, RIGHT]) self.withBias[bias] = generateContext(make(self.up, self.front, bias));
  for (let facing = 0; facing < 6; facing++) {
    let up = self.up;
    if (facing === self.up) up = OPP[self.front];
    if (facing === OPP[self.up]) up = self.front;
    self.withFront[facing] = generateContext(make(up, facing, self.bias));
  }
  for (let facing = 0; facing < 6; facing++) {
    let front = self.front;
    if (facing === self.front) front = OPP[self.up];
    if (facing === OPP[self.front]) front = self.up;
    self.withUp[facing] = generateContext(make(facing, front, self.bias));
  }
  return self.index;
}
generateContext(make(1, 2, LEFT));

export const orientation = {
  withFront: (o: number, front: number) => ORIENTATIONS[o].withFront[front],
  withUp: (o: number, up: number) => ORIENTATIONS[o].withUp[up],
  withSideBias: (o: number, bias: number) => ORIENTATIONS[o].withBias[bias],
  /** withFrontPreserveUp: a front along the up axis keeps the orientation as it is */
  withFrontPreserveUp: (o: number, front: number) => (AXIS[front] === AXIS[ORIENTATIONS[o].up] ? o : ORIENTATIONS[o].withFront[front]),
  directions: (o: number) => ORIENTATIONS[o].neighbors,
  horizontal: (o: number) => ORIENTATIONS[o].horizontal,
  vertical: (o: number) => ORIENTATIONS[o].vertical,
  front: (o: number) => ORIENTATIONS[o].front,
  up: (o: number) => ORIENTATIONS[o].up,
  /** Orientation.random (Util.getRandom: one of the 48) */
  random: (nextInt: (n: number) => number) => nextInt(48),
};
