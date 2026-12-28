import * as THREE from 'three';
import type { ShipModelType } from '../config/balance';
import { HULL_MODELS } from '../config/shipLoadout';
import type { EventBus } from '../core/EventBus';
import type { ShipFlag } from '../core/FlagGenerator';
import { DEFAULT_SHIP_STYLE, type CrewStyleId, type ShipStyle } from '../core/ShipStyle';
import type { ShipEntity } from '../simulation/ShipEntity';
import { getWaveHeight } from '../world/OceanWaveField';

export interface CrewSlot {
  x: number;
  y: number;
  z: number;
  isCaptain: boolean;
  rotY: number;
}

export interface CrewMemberRig {
  root: THREE.Group;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  baseY: number;
  phase: number;
}

export interface ShipCrewResult {
  group: THREE.Group;
  members: CrewMemberRig[];
  slots: CrewSlot[];
  disposables: Array<{ dispose: () => void }>;
}

// Shared voxel geometries for ultra-lightweight mini pirates
const HEAD_GEOM = new THREE.BoxGeometry(0.26, 0.26, 0.26);
const TORSO_GEOM = new THREE.BoxGeometry(0.32, 0.36, 0.22);
const COMPACT_BODY_GEOM = new THREE.BoxGeometry(0.36, 0.56, 0.24);
const LEG_GEOM = new THREE.BoxGeometry(0.13, 0.26, 0.14);
const ARM_GEOM = new THREE.BoxGeometry(0.11, 0.3, 0.12);
const BANDANA_GEOM = new THREE.BoxGeometry(0.29, 0.1, 0.29);
const HAT_BRIM_GEOM = new THREE.BoxGeometry(0.46, 0.08, 0.42);
const HAT_TOP_GEOM = new THREE.BoxGeometry(0.28, 0.16, 0.26);

const SKIN_MAT = new THREE.MeshStandardMaterial({ color: 0xf1c29b, roughness: 0.85 });
const SPECTRAL_SKIN_MAT = new THREE.MeshStandardMaterial({
  color: 0xa7f3d0,
  emissive: 0x10b981,
  emissiveIntensity: 0.3,
  roughness: 0.7,
});
const PANTS_MAT = new THREE.MeshStandardMaterial({ color: 0x2c2520, roughness: 0.9 });
const HAT_MAT = new THREE.MeshStandardMaterial({ color: 0x1b1d22, roughness: 0.88 });

function resolveCrewColors(flag: ShipFlag, crewStyle: CrewStyleId): { coat: string; accent: string; spectral: boolean } {
  if (crewStyle === 'corsair') {
    return { coat: '#881337', accent: '#1f2937', spectral: false };
  }
  if (crewStyle === 'navy') {
    return { coat: '#1e3a8a', accent: '#f1f5f9', spectral: false };
  }
  if (crewStyle === 'spectral') {
    return { coat: '#0f766e', accent: '#14b8a6', spectral: true };
  }
  return { coat: flag.bg, accent: flag.secondary, spectral: false };
}

