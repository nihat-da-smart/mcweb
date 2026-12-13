// A server's address as the player writes it (ServerAddress, 26.4): an id, the host and port, and properties for the
// server after a '?' (QueryProperties), and how the handshake names it (ServerConnectionDetails).

/** a server's address (ServerAddress, 26.4): the host and port as written, and the properties for the server (QueryProperties) */
export interface ServerAddress { host: string; port: number; props: Map<string, string> }
/** URLDecoder.decode: '+' is a space (a broken escape is no address) */
const unescapeQuery = (s: string) => decodeURIComponent(s.replace(/\+/g, ' '));
/** QueryProperties.fromString and asMap: key[=value] separated by '&', the last of a key kept */
function parseQuery(flat: string): Map<string, string> {
  const m = new Map<string, string>();
  if (!flat) return m;
  for (const p of flat.split('&')) { const i = p.indexOf('='); if (i >= 0) m.set(unescapeQuery(p.slice(0, i)), unescapeQuery(p.slice(i + 1))); else m.set(unescapeQuery(p), ''); }
  return m;
}
/**
 * ServerAddress.parseString (26.4): [id@]host[:port][?properties], the id going with the properties as _id, then
 * HostAndPort.fromString ([ipv6]:port too) with the default port 25565, on which the bridge looks for the server's SRV
 * record as Minecraft does; null where it is no address
 */
export function parseAddress(s: string): ServerAddress | null {
  s = s.trim(); if (!s) return null;
  try {
    let props = new Map<string, string>();
    const q = s.lastIndexOf('?');
    if (q >= 0) { props = parseQuery(s.slice(q + 1)); s = s.slice(0, q); }
    const at = s.indexOf('@');
    if (at >= 0) { props.set('_id', s.slice(0, at)); s = s.slice(at + 1); }
    let host = s, portText = '';
    if (s.startsWith('[')) {
      const colon = s.indexOf(':'), close = s.lastIndexOf(']');
      if (colon < 0 || close <= colon) return null;
      host = s.slice(1, close);
      if (close + 1 < s.length) { if (s[close + 1] !== ':' || !/^\d*$/.test(s.slice(close + 2))) return null; portText = s.slice(close + 2); }
    } else {
      const colon = s.indexOf(':');
      if (colon >= 0 && s.indexOf(':', colon + 1) < 0) { host = s.slice(0, colon); portText = s.slice(colon + 1); }
    }
    let port = 25565;
    if (portText) { if (!/^\d+$/.test(portText)) return null; port = Number(portText); if (port > 65535) return null; }
    return host ? { host, port, props } : null;
  } catch { return null; }
}
/** URLEncoder.encode: what is not a letter, a digit or one of .-*_ escaped, a space as '+' */
const escapeQuery = (s: string) => encodeURIComponent(s).replace(/[!'()~]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()).replace(/%20/g, '+');
/**
 * ServerConnectionDetails.remoteConnection and hostForIntentPacket: the host the handshake names, the one reached (an SRV
 * record's) with where the player meant to go as _o when they differ, and the properties after a '?'
 */
export function intentHost(a: ServerAddress, resolved: { host: string; port: number }): string {
  const same = a.host === resolved.host && a.port === resolved.port, hadOrigin = a.props.has('_o');
  let host = a.host, props = a.props;
  if (!same || hadOrigin) {
    props = new Map([...a.props].filter(([k]) => !(hadOrigin && k === '_o')));
    if (!same) props.set('_o', a.host + ':' + a.port);
    host = resolved.host;
  }
  return props.size ? host + '?' + [...props].map(([k, v]) => escapeQuery(k) + (v ? '=' + escapeQuery(v) : '')).join('&') : host;
}
