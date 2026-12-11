// LevelStorageAccess.makeWorldBackup and EditWorldScreen.makeBackupAndShowToast: the world's data in a zip named by the
// date and time and its folder, saved as a download (the browser's downloads take the place of the backups folder), and a
// toast that says so with its size.
import { zipSync, strToU8 } from 'fflate';
import { Store } from './storage';
import type { Game, SaveInfo } from './game';
import { SystemToast } from '../ui/toasts';

/** a value of the store as JSON: its typed arrays (and binary data) as base64 with their kind */
function encode(v: unknown): unknown {
  if (v instanceof Uint8Array || v instanceof Uint16Array || v instanceof Int8Array || v instanceof Int16Array || v instanceof Int32Array || v instanceof Uint32Array || v instanceof Float32Array || v instanceof Float64Array || v instanceof Uint8ClampedArray) {
    const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength); let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { $typed: v.constructor.name, b64: btoa(bin) };
  }
  if (v instanceof ArrayBuffer) return encode(new Uint8Array(v));
  if (typeof v === 'bigint') return { $bigint: v.toString() };
  if (Array.isArray(v)) return v.map(encode);
  if (v instanceof Map) return { $map: [...v].map(([k, x]) => [encode(k), encode(x)]) };
  if (v instanceof Set) return { $set: [...v].map(encode) };
  if (v && typeof v === 'object') { const o: Record<string, unknown> = {}; for (const [k, x] of Object.entries(v)) o[k] = encode(x); return o; }
  return v;
}
/** FileNameDateFormatter: yyyy-MM-dd_HH-mm-ss */
function stamp(d = new Date()): string { const z = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}-${z(d.getMinutes())}-${z(d.getSeconds())}`; }

/** the backup made and offered as a download, with the toast; false when it could not be */
export async function makeBackupAndShowToast(g: Game, save: SaveInfo): Promise<boolean> {
  const a = g.uiAssets;
  try {
    if (g.save_?.id === save.id) await g.saveNow();
    const store = new Store(save.id); await store.open();
    const d = await store.dump(); store.close();
    const files: Record<string, Uint8Array> = { 'level.json': strToU8(JSON.stringify(encode({ save, meta: d.meta }))) };
    for (const [k, v] of d.chunks) files['chunks/' + k.replace(/[^a-z0-9,:-]/gi, '_') + '.json'] = strToU8(JSON.stringify(encode(v)));
    const zip = zipSync(files, { level: 6 }), folder = save.folder ?? save.name, name = stamp() + '_' + folder + '.zip';
    const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: 'application/zip' })), link = document.createElement('a');
    link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
    g.toasts.add(new SystemToast(g, 'world_backup', a.tr('selectWorld.edit.backupCreated', folder), a.tr('selectWorld.edit.backupSize', Math.ceil(zip.length / 1048576))));
    return true;
  } catch (e) {
    console.warn('backup', e);
    g.toasts.add(new SystemToast(g, 'world_backup', a.tr('selectWorld.edit.backupFailed'), String(e)));
    return false;
  }
}
