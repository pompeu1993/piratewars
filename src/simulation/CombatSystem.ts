import * as THREE from 'three';
import { COMBAT_CONFIG } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import { getWaveHeight } from '../world/OceanWaveField';
import type { IslandCollider } from '../world/ChunkGenerator';
import type { ShipEntity } from './ShipEntity';

export interface Projectile {
  active: boolean;
  ownerId: number;
  ownerIsPlayer: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  damage: number;
  radius: number;
  level: number;
  age: number;
  maxAge: number;
  mesh: THREE.Mesh;
}

const MAX_PROJECTILES = 320;

export class CombatSystem {
  public readonly projectiles: Projectile[] = [];
  private readonly group = new THREE.Group();

  constructor(
    scene: THREE.Scene,
    private events: EventBus
  ) {
    // Low-poly voxel-styled cannonball geometry shared across pool
    const geom = new THREE.IcosahedronGeometry(1, 0);
    const playerMat = new THREE.MeshStandardMaterial({
      color: 0x22262e,
      emissive: 0xff6e1a,
      emissiveIntensity: 0.35,
      roughness: 0.45,
      metalness: 0.65,
    });
    const enemyMat = new THREE.MeshStandardMaterial({
      color: 0x2b1818,
      emissive: 0xff2233,
      emissiveIntensity: 0.4,
      roughness: 0.5,
      metalness: 0.5,
    });

    for (let i = 0; i < MAX_PROJECTILES; i++) {
      const mesh = new THREE.Mesh(geom, i % 2 === 0 ? playerMat : enemyMat);
      mesh.visible = false;
      mesh.castShadow = true;
      this.group.add(mesh);
      this.projectiles.push({
        active: false,
        ownerId: -1,
        ownerIsPlayer: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        damage: 0,
        radius: 0.25,
        level: 1,
        age: 0,
        maxAge: 2,
        mesh,
      });
    }
    this.playerMat = playerMat;
    this.enemyMat = enemyMat;
    scene.add(this.group);
  }

  private playerMat: THREE.MeshStandardMaterial;
  private enemyMat: THREE.MeshStandardMaterial;

  updateWeapons(ships: ShipEntity[], dt: number, onFired?: (ship: ShipEntity) => void): void {
    for (const ship of ships) {
      if (!ship.alive || ship.isRemoteControlled || ship.isDutchmanActive || ship.isGhostMistActive) continue;

      if (ship.shotCooldown > 0) {
        ship.shotCooldown = Math.max(0, ship.shotCooldown - dt);
      }

      // Active reload progression
      if (ship.reloadTimer > 0) {
        ship.reloadTimer = Math.max(0, ship.reloadTimer - dt);
        if (ship.reloadTimer <= 0) {
          ship.ammoInSalvo = ship.stats.shotsPerSalvo;
        }
        continue;
      }

      // Manual reload request when partially spent
      if (ship.inputReload && ship.ammoInSalvo < ship.stats.shotsPerSalvo) {
        this.startReload(ship);
        continue;
      }

      // Single-direction cadence firing (bow forward +Z)
      if (ship.inputFire && ship.shotCooldown <= 0 && ship.ammoInSalvo > 0) {
        this.fireCannon(ship);
        onFired?.(ship);
      }
    }
  }

