import { WORLD_CONFIG } from '../config/worldConfig';
import type { IslandCollider } from '../world/ChunkGenerator';
import { sampleWakeTrail, sampleWave } from '../world/OceanWaveField';
import { DUTCHMAN_CONFIG, GHOST_MIST_CONFIG, type ShipEntity } from './ShipEntity';

export interface LandingImpact {
  fallHeight: number;
  impactSpeed: number;
  splashIntensity: number;
}

export interface MovementEvents {
  dutchmanSubmerged?: boolean;
  dutchmanEmerged?: boolean;
  /** Detailed water landing data scaled by fall height when a ship plunges back into the sea */
  landing?: LandingImpact;
}

const TWO_PI = Math.PI * 2;
const AIR_GRAVITY = 14.5;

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

  // Reset single-tick landing crush window before stepping physics
  ship.lastFallHeight = 0;
  ship.lastFallSpeed = 0;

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
    const wakeContrib = sampleWakeTrail(ship.x, ship.z, ship.id);
    wave.height += wakeContrib.height;
    wave.slopeX += wakeContrib.slopeX;
    wave.slopeZ += wakeContrib.slopeZ;
    wave.velY += wakeContrib.velY;

    const speed = Math.hypot(ship.vx, ship.vz);
    const speedNorm = Math.min(1, speed / Math.max(1, ship.stats.maxSpeed));
    const landing = stepVerticalWaveJump(ship, wave, hullDraft, sizeRatio, speed, speedNorm, dt);
    if (landing) out.landing = landing;

    const waveFwdSlope = wave.slopeX * nfx + wave.slopeZ * nfz;
    const waveSideSlope = wave.slopeX * nrx + wave.slopeZ * nrz;
    const turnBank = -ship.angularVel * 0.105 * (0.4 + 0.6 * speedNorm);
    const targetPitch = ship.airborne
      ? clamp(-ship.vy * 0.062, -0.38, 0.52)
      : clamp(-Math.atan(waveFwdSlope) * 0.82, -0.44, 0.44);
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

  // Top speed driven directly by Sail Area; acceleration scales down smoothly with hull size!
  const effectiveMaxSpeed = ship.isGhostMistActive
    ? ship.stats.maxSpeed * GHOST_MIST_CONFIG.speedMultiplier
    : ship.stats.maxSpeed;

  // Forward / reverse propulsion: larger hulls take noticeably longer to get moving,
  // yet their larger sails carry them smoothly all the way up to higher cruising top speeds!
  if (!ship.airborne) {
    if (ship.inputThrottle > 0.01) {
      fwdSpeed += ship.inputThrottle * ship.stats.acceleration * dt;
      // Matched equilibrium hydrodynamic drag so every ship reaches 100% of its sail-driven maxSpeed
      const cruiseDrag = ship.stats.acceleration / Math.max(8, effectiveMaxSpeed * 1.18);
      fwdSpeed *= Math.exp(-dt * cruiseDrag);
    } else if (ship.inputThrottle < -0.01) {
      fwdSpeed += ship.inputThrottle * ship.stats.acceleration * 0.72 * dt;
      const revDrag = Math.max(0.65, 1.35 / Math.pow(sizeRatio, 0.35));
      fwdSpeed *= Math.exp(-dt * revDrag);
    } else {
      // Majestic heavy coasting glide for big warships when off-throttle
      const coastDrag = Math.max(0.24, 1.05 / Math.pow(sizeRatio, 0.48));
      fwdSpeed *= Math.exp(-dt * coastDrag);
    }
    latSpeed *= Math.exp(-dt * 4.2);
  } else {
    // Low midair aerodynamic drag so boats soar cleanly from crest to crest over troughs!
    fwdSpeed *= Math.exp(-dt * 0.09);
    latSpeed *= Math.exp(-dt * 0.22);
  }

  // Clamp top speeds (allow thrilling downhill wave surfing & airborne crest vaults!)
  const surfCap = effectiveMaxSpeed * 1.28;
  if (fwdSpeed > surfCap) {
    fwdSpeed += (surfCap - fwdSpeed) * (1 - Math.exp(-dt * 4.5));
  } else if (!ship.airborne && fwdSpeed > effectiveMaxSpeed) {
    fwdSpeed += (effectiveMaxSpeed - fwdSpeed) * (1 - Math.exp(-dt * 2.6));
  } else if (fwdSpeed < -ship.stats.reverseSpeed) {
    fwdSpeed += (-ship.stats.reverseSpeed - fwdSpeed) * (1 - Math.exp(-dt * 6));
  }

  ship.vx = nfx * fwdSpeed + nrx * latSpeed;
  ship.vz = nfz * fwdSpeed + nrz * latSpeed;

  // Sample sheltered Gerstner wave field + shockwaves + other ships' persistent curving Kelvin wakes!
  const wave = sampleWave(ship.x, ship.z, time, colliders);
  const wakeContrib = sampleWakeTrail(ship.x, ship.z, ship.id);
  wave.height += wakeContrib.height;
  wave.slopeX += wakeContrib.slopeX;
  wave.slopeZ += wakeContrib.slopeZ;
  wave.velY += wakeContrib.velY;

  // Dead-in-the-Water Physical Wave Push & Downhill Surfing!
  // Steep open-ocean swells, shockwaves & big ships' wakes physically slide & shove boats!
  if (!ship.airborne && !ship.isGhostMistActive) {
    const massMobility = 1 / Math.pow(Math.max(0.75, ship.stats.mass), 0.28);
    const wavePush = 17.5 * massMobility * Math.max(wave.shelter, Math.abs(wakeContrib.height) > 0.12 ? 0.85 : 0);
    // Gravity slides the hull down the tilted water surface (-slope)
    ship.vx -= wave.slopeX * wavePush * dt;
    ship.vz -= wave.slopeZ * wavePush * dt;
    // Subtle orbital crest surge in the primary swell direction when riding near wave peaks
    if (wave.height > 0.32) {
      const surge = Math.min(2.2, wave.height) * 1.4 * massMobility * wave.shelter * dt;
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

  // Dead-in-the-Water Wave-to-Wave Jet-Ski Launch, Airborne Hangtime & Fall-Height Splashdown!
  const speed = Math.hypot(ship.vx, ship.vz);
  const landing = stepVerticalWaveJump(ship, wave, hullDraft, sizeRatio, speed, speedNorm, dt);
  if (landing) out.landing = landing;

  // Dynamic pitch & roll: aggressive swell tilting in water, heroic nose-up jet-ski arc in midair!
  const waveFwdSlope = wave.slopeX * nfx + wave.slopeZ * nfz;
  const waveSideSlope = wave.slopeX * nrx + wave.slopeZ * nrz;
  const accelPitch = !ship.airborne ? -ship.inputThrottle * 0.065 : 0;
  const turnBank = -ship.angularVel * 0.11 * (0.4 + 0.6 * speedNorm);

  const targetPitch = ship.airborne
    ? clamp(-ship.vy * 0.062, -0.38, 0.52)
    : clamp(-Math.atan(waveFwdSlope) * 0.86 + accelPitch, -0.46, 0.46);
  const targetRoll = clamp(
    (ship.airborne ? ship.roll * 0.94 : Math.atan(waveSideSlope) * 0.84) + turnBank,
    -0.52,
    0.52
  );

  ship.pitch += (targetPitch - ship.pitch) * (1 - Math.exp(-dt * (ship.airborne ? 6.5 : 8.5)));
  ship.roll += (targetRoll - ship.roll) * (1 - Math.exp(-dt * 7.5));

  return out;
}

/**
 * Simulates asymmetric spring-buoyancy + Dead-in-the-Water continuous wave-to-wave crest jumping!
 * Ships reliably launch airborne off normal open-sea swells AND get hurled sky-high by extravagant shockwaves.
 */
function stepVerticalWaveJump(
  ship: ShipEntity,
  wave: { height: number; slopeX: number; slopeZ: number; velY: number; shelter: number },
  hullDraft: number,
  sizeRatio: number,
  speed: number,
  speedNorm: number,
  dt: number
): LandingImpact | null {
  const waterlineY = wave.height - hullDraft;
  // Exact kinematic vertical velocity of the wave surface underneath the moving hull: dh/dt + v . grad(h)
  const rampVelY = wave.velY + ship.vx * wave.slopeX + ship.vz * wave.slopeZ;

  // First frame initialization guard
  if (!ship.airborne && Math.abs(ship.y - waterlineY) > 12.0) {
    ship.y = waterlineY;
    ship.vy = 0;
    return null;
  }

  if (ship.airborne) {
    ship.airTime += dt;
    ship.vy -= AIR_GRAVITY * dt;
    ship.y += ship.vy * dt;

    // Record peak height above live ocean waterline so landing wave & crush damage scale with fall height!
    const clearance = ship.y - waterlineY;
    if (clearance > ship.peakAirClearance) {
      ship.peakAirClearance = clearance;
    }

    // Splashdown back into the next ocean wave!
    if (ship.y <= waterlineY && ship.vy < 0) {
      const impactSpeed = Math.abs(ship.vy - rampVelY);
      const fallHeight = Math.max(0, ship.peakAirClearance);
      const hadRealAir = ship.airTime > 0.14;
      ship.airborne = false;
      ship.airTime = 0;
      ship.peakAirClearance = 0;
      ship.jumpCooldown = 0.26;
      // Preserve landing stats for CollisionSystem's aerial crush check on this tick!
      ship.lastFallHeight = hadRealAir ? fallHeight : 0;
      ship.lastFallSpeed = hadRealAir ? impactSpeed : 0;
      // Plunge briefly into the trough scaled by drop energy then spring back up cleanly
      ship.y = waterlineY - Math.min(1.35, 0.12 + fallHeight * 0.08 + impactSpeed * 0.035);
      ship.vy = -Math.min(5.5, impactSpeed * 0.24);
      if (hadRealAir && (fallHeight > 0.3 || impactSpeed > 2.5)) {
        const splashIntensity = clamp(0.6 + fallHeight * 0.26 + impactSpeed * 0.11, 0.7, 3.6);
        return { fallHeight, impactSpeed, splashIntensity };
      }
    }
    return null;
  }

  // Asymmetric buoyant spring: grips tightly while climbing up a wave face so hull gains strong upward vy,
  // then releases downward suction over the crest so boats naturally launch off normal swells!
  const dy = waterlineY - ship.y;
  const cresting = ship.vy > 0.6 && rampVelY < ship.vy;
  const springK = cresting ? 24.0 : 52.0;
  const dampK = cresting ? 1.55 : 9.2;
  const accelY = dy * springK + (rampVelY - ship.vy) * dampK;
  ship.vy += accelY * dt;
  ship.y += ship.vy * dt;

  // 1. Normal open-sea crest-to-crest wave jump!
  const normalCrestLaunch =
    ship.jumpCooldown <= 0 &&
    wave.shelter > 0.3 &&
    speed > 3.4 &&
    wave.height > 0.18 &&
    ship.vy > 1.05 &&
    ship.vy > rampVelY + 0.48;

  // 2. Extravagant explosion / heavy-cannon / giant-skill tsunami super-launch (launches even slow ships!)
  const tsunamiLaunch =
    ship.jumpCooldown <= 0 &&
    (wave.velY > 3.6 || (wave.height > 2.2 && rampVelY > 2.4));

  if (normalCrestLaunch || tsunamiLaunch) {
    const agility = clamp(1.36 / Math.pow(sizeRatio, 0.34), 0.58, 1.42);
    const normalVy = clamp(
      (ship.vy * 1.18 + (3.4 + speedNorm * 4.8) * Math.max(0.45, wave.shelter)) * agility,
      5.2,
      14.2
    );
    const launchVy = tsunamiLaunch
      ? Math.min(34, Math.max(normalVy, ship.vy + Math.max(wave.velY, rampVelY) * 0.58))
      : normalVy;

    ship.airborne = true;
    ship.airTime = 0;
    ship.peakAirClearance = Math.max(0, ship.y - waterlineY);
    ship.jumpId++;
    ship.vy = launchVy;
    ship.y = Math.max(ship.y, waterlineY + 0.1);

    // Forward crest-vault kick carries the ship heroically across the trough onto the next wave!
    if (!ship.isRemoteControlled) {
      const fx = Math.sin(ship.yaw);
      const fz = Math.cos(ship.yaw);
      const hopBoost = (2.1 + speedNorm * 1.7) * agility * Math.max(0.45, wave.shelter);
      ship.vx += fx * hopBoost;
      ship.vz += fz * hopBoost;
    }
  }

  return null;
}
