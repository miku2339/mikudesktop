import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import * as THREE from '../Wallpaper/companion/vendor/three.module.js';
import { Parser } from '../Wallpaper/companion/vendor/libs/mmdparser.module.js';
import { createProps, hatFor, loadPropModels } from '../Wallpaper/companion/props.js';

const modelPath = process.env.MIKU_TDA_TEST_MODEL_PATH
  ?? new URL('../Wallpaper/assets/companion-model/tda/miku.pmx', import.meta.url);
const companionSource = fs.readFileSync(new URL('../Wallpaper/companion/companion.js', import.meta.url), 'utf8');

function objectLiteral(name, bindings = {}) {
  const start = companionSource.indexOf(`const ${name} =`);
  assert.notEqual(start, -1, `${name} must exist`);
  const open = companionSource.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < companionSource.length; index += 1) {
    if (companionSource[index] === '{') depth += 1;
    else if (companionSource[index] === '}') depth -= 1;
    if (depth === 0) {
      return Function(...Object.keys(bindings), `return (${companionSource.slice(open, index + 1)})`)(...Object.values(bindings));
    }
  }
  throw new Error(`Could not extract ${name}`);
}

function sourceFor(name) {
  const start = companionSource.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} must exist`);
  const body = companionSource.indexOf(') {', start) + 2;
  let depth = 0;
  for (let index = body; index < companionSource.length; index += 1) {
    if (companionSource[index] === '{') depth += 1;
    else if (companionSource[index] === '}') depth -= 1;
    if (depth === 0) return companionSource.slice(start, index + 1);
  }
  throw new Error(`Could not extract ${name}`);
}

function loadRig(path = modelPath) {
  const bytes = fs.readFileSync(path);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const parser = new Parser();
  const parsed = String(path).endsWith('.pmd') ? parser.parsePmd(buffer, true) : parser.parsePmx(buffer, true);
  const model = new THREE.Object3D();
  const allBones = parsed.bones.map(data => {
    const bone = new THREE.Bone();
    bone.name = data.name;
    return bone;
  });
  parsed.bones.forEach((data, index) => {
    const bone = allBones[index];
    bone.position.fromArray(data.position);
    if (data.parentIndex >= 0) {
      bone.position.sub(new THREE.Vector3().fromArray(parsed.bones[data.parentIndex].position));
      allBones[data.parentIndex].add(bone);
    } else {
      model.add(bone);
    }
  });
  model.scale.setScalar(0.93);
  const bones = new Map(allBones.map(bone => [bone.name, bone]));
  const restPose = new Map(allBones.map(bone => [bone, {
    position: bone.position.clone(), quaternion: bone.quaternion.clone(), scale: bone.scale.clone()
  }]));
  return { model, bones, parsed, restPose };
}

function rotateBone(rig, name, values) {
  const bone = rig.bones.get(name);
  if (bone) bone.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(...values, 'XYZ')));
}

function twistBone(rig, name, childName, angle) {
  const bone = rig.bones.get(name);
  const child = rig.bones.get(childName);
  const childRest = rig.restPose.get(child);
  if (!bone || !child || !childRest) return;
  const axis = childRest.position.clone();
  let parent = child.parent;
  while (parent && parent !== bone) {
    const rest = rig.restPose.get(parent);
    if (!rest) return;
    axis.multiply(rest.scale).applyQuaternion(rest.quaternion).add(rest.position);
    parent = parent.parent;
  }
  if (parent === bone) bone.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(axis.normalize(), angle));
}

function posedUmbrellaRig({ stride = 0, yaw = 0 } = {}) {
  const rig = loadRig();
  rotateBone(rig, '右腕', [-0.03 + 0.16 * stride, 0, 0.5]);
  rotateBone(rig, '右ひじ', [-0.04, -0.02, -0.12]);
  rotateBone(rig, '右手首', [-0.03, 0, 0.06]);
  const pose = objectLiteral('HOLD_POSES').umbrella;
  for (const [name, values] of Object.entries(pose)) rotateBone(rig, name, values);
  twistBone(rig, '右ひじ', '右手首', objectLiteral('HOLD_TWIST').umbrella);
  rig.model.rotation.y = yaw;
  rig.model.updateMatrixWorld(true);
  return rig;
}

function fistFrame(rig) {
  const at = name => rig.bones.get(`右${name}`).getWorldPosition(new THREE.Vector3());
  const index = at('人指１');
  const pinky = at('小指１');
  const middle = at('中指１');
  const middleTip = at('中指３');
  const wrist = at('手首');
  const axis = index.sub(pinky).normalize();
  const along = middle.clone().sub(wrist).addScaledVector(axis, -middle.clone().sub(wrist).dot(axis)).normalize();
  const inward = new THREE.Vector3().crossVectors(axis, along).normalize();
  if (middleTip.sub(middle).dot(inward) < 0) inward.negate();
  const center = wrist.clone().lerp(middle, 0.85).addScaledVector(inward, 0.14);
  return { axis, center };
}

function worldBoxCorners(root) {
  const points = [];
  root.traverse(child => {
    const geometry = child.isMesh && child.geometry;
    if (!geometry) return;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    for (const x of [geometry.boundingBox.min.x, geometry.boundingBox.max.x]) {
      for (const y of [geometry.boundingBox.min.y, geometry.boundingBox.max.y]) {
        for (const z of [geometry.boundingBox.min.z, geometry.boundingBox.max.z]) {
          points.push(new THREE.Vector3(x, y, z).applyMatrix4(child.matrixWorld));
        }
      }
    }
  });
  return points;
}

function canopyFit() {
  return Function(
    'THREE', 'PROP_FIT', 'umbrellaFitVectors',
    `${sourceFor('umbrellaCanopyLength')}; return umbrellaCanopyLength;`
  )(THREE, objectLiteral('PROP_FIT'), { offset: new THREE.Vector3() });
}

test('umbrella pose keeps its shaft upright and outside Miku on the right', () => {
  const rig = posedUmbrellaRig();
  const fist = fistFrame(rig);
  const head = rig.bones.get('頭').getWorldPosition(new THREE.Vector3());
  assert.ok(fist.axis.y > 0.82, `shaft points upward (axis ${fist.axis.toArray()}, grip ${fist.center.toArray()}, head ${head.toArray()})`);
  assert.ok(fist.axis.x > 0, `shaft leans towards her head (${fist.axis.toArray()})`);
  assert.ok(fist.center.x < head.x - 2.8, `grip stays to her right (${fist.center.x})`);
  assert.ok(fist.center.z > head.z + 0.35, `grip stays in front of her body (${fist.center.z})`);
});

test('walking and three-quarter turns keep the shaft on the same safe side', () => {
  for (const yaw of [-1.05, 0, 1.05]) {
    let previousAxis = null;
    for (const stride of [-1, 0, 1]) {
      const rig = posedUmbrellaRig({ stride, yaw });
      const fist = fistFrame(rig);
      const head = rig.bones.get('頭').getWorldPosition(new THREE.Vector3());
      const root = fist.center.clone().addScaledVector(fist.axis, -objectLiteral('PROP_FIT').umbrellaGrip);
      const atHeadHeight = root.clone().addScaledVector(fist.axis, (head.y - root.y) / fist.axis.y);
      const bodyClearance = Math.hypot(atHeadHeight.x - head.x, atHeadHeight.z - head.z);
      const toHead = head.clone().sub(root);
      const canopyOffset = Math.sqrt(Math.max(0, toHead.lengthSq() - toHead.dot(fist.axis) ** 2));
      assert.ok(fist.axis.y > 0.82, `shaft remains upright at stride ${stride}, yaw ${yaw}: ${fist.axis.toArray()}`);
      assert.ok(bodyClearance > 2.3, `shaft clears head and hair at stride ${stride}, yaw ${yaw}`);
      assert.ok(
        canopyOffset < objectLiteral('PROP_FIT').umbrellaCanopyRadius * 0.72,
        `head remains within the canopy projection at stride ${stride}, yaw ${yaw}`
      );
      if (previousAxis) assert.ok(previousAxis.dot(fist.axis) > 0.97, 'walking never flips the umbrella');
      previousAxis = fist.axis.clone();
    }
  }
});

test('minimum canopy clears the actual TDA crown hair vertex', () => {
  const rig = posedUmbrellaRig();
  const fist = fistFrame(rig);
  const constants = objectLiteral('PROP_FIT');
  const root = fist.center.clone().addScaledVector(fist.axis, -constants.umbrellaGrip);
  const hair = new THREE.Vector3().fromArray(rig.parsed.vertices[12721].position).multiplyScalar(0.93);
  const offset = hair.sub(root);
  const along = offset.dot(fist.axis);
  const radial = Math.sqrt(Math.max(0, offset.lengthSq() - along * along));
  const drop = constants.umbrellaCanopyDepth * Math.pow(
    Math.min(1, radial / constants.umbrellaCanopyRadius),
    1.48
  );
  assert.ok(radial < constants.umbrellaCanopyRadius, 'the TDA hair crown stays inside the canopy projection');
  assert.ok(constants.umbrellaLength - drop > along + 0.1, 'the minimum canopy surface clears TDA hair00 vertex 12721');
});

test('umbrella length clears the visible witch hat without disconnecting its canopy', () => {
  const rig = posedUmbrellaRig();
  const fist = fistFrame(rig);
  const props = createProps(THREE);
  const placement = objectLiteral('HAT_PLACEMENT').witch;
  props.wearHat('witch', rig.bones.get('頭'), placement);
  rig.model.updateMatrixWorld(true);

  const umbrella = props.hand.umbrella;
  umbrella.position.copy(fist.center).addScaledVector(fist.axis, -objectLiteral('PROP_FIT').umbrellaGrip);
  umbrella.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), fist.axis);

  const fit = canopyFit();
  let hatTopVertex = new THREE.Vector3(0, -Infinity, 0);
  props.hats.witch.traverse(child => {
    const positions = child.isMesh && child.geometry?.getAttribute('position');
    if (!positions) return;
    for (let index = 0; index < positions.count; index += 1) {
      const point = new THREE.Vector3().fromBufferAttribute(positions, index).applyMatrix4(child.matrixWorld);
      if (point.y > hatTopVertex.y) hatTopVertex = point;
    }
  });
  const obstruction = hatTopVertex;
  const length = fit(umbrella.position, fist.axis, obstruction, umbrella.userData);
  const apex = umbrella.position.clone().addScaledVector(fist.axis, length);
  const canopyDepth = umbrella.userData.canopyDepth ?? objectLiteral('PROP_FIT').umbrellaCanopyDepth;
  const canopyRadius = umbrella.userData.canopyRadius ?? objectLiteral('PROP_FIT').umbrellaCanopyRadius;
  const offset = obstruction.clone().sub(umbrella.position);
  const along = offset.dot(fist.axis);
  const radial = Math.sqrt(offset.lengthSq() - along * along);
  const canopyDrop = canopyDepth * Math.pow(Math.min(1, radial / canopyRadius), 1.48);

  assert.ok(length - canopyDrop > along + 0.15, 'the canopy surface clears the hat top');
  assert.ok(length > objectLiteral('PROP_FIT').umbrellaLength, 'the shaft extends to the raised canopy');
  assert.ok(apex.y < 24.5, 'the fitted canopy remains within the normal wallpaper framing');

  umbrella.userData.shaft.scale.y = length;
  umbrella.userData.shaft.position.y = length / 2;
  umbrella.userData.canopyHolder.position.y = length;
  umbrella.userData.canopyHolder.quaternion.identity();
  umbrella.updateMatrixWorld(true);
  const connected = umbrella.userData.canopyHolder.getWorldPosition(new THREE.Vector3());
  assert.ok(connected.distanceTo(apex) < 1e-6, 'the canopy stays attached to the shaft endpoint');

  const localHatTop = umbrella.worldToLocal(hatTopVertex.clone());
  const localDrop = canopyDepth * Math.pow(
    Math.min(1, Math.hypot(localHatTop.x, localHatTop.z) / canopyRadius),
    1.48
  );
  const localHead = umbrella.worldToLocal(
    rig.bones.get('頭').getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 1.6, 0))
  );
  assert.ok(
    Math.hypot(localHead.x, localHead.z) < canopyRadius * 0.65,
    'Miku head remains within the effective canopy projection'
  );
  assert.ok(localHatTop.y < length - localDrop - 0.1, 'the actual witch-hat tip clears the vinyl panel');
});

function readProps() {
  return loadPropModels(THREE, url => {
    const bytes = fs.readFileSync(url);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  });
}

test('the Santa brim sits on the Tda fringe in both the GLB and fallback hats', async () => {
  const assets = await readProps();
  assert.ok(assets.santa);
  const placements = objectLiteral('HAT_PLACEMENT');
  for (const models of [assets, {}]) {
    const head = new THREE.Bone();
    head.name = '頭';
    const model = new THREE.Group();
    model.add(head);
    model.userData.hasTdaHead = true;
    model.geometry = { userData: {} };
    model.skeleton = new THREE.Skeleton([head]);
    const { vertexShader, fragmentShader } = THREE.ShaderLib.phong;
    const hair = new THREE.ShaderMaterial({ vertexShader, fragmentShader });
    hair.name = 'hair00';
    model.material = [hair];
    const props = createProps(THREE, models, model);
    const state = {
      model,
      bones: new Map([['頭', head]]), wardrobe: { hat: 'auto' }, specialDays: { today: ['christmasSeason'] }
    };
    const update = Function(
      'state', 'props', 'sleepState', 'propState', 'HAT_PLACEMENT', 'hatFor', 'THREE', 'springs', 'reducedMotion',
      `${sourceFor('updateHat')}; return updateHat;`
    )(state, props, {}, { swing: {} }, placements, hatFor, THREE, { anchor: { v: 0 } }, { matches: true });
    update();
    const hat = props.hats.santa;
    assert.equal(props.wornHat, 'santa');
    assert.equal(hat.parent, head);
    assert.ok(hair.uniforms.brimStrength.value > 0);
    const box = new THREE.Box3().setFromObject(hat, true);
    assert.ok(box.min.y >= 1.60 && box.min.y <= 1.75, 'the lower cuff stays above the eyes');
    assert.ok(box.max.y < 4.95 && box.max.x - box.min.x < 3.9, 'the hat stays within the pigtails');
    const fitted = hat.matrix.clone();
    state.wardrobe.hat = 'none';
    update();
    assert.equal(hair.uniforms.brimStrength.value, 0);
    state.wardrobe.hat = 'santa';
    head.rotation.set(0.2, -0.35, 0.1);
    update();
    head.updateMatrixWorld(true);
    assert.ok(hat.matrix.equals(fitted), 'manual and seasonal hats keep the same fit when nodding');
    props.wearHat(null);
    state.model.userData.hasTdaHead = false;
    update();
    assert.deepEqual(hat.position.toArray(), placements.santa.position);
    assert.equal(hat.scale.x, placements.santa.scale);
  }
});

function tdaHairMeshes(parsed) {
  const head = new THREE.Vector3(...parsed.bones.find(b => b.name === '頭').position);
  const points = parsed.vertices.map(v => new THREE.Vector3(...v.position).sub(head));
  const crown = [];
  const tails = [];
  let start = 0;
  for (const material of parsed.materials) {
    const end = start + material.faceCount;
    if (/^hair0[01]$/.test(material.name)) {
      for (let i = start; i < end; i++) {
        const ids = parsed.faces[i].indices;
        const pigtail = ids.some(id => parsed.vertices[id].skinIndices.some((b, j) =>
          parsed.vertices[id].skinWeights[j] > 0 && /^[左右]髪/.test(parsed.bones[b]?.name)));
        (pigtail ? tails : crown).push(...ids);
      }
    }
    start = end;
  }
  const mesh = faces => new THREE.Mesh(new THREE.BufferGeometry().setFromPoints(points).setIndex(faces),
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  return { hair: mesh(crown), pigtails: mesh(tails) };
}

for (const [name, path] of [['Tda', modelPath], ['V4X', process.env.MIKU_V4X_TEST_MODEL_PATH]]) {
  test(`Santa cuff contacts the ${name} hair around the head`, { skip: !path || !fs.existsSync(path) }, async () => {
    const { hair } = tdaHairMeshes(loadRig(path).parsed);
    for (const assets of [await readProps(), {}]) {
      const props = createProps(THREE, assets, { userData: { hasTdaHead: true } });
      props.wearHat('santa', new THREE.Bone(), objectLiteral('HAT_PLACEMENT').santa.tda);
      const hat = props.hats.santa;
      hat.updateMatrixWorld(true);
      hat.traverse(mesh => {
        if (mesh.isMesh) {
          mesh.material.side = THREE.DoubleSide;
          mesh.raycast = THREE.Mesh.prototype.raycast;
        }
      });
      for (let degrees = 0; degrees < 360; degrees += 15) {
        const angle = THREE.MathUtils.degToRad(degrees);
        const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle)));
        const contact = [1.78, 1.84, 1.88, 1.92, 1.98, 2.02].some(y => {
          ray.ray.origin.y = y;
          const surface = ray.intersectObject(hair).at(-1)?.distance;
          const cuff = ray.intersectObject(hat).filter(hit => hit.distance > 0.82);
          return cuff[0]?.distance < surface && surface < cuff.at(-1)?.distance;
        });
        assert.ok(contact, `${assets.santa ? 'GLB' : 'fallback'} cuff misses hair at ${degrees}°`);
      }
    }
  });

  test(`knit and witch hats clear the ${name} pigtails and the party hat rests on hair`, {
    skip: !path || !fs.existsSync(path)
  }, async () => {
    const { hair, pigtails } = tdaHairMeshes(loadRig(path).parsed);
    const placements = objectLiteral('HAT_PLACEMENT');
    const down = new THREE.Vector3(0, -1, 0);
    const up = new THREE.Vector3(0, 1, 0);
    const ray = new THREE.Raycaster();
    const from = new THREE.Vector3();
    const cast = (x, y, z, direction, mesh) => {
      ray.set(from.set(x, y, z), direction);
      return ray.intersectObject(mesh)[0]?.point.y;
    };
    const pigtailPeaks = [];
    for (let x = -2.35; x <= 2.35; x += 0.1) {
      for (let z = -1.6; z <= -0.3; z += 0.1) {
        const top = cast(x, 5, z, down, pigtails);
        if (top > 1.7) pigtailPeaks.push([x, z, top]);
      }
    }
    assert.ok(pigtailPeaks.length > 0);
    for (const assets of [await readProps(), {}]) {
      const props = createProps(THREE, assets, { userData: { hasTdaHead: true } });
      const head = new THREE.Bone();
      const kind = assets.beanie ? 'GLB' : 'fallback';
      const wear = name => {
        props.wearHat(name, head, placements[name].tda);
        const hat = props.hats[name];
        head.updateMatrixWorld(true);
        hat.traverse(mesh => {
          if (!mesh.isMesh) return;
          mesh.material.side = THREE.DoubleSide;
          mesh.raycast = THREE.Mesh.prototype.raycast;
        });
        return hat;
      };
      for (const hatName of ['beanie', 'witch']) {
        const hat = wear(hatName);
        for (const [x, z, top] of pigtailPeaks) {
          const cap = cast(x, 7, z, down, hat);
          assert.ok(cap === undefined || top - cap < 0.05,
            `${kind} ${hatName} is crossed by a pigtail at ${x.toFixed(2)}, ${z.toFixed(2)}`);
        }
      }
      const hat = wear('party');
      const contacts = [];
      for (let x = -0.4; x <= 0.7; x += 0.1) {
        for (let z = -0.75; z <= 0.15; z += 0.1) {
          const base = cast(x, 2, z, up, hat);
          if (base !== undefined) contacts.push(base - cast(x, 5, z, down, hair));
        }
      }
      assert.ok(Math.min(...contacts) <= 0 && Math.max(...contacts) < 0.19,
        `${kind} party-hat base must meet the curved crown`);
    }
  });
}

test('both Santa crowns enclose the V4X hair clips', { skip: !process.env.MIKU_V4X_TEST_MODEL_PATH }, async () => {
  const { parsed } = loadRig(process.env.MIKU_V4X_TEST_MODEL_PATH);
  const head = new THREE.Vector3(...parsed.bones.find(b => b.name === '頭').position);
  const vertices = parsed.vertices.map(v => new THREE.Vector3(...v.position).sub(head));
  const tips = vertices.filter(p => p.y > 2.9 && Math.abs(p.x) > 0.8);
  // A long straight clip edge can cross the cloth even when both ends are covered.
  const clip = parsed.materials.find(m => m.name === 'body_LED_pink');
  assert.ok(clip);
  const first = parsed.materials.slice(0, parsed.materials.indexOf(clip)).reduce((n, m) => n + m.faceCount, 0);
  for (const { indices } of parsed.faces.slice(first, first + clip.faceCount)) {
    for (const [i, a] of indices.entries()) {
      const b = indices[(i + 1) % 3];
      if (vertices[a].y < 2.9 || vertices[b].y >= 2.9) continue;
      for (const t of [0.25, 0.5, 0.625, 0.75]) tips.push(vertices[a].clone().lerp(vertices[b], t));
    }
  }
  assert.ok(tips.some(p => p.x < 0) && tips.some(p => p.x > 0));
  const assets = await readProps();
  for (const models of [assets, {}]) {
    const props = createProps(THREE, models, { userData: { hasTdaHead: true } });
    props.wearHat('santa', new THREE.Bone(), objectLiteral('HAT_PLACEMENT').santa.tda);
    const hat = props.hats.santa;
    hat.updateMatrixWorld(true);
    for (const tip of tips) {
      const radial = new THREE.Vector3(tip.x, 0, tip.z).normalize();
      const ray = new THREE.Raycaster(tip.clone().addScaledVector(radial, 3), radial.negate(), 0, 2.98);
      const hits = [];
      hat.traverse(child => {
        if (child.isMesh) THREE.Mesh.prototype.raycast.call(child, ray, hits);
      });
      assert.ok(hits.length > 0, `clip protrudes at ${tip.toArray()}`);
    }
  }
});

test('the party hat rests on the Animasa crown without changing Tda placement', { skip: !process.env.MIKU_ANIMASA_TEST_MODEL_PATH }, () => {
  const rig = loadRig(process.env.MIKU_ANIMASA_TEST_MODEL_PATH);
  const placements = objectLiteral('HAT_PLACEMENT');
  const props = createProps(THREE);
  rig.wardrobe = { hat: 'party' };
  rig.model.geometry = { userData: { MMD: rig.parsed.metadata } };
  const update = Function(
    'state', 'props', 'sleepState', 'propState', 'HAT_PLACEMENT',
    `${sourceFor('updateHat')}; return updateHat;`
  )(rig, props, {}, { swing: {} }, placements);
  update();
  const head = rig.parsed.bones.find(bone => bone.name === '頭').position;
  const { x, y, z } = props.hats.party.position;
  const crown = Math.max(...rig.parsed.vertices
    .filter(({ position }) => Math.hypot(position[0] - head[0] - x, position[2] - head[2] - z) < 0.2)
    .map(({ position }) => position[1] - head[1]));
  assert.ok(Math.abs(y - crown) < 0.1, `base ${y}, crown ${crown}`);
  props.wearHat(null);
  rig.model.geometry.userData.MMD = { format: 'pmx' };
  update();
  assert.deepEqual(props.hats.party.position.toArray(), placements.party.position);
});

test('the fitted canopy follows the GLB crown and moving decorations without lifting to brim-box corners', async () => {
  const assets = await readProps();
  const rig = posedUmbrellaRig();
  rig.model.userData.hasTdaHead = true;
  const props = createProps(THREE, assets, rig.model);
  const constants = objectLiteral('PROP_FIT');
  const fit = Function(
    'THREE', 'PROP_FIT', 'umbrellaFitVectors', 'hatLocalClearancePoints',
    ['wornHatClearancePoints', 'umbrellaCanopyLength', 'wornHatCanopyLength'].map(sourceFor).join('\n')
      + '\nreturn wornHatCanopyLength;'
  )(THREE, constants, objectLiteral('umbrellaFitVectors', { THREE }), new WeakMap());
  const fist = fistFrame(rig);
  const root = fist.center.clone().addScaledVector(fist.axis, -constants.umbrellaGrip);
  const head = rig.bones.get('頭');
  const metadata = props.hand.umbrella.userData;
  const exact = canopyFit();
  const vertex = new THREE.Vector3();
  for (const [name, placement] of Object.entries(objectLiteral('HAT_PLACEMENT'))) {
    assert.ok(assets[name], name);
    const hat = props.hats[name];
    props.wearHat(name, head, placement.tda ?? placement);
    for (const roll of [0, -0.2, 0.2]) {
      head.rotation.set(roll * 0.8, -roll * 0.7, roll);
      props.ornament.rotation.z = -roll;
      const fitted = fit(root, fist.axis, hat, metadata);
      let required = constants.umbrellaLength;
      hat.traverse(child => {
        if (!child.isMesh) return;
        const positions = child.geometry.getAttribute('position');
        for (let i = 0; i < positions.count; i += 1) {
          vertex.fromBufferAttribute(positions, i).applyMatrix4(child.matrixWorld);
          required = Math.max(required, exact(root, fist.axis, vertex, metadata));
        }
      });
      assert.ok(Math.abs(fitted - required) < 0.08, `${name} roll ${roll}: fitted ${fitted}, required ${required}`);
      assert.ok(root.y + fitted * fist.axis.y < 24.5, `${name} keeps the apex in frame`);
    }
    hat.visible = false;
    assert.equal(fit(root, fist.axis, hat, metadata), constants.umbrellaLength);
  }
});

test('tilted Santa hat stays below the canopy support envelope', () => {
  const rig = posedUmbrellaRig();
  const fist = fistFrame(rig);
  const props = createProps(THREE);
  const umbrella = props.hand.umbrella;
  const fit = canopyFit();
  const constants = objectLiteral('PROP_FIT');
  const depth = umbrella.userData.canopyDepth ?? constants.umbrellaCanopyDepth;
  const radius = umbrella.userData.canopyRadius ?? constants.umbrellaCanopyRadius;
  props.wearHat('santa', rig.bones.get('頭'), objectLiteral('HAT_PLACEMENT').santa);
  umbrella.position.copy(fist.center).addScaledVector(fist.axis, -constants.umbrellaGrip);
  umbrella.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), fist.axis);

  for (const [pitch, yaw, roll] of [[0, 0, 0], [0.18, -0.12, 0.2], [-0.16, 0.14, -0.22]]) {
    rig.bones.get('頭').rotation.set(pitch, yaw, roll);
    rig.model.updateMatrixWorld(true);
    let length = constants.umbrellaLength;
    for (const point of worldBoxCorners(props.hats.santa)) {
      length = Math.max(length, fit(umbrella.position, fist.axis, point, umbrella.userData));
    }
    umbrella.userData.canopyHolder.position.y = length;
    umbrella.userData.canopyHolder.quaternion.identity();
    umbrella.updateMatrixWorld(true);

    props.hats.santa.traverse(child => {
      const positions = child.isMesh && child.geometry?.getAttribute('position');
      if (!positions) return;
      for (let index = 0; index < positions.count; index += 1) {
        const world = new THREE.Vector3().fromBufferAttribute(positions, index).applyMatrix4(child.matrixWorld);
        const local = umbrella.worldToLocal(world);
        const drop = depth * Math.pow(Math.min(1, Math.hypot(local.x, local.z) / radius), 1.48);
        assert.ok(local.y < length - drop, `Santa hat clears at head rotation ${pitch},${yaw},${roll}`);
      }
    });
  }
});

function holdProp(rig, yaw, name, assets = {}) {
  rotateBone(rig, '右腕', [-0.03, 0, 0.5]);
  rotateBone(rig, '右ひじ', [-0.04, -0.02, -0.12]);
  rotateBone(rig, '右手首', [-0.03, 0, 0.06]);
  rig.model.rotation.y = yaw;
  rig.model.geometry = {
    userData: { MMD: { format: rig.parsed.metadata.format } },
    attributes: { position: { count: rig.parsed.vertices.length } }
  };

  const props = createProps(THREE, assets, rig.model);
  const bindings = {
    THREE,
    state: rig,
    props,
    propState: { shown: name, hold: { x: 1 } },
    identityRotation: new THREE.Quaternion(),
    hatLocalClearancePoints: new WeakMap(),
    sleepState: { lying: false },
    easeBetween: THREE.MathUtils.smoothstep,
    setMorph: () => {},
    rotateBone: (bone, x, y, z, weight = 1) => rotateBone(rig, bone, [x * weight, y * weight, z * weight]),
    twistBone: (bone, child, angle, weight = 1) => twistBone(rig, bone, child, angle * weight)
  };
  for (const name of ['HOLD_POSES', 'HOLD_GRIPS', 'HOLD_TWIST', 'GRIP_THUMB', 'GRIP_CENTER', 'PROP_FIT', 'FINGER_CURL']) {
    bindings[name] = objectLiteral(name);
  }
  bindings.THIN_GRIP = objectLiteral('THIN_GRIP');
  bindings.TDA_GRIPS = objectLiteral('TDA_GRIPS', bindings);
  for (const name of ['fistVectors', 'propVectors', 'sipVectors', 'umbrellaFitVectors']) bindings[name] = objectLiteral(name, { THREE });
  const sources = [
    'drinkSipAmount', 'applyHoldPose', 'curlFingers', 'gripShape',
    'gripThumb', 'fistFrame', 'pointAlong', 'orientAlong', 'positionInGrip', 'guideSip', 'rotateSipJoint',
    'wornHatClearancePoints', 'wornHatCanopyLength', 'umbrellaCanopyLength', 'placeHandProps'
  ].map(sourceFor).join('\n');
  Function(...Object.keys(bindings), `${sources}
    applyHoldPose(propState.shown, 1, 6.8);
    state.model.updateMatrixWorld(true);
    placeHandProps(6.8);
  `)(...Object.values(bindings));
  return props;
}

for (const [name, path, lips] of [
  ['Tda', modelPath, [4286, 4462]],
  ['V4X', process.env.MIKU_V4X_TEST_MODEL_PATH, [130, 307]]
]) {
  test(`${name} umbrella shaft passes outside the witch brim`, {
    skip: !path || !fs.existsSync(path)
  }, async () => {
    for (const assets of [await readProps(), {}]) {
      const rig = loadRig(path);
      rig.model.userData = { hasTdaHead: true, isTdaV4X: name === 'V4X' };
      const props = holdProp(rig, 0, 'umbrella', assets);
      const umbrella = props.hand.umbrella;
      const head = rig.bones.get('頭');
      props.wearHat('witch', head, objectLiteral('HAT_PLACEMENT').witch.tda);
      const hat = props.hats.witch;
      hat.traverse(child => {
        if (!child.isMesh) return;
        child.material.side = THREE.DoubleSide;
        child.raycast = THREE.Mesh.prototype.raycast;
      });
      const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(umbrella.quaternion);
      const ray = new THREE.Raycaster(umbrella.position, axis, 0, umbrella.userData.canopyHolder.position.y);
      for (const roll of [-0.12, 0, 0.12]) {
        head.rotation.set(0.06, -roll, roll);
        rig.model.updateMatrixWorld(true);
        assert.equal(ray.intersectObject(hat).length, 0, `shaft crosses brim at roll ${roll}`);
      }
    }
  });

  test(`${name} keeps the straw at the lips and the cup in the grip while turning`, {
    skip: !path || !fs.existsSync(path)
  }, async () => {
    const rig = loadRig(path);
    const { parsed, model, bones } = rig;
    model.userData = { hasTdaHead: true, isTdaV4X: name === 'V4X' };
    const head = bones.get('頭');
    const bindHead = new THREE.Vector3(...parsed.bones.find(bone => bone.name === '頭').position);
    const mouth = parsed.morphs.find(m => m.name === 'う');
    const lipPoints = lips.map(index => {
      const vertex = parsed.vertices[index];
      assert.equal(parsed.bones[vertex.skinIndices[0]].name, '頭');
      const displacement = mouth.elements.find(item => item.index === index).position;
      return new THREE.Vector3(...vertex.position).sub(bindHead).addScaledVector(new THREE.Vector3(...displacement), 0.5);
    });
    model.getVertexPosition = (index, target) =>
      model.worldToLocal(head.localToWorld(target.copy(lipPoints[lips.indexOf(index)])));
    const midpoint = lipPoints[0].clone().lerp(lipPoints[1], 0.5);
    for (const assets of [await readProps(), {}]) {
      for (const yaw of [-0.65, 0, 0.65]) {
        for (const [bone, rest] of rig.restPose) bone.quaternion.copy(rest.quaternion);
        rotateBone(rig, '上半身', [0, yaw * 0.12, -yaw * 0.04]);
        rotateBone(rig, '頭', [0.02, -yaw * 0.24, yaw * 0.12]);
        const cup = holdProp(rig, yaw, 'drink', assets).hand.drink;
        const lip = head.localToWorld(midpoint.clone());
        // Sample the top ring on the real straw, including the fallback's root scale.
        const straw = new THREE.Vector3();
        const point = new THREE.Vector3();
        let count = 0;
        cup.updateMatrixWorld(true);
        cup.traverse(child => {
          if (!child.isMesh) return;
          const positions = child.geometry.getAttribute('position');
          for (let i = 0; i < positions.count; i++) {
            point.fromBufferAttribute(positions, i).applyMatrix4(child.matrixWorld);
            if (cup.worldToLocal(point.clone()).y * cup.scale.y < 1.44) continue;
            straw.add(point);
            count++;
          }
        });
        assert.ok(count > 0);
        straw.divideScalar(count);
        assert.ok(straw.distanceTo(lip) < 0.045, `missed by ${straw.distanceTo(lip)} at ${yaw}`);
        const { center, axis } = fistFrame(rig);
        const cupCenter = new THREE.Vector3(0, 0.34, 0).applyQuaternion(cup.quaternion).add(cup.position);
        const gripDistance = cupCenter.distanceTo(center);
        assert.ok(gripDistance > 0.29 && gripDistance < 0.40, 'fist stays beside the cup');
        assert.ok(new THREE.Vector3(0, 1, 0).applyQuaternion(cup.quaternion).dot(axis) > 0.999);
      }
    }
  });
}

const animasa = process.env.MIKU_ANIMASA_TEST_MODEL_PATH;
test('Animasa reaches the lip with the straw facing front and while turning', { skip: !animasa }, () => {
  let firstTip;
  for (const yaw of [0, -0.45, 0.45]) {
    const rig = loadRig(animasa);
    const cup = holdProp(rig, yaw, 'drink').hand.drink;
    assert.ok(cup.visible);
    const head = rig.bones.get('頭');
    const straw = cup.children.find(child => child.geometry.parameters.radiusTop === 0.07);
    const tip = head.worldToLocal(straw.localToWorld(new THREE.Vector3(0, straw.geometry.parameters.height / 2, 0)));

    const { bones, morphs, vertices } = rig.parsed;
    // Animasa's front lip vertex, fully weighted to the head, at the sip's う influence.
    const lipVertex = 12006;
    const lipMorph = morphs.find(morph => morph.name === 'う').elements.find(
      element => morphs[0].elements[element.index].index === lipVertex
    );
    const lip = new THREE.Vector3().fromArray(vertices[lipVertex].position)
      .addScaledVector(new THREE.Vector3().fromArray(lipMorph.position), 0.5)
      .sub(new THREE.Vector3().fromArray(bones[vertices[lipVertex].skinIndices[0]].position));
    const distance = tip.distanceTo(lip);
    assert.ok(distance < 0.15, `straw misses the lip at yaw ${yaw}: ${distance}`);
    if (firstTip) assert.ok(tip.distanceTo(firstTip) < 1e-6, 'turning changes where the straw meets the mouth');
    firstTip ??= tip;
  }
});