  /** Replays a remote captain's or remote bot's modular broadside with half-RTT lag compensation! */
  spawnRemoteBroadside(ship: ShipEntity, side: -1 | 1, lagCompSec = 0, overrideYaw?: number): void {
    if (!ship.alive) return;
    ship.aimSide = side;
    const broadside = ship.getBroadsideDir(side);
    const baseYaw = typeof overrideYaw === 'number' && Number.isFinite(overrideYaw) ? overrideYaw : broadside.yaw;
    const sinY = Math.sin(ship.yaw);
    const cosY = Math.cos(ship.yaw);
    const compSec = Math.max(0, Math.min(0.11, lagCompSec));

    const mounted = ship.getCannonsForSide(side);
    const activeGuns = mounted.length > 0 ? mounted : ship.getCannonsForSide(side === 1 ? -1 : 1);
    if (activeGuns.length === 0) return;

    let totalBarrels = 0;
    for (let g = 0; g < activeGuns.length; g++) {
      const gun = activeGuns[g];
      const barrels = gun.spec.barrels;
      totalBarrels += barrels;
      const speed = gun.spec.projectileSpeed;
      const flightTime = gun.spec.range / speed;
      const gunWx = ship.x + cosY * gun.localX + sinY * gun.localZ;
      const gunWz = ship.z - sinY * gun.localX + cosY * gun.localZ;
      const gunWy = ship.y + gun.localY;

      for (let b = 0; b < barrels; b++) {
        const proj = this.projectiles.find((p) => !p.active);
        if (!proj) break;

        const barrelFrac = barrels === 1 ? 0 : b / (barrels - 1) - 0.5;
        const spreadYaw = barrels === 1 ? 0 : barrelFrac * 0.075;
        const shotYaw = baseYaw + spreadYaw;
        const dirX = Math.sin(shotYaw);
        const dirZ = Math.cos(shotYaw);

        const vx = dirX * speed + ship.vx * 0.28;
        const vz = dirZ * speed + ship.vz * 0.28;
        const vy0 =
          COMBAT_CONFIG.projectileArcLift +
          0.5 * COMBAT_CONFIG.projectileGravity * flightTime * 0.38;

        const sx = gunWx + dirX * 0.85 + vx * compSec;
        const sy = Math.max(0.4, gunWy + vy0 * compSec - 0.5 * COMBAT_CONFIG.projectileGravity * compSec * compSec);
        const sz = gunWz + dirZ * 0.85 + vz * compSec;

        proj.active = true;
        proj.ownerId = ship.id;
        proj.ownerIsPlayer = false;
        proj.x = sx;
        proj.y = sy;
        proj.z = sz;
        proj.vx = vx;
        proj.vz = vz;
        proj.vy = vy0 - COMBAT_CONFIG.projectileGravity * compSec;
        proj.damage = Math.round(gun.spec.damage / (1 + (barrels - 1) * 0.32));
        proj.radius = gun.spec.projectileRadius;
        proj.level = ship.stats.level;
        proj.age = compSec;
        proj.maxAge = flightTime * 1.15;

        proj.mesh.material = this.enemyMat;
        proj.mesh.scale.setScalar(proj.radius);
        proj.mesh.position.set(sx, sy, sz);
        proj.mesh.visible = true;

        this.events.emit('cannon:fired', {
          x: sx,
          y: sy,
          z: sz,
          yaw: shotYaw,
          isPlayer: false,
          scale: 1,
          level: ship.stats.level,
          barrels,
          projectileRadius: proj.radius,
        });
      }
    }

    ship.recoilOffset = 0.85;
    ship.recoilVel = 6.5;
    ship.recoilSide = side;
    ship.rollVel += side * ((1.0 + totalBarrels * 0.28) / Math.pow(Math.max(1, ship.stats.mass), 0.28));
  }

  private startReload(ship: ShipEntity): void {
    ship.reloadDurationCurrent = ship.stats.reloadDuration;
    ship.reloadTimer = ship.stats.reloadDuration;
  }

