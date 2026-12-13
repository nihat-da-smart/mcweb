// The client options (Options) that the port honours, saved in the browser's local storage, and the key bindings.
import { KeyBinds } from './keys';
import type { ResourcePacks } from './resourcepacks';

/** CameraType: first person, third person from behind, third person from the front */
export type CameraType = 0 | 1 | 2;
export class Options {
  fov = 70; renderDistance = 8; guiScale = 0; gamma = 0.5; viewBobbing = true;
  // video settings (VideoSettingsScreen): GraphicsPreset (fast, fancy, fabulous or custom, which the other settings of
  // quality become when one of them is changed by hand); BiomeBlend's radius (0 to 7: 1x1 to 15x15); PrioritizeChunkUpdates
  // (none, byPlayer or nearby); the simulation distance; smooth lighting; CloudStatus (off, fast or fancy); ParticleStatus
  // (all, decreased or minimal); the mipmap levels; entity shadows and how far entities are drawn (0.5 to 5 times); how far
  // the clouds reach (in chunks); leaves that can be seen through; improved transparency; TextureFilteringMethod (none, rgss
  // or anisotropic) and the anisotropy (2 to the power of 1 to 3); the radius of rain and snow (blocks); the framerate
  // limit (260: none), VSync, InactivityFpsLimit (minimized or afk), exclusive fullscreen, PreferredGraphicsApi (default,
  // opengl or vulkan), the autosave indicator and how long chunks take to fade in (seconds)
  graphicsPreset = 'fancy'; biomeBlendRadius = 2; prioritizeChunkUpdates = 'none'; simulationDistance = 12; ao = true;
  cloudStatus = 'fancy'; particles = 'all'; mipmapLevels = 4; entityShadows = true; entityDistanceScaling = 1; cloudRange = 128;
  cutoutLeaves = true; improvedTransparency = false; textureFiltering = 'none'; maxAnisotropyBit = 2; weatherRadius = 10;
  /** (26.4) Options.improvedFog: the far terrain fades into the sky drawn behind it rather than into the fog's colour */
  improvedFog = true;
  framerateLimit = 120; enableVsync = true; inactivityFpsLimit = 'afk'; exclusiveFullscreen = false; graphicsApi = 'default';
  showAutosaveIndicator = true; chunkSectionFadeInTime = 0.75;
  // the online options (OnlineOptionsScreen): listed among a server's players, the Realms notifications, the friends'
  // notifications in game and what friends see of the player (PresenceSharing: none, limited, all)
  allowServerListing = true; realmsNotifications = true; inGameNotification = false; sharePresence = 'all';
  /** the darkened edges of the view in dark places (Options.vignette) */
  vignette = true;
  /** AttackIndicatorStatus: 0 off, 1 under the crosshair, 2 next to the hotbar */
  attackIndicator = 1;
  /** the volume of each SoundSource (0 to 1) */
  soundVolumes: Record<string, number> = {};
  /** MusicFrequency: DEFAULT, FREQUENT or CONSTANT */
  musicFrequency = 'DEFAULT';
  /** closed captions of the sounds (the SubtitleOverlay) */
  showSubtitles = false;
  /** HRTF panning of the sounds in the world instead of Classic Stereo */
  directionalAudio = false;
  /** MusicToastDisplayState: never, pause (the song on the pause screen) or pause_and_toast (and a toast when one starts) */
  musicToast = 'never';
  /** TutorialSteps: the step of the tutorial for a new player (movement at first, none once done) */
  tutorialStep = 'movement';
  /** how long notifications (the captions among them) stay, as a multiple of their time (0.5 to 10) */
  notificationDisplayTime = 1;
  /** the opacity of the black behind text, and whether it is behind the chat only (else the captions and the rest take it too) */
  textBackgroundOpacity = 0.5; backgroundForChatOnly = true;
  // chat settings (ChatOptionsScreen): ChatVisiblity full, system (commands only) or hidden; the chat's text opacity, size,
  // line spacing, delay of player messages (seconds), width and heights (shares of their ranges)
  chatVisibility = 'full'; chatColors = true; chatLinks = true; chatLinksPrompt = true;
  chatOpacity = 1; chatScale = 1; chatLineSpacing = 0; chatDelay = 0; chatWidth = 1; chatHeightFocused = 1; chatHeightUnfocused = 70 / 160;
  /** NarratorStatus: off, all, chat or system */
  narrator = 'off'; autoSuggestions = true; hideMatchedNames = true; reducedDebugInfo = false; onlyShowSecureChat = false; saveChatDrafts = false;
  /** Options.joinedFirstServer: the toast of the Other Players key has been shown */
  joinedFirstServer = false;
  /** the GUI scale of the debug screen: -1 the same as the rest, 0 half the largest there is room for, else that scale where it is smaller */
  debugGuiScale = -1;
  // accessibility settings (AccessibilityOptionsScreen)
  highContrast = false; highContrastBlockOutline = false; menuBackgroundBlurriness = 5; panoramaSpeed = 1; hideSplashTexts = false; hideLightningFlash = false; darkMojangStudiosBackground = false;
  /** the strength of the swirl of portals and nausea, of the changes of the field of view, of the pulse of darkness and of the tilt when hurt */
  screenEffectScale = 1; fovEffectScale = 1; darknessEffectScale = 1; damageTiltStrength = 1;
  /** the shimmer of enchanted items: how fast it moves and how strong it is */
  glintSpeed = 0.5; glintStrength = 0.75;
  narratorHotkey = true; rotateWithMinecart = false;
  /** the resource packs in use from the bottom up (the default one, always in use, left out), and those of them made for another version */
  resourcePacks: string[] = []; incompatibleResourcePacks: string[] = [];
  /** Options.languageCode, forceUnicodeFont and japaneseGlyphVariants */
  language = 'en_us'; forceUnicodeFont = false; japaneseGlyphVariants = false;
  // skin customisation (SkinCustomizationScreen): PlayerModelPart, and the arm that holds the main hand's item
  modelParts: Record<string, boolean> = { cape: true, jacket: true, left_sleeve: true, right_sleeve: true, left_pants_leg: true, right_pants_leg: true, hat: true };
  mainHand = 'right';
  // mouse settings
  sensitivity = 0.5; mouseWheelSensitivity = 1; discreteMouseScroll = false; invertMouseX = false; invertMouseY = false;
  // controls
  toggleCrouch = false; toggleSprint = false; toggleAttack = false; toggleUse = false; autoJump = false; sprintWindow = 7; operatorItemsTab = false;
  /** whether the shortcuts that close the game work without a question (here: the browser's shortcuts that close the tab) */
  quitShortcuts = true;
  /** macOS: Control with a left click counts as a right click */
  ctrlClickEmulatesRightClick = false;
  allowCursorChanges = true;
  // toggled by debug keys
  advancedItemTooltips = false; pauseOnLostFocus = true;
  fullscreen = false;
  /** not saved: the game starts in first person with the plain camera and the HUD shown */
  cameraType: CameraType = 0; smoothCamera = false; hideGui = false;
  keys: KeyBinds;
  constructor() {
    let saved: Record<string, unknown> = {};
    try { saved = JSON.parse(localStorage.getItem('mcweb.options') ?? '{}') ?? {}; } catch { /* defaults */ }
    for (const k of Object.keys(saved)) if (k in this && k !== 'keys' && k !== 'cameraType' && k !== 'smoothCamera' && k !== 'hideGui' && k !== 'fullscreen' && typeof saved[k] === typeof (this as Record<string, unknown>)[k]) (this as Record<string, unknown>)[k] = saved[k];
    this.keys = new KeyBinds(this);
    this.keys.load(saved.keys);
  }
  /** loadSelectedResourcePacks: the packs of the options put in use (those that went, or that no longer fit the game unless chosen as such, are let go) */
  loadSelectedResourcePacks(repo: ResourcePacks) {
    const selected: string[] = [], keep: string[] = [];
    for (const id of this.resourcePacks) {
      let real: string | null = repo.exists(id) ? id : null;
      if (!real && !id.startsWith('file/') && repo.exists('file/' + id)) real = 'file/' + id;
      if (!real) { console.warn(`Removed resource pack ${id} from options because it doesn't seem to exist anymore`); continue; }
      const ok = repo.info(real).compat === 'compatible';
      if (!ok && !this.incompatibleResourcePacks.includes(id)) { console.warn(`Removed resource pack ${id} from options because it is no longer compatible`); continue; }
      if (ok && this.incompatibleResourcePacks.includes(id)) { this.incompatibleResourcePacks = this.incompatibleResourcePacks.filter((p) => p !== id); keep.push(id); continue; }
      keep.push(id); if (!selected.includes(real)) selected.push(real);
    }
    this.resourcePacks = keep;
    repo.select(selected);
  }
  /** updateResourcePacks: the packs in use kept in the options; whether they changed (the game then loads its resources again) */
  updateResourcePacks(repo: ResourcePacks): boolean {
    const old = this.resourcePacks.join('\n');
    this.resourcePacks = repo.chosen; this.incompatibleResourcePacks = this.resourcePacks.filter((id) => repo.info(id).compat !== 'compatible');
    this.save();
    return this.resourcePacks.join('\n') !== old;
  }
  save() {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(this)) if (k !== 'keys' && k !== 'cameraType' && k !== 'smoothCamera' && k !== 'hideGui' && k !== 'fullscreen' && k !== 'onSave') o[k] = v;
    o.keys = this.keys.toJSON();
    try { localStorage.setItem('mcweb.options', JSON.stringify(o)); } catch { /* storage full or blocked */ }
    // (Options.broadcastOptions: a server is told what changed)
    this.onSave?.();
  }
  /** not saved: called after the options were saved (a server's session sends them on) */
  onSave: (() => void) | null = null;
}
