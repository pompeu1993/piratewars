import { COMBAT_CONFIG } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import type { IslandCollider } from '../world/ChunkGenerator';
import type { ShipEntity } from './ShipEntity';

export class CollisionSystem {
  // Cooldown map per ship pair key to avoid continuous per-frame ram damage when scraping hulls
  private pairCooldowns = new Map<string, number>();

  constructor(private events: EventBus) {}

  update(
    dt: number,
    ships: ShipEntity[],
    islandColliders: IslandCollider[],
    onShipKilled: (victim: ShipEntity, killerId: number) => void,
    onRemoteRamDamage?: (target: ShipEntity, damage: number, hitX: number, hitZ: number, attackerId: number) => void
  ): void {
    // Decay ram pair cooldowns
    for (const [key, t] of this.pairCooldowns) {
      if (t <= dt) {
        this.pairCooldowns.delete(key);
      } else {
        this.pairCooldowns.set(key, t - dt);
      }
    }

    // 1. Ship x Ship collisions (elastic push + mass-weighted ramming damage)
    for (let i = 0; i < ships.length; i++) {
      const a = ships[i];
      if (!a.alive || a.canPhaseThroughShips) continue;
      const circlesA = a.getHullCircles();

      for (let j = i + 1; j < ships.length; j++) {
        const b = ships[j];
        if (!b.alive || b.canPhaseThroughShips) continue;

        // Broadphase bounding sphere check
        const maxDist = a.stats.effectiveLength * 0.6 + b.stats.effectiveLength * 0.6 + 2;
        const bdx = b.x - a.x;
        const bdz = b.z - a.z;
        if (bdx * bdx + bdz * bdz > maxDist * maxDist) continue;

        const circlesB = b.getHullCircles();
        let deepestPen = 0;
        let hitNx = 0;
        let hitNz = 0;
        let contactX = 0;
        let contactZ = 0;

        for (let ca = 0; ca < circlesA.length; ca++) {
          const c1 = circlesA[ca];
          for (let cb = 0; cb < circlesB.length; cb++) {
            const c2 = circlesB[cb];
            const dx = c2.x - c1.x;
            const dz = c2.z - c1.z;
            const sumR = c1.r + c2.r;
            const distSq = dx * dx + dz * dz;
            if (distSq < sumR * sumR) {
              const dist = Math.sqrt(distSq) || 0.001;
              const pen = sumR - dist;
              if (pen > deepestPen) {
                deepestPen = pen;
                hitNx = dx / dist;
                hitNz = dz / dist;
                contactX = c1.x + hitNx * (c1.r - pen * 0.5);
                contactZ = c1.z + hitNz * (c1.r - pen * 0.5);
              }
            }
          }
        }

        if (deepestPen > 0) {
          this.resolveShipPair(a, b, hitNx, hitNz, deepestPen, contactX, contactZ, onShipKilled, onRemoteRamDamage);
        }
      }
    }

    // 2. Ship x Island / Rock collisions (smooth sliding — locally controlled ships only)
    for (let i = 0; i < ships.length; i++) {
      const ship = ships[i];
      if (!ship.alive || ship.isRemoteControlled) continue;
      const circles = ship.getHullCircles();

      for (let k = 0; k < islandColliders.length; k++) {
        const obs = islandColliders[k];
        const broadR = ship.stats.effectiveLength * 0.6 + obs.radius + 1;
        const sdx = ship.x - obs.x;
        const sdz = ship.z - obs.z;
        if (sdx * sdx + sdz * sdz > broadR * broadR) continue;

        for (let c = 0; c < circles.length; c++) {
          const ci = circles[c];
          const dx = ci.x - obs.x;
          const dz = ci.z - obs.z;
          const sumR = ci.r + obs.radius;
          const distSq = dx * dx + dz * dz;
          if (distSq < sumR * sumR) {
            const dist = Math.sqrt(distSq) || 0.001;
            const nx = dx / dist;
            const nz = dz / dist;
            const pen = sumR - dist;

            // Push ship cleanly out of terrain
            ship.x += nx * pen;
            ship.z += nz * pen;

            // Remove inward velocity component (smooth slide along shoreline)
            const vn = ship.vx * nx + ship.vz * nz;
            if (vn < 0) {
              ship.vx -= nx * vn * 1.25;
              ship.vz -= nz * vn * 1.25;
            }
          }
        }
      }
    }
  }

