import { mulberry32 } from './variety.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const ease = value => {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
};
const vitality = { happy: 1, excited: 1, curious: 0.45, shy: -0.35, sleepy: -1, sad: -0.7 };

export function motionStyle(emotion, fatigue, hour, variant = {}) {
  const rest = hour >= 23 || hour < 7 ? 0.4 : 0;
  const drive = (vitality[emotion] ?? 0) - clamp(fatigue, 0, 1) - rest;
  return {
    pace: clamp(1 + drive * 0.075, 0.9, 1.1),
    energy: clamp(1 + drive * 0.11 + ((variant.amplitude ?? 1) - 1) * 0.22, 0.8, 1.1),
    sideBias: (variant.flip === -1 ? -1 : 1) * clamp(0.58 + (variant.speed ?? 1) - 1, 0.3, 1)
  };
}

// Each channel picks its next target only at a boundary. Sampling an extra frame
// (a pointer event, for example) cannot change the timing of the next blink.
export function createPresence(seed) {
  let time = -1;
  let breathing, blinking, looking, leaning;
  let breath, blink, glance, stance;
  const frame = {};
  function reset(t) {
    const random = mulberry32(seed);
    breathing = mulberry32(random() * 0x100000000);
    blinking = mulberry32(random() * 0x100000000);
    looking = mulberry32(random() * 0x100000000);
    leaning = mulberry32(random() * 0x100000000);
    breath = { end: t };
    blink = { at: t + 1.3 + blinking() * 2.8 };
    glance = { end: t, x: 0, y: 0 };
    stance = { end: t, side: 0 };
  }
  function sample(t, pace = 1) {
    if (time < 0 || t < time || t - time > 15) reset(t);
    time = t;
    while (t >= breath.end) {
      const start = breath.end;
      const duration = (4.2 + breathing() * 2) / pace;
      breath = { start, end: start + duration, peak: start + duration * (0.36 + breathing() * 0.09) };
    }
    const inhale = (t - breath.start) / (breath.peak - breath.start);
    const exhale = (t - breath.peak) / (breath.end - breath.peak);
    frame.breath = 2 * (inhale < 1 ? ease(inhale) : 1 - ease(exhale)) - 1;
    while (t >= blink.at + 0.58) {
      blink = { at: blink.at + 2.5 + blinking() * 3.8, double: blinking() < 0.15 };
    }
    const age = t - blink.at;
    frame.blink = ease(age / 0.073) * (1 - ease((age - 0.09) / 0.126));
    if (blink.double && age > 0.3) frame.blink = 0.7 * ease((age - 0.3) / 0.075) * (1 - ease((age - 0.39) / 0.12));
    while (t >= glance.end) {
      const start = glance.end;
      const forward = looking() < 0.33;
      glance = {
        start, end: start + 1.6 + looking() * 3.1, fromX: glance.x, fromY: glance.y,
        x: forward ? 0 : looking() * 2 - 1, y: forward ? 0 : looking() - 0.45
      };
    }
    const look = ease((t - glance.start) / 0.14);
    frame.x = glance.fromX + (glance.x - glance.fromX) * look;
    frame.y = glance.fromY + (glance.y - glance.fromY) * look;
    while (t >= stance.end) {
      const start = stance.end;
      const sign = stance.side ? -Math.sign(stance.side) : (leaning() < 0.5 ? -1 : 1);
      stance = {
        start, end: start + (4.7 + leaning() * 4.2) / pace,
        duration: (1.15 + leaning() * 0.8) / pace, from: stance.side, side: sign * (0.54 + leaning() * 0.46)
      };
    }
    frame.shift = stance.from + (stance.side - stance.from) * ease((t - stance.start) / stance.duration);
    return frame;
  }
  return sample;
}

export function transitionSeconds(angle, direct) {
  return direct ? 0.115 : 0.15 + 0.23 * ease(angle / 1.65);
}

export function jointBlend(name, progress) {
  if (name === '両目') return ease(progress / 0.45);
  if (name === '首' || name === '頭' || name.endsWith('肩')) return ease(progress / 0.78);
  if (name.endsWith('腕')) return ease(progress / 0.86);
  if (name.endsWith('ひじ')) return ease((progress - 0.035) / 0.9);
  if (name.endsWith('手首') || name.includes('指')) return ease((progress - 0.08) / 0.92);
  return ease(progress);
}
