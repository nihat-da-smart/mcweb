// TestCommand: the game's tests run (from a selection of their ids, from the test instance blocks near, looked at or
// nearest, or the ones that failed last), checked in each turn, found, reset and cleared away; a new test laid out; the
// position in a test's structure that is looked at. (Exporting tests is only in the game's development builds.)
import { command, type Cmd } from '../engine';
import { needPlayer } from './core';
import { TestInfo, RetryOptions, trc, type TestDef, type P3, type Comp } from '../../gametests';

const T = (c: Cmd) => c.g.gameTests;
/** TestFinder: the tests chosen by id, and the positions of test instance blocks */
interface Finder { tests: TestDef[]; positions: () => P3[] }
const byPositions = (positions: () => P3[]): Finder => ({ tests: [], positions });
/** TestFinder.Builder.createMultipleCopies */
const copies = <X>(l: X[], n: number): X[] => { const out: X[] = []; for (let i = 0; i < n; i++) out.push(...l); return out; };
const blockPos = (c: Cmd): P3 => [Math.floor(c.src.pos[0]), Math.floor(c.src.pos[1]), Math.floor(c.src.pos[2])];
/** byResourceSelection */
const selection = (c: Cmd): Finder => ({ tests: c.get<string[]>('tests').map((id) => T(c).test(id)).filter((t): t is TestDef => !!t), positions: () => [] });
/** radius, nearest (within 15), allNearby (within 250), lookedAt (from the player's eyes, 250 blocks) */
const radius = (c: Cmd, r: number) => byPositions(() => T(c).findTestBlocks(blockPos(c), r));
const nearest = (c: Cmd) => byPositions(() => { const p = T(c).findNearestTest(blockPos(c), 15); return p ? [p] : []; });
const allNearby = (c: Cmd) => radius(c, 250);
function lookedAt(c: Cmd): Finder {
  return byPositions(() => {
    // (the source's player's camera: a source that is no player has none)
    const pl = c.src.entity?.isPlayer ? c.g.player : null; if (!pl) throw new Error('No player');
    const sp = c.g.spectated, eye: P3 = sp ? [sp.x, sp.y + sp.eyeHeight, sp.z] : [pl.x, pl.y + pl.eyeHeight, pl.z], look = (sp ? c.g.viewOf(sp, 1).look : pl.look()) as P3;
    return T(c).lookedAt(blockPos(c), eye, look);
  });
}
/** failedTests: those that failed in the last runs (the required ones only, when asked) */
const failed = (c: Cmd, onlyRequired: boolean): Finder => ({ tests: T(c).failedTests().filter((t) => !onlyRequired || t.required), positions: () => [] });

