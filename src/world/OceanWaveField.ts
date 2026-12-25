// Physically-dispersed 6-component AGGRESSIVE Gerstner (trochoidal) ocean wave field
// inspired by Dead in the Water (PS1): towering open-ocean swells that physically shove & launch boats,
// while calming smoothly into serene sheltered water around islands and reefs — PLUS dynamic radial
// shockwave swells triggered by ship explosions, mortars, bomb barrels, Greek fire, and Dutchman breaches!
// Synchronized 100% between CPU ship buoyancy/physics and GPU vertex shader.

import type { IslandCollider } from './ChunkGenerator';

export const OCEAN_WAVE_CYCLE_SEC = 600;
const BASE_OMEGA = (Math.PI * 2) / OCEAN_WAVE_CYCLE_SEC;

/** Distance (m) from any island shore over which ocean swells ramp from calm cove (18%) to full open sea (100%) */
export const ISLAND_SHELTER_DIST = 34.0;
export const ISLAND_MIN_WAVE_SCALE = 0.18;

export const MAX_OCEAN_SHOCKWAVES = 16;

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

/** Spawns an UNBOUNDED physical + visual extravagant ocean shockwave ring from an explosion, skill, or cannon impact! */
export function triggerOceanShockwave(opts: {
  x: number;
  z: number;
  amplitude: number;
  speed?: number;
  wavelength?: number;
  maxRadius?: number;
  duration?: number;
  /** Optional spatial merge radius (m) so tight multi-barrel cannon volleys coalesce into an even taller salvo tsunami */
  coalesceRadius?: number;
}): void {
  const amplitude = Number.isFinite(opts.amplitude) ? Math.max(0.15, opts.amplitude) : 0.8;
  // Scale wavelength naturally with amplitude so extravagant 8m-30m+ waves look like majestic ocean walls (never jagged spikes)
  const rawWavelength = opts.wavelength ?? 15;
  const wavelength = Math.max(rawWavelength, amplitude * 3.8 + 5.2);
  const speed = opts.speed ?? (24 + amplitude * 2.2);
  const maxRadius = Math.max(opts.maxRadius ?? 85, wavelength * 3.4);
  const duration = opts.duration ?? Math.max(2.1, maxRadius / Math.max(10, speed) + 0.65);
  const k = (Math.PI * 2) / wavelength;
  const ringSigma = wavelength * 0.94;

  // Coalesce fresh nearby cannonball impacts with ZERO upper cap so multi-barrel salvos stack into massive swells!
  if (opts.coalesceRadius && opts.coalesceRadius > 0) {
    const crSq = opts.coalesceRadius * opts.coalesceRadius;
    for (let i = 0; i < activeShockwaves.length; i++) {
      const s = activeShockwaves[i];
      if (s.age > 0.3) continue;
      const dx = opts.x - s.x;
      const dz = opts.z - s.z;
      if (dx * dx + dz * dz <= crSq) {
        s.x += dx * 0.35;
        s.z += dz * 0.35;
        s.amplitude = Math.hypot(s.amplitude, amplitude) * 0.95;
        const mergedWl = Math.max((Math.PI * 2) / s.k, wavelength, s.amplitude * 3.8 + 5.2);
        s.k = (Math.PI * 2) / mergedWl;
        s.ringSigma = mergedWl * 0.94;
        s.maxRadius = Math.max(s.maxRadius, maxRadius) + 4.5 + amplitude * 1.4;
        s.speed = Math.max(s.speed, speed) + amplitude * 0.4;
        s.duration = Math.max(s.duration, s.maxRadius / Math.max(10, s.speed) + 0.65);
        s.age *= 0.42;
        return;
      }
    }
  }

  const entry: OceanShockwave = {
    x: opts.x,
    z: opts.z,
    age: 0,
    duration,
    speed,
    amplitude,
    k,
    ringSigma,
    maxRadius,
  };

  if (activeShockwaves.length >= MAX_OCEAN_SHOCKWAVES) {
    // Replace only if the new shockwave is stronger than the weakest active wave (never let tiny ripples evict tsunamis!)
    let replaceIdx = 0;
    let lowestEnergy = Infinity;
    for (let i = 0; i < activeShockwaves.length; i++) {
      const s = activeShockwaves[i];
      const energy = s.amplitude * (1 - s.age / s.duration);
      if (energy < lowestEnergy) {
        lowestEnergy = energy;
        replaceIdx = i;
      }
    }
    if (amplitude < lowestEnergy * 0.92) return;
    activeShockwaves[replaceIdx] = entry;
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
    coalesceRadius: 9.0 + sizePower * 4.5,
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

export interface WaveSample {
  height: number;
  slopeX: number;
  slopeZ: number;
  /** Vertical rise/fall velocity of the ocean surface (dH/dt in m/s) — drives realistic jet-ski wave launches! */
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

export interface BowWaveSource {
  id: number;
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  alive: boolean;
  isUnderwater: boolean;
  airborne: boolean;
  stats: {
    level: number;
    effectiveLength: number;
    hullRadius: number;
  };
}

/**
 * Evaluates physical 3D Kelvin bow waves generated at the front tip of nearby moving ships,
 * scaled progressively by ship level! Matched 1:1 with the OceanRenderer vertex shader so smaller
 * boats literally rock and hop over a giant Man-o'-War's bow wake.
 */
export function sampleBowWaveContribution(
  x: number,
  z: number,
  time: number,
  selfShipId: number,
  ships?: readonly BowWaveSource[]
): { height: number; slopeX: number; slopeZ: number; velY: number } {
  if (!ships || ships.length === 0) {
    return { height: 0, slopeX: 0, slopeZ: 0, velY: 0 };
  }
  const t = wrapOceanTime(time);
  let h = 0;
  let slopeX = 0;
  let slopeZ = 0;
  let velY = 0;

  for (let i = 0; i < ships.length; i++) {
    const s = ships[i];
    if (!s.alive || s.isUnderwater || s.id === selfShipId) continue;
    const spd = Math.hypot(s.vx, s.vz);
    if (spd < 3.5) continue;

    const airMult = s.airborne ? 0.18 : 1.0;
    const speedFactor = Math.min(2.4, spd / 14.0) * airMult;
    const levelPower = 1 + (s.stats.level - 1) * 0.22;
    const wakeLen = 14 + s.stats.effectiveLength * 1.45 + (s.stats.level - 1) * 2.4;

    const sinY = Math.sin(s.yaw);
    const cosY = Math.cos(s.yaw);
    const bowX = s.x + sinY * (s.stats.effectiveLength * 0.48);
    const bowZ = s.z + cosY * (s.stats.effectiveLength * 0.48);

    const relX = x - bowX;
    const relZ = z - bowZ;
    if (relX * relX + relZ * relZ > (wakeLen + 14) * (wakeLen + 14)) continue;

    // Local coordinates relative to bow tip: along = +front / -trailing, across = signed starboard/port
    const along = relX * sinY + relZ * cosY;
    if (along > 6.5 || along < -wakeLen) continue;
    const rightX = cosY;
    const rightZ = -sinY;
    const acrossSigned = relX * rightX + relZ * rightZ;
    const across = Math.abs(acrossSigned);
    const sideSign = acrossSigned >= 0 ? 1 : -1;

    const trailDist = Math.max(0, -along);
    const vSlope = Math.min(0.56, 0.36 + (s.stats.level - 1) * 0.014);
    const armOffset = s.stats.hullRadius * 0.32 + trailDist * vSlope;
    const dArm = across - armOffset;
    const armWidth = 2.6 + Math.min(4.8, (s.stats.level - 1) * 0.32) + trailDist * 0.08;
    const normArm = dArm / armWidth;
    if (Math.abs(normArm) > 2.5) continue;

    const backFade = Math.max(0, 1 - trailDist / wakeLen);
    const frontRamp = along > 0 ? Math.exp(-along * along * 0.22) : 1.0;
    const armEnv = Math.exp(-normArm * normArm) * backFade * frontRamp;

    const bowAmp = (0.28 + Math.pow(levelPower, 0.85) * 0.36) * speedFactor;
    const wakeK = Math.max(0.32, 0.95 / (1 + (s.stats.level - 1) * 0.06));
    const phase = dArm * wakeK - t * 2.8;
    const cosP = Math.cos(phase);
    const sinP = Math.sin(phase);

    const ampEnv = bowAmp * armEnv;
    h += cosP * ampEnv;

    const dHdArm = ampEnv * (-wakeK * sinP - (2 * normArm / armWidth) * cosP);
    slopeX += dHdArm * rightX * sideSign;
    slopeZ += dHdArm * rightZ * sideSign;
    velY += ampEnv * 2.8 * sinP;
  }

  return { height: h, slopeX, slopeZ, velY };
}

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
