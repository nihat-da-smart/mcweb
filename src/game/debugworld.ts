// DebugLevelSource.spawnOriginalMobs (26.4): a Debug Mode world shows every kind of entity too, on a grid of its own to the
// west and north of the blocks. One kind stands on every eighth block (both coordinates negative), in the order of the
// game's registry, at height 70; the young of those that can be young stand six blocks over them. Each faces south, has its
// kind for a name, cannot be hurt, and a mob has no mind (the world starts frozen besides).
import type { Game } from '../engine/game';
import { createEntity } from './cmd/commands/world';
import { registryIds } from './cmd/engine';
import { readCompound, plain } from './cmd/tag';

/** DebugLevelSource: ENTITY_SPACING, MOB_HEIGHT and MOB_BABY_HEIGHT */
const SPACING = 8, HEIGHT = 70, BABY_HEIGHT = 76;
/**
 * the kinds EntityType.create makes nothing of here: the player (createNothing) and the bobber (no player of its own); a bolt
 * is left out as well, as the port's strikes at once where the game's waits for a tick that a frozen world never gives
 */
const NOT_MADE = new Set(['player', 'fishing_bobber', 'lightning_bolt']);
/**
 * AgeableMob.canBeABaby: the animals, the villagers, the cubes that can be young, and the squids and dolphins (not the frog,
 * the camel husk, the zombie nautilus or the slime)
 */
const YOUNG = new Set(['pig', 'cow', 'sheep', 'chicken', 'wolf', 'cat', 'ocelot', 'horse', 'donkey', 'mule', 'llama', 'trader_llama', 'rabbit', 'fox', 'panda', 'polar_bear', 'turtle', 'bee', 'goat', 'axolotl', 'camel', 'sniffer', 'armadillo', 'mooshroom', 'hoglin', 'strider', 'villager', 'wandering_trader', 'dolphin', 'squid', 'glow_squid', 'parrot', 'skeleton_horse', 'zombie_horse', 'happy_ghast', 'nautilus', 'magma_cube', 'sulfur_cube']);

/** the entities of a new chunk of a debug world (once, as the chunk is made) */
export function debugWorldEntities(g: Game, cx: number, cz: number) {
  const types = registryIds('minecraft:entity_type').map((id) => id.replace(/^minecraft:/, ''));
  const n = types.length; if (!n) return;
  // (the grid's width and height with the game's float square root and division)
  const w = Math.ceil(Math.fround(Math.sqrt(n))), h = Math.ceil(Math.fround(n / w));
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
    const wx = (cx << 4) + x, wz = (cz << 4) + z;
    // DebugLevelSource.getEntityTypeFor
    let gx = -wx, gz = -wz;
    if (!(gx > 0 && gz > 0 && gx % SPACING === 0 && gz % SPACING === 0)) continue;
    gx = Math.trunc((gx - 1) / SPACING); gz = Math.trunc((gz - 1) / SPACING);
    if (gx >= w || gz >= h) continue;
    const i = Math.abs(gx * w + gz); if (i >= n) continue;
    const type = types[i]; if (NOT_MADE.has(type)) continue;
    make(g, type, wx, HEIGHT, wz, false);
    if (YOUNG.has(type)) make(g, type, wx, BABY_HEIGHT, wz, true);
  }
}
/** DebugLevelSource.spawnEntity and addEntity: no rotation, unhurtable, named for its kind, no mind; a young one kept young */
function make(g: Game, type: string, x: number, y: number, z: number, young: boolean) {
  const text = `{Rotation:[0f,0f],Invulnerable:1b,CustomName:{translate:"entity.minecraft.${type}"},NoAI:1b${young ? ',Age:-24000,AgeLocked:1b' : ''}}`;
  try {
    const tag = readCompound(text, 0).tag;
    createEntity(g, type, x, y, z, plain(tag) as Record<string, unknown>, tag, 'command', (k, ...a) => g.uiAssets.tr(k, ...a));
  } catch (e) { console.warn('debug world: no ' + type, e); }
}
