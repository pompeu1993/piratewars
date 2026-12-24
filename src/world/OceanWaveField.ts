// Analytic multi-wave ocean field synchronized 100% between CPU buoyancy and GPU vertex shader.
// Uses peaked rolling swells + cross-chop so waves have crisp visible crests and lively ship bobbing.

export interface WaveSample {
  height: number;
  slopeX: number;
  slopeZ: number;
}

const WAVES = [
  { dx: 0.84, dz: 0.54, freq: 0.088, amp: 0.48, speed: 1.55, steep: true },
  { dx: -0.46, dz: 0.89, freq: 0.145, amp: 0.28, speed: 2.05, steep: true },
  { dx: 0.31, dz: -0.95, freq: 0.24, amp: 0.14, speed: 2.65, steep: false },
  { dx: -0.91, dz: -0.41, freq: 0.052, amp: 0.46, speed: 1.05, steep: false },
] as const;

export function getWaveHeight(x: number, z: number, time: number): number {
  let h = 0;
  for (let i = 0; i < WAVES.length; i++) {
    const w = WAVES[i];
    const phase = (x * w.dx + z * w.dz) * w.freq + time * w.speed;
    const s = Math.sin(phase);
    if (w.steep) {
      // Sharpen crests (Gerstner-like peaked ridge) while keeping zero-mean height
      const peaked = (Math.pow(0.5 + 0.5 * s, 1.55) * 2.0 - 1.0);
      h += peaked * w.amp;
    } else {
      h += s * w.amp;
    }
  }
  return h;
}

export function sampleWave(x: number, z: number, time: number): WaveSample {
  let h = 0;
  let sx = 0;
  let sz = 0;
  for (let i = 0; i < WAVES.length; i++) {
    const w = WAVES[i];
    const phase = (x * w.dx + z * w.dz) * w.freq + time * w.speed;
    const s = Math.sin(phase);
    const c = Math.cos(phase);
    if (w.steep) {
      const u = Math.max(0.0001, 0.5 + 0.5 * s);
      h += (Math.pow(u, 1.55) * 2.0 - 1.0) * w.amp;
      // d/d(phase) of (2 * u^1.55 - 1) = 2 * 1.55 * u^0.55 * 0.5 * cos = 1.55 * u^0.55 * cos
      const d = 1.55 * Math.pow(u, 0.55) * c * w.amp * w.freq;
      sx += d * w.dx;
      sz += d * w.dz;
    } else {
      h += s * w.amp;
      const d = c * w.amp * w.freq;
      sx += d * w.dx;
      sz += d * w.dz;
    }
  }
  return { height: h, slopeX: sx, slopeZ: sz };
}

export function getOceanGlslWaves(): string {
  return /* glsl */ `
    float calcWaveHeight(vec2 pos, float t) {
      float h = 0.0;

      float p0 = dot(pos, vec2(0.84, 0.54)) * 0.088 + t * 1.55;
      float u0 = max(0.0001, 0.5 + 0.5 * sin(p0));
      h += (pow(u0, 1.55) * 2.0 - 1.0) * 0.48;

      float p1 = dot(pos, vec2(-0.46, 0.89)) * 0.145 + t * 2.05;
      float u1 = max(0.0001, 0.5 + 0.5 * sin(p1));
      h += (pow(u1, 1.55) * 2.0 - 1.0) * 0.28;

      float p2 = dot(pos, vec2(0.31, -0.95)) * 0.240 + t * 2.65;
      h += sin(p2) * 0.14;

      float p3 = dot(pos, vec2(-0.91, -0.41)) * 0.052 + t * 1.05;
      h += sin(p3) * 0.46;

      return h;
    }

    vec3 calcWaveNormal(vec2 pos, float t) {
      float sx = 0.0;
      float sz = 0.0;

      float p0 = dot(pos, vec2(0.84, 0.54)) * 0.088 + t * 1.55;
      float u0 = max(0.0001, 0.5 + 0.5 * sin(p0));
      float d0 = 1.55 * pow(u0, 0.55) * cos(p0) * 0.48 * 0.088;
      sx += d0 * 0.84; sz += d0 * 0.54;

      float p1 = dot(pos, vec2(-0.46, 0.89)) * 0.145 + t * 2.05;
      float u1 = max(0.0001, 0.5 + 0.5 * sin(p1));
      float d1 = 1.55 * pow(u1, 0.55) * cos(p1) * 0.28 * 0.145;
      sx += d1 * -0.46; sz += d1 * 0.89;

      float p2 = dot(pos, vec2(0.31, -0.95)) * 0.240 + t * 2.65;
      float d2 = cos(p2) * 0.14 * 0.240;
      sx += d2 * 0.31; sz += d2 * -0.95;

      float p3 = dot(pos, vec2(-0.91, -0.41)) * 0.052 + t * 1.05;
      float d3 = cos(p3) * 0.46 * 0.052;
      sx += d3 * -0.91; sz += d3 * -0.41;

      return normalize(vec3(-sx, 1.0, -sz));
    }
  `;
}
