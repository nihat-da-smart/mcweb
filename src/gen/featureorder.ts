// FeatureSorter.buildFeaturesPerStep: the order every placed feature of a dimension's biomes is placed in, step by step, as
// one order that agrees with each biome's own lists (a depth first search over the features in the order they first
// appear, each kept apart per step). The game works it out from the biome source's biomes when a dimension's generator is
// made; the setup wrote the game's own, and a data pack's biomes need it worked out again.

/** each step's placed features in the order they are placed; `features(biome)` gives a biome's lists of placed feature ids, step by step */
export function featureOrder(biomes: string[], features: (biome: string) => string[][]): string[][] {
  interface Node { index: number; step: number; id: string }
  const index = new Map<string, number>(); let next = 0, maxStep = 0;
  // (FeatureData compared by step, then by the feature's index: the same feature in another step is another node)
  const key = (n: Node) => n.step * 1048576 + n.index;
  const edges = new Map<number, { node: Node; next: Map<number, Node> }>();
  for (const b of biomes) {
    const steps = features(b); maxStep = Math.max(maxStep, steps.length);
    const list: Node[] = [];
    steps.forEach((ids, step) => { for (const id of ids) { let i = index.get(id); if (i === undefined) { i = next++; index.set(id, i); } list.push({ index: i, step, id }); } });
    for (let i = 0; i < list.length; i++) {
      const k = key(list[i]); let e = edges.get(k); if (!e) edges.set(k, (e = { node: list[i], next: new Map() }));
      if (i < list.length - 1) e.next.set(key(list[i + 1]), list[i + 1]);
    }
  }
  const discovered = new Set<number>(), visiting = new Set<number>(), sorted: Node[] = [];
  // Graph.depthFirstSearch: true when it comes round to a node it is still in (a cycle)
  const dfs = (k: number, n: Node): boolean => {
    if (discovered.has(k)) return false;
    if (visiting.has(k)) return true;
    visiting.add(k);
    const e = edges.get(k);
    if (e) for (const nk of [...e.next.keys()].sort((a, b) => a - b)) if (dfs(nk, e.next.get(nk)!)) return true;
    visiting.delete(k); discovered.add(k); sorted.push(n);
    return false;
  };
  for (const k of [...edges.keys()].sort((a, b) => a - b)) if (!discovered.has(k) && dfs(k, edges.get(k)!.node)) throw new Error('Feature order cycle found');
  sorted.reverse();
  return Array.from({ length: maxStep }, (_, s) => sorted.filter((n) => n.step === s).map((n) => n.id));
}
/** a biome's placed features step by step (a step is a list of ids, one id, or a #tag of placed features) */
export function biomeFeatures(biome: any, tags: Record<string, string[]> = {}): string[][] {
  const full = (id: string) => (id.includes(':') ? id : 'minecraft:' + id);
  return ((biome?.features ?? []) as unknown[]).map((step) => {
    const list = typeof step === 'string' ? [step] : Array.isArray(step) ? step : [];
    return list.flatMap((id) => (typeof id !== 'string' ? [] : id.startsWith('#') ? (tags[full(id.slice(1))] ?? []).map(full) : [full(id)]));
  });
}
