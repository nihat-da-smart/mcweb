// The multiplayer bridge: a browser cannot open a TCP connection, so the game talks to a Minecraft server through this
// small WebSocket relay. The page connects to /mcbridge on the server it came from, sends one text message naming the
// server ({"host":"...","port":25565}), is told where that led ({"ok":true,"host":"...","port":...}), and from then on
// bytes go through both ways as binary messages. The dev and
// preview servers have it built in (vite.config.ts); `node tools/mcbridge.mjs [port]` runs it on its own.
//
// Only pages from the same origin may use it (a WebSocket request from another site is turned away). A server on the
// default port is looked up as Minecraft does it: the SRV record _minecraft._tcp.<host>, else port 25565.
import net from 'node:net';
import dns from 'node:dns/promises';
import crypto from 'node:crypto';
import http from 'node:http';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** a WebSocket frame to the browser (servers do not mask) */
function frame(opcode, payload) {
  const n = payload.length;
  const head = n < 126 ? Buffer.from([0x80 | opcode, n]) : n < 65536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255]) : Buffer.alloc(10);
  if (n >= 65536) { head[0] = 0x80 | opcode; head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
  return Buffer.concat([head, payload]);
}

/**
 * where a server name leads (ServerNameResolver): on the default port its SRV record's target if it has one
 * (ServerRedirectHandler, which names it absolutely, with the dot at the end), else the name and port
 */
async function resolve(host, port) {
  if (port === 25565 || !port) {
    try {
      const srv = await dns.resolveSrv('_minecraft._tcp.' + host);
      if (srv.length) return { host: srv[0].name.endsWith('.') ? srv[0].name : srv[0].name + '.', port: srv[0].port };
    } catch { /* none */ }
  }
  return { host, port: port || 25565 };
}

/** handles the upgrade of one request to the bridge; false when it is not for the bridge */
export function handleUpgrade(req, socket, path = '/mcbridge') {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch { return false; }
  if (url.pathname !== path) return false;
  const key = req.headers['sec-websocket-key'], origin = req.headers.origin, hostHeader = req.headers.host;
  // (only the game's own pages: a page of another site may not use the bridge through the visitor's browser)
  let sameOrigin = false;
  try { sameOrigin = !origin || new URL(origin).host === hostHeader; } catch { sameOrigin = false; }
  if (!key || !sameOrigin || !hostAllowed(hostHeader)) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return true; }
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  socket.setNoDelay(true);

  let buf = Buffer.alloc(0), parts = [], partOp = 0, tcp = null, closed = false, connecting = false;
  const close = (why) => {
    if (closed) return; closed = true;
    try { if (why) socket.write(frame(1, Buffer.from(JSON.stringify({ closed: why })))); socket.write(frame(8, Buffer.alloc(0))); } catch { /* gone */ }
    socket.end(); tcp?.destroy();
  };
  const onMessage = (op, data) => {
    if (op === 1 && !tcp && !connecting) {
      // the first message: the server to connect to
      let want; try { want = JSON.parse(data.toString('utf8')); } catch { close('bad request'); return; }
      const host = String(want.host ?? '').trim(), port = Number(want.port) || 0;
      if (!host || port < 0 || port > 65535) { close('bad address'); return; }
      connecting = true;
      void resolve(host, port).then((to) => {
        if (closed) return;
        tcp = net.connect({ host: to.host, port: to.port });
        tcp.setNoDelay(true);
        tcp.on('connect', () => { connecting = false; socket.write(frame(1, Buffer.from(JSON.stringify({ ok: true, host: to.host, port: to.port })))); });
        tcp.on('data', (d) => { if (!closed) socket.write(frame(2, d)); });
        tcp.on('error', (e) => close(e.code === 'ECONNREFUSED' ? 'Connection refused' : e.code === 'ENOTFOUND' ? 'Unknown host' : e.code === 'ETIMEDOUT' ? 'Connection timed out' : String(e.message || e)));
        tcp.on('close', () => close('Connection closed'));
      });
      return;
    }
    if (op === 2 && tcp && !connecting) tcp.write(data);
  };
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const fin = (buf[0] & 0x80) !== 0, op = buf[0] & 15, masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 127, o = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); o = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); o = 10; }
      if (len > 16 << 20) { close('message too large'); return; }
      const need = o + (masked ? 4 : 0) + len; if (buf.length < need) return;
      let data = buf.subarray(o + (masked ? 4 : 0), need);
      if (masked) { const m = buf.subarray(o, o + 4); data = Buffer.from(data); for (let i = 0; i < data.length; i++) data[i] ^= m[i & 3]; }
      buf = buf.subarray(need);
      if (op === 8) { close(null); return; }
      if (op === 9) { socket.write(frame(10, data)); continue; }
      if (op === 10) continue;
      if (op !== 0) { partOp = op; parts = []; }
      parts.push(Buffer.from(data));
      if (fin) { const whole = Buffer.concat(parts); parts = []; onMessage(partOp, whole); }
    }
  });
  socket.on('error', () => close(null));
  socket.on('close', () => { closed = true; tcp?.destroy(); });
  return true;
}

/**
 * whether a request's Host is this computer or an address (not a name a page of another site could point here: DNS
 * rebinding): localhost, *.localhost, or an IPv4 or [IPv6] address
 */
