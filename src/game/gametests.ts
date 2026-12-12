// The GameTest framework (net.minecraft.gametest.framework) as the game has it: test instances and test environments
// (registries a data pack can add to), the test instance block (TestInstanceBlockEntity) that places a test's structure
// and runs it, the test block (TestBlock) that starts, logs, fails or accepts a block based test, the runner that runs
// tests in batches with their environment (GameTestRunner, GameTestTicker, StructureGridSpawner), what it reports in the
// chat (ReportGameListener, MultipleTestTracker) and how /test finds tests (TestFinder, StructureUtils).
import type { Game } from '../engine/game';
import type { BlockEntity } from './blockentity';
import type { Poi } from './poi';
import { type Compound, type Tag, compound, put, str, byte, intArray, list, getString, getBool, getCompound, getList, isNumeric, intValue, plain, fromPlain } from './cmd/tag';
import { renderText } from './cmd/text';
import { Source, inStyle, type Output } from './cmd/source';
import type { Ent } from './cmd/ents';
import { parseId, fillFromWorld } from './templates';
import { placeTemplateLive } from './cmd/commands/place';
import { transformPos } from '../gen/struct/tplace';
import { RULE_BY_ID, getRule, setRule, type RuleValue } from './gamerules';
import { runAsServer, serverSource } from './cmd/functions';
import { blockEntityId } from './cmd/bedata';

export type P3 = [number, number, number];
/** a text component as the game keeps it: a string (literal text), or an object (text or translate with its arguments, a colour) */
export type Comp = unknown;
/** Component.translatable */
export const trc = (key: string, ...w: unknown[]): Comp => (w.length ? { translate: key, with: w } : { translate: key });
/** MutableComponent.withStyle(colour) */
const styled = (c: Comp, color: string): Comp => (c !== null && typeof c === 'object' && !Array.isArray(c) ? { ...(c as object), color } : { text: String(c ?? ''), color });
const full = (id: string) => (id.includes(':') ? id : 'minecraft:' + id);

// ---------------- the blocks' data
export type TestMode = 'start' | 'log' | 'fail' | 'accept';
/** TestBlockMode in the order of its ids */
export const TEST_MODES: TestMode[] = ['start', 'log', 'fail', 'accept'];
/** TestBlockEntity's fields (triggered is not kept: TestBlockEntity.hasTriggered) */
export interface TestBlockData { mode: TestMode; message: string; powered: boolean }
/** Rotation.getSerializedName by index */
export const ROTATION_NAMES = ['none', 'clockwise_90', '180', 'counterclockwise_90'];
export type TestStatus = 'cleared' | 'running' | 'finished';
const STATUSES: TestStatus[] = ['cleared', 'running', 'finished'];
/** TestInstanceBlockEntity.Data and its error markers */
export interface TestInstanceData { test: string | null; size: P3; rotation: number; ignoreEntities: boolean; status: TestStatus; error: Comp | null; errors: { pos: P3; text: Comp }[] }
export const freshTestInstance = (): TestInstanceData => ({ test: null, size: [0, 0, 0], rotation: 0, ignoreEntities: false, status: 'cleared', error: null, errors: [] });

/** TestBlockEntity.saveAdditional */
export function saveTestBlockData(d: TestBlockData, c: Compound) { put(c, 'mode', str(d.mode)); put(c, 'message', str(d.message)); put(c, 'powered', byte(d.powered)); }
/** TestBlockEntity.loadAdditional: a mode that does not read is fail */
export function loadTestBlockData(tag: Compound): TestBlockData {
  const m = getString(tag, 'mode');
  return { mode: TEST_MODES.includes(m as TestMode) ? (m as TestMode) : 'fail', message: getString(tag, 'message') ?? '', powered: getBool(tag, 'powered', false) };
}
/** TestInstanceBlockEntity.saveAdditional: its data, and the error markers when it has some */
export function saveTestInstanceData(d: TestInstanceData, c: Compound) {
  const data = compound();
  if (d.test) put(data, 'test', str(d.test));
  put(data, 'size', intArray(d.size)); put(data, 'rotation', str(ROTATION_NAMES[d.rotation] ?? 'none')); put(data, 'ignore_entities', byte(d.ignoreEntities)); put(data, 'status', str(d.status));
  if (d.error !== null) put(data, 'error_message', fromPlain(d.error));
  put(c, 'data', data);
  if (d.errors.length) put(c, 'errors', list(d.errors.map((e) => compound({ pos: intArray(e.pos), text: fromPlain(e.text) }))));
}
/** Vec3i.CODEC: three whole numbers */
function vec3(t: Tag | undefined): P3 | null {
  if (!t) return null;
  const v = t.t === 'int_array' ? t.v : t.t === 'list' && t.v.every(isNumeric) ? t.v.map((x) => intValue(x as never)) : null;
  return v && v.length === 3 ? [v[0], v[1], v[2]] : null;
}
/** TestInstanceBlockEntity.loadAdditional: data that does not read leaves the block's own; markers that do not all read are none */
export function loadTestInstanceData(tag: Compound, cur: TestInstanceData): TestInstanceData {
  const out: TestInstanceData = { ...cur, errors: [] }, data = getCompound(tag, 'data');
  if (data) {
    const test = getString(data, 'test'), size = vec3(data.v.get('size')), rot = ROTATION_NAMES.indexOf(getString(data, 'rotation') ?? ''), status = STATUSES.indexOf(getString(data, 'status') as TestStatus);
    const ie = data.v.get('ignore_entities'), testId = test !== undefined ? parseId(test) : null;
    if (size && rot >= 0 && status >= 0 && isNumeric(ie) && (test === undefined || testId)) {
      const em = data.v.get('error_message');
      Object.assign(out, { test: testId, size, rotation: rot, ignoreEntities: intValue(ie) !== 0, status: STATUSES[status], error: em ? plain(em) : null });
    }
  }
  const errs = getList(tag, 'errors') ?? [], read: { pos: P3; text: Comp }[] = [];
  for (const e of errs) { const pos = e.t === 'compound' ? vec3(e.v.get('pos')) : null, text = e.t === 'compound' ? e.v.get('text') : undefined; if (!pos || !text) { read.length = 0; break; } read.push({ pos, text: plain(text) }); }
  out.errors = read;
  return out;
}

// ---------------- the registries
/** a test's environment: a registered one (its id) or one written into the test (unregistered) */
export interface EnvRef { key: string; name: string; def: unknown }
/** GameTestInstance: block based or a built-in function, with its TestData */
export interface TestDef {
  id: string; kind: 'block_based' | 'function'; fn: string | null; env: EnvRef; dimension: string; structure: string; maxTicks: number; setupTicks: number;
  required: boolean; rotation: number; manualOnly: boolean; maxAttempts: number; requiredSuccesses: number; skyAccess: boolean; padding: number;
}
/** Identifier.compareTo: by path, then namespace */
const idOrder = (a: string, b: string) => { const [an, ap] = [a.slice(0, a.indexOf(':')), a.slice(a.indexOf(':') + 1)], [bn, bp] = [b.slice(0, b.indexOf(':')), b.slice(b.indexOf(':') + 1)]; return ap < bp ? -1 : ap > bp ? 1 : an < bn ? -1 : an > bn ? 1 : 0; };
const intOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null);
const boolOf = (v: unknown, d: boolean): boolean | null => (v === undefined ? d : typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : null);

// ---------------- what goes wrong in a test (GameTestException and the rest)
/**
 * a test's error: an assertion (GameTestAssertException, with a position: GameTestAssertPosException), running out of time
 * (GameTestTimeoutException), anything else (UnknownGameTestException), or too few successes of a flaky test
 * (ExhaustedAttemptsException, caused by the last error)
 */
export interface TestFailure { kind: 'assert' | 'pos' | 'timeout' | 'unknown' | 'exhausted'; msg: Comp; tick: number; abs?: P3; rel?: P3; cause?: TestFailure | null }
/** thrown by a test's helper: the error it fails with */
class Thrown { constructor(readonly f: TestFailure) {} }
const assertFail = (msg: Comp, tick: number): TestFailure => ({ kind: 'assert', msg, tick });
/** a timer of the run's wall time (Stopwatch) */
class Stopwatch { private start = 0; private spent = 0; running = false; begin() { this.running = true; this.start = performance.now(); } end() { if (this.running) { this.spent += performance.now() - this.start; this.running = false; } } get ms() { return Math.floor(this.spent + (this.running ? performance.now() - this.start : 0)); } }

/** RetryOptions: how many runs (less than one: no end), and whether a failure stops them */
export class RetryOptions {
  constructor(readonly tries: number, readonly haltOnFailure: boolean) {}
  static none() { return new RetryOptions(1, true); }
  unlimited() { return this.tries < 1; }
  hasTriesLeft(attempts: number, successes: number) { const failures = attempts !== successes, more = this.unlimited() || attempts < this.tries; return more && (!failures || !this.haltOnFailure); }
  hasRetries() { return this.tries !== 1; }
}
/** GameTestListener */
interface Listener { loaded?(i: TestInfo): void; passed?(i: TestInfo, r: Runner): void; failed?(i: TestInfo, r: Runner): void; rerun?(orig: TestInfo, copy: TestInfo, r: Runner): void }
/** GameTestBatchListener */
interface BatchListener { starting(b: Batch): void; finished(b: Batch): void }
interface Batch { index: number; infos: TestInfo[]; env: EnvRef; dimension: string }