function buildMiniPirate(
  isCaptain: boolean,
  coatMat: THREE.MeshStandardMaterial,
  accentMat: THREE.MeshStandardMaterial,
  scale: number,
  spectral = false,
  compactMobile = false
): CrewMemberRig {
  const skinMat = spectral ? SPECTRAL_SKIN_MAT : SKIN_MAT;
  const root = new THREE.Group();
  root.scale.setScalar(scale);

  if (compactMobile) {
    // Ultra-fast 3-draw-call pirate silhouette for 60 FPS mobile (vs 8 draw calls on desktop!)
    const body = new THREE.Mesh(COMPACT_BODY_GEOM, isCaptain ? coatMat : accentMat);
    body.position.set(0, 0.32, 0);
    root.add(body);

    const head = new THREE.Mesh(HEAD_GEOM, skinMat);
    head.position.set(0, 0.74, 0);
    root.add(head);

    const headgear = new THREE.Mesh(isCaptain ? HAT_BRIM_GEOM : BANDANA_GEOM, isCaptain ? HAT_MAT : coatMat);
    headgear.position.set(0, isCaptain ? 0.9 : 0.87, 0);
    root.add(headgear);

    const dummyPivot = new THREE.Group();
    return {
      root,
      leftArm: dummyPivot,
      rightArm: dummyPivot,
      baseY: 0,
      phase: Math.random() * Math.PI * 2,
    };
  }

  // Legs
  const leftLeg = new THREE.Mesh(LEG_GEOM, PANTS_MAT);
  leftLeg.position.set(0.08, 0.13, 0);
  leftLeg.castShadow = true;
  root.add(leftLeg);

  const rightLeg = new THREE.Mesh(LEG_GEOM, PANTS_MAT);
  rightLeg.position.set(-0.08, 0.13, 0);
  rightLeg.castShadow = true;
  root.add(rightLeg);

  // Torso
  const torso = new THREE.Mesh(TORSO_GEOM, isCaptain ? coatMat : accentMat);
  torso.position.set(0, 0.44, 0);
  torso.castShadow = true;
  root.add(torso);

  // Arms pivoted at shoulder so they can wave frantically when jumping overboard!
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(0.22, 0.56, 0);
  const leftArmMesh = new THREE.Mesh(ARM_GEOM, isCaptain ? coatMat : skinMat);
  leftArmMesh.position.set(0, -0.12, 0);
  leftArmMesh.castShadow = true;
  leftArmPivot.add(leftArmMesh);
  root.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(-0.22, 0.56, 0);
  const rightArmMesh = new THREE.Mesh(ARM_GEOM, isCaptain ? coatMat : skinMat);
  rightArmMesh.position.set(0, -0.12, 0);
  rightArmMesh.castShadow = true;
  rightArmPivot.add(rightArmMesh);
  root.add(rightArmPivot);

  // Head
  const head = new THREE.Mesh(HEAD_GEOM, skinMat);
  head.position.set(0, 0.75, 0);
  head.castShadow = true;
  root.add(head);

  if (isCaptain) {
    // Classic dark pirate tricorn hat
    const brim = new THREE.Mesh(HAT_BRIM_GEOM, HAT_MAT);
    brim.position.set(0, 0.9, 0);
    root.add(brim);
    const top = new THREE.Mesh(HAT_TOP_GEOM, HAT_MAT);
    top.position.set(0, 0.99, -0.02);
    root.add(top);
  } else {
    // Colorful pirate bandana
    const band = new THREE.Mesh(BANDANA_GEOM, coatMat);
    band.position.set(0, 0.87, 0);
    root.add(band);
  }

  return {
    root,
    leftArm: leftArmPivot,
    rightArm: rightArmPivot,
    baseY: 0,
    phase: Math.random() * Math.PI * 2,
  };
}

export function getCrewSlots(modelType: ShipModelType, tier: number): CrewSlot[] {
  if (modelType === 'Rowboat') {
    return [
      { x: 0.0, y: 0.74, z: -0.35, isCaptain: true, rotY: 0 },
      { x: 0.24, y: 0.74, z: 0.62, isCaptain: false, rotY: -0.2 },
    ];
  }

  const slots: CrewSlot[] = [
    // Captain proudly standing on raised stern quarterdeck
    { x: 0.0, y: 3.9, z: -2.45, isCaptain: true, rotY: 0 },
    // Port & Starboard cannon gunners on main deck
    { x: 1.15, y: 2.75, z: 0.65, isCaptain: false, rotY: Math.PI * 0.5 },
    { x: -1.15, y: 2.75, z: 0.65, isCaptain: false, rotY: -Math.PI * 0.5 },
    // Bow lookout
    { x: 0.0, y: 2.85, z: 2.2, isCaptain: false, rotY: 0 },
  ];

  if (tier >= 3) {
    slots.push(
      { x: 1.08, y: 2.75, z: 1.65, isCaptain: false, rotY: Math.PI * 0.45 },
      { x: -1.08, y: 2.75, z: 1.65, isCaptain: false, rotY: -Math.PI * 0.45 }
    );
  }

  if (tier >= 4) {
    slots.push(
      { x: 0.78, y: 3.85, z: -3.25, isCaptain: false, rotY: 0.3 },
      { x: -0.78, y: 3.85, z: -3.25, isCaptain: false, rotY: -0.3 }
    );
  }

  return slots;
}

