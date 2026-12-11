// CommandSourceStack: who runs a command, from where, facing which way, with what rights, and where its messages go.
import type { Game } from '../../engine/game';
import type { Ent } from './ents';

export type Vec3 = [number, number, number];
export type Anchor = 'feet' | 'eyes';
/** CommandSource: where the messages of a command go (the player's chat, a command block's last output) */
export interface Output {
  /** acceptsSuccess, acceptsFailure, shouldInformAdmins */
  acceptsSuccess(): boolean; acceptsFailure(): boolean; informAdmins(): boolean;
  send(msg: string): void;
  /** the player itself (whose messages to the operators skip it) */
  readonly isPlayer?: boolean;
}
/** CommandResultCallback: told of every command run with this source (success and the result) */
export type ResultCallback = (success: boolean, result: number) => void;
/** a failure a command reports (CommandSyntaxException from a command's own checks): only the message */
export class CmdError extends Error { constructor(msg: string) { super(msg); } }

/** a message in a style its parts fall back to (Component.withStyle on the whole): a reset inside goes back to it */
export const inStyle = (codes: string, msg: string) => codes + msg.replace(/\u00a7r/g, '\u00a7r' + codes);
export class Source {
  constructor(
    readonly game: Game, readonly out: Output, readonly pos: Vec3, /** yaw and pitch (Vec2 y and x) */ readonly rot: [number, number],
    readonly dim: string, readonly perm: number, /** the plain name (TextName) and the display name */ readonly name: string, readonly display: string,
    readonly entity: Ent | null, readonly silent = false, readonly callback: ResultCallback | null = null, readonly anchor: Anchor = 'feet',
  ) {}
  private copy(o: Partial<{ out: Output; pos: Vec3; rot: [number, number]; dim: string; perm: number; name: string; display: string; entity: Ent | null; silent: boolean; callback: ResultCallback | null; anchor: Anchor }>): Source {
    return new Source(this.game, o.out ?? this.out, o.pos ?? this.pos, o.rot ?? this.rot, o.dim ?? this.dim, o.perm ?? this.perm, o.name ?? this.name, o.display ?? this.display,
      o.entity !== undefined ? o.entity : this.entity, o.silent ?? this.silent, o.callback !== undefined ? o.callback : this.callback, o.anchor ?? this.anchor);
  }
  /** withEntity: @s and the name become the entity's */
  withEntity(e: Ent): Source { return this.copy({ entity: e, name: e.name().replace(/\u00a7#[0-9a-fA-F]{6}|\u00a7./g, ''), display: e.display() }); }
  withPosition(p: Vec3): Source { return this.copy({ pos: p }); }
  withRotation(r: [number, number]): Source { return this.copy({ rot: r }); }
  withAnchor(a: Anchor): Source { return this.copy({ anchor: a }); }
  withDim(d: string): Source { return this.copy({ dim: d }); }
  withCallback(cb: ResultCallback | null): Source { return this.copy({ callback: cb }); }
  withSuppressedOutput(): Source { return this.copy({ silent: true }); }
  /** withSource: the messages go elsewhere */
  withOutput(out: Output): Source { return this.copy({ out }); }
  withPermission(perm: number): Source { return this.copy({ perm }); }
  /** EntityAnchorArgument.Anchor.apply(source): the position, at the eyes of the entity when anchored there */
  anchored(): Vec3 { const e = this.entity; return this.anchor === 'eyes' && e ? [this.pos[0], this.pos[1] + e.eyeHeight, this.pos[2]] : this.pos; }
  /** facing: turned to look at a point from the anchored position */
  facing(p: Vec3): Source {
    const [fx, fy, fz] = this.anchored(), xd = p[0] - fx, yd = p[1] - fy, zd = p[2] - fz, sd = Math.sqrt(xd * xd + zd * zd), D = 180 / Math.PI;
    return this.withRotation([wrapDegrees(Math.fround(Math.atan2(zd, xd) * D) - 90), wrapDegrees(Math.fround(-(Math.atan2(yd, sd) * D)))]);
  }
  /** hasPermission */
  has(level: number) { return this.perm >= level; }
  /** sendSuccess: to the source (unless silent or the source takes none), and as "[name: message]" to the operators who did not run it */
  sendSuccess(msg: () => string, broadcast: boolean) {
    const self = this.out.acceptsSuccess() && !this.silent, admins = broadcast && this.out.informAdmins() && !this.silent;
    if (!self && !admins) return;
    const m = msg();
    if (self) this.out.send(m);
    // (broadcastToAdmins: the one operator is the player, who gets it when something else ran the command)
    if (admins && this.game.rules.sendCommandFeedback && !this.out.isPlayer && this.game.cheats) this.game.chat(inStyle('§7§o', this.game.uiAssets.tr('chat.type.admin', this.display, m)));
  }
  /** sendFailure: in red */
  sendFailure(msg: string) { if (this.out.acceptsFailure() && !this.silent) this.out.send(inStyle('§c', msg)); }
  /** sendSystemMessage */
  sendSystem(msg: string) { if (!this.silent) this.out.send(msg); }
}
/** Mth.wrapDegrees for floats */
export function wrapDegrees(v: number): number { let a = Math.fround(v % 360); if (a >= 180) a -= 360; if (a < -180) a += 360; return a; }