  private resolveShipPair(
    a: ShipEntity,
    b: ShipEntity,
    nx: number,
    nz: number,
    penetration: number,
    contactX: number,
    contactZ: number,
    onShipKilled: (victim: ShipEntity, killerId: number) => void,
    onRemoteRamDamage?: (target: ShipEntity, damage: number, hitX: number, hitZ: number, attackerId: number) => void
  ): void {
    if (a.isRemoteControlled && b.isRemoteControlled) return;

    const invMassA = 1 / a.stats.mass;
    const invMassB = 1 / b.stats.mass;
    const invMassSum = invMassA + invMassB;

    // Positional separation weighted by inverse mass (never push remote interpolated hulls locally)
    const sep = penetration * 1.02;
    if (!a.isRemoteControlled && b.isRemoteControlled) {
      a.x -= nx * sep;
      a.z -= nz * sep;
    } else if (a.isRemoteControlled && !b.isRemoteControlled) {
      b.x += nx * sep;
      b.z += nz * sep;
    } else {
      a.x -= nx * sep * (invMassA / invMassSum);
      a.z -= nz * sep * (invMassA / invMassSum);
      b.x += nx * sep * (invMassB / invMassSum);
      b.z += nz * sep * (invMassB / invMassSum);
    }

    // Relative velocity along collision normal
    const rvx = b.vx - a.vx;
    const rvz = b.vz - a.vz;
    const velAlongNormal = rvx * nx + rvz * nz;

    if (velAlongNormal < 0) {
      const impactSpeed = -velAlongNormal;
      const j = (-(1 + COMBAT_CONFIG.ramRestitution) * velAlongNormal) / invMassSum;
      if (!a.isRemoteControlled) {
        a.vx -= nx * j * invMassA;
        a.vz -= nz * j * invMassA;
      }
      if (!b.isRemoteControlled) {
        b.vx += nx * j * invMassB;
        b.vz += nz * j * invMassB;
      }

      // Apply ramming damage if colliding with meaningful force & outside pair cooldown
      const pairKey = a.id < b.id ? `${a.id}:${b.id}` : `${b.id}:${a.id}`;
      if (impactSpeed >= COMBAT_CONFIG.ramMinSpeed && !this.pairCooldowns.has(pairKey)) {
        this.pairCooldowns.set(pairKey, COMBAT_CONFIG.ramPairCooldown);

        const baseForce = (impactSpeed - COMBAT_CONFIG.ramMinSpeed * 0.5) * COMBAT_CONFIG.ramDamageScale;
        const ratioAtoB = Math.min(3.5, Math.max(0.3, a.stats.mass / b.stats.mass));
        const ratioBtoA = Math.min(3.5, Math.max(0.3, b.stats.mass / a.stats.mass));

        const dmgToB = b.isUntouchable ? 0 : Math.round(baseForce * Math.pow(ratioAtoB, 0.7));
        const dmgToA = a.isUntouchable ? 0 : Math.round(baseForce * Math.pow(ratioBtoA, 0.7));

        let killedB = false;
        let killedA = false;
        if (b.isRemoteControlled) {
          if (dmgToB > 0) {
            b.hitFlash = 1.0;
            onRemoteRamDamage?.(b, dmgToB, contactX, contactZ, a.id);
          }
        } else {
          killedB = b.applyDamage(dmgToB);
        }

        if (a.isRemoteControlled) {
          if (dmgToA > 0) {
            a.hitFlash = 1.0;
            onRemoteRamDamage?.(a, dmgToA, contactX, contactZ, b.id);
          }
        } else {
          killedA = a.applyDamage(dmgToA);
        }

        this.events.emit('ship:ram', {
          x: contactX,
          y: Math.max(a.y, b.y) + 1.1,
          z: contactZ,
          intensity: Math.min(1, impactSpeed / 18),
          involvesPlayer: a.isPlayer || b.isPlayer,
        });

        if (killedB) onShipKilled(b, a.id);
        if (killedA) onShipKilled(a, b.id);
      }
    }
  }
}
