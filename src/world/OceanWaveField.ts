// Physically-dispersed 6-component AGGRESSIVE Gerstner (trochoidal) ocean wave field
// inspired by Dead in the Water (PS1): towering open-ocean swells that physically shove & launch boats,
// while calming smoothly into serene sheltered water around islands and reefs â€” PLUS dynamic radial
// shockwave swells triggered by ship explosions, mortars, bomb barrels, Greek fire, and Dutchman breaches!
// Synchronized 100% between CPU ship buoyancy/physics and GPU vertex shader.

import type { IslandCollider } from './ChunkGenerator';

export const OCEAN_WAVE_CYCLE_SEC = 600;
const BASE_OMEGA = (Math.PI * 2) / OCEAN_WAVE_CYCLE_SEC;

/** Distance (m) from any island shore over which ocean swells ramp from calm cove (18%) to full open sea (100%) */
export const ISLAND_SHELTER_DIST = 34.0;
export const ISLAND_MIN_WAVE_SCALE = 0.18;

export const MAX_OCEAN_SHOCKWAVES = 40;

export interface OceanShockwave {
  x: number;
  z: number;
  age: number;
  duration: number;
  speed: number;
  amplitude: number;
  k: number; // Radial wavenumber (2*PI / ringWavelength)
  ringSigma: number; // Spatial envelope width around expanding wavefront
  maxRadius: number;
}

const activeShockwaves: OceanShockwave[] = [];
let flatOceanMode = false;

/** Enables completely flat, wave-free sheltered harbor water (used inside the 3D Shipyard!) */
export function setFlatOceanMode(flat: boolean): void {
  flatOceanMode = flat;
  if (flat) {
    activeShockwaves.length = 0;
  }
}

export function isFlatOceanMode(): boolean {
  return flatOceanMode;
}

/**
 * Spawns an UNBOUNDED physical + visual extravagant ocean shockwave ring from an explosion, skill, or cannon impact!
 * Every impact ALWAYS creates a brand-new independent wave that superimposes (sums) on top of existing ones â€”
 * existing waves are never merged, moved, or restarted, so their animation never resets.
 */
export function triggerOceanShockwave(opts: {
  x: number;
  z: number;
  amplitude: number;
  speed?: number;
  wavelength?: number;
  maxRadius?: number;
  duration?: number;
}): void {
  const amplitude = Number.isFinite(opts.amplitude) ? Math.max(0.15, opts.amplitude) : 0.8;
  // Scale wavelength naturally with amplitude so extravagant 8m-30m+ waves look like majestic ocean walls (never jagged spikes)
  const rawWavelength = opts.wavelength ?? 15;
  const wavelength = Math.max(rawWavelength, amplitude * 3.8 + 5.2);
  const speed = opts.speed ?? (24 + amplitude * 2.2);
  const maxRadius = Math.max(opts.maxRadius ?? 85, wavelength * 3.4);
  const duration = opts.duration ?? Math.max(2.1, maxRadius / Math.max(10, speed) + 0.65);

  const entry: OceanShockwave = {
    x: opts.x,
    z: opts.z,
    age: 0,
    duration,
    speed,
    amplitude,
    k: (Math.PI * 2) / wavelength,
    ringSigma: wavelength * 0.94,
    maxRadius,
  };

  if (activeShockwaves.length >= MAX_OCEAN_SHOCKWAVES) {
    // Pool full: retire only the wave with the least REMAINING energy (one that is already almost gone)
    let replaceIdx = 0;
    let lowestEnergy = Infinity;
    for (let i = 0; i < activeShockwaves.length; i++) {
      const s = activeShockwaves[i];
      const fade = 1 - s.age / s.duration;
      const energy = s.amplitude * fade * fade;
      if (energy < lowestEnergy) {
        lowestEnergy = energy;
        replaceIdx = i;
      }
    }
    if (amplitude < lowestEnergy) return;
    // Swap-remove the faded wave and append the new one (other waves keep their exact age & position)
    activeShockwaves[replaceIdx] = activeShockwaves[activeShockwaves.length - 1];
    activeShockwaves[activeShockwaves.length - 1] = entry;
  } else {
    activeShockwaves.push(entry);
  }
}

