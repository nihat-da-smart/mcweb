// java.util.HashSet with the exact bucket layout of java.util.HashMap (resizing, bin treeification, tree node relinking),
// because several world generation features iterate over hash sets of block positions and the order decides what they place.
interface N { key: number; hash: number; next: N | null; tree: boolean; prev: N | null; parent: N | null; left: N | null; right: N | null; red: boolean; }
const TREEIFY = 8, UNTREEIFY = 6, MIN_TREEIFY_CAPACITY = 64;

function rotateLeft(root: N, p: N | null): N {
  let r: N | null, pp: N | null, rl: N | null;
  if (p !== null && (r = p.right) !== null) {
    if ((rl = p.right = r.left) !== null) rl.parent = p;
    if ((pp = r.parent = p.parent) === null) (root = r).red = false;
    else if (pp.left === p) pp.left = r;
    else pp.right = r;
    r.left = p; p.parent = r;
  }
  return root;
}
function rotateRight(root: N, p: N | null): N {
  let l: N | null, pp: N | null, lr: N | null;
  if (p !== null && (l = p.left) !== null) {
    if ((lr = p.left = l.right) !== null) lr.parent = p;
    if ((pp = l.parent = p.parent) === null) (root = l).red = false;
    else if (pp.right === p) pp.right = l;
    else pp.left = l;
    l.right = p; p.parent = l;
  }
  return root;
}
function balanceInsertion(root: N, x: N): N {
  x.red = true;
  for (;;) {
    let xp: N | null = x.parent, xpp: N | null;
    if (xp === null) { x.red = false; return x; }
    if (!xp.red || (xpp = xp.parent) === null) return root;
    const xppl = xpp.left, xppr = xpp.right;
    if (xp === xppl) {
      if (xppr !== null && xppr.red) { xppr.red = false; xp.red = false; xpp.red = true; x = xpp; }
      else {
        if (x === xp.right) { root = rotateLeft(root, (x = xp)); xp = x.parent; xpp = xp === null ? null : xp.parent; }
        if (xp !== null) { xp.red = false; if (xpp !== null) { xpp.red = true; root = rotateRight(root, xpp); } }
      }
    } else {
      if (xppl !== null && xppl.red) { xppl.red = false; xp.red = false; xpp.red = true; x = xpp; }
      else {
        if (x === xp.left) { root = rotateRight(root, (x = xp)); xp = x.parent; xpp = xp === null ? null : xp.parent; }
        if (xp !== null) { xp.red = false; if (xpp !== null) { xpp.red = true; root = rotateLeft(root, xpp); } }
      }
    }
  }
}
function balanceDeletion(root: N, x: N | null): N {
  for (;;) {
    let xp: N | null, xpl: N | null, xpr: N | null;
    if (x === null || x === root) return root;
    if ((xp = x.parent) === null) { x.red = false; return x; }
    if (x.red) { x.red = false; return root; }
    if ((xpl = xp.left) === x) {
      if ((xpr = xp.right) !== null && xpr.red) { xpr.red = false; xp.red = true; root = rotateLeft(root, xp); xp = x.parent; xpr = xp === null ? null : xp.right; }
      if (xpr === null) x = xp;
      else {
        const sl: N | null = xpr.left; let sr: N | null = xpr.right;
        if ((sr === null || !sr.red) && (sl === null || !sl.red)) { xpr.red = true; x = xp; }
        else {
          if (sr === null || !sr.red) { if (sl !== null) sl.red = false; xpr.red = true; root = rotateRight(root, xpr); xp = x.parent; xpr = xp === null ? null : xp.right; }
          if (xpr !== null) { xpr.red = xp === null ? false : xp.red; if ((sr = xpr.right) !== null) sr.red = false; }
          if (xp !== null) { xp.red = false; root = rotateLeft(root, xp); }
          x = root;
        }
      }
    } else {
      if (xpl !== null && xpl.red) { xpl.red = false; xp.red = true; root = rotateRight(root, xp); xp = x.parent; xpl = xp === null ? null : xp.left; }
      if (xpl === null) x = xp;
      else {
        let sl: N | null = xpl.left; const sr: N | null = xpl.right;
        if ((sl === null || !sl.red) && (sr === null || !sr.red)) { xpl.red = true; x = xp; }
        else {
          if (sl === null || !sl.red) { if (sr !== null) sr.red = false; xpl.red = true; root = rotateLeft(root, xpl); xp = x.parent; xpl = xp === null ? null : xp.left; }
          if (xpl !== null) { xpl.red = xp === null ? false : xp.red; if ((sl = xpl.left) !== null) sl.red = false; }
          if (xp !== null) { xp.red = false; root = rotateRight(root, xp); }
          x = root;
        }
      }
    }
  }
}
const rootOf = (n: N): N => { for (let r = n; ; r = r.parent!) if (r.parent === null) return r; };
/** order of two keys whose hashes are equal (the game falls back to identity hashes there, which nothing can reproduce) */
const tieBreak = (a: number, b: number) => (a <= b ? -1 : 1);

