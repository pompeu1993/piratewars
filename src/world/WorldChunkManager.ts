import * as THREE from 'three';
import { WORLD_CONFIG } from '../config/worldConfig';
import type { AssetManager, ModelName } from '../core/AssetManager';
import { chunkKey, generateChunk, type ChunkData, type IslandCollider, type IslandMarker } from './ChunkGenerator';
import { getWaveHeight } from './OceanWaveField';

const WORLD_MODELS: ModelName[] = [
  'Sand_1',
  'Sand_2',
  'PalmTree',
  'Rock_4',
  'Building_1',
  'Bridge_2',
  'Lantern_1',
];

interface SurfRingEntry {
  x: number;
  z: number;
  baseRadius: number;
  phase: number;
}

export class WorldChunkManager {
  private chunks = new Map<string, ChunkData>();
  private currentCx = Number.NaN;
  private currentCz = Number.NaN;

  private readonly root = new THREE.Group();
  private instancedMeshes = new Map<ModelName, THREE.InstancedMesh>();

  // Animated breaking-wave foam rings around every island & sea rock (2 rings per obstacle, 1 draw call!)
  private surfFoamMesh: THREE.InstancedMesh | null = null;
  private surfEntries: SurfRingEntry[] = [];
  private readonly surfGeom: THREE.RingGeometry;
  private readonly surfMat: THREE.MeshBasicMaterial;

  public activeColliders: IslandCollider[] = [];
  public activeMarkers: IslandMarker[] = [];

  private readonly dummy = new THREE.Object3D();

  constructor(
    scene: THREE.Scene,
    private assets: AssetManager
  ) {
    this.surfGeom = new THREE.RingGeometry(0.92, 1.08, 28);
    this.surfGeom.rotateX(-Math.PI / 2);
    this.surfMat = new THREE.MeshBasicMaterial({
      color: 0xeafaff,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    scene.add(this.root);
  }

  resetWorld(): void {
    this.chunks.clear();
    this.currentCx = Number.NaN;
    this.currentCz = Number.NaN;
    this.activeColliders = [];
    this.activeMarkers = [];
    this.surfEntries = [];
    for (const im of this.instancedMeshes.values()) {
      this.root.remove(im);
      im.dispose();
    }
    this.instancedMeshes.clear();
    if (this.surfFoamMesh) {
      this.root.remove(this.surfFoamMesh);
      this.surfFoamMesh.dispose();
      this.surfFoamMesh = null;
    }
  }

  update(playerX: number, playerZ: number): void {
    const cx = Math.floor(playerX / WORLD_CONFIG.chunkSize);
    const cz = Math.floor(playerZ / WORLD_CONFIG.chunkSize);
    if (cx === this.currentCx && cz === this.currentCz) return;

    this.currentCx = cx;
    this.currentCz = cz;

    const r = WORLD_CONFIG.activeChunkRadius;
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

  /** Animates rolling shoreline surf waves around all visible islands and sea stacks */
  updateVisuals(time: number): void {
    if (!this.surfFoamMesh || this.surfEntries.length === 0) return;

    let idx = 0;
    for (let i = 0; i < this.surfEntries.length; i++) {
      const e = this.surfEntries[i];
      const waveY = getWaveHeight(e.x, e.z, time) * 0.45;

      // Two out-of-phase breaking surf rings expanding/receding around the shoreline
      for (let layer = 0; layer < 2; layer++) {
        const cycle = (time * 0.42 + e.phase + layer * 0.5) % 1;
        const expand = 0.96 + cycle * 0.24;
        const radius = e.baseRadius * expand;
        this.dummy.position.set(e.x, 0.14 + waveY + (1 - cycle) * 0.08, e.z);
        this.dummy.rotation.set(0, e.phase * 6.28 + layer * 1.1, 0);
        this.dummy.scale.set(radius, 1, radius);
        this.dummy.updateMatrix();
        this.surfFoamMesh.setMatrixAt(idx++, this.dummy.matrix);
      }
    }
    this.surfFoamMesh.instanceMatrix.needsUpdate = true;
  }

  private rebuildWorldBatches(): void {
    for (const im of this.instancedMeshes.values()) {
      this.root.remove(im);
      im.dispose();
    }
    this.instancedMeshes.clear();

    if (this.surfFoamMesh) {
      this.root.remove(this.surfFoamMesh);
      this.surfFoamMesh.dispose();
      this.surfFoamMesh = null;
    }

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

    // 1. Static voxel islands, trees, buildings, docks, rocks (<= 7 draw calls total)
    for (const model of WORLD_MODELS) {
      const list = buckets.get(model);
      if (!list || list.length === 0) continue;

      const geom = this.assets.getGeometry(model);
      const mat = this.assets.getMaterialForModel(model);
      const im = new THREE.InstancedMesh(geom, mat, list.length);
      im.castShadow = model !== 'Sand_2';
      im.receiveShadow = true;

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

    // 2. Shoreline breaking-wave surf rings (2 concentric rings per island/reef in 1 InstancedMesh)
    this.surfEntries = colliders.map((c, idx) => ({
      x: c.x,
      z: c.z,
      baseRadius: c.radius * 1.06,
      phase: (idx * 0.37) % 1,
    }));

    if (this.surfEntries.length > 0) {
      this.surfFoamMesh = new THREE.InstancedMesh(
        this.surfGeom,
        this.surfMat,
        this.surfEntries.length * 2
      );
      this.surfFoamMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.surfFoamMesh.frustumCulled = false;
      this.root.add(this.surfFoamMesh);
      this.updateVisuals(0);
    }
  }
}
