import { WORLD_CONFIG } from '../config/worldConfig';
import type { IslandCollider } from '../world/ChunkGenerator';
import { sampleWave } from '../world/OceanWaveField';
import { DUTCHMAN_CONFIG, GHOST_MIST_CONFIG, type ShipEntity } from './ShipEntity';

export interface MovementEvents {
  dutchmanSubmerged?: boolean;
  dutchmanEmerged?: boolean;
  /** Non-zero intensity when a ship lands back into the ocean after jumping off a wave crest */
  splashImpact?: number;
}

const TWO_PI = Math.PI * 2;
const AIR_GRAVITY = 19.8;

function normalizeAngle(a: number): number {
  if (!Number.isFinite(a)) return 0;
  return ((((a + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function updateShipMovement(
  ship: ShipEntity,
  dt: number,
  time: number,
  colliders?: readonly IslandCollider[]
): MovementEvents {
  const out: MovementEvents = {};

  // Visual timers decay even while sinking
  ship.hitFlash = Math.max(0, ship.hitFlash - dt * 4.5);
  ship.growthBounce = Math.max(0, ship.growthBounce - dt * 3.2);
  ship.recoilOffset = Math.max(0, ship.recoilOffset - dt * 4.0);
  if (ship.jumpCooldown > 0) ship.jumpCooldown = Math.max(0, ship.jumpCooldown - dt);

  if (ship.dutchmanCooldown > 0 && ship.dutchmanPhase === 'none') {
    ship.dutchmanCooldown = Math.max(0, ship.dutchmanCooldown - dt);
  }
  if (ship.barrelCooldown > 0) {
    ship.barrelCooldown = Math.max(0, ship.barrelCooldown - dt);
  }
  if (ship.mortarCooldown > 0) {
    ship.mortarCooldown = Math.max(0, ship.mortarCooldown - dt);
  }
  if (ship.greekFireCooldown > 0) {
    ship.greekFireCooldown = Math.max(0, ship.greekFireCooldown - dt);
  }
  if (ship.ghostMistTimer > 0) {
    ship.ghostMistTimer = Math.max(0, ship.ghostMistTimer - dt);
    if (ship.ghostMistTimer <= 0) {
      ship.ghostMistCooldown = GHOST_MIST_CONFIG.cooldownDuration;
    }
  } else if (ship.ghostMistCooldown > 0) {
    ship.ghostMistCooldown = Math.max(0, ship.ghostMistCooldown - dt);
  }

  if (!ship.alive) {
    ship.dutchmanPhase = 'none';
    ship.ghostMistTimer = 0;
    ship.greekFireBurnTimer = 0;
    ship.airborne = false;
    ship.vy = 0;
    // Slow dramatic burning & sinking animation (~5.8 seconds total!)
    ship.sinkProgress = Math.min(1, ship.sinkProgress + dt * 0.17);
    ship.vx *= Math.exp(-dt * 1.8);
    ship.vz *= Math.exp(-dt * 1.8);
    ship.x += ship.vx * dt;
    ship.z += ship.vz * dt;
    const wave = sampleWave(ship.x, ship.z, time, colliders);
    const listSide = ship.id % 2 === 0 ? 1 : -1;
    const depthCurve = Math.pow(ship.sinkProgress, 1.45);
    const maxSinkDepth = ship.stats.effectiveLength * 0.95 + 4.0;
    ship.y = wave.height - 0.35 * ship.renderedScale - depthCurve * maxSinkDepth;
    ship.pitch = Math.sin(ship.sinkProgress * Math.PI * 0.7) * 0.42 + ship.sinkProgress * 0.25;
    ship.roll = listSide * (Math.pow(ship.sinkProgress, 0.85) * 1.18 + Math.sin(time * 2.5 + ship.id) * 0.05);
    return out;
  }

  // Smoothly interpolate visual scale toward target stats scale
  ship.renderedScale += (ship.stats.visualScale - ship.renderedScale) * (1 - Math.exp(-dt * 7.5));
  const hullDraft = ship.stats.modelType === 'Rowboat' ? 0.22 * ship.renderedScale : 0.42 * ship.renderedScale;
  const sizeRatio = Math.max(1, ship.stats.effectiveLength / 3.7);

  // Remote-controlled ships (other human captains & non-host bots) get XZ/yaw from the 60Hz Hermite interpolator;
  // here we compute sheltered Gerstner buoyancy, jet-ski crest hops, and Flying Dutchman curves!
  if (ship.isRemoteControlled) {
    const wave = sampleWave(ship.x, ship.z, time, colliders);
    const nfx = Math.sin(ship.yaw);
    const nfz = Math.cos(ship.yaw);
    const nrx = Math.cos(ship.yaw);
    const nrz = -Math.sin(ship.yaw);

    if (ship.dutchmanPhase !== 'none') {
      ship.airborne = false;
      ship.vy = 0;
      const maxSubmergeDepth = (ship.stats.modelType === 'Rowboat' ? 5.8 : 11.2) * ship.renderedScale;
      if (ship.dutchmanPhase === 'charging') {
        const t = Math.min(1, ship.dutchmanPhaseTimer / DUTCHMAN_CONFIG.chargeDuration);
        ship.dutchmanDepth = t * 0.35;
        ship.y = wave.height - hullDraft - ship.dutchmanDepth;
        ship.pitch = Math.sin(time * 24) * 0.035 + t * 0.08;
        ship.roll = Math.cos(time * 21) * 0.045;
      } else if (ship.dutchmanPhase === 'submerging') {
        const t = Math.min(1, ship.dutchmanPhaseTimer / DUTCHMAN_CONFIG.submergeDuration);
        const eased = t * t;
        ship.dutchmanDepth = 0.35 + eased * maxSubmergeDepth;
        ship.y = wave.height - hullDraft - ship.dutchmanDepth;
        ship.pitch = 0.08 + eased * 0.48;
      } else if (ship.dutchmanPhase === 'dashing') {
        ship.dutchmanDepth = maxSubmergeDepth;
        ship.y = wave.height - hullDraft - maxSubmergeDepth;
        ship.pitch = 0.15;
        ship.roll = 0;
      } else {
        const t = Math.min(1, ship.dutchmanPhaseTimer / DUTCHMAN_CONFIG.emergeDuration);
        let verticalOffset: number;
        if (t < 0.48) {
          const u = t / 0.48;
          const rise = 1 - Math.pow(1 - u, 3);
          verticalOffset = -maxSubmergeDepth * (1 - rise) + Math.sin(u * Math.PI * 0.5) * (1.85 * ship.renderedScale);
        } else {
          const u = (t - 0.48) / 0.52;
          verticalOffset = (1 - u * u) * (1.85 * ship.renderedScale);
        }
        ship.dutchmanDepth = Math.max(0, -verticalOffset);
        ship.y = wave.height - hullDraft + verticalOffset;
        ship.pitch = -Math.sin((1 - t) * Math.PI) * 0.46;
        ship.roll = Math.sin(t * Math.PI * 2) * 0.1;
      }
      return out;
    }

    ship.dutchmanDepth = 0;
    const speed = Math.hypot(ship.vx, ship.vz);
    const speedNorm = Math.min(1, speed / Math.max(1, ship.stats.maxSpeed));
    const splash = stepVerticalWaveJump(ship, wave, hullDraft, sizeRatio, speed, speedNorm, dt);
    if (splash > 0) out.splashImpact = splash;

    const waveFwdSlope = wave.slopeX * nfx + wave.slopeZ * nfz;
    const waveSideSlope = wave.slopeX * nrx + wave.slopeZ * nrz;
    const turnBank = -ship.angularVel * 0.105 * (0.4 + 0.6 * speedNorm);
    const targetPitch = ship.airborne
      ? clamp(-ship.vy * 0.056, -0.34, 0.46)
      : clamp(-Math.atan(waveFwdSlope) * 0.78, -0.42, 0.42);
    const targetRoll = clamp(
      (ship.airborne ? ship.roll * 0.92 : Math.atan(waveSideSlope) * 0.78) + turnBank,
      -0.48,
      0.48
    );
    ship.pitch += (targetPitch - ship.pitch) * (1 - Math.exp(-dt * 8));
    ship.roll += (targetRoll - ship.roll) * (1 - Math.exp(-dt * 7.5));
    return out;
  }

  // Flying Dutchman 4-phase sequence (immune throughout)
  if (ship.dutchmanPhase !== 'none') {
    ship.airborne = false;
    ship.vy = 0;
    ship.dutchmanPhaseTimer += dt;
    const wave = sampleWave(ship.x, ship.z, time, colliders);
    const maxSubmergeDepth =
      (ship.stats.modelType === 'Rowboat' ? 5.8 : 11.2) * ship.renderedScale;

    if (ship.dutchmanPhase === 'charging') {
      ship.vx *= Math.exp(-dt * 9.0);
      ship.vz *= Math.exp(-dt * 9.0);
      ship.x += ship.vx * dt;
      ship.z += ship.vz * dt;
      const diff = normalizeAngle(ship.dutchmanDirYaw - ship.yaw);
      ship.yaw += diff * (1 - Math.exp(-dt * 7.5));
      ship.angularVel = 0;

      const t = Math.min(1, ship.dutchmanPhaseTimer / DUTCHMAN_CONFIG.chargeDuration);
      ship.dutchmanDepth = t * 0.35;
      ship.y = wave.height - hullDraft - ship.dutchmanDepth;
      ship.pitch = Math.sin(time * 24) * 0.035 + t * 0.08;
      ship.roll = Math.cos(time * 21) * 0.045;

      if (ship.dutchmanPhaseTimer >= DUTCHMAN_CONFIG.chargeDuration) {
        ship.dutchmanPhase = 'submerging';
        ship.dutchmanPhaseTimer = 0;
        ship.yaw = ship.dutchmanDirYaw;
        out.dutchmanSubmerged = true;
      }
      return out;
    }

    if (ship.dutchmanPhase === 'submerging') {
      ship.vx *= Math.exp(-dt * 8.0);
      ship.vz *= Math.exp(-dt * 8.0);
      const t = Math.min(1, ship.dutchmanPhaseTimer / DUTCHMAN_CONFIG.submergeDuration);
      const eased = t * t;
      ship.dutchmanDepth = 0.35 + eased * maxSubmergeDepth;
      ship.y = wave.height - hullDraft - ship.dutchmanDepth;
      ship.pitch = 0.08 + eased * 0.48;
      ship.roll *= Math.exp(-dt * 6);

      if (ship.dutchmanPhaseTimer >= DUTCHMAN_CONFIG.submergeDuration) {
        ship.dutchmanPhase = 'dashing';
        ship.dutchmanPhaseTimer = 0;
      }
      return out;
    }

    if (ship.dutchmanPhase === 'dashing') {
      const fx = Math.sin(ship.dutchmanDirYaw);
      const fz = Math.cos(ship.dutchmanDirYaw);
      const dashSpeed = DUTCHMAN_CONFIG.dashBaseSpeed + ship.stats.effectiveLength * 1.45;
      ship.vx = fx * dashSpeed;
      ship.vz = fz * dashSpeed;
      ship.x += ship.vx * dt;
      ship.z += ship.vz * dt;
      ship.yaw = ship.dutchmanDirYaw;
      ship.dutchmanDepth = maxSubmergeDepth;
      ship.y = wave.height - hullDraft - maxSubmergeDepth;
      ship.pitch = 0.15;
      ship.roll = 0;

      if (ship.dutchmanPhaseTimer >= DUTCHMAN_CONFIG.dashDuration) {
        ship.dutchmanPhase = 'emerging';
        ship.dutchmanPhaseTimer = 0;
        ship.dutchmanEmergeTriggered = true;
        out.dutchmanEmerged = true;
      }
      return out;
    }

    if (ship.dutchmanPhase === 'emerging') {
      const t = Math.min(1, ship.dutchmanPhaseTimer / DUTCHMAN_CONFIG.emergeDuration);
      ship.vx *= Math.exp(-dt * 3.8);
      ship.vz *= Math.exp(-dt * 3.8);
      ship.x += ship.vx * dt;
      ship.z += ship.vz * dt;

      let verticalOffset: number;
      if (t < 0.48) {
        const u = t / 0.48;
        const rise = 1 - Math.pow(1 - u, 3);
        verticalOffset = -maxSubmergeDepth * (1 - rise) + Math.sin(u * Math.PI * 0.5) * (1.85 * ship.renderedScale);
      } else {
        const u = (t - 0.48) / 0.52;
        verticalOffset = (1 - u * u) * (1.85 * ship.renderedScale);
      }

      ship.dutchmanDepth = Math.max(0, -verticalOffset);
      ship.y = wave.height - hullDraft + verticalOffset;
      ship.pitch = -Math.sin((1 - t) * Math.PI) * 0.46;
      ship.roll = Math.sin(t * Math.PI * 2) * 0.1;

      if (ship.dutchmanPhaseTimer >= DUTCHMAN_CONFIG.emergeDuration) {
        ship.dutchmanPhase = 'none';
        ship.dutchmanPhaseTimer = 0;
        ship.dutchmanDepth = 0;
        ship.dutchmanCooldown = DUTCHMAN_CONFIG.cooldownDuration;
      }
      return out;
    }
  }

  const fx = Math.sin(ship.yaw);
  const fz = Math.cos(ship.yaw);
  const rx = Math.cos(ship.yaw);
  const rz = -Math.sin(ship.yaw);

  // Project velocity onto ship local axes (forward & sideways)
  let fwdSpeed = ship.vx * fx + ship.vz * fz;
  let latSpeed = ship.vx * rx + ship.vz * rz;

  // Steering: crisp in water, reduced rudder authority while flying airborne off a wave crest!
  const speedNorm = Math.min(1, Math.abs(fwdSpeed) / Math.max(1, ship.stats.maxSpeed));
  const airSteerMult = ship.airborne ? 0.24 : 1.0;
  const steerAuthority = (0.65 + 0.35 * speedNorm) * airSteerMult;
  const reverseFlip = fwdSpeed < -1.2 ? -1 : 1;
  const targetAngVel = ship.inputSteer * ship.stats.turnSpeed * steerAuthority * reverseFlip;
  ship.angularVel += (targetAngVel - ship.angularVel) * (1 - Math.exp(-dt * 8.0));
  ship.yaw += ship.angularVel * dt;

  // Recompute basis after yaw update
  const nfx = Math.sin(ship.yaw);
  const nfz = Math.cos(ship.yaw);
  const nrx = Math.cos(ship.yaw);
  const nrz = -Math.sin(ship.yaw);

  // Forward / reverse propulsion (only bites in water; airborne ships glide freely across troughs!)
  if (!ship.airborne) {
    if (ship.inputThrottle > 0.01) {
      fwdSpeed += ship.inputThrottle * ship.stats.acceleration * dt;
    } else if (ship.inputThrottle < -0.01) {
      fwdSpeed += ship.inputThrottle * ship.stats.acceleration * 0.72 * dt;
    }
  }

  // Water drag vs low midair aerodynamic drag
  const forwardDrag = ship.airborne
    ? 0.14
    : Math.max(0.38, 1.18 / Math.pow(sizeRatio, 0.42));
  const lateralDrag = ship.airborne ? 0.25 : 4.2;
  fwdSpeed *= Math.exp(-dt * forwardDrag);
  latSpeed *= Math.exp(-dt * lateralDrag);

  // Clamp top speeds (allow slight surfing overspeed down steep wave faces!)
  const effectiveMaxSpeed = ship.isGhostMistActive
    ? ship.stats.maxSpeed * GHOST_MIST_CONFIG.speedMultiplier
    : ship.stats.maxSpeed;
  const surfCap = effectiveMaxSpeed * 1.24;
  if (fwdSpeed > surfCap) {
    fwdSpeed += (surfCap - fwdSpeed) * (1 - Math.exp(-dt * 5));
  } else if (!ship.airborne && fwdSpeed > effectiveMaxSpeed) {
    fwdSpeed += (effectiveMaxSpeed - fwdSpeed) * (1 - Math.exp(-dt * 3.2));
  } else if (fwdSpeed < -ship.stats.reverseSpeed) {
    fwdSpeed += (-ship.stats.reverseSpeed - fwdSpeed) * (1 - Math.exp(-dt * 6));
  }

  ship.vx = nfx * fwdSpeed + nrx * latSpeed;
  ship.vz = nfz * fwdSpeed + nrz * latSpeed;

  // Sample sheltered Gerstner wave field at ship position
  const wave = sampleWave(ship.x, ship.z, time, colliders);

  // Dead-in-the-Water Physical Wave Push & Downhill Surfing!
  // Steep open-ocean swells physically slide & shove boats down wave faces (calmer near sheltered islands!)
  if (!ship.airborne && !ship.isGhostMistActive) {
    const massMobility = 1 / Math.pow(Math.max(0.75, ship.stats.mass), 0.28);
    const wavePush = 16.5 * massMobility * wave.shelter;
    // Gravity slides the hull down the tilted water surface (-slope)
    ship.vx -= wave.slopeX * wavePush * dt;
    ship.vz -= wave.slopeZ * wavePush * dt;
    // Subtle orbital crest surge in the primary swell direction when riding near wave peaks
    if (wave.height > 0.35) {
      const surge = Math.min(1.5, wave.height) * 1.35 * massMobility * wave.shelter * dt;
      ship.vx += 0.857 * surge;
      ship.vz += 0.515 * surge;
    }
  }

  ship.x += ship.vx * dt;
  ship.z += ship.vz * dt;

  // Soft ocean-current arena boundary so captains never drift kilometers apart in an empty void
  const arenaSoft = WORLD_CONFIG.arenaRadius;
  const arenaHard = arenaSoft + 32;
  const distFromCenter = Math.hypot(ship.x, ship.z);
  if (distFromCenter > arenaSoft) {
    const invD = 1 / Math.max(1, distFromCenter);
    const inX = -ship.x * invD;
    const inZ = -ship.z * invD;
    const excess = Math.min(1, (distFromCenter - arenaSoft) / 32);
    const pushAccel = (14 + excess * 28) * dt;
    ship.vx += inX * pushAccel;
    ship.vz += inZ * pushAccel;
    if (distFromCenter > arenaHard) {
      ship.x = ship.x * invD * arenaHard;
      ship.z = ship.z * invD * arenaHard;
    }
  }

  // Dead-in-the-Water Jet-Ski Wave-Crest Launch, Airborne Hangtime & Splashdown!
  const speed = Math.hypot(ship.vx, ship.vz);
  const splash = stepVerticalWaveJump(ship, wave, hullDraft, sizeRatio, speed, speedNorm, dt);
  if (splash > 0) out.splashImpact = splash;

  // Dynamic pitch & roll: aggressive swell tilting in water, heroic nose-up jet-ski arc in midair!
  const waveFwdSlope = wave.slopeX * nfx + wave.slopeZ * nfz;
  const waveSideSlope = wave.slopeX * nrx + wave.slopeZ * nrz;
  const accelPitch = !ship.airborne ? -ship.inputThrottle * 0.065 : 0;
  const turnBank = -ship.angularVel * 0.11 * (0.4 + 0.6 * speedNorm);

  const targetPitch = ship.airborne
    ? clamp(-ship.vy * 0.056, -0.34, 0.46)
    : clamp(-Math.atan(waveFwdSlope) * 0.82 + accelPitch, -0.44, 0.44);
  const targetRoll = clamp(
    (ship.airborne ? ship.roll * 0.94 : Math.atan(waveSideSlope) * 0.82) + turnBank,
    -0.5,
    0.5
  );

  ship.pitch += (targetPitch - ship.pitch) * (1 - Math.exp(-dt * (ship.airborne ? 6.5 : 8.5)));
  ship.roll += (targetRoll - ship.roll) * (1 - Math.exp(-dt * 7.5));

  return out;
}

/**
 * Simulates spring-buoyancy + Dead-in-the-Water jet-ski crest launches & splashdowns.
 * Returns splash impact intensity (> 0) on landing from a jump.
 */
function stepVerticalWaveJump(
  ship: ShipEntity,
  wave: { height: number; slopeX: number; slopeZ: number; velY: number; shelter: number },
  hullDraft: number,
  sizeRatio: number,
  speed: number,
  speedNorm: number,
  dt: number
): number {
  const waterlineY = wave.height - hullDraft;
  // Exact kinematic vertical velocity of the wave surface underneath the moving hull: dh/dt + v . grad(h)
  const rampVelY = wave.velY + ship.vx * wave.slopeX + ship.vz * wave.slopeZ;

  // First frame initialization guard
  if (!ship.airborne && Math.abs(ship.y - waterlineY) > 7.5) {
    ship.y = waterlineY;
    ship.vy = 0;
    return 0;
  }

  if (ship.airborne) {
    ship.airTime += dt;
    ship.vy -= AIR_GRAVITY * dt;
    ship.y += ship.vy * dt;

    // Splashdown back into the ocean!
    if (ship.y <= waterlineY && ship.vy < 0) {
      const impact = Math.abs(ship.vy - rampVelY);
      const hadRealAir = ship.airTime > 0.15;
      ship.airborne = false;
      ship.airTime = 0;
      ship.jumpCooldown = 0.52;
      // Plunge slightly below waterline then bounce smoothly via spring buoyancy
      ship.y = waterlineY - Math.min(0.45, impact * 0.04);
      ship.vy = -Math.min(3.2, impact * 0.24);
      if (hadRealAir && impact > 3.5) {
        return clamp(impact * 0.21, 0.7, 2.0);
      }
    }
    return 0;
  }

  // In water: buoyant spring-damper follows rolling swells tightly while preserving upward climb momentum
  const dy = waterlineY - ship.y;
  const accelY = dy * 46.0 + (rampVelY - ship.vy) * 7.8;
  ship.vy += accelY * dt;
  ship.y += ship.vy * dt;

  // Jet-ski crest launch check!
  // Fires when moving briskly across a tall open-ocean crest and the wave drops away under the hull
  if (
    ship.jumpCooldown <= 0 &&
    wave.shelter > 0.38 &&
    speed > 4.8 &&
    wave.height > 0.34 &&
    ship.vy > 1.8 &&
    ship.vy > rampVelY + 1.15
  ) {
    // Nimble Rowboats & Sloops catch lively jet-ski air; colossal Man-o'-Wars make heavy dramatic hops!
    const agility = clamp(1.32 / Math.pow(sizeRatio, 0.38), 0.52, 1.38);
    const launchVy = clamp(
      (ship.vy * 1.12 + (2.3 + speedNorm * 3.9) * wave.shelter) * agility,
      4.2,
      10.8
    );
    ship.airborne = true;
    ship.airTime = 0;
    ship.vy = launchVy;
    ship.y = Math.max(ship.y, waterlineY + 0.08);
    // Subtle forward jet-ski lip kick on takeoff!
    if (!ship.isRemoteControlled) {
      const fx = Math.sin(ship.yaw);
      const fz = Math.cos(ship.yaw);
      const hopBoost = 1.45 * agility * wave.shelter;
      ship.vx += fx * hopBoost;
      ship.vz += fz * hopBoost;
    }
  }

  return 0;
}