/**
 * Generates an UNBOUNDED extravagant ocean wave scaled by cannonball size (radius), shot level, and bullet damage!
 * No artificial upper limit: higher-level giant cannonballs unleash colossal roaring waves across the sea.
 */
export function triggerCannonImpactWave(
  x: number,
  z: number,
  projectileRadius: number,
  level: number,
  damage = 0,
  isHullHit = false
): void {
  const safeRadius = Number.isFinite(projectileRadius) ? Math.max(0.2, projectileRadius) : 0.25;
  const safeLevel = Number.isFinite(level) ? Math.max(1, level) : 1;
  const safeDamage = Number.isFinite(damage) ? Math.max(0, damage) : 0;

  // Uncapped bullet power combining caliber, level, and raw damage
  const sizePower = Math.max(0.15, (safeRadius - 0.16) / 0.52);
  const levelPower = Math.max(0, safeLevel - 1) * 0.2;
  const damagePower = safeDamage / 90;
  const totalPower = 0.25 + sizePower * 0.62 + levelPower + damagePower * 0.48;

  const hullScale = isHullHit ? 0.72 : 1.0;
  const amplitude = (0.38 + totalPower * 1.18) * hullScale;
  const wavelength = (7.2 + totalPower * 3.4) * (isHullHit ? 0.92 : 1.0);
  const speed = 18.5 + totalPower * 4.4;
  const maxRadius = (24 + totalPower * 21) * (isHullHit ? 0.8 : 1.0);

  triggerOceanShockwave({
    x,
    z,
    amplitude,
    speed,
    wavelength,
    maxRadius,
  });
}

/**
 * Generates an UNBOUNDED extravagant skill or ship-explosion ocean tsunami scaled by caster level, ship scale, and damage!
 */
export function triggerSkillWave(opts: {
  x: number;
  z: number;
  baseAmplitude: number;
  level?: number;
  scale?: number;
  damage?: number;
  speedBase?: number;
  wavelengthBase?: number;
  maxRadiusBase?: number;
}): void {
  const lvl = Math.max(1, opts.level ?? 1);
  const scl = Math.max(0.8, opts.scale ?? 1);
  const dmg = Math.max(0, opts.damage ?? 0);

  // Uncapped power multiplier so giant high-level ships trigger truly extravagant waves!
  const powerMult = 1 + (lvl - 1) * 0.19 + Math.max(0, scl - 1) * 0.48 + dmg / 260;
  const amplitude = opts.baseAmplitude * powerMult;
  const wavelength = (opts.wavelengthBase ?? 14) + (powerMult - 1) * 6.8;
  const speed = (opts.speedBase ?? 26) + (powerMult - 1) * 5.2;
  const maxRadius = (opts.maxRadiusBase ?? 76) + (powerMult - 1) * 34;

  triggerOceanShockwave({
    x: opts.x,
    z: opts.z,
    amplitude,
    speed,
    wavelength,
    maxRadius,
  });
}

/**
 * Generates an UNBOUNDED water-impact wave when a ship plunges back into the ocean from height!
 * Scales directly with fallHeight (meters plunged), downward impactSpeed, and ship mass/level.
 */
export function triggerLandingWave(opts: {
  x: number;
  z: number;
  fallHeight: number;
  impactSpeed: number;
  shipMass?: number;
  shipLevel?: number;
  crushBoost?: number;
}): void {
  const fh = Math.max(0.2, opts.fallHeight);
  const spd = Math.max(1.5, opts.impactSpeed);
  const massFactor = Math.pow(Math.max(0.7, opts.shipMass ?? 1), 0.32);
  const lvlFactor = 1 + Math.max(0, (opts.shipLevel ?? 1) - 1) * 0.08;
  const boost = opts.crushBoost ?? 1.0;

  // Higher fall height + heavier ship -> dramatically larger slamming splash tsunami!
  const dropEnergy = (0.35 + fh * 0.44 + spd * 0.075) * massFactor * lvlFactor * boost;
  const amplitude = 0.34 + dropEnergy * 0.84;
  const wavelength = Math.max(amplitude * 3.8 + 5.5, 7.8 + dropEnergy * 2.6);
  const speed = 18.5 + dropEnergy * 3.2;
  const maxRadius = 26 + dropEnergy * 18;

  triggerOceanShockwave({
    x: opts.x,
    z: opts.z,
    amplitude,
    speed,
    wavelength,
    maxRadius,
  });
}

