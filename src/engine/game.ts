// Game bootstrap and main loop: assets, world lifecycle, player, input, interaction, rendering.
import { SocialInteractionsScreen } from '../ui/social';
import { renderText, formatScore } from '../game/cmd/text';
import { mobUuidIfAny } from '../game/cmd/ents';
import { worldIcons } from './worldicons';
import { applyPackData, resetPackData, applyWorldRegistries, packBlockTags } from '../game/packdata';
import { DataPacks, setDataFormat, loadFeaturePacks, isExperimental } from '../game/datapacks';
import { FunctionLibrary, Schedule, runAsServer } from '../game/cmd/functions';
import { commandTree, loadedTree } from '../game/cmd/engine';
import type { ClickAction } from '../ui/click';
import { ConfirmLinkScreen } from '../ui/controls';
import { YesNoScreen } from '../ui/screens';
import { DialogScreen, WaitingForResponseScreen } from '../ui/dialogscreen';
import { parseDialog, type Dialog, type DialogSource } from '../game/dialogs';
import { perform, playerSource, checkCommand } from '../game/cmd/engine';
import { stackOf } from '../game/cmd/itemnbt';
import { fromPlain } from '../game/cmd/tag';
import { ContainerScreen } from '../ui/containers';
import type { WaypointCamera } from '../game/waypoints';
import type { Ent } from '../game/cmd/ents';
import { PostEffects, type PostBundle } from './postchain';
import { FORMAT_COLORS } from '../ui/gfx';
import { TEAM_CODES } from '../game/cmd/text';
import { CommandBlocks, GAME_MASTER_BLOCKS } from '../game/commandblocks';
import { adventureAllows } from '../game/adventure';
import { debugWorldEntities } from '../game/debugworld';
/** the PlaceOnWaterBlockItem items: put on water by Item.use, not on the block clicked */
const PLACE_ON_WATER = new Set(['lily_pad', 'frogspawn']);
import { CommandBlockEditScreen } from '../ui/commandblock';
import { StructureBlockEditScreen } from '../ui/structureblock';
import { TemplateManager } from '../game/templates';
import { StructureBlocks } from '../game/structureblocks';
import { Jigsaws } from '../game/jigsaws';
import { JigsawBlockEditScreen } from '../ui/jigsaw';
import { GameTests } from '../game/gametests';
import { Conduits } from '../game/conduits';
import { Bonemeal } from '../game/bonemeal';
import { TestBlockEditScreen, TestInstanceBlockEditScreen } from '../ui/testblocks';
import { Scoreboard } from '../game/scoreboard';
import { Entities as CmdEntities } from '../game/cmd/ents';
import { DebugOverlay, DebugOptionsScreen } from '../ui/debugscreen';
import { CommandStorage } from '../game/cmd/storage';
import { inStyle } from '../game/cmd/source';
import { entityData, loadEntityData, uuidOfTag } from '../game/cmd/entitydata';
import { compareNbt, toJson, fromJson, NbtPath, isNumeric, doubleValue, put, long, compound, snbt, merge, readCompound, parseTag, plain, type Compound } from '../game/cmd/tag';
import { loadBlockEntityData, blockEntityData } from '../game/cmd/bedata';
import { templateEntity } from '../game/cmd/commands/place';
import { Displays, type Display } from '../game/displays';
import { Cushions, type Cushion } from '../game/cushions';
import { WorldBorder, borderCtx, STATUS_COLOR } from '../game/worldborder';
import { CustomBars } from '../game/bossbars';
import { Stopwatches } from '../game/stopwatches';
import { TickRate } from '../game/tickrate';
import { loadAttributes } from '../game/attributes';
import { SpectatorGui } from '../ui/spectator';
import { potionColor, potionEffects, POTIONS } from '../game/effects';
import { Blocks } from '../shared/blocks';
import { StateInfo, F, DIRS, OPP } from '../shared/stateinfo';
import { AssetsJson, StateModels } from '../shared/models';
import { Renderer, Frame } from './renderer';
import { padAtlas, terrainSprites, type AtlasImage } from './atlas';
import { World, MIN_Y, HEIGHT, type WorldGenSettings } from './world';
import { Player, Input } from './player';
import { Options } from './options';
import { Controls } from './input';
import { DebugKeys } from './debugkeys';
import { keyDisplay } from './keys';
import { Chat } from '../game/chat';
import { Env } from './env';
import { Store } from './storage';
import { Placement, PlaceCtx } from './placement';
import { Sim, Store as SimStore } from '../sim/sim';
import { Rules } from '../gen/feat/rules';
import { ShapeUpdater } from '../gen/feat/shape';
import { LegacyRandom } from '../gen/random';
import { Effects, lightWord } from './dynamic';
import { RandomTicks } from '../sim/randomtick';
import { BiomeZoom } from '../gen/climate';
import { CartGame } from '../game/cartgame';
import { BoatGame } from '../game/boatgame';
import { Fishing } from '../game/fishing';
import { Maps } from '../game/maps';
import { WorldText } from './worldtext';
import { BOAT_WIDTH, BOAT_HEIGHT, type Boat } from '../game/boats';
import { Mounts } from '../game/mountgame';
import { setAnimations } from './mobanim';
import { Weather, NONE as P_NONE, RAIN as P_RAIN, SNOW as P_SNOW } from '../game/weather';
import { Pose } from './pose';
import type { Cart } from '../game/carts';
import { PistonPush, Pushed } from '../game/pistonpush';
import { coldEnoughToSnow } from '../gen/biomeinfo';
import { obfuscateSeed } from '../gen/num';
import { Hand, setNeedleLook } from './hand';
import { Needles } from '../game/needles';
import { MOON_PHASES } from './env';
import { ItemData } from '../shared/itemdata';
import { Tints } from '../shared/tint';
import { ResourcePacks, ResourceOverrides, useOverrides, res, overrides, setResourceFormat, type AtlasInfo } from './resourcepacks';
import { packModels } from './packmodels';
import { worldgenOverlay, useWorldgen, resetWorldgen } from '../game/packworldgen';
import { useVariants } from '../game/mobs/variants';
import { clearBannerImages } from '../ui/bannerimg';
import { viewRot } from './gl';
import { rotX, rotY, rotZ, mul, translate, scale, rotAxis, Mat } from './gl';
import { UiAssets } from '../ui/assets';
import { UiManager, uiSound } from '../ui/ui';
import { Sounds } from './sound';
import { Icons } from '../ui/icons';
import { Hud } from '../ui/hud';
import { SubtitleOverlay } from '../ui/subtitles';
import { ToastManager, TutorialToast } from '../ui/toasts';
import { Advancements, stripNs } from '../game/advancements';
import { EndFlash, directionFromRotation } from './endflash';
import { Mods } from '../mods/mods';
import type { RemoteSession } from '../net/session';
import { AdvancementsScreen, AdvancementToast } from '../ui/advancements';
import { RecipeBook } from '../game/recipebook';
import { RecipeToast } from '../ui/recipebook';
import { LoadingOverlay } from '../ui/loading';
import { defaultRules, RULE_BY_ID, setRule } from '../game/gamerules';
import { Narrator } from './narrator';
import { Tutorial } from '../ui/tutorial';
import { TitleScreen, PauseScreen, LoadingScreen, DeathScreen, WinScreen } from '../ui/screens';
import { CreativeScreen } from '../ui/creative';
import { ChatScreen } from '../ui/chatscreen';
import { InventoryScreen, CraftingScreen, ChestScreen, JukeboxScreen, FurnaceScreen, DispenserScreen, HopperScreen, EnchantmentScreen, AnvilScreen, MerchantScreen, GrindstoneScreen, BrewingStandScreen, SmithingScreen, StonecutterScreen, BeaconScreen, ShulkerBoxScreen, LoomScreen, CartographyScreen, CrafterScreen } from '../ui/containers';
import { CartographyMenu } from '../game/cartography';
import { BeaconMenu } from '../game/beaconmenu';
import { Signs } from '../game/signs';
import { progressBox } from '../game/mobs/shulker';
import { noCollision } from '../game/mobs/physics';
import { fontSheet } from './worldtext';
import { ChestMenu, FurnaceMenu, DispenserMenu, HopperMenu, BrewingStandMenu, ShulkerBoxMenu, CrafterMenu } from '../game/menu';
import type { Screen } from '../ui/ui';
import { ModelSet, CULL, OV_WHITE, EntityBatches, glintSettings, SEE_THROUGH } from './geom';
import { SpecialBlocks, DYE, type BannerTex } from './special';
import { Ambient, candleWicks } from '../game/ambient';
import { Ambience } from '../game/ambience';
import type { Music } from './sound';
import { Sleep } from '../game/sleep';
import { Trees } from '../game/trees';
import { Mobs } from '../game/mobs/mobs';
import { Projectiles, type Arrow } from '../game/projectiles';
import { Mob } from '../game/mobs/entity';
import type { Mannequin } from '../game/mobs/mannequin';
import { headSkin } from '../game/itemtint';
import { SkinLoader } from '../net/skins';
import { ProfileSkins, profileResolver, readProfileTag, type ProfileData, type SkinLook } from '../net/profiles';
import { MobRenderer, drawShadow, shadowSettings } from './mobrender';
import { Avatar } from './avatar';
import { Survival, type GameMode } from '../game/survival';
import { Entities } from '../game/entities';
import { EnchantmentMenu, BOOKSHELF_OFFSETS } from '../game/enchantmenu';
import { AnvilMenu, GrindstoneMenu } from '../game/anvilmenu';
import { SmithingMenu, StonecutterMenu } from '../game/smithing';
import { LoomMenu } from '../game/loommenu';
import { Raids } from '../game/raids';
import { Beehives } from '../game/beehive';
import { CreakingHearts } from '../game/hearts';
import { Archaeology } from '../game/archaeology';
import { Trials } from '../game/trials';
import { Vibrations, type GSource } from '../game/vibrations';
import { Sculk } from '../game/sculk';
import { Geysers } from '../game/geysers';
import { TurtleEggs } from '../game/turtleeggs';
import { trimTexture, equippableOf, assetKey } from './armor';
import { GuiEntity } from './guientity';
import { Pois } from '../game/poi';
import { Composter } from '../game/composter';
import { Books } from '../game/books';
import { Shelves } from '../game/shelves';
import type { CopperGolem } from '../game/mobs/coppergolem';
import { ChestOpeners, chestSound } from '../game/chestopeners';
import { Crafters } from '../game/crafter';
import { Knot, QUAD_LEASH, GHAST_HOLDER, quadOffsets } from '../game/mobs/leash';
import { HappyGhast } from '../game/mobs/happyghast';
import { Illusioner } from '../game/mobs/illager';
import { AbstractNautilus } from '../game/mobs/nautilus';
import { Spawners } from '../game/spawner';
import { Spears } from '../game/spear';
import { MerchantMenu, type Merchant } from '../game/merchant';
import { orbIcon } from '../game/xporbs';
import { Pickups, type Taker } from './pickups';
import { ItemUse } from '../game/itemuse';
import { Portals, OVERWORLD, NETHER, END, dimPrefix, type Travel } from '../game/portal';
import { EndFight, type Crystal } from '../game/endfight';
import { Frames as ItemFrames, type Frame as ItemFrame } from '../game/frames';
import { Paintings, type Painting } from '../game/paintings';
import { EnderDragon, type DragonPart } from '../game/mobs/dragon';
import { trackingRange, boxSize } from '../game/tracking';
import { DragonRenderer } from './dragonrender';
import type { ItemStack } from '../game/items';
import { splashEffect, bounceOn } from '../game/falls';
export type { ItemStack } from '../game/items';

export interface BootOptions { seed: string | null; renderDist: number | null; auto: boolean; fresh: boolean; nolock?: boolean; }
export interface Hit { x: number; y: number; z: number; face: number; px: number; py: number; pz: number; state: number; boxes: number[][]; }
export interface SaveInfo {
  /** the folder the game would keep the world in (FileUtil.findAvailableName from its name when it was made) */
  folder?: string;
  /** LevelSummary.isExperimental: the world was made with experiments (its feature flags) */
  experimental?: boolean;
  id: string; name: string; seed: string; created: number; lastPlayed: number; hidden?: boolean; /** worlds made before game modes existed are creative */ mode?: GameMode;
  /** "Allow Commands" of the world: commands and the game mode switcher need it (worlds from before the option have it) */ commands?: boolean;
  /** LevelData.getDifficulty (0 Peaceful, 1 Easy, 2 Normal, 3 Hard; older worlds are Normal) and isDifficultyLocked */
  difficulty?: number; difficultyLocked?: boolean;
  /** WorldData.getGameType: the default game mode (the World Options screen sets it; one player has a mode of their own) */
  defaultMode?: GameMode;
  /** LevelSettings.hardcore: one life (the difficulty stays Hard, commands are off, death leaves the player a spectator) */
  hardcore?: boolean;
  /** the world type (WorldPreset: normal, flat, large_biomes, amplified, single_biome_surface), a superflat world's settings,
   * the one biome of a Single Biome world, and WorldOptions.generateStructures */
  worldGen?: WorldGenSettings;
  /** what the world is made with the first time it opens: the game rules set on the creation screen and the bonus chest */
  initialRules?: Record<string, boolean | number>; bonusChest?: boolean;
}
const $ = (id: string) => document.getElementById(id)!;
async function loadImage(url: string): Promise<HTMLImageElement> { const i = new Image(); i.src = url; await i.decode(); return i; }
async function tryImage(url: string): Promise<HTMLImageElement | null> { try { return await loadImage(url); } catch { return null; } }
async function pixels(url: string): Promise<Uint8ClampedArray> {
  const img = await loadImage(url), c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const g = c.getContext('2d')!; g.drawImage(img, 0, 0); return g.getImageData(0, 0, 256, 256).data;
}
/** parse a seed the way the game does: numeric strings as longs, anything else by String.hashCode */
export function parseSeed(s: string): bigint {
  s = s.trim();
  if (/^-?\d+$/.test(s)) { try { const v = BigInt(s); if (v === BigInt.asIntN(64, v)) return v; } catch { /* fall through */ } }
  let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return BigInt(h);
}
export function randomSeed(): string { const a = new BigInt64Array(1); crypto.getRandomValues(a); return a[0].toString(); }

export { Options } from './options';
/**
 * FileUtil.findAvailableName: a folder name from a world's name (the characters a file name cannot have as underscores),
 * with " (n)" after it while a folder has it already (a name that ends in a number in brackets counts on from there)
 */
export function findAvailableName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((t) => t.toLowerCase()));
  for (const c of '/\n\r\t\u0000\f`?*\\<>|":') name = name.split(c).join('_');
  name = name.replace(/[./"]/g, '_');
  if (/^(?:.*\.|(?:COM|CLOCK\$|CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?)$/is.test(name)) name = '_' + name + '_';
  let count = 0;
  const m = /^(.*) \((\d*)\)$/is.exec(name);
  if (m) {
    // (Integer.parseInt of nothing fails: the caller falls back)
    if (!m[2] || Number(m[2]) > 2147483647) throw new Error('count');
    name = m[1]; count = parseInt(m[2], 10);
  }
  if (name.length > 255) name = name.slice(0, 255);
  for (;;) {
    let test = name;
    if (count !== 0) { const suffix = ' (' + count + ')'; if (test.length > 255 - suffix.length) test = test.slice(0, 255 - suffix.length); test += suffix; }
    if (!used.has(test.toLowerCase())) return test;
    count++;
  }
}
/** WorldCreationUiState.findResultFolder: the folder of a world of this name ("World" when that cannot be) */
export function resultFolder(name: string, saves: Saves, fallbackName: string): string {
  const taken = saves.list.map((s) => s.folder ?? s.name), trimmed = name.trim();
  try { return findAvailableName(trimmed || fallbackName, taken); } catch { return findAvailableName('World', taken); }
}
/** LevelSummary.getLevelName: a world with no name goes by its folder */
export const levelName = (s: SaveInfo) => s.name || s.folder || s.name;
export class Saves {
  list: SaveInfo[] = [];
  constructor() {
    try { this.list = JSON.parse(localStorage.getItem('mcweb.saves') ?? '[]'); } catch { this.list = []; }
    // (worlds kept before folders were: each its folder, in the order they were made)
    if (this.list.some((s) => !s.folder)) {
      const taken: string[] = this.list.filter((s) => s.folder).map((s) => s.folder!);
      for (const s of [...this.list].sort((a, b) => a.created - b.created)) if (!s.folder) { try { s.folder = findAvailableName(s.name.trim() || 'New World', taken); } catch { s.folder = findAvailableName('World', taken); } taken.push(s.folder); }
      try { this.persist(); } catch { /* kept next time */ }
    }
  }
  persist() { localStorage.setItem('mcweb.saves', JSON.stringify(this.list)); }
  visible() { return this.list.filter((s) => !s.hidden).sort((a, b) => b.lastPlayed - a.lastPlayed); }
  /** a new world; `extra`: what the creation screen chose besides (hardcore, the world type, the first game rules, the bonus chest) */
  create(name: string, seed: string, hidden = false, mode: GameMode = 'creative', commands = true, difficulty = 2, extra: Partial<SaveInfo> = {}): SaveInfo {
    const folder = extra.folder ?? resultFolder(name, this, 'New World');
    const s: SaveInfo = { id: 'w' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36), name, seed, created: Date.now(), lastPlayed: Date.now(), hidden, mode, commands, difficulty, ...extra, folder };
    this.list.push(s); this.persist(); return s;
  }
  async remove(s: SaveInfo) { this.list = this.list.filter((x) => x.id !== s.id); this.persist(); worldIcons.remove(s.id); await Store.destroy(s.id); }
}

/** the block entities whose items make the container component (BaseContainerBlockEntity, the campfire, the shelves) */
const CONTAINERS = new Set(['chest', 'barrel', 'dispenser', 'shulker_box', 'hopper', 'furnace', 'brewing', 'crafter', 'campfire', 'chiseled_bookshelf', 'shelf']);
/** Direction.fromYRot as a direction index (2 north, 3 south, 4 west, 5 east) */
const horizontalFacing = (yaw: number) => [3, 4, 2, 5][Math.floor(yaw / 90 + 0.5) & 3];
/** Musics.MENU */
const MENU_MUSIC: Music = { sound: 'minecraft:music.menu', min_delay: 20, max_delay: 600, replace_current_music: true };
/** Musics.END_BOSS and Musics.CREDITS */
const BOSS_MUSIC: Music = { sound: 'minecraft:music.dragon', min_delay: 0, max_delay: 0, replace_current_music: true };
export const CREDITS_MUSIC: Music = { sound: 'minecraft:music.credits', min_delay: 0, max_delay: 0, replace_current_music: true };
export class Game {
  blocks!: Blocks; info!: StateInfo; assets!: AssetsJson; worldgen: any; models!: StateModels;
  renderer!: Renderer; ui!: UiManager; uiAssets!: UiAssets; icons!: Icons; hud!: Hud; guiEntity: GuiEntity | null = null;
  /** the overworld clock's fraction of a tick and rate (its ticks are dayTime, its pause the rule clockPaused), and the End's clock */
  dayPartial = 0; dayRate = 1; endClock = { total: 0, partial: 0, rate: 1, paused: false };
  /** a server's world the game is a client of (multiplayer), or null in a world of its own */
  remote: RemoteSession | null = null;
  /** the player's JavaScript mods (MODDING.md), and whether they were told of the world open now */
  readonly mods = new Mods(this); private modsInWorld = false;
  /** ClientLevel.endFlashState (in a dimension with the End's sky) and the ticks until its sound is heard */
  endFlash = new EndFlash(); private endFlashSound = 0;
  /**
   * ServerPlayer.camera and Minecraft.cameraEntity: what a spectator sees through (a mob clicked on, or /spectate); its eyes
   * come half way nearer each tick (Camera.eyeHeight). null: the player's own
   */
  spectated: Ent | null = null; private camEye = 0; private camEyeO = 0;
  /** Camera.fogType as the last frame left it (0 none, 1 water, 2 lava, 3 powder snow): the FOV goes by it */
  private camFogType = 0;
  /** GameRenderer.spectatedEntityPostEffect and spectatedEntityEffectActive (the F4 key turns it off and on) */
  private spectatedEffect: string | null = null; private spectatedEffectOn = false;
  /** ServerPlayer.setCamera: see through another entity (null, or the player: one's own eyes again), put there at once */
  setCamera(e: Ent | null) {
    if (e && e.isPlayer) e = null;
    if ((e?.ref ?? null) === (this.spectated?.ref ?? null)) return;
    this.spectated = e;
    if (e) { this.camEye = this.camEyeO = this.player.eyeHeight; this.snapToCamera(); }
    this.checkEntityPostEffect();
  }
  /** Entity.getViewYRot and getViewXRot: a living thing looks where its head turns */
  viewOf(e: Ent, a: number): { yaw: number; pitch: number; look: [number, number, number] } {
    const m = e.ref instanceof Mob ? e.ref : null;
    const lerpDeg = (o: number, n: number) => { let d = (n - o) % 360; if (d >= 180) d -= 360; if (d < -180) d += 360; return o + d * a; };
    const yaw = m ? lerpDeg(m.yHeadRotO, m.yHeadRot) : e.yaw, pitch = m ? m.xRotO + (m.xRot - m.xRotO) * a : e.pitch;
    const yr = (yaw * Math.PI) / 180, pr = (pitch * Math.PI) / 180, c = Math.cos(pr);
    return { yaw, pitch, look: [-Math.sin(yr) * c, -Math.sin(pr), Math.cos(yr) * c] };
  }
  /** GameRenderer.checkEntityPostEffect: in first person, a creeper's sight, a spider's (or a cave spider's), an enderman's */
  private checkEntityPostEffect() {
    const t = this.options.cameraType === 0 ? this.spectated?.type : undefined;
    this.spectatedEffect = t === 'creeper' ? 'minecraft:creeper' : t === 'spider' || t === 'cave_spider' ? 'minecraft:spider' : t === 'enderman' ? 'minecraft:invert' : null;
    this.spectatedEffectOn = !!this.spectatedEffect;
  }
  /** ServerPlayer.tick: a spectator seeing through another entity is put where it is, turned as it is (absSnapTo) */
  private snapToCamera() {
    const e = this.spectated!, p = this.player;
    p.ox = p.x; p.oy = p.y; p.oz = p.z; p.x = e.x; p.y = e.y; p.z = e.z; p.vx = p.vy = p.vz = 0; p.yaw = e.yaw; p.pitch = e.pitch;
  }
  // ---------------- click events and dialogs
  /**
   * Screen.defaultHandleGameClickEvent and defaultHandleClickEvent: what a click on text or a dialog button does, `next`
   * being the screen to go on with (a link asks first if the options say so; a suggested command goes into the chat line)
   */
  handleClick(ev: ClickAction, next: Screen | null) {
    switch (ev.action) {
      case 'run_command': this.runClickCommand(ev.command ?? '', next); return;
      case 'show_dialog': this.showDialog(ev.dialog, next); return;
      case 'open_url': {
        const url = ev.url ?? ''; if (!this.options.chatLinks || !/^https?:\/\//i.test(url)) return;
        if (this.options.chatLinksPrompt) this.ui.open(new ConfirmLinkScreen(this, next, url)); else window.open(url, '_blank', 'noopener');
        return;
      }
      case 'suggest_command': (next as { insertText?(t: string, replace: boolean): void } | null)?.insertText?.(ev.command ?? '', true); break;
      case 'copy_to_clipboard': void navigator.clipboard?.writeText(ev.value ?? '').catch(() => {}); break;
    }
    if (this.ui.screen !== next) this.ui.open(next);
  }
  /**
   * ClientPacketListener.sendUnattendedCommand: a command that reads whole and needs no more than the least rights runs at
   * once; else a screen asks first (one that would speak in the player's name can only go to the chat line, or the clipboard)
   */
  runClickCommand(command: string, next: Screen | null) {
    const cmd = command.startsWith('/') ? command.slice(1) : command, a = this.uiAssets, cur = this.ui.screen;
    // (on a server: ClientPacketListener.sendUnattendedCommand, the command to the server)
    const run = () => { if (this.remote) this.remote.chat('/' + cmd); else perform(playerSource(this), cmd); if (this.ui.screen !== next) this.ui.open(next); };
    const check = checkCommand(this, cmd);
    if (check === 'ok') { run(); return; }
    const title = a.tr('multiplayer.confirm_command.title'), back = cur ? a.tr('gui.back') : a.tr('gui.cancel'), shown = '\u00a7e' + cmd + '\u00a7r';
    if (check === 'signature') {
      const toChat = next === null && !this.survival.dead;
      this.ui.open(new YesNoScreen(this, title, a.tr('multiplayer.confirm_command.signature_required', shown), (yes) => {
        if (!yes) { this.ui.open(cur); return; }
        if (toChat) this.openChat('/' + cmd); else { void navigator.clipboard?.writeText('/' + cmd).catch(() => {}); this.ui.open(next); }
      }, toChat ? a.tr('multiplayer.confirm_command.suggest_command') : a.tr('chat.copy'), back));
      return;
    }
    this.ui.open(new YesNoScreen(this, title, a.tr(check === 'parse' ? 'multiplayer.confirm_command.parse_errors' : 'multiplayer.confirm_command.permissions_required', shown), (yes) => { if (yes) run(); else this.ui.open(cur); }, a.tr('multiplayer.confirm_command.run_command'), back));
  }
  /** a command run as the player would type it, without the chat line's length (what functions and command blocks allow) */
  runAsPlayer(cmd: string) { perform(playerSource(this), cmd.startsWith('/') ? cmd.slice(1) : cmd); }
  /** the dialogs of the game's data, and the tags that list them */
  dialogSource(): DialogSource {
    const gd = this.survival.gameData as { dialogs?: Record<string, unknown>; dialogTags?: Record<string, string[]> }, a = this.uiAssets;
    return { byId: (id) => gd.dialogs?.[id.replace(/^minecraft:/, '')], tag: (id) => gd.dialogTags?.[id.replace(/^minecraft:/, '')] ?? [], tr: (k) => a.tr(k), serverLinks: () => this.remote?.serverLinks ?? [] };
  }
  /** ServerPlayer.openDialog and ClientPacketListener.showDialog: the dialog over `previous` (a dialog that does not read is left alone) */
  /**
   * PauseScreen.getCustomAdditions and Minecraft.getQuickActionsDialog: the one dialog of a tag, the list of them (the
   * dialog `list` of the game, which names the tag) when there are more, none when the tag is empty
   */
  dialogOfTag(tag: string, list: string): string | null {
    const ids = (this.survival.gameData as { dialogTags?: Record<string, string[]> }).dialogTags?.[tag] ?? [];
    // (PauseScreen.getCustomAdditions: with none of its own, the server's links, when it sent any)
    if (ids.length === 0 && tag === 'pause_screen_additions' && this.remote?.serverLinks.length) return 'minecraft:server_links';
    return ids.length === 0 ? null : ids.length === 1 ? ids[0] : list;
  }
  /** Dialog.common().computeExternalTitle: its external title, else its title */
  dialogTitle(id: string): string {
    const d = this.dialogSource().byId(id.includes(':') ? id : 'minecraft:' + id) as { external_title?: unknown; title?: unknown } | undefined;
    return renderText(d?.external_title ?? d?.title ?? '', { source: null, tr: (k, ...a) => this.uiAssets.tr(k, ...a) });
  }
  showDialog(d: unknown, previous: Screen | null = this.ui.screen) {
    let dialog: Dialog;
    try { dialog = typeof d === 'object' && d && 'main' in (d as object) ? (d as Dialog) : parseDialog(d, this.dialogSource()); } catch (e) { console.warn('dialog', e); return; }
    // (a dialog over a dialog goes back to what was under that one)
    const under = previous instanceof DialogScreen || previous instanceof WaitingForResponseScreen ? previous.previous : previous;
    this.ui.open(new DialogScreen(this, under, dialog));
  }
  /** ItemStackTemplate.create: a stack from an item's data written out */
  stackFromNbt(o: unknown): ItemStack | null { return stackOf(fromPlain(o), (id) => !!this.assets.items?.[id]); }
  /** Screen.getTooltipFromItem: the lines a container shows for a stack */
  stackTooltip(st: ItemStack): string[] {
    const p = ContainerScreen.prototype as unknown as { itemTooltip(st: ItemStack): string[] };
    return p.itemTooltip.call(Object.assign(Object.create(ContainerScreen.prototype), { game: this }), st);
  }
  // ---------------- data packs and functions
  /** the world's data packs */
  readonly datapacks = new DataPacks();
  /** the functions and their tags of the enabled packs (ServerFunctionLibrary); null until they are read */
  functionLib: FunctionLibrary | null = null;
  /** ServerFunctionManager.postReload: the load tag runs at the next tick */
  private postReload = false;
  /** the data packs chosen for a world being made, put in its store when it first opens */
  pendingPacks: { saveId: string; packs: DataPacks } | null = null;
  /** the scheduled functions of the world (WorldData.getScheduledEvents) */
  readonly schedule = new Schedule();
  /** the command tree as it runs here (for checking what the game has that this port does not) */
  get commands() { return loadedTree(); }
  /** MinecraftServer.reloadResources: these packs in use (from the bottom up), then the data read again */
  async reloadPacks(selected: string[]) { this.datapacks.select(selected); await this.reloadData(); }
  /** ReloadableServerResources: the functions read again from the enabled packs (what does not read goes to the console) */
  async reloadData(worldOpen = false) {
    await commandTree();
    // the tags, loot tables, predicates, item modifiers, recipes and advancements first: functions may name them
    const d = this.datapacks.data();
    // (StructureTemplateManager.onResourceManagerReload: the packs' templates)
    this.templates.reload(this.datapacks.structureFiles());
    // (the world's own registries, the dialogs among them, only as it opens)
    if (worldOpen) applyWorldRegistries(this, d);
    await applyPackData(this, d);
    const lib = new FunctionLibrary(); lib.load(this, this.datapacks.functions());
    for (const e of lib.errors) console.warn(e);
    this.functionLib = lib; this.postReload = true;
  }
  private functionsTick() {
    const lib = this.functionLib; if (!lib || this.mode !== 'play') return;
    if (this.postReload) { this.postReload = false; for (const f of lib.tags.get('minecraft:load') ?? []) runAsServer(this, f); }
    for (const f of lib.tags.get('minecraft:tick') ?? []) runAsServer(this, f);
  }
  /** FunctionCallback and FunctionTagCallback: what is due, by the server */
  private runScheduled() {
    const lib = this.functionLib;
    for (const e of this.schedule.due(this.gameTime)) {
      if (!lib) continue;
      const fns = e.name.startsWith('#') ? lib.tags.get(e.name.slice(1)) ?? [] : lib.functions.has(e.name) ? [lib.functions.get(e.name)!] : [];
      for (const f of fns) runAsServer(this, f);
    }
  }
  /** the camera of the last frame, for the locator bar */
  camView: WaypointCamera = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 70, aspect: 16 / 9 };
  /** Hud.spectatorGui: the spectator's menu */
  spectatorGui = new SpectatorGui(this);
  /** the world's scoreboard (objectives, scores, teams), and the world it was read for */
  scoreboard = new Scoreboard(); private scoreboardId: string | null = null;
  /** the custom boss bars of the world (MinecraftServer.getCustomBossEvents), whichever dimension the player is in */
  customBars = new CustomBars();
  /** the world's stopwatches (MinecraftServer.getStopwatches) */
  stopwatches = new Stopwatches();
  /** the ticks run so far (MinecraftServer.tickCount), and the tick profiler while /debug runs it */
  serverTicks = 0; profiling: { start: number; ticks: number } | null = null;
  /** the world's tick rate, frozen or stepping or sprinting (ServerTickRateManager; a new one with each world) */
  tickRate = new TickRate();
  /** the ticks of the world still owed beyond the client's (a tick rate above twenty) */
  private extraTicks = 0;
  /** the world borders of the dimensions (ServerLevel.getWorldBorder: each dimension's saved data), and the world they were read for */
  borders = new Map<string, WorldBorder>(); private bordersId: string | null = null;
  /** the world border of a dimension (made as the saved data would be, the first time it is asked for) */
  borderOf(dim: string = this.dim): WorldBorder { let b = this.borders.get(dim); if (!b) { b = new WorldBorder(); this.borders.set(dim, b); } return b; }
  /** the world border of the dimension the player is in */
  get border(): WorldBorder { return this.borderOf(this.dim); }
  /** MinecraftServer.getCommandStorage: what /data keeps in storage, for the world */
  commandStorage = new CommandStorage();
  /** the entities as commands see them */
  cmdEntities = new CmdEntities(this);
  /** EntityType.is(tag): whether a type is in an entity type tag (namespaced) */
  entityTypeInTag(type: string, tag: string): boolean { return !!this.survival.gameData.entityTags?.[tag.replace(/^minecraft:/, '')]?.includes(type); }
  /** the nbt option of a selector: what the entity's data would hold, compared the way NbtUtils.compareNbt does */
  /** NbtPredicate.matches: the selector's nbt against what the entity saves */
  /** the entities a structure placed: chest minecarts of mineshafts (with their loot table), and the mobs of villages, huts and the rest */
  structureEntities(list: any[]) {
    const ents: any[] = [];
    for (const e of list) {
      // (an entity of a template of the world or of a pack, its data kept whole)
      if (e.nbt?.__t) { templateEntity(this, e); continue; }
      if (String(e.nbt?.id) === 'minecraft:chest_minecart' && this.carts) { const cart = this.carts.carts.add('chest_minecart', e.x, e.y, e.z); cart.lootTable = e.nbt.LootTable; cart.lootSeed = e.nbt.LootTableSeed; }
      // the End's crystals on their spikes (kept with the dimension until the crystals themselves are there)
      else if (String(e.nbt?.id) === 'minecraft:end_crystal') this.endFight.addFromGen(e);
      // the elytra in its frame on an end ship
      else if (String(e.nbt?.id) === 'minecraft:item_frame' || String(e.nbt?.id) === 'minecraft:glow_item_frame') this.itemFrames.fromStructure(e);
      else ents.push(e);
    }
    this.mobs?.fromStructure(ents);
  }
  cmdNbtMatches(e: import('../game/cmd/ents').Ent, want: Compound): boolean { return compareNbt(want, entityData(this, e), true); }
  /** a block entity from a template of the world or of a pack: its data as kept (BlockEntity.loadWithComponents), with the loot seed it was placed with */
  loadTemplateData(e: import('../game/blockentity').BlockEntity, nbt: { __t: unknown; LootTableSeed?: unknown }) {
    const tag = fromJson(nbt.__t) as Compound | null; if (!tag || tag.t !== 'compound') return;
    if (typeof nbt.LootTableSeed === 'string') put(tag, 'LootTableSeed', long(BigInt(nbt.LootTableSeed)));
    loadBlockEntityData(this, e, tag);
  }
  options = new Options(); saves = new Saves(); sounds = new Sounds(); private spin = 0;
  /** LoadingOverlay: up while the game loads and while it fades away; screens take no input under it */
  loading: LoadingOverlay | null = null;
  /** the resource packs (Minecraft.getResourcePackRepository) */
  readonly resourcePacks = new ResourcePacks();
  /** ui.json as the game read it, and the block atlas, its moving sprites and the sun and moon as the game has them (the resource packs go over these) */
  private uiJson: any = null; private baseArt: { info: AtlasInfo; atlas: HTMLImageElement; anim: HTMLImageElement | null; celestial: HTMLImageElement | null } | null = null;
  /** the game's own models, block states and item definitions (the resource packs' go over these), and whether the packs changed them or the atlas's layout (the workers are then given them) */
  private baseModels: Pick<AssetsJson, 'models' | 'blockstates' | 'items'> | null = null; private packedAssets = false;
  /** what the world's data packs change of the world generation (given to the generator's workers) */
  private worldgenOverlay: Record<string, any> | null = null;
  /** LevelRenderer's cache of what each block state looks like, let go when the models change */
  private resetLooks: (() => void) | null = null;
  /** the biomes' colours of the particles (the resource packs' colour maps) */
  private tints: Tints | null = null;
  /** a reload of the resources under way */
  private reloading: Promise<void> | null = null;
  /** the player's own skin, cape and elytra from a server (its profile's textures), else the game's */
  selfSkin: { tex: string | null; slim: boolean; rgba: Uint8Array | null; cape?: string; elytra?: string } | null = null;
  setSelfSkin(s: { tex: string | null; slim: boolean; rgba: Uint8Array | null; cape?: string; elytra?: string } | null) {
    this.selfSkin = s; this.hand.slim = !!s?.tex && s.slim; this.renderer.setSkinPixels(s?.rgba ?? null);
  }
  /** whether the resources are being loaded again now (a pack added meanwhile waits for the next reload) */
  get isReloading() { return this.reloading !== null; }
  get overlayUp() { return !!this.loading; }
  // per world
  freeze = false; freezeAt = 0; // debug: stop game ticks (now / at a game time) but keep rendering, like /tick freeze
  /** PrimaryLevelData.isFlatWorld: a superflat world */
  get flatWorld(): boolean { return this.save_?.worldGen?.preset === 'flat'; }
  needles!: Needles;
  save_: SaveInfo | null = null; world!: World; player!: Player; env!: Env; store!: Store; placement!: Placement; sim!: Sim; effects!: Effects;
  controls!: Controls; debugKeys!: DebugKeys; chatHud!: Chat;
  /** the closed captions (SubtitleOverlay) */
  readonly subtitles = new SubtitleOverlay(this);
  /** the toasts at the top of the screen, and the tutorial that shows some of them */
  readonly toasts = new ToastManager(this); readonly tutorial = new Tutorial(this);
  /** the advancements of the player (and the recipes they unlocked) */
  readonly advancements = new Advancements(this);
  /** the recipe book: what the player knows, what is new, and the book's settings in each menu */
  readonly recipeBook = new RecipeBook(this);
  /** GameNarrator: reads the chat and the interface aloud */
  readonly narrator = new Narrator(this);
  /** Minecraft.isPaused: no world in play, or a screen that pauses it */
  get paused(): boolean { return this.mode !== 'play' || (!!this.ui.screen && this.ui.screen.pauses); }
  /** client ticks, paused or not (TextureManager.tick: the animated sprites of the interface) */
  uiTicks = 0;
  /** the movement keys as the player last read them (KeyboardInput.keyPresses) */
  get input(): Input { return this.player.keys; }
  /** the mouse is grabbed (the pointer is locked to the game) */
  get locked(): boolean { return this.controls.grabbed; }
  mode: 'title' | 'play' = 'title';
  dayTime = 1000; gameTime = 0; ready = false;
  /** the dimension the player is in (minecraft:overworld, minecraft:the_nether, minecraft:the_end) */
  dim = OVERWORLD;
  /** set before the world reopens in another dimension: where the player arrives there */
  private travel: Travel | null = null;
  /** a dimension change is under way */
  changingDim = false;
  /** nether portals: the player's trips and the portals of the dimension */
  readonly portals = new Portals(this);
  /** BlockTags.BLOCKS_MOTION_IN_HEIGHTMAP as a table over the states */
  motionTable(): Uint8Array { return this.motion; }
  /** LocalPlayer.handlePortalTransitionEffect: screens other than the chat and the death screen close in a portal */
  closeScreenForPortal() { this.ui.close(); }
  /**
   * Another dimension: everything is saved, the world closes and opens again there with the player at the travel's place
   * (a portal still finds or builds the way out once the chunks are in). The loading screen shows the portal meanwhile.
   */
  async changeDimension(t: Travel, reason: 'nether_portal' | 'end_portal' | 'other' = 'other') {
    const save = this.save_; if (!save || this.changingDim) return;
    this.changingDim = true;
    // ServerPlayer.teleport: where the player left the overworld for the nether (NETHER_TRAVEL measures from it), and
    // CHANGED_DIMENSION once the player is there (not for a respawn after death)
    const from = this.dim, pl = this.player;
    if (from === OVERWORLD && t.dim === NETHER) this.advancements.enteredNether = [pl.x, pl.y, pl.z];
    if (reason !== 'other') this.advancements.pendingDimension = { from, to: t.dim };
    try {
      this.ui.open(new LoadingScreen(this, reason));
      this.travel = t;
      // (what went through portals before the player is in the other dimension's save before it opens)
      await this.portals.flushOutbox();
      await this.closeWorld();
      await this.openWorld(save, true);
      this.mode = 'play';
    } finally { this.changingDim = false; }
  }
  /** the dimension type of the dimension the player is in */
  /** an environment attribute that the dimension type sets for the whole dimension (no biome changes these) */
  dimAttr(name: string): any { return this.dimType()?.attributes?.['minecraft:' + name]; }
  /** Level.getBiome: the biome at a block (BiomeManager's fuzzy zoom), with its namespace */
  biomeNameAt: (x: number, y: number, z: number) => string = () => '';
  /** the same as an index into the world's biome list (ChunkAccess.getBiome, the biome stored for the block since 26.4) */
  biomeIndexAt: (x: number, y: number, z: number) => number = () => 0;
  /**
   * SpatialAttributeInterpolator.sampleBiomes (26.4): what the gaussian blend of the environment takes from a quart cell is
   * the biome of the block at its middle
   */
  readonly biomeOfQuart = (qx: number, qy: number, qz: number): number => this.biomeIndexAt(qx * 4 + 2, qy * 4 + 2, qz * 4 + 2);
  dimType(dim = this.dim): any { return dim === OVERWORLD ? this.worldgen.dimension : this.worldgen.dims?.[dim]?.dimension ?? this.worldgen.dimension; }
  /** Level.isDebug: the dimension's generator is the debug world's (DebugLevelSource): none of its blocks change, nothing ticks there */
  isDebugLevel(dim = this.dim, save: SaveInfo | null = this.save_): boolean {
    if (this.remote) return false;
    const wg = this.worldgen as unknown as { overworldStem?: boolean; generator?: string; dims?: Record<string, { generator?: string }> };
    if (dim !== OVERWORLD) return wg.dims?.[dim]?.generator === 'debug';
    return wg.overworldStem ? wg.generator === 'debug' : save?.worldGen?.preset === 'debug_all_block_states';
  }
  /** the dragon part the crosshair is on; the end crystal it is on */
  mobHitPart: DragonPart | null = null; crystalHit: Crystal | null = null;
  /** where on the mob under the crosshair the look meets it: its height (an armour stand gives what is there) */
  mobHitY = 0;
  hit: Hit | null = null; mobHit: Mob | null = null; cartHit: Cart | null = null; knotHit: Knot | null = null; ballHit: import('../game/projectiles').Fireball | null = null; bulletHit: import('../game/projectiles').Bullet | null = null; frameHit: ItemFrame | null = null; itemFrames!: ItemFrames; displays!: Displays; interactionHit: Display | null = null; cushions!: Cushions; cushionHit: Cushion | null = null; paintingHit: Painting | null = null; paintings!: Paintings; carts!: CartGame; boatHit: Boat | null = null; boats!: BoatGame; fishing!: Fishing; maps!: Maps; mounts!: Mounts; weather!: Weather; survival!: Survival;
  /** Biome.getPrecipitationAt: 0 none, 1 rain, 2 snow */
  precipitationAt: (x: number, y: number, z: number) => number = () => P_NONE;
  /** the stack on the cursor of the creative inventory: it stays there when the screen closes, as in the game */
  cursor: { stack: ItemStack | null } = { stack: null }; itemUse!: ItemUse;
  /** the player's inventory slots; the first nine are the hotbar */
  get hotbar(): (ItemStack | null)[] { return this.survival.inv.items; }
  get slot(): number { return this.survival.inv.selected; }
  set slot(i: number) { this.survival.inv.selected = i; }
  fps = 0; highlightTimer = 0;
  /** DebugScreenOverlay and the list of its entries (Minecraft.debugEntries) */
  readonly debugOverlay: DebugOverlay = new DebugOverlay(this);
  /** the entities drawn in the last frame (LevelExtractor.getRenderedEntityCount) */
  renderedEntities = 0; private shownEntities = 0;
  private acc = 0; private last = 0; private frames = 0; private fpsT = 0; private rand = Math.random;
  /** the game time this frame took, in ticks (DeltaTracker.getGameTimeDeltaTicks) */
  private frameTicks = 0;
  private destroyDelay = 0; spawned = false;
  // Minecraft: the delay after a swing that hit nothing, the delay between two uses of a held use key
  missTime = 0; private rightClickDelay = 0;
  /** F2 was pressed: the next frame is saved as a picture */
  private wantShot = false; private lastShot = '';
  /** GameRenderer.hasWorldScreenshot and lastScreenshotAttempt */
  private hasWorldIcon = false; private lastIconAttempt = 0;
  particleDefs: Record<string, string[]> = {};
  ambient!: Ambient; sleep!: Sleep; ambience!: Ambience;
  /** Gui.overlayMessageString: a line above the hotbar that fades after three seconds */
  overlayText = ''; overlayTime = 0;
  /** Gui.setOverlayMessage; `animate`: the colours of the rainbow run through it (the title of a record) */
  overlayAnimated = false;
  overlayMessage(text: string, animate = false, color = 0xffffff) { this.overlayText = text; this.overlayTime = 60; this.overlayAnimated = animate; this.overlayColor = color; }
  overlayColor = 0xffffff;
  /** Gui.title and subtitle: the big text in the middle of the screen, how long it has left and its fade in, stay and fade out */
  title: string | null = null; subtitle: string | null = null; titleTime = 0; titleFadeIn = 10; titleStay = 70; titleFadeOut = 20;
  setTitle(t: string) { this.title = t; this.titleTime = this.titleFadeIn + this.titleStay + this.titleFadeOut; }
  setSubtitle(t: string) { this.subtitle = t; }
  /** Gui.setTimes: a negative time keeps what it was; a shown title starts over with the new times */
  setTitleTimes(fadeIn: number, stay: number, fadeOut: number) {
    if (fadeIn >= 0) this.titleFadeIn = fadeIn; if (stay >= 0) this.titleStay = stay; if (fadeOut >= 0) this.titleFadeOut = fadeOut;
    if (this.titleTime > 0) this.titleTime = this.titleFadeIn + this.titleStay + this.titleFadeOut;
  }
  /** Gui.clearTitles, and with `reset` resetTitleTimes */
  clearTitles(reset: boolean) { this.title = null; this.subtitle = null; this.titleTime = 0; if (reset) { this.titleFadeIn = 10; this.titleStay = 70; this.titleFadeOut = 20; } }
  /**
   * Level events 1010 and 1011 (LevelEventHandler.playJukeboxSong and stopJukeboxSong): the jukebox at a position starts a
   * song, or falls silent when `song` is null.
   */
  recordEvent(x: number, y: number, z: number, song: string | null) {
    const k = x + ',' + y + ',' + z;
    // LevelEventHandler.stopJukeboxSongAndNotifyNearby and playJukeboxSong: the mobs close by hear it (parrots dance)
    if (!song) { this.sounds.stopRecord(k); this.mobs?.recordNearby(x, y, z, false); return; }
    const d = this.survival.blockEntities.songData(song); if (!d || !this.ready) return;
    this.sounds.playRecord(k, d.sound, [x + 0.5, y + 0.5, z + 0.5]);
    this.overlayMessage(this.uiAssets.tr('record.nowPlaying', this.uiAssets.tr(d.name)), true);
    this.mobs?.recordNearby(x, y, z, true);
  }
  /** how far the frame being drawn is into the current tick */
  partialTick = 0;
  /** ServerPlayer.seenCredits: the end poem has been shown (the first trip home from the End) */
  seenCredits = false;
  /** ServerPlayer.showEndCredits and the WIN_GAME event: the poem and the credits, then home (ServerboundClientCommandPacket PERFORM_RESPAWN) */
  showCredits(home: () => void) { this.seenCredits = true; this.ui.open(new WinScreen(this, true, () => { this.ui.close(); home(); })); }
  /** the End crystals and the dragon fight (EndCrystal, EnderDragonFight) of the dimension */
  endFight = new EndFight(this);
  /** the raids of the dimension and its pillager patrols */
  raids = new Raids(this);
  beehives = new Beehives(this);
  hearts = new CreakingHearts(this);
  archaeology = new Archaeology(this);
  trials = new Trials(this);
  turtleEggs = new TurtleEggs(this);
  /** game events and the vibrations they make (GameEventDispatcher, VibrationSystem) */
  vibes = new Vibrations(this);
  /** sculk sensors, shriekers and catalysts, and the player's warden spawn tracker */
  sculk = new Sculk(this);
  /** potent sulfur: its gas and its geysers */
  geysers = new Geysers(this);
  /** Level.destroyBlockProgress by mobs (a vindicator at a door): the cracks of each */
  mobCracks = new Map<number, number[]>();
  /** ElderGuardianParticle: the ages of the elder guardian ghosts on screen (thirty ticks each) */
  elderGhosts: number[] = [];
  /** ClientboundGameEventPacket.GUARDIAN_ELDER_EFFECT: the ghost, and the curse at the player */
  elderCurse() { const p = this.player; this.elderGhosts.push(0); this.sounds.play('entity.elder_guardian.curse', 1, 1, [p.x, p.y, p.z]); }
  /** the world seed */
  seed = 0n;
  /** where the camera was in the last frame (what sounds and bursts measure their distance from) */
  camera: { x: number; y: number; z: number } | null = null;
  /** a system message in the chat (ChatComponent.addClientSystemMessage) */
  /** a system message in the chat: the server's (command feedback and the like), or the client's own */
  chat(text: string, source: 'server' | 'client' = 'server') { this.chatHud.add(text, true, source); }
  /** KeyboardHandler.debugFeedback: a chat line behind the yellow debug prefix */
  debugChat(text: string, warn = false) { this.chatHud.add((warn ? '\u00a7c' : '\u00a7e') + '\u00a7l' + this.uiAssets.tr('debug.prefix') + '\u00a7r ' + text, true, 'client'); }
  /** the translated name of the key a binding is on */
  keyLabel(k: { key: string }): string { return keyDisplay(k.key, (key, ...a) => this.uiAssets.tr(key, ...a)); }
  /** Level.skyDarken: how much darker than full daylight the sky is; four and more counts as night */
  skyDarken(): number { return Math.trunc(15 - (this.env.get('gameplay/sky_light_level', 1) as number)); }
  /** the skins of profiles (mannequins', player heads'): looked up by name or id where they have no textures of their own */
  readonly profileSkins = new ProfileSkins(profileResolver, (props) => (this.profileSkinLoader ??= new SkinLoader(this, () => {})).load(props));
  private profileSkinLoader: SkinLoader | null = null;
  /** a mannequin's profile as it is drawn, read again only when it changes */
  private avatarLooks = new WeakMap<Mob, { raw: unknown; p: ProfileData | null }>();
  private avatarLook(m: Mob): SkinLook | null {
    const raw = m.data.profile; let e = this.avatarLooks.get(m);
    if (!e || e.raw !== raw) { e = { raw, p: readProfileTag((m as unknown as Mannequin).profile) }; this.avatarLooks.set(m, e); }
    // (no profile at all: Mannequin.DEFAULT_PROFILE's skin, slim Alex)
    return e.p ? this.profileSkins.look(e.p) : null;
  }
  /** ItemPickupParticle: what was just picked up, flying to whoever took it */
  readonly pickups = new Pickups();
  /**
   * LivingEntity.take: a dropped stack (with its count before it was taken), an orb or an arrow taken by someone
   * (ClientboundTakeItemEntityPacket), drawn flying to them for three ticks
   */
  pickedUp(what: { kind: 'item'; e: { x: number; y: number; z: number; stack: ItemStack; age: number; bobOffs: number }; count: number } | { kind: 'orb'; o: { x: number; y: number; z: number; value: number; tickCount: number } } | { kind: 'arrow'; a: Arrow }, by: Taker) {
    const w = this.world; if (!w || w.disposed) return;
    const at = what.kind === 'item' ? what.e : what.kind === 'orb' ? what.o : what.a;
    const light = w.getLight(Math.floor(at.x), Math.floor(at.y + (what.kind === 'item' ? 0.125 : 0)), Math.floor(at.z));
    // (the look of partial tick 1: where it is, and its age one tick on)
    if (what.kind === 'item') this.pickups.add({ kind: 'item', stack: { ...what.e.stack, count: what.count }, count: Entities.renderCount(what.count), age: what.e.age + 1, bobOffs: what.e.bobOffs }, at.x, at.y, at.z, light, by);
    else if (what.kind === 'orb') this.pickups.add({ kind: 'orb', icon: orbIcon(what.o.value), age: what.o.tickCount + 1 }, at.x, at.y, at.z, light, by);
    else this.pickups.add({ kind: 'arrow', arrow: { ...what.a, ox: what.a.x, oy: what.a.y, oz: what.a.z, yRotO: what.a.yRot, xRotO: what.a.xRot, shake: 0 } }, at.x, at.y, at.z, light, by);
  }
  avatar = new Avatar(); hand!: Hand; itemData!: ItemData; randomTicks!: RandomTicks; trees!: Trees; mobs!: Mobs; projectiles!: Projectiles; mobRenderer!: MobRenderer; dragonRenderer!: DragonRenderer; entityModels!: ModelSet; special!: SpecialBlocks;
  /** game rule randomTickSpeed and the simulation distance in chunks */
  randomTickSpeed = 3; simulationDistance = 12;
  /** the block tags of the enchanting table's bookshelves */
  private enchProvider: Uint8Array | null = null; private enchTransmit: Uint8Array | null = null;
  private motion!: Uint8Array; private grass!: Uint8ClampedArray; private foliage!: Uint8ClampedArray; private dry!: Uint8ClampedArray;
  private orbit = 0; private canvas!: HTMLCanvasElement; private wantLock = false;
  worldSpawn: [number, number, number] | null = null;

  static async boot(opt: BootOptions): Promise<Game> { const g = new Game(); await g.init(opt); return g; }
  /**
   * the block atlas, its moving sprites and the sun and moon with the resource packs' pictures in their places, and the
   * models, block states and items with the packs' (null when no pack changes them)
   */
  private async packArt(): Promise<{ info: AtlasInfo; atlas: AtlasImage; anim: HTMLImageElement | null; celestial: HTMLImageElement | null; models: Awaited<ReturnType<typeof packModels>> }> {
    const b = this.baseArt!, ov = overrides();
    if (!ov || ov.empty) return this.padArt({ info: { ...b.info }, atlas: b.atlas, anim: b.anim, celestial: b.celestial, models: null });
    const models = await packModels({ ...this.baseModels!, atlas: b.info }, ov.modelFiles(), (t) => this.itemTint(t));
    const p = await ov.patchAtlas(b.info, b.atlas, b.anim, models?.sprites ?? []);
    return this.padArt({ ...p, celestial: await ov.patchCelestial(b.celestial), models });
  }
  /**
   * SpriteLoader with the Stitcher's padding: the terrain's sprites with room around them for the texture filtering
   * (1 << mipLevel << the anisotropy past 2x: sixteen texels, thirty-two with 4x or 8x here, where the GPU takes it)
   */
  private padArt<T extends { info: AtlasInfo; atlas: AtlasImage; models: Awaited<ReturnType<typeof packModels>> }>(art: T): T {
    const o = this.options, k = o.textureFiltering === 'anisotropic' ? Math.min(Math.max(o.maxAnisotropyBit - 1, 0), 4) : 0;
    const pad = Math.min(32, Math.max(16, (1 << Math.min(4, Math.max(0, o.mipmapLevels))) << k));
    const m = art.models, bm = this.baseModels!, sprites = terrainSprites(art.info, m?.models ?? bm.models, m?.blockstates ?? bm.blockstates);
    const max = this.renderer ? this.renderer.maxTextureSize : 4096;
    const p = padAtlas(art.info, art.atlas, pad, sprites, max) ?? (pad > 16 ? padAtlas(art.info, art.atlas, 16, sprites, max) : null);
    return p ? { ...art, info: p.info, atlas: p.image } : art;
  }
  /** what packArt made put in the assets (in place: everything that holds them sees the change) */
  private useArt(assets: AssetsJson, art: Awaited<ReturnType<Game['packArt']>>) {
    const bm = this.baseModels!, m = art.models;
    // (an atlas laid out again without room drops what it had)
    if (!art.info.pad) delete assets.atlas.pad;
    Object.assign(assets.atlas, art.info);
    assets.models = m?.models ?? bm.models; assets.blockstates = m?.blockstates ?? bm.blockstates; assets.items = m?.items ?? bm.items;
    this.packedModels = !!m;
    this.packedAssets = !!m || art.info.names.length !== this.baseArt!.info.names.length || art.info.width !== this.baseArt!.info.width || art.info.height !== this.baseArt!.info.height;
  }
  private packedModels = false;
  /** what the workers' meshes are made of: the atlas, the models and the block states as the packs left them */
  private meshAssets() { return { atlas: this.assets.atlas, models: this.assets.models, blockstates: this.assets.blockstates }; }
  /** what a world's workers are sent beyond the game's own files: the atlas when it was laid out again, the models when the packs changed them */
  private openMeshAssets() { return !this.packedAssets ? undefined : this.packedModels ? this.meshAssets() : { atlas: this.assets.atlas }; }
  /** ItemTintSource of a resource pack's item definition: a constant colour (or the grass colour of a temperature and downfall), else its default */
  private itemTint(t: any): number {
    const type = String(t?.type ?? '').replace(/^minecraft:/, ''), rgb = (v: any): number => (Array.isArray(v) ? ((Math.round(v[0] * 255) & 255) << 16) | ((Math.round(v[1] * 255) & 255) << 8) | (Math.round(v[2] * 255) & 255) : Number(v) & 0xffffff);
    if (type === 'constant') return rgb(t.value);
    if (type === 'grass' && this.grass) {
      const temp = Math.min(Math.max(t.temperature ?? 0.5, 0), 1), rain = Math.min(Math.max(t.downfall ?? 1, 0), 1) * temp;
      const i = (Math.trunc((1 - rain) * 255) * 256 + Math.trunc((1 - temp) * 255)) * 4, g = this.grass; return (g[i] << 16) | (g[i + 1] << 8) | g[i + 2];
    }
    return t?.default !== undefined ? rgb(t.default) : -1;
  }
  /**
   * Minecraft.reloadResourcePacks: the resource packs in use laid over the game's resources again (the block atlas, the
   * pictures of the entities and of the interface, the strings, the colour maps), the loading overlay fading in over the
   * screen meanwhile; the screen is laid out again as it fades away
   */
  reloadResourcePacks(): Promise<void> {
    if (this.reloading) return this.reloading;
    const overlay = new LoadingOverlay(this.ui.canvas, this.options, true); this.loading = overlay;
    const run = async () => {
      await overlay.prepare();
      try { await this.applyResourcePacks((p) => overlay.setProgress(p)); } catch (e) { console.error('reloading the resources', e); }
      overlay.finish(() => this.ui.relayout());
    };
    return (this.reloading = run().finally(() => { this.reloading = null; }));
  }
  /** the game's post effects and shaders (post_effects.json from the setup) */
  private basePost: PostBundle | null = null;
  /**
   * ShaderManager: the post effects with the packs' effects and shaders in their places, and a pack's terrain shader (the
   * chunks drawn with it; the game's own drawing for the rest)
   */
  private applyShaders() {
    const r = this.renderer, base = this.basePost ?? { effects: {}, shaders: {}, includes: {} }, b = overrides()?.shaderBundle(base) ?? { ...base, fromPacks: [] };
    r.post?.dispose(); r.post = this.basePost || b.fromPacks.length ? new PostEffects(r.gl, b) : null;
    r.packShaders = b.fromPacks;
    // (the terrain's shaders: a pack's, or the game's with a pack's include)
    const touches = b.fromPacks.some((k) => k.startsWith('minecraft:core/terrain.') || k.startsWith('include:'));
    r.setTerrainShaders(touches ? { vs: b.shaders['minecraft:core/terrain.vsh'] ?? null, fs: b.shaders['minecraft:core/terrain.fsh'] ?? null, includes: b.includes } : null);
  }
  /** the game's equipment assets (as the setup kept them) */
  private baseEquipment: { assets: AssetsJson['equipment']; trims: AssetsJson['equipmentTrims'] } | null = null;
  /** EquipmentAssetManager: the game's equipment assets with the packs' in their places (a pack's file is the whole asset) */
  private useEquipment() {
    this.baseEquipment ??= { assets: this.assets.equipment ?? {}, trims: this.assets.equipmentTrims ?? {} };
    const p = overrides()?.equipment();
    this.assets.equipment = { ...this.baseEquipment.assets, ...(p?.assets ?? {}) };
    this.assets.equipmentTrims = { ...this.baseEquipment.trims, ...(p?.trims ?? {}) };
  }
  private async applyResourcePacks(progress: (p: number) => void) {
    useOverrides(new ResourceOverrides(this.resourcePacks.layers(), this.uiJson?.sources ?? {}));
    progress(0.1);
    // the block atlas (the layers of the faces follow its sprites' transparency), the sun and the moon
    const art = await this.packArt(); progress(0.4);
    // (the sprites in other places: the meshes made with the old ones cannot be shown meanwhile)
    const was = this.assets.atlas, moved = was.width !== art.info.width || was.height !== art.info.height || was.names.length !== art.info.names.length || art.info.x.some((x, i) => x !== was.x[i] || art.info.y[i] !== was.y[i]);
    this.useArt(this.assets, art); this.useEquipment(); this.applyShaders(); this.models.reset(); this.resetLooks?.();
    this.renderer.replaceAtlas(this.assets.atlas, art.atlas, art.anim); this.renderer.setCelestial(art.celestial);
    this.hand.setAtlas(art.atlas); this.icons.reload(art.atlas); this.guiEntity?.reloadTextures(art.atlas);
    // the pictures loaded as they are used (the entities', particles', paintings'...), the banners' patterns, the clouds, the skin, the colour maps
    this.renderer.clearTextures(); clearBannerImages();
    const [clouds, skin, grass, foliage, dry] = await Promise.all([tryImage(res('clouds.png')), tryImage(res('skin.png')), pixels(res('grass_colormap.png')), pixels(res('foliage_colormap.png')), pixels(res('dry_foliage_colormap.png'))]);
    this.renderer.setClouds(clouds); this.renderer.setSkin(skin);
    this.grass = grass; this.foliage = foliage; this.dry = dry;
    progress(0.6);
    // the interface: its sprites and pictures, the sheets of the font (for text in the world too), the strings, the splashes, the panorama
    const ui = this.uiAssets; await ui.reload('ui/', this.uiJson);
    ui.sheets.forEach((s, k) => this.renderer.provideTexture(fontSheet(k), s));
    if (ui.panorama.length === 6 && ui.panorama.every((i) => !!i)) this.renderer.setPanorama(ui.panorama);
    progress(0.9);
    // the sound events and their files (SoundManager)
    this.sounds.applyPacks();
    // the world's meshes made again (in the workers too)
    this.tints?.recolor(grass, foliage, dry);
    if (this.world && !this.world.disposed) this.world.updateResources(this.meshAssets(), grass, foliage, dry, moved);
    progress(1);
  }
  private status(t: string | null) { const s = $('status'); if (t === null) s.style.display = 'none'; else { s.style.display = 'block'; s.textContent = t; } }

  async init(opt: BootOptions) {
    // LoadingOverlay: the Mojang Studios screen while everything loads (a test start that goes straight into a world skips it)
    const overlay = opt.auto ? null : new LoadingOverlay($('ui') as HTMLCanvasElement, this.options);
    if (overlay) { this.loading = overlay; void overlay.start(); } else this.status('Loading assets...');
    // the bar: one step per file fetched below, and one for the world behind the title
    let steps = 0; const STEPS = 21, step = <T>(p: Promise<T>): Promise<T> => p.then((v) => { overlay?.setProgress(++steps / STEPS); return v; });
    const j = (f: string) => step(fetch(f).then((r) => { if (!r.ok) throw new Error(`${f} is missing. Run "npm run setup" first.`); return r.json(); }));
    // the resource packs: the game's built-in ones and the player's, those of the options put in use
    // (Options.loadSelectedResourcePacks), their files over the game's from here on
    const uiJson = (this.uiJson = await j('ui/ui.json').catch((e) => { this.loading = null; overlay?.finish(); throw e; }));
    const pv = uiJson?.version?.pack_version; if (typeof pv?.resource_major === 'number') setResourceFormat(pv.resource_major, typeof pv.resource_minor === 'number' ? pv.resource_minor : 0);
    this.resourcePacks.tr = (k) => (this.uiAssets ? this.uiAssets.tr(k) : k);
    await this.resourcePacks.load().catch((e) => console.warn('resource packs', e));
    this.options.loadSelectedResourcePacks(this.resourcePacks);
    useOverrides(new ResourceOverrides(this.resourcePacks.layers(), uiJson?.sources ?? {}));
    const [blocksJ, statesJ, assets, worldgen, atlasImg, animImg, celestial, cloudsImg, grass, foliage, dry, uiAssets] = await Promise.all([
      j('blocks.json'), j('states.json'), j('assets.json'), j('worldgen.json'), step(loadImage('atlas.png')), step(tryImage('anim.png')), step(tryImage('celestial.png')), step(tryImage(res('clouds.png'))),
      step(pixels(res('grass_colormap.png'))), step(pixels(res('foliage_colormap.png'))), step(pixels(res('dry_foliage_colormap.png'))), step(UiAssets.load('ui/', uiJson)),
    ]).catch((e) => { this.loading = null; overlay?.finish(); throw e; });
    // (the block atlas with the packs' sprites in their cells, before anything is made of it)
    this.baseArt = { info: { ...assets.atlas }, atlas: atlasImg, anim: animImg, celestial };
    this.baseModels = { models: assets.models, blockstates: assets.blockstates, items: assets.items };
    this.grass = grass;
    const art = await this.packArt(); this.useArt(assets, art);
    this.blocks = new Blocks(blocksJ); this.info = new StateInfo(statesJ); this.assets = assets; this.worldgen = worldgen; this.useEquipment();
    this.grass = grass; this.foliage = foliage; this.dry = dry; this.uiAssets = uiAssets;
    this.models = new StateModels(this.blocks, assets);
    this.motion = this.blocks.stateSet(worldgen.blockTags['minecraft:blocks_motion_in_heightmap'] ?? []);
    const canvas = (this.canvas = $('c') as HTMLCanvasElement);
    this.renderer = new Renderer(canvas, assets.atlas, art.atlas, art.anim, art.celestial);
    // the sheets of the fonts, for text in the world (and those of the glyphs drawn as they are needed, again when they change)
    uiAssets.sheets.forEach((s, k) => this.renderer.provideTexture(fontSheet(k), s));
    uiAssets.onSheet = (k, img) => this.renderer.provideTexture(fontSheet(k), img);
    // (the pages of the unicode font become textures of the world's text as they arrive)
    if (uiAssets.unifont) uiAssets.unifont.onPage = (name, img) => this.renderer.provideTexture(name, img);
    // (the language of the options, over English)
    if (this.options.language !== 'en_us') await uiAssets.setLanguage(this.options.language);
    this.renderer.setClouds(cloudsImg);
    this.renderer.setSkin(await step(tryImage(res('skin.png'))));
    const post = await step(fetch('post_effects.json').then((r) => (r.ok ? r.json() : null)).catch(() => null));
    this.basePost = post; this.applyShaders();
    this.itemData = new ItemData(await step(fetch('itemdata.json').then((r) => (r.ok ? r.json() : null)).catch(() => null)));
    this.itemUse = new ItemUse(this);
    await loadAttributes();
    // (the game's feature packs, the experiments of new worlds)
    await loadFeaturePacks();
    this.survival = new Survival(this, (await step(fetch('gamedata.json').then((r) => (r.ok ? r.json() : null)).catch(() => null))) ?? { itemTags: {}, loot: {}, predicates: {}, recipes: {} });
    // (the mob variant registries, the world's data packs' laid over the game's)
    useVariants(() => ((this.survival.gameData as { variants?: Record<string, Record<string, any>> }).variants ??= {}));
    this.entityModels = new ModelSet((await step(fetch('models.json').then((r) => (r.ok ? r.json() : null)).catch(() => null))) ?? {});
    setAnimations(await step(fetch('animations.json').then((r) => (r.ok ? r.json() : null)).catch(() => null)));
    this.particleDefs = (await step(fetch('particles.json').then((r) => (r.ok ? r.json() : null)).catch(() => null))) ?? {};
    this.special = new SpecialBlocks(this.blocks, this.info, this.entityModels, {
      getState: (x, y, z) => this.world.getState(x, y, z), getLight: (x, y, z) => this.world.getLight(x, y, z), special: (cx, cz) => this.world.get(cx, cz)?.special ?? null,
    });
    this.hand = new Hand(assets, this.models, this.itemData, art.atlas);
    this.icons = new Icons(assets, this.models, art.atlas);
    // the needles of compasses and clocks, as the player sees them (in hand, in the inventory)
    this.needles = new Needles(assets, () => ({
      gameTime: this.gameTime, dim: this.dim, spawn: this.worldSpawn, lastDeath: this.survival?.lastDeath ?? null,
      sunAngle: () => (this.env ? (this.env.get('visual/sun_angle', 1) as number) : 0), moonPhase: () => (this.env ? Math.max(0, MOON_PHASES.indexOf(this.env.get('visual/moon_phase', 1))) : 0),
    }));
    setNeedleLook((s) => (this.player ? this.needles.variant(s as import('../game/items').ItemStack, { x: this.player.x, y: this.player.y, z: this.player.z, yaw: this.player.yaw, local: true }) : -1));
    this.advancements.onToast = (n) => this.toasts.add(new AdvancementToast(this, n));
    this.recipeBook.onToast = (d) => RecipeToast.addOrUpdate(this, d);
    // StoredNumberAccess: the one number at a path of a command storage
    this.advancements.storageNumber = (id, p) => {
      try { const tags = NbtPath.parse(p, 0).path.get(this.commandStorage.get(id.includes(':') ? id : 'minecraft:' + id)); return tags.length === 1 && isNumeric(tags[0]) ? doubleValue(tags[0]) : null; }
      catch { return null; }
    };
    this.recipeBook.onUpdate = () => (this.ui.screen as { recipesUpdated?(): void } | null)?.recipesUpdated?.();
    this.guiEntity = new GuiEntity(art.atlas);
    this.hand.special = this.icons.special = (id, st) => this.special.itemParts(id, st);
    // banner patterns: Sheets.getBannerSprite (the pattern's asset id) in the dye's texture colour, worked out once per list
    const patternTexs = new WeakMap<object, BannerTex[]>();
    this.special.patternTex = (layers) => {
      let r = patternTexs.get(layers); if (r) return r;
      const defs = this.survival.gameData.bannerPatterns ?? {};
      r = layers.filter((l) => defs[l.pattern]).map((l) => ({ tex: defs[l.pattern].asset, color: DYE[l.color] ?? 0xffffff }));
      patternTexs.set(layers, r); return r;
    };
    this.special.bannerAt = (x, y, z) => { const p = this.survival.blockEntities.get(x, y, z)?.patterns; return p?.length ? this.special.patternTex!(p) : null; };
    // SkullBlockRenderer and PlayerHeadSpecialRenderer: a player head in the skin of its profile
    this.special.skullAt = (x, y, z) => { const p = this.profileSkins.ofSnbt(this.survival.blockEntities.get(x, y, z)?.profile); return p ? this.profileSkins.look(p)?.tex ?? null : null; };
    this.special.skullTex = (snbt) => this.profileSkins.look(this.profileSkins.ofSnbt(snbt))?.tex ?? '';
    headSkin.of = this.special.skullTex;
    this.special.potAt = (x, y, z, partial) => this.archaeology.potAt(x, y, z, partial);
    this.special.conduitAt = (x, y, z) => { const e = this.survival.blockEntities.get(x, y, z); return e?.type === 'conduit' ? this.conduits.view(e) : null; };
    this.special.potTex = (st) => this.archaeology.potSides(st as ItemStack | null).map((i) => this.archaeology.sideTexture(i));
    this.ui = new UiManager($('ui') as HTMLCanvasElement, uiAssets);
    this.ui.narrate = (t, now) => { if (now) this.narrator.saySystemNow(t); else this.narrator.saySystem(t); };
    this.hud = new Hud(this);
    await step(this.sounds.load()); uiSound.click = () => this.sounds.play('ui.button.click', 0.25, 1);
    // ToastManager.initializeMusicToast, and MusicManager telling it of the songs
    this.toasts.setMusicToastState(this.options.musicToast);
    this.sounds.onMusicToast = (show) => { if (show) this.toasts.showNowPlaying(); else this.toasts.hideNowPlaying(); };
    if (uiAssets.panorama.length === 6 && uiAssets.panorama.every((i) => !!i)) this.renderer.setPanorama(uiAssets.panorama);
    this.chatHud = new Chat(this);
    this.ui.hud = (g, partial) => { if (this.mode === 'play' && this.ready) this.hud.render(g, partial); };
    // DebugScreenOverlay: hidden with the rest of the interface unless a screen is open
    // (Gui.extractRenderState: not behind the debug options, which draw it blurred themselves; DebugScreenOverlay: on any
    // screen once the game is loaded, unless the interface is hidden over the world)
    this.ui.overlay = (g) => { if (!(this.ui.screen instanceof DebugOptionsScreen) && (this.mode !== 'play' || !this.options.hideGui || this.ui.screen)) this.debugOverlay.render(g); else this.debugOverlay.clearColumns(); };
    // Gui.extractRenderState: the toasts over everything, then the loading overlay while it fades
    // (Gui.extractRenderState: the autosave indicator over the screen, under the toasts, while a world is drawn)
    this.ui.top = (g) => { if (this.mode === 'play' && this.ready) this.hud.savingIndicator(g, this.partialTick); this.toasts.render(g); const l = this.loading; if (l) { l.draw(g.ctx, g.width, g.height); if (l.done) this.loading = null; } };
    this.controls = new Controls(this, canvas); this.controls.fakeLock = !!opt.nolock;
    this.debugKeys = new DebugKeys(this);
    // Gui.setScreen: a screen takes the mouse and lets go of every key; without one the game grabs the mouse again
    this.ui.onScreenChange = (s) => {
      this.applyBlur();
      if (s) { if (!s.holdsPointer) this.controls.releaseMouse(); this.options.keys.releaseAll(); }
      else if (this.mode === 'play') { this.options.keys.restoreToggleStatesOnScreenClosed(); this.controls.grabMouse(); }
    };
    if (opt.renderDist) this.options.renderDistance = opt.renderDist;
    this.applyOptions();
    for (const ev of ['keydown', 'mousedown', 'mousemove', 'wheel', 'drop', 'touchstart']) addEventListener(ev, () => { this.lastInput = performance.now(); }, { capture: true, passive: true });
    addEventListener('beforeunload', () => this.saveNow());
    setInterval(() => this.saveNow(), 5000);
    this.status(null);
    // title backdrop: the real panorama when the launcher assets were provided, else a live view of a world
    let bg: SaveInfo | undefined;
    if (opt.seed !== null) bg = this.saves.list.find((s) => s.seed === opt.seed && !s.hidden) ?? this.saves.create('World ' + opt.seed, opt.seed);
    else if (!this.renderer.hasPanorama) bg = this.saves.visible()[0] ?? this.saves.list.find((s) => s.hidden) ?? this.saves.create('Title', '12345', true);
    if (bg && opt.fresh) await Store.destroy(bg.id);
    if (bg && (!this.renderer.hasPanorama || opt.auto)) await this.openWorld(bg, false);
    overlay?.finish();
    // (the mods start with the game: their commands and handlers are there before any world opens)
    try { await this.mods.startAll(); } catch (e) { console.warn('mods', e); }
    this.ui.open(new TitleScreen(this));
    if (bg && opt.auto) void this.play(bg);
    this.last = performance.now(); this.fpsT = this.last;
    requestAnimationFrame((t) => this.frame(t));
  }
  applyOptions() {
    const o = this.options;
    if (this.world) this.world.renderDist = o.renderDistance;
    this.renderer.renderDist = o.renderDistance; this.renderer.gamma = o.gamma; this.ui.guiScaleOption = o.guiScale; this.ui.allowCursorChanges = o.allowCursorChanges;
    this.uiAssets.forceUnicode = o.forceUnicodeFont; this.uiAssets.jpVariants = o.japaneseGlyphVariants;
    this.sounds.volumes = o.soundVolumes; this.sounds.musicFrequency = o.musicFrequency === 'FREQUENT' || o.musicFrequency === 'CONSTANT' ? o.musicFrequency : 'DEFAULT'; this.sounds.refreshVolumes();
    this.sounds.directional = o.directionalAudio;
    glintSettings.speed = o.glintSpeed; glintSettings.strength = o.glintStrength; this.renderer.highContrastOutline = o.highContrastBlockOutline;
    this.applyBlur();
    this.applyVideo();
    o.save();
  }
  /** the video settings: what of the game follows them (the meshes are built again when what they follow changed) */
  applyVideo() {
    const o = this.options;
    shadowSettings.on = o.entityShadows;
    this.renderer.cloudStatus = o.cloudStatus; this.renderer.cloudRange = o.cloudRange; if (this.renderer.clouds) this.renderer.clouds.range = o.cloudRange;
    this.renderer.chunkFade = o.chunkSectionFadeInTime; this.renderer.mipLevels = o.mipmapLevels; this.renderer.atlas?.setMipLevels(o.mipmapLevels);
    this.renderer.textureFiltering = o.textureFiltering; this.renderer.maxAnisotropy = 1 << o.maxAnisotropyBit; this.renderer.improvedFog = o.improvedFog;
    if (this.effects) this.effects.particleStatus = o.particles;
    if (this.tints) this.tints.blend = o.biomeBlendRadius;
    if (this.world && !this.world.disposed) this.world.setMeshOptions(this.meshOptions());
    // (the integrated server's simulation distance: a server's own comes with its packets)
    if (!this.remote) this.simulationDistance = o.simulationDistance;
  }
  private meshOptions() { const o = this.options; return { ao: o.ao, cutoutLeaves: o.cutoutLeaves, blend: o.biomeBlendRadius }; }
  /** GameRenderer.processBlurEffect: the world behind a menu that pauses it is blurred as much as the blur option says */
  private applyBlur() {
    if (!this.canvas) return;
    const s = this.ui?.screen, blur = this.options.menuBackgroundBlurriness;
    this.canvas.style.filter = s && s.backdrop === 'world' && s.pauses && !s.inGameUi && blur > 0 ? `blur(${blur * 0.8}px)` : '';
  }

  // ---------------- world lifecycle
  async openWorld(save: SaveInfo, play: boolean, remote: RemoteSession | null = null) {
    // (the world kept loaded since it was left: as the server starting again, the load tag runs at the first tick)
    if (!remote && !this.remote && this.save_ && this.save_.id === save.id) { if (play) { this.mode = 'play'; this.postReload = true; } return; }
    await this.closeWorld();
    const seed = parseSeed(save.seed);
    this.spawned = false; this.ready = false; this.hit = null; this.worldSpawn = null; this.hasWorldIcon = false;
    this.rules = defaultRules(); this.fireSpreadRadius = 128; this.randomTickSpeed = 3; this.netherPortalDelay = 80; this.netherPortalCreativeDelay = 0;
    // (a server's world keeps nothing here: its store is never opened, so it stays in memory)
    const store = new Store(save.id); if (!remote) await store.open();
    const saved = remote ? null : await store.getMeta<any>('player');
    // a server's world: whatever world of its own comes next is read anew
    if (remote) { this.scoreboardId = null; this.bordersId = null; this.advancements.saveId = null; }
    // another world: the data of the last one's packs goes (its own are read once it is there)
    if (!remote && this.scoreboardId !== save.id) resetPackData(this);
    // PlayerAdvancements: kept across trips between the dimensions of a world, read again for another world
    if (!remote && this.advancements.saveId !== save.id) await this.advancements.load(store, save.id);
    // the scoreboard belongs to the world, whichever dimension the player is in
    const newServer = !remote && this.scoreboardId !== save.id;
    if (newServer) {
      this.scoreboard.load(await store.getMeta<unknown>('scoreboard')); this.commandStorage.load(await store.getMeta<unknown>('storage')); this.customBars.load(await store.getMeta<unknown>('bossbars')); this.stopwatches.load(await store.getMeta<unknown>('stopwatches'));
      // the scheduled functions (the world's data packs are read once the world is there)
      this.schedule.load(await store.getMeta<unknown>('schedule'));
      this.functionLib = null;
      this.scoreboardId = save.id;
    }
    // the world borders, one for each dimension
    if (!remote && this.bordersId !== save.id) {
      this.borders.clear(); const saved = await store.getMeta<Record<string, unknown>>('borders');
      if (saved && typeof saved === 'object') for (const [k, v] of Object.entries(saved)) if (v && typeof v === 'object') this.borders.set(k, new WorldBorder(v as never));
      this.bordersId = save.id;
    }
    // the world's data packs (read once for a world, before its generator starts: their world generation goes into it,
    // their dimensions among it)
    if (newServer) {
      const pending = this.pendingPacks; this.pendingPacks = null;
      try {
        if (pending?.saveId === save.id) await pending.packs.copyTo(store);
        await this.datapacks.open(store);
        // (the templates the world saved: StructureTemplateManager's generated folder; those of its packs)
        await this.templates.open(store);
        this.templates.reload(this.datapacks.structureFiles());
        this.gameTests.reset();
        resetWorldgen(this.worldgen as unknown as Record<string, any>);
        const wg = this.datapacks.worldgen(), errors = [...wg.errors];
        this.worldgenOverlay = worldgenOverlay(this.worldgen, wg, errors, (files) => packBlockTags(this, files, errors));
        useWorldgen(this.worldgen as unknown as Record<string, any>, this.worldgenOverlay);
        for (const e of errors) console.warn(e);
      } catch (e) { console.warn('data packs', e); this.worldgenOverlay = null; }
    }
    // the dimension the player was in, or the one a portal is taking them to; its chunks are kept under their own keys
    const travel = remote ? null : this.travel; this.travel = null;
    const dim = remote ? remote.dimension : travel?.dim ?? (typeof saved?.dim === 'string' && (saved.dim === OVERWORLD || this.worldgen.dims?.[saved.dim]) ? saved.dim : OVERWORLD);
    this.dim = dim; store.prefix = dimPrefix(dim); borderCtx.wb = this.borderOf(dim);
    const dimSaved = remote ? null : await store.getMeta<any>('dim:' + dim);
    // one worker per processor core, less two: this thread needs one for itself to keep the frames even, and the
    // browser draws on another. (The workers no longer stand idle between jobs, so fewer of them do more than before.)
    const nW = Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 2));
    const world = new World(this.blocks, this.info, this.renderer, store, seed.toString(), { grass: this.grass, foliage: this.foliage, dry: this.dry, meshOptions: this.meshOptions(), assets: this.openMeshAssets(), alpha: this.assets.atlas.alpha, worldgenOverlay: this.worldgenOverlay, templateFiles: this.templates.files(), dim, dimType: this.dimType(dim), worldGen: save.worldGen, settled: remote ? undefined : (await store.getMeta<[string, number[]][]>('settled:' + dim).catch(() => undefined)) ?? undefined }, nW);
    world.remote = !!remote;
    world.onError = (m) => console.error(m);
    world.renderDist = this.options.renderDistance;
    // nether portal blocks are counted as they come and go (PoiManager): the trips look for them
    {
      const watch = new Uint8Array(this.info.count), pb = this.blocks.has('nether_portal') ? this.blocks.block('nether_portal') : -1;
      if (pb >= 0) watch.fill(1, this.blocks.base[pb], this.blocks.base[pb] + this.blocks.count(pb));
      world.watch = watch; world.onWatch = (x, y, z, _old, s) => this.portals.changed(x, y, z, watch[s] === 1);
    }
    this.portals.load(null); this.portals.loadArrivals(null); this.endFight.load(null, []); this.trials.load(null); this.vibes.clear(); this.sculk.clear(); this.sculk.loadTracker(undefined); this.seed = seed;
    while (world.ready < nW) await new Promise((r) => setTimeout(r, 30));
    this.store = store; this.world = world;
    this.player = new Player(world, this.blocks, this.info, this.worldgen.blockTags);
    this.mobs = new Mobs(this); this.sounds.hostile = new Set(Object.values(this.mobs.defs).filter((d) => d.monster).map((d) => d.type)); this.raids = new Raids(this); this.mobCracks.clear(); this.elderGhosts.length = 0; this.projectiles = new Projectiles(this); this.itemFrames = new ItemFrames(this); this.paintings = new Paintings(this); this.displays = new Displays(this); this.cushions = new Cushions(this);
    this.signs ??= new Signs(this);
    // Level.getEntityCollisions: the shulkers and the boats are solid to whatever moves (Shulker and AbstractBoat.canBeCollidedWith);
    // a happy ghast to some (HappyGhast.canBeCollidedWith: a player above it, everything while it keeps still)
    this.info.entityBoxes = (r, out, mover, moverY) => {
      const meets = (q: number[]) => r[0] - 1e-7 < q[3] && r[3] + 1e-7 > q[0] && r[1] - 1e-7 < q[4] && r[4] + 1e-7 > q[1] && r[2] - 1e-7 < q[5] && r[5] + 1e-7 > q[2];
      for (const sh of this.mobs.shulkers()) {
        if (!sh.alive) continue;
        const q = sh.box();
        if (meets(q)) out.push(q[0], q[1], q[2], q[3], q[4], q[5]);
      }
      for (const hg of this.mobs.happyGhasts()) {
        const q = hg.box();
        if (meets(q) && hg.solidTo(mover ?? null, moverY ?? 0)) out.push(q[0], q[1], q[2], q[3], q[4], q[5]);
      }
      this.boats?.boats.collisionBoxes(r, out);
    };
    this.sleep = new Sleep(this);
    this.player.effect = (id) => this.survival.effects.amp(id);
    // LivingEntity.canGlideUsing: a glider worn where it is worn (the chest) that its next damage will not break
    this.player.canGlideWith = () => {
      const st = this.survival.inv.items[38]; if (!st || this.itemData.get(st.id, 'glider') === undefined) return false;
      if (this.itemData.get(st.id, 'equippable')?.slot !== 'chest') return false;
      return !this.survival.items.damageable(st) || (st.damage ?? 0) < this.survival.items.maxDamage(st.id) - 1;
    };
    this.player.onGlideWear = () => this.survival.damageSlot(38, 1);
    this.player.onGlide = () => { const p = this.player; this.vibes.post('elytra_glide', p.x, p.y, p.z, this.mobs.player); };
    // Entity.doWaterSplashEffect (Player: its own splash sounds), and the bounce off a block (ShelfMushroomBlock.bounceOn)
    {
      const sb = this.blocks.stateBlock, endPortal = this.blocks.block('end_portal'), gateway = this.blocks.block('end_gateway'), nether = this.blocks.block('nether_portal');
      this.player.portalEndsFall = (s) => sb[s] === endPortal || sb[s] === gateway || (sb[s] === nether && this.netherPortalDelay === 0);
    }
    this.player.onSplash = (surface) => { const p = this.player; splashEffect(this, p.x, p.y, p.z, p.vx, p.vy, p.vz, 0.6, 0.2, 'entity.player.splash', 'entity.player.splash.high_speed', this.mobs.player, surface); };
    this.player.onBounce = (effect, x, y, z) => { const p = this.player; bounceOn(this, effect, x, y, z, true); this.vibes.post('bounce', p.x, p.y, p.z, this.mobs.player); };
    this.player.leatherBoots = () => this.survival.inv.items[36]?.id === 'leather_boots';
    this.player.scoping = () => this.options.cameraType === 0 && this.survival.scoping;
    this.player.fovEffectScale = () => this.options.fovEffectScale;
    // LivingEntity.handleFallFlyingCollisions: the fall sound and fly_into_wall damage
    this.player.onFlyIntoWall = (dmg) => { const p = this.player; this.sounds.play(Math.trunc(dmg) > 4 ? 'entity.player.big_fall' : 'entity.player.small_fall', 1, 1, [p.x, p.y, p.z]); this.survival.hurt('fly_into_wall', dmg); };
    this.player.riding = () => !!this.player.vehicle;
    this.player.effectSpeed = () => this.survival.effects.speedFactor();
    this.player.attribute = (t, b) => this.survival.attribute(t, b);
    this.player.onStep = (st, support) => {
      const p = this.player;
      // (GameEvent.SWIM and STEP: the step with the block it is on, which wool and carpets dampen)
      if (st < 0) { this.sounds.play('entity.player.swim', 0.35, 1 + (Math.random() - Math.random()) * 0.4, [p.x, p.y, p.z]); this.vibes.post('swim', p.x, p.y, p.z, this.mobs.player); return; }
      const t = this.info.soundTypes[this.info.blockData.get(this.blocks.name(st))?.sound ?? 0]; if (t) this.sounds.play(t[3], t[0] * 0.15, t[1], [p.x, p.y, p.z]);
      this.vibes.post('step', p.x, p.y, p.z, this.mobs.player, support);
    };
    this.sim = this.createSim(world, seed);
    this.carts = new CartGame(this); this.mounts = new Mounts(this); this.boats = new BoatGame(this); this.fishing = new Fishing(this);
    this.hand.castIn = (h) => this.fishing.castIn(h);
    // the maps of the world (kept apart from the dimensions); explorer maps from chests and cartographers
    this.maps = new Maps(this); this.maps.load(await store.getMeta<any>('maps'));
    this.hand.mapLook = (id) => this.maps.look(id); this.hand.mapText ??= new WorldText(this.uiAssets);
    this.weather = new Weather(this);
    this.sim.redstone.rodSparks = (x, y, z, axis) => this.weather.sparks(x, y, z, axis, 10, 19);
    this.placement = new Placement(this.blocks, this.info, { getState: (x, y, z) => world.getState(x, y, z), setState: (x, y, z, st) => world.setState(x, y, z, st), rawLight: (x, y, z) => { const l = world.getLight(x, y, z); return l < 0 ? 15 : Math.max(l >> 4, l & 15); } }, this.worldgen.blockTags, this.sim.rules, this.sim.shapes);
    this.placement.heartState = (s, x, y, z) => this.hearts.updateState(s, x, y, z);
    this.placement.powerState = (s, x, y, z) => this.sim.redstone.placementState(s, x, y, z);
    {
      const tints = (this.tints = new Tints(this.blocks, world.biomeNames, this.worldgen.biomes, this.grass, this.foliage, this.dry));
      this.effects = new Effects(this.blocks, this.info, this.models, tints, world, (x, y, z) => this.biomeIndexAt(x, y, z));
      this.effects.particleDefs = this.particleDefs;
      this.pickups.clear();
      this.applyVideo();
      this.effects.onDrip = (x, y, z) => this.sounds.play('block.beehive.drip', 0.3 + Math.random() * 0.7, 1, [x, y, z]);
      this.effects.gasReach = (x, sy, z, px, py, pz) => this.geysers.canReach(x, sy, z, px, py, pz);
      this.effects.onDripstoneDrip = (x, y, z, lava) => this.sounds.play(lava ? 'block.pointed_dripstone.drip_lava' : 'block.pointed_dripstone.drip_water', 0.3 + Math.random() * 0.7, 1, [x, y, z]);
      this.effects.onBubblePop = (x, y, z) => this.sounds.play('block.bubble_column.bubble_pop', 1, 1, [x, y, z]);
      this.hand.reset(); this.missTime = 0; this.rightClickDelay = 0; this.destroyDelay = 0; this.options.keys.releaseAll(); this.options.keys.resetToggleKeys();
      // (a server's chat goes on: what it said while the world opened, the player joining, stays; Hud.onDisconnected clears it)
      this.options.cameraType = 0; if (!remote) this.chatHud.clear(false); this.cursor.stack = null;
    }
    {
      // render and light classes of block states, filled in on demand
      const info = this.info, models = this.models, look = new Int32Array(info.count), light = new Int32Array(info.count), keys = new Map<string, number>();
      this.resetLooks = () => { look.fill(0); keys.clear(); };
      world.lookOf = (s) => {
        let k = look[s];
        if (k === 0) {
          // redstone wire shows its power through its tint, not through its model
          const key = models.renderKey(s) + '|' + info.fluid[s] + '|' + (info.flags[s] & (F.INVISIBLE | F.OFFSET)) + '|' + (this.blocks.get(s, 'power') ?? '');
          k = keys.get(key) ?? keys.size + 1; keys.set(key, k); look[s] = k;
        }
        return k;
      };
      world.lightOf = (s) => {
        let k = light[s];
        if (k === 0) { let faces = 0; for (let d = 0; d < 6; d++) faces |= info.lightFaceFull[s * 6 + d] << d; k = light[s] = 1 + info.opacity[s] + info.emission[s] * 16 + faces * 256 + ((info.flags[s] & F.SKY_DOWN) !== 0 ? 16384 : 0); }
        return k;
      };
    }
    this.env = new Env({ ...this.worldgen, dimension: this.dimType(dim) }, world.biomeNames);
    this.survival.attach(); this.survival.mode = save.mode ?? 'creative';
    if (saved) {
      this.player.setPos(saved.x, saved.y, saved.z); this.player.yaw = saved.yaw; this.player.pitch = saved.pitch; this.dayTime = saved.dayTime ?? 1000; this.dayPartial = saved.dayPartial ?? 0; this.dayRate = saved.dayRate ?? 1; this.endClock = { total: 0, partial: 0, rate: 1, paused: false, ...(saved.endClock ?? {}) }; this.player.flying = !!saved.flying;
      // saves from before the inventory existed only have a hotbar
      if (saved.survival) this.survival.load(saved.survival); else { this.survival.inv.load(saved.hotbar); this.slot = saved.slot ?? 0; this.survival.setMode(this.survival.mode); }
      // what lives in the dimension: its mobs, arrows and tnt, dropped items and orbs (older saves kept the overworld's with the player)
      const here = dimSaved ?? (dim === (saved.dim ?? OVERWORLD) ? { mobs: saved.mobs, projectiles: saved.projectiles, items: saved.survival?.items, orbs: saved.survival?.orbs } : {});
      this.raids.load(here.raids); this.mobs.load(here.mobs); this.boats.load(here.boats); this.projectiles.load(here.projectiles); this.itemFrames.load(here.frames); this.paintings.load(here.paintings); this.displays.load(here.displays, (d, nbt) => { const t = fromJson(nbt); if (t?.t !== 'compound') return; const u = uuidOfTag(t.v.get('UUID')); if (u) d.data.uuid = u; loadEntityData(this, this.cmdEntities.display(d), t); }); this.cushions.load(here.cushions, (c, nbt) => { const t = fromJson(nbt); if (t?.t !== 'compound') return; const u = uuidOfTag(t.v.get('UUID')); if (u) c.data.uuid = u; loadEntityData(this, this.cmdEntities.cushion(c), t); }); this.trials.load(here.ominousItems);
      this.survival.entities.load(here.items); this.survival.orbs.load(here.orbs);
      // (saves from before the crystals were entities hold their spawn data)
      this.portals.load(here.portals); this.portals.loadArrivals(here.arrivals); this.endFight.load(here.fight, Array.isArray(here.crystals) ? here.crystals : []);
      // ForcedChunksSavedData: the chunks /forceload keeps in this dimension
      if (Array.isArray(here.forced)) for (const k of here.forced) if (typeof k === 'string') { const [cx, cz] = k.split(',').map(Number); if (Number.isInteger(cx) && Number.isInteger(cz)) world.setForced(cx, cz, true); }
      if (travel) { this.player.setPos(travel.x, travel.y, travel.z); this.player.yaw = travel.yaw; this.player.pitch = travel.pitch; this.player.vx = travel.vx; this.player.vy = travel.vy; this.player.vz = travel.vz; }
      if (saved.trader) this.mobs.traderData = { delay: saved.trader.delay ?? 24000, chance: saved.trader.chance ?? 25, tick: saved.trader.tick ?? 1200 };
      this.sleep.load(saved.sleep); this.seenCredits = !!saved.seenCredits;
      this.worldSpawn = saved.spawn ?? null; this.spawned = true;
      if (saved.rules && typeof saved.rules === 'object') { const r = this.rules as Record<string, unknown>; for (const k of Object.keys(r)) if (typeof saved.rules[k] === typeof r[k]) r[k] = saved.rules[k]; }
      if (typeof saved.tickSpeed === 'number') this.randomTickSpeed = saved.tickSpeed;
      if (typeof saved.fireRadius === 'number') this.fireSpreadRadius = saved.fireRadius;
      if (typeof saved.portalDelay === 'number') this.netherPortalDelay = saved.portalDelay;
      if (typeof saved.portalCreativeDelay === 'number') this.netherPortalCreativeDelay = saved.portalCreativeDelay;
      this.weather.load(saved.weather);
      // a portal still has to find or build the way out on the other side: the player waits until the chunks there are in
      if (travel?.portal || travel?.end || travel?.spawnTop) { this.spawned = false; this.portals.arrive(travel); }
      else if (travel?.respawn) {
        if (!this.sleep.respawnAtBed()) this.survival.toWorldSpawn();
        // (a hardcore world's respawn makes a spectator: handleClientCommand(PERFORM_RESPAWN))
        if (save.hardcore && travel.died) { this.survival.setMode('spectator'); save.mode = 'spectator'; this.saves.persist(); this.rules.spectatorsGenerateChunks = false; }
      }
    } else if (remote) {
      // a server's world: the server says where the player is, and in what state (until then the terrain screen waits)
      this.dayTime = 1000; this.dayPartial = 0; this.dayRate = 1; this.endClock = { total: 0, partial: 0, rate: 1, paused: false }; this.slot = 0;
      this.survival.mode = remote.mode; this.survival.setMode(remote.mode);
      this.player.setPos(0.5, 320, 0.5);
      remote.mapBiomes(world.biomeNames);
      // (what leaves with a chunk the server forgets: only what the game keeps of its blocks)
      world.onUnload = (c) => { this.sim.dropChunk(c.cx, c.cz); };
    } else {
      this.dayTime = 1000; this.dayPartial = 0; this.dayRate = 1; this.endClock = { total: 0, partial: 0, rate: 1, paused: false }; this.slot = 0; this.survival.setMode(this.survival.mode);
      // the game rules the creation screen set (WorldCreationUiState.getGameRules)
      if (save.initialRules) for (const [k, v] of Object.entries(save.initialRules)) if (RULE_BY_ID.has(k) && typeof v === typeof RULE_BY_ID.get(k)!.def) setRule(this, k, v);
      if (dim === OVERWORLD && this.isDebugLevel(OVERWORLD, save)) {
        // MinecraftServer.setInitialSpawn and setupDebugLevel (26.4): a Debug Mode world's spawn is at 0, 80, 0, its
        // difficulty normal and locked, its weather, time, wandering traders and TNT standing (at noon), its player a spectator
        this.worldSpawn = [0, 80, 0]; this.player.setPos(0.5, 80, 0.5); this.spawned = true;
        save.difficulty = 2; save.difficultyLocked = true; this.saves.persist();
        setRule(this, 'advance_weather', false); setRule(this, 'advance_time', false); setRule(this, 'spawn_wandering_traders', false); setRule(this, 'tnt_explodes', false);
        this.dayTime = 6000;
        this.survival.setMode('spectator');
      } else { this.player.setPos(8.5, 200, 8.5); void this.findWorldSpawn(save.bonusChest === true); }
    }
    this.remote = remote;
    this.save_ = save;
    // the world's data packs and their functions (the load tag runs at the first tick)
    if (newServer) {
      const pv = this.uiAssets.version?.pack_version; if (typeof pv?.data_major === 'number') setDataFormat(pv.data_major, typeof pv.data_minor === 'number' ? pv.data_minor : 0);
      try {
        await this.reloadData(true);
        // (LevelSummary.isExperimental: what the world list says of it)
        const exp = isExperimental(this.datapacks.features); if (!!save.experimental !== exp) { save.experimental = exp || undefined; this.saves.persist(); }
        this.sim.redstoneExperiments = this.datapacks.features.includes('minecraft:redstone_experiments');
      } catch (e) { console.warn('data packs', e); }
    }
    this.mode = play ? 'play' : 'title';
  }
  async closeWorld() {
    if (!this.save_) return;
    if (this.modsInWorld) { this.modsInWorld = false; this.mods.emit('worldUnload', { dimension: this.dim }); }
    // (a server's world: the connection ends, nothing is saved)
    const remote = this.remote; this.remote = null;
    if (remote && !this.keepRemote) remote.end('Disconnected');
    else {
      this.saveNow();
      for (let i = 0; i < 40 && this.world.pendingSaves() > 0; i++) await this.world.flush(256);
      await this.templates.flush();
    }
    this.world.dispose(); this.store.close(); this.save_ = null; this.ready = false;
    this.sounds.stopAll(); this.ambience?.dispose(); this.carts?.clear(); this.boats?.clear(); this.fishing?.clear(); this.weather?.clear();
    // Tutorial.tick without a level: the step stops
    this.tutorial.stop();
  }
  /** enter a world from the menus */
  async play(save: SaveInfo) {
    this.ui.open(new LoadingScreen(this));
    // a new server: twenty ticks a second, not frozen, no profiler
    this.tickRate = new TickRate(); this.extraTicks = 0; this.profiling = null;
    // ServerTickRateManager.finishTickSprint: the report, from the server, to the operators
    this.tickRate.onReport = (tps, ms) => { if (this.rules.sendCommandFeedback && this.cheats) this.chat(inStyle('§7§o', this.uiAssets.tr('chat.type.admin', 'Server', this.uiAssets.tr('commands.tick.sprint.report', tps, ms)))); };
    // the click that starts the world also locks the pointer, so the game has it when the world is there
    this.controls.preGrab();
    await this.openWorld(save, true);
    // (MinecraftServer.createLevels, 26.4: a debug world starts frozen, every time it is opened)
    if (this.isDebugLevel(OVERWORLD, save)) this.tickRate.frozen = true;
    this.mode = 'play'; save.lastPlayed = Date.now(); this.saves.persist();
    this.wantLock = true;
  }
  async quitToTitle() {
    // a server's world is left for good: the connection ends and the world goes (Minecraft.disconnect)
    if (this.remote) { await this.closeWorld(); this.mode = 'title'; this.controls.releaseMouse(); this.options.keys.releaseAll(); this.chatHud.clear(true); this.toasts.clear(); this.clearTitles(true); this.overlayTime = 0; this.ui.open(new TitleScreen(this)); return; }
    // PlayerList.remove: the leave_game statistic, then the save
    if (this.save_ && this.spawned) this.survival.stats.custom('leave_game');
    this.saveNow(); this.mode = 'title'; this.controls.releaseMouse(); this.options.keys.releaseAll();
    // Hud.onDisconnected: the chat and its history are cleared, the toasts too
    this.chatHud.clear(true); this.toasts.clear(); this.clearTitles(true); this.overlayTime = 0;
    this.ui.open(new TitleScreen(this));
  }
  /**
   * ConnectScreen's last step: the server's world opens (as the session's login said), and the terrain screen waits until
   * the server has said where the player is and the chunks around are drawn
   */
  async openRemote(session: RemoteSession) {
    this.ui.open(new LoadingScreen(this));
    this.tickRate = new TickRate(); this.extraTicks = 0; this.profiling = null;
    this.controls.preGrab();
    // (the server's scoreboard, statistics and recipe book come with its packets: none of a world of the port's own stays)
    this.scoreboard.load(undefined); this.survival?.stats.load(undefined); this.recipeBook.setRemote(session.book);
    await this.openWorld(this.remoteSave(session), true, session);
    this.rules.reducedDebugInfo = session.reducedDebugInfo;
    session.live = true; this.mode = 'play'; this.wantLock = true;
  }
  private remoteSave(session: RemoteSession): SaveInfo { return { id: 'remote', name: session.server.name, seed: '0', created: Date.now(), lastPlayed: Date.now(), mode: session.mode, hardcore: session.hardcore }; }
  /** ClientPacketListener.handleRespawn into another dimension: a new level for it, the session going on */
  async remoteDimension(session: RemoteSession) {
    this.keepRemote = true;
    try {
      this.ui.open(new LoadingScreen(this));
      await this.openWorld(this.remoteSave(session), true, session);
    } finally { this.keepRemote = false; }
    this.rules.reducedDebugInfo = session.reducedDebugInfo;
    session.live = true; this.mode = 'play';
  }
  /** Minecraft.clearClientLevel for a server's new configuration: the world goes, the connection stays */
  async clearRemoteLevel() {
    this.keepRemote = true;
    try { await this.closeWorld(); } finally { this.keepRemote = false; }
    this.mode = 'title'; this.controls.releaseMouse();
  }
  /** set while a server's world opens anew for another dimension: closing the old one keeps the connection */
  private keepRemote = false;
  /** MinecraftServer.ticksUntilAutosave and isCurrentlySaving */
  private ticksUntilAutosave = 6000; autosaving = false;
  async saveNow(): Promise<void> {
    if (!this.save_ || !this.spawned || !this.world || this.world.disposed || this.remote) return;
    await this.saveWrites();
  }
  /** every write of a save, done once they all are */
  private saveWrites(): Promise<unknown> {
    const writes: Promise<unknown>[] = [], keep = (p: Promise<unknown> | void) => { if (p) writes.push(p.catch(() => {})); };
    const p = this.player;
    // the things of the dimension under its own key; the player's own state with the dimension they are in
    // (the entities that left for other dimensions into those dimensions' saves; those still waiting here in this one's)
    keep(this.portals.flushOutbox());
    keep(this.store.setMeta('dim:' + this.dim, { arrivals: this.portals.saveArrivals(), raids: this.raids.save(), mobs: this.mobs.save(), boats: this.boats.save(), projectiles: this.projectiles.save(), items: this.survival.entities.save(), orbs: this.survival.orbs.save(), portals: this.portals.save(), fight: this.endFight.save(), frames: this.itemFrames.save(), paintings: this.paintings.save(), displays: this.displays.save((d) => toJson(entityData(this, this.cmdEntities.display(d)))), cushions: this.cushions.save((c) => toJson(entityData(this, this.cmdEntities.cushion(c)))), ominousItems: this.trials.save(), forced: this.world.forced.size ? [...this.world.forced] : undefined }));
    if (this.maps?.needsSave()) keep(this.store.setMeta('maps', this.maps.save()));
    keep(this.store.setMeta('advancements', this.advancements.save()));
    keep(this.store.setMeta('scoreboard', this.scoreboard.save()));
    keep(this.store.setMeta('storage', this.commandStorage.save()));
    if (this.customBars.dirty) { keep(this.store.setMeta('bossbars', this.customBars.save())); this.customBars.dirty = false; }
    keep(this.store.setMeta('stopwatches', this.stopwatches.save()));
    keep(this.store.setMeta('schedule', this.schedule.save()));
    if ([...this.borders.values()].some((b) => b.dirty)) { keep(this.store.setMeta('borders', Object.fromEntries([...this.borders].map(([k, b]) => [k, b.save()])))); for (const b of this.borders.values()) b.dirty = false; }
    keep(this.store.setMeta('player', { dim: this.dim, x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, dayTime: this.dayTime, dayPartial: this.dayPartial || undefined, dayRate: this.dayRate !== 1 ? this.dayRate : undefined, endClock: this.endClock, flying: p.flying, survival: this.survival.save(), spawn: this.worldSpawn, trader: this.mobs.traderData, sleep: this.sleep.save(), seenCredits: this.seenCredits || undefined, rules: this.rules, tickSpeed: this.randomTickSpeed, fireRadius: this.fireSpreadRadius, portalDelay: this.netherPortalDelay, portalCreativeDelay: this.netherPortalCreativeDelay, weather: this.weather.save() }));
    keep(this.world.flush(64));
    return Promise.all(writes);
  }

  /** PlayerSpawnFinder.getLevelRespawnPos */
  private respawnPos(x: number, z: number): [number, number, number] | null {
    const w = this.world, info = this.info; let mb = MIN_Y - 1, ws = MIN_Y - 1, of = MIN_Y - 1;
    for (let y = MIN_Y + HEIGHT - 1; y >= MIN_Y; y--) {
      const s = w.getState(x, y, z); if (s === 0) continue;
      if (ws < MIN_Y) ws = y;
      if (mb < MIN_Y && (this.motion[s] || info.fluid[s] & 3)) mb = y;
      if (this.motion[s]) { of = y; break; }
    }
    if (mb < MIN_Y) return null;
    if (ws <= mb && ws > of) return null;
    for (let y = mb + 1; y >= MIN_Y; y--) {
      const s = w.getState(x, y, z);
      if (info.fluid[s] & 3) break;
      const a = info.shapes[info.collision[s]];
      for (let k = 0; k < a.length; k += 6) if (a[k] <= 0 && a[k + 2] <= 0 && a[k + 3] >= 1 && a[k + 5] >= 1 && a[k + 4] >= 1) return [x, y + 1, z];
    }
    return null;
  }
  /** PlayerSpawnFinder.noCollisionNoLiquid: a player's box standing at the bottom middle of the block is free and dry */
  private playerFits(x: number, y: number, z: number): boolean {
    const w = this.world, b: [number, number, number, number, number, number] = [x + 0.2, y, z + 0.2, x + 0.8, y + 1.8, z + 0.8];
    if (!noCollision(w, this.blocks, this.info, b)) return false;
    for (let by = y; by < y + 2; by++) for (let bx = x; bx <= x; bx++) for (let bz = z; bz <= z; bz++) if (this.info.fluid[w.getState(bx, by, bz)] & 3) return false;
    return true;
  }
  /** PlayerSpawnFinder.fixupSpawnHeight: up out of anything solid, then down onto the ground */
  private fixupSpawnHeight(x: number, y: number, z: number): [number, number, number] {
    while (!this.playerFits(x, y, z) && y < MIN_Y + HEIGHT - 1) y++;
    y--;
    while (this.playerFits(x, y, z) && y > MIN_Y) y--;
    return [x, y + 1, z];
  }
  /**
   * PlayerSpawnFinder.findSpawn: a player without a bed comes back to a free, dry column within the game rule respawn_radius
   * of the world spawn (tried in a scrambled order: a random start, stepping by a number prime to the count), or else onto
   * the spawn itself; in a world of adventure mode always the spawn. (Columns whose chunks are not loaded are passed over.)
   */
  playerSpawnPos(s: [number, number, number]): [number, number, number] {
    // (MinecraftServer.updateEffectiveRespawnData, Level.getWorldBorderAdjustedRespawnData: a spawn outside the world border
    // is at the border's centre instead, on top of what stands there)
    if (this.world && !this.border.within(s[0], s[2])) {
      const x = Math.floor(this.border.centerX), z = Math.floor(this.border.centerZ), w = this.world; let y = MIN_Y;
      if (w.isLoaded(x, z)) for (let yy = MIN_Y + HEIGHT - 1; yy >= MIN_Y; yy--) { const st = w.getState(x, yy, z); if (this.motion[st] || this.info.fluid[st] & 3) { y = yy + 1; break; } }
      else y = s[1];
      s = [x, y, z];
    }
    // (26.4: in a world of spectator mode the spawn itself, as it is)
    if ((this.save_?.defaultMode ?? this.save_?.mode) === 'spectator') return s;
    if ((this.save_?.defaultMode ?? this.save_?.mode) === 'adventure' || !this.world) return this.world ? this.fixupSpawnHeight(s[0], s[1], s[2]) : s;
    // (no further out than the world border, and at least one block)
    let radius = Math.max(0, this.rules.respawnRadius);
    const toBorder = Math.floor(this.border.distance(s[0], s[2]));
    if (toBorder < radius) radius = toBorder;
    if (toBorder <= 1) radius = 1;
    const side = radius * 2 + 1, count = Math.min(1024, side * side);
    const coprime = count <= 16 ? count - 1 : 17, offset = Math.floor(Math.random() * count);
    for (let i = 0; i < count; i++) {
      const v = (offset + coprime * i) % count, x = s[0] + (v % side) - radius, z = s[2] + Math.floor(v / side) - radius;
      if (!this.world.isLoaded(x, z)) continue;
      const p = this.respawnPos(x, z);
      if (p && this.playerFits(p[0], p[1], p[2])) return p;
    }
    return this.world.isLoaded(s[0], s[2]) ? this.fixupSpawnHeight(s[0], s[1], s[2]) : s;
  }
  /** MinecraftServer.setInitialSpawn: noise spawn finder, then a spiral over 11x11 chunks for the first valid column */
  /**
   * BonusChestFeature at the world spawn (MinecraftServer.setInitialSpawn with the bonus chest on): in the spawn's chunk, in a
   * shuffled order of columns, the first top (MOTION_BLOCKING_NO_LEAVES) that is free gets a chest with the bonus loot, and
   * a torch on each side where one can stand
   */
  private placeBonusChest(s: [number, number, number]) {
    const w = this.world, b = this.blocks, info = this.info, cx = s[0] >> 4, cz = s[2] >> 4;
    const shuffled = (lo: number) => { const a = Array.from({ length: 16 }, (_v, i) => lo + i); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const noLeaves = b.stateSet(this.worldgen.blockTags['minecraft:blocks_motion_in_heightmap_no_leaves'] ?? []);
    const top = (x: number, z: number) => { for (let y = MIN_Y + HEIGHT - 1; y >= MIN_Y; y--) { const st = w.getState(x, y, z); if (noLeaves[st] || info.fluid[st] & 3) return y + 1; } return MIN_Y; };
    const torch = b.id('torch');
    for (const x of shuffled(cx << 4)) for (const z of shuffled(cz << 4)) {
      const y = top(x, z), st = w.getState(x, y, z), shape = info.shapes[info.collision[st]];
      if (!(info.flags[st] & F.AIR) && shape && shape.length) continue;
      this.sim.setBlock(x, y, z, b.id('chest'), 2);
      const e = this.survival.blockEntities.ensureRaw(x, y, z);
      if (e) { e.lootTable = 'minecraft:chests/spawn_bonus_chest'; e.lootSeed = String(BigInt.asIntN(64, BigInt(Math.floor(Math.random() * 2 ** 32)) * 4294967296n + BigInt(Math.floor(Math.random() * 2 ** 32)))); }
      for (const [dx, dz] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) if (this.sim.rules.canSurvive(torch, x + dx, y, z + dz, this.sim)) this.sim.setBlock(x + dx, y, z + dz, torch, 2);
      return;
    }
  }
  private async findWorldSpawn(bonusChest = false) {
    const w = this.world, p = this.player;
    const r = await w.ask({ type: 'spawn' }), scx = r.x >> 4, scz = r.z >> 4;
    if (w.disposed) return;
    p.setPos(scx * 16 + 8.5, 200, scz * 16 + 8.5);
    let ox = 0, oz = 0, dx = 0, dz = -1, found: [number, number, number] | null = null;
    for (let i = 0; i < 121 && !found; i++) {
      if (ox >= -5 && ox <= 5 && oz >= -5 && oz <= 5) {
        const cx = scx + ox, cz = scz + oz;
        for (;;) { if (w.disposed) return; const c = w.get(cx, cz); if (c && c.blocks && c.decoN === 9) break; await new Promise((res) => setTimeout(res, 50)); }
        for (let x = cx * 16; x < cx * 16 + 16 && !found; x++) for (let z = cz * 16; z < cz * 16 + 16 && !found; z++) found = this.respawnPos(x, z);
      }
      if (ox === oz || (ox < 0 && ox === -oz) || (ox > 0 && ox === 1 - oz)) { const t = dx; dx = -dz; dz = t; }
      ox += dx; oz += dz;
    }
    if (!found) found = [scx * 16 + 8, w.topY(scx * 16 + 8, scz * 16 + 8) + 1, scz * 16 + 8];
    this.worldSpawn = found;
    if (bonusChest) { this.placeBonusChest(found); if (this.save_) { delete this.save_.bonusChest; this.saves.persist(); } }
    // (PrepareSpawnTask: the new player is placed by PlayerSpawnFinder too)
    const at = this.playerSpawnPos(found);
    p.setPos(at[0] + 0.5, at[1], at[2] + 0.5);
    this.spawned = true;
  }

  // ---------------- input
  /** Minecraft.pauseGame: the pause menu, or (with the debug key held) a pause without it */
  pauseGame(suppressMenu: boolean) {
    if (this.mode !== 'play' || !this.ready) return;
    if (!this.ui.screen) this.ui.open(new PauseScreen(this, null, !suppressMenu));
    this.survival.stopDestroy();
  }
  toggleDebugOverlay() { this.debugOverlay.list.toggleOverlay(); }
  /** MinecraftServer.logFullTickTime: from the start of one tick to the next, and the tick itself (the TPS chart) */
  private lastTickStart = 0;
  private logTickTime(t0: number, ms: number) { const full = this.lastTickStart ? t0 - this.lastTickStart : ms; this.lastTickStart = t0; this.debugOverlay.logTick(full, ms); }
  /** Minecraft.crosshairPickEntity: the entity under the crosshair (the port's own object), or null */
  crosshairTarget(): object | null {
    return (this.mobHit ?? this.crystalHit ?? this.cartHit ?? this.boatHit ?? this.knotHit ?? this.ballHit ?? this.bulletHit ?? this.frameHit ?? this.paintingHit ?? this.interactionHit ?? this.cushionHit) as object | null;
  }
  /** the states the heightmaps that go by tags count (Heightmap.Types MOTION_BLOCKING and MOTION_BLOCKING_NO_LEAVES) */
  heightmapSets(): { motion: Uint8Array; noLeaves: Uint8Array } {
    return (this.heightmapTags ??= { motion: this.motion, noLeaves: this.blocks.stateSet(this.worldgen.blockTags['minecraft:blocks_motion_in_heightmap_no_leaves'] ?? []) });
  }
  private heightmapTags: { motion: Uint8Array; noLeaves: Uint8Array } | null = null;
  /** GameRenderer.getAppliedPostEffects: the player's own (/posteffect), then the sight of what a spectator sees through */
  appliedPostEffects(): string[] {
    const pe = this.survival?.postEffects ?? [], se = this.spectatedEffect && this.spectatedEffectOn ? this.spectatedEffect : null;
    return se ? [...pe, se] : pe;
  }
  /**
   * CompassItem.inventoryTick with LodestoneTracker.tick: a compass that follows a lodestone in this dimension loses its
   * target once the lodestone is not there (out of the world, or the block gone where the port can see it)
   */
  private tickLodestones() {
    for (const st of this.survival.inv.items) {
      const t = st?.lodestone; if (!t || !t.tracked || !t.pos || t.dim !== this.dim) continue;
      const [x, y, z] = t.pos, h = this.dimType();
      const outside = y < (h?.min_y ?? -64) || y >= (h?.min_y ?? -64) + (h?.height ?? 384) || Math.abs(x) > 30000000 || Math.abs(z) > 30000000;
      if (outside || (this.world.isLoaded(x, z) && this.blocks.name(this.world.getState(x, y, z)) !== 'lodestone')) t.pos = null;
    }
  }
  /** key.screenshot: the next frame is saved (Screenshot.grab) */
  screenshot() { this.wantShot = true; }
  /** MouseHandler.onScroll in the world: the wheel walks the hotbar, or changes how fast a spectator flies */
  scrolled(wheel: number, wheelY: number) {
    if (this.survival.dead) return;
    // a spectator's wheel moves through the open menu, or else changes the flying speed
    if (this.survival.spectator) {
      if (this.spectatorGui.active) this.spectatorGui.onMouseScrolled(-wheel);
      else this.player.flySpeed = Math.min(Math.max(Math.fround(this.player.flySpeed + wheelY * 0.005), 0), 0.2);
      return;
    }
    // ScrollWheelHandler.getNextScrollWheelSelection
    let i = Math.max(-1, this.slot - Math.sign(wheel)); while (i < 0) i += 9; while (i >= 9) i -= 9;
    this.selectSlot(i);
  }
  /** key.inventory */
  openInventory() {
    if (this.survival.dead) return;
    // MultiPlayerGameMode.isServerControlledInventory: on a horse the key asks the horse for its inventory, in a chest boat it opens the chest
    if (this.boats.openInventory()) return;
    const h = this.mounts.horse; if (h) { this.mounts.openInventory(h); return; }
    const n = this.mounts.steed; if (n instanceof AbstractNautilus) { this.mounts.openNautilus(n); return; }
    this.survival.stopDestroy();
    this.tutorial.onOpenInventory();
    this.ui.open(this.survival.creative ? new CreativeScreen(this) : new InventoryScreen(this));
  }
  /** key.chat and key.command (Gui.openChatScreen) */
  /** Gui.openChatScreen: the chat (or a command, with "/"), with the kept draft when there is one */
  openChat(initial: string) { if (!this.survival.dead) this.ui.open(ChatScreen.open(this, initial)); }
  /** whether commands and the game mode switcher are allowed in this world */
  /** (on a server: the operator level it gave, gamemaster or more: Permissions.COMMANDS_GAMEMASTER) */
  get cheats(): boolean { return this.remote ? this.remote.permissionLevel >= 2 : this.save_?.commands ?? true; }
  /** Level.getDifficulty: 0 Peaceful, 1 Easy, 2 Normal, 3 Hard */
  get difficulty(): number { return this.save_?.difficulty ?? 2; }
  get difficultyLocked(): boolean { return !!this.save_?.difficultyLocked; }
  /** MinecraftServer.setDifficulty and setDifficultyLocked (a locked world keeps its difficulty) */
  setDifficulty(d: number, force = false) { if (!this.save_ || (this.difficultyLocked && !force)) return; this.save_.difficulty = d; this.saves.persist(); }
  lockDifficulty() { if (!this.save_) return; this.save_.difficultyLocked = true; this.saves.persist(); }
  /** CreativeModeInventoryScreen.handleHotbarLoadOrSave: the saved hotbars of creative mode */
  hotbarLoadOrSave(index: number, load: boolean, save: boolean) {
    const inv = this.survival.inv, keys = this.options.keys;
    let all: (ItemStack | null)[][] = [];
    try { all = JSON.parse(localStorage.getItem('mcweb.hotbars') ?? '[]') ?? []; } catch { all = []; }
    if (load) { const row = all[index] ?? []; for (let i = 0; i < 9; i++) { const st = row[i]; inv.items[i] = st && this.assets.items?.[st.id] ? this.survival.items.copy(st) : null; } }
    else if (save) {
      all[index] = inv.items.slice(0, 9).map((st) => (st ? this.survival.items.copy(st) : null));
      for (let i = 0; i < 9; i++) all[i] ??= [];
      try { localStorage.setItem('mcweb.hotbars', JSON.stringify(all)); } catch { /* storage full or blocked */ }
      this.overlayMessage(this.uiAssets.tr('inventory.hotbarSaved', this.keyLabel(keys.loadHotbar), this.keyLabel(keys.hotbar[index])));
    }
  }
  /** the nine saved hotbars (the Saved Hotbars tab) */
  savedHotbars(): (ItemStack | null)[][] {
    let all: (ItemStack | null)[][] = [];
    try { all = JSON.parse(localStorage.getItem('mcweb.hotbars') ?? '[]') ?? []; } catch { all = []; }
    const out: (ItemStack | null)[][] = [];
    for (let i = 0; i < 9; i++) { const row = all[i] ?? []; out.push(Array.from({ length: 9 }, (_, k) => (row[k] && this.assets.items?.[row[k]!.id] ? row[k] : null))); }
    return out;
  }
  selectSlot(i: number) { if (i !== this.slot) { this.slot = i; this.highlightTimer = this.hotbar[i] ? 40 : 0; } }
  itemName(id: string): string { return this.assets.items?.[id]?.name ?? id; }
  /** Item.getName for a stack: a potion, splash or lingering potion or tipped arrow is named after its potion (Potion.getName) */
  stackName(st: ItemStack): string {
    // ItemStack.getCustomName: a written book goes by its title
    if (st.book?.title !== undefined && st.book.title.trim() !== '') return st.book.title;
    // CompassItem.getName: a compass with a lodestone tracker
    if (st.id === 'compass' && st.lodestone) return this.uiAssets.tr('item.minecraft.lodestone_compass');
    // an item_name given to the stack (the ominous banner's)
    if (st.itemName) return this.uiAssets.tr(st.itemName);
    // ShieldItem.getName: a shield with a banner on it is named after the banner's colour
    if (st.id === 'shield' && st.baseColor) return this.uiAssets.tr('item.minecraft.shield.' + st.baseColor);
    const base = st.potion ? POTIONS[st.potion.replace(/^minecraft:/, '')]?.[0] : undefined;
    if (base && (st.id === 'potion' || st.id === 'splash_potion' || st.id === 'lingering_potion' || st.id === 'tipped_arrow')) {
      const k = 'item.minecraft.' + st.id + '.effect.' + base, t = this.uiAssets.tr(k);
      if (t !== k) return t;
    }
    return this.itemName(st.id);
  }

  // ---------------- interaction
  /** BlockGetter.clip against outline shapes */
  /** the block is scaffolding or light and the player holds the same in the main hand */
  private holdsOwnOutline(s: number): boolean {
    const n = this.blocks.name(s); if (n !== 'scaffolding' && n !== 'light') return false;
    return this.survival?.inv.items[this.survival.inv.selected]?.id === n;
  }
  clip(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, reach: number, sources: boolean | 'any' = false, visual = false): Hit | null {
    const w = this.world, info = this.info;
    let x = Math.floor(ox), y = Math.floor(oy), z = Math.floor(oz);
    const sx = Math.sign(dx), sy = Math.sign(dy), sz = Math.sign(dz);
    const tdx = dx === 0 ? Infinity : Math.abs(1 / dx), tdy = dy === 0 ? Infinity : Math.abs(1 / dy), tdz = dz === 0 ? Infinity : Math.abs(1 / dz);
    let tx = dx === 0 ? Infinity : (dx > 0 ? x + 1 - ox : ox - x) * tdx, ty = dy === 0 ? Infinity : (dy > 0 ? y + 1 - oy : oy - y) * tdy, tz = dz === 0 ? Infinity : (dz > 0 ? z + 1 - oz : oz - z) * tdz;
    for (let i = 0; i < 64; i++) {
      const s = w.getState(x, y, z);
      if (s !== 0) {
        // the camera collides with what the player collides with, except glass (ClipContext.Block.VISUAL)
        let sh = visual ? (info.isA(this.blocks.name(s), 'TransparentBlock') ? 0 : info.collision[s]) : info.outline[s];
        // (ClipContext.Fluid.ANY, for boats: every fluid, flowing or not)
        const src = sources === 'any' ? (info.fluid[s] & 3) !== 0 : sources && (info.fluid[s] & 4) !== 0;
        // ScaffoldingBlock.getShape and LightBlock.getShape: to a player with one of them in the main hand, a whole block
        // (EntityCollisionContext.isHoldingItem)
        if (!visual && this.holdsOwnOutline(s)) sh = 1;
        if (sh !== 0 || src) {
          // ClipContext.Fluid.SOURCE_ONLY (buckets): a source block counts with the box of its surface
          let a = info.shapes[sh];
          if (src) { const h = (info.fluid[w.getState(x, y + 1, z)] & 3) === (info.fluid[s] & 3) ? 1 : Math.fround((info.fluid[s] >> 4) / 9), fa = new Float32Array((sh !== 0 ? a.length : 0) + 6); if (sh !== 0) fa.set(a); fa.set([0, 0, 0, 1, h, 1], fa.length - 6); a = fa; } let best = reach, face = -1; const o = info.flags[s] & F.OFFSET ? info.offset(this.blocks.name(s), x, z) : [0, 0, 0];
          const lo = [0, 0, 0], hi = [0, 0, 0], org = [ox, oy, oz], dir = [dx, dy, dz];
          for (let k = 0; k < a.length; k += 6) {
            lo[0] = x + a[k] + o[0]; lo[1] = y + a[k + 1] + o[1]; lo[2] = z + a[k + 2] + o[2]; hi[0] = x + a[k + 3] + o[0]; hi[1] = y + a[k + 4] + o[1]; hi[2] = z + a[k + 5] + o[2];
            let t0 = 0, t1 = best, fc = -1, ok = true;
            for (let ax = 0; ax < 3; ax++) {
              if (dir[ax] === 0) { if (org[ax] < lo[ax] || org[ax] > hi[ax]) { ok = false; break; } continue; }
              let ta = (lo[ax] - org[ax]) / dir[ax], tb = (hi[ax] - org[ax]) / dir[ax], f = ax === 0 ? 4 : ax === 1 ? 0 : 2; // face hit when entering from the low side
              if (ta > tb) { const q = ta; ta = tb; tb = q; f += 1; }
              if (ta > t0) { t0 = ta; fc = f; }
              if (tb < t1) t1 = tb;
              if (t0 > t1) { ok = false; break; }
            }
            if (ok && fc >= 0 && t0 < best) { best = t0; face = fc; }
          }
          if (face >= 0) {
            const boxes: number[][] = []; for (let k = 0; k < a.length; k += 6) boxes.push([x + a[k] + o[0], y + a[k + 1] + o[1], z + a[k + 2] + o[2], x + a[k + 3] + o[0], y + a[k + 4] + o[1], z + a[k + 5] + o[2]]);
            return { x, y, z, face, px: ox + dx * best, py: oy + dy * best, pz: oz + dz * best, state: s, boxes };
          }
        }
      }
      if (tx < ty && tx < tz) { if (tx > reach) break; x += sx; tx += tdx; } else if (ty < tz) { if (ty > reach) break; y += sy; ty += tdy; } else { if (tz > reach) break; z += sz; tz += tdz; }
    }
    return null;
  }
  /**
   * Minecraft.pickBlockOrEntity: the item of what is looked at (Entity.getPickResult, Block.getCloneItemStack), with the
   * block entity's data too when a creative player holds control (handlePickItemFromBlock's includeData)
   */
  private pickBlock() {
    // (on a server: the server picks, Minecraft.pickBlock's ServerboundPickItemFromBlockPacket, Control for the data)
    if (this.remote) { const h = this.hit; if (this.mobHit) this.remote.pickEntity(this.mobHit.remoteId, this.controls.controlDown); else if (h) this.remote.pickBlock(h.x, h.y, h.z, this.controls.controlDown); return; }
    const it = (id: string): ItemStack | null => (this.assets.items?.[id] ? { id, count: 1 } : null);
    if (this.cartHit) { this.pickStack(it(this.carts.pickItem(this.cartHit))); return; }
    if (this.boatHit) { this.pickStack(it(this.boats.pickItem(this.boatHit))); return; }
    // ArmorStand.getPickResult; Mob.getPickResult: its spawn egg (a part of the dragon is the dragon)
    if (this.mobHit) { const t = this.mobHit.def.type; this.pickStack(it(t === 'armor_stand' ? 'armor_stand' : this.spawnEggOf(t))); return; }
    if (this.crystalHit) { this.pickStack(it('end_crystal')); return; }
    if (this.knotHit) { this.pickStack(it('lead')); return; }
    // Painting.getPickResult: a plain painting
    if (this.paintingHit) { this.pickStack(it('painting')); return; }
    // ItemFrame.getPickResult: what it holds, else the frame
    if (this.frameHit) { const f = this.frameHit; this.pickStack(f.item ? this.survival.items.copy(f.item) : it(f.glow ? 'glow_item_frame' : 'item_frame')); return; }
    // Cushion.getPickResult: the cushion of its colour
    if (this.cushionHit) { this.pickStack(this.cushions.pickResult(this.cushionHit)); return; }
    if (!this.hit || this.mobHit || this.interactionHit || this.ballHit || this.bulletHit) return;
    const h = this.hit, includeData = this.survival.creative && this.controls.controlDown, st = this.cloneItemStack(h.x, h.y, h.z, h.state, includeData);
    if (st && includeData) this.addBlockDataToItem(h.x, h.y, h.z, st);
    this.pickStack(st);
  }
  /** SpawnEggItem.byId: the egg whose entity data is of this type */
  private spawnEggOf(type: string): string {
    if (!this.eggs) { this.eggs = new Map(); for (const id of Object.keys(this.assets.items ?? {})) { const e = this.itemData.get(id, 'entity_data'); if (id.endsWith('_spawn_egg') && e?.id) this.eggs.set(String(e.id).replace(/^minecraft:/, ''), id); } }
    return this.eggs.get(type) ?? '';
  }
  private eggs: Map<string, string> | null = null;
  /** BlockBehaviour.getCloneItemStack and the blocks that give something else than their own item */
  private cloneItemStack(x: number, y: number, z: number, state: number, includeData: boolean): ItemStack | null {
    const b = this.blocks, info = this.info, name = b.name(state), sv = this.survival, it = (id: string | undefined): ItemStack | null => (id && id !== 'air' && this.assets.items?.[id] ? { id, count: 1 } : null);
    // (the portals and frosted ice give nothing)
    if (name === 'frosted_ice' || name === 'end_portal' || name === 'end_gateway' || name === 'nether_portal') return null;
    // PistonHeadBlock: the piston; AttachedStemBlock: its seeds; CaveVinesPlantBlock: glow berries; TallSeagrassBlock: seagrass;
    // BambooSaplingBlock: bamboo; CandleCakeBlock: a cake
    if (name === 'piston_head') return it(b.get(state, 'type') === 'sticky' ? 'sticky_piston' : 'piston');
    if (name === 'attached_melon_stem' || name === 'attached_pumpkin_stem') return it(name === 'attached_melon_stem' ? 'melon_seeds' : 'pumpkin_seeds');
    if (name === 'cave_vines_plant') return it('glow_berries');
    if (name === 'tall_seagrass') return it('seagrass');
    if (name === 'bamboo_sapling') return it('bamboo');
    if (info.isA(name, 'CandleCakeBlock')) return it('cake');
    // GrowingPlantBodyBlock: the item of its head (kelp, weeping and twisting vines)
    if (info.isA(name, 'GrowingPlantBodyBlock') && name.endsWith('_plant')) return it(info.blockData.get(name.slice(0, -6))?.item);
    // FlowerPotBlock: the plant in it (the pot only when it is empty)
    if (info.isA(name, 'FlowerPotBlock') && name !== 'flower_pot') { const content = name.slice('potted_'.length), block = b.has(content) ? content : content.replace(/_bush$/, ''); return it(info.blockData.get(block)?.item || block); }
    const st = it(info.blockData.get(name)?.item); if (!st) return null;
    const be = sv.blockEntities.get(x, y, z);
    // TestBlock and LightBlock: the stack keeps the block's mode or level; BeehiveBlock with the data: its honey level
    if (name === 'test_block' || name === 'light') { const p = name === 'test_block' ? 'mode' : 'level'; st.blockState = { [p]: b.get(state, p) ?? '' }; }
    if (includeData && info.isA(name, 'BeehiveBlock')) st.blockState = { honey_level: b.get(state, 'honey_level') ?? '0' };
    // AbstractBannerBlock: BannerBlockEntity.getItem, its patterns and name (and what it kept of the item it came from)
    if (be?.type === 'banner') this.collectComponents(be, st);
    // DecoratedPotBlock: DecoratedPotBlockEntity.createDecoratedPotInstance, a pot with its sides alone
    if (be?.type === 'decorated_pot') { const sh = be.sherds ?? ['', '', '', '']; if (sh.some((s) => s && s !== 'brick')) st.pot = [...sh] as [string, string, string, string]; }
    // CopperGolemStatueBlock: CopperGolemStatueBlockEntity.getItem, its name and its pose
    if (info.isA(name, 'CopperGolemStatueBlock')) { if (be?.customName !== undefined) st.name = be.customName; st.blockState = { copper_golem_pose: b.get(state, 'copper_golem_pose') ?? 'standing' }; }
    return st;
  }
  /** BlockEntity.collectComponents: what a block entity gives an item that stands for it */
  private collectComponents(be: import('../game/blockentity').BlockEntity, st: ItemStack) {
    const items = this.survival.items;
    // BaseContainerBlockEntity: the name, the contents; RandomizableContainerBlockEntity: the loot table not yet rolled
    if (be.items && CONTAINERS.has(be.type)) st.container = be.items.map((i) => (i ? items.copy(i) : null));
    if (be.customName !== undefined) st.name = be.customName;
    if (be.lock !== undefined) (st.extra ??= {})['minecraft:lock'] = snbt(fromPlain(be.lock));
    // SignBlockEntity.collectImplicitComponents: the text of both sides, and the wax
    if (be.type === 'sign') {
      const tag = blockEntityData(this, be), f = tag.v.get('front_text'), b = tag.v.get('back_text'), x = (st.extra ??= {});
      if (f) x['minecraft:sign_text_front'] = snbt(f); if (b) x['minecraft:sign_text_back'] = snbt(b);
      if (be.waxed) x['minecraft:waxed'] = '{}';
    }
    if (be.lootTable) (st.extra ??= {})['minecraft:container_loot'] = `{loot_table:"${be.lootTable}"${be.lootSeed && be.lootSeed !== '0' ? `,seed:${be.lootSeed}L` : ''}}`;
    // BannerBlockEntity: its patterns (an ominous banner's item name and rarity kept with it)
    if (be.type === 'banner') { if (be.patterns?.length) st.patterns = be.patterns.map((l) => ({ ...l })); if (be.itemName) st.itemName = be.itemName; if (be.rarity) st.rarity = be.rarity; }
    // BeehiveBlockEntity: the bees (an empty list too)
    if (be.type === 'beehive') st.bees = JSON.parse(JSON.stringify(be.bees ?? []));
    // SkullBlockEntity: the owner's profile and the note block sound
    if (be.type === 'skull') { if (be.profile) (st.extra ??= {})['minecraft:profile'] = be.profile; if (be.noteSound) (st.extra ??= {})['minecraft:note_block_sound'] = JSON.stringify(be.noteSound); }
    // DecoratedPotBlockEntity: its sides and the item inside
    if (be.type === 'decorated_pot') { const sh = be.sherds ?? ['', '', '', '']; if (sh.some((s) => s && s !== 'brick')) st.pot = [...sh] as [string, string, string, string]; const inside = be.items?.[0]; if (inside) st.container = [items.copy(inside)]; }
  }
  /**
   * ServerGamePacketListenerImpl.addBlockDataToItem: the block entity's own data (BlockEntity.saveCustomOnly) less what its
   * components carry (removeComponentsFromTag) as block_entity_data, and its components
   */
  private addBlockDataToItem(x: number, y: number, z: number, st: ItemStack) {
    const be = this.survival.blockEntities.get(x, y, z); if (!be) return;
    const tag = blockEntityData(this, be), drop = ['x', 'y', 'z', 'id', 'components', 'Items', 'CustomName', 'lock', 'LootTable', 'LootTableSeed', 'patterns', 'bees', 'sherds', 'item', 'profile', 'note_block_sound', 'custom_name', 'front_text', 'back_text', 'is_waxed'];
    const id = tag.v.get('id'), kept = [...tag.v].filter(([k]) => !drop.includes(k));
    if (id && kept.length) (st.extra ??= {})['minecraft:block_entity_data'] = snbt(compound([['id', id], ...kept]));
    this.collectComponents(be, st);
  }
  /**
   * ServerGamePacketListenerImpl.tryPickItem: a stack of the same item and components in the inventory comes to the hand,
   * else a creative player gets one (Inventory.addAndPickItem)
   */
  private pickStack(st: ItemStack | null) {
    if (!st) return;
    const inv = this.survival.inv, items = inv.items;
    let found = -1; for (let i = 0; i < 36; i++) if (items[i] && this.survival.items.same(items[i], st)) { found = i; break; }
    // Inventory.getSuitableHotbarSlot: the first empty hotbar slot from the selected one on, else the first without enchantments, else the selected one
    const suitable = () => {
      for (let k = 0; k < 9; k++) { const i = (inv.selected + k) % 9; if (!items[i]) return i; }
      for (let k = 0; k < 9; k++) { const i = (inv.selected + k) % 9; if (!(items[i]!.ench && Object.keys(items[i]!.ench!).length)) return i; }
      return inv.selected;
    };
    if (found >= 0) {
      if (found < 9) this.selectSlot(found);
      else { const sel = suitable(); this.selectSlot(sel); const t = items[sel]; items[sel] = items[found]; items[found] = t; }
    } else if (this.survival.creative) {
      const sel = suitable(); this.selectSlot(sel);
      if (items[sel]) { const free = inv.freeSlot(); if (free >= 0) items[free] = items[sel]; }
      items[sel] = st;
    } else return;
    this.highlightTimer = 40;
  }
  /** the block update engine of this world: neighbour updates, scheduled ticks, fluids and chunk post-processing */
  private createSim(world: World, seed: bigint): Sim {
    const rules = new Rules(this.blocks, this.info, this.worldgen.blockTags, this.worldgen.fluidTags ?? {}), shapes = new ShapeUpdater(this.blocks, this.info, rules);
    // blocks whose block entity does something every tick: it is made with the block
    const hopper = new Uint8Array(this.info.count);
    for (let i = 0; i < hopper.length; i++) { const n = this.blocks.name(i); if (this.info.isA(n, 'HopperBlock') || this.info.isA(n, 'DaylightDetectorBlock') || this.info.isA(n, 'BeaconBlock') || this.info.isA(n, 'CampfireBlock') || this.info.isA(n, 'CreakingHeartBlock') || this.info.isA(n, 'TrialSpawnerBlock') || this.info.isA(n, 'VaultBlock') || this.info.isA(n, 'SculkSensorBlock') || this.info.isA(n, 'SculkShriekerBlock') || this.info.isA(n, 'SculkCatalystBlock') || this.info.isA(n, 'ConduitBlock') || this.info.isA(n, 'PotentSulfurBlock')) hopper[i] = 1; }
    // (potent sulfur that turns into a geyser: PotentSulfurBlock.onPlace and validBlockState)
    const sulfur = this.blocks.has('potent_sulfur') ? this.blocks.id('potent_sulfur') : -1, isSulfur = (s: number) => sulfur >= 0 && this.blocks.name(s) === 'potent_sulfur';
    const store: SimStore = {
      get: (x, y, z) => world.getState(x, y, z),
      // (a hopper works from the moment it stands, a daylight detector, a beacon and a campfire too)
      set: (x, y, z, s) => {
        const old = isSulfur(s) ? world.getState(x, y, z) : -1, r = world.setState(x, y, z, s);
        if (r) {
          const be = hopper[s] && this.survival.blockEntities ? this.survival.blockEntities.ensure(x, y, z) : null;
          if (old >= 0 && old !== s) this.geysers.changed(be, x, y, z, isSulfur(old) ? this.blocks.get(old, 'potent_sulfur_state') : undefined, this.blocks.get(s, 'potent_sulfur_state') ?? 'dry');
          this.pois?.changed(x, y, z, s);
        }
        return r;
      },
      loaded: (cx, cz) => { const c = world.get(cx, cz); return !!c && !!c.blocks && c.decoN === 9; },
      ticking: (cx, cz) => { const c = world.get(cx, cz); return !!c && c.live && c.stableN === 9; },
      light: (x, y, z) => { const l = world.getLight(x, y, z); return l < 0 ? 0 : Math.max(l >> 4, l & 15); },
      // Level.getEntitiesOfClass for pressure plates: the player and the mobs, and for plates that feel everything the
      // dropped items and arrows too (falling blocks are counted by the simulation itself). Spectators press nothing
      entityCount: (x0, y0, z0, x1, y1, z1, living) => {
        const hit = (b: number[]) => b[0] < x1 && b[3] > x0 && b[1] < y1 && b[4] > y0 && b[2] < z1 && b[5] > z0;
        let n = this.mode === 'play' && !this.survival.spectator && hit(this.player.box()) ? 1 : 0;
        for (const m of this.mobs.list) if (!m.removed && hit(m.box())) n++;
        if (!living) {
          if (this.survival.entities) for (const e of this.survival.entities.items) if (!e.dead && hit([e.x - 0.125, e.y, e.z - 0.125, e.x + 0.125, e.y + 0.25, e.z + 0.125])) n++;
          for (const a of this.projectiles.arrows) if (!a.dead && hit([a.x - 0.25, a.y, a.z - 0.25, a.x + 0.25, a.y + 0.5, a.z + 0.25])) n++;
          if (this.carts) for (const c of this.carts.carts.inBox(x0, y0, z0, x1, y1, z1)) { void c; n++; }
          if (this.boats) for (const b of this.boats.boats.inBox(x0, y0, z0, x1, y1, z1)) { void b; n++; }
        }
        return n;
      },
      arrowCount: (x0, y0, z0, x1, y1, z1) => { let n = 0; for (const a of this.projectiles.arrows) if (!a.dead && a.x - 0.25 < x1 && a.x + 0.25 > x0 && a.y < y1 && a.y + 0.5 > y0 && a.z - 0.25 < z1 && a.z + 0.25 > z0) n++; return n; },
    };
    const sim = new Sim(this.blocks, this.info, rules, shapes, store, new LegacyRandom(seed ^ 0x5deece66dn));
    // portals: their frames end at the bottom of the dimension, and fire lights them only in the overworld and the Nether
    shapes.minY = world.minY;
    // the dimension's lava (the Nether's is fast)
    sim.convertsToSource = (kind) => (kind === 1 ? this.rules.waterSourceConversion : kind === 2 ? this.rules.lavaSourceConversion : false);
    sim.spreadVines = () => this.rules.spreadVines; sim.snowHeight = () => this.rules.maxSnowAccumulationHeight;
    sim.fastLava = this.player.fastLava = !!this.dimAttr('gameplay/fast_lava'); shapes.lavaDelay = sim.fluidDelay(2); sim.waterEvaporates = !!this.dimAttr('gameplay/water_evaporates');
    sim.fire.emptyPortal = (x, y, z, axis) => (this.dim === OVERWORLD || this.dim === NETHER ? shapes.portals.findEmpty(sim, world.minY, x, y, z, axis) : null);
    // points of interest: indexed when a chunk goes live or is loaded live, forgotten when it unloads, kept up as blocks change
    const pois = (this.pois = new Pois(this.blocks, this.info, this.info.count));
    world.onLive = (c) => {
      if (c.blocks) pois.scanChunk(c.cx, c.cz, c.blocks, -64);
      // LevelChunk.postProcessGeneration (small mushrooms no longer wait for light since 26.4)
      sim.postProcess(c.post);
      if (c.gticks.length) sim.unpackTicks(Int32Array.from(c.gticks));
      // what structures placed: chests with their loot tables, the villagers and animals of a village
      if (c.gen) {
        this.survival.blockEntities.fromStructure(c.gen.bes);
        this.structureEntities(c.gen.ents);
      }
      // ChunkStatus.SPAWN: the animals a new chunk starts with (DebugLevelSource, 26.4: in a debug world, its grid of entities)
      if (this.isDebugLevel()) { if (this.dim === OVERWORLD) debugWorldEntities(this, c.cx, c.cz); }
      else this.mobs?.spawnForChunk(c.cx, c.cz, seed);
    };
    // random ticks: which states take them, and what the simulation may ask about light, weather and climate
    const flags = this.info.flags, rt = new Uint8Array(this.info.count);
    for (let i = 0; i < rt.length; i++) rt[i] = flags[i] & F.RANDOM_TICK ? 1 : 0;
    world.rtFlag = rt;
    const zoom = new BiomeZoom(obfuscateSeed(seed), true), sea = this.worldgen.settings?.sea_level ?? 63;
    const climates = world.biomeNames.map((n) => { const bi = this.worldgen.biomes[n] ?? {}; return { temperature: bi.temperature ?? 0.5, frozen: bi.temperature_modifier === 'frozen', rain: bi.has_precipitation !== false }; });
    // ChunkAccess.getBiome: a biome per block, the height clamped to the world first
    const clampY = (y: number) => Math.min(Math.max(y, world.minY), world.buildTop - 1);
    const biomeAt = (x: number, y: number, z: number) => { zoom.locate(x, clampY(y), z); return climates[world.biomeQuart(zoom.qx, zoom.qy, zoom.qz)] ?? climates[0]; };
    // (a block whose biome /fillbiome set keeps it: see Chunk.blockBiomes)
    this.biomeIndexAt = (x, y, z) => { const own = world.blockBiome(x, y, z); if (own >= 0) return own; zoom.locate(x, clampY(y), z); return world.biomeQuart(zoom.qx, zoom.qy, zoom.qz); };
    this.biomeNameAt = (x, y, z) => world.biomeNames[this.biomeIndexAt(x, y, z)] ?? '';
    this.precipitationAt = (x, y, z) => { const c = biomeAt(x, y, z); return !c.rain ? P_NONE : coldEnoughToSnow(c, x, y, z, sea) ? P_SNOW : P_RAIN; };
    this.randomTicks = new RandomTicks(sim, {
      packedLight: (x, y, z) => { const l = world.getLight(x, y, z); return l < 0 ? 0xf0 : l; },
      skyDarken: () => Math.trunc(15 - (this.env.get('gameplay/sky_light_level', 1) as number)),
      raining: () => this.weather.isRaining(),
      coldEnoughToSnow: (x, y, z) => coldEnoughToSnow(biomeAt(x, y, z), x, y, z, sea),
      hasPrecipitation: (x, y, z) => biomeAt(x, y, z).rain,
      advanceTree: (x, y, z, s) => this.trees.advance(x, y, z, s),
      turtleHatchChance: () => +(this.env.get('gameplay/turtle_egg_hatch_chance', 1) ?? 0),
      // (EntitySpawnReason.BREEDING: a young one whose home is the nest)
      hatchTurtle: (x, y, z, i) => { const t = this.mobs.spawn('turtle', x + 0.3 + i * 0.2, y, z + 0.3, true, 0); if (t) t.data.home = [x, y, z]; },
      portalTick: (x, y, z) => this.portals.randomTick(x, y, z),
    });
    this.trees = new Trees(this);
    this.ambient ??= new Ambient(this);
    this.ambience ??= new Ambience(this);
    this.mobRenderer ??= new MobRenderer(this.entityModels);
    this.dragonRenderer ??= new DragonRenderer(this.entityModels);
    // what mobs carry is drawn with the item models of the hand renderer
    this.mobRenderer.held = (P, id, left, light, variant, st) => this.hand.emitHeld(P, this.effects.solid, this.special.batches, id, left, light, variant, st ?? null);
    this.mobRenderer.foil = (st) => this.hand.foil(st.id, st);
    this.mobRenderer.headItem = (P, st, light) => this.hand.emitFixed(P, this.effects.solid, this.special.batches, st.id, light, st, true);
    this.mobRenderer.usingVariant = (id, ticks) => this.hand.usingVariant(id, ticks);
    // PlayerSkinRenderCache: a mannequin's (or another player's) profile as it is drawn
    this.mobRenderer.avatarLook = (m) => this.avatarLook(m);
    this.mobRenderer.blockId = (n) => this.blocks.id(n);
    this.mobRenderer.blockOf = (id) => { const bl = this.assets.items?.[id]?.block; return bl && this.blocks.has(bl) ? bl : null; };
    this.mobRenderer.trimOf = (st, type) => { const a = this.itemData.get(st.id, 'equippable')?.asset_id; return a ? trimTexture(this, st, String(a).replace(/^minecraft:/, ''), type) : null; };
    this.mobRenderer.equipLayers = (st, type) => { const a = equippableOf(this, st)?.asset_id; return a ? this.assets.equipment?.[assetKey(a)]?.[type] ?? [] : []; };
    this.mobRenderer.equipAsset = (asset, type) => this.assets.equipment?.[asset]?.[type] ?? [];
    this.mobRenderer.ground = (P, id, light, color) => this.hand.emitGround(P, this.effects.solid, id, light, color);
    this.mobRenderer.block = (P, st, light, overlay = 0) => this.effects.blockPosed(st, P.m, light, this.special.batches.get('#atlas', CULL, overlay));
    world.packTicks = (c) => sim.packTicks(c.cx, c.cz);
    world.onUnload = (c) => { sim.dropChunk(c.cx, c.cz); pois.dropChunk(c.cx, c.cz); };
    // lightning rods in saved chunks (the weather looks for them; new ones register themselves when placed)
    const rodStates = new Uint8Array(this.info.count); for (let i = 0; i < rodStates.length; i++) if (this.info.isA(this.blocks.name(i), 'LightningRodBlock')) rodStates[i] = 1;
    world.onRestore = (_c, ticks) => sim.unpackTicks(ticks);
    world.onLoad = (c) => {
      const bl = c.blocks; if (!bl) return;
      if (c.live) pois.scanChunk(c.cx, c.cz, bl, -64);
      for (let i = 0; i < bl.length; i++) if (rodStates[bl[i]]) { const x = c.cx * 16 + (i & 15), z = c.cz * 16 + ((i >> 4) & 15), y = (i >> 8) - 64; sim.redstone.rods.set(x + ',' + y + ',' + z, [x, y, z]); }
    };
    sim.onSound = (name, x, y, z, volume, pitch) => { if (this.ready) this.sounds.play(name, volume, pitch, [x, y, z]); };
    sim.onSoundIn = (name, x, y, z, volume, pitch, source) => { if (this.ready) this.sounds.play(name, volume, pitch, [x, y, z], source); };
    sim.noteSound = (x, y, z) => { const e = this.survival.blockEntities.get(x, y, z); return e?.type === 'skull' ? e.noteSound ?? null : null; };
    sim.onPumpkin = (x, y, z) => this.mobs?.pumpkinPlaced(x, y, z);
    // blocks on their way with a piston push the player, the mobs and what lies on the ground
    const game = this;
    const push = new PistonPush(this.info, sim.pistons, function* (): Iterable<Pushed> {
      if (game.mode === 'play' && !game.survival.spectator && !game.survival.dead) yield game.player;
      yield* game.mobs.list;
      if (game.survival.entities) yield* game.survival.entities.pushed();
      yield* game.projectiles.pushed();
      if (game.carts) yield* game.carts.pushed();
      if (game.boats) yield* game.boats.pushed();
    }, () => sim.gameTime);
    sim.pistons.onMove = (e, np) => { if (this.ready) push.onMove(e, np); };
    // containers keep their contents with the engine: what comparators read, what dispensers and droppers do
    sim.containerSignal = (s, x, y, z) => this.survival.transfer.signal(s, x, y, z);
    sim.onDispense = (s, x, y, z) => this.survival.transfer.dispense(s, x, y, z);
    sim.openCount = (x, y, z) => this.chestOpeners.count(x, y, z);
    { const unload = world.onUnload; world.onUnload = (c) => { unload(c); for (const [k, r] of sim.redstone.rods) if (r[0] >> 4 === c.cx && r[2] >> 4 === c.cz) sim.redstone.rods.delete(k); }; }
    sim.jukeboxSignal = (x, y, z, analog) => this.survival.blockEntities.jukeboxSignal(x, y, z, analog);
    sim.lecternSignal = (x, y, z) => this.books.signal(x, y, z);
    sim.shelfSignal = (x, y, z) => this.shelves.signal(x, y, z);
    sim.crafterCraft = (s, x, y, z) => this.crafters.craft(s, x, y, z);
    sim.crafterSignal = (x, y, z) => this.crafters.signal(x, y, z);
    sim.commandBlock = {
      neighbor: (x, y, z, powered) => this.commandBlocks.neighbor(x, y, z, powered), tick: (s, x, y, z) => this.commandBlocks.tick(s, x, y, z),
      signal: (x, y, z) => this.commandBlocks.signal(x, y, z),
      // CommandBlock.useWithoutItem: a game master opens its screen (Player.openCommandBlock), anyone else passes
      use: (x, y, z) => { if (!this.commandBlocks.canUse() || !this.commandBlocks.data(x, y, z)) return 0; this.ui.open(new CommandBlockEditScreen(this, { x, y, z })); return 1; },
    };
    // JigsawBlock.useWithoutItem (Player.openJigsawBlock)
    sim.jigsawUse = (x, y, z) => { if (!this.jigsaws.usable(x, y, z)) return 0; this.ui.open(new JigsawBlockEditScreen(this, x, y, z)); return 1; };
    // TestBlock and TestInstanceBlock.useWithoutItem (Player.openTestBlock, openTestInstanceBlock)
    sim.testBlock = {
      use: (x, y, z) => { if (!this.gameTests.canUse() || !this.gameTests.testBlockAt(x, y, z)) return 0; this.ui.open(new TestBlockEditScreen(this, x, y, z)); return 1; },
      neighbor: (x, y, z, powered) => this.gameTests.neighbor(x, y, z, powered),
      signal: (x, y, z) => this.gameTests.signal(x, y, z),
      tick: (x, y, z) => this.gameTests.tickBlock(x, y, z),
    };
    sim.testInstanceUse = (x, y, z) => { if (!this.gameTests.canUse() || !this.gameTests.instanceAt(x, y, z)) return 0; this.ui.open(new TestInstanceBlockEditScreen(this, x, y, z)); return 1; };
    sim.structureBlock = {
      neighbor: (x, y, z, powered) => this.structureBlocks.neighbor(x, y, z, powered),
      // StructureBlock.useWithoutItem (Player.openStructureBlock)
      use: (x, y, z) => { if (!this.structureBlocks.usable(x, y, z)) return 0; this.ui.open(new StructureBlockEditScreen(this, x, y, z)); return 1; },
    };
    sim.gameEvent = (event, x, y, z, src, state) => this.vibes.post(event, x, y, z, (src ?? null) as GSource | null, state ?? -1);
    sim.sculkFrequency = (x, y, z) => this.sculk.frequencyAt(x, y, z);
    sim.shriekOver = (x, y, z) => this.sculk.tryRespond(x, y, z);
    sim.heartState = (s, x, y, z) => this.hearts.updateState(s, x, y, z);
    sim.heartSignal = (s, x, y, z) => this.hearts.signal(s, x, y, z);
    sim.eyeblossom = (s, x, y, z, random) => this.hearts.eyeblossom(s, x, y, z, random);
    sim.brushReset = (x, y, z) => this.archaeology.checkReset(x, y, z);
    // SnifferEggBlock.tick: a young sniffer out of the egg (EntitySpawnReason.BREEDING), in the middle of the block
    sim.onHatch = (type, x, y, z) => { this.mobs.spawn(type, x + 0.5, y + 0.5, z + 0.5, true, Math.random() * 360); };
    // DriedGhastBlock.spawnGhastling: a ghastling where the block stood, turned the way the block faced, with its first sound
    sim.onGhastling = (x, y, z, yRot) => {
      const m = this.mobs.spawn('happy_ghast', x + 0.5, y, z + 0.5, true, yRot, undefined, undefined, undefined, false);
      if (m) { m.yHeadRot = m.yHeadRotO = yRot; this.sounds.play('entity.ghastling.spawn', 1, 1, [m.x, m.y, m.z]); }
    };
    sim.itemFrameSignal = (x, y, z, dir) => (this.itemFrames ? this.itemFrames.signal(x, y, z, dir) : -Infinity);
    // fire: it spreads within the radius of the game rule around a player who is not a spectator, slower in damp biomes
    sim.fire.canSpread = (x, y, z) => { const r = this.fireSpreadRadius, p = this.player; return r === -1 || (!this.survival.spectator && (p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2 < r * r); };
    sim.fire.raining = () => this.weather.isRaining(); sim.fire.rainingAt = (x, y, z) => this.weather.rainingAt(x, y, z);
    // (FireBlock.tick: the odds of catching rise with the difficulty)
    sim.fire.difficulty = () => this.difficulty;
    // (26.4: the attribute from the block's own biome)
    sim.fire.burnout = (x, y, z) => this.worldgen.biomes[this.biomeNameAt(x, y, z)]?.attributes?.['minecraft:gameplay/increased_fire_burnout'] === true;
    // LevelReader.getEffectiveSkyBrightness and the angle of the sun, for daylight detectors
    sim.daylightInput = (x, y, z) => { const l = world.getLight(x, y, z); return [Math.max((l < 0 ? 15 : l >> 4) - this.skyDarken(), 0), this.env.get('visual/sun_angle', 1) as number]; };
    // FrostedIceBlock.tick: what light melts frost walker's ice (in the End the block light alone)
    sim.meltLight = (x, y, z) => {
      const l = world.getLight(x, y, z), p = l < 0 ? 0xf0 : l;
      return this.dim === END ? p & 15 : Math.max(p & 15, (p >> 4) - Math.trunc(15 - (this.env.get('gameplay/sky_light_level', 1) as number)));
    };
    // Block.pushEntitiesUp: what stands in the part of a block it grows into is lifted onto its top
    sim.pushEntitiesUp = (x, y, z, from, to) => {
      const top = (s: number) => { const a = this.info.shapes[this.info.collision[s]]; let t = 0; for (let i = 4; i < a.length; i += 6) t = Math.max(t, a[i]); return t; };
      const lo = y + top(from), hi = y + top(to); if (hi <= lo) return;
      const meets = (b: number[]) => b[0] < x + 1 && b[3] > x && b[1] < hi && b[4] > lo && b[2] < z + 1 && b[5] > z;
      const p = this.player; if (meets(p.box())) { p.oy += hi - p.y; p.y = hi; }
      for (const m of this.mobs.list) if (!m.vehicle && meets(m.box())) { m.oy += hi - m.y; m.y = hi; }
      for (const e of this.survival.entities.items) { const w = 0.125; if (meets([e.x - w, e.y, e.z - w, e.x + w, e.y + 0.25, e.z + w])) { e.oy += hi - e.y; e.y = hi; } }
    };
    // the tadpoles that hatch from frogspawn
    sim.onTadpole = (x, y, z, yr) => { const t = this.mobs.spawn('tadpole', x, y, z, false, yr); if (t) t.data.persistent = true; };
    // TNT that a redstone signal reaches: nobody in particular lit it
    sim.onPrime = (x, y, z) => this.projectiles.prime(x, y, z, null);
    // FallingBlockEntity.causeFallDamage: living things in the box of the block, but no creative or spectator player
    sim.onFallingPortal = (e) => this.portals.fallingTick(e);
    sim.onFallingHurt = (box, dmg, type) => {
      const hits = (q: number[]) => q[0] < box[3] && q[3] > box[0] && q[1] < box[4] && q[4] > box[1] && q[2] < box[5] && q[5] > box[2];
      if (!this.survival.creative && !this.survival.spectator && !this.survival.dead && hits(this.player.box())) this.survival.hurt(type, dmg);
      for (const m of this.mobs.list) if (m.alive && hits(m.box())) m.hurt(type, dmg);
    };
    sim.onEvent = (type, x, y, z, data) => {
      if (!this.ready) return;
      // (level event 2001: nothing for air; 2014, 26.4: the fragments alone, for what a silent mob broke)
      if (type === 2001) { if (!(this.info.flags[data] & F.AIR)) { this.playBlockSound(data, 2, x, y, z); this.effects.destroyBlock(x, y, z, data); } }
      else if (type === 2014) { if (!(this.info.flags[data] & F.AIR)) this.effects.destroyBlock(x, y, z, data); }
      else if (type === 1501) this.sounds.play('block.lava.extinguish', 0.5, 2.6 + (Math.random() - Math.random()) * 0.8, [x + 0.5, y + 0.5, z + 0.5]);
      else if (type === 1502) this.sounds.play('block.redstone_torch.burnout', 0.5, 2.6 + (Math.random() - Math.random()) * 0.8, [x + 0.5, y + 0.5, z + 0.5]);
      // level events 1046 and 1047: a drop of lava or water from pointed dripstone fell into a cauldron; 1504: a drop under the tip
      else if (type === 1046 || type === 1047) this.sounds.play(type === 1046 ? 'block.pointed_dripstone.drip_lava_into_cauldron' : 'block.pointed_dripstone.drip_water_into_cauldron', 2, Math.random() * 0.1 + 0.9, [x + 0.5, y + 0.5, z + 0.5]);
      else if (type === 1504) this.dripstoneDrip(x, y, z);
      // level event 3009 (SnifferEggBlock.onPlace on moss): three to six specks off every face (ParticleUtils.spawnParticlesOnBlockFaces)
      else if (type === 3009) {
        const R = () => Math.random() - 0.5;
        for (const [sx, sy, sz] of [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]]) for (let i = 3 + Math.floor(Math.random() * 4); i > 0; i--) {
          const vx = R(), vy = R(), vz = R();
          this.effects.spawn('egg_crack', x + 0.5 + (sx === 0 ? R() : sx * 0.55), y + 0.5 + (sy === 0 ? R() : sy * 0.55), z + 0.5 + (sz === 0 ? R() : sz * 0.55), sx === 0 ? vx : 0, sy === 0 ? vy : 0, sz === 0 ? vz : 0);
        }
      }
      // level events 3002 (sparks of electricity: along an axis, or off every face), 3003 (wax on), 3004 (wax off) and 3005
      // (scraped copper): ParticleUtils.spawnParticlesAlongAxis and spawnParticlesOnBlockFaces, three to five a face
      else if (type === 3002) { if (data >= 0 && data < 3) this.weather.sparks(x, y, z, data, 10, 19); else this.faceParticles('electric_spark', x, y, z); }
      else if (type === 3003 || type === 3004 || type === 3005) this.faceParticles(type === 3003 ? 'wax_on' : type === 3004 ? 'wax_off' : 'scrape', x, y, z);
      // level events 3006 (sculk charge) and 3007 (a shriek)
      else if (type === 3006) this.sculk.chargeEffect(x, y, z, data);
      else if (type === 3007) this.sculk.shriekEffect(x, y, z);
      // WetSpongeBlock.onPlace: the steam of a sponge that dries
      else if (type === 2009) { for (let i = 0; i < 8; i++) this.effects.spawn('cloud', x + Math.random(), y + 1.2, z + Math.random()); }
      // NoteBlock.triggerEvent: a note in the colour of its pitch
      else if (type === 2100) this.effects.spawn('note', x + 0.5, y + 1.2, z + 0.5, data / 24, 0, 0);
      // LevelEventHandler.singleBlockTeleportationParticles: the dragon egg's trail of portal particles
      else if (type === 2015) this.teleportTrail(x, y, z, x + (data >> 10) - 16, y + ((data >> 5) & 31) - 8, z + (data & 31) - 16);
      else this.survival.onSimEvent(type, x, y, z, data);
    };
    return sim;
  }
  private glide: { h: NonNullable<ReturnType<Game['sounds']['loop']>>; time: number } | null = null; private wasFallFlying = false;
  /** ElytraOnPlayerSoundInstance.tick: silent for a second, then rising over the next with the speed squared (a quarter is full) */
  private elytraSound() {
    const p = this.player;
    if (p.fallFlying && !this.wasFallFlying && !this.glide) { const h = this.sounds.loop('item.elytra.flying'); if (h) this.glide = { h, time: 0 }; }
    this.wasFallFlying = p.fallFlying;
    const gl = this.glide; if (!gl) return;
    gl.time++;
    if (this.survival.dead || !(gl.time <= 20 || p.fallFlying)) { gl.h.stop(); this.glide = null; return; }
    const speed = Math.fround(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz);
    let vol = speed >= 1.0e-7 ? Math.min(Math.max(speed / 4, 0), 1) : 0;
    if (gl.time < 20) vol = 0; else if (gl.time < 40) vol *= (gl.time - 20) / 20;
    gl.h.set(vol, vol > 0.8 ? 1 + (vol - 0.8) : 1, p.x, p.y, p.z);
  }
  /** ParticleUtils.spawnParticlesOnBlockFaces: three to five particles off each face of a block, drifting along the face */
  faceParticles(kind: string, x: number, y: number, z: number) {
    const R = () => Math.random() - 0.5;
    for (const [sx, sy, sz] of [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]]) for (let i = 3 + Math.floor(Math.random() * 3); i > 0; i--) {
      const vx = R(), vy = R(), vz = R();
      this.effects.spawn(kind, x + 0.5 + (sx === 0 ? R() : sx * 0.55), y + 0.5 + (sy === 0 ? R() : sy * 0.55), z + 0.5 + (sz === 0 ? R() : sz * 0.55), sx === 0 ? vx : 0, sy === 0 ? vy : 0, sz === 0 ? vz : 0);
    }
  }
  /** LevelEventHandler.singleBlockTeleportationParticles (level events 2015 and 2016): portal particles from where it went to where it was */
  teleportTrail(x: number, y: number, z: number, tx: number, ty: number, tz: number) {
    const R = Math.random;
    for (let i = 0; i < 128; i++) {
      const d = R(), vx = (Math.fround(R()) - 0.5) * 0.2, vy = (Math.fround(R()) - 0.5) * 0.2, vz = (Math.fround(R()) - 0.5) * 0.2;
      this.effects.spawn('portal', tx + (x - tx) * d + (R() - 0.5) + 0.5, ty + (y - ty) * d + R() - 0.5, tz + (z - tz) * d + (R() - 0.5) + 0.5, vx, vy, vz);
    }
  }
  /** sound of a block's sound type: which = 2 break, 4 place; played like level event 2001 at (volume + 1) / 2 and pitch * 0.8 */
  playBlockSound(state: number, which: number, x: number, y: number, z: number) {
    const t = this.info.soundTypes[this.info.blockData.get(this.blocks.name(state))?.sound ?? 0];
    // DecoratedPotBlock.getSoundType: a cracked pot shatters
    const cracked = which === 2 && this.blocks.get(state, 'cracked') === 'true' && this.blocks.name(state) === 'decorated_pot';
    if (t) this.sounds.play(cracked ? 'block.decorated_pot.shatter' : (t[which] as string), (t[0] + 1) / 2, t[1] * 0.8, [x + 0.5, y + 0.5, z + 0.5]);
  }
  /** level event 2001: the break sound and the fragments of a block */
  playBreak(state: number, x: number, y: number, z: number) {
    // (26.4: fire too, with its sound set's break sound, the hiss, and no fragments: it has no terrain particles)
    this.playBlockSound(state, 2, x, y, z); this.effects.destroyBlock(x, y, z, state);
  }
  /** BlockState.getMenuProvider: whether using the block opens a menu (a chest under a solid block stays shut) */
  hasMenu(state: number, x: number, y: number, z: number): boolean {
    const name = this.blocks.name(state), is = (c: string) => this.info.isA(name, c);
    if (is('CrafterBlock') || is('CraftingTableBlock') || is('AbstractFurnaceBlock') || is('BarrelBlock') || is('DispenserBlock') || is('HopperBlock') || is('EnchantingTableBlock') || is('AnvilBlock') || is('GrindstoneBlock') || is('BrewingStandBlock') || is('StonecutterBlock') || is('CartographyTableBlock') || is('LoomBlock') || is('BeaconBlock') || is('ShulkerBoxBlock')) return true;
    // LecternBlock.getMenuProvider: only with a book on it
    if (is('LecternBlock')) return this.blocks.get(state, 'has_book') === 'true';
    return (is('ChestBlock') || is('EnderChestBlock')) && !(this.info.flags[this.world.getState(x, y + 1, z)] & F.CONDUCTOR);
  }
  /** a block with a menu was used. `quiet`: by a spectator, for whom no lid opens and nothing sounds. */
  openMenu(x: number, y: number, z: number, state: number, quiet = false) {
    // (a loot table the player's look at the contents rolls counts as theirs)
    this.survival.blockEntities.byPlayer = true;
    try { this.openMenuFor(x, y, z, state, quiet); } finally { this.survival.blockEntities.byPlayer = false; }
  }
  /**
   * BaseContainerBlockEntity.canUnlock: a container with a lock opens only for a spectator or a player whose main hand holds
   * an item its predicate takes; else "... is locked!" over the hotbar and the locked chest's sound for the player alone
   */
  private unlocks(be: import('../game/blockentity').BlockEntity | null | undefined, defaultName: string): boolean {
    const sv = this.survival;
    if (!be || be.lock === undefined || sv.spectator) return true;
    if (this.advancements.item(stripNs(be.lock), sv.inv.held)) return true;
    const a = this.uiAssets;
    this.overlayMessage(a.tr('container.isLocked', be.customName ?? a.tr(defaultName)));
    this.sounds.play('block.chest.locked', 1, 1, undefined, 'block');
    return false;
  }
  private openMenuFor(x: number, y: number, z: number, state: number, quiet: boolean) {
    const sv = this.survival, bes = sv.blockEntities, b = this.blocks, name = b.name(state), a = this.uiAssets, is = (c: string) => this.info.isA(name, c);
    let screen: Screen | null = null;
    // (the lock of a container other than a chest, whose halves are looked at below; BeaconBlockEntity.createMenu)
    if (!is('ChestBlock')) {
      const LOCK_NAMES: Record<string, string> = { barrel: 'container.barrel', dispenser: 'container.dispenser', dropper: 'container.dropper', hopper: 'container.hopper', furnace: 'container.furnace', blast_furnace: 'container.blast_furnace', smoker: 'container.smoker', brewing_stand: 'container.brewing', crafter: 'container.crafter', beacon: 'container.beacon' };
      if (!this.unlocks(bes.get(x, y, z), is('ShulkerBoxBlock') ? 'container.shulkerBox' : LOCK_NAMES[name] ?? 'container.chest')) return;
    }
    // the block the menu belongs to: the same kind of block must stay in its place
    let valid = (s: number) => b.name(s) === name;
    // (a smithing table is a crafting table of its own kind: SmithingTableBlock extends CraftingTableBlock)
    if (is('SmithingTableBlock')) {
      const menu = new SmithingMenu(sv.host, {
        recipes: sv.recipes,
        materialOf: (id) => { const m = this.itemData.get(id, 'provides_trim_material'); return m ? String(m).replace(/^minecraft:/, '') : null; },
        // level event 1044
        used: () => this.sounds.play('block.smithing_table.use', 1, Math.random() * 0.1 + 0.9, [x + 0.5, y + 0.5, z + 0.5]),
      });
      screen = new SmithingScreen(this, menu, a.tr('container.upgrade'));
    }
    else if (is('CartographyTableBlock')) {
      // CartographyTableMenu: the sound at the table, once a game tick
      let last = -1;
      const menu = new CartographyMenu(sv.host, {
        mapData: (st) => { const d = this.maps.of(st); return d ? { scale: d.scale, locked: d.locked } : null; },
        extendable: (st) => sv.items.inTag(st.id, 'extendable_maps'),
        taken: () => { if (last === this.gameTime) return; last = this.gameTime; this.sounds.play('ui.cartography_table.take_result', 1, 1, [x + 0.5, y + 0.5, z + 0.5]); },
      });
      screen = new CartographyScreen(this, menu, a.tr('container.cartography_table'));
    }
    else if (is('StonecutterBlock')) {
      // StonecutterMenu's result slot: the sound at the block, once a game tick however much is taken
      let last = -1;
      const menu = new StonecutterMenu(sv.host, { recipes: sv.recipes, taken: () => { if (last === this.gameTime) return; last = this.gameTime; this.sounds.play('ui.stonecutter.take_result', 1, 1, [x + 0.5, y + 0.5, z + 0.5]); } });
      screen = new StonecutterScreen(this, menu, a.tr('container.stonecutter'));
    }
    else if (is('LoomBlock')) {
      // LoomMenu: the patterns of the banner pattern tags, the dye and provides_banner_patterns components of the items
      let last = -1;
      const tags = sv.gameData.bannerPatternTags ?? {}, it = sv.items;
      const menu = new LoomMenu(sv.host, {
        patternTag: (t) => (t.startsWith('#') ? tags[t.slice(1).replace(/^minecraft:/, '')] ?? [] : [t.replace(/^minecraft:/, '')]),
        isBanner: (s) => it.inTag(s.id, 'banners'),
        dyeOf: (s) => { const d = this.itemData.get(s.id, 'dye'); return it.inTag(s.id, 'loom_dyes') && d ? String(d).replace(/^minecraft:/, '') : null; },
        patternsOf: (s) => { const p = this.itemData.get(s.id, 'provides_banner_patterns'); return it.inTag(s.id, 'loom_patterns') && typeof p === 'string' ? p : null; },
        taken: () => { if (last === this.gameTime) return; last = this.gameTime; this.sounds.play('ui.loom.take_result', 1, 1, [x + 0.5, y + 0.5, z + 0.5]); },
      });
      screen = new LoomScreen(this, menu, a.tr('container.loom'));
    }
    else if (is('CraftingTableBlock')) screen = new CraftingScreen(this);
    else if (is('EnchantingTableBlock')) {
      // EnchantingTableBlock.isValidBookShelf: a bookshelf two blocks out with nothing solid between it and the table
      const tags = this.worldgen.blockTags, prov = (this.enchProvider ??= b.stateSet(tags['minecraft:enchantment_power_provider'] ?? [])), trans = (this.enchTransmit ??= b.stateSet(tags['minecraft:enchantment_power_transmitter'] ?? []));
      const w = this.world;
      const menu = new EnchantmentMenu(sv.host, {
        ench: sv.ench, creative: () => sv.creative, level: () => sv.xpLevel, seed: () => sv.enchantSeed,
        bookshelves: () => BOOKSHELF_OFFSETS.filter(([dx, dy, dz]) => prov[w.getState(x + dx, y + dy, z + dz)] && trans[w.getState(x + Math.trunc(dx / 2), y + dy, z + Math.trunc(dz / 2))]).length,
        // Player.onEnchantmentPerformed
        paid: (n) => { sv.xpLevel -= n; if (sv.xpLevel < 0) { sv.xpLevel = 0; sv.xpProgress = 0; sv.xpTotal = 0; } sv.enchantSeed = (Math.random() * 2 ** 32) | 0; },
        sound: () => this.sounds.play('block.enchantment_table.use', 1, Math.random() * 0.1 + 0.9, [x + 0.5, y + 0.5, z + 0.5]),
      });
      // (EnchantingTableBlock.getMenuProvider: the table's name when it was given one)
      const tableName = this.survival.blockEntities.get(x, y, z)?.customName;
      screen = new EnchantmentScreen(this, menu, tableName ?? a.tr('container.enchant'));
    }
    else if (is('AnvilBlock')) {
      const at: [number, number, number] = [x + 0.5, y + 0.5, z + 0.5];
      const menu = new AnvilMenu(sv.host, {
        ench: sv.ench, creative: () => sv.creative, level: () => sv.xpLevel, pay: (n) => sv.addLevels(-n),
        // AnvilMenu.onTake / AnvilBlock.damage: one use in eight or so takes its toll; a damaged anvil breaks apart
        used: () => {
          const cur = this.world.getState(x, y, z), cn = b.name(cur), next = { anvil: 'chipped_anvil', chipped_anvil: 'damaged_anvil', damaged_anvil: '' }[cn];
          if (!sv.creative && next !== undefined && Math.random() < 0.12) {
            if (!next) { this.sim.setBlock(x, y, z, this.sim.legacyBlock(this.info.fluid[cur]), 3); this.sounds.play('block.anvil.destroy', 1, Math.random() * 0.1 + 0.9, at); return; }
            this.sim.setBlock(x, y, z, b.with(b.id(next), 'facing', b.get(cur, 'facing')!), 2);
          }
          this.sounds.play('block.anvil.use', 1, Math.random() * 0.1 + 0.9, at);
        },
      });
      menu.defaultName = (s) => this.stackName(s);
      screen = new AnvilScreen(this, menu, a.tr('container.repair'));
      valid = (s) => this.info.isA(b.name(s), 'AnvilBlock');
    }
    else if (is('GrindstoneBlock')) {
      const at: [number, number, number] = [x + 0.5, y + 0.5, z + 0.5];
      const menu = new GrindstoneMenu(sv.host, {
        ench: sv.ench, xp: (n) => sv.orbs.award(x + 0.5, y + 0.5, z + 0.5, n),
        sound: () => this.sounds.play('block.grindstone.use', 1, Math.random() * 0.1 + 0.9, at),
      });
      screen = new GrindstoneScreen(this, menu, a.tr('container.grindstone_title'));
    }
    else if (is('ChestBlock') || is('BarrelBlock') || is('EnderChestBlock')) {
      const barrel = is('BarrelBlock'), ender = is('EnderChestBlock');
      if (is('ChestBlock') && sv.transfer.chestWontOpen(x, y, z)) return;
      const be = ender ? null : bes.ensure(x, y, z); if (!ender && !be) return;
      const lists = [ender ? { items: sv.enderItems, changed: () => {} } : { items: be!.items!, changed: () => bes.changed(be!) }];
      // (a container named in an anvil shows its name: ChestBlock.MENU_PROVIDER_COMBINER takes the first half's, then the second's)
      let title = (!ender && be!.customName) || a.tr(barrel ? 'container.barrel' : ender ? 'container.enderchest' : 'container.chest');
      // the halves of a double chest, the right one first (ChestBlock.getBlockType / DoubleBlockCombiner)
      const type = b.get(state, 'type'), halves = [[x, z]]; let sx = x + 0.5, sz = z + 0.5;
      if (is('ChestBlock') && type && type !== 'single') {
        const f = ['north', 'east', 'south', 'west'].indexOf(b.get(state, 'facing')!), d = [[0, -1], [1, 0], [0, 1], [-1, 0]][(f + (type === 'left' ? 1 : 3)) & 3];
        const ox = x + d[0], oz = z + d[1], other = this.world.getState(ox, y, oz), ob = b.name(other) === name ? bes.ensure(ox, y, oz) : null;
        // (ChestBlock.MENU_PROVIDER_COMBINER: both halves must open, the first one asked first)
        if (ob && !(this.unlocks(type === 'right' ? be : ob, 'container.chest') && this.unlocks(type === 'right' ? ob : be, 'container.chest'))) return;
        if (ob) { const ol = { items: ob.items!, changed: () => bes.changed(ob) }; if (type === 'right') lists.push(ol); else lists.unshift(ol); const first = type === 'right' ? be! : ob, second = type === 'right' ? ob : be!; title = first.customName ?? second.customName ?? a.tr('container.chestDouble'); halves.push([ox, oz]); sx = (x + ox) / 2 + 0.5; sz = (z + oz) / 2 + 0.5; }
      }
      // (a chest alone: its own lock)
      if (is('ChestBlock') && halves.length === 1 && !this.unlocks(be, 'container.chest')) return;
      // ChestBlockEntity.playSound: one sound, between the halves of a double chest; BarrelBlockEntity: at the face it opens on
      let sy = y + 0.5;
      if (barrel) { const d = DIRS[['down', 'up', 'north', 'south', 'west', 'east'].indexOf(b.get(state, 'facing')!)] ?? [0, 0, 0]; sx += d[0] / 2; sy += d[1] / 2; sz += d[2] / 2; }
      const snd = barrel ? 'block.barrel' : ender ? 'block.ender_chest' : chestSound(name);
      const set = (open: boolean) => {
        if (quiet) return;
        // ChestBlockEntity.startOpen and stopOpen: each half counts the player among its openers (ChestOpeners)
        if (!barrel && !ender) { for (const h of halves) { if (open) this.chestOpeners.start(h[0], y, h[1], null); else this.chestOpeners.stop(h[0], y, h[1], null); } return; }
        this.sounds.play(snd + (open ? '.open' : '.close'), 0.5, Math.random() * 0.1 + 0.9, [sx, sy, sz]);
        // ContainerOpenersCounter: GameEvent.CONTAINER_OPEN and CLOSE by the player, at each half
        for (const h of halves) this.vibes.post(open ? 'container_open' : 'container_close', h[0] + 0.5, y + 0.5, h[1] + 0.5, this.mobs.player);
        if (barrel) { const cur = this.world.getState(x, y, z); if (b.name(cur) === name) this.sim.setBlock(x, y, z, b.with(cur, 'open', open ? 'true' : 'false'), 3); }
        // (the lid of an ender chest)
        else this.special.setOpen(x, y, z, open);
      };
      set(true);
      // ChestBlock, BarrelBlock and EnderChestBlock.useWithoutItem: the piglins that see it take offence
      this.mobs.angerPiglins(true);
      // ChestBlockEntity.createMenu (26.4): a single chest on a jukebox opens as its playlist (JukeboxMenu, JukeboxScreen)
      const juke = is('ChestBlock') && halves.length === 1 ? bes.ensureRaw(x, y - 1, z) : null;
      if (juke && juke.type === 'jukebox') screen = new JukeboxScreen(this, new ChestMenu(sv.host, lists, () => set(false)), title, () => bes.findNextPlaylistPos(be!.items!, juke.playlistPos ?? -1));
      else screen = new ChestScreen(this, new ChestMenu(sv.host, lists, () => set(false)), title);
    } else if (is('AbstractFurnaceBlock')) {
      const be = bes.ensure(x, y, z); if (!be) return;
      let last = be.items![0]?.id ?? null;
      const list = { items: be.items!, changed: () => { const id = be.items![0]?.id ?? null; if (id !== last) { last = id; bes.ingredientChanged(be); } else bes.changed(be); } };
      const menu = new FurnaceMenu(sv.host, {
        list, canSmelt: (id) => !!bes.cookingRecipe(name, id), isFuel: (id) => bes.isFuel(id),
        takeXp: () => {
          const v = be.xp ?? 0; let n = Math.floor(v); if (v - n > 0 && Math.random() < v - n) n++; be.xp = 0; sv.orbs.award(this.player.x, this.player.y, this.player.z, n);
          // awardUsedRecipesAndPopExperience: the recipes smelted become known, each with RECIPE_CRAFTED
          const used = Object.keys(be.used ?? {}); be.used = undefined;
          if (used.length) { this.advancements.awardRecipes(used); for (const r of used) this.advancements.recipeCrafted('recipe_crafted', r, be.items ?? []); }
        },
        litProgress: () => Math.min(Math.max((be.lit ?? 0) / ((be.litTotal ?? 0) === 0 ? 200 : be.litTotal!), 0), 1),
        burnProgress: () => ((be.cookTotal ?? 0) !== 0 && (be.cook ?? 0) !== 0 ? Math.min(Math.max(be.cook! / be.cookTotal!, 0), 1) : 0), lit: () => (be.lit ?? 0) > 0,
      });
      screen = new FurnaceScreen(this, menu, be.customName ?? a.tr('container.' + (name === 'blast_furnace' ? 'blast_furnace' : name === 'smoker' ? 'smoker' : 'furnace')), name === 'blast_furnace' || name === 'smoker' ? name : 'furnace', 'container/' + (name === 'blast_furnace' || name === 'smoker' ? name : 'furnace'));
    }
    else if (is('ShulkerBoxBlock')) {
      const be = bes.ensure(x, y, z); if (!be) return;
      // ShulkerBoxBlock.canOpen: a closed box needs room for its lid to rise half a block
      const facing = ['down', 'up', 'north', 'south', 'west', 'east'].indexOf(b.get(state, 'facing') ?? 'up');
      if (!this.special.openCount(x, y, z) && !this.special.lidOpen(x, y, z)) {
        const bb = progressBox(facing, 0, 0.5, x + 0.5, y, z + 0.5), E = 1e-6;
        if (!noCollision(this.world, b, this.info, [bb[0] + E, bb[1] + E, bb[2] + E, bb[3] - E, bb[4] - E, bb[5] - E])) return;
      }
      // ShulkerBoxBlockEntity.startOpen and stopOpen: the lid, and its sound
      const set = (open: boolean) => {
        if (quiet) return;
        this.special.setOpen(x, y, z, open);
        this.vibes.post(open ? 'container_open' : 'container_close', x + 0.5, y + 0.5, z + 0.5, this.mobs.player);
        this.sounds.play(open ? 'block.shulker_box.open' : 'block.shulker_box.close', 0.5, Math.random() * 0.1 + 0.9, [x + 0.5, y + 0.5, z + 0.5]);
      };
      set(true);
      this.mobs.angerPiglins(true);
      screen = new ShulkerBoxScreen(this, new ShulkerBoxMenu(sv.host, { items: be.items!, changed: () => bes.changed(be) }, () => set(false)), be.customName ?? a.tr('container.shulkerBox'));
    }
    else if (is('BeaconBlock')) {
      const be = bes.ensure(x, y, z); if (!be) return;
      const menu = new BeaconMenu(sv.host, {
        levels: () => be.levels ?? 0, primary: () => be.primary ?? null, secondary: () => be.secondary ?? null,
        isPayment: (id) => sv.items.inTag(id, 'beacon_payment_items'),
        // the data of the menu set on the beacon: a beacon that shines sounds the choice
        set: (p1, p2) => { if (be.beam?.length) this.sounds.play('block.beacon.power_select', 1, 1, [x + 0.5, y + 0.5, z + 0.5]); be.primary = p1; be.secondary = p2; bes.changed(be); },
      });
      screen = new BeaconScreen(this, menu);
    }
    else if (is('BrewingStandBlock')) {
      const be = bes.ensure(x, y, z); if (!be) return;
      const menu = new BrewingStandMenu(sv.host, {
        list: { items: be.items!, changed: () => bes.changed(be) }, isPotionInput: (id) => bes.isPotionInput(id), isReagent: (id) => bes.isReagent(id), isFuel: (id) => bes.isBrewingFuel(id),
        brew: () => be.brew ?? 0, brewTotal: () => be.brewTotal ?? 400, uses: () => be.uses ?? 0, usesTotal: () => be.usesTotal ?? 20,
      });
      screen = new BrewingStandScreen(this, menu, be.customName ?? a.tr('container.brewing'));
    }
    // CrafterBlockEntity.createMenu
    else if (is('CrafterBlock')) {
      const be = bes.ensure(x, y, z); if (!be) return;
      const menu = new CrafterMenu(sv.host, {
        list: { items: be.items!, changed: () => bes.changed(be) },
        disabled: (i) => this.crafters.disabled(be, i),
        setSlotState: (i, en) => this.crafters.setSlotState(be, i, en),
        powered: () => b.get(this.world.getState(x, y, z), 'triggered') === 'true',
        preview: () => this.crafters.preview(be),
      });
      screen = new CrafterScreen(this, menu, be.customName ?? a.tr('container.crafter'));
    }
    // LecternBlockEntity.createMenu: the book open on the lectern (LecternMenu: valid while the book is there)
    else if (is('LecternBlock')) {
      screen = this.books.screen(x, y, z);
      valid = (s) => b.name(s) === name && b.get(s, 'has_book') === 'true';
    }
    else if (is('DispenserBlock') || is('HopperBlock')) {
      const be = bes.ensure(x, y, z); if (!be) return;
      const list = { items: be.items!, changed: () => bes.changed(be) }, hopper = is('HopperBlock');
      screen = hopper ? new HopperScreen(this, new HopperMenu(sv.host, list), be.customName ?? a.tr('container.hopper')) : new DispenserScreen(this, new DispenserMenu(sv.host, list), be.customName ?? a.tr(name === 'dropper' ? 'container.dropper' : 'container.dispenser'));
    }
    if (!screen) return;
    // the block's useWithoutItem counts the interaction (a spectator only looks: ServerPlayerGameMode opens the menu itself)
    if (!quiet) {
      const stat = is('SmithingTableBlock') ? 'interact_with_smithing_table' : is('CartographyTableBlock') ? 'interact_with_cartography_table' : is('StonecutterBlock') ? 'interact_with_stonecutter'
        : is('LoomBlock') ? 'interact_with_loom' : is('CraftingTableBlock') ? 'interact_with_crafting_table' : is('AnvilBlock') ? 'interact_with_anvil' : is('GrindstoneBlock') ? 'interact_with_grindstone'
        : is('TrappedChestBlock') ? 'trigger_trapped_chest' : is('ChestBlock') ? 'open_chest' : is('BarrelBlock') ? 'open_barrel' : is('EnderChestBlock') ? 'open_enderchest'
        : name === 'blast_furnace' ? 'interact_with_blast_furnace' : name === 'smoker' ? 'interact_with_smoker' : is('AbstractFurnaceBlock') ? 'interact_with_furnace'
        : is('ShulkerBoxBlock') ? 'open_shulker_box' : is('BeaconBlock') ? 'interact_with_beacon' : is('BrewingStandBlock') ? 'interact_with_brewingstand' : is('LecternBlock') ? 'interact_with_lectern'
        : is('DropperBlock') ? 'inspect_dropper' : is('DispenserBlock') ? 'inspect_dispenser' : is('HopperBlock') ? 'inspect_hopper' : null;
      if (stat) sv.stats.custom(stat);
    }
    sv.stopDestroy(); this.ui.open(screen);
    // AbstractContainerMenu.stillValid: the menu lasts while its block is there and within reach (plus 4 blocks)
    this.menuAt = { screen, x, y, z, valid };
  }
  private menuAt: { screen: Screen; x: number; y: number; z: number; valid: (s: number) => boolean } | null = null;
  /** the points of interest of the loaded chunks (workstations, beds, bells) */
  pois!: Pois;
  readonly composter = new Composter(this);
  /** monster spawners: their rounds of mobs and the mob spinning inside */
  readonly spawners = new Spawners(this);
  /** the player's spears: the stab and the charge */
  readonly spears = new Spears(this);
  /** the text of signs: editing it, what dyes and ink do to it, and drawing it */
  signs!: Signs;
  /** books written and read, and lecterns */
  readonly books = new Books(this);
  /** wooden shelves: swapping with them and what they show */
  readonly shelves = new Shelves(this);
  /** crafters: crafting by redstone, their switched off slots */
  readonly crafters = new Crafters(this);
  /** command blocks: their data, running them, their screen */
  readonly commandBlocks = new CommandBlocks(this);
  /** the world's structure templates (StructureTemplateManager) */
  readonly templates = new TemplateManager(this);
  /** structure blocks: saving and loading templates, their boxes */
  readonly structureBlocks = new StructureBlocks(this);
  /** jigsaw blocks: their data and Generate */
  readonly jigsaws = new Jigsaws(this);
  /** the game tests: test blocks, test instance blocks, their runs (/test) */
  readonly gameTests = new GameTests(this);
  readonly conduits = new Conduits(this);
  readonly bonemeal = new Bonemeal(this);
  /** who has which chest open (the player, copper golems): lids, sounds, a trapped chest's signal */
  readonly chestOpeners = new ChestOpeners(this);
  /** the player's name (what signs a book, and what commands call the player) */
  readonly playerName = 'Player';
  private namePose = new Pose();
  /** the models of glowing mobs for the outline pass */
  private glowBatches = new EntityBatches();
  /** GameRenderer.darkenWorldAmount: how far a boss that darkens the screen (the wither) has darkened the world */
  private darken = 0; private darkenO = 0;
  /** the villager the player trades with, and the screen of the trade (AbstractVillager.tradingPlayer) */
  tradingVillager: Merchant | null = null; private tradingScreen: Screen | null = null;
  /** Villager.startTrading (and the wandering trader's): the prices of the player's reputation and the trading screen */
  openTrading(v: Merchant) {
    const sv = this.survival; sv.stopDestroy();
    v.startTrading();
    const menu = new MerchantMenu(sv.host, v);
    const title = v.def.type === 'villager' ? 'entity.minecraft.villager.' + (v.data.prof ?? 'none') : 'entity.minecraft.' + v.def.type;
    const screen = new MerchantScreen(this, menu, this.uiAssets.tr(title));
    this.tradingVillager = v; this.tradingScreen = screen;
    this.ui.open(screen);
  }
  /** MerchantMenu.stillValid: the villager alive, still trading and within reach of its box */
  private checkTrading() {
    const v = this.tradingVillager; if (!v) return;
    if (this.ui.screen !== this.tradingScreen) { this.tradingVillager = null; this.tradingScreen = null; if (v.trading) v.stopTrading(); return; }
    const p = this.player, b = v.box(), ex = p.x, ey = p.y + p.eyeHeight, ez = p.z;
    const dx = Math.max(b[0] - ex, 0, ex - b[3]), dy = Math.max(b[1] - ey, 0, ey - b[4]), dz = Math.max(b[2] - ez, 0, ez - b[5]), range = (this.entityReach) + 4;
    if (!v.alive || v.removed || !v.trading || dx * dx + dy * dy + dz * dz >= range * range) { this.tradingVillager = null; this.tradingScreen = null; this.ui.close(); v.stopTrading(); }
  }
  /** ServerPlayer.tick: a menu whose block was taken away or left behind closes */
  private checkMenu() {
    const m = this.menuAt; if (!m) return;
    if (this.ui.screen !== m.screen) { this.menuAt = null; return; }
    const p = this.player, ex = p.x, ey = p.y + p.eyeHeight, ez = p.z, r = this.reach + 4;
    const dx = Math.max(m.x - ex, 0, ex - m.x - 1), dy = Math.max(m.y - ey, 0, ey - m.y - 1), dz = Math.max(m.z - ez, 0, ez - m.z - 1);
    if (!m.valid(this.world.getState(m.x, m.y, m.z)) || dx * dx + dy * dy + dz * dz >= r * r) { this.menuAt = null; this.ui.close(); }
  }
  /** the player died: the death screen takes over */
  /**
   * ClientPacketListener.handlePlayerCombatKill: the death screen, or with the game rule immediate_respawn straight back to
   * life (an open container closes then, as the respawn closes it)
   */
  onDeath() {
    if (!this.rules.immediateRespawn) { this.ui.open(new DeathScreen(this, this.survival.deathMessage)); return; }
    this.survival.respawn();
    if ((this.ui.screen as { menu?: unknown } | null)?.menu) this.ui.close();
  }
  /** block reach: the block_interaction_range attribute (4.5, half a block more in creative) */
  get reach(): number { return this.survival.attribute('block_interaction_range', 4.5); }
  /** entity reach: the entity_interaction_range attribute (3, two blocks more in creative) */
  get entityReach(): number { return this.survival.attribute('entity_interaction_range', 3); }
  /** remove a block the way a creative player does; neighbours react through the block update engine */
  breakBlock(x: number, y: number, z: number) {
    const s = this.world.getState(x, y, z);
    if (this.info.flags[s] & F.AIR) return;
    // PistonHeadBlock.playerWillDestroy: in creative the base goes with the head and drops nothing
    this.sim.pistons.headBrokenInCreative(s, x, y, z);
    // ShulkerBoxBlock.playerWillDestroy: a creative player breaking a box that holds something still gets it, contents and all
    if (this.info.isA(this.blocks.name(s), 'ShulkerBoxBlock')) {
      const be = this.survival.blockEntities.get(x, y, z);
      if (be?.items?.some((i) => i)) {
        const box: ItemStack = { id: this.blocks.name(s), count: 1, container: be.items.map((i) => (i ? this.survival.items.copy(i) : null)) };
        if (be.customName !== undefined) box.name = be.customName;
        this.survival.entities.spawn(x + 0.5, y + 0.5, z + 0.5, box);
      }
    }
    // BeehiveBlock.playerWillDestroy: a creative player still gets a hive that holds bees or honey
    if (this.mobs.world.blockTag(s, 'beehives')) this.beehives.creativeDrop(x, y, z, s, this.survival.blockEntities.get(x, y, z));
    // CreakingHeartBlock.playerWillDestroy: its creaking dies
    if (this.hearts.isHeart(s)) this.hearts.playerWillDestroy(x, y, z, s, true);
    // Block.playerWillDestroy: GameEvent.BLOCK_DESTROY by the player
    this.vibes.post('block_destroy', x + 0.5, y + 0.5, z + 0.5, this.mobs.player, s);
    // DecoratedPotBlock.playerWillDestroy: a tool that breaks pots cracks it (it shatters)
    const sp = this.archaeology.playerWillDestroy(x, y, z, s);
    if (sp !== s) { if (this.sim.setBlock(x, y, z, this.sim.legacyBlock(this.info.fluid[s]), 3)) this.playBreak(sp, x, y, z); return; }
    if (this.survival.inv.held?.id === 'shears' && this.blocks.name(s) === 'tripwire') this.sim.setBlock(x, y, z, this.blocks.with(s, 'disarmed', 'true'), 260);
    if (this.sim.setBlock(x, y, z, this.sim.legacyBlock(this.info.fluid[s]), 3)) this.playBreak(s, x, y, z);
  }
  /**
   * BlockItem.useOn's choice of where and what (BlockPlaceContext, getPlacementState and the checks before Level.setBlock):
   * the blocks a placement would set (the placed one first), or null when it would place nothing
   */
  private placementOf(h: Hit, st: ItemStack, block: string): { all: { x: number; y: number; z: number; state: number }[]; state: number; px: number; py: number; pz: number } | null {
    // GameMasterBlockItem.getPlacementState: only a game master places a command block, structure block or jigsaw
    if (GAME_MASTER_BLOCKS.has(block) && !this.commandBlocks.canUse()) return null;
    const info = this.info, w = this.world, b = this.blocks, d = DIRS[h.face], sneaking = this.input.shift;
    // BlockPlaceContext: into the clicked block when that may be replaced by this one (BlockState.canBeReplaced: a replaceable
    // block by anything but its own item, one more of a sea pickle, candle, egg, petal or leaf litter, the missing half of a
    // slab, another layer of snow, a free face of a vine or lichen), else into the block beside the clicked face when that
    // may be (canPlace)
    const rc = { face: h.face, hitY: h.py - h.y, sneaking };
    let replaceClicked = this.placement.canBeReplaced(h.state, block, rc, true), face = h.face, hx = h.px, hy = h.py, hz = h.pz;
    let px = replaceClicked ? h.x : h.x + d[0], py = replaceClicked ? h.y : h.y + d[1], pz = replaceClicked ? h.z : h.z + d[2];
    if (!replaceClicked && !this.placement.canBeReplaced(w.getState(px, py, pz), block, rc, false)) return null;
    // ScaffoldingBlockItem.updatePlacementContext: scaffolding on scaffolding goes where the column leads (BlockPlaceContext.at
    // that spot, facing the way it went); anywhere else it needs a hold within reach
    if (block === 'scaffolding') {
      const to = this.scaffoldSpot(px, py, pz, h, rc);
      if (!to) return null;
      if (to.dir >= 0) { const e = DIRS[to.dir]; [px, py, pz] = to.pos; face = to.dir; hx = px + 0.5 + e[0] * 0.5; hy = py + 0.5 + e[1] * 0.5; hz = pz + 0.5 + e[2] * 0.5; replaceClicked = true; }
    }
    if (py < MIN_Y || py >= MIN_Y + HEIGHT) return null;
    const cur = w.getState(px, py, pz);
    const ctx: PlaceCtx = { x: px, y: py, z: pz, face, hx, hy, hz, yaw: this.player.yaw, pitch: this.player.pitch, sneaking, replaceClicked };
    const extra: { x: number; y: number; z: number; state: number }[] = [];
    let state = this.placement.stateFor(block, ctx, extra);
    if (state < 0) return null;
    // BlockItem.updateBlockStateFromTag: the block_state the item carries (a hive's honey)
    if (st.blockState) for (const [k, v] of Object.entries(st.blockState)) if (b.get(state, k) !== undefined) state = b.with(state, k, String(v));
    // BlockItem.placeBlock: Level.setBlock changes nothing when the block would stay as it is, and then nothing is placed (a
    // vine with no side left to grow onto)
    if (state === cur) return null;
    // entity collision check (the player must not be inside the new collision shape)
    const all = [{ x: px, y: py, z: pz, state }, ...extra];
    for (const p of all) { const sh = info.shapes[info.collision[p.state]]; for (let k = 0; k < sh.length; k += 6) if (this.player.intersects([p.x + sh[k], p.y + sh[k + 1], p.z + sh[k + 2], p.x + sh[k + 3], p.y + sh[k + 4], p.z + sh[k + 5]])) return null; }
    // (Level.isUnobstructed: mobs and minecarts are in the way of a new block just as the player is)
    const hitsBox = (q: number[], bb: number[]) => q[0] < bb[3] && q[3] > bb[0] && q[1] < bb[4] && q[4] > bb[1] && q[2] < bb[5] && q[5] > bb[2];
    for (const p of all) {
      const sh = info.shapes[info.collision[p.state]];
      for (let k = 0; k < sh.length; k += 6) {
        const q = [p.x + sh[k], p.y + sh[k + 1], p.z + sh[k + 2], p.x + sh[k + 3], p.y + sh[k + 4], p.z + sh[k + 5]];
        for (const m of this.mobs.list) if (m.alive && Math.abs(m.x - p.x) < 4 && Math.abs(m.z - p.z) < 4 && hitsBox(q, m.box())) return null;
        for (const c of this.carts.carts.list) if (!c.dead && hitsBox(q, this.carts.carts.box(c))) return null;
        for (const b of this.boats.boats.list) if (!b.dead && hitsBox(q, this.boats.boats.box(b))) return null;
      }
    }
    return { all, state, px, py, pz };
  }
  private useItem(h: Hit) {
    const st = this.survival.inv.held; if (!st) return false;
    const item = this.assets.items?.[st.id]; if (!item) return false;
    const block = item.block;
    if (!block) return false;
    const pl = this.placementOf(h, st, block);
    if (!pl) return false;
    const { all, state, px, py, pz } = pl, b = this.blocks, info = this.info;
    // BlockItem.place sets the block with flags 11, setPlacedBy adds the second half of double blocks with flags 3
    all.forEach((p, i) => this.sim.setBlock(p.x, p.y, p.z, p.state, i === 0 ? 11 : 3));
    this.sim.redstone.placed(state, px, py, pz);
    this.sim.pistons.placed(state, px, py, pz);
    // CoralBlock.getStateForPlacement: a coral block put down away from water dies three to five seconds later
    if (info.isA(b.name(state), 'CoralBlock') && !this.sim.coralWet(state, px, py, pz, false)) this.sim.blockTick(px, py, pz, 60 + Math.floor(Math.random() * 40));
    this.playBlockSound(state, 4, px, py, pz);
    // BlockItem.place: GameEvent.BLOCK_PLACE by the player, with the block put down
    this.vibes.post('block_place', px + 0.5, py + 0.5, pz + 0.5, this.mobs.player, this.world.getState(px, py, pz));
    // BlockItem.updateCustomBlockEntityTag: the block entity data the item carries is merged into the block entity's own (if it
    // is for that kind of block entity; the data of command blocks, lecterns, signs and spawners only from a creative player
    // with a game master's rights)
    const bed = st.extra?.['minecraft:block_entity_data'];
    let bedApplied = false;
    if (bed) {
      const be = this.survival.blockEntities.ensure(px, py, pz);
      try {
        const data = readCompound(bed, 0).tag, cur = be ? blockEntityData(this, be) : null, id = String(data.v.get('id')?.v ?? '');
        const opOnly = ['command_block', 'lectern', 'sign', 'hanging_sign', 'mob_spawner', 'trial_spawner'].includes(id.replace(/^minecraft:/, ''));
        if (be && cur && id && cur.v.get('id')?.v === (id.includes(':') ? id : 'minecraft:' + id) && (!opOnly || this.commandBlocks.canUse())) {
          const merged = merge(compound([...cur.v]), data);
          loadBlockEntityData(this, be, merged); this.survival.blockEntities.changed(be); bedApplied = true;
        }
      } catch (e) { console.warn('block_entity_data', e); }
    }
    // (then BlockItem.updateBlockEntityComponents: what the item carries goes into the block entity (a shulker box's contents,
    // the name a container was given in an anvil)
    const ex = st.extra, signParts = !!(ex?.['minecraft:sign_text_front'] || ex?.['minecraft:sign_text_back'] || ex?.['minecraft:waxed']);
    if (st.container || st.name !== undefined || st.patterns || st.itemName || st.bees || st.id === 'decorated_pot' || ex?.['minecraft:profile'] || ex?.['minecraft:note_block_sound'] || ex?.['minecraft:lock'] || signParts) {
      const be = this.survival.blockEntities.ensure(px, py, pz);
      if (be) {
        // BeehiveBlockEntity.applyImplicitComponents: the bees in the hive's item
        if (be.type === 'beehive' && st.bees) be.bees = JSON.parse(JSON.stringify(st.bees));
        if (st.container && be.items) st.container.forEach((it, i) => { if (i < be.items!.length) be.items![i] = it ? this.survival.items.copy(it) : null; });
        if (st.name !== undefined && (be.items || be.type === 'banner' || be.type === 'enchanting_table' || be.type === 'skull')) be.customName = st.name;
        // BaseContainerBlockEntity and BeaconBlockEntity.applyImplicitComponents: the lock (LockCode) of the item
        const lk = st.extra?.['minecraft:lock'];
        if (lk && (be.items || be.type === 'beacon')) { try { const t = parseTag(lk); const p = t.t === 'compound' ? (plain(t) as Record<string, unknown>) : null; if (p && Object.keys(p).length) be.lock = p; } catch { /* (not a predicate) */ } }
        // SignBlockEntity.applyImplicitComponents: the text of each side and the wax (the sign's own data, as loaded)
        if (be.type === 'sign' && signParts) {
          try {
            const parts: [string, import('../game/cmd/tag').Tag][] = [];
            for (const [k, n] of [['minecraft:sign_text_front', 'front_text'], ['minecraft:sign_text_back', 'back_text']] as const) { const v = ex?.[k]; if (v) { const t = parseTag(v); if (t.t === 'compound') parts.push([n, t]); } }
            const cur = blockEntityData(this, be); for (const [n, t] of parts) cur.v.set(n, t);
            if (ex?.['minecraft:waxed']) cur.v.set('is_waxed', { t: 'byte', v: 1 });
            loadBlockEntityData(this, be, cur);
          } catch (err) { console.warn('sign text', err); }
        }
        // SkullBlockEntity.applyImplicitComponents: the owner's profile and the note block sound
        if (be.type === 'skull') {
          const p = st.extra?.['minecraft:profile'], n = st.extra?.['minecraft:note_block_sound'];
          if (p) be.profile = p;
          if (n) { try { const t = parseTag(n); if (t.t === 'string' && t.v) be.noteSound = t.v.includes(':') ? t.v : 'minecraft:' + t.v; } catch { /* (not a sound id) */ } }
        }
        // DecoratedPotBlockEntity.applyImplicitComponents: the sherds on its sides
        if (be.type === 'decorated_pot') be.sherds = [...this.archaeology.potSides(st)];
        // BannerBlockEntity.applyImplicitComponents: the patterns, the item name and rarity of the banner placed
        if (be.type === 'banner') { if (st.patterns) be.patterns = st.patterns.map((l) => ({ ...l })); if (st.itemName) be.itemName = st.itemName; if (st.rarity) be.rarity = st.rarity; }
        this.survival.blockEntities.changed(be);
      }
    }
    // BlockItem.place: PLACED_BLOCK where it went, with the stack it came from
    this.advancements.usedOnLocation('placed_block', px, py, pz, st);
    this.mods.emit('blockPlace', { x: px, y: py, z: pz, block: 'minecraft:' + this.blocks.name(this.world.getState(px, py, pz)), item: 'minecraft:' + st.id });
    this.survival.consumeHeld();
    // SignBlock.setPlacedBy: a sign opens for writing unless it is waxed (its data and components already in it; the text
    // the port keeps is plain, so always editable: SignText.hasEditableText)
    this.signs.placed(state, px, py, pz);
    // CommandBlock.setPlacedBy: output tracked as the feedback rule says, a chain block always active (unless the item
    // carries data), then its power
    if (this.commandBlocks.isCommandBlock(state)) this.commandBlocks.placed(px, py, pz, !!bed);
    if (this.structureBlocks.isStructureBlock(state)) this.structureBlocks.placed(px, py, pz);
    // WitherSkullBlock.setPlacedBy: the last skull of a wither's pattern builds it
    const placedName = this.blocks.name(state);
    if (placedName === 'wither_skeleton_skull' || placedName === 'wither_skeleton_wall_skull') this.mobs.witherSkullPlaced(px, py, pz);
    // DriedGhastBlock.setPlacedBy: its own sound, wet or dry (its sound type has none for placing)
    if (placedName === 'dried_ghast') this.sounds.play(b.get(state, 'waterlogged') === 'true' ? 'block.dried_ghast.place_in_water' : 'block.dried_ghast.place', 1, 1, [px + 0.5, py + 0.5, pz + 0.5]);
    return true;
  }
  /**
   * ScaffoldingBlockItem.updatePlacementContext: scaffolding clicked with scaffolding goes up its column (from its top, along
   * the way the player faces; sneaking, straight out of the clicked face) into the first spot past the scaffolds that takes it,
   * no more than seven sideways. The spot and the way it went (-1: the spot as it was), or null.
   */
  private scaffoldSpot(px: number, py: number, pz: number, h: Hit, rc: { face: number; hitY: number; sneaking: boolean }): { pos: number[]; dir: number } | null {
    const w = this.world, b = this.blocks;
    if (b.name(w.getState(px, py, pz)) !== 'scaffolding') return this.placement.scaffoldDistance(px, py, pz) === 7 ? null : { pos: [px, py, pz], dir: -1 };
    // (BlockHitResult.isInside: the eyes are in the clicked block, so the face is the far one)
    const p = this.player, ey = p.y + p.eyeHeight, inside = Math.floor(p.x) === h.x && Math.floor(ey) === h.y && Math.floor(p.z) === h.z;
    const dir = rc.sneaking ? (inside ? OPP[h.face] : h.face) : h.face === 1 ? [3, 4, 2, 5][Math.floor(p.yaw / 90 + 0.5) & 3] : 1;
    const d = DIRS[dir], top = MIN_Y + HEIGHT - 1;
    let x = px + d[0], y = py + d[1], z = pz + d[2];
    for (let count = 0; count < 7;) {
      if (y < MIN_Y || y > top) { if (y > top) this.overlayMessage(this.uiAssets.tr('build.tooHigh', String(top)), false, 0xff5555); break; }
      const s = w.getState(x, y, z);
      if (b.name(s) !== 'scaffolding') return this.placement.canBeReplaced(s, 'scaffolding', rc, true) ? { pos: [x, y, z], dir } : null;
      x += d[0]; y += d[1]; z += d[2];
      if (dir >= 2) count++;
    }
    return null;
  }
  /** Entity.applyEffectsFromBlocks: every block cell the player's box reaches into hears about it (pressure plates) */
  private touchBlocks() { const b = this.player.box(); this.touchBox(b, this.mobs.player, this.player.onGround); this.portals.touch(b); }
  /** the same for any entity box (mobs, dropped items, arrows), with whether the entity stands on the ground (the box's bottom is its feet) */
  touchBox(b: number[], who: unknown = null, ground = false) {
    const E = 1e-5, was = this.sim.actor; this.sim.actor = who; this.sim.standing = ground; this.sim.standingY = b[1];
    try { for (let x = Math.floor(b[0] + E); x <= Math.floor(b[3] - E); x++) for (let y = Math.floor(b[1] + E); y <= Math.floor(b[4] - E); y++) for (let z = Math.floor(b[2] + E); z <= Math.floor(b[5] - E); z++) this.sim.entityInside(x, y, z); } finally { this.sim.actor = was; this.sim.standing = false; }
  }
  /** Minecraft.handleKeybinds (with Gui.handleKeybinds): what the key bindings do, once per tick while no screen is open */
  private handleKeybinds() {
    const k = this.options.keys, o = this.options, sv = this.survival;
    this.world.urgentEdits = true;
    while (k.togglePerspective.consumeClick()) {
      const first = o.cameraType === 0; o.cameraType = ((o.cameraType + 1) % 3) as 0 | 1 | 2;
      if (first !== (o.cameraType === 0)) this.checkEntityPostEffect();
    }
    while (k.smoothCamera.consumeClick()) o.smoothCamera = !o.smoothCamera;
    while (k.toggleGui.consumeClick()) o.hideGui = !o.hideGui;
    // Minecraft.handleKeybinds: the advancements screen
    while (k.advancements.consumeClick()) this.ui.open(new AdvancementsScreen(this, null));
    // (Minecraft.handleKeybinds: the social interactions of a server; in a world of the port's own there are none)
    // Gui.handleKeybinds: the Other Players screen, only on a server (its first-server toast goes away)
    while (k.otherPlayers.consumeClick()) {
      if (this.remote) { this.otherPlayersToast?.hide(); this.otherPlayersToast = null; this.ui.open(new SocialInteractionsScreen(this, null)); }
      else { const t = this.uiAssets.tr('multiplayer.other_players.not_available'); this.overlayMessage(t); this.narrator.saySystemNow(t); }
    }
    while (k.chat.consumeClick()) this.openChat('');
    if (!this.ui.screen && k.command.consumeClick()) this.openChat('/');
    while (k.toggleSpectatorShaderEffects.consumeClick()) this.spectatedEffectOn = !this.spectatedEffectOn;
    for (let i = 0; i < 9; i++) {
      const save = k.saveHotbar.isDown, load = k.loadHotbar.isDown;
      if (!k.hotbar[i].consumeClick()) continue;
      if (sv.spectator) { this.spectatorGui.onHotbarSelected(i); continue; }
      if (!sv.creative || this.ui.screen || (!load && !save)) this.selectSlot(i); else this.hotbarLoadOrSave(i, load, save);
    }
    // (on a server, a rider of a mount with an inventory asks the server to open it: PlayerCommand OPEN_INVENTORY)
    while (k.inventory.consumeClick()) { if (this.remote?.ride.hasInventory) this.remote.openMountInventory(); else this.openInventory(); }
    // (Minecraft.handleKeybinds: the quick actions dialog of the packs, over what is on screen)
    while (k.quickActions.consumeClick()) { const q = this.dialogOfTag('quick_actions', 'quick_actions'); if (q) this.showDialog(q, this.ui.screen); }
    k.playerList.drain(); k.friends.drain();
    while (k.swapOffhand.consumeClick()) if (!sv.spectator) { if (this.remote) this.remote.handAction(7); else sv.swapOffhand(); }
    while (k.drop.consumeClick()) if (!sv.spectator) { if (this.remote) { const all = this.controls.controlDown; this.remote.handAction(all ? 4 : 5); const s = sv.inv.items[sv.inv.selected]; if (s) sv.inv.shrink(sv.inv.selected, all ? s.count : 1); this.hand.swing(6); } else sv.dropHeld(this.controls.controlDown); }
    let instant = false;
    if (sv.usingItem) {
      // MultiPlayerGameMode.releaseUsingItem: letting go of the use key shoots a drawn bow and lowers a shield
      if (!k.use.isDown) sv.releaseUse();
      k.attack.drain(); k.use.drain(); k.pickItem.drain();
    } else {
      while (k.attack.consumeClick()) if (this.startAttack()) instant = true;
      while (k.use.consumeClick()) this.startUseItem();
      while (k.pickItem.consumeClick()) this.pickBlock();
      if (sv.spectator) while (k.spectatorHotbar.consumeClick()) this.spectatorGui.onHotbarActionKeyPressed();
      else k.spectatorHotbar.drain();
    }
    if (k.use.isDown && this.rightClickDelay === 0 && !sv.usingItem) this.startUseItem();
    this.continueAttack(!this.ui.screen && !instant && k.attack.isDown && this.controls.mouseGrabbed);
    this.world.urgentEdits = false;
  }
  /** LivingEntity.swing with the held item's attack animation (a whack, or a spear's stab) */
  private swingAttack() { const id = this.hotbar[this.slot]?.id; this.hand.swing(this.itemData.swingDuration(id), 0, this.itemData.swingType(id)); this.remote?.punch(); }
  private targetBlock(): Hit | null { const h = this.hit; return h && !(this.info.flags[this.world.getState(h.x, h.y, h.z)] & F.AIR) ? h : null; }
  /** MultiPlayerGameMode.destroyBlock for a player with instabuild: some tools (swords, tridents, maces) do not break blocks in creative */
  private creativeDestroy(h: Hit) {
    // DebugStickItem.canDestroyBlock: never; the click picks the next property instead
    if (this.hotbar[this.slot]?.id === 'debug_stick') { this.debugStick(h, false); return; }
    // (a mod may keep the block)
    if (this.mods.emit('blockBreak', { x: h.x, y: h.y, z: h.z, block: 'minecraft:' + this.blocks.name(h.state), creative: true }).cancelled) return;
    const tool = this.itemData.get(this.hotbar[this.slot]?.id, 'tool');
    if (tool && tool.can_destroy_blocks_in_creative === false) return;
    // (a game master block only for one who may use it)
    if (GAME_MASTER_BLOCKS.has(this.blocks.name(h.state)) && !this.commandBlocks.canUse()) return;
    // (on a server: MultiPlayerGameMode.destroyBlockInCreative, predicted here, done there)
    if (this.remote) { this.remote.dig(0, h.x, h.y, h.z, h.face); this.remote.predictBreak(h.x, h.y, h.z); return; }
    this.breakBlock(h.x, h.y, h.z);
  }
  /**
   * DebugStickItem.handleInteraction (a creative player with cheats only): a click picks the next property of the block
   * (the one before while sneaking), kept per kind of block in the stick's debug_stick_state; a use sets the picked one to
   * its next value (flags 18: nothing around is told). What it did is said over the hotbar.
   */
  private debugStick(h: Hit, cycle: boolean): boolean {
    const sv = this.survival, st = sv.inv.held; if (!st || !this.commandBlocks.canUse()) return false;
    const b = this.blocks, s = this.world.getState(h.x, h.y, h.z), block = b.stateBlock[s], id = 'minecraft:' + b.names[block];
    const props = [...b.props[block]].sort((p, q) => (p[0] < q[0] ? -1 : p[0] > q[0] ? 1 : 0));
    if (!props.length) { this.overlayMessage(this.uiAssets.tr('item.minecraft.debug_stick.empty', id)); return false; }
    // (the stick's state: block id to property name, kept with the item as its component)
    const key = 'minecraft:debug_stick_state', map = new Map<string, string>();
    try { const raw = st.extra?.[key]; if (raw) for (const [k, v] of readCompound(raw, 0).tag.v) if (v.t === 'string') map.set(k, String(v.v)); } catch { /* left as it is */ }
    const back = this.input.shift, names = props.map((p) => p[0]);
    // Util.findNextInIterable and findPreviousInIterable: after (or before) the one given, round the end; the first for none
    const step = <T>(list: T[], cur: T | undefined): T => { const i = cur === undefined ? -1 : list.indexOf(cur); if (i < 0) return back ? list[list.length - 1] : list[0]; return list[(i + (back ? list.length - 1 : 1)) % list.length]; };
    let prop = map.get(id);
    if (prop !== undefined && !names.includes(prop)) prop = undefined;
    if (cycle) {
      prop ??= names[0];
      const values = props.find((p) => p[0] === prop)![1], ns = b.with(s, prop, step(values, b.get(s, prop)));
      this.sim.setBlock(h.x, h.y, h.z, ns, 18);
      this.overlayMessage(this.uiAssets.tr('item.minecraft.debug_stick.update', prop, b.get(ns, prop) ?? ''));
    } else {
      prop = prop === undefined ? (back ? names[names.length - 1] : names[0]) : step(names, prop);
      map.set(id, prop);
      st.extra = { ...(st.extra ?? {}), [key]: '{' + [...map].map(([k, v]) => JSON.stringify(k) + ':' + JSON.stringify(v)).join(',') + '}' };
      this.overlayMessage(this.uiAssets.tr('item.minecraft.debug_stick.select', prop, b.get(s, prop) ?? ''));
    }
    return true;
  }
  /** Player.blockActionRestricted: a spectator breaks nothing, an adventure player only what the main hand's can_break names */
  private blockActionRestricted(h: Hit): boolean {
    const sv = this.survival;
    if (sv.mayBuild) return false;
    if (sv.spectator) return true;
    return !adventureAllows(this, sv.inv.items[sv.inv.selected], 'can_break', h.x, h.y, h.z);
  }
  private startAttack(): boolean {
    if (this.missTime > 0) return false;
    // LocalPlayer.isHandsBusy: the hands are on the paddles
    if (this.boats.handsBusy()) return false;
    const sv = this.survival;
    // on a server: the blow (or a spectator's going into what was clicked) is the server's to deal; the arm swings here
    if (this.remote && this.mobHit) {
      if (sv.spectator) { this.remote.spectate(this.mobHit.remoteId); return true; }
      this.remote.attack(this.mobHit.remoteId); sv.resetAttackStrength();
      if (sv.creative) this.destroyDelay = 5;
      this.swingAttack();
      return false;
    }
    // ServerPlayer.attack for a spectator: the camera goes into what was clicked
    if (sv.spectator) { if (this.mobHit) this.setCamera(this.cmdEntities.mob(this.mobHit)); return true; }
    // Player.cannotAttackWithItem: a spear does nothing until its swing has recharged
    const held = this.hotbar[this.slot];
    if (this.spears.cannotAttack(held, 0)) return false;
    // MultiPlayerGameMode.piercingAttack: a spear stabs along its reach, whatever the crosshair is on (and digs nothing)
    if (held && this.itemData.get(held.id, 'piercing_weapon')) { this.spears.stab(held); this.swingAttack(); return true; }
    // ServerGamePacketListenerImpl.handleAttack: an entity outside the world border takes no blow (the arm swings all the same)
    const te = this.targetEntityAt();
    if (te && !this.border.within(te[0], te[1])) { sv.resetAttackStrength(); this.swingAttack(); return false; }
    if (this.crystalHit) {
      // Player.attack on an end crystal: it goes up (a creative player breaks even an invulnerable one)
      this.endFight.hurt(this.crystalHit, 'player', false, sv.creative); sv.resetAttackStrength();
      this.swingAttack();
      return false;
    }
    if (this.mobHit) {
      // Minecraft.startAttack on an entity: MultiPlayerGameMode.attack (the swing starts to recharge), then the arm swings
      // (on a dragon, the blow lands on the part the crosshair is on)
      if (this.mobHitPart && this.mobHit instanceof EnderDragon) this.mobHit.hitPart = this.mobHitPart;
      this.mobs.attack(this.mobHit); sv.resetAttackStrength();
      if (sv.creative) this.destroyDelay = 5;
      this.swingAttack();
      return false;
    }
    if (this.paintingHit) {
      // Player.attack on a painting: it drops (BlockAttachedEntity.hurtServer)
      this.paintings.kill(this.paintingHit, 'player'); sv.resetAttackStrength();
      this.swingAttack();
      return false;
    }
    if (this.frameHit) {
      // Player.attack on an item frame: its item comes out, or it drops
      this.itemFrames.attack(this.frameHit); sv.resetAttackStrength();
      this.swingAttack();
      return false;
    }
    if (this.cushionHit) {
      // Player.attack on a cushion: it breaks (BlockAttachedEntity.hurtServer)
      this.cushions.attack(this.cushionHit); sv.resetAttackStrength();
      this.swingAttack();
      return false;
    }
    if (this.interactionHit) {
      // Player.attack on an interaction: it keeps who hit it (Interaction.skipAttackInteraction) and takes no harm
      this.displays.attack(this.interactionHit); sv.resetAttackStrength();
      this.swingAttack();
      return false;
    }
    if (this.bulletHit) {
      // Player.attack on a shulker's bullet: any blow destroys it (ShulkerBullet.hurtServer)
      this.projectiles.hurtBullet(this.bulletHit); sv.resetAttackStrength();
      this.swingAttack();
      return false;
    }
    if (this.ballHit) {
      // Player.attack on a redirectable projectile: ProjectileDeflection.AIM_DEFLECT, with a sound and no damage
      this.projectiles.deflect(this.ballHit); sv.resetAttackStrength();
      this.sounds.play('entity.player.attack.nodamage', 1, 1, [this.player.x, this.player.y, this.player.z]);
      this.swingAttack();
      return false;
    }
    if (this.knotHit) {
      this.mobs.attackKnot(this.knotHit); sv.resetAttackStrength();
      this.swingAttack();
      return false;
    }
    if (this.cartHit) {
      this.carts.attack(this.cartHit); sv.resetAttackStrength();
      if (sv.creative) this.destroyDelay = 5;
      this.swingAttack();
      return false;
    }
    if (this.boatHit) {
      this.boats.attack(this.boatHit); sv.resetAttackStrength();
      if (sv.creative) this.destroyDelay = 5;
      this.swingAttack();
      return false;
    }
    const h = this.targetBlock(); let end = false;
    if (h) {
      // startDestroyBlock: at once with instabuild, else digging begins; an adventure player may not dig (Player.blockActionRestricted),
      // nor anyone a block outside the world border
      if (this.blockActionRestricted(h) || !this.border.within(h.x, h.z)) { /* only the arm swings */ } else if (sv.creative) { this.creativeDestroy(h); this.destroyDelay = 5; } else sv.startDestroy(h);
      if (this.info.flags[this.world.getState(h.x, h.y, h.z)] & F.AIR) end = true;
    } else { if (!sv.creative) this.missTime = 10; sv.resetAttackStrength(); } // a miss; creative has no miss time
    this.swingAttack();
    return end;
  }
  private continueAttack(down: boolean) {
    if (!down) this.missTime = 0;
    if (this.missTime > 0 || this.survival.usingItem) return;
    // a piercing weapon (a spear) does not dig: holding the key does nothing more
    if (this.itemData.get(this.hotbar[this.slot]?.id, 'piercing_weapon')) return;
    const sv = this.survival, h = down ? this.hit : null;
    if (!h || this.blockActionRestricted(h)) { sv.stopDestroy(); return; }
    // (continueDestroyBlock: a block outside the world border is not started on)
    if (!this.border.within(h.x, h.z) && !(sv.destroying && sv.destroyX === h.x && sv.destroyY === h.y && sv.destroyZ === h.z)) return;
    if (this.info.flags[this.world.getState(h.x, h.y, h.z)] & F.AIR) return;
    if (sv.creative) {
      // continueDestroyBlock (instabuild): one block every six ticks while the key is held
      if (this.destroyDelay > 0) this.destroyDelay--; else { this.destroyDelay = 5; this.creativeDestroy(h); }
      this.swingAttack();
    } else if (sv.continueDestroy(h)) this.swingAttack();
  }
  /** Minecraft.startUseItem: the main hand first, then the off hand, until one of them does something */
  private startUseItem() {
    const sv = this.survival, inv = sv.inv;
    // nothing can be used while a block is being dug
    if (sv.destroying) return;
    this.rightClickDelay = 4;
    if (this.remote) { this.remoteUse(); return; }
    // LocalPlayer.isHandsBusy: rowing
    if (this.boats.handsBusy()) return;
    if (sv.spectator) {
      // ServerPlayerGameMode.useItemOn: a spectator opens what has a menu (to look, not to touch), nothing else
      const h = this.hit; if (h && !this.mobHit && this.border.within(h.x, h.z) && this.hasMenu(h.state, h.x, h.y, h.z)) this.openMenu(h.x, h.y, h.z, h.state, true);
      return;
    }
    for (let hand = 0; hand < 2; hand++) {
      inv.hand = hand;
      try { if (this.useHand(hand)) return; } finally { inv.hand = 0; }
    }
  }
  /**
   * JukeboxBlock.useItemOn and useWithoutItem: a disc in the hand goes into an empty jukebox; a jukebox with a disc gives
   * it back (to the main hand's click only, as for every use without an item).
   */
  /**
   * CakeBlock.useItemOn: a candle on a cake not yet bitten makes a candle cake. CandleCakeBlock.useItemOn: flint and steel and
   * fire charges light it (ItemStack.useOn), an empty hand on its top half blows a lit candle out. Then useWithoutItem (the
   * main hand only): CakeBlock.eat, a slice for two hunger points while the player can eat (a candle cake becomes a cake with
   * a slice gone, and the candle drops).
   */
  private useCake(h: Hit, held: ItemStack | null, hand: number): number {
    const b = this.blocks, name = b.name(h.state), sv = this.survival, candleCake = this.info.isA(name, 'CandleCakeBlock'), at: [number, number, number] = [h.x + 0.5, h.y + 0.5, h.z + 0.5];
    if (name !== 'cake' && !candleCake) return 0;
    if (!candleCake) {
      if (held && sv.items.inTag(held.id, 'candles') && b.get(h.state, 'bites') === '0' && this.info.isA(this.assets.items?.[held.id]?.block ?? '', 'CandleBlock')) {
        const cake = held.id === 'candle' ? 'candle_cake' : held.id + '_cake';
        if (!b.has(cake)) return 0;
        sv.stats.award('used', held.id);
        if (!sv.creative) sv.consumeHeld();
        this.sounds.play('block.cake.add_candle', 1, 1, at);
        this.sim.setBlock(h.x, h.y, h.z, b.id(cake), 3);
        this.vibes.atBlock('block_change', h.x, h.y, h.z, this.mobs.player);
        return 1;
      }
    } else {
      if (held && (held.id === 'flint_and_steel' || held.id === 'fire_charge')) return 0;
      if (h.py - h.y > 0.5 && !held && b.get(h.state, 'lit') === 'true') {
        this.sim.setBlock(h.x, h.y, h.z, b.with(h.state, 'lit', 'false'), 11); this.candleSmoke(h.x, h.y, h.z, h.state);
        this.sounds.play('block.candle.extinguish', 1, 1, at);
        this.vibes.atBlock('block_change', h.x, h.y, h.z, this.mobs.player);
        return 1;
      }
    }
    // (InteractionResult.TRY_WITH_EMPTY_HAND: useWithoutItem is asked for the main hand only)
    if (hand !== 0 || !(sv.invulnerable || sv.food < 20)) return 0;
    sv.stats.custom('eat_cake_slice');
    sv.eat(2, Math.fround(2 * Math.fround(0.1) * 2));
    const cake = candleCake ? b.id('cake') : h.state, bites = +b.get(cake, 'bites')!;
    // (CakeBlock.eat: GameEvent.EAT, and BLOCK_DESTROY with the last slice)
    this.vibes.atBlock('eat', h.x, h.y, h.z, this.mobs.player);
    if (bites < 6) this.sim.setBlock(h.x, h.y, h.z, b.with(cake, 'bites', String(bites + 1)), 3);
    else { this.sim.setBlock(h.x, h.y, h.z, this.sim.legacyBlock(this.info.fluid[h.state]), 3); this.vibes.atBlock('block_destroy', h.x, h.y, h.z, this.mobs.player); }
    // (Block.dropResources of the candle cake: its candle)
    if (candleCake) this.sim.dropResources(h.state, h.x, h.y, h.z);
    return 1;
  }
  /**
   * PumpkinBlock.useItemOn with shears: the face clicked is carved (from above or below, the side the player looks from), and
   * the seeds (the carve/pumpkin loot table) fall out of it towards the player
   */
  private carvePumpkin(h: Hit): number {
    const sv = this.survival, b = this.blocks, x = h.x, y = h.y, z = h.z;
    const face = h.face <= 1 ? OPP[horizontalFacing(this.player.yaw)] : h.face, d = DIRS[face], R = Math.random;
    for (const st of sv.loot.table('carve/pumpkin', { state: h.state, x, y, z, tool: sv.inv.held, entity: true })) {
      sv.entities.spawn(x + 0.5 + d[0] * 0.65, y + 0.1, z + 0.5 + d[2] * 0.65, st, 0.05 * d[0] + R() * 0.02, 0.05, 0.05 * d[2] + R() * 0.02);
    }
    this.sounds.play('block.pumpkin.carve', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
    this.sim.setBlock(x, y, z, b.id('carved_pumpkin', { facing: ['down', 'up', 'north', 'south', 'west', 'east'][face] }), 11);
    sv.stats.award('used', 'shears');
    sv.damageHeld(1);
    this.vibes.atBlock('shear', x, y, z, this.mobs.player);
    return 1;
  }
  /** the smoke of a candle (or candle cake) that was blown out, one wisp from each wick */
  private candleSmoke(x: number, y: number, z: number, state: number) {
    for (const o of candleWicks(this.blocks.name(state), this.blocks.get(state, 'candles'))) this.effects.spawn('smoke', x + o[0], y + o[1], z + o[2], 0, Math.fround(0.1), 0);
  }
  /**
   * FlowerPotBlock.useItemOn: a plant that fits goes into an empty pot (a pot that has one keeps it); useWithoutItem (the
   * main hand, also with an item that does not fit): the plant comes out into the inventory, or drops
   */
  private useFlowerPot(h: Hit, held: ItemStack | null, hand: number): number {
    const b = this.blocks, name = b.name(h.state), sv = this.survival;
    if (!this.info.isA(name, 'FlowerPotBlock')) return 0;
    const empty = name === 'flower_pot', plant = held ? this.assets.items?.[held.id]?.block : undefined;
    // (FlowerPotBlock.POTTED_BY_CONTENT: potted_ and the plant, an azalea's pot named for its bush)
    const potted = plant ? [`potted_${plant}`, `potted_${plant}_bush`].find((n) => b.has(n) && this.info.isA(n, 'FlowerPotBlock')) : undefined;
    if (potted) {
      if (!empty) return 2;
      this.sim.setBlock(h.x, h.y, h.z, b.id(potted), 3);
      this.vibes.atBlock('block_change', h.x, h.y, h.z, this.mobs.player);
      sv.stats.custom('pot_flower');
      if (!sv.creative) sv.consumeHeld();
      return 1;
    }
    if (hand !== 0) return 0;
    if (empty) return 2;
    const content = name.slice('potted_'.length), block = b.has(content) ? content : content.replace(/_bush$/, ''), st: ItemStack = { id: this.info.blockData.get(block)?.item || block, count: 1 };
    if (!sv.inv.add(st)) sv.throwItem(st);
    sv.stats.custom('pot_flower');
    this.sim.setBlock(h.x, h.y, h.z, b.id('flower_pot'), 3);
    this.vibes.atBlock('block_change', h.x, h.y, h.z, this.mobs.player);
    return 1;
  }
  /** CampfireBlock.useItemOn: food that cooks on a campfire goes onto it while it has room (else it is taken in for nothing) */
  /**
   * CopperGolemStatueBlock.useItemOn: anything but an axe turns a statue to its next pose (with the sound of a golem becoming a
   * statue); on statues that still weather, honeycomb waxes instead, and an axe on one of new copper brings the golem back
   * (WeatheringCopperGolemStatueBlock: CopperGolemStatueBlockEntity.removeStatue, with its name, facing the statue's way)
   */
  private useStatue(h: Hit, held: ItemStack | null): number {
    const b = this.blocks, name = b.name(h.state);
    if (!this.info.isA(name, 'CopperGolemStatueBlock')) return 0;
    const axe = !!held && this.survival.items.inTag(held.id, 'axes'), weathering = this.sim.copper.ageOf(h.state) >= 0;
    if (axe) {
      if (!weathering || this.sim.copper.ageOf(h.state) !== 0) return 0;
      const be = this.survival.blockEntities.get(h.x, h.y, h.z);
      const yRot = ({ south: 0, west: 90, north: 180, east: 270 } as Record<string, number>)[b.get(h.state, 'facing') ?? 'north'] ?? 0;
      const m = this.mobs.spawn('copper_golem', h.x + 0.5, h.y, h.z + 0.5, false, yRot, undefined, 'triggered', undefined, false);
      if (!m) return 0;
      if (be?.customName !== undefined) m.data.customName = be.customName;
      (m as CopperGolem).playSpawnSound();
      this.survival.damageHeld(1);
      this.sim.removeBlock(h.x, h.y, h.z);
      return 1;
    }
    if (weathering && held?.id === 'honeycomb') return 0;
    this.sounds.play('entity.copper_golem_become_statue', 1, 1, [h.x + 0.5, h.y + 0.5, h.z + 0.5]);
    this.sim.setBlock(h.x, h.y, h.z, this.sim.cycle(h.state, 'copper_golem_pose'), 3);
    this.vibes.atBlock('block_change', h.x, h.y, h.z, this.mobs.player);
    return 1;
  }
  private useCampfire(h: Hit, held: ItemStack | null): number {
    if (!held || !this.info.isA(this.blocks.name(h.state), 'CampfireBlock')) return 0;
    const bes = this.survival.blockEntities;
    if (!bes.cookingRecipe('campfire', held.id)) return 0;
    const e = bes.ensure(h.x, h.y, h.z); if (!e) return 0;
    if (!bes.placeFood(e, held, this.survival.creative, this.mobs.player)) return 2;
    if (held.count <= 0) this.survival.inv.items[this.survival.inv.heldSlot] = null;
    this.survival.stats.custom('interact_with_campfire');
    return 1;
  }
  /**
   * ChiseledBookShelfBlock.useItemOn and useWithoutItem: on its front, a book goes into the slot clicked (two rows of three);
   * with anything else in the main hand, or on a slot that has one, the book there comes out
   */
  private useBookshelf(h: Hit, held: ItemStack | null, hand: number): number {
    const b = this.blocks, sv = this.survival, name = b.name(h.state);
    if (!this.info.isA(name, 'ChiseledBookShelfBlock')) return 0;
    const e = sv.blockEntities.ensure(h.x, h.y, h.z); if (!e) return 0;
    // SelectableSlotContainer.getHitSlot: only the front counts; the column from the left as you face it, the row from the top
    const facing = b.get(h.state, 'facing')!; if (['down', 'up', 'north', 'south', 'west', 'east'][h.face] !== facing) return 0;
    const rx = h.px - h.x, ry = h.py - h.y, rz = h.pz - h.z;
    const u = facing === 'north' ? 1 - rx : facing === 'south' ? rx : facing === 'west' ? rz : 1 - rz;
    const section = (v: number, n: number) => Math.min(Math.max(Math.floor((Math.fround(v) * 16) / (16 / n)), 0), n - 1);
    const slot = section(u, 3) + section(1 - ry, 2) * 3, at: [number, number, number] = [h.x + 0.5, h.y + 0.5, h.z + 0.5];
    const book = !!held && sv.items.inTag(held.id, 'bookshelf_books');
    if (book && !e.items![slot]) {
      this.sounds.play(held!.id === 'enchanted_book' ? 'block.chiseled_bookshelf.insert.enchanted' : 'block.chiseled_bookshelf.insert', 1, 1, at);
      const one = { ...held!, count: 1 }; sv.stats.award('used', held!.id); if (!sv.creative) sv.consumeHeld();
      sv.blockEntities.bookshelfSet(e, slot, one);
      return 1;
    }
    if (hand !== 0) return 0;
    const st = e.items![slot]; if (!st) return 2;
    sv.blockEntities.bookshelfSet(e, slot, null);
    this.sounds.play(st.id === 'enchanted_book' ? 'block.chiseled_bookshelf.pickup.enchanted' : 'block.chiseled_bookshelf.pickup', 1, 1, at);
    if (!sv.inv.add(st)) sv.throwItem(st);
    this.vibes.atBlock('block_change', h.x, h.y, h.z, this.mobs.player);
    return 1;
  }
  private useJukebox(x: number, y: number, z: number, state: number, hand: number): number {
    const sv = this.survival, bes = sv.blockEntities, e = bes.ensure(x, y, z); if (!e) return 0;
    if (this.blocks.get(state, 'has_record') === 'true') { if (hand !== 0) return 0; bes.jukeboxPop(e); return 1; }
    const held = sv.inv.held;
    if (!held || !bes.songOf(held)) return 0;
    const disc = sv.items.copy(held, 1);
    sv.consumeHeld(1);
    bes.jukeboxSet(e, disc);
    // JukeboxPlayable.tryInsertIntoJukebox: the play_record statistic
    sv.stats.custom('play_record');
    this.vibes.atBlock('block_change', x, y, z, this.mobs.player, this.world.getState(x, y, z));
    return 1;
  }
  /** one hand's turn of startUseItem; true when the use ends here (the blocks it uses know who used them, for their game events) */
  /** the block column of the entity under the crosshair (ServerGamePacketListenerImpl: Entity.blockPosition), or null */
  private targetEntityAt(): [number, number] | null {
    const e = (this.mobHit ?? this.crystalHit ?? this.cartHit ?? this.boatHit ?? this.knotHit ?? this.ballHit ?? this.bulletHit ?? this.frameHit ?? this.paintingHit ?? this.interactionHit ?? this.cushionHit) as { x: number; z: number } | null;
    return e ? [Math.floor(e.x), Math.floor(e.z)] : null;
  }
  private useHand(hand: number): boolean {
    const was = this.sim.actor; this.sim.actor = this.mobs.player;
    try { return this.useHandWith(hand); } finally { this.sim.actor = was; }
  }
  private useHandWith(hand: number): boolean {
    const sv = this.survival, inv = sv.inv, held = inv.held, h = this.hit, heldBefore = held ? sv.items.copy(held) : null;
    const swing = () => this.hand.swing(this.itemData.swingDuration(held?.id, 'interact_animation'), hand, this.itemData.swingType(held?.id, 'interact_animation'));
    // Minecraft.startUseItem: an entity outside the world border is not used, nor anything else then; a block there fails
    // (MultiPlayerGameMode.useItemOn), which ends the use too
    const te = this.targetEntityAt();
    if (te && !this.border.within(te[0], te[1])) return true;
    if (!te && h && !this.border.within(h.x, h.z)) return true;
    // Player.interactOn (26.4): an entity is not used while what is in the hand cools down (the item's own use is next)
    if (held && sv.isOnCooldown(held.id) && (this.mobHit || this.frameHit || this.cushionHit || this.interactionHit || this.knotHit || this.cartHit || this.boatHit)) { /* PASS */ }
    else if (this.mobHit) {
      // an entity under the crosshair is used first (shears, buckets, food); ServerGamePacketListenerImpl.performInteraction:
      // PLAYER_INTERACTED_WITH_ENTITY with the item as it was
      const target = this.mobHit;
      if (this.mobs.interact(target)) { swing(); this.advancements.itemEntity('player_interacted_with_entity', heldBefore, this.advancements.mobEnt(target)); return true; }
    } else if (this.frameHit) {
      // ItemFrame.interact: the hand's item goes in, or the item turns
      if (this.itemFrames.interact(this.frameHit)) { swing(); return true; }
    } else if (this.cushionHit) {
      // Cushion.interact: sat on (PASS while sneaking or where someone sits: the item is used instead)
      if (this.cushions.interact(this.cushionHit)) { swing(); return true; }
    } else if (this.interactionHit) {
      // Interaction.interact: it keeps who used it; the arm swings only if it responds, and nothing else is used
      if (this.displays.interact(this.interactionHit)) swing();
      return true;
    } else if (this.knotHit) {
      // LeashFenceKnotEntity.interact
      if (hand === 0 && this.mobs.knotInteract(this.knotHit)) { swing(); return true; }
    } else if (this.cartHit) {
      // Entity.interact: only the main hand's turn counts for carts (the furnace cart looks at what that hand holds)
      if (hand === 0 && this.carts.interact(this.cartHit)) { swing(); return true; }
    } else if (this.boatHit) {
      // AbstractBoat.interact: getting in, or a chest boat's chest (the same for either hand, so the main hand's turn)
      if (hand === 0 && this.boats.interact(this.boatHit)) { swing(); return true; }
    } else if (h) {
      // MultiPlayerGameMode.performUseItemOn: the block reacts first, unless the player sneaks with something in a hand
      const count = held ? held.count : 0, sneaking = this.input.shift && (!!inv.items[inv.selected] || !!inv.items[40]);
      // (withoutItem: the block was used without the item, BlockBehaviour.useWithoutItem: no ITEM_USED_ON_BLOCK then)
      let result = 0, withoutItem = false;
      // TntBlock.useItemOn: flint and steel or a fire charge lights the fuse
      if (!sneaking && held && (held.id === 'flint_and_steel' || held.id === 'fire_charge') && this.blocks.name(h.state) === 'tnt') result = this.igniteTnt(h, held);
      if (result === 0 && !sneaking && this.info.isA(this.blocks.name(h.state), 'JukeboxBlock')) { const had = this.blocks.get(h.state, 'has_record') === 'true'; result = this.useJukebox(h.x, h.y, h.z, h.state, hand); withoutItem = had; }
      if (result === 0 && !sneaking && this.blocks.name(h.state) === 'composter') result = this.composter.use(h.x, h.y, h.z, h.state, hand);
      // BeehiveBlock.useItemOn: shears or a bottle on a hive full of honey
      if (result === 0 && !sneaking && held && this.mobs.world.blockTag(h.state, 'beehives')) result = this.beehives.useItemOn(h.x, h.y, h.z, h.state, held);
      // PumpkinBlock.useItemOn: shears carve a pumpkin
      if (result === 0 && !sneaking && held?.id === 'shears' && this.blocks.name(h.state) === 'pumpkin') result = this.carvePumpkin(h);
      // AbstractCauldronBlock.useItemOn (CauldronInteractions); a refused lava bucket under water still ends the use
      if (result === 0 && !sneaking) { const c = this.itemUse.cauldron(h); if (c === 2) return true; result = c; }
      // FenceBlock.useWithoutItem and LeadItem.useOn: the player's mobs on leads are tied to the fence
      if (result === 0 && hand === 0 && (!sneaking || held?.id === 'lead') && (this.worldgen.blockTags['minecraft:fences'] ?? []).includes('minecraft:' + this.blocks.name(h.state)) && this.mobs.bindPlayerMobs(h.x, h.y, h.z)) { result = 1; withoutItem = true; }
      // SignBlock.useItemOn and useWithoutItem: dyes and ink on the text, or the text opens for editing
      if (result === 0 && !sneaking) result = this.signs.use(h, held, hand);
      // RespawnAnchorBlock.useItemOn and useWithoutItem
      if (result === 0 && !sneaking && this.blocks.name(h.state) === 'respawn_anchor') result = this.sleep.useAnchor(h.x, h.y, h.z, h.state, held, hand);
      // CakeBlock and CandleCakeBlock.useItemOn and useWithoutItem: a candle onto a whole cake, a slice eaten, a candle blown out
      if (result === 0 && !sneaking) result = this.useCake(h, held, hand);
      // FlowerPotBlock, CampfireBlock and ChiseledBookShelfBlock.useItemOn and useWithoutItem (2: taken in, but no swing)
      for (const use of [() => this.useStatue(h, held), () => this.useFlowerPot(h, held, hand), () => this.useCampfire(h, held), () => this.useBookshelf(h, held, hand), () => this.archaeology.usePot(h, held, hand), () => this.trials.useVault(h, held), () => this.books.use(h, held, hand), () => this.shelves.use(h, held, hand)]) {
        if (result !== 0 || sneaking) break;
        const r = use(); if (r === 2) return true; result = r;
      }
      const litCandle = this.info.isA(this.blocks.name(h.state), 'CandleBlock') && this.blocks.get(h.state, 'lit') === 'true';
      if (result === 0 && !sneaking) { result = this.sim.useBlock(h.x, h.y, h.z, { facing: horizontalFacing(this.player.yaw), emptyHand: !held, face: h.face, hitY: h.py - h.y, offhand: hand === 1, holdsBlock: !!held && !!this.assets.items?.[held.id]?.block }); withoutItem = true; }
      // AbstractCandleBlock.extinguish: a wisp of smoke off every wick
      if (result === 1 && litCandle && this.blocks.get(this.world.getState(h.x, h.y, h.z), 'lit') === 'false') this.candleSmoke(h.x, h.y, h.z, h.state);
      // ItemStack.useOn: tools that change the block, bone meal, then block items (not for those who may not build, nor with
      // an item that is cooling down)
      // (ItemStack.useOn: an adventure player only on a block that the item's can_place_on names)
      const usable = !!held && (sv.mayBuild || (!sv.spectator && adventureAllows(this, held, 'can_place_on', h.x, h.y, h.z))) && !sv.isOnCooldown(held.id), before = result;
      if (result === 0 && usable && held && this.sim.rails.shape[h.state] >= 0) result = this.carts.place(held.id, h.x, h.y, h.z, h.state);
      // BrushItem.useOn: brushing starts on whatever block is looked at (InteractionResult.CONSUME: no swing)
      if (result === 0 && usable && held?.id === 'brush') { sv.stats.award('used', 'brush'); sv.startBrush(); this.hand.itemUsed(hand); return true; }
      // DebugStickItem.useOn: the picked property to its next value (FAIL where it may not: nothing more happens)
      if (result === 0 && usable && held?.id === 'debug_stick') { if (!this.debugStick(h, true)) return false; result = 1; }
      if (result === 0 && usable) { result = this.itemUse.useOn(h); if (result === 2) return false; }
      // (PlaceOnWaterBlockItem.useOn: lily pads and frogspawn are not put on the block clicked, but where Item.use finds water)
      if (result === 0 && usable && held && !PLACE_ON_WATER.has(held.id) && this.useItem(h)) result = 1;
      // ItemStack.useOn: an item that did something counts as used (a block placed, a field tilled, a rail laid)
      if (before === 0 && result === 1 && held) sv.stats.award('used', held.id);
      // ServerPlayerGameMode.useItemOn: ITEM_USED_ON_BLOCK when the block took what was in hand, or the item did its work on it
      if (result === 1 && heldBefore && (before === 0 || !withoutItem)) this.advancements.usedOnLocation('item_used_on_block', h.x, h.y, h.z, heldBefore);
      // (DEFAULT_BLOCK_USE: the block used without the item, by the main hand; ServerGamePacketListenerImpl.handleUseItemOn:
      // ANY_BLOCK_USE for any use that did something, with the stack that was in hand, now perhaps used up)
      if (result === 1 && before === 1 && withoutItem && hand === 0) this.advancements.usedOnLocation('default_block_use', h.x, h.y, h.z, null);
      if (result === 1) this.advancements.usedOnLocation('any_block_use', h.x, h.y, h.z, held && inv.held === held ? held : null);
      // ServerGamePacketListenerImpl.handleUseItemOn: a block (or bucket) that found no room on top of the highest layer says why
      const top = MIN_Y + HEIGHT - 1;
      if (result === 0 && h.face === 1 && h.y >= top && held && !sv.isOnCooldown(held.id) && (!!this.assets.items?.[held.id]?.block || held.id.endsWith('bucket'))) this.overlayMessage(this.uiAssets.tr('build.tooHigh', String(top)), false, 0xff5555);
      if (result === 1) {
        swing();
        // the item is shown anew when its count changed (and always for creative players, whose items do not run out)
        const now = inv.held;
        if (held && now && (now.count !== count || sv.creative)) this.hand.itemUsed(hand);
        return true;
      }
    }
    if (!held) return false;
    // PlaceOnWaterBlockItem.use: lily pads and frogspawn go on top of what the look meets, water sources counted (the block
    // above it, as if its top were clicked: on water where they may stand). (It goes past ItemStack.useOn, so an adventure
    // player may put them down too.)
    if (PLACE_ON_WATER.has(held.id) && !sv.spectator && !sv.isOnCooldown(held.id)) {
      const p = this.player, e = p.look(), fh = this.clip(p.x, p.y + p.eyeHeight, p.z, e[0], e[1], e[2], this.reach, true);
      if (fh && this.border.within(fh.x, fh.z)) {
        const above: Hit = { ...fh, y: fh.y + 1, state: this.world.getState(fh.x, fh.y + 1, fh.z) };
        if (this.useItem(above)) { sv.stats.award('used', held.id); swing(); this.hand.itemUsed(hand); return true; }
      }
      return false;
    }
    // Item.use: buckets and spawn eggs, then what is eaten, worn, drawn or held up
    // (each of these items counts as used when it did something: BucketItem, SpawnEggItem, ProjectileItem and the rest)
    if (this.itemUse.use() === 1) { sv.stats.award('used', held.id); swing(); this.hand.itemUsed(hand); return true; }
    const used = sv.startUse();
    if (used) { if (used === 1) swing(); this.hand.itemUsed(hand); return true; }
    return false;
  }
  /** TntBlock.useItemOn with flint and steel or a fire charge: 1 when the fuse burns */
  private igniteTnt(h: Hit, held: ItemStack): number {
    const sv = this.survival, item = held.id;
    if (!this.rules.tntExplodes) { this.overlayMessage(this.uiAssets.tr('block.minecraft.tnt.disabled')); return 0; }
    // TntBlock.prime: an adventure player lights only what the item's can_break names
    if ((sv.mode === 'adventure' && !adventureAllows(this, held, 'can_break', h.x, h.y, h.z)) || !this.projectiles.prime(h.x, h.y, h.z, 'player')) return 1;
    this.sim.setBlock(h.x, h.y, h.z, 0, 11);
    // (26.4: with the sound of what lit it)
    this.itemUse.igniteSound(item === 'flint_and_steel', h.x, h.y, h.z);
    if (item === 'flint_and_steel') sv.damageHeld(1); else sv.consumeHeld();
    sv.stats.award('used', item);
    return 1;
  }

  /**
   * BossHealthOverlay's events: the dragon's pink bar while the fight is on, and a purple bar for every wither the player is
   * in range of (ServerBossEvent of WitherBoss, which darkens the world; its progress fills as it swells)
   */
  bossBars(): { id: string; name: string; color: string; progress: number; darken: boolean; overlay?: string }[] {
    // (on a server, only the server's bars)
    if (this.remote) return [...this.remote.fx.bars.values()];
    const out: { id: string; name: string; color: string; progress: number; darken: boolean; overlay?: string }[] = [];
    // Raid.raidEvent: the red bar in ten notches of the raid the player is in
    for (const [id, r] of this.raids.list) {
      if (!r.barVisible || !r.active || r.stopped || !r.playerIn()) continue;
      const tr = this.uiAssets.tr.bind(this.uiAssets), name = r.barArg !== null ? tr('event.minecraft.raid') + ' - ' + tr(r.barName, r.barArg) : tr(r.barName);
      out.push({ id: 'raid' + id, name, color: 'red', progress: r.progress, darken: false, overlay: 'notched_10' });
    }
    if (this.endFight.bar.visible) out.push({ id: 'dragon', name: this.uiAssets.tr('entity.minecraft.ender_dragon'), color: 'pink', progress: this.endFight.bar.progress, darken: false });
    // the custom bars that are visible and list the player (/bossbar)
    const me = this.cmdEntities?.player().uuid;
    for (const b of this.customBars.list()) if (b.visible && me && b.players.has(me)) out.push({ id: 'custom:' + b.id, name: b.name, color: b.color, progress: b.progress, darken: b.darken, overlay: b.style !== 'progress' ? b.style : undefined });
    const p = this.player;
    for (const m of this.mobs?.list ?? []) {
      if (m.def.type !== 'wither' || m.removed || (m.x - p.x) ** 2 + (m.z - p.z) ** 2 > 160 * 160) continue;
      const inv = (m.data.invul as number | undefined) ?? 0, name = (m.data.customName as string | undefined) ?? this.uiAssets.tr('entity.minecraft.wither');
      out.push({ id: 'wither' + m.id, name, color: 'purple', progress: inv > 0 ? 1 - inv / 220 : Math.max(m.health, 0) / m.maxHealth, darken: true });
    }
    return out;
  }
  // ---------------- loop
  /** the biome the camera is in (getNoiseBiomeAtPosition), for the attributes that are not blended between biomes */
  /** the biome of the block the camera is in (26.4: EnvironmentAttributeSystem.BiomeLayer.biomeAt, the block's own biome) */
  cameraBiome(): number { const p = this.player; return this.biomeIndexAt(Math.floor(p.x), Math.floor(p.y + p.eyeHeight), Math.floor(p.z)); }
  /** Minecraft.getSituationalMusic in a level: the background music of where the camera is (BackgroundMusic.select) */
  private situationalMusic(): Music | null {
    // Musics.END_BOSS while the dragon's bar is up
    if (this.dim === END && this.endFight.bar.visible) return BOSS_MUSIC;
    const bg = this.env.point('audio/background_music', this.cameraBiome()) as { default?: Music; creative?: Music; underwater?: Music };
    if (this.ambience.underwater && bg.underwater) return bg.underwater;
    return (this.survival.creative && bg.creative) || bg.default || null;
  }
  /**
   * The start of a tick of the world (MinecraftServer.tickServer): the tick rate's own step, a tick of a sprint, then the
   * game time and the clocks when the world runs. Returns whether it runs, and whether the tick belongs to a sprint
   */
  private beginWorldTick(): [boolean, boolean] {
    this.serverTicks++;
    const tr = this.tickRate, runs = tr.tick(), sprint = tr.isSprinting() && tr.sprintTick();
    // MinecraftServer.autoSave: every five minutes of the world's ticks (computeNextAutosaveInterval: at its tick rate, a
    // hundred ticks at least) the whole world is saved, and the autosave indicator shows while it is (the port also saves
    // what changed every few seconds, as the game writes its chunks bit by bit)
    if (--this.ticksUntilAutosave <= 0) {
      this.ticksUntilAutosave = Math.max(100, Math.trunc(tr.rate * 300));
      this.autosaving = true;
      void this.saveNow().finally(() => { this.autosaving = false; });
    }
    if (!runs) return [false, false];
    // ServerFunctionManager.tick: after a reload the load tag, then the tick tag, before the levels
    this.functionsTick();
    this.gameTime++;
    // ServerLevel.tickTime: the scheduled functions that are due (TimerQueue)
    if (this.schedule.events.length) this.runScheduled();
    // ServerClockManager.tick: each clock goes on at its rate (a fraction of a tick kept) unless paused; the overworld's is the time of day
    if (this.rules.advanceTime) {
      if (!this.rules.clockPaused) { this.dayPartial = Math.fround(this.dayPartial + this.dayRate); const f = Math.floor(this.dayPartial); this.dayPartial = Math.fround(this.dayPartial - f); this.dayTime += f; }
      const e = this.endClock; if (!e.paused) { e.partial = Math.fround(e.partial + e.rate); const f = Math.floor(e.partial); e.partial = Math.fround(e.partial - f); e.total += f; }
    }
    return [true, sprint];
  }
  /** ServerLevel.tick before the entities: the world border, the weather, scheduled ticks, the chunks (lightning, ice and snow, random ticks), block events */
  private levelTick() {
    const p = this.player;
    // (FeatureFlags.REDSTONE_EXPERIMENTS: the world's redstone)
    this.sim.redstoneExperiments = this.datapacks.features.includes('minecraft:redstone_experiments');
    for (const b of this.borders.values()) b.tick();
    this.weather.tick();
    // ChestBlock.tick: the openers of an open chest are counted again
    this.chestOpeners.tick();
    this.sim.tick(() => {
      this.weather.tickThunder();
      if (this.randomTickSpeed <= 0) return;
      const rtk = this.randomTicks, w = this.world, speed = this.randomTickSpeed;
      w.randomTicks(Math.floor(p.x / 16), Math.floor(p.z / 16), this.simulationDistance, speed,
        (c) => { for (let i = 0; i < speed; i++) if (Math.floor(Math.random() * 48) === 0) { const [x, z] = w.randomColumn(c); rtk.precipitation(x, z); } },
        (s, x, y, z) => rtk.tick(s, x, y, z));
    });
  }
  /**
   * A tick of the world alone, between the client's (a tick rate above twenty, a sprint): the level, the entities, the
   * dropped items and orbs, the block entities. (The player keeps to the client's ticks.)
   */
  private worldTick() {
    const t0 = performance.now(), [runs, sprint] = this.beginWorldTick();
    if (runs) {
      this.levelTick();
      this.endFight.tick(); this.raids.tick();
      this.mobs.tick();
      this.itemFrames.tick(); this.paintings.tick(); this.displays.tick(); this.cushions.tick();
      this.projectiles.tick(); this.fishing.tick(); this.trials.tickItemSpawners(); this.weather.tickBolts();
      this.carts.tick(); this.boats.tick();
      this.survival.worldTick();
      this.sim.tickBlockEntities();
      this.gameTests.tick();
    }
    const ms = performance.now() - t0; this.tickRate.record(ms); this.logTickTime(t0, ms); if (sprint) this.tickRate.sprintSpent(ms);
  }
  /**
   * A client's tick in a server's world (Minecraft.tick with a ClientLevel): what is pointed at, the key bindings, the
   * player's own movement, the time between the server's updates and what the client draws; the server runs the world
   */
  /** Gui.addSocialInteractionsToast: how to open the Other Players screen, once, on the first server joined */
  private otherPlayersToast: TutorialToast | null = null;
  private remoteTick() {
    const p = this.player, r = this.remote!, sv = this.survival;
    // (Minecraft.tick: the first time on a server, with the options saying so from then on)
    if (!this.options.joinedFirstServer) {
      const t = new TutorialToast(this.ui.g, 'social_interactions', this.uiAssets.tr('tutorial.other_players.title'), this.uiAssets.tr('tutorial.other_players.description', this.tutorial.key('otherPlayers')), true, Math.trunc(8000 * this.options.notificationDisplayTime));
      this.otherPlayersToast = t; this.toasts.add(t);
      this.options.joinedFirstServer = true; this.options.save();
    }
    // ClientLevel.tick: the server's tick rate state goes on (a frozen world steps when told to)
    this.tickRate.tick();
    if (this.rightClickDelay > 0) this.rightClickDelay--;
    if (!this.ui.screen) {
      const e = p.look(), ey = p.y + p.eyeHeight;
      this.hit = this.clip(p.x, ey, p.z, e[0], e[1], e[2], this.reach);
      // GameRenderer.pick: what the server has in front of the block (entity reach 3, 5 in creative)
      const mh = this.mobs.pick(p.x, ey, p.z, e[0], e[1], e[2], this.entityReach, null);
      const blockDist = this.hit ? Math.hypot(this.hit.px - p.x, this.hit.py - ey, this.hit.pz - p.z) : Infinity;
      this.remoteHitAt = null;
      if (mh && mh.dist < blockDist && !mh.mob.removed) { this.remoteHitAt = [p.x + e[0] * mh.dist, ey + e[1] * mh.dist, p.z + e[2] * mh.dist]; }
      this.cartHit = null; this.boatHit = null; this.knotHit = null; this.ballHit = null; this.bulletHit = null; this.frameHit = null; this.paintingHit = null; this.crystalHit = null; this.interactionHit = null; this.cushionHit = null;
      this.mobHit = this.remoteHitAt && mh ? mh.mob : null; if (this.mobHit) this.hit = null;
      this.handleKeybinds();
      if (this.missTime > 0) this.missTime--;
    } else { this.hit = null; this.mobHit = null; }
    // (the held slot the server knows)
    if (this.slot !== this.remoteSlot) { this.remoteSlot = this.slot; r.carried(this.slot); }
    sv.effects.remoteTick(); sv.remoteTicks();
    this.border.tick();
    for (let i = this.elderGhosts.length - 1; i >= 0; i--) if (++this.elderGhosts[i] >= 30) this.elderGhosts.splice(i, 1);
    // (the creative inventory tells the server what changed in it)
    if (sv.creative) r.boxes.creativeSync();
    this.effects.tick();
    this.pickups.tick();
    this.weather.clientTick(p.x, p.y + p.eyeHeight, p.z);
    this.ambient.tick();
    this.special.tick(p.x, p.y, p.z);
    // (the blocks pistons move: Level.tickBlockEntities on a client)
    r.pistons.tick();
    // ClientLevel.tickTime: the game time and the time of day go on between the server's updates
    this.gameTime++;
    if (this.dayRate) { this.dayPartial = Math.fround(this.dayPartial + this.dayRate); const f = Math.floor(this.dayPartial); this.dayPartial = Math.fround(this.dayPartial - f); this.dayTime += f; }
    if (this.overlayTime > 0) this.overlayTime--;
    if (this.titleTime > 0 && --this.titleTime <= 0) { this.title = null; this.subtitle = null; }
    this.hud.tickPlayerHealth(); this.hud.tickVignette();
    // (a spectator seeing through another entity: Minecraft.cameraEntity; the server ends it, or its going does)
    if (this.spectated && (this.spectated.ref as { removed?: boolean }).removed) this.setCamera(null);
    this.camEyeO = this.camEye; if (this.spectated) this.camEye += (this.spectated.eyeHeight - this.camEye) * 0.5;
    if (!r.positioned || sv.dead) { p.ox = p.x; p.oy = p.y; p.oz = p.z; p.vx = p.vy = p.vz = 0; }
    else if (this.spectated) this.snapToCamera();
    else {
      const k = this.options.keys;
      p.sprintWindow = this.options.sprintWindow; p.autoJump = this.options.autoJump;
      const inp = { forward: k.up.isDown, backward: k.down.isDown, left: k.left.isDown, right: k.right.isDown, jump: k.jump.isDown, shift: k.shift.isDown, sprint: k.sprint.isDown };
      const wasFlying = p.flying;
      // (a passenger is moved by what it rides)
      if (r.ride.vehicle) r.ride.tick(inp); else p.tick(inp);
      if (p.flying !== wasFlying) r.abilities(p.flying);
    }
    this.hand.tick(this.hotbar[this.slot], p.pitch, p.yaw, this.hotbar[40]);
    this.avatar.tick(this);
    if (this.highlightTimer > 0) this.highlightTimer--;
    this.env.tick(this.dayTime, p.x, p.y + p.eyeHeight, p.z, this.biomeOfQuart, this.rand, { rain: this.weather.rain(1), thunder: this.weather.thunder(1), flash: false });
    this.renderer.tick();
    r.tick();
  }
  /** the held slot the server was last told of */
  private remoteSlot = -1;
  /** where the crosshair meets the server's entity it is on */
  private remoteHitAt: [number, number, number] | null = null;
  /**
   * Minecraft.startUseItem on a server: the block pointed at is used with the main hand (the server decides what that
   * does), and an item that does something in the air is used as well; the arm swings
   */
  private remoteUse() {
    const r = this.remote!, h = this.hit, sv = this.survival, inv = sv.inv;
    // Minecraft.startUseItem on an entity: MultiPlayerGameMode.interact (where on it, from its feet)
    const m = this.mobHit, at = this.remoteHitAt;
    if (m && at) { r.interact(m.remoteId, 0, at[0] - m.x, at[1] - m.y, at[2] - m.z, this.player.crouching); this.hand.swing(6); return; }
    // the main hand, then the off hand: the block and what the hand holds may take the click (useItemOn), else the item is used
    // (useItem); what the client cannot tell for sure it guesses, the server's answer being what stays
    const sneaking = this.input.shift && (!!inv.items[inv.selected] || !!inv.items[40]);
    for (const hand of [0, 1] as const) {
      const held = inv.items[hand === 0 ? inv.selected : 40];
      if (h) {
        // (MultiPlayerGameMode.useItemOn: what the client side of the click changes is a prediction, sent with its sequence)
        const { seq, result: took } = r.predict(() => this.remoteUseOn(h, hand, held, sneaking));
        r.useItemOn(hand, h.x, h.y, h.z, h.face, h.px, h.py, h.pz, seq);
        if (took) { this.hand.swing(6, hand); return; }
      }
      if (held && this.usesInAir(held.id)) {
        r.useItem(hand);
        const used = sv.remoteStartUse(hand);
        // (LocalPlayer.openItemGui: a book and quill opens its editor here; a written book waits for the server's open_book)
        if (held.id === 'writable_book') { this.books.open(held, hand); return; }
        // (InteractionResult.SUCCESS swings the arm here: what is thrown or cast; what is drawn, eaten or held up does not)
        if (used === 1 || (used === 0 && /^(snowball|egg|blue_egg|brown_egg|ender_pearl|ender_eye|splash_potion|lingering_potion|experience_bottle|wind_charge|fishing_rod|firework_rocket|bucket|water_bucket|lava_bucket|powder_snow_bucket|glass_bottle|lead|saddle|carrot_on_a_stick|warped_fungus_on_a_stick)$/.test(held.id))) this.hand.swing(6, hand);
        return;
      }
    }
  }
  /**
   * MultiPlayerGameMode.performUseItemOn on a client: the blocks whose client side changes them (doors, trapdoors and gates
   * that a hand opens, buttons, comparators, repeaters) and block items are done here as the game's client does them (the
   * server's word coming after); whether the click is taken by the block or the item is guessed for the rest
   */
  private remoteUseOn(h: Hit, hand: number, held: ItemStack | null, sneaking: boolean): boolean {
    const name = this.blocks.name(h.state), isA = (c: string) => this.info.isA(name, c), sv = this.survival;
    if (sv.spectator) return true;
    if (!sneaking && hand === 0 && ['DoorBlock', 'TrapDoorBlock', 'FenceGateBlock', 'ButtonBlock', 'ComparatorBlock', 'RepeaterBlock'].some(isA)) {
      // (a repeater or comparator only for a player that may build)
      const builds = !(isA('ComparatorBlock') || isA('RepeaterBlock')) || sv.mayBuild;
      if (builds && this.sim.useBlock(h.x, h.y, h.z, { facing: horizontalFacing(this.player.yaw), emptyHand: !held, face: h.face, hitY: h.py - h.y, offhand: false, holdsBlock: !!held && !!this.assets.items?.[held.id]?.block }) > 0) return true;
    }
    if (this.remoteUseOnTakes(h, hand, held, sneaking, true)) return true;
    // BlockItem.useOn: the block put down here, with its sound; the stack one less unless the player has materials without end
    const block = held ? this.assets.items?.[held.id]?.block : undefined;
    if (held && block) {
      // (ItemStack.useOn: not on a cooldown; an adventure player only where the item's can_place_on allows)
      const allowed = !sv.isOnCooldown(held.id) && (sv.mayBuild || adventureAllows(this, held, 'can_place_on', h.x, h.y, h.z));
      const pl = allowed ? this.placementOf(h, held, block) : null;
      if (pl) {
        pl.all.forEach((p) => this.sim.setBlock(p.x, p.y, p.z, p.state, 2 | 512));
        this.playBlockSound(pl.state, 4, pl.px, pl.py, pl.pz);
        if (!sv.creative) { const slot = hand === 0 ? sv.inv.selected : 40; sv.inv.shrink(slot, 1); }
      }
      return true;
    }
    return this.remoteUseOnTakes(h, hand, held, sneaking, false);
  }
  /**
   * What MultiPlayerGameMode.useItemOn would find on a client: a block with a menu or a use of its own takes the click (not
   * for a sneaking player with something in hand), and so does an item that goes onto blocks or works on them. `blockOnly`:
   * only what the block itself takes
   */
  private remoteUseOnTakes(h: Hit, hand: number, held: ItemStack | null, sneaking: boolean, blockOnly = false): boolean {
    const name = this.blocks.name(h.state), isA = (c: string) => this.info.isA(name, c);
    if (!sneaking) {
      if (this.hasMenu(h.state, h.x, h.y, h.z)) return true;
      if (hand === 0 && this.sim.hasUse(h.state)) return true;
      if (['SignBlock', 'WallSignBlock', 'CeilingHangingSignBlock', 'WallHangingSignBlock', 'JukeboxBlock', 'ComposterBlock', 'CakeBlock', 'CandleCakeBlock', 'FlowerPotBlock', 'ChiseledBookShelfBlock', 'DecoratedPotBlock', 'LecternBlock', 'RespawnAnchorBlock', 'VaultBlock', 'BeehiveBlock'].some(isA)) return true;
      if (held && isA('CampfireBlock') && this.itemData.get(held.id, 'food')) return true;
      if (held && isA('AbstractCauldronBlock') && /bucket|bottle|potion|_banner|shulker_box|leather_/.test(held.id)) return true;
      if (held && name === 'tnt' && (held.id === 'flint_and_steel' || held.id === 'fire_charge')) return true;
    }
    if (!held || blockOnly) return false;
    const id = held.id;
    if (this.assets.items?.[id]?.block) return true;
    // (Item.useOn of the items that work on blocks; a few only on their own blocks)
    if (id === 'ender_eye') return name === 'end_portal_frame';
    if (id === 'end_crystal') return name === 'obsidian' || name === 'bedrock';
    if (id === 'lead') return isA('FenceBlock');
    return /^(bucket|flint_and_steel|fire_charge|bone_meal|firework_rocket|armor_stand|item_frame|glow_item_frame|painting|honeycomb|brush|debug_stick)$/.test(id) || /(_bucket|_spawn_egg|_hoe|_shovel|_axe|_boat|_raft|minecart)$/.test(id);
  }
  /** what an item does when used without a block: eaten or drunk, drawn, thrown, worn, poured */
  private usesInAir(id: string): boolean {
    const d = this.itemData;
    if (d.get(id, 'consumable') || d.get(id, 'equippable') || d.get(id, 'use_effects') || d.get(id, 'kinetic_weapon')) return true;
    return /^(bow|crossbow|trident|shield|spyglass|goat_horn|fishing_rod|ender_pearl|ender_eye|snowball|egg|blue_egg|brown_egg|experience_bottle|splash_potion|lingering_potion|wind_charge|bucket|water_bucket|lava_bucket|powder_snow_bucket|milk_bucket|glass_bottle|written_book|writable_book|bundle|.*_bundle|brush|firework_rocket|lead|saddle|carrot_on_a_stick|warped_fungus_on_a_stick)$/.test(id);
  }
  private tick() {
    if (this.remote) { this.remoteTick(); return; }
    const t0 = performance.now(), [runs, sprint] = this.beginWorldTick();
    const p = this.player;
    // LocalPlayer.aiStep: the tutorial sees the movement keys; Minecraft.tick: then its step (a level, not paused)
    { const k = this.options.keys; this.tutorial.onInput(k.up.isDown || k.down.isDown || k.left.isDown || k.right.isDown || k.jump.isDown); }
    this.tutorial.tick();
    // Minecraft.tick: use delay, crosshair target, key bindings, then the world and the entities
    if (this.rightClickDelay > 0) this.rightClickDelay--;
    if (!this.ui.screen) {
      // (GameRenderer.pick: from the eyes of the camera entity, along its view: a spectator's, of what it sees through)
      const sp = this.spectated, e = sp ? this.viewOf(sp, 1).look : p.look(), ey = sp ? sp.y + sp.eyeHeight : p.y + p.eyeHeight, vx = sp ? sp.x : p.x, vz = sp ? sp.z : p.z;
      this.hit = this.clip(vx, ey, vz, e[0], e[1], e[2], this.reach);
      // GameRenderer.pick: a mob in front of the block is the target (entity reach 3, 5 in creative)
      this.mobHit = null;
      const mh = this.mobs.pick(vx, ey, vz, e[0], e[1], e[2], this.entityReach, sp?.ref instanceof Mob ? sp.ref : null);
      this.mobHitPart = null;
      if (mh && mh.dist < (this.hit ? Math.hypot(this.hit.px - vx, this.hit.py - ey, this.hit.pz - vz) : Infinity)) { this.mobHit = mh.mob; this.mobHitPart = mh.part ?? null; this.mobHitY = ey + e[1] * mh.dist; this.hit = null; }
      // an end crystal counts like a mob (EndCrystal.isPickable)
      this.crystalHit = null;
      const xh = this.survival.spectator ? null : this.endFight.pick(vx, ey, vz, e[0], e[1], e[2], this.entityReach);
      if (xh && xh.dist < (this.hit ? Math.hypot(this.hit.px - vx, this.hit.py - ey, this.hit.pz - vz) : Infinity) && (!this.mobHit || xh.dist < (mh?.dist ?? Infinity))) {
        this.crystalHit = xh.crystal; this.mobHit = null; this.hit = null;
      }
      // a minecart counts like a mob (a spectator's ray goes through it)
      this.cartHit = null;
      const ch = this.survival.spectator ? null : this.carts.pick(vx, ey, vz, e[0], e[1], e[2], this.entityReach);
      if (ch && ch.dist < (this.hit ? Math.hypot(this.hit.px - vx, this.hit.py - ey, this.hit.pz - vz) : Infinity) && (!mh || !this.mobHit || ch.dist < mh.dist)) { this.cartHit = ch.cart; this.mobHit = null; this.hit = null; }
      // and so does a boat (AbstractBoat.isPickable), not the one the player sits in
      this.boatHit = null;
      const oh = this.survival.spectator ? null : this.boats.pick(vx, ey, vz, e[0], e[1], e[2], this.entityReach);
      if (oh && oh.dist < (this.hit ? Math.hypot(this.hit.px - vx, this.hit.py - ey, this.hit.pz - vz) : Infinity) && (!this.mobHit || oh.dist < (mh?.dist ?? Infinity)) && (!this.cartHit || oh.dist < (ch?.dist ?? Infinity))) { this.boatHit = oh.boat; this.mobHit = null; this.cartHit = null; this.hit = null; }
      // a knot on a fence counts like a mob
      this.knotHit = null;
      const kh = this.survival.spectator ? null : this.mobs.pickKnot(vx, ey, vz, e[0], e[1], e[2], this.entityReach);
      if (kh && kh.dist < (this.hit ? Math.hypot(this.hit.px - vx, this.hit.py - ey, this.hit.pz - vz) : Infinity) && (!this.mobHit || kh.dist < (mh?.dist ?? Infinity)) && (!this.cartHit || kh.dist < (ch?.dist ?? Infinity)) && (!this.boatHit || kh.dist < (oh?.dist ?? Infinity))) {
        this.knotHit = kh.knot; this.mobHit = null; this.cartHit = null; this.boatHit = null; this.hit = null;
      }
      // a ghast's fireball is a target too (Projectile.isPickable, a block of pick radius): a blow sends it back
      this.ballHit = null;
      const bh = this.survival.spectator ? null : this.projectiles.pickFireball(vx, ey, vz, e[0], e[1], e[2], this.entityReach);
      if (bh && bh.dist < (this.hit ? Math.hypot(this.hit.px - vx, this.hit.py - ey, this.hit.pz - vz) : Infinity) && (!this.mobHit || bh.dist < (mh?.dist ?? Infinity)) && (!this.cartHit || bh.dist < (ch?.dist ?? Infinity)) && (!this.boatHit || bh.dist < (oh?.dist ?? Infinity)) && (!this.knotHit || bh.dist < (kh?.dist ?? Infinity))) {
        this.ballHit = bh.ball; this.mobHit = null; this.cartHit = null; this.boatHit = null; this.knotHit = null; this.hit = null;
      }
      // and so is a shulker's bullet (ShulkerBullet.isPickable)
      this.bulletHit = null;
      const uh = this.survival.spectator ? null : this.projectiles.pickBullet(vx, ey, vz, e[0], e[1], e[2], this.entityReach);
      if (uh && uh.dist < (this.hit ? Math.hypot(this.hit.px - vx, this.hit.py - ey, this.hit.pz - vz) : Infinity) && (!this.mobHit || uh.dist < (mh?.dist ?? Infinity)) && (!this.cartHit || uh.dist < (ch?.dist ?? Infinity)) && (!this.boatHit || uh.dist < (oh?.dist ?? Infinity)) && (!this.knotHit || uh.dist < (kh?.dist ?? Infinity)) && (!this.ballHit || uh.dist < (bh?.dist ?? Infinity))) {
        this.bulletHit = uh.bullet; this.ballHit = null; this.mobHit = null; this.cartHit = null; this.boatHit = null; this.knotHit = null; this.hit = null;
      }
      // an item frame on a wall (BlockAttachedEntity.isPickable)
      this.frameHit = null;
      const fh = this.survival.spectator ? null : this.itemFrames.pick(vx, ey, vz, e[0], e[1], e[2], this.entityReach);
      if (fh && fh.dist < (this.hit ? Math.hypot(this.hit.px - vx, this.hit.py - ey, this.hit.pz - vz) : Infinity) && (!this.mobHit || fh.dist < (mh?.dist ?? Infinity)) && (!this.cartHit || fh.dist < (ch?.dist ?? Infinity)) && (!this.boatHit || fh.dist < (oh?.dist ?? Infinity)) && (!this.knotHit || fh.dist < (kh?.dist ?? Infinity)) && (!this.ballHit || fh.dist < (bh?.dist ?? Infinity)) && (!this.bulletHit || fh.dist < (uh?.dist ?? Infinity)) && (!this.crystalHit || fh.dist < (xh?.dist ?? Infinity))) {
        this.frameHit = fh.frame; this.bulletHit = null; this.ballHit = null; this.mobHit = null; this.cartHit = null; this.boatHit = null; this.knotHit = null; this.crystalHit = null; this.hit = null;
      }
      // a painting too
      this.paintingHit = null;
      const ph = this.survival.spectator ? null : this.paintings.pick(vx, ey, vz, e[0], e[1], e[2], this.entityReach);
      if (ph && ph.dist < (this.hit ? Math.hypot(this.hit.px - vx, this.hit.py - ey, this.hit.pz - vz) : Infinity) && (!this.mobHit || ph.dist < (mh?.dist ?? Infinity)) && (!this.cartHit || ph.dist < (ch?.dist ?? Infinity)) && (!this.boatHit || ph.dist < (oh?.dist ?? Infinity)) && (!this.knotHit || ph.dist < (kh?.dist ?? Infinity)) && (!this.ballHit || ph.dist < (bh?.dist ?? Infinity)) && (!this.bulletHit || ph.dist < (uh?.dist ?? Infinity)) && (!this.crystalHit || ph.dist < (xh?.dist ?? Infinity)) && (!this.frameHit || ph.dist < (fh?.dist ?? Infinity))) {
        this.paintingHit = ph.painting; this.frameHit = null; this.bulletHit = null; this.ballHit = null; this.mobHit = null; this.cartHit = null; this.boatHit = null; this.knotHit = null; this.crystalHit = null; this.hit = null;
      }
      // an interaction (Interaction.isPickable)
      this.interactionHit = null;
      const ih = this.survival.spectator ? null : this.displays.pick(vx, ey, vz, e[0], e[1], e[2], this.entityReach);
      if (ih && ih[1] < (this.hit ? Math.hypot(this.hit.px - vx, this.hit.py - ey, this.hit.pz - vz) : Infinity) && (!this.mobHit || ih[1] < (mh?.dist ?? Infinity)) && (!this.cartHit || ih[1] < (ch?.dist ?? Infinity)) && (!this.boatHit || ih[1] < (oh?.dist ?? Infinity)) && (!this.knotHit || ih[1] < (kh?.dist ?? Infinity)) && (!this.ballHit || ih[1] < (bh?.dist ?? Infinity)) && (!this.bulletHit || ih[1] < (uh?.dist ?? Infinity)) && (!this.crystalHit || ih[1] < (xh?.dist ?? Infinity)) && (!this.frameHit || ih[1] < (fh?.dist ?? Infinity)) && (!this.paintingHit || ih[1] < (ph?.dist ?? Infinity))) {
        this.interactionHit = ih[0]; this.paintingHit = null; this.frameHit = null; this.bulletHit = null; this.ballHit = null; this.mobHit = null; this.cartHit = null; this.boatHit = null; this.knotHit = null; this.crystalHit = null; this.hit = null;
      }
      // a cushion (BlockAttachedEntity.isPickable): nearer than whatever was found so far
      this.cushionHit = null;
      const qh = this.survival.spectator ? null : this.cushions.pick(vx, ey, vz, e[0], e[1], e[2], this.entityReach);
      if (qh) {
        const sofar = this.interactionHit ? ih![1] : this.paintingHit ? ph!.dist : this.frameHit ? fh!.dist : this.crystalHit ? xh!.dist : this.bulletHit ? uh!.dist : this.ballHit ? bh!.dist : this.knotHit ? kh!.dist : this.boatHit ? oh!.dist : this.cartHit ? ch!.dist : this.mobHit ? mh!.dist : this.hit ? Math.hypot(this.hit.px - vx, this.hit.py - ey, this.hit.pz - vz) : Infinity;
        if (qh.dist < sofar) { this.cushionHit = qh.cushion; this.interactionHit = null; this.paintingHit = null; this.frameHit = null; this.bulletHit = null; this.ballHit = null; this.mobHit = null; this.cartHit = null; this.boatHit = null; this.knotHit = null; this.crystalHit = null; this.hit = null; }
      }
      this.handleKeybinds();
      if (this.missTime > 0) this.missTime--;
    } else { this.hit = null; this.mobHit = null; this.cartHit = null; this.boatHit = null; this.knotHit = null; this.ballHit = null; this.bulletHit = null; this.frameHit = null; this.paintingHit = null; this.crystalHit = null; this.interactionHit = null; this.cushionHit = null; this.missTime = 10000; this.survival.stopDestroy(); }
    // ServerLevel.tick: the world border, the weather, scheduled ticks, then the chunks (lightning, ice and snow, random block
    // ticks), then block events (pistons). (Every dimension's border goes on, as each level ticks its own.) Not while the
    // world is frozen: then only the players move, and what they ride (TickRateManager.isEntityFrozen)
    if (runs) this.levelTick();
    this.effects.tick();
    this.pickups.tick();
    this.weather.clientTick(p.x, p.y + p.eyeHeight, p.z);
    this.ambient.tick();
    this.special.tick(p.x, p.y, p.z);
    // a player on a horse first: where it was, and whether it gets off; the horse puts it back on its seat as it moves
    this.mounts.preTick();
    // ServerLevel.tick: the dragon fight before the entities; the crystals with them
    if (runs) { this.endFight.tick(); this.raids.tick(); }
    for (let i = this.elderGhosts.length - 1; i >= 0; i--) if (++this.elderGhosts[i] >= 30) this.elderGhosts.splice(i, 1);
    this.mobs.tick(!runs);
    if (runs) { this.itemFrames.tick(); this.paintings.tick(); this.displays.tick(); this.cushions.tick(); }
    this.mounts.tick();
    this.checkMenu();
    this.checkTrading();
    if (runs) this.projectiles.tick();
    // the fishing bobber of the player's line, and the maps the player carries (and those in frames)
    if (runs) this.fishing.tick();
    this.maps.tick();
    this.tickLodestones();
    if (runs) { this.trials.tickItemSpawners(); this.weather.tickBolts(); }
    // minecarts, with whoever rides in them; boats, with whoever rides in them (frozen, only one the player is in)
    this.carts.preTick(); if (runs || this.carts.riding()) this.carts.tick();
    this.boats.preTick(); if (runs || this.boats.riding()) this.boats.tick();
    // cushions, with whoever sits on them
    this.cushions.preTick();
    this.player.hungry = !this.survival.creative && this.survival.food <= 6;
    this.sleep.tick();
    if (this.overlayTime > 0) this.overlayTime--;
    if (this.titleTime > 0 && --this.titleTime <= 0) { this.title = null; this.subtitle = null; }
    this.hud.tickPlayerHealth(); this.hud.tickVignette(); this.hud.tickAutosaveIndicator();
    // GameRenderer.tick: a boss bar that darkens the screen brings the darkness on over a second, it lifts over four
    this.darkenO = this.darken;
    if (this.bossBars().some((b) => b.darken)) this.darken = Math.min(this.darken + 0.05, 1); else if (this.darken > 0) this.darken = Math.max(this.darken - 0.0125, 0);
    // LocalPlayer.handlePortalTransitionEffect and Entity.handlePortal: the swirl, and the trip once it has been long enough
    this.portals.tick();
    // (the entities that came through from another dimension, once their way out has its chunks in)
    if (this.spawned && runs) this.portals.tickArrivals();
    // (the mods' tick handlers, while the world runs)
    if (this.spawned && runs && this.mode === 'play') this.mods.emit('tick', { gameTime: this.gameTime });
    // ServerPlayer.tick: a spectator seeing through another entity goes with it, until it is gone or the sneak key is down
    // (Camera.tick: the eyes come half way to its eye height)
    if (this.spectated) { const e = this.spectated; if (!this.survival.spectator || !e.alive || this.options.keys.shift.isDown) this.setCamera(null); else this.snapToCamera(); }
    this.camEyeO = this.camEye; if (this.spectated) this.camEye += (this.spectated.eyeHeight - this.camEye) * 0.5;
    // the dead and the sleeping do not move, nor does one who sees through something else
    if (this.spectated) { /* moved with it */ } else if (this.survival.dead || this.sleep.sleeping) { p.ox = p.x; p.oy = p.y; p.oz = p.z; p.vx = p.vy = p.vz = 0; } else {
      // KeyboardInput.tick: the movement keys as they are now
      const k = this.options.keys;
      this.player.sprintWindow = this.options.sprintWindow; this.player.autoJump = this.options.autoJump;
      // AbstractClientPlayer.getFieldOfViewModifier: the view narrows while a bow is drawn
      this.player.bowTicks = this.survival.useKind === 'bow' ? this.survival.ticksUsing : -1;
      const inp = { forward: k.up.isDown, backward: k.down.isDown, left: k.left.isDown, right: k.right.isDown, jump: k.jump.isDown, shift: k.shift.isDown, sprint: k.sprint.isDown };
      // a passenger does not walk: the cart has already moved it, the keys only say where it would like to go
      const before = p.box();
      if (p.vehicle) { const was = !!p.keys?.jump; p.keys = inp; this.mounts.rideInput(was); this.boats.input(inp); } else this.player.tick(inp);
      if (!this.survival.spectator) this.touchBlocks();
      // Entity.applyEffectsFromBlocks (26.4): the fall of the tick, after what the blocks did, and a landing
      if (!p.vehicle) this.player.applyFall(inp.shift);
      this.survival.tickSpin(before);
      // Block.stepOn: redstone ore lights up under feet that do not sneak (Entity.getOnPosLegacy, a fifth of a block down)
      if (p.onGround && !p.crouching && !this.survival.spectator) this.sim.redstone.touchOre(Math.floor(p.x), Math.floor(p.y - 0.2), Math.floor(p.z));
      // SculkSensorBlock and SculkShriekerBlock.stepOn (sneaking or not)
      if (p.onGround && !this.survival.spectator) this.sculk.stepOn(Math.floor(p.x), Math.floor(p.y - 0.2), Math.floor(p.z), this.mobs.player, p.x, p.y, p.z);
      // BrittleIceBlock.stepOn (26.4): a player cracks brittle ice, sneaking or not (no spawn protection in a world of one's own)
      if (p.onGround && !this.survival.spectator && runs) this.sim.brittleStep(Math.floor(p.x), Math.floor(p.y - 0.2), Math.floor(p.z));
    }
    this.survival.tick(runs);
    // ServerPlayer.tick: the triggers that watch the player, then what changed goes to the advancements screen and the toasts
    this.advancements.tick();
    // LocalPlayer.onSyncedDataUpdated: a glide that starts brings the wind (ElytraOnPlayerSoundInstance)
    this.elytraSound();
    // LocalPlayer's ambient sound handlers: under water, bubble columns, the biome's loop, additions and mood
    this.ambience.tick();
    // block entities tick after the entities: the blocks that pistons are moving, which push whoever is in their way
    if (runs) this.sim.tickBlockEntities();
    // MinecraftServer.tickChildren: the game tests, after the players, while the world runs
    if (runs) this.gameTests.tick();
    this.hand.tick(this.hotbar[this.slot], p.pitch, p.yaw, this.hotbar[40]);
    this.avatar.tick(this);
    if (this.highlightTimer > 0) this.highlightTimer--;
    this.env.tick(this.dayTime, p.x, p.y + p.eyeHeight, p.z, this.biomeOfQuart, this.rand, { rain: this.weather.rain(1), thunder: this.weather.thunder(1), flash: this.weather.skyFlash > 0 && !this.options.hideLightningFlash });
    // ClientLevel.tick: the End's flashes by the End's clock (DimensionType.hasEndFlashes: the End's sky); a flash that starts
    // sounds thirty ticks later from where it is (DirectionalSoundInstance: ten blocks off the camera, not fading with distance),
    // but not over the credits
    if (this.env.skybox === 'end') { this.endFlash.tick(this.endClock.total); if (this.endFlash.started() && !(this.ui.screen instanceof WinScreen)) this.endFlashSound = 30; }
    else this.endFlashSound = 0;
    if (this.endFlashSound > 0 && --this.endFlashSound === 0) {
      const d = directionFromRotation(this.endFlash.xAngle, this.endFlash.yAngle), ey = p.y + p.eyeHeight;
      this.sounds.play('weather.end_flash', 1, 1, [p.x + d[0] * 10, ey + d[1] * 10, p.z + d[2] * 10], 'weather', true);
    }
    this.renderer.tick();
    const ms = performance.now() - t0; this.tickRate.record(ms); this.logTickTime(t0, ms); if (sprint) this.tickRate.sprintSpent(ms);
  }
  /**
   * Entity.belowNameDisplay: its score on the objective shown below names (the number in its own format, else the
   * objective's, else plain), a space and the objective's name; null without such an objective or a score on it
   */
  private belowNameDisplay(m: Mob): string | null {
    const sb = this.scoreboard, obj = sb.objectives.get(sb.slots.get('below_name') ?? '');
    // Player.belowNameDisplay: another player on a server, by its name, its score or none (0)
    if (obj && typeof m.data.remoteName === 'string') {
      const s = sb.get(m.data.remoteName, obj.name), v = formatScore(s?.value ?? 0, s?.format, obj.format, '');
      return v + (v.includes('\u00a7') ? '\u00a7r' : '') + ' ' + obj.display;
    }
    const id = obj ? mobUuidIfAny(m) : null;
    const s = obj && id ? sb.get(id, obj.name) : undefined;
    if (!obj || !s) return null;
    const v = formatScore(s.value, s.format, obj.format, '');
    return v + (v.includes('\u00a7') ? '\u00a7r' : '') + ' ' + obj.display;
  }
  /**
   * EntityRenderer.shouldRender (less the frustum): in a world of its own the server tells the player of an entity within its
   * type's tracking range across (ChunkMap.TrackedEntity, never beyond the view distance; a server's world has only those it
   * told of), and it is drawn while the camera is within 64 blocks for each block of its size (Entity.shouldRenderAtSqrDistance)
   * times `mul` and the entity distance option, unless `fixed` (kinds that keep to their own distance)
   */
  entityShown(type: string, x: number, y: number, z: number, size: number, cam: { x: number; y: number; z: number }, mul = 1, fixed = false): boolean {
    if (!this.remote) {
      const p = this.player, r = Math.min(trackingRange(type), Math.max(2, this.options.renderDistance)) * 16, dx = x - p.x, dz = z - p.z;
      if (dx * dx + dz * dz > r * r) return false;
    }
    const d = size * mul * 64 * (fixed ? 1 : this.options.entityDistanceScaling), cx = x - cam.x, cy = y - cam.y, cz = z - cam.z;
    const shown = cx * cx + cy * cy + cz * cz < d * d;
    if (shown) this.shownEntities++;
    return shown;
  }
  /**
   * whether a mob is drawn: another player on a server is seen ten times as far (RemotePlayer), an armor stand four times as
   * far whatever the option says (ArmorStand), a phantom however far (Phantom), the rest as their size says
   */
  mobShown(m: Mob, cam: { x: number; y: number; z: number }): boolean {
    const t = m.def.type, size = boxSize(m.width, m.height);
    if (m.data.remotePlayer) return this.entityShown('player', m.x, m.y, m.z, size, cam, 10);
    if (t === 'phantom') return this.entityShown(t, m.x, m.y, m.z, 1e6, cam, 1, true);
    if (t === 'armor_stand') return this.entityShown(t, m.x, m.y, m.z, size || 1, cam, 4, true);
    return this.entityShown(t, m.x, m.y, m.z, size, cam);
  }
  /** FramerateLimitTracker.onInputReceived: when a key, a button, the wheel or the mouse was last used (or a file dropped) */
  private lastInput = performance.now();
  private lastDraw = 0;
  /**
   * FramerateLimitTracker.getFramerateLimit: the framerate option, else 10 with the page hidden (WINDOW_ICONIFIED), 30 (at
   * most) a minute after the last input and 10 after ten (AFK, when the option says so), and 60 in a menu with no world
   */
  frameLimit(now: number): number {
    const o = this.options, limit = o.framerateLimit;
    if (document.hidden) return 10;
    if (o.inactivityFpsLimit === 'afk') {
      const afk = now - this.lastInput;
      if (afk > 600000) return 10;
      if (afk > 60000) return Math.min(limit, 30);
    }
    const inLevel = this.mode === 'play' && !!this.world && !this.world.disposed;
    return inLevel || !this.ui.screen ? limit : 60;
  }
  private frame(now: number) {
    requestAnimationFrame((t) => this.frame(t));
    this.debugOverlay.rafTick(now);
    // FramerateLimiter.limitDisplayFPS (below the unlimited 260): a frame waits for its turn, the turns kept evenly apart
    const limit = this.frameLimit(now);
    if (limit < 260) {
      const interval = 1000 / limit;
      if (now - this.lastDraw < interval - 4) return;
      this.lastDraw = Math.max(this.lastDraw + interval, now - interval);
    } else this.lastDraw = now;
    // (Minecraft.runTick: the length of every frame for the chart; the frames counted over each whole second)
    if (this.last) this.debugOverlay.logFrame(now - this.last);
    const dt = Math.min(0.25, (now - this.last) / 1000); this.last = now;
    this.frameTicks = dt * 20;
    this.frames++; while (now >= this.fpsT + 1000) { this.fps = this.frames; this.fpsT += 1000; this.frames = 0; }
    this.renderedEntities = this.shownEntities; this.shownEntities = 0;
    // Panorama: a tenth of a degree a tick, times the panorama speed option
    if (this.mode === 'title') { this.spin = (this.spin + dt * 20 * this.options.panoramaSpeed * 0.1) % 360; }
    const noWorld = !this.save_ || !this.world || this.world.disposed || !this.env;
    if (noWorld || (this.mode === 'title' && this.renderer.hasPanorama)) {
      this.controls.frame(now);
      this.acc += dt; while (this.acc >= 0.05) { this.acc -= 0.05; this.uiTicks++; this.ui.tick(); this.sounds.tickMusic(MENU_MUSIC, 1, false); }
      if (this.renderer.hasPanorama) this.renderer.renderPanorama(this.spin);
      this.hud.showCrosshair(false);
      this.toasts.update();
      this.hud.frameStart(); this.ui.render(1, now); return;
    }
    const p = this.player, w = this.world;
    // (a server's packets since the last frame: Minecraft.runAllTasks)
    if (this.remote?.live) this.remote.drain();
    this.controls.frame(now);
    w.loading = !this.ready;
    w.update(p.x, p.z, now);
    if (!this.spawned && this.portals.arriving) this.portals.tryArrive();
    const here = w.get(Math.floor(p.x / 16), Math.floor(p.z / 16));
    const wasReady = this.ready;
    this.ready = this.spawned && !!here && here.hasMesh;
    // (the mods hear of a world the player is now in)
    if (this.ready && !wasReady && this.mode === 'play' && !this.modsInWorld) { this.modsInWorld = true; this.mods.emit('worldLoad', { dimension: this.dim }); }
    if (this.mode === 'play' && this.ready) {
      if (this.ui.screen instanceof LoadingScreen) this.ui.close();
      if (this.wantLock && !this.ui.screen) { this.wantLock = false; this.controls.grabMouse(); }
    }
    // (Minecraft.pause: only a world of its own stops for a screen; a server's world goes on)
    const paused = this.mode !== 'play' || (!this.remote && !!this.ui.screen && this.ui.screen.pauses);
    // Minecraft.getTickTargetMillis: the client keeps to twenty ticks a second, or to the world's rate when that is lower
    const tr = this.tickRate, step = tr.runs ? Math.max(0.05, tr.msPerTick() / 1000) : 0.05;
    this.acc += dt; let n = 0;
    while (this.acc >= step && n++ < 10) {
      this.acc -= step; this.uiTicks++; this.ui.tick(); this.chatHud.tick();
      // Gui.tick: a dead player with no screen open gets the death screen (without the cause: a world loaded with the player
      // dead), or with the game rule immediate_respawn is back at once
      if (this.ready && this.mode === 'play' && !this.ui.screen && this.survival.dead) {
        if (this.rules.immediateRespawn) this.survival.respawn(); else this.ui.open(new DeathScreen(this, null));
      }
      // Minecraft.tick: the tutorial learns what is looked at, every tick
      if (this.ready && this.hit && this.mode === 'play') this.tutorial.onLookAt(this.hit.state);
      // Screen.getBackgroundMusic (the credits) before the music of the place
      const screenMusic = (this.ui.screen as { music?: Music } | null)?.music;
      this.sounds.tickMusic(screenMusic ?? (this.mode === 'title' ? MENU_MUSIC : this.situationalMusic()), screenMusic || this.mode === 'title' ? 1 : this.env.point('audio/music_volume', this.cameraBiome()), this.ui.screen instanceof LoadingScreen);
      if (this.ready && !paused && !this.freeze && !(this.freezeAt > 0 && this.gameTime >= this.freezeAt)) this.tick();
      else if (this.mode === 'title') { this.orbit += 0.05; this.env.tick(6000, p.x, p.y + 30, p.z, this.biomeOfQuart, this.rand); this.renderer.tick(); }
      // the textures keep moving while a world loads (the portal behind the loading screen)
      else if (!this.ready) this.renderer.tick();
    }
    if (n >= 10) this.acc = 0;
    // the world's ticks beyond the client's (MinecraftServer.tickServer on its own thread): as many as a rate above twenty
    // asks for, or during a sprint as many as fit in part of the frame
    if (this.ready && !paused && !this.freeze && this.mode === 'play') {
      if (tr.isSprinting()) { const until = performance.now() + 25; while (tr.isSprinting() && performance.now() < until) this.worldTick(); }
      else if (tr.runs && tr.rate > 20) {
        this.extraTicks += n * (tr.rate / 20 - 1);
        const until = performance.now() + 30; while (this.extraTicks >= 1 && performance.now() < until) { this.extraTicks--; this.worldTick(); }
        // (what cannot be kept up with is let go, as a server that falls behind)
        if (this.extraTicks > tr.rate) this.extraTicks = 0;
      } else this.extraTicks = 0;
    }
    // what the ticks of this frame changed goes to the mesh workers before the frame is drawn: it shows with the next one
    if (n > 0) w.remesh(now, false);
    const a = paused ? 1 : Math.min(1, this.acc / step);
    this.partialTick = a;
    let frame: Frame;
    if (this.mode === 'title') {
      // slow panorama above the spawn area
      const gy = Math.max(w.topY(Math.floor(p.x), Math.floor(p.z)), 62) + 14;
      frame = { x: p.x, y: gy, z: p.z, yaw: this.orbit + (this.acc / 0.05) * 0.05, pitch: 22, fov: 70, partial: 1, eyeFluid: 0, waterVision: 0, outline: null, roll: null };
    } else {
      const asleep = this.sleep.sleeping, o = this.options, sv = this.survival, third = o.cameraType !== 0;
      // Camera.setup for a sleeper: the eyes of the lying pose (0.2) and 0.3 more, looking along the bed
      // (Camera.setup with another camera entity: where it is between ticks, at the height its eyes have come to, along its view)
      const sp = this.spectated, spm = sp?.ref instanceof Mob ? sp.ref : null, spv = sp ? this.viewOf(sp, a) : null, eyeH = this.camEyeO + (this.camEye - this.camEyeO) * a;
      const ex = spm ? spm.ox + (spm.x - spm.ox) * a : sp ? sp.x : p.ox + (p.x - p.ox) * a;
      const ey = spm ? spm.oy + (spm.y - spm.oy) * a + eyeH : sp ? sp.y + eyeH : asleep ? p.y + 0.2 + (third ? 0 : 0.3) : p.eyeY(a);
      const ez = spm ? spm.oz + (spm.z - spm.oz) * a : sp ? sp.z : p.oz + (p.z - p.oz) * a;
      // a detached camera (F5) looks at the player from four blocks away, from behind or (mirrored) from the front
      // (the turn a boat gave the player this tick is spread over the frames: Entity.getViewYRot between yRotO and yRot)
      let cx = ex, cy = ey, cz = ez, yaw = spv ? spv.yaw : asleep && !third ? this.sleep.viewYaw() : p.yaw - p.turnO * (1 - a), pitch = spv ? spv.pitch : asleep && !third ? 0 : p.pitch;
      // Camera.calculateFov before the camera moves: the FOV modifier, then modifyFovBasedOnDeathOrFluid with the fog type the
      // camera had (Camera.getFogType, of the frame before): dying the view closes in a little (26.4: as much as the FOV effects
      // option lets it), in water or lava it narrows
      const fm = p.fovModO + (p.fovMod - p.fovModO) * a, deathZoom = sv.dead ? Math.fround(Math.fround(Math.fround(1 - Math.fround(500 / Math.fround(Math.min(sv.deathTime + a, 20) + 500))) * 2) + 1) : 1;
      const deathDiv = 1 + o.fovEffectScale * (deathZoom - 1), fluidFov = this.camFogType === 1 || this.camFogType === 2 ? 1 + (0.85714287 - 1) * o.fovEffectScale : 1;
      const fov = (o.fov * fm) / deathDiv * fluidFov;
      if (third) {
        if (o.cameraType === 2) { yaw += 180; pitch = -pitch; }
        // (Camera.setup: as far as the player's camera_distance attribute or the mount's, whichever is further (a happy ghast's
        // eight), each by its scale)
        const own = sp ? (spm ? Math.fround(spm.scale * Math.fround(spm.attrValue('camera_distance'))) : 4) : Math.fround(p.scale * Math.fround(this.survival.attribute('camera_distance', 4))), v = sp ? spm?.vehicle : p.vehicle;
        const camDist = v instanceof Mob ? Math.max(own, Math.fround(v.scale * Math.fround(v.attrValue('camera_distance')))) : own;
        const yr = (yaw * Math.PI) / 180, pr = (pitch * Math.PI) / 180, f = [-Math.sin(yr) * Math.cos(pr), -Math.sin(pr), Math.cos(yr) * Math.cos(pr)], dist = this.maxZoom(ex, ey, ez, f, camDist, Math.max(fov, o.fov));
        cx -= f[0] * dist; cy -= f[1] * dist; cz -= f[2] * dist;
      }
      const es = w.getState(Math.floor(cx), Math.floor(cy), Math.floor(cz)), fl = this.info.fluid[es];
      let eyeFluid = 0;
      if (fl & 3) { const above = this.info.fluid[w.getState(Math.floor(cx), Math.floor(cy) + 1, Math.floor(cz))]; const h = (above & 3) === (fl & 3) ? 1 : (fl >> 4) / 9; if (cy < Math.floor(cy) + h) eyeFluid = fl & 3; }
      // Camera.getFluidInCamera: FogType.POWDER_SNOW with the camera in powder snow (3 here)
      if (!eyeFluid && this.blocks.name(w.getState(Math.floor(cx), Math.floor(cy), Math.floor(cz))) === 'powder_snow') eyeFluid = 3;
      let roll: Mat | null = null;
      // (GameRenderer.bobView: only when the camera is the player)
      if (this.options.viewBobbing && !sp) {
        // (ClientAvatarState.getBackwardsInterpolatedWalkDistance: from the walked distance on, a tick ahead of the interpolation)
        const wd = -(p.walkDist + (p.walkDist - p.walkDistO) * a), b = p.bobO + (p.bob - p.bobO) * a;
        roll = mul(translate(Math.sin(wd * Math.PI) * b * 0.5, -Math.abs(Math.cos(wd * Math.PI) * b), 0), mul(rotZ((Math.sin(wd * Math.PI) * b * 3 * Math.PI) / 180), rotX((Math.abs(Math.cos(wd * Math.PI - 0.2) * b) * 5 * Math.PI) / 180)));
      }
      {
        // GameRenderer.bobHurt: the view tilts when the player is hurt and tips over on death
        const D = Math.PI / 180, id = () => translate(0, 0, 0);
        if (sv.dead) roll = mul(rotZ((40 - 8000 / (Math.min(sv.deathTime + a, 20) + 200)) * D), roll ?? id());
        // the tilt leans away from where the blow came from (Player.hurtDir)
        // (Options.damageTiltStrength scales the tilt)
        if (sv.hurtTime > 0 && sv.hurtDuration > 0) { let h = (sv.hurtTime - a) / sv.hurtDuration; if (h >= 0) { h = Math.sin(h * h * h * h * Math.PI); roll = mul(rotY(-sv.hurtDir * D), mul(rotZ(-h * 14 * o.damageTiltStrength * D), mul(rotY(sv.hurtDir * D), roll ?? id()))); } }
      }
      // (Camera.calculateFogType, after the camera moved: what the next frame's FOV goes by)
      this.camFogType = eyeFluid;
      // the crosshair target is picked again for every frame (GameRenderer.pick with the partial tick); those who may not
      // build see no outline, and F1 hides it with the rest of the interface
      let outline: number[][] | null = null;
      // (an adventure player sees the outline only on what the main hand may break or be used on)
      if (!this.ui.screen && !o.hideGui && (sv.mayBuild || !sv.spectator) && !sv.dead) {
        const e = p.look(), fh = this.clip(ex, ey, ez, e[0], e[1], e[2], this.reach), main = sv.inv.items[sv.inv.selected];
        if (fh && !this.mobHit && !this.cartHit && this.border.within(fh.x, fh.z) && (sv.mayBuild || adventureAllows(this, main, 'can_break', fh.x, fh.y, fh.z) || adventureAllows(this, main, 'can_place_on', fh.x, fh.y, fh.z))) outline = fh.boxes;
      }
      // GameRenderer.renderLevel: standing in a portal (or with nausea) the view swirls, squeezed about a turning tilted axis
      let worldRoll = roll;
      {
        // (the distortion effects option scales it by its square)
        const pi = this.portals.oEffect + (this.portals.effect - this.portals.oEffect) * a, ni = sv.effects.has('nausea') ? 1 : 0, spin = Math.max(pi, ni) * o.screenEffectScale * o.screenEffectScale;
        if (spin > 0) {
          let skew = 5 / (spin * spin + 5) - spin * 0.04; skew *= skew;
          const ang = ((this.portals.spinTime + a * this.portals.spinSpeed) * Math.PI) / 180, h = Math.SQRT2 / 2;
          const m = mul(rotAxis(ang, 0, h, h), mul(scale(1 / skew, 1, 1), rotAxis(-ang, 0, h, h)));
          worldRoll = roll ? mul(roll, m) : m;
        }
      }
      this.camera = { x: cx, y: cy, z: cz };
      // GameRenderer.getNightVisionScale: full, flickering in its last ten seconds (conduit power gives the water vision instead)
      const nv = this.survival.effects.list.get('night_vision');
      const nightVision = nv && !this.survival.effects.has('darkness') ? (nv.dur === -1 || nv.dur > 200 ? 1 : 0.7 + Math.sin((nv.dur - a) * Math.PI * 0.2) * 0.3) : this.survival.effects.has('conduit_power') ? p.waterVision() : 0;
      // the fog of blindness and darkness (MobEffectFogEnvironment), the pulse of darkness in the light map
      // (Options.darknessEffectScale takes the darkness effect's dimming and pulse down)
      const efx = this.survival.effects, blind = efx.list.get('blindness'), darkness = efx.has('darkness') ? efx.blendFactor('darkness', a) : undefined, dScale = o.darknessEffectScale;
      frame = { x: cx, y: cy, z: cz, yaw, pitch, fov, partial: a, eyeFluid, spectator: this.survival.spectator, waterVision: p.waterVision(), outline, roll: worldRoll, minY: w.minY, playerEyeY: p.eyeY(a), flat: this.flatWorld, nightVision, darken: this.darkenO + (this.darken - this.darkenO) * a,
        blind: blind ? blind.dur : null, darkness, darknessDim: darkness ? darkness * dScale : 0, darkScale: darkness ? Math.max(0, Math.cos((this.gameTime - a) * Math.fround(Math.PI) * 0.025) * 0.45 * darkness * dScale) * dScale : 0 };
      // (what the locator bar measures its angles from)
      this.camView = { x: cx, y: cy, z: cz, yaw: frame.yaw, pitch: frame.pitch, fov: frame.fov, aspect: (this.canvas?.width || 16) / (this.canvas?.height || 9) };
      // GameRenderer.renderItemInHand: only in first person, not while asleep, not for spectators, not with the interface hidden
      // (and ItemInHandRenderer: nothing in the hands shows while looking through a spyglass); the item activation of a
      // totem shows whenever the interface does (ScreenEffectRenderer)
      this.hand.aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
      const arms = !third && !asleep && !o.hideGui && !sv.spectator && !sv.scoping;
      if (arms || (!o.hideGui && this.hand.activating)) {
        this.hand.spinning = p.spinTicks > 0; this.hand.sleeves = [o.modelParts.right_sleeve !== false, o.modelParts.left_sleeve !== false]; this.hand.mainRight = o.mainHand !== 'left';
        this.hand.build(a, viewRot(p.yaw, p.pitch), roll, p.pitch, p.yaw, w.getLight(Math.floor(ex), Math.floor(ey), Math.floor(ez)), sv.usingItem ? { left: sv.useRemaining, total: sv.useTotal, hand: sv.useHand, kind: sv.useKind, id: sv.usedItemId ?? '', charge: sv.chargeDuration(sv.inv.items[sv.useHand === 1 ? 40 : sv.inv.selected]), feedback: this.spears.ticksSinceFeedback(a) } : null, arms);
        frame.handItems = this.hand.items; frame.handSkin = this.hand.skin; frame.handEntity = this.hand.entity.list; frame.handFov = (70 / deathDiv) * fluidFov;
      }
    }
    frame.time = this.gameTime;
    if (this.mode !== 'title') {
      const view = viewRot(frame.yaw, frame.pitch);
      this.effects.build(view, frame.x, frame.y, frame.z, frame.partial, this.sim.entities.filter((e) => this.entityShown('falling_block', e.x, e.y, e.z, 0.98, frame)), this.sim.pistons.moving, this.remote?.transientBlocks());
      const sv = this.survival, pt = frame.partial, hasModels = this.entityModels.has('chest#main');
      let fishingLine: { rgba: number[]; pts: number[] } | null = null;
      // everything with a texture of its own goes into one set of batches: block entities, mobs, shadows, sprite particles
      this.special.camYaw = frame.yaw; this.special.camPitch = frame.pitch;
      if (hasModels) this.special.build(frame.x, frame.y, frame.z, pt, this.gameTime); else this.special.batches.reset();
      frame.dynEntity = this.special.batches.list;
      this.glowBatches.reset(); frame.glowing = this.glowBatches.list;
      frame.portalTime = ((this.gameTime % 24000) + pt) / 24000;
      frame.bossFog = this.endFight.bar.visible;
      // SkyRenderer.extractRenderState and LightmapRenderStateExtractor: the End's flash in the sky, and the sky light it adds
      // (a third under a boss's fog; none with lightning flashes hidden)
      if (this.env.skybox === 'end') {
        const i = this.endFlash.intensity(pt);
        frame.endFlash = [i, this.endFlash.xAngle, this.endFlash.yAngle];
        frame.skyBoost = this.options.hideLightningFlash ? 0 : frame.bossFog ? i / 3 : i;
      } else { frame.endFlash = undefined; frame.skyBoost = 0; }
      this.effects.buildSprites(this.special.batches, view, frame.x, frame.y, frame.z, pt);
      // (where the camera is for the particles made until the next frame: ClientLevel.doAddParticle)
      this.effects.camX = frame.x; this.effects.camY = frame.y; this.effects.camZ = frame.z;
      const darken = Math.trunc(15 - (this.env.get('gameplay/sky_light_level', 1) as number));
      // EvokerFangsRenderer
      if (hasModels) for (const fa of this.mobs.fangs) if (this.entityShown('evoker_fangs', fa.x, fa.y, fa.z, boxSize(0.5, 0.8), frame)) this.mobRenderer.drawFangs(fa, this.special.batches, frame.x, frame.y, frame.z, pt, w.getLight(Math.floor(fa.x), Math.floor(fa.y), Math.floor(fa.z)));
      if (hasModels) for (const m of this.mobs.list) {
        // (the dragon is seen from as far as it is tracked, ten chunks)
        if (m.removed || !w.isLoaded(Math.floor(m.x), Math.floor(m.z)) || !this.mobShown(m, frame)) continue;
        // (LevelRenderer: what the camera sees through is not drawn in first person)
        if (this.options.cameraType === 0 && this.spectated?.ref === m) continue;
        if (m instanceof EnderDragon) {
          this.dragonRenderer.drawDragon(m, this.special.batches, frame.x, frame.y, frame.z, pt, w.getLight(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z)), m.podium());
          continue;
        }
        // EntityRenderer.getBlockLightLevel: blazes and magma cubes glow at full block light
        const ml = w.getLight(Math.floor(m.x), Math.floor(m.y + m.eyeHeight), Math.floor(m.z));
        // (Entity.isInvisibleTo: a spectator, or a team that sees its invisible members, sees it at 15%)
        this.mobRenderer.seesInvisible = m.invisible && !this.mobs.invisibleToPlayer(m);
        const mlight = m.def.fullBright ? (ml < 0 ? 0xff : (ml & 0xf0) | 15) : ml;
        // IllusionerRenderer.submit: an invisible illusioner is four of itself about where it is, each wavering a little
        if (m instanceof Illusioner && m.invisible) {
          const age = m.tickCount + pt;
          m.illusionOffsets(pt).forEach((o, i) => this.mobRenderer.draw(m, this.special.batches, frame.x - o[0] - Math.cos(i + age * 0.5) * 0.025, frame.y - o[1] - Math.cos(i + age * 0.75) * 0.0125, frame.z - o[2] - Math.cos(i + age * 0.7) * 0.025, pt, mlight));
        } else this.mobRenderer.draw(m, this.special.batches, frame.x, frame.y, frame.z, pt, mlight);
        // Minecraft.shouldEntityAppearGlowing: a mob with the glowing effect (or made to glow) is drawn again for its outline
        if (m.effects.has('glowing') || m.data.glowing) {
          // (Entity.getTeamColor: the outline in the colour of its team, white without one)
          const marks = new Map(this.glowBatches.list.map((b) => [b, b.batch.n] as [unknown, number]));
          this.mobRenderer.outlinePass = true; this.mobRenderer.draw(m, this.glowBatches, frame.x, frame.y, frame.z, pt, 0xff); this.mobRenderer.outlinePass = false;
          const team = this.mobs.teamOf(m), rgb = team && team.color !== 'reset' ? FORMAT_COLORS[TEAM_CODES[team.color] ?? 'f'] ?? 0xffffff : 0xffffff;
          // (OutlineBufferSource: one colour for the whole silhouette, whatever its parts are tinted)
          const word = (0xff000000 | ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 0xff)) >>> 0;
          for (const b of this.glowBatches.list) for (let o = marks.get(b) ?? 0; o < b.batch.n; o += 7) b.batch.u[o + 5] = word;
        }
        if (m.showsFire() && m.alive) this.effects.flame(m.ox + (m.x - m.ox) * pt - frame.x, m.oy + (m.y - m.oy) * pt - frame.y, m.oz + (m.z - m.oz) * pt - frame.z, m.width, m.height, frame.yaw, w.getLight(Math.floor(m.x), Math.floor(m.y + m.eyeHeight), Math.floor(m.z)));
        // MobRenderer.getShadowRadius: half the size under a baby
        drawShadow(this.special.batches, w, this.info, m.ox + (m.x - m.ox) * pt, m.oy + (m.y - m.oy) * pt, m.oz + (m.z - m.oz) * pt, m.shadowRadius * m.scale, 1, frame.x, frame.y, frame.z, darken);
        // MobRenderer.shouldShowName: a named mob shows its name while the crosshair is on it, within 64 blocks (not while it is
        // invisible, unless to a spectator: LivingEntityRenderer); ArmorStandRenderer: a stand only when its name is set visible
        // (LivingEntityRenderer.shouldShowName: the name tag visibility of its team, against the player's team; the name with the team's colours)
        // (a mannequin shows its name when it is set visible, named or not; AvatarRenderer.shouldShowName)
        const man = m.def.type === 'mannequin' ? (m as unknown as { description: unknown; descriptionText?: string }) : null;
        const name = m.data.customName !== undefined || (man && m.data.nameVisible) ? this.cmdEntities.mob(m).display() : undefined;
        const team = this.mobs.teamOf(m), mine = team ? this.mobs.teamOf(this.mobs.player) : undefined, seen = !this.mobs.invisibleToPlayer(m);
        const tagged = !team || team.nametagVisibility === 'always' ? seen : team.nametagVisibility === 'never' ? false : team.nametagVisibility === 'hideForOtherTeams' ? (!mine ? seen : team === mine && (team.seeFriendlyInvisibles || seen)) : (!mine ? seen : team !== mine && seen);
        const shows = m.def.type === 'armor_stand' ? !!m.data.nameVisible && tagged : (m === this.mobHit || !!m.data.nameVisible) && tagged;
        if (name && !this.options.hideGui && shows) {
          const nx = m.ox + (m.x - m.ox) * pt - frame.x, ny = m.oy + (m.y - m.oy) * pt + m.height + 0.5 - frame.y, nz = m.oz + (m.z - m.oz) * pt - frame.z;
          // (EntityRenderer.extractNameTags: within the NAME_TAG_DISTANCE attribute, 64 unless changed; what goes below the name
          // within BELOW_NAME_DISTANCE, 10)
          const d2 = nx * nx + (ny - m.height - 0.5) ** 2 + nz * nz, nd = m.attrValue('name_tag_distance'), bnd = m.attrValue('below_name_distance');
          if (d2 < nd * nd) {
            const P = this.namePose; P.reset(); P.translate(nx, ny, nz); P.rotate(1, 180 - frame.yaw); P.rotate(0, -frame.pitch); P.scale(0.025, -0.025, 0.025);
            // EntityRenderer.submitNameDisplay: belowNameDisplay where the name would be and the name above it; a mannequin's is its
            // label (ClientMannequin), anything else's its score on the below_name objective with the objective's name
            const below = d2 >= bnd * bnd ? null : man && m.data.remotePlayer === undefined ? (man.description !== null ? man.descriptionText ?? this.uiAssets.tr('entity.minecraft.mannequin.label') : null) : this.belowNameDisplay(m);
            if (below !== null) { this.signs.text.nameTag(this.special.batches, P, below, ml < 0 ? 0xf0 : ml); P.translate(0, -9 * 1.15, 0); }
            this.signs.text.nameTag(this.special.batches, P, name, ml < 0 ? 0xf0 : ml);
          }
        }
      }
      // ElderGuardianParticleGroup: the ghosts before the eyes
      if (hasModels) for (const age of this.elderGhosts) this.mobRenderer.drawElderGhost(this.special.batches, (age + pt) / 30, frame.yaw, frame.pitch);
      // EndCrystalRenderer (within 128 blocks, or anywhere while it sends a beam), with a shadow of half a block
      if (hasModels) for (const c of this.endFight.list) {
        // (EndCrystal.shouldRenderAtSqrDistance: its size, or anywhere while it sends a beam)
        if (c.dead || !w.isLoaded(Math.floor(c.x), Math.floor(c.z)) || !this.entityShown('end_crystal', c.x, c.y, c.z, c.beam ? 1e6 : 2, frame)) continue;
        this.dragonRenderer.drawCrystal(c, this.special.batches, frame.x, frame.y, frame.z, pt, w.getLight(Math.floor(c.x), Math.floor(c.y), Math.floor(c.z)));
        drawShadow(this.special.batches, w, this.info, c.x, c.y, c.z, 0.5, 1, frame.x, frame.y, frame.z, darken);
      }
      // TheEndGatewayRenderer: the beams of new gateways and of those that cool down (seen from 256 blocks: getViewDistance,
      // the default shouldRender's sphere about the block's centre)
      if (hasModels) for (const e of sv.blockEntities.gateways()) {
        if (!((e.age ?? 0) < 200 || (e.cooldown ?? 0) > 0) || (e.x + 0.5 - frame.x) ** 2 + (e.y + 0.5 - frame.y) ** 2 + (e.z + 0.5 - frame.z) ** 2 >= 256 * 256) continue;
        this.dragonRenderer.drawGatewayBeam(this.special.batches, e.x - frame.x, e.y - frame.y, e.z - frame.z, e.age ?? 0, e.cooldown ?? 0, pt, this.gameTime, w.buildTop);
      }
      // BeaconRenderer: the beam of a beacon on a pyramid (shouldRender: within the render distance across, at any height)
      const beamView = this.options.renderDistance * 16;
      if (hasModels) for (const e of sv.blockEntities.beacons()) {
        if (!(e.levels ?? 0) || !e.beam?.length || (e.x + 0.5 - frame.x) ** 2 + (e.z + 0.5 - frame.z) ** 2 >= beamView * beamView) continue;
        this.dragonRenderer.drawBeaconBeam(this.special.batches, e.x - frame.x, e.y - frame.y, e.z - frame.z, e.beam, pt, this.gameTime, Math.hypot(e.x + 0.5 - frame.x, e.z + 0.5 - frame.z));
      }
      // TestInstanceRenderer: the beam of a test instance block that ran (grey while it runs, green when it passed, red when a
      // required test failed, orange an optional one)
      if (hasModels) for (const e of this.gameTests.inSight(frame.x, frame.y, frame.z, this.options.renderDistance)) {
        const c = e.ti ? this.gameTests.beamColor(e) : null; if (c === null) continue;
        this.dragonRenderer.drawBeaconBeam(this.special.batches, e.x - frame.x, e.y - frame.y, e.z - frame.z, [c & 0xffffff, 1], pt, this.gameTime, Math.hypot(e.x + 0.5 - frame.x, e.z + 0.5 - frame.z));
      }
      // AbstractSignRenderer: the text of the signs
      if (hasModels) this.signs.draw(frame.x, frame.y, frame.z);
      // SpawnerRenderer: the mob spinning inside each spawner
      if (hasModels) { this.spawners.drawAll(frame.x, frame.y, frame.z, pt); this.trials.drawAll(frame.x, frame.y, frame.z, pt); }
      // LeashKnotRenderer, and LeashRenderer: the rope from the mob's leash point to its holder's hand
      if (hasModels) for (const k of this.mobs.knots) this.mobRenderer.drawKnot(this.special.batches, k.px - frame.x, k.py - frame.y, k.pz - frame.z, w.getLight(k.x, k.y, k.z));
      {
        const lp = (a: number, b: number) => a + (b - a) * pt;
        // Entity.getRopeHoldPosition of the holder: the player's right hand, the knot, seven tenths of a mob's or a boat's eyes
        const holderEnd = (hd: unknown): [number, number, number, number] => {
          if (hd === 'player') {
            const pb = (this.avatar.bodyYaw(pt) * Math.PI) / 180, xo = -0.22, zo = p.crouching ? -0.2 : 0.07;
            return [lp(p.ox, p.x) + xo * Math.cos(pb) - zo * Math.sin(pb), lp(p.oy, p.y) + p.height - 1, lp(p.oz, p.z) + xo * Math.sin(pb) + zo * Math.cos(pb), w.getLight(Math.floor(p.x), Math.floor(p.y + p.eyeHeight), Math.floor(p.z))];
          }
          if (hd instanceof Knot) return [hd.px, hd.py + 0.2, hd.pz, w.getLight(hd.x, hd.y, hd.z)];
          if (hd instanceof Mob) return [lp(hd.ox, hd.x), lp(hd.oy, hd.y) + hd.eyeHeight * 0.7, lp(hd.oz, hd.z), w.getLight(Math.floor(hd.x), Math.floor(hd.y + hd.eyeHeight), Math.floor(hd.z))];
          const b = hd as Boat;
          return [lp(b.xo, b.x), lp(b.yo, b.y) + BOAT_HEIGHT * 0.7, lp(b.zo, b.z), w.getLight(Math.floor(b.x), Math.floor(b.y + BOAT_HEIGHT), Math.floor(b.z))];
        };
        // EntityRenderer.extractRenderState: towed by a happy ghast, what supports it hangs by four ropes from the corners of
        // both (Leashable.getQuadLeashOffsets and HappyGhast.getQuadLeashHolderOffsets, turned with each)
        const quad = (hd: unknown, quadOf: number[] | undefined, x: number, y: number, z: number, yr: number, width: number, height: number, light: number): boolean => {
          if (!quadOf || !(hd instanceof Mob) || hd.def.type !== 'happy_ghast') return false;
          const a = quadOffsets(quadOf, width, height), h = quadOffsets(GHAST_HOLDER, hd.width, hd.height), er = (yr * Math.PI) / 180, gr = (lp(hd.yBodyRotO, hd.yBodyRot) * Math.PI) / 180;
          const gx = lp(hd.ox, hd.x), gy = lp(hd.oy, hd.y), gz = lp(hd.oz, hd.z), gl = w.getLight(Math.floor(hd.x), Math.floor(hd.y + hd.eyeHeight), Math.floor(hd.z));
          for (let i = 0; i < 4; i++) {
            const sx = x + a[i][0] * Math.cos(er) - a[i][2] * Math.sin(er), sz = z + a[i][0] * Math.sin(er) + a[i][2] * Math.cos(er);
            const ex = gx + h[i][0] * Math.cos(gr) - h[i][2] * Math.sin(gr), ez = gz + h[i][0] * Math.sin(gr) + h[i][2] * Math.cos(gr);
            this.effects.rope(sx - frame.x, y + a[i][1] - frame.y, sz - frame.z, ex - frame.x, gy + h[i][1] - frame.y, ez - frame.z, light, gl);
          }
          return true;
        };
        for (const m of this.mobs.list) {
          const hd = m.leash; if (!hd || m.removed || !this.mobShown(m, frame)) continue;
          const br = lp(m.yBodyRotO, m.yBodyRot), mx = lp(m.ox, m.x), my = lp(m.oy, m.y), mz = lp(m.oz, m.z), ml = w.getLight(Math.floor(m.x), Math.floor(m.y + m.eyeHeight), Math.floor(m.z));
          if (quad(hd, QUAD_LEASH[m.def.type], mx, my, mz, br, m.width, m.height, ml)) continue;
          // Leashable.getLeashOffset: eye height, four tenths of the width forward, turned with the body (a kind's own: a copper
          // golem's middle)
          const lo = (m as unknown as { leashOffset?(): number[] }).leashOffset?.() ?? [0, m.eyeHeight, m.width * 0.4], r = (br * Math.PI) / 180;
          const ox = lo[0] * Math.cos(r) - lo[2] * Math.sin(r), oz = lo[0] * Math.sin(r) + lo[2] * Math.cos(r), e = holderEnd(hd);
          this.effects.rope(mx + ox - frame.x, my + lo[1] - frame.y, mz + oz - frame.z, e[0] - frame.x, e[1] - frame.y, e[2] - frame.z, ml, e[3]);
        }
        // AbstractBoat.getLeashOffset: at the bow, 0.88 of its height up
        if (this.boats) for (const b of this.boats.boats.list) {
          const hd = b.leash; if (!hd || b.dead || !this.entityShown('oak_boat', b.x, b.y, b.z, boxSize(1.375, 0.5625), frame)) continue;
          const yr = lp(b.yRotO, b.yRot), bx = lp(b.xo, b.x), by = lp(b.yo, b.y), bz = lp(b.zo, b.z), bl = w.getLight(Math.floor(b.x), Math.floor(b.y + BOAT_HEIGHT), Math.floor(b.z));
          if (quad(hd, QUAD_LEASH.boat, bx, by, bz, yr, BOAT_WIDTH, BOAT_HEIGHT, bl)) continue;
          const r = (yr * Math.PI) / 180, fwd = 0.64 * BOAT_WIDTH, e = holderEnd(hd);
          this.effects.rope(bx - fwd * Math.sin(r) - frame.x, by + 0.88 * BOAT_HEIGHT - frame.y, bz + fwd * Math.cos(r) - frame.z, e[0] - frame.x, e[1] - frame.y, e[2] - frame.z, bl, e[3]);
        }
      }
      // what was just picked up, on its way to whoever took it (ItemPickupParticleGroup)
      for (const pk of this.pickups.list) {
        const [x, y, z] = this.pickups.at(pk, pt), L = pk.look;
        if (L.kind === 'arrow') { if (hasModels) this.mobRenderer.drawArrow(L.arrow, this.special.batches, frame.x - (x - pk.x), frame.y - (y - pk.y), frame.z - (z - pk.z), pt, pk.light); continue; }
        if (L.kind === 'item') this.hand.emitDropped(this.effects.solid, L.stack.id, L.count, x - frame.x, y - frame.y, z - frame.z, L.age, L.bobOffs, pk.light, this.special.batches, L.stack);
        else if (hasModels) this.mobRenderer.drawOrb(this.special.batches, x - frame.x, y - frame.y, z - frame.z, L.icon, L.age, pk.light, frame.yaw, frame.pitch);
        else continue;
        // (the shadow as it lay where it was taken: EntityRenderState.shadowPieces, carried along)
        drawShadow(this.special.batches, w, this.info, pk.x, pk.y, pk.z, 0.15, 0.75, frame.x - (x - pk.x), frame.y - (y - pk.y), frame.z - (z - pk.z), darken);
      }
      // dropped items, and the cracks on the block that is being dug
      for (const e of sv.entities.items) {
        const x = e.ox + (e.x - e.ox) * pt, y = e.oy + (e.y - e.oy) * pt, z = e.oz + (e.z - e.oz) * pt;
        if (e.hidden || !this.entityShown('item', e.x, e.y, e.z, 0.25, frame)) continue;
        this.hand.emitDropped(this.effects.solid, e.stack.id, Entities.renderCount(e.stack.count), x - frame.x, y - frame.y, z - frame.z, e.age + pt, e.bobOffs, w.getLight(Math.floor(x), Math.floor(y + 0.125), Math.floor(z)), this.special.batches, e.stack);
        // ItemEntityRenderer: a small faint shadow
        drawShadow(this.special.batches, w, this.info, x, y, z, 0.15, 0.75, frame.x, frame.y, frame.z, darken);
      }
      // experience orbs, with the same faint shadow as an item
      if (hasModels && sv.orbs) for (const o of sv.orbs.list) {
        const x = o.ox + (o.x - o.ox) * pt, y = o.oy + (o.y - o.oy) * pt, z = o.oz + (o.z - o.oz) * pt;
        if (o.dead || !this.entityShown('experience_orb', o.x, o.y, o.z, 0.5, frame)) continue;
        this.mobRenderer.drawOrb(this.special.batches, x - frame.x, y - frame.y, z - frame.z, orbIcon(o.value), o.tickCount + pt, w.getLight(Math.floor(x), Math.floor(y), Math.floor(z)), frame.yaw, frame.pitch);
        drawShadow(this.special.batches, w, this.info, x, y, z, 0.15, 0.75, frame.x, frame.y, frame.z, darken);
      }
      // arrows, and primed TNT: the block a little swollen in its last half second, flashing white every quarter second
      if (hasModels) for (const ar of this.projectiles.arrows) {
        // (AbstractArrow.shouldRenderAtSqrDistance: ten times as far as its size says)
        if (ar.dead || !this.entityShown('arrow', ar.x, ar.y, ar.z, 0.5, frame, 10)) continue;
        const light = w.getLight(Math.floor(ar.x), Math.floor(ar.y), Math.floor(ar.z));
        this.mobRenderer.drawArrow(ar, this.special.batches, frame.x, frame.y, frame.z, pt, light);
        if (ar.fireTicks > 0) this.effects.flame(ar.ox + (ar.x - ar.ox) * pt - frame.x, ar.oy + (ar.y - ar.oy) * pt - frame.y, ar.oz + (ar.z - ar.oz) * pt - frame.z, 0.5, 0.5, frame.yaw, light);
      }
      // thrown potions (not in the first two ticks while still at the thrower's face)
      for (const t of this.projectiles.thrown) {
        if (t.dead) continue;
        const x = t.ox + (t.x - t.ox) * pt, y = t.oy + (t.y - t.oy) * pt, z = t.oz + (t.z - t.oz) * pt;
        if (t.tickCount < 2 && (x - frame.x) ** 2 + (y - frame.y) ** 2 + (z - frame.z) ** 2 < 12.25) continue;
        // (ThrowableProjectile.shouldRenderAtSqrDistance: four times as far as its size says, whatever the option)
        if (!this.entityShown('snowball', t.x, t.y, t.z, 0.25, frame, 4, true)) continue;
        this.hand.emitThrown(this.effects.solid, t.item, x - frame.x, y - frame.y, z - frame.z, frame.yaw, frame.pitch, w.getLight(Math.floor(x), Math.floor(y), Math.floor(z)), potionColor(potionEffects(t.potion)));
      }
      // fireballs (ThrownItemRenderer of a fire charge, three times as big for a ghast's, three quarters for a small one, at full brightness)
      for (const b of this.projectiles.fireballs) {
        if (b.dead) continue;
        const x = b.ox + (b.x - b.ox) * pt, y = b.oy + (b.y - b.oy) * pt, z = b.oz + (b.z - b.oz) * pt;
        if (b.tickCount < 2 && (x - frame.x) ** 2 + (y - frame.y) ** 2 + (z - frame.z) ** 2 < 12.25) continue;
        // (AbstractHurtingProjectile.shouldRenderAtSqrDistance: four times as far as its size says, whatever the option)
        if (!this.entityShown('fireball', b.x, b.y, b.z, b.small || b.skull || b.wind ? 0.3125 : 1, frame, 4, true)) continue;
        if (b.dragon) { if (hasModels) this.dragonRenderer.drawFireball(this.special.batches, x - frame.x, y - frame.y, z - frame.z, frame.yaw, frame.pitch, w.getLight(Math.floor(x), Math.floor(y), Math.floor(z))); continue; }
        if (b.wind) { if (hasModels) this.mobRenderer.drawWindCharge(this.special.batches, x - frame.x, y - frame.y, z - frame.z, b.tickCount + pt, w.getLight(Math.floor(x), Math.floor(y), Math.floor(z))); continue; }
        if (b.skull) { const k = b.skull; if (hasModels) this.mobRenderer.drawWitherSkull(this.special.batches, x - frame.x, y - frame.y, z - frame.z, k.dangerous, k.yRotO + (k.yRot - k.yRotO) * pt, k.xRotO + (k.xRot - k.xRotO) * pt); continue; }
        this.hand.emitThrown(this.effects.solid, 'fire_charge', x - frame.x, y - frame.y, z - frame.z, frame.yaw, frame.pitch, 0xff, -1, b.small ? 0.75 : 3);
      }
      // item frames with what they hold
      this.itemFrames.draw(frame.x, frame.y, frame.z);
      this.survival.blockEntities.drawCampfires(frame.x, frame.y, frame.z);
      this.archaeology.drawBuried(frame.x, frame.y, frame.z);
      this.shelves.draw(frame.x, frame.y, frame.z);
      this.paintings.draw(frame.x, frame.y, frame.z);
      this.displays.draw(frame.x, frame.y, frame.z, pt, frame.yaw, frame.pitch);
      this.cushions.draw(frame.x, frame.y, frame.z);
      // shulker bullets
      // (ShulkerBullet.shouldRenderAtSqrDistance: within 128 blocks)
      if (hasModels) for (const u of this.projectiles.bullets) if (!u.dead && this.entityShown('shulker_bullet', u.x, u.y, u.z, 2, frame, 1, true)) this.mobRenderer.drawBullet(u, this.special.batches, frame.x, frame.y, frame.z, pt, w.getLight(Math.floor(u.x), Math.floor(u.y), Math.floor(u.z)));
      // eyes of ender (ThrownItemRenderer at full brightness; not in the first two ticks while close to the camera)
      for (const e of this.projectiles.eyes) {
        if (e.dead) continue;
        const x = e.ox + (e.x - e.ox) * pt, y = e.oy + (e.y - e.oy) * pt, z = e.oz + (e.z - e.oz) * pt;
        if (e.tickCount < 2 && (x - frame.x) ** 2 + (y - frame.y) ** 2 + (z - frame.z) ** 2 < 12.25) continue;
        if (!this.entityShown('eye_of_ender', e.x, e.y, e.z, 0.25, frame, 4, true)) continue;
        this.hand.emitThrown(this.effects.solid, e.item.id, x - frame.x, y - frame.y, z - frame.z, frame.yaw, frame.pitch, 0xff, -1, 1);
      }
      // FireworkEntityRenderer: the rocket item facing the camera; one shot at an angle lies along the view instead
      // (FireworkRocketEntity.shouldRender: within 64 blocks, and never one that pushes a gliding player)
      for (const r of this.projectiles.rockets) {
        if (r.dead || r.attached) continue;
        const x = r.ox + (r.x - r.ox) * pt, y = r.oy + (r.y - r.oy) * pt, z = r.oz + (r.z - r.oz) * pt;
        if (!this.entityShown('firework_rocket', r.x, r.y, r.z, 1, frame, 1, true)) continue;
        this.hand.emitThrown(this.effects.solid, r.item.id, x - frame.x, y - frame.y, z - frame.z, frame.yaw, frame.pitch, w.getLight(Math.floor(x), Math.floor(y), Math.floor(z)), -1, 1, r.angled);
      }
      // llama spit, facing the way it flies
      for (const t of this.projectiles.spits) {
        if (t.dead || !this.entityShown('llama_spit', t.x, t.y, t.z, 0.25, frame)) continue;
        const x = t.ox + (t.x - t.ox) * pt, y = t.oy + (t.y - t.oy) * pt, z = t.oz + (t.z - t.oz) * pt, deg = 180 / Math.PI;
        this.mobRenderer.drawSpit(this.special.batches, x - frame.x, y - frame.y, z - frame.z, Math.atan2(t.vx, t.vz) * deg, Math.atan2(t.vy, Math.hypot(t.vx, t.vz)) * deg, w.getLight(Math.floor(x), Math.floor(y), Math.floor(z)));
      }
      // minecarts, with the block each kind carries (a primed TNT cart swells and flashes like the block)
      if (hasModels && this.carts.carts.list.length) {
        const b = this.blocks, CG = this.carts.carts;
        for (const c of CG.list) {
          if (c.dead || !this.entityShown('minecart', c.x, c.y, c.z, boxSize(0.98, 0.7), frame)) continue;
          const light = w.getLight(Math.floor(c.x), Math.floor(c.y + 0.35), Math.floor(c.z));
          let contents: ((P: Pose) => void) | null = null, off = 6;
          if (c.type === 'chest_minecart') { off = 8; contents = (P) => this.special.posed(b.id('chest', { facing: 'north' }), P.m, light); }
          else if (c.type === 'furnace_minecart') contents = (P) => this.effects.blockPosed(b.id('furnace', { facing: 'north', lit: c.fuel! > 0 ? 'true' : 'false' }), P.m, light, this.special.batches.get('#atlas', CULL, 0));
          else if (c.type === 'hopper_minecart') { off = 1; contents = (P) => this.effects.blockPosed(b.id('hopper'), P.m, light, this.special.batches.get('#atlas', CULL, 0)); }
          // (getDefaultDisplayBlockState: a command block facing north, a spawner's cage)
          else if (c.type === 'command_block_minecart' || c.type === 'spawner_minecart') { const shown = b.id(c.type === 'spawner_minecart' ? 'spawner' : 'command_block'); contents = (P) => this.effects.blockPosed(shown, P.m, light, this.special.batches.get('#atlas', CULL, 0)); }
          else if (c.type === 'tnt_minecart') contents = (P) => {
            const fuse = c.fuse! > -1 ? c.fuse! - pt + 1 : -1;
            if (fuse > -1 && fuse < 10) { let k = Math.min(Math.max(1 - fuse / 10, 0), 1); k *= k; k *= k; const swell = k * 0.3; P.translate(-swell * 0.5, 0, -swell * 0.5); P.scale(1 + swell, 1 + swell, 1 + swell); }
            const lit = fuse >= 0 && Math.trunc(fuse / 5) % 2 === 0;
            this.effects.blockPosed(b.id('tnt'), P.m, light, this.special.batches.get('#atlas', CULL, lit ? OV_WHITE + 15 : 0));
          };
          this.mobRenderer.drawCart(c, CG, this.special.batches, frame.x, frame.y, frame.z, pt, light, off, contents);
          drawShadow(this.special.batches, w, this.info, c.xo + (c.x - c.xo) * pt, c.yo + (c.y - c.yo) * pt, c.zo + (c.z - c.zo) * pt, 0.7, 1, frame.x, frame.y, frame.z, darken);
        }
      }
      // boats and rafts (lit where their eyes are, Entity.getLightProbePosition)
      if (hasModels && this.boats.boats.list.length) {
        const BG = this.boats.boats;
        for (const bt of BG.list) {
          if (bt.dead || !this.entityShown('oak_boat', bt.x, bt.y, bt.z, boxSize(1.375, 0.5625), frame)) continue;
          const light = w.getLight(Math.floor(bt.x), Math.floor(bt.y + 0.5625), Math.floor(bt.z));
          this.mobRenderer.drawBoat(bt, BG, this.special.batches, frame.x, frame.y, frame.z, pt, light);
          drawShadow(this.special.batches, w, this.info, bt.xo + (bt.x - bt.xo) * pt, bt.yo + (bt.y - bt.yo) * pt, bt.zo + (bt.z - bt.zo) * pt, 0.8, 1, frame.x, frame.y, frame.z, darken);
        }
      }
      // FishingHookRenderer: the bobber, and its line from the rod's tip (drawn with the other lines)
      const hook = this.fishing.hook;
      // (FishingHook.shouldRenderAtSqrDistance: within 64 blocks)
      if (hook && !hook.dead && this.entityShown('fishing_bobber', hook.x, hook.y, hook.z, 1, frame, 1, true)) {
        const hx = hook.ox + (hook.x - hook.ox) * pt, hy = hook.oy + (hook.y - hook.oy) * pt, hz = hook.oz + (hook.z - hook.oz) * pt;
        this.mobRenderer.drawBobber(this.special.batches, hx - frame.x, hy - frame.y, hz - frame.z, w.getLight(Math.floor(hx), Math.floor(hy), Math.floor(hz)), frame.yaw, frame.pitch);
        fishingLine = this.fishingLine(hx, hy, hz, pt, frame);
      }
      if (this.projectiles.tnt.length) {
        const tntState = this.blocks.id('tnt');
        for (const t of this.projectiles.tnt) {
          if (t.dead || !this.entityShown('tnt', t.x, t.y, t.z, 0.98, frame)) continue;
          const x = t.ox + (t.x - t.ox) * pt, y = t.oy + (t.y - t.oy) * pt, z = t.oz + (t.z - t.oz) * pt, fuse = t.fuse - pt + 1;
          // TntRenderer.getSwellAmount and isLit
          let sc = 1; if (fuse < 10) { let k = Math.min(Math.max(1 - fuse / 10, 0), 1); k *= k; k *= k; sc = 1 + k * 0.3; }
          const lit = fuse >= 0 && Math.trunc(fuse / 5) % 2 === 0;
          this.effects.block(tntState, x - frame.x, y - frame.y, z - frame.z, w.getLight(Math.floor(x), Math.floor(y + 0.5), Math.floor(z)), this.special.batches.get('#atlas', CULL, lit ? OV_WHITE + 15 : 0), sc);
          drawShadow(this.special.batches, w, this.info, x, y, z, 0.5, 1, frame.x, frame.y, frame.z, darken);
        }
      }
      if (sv.destroyStage >= 0) this.effects.crackBlock(w.getState(sv.destroyX, sv.destroyY, sv.destroyZ), sv.destroyX - frame.x, sv.destroyY - frame.y, sv.destroyZ - frame.z, sv.destroyStage);
      // the cracks mobs make (Level.destroyBlockProgress: a vindicator at a door)
      for (const c of this.mobCracks.values()) this.effects.crackBlock(w.getState(c[0], c[1], c[2]), c[0] - frame.x, c[1] - frame.y, c[2] - frame.z, c[3]);
      // the player's own body is seen from a detached camera (never a spectator's)
      if (hasModels && this.options.cameraType !== 0 && !sv.spectator) {
        const px = p.ox + (p.x - p.ox) * pt, py = p.oy + (p.y - p.oy) * pt, pz = p.oz + (p.z - p.oz) * pt, light = w.getLight(Math.floor(p.x), Math.floor(p.y + p.eyeHeight), Math.floor(p.z));
        this.avatar.draw(this, this.special.batches, this.effects.solid, frame.x, frame.y, frame.z, pt, light);
        if (sv.fireTicks > 0 && !sv.dead) this.effects.flame(px - frame.x, py - frame.y, pz - frame.z, p.width, p.height, frame.yaw, light);
        // (EntityRenderer.extractRenderState: an invisible entity casts no shadow)
        if (!this.sleep.sleeping && !sv.effects.has('invisibility')) drawShadow(this.special.batches, w, this.info, px, py, pz, 0.5 * p.scale, 1, frame.x, frame.y, frame.z, darken);
      }
      frame.dynSolid = this.effects.solid; frame.dynTrans = this.effects.trans; frame.dynCrack = this.effects.crack;
      // rain and snow around the camera, lightning, and how far the rain lets one see
      const wx = this.weather; wx.build(frame.x, frame.y, frame.z, pt); wx.updateFog(frame.x, frame.y, frame.z, this.frameTicks, pt);
      frame.weather = { rain: wx.rainBatch, snow: wx.snowBatch, bolt: wx.boltBatch, level: wx.rain(pt), thunder: wx.thunder(pt), fog: wx.rainFog };
      // WorldBorderRenderer.extract: within the render distance of a side (or outside), the wall shows, the stronger the nearer
      {
        const wb = this.border, rd = this.options.renderDistance * 16, cx = frame.x, cz = frame.z;
        const x0 = wb.getMinX(pt), x1 = wb.getMaxX(pt), z0 = wb.getMinZ(pt), z1 = wb.getMaxZ(pt);
        const near = !(cx < x1 - rd && cx > x0 + rd && cz < z1 - rd && cz > z0 + rd) && !(cx < x0 - rd) && !(cx > x1 + rd) && !(cz < z0 - rd) && !(cz > z1 + rd);
        const alpha = near ? Math.min(Math.max(Math.pow(1 - wb.distance(cx, cz) / rd, 4), 0), 1) : 0;
        frame.border = alpha > 0 ? { minX: x0, maxX: x1, minZ: z0, maxZ: z1, alpha, tint: STATUS_COLOR[wb.getStatus()], rd } : null;
      }
      frame.lines = this.debugKeys.lines(frame.x, frame.y, frame.z, pt, this.options.cameraType !== 0 && !sv.spectator);
      // (the boxes of structure blocks: BlockEntityWithBoundingBoxRenderer)
      frame.gizmos = this.structureBlocks.gizmos(frame.x, frame.y, frame.z);
      // (the tests': the boxes of test instance blocks, their error markers and the positions /test pos shows, with their
      // texts always on top: TextGizmo.setAlwaysOnTop)
      const tg = this.gameTests.gizmos(frame.x, frame.y, frame.z, this.options.renderDistance, this.structureBlocks.canUse() || sv.spectator);
      if (tg.segs.length || tg.fills.length) { const gz = (frame.gizmos ??= { segs: [], cols: [], marks: [] }); gz.segs.push(...tg.segs); gz.cols.push(...tg.cols); (gz.fills ??= []).push(...tg.fills); }
      for (const t of tg.texts) {
        const P = this.namePose; P.reset(); P.translate(t.x - frame.x, t.y - frame.y, t.z - frame.z); P.rotate(1, 180 - frame.yaw); P.rotate(0, -frame.pitch); P.scale(0.01, -0.01, 0.01);
        this.signs.text.draw(this.special.batches, P, t.text, -this.signs.text.width(t.text) / 2, 0, 0xffffffff, lightWord(0xff), 0, SEE_THROUGH);
      }
      if (fishingLine) (frame.lines ??= []).push(fishingLine);
    }
    this.sounds.setListener(frame.x, frame.y, frame.z, frame.yaw, frame.pitch);
    this.sounds.tickRecords();
    // a screen with the end portal's stars behind it (the credits, a trip to or from the End) gets them from the renderer
    const scr0 = this.ui.screen as { portalBackground?: boolean; glPortal?: boolean } | null;
    frame.portalScreen = !!scr0?.portalBackground; frame.portalTime ??= ((this.gameTime % 24000) + frame.partial) / 24000;
    // GameRenderer.update: the player's post effects (/posteffect), then the sight of what a spectator sees through
    if (this.mode === 'play') {
      const pe = this.survival.postEffects, se = this.spectatedEffect && this.spectatedEffectOn ? this.spectatedEffect : null;
      frame.postEffects = se ? [...pe, se] : pe; frame.menuBlur = this.options.menuBackgroundBlurriness;
    }
    this.renderer.render(frame, this.env);
    this.tryWorldIcon(now);
    if (scr0 && scr0.portalBackground) scr0.glPortal = true;
    {
      // Hud.extractCrosshair: first person only; a spectator sees it over what can be opened or entered
      const sv = this.survival, scr = this.ui.screen;
      this.hud.showCrosshair(this.mode === 'play' && this.ready && !this.options.hideGui && this.options.cameraType === 0 && (!scr || scr.keepsCrosshair) && !this.debugOverlay.list.isCurrentlyEnabled('3d_crosshair')
        && (!sv.spectator || !!this.mobHit || (!!this.hit && this.hasMenu(this.hit.state, this.hit.x, this.hit.y, this.hit.z))));
    }
    this.toasts.update();
    this.hud.frameStart(); this.ui.render(a, now);
    if (this.wantShot) { this.wantShot = false; this.saveScreenshot(); }
  }
  /** Camera.getMaxZoom: how far behind the eyes the detached camera can go before a block is in the way */
  /**
   * Camera.getMaxZoom: eight rays back from the corners of a little cube around the eyes; 26.4: the cube as big as the near
   * plane's corner is far from the eye (Camera.getNearPlane at the larger of the FOV and the option's), at least 0.1, and the
   * distance taken from each ray's start
   */
  private maxZoom(x: number, y: number, z: number, forward: number[], max: number, fov: number): number {
    const ph = Math.tan(Math.fround(fov * Math.fround(Math.PI / 180)) / 2) * 0.05, pw = ph * ((this.canvas?.width || 16) / (this.canvas?.height || 9));
    const jitter = Math.max(0.1, Math.fround(Math.sqrt(0.05 * 0.05 + ph * ph + pw * pw)));
    for (let i = 0; i < 8; i++) {
      const ox = ((i & 1) * 2 - 1) * jitter, oy = (((i >> 1) & 1) * 2 - 1) * jitter, oz = (((i >> 2) & 1) * 2 - 1) * jitter;
      const h = this.clip(x + ox, y + oy, z + oz, -forward[0], -forward[1], -forward[2], max, false, true);
      if (h) { const d2 = Math.fround((h.px - x - ox) ** 2 + (h.py - y - oy) ** 2 + (h.pz - z - oz) ** 2); if (d2 < max * max) max = Math.fround(Math.sqrt(d2)); }
    }
    return max;
  }
  /**
   * GameRenderer.tryTakeScreenshotIfNeeded: a world with no picture gets one (once a second it looks), as soon as more than
   * ten pieces of it are drawn and nothing is left to draw: a square from the middle of the view, without the interface,
   * made 64 by 64. (Not while a screen is open: the view is blurred behind it here.)
   */
  private tryWorldIcon(now: number) {
    const save = this.save_;
    if (this.hasWorldIcon || this.mode !== 'play' || !this.ready || !save || this.ui.screen) return;
    if (now - this.lastIconAttempt < 1000) return;
    this.lastIconAttempt = now;
    if (worldIcons.has(save.id)) { this.hasWorldIcon = true; return; }
    if (this.world.countMeshed() <= 10 || !this.world.allMeshed) return;
    const gl = this.canvas; let w = gl.width, h = gl.height, x = 0, y = 0;
    if (w > h) { x = Math.trunc((w - h) / 2); w = h; } else { y = Math.trunc((h - w) / 2); h = w; }
    try {
      const c = document.createElement('canvas'); c.width = 64; c.height = 64;
      const g = c.getContext('2d'); if (!g) return;
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.drawImage(gl, x, y, w, h, 0, 0, 64, 64);
      worldIcons.set(save.id, c.toDataURL('image/png'));
      this.hasWorldIcon = true;
    } catch (e) { console.warn('world icon', e); }
  }
  /** Screenshot.grab: the frame as it is on screen (interface included) becomes a PNG named by date and time */
  private saveScreenshot() {
    const gl = this.canvas, ui = this.ui.canvas, c = document.createElement('canvas'); c.width = gl.width; c.height = gl.height;
    const g = c.getContext('2d'); if (!g) return;
    try {
      g.drawImage(gl, 0, 0);
      // (the world border's warning vignette, multiplied into the view as it is on screen)
      const vig = this.hud.warnLayer; if (vig && vig.style.display !== 'none') { g.save(); g.globalCompositeOperation = 'multiply'; g.imageSmoothingEnabled = true; g.drawImage(vig, 0, 0, c.width, c.height); g.restore(); }
      g.drawImage(ui, 0, 0, c.width, c.height);
      const d = new Date(), z = (n: number) => String(n).padStart(2, '0');
      let name = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}.${z(d.getMinutes())}.${z(d.getSeconds())}`;
      // a second picture within the same second gets a number
      if (this.lastShot.startsWith(name)) { const n = this.lastShot === name ? 2 : +this.lastShot.slice(name.length + 1) + 1; name += '_' + n; }
      this.lastShot = name;
      c.toBlob((blob) => {
        if (!blob) { this.chat(this.uiAssets.tr('screenshot.failure', 'no image'), 'client'); return; }
        const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = name + '.png';
        document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
        if (this.mode === 'play') this.chat(this.uiAssets.tr('screenshot.success', '\u00a7n' + name + '.png\u00a7r'), 'client');
      }, 'image/png');
    } catch (e) { this.chat(this.uiAssets.tr('screenshot.failure', String(e)), 'client'); }
  }
  /** the game mode changes (GameModeCommand.setMode): by command, by the switcher (F3 + F4) or by F3 + N */
  setGameMode(mode: GameMode, quiet = false) {
    const sv = this.survival; if (sv.mode === mode) return;
    sv.setMode(mode); this.cursor.stack = null; if (this.save_) { this.save_.mode = mode; this.saves.persist(); }
    // (sendSuccess: the game rule send_command_feedback keeps it out of the chat)
    if (!quiet && this.rules.sendCommandFeedback) this.chat(this.uiAssets.tr('commands.gamemode.success.self', this.uiAssets.tr('gameMode.' + mode)));
  }
  /** a teleport by command */
  /**
   * FishingHookRenderer.getPlayerHandPos and the line: sixteen pieces of a curve from a quarter above the bobber to the rod's
   * tip (in the first person a point fixed on the view, to the side of the rod's hand; otherwise by the body), black
   */
  private fishingLine(hx: number, hy: number, hz: number, pt: number, frame: Frame): { rgba: number[]; pts: number[] } {
    // (FishingHookRenderer.getHoldingArm: the arm of the hand that holds the rod)
    const p = this.player, m = this.fishing.castIn(0) === (this.options.mainHand !== 'left') ? 1 : -1, ex = p.ox + (p.x - p.ox) * pt, ey = p.eyeY(pt), ez = p.oz + (p.z - p.oz) * pt;
    const swing = Math.sin(Math.sqrt(this.hand.swingProgress(pt)) * Math.PI);
    let tx: number, ty: number, tz: number;
    if (this.options.cameraType === 0) {
      // Camera.getNearPlane(fov).getPointOnPlane(side * 0.525, -0.1), scaled by 960 / fov, turned with the swing
      const fov = this.options.fov, yr = (frame.yaw * Math.PI) / 180, pr = (frame.pitch * Math.PI) / 180, cv = this.renderer.canvas;
      const ph = Math.tan(((fov * Math.PI) / 180) / 2) * Math.fround(0.05), pw = ph * (cv.width / Math.max(1, cv.height)), sc = 960 / fov;
      const F = [-Math.sin(yr) * Math.cos(pr), -Math.sin(pr), Math.cos(yr) * Math.cos(pr)], L = [Math.cos(yr), 0, Math.sin(yr)], U = [-Math.sin(pr) * Math.sin(yr), Math.cos(pr), Math.sin(pr) * Math.cos(yr)];
      let v = [0, 1, 2].map((i) => (F[i] * Math.fround(0.05) + U[i] * ph * -0.1 - L[i] * pw * m * 0.525) * sc);
      // Vec3.yRot(swing / 2), then xRot(-swing * 0.7)
      const a = swing * 0.5, b = -swing * 0.7;
      v = [v[0] * Math.cos(a) + v[2] * Math.sin(a), v[1], v[2] * Math.cos(a) - v[0] * Math.sin(a)];
      v = [v[0], v[1] * Math.cos(b) + v[2] * Math.sin(b), v[2] * Math.cos(b) - v[1] * Math.sin(b)];
      tx = ex + v[0]; ty = ey + v[1]; tz = ez + v[2];
    } else {
      const br = (this.avatar.bodyYaw(pt) * Math.PI) / 180, sn = Math.sin(br), cs = Math.cos(br), right = m * 0.35, fwd = 0.8;
      tx = ex - cs * right - sn * fwd; ty = ey + (p.crouching ? -0.1875 : 0) - 0.45; tz = ez - sn * right + cs * fwd;
    }
    const ox = hx - frame.x, oy = hy - frame.y, oz = hz - frame.z, xa = tx - hx, ya = ty - (hy + 0.25), za = tz - hz, pts: number[] = [];
    const at = (t: number) => [ox + xa * t, oy + ya * (t * t + t) * 0.5 + 0.25, oz + za * t];
    for (let i = 0; i < 16; i++) pts.push(...at(i / 16), ...at((i + 1) / 16));
    return { rgba: [0, 0, 0, 1], pts };
  }
  /**
   * PointedDripstoneBlock.spawnDripParticle: a drop under the tip of a stalactite, of what is over the block it hangs from
   * (the dimension's own drop where nothing is)
   */
  dripstoneDrip(x: number, y: number, z: number, s = this.world.getState(x, y, z), fa = this.sim.speleothems.fluidAbove(s, x, y, z)) {
    if (!fa) return;
    const info = this.info, o = info.flags[s] & F.OFFSET ? info.offset(this.blocks.name(s), x, z) : [0, 0, 0];
    let kind = fa.fluid === 2 ? 'dripping_dripstone_lava' : fa.fluid === 1 ? 'dripping_dripstone_water' : '';
    if (!kind) { const v = this.env.point('visual/default_dripstone_particle', this.biomeIndexAt(x, fa.y, z)); kind = String(v?.type ?? v ?? 'dripping_dripstone_water').replace('minecraft:', ''); }
    this.effects.spawn(kind, x + 0.5 + o[0], y + 0.3125 - 0.0625, z + 0.5 + o[2]);
  }
  teleport(x: number, y: number, z: number, yaw: number, pitch: number) {
    // (a player in a boat gets out first)
    const bt = this.boats?.riding(); if (bt) this.boats.boats.stopRiding(bt, this.player as unknown as import('../game/boats').BoatPeer);
    const p = this.player; p.setPos(x, y, z); p.yaw = yaw; p.pitch = Math.max(-90, Math.min(90, pitch)); p.fallDistance = 0;
  }
  /** the game rules the port knows, saved with the world */
  rules = defaultRules();
  /** the game rule fire_spread_radius_around_player (-1: fire spreads everywhere) */
  fireSpreadRadius = 128;
  /** the game rules players_nether_portal_default_delay and players_nether_portal_creative_delay (ticks in a portal before the trip) */
  netherPortalDelay = 80; netherPortalCreativeDelay = 0;
  saveRules() { this.saveNow(); }
}
