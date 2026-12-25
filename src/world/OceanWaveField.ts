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

/** Spawns a physical + visual expanding aggressive ocean shockwave ring from an explosion, skill, or cannon impact! */
export function triggerOceanShockwave(opts: {
  x: number;
  z: number;
  amplitude: number;
  speed?: number;
  wavelength?: number;
  maxRadius?: number;
  duration?: number;
  /** Optional spatial merge radius (m) so tight multi-barrel cannon volleys coalesce into one stronger salvo wave */
  coalesceRadius?: number;
  maxCombinedAmplitude?: number;
}): void {
  const wavelength = opts.wavelength ?? 15;
  const speed = opts.speed ?? 28;
  const maxRadius = opts.maxRadius ?? 85;
  const duration = opts.duration ?? Math.max(1.85, maxRadius / speed + 0.55);
  const k = (Math.PI * 2) / wavelength;
  const ringSigma = wavelength * 0.92;

  // Coalesce fresh nearby cannonball impacts into one surging salvo wave instead of burning multiple slots!
  if (opts.coalesceRadius && opts.coalesceRadius > 0) {
    const crSq = opts.coalesceRadius * opts.coalesceRadius;
    const cap = opts.maxCombinedAmplitude ?? Math.max(opts.amplitude * 1.5, 2.6);
    for (let i = 0; i < activeShockwaves.length; i++) {
      const s = activeShockwaves[i];
      if (s.age > 0.28) continue;
      const dx = opts.x - s.x;
      const dz = opts.z - s.z;
      if (dx * dx + dz * dz <= crSq) {
        s.x += dx * 0.35;
        s.z += dz * 0.35;
        s.amplitude = Math.min(cap, Math.hypot(s.amplitude, opts.amplitude) * 0.92);
        s.maxRadius = Math.min(82, Math.max(s.maxRadius, maxRadius) + 3.5);
        s.k = Math.min(s.k, k);
        s.ringSigma = Math.max(s.ringSigma, ringSigma);
        s.speed = Math.max(s.speed, speed);
        s.duration = Math.max(s.duration, duration);
        s.age *= 0.45;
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
    amplitude: opts.amplitude,
    k,
    ringSigma,
    maxRadius,
  };

  if (activeShockwaves.length >= MAX_OCEAN_SHOCKWAVES) {
    // Replace only if the new shockwave is stronger than the weakest active wave (never let tiny ripples evict explosions!)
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
    if (opts.amplitude < lowestEnergy * 0.92) return;
    activeShockwaves[replaceIdx] = entry;
  } else {
    activeShockwaves.push(entry);
  }
}

/**
 * Generates an ocean impact wave scaled directly by cannonball size (radius) AND shot level!
 * - Lv 1 tiny rowboat shot (r=0.25) -> crisp 0.6m splash ripple (27m radius)
 * - Lv 4 Chalupa shot (r=0.53)      -> noticeable 1.03m swell (40m radius)
 * - Lv 10+ Man-o'-War heavy shot    -> heavy 1.6m..2.35m surging wave (58..70m radius), coalescing volleys up to 2.85m!
 */
export function triggerCannonImpactWave(
  x: number,
  z: number,
  projectileRadius: number,
  level: number,
  isHullHit = false
): void {
  const safeRadius = Number.isFinite(projectileRadius) ? Math.max(0.2, projectileRadius) : 0.25;
  const safeLevel = Number.isFinite(level) ? Math.max(1, level) : 1;

  // Normalized projectile caliber (0.0 at Lv1 0.25m -> 1.0 at heavy 0.85m Man-o'-War ball)
  const sizeNorm = Math.max(0, Math.min(1.3, (safeRadius - 0.22) / 0.63));
  // Smooth level progression continuing well past Lv 10 heavy shots
  const levelNorm = Math.min(1.5, Math.pow(Math.max(0, safeLevel - 1) / 11, 0.82));
  const shotPower = 0.32 + sizeNorm * 0.62 + levelNorm * 0.68;

  const hullScale = isHullHit ? 0.68 : 1.0;
  const amplitude = Math.min(2.35, (0.3 + shotPower * 0.85) * hullScale);
  const wavelength = (6.2 + shotPower * 4.2) * (isHullHit ? 0.92 : 1.0);
  const speed = 16.5 + shotPower * 6.5;
  const maxRadius = (18 + shotPower * 26) * (isHullHit ? 0.78 : 1.0);

  triggerOceanShockwave({
    x,
    z,
    amplitude,
    speed,
    wavelength,
    maxRadius,
    coalesceRadius: 8.5 + sizeNorm * 5.0,
    maxCombinedAmplitude: Math.min(2.85, amplitude * 1.52),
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

// 6 aggressive physically-dispersed directional ocean bands (up to ~5m crest-to-trough in open sea!):
export const GERSTNER_WAVES: readonly GerstnerWaveSpec[] = [
  // 0. Primary monster trade-wind swell (76m wavelength, phase speed ~15.4 m/s)
  makeWave(0.857, 0.515, 76, 0.92, 1.85, 122, false),
  // 1. Secondary cross-swell (50m wavelength, phase speed ~12.4 m/s -> steep pyramid peaks!)
  makeWave(-0.424, 0.906, 50, 0.62, 1.25, 149, false),
  // 2. Deep ocean groundswell (122m wavelength, phase speed ~19.5 m/s -> rolling sea valleys)
  makeWave(-0.883, -0.469, 122, 0.56, 1.05, 96, false),
  // 3. Aggressive ramp wave A (31m wavelength, phase speed ~9.8 m/s -> snappy jet-ski ramps!)
  makeWave(0.638, -0.770, 31, 0.34, 0.68, 190, false),
  // 4. Aggressive wind chop B (20m wavelength, phase speed ~8.0 m/s, fades smoothly near horizon)
  makeWave(0.951, -0.309, 20, 0.19, 0.36, 239, true),
  // 5. Crisp surface bite (13m wavelength, phase speed ~6.4 m/s, fades smoothly near horizon)
  makeWave(-0.259, -0.966, 13, 0.11, 0.19, 294, true),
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