export function hostAllowed(host) {
  if (typeof host !== 'string' || !host) return false;
  const h = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.replace(/:\d+$/, '');
  return h === 'localhost' || h.endsWith('.localhost') || /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || /^\[[0-9a-fA-F:.]+\]$/.test(h) || codespaceHost(h);
}
/**
 * in a GitHub Codespace: one of this codespace's own forwarded addresses (<codespace>-<port>.app.github.dev), which GitHub
 * lets only the codespace's owner reach while the port is private (as it is unless made public)
 */
function codespaceHost(h) {
  const name = process.env.CODESPACE_NAME, domain = process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN || 'app.github.dev';
  if (process.env.CODESPACES !== 'true' || !name) return false;
  const pre = name + '-', post = '.' + domain;
  return h.startsWith(pre) && h.endsWith(post) && /^\d{1,5}$/.test(h.slice(pre.length, h.length - post.length));
}

/** the bridge on an HTTP server (the dev or preview server) */
export function attachBridge(server, path = '/mcbridge') {
  server.on('upgrade', (req, socket) => { handleUpgrade(req, socket, path); });
}

/** DownloadedPackSource.MAX_PACK_SIZE_BYTES: 250 MiB */
const MAX_FETCH = 250 * 1024 * 1024;
/** the hosts a player's skin may come from (YggdrasilMinecraftSessionService's allowed texture domains) */
const SKIN_HOSTS = ['.minecraft.net', '.mojang.com'], BLOCKED_SKIN_HOSTS = ['bugs.mojang.com', 'education.minecraft.net', 'feedback.minecraft.net'];
/** the services a player's profile is looked up at by name or id (ProfileResolver) */
const PROFILE_HOSTS = ['api.minecraftservices.com', 'api.mojang.com', 'sessionserver.mojang.com'];
/**
 * GET /mcbridge/fetch?url=...: what a server points the game at that a browser may not fetch itself (a server's resource
 * pack, a player's skin), fetched here and handed back. Only for the game's own page on this computer: the request must
 * come from the loopback address, carry the bridge's header (which a page of another site cannot send without asking
 * first) and be an http or https address; skins only from Mojang's texture hosts, profiles only from Mojang's profile
 * services; no more than 250 MiB.
 */
export async function handleFetch(req, res) {
  const fail = (code, why) => { res.statusCode = code; res.setHeader('Content-Type', 'text/plain'); res.end(why); };
  const addr = req.socket?.remoteAddress ?? '', hostOnly = String(req.headers.host ?? '').replace(/:\d+$/, '');
  // (from this computer, or through a codespace's own forwarded address, which its port forwarding brings in)
  if ((!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(addr) && !codespaceHost(hostOnly)) || !hostAllowed(req.headers.host)) return fail(403, 'only from this computer');
  if (req.method !== 'GET' || req.headers['x-mcweb-bridge'] !== '1') return fail(403, 'not the game');
  const site = req.headers['sec-fetch-site']; if (site && site !== 'same-origin') return fail(403, 'not the game');
  let target;
  try { target = new URL(new URL(req.url, 'http://localhost').searchParams.get('url') ?? ''); } catch { return fail(400, 'bad address'); }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return fail(400, 'bad address');
  const kind = new URL(req.url, 'http://localhost').searchParams.get('kind');
  if (kind === 'skin' && (!SKIN_HOSTS.some((h) => target.hostname.endsWith(h)) || BLOCKED_SKIN_HOSTS.includes(target.hostname))) return fail(403, 'not a texture host');
  if (kind === 'profile' && (target.protocol !== 'https:' || !PROFILE_HOSTS.includes(target.hostname))) return fail(403, 'not a profile service');
  try {
    // (the headers vanilla sends with a pack request: DownloadedPackSource.createDownloadHeaders)
    const headers = {};
    for (const h of ['x-minecraft-username', 'x-minecraft-uuid', 'x-minecraft-version', 'x-minecraft-version-id', 'x-minecraft-pack-format']) {
      const v = req.headers[h]; if (typeof v === 'string' && v.length < 100) headers[h] = v;
    }
    if (headers['x-minecraft-version']) headers['user-agent'] = 'Minecraft Java/' + headers['x-minecraft-version'];
    const r = await fetch(target, { redirect: 'follow', signal: AbortSignal.timeout(60000), headers });
    if (!r.ok || !r.body) return fail(502, 'HTTP ' + r.status);
    const len = Number(r.headers.get('content-length') ?? 0);
    if (len > MAX_FETCH) return fail(413, 'too large');
    res.statusCode = 200; res.setHeader('Content-Type', 'application/octet-stream'); if (len) res.setHeader('Content-Length', String(len));
    let got = 0;
    for await (const chunk of r.body) {
      got += chunk.length;
      if (got > MAX_FETCH) { res.destroy(); return; }
      res.write(chunk);
    }
    res.end();
  } catch (e) { if (!res.headersSent) fail(502, String(e?.message ?? e)); else res.destroy(); }
}

// on its own: node tools/mcbridge.mjs [port]
if (import.meta.url === 'file://' + process.argv[1] || process.argv[1]?.endsWith('mcbridge.mjs')) {
  const port = Number(process.argv[2]) || 8765;
  const server = http.createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('mcweb bridge\n'); });
  attachBridge(server);
  server.listen(port, () => console.log('mcweb bridge on port ' + port + ' (ws://localhost:' + port + '/mcbridge)'));
}