/** Advances and prunes active explosion/skill shockwaves (call once per fixed simulation tick) */
export function updateOceanShockwaves(dt: number): void {
  for (let i = activeShockwaves.length - 1; i >= 0; i--) {
    const s = activeShockwaves[i];
    s.age += dt;
    if (s.age >= s.duration) {
      activeShockwaves.splice(i, 1);
    }
  }
}

export function clearOceanShockwaves(): void {
  activeShockwaves.length = 0;
}

export function getActiveOceanShockwaves(): readonly OceanShockwave[] {
  return activeShockwaves;
}

// ---------------------------------------------------------------------------------------------
// Realistic persistent Kelvin wake trail.
// Moving hulls continuously drop "wake stamps" into the WATER (world space, not glued to the ship).
// Each stamp's two crests spread sideways at tan(19.47 deg) x ship speed, so the trail forms the true
// Kelvin V that bends with the ship's real path when turning, widens, foams and slowly dissipates.
// Airborne / submerged / ghost ships emit NOTHING -> the trail has a real gap while jumping.
// Evaluated identically on CPU (ship physics: boats rock & jump over wakes) and GPU (OceanRenderer).
// ---------------------------------------------------------------------------------------------

export const MAX_WAKE_STAMPS = 192;
export const WAKE_CREST_K = 2.3;
export const WAKE_ECHELON_K = 0.72;
export const WAKE_TROUGH = 0.38;
const KELVIN_TAN = 0.354; // tan(19.47 deg) - Kelvin wake half-angle

export interface WakeStamp {
  ownerId: number;
  x: number;
  z: number;
  yaw: number;
  sinY: number;
  cosY: number;
  age: number;
  life: number;
  r0: number;
  spreadSpeed: number;
  amp0: number;
  sigma0: number;
  armW0: number;
  foam0: number;
  // Live derived state, refreshed every tick and shared 1:1 by CPU physics & GPU shader
  spread: number;
  amp: number;
  sigma: number;
  armW: number;
  foam: number;
  /** Scratch score used by the renderer to pick the most visible stamps (zero allocations) */
  score: number;
}

export interface WakeEmitterShip {
  id: number;
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  alive: boolean;
  airborne: boolean;
  readonly isUnderwater: boolean;
  readonly isGhostMistActive: boolean;
  stats: { level: number; mass: number; effectiveLength: number; hullRadius: number };
}

const activeWakes: WakeStamp[] = [];
const wakeEmitters = new Map<number, { x: number; z: number; seen: number }>();
let wakeFrame = 0;

function refreshWakeStamp(w: WakeStamp): void {
  const lifeFrac = w.age / w.life;
  const fadeOut = 1 - smoothstep(0.6, 1.0, lifeFrac);
  const fadeIn = Math.min(1, 0.35 + w.age * 6);
  w.spread = w.r0 + w.spreadSpeed * w.age;
  // Energy spreads over a longer crest as the V widens -> amplitude ~ 1/sqrt(distance)
  const spreadLoss = 1 / Math.sqrt(1 + (w.spread - w.r0) * 0.2);
  w.amp = w.amp0 * Math.exp(-w.age * 0.42) * spreadLoss * fadeOut * fadeIn;
  w.sigma = w.sigma0 + w.age * 0.32;
  w.armW = w.armW0 + w.age * 0.38;
  w.foam = w.foam0 * Math.exp(-w.age * 0.62) * fadeOut;
}

