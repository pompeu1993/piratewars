import * as THREE from 'three';
import { FACTIONS } from '../config/factions';
import type { AssetManager } from '../core/AssetManager';
import { drawFlagOnCanvas } from '../core/FlagGenerator';
import { shipStyleSignature } from '../core/ShipStyle';
import type { ShipEntity } from '../simulation/ShipEntity';
import type { IslandCollider } from '../world/ChunkGenerator';
import { getWaveHeight } from '../world/OceanWaveField';
import { VOXEL_SIZE } from '../core/ShipBlueprint';
import {
  buildModularShipVisual,
  facingToYaw,
  type ModularShipVisualResult,
} from './ModularShipBuilder';

interface RepairCageSlot {
  mesh: THREE.LineSegments;
  mat: THREE.LineBasicMaterial;
}

interface ShipVisual {
  root: THREE.Group;
  hullPivot: THREE.Group;
  blueprintVersion: number;
  modular: ModularShipVisualResult;
  repairCages: RepairCageSlot[];
  aimIndicator: THREE.Group | null;
  aimMaterials: THREE.MeshBasicMaterial[];
  ringMesh: THREE.Mesh;
  hpBarBg: THREE.Mesh | null;
  hpBarFill: THREE.Mesh | null;
  labelSprite: THREE.Sprite;
  labelCanvas: HTMLCanvasElement;
  labelTexture: THREE.CanvasTexture;
  renderedLabelLevel: number;
  renderedLabelName: string;
  renderedIsLeader: boolean;
  renderedGhostMist: boolean;
  visualAppearanceKey: string;
}

