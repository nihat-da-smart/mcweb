// PlayerTabOverlay: the list of the players on a server while the player list key is held. The server's header and footer
// above and below, each listed player's name (its team's prefix, colour and suffix, or the name the server gives it in
// the list; a spectator's in italics and faded), the objective of the list's display slot (a number in yellow, or
// hearts), and the ping of each. Up to 80 players, 20 to a column. The faces show only on online servers.
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';
import { teamName, formatScore } from '../game/cmd/text';
import { FORMAT_COLORS } from './gfx';

interface Info { uuid: string; name: string; mode: number; latency: number; display: unknown | null; order: number; team: string }
/** HealthState: hearts that blink as they change, and show the old value for a second */
class HealthState {
  lastValue: number; displayed: number; lastUpdate = 0; blinkUntil = 0;
  constructor(v: number) { this.lastValue = v; this.displayed = v; }
  update(v: number, tick: number) {
    if (v !== this.lastValue) { this.blinkUntil = tick + (v < this.lastValue ? 20 : 10); this.lastValue = v; this.lastUpdate = tick; }
    if (tick - this.lastUpdate > 20) this.displayed = v;
  }
  blinking(tick: number) { return this.blinkUntil > tick && (this.blinkUntil - tick) % 6 >= 3; }
}

/** Font.split for formatted text: lines no wider than maxWidth, broken at spaces, the formatting carried on to the next */
export function splitFormatted(g: Gfx, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  let style = '';
  for (const para of text.split('\n')) {
    let line = style, width = 0, lastSpace = -1, styleAtSpace = style, bold = /§l/.test(style);
    for (let i = 0; i < para.length; i++) {
      const ch = para[i];
      if (ch === '§' && i + 1 < para.length) {
        const k = para[++i].toLowerCase();
        if (FORMAT_COLORS[k] !== undefined || k === 'r') { style = '§' + k; bold = false; } else { style += '§' + k; if (k === 'l') bold = true; }
        line += '§' + k; continue;
      }
      const w = g.a.textWidth(ch) + (bold ? 1 : 0);
      if (width + w > maxWidth && width > 0) {
        if (ch === ' ') { out.push(line); line = style; width = 0; lastSpace = -1; continue; }
        if (lastSpace >= 0) {
          const rest = line.slice(lastSpace + 1); out.push(line.slice(0, lastSpace));
          line = styleAtSpace + rest; width = g.formattedWidth(rest); lastSpace = -1;
        } else { out.push(line); line = style; width = 0; }
      }
      if (ch === ' ') { lastSpace = line.length; styleAtSpace = style; }
      line += ch; width += w;
    }
    out.push(line);
  }
  return out;
}

