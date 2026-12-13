// Mob rendering: LivingEntityRenderer.submit with the models and animations of the farm animals (QuadrupedModel,
// ChickenModel, SheepModel with its wool layers) and of the monsters (ZombieModel, CreeperModel, SpiderModel with its eyes),
// drawn into the same per texture batches as the block entities.
import { potionColor, potionEffects } from '../game/effects';
import { variant, assetTexture } from '../game/mobs/variants';
import { TROPICAL_PATTERNS } from '../game/mobs/aquatic';
import { wolfArmorCracks } from '../game/mobs/wolf';
import type { Mob } from '../game/mobs/entity';
import type { ItemStack } from '../game/items';
import type { Arrow, Bullet } from '../game/projectiles';
import type { Cart, Carts } from '../game/carts';
import type { Boat, Boats } from '../game/boats';
import { lightWord } from './dynamic';
import { equipmentTexture } from './armor';
import { ModelSet, ModelPart, EntityBatches, CULL, NO_CULL, DECAL, SHADOW, SWIRL, PARTICLE, WATER_MASK, OV_NONE, OV_HURT, OV_WHITE, Sink, GLINT, GLINT_ARMOR, glintSettings, glintMatrix, quatMul, quatAxis } from './geom';
import { F, StateInfo } from '../shared/stateinfo';
import { Pose, diffuse } from './pose';
import { DYE } from './special';
import * as anims from './mobanim';
import { thirdPersonHandUse } from './spearanim';

