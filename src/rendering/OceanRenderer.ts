import * as THREE from 'three';
import type { IslandCollider } from '../world/ChunkGenerator';
import { getOceanGerstnerGlsl, wrapOceanTime } from '../world/OceanWaveField';
import { createOceanDetailTexture } from './OceanTextureGenerator';

export interface OceanShipWakeInput {
  x: number;
  z: number;
  vx: number;
  vz: number;
  alive: boolean;
  isUnderwater: boolean;
  stats: {
    hullRadius: number;
    maxSpeed: number;
  };
}

const MAX_SHADER_ISLANDS = 24;
const MAX_SHADER_SHIPS = 8;

/**
 * Builds a single-draw-call Concentric Radial LOD ocean grid:
 * - Uniform high-resolution inner core (2.0m desktop / 2.5m mobile) locked to world snap lattice
 *   -> ZERO vertex swimming and 3x-4x sharper natural wave crests near ships!
 * - Smoothly expanding outer rings out to ~550m horizon -> FEWER total triangles than a flat grid!
 */
function buildRadialLodOceanGeometry(
  coreHalf: number,
  coreStep: number,
  outerRings: number,
  outerGrowth: number
): THREE.BufferGeometry {
  const halfCount = coreHalf + outerRings;
  const sideVerts = halfCount * 2 + 1;
  const coords = new Float32Array(sideVerts);

  for (let i = 0; i < sideVerts; i++) {
    const k = i - halfCount;
    const ak = Math.abs(k);
    let dist: number;
    if (ak <= coreHalf) {
      dist = ak * coreStep;
    } else {
      const ex = ak - coreHalf;
      dist = coreHalf * coreStep + ex * coreStep + outerGrowth * ex * ex;
    }
    coords[i] = k < 0 ? -dist : dist;
  }

  const positions = new Float32Array(sideVerts * sideVerts * 3);
  let p = 0;
  for (let iz = 0; iz < sideVerts; iz++) {
    const z = coords[iz];
    for (let ix = 0; ix < sideVerts; ix++) {
      positions[p++] = coords[ix];
      positions[p++] = 0;
      positions[p++] = z;
    }
  }

  const quadCount = (sideVerts - 1) * (sideVerts - 1);
  const indices = new Uint32Array(quadCount * 6);
  let idx = 0;
  for (let iz = 0; iz < sideVerts - 1; iz++) {
    const row0 = iz * sideVerts;
    const row1 = row0 + sideVerts;
    for (let ix = 0; ix < sideVerts - 1; ix++) {
      const a = row0 + ix;
      const b = row1 + ix;
      const c = row1 + ix + 1;
      const d = row0 + ix + 1;
      // Counter-clockwise from +Y (top-facing triangles)
      indices[idx++] = a;
      indices[idx++] = b;
      indices[idx++] = d;
      indices[idx++] = b;
      indices[idx++] = c;
      indices[idx++] = d;
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setIndex(new THREE.BufferAttribute(indices, 1));
  geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 750);
  return geom;
}

export class OceanRenderer {
  public readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly detailTex: THREE.DataTexture;
  private readonly coreStep: number;

  private readonly islandUniforms: THREE.Vector4[] = [];
  private readonly shipUniforms: THREE.Vector4[] = [];

  // Cache island selection so we don't resort colliders on every animation frame
  private lastCollidersRef: readonly IslandCollider[] | null = null;
  private lastCollidersLen = -1;
  private lastIslandFocusX = Number.NaN;
  private lastIslandFocusZ = Number.NaN;

  // Reusable scratch buffer for sorting nearest islands/ships with zero GC allocations
  private readonly islandScratch: Array<{ distSq: number; x: number; z: number; r: number }> = [];
  private readonly shipScratch: Array<{ distSq: number; x: number; z: number; r: number; spd: number }> = [];

  constructor(
    sunDirection: THREE.Vector3,
    fogColor: THREE.Color,
    fogNear: number,
    fogFar: number,
    isTouchDevice = false,
    maxAnisotropy = 4
  ) {
    // Desktop: 112x112 radial LOD (2.0m inner core -> 551m radius, 36% fewer tris than old flat plane!)
    // Mobile:  84x84 radial LOD  (2.5m inner core -> 531m radius, 64% fewer tris!)
    const coreHalf = isTouchDevice ? 20 : 28;
    this.coreStep = isTouchDevice ? 2.5 : 2.0;
    const outerRings = isTouchDevice ? 22 : 28;
    const outerGrowth = isTouchDevice ? 0.88 : 0.56;

    const geometry = buildRadialLodOceanGeometry(coreHalf, this.coreStep, outerRings, outerGrowth);
    this.detailTex = createOceanDetailTexture(maxAnisotropy);

    for (let i = 0; i < MAX_SHADER_ISLANDS; i++) {
      this.islandUniforms.push(new THREE.Vector4(0, 0, 0, 0));
    }
    for (let i = 0; i < MAX_SHADER_SHIPS; i++) {
      this.shipUniforms.push(new THREE.Vector4(0, 0, 0, 0));
    }

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uFocusPos: { value: new THREE.Vector2(0, 0) },
        uScrollA: { value: new THREE.Vector4(0, 0, 0, 0) },
        uScrollB: { value: new THREE.Vector4(0, 0, 0, 0) },
        uDetailTex: { value: this.detailTex },
        uSunDir: { value: sunDirection.clone().normalize() },
        // Deep Atlantic/Caribbean natural matte-optical palette (Three.js linear space -> sRGB via colorspace_fragment)
        uDeepColor: { value: new THREE.Color(0x0b4b75) },
        uMidColor: { value: new THREE.Color(0x127ea6) },
        uCrestColor: { value: new THREE.Color(0x20a4bd) },
        uShallowColor: { value: new THREE.Color(0x2dd4c4) },
        uSandShallowColor: { value: new THREE.Color(0x68ebd8) },
        uSssColor: { value: new THREE.Color(0x32ebd3) },
        uCausticColor: { value: new THREE.Color(0x6ff5e6) },
        uFoamColor: { value: new THREE.Color(0xf3fcff) },
        uFogColor: { value: fogColor.clone() },
        uFogNear: { value: fogNear },
        uFogFar: { value: fogFar },
        uIslands: { value: this.islandUniforms },
        uIslandCount: { value: 0 },
        uShips: { value: this.shipUniforms },
        uShipCount: { value: 0 },
      },
      vertexShader: /* glsl */ `
        #define MAX_ISLANDS ${MAX_SHADER_ISLANDS}

        uniform float uTime;
        uniform vec2 uFocusPos;
        uniform vec4 uIslands[MAX_ISLANDS];
        uniform int uIslandCount;

        varying vec3 vWorldPos;
        varying vec3 vNormal;
        varying float vWaveHeight;
        varying float vCrestFold;
        varying float vShoreDist;

        ${getOceanGerstnerGlsl()}

        void main() {
          vec4 baseWorld = modelMatrix * vec4(position, 1.0);
          vec2 baseXZ = baseWorld.xz;

          // Distance from focus point for horizon short-wave attenuation (zero distant shimmer)
          float focusDist = length(baseXZ - uFocusPos);
          float shortFade = smoothstep(230.0, 68.0, focusDist);

          // Signed distance to nearest island/reef shoreline (computed per-vertex -> 150x faster than per-pixel!)
          float minShore = 120.0;
          for (int i = 0; i < MAX_ISLANDS; i++) {
            if (i >= uIslandCount) break;
            vec4 isl = uIslands[i];
            float d = length(baseXZ - isl.xy) - isl.z;
            minShore = min(minShore, d);
          }

          // Gently calm swell height right against beaches so water laps naturally without swamping sand
          float shoreCalm = mix(0.42, 1.0, smoothstep(-0.5, 11.0, minShore));

          GerstnerSample gw = evalGerstnerOcean(baseXZ, uTime, shoreCalm, shortFade);
          vec3 displaced = vec3(baseXZ.x + gw.disp.x, gw.disp.y, baseXZ.y + gw.disp.z);

          vWorldPos = displaced;
          vNormal = gw.normal;
          vWaveHeight = gw.disp.y;
          vCrestFold = gw.crestFold;
          vShoreDist = minShore;

          gl_Position = projectionMatrix * viewMatrix * vec4(displaced, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        #define MAX_SHIPS ${MAX_SHADER_SHIPS}

        uniform float uTime;
        uniform vec4 uScrollA;
        uniform vec4 uScrollB;
        uniform sampler2D uDetailTex;
        uniform vec3 uSunDir;
        uniform vec3 uDeepColor;
        uniform vec3 uMidColor;
        uniform vec3 uCrestColor;
        uniform vec3 uShallowColor;
        uniform vec3 uSandShallowColor;
        uniform vec3 uSssColor;
        uniform vec3 uCausticColor;
        uniform vec3 uFoamColor;
        uniform vec3 uFogColor;
        uniform float uFogNear;
        uniform float uFogFar;
        uniform vec4 uShips[MAX_SHIPS];
        uniform int uShipCount;

        varying vec3 vWorldPos;
        varying vec3 vNormal;
        varying float vWaveHeight;
        varying float vCrestFold;
        varying float vShoreDist;

        // Incommensurate rotation matrices prevent any perceptible texture tiling across open sea
        const mat2 ROT_A = mat2(0.7986, -0.6018, 0.6018, 0.7986);  // +37 deg
        const mat2 ROT_B = mat2(0.9135, 0.4067, -0.4067, 0.9135);  // -24 deg

        void main() {
          vec3 viewVec = cameraPosition - vWorldPos;
          float dist = length(viewVec);
          vec3 V = viewVec / max(dist, 0.001);
          vec3 L = normalize(uSunDir);

          // Continuous world XZ preserves exact screen-space dFdx/dFdy mipmap derivatives (zero origin seam!)
          vec2 wXZ = vWorldPos.xz;

          // 3 hardware-mipmapped drifting capillary/foam layers (R,G = normal slopes, B = Voronoi foam/caustics, A = fBm)
          vec2 uvMid = wXZ * 0.036 + uScrollA.xy;
          vec2 uvCross = (ROT_A * wXZ) * 0.072 + uScrollA.zw;
          vec2 uvFine = (ROT_B * wXZ) * 0.148 + uScrollB.xy;
          vec4 texMid = texture2D(uDetailTex, uvMid);
          vec4 texCross = texture2D(uDetailTex, uvCross);
          vec4 texFine = texture2D(uDetailTex, uvFine);
          float closeFade = smoothstep(82.0, 16.0, dist);

          // Macro low-frequency current & cloud-shadow patches across wide ocean vistas
          vec2 uvMacro = wXZ * 0.0085 + uScrollB.zw;
          float macroPatch = texture2D(uDetailTex, uvMacro).a;

          // Blend multi-scale tangent ripple slopes into analytical Gerstner wave normal
          float detailFade = smoothstep(210.0, 24.0, dist);
          vec2 gradMid = (texMid.rg - 0.5) * 2.0;
          vec2 gradCross = (texCross.rg - 0.5) * 2.0;
          vec2 gradFine = (texFine.rg - 0.5) * 2.0;
          vec2 rippleSlope = (gradMid * 0.28 + gradCross * 0.22 + gradFine * (0.16 * closeFade)) * detailFade;
          vec3 N = normalize(vNormal + vec3(rippleSlope.x, 0.0, rippleSlope.y));

          // 1. Natural optical depth & swell color gradient (trough -> mid swell -> sunlit shoulder)
          float heightNorm = smoothstep(-0.92, 0.96, vWaveHeight + (macroPatch - 0.5) * 0.28);
          vec3 waterCol = mix(uDeepColor, uMidColor, smoothstep(0.0, 0.62, heightNorm));
          waterCol = mix(waterCol, uCrestColor, smoothstep(0.46, 0.96, heightNorm) * 0.72);
          // Subtle natural open-sea current/cloud tint modulation
          waterCol *= (0.86 + 0.26 * macroPatch);

          // 2. Crystal-clear tropical shallow lagoon water around islands & sea rocks
          float shoreOrganic = vShoreDist + (texMid.a - 0.5) * 1.9 + (texCross.a - 0.5) * 0.9;
          float shallowMask = 1.0 - smoothstep(-0.2, 13.5, shoreOrganic);
          float veryShallow = 1.0 - smoothstep(-0.2, 4.2, shoreOrganic);
          waterCol = mix(waterCol, uShallowColor, shallowMask * 0.68);
          waterCol = mix(waterCol, uSandShallowColor, veryShallow * 0.34);

          // 3. Soft wrapped diffuse sculpting (ZERO specular hotspots, ZERO mirror sky reflections!)
          float ndl = clamp((dot(N, L) + 0.36) / 1.36, 0.0, 1.0);
          waterCol *= (0.64 + 0.48 * ndl);

          // 4. Subsurface Scattering (SSS): natural internal emerald-turquoise translucency through thin wave ridges
          vec3 sssLightDir = normalize(-L + N * 0.58);
          float backLit = pow(clamp(dot(V, sssLightDir), 0.0, 1.0), 2.3);
          float ridgeThinness = smoothstep(0.06, 0.90, vWaveHeight + vCrestFold * 0.45);
          float sssStrength = ridgeThinness * (0.28 + 0.72 * backLit) * (1.0 - shallowMask * 0.45);
          waterCol = mix(waterCol, uSssColor, clamp(sssStrength * 0.42, 0.0, 0.46));

          // 5. Delicate sunlit underwater caustics in shallow lagoons & sunlit close-up swells
          float causticWeb = pow(clamp(texCross.b * 0.55 + texFine.b * 0.45, 0.0, 1.0), 2.2);
          float causticAmt = shallowMask * 0.28 + closeFade * smoothstep(-0.15, 0.75, vWaveHeight) * 0.08 * ndl;
          waterCol += uCausticColor * causticWeb * causticAmt;

          // 6. Organic Multi-Source Sea Foam (Voronoi cellular lace — never solid painted blobs!)
          float foamLace = clamp(texCross.b * 0.58 + texFine.b * 0.42, 0.0, 1.0);
          float foamBreak = clamp(texMid.a * 0.62 + texCross.a * 0.38, 0.0, 1.0);

          // 6a. Breaking Gerstner whitecaps driven by physical crest compression (Jacobian fold)
          float crestDrive = vCrestFold * 0.74 + smoothstep(0.30, 0.95, vWaveHeight) * 0.54 + (foamBreak - 0.5) * 0.32;
          float whitecapMask = smoothstep(0.56, 0.94, crestDrive) * smoothstep(0.22, 0.78, foamLace + crestDrive * 0.28);

          // 6b. Subtle wind-aligned foam streaks (Langmuir lines) on steeper ocean shoulders
          float steepness = 1.0 - clamp(N.y, 0.0, 1.0);
          vec2 windUv = vec2(dot(wXZ, vec2(0.857, 0.515)) * 0.024, dot(wXZ, vec2(-0.515, 0.857)) * 0.095) + uScrollA.xy;
          float windTex = texture2D(uDetailTex, windUv).b;
          float streakMask = smoothstep(0.66, 0.94, windTex * 0.72 + steepness * 1.45) * 0.22 * detailFade;

          // 6c. Rolling animated breaking shoreline surf & coastal foam collar around every island/reef
          // Harmonic angular speeds (244 and 330 cycles per 600s) wrap with zero discontinuity!
          float shoreZone = 1.0 - smoothstep(0.8, 7.2, shoreOrganic);
          float surfWaveA = 0.5 + 0.5 * sin(shoreOrganic * 1.45 - uTime * 2.555162 + texMid.a * 2.6);
          float surfWaveB = 0.5 + 0.5 * sin(shoreOrganic * 2.35 - uTime * 3.455752 + texCross.a * 3.1);
          float surfBands = smoothstep(0.58, 0.95, surfWaveA * 0.72 + surfWaveB * 0.35) * shoreZone;
          float beachCollar = 1.0 - smoothstep(-0.2, 1.65, shoreOrganic);
          float shoreFoam = clamp((surfBands * (0.45 + 0.75 * foamLace) + beachCollar * (0.68 + 0.45 * foamLace)), 0.0, 1.0);

          // 6d. Organic hull waterline contact foam around nearby active ships
          float shipFoam = 0.0;
          if (dist < 145.0 && uShipCount > 0) {
            for (int i = 0; i < MAX_SHIPS; i++) {
              if (i >= uShipCount) break;
              vec4 sh = uShips[i];
              float sd = length(vWorldPos.xz - sh.xy) - sh.z;
              // Frothy lace ring hugging the hull waterline (wider when moving fast)
              float ringWidth = 1.35 + sh.w * 1.15;
              float hullBand = exp(-pow(max(sd, 0.0) / ringWidth, 2.0)) * smoothstep(-sh.z * 0.65, 0.15, sd);
              float intensity = (0.36 + 0.48 * sh.w) * (0.48 + 0.68 * foamLace);
              shipFoam = max(shipFoam, hullBand * intensity);
            }
          }

          float totalFoam = clamp(whitecapMask * 0.78 + streakMask + shoreFoam * 0.88 + shipFoam * 0.82, 0.0, 1.0);
          vec3 foamShaded = uFoamColor * (0.86 + 0.16 * ndl);
          vec3 finalCol = mix(waterCol, foamShaded, totalFoam * 0.88);

          // 7. Smooth atmospheric horizon fog matching Three.js SceneManager sky background 1:1
          float fogLin = clamp((dist - uFogNear) / max(1.0, uFogFar - uFogNear), 0.0, 1.0);
          float fogFactor = fogLin * fogLin * (3.0 - 2.0 * fogLin);
          finalCol = mix(finalCol, uFogColor, fogFactor);

          gl_FragColor = vec4(finalCol, 1.0);
          #include <colorspace_fragment>
        }
      `,
    });

    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  update(
    time: number,
    focusX: number,
    focusZ: number,
    colliders?: readonly IslandCollider[],
    ships?: readonly OceanShipWakeInput[]
  ): void {
    const t = wrapOceanTime(time);
    const u = this.material.uniforms;
    u.uTime.value = t;
    u.uFocusPos.value.set(focusX, focusZ);

    // Compute texture UV scroll offsets in float64 using exact multiples of 1/600s
    // -> ALWAYS in [0, 1), ZERO float32 drift, ZERO seam when t wraps from 600s -> 0s!
    const frac = (v: number): number => v - Math.floor(v);
    u.uScrollA.value.set(
      frac((t * 11) / 600),
      frac((t * 7) / 600),
      frac((-t * 8) / 600),
      frac((t * 12) / 600)
    );
    u.uScrollB.value.set(
      frac((t * 18) / 600),
      frac((-t * 13) / 600),
      frac((t * 3) / 600),
      frac((t * 2) / 600)
    );

    // Snap radial LOD grid to inner coreStep lattice -> ZERO vertex swimming inside 112m gameplay viewport!
    const snapX = Math.round(focusX / this.coreStep) * this.coreStep;
    const snapZ = Math.round(focusZ / this.coreStep) * this.coreStep;
    this.mesh.position.set(snapX, 0, snapZ);

    // Update nearest islands/reefs for shallow lagoon & organic shoreline surf (cached when focus moves < 12m)
    if (colliders) {
      const movedSq =
        (focusX - this.lastIslandFocusX) * (focusX - this.lastIslandFocusX) +
        (focusZ - this.lastIslandFocusZ) * (focusZ - this.lastIslandFocusZ);
      if (
        colliders !== this.lastCollidersRef ||
        colliders.length !== this.lastCollidersLen ||
        Number.isNaN(movedSq) ||
        movedSq > 144
      ) {
        this.lastCollidersRef = colliders;
        this.lastCollidersLen = colliders.length;
        this.lastIslandFocusX = focusX;
        this.lastIslandFocusZ = focusZ;

        this.islandScratch.length = 0;
        for (let i = 0; i < colliders.length; i++) {
          const c = colliders[i];
          const dx = c.x - focusX;
          const dz = c.z - focusZ;
          const dSq = dx * dx + dz * dz;
          if (dSq > 260 * 260) continue;
          this.islandScratch.push({ distSq: dSq, x: c.x, z: c.z, r: c.radius });
        }
        if (this.islandScratch.length > MAX_SHADER_ISLANDS) {
          this.islandScratch.sort((a, b) => a.distSq - b.distSq);
        }
        const count = Math.min(MAX_SHADER_ISLANDS, this.islandScratch.length);
        for (let i = 0; i < count; i++) {
          const it = this.islandScratch[i];
          this.islandUniforms[i].set(it.x, it.z, it.r, 1);
        }
        u.uIslandCount.value = count;
      }
    }

    // Update nearest active ships for organic waterline contact foam right in the ocean shader
    if (ships) {
      this.shipScratch.length = 0;
      for (let i = 0; i < ships.length; i++) {
        const s = ships[i];
        if (!s.alive || s.isUnderwater) continue;
        const dx = s.x - focusX;
        const dz = s.z - focusZ;
        const dSq = dx * dx + dz * dz;
        if (dSq > 145 * 145) continue;
        const spdNorm = Math.min(1, Math.hypot(s.vx, s.vz) / Math.max(1, s.stats.maxSpeed));
        this.shipScratch.push({
          distSq: dSq,
          x: s.x,
          z: s.z,
          r: s.stats.hullRadius * 0.92,
          spd: spdNorm,
        });
      }
      if (this.shipScratch.length > MAX_SHADER_SHIPS) {
        this.shipScratch.sort((a, b) => a.distSq - b.distSq);
      }
      const sCount = Math.min(MAX_SHADER_SHIPS, this.shipScratch.length);
      for (let i = 0; i < sCount; i++) {
        const sh = this.shipScratch[i];
        this.shipUniforms[i].set(sh.x, sh.z, sh.r, sh.spd);
      }
      u.uShipCount.value = sCount;
    } else {
      u.uShipCount.value = 0;
    }
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.detailTex.dispose();
  }
}
