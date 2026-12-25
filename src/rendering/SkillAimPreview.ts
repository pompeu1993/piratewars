import * as THREE from 'three';
import {
  BARREL_SKILL_CONFIG,
  DUTCHMAN_CONFIG,
  GREEK_FIRE_CONFIG,
  MORTAR_SKILL_CONFIG,
  type ShipEntity,
} from '../simulation/ShipEntity';
import type { IslandCollider } from '../world/ChunkGenerator';
import { getWaveHeight } from '../world/OceanWaveField';

export type AimableSkillId = 'dutchman' | 'barrel' | 'mortar' | 'ghost' | 'greek';

export interface SkillAimState {
  skill: AimableSkillId;
  targetX: number;
  targetZ: number;
  dirYaw: number;
  cancelled: boolean;
}

const ARC_DOT_COUNT = 10;

const SKILL_PREVIEW_COLORS: Record<AimableSkillId, number> = {
  dutchman: 0x26ffbe,
  barrel: 0xffb74d,
  mortar: 0xff5252,
  ghost: 0xb2f5ff,
  greek: 0x00e676,
};

/**
 * Lightweight 3D ocean prediction shadow preview for drag-and-drop skill aiming!
 * Shows:
 *  - Soft max-range circle centered on the player's ship
 *  - Grounded dark prediction shadow disc + glowing perimeter + pulsing center ring at drop location
 *  - Smooth ballistic arc dots (Mortar / Greek Fire / Barrels) or underwater dash shadow lane (Dutchman)
 * Zero per-frame allocations & conforms cleanly to live ocean waves.
 */
export class SkillAimPreview {
  private readonly root = new THREE.Group();
  private readonly rangeRing: THREE.Mesh;
  private readonly rangeMat: THREE.MeshBasicMaterial;

  private readonly targetGroup = new THREE.Group();
  private readonly shadowDisc: THREE.Mesh;
  private readonly shadowDiscMat: THREE.MeshBasicMaterial;
  private readonly outerRing: THREE.Mesh;
  private readonly outerRingMat: THREE.MeshBasicMaterial;
  private readonly innerPulseRing: THREE.Mesh;
  private readonly innerPulseMat: THREE.MeshBasicMaterial;

  private readonly dashLane: THREE.Mesh;
  private readonly dashLaneMat: THREE.MeshBasicMaterial;

  private readonly arcDots: THREE.Mesh[] = [];
  private readonly arcDotMat: THREE.MeshBasicMaterial;

  private active = false;