export class ShipRenderer {
  private visuals = new Map<number, ShipVisual>();
  private readonly container = new THREE.Group();
  private readonly ringGeom: THREE.RingGeometry;
  private readonly hpBgGeom = new THREE.PlaneGeometry(3.2, 0.36);
  private readonly hpFillGeom = new THREE.PlaneGeometry(3.04, 0.22);
  private readonly repairCageGeom = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.42, 1.42, 1.42));
  // Pre-allocated scratch objects -> ZERO per-frame GC spikes on mobile!
  private readonly aliveIds = new Set<number>();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpAxisY = new THREE.Vector3(0, 1, 0);
  private readonly isTouchDevice: boolean;
  private readonly shipCullDistSq: number;
  private readonly detailCullDistSq: number;

  constructor(
    scene: THREE.Scene,
    assets: AssetManager,
    isTouchDevice = false
  ) {
    void assets;
    this.isTouchDevice = isTouchDevice;
    this.shipCullDistSq = isTouchDevice ? 265 * 265 : 420 * 420;
    this.detailCullDistSq = isTouchDevice ? 75 * 75 : 145 * 145;
    this.ringGeom = new THREE.RingGeometry(0.88, 1.0, isTouchDevice ? 18 : 28);
    this.ringGeom.rotateX(-Math.PI / 2);
    scene.add(this.container);
  }

  /** Exposes live 3D block pick targets + root transform for the interactive Shipyard 3D Voxel Editor! */
  getShipPickData(
    shipId: number
  ): { root: THREE.Group; hullPivot: THREE.Group; pickMeshes: readonly THREE.Object3D[] } | null {
    const vis = this.visuals.get(shipId);
    if (!vis) return null;
    return {
      root: vis.root,
      hullPivot: vis.hullPivot,
      pickMeshes: vis.modular.pickMeshes,
    };
  }

  sync(
    ships: ShipEntity[],
    playerShip: ShipEntity | null,
    camera: THREE.Camera,
    time: number,
    hideAimIndicator = false,
    colliders?: readonly IslandCollider[],
    renderAlpha = 1.0,
    hideCrew = false
  ): void {
    this.aliveIds.clear();
    const a = Math.max(0, Math.min(1, renderAlpha));
    const refX = playerShip ? playerShip.prevX + (playerShip.x - playerShip.prevX) * a : camera.position.x;
    const refZ = playerShip ? playerShip.prevZ + (playerShip.z - playerShip.prevZ) * a : camera.position.z;

    for (let i = 0; i < ships.length; i++) {
      const ship = ships[i];
      this.aliveIds.add(ship.id);
      let vis = this.visuals.get(ship.id);
      const visibleCrew = hideCrew ? 0 : ship.activeCrew;
      const appearanceKey = `${ship.faction}|${visibleCrew}|${shipStyleSignature(ship.shipStyle)}|${ship.flag.bg}|${ship.flag.secondary}|${ship.flag.emblemColor}|${ship.flag.pattern}|${ship.flag.emblem}`;

      if (
        !vis ||
        vis.blueprintVersion !== ship.blueprintVersion ||
        vis.visualAppearanceKey !== appearanceKey
      ) {
        if (vis) {
          this.disposeVisual(vis);
        }
        vis = this.buildVisual(ship, appearanceKey, visibleCrew);
        this.visuals.set(ship.id, vis);
      }

      const dx = ship.x - refX;
      const dz = ship.z - refZ;
      const distSq = dx * dx + dz * dz;
      this.updateVisual(vis, ship, playerShip, camera, time, hideAimIndicator, distSq, colliders, a);
    }

    // Remove visuals for despawned ships
    for (const [id, vis] of this.visuals) {
      if (!this.aliveIds.has(id)) {
        this.disposeVisual(vis);
        this.visuals.delete(id);
      }
    }
  }

  private buildVisual(ship: ShipEntity, visualAppearanceKey: string, visibleCrew: number): ShipVisual {
    const root = new THREE.Group();
    const hullPivot = new THREE.Group();
    root.add(hullPivot);

    // Build real Robocraft / Crossout 3D modular voxel ship (deck crewmates hidden while editing in Shipyard!)
    const modular = buildModularShipVisual(
      ship.blueprint.blocks,
      ship.faction,
      ship.flag,
      ship.shipStyle,
      this.isTouchDevice,
      visibleCrew
    );
    hullPivot.add(modular.group);

    // Waterline identification ring (teal/gold for player, threat-colored for enemies)
    const ringMat = new THREE.MeshBasicMaterial({
      color: ship.isPlayer ? 0x64ffda : 0xff5252,
      transparent: true,
      opacity: ship.isPlayer ? 0.5 : 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(this.ringGeom, ringMat);
    ringMesh.position.y = 0.18;
    root.add(ringMesh);

    // Player lateral broadside aim indicator (clear perpendicular firing guide on the sea)
    let aimIndicator: THREE.Group | null = null;
    const aimMaterials: THREE.MeshBasicMaterial[] = [];
    if (ship.isPlayer) {
      aimIndicator = new THREE.Group();
      const arrowMat = new THREE.MeshBasicMaterial({
        color: 0xfff59d,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      aimMaterials.push(arrowMat);

      const chevronGeom = new THREE.ConeGeometry(0.75, 1.6, 3);
      chevronGeom.rotateZ(-Math.PI / 2);
      const chevron = new THREE.Mesh(chevronGeom, arrowMat);
      chevron.scale.set(1, 0.2, 1);
      chevron.position.set(5.4, 0.26, 0);
      aimIndicator.add(chevron);

      const centerLineGeom = new THREE.PlaneGeometry(4.4, 0.2);
      centerLineGeom.rotateX(-Math.PI / 2);
      const centerLine = new THREE.Mesh(centerLineGeom, arrowMat);
      centerLine.position.set(2.6, 0.24, 0);
      aimIndicator.add(centerLine);

      const sideRailGeom = new THREE.PlaneGeometry(3.2, 0.11);
      sideRailGeom.rotateX(-Math.PI / 2);
      const foreRail = new THREE.Mesh(sideRailGeom, arrowMat);
      foreRail.position.set(2.0, 0.23, 1.35);
      aimIndicator.add(foreRail);
      const aftRail = new THREE.Mesh(sideRailGeom, arrowMat);
      aftRail.position.set(2.0, 0.23, -1.35);
      aimIndicator.add(aftRail);

      root.add(aimIndicator);
    }

    // Floating HP bar for enemies
    let hpBarBg: THREE.Mesh | null = null;
    let hpBarFill: THREE.Mesh | null = null;
    if (!ship.isPlayer) {
      hpBarBg = new THREE.Mesh(
        this.hpBgGeom,
        new THREE.MeshBasicMaterial({ color: 0x0b1622, transparent: true, opacity: 0.78, depthTest: false })
      );
      hpBarBg.renderOrder = 10;

      hpBarFill = new THREE.Mesh(
        this.hpFillGeom,
        new THREE.MeshBasicMaterial({ color: 0xff5252, depthTest: false })
      );
      hpBarFill.position.z = 0.01;
      hpBarFill.renderOrder = 11;
      hpBarBg.add(hpBarFill);
      root.add(hpBarBg);
    }

    // Subtle faded overhead nameplate (custom flag + faction icon + player/bot name + ship power)
    const labelCanvas = document.createElement('canvas');
    labelCanvas.width = this.isTouchDevice ? 256 : 512;
    labelCanvas.height = this.isTouchDevice ? 56 : 112;
    const labelTexture = new THREE.CanvasTexture(labelCanvas);
    labelTexture.colorSpace = THREE.SRGBColorSpace;
    labelTexture.minFilter = THREE.LinearFilter;
    const labelMat = new THREE.SpriteMaterial({
      map: labelTexture,
      transparent: true,
      opacity: ship.isPlayer ? 0.58 : 0.48,
      depthWrite: false,
      depthTest: true,
    });
    const labelSprite = new THREE.Sprite(labelMat);
    labelSprite.renderOrder = 9;
    root.add(labelSprite);

    this.drawNameplate(labelCanvas, labelTexture, ship);

    // Pooled local-space 3D repair scaffold cages attached to hullPivot (moves & pitches with the ship!)
    const repairCages: RepairCageSlot[] = [];
    for (let c = 0; c < 6; c++) {
      const mat = new THREE.LineBasicMaterial({
        color: 0x64ffda,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.LineSegments(this.repairCageGeom, mat);
      mesh.visible = false;
      hullPivot.add(mesh);
      repairCages.push({ mesh, mat });
    }

    this.container.add(root);

    return {
      root,
      hullPivot,
      blueprintVersion: ship.blueprintVersion,
      modular,
      repairCages,
      aimIndicator,
      aimMaterials,
      ringMesh,
      hpBarBg,
      hpBarFill,
      labelSprite,
      labelCanvas,
      labelTexture,
      renderedLabelLevel: ship.stats.level,
      renderedLabelName: ship.name,
      renderedIsLeader: ship.isRankLeader,
      renderedGhostMist: false,
      visualAppearanceKey,
    };
  }

  private drawNameplate(
    canvas: HTMLCanvasElement,
    texture: THREE.CanvasTexture,
    ship: ShipEntity
  ): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = 512;
    const h = 112;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (canvas.width !== w) {
      ctx.scale(canvas.width / w, canvas.height / h);
    }

    const fDef = FACTIONS[ship.faction];
    const nameText = `${fDef.badgeIcon} ${ship.name}`;
    const levelText = `CPU ${ship.metrics?.totalCpu ?? 60}`;
    const flagW = 40;
    const flagH = 27;
    const gap = 12;

    ctx.textBaseline = 'middle';
    ctx.font = '700 28px "Segoe UI", system-ui, sans-serif';
    const nameWidth = ctx.measureText(nameText).width;
    ctx.font = '700 23px "Segoe UI", system-ui, sans-serif';
    const lvlWidth = ctx.measureText(levelText).width;

    const totalW = flagW + gap + nameWidth + gap + lvlWidth;
    const startX = (w - totalW) * 0.5;
    const cy = ship.isRankLeader ? h * 0.66 : h * 0.52;

    // Subtle Man-o'-War #1 crown/skull title above the leader's name
    if (ship.isRankLeader) {
      ctx.save();
      ctx.shadowColor = 'rgba(4, 15, 26, 0.9)';
      ctx.shadowBlur = 6;
      ctx.font = '800 20px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = '#ffd54f';
      const title = "☠ MAN-O'-WAR";
      const tw = ctx.measureText(title).width;
      ctx.fillText(title, (w - tw) * 0.5, h * 0.25);
      ctx.restore();
    }

    // Personalized pirate flag
    drawFlagOnCanvas(ctx, ship.flag, startX, cy - flagH * 0.5, flagW, flagH);

    // Subtle soft shadow for readability without heavy box
    ctx.shadowColor = 'rgba(4, 15, 26, 0.85)';
    ctx.shadowBlur = 7;
    ctx.shadowOffsetY = 2;

    // Player / Remote Human Captain / Bot name
    ctx.font = '700 28px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = ship.isRankLeader
      ? '#fff3c4'
      : ship.isPlayer
        ? '#e8fff9'
        : ship.isRemotePlayer
          ? '#a5f3fc'
          : '#f1f6f9';
    ctx.fillText(nameText, startX + flagW + gap, cy);

    // Ship level right beside the name
    ctx.font = '700 23px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = '#ffe082';
    ctx.fillText(levelText, startX + flagW + gap + nameWidth + gap, cy + 1);

    ctx.shadowBlur = 0;
    texture.needsUpdate = true;
  }

  private updateVisual(
    vis: ShipVisual,
    ship: ShipEntity,
    playerShip: ShipEntity | null,
    camera: THREE.Camera,
    time: number,
    hideAimIndicator: boolean,
    distSq: number,
    colliders?: readonly IslandCollider[],
    alpha = 1.0
  ): void {
    // Distance frustum/fog culling: completely hide & skip work for ships hidden past horizon fog!
    if (!ship.isPlayer && distSq > this.shipCullDistSq) {
      vis.root.visible = false;
      return;
    }
    vis.root.visible = true;
    const isNearDetail = ship.isPlayer || ship.isRemotePlayer || distSq < this.detailCullDistSq;

    // AAA Fixed-Timestep Render Interpolation -> zero micro-judder at 60/90/120/144Hz+ (snap on teleports!)
    const dPrevX = ship.x - ship.prevX;
    const dPrevZ = ship.z - ship.prevZ;
    const a = dPrevX * dPrevX + dPrevZ * dPrevZ > 900 ? 1.0 : alpha;
    const ix = ship.prevX + dPrevX * a;
    const iy = ship.prevY + (ship.y - ship.prevY) * a;
    const iz = ship.prevZ + dPrevZ * a;
    const rawDyaw = ship.yaw - ship.prevYaw;
    const shortDyaw = ((((rawDyaw + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
    const iyaw = ship.prevYaw + shortDyaw * a;
    const ipitch = ship.prevPitch + (ship.pitch - ship.prevPitch) * a;
    const iroll = ship.prevRoll + (ship.roll - ship.prevRoll) * a;
    const iscale = ship.prevScale + (ship.renderedScale - ship.prevScale) * a;

    vis.root.position.set(ix, iy + ship.heaveDip * 0.35, iz);
    vis.root.rotation.set(0, iyaw, 0);

    // Elastic AAA growth squash-and-stretch + subtle waterline heave compression on splashdown!
    const bounce = Math.sin(ship.growthBounce * Math.PI) * 0.16;
    const heaveSquash = Math.max(-0.08, Math.min(0.08, ship.heaveDip * 0.065));
    const sx = iscale * (1 + bounce - heaveSquash * 0.55);
    const sy = iscale * (1 + bounce * 1.35 + heaveSquash);
    const sz = iscale * (1 + bounce - heaveSquash * 0.45);
    vis.hullPivot.scale.set(sx, sy, sz);

    // Spring-driven pitch, roll, and lateral recoil kick + heel opposite to firing broadside
    const recoilRoll = ship.recoilOffset * 0.1 * ship.recoilSide;
    vis.hullPivot.rotation.set(ipitch, 0, iroll + recoilRoll);
    vis.hullPivot.position.set(-ship.recoilOffset * 0.26 * iscale * ship.recoilSide, 0, 0);

    // Real-time O(1) block-by-block destruction visibility + elastic crew-repair pop-in animation!
    let cageSlot = 0;
    for (let i = 0; i < vis.modular.blockVisuals.length; i++) {
      const bv = vis.modular.blockVisuals[i];
      const runtimeBlock = ship.blocks[bv.idx];
      const alive = Boolean(runtimeBlock && runtimeBlock.alive);
      bv.group.visible = alive;
      if (!alive || !runtimeBlock) continue;

      const baseY = (bv.y + 0.5) * VOXEL_SIZE;
      const baseYaw = facingToYaw(runtimeBlock.facing);

      if (runtimeBlock.repairAnim > 0 && runtimeBlock.repairAnim < 1) {
        // Elastic pop-in + drop-settle + subtle twist-lock as crew rebuilds the block!
        const t = runtimeBlock.repairAnim;
        const inv = 1 - t;
        const eased = 1 - inv * inv * inv;
        const popScale =
          t < 0.68
            ? 0.14 + (t / 0.68) * 1.06
            : 1.2 - ((t - 0.68) / 0.32) * 0.2;
        bv.group.scale.set(popScale, popScale * (0.85 + 0.15 * eased), popScale);
        bv.group.position.y = baseY + inv * inv * 0.72;
        bv.group.rotation.y = baseYaw + inv * inv * 0.38;

        // Glowing emerald -> gold scaffold wireframe locked onto the moving, pitching ship!
        if (cageSlot < vis.repairCages.length) {
          const cage = vis.repairCages[cageSlot++];
          cage.mesh.visible = true;
          cage.mesh.position.set(bv.x * VOXEL_SIZE, bv.group.position.y, bv.z * VOXEL_SIZE);
          const cageScale = 1.28 - t * 0.24 + Math.sin(t * Math.PI * 3) * 0.04;
          cage.mesh.scale.setScalar(cageScale);
          cage.mesh.rotation.set(0, baseYaw + inv * 0.55, 0);
          cage.mat.opacity = Math.sin(t * Math.PI) * 0.95;
          cage.mat.color.setHex(t < 0.45 ? 0x64ffda : 0xffd54f);
        }
      } else if (runtimeBlock.repairPulse > 0.01) {
        // Gentle hammer-mend micro-pulse while crew repairs an intact damaged block
        const p = runtimeBlock.repairPulse;
        const bump = 1 + Math.sin(p * Math.PI) * 0.075;
        bv.group.scale.setScalar(bump);
        bv.group.position.y = baseY;
        bv.group.rotation.y = baseYaw;

        if (p > 0.15 && cageSlot < vis.repairCages.length) {
          const cage = vis.repairCages[cageSlot++];
          cage.mesh.visible = true;
          cage.mesh.position.set(bv.x * VOXEL_SIZE, baseY, bv.z * VOXEL_SIZE);
          cage.mesh.scale.setScalar(1.06 + Math.sin(p * Math.PI) * 0.06);
          cage.mesh.rotation.set(0, baseYaw, 0);
          cage.mat.opacity = Math.sin(p * Math.PI) * 0.62;
          cage.mat.color.setHex(0x34d399);
        }
      } else {
        if (bv.group.scale.x !== 1 || bv.group.scale.y !== 1) bv.group.scale.setScalar(1);
        if (bv.group.position.y !== baseY) bv.group.position.y = baseY;
        if (bv.group.rotation.y !== baseYaw) bv.group.rotation.y = baseYaw;
      }
    }
    for (; cageSlot < vis.repairCages.length; cageSlot++) {
      vis.repairCages[cageSlot].mesh.visible = false;
    }

    // AAA multi-harmonic organic wind gusts, luffing sail flutter at low speed, and smooth yardarm turn trim!
    const speed = Math.hypot(ship.vx, ship.vz);
    const speedNorm = Math.min(1.25, speed / Math.max(1, ship.stats.maxSpeed));
    const windGust =
      Math.sin(time * 2.6 + ship.id * 1.7) * 0.055 +
      Math.sin(time * 6.4 + ship.id * 2.9) * (0.045 * (1 - Math.min(1, speedNorm) * 0.55));
    const targetBillow = 0.72 + Math.min(1.2, speedNorm) * 0.66 + windGust;
    ship.smoothSailBillow += (targetBillow - ship.smoothSailBillow) * 0.16;
    for (let i = 0; i < vis.modular.sailBillows.length; i++) {
      vis.modular.sailBillows[i].scale.z = ship.smoothSailBillow;
    }
    const targetBrace = -ship.angularVel * 0.16;
    ship.smoothYardBrace += (targetBrace - ship.smoothYardBrace) * 0.14;
    for (let i = 0; i < vis.modular.yardPivots.length; i++) {
      vis.modular.yardPivots[i].rotation.y = ship.smoothYardBrace;
    }
    const pennantFreq = 5.6 + speedNorm * 4.8;
    for (let i = 0; i < vis.modular.pennants.length; i++) {
      const pPhase = time * pennantFreq + ship.id * 1.3 + i * 1.7;
      vis.modular.pennants[i].rotation.y =
        Math.sin(pPhase) * 0.24 + Math.sin(pPhase * 1.85) * 0.09 - ship.angularVel * 0.2;
    }

    // Phantom Mist material translucency toggle (transforms whole ship into ethereal untargetable mist!)
    if (vis.renderedGhostMist !== ship.isGhostMistActive) {
      vis.renderedGhostMist = ship.isGhostMistActive;
      for (const mat of vis.modular.ghostFadeMaterials) {
        if (ship.isGhostMistActive) {
          mat.transparent = true;
          mat.opacity = 0.24;
          mat.depthWrite = false;
        } else {
          mat.transparent = false;
          mat.opacity = 1.0;
          mat.depthWrite = true;
        }
        mat.needsUpdate = true;
      }
    }

    // Hit flash / burning wreck / <50% HP fire / Greek Fire burn / Ghost Mist / Dutchman spectral glow
    const hpRatio = ship.hp / Math.max(1, ship.stats.maxHp);
    for (const mat of vis.modular.hullEmissiveMaterials) {
      if (!ship.alive) {
        const firePulse = 0.45 + Math.sin(time * 16 + ship.id) * 0.2;
        const fade = Math.max(0, 1 - ship.sinkProgress * 1.15);
        mat.emissive.setHex(0xff4500);
        mat.emissiveIntensity = firePulse * fade;
      } else if (ship.isGhostMistActive) {
        mat.emissive.setHex(0x80f0ff);
        mat.emissiveIntensity = 0.62 + Math.sin(time * 9) * 0.14;
      } else if (ship.isDutchmanActive) {
        mat.emissive.setHex(0x1de9b6);
        mat.emissiveIntensity = 0.45 + Math.sin(time * 12) * 0.15;
      } else if (ship.hitFlash > 0.01) {
        mat.emissive.setHex(0xff7755);
        mat.emissiveIntensity = ship.hitFlash * 0.65;
      } else if (ship.greekFireBurnTimer > 0) {
        mat.emissive.setHex(0x00e676);
        mat.emissiveIntensity = 0.35 + Math.sin(time * 18 + ship.id) * 0.16;
      } else if (hpRatio < 0.5) {
        mat.emissive.setHex(0xff5722);
        mat.emissiveIntensity = (0.16 + (0.5 - hpRatio) * 0.48) * (0.75 + Math.sin(time * 15 + ship.id) * 0.25);
      } else {
        mat.emissiveIntensity = 0;
      }
    }

    // Hide hull while deep underwater during dash; keep ghostly surface ring tracking its position
    vis.hullPivot.visible = ship.dutchmanPhase !== 'dashing';

    // Scale waterline ring to hull footprint (stays on ocean surface even when airborne or submerged!)
    const ringRadius = Math.max(ship.stats.effectiveWidth, ship.stats.effectiveLength) * 0.56;
    const waveSurfaceY = getWaveHeight(ix, iz, time, colliders);
    vis.ringMesh.position.y = waveSurfaceY - iy + 0.18;
    const ringMat = vis.ringMesh.material as THREE.MeshBasicMaterial;
    if (ship.isGhostMistActive) {
      const pulse = 1 + Math.sin(time * 8) * 0.14;
      vis.ringMesh.scale.set(ringRadius * 1.3 * pulse, 1, ringRadius * 1.3 * pulse);
      ringMat.color.setHex(0xb2f5ff);
      ringMat.opacity = 0.65;
      vis.ringMesh.visible = true;
    } else if (ship.isDutchmanActive) {
      const pulse = 1 + Math.sin(time * 14) * 0.16;
      vis.ringMesh.scale.set(ringRadius * 1.25 * pulse, 1, ringRadius * 1.25 * pulse);
      ringMat.color.setHex(0x26ffbe);
      ringMat.opacity = ship.dutchmanPhase === 'dashing' ? 0.78 : 0.68;
      vis.ringMesh.visible = true;
    } else {
      vis.ringMesh.scale.set(ringRadius, 1, ringRadius);
      vis.ringMesh.visible = ship.alive;
      if (ship.isPlayer) {
        ringMat.color.setHex(0x64ffda);
        ringMat.opacity = 0.5;
      } else if (!playerShip) {
        ringMat.opacity = 0.34;
        ringMat.color.setHex(ship.isRankLeader ? 0xffd54f : 0xffb74d);
      } else {
        ringMat.opacity = 0.45;
        if (ship.stats.effectiveLength < playerShip.stats.effectiveLength * 0.85) {
          ringMat.color.setHex(0x69f0ae); // Prey (smaller)
        } else if (ship.stats.effectiveLength > playerShip.stats.effectiveLength * 1.2) {
          ringMat.color.setHex(0xff3d57); // Danger (larger)
        } else {
          ringMat.color.setHex(0xffb74d); // Equal rival
        }
      }
    }

    // Position player cannon aim indicator (follows nearest enemy on mobile, lateral broadside on desktop!)
    if (vis.aimIndicator) {
      vis.aimIndicator.visible = !hideAimIndicator && ship.alive && !ship.isDutchmanActive && !ship.isGhostMistActive;
      const aimScale = 0.82 + ship.stats.effectiveLength * 0.065;
      if (ship.aimOverrideYaw !== null) {
        // Local +X points along world (yaw + PI/2); rotate smoothly so chevron points straight at locked enemy!
        const relAngle = ship.aimOverrideYaw - ship.yaw - Math.PI * 0.5;
        const offsetDist = ship.stats.effectiveWidth * 0.52;
        vis.aimIndicator.position.set(
          Math.cos(relAngle) * offsetDist,
          waveSurfaceY - ship.y + 0.24,
          -Math.sin(relAngle) * offsetDist
        );
        vis.aimIndicator.rotation.set(0, relAngle, 0);
        vis.aimIndicator.scale.set(aimScale, aimScale, aimScale);
      } else {
        const xOff = ship.stats.effectiveWidth * 0.55 * ship.aimSide;
        vis.aimIndicator.position.set(xOff, waveSurfaceY - ship.y + 0.24, 0);
        vis.aimIndicator.rotation.set(0, 0, 0);
        vis.aimIndicator.scale.set(aimScale * ship.aimSide, aimScale, aimScale);
      }
      const aimHex = ship.isReloading ? 0xff8a65 : ship.aimOverrideYaw !== null ? 0x64ffda : 0xfff59d;
      const aimOp = ship.isReloading ? 0.3 : 0.78;
      for (let i = 0; i < vis.aimMaterials.length; i++) {
        vis.aimMaterials[i].color.setHex(aimHex);
        vis.aimMaterials[i].opacity = aimOp;
      }
    }

    // Redraw overhead nameplate when ship level, captain name, or #1 Man-o'-War leader status changes
    if (
      vis.renderedLabelLevel !== ship.stats.level ||
      vis.renderedLabelName !== ship.name ||
      vis.renderedIsLeader !== ship.isRankLeader
    ) {
      vis.renderedLabelLevel = ship.stats.level;
      vis.renderedLabelName = ship.name;
      vis.renderedIsLeader = ship.isRankLeader;
      (vis.labelSprite.material as THREE.SpriteMaterial).opacity = ship.isRankLeader
        ? 0.72
        : ship.isPlayer
          ? 0.68
          : 0.48;
      this.drawNameplate(vis.labelCanvas, vis.labelTexture, ship);
    }

    const baseTopHeight = (vis.modular.topHeight + 0.55) * iscale;

    // Subtle overhead nameplate (hidden while submerged underwater)
    vis.labelSprite.visible = ship.alive && !ship.isUnderwater;
    if (vis.labelSprite.visible) {
      const spriteW = 7.4 + ship.stats.effectiveLength * 0.34;
      const spriteH = spriteW * (vis.labelCanvas.height / vis.labelCanvas.width);
      vis.labelSprite.scale.set(spriteW, spriteH, 1);
      vis.labelSprite.position.set(0, baseTopHeight + 1.05, 0);
    }

    // Enemy floating billboard HP bar (positioned cleanly right underneath the nameplate)
    if (vis.hpBarBg && vis.hpBarFill) {
      vis.hpBarBg.visible = ship.alive && ship.hp < ship.stats.maxHp && isNearDetail;
      if (vis.hpBarBg.visible) {
        vis.hpBarBg.position.set(0, baseTopHeight + 0.1, 0);
        vis.hpBarBg.quaternion.copy(camera.quaternion);
        // Reuse scratch quaternion -> ZERO per-frame allocation!
        this.tmpQuat.setFromAxisAngle(this.tmpAxisY, -ship.yaw);
        vis.hpBarBg.quaternion.premultiply(this.tmpQuat);
        const ratio = Math.max(0.001, ship.hp / ship.stats.maxHp);
        vis.hpBarFill.scale.x = ratio;
        vis.hpBarFill.position.x = -(1 - ratio) * 1.52;
      }
    }
  }

  private disposeVisual(vis: ShipVisual): void {
    this.container.remove(vis.root);
    for (const d of vis.modular.disposables) {
      d.dispose();
    }
    for (const c of vis.repairCages) {
      c.mat.dispose();
    }
    (vis.ringMesh.material as THREE.Material).dispose();
    vis.labelTexture.dispose();
    (vis.labelSprite.material as THREE.Material).dispose();
    if (vis.hpBarBg) (vis.hpBarBg.material as THREE.Material).dispose();
    if (vis.hpBarFill) (vis.hpBarFill.material as THREE.Material).dispose();
  }
}
