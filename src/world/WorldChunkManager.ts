import * as THREE from 'three';
import { WORLD_CONFIG } from '../config/worldConfig';
import type { AssetManager, ModelName } from '../core/AssetManager';
import { chunkKey, generateChunk, type ChunkData, type IslandCollider, type IslandMarker } from './ChunkGenerator';

const WORLD_MODELS: ModelName[] = [
  'Sand_1',
  'Sand_2',
  'PalmTree',
  'Rock_4',
  'Building_1',
  'Bridge_2',
  'Lantern_1',
];

export class WorldChunkManager {
  private chunks = new Map<string, ChunkData>();
  private currentCx = Number.NaN;
  private currentCz = Number.NaN;

  private readonly root = new THREE.Group();
  private instancedMeshes = new Map<ModelName, THREE.InstancedMesh>();

  public activeColliders: IslandCollider[] = [];
  public activeMarkers: IslandMarker[] = [];

  private readonly dummy = new THREE.Object3D();
  private readonly chunkRadius: number;
  private readonly enableShadows: boolean;

  constructor(
    scene: THREE.Scene,
    private assets: AssetManager,
    isTouchDevice = false
  ) {
    this.chunkRadius = isTouchDevice ? 2 : WORLD_CONFIG.activeChunkRadius;
    this.enableShadows = !isTouchDevice;
    scene.add(this.root);
  }

  resetWorld(): void {
    this.chunks.clear();
    this.currentCx = Number.NaN;
    this.currentCz = Number.NaN;
    this.activeColliders = [];
    this.activeMarkers = [];
    for (const im of this.instancedMeshes.values()) {
      this.root.remove(im);
      im.dispose();
    }
    this.instancedMeshes.clear();
  }

  update(playerX: number, playerZ: number): void {
    const cx = Math.floor(playerX / WORLD_CONFIG.chunkSize);
    const cz = Math.floor(playerZ / WORLD_CONFIG.chunkSize);
    if (cx === this.currentCx && cz === this.currentCz) return;

    this.currentCx = cx;
    this.currentCz = cz;

    const r = this.chunkRadius;
    const needed = new Set<string>();

    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        const ncx = cx + dx;
        const ncz = cz + dz;
        const key = chunkKey(ncx, ncz);
        needed.add(key);
        if (!this.chunks.has(key)) {
          this.chunks.set(key, generateChunk(ncx, ncz));
        }
      }
    }

    for (const key of this.chunks.keys()) {
      if (!needed.has(key)) {
        this.chunks.delete(key);
      }
    }

    this.rebuildWorldBatches();
  }

  /** Shoreline foam and shallow turquoise lagoons are rendered natively inside OceanRenderer */
  updateVisuals(_time: number): void {
    // No per-frame geometric ring updates needed — zero extra draw calls!
  }

  private rebuildWorldBatches(): void {
    for (const im of this.instancedMeshes.values()) {
      this.root.remove(im);
      im.dispose();
    }
    this.instancedMeshes.clear();

    const buckets = new Map<ModelName, Array<{ x: number; y: number; z: number; rotY: number; scale: number }>>();
    for (const m of WORLD_MODELS) buckets.set(m, []);

    const colliders: IslandCollider[] = [];
    const markers: IslandMarker[] = [];

    for (const chunk of this.chunks.values()) {
      for (const p of chunk.props) {
        buckets.get(p.model)?.push(p);
      }
      for (const c of chunk.colliders) colliders.push(c);
      for (const m of chunk.markers) markers.push(m);
    }

    this.activeColliders = colliders;
    this.activeMarkers = markers;

    // Static voxel islands, trees, buildings, docks, rocks (<= 7 draw calls total)
    for (const model of WORLD_MODELS) {
      const list = buckets.get(model);
      if (!list || list.length === 0) continue;

      const geom = this.assets.getGeometry(model);
      const mat = this.assets.getMaterialForModel(model);
      const im = new THREE.InstancedMesh(geom, mat, list.length);
      im.castShadow = this.enableShadows && model !== 'Sand_2';
      im.receiveShadow = this.enableShadows;

      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        this.dummy.position.set(t.x, t.y, t.z);
        this.dummy.rotation.set(0, t.rotY, 0);
        this.dummy.scale.setScalar(t.scale);
        this.dummy.updateMatrix();
        im.setMatrixAt(i, this.dummy.matrix);
      }
      im.instanceMatrix.needsUpdate = true;
      this.instancedMeshes.set(model, im);
      this.root.add(im);
    }
  }
}