/** StructureUtils.getRotationForRotationSteps */
function rotationFor(steps: number): number { if (steps < 0 || steps > 3) throw new Error('rotationSteps must be a value from 0-3. Got value ' + steps); return steps; }
/** verifyStructureExists: a test whose structure is missing is told of and left out */
function structureThere(c: Cmd, structure: string): boolean {
  if (c.g.templates.get(structure)) return true;
  c.src.sendFailure(T(c).text(trc('commands.test.error.structure_not_found', structure)));
  return false;
}
/** toGameTestInfos: a run of the test of each test instance block, where it is (turned as the block is) */
function fromPositions(c: Cmd, retry: RetryOptions, f: Finder): TestInfo[] {
  const t = T(c), out: TestInfo[] = [];
  for (const p of f.positions()) {
    const e = t.instanceAt(...p);
    if (!e) { c.src.sendFailure(c.tr('commands.test.error.test_instance_not_found.position', p[0], p[1], p[2])); continue; }
    const test = t.holder(e);
    if (!test) { c.src.sendFailure(t.text(trc('commands.test.error.non_existant_test', t.testName(e)))); continue; }
    const info = new TestInfo(t, test, t.rotation(e), retry); info.testPos = [...p];
    if (structureThere(c, test.structure)) out.push(info);
  }
  return out;
}
/** toGameTestInfo: a run of each test chosen, turned so many steps (the tests of another dimension: the port has only the one the player is in) */
function fromTests(c: Cmd, retry: RetryOptions, f: Finder, steps: number): TestInfo[] {
  const t = T(c), out: TestInfo[] = [];
  for (const test of f.tests) {
    if (!structureThere(c, test.structure)) continue;
    if (test.dimension !== c.g.dim) { c.src.sendFailure('Could not resolve level for dimension: ' + test.dimension); continue; }
    out.push(new TestInfo(t, test, rotationFor(steps), retry));
  }
  return out;
}
/** run: the tests found, in place or laid out in rows from three blocks south of the player */
function run(c: Cmd, f: Finder, retry: RetryOptions, steps: number, perRow: number): number {
  const t = T(c); t.stop();
  const infos = [...fromPositions(c, retry, f), ...fromTests(c, retry, f, steps)];
  if (!infos.length) { c.ok('commands.test.no_tests', false); return 0; }
  t.forgetFailed();
  c.ok('commands.test.run.running', false, infos.length);
  return t.trackAndStart(c.src, t.newRunner(infos, t.grid(t.testPositionAround(c.src), perRow)));
}
/** reset: each test's structure placed anew */
function reset(c: Cmd, f: Finder): number {
  const t = T(c); t.stop();
  let count = 0;
  for (const i of fromPositions(c, RetryOptions.none(), f)) { t.resetTest(i.instance(), (m) => c.src.sendSystem(m)); count++; }
  if (!count) throw c.fail('commands.test.clear.error.no_tests');
  c.ok('commands.test.reset.success', true, count);
  return count;
}
/** clear: each test's space cleared, its barriers and its block gone */
function clear(c: Cmd, f: Finder): number {
  const t = T(c); t.stop();
  const found = f.positions().map((p) => t.instanceAt(...p)).filter((e): e is NonNullable<typeof e> => !!e);
  for (const e of found) { const [lo, hi] = t.testBox(e); t.clearSpace(lo, hi); t.removeBarriers(e); c.g.sim.destroyBlock(e.x, e.y, e.z, false); }
  if (!found.length) throw c.fail('commands.test.clear.error.no_tests');
  c.ok('commands.test.clear.success', true, found.length);
  return found.length;
}
/** verify: each test a hundred times in each turn, a batch for each turn, ten to a row, stopping at the first failure */
function verify(c: Cmd, f: Finder): number {
  const t = T(c); t.stop();
  const infos = [...fromPositions(c, RetryOptions.none(), f), ...fromTests(c, RetryOptions.none(), f, 0)];
  t.forgetFailed();
  return t.trackAndStart(c.src, t.verifyRunner(infos, t.testPositionAround(c.src)));
}
/** locate: where each test instance block of the tests is (a click puts a teleport in front of it into the chat line), and how far */
function locate(c: Cmd, f: Finder): number {
  const t = T(c), g = c.g, here = blockPos(c), dims = new Set<string>();
  c.src.sendSystem(c.tr('commands.test.locate.started'));
  // (findSelectedTestPositionsAcrossDimensions: the test instance blocks of the chosen tests within 250 blocks)
  const chosen = new Set(f.tests.map((x) => x.id)), seen = new Set<string>(), all: P3[] = [];
  const selected = chosen.size ? t.findTestBlocks(here, 250).filter((p) => { const e = t.instanceAt(...p); return !!e && chosen.has(t.data(e).test ?? ''); }) : [];
  for (const p of [...f.positions(), ...selected]) { const k = p.join(','); if (!seen.has(k)) { seen.add(k); all.push(p); } }
  let n = 0;
  for (const p of all) {
    const e = t.instanceAt(...p); if (!e) continue;
    dims.add(g.dim);
    // (Rotation.rotate(Direction.NORTH): three blocks out that way, facing back at it)
    const r = t.rotation(e), off = [[0, -3], [3, 0], [0, 3], [-3, 0]][r], yRot = [0, 90, 180, 270][r];
    const cmd = `/execute in ${g.dim} run tp @s ${p[0] + off[0]} ${p[1]} ${p[2] + off[1]} ${yRot} 0`;
    const dx = here[0] - p[0], dz = here[2] - p[2], dist = String(Math.floor(Math.fround(Math.sqrt(dx * dx + dz * dz))));
    const where: Comp = { translate: 'chat.square_brackets', with: [{ translate: 'chat.coordinates', with: [p[0], p[1], p[2]], extra: [' ->[' + g.dim.slice(g.dim.indexOf(':') + 1) + ']'] }], color: 'green', click_event: { action: 'suggest_command', command: cmd }, hover_event: { action: 'show_text', value: trc('chat.coordinates.tooltip') } };
    c.src.sendSuccess(() => t.text(trc('commands.test.locate.found', where, dist)), false);
    n++;
  }
  if (!n) throw c.fail('commands.test.error.no_test_instances');
  t.outputPlayerCoordinates(c.src, dims);
  c.ok('commands.test.locate.done', true, n);
  return n;
}
/** showPos: the block looked at (within ten blocks) relative to the structure of the test that has it, shown for ten seconds */
function showPos(c: Cmd, name: string): number {
  needPlayer(c);
  const g = c.g, t = T(c), p = g.player, eye: P3 = [p.x, p.y + p.eyeHeight, p.z], look = p.look();
  const hit = g.clip(eye[0], eye[1], eye[2], look[0], look[1], look[2], 10);
  const target: P3 = hit ? [hit.x, hit.y, hit.z] : [Math.floor(eye[0] + look[0] * 10), Math.floor(eye[1] + look[1] * 10), Math.floor(eye[2] + look[2] * 10)];
  const at = t.findTestContaining(target, 15) ?? t.findTestContaining(target, 250);
  if (!at) throw c.fail('commands.test.error.no_test_containing_pos', target[0], target[1], target[2]);
  const e = t.instanceAt(...at); if (!e) throw c.fail('commands.test.error.test_instance_not_found');
  const sp = t.structurePos(e), rel: P3 = [target[0] - sp[0], target[1] - sp[1], target[2] - sp[2]];
  const coords: Comp = { translate: 'commands.test.coordinates', with: rel, bold: true, color: 'green', hover_event: { action: 'show_text', value: trc('commands.test.coordinates.copy') }, click_event: { action: 'copy_to_clipboard', value: `final BlockPos ${name} = new BlockPos(${rel.join(', ')});` } };
  c.src.sendSuccess(() => t.text(trc('commands.test.relative_position', t.plainText(t.testName(e)), coords)), false);
  t.highlight(target, rel);
  return 1;
}
/** createNewEmptyTest with a floor of bedrock under its structure */
function create(c: Cmd, w: number, h: number, d: number): number {
  if (w > 48 || h > 48 || d > 48) throw c.fail('commands.test.error.too_large', 48);
  const t = T(c), g = c.g, id = c.get<string>('id');
  const e = t.createNewEmptyTest(id, t.testPositionAround(c.src), [w, h, d]);
  if (!e) return 0;
  const sp = t.structurePos(e), bedrock = g.blocks.id('bedrock');
  for (let x = Math.min(0, w - 1); x <= Math.max(0, w - 1); x++) for (let z = Math.min(0, d - 1); z <= Math.max(0, d - 1); z++) g.sim.setBlock(sp[0] + x, sp[1], sp[2] + z, bedrock, 3);
  c.src.sendSuccess(() => t.text(trc('commands.test.create.success', t.testName(e))), true);
  return 1;
}

