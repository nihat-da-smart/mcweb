// Minimal NBT reader (gzip or raw, big endian) for the structure templates in the client jar.
import zlib from 'node:zlib';
export function readNbt(buf) {
  let b = buf;
  if (b[0] === 0x1f && b[1] === 0x8b) b = zlib.gunzipSync(b);
  let o = 0;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const str = () => { const n = dv.getUint16(o); o += 2; const s = new TextDecoder().decode(b.subarray(o, o + n)); o += n; return s; };
  const payload = (t) => {
    switch (t) {
      case 1: return dv.getInt8(o++);
      case 2: { const v = dv.getInt16(o); o += 2; return v; }
      case 3: { const v = dv.getInt32(o); o += 4; return v; }
      case 4: { const v = dv.getBigInt64(o); o += 8; return v; }
      case 5: { const v = dv.getFloat32(o); o += 4; return v; }
      case 6: { const v = dv.getFloat64(o); o += 8; return v; }
      case 7: { const n = dv.getInt32(o); o += 4; const v = Array.from(new Int8Array(b.buffer, b.byteOffset + o, n)); o += n; return v; }
      case 8: return str();
      case 9: { const et = dv.getUint8(o++); const n = dv.getInt32(o); o += 4; const v = []; for (let i = 0; i < n; i++) v.push(payload(et)); return v; }
      case 10: { const v = {}; for (;;) { const tt = dv.getUint8(o++); if (tt === 0) break; const k = str(); v[k] = payload(tt); } return v; }
      case 11: { const n = dv.getInt32(o); o += 4; const v = []; for (let i = 0; i < n; i++) { v.push(dv.getInt32(o)); o += 4; } return v; }
      case 12: { const n = dv.getInt32(o); o += 4; const v = []; for (let i = 0; i < n; i++) { v.push(dv.getBigInt64(o)); o += 8; } return v; }
      default: throw new Error('bad nbt tag ' + t);
    }
  };
  const t = dv.getUint8(o++);
  if (t !== 10) throw new Error('root is not a compound');
  str();
  return payload(10);
}
