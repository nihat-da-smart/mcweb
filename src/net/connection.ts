// Connection: the game's side of a connection to a server, through the bridge (tools/mcbridge.mjs). Frames are a VarInt
// length and the packet (Varint21FrameDecoder); once the server sets a threshold, each frame holds the uncompressed size
// (0: not compressed) and the zlib data (CompressionDecoder). What this side sends is never compressed, which the server
// takes at any size. Packets are named by the ids of the current phase (packets.ts).
import { unzlibSync } from 'fflate';
import { Reader, Writer, varIntSize } from './buf';
import * as P from './packets';

export type Phase = 'handshake' | 'status' | 'login' | 'configuration' | 'play';
const CLIENTBOUND: Record<Phase, readonly string[]> = { handshake: [], status: P.STATUS_CLIENTBOUND, login: P.LOGIN_CLIENTBOUND, configuration: P.CONFIGURATION_CLIENTBOUND, play: P.PLAY_CLIENTBOUND };
const SERVERBOUND: Record<Phase, Record<string, number>> = {
  handshake: P.idsOf(P.HANDSHAKE_SERVERBOUND), status: P.idsOf(P.STATUS_SERVERBOUND), login: P.idsOf(P.LOGIN_SERVERBOUND),
  configuration: P.idsOf(P.CONFIGURATION_SERVERBOUND), play: P.idsOf(P.PLAY_SERVERBOUND),
};

