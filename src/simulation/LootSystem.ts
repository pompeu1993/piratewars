import * as THREE from 'three';
import { COMBAT_CONFIG } from '../config/balance';
import type { AssetManager } from '../core/AssetManager';
import type { EventBus } from '../core/EventBus';
import type { IslandCollider } from '../world/ChunkGenerator';
import { sampleWave } from '../world/OceanWaveField';
import { DUTCHMAN_CONFIG, type ShipEntity } from './ShipEntity';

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

let nextDropId = 1;

const WILD_SUPPLY_TARGET = 32;
const WILD_MIN_DIST = 34;
const WILD_MAX_DIST = 195;
const WILD_DESPAWN_DIST = 235;

export class LootSystem {
  public readonly drops: SupplyDrop[] = [];
  private readonly root = new THREE.Group();
  private readonly ringGeom: THREE.RingGeometry;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private wildSpawnTimer = 0;

  constructor(
    scene: THREE.Scene,
    private assets: AssetManager,
    private events: EventBus
  ) {
    this.ringGeom = new THREE.RingGeometry(0.68, 0.96, 16);
    this.ringGeom.rotateX(-Math.PI / 2);
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0xffd54f,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    scene.add(this.root);
  }

  private createDrop(
    x: number,
    z: number,
    vx: number,
    vz: number,
    value: number,
    isWild: boolean
  ): SupplyDrop {
    const group = new THREE.Group();
    const chest = this.assets.createMesh('Chest', true, true);
    const chestScale = value > 1 ? 1.55 : 1.25;
    chest.scale.setScalar(chestScale);
    chest.position.y = -0.15;
    group.add(chest);

    const ringMesh = new THREE.Mesh(this.ringGeom, this.ringMat);
    ringMesh.position.y = 0.08;
    ringMesh.scale.setScalar(chestScale * 1.1);
    group.add(ringMesh);

    group.position.set(x, 0, z);
    this.root.add(group);

    const drop: SupplyDrop = {
      id: nextDropId++,
      x,
      y: 0,
      z,
      vx,
      vz,
      value,
      isWild,
      age: isWild ? 1.0 : 0, // Wild chests are immediately collectible
      bobPhase: Math.random() * Math.PI * 2,
      group,
      ringMesh,
    };
    this.drops.push(drop);
    return drop;
  }

  spawnInitialWildSupplies(centerX: number, centerZ: number, colliders: IslandCollider[]): void {
    // Scatter crates both nearby (immediately visible) and across the open map
    for (let i = 0; i < WILD_SUPPLY_TARGET; i++) {
      const near = i < 8;
      const minD = near ? 24 : WILD_MIN_DIST;
      const maxD = near ? 76 : WILD_MAX_DIST;
      this.trySpawnWildSupply(centerX, centerZ, minD, maxD, colliders);
    }
  }