export function buildShipCrew(
  modelType: ShipModelType,
  tier: number,
  flag: ShipFlag,
  shipStyle: ShipStyle = DEFAULT_SHIP_STYLE,
  compactMobile = false
): ShipCrewResult {
  const group = new THREE.Group();
  const members: CrewMemberRig[] = [];
  const disposables: Array<{ dispose: () => void }> = [];

  const colors = resolveCrewColors(flag, shipStyle.crewStyle);
  const coatMat = new THREE.MeshStandardMaterial({
    color: colors.coat,
    emissive: colors.spectral ? 0x0d9488 : 0x000000,
    emissiveIntensity: colors.spectral ? 0.25 : 0,
    roughness: 0.85,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: colors.accent,
    emissive: colors.spectral ? 0x14b8a6 : 0x000000,
    emissiveIntensity: colors.spectral ? 0.2 : 0,
    roughness: 0.85,
  });
  disposables.push(coatMat, accentMat);

  const allSlots = getCrewSlots(modelType, tier);
  const slots = compactMobile
    ? allSlots.slice(0, modelType === 'Rowboat' ? 1 : Math.min(3, allSlots.length))
    : allSlots;
  const pirateScale = modelType === 'Rowboat' ? 0.88 : 1.12;

  for (const s of slots) {
    const member = buildMiniPirate(
      s.isCaptain,
      coatMat,
      accentMat,
      pirateScale,
      colors.spectral,
      compactMobile
    );
    member.root.position.set(s.x, s.y, s.z);
    member.root.rotation.y = s.rotY;
    member.baseY = s.y;
    group.add(member.root);
    members.push(member);
  }

  return { group, members, slots, disposables };
}

interface OverboardPirate {
  rig: CrewMemberRig;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  spinX: number;
  spinZ: number;
  yaw: number;
  inWater: boolean;
  age: number;
  maxAge: number;
  disposables: Array<{ dispose: () => void }>;
}

/** Spawns & animates mini voxel pirates leaping off burning sinking ships and swimming in the ocean! */
export class OverboardCrewManager {
  private readonly root = new THREE.Group();
  private pirates: OverboardPirate[] = [];

  constructor(
    scene: THREE.Scene,
    private events: EventBus
  ) {
    scene.add(this.root);
  }

