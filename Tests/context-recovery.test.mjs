import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { claimContextReload, createContextRecovery } from '../Wallpaper/companion/context-recovery.js';

function harness(options = {}) {
  const calls = [];
  const recovery = createContextRecovery({
    fallback: () => calls.push('portrait'),
    restore: () => calls.push('restore'),
    reload: () => calls.push('reload'),
    claimReload: () => true,
    report: what => calls.push(what),
    wait: 100,
    ...options
  });
  return { calls, recovery };
}

test('loss shows the portrait immediately and repeated GPU checks do not restart its deadline', () => {
  const { calls, recovery } = harness();
  recovery.lose();
  assert.deepEqual(calls, ['portrait', 'contextLost']);
  recovery.check(0, true);
  recovery.lose();
  recovery.check(99, true);
  assert.equal(calls.includes('restore'), false);
  recovery.check(100, true);
  assert.equal(calls.filter(call => call === 'restore').length, 1);
});

test('hidden or power-paused time never triggers restoration or reload', () => {
  const { calls, recovery } = harness();
  recovery.lose();
  recovery.check(0, true);
  recovery.check(50, false);
  recovery.check(10000, false);
  recovery.check(10001, true);
  recovery.check(10100, true);
  assert.equal(calls.includes('restore'), false);
  recovery.check(10101, true);
  assert.equal(calls.at(-1), 'restore');
  recovery.check(10102, false);
  recovery.check(99999, true);
  assert.equal(calls.includes('reload'), false);
});

test('failed restoration gets one delayed page rebuild and then stops', () => {
  const { calls, recovery } = harness();
  recovery.lose();
  recovery.check(0, true);
  recovery.check(100, true);
  recovery.check(199, true);
  assert.equal(calls.includes('reload'), false);
  recovery.check(200, true);
  recovery.check(300, true);
  recovery.check(10000, true);
  assert.equal(calls.filter(call => call === 'restore').length, 1);
  assert.equal(calls.filter(call => call === 'reload').length, 1);
});

test('storage guard survives page rebuilds and a continuing GPU failure keeps the portrait', () => {
  const entries = new Map();
  const storage = { getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value) };
  const claimReload = () => claimContextReload(storage, 'character=tda-v4x');
  for (const expectedReloads of [1, 0]) {
    const { calls, recovery } = harness({ claimReload });
    recovery.lose();
    recovery.check(0, true);
    recovery.check(100, true);
    recovery.check(200, true);
    assert.equal(calls.filter(call => call === 'reload').length, expectedReloads);
    assert.equal(calls[0], 'portrait');
  }
});

test('blocked storage fails closed instead of causing an unbounded reload loop', () => {
  assert.equal(claimContextReload({ getItem() { throw new Error('blocked'); } }, 'key'), false);
  assert.equal(claimContextReload({ getItem: () => null, setItem() { throw new Error('blocked'); } }, 'key'), false);
});

test('a later independent loss can rebuild after the five-minute reload cooldown', () => {
  const entries = new Map();
  const storage = { getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value) };
  assert.equal(claimContextReload(storage, 'key', 1000), true);
  assert.equal(claimContextReload(storage, 'key', 300999), false);
  assert.equal(claimContextReload(storage, 'key', 301000), true);
});

test('restoration cancels pending retries without rebuilding the page or choosing another model', () => {
  const { calls, recovery } = harness();
  recovery.lose();
  recovery.check(0, true);
  recovery.check(100, true);
  assert.equal(recovery.restored(), true);
  assert.equal(recovery.restored(), false);
  recovery.check(10000, true);
  assert.equal(calls.includes('reload'), false);
  assert.equal(calls.at(-1), 'contextRestored');
});

test('a restoration extension error still reaches the bounded rebuild', () => {
  const { calls, recovery } = harness({ restore() { throw new Error('GPU unavailable'); } });
  recovery.lose();
  recovery.check(0, true);
  recovery.check(100, true);
  assert.equal(calls.at(-1), 'contextRestoreFailed');
  recovery.check(200, true);
  assert.equal(calls.at(-1), 'reload');
});

test('native page loss keeps its fallback until the renderer has restored GPU resources', async () => {
  const source = readFileSync(new URL('../Wallpaper/companion/companion.js', import.meta.url), 'utf8');
  const handlers = new Map();
  const classes = new Set(['webgl-ready']);
  const state = { contextLost: false, error: null, ready: true, model: {} };
  let gpuLost = true;
  let draws = 0;
  let starts = 0;
  const context = {
    createContextRecovery, claimContextReload, state,
    renderer: { getContext: () => ({ isContextLost: () => gpuLost, getExtension() {} }) },
    contextRestoreExtension: null,
    document: { body: { classList: { remove: name => classes.delete(name) } } },
    canvas: { addEventListener: (name, handler) => handlers.set(name, handler) },
    window: { location: { reload() { assert.fail('a restored context must not reload'); } } },
    finishPointer() {}, endHover() {}, carry: { reset() {} }, stopLoop() {}, postNative() {},
    performance: { now: () => 0 }, queueMicrotask,
    renderState() { assert.equal(gpuLost, false); draws += 1; state.mode = 'webgl-mmd'; state.error = null; classes.add('webgl-ready'); },
    startLoop() { starts += 1; }
  };
  vm.runInNewContext(source.slice(source.indexOf('const contextRecovery ='), source.indexOf("canvas.addEventListener('pointerdown'")), context);
  let prevented = false;
  handlers.get('webglcontextlost')({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(state.contextLost, true);
  assert.equal(state.ready, false);
  assert.equal(state.mode, 'fallback');
  assert.equal(classes.has('webgl-ready'), false);
  handlers.get('webglcontextrestored')();
  // Three.js receives the same event after the application handler.
  gpuLost = false;
  assert.equal(draws, 0);
  await new Promise(resolve => queueMicrotask(resolve));
  assert.equal(state.contextLost, false);
  assert.equal(state.error, null);
  assert.equal(draws, 1);
  assert.equal(starts, 1);
  assert.equal(classes.has('webgl-ready'), true);
});
