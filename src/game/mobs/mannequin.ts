// Mannequin: a figure with a player's body (Avatar) that stands where it is put, wears and holds what it is given, and is
// drawn in the skin of its profile (by default the first of the default skins). It does nothing on its own; it falls, is
// pushed and can be hurt and killed like any living thing, unless it is immovable, which keeps it fixed in the air. Its pose
// (standing, crouching, swimming, gliding or sleeping), the layers of its skin that show and the hand it favours come from
// its data, and a label ("NPC" unless given another or hidden) shows under its name.
import { Mob, type MobDef } from './entity';
import { toJson, fromJson, type Tag } from '../cmd/tag';

/** PlayerModelPart by its mask bit (Avatar.DATA_PLAYER_MODE_CUSTOMISATION) */
export const MODEL_PARTS = ['cape', 'jacket', 'left_sleeve', 'right_sleeve', 'left_pants_leg', 'right_pants_leg', 'hat'];
export const ALL_PARTS = (1 << MODEL_PARTS.length) - 1;
/** Mannequin.VALID_POSES */
export const MANNEQUIN_POSES = ['standing', 'crouching', 'swimming', 'fall_flying', 'sleeping'];

export class Mannequin extends Mob {
  // (what it is kept in its data, so that it is saved with it: the tags as the game types them)
  /** the profile as the data gave it (ResolvableProfile: a name, or a compound), {} for none */
  get profile(): Tag { return (fromJson(this.data.profile) as Tag | null) ?? { t: 'compound', v: new Map() }; }
  set profile(t: Tag) { this.data.profile = toJson(t); }
  /** which layers of the skin show (a bit per PlayerModelPart) */
  get parts(): number { return typeof this.data.parts === 'number' ? this.data.parts : ALL_PARTS; }
  set parts(v: number) { if (v === ALL_PARTS) delete this.data.parts; else this.data.parts = v; }
  /** the hand it favours is the left */
  get leftMain(): boolean { return !!this.data.leftMain; }
  set leftMain(v: boolean) { if (v) this.data.leftMain = true; else delete this.data.leftMain; }
  get poseName(): string { return typeof this.data.mpose === 'string' ? this.data.mpose : 'standing'; }
  set poseName(v: string) { if (v === 'standing') delete this.data.mpose; else this.data.mpose = v; }
  /** fixed where it is */
  get immovable(): boolean { return !!this.data.immovable; }
  set immovable(v: boolean) { if (v) this.data.immovable = true; else delete this.data.immovable; }
  /** the label under its name: null when hidden, undefined for the default one ("NPC") */
  get description(): Tag | null | undefined { return this.data.hideDescription ? null : this.data.description === undefined ? undefined : (fromJson(this.data.description) as Tag | null) ?? undefined; }
  set description(t: Tag | null | undefined) { delete this.data.hideDescription; delete this.data.description; if (t === null) this.data.hideDescription = true; else if (t) this.data.description = toJson(t); }
  /** the label as it shows (resolved when it was loaded) */
  get descriptionText(): string | undefined { return typeof this.data.descriptionText === 'string' ? this.data.descriptionText : undefined; }
  set descriptionText(v: string | undefined) { if (v === undefined) delete this.data.descriptionText; else this.data.descriptionText = v; }
  // Avatar.POSES: crouching is lower, swimming and gliding are low and the eyes come down with them
  get height(): number { return (this.poseName === 'crouching' ? 1.5 : this.poseName === 'swimming' || this.poseName === 'fall_flying' ? 0.6 : this.poseName === 'sleeping' ? 0.2 : this.def.height) * this.scale; }
  get width(): number { return (this.poseName === 'sleeping' ? 0.2 : this.def.width) * this.scale; }
  get eyeHeight(): number { return (this.poseName === 'crouching' ? 1.27 : this.poseName === 'swimming' || this.poseName === 'fall_flying' ? 0.4 : this.poseName === 'sleeping' ? 0.2 : this.def.eye) * this.scale; }
  /** the skin it is drawn in (PlayerSkinPatch's texture, else DefaultPlayerSkin for its profile) and whether its arms are thin */
  skin(): [string, boolean] {
    const p = this.profile, c = p.t === 'compound' ? p : null, tex = c?.v.get('texture'), model = c?.v.get('model');
    if (tex?.t === 'string') { const path = tex.v.replace(/^minecraft:/, '').replace(/^entity\//, ''); return [path, model?.t === 'string' ? model.v === 'slim' : path.includes('slim/')]; }
    return ['player/slim/alex', model?.t === 'string' ? model.v === 'slim' : true];
  }
  /** Mannequin.isImmobile and isEffectiveAi: an immovable one neither moves nor falls */
  protected travel() { if (!this.immovable) super.travel(); }
  pushable(): boolean { return !this.immovable; }
  protected serverAiStep() {}
  protected checkDespawn(): boolean { return false; }
  protected playAmbientSound() {}
  /** LivingEntity.tickHeadTurn without walking about: the body faces the way it was turned */
  protected tickBodyControl() { this.yBodyRot = this.yRot; this.yHeadRot = this.yRot; }
}

export function mannequin(): MobDef {
  return {
    type: 'mannequin', speedApart: true, width: 0.6, height: 1.8, eye: 1.62, babyWidth: 0.6, babyHeight: 1.8, babyEye: 1.62, maxHealth: 20, speed: 0.1, stepHeight: 0.6,
    // (MISC: no spawn cap; not an AgeableMob; the hand items and armour show as on a player)
    shadow: 0.5, category: 'misc', food: '', fixedAge: true, ageable: false, humanoid: true,
    create: (w, d) => new Mannequin(w, d),
    sounds: { hurt: 'entity.generic.hurt', death: 'entity.generic.death' },
    goals: () => {},
  };
}
