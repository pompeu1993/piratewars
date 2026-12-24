import * as THREE from 'three';

const TEX_SIZE = 256;
const MASK = TEX_SIZE - 1;

interface HarmonicWavelet {
  kx: number;
  kz: number;
  amp: number;
  phase: number;
}

// Curated periodic 2D wavelets with exact integer frequencies so the texture tiles seamlessly
// across 0..1 with zero edge seams. Biased slightly along the dominant ocean breeze.
const MICRO_WAVELETS: readonly HarmonicWavelet[] = [
  { kx: 2, kz: 1, amp: 1.00, phase: 11 },
  { kx: -1, kz: 2, amp: 0.92, phase: 47 },
  { kx: 3, kz: -1, amp: 0.78, phase: 93 },
  { kx: 1, kz: 3, amp: 0.72, phase: 139 },
  { kx: -3, kz: -2, amp: 0.64, phase: 187 },
  { kx: 4, kz: 2, amp: 0.52, phase: 221 },
  { kx: -2, kz: 4, amp: 0.48, phase: 29 },
  { kx: 5, kz: -2, amp: 0.40, phase: 71 },
  { kx: -4, kz: 3, amp: 0.36, phase: 113 },
  { kx: 3, kz: 5, amp: 0.32, phase: 163 },
  { kx: -5, kz: -3, amp: 0.28, phase: 205 },
  { kx: 6, kz: 1, amp: 0.24, phase: 53 },
  { kx: -1, kz: 6, amp: 0.22, phase: 127 },
  { kx: 7, kz: -4, amp: 0.17, phase: 199 },
  { kx: -6, kz: 5, amp: 0.15, phase: 83 },
  { kx: 9, kz: 3, amp: 0.12, phase: 17 },
  { kx: -4, kz: -9, amp: 0.11, phase: 151 },
  { kx: 11, kz: -6, amp: 0.085, phase: 233 },
  { kx: -8, kz: 10, amp: 0.075, phase: 61 },
];

function hashInt2(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function periodicValueNoise(u: number, v: number, grid: number, seed: number): number {
  const gx = u * grid;
  const gy = v * grid;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;
  // Quintic smoothstep for C2-continuous organic gradients
  const sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const sy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);

  const x0 = ((ix % grid) + grid) % grid;
  const x1 = (x0 + 1) % grid;
  const y0 = ((iy % grid) + grid) % grid;
  const y1 = (y0 + 1) % grid;

  const n00 = hashInt2(x0, y0, seed);
  const n10 = hashInt2(x1, y0, seed);
  const n01 = hashInt2(x0, y1, seed);
  const n11 = hashInt2(x1, y1, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function buildWorleyGrid(cells: number, seed: number): Float32Array {
  const pts = new Float32Array(cells * cells * 2);
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      const idx = (cy * cells + cx) * 2;
      // Keep points away from cell borders slightly for cleaner frothy foam cells
      pts[idx] = 0.14 + hashInt2(cx, cy, seed) * 0.72;
      pts[idx + 1] = 0.14 + hashInt2(cx, cy, seed + 7919) * 0.72;
    }
  }
  return pts;
}

function samplePeriodicWorleyLace(u: number, v: number, cells: number, pts: Float32Array): {
  ridge: number;
  cellDist: number;
} {
  const gx = u * cells;
  const gy = v * cells;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);

  let d1 = 10;
  let d2 = 10;

  for (let oy = -1; oy <= 1; oy++) {
    const ny = (((iy + oy) % cells) + cells) % cells;
    for (let ox = -1; ox <= 1; ox++) {
      const nx = (((ix + ox) % cells) + cells) % cells;
      const idx = (ny * cells + nx) * 2;
      const px = ix + ox + pts[idx];
      const py = iy + oy + pts[idx + 1];
      const dx = px - gx;
      const dy = py - gy;
      const distSq = dx * dx + dy * dy;
      if (distSq < d1) {
        d2 = d1;
        d1 = distSq;
      } else if (distSq < d2) {
        d2 = distSq;
      }
    }
  }

  const r1 = Math.sqrt(d1);
  const r2 = Math.sqrt(d2);
  // Thin lacy boundary webbing between neighboring foam bubbles / caustic filaments
  const edgeDelta = r2 - r1;
  const ridge = Math.exp(-edgeDelta * edgeDelta * 26.0);
  return { ridge, cellDist: Math.min(1, r1 * 1.15) };
}

