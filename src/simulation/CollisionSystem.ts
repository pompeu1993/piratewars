import { COMBAT_CONFIG } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import type { IslandCollider } from '../world/ChunkGenerator';
import type { ShipEntity } from './ShipEntity';

export class CollisionSystem {
  // Cooldown map per ship pair key to avoid continuous per-frame ram damage when scraping hulls
  private pairCooldowns = new Map<string, number>();
  // Tracks per-jump aerial crush hits so one jump crushes a given target cleanly once
  private crushCooldowns = new Map<string, number>();

  constructor(private events: EventBus) {}

  private getDeckHeight(s: ShipEntity): number {
    return (s.stats.modelType === 'Rowboat' ? 1.55 : 3.35) * s.renderedScale;
  }

  update(
    dt: number,
    ships: ShipEntity[],
    islandColliders: IslandCollider[],
    onShipKilled: (victim: ShipEntity, killerId: number) => void,
    onRemoteRamDamage?: (target: ShipEntity, damage: number, hitX: number, hitZ: number, attackerId: number) => void
  ): void {
    // Decay ram & crush pair cooldowns
    for (const [key, t] of this.pairCooldowns) {
      if (t <= dt) {
        this.pairCooldowns.delete(key);
      } else {
        this.pairCooldowns.set(key, t - dt);
      }
    }
    for (const [key, t] of this.crushCooldowns) {
      if (t <= dt) {
        this.crushCooldowns.delete(key);
      } else {
        this.crushCooldowns.set(key, t - dt);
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
          // 1a. Allow high-flying jumping ships to soar cleanly OVER lower hulls so they can land on top & crush!
          const deckA = this.getDeckHeight(a);
          const deckB = this.getDeckHeight(b);

          const aFallingOntoB =
            (a.airborne && a.vy < -1.4 && a.peakAirClearance >= 0.55) ||
            a.lastFallHeight >= 0.55;
          const bFallingOntoA =
            (b.airborne && b.vy < -1.4 && b.peakAirClearance >= 0.55) ||
            b.lastFallHeight >= 0.55;

          // Clear vertical flyover: skip lateral hull blocking while one ship is soaring above the other!
          if (a.airborne && a.y > b.y + deckB * 1.02) {
            continue;
          }
          if (b.airborne && b.y > a.y + deckA * 1.02) {
            continue;
          }

          // 1b. Aerial Crush Slam ("dano de esmagamento"): plunging onto an enemy ship from above!
          if (aFallingOntoB && a.y >= b.y - 0.55 && a.y <= b.y + deckB * 1.12) {
            const fh = Math.max(a.peakAirClearance, a.lastFallHeight);
            const fSpd = Math.max(Math.abs(a.vy), a.lastFallSpeed);
            this.resolveAerialCrush(a, b, hitNx, hitNz, deepestPen, contactX, contactZ, fh, fSpd, onShipKilled, onRemoteRamDamage);
            continue;
          }
          if (bFallingOntoA && b.y >= a.y - 0.55 && b.y <= a.y + deckA * 1.12) {
            const fh = Math.max(b.peakAirClearance, b.lastFallHeight);
            const fSpd = Math.max(Math.abs(b.vy), b.lastFallSpeed);
            this.resolveAerialCrush(b, a, -hitNx, -hitNz, deepestPen, contactX, contactZ, fh, fSpd, onShipKilled, onRemoteRamDamage);
            continue;
          }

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

            // Remove inward velocity component cleanly (smooth non-sticking slide along island coastlines!)
            const vn = ship.vx * nx + ship.vz * nz;
            if (vn < 0) {
              ship.vx -= nx * vn * 1.04;
              ship.vz -= nz * vn * 1.04;
            }
          }
        }
      }
    }
  }

  private resolveAerialCrush(
    attacker: ShipEntity,
    victim: ShipEntity,
    nx: number,
    nz: number,
    penetration: number,
    contactX: number,
    contactZ: number,
    fallHeight: number,
    impactSpeed: number,
    onShipKilled: (victim: ShipEntity, killerId: number) => void,
    onRemoteRamDamage?: (target: ShipEntity, damage: number, hitX: number, hitZ: number, attackerId: number) => void
  ): void {
    if (attacker.isRemoteControlled && victim.isRemoteControlled) return;

    // Separate horizontally so ships bounce/slide off cleanly instead of stacking indefinitely
    const sep = penetration * 1.08;
    const invMassA = 1 / attacker.stats.mass;
    const invMassV = 1 / victim.stats.mass;
    const invSum = invMassA + invMassV;
    if (!attacker.isRemoteControlled && victim.isRemoteControlled) {
      attacker.x -= nx * sep;
      attacker.z -= nz * sep;
    } else if (attacker.isRemoteControlled && !victim.isRemoteControlled) {
      victim.x += nx * sep;
      victim.z += nz * sep;
    } else {
      attacker.x -= nx * sep * (invMassA / invSum);
      attacker.z -= nz * sep * (invMassA / invSum);
      victim.x += nx * sep * (invMassV / invSum);
      victim.z += nz * sep * (invMassV / invSum);
    }

    const crushKey = `c:${attacker.id}:${attacker.jumpId}:${victim.id}`;
    if (this.crushCooldowns.has(crushKey)) return;
    this.crushCooldowns.set(crushKey, 0.85);

    // Uncapped crush damage scaled by fall height, plunge speed, attacker level, mass ratio & mounted rams!
    const fallMult = 0.55 + fallHeight * 0.44 + impactSpeed * 0.085;
    const massRatio = Math.max(0.35, attacker.stats.mass / Math.max(0.5, victim.stats.mass));
    const ramMult = 1 + attacker.ramDamageBonus * 0.75;
    const crushDamage = victim.isUntouchable
      ? 0
      : Math.round((36 + attacker.stats.level * 14) * fallMult * Math.pow(massRatio, 0.72) * ramMult);

    // Slam the victim deep into the ocean with violent lateral shove & roll!
    if (!victim.isRemoteControlled) {
      const shove = Math.min(26, (7.5 + fallHeight * 1.8) * Math.pow(massRatio, 0.4));
      victim.vx += nx * shove;
      victim.vz += nz * shove;
      victim.vy -= Math.min(18, 4.5 + fallHeight * 1.35);
      victim.roll += (Math.random() < 0.5 ? 1 : -1) * Math.min(0.65, 0.28 + fallHeight * 0.06);
    }

    // Crisp deflection bounce off the crushed deck for the attacker
    if (!attacker.isRemoteControlled) {
      attacker.vx -= nx * Math.min(10, 3.2 + fallHeight * 0.45);
      attacker.vz -= nz * Math.min(10, 3.2 + fallHeight * 0.45);
      if (attacker.airborne) {
        attacker.vy = Math.max(2.2, Math.min(7.5, impactSpeed * 0.25));
      }
      attacker.lastFallHeight = 0;
    }

    let killedVictim = false;
    if (crushDamage > 0) {
      if (victim.isRemoteControlled) {
        const visHit = victim.applyLocalizedDamage(contactX, victim.y + 1.4, contactZ, crushDamage, 3.2);
        for (const db of visHit.destroyed) {
          this.events.emit('block:destroyed', {
            shipId: victim.id,
            x: db.x,
            y: db.y,
            z: db.z,
            partId: db.partId,
            colorHex: db.colorHex,
            detached: db.detached,
            isPlayer: false,
          });
        }
        onRemoteRamDamage?.(victim, crushDamage, contactX, contactZ, attacker.id);
      } else {
        const res = victim.applyLocalizedDamage(contactX, victim.y + 1.4, contactZ, crushDamage, 3.2);
        killedVictim = res.killed;
        for (const db of res.destroyed) {
          this.events.emit('block:destroyed', {
            shipId: victim.id,
            x: db.x,
            y: db.y,
            z: db.z,
            partId: db.partId,
            colorHex: db.colorHex,
            detached: db.detached,
            isPlayer: victim.isPlayer,
          });
        }
      }
    }

    this.events.emit('ship:crush', {
      attackerId: attacker.id,
      victimId: victim.id,
      x: contactX,
      y: Math.max(attacker.y, victim.y) + 1.0,
      z: contactZ,
      damage: crushDamage,
      fallHeight,
      impactSpeed,
      involvesPlayer: attacker.isPlayer || victim.isPlayer,
      attackerIsPlayer: attacker.isPlayer,
      victimIsPlayer: victim.isPlayer,
      attackerMass: attacker.stats.mass,
      attackerLevel: attacker.stats.level,
    });

    if (killedVictim) {
      onShipKilled(victim, attacker.id);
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

        const dmgToB = b.isUntouchable
          ? 0
          : Math.round(baseForce * Math.pow(ratioAtoB, 0.7) * (1 + a.ramDamageBonus));
        const dmgToA = a.isUntouchable
          ? 0
          : Math.round(baseForce * Math.pow(ratioBtoA, 0.7) * (1 + b.ramDamageBonus));

        let killedB = false;
        let killedA = false;
        if (b.isRemoteControlled) {
          if (dmgToB > 0) {
            const visB = b.applyLocalizedDamage(contactX, b.y + 0.9, contactZ, dmgToB, 2.4);
            for (const db of visB.destroyed) {
              this.events.emit('block:destroyed', {
                shipId: b.id,
                x: db.x,
                y: db.y,
                z: db.z,
                partId: db.partId,
                colorHex: db.colorHex,
                detached: db.detached,
                isPlayer: false,
              });
            }
            onRemoteRamDamage?.(b, dmgToB, contactX, contactZ, a.id);
          }
        } else if (dmgToB > 0) {
          const resB = b.applyLocalizedDamage(contactX, b.y + 0.9, contactZ, dmgToB, 2.4);
          killedB = resB.killed;
          for (const db of resB.destroyed) {
            this.events.emit('block:destroyed', {
              shipId: b.id,
              x: db.x,
              y: db.y,
              z: db.z,
              partId: db.partId,
              colorHex: db.colorHex,
              detached: db.detached,
              isPlayer: b.isPlayer,
            });
          }
        }

        if (a.isRemoteControlled) {
          if (dmgToA > 0) {
            const visA = a.applyLocalizedDamage(contactX, a.y + 0.9, contactZ, dmgToA, 2.4);
            for (const db of visA.destroyed) {
              this.events.emit('block:destroyed', {
                shipId: a.id,
                x: db.x,
                y: db.y,
                z: db.z,
                partId: db.partId,
                colorHex: db.colorHex,
                detached: db.detached,
                isPlayer: false,
              });
            }
            onRemoteRamDamage?.(a, dmgToA, contactX, contactZ, b.id);
          }
        } else if (dmgToA > 0) {
          const resA = a.applyLocalizedDamage(contactX, a.y + 0.9, contactZ, dmgToA, 2.4);
          killedA = resA.killed;
          for (const db of resA.destroyed) {
            this.events.emit('block:destroyed', {
              shipId: a.id,
              x: db.x,
              y: db.y,
              z: db.z,
              partId: db.partId,
              colorHex: db.colorHex,
              detached: db.detached,
              isPlayer: a.isPlayer,
            });
          }
        }

        this.events.emit('ship:ram', {
          shipAId: a.id,
          shipBId: b.id,
          nx,
          nz,
          x: contactX,
          y: Math.max(a.y, b.y) + 1.1,
          z: contactZ,
          intensity: Math.min(1, impactSpeed / 18),
          mass: (a.stats.mass + b.stats.mass) * 0.55,
          involvesPlayer: a.isPlayer || b.isPlayer,
        });

        if (killedB) onShipKilled(b, a.id);
        if (killedA) onShipKilled(a, b.id);
      }
    }
  }
}