export class TabList {
  private visible = false;
  private health = new Map<string, HealthState>();
  constructor(private game: Game) {}
  /** PlayerTabOverlay.getPlayerInfos: the listed players, by their list order, spectators last, by team, by name */
  private infos(): Info[] {
    const r = this.game.remote; if (!r) return [];
    const sb = this.game.scoreboard, out: Info[] = [];
    for (const [uuid, p] of r.ents.players) if (p.listed) out.push({ uuid, name: p.name, mode: p.mode, latency: p.latency, display: p.display, order: p.order, team: sb.teamOfHolder(p.name)?.name ?? '' });
    const lower = (s: string) => s.toLowerCase();
    out.sort((a, b) => b.order - a.order || (a.mode === 3 ? 1 : 0) - (b.mode === 3 ? 1 : 0) || (a.team < b.team ? -1 : a.team > b.team ? 1 : 0) || (lower(a.name) < lower(b.name) ? -1 : lower(a.name) > lower(b.name) ? 1 : 0));
    return out.slice(0, 80);
  }
  /** getNameForDisplay: the list's own name, or the team's prefix, colour and suffix round the name; a spectator's in italics */
  private nameOf(p: Info): string {
    const r = this.game.remote!, sb = this.game.scoreboard;
    const n = p.display !== null && p.display !== undefined ? r.text(p.display) : teamName(sb.teamOfHolder(p.name), p.name);
    return p.mode === 3 ? '§o' + n.replace(/§([0-9a-fr])/gi, '§$1§o') : n;
  }
  /** Gui.renderTabList: while the key is held (and, as on a local world, not for one player alone without a list objective) */
  render(g: Gfx, tick: number) {
    const game = this.game, r = game.remote, sb = game.scoreboard;
    const obj = sb.objectives.get(sb.slots.get('list') ?? '');
    const show = !!r && game.options.keys.playerList.isDown;
    if (show !== this.visible) { this.health.clear(); this.visible = show; }
    if (!show) return;
    const infos = this.infos(), spacer = g.a.textWidth(' ');
    let maxName = 0, maxScore = 0;
    const entries = infos.map((p) => {
      const name = this.nameOf(p); maxName = Math.max(maxName, g.formattedWidth(name));
      let score = 0, formatted: string | null = null, scoreW = 0;
      if (obj) {
        const s = sb.get(p.name, obj.name); if (s) score = s.value;
        if (obj.render !== 'hearts') {
          // (StyledFormat.PLAYER_LIST_DEFAULT: yellow)
          if (s) { formatted = formatScore(s.value, s.format, obj.format, '§e'); scoreW = g.formattedWidth(formatted); }
          maxScore = Math.max(maxScore, scoreW > 0 ? spacer + scoreW : 0);
        }
      }
      return { p, name, score, formatted, scoreW };
    });
    for (const id of [...this.health.keys()]) if (!infos.some((p) => p.uuid === id)) this.health.delete(id);
    const slots = infos.length;
    let rows = slots, cols = 1;
    for (; rows > 20; rows = Math.trunc((slots + cols - 1) / cols)) cols++;
    // (ClientPacketListener.onlineMode: the faces only where skins are known to be the players' own)
    const showHead = false, sw = g.width;
    const widthForScore = obj ? (obj.render === 'hearts' ? 90 : maxScore) : 0;
    const slotWidth = Math.trunc(Math.min(cols * ((showHead ? 9 : 0) + maxName + widthForScore + 13), sw - 50) / cols);
    const xxo = Math.trunc(sw / 2) - Math.trunc((slotWidth * cols + (cols - 1) * 5) / 2);
    let yyo = 10, maxLine = slotWidth * cols + (cols - 1) * 5;
    const head = r ? r.text(r.tabHeader) : '', foot = r ? r.text(r.tabFooter) : '';
    const headerLines = head.replace(/§./g, '') ? splitFormatted(g, head, sw - 50) : null, footerLines = foot.replace(/§./g, '') ? splitFormatted(g, foot, sw - 50) : null;
    for (const l of [...(headerLines ?? []), ...(footerLines ?? [])]) maxLine = Math.max(maxLine, g.formattedWidth(l));
    const half = Math.trunc(maxLine / 2), mid = Math.trunc(sw / 2);
    const box = (y0: number, y1: number) => g.fill(mid - half - 1, y0, half * 2 + 2, y1 - y0, 0x80000000);
    if (headerLines) {
      box(yyo - 1, yyo + headerLines.length * 9);
      for (const l of headerLines) { g.formatted(l, mid - Math.trunc(g.formattedWidth(l) / 2), yyo, 0xffffff, true); yyo += 9; }
      yyo++;
    }
    box(yyo - 1, yyo + rows * 9);
    // Options.getBackgroundColor(0x20ffffff)
    const o = game.options, bg = o.backgroundForChatOnly ? 0x20ffffff : (Math.floor(o.textBackgroundOpacity * 255) << 24) >>> 0;
    for (let i = 0; i < slots; i++) {
      const col = Math.trunc(i / rows), row = i % rows;
      let xo = xxo + col * slotWidth + col * 5;
      const yo = yyo + row * 9;
      g.fill(xo, yo, slotWidth, 8, bg);
      const e = entries[i], spect = e.p.mode === 3;
      g.formatted(e.name, xo, yo, 0xffffff, true, spect ? 0x90 / 255 : 1);
      if (obj && !spect) {
        const left = xo + maxName + 1, right = left + widthForScore;
        if (right - left > 5) {
          if (obj.render === 'hearts') this.hearts(g, yo, left, right, e.p.uuid, e.score, tick);
          else if (e.formatted !== null) g.formatted(e.formatted, right - e.scoreW, yo, 0xffffff, true);
        }
      }
      // extractPingIcon
      const lat = e.p.latency, ping = lat < 0 ? 'icon/ping_unknown' : lat < 150 ? 'icon/ping_5' : lat < 300 ? 'icon/ping_4' : lat < 600 ? 'icon/ping_3' : lat < 1000 ? 'icon/ping_2' : 'icon/ping_1';
      g.sprite(ping, xo - (showHead ? 9 : 0) + slotWidth - 11, yo, 10, 8);
      xo += 0;
    }
    if (footerLines) {
      yyo += rows * 9 + 1;
      box(yyo - 1, yyo + footerLines.length * 9);
      for (const l of footerLines) { g.formatted(l, mid - Math.trunc(g.formattedWidth(l) / 2), yyo, 0xffffff, true); yyo += 9; }
    }
  }
  /** extractTablistHearts: hearts for the score (blinking as it changes), or the health in figures where they do not fit */
  private hearts(g: Gfx, yo: number, left: number, right: number, id: string, score: number, tick: number) {
    let h = this.health.get(id); if (!h) { h = new HealthState(score); this.health.set(id, h); }
    h.update(score, tick);
    const full = Math.ceil(Math.max(score, h.displayed) / 2), toRender = Math.trunc(Math.max(score, Math.max(h.displayed, 20)) / 2), blink = h.blinking(tick);
    if (full <= 0) return;
    const per = Math.floor(Math.min(Math.fround((right - left - 4) / toRender), 9));
    if (per <= 3) {
      // (the hearts as Float.toString writes them: 10.0, 9.5)
      const pct = Math.min(Math.max(score / 20, 0), 1), color = (Math.trunc((1 - pct) * 255) << 16) | (Math.trunc(pct * 255) << 8), hearts = score / 2, hs = Number.isInteger(hearts) ? hearts.toFixed(1) : String(hearts);
      const hp = this.game.uiAssets.tr('multiplayer.player.list.hp', hs), text = right - g.a.textWidth(hp) >= left ? hp : hs;
      g.text(text, Math.trunc((right + left - g.a.textWidth(text)) / 2), yo, color, true);
      return;
    }
    const cont = blink ? 'hud/heart/container_blinking' : 'hud/heart/container';
    for (let i = full; i < toRender; i++) g.sprite(cont, left + i * per, yo, 9, 9);
    for (let i = 0; i < full; i++) {
      const x = left + i * per;
      g.sprite(cont, x, yo, 9, 9);
      if (blink) { if (i * 2 + 1 < h.displayed) g.sprite('hud/heart/full_blinking', x, yo, 9, 9); if (i * 2 + 1 === h.displayed) g.sprite('hud/heart/half_blinking', x, yo, 9, 9); }
      if (i * 2 + 1 < score) g.sprite(i >= 10 ? 'hud/heart/absorbing_full_blinking' : 'hud/heart/full', x, yo, 9, 9);
      if (i * 2 + 1 === score) g.sprite(i >= 10 ? 'hud/heart/absorbing_half_blinking' : 'hud/heart/half', x, yo, 9, 9);
    }
  }
}
