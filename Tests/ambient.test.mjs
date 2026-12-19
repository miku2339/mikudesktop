import test from 'node:test';
import assert from 'node:assert/strict';
import { createAmbient } from '../Wallpaper/companion/ambient.js';

function makeCanvas(t) {
  globalThis.window = { innerWidth: 600, innerHeight: 400, devicePixelRatio: 2 };
  t.after(() => { delete globalThis.window; });
  let transform = [1, 0, 0, 1, 0, 0];
  const clears = [];
  const context = {
    setTransform(...matrix) { transform = matrix; },
    clearRect(x, y, width, height) {
      clears.push([x, y, width * transform[0], height * transform[3]]);
    }
  };
  const canvas = { getContext: () => context };
  const ambient = createAmbient(canvas);
  ambient.resize();
  return {
    ambient,
    canvas,
    clears,
    resetTransform() { context.setTransform(1, 0, 0, 1, 0, 0); }
  };
}

test('ambient restores the backing scale before rendering after a canvas reset', t => {
  const { ambient, canvas, clears, resetTransform } = makeCanvas(t);
  assert.deepEqual([canvas.width, canvas.height], [900, 600]);
  resetTransform();
  ambient.update(0, { sceneWeights: {} });
  assert.deepEqual(clears, [[0, 0, 900, 600]]);
});

test('disabling ambient clears the entire backing canvas after a reset', t => {
  const { ambient, clears, resetTransform } = makeCanvas(t);
  resetTransform();
  ambient.setEnabled(false);
  assert.deepEqual(clears, [[0, 0, 900, 600]]);
});
