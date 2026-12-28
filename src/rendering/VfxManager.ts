import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import type { Projectile } from '../simulation/CombatSystem';
import type {
  ActiveMortarShell,
  GreekFireZone,
  ThrownGreekFireBarrel,
} from '../simulation/SkillSystem';
import type { ShipEntity } from '../simulation/ShipEntity';
import { getWaveHeight } from '../world/OceanWaveField';

type ParticleBehavior = 'smoke' | 'flash' | 'ember' | 'debris' | 'foam';

interface VoxelParticle {
  active: boolean;
  behavior: ParticleBehavior;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  drag: number;
  gravity: number;
  age: number;
  maxAge: number;
  baseSize: number;
  rotSpeed: number;
  color: THREE.Color;
}

interface ExpandingRing {
  active: boolean;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  age: number;
  maxAge: number;
  startRadius: number;
  endRadius: number;
  followWave: boolean;
  baseOpacity: number;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
}

const DESKTOP_MAX_PARTICLES = 1200;
const MOBILE_MAX_PARTICLES = 360;
const DESKTOP_MAX_RINGS = 72;
const MOBILE_MAX_RINGS = 24;
const DESKTOP_MAX_THROWN_BLOCKS = 84;
const MOBILE_MAX_THROWN_BLOCKS = 36;

interface ThrownVoxelBlock {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  rvx: number;
  rvy: number;
  rvz: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  age: number;
  maxAge: number;
  splashed: boolean;
}

export class VfxManager {
  private particles: VoxelParticle[] = [];
  private rings: ExpandingRing[] = [];
  private thrownBlocks: ThrownVoxelBlock[] = [];
  private thrownInstanced: THREE.InstancedMesh;
  private thrownColorDirty = false;
  private thrownNextSlot = 0;
  private instanced: THREE.InstancedMesh;
  private ringGroup = new THREE.Group();
  private dummy = new THREE.Object3D();
  private readonly isTouchDevice: boolean;
  private colorDirty = false;
  private wakeAccumulator = 0;
  private trailAccumulator = 0;
  private dutchmanFxAccumulator = 0;
  private fireAccumulator = 0;
  private damageFxAccumulator = 0;
  private mistFxAccumulator = 0;
  private greekFxAccumulator = 0;
  private upVec = new THREE.Vector3(0, 1, 0);
  private tmpNorm = new THREE.Vector3();

