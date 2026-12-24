import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import type { SupplyDrop } from '../simulation/LootSystem';
import type { ShipEntity } from '../simulation/ShipEntity';
import type { IslandCollider } from './ChunkGenerator';
import { getOceanGlslWaves, getWaveHeight } from './OceanWaveField';

export interface WhirlpoolHazard {
  id: number;
  x: number;
  z: number;
  pullRadius: number;
  damageRadius: number;
  spinDir: -1 | 1; // +1 CCW, -1 CW
  age: number;
  lifetime: number;
  intensity: number; // 0..1 smooth fade-in / fade-out
}

interface WhirlpoolInstance extends WhirlpoolHazard {
  group: THREE.Group;
  vortexMat: THREE.ShaderMaterial;
  sprayGroup: THREE.Group;
  damageTimers: Map<number, number>;
}

let nextWhirlpoolId = 1;

const MAX_WHIRLPOOLS = 4;
const FORM_DURATION = 3.0;
const FADE_DURATION = 3.5;
const DAMAGE_TICK_INTERVAL = 0.42;

export class WhirlpoolSystem {
  private readonly root = new THREE.Group();
  private readonly instances: WhirlpoolInstance[] = [];
  private readonly discGeom: THREE.PlaneGeometry;
  private readonly sprayCubeGeom = new THREE.BoxGeometry(0.45, 0.22, 0.45);
  private readonly sprayMat = new THREE.MeshBasicMaterial({
    color: 0xeafaff,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
  });
  private spawnTimer = 0;

  constructor(
    scene: THREE.Scene,
    private events: EventBus
  ) {
    // Subdivided plane so vertex shader conforms smoothly to live ocean waves without clipping
    this.discGeom = new THREE.PlaneGeometry(2, 2, 24, 24);
    this.discGeom.rotateX(-Math.PI / 2);
    scene.add(this.root);
  }

  get activeHazards(): readonly WhirlpoolHazard[] {
    return this.instances;
  }

  spawnInitialWhirlpools(centerX: number, centerZ: number, colliders: IslandCollider[]): void {
    // Spawn 1 visible nearby whirlpool (~88m away) + 2 further out across the map
    this.trySpawnWhirlpool(centerX, centerZ, 78, 112, colliders);
    this.trySpawnWhirlpool(centerX, centerZ, 115, 185, colliders);
    this.trySpawnWhirlpool(centerX, centerZ, 125, 205, colliders);
  }

  private createVortexMaterial(spinDir: -1 | 1): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
        uSpinDir: { value: spinDir },
        uDangerRatio: { value: 0.32 },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uIntensity;
        varying vec2 vLocalUv;

        ${getOceanGlslWaves()}

