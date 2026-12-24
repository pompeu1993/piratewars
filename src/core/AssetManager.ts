import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export type ModelName =
  | 'Boat'
  | 'Bridge_2'
  | 'Building_1'
  | 'Chest'
  | 'Lantern_1'
  | 'Paddle'
  | 'PalmTree'
  | 'Rock_4'
  | 'Rowboat'
  | 'Sand_1'
  | 'Sand_2';

export type MaterialName = 'M_Boat' | 'M_Buildings' | 'M_PropsA' | 'M_PropsB';

interface ManifestModelEntry {
  file: string;
  material: MaterialName;
  texture: string;
  vertices: number;
  triangles: number;
  size: { x: number; y: number; z: number };
}

interface AssetManifest {
  materials: Record<MaterialName, string>;
  models: Record<ModelName, ManifestModelEntry>;
}

export class AssetManager {
  private geometries = new Map<ModelName, THREE.BufferGeometry>();
  private materials = new Map<MaterialName, THREE.MeshStandardMaterial>();
  private modelToMaterial = new Map<ModelName, MaterialName>();
  private manifest!: AssetManifest;

  async loadAll(renderer: THREE.WebGLRenderer, onProgress?: (pct: number, label: string) => void): Promise<void> {
    onProgress?.(5, 'Lendo manifesto de assets...');
    const res = await fetch('/assets/manifest.json');
    if (!res.ok) {
      throw new Error(`Falha ao carregar manifest.json (${res.status})`);
    }
    this.manifest = (await res.json()) as AssetManifest;

    const texLoader = new THREE.TextureLoader();
    const gltfLoader = new GLTFLoader();
    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    // 1. Load 4 shared WebP textures once
    const matEntries = Object.entries(this.manifest.materials) as [MaterialName, string][];
    let loadedCount = 0;
    const modelEntries = Object.entries(this.manifest.models) as [ModelName, ManifestModelEntry][];
    const totalTasks = matEntries.length + modelEntries.length;

    await Promise.all(
      matEntries.map(async ([matName, texFile]) => {
        const tex = await texLoader.loadAsync(`/assets/textures/${texFile}`);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = maxAniso;
        tex.flipY = false; // glTF 2.0 UV convention (V already flipped in pipeline)
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.needsUpdate = true;

        const mat = new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.86,
          metalness: 0.04,
          flatShading: false,
        });
        this.materials.set(matName, mat);
        loadedCount++;
        onProgress?.(10 + Math.round((loadedCount / totalTasks) * 90), `Textura ${matName}`);
      })
    );

    // 2. Load 11 normalized GLB geometries
    await Promise.all(
      modelEntries.map(async ([modelName, entry]) => {
        const gltf = await gltfLoader.loadAsync(`/assets/${entry.file}`);
        let foundGeom: THREE.BufferGeometry | null = null;
        gltf.scene.traverse((obj) => {
          if (!foundGeom && obj instanceof THREE.Mesh) {
            foundGeom = obj.geometry;
          }
        });
        if (!foundGeom) {
          throw new Error(`Nenhuma geometria encontrada em ${entry.file}`);
        }
        this.geometries.set(modelName, foundGeom);
        this.modelToMaterial.set(modelName, entry.material);
        loadedCount++;
        onProgress?.(10 + Math.round((loadedCount / totalTasks) * 90), `Modelo ${modelName}`);
      })
    );
  }

  getGeometry(name: ModelName): THREE.BufferGeometry {
    const geom = this.geometries.get(name);
    if (!geom) throw new Error(`Geometria não carregada: ${name}`);
    return geom;
  }

  getMaterialForModel(name: ModelName): THREE.MeshStandardMaterial {
    const matName = this.modelToMaterial.get(name);
    if (!matName) throw new Error(`Material não mapeado para: ${name}`);
    const mat = this.materials.get(matName);
    if (!mat) throw new Error(`Material não carregado: ${matName}`);
    return mat;
  }

  createMesh(name: ModelName, castShadow = true, receiveShadow = true): THREE.Mesh {
    const mesh = new THREE.Mesh(this.getGeometry(name), this.getMaterialForModel(name));
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    return mesh;
  }

  getModelSize(name: ModelName): { x: number; y: number; z: number } {
    return this.manifest.models[name].size;
  }
}
