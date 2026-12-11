// Turtle eggs underfoot (TurtleEggBlock.stepOn, fallOn and destroyEgg): anything alive but a turtle or a bat may crack
// one, a walker one time in a hundred each tick it stands there, a faller one time in three; a mob only where mobs may
// change the world. A player who sneaks steps carefully.
import type { Game } from '../engine/game';
import type { Mob } from './mobs/entity';

export class TurtleEggs {
  constructor(private game: Game) {}
  /** TurtleEggBlock.destroyEgg */
  tread(x: number, y: number, z: number, who: 'player' | Mob, chance: number) {
    const g = this.game, s = g.world.getState(x, y, z);
    if (g.blocks.name(s) !== 'turtle_egg') return;
    if (who !== 'player' && (who.def.type === 'turtle' || who.def.type === 'bat' || !g.rules.mobGriefing)) return;
    if (g.sim.random.nextIntB(chance) !== 0) return;
    this.decrease(x, y, z, s);
  }
  /** TurtleEggBlock.decreaseEggs: one egg fewer, the last one breaks the block (also when a player breaks it) */
  decrease(x: number, y: number, z: number, s: number) {
    const g = this.game, b = g.blocks, n = +(b.get(s, 'eggs') ?? 1);
    g.sounds.play('entity.turtle.egg_break', 0.7, 0.9 + g.sim.random.nextFloat() * 0.2, [x + 0.5, y + 0.5, z + 0.5]);
    if (n <= 1) g.sim.destroyBlock(x, y, z, false);
    else { g.sim.setBlock(x, y, z, b.with(s, 'eggs', String(n - 1)), 2); g.vibes.atBlock('block_destroy', x, y, z, null, s); g.sim.event(2001, x, y, z, s); }
  }
}
