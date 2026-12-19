const GRAVITY = 18;
const HELD_FREQUENCY = 18;
const FALL_SPEED_LIMIT = 13;
const MAX_THROW_SPEED = 8;
const MAX_DELTA = 0.1;
const EPSILON = 1e-6;

const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));
const smoothstep = value => value * value * (3 - 2 * value);

export function createCarry({ maxHeight = 6 } = {}) {
  const ceiling = Number.isFinite(maxHeight) && maxHeight > 0 ? maxHeight : 6;
  let phase = 'idle';
  let height = 0;
  let velocity = 0;
  let sway = 0;
  let airborne = 0;
  let targetHeight = 0;
  let grabHeight = 0;
  let grabPointerY = 0;
  let lastPointerTime = null;
  let pointerVelocity = 0;
  let lastTime = null;
  let landingElapsed = 0;
  let landingDuration = 0;
  let landingStrength = 0;
  let landingAirborne = 0;
  let landingSway = 0;

  function snapshot(impact = 0) {
    const result = { phase, height, velocity, sway, airborne };
    if (phase === 'landing') {
      const progress = clamp(landingElapsed / landingDuration, 0, 1);
      const loading = progress < 0.29;
      result.landingProgress = progress;
      result.landingDuration = landingDuration;
      result.compression = landingStrength * (loading
        ? smoothstep(progress / 0.29)
        : 1 - smoothstep((progress - 0.29) / 0.71));
    }
    if (impact > 0) result.impact = impact;
    return result;
  }

  function reset() {
    phase = 'idle';
    height = 0;
    velocity = 0;
    sway = 0;
    airborne = 0;
    targetHeight = 0;
    grabHeight = 0;
    grabPointerY = 0;
    lastPointerTime = null;
    pointerVelocity = 0;
    lastTime = null;
    landingElapsed = 0;
    landingDuration = 0;
    landingStrength = 0;
    landingAirborne = 0;
    landingSway = 0;
    return snapshot();
  }

  function followMotion(delta, lift, swing) {
    airborne += (lift - airborne) * (1 - Math.exp(-13 * delta));
    sway += (swing - sway) * (1 - Math.exp(-9 * delta));
  }

  function integrateHeld(delta) {
    const offset = height - targetHeight;
    const change = (velocity + HELD_FREQUENCY * offset) * delta;
    const decay = Math.exp(-HELD_FREQUENCY * delta);
    height = targetHeight + (offset + change) * decay;
    velocity = clamp((velocity - HELD_FREQUENCY * change) * decay, -MAX_THROW_SPEED, MAX_THROW_SPEED);
    height = clamp(height, 0, ceiling);
    if ((height === 0 && velocity < 0) || (height === ceiling && velocity > 0)) velocity = 0;
    pointerVelocity *= Math.exp(-12 * delta);
    followMotion(delta, Math.min(1, height / 0.45), velocity / MAX_THROW_SPEED);
  }

  function integrateFalling(delta) {
    if (velocity > 0) {
      const ceilingSpeedSquared = velocity ** 2 - 2 * GRAVITY * (ceiling - height);
      if (ceilingSpeedSquared >= 0) {
        const timeToCeiling = (velocity - Math.sqrt(ceilingSpeedSquared)) / GRAVITY;
        if (timeToCeiling <= delta) {
          followMotion(timeToCeiling, Math.min(1, ceiling / 0.45), Math.sqrt(ceilingSpeedSquared) / MAX_THROW_SPEED);
          height = ceiling;
          velocity = 0;
          delta -= timeToCeiling;
        }
      }
    }
    // Solve the collision within the frame so impact strength does not depend on frame rate.
    const accelerating = Math.min(delta, Math.max(0, (velocity + FALL_SPEED_LIMIT) / GRAVITY));
    const nextVelocity = velocity - GRAVITY * accelerating;
    const nextHeight = height + 0.5 * (velocity + nextVelocity) * accelerating
      + nextVelocity * (delta - accelerating);
    if (nextHeight > 0) {
      height = nextHeight;
      velocity = nextVelocity;
      // A faster descent needs more clearance to start straightening the legs.
      const landingApproach = 0.45 + 0.1 * Math.max(0, -velocity);
      followMotion(delta, Math.min(1, height / landingApproach), velocity / FALL_SPEED_LIMIT);
      return 0;
    }

    const impactSpeed = Math.min(FALL_SPEED_LIMIT, Math.sqrt(velocity ** 2 + 2 * GRAVITY * height));
    const timeToGround = clamp(impactSpeed < FALL_SPEED_LIMIT
      ? (velocity + impactSpeed) / GRAVITY
      : delta + nextHeight / FALL_SPEED_LIMIT, 0, delta);
    followMotion(timeToGround, 0, -impactSpeed / FALL_SPEED_LIMIT);
    phase = 'landing';
    height = 0;
    velocity = 0;
    landingElapsed = 0;
    landingStrength = impactSpeed / FALL_SPEED_LIMIT;
    landingDuration = 0.18 + 0.38 * Math.sqrt(landingStrength);
    landingAirborne = airborne;
    landingSway = sway;
    integrateLanding(delta - timeToGround);
    return landingStrength;
  }

  function integrateLanding(delta) {
    landingElapsed = Math.min(landingDuration, landingElapsed + delta);
    // Let the airborne pose fade into the first bend of the knees.
    const lift = 1 - smoothstep(clamp(landingElapsed / (0.4 * landingDuration), 0, 1));
    airborne = landingAirborne * Math.exp(-13 * landingElapsed) * lift;
    sway = landingSway * Math.exp(-11 * landingElapsed) * (1 - smoothstep(landingElapsed / landingDuration));
    if (landingElapsed >= landingDuration - EPSILON) {
      phase = 'idle';
      landingElapsed = 0;
      airborne = 0;
      sway = 0;
    }
  }

  function advance(time) {
    if (!Number.isFinite(time) || (lastTime !== null && time < lastTime)) return 0;
    if (lastTime === null) {
      lastTime = time;
      return 0;
    }
    const delta = clamp(time - lastTime, 0, MAX_DELTA);
    lastTime = time;
    if (delta <= 0) return 0;
    if (phase === 'held') integrateHeld(delta);
    else if (phase === 'falling') return integrateFalling(delta);
    else if (phase === 'landing') integrateLanding(delta);
    return 0;
  }

  function begin({ pointerY, time } = {}) {
    if (
      !Number.isFinite(pointerY)
      || !Number.isFinite(time)
      || (lastTime !== null && time < lastTime)
    ) return snapshot();
    advance(time);
    phase = 'held';
    grabHeight = height;
    grabPointerY = pointerY;
    lastPointerTime = time;
    pointerVelocity = 0;
    targetHeight = height;
    velocity = 0;
    landingElapsed = 0;
    lastTime = time;
    return snapshot();
  }

  function move({ pointerY, time } = {}) {
    if (phase !== 'held' || !Number.isFinite(pointerY) || !Number.isFinite(time)) return snapshot();
    if (
      (lastTime !== null && time < lastTime)
      || (lastPointerTime !== null && time < lastPointerTime)
    ) return snapshot();
    advance(time);
    const nextTarget = clamp(grabHeight + pointerY - grabPointerY, 0, ceiling);
    const timeDelta = time - lastPointerTime;
    if (timeDelta > 0) {
      pointerVelocity = clamp((nextTarget - targetHeight) / timeDelta, -MAX_THROW_SPEED, MAX_THROW_SPEED);
    }
    lastPointerTime = time;
    targetHeight = nextTarget;
    return snapshot();
  }

  function release({ time } = {}) {
    if (phase !== 'held' || !Number.isFinite(time) || (lastTime !== null && time < lastTime)) return snapshot();
    advance(time);
    const throwVelocity = clamp(velocity * 0.65 + pointerVelocity * 0.35, -MAX_THROW_SPEED, MAX_THROW_SPEED);
    if (height <= EPSILON && Math.abs(throwVelocity) <= EPSILON && airborne <= 0.01) return reset();
    phase = 'falling';
    velocity = throwVelocity;
    pointerVelocity = 0;
    return snapshot();
  }

  function update({ time, reducedMotion = false } = {}) {
    if (reducedMotion) return reset();
    const impact = advance(time);
    return snapshot(impact);
  }

  function status() {
    return snapshot();
  }

  return { begin, move, release, update, reset, status };
}