function emitWakeStamp(ship: WakeEmitterShip, bowX: number, bowZ: number, fwdSpeed: number, spacing: number): void {
  // Waves created by a moving ship obey its real displacement WEIGHT (mass)!
  // Light corsair sloops skim cleanly; heavy ironclad galleons carve towering wakes!
  const mass = Math.max(2, ship.stats.mass || 10);
  const weightNorm = Math.pow(mass / 12.0, 0.72); // ~0.45 for light 4t boat -> 1.0 for 12t -> 2.8+ for 50t+ dreadnought
  const hullR = ship.stats.hullRadius;
  const speedF = Math.min(1.9, fwdSpeed / 13);
  const w: WakeStamp = {
    ownerId: ship.id,
    x: bowX,
    z: bowZ,
    yaw: ship.yaw,
    sinY: Math.sin(ship.yaw),
    cosY: Math.cos(ship.yaw),
    age: 0,
    life: 3.4 + Math.min(6.5, weightNorm * 2.2) + hullR * 0.1,
    r0: hullR * 0.55,
    spreadSpeed: fwdSpeed * KELVIN_TAN,
    // Directly proportional to hull displacement weight!
    amp0: (0.14 + weightNorm * 0.34 + hullR * 0.04) * speedF * 0.82,
    sigma0: spacing * (0.75 + Math.min(0.45, weightNorm * 0.12)),
    armW0: 0.75 + hullR * 0.25 + Math.min(3.2, weightNorm * 0.72),
    foam0: Math.min(1.4, 0.32 + speedF * 0.32 + weightNorm * 0.28),
    spread: 0,
    amp: 0,
    sigma: 0,
    armW: 0,
    foam: 0,
    score: 0,
  };
  refreshWakeStamp(w);

  if (activeWakes.length >= MAX_WAKE_STAMPS) {
    // Retire the stamp closest to fading out
    let idx = 0;
    let oldest = -1;
    for (let i = 0; i < activeWakes.length; i++) {
      const f = activeWakes[i].age / activeWakes[i].life;
      if (f > oldest) {
        oldest = f;
        idx = i;
      }
    }
    activeWakes[idx] = w;
  } else {
    activeWakes.push(w);
  }
}

/** Ages the wake trail and drops new stamps behind every moving ship that is touching the water. */
export function updateWakeTrails(dt: number, ships: readonly WakeEmitterShip[]): void {
  for (let i = activeWakes.length - 1; i >= 0; i--) {
    const w = activeWakes[i];
    w.age += dt;
    if (w.age >= w.life) {
      activeWakes[i] = activeWakes[activeWakes.length - 1];
      activeWakes.pop();
      continue;
    }
    refreshWakeStamp(w);
  }

  wakeFrame++;
  for (let i = 0; i < ships.length; i++) {
    const s = ships[i];
    if (!s.alive || s.airborne || s.isUnderwater || s.isGhostMistActive) {
      // No hull in the water -> no wake (a real gap appears in the trail while flying over waves)
      wakeEmitters.delete(s.id);
      continue;
    }
    const fx = Math.sin(s.yaw);
    const fz = Math.cos(s.yaw);
    const bowX = s.x + fx * s.stats.effectiveLength * 0.4;
    const bowZ = s.z + fz * s.stats.effectiveLength * 0.4;

    const em = wakeEmitters.get(s.id);
    if (!em) {
      wakeEmitters.set(s.id, { x: bowX, z: bowZ, seen: wakeFrame });
      continue;
    }
    em.seen = wakeFrame;

    const fwdSpeed = s.vx * fx + s.vz * fz;
    const moved = Math.hypot(bowX - em.x, bowZ - em.z);
    if (fwdSpeed < 2.0 || moved > 45) {
      em.x = bowX;
      em.z = bowZ;
      continue;
    }
    const spacing =
      Math.max(1.6, Math.min(6.5, fwdSpeed * 0.2)) * (1 + Math.min(0.5, s.stats.hullRadius * 0.04));
    if (moved < spacing) continue;
    em.x = bowX;
    em.z = bowZ;
    emitWakeStamp(s, bowX, bowZ, fwdSpeed, spacing);
  }

  if (wakeFrame % 180 === 0) {
    for (const [id, em] of wakeEmitters) {
      if (wakeFrame - em.seen > 180) wakeEmitters.delete(id);
    }
  }
}

export function clearWakeTrails(): void {
  activeWakes.length = 0;
  wakeEmitters.clear();
}

export function getActiveWakeStamps(): readonly WakeStamp[] {
  return activeWakes;
}

const wakeSampleOut = { height: 0, slopeX: 0, slopeZ: 0, velY: 0 };

