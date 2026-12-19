// Extra idle actions, reactions and micro-expressions.
//
// Everything here is layered on top of the base pose through a small API that the
// character page passes in (bone rotations, morphs, speech, little floating symbols),
// so these stay independent of how the page is wired up.
//
// Bone axes (three.js MMD, model facing the camera): for the left arm +z raises it,
// -y swings it forwards; an elbow bends the forearm forwards with -y (left) / +y (right).
// Fingers curl towards the palm with -z (left) / +z (right). Right-side values mirror.

// MMD units per second squared at desktop scale.
const GRAVITY = 92;
const HOP_RECOVERY = 0.38;
const FINGERS = ['人指', '中指', '薬指', '小指'];

export function createGestures(api) {
  const {
    rotateBone, twistBone, offsetBone, setMorph, setSmile, scaleMorph,
    blinkAmount, easeBetween, envelope, symbol, say, setTurnOffset, fist
  } = api;

  const mirror = side => (side === '右' ? -1 : 1);
  const span = (progress, start, end, rise = 0.08, release = rise) => (
    easeBetween(progress, start, start + rise) * (1 - easeBetween(progress, end - release, end))
  );
  const linearProgress = (value, start, end) => Math.min(1, Math.max(0, (value - start) / (end - start)));
  const motionTime = (variant, elapsed) => (variant.motionElapsed ?? elapsed) * (variant.motionStyle?.pace ?? 1);
  const energy = variant => variant.motionStyle?.energy ?? 1;
  const sideDelay = (side, variant, delay) => delay * (1 - mirror(side) * (variant.motionStyle?.sideBias ?? 0));

  function curl(side, amount, fingers = FINGERS, thumb = amount) {
    const s = -mirror(side);
    for (const finger of fingers) {
      rotateBone(`${side}${finger}１`, 0, 0, s * amount * 0.8);
      rotateBone(`${side}${finger}２`, 0, 0, s * amount * 1.1);
      rotateBone(`${side}${finger}３`, 0, 0, s * amount * 0.9);
    }
    rotateBone(`${side}親指１`, 0, s * thumb * 0.4, s * thumb * 0.3);
    rotateBone(`${side}親指２`, 0, 0, s * thumb * 0.6);
  }

  // Index and middle up, the rest folded: a "V".
  const peace = (side, amount) => {
    curl(side, 1.4 * amount, ['薬指', '小指'], 1.1 * amount);
    rotateBone(`${side}人指１`, 0, mirror(side) * 0.12 * amount, 0);
    rotateBone(`${side}中指１`, 0, -mirror(side) * 0.1 * amount, 0);
  };
  const point = (side, amount) => curl(side, 1.35 * amount, ['中指', '薬指', '小指'], 1.1 * amount);

  // Hand up by the face, fitted against the model so the palm (not the back of the hand
  // or the sleeve cuff) faces the right way: shoulder lift, upper arm forward / raise, elbow,
  // forearm twist, wrist. Left-side values; the right side mirrors.
  const FACE_SPOTS = {
    // Covering her mouth: palm turned inward, fingers below the eyes.
    mouth: { shoulder: 0.166, armY: 1.14, armZ: -0.12, elbowY: -1.03, elbowZ: 2.927, twist: 1.88, wristX: -0.36, wristZ: 0.105 },
    // Thinking: a loosely curled hand under the chin, palm towards it.
    chin: { shoulder: -0.169, armY: 0.942, armZ: -0.012, elbowY: -0.751, elbowZ: 3.106, twist: 1.145, wristX: -0.265, wristZ: 0.586 },
    // One of both hands up by her mouth, elbows out so the forearms don't cross (a gasp).
    gasp: { shoulder: 0.546, armY: 1.567, armZ: -0.407, elbowY: 2.119, elbowZ: 2.026, twist: -0.468, wristX: 0.395, wristZ: -0.063 },
    // Beside the eye, palm to the front (the idol "V").
    temple: { shoulder: 0.209, armY: 0.953, armZ: 1.065, elbowY: 0.658, elbowZ: 1.694, twist: -0.352, wristX: -0.196, wristZ: -0.55 }
  };
  function faceReach(side, progress, start, end, rise, release, spot, headDip = 0, strength = 1) {
    const s = mirror(side);
    const p = FACE_SPOTS[spot] ?? FACE_SPOTS.chin;
    const shoulder = span(progress, start - 0.014, end - 0.012, rise, release) * strength;
    const arm = span(progress, start, end - 0.008, rise, release) * strength;
    const wrist = span(progress, start + 0.006, end, rise, release) * strength;
    rotateBone(`${side}肩`, 0, 0, s * p.shoulder * shoulder);
    rotateBone(`${side}腕`, 0.08 * headDip * arm, -s * (p.armY - 0.18 * headDip) * arm, s * p.armZ * arm);
    rotateBone(`${side}ひじ`, 0.06 * headDip * arm, -s * (p.elbowY + 0.20 * headDip) * arm, s * (p.elbowZ + 0.23 * headDip) * arm);
    twistBone(`${side}ひじ`, `${side}手首`, s * p.twist * wrist);
    rotateBone(`${side}手首`, s * p.wristX * wrist, 0, s * p.wristZ * wrist);
  }

  function armUp(side, weight, { height = 1, bend = 0.35 } = {}) {
    const s = mirror(side);
    rotateBone(`${side}肩`, 0, 0, s * 0.14 * weight);
    rotateBone(`${side}腕`, 0, -s * 0.25 * weight, s * (1.1 + height * 1.0) * weight);
    rotateBone(`${side}ひじ`, 0, 0, s * bend * weight);
  }

  function ahoge(bounce) {
    rotateBone('アホ毛１', bounce * 0.5, 0, 0);
    rotateBone('アホ毛２', bounce * 0.7, 0, 0);
  }

  const hops = [];

  // Keep the apex on the gesture beat. Flight time follows height in world units,
  // independent of how long she holds the expression or how fast she talks.
  function hop(progress, variant, beat, height, alternate = false) {
    const duration = variant.motionDuration ?? 3.2;
    const peak = height * energy(variant);
    if (!Number.isFinite(peak) || peak <= 0 || !Number.isFinite(duration)) return;
    const half = Math.sqrt(2 * peak / GRAVITY);
    const apex = Math.max(beat * duration, half + 0.15);
    const time = progress * duration - apex;
    const prep = Math.min(0.29, apex - half);
    if (time <= -half - prep || time >= half + HOP_RECOVERY || duration <= apex + half) return;
    const lead = mirror(variant.side ?? '右') * (alternate ? -1 : 1);
    hops.push({ time, half, lead, prep });
  }

  // Consume the current gesture's requests once, before the standing leg solve.
  // A reaction can replace the arms immediately, but the body still has to land.
  function applyHop(previous, elapsed, disabled = false) {
    if (disabled) {
      hops.length = 0;
      return null;
    }
    if (previous && previous.time > -previous.half && elapsed >= previous.at) {
      const time = previous.time + (elapsed - previous.at);
      if (time < previous.half || (!hops.length && time < previous.half + HOP_RECOVERY)) {
        hops.length = 0;
        hops.push({ ...previous, time });
      }
    }
    let frame = null;
    // The recovery of the first jump can flow into preparation for the next.
    for (const hop of hops) {
      const pose = poseHop(hop);
      if (!frame || pose.height >= frame.height) frame = { ...hop, ...pose, at: elapsed };
    }
    hops.length = 0;
    return frame;
  }

  function poseHop({ time, half, lead, prep }) {
    const launch = time + half;
    const contact = time - half;
    const strength = half / 0.16;
    const height = Math.max(0, -0.5 * GRAVITY * launch * contact);
    const free = span(time, -half, half, half * 0.38, half * 0.45);

    // Ease down, accelerate through toe-off, then brake into a shorter landing
    // squat. Lower the hips so the planted-foot solver actually bends the knees.
    const push = Math.min(0.095, prep * 0.44);
    const load = launch < -push ? easeBetween(launch, -prep, -push)
      : 1 - Math.pow(linearProgress(launch, -push, 0), 2.5);
    const brake = 1 - Math.pow(1 - linearProgress(contact, 0, 0.085), 2.5);
    const absorb = brake * (1 - easeBetween(contact, 0.085, 0.335));
    const soften = span(time, -half - push, half + 0.09, push, 0.09) * (1 - free);
    const dip = (0.56 * load + 0.46 * absorb + 0.065 * soften) * strength;
    const arc = Math.max(0, 1 - (time / half) ** 2);
    offsetBone('センター', lead * (0.09 * load - 0.095 * arc - 0.055 * absorb), -dip, -0.36 * dip);
    const lean = span(launch, -prep, 0.035, prep * 0.64, 0.1)
      + 0.86 * span(contact, -0.03, 0.36, 0.14, 0.25);
    rotateBone('上半身', (0.165 * lean - 0.075 * arc) * strength, 0.05 * lead * arc, 0.115 * lead * arc);
    const nod = span(contact, 0.015, HOP_RECOVERY, 0.125, 0.24);
    rotateBone('頭', (0.065 * nod - 0.06 * load - 0.035 * arc) * strength, 0, 0.03 * lead * arc);
    for (const side of ['左', '右']) {
      const sign = mirror(side);
      const tucked = sign === lead;
      const curl = span(time, -half, half, half * (tucked ? 1.12 : 0.8), half * (tucked ? 0.88 : 1.2));
      const bend = (tucked ? 1.02 : 0.36) * curl * strength + 1.1 * dip;
      rotateBone(side + '足', -(tucked ? 0.30 : 0.55) * bend, 0, sign * (tucked ? 0.175 : 0.045) * curl);
      rotateBone(side + 'ひざ', bend, 0, 0);
      rotateBone(side + '足首', -0.48 * bend + 0.16 * arc, 0, 0);
    }
    ahoge(0.38 * lean - 0.32 * arc - 0.26 * nod);
    return { height, free };
  }

  // ---- idle actions ----------------------------------------------------------

  function dance(progress, elapsed, variant = {}) {
    const style = variant.style ?? 'sway';
    const flip = variant.flip ?? 1;
    const weight = span(progress, 0, 1, 0.17, 0.22);
    const ending = style === 'idol' ? easeBetween(progress, 0.59, 0.78) : 0;
    const groove = motionTime(variant, elapsed) * Math.PI * 2 * 1.05 * (variant.speed ?? 1);
    const beat = groove + 0.15 * Math.sin(groove * 0.5);
    const step = Math.sin(beat) * (1 - ending) * energy(variant);
    const bounce = Math.sin(beat) ** 2 * (1 - ending);
    offsetBone('センター', 0.12 * step * weight, 0, 0);
    rotateBone('下半身', 0, 0.08 * step * weight, -0.07 * step * weight);
    rotateBone('上半身', 0, -0.06 * step * weight, 0.05 * step * weight);
    rotateBone('頭', 0.03 * bounce * weight, 0, 0.08 * Math.sin(beat - 0.35) * weight * (1 - ending));
    rotateBone('両目', 0, 0.045 * Math.sin(beat + 0.35) * weight * (1 - ending), 0);
    for (const [index, side] of ['左', '右'].entries()) {
      const s = mirror(side);
      const arm = weight * (1 - ending);
      const swing = beat + index * Math.PI;
      rotateBone(`${side}肩`, 0, 0, s * 0.045 * Math.sin(swing + 0.18) * arm);
      rotateBone(`${side}腕`, 0, -s * 0.25 * Math.sin(swing) * arm, s * 0.2 * arm);
      rotateBone(`${side}ひじ`, 0, -s * (0.9 + 0.3 * Math.sin(swing - 0.32)) * arm, 0);
      rotateBone(`${side}手首`, 0, 0, s * 0.05 * Math.sin(swing - 0.55) * arm);
      rotateBone(`${side}ひざ`, 0.18 * Math.max(0, index ? -step : step) * weight, 0, 0);
    }
    ahoge(0.15 * Math.sin(beat * 2) * weight);
    setMorph('まばたき', Math.max(blinkAmount(elapsed), 0.55 * weight));
    setMorph('笑い', 0.35 * weight);
    setSmile(Math.max(0.12, 0.8 * weight));
    setMorph('あ', 0.12 * weight * (0.5 + 0.5 * Math.sin(beat * 2)));
    if (weight > 0.5 && Math.floor(elapsed * 1.6) !== Math.floor((elapsed - 0.05) * 1.6)) symbol('♪', 'hum', flip * 0.04);
    if (style === 'twirl') {
      // A full pirouette in the middle; the turn spring adds the follow-through.
      const spin = easeBetween(progress, 0.4, 0.62);
      setTurnOffset(flip * Math.PI * 2 * spin * (progress < 0.9 ? 1 : 0));
      if (progress > 0.4) say(variant, 1, 'dance');
    } else if (style === 'idol') {
      if (progress > 0.62) idolPoseAt(progress, 0.67, variant.side ?? '右');
      if (progress > 0.7) say(variant, 1, 'idol');
    } else if (progress > 0.3) say(variant, 1, 'dance');
  }

  function idolPoseAt(progress, start, side) {
    // Peace sign beside the eye, a wink, head tilted.
    const s = mirror(side);
    faceReach(side, progress, start, 0.96, 0.12, 0.14, 'temple');
    peace(side, span(progress, start + 0.028, 0.98, 0.11, 0.13));
    const head = span(progress, start - 0.025, 0.97, 0.12, 0.12);
    const eyes = span(progress, start - 0.04, 0.94, 0.09, 0.11);
    const wink = span(progress, start + 0.075, 0.95, 0.065, 0.13);
    rotateBone('両目', 0, s * 0.07 * eyes, 0);
    rotateBone('頭', 0, 0, s * 0.12 * head);
    rotateBone('上半身', 0, 0, s * 0.05 * head);
    offsetBone('センター', -s * 0.08 * head, 0, 0);
    if (wink > 0) setMorph('まばたき', 0);
    setMorph(side === '右' ? 'ウィンク右' : 'ウィンク', 0.9 * wink);
    setMorph('照れ', 0.4 * head);
    setSmile(Math.max(0.12, head));
    setMorph('ワ', 0.25 * head);
  }

  function idolPose(progress, elapsed, variant = {}) {
    idolPoseAt(progress, 0.045, variant.side ?? '右');
    hop(progress, variant, 0.15, 1.0);
    if (progress > 0.12) say(variant, 1, 'idol');
  }

  function think(progress, elapsed, variant = {}) {
    const side = variant.side ?? '右';
    const s = mirror(side);
    const idea = variant.style === 'idea';
    const release = idea ? 0.64 : 0.95;
    const pondering = span(progress, 0.025, release, 0.12, 0.12);
    const eyes = span(progress, 0, release - 0.04, 0.10, 0.12);
    faceReach(side, progress, 0.04, release, 0.14, 0.12, 'chin');
    curl(side, 0.7 * span(progress, 0.065, release + 0.015, 0.13, 0.12));
    rotateBone('頭', -0.05 * pondering, -s * 0.08 * pondering, s * 0.1 * pondering);
    rotateBone('両目', -0.06 * eyes, -s * 0.12 * eyes, 0);
    setMorph('困る', 0.45 * pondering);
    setMorph('∧', 0.25 * pondering);
    setMorph('まばたき', blinkAmount(elapsed) * (1 - pondering * 0.5));
    if (pondering > 0.6 && Math.floor(elapsed / 1.4) !== Math.floor((elapsed - 0.05) / 1.4)) symbol('?', 'think', -s * 0.05);
    if (progress > 0.15) say(variant, 1, 'think');
    if (!idea) return;
    // "I've got it!": finger up, eyes sparkle, a little hop.
    const eureka = span(progress, 0.61, 0.98, 0.07, 0.16);
    hop(progress, variant, 0.7, 0.72);
    if (eureka > 0.001) {
      armUp(side, span(progress, 0.64, 0.98, 0.075, 0.16), { height: 0.15, bend: 1.2 });
      point(side, span(progress, 0.66, 0.99, 0.09, 0.13));
      setMorph('星目', 0.8 * eureka);
      setSmile(Math.max(0.12, 0.85 * eureka));
      setMorph('あ', 0.3 * eureka);
      if (progress > 0.64) {
        if ((variant.symbols ?? 0) < 1) {
          variant.symbols = 1;
          symbol('!', 'idea', 0);
        }
        say(variant, 2, 'idea');
      }
    }
  }

  function tidyHair(progress, elapsed, variant = {}) {
    // Both hands up to the twintail ties, a little adjust, then a satisfied nod.
    const weight = span(progress, 0.02, 0.89, 0.15, 0.17);
    const time = motionTime(variant, elapsed);
    const adjust = span(progress, 0.25, 0.73, 0.13, 0.12);
    for (const side of ['左', '右']) {
      const s = mirror(side);
      const p = progress - sideDelay(side, variant, 0.018);
      const reach = span(p, 0.045, 0.84, 0.16, 0.18);
      const fiddle = Math.sin(time * 5.5 + s * 0.5) * 0.045 * adjust * energy(variant);
      rotateBone(`${side}肩`, 0, 0, s * 0.12 * span(p, 0.02, 0.84, 0.15, 0.18));
      rotateBone(`${side}腕`, 0, s * 0.1 * reach, s * (1.55 + fiddle) * reach);
      rotateBone(`${side}ひじ`, 0, 0, s * 2.0 * reach);
      curl(side, 0.6 * span(p, 0.08, 0.87, 0.17, 0.19));
      rotateBone(`${side}髪１`, 0, 0, -s * fiddle * 0.6);
    }
    rotateBone('両目', -0.05 * span(progress, 0, 0.48, 0.12, 0.21), 0, 0);
    rotateBone('頭', 0.06 * weight, 0, 0.035 * Math.sin(time * 2.2) * weight);
    setMorph('まばたき', Math.max(blinkAmount(elapsed), 0.35 * weight));
    setSmile(Math.max(0.12, 0.35 * weight));
    const done = span(progress, 0.84, 1, 0.06);
    if (done > 0.001) {
      rotateBone('頭', 0.08 * Math.sin((progress - 0.84) / 0.16 * Math.PI) * done, 0, 0);
      setSmile(0.75 * done);
      setMorph('ω', 0.3 * done);
      say(variant, 1, 'tidy');
    }
  }

  function yawn(progress, elapsed, variant = {}) {
    const side = variant.side ?? '右';
    const big = span(progress, 0.08, 0.6, 0.14);
    const breath = span(progress, 0.045, 0.66, 0.18, 0.17);
    rotateBone('上半身', -0.08 * breath, 0, 0);
    rotateBone('頭', -0.12 * big, 0, 0);
    offsetBone('センター', 0, 0.06 * breath, 0);
    faceReach(side, progress, 0.14, 0.64, 0.1, 0.14, 'mouth');
    curl(side, 0.25 * span(progress, 0.165, 0.66, 0.11, 0.15));
    setMorph('まばたき', Math.max(blinkAmount(elapsed), 0.9 * big));
    setMorph('あ', 0.85 * big);
    setMorph('お', 0.3 * big);
    setMorph('困る', 0.3 * big);
    const after = span(progress, 0.6, 1, 0.1);
    setMorph('涙', 0.5 * after);
    setMorph('なごみ', 0.3 * after);
    if (progress > 0.62) say(variant, 1, 'yawn');
  }

  function doze(progress, elapsed, variant = {}) {
    // Nods off standing up, then jolts awake and pretends nothing happened.
    const sleepy = span(progress, 0.025, 0.7, 0.24, 0.12);
    const eyes = span(progress, 0, 0.71, 0.23, 0.075);
    const nod = span(progress, 0.22, 0.44, 0.15, 0.07)
      + 0.76 * span(progress, 0.43, 0.7, 0.18, 0.08);
    rotateBone('首', 0.2 * sleepy * (0.6 + 0.4 * nod), 0, 0.05 * sleepy);
    rotateBone('頭', 0.18 * sleepy * (0.55 + 0.45 * nod), 0, 0.08 * sleepy);
    const droop = span(progress, 0.12, 0.77, 0.23, 0.13);
    rotateBone('上半身', 0.04 * droop, 0, 0.02 * droop);
    setMorph('まばたき', Math.max(blinkAmount(elapsed), eyes));
    setMorph('なごみ', 0.4 * sleepy);
    setMorph('う', 0.2 * sleepy);
    if (sleepy > 0.7 && Math.floor(elapsed / 1.1) !== Math.floor((elapsed - 0.05) / 1.1)) symbol('z', 'sleep', 0.04);
    if (progress > 0.2) say(variant, 1, 'doze');
    const awake = span(progress, 0.7, 1, 0.03);
    hop(progress, variant, 0.743, 0.55);
    if (awake > 0.001) {
      const jolt = span(progress, 0.7, 0.84, 0.035, 0.085);
      rotateBone('頭', -0.1 * jolt, 0, 0);
      for (const side of ['左', '右']) rotateBone(`${side}腕`, 0, 0, mirror(side) * 0.35 * jolt);
      ahoge(-0.5 * jolt);
      setMorph('びっくり', 0.9 * jolt);
      setMorph('照れ', 0.8 * awake);
      setMorph('困る', 0.4 * awake * (1 - jolt));
      setSmile(Math.max(0.12, 0.4 * awake * (1 - jolt)));
      if (progress > 0.74) say(variant, 2, 'wake');
    }
  }

  function sneeze(progress, elapsed, variant = {}) {
    // "Ha… ha… ha-CHOO!" then a sheepish tongue-out.
    const intake = span(progress, 0.045, 0.45, 0.1, 0.17);
    const windUp = easeBetween(progress, 0.05, 0.45) * (1 - easeBetween(progress, 0.47, 0.5));
    const burst = span(progress, 0.47, 0.62, 0.03);
    const after = span(progress, 0.6, 1, 0.08);
    rotateBone('上半身', -0.12 * windUp + 0.25 * burst - 0.035 * intake, 0, 0);
    rotateBone('頭', -0.18 * windUp + 0.3 * burst, 0, 0);
    offsetBone('センター', 0, 0.05 * windUp - 0.08 * burst, 0);
    // Lower the hand with her mouth as her head pitches forward.
    faceReach(variant.side ?? '右', progress, 0.3, 0.72, 0.14, 0.12, 'mouth', burst);
    setMorph('まばたき', Math.max(0.6 * windUp, burst));
    setMorph('あ', 0.55 * windUp);
    setMorph('困る', 0.6 * windUp);
    setMorph('はぅ', 0.9 * burst);
    setMorph('い', 0.5 * burst);
    ahoge(0.6 * burst);
    if (progress > 0.1) say(variant, 1, 'sneezeWindUp');
    if (progress > 0.47) say(variant, 2, 'sneeze');
    if (after > 0.001) {
      setMorph('てへぺろ', 0.85 * after);
      setMorph('照れ', 0.6 * after);
      rotateBone('頭', 0, 0, 0.1 * after * (variant.flip ?? 1));
    }
  }

  function cheer(progress, elapsed, variant = {}) {
    // Fist pump and a hop: "Let's do our best!"
    const side = variant.side ?? '右';
    const ready = span(progress, 0.055, 0.94, 0.13, 0.18);
    const s = mirror(side);
    // Drive from the shoulder, opening the elbow just behind it. The other
    // fist stays close to the chest and settles a beat after the landing.
    const drive = p => span(p, 0.278, 0.495, 0.088, 0.11) + 0.84 * span(p, 0.515, 0.77, 0.08, 0.15);
    const pump = drive(progress);
    const extend = drive(progress - 0.017);
    const windup = span(progress, 0.22, 0.34, 0.065) + 0.65 * span(progress, 0.46, 0.57, 0.055);
    rotateBone('上半身', 0, -s * 0.12 * (pump - windup), s * 0.075 * windup);
    rotateBone(side + '肩', 0, 0, s * (0.22 * pump - 0.07 * windup));
    rotateBone(side + '腕', 0, -s * (0.47 * ready - 0.25 * pump), s * (1.97 * pump - 0.22 * windup));
    rotateBone(side + 'ひじ', 0, -s * (0.64 * ready - 0.56 * extend), s * (1.86 * ready - 1.65 * extend));
    twistBone(side + 'ひじ', side + '手首', s * (0.66 * ready + 0.46 * extend));
    rotateBone(side + '手首', 0, 0, s * 0.12 * (extend - pump));
    const other = side === '右' ? '左' : '右';
    const fingers = span(progress, 0.045, 0.96, 0.1, 0.2);
    fist(side, fingers);
    faceReach(other, progress, 0.075, 0.96, 0.15, 0.2, 'chin', 0, 0.82 + 0.09 * drive(progress - 0.032));
    fist(other, span(progress, 0.065, 0.98, 0.12, 0.19));
    hop(progress, variant, 0.372, 1.2);
    hop(progress, variant, 0.604, 0.88, true);
    rotateBone('頭', 0.06 * span(progress, 0.09, 0.31, 0.11), 0, 0.04 * mirror(side) * ready);
    setMorph('ｷﾘｯ', 0.5 * ready * (1 - pump));
    setMorph('笑い', 0.88 * span(progress, 0.315, 0.495, 0.05, 0.095));
    setSmile(Math.max(0.12, 0.9 * ready));
    setMorph('あ', 0.35 * ready * (0.4 + 0.6 * pump));
    if (progress > 0.28) say(variant, 1, 'cheer');
  }

  function bored(progress, elapsed, variant = {}) {
    // Rocks on her heels, arms swinging, glancing at you: "play with me~".
    const weight = span(progress, 0, 1, 0.22, 0.26);
    const beat = motionTime(variant, elapsed) * Math.PI * 2 * 0.7;
    const rock = Math.sin(beat + 0.14 * Math.sin(beat * 0.5)) * energy(variant);
    offsetBone('センター', 0, 0.05 * Math.max(0, rock) * weight, 0);
    rotateBone('上半身', -0.05 * rock * weight, 0, 0);
    for (const side of ['左', '右']) {
      rotateBone(`${side}足首`, 0.18 * Math.max(0, rock) * weight, 0, 0);
      const swing = Math.sin(beat - 0.36 - mirror(side) * 0.16);
      rotateBone(`${side}腕`, 0, mirror(side) * (0.25 + 0.2 * swing) * weight, 0);
    }
    const glance = span(progress, 0.45, 0.85, 0.12);
    const eyes = span(progress, 0.38, 0.83, 0.12, 0.15);
    rotateBone('頭', 0.04 * weight, 0.12 * (variant.flip ?? 1) * (1 - glance) * weight, 0.05 * rock * weight);
    rotateBone('両目', 0.025 * weight, 0.11 * (variant.flip ?? 1) * (1 - eyes) * weight, 0);
    setMorph('じと目', 0.25 * weight * (1 - glance));
    setMorph('ω', 0.4 * weight);
    setMorph('照れ', 0.3 * glance);
    setSmile(Math.max(0.12, 0.4 * glance));
    if (progress > 0.5) say(variant, 1, 'bored');
  }

  function shiver(progress, elapsed, variant = {}) {
    // Hugs herself and shivers in the snow.
    const weight = span(progress, 0.03, 1, 0.18, 0.24);
    const tremor = motionTime(variant, elapsed) * 31;
    const strength = span(progress, 0.16, 0.87, 0.15, 0.18) * energy(variant);
    const shake = Math.sin(tremor) * (0.009 + 0.003 * Math.sin(tremor * 0.18)) * strength;
    for (const side of ['左', '右']) {
      const s = mirror(side);
      // Arms crossed over the chest, hugging herself.
      rotateBone(`${side}腕`, 0, -s * 1.2 * weight, s * 0.35 * weight);
      rotateBone(`${side}ひじ`, 0, -s * 2.1 * weight, 0);
      curl(side, 0.5 * span(progress, 0.075, 0.98, 0.16, 0.21));
    }
    rotateBone('上半身', 0.08 * weight, 0, shake);
    rotateBone('頭', 0.06 * span(progress, 0.01, 0.98, 0.17, 0.2), 0, 0.015 * Math.sin(tremor - 0.6) * strength);
    offsetBone('センター', shake * 3, -0.04 * weight, 0);
    setMorph('はぅ', 0.6 * weight);
    setMorph('困る', 0.7 * weight);
    setMorph('い', 0.35 * weight);
    if (progress > 0.2) say(variant, 1, 'shiver');
  }

  function skyLook(progress, elapsed, variant = {}) {
    // Looks up and holds out a palm to feel the rain / catch a snowflake.
    const side = variant.side ?? '右';
    const s = mirror(side);
    const look = span(progress, 0.05, 0.97, 0.15, 0.17);
    const eyes = span(progress, 0, 0.93, 0.13, 0.17);
    const palm = span(progress, 0.2, 0.91, 0.13, 0.17);
    const wrist = span(progress, 0.22, 0.93, 0.13, 0.17);
    rotateBone('首', -0.12 * span(progress, 0.073, 0.99, 0.16, 0.17), 0, 0);
    rotateBone('頭', -0.2 * look, -s * 0.05 * look, 0);
    rotateBone('両目', -0.1 * eyes, 0, 0);
    // Hand out in front, palm up (fitted against the model).
    rotateBone(`${side}肩`, 0, 0, -s * 0.158 * span(progress, 0.18, 0.9, 0.13, 0.17));
    rotateBone(`${side}腕`, 0, -s * 0.198 * palm, -s * 0.38 * palm);
    rotateBone(`${side}ひじ`, 0, -s * 1.213 * palm, s * 0.942 * palm);
    twistBone(`${side}ひじ`, `${side}手首`, -s * 1.303 * wrist);
    rotateBone(`${side}手首`, s * 0.596 * wrist, 0, s * 0.292 * wrist);
    curl(side, 0.25 * span(progress, 0.25, 0.95, 0.13, 0.17));
    setSmile(Math.max(0.12, 0.5 * look));
    setMorph('あ', 0.15 * look);
    if (progress > 0.3) say(variant, 1, variant.style === 'snow' ? 'snowCatch' : 'rainFeel');
  }

  // ---- reactions -------------------------------------------------------------

  function startle(progress, elapsed, variant = {}) {
    // Thunder! Jumps, covers her ears, then laughs it off nervously.
    const jump = span(progress, 0, 0.22, 0.025, 0.13);
    const ears = span(progress, 0.06, 0.81, 0.11, 0.18);
    hop(progress, variant, 0.112, 0.9);
    for (const side of ['左', '右']) {
      const s = mirror(side);
      const p = progress - sideDelay(side, variant, 0.013);
      const cover = span(p, 0.062, 0.8, 0.11, 0.17);
      rotateBone(`${side}肩`, 0, 0, s * 0.15 * span(p, 0.046, 0.79, 0.1, 0.17));
      rotateBone(`${side}腕`, 0, -s * 0.35 * cover, s * 1.25 * cover);
      rotateBone(`${side}ひじ`, 0, 0, s * 2.35 * cover);
      curl(side, 0.3 * span(p, 0.086, 0.83, 0.11, 0.18));
    }
    rotateBone('頭', 0.1 * ears, 0, 0);
    rotateBone('上半身', 0.06 * ears, 0, Math.sin(motionTime(variant, elapsed) * 27) * 0.01 * ears);
    setMorph('びっくり', 0.9 * jump);
    setMorph('はぅ', 0.85 * ears * (1 - jump));
    setMorph('涙', 0.5 * ears);
    setMorph('困る', 0.8 * ears);
    setMorph('い', 0.4 * ears);
    const relief = span(progress, 0.75, 1, 0.08);
    setMorph('困る', 0.5 * relief);
    setSmile(Math.max(0.12, 0.5 * relief));
    if (progress > 0.04) say(variant, 1, 'thunder', true);
  }

  // ---- body language for chat replies ---------------------------------------------
  //
  // Short, readable gestures that go with what she's saying. They never speak themselves:
  // the reply is already in the speech bubble.

  /** Hands clasped in front of her skirt. */
  function handsTogether(progress, start, end) {
    const weight = span(progress, start, end - 0.02, 0.16, 0.19);
    const wrists = span(progress, start + 0.014, end - 0.01, 0.16, 0.19);
    const fingers = span(progress, start + 0.034, end, 0.16, 0.18);
    for (const side of ['左', '右']) {
      const s = mirror(side);
      rotateBone(`${side}腕`, 0, -s * 0.62 * weight, -s * 0.12 * weight);
      rotateBone(`${side}ひじ`, 0, -s * 0.75 * weight, 0);
      rotateBone(`${side}手首`, 0, 0, -s * 0.25 * wrists);
      curl(side, 0.35 * fingers);
    }
  }

  function bow(progress, elapsed, variant = {}) {
    // A polite little bow (thanks, sorry, good night).
    const weight = envelope(progress);
    const dip = span(progress, 0.14, 0.83, 0.23, 0.25);
    const neck = span(progress, 0.17, 0.86, 0.23, 0.25);
    const head = span(progress, 0.18, 0.88, 0.24, 0.25);
    handsTogether(progress, 0.035, 0.98);
    rotateBone('両目', 0.09 * span(progress, 0.05, 0.8, 0.16, 0.2), 0, 0);
    rotateBone('上半身', 0.42 * dip, 0, 0);
    rotateBone('下半身', -0.05 * dip, 0, 0);
    rotateBone('首', 0.12 * neck, 0, 0);
    rotateBone('頭', 0.12 * head, 0, 0);
    setMorph('まばたき', Math.max(blinkAmount(elapsed), 0.65 * dip));
    setSmile(Math.max(0.12, 0.4 * weight));
  }

  function shakeHead(progress, elapsed, variant = {}) {
    // "No, no": a few quick shakes of the head, a little frown.
    const weight = span(progress, 0.025, 1, 0.12, 0.25);
    const flip = variant.flip ?? 1;
    const pace = variant.motionStyle?.pace ?? 1;
    const turn = (p) => {
      const sweep = 0.34 + (1 - pace) * 0.15;
      return flip * energy(variant) * (
        span(p, 0.055, sweep, 0.12, 0.13)
        - 0.83 * span(p, 0.21, sweep + 0.16, 0.13, 0.14)
        + 0.55 * span(p, 0.37, sweep + 0.33, 0.13, 0.18)
        - 0.20 * span(p, 0.56, 0.85, 0.12, 0.17)
      );
    };
    rotateBone('両目', 0, 0.08 * turn(progress + 0.035), 0);
    rotateBone('首', 0, 0.18 * turn(progress - 0.022), 0);
    rotateBone('頭', 0.03 * weight, 0.24 * turn(progress), 0);
    setMorph('困る', 0.45 * weight);
    setMorph('∧', 0.3 * weight);
    setMorph('まばたき', Math.max(blinkAmount(elapsed), 0.3 * weight));
  }

  function laugh(progress, elapsed, variant = {}) {
    // Giggles behind her hand, shoulders bouncing.
    const side = variant.side ?? '右';
    const weight = span(progress, 0.025, 0.99, 0.14, 0.21);
    const beat = motionTime(variant, elapsed) * 10;
    const giggle = Math.sin(beat + 0.25 * Math.sin(beat * 0.55)) ** 2
      * (0.86 + 0.14 * Math.cos(beat)) * span(progress, 0.16, 0.83, 0.12, 0.18);
    faceReach(side, progress, 0.054, 0.96, 0.124, 0.18, 'mouth');
    curl(side, 0.52 * span(progress, 0.08, 0.98, 0.13, 0.18));
    rotateBone('上半身', 0.05 * weight + 0.03 * giggle, 0, 0.03 * mirror(side) * weight);
    rotateBone('頭', 0.04 * weight, 0, -0.08 * mirror(side) * weight);
    offsetBone('センター', 0, 0.06 * giggle * energy(variant), 0);
    for (const s of ['左肩', '右肩']) rotateBone(s, 0, 0, (s === '左肩' ? 1 : -1) * 0.06 * giggle);
    setMorph('笑い', 0.9 * weight);
    setSmile(Math.max(0.12, weight));
    setMorph('あ', 0.25 * giggle);
  }

  function clap(progress, elapsed, variant = {}) {
    // Claps her hands in front of her chest: "yay!"
    const weight = span(progress, 0.04, 0.97, 0.15, 0.18);
    const beat = span(progress, 0.15, 0.87, 0.08, 0.13);
    const cycles = motionTime(variant, elapsed) * 2.6;
    const count = Math.floor(cycles);
    const fraction = cycles - count;
    const phase = fraction - (count % 2) * 0.08 * Math.sin(fraction * Math.PI) ** 2;
    const open = 1 - beat * Math.sin(phase * Math.PI) ** 4;
    const wrist = span(progress, 0.055, 0.985, 0.15, 0.18);
    // Palms facing each other (fingers curl towards the other hand), elbows down, forearms
    // up, wrists apart so the hands meet in a V and the wide cuffs don't run into each
    // other; fitted against the model so the forearm twist stays small.
    for (const side of ['左', '右']) {
      const s = mirror(side);
      rotateBone(`${side}肩`, 0, 0, s * 0.05 * span(progress, 0.02, 0.96, 0.14, 0.19));
      rotateBone(`${side}腕`, 0, -s * (1.05 - 0.12 * open) * weight, (-s * 0.43 + 0.08) * weight);
      rotateBone(`${side}ひじ`, 0, -s * (1.1 - 0.28 * open) * weight, s * 1.32 * weight);
      twistBone(`${side}ひじ`, `${side}手首`, -s * 0.66 * wrist);
      rotateBone(`${side}手首`, 0, 0, -s * 0.02 * wrist);
    }
    rotateBone('両目', 0.065 * span(progress, 0, 0.9, 0.13, 0.2), 0, 0);
    rotateBone('頭', 0.035 * span(progress, 0.065, 0.95, 0.15, 0.17), 0, 0);
    setSmile(Math.max(0.12, 0.85 * weight));
    setMorph('笑い', 0.4 * weight);
    setMorph('ワ', 0.25 * weight);
    if (beat > 0.85 && Math.abs(phase - 0.5) < 0.07 && variant.clapCycle !== count) {
      variant.clapCycle = count;
      symbol('♪', 'hum', 0);
    }
  }

  function shy(progress, elapsed, variant = {}) {
    // Praised: hands clasped, swaying, looking down and away with a smile.
    const weight = span(progress, 0.035, 0.99, 0.18, 0.22);
    const eyes = span(progress, 0, 0.91, 0.14, 0.17);
    const beat = motionTime(variant, elapsed) * 2.4;
    const sway = Math.sin(beat) * weight * energy(variant);
    const flip = variant.flip ?? 1;
    handsTogether(progress, 0.075, 0.99);
    rotateBone('上半身', 0.04 * weight, 0.05 * sway, 0.03 * sway);
    rotateBone('下半身', 0, -0.04 * Math.sin(beat - 0.3) * weight, 0);
    rotateBone('頭', 0.12 * weight, -flip * 0.12 * weight, flip * 0.08 * weight);
    rotateBone('両目', 0.08 * eyes, flip * 0.1 * eyes, 0);
    setMorph('照れ', 0.55 * weight);
    setMorph('なごみ', 0.3 * weight);
    setSmile(Math.max(0.12, 0.6 * weight));
  }

  function sad(progress, elapsed, variant = {}) {
    // Shoulders drop, head down, a small frown.
    const weight = span(progress, 0.02, 0.96, 0.19, 0.24);
    const torso = span(progress, 0.11, 1, 0.23, 0.26);
    const head = span(progress, 0.065, 0.96, 0.22, 0.24);
    rotateBone('両目', 0.07 * span(progress, 0, 0.92, 0.16, 0.22), 0, 0);
    rotateBone('上半身', 0.08 * torso, 0, 0);
    rotateBone('首', 0.12 * span(progress, 0.085, 0.985, 0.22, 0.24), 0, 0);
    rotateBone('頭', 0.14 * head, 0, 0.04 * (variant.flip ?? 1) * head);
    for (const side of ['左', '右']) {
      const s = mirror(side);
      rotateBone(`${side}肩`, 0, 0, -s * 0.08 * torso);
      const arm = span(progress - sideDelay(side, variant, 0.009), 0.14, 0.98, 0.22, 0.25);
      rotateBone(`${side}腕`, 0, -s * 0.1 * arm, -s * 0.06 * arm);
    }
    setMorph('困る', 0.8 * weight);
    setMorph('口角下げ', 0.45 * weight);
    setMorph('まばたき', Math.max(blinkAmount(elapsed), 0.35 * weight));
    setMorph('涙', 0.35 * span(progress, 0.3, 0.85, 0.15) * (variant.tears ? 1 : 0));
  }

  function pout(progress, elapsed, variant = {}) {
    // Hands on hips, cheeks puffed, looking away: "hmph!"
    const weight = span(progress, 0.015, 0.96, 0.13, 0.19);
    const flip = variant.flip ?? 1;
    for (const side of ['左', '右']) {
      const s = mirror(side);
      const p = progress - sideDelay(side, variant, 0.015);
      const arm = span(p, 0.07, 0.96, 0.18, 0.23);
      const elbow = span(p, 0.085, 0.96, 0.19, 0.23);
      rotateBone(`${side}腕`, 0, s * 0.35 * arm, s * 0.1 * arm);
      rotateBone(`${side}ひじ`, 0, s * 0.9 * elbow, s * 0.5 * elbow);
    }
    const head = span(progress, 0.04, 0.975, 0.14, 0.20);
    const torso = span(progress, 0.085, 1, 0.18, 0.23);
    rotateBone('両目', 0, -0.12 * flip * span(progress, 0, 0.92, 0.1, 0.17), 0);
    rotateBone('頭', -0.08 * head, -0.28 * flip * head, 0.06 * flip * head);
    rotateBone('上半身', -0.03 * torso, -0.1 * flip * torso, 0);
    setMorph('怒り', 0.55 * weight);
    setMorph('ω', 0.6 * weight);
    setMorph('照れ', 0.2 * weight);
  }

  function excited(progress, elapsed, variant = {}) {
    // Both fists tucked up by her chin, bouncing on her toes: "I'm so happy!"
    const spot = variant.spot ?? 'chin';
    const flip = variant.flip ?? 1;
    const up = span(progress, 0.025, 0.94, 0.14, 0.18);
    for (const side of ['左', '右']) {
      const p = progress - sideDelay(side, variant, 0.018);
      faceReach(side, p, 0.045, 0.93, 0.14, 0.18, spot, 0, spot === 'chin' ? 0.9 : 1);
      const fingers = span(p, 0.055, 0.96, 0.14, 0.18);
      curl(side, 1.62 * fingers, FINGERS, 0.6 * fingers);
    }
    hop(progress, variant, 0.285, 0.88);
    hop(progress, variant, 0.49, 0.64, true);
    // Leaning in a little, head tilted, a happy wobble.
    const time = motionTime(variant, elapsed);
    const wobble = Math.sin(time * 7) * 0.035 * span(progress, 0.2, 0.75, 0.1);
    rotateBone('上半身', 0.1 * up, 0, 0.04 * flip * up);
    const neck = span(progress, 0.06, 0.96, 0.14, 0.18);
    rotateBone('首', 0.03 * neck, 0, 0.05 * flip * neck);
    rotateBone('頭', 0.03 * up, 0.05 * flip * up, (0.14 * flip + wobble) * up);
    ahoge(0.25 * Math.sin(time * 9 - 0.38) * up);
    // A wide, open-mouthed smile from the mouth shape alone: the corner-lift morphs pull
    // the Tda V4X mouth into a wavy line, so they fade out while she beams.
    for (const name of ['口角上げ', 'にっこり', 'にこり']) scaleMorph(name, 1 - up);
    setMorph('ワ', 0.55 * up);
    setMorph('あ', 0.15 * up);
    setMorph('照れ', 0.5 * up);
    if (progress > 0.2) say(variant, 1, 'excited');
  }

  function surprised(progress, elapsed, variant = {}) {
    // A little jump back, both hands up near her mouth.
    const hands = span(progress, 0.04, 0.87, 0.13, 0.19);
    hop(progress, variant, 0.115, 0.6);
    offsetBone('センター', 0, 0, -0.3 * hands);
    for (const side of ['左', '右']) {
      faceReach(side, progress - sideDelay(side, variant, 0.012), 0.052, 0.87, 0.13, 0.19, 'gasp');
    }
    rotateBone('上半身', -0.06 * hands, 0, 0);
    setMorph('びっくり', 0.9 * span(progress, 0, 0.5, 0.06));
    setMorph('上', 0.6 * hands);
    setMorph('お', 0.4 * hands);
  }

  // ---- micro-expressions --------------------------------------------------------

  const MICRO = ['smile', 'brows', 'smug', 'pout', 'doubleBlink', 'lookAway', 'hum'];

  /** A brief flicker of feeling over the idle face. `progress` 0..1 over ~1.5 s. */
  function micro(type, progress, elapsed) {
    const weight = Math.sin(Math.min(1, Math.max(0, progress)) * Math.PI);
    switch (type) {
      case 'smile':
        setSmile(Math.max(0.12, 0.6 * weight));
        setMorph('照れ', 0.25 * weight);
        setMorph('なごみ', 0.2 * weight);
        break;
      case 'brows':
        setMorph('上', 0.7 * weight);
        rotateBone('頭', -0.03 * weight, 0, 0.04 * weight);
        break;
      case 'smug':
        setMorph('にやり', 0.55 * weight);
        setMorph('じと目', 0.2 * weight);
        break;
      case 'pout':
        setMorph('ω', 0.5 * weight);
        setMorph('照れ', 0.2 * weight);
        break;
      case 'doubleBlink': {
        const blink = Math.max(0, Math.sin(progress * Math.PI * 4));
        setMorph('まばたき', blink * 0.95);
        break;
      }
      case 'lookAway':
        rotateBone('両目', 0.04 * weight, 0.12 * weight, 0);
        rotateBone('頭', 0, 0.05 * weight, 0);
        break;
      default:
        setMorph('う', 0.25 * weight * (0.5 + 0.5 * Math.sin(elapsed * 9)));
        setMorph('まばたき', Math.max(blinkAmount(elapsed), 0.5 * weight));
    }
  }

  return {
    dance, idolPose, think, tidyHair, yawn, doze, sneeze, cheer, bored, shiver, skyLook,
    startle, bow, shakeHead, laugh, clap, shy, sad, pout, surprised, excited, micro, MICRO, scaleMorph, applyHop
  };
}