/**
 * Generates a 256x256 seamless tileable RGBA DataTexture once at startup (~5ms):
 *   R, G: Smooth multi-directional ocean capillary wave normal gradient (dHx, dHz)
 *   B:    Organic cellular Voronoi sea-foam lace & sunlit underwater caustics
 *   A:    Smooth periodic fBm ocean patch / foam turbulence mask
 * Hardware trilinear mipmapping eliminates distance shimmer and makes fragment shading ultra-fast.
 */
export function createOceanDetailTexture(maxAnisotropy = 4): THREE.DataTexture {
  const data = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);

  // Fast 256-entry trig LUT for integer-periodic wavelets
  const cosLut = new Float32Array(TEX_SIZE);
  for (let i = 0; i < TEX_SIZE; i++) {
    cosLut[i] = Math.cos((i / TEX_SIZE) * Math.PI * 2);
  }

  // Two scales of periodic Voronoi grids for organic frothy sea foam webbing & caustics
  const worleyCoarse = buildWorleyGrid(7, 101);
  const worleyFine = buildWorleyGrid(14, 307);

  // First pass: accumulate gradients so we can auto-normalize into clean full-range [0..255]
  const gradX = new Float32Array(TEX_SIZE * TEX_SIZE);
  const gradZ = new Float32Array(TEX_SIZE * TEX_SIZE);
  let maxGrad = 0.001;

  for (let y = 0; y < TEX_SIZE; y++) {
    const rowOff = y * TEX_SIZE;
    for (let x = 0; x < TEX_SIZE; x++) {
      let gx = 0;
      let gz = 0;
      for (let w = 0; w < MICRO_WAVELETS.length; w++) {
        const mw = MICRO_WAVELETS[w];
        // Derivative of sin(2*PI*(kx*u + kz*v) + phi) is cos(...) * (kx, kz)
        const lutIdx = (mw.kx * x + mw.kz * y + mw.phase) & MASK;
        const c = cosLut[lutIdx] * mw.amp;
        gx += c * mw.kx;
        gz += c * mw.kz;
      }
      const pIdx = rowOff + x;
      gradX[pIdx] = gx;
      gradZ[pIdx] = gz;
      const absMax = Math.max(Math.abs(gx), Math.abs(gz));
      if (absMax > maxGrad) maxGrad = absMax;
    }
  }

  const invGrad = 1 / maxGrad;

  for (let y = 0; y < TEX_SIZE; y++) {
    const v = y / TEX_SIZE;
    const rowOff = y * TEX_SIZE;
    for (let x = 0; x < TEX_SIZE; x++) {
      const u = x / TEX_SIZE;
      const pIdx = rowOff + x;
      const out = pIdx * 4;

      // R, G: packed tangent-space micro-ripple slopes (0.5 = flat)
      const nx = gradX[pIdx] * invGrad;
      const nz = gradZ[pIdx] * invGrad;
      data[out] = Math.max(0, Math.min(255, Math.round(127.5 + nx * 120)));
      data[out + 1] = Math.max(0, Math.min(255, Math.round(127.5 + nz * 120)));

      // B: organic sea-foam web & underwater caustic filaments (Voronoi F2-F1 ridges)
      const wA = samplePeriodicWorleyLace(u, v, 7, worleyCoarse);
      const wB = samplePeriodicWorleyLace(u, v, 14, worleyFine);
      const lace = Math.min(1, wA.ridge * 0.72 + wB.ridge * 0.42 + wA.cellDist * 0.14);
      data[out + 2] = Math.max(0, Math.min(255, Math.round(lace * 255)));

      // A: smooth multi-octave periodic fBm turbulence mask
      const fbm =
        periodicValueNoise(u, v, 4, 17) * 0.46 +
        periodicValueNoise(u, v, 8, 59) * 0.28 +
        periodicValueNoise(u, v, 16, 131) * 0.17 +
        periodicValueNoise(u, v, 32, 257) * 0.09;
      data[out + 3] = Math.max(0, Math.min(255, Math.round(fbm * 255)));
    }
  }

  const tex = new THREE.DataTexture(data, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.min(4, Math.max(1, maxAnisotropy));
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}