/**
 * Physical wake trail contribution at (x, z) from every OTHER ship's wake (matches OceanRenderer 1:1).
 * Returned object is reused - read it immediately.
 */
export function sampleWakeTrail(
  x: number,
  z: number,
  selfShipId: number
): { height: number; slopeX: number; slopeZ: number; velY: number } {
  let h = 0;
  let sx = 0;
  let sz = 0;
  let vy = 0;
  for (let i = 0; i < activeWakes.length; i++) {
    const w = activeWakes[i];
    if (w.ownerId === selfShipId || w.amp < 0.004) continue;
    const relX = x - w.x;
    const relZ = z - w.z;
    const reach = w.spread + w.armW * 2.6 + w.sigma * 2.4;
    if (relX * relX + relZ * relZ > reach * reach) continue;

    const along = relX * w.sinY + relZ * w.cosY;
    const aN = along / w.sigma;
    if (Math.abs(aN) > 2.6) continue;
    const rX = w.cosY;
    const rZ = -w.sinY;
    const acrossS = relX * rX + relZ * rZ;
    const across = Math.abs(acrossS);
    const sg = acrossS >= 0 ? 1 : -1;
    const alongEnv = Math.exp(-aN * aN);

    let dAcross = 0;
    const nA = (across - w.spread) / w.armW;
    if (Math.abs(nA) < 2.6) {
      const armEnv = Math.exp(-nA * nA);
      const phase = nA * WAKE_CREST_K + aN * WAKE_ECHELON_K;
      const cr = Math.cos(phase);
      const base = w.amp * alongEnv * armEnv;
      h += base * cr;
      const dA = (base * (-WAKE_CREST_K * Math.sin(phase) - 2 * nA * cr)) / w.armW;
      dAcross += dA;
      // Crests travel outward at spreadSpeed -> real vertical surface velocity (boats can hop wakes!)
      vy += -dA * w.spreadSpeed;
    }

    // Shallow displaced-water trough + gentle transverse wake ripples along the centerline behind the hull
    const cW = w.spread * 0.55 + 0.55;
    const cN = across / cW;
    if (cN < 2.6) {
      const cEnv = Math.exp(-cN * cN) * alongEnv;
      const transRip = 0.22 * Math.cos(aN * 2.1);
      h += w.amp * (-WAKE_TROUGH + transRip) * cEnv;
      dAcross += (w.amp * (WAKE_TROUGH - transRip) * cEnv * (2 * cN)) / cW;
    }

    sx += dAcross * rX * sg;
    sz += dAcross * rZ * sg;
  }
  wakeSampleOut.height = h;
  wakeSampleOut.slopeX = sx;
  wakeSampleOut.slopeZ = sz;
  wakeSampleOut.velY = vy;
  return wakeSampleOut;
}

export interface WaveSample {
  height: number;
  slopeX: number;
  slopeZ: number;
  /** Vertical rise/fall velocity of the ocean surface (dH/dt in m/s) â€” drives realistic jet-ski wave launches! */
  velY: number;
  /** 0.18 right next to an island beach -> 1.0 in wild open ocean */
  shelter: number;
}

export interface GerstnerWaveSpec {
  dx: number;
  dz: number;
  k: number; // Spatial wavenumber (2*PI / wavelength)
  amp: number; // Vertical amplitude (m)
  horiz: number; // Horizontal orbital displacement radius (m)
  steepness: number; // Dimensionless steepness s = k * horiz
  speed: number; // Angular speed (rad/s), obeys deep-water dispersion omega ~ sqrt(g * k)
  farFade: boolean; // Attenuate short chop far from camera to prevent horizon aliasing
}

function makeWave(
  dirX: number,
  dirZ: number,
  wavelength: number,
  amp: number,
  horiz: number,
  harmonicCount: number,
  farFade = false
): GerstnerWaveSpec {
  const len = Math.hypot(dirX, dirZ) || 1;
  const dx = dirX / len;
  const dz = dirZ / len;
  const k = (Math.PI * 2) / wavelength;
  return {
    dx,
    dz,
    k,
    amp,
    horiz,
    steepness: k * horiz,
    speed: harmonicCount * BASE_OMEGA,
    farFade,
  };
}