  constructor(scene: THREE.Scene) {
    this.root.visible = false;

    // 1. Max range indicator around caster
    const rangeGeom = new THREE.RingGeometry(0.975, 1.0, 48);
    rangeGeom.rotateX(-Math.PI / 2);
    this.rangeMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.rangeRing = new THREE.Mesh(rangeGeom, this.rangeMat);
    this.rangeRing.renderOrder = 4;
    this.root.add(this.rangeRing);

    // 2. Grounded dark prediction shadow + glowing tactical boundary on water
    const discGeom = new THREE.CircleGeometry(1, 32);
    discGeom.rotateX(-Math.PI / 2);
    this.shadowDiscMat = new THREE.MeshBasicMaterial({
      color: 0x04101c,
      transparent: true,
      opacity: 0.56,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.shadowDisc = new THREE.Mesh(discGeom, this.shadowDiscMat);
    this.shadowDisc.renderOrder = 5;
    this.targetGroup.add(this.shadowDisc);

    const outerGeom = new THREE.RingGeometry(0.86, 1.0, 32);
    outerGeom.rotateX(-Math.PI / 2);
    this.outerRingMat = new THREE.MeshBasicMaterial({
      color: 0xff5252,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.outerRing = new THREE.Mesh(outerGeom, this.outerRingMat);
    this.outerRing.position.y = 0.04;
    this.outerRing.renderOrder = 6;
    this.targetGroup.add(this.outerRing);

    const pulseGeom = new THREE.RingGeometry(0.42, 0.54, 24);
    pulseGeom.rotateX(-Math.PI / 2);
    this.innerPulseMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.innerPulseRing = new THREE.Mesh(pulseGeom, this.innerPulseMat);
    this.innerPulseRing.position.y = 0.06;
    this.innerPulseRing.renderOrder = 6;
    this.targetGroup.add(this.innerPulseRing);

    this.root.add(this.targetGroup);

    // 3. Underwater dash corridor shadow lane (Holandês Voador)
    const laneGeom = new THREE.PlaneGeometry(1, 1);
    laneGeom.rotateX(-Math.PI / 2);
    laneGeom.translate(0, 0, 0.5); // Extends forward along +Z from 0..1
    this.dashLaneMat = new THREE.MeshBasicMaterial({
      color: 0x052826,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.dashLane = new THREE.Mesh(laneGeom, this.dashLaneMat);
    this.dashLane.renderOrder = 5;
    this.root.add(this.dashLane);

    // 4. Dotted trajectory arc / drop path markers
    const dotGeom = new THREE.SphereGeometry(0.42, 8, 6);
    this.arcDotMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    for (let i = 0; i < ARC_DOT_COUNT; i++) {
      const m = new THREE.Mesh(dotGeom, this.arcDotMat);
      m.renderOrder = 7;
      m.visible = false;
      this.root.add(m);
      this.arcDots.push(m);
    }

    scene.add(this.root);
  }

  /** Clamps raw dragged world point into the exact valid range for each skill */
  static resolveTarget(
    skill: AimableSkillId,
    caster: ShipEntity,
    rawWorldX: number,
    rawWorldZ: number
  ): { targetX: number; targetZ: number; dirYaw: number; maxRange: number; areaRadius: number } {
    const dx = rawWorldX - caster.x;
    const dz = rawWorldZ - caster.z;
    const dist = Math.hypot(dx, dz);
    const dirYaw = dist > 0.5 ? Math.atan2(dx, dz) : caster.yaw;
    const nx = Math.sin(dirYaw);
    const nz = Math.cos(dirYaw);

    if (skill === 'dutchman') {
      const dashSpeed = DUTCHMAN_CONFIG.dashBaseSpeed + caster.stats.effectiveLength * 1.45;
      const dashDist = dashSpeed * DUTCHMAN_CONFIG.dashDuration;
      const areaRadius = Math.max(12, caster.stats.effectiveLength * 1.55);
      return {
        targetX: caster.x + nx * dashDist,
        targetZ: caster.z + nz * dashDist,
        dirYaw,
        maxRange: dashDist,
        areaRadius,
      };
    }

    if (skill === 'mortar') {
      const maxRange = MORTAR_SKILL_CONFIG.baseMaxRange + caster.stats.effectiveLength * 1.4;
      const clamped = Math.max(MORTAR_SKILL_CONFIG.minRange, Math.min(maxRange, dist));
      const areaRadius = MORTAR_SKILL_CONFIG.baseImpactRadius + Math.min(5, caster.stats.level * 0.25) + 4.5;
      return {
        targetX: caster.x + nx * clamped,
        targetZ: caster.z + nz * clamped,
        dirYaw,
        maxRange,
        areaRadius,
      };
    }

    if (skill === 'greek') {
      const maxRange = GREEK_FIRE_CONFIG.baseMaxRange + caster.stats.effectiveLength * 1.1;
      const clamped = Math.max(GREEK_FIRE_CONFIG.minRange, Math.min(maxRange, dist));
      const areaRadius = GREEK_FIRE_CONFIG.basePoolRadius + Math.min(5.5, caster.stats.level * 0.28);
      return {
        targetX: caster.x + nx * clamped,
        targetZ: caster.z + nz * clamped,
        dirYaw,
        maxRange,
        areaRadius,
      };
    }

    if (skill === 'barrel') {
      const maxRange = 32 + caster.stats.effectiveLength * 0.45;
      const clamped = Math.max(4, Math.min(maxRange, dist));
      const areaRadius = BARREL_SKILL_CONFIG.blastRadius * 0.72 + caster.stats.effectiveWidth * 0.65;
      return {
        targetX: caster.x + nx * clamped,
        targetZ: caster.z + nz * clamped,
        dirYaw,
        maxRange,
        areaRadius,
      };
    }

    // Ghost Mist (self-centered spectral aura)
    const auraR = Math.max(5.5, caster.stats.effectiveLength * 0.95);
    return {
      targetX: caster.x,
      targetZ: caster.z,
      dirYaw: caster.yaw,
      maxRange: auraR,
      areaRadius: auraR,
    };
  }

  hide(): void {
    this.active = false;
    this.root.visible = false;
  }

  get isVisible(): boolean {
    return this.active;
  }

  update(
    state: SkillAimState | null,
    caster: ShipEntity | null,
    time: number,
    colliders?: readonly IslandCollider[]
  ): void {
    if (!state || !caster || !caster.alive) {
      this.hide();
      return;
    }

    this.active = true;
    this.root.visible = true;

    const resolved = SkillAimPreview.resolveTarget(state.skill, caster, state.targetX, state.targetZ);
    const accentHex = state.cancelled ? 0xff3d57 : SKILL_PREVIEW_COLORS[state.skill];
    const pulse = 0.5 + 0.5 * Math.sin(time * 8.5);

    const casterWaveY = getWaveHeight(caster.x, caster.z, time, colliders);
    const targetWaveY = getWaveHeight(resolved.targetX, resolved.targetZ, time, colliders);

    // 1. Max-range halo around caster
    this.rangeRing.visible = state.skill !== 'ghost';
    this.rangeRing.position.set(caster.x, casterWaveY + 0.25, caster.z);
    this.rangeRing.scale.setScalar(resolved.maxRange);
    this.rangeMat.color.setHex(accentHex);
    this.rangeMat.opacity = state.cancelled ? 0.16 : 0.24;

    // 2. Dark prediction shadow disc + glowing tactical ring at predicted impact spot
    this.targetGroup.position.set(resolved.targetX, targetWaveY + 0.32, resolved.targetZ);
    this.targetGroup.scale.setScalar(resolved.areaRadius);
    this.shadowDiscMat.color.setHex(state.cancelled ? 0x2a080c : 0x04111d);
    this.shadowDiscMat.opacity = state.cancelled ? 0.45 : 0.58;
    this.outerRingMat.color.setHex(accentHex);
    this.outerRingMat.opacity = state.cancelled ? 0.55 : 0.85 + pulse * 0.12;
    this.innerPulseMat.color.setHex(accentHex);
    this.innerPulseMat.opacity = state.cancelled ? 0.25 : 0.5 + pulse * 0.25;
    const innerScale = 0.45 + pulse * 0.42;
    this.innerPulseRing.scale.setScalar(innerScale);

    // 3. Underwater dash corridor lane (Dutchman) vs Ballistic arc dots (Mortar / Greek / Barrel)
    if (state.skill === 'dutchman') {
      this.dashLane.visible = true;
      this.dashLane.position.set(caster.x, casterWaveY + 0.28, caster.z);
      this.dashLane.rotation.set(0, resolved.dirYaw, 0);
      const laneW = Math.max(3.6, caster.stats.effectiveWidth * 1.4);
      this.dashLane.scale.set(laneW, 1, resolved.maxRange);
      this.dashLaneMat.color.setHex(state.cancelled ? 0x3b0c12 : 0x063834);
      this.dashLaneMat.opacity = state.cancelled ? 0.35 : 0.52;

      for (let i = 0; i < this.arcDots.length; i++) {
        const frac = (i + 1) / (this.arcDots.length + 1);
        const mx = caster.x + (resolved.targetX - caster.x) * frac;
        const mz = caster.z + (resolved.targetZ - caster.z) * frac;
        const my = getWaveHeight(mx, mz, time, colliders) + 0.48;
        this.arcDots[i].visible = true;
        this.arcDots[i].position.set(mx, my, mz);
        this.arcDots[i].scale.setScalar(0.85 + 0.35 * Math.sin(time * 9 - i * 0.8));
      }
      this.arcDotMat.color.setHex(accentHex);
      this.arcDotMat.opacity = state.cancelled ? 0.4 : 0.82;
    } else if (state.skill === 'mortar' || state.skill === 'greek' || state.skill === 'barrel') {
      this.dashLane.visible = false;
      const peakH = state.skill === 'mortar' ? 24 : state.skill === 'greek' ? 11 : 4.5;
      for (let i = 0; i < this.arcDots.length; i++) {
        const frac = (i + 1) / (this.arcDots.length + 1);
        const mx = caster.x + (resolved.targetX - caster.x) * frac;
        const mz = caster.z + (resolved.targetZ - caster.z) * frac;
        const baseH = casterWaveY + (targetWaveY - casterWaveY) * frac + 1.2;
        const arcY = baseH + 4 * peakH * frac * (1 - frac);
        this.arcDots[i].visible = true;
        this.arcDots[i].position.set(mx, arcY, mz);
        this.arcDots[i].scale.setScalar(0.7 + 0.35 * Math.sin(time * 8 - i * 0.7));
      }
      this.arcDotMat.color.setHex(accentHex);
      this.arcDotMat.opacity = state.cancelled ? 0.35 : 0.78;
    } else {
      this.dashLane.visible = false;
      for (let i = 0; i < this.arcDots.length; i++) {
        this.arcDots[i].visible = false;
      }
    }
  }
}
