// The composter (ComposterBlock): compostable items add a layer by the chance their compostable component gives (the
// first layer always takes), the seventh layer ripens into bone meal a second later, and a full composter gives it out.
import type { Game } from '../engine/game';
import type { GSource } from './vibrations';

const short = (s: string) => String(s).replace(/^minecraft:/, '');

export class Composter {
  constructor(private g: Game) {}
  /** the layers an item adds to a composter in this state (Compostable.layers), -1 when it cannot be composted */
  layers(id: string, state: number): number {
    const c = this.g.itemData.get(id, 'compostable'); if (!c) return -1;
    return this.number(c.layers, state);
  }
  /** the number providers composting uses: a dispatch on the composter's state, a weighted list, a constant */
  private number(p: any, state: number): number {
    const g = this.g, b = g.blocks;
    if (typeof p === 'number') return p;
    if (typeof p === 'string') return this.number(g.survival.gameData.numbers?.[short(p)] ?? 0, state);
    if (!p) return 0;
    switch (short(p.type ?? 'constant')) {
      case 'constant': return p.value ?? 0;
      case 'number_dispatcher': {
        for (const c of p.cases ?? []) {
          const cond = c.condition ?? {}, blocks: string[] = Array.isArray(cond.blocks) ? cond.blocks : cond.blocks ? [cond.blocks] : [];
          const okBlock = !blocks.length || blocks.some((n) => short(n) === b.name(state));
          const okState = Object.entries(cond.state ?? {}).every(([k, v]) => b.get(state, k) === String(v));
          if (okBlock && okState) return this.number(c.value, state);
        }
        return this.number(p.default, state);
      }
      case 'weighted_list': {
        const list = (p.distribution ?? []) as { data: any; weight: number }[]; let total = 0;
        for (const e of list) total += e.weight;
        let pick = Math.floor(Math.random() * total);
        for (const e of list) { pick -= e.weight; if (pick < 0) return this.number(e.data, state); }
        return 0;
      }
    }
    return 0;
  }
  private level(state: number): number { return +(this.g.blocks.get(state, 'level') ?? 0); }
  /** ComposterBlock.addLayer: the new state (unchanged when the chance did not take) */
  private addLayer(x: number, y: number, z: number, state: number, id: string, src: GSource | null): number {
    const add = this.layers(id, state); if (add <= 0) return state;
    const lv = Math.min(Math.max(this.level(state) + add, 0), 7), ns = this.g.blocks.with(state, 'level', String(lv));
    this.g.sim.setBlock(x, y, z, ns, 3);
    this.g.vibes.atBlock('block_change', x, y, z, src, ns);
    if (lv === 7) this.g.sim.blockTick(x, y, z, 20);
    return ns;
  }
  /** ComposterBlock.handleFill (level event 1500): the sound and the green specks over the compost */
  fillEffects(x: number, y: number, z: number, success: boolean) {
    const g = this.g, st = g.world.getState(x, y, z), lv = this.level(st);
    g.sounds.play(success ? 'block.composter.fill_success' : 'block.composter.fill', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
    // the top of the compost: the shape's floor rises two pixels a layer
    const top = Math.max(2, 1 + Math.min(lv, 7) * 2) / 16 + 0.03125;
    for (let i = 0; i < 10; i++) {
      const gs = () => { let u = 0, v = 0; while (u === 0) u = Math.random(); while (v === 0) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
      g.effects.spawn('composter', x + 0.1875 + 0.625 * Math.random(), y + top + Math.random() * (1 - top), z + 0.1875 + 0.625 * Math.random(), gs() * 0.02, gs() * 0.02, gs() * 0.02);
    }
  }
  /** ComposterBlock.extractProduce: the bone meal pops out on top and the composter is empty again */
  extract(x: number, y: number, z: number, state: number, src: GSource | null = null): number {
    const g = this.g;
    g.survival.entities.spawn(x + 0.5 + (Math.random() - 0.5) * 0.7, y + 1.01, z + 0.5 + (Math.random() - 0.5) * 0.7, { id: 'bone_meal', count: 1 });
    const ns = g.blocks.with(state, 'level', '0');
    g.sim.setBlock(x, y, z, ns, 3);
    g.vibes.atBlock('block_change', x, y, z, src, ns);
    g.sounds.play('block.composter.empty', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
    return ns;
  }
  /** ComposterBlock.empty (a hopper took the bone meal): back to nothing, without a sound */
  empty(x: number, y: number, z: number, state: number, src: GSource | null): number {
    const ns = this.g.blocks.with(state, 'level', '0');
    this.g.sim.setBlock(x, y, z, ns, 3);
    this.g.vibes.atBlock('block_change', x, y, z, src, ns);
    return ns;
  }
  /** ComposterBlock.useItemOn and useWithoutItem for the player: 1 when it did something */
  use(x: number, y: number, z: number, state: number, hand: number): number {
    const g = this.g, sv = g.survival, held = sv.inv.held, lv = this.level(state);
    if (held && lv < 8 && this.layers(held.id, state) >= 0) {
      if (lv < 7) {
        const ns = this.addLayer(x, y, z, state, held.id, g.mobs.player);
        this.fillEffects(x, y, z, ns !== state);
        sv.stats.award('used', held.id);
        if (!sv.creative) sv.consumeHeld(1);
      }
      return 1;
    }
    // useWithoutItem: only the main hand's turn
    if (lv === 8 && hand === 0) { this.extract(x, y, z, state, g.mobs.player); return 1; }
    return 0;
  }
  /** ComposterBlock.insertItem (a villager at work): one item in, the new state */
  insert(x: number, y: number, z: number, state: number, id: string, src: GSource | null = null): number {
    if (this.level(state) >= 7 || this.layers(id, state) < 0) return state;
    return this.addLayer(x, y, z, state, id, src);
  }
}
