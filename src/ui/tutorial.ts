// Tutorial: the hints for a new player, one step at a time (Options.tutorialStep, kept with the options): move and look
// around, then in survival find a tree, punch it, open the inventory and craft planks. Each step shows its toast after a
// while and goes on as soon as the player does what it asks.
import { TutorialToast } from './toasts';
import type { Game, ItemStack } from '../engine/game';

/** TutorialSteps */
export const TUTORIAL_STEPS = ['movement', 'find_tree', 'punch_tree', 'open_inventory', 'craft_planks', 'none'] as const;
export type TutorialStep = typeof TUTORIAL_STEPS[number];

/** TutorialStepInstance */
interface StepInstance {
  tick(): void;
  clear(): void;
  onInput?(moved: boolean): void;
  onMouse?(dx: number, dy: number): void;
  onLookAt?(state: number): void;
  onDestroyBlock?(state: number, progress: number): void;
  onOpenInventory?(): void;
  onGetItem?(st: ItemStack): void;
}

export class Tutorial {
  private instance: StepInstance | null = null;
  /** what the inventory held at the last look (ClientPacketListener.handleContainerSetSlot tells of every slot that changes) */
  private seen: string[] = [];
  constructor(private game: Game) {}
  private get step(): TutorialStep { const s = this.game.options.tutorialStep as TutorialStep; return TUTORIAL_STEPS.includes(s) ? s : 'none'; }
  /** Tutorial.key: the key of a binding, in bold */
  key(name: 'up' | 'left' | 'down' | 'right' | 'jump' | 'attack' | 'inventory' | 'otherPlayers'): string { return '§l' + this.game.keyLabel(this.game.options.keys[name]) + '§r'; }
  isSurvival(): boolean { return this.game.survival.mode === 'survival'; }
  toast(icon: ConstructorParameters<typeof TutorialToast>[1], title: string, message: string | null, progressable: boolean): TutorialToast {
    const t = new TutorialToast(this.game.ui.g, icon, title, message, progressable);
    this.game.toasts.add(t);
    return t;
  }
  tr(key: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(key, ...a); }
  /** Tutorial.setStep: kept in the options, and the new step starts at once */
  setStep(step: TutorialStep) {
    const o = this.game.options; o.tutorialStep = step; o.save();
    if (this.instance) { this.instance.clear(); this.instance = this.create(step); }
  }
  private create(step: TutorialStep): StepInstance {
    switch (step) {
      case 'movement': return new MovementStep(this);
      case 'find_tree': return new FindTreeStep(this);
      case 'punch_tree': return new PunchTreeStep(this);
      case 'open_inventory': return new OpenInventoryStep(this);
      case 'craft_planks': return new CraftPlanksStep(this);
      default: return { tick() {}, clear() {} };
    }
  }
  /** Tutorial.tick, every client tick of a level that is not paused: a step is made when a world is open */
  tick() {
    if (!this.instance) { this.instance = this.create(this.step); this.seen = []; }
    this.watchInventory();
    this.instance.tick();
  }
  /** Tutorial.stop: the world was left (the toasts of the step go) */
  stop() { if (this.instance) { this.instance.clear(); this.instance = null; } }
  /** the slots that changed since the last tick, as handleContainerSetSlot would report them */
  private watchInventory() {
    const items = this.game.survival.inv.items;
    for (let i = 0; i < items.length; i++) {
      const s = items[i], key = s ? s.id + ':' + s.count : '';
      if (this.seen[i] !== undefined && this.seen[i] !== key && s) this.instance?.onGetItem?.(s);
      this.seen[i] = key;
    }
  }
  onInput(moved: boolean) { this.instance?.onInput?.(moved); }
  onMouse(dx: number, dy: number) { this.instance?.onMouse?.(dx, dy); }
  onLookAt(state: number) { this.instance?.onLookAt?.(state); }
  onDestroyBlock(state: number, progress: number) { this.instance?.onDestroyBlock?.(state, progress); }
  onOpenInventory() { this.instance?.onOpenInventory?.(); }
  // ---------------- the facts the steps ask about
  inInventory(test: (id: string) => boolean): boolean { return this.game.survival.inv.items.some((s) => !!s && test(s.id)); }
  itemTag(id: string, tag: string): boolean { return this.game.survival.items.inTag(id, tag); }
  blockTag(state: number, tag: string): boolean { return this.game.mobs.world.blockTag(state, tag); }
  /** FindTreeTutorialStepInstance.hasPunchedTreesPreviously: a block of the tag was ever mined */
  minedAny(tag: string): boolean {
    const g = this.game;
    for (const [block, v] of g.survival.stats.entries('mined')) if (v > 0 && g.blocks.has(block) && this.blockTag(g.blocks.id(block), tag)) return true;
    return false;
  }
  /** CraftPlanksTutorialStep.hasCraftedPlanksPreviously */
  craftedAny(tag: string): boolean { for (const [id, v] of this.game.survival.stats.entries('crafted')) if (v > 0 && this.itemTag(id, tag)) return true; return false; }
}

