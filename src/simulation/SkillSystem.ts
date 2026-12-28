import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import { getOceanGlslWaves, getWaveHeight, sampleWave } from '../world/OceanWaveField';
import type { Projectile } from './CombatSystem';
import {
  BARREL_SKILL_CONFIG,
  GREEK_FIRE_CONFIG,
  MORTAR_SKILL_CONFIG,
  type ShipEntity,
} from './ShipEntity';

export interface FloatingBombBarrel {
  id: number;
  ownerId: number;
  ownerIsPlayer: boolean;
  ownerLevel: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  age: number;
  bobPhase: number;
  damage: number;
  blastRadius: number;
  group: THREE.Group;
  fuseMesh: THREE.Mesh;
  ringMesh: THREE.Mesh;
}

export interface ActiveMortarShell {
  id: number;
  ownerId: number;
  ownerIsPlayer: boolean;
  ownerLevel: number;
  startX: number;
  startY: number;
  startZ: number;
  targetX: number;
  targetZ: number;
  x: number;
  y: number;
  z: number;
  arcPeakY: number;
  launchDelay: number;
  launched: boolean;
  elapsed: number;
  flightDuration: number;
  damage: number;
  impactRadius: number;
  shellMesh: THREE.Mesh;
  zoneGroup: THREE.Group;
  innerFillDisc: THREE.Mesh;
  outerRingMat: THREE.MeshBasicMaterial;
  fillMat: THREE.MeshBasicMaterial;
}

export interface ThrownGreekFireBarrel {
  id: number;
  ownerId: number;
  ownerIsPlayer: boolean;
  ownerLevel: number;
  startX: number;
  startY: number;
  startZ: number;
  targetX: number;
  targetZ: number;
  x: number;
  y: number;
  z: number;
  elapsed: number;
  flightDuration: number;
  poolRadius: number;
  tickDamage: number;
  mesh: THREE.Group;
}

export interface GreekFireZone {
  id: number;
  ownerId: number;
  ownerIsPlayer: boolean;
  x: number;
  z: number;
  radius: number;
  age: number;
  duration: number;
  tickDamage: number;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
}

let nextSkillEntityId = 1;

export class SkillSystem {
  public readonly barrels: FloatingBombBarrel[] = [];
  public readonly mortars: ActiveMortarShell[] = [];
  public readonly thrownGreekBarrels: ThrownGreekFireBarrel[] = [];
  public readonly greekFireZones: GreekFireZone[] = [];

  private readonly root = new THREE.Group();

  // Shared voxel barrel geometries & materials
  private readonly barrelBodyGeom = new THREE.CylinderGeometry(0.56, 0.56, 1.05, 8);
  private readonly barrelBandGeom = new THREE.CylinderGeometry(0.59, 0.59, 0.16, 8);
  private readonly barrelRedBandGeom = new THREE.CylinderGeometry(0.6, 0.6, 0.24, 8);
  private readonly barrelFuseGeom = new THREE.BoxGeometry(0.18, 0.24, 0.18);
  private readonly barrelRingGeom = new THREE.RingGeometry(1.15, 1.45, 20);