  private fireCannon(ship: ShipEntity): void {
    // True Robocraft/Crossout broadside: fires strictly from INTACT cannons mounted on the aimed side!
    let side = ship.aimSide;
    let activeGuns = ship.getCannonsForSide(side);
    // On mobile auto-aim (or if active side was shot off while opposite side still has guns), flip seamlessly
    if (activeGuns.length === 0 && ship.aimOverrideYaw !== null) {
      const otherSide: -1 | 1 = side === 1 ? -1 : 1;
      const otherGuns = ship.getCannonsForSide(otherSide);
      if (otherGuns.length > 0) {
        side = otherSide;
        ship.aimSide = otherSide;
        activeGuns = otherGuns;
      }
    }
    if (activeGuns.length === 0) return;

    const broadside = ship.getBroadsideDir(side);
    const baseShotYaw = ship.aimOverrideYaw ?? broadside.yaw;
    const sinY = Math.sin(ship.yaw);
    const cosY = Math.cos(ship.yaw);

    // Fire up to 3 cannons per ripple shot (cycling through mounted guns smoothly when a dreadnought mounts 4+ per side!)
    const salvoCap = Math.max(1, ship.stats.shotsPerSalvo);
    const shotIndex = salvoCap - ship.ammoInSalvo;
    const gunsPerVolley = Math.min(activeGuns.length, activeGuns.length <= 3 ? activeGuns.length : Math.ceil(activeGuns.length * 0.65));

    let firedAny = false;
    let totalBarrels = 0;

    for (let g = 0; g < gunsPerVolley; g++) {
      const gun = activeGuns[(shotIndex + g) % activeGuns.length];
      const barrels = gun.spec.barrels;
      const speed = gun.spec.projectileSpeed;
      const flightTime = gun.spec.range / speed;

      const gunWx = ship.x + cosY * gun.localX + sinY * gun.localZ;
      const gunWz = ship.z - sinY * gun.localX + cosY * gun.localZ;
      const gunWy = ship.y + gun.localY;

      for (let b = 0; b < barrels; b++) {
        const proj = this.projectiles.find((p) => !p.active);
        if (!proj) break;
        firedAny = true;
        totalBarrels++;

        const spreadYaw =
          barrels === 1
            ? (Math.random() - 0.5) * 0.025
            : (b / (barrels - 1) - 0.5) * 0.075 + (Math.random() - 0.5) * 0.025;
        const shotYaw = baseShotYaw + spreadYaw;
        const dirX = Math.sin(shotYaw);
        const dirZ = Math.cos(shotYaw);

        const sx = gunWx + dirX * 0.85;
        const sy = gunWy;
        const sz = gunWz + dirZ * 0.85;

        proj.active = true;
        proj.ownerId = ship.id;
        proj.ownerIsPlayer = ship.isPlayer;
        proj.x = sx;
        proj.y = sy;
        proj.z = sz;
        proj.vx = dirX * speed + ship.vx * 0.28;
        proj.vz = dirZ * speed + ship.vz * 0.28;
        proj.vy =
          COMBAT_CONFIG.projectileArcLift +
          0.5 * COMBAT_CONFIG.projectileGravity * flightTime * 0.38 +
          (Math.random() - 0.5) * 0.45;
        proj.damage = Math.round(gun.spec.damage / (1 + (barrels - 1) * 0.3));
        proj.radius = gun.spec.projectileRadius;
        proj.level = ship.stats.level;
        proj.age = 0;
        proj.maxAge = flightTime * 1.15;

        proj.mesh.material = ship.isPlayer ? this.playerMat : this.enemyMat;
        proj.mesh.scale.setScalar(proj.radius);
        proj.mesh.position.set(sx, sy, sz);
        proj.mesh.visible = true;

        this.events.emit('cannon:fired', {
          x: sx,
          y: sy,
          z: sz,
          yaw: shotYaw,
          isPlayer: ship.isPlayer,
          scale: 1,
          level: ship.stats.level,
          barrels,
          projectileRadius: proj.radius,
        });
      }
    }

    if (!firedAny) return;

    ship.ammoInSalvo--;
    ship.shotCooldown = ship.stats.fireInterval;
    ship.recoilOffset = 0.92;
    ship.recoilVel = 7.2;
    ship.recoilSide = side;
    ship.rollVel += side * ((1.1 + totalBarrels * 0.32) / Math.pow(Math.max(1, ship.stats.mass), 0.28));

    // Lateral recoil kickback opposite to the firing broadside
    const kick = (1.25 + (totalBarrels - 1) * 0.35) / Math.max(1, ship.stats.mass * 0.45);
    ship.vx -= broadside.x * kick;
    ship.vz -= broadside.z * kick;

    if (ship.ammoInSalvo <= 0) {
      this.startReload(ship);
    }
  }

