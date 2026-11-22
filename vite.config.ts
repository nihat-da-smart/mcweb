import { defineConfig } from 'vite';
// cross-origin isolation lets the game keep its chunks in shared memory (workers read them without a copy)
const isolation = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };
export default defineConfig({ worker: { format: 'es' }, build: { target: 'es2022' }, server: { host: '0.0.0.0', headers: isolation }, preview: { headers: isolation } });
