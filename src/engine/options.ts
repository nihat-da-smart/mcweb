// The client options (Options) that the port honours, saved in the browser's local storage, and the key bindings.
import { KeyBinds } from './keys';

/** CameraType: first person, third person from behind, third person from the front */
export type CameraType = 0 | 1 | 2;
export class Options {
  fov = 70; renderDistance = 8; guiScale = 0; gamma = 0.5; viewBobbing = true;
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
  save() {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(this)) if (k !== 'keys' && k !== 'cameraType' && k !== 'smoothCamera' && k !== 'hideGui' && k !== 'fullscreen') o[k] = v;
    o.keys = this.keys.toJSON();
    try { localStorage.setItem('mcweb.options', JSON.stringify(o)); } catch { /* storage full or blocked */ }
  }
}