/**
 * GameTestInfo: one run of a test. It counts ticks from below zero (the setup ticks and a delay) once its chunks are there,
 * starts the test at tick 0, runs what the test asked for at each tick, and fails it when it neither passes nor fails in
 * time. (Its structure is placed by the generator's workers: until that is done the test waits as for chunks to load.)
 */
export class TestInfo {
  testPos: P3 | null = null;
  readonly listeners: Listener[] = [];
  readonly timeoutTicks: number;
  /** runAtTickTimeMap: what runs at or after a tick */
  private runAt: { t: number; fn: () => void }[] = [];
  placedStructure = false; private chunksLoaded = false; tick = 0; started = false; done = false;
  private timer = new Stopwatch();
  error: TestFailure | null = null;
  private be: BlockEntity | null = null;
  constructor(readonly T: GameTests, readonly test: TestDef, readonly extraRotation: number, readonly retry: RetryOptions) { this.timeoutTicks = test.maxTicks; }
  get id() { return this.test.id; }
  startExecution(delay: number): this { this.tick = -(this.test.setupTicks + delay + 1); return this; }
  /** placeStructure: the structure once (a failure when there is none), the barriers round it, its ticks and block events gone */
  placeStructure() {
    if (this.placedStructure) return;
    const be = this.instance(), T = this.T;
    const after = () => {
      T.encase(be);
      const [lo, hi] = T.testBox(be); T.g.sim.clearBlockTicksIn(lo, hi); T.g.sim.clearBlockEventsIn(lo, hi);
      for (const l of [...this.listeners]) l.loaded?.(this);
    };
    if (!T.placeStructure(be, after)) { this.fail(trc('test.error.structure.failure', T.plainText(T.testName(be)))); after(); }
    this.placedStructure = true;
  }
  tickRun(runner: Runner) {
    if (this.done) return;
    if (!this.placedStructure) this.fail(trc('test.error.ticking_without_structure'));
    if (!this.be) this.fail(trc('test.error.missing_block_entity'));
    if (this.error) this.finish();
    else {
      if (!this.chunksLoaded && !this.T.loadedFor(this.be!)) return;
      this.chunksLoaded = true;
    }
    this.tickInternal();
    if (this.done) for (const l of [...this.listeners]) { if (this.error) l.failed?.(this, runner); else l.passed?.(this, runner); }
  }
  private tickInternal() {
    this.tick++;
    if (this.tick < 0) return;
    if (!this.started) this.startTest();
    // (what is due runs and goes; the order of those due at once is no order the game keeps)
    const due = this.runAt.filter((e) => e.t <= this.tick);
    if (due.length) this.runAt = this.runAt.filter((e) => e.t > this.tick);
    for (const e of due) { try { e.fn(); } catch (x) { this.fail(failureOf(x)); } }
    // (no test of the game's own has sequences: GameTestSequence)
    if (this.tick > this.timeoutTicks) this.fail({ kind: 'timeout', msg: trc('test.error.timeout.no_result', this.test.maxTicks), tick: this.tick });
  }
  private startTest() {
    if (this.started) return;
    this.started = true; this.timer.begin();
    this.T.setStatus(this.instance(), 'running');
    try { this.T.runInstance(this.test, new TestHelper(this)); } catch (x) { this.fail(failureOf(x)); }
  }
  runAtTick(t: number, fn: () => void) { this.runAt.push({ t, fn }); }
  /** getTestOrigin: the structure's start corner */
  origin(): P3 { return this.T.startCorner(this.be!); }
  /** getTestInstanceBlockEntity: the block entity at the test's position */
  instance(): BlockEntity {
    if (!this.be) {
      if (!this.testPos) throw new Error('This GameTestInfo has no position');
      const e = this.T.g.survival.blockEntities.get(...this.testPos);
      if (e?.type === 'test_instance_block') this.be = e;
      if (!this.be) throw new Error('Could not find a test instance block entity at the given coordinate ' + this.testPos.join(', '));
    }
    return this.be;
  }
  get succeeded() { return this.done && !this.error; }
  get failed() { return !!this.error; }
  get runTime() { return this.timer.ms; }
  private finish() { if (!this.done) { this.done = true; this.timer.end(); } }
  /** succeed: done, and what is in the structure (and a block round it) besides players is gone */
  succeed() {
    if (this.error) return;
    this.finish();
    const b = this.T.structureBounds(this.be!);
    this.T.discardIn([b[0] - 1, b[1] - 1, b[2] - 1, b[3] + 1, b[4] + 1, b[5] + 1]);
  }
  fail(f: TestFailure | Comp) { this.error = isFailure(f) ? f : assertFail(f, this.tick); }
  addListener(l: Listener) { this.listeners.push(l); }
  /** prepareTestStructure: a new test instance block of the test at its position, then its structure */
  prepareTestStructure(): TestInfo | null {
    const be = this.T.createTestInstanceBlock(this.testPos!, this.test, this.extraRotation);
    if (!be) return null;
    this.be = be; this.placeStructure();
    return this;
  }
  get required() { return this.test.required; }
  getRotation() { return (this.test.rotation + this.extraRotation) & 3; }
  get flaky() { return this.test.maxAttempts > 1; }
  copyReset(): TestInfo { const i = new TestInfo(this.T, this.test, this.extraRotation, this.retry); if (this.testPos) i.testPos = [...this.testPos]; return i; }
}
const isFailure = (v: unknown): v is TestFailure => !!v && typeof v === 'object' && typeof (v as TestFailure).kind === 'string' && 'tick' in (v as object);
/** what a test threw: its own error, or anything else (UnknownGameTestException) */
function failureOf(x: unknown): TestFailure { if (x instanceof Thrown) return x.f; return { kind: 'unknown', msg: x instanceof Error ? x.message : String(x), tick: 0 }; }

/** GameTestHelper: what a test does, in the positions of its structure */
export class TestHelper {
  constructor(readonly info: TestInfo) {}
  private get g() { return this.info.T.g; }
  /** absolutePos: turned with the test about its origin */
  absolutePos(rel: P3): P3 { const o = this.info.origin(); return transformPos(o[0] + rel[0], o[1] + rel[1], o[2] + rel[2], 0, this.info.getRotation(), o); }
  blockState(rel: P3): number { return this.g.world.getState(...this.absolutePos(rel)); }
  posError(rel: P3, msg: Comp): Thrown { return new Thrown({ kind: 'pos', msg, tick: this.info.tick, abs: this.absolutePos(rel), rel }); }
  /** getBlockEntity: the block's entity, which must be of the kind asked for */
  blockEntity(rel: P3, type: string): BlockEntity {
    const [x, y, z] = this.absolutePos(rel), g = this.g, e = g.survival.blockEntities.get(x, y, z) ?? (g.survival.blockEntities.kindOf(g.world.getState(x, y, z)) ? g.survival.blockEntities.ensure(x, y, z) : null);
    if (!e) throw this.posError(rel, trc('test.error.missing_block_entity'));
    if (e.type !== type) throw this.posError(rel, trc('test.error.wrong_block_entity', this.info.T.blockEntityName(e)));
    return e;
  }
  /** forEveryBlockInStructure: x first, then y, then z, over the structure as the test has it */
  forEveryBlock(fn: (rel: P3) => void) {
    const b = this.info.T.structureBounds(this.info.instance()), turned = (this.info.getRotation() & 1) === 1;
    const xs = turned ? b[5] - b[2] : b[3] - b[0], ys = b[4] - b[1], zs = turned ? b[3] - b[0] : b[5] - b[2];
    for (let z = 0; z < zs; z++) for (let y = 0; y < ys; y++) for (let x = 0; x < xs; x++) fn([x, y, z]);
  }
  /** onEachTick: from now until the time runs out */
  onEachTick(fn: () => void) { for (let i = this.info.tick; i < this.info.timeoutTicks; i++) this.info.runAtTick(i, fn); }
  succeed() { this.info.succeed(); }
  fail(msg: Comp): never { throw new Thrown(assertFail(msg, this.info.tick)); }
}

/** MultipleTestTracker: the tests of a run, and how many are done, passed or failed */
class Tracker {
  readonly tests: TestInfo[] = []; private listeners: Listener[] = [];
  constructor(tests: TestInfo[] = []) { this.tests.push(...tests); }
  add(t: TestInfo) { this.tests.push(t); for (const l of this.listeners) t.addListener(l); }
  addListener(l: Listener) { this.listeners.push(l); for (const t of this.tests) t.addListener(l); }
  failedRequired() { return this.tests.filter((t) => t.failed && t.required).length; }
  failedOptional() { return this.tests.filter((t) => t.failed && !t.required).length; }
  isDone() { return this.tests.filter((t) => t.done).length === this.tests.length; }
}

