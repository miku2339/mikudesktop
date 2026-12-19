import * as THREE from 'three';
import { MMDLoader } from './vendor/loaders/MMDLoader.js';
import { MMDParser } from './vendor/libs/mmdparser.module.js';
import { applyFaceMaterials } from './face-materials.js';
import { applyFaceStyle } from './face-style.js';

const TDA_MODEL_URL = '../assets/companion-model/tda/miku.pmx';

export async function loadCompanionModel() {
  const url = TDA_MODEL_URL;
  const response = await fetch(url);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Model could not be loaded: HTTP ${response.status}`);

  const buffer = await response.arrayBuffer();
  const parser = new MMDParser.Parser();
  const data = parser.parsePmx(buffer, true);

  const manager = new THREE.LoadingManager();
  const texturesReady = new Promise((resolve, reject) => {
    manager.onLoad = resolve;
    manager.onError = asset => reject(new Error(`Model texture could not be loaded: ${asset}`));
  });
  const loader = new MMDLoader(manager);
  const resourcePath = url.slice(0, url.lastIndexOf('/') + 1);
  const model = loader.meshBuilder.build(data, resourcePath);
  await texturesReady;
  applyFaceStyle(model);
  applyFaceMaterials(model);
  return { model, url, name: data.metadata.modelName || 'Tda Miku' };
}