/** Phrases for the new actions, per language. */
export const GESTURE_PHRASES = {
  'zh-Hant': {
    dance: ['♪ 啦啦啦～', '一起跳吧！♪', '節奏來了～♪'],
    idol: ['Miku Miku～♪', '今天也是可愛的 Miku！', '耶～☆'],
    think: ['嗯……', '讓我想想…', '是什麼來著…'],
    idea: ['我知道了！', '想到了！☆', '原來如此！'],
    tidy: ['雙馬尾 OK！', '好，整齊了♪', '頭髮是偶像的生命！'],
    yawn: ['呼啊～…', '有點睏了…', '嗯…要休息一下嗎？'],
    doze: ['Zzz…', '嗯…蔥…', '呼…'],
    wake: ['我、我沒有睡著喔！', '咦？我剛剛睡著了？', '才、才沒有打瞌睡！'],
    sneezeWindUp: ['哈…哈……', '鼻子好癢…'],
    sneeze: ['哈啾！', '哈—啾！'],
    cheer: ['加油！', '今天也要努力喔！', '衝呀！'],
    excited: ['好開心～！', '嘿嘿，超開心的！', '耶～♪'],
    bored: ['陪我玩嘛～', '好無聊喔…', '在忙嗎？'],
    shiver: ['好、好冷…', '要穿暖一點才行…', '嗚…手好冰。'],
    rainFeel: ['在下雨呢…', '雨滴涼涼的。'],
    snowCatch: ['接到雪花了！', '雪好漂亮…'],
    thunder: ['呀！打雷了！', '嗚哇！好大聲…', '雷、雷聲好可怕…']
  },
  en: {
    dance: ['♪ La la la~', "Let's dance! ♪", 'Feel the beat~ ♪'],
    idol: ['Miku Miku~ ♪', 'Cute Miku, as always!', 'Yay~ ☆'],
    think: ['Hmm……', 'Let me think…', 'What was it again…'],
    idea: ['Got it!', 'I know! ☆', 'Oh, of course!'],
    tidy: ['Twintails: perfect!', 'All neat ♪', "Hair is an idol's life!"],
    yawn: ['Hwaah~…', 'Getting sleepy…', 'Mm… break time?'],
    doze: ['Zzz…', 'Mm… leeks…', 'Fuu…'],
    wake: ["I-I wasn't asleep!", 'Huh? Did I doze off?', "I was NOT napping!"],
    sneezeWindUp: ['Ha… ha……', 'My nose tickles…'],
    sneeze: ['Achoo!', 'Ha-CHOO!'],
    cheer: ["Let's go!", 'Do your best today!', 'Fight-o!'],
    excited: ['Yay~!', 'I’m so happy!', 'Ehehe~ ♪'],
    bored: ['Play with me~', "I'm bored…", 'Busy?'],
    shiver: ['S-so cold…', 'Wrap up warm…', 'Brr… my hands are icy.'],
    rainFeel: ["It's raining…", 'The rain feels cool.'],
    snowCatch: ['I caught a snowflake!', 'The snow is so pretty…'],
    thunder: ['Eek! Thunder!', 'Whoa! So loud…', "Th-thunder's scary…"]
  },
  ja: {
    dance: ['♪ ラララ～', '一緒に踊ろ！♪', 'ノってきた～♪'],
    idol: ['ミクミク～♪', '今日もかわいいミクだよ！', 'いぇーい☆'],
    think: ['うーん……', 'ちょっと考えさせて…', 'なんだっけ…'],
    idea: ['わかった！', 'ひらめいた！☆', 'なるほど！'],
    tidy: ['ツインテ、よし！', 'うん、きれいになった♪', '髪はアイドルの命！'],
    yawn: ['ふぁ～…', 'ちょっと眠くなってきた…', 'ん…休憩する？'],
    doze: ['すぅ…', 'ん…ネギ…', 'zzz…'],
    wake: ['ね、寝てないよ！', 'あれ？今寝てた？', 'い、居眠りなんてしてないもん！'],
    sneezeWindUp: ['は…は……', '鼻がむずむずする…'],
    sneeze: ['くしゅん！', 'はっくしゅん！'],
    cheer: ['がんばろー！', '今日もファイト！', 'いっくよー！'],
    excited: ['うれしい～！', 'えへへ、しあわせ！', 'やった～♪'],
    bored: ['あそぼ～', 'ひまだなぁ…', '忙しい？'],
    shiver: ['さ、さむい…', 'あったかくしないと…', 'うぅ…手が冷たい。'],
    rainFeel: ['雨だね…', '雨、ひんやりする。'],
    snowCatch: ['雪、つかまえた！', '雪きれい…'],
    thunder: ['きゃっ！雷！', 'わっ！すごい音…', 'か、雷こわい…']
  },
  ko: {
    dance: ['♪ 라라라~', '같이 춤추자! ♪', '리듬을 타 봐~ ♪'],
    idol: ['미쿠 미쿠~ ♪', '오늘도 귀여운 미쿠야!', '야호~ ☆'],
    think: ['으음……', '잠깐 생각해 볼게…', '뭐였더라…'],
    idea: ['알았어!', '생각났어! ☆', '아, 그렇구나!'],
    tidy: ['양 갈래 머리, 완벽!', '좋아, 깔끔해졌어 ♪', '머릿결은 아이돌의 생명이야!'],
    yawn: ['하암~…', '조금 졸리네…', '음… 잠깐 쉴까?'],
    doze: ['쿨쿨…', '으음… 대파…', '후우…'],
    wake: ['나, 안 잤어!', '어? 나 방금 졸았어?', '조, 졸고 있던 거 아니야!'],
    sneezeWindUp: ['에… 에……', '코가 간질간질해…'],
    sneeze: ['에취!', '에—취!'],
    cheer: ['힘내!', '오늘도 열심히 해 보자!', '가자!'],
    excited: ['신난다~!', '헤헤, 너무 좋아!', '야호~♪'],
    bored: ['나랑 놀자~', '심심해…', '바빠?'],
    shiver: ['추, 추워…', '따뜻하게 입어야겠어…', '으으… 손이 차가워.'],
    rainFeel: ['비가 오네…', '빗방울이 시원해.'],
    snowCatch: ['눈송이 잡았다!', '눈이 예뻐…'],
    thunder: ['꺅! 천둥이야!', '우와! 소리가 커…', '처, 천둥 무서워…']
  }
};