/** MovementTutorialStepInstance: after five seconds the keys to move, then the mouse to look, each until done for two seconds */
class MovementStep implements StepInstance {
  private moveToast: TutorialToast | null = null; private lookToast: TutorialToast | null = null;
  private waiting = 0; private timeMoved = 0; private timeLooked = 0; private moved = false; private turned = false; private moveDone = -1; private lookDone = -1;
  constructor(private t: Tutorial) {}
  tick() {
    const t = this.t;
    this.waiting++;
    if (this.moved) { this.timeMoved++; this.moved = false; }
    if (this.turned) { this.timeLooked++; this.turned = false; }
    if (this.moveDone === -1 && this.timeMoved > 40) { this.moveToast?.hide(); this.moveToast = null; this.moveDone = this.waiting; }
    if (this.lookDone === -1 && this.timeLooked > 40) { this.lookToast?.hide(); this.lookToast = null; this.lookDone = this.waiting; }
    if (this.moveDone !== -1 && this.lookDone !== -1) { t.setStep(t.isSurvival() ? 'find_tree' : 'none'); return; }
    this.moveToast?.updateProgress(this.timeMoved / 40);
    this.lookToast?.updateProgress(this.timeLooked / 40);
    if (this.waiting >= 100) {
      if (this.moveDone === -1 && !this.moveToast) {
        this.moveToast = t.toast('movement_keys', t.tr('tutorial.move.title', t.key('up'), t.key('left'), t.key('down'), t.key('right')), t.tr('tutorial.move.description', t.key('jump')), true);
      } else if (this.moveDone !== -1 && this.waiting - this.moveDone >= 20 && this.lookDone === -1 && !this.lookToast) {
        this.lookToast = t.toast('mouse', t.tr('tutorial.look.title'), t.tr('tutorial.look.description'), true);
      }
    }
  }
  clear() { this.moveToast?.hide(); this.moveToast = null; this.lookToast?.hide(); this.lookToast = null; }
  onInput(moved: boolean) { if (moved) this.moved = true; }
  onMouse(dx: number, dy: number) { if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) this.turned = true; }
}

/** FindTreeTutorialStepInstance: after five minutes a hint to find a tree; looking at one moves on */
class FindTreeStep implements StepInstance {
  private toast: TutorialToast | null = null; private waiting = 0;
  constructor(private t: Tutorial) {}
  tick() {
    const t = this.t;
    this.waiting++;
    if (!t.isSurvival()) { t.setStep('none'); return; }
    if (this.waiting === 1 && (t.inInventory((id) => t.itemTag(id, 'completes_find_tree_tutorial')) || t.minedAny('completes_find_tree_tutorial'))) { t.setStep('craft_planks'); return; }
    if (this.waiting >= 6000 && !this.toast) this.toast = t.toast('tree', t.tr('tutorial.find_tree.title'), t.tr('tutorial.find_tree.description'), false);
  }
  clear() { this.toast?.hide(); this.toast = null; }
  onLookAt(state: number) { if (this.t.blockTag(state, 'completes_find_tree_tutorial')) this.t.setStep('punch_tree'); }
  onGetItem(st: ItemStack) { if (this.t.itemTag(st.id, 'completes_find_tree_tutorial')) this.t.setStep('craft_planks'); }
}

/** PunchTreeTutorialStepInstance: after thirty seconds (or a log given up on four times) how to break it, with its progress */
class PunchTreeStep implements StepInstance {
  private toast: TutorialToast | null = null; private waiting = 0; private resets = 0;
  constructor(private t: Tutorial) {}
  tick() {
    const t = this.t;
    this.waiting++;
    if (!t.isSurvival()) { t.setStep('none'); return; }
    if (this.waiting === 1 && (t.inInventory((id) => t.itemTag(id, 'logs')) || t.minedAny('completes_find_tree_tutorial'))) { t.setStep('craft_planks'); return; }
    if ((this.waiting >= 600 || this.resets > 3) && !this.toast) this.toast = t.toast('tree', t.tr('tutorial.punch_tree.title'), t.tr('tutorial.punch_tree.description', t.key('attack')), true);
  }
  clear() { this.toast?.hide(); this.toast = null; }
  onDestroyBlock(state: number, progress: number) {
    const log = this.t.blockTag(state, 'logs');
    if (log && progress > 0) { this.toast?.updateProgress(progress); if (progress >= 1) this.t.setStep('open_inventory'); }
    else if (this.toast) this.toast.updateProgress(0);
    else if (log) this.resets++;
  }
  onGetItem(st: ItemStack) { if (this.t.itemTag(st.id, 'logs')) this.t.setStep('craft_planks'); }
}

/** OpenInventoryTutorialStep: after thirty seconds the key of the inventory */
class OpenInventoryStep implements StepInstance {
  private toast: TutorialToast | null = null; private waiting = 0;
  constructor(private t: Tutorial) {}
  tick() {
    const t = this.t;
    this.waiting++;
    if (!t.isSurvival()) { t.setStep('none'); return; }
    if (this.waiting >= 600 && !this.toast) this.toast = t.toast('recipe_book', t.tr('tutorial.open_inventory.title'), t.tr('tutorial.open_inventory.description', t.key('inventory')), false);
  }
  clear() { this.toast?.hide(); this.toast = null; }
  onOpenInventory() { this.t.setStep('craft_planks'); }
}

/** CraftPlanksTutorialStep: after a minute a hint to craft planks; any planks end the tutorial */
class CraftPlanksStep implements StepInstance {
  private toast: TutorialToast | null = null; private waiting = 0;
  constructor(private t: Tutorial) {}
  tick() {
    const t = this.t;
    this.waiting++;
    if (!t.isSurvival()) { t.setStep('none'); return; }
    if (this.waiting === 1 && (t.inInventory((id) => t.itemTag(id, 'planks')) || t.craftedAny('planks'))) { t.setStep('none'); return; }
    if (this.waiting >= 1200 && !this.toast) this.toast = t.toast('wooden_planks', t.tr('tutorial.craft_planks.title'), t.tr('tutorial.craft_planks.description'), false);
  }
  clear() { this.toast?.hide(); this.toast = null; }
  onGetItem(st: ItemStack) { if (this.t.itemTag(st.id, 'planks')) this.t.setStep('none'); }
}