// 6 aggressive physically-dispersed directional ocean bands tuned for continuous wave-to-wave boat jumping in open sea:
export const GERSTNER_WAVES: readonly GerstnerWaveSpec[] = [
  // 0. Primary monster trade-wind swell (76m wavelength, phase speed ~15.4 m/s)
  makeWave(0.857, 0.515, 76, 0.98, 1.92, 122, false),
  // 1. Secondary cross-swell (50m wavelength, phase speed ~12.4 m/s -> steep jumping crests!)
  makeWave(-0.424, 0.906, 50, 0.68, 1.34, 149, false),
  // 2. Deep ocean groundswell (122m wavelength, phase speed ~19.5 m/s -> rolling sea valleys)
  makeWave(-0.883, -0.469, 122, 0.56, 1.05, 96, false),
  // 3. Aggressive ramp wave A (30m wavelength, phase speed ~9.6 m/s -> crisp rhythmic jump ramps!)
  makeWave(0.638, -0.770, 30, 0.44, 0.80, 190, false),
  // 4. Aggressive wind chop B (19m wavelength, phase speed ~7.8 m/s, fades smoothly near horizon)
  makeWave(0.951, -0.309, 19, 0.23, 0.40, 239, true),
  // 5. Crisp surface bite (13m wavelength, phase speed ~6.4 m/s, fades smoothly near horizon)
  makeWave(-0.259, -0.966, 13, 0.12, 0.20, 294, true),
];

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Computes exact island wave-sheltering multiplier at world (x, z), matching the GPU OceanRenderer shader 1:1.
 * Returns 0.18 right against beaches/rocks (calm sheltered cove) -> 1.0 beyond 34m in open ocean!
 */
export function computeIslandWaveShelter(
  x: number,
  z: number,
  colliders?: readonly IslandCollider[]
): number {
  if (!colliders || colliders.length === 0) return 1.0;
  let minShore = 120;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const d = Math.hypot(x - c.x, z - c.z) - c.radius;
    if (d < minShore) minShore = d;
  }
  const t = smoothstep(0.0, ISLAND_SHELTER_DIST, minShore);
  return ISLAND_MIN_WAVE_SCALE + (1.0 - ISLAND_MIN_WAVE_SCALE) * t;
}

/** Wraps any simulation or UTC time safely into [0, 600) */
export function wrapOceanTime(time: number): number {
  const m = time % OCEAN_WAVE_CYCLE_SEC;
  return m < 0 ? m + OCEAN_WAVE_CYCLE_SEC : m;
}

/** Evaluates dynamic explosion/skill radial shockwaves at world (x, z) matching OceanRenderer vertex shader 1:1 */
function evalShockwavesHeightOnly(x: number, z: number): number {
  if (activeShockwaves.length === 0) return 0;
  let h = 0;
  for (let i = 0; i < activeShockwaves.length; i++) {
    const sw = activeShockwaves[i];
    const dx = x - sw.x;
    const dz = z - sw.z;
    const dist = Math.hypot(dx, dz);
    if (dist > sw.maxRadius) continue;

    const front = sw.age * sw.speed;
    const delta = dist - front;
    const normDelta = delta / sw.ringSigma;
    if (Math.abs(normDelta) > 2.6) continue;

    const ringEnv = Math.exp(-normDelta * normDelta);
    const timeFade = Math.max(0, 1 - sw.age / sw.duration);
    const radialFade = Math.max(0, 1 - dist / sw.maxRadius);
    const env = ringEnv * timeFade * timeFade * radialFade;
    h += Math.cos(delta * sw.k) * sw.amplitude * env;
  }
  return h;
}

/**
 * Evaluates exact Gerstner wave height + dynamic explosion/skill shockwaves at world position (x, z).
 */
