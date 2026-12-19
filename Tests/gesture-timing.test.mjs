import assert from 'node:assert/strict';
import test from 'node:test';

import { createGestures } from '../Wallpaper/companion/gestures.js';

const easeBetween = (progress, start, end) => {
  const x = Math.min(1, Math.max(0, (progress - start) / (end - start)));
  return x * x * (3 - 2 * x);
};

function sample(action, progress, variant = {}, elapsed = 2) {
  const bones = {};
  const offsets = {};
  const morphs = {};
  const twists = {};
  const record = target => (name, ...values) => {
    const previous = target[name] ?? values.map(() => 0);
    target[name] = values.map((value, axis) => value + previous[axis]);
  };
  let lift = 0;
  let turn = 0;
  let smile = 0.12;
  const gestures = createGestures({
    rotateBone: record(bones),
    offsetBone: record(offsets),
    twistBone: (name, child, value) => record(twists)(name, value),
    setMorph: (name, value) => { morphs[name] = value; },
    setSmile: value => { smile = value; },
    scaleMorph: (name, value) => { morphs[name] = value - 1; },
    blinkAmount: () => 0,
    easeBetween,
    envelope: p => easeBetween(p, 0, 0.18) * (1 - easeBetween(p, 0.82, 1)),
    symbol: () => {},
    say: () => {},
    setTurnOffset: value => { turn = value; },
    lift: value => { lift = Math.max(lift, value); }
  });
  gestures[action](progress, elapsed, { motionElapsed: progress * 3.2, ...variant });
  return {
    bones, offsets, twists, morphs, lift, turn, smile,
    values: [
      ...Object.values(bones).flat(), ...Object.values(offsets).flat(), ...Object.values(twists).flat(),
      ...Object.values(morphs), lift, turn, smile - 0.12
    ]
  };
}

const cases = {
  dance: [{ style: 'sway' }, { style: 'twirl' }, { style: 'idol' }],
  idolPose: [{}],
  think: [{ style: 'plain' }, { style: 'idea' }],
  tidyHair: [{}],
  yawn: [{}],
  doze: [{}],
  sneeze: [{}],
  cheer: [{}],
  excited: [{ spot: 'chin' }, { spot: 'gasp' }],
  bored: [{}],
  shiver: [{}],
  skyLook: [{ style: 'snow' }, { style: 'rain' }],
  startle: [{}],
  bow: [{}],
  shakeHead: [{}],
  laugh: [{}],
  clap: [{}],
  shy: [{}],
  sad: [{ tears: true }, { tears: false }],
  pout: [{}],
  surprised: [{}]
};

test('all 21 shared gestures settle to the base pose for their variants and both sides', () => {
  for (const [action, variants] of Object.entries(cases)) {
    for (const variant of variants) {
      for (const side of ['左', '右']) {
        const flip = side === '左' ? 1 : -1;
        const options = { ...variant, side, flip, speed: 1.12, motionStyle: { pace: 1.1, energy: 1.1, sideBias: flip } };
        for (let index = 0; index <= 100; index++) {
          const { values } = sample(action, index / 100, options);
          assert.ok(values.every(Number.isFinite), `${action} ${side} ${index}% has a non-finite value`);
          if (index === 0 || index === 100) {
            assert.ok(values.every(value => Math.abs(value) < 1e-9), `${action} ${side} ${index}% has a residual pose`);
          }
        }
      }
    }
  }
});

test('the rain gesture leads with eyes, then head and neck, then shoulder, arm, wrist and fingers', () => {
  const channels = ['両目', '頭', '首', '右肩', '右腕', '右手首', '右中指１'];
  const onset = name => {
    for (let index = 0; index <= 1000; index++) {
      const pose = sample('skyLook', index / 1000);
      if (pose.bones[name]?.some(value => Math.abs(value) > 1e-6)) return index;
    }
    assert.fail(`Missing motion for ${name}`);
  };
  const times = channels.map(onset);
  assert.ok(times.every((value, index) => index === 0 || value > times[index - 1]), times.join(', '));
  const { bones, twists } = sample('skyLook', 0.5);
  assert.deepEqual(bones['右手首'], [-0.596, 0, -0.292]);
  assert.deepEqual(twists['右ひじ'], [1.303]);
});

test('action-local timing is independent of the desktop clock and supports different pace', () => {
  for (const action of ['dance', 'clap', 'laugh', 'bored']) {
    const variant = { motionElapsed: 1.27, motionStyle: { pace: 0.9, energy: 0.95, sideBias: 0 } };
    const first = sample(action, 0.5, variant, 1);
    assert.deepEqual(first, sample(action, 0.5, variant, 1000), action);
    const faster = { ...variant, motionStyle: { ...variant.motionStyle, pace: 1.1 } };
    assert.notDeepEqual(first, sample(action, 0.5, faster, 1000), action);
  }
});

test('clap alternates intervals while both palms still reach the same calibrated strike', () => {
  const arm = fraction => sample('clap', 0.5, { motionElapsed: fraction / 2.6 }).bones['左腕'][1];
  const close = start => {
    let hit = start;
    for (let step = 1; step <= 1000; step++) {
      const fraction = start + step / 1000;
      if (arm(fraction) < arm(hit)) hit = fraction;
    }
    return hit;
  };
  const first = close(0);
  const second = close(1);
  const third = close(2);
  assert.equal(first, 0.5);
  assert.ok(second - first > 1.06);
  assert.ok(third - second < 0.94);
  assert.ok(Math.abs(arm(second) - arm(first)) < 1e-5);
  assert.ok(Math.abs(arm(third) - arm(first)) < 1e-5);
  assert.ok(arm(first) < arm(0) - 0.1);
});

test('hop anticipation and landing bend the knee while the second hop is smaller', () => {
  const prepare = sample('cheer', 0.28);
  const first = sample('cheer', 0.382);
  const land = sample('cheer', 0.49);
  const second = sample('cheer', 0.6225);
  assert.ok(prepare.bones['左ひざ'][0] > 0 && prepare.lift === 0);
  assert.ok(land.bones['左ひざ'][0] > 0 && land.lift === 0);
  assert.ok(first.lift > second.lift && second.lift > 0);
});

test('a side preference delays arrival without changing the two-handed gasp pose', () => {
  const lead = sideBias => ({ motionStyle: { pace: 1, energy: 1, sideBias } });
  const left = sample('surprised', 0.09, lead(1));
  const right = sample('surprised', 0.09, lead(-1));
  assert.ok(Math.abs(left.bones['左腕'][1]) > Math.abs(left.bones['右腕'][1]));
  assert.ok(Math.abs(right.bones['右腕'][1]) > Math.abs(right.bones['左腕'][1]));
  assert.deepEqual(sample('surprised', 0.5, lead(1)), sample('surprised', 0.5, lead(-1)));
});