  private trySpawnWildSupply(
    centerX: number,
    centerZ: number,
    minDist: number,
    maxDist: number,
    colliders: IslandCollider[]
  ): boolean {
    for (let attempt = 0; attempt < 6; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = minDist + Math.random() * (maxDist - minDist);
      const x = centerX + Math.sin(angle) * dist;
      const z = centerZ + Math.cos(angle) * dist;

      // Avoid islands/rocks
      let blocked = false;
      for (let i = 0; i < colliders.length; i++) {
        const c = colliders[i];
        const r = c.radius + 7;
        if ((x - c.x) * (x - c.x) + (z - c.z) * (z - c.z) < r * r) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      // Avoid clumping directly on top of another supply crate
      let tooClose = false;
      for (let i = 0; i < this.drops.length; i++) {
        const d = this.drops[i];
        if ((x - d.x) * (x - d.x) + (z - d.z) * (z - d.z) < 16 * 16) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      this.createDrop(x, z, 0, 0, 1, true);
      return true;
    }
    return false;
  }

  spawnSuppliesFromShip(victim: ShipEntity): number {
    const chestCount = Math.min(
      7,
      Math.max(2, Math.round(1.5 + victim.stats.tier * 1.0 + victim.supplies * 0.08))
    );
    const valuePerChest = 1;

    for (let i = 0; i < chestCount; i++) {
      const angle = (i / chestCount) * Math.PI * 2 + Math.random() * 0.6;
      const spread = 1.6 + Math.random() * (victim.stats.effectiveLength * 0.55);
      const speed = 3.2 + Math.random() * 3.5;
      const x = victim.x + Math.cos(angle) * spread;
      const z = victim.z + Math.sin(angle) * spread;
      this.createDrop(x, z, Math.cos(angle) * speed, Math.sin(angle) * speed, valuePerChest, false);
    }

    return chestCount * valuePerChest;
  }

  update(
    dt: number,
    time: number,
    ships: ShipEntity[],
    focusX: number,
    focusZ: number,
    colliders: IslandCollider[]
  ): void {
    // 1. Maintain steady supply crates randomly scattered around the open sea
    let wildCount = 0;
    for (let i = 0; i < this.drops.length; i++) {
      if (this.drops[i].isWild) wildCount++;
    }
    this.wildSpawnTimer -= dt;
    if (wildCount < WILD_SUPPLY_TARGET && this.wildSpawnTimer <= 0) {
      this.trySpawnWildSupply(focusX, focusZ, WILD_MIN_DIST + 18, WILD_MAX_DIST, colliders);
      this.wildSpawnTimer = 0.65;
    }

    // 2. Update floating crates, magnetic collection & despawn
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.age += dt;

      const distFocus = Math.hypot(d.x - focusX, d.z - focusZ);
      if (d.isWild) {
        if (distFocus > WILD_DESPAWN_DIST) {
          this.removeDropAt(i);
          continue;
        }
      } else if (d.age > COMBAT_CONFIG.supplyLifetime) {
        this.removeDropAt(i);
        continue;
      }

      d.vx *= Math.exp(-dt * 2.8);
      d.vz *= Math.exp(-dt * 2.8);

      // Find nearest alive ship within magnet radius
      // Bots don't magnetically vacuum wild chests off-screen (only direct contact or nearby battle drops)
      let collector: ShipEntity | null = null;
      let bestDistSq = Infinity;
      for (let s = 0; s < ships.length; s++) {
        const ship = ships[s];
        if (!ship.alive || ship.isUnderwater) continue;
        if (d.age < 0.35) continue;

        const dx = ship.x - d.x;
        const dz = ship.z - d.z;
        const distSq = dx * dx + dz * dz;
        const magR = ship.isPlayer
          ? ship.stats.magnetRadius * 1.25
          : d.isWild
            ? ship.stats.hullRadius + 1.1
            : Math.min(7.5, ship.stats.magnetRadius * 0.42);
        if (distSq < magR * magR && distSq < bestDistSq) {
          bestDistSq = distSq;
          collector = ship;
        }
      }

      if (collector) {
        const dx = collector.x - d.x;
        const dz = collector.z - d.z;
        const dist = Math.sqrt(bestDistSq) || 0.001;
        const collectDist = collector.stats.hullRadius + 1.3;

        if (dist <= collectDist) {
          if (collector.isRemoteControlled) {
            // Visually consume crate when a remote player/bot sails over it; their authoritative supplies sync via snapshot
            this.removeDropAt(i);
            continue;
          }
          collector.gold += DUTCHMAN_CONFIG.goldPerChest;
          const result = collector.addSupplies(d.value, COMBAT_CONFIG.supplyHealRatio);
          this.events.emit('supply:collected', {
            shipId: collector.id,
            x: d.x,
            y: d.y + 0.6,
            z: d.z,
            value: d.value,
            isPlayer: collector.isPlayer,
          });
          if (result.levelUp) {
            this.events.emit('ship:levelUp', {
              shipId: collector.id,
              level: result.newLevel,
              shotsPerSalvo: collector.stats.shotsPerSalvo,
              barrelsPerShot: collector.stats.barrelsPerShot,
              fireRatePerSec: collector.stats.fireRatePerSec,
              isPlayer: collector.isPlayer,
              x: collector.x,
              z: collector.z,
            });
          }
          if (result.tierUp) {
            this.events.emit('ship:tierUp', {
              shipId: collector.id,
              tier: result.newTier,
              tierName: result.tierName,
              isPlayer: collector.isPlayer,
              x: collector.x,
              z: collector.z,
            });
          }
          this.removeDropAt(i);
          continue;
        }

        const pullSpeed = 12 + (1 - dist / (collector.stats.magnetRadius * 1.3)) * 22;
        d.vx += ((dx / dist) * pullSpeed - d.vx) * (1 - Math.exp(-dt * 8));
        d.vz += ((dz / dist) * pullSpeed - d.vz) * (1 - Math.exp(-dt * 8));
      }

      d.x += d.vx * dt;
      d.z += d.vz * dt;

      const wave = sampleWave(d.x, d.z, time);
      d.y = wave.height + Math.sin(time * 3.1 + d.bobPhase) * 0.14;

      d.group.position.set(d.x, d.y, d.z);
      d.group.rotation.y = time * 1.15 + d.bobPhase;
      d.group.rotation.x = -Math.atan(wave.slopeZ) * 0.6;
      d.group.rotation.z = Math.atan(wave.slopeX) * 0.6;

      const pulse = 1 + Math.sin(time * 4.5 + d.bobPhase) * 0.16;
      d.ringMesh.scale.setScalar((d.value > 1 ? 1.55 : 1.25) * 1.15 * pulse);

      if (!d.isWild && d.age > COMBAT_CONFIG.supplyLifetime - 8) {
        d.group.visible = Math.floor(d.age * 8) % 2 === 0;
      } else {
        d.group.visible = true;
      }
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