export function getWaveHeight(
  x: number,
  z: number,
  time: number,
  colliders?: readonly IslandCollider[]
): number {
  if (flatOceanMode) return 0;
  const t = wrapOceanTime(time);
  const shelter = computeIslandWaveShelter(x, z, colliders);

  let x0 = x;
  let z0 = z;
  for (let i = 0; i < 4; i++) {
    const w = GERSTNER_WAVES[i];
    const theta = (x * w.dx + z * w.dz) * w.k - t * w.speed;
    const s = Math.sin(theta) * w.horiz * shelter;
    x0 += s * w.dx;
    z0 += s * w.dz;
  }

  let h = 0;
  for (let i = 0; i < GERSTNER_WAVES.length; i++) {
    const w = GERSTNER_WAVES[i];
    const theta = (x0 * w.dx + z0 * w.dz) * w.k - t * w.speed;
    h += Math.cos(theta) * w.amp * shelter;
  }

  return h + evalShockwavesHeightOnly(x, z);
}

/**
 * Evaluates sheltered Gerstner swells + active explosion/skill shockwaves:
 * returns elevation, exact analytical slopes (dY/dx, dY/dz), and vertical surface velocity (dY/dt).
 */
export function sampleWave(
  x: number,
  z: number,
  time: number,
  colliders?: readonly IslandCollider[]
): WaveSample {
  if (flatOceanMode) {
    return { height: 0, slopeX: 0, slopeZ: 0, velY: 0, shelter: 0 };
  }
  const t = wrapOceanTime(time);
  const shelter = computeIslandWaveShelter(x, z, colliders);

  let x0 = x;
  let z0 = z;
  for (let i = 0; i < 4; i++) {
    const w = GERSTNER_WAVES[i];
    const theta = (x * w.dx + z * w.dz) * w.k - t * w.speed;
    const s = Math.sin(theta) * w.horiz * shelter;
    x0 += s * w.dx;
    z0 += s * w.dz;
  }

  let h = 0;
  let velY = 0;
  let tx = 1;
  let ty = 0;
  let tz = 0;
  let bx = 0;
  let by = 0;
  let bz = 1;

  for (let i = 0; i < GERSTNER_WAVES.length; i++) {
    const w = GERSTNER_WAVES[i];
    const theta = (x0 * w.dx + z0 * w.dz) * w.k - t * w.speed;
    const c = Math.cos(theta);
    const s = Math.sin(theta);

    const amp = w.amp * shelter;
    h += c * amp;
    velY += amp * w.speed * s;

    const slopeWeight = (i === 5 ? 0.55 : 1.0) * shelter;
    const sc = w.steepness * c * slopeWeight;
    const ka = w.k * w.amp * s * slopeWeight;

    tx -= w.dx * w.dx * sc;
    ty -= w.dx * ka;
    tz -= w.dx * w.dz * sc;

    bx -= w.dx * w.dz * sc;
    by -= w.dz * ka;
    bz -= w.dz * w.dz * sc;
  }

  const nx = by * tz - bz * ty;
  const ny = bz * tx - bx * tz;
  const nz = bx * ty - by * tx;
  const invNy = ny > 0.001 ? 1 / ny : 1;

  let slopeX = -nx * invNy;
  let slopeZ = -nz * invNy;

  // Add physical aggressive radial shockwaves from nearby explosions & skills!
  for (let i = 0; i < activeShockwaves.length; i++) {
    const sw = activeShockwaves[i];
    const dx = x - sw.x;
    const dz = z - sw.z;
    const dist = Math.hypot(dx, dz);
    if (dist > sw.maxRadius) continue;

    const front = sw.age * sw.speed;
    const delta = dist - front;
    const normDelta = delta / sw.ringSigma;
    if (Math.abs(normDelta) > 2.6) continue;

    const ringEnv = Math.exp(-normDelta * normDelta);
    const timeFade = Math.max(0, 1 - sw.age / sw.duration);
    const radialFade = Math.max(0, 1 - dist / sw.maxRadius);
    const env = ringEnv * timeFade * timeFade * radialFade;

    const phase = delta * sw.k;
    const cosP = Math.cos(phase);
    const sinP = Math.sin(phase);
    const ampEnv = sw.amplitude * env;

    h += cosP * ampEnv;

    // Exact radial derivative dh/dr -> physically pushes & tilts boats outward from blast!
    const dHdR =
      ampEnv * (-sw.k * sinP - (2 * normDelta / sw.ringSigma) * cosP);
    if (dist > 0.25) {
      const invD = 1 / dist;
      slopeX += dHdR * (dx * invD);
      slopeZ += dHdR * (dz * invD);
    }

    // Outward moving wavefront vertical velocity dh/dt = -speed * dh/dr -> launches boats airborne!
    velY += -dHdR * sw.speed;
  }

  return {
    height: h,
    slopeX,
    slopeZ,
    velY,
    shelter,
  };
}