  private readonly barrelWoodMat = new THREE.MeshStandardMaterial({ color: 0x5d3b22, roughness: 0.9 });
  private readonly barrelIronMat = new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 0.55, metalness: 0.5 });
  private readonly barrelRedMat = new THREE.MeshStandardMaterial({
    color: 0xe53935,
    emissive: 0xb71c1c,
    emissiveIntensity: 0.45,
    roughness: 0.6,
  });
  private readonly barrelFuseMat = new THREE.MeshBasicMaterial({ color: 0xffca28 });
  private readonly barrelRingMat = new THREE.MeshBasicMaterial({
    color: 0xff5252,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  // Shared mortar shell & red impact zone geometries
  private readonly mortarShellGeom = new THREE.IcosahedronGeometry(0.52, 0);
  private readonly mortarShellMat = new THREE.MeshStandardMaterial({
    color: 0x1c1e24,
    emissive: 0xff3d00,
    emissiveIntensity: 0.75,
    roughness: 0.4,
    metalness: 0.65,
  });
  private readonly zoneFillGeom = new THREE.CircleGeometry(1, 32);
  private readonly zoneOuterRingGeom = new THREE.RingGeometry(0.9, 1.0, 32);
  private readonly greekDiscGeom = new THREE.PlaneGeometry(2, 2, 18, 18);
  private readonly greekBandMat = new THREE.MeshStandardMaterial({
    color: 0x00e676,
    emissive: 0x00c853,
    emissiveIntensity: 0.85,
    roughness: 0.45,
  });
  private readonly greekGlowMat = new THREE.MeshBasicMaterial({ color: 0xb9f6ca });

  constructor(
    scene: THREE.Scene,
    private events: EventBus
  ) {
    this.barrelRingGeom.rotateX(-Math.PI / 2);
    this.zoneFillGeom.rotateX(-Math.PI / 2);
    this.zoneOuterRingGeom.rotateX(-Math.PI / 2);
    this.greekDiscGeom.rotateX(-Math.PI / 2);
    scene.add(this.root);
  }

  /** Skill 2: Barris de Bombas — drops a minefield of explosive powder barrels behind the ship or at a dragged sea spot */
  triggerBombBarrels(
    caster: ShipEntity,
    fromRemote = false,
    aimWorldX?: number,
    aimWorldZ?: number
  ): boolean {
    if (!fromRemote) {
      if (!caster.barrelReady) return false;
      caster.barrelCooldown = BARREL_SKILL_CONFIG.cooldownDuration;
    }

    const count = 3 + Math.min(3, Math.floor(caster.stats.level / 4));
    const fx = Math.sin(caster.yaw);
    const fz = Math.cos(caster.yaw);
    const rx = Math.cos(caster.yaw);
    const rz = -Math.sin(caster.yaw);

    const sternDist = caster.stats.effectiveLength * 0.56 + 1.6;
    const damage = Math.round(72 + caster.stats.level * 18 + caster.stats.tier * 12);
    const blastRadius = BARREL_SKILL_CONFIG.blastRadius + Math.min(5, caster.stats.effectiveLength * 0.16);

    // Support drag-and-drop placement on water within 32m radius (default: deploy behind stern)
    const hasCustomTarget =
      typeof aimWorldX === 'number' &&
      typeof aimWorldZ === 'number' &&
      Number.isFinite(aimWorldX) &&
      Number.isFinite(aimWorldZ);
    let centerX = caster.x - fx * sternDist;
    let centerZ = caster.z - fz * sternDist;
    let lineAxisX = rx;
    let lineAxisZ = rz;
    let driftDirX = -fx;
    let driftDirZ = -fz;

    if (hasCustomTarget) {
      const dx = aimWorldX - caster.x;
      const dz = aimWorldZ - caster.z;
      const dist = Math.hypot(dx, dz);
      const maxDropRange = 32 + caster.stats.effectiveLength * 0.45;
      if (dist > 1.5) {
        const clamped = Math.min(maxDropRange, dist);
        const nx = dx / dist;
        const nz = dz / dist;
        centerX = caster.x + nx * clamped;
        centerZ = caster.z + nz * clamped;
        // Spread barrels perpendicularly across the aimed drop corridor
        lineAxisX = -nz;
        lineAxisZ = nx;
        driftDirX = nx;
        driftDirZ = nz;
      }
    }

    for (let i = 0; i < count; i++) {
      const spreadFrac = count === 1 ? 0 : i / (count - 1) - 0.5; // -0.5..+0.5
      const sideOffset = spreadFrac * (caster.stats.effectiveWidth * 1.45 + 4.8);
      const backOffset = Math.abs(spreadFrac) * 1.9;

      // When deployed behind stern, fan barrels backward into open sea behind the wake; when aimed, curve forward slightly
      const trailSign = hasCustomTarget ? -1 : 1;
      const bx = centerX + lineAxisX * sideOffset + driftDirX * backOffset * trailSign;
      const bz = centerZ + lineAxisZ * sideOffset + driftDirZ * backOffset * trailSign;

      const group = new THREE.Group();
      const body = new THREE.Mesh(this.barrelBodyGeom, this.barrelWoodMat);
      body.castShadow = true;
      group.add(body);

      const topHoop = new THREE.Mesh(this.barrelBandGeom, this.barrelIronMat);
      topHoop.position.y = 0.34;
      group.add(topHoop);

      const botHoop = new THREE.Mesh(this.barrelBandGeom, this.barrelIronMat);
      botHoop.position.y = -0.34;
      group.add(botHoop);

      const redBand = new THREE.Mesh(this.barrelRedBandGeom, this.barrelRedMat);
      group.add(redBand);

      const fuseMesh = new THREE.Mesh(this.barrelFuseGeom, this.barrelFuseMat);
      fuseMesh.position.y = 0.64;
      group.add(fuseMesh);

      const ringMesh = new THREE.Mesh(this.barrelRingGeom, this.barrelRingMat);
      ringMesh.position.y = 0.05;
      group.add(ringMesh);

      const visualScale = 1.05 + Math.min(0.65, caster.renderedScale * 0.18);
      group.scale.setScalar(visualScale);
      group.position.set(bx, 0, bz);
      this.root.add(group);

      this.barrels.push({
        id: nextSkillEntityId++,
        ownerId: caster.id,
        ownerIsPlayer: caster.isPlayer,
        ownerLevel: caster.stats.level,
        x: bx,
        y: 0,
        z: bz,
        vx: driftDirX * 3.4 + lineAxisX * spreadFrac * 4.5,
        vz: driftDirZ * 3.4 + lineAxisZ * spreadFrac * 4.5,
        age: 0,
        bobPhase: Math.random() * Math.PI * 2,
        damage,
        blastRadius,
        group,
        fuseMesh,
        ringMesh,
      });
    }

    this.events.emit('barrel:dropped', {
      x: centerX,
      z: centerZ,
      isPlayer: caster.isPlayer,
      level: caster.stats.level,
      scale: caster.renderedScale,
    });

    return true;
  }

  /** Skill 3: Morteiros — launches high-arc shells into the sky with red demarcated impact zones on the sea */
  triggerMortarBarrage(caster: ShipEntity, aimWorldX: number, aimWorldZ: number, fromRemote = false): boolean {
    if (!fromRemote) {
      if (!caster.mortarReady) return false;
      caster.mortarCooldown = MORTAR_SKILL_CONFIG.cooldownDuration;
    }

    const maxRange = MORTAR_SKILL_CONFIG.baseMaxRange + caster.stats.effectiveLength * 2.2;
    let dx = aimWorldX - caster.x;
    let dz = aimWorldZ - caster.z;
    let dist = Math.hypot(dx, dz);

    if (dist < 0.1) {
      const b = caster.getBroadsideDir(caster.aimSide);
      dx = b.x * 46;
      dz = b.z * 46;
      dist = 46;
    } else if (dist > maxRange) {
      dx = (dx / dist) * maxRange;
      dz = (dz / dist) * maxRange;
      dist = maxRange;
    } else if (dist < MORTAR_SKILL_CONFIG.minRange) {
      dx = (dx / dist) * MORTAR_SKILL_CONFIG.minRange;
      dz = (dz / dist) * MORTAR_SKILL_CONFIG.minRange;
    }

    const centerTargetX = caster.x + dx;
    const centerTargetZ = caster.z + dz;

    const shellCount = 3 + Math.min(4, Math.floor(caster.stats.level / 3));
    const impactRadius = MORTAR_SKILL_CONFIG.baseImpactRadius + Math.min(4.5, caster.stats.level * 0.35);
    const damage = Math.round(64 + caster.stats.level * 17 + caster.stats.tier * 10);
    const spreadRadius = shellCount <= 3 ? 6.5 : 10.5;

    const deckY =
      caster.y +
      (caster.stats.modelType === 'Rowboat' ? 1.4 : 3.2) * caster.renderedScale;

    for (let i = 0; i < shellCount; i++) {
      // First mortar lands dead-center on cursor; remaining shells spread in a tight artillery cluster around it
      let tx = centerTargetX;
      let tz = centerTargetZ;
      if (i > 0) {
        const ang = ((i - 1) / (shellCount - 1)) * Math.PI * 2 + Math.random() * 0.55;
        const r = spreadRadius * (0.55 + Math.random() * 0.5);
        tx += Math.cos(ang) * r;
        tz += Math.sin(ang) * r;
      }

      const shellMesh = new THREE.Mesh(this.mortarShellGeom, this.mortarShellMat);
      shellMesh.scale.setScalar(0.85 + Math.min(0.75, caster.stats.level * 0.07));
      shellMesh.castShadow = true;
      shellMesh.visible = false;
      this.root.add(shellMesh);

      // Red demarcated danger zone on the ocean indicating where this mortar will fall!
      const zoneGroup = new THREE.Group();
      const fillMat = new THREE.MeshBasicMaterial({
        color: 0xff1744,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const baseDisc = new THREE.Mesh(this.zoneFillGeom, fillMat);
      baseDisc.scale.setScalar(impactRadius);
      baseDisc.renderOrder = 3;
      zoneGroup.add(baseDisc);

      const outerRingMat = new THREE.MeshBasicMaterial({
        color: 0xff2a4b,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const outerRing = new THREE.Mesh(this.zoneOuterRingGeom, outerRingMat);
      outerRing.scale.setScalar(impactRadius);
      outerRing.position.y = 0.03;
      outerRing.renderOrder = 4;
      zoneGroup.add(outerRing);

      // Inner expanding red timer disc showing exact arrival countdown!
      const innerFillDisc = new THREE.Mesh(this.zoneFillGeom, outerRingMat);
      innerFillDisc.scale.setScalar(0.1);
      innerFillDisc.position.y = 0.02;
      innerFillDisc.renderOrder = 3;
      zoneGroup.add(innerFillDisc);

      zoneGroup.position.set(tx, 0.2, tz);
      this.root.add(zoneGroup);

      this.mortars.push({
        id: nextSkillEntityId++,
        ownerId: caster.id,
        ownerIsPlayer: caster.isPlayer,
        ownerLevel: caster.stats.level,
        startX: caster.x,
        startY: deckY,
        startZ: caster.z,
        targetX: tx,
        targetZ: tz,
        x: caster.x,
        y: deckY,
        z: caster.z,
        arcPeakY: 32 + Math.random() * 11 + Math.min(18, caster.stats.effectiveLength * 0.4),
        launchDelay: i * MORTAR_SKILL_CONFIG.staggerInterval,
        launched: false,
        elapsed: 0,
        flightDuration: MORTAR_SKILL_CONFIG.flightDuration + (Math.random() - 0.5) * 0.22,
        damage,
        impactRadius,
        shellMesh,
        zoneGroup,
        innerFillDisc,
        outerRingMat,
        fillMat,
      });
    }

    return true;
  }

  /** Skill 5: Barril de Fogo Grego — throws an alchemical barrel that spreads a burning wildfire slick on the sea */
  triggerGreekFireBarrel(caster: ShipEntity, aimWorldX: number, aimWorldZ: number, fromRemote = false): boolean {
    if (!fromRemote) {
      if (!caster.greekFireReady) return false;
      caster.greekFireCooldown = GREEK_FIRE_CONFIG.cooldownDuration;
    }

    const maxRange = GREEK_FIRE_CONFIG.baseMaxRange + caster.stats.effectiveLength * 1.6;
    let dx = aimWorldX - caster.x;
    let dz = aimWorldZ - caster.z;
    let dist = Math.hypot(dx, dz);

    if (dist < 0.1) {
      const b = caster.getBroadsideDir(caster.aimSide);
      dx = b.x * 38;
      dz = b.z * 38;
      dist = 38;
    } else if (dist > maxRange) {
      dx = (dx / dist) * maxRange;
      dz = (dz / dist) * maxRange;
    } else if (dist < GREEK_FIRE_CONFIG.minRange) {
      dx = (dx / dist) * GREEK_FIRE_CONFIG.minRange;
      dz = (dz / dist) * GREEK_FIRE_CONFIG.minRange;
    }

    const tx = caster.x + dx;
    const tz = caster.z + dz;
    const startY =
      caster.y + (caster.stats.modelType === 'Rowboat' ? 1.4 : 3.0) * caster.renderedScale;

    // Build flying glowing Greek Fire barrel mesh
    const mesh = new THREE.Group();
    const body = new THREE.Mesh(this.barrelBodyGeom, this.barrelWoodMat);
    body.castShadow = true;
    mesh.add(body);
    const greenBand = new THREE.Mesh(this.barrelRedBandGeom, this.greekBandMat);
    mesh.add(greenBand);
    const glowTop = new THREE.Mesh(this.barrelFuseGeom, this.greekGlowMat);
    glowTop.position.y = 0.62;
    mesh.add(glowTop);
    mesh.scale.setScalar(1.05 + Math.min(0.55, caster.renderedScale * 0.18));
    mesh.position.set(caster.x, startY, caster.z);
    this.root.add(mesh);

    const poolRadius = GREEK_FIRE_CONFIG.basePoolRadius + Math.min(2.6, caster.stats.level * 0.22);
    const tickDamage = Math.round(8 + Math.min(12, caster.stats.level) * 1.4 + caster.stats.tier * 1.5);

    this.thrownGreekBarrels.push({
      id: nextSkillEntityId++,
      ownerId: caster.id,
      ownerIsPlayer: caster.isPlayer,
      ownerLevel: caster.stats.level,
      startX: caster.x,
      startY,
      startZ: caster.z,
      targetX: tx,
      targetZ: tz,
      x: caster.x,
      y: startY,
      z: caster.z,
      elapsed: 0,
      flightDuration: GREEK_FIRE_CONFIG.throwFlightDuration,
      poolRadius,
      tickDamage,
      mesh,
    });

    this.events.emit('greekfire:thrown', {
      x: caster.x,
      y: startY,
      z: caster.z,
      isPlayer: caster.isPlayer,
    });

    return true;
  }

  private createGreekFireMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;

        ${getOceanGlslWaves()}

        void main() {
          vUv = position.xz; // -1..+1
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          float h = calcWaveHeight(worldPos.xz, uTime);
          worldPos.y = h + 0.19;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uIntensity;
        varying vec2 vUv;

        float hash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
          return fract(p.x * p.y);
        }

        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        void main() {
          float r = length(vUv);
          float angle = atan(vUv.y, vUv.x);
          // Organic fiery oil-slick border licking outward on the waves
          float wobble = (noise(vec2(angle * 2.2 + uTime * 1.1, r * 2.5 - uTime * 1.4)) - 0.5) * 0.24;
          float rr = r + wobble;
          if (rr > 1.0) discard;

          float flameN = noise(vUv * 4.2 + vec2(uTime * 1.2, -uTime * 1.6)) * 0.6
                       + noise(vUv * 8.5 + vec2(-uTime * 2.1, uTime * 1.4)) * 0.4;

          vec3 darkEdge = vec3(0.02, 0.36, 0.16);
          vec3 emerald = vec3(0.06, 0.88, 0.38);
          vec3 wildfireGold = vec3(0.84, 1.0, 0.35);

          float core = 1.0 - smoothstep(0.1, 0.96, rr);
          vec3 col = mix(darkEdge, emerald, smoothstep(0.22, 0.68, flameN + core * 0.32));
          col = mix(col, wildfireGold, smoothstep(0.64, 0.92, flameN + core * 0.4));

          float rimFlame = smoothstep(0.76, 0.94, rr) * (1.0 - smoothstep(0.94, 1.0, rr));
          col = mix(col, wildfireGold, rimFlame * 0.7);

          float alpha = (1.0 - smoothstep(0.72, 1.0, rr)) * (0.72 + flameN * 0.25) * uIntensity;
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
        }
      `,
    });
  }

  private spawnGreekFireZone(b: ThrownGreekFireBarrel): void {
    const mat = this.createGreekFireMaterial();
    const mesh = new THREE.Mesh(this.greekDiscGeom, mat);
    mesh.scale.set(b.poolRadius * 0.25, 1, b.poolRadius * 0.25);
    mesh.position.set(b.targetX, 0, b.targetZ);
    mesh.renderOrder = 3;
    this.root.add(mesh);

    this.greekFireZones.push({
      id: nextSkillEntityId++,
      ownerId: b.ownerId,
      ownerIsPlayer: b.ownerIsPlayer,
      x: b.targetX,
      z: b.targetZ,
      radius: b.poolRadius,
      age: 0,
      duration: GREEK_FIRE_CONFIG.poolDuration,
      tickDamage: b.tickDamage,
      mesh,
      mat,
    });

    this.events.emit('greekfire:burst', {
      x: b.targetX,
      z: b.targetZ,
      radius: b.poolRadius,
      isPlayer: b.ownerIsPlayer,
      level: b.ownerLevel,
      damage: b.tickDamage * 8,
    });
  }

  private onRemoteHitCb:
    | ((target: ShipEntity, damage: number, hitX: number, hitZ: number, ownerId: number) => void)
    | undefined;

  update(
    dt: number,
    time: number,
    ships: ShipEntity[],
    projectiles: Projectile[],
    onShipKilled: (victim: ShipEntity, killerId: number) => void,
    onRemoteHit?: (target: ShipEntity, damage: number, hitX: number, hitZ: number, ownerId: number) => void
  ): void {
    this.onRemoteHitCb = onRemoteHit;
    this.updateBarrels(dt, time, ships, projectiles, onShipKilled);
    this.updateMortars(dt, time, ships, onShipKilled);
    this.updateGreekFire(dt, time, ships, onShipKilled);
  }

  private updateBarrels(
    dt: number,
    time: number,
    ships: ShipEntity[],
    projectiles: Projectile[],
    onShipKilled: (victim: ShipEntity, killerId: number) => void
  ): void {
    for (let i = this.barrels.length - 1; i >= 0; i--) {
      const b = this.barrels[i];
      b.age += dt;
      if (b.age >= BARREL_SKILL_CONFIG.lifetime) {
        this.removeBarrelAt(i);
        continue;
      }

      b.vx *= Math.exp(-dt * 2.5);
      b.vz *= Math.exp(-dt * 2.5);
      b.x += b.vx * dt;
      b.z += b.vz * dt;

      const wave = sampleWave(b.x, b.z, time);
      b.y = wave.height + Math.sin(time * 3.4 + b.bobPhase) * 0.12;
      b.group.position.set(b.x, b.y, b.z);
      b.group.rotation.set(
        -Math.atan(wave.slopeZ) * 0.65,
        time * 0.5 + b.bobPhase,
        Math.atan(wave.slopeX) * 0.65
      );

      // Flicker spark fuse & pulse danger trigger ring
      const fuseScale = 0.8 + Math.sin(time * 22 + b.bobPhase) * 0.35;
      b.fuseMesh.scale.setScalar(fuseScale);
      const ringPulse = 0.92 + Math.sin(time * 5.2 + b.bobPhase) * 0.14;
      b.ringMesh.scale.setScalar(ringPulse);

      if (b.age > BARREL_SKILL_CONFIG.lifetime - 6) {
        b.group.visible = Math.floor(b.age * 8) % 2 === 0;
      }

      if (b.age < BARREL_SKILL_CONFIG.armDelay) continue;

      let detonated = false;

      // 1. Trigger when any enemy ship touches the barrel trigger zone
      for (let s = 0; s < ships.length; s++) {
        const ship = ships[s];
        if (!ship.alive || ship.isUntouchable || ship.id === b.ownerId) continue;

        const circles = ship.getHullCircles();
        for (let c = 0; c < circles.length; c++) {
          const dx = circles[c].x - b.x;
          const dz = circles[c].z - b.z;
          const trigR = circles[c].r + BARREL_SKILL_CONFIG.triggerRadius;
          if (dx * dx + dz * dz <= trigR * trigR) {
            detonated = true;
            break;
          }
        }
        if (detonated) break;
      }

      // 2. Also detonate if hit by a cannonball!
      if (!detonated) {
        for (let pIdx = 0; pIdx < projectiles.length; pIdx++) {
          const p = projectiles[pIdx];
          if (!p.active || p.y > b.y + 2.0) continue;
          const dx = p.x - b.x;
          const dz = p.z - b.z;
          const hitR = p.radius + 1.3;
          if (dx * dx + dz * dz <= hitR * hitR) {
            detonated = true;
            break;
          }
        }
      }

      if (detonated) {
        this.detonateBarrelAt(i, ships, onShipKilled);
        // Chain reactions can shrink this.barrels beyond current index i -> clamp cleanly!
        if (i > this.barrels.length) {
          i = this.barrels.length;
        }
      }
    }
  }

  /** Iterative BFS chain-reaction detonation (zero recursion, safe against array shrinking!) */
  private detonateBarrelAt(
    idx: number,
    ships: ShipEntity[],
    onShipKilled: (victim: ShipEntity, killerId: number) => void
  ): void {
    if (idx < 0 || idx >= this.barrels.length) return;

    const queue: FloatingBombBarrel[] = [this.barrels[idx]];
    this.removeBarrelAt(idx);

    while (queue.length > 0) {
      const b = queue.shift()!;

      // Collect any neighboring barrels caught in this blast BEFORE applying damage
      for (let j = this.barrels.length - 1; j >= 0; j--) {
        const other = this.barrels[j];
        if (!other) continue;
        const d = Math.hypot(other.x - b.x, other.z - b.z);
        if (d <= b.blastRadius * 0.9) {
          queue.push(other);
          this.removeBarrelAt(j);
        }
      }

      this.events.emit('barrel:exploded', {
        x: b.x,
        z: b.z,
        radius: b.blastRadius,
        isPlayer: b.ownerIsPlayer,
        level: b.ownerLevel,
        damage: b.damage,
      });

      this.applyExplosionDamage(b.x, b.z, b.blastRadius, b.damage, b.ownerId, ships, onShipKilled);
    }
  }

  private updateMortars(
    dt: number,
    time: number,
    ships: ShipEntity[],
    onShipKilled: (victim: ShipEntity, killerId: number) => void
  ): void {
    for (let i = this.mortars.length - 1; i >= 0; i--) {
      const m = this.mortars[i];

      // Keep red demarcated impact zone hugging the waves right from activation!
      const targetWaveY = getWaveHeight(m.targetX, m.targetZ, time);
      m.zoneGroup.position.set(m.targetX, targetWaveY + 0.18, m.targetZ);

      if (!m.launched) {
        m.launchDelay -= dt;
        const pulse = 0.65 + Math.sin(time * 12 + m.id) * 0.25;
        m.outerRingMat.opacity = 0.65 * pulse;
        if (m.launchDelay <= 0) {
          m.launched = true;
          // Anchor launch start on caster's live position if still alive
          const caster = ships.find((s) => s.id === m.ownerId);
          if (caster && caster.alive) {
            m.startX = caster.x;
            m.startY =
              caster.y +
              (caster.stats.modelType === 'Rowboat' ? 1.4 : 3.2) * caster.renderedScale;
            m.startZ = caster.z;
          }
          m.x = m.startX;
          m.y = m.startY;
          m.z = m.startZ;
          m.shellMesh.position.set(m.x, m.y, m.z);
          m.shellMesh.visible = true;
          this.events.emit('mortar:fired', {
            x: m.startX,
            y: m.startY,
            z: m.startZ,
            isPlayer: m.ownerIsPlayer,
            scale: caster ? caster.renderedScale : 1,
          });
        }
        continue;
      }

      m.elapsed += dt;
      const t = Math.min(1, m.elapsed / m.flightDuration);

      // High sky parabolic trajectory: straight up high into the air and crashing down onto red zone!
      m.x = m.startX + (m.targetX - m.startX) * t;
      m.z = m.startZ + (m.targetZ - m.startZ) * t;
      const linearY = m.startY * (1 - t) + targetWaveY * t;
      const arc = 4 * t * (1 - t) * m.arcPeakY;
      m.y = linearY + arc;

      m.shellMesh.position.set(m.x, m.y, m.z);
      m.shellMesh.rotation.x += dt * 9;
      m.shellMesh.rotation.z += dt * 7;

      // Red demarcated danger zone fills up smoothly from center -> outer red rim as shell descends!
      m.innerFillDisc.scale.setScalar(Math.max(0.08, t * m.impactRadius));
      m.fillMat.opacity = 0.16 + t * 0.22;
      m.outerRingMat.opacity = 0.72 + Math.sin(time * 18) * 0.18;

      if (t >= 1) {
        this.events.emit('mortar:impact', {
          x: m.targetX,
          z: m.targetZ,
          radius: m.impactRadius,
          isPlayer: m.ownerIsPlayer,
          level: m.ownerLevel,
          damage: m.damage,
        });
        this.applyExplosionDamage(
          m.targetX,
          m.targetZ,
          m.impactRadius,
          m.damage,
          m.ownerId,
          ships,
          onShipKilled
        );

        // Mortar blast also detonates any powder barrels inside the red impact area!
        for (let bIdx = this.barrels.length - 1; bIdx >= 0; bIdx--) {
          if (bIdx >= this.barrels.length) continue;
          const b = this.barrels[bIdx];
          if (Math.hypot(b.x - m.targetX, b.z - m.targetZ) <= m.impactRadius + 1.5) {
            this.detonateBarrelAt(bIdx, ships, onShipKilled);
            if (bIdx > this.barrels.length) bIdx = this.barrels.length;
          }
        }

        this.removeMortarAt(i);
      }
    }
  }

  private applyExplosionDamage(
    cx: number,
    cz: number,
    radius: number,
    baseDamage: number,
    ownerId: number,
    ships: ShipEntity[],
    onShipKilled: (victim: ShipEntity, killerId: number) => void
  ): void {
    for (let s = 0; s < ships.length; s++) {
      const target = ships[s];
      if (!target.alive || target.id === ownerId || target.isUntouchable) continue;

      const dx = target.x - cx;
      const dz = target.z - cz;
      const dist = Math.hypot(dx, dz);
      const hitLimit = radius + target.stats.hullRadius;
      if (dist > hitLimit) continue;

      const falloff = dist < radius * 0.45 ? 1.0 : Math.max(0.55, 1 - (dist / hitLimit) * 0.45);
      const dmg = Math.round(baseDamage * falloff);

      if (target.isRemoteControlled) {
        target.hitFlash = 1.0;
        this.events.emit('ship:hit', {
          shipId: target.id,
          x: target.x,
          y: target.y + 1.3,
          z: target.z,
          damage: dmg,
          isPlayer: false,
        });
        this.onRemoteHitCb?.(target, dmg, target.x, target.z, ownerId);
        continue;
      }

      const hitRes = target.applyLocalizedDamage(cx, target.y + 1.0, cz, dmg, Math.max(2.6, radius * 0.45));
      const killed = hitRes.killed;
      for (const db of hitRes.destroyed) {
        this.events.emit('block:destroyed', {
          shipId: target.id,
          x: db.x,
          y: db.y,
          z: db.z,
          partId: db.partId,
          colorHex: db.colorHex,
          detached: db.detached,
          isPlayer: target.isPlayer,
        });
      }

      const nx = dist > 0.01 ? dx / dist : 1;
      const nz = dist > 0.01 ? dz / dist : 0;
      const impulse = 14 / Math.max(0.75, Math.pow(target.stats.mass, 0.45));
      target.vx += nx * impulse;
      target.vz += nz * impulse;
      target.roll += (Math.random() < 0.5 ? 1 : -1) * 0.35;

      this.events.emit('ship:hit', {
        shipId: target.id,
        x: target.x,
        y: target.y + 1.3,
        z: target.z,
        damage: dmg,
        isPlayer: target.isPlayer,
      });

      if (killed) {
        onShipKilled(target, ownerId);
      }
    }
  }

  private updateGreekFire(
    dt: number,
    time: number,
    ships: ShipEntity[],
    onShipKilled: (victim: ShipEntity, killerId: number) => void
  ): void {
    // 1. Advance thrown Greek Fire barrels arcing through the air
    for (let i = this.thrownGreekBarrels.length - 1; i >= 0; i--) {
      const b = this.thrownGreekBarrels[i];
      b.elapsed += dt;
      const t = Math.min(1, b.elapsed / b.flightDuration);
      const targetWaveY = getWaveHeight(b.targetX, b.targetZ, time);

      b.x = b.startX + (b.targetX - b.startX) * t;
      b.z = b.startZ + (b.targetZ - b.startZ) * t;
      b.y = b.startY * (1 - t) + targetWaveY * t + 4 * t * (1 - t) * 14.5;

      b.mesh.position.set(b.x, b.y, b.z);
      b.mesh.rotation.x += dt * 7.5;
      b.mesh.rotation.z += dt * 5.2;

      if (t >= 1) {
        this.root.remove(b.mesh);
        this.thrownGreekBarrels.splice(i, 1);
        this.spawnGreekFireZone(b);
      }
    }

    // 2. Advance active Greek Fire sea slicks & ignite any ships inside/passing through!
    for (let i = this.greekFireZones.length - 1; i >= 0; i--) {
      const z = this.greekFireZones[i];
      z.age += dt;
      if (z.age >= z.duration) {
        this.root.remove(z.mesh);
        z.mat.dispose();
        this.greekFireZones.splice(i, 1);
        continue;
      }

      // Fast dramatic spread over first 0.55s, smooth burnout fade over last 1.5s
      const spreadFrac = Math.min(1, 0.25 + (z.age / 0.55) * 0.75);
      const fadeOut = z.age > z.duration - 1.5 ? Math.max(0, (z.duration - z.age) / 1.5) : 1;
      const activeR = z.radius * spreadFrac;

      z.mesh.scale.set(activeR, 1, activeR);
      z.mat.uniforms.uTime.value = time;
      z.mat.uniforms.uIntensity.value = fadeOut;

      for (let s = 0; s < ships.length; s++) {
        const ship = ships[s];
        if (!ship.alive || ship.id === z.ownerId || ship.isUntouchable) continue;
        const dx = ship.x - z.x;
        const dz = ship.z - z.z;
        const hitR = activeR + ship.stats.hullRadius * 0.7;
        if (dx * dx + dz * dz <= hitR * hitR) {
          // Refresh burning status whenever inside or sailing through the Greek Fire zone!
          ship.greekFireBurnTimer = GREEK_FIRE_CONFIG.lingeringBurnDuration;
          ship.greekFireBurnDamage = Math.max(ship.greekFireBurnDamage, z.tickDamage);
          ship.greekFireBurnOwnerId = z.ownerId;
        }
      }

      // Ignite any floating bomb barrels inside the wildfire!
      for (let bIdx = this.barrels.length - 1; bIdx >= 0; bIdx--) {
        if (bIdx >= this.barrels.length) continue;
        const bar = this.barrels[bIdx];
        if (bar.age >= BARREL_SKILL_CONFIG.armDelay && Math.hypot(bar.x - z.x, bar.z - z.z) <= activeR) {
          this.detonateBarrelAt(bIdx, ships, onShipKilled);
          if (bIdx > this.barrels.length) bIdx = this.barrels.length;
        }
      }
    }

    // 3. Tick active Greek Fire burn damage on afflicted ships
    for (let s = 0; s < ships.length; s++) {
      const ship = ships[s];
      if (!ship.alive || ship.greekFireBurnTimer <= 0) continue;
      if (ship.isUntouchable) {
        ship.greekFireBurnTimer = 0;
        continue;
      }

      ship.greekFireBurnTimer = Math.max(0, ship.greekFireBurnTimer - dt);
      ship.greekFireBurnTick -= dt;
      if (ship.greekFireBurnTick <= 0) {
        ship.greekFireBurnTick = GREEK_FIRE_CONFIG.burnTickInterval;
        const dmg = Math.max(6, ship.greekFireBurnDamage);
        if (ship.isRemoteControlled) {
          ship.hitFlash = 0.7;
          this.onRemoteHitCb?.(ship, dmg, ship.x, ship.z, ship.greekFireBurnOwnerId);
          continue;
        }
        const killed = ship.applyDamage(dmg);
        this.events.emit('ship:hit', {
          shipId: ship.id,
          x: ship.x,
          y: ship.y + 1.2,
          z: ship.z,
          damage: dmg,
          isPlayer: ship.isPlayer,
        });
        if (killed) {
          onShipKilled(ship, ship.greekFireBurnOwnerId);
        }
      }
    }
  }

  clearAll(): void {
    while (this.barrels.length > 0) {
      this.removeBarrelAt(this.barrels.length - 1);
    }
    while (this.mortars.length > 0) {
      this.removeMortarAt(this.mortars.length - 1);
    }
    while (this.thrownGreekBarrels.length > 0) {
      const tb = this.thrownGreekBarrels.pop()!;
      this.root.remove(tb.mesh);
    }
    while (this.greekFireZones.length > 0) {
      const gz = this.greekFireZones.pop()!;
      this.root.remove(gz.mesh);
      gz.mat.dispose();
    }
  }

  private removeBarrelAt(idx: number): void {
    const b = this.barrels[idx];
    this.root.remove(b.group);
    this.barrels.splice(idx, 1);
  }

  private removeMortarAt(idx: number): void {
    const m = this.mortars[idx];
    this.root.remove(m.shellMesh);
    this.root.remove(m.zoneGroup);
    m.outerRingMat.dispose();
    m.fillMat.dispose();
    this.mortars.splice(idx, 1);
  }
}
