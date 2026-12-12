import { defineConfig, type Plugin } from 'vite';
// @ts-ignore (a plain script without types)
import { attachBridge } from './tools/mcbridge.mjs';
// cross-origin isolation lets the game keep its chunks in shared memory (workers read them without a copy)
const isolation = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };
// the multiplayer bridge (tools/mcbridge.mjs) on the dev and preview servers, at /mcbridge
const bridge: Plugin = {
  name: 'mcweb-bridge',
  configureServer(s) { if (s.httpServer) attachBridge(s.httpServer); },
  configurePreviewServer(s) { attachBridge(s.httpServer); },
};
export default defineConfig({ plugins: [bridge], worker: { format: 'es' }, build: { target: 'es2022' }, server: { host: '0.0.0.0', headers: isolation }, preview: { headers: isolation } });
