// The Perlin noise loops of the terrain generator, for WebAssembly. Every operation mirrors src/gen/noise.ts: float
// where that file rounds to float, double where it computes in double, in the same order, so both produce the same
// bits. The TypeScript stays the reference and the fallback; test/t_wasm.ts compares the two.
//
// Build (tools/build-wasm.mjs): clang --target=wasm32 -O3 -ffp-contract=off -nostdlib, no fast-math of any kind.
typedef unsigned char u8;
typedef int i32;
typedef unsigned int u32;
#define EXPORT(name) __attribute__((export_name(#name)))

extern u8 __heap_base;
static u32 top;
/** memory that is never given back: the tables of the noises (they live as long as the generator) */
EXPORT(alloc) u32 alloc(u32 n) {
  if (!top) top = (u32)&__heap_base;
  u32 p = (top + 15u) & ~15u;
  top = p + n;
  u32 need = (top + 65535u) >> 16, have = (u32)__builtin_wasm_memory_size(0);
  if (need > have) __builtin_wasm_memory_grow(0, need - have);
  return p;
}
static u32 scratch, scratchSize;
/** a buffer of n floats for the volume that is being filled; valid until the next call */
EXPORT(reserve) u32 reserve(u32 n) {
  if (n > scratchSize) { scratchSize = n < 4096u ? 4096u : n + (n >> 1); scratch = alloc(scratchSize * 4u); }
  return scratch;
}

typedef struct { double ox, oy, oz, fudge; u8 p[256]; } Perlin;
typedef struct { i32 n; Perlin **noises; double *freqs; float *amps; } Stack;

static const float GX[16] = {1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0, 1, 0, -1, 0};
static const float GY[16] = {1, 1, -1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, -1, 1, -1};
static const float GZ[16] = {0, 0, 0, 0, 1, 1, -1, -1, 1, 1, -1, -1, 0, 1, 0, -1};
#define HALF_ROUND_OFF 16777215.999999998
#define FUDGE_EPS 1.0000000116860974e-7

static inline double wrap(double x) { return (x >= -HALF_ROUND_OFF && x < HALF_ROUND_OFF) ? x : x - __builtin_floor(x / 3.3554432e7 + 0.5) * 3.3554432e7; }
static inline float smoothstep(float x) { float a = x * x; a = a * x; float b = x * 6.0f; b = b - 15.0f; b = x * b; b = b + 10.0f; return a * b; }
static inline float lerp(float a, float p0, float p1) { float d = p1 - p0; d = a * d; return p0 + d; }
static inline float lerp2(float a1, float a2, float x00, float x10, float x01, float x11) { return lerp(a2, lerp(a1, x00, x10), lerp(a1, x01, x11)); }
static inline float lerp3(float a1, float a2, float a3, float x000, float x100, float x010, float x110, float x001, float x101, float x011, float x111) {
  return lerp(a3, lerp2(a1, a2, x000, x100, x010, x110), lerp2(a1, a2, x001, x101, x011, x111));
}

static float sample_and_lerp(const Perlin *n, i32 x, i32 y, i32 z, float rx, float ry, float rz, float ory) {
  const u8 *p = n->p;
  i32 x0 = p[x & 255], x1 = p[(x + 1) & 255];
  i32 xy00 = p[(x0 + y) & 255], xy01 = p[(x0 + y + 1) & 255], xy10 = p[(x1 + y) & 255], xy11 = p[(x1 + y + 1) & 255];
  float rx1 = rx - 1.0f, ry1 = ry - 1.0f, rz1 = rz - 1.0f;
  i32 h; float t;
  h = p[(xy00 + z) & 255] & 15; t = GX[h] * rx + GY[h] * ry; float d000 = t + GZ[h] * rz;
  h = p[(xy10 + z) & 255] & 15; t = GX[h] * rx1 + GY[h] * ry; float d100 = t + GZ[h] * rz;
  h = p[(xy01 + z) & 255] & 15; t = GX[h] * rx + GY[h] * ry1; float d010 = t + GZ[h] * rz;
  h = p[(xy11 + z) & 255] & 15; t = GX[h] * rx1 + GY[h] * ry1; float d110 = t + GZ[h] * rz;
  h = p[(xy00 + z + 1) & 255] & 15; t = GX[h] * rx + GY[h] * ry; float d001 = t + GZ[h] * rz1;
  h = p[(xy10 + z + 1) & 255] & 15; t = GX[h] * rx1 + GY[h] * ry; float d101 = t + GZ[h] * rz1;
  h = p[(xy01 + z + 1) & 255] & 15; t = GX[h] * rx + GY[h] * ry1; float d011 = t + GZ[h] * rz1;
  h = p[(xy11 + z + 1) & 255] & 15; t = GX[h] * rx1 + GY[h] * ry1; float d111 = t + GZ[h] * rz1;
  return lerp3(smoothstep(rx), smoothstep(ory), smoothstep(rz), d000, d100, d010, d110, d001, d101, d011, d111);
}

static float perlin_get(const Perlin *n, double _x, double _y, double _z) {
  double x = wrap(_x) + n->ox, y = wrap(_y) + n->oy, z = wrap(_z) + n->oz;
  double fx = __builtin_floor(x), fy = __builtin_floor(y), fz = __builtin_floor(z);
  if (n->fudge == 0.0) {
    float ry = (float)(y - fy);
    return sample_and_lerp(n, (i32)fx, (i32)fy, (i32)fz, (float)(x - fx), ry, (float)(z - fz), ry);
  }
  double relY = y - fy;
  double lim = (_y >= 0.0 && _y < relY) ? _y : relY;
  float fudged = (float)(relY - __builtin_floor(lim / n->fudge + FUDGE_EPS) * n->fudge);
  return sample_and_lerp(n, (i32)fx, (i32)fy, (i32)fz, (float)(x - fx), fudged, (float)(z - fz), (float)relY);
}