// the retry options and, for chosen tests, the turn and the tests to a row (runWithRetryOptions, runWithRetryOptionsAndBuildInfo)
function withRetry(path: string, finder: (c: Cmd) => Finder, buildInfo: boolean) {
  const retry = (c: Cmd) => new RetryOptions(c.get<number>('numberOfTimes'), c.has('untilFailed') ? c.get<boolean>('untilFailed') : false);
  command(path, (c) => run(c, finder(c), RetryOptions.none(), 0, 8));
  command(path + ' numberOfTimes', (c) => run(c, finder(c), retry(c), 0, 8));
  command(path + ' numberOfTimes untilFailed', (c) => run(c, finder(c), retry(c), 0, 8));
  if (!buildInfo) return;
  command(path + ' numberOfTimes untilFailed rotationSteps', (c) => run(c, finder(c), retry(c), c.get<number>('rotationSteps'), 8));
  command(path + ' numberOfTimes untilFailed rotationSteps testsPerRow', (c) => run(c, finder(c), retry(c), c.get<number>('rotationSteps'), c.get<number>('testsPerRow')));
}
withRetry('test run tests', selection, true);
withRetry('test runthese', allNearby, false);
withRetry('test runclosest', nearest, false);
withRetry('test runthat', lookedAt, false);
withRetry('test runfailed', (c) => failed(c, false), true);
withRetry('test runfailed onlyRequiredTests', (c) => failed(c, c.get<boolean>('onlyRequiredTests')), true);
command('test runmultiple tests', (c) => run(c, selection(c), RetryOptions.none(), 0, 8));
command('test runmultiple tests amount', (c) => { const f = selection(c), n = c.get<number>('amount'), pos = f.positions; return run(c, { tests: copies(f.tests, n), positions: () => copies(pos(), n) }, RetryOptions.none(), 0, 8); });
command('test verify tests', (c) => verify(c, selection(c)));
command('test locate tests', (c) => locate(c, selection(c)));
command('test resetclosest', (c) => reset(c, nearest(c)));
command('test resetthese', (c) => reset(c, allNearby(c)));
command('test resetthat', (c) => reset(c, lookedAt(c)));
command('test clearthat', (c) => clear(c, lookedAt(c)));
command('test clearthese', (c) => clear(c, allNearby(c)));
command('test clearall', (c) => clear(c, radius(c, 250)));
command('test clearall radius', (c) => clear(c, radius(c, Math.min(Math.max(c.get<number>('radius'), 0), 1024))));
command('test stop', (c) => T(c).stop());
command('test pos', (c) => showPos(c, 'pos'));
command('test pos var', (c) => showPos(c, c.get<string>('var')));
command('test create id', (c) => create(c, 5, 5, 5));
command('test create id width', (c) => { const w = c.get<number>('width'); return create(c, w, w, w); });
command('test create id width height depth', (c) => create(c, c.get<number>('width'), c.get<number>('height'), c.get<number>('depth')));
