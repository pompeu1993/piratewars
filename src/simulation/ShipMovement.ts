import { WORLD_CONFIG } from '../config/worldConfig';
import { sampleWave } from '../world/OceanWaveField';
import { DUTCHMAN_CONFIG, GHOST_MIST_CONFIG, type ShipEntity } from './ShipEntity';

export interface MovementEvents {
  dutchmanSubmerged?: boolean;
  dutchmanEmerged?: boolean;
}

const TWO_PI = Math.PI * 2;
function normalizeAngle(a: number): number {
  if (!Number.isFinite(a)) return 0;
  return ((((a + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
}

export function updateShipMovement(ship: ShipEntity, dt: number, time: number): MovementEvents {
  const out: MovementEvents = {};

  // Visual timers decay even while sinking
  ship.hitFlash = Math.max(0, ship.hitFlash - dt * 4.5);
  ship.growthBounce = Math.max(0, ship.growthBounce - dt * 3.2);
  ship.recoilOffset = Math.max(0, ship.recoilOffset - dt * 4.0);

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
    // Slow dramatic burning & sinking animation (~5.8 seconds total!)
    ship.sinkProgress = Math.min(1, ship.sinkProgress + dt * 0.17);
    ship.vx *= Math.exp(-dt * 1.8);
    ship.vz *= Math.exp(-dt * 1.8);
    ship.x += ship.vx * dt;
    ship.z += ship.vz * dt;
    const wave = sampleWave(ship.x, ship.z, time);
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

  // Remote-controlled ships (other human captains & non-host bots) get XZ/yaw from the 60Hz Hermite interpolator;
  // here we compute realistic ocean wave buoyancy, turning bank, and Flying Dutchman vertical curve!
  if (ship.isRemoteControlled) {
    const wave = sampleWave(ship.x, ship.z, time);
    const hullDraft = ship.stats.modelType === 'Rowboat' ? 0.22 * ship.renderedScale : 0.42 * ship.renderedScale;
    const nfx = Math.sin(ship.yaw);
    const nfz = Math.cos(ship.yaw);
    const nrx = Math.cos(ship.yaw);
    const nrz = -Math.sin(ship.yaw);

    if (ship.dutchmanPhase !== 'none') {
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
    ship.y = wave.height - hullDraft;
    const speedNorm = Math.min(1, Math.hypot(ship.vx, ship.vz) / Math.max(1, ship.stats.maxSpeed));
    const waveFwdSlope = wave.slopeX * nfx + wave.slopeZ * nfz;
    const waveSideSlope = wave.slopeX * nrx + wave.slopeZ * nrz;
    const turnBank = -ship.angularVel * 0.095 * (0.4 + 0.6 * speedNorm);
    const targetPitch = -Math.atan(waveFwdSlope) * 0.65;
    const targetRoll = Math.atan(waveSideSlope) * 0.65 + turnBank;
    ship.pitch += (targetPitch - ship.pitch) * (1 - Math.exp(-dt * 7));
    ship.roll += (targetRoll - ship.roll) * (1 - Math.exp(-dt * 7));
    return out;
  }

  // Flying Dutchman 4-phase sequence (immune throughout):
  // 1. charging (1.0s): ship stops & bubbles rise
  // 2. submerging (0.6s): ship dives completely beneath the sea
  // 3. dashing (0.72s): high-speed underwater dash in chosen direction
  // 4. emerging (0.68s): explosive breach upward out of the water + AoE impact
  if (ship.dutchmanPhase !== 'none') {
    ship.dutchmanPhaseTimer += dt;
    const wave = sampleWave(ship.x, ship.z, time);
    const hullDraft = ship.stats.modelType === 'Rowboat' ? 0.22 * ship.renderedScale : 0.42 * ship.renderedScale;
    const maxSubmergeDepth =
      (ship.stats.modelType === 'Rowboat' ? 5.8 : 11.2) * ship.renderedScale;

    if (ship.dutchmanPhase === 'charging') {
      // Ship comes to a crisp halt for 1 second while turning toward dash direction and bubbling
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
      // Subtle ominous tremble as water boils underneath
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
      const eased = t * t; // Accelerating plunge below surface
      ship.dutchmanDepth = 0.35 + eased * maxSubmergeDepth;
      ship.y = wave.height - hullDraft - ship.dutchmanDepth;
      ship.pitch = 0.08 + eased * 0.48; // Nose pitches down into the abyss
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
      // Carry dramatic forward momentum out of the breach, slowing smoothly to cruising speed
      ship.vx *= Math.exp(-dt * 3.8);
      ship.vz *= Math.exp(-dt * 3.8);
      ship.x += ship.vx * dt;
      ship.z += ship.vz * dt;

      // Overshoot slightly above waterline on breach peak (t ~ 0.45), then splash back onto waves!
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
      // Dramatic bow-up breach pitch settling back down onto the waves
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

  // Steering: nimble even at low speed so aiming feels responsive, crisper underway
  const speedNorm = Math.min(1, Math.abs(fwdSpeed) / Math.max(1, ship.stats.maxSpeed));
  const steerAuthority = 0.65 + 0.35 * speedNorm;
  const reverseFlip = fwdSpeed < -1.2 ? -1 : 1;
  const targetAngVel = ship.inputSteer * ship.stats.turnSpeed * steerAuthority * reverseFlip;
  ship.angularVel += (targetAngVel - ship.angularVel) * (1 - Math.exp(-dt * 8.0));
  ship.yaw += ship.angularVel * dt;

  // Recompute basis after yaw update
  const nfx = Math.sin(ship.yaw);
  const nfz = Math.cos(ship.yaw);
  const nrx = Math.cos(ship.yaw);
  const nrz = -Math.sin(ship.yaw);

  // Forward / reverse propulsion: larger ships accelerate slowly and carry heavier water momentum
  const sizeRatio = Math.max(1, ship.stats.effectiveLength / 3.7);
  if (ship.inputThrottle > 0.01) {
    fwdSpeed += ship.inputThrottle * ship.stats.acceleration * dt;
  } else if (ship.inputThrottle < -0.01) {
    fwdSpeed += ship.inputThrottle * ship.stats.acceleration * 0.72 * dt;
  }

  // Water drag decreases slightly for larger hulls so once they build speed they glide with heavy weight
  const forwardDrag = Math.max(0.38, 1.18 / Math.pow(sizeRatio, 0.42));
  fwdSpeed *= Math.exp(-dt * forwardDrag);
  latSpeed *= Math.exp(-dt * 4.5);

  // Clamp top speeds (Phantom Mist gives an ethereal speed boost)
  const effectiveMaxSpeed = ship.isGhostMistActive
    ? ship.stats.maxSpeed * GHOST_MIST_CONFIG.speedMultiplier
    : ship.stats.maxSpeed;
  if (fwdSpeed > effectiveMaxSpeed) {
    fwdSpeed += (effectiveMaxSpeed - fwdSpeed) * (1 - Math.exp(-dt * 6));
  } else if (fwdSpeed < -ship.stats.reverseSpeed) {
    fwdSpeed += (-ship.stats.reverseSpeed - fwdSpeed) * (1 - Math.exp(-dt * 6));
  }

  ship.vx = nfx * fwdSpeed + nrx * latSpeed;
  ship.vz = nfz * fwdSpeed + nrz * latSpeed;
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
      ship.x = (ship.x * invD) * arenaHard;
      ship.z = (ship.z * invD) * arenaHard;
    }
  }

  // Analytic wave buoyancy + turning bank angle
  const wave = sampleWave(ship.x, ship.z, time);
  const hullDraft = ship.stats.modelType === 'Rowboat' ? 0.22 * ship.renderedScale : 0.42 * ship.renderedScale;
  ship.y = wave.height - hullDraft;

  const waveFwdSlope = wave.slopeX * nfx + wave.slopeZ * nfz;
  const waveSideSlope = wave.slopeX * nrx + wave.slopeZ * nrz;
  const accelPitch = -ship.inputThrottle * 0.055;
  const turnBank = -ship.angularVel * 0.095 * (0.4 + 0.6 * speedNorm);

  const targetPitch = -Math.atan(waveFwdSlope) * 0.65 + accelPitch;
  const targetRoll = Math.atan(waveSideSlope) * 0.65 + turnBank;
  ship.pitch += (targetPitch - ship.pitch) * (1 - Math.exp(-dt * 7));
  ship.roll += (targetRoll - ship.roll) * (1 - Math.exp(-dt * 7));

  return out;
}