static void perlin_add(const Perlin *n, float *buf, i32 sx, i32 sy, i32 sz, i32 minX, i32 minY, i32 minZ, i32 stepX, i32 stepY, i32 stepZ,
                       double xzScale, double yScale, float amplitude) {
  const u8 *p = n->p; const double fudge = n->fudge, ox = n->ox, oy = n->oy, oz = n->oz;
  float d000 = 0, d100 = 0, d010 = 0, d110 = 0, d001 = 0, d101 = 0, d011 = 0, d111 = 0;
  float g000 = 0, g100 = 0, g010 = 0, g110 = 0, g001 = 0, g101 = 0, g011 = 0, g111 = 0;
  i32 index = 0;
  for (i32 iz = 0; iz < sz; iz++) {
    double z = wrap((double)(minZ + iz * stepZ) * xzScale) + oz;
    double fzd = __builtin_floor(z); i32 fz = (i32)fzd;
    float rz = (float)(z - fzd), rz1 = rz - 1.0f, az = smoothstep(rz);
    for (i32 ix = 0; ix < sx; ix++) {
      double x = wrap((double)(minX + ix * stepX) * xzScale) + ox;
      double fxd = __builtin_floor(x); i32 fx = (i32)fxd;
      float rx = (float)(x - fxd), rx1 = rx - 1.0f;
      i32 x0 = p[fx & 255], x1 = p[(fx + 1) & 255];
      float ax = smoothstep(rx);
      i32 lastFy = (-2147483647 - 1), first = 1;
      for (i32 iy = 0; iy < sy; iy++) {
        double origY = (double)(minY + iy * stepY) * yScale;
        double y = wrap(origY) + oy;
        double fyd = __builtin_floor(y); i32 fy = (i32)fyd;
        double relY = y - fyd;
        float ay = smoothstep((float)relY);
        if (first || lastFy != fy) {
          i32 xy00 = p[(x0 + fy) & 255], xy01 = p[(x0 + fy + 1) & 255], xy10 = p[(x1 + fy) & 255], xy11 = p[(x1 + fy + 1) & 255];
          i32 h;
          h = p[(xy00 + fz) & 255] & 15; d000 = GX[h] * rx + GZ[h] * rz; g000 = GY[h];
          h = p[(xy10 + fz) & 255] & 15; d100 = GX[h] * rx1 + GZ[h] * rz; g100 = GY[h];
          h = p[(xy01 + fz) & 255] & 15; d010 = GX[h] * rx + GZ[h] * rz; g010 = GY[h];
          h = p[(xy11 + fz) & 255] & 15; d110 = GX[h] * rx1 + GZ[h] * rz; g110 = GY[h];
          h = p[(xy00 + fz + 1) & 255] & 15; d001 = GX[h] * rx + GZ[h] * rz1; g001 = GY[h];
          h = p[(xy10 + fz + 1) & 255] & 15; d101 = GX[h] * rx1 + GZ[h] * rz1; g101 = GY[h];
          h = p[(xy01 + fz + 1) & 255] & 15; d011 = GX[h] * rx + GZ[h] * rz1; g011 = GY[h];
          h = p[(xy11 + fz + 1) & 255] & 15; d111 = GX[h] * rx1 + GZ[h] * rz1; g111 = GY[h];
          lastFy = fy; first = 0;
        }
        float ry;
        if (fudge == 0.0) ry = (float)relY;
        else {
          double lim = (origY >= 0.0 && origY < relY) ? origY : relY;
          ry = (float)(relY - __builtin_floor(lim / fudge + FUDGE_EPS) * fudge);
        }
        float ry1 = ry - 1.0f;
        float v = lerp3(ax, ay, az, d000 + g000 * ry, d100 + g100 * ry, d010 + g010 * ry1, d110 + g110 * ry1,
                        d001 + g001 * ry, d101 + g101 * ry, d011 + g011 * ry1, d111 + g111 * ry1);
        buf[index] = buf[index] + amplitude * v;
        index++;
      }
    }
  }
}

/** NoiseStack.get */
EXPORT(stack_get) float stack_get(const Stack *s, double x, double y, double z) {
  float v = 0;
  for (i32 i = 0; i < s->n; i++) { double fr = s->freqs[i]; float t = s->amps[i] * perlin_get(s->noises[i], x * fr, y * fr, z * fr); v = v + t; }
  return v;
}
/** NoiseStack.addToVolume; with `clear` the buffer starts from zero */
EXPORT(stack_add) void stack_add(const Stack *s, float *buf, i32 clear, i32 sx, i32 sy, i32 sz, i32 minX, i32 minY, i32 minZ, i32 stepX, i32 stepY, i32 stepZ,
                                 double xzScale, double yScale, double amplitude) {
  if (clear) { i32 n = sx * sy * sz; for (i32 i = 0; i < n; i++) buf[i] = 0; }
  for (i32 i = 0; i < s->n; i++) {
    double fr = s->freqs[i];
    perlin_add(s->noises[i], buf, sx, sy, sz, minX, minY, minZ, stepX, stepY, stepZ, xzScale * fr, yScale * fr, (float)(amplitude * (double)s->amps[i]));
  }
}