  /**
   * Flings non-captain deck crewmates overboard on heavy hull impacts (ramming, aerial crush, Dutchman breach)!
   * The Captain NEVER leaves the helm on impact.
   */
  spawnImpactEjectFromShip(
    ship: ShipEntity,
    count: number,
    pushDirX: number,
    pushDirZ: number
  ): void {
    const hull = HULL_MODELS[ship.loadout.hullId];
    if (!hull || count <= 0) return;
    const deckSlots = hull.hardpoints.crewDeck;
    const ejectCount = Math.min(count, deckSlots.length);
    if (ejectCount <= 0) return;

    const cosY = Math.cos(ship.yaw);
    const sinY = Math.sin(ship.yaw);
    const baseScale = (hull.sizeClass === 'G' ? 1.24 : hull.sizeClass === 'M' ? 1.12 : 1.02) * ship.renderedScale;

    const colors = resolveCrewColors(ship.flag, ship.shipStyle.crewStyle);
    const coatMat = new THREE.MeshStandardMaterial({ color: colors.coat, roughness: 0.85 });
    const accentMat = new THREE.MeshStandardMaterial({ color: colors.accent, roughness: 0.85 });

    const pLen = Math.hypot(pushDirX, pushDirZ) || 1;
    const pnx = pushDirX / pLen;
    const pnz = pushDirZ / pLen;

    for (let i = 0; i < ejectCount; i++) {
      // Pick distinct deck slots (preferring the last currently active crew positions)
      const slotIdx = Math.max(0, Math.min(deckSlots.length - 1, ship.activeCrew - 1 - i));
      const s = deckSlots[slotIdx];
      const lx = s.x * ship.renderedScale;
      const ly = s.y * ship.renderedScale;
      const lz = s.z * ship.renderedScale;

      const wx = ship.x + lx * cosY + lz * sinY;
      const wy = ship.y + ly + 0.35;
      const wz = ship.z - lx * sinY + lz * cosY;

      // Fling violently outward along the collision impulse + lateral scatter!
      const sideSign = Math.abs(s.x) > 0.1 ? Math.sign(s.x) : i % 2 === 0 ? 1 : -1;
      const outX = pnx * 0.72 + cosY * sideSign * 0.52 + (Math.random() - 0.5) * 0.45;
      const outZ = pnz * 0.72 - sinY * sideSign * 0.52 + (Math.random() - 0.5) * 0.45;
      const outLen = Math.hypot(outX, outZ) || 1;
      const flingSpeed = 7.2 + Math.random() * 5.2;

      const rig = buildMiniPirate(false, coatMat, accentMat, baseScale, colors.spectral);
      rig.root.position.set(wx, wy, wz);
      const jumpYaw = Math.atan2(outX, outZ);
      rig.root.rotation.y = jumpYaw;
      this.root.add(rig.root);

      this.pirates.push({
        rig,
        x: wx,
        y: wy,
        z: wz,
        vx: (outX / outLen) * flingSpeed + ship.vx * 0.35,
        vy: 6.4 + Math.random() * 4.2,
        vz: (outZ / outLen) * flingSpeed + ship.vz * 0.35,
        spinX: (Math.random() - 0.5) * 11.5,
        spinZ: (Math.random() - 0.5) * 10.5,
        yaw: jumpYaw,
        inWater: false,
        age: 0,
        maxAge: 6.0 + Math.random() * 2.0,
        disposables: i === ejectCount - 1 ? [coatMat, accentMat] : [],
      });
    }
  }