        void main() {
          vLocalUv = position.xz; // -1..+1 across radius
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          float r = length(vLocalUv);
          // Ride right above the ocean wave surface, with a subtle foaming outer lip
          float h = calcWaveHeight(worldPos.xz, uTime);
          float rimLift = smoothstep(0.18, 0.62, r) * (1.0 - smoothstep(0.62, 1.0, r)) * 0.28 * uIntensity;
          worldPos.y = h + 0.16 + rimLift;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uIntensity;
        uniform float uSpinDir;
        uniform float uDangerRatio;
        varying vec2 vLocalUv;

        void main() {
          float r = length(vLocalUv);
          if (r > 1.0) discard;

          float angle = atan(vLocalUv.y, vLocalUv.x);
          // Logarithmic swirling arms accelerating dramatically toward the abyssal center
          float twist = uSpinDir * (7.5 / (r + 0.26) - uTime * 3.6);
          float spiralA = sin(angle * 4.0 + twist);
          float spiralB = sin(angle * 7.0 + twist * 1.35 + uTime * 1.4);

          // Matte stylized vortex palette (abyssal core -> deep navy -> turbulent turquoise -> white foam)
          vec3 abyssCol = vec3(0.015, 0.08, 0.16);
          vec3 midCol = vec3(0.03, 0.28, 0.44);
          vec3 outerCol = vec3(0.09, 0.56, 0.72);
          vec3 foamCol = vec3(0.92, 0.99, 1.0);

          float coreMask = 1.0 - smoothstep(0.06, uDangerRatio * 1.15, r);
          vec3 col = mix(outerCol, midCol, 1.0 - smoothstep(0.18, 0.88, r));
          col = mix(col, abyssCol, coreMask * 0.96);

          // Crisp swirling foam bands spiraling into the center
          float armFoam = smoothstep(0.32, 0.84, spiralA * 0.65 + spiralB * 0.35);
          float ringFade = smoothstep(0.08, 0.22, r) * (1.0 - smoothstep(0.72, 0.98, r));
          col = mix(col, foamCol, armFoam * ringFade * 0.85);

          // Inner danger rim highlight (subtle eerie cyan/white foaming lip around damage throat)
          float dangerLip = exp(-pow((r - uDangerRatio) / 0.055, 2.0));
          col = mix(col, vec3(0.75, 0.98, 1.0), dangerLip * 0.65);

          // Smooth outer radial fade into the ocean
          float alpha = (1.0 - smoothstep(0.58, 1.0, r)) * (0.62 + 0.38 * coreMask + armFoam * 0.25);
          alpha = clamp(alpha, 0.0, 0.94) * uIntensity;

          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
  }

  private trySpawnWhirlpool(
    centerX: number,
    centerZ: number,
    minDist: number,
    maxDist: number,
    colliders: IslandCollider[]
  ): boolean {
    const pullRadius = 25 + Math.random() * 10; // 25..35m pull reach
    const damageRadius = pullRadius * 0.31; // ~8..11m lethal inner throat

    for (let attempt = 0; attempt < 10; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = minDist + Math.random() * (maxDist - minDist);
      const x = centerX + Math.sin(angle) * dist;
      const z = centerZ + Math.cos(angle) * dist;

      // Stay well clear of islands and rocks
      let blocked = false;
      for (let i = 0; i < colliders.length; i++) {
        const c = colliders[i];
        const minClear = c.radius + pullRadius + 10;
        if ((x - c.x) * (x - c.x) + (z - c.z) * (z - c.z) < minClear * minClear) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      // Stay well spaced from other whirlpools
      let overlaps = false;
      for (let i = 0; i < this.instances.length; i++) {
        const o = this.instances[i];
        const minGap = o.pullRadius + pullRadius + 30;
        if ((x - o.x) * (x - o.x) + (z - o.z) * (z - o.z) < minGap * minGap) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;

      const spinDir: -1 | 1 = Math.random() < 0.5 ? 1 : -1;
      const group = new THREE.Group();
      group.position.set(x, 0, z);

      const vortexMat = this.createVortexMaterial(spinDir);
      vortexMat.uniforms.uDangerRatio.value = damageRadius / pullRadius;
      const discMesh = new THREE.Mesh(this.discGeom, vortexMat);
      discMesh.scale.set(pullRadius, 1, pullRadius);
      discMesh.renderOrder = 2;
      group.add(discMesh);

      // Orbiting voxel spray/foam chunks around the swirling rim
      const sprayGroup = new THREE.Group();
      const chunkCount = 14;
      for (let k = 0; k < chunkCount; k++) {
        const a = (k / chunkCount) * Math.PI * 2;
        const rFrac = 0.34 + (k % 3) * 0.19;
        const cube = new THREE.Mesh(this.sprayCubeGeom, this.sprayMat);
        cube.position.set(Math.cos(a) * pullRadius * rFrac, 0.35, Math.sin(a) * pullRadius * rFrac);
        cube.rotation.y = -a;
        cube.scale.setScalar(0.8 + (k % 3) * 0.45);
        sprayGroup.add(cube);
      }
      group.add(sprayGroup);

      this.root.add(group);

      this.instances.push({
        id: nextWhirlpoolId++,
        x,
        z,
        pullRadius,
        damageRadius,
        spinDir,
        age: 0,
        lifetime: 30 + Math.random() * 18,
        intensity: 0,
        group,
        vortexMat,
        sprayGroup,
        damageTimers: new Map(),
      });
      return true;
    }

    return false;
  }

  update(
    dt: number,
    time: number,
    ships: ShipEntity[],
    drops: SupplyDrop[],
    focusX: number,
    focusZ: number,
    colliders: IslandCollider[],
    onShipKilled: (victim: ShipEntity, killerId: number) => void
  ): void {
    // 1. Spawn random whirlpools across open water up to target cap
    this.spawnTimer -= dt;
    if (this.instances.length < MAX_WHIRLPOOLS && this.spawnTimer <= 0) {
      this.trySpawnWhirlpool(focusX, focusZ, 82, 200, colliders);
      this.spawnTimer = 2.4;
    }

    // 2. Advance whirlpool lifecycles, visuals, pull forces, and core damage
    for (let i = this.instances.length - 1; i >= 0; i--) {
      const w = this.instances[i];
      w.age += dt;

      const distToFocus = Math.hypot(w.x - focusX, w.z - focusZ);
      if (w.age >= w.lifetime || distToFocus > 275) {
        this.removeAt(i);
        continue;
      }

      // Smooth fade-in and fade-out envelope
      if (w.age < FORM_DURATION) {
        w.intensity = w.age / FORM_DURATION;
      } else if (w.age > w.lifetime - FADE_DURATION) {
        w.intensity = Math.max(0, (w.lifetime - w.age) / FADE_DURATION);
      } else {
        w.intensity = 1;
      }

      // Update shader uniforms & orbiting voxel foam spray
      w.vortexMat.uniforms.uTime.value = time;
      w.vortexMat.uniforms.uIntensity.value = w.intensity;
      w.group.scale.setScalar(0.35 + 0.65 * w.intensity);

      const waveY = getWaveHeight(w.x, w.z, time);
      w.sprayGroup.position.y = waveY;
      w.sprayGroup.rotation.y += dt * 1.9 * -w.spinDir * w.intensity;
      w.sprayGroup.visible = w.intensity > 0.2;

      if (w.intensity < 0.25) continue;

      // Decay per-ship damage tick timers
      for (const [shipId, t] of w.damageTimers) {
        if (t <= dt) w.damageTimers.delete(shipId);
        else w.damageTimers.set(shipId, t - dt);
      }

      // 3. Apply inward suction + vortex swirl + inner-core crushing damage to locally simulated ships!
      for (let s = 0; s < ships.length; s++) {
        const ship = ships[s];
        if (!ship.alive || ship.isRemoteControlled) continue;

        const dx = w.x - ship.x;
        const dz = w.z - ship.z;
        const dist = Math.hypot(dx, dz);
        if (dist >= w.pullRadius) continue;

        const invDist = dist > 0.01 ? 1 / dist : 0;
        const toCenterX = dx * invDist;
        const toCenterZ = dz * invDist;

        // Tangential swirl vector matching visual vortex spiral rotation
        const tanX = toCenterZ * w.spinDir;
        const tanZ = -toCenterX * w.spinDir;

        const proximity = 1 - dist / w.pullRadius; // 0 at outer rim -> 1 at center
        // Larger ships resist slightly better, but all ships strongly feel the pull!
        const massResist = 1 / Math.pow(Math.max(0.75, ship.stats.mass), 0.22);
        const pullStrength = (9.5 + Math.pow(proximity, 1.45) * 26.0) * w.intensity * massResist;
        const swirlStrength = (5.0 + proximity * 14.0) * w.intensity * massResist;

        // Untouchable ships (Dutchman underwater dash or Phantom Mist) glide past the pull!
        const forceScale = ship.isUntouchable ? 0.15 : 1.0;
        ship.vx += (toCenterX * pullStrength + tanX * swirlStrength) * forceScale * dt;
        ship.vz += (toCenterZ * pullStrength + tanZ * swirlStrength) * forceScale * dt;

        // Turbulent yaw & roll rock inside the maelstrom
        if (!ship.isUntouchable) {
          ship.yaw -= w.spinDir * proximity * 0.55 * w.intensity * dt;
          ship.roll += Math.sin(time * 9 + ship.id) * proximity * 0.08;
        }

        // Inner vortex core damage for ships that get too close!
        const effectiveDamageR = w.damageRadius + ship.stats.hullRadius * 0.45;
        if (dist < effectiveDamageR && !ship.isUntouchable && !w.damageTimers.has(ship.id)) {
          w.damageTimers.set(ship.id, DAMAGE_TICK_INTERVAL);

          const coreDepth = 1 - dist / effectiveDamageR; // 0 at edge of throat -> 1 dead center
          const dmg = Math.round((12 + coreDepth * 16) * (1 + (ship.stats.tier - 1) * 0.25));
          const killed = ship.applyDamage(dmg);

          this.events.emit('ship:hit', {
            shipId: ship.id,
            x: ship.x,
            y: ship.y + 1.1,
            z: ship.z,
            damage: dmg,
            isPlayer: ship.isPlayer,
          });
          this.events.emit('water:splash', {
            x: ship.x,
            z: ship.z,
            scale: 1.15,
          });

          if (killed) {
            onShipKilled(ship, -1);
          }
        }
      }

      // 4. Gently swirl loose supply crates around the whirlpool's rim (risk/reward treasure!)
      for (let dIdx = 0; dIdx < drops.length; dIdx++) {
        const drop = drops[dIdx];
        const dx = w.x - drop.x;
        const dz = w.z - drop.z;
        const dist = Math.hypot(dx, dz);
        if (dist >= w.pullRadius || dist < 0.2) continue;

        const nx = dx / dist;
        const nz = dz / dist;
        const tanX = nz * w.spinDir;
        const tanZ = -nx * w.spinDir;
        const pull = dist > w.damageRadius * 0.9 ? 5.5 : -2.0; // Orbit around the throat edge
        drop.vx += (nx * pull + tanX * 8.5) * w.intensity * dt;
        drop.vz += (nz * pull + tanZ * 8.5) * w.intensity * dt;
      }
    }
  }

  clearAll(): void {
    while (this.instances.length > 0) {
      this.removeAt(this.instances.length - 1);
    }
    this.spawnTimer = 0;
  }

  private removeAt(idx: number): void {
    const w = this.instances[idx];
    this.root.remove(w.group);
    w.vortexMat.dispose();
    this.instances.splice(idx, 1);
  }
}