/** the bridge's address on the server the page came from */
export function bridgeUrl(): string { return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/mcbridge'; }

export class Connection {
  phase: Phase = 'handshake';
  /** a packet came in: its name in the current phase and a reader over its body */
  onPacket: (name: string, r: Reader) => void = () => {};
  /** the connection ended, with why */
  onClose: (reason: string) => void = () => {};
  /** bytes in and out, for the debug screen */
  bytesIn = 0; bytesOut = 0;
  /** Connection.getAverageSentPackets and getAverageReceivedPackets: the packets of a second, smoothed (the debug screen) */
  averageSent = 0; averageReceived = 0;
  private sentPackets = 0; private receivedPackets = 0; private tickCount = 0;
  private threshold = -1;
  private buf = new Uint8Array(1 << 16); private start = 0; private end = 0;
  private closed = false;
  private constructor(private ws: WebSocket) {}

  /** a connection to a server through the bridge; rejects with the bridge's reason when it cannot connect */
  static open(host: string, port: number, timeoutMs = 15000): Promise<Connection> {
    return new Promise((resolve, reject) => {
      let ws: WebSocket;
      try { ws = new WebSocket(bridgeUrl()); } catch (e) { reject(new Error('The bridge could not be reached: ' + (e instanceof Error ? e.message : e))); return; }
      ws.binaryType = 'arraybuffer';
      let settled = false;
      const timer = setTimeout(() => { if (!settled) { settled = true; reject(new Error('Timed out')); try { ws.close(); } catch { /* gone */ } } }, timeoutMs);
      const conn = new Connection(ws);
      ws.onopen = () => ws.send(JSON.stringify({ host, port }));
      ws.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
          let msg: { ok?: boolean; closed?: string; host?: string; port?: number } = {}; try { msg = JSON.parse(ev.data); } catch { /* not JSON */ }
          if (msg.ok && !settled) {
            settled = true; clearTimeout(timer);
            if (typeof msg.host === 'string' && typeof msg.port === 'number') conn.resolved = { host: msg.host, port: msg.port };
            resolve(conn); return;
          }
          if (msg.closed !== undefined) { if (!settled) { settled = true; clearTimeout(timer); reject(new Error(msg.closed)); } else conn.ended(msg.closed); }
          return;
        }
        conn.received(new Uint8Array(ev.data as ArrayBuffer));
      };
      ws.onerror = () => { if (!settled) { settled = true; clearTimeout(timer); reject(new Error('The multiplayer bridge is not running (start the game with npm run dev or npm run preview)')); } };
      ws.onclose = () => { if (!settled) { settled = true; clearTimeout(timer); reject(new Error('Connection closed')); } else conn.ended('Connection closed'); };
    });
  }
  /** where the bridge reached (ServerNameResolver: an SRV record's target), as the handshake names it */
  resolved: { host: string; port: number } | null = null;
  get isOpen() { return !this.closed; }
  /** ClientboundLoginCompressionPacket: frames carry their uncompressed size from now on */
  setCompression(threshold: number) { this.threshold = threshold; }
  /** a packet of the current phase, its body written by `body` */
  send(name: string, body?: (w: Writer) => void) {
    if (this.closed) return;
    const id = SERVERBOUND[this.phase][name];
    if (id === undefined) throw new Error('no ' + this.phase + ' packet ' + name);
    const w = new Writer(); w.varInt(id); body?.(w);
    let data = w.done();
    if (this.threshold >= 0) { const c = new Writer(); c.varInt(0); c.bytes(data); data = c.done(); }
    const f = new Writer(); f.varInt(data.length); f.bytes(data);
    const out = f.done(); this.bytesOut += out.length; this.sentPackets++;
    this.ws.send(out);
  }
  /** Connection.tick: once a client tick; each twentieth, the packets of the last second go into the averages (tickSecond) */
  tick() {
    if (this.tickCount++ % 20 !== 0) return;
    const f = Math.fround;
    this.averageSent = f(this.sentPackets + f(0.75) * f(this.averageSent - this.sentPackets));
    this.averageReceived = f(this.receivedPackets + f(0.75) * f(this.averageReceived - this.receivedPackets));
    this.sentPackets = 0; this.receivedPackets = 0;
  }
  close(reason = 'Disconnected') { if (this.closed) return; this.closed = true; try { this.ws.close(); } catch { /* gone */ } this.onClose(reason); }
  private ended(reason: string) { if (this.closed) return; this.closed = true; this.onClose(reason); }

  private received(chunk: Uint8Array) {
    if (this.closed) return;
    this.bytesIn += chunk.length;
    // (the unread bytes kept in one buffer: moved to its front, or into a bigger one, when there is no room behind them)
    if (this.end + chunk.length > this.buf.length) {
      const live = this.end - this.start;
      if (live + chunk.length <= this.buf.length) this.buf.copyWithin(0, this.start, this.end);
      else { let n = this.buf.length * 2; while (n < live + chunk.length) n *= 2; const nb = new Uint8Array(n); nb.set(this.buf.subarray(this.start, this.end)); this.buf = nb; }
      this.start = 0; this.end = live;
    }
    this.buf.set(chunk, this.end); this.end += chunk.length;
    while (!this.closed) {
      // Varint21FrameDecoder: a length of at most three bytes
      let len = 0, shift = 0, o = this.start, complete = false;
      for (let i = 0; i < 3 && o < this.end; i++) { const b = this.buf[o++]; len |= (b & 0x7f) << shift; shift += 7; if (!(b & 0x80)) { complete = true; break; } }
      if (!complete) { if (o - this.start >= 3) { this.close('Bad packet length'); } return; }
      if (this.end - o < len) return;
      const frame = this.buf.slice(o, o + len);
      this.start = o + len;
      if (this.start === this.end) this.start = this.end = 0;
      try { this.frame(frame); } catch (e) { console.error('packet', e); this.close('Packet error: ' + (e instanceof Error ? e.message : String(e))); return; }
    }
  }
  private frame(f: Uint8Array) {
    let data = f;
    if (this.threshold >= 0) {
      const r = new Reader(f), size = r.varInt();
      if (size !== 0) { if (size > 8388608) throw new Error('packet too large'); data = unzlibSync(f.subarray(varIntSize(size)), { out: new Uint8Array(size) }); }
      else data = f.subarray(r.o);
    }
    const r = new Reader(data), id = r.varInt(), name = CLIENTBOUND[this.phase][id];
    if (name === undefined) throw new Error('unknown ' + this.phase + ' packet id ' + id);
    this.onPacket(name, r);
    this.receivedPackets++;
  }
}