const RAD = Math.PI / 180;
/** CopperGolemOxidationLevels: the texture suffix of each stage of weathering */
const GOLEM_STAGE = ['', '_exposed', '_weathered', '_oxidized'];
const gauss = () => { let u = 0, v = 0; while (u === 0) u = Math.random(); while (v === 0) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
/** the villager metadata of the type and profession textures (VillagerMetadataSection.Hat) */
const VILLAGER_HATS: Record<string, string> = {
  'zombie_villager/profession/farmer': 'full', 'zombie_villager/profession/butcher': 'partial', 'zombie_villager/profession/fletcher': 'full',
  'zombie_villager/profession/shepherd': 'full', 'zombie_villager/profession/fisherman': 'full', 'zombie_villager/profession/librarian': 'full',
  'villager/type/snow': 'full', 'villager/type/desert': 'full', 'villager/profession/farmer': 'full', 'villager/profession/butcher': 'partial',
  'villager/profession/fletcher': 'full', 'villager/profession/shepherd': 'full', 'villager/profession/fisherman': 'full', 'villager/profession/librarian': 'full',
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** LivingEntityRenderer.sleepDirectionToRotation */
const SLEEP_ROT: Record<string, number> = { south: 90, west: 0, north: 270, east: 180 };
const BED_STEP: Record<string, [number, number]> = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };
/** Mth.rotLerp */
const rotLerp = (t: number, a: number, b: number) => { let d = (b - a) % 360; if (d >= 180) d -= 360; if (d < -180) d += 360; return a + t * d; };

/** the entity shadows option */
export const shadowSettings = { on: true };
/**
 * EntityRenderer.extractShadow and ShadowFeatureRenderer: the dark blob under an entity, one quad for every full block within
 * its radius, fading with the distance to the camera, the height above the ground and the light.
 */
export function drawShadow(out: EntityBatches, level: { getState(x: number, y: number, z: number): number; getLight(x: number, y: number, z: number): number }, info: StateInfo,
  x: number, y: number, z: number, radius: number, strength: number, cx: number, cy: number, cz: number, skyDarken: number) {
  // (EntityRenderer.extractRenderState: none with the entity shadows option off)
  if (!shadowSettings.on) return;
  const dx = x - cx, dy = y - cy, dz = z - cz, pow = (1 - (dx * dx + dy * dy + dz * dz) / 256) * strength;
  if (!(radius > 0) || pow <= 0) return;
  const b = out.get('_misc/shadow', SHADOW), x0 = Math.floor(x - radius), x1 = Math.floor(x + radius), z0 = Math.floor(z - radius), z1 = Math.floor(z + radius);
  const depth = Math.min(pow / 0.5 - 1, radius), y0 = Math.floor(y - depth), y1 = Math.floor(y);
  for (let pz = z0; pz <= z1; pz++) for (let px = x0; px <= x1; px++) for (let py = y0; py <= y1; py++) {
    const below = level.getState(px, py - 1, pz), fl = info.flags[below];
    if ((fl & F.INVISIBLE) || !(fl & F.FULL_COLLISION)) continue;
    const l = level.getLight(px, py, pz), bright = l < 0 ? 15 : Math.max(l & 15, (l >> 4) - skyDarken);
    if (bright <= 3) continue;
    const a = info.shapes[info.outline[below]]; if (!a || !a.length) continue;
    let mnx = 1, mny = 1, mnz = 1, mxx = 0, mxz = 0;
    for (let i = 0; i < a.length; i += 6) { mnx = Math.min(mnx, a[i]); mny = Math.min(mny, a[i + 1]); mnz = Math.min(mnz, a[i + 2]); mxx = Math.max(mxx, a[i + 3]); mxz = Math.max(mxz, a[i + 5]); }
    // Lightmap.getBrightness in a dimension without ambient light
    const v = bright / 15, alpha = Math.min(Math.max((pow - (y - py) * 0.5) * 0.5 * (v / (4 - 3 * v)), 0), 1);
    if (alpha <= 0) continue;
    const rx0 = px - x + mnx, rx1 = px - x + mxx, ry = py - y + mny, rz0 = pz - z + mnz, rz1 = pz - z + mxz;
    const u0 = -rx0 / 2 / radius + 0.5, u1 = -rx1 / 2 / radius + 0.5, v0 = -rz0 / 2 / radius + 0.5, v1 = -rz1 / 2 / radius + 0.5;
    const col = ((Math.round(alpha * 255) << 24) | 0xffffff) >>> 0, wx = dx, wy = dy + ry, wz = dz, lw = 240 | (240 << 8);
    const q = [[rx0, rz0, u0, v0], [rx0, rz1, u0, v1], [rx1, rz1, u1, v1], [rx1, rz0, u1, v0]];
    for (const k of SHADOW_ORDER) b.vert(wx + q[k][0], wy, wz + q[k][1], q[k][2], q[k][3], col, lw);
  }
}
const SHADOW_ORDER = [0, 1, 2, 0, 2, 3];

/** TropicalFish.Pattern.base: the patterns of the larger body */
const tropicalLarge = (m: Mob) => (TROPICAL_PATTERNS.find((q) => q[0] === m.data.pattern)?.[1] ?? 0) === 1;

/** HumanoidModel.setupAnim for a passenger: both legs forwards and a little apart */
function ridingLegs(rl: ModelPart, ll: ModelPart) {
  rl.xRot = -1.4137167; rl.yRot = Math.PI / 10; rl.zRot = 0.07853982; ll.xRot = -1.4137167; ll.yRot = -Math.PI / 10; ll.zRot = -0.07853982;
}
export class MobRenderer {
  private pose = new Pose(); private sink: Sink = { batch: null as any, r: 1, g: 1, b: 1, a: 1, light: 0 };
  /** ItemInHandLayer: draws an item in the pose of a hand (set by the game, which owns the item models); `variant` is the look of an item in use */
  held: ((P: Pose, id: string, left: boolean, light: number, variant: number, st?: ItemStack | null) => void) | null = null;
  /** ItemStack.hasFoil: a stack shows the glint, set by the game */
  foil: ((st: ItemStack) => boolean) | null = null;
  /** an item stack in its HEAD transform (CustomHeadLayer) */
  headItem: ((P: Pose, st: ItemStack, light: number) => void) | null = null;
  /** draws a block model into a pose (the enderman's carried block), set by the game */
  block: ((P: Pose, state: number, light: number, overlay?: number) => void) | null = null;
  /** draws an item the way it lies on the ground into a pose (CrossedArmsItemLayer), set by the game; `color` tints a potion */
  ground: ((P: Pose, id: string, light: number, color: number) => void) | null = null;
  /** the state id of a block by name (the mooshroom's mushrooms), set by the game */
  blockId: ((name: string) => number) | null = null;
  /** the block of a block item (BlockItem.getBlock), null for other items */
  blockOf: ((item: string) => string | null) | null = null;
  /** the texture of a worn stack's armour trim on a layer type (null: none) */
  trimOf: ((st: ItemStack, layerType: string) => string | null) | null = null;
  /** the layers of an item's equipment asset for a layer type (EquipmentClientInfo: horse_body, horse_saddle...) */
  /** the layers of the equipment asset a stack is worn as, of a layer type (EquipmentLayerRenderer) */
  equipLayers: ((st: { id: string; extra?: Record<string, string> }, type: string) => { texture: string; dye?: number; dyeable?: boolean; player?: boolean }[]) | null = null;
  /** the layers of an equipment asset by its id, of a layer type */
  equipAsset: ((asset: string, type: string) => { texture: string; dye?: number; dyeable?: boolean; player?: boolean }[]) | null = null;
  /** the in-use look of an item after some ticks of use (-1: as ever) */
  usingVariant: (id: string, ticks: number) => number = () => -1;
  /** Entity.isInvisibleTo: a spectator sees invisible mobs (see-through), set by the game every frame */
  seesInvisible = false;
  /** set while a glowing mob is drawn again for its outline: an invisible one has an outline all the same */
  outlinePass = false;
  /** the look of a mannequin's (or another player's) profile: its skin, thin arms, cape and elytra (PlayerSkinRenderCache) */
  avatarLook: ((m: Mob) => { tex: string; slim: boolean; cape: string | null; elytra: string | null } | null) | null = null;
  constructor(private models: ModelSet) {}
  private layer(m: Mob): [string, string] {
    const t = m.def.type, v = m.data.variant ?? 'temperate', baby = m.baby;
    // (an entry of a variant registry: the mob's, else the default one)
    const byVariant = (reg: string, def: string) => variant(reg, m.data.variant) ?? variant(reg, def);
    if (t === 'skeleton') return ['skeleton#main', 'skeleton/skeleton'];
    if (t === 'sheep') return baby ? ['sheep_baby#main', 'sheep/sheep_baby'] : ['sheep#main', 'sheep/sheep'];
    if (t === 'zombie') return baby ? ['zombie_baby#main', 'zombie/zombie_baby'] : ['zombie#main', 'zombie/zombie'];
    if (t === 'giant') return ['giant#main', 'zombie/zombie'];
    // AvatarRenderer: the player's model (thin arms for a slim skin) in the mannequin's skin
    if (t === 'mannequin') {
      const look = this.avatarLook?.(m); if (look) return [look.slim ? 'player_slim#main' : 'player#main', look.tex];
      const [skin, slim] = (m as unknown as { skin(): [string, boolean] }).skin(); return [slim ? 'player_slim#main' : 'player#main', skin];
    }
    if (t === 'husk' || t === 'drowned' || t === 'frostbite') return baby ? [t + '_baby#main', `zombie/${t}_baby`] : [t + '#main', 'zombie/' + t];
    if (t === 'iron_golem') return ['iron_golem#main', 'iron_golem/iron_golem'];
    if (t === 'snow_golem') return ['snow_golem#main', 'snow_golem/snow_golem'];
    if (t === 'villager') return baby ? ['villager_baby#main', 'villager/villager_baby'] : ['villager#main', 'villager/villager'];
    if (t === 'zombie_villager') return baby ? ['zombie_villager_baby#main', 'zombie_villager/zombie_villager_baby'] : ['zombie_villager#main', 'zombie_villager/zombie_villager'];
    if (t === 'stray' || t === 'bogged' || t === 'parched') return [t + '#main', 'skeleton/' + t];
    if (t === 'cave_spider') return ['cave_spider#main', 'spider/cave_spider'];
    if (t === 'enderman') return ['enderman#main', 'enderman/enderman'];
    if (t === 'slime') return ['slime#main', 'slime/slime'];
    if (t === 'magma_cube') return ['magma_cube#main', 'slime/magmacube'];
    // SulfurCubeRenderer: the small model and texture for a young one
    if (t === 'sulfur_cube') return baby ? ['sulfur_cube_small#main', 'sulfur_cube/sulfur_cube_outer_small'] : ['sulfur_cube#main', 'sulfur_cube/sulfur_cube_outer'];
    if (t === 'zombified_piglin') return baby ? ['zombified_piglin_baby#main', 'piglin/zombified_piglin_baby'] : ['zombified_piglin#main', 'piglin/zombified_piglin'];
    // GhastRenderer: the open eyes and mouth while it charges a shot
    if (t === 'ghast') return ['ghast#main', m.data.charging ? 'ghast/ghast_shooting' : 'ghast/ghast'];
    if (t === 'happy_ghast') return baby ? ['happy_ghast_baby#main', 'ghast/happy_ghast_baby'] : ['happy_ghast#main', 'ghast/happy_ghast'];
    // CopperGolemRenderer.getTextureLocation: the texture of its stage of weathering (CopperGolemOxidationLevels)
    if (t === 'copper_golem') return ['copper_golem#main', 'copper_golem/copper_golem' + GOLEM_STAGE[(m as unknown as { weather: number }).weather ?? 0]];
    if (t === 'nautilus') return baby ? ['nautilus_baby#main', 'nautilus/nautilus_baby'] : ['nautilus#main', 'nautilus/nautilus'];
    // ZombieNautilusRenderer: the model and texture of its variant (corals in warm oceans)
    if (t === 'zombie_nautilus') { const e = byVariant('zombie_nautilus_variant', 'temperate'); return [e?.model === 'warm' ? 'zombie_nautilus_coral#main' : 'zombie_nautilus#main', assetTexture(e?.asset_id) ?? 'nautilus/zombie_nautilus']; }
    if (t === 'blaze') return ['blaze#main', 'blaze/blaze'];
    if (t === 'wither_skeleton') return ['wither_skeleton#main', 'skeleton/wither_skeleton'];
    if (t === 'piglin') return baby ? ['piglin_baby#main', 'piglin/piglin_baby'] : ['piglin#main', 'piglin/piglin'];
    if (t === 'piglin_brute') return ['piglin_brute#main', 'piglin/piglin_brute'];
    if (t === 'hoglin' || t === 'zoglin') return baby ? [t + '_baby#main', `hoglin/${t}_baby`] : [t + '#main', 'hoglin/' + t];
    // StriderRenderer: grey and cold away from lava
    if (t === 'strider') return [baby ? 'strider_baby#main' : 'strider#main', `strider/strider${m.data.cold ? '_cold' : ''}${baby ? '_baby' : ''}`];
    if (t === 'bat') return ['bat#main', 'bat/bat'];
    if (t === 'silverfish') return ['silverfish#main', 'silverfish/silverfish'];
    if (t === 'endermite') return ['endermite#main', 'endermite/endermite'];
    if (t === 'armor_stand') return [m.data.small ? 'armor_stand_small#main' : 'armor_stand#main', 'armorstand/armorstand'];
    if (t === 'phantom') return ['phantom#main', 'phantom/phantom'];
    if (t === 'witch') return ['witch#main', 'witch/witch'];
    if (t === 'pillager' || t === 'vindicator' || t === 'evoker' || t === 'illusioner') return [t + '#main', 'illager/' + t];
    // VexRenderer.getTextureLocation: the angry look while it charges
    if (t === 'vex') return ['vex#main', m.data.charging ? 'illager/vex_charging' : 'illager/vex'];
    if (t === 'allay') return ['allay#main', 'allay/allay'];
    if (t === 'creaking') return ['creaking#main', 'creaking/creaking'];
    if (t === 'breeze') return ['breeze#main', 'breeze/breeze'];
    if (t === 'warden') return ['warden#main', 'warden/warden'];
    if (t === 'sniffer') return baby ? ['sniffer_baby#main', 'sniffer/snifflet'] : ['sniffer#main', 'sniffer/sniffer'];
    if (t === 'ravager') return ['ravager#main', 'illager/ravager'];
    if (t === 'guardian') return ['guardian#main', 'guardian/guardian'];
    if (t === 'elder_guardian') return ['elder_guardian#main', 'guardian/guardian_elder'];
    if (t === 'turtle') return baby ? ['turtle_baby#main', 'turtle/turtle_baby'] : ['turtle#main', 'turtle/turtle'];
    // BeeRenderer.getTextureLocation: angry, with nectar, a baby
    if (t === 'bee') { const angry = (m.data.angerEnd ?? -1) > 0 && (m.data.angerEnd ?? -1) - m.world.gameTime() > 0; return [baby ? 'bee_baby#main' : 'bee#main', `bee/bee${angry ? '_angry' : ''}${m.data.nectar ? '_nectar' : ''}${baby ? '_baby' : ''}`]; }
    // WitherBossRenderer.getTextureLocation: while it swells, the blue texture, flickering in its last four seconds
    if (t === 'wither') { const inv = Math.floor((m.data.invul as number | undefined) ?? 0); return ['wither#main', inv > 0 && (inv > 80 || Math.floor(inv / 5) % 2 !== 1) ? 'wither/wither_invulnerable' : 'wither/wither']; }
    if (t === 'squid' || t === 'glow_squid') return baby ? [t + '_baby#main', `squid/${t}_baby`] : [t + '#main', 'squid/' + t];
    if (t === 'cod') return ['cod#main', 'fish/cod'];
    // WolfRenderer: the picture of its variant for a wild, tame or angry wolf (a pup's of its own)
    if (t === 'wolf') { const e = byVariant('wolf_variant', 'pale'), set = (baby ? e?.baby_assets : null) ?? e?.assets ?? {}; return [baby ? 'wolf_baby#main' : 'wolf#main', assetTexture(set[m.data.tame ? 'tame' : (m as any).angry ? 'angry' : 'wild']) ?? 'wolf/wolf']; }
    // (RabbitRenderer: one named Toast has a look of its own)
    if (t === 'rabbit') return [baby ? 'rabbit_baby#main' : 'rabbit#main', `rabbit/rabbit_${m.data.customName === 'Toast' ? 'toast' : m.data.variant ?? 'brown'}${baby ? '_baby' : ''}`];
    if (t === 'salmon') { const s = m.data.variant; return [s === 'small' ? 'salmon_small#main' : s === 'large' ? 'salmon_large#main' : 'salmon#main', 'fish/salmon']; }
    if (t === 'tropical_fish') { const big = tropicalLarge(m); return [big ? 'tropical_fish_large#main' : 'tropical_fish_small#main', big ? 'fish/tropical_b' : 'fish/tropical_a']; }
    if (t === 'pufferfish') { const s = m.data.puff ?? 0; return [s === 0 ? 'pufferfish_small#main' : s === 1 ? 'pufferfish_medium#main' : 'pufferfish_big#main', 'fish/pufferfish']; }
    if (t === 'creeper') return ['creeper#main', 'creeper/creeper'];
    // ShulkerRenderer.getTextureLocation: its dye colour, or the purple one
    if (t === 'shulker') return ['shulker#main', m.data.color ? 'shulker/shulker_' + m.data.color : 'shulker/shulker'];
    if (t === 'spider') return ['spider#main', 'spider/spider'];
    const tex = `${t}/${t}_${v}${baby ? '_baby' : ''}`;
    // the farm animals: the model and picture of their variant (PigRenderer, CowRenderer, ChickenRenderer)
    const farm = t === 'pig' || t === 'cow' || t === 'chicken' ? byVariant(t + '_variant', 'temperate') : null, model = String(farm?.model ?? 'normal'), ftex = assetTexture(baby ? farm?.baby_asset_id ?? farm?.asset_id : farm?.asset_id) ?? tex;
    if (t === 'pig') return [baby ? 'pig_baby#main' : model === 'cold' ? 'cold_pig#main' : 'pig#main', ftex];
    if (t === 'fox') return [baby ? 'fox_baby#main' : 'fox#main', `fox/fox${m.data.variant === 'snow' ? '_snow' : ''}${m.data.sleeping ? '_sleep' : ''}${baby ? '_baby' : ''}`];
    if (t === 'horse') return [baby ? 'horse_baby#main' : 'horse#main', `horse/horse_${m.data.coat ?? 'white'}${baby ? '_baby' : ''}`];
    if (t === 'donkey' || t === 'mule') return [baby ? t + '_baby#main' : t + '#main', `horse/${t}${baby ? '_baby' : ''}`];
    if (t === 'dolphin') return [baby ? 'dolphin_baby#main' : 'dolphin#main', baby ? 'dolphin/dolphin_baby' : 'dolphin/dolphin'];
    if (t === 'frog') return ['frog#main', assetTexture(byVariant('frog_variant', 'temperate')?.asset_id) ?? 'frog/frog_temperate'];
    if (t === 'tadpole') return ['tadpole#main', 'tadpole/tadpole'];
    if (t === 'armadillo') return [baby ? 'armadillo_baby#main' : 'armadillo#main', baby ? 'armadillo/armadillo_baby' : 'armadillo/armadillo'];
    if (t === 'goat') return [baby ? 'goat_baby#main' : 'goat#main', baby ? 'goat/goat_baby' : 'goat/goat'];
    if (t === 'axolotl') return [baby ? 'axolotl_baby#main' : 'axolotl#main', `axolotl/axolotl_${m.data.variant ?? 'lucy'}${baby ? '_baby' : ''}`];
    // PandaRenderer.getTextureLocation: by the genes it shows
    if (t === 'panda') { const g = (m as any).variant as string; return [baby ? 'panda_baby#main' : 'panda#main', baby ? (g === 'normal' ? 'panda/panda_baby' : `panda/${g}_panda_baby`) : g === 'normal' ? 'panda/panda' : 'panda/panda_' + g]; }
    // CamelRenderer and CamelHuskRenderer (the husk on the grown camel's model)
    if (t === 'camel') return [baby ? 'camel_baby#main' : 'camel#main', baby ? 'camel/camel_baby' : 'camel/camel'];
    if (t === 'camel_husk') return ['camel#main', 'camel/camel_husk'];
    // UndeadHorseRenderer
    if (t === 'zombie_horse' || t === 'skeleton_horse') return [baby ? t + '_baby#main' : t + '#main', `horse/horse_${t === 'zombie_horse' ? 'zombie' : 'skeleton'}${baby ? '_baby' : ''}`];
    if (t === 'wandering_trader') return ['wandering_trader#main', 'wandering_trader/wandering_trader'];
    if (t === 'trader_llama') return [baby ? 'llama_baby#main' : 'llama#main', `llama/llama_${m.data.coat ?? 'creamy'}${baby ? '_baby' : ''}`];
    if (t === 'llama') return [baby ? 'llama_baby#main' : 'llama#main', `llama/llama_${m.data.coat ?? 'creamy'}${baby ? '_baby' : ''}`];
    if (t === 'cat') { const e = byVariant('cat_variant', 'black'); return [baby ? 'cat_baby#main' : 'cat#main', assetTexture(baby ? e?.baby_asset_id ?? e?.asset_id : e?.asset_id) ?? `cat/cat_black${baby ? '_baby' : ''}`]; }
    if (t === 'ocelot') return [baby ? 'ocelot_baby#main' : 'ocelot#main', baby ? 'cat/ocelot_baby' : 'cat/ocelot'];
    if (t === 'parrot') return ['parrot#main', anims.parrotTexture(m.data.variant)];
    if (t === 'polar_bear') return [baby ? 'polar_bear_baby#main' : 'polar_bear#main', baby ? 'bear/polarbear_baby' : 'bear/polarbear'];
    if (t === 'mooshroom') return [baby ? 'mooshroom_baby#main' : 'mooshroom#main', `cow/mooshroom_${m.data.variant ?? 'red'}${baby ? '_baby' : ''}`];
    if (t === 'cow') return [(model === 'normal' ? 'cow' : model + '_cow') + (baby ? '_baby' : '') + '#main', ftex];
    return [baby ? 'chicken_baby#main' : model === 'cold' ? 'cold_chicken#main' : 'chicken#main', ftex];
  }
  /**
   * VillagerProfessionLayer: the biome look, then the trade and its level. A profession with a full hat hides the hat of the
   * biome look (the model without a hat is used for that one). Zombie villagers' biome looks carry no hats.
   */
  private villagerLayers(m: Mob, kind: string, part: (lay: string, tex: string, color: number) => void) {
    const baby = m.baby, type = m.data.vtype ?? 'plains', prof = m.data.prof ?? 'none', hat = (VILLAGER_HATS[kind + '/profession/' + prof] ?? 'none');
    const typeHat = VILLAGER_HATS[kind + '/type/' + type] ?? 'none', typeHatVisible = hat === 'none' || (hat === 'partial' && typeHat !== 'full');
    const main = kind + (baby ? '_baby' : ''), noHat = main + '_no_hat#main';
    part(typeHatVisible ? main + '#main' : noHat, `${kind}/${baby ? 'baby' : 'type'}/${type}`, 0xffffff);
    if (prof === 'none' || baby) return;
    part(main + '#main', `${kind}/profession/${prof}`, 0xffffff);
    if (prof !== 'nitwit') part(main + '#main', `${kind}/profession_level/${['stone', 'iron', 'gold', 'emerald', 'diamond'][Math.min(Math.max((m.data.vlevel ?? 1) - 1, 0), 4)]}`, 0xffffff);
  }
  /** the model's setupAnim for one layer root */
  private anim(root: ModelPart, m: Mob, partial: number, headYaw: number, headPitch: number) {
    root.resetAll();
    const kid = (n: string) => root.children.get(n);
    // a dead mob stands still (LivingEntityRenderer.extractRenderState)
    const pos = m.alive ? (m.walkPos - m.walkSpeed * (1 - partial)) * (m.baby ? 3 : 1) : 0, speed = m.alive ? Math.min(lerp(m.walkSpeedO, m.walkSpeed, partial), 1) : 0, swing = (o: number) => Math.cos(pos * 0.6662 + o) * 1.4 * speed;
    const head = kid('head'), type = m.def.family ?? m.def.type;
    const fn = (anims as Record<string, unknown>)[type];
    if (typeof fn === 'function' && type !== 'humanoid') { (fn as (r: ModelPart, c: anims.AnimCtx) => void)(root, { m, partial, pos, speed, headYaw, headPitch, age: m.tickCount + partial }); return; }
    if (type === 'zombie') {
      // HumanoidModel.setupAnim, then ZombieModel: the arms are held out, higher when it is about to strike
      const ra = kid('right_arm'), la = kid('left_arm'), rl = kid('right_leg'), ll = kid('left_leg'), body = kid('body');
      if (head) { head.xRot = headPitch * RAD; head.yRot = headYaw * RAD; }
      if (!ra || !la || !rl || !ll || !body) return;
      rl.xRot = Math.cos(pos * 0.6662) * 1.4 * speed; ll.xRot = Math.cos(pos * 0.6662 + Math.PI) * 1.4 * speed;
      rl.yRot = 0.005; ll.yRot = -0.005; rl.zRot = 0.005; ll.zRot = -0.005;
      // HumanoidModel.setupAnim: a rider's legs straddle its mount (its arms are a zombie's anyway)
      const riding = !!m.vehicle;
      if (riding) ridingLegs(rl, ll);
      const sw = m.swingTime >= 0 ? Math.min((m.swingTime + partial) / 6, 1) : 0, scale = m.baby ? 0.5 : 1;
      if (sw > 0) {
        body.yRot = Math.sin(Math.sqrt(sw) * Math.PI * 2) * 0.2;
        ra.z = Math.sin(body.yRot) * 5 * scale; ra.x = -Math.cos(body.yRot) * 5 * scale; la.z = -Math.sin(body.yRot) * 5 * scale; la.x = Math.cos(body.yRot) * 5 * scale;
      }
      // AnimationUtils.animateZombieArms and bobArms
      const drop = -Math.PI / (m.aggressive ? 1.5 : 2.25), ay = Math.sin(sw * Math.PI), ax = Math.sin((1 - (1 - sw) * (1 - sw)) * Math.PI);
      const xr = drop + ay * 1.2 - ax * 0.4, yr = 0.1 - ay * 0.6, age = m.tickCount + partial, bz = Math.cos(age * 0.09) * 0.05 + 0.05, bx = Math.sin(age * 0.067) * 0.05;
      ra.xRot = xr + bx; ra.yRot = -yr; ra.zRot = bz; la.xRot = xr - bx; la.yRot = yr; la.zRot = -bz;
      // a zombie with a spear holds it out like a player does (HumanoidModel's SPEAR pose), and its arms are not a zombie's
      if (m.hand?.endsWith('_spear') && head) {
        ra.xRot = Math.cos(pos * 0.6662 + Math.PI) * speed + bx; ra.zRot = bz; la.xRot = Math.cos(pos * 0.6662) * speed - bx; la.yRot = 0; la.zRot = -bz;
        if (riding) { ra.xRot -= Math.PI / 5; la.xRot -= Math.PI / 5; }
        thirdPersonHandUse(ra, head, true, null, 0, false); ra.zRot += bz; ra.xRot += bx;
      }
      // DrownedModel.setupAnim: a swimming drowned strokes with its arms over its head and kicks
      const sa = lerp(m.data.swimO ?? 0, m.data.swim ?? 0, partial);
      if (sa > 0) {
        const rl2 = (t: number, a: number, b: number) => a + t * (((((b - a) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
        ra.xRot = rl2(sa, ra.xRot, (-Math.PI * 4) / 5) + sa * 0.35 * Math.sin(0.1 * age); la.xRot = rl2(sa, la.xRot, (-Math.PI * 4) / 5) - sa * 0.35 * Math.sin(0.1 * age);
        ra.zRot = rl2(sa, ra.zRot, -0.15); la.zRot = rl2(sa, la.zRot, 0.15);
        ll.xRot -= sa * 0.55 * Math.sin(0.1 * age); rl.xRot += sa * 0.55 * Math.sin(0.1 * age);
        if (head) head.xRot = 0;
      }
      // BoggedModel: shorn of its mushrooms
      return;
    }
    if (type === 'skeleton') {
      // HumanoidModel.setupAnim: the limbs swing with the walk; a skeleton that is after something aims its bow with both arms
      const ra = kid('right_arm'), la = kid('left_arm'), rl = kid('right_leg'), ll = kid('left_leg'), body = kid('body');
      if (!head || !ra || !la || !rl || !ll || !body) return;
      // BoggedModel.setupAnim: the mushrooms go with the shearing
      const shrooms = head.children.get('mushrooms'); if (shrooms) shrooms.visible = !m.data.sheared;
      head.xRot = headPitch * RAD; head.yRot = headYaw * RAD;
      ra.xRot = Math.cos(pos * 0.6662 + Math.PI) * 2 * speed * 0.5; la.xRot = Math.cos(pos * 0.6662) * 2 * speed * 0.5;
      rl.xRot = Math.cos(pos * 0.6662) * 1.4 * speed; ll.xRot = Math.cos(pos * 0.6662 + Math.PI) * 1.4 * speed;
      rl.yRot = 0.005; ll.yRot = -0.005; rl.zRot = 0.005; ll.zRot = -0.005;
      // HumanoidModel.setupAnim: astride a mount, the arms a little forwards
      if (m.vehicle) { ra.xRot -= Math.PI / 5; la.xRot -= Math.PI / 5; ridingLegs(rl, ll); }
      const bow = m.hand === 'bow', age = m.tickCount + partial;
      la.yRot = 0; ra.yRot = 0;
      // AbstractSkeletonRenderer.getArmPose: BOW_AND_ARROW for the main arm
      if (bow && m.aggressive) { ra.yRot = -0.1 + head.yRot; la.yRot = 0.1 + head.yRot + 0.4; ra.xRot = -Math.PI / 2 + head.xRot; la.xRot = -Math.PI / 2 + head.xRot; }
      // setupAttackAnimation
      const sw = m.swingTime >= 0 ? Math.min((m.swingTime + partial) / 6, 1) : 0;
      if (sw > 0) {
        body.yRot = Math.sin(Math.sqrt(sw) * Math.PI * 2) * 0.2;
        ra.z = Math.sin(body.yRot) * 5; ra.x = -Math.cos(body.yRot) * 5; la.z = -Math.sin(body.yRot) * 5; la.x = Math.cos(body.yRot) * 5;
        ra.yRot += body.yRot; la.yRot += body.yRot; la.xRot += body.yRot;
        const q = 1 - sw, aa = Math.sin((1 - q * q * q * q) * Math.PI), bb = Math.sin(sw * Math.PI) * -(head.xRot - 0.7) * 0.75;
        ra.xRot -= aa * 1.2 + bb; ra.yRot += body.yRot * 2; ra.zRot += Math.sin(sw * Math.PI) * -0.4;
      }
      // AnimationUtils.bobModelPart
      const bz = Math.cos(age * 0.09) * 0.05 + 0.05, bx = Math.sin(age * 0.067) * 0.05;
      ra.zRot += bz; ra.xRot += bx; la.zRot -= bz; la.xRot -= bx;
      // SkeletonModel.setupAnim: without a bow it comes on with its arms stretched out
      if (m.aggressive && !bow) {
        const s2 = Math.sin(sw * Math.PI), s1 = Math.sin((1 - (1 - sw) * (1 - sw)) * Math.PI);
        ra.zRot = 0; la.zRot = 0; ra.yRot = -(0.1 - s2 * 0.6); la.yRot = 0.1 - s2 * 0.6;
        ra.xRot = -Math.PI / 2 - (s2 * 1.2 - s1 * 0.4); la.xRot = -Math.PI / 2 - (s2 * 1.2 - s1 * 0.4);
        ra.zRot += bz; ra.xRot += bx; la.zRot -= bz; la.xRot -= bx;
      }
      return;
    }
    if (type === 'spider') {
      if (head) { head.xRot = headPitch * RAD; head.yRot = headYaw * RAD; }
      const p = pos * 0.6662, legs = ['hind', 'middle_hind', 'middle_front', 'front'], phase = [0, Math.PI, Math.PI / 2, (Math.PI * 3) / 2];
      for (let i = 0; i < 4; i++) {
        const sw = -(Math.cos(p * 2 + phase[i]) * 0.4) * speed, st = Math.abs(Math.sin(p + phase[i]) * 0.4) * speed, r = kid(`right_${legs[i]}_leg`), l = kid(`left_${legs[i]}_leg`);
        if (r) { r.yRot += sw; r.zRot += st; } if (l) { l.yRot -= sw; l.zRot -= st; }
      }
      return;
    }
    if (m.def.type === 'chicken') {
      const d = m.data, flap = lerp(d.oFlap ?? 0, d.flap ?? 0, partial), fs = lerp(d.oFlapSpeed ?? 0, d.flapSpeed ?? 0, partial), angle = (Math.sin(flap) + 1) * fs;
      const rl = kid('right_leg'), ll = kid('left_leg'), rw = kid('right_wing'), lw = kid('left_wing');
      if (rl) rl.xRot = swing(0); if (ll) ll.xRot = swing(Math.PI); if (rw) rw.zRot = angle; if (lw) lw.zRot = -angle;
      if (head) { head.xRot = headPitch * RAD; head.yRot = headYaw * RAD; }
      return;
    }
    if (head) { head.xRot = headPitch * RAD; head.yRot = headYaw * RAD; }
    const rh = kid('right_hind_leg'), lh = kid('left_hind_leg'), rf = kid('right_front_leg'), lf = kid('left_front_leg');
    if (rh) rh.xRot = swing(0); if (lh) lh.xRot = swing(Math.PI); if (rf) rf.xRot = swing(Math.PI); if (lf) lf.xRot = swing(0);
    if (m.def.type === 'sheep' && head) {
      // Sheep.getHeadEatPositionScale / getHeadEatAngleScale
      const t = m.data.eatAnim ?? 0;
      const posScale = t <= 0 ? 0 : t >= 4 && t <= 36 ? 1 : t < 4 ? (t - partial) / 4 : -(t - 40 - partial) / 4;
      const angle = t > 4 && t <= 36 ? Math.PI / 5 + 0.21991149 * Math.sin(((t - 4 - partial) / 32) * 28.7) : t > 0 ? Math.PI / 5 : headPitch * RAD;
      head.y += posScale * 9 * (m.baby ? 0.5 : 1); head.xRot = angle;
    }
  }
  /** LlamaSpitRenderer: the gob raised 0.15, turned by its yaw less 90 degrees and tipped by its pitch */
  /** ExperienceOrbRenderer: one of the orb pictures turned to the camera, the colour cycling from green to yellow, lit a little brighter */
  drawOrb(out: EntityBatches, x: number, y: number, z: number, icon: number, age: number, light: number, yaw: number, pitch: number) {
    const b = out.get('experience/experience_orb', DECAL, OV_NONE);
    const u0 = ((icon % 4) * 16) / 64, u1 = u0 + 0.25, v0 = (Math.floor(icon / 4) * 16) / 64, v1 = v0 + 0.25;
    const t = age / 2, r = Math.trunc((Math.sin(t) + 1) * 0.5 * 255), bl = Math.trunc((Math.sin(t + (Math.PI * 4) / 3) + 1) * 0.1 * 255);
    const col = (128 << 24) | (bl << 16) | (255 << 8) | r;
    // getBlockLightLevel + 7
    const lw = lightWord(light < 0 ? -1 : (light & 0xf0) | Math.min(15, (light & 15) + 7));
    // Camera.rotation: yaw then pitch; the quad is 0.3 across, from a quarter below the middle to three quarters above
    const yr = (yaw * Math.PI) / 180, pr = (pitch * Math.PI) / 180, k = 0.3;
    const rx = -Math.cos(yr) * k, rz = -Math.sin(yr) * k, ux = -Math.sin(yr) * Math.sin(pr) * k, uy = Math.cos(pr) * k, uz = Math.cos(yr) * Math.sin(pr) * k;
    const cy = y + 0.1, c = [[-0.5, -0.25, u0, v1], [0.5, -0.25, u1, v1], [0.5, 0.75, u1, v0], [-0.5, 0.75, u0, v0]];
    for (const i of [0, 1, 2, 0, 2, 3]) { const [a, d, u, v] = c[i]; b.vert(x + rx * a + ux * d, cy + uy * d, z + rz * a + uz * d, u, v, col, lw); }
  }
  /** FishingHookRenderer: the bobber, half a block across, facing the camera */
  drawBobber(out: EntityBatches, x: number, y: number, z: number, light: number, yaw: number, pitch: number) {
    const b = out.get('fishing/fishing_hook', NO_CULL, OV_NONE), lw = lightWord(light), col = 0xffffffff >>> 0;
    const yr = (yaw * Math.PI) / 180, pr = (pitch * Math.PI) / 180, k = 0.5;
    const rx = -Math.cos(yr) * k, rz = -Math.sin(yr) * k, ux = -Math.sin(yr) * Math.sin(pr) * k, uy = Math.cos(pr) * k, uz = Math.cos(yr) * Math.sin(pr) * k;
    const c = [[-0.5, -0.5, 0, 1], [0.5, -0.5, 1, 1], [0.5, 0.5, 1, 0], [-0.5, 0.5, 0, 0]];
    for (const i of [0, 1, 2, 0, 2, 3]) { const [a, d, u, v] = c[i]; b.vert(x + rx * a + ux * d, y + uy * d, z + rz * a + uz * d, u, v, col, lw); }
  }
  /** LeashKnotRenderer: the knot on its fence post */
  drawKnot(out: EntityBatches, x: number, y: number, z: number, light: number) {
    const P = this.pose, s = this.sink, M = this.models, lay = 'leash_knot#main'; if (!M.has(lay)) return;
    P.reset(); P.translate(x, y, z); P.scale(-1, -1, 1);
    s.batch = out.get('lead_knot/lead_knot', CULL, OV_NONE); s.light = lightWord(light); s.a = 1; s.flat = false; s.r = 1; s.g = 1; s.b = 1;
    M.get(lay).render(P, s);
  }
  drawSpit(out: EntityBatches, x: number, y: number, z: number, yRot: number, xRot: number, light: number) {
    const P = this.pose, s = this.sink, M = this.models, lay = 'llama_spit#main'; if (!M.has(lay)) return;
    P.reset(); P.translate(x, y + 0.15, z); P.rotate(1, yRot - 90); P.rotate(2, xRot);
    s.batch = out.get('llama/llama_spit', NO_CULL, OV_NONE); s.light = lightWord(light); s.a = 1; s.flat = false; s.r = 1; s.g = 1; s.b = 1;
    M.get(lay).render(P, s);
  }
  /** `gui`: drawn into a screen (the horse in its inventory) with that pose and turn in place of its own place and look */
  draw(m: Mob, out: EntityBatches, cx: number, cy: number, cz: number, partial: number, light: number, gui: { m: number[]; bodyRot: number; headYaw: number; xRot: number } | null = null) {
    const P = this.pose, s = this.sink, M = this.models, [layer, tex] = this.layer(m);
    if (!M.has(layer)) return;
    const x = lerp(m.ox, m.x, partial), y = lerp(m.oy, m.y, partial), z = lerp(m.oz, m.z, partial);
    const headRot = rotLerp(partial, m.yHeadRotO, m.yHeadRot), bodyRot = rotLerp(partial, m.yBodyRotO, m.yBodyRot);
    let headYaw = (headRot - bodyRot) % 360; if (headYaw >= 180) headYaw -= 360; if (headYaw < -180) headYaw += 360;
    let headPitch = lerp(m.xRotO, m.xRot, partial);
    if (gui) { headYaw = gui.headYaw; headPitch = gui.xRot; }
    P.reset(); if (gui) P.m = gui.m.slice(); else P.translate(x - cx, y - cy, z - cz);
    // ShulkerRenderer.getRenderOffset: it slides in from where it teleported from
    const shulker = m.def.type === 'shulker' ? (m as Mob & { renderOffset(p: number): number[] | null; face: number }) : null;
    if (shulker && !gui) { const o = shulker.renderOffset(partial); if (o) P.translate(o[0], o[1], o[2]); }
    const fam = m.def.family ?? m.def.type, age = m.tickCount + partial;
    // GlowSquidRenderer.getBlockLightLevel: it shines unless it was hurt in the last few seconds
    if (m.def.type === 'glow_squid') { const t = 1 - (m.data.dark ?? 0) / 10, g = Math.trunc(t < 0 ? 0 : t > 1 ? 15 : t * 15), l = light < 0 ? 240 : light; light = (l & 0xf0) | (g === 15 ? 15 : Math.max(g, l & 15)); }
    // PufferfishRenderer.setupRotations: it bobs up and down
    if (m.def.type === 'pufferfish') P.translate(0, Math.cos(age * 0.05) * 0.08, 0);
    // AvatarRenderer.getRenderOffset: a crouching figure a little lower
    const manPose = m.def.type === 'mannequin' ? (m as unknown as { poseName: string }).poseName : '';
    if (manPose === 'crouching' && !gui) P.translate(0, -0.125 * 0.9375, 0);
    // EndermanRenderer.getRenderOffset: a screaming enderman trembles
    if (m.def.type === 'enderman' && (m as any).creepy) P.translate(gauss() * 0.02, 0, gauss() * 0.02);
    // LivingEntityRenderer.submit: the scale attribute, before the turns (LivingEntity.getScale)
    { const sc = m.scale; if (sc !== 1) P.scale(sc, sc, sc); }
    // LivingEntityRenderer.setupRotations: a mob frozen through shakes, and so does a zombie turning into something else and
    // a skeleton turning into a stray (and a cold strider: StriderRenderer.isShaking)
    let br = gui ? gui.bodyRot : bodyRot; if (m.data.convert !== undefined || m.data.cure !== undefined || m.data.cold || m.data.freezeConvert !== undefined || m.ticksFrozen >= 140) br += Math.cos(Math.floor(m.tickCount + partial) * 3.25) * Math.PI * 0.4;
    // SquidRenderer.setupRotations: turned with its body, pitched and spun around its middle (and no tipping over when it dies)
    const squid = fam === 'squid' ? (m as any) : null;
    // LivingEntityRenderer: a sleeper lies along its bed, the head a little way towards the pillow
    const bedFacing = !gui && m.data.bed ? (m.data.bedFacing as string | undefined) : undefined;
    if (bedFacing) { const st = BED_STEP[bedFacing] ?? [0, 0]; P.translate(-st[0] * 0.1, 0, -st[1] * 0.1); P.rotate(1, SLEEP_ROT[bedFacing] ?? br); P.rotate(2, 90); P.rotate(1, 270); }
    else if (squid) { P.translate(0, m.baby ? 0.25 : 0.5, 0); P.rotate(1, 180 - br); P.rotate(0, lerp(squid.xBodyRotO, squid.xBodyRot, partial)); P.rotate(1, lerp(squid.zBodyRotO, squid.zBodyRot, partial)); P.translate(0, m.baby ? -0.6 : -1.2, 0); }
    // LivingEntityRenderer.setupRotations: a mannequin sleeping without a bed lies along its turn
    else if (manPose === 'sleeping' && !gui) { P.rotate(1, br); P.rotate(2, 90); P.rotate(1, 270); }
    // ShulkerRenderer.setupRotations: turned with its body half way round
    else P.rotate(1, shulker ? -br : 180 - br);
    // AvatarRenderer.setupRotations: swimming it lies face down, gliding it leans into the flight
    if (manPose === 'swimming' && !gui) { P.rotate(0, -90); P.translate(0, -1, 0.3); }
    if (manPose === 'fall_flying' && !gui) P.rotate(0, -90 - lerp(m.xRotO, m.xRot, partial));
    // ArmorStandRenderer.setupRotations: a stand that was hit wobbles for a quarter of a second
    if (m.def.type === 'armor_stand' && !gui) { const wig = m.world.gameTime() - (m as unknown as { lastHit: number }).lastHit + partial; if (wig < 5) P.rotate(1, Math.sin((wig / 1.5) * Math.PI) * 3); }
    // IronGolemRenderer.setupRotations: it sways from side to side as it walks
    if (m.def.type === 'iron_golem') {
      const ws = m.alive ? Math.min(lerp(m.walkSpeedO, m.walkSpeed, partial), 1) : 0, wp = (m.alive ? m.walkPos - m.walkSpeed * (1 - partial) : 0) + 6;
      if (!(ws < 0.01)) P.rotate(2, 6.5 * ((Math.abs((wp % 13) - 6.5) - 3.25) / 3.25));
    }
    // DrownedRenderer.setupRotations: tipped forwards into the swim, around the middle of the body
    const swimA = m.def.type === 'drowned' ? lerp(m.data.swimO ?? 0, m.data.swim ?? 0, partial) : 0;
    if (swimA > 0) { const h = m.height / 2; P.translate(0, h, 0); P.rotate(0, lerp(0, -10 - lerp(m.xRotO, m.xRot, partial), swimA)); P.translate(0, -h, 0); }
    // the dying mob tips over (a spider onto its back: getFlipDegrees); a creaking torn down with its heart stays upright
    // and shows no red (CreakingRenderer.extractRenderState)
    const tearing = m.def.type === 'creaking' && !!m.data.tearingDown;
    if (m.deathTime > 0 && !squid && !tearing) { const f = Math.min(Math.sqrt(Math.max(((m.deathTime + partial - 1) / 20) * 1.6, 0)), 1); P.rotate(2, f * ((m.def.family ?? m.def.type) === 'spider' || m.def.type === 'silverfish' || m.def.type === 'endermite' ? 180 : 90)); }
    // LivingEntityRenderer.isUpsideDown: Dinnerbone and Grumm stand on their heads
    else if (!squid && (m.data.customName === 'Dinnerbone' || m.data.customName === 'Grumm')) { P.translate(0, m.height + 0.1, 0); P.rotate(2, 180); }
    // PhantomRenderer.setupRotations: it pitches with its flight
    if (m.def.type === 'phantom') P.rotate(0, lerp(m.xRotO, m.xRot, partial));
    // FoxRenderer.setupRotations: a pouncing fox pitches along its leap
    if (m.def.type === 'fox' && (m.data.pouncing || m.data.faceplanted)) P.rotate(0, -lerp(m.xRotO, m.xRot, partial));
    // PandaRenderer.setupRotations: the roll forwards in four quarters with its hops, sitting up (shaking when frightened) and
    // lying on its back
    if (m.def.type === 'panda') {
      const pd = m as any, xr = lerp(m.xRotO, m.xRot, partial), rt = pd.rollCounter > 0 ? pd.rollCounter + partial : 0;
      if (rt > 0) {
        const tr = rt - Math.floor(rt), rp = Math.floor(rt), nx = rp + 1, y = m.baby ? 0.3 : 0.8;
        const ang = (a: number, b: number, th: number) => (nx < th ? lerp(a, b, tr) : a);
        if (rp < 8) { const a = ang((90 * rp) / 7, (90 * nx) / 7, 8); P.translate(0, (y + 0.2) * (a / 90), 0); P.rotate(0, -a); }
        else if (rp < 16) { const a = ang(90 + (90 * (rp - 8)) / 7, 90 + (90 * (nx - 8)) / 7, 16); P.translate(0, y + 0.2 + ((y - 0.2) * (a - 90)) / 90, 0); P.rotate(0, -a); }
        else if (rp < 24) { const a = ang(180 + (90 * (rp - 16)) / 7, 180 + (90 * (nx - 16)) / 7, 24); P.translate(0, y + (y * (270 - a)) / 90, 0); P.rotate(0, -a); }
        else if (rp < 32) { const a = ang(270 + (90 * (rp - 24)) / 7, 270 + (90 * (nx - 24)) / 7, 32); P.translate(0, y * ((360 - a) / 90), 0); P.rotate(0, -a); }
      }
      const sit = lerp(pd.sitAmountO, pd.sitAmount, partial);
      if (sit > 0) {
        P.translate(0, 0.8 * sit, 0); P.rotate(0, lerp(xr, xr + 90, sit)); P.translate(0, -1 * sit, 0);
        if (pd.scared) { P.rotate(1, Math.cos(age * 1.25) * Math.PI * 0.05); if (m.baby) P.translate(0, 0.8, 0.55); }
      }
      const back = lerp(pd.onBackAmountO, pd.onBackAmount, partial);
      if (back > 0) { P.translate(0, (m.baby ? 0.5 : 1.3) * back, 0); P.rotate(0, lerp(xr, xr + 180, back)); }
    }
    // CatRenderer.setupRotations: a cat lying down rolls onto its side (a little further over on a sleeping player)
    if (m.def.type === 'cat') { const c = m as any, l = lerp(c.lieDownO, c.lieDown, partial); if (l > 0) { P.translate(0.4 * l, 0.15 * l, 0.1 * l); P.rotate(2, 90 * l); if (c.onSleeper) P.translate(0.15 * l, 0, 0); } }
    // CodRenderer, SalmonRenderer and TropicalFishRenderer.setupRotations: the body sways; on land the fish lies on its side
    if (fam === 'fish' && m.def.type !== 'pufferfish') {
      const salmon = m.def.type === 'salmon', amp = salmon && !m.inWater ? 1.3 : 1, ang = salmon && !m.inWater ? 1.7 : 1;
      P.rotate(1, amp * 4.3 * Math.sin(ang * 0.6 * age));
      if (!m.inWater) { if (m.def.type === 'cod') P.translate(0.1, 0.1, -0.1); else P.translate(0.2, 0.1, 0); P.rotate(2, 90); }
    }
    // ShulkerRenderer.setupRotations: then about its middle onto the face it holds (Direction.getRotation of the opposite face)
    if (shulker) {
      P.translate(0, 0.5, 0);
      switch (shulker.face ^ 1) {
        case 0: P.rotate(0, 180); break;
        case 2: P.rotate(0, 90); P.rotate(2, 180); break;
        case 3: P.rotate(0, 90); break;
        case 4: P.rotate(0, 90); P.rotate(2, 90); break;
        case 5: P.rotate(0, 90); P.rotate(2, -90); break;
      }
      P.translate(0, -0.5, 0);
    }
    P.scale(-1, -1, 1);
    // OverlayTexture: red for a hurt or dying mob, flashing white for a creeper whose fuse burns
    let overlay = (m.hurtTime > 0 || m.deathTime > 0) && !tearing ? OV_HURT : OV_NONE;
    if (m.def.type === 'creeper') {
      // CreeperRenderer.scale and getWhiteOverlayProgress
      const g0 = lerp(m.data.oldSwell ?? 0, m.data.swell ?? 0, partial) / 28, wobble = 1 + Math.sin(g0 * 100) * g0 * 0.01;
      let g = Math.min(Math.max(g0, 0), 1); g *= g; g *= g;
      const sc = (1 + g * 0.4) * wobble; P.scale(sc, (1 + g * 0.1) / wobble, sc);
      if (overlay === OV_NONE && Math.trunc(g0 * 10) % 2 !== 0) overlay = OV_WHITE + Math.trunc(Math.min(Math.max(g0, 0.5), 1) * 15);
    }
    // GiantMobRenderer.scale: six times a zombie; AvatarRenderer.scale: a figure at fifteen sixteenths
    if (m.def.type === 'giant') P.scale(6, 6, 6);
    if (m.def.type === 'mannequin') P.scale(0.9375, 0.9375, 0.9375);
    // WitherBossRenderer.scale: twice the size, shrunk by up to a quarter while it swells
    if (m.def.type === 'wither') { const inv = (m.data.invul as number | undefined) ?? 0, sc = 2 - (inv > 0 ? ((inv - partial) / 220) * 0.5 : 0); P.scale(sc, sc, sc); }
    // PhantomRenderer.scale
    if (m.def.type === 'phantom') { const sc = 1 + 0.15 * (m.data.size ?? 0); P.scale(sc, sc, sc); P.translate(0, 1.3125, 0.1875); }
    // AbstractCubeMobRenderer.scale: the size, squashed and stretched by the squish
    if (m.def.type === 'slime' || m.def.type === 'magma_cube') {
      const sl = m as any, size = sl.size as number, ss = lerp(sl.oSquish, sl.squish, partial) / (size * 0.5 + 1), w = 1 / (ss + 1);
      P.scale(0.999, 0.999, 0.999); P.translate(0, 0.001, 0); P.scale(w * size, (1 / w) * size, w * size);
    }
    // SulfurCubeRenderer.scale: no squish with a block in it; swelling like TNT in the last half second of a fuse; the big
    // model at half size, then up to stand on the ground (a pixel lower when it is invisible)
    const cube = m.def.type === 'sulfur_cube' ? (m as unknown as { size: number; squish: number; oSquish: number; bodyItem: ItemStack | null; fuse: number }) : null;
    const cubeFuse = cube && cube.fuse >= 0 ? cube.fuse - partial + 1 : 0;
    if (cube) {
      const size = cube.size, ss = cube.bodyItem ? 0 : lerp(cube.oSquish, cube.squish, partial) / (size * 0.5 + 1), w = 1 / (ss + 1);
      P.scale(0.999, 0.999, 0.999); P.translate(0, 0.001, 0); P.scale(w * size, (1 / w) * size, w * size);
      if (cubeFuse < 10 && cubeFuse > 0) { let k = Math.min(Math.max(1 - cubeFuse / 10, 0), 1); k *= k; k *= k; const sw = 1 + k * 0.3; P.scale(sw, sw, sw); }
      const ex = m.baby ? 1 : 0.5; P.scale(ex, ex, ex); P.translate(0, (m.baby ? 1.24 : 0.98) - (m.invisible ? 0 : 1) / 16, 0);
    }
    P.translate(0, -1.501, 0);
    // LivingEntityRenderer.getRenderType and RenderLayer.coloredCutoutModelCopyLayerRender: an invisible mob shows no body and
    // none of the layers drawn from its texture (its eyes, and what it wears or carries, it keeps), unless it is seen through
    // by a spectator (the body alone, at 15%) or drawn for its outline
    // (IllusionerRenderer.isBodyVisible: an illusioner always shows: invisible it is drawn four times over)
    const hidden = m.invisible && !this.outlinePass && m.def.type !== 'illusioner';
    const part = (lay: string, texture: string, color: number, eyes = false, translucent = false, gear = false, order = 0) => {
      if (!M.has(lay)) return;
      let ghost = false;
      if (hidden && !eyes && !gear) { if (!(this.seesInvisible && lay === layer && texture === tex)) return; ghost = true; }
      const root = M.get(lay); this.anim(root, m, partial, headYaw, headPitch);
      // RenderType.eyes: blended over the model, unshaded and at full brightness
      // (a shulker's shell is culled: RenderTypes.entityCutoutZOffset)
      // (RenderTypes.entityTranslucent for the whole model of an allay, a vex or a breeze: blended, and it hides what is behind it)
      const glassy = lay === layer && (m.def.type === 'allay' || m.def.type === 'vex' || m.def.type === 'breeze');
      s.batch = eyes ? out.get(texture, DECAL) : translucent ? out.get(texture, DECAL, overlay, order) : glassy || ghost ? out.get(texture, PARTICLE, overlay) : out.get(texture, shulker ? CULL : NO_CULL, overlay); s.light = eyes ? lightWord(255) : lightWord(light); s.a = ghost ? 0.15 : 1; s.flat = eyes;
      s.r = ((color >> 16) & 255) / 255; s.g = ((color >> 8) & 255) / 255; s.b = (color & 255) / 255;
      root.render(P, s); s.flat = false;
    };
    // (SimpleEquipmentLayer and the like: what is worn shows on an invisible mob)
    const gearPart = (lay: string, texture: string, color: number, eyes = false, translucent = false) => part(lay, texture, color, eyes, translucent, true);
    // WolfRenderer.getModelTint: a wet wolf is darker
    const wet = m.def.type === 'wolf' ? (m as any).wetShade(partial) as number : 1, wetTint = Math.round(wet * 255) * 0x10101;
    if (cube) {
      // SulfurCubeInnerLayer, drawn first (order -1): the block it holds (on an invisible cube too) turned over into the
      // jelly, or the see-through core; flashing white like TNT while it is lit
      const lit = cubeFuse > 0 && Math.trunc(cubeFuse / 5) % 2 === 0, keep = overlay;
      if (lit) overlay = OV_WHITE + 15;
      const bn = cube.bodyItem ? this.blockOf?.(cube.bodyItem.id) : null;
      if (bn && this.block && this.blockId) {
        P.push(); P.rotate(0, 180); if (m.baby) P.scale(0.5, 0.5, 0.5); P.translate(-0.5, -0.518, -0.5);
        this.block(P, this.blockId(bn), light, overlay); P.pop();
      } else if (!cube.bodyItem && !m.invisible) part(m.baby ? 'sulfur_cube_small#inner' : 'sulfur_cube#inner', m.baby ? 'sulfur_cube/sulfur_cube_inner_small' : 'sulfur_cube/sulfur_cube_inner', 0xffffff, false, true, false, -1);
      overlay = keep;
      // the outer jelly, see-through (SulfurCubeModel: RenderTypes.entityTranslucent)
      part(layer, tex, 0xffffff, false, true);
    } else part(layer, tex, m.def.type === 'tropical_fish' ? DYE[m.data.base] ?? 0xffffff : m.def.type === 'wolf' ? wetTint : 0xffffff);
    // DolphinCarryingItemLayer: what a dolphin carries sits before its nose, higher as it looks up or down
    if (m.def.type === 'dolphin' && m.hand && this.ground) {
      const xr = m.xRotO + (m.xRot - m.xRotO) * partial, a = Math.abs(xr) / 60;
      P.push();
      if (xr < 0) P.translate(0, 1 - a * 0.5, -1 + a * 0.5); else P.translate(0, 1 + a * 0.8, -1 + a * 0.2);
      this.ground(P, m.hand, light, -1); P.pop();
    }
    // PandaHoldsItemLayer: what a sitting panda holds is in its paws before it, going to its mouth while it eats
    if (m.def.type === 'panda' && m.hand && this.ground && (m as any).sitting && !(m as any).scared) {
      let z = -0.6, y = 1.4;
      if ((m as any).eating) { z -= 0.2 * Math.sin(age * 0.6) + 0.2; y -= 0.09 * Math.sin(age * 0.6); }
      P.push(); P.translate(0.1, y, z); this.ground(P, m.hand, light, -1); P.pop();
    }
    // FoxHeldItemLayer: what a fox carries sits in its mouth
    if (m.def.type === 'fox' && m.hand && this.ground) {
      const head = M.get(layer).children.get('head'), sl = !!m.data.sleeping, fx = m as any;
      if (head) {
        P.push(); P.translate(head.x / 16, head.y / 16, head.z / 16);
        if (m.baby) P.scale(0.75, 0.75, 0.75);
        P.rotateRad(2, (fx.interestedAngleO + (fx.interestedAngle - fx.interestedAngleO) * partial) * 0.11 * Math.PI); P.rotate(1, headYaw); P.rotate(0, headPitch);
        if (m.baby) P.translate(sl ? 0.4 : 0.06, 0.26, sl ? 0.15 : -0.5); else P.translate(sl ? 0.46 : 0.06, sl ? 0.26 : 0.27, sl ? 0.22 : -0.5);
        P.rotate(0, 90); if (sl) P.rotate(2, 90);
        this.ground(P, m.hand, light, -1); P.pop();
      }
    }
    // MushroomCowMushroomLayer: two mushrooms on its back and one on its head
    if (m.def.type === 'mooshroom' && !m.baby && this.block && this.blockId) {
      const st = this.blockId(m.data.variant === 'brown' ? 'brown_mushroom' : 'red_mushroom'), head = M.get(layer).children.get('head');
      const one = (pre: () => void) => { P.push(); pre(); P.scale(-1, -1, 1); P.translate(-0.5, -0.5, -0.5); this.block!(P, st, light); P.pop(); };
      one(() => { P.translate(0.2, -0.35, 0.5); P.rotate(1, -48); });
      one(() => { P.translate(0.2, -0.35, 0.5); P.rotate(1, 42); P.translate(0.1, 0, -0.6); P.rotate(1, -48); });
      if (head) one(() => { head.transform(P); P.translate(0, -0.7, -0.2); P.rotate(1, -78); });
    }
    // WolfArmorLayer: a grown wolf's armour (WOLF_BODY, the overlay only when dyed), then its cracks as it wears down
    const body = m.def.type === 'wolf' && !m.baby ? m.data.body as { id: string; color?: number; damage?: number } | undefined : undefined;
    if (body && this.equipLayers) {
      for (const l of this.equipLayers(body, 'wolf_body')) { const col = l.dyeable ? body.color ?? l.dye ?? 0 : 0xffffff; if (col) gearPart('wolf_armor#main', equipmentTexture('wolf_body', l.texture), col); }
      const max = m.world.itemData.get(body.id, 'max_damage') ?? 0, cracks = max > 0 ? wolfArmorCracks(body.damage ?? 0, max) : 0;
      if (cracks) gearPart('wolf_armor#main', 'wolf/wolf_armor_crackiness_' + ['', 'low', 'medium', 'high'][cracks], 0xffffff, false, true);
    }
    // WolfCollarLayer: the collar of a tame wolf in its dye colour
    if (m.def.type === 'wolf' && m.data.tame) part(layer, m.baby ? 'wolf/wolf_collar_baby' : 'wolf/wolf_collar', DYE[m.data.collar ?? 'red'] ?? 0xffffff);
    // LlamaDecorLayer: the carpet it wears
    if ((m.def.type === 'llama' || m.def.type === 'trader_llama') && this.equipLayers) {
      const eq = m.data.equip as ({ id: string } | null)[] | undefined;
      if (eq?.[1]) for (const l of this.equipLayers(eq[1], 'llama_body')) gearPart(m.baby ? 'llama_baby#decor' : 'llama#decor', equipmentTexture('llama_body', l.texture), 0xffffff);
      // LlamaDecorLayer: a trader llama without a carpet wears the trader's blanket
      else if (m.def.type === 'trader_llama') for (const l of this.equipAsset?.('trader_llama' + (m.baby ? '_baby' : ''), 'llama_body') ?? []) gearPart(m.baby ? 'llama_baby#decor' : 'llama#decor', equipmentTexture('llama_body', l.texture), 0xffffff);
    }
    // CatCollarLayer: a tame cat's collar on its own, slightly larger model
    if (m.def.type === 'cat' && m.data.tame) part(m.baby ? 'cat_baby#collar' : 'cat#collar', m.baby ? 'cat/cat_collar_baby' : 'cat/cat_collar', DYE[m.data.collar ?? 'red'] ?? 0xffffff);
    // SimpleEquipmentLayer: a nautilus's armour (NAUTILUS_BODY) and saddle (NAUTILUS_SADDLE), on a grown one
    if ((m.def.type === 'nautilus' || m.def.type === 'zombie_nautilus') && !m.baby && this.equipLayers) {
      const eq = m.data.equip as ({ id: string; color?: number } | null)[] | undefined;
      if (eq?.[1]) for (const l of this.equipLayers(eq[1], 'nautilus_body')) gearPart('nautilus_armor#main', equipmentTexture('nautilus_body', l.texture), l.dyeable ? eq[1].color ?? l.dye ?? 0xffffff : 0xffffff);
      if (eq?.[0]) for (const l of this.equipLayers(eq[0], 'nautilus_saddle')) gearPart('nautilus#saddle', equipmentTexture('nautilus_saddle', l.texture), 0xffffff);
    }
    // SimpleEquipmentLayer: a happy ghast's harness (HAPPY_GHAST_BODY), with its goggles
    if (m.def.type === 'happy_ghast' && m.data.body && this.equipLayers) {
      for (const l of this.equipLayers(m.data.body, 'happy_ghast_body')) gearPart(m.baby ? 'happy_ghast_baby_harness#main' : 'happy_ghast_harness#main', equipmentTexture('happy_ghast_body', l.texture), 0xffffff);
      // RopesLayer: the harness's ropes while it tows a boat or a mount by four leads (HappyGhast.isLeashHolder)
      if ((m.data.ropes ?? 0) > 0) gearPart(m.baby ? 'happy_ghast_baby_ropes#main' : 'happy_ghast_ropes#main', 'ghast/happy_ghast_ropes', 0xffffff);
    }
    // SimpleEquipmentLayer: the saddle of a pig or a strider (PIG_SADDLE, STRIDER_SADDLE)
    if ((m.def.type === 'pig' || m.def.type === 'strider') && m.data.saddle && !m.baby && this.equipLayers) {
      const kind = m.def.type + '_saddle';
      for (const l of this.equipLayers(m.data.saddle, kind)) gearPart(m.def.type + '#saddle', equipmentTexture(kind, l.texture), 0xffffff);
    }
    // HorseMarkingLayer: white or black markings over the coat; SimpleEquipmentLayer: the horse armour (HORSE_BODY, a leather
    // one in its colour with the undyed overlay), then the saddle (HORSE_SADDLE, DONKEY_SADDLE, MULE_SADDLE) with reins when ridden
    if (fam === 'equine') {
      const eq = m.data.equip as ({ id: string } | null)[] | undefined;
      if (m.def.type === 'horse' && m.data.markings && m.data.markings !== 'none') part(layer, `horse/horse_markings_${m.data.markings}${m.baby ? '_baby' : ''}`, 0xffffff, false, true);
      if (eq?.[1] && !m.baby && this.equipLayers) for (const l of this.equipLayers(eq[1], 'horse_body')) { const col = l.dyeable ? (eq[1] as { color?: number }).color ?? l.dye ?? 0 : 0xffffff; if (col) gearPart('horse_armor#main', equipmentTexture('horse_body', l.texture), col); }
      const kind = m.def.type + '_saddle';
      if (eq?.[0] && !m.baby && this.equipLayers) for (const l of this.equipLayers(eq[0], kind)) gearPart(m.def.type + '#saddle', equipmentTexture(kind, l.texture), 0xffffff);
    }
    // CamelRenderer.createCamelSaddleLayer: the saddle (CAMEL_SADDLE, CAMEL_HUSK_SADDLE) on its own model with the reins
    if (fam === 'camel' && !m.baby && this.equipLayers) {
      const eq = m.data.equip as ({ id: string } | null)[] | undefined, kind = m.def.type + '_saddle';
      if (eq?.[0]) for (const l of this.equipLayers(eq[0], kind)) gearPart(m.def.type + '#saddle', equipmentTexture(kind, l.texture), 0xffffff);
    }
    // TropicalFishPatternLayer: the pattern in its own colour over the base
    if (m.def.type === 'tropical_fish') { const big = tropicalLarge(m), i = TROPICAL_PATTERNS.findIndex((q) => q[0] === m.data.pattern); part(big ? 'tropical_fish_large#pattern' : 'tropical_fish_small#pattern', `fish/tropical_${big ? 'b' : 'a'}_pattern_${(i < 0 ? 0 : TROPICAL_PATTERNS[i][2]) + 1}`, DYE[m.data.patternColor] ?? 0xffffff); }
    // ItemInHandLayer: what a humanoid mob carries, in the pose of its right arm (HumanoidModel.translateToHand; the thin
    // arm of a skeleton holds it a pixel further out)
    // (VindicatorRenderer shows its axe only when it attacks, EvokerRenderer what it holds only while casting)
    // (IllusionerRenderer its bow while it casts or fights)
    const showsHand = m.def.type === 'vindicator' ? m.aggressive : m.def.type === 'evoker' ? !!(m as unknown as { casting: boolean }).casting : m.def.type === 'illusioner' ? !!(m as unknown as { casting: boolean }).casting || m.aggressive : m.def.type === 'armor_stand' ? !!m.data.showArms : true;
    // AllayModel.translateToHand: through the root and the body, before the arms, turned with them, at seven tenths
    if (m.hand && m.def.type === 'allay' && this.held) {
      const root = M.get(layer), inner = root.children.get('root'), body = inner?.children.get('body'), arm = body?.children.get('right_arm');
      if (inner && body && arm) {
        P.push(); root.transform(P); inner.transform(P); body.transform(P);
        P.translate(0, 0.0625, 0.1875); P.rotate(0, (arm.xRot * 180) / Math.PI); P.scale(0.7, 0.7, 0.7); P.translate(0.0625, 0, 0);
        P.rotate(0, -90); P.rotate(1, 180); P.translate(1 / 16, 2 / 16, -10 / 16);
        this.held(P, m.hand, false, light, -1, (m.data.handStack as ItemStack | undefined) ?? null);
        P.pop();
      }
    } else if (m.hand && m.def.type === 'copper_golem' && this.held) {
      // CopperGolemModel.translateToHand: through the root, the body and the arm; idle it holds the item turned a quarter round
      // and a little out, at a chest at a little over half size
      const root = M.get(layer), body = root.children.get('body'), arm = body?.children.get('right_arm');
      if (body && arm) {
        P.push(); root.transform(P); body.transform(P); arm.transform(P);
        if ((m as unknown as { state: string }).state === 'idle') { P.rotate(1, -90); P.translate(0, 0, 0.125); } else { P.scale(0.55, 0.55, 0.55); P.translate(-0.125, 0.3125, -0.1875); }
        P.rotate(0, -90); P.rotate(1, 180); P.translate(1 / 16, 2 / 16, -10 / 16);
        this.held(P, m.hand, false, light, -1, (m.data.handStack as ItemStack | undefined) ?? null);
        P.pop();
      }
    } else if (m.hand && m.def.type === 'vex' && this.held) {
      // VexModel.translateToHand: through the inner root and the body, the item at a little over half size
      const root = M.get(layer), inner = root.children.get('root'), body = inner?.children.get('body'), arm = body?.children.get('right_arm');
      if (inner && body && arm) {
        P.push(); root.transform(P); inner.transform(P); body.transform(P); arm.transform(P); P.scale(0.55, 0.55, 0.55); P.translate(0.046875, -0.15625, 0.078125);
        P.rotate(0, -90); P.rotate(1, 180); P.translate(1 / 16, 2 / 16, -10 / 16);
        this.held(P, m.hand, false, light, -1);
        P.pop();
      }
    } else if (m.hand && m.def.humanoid && this.held && showsHand) {
      const leftMain = m.def.type === 'mannequin' && !!(m as unknown as { leftMain: boolean }).leftMain;
      const root = M.get(layer), arm = root.children.get(leftMain ? 'left_arm' : 'right_arm');
      if (arm) {
        const thin = (m.def.family ?? m.def.type) === 'skeleton';
        P.push(); root.transform(P);
        if (thin) arm.x += 1;
        arm.transform(P);
        if (thin) arm.x -= 1;
        P.rotate(0, -90); P.rotate(1, 180); P.translate((leftMain ? -1 : 1) / 16, 2 / 16, -10 / 16);
        // a crossbow being drawn shows its pull, a loaded one its bolt (an enchanted one its glint)
        const hst = (m.data.handStack as ItemStack | undefined) ?? (m.data.handEnch ? { id: m.hand, count: 1, ench: m.data.handEnch } : null);
        this.held(P, m.hand, leftMain, light, m.useTicks >= 0 ? this.usingVariant(m.hand, m.useTicks) : m.hand === 'crossbow' && m.data.charged ? -3 : -1, hst);
        P.pop();
      }
    }
    // ItemInHandLayer: the other hand (a piglin admiring its gold, the drowned's nautilus shell)
    if (typeof m.data.offhand === 'string' && m.def.humanoid && this.held) {
      const leftOff = !(m.def.type === 'mannequin' && (m as unknown as { leftMain: boolean }).leftMain);
      const root = M.get(layer), arm = root.children.get(leftOff ? 'left_arm' : 'right_arm');
      if (arm) { P.push(); root.transform(P); arm.transform(P); P.rotate(0, -90); P.rotate(1, 180); P.translate((leftOff ? -1 : 1) / 16, 2 / 16, -10 / 16); this.held(P, m.data.offhand, leftOff, light, -1); P.pop(); }
    }
    // CapeLayer: a mannequin's (or another player's) cape, unless it is invisible, the cape part is hidden or what it wears
    // on its chest has wings; armour there pushes it out a little. AvatarRenderer.extractCapeState: it lifts as the cloak
    // trails the body (and would swing with the walk, but neither a mannequin nor another player adds to its walked
    // distance: only the player itself does)
    const chest = (m.data.armor as ({ id: string } | null)[] | undefined)?.[1] ?? null;
    const avatar = m.def.type === 'mannequin' ? m as unknown as { cape(): string | null; elytra(): string | null; parts: number; xCloak: number; yCloak: number; zCloak: number; xCloakO: number; yCloakO: number; zCloakO: number } : null;
    const look = avatar ? this.avatarLook?.(m) ?? null : null;
    const cape = avatar && !m.invisible && (avatar.parts & 1) ? (look ? look.cape : avatar.cape()) : null;
    if (cape && M.has('player#cape') && !(chest && this.equipLayers?.(chest, 'wings').length)) {
      const root = M.get('player#cape'); this.anim(root, m, partial, headYaw, headPitch);
      const cp = root.children.get('body')?.children.get('cape');
      if (cp && avatar) {
        const dx = lerp(avatar.xCloakO, avatar.xCloak, partial) - lerp(m.ox, m.x, partial), dy = lerp(avatar.yCloakO, avatar.yCloak, partial) - lerp(m.oy, m.y, partial), dz = lerp(avatar.zCloakO, avatar.zCloak, partial) - lerp(m.oz, m.z, partial);
        const yb = rotLerp(partial, m.yBodyRotO, m.yBodyRot) * (Math.PI / 180), fx = Math.sin(yb), fz = -Math.cos(yb);
        const flap = Math.max(-6, Math.min(32, dy * 10));
        const lean = Math.max(0, Math.min(150, (dx * fx + dz * fz) * 100)), lean2 = Math.max(-20, Math.min(20, (dx * fz - dz * fx) * 100));
        // PlayerCapeModel.setupAnim: rotateY(-pi), rotateX(6 + lean / 2 + flap), rotateZ(lean2 / 2), rotateY(180 - lean2 / 2)
        const D = Math.PI / 180;
        cp.quat = quatMul(quatMul(quatMul(quatAxis(-Math.PI, 0, 1, 0), quatAxis((6 + lean / 2 + flap) * D, 1, 0, 0)), quatAxis((lean2 / 2) * D, 0, 0, 1)), quatAxis((180 - lean2 / 2) * D, 0, 1, 0));
        P.push();
        if (chest && this.equipLayers?.(chest, 'humanoid').length) P.translate(0, -0.053125, 0.06875);
        // (RenderTypes.entitySolid)
        s.batch = out.get(cape, CULL, OV_NONE); s.light = lightWord(light); s.r = s.g = s.b = s.a = 1; s.flat = false;
        root.render(P, s); P.pop();
      }
    }
    // ParrotOnShoulderLayer: the parrots on a player's shoulders (another player on a server), sitting with its walk and head
    const shoulder = m.data.shoulder as (string | null)[] | undefined;
    if (shoulder && M.has('parrot#main')) for (let i = 0; i < 2; i++) {
      const v = shoulder[i]; if (!v) continue;
      const pr = M.get('parrot#main'); pr.resetAll();
      const pos = m.alive ? m.walkPos - m.walkSpeed * (1 - partial) : 0, speed = m.alive ? Math.min(lerp(m.walkSpeedO, m.walkSpeed, partial), 1) : 0;
      anims.parrotPose(pr, 'shoulder', 0, pos, speed, m.tickCount + partial, headYaw, headPitch);
      P.push(); P.translate(i === 0 ? 0.4 : -0.4, (m as unknown as { poseName?: string }).poseName === 'crouching' ? -1.3 : -1.5, 0);
      s.batch = out.get(anims.parrotTexture(v), NO_CULL, OV_NONE); s.light = lightWord(light); s.r = s.g = s.b = s.a = 1; s.flat = false;
      pr.render(P, s); P.pop();
    }
    // HumanoidArmorLayer: what a mob wears, each piece on the armour model of its slot (the young on theirs, with the young
    // textures); EquipmentLayerRenderer draws it without the red of a hurt mob
    const armor = m.data.armor as ({ id: string } | null)[] | undefined;
    if (armor && this.equipLayers) {
      const base = layer.slice(0, layer.indexOf('#'));
      for (const [i, slot, kind] of [[1, 'chestplate', 'humanoid'], [2, 'leggings', 'humanoid_leggings'], [3, 'boots', 'humanoid'], [0, 'helmet', 'humanoid']] as const) {
        const st = armor[i], lay = base + '#' + slot, type = m.baby && m.def.type !== 'armor_stand' ? 'humanoid_baby' : kind; if (!st || !M.has(lay)) continue;
        const root = M.get(lay); this.anim(root, m, partial, headYaw, headPitch);
        for (const l of this.equipLayers(st, type)) {
          const c = l.dyeable ? (st as ItemStack).color ?? l.dye ?? 0xa06540 : 0xffffff;
          s.batch = out.get(equipmentTexture(type, l.texture), NO_CULL, OV_NONE); s.light = lightWord(light); s.a = 1; s.flat = false;
          s.r = ((c >> 16) & 255) / 255; s.g = ((c >> 8) & 255) / 255; s.b = (c & 255) / 255;
          root.render(P, s);
        }
        // the trim over the layers (EquipmentLayerRenderer)
        const tt = this.trimOf?.(st as ItemStack, type);
        if (tt) { s.batch = out.get(tt, NO_CULL, OV_NONE); s.light = lightWord(light); s.a = 1; s.flat = false; s.r = s.g = s.b = 1; root.render(P, s); }
        // and the shimmer of enchanted armour (RenderTypes.armorEntityGlint)
        if (this.foil?.(st as ItemStack)) {
          s.batch = out.get(GLINT_ARMOR, GLINT); s.light = lightWord(light); s.a = 1; s.flat = true; s.r = s.g = s.b = glintSettings.strength; s.uvm = glintMatrix(0.16, performance.now());
          root.render(P, s); s.uvm = null; s.flat = false;
        }
      }
    }
    // WingsLayer: the wings of what is worn on the chest (an elytra), a little behind the back, in the pose of a mob that does
    // not glide (ElytraAnimationState's resting targets; the young and small stands on the young model)
    const wing = armor?.[1] as ItemStack | null | undefined, wingLayers = wing && this.equipLayers ? this.equipLayers(wing, 'wings') : null;
    const wingModel = m.baby || m.data.small ? 'elytra_baby#main' : 'elytra#main';
    if (wing && wingLayers?.length && M.has(wingModel)) {
      const wr = M.get(wingModel); wr.resetAll();
      const lw = wr.children.get('left_wing'), rw = wr.children.get('right_wing');
      if (lw && rw) { lw.xRot = rw.xRot = 0.2617994; lw.zRot = -0.2617994; rw.zRot = 0.2617994; lw.yRot = rw.yRot = 0; }
      P.push(); P.translate(0, 0, 0.125);
      // (WingsLayer.getPlayerElytraTexture: a mannequin's or another player's elytra texture, else its cape when it shows)
      const look = avatar ? this.avatarLook?.(m) ?? null : null;
      const own = avatar ? (look ? look.elytra : avatar.elytra()) ?? (avatar.parts & 1 ? (look ? look.cape : avatar.cape()) : null) : null;
      for (const l of wingLayers) {
        const c = l.dyeable ? wing.color ?? l.dye ?? 0 : 0xffffff; if (l.dyeable && !c) continue;
        s.batch = out.get(l.player && own ? own : equipmentTexture('wings', l.texture), NO_CULL, OV_NONE); s.light = lightWord(light); s.a = 1; s.flat = false;
        s.r = ((c >> 16) & 255) / 255; s.g = ((c >> 8) & 255) / 255; s.b = (c & 255) / 255;
        wr.render(P, s);
      }
      if (this.foil?.(wing)) { s.batch = out.get(GLINT_ARMOR, GLINT); s.light = lightWord(light); s.a = 1; s.flat = true; s.r = s.g = s.b = glintSettings.strength; s.uvm = glintMatrix(0.16, performance.now()); wr.render(P, s); s.uvm = null; s.flat = false; }
      P.pop();
    }
    // WitchItemLayer: a potion she drinks is held at her nose, anything else lies on her crossed arms
    if ((m.def.type === 'witch' || m.def.type === 'villager' || m.def.type === 'wandering_trader') && m.hand && this.ground) {
      const root = M.get(layer), head = root.children.get('head'), nose = head?.children.get('nose'), arms = root.children.get('arms');
      P.push(); root.transform(P);
      if (m.hand === 'potion' && head && nose) { head.transform(P); nose.transform(P); P.translate(0.0625, 0.25, 0); P.rotate(2, 180); P.rotate(0, 140); P.rotate(2, 10); P.rotate(0, 180); }
      else if (arms) { arms.transform(P); P.rotateRad(0, 0.75); P.scale(1.07, 1.07, 1.07); P.translate(0, 0.13, -0.34); P.rotateRad(0, Math.PI); }
      this.ground(P, m.hand, light, m.hand === 'potion' ? potionColor(potionEffects((m.data.potion as string) ?? 'water')) : -1);
      P.pop();
    }
    // CustomHeadLayer: what is worn on the head that is no armour (an illager captain's ominous banner), in its HEAD transform
    const worn = m.data.head as ItemStack | undefined;
    if (worn && this.headItem) {
      const root = M.get(layer), head = root.children.get('head');
      if (head) { P.push(); root.transform(P); head.transform(P); P.translate(0, -0.25, 0); P.rotate(1, 180); P.scale(0.625, -0.625, -0.625); this.headItem(P, worn, light); P.pop(); }
    }
    // SnowGolemHeadLayer: the carved pumpkin on its head, until it is sheared off
    if (m.def.type === 'snow_golem' && m.data.pumpkin !== false && this.block && this.blockId) {
      const head = M.get('snow_golem#main').children.get('head');
      if (head) {
        P.push(); M.get('snow_golem#main').transform(P); head.transform(P);
        P.translate(0, -0.34375, 0); P.rotate(1, 180); P.scale(0.625, -0.625, -0.625); P.translate(-0.5, -0.5, -0.5);
        this.block(P, this.blockId('carved_pumpkin'), light); P.pop();
      }
    }
    // IronGolemCrackinessLayer, and IronGolemFlowerLayer: the poppy held out in the right hand
    if (m.def.type === 'iron_golem') {
      const c = (m as unknown as { crackiness(): number }).crackiness();
      if (c > 0) part('iron_golem#main', 'iron_golem/iron_golem_crackiness_' + ['', 'low', 'medium', 'high'][c], 0xffffff);
      const arm = M.get('iron_golem#main').children.get('right_arm');
      if ((m as unknown as { flowerTick: number }).flowerTick > 0 && arm && this.block && this.blockId) {
        P.push(); M.get('iron_golem#main').transform(P); arm.transform(P);
        P.translate(-1.1875, 1.0625, -0.9375); P.translate(0.5, 0.5, 0.5); P.scale(0.5, 0.5, 0.5); P.rotate(0, -90); P.translate(-0.5, -0.5, -0.5);
        this.block(P, this.blockId('poppy'), light); P.pop();
      }
    }
    if (m.def.type === 'copper_golem') {
      const golem = m as unknown as { weather: number; antenna: ItemStack | null };
      // LivingEntityEmissiveLayer: the eyes of its stage, at full brightness
      part('copper_golem#main', 'copper_golem/copper_golem_eyes' + GOLEM_STAGE[golem.weather ?? 0], 0xffffff, true);
      // BlockDecorationLayer: the block item on its antenna (the poppy an iron golem gave it), standing on top
      // (CopperGolemModel.applyBlockOnAntennaTransform and UNIT_CUBE_BOTTOM_CENTER_TO_ANTENNA_CENTER)
      const ant = golem.antenna, root = M.get(layer), body = root.children.get('body'), head = body?.children.get('head');
      const antBlock = ant ? this.blockOf?.(ant.id) : null;
      if (antBlock && head && body && this.block && this.blockId) {
        P.push(); root.transform(P); body.transform(P); head.transform(P); P.translate(0, -1.75, 0);
        P.translate(-0.5, 0, -0.5); P.translate(0.5, 0.5, 0.5); P.rotate(2, 180); P.translate(-0.5, -0.5, -0.5);
        this.block(P, this.blockId(antBlock), light); P.pop();
      }
    }
    if (m.def.type === 'spider') part('spider#main', 'spider/spider_eyes', 0xffffff, true);
    if (m.def.type === 'cave_spider') part('cave_spider#main', 'spider/spider_eyes', 0xffffff, true);
    // SlimeOuterLayer: the see-through jelly around the core
    if (m.def.type === 'slime') part('slime#outer', 'slime/slime', 0xffffff, false, true);
    if (m.def.type === 'phantom') part('phantom#main', 'phantom/phantom_eyes', 0xffffff, true);
    // BreezeWindLayer: the gust it rides on, see-through and unshaded, its texture drifting sideways (RenderTypes.breezeWind);
    // BreezeEyesLayer: the eyes at full brightness, still shaded by their faces (RenderTypes.breezeEyes)
    if (m.def.type === 'breeze') {
      if (M.has('breeze#wind')) {
        const root = M.get('breeze#wind'); this.anim(root, m, partial, headYaw, headPitch);
        s.batch = out.get('~breeze/breeze_wind', DECAL, OV_NONE); s.light = lightWord(light); s.r = s.g = s.b = s.a = 1; s.flat = true;
        s.du = (Math.fround(age * Math.fround(0.02))) % 1; s.dv = 0; root.render(P, s); s.du = 0; s.flat = false;
      }
      if (M.has('breeze#eyes')) {
        const root = M.get('breeze#eyes'); this.anim(root, m, partial, headYaw, headPitch);
        s.batch = out.get('breeze/breeze_eyes', DECAL, OV_NONE); s.light = lightWord(255); s.r = s.g = s.b = s.a = 1; s.flat = false;
        root.render(P, s);
      }
    }
    // WardenRenderer's LivingEntityEmissiveLayers, see-through and at full brightness (RenderTypes.entityTranslucentEmissive): the
    // glowing patches, two sets of spots that pulse in turn, the tendrils as they quiver and the heart as it beats
    if (m.def.type === 'warden') {
      const wd = m as unknown as { tendrilAt(p: number): number; heartAt(p: number): number }, age = m.tickCount + partial;
      const glow = (lay: string, texture: string, alpha: number) => {
        if (!(alpha > 1.0e-5) || !M.has(lay)) return;
        const root = M.get(lay); this.anim(root, m, partial, headYaw, headPitch);
        s.batch = out.get(texture, DECAL, overlay); s.light = lightWord(255); s.r = s.g = s.b = 1; s.a = Math.min(alpha, 1); s.flat = false;
        root.render(P, s); s.a = 1;
      };
      glow('warden#bioluminescent', 'warden/warden_bioluminescent_layer', 1);
      glow('warden#pulsating_spots', 'warden/warden_pulsating_spots_1', Math.max(0, Math.cos(age * 0.045) * 0.25));
      glow('warden#pulsating_spots', 'warden/warden_pulsating_spots_2', Math.max(0, Math.cos(age * 0.045 + Math.PI) * 0.25));
      glow('warden#tendrils', 'warden/warden', wd.tendrilAt(partial));
      glow('warden#heart', 'warden/warden_heart', wd.heartAt(partial));
    }
    // CreakingRenderer's LivingEntityEmissiveLayer: the eyes glow while it is awake (and flicker as it crumbles)
    if (m.def.type === 'creaking' && (tearing ? (m as any).eyesGlowing : (m as any).active)) part('creaking#eyes', 'creaking/creaking_eyes', 0xffffff, true);
    if (m.def.type === 'enderman') {
      part('enderman#main', 'enderman/enderman_eyes', 0xffffff, true);
      // CarriedBlockLayer: the block held out in front, turned
      const carried = m.data.carried ? (m as any).carried as number : 0;
      if (carried && this.block) { P.push(); P.translate(0, 0.6875, -0.75); P.rotate(0, 20); P.rotate(1, 45); P.translate(0.25, 0.1875, 0.25); P.scale(-0.5, -0.5, 0.5); P.rotate(1, 90); this.block(P, carried, light); P.pop(); }
    }
    // the clothes of strays and bogged, the drowned's seaweed (SkeletonClothingLayer, DrownedOuterLayer)
    if (m.def.type === 'stray' || m.def.type === 'bogged') part(m.def.type + '#outer', `skeleton/${m.def.type}_overlay`, 0xffffff);
    if (m.def.type === 'drowned') part(m.baby ? 'drowned_baby#outer' : 'drowned#outer', m.baby ? 'zombie/drowned_outer_layer_baby' : 'zombie/drowned_outer_layer', 0xffffff);
    // FrostbiteOuterLayer (26.4): the frost over a grown one
    if (m.def.type === 'frostbite' && !m.baby) part('frostbite#outer', 'zombie/frostbite_outer_layer', 0xffffff);
    if (m.def.type === 'zombie_villager' || m.def.type === 'villager') this.villagerLayers(m, m.def.type, part);
    // WitherArmorLayer (an EnergySwirlLayer): at half health or less its armour shimmers over it
    if (m.def.type === 'wither' && m.health <= m.maxHealth / 2 && M.has('wither#armor')) {
      const root = M.get('wither#armor'), t = m.tickCount + partial; this.anim(root, m, partial, headYaw, headPitch);
      s.batch = out.get('wither/wither_armor', SWIRL); s.light = lightWord(light); s.r = s.g = s.b = 128 / 255; s.a = 1; s.flat = false;
      s.du = (Math.cos(t * 0.02) * 3) % 1; s.dv = (t * 0.01) % 1; root.render(P, s); s.du = 0; s.dv = 0;
    }
    // CreeperPowerLayer: a creeper charged by lightning wears a swirl of light that drifts over it
    if (m.def.type === 'creeper' && m.data.powered && M.has('creeper#armor')) {
      const root = M.get('creeper#armor'), t = m.tickCount + partial; this.anim(root, m, partial, headYaw, headPitch);
      s.batch = out.get('creeper/creeper_armor', SWIRL); s.light = lightWord(light); s.r = s.g = s.b = 128 / 255; s.a = 1; s.flat = false;
      s.du = (t * 0.01) % 1; s.dv = (t * 0.01) % 1; root.render(P, s); s.du = 0; s.dv = 0;
    }
    if (m.def.type === 'sheep') {
      // ColorLerper.Type.SHEEP: the dye colour at three quarters, white stays a light grey; a sheep named jeb_ runs through all
      // sixteen, a second and a quarter each
      const woolOf = (n: string) => { const c = DYE[n] ?? 0xffffff; return n === 'white' ? 0xe6e6e6 : (Math.floor(((c >> 16) & 255) * 0.75) << 16) | (Math.floor(((c >> 8) & 255) * 0.75) << 8) | Math.floor((c & 255) * 0.75); };
      const name = m.data.color ?? 'white', jeb = m.data.customName === 'jeb_';
      let wool = woolOf(name);
      if (jeb) {
        const t = m.tickCount + partial, tc = Math.floor(t), v = Math.floor(tc / 25), dyes = Object.keys(DYE), sub = ((tc % 25) + (t - tc)) / 25;
        const a = woolOf(dyes[v % 16]), b = woolOf(dyes[(v + 1) % 16]), li = (sh: number) => { const x = (a >> sh) & 255; return x + Math.floor(sub * (((b >> sh) & 255) - x)); };
        wool = (li(16) << 16) | (li(8) << 8) | li(0);
      }
      if (!m.baby && (jeb || name !== 'white')) part('sheep#wool_undercoat', 'sheep/sheep_wool_undercoat', wool);
      if (!m.data.sheared) part(m.baby ? 'sheep_baby#wool' : 'sheep#wool', m.baby ? 'sheep/sheep_wool_baby' : 'sheep/sheep_wool', wool);
    }
    // GuardianRenderer.submit: the beam from its eye to the middle of its target
    const gb = (m.def.family === 'guardian' && !gui) ? (m as unknown as { beamTarget: (Mob & { isPlayer?: boolean }) | null; attackTime: number; attackScale(p: number): number }) : null;
    if (gb?.beamTarget) {
      const t = gb.beamTarget as unknown as { x: number; y: number; z: number; ox?: number; oy?: number; oz?: number; height: number };
      const tx = (t.ox !== undefined ? lerp(t.ox, t.x, partial) : t.x) - x, ty = (t.oy !== undefined ? lerp(t.oy, t.y, partial) : t.y) + t.height * 0.5 - (y + m.eyeHeight), tz = (t.oz !== undefined ? lerp(t.oz, t.z, partial) : t.z) - z;
      const at = gb.attackTime + partial;
      P.reset(); P.translate(x - cx, y - cy + m.eyeHeight, z - cz);
      this.guardianBeam(out, tx, ty, tz, at, gb.attackScale(partial), (at * 0.5) % 1);
    }
  }
  /** GuardianRenderer.renderBeam: two crossed strips along the beam, its colour going from purple to yellow as it charges, and a cap */
  private guardianBeam(out: EntityBatches, bx: number, by: number, bz: number, time: number, scale: number, texVOff: number) {
    const P = this.pose, f = Math.fround, len = f(Math.sqrt(bx * bx + by * by + bz * bz) + 1), n = Math.sqrt(bx * bx + by * by + bz * bz) || 1;
    const ny = by / n, xRot = f(Math.acos(ny)), yRot = f(Math.PI / 2 - f(Math.atan2(bz / n, bx / n)));
    P.rotateRad(1, yRot); P.rotateRad(0, xRot);
    const rot = time * 0.05 * -1.5, cs = scale * scale, red = 64 + Math.trunc(cs * 191), green = 32 + Math.trunc(cs * 191), blue = 128 - Math.trunc(cs * 64);
    const c = (a: number, r: number) => [Math.cos(rot + a) * r, Math.sin(rot + a) * r];
    const [wnx, wnz] = c((Math.PI * 3) / 4, 0.282), [enx, enz] = c(Math.PI / 4, 0.282), [wsx, wsz] = c((Math.PI * 5) / 4, 0.282), [esx, esz] = c((Math.PI * 7) / 4, 0.282);
    const [wx, wz] = c(Math.PI, 0.2), [ex, ez] = c(0, 0.2), [nx, nz] = c(Math.PI / 2, 0.2), [sx, sz] = c((Math.PI * 3) / 2, 0.2);
    const minV = -1 + texVOff, maxV = minV + len * 2.5, vBase = Math.floor(time) % 2 === 0 ? 0.5 : 0;
    // full brightness, lit as a surface facing up through the pose
    const nn = P.normal(0, 1, 0), l = diffuse(nn[0], nn[1], nn[2]), col = (0xff000000 | (Math.round(blue * l) << 16) | (Math.round(green * l) << 8) | Math.round(red * l)) >>> 0;
    const b = out.get('~guardian/guardian_beam', CULL, OV_NONE), lw = lightWord(255), m = P.m;
    const v = (x: number, y: number, z: number, u: number, vv: number) => b.vert(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14], u, vv, col, lw);
    const quads = [
      [[wx, len, wz, 0.4999, maxV], [wx, 0, wz, 0.4999, minV], [ex, 0, ez, 0, minV], [ex, len, ez, 0, maxV]],
      [[nx, len, nz, 0.4999, maxV], [nx, 0, nz, 0.4999, minV], [sx, 0, sz, 0, minV], [sx, len, sz, 0, maxV]],
      [[wnx, len, wnz, 0.5, vBase + 0.5], [enx, len, enz, 1, vBase + 0.5], [esx, len, esz, 1, vBase], [wsx, len, wsz, 0.5, vBase]],
    ];
    for (const q of quads) for (const i of [0, 1, 2, 0, 2, 3]) v(q[i][0], q[i][1], q[i][2], q[i][3], q[i][4]);
  }
  /** ElderGuardianParticleGroup: the elder guardian's ghost swinging past before the eyes, see-through, fading in and out */
  drawElderGhost(out: EntityBatches, ageScale: number, yaw: number, pitch: number) {
    const M = this.models, lay = 'elder_guardian#main'; if (!M.has(lay)) return;
    const P = this.pose, s = this.sink, root = M.get(lay);
    root.resetAll();
    P.reset(); P.rotate(1, 180 - yaw); P.rotate(0, -pitch); P.rotate(0, 60 - 150 * ageScale);
    P.scale(0.42553192, -0.42553192, -0.42553192); P.translate(0, -0.56, 3.5);
    s.batch = out.get('guardian/guardian_elder', DECAL, OV_NONE); s.light = lightWord(255); s.r = s.g = s.b = 1; s.a = 0.05 + 0.5 * Math.sin(ageScale * Math.PI); s.flat = false;
    root.render(P, s); s.a = 1;
  }
  /**
   * AbstractMinecartRenderer.submit (the old movement's oldRender): a cart on rails lies along the track under it, tilted on
   * slopes; it rocks for a moment when it is hit. `contents` draws the block it carries into the prepared pose.
   */
  drawCart(c: Cart, carts: Carts, out: EntityBatches, cx: number, cy: number, cz: number, partial: number, light: number, displayOffset: number, contents: ((P: Pose) => void) | null) {
    const M = this.models; if (!M.has('minecart#main')) return;
    const P = this.pose, s = this.sink, x = lerp(c.xo, c.x, partial), y = lerp(c.yo, c.y, partial), z = lerp(c.zo, c.z, partial);
    P.reset(); P.translate(x - cx, y - cy, z - cz);
    // a hair of offset per cart, so that two in the same place do not flicker
    const seed = (c.id * 493286711) | 0, o = (sh: number) => ((((seed >> sh) & 7) + 0.5) / 8 - 0.5) * 0.004;
    P.translate(o(16), o(20), o(24));
    if (carts.experimental) {
      // newRender: the cart turned and tilted as it goes (the experimental movement keeps both)
      P.rotate(1, rotLerp(partial, c.yRotO, c.yRot)); P.rotate(2, -rotLerp(partial, c.xRotO, c.xRot)); P.translate(0, 0.375, 0);
    } else {
      let rot = rotLerp(partial, c.yRotO, c.yRot), xRot = 0;
      const pos = carts.getPos(x, y, z);
      if (pos) {
        const p0 = carts.getPosOffs(x, y, z, 0.3) ?? pos, p1 = carts.getPosOffs(x, y, z, -0.3) ?? pos;
        P.translate(pos[0] - x, (p0[1] + p1[1]) / 2 - y, pos[2] - z);
        let dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2]; const len = Math.hypot(dx, dy, dz);
        if (len !== 0) { dx /= len; dy /= len; dz /= len; rot = (Math.atan2(dz, dx) * 180) / Math.PI; xRot = Math.atan(dy) * 73; }
      }
      P.translate(0, 0.375, 0); P.rotate(1, 180 - rot); P.rotate(2, -xRot);
    }
    const hurt = c.hurtTime - partial;
    if (hurt > 0) P.rotate(0, ((Math.sin(hurt) * hurt * Math.max(c.damage - partial, 0)) / 10) * c.hurtDir);
    if (contents) { P.push(); P.scale(0.75, 0.75, 0.75); P.translate(-0.5, (displayOffset - 8) / 16, 0.5); P.rotate(1, 90); contents(P); P.pop(); }
    P.scale(-1, -1, 1);
    const root = M.get('minecart#main'); root.resetAll();
    s.batch = out.get('minecart/minecart', CULL, OV_NONE); s.light = lightWord(light); s.r = s.g = s.b = s.a = 1; s.flat = false;
    root.render(P, s);
  }
  /**
   * AbstractBoatRenderer.submit with BoatModel or RaftModel: turned the way it faces, rocking after a hit and over a bubble
   * column, the paddles in their stroke (AbstractBoatModel.animatePaddle); BoatRenderer adds the water patch that keeps
   * the water out of a boat that floats (RenderTypes.waterMask).
   */
  drawBoat(b: Boat, boats: Boats, out: EntityBatches, cx: number, cy: number, cz: number, partial: number, light: number) {
    const M = this.models, tex = (b.chest ? 'chest_boat/' : 'boat/') + b.wood, layer = tex + '#main'; if (!M.has(layer)) return;
    const P = this.pose, s = this.sink, x = lerp(b.xo, b.x, partial), y = lerp(b.yo, b.y, partial), z = lerp(b.zo, b.z, partial);
    P.reset(); P.translate(x - cx, y - cy, z - cz);
    P.translate(0, 0.375, 0); P.rotate(1, 180 - rotLerp(partial, b.yRotO, b.yRot));
    const hurt = b.hurtTime - partial;
    if (hurt > 0) P.rotate(0, ((Math.sin(hurt) * hurt * Math.max(b.damage - partial, 0)) / 10) * b.hurtDir);
    const under = boats.isUnderWater(b), bubble = lerp(b.bubbleAngleO, b.bubbleAngle, partial);
    if (!under && Math.abs(bubble) >= 1.0e-5) {
      // Quaternionf.setAngleAxis about (1, 0, 1), which is not of unit length, as Matrix4f.rotate takes it
      const h = (bubble * Math.PI) / 360, sn = Math.sin(h), c = Math.cos(h), qx = sn, qz = sn, qw = c;
      const w2 = qw * qw, x2 = qx * qx, z2 = qz * qz, dzw = 2 * qz * qw, dxz = 2 * qx * qz, dxw = 2 * qx * qw;
      P.mul([w2 + x2 - z2, dzw, dxz, 0, -dzw, -z2 + w2 - x2, dxw, 0, dxz, -dxw, z2 - x2 + w2, 0, 0, 0, 0, 1]);
    }
    P.scale(-1, -1, 1); P.rotate(1, 90);
    const root = M.get(layer); root.resetAll();
    // AbstractBoatModel.animatePaddle (Mth.clampedLerp of the factor first)
    const paddle = (time: number, side: number, part: ModelPart | undefined) => {
      if (!part) return;
      const cl = (t: number, a: number, bb: number) => (t < 0 ? a : t > 1 ? bb : a + t * (bb - a));
      part.xRot = cl((Math.sin(-time) + 1) / 2, -Math.PI / 3, -Math.PI / 12);
      part.yRot = cl((Math.sin(-time + 1) + 1) / 2, -Math.PI / 4, Math.PI / 4);
      if (side === 1) part.yRot = Math.PI - part.yRot;
    };
    paddle(boats.rowingTime(b, 0, partial), 0, root.children.get('left_paddle'));
    paddle(boats.rowingTime(b, 1, partial), 1, root.children.get('right_paddle'));
    s.batch = out.get(tex, NO_CULL, OV_NONE); s.light = lightWord(light); s.r = s.g = s.b = s.a = 1; s.flat = false;
    root.render(P, s);
    if (!b.raft && !under && M.has('boat#water_patch')) {
      const patch = M.get('boat#water_patch'); patch.resetAll();
      s.batch = out.get('#white', WATER_MASK, OV_NONE); patch.render(P, s);
    }
  }
  /** ArrowRenderer: the arrow model turned along its flight, quivering for a moment after it struck */
  /** ShulkerBulletRenderer: the spark spinning on three axes, and a larger see-through copy around it, at full brightness */
  drawBullet(u: Bullet, out: EntityBatches, cx: number, cy: number, cz: number, partial: number, light: number) {
    const M = this.models; if (!M.has('shulker_bullet#main')) return;
    const P = this.pose, s = this.sink, root = M.get('shulker_bullet#main'), main = root.children.get('main'), age = u.tickCount + partial;
    root.resetAll();
    if (main) { main.yRot = lerp(u.yRotO, u.yRot, partial) * RAD; main.xRot = lerp(u.xRotO, u.xRot, partial) * RAD; }
    P.reset(); P.translate(lerp(u.ox, u.x, partial) - cx, lerp(u.oy, u.y, partial) - cy, lerp(u.oz, u.z, partial) - cz);
    P.translate(0, 0.15, 0); P.rotate(1, Math.sin(age * 0.1) * 180); P.rotate(0, Math.cos(age * 0.1) * 180); P.rotate(2, Math.sin(age * 0.15) * 360);
    P.scale(-0.5, -0.5, 0.5);
    s.light = lightWord((light < 0 ? 0xf0 : light & 0xf0) | 15); s.flat = false; s.r = 1; s.g = 1; s.b = 1;
    s.batch = out.get('shulker/spark', NO_CULL, OV_NONE); s.a = 1; root.render(P, s);
    P.scale(1.5, 1.5, 1.5);
    s.batch = out.get('shulker/spark', DECAL, OV_NONE); s.a = 0x26 / 255; root.render(P, s); s.a = 1;
  }
  /** WitherSkullRenderer: the skull of the wither's head (the blue one for a dangerous skull), turned with its flight, at full light */
  drawWitherSkull(out: EntityBatches, x: number, y: number, z: number, dangerous: boolean, yRot: number, xRot: number) {
    const M = this.models; if (!M.has('wither_skull#main')) return;
    const P = this.pose, s = this.sink, root = M.get('wither_skull#main'), head = root.children.get('head');
    root.resetAll(); if (head) { head.yRot = yRot * (Math.PI / 180); head.xRot = xRot * (Math.PI / 180); }
    P.reset(); P.translate(x, y, z); P.scale(-1, -1, 1);
    s.batch = out.get(dangerous ? 'wither/wither_invulnerable' : 'wither/wither', NO_CULL, OV_NONE); s.light = lightWord(0xff); s.r = s.g = s.b = s.a = 1; s.flat = false;
    root.render(P, s);
  }
  /**
   * WindChargeRenderer: WindChargeModel, its core and its whirl turning opposite ways, translucent, the texture drifting
   * sideways over it (RenderTypes.breezeWind)
   */
  /** EvokerFangsRenderer and EvokerFangsModel.setupAnim: the jaws rise out of the ground, snap shut and sink away */
  drawFangs(fa: { x: number; y: number; z: number; yRot: number; progress(p: number): number }, out: EntityBatches, cx: number, cy: number, cz: number, partial: number, light: number) {
    const M = this.models, bite = fa.progress(partial); if (bite === 0 || !M.has('evoker_fangs#main')) return;
    const P = this.pose, s = this.sink, root = M.get('evoker_fangs#main'), base = root.children.get('base'), up = base?.children.get('upper_jaw'), lo = base?.children.get('lower_jaw');
    if (!base || !up || !lo) return;
    root.resetAll();
    let amt = Math.min(bite * 2, 1); amt = 1 - amt * amt * amt;
    up.zRot = Math.PI - amt * 0.35 * Math.PI; lo.zRot = Math.PI + amt * 0.35 * Math.PI;
    base.y -= (bite + Math.sin(bite * 2.7)) * 7.2;
    const pre = bite > 0.9 ? (1 - bite) / 0.1 : 1;
    root.y = 24 - 20 * pre; root.xScale = root.yScale = root.zScale = pre;
    P.reset(); P.translate(fa.x - cx, fa.y - cy, fa.z - cz); P.rotate(1, 90 - fa.yRot); P.scale(-1, -1, 1); P.translate(0, -1.501, 0);
    s.batch = out.get('illager/evoker_fangs', CULL, OV_NONE); s.light = lightWord(light); s.r = s.g = s.b = s.a = 1; s.flat = false;
    root.render(P, s);
  }
  drawWindCharge(out: EntityBatches, x: number, y: number, z: number, age: number, light: number) {
    const M = this.models; if (!M.has('wind_charge#main')) return;
    const P = this.pose, s = this.sink, root = M.get('wind_charge#main'), bone = root.child('bone');
    root.resetAll(); bone.child('wind_charge').yRot = -age * 16 * (Math.PI / 180); bone.child('wind').yRot = age * 16 * (Math.PI / 180);
    P.reset(); P.translate(x, y, z);
    s.batch = out.get('~projectiles/wind_charge', DECAL, OV_NONE); s.light = lightWord(light); s.r = s.g = s.b = s.a = 1; s.flat = false;
    s.du = (age * 0.03) % 1; s.dv = 0; root.render(P, s); s.du = 0;
  }
  drawArrow(a: Arrow, out: EntityBatches, cx: number, cy: number, cz: number, partial: number, light: number) {
    const M = this.models;
    if (a.trident) {
      // ThrownTridentRenderer: TridentModel along the flight, the prongs at the trident's own position
      if (!M.has('trident#main')) return;
      const P = this.pose, s = this.sink, root = M.get('trident#main');
      P.reset(); P.translate(lerp(a.ox, a.x, partial) - cx, lerp(a.oy, a.y, partial) - cy, lerp(a.oz, a.z, partial) - cz);
      P.rotate(1, lerp(a.yRotO, a.yRot, partial) - 90); P.rotate(2, lerp(a.xRotO, a.xRot, partial) + 90);
      root.resetAll();
      s.batch = out.get('trident/trident', CULL, OV_NONE); s.light = lightWord(light); s.r = s.g = s.b = s.a = 1; s.flat = false;
      root.render(P, s);
      return;
    }
    if (!M.has('arrow#main')) return;
    const P = this.pose, s = this.sink, root = M.get('arrow#main');
    P.reset(); P.translate(lerp(a.ox, a.x, partial) - cx, lerp(a.oy, a.y, partial) - cy, lerp(a.oz, a.z, partial) - cz);
    P.rotate(1, lerp(a.yRotO, a.yRot, partial) - 90); P.rotate(2, lerp(a.xRotO, a.xRot, partial));
    root.resetAll();
    const shake = a.shake - partial;
    if (shake > 0) root.zRot += -Math.sin(shake * 3) * shake * RAD;
    s.batch = out.get(a.item === 'spectral_arrow' ? 'projectiles/arrow_spectral' : 'projectiles/arrow', CULL, OV_NONE); s.light = lightWord(light); s.r = s.g = s.b = s.a = 1; s.flat = false;
    root.render(P, s);
  }
}
