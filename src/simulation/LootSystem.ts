import * as THREE from 'three';
import type { AssetManager } from '../core/AssetManager';
import type { EventBus } from '../core/EventBus';
import type { IslandCollider } from '../world/ChunkGenerator';
import type { ShipEntity } from './ShipEntity';

export interface SupplyDrop {
  id: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  value: number;
  isWild: boolean;
  age: number;
  bobPhase: number;
  group: THREE.Group;
  ringMesh: THREE.Mesh;
}

export class LootSystem {
  public readonly drops: SupplyDrop[] = [];
  private readonly root = new THREE.Group();

  constructor(
    scene: THREE.Scene,
    assets: AssetManager,
    events: EventBus
  ) {
    void assets;
    void events;
    scene.add(this.root);
  }

  spawnInitialWildSupplies(_centerX: number, _centerZ: number, _colliders: IslandCollider[]): void {
    // Crates removed from the sea map — Gold & Faction XP are earned directly through naval combat & rounds!
  }

  spawnSuppliesFromShip(_victim: ShipEntity): number {
    // No floating crates dropped into the ocean; combat bounties are awarded directly on destruction.
    return 0;
  }

  update(
    _dt: number,
    _time: number,
    _ships: ShipEntity[],
    _focusX: number,
    _focusZ: number,
    _colliders: IslandCollider[]
  ): void {
    if (this.drops.length > 0) {
      this.clearAll();
    }
  }

  clearAll(): void {
    while (this.drops.length > 0) {
      this.removeDropAt(this.drops.length - 1);
    }
  }

  private removeDropAt(idx: number): void {
    const d = this.drops[idx];
    this.root.remove(d.group);
    this.drops.splice(idx, 1);
  }
}
