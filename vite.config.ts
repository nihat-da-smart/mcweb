import { defineConfig, type Plugin } from 'vite';
// @ts-ignore (a plain script without types)
import { attachBridge, handleFetch } from './tools/mcbridge.mjs';
// cross-origin isolation lets the game keep its chunks in shared memory (workers read them without a copy)
const isolation = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };
// the multiplayer bridge (tools/mcbridge.mjs) on the dev and preview servers, at /mcbridge
const bridge: Plugin = {
  name: 'mcweb-bridge',
  // (and /mcbridge/fetch: a server's resource packs and players' skins, which the page may not fetch itself)
  configureServer(s) { if (s.httpServer) attachBridge(s.httpServer); s.middlewares.use('/mcbridge/fetch', (req, res) => { void handleFetch(req, res); }); },
  configurePreviewServer(s) { attachBridge(s.httpServer); s.middlewares.use('/mcbridge/fetch', (req, res) => { void handleFetch(req, res); }); },
};
export default defineConfig({ plugins: [bridge], worker: { format: 'es' }, build: { target: 'es2022' }, server: { host: '0.0.0.0', headers: isolation }, preview: { headers: isolation } });
