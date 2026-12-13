// Profiles looked up by a player's name or id (ProfileResolver: YggdrasilGameProfileRepository's name lookup and the
// session service's profile fetch), and the skin a profile is drawn in (PlayerSkinRenderCache): a mannequin's, a player
// head's. A profile with just a name or just an id is looked up; one with its own properties is drawn with what they name;
// its patch (a texture, a model, a cape, an elytra) goes over whatever the lookup gives. Mojang's services let no page ask
// them, so the lookups go through the bridge of the page's own server: without it (the game served as plain files) nothing
// is found, and the default skins stay.
import { defaultSkin, type Skin } from './skins';
import { parseTag, type Tag } from '../game/cmd/tag';
import { uuidOfTag } from '../game/cmd/entitydata';

/** a profile as Mojang's services give it: the id (dashed), the name, the properties (name, value) */
export interface ResolvedProfile { id: string; name: string; properties: [string, string][] }
/** what a ResolvableProfile says: a name, an id, its properties, and its skin patch (PlayerSkin.Patch) */
export interface ProfileData { name?: string; id?: string; properties: [string, string][]; texture?: string; model?: string; cape?: string; elytra?: string }
/** the look of a profile as it is drawn: the skin texture, thin arms, the cape and the elytra textures */
export interface SkinLook { tex: string; slim: boolean; cape: string | null; elytra: string | null }