/** GameTestRunner.StructureSpawner: where a test without a position gets its structure */
interface Spawner { spawn(i: TestInfo): TestInfo | null; batchStart?(): void }
/** StructureSpawner.IN_PLACE: the test's own position */
const IN_PLACE: Spawner = { spawn: (i) => i.prepareTestStructure()?.startExecution(1) ?? null };
const NOT_SET: Spawner = { spawn: () => null };
/**
 * StructureGridSpawner: tests in rows from a corner, so many to a row, five blocks between them and six between the rows;
 * cleared and begun again with each batch when asked
 */
class GridSpawner implements Spawner {
  private next: P3; private rowBounds: number[]; private count = 0; private last: TestInfo[] = []; private first: P3;
  constructor(private T: GameTests, corner: P3, private perRow: number, private clearOnBatch: boolean) { this.first = corner; this.next = [...corner]; this.rowBounds = [...corner, ...corner]; }
  batchStart() {
    if (!this.clearOnBatch) return;
    for (const i of this.last) { const [lo, hi] = this.T.testBox(i.instance()); this.T.clearSpace(lo, hi); }
    this.last = []; this.next = [...this.first]; this.rowBounds = [...this.first, ...this.first]; this.count = 0;
  }
  spawn(i: TestInfo): TestInfo | null {
    i.testPos = [...this.next];
    const placed = i.prepareTestStructure(); if (!placed) return null;
    placed.startExecution(1);
    const b = this.T.testBounds(i.instance()), r = this.rowBounds;
    this.rowBounds = [Math.min(r[0], b[0]), Math.min(r[1], b[1]), Math.min(r[2], b[2]), Math.max(r[3], b[3]), Math.max(r[4], b[4]), Math.max(r[5], b[5])];
    this.next[0] += Math.trunc(b[3] - b[0]) + 5;
    if (++this.count >= this.perRow) {
      this.count = 0;
      this.next[2] += Math.trunc(this.rowBounds[5] - this.rowBounds[2]) + 6;
      this.next[0] = this.first[0];
      this.rowBounds = [...this.next, ...this.next];
    }
    this.last.push(i);
    return i;
  }
}

/** GameTestRunner: batches of tests, each with its environment set up while it runs, then the tests to be run again */
export class Runner {
  readonly infos: TestInfo[]; private batches: Batch[]; private batchListeners: BatchListener[] = []; private rerunQueue: TestInfo[] = [];
  private stopped = true; private env: (() => void) | null = null;
  constructor(private T: GameTests, private batcher: (infos: TestInfo[]) => Batch[], batches: Batch[], private existing: Spawner, private fresh: Spawner, private haltOnError: boolean, private clearBetween: boolean) {
    this.batches = batches;
    this.infos = batches.flatMap((b) => b.infos);
    T.ticker.setRunner(this);
    for (const i of this.infos) i.addListener(new ReportListener(T));
  }
  start() { this.stopped = false; this.runBatch(0); }
  stop() { this.stopped = true; if (this.env) this.endEnv(); }
  rerunTest(info: TestInfo) {
    const copy = info.copyReset();
    for (const l of [...info.listeners]) l.rerun?.(info, copy, this);
    this.infos.push(copy); this.rerunQueue.push(copy);
    if (this.stopped) this.runRerun();
  }
  private runBatch(index: number) {
    const T = this.T;
    if (index >= this.batches.length) { this.endEnv(); this.runRerun(); return; }
    if (index > 0 && this.clearBetween) for (const i of this.batches[index - 1].infos) { const be = i.instance(), [lo, hi] = T.testBox(be); T.clearSpace(lo, hi); T.g.sim.destroyBlock(be.x, be.y, be.z, false); }
    const batch = this.batches[index];
    this.existing.batchStart?.(); this.fresh.batchStart?.();
    const infos = batch.infos.map((i) => (i.testPos === null ? this.fresh.spawn(i) : this.existing.spawn(i))).filter((i): i is TestInfo => !!i);
    console.info(`Running test environment '${batch.env.name}' batch ${batch.index} (${infos.length} tests)...`);
    this.endEnv();
    this.env = T.activate(batch.env.def);
    for (const l of [...this.batchListeners]) l.starting(batch);
    const tracker = new Tracker();
    for (const i of infos) tracker.add(i);
    const completed = () => { if (tracker.isDone()) { for (const l of [...this.batchListeners]) l.finished(batch); this.runBatch(index + 1); } };
    tracker.addListener({
      passed: (i) => { T.removeBarriers(i.instance()); completed(); },
      failed: () => { if (this.haltOnError) { this.endEnv(); T.ticker.clear(); } else completed(); },
    });
    for (const i of infos) T.ticker.add(i);
  }
  private endEnv() { if (this.env) { const e = this.env; this.env = null; e(); } }
  private runRerun() {
    if (this.rerunQueue.length) {
      console.info('Starting re-run of tests: ' + this.rerunQueue.map((i) => i.id).join(', '));
      this.batches = this.batcher(this.rerunQueue); this.rerunQueue = [];
      this.stopped = false; this.runBatch(0);
    } else { this.batches = []; this.stopped = true; }
  }
  addListener(l: BatchListener) { this.batchListeners.push(l); }
}

/** GameTestBatchFactory.fromGameTestInfo: the tests by environment and dimension (in the order they come), so many to a batch */
function batcher(max: number) {
  return (infos: TestInfo[]): Batch[] => {
    const groups = new Map<string, TestInfo[]>();
    for (const i of infos) { const k = i.test.env.key + '|' + i.test.dimension; let l = groups.get(k); if (!l) groups.set(k, (l = [])); l.push(i); }
    const out: Batch[] = [];
    for (const l of groups.values()) for (let s = 0, n = 0; s < l.length; s += max, n++) out.push({ index: n, infos: l.slice(s, s + max), env: l[0].test.env, dimension: l[0].test.dimension });
    return out;
  };
}

/** GameTestTicker: the tests that are running, ticked after everything else in a server tick */
class Ticker {
  infos: TestInfo[] = []; runner: Runner | null = null; private state: 'idle' | 'running' | 'halting' = 'idle';
  add(i: TestInfo) { this.infos.push(i); }
  /** clear: halted after the tick when it is ticking, at once otherwise */
  clear() {
    if (this.state !== 'idle') { this.state = 'halting'; return; }
    this.infos = [];
    if (this.runner) { const r = this.runner; this.runner = null; r.stop(); }
  }
  setRunner(r: Runner) { if (this.runner) console.warn('The runner was already set in GameTestTicker'); this.runner = r; }
  tick() {
    if (!this.runner) return;
    this.state = 'running';
    for (const i of [...this.infos]) i.tickRun(this.runner);
    this.infos = this.infos.filter((i) => !i.done);
    const fin = this.state as string; this.state = 'idle';
    if (fin === 'halting') this.clear();
  }
}

/** ReportGameListener: what a test's end puts in the chat, the block's beam and error, and the runs that follow */
class ReportListener implements Listener {
  private attempts = 0; private successes = 0;
  constructor(private T: GameTests) {}
  loaded() { this.attempts++; }
  private handleRetry(i: TestInfo, runner: Runner, passed: boolean) {
    const r = i.retry, pad = (n: number) => String(n).padStart(4);
    let report = `[Run: ${pad(this.attempts)}, Ok: ${pad(this.successes)}, Fail: ${pad(this.attempts - this.successes)}`;
    if (!r.unlimited()) report += `, Left: ${pad(r.tries - this.attempts)}`;
    report += ']';
    const name = i.id + ' ' + (passed ? 'passed' : 'failed') + '! ' + i.runTime + 'ms', text = report.padEnd(53) + name;
    if (passed) this.T.reportPassed(i, text); else this.T.say('§c', text);
    if (r.hasTriesLeft(this.attempts, this.successes)) runner.rerunTest(i);
  }
  passed(i: TestInfo, runner: Runner) {
    this.successes++;
    if (i.retry.hasRetries()) this.handleRetry(i, runner, true);
    else if (!i.flaky) this.T.reportPassed(i, `${i.id} passed! (${i.runTime}ms / ${i.tick}gameticks)`);
    else if (this.successes >= i.test.requiredSuccesses) this.T.reportPassed(i, `${i.id} passed ${this.successes} times of ${this.attempts} attempts.`);
    else { this.T.say('§a', `Flaky test ${i.id} succeeded, attempt: ${this.attempts} successes: ${this.successes}`); runner.rerunTest(i); }
  }
  failed(i: TestInfo, runner: Runner) {
    if (!i.flaky) { this.T.reportFailure(i, i.error!); if (i.retry.hasRetries()) this.handleRetry(i, runner, false); return; }
    const t = i.test;
    let text = `Flaky test ${i.id} failed, attempt: ${this.attempts}/${t.maxAttempts}`;
    if (t.requiredSuccesses > 1) text += `, successes: ${this.successes} (${t.requiredSuccesses} required)`;
    this.T.say('§e', text);
    if (t.maxAttempts - this.attempts + this.successes >= t.requiredSuccesses) runner.rerunTest(i);
    else this.T.reportFailure(i, { kind: 'exhausted', msg: `Not enough successes: ${this.successes} out of ${this.attempts} attempts. Required successes: ${t.requiredSuccesses}. max attempts: ${t.maxAttempts}.`, tick: 0, cause: i.error });
  }
  rerun(_orig: TestInfo, copy: TestInfo) { copy.addListener(this); }
}