  updateProjectiles(
    dt: number,
    time: number,
    ships: ShipEntity[],
    islandColliders: IslandCollider[],
    onShipKilled: (victim: ShipEntity, killerId: number) => void,
    onRemoteHit?: (target: ShipEntity, damage: number, hitX: number, hitZ: number, ownerId: number) => void
  ): void {
    for (const p of this.projectiles) {
      if (!p.active) continue;

      p.age += dt;
      p.vy -= COMBAT_CONFIG.projectileGravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.mesh.position.set(p.x, p.y, p.z);
      p.mesh.rotation.x += dt * 7;
      p.mesh.rotation.z += dt * 5;

      // Check water hit or lifetime expiry (uses island-sheltered wave height!)
      const waterY = getWaveHeight(p.x, p.z, time, islandColliders);
      if (p.y <= waterY || p.age >= p.maxAge) {
        this.deactivate(p);
        const splashScale = p.radius * 3.2 * (1 + Math.min(0.7, Math.max(0, p.level - 1) * 0.045));
        this.events.emit('water:splash', {
          x: p.x,
          z: p.z,
          scale: splashScale,
          source: 'cannon',
          projectileRadius: p.radius,
          level: p.level,
          damage: p.damage,
        });
        continue;
      }

      // Check solid rock/island obstacles
      let hitSolid = false;
      for (let i = 0; i < islandColliders.length; i++) {
        const obs = islandColliders[i];
        const dx = p.x - obs.x;
        const dz = p.z - obs.z;
        const sumR = p.radius + obs.radius;
        if (dx * dx + dz * dz < sumR * sumR && p.y < obs.height) {
          hitSolid = true;
          break;
        }
      }
      if (hitSolid) {
        this.deactivate(p);
        this.events.emit('ship:hit', {
          shipId: -1,
          x: p.x,
          y: p.y,
          z: p.z,
          damage: 0,
          isPlayer: false,
        });
        continue;
      }

      // Check ship hits (free-for-all: player and bots can all damage each other!)
      for (let i = 0; i < ships.length; i++) {
        const target = ships[i];
        if (!target.alive || target.id === p.ownerId || target.isUntouchable) continue;

        const maxHitY = target.y + (target.stats.modelType === 'Rowboat' ? 2.2 : 6.5) * target.renderedScale;
        if (p.y > maxHitY) continue;

        const circles = target.getHullCircles();
        let hit = false;
        for (let c = 0; c < circles.length; c++) {
          const dx = p.x - circles[c].x;
          const dz = p.z - circles[c].z;
          const sumR = p.radius + circles[c].r * 1.15;
          if (dx * dx + dz * dz <= sumR * sumR) {
            hit = true;
            break;
          }
        }

        if (hit) {
          this.deactivate(p);
          const splashR = Math.max(1.45, p.radius * 3.6);
          if (target.isRemoteControlled) {
            // Mirror localized block destruction visually immediately & send authoritative DAMAGE_REQ!
            const visHit = target.applyLocalizedDamage(p.x, p.y, p.z, p.damage, splashR);
            for (const db of visHit.destroyed) {
              this.events.emit('block:destroyed', {
                shipId: target.id,
                x: db.x,
                y: db.y,
                z: db.z,
                partId: db.partId,
                colorHex: db.colorHex,
                detached: db.detached,
                isPlayer: false,
              });
            }
            this.events.emit('ship:hit', {
              shipId: target.id,
              x: p.x,
              y: p.y,
              z: p.z,
              damage: p.damage,
              isPlayer: false,
              projectileRadius: p.radius,
              level: p.level,
            });
            onRemoteHit?.(target, p.damage, p.x, p.z, p.ownerId);
          } else {
            const hitRes = target.applyLocalizedDamage(p.x, p.y, p.z, p.damage, splashR);
            for (const db of hitRes.destroyed) {
              this.events.emit('block:destroyed', {
                shipId: target.id,
                x: db.x,
                y: db.y,
                z: db.z,
                partId: db.partId,
                colorHex: db.colorHex,
                detached: db.detached,
                isPlayer: target.isPlayer,
              });
            }
            this.events.emit('ship:hit', {
              shipId: target.id,
              x: p.x,
              y: p.y,
              z: p.z,
              damage: p.damage,
              isPlayer: target.isPlayer,
              projectileRadius: p.radius,
              level: p.level,
            });
            if (hitRes.killed) {
              onShipKilled(target, p.ownerId);
            }
          }
          break;
        }
      }
    }
  }

  clearAll(): void {
    for (const p of this.projectiles) {
      this.deactivate(p);
    }
  }

  private deactivate(p: Projectile): void {
    p.active = false;
    p.mesh.visible = false;
  }
}
