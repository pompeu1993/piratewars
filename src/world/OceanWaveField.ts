// Physically-dispersed 6-component Gerstner (trochoidal) ocean wave field.
// Synchronized 100% between CPU ship buoyancy and GPU vertex shader.
// Every wave angular frequency is an exact integer multiple of 2*PI / 600s so the global
// multiplayer UTC clock wraps seamlessly at 600s with zero visual jump and full float32 precision.

export const OCEAN_WAVE_CYCLE_SEC = 600;
const BASE_OMEGA = (Math.PI * 2) / OCEAN_WAVE_CYCLE_SEC;

export interface WaveSample {
  height: number;
  slopeX: number;
  slopeZ: number;
}

export interface GerstnerWaveSpec {
  dx: number;
  dz: number;
  k: number; // Spatial wavenumber (2*PI / wavelength)
  amp: number; // Vertical amplitude (m)
  horiz: number; // Horizontal orbital displacement radius (m)
  steepness: number; // Dimensionless steepness s = k * horiz (sum < 0.40 prevents folding)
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

// 6 physically-dispersed directional ocean bands:
// Longer wavelengths travel faster (real deep-water dispersion), creating majestic rolling swells
// crossed by lively wind waves and fine close-up chop.
export const GERSTNER_WAVES: readonly GerstnerWaveSpec[] = [
  // 0. Primary trade-wind swell (84m wavelength, phase speed ~13.7 m/s)
  makeWave(0.857, 0.515, 84, 0.46, 0.98, 98, false),
  // 1. Secondary cross-swell (56m wavelength, phase speed ~11.2 m/s)
  makeWave(-0.424, 0.906, 56, 0.30, 0.64, 120, false),
  // 2. Deep ocean groundswell (132m wavelength, phase speed ~17.2 m/s)
  makeWave(-0.883, -0.469, 132, 0.32, 0.58, 78, false),
  // 3. Mid wind wave A (34m wavelength, phase speed ~8.7 m/s)
  makeWave(0.638, -0.770, 34, 0.16, 0.34, 154, false),
  // 4. Mid wind wave B (22m wavelength, phase speed ~7.0 m/s, fades smoothly near horizon)
  makeWave(0.951, -0.309, 22, 0.09, 0.19, 191, true),
  // 5. Crisp surface chop (14m wavelength, phase speed ~5.6 m/s, fades smoothly near horizon)
  makeWave(-0.259, -0.966, 14, 0.052, 0.095, 239, true),
];

/** Wraps any simulation or UTC time safely into [0, 600) */
export function wrapOceanTime(time: number): number {
  const m = time % OCEAN_WAVE_CYCLE_SEC;
  return m < 0 ? m + OCEAN_WAVE_CYCLE_SEC : m;
}

/**
 * Evaluates exact Gerstner wave height at world position (x, z) using a fast 1-step
 * horizontal inverse correction so ships, crates, and splashes sit on the pinched crests.
 */
export function getWaveHeight(x: number, z: number, time: number): number {
  const t = wrapOceanTime(time);

  // Step 1: estimate rest-grid origin (x0, z0) by undoing horizontal trochoid shift
  let x0 = x;
  let z0 = z;
  for (let i = 0; i < 4; i++) {
    const w = GERSTNER_WAVES[i];
    const theta = (x * w.dx + z * w.dz) * w.k - t * w.speed;
    const s = Math.sin(theta) * w.horiz;
    x0 += s * w.dx;
    z0 += s * w.dz;
  }

  // Step 2: evaluate vertical elevation at corrected rest coordinate
  let h = 0;
  for (let i = 0; i < GERSTNER_WAVES.length; i++) {
    const w = GERSTNER_WAVES[i];
    const theta = (x0 * w.dx + z0 * w.dz) * w.k - t * w.speed;
    h += Math.cos(theta) * w.amp;
  }
  return h;
}

/**
 * Evaluates Gerstner wave elevation and exact analytical surface slopes (dY/dx, dY/dz)
 * for natural ship pitching and rolling across ocean swells.
 */
export function sampleWave(x: number, z: number, time: number): WaveSample {
  const t = wrapOceanTime(time);

  // Inverse horizontal Gerstner correction (primary 4 swells)
  let x0 = x;
  let z0 = z;
  for (let i = 0; i < 4; i++) {
    const w = GERSTNER_WAVES[i];
    const theta = (x * w.dx + z * w.dz) * w.k - t * w.speed;
    const s = Math.sin(theta) * w.horiz;
    x0 += s * w.dx;
    z0 += s * w.dz;
  }

  let h = 0;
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

    h += c * w.amp;

    // Gentle slope weight on shortest chop so big ships ride swells smoothly without micro-jitter
    const slopeWeight = i === 5 ? 0.55 : 1.0;
    const sc = w.steepness * c * slopeWeight;
    const ka = w.k * w.amp * s * slopeWeight;

    tx -= w.dx * w.dx * sc;
    ty -= w.dx * ka;
    tz -= w.dx * w.dz * sc;

    bx -= w.dx * w.dz * sc;
    by -= w.dz * ka;
    bz -= w.dz * w.dz * sc;
  }

  // Analytical surface normal N = B x T (points upward +Y)
  const nx = by * tz - bz * ty;
  const ny = bz * tx - bx * tz;
  const nz = bx * ty - by * tx;
  const invNy = ny > 0.001 ? 1 / ny : 1;

  return {
    height: h,
    slopeX: -nx * invNy,
    slopeZ: -nz * invNy,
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

      // Exact Jacobian determinant of horizontal compression -> predicts breaking crests!
      float jacobian = T.x * B.z - T.z * B.x;
      GerstnerSample res;
      res.disp = disp;
      res.normal = normalize(cross(B, T));
      res.crestFold = clamp((1.0 - jacobian) * 2.75, 0.0, 1.0);
      return res;
    }
  `;
}