  spawnJumpFromShip(ship: ShipEntity): void {
    const hull = HULL_MODELS[ship.loadout.hullId];
    const deckSlots = hull ? hull.hardpoints.crewDeck : [];
    const crewCount = Math.min(Math.max(1, ship.visibleDeckCrew), deckSlots.length);
    const slots: CrewSlot[] = [];
    for (let i = 0; i < crewCount; i++) {
      const ds = deckSlots[i];
      slots.push({ x: ds.x, y: ds.y, z: ds.z, isCaptain: false, rotY: ds.rotY });
    }
    if (slots.length === 0) return;

    const cosY = Math.cos(ship.yaw);
    const sinY = Math.sin(ship.yaw);
    const baseScale =
      (hull?.sizeClass === 'G' ? 1.24 : hull?.sizeClass === 'M' ? 1.12 : 1.02) *
      Math.min(1.65, ship.renderedScale);

    const colors = resolveCrewColors(ship.flag, ship.shipStyle.crewStyle);
    const coatMat = new THREE.MeshStandardMaterial({ color: colors.coat, roughness: 0.85 });
    const accentMat = new THREE.MeshStandardMaterial({ color: colors.accent, roughness: 0.85 });

    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      const lx = s.x * ship.renderedScale;
      const ly = s.y * ship.renderedScale;
      const lz = s.z * ship.renderedScale;

      const wx = ship.x + lx * cosY + lz * sinY;
      const wy = ship.y + ly;
      const wz = ship.z - lx * sinY + lz * cosY;

      const sideSign = Math.abs(s.x) > 0.1 ? Math.sign(s.x) : i % 2 === 0 ? 1 : -1;
      const outX = cosY * sideSign + (Math.random() - 0.5) * 0.45;
      const outZ = -sinY * sideSign + (Math.random() - 0.5) * 0.45;
      const outLen = Math.hypot(outX, outZ) || 1;
      const jumpSpeed = 4.8 + Math.random() * 4.4 + ship.stats.effectiveWidth * 0.25;

      const rig = buildMiniPirate(false, coatMat, accentMat, baseScale, colors.spectral);
      rig.root.position.set(wx, wy, wz);
      const jumpYaw = Math.atan2(outX, outZ);
      rig.root.rotation.y = jumpYaw;
      this.root.add(rig.root);

      this.pirates.push({
        rig,
        x: wx,
        y: wy,
        z: wz,
        vx: (outX / outLen) * jumpSpeed + ship.vx * 0.25,
        vy: 5.8 + Math.random() * 3.8,
        vz: (outZ / outLen) * jumpSpeed + ship.vz * 0.25,
        spinX: (Math.random() - 0.5) * 7.5,
        spinZ: (Math.random() - 0.5) * 6.5,
        yaw: jumpYaw,
        inWater: false,
        age: 0,
        maxAge: 7.5 + Math.random() * 2.5,
        disposables: i === slots.length - 1 ? [coatMat, accentMat] : [],
      });
    }
  }

  update(dt: number, time: number): void {
    for (let i = this.pirates.length - 1; i >= 0; i--) {
      const p = this.pirates[i];
      p.age += dt;

      if (p.age >= p.maxAge) {
        this.root.remove(p.rig.root);
        for (const d of p.disposables) d.dispose();
        this.pirates.splice(i, 1);
        continue;
      }

      const waterY = getWaveHeight(p.x, p.z, time);

      if (!p.inWater) {
        // Parabolic airborne leap off the burning ship!
        p.vy -= 15.5 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;

        p.rig.root.position.set(p.x, p.y, p.z);
        p.rig.root.rotation.x += p.spinX * dt;
        p.rig.root.rotation.z += p.spinZ * dt;

        // Arms raised waving in panic while jumping!
        const flail = Math.sin(time * 24 + p.rig.phase) * 0.5;
        p.rig.leftArm.rotation.z = -2.4 + flail;
        p.rig.rightArm.rotation.z = 2.4 - flail;

        if (p.y <= waterY) {
          p.inWater = true;
          p.y = waterY - 0.35;
          p.vx *= 0.35;
          p.vz *= 0.35;
          p.rig.root.rotation.x = 0;
          p.rig.root.rotation.z = 0;
          this.events.emit('water:splash', { x: p.x, z: p.z, scale: 0.85 });
        }
      } else {
        // Swimming / treading water away from the burning wreck!
        const swimSpeed = 2.3;
        const dirX = Math.sin(p.yaw);
        const dirZ = Math.cos(p.yaw);
        p.vx += (dirX * swimSpeed - p.vx) * (1 - Math.exp(-dt * 3));
        p.vz += (dirZ * swimSpeed - p.vz) * (1 - Math.exp(-dt * 3));
        p.x += p.vx * dt;
        p.z += p.vz * dt;

        // Gentle sink-away fade near end of lifetime
        const fadeTail = p.age > p.maxAge - 1.2 ? (p.age - (p.maxAge - 1.2)) / 1.2 : 0;
        const bob = Math.sin(time * 6.5 + p.rig.phase) * 0.1;
        p.y = waterY - 0.38 + bob - fadeTail * 0.9;

        p.rig.root.position.set(p.x, p.y, p.z);
        p.rig.root.rotation.set(0.18, p.yaw, Math.sin(time * 5 + p.rig.phase) * 0.14);

        // Swimming strokes
        const stroke = Math.sin(time * 11 + p.rig.phase);
        p.rig.leftArm.rotation.x = stroke * 1.1;
        p.rig.leftArm.rotation.z = -0.35;
        p.rig.rightArm.rotation.x = -stroke * 1.1;
        p.rig.rightArm.rotation.z = 0.35;
      }
    }
  }
}