  constructor(scene: THREE.Scene, events: EventBus, isTouchDevice = false) {
    this.isTouchDevice = isTouchDevice;
    const maxParticles = isTouchDevice ? MOBILE_MAX_PARTICLES : DESKTOP_MAX_PARTICLES;
    const maxRings = isTouchDevice ? MOBILE_MAX_RINGS : DESKTOP_MAX_RINGS;

    const geom = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.04,
    });
    this.instanced = new THREE.InstancedMesh(geom, mat, maxParticles);
    this.instanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.instanced.frustumCulled = false;
    this.instanced.count = 0;

    for (let i = 0; i < maxParticles; i++) {
      this.particles.push({
        active: false,
        behavior: 'debris',
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        drag: 0,
        gravity: 9,
        age: 0,
        maxAge: 1,
        baseSize: 0.2,
        rotSpeed: 0,
        color: new THREE.Color(0xffffff),
      });
      this.dummy.position.set(0, -100, 0);
      this.dummy.scale.setScalar(0.001);
      this.dummy.updateMatrix();
      this.instanced.setMatrixAt(i, this.dummy.matrix);
      this.instanced.setColorAt(i, new THREE.Color(0xffffff));
    }
    this.instanced.instanceMatrix.needsUpdate = true;
    if (this.instanced.instanceColor) this.instanced.instanceColor.needsUpdate = true;
    scene.add(this.instanced);

    // Dedicated single-draw-call InstancedMesh pool for FULL-SIZE 3D THROWN BLOCKS flying off ships on hit!
    const maxThrown = isTouchDevice ? MOBILE_MAX_THROWN_BLOCKS : DESKTOP_MAX_THROWN_BLOCKS;
    const blockGeom = new THREE.BoxGeometry(1.18, 1.12, 1.18);
    const blockMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.12,
    });
    this.thrownInstanced = new THREE.InstancedMesh(blockGeom, blockMat, maxThrown);
    this.thrownInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.thrownInstanced.frustumCulled = false;
    this.thrownInstanced.castShadow = !isTouchDevice;
    this.thrownInstanced.count = 0;
    for (let i = 0; i < maxThrown; i++) {
      this.thrownBlocks.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        rvx: 0,
        rvy: 0,
        rvz: 0,
        scaleX: 1,
        scaleY: 1,
        scaleZ: 1,
        age: 0,
        maxAge: 2.2,
        splashed: false,
      });
      this.dummy.position.set(0, -100, 0);
      this.dummy.scale.setScalar(0.001);
      this.dummy.updateMatrix();
      this.thrownInstanced.setMatrixAt(i, this.dummy.matrix);
      this.thrownInstanced.setColorAt(i, new THREE.Color(0x8f5c38));
    }
    this.thrownInstanced.instanceMatrix.needsUpdate = true;
    if (this.thrownInstanced.instanceColor) this.thrownInstanced.instanceColor.needsUpdate = true;
    scene.add(this.thrownInstanced);

    // Pooled expanding rings for ocean ripples, splash waves, and cannon muzzle shockwaves
    const ringGeom = new THREE.RingGeometry(0.76, 1.0, isTouchDevice ? 16 : 24);
    ringGeom.rotateX(-Math.PI / 2);
    for (let i = 0; i < maxRings; i++) {
      const rMat = new THREE.MeshBasicMaterial({
        color: 0xeafaff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(ringGeom, rMat);
      mesh.visible = false;
      this.ringGroup.add(mesh);
      this.rings.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        nx: 0,
        ny: 1,
        nz: 0,
        age: 0,
        maxAge: 1,
        startRadius: 0.5,
        endRadius: 3,
        followWave: true,
        baseOpacity: 0.6,
        mesh,
        mat: rMat,
      });
    }
    scene.add(this.ringGroup);

    // 1. Rich layered cannon firing blast: muzzle flash + billowing gunpowder smoke + sparks + shockwave ring
    events.on('cannon:fired', (e) => {
      const fx = Math.sin(e.yaw);
      const fz = Math.cos(e.yaw);
      const blastScale = Math.min(2.1, 0.75 + e.scale * 0.35 + e.projectileRadius * 0.7);

      // Hot muzzle flash core
      this.burst(e.x + fx * 0.25, e.y, e.z + fz * 0.25, 4, {
        behavior: 'flash',
        colors: [0xfffde7, 0xffd54f, 0xff8f00],
        speed: 3.5 * blastScale,
        dirX: fx * 4.5,
        dirZ: fz * 4.5,
        upSpeed: 1.2,
        drag: 5.5,
        gravity: 0,
        size: 0.34 * blastScale,
        maxAge: 0.16,
      });

      // Billowing expanding black-powder smoke cloud (lingers and rises like real naval cannon smoke!)
      this.burst(e.x + fx * 0.45, e.y + 0.05, e.z + fz * 0.45, 13, {
        behavior: 'smoke',
        colors: [0xf5f7fa, 0xd8dfe6, 0xb0bec5, 0x90a4ae],
        speed: 4.2 * blastScale,
        dirX: fx * (6.2 * blastScale),
        dirZ: fz * (6.2 * blastScale),
        upSpeed: 2.8,
        drag: 2.35,
        gravity: -1.15, // Rises gently
        size: 0.32 * blastScale,
        maxAge: 1.45,
      });

      // Fast glowing embers/sparks
      this.burst(e.x + fx * 0.3, e.y, e.z + fz * 0.3, 6, {
        behavior: 'ember',
        colors: [0xffeb3b, 0xff9800, 0xff5722],
        speed: 8.5 * blastScale,
        dirX: fx * 11,
        dirZ: fz * 11,
        upSpeed: 3.5,
        drag: 1.8,
        gravity: 9.5,
        size: 0.14 * blastScale,
        maxAge: 0.42,
      });

      // Expanding smoke shockwave ring perpendicular to cannon barrel
      this.spawnRing({
        x: e.x + fx * 0.55,
        y: e.y,
        z: e.z + fz * 0.55,
        nx: fx,
        ny: 0.05,
        nz: fz,
        startRadius: 0.25 * blastScale,
        endRadius: 1.75 * blastScale,
        maxAge: 0.32,
        colorHex: 0xffe0b2,
        opacity: 0.62,
        followWave: false,
      });
    });

    // 2. Hull hit: wood splinters + dark impact smoke puff
    events.on('ship:hit', (e) => {
      this.burst(e.x, e.y, e.z, 12, {
        behavior: 'debris',
        colors: [0x8d5a34, 0x6d4c41, 0xffb74d],
        speed: 9.5,
        upSpeed: 6.5,
        drag: 0.6,
        gravity: 16,
        size: 0.3,
        maxAge: 0.72,
      });
      this.burst(e.x, e.y + 0.3, e.z, 7, {
        behavior: 'smoke',
        colors: [0x546e7a, 0x78909c, 0xcfd8dc],
        speed: 3.4,
        upSpeed: 3.2,
        drag: 2.0,
        gravity: -1.3,
        size: 0.34,
        maxAge: 1.15,
      });
    });

    // 2b. Robocraft / Crossout Block Destroyed / Detached: LAUNCHES REAL FULL-SIZE 3D TUMBLING VOXEL BLOCKS!
    events.on('block:destroyed', (e) => {
      const hex = Number.parseInt(e.colorHex.replace('#', ''), 16) || 0x8f5c38;
      // Launch actual full-sized 3D block flying outward & spinning through the air!
      this.spawnThrownBlock(e.x, e.y, e.z, hex, e.detached, e.partId.includes('helm'));

      this.burst(e.x, e.y, e.z, e.detached ? 5 : 8, {
        behavior: 'debris',
        colors: [hex, hex, 0x5d4037, 0xffab40],
        speed: e.detached ? 8.5 : 12.0,
        upSpeed: e.detached ? 7.5 : 10.2,
        drag: 0.36,
        gravity: 17.5,
        size: e.detached ? 0.44 : 0.38,
        maxAge: 1.05,
      });
      this.burst(e.x, e.y + 0.25, e.z, 4, {
        behavior: 'smoke',
        colors: [0x455a64, 0x78909c, 0xff8f00],
        speed: 3.6,
        upSpeed: 3.4,
        drag: 1.8,
        gravity: -1.1,
        size: 0.42,
        maxAge: 0.9,
      });
    });

    // 2c. Crew Block Repair / Reconstruction Animation: emerald-gold carpentry sparks + restoration ring!
    events.on('block:repaired', (e) => {
      if (e.rebuilt) {
        // Golden carpentry hammer sparks + bright emerald restoration motes
        this.burst(e.x, e.y + 0.15, e.z, this.isTouchDevice ? 6 : 12, {
          behavior: 'ember',
          colors: [0x64ffda, 0x34d399, 0xffe066, 0xffffff],
          speed: 5.2,
          upSpeed: 5.8,
          drag: 2.2,
          gravity: -1.8,
          size: 0.24,
          maxAge: 0.72,
        });
        this.spawnRing({
          x: e.x,
          y: e.y,
          z: e.z,
          nx: 0,
          ny: 1,
          nz: 0,
          startRadius: 0.45,
          endRadius: 2.15,
          maxAge: 0.45,
          colorHex: 0x64ffda,
          opacity: 0.75,
          followWave: false,
        });
      } else {
        // Gentle rising green-gold repair sparkles while crew mends damaged blocks
        this.burst(e.x, e.y + 0.3, e.z, this.isTouchDevice ? 2 : 4, {
          behavior: 'ember',
          colors: [0x34d399, 0x64ffda, 0xffd54f],
          speed: 2.0,
          upSpeed: 3.6,
          drag: 2.4,
          gravity: -1.2,
          size: 0.18,
          maxAge: 0.62,
        });
      }
    });

    // 3. Ship-to-ship ramming: splinters + foam spray + expanding water wave ring
    events.on('ship:ram', (e) => {
      this.burst(e.x, e.y, e.z, Math.round(12 + e.intensity * 14), {
        behavior: 'debris',
        colors: [0xa16b3f, 0x6d4c41, 0xe1f5fe],
        speed: 10,
        upSpeed: 7.5,
        drag: 0.5,
        gravity: 15,
        size: 0.34,
        maxAge: 0.78,
      });
      this.spawnRing({
        x: e.x,
        y: 0.16,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 0.8,
        endRadius: 4.5 + e.intensity * 4.5,
        maxAge: 0.85,
        colorHex: 0xe0f7fa,
        opacity: 0.72,
        followWave: true,
      });
    });

    // 3b. Aerial Crush Slam (landing on top of another ship!): massive wood shatter + foaming water explosion!
    events.on('ship:crush', (e) => {
      const s = Math.min(2.8, 0.95 + e.fallHeight * 0.22);
      this.burst(e.x, e.y + 0.5, e.z, Math.round(22 + s * 10), {
        behavior: 'debris',
        colors: [0x8d5a34, 0x5d4037, 0xffab40, 0xff5252],
        speed: 12.5 * s,
        upSpeed: 10.5 * s,
        drag: 0.45,
        gravity: 16,
        size: 0.38 * Math.min(1.8, s),
        maxAge: 0.95,
      });
      this.burst(e.x, 0.4, e.z, Math.round(18 + s * 8), {
        behavior: 'debris',
        colors: [0xffffff, 0xe0f7fa, 0x4dd0e1],
        speed: 9.5 * s,
        upSpeed: 12.5 * s,
        drag: 0.4,
        gravity: 16,
        size: 0.36 * Math.min(1.8, s),
        maxAge: 0.9,
      });
      this.spawnRing({
        x: e.x,
        y: 0.22,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 1.2 * s,
        endRadius: 9.5 * s,
        maxAge: 1.15,
        colorHex: 0xffd54f,
        opacity: 0.9,
        followWave: true,
      });
      this.spawnRing({
        x: e.x,
        y: 0.18,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 0.7 * s,
        endRadius: 7.2 * s,
        maxAge: 0.92,
        colorHex: 0xf4fdff,
        opacity: 0.85,
        followWave: true,
      });
    });

    // 4. Ship sunk: explosion fire/smoke plume + tall water fountain + double ocean shockwaves
    events.on('ship:sunk', (e) => {
      const s = Math.min(2.2, 0.8 + e.scale * 0.45);
      this.burst(e.x, 1.4, e.z, 26, {
        behavior: 'debris',
        colors: [0x6d4c41, 0x8d5a34, 0xff7043],
        speed: 12 * s,
        upSpeed: 10.5,
        drag: 0.4,
        gravity: 16,
        size: 0.42 * s,
        maxAge: 1.05,
      });
      this.burst(e.x, 1.5, e.z, 22, {
        behavior: 'smoke',
        colors: [0x37474f, 0x607d8b, 0xb0bec5, 0xffab40],
        speed: 6.5 * s,
        upSpeed: 5.5,
        drag: 1.7,
        gravity: -1.4,
        size: 0.55 * s,
        maxAge: 1.9,
      });
      this.burst(e.x, 0.4, e.z, 20, {
        behavior: 'debris',
        colors: [0xf2fcff, 0x80deea, 0x4dd0e1],
        speed: 9 * s,
        upSpeed: 9,
        drag: 0.5,
        gravity: 14,
        size: 0.38 * s,
        maxAge: 0.9,
      });
      this.spawnRing({
        x: e.x,
        y: 0.2,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 1.2 * s,
        endRadius: 10.5 * s,
        maxAge: 1.35,
        colorHex: 0xeafaff,
        opacity: 0.85,
        followWave: true,
      });
      this.spawnRing({
        x: e.x,
        y: 0.18,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 0.5 * s,
        endRadius: 6.8 * s,
        maxAge: 1.0,
        colorHex: 0x80deea,
        opacity: 0.72,
        followWave: true,
      });
    });

    // 5. Supplies pickup & evolution sparkles
    events.on('supply:collected', (e) => {
      this.burst(e.x, e.y, e.z, 12, {
        behavior: 'ember',
        colors: [0xffd54f, 0xfff59d, 0xffca28],
        speed: 6,
        upSpeed: 7,
        drag: 1.2,
        gravity: 6,
        size: 0.26,
        maxAge: 0.65,
      });
    });

    events.on('ship:levelUp', (e) => {
      if (!e.isPlayer) return;
      this.burst(e.x, 1.8, e.z, 22, {
        behavior: 'ember',
        colors: [0xfff59d, 0xffd54f, 0x64ffda],
        speed: 10,
        upSpeed: 9,
        drag: 1.0,
        gravity: 7,
        size: 0.36,
        maxAge: 0.95,
      });
      this.spawnRing({
        x: e.x,
        y: 0.2,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 1.5,
        endRadius: 8.5,
        maxAge: 0.85,
        colorHex: 0xffd54f,
        opacity: 0.8,
        followWave: true,
      });
    });

    events.on('ship:tierUp', (e) => {
      this.burst(e.x, 2.2, e.z, 36, {
        behavior: 'ember',
        colors: [0xffd54f, 0x64ffda, 0xffffff],
        speed: 14,
        upSpeed: 11,
        drag: 0.8,
        gravity: 8,
        size: 0.48,
        maxAge: 1.15,
      });
      this.spawnRing({
        x: e.x,
        y: 0.22,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 2.0,
        endRadius: 14.0,
        maxAge: 1.15,
        colorHex: 0x64ffda,
        opacity: 0.85,
        followWave: true,
      });
    });

    // 6. Cannonball & splashdown water impact: vertical sea geyser + expanding wave rings scaled by shot size & level!
    events.on('water:splash', (e) => {
      const lvlBoost = e.level ? Math.min(0.65, Math.max(0, e.level - 1) * 0.055) : 0;
      const s = Math.min(2.85, Math.max(0.65, e.scale * (1 + lvlBoost * 0.25)));
      const particleCount = Math.min(24, Math.round(10 + s * 4.5));
      this.burst(e.x, 0.2, e.z, particleCount, {
        behavior: 'debris',
        colors: [0xf4fdff, 0xb2ebf2, 0x4dd0e1],
        speed: 3.4 * s,
        upSpeed: 8.8 * Math.min(2.15, s),
        drag: 0.4,
        gravity: 18,
        size: 0.26 * Math.min(2.0, s * 0.85),
        maxAge: 0.68 + Math.min(0.32, lvlBoost * 0.4),
      });
      this.spawnRing({
        x: e.x,
        y: 0.16,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 0.4 * s,
        endRadius: (3.8 + lvlBoost * 2.2) * s,
        maxAge: 0.9 + Math.min(0.35, lvlBoost * 0.45),
        colorHex: 0xf0fcff,
        opacity: Math.min(0.92, 0.78 + lvlBoost * 0.2),
        followWave: true,
      });
      this.spawnRing({
        x: e.x,
        y: 0.14,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 0.2 * s,
        endRadius: (2.4 + lvlBoost * 1.4) * s,
        maxAge: 0.62 + Math.min(0.25, lvlBoost * 0.3),
        colorHex: 0x80deea,
        opacity: 0.68,
        followWave: true,
      });
    });

    // 7. Flying Dutchman skill VFX (boiling charge -> whirlpool dive -> explosive breach!)
    events.on('dutchman:charge', (e) => {
      const s = Math.min(2.4, 0.9 + e.scale * 0.55);
      this.spawnRing({
        x: e.x,
        y: 0.18,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 1.5 * s,
        endRadius: 6.5 * s,
        maxAge: 0.95,
        colorHex: 0x26ffbe,
        opacity: 0.82,
        followWave: true,
      });
    });

    events.on('dutchman:submerge', (e) => {
      const s = Math.min(2.4, 0.9 + e.scale * 0.55);
      // Giant whirlpool splash + rising spectral bubble eruption as the ship plunges underwater
      this.burst(e.x, 0.35, e.z, 34, {
        behavior: 'debris',
        colors: [0xf0fcff, 0x80deea, 0x26ffbe],
        speed: 8.5 * s,
        upSpeed: 9.5,
        drag: 0.6,
        gravity: 14,
        size: 0.36 * s,
        maxAge: 0.85,
      });
      this.burst(e.x, 0.4, e.z, 20, {
        behavior: 'smoke',
        colors: [0xa7ffeb, 0xe0f7fa, 0x4dd0e1],
        speed: 5.0 * s,
        upSpeed: 4.5,
        drag: 1.8,
        gravity: -1.4,
        size: 0.42 * s,
        maxAge: 1.15,
      });
      this.spawnRing({
        x: e.x,
        y: 0.18,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 1.4 * s,
        endRadius: 9.5 * s,
        maxAge: 1.1,
        colorHex: 0x64ffda,
        opacity: 0.88,
        followWave: true,
      });
      this.spawnRing({
        x: e.x,
        y: 0.16,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 0.8 * s,
        endRadius: 6.0 * s,
        maxAge: 0.78,
        colorHex: 0xffffff,
        opacity: 0.82,
        followWave: true,
      });
    });

    events.on('dutchman:emerge', (e) => {
      const s = Math.min(2.5, 1.0 + e.scale * 0.55);
      // Colossal water-column breach explosion + spectral mist + triple shockwave across impact AoE!
      this.burst(e.x, 0.5, e.z, 54, {
        behavior: 'debris',
        colors: [0xffffff, 0xb2ebf2, 0x4dd0e1, 0x26ffbe],
        speed: 13.5 * s,
        upSpeed: 15.5,
        drag: 0.45,
        gravity: 16,
        size: 0.46 * s,
        maxAge: 1.1,
      });
      this.burst(e.x, 1.0, e.z, 28, {
        behavior: 'smoke',
        colors: [0xe0f7fa, 0xa7ffeb, 0x64ffda],
        speed: 7.5 * s,
        upSpeed: 6.5,
        drag: 1.6,
        gravity: -1.6,
        size: 0.56 * s,
        maxAge: 1.45,
      });
      this.spawnRing({
        x: e.x,
        y: 0.22,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 1.8,
        endRadius: e.radius * 1.15,
        maxAge: 1.15,
        colorHex: 0x26ffbe,
        opacity: 0.92,
        followWave: true,
      });
      this.spawnRing({
        x: e.x,
        y: 0.2,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 1.0,
        endRadius: e.radius * 0.85,
        maxAge: 0.85,
        colorHex: 0xf4fdff,
        opacity: 0.88,
        followWave: true,
      });
      this.spawnRing({
        x: e.x,
        y: 0.18,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 0.5,
        endRadius: e.radius * 0.55,
        maxAge: 0.6,
        colorHex: 0x80deea,
        opacity: 0.82,
        followWave: true,
      });
    });

    // 8. Bomb Barrel drop & fiery detonation VFX
    events.on('barrel:dropped', (e) => {
      this.spawnRing({
        x: e.x,
        y: 0.16,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 0.7,
        endRadius: 4.5,
        maxAge: 0.75,
        colorHex: 0xe0f7fa,
        opacity: 0.7,
        followWave: true,
      });
    });

    events.on('barrel:exploded', (e) => {
      this.burst(e.x, 0.8, e.z, 36, {
        behavior: 'flash',
        colors: [0xfff59d, 0xffab00, 0xff5722, 0xe53935],
        speed: 11.5,
        upSpeed: 13.5,
        drag: 1.0,
        gravity: 6,
        size: 0.55,
        maxAge: 0.58,
      });
      this.burst(e.x, 1.0, e.z, 26, {
        behavior: 'smoke',
        colors: [0x263238, 0x455a64, 0x90a4ae, 0xff7043],
        speed: 7.5,
        upSpeed: 7.0,
        drag: 1.6,
        gravity: -1.5,
        size: 0.62,
        maxAge: 1.75,
      });
      this.burst(e.x, 0.35, e.z, 22, {
        behavior: 'debris',
        colors: [0xf4fdff, 0x80deea, 0x6d4c41],
        speed: 10.0,
        upSpeed: 12.5,
        drag: 0.45,
        gravity: 16,
        size: 0.4,
        maxAge: 0.95,
      });
      this.spawnRing({
        x: e.x,
        y: 0.22,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 1.2,
        endRadius: e.radius * 1.12,
        maxAge: 0.95,
        colorHex: 0xff6e40,
        opacity: 0.9,
        followWave: true,
      });
      this.spawnRing({
        x: e.x,
        y: 0.18,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 0.6,
        endRadius: e.radius * 0.78,
        maxAge: 0.72,
        colorHex: 0xf4fdff,
        opacity: 0.85,
        followWave: true,
      });
    });

    // 9. High-arc Mortar launch plume & explosive impact
    events.on('mortar:fired', (e) => {
      const s = Math.min(2.0, 0.85 + e.scale * 0.35);
      this.burst(e.x, e.y + 0.4, e.z, 8, {
        behavior: 'flash',
        colors: [0xfff59d, 0xff9800, 0xff5722],
        speed: 3.5 * s,
        upSpeed: 9.5,
        drag: 3.0,
        gravity: 0,
        size: 0.38 * s,
        maxAge: 0.2,
      });
      this.burst(e.x, e.y + 0.5, e.z, 14, {
        behavior: 'smoke',
        colors: [0xf5f7fa, 0xcfd8dc, 0x90a4ae],
        speed: 3.8 * s,
        upSpeed: 8.5,
        drag: 2.0,
        gravity: -1.4,
        size: 0.42 * s,
        maxAge: 1.5,
      });
    });

    events.on('mortar:impact', (e) => {
      this.burst(e.x, 0.5, e.z, 34, {
        behavior: 'flash',
        colors: [0xfff59d, 0xff9100, 0xff3d00, 0xd50000],
        speed: 10.5,
        upSpeed: 12.0,
        drag: 1.0,
        gravity: 7,
        size: 0.52,
        maxAge: 0.52,
      });
      this.burst(e.x, 0.6, e.z, 26, {
        behavior: 'debris',
        colors: [0xf4fdff, 0xb2ebf2, 0x4dd0e1],
        speed: 8.5,
        upSpeed: 15.0,
        drag: 0.4,
        gravity: 17,
        size: 0.42,
        maxAge: 1.0,
      });
      this.burst(e.x, 0.9, e.z, 20, {
        behavior: 'smoke',
        colors: [0x37474f, 0x607d8b, 0xb0bec5],
        speed: 6.2,
        upSpeed: 6.0,
        drag: 1.6,
        gravity: -1.5,
        size: 0.56,
        maxAge: 1.6,
      });
      this.spawnRing({
        x: e.x,
        y: 0.22,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 1.0,
        endRadius: e.radius * 1.18,
        maxAge: 0.95,
        colorHex: 0xff5252,
        opacity: 0.9,
        followWave: true,
      });
      this.spawnRing({
        x: e.x,
        y: 0.18,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 0.6,
        endRadius: e.radius * 0.82,
        maxAge: 0.72,
        colorHex: 0xf4fdff,
        opacity: 0.85,
        followWave: true,
      });
    });

    // 10. Phantom Mist activation burst
    events.on('ghost:activated', (e) => {
      const s = Math.min(2.4, 0.9 + e.scale * 0.55);
      this.burst(e.x, 1.5, e.z, 26, {
        behavior: 'smoke',
        colors: [0xe0f7fa, 0xb2ebf2, 0x80deea, 0xffffff],
        speed: 6.5 * s,
        upSpeed: 4.5,
        drag: 1.8,
        gravity: -0.9,
        size: 0.55 * s,
        maxAge: 1.25,
      });
      this.spawnRing({
        x: e.x,
        y: 0.2,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 1.2 * s,
        endRadius: 8.5 * s,
        maxAge: 0.85,
        colorHex: 0xb2f5ff,
        opacity: 0.82,
        followWave: true,
      });
    });

    // 11. Greek Fire barrel splash & alchemical emerald wildfire ignition!
    events.on('greekfire:burst', (e) => {
      this.burst(e.x, 0.8, e.z, 34, {
        behavior: 'flash',
        colors: [0xb9f6ca, 0x00e676, 0xc6ff00, 0x76ff03],
        speed: 10.5,
        upSpeed: 11.5,
        drag: 1.1,
        gravity: 6.5,
        size: 0.48,
        maxAge: 0.55,
      });
      this.burst(e.x, 0.9, e.z, 22, {
        behavior: 'smoke',
        colors: [0x1b5e20, 0x2e7d32, 0x69f0ae],
        speed: 6.2,
        upSpeed: 6.0,
        drag: 1.6,
        gravity: -1.5,
        size: 0.54,
        maxAge: 1.55,
      });
      this.spawnRing({
        x: e.x,
        y: 0.22,
        z: e.z,
        nx: 0,
        ny: 1,
        nz: 0,
        startRadius: 1.0,
        endRadius: e.radius * 1.12,
        maxAge: 0.9,
        colorHex: 0x00e676,
        opacity: 0.9,
        followWave: true,
      });
    });
  }

  private spawnRing(opts: {
    x: number;
    y: number;
    z: number;
    nx: number;
    ny: number;
    nz: number;
    startRadius: number;
    endRadius: number;
    maxAge: number;
    colorHex: number;
    opacity: number;
    followWave: boolean;
  }): void {
    const ring = this.rings.find((r) => !r.active);
    if (!ring) return;

    ring.active = true;
    ring.x = opts.x;
    ring.y = opts.y;
    ring.z = opts.z;
    ring.nx = opts.nx;
    ring.ny = opts.ny;
    ring.nz = opts.nz;
    ring.age = 0;
    ring.maxAge = opts.maxAge;
    ring.startRadius = opts.startRadius;
    ring.endRadius = opts.endRadius;
    ring.followWave = opts.followWave;
    ring.baseOpacity = opts.opacity;

    ring.mat.color.setHex(opts.colorHex);
    ring.mat.opacity = opts.opacity;
    ring.mesh.position.set(opts.x, opts.y, opts.z);
    ring.mesh.scale.setScalar(opts.startRadius);

    this.tmpNorm.set(opts.nx, opts.ny, opts.nz).normalize();
    ring.mesh.quaternion.setFromUnitVectors(this.upVec, this.tmpNorm);
    ring.mesh.visible = true;
  }

  private burst(
    x: number,
    y: number,
    z: number,
    count: number,
    opts: {
      behavior: ParticleBehavior;
      colors: number[];
      speed: number;
      dirX?: number;
      dirZ?: number;
      upSpeed: number;
      drag: number;
      gravity: number;
      size: number;
      maxAge: number;
    }
  ): void {
    // On mobile, scale multi-particle bursts gracefully to keep fillrate & pool headroom silky smooth
    const targetCount = this.isTouchDevice && count > 2 ? Math.max(2, Math.ceil(count * 0.55)) : count;
    let spawned = 0;
    for (let i = 0; i < this.particles.length && spawned < targetCount; i++) {
      const p = this.particles[i];
      if (p.active) continue;
      const a = Math.random() * Math.PI * 2;
      const sp = (0.3 + Math.random() * 0.7) * opts.speed;
      p.active = true;
      p.behavior = opts.behavior;
      p.x = x + (Math.random() - 0.5) * 0.45;
      p.y = y + (Math.random() - 0.5) * 0.35;
      p.z = z + (Math.random() - 0.5) * 0.45;
      p.vx = Math.cos(a) * sp + (opts.dirX ?? 0);
      p.vy = (0.35 + Math.random() * 0.65) * opts.upSpeed;
      p.vz = Math.sin(a) * sp + (opts.dirZ ?? 0);
      p.drag = opts.drag;
      p.gravity = opts.gravity;
      p.age = 0;
      p.maxAge = opts.maxAge * (0.72 + Math.random() * 0.56);
      p.baseSize = opts.size * (0.7 + Math.random() * 0.6);
      p.rotSpeed = (Math.random() - 0.5) * (opts.behavior === 'smoke' ? 2.4 : 8.0);
      p.color.setHex(opts.colors[Math.floor(Math.random() * opts.colors.length)]);
      this.instanced.setColorAt(i, p.color);
      this.colorDirty = true;
      spawned++;
    }
  }

  update(
    dt: number,
    time: number,
    ships: ShipEntity[],
    projectiles: Projectile[],
    mortars: ActiveMortarShell[],
    thrownGreekBarrels: ThrownGreekFireBarrel[],
    greekFireZones: GreekFireZone[]
  ): void {
    // 1. In-flight cannonball, mortar & Greek Fire barrel smoke ribbons!
    this.trailAccumulator += dt;
    const trailStep = this.isTouchDevice ? 0.065 : 0.032;
    if (this.trailAccumulator >= trailStep) {
      this.trailAccumulator = 0;
      for (let i = 0; i < projectiles.length; i++) {
        const proj = projectiles[i];
        if (!proj.active) continue;
        this.burst(proj.x, proj.y, proj.z, 1, {
          behavior: 'smoke',
          colors: proj.ownerIsPlayer ? [0xeceff1, 0xcfd8dc] : [0xd7ccc8, 0xb0bec5],
          speed: 0.7,
          upSpeed: 0.6,
          drag: 2.5,
          gravity: -0.4,
          size: Math.max(0.16, proj.radius * 0.58),
          maxAge: 0.52,
        });
      }
      for (let i = 0; i < mortars.length; i++) {
        const m = mortars[i];
        if (!m.launched) continue;
        this.burst(m.x, m.y, m.z, 1, {
          behavior: 'smoke',
          colors: [0xffab40, 0x90a4ae, 0x455a64],
          speed: 1.0,
          upSpeed: 0.8,
          drag: 2.2,
          gravity: -0.6,
          size: 0.34,
          maxAge: 0.85,
        });
      }
      for (let i = 0; i < thrownGreekBarrels.length; i++) {
        const gb = thrownGreekBarrels[i];
        this.burst(gb.x, gb.y, gb.z, 1, {
          behavior: 'flash',
          colors: [0x00e676, 0xb9f6ca, 0xc6ff00],
          speed: 1.2,
          upSpeed: 1.5,
          drag: 2.0,
          gravity: -0.8,
          size: 0.28,
          maxAge: 0.45,
        });
      }
    }

    // 2. Ship bow wave spray & dual V-wake foam trails
    this.wakeAccumulator += dt;
    const wakeStep = this.isTouchDevice ? 0.1 : 0.055;
    if (this.wakeAccumulator >= wakeStep) {
      this.wakeAccumulator = 0;
      for (const ship of ships) {
        if (!ship.alive || ship.isUnderwater || ship.airborne || ship.isGhostMistActive) continue;
        const fx = Math.sin(ship.yaw);
        const fz = Math.cos(ship.yaw);
        const fwdSpd = ship.vx * fx + ship.vz * fz;
        if (fwdSpd < 1.8) continue;

        const rx = Math.cos(ship.yaw);
        const rz = -Math.sin(ship.yaw);
        const speedNorm = Math.min(1.4, fwdSpd / Math.max(1, ship.stats.maxSpeed));
        const lvl = ship.stats.level;
        const lvlFactor = 1 + (lvl - 1) * 0.16;

        // Aerated stern/keel churning foam trail + side quarter curl
        const sternX = ship.x - fx * ship.stats.effectiveLength * 0.46;
        const sternZ = ship.z - fz * ship.stats.effectiveLength * 0.46;
        const halfW = ship.stats.effectiveWidth * 0.36;
        const sternY = getWaveHeight(sternX, sternZ, time) + 0.08;
        // Centerline propeller/rudder turbulent froth
        this.burst(sternX, sternY, sternZ, 1, {
          behavior: 'foam',
          colors: [0xffffff, 0xe0f7fa, 0xb2ebf2],
          speed: 0.7 + speedNorm * 0.6,
          dirX: -fx * (1.2 + speedNorm * 1.4),
          dirZ: -fz * (1.2 + speedNorm * 1.4),
          upSpeed: 0.25,
          drag: 2.3,
          gravity: 0.7,
          size: 0.22 + ship.stats.effectiveWidth * 0.095 + Math.min(0.4, (lvl - 1) * 0.025),
          maxAge: 1.05 + Math.min(0.55, (lvl - 1) * 0.03),
        });
        for (const side of [-1, 1]) {
          const wx = sternX + rx * halfW * side;
          const wz = sternZ + rz * halfW * side;
          this.burst(wx, sternY, wz, 1, {
            behavior: 'foam',
            colors: [0xf2fcff, 0xb2ebf2, 0x80deea],
            speed: 0.85 + lvlFactor * 0.22,
            dirX: rx * side * (1.6 + speedNorm * 2.2 * Math.min(1.8, lvlFactor)) - fx * 1.5,
            dirZ: rz * side * (1.6 + speedNorm * 2.2 * Math.min(1.8, lvlFactor)) - fz * 1.5,
            upSpeed: 0.3 + Math.min(0.75, (lvl - 1) * 0.045),
            drag: 2.1,
            gravity: 0.9,
            size: 0.22 + ship.stats.effectiveWidth * 0.08 + Math.min(0.42, (lvl - 1) * 0.028),
            maxAge: 1.0 + Math.min(0.5, (lvl - 1) * 0.03),
          });
        }

        // Realistic parabolic bow-sheet spray peeling outward & aft off the slicing cutwater!
        if (speedNorm > 0.22) {
          const bowX = ship.x + fx * ship.stats.effectiveLength * 0.44;
          const bowZ = ship.z + fz * ship.stats.effectiveLength * 0.44;
          const bowY = getWaveHeight(bowX, bowZ, time) + 0.16;
          const sides: Array<-1 | 1> =
            lvl >= 3 && !this.isTouchDevice ? [-1, 1] : [Math.random() < 0.5 ? 1 : -1];
          const plumeCount = lvl >= 8 && !this.isTouchDevice ? 2 : 1;

          for (const spraySide of sides) {
            const shoulderX = bowX + rx * spraySide * (ship.stats.effectiveWidth * 0.18);
            const shoulderZ = bowZ + rz * spraySide * (ship.stats.effectiveWidth * 0.18);
            this.burst(shoulderX, bowY, shoulderZ, plumeCount, {
              behavior: 'debris',
              colors: lvl >= 6 ? [0xffffff, 0xe8fbff, 0xb2ebf2] : [0xffffff, 0xe0f7fa],
              speed: 1.2 + Math.min(2.4, lvlFactor * 0.58),
              // Water curls outward & slightly backward relative to the forward-slicing prow!
              dirX: rx * spraySide * (2.6 + speedNorm * 3.1 * Math.min(2.1, lvlFactor)) - fx * (0.8 + speedNorm * 0.9),
              dirZ: rz * spraySide * (2.6 + speedNorm * 3.1 * Math.min(2.1, lvlFactor)) - fz * (0.8 + speedNorm * 0.9),
              upSpeed: 1.9 + speedNorm * (2.1 + Math.min(3.8, (lvl - 1) * 0.26)),
              drag: 0.85,
              gravity: 11.5,
              size: 0.17 + ship.stats.effectiveWidth * 0.046 + Math.min(0.3, (lvl - 1) * 0.02),
              maxAge: 0.44 + Math.min(0.34, (lvl - 1) * 0.024),
            });
          }
        }
      }
    }

    // 3. Hull waterline contact foam is now rendered organically in OceanRenderer shader;
    // keep ExpandingRing strictly for explosive impacts, ramming shockwaves, and splashes!

    // 3b. Continuous Flying Dutchman boiling bubbles (charging / submerging) & racing underwater dash wake
    this.dutchmanFxAccumulator += dt;
    if (this.dutchmanFxAccumulator >= 0.045) {
      this.dutchmanFxAccumulator = 0;
      for (const ship of ships) {
        if (!ship.alive || !ship.isDutchmanActive) continue;
        const radius = Math.max(ship.stats.effectiveWidth, ship.stats.effectiveLength) * 0.52;
        const wy = getWaveHeight(ship.x, ship.z, time) + 0.12;

        if (ship.dutchmanPhase === 'charging' || ship.dutchmanPhase === 'submerging') {
          // Boiling sea bubbles popping up around the paused/diving hull!
          for (let b = 0; b < 4; b++) {
            const ang = Math.random() * Math.PI * 2;
            const dist = radius * (0.45 + Math.random() * 0.75);
            const bx = ship.x + Math.cos(ang) * dist;
            const bz = ship.z + Math.sin(ang) * dist;
            const by = getWaveHeight(bx, bz, time) + 0.1;
            this.burst(bx, by, bz, 1, {
              behavior: 'smoke',
              colors: [0xffffff, 0xa7ffeb, 0x26ffbe, 0x80deea],
              speed: 1.4,
              upSpeed: 4.8,
              drag: 1.5,
              gravity: -1.8,
              size: 0.2 + ship.renderedScale * 0.12,
              maxAge: 0.75,
            });
          }
          if (Math.random() < 0.35) {
            this.spawnRing({
              x: ship.x + (Math.random() - 0.5) * radius,
              y: wy,
              z: ship.z + (Math.random() - 0.5) * radius,
              nx: 0,
              ny: 1,
              nz: 0,
              startRadius: 0.4,
              endRadius: 2.2 + radius * 0.55,
              maxAge: 0.65,
              colorHex: 0xa7ffeb,
              opacity: 0.65,
              followWave: true,
            });
          }
        } else if (ship.dutchmanPhase === 'dashing') {
          // Racing underwater bubble plume & churning sea trail tracking the submerged dash!
          this.burst(ship.x, wy + 0.15, ship.z, 5, {
            behavior: 'debris',
            colors: [0xffffff, 0xa7ffeb, 0x26ffbe, 0x4dd0e1],
            speed: 4.5,
            upSpeed: 6.2,
            drag: 0.9,
            gravity: 12,
            size: 0.28 + ship.renderedScale * 0.15,
            maxAge: 0.65,
          });
          this.burst(ship.x, wy + 0.1, ship.z, 3, {
            behavior: 'foam',
            colors: [0xeafaff, 0x64ffda],
            speed: 2.2,
            upSpeed: 0.4,
            drag: 1.6,
            gravity: 0.6,
            size: 0.5 + ship.stats.effectiveWidth * 0.14,
            maxAge: 1.0,
          });
          this.spawnRing({
            x: ship.x,
            y: wy,
            z: ship.z,
            nx: 0,
            ny: 1,
            nz: 0,
            startRadius: radius * 0.45,
            endRadius: radius * 1.65,
            maxAge: 0.75,
            colorHex: 0x64ffda,
            opacity: 0.72,
            followWave: true,
          });
        } else if (ship.dutchmanPhase === 'emerging') {
          // Cascading water streaming off the hull as it breaches into the air!
          this.burst(ship.x, Math.max(wy, ship.y + 1.2), ship.z, 3, {
            behavior: 'debris',
            colors: [0xffffff, 0xb2ebf2, 0x64ffda],
            speed: 6.0,
            upSpeed: 4.0,
            drag: 0.5,
            gravity: 16,
            size: 0.28,
            maxAge: 0.55,
          });
        }
      }
    }

    // 3c. Continuous fire flames, rising black smoke & sizzling steam on slowly sinking burning ships!
    this.fireAccumulator += dt;
    if (this.fireAccumulator >= 0.06) {
      this.fireAccumulator = 0;
      for (const ship of ships) {
        if (ship.alive || ship.sinkProgress >= 0.88) continue;

        const intensity = Math.max(0.15, 1 - ship.sinkProgress * 1.05);
        const fx = Math.sin(ship.yaw);
        const fz = Math.cos(ship.yaw);
        const rx = Math.cos(ship.yaw);
        const rz = -Math.sin(ship.yaw);
        const halfL = ship.stats.effectiveLength * 0.35;
        const halfW = ship.stats.effectiveWidth * 0.32;
        const waterY = getWaveHeight(ship.x, ship.z, time);
        const deckY = Math.max(waterY + 0.15, ship.y + (ship.stats.modelType === 'Rowboat' ? 0.9 : 2.6) * ship.renderedScale);

        // Emit bright flickering voxel flames from 2 random deck spots
        const flameSpots = ship.stats.modelType === 'Rowboat' ? 2 : 3;
        for (let k = 0; k < flameSpots; k++) {
          const along = (Math.random() * 2 - 1) * halfL;
          const across = (Math.random() * 2 - 1) * halfW;
          const bx = ship.x + fx * along + rx * across;
          const bz = ship.z + fz * along + rz * across;

          // Bright orange/yellow/red fire voxels rising swiftly
          this.burst(bx, deckY, bz, 2, {
            behavior: 'flash',
            colors: [0xfff176, 0xff9800, 0xff5722, 0xe53935],
            speed: 1.4,
            upSpeed: 4.5 + intensity * 3.5,
            drag: 1.2,
            gravity: -2.2,
            size: (0.28 + ship.renderedScale * 0.24) * intensity,
            maxAge: 0.42,
          });

          // Thick rising black/charcoal smoke plume
          if (Math.random() < 0.7) {
            this.burst(bx, deckY + 0.45, bz, 1, {
              behavior: 'smoke',
              colors: [0x212121, 0x37474f, 0x546e7a],
              speed: 1.8,
              upSpeed: 4.2,
              drag: 1.4,
              gravity: -1.4,
              size: (0.4 + ship.renderedScale * 0.28) * (0.6 + intensity * 0.5),
              maxAge: 1.75,
            });
          }
        }

        // Occasional glowing embers + bubbling foam where the burning hull sinks into the ocean
        if (Math.random() < 0.45) {
          this.burst(ship.x, deckY + 0.3, ship.z, 2, {
            behavior: 'ember',
            colors: [0xffeb3b, 0xff7043],
            speed: 4.5,
            upSpeed: 7.5,
            drag: 1.0,
            gravity: 3.5,
            size: 0.14,
            maxAge: 0.85,
          });
        }
        if (Math.random() < 0.28) {
          this.spawnRing({
            x: ship.x,
            y: waterY + 0.14,
            z: ship.z,
            nx: 0,
            ny: 1,
            nz: 0,
            startRadius: ship.stats.effectiveWidth * 0.4,
            endRadius: ship.stats.effectiveLength * 0.95,
            maxAge: 1.1,
            colorHex: 0xcfd8dc,
            opacity: 0.45 * intensity,
            followWave: true,
          });
        }
      }
    }

    // 3d. Progressive hull damage FX on ALIVE ships:
    //     <= 70% HP: light smoke rising; < 50% HP: visible deck fire + heavier smoke!
    //     Also renders bright emerald flames on any ship afflicted by Greek Fire burn.
    this.damageFxAccumulator += dt;
    if (this.damageFxAccumulator >= 0.095) {
      this.damageFxAccumulator = 0;
      for (const ship of ships) {
        if (!ship.alive || ship.isUnderwater || ship.isGhostMistActive) continue;

        const hpRatio = ship.hp / Math.max(1, ship.stats.maxHp);
        const fx = Math.sin(ship.yaw);
        const fz = Math.cos(ship.yaw);
        const rx = Math.cos(ship.yaw);
        const rz = -Math.sin(ship.yaw);
        const deckY =
          ship.y + (ship.stats.modelType === 'Rowboat' ? 1.0 : 2.9) * ship.renderedScale;
        const along = (Math.random() * 2 - 1) * ship.stats.effectiveLength * 0.28;
        const across = (Math.random() * 2 - 1) * ship.stats.effectiveWidth * 0.25;
        const px = ship.x + fx * along + rx * across;
        const pz = ship.z + fz * along + rz * across;

        if (hpRatio < 0.5) {
          // < 50% HP: Ship catches fire with flickering voxel flames + dark smoke!
          const severity = Math.min(1, (0.5 - hpRatio) / 0.35);
          this.burst(px, deckY, pz, severity > 0.5 ? 2 : 1, {
            behavior: 'flash',
            colors: [0xfff176, 0xff9800, 0xff5722, 0xe53935],
            speed: 1.1,
            upSpeed: 3.6 + severity * 2.4,
            drag: 1.4,
            gravity: -1.8,
            size: (0.24 + ship.renderedScale * 0.16) * (0.85 + severity * 0.4),
            maxAge: 0.38,
          });
          if (Math.random() < 0.65) {
            this.burst(px, deckY + 0.35, pz, 1, {
              behavior: 'smoke',
              colors: [0x455a64, 0x607d8b, 0x90a4ae],
              speed: 1.3,
              upSpeed: 3.4,
              drag: 1.6,
              gravity: -1.2,
              size: 0.26 + ship.renderedScale * 0.18,
              maxAge: 1.35,
            });
          }
        } else if (hpRatio <= 0.7) {
          // 50%..70% HP: Light pale smoke wisps gently rising from the hull
          if (Math.random() < 0.45) {
            this.burst(px, deckY + 0.15, pz, 1, {
              behavior: 'smoke',
              colors: [0xcfd8dc, 0xb0bec5, 0xeceff1],
              speed: 0.8,
              upSpeed: 2.4,
              drag: 1.8,
              gravity: -0.9,
              size: 0.18 + ship.renderedScale * 0.11,
              maxAge: 1.15,
            });
          }
        }

        // Lingering Greek Fire emerald flames searing afflicted hulls!
        if (ship.greekFireBurnTimer > 0) {
          this.burst(px, deckY + 0.1, pz, 2, {
            behavior: 'flash',
            colors: [0xb9f6ca, 0x00e676, 0xc6ff00, 0x76ff03],
            speed: 1.4,
            upSpeed: 4.4,
            drag: 1.2,
            gravity: -2.0,
            size: 0.26 + ship.renderedScale * 0.16,
            maxAge: 0.42,
          });
        }
      }
    }

    // 3e. Phantom Mist billowing ethereal fog clouds shrouding transformed ships!
    this.mistFxAccumulator += dt;
    if (this.mistFxAccumulator >= 0.05) {
      this.mistFxAccumulator = 0;
      for (const ship of ships) {
        if (!ship.alive || !ship.isGhostMistActive) continue;
        const spreadL = ship.stats.effectiveLength * 0.45;
        const spreadW = ship.stats.effectiveWidth * 0.55;
        for (let k = 0; k < 3; k++) {
          const mx = ship.x + (Math.random() * 2 - 1) * spreadL;
          const mz = ship.z + (Math.random() * 2 - 1) * spreadW;
          const my = getWaveHeight(mx, mz, time) + 0.5 + Math.random() * (1.8 * ship.renderedScale);
          this.burst(mx, my, mz, 1, {
            behavior: 'smoke',
            colors: [0xe0f7fa, 0xb2ebf2, 0x80deea, 0xffffff],
            speed: 1.8,
            upSpeed: 1.8,
            drag: 1.8,
            gravity: -0.5,
            size: 0.48 + ship.renderedScale * 0.28,
            maxAge: 0.95,
          });
        }
      }
    }

    // 3f. Continuous emerald wildfire flames rising off active Greek Fire slicks on the sea!
    this.greekFxAccumulator += dt;
    if (this.greekFxAccumulator >= 0.065) {
      this.greekFxAccumulator = 0;
      for (let i = 0; i < greekFireZones.length; i++) {
        const z = greekFireZones[i];
        const fade = z.age > z.duration - 1.5 ? Math.max(0.15, (z.duration - z.age) / 1.5) : 1;
        const activeR = z.radius * Math.min(1, 0.25 + (z.age / 0.55) * 0.75);
        for (let k = 0; k < 3; k++) {
          const a = Math.random() * Math.PI * 2;
          const r = Math.sqrt(Math.random()) * activeR * 0.9;
          const gx = z.x + Math.cos(a) * r;
          const gz = z.z + Math.sin(a) * r;
          const gy = getWaveHeight(gx, gz, time) + 0.22;
          this.burst(gx, gy, gz, 1, {
            behavior: 'flash',
            colors: [0x00e676, 0x76ff03, 0xc6ff00, 0xb9f6ca],
            speed: 1.2,
            upSpeed: 4.2 * fade,
            drag: 1.3,
            gravity: -2.0,
            size: (0.3 + Math.random() * 0.22) * fade,
            maxAge: 0.44,
          });
          if (Math.random() < 0.35) {
            this.burst(gx, gy + 0.4, gz, 1, {
              behavior: 'smoke',
              colors: [0x1b5e20, 0x388e3c, 0x263238],
              speed: 1.4,
              upSpeed: 3.2,
              drag: 1.5,
              gravity: -1.1,
              size: 0.36 * fade,
              maxAge: 1.2,
            });
          }
        }
      }
    }

    // 4. Advance voxel cube particles (track active high-water mark so GPU draws ONLY active cubes!)
    let maxActiveIdx = -1;
    let matrixDirty = false;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;

      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.instanced.setMatrixAt(i, this.dummy.matrix);
        matrixDirty = true;
        continue;
      }

      maxActiveIdx = i;
      matrixDirty = true;

      if (p.drag > 0) {
        const damp = Math.exp(-p.drag * dt);
        p.vx *= damp;
        p.vz *= damp;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const t = p.age / p.maxAge;
      let curSize: number;
      if (p.behavior === 'smoke') {
        const expand = 0.75 + Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.5) * 1.65;
        const fadeOut = t > 0.65 ? 1 - (t - 0.65) / 0.35 : 1;
        curSize = p.baseSize * expand * Math.max(0.02, fadeOut);
      } else if (p.behavior === 'foam') {
        const wy = getWaveHeight(p.x, p.z, time) + 0.08;
        p.y = wy;
        const expand = 0.8 + t * 0.75;
        curSize = p.baseSize * expand * (1 - t);
      } else if (p.behavior === 'flash') {
        curSize = p.baseSize * (1.25 - t * 1.2);
      } else {
        curSize = p.baseSize * (1 - t);
      }

      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(p.age * p.rotSpeed, p.age * p.rotSpeed * 0.7, 0);
      if (p.behavior === 'foam') {
        this.dummy.scale.set(Math.max(0.01, curSize), Math.max(0.01, curSize * 0.28), Math.max(0.01, curSize));
      } else {
        this.dummy.scale.setScalar(Math.max(0.01, curSize));
      }
      this.dummy.updateMatrix();
      this.instanced.setMatrixAt(i, this.dummy.matrix);
    }

    this.instanced.count = maxActiveIdx + 1;
    if (matrixDirty) {
      this.instanced.instanceMatrix.needsUpdate = true;
    }
    if (this.colorDirty && this.instanced.instanceColor) {
      this.instanced.instanceColor.needsUpdate = true;
      this.colorDirty = false;
    }

    // 5. Advance expanding wave & shockwave rings
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      if (!r.active) continue;
      r.age += dt;
      if (r.age >= r.maxAge) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const t = r.age / r.maxAge;
      const eased = 1 - Math.pow(1 - t, 2);
      const radius = r.startRadius + (r.endRadius - r.startRadius) * eased;
      r.mesh.scale.setScalar(radius);
      r.mat.opacity = r.baseOpacity * (1 - t) * (1 - t);
      if (r.followWave) {
        r.mesh.position.y = getWaveHeight(r.x, r.z, time) + 0.14;
      }
    }

    // 6. Advance full-sized 3D THROWN VOXEL BLOCKS flying through the air & splashing into the sea!
    let maxThrownIdx = -1;
    let thrownDirty = false;
    for (let i = 0; i < this.thrownBlocks.length; i++) {
      const tb = this.thrownBlocks[i];
      if (!tb.active) continue;
      tb.age += dt;
      if (tb.age >= tb.maxAge) {
        tb.active = false;
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.thrownInstanced.setMatrixAt(i, this.dummy.matrix);
        thrownDirty = true;
        continue;
      }

      maxThrownIdx = i;
      thrownDirty = true;

      const waveY = getWaveHeight(tb.x, tb.z, time);
      if (!tb.splashed) {
        // Ballistic aerial flight with energetic 3D tumble!
        tb.vy -= 24.5 * dt;
        const airDrag = Math.exp(-0.35 * dt);
        tb.vx *= airDrag;
        tb.vz *= airDrag;
        tb.x += tb.vx * dt;
        tb.y += tb.vy * dt;
        tb.z += tb.vz * dt;
        tb.rx += tb.rvx * dt;
        tb.ry += tb.rvy * dt;
        tb.rz += tb.rvz * dt;

        if (tb.y <= waveY + 0.25 && tb.vy < 0) {
          tb.splashed = true;
          tb.vx *= 0.28;
          tb.vz *= 0.28;
          tb.vy = -1.6;
          tb.rvx *= 0.25;
          tb.rvy *= 0.25;
          tb.rvz *= 0.25;
          // Crisp water splash when the thrown block hits the ocean!
          this.burst(tb.x, waveY + 0.2, tb.z, 5, {
            behavior: 'debris',
            colors: [0xffffff, 0xe0f7fa, 0x80deea],
            speed: 4.5,
            upSpeed: 6.2,
            drag: 1.2,
            gravity: 16,
            size: 0.28,
            maxAge: 0.55,
          });
          this.spawnRing({
            x: tb.x,
            y: waveY + 0.14,
            z: tb.z,
            nx: 0,
            ny: 1,
            nz: 0,
            startRadius: 0.5,
            endRadius: 3.1,
            maxAge: 0.65,
            colorHex: 0xe0f7fa,
            opacity: 0.62,
            followWave: true,
          });
        }
      } else {
        // Slowly sink beneath the waves & shrink away cleanly
        tb.x += tb.vx * dt;
        tb.z += tb.vz * dt;
        tb.y += tb.vy * dt;
        tb.vx *= Math.exp(-2.8 * dt);
        tb.vz *= Math.exp(-2.8 * dt);
        tb.rx += tb.rvx * dt;
        tb.ry += tb.rvy * dt;
        tb.rz += tb.rvz * dt;
      }

      const lifeT = tb.age / tb.maxAge;
      const shrink = lifeT > 0.72 ? Math.max(0.02, 1 - (lifeT - 0.72) / 0.28) : 1;
      this.dummy.position.set(tb.x, tb.y, tb.z);
      this.dummy.rotation.set(tb.rx, tb.ry, tb.rz);
      this.dummy.scale.set(tb.scaleX * shrink, tb.scaleY * shrink, tb.scaleZ * shrink);
      this.dummy.updateMatrix();
      this.thrownInstanced.setMatrixAt(i, this.dummy.matrix);
    }

    this.thrownInstanced.count = maxThrownIdx + 1;
    if (thrownDirty) {
      this.thrownInstanced.instanceMatrix.needsUpdate = true;
    }
    if (this.thrownColorDirty && this.thrownInstanced.instanceColor) {
      this.thrownInstanced.instanceColor.needsUpdate = true;
      this.thrownColorDirty = false;
    }
  }

  private spawnThrownBlock(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    detached: boolean,
    isHelm: boolean
  ): void {
    const pool = this.thrownBlocks;
    let slot = -1;
    for (let i = 0; i < pool.length; i++) {
      if (!pool[i].active) {
        slot = i;
        break;
      }
    }
    if (slot < 0) {
      slot = this.thrownNextSlot % pool.length;
      this.thrownNextSlot++;
    }

    const angle = Math.random() * Math.PI * 2;
    const horizSpeed = (detached ? 6.5 : 10.5) + Math.random() * 8.5;
    const upSpeed = (detached ? 7.5 : 10.5) + Math.random() * 7.2;
    const tb = pool[slot];
    tb.active = true;
    tb.x = x;
    tb.y = y + 0.35;
    tb.z = z;
    tb.vx = Math.cos(angle) * horizSpeed;
    tb.vy = upSpeed;
    tb.vz = Math.sin(angle) * horizSpeed;
    tb.rx = Math.random() * Math.PI;
    tb.ry = Math.random() * Math.PI;
    tb.rz = Math.random() * Math.PI;
    tb.rvx = (Math.random() - 0.5) * 14;
    tb.rvy = (Math.random() - 0.5) * 14;
    tb.rvz = (Math.random() - 0.5) * 14;
    tb.scaleX = isHelm ? 1.15 : 0.92 + Math.random() * 0.22;
    tb.scaleY = isHelm ? 1.15 : 0.88 + Math.random() * 0.22;
    tb.scaleZ = isHelm ? 2.1 : 0.92 + Math.random() * 0.22;
    tb.age = 0;
    tb.maxAge = 2.1 + Math.random() * 0.8;
    tb.splashed = false;

    this.thrownInstanced.setColorAt(slot, new THREE.Color(colorHex));
    this.thrownColorDirty = true;
  }
}