function fmt(n: number): string {
  const s = Number(n.toFixed(6)).toString();
  return s.includes('.') || s.includes('e') || s.includes('E') ? s : `${s}.0`;
}

/**
 * Generates shared GLSL `calcWaveHeight(vec2 pos, float t)` for overlay shaders
 * (Whirlpools, Greek Fire) so they conform seamlessly to the Gerstner wave surface.
 */
export function getOceanGlslWaves(): string {
  const invLines: string[] = [];
  for (let i = 0; i < 4; i++) {
    const w = GERSTNER_WAVES[i];
    invLines.push(`
      {
        float th = dot(pos, vec2(${fmt(w.dx)}, ${fmt(w.dz)})) * ${fmt(w.k)} - t * ${fmt(w.speed)};
        float sh = sin(th) * ${fmt(w.horiz)};
        p0 += vec2(${fmt(w.dx)}, ${fmt(w.dz)}) * sh;
      }`);
  }

  const heightLines: string[] = [];
  for (let i = 0; i < GERSTNER_WAVES.length; i++) {
    const w = GERSTNER_WAVES[i];
    heightLines.push(
      `      h += cos(dot(p0, vec2(${fmt(w.dx)}, ${fmt(w.dz)})) * ${fmt(w.k)} - t * ${fmt(w.speed)}) * ${fmt(w.amp)};`
    );
  }

  return /* glsl */ `
    float calcWaveHeight(vec2 pos, float t) {
      vec2 p0 = pos;
      ${invLines.join('')}
      float h = 0.0;
      ${heightLines.join('\n')}
      return h;
    }
  `;
}

/**
 * Full GPU Gerstner wave evaluator for OceanRenderer: returns exact 3D trochoidal displacement,
 * analytical surface normal, and Jacobian crest compression fold (for breaking whitecaps).
 */
export function getOceanGerstnerGlsl(): string {
  const waveBlocks = GERSTNER_WAVES.map((w) => {
    const weightExpr = w.farFade ? 'ampScale * shortFade' : 'ampScale';
    return /* glsl */ `
      {
        const vec2 D = vec2(${fmt(w.dx)}, ${fmt(w.dz)});
        float wgt = ${weightExpr};
        float th = dot(basePos, D) * ${fmt(w.k)} - t * ${fmt(w.speed)};
        float c = cos(th);
        float s = sin(th);
        float a = ${fmt(w.amp)} * wgt;
        float hr = ${fmt(w.horiz)} * wgt;
        float st = ${fmt(w.steepness)} * wgt;
        float ka = ${fmt(w.k * w.amp)} * wgt;

        disp.x -= D.x * hr * s;
        disp.y += a * c;
        disp.z -= D.y * hr * s;

        float sc = st * c;
        float ks = ka * s;
        T.x -= D.x * D.x * sc;
        T.y -= D.x * ks;
        T.z -= D.x * D.y * sc;

        B.x -= D.x * D.y * sc;
        B.y -= D.y * ks;
        B.z -= D.y * D.y * sc;
      }`;
  }).join('\n');

  return /* glsl */ `
    struct GerstnerSample {
      vec3 disp;
      vec3 normal;
      float crestFold;
    };

    GerstnerSample evalGerstnerOcean(vec2 basePos, float t, float ampScale, float shortFade) {
      vec3 disp = vec3(0.0);
      vec3 T = vec3(1.0, 0.0, 0.0);
      vec3 B = vec3(0.0, 0.0, 1.0);

      ${waveBlocks}

      // Exact Jacobian determinant of horizontal compression -> predicts breaking whitecaps!
      float jacobian = T.x * B.z - T.z * B.x;
      GerstnerSample res;
      res.disp = disp;
      res.normal = normalize(cross(B, T));
      res.crestFold = clamp((1.0 - jacobian) * 1.85, 0.0, 1.0);
      return res;
    }
  `;
}
