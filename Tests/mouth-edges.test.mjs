import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { applyMouthEdges } from '../Wallpaper/companion/face-materials.js';
import { Parser } from '../Wallpaper/companion/vendor/libs/mmdparser.module.js';

test('Animasa mouth corners stay unlined without losing the skin outline or changing morph targets', { skip: !process.env.MIKU_ANIMASA_TEST_MODEL_PATH }, () => {
  const file = process.env.MIKU_ANIMASA_TEST_MODEL_PATH;
  const bytes = readFileSync(file);
  const data = new Parser().parsePmd(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), true);
  const faces = new Set(data.faces);
  const morphs = structuredClone(data.morphs);
  const originalCount = data.materials.length;
  const skin = data.materials[2];
  const skinCount = skin.faceCount;
  applyMouthEdges(data);
  assert.equal(data.metadata.materialCount, originalCount + 1);
  assert.equal(data.materials.length, data.metadata.materialCount);
  assert.equal(data.faces.length, data.metadata.faceCount);
  assert.equal(data.materials.reduce((n, material) => n + material.faceCount, 0), data.faces.length);
  assert.deepEqual(new Set(data.faces), faces);
  assert.deepEqual(data.morphs, morphs);
  assert.equal(skin.edgeFlag, 1);
  assert.equal(skin.faceCount, skinCount - 20);
  assert.deepEqual(data.materials.at(-1), { ...skin, edgeFlag: 0, faceCount: 20 });
  const corners = new Set();
  for (const face of data.faces.slice(-20)) {
    const marked = face.indices.filter(index => data.vertices[index].edgeFlag === 1);
    assert.ok(marked.length);
    for (const index of marked) {
      const [x, y] = data.vertices[index].position;
      assert.ok(Math.abs(x) < 0.16 && Math.abs(y - 17.06) < 0.01);
      corners.add(index);
    }
  }
  assert.equal(corners.size, 8);
});

for (const [name, path] of [
  ['V4X', process.env.MIKU_V4X_TEST_MODEL_PATH],
  ['classic Tda', new URL('../Wallpaper/assets/companion-model/tda/miku.pmx', import.meta.url)]
]) {
  test(`${name} suppresses both lip corners while retaining the centre, jaw and material indices`, { skip: !path || !existsSync(path) }, () => {
    const bytes = readFileSync(path);
    const data = new Parser().parsePmx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), true);
    const materials = structuredClone(data.materials);
    const originalFaces = new Set(data.faces);
    applyMouthEdges(data);
    const skin = materials.find(material => material.name === 'face00');
    const patch = data.materials.at(-1);
    assert.equal(data.metadata.materialCount, materials.length + 1);
    assert.equal(data.materials.length, data.metadata.materialCount);
    assert.deepEqual(patch, { ...skin, flag: skin.flag & ~0x10, edgeSize: 0, faceCount: 144 });
    skin.faceCount -= patch.faceCount;
    assert.deepEqual(data.materials.slice(0, -1), materials);
    assert.equal(data.faces.length, data.metadata.faceCount);
    assert.ok(data.faces.every(face => originalFaces.delete(face)));
    assert.equal(originalFaces.size, 0);
    const xs = data.faces.slice(-patch.faceCount).map(face => face.indices.map(index => data.vertices[index].position[0]));
    for (const side of [-1, 1]) {
      assert.equal(xs.filter(points => points.every(x => x * side > 0.025 && x * side < 0.3)).length, 72);
    }
  });
}
