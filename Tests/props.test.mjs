import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from '../Wallpaper/companion/vendor/three.module.js';
import { chooseHandProp, createProps, hatFor, isTeaTime, loadPropModels, normalizeWardrobe, wardrobeHand } from '../Wallpaper/companion/props.js';

test('umbrella only outdoors in rain or snow', () => {
  assert.equal(chooseHandProp({ weather: 'rain', scene: 'shinjuku' }), 'umbrella');
  assert.equal(chooseHandProp({ weather: 'snow', scene: 'ikebukuro' }), 'umbrella');
  assert.equal(chooseHandProp({ weather: 'rain', scene: 'hallway' }), null);
  assert.equal(chooseHandProp({ weather: 'clear', scene: 'shinjuku' }), null);
});

test('Shibuya: an open umbrella at the crossing, closed inside the old station picture', () => {
  assert.equal(chooseHandProp({ weather: 'rain', scene: 'shibuya' }), 'umbrella');
  assert.equal(chooseHandProp({ weather: 'rain', scene: 'shibuya-station' }), 'closedUmbrella');
  assert.equal(chooseHandProp({ weather: 'clear', scene: 'shibuya-station' }), null);
  assert.equal(chooseHandProp({ weather: 'rain', scene: 'room' }), null);
});

test('nothing in her hands while she is busy or asleep', () => {
  assert.equal(chooseHandProp({ weather: 'rain', scene: 'shinjuku', idle: false }), null);
  assert.equal(chooseHandProp({ drinkUntil: 100, now: 10, awake: false }), null);
});

test('timed props while their time lasts', () => {
  assert.equal(chooseHandProp({ drinkUntil: 100, now: 10 }), 'drink');
  assert.equal(chooseHandProp({ drinkUntil: 100, now: 120 }), null);
  assert.equal(chooseHandProp({ leekUntil: 50, drinkUntil: 100, now: 10 }), 'leek');
  assert.equal(chooseHandProp({ cheerUntil: 50, leekUntil: 50, now: 10 }), 'glowsticks');
  assert.equal(chooseHandProp({ fanUntil: 50, now: 10 }), 'fan');
});

test('hats for special days', () => {
  assert.equal(hatFor(['christmas']), 'santa');
  assert.equal(hatFor(['christmasSeason']), 'santa');
  assert.equal(hatFor(['halloweenSeason']), 'witch');
  assert.equal(hatFor(['birthday']), 'party');
  assert.equal(hatFor(['anniversary', 'christmas']), 'party');
  assert.equal(hatFor(['snowMiku']), 'beanie');
  assert.equal(hatFor(['mikuDay']), null);
  assert.equal(hatFor([]), null);
});

test('tea time is mid-afternoon', () => {
  assert.equal(isTeaTime(15), true);
  assert.equal(isTeaTime(14.4), false);
  assert.equal(isTeaTime(16.6), false);
});

test('wardrobe keeps the two slots independent and releases her hands when called', () => {
  assert.deepEqual(normalizeWardrobe(), { hat: 'auto', hand: 'auto' });
  assert.deepEqual(normalizeWardrobe({ hat: 'fan', hand: 'witch' }), { hat: 'auto', hand: 'auto' });
  assert.deepEqual(normalizeWardrobe({ hat: 'beanie', hand: 'closedUmbrella' }), { hat: 'beanie', hand: 'closedUmbrella' });
  assert.deepEqual(normalizeWardrobe({ hat: 'none', hand: 'none' }), { hat: 'none', hand: 'none' });
  const tea = { ownsProp: true, prop: 'drink' };
  assert.equal(wardrobeHand('auto', {}), undefined);
  assert.equal(wardrobeHand('auto', tea), 'drink');
  assert.equal(wardrobeHand('none', tea), null);
  assert.equal(wardrobeHand('fan', tea), 'fan');
  assert.equal(wardrobeHand('fan', { calling: 'putAway' }), null);
});

test('accessory assets load with their authored pivots, colours and independent grips', async () => {
  const assets = await loadPropModels(THREE, url => new Uint8Array(readFileSync(url)).buffer);
  assert.deepEqual(Object.keys(assets).sort(), [
    'beanie', 'canopyDetail', 'closedUmbrella', 'drink', 'fan', 'glowstick', 'leek', 'party', 'santa', 'witch'
  ]);
  const props = createProps(THREE, assets);
  const head = new THREE.Bone();
  for (const [name, root] of Object.entries(assets)) {
    assert.deepEqual(root.scale.toArray(), [1, 1, 1]);
    assert.deepEqual(root.position.toArray(), [0, 0, 0]);
    root.traverse(mesh => {
      if (!mesh.isMesh) return;
      assert.ok(mesh.material.vertexColors && mesh.geometry.getAttribute('color'), name);
      assert.ok(!mesh.material.transparent || !mesh.material.depthWrite, name);
    });
    if (props.hats[name]) {
      props.wearHat(name, head);
      assert.equal(props.ornament.name, name + 'Swing');
      assert.equal(root.parent, head);
      assert.equal(Object.values(props.hats).filter(hat => hat.visible).length, 1);
    }
  }
  props.wearHat(null, head);
  assert.equal(props.ornament, null);
  assert.equal(assets.canopyDetail.parent, props.hand.umbrella.userData.canopyHolder);
  assert.notEqual(props.hand.glowLeft, props.hand.glowRight);
  props.hand.glowLeft.position.x = 2;
  assert.equal(props.hand.glowRight.position.x, 0);
});

test('one missing accessory collection falls back independently', async t => {
  const warning = t.mock.method(console, 'warn', () => {});
  const assets = await loadPropModels(THREE, url => {
    if (url.pathname.endsWith('/handheld.glb')) throw new Error('unavailable');
    return new Uint8Array(readFileSync(url)).buffer;
  });
  assert.equal(warning.mock.callCount(), 1);
  assert.ok(assets.santa && assets.canopyDetail && !assets.drink);
  const props = createProps(THREE, assets);
  assert.equal(props.hats.santa, assets.santa);
  assert.ok(props.hand.drink.children.length > 0);
});