const dashed = (id: string) => { const h = id.replace(/-/g, '').toLowerCase(); return h.length === 32 ? `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` : id; };
/** a texture id as an entity texture (minecraft:entity/player/wide/steve as player/wide/steve; a texture of its own as it is) */
const entityTex = (t: string) => (t.startsWith('$') ? t : t.replace(/^minecraft:/, '').replace(/^entity\//, ''));

/** ResolvableProfile's codec read loosely: a name alone, or a compound with name, id, properties and the patch */
export function readProfileTag(t: Tag | null | undefined): ProfileData | null {
  if (!t) return null;
  if (t.t === 'string') return t.v ? { name: t.v, properties: [] } : null;
  if (t.t !== 'compound') return null;
  const str = (k: string) => { const v = t.v.get(k); return v?.t === 'string' && v.v ? v.v : undefined; };
  const props: [string, string][] = [];
  const p = t.v.get('properties');
  // (a list of name, value and signature, or the old map of name to values)
  if (p?.t === 'list') for (const e of p.v) { if (e.t !== 'compound') continue; const n = e.v.get('name'), v = e.v.get('value'); if (n?.t === 'string' && v?.t === 'string') props.push([n.v, v.v]); }
  else if (p?.t === 'compound') for (const [n, l] of p.v) { if (l.t !== 'list') continue; for (const e of l.v) { const v = e.t === 'compound' ? e.v.get('value') ?? e.v.get('Value') : e.t === 'string' ? e : undefined; if (v?.t === 'string') props.push([n, v.v]); } }
  return { name: str('name'), id: uuidOfTag(t.v.get('id')) ?? undefined, properties: props, texture: str('texture'), model: str('model'), cape: str('cape'), elytra: str('elytra') };
}

/** the answer of one of Mojang's services through the bridge, as JSON (null: none, or not found) */
async function bridgeJson(url: string): Promise<any | null> {
  try {
    const r = await fetch('/mcbridge/fetch?kind=profile&url=' + encodeURIComponent(url), { headers: { 'X-Mcweb-Bridge': '1' } });
    if (!r.ok) return null;
    const text = await r.text();
    return text.trim() ? JSON.parse(text) : null;
  } catch { return null; }
}

/** ProfileResolver: each name and id asked once (what was not found is asked again a minute later) */
export class ProfileResolver {
  private names = new Map<string, { p: Promise<ResolvedProfile | null>; at: number }>();
  private ids = new Map<string, { p: Promise<ResolvedProfile | null>; at: number }>();
  private cached(map: Map<string, { p: Promise<ResolvedProfile | null>; at: number }>, key: string, get: () => Promise<ResolvedProfile | null>): Promise<ResolvedProfile | null> {
    const e = map.get(key), now = performance.now();
    if (e && (!(e as { failed?: boolean }).failed || now - e.at < 60000)) return e.p;
    const entry: { p: Promise<ResolvedProfile | null>; at: number; failed?: boolean } = { p: get(), at: now };
    entry.p.then((r) => { if (!r) entry.failed = true; });
    map.set(key, entry); return entry.p;
  }
  /** GameProfileRepository.findProfileByName, then the profile with its properties */
  fetchByName(name: string): Promise<ResolvedProfile | null> {
    // (StringUtil.isValidPlayerName: no more than sixteen of the characters a name may have)
    if (!/^[!-~]{1,16}$/.test(name) || /[@"' ]/.test(name)) return Promise.resolve(null);
    return this.cached(this.names, name.toLowerCase(), async () => {
      const j = await bridgeJson('https://api.minecraftservices.com/minecraft/profile/lookup/name/' + encodeURIComponent(name));
      return typeof j?.id === 'string' ? this.fetchById(j.id) : null;
    });
  }
  /** MinecraftSessionService.fetchProfile: a profile with its signed properties */
  fetchById(id: string): Promise<ResolvedProfile | null> {
    const h = id.replace(/-/g, '').toLowerCase(); if (!/^[0-9a-f]{32}$/.test(h)) return Promise.resolve(null);
    return this.cached(this.ids, h, async () => {
      const j = await bridgeJson('https://sessionserver.mojang.com/session/minecraft/profile/' + h + '?unsigned=false');
      if (typeof j?.id !== 'string') return null;
      const properties: [string, string][] = Array.isArray(j.properties) ? j.properties.filter((p: any) => typeof p?.name === 'string' && typeof p?.value === 'string').map((p: any) => [p.name, p.value]) : [];
      return { id: dashed(j.id), name: typeof j.name === 'string' ? j.name : '', properties };
    });
  }
  /** ResolvableProfile.resolveProfile: a profile with just a name or just an id is looked up; any other stays as it is */
  resolve(p: ProfileData): Promise<[string, string][]> {
    if (p.properties.length || !!p.name === !!p.id) return Promise.resolve(p.properties);
    return (p.name ? this.fetchByName(p.name) : this.fetchById(p.id!)).then((r) => r?.properties ?? []);
  }
}

/** the game's ProfileResolver (MinecraftServer.services().profileResolver(), and the client's) */
export const profileResolver = new ProfileResolver();

/**
 * PlayerSkinRenderCache: the look of each profile, worked out once; until its skin has come (or when there is none) the
 * default skin of its id is drawn (DefaultPlayerSkin.get of the partial profile: a profile without an id has the nil id's,
 * slim Alex), and its patch goes over either. `version` counts the looks that came in, for what keeps drawings of them
 */
export class ProfileSkins {
  private looks = new Map<string, { look: SkinLook | null; asked: boolean }>();
  private parsed = new Map<string, ProfileData | null>();
  version = 0;
  constructor(private resolver: ProfileResolver, private load: (properties: [string, string][]) => Promise<Skin | null> | null) {}
  /** a profile kept as SNBT (a player head's), read once */
  ofSnbt(snbt: string | null | undefined): ProfileData | null {
    if (!snbt) return null;
    let p = this.parsed.get(snbt);
    if (p === undefined) { try { p = readProfileTag(parseTag(snbt)); } catch { p = null; } this.parsed.set(snbt, p); }
    return p;
  }
  /** the look of a profile now (null: none at all, the caller's default) */
  look(p: ProfileData | null): SkinLook | null {
    if (!p) return null;
    const key = JSON.stringify([p.name ?? '', p.id ?? '', p.properties]);
    let e = this.looks.get(key);
    if (!e) {
      e = { look: null, asked: false }; this.looks.set(key, e);
      const entry = e;
      if (p.properties.length || !!p.name !== !!p.id) {
        entry.asked = true;
        void this.resolver.resolve(p).then((props) => (props.length ? this.load(props) : null)).then((skin) => {
          if (!skin) return;
          entry.look = { tex: skin.tex ?? '', slim: skin.slim, cape: skin.cape ?? null, elytra: skin.elytra ?? null }; this.version++;
        }).catch(() => {});
      }
    }
    // (the default skin of the profile's id while there is no other)
    const def = 'player/' + defaultSkin(p.id ?? '00000000-0000-0000-0000-000000000000');
    const got = e.look, tex = got?.tex || def;
    const patchTex = p.texture ? entityTex(p.texture) : null;
    return {
      tex: patchTex ?? tex,
      slim: p.model ? p.model === 'slim' : patchTex ? patchTex.includes('slim/') : got?.tex ? got.slim : def.includes('/slim/'),
      cape: p.cape ? entityTex(p.cape) : got?.cape ?? null,
      elytra: p.elytra ? entityTex(p.elytra) : got?.elytra ?? null,
    };
  }
}