/** the console of the game's server (MinecraftServer as a CommandSource): what it is told goes to the log, its broadcasts to the operators */
function consoleSource(g: Game): Source {
  const out: Output = { acceptsSuccess: () => true, acceptsFailure: () => true, informAdmins: () => true, send: (m) => console.info('[Server] ' + m.replace(/§./g, '')) };
  const s = g.worldSpawn ?? [0, 0, 0];
  return new Source(g, out, [s[0], s[1], s[2]], [0, 0], 'minecraft:overworld', 4, 'Server', 'Server', null);
}

/** the game's tests, their blocks and their runs */
export class GameTests {
  readonly ticker = new Ticker();
  /** FailedTestTracker: the tests that failed in the last runs */
  private lastFailed = new Set<string>();
  /** the test blocks that were triggered (TestBlockEntity.triggered, not kept with the block) */
  private triggered = new WeakSet<BlockEntity>();
  /** test instance blocks whose structure the generator is placing */
  private placing = new WeakMap<BlockEntity, number>();
  /** GameTestBlockHighlightRenderer: the positions /test pos shows, until a time */
  readonly highlights = new Map<string, { pos: P3; text: string; until: number }>();
  constructor(readonly g: Game) {}
  /** a new world: nothing runs */
  reset() { this.ticker.infos = []; this.ticker.runner = null; this.lastFailed.clear(); this.highlights.clear(); this.cache = null; }

