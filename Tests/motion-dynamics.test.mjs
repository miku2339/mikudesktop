import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as THREE from '../Wallpaper/companion/vendor/three.module.js';
import { createPresence, jointBlend, motionStyle, transitionSeconds } from '../Wallpaper/companion/motion-dynamics.js';

test('idle timing survives changes of display rate, extra pointer frames and a clock reset', () => {
  const slow = createPresence(187);
  const fast = createPresence(187);
  for (let i = 0; i < 3600; ++i) {
    const t = i / 30;
    const frame = { ...slow(t) };
    assert.deepEqual(slow(t), frame);
    assert.deepEqual(fast(t), frame);
    fast(t + 1 / 60);
  }
  assert.deepEqual(slow(0), createPresence(187)(0));
  assert.ok(Object.values(fast(18000)).every(Number.isFinite));
});

test('weight settles on both sides, glances pause and blinks vary in spacing', () => {
  const sample = createPresence(173);
  const starts = [];
  let previous = { ...sample(0) };
  let holds = 0, left = 0, right = 0;
  for (let i = 1; i < 3600; i++) {
    const frame = sample(i / 60);
    assert.ok(Math.abs(frame.shift - previous.shift) < 0.05);
    assert.ok(Math.abs(frame.breath - previous.breath) < 0.04);
    assert.ok(frame.blink >= 0 && frame.blink <= 1);
    if (frame.blink > 0.8 && previous.blink <= 0.8) starts.push(i);
    if (frame.x === previous.x && frame.y === previous.y) holds++;
    if (frame.shift > 0.5) left++;
    if (frame.shift < -0.5) right++;
    previous = { ...frame };
  }
  assert.ok(holds > 2500 && left > 300 && right > 300);
  assert.ok(starts.length > 7);
  assert.ok(new Set(starts.slice(1).map((frame, i) => frame - starts[i])).size > 4);
});

test('emotions and exertion change energy within limits and preserve side preference', () => {
  const happy = motionStyle('happy', 0, 10, { flip: -1 });
  const tired = motionStyle('sleepy', 1, 23, { flip: 1 });
  assert.ok(happy.energy > tired.energy && happy.pace > tired.pace);
  assert.ok(happy.energy <= 1.1 && tired.energy >= 0.8 && happy.pace <= 1.1 && tired.pace >= 0.9);
  assert.ok(happy.sideBias < 0 && tired.sideBias > 0);
});

test('quick grabs stay responsive and larger gestures end progressively at the fingertips', () => {
  assert.ok(transitionSeconds(2, true) < transitionSeconds(0, false));
  assert.ok(transitionSeconds(0.25, false) < transitionSeconds(1.6, false));
  const chain = ['両目', '頭', '左腕', '左ひじ', '左手首'];
  for (const [i, name] of chain.entries()) {
    assert.equal(jointBlend(name, 0), 0);
    assert.equal(jointBlend(name, 1), 1);
    if (i) assert.ok(jointBlend(chain[i - 1], 0.4) > jointBlend(name, 0.4));
  }
});

test('interrupting an arm in motion carries a bounded follow-through and reaches the new target', () => {
  const source = readFileSync(new URL('../Wallpaper/companion/companion.js', import.meta.url), 'utf8');
  const arm = new THREE.Bone();
  arm.name = '右腕';
  const model = new THREE.Object3D();
  model.morphTargetInfluences = [0.4];
  const state = { model, motionSource: null, restPose: new Map([[arm, {}]]) };
  const reducedMotion = { matches: false };
  const harness = vm.createContext({
    THREE, state, arm, reducedMotion, secondaryMotion: null, jointBlend, transitionSeconds,
    smoothstep: t => THREE.MathUtils.smoothstep(t, 0, 1)
  });
  const body = source.slice(source.indexOf('function captureRenderedPose()'), source.indexOf('function rotateBone('));
  vm.runInContext(body + '\ntrailingBones.set(arm, arm.quaternion.clone());', harness);
  harness.updateMotionSource('wave', 0);
  harness.updateMotionSource('wave', 0.03);
  arm.rotation.x = 1;
  harness.updateMotionSource('idle', 0.06);
  const from = state.motionTransition.bones.get(arm);
  assert.ok(from.follow.angleTo(from.quaternion) <= 0.07001);
  arm.rotation.x = 0;
  harness.blendMotionTransition(0.06);
  assert.ok(Math.abs(arm.rotation.x - 1) < 1e-6);
  arm.rotation.x = 0;
  harness.blendMotionTransition(0.07);
  assert.ok(arm.rotation.x > 1 && arm.rotation.x < 1.07);
  arm.rotation.x = 0;
  harness.blendMotionTransition(0.5);
  assert.equal(arm.rotation.x, 0);
  assert.equal(state.motionTransition, null);
  reducedMotion.matches = true;
  harness.updateMotionSource('look', 0.53);
  assert.equal(state.motionTransition, null);
});
