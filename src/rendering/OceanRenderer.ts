import * as THREE from 'three';
import { WORLD_CONFIG } from '../config/worldConfig';
import { getOceanGlslWaves } from '../world/OceanWaveField';

export class OceanRenderer {
  public readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly cellStep: number;

  constructor(sunDirection: THREE.Vector3, fogColor: THREE.Color, fogNear: number, fogFar: number) {
    const size = WORLD_CONFIG.oceanSize;
    const segs = WORLD_CONFIG.oceanSegments;
    this.cellStep = size / segs;

    const geometry = new THREE.PlaneGeometry(size, size, segs, segs);
    geometry.rotateX(-Math.PI / 2);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: sunDirection.clone().normalize() },
        uDeepColor: { value: new THREE.Color(0x08426a) },
        uMidColor: { value: new THREE.Color(0x107da8) },
        uCrestColor: { value: new THREE.Color(0x3fd3db) },
        uFoamColor: { value: new THREE.Color(0xf2fcff) },
        uFogColor: { value: fogColor.clone() },
        uFogNear: { value: fogNear },
        uFogFar: { value: fogFar },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec3 vWorldPos;
        varying float vWaveHeight;
        varying vec3 vNormal;

        ${getOceanGlslWaves()}

        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          float h = calcWaveHeight(worldPos.xz, uTime);
          worldPos.y += h;
          vWorldPos = worldPos.xyz;
          vWaveHeight = h;
          vNormal = calcWaveNormal(worldPos.xz, uTime);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uDeepColor;
        uniform vec3 uMidColor;
        uniform vec3 uCrestColor;
        uniform vec3 uFoamColor;
        uniform vec3 uFogColor;
        uniform float uFogNear;
        uniform float uFogFar;

        varying vec3 vWorldPos;
        varying float vWaveHeight;
        varying vec3 vNormal;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float valueNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        void main() {
          vec3 N = normalize(vNormal);
          vec3 L = normalize(uSunDir);

          // Animated dual-layer wave foam pattern (matte, no water reflections/glare)
          vec2 flowA = vWorldPos.xz * 0.22 + vec2(uTime * 0.45, uTime * 0.28);
          vec2 flowB = vWorldPos.xz * 0.36 + vec2(-uTime * 0.32, uTime * 0.52);
          float rippleA = valueNoise(flowA);
          float rippleB = valueNoise(flowB);

          // Voxel-inspired quantized water texture
          vec2 cell = floor((vWorldPos.xz + vec2(uTime * 0.7, -uTime * 0.42)) * 0.38);
          float tileNoise = hash21(cell) * 0.08;

          // Clean matte depth color gradient from trough to wave crest
          float heightFactor = smoothstep(-0.95, 1.05, vWaveHeight + tileNoise);
          vec3 baseCol = mix(uDeepColor, uMidColor, smoothstep(0.0, 0.65, heightFactor));
          baseCol = mix(baseCol, uCrestColor, smoothstep(0.55, 0.96, heightFactor) * 0.68);

          // Soft diffuse shading only (zero specular, zero Fresnel, zero view glare)
          float ndl = max(dot(N, L), 0.0);
          baseCol *= (0.78 + 0.26 * ndl);

          // Crisp rolling wave-crest whitecaps + foam streaks on steep slopes
          float slopeSteep = 1.0 - clamp(N.y, 0.0, 1.0);
          float crestFoam = smoothstep(0.58, 0.88, vWaveHeight + (rippleA - 0.5) * 0.35);
          float streakFoam = smoothstep(0.68, 0.9, rippleA * 0.6 + rippleB * 0.5 + slopeSteep * 1.4);
          float foamMask = clamp(crestFoam * 0.82 + streakFoam * 0.32, 0.0, 1.0);
          baseCol = mix(baseCol, uFoamColor, foamMask * 0.78);

          // Linear distance fog matching Three.js scene fog
          float dist = length(cameraPosition - vWorldPos);
          float fogFactor = smoothstep(uFogNear, uFogFar, dist);
          vec3 finalCol = mix(baseCol, uFogColor, fogFactor);

          gl_FragColor = vec4(finalCol, 1.0);
        }
      `,
    });

    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  update(time: number, focusX: number, focusZ: number): void {
    this.material.uniforms.uTime.value = time;
    const snapX = Math.round(focusX / this.cellStep) * this.cellStep;
    const snapZ = Math.round(focusZ / this.cellStep) * this.cellStep;
    this.mesh.position.set(snapX, 0, snapZ);
  }
}
