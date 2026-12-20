import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';

import { applyMouthEdges } from '../Wallpaper/companion/face-materials.js';
import { Parser } from '../Wallpaper/companion/vendor/libs/mmdparser.module.js';

const source = fs.readFileSync(new URL('../Wallpaper/companion/model-loader.js', import.meta.url), 'utf8')
  .replace(/^import .*;\n/gm, '')
  .replace('export async function loadCompanionModel', 'async function loadCompanionModel');

function loadSelection(character, bytes, options = {}) {
  class LoadingManager {
    itemStart() {}
    itemEnd() { this.onLoad(); }
  }
  class MMDLoader {
    meshBuilder = { build: data => ({ data, userData: {} }) };
  }
  const bindings = {
    THREE: { LoadingManager },
    applyMouthEdges,
    MMDLoader,
    MMDParser: { Parser },
    globalThis: { crypto: webcrypto },
    applyFaceStyle: (model, options) => { model.faceStyle = options; },
    window: { location: { search: `?character=${character}` } },
    fetch: options.fetch ?? (async () => ({
      ok: true,
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    }))
  };
  const load = Function(...Object.keys(bindings), `${source}\nreturn loadCompanionModel;`)(...Object.values(bindings));
  return load();
}

const v4xPath = process.env.MIKU_V4X_TEST_MODEL_PATH;
test('only the exact author-original PMX shares the built-in V4X profile when imported', { skip: !v4xPath }, async () => {
  const original = fs.readFileSync(v4xPath);
  const changed = Buffer.concat([original, Buffer.from([0])]);
  const [{ model: builtIn }, imported, { model: other }] = await Promise.all([
    loadSelection('tda-v4x', original),
    loadSelection('custom', original),
    loadSelection('custom', changed)
  ]);

  assert.equal(builtIn.userData.isTdaV4X, true);
  assert.equal(builtIn.userData.hasTdaHead, true);
  assert.equal(imported.url, '../assets/companion-model/custom/miku.pmx');
  assert.equal(imported.model.userData.isTdaV4X, true);
  assert.equal(imported.model.userData.hasTdaHead, true);
  assert.deepEqual(imported.model.faceStyle, { lowerFaceLift: 0.6 });
  assert.deepEqual(imported.model.data.textures, builtIn.data.textures);
  assert.deepEqual(imported.model.data.materials, builtIn.data.materials);
  assert.equal(other.data.metadata.modelName, builtIn.data.metadata.modelName);
  assert.equal(other.userData.isTdaV4X, undefined);
  assert.equal(other.userData.hasTdaHead, false);
  assert.equal(other.faceStyle, undefined);
  assert.equal(other.data.materials.length + 1, builtIn.data.materials.length);
  assert.equal(builtIn.data.materials.at(-1).name, 'face00');
  assert.equal(builtIn.data.materials.at(-1).flag & 0x10, 0);
  assert.notDeepEqual(other.data.materials, builtIn.data.materials);
});

test('no model uses the portrait without requesting model assets', async () => {
  const requests = [];
  const result = await loadSelection('none', null, { fetch: async url => requests.push(url) });
  assert.equal(result, null);
  assert.deepEqual(requests, []);
});

test('only an explicit selection requests the private PMD, never the old bundled file', async () => {
  for (const selection of ['tda-v4x', 'tda', 'custom', 'animasa', 'unknown']) {
    const requests = [];
    const result = await loadSelection(selection, null, {
      fetch: async url => {
        requests.push(url);
        return { status: url.endsWith('.pmd') ? 403 : 404 };
      }
    });
    assert.equal(result, null);
    assert.deepEqual(requests.filter(url => url.endsWith('.pmd')), selection === 'animasa'
      ? ['../assets/companion-model/animasa/miku_v2.pmd'] : []);
    assert.ok(requests.includes('../assets/companion-model/tda-v4x/miku.pmx'));
  }
});

test('missing PMD or invalid custom PMX recovers with the approved V4X', { skip: !v4xPath }, async () => {
  const bytes = fs.readFileSync(v4xPath);
  for (const selection of ['animasa', 'custom']) {
    const result = await loadSelection(selection, null, {
      fetch: async url => {
        if (url.endsWith('.pmd')) return { status: 403 };
        if (url.includes('/custom/')) return { ok: true, arrayBuffer: async () => new ArrayBuffer(0) };
        return { ok: true, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
      }
    });
    assert.equal(result.url, '../assets/companion-model/tda-v4x/miku.pmx');
    assert.equal(result.model.userData.isTdaV4X, true);
  }
});
