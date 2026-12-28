import { WORLD_CONFIG } from '../config/worldConfig';
import type { IslandCollider } from '../world/ChunkGenerator';
import { getWaveHeight, sampleWakeTrail, sampleWave } from '../world/OceanWaveField';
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
const AIR_GRAVITY = 15.2;

function normalizeAngle(a: number): number {
  if (!Number.isFinite(a)) return 0;
  return ((((a + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** AAA semi-implicit second-order spring integrator (smooth inertial nautical feel with natural settle!) */
function stepSecondOrderSpring(
  val: number,
  vel: number,
  target: number,
  omega: number,
  zeta: number,
  dt: number
): [number, number] {
  const f = 1 + 2 * dt * zeta * omega;
  const oo = omega * omega;
  const hoo = dt * oo;
  const hhoo = dt * hoo;
  const detInv = 1 / (f + hhoo);
  const nextVal = (f * val + dt * vel + hhoo * target) * detInv;
  const nextVel = (vel + hoo * (target - val)) * detInv;
  return [nextVal, nextVel];
}

/**
 * AAA 4-point hull buoyancy wave sampler (Bow, Stern, Port, Starboard):
 * Tiny boats bob nimbly on short chop while colossal warships bridge across chop and pitch majestically over swells!
 */
function sampleFourPointHullAngles(
  ship: ShipEntity,
  fx: number,
  fz: number,
  rx: number,
  rz: number,
  time: number,
  colliders?: readonly IslandCollider[]
): { pitchAngle: number; rollAngle: number } {
  const halfL = Math.max(1.4, ship.stats.effectiveLength * 0.42);
  const halfW = Math.max(0.85, ship.stats.effectiveWidth * 0.46);

  const bowX = ship.x + fx * halfL;
  const bowZ = ship.z + fz * halfL;
  const sternX = ship.x - fx * halfL;
  const sternZ = ship.z - fz * halfL;
  const portX = ship.x + rx * halfW;
  const portZ = ship.z + rz * halfW;
  const stbdX = ship.x - rx * halfW;
  const stbdZ = ship.z - rz * halfW;

  const hBow = getWaveHeight(bowX, bowZ, time, colliders) + sampleWakeTrail(bowX, bowZ, ship.id).height;
  const hStern = getWaveHeight(sternX, sternZ, time, colliders) + sampleWakeTrail(sternX, sternZ, ship.id).height;
  const hPort = getWaveHeight(portX, portZ, time, colliders) + sampleWakeTrail(portX, portZ, ship.id).height;
  const hStbd = getWaveHeight(stbdX, stbdZ, time, colliders) + sampleWakeTrail(stbdX, stbdZ, ship.id).height;

  // Bow higher than stern -> negative X rotation tilts the bow upward (+Z forward)
  const pitchAngle = -Math.atan2(hBow - hStern, halfL * 2);
  const rollAngle = Math.atan2(hPort - hStbd, halfW * 2);
  return { pitchAngle, rollAngle };
}

export function updateShipMovement(
  ship: ShipEntity,
  dt: number,
  time: number,
  colliders?: readonly IslandCollider[]
): MovementEvents {
  const out: MovementEvents = {};

  // Self-healing NaN / Infinity safety guard so physics can NEVER freeze a ship!
  if (!Number.isFinite(ship.x) || !Number.isFinite(ship.z)) {
    ship.x = 0;
    ship.z = 0;
  }
  if (!Number.isFinite(ship.vx)) ship.vx = 0;
  if (!Number.isFinite(ship.vz)) ship.vz = 0;
  if (!Number.isFinite(ship.y)) ship.y = 0;
  if (!Number.isFinite(ship.vy)) ship.vy = 0;
  if (!Number.isFinite(ship.yaw)) ship.yaw = 0;
  if (!Number.isFinite(ship.angularVel)) ship.angularVel = 0;
  if (!Number.isFinite(ship.pitch)) ship.pitch = 0;
  if (!Number.isFinite(ship.roll)) ship.roll = 0;
  if (!Number.isFinite(ship.pitchVel)) ship.pitchVel = 0;
  if (!Number.isFinite(ship.rollVel)) ship.rollVel = 0;
  if (!Number.isFinite(ship.dutchmanPhaseTimer)) ship.dutchmanPhaseTimer = 0;

  // Reset single-tick landing crush window before stepping physics
  ship.lastFallHeight = 0;
  ship.lastFallSpeed = 0;

  // Visual timers & AAA second-order spring recovery for recoil + waterline heave dip
  ship.hitFlash = Math.max(0, ship.hitFlash - dt * 4.5);
  ship.growthBounce = Math.max(0, ship.growthBounce - dt * 2.8);
  [ship.recoilOffset, ship.recoilVel] = stepSecondOrderSpring(ship.recoilOffset, ship.recoilVel, 0, 11.5, 0.72, dt);
  if (Math.abs(ship.recoilOffset) < 0.002 && Math.abs(ship.recoilVel) < 0.01) {
    ship.recoilOffset = 0;
    ship.recoilVel = 0;
  }
  [ship.heaveDip, ship.heaveDipVel] = stepSecondOrderSpring(ship.heaveDip, ship.heaveDipVel, 0, 7.2, 0.62, dt);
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
      // Remote AI bots don't stream dutchmanProgress in BOT_BATCH, so advance their dive timeline locally on clients!
      if (!ship.isRemotePlayer) {
        ship.dutchmanPhaseTimer += dt;
        if (ship.dutchmanPhase === 'charging' && ship.dutchmanPhaseTimer >= DUTCHMAN_CONFIG.chargeDuration) {
          ship.dutchmanPhase = 'submerging';
          ship.dutchmanPhaseTimer = 0;
          out.dutchmanSubmerged = true;
        } else if (ship.dutchmanPhase === 'submerging' && ship.dutchmanPhaseTimer >= DUTCHMAN_CONFIG.submergeDuration) {
          ship.dutchmanPhase = 'dashing';
          ship.dutchmanPhaseTimer = 0;
        } else if (ship.dutchmanPhase === 'dashing' && ship.dutchmanPhaseTimer >= DUTCHMAN_CONFIG.dashDuration) {
          ship.dutchmanPhase = 'emerging';
          ship.dutchmanPhaseTimer = 0;
          out.dutchmanEmerged = true;
        } else if (ship.dutchmanPhase === 'emerging' && ship.dutchmanPhaseTimer >= DUTCHMAN_CONFIG.emergeDuration) {
          ship.dutchmanPhase = 'none';
          ship.dutchmanPhaseTimer = 0;
          ship.dutchmanDepth = 0;
        }
      }
      const maxSubmergeDepth = (ship.stats.modelType === 'Rowboat' ? 5.8 : 11.2) * ship.renderedScale;
      if (ship.dutchmanPhase === 'none') {
        ship.y = wave.height - hullDraft;
        return out;
      }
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

    const hullAngles = sampleFourPointHullAngles(ship, nfx, nfz, nrx, nrz, time, colliders);
    const turnBank = -ship.angularVel * 0.115 * (0.4 + 0.6 * speedNorm);
    const targetPitch = ship.airborne
      ? clamp(-ship.vy * 0.056, -0.36, 0.48)
      : clamp(hullAngles.pitchAngle * 0.92, -0.44, 0.44);
    const targetRoll = clamp(
      (ship.airborne ? ship.roll * 0.92 : hullAngles.rollAngle * 0.92) + turnBank,
      -0.48,
      0.48
    );
    const springOmega = clamp(7.2 / Math.pow(sizeRatio, 0.24), 4.0, 7.6);
    [ship.pitch, ship.pitchVel] = stepSecondOrderSpring(ship.pitch, ship.pitchVel, targetPitch, springOmega, 0.72, dt);
    [ship.roll, ship.rollVel] = stepSecondOrderSpring(ship.roll, ship.rollVel, targetRoll, springOmega * 0.88, 0.68, dt);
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

  // Steering: crisp in water, responsive partial rudder authority even during brief crest hops (never feels locked!)
  const speedNorm = Math.min(1, Math.abs(fwdSpeed) / Math.max(1, ship.stats.maxSpeed));
  const airSteerMult = ship.airborne ? 0.56 : 1.0;
  const steerAuthority = (0.68 + 0.32 * speedNorm) * airSteerMult;
  const reverseFlip = fwdSpeed < -1.2 ? -1 : 1;
  const targetAngVel = ship.inputSteer * ship.stats.turnSpeed * steerAuthority * reverseFlip;
  ship.angularVel += (targetAngVel - ship.angularVel) * (1 - Math.exp(-dt * 8.5));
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
    // Keep subtle sail wind push responsive while gliding airborne so throttle NEVER feels dead!
    if (ship.inputThrottle > 0.01) {
      fwdSpeed += ship.inputThrottle * ship.stats.acceleration * 0.28 * dt;
    } else if (ship.inputThrottle < -0.01) {
      fwdSpeed += ship.inputThrottle * ship.stats.acceleration * 0.18 * dt;
    }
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

  // AAA 4-point hull pitch & roll driven by critically-damped harmonic springs (heavy cinematic sway on big ships!)
  const hullAngles = sampleFourPointHullAngles(ship, nfx, nfz, nrx, nrz, time, colliders);
  const accelPitch = !ship.airborne ? -ship.inputThrottle * 0.068 : 0;
  const turnBank = -ship.angularVel * 0.135 * (0.35 + 0.65 * speedNorm);

  const targetPitch = ship.airborne
    ? clamp(-ship.vy * 0.058, -0.36, 0.5)
    : clamp(hullAngles.pitchAngle * 0.94 + accelPitch, -0.45, 0.45);
  const targetRoll = clamp(
    (ship.airborne ? ship.roll * 0.94 : hullAngles.rollAngle * 0.92) + turnBank,
    -0.52,
    0.52
  );

  // Larger hulls have deeper, slower nautical rocking frequencies; rowboats stay nimble and snappy
  const springOmega = clamp(7.4 / Math.pow(sizeRatio, 0.24), 4.1, 7.8);
  const pitchOmega = ship.airborne ? springOmega * 0.85 : springOmega;
  [ship.pitch, ship.pitchVel] = stepSecondOrderSpring(ship.pitch, ship.pitchVel, targetPitch, pitchOmega, 0.72, dt);
  [ship.roll, ship.rollVel] = stepSecondOrderSpring(ship.roll, ship.rollVel, targetRoll, springOmega * 0.86, 0.66, dt);

  return out;
}

/**
 * Simulates realistic AAA nautical buoyancy & weight-scaled crest hopping!
 * Light hulls ride nimbly and hop cleanly across steep swells; heavy warships plow solidly through waves
 * with natural heave (no high-impact tsunami super-launches!).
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

    // Splashdown back into the next ocean wave (with failsafe so a ship can NEVER get stuck airborne!)
    const hitWater = ship.y <= waterlineY && (ship.vy <= 0.85 || ship.airTime > 0.25);
    if (hitWater || ship.airTime > 2.8) {
      const impactSpeed = Math.abs(ship.vy - rampVelY);
      const fallHeight = Math.max(0, ship.peakAirClearance);
      const hadRealAir = ship.airTime > 0.14;
      ship.airborne = false;
      ship.airTime = 0;
      ship.peakAirClearance = 0;
      ship.jumpCooldown = 0.44;
      // Preserve landing stats for CollisionSystem's aerial crush check on this tick!
      ship.lastFallHeight = hadRealAir ? fallHeight : 0;
      ship.lastFallSpeed = hadRealAir ? impactSpeed : 0;
      // AAA spring waterline plunge & buoyant rebound on splashdown!
      ship.y = waterlineY - Math.min(1.15, 0.1 + fallHeight * 0.07 + impactSpeed * 0.03);
      ship.vy = -Math.min(4.8, impactSpeed * 0.22);
      ship.heaveDipVel -= Math.min(4.2, 0.9 + fallHeight * 0.45);
      ship.pitchVel += Math.min(2.4, 0.4 + impactSpeed * 0.12);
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

  // Weight-scaled normal open-sea crest hop (light skiffs hop playfully; heavy warships plow stably through swells!)
  const massNorm = clamp(Math.pow(Math.max(3, ship.stats.mass) / 12.0, 0.52), 0.55, 2.5);
  const vyThreshold = 1.15 + Math.max(0, massNorm - 1.0) * 0.48;
  const normalCrestLaunch =
    ship.jumpCooldown <= 0 &&
    wave.shelter > 0.35 &&
    speed > 4.2 &&
    wave.height > 0.24 &&
    ship.vy > vyThreshold &&
    ship.vy > rampVelY + 0.52;

  if (normalCrestLaunch) {
    const agility = clamp(1.24 / Math.pow(massNorm * Math.pow(sizeRatio, 0.3), 0.55), 0.42, 1.3);
    const launchVy = clamp(
      (ship.vy * 1.12 + (2.8 + speedNorm * 4.1) * Math.max(0.45, wave.shelter)) * agility,
      4.2,
      10.4
    );

    ship.airborne = true;
    ship.airTime = 0;
    ship.peakAirClearance = Math.max(0, ship.y - waterlineY);
    ship.jumpId++;
    ship.vy = launchVy;
    ship.y = Math.max(ship.y, waterlineY + 0.1);

    // Smooth forward crest carry proportional to vessel weight & agility
    if (!ship.isRemoteControlled) {
      const fx = Math.sin(ship.yaw);
      const fz = Math.cos(ship.yaw);
      const hopBoost = (1.6 + speedNorm * 1.3) * agility * Math.max(0.45, wave.shelter);
      ship.vx += fx * hopBoost;
      ship.vz += fz * hopBoost;
    }
  }

  return null;
}