  // ---------------- text
  /** a component as formatted text (Component.getString keeps the codes off: plainText) */
  text(c: Comp): string { const ua = this.g.uiAssets; return renderText(c, { source: null, tr: (k, ...a) => ua.tr(k, ...a) }); }
  plainText(c: Comp): string { return this.text(c).replace(/§#[0-9a-fA-F]{6}|§./g, ''); }
  /** ReportGameListener.say: to the players, in a colour */
  say(code: string, text: string) { this.g.chat(inStyle(code, text)); }

  // ---------------- registries
  private cache: Map<string, TestDef> | null = null;
  /** the world's registries changed (its data packs were laid over the game's: RegistryDataLoader) */
  registriesChanged() { this.cache = null; }
  private get reg() { return this.g.survival.gameData as { testInstances?: Record<string, unknown>; testEnvironments?: Record<string, unknown> }; }
  /** a test's environment holder: the id of a registered one, or one of its own */
  envOf(v: unknown): EnvRef | null {
    if (typeof v === 'string') { const id = parseId(v); if (!id) return null; const envs = this.reg.testEnvironments ?? {}, def = envs[id] ?? envs[id.replace(/^minecraft:/, '')]; return def !== undefined ? { key: id, name: id, def } : null; }
    return v && typeof v === 'object' && !Array.isArray(v) ? { key: JSON.stringify(v), name: '[unregistered]', def: v } : null;
  }
  /** the registry of test instances (Registries.TEST_INSTANCE): the entries that read, in the order of their ids */
  tests(): Map<string, TestDef> {
    if (this.cache) return this.cache;
    const src = this.reg.testInstances, out = new Map<string, TestDef>();
    for (const [k, j] of Object.entries(src ?? {}).sort((a, b) => idOrder(full(a[0]), full(b[0])))) {
      const d = this.readTest(full(k), j);
      if (d) out.set(d.id, d); else console.warn('test instance ' + full(k) + ' could not be read');
    }
    this.cache = out;
    return out;
  }
  /** GameTestInstance.DIRECT_CODEC */
  private readTest(id: string, j: unknown): TestDef | null {
    if (!j || typeof j !== 'object') return null;
    const o = j as Record<string, unknown>, type = String(o.type ?? '').replace(/^minecraft:/, '');
    if (type !== 'block_based' && type !== 'function') return null;
    const fn = type === 'function' ? (typeof o.function === 'string' ? parseId(o.function) : null) : null;
    if (type === 'function' && !fn) return null;
    const env = this.envOf(o.environment), structure = typeof o.structure === 'string' ? parseId(o.structure) : null;
    const dimension = o.dimension === undefined ? 'minecraft:overworld' : typeof o.dimension === 'string' ? parseId(o.dimension) : null;
    const maxTicks = intOf(o.max_ticks), setupTicks = o.setup_ticks === undefined ? 0 : intOf(o.setup_ticks);
    const rotation = o.rotation === undefined ? 0 : ROTATION_NAMES.indexOf(String(o.rotation));
    const maxAttempts = o.max_attempts === undefined ? 1 : intOf(o.max_attempts), requiredSuccesses = o.required_successes === undefined ? 1 : intOf(o.required_successes);
    const padding = o.padding === undefined ? 0 : intOf(o.padding);
    const required = boolOf(o.required, true), manualOnly = boolOf(o.manual_only, false), skyAccess = boolOf(o.sky_access, false);
    if (!env || !structure || !dimension || maxTicks === null || maxTicks < 1 || setupTicks === null || setupTicks < 0 || rotation < 0) return null;
    if (maxAttempts === null || maxAttempts < 1 || requiredSuccesses === null || requiredSuccesses < 1 || padding === null || padding < 0 || padding > 128) return null;
    if (required === null || manualOnly === null || skyAccess === null) return null;
    return { id, kind: type, fn, env, dimension, structure, maxTicks, setupTicks, required, rotation, manualOnly, maxAttempts, requiredSuccesses, skyAccess, padding };
  }
  test(id: string | null): TestDef | null { return id ? this.tests().get(full(id)) ?? null : null; }

  // ---------------- environments (TestEnvironmentDefinition)
  /** activate: what the environment sets up, and its teardown, which puts back what was there */
  activate(def: unknown, depth = 0): () => void {
    const g = this.g, o = (def && typeof def === 'object' ? def : {}) as Record<string, unknown>, type = String(o.type ?? '').replace(/^minecraft:/, '');
    if (depth > 32) return () => {};
    switch (type) {
      case 'all_of': {
        const acts = (Array.isArray(o.definitions) ? o.definitions : []).map((h) => { const r = this.envOf(h); return r ? this.activate(r.def, depth + 1) : () => {}; });
        return () => { for (const a of acts.slice().reverse()) a(); };
      }
      case 'clock_time': {
        const clock = typeof o.clock === 'string' ? parseId(o.clock) : null, t = intOf(o.time);
        if (!clock || t === null || t < 0) return () => {};
        const get = () => (clock === 'minecraft:the_end' ? g.endClock.total : g.dayTime);
        const set = (v: number) => { if (clock === 'minecraft:the_end') { g.endClock.total = v; g.endClock.partial = 0; } else if (clock === 'minecraft:overworld') { g.dayTime = v; g.dayPartial = 0; } };
        const prev = get(); set(t); return () => set(prev);
      }
      case 'difficulty': {
        const d = ['peaceful', 'easy', 'normal', 'hard'].indexOf(String(o.difficulty)); if (d < 0) return () => {};
        const prev = g.difficulty; g.setDifficulty(d, true); return () => g.setDifficulty(prev, true);
      }
      case 'function': {
        const run = (v: unknown) => {
          const id = typeof v === 'string' ? parseId(v) : null; if (!id) return;
          const f = g.functionLib?.functions.get(id);
          if (f) runAsServer(g, f, serverSource(g)); else console.error('Test Batch failed for non-existent function ' + id);
        };
        run(o.setup); return () => run(o.teardown);
      }
      case 'game_rules': {
        const rules = (o.rules && typeof o.rules === 'object' ? o.rules : {}) as Record<string, unknown>, prev: [string, RuleValue][] = [];
        const set: [string, RuleValue][] = [];
        for (const [k, v] of Object.entries(rules)) {
          const id = k.replace(/^minecraft:/, ''), r = RULE_BY_ID.get(id); if (!r) continue;
          if (typeof r.def === 'boolean' ? typeof v !== 'boolean' : typeof v !== 'number' || !Number.isInteger(v) || v < (r.min ?? -2147483648) || v > (r.max ?? 2147483647)) continue;
          prev.push([id, getRule(g, id)]); set.push([id, v as RuleValue]);
        }
        for (const [id, v] of set) setRule(g, id, v);
        g.saveRules();
        return () => { for (const [id, v] of prev) setRule(g, id, v); g.saveRules(); };
      }
      case 'timeline_attributes': {
        const tls = (Array.isArray(o.timelines) ? o.timelines : []).map((t) => (typeof t === 'string' ? (g.worldgen.timelines as Record<string, unknown> | undefined)?.[full(t)] : t)).filter((t) => t && typeof t === 'object');
        return g.env.addTimelines(tls);
      }
      case 'weather': {
        const kinds: Record<string, [number, number, boolean, boolean]> = { clear: [100000, 0, false, false], rain: [0, 100000, true, false], thunder: [0, 100000, true, true] };
        const want = kinds[String(o.weather)]; if (!want) return () => {};
        const w = g.weather, prev = w.thunder(1) > 0.9 ? 'thunder' : w.rain(1) > 0.2 ? 'rain' : 'clear';
        w.set(...want);
        return () => { w.reset(); w.set(...kinds[prev]); };
      }
    }
    return () => {};
  }

  // ---------------- the test instance block (TestInstanceBlockEntity)
  isInstanceBlock(s: number) { return this.g.blocks.name(s) === 'test_instance_block'; }
  isTestBlock(s: number) { return this.g.blocks.name(s) === 'test_block'; }
  /** the block entity of the test instance block at a position */
  instanceAt(x: number, y: number, z: number): BlockEntity | null {
    if (!this.isInstanceBlock(this.g.world.getState(x, y, z))) return null;
    const e = this.g.survival.blockEntities.ensure(x, y, z); if (!e) return null;
    e.ti ??= freshTestInstance();
    return e;
  }
  data(e: BlockEntity): TestInstanceData { return (e.ti ??= freshTestInstance()); }
  /** set: the block's data, and the chunk has something to save */
  setData(e: BlockEntity, d: TestInstanceData) { e.ti = d; this.g.world.markUnsaved(e.x, e.z); }
  setStatus(e: BlockEntity, status: TestStatus) { this.setData(e, { ...this.data(e), status, error: null }); }
  setError(e: BlockEntity, error: Comp) { this.setData(e, { ...this.data(e), status: 'finished', error }); }
  holder(e: BlockEntity): TestDef | null { return this.test(this.data(e).test); }
  /** getTestName: the test's id, or a word for none */
  testName(e: BlockEntity): Comp { const t = this.data(e).test; return t ? t : trc('test_instance_block.invalid_test'); }
  /** getRotation: the test's own turned by the block's */
  rotation(e: BlockEntity): number { return ((this.holder(e)?.rotation ?? 0) + this.data(e).rotation) & 3; }
  padding(e: BlockEntity): number { return this.holder(e)?.padding ?? 0; }
  /** getTransformedSize: the size, x and z swapped when turned a quarter */
  transformedSize(e: BlockEntity): P3 { const s = this.data(e).size, q = (this.rotation(e) & 1) === 1; return [q ? s[2] : s[0], s[1], q ? s[0] : s[2]]; }
  /** getStructurePos: a block up and a block south of the block, out by the padding */
  structurePos(e: BlockEntity): P3 { const p = this.padding(e); return [e.x + p, e.y + p + 1, e.z + p + 1]; }
  /** getStructureBoundingBox (BoundingBox.fromCorners of the corner and the far corner) */
  structureBox(e: BlockEntity): [P3, P3] {
    const a = this.structurePos(e), s = this.transformedSize(e), b: P3 = [a[0] + s[0] - 1, a[1] + s[1] - 1, a[2] + s[2] - 1];
    return [[Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])], [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])]];
  }
  /** getTestBoundingBox: the structure's box out by the padding */
  testBox(e: BlockEntity): [P3, P3] { const [lo, hi] = this.structureBox(e), p = this.padding(e); return [[lo[0] - p, lo[1] - p, lo[2] - p], [hi[0] + p, hi[1] + p, hi[2] + p]]; }
  /** getStructureBounds (AABB.of the box) */
  structureBounds(e: BlockEntity): number[] { const [lo, hi] = this.structureBox(e); return [lo[0], lo[1], lo[2], hi[0] + 1, hi[1] + 1, hi[2] + 1]; }
  testBounds(e: BlockEntity): number[] { const b = this.structureBounds(e), p = this.padding(e); return [b[0] - p, b[1] - p, b[2] - p, b[3] + p, b[4] + p, b[5] + p]; }
  /** getStartCorner: the corner the structure is placed from, turned */
  startCorner(e: BlockEntity): P3 {
    const s = this.data(e).size, p = this.structurePos(e);
    switch (this.rotation(e)) {
      case 1: return [p[0] + s[2] - 1, p[1], p[2]];
      case 2: return [p[0] + s[0] - 1, p[1], p[2] + s[2] - 1];
      case 3: return [p[0], p[1], p[2] + s[0] - 1];
      default: return p;
    }
  }
  /** getBeamSections: grey while running, green when passed, red when a required test failed, orange an optional one */
  beamColor(e: BlockEntity): number | null {
    const d = this.data(e);
    if (d.status === 'cleared') return null;
    if (d.status === 'running') return 0xff808080;
    if (d.error === null) return 0xff00ff00;
    return (this.holder(e)?.required ?? true) ? 0xffff0000 : 0xffff8000;
  }
  /** getStructureSize: the size of the test's structure */
  structureSize(test: TestDef | null): P3 | null { const t = test ? this.g.templates.get(test.structure) : null; return t ? [...t.size] as P3 : null; }

  /** resetTest: the barriers and markers gone, the structure placed anew */
  resetTest(e: BlockEntity, feedback: (m: string) => void) {
    this.removeBarriers(e); this.clearErrorMarkers(e);
    if (this.placeStructure(e)) feedback(this.text(styled(trc('test_instance_block.reset_success', this.testName(e)), 'green')));
    this.setStatus(e, 'cleared');
  }
  /** saveTest: what is in the box as the test's structure (or the template of the block's test id), air left out, written to the world */
  saveTest(e: BlockEntity, feedback: (m: string) => void): string | null {
    const h = this.holder(e), id = h ? h.structure : this.data(e).test;
    if (!id) { feedback(this.text(styled(trc('test_instance_block.error.unable_to_save', e.x, e.y, e.z), 'red'))); return null; }
    const g = this.g, t = g.templates.getOrCreate(id);
    fillFromWorld(g, t, this.structurePos(e), this.data(e).size, !this.data(e).ignoreEntities, new Set([g.blocks.block('air'), g.blocks.block('structure_void')]));
    t.author = '';
    void g.templates.save(id);
    return id;
  }
  /** runTest: the test of the block, run where it is (a game master's Run) */
  runTest(e: BlockEntity, feedback: (m: string) => void) {
    const h = this.holder(e);
    if (!h) { feedback(this.text(styled(trc('test_instance_block.error.no_test', e.x, e.y, e.z), 'red'))); return; }
    if (!this.placeStructure(e)) { feedback(this.text(styled(trc('test_instance_block.error.no_test_structure', e.x, e.y, e.z), 'red'))); return; }
    this.clearErrorMarkers(e);
    this.ticker.clear(); this.lastFailed.clear();
    feedback(this.text(trc('test_instance_block.starting', h.id)));
    const info = new TestInfo(this, h, this.data(e).rotation, RetryOptions.none());
    info.testPos = [e.x, e.y, e.z];
    const runner = new Runner(this, batcher(50), batcher(50)([info]), IN_PLACE, NOT_SET, false, false);
    this.trackAndStart(consoleSource(this.g), runner);
  }
  /**
   * placeStructure: the space cleared, what is in it besides players gone, and the test's structure placed (turned, its
   * entities when they are not ignored, the shapes as they are); false when there is no structure. `after` runs once the
   * generator has placed it.
   */
  placeStructure(e: BlockEntity, after?: () => void): boolean {
    const h = this.holder(e), t = h ? this.g.templates.get(h.structure) : null;
    if (!h || !t) return false;
    const [lo, hi] = this.testBox(e);
    this.clearSpace(lo, hi);
    this.discardIn(this.testBounds(e));
    this.placing.set(e, (this.placing.get(e) ?? 0) + 1);
    placeTemplateLive(this.g, h.structure, t, this.startCorner(e), this.rotation(e), 0, 1, 0, true, this.data(e).ignoreEntities, () => {
      const n = (this.placing.get(e) ?? 1) - 1; if (n > 0) this.placing.set(e, n); else this.placing.delete(e);
      after?.();
    });
    return true;
  }
  /** whether a running test's chunks are there (areEntitiesActuallyLoadedAndTicking), its structure placed */
  loadedFor(e: BlockEntity): boolean {
    if (this.placing.has(e)) return false;
    const [lo, hi] = this.structureBox(e), st = this.g.sim.store;
    for (let cx = lo[0] >> 4; cx <= hi[0] >> 4; cx++) for (let cz = lo[2] >> 4; cz <= hi[2] >> 4; cz++) if (!st.ticking(cx, cz)) return false;
    return true;
  }
  /** encaseStructure: barriers round the structure (a ceiling unless the test has the sky), not over a test instance block */
  encase(e: BlockEntity) {
    const g = this.g, barrier = g.blocks.id('barrier');
    this.boundary(e, (x, y, z) => { if (!this.isInstanceBlock(g.world.getState(x, y, z))) g.sim.setBlock(x, y, z, barrier, 3); });
  }
  removeBarriers(e: BlockEntity) {
    const g = this.g, air = g.blocks.id('air');
    this.boundary(e, (x, y, z) => { if (g.blocks.name(g.world.getState(x, y, z)) === 'barrier') g.sim.setBlock(x, y, z, air, 3); });
  }
  /** processStructureBoundary: the sides and floor a block out from the structure, and the ceiling */
  private boundary(e: BlockEntity, fn: (x: number, y: number, z: number) => void) {
    const b = this.structureBounds(e), ceiling = !(this.holder(e)?.skyAccess ?? false);
    const lo = [b[0] - 1, b[1] - 1, b[2] - 1], hi = [b[3], b[4], b[5]];
    for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
      const side = x === lo[0] || x === hi[0] || z === lo[2] || z === hi[2] || y === lo[1];
      if (side || (y === hi[1] && ceiling)) fn(x, y, z);
    }
  }
  markError(e: BlockEntity, pos: P3, text: Comp) { const d = this.data(e); this.setData(e, { ...d, errors: [...d.errors, { pos, text }] }); }
  clearErrorMarkers(e: BlockEntity) { const d = this.data(e); if (d.errors.length) this.setData(e, { ...d, errors: [] }); }
  /** GameTestInfo.createTestInstanceBlock: the block placed and given the test, the size of its structure (or a block) */
  createTestInstanceBlock(pos: P3, test: TestDef, rotation: number): BlockEntity | null {
    const g = this.g; g.sim.setBlock(pos[0], pos[1], pos[2], g.blocks.id('test_instance_block'), 3);
    const e = this.instanceAt(...pos); if (!e) return null;
    // (the data, not the error markers, which the block keeps)
    this.setData(e, { test: test.id, size: this.structureSize(test) ?? [1, 1, 1], rotation, ignoreEntities: false, status: 'cleared', error: null, errors: this.data(e).errors });
    return e;
  }
  /** the name of a block entity's type (BlockEntityType's registered name) */
  blockEntityName(e: BlockEntity): string { const g = this.g; return 'minecraft:' + blockEntityId(g.blocks.name(g.world.getState(e.x, e.y, e.z)), e.type); }

  // ---------------- the test block (TestBlock, TestBlockEntity)
  /** the test block's data (made from its block state's mode when new) */
  testBlockAt(x: number, y: number, z: number): BlockEntity | null {
    const g = this.g, s = g.world.getState(x, y, z); if (!this.isTestBlock(s)) return null;
    const e = g.survival.blockEntities.ensure(x, y, z); if (!e) return null;
    e.tb ??= { mode: (g.blocks.get(s, 'mode') as TestMode) ?? 'start', message: '', powered: false };
    return e;
  }
  tbData(e: BlockEntity): TestBlockData { return (e.tb ??= { mode: (this.g.blocks.get(this.g.world.getState(e.x, e.y, e.z), 'mode') as TestMode) ?? 'start', message: '', powered: false }); }
  hasTriggered(e: BlockEntity) { return this.triggered.has(e); }
  /** reset: not triggered; a start block stops powering what is round it */
  resetBlock(e: BlockEntity) {
    this.triggered.delete(e);
    const d = this.tbData(e);
    if (d.mode === 'start') { d.powered = false; this.g.sim.updateNeighborsAt(e.x, e.y, e.z, this.g.blocks.block('test_block')); }
  }
  /** trigger: a start block powers what is round it; the others are triggered (a log block logs) */
  trigger(e: BlockEntity) {
    const d = this.tbData(e);
    if (d.mode === 'start') { d.powered = true; this.g.sim.updateNeighborsAt(e.x, e.y, e.z, this.g.blocks.block('test_block')); this.log(e); return; }
    if (d.mode === 'log') this.log(e);
    this.triggered.add(e);
  }
  private log(e: BlockEntity) { const d = this.tbData(e); if (d.message.trim()) console.info(`Test ${d.mode} (at ${e.x}, ${e.y}, ${e.z}): ${d.message}`); }
  /** TestBlock.neighborChanged: a block that is not a start block is triggered by a rising signal */
  neighbor(x: number, y: number, z: number, powered: boolean) {
    const e = this.testBlockAt(x, y, z); if (!e) return;
    const d = this.tbData(e); if (d.mode === 'start') return;
    if (powered && !d.powered) { d.powered = true; this.trigger(e); } else if (!powered && d.powered) d.powered = false;
  }
  /** TestBlock.ownSignal: a powered start block, 15 every way */
  signal(x: number, y: number, z: number): number {
    const g = this.g, s = g.world.getState(x, y, z);
    if (g.blocks.get(s, 'mode') !== 'start') return 0;
    const e = g.survival.blockEntities.get(x, y, z);
    return e?.tb?.powered ? 15 : 0;
  }
  /** TestBlock.tick: the block resets */
  tickBlock(x: number, y: number, z: number) { const e = this.testBlockAt(x, y, z); if (e) this.resetBlock(e); }
  /** ServerGamePacketListenerImpl.handleSetTestBlock: the mode (into the block state too) and the message */
  setTestBlock(x: number, y: number, z: number, mode: TestMode, message: string) {
    if (!this.canUse()) return;
    const e = this.testBlockAt(x, y, z); if (!e) return;
    const g = this.g, d = this.tbData(e);
    d.mode = mode;
    const s = g.world.getState(x, y, z); if (this.isTestBlock(s)) g.sim.setBlock(x, y, z, g.blocks.with(s, 'mode', mode), 2);
    d.message = message;
    g.survival.blockEntities.changed(e);
  }
  /** Player.canUseGameMasterBlocks */
  canUse(): boolean { const g = this.g; return g.survival.creative && g.cheats; }

  // ---------------- the test instance block's screen (ServerboundTestInstanceBlockActionPacket)
  /**
   * handleTestInstanceBlockAction: Init and Query tell the screen what the test is (Query its structure's size too); Set,
   * Reset, Save and Run first give the block what the screen holds
   */
  instanceAction(x: number, y: number, z: number, action: 'init' | 'query' | 'set' | 'reset' | 'save' | 'run', d: { test: string | null; size: P3; rotation: number; ignoreEntities: boolean }): { status: Comp; size: P3 | null } | null {
    if (!this.canUse()) return null;
    const e = this.instanceAt(x, y, z); if (!e) return null;
    if (action === 'init' || action === 'query') {
      const t = this.test(d.test);
      const status = t ? this.describe(t) : styled(trc('test_instance.description.no_test'), 'red');
      return { status, size: action === 'query' && t ? this.structureSize(t) : null };
    }
    this.setData(e, { ...this.data(e), test: d.test, size: d.size, rotation: d.rotation, ignoreEntities: d.ignoreEntities, status: 'cleared', error: null });
    const tell = (m: string) => this.g.chat(m);
    if (action === 'reset') this.resetTest(e, tell);
    else if (action === 'save') this.saveTest(e, tell);
    else if (action === 'run') this.runTest(e, tell);
    return null;
  }
  /** GameTestInstance.describe: its kind (its function), structure, environment and dimension, a line each */
  describe(t: TestDef): Comp {
    const row = (key: string, v: Comp) => [trc(key, styled(v, 'blue')), '\n'];
    const parts: unknown[] = ['', ...row('test_instance.description.type', trc(t.kind === 'function' ? 'test_instance.type.function' : 'test_instance.type.block_based'))];
    if (t.kind === 'function') parts.push(...row('test_instance.description.function', t.fn));
    parts.push(...row('test_instance.description.structure', t.structure), ...row('test_instance.description.batch', t.env.name), ...row('test_instance.description.dimension', t.dimension));
    return parts;
  }

  // ---------------- running tests (GameTestInstance.run)
  runInstance(t: TestDef, helper: TestHelper) {
    if (t.kind === 'function') {
      // BuiltinTestFunctions: the game has only always_pass
      if (t.fn !== 'minecraft:always_pass') throw new Error('Trying to access missing test function: ' + t.fn);
      helper.succeed(); return;
    }
    // BlockBasedTestInstance: the start block is triggered; each tick an accept block passes the test, a fail block fails it
    // with its message, and log blocks log
    const find = (mode: TestMode) => { const out: P3[] = []; helper.forEveryBlock((p) => { const s = helper.blockState(p); if (this.isTestBlock(s) && this.g.blocks.get(s, 'mode') === mode) out.push(p); }); return out; };
    const starts = find('start');
    if (!starts.length) helper.fail(trc('test_block.error.missing', trc('test_block.mode.start')));
    if (starts.length !== 1) helper.fail(trc('test_block.error.too_many', trc('test_block.mode.start')));
    this.trigger(helper.blockEntity(starts[0], 'test_block'));
    helper.onEachTick(() => {
      const accepts = find('accept');
      if (!accepts.length) helper.fail(trc('test_block.error.missing', trc('test_block.mode.accept')));
      // (looked at in order until one has been triggered)
      if (accepts.some((p) => this.hasTriggered(helper.blockEntity(p, 'test_block')))) { helper.succeed(); return; }
      const each = (mode: TestMode, act: (e: BlockEntity) => void) => { for (const p of find(mode)) { const e = helper.blockEntity(p, 'test_block'); if (this.hasTriggered(e)) { act(e); this.resetBlock(e); } } };
      each('fail', (e) => helper.fail(this.tbData(e).message));
      each('log', (e) => this.trigger(e));
    });
  }

  // ---------------- reports
  reportPassed(i: TestInfo, text: string) {
    const e = this.instanceOf(i); if (e) this.setStatus(e, 'finished');
    this.say('§a', text);
  }
  /** GameTestException.getDescription; and Throwable.getMessage, Util.describeError */
  description(f: TestFailure): Comp {
    switch (f.kind) {
      case 'assert': return trc('test.error.tick', f.msg, f.tick);
      case 'pos': return trc('test.error.position', f.msg, f.abs![0], f.abs![1], f.abs![2], f.rel![0], f.rel![1], f.rel![2], f.tick);
      case 'timeout': return f.msg;
      case 'unknown': return trc('test.error.unknown', f.msg);
      default: return f.msg;
    }
  }
  message(f: TestFailure): string { return f.kind === 'assert' || f.kind === 'pos' ? this.plainText(this.description(f)) : this.plainText(f.msg); }
  describeError(f: TestFailure): string { return f.cause ? this.describeError(f.cause) : this.message(f); }
  /** reportFailure: the block keeps the error, the chat tells it, and a position that failed gets a marker */
  reportFailure(i: TestInfo, f: TestFailure) {
    const desc = f.kind === 'assert' || f.kind === 'pos' ? this.description(f) : this.describeError(f);
    const e = this.instanceOf(i); if (e) this.setError(e, desc);
    const msg = this.message(f) + (f.cause ? ' cause: ' + this.describeError(f.cause) : '');
    this.say(i.required ? '§c' : '§e', (i.required ? '' : '(optional) ') + i.id + ' failed! ' + msg);
    let root = f; while (root.cause) root = root.cause;
    if (root.kind === 'pos' && root.abs) this.markError(i.instance(), root.abs, root.msg);
  }
  /** the test instance block at a test's position, if it is still there */
  private instanceOf(i: TestInfo): BlockEntity | null { return i.testPos ? this.instanceAt(...i.testPos) : null; }

  /** TestCommand.trackAndStartRunner: the batches and the summary go to the source, failed tests are remembered */
  trackAndStart(src: Source, runner: Runner): number {
    runner.addListener({ starting: (b) => src.sendSuccess(() => this.text(trc('commands.test.batch.starting', b.env.name, b.index)), true), finished: () => {} });
    const tracker = new Tracker(runner.infos), dims = new Set<string>();
    const done = () => {
      if (!tracker.isDone()) return;
      src.sendSuccess(() => this.text(styled(trc('commands.test.summary', tracker.tests.length), 'white')), true);
      if (tracker.failedRequired()) src.sendFailure(this.text(trc('commands.test.summary.failed', tracker.failedRequired())));
      else src.sendSuccess(() => this.text(styled(trc('commands.test.summary.all_required_passed'), 'green')), true);
      if (tracker.failedOptional()) src.sendSystem(this.text(trc('commands.test.summary.optional_failed', tracker.failedOptional())));
      this.outputPlayerCoordinates(src, dims); this.outputTestCoordinates(src, dims);
    };
    tracker.addListener({
      passed: (i) => { dims.add(i.test.dimension); done(); },
      failed: (i) => { dims.add(i.test.dimension); done(); },
      rerun: (_o, copy) => tracker.add(copy),
    });
    tracker.addListener({ failed: (i) => this.lastFailed.add(i.id) });
    runner.start();
    return 1;
  }
  stop(): number { this.ticker.clear(); return 1; }
  failedTests(): TestDef[] { return [...this.lastFailed].map((id) => this.test(id)).filter((t): t is TestDef => !!t); }
  forgetFailed() { this.lastFailed.clear(); }
  newRunner(infos: TestInfo[], fresh: Spawner): Runner { return new Runner(this, batcher(50), batcher(50)(infos), IN_PLACE, fresh, false, false); }
  /** TestCommand.verify: each test a hundred times in each of the four turns, a batch each, in a grid cleared between them */
  verifyRunner(infos: TestInfo[], corner: P3): Runner {
    const batches: Batch[] = [];
    for (const i of infos) for (let r = 0; r < 4; r++) {
      const copies: TestInfo[] = [];
      for (let n = 0; n < 100; n++) { const c = new TestInfo(this, i.test, r, new RetryOptions(1, true)); c.testPos = i.testPos ? [...i.testPos] : null; copies.push(c); }
      batches.push({ index: r, infos: copies, env: i.test.env, dimension: i.test.dimension });
    }
    const grid = new GridSpawner(this, corner, 10, true);
    return new Runner(this, batcher(100), batches, grid, grid, true, true);
  }
  grid(corner: P3, perRow: number): Spawner { return new GridSpawner(this, corner, perRow, false); }

  // ---------------- the world round a test (StructureUtils)
  /** clearSpaceForStructure: air in the box (without updates, each block then telling its neighbours), its ticks, block events and entities gone */
  clearSpace(lo: P3, hi: P3) {
    const g = this.g, sim = g.sim, w = g.world, air = g.blocks.id('air'), airBlock = g.blocks.block('air'), stone = g.blocks.id('stone'), ground = lo[1] - 1, bes = g.survival.blockEntities;
    for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
      const s = y < ground ? stone : air, was = w.getState(x, y, z);
      sim.setBlock(x, y, z, s, 818);
      if (!sim.keepsBlockEntity(was, s)) bes.discard(x, y, z);
      sim.updateNeighborsAt(x, y, z, s === air ? airBlock : g.blocks.block('stone'));
    }
    sim.clearBlockTicksIn(lo, hi); sim.clearBlockEventsIn(lo, hi);
    this.discardIn([lo[0], lo[1], lo[2], hi[0] + 1, hi[1] + 1, hi[2] + 1]);
  }
  /** the entities in a box (by their boxes) besides players, gone (Entity.discard) */
  discardIn(b: number[]) {
    for (const e of this.g.cmdEntities.all()) {
      if (e.isPlayer) continue;
      const q = e.box();
      if (b[0] < q[3] && b[3] > q[0] && b[1] < q[4] && b[4] > q[1] && b[2] < q[5] && b[5] > q[2]) e.discard();
    }
  }
  /** StructureUtils.findTestBlocks: the test instance blocks within a distance, in the order the points of interest come */
  findTestBlocks(center: P3, radius: number): P3[] { return this.g.pois.inRange((t) => t === 'test_instance', center[0], center[1], center[2], radius).map((p: Poi) => [p.x, p.y, p.z] as P3); }
  /** findNearestTest: the one fewest blocks away along the axes */
  findNearestTest(center: P3, radius: number): P3 | null {
    let best: P3 | null = null, bd = Infinity;
    for (const p of this.findTestBlocks(center, radius)) { const d = Math.abs(p[0] - center[0]) + Math.abs(p[1] - center[1]) + Math.abs(p[2] - center[2]); if (d < bd) { bd = d; best = p; } }
    return best;
  }
  /** lookedAtTestPos: the nearest test whose structure the camera's line of sight (250 blocks) goes into */
  lookedAt(center: P3, eye: P3, look: P3): P3[] {
    const to: P3 = [eye[0] + look[0] * 250, eye[1] + look[1] * 250, eye[2] + look[2] * 250];
    const hits = this.findTestBlocks(center, 250).filter((p) => { const e = this.instanceAt(...p); return !!e && clips(this.structureBounds(e), eye, to); });
    const d2 = (p: P3) => (p[0] - center[0]) ** 2 + (p[1] - center[1]) ** 2 + (p[2] - center[2]) ** 2;
    return hits.sort((a, b) => d2(a) - d2(b)).slice(0, 1);
  }
  /** findTestContainingPos: the first test whose structure has the block */
  findTestContaining(pos: P3, radius: number): P3 | null {
    for (const p of this.findTestBlocks(pos, radius)) {
      const e = this.instanceAt(...p); if (!e) continue;
      const [lo, hi] = this.structureBox(e);
      if (pos[0] >= lo[0] && pos[0] <= hi[0] && pos[1] >= lo[1] && pos[1] <= hi[1] && pos[2] >= lo[2] && pos[2] <= hi[2]) return p;
    }
    return null;
  }
  /** createNewEmptyTest: the space of the structure cleared, the block placed with the test's id */
  createNewEmptyTest(id: string, pos: P3, size: P3): BlockEntity | null {
    // (StructureUtils.getStructureBoundingBox: from the corner a block up and south, its size either way)
    const sp: P3 = [pos[0], pos[1] + 1, pos[2] + 1], far = [0, 1, 2].map((i) => sp[i] + size[i] - 1);
    this.clearSpace([0, 1, 2].map((i) => Math.min(sp[i], far[i])) as P3, [0, 1, 2].map((i) => Math.max(sp[i], far[i])) as P3);
    const g = this.g; g.sim.setBlock(pos[0], pos[1], pos[2], g.blocks.id('test_instance_block'), 3);
    const e = this.instanceAt(...pos); if (!e) return null;
    this.setData(e, { test: id, size, rotation: 0, ignoreEntities: false, status: 'cleared', error: null, errors: this.data(e).errors });
    return e;
  }
  /** TestCommand.createTestPositionAround: three blocks south of the player, on the surface */
  testPositionAround(src: Source): P3 {
    const p = src.entity?.isPlayer ? [src.entity.x, src.entity.y, src.entity.z] : src.pos, x = Math.floor(p[0]), z = Math.floor(p[2]);
    return [x, this.g.mobs.heightAt('world_surface', x, z), z + 3];
  }
  /** TestCommand.playerAndTestInfo: the player (when it is one), its block, and the surface there */
  private playerInfo(src: Source): { player: Ent | null; pos: P3; surface: number } {
    const pl = src.entity?.isPlayer ? src.entity : null, p = pl ? [pl.x, pl.y, pl.z] : src.pos, pos: P3 = [Math.floor(p[0]), Math.floor(p[1]), Math.floor(p[2])];
    return { player: pl, pos, surface: this.g.mobs.heightAt('world_surface', pos[0], pos[2]) };
  }
  /** outputPlayerCoordinates: where the player is, unless the player and the tests are all in the overworld */
  outputPlayerCoordinates(src: Source, dims: Set<string>) {
    const info = this.playerInfo(src), pl = info.player; if (this.inTestDimension(info.player, dims) || !pl) return;
    const p = info.pos, dim = this.g.dim, cmd = `/execute in ${dim} run tp @s ${p[0]} ${p[1]} ${p[2]} ${Math.floor(pl.yaw)} ${Math.floor(pl.pitch)}`;
    src.sendSuccess(() => this.coords('gold', trc('test.player.coordinates', p[0], p[1], p[2], dim.slice(dim.indexOf(':') + 1)), cmd), false);
  }
  /** outputTestCoordinates: where the tests of each dimension were run, unless the player and the tests are all in the overworld */
  outputTestCoordinates(src: Source, dims: Set<string>) {
    for (const d of dims) {
      const info = this.playerInfo(src);
      if (this.inTestDimension(info.player, dims)) return;
      const [x, , z] = info.pos, y = info.surface;
      src.sendSuccess(() => this.coords('yellow', trc('test.run.coordinates', x, y, z, d.slice(d.indexOf(':') + 1)), `/execute in ${d} run tp @s ${x} ${y} ${z} 0 0`), false);
    }
  }
  /** isPlayerInCurrentTestDimension */
  private inTestDimension(player: Ent | null, dims: Set<string>): boolean { return !!player && dims.size <= 1 && dims.has(this.g.dim) && dims.has('minecraft:overworld'); }
  /** ComponentUtils.wrapInSquareBrackets in a colour, that puts a teleport into the chat line when clicked */
  coords(color: string, c: Comp, command: string): string {
    return this.text({ translate: 'chat.square_brackets', with: [c], color, click_event: { action: 'suggest_command', command }, hover_event: { action: 'show_text', value: trc('chat.coordinates.tooltip') } });
  }

  // ---------------- ticking and drawing
  /** MinecraftServer.tickChildren: the tests, after the players, while the world runs */
  tick() { this.ticker.tick(); }
  /** ClientboundGameTestHighlightPosPacket: a position shown for ten seconds */
  highlight(abs: P3, rel: P3) { this.highlights.set(abs.join(','), { pos: abs, text: rel.join(', '), until: performance.now() + 10000 }); }
  /**
   * TestInstanceRenderer.shouldRender: the test instance blocks near enough to be drawn (within the render distance
   * across, as a beacon, or 96 blocks, as a box)
   */
  *inSight(cx: number, cy: number, cz: number, renderDistance: number): Iterable<BlockEntity> {
    const far = renderDistance * 16;
    for (const e of this.g.survival.blockEntities.testInstances()) {
      const dx = e.x + 0.5 - cx, dy = e.y + 0.5 - cy, dz = e.z + 0.5 - cz;
      if (dx * dx + dz * dz < far * far || dx * dx + dy * dy + dz * dz < 96 * 96) yield e;
    }
  }
  /**
   * the gizmos of the tests: each test instance block's box (BlockEntityWithBoundingBoxRenderer, for those who see it), its
   * error markers (TestInstanceRenderer.submitErrorMarker) and what /test pos shows (GameTestBlockHighlightRenderer), the
   * filled boxes as triangles and the texts to write over them
   */
  gizmos(cx: number, cy: number, cz: number, renderDistance: number, seesBoxes: boolean): { segs: number[]; cols: number[]; fills: number[]; texts: { x: number; y: number; z: number; text: string }[] } {
    const segs: number[] = [], cols: number[] = [], fills: number[] = [], texts: { x: number; y: number; z: number; text: string }[] = [];
    const cube = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c: number[]) => {
      const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
      for (const q of [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]]) for (const k of [0, 1, 2, 0, 2, 3]) fills.push(...v[q[k]], ...c);
    };
    const BOX = [0.9, 0.9, 0.9, 1], EX = [0.9, 0.9 * 0x77 / 255, 0.9 * 0x77 / 255, 1], EY = [0.9 * 0x77 / 255, 0.9, 0.9 * 0x77 / 255, 1], EZ = [0.9 * 0x77 / 255, 0.9 * 0x77 / 255, 0.9, 1];
    for (const e of this.inSight(cx, cy, cz, renderDistance)) {
      const d = e.ti; if (!d) continue;
      // (CuboidGizmo with its corner's edges in colour, of the box from the structure's corner, its size as turned)
      const size = this.transformedSize(e), p = this.padding(e);
      if (seesBoxes && size[0] >= 1 && size[1] >= 1 && size[2] >= 1) {
        const x0 = e.x + p - cx, y0 = e.y + 1 + p - cy, z0 = e.z + 1 + p - cz, x1 = x0 + size[0], y1 = y0 + size[1], z1 = z0 + size[2];
        const seg = (a: number[], c: number[]) => { segs.push(...a); cols.push(...c); };
        seg([x0, y0, z0, x1, y0, z0], EX); seg([x0, y0, z0, x0, y1, z0], EY); seg([x0, y0, z0, x0, y0, z1], EZ);
        for (const l of [[x1, y0, z0, x1, y1, z0], [x1, y1, z0, x0, y1, z0], [x0, y1, z0, x0, y1, z1], [x0, y1, z1, x0, y0, z1], [x0, y0, z1, x1, y0, z1], [x1, y0, z1, x1, y0, z0], [x0, y1, z1, x1, y1, z1], [x1, y0, z1, x1, y1, z1], [x1, y1, z0, x1, y1, z1]]) seg(l, BOX);
      }
      for (const m of d.errors) {
        cube(m.pos[0] - 0.02 - cx, m.pos[1] - 0.02 - cy, m.pos[2] - 0.02 - cz, m.pos[0] + 1.02 - cx, m.pos[1] + 1.02 - cy, m.pos[2] + 1.02 - cz, [1, 0, 0, 0.375]);
        texts.push({ x: m.pos[0] + 0.5, y: m.pos[1] + 1.2, z: m.pos[2] + 0.5, text: this.plainText(m.text) });
      }
    }
    const now = performance.now();
    for (const [k, h] of this.highlights) {
      if (now > h.until) { this.highlights.delete(k); continue; }
      cube(h.pos[0] - 0.02 - cx, h.pos[1] - 0.02 - cy, h.pos[2] - 0.02 - cz, h.pos[0] + 1.02 - cx, h.pos[1] + 1.02 - cy, h.pos[2] + 1.02 - cz, [0, 1, 0, 0x60 / 255]);
      if (h.text) texts.push({ x: h.pos[0] + 0.5, y: h.pos[1] + 1.2, z: h.pos[2] + 0.5, text: h.text });
    }
    return { segs, cols, fills, texts };
  }
}

/** AABB.clip: whether the line from one point to another goes into the box through one of its faces */
function clips(b: number[], from: P3, to: P3): boolean {
  const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  for (let a = 0; a < 3; a++) {
    const b1 = (a + 1) % 3, c1 = (a + 2) % 3;
    for (const face of d[a] > 1e-7 ? [b[a]] : d[a] < -1e-7 ? [b[a + 3]] : []) {
      const s = (face - from[a]) / d[a], pb = from[b1] + s * d[b1], pc = from[c1] + s * d[c1];
      if (s > 0 && s < 1 && pb > b[b1] - 1e-7 && pb < b[b1 + 3] + 1e-7 && pc > b[c1] - 1e-7 && pc < b[c1 + 3] + 1e-7) return true;
    }
  }
  return false;
}
export type { Ent };
