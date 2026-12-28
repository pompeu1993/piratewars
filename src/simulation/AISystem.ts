import { WORLD_CONFIG } from '../config/worldConfig';
import type { SkillModuleKey } from '../config/factions';
import { createShipFlag, type ShipFlag } from '../core/FlagGenerator';
import type { IslandCollider } from '../world/ChunkGenerator';
import type { WhirlpoolHazard } from '../world/WhirlpoolSystem';
import type { SupplyDrop } from './LootSystem';
import { BOT_NAMES, ShipEntity } from './ShipEntity';

export type AiSkillCastCallback = (
  caster: ShipEntity,
  skill: SkillModuleKey,
  targetX: number,
  targetZ: number,
  dirYaw: number
) => void;

const TWO_PI = Math.PI * 2;
function normalizeAngle(a: number): number {
  if (!Number.isFinite(a)) return 0;
  return ((((a + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
}

interface PendingBotRespawn {
  name: string;
  nameIdx: number;
  flag: ShipFlag;
  timer: number;
}

export class AISystem {
  private spawnTimer = 0;
  private respawnQueue: PendingBotRespawn[] = [];
  private nextNameIdx = 0;
  private nextNetBotId = 1;

  reset(): void {
    this.spawnTimer = 0;
    this.respawnQueue = [];
    this.nextNetBotId = 1;
  }

  /** Spawns a dramatic mixed-tier fleet right around the login camera for the live animated background battle */
  spawnAttractBattleFleet(
    centerX: number,
    centerZ: number,
    ships: ShipEntity[],
    colliders: IslandCollider[]
  ): void {
    this.reset();
    // Mix of nimble sloops, broadside frigates, galleons, and a roaring Man-o'-War so combat erupts immediately!
    const presetSupplies = [42, 26, 20, 14, 11, 8, 6, 4, 2, 16, 28, 9];
    const count = presetSupplies.length;
    for (let i = 0; i < count; i++) {
      const baseAngle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const dist = 16 + (i % 3) * 14 + Math.random() * 10;
      let x = centerX + Math.sin(baseAngle) * dist;
      let z = centerZ + Math.cos(baseAngle) * dist;

      if (this.isBlocked(x, z, 9, colliders)) {
        // Try alternate open spot around arena
        let placed = false;
        for (let attempt = 0; attempt < 8; attempt++) {
          const a = Math.random() * Math.PI * 2;
          const d = 18 + Math.random() * 44;
          const tx = centerX + Math.sin(a) * d;
          const tz = centerZ + Math.cos(a) * d;
          if (!this.isBlocked(tx, tz, 9, colliders)) {
            x = tx;
            z = tz;
            placed = true;
            break;
          }
        }
        if (!placed) continue;
      }

      const identity = this.allocateUniqueIdentity(ships);
      // Orient tangentially so broadsides align quickly against neighboring rivals
      const yaw = baseAngle + Math.PI * 0.55;
      const ship = new ShipEntity(false, x, z, yaw, presetSupplies[i], identity);
      ship.aiWaypointX = centerX + (Math.random() - 0.5) * 48;
      ship.aiWaypointZ = centerZ + (Math.random() - 0.5) * 48;
      ships.push(ship);
    }
  }

  /** Keeps the login-screen naval battle dense, lively, and centered around the camera arena */
  updateAttractBattle(
    dt: number,
    centerX: number,
    centerZ: number,
    ships: ShipEntity[],
    drops: SupplyDrop[],
    colliders: IslandCollider[],
    whirlpools: readonly WhirlpoolHazard[],
    onCastSkill?: AiSkillCastCallback
  ): void {
    // 1. Clean up fully sunk wrecks and overly strayed bots
    for (let i = ships.length - 1; i >= 0; i--) {
      const s = ships[i];
      if (!s.alive && s.sinkProgress >= 1) {
        ships.splice(i, 1);
        continue;
      }
      if (s.alive && Math.hypot(s.x - centerX, s.z - centerZ) > 165) {
        ships.splice(i, 1);
      }
    }

    // 2. Maintain 12 fighting ships around the cinematic arena
    const aliveCount = ships.reduce((acc, s) => acc + (s.alive ? 1 : 0), 0);
    this.spawnTimer -= dt;
    if (aliveCount < 12 && this.spawnTimer <= 0) {
      this.spawnAttractReinforcement(centerX, centerZ, ships, colliders);
      this.spawnTimer = 1.1;
    }

    // 3. Drive free-for-all broadside combat + tactical skills + soft arena leash so ships keep clashing on screen
    for (const ship of ships) {
      if (!ship.alive) continue;
      this.driveShip(ship, ships, drops, dt, colliders, whirlpools, onCastSkill);
      const distFromCenter = Math.hypot(ship.x - centerX, ship.z - centerZ);
      if (distFromCenter > 78) {
        const pullYaw = Math.atan2(centerX - ship.x, centerZ - ship.z);
        const diff = normalizeAngle(pullYaw - ship.yaw);
        ship.inputSteer = Math.max(-1, Math.min(1, diff * 2.2));
        ship.inputThrottle = 0.95;
      }
    }
  }

  private spawnAttractReinforcement(
    centerX: number,
    centerZ: number,
    ships: ShipEntity[],
    colliders: IslandCollider[]
  ): void {
    const supplyChoices = [2, 6, 10, 15, 22, 32];
    for (let attempt = 0; attempt < 8; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = 34 + Math.random() * 34;
      const x = centerX + Math.sin(angle) * dist;
      const z = centerZ + Math.cos(angle) * dist;
      if (this.isBlocked(x, z, 10, colliders)) continue;

      const identity = this.allocateUniqueIdentity(ships);
      const supplies = supplyChoices[Math.floor(Math.random() * supplyChoices.length)];
      const yaw = Math.atan2(centerX - x, centerZ - z) + (Math.random() - 0.5) * 0.7;
      const ship = new ShipEntity(false, x, z, yaw, supplies, identity);
      ship.aiWaypointX = centerX + (Math.random() - 0.5) * 40;
      ship.aiWaypointZ = centerZ + (Math.random() - 0.5) * 40;
      ships.push(ship);
      return;
    }
  }

  /** Queue a dead bot to respawn cleanly back at Level 1 with its same pirate name & flag */
  notifyBotKilled(bot: ShipEntity): void {
    if (bot.isPlayer || bot.isRemotePlayer) return;
    // Avoid duplicates if already queued
    if (this.respawnQueue.some((r) => r.name === bot.name)) return;
    this.respawnQueue.push({
      name: bot.name,
      nameIdx: bot.netNameIdx,
      flag: bot.flag,
      timer: 3.0 + Math.random() * 2.0,
    });
  }

  private allocateUniqueIdentity(ships: ShipEntity[]): { name: string; nameIdx: number; flag: ShipFlag } {
    const used = new Set<string>();
    for (const s of ships) {
      if (!s.isPlayer && !s.isRemotePlayer) used.add(s.name);
    }
    for (const q of this.respawnQueue) {
      used.add(q.name);
    }

    for (let k = 0; k < BOT_NAMES.length; k++) {
      const idx = (this.nextNameIdx + k) % BOT_NAMES.length;
      const candidate = BOT_NAMES[idx];
      if (!used.has(candidate)) {
        this.nextNameIdx = (idx + 1) % BOT_NAMES.length;
        return { name: candidate, nameIdx: idx, flag: createShipFlag(idx + 2, false) };
      }
    }
    const idx = this.nextNameIdx++ % BOT_NAMES.length;
    return { name: BOT_NAMES[idx], nameIdx: idx, flag: createShipFlag(idx + 2, false) };
  }

  spawnInitialFleet(
    player: ShipEntity,
    ships: ShipEntity[],
    colliders: IslandCollider[],
    maxBots = WORLD_CONFIG.maxEnemyShips
  ): void {
    // All bots start strictly at Level 1 (0 supplies, Rowboat)
    const starterConfigs = [
      { angle: 0.35, dist: 38 },
      { angle: 0.58, dist: 50 },
      { angle: -0.85, dist: 46 },
      { angle: 2.35, dist: 54 },
    ];
    let spawned = 0;
    for (const cfg of starterConfigs) {
      if (spawned >= maxBots) break;
      const x = player.x + Math.sin(cfg.angle) * cfg.dist;
      const z = player.z + Math.cos(cfg.angle) * cfg.dist;
      if (!this.isBlocked(x, z, 8, colliders)) {
        const identity = this.allocateUniqueIdentity(ships);
        const enemy = new ShipEntity(false, x, z, cfg.angle + Math.PI * 0.5, 0, identity);
        enemy.netBotId = this.nextNetBotId++;
        enemy.netNameIdx = identity.nameIdx;
        enemy.aiWaypointX = x + (Math.random() - 0.5) * 55;
        enemy.aiWaypointZ = z + (Math.random() - 0.5) * 55;
        ships.push(enemy);
        spawned++;
      }
    }

    // Fill outer open sea with Level 1 bots up to room cap
    const outerTarget = Math.max(0, Math.min(12, maxBots - spawned));
    for (let i = 0; i < outerTarget; i++) {
      this.trySpawnEnemy(player, ships, colliders);
    }
  }

  /** Spawns a Last-Ship-Standing round fleet of modular faction bots cleanly spaced around the arena ring */
  spawnRoundFleet(
    centerX: number,
    centerZ: number,
    ships: ShipEntity[],
    colliders: IslandCollider[],
    botCount: number
  ): void {
    this.reset();
    const count = Math.max(0, Math.min(14, botCount));
    for (let i = 0; i < count; i++) {
      let placedX = centerX;
      let placedZ = centerZ;
      let placedYaw = 0;
      let placed = false;

      for (let attempt = 0; attempt < 12; attempt++) {
        const angle = (i / Math.max(1, count)) * Math.PI * 2 + (Math.random() - 0.5) * 0.45 + attempt * 0.35;
        const dist = 56 + Math.random() * 58;
        const x = centerX + Math.sin(angle) * dist;
        const z = centerZ + Math.cos(angle) * dist;
        if (this.isBlocked(x, z, 11, colliders)) continue;

        let tooClose = false;
        for (let j = 0; j < ships.length; j++) {
          if (Math.hypot(x - ships[j].x, z - ships[j].z) < 34) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;

        placedX = x;
        placedZ = z;
        placedYaw = Math.atan2(centerX - x, centerZ - z) + (Math.random() - 0.5) * 0.6;
        placed = true;
        break;
      }

      if (!placed) continue;

      const identity = this.allocateUniqueIdentity(ships);
      // Rich mix of faction raiders, frigates & apex warships (~80% carry faction skills!) + starter sloops
      const roll = Math.random();
      const presetSupplies = roll < 0.2 ? 0 : roll < 0.56 ? 8 : roll < 0.86 ? 20 : 38;
      const enemy = new ShipEntity(false, placedX, placedZ, placedYaw, presetSupplies, identity);
      enemy.netBotId = this.nextNetBotId++;
      enemy.netNameIdx = identity.nameIdx;
      enemy.aiWaypointX = centerX + (Math.random() - 0.5) * 75;
      enemy.aiWaypointZ = centerZ + (Math.random() - 0.5) * 75;
      ships.push(enemy);
    }
  }

  /**
   * Drives AI ships in a Last-Ship-Standing round:
   * - ZERO mid-round respawns or reinforcements (dead ships stay eliminated until the next round!)
   * - Soft battle-arena leash keeps surviving ships hunting each other and casting faction skills decisively.
   */
  updateRound(
    dt: number,
    arenaCenterX: number,
    arenaCenterZ: number,
    ships: ShipEntity[],
    colliders: IslandCollider[],
    whirlpools: readonly WhirlpoolHazard[],
    onCastSkill?: AiSkillCastCallback
  ): void {
    // 1. Clean up only fully sunk AI wrecks (never despawn alive round fighters!)
    for (let i = ships.length - 1; i >= 0; i--) {
      const s = ships[i];
      if (s.isPlayer || s.isRemotePlayer || s.isRemoteControlled) continue;
      if (!s.alive && s.sinkProgress >= 1) {
        ships.splice(i, 1);
      }
    }

    // 2. Drive surviving local AI ships with arena-wide hunting, tactical skill casting & soft 135m containment
    for (const ship of ships) {
      if (ship.isPlayer || ship.isRemotePlayer || ship.isRemoteControlled || !ship.alive) continue;
      this.driveShip(ship, ships, [], dt, colliders, whirlpools, onCastSkill);
      const distFromCenter = Math.hypot(ship.x - arenaCenterX, ship.z - arenaCenterZ);
      if (distFromCenter > 135) {
        const pullYaw = Math.atan2(arenaCenterX - ship.x, arenaCenterZ - ship.z);
        const diff = normalizeAngle(pullYaw - ship.yaw);
        ship.inputSteer = Math.max(-1, Math.min(1, diff * 2.2));
        ship.inputThrottle = 0.95;
      }
    }
  }

  update(
    dt: number,
    player: ShipEntity,
    ships: ShipEntity[],
    drops: SupplyDrop[],
    colliders: IslandCollider[],
    whirlpools: readonly WhirlpoolHazard[],
    maxBots = WORLD_CONFIG.maxEnemyShips
  ): void {
    // 1. Remove fully sunk local bots; never touch local player or remote human captains!
    for (let i = ships.length - 1; i >= 0; i--) {
      const s = ships[i];
      if (s.isPlayer || s.isRemotePlayer || s.isRemoteControlled) continue;
      if (!s.alive && s.sinkProgress >= 1) {
        ships.splice(i, 1);
        continue;
      }
      const dist = Math.hypot(s.x - player.x, s.z - player.z);
      const despawnLimit = s.supplies >= 8 ? WORLD_CONFIG.enemyDespawnDist * 1.6 : WORLD_CONFIG.enemyDespawnDist;
      if (s.alive && dist > despawnLimit) {
        ships.splice(i, 1);
      }
    }

    // 2. Process dead bot respawn queue -> every dead bot ALWAYS respawns at Level 1 (0 supplies)!
    const aliveEnemyCount = ships.reduce(
      (acc, s) => acc + (!s.isPlayer && !s.isRemotePlayer && !s.isRemoteControlled && s.alive ? 1 : 0),
      0
    );
    for (let i = this.respawnQueue.length - 1; i >= 0; i--) {
      this.respawnQueue[i].timer -= dt;
      if (this.respawnQueue[i].timer <= 0 && aliveEnemyCount < maxBots) {
        const item = this.respawnQueue[i];
        if (this.trySpawnEnemy(player, ships, colliders, { name: item.name, nameIdx: item.nameIdx, flag: item.flag })) {
          this.respawnQueue.splice(i, 1);
        }
      }
    }

    // 3. Top up fleet with fresh Level 1 bots if below cap and queue is empty
    this.spawnTimer -= dt;
    if (
      aliveEnemyCount + this.respawnQueue.length < maxBots &&
      this.spawnTimer <= 0
    ) {
      this.trySpawnEnemy(player, ships, colliders);
      this.spawnTimer = 1.6;
    }

    // 4. Drive local AI ships (free-for-all: bots fight other bots, local player, and remote human captains!)
    for (const ship of ships) {
      if (ship.isPlayer || ship.isRemotePlayer || ship.isRemoteControlled || !ship.alive) continue;
      this.driveShip(ship, ships, drops, dt, colliders, whirlpools);
    }
  }

  private trySpawnEnemy(
    player: ShipEntity,
    ships: ShipEntity[],
    colliders: IslandCollider[],
    identity?: { name: string; nameIdx: number; flag: ShipFlag }
  ): boolean {
    const minDist = Math.max(WORLD_CONFIG.enemySpawnMinDist, player.stats.effectiveLength * 2.4 + 42);
    const maxDist = Math.max(WORLD_CONFIG.enemySpawnMaxDist, minDist + 90);

    for (let attempt = 0; attempt < 6; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = minDist + Math.random() * (maxDist - minDist);
      const x = player.x + Math.sin(angle) * dist;
      const z = player.z + Math.cos(angle) * dist;

      if (this.isBlocked(x, z, 12, colliders)) continue;

      // Mix of starter sloops near player + faction raiders & frigates further out!
      const id = identity ?? this.allocateUniqueIdentity(ships);
      const roll = Math.random();
      const presetSupplies = identity ? 0 : roll < 0.5 ? 0 : roll < 0.82 ? 8 : 20;
      const enemy = new ShipEntity(false, x, z, Math.random() * Math.PI * 2, presetSupplies, id);
      enemy.netBotId = this.nextNetBotId++;
      enemy.netNameIdx = id.nameIdx;
      enemy.aiWaypointX = x + (Math.random() - 0.5) * 90;
      enemy.aiWaypointZ = z + (Math.random() - 0.5) * 90;
      ships.push(enemy);
      return true;
    }
    return false;
  }

  private selectTarget(ship: ShipEntity, ships: ShipEntity[]): ShipEntity | null {
    const aggroRange = 220 + ship.stats.effectiveLength * 2.8;
    let bestTarget: ShipEntity | null = null;
    let bestScore = Infinity;

    for (let i = 0; i < ships.length; i++) {
      const other = ships[i];
      if (!other.alive || other.id === ship.id) continue;

      const dist = Math.hypot(other.x - ship.x, other.z - ship.z);
      if (dist > aggroRange) continue;

      // Score favors closest targets, with small stickiness to current target to avoid jittery target-swapping
      let score = dist;
      if (other.id === ship.aiTargetShipId) {
        score *= 0.82;
      }
      // Slightly prefer wounded or smaller/comparable targets
      const hpFrac = other.hp / Math.max(1, other.stats.maxHp);
      score *= 0.85 + hpFrac * 0.25;

      if (score < bestScore) {
        bestScore = score;
        bestTarget = other;
      }
    }

    ship.aiTargetShipId = bestTarget ? bestTarget.id : null;
    return bestTarget;
  }

  private findNearbyChest(ship: ShipEntity, drops: SupplyDrop[]): SupplyDrop | null {
    // Bots only actively chase battle-dropped chests close by (preventing off-screen wild-chest insta-leveling!)
    let best: SupplyDrop | null = null;
    let bestDistSq = 24 * 24;
    for (let i = 0; i < drops.length; i++) {
      const d = drops[i];
      if (d.isWild || d.age < 0.5) continue;
      const dx = d.x - ship.x;
      const dz = d.z - ship.z;
      const distSq = dx * dx + dz * dz;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        best = d;
      }
    }
    return best;
  }

  private driveShip(
    ship: ShipEntity,
    ships: ShipEntity[],
    drops: SupplyDrop[],
    dt: number,
    colliders: IslandCollider[],
    whirlpools: readonly WhirlpoolHazard[],
    onCastSkill?: AiSkillCastCallback
  ): void {
    ship.aiTimer -= dt;
    if (ship.aiSkillTimer > 0) ship.aiSkillTimer = Math.max(0, ship.aiSkillTimer - dt);
    ship.inputFire = false;
    ship.inputReload = false;

    const target = this.selectTarget(ship, ships);
    const nearbyChest = this.findNearbyChest(ship, drops);

    if (onCastSkill && ship.aiSkillTimer <= 0 && target && !target.isUntouchable && ship.dutchmanPhase === 'none') {
      if (this.tryCastTacticalSkill(ship, target, colliders, whirlpools, onCastSkill)) {
        ship.aiSkillTimer = 4.6 + Math.random() * 4.4;
      } else {
        ship.aiSkillTimer = 0.65;
      }
    }

    let dirX = 0;
    let dirZ = 0;
    let desiredThrottle = 0.72;

    if (target) {
      const dx = target.x - ship.x;
      const dz = target.z - ship.z;
      const dist = Math.hypot(dx, dz) || 0.001;
      const sizeRatio = ship.stats.effectiveLength / Math.max(1, target.stats.effectiveLength);

      if (sizeRatio < 0.62 && ship.hp < ship.stats.maxHp * 0.72) {
        ship.aiState = 'flee';
      } else {
        ship.aiState = 'engage';
      }

      // Always choose whichever broadside currently faces the target
      const portX = Math.cos(ship.yaw);
      const portZ = -Math.sin(ship.yaw);
      const dotPort = dx * portX + dz * portZ;
      ship.aimSide = dotPort >= 0 ? 1 : -1;

      if (ship.aiState === 'flee') {
        dirX = -dx / dist;
        dirZ = -dz / dist;
        desiredThrottle = 1.0;
      } else if (nearbyChest && dist > 22) {
        // Scoop up dropped battle supplies to heal & grow!
        const cx = nearbyChest.x - ship.x;
        const cz = nearbyChest.z - ship.z;
        const cd = Math.hypot(cx, cz) || 1;
        dirX = cx / cd;
        dirZ = cz / cd;
        desiredThrottle = 0.92;
      } else {
        // Broadside combat steering: circle target perpendicular to hull so side cannons line up!
        const toTargetX = dx / dist;
        const toTargetZ = dz / dist;

        // Tangent vector keeping target on active broadside:
        // Port (+1): (-toTargetZ, +toTargetX); Starboard (-1): (+toTargetZ, -toTargetX)
        const tanX = ship.aimSide === 1 ? -toTargetZ : toTargetZ;
        const tanZ = ship.aimSide === 1 ? toTargetX : -toTargetX;

        const orbitDist = Math.max(15, Math.min(34, ship.stats.projectileRange * 0.56));
        let radialWeight = 0;

        if (sizeRatio > 1.3 && ship.isReloading) {
          // Larger ships ram smaller foes while reloading broadsides!
          radialWeight = 1.1;
          desiredThrottle = 1.0;
        } else if (dist > orbitDist * 1.15) {
          radialWeight = Math.min(0.85, (dist - orbitDist) / orbitDist);
          desiredThrottle = 0.95;
        } else if (dist < orbitDist * 0.68) {
          radialWeight = -0.55;
          desiredThrottle = 0.82;
        } else {
          radialWeight = 0.05;
          desiredThrottle = 0.78;
        }

        dirX = tanX + toTargetX * radialWeight;
        dirZ = tanZ + toTargetZ * radialWeight;
        const dl = Math.hypot(dirX, dirZ) || 1;
        dirX /= dl;
        dirZ /= dl;

        // Fire broadside cadence salvo when target is aligned with active lateral side!
        const leadTime = Math.min(1.0, dist / Math.max(15, ship.stats.projectileSpeed));
        const leadX = target.x + target.vx * leadTime * 0.45 - ship.x;
        const leadZ = target.z + target.vz * leadTime * 0.45 - ship.z;
        const leadDist = Math.hypot(leadX, leadZ) || 1;

        const broadside = ship.getBroadsideDir(ship.aimSide);
        const alignment = (broadside.x * leadX + broadside.z * leadZ) / leadDist;

        if (dist < ship.stats.projectileRange * 0.94 && alignment > 0.87) {
          ship.inputFire = true;
        }
      }
    } else if (nearbyChest) {
      ship.aiState = 'patrol';
      const cx = nearbyChest.x - ship.x;
      const cz = nearbyChest.z - ship.z;
      const cd = Math.hypot(cx, cz) || 1;
      dirX = cx / cd;
      dirZ = cz / cd;
      desiredThrottle = 0.88;
    } else {
      ship.aiState = 'patrol';
      const wpDist = Math.hypot(ship.aiWaypointX - ship.x, ship.aiWaypointZ - ship.z);
      if (wpDist < 14 || ship.aiTimer <= 0) {
        ship.aiWaypointX = ship.x + (Math.random() - 0.5) * 115;
        ship.aiWaypointZ = ship.z + (Math.random() - 0.5) * 115;
        ship.aiTimer = 6 + Math.random() * 6;
      }
      const wx = ship.aiWaypointX - ship.x;
      const wz = ship.aiWaypointZ - ship.z;
      const wd = Math.hypot(wx, wz) || 1;
      dirX = wx / wd;
      dirZ = wz / wd;
    }

    // Obstacle avoidance repulsion from nearby islands/rocks
    const avoidLook = ship.stats.effectiveLength * 1.4 + 10;
    for (let i = 0; i < colliders.length; i++) {
      const obs = colliders[i];
      const ox = ship.x - obs.x;
      const oz = ship.z - obs.z;
      const dist = Math.hypot(ox, oz);
      const safeDist = obs.radius + avoidLook;
      if (dist < safeDist && dist > 0.01) {
        const strength = ((safeDist - dist) / safeDist) * 2.5;
        dirX += (ox / dist) * strength;
        dirZ += (oz / dist) * strength;
      }
    }

    // Soft avoidance of whirlpool centers (bots try to pull away if caught near one)
    for (let i = 0; i < whirlpools.length; i++) {
      const wp = whirlpools[i];
      if (wp.intensity < 0.35) continue;
      const wx = ship.x - wp.x;
      const wz = ship.z - wp.z;
      const dist = Math.hypot(wx, wz);
      const dangerDist = wp.pullRadius * 1.15;
      if (dist < dangerDist && dist > 0.01) {
        const strength = ((dangerDist - dist) / dangerDist) * 2.4;
        dirX += (wx / dist) * strength;
        dirZ += (wz / dist) * strength;
        if (dist < wp.damageRadius * 1.65) {
          desiredThrottle = 1.0; // Full sails to escape the vortex!
        }
      }
    }

    const targetYaw = Math.atan2(dirX, dirZ);
    const angleDiff = normalizeAngle(targetYaw - ship.yaw);

    ship.inputSteer = Math.max(-1, Math.min(1, angleDiff * 2.2));
    ship.inputThrottle = desiredThrottle;
  }

  /** Evaluates all faction skills mounted on an AI warship and casts the best tactical option! */
  private tryCastTacticalSkill(
    ship: ShipEntity,
    target: ShipEntity,
    colliders: IslandCollider[],
    whirlpools: readonly WhirlpoolHazard[],
    onCastSkill: AiSkillCastCallback
  ): boolean {
    const dx = target.x - ship.x;
    const dz = target.z - ship.z;
    const dist = Math.hypot(dx, dz) || 1;
    const hpRatio = ship.hp / Math.max(1, ship.stats.maxHp);

    // 1. Phantom Mist (defensive escape when wounded under fire, fleeing, or caught near a whirlpool)
    if (ship.ghostMistReady) {
      let inWhirlpoolDanger = false;
      for (let i = 0; i < whirlpools.length; i++) {
        const wp = whirlpools[i];
        if (wp.intensity > 0.35 && Math.hypot(ship.x - wp.x, ship.z - wp.z) < wp.damageRadius * 1.9) {
          inWhirlpoolDanger = true;
          break;
        }
      }
      if ((hpRatio < 0.62 && ship.timeSinceLastHit < 3.5) || ship.aiState === 'flee' || inWhirlpoolDanger) {
        onCastSkill(ship, 'ghost', ship.x, ship.z, ship.yaw);
        return true;
      }
    }

    // 2. Flying Dutchman (aggressive underwater dive & breach ambush at medium range!)
    if (ship.dutchmanReady && dist >= 18 && dist <= 68 && hpRatio > 0.25) {
      const leadSec = Math.min(1.65, dist / 34);
      const predX = target.x + target.vx * leadSec * 0.72 + (Math.random() - 0.5) * 4;
      const predZ = target.z + target.vz * leadSec * 0.72 + (Math.random() - 0.5) * 4;
      const dirYaw = Math.atan2(predX - ship.x, predZ - ship.z);
      onCastSkill(ship, 'dutchman', predX, predZ, dirYaw);
      return true;
    }

    // 3. Mortar Barrage (long/mid-range artillery leading enemy motion with telegraphed red zones!)
    if (ship.mortarReady && dist >= 20 && dist <= 94) {
      const leadSec = 1.45;
      const aimX = target.x + target.vx * leadSec * 0.75 + (Math.random() - 0.5) * 6.5;
      const aimZ = target.z + target.vz * leadSec * 0.75 + (Math.random() - 0.5) * 6.5;
      onCastSkill(ship, 'mortar', aimX, aimZ, ship.yaw);
      return true;
    }

    // 4. Greek Fire Barrel (mid-range burning emerald sea trap across target's path!)
    if (ship.greekFireReady && dist >= 14 && dist <= 62) {
      const aimX = target.x + target.vx * 0.9 + (Math.random() - 0.5) * 4.5;
      const aimZ = target.z + target.vz * 0.9 + (Math.random() - 0.5) * 4.5;
      onCastSkill(ship, 'greek', aimX, aimZ, ship.yaw);
      return true;
    }

    // 5. Explosive Bomb Barrels — ALWAYS deployed in open sea behind the NPC's own stern (never tossed onto enemies!)
    if (ship.barrelReady && dist >= 10 && dist <= 46) {
      const fx = Math.sin(ship.yaw);
      const fz = Math.cos(ship.yaw);
      const dotFwd = (dx * fx + dz * fz) / dist;
      const sternDist = ship.stats.effectiveLength * 0.62 + 2.4;
      const sternX = ship.x - fx * sternDist;
      const sternZ = ship.z - fz * sternDist;
      // Deploy behind stern when an enemy is trailing or flanking in open water (clear of islands!)
      if (dotFwd < 0.35 && !this.isBlocked(sternX, sternZ, 5.5, colliders)) {
        onCastSkill(ship, 'barrel', 0, 0, ship.yaw);
        return true;
      }
    }

    return false;
  }

  private isBlocked(x: number, z: number, margin: number, colliders: IslandCollider[]): boolean {
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const r = c.radius + margin;
      const dx = x - c.x;
      const dz = z - c.z;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }
}
