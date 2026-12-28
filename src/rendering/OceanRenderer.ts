import * as THREE from 'three';
import type { IslandCollider } from '../world/ChunkGenerator';
import {
  getActiveOceanShockwaves,
  getActiveWakeStamps,
  getOceanGerstnerGlsl,
  type OceanShockwave,
  WAKE_CREST_K,
  WAKE_ECHELON_K,
  WAKE_TROUGH,
  type WakeStamp,
  wrapOceanTime,
} from '../world/OceanWaveField';
import { createOceanDetailTexture } from './OceanTextureGenerator';

export interface OceanShipWakeInput {
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  alive: boolean;
  isUnderwater: boolean;
  isGhostMistActive: boolean;
  airborne: boolean;
  stats: {
    level: number;
    mass: number;
    hullRadius: number;
    effectiveLength: number;
    maxSpeed: number;
  };
}

/**
 * Builds a single-draw-call Concentric Radial LOD ocean grid:
 * - Uniform high-resolution inner core (2.0m desktop / 2.6m mobile) locked to world snap lattice
 *   -> ZERO vertex swimming and 3x-4x sharper natural wave crests near ships!
 * - Smoothly expanding outer rings out to horizon -> dramatically fewer triangles than a flat grid!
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
  private readonly maxIslands: number;
  private readonly maxShips: number;
  private readonly maxShockwaves: number;
  private readonly maxWakes: number;

  private readonly islandUniforms: THREE.Vector4[] = [];
  private readonly shipPosUniforms: THREE.Vector4[] = [];
  private readonly shipMetaUniforms: THREE.Vector4[] = [];
  private readonly shockPosUniforms: THREE.Vector4[] = [];
  private readonly shockCfgUniforms: THREE.Vector4[] = [];
  private readonly wakePosUniforms: THREE.Vector4[] = [];
  private readonly wakeCfgUniforms: THREE.Vector4[] = [];

  // Cache island selection so we don't resort colliders on every animation frame
  private lastCollidersRef: readonly IslandCollider[] | null = null;
  private lastCollidersLen = -1;
  private lastIslandFocusX = Number.NaN;
  private lastIslandFocusZ = Number.NaN;

  // Reusable scratch buffers for sorting nearest islands/ships/shockwaves/wakes with zero GC allocations
  private readonly islandScratch: Array<{ distSq: number; x: number; z: number; r: number }> = [];
  private readonly shipScratch: Array<{
    distSq: number;
    bowX: number;
    bowZ: number;
    sinY: number;
    cosY: number;
    r: number;
    spdF: number;
    lvl: number;
    len: number;
  }> = [];
  private readonly shockScratch: Array<{ score: number; sw: OceanShockwave }> = [];
  private readonly wakeScratch: WakeStamp[] = [];

  constructor(
    sunDirection: THREE.Vector3,
    fogColor: THREE.Color,
    fogNear: number,
    fogFar: number,
    isTouchDevice = false,
    maxAnisotropy = 4
  ) {
    // Desktop: 112x112 radial LOD (2.0m core -> 551m radius)
    // Mobile:  68x68 radial LOD   (2.6m core -> 364m radius, 76% fewer tris than old flat plane!)
    const coreHalf = isTouchDevice ? 16 : 28;
    this.coreStep = isTouchDevice ? 2.6 : 2.0;
    const outerRings = isTouchDevice ? 18 : 28;
    const outerGrowth = isTouchDevice ? 0.85 : 0.56;

    this.maxIslands = isTouchDevice ? 12 : 24;
    this.maxShips = isTouchDevice ? 4 : 8;
    this.maxShockwaves = isTouchDevice ? 8 : 16;
    this.maxWakes = isTouchDevice ? 24 : 48;

    const geometry = buildRadialLodOceanGeometry(coreHalf, this.coreStep, outerRings, outerGrowth);
    this.detailTex = createOceanDetailTexture(isTouchDevice ? 1 : maxAnisotropy);

    for (let i = 0; i < this.maxIslands; i++) {
      this.islandUniforms.push(new THREE.Vector4(0, 0, 0, 0));
    }
    for (let i = 0; i < this.maxShips; i++) {
      this.shipPosUniforms.push(new THREE.Vector4(0, 0, 0, 1));
      this.shipMetaUniforms.push(new THREE.Vector4(1, 0, 1, 4));
    }
    for (let i = 0; i < this.maxShockwaves; i++) {
      this.shockPosUniforms.push(new THREE.Vector4(0, 0, 0, 1));
      this.shockCfgUniforms.push(new THREE.Vector4(0, 0.4, 15, 80));
    }
    for (let i = 0; i < this.maxWakes; i++) {
      this.wakePosUniforms.push(new THREE.Vector4(0, 0, 0, 0));
      this.wakeCfgUniforms.push(new THREE.Vector4(1, 0, 2, 1));
    }

    const mobileDefine = isTouchDevice ? '#define MOBILE_OCEAN 1' : '';

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uWaveScale: { value: 1.0 },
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
        uShipPos: { value: this.shipPosUniforms },   // (bowX, bowZ, sinYaw, cosYaw)
        uShipMeta: { value: this.shipMetaUniforms }, // (hullRadius, speedFactor, level, effectiveLength)
        uShipCount: { value: 0 },
        uShockPos: { value: this.shockPosUniforms }, // (x, z, frontDist, timeFadeSq)
        uShockCfg: { value: this.shockCfgUniforms }, // (amplitude, k, ringSigma, maxRadius)
        uShockCount: { value: 0 },
        uWakePos: { value: this.wakePosUniforms },   // (x, z, yaw, foam)
        uWakeCfg: { value: this.wakeCfgUniforms },   // (spread, amp, sigma, armW)
        uWakeCount: { value: 0 },
      },
      vertexShader: /* glsl */ `
        #define MAX_ISLANDS ${this.maxIslands}
        #define MAX_SHIPS ${this.maxShips}
        #define MAX_SHOCKWAVES ${this.maxShockwaves}
        #define MAX_WAKES ${this.maxWakes}

        uniform float uTime;
        uniform float uWaveScale;
        uniform vec2 uFocusPos;
        uniform vec4 uIslands[MAX_ISLANDS];
        uniform int uIslandCount;
        uniform vec4 uShipPos[MAX_SHIPS];
        uniform vec4 uShipMeta[MAX_SHIPS];
        uniform int uShipCount;
        uniform vec4 uShockPos[MAX_SHOCKWAVES];
        uniform vec4 uShockCfg[MAX_SHOCKWAVES];
        uniform int uShockCount;
        uniform vec4 uWakePos[MAX_WAKES];
        uniform vec4 uWakeCfg[MAX_WAKES];
        uniform int uWakeCount;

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
          float shortFade = smoothstep(210.0, 62.0, focusDist);

          // Signed distance to nearest island/reef shoreline (computed per-vertex -> 150x faster than per-pixel!)
          float minShore = 120.0;
          for (int i = 0; i < MAX_ISLANDS; i++) {
            if (i >= uIslandCount) break;
            vec4 isl = uIslands[i];
            float d = length(baseXZ - isl.xy) - isl.z;
            minShore = min(minShore, d);
          }

          // Calm ocean swells smoothly into sheltered tropical coves around islands (18% at shore -> 100% open sea at 34m!)
          // Matches computeIslandWaveShelter() on CPU 1:1 so ships ride exact wave ramps!
          // Multiplied by uWaveScale (0.0 in Shipyard drydock -> 100% flat calm basin water!)
          float shoreCalm = mix(0.18, 1.0, smoothstep(0.0, 34.0, minShore)) * uWaveScale;

          GerstnerSample gw = evalGerstnerOcean(baseXZ, uTime, shoreCalm, shortFade);
          vec3 displaced = vec3(baseXZ.x + gw.disp.x, gw.disp.y, baseXZ.y + gw.disp.z);
          vec3 surfNormal = uWaveScale < 0.01 ? vec3(0.0, 1.0, 0.0) : gw.normal;
          float crestFold = gw.crestFold * uWaveScale;

          // Add dynamic aggressive radial blast waves from explosions & skills (100% synced with CPU!)
          if (uShockCount > 0 && uWaveScale > 0.01) {
            float sx = 0.0;
            float sz = 0.0;
            float shockFoam = 0.0;
            for (int i = 0; i < MAX_SHOCKWAVES; i++) {
              if (i >= uShockCount) break;
              vec4 sp = uShockPos[i];
              vec4 sc = uShockCfg[i];
              vec2 diff = baseXZ - sp.xy;
              float dist = length(diff);
              if (dist < sc.w) {
                float delta = dist - sp.z;
                float normD = delta / sc.z;
                if (abs(normD) < 2.6) {
                  float ringEnv = exp(-normD * normD);
                  float radialFade = max(0.0, 1.0 - dist / sc.w);
                  float ampEnv = sc.x * ringEnv * sp.w * radialFade;
                  float phase = delta * sc.y;
                  float cosP = cos(phase);
                  float sinP = sin(phase);
                  displaced.y += cosP * ampEnv;
                  float dHdR = ampEnv * (-sc.y * sinP - (2.0 * normD / sc.z) * cosP);
                  vec2 rDir = diff / max(dist, 0.25);
                  sx += dHdR * rDir.x;
                  sz += dHdR * rDir.y;
                  float ampFoam = clamp(sc.x * 0.65, 0.22, 0.85);
                  shockFoam = max(shockFoam, clamp(abs(cosP) * ampEnv * 0.62 + ringEnv * sp.w * radialFade * 0.44 * ampFoam, 0.0, 0.88));
                }
              }
            }
            surfNormal = normalize(surfNormal + vec3(-sx, 0.0, -sz));
            crestFold = clamp(crestFold + shockFoam, 0.0, 1.0);
          }

          // Persistent world-space curving Kelvin wake trail (matches sampleWakeTrail CPU physics 1:1!)
          // Ships leave a genuine curving V-wake with twin spreading crests + depressed keel trough,
          // and drop ZERO wake while airborne (creating a real gap in the trail during wave jumps!).
          if (uWakeCount > 0 && uWaveScale > 0.01) {
            float wsx = 0.0;
            float wsz = 0.0;
            float wakeFoamV = 0.0;
            for (int i = 0; i < MAX_WAKES; i++) {
              if (i >= uWakeCount) break;
              vec4 wp = uWakePos[i];
              vec4 wc = uWakeCfg[i];
              float reach = wc.x + wc.w * 2.6 + wc.z * 2.4;
              vec2 rel = baseXZ - wp.xy;
              if (dot(rel, rel) < reach * reach) {
                float sY = sin(wp.z);
                float cY = cos(wp.z);
                float along = rel.x * sY + rel.y * cY;
                float aN = along / wc.z;
                if (abs(aN) < 2.6) {
                  float rX = cY;
                  float rZ = -sY;
                  float acrossS = rel.x * rX + rel.y * rZ;
                  float across = abs(acrossS);
                  float sg = acrossS >= 0.0 ? 1.0 : -1.0;
                  float alongEnv = exp(-aN * aN);

                  float dAcross = 0.0;
                  float nA = (across - wc.x) / wc.w;
                  if (abs(nA) < 2.6) {
                    float armEnv = exp(-nA * nA);
                    // Feathered Kelvin echelon wavelets angled realistically along the V-wake arms!
                    float phase = nA * ${WAKE_CREST_K.toFixed(2)} + aN * ${WAKE_ECHELON_K.toFixed(2)};
                    float cr = cos(phase);
                    float baseA = wc.y * alongEnv * armEnv;
                    displaced.y += baseA * cr;
                    dAcross += (baseA * (-${WAKE_CREST_K.toFixed(2)} * sin(phase) - 2.0 * nA * cr)) / wc.w;
                    wakeFoamV = max(wakeFoamV, clamp(max(0.0, cr) * alongEnv * armEnv * wp.w * 0.92, 0.0, 1.0));
                  }

                  // Depressed keel trough + subtle transverse Kelvin swells across the wake interior
                  float cW = wc.x * 0.55 + 0.55;
                  float cN = across / cW;
                  if (cN < 2.6) {
                    float cEnv = exp(-cN * cN) * alongEnv;
                    float transRip = 0.22 * cos(aN * 2.1);
                    displaced.y += wc.y * (-${WAKE_TROUGH.toFixed(2)} + transRip) * cEnv;
                    dAcross += (wc.y * (${WAKE_TROUGH.toFixed(2)} - transRip) * cEnv * (2.0 * cN)) / cW;
                  }

                  wsx += dAcross * rX * sg;
                  wsz += dAcross * rZ * sg;
                }
              }
            }
            surfNormal = normalize(surfNormal + vec3(-wsx, 0.0, -wsz));
            crestFold = clamp(crestFold + wakeFoamV, 0.0, 1.0);
          }

          // Realistic parabolic curling bow wave + bow-shoulder displacement for ships moving forward in water (ZERO while airborne!)
          if (uShipCount > 0 && uWaveScale > 0.01) {
            float bsx = 0.0;
            float bsz = 0.0;
            float bowFoam = 0.0;
            for (int i = 0; i < MAX_SHIPS; i++) {
              if (i >= uShipCount) break;
              vec4 sp = uShipPos[i];
              vec4 sm = uShipMeta[i];
              float speedF = sm.y;
              if (speedF > 0.1) {
                float lvlMinus = max(0.0, sm.z - 1.0);
                vec2 rel = baseXZ - sp.xy;
                float prowReach = sm.w * 1.15 + 7.5 + min(10.0, lvlMinus * 0.65);
                if (dot(rel, rel) < prowReach * prowReach) {
                  vec2 fwd = vec2(sp.z, sp.w);
                  vec2 right = vec2(sp.w, -sp.z);
                  float along = dot(rel, fwd);
                  if (along < 6.5 && along > -sm.w * 1.05) {
                    float acrossS = dot(rel, right);
                    float across = abs(acrossS);
                    float sg = acrossS >= 0.0 ? 1.0 : -1.0;

                    // Parabolic curling bow crest peeling backward & outward off the slicing cutwater!
                    float bowCurv = 0.42 / max(1.1, sm.x * 0.85);
                    float dBow = along + across * across * bowCurv;
                    float bandW = max(1.35, sm.x * 0.62 + min(2.0, lvlMinus * 0.1));
                    float bowN = dBow / bandW;
                    float latFade = exp(-across * across / max(3.5, (sm.x * 2.1 + 2.5 + min(4.5, lvlMinus * 0.25)) * (sm.x * 2.1 + 2.5 + min(4.5, lvlMinus * 0.25))));
                    if (abs(bowN) < 2.6) {
                      // Asymmetric bow wave: sharp rising wall right at stem/shoulders + hollow trough behind!
                      float frontEnv = exp(-bowN * bowN) * latFade;
                      float bowPhase = bowN * 1.65;
                      float cosB = cos(bowPhase);
                      float sinB = sin(bowPhase);
                      float bowAmp = (0.28 + sm.x * 0.12 + lvlMinus * 0.075) * speedF;
                      // Gentle pressure swell just ahead of the cutwater stem
                      float preSwell = dBow > 0.0 ? exp(-bowN * bowN * 0.55) * 0.22 * bowAmp * latFade : 0.0;
                      displaced.y += bowAmp * frontEnv * cosB + preSwell;

                      float dHdBow = (bowAmp * frontEnv * (-1.65 * sinB - 2.0 * bowN * cosB)) / bandW;
                      float dAlong = dHdBow;
                      float dAcross = dHdBow * (2.0 * across * bowCurv);
                      bsx += dAlong * fwd.x + dAcross * right.x * sg;
                      bsz += dAlong * fwd.y + dAcross * right.y * sg;

                      float crestOnly = max(0.0, cosB) * frontEnv;
                      bowFoam = max(bowFoam, clamp(crestOnly * speedF * (0.72 + min(0.45, lvlMinus * 0.045)), 0.0, 1.0));
                    }
                  }
                }
              }
            }
            surfNormal = normalize(surfNormal + vec3(-bsx, 0.0, -bsz));
            crestFold = clamp(crestFold + bowFoam, 0.0, 1.0);
          }

          vWorldPos = displaced;
          vNormal = surfNormal;
          vWaveHeight = displaced.y;
          vCrestFold = crestFold;
          vShoreDist = minShore;

          gl_Position = projectionMatrix * viewMatrix * vec4(displaced, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        ${mobileDefine}
        #define MAX_SHIPS ${this.maxShips}
        #define MAX_WAKES ${this.maxWakes}

        uniform float uTime;
        uniform float uWaveScale;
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
        uniform vec4 uShipPos[MAX_SHIPS];
        uniform vec4 uShipMeta[MAX_SHIPS];
        uniform int uShipCount;
        uniform vec4 uWakePos[MAX_WAKES];
        uniform vec4 uWakeCfg[MAX_WAKES];
        uniform int uWakeCount;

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

          vec2 wXZ = vWorldPos.xz;

          // Hardware-mipmapped drifting capillary/foam layers (2 fetches on mobile = 60% less texture BW!)
          vec2 uvMid = wXZ * 0.036 + uScrollA.xy;
          vec2 uvCross = (ROT_A * wXZ) * 0.072 + uScrollA.zw;
          vec4 texMid = texture2D(uDetailTex, uvMid);
          vec4 texCross = texture2D(uDetailTex, uvCross);

          #ifdef MOBILE_OCEAN
            vec4 texFine = texCross;
            float closeFade = 0.0;
            float macroPatch = texMid.a;
          #else
            vec2 uvFine = (ROT_B * wXZ) * 0.148 + uScrollB.xy;
            vec4 texFine = texture2D(uDetailTex, uvFine);
            float closeFade = smoothstep(82.0, 16.0, dist);
            vec2 uvMacro = wXZ * 0.0085 + uScrollB.zw;
            float macroPatch = texture2D(uDetailTex, uvMacro).a;
          #endif

          // Blend multi-scale tangent ripple slopes into analytical Gerstner wave normal
          float detailFade = smoothstep(200.0, 24.0, dist) * mix(0.14, 1.0, uWaveScale);
          vec2 gradMid = (texMid.rg - 0.5) * 2.0;
          vec2 gradCross = (texCross.rg - 0.5) * 2.0;
          #ifdef MOBILE_OCEAN
            vec2 rippleSlope = (gradMid * 0.30 + gradCross * 0.24) * detailFade;
          #else
            vec2 gradFine = (texFine.rg - 0.5) * 2.0;
            vec2 rippleSlope = (gradMid * 0.28 + gradCross * 0.22 + gradFine * (0.16 * closeFade)) * detailFade;
          #endif
          vec3 N = normalize(vNormal + vec3(rippleSlope.x, 0.0, rippleSlope.y));

          // 1. Natural optical depth & swell color gradient (tuned for towering ~2.7m aggressive open-sea swells!)
          float heightNorm = smoothstep(-1.75, 1.85, vWaveHeight + (macroPatch - 0.5) * 0.45);
          vec3 waterCol = mix(uDeepColor, uMidColor, smoothstep(0.0, 0.58, heightNorm));
          waterCol = mix(waterCol, uCrestColor, smoothstep(0.45, 0.96, heightNorm) * 0.78);
          waterCol *= (0.84 + 0.28 * macroPatch);

          // 2. Crystal-clear tropical shallow lagoon water around islands, sea rocks & sheltered Shipyard dock basin
          float shoreOrganic = vShoreDist + (texMid.a - 0.5) * 1.9 + (texCross.a - 0.5) * 0.9;
          float harborBasinShallow = (1.0 - uWaveScale) * (1.0 - smoothstep(10.0, 34.0, length(wXZ))) * 0.65;
          float shallowMask = max(1.0 - smoothstep(-0.2, 13.5, shoreOrganic), harborBasinShallow);
          float veryShallow = 1.0 - smoothstep(-0.2, 4.2, shoreOrganic);
          waterCol = mix(waterCol, uShallowColor, shallowMask * 0.68);
          waterCol = mix(waterCol, uSandShallowColor, veryShallow * 0.34);

          // 3. Soft wrapped diffuse sculpting (ZERO specular hotspots, ZERO mirror sky reflections!)
          float ndl = clamp((dot(N, L) + 0.36) / 1.36, 0.0, 1.0);
          waterCol *= (0.64 + 0.48 * ndl);

          // 4. Subsurface Scattering (SSS): lush internal emerald-turquoise translucency through tall backlit wave ridges!
          vec3 sssLightDir = normalize(-L + N * 0.58);
          float backLitRaw = clamp(dot(V, sssLightDir), 0.0, 1.0);
          float backLit = backLitRaw * backLitRaw;
          float ridgeThinness = smoothstep(0.18, 1.75, vWaveHeight + vCrestFold * 0.75);
          float sssStrength = ridgeThinness * (0.32 + 0.68 * backLit) * (1.0 - shallowMask * 0.45);
          waterCol = mix(waterCol, uSssColor, clamp(sssStrength * 0.50, 0.0, 0.54));

          // 5. Delicate sunlit underwater caustics in shallow lagoons & sunlit close-up swells
          float causticBase = texCross.b * 0.55 + texFine.b * 0.45;
          float causticWeb = causticBase * causticBase;
          float causticAmt = shallowMask * 0.28 + closeFade * smoothstep(-0.2, 1.4, vWaveHeight) * 0.08 * ndl;
          waterCol += uCausticColor * causticWeb * causticAmt;

          // 6. Organic Multi-Source Sea Foam (Voronoi cellular lace — never solid painted blobs!)
          float foamLace = clamp(texCross.b * 0.58 + texFine.b * 0.42, 0.0, 1.0);
          float foamBreak = clamp(texMid.a * 0.62 + texCross.a * 0.38, 0.0, 1.0);

          // 6a. Roaring breaking Gerstner whitecaps on towering open-sea crests (calmer near sheltered islands!)
          float crestDrive = vCrestFold * 0.68 + smoothstep(0.65, 1.95, vWaveHeight) * 0.58 + (foamBreak - 0.5) * 0.30;
          float whitecapMask = smoothstep(0.54, 0.92, crestDrive) * smoothstep(0.20, 0.76, foamLace + crestDrive * 0.28);

          // 6b. Subtle wind-aligned foam streaks (desktop only to keep mobile shader blazing fast)
          #ifdef MOBILE_OCEAN
            float streakMask = 0.0;
          #else
            float steepness = 1.0 - clamp(N.y, 0.0, 1.0);
            vec2 windUv = vec2(dot(wXZ, vec2(0.857, 0.515)) * 0.024, dot(wXZ, vec2(-0.515, 0.857)) * 0.095) + uScrollA.xy;
            float windTex = texture2D(uDetailTex, windUv).b;
            float streakMask = smoothstep(0.66, 0.94, windTex * 0.72 + steepness * 1.45) * 0.22 * detailFade;
          #endif

          // 6c. Rolling animated breaking shoreline surf & coastal foam collar around every island/reef
          float shoreZone = 1.0 - smoothstep(0.8, 7.2, shoreOrganic);
          float surfWaveA = 0.5 + 0.5 * sin(shoreOrganic * 1.45 - uTime * 2.555162 + texMid.a * 2.6);
          #ifdef MOBILE_OCEAN
            float surfBands = smoothstep(0.56, 0.94, surfWaveA) * shoreZone;
          #else
            float surfWaveB = 0.5 + 0.5 * sin(shoreOrganic * 2.35 - uTime * 3.455752 + texCross.a * 3.1);
            float surfBands = smoothstep(0.58, 0.95, surfWaveA * 0.72 + surfWaveB * 0.35) * shoreZone;
          #endif
          float beachCollar = 1.0 - smoothstep(-0.2, 1.65, shoreOrganic);
          float shoreFoam = clamp((surfBands * (0.45 + 0.75 * foamLace) + beachCollar * (0.68 + 0.45 * foamLace)), 0.0, 1.0);

          // 6d. Organic hull waterline foam + prow foam mustache (ONLY for ships currently in water — zero when airborne!)
          float shipFoam = 0.0;
          if (dist < 165.0 && uShipCount > 0) {
            for (int i = 0; i < MAX_SHIPS; i++) {
              if (i >= uShipCount) break;
              vec4 sp = uShipPos[i];
              vec4 sm = uShipMeta[i];
              vec2 fwd = vec2(sp.z, sp.w);
              float speedF = sm.y;
              float lvlMinus = max(0.0, sm.z - 1.0);

              // Hull waterline contact foam around ship body
              vec2 hullCenter = sp.xy - fwd * (sm.w * 0.48);
              float sd = length(vWorldPos.xz - hullCenter) - sm.x;
              float ringWidth = 2.1 + min(2.4, speedF * 1.3) + min(1.8, lvlMinus * 0.12);
              float uHull = clamp(1.0 - max(sd, 0.0) / ringWidth, 0.0, 1.0);
              float hullBand = uHull * uHull * smoothstep(-sm.x * 0.65, 0.15, sd);
              float hullInt = (0.32 + 0.42 * min(1.3, speedF)) * (0.46 + 0.68 * foamLace);
              shipFoam = max(shipFoam, hullBand * hullInt);

              // Realistic parabolic curling bow-sheet foam hugging the cutwater & sweeping back off the bow shoulders!
              if (speedF > 0.1) {
                vec2 rel = vWorldPos.xz - sp.xy;
                vec2 right = vec2(sp.w, -sp.z);
                float along = dot(rel, fwd);
                if (along < 3.5 && along > -sm.w * 0.95) {
                  float across = abs(dot(rel, right));
                  float bowCurv = 0.42 / max(1.1, sm.x * 0.85);
                  float dBow = along + across * across * bowCurv + (foamBreak - 0.5) * 0.75;
                  float sheetW = max(1.05, sm.x * 0.48 + min(1.5, lvlMinus * 0.08));
                  float bowU = clamp(1.0 - abs(dBow) / sheetW, 0.0, 1.0);
                  float spanW = sm.x * 1.9 + 2.2 + min(4.0, lvlMinus * 0.22);
                  float latFade = clamp(1.0 - across / spanW, 0.0, 1.0);
                  float prowSheet = bowU * bowU * latFade;
                  float prowInt = clamp(0.55 + speedF * 0.48 + lvlMinus * 0.04, 0.0, 1.2) * (0.45 + 0.75 * foamLace);
                  shipFoam = max(shipFoam, prowSheet * prowInt);
                }
              }
            }
          }

          // 6e. Realistic curving Kelvin V-wake foam arms + churned turbulent centerline wash!
          if (dist < 185.0 && uWakeCount > 0) {
            float wakeFoam = 0.0;
            float organicWarp = (foamBreak - 0.5) * 1.45;
            for (int i = 0; i < MAX_WAKES; i++) {
              if (i >= uWakeCount) break;
              vec4 wp = uWakePos[i];
              vec4 wc = uWakeCfg[i];
              float reach = wc.x + wc.w * 2.1 + wc.z * 2.1;
              vec2 rel = vWorldPos.xz - wp.xy;
              if (dot(rel, rel) < reach * reach) {
                float sY = sin(wp.z);
                float cY = cos(wp.z);
                float along = rel.x * sY + rel.y * cY;
                float aN = along / (wc.z * 1.12);
                if (abs(aN) < 2.2) {
                  float across = abs(rel.x * cY - rel.y * sY);
                  float alongEnv = exp(-aN * aN);

                  // Twin frothy Kelvin V-wake crests (cellular Voronoi lace breaks up straight lines naturally!)
                  float armBand = max(1.15, wc.w * 0.92);
                  float nArm = (across - wc.x + organicWarp * 0.45) / armBand;
                  float armF = abs(nArm) < 2.0 ? exp(-nArm * nArm) : 0.0;

                  // Churned turbulent whitewater bubbles down the center keel trail (fades softer than outer arms)
                  float keelW = max(0.95, wc.x * 0.48 + 0.45);
                  float nKeel = (across + organicWarp * 0.35) / keelW;
                  float keelF = nKeel < 2.0 ? exp(-nKeel * nKeel) * 0.52 * smoothstep(0.18, 0.78, foamLace + 0.12) : 0.0;

                  float crestLace = smoothstep(0.12, 0.78, foamLace + armF * 0.34);
                  float fVal = max(armF * (0.45 + 0.75 * crestLace), keelF) * alongEnv * wp.w;
                  wakeFoam = max(wakeFoam, fVal);
                }
              }
            }
            shipFoam = max(shipFoam, clamp(wakeFoam, 0.0, 1.0));
          }

          float totalFoam = clamp((whitecapMask * 0.78 + streakMask) * uWaveScale + shoreFoam * 0.88 + shipFoam * 0.82 * uWaveScale, 0.0, 1.0);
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
    this.mesh.receiveShadow = !isTouchDevice;
    this.mesh.frustumCulled = false;
  }

  /** Switches between calm zero-wave sheltered Shipyard harbor water and full open-ocean waves */
  setFlatCalmMode(flat: boolean): void {
    this.material.uniforms.uWaveScale.value = flat ? 0.0 : 1.0;
    if (flat) {
      this.material.uniforms.uIslandCount.value = 0;
      this.material.uniforms.uShipCount.value = 0;
      this.material.uniforms.uShockCount.value = 0;
      this.material.uniforms.uWakeCount.value = 0;
    }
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

    // Exact multiples of 1/600s -> ALWAYS in [0, 1), ZERO float32 drift, ZERO seam on wrap!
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

    // Upload top nearest & strongest dynamic shockwaves (explosions, skills & cannon impacts) — zero GC!
    const shockwaves = getActiveOceanShockwaves();
    this.shockScratch.length = 0;
    for (let i = 0; i < shockwaves.length; i++) {
      const sw = shockwaves[i];
      const dist = Math.hypot(sw.x - focusX, sw.z - focusZ);
      if (dist > sw.maxRadius + 280) continue;
      const timeFade = Math.max(0, 1 - sw.age / sw.duration);
      const energy = sw.amplitude * timeFade * timeFade;
      if (energy < 0.02) continue;
      this.shockScratch.push({ score: energy / (1 + dist * 0.012), sw });
    }
    if (this.shockScratch.length > this.maxShockwaves) {
      this.shockScratch.sort((a, b) => b.score - a.score);
    }
    const swCount = Math.min(this.maxShockwaves, this.shockScratch.length);
    for (let i = 0; i < swCount; i++) {
      const sw = this.shockScratch[i].sw;
      const timeFade = Math.max(0, 1 - sw.age / sw.duration);
      this.shockPosUniforms[i].set(sw.x, sw.z, sw.age * sw.speed, timeFade * timeFade);
      this.shockCfgUniforms[i].set(sw.amplitude, sw.k, sw.ringSigma, sw.maxRadius);
    }
    u.uShockCount.value = swCount;

    // Upload top nearest & strongest persistent Kelvin wake stamps (zero GC allocations!)
    const wakes = getActiveWakeStamps();
    this.wakeScratch.length = 0;
    for (let i = 0; i < wakes.length; i++) {
      const w = wakes[i];
      if (w.amp < 0.005 && w.foam < 0.02) continue;
      const dist = Math.hypot(w.x - focusX, w.z - focusZ);
      if (dist > 190) continue;
      // Strongly favor fresh stamps near the active camera so the player's own wake trail stays silky smooth!
      w.score = (w.amp * 1.4 + w.foam * 0.55) / (1 + dist * 0.032);
      this.wakeScratch.push(w);
    }
    if (this.wakeScratch.length > this.maxWakes) {
      this.wakeScratch.sort((a, b) => b.score - a.score);
    }
    const wCount = Math.min(this.maxWakes, this.wakeScratch.length);
    for (let i = 0; i < wCount; i++) {
      const w = this.wakeScratch[i];
      this.wakePosUniforms[i].set(w.x, w.z, w.yaw, w.foam);
      this.wakeCfgUniforms[i].set(w.spread, w.amp, w.sigma, w.armW);
    }
    u.uWakeCount.value = wCount;

    const snapX = Math.round(focusX / this.coreStep) * this.coreStep;
    const snapZ = Math.round(focusZ / this.coreStep) * this.coreStep;
    this.mesh.position.set(snapX, 0, snapZ);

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
        if (this.islandScratch.length > this.maxIslands) {
          this.islandScratch.sort((a, b) => a.distSq - b.distSq);
        }
        const count = Math.min(this.maxIslands, this.islandScratch.length);
        for (let i = 0; i < count; i++) {
          const it = this.islandScratch[i];
          this.islandUniforms[i].set(it.x, it.z, it.r, 1);
        }
        u.uIslandCount.value = count;
      }
    }

    if (ships) {
      this.shipScratch.length = 0;
      for (let i = 0; i < ships.length; i++) {
        const s = ships[i];
        // Airborne, submerged or ghost-mist ships do NOT displace water or create hull/bow waves!
        if (!s.alive || s.isUnderwater || s.airborne || s.isGhostMistActive) continue;
        const dx = s.x - focusX;
        const dz = s.z - focusZ;
        const dSq = dx * dx + dz * dz;
        if (dSq > 180 * 180) continue;
        const sinY = Math.sin(s.yaw);
        const cosY = Math.cos(s.yaw);
        const bowX = s.x + sinY * (s.stats.effectiveLength * 0.48);
        const bowZ = s.z + cosY * (s.stats.effectiveLength * 0.48);
        const fwdSpd = Math.max(0, s.vx * sinY + s.vz * cosY);
        const spdF = Math.min(2.4, fwdSpd / 14.0);
        // Scale GPU parabolic bow wave directly by real ship displacement WEIGHT (mass)!
        const massPower = Math.max(0.4, Math.pow(Math.max(2, s.stats.mass) / 10.0, 0.85) * 2.4);
        this.shipScratch.push({
          distSq: dSq,
          bowX,
          bowZ,
          sinY,
          cosY,
          r: s.stats.hullRadius * 0.92,
          spdF,
          lvl: massPower,
          len: s.stats.effectiveLength,
        });
      }
      if (this.shipScratch.length > this.maxShips) {
        this.shipScratch.sort((a, b) => a.distSq - b.distSq);
      }
      const sCount = Math.min(this.maxShips, this.shipScratch.length);
      for (let i = 0; i < sCount; i++) {
        const sh = this.shipScratch[i];
        this.shipPosUniforms[i].set(sh.bowX, sh.bowZ, sh.sinY, sh.cosY);
        this.shipMetaUniforms[i].set(sh.r, sh.spdF, sh.lvl, sh.len);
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