export class JHashSet {
  private table: (N | null)[] = []; private cap = 0; private threshold = 0; private members = new Set<number>();
  constructor(private hashOf: (k: number) => number) {}
  get size() { return this.members.size; }
  has(k: number) { return this.members.has(k); }
  private moveRootToFront(root: N) {
    const index = (this.cap - 1) & root.hash, first = this.table[index];
    if (root === first) return;
    this.table[index] = root;
    const rp = root.prev, rn = root.next;
    if (rn !== null) rn.prev = rp;
    if (rp !== null) rp.next = rn;
    if (first !== null) first.prev = root;
    root.next = first; root.prev = null;
  }
  private treeify(head: N) {
    let root: N | null = null;
    for (let x: N | null = head, next: N | null; x !== null; x = next) {
      next = x.next; x.left = x.right = null;
      if (root === null) { x.parent = null; x.red = false; root = x; continue; }
      const h = x.hash;
      for (let p: N = root; ;) {
        const ph = p.hash, dir = ph > h ? -1 : ph < h ? 1 : tieBreak(x.key, p.key), xp: N = p, nx: N | null = dir <= 0 ? p.left : p.right;
        if (nx === null) { x.parent = xp; if (dir <= 0) xp.left = x; else xp.right = x; root = balanceInsertion(root, x); break; }
        p = nx;
      }
    }
    this.moveRootToFront(root!);
  }
  private untreeify(head: N | null): N | null { for (let q = head; q !== null; q = q.next) { q.tree = false; q.prev = q.parent = q.left = q.right = null; q.red = false; } return head; }
  private treeifyBin(hash: number) {
    if (this.cap < MIN_TREEIFY_CAPACITY) { this.resize(); return; }
    const index = (this.cap - 1) & hash, head = this.table[index];
    if (head === null) return;
    let tl: N | null = null;
    for (let e: N | null = head; e !== null; e = e.next) { e.tree = true; e.prev = tl; e.parent = e.left = e.right = null; e.red = false; tl = e; }
    this.treeify(head);
  }
  private split(b: N, tab: (N | null)[], index: number, bit: number) {
    let loHead: N | null = null, loTail: N | null = null, hiHead: N | null = null, hiTail: N | null = null, lc = 0, hc = 0;
    for (let e: N | null = b, next: N | null; e !== null; e = next) {
      next = e.next; e.next = null;
      if ((e.hash & bit) === 0) { if ((e.prev = loTail) === null) loHead = e; else loTail!.next = e; loTail = e; lc++; }
      else { if ((e.prev = hiTail) === null) hiHead = e; else hiTail!.next = e; hiTail = e; hc++; }
    }
    if (loHead !== null) {
      if (lc <= UNTREEIFY) tab[index] = this.untreeify(loHead);
      else { tab[index] = loHead; if (hiHead !== null) this.treeify(loHead); }
    }
    if (hiHead !== null) {
      if (hc <= UNTREEIFY) tab[index + bit] = this.untreeify(hiHead);
      else { tab[index + bit] = hiHead; if (loHead !== null) this.treeify(hiHead); }
    }
  }
  private resize() {
    const oldTab = this.table, oldCap = this.cap;
    const newCap = oldCap === 0 ? 16 : oldCap * 2;
    this.threshold = newCap * 0.75; this.cap = newCap;
    const newTab: (N | null)[] = new Array(newCap).fill(null);
    this.table = newTab;
    for (let j = 0; j < oldCap; j++) {
      let e = oldTab[j];
      if (e === null) continue;
      if (e.next === null) { newTab[e.hash & (newCap - 1)] = e; continue; }
      if (e.tree) { this.split(e, newTab, j, oldCap); continue; }
      let loHead: N | null = null, loTail: N | null = null, hiHead: N | null = null, hiTail: N | null = null, next: N | null;
      do {
        next = e!.next;
        if ((e!.hash & oldCap) === 0) { if (loTail === null) loHead = e; else loTail.next = e; loTail = e; }
        else { if (hiTail === null) hiHead = e; else hiTail.next = e; hiTail = e; }
      } while ((e = next) !== null);
      if (loTail !== null) { loTail.next = null; newTab[j] = loHead; }
      if (hiTail !== null) { hiTail.next = null; newTab[j + oldCap] = hiHead; }
    }
  }
  add(k: number): boolean {
    if (this.members.has(k)) return false;
    if (this.cap === 0) this.resize();
    const hash = this.hashOf(k) | 0, i = (this.cap - 1) & hash, node: N = { key: k, hash, next: null, tree: false, prev: null, parent: null, left: null, right: null, red: false };
    let p = this.table[i];
    if (p === null) this.table[i] = node;
    else if (p.tree) {
      // TreeNode.putTreeVal
      const root = p.parent !== null ? rootOf(p) : p;
      for (let q: N = root; ;) {
        const ph = q.hash, dir = ph > hash ? -1 : ph < hash ? 1 : tieBreak(k, q.key), xp: N = q, nx: N | null = dir <= 0 ? q.left : q.right;
        if (nx === null) {
          const xpn = xp.next;
          node.tree = true; node.next = xpn;
          if (dir <= 0) xp.left = node; else xp.right = node;
          xp.next = node; node.parent = node.prev = xp;
          if (xpn !== null) xpn.prev = node;
          this.moveRootToFront(balanceInsertion(root, node));
          break;
        }
        q = nx;
      }
    } else {
      for (let binCount = 0; ; binCount++) {
        const e: N | null = p!.next;
        if (e === null) { p!.next = node; if (binCount >= TREEIFY - 1) this.treeifyBin(hash); break; }
        p = e;
      }
    }
    this.members.add(k);
    if (this.members.size > this.threshold) this.resize();
    return true;
  }
  private removeTreeNode(node: N, index: number) {
    const tab = this.table;
    let first = tab[index]!, root = first;
    const succ = node.next, pred = node.prev;
    if (pred === null) tab[index] = succ; else pred.next = succ;
    if (succ !== null) succ.prev = pred;
    if (pred === null) { if (succ === null) return; first = succ; }
    if (root.parent !== null) root = rootOf(root);
    const p = node, pl = p.left, pr = p.right; let replacement: N;
    if (pl !== null && pr !== null) {
      let s = pr, sl: N | null;
      while ((sl = s.left) !== null) s = sl;
      const c = s.red; s.red = p.red; p.red = c;
      const sr = s.right, pp = p.parent;
      if (s === pr) { p.parent = s; s.right = p; }
      else {
        const sp = s.parent;
        p.parent = sp;
        if (sp !== null) { if (s === sp.left) sp.left = p; else sp.right = p; }
        s.right = pr; pr.parent = s;
      }
      p.left = null;
      p.right = sr;
      if (sr !== null) sr.parent = p;
      s.left = pl; pl.parent = s;
      s.parent = pp;
      if (pp === null) root = s;
      else if (p === pp.left) pp.left = s;
      else pp.right = s;
      replacement = sr !== null ? sr : p;
    } else if (pl !== null) replacement = pl;
    else if (pr !== null) replacement = pr;
    else replacement = p;
    if (replacement !== p) {
      const pp = (replacement.parent = p.parent);
      if (pp === null) (root = replacement).red = false;
      else if (p === pp.left) pp.left = replacement;
      else pp.right = replacement;
      p.left = p.right = p.parent = null;
    }
    if (!p.red) balanceDeletion(root, replacement);
    if (replacement === p) {
      const pp = p.parent; p.parent = null;
      if (pp !== null) { if (p === pp.left) pp.left = null; else if (p === pp.right) pp.right = null; }
    }
  }
  /** removes and returns the first element in iteration order (iterator().next() followed by remove()) */
  pop(): number {
    const tab = this.table;
    for (let i = 0; i < this.cap; i++) {
      const node = tab[i];
      if (node === null) continue;
      if (node.tree) this.removeTreeNode(node, i); else tab[i] = node.next;
      this.members.delete(node.key);
      return node.key;
    }
    return -1;
  }
  toArray(): number[] { const out: number[] = []; for (let i = 0; i < this.cap; i++) for (let e = this.table[i]; e !== null; e = e.next) out.push(e.key); return out; }
  debug(): string { let mx = 0, trees = 0; for (let i = 0; i < this.cap; i++) { let n = 0; for (let e = this.table[i]; e !== null; e = e.next) n++; mx = Math.max(mx, n); if (this.table[i]?.tree) trees++; } return `table ${this.cap} maxBucket ${mx} treeBins ${trees}`; }
}
