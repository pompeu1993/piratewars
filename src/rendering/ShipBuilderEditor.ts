import * as THREE from 'three';
import { getHelmCpuCapacity, isCrewTechPart, isHelmPart, PARTS_CATALOG, type PartId } from '../config/factions';
import {
  blockKey,
  getBlockOccupiedCells,
  GRID_BOUNDS,
  isWithinGridBounds,
  mirrorFacingX,
  VOXEL_SIZE,
  type BlockFacing,
  type BlueprintBlock,
  type ShipBlueprint,
} from '../core/ShipBlueprint';
import { facingToYaw } from './ModularShipBuilder';

export type BuilderToolMode = 'build' | 'remove';

export interface BuilderHoverResult {
  valid: boolean;
  mode: BuilderToolMode;
  targetX: number;
  targetY: number;
  targetZ: number;
  mirrorX: number | null;
  reason?: string;
}

const S = VOXEL_SIZE;

/**
 * Interactive 3D Robocraft / Crossout Voxel Ship Builder overlay inside the Shipyard scene!
 * - Renders subtle 3D build-envelope grid + Bow (+Z) indicator around the floating ship
 * - Raycasts mouse/touch directly onto ship block faces for exact 1-click snapping & removal
 * - Supports Mirror Symmetry X (dual synchronized ghosts!) and directional rotation
 */
export class ShipBuilderEditor {
  private readonly root = new THREE.Group();
  private readonly gridGroup = new THREE.Group();
  private readonly ghostPrimary: THREE.Group;
  private readonly ghostMirror: THREE.Group;
  private readonly ghostPrimaryMat: THREE.MeshBasicMaterial;
  private readonly ghostMirrorMat: THREE.MeshBasicMaterial;
  private readonly ghostPrimaryWire: THREE.LineSegments;
  private readonly ghostMirrorWire: THREE.LineSegments;
  private readonly arrowPrimary: THREE.Mesh;
  private readonly arrowMirror: THREE.Mesh;

  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly invShipMat = new THREE.Matrix4();
  private readonly localNormal = new THREE.Vector3();
  private readonly normalMat = new THREE.Matrix3();
  private readonly floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly floorHit = new THREE.Vector3();

  private active = false;
  private mode: BuilderToolMode = 'build';
  private selectedPart: PartId = 'hull_wood';
  private facing: BlockFacing = 0;
  private mirrorX = true;

  constructor(scene: THREE.Scene) {
    this.root.visible = false;

    // 1. Translucent nautical build grid under y=0 showing exact build bounds (-4..+4, -6..+6)
    const widthW = (GRID_BOUNDS.maxX - GRID_BOUNDS.minX + 1) * S;
    const lengthL = (GRID_BOUNDS.maxZ - GRID_BOUNDS.minZ + 1) * S;
    const gridVerts: number[] = [];
    for (let gx = GRID_BOUNDS.minX; gx <= GRID_BOUNDS.maxX + 1; gx++) {
      const wx = (gx - 0.5) * S;
      gridVerts.push(wx, 0, (GRID_BOUNDS.minZ - 0.5) * S, wx, 0, (GRID_BOUNDS.maxZ + 0.5) * S);
    }
    for (let gz = GRID_BOUNDS.minZ; gz <= GRID_BOUNDS.maxZ + 1; gz++) {
      const wz = (gz - 0.5) * S;
      gridVerts.push((GRID_BOUNDS.minX - 0.5) * S, 0, wz, (GRID_BOUNDS.maxX + 0.5) * S, 0, wz);
    }
    const gridGeom = new THREE.BufferGeometry();
    gridGeom.setAttribute('position', new THREE.Float32BufferAttribute(gridVerts, 3));
    const gridLines = new THREE.LineSegments(
      gridGeom,
      new THREE.LineBasicMaterial({ color: 0x64ffda, transparent: true, opacity: 0.24, depthWrite: false })
    );
    gridLines.position.y = 0.06;
    this.gridGroup.add(gridLines);

    // Center symmetry axis highlight line (X=0)
    const axisGeom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.09, -lengthL * 0.5),
      new THREE.Vector3(0, 0.09, lengthL * 0.5),
    ]);
    const axisLine = new THREE.Line(
      axisGeom,
      new THREE.LineBasicMaterial({ color: 0xffd54f, transparent: true, opacity: 0.55, depthWrite: false })
    );
    this.gridGroup.add(axisLine);

    // Bow (+Z) forward chevron marker so the captain ALWAYS knows which end is the front!
    const bowConeGeom = new THREE.ConeGeometry(S * 0.65, S * 1.25, 3);
    bowConeGeom.rotateX(Math.PI / 2);
    const bowMarker = new THREE.Mesh(
      bowConeGeom,
      new THREE.MeshBasicMaterial({ color: 0xffd54f, transparent: true, opacity: 0.72, depthWrite: false })
    );
    bowMarker.scale.set(1, 0.18, 1);
    bowMarker.position.set(0, 0.12, lengthL * 0.5 + S * 0.85);
    this.gridGroup.add(bowMarker);

    // Subtle glowing floor border frame
    const frameGeom = new THREE.EdgesGeometry(new THREE.BoxGeometry(widthW, 0.04, lengthL));
    const frameLines = new THREE.LineSegments(
      frameGeom,
      new THREE.LineBasicMaterial({ color: 0x64ffda, transparent: true, opacity: 0.52, depthWrite: false })
    );
    frameLines.position.y = 0.08;
    this.gridGroup.add(frameLines);

    this.root.add(this.gridGroup);

    // 2. Primary + Mirrored 3D Ghost placement/removal boxes with directional arrows
    const boxGeom = new THREE.BoxGeometry(S * 1.02, S * 1.02, S * 1.02);
    const wireGeom = new THREE.EdgesGeometry(new THREE.BoxGeometry(S * 1.06, S * 1.06, S * 1.06));
    const dirCone = new THREE.ConeGeometry(S * 0.22, S * 0.58, 4);
    dirCone.rotateX(Math.PI / 2);

    this.ghostPrimaryMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.ghostMirrorMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });

    this.ghostPrimary = new THREE.Group();
    this.ghostPrimary.add(new THREE.Mesh(boxGeom, this.ghostPrimaryMat));
    this.ghostPrimaryWire = new THREE.LineSegments(
      wireGeom,
      new THREE.LineBasicMaterial({ color: 0x6ee7b7, transparent: true, opacity: 0.95 })
    );
    this.ghostPrimary.add(this.ghostPrimaryWire);
    this.arrowPrimary = new THREE.Mesh(
      dirCone,
      new THREE.MeshBasicMaterial({ color: 0xffd54f, transparent: true, opacity: 0.92 })
    );
    this.arrowPrimary.position.set(0, 0, S * 0.72);
    this.ghostPrimary.add(this.arrowPrimary);
    this.ghostPrimary.visible = false;
    this.root.add(this.ghostPrimary);

    this.ghostMirror = new THREE.Group();
    this.ghostMirror.add(new THREE.Mesh(boxGeom, this.ghostMirrorMat));
    this.ghostMirrorWire = new THREE.LineSegments(
      wireGeom,
      new THREE.LineBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.85 })
    );
    this.ghostMirror.add(this.ghostMirrorWire);
    this.arrowMirror = new THREE.Mesh(
      dirCone,
      new THREE.MeshBasicMaterial({ color: 0xffd54f, transparent: true, opacity: 0.85 })
    );
    this.arrowMirror.position.set(0, 0, S * 0.72);
    this.ghostMirror.add(this.arrowMirror);
    this.ghostMirror.visible = false;
    this.root.add(this.ghostMirror);

    scene.add(this.root);
  }

  setActive(active: boolean): void {
    this.active = active;
    this.root.visible = active;
    if (!active) {
      this.ghostPrimary.visible = false;
      this.ghostMirror.visible = false;
    }
  }

  setState(mode: BuilderToolMode, partId: PartId, facing: BlockFacing, mirrorX: boolean): void {
    this.mode = mode;
    this.selectedPart = partId;
    this.facing = facing;
    this.mirrorX = mirrorX;
  }

  /** Syncs the editor coordinate frame seamlessly with the live floating showcase ship! */
  syncShipTransform(shipRoot: THREE.Object3D): void {
    if (!this.active) return;
    this.root.position.copy(shipRoot.position);
    this.root.rotation.copy(shipRoot.rotation);
    this.root.scale.setScalar(1);
  }

  hideGhost(): void {
    this.ghostPrimary.visible = false;
    this.ghostMirror.visible = false;
  }

  /** Raycasts screen pointer onto the live 3D showcase ship blocks and updates ghost preview */
  hoverPointer(
    clientX: number,
    clientY: number,
    domEl: HTMLElement,
    camera: THREE.Camera,
    shipHullPivot: THREE.Object3D,
    pickMeshes: readonly THREE.Object3D[],
    blueprint: ShipBlueprint,
    maxCpu: number,
    forceRemove = false
  ): BuilderHoverResult | null {
    if (!this.active) {
      this.hideGhost();
      return null;
    }

    const rect = domEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    this.ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(this.ndc, camera);

    const activeMode: BuilderToolMode = forceRemove ? 'remove' : this.mode;
    const spec = PARTS_CATALOG[this.selectedPart];

    const hits = pickMeshes.length > 0 ? this.raycaster.intersectObjects(pickMeshes as THREE.Object3D[], false) : [];
    if (hits.length === 0) {
      // Fallback: when building on an empty dock (0 blocks left), allow snapping onto the y=0 build grid!
      if (activeMode === 'build' && blueprint.blocks.length === 0) {
        if (this.raycaster.ray.intersectPlane(this.floorPlane, this.floorHit)) {
          shipHullPivot.updateMatrixWorld(true);
          this.invShipMat.copy(shipHullPivot.matrixWorld).invert();
          const localPt = this.floorHit.clone().applyMatrix4(this.invShipMat);
          const gx = Math.round(localPt.x / S);
          const gz = Math.round(localPt.z / S);
          if (isWithinGridBounds(gx, 0, gz)) {
            const validation = this.validatePlacement(blueprint, gx, 0, gz, this.selectedPart, this.facing, maxCpu);
            const autoFacing = this.resolveAutoFacing(this.selectedPart, this.facing, gx);
            const isHelmSel = isHelmPart(this.selectedPart);
            this.ghostPrimary.position.set(gx * S, 0.5 * S, gz * S);
            this.ghostPrimary.rotation.set(0, facingToYaw(autoFacing), 0);
            this.ghostPrimary.scale.set(1, 1, isHelmSel ? 3 : 1);
            this.ghostPrimaryMat.color.setHex(validation.ok ? 0x34d399 : 0xff4455);
            (this.ghostPrimaryWire.material as THREE.LineBasicMaterial).color.setHex(validation.ok ? 0x6ee7b7 : 0xff7788);
            this.arrowPrimary.visible = Boolean(spec.directional);
            this.ghostPrimary.visible = true;
            this.ghostMirror.visible = false;
            return {
              valid: validation.ok,
              mode: 'build',
              targetX: gx,
              targetY: 0,
              targetZ: gz,
              mirrorX: null,
              reason: validation.reason,
            };
          }
        }
      }
      this.hideGhost();
      return null;
    }

    const hit = hits[0];
    const grid = hit.object.userData.blockGrid as { x: number; y: number; z: number; partId: PartId } | undefined;
    if (!grid) {
      this.hideGhost();
      return null;
    }

    if (activeMode === 'remove') {
      // Captain's Helm CAN now be removed so players can relocate or swap to a higher-tier Faction Helm!
      const removingHelm = isHelmPart(grid.partId);
      const helmBlock = removingHelm
        ? blueprint.blocks.find((b) => b.x === grid.x && b.y === grid.y && b.z === grid.z)
        : undefined;
      const showMirror = this.mirrorX && !removingHelm && grid.x !== 0;

      this.ghostPrimary.position.set(grid.x * S, (grid.y + 0.5) * S, grid.z * S);
      this.ghostPrimary.rotation.set(0, helmBlock ? facingToYaw(helmBlock.facing) : 0, 0);
      this.ghostPrimary.scale.set(1, 1, removingHelm ? 3 : 1);
      this.ghostPrimaryMat.color.setHex(0xff4455);
      (this.ghostPrimaryWire.material as THREE.LineBasicMaterial).color.setHex(0xff7788);
      this.arrowPrimary.visible = false;
      this.ghostPrimary.visible = true;

      if (
        showMirror &&
        blueprint.blocks.some(
          (b) => b.x === -grid.x && b.y === grid.y && b.z === grid.z && !isHelmPart(b.partId)
        )
      ) {
        this.ghostMirror.position.set(-grid.x * S, (grid.y + 0.5) * S, grid.z * S);
        this.ghostMirror.rotation.set(0, 0, 0);
        this.ghostMirror.scale.set(1, 1, 1);
        this.ghostMirrorMat.color.setHex(0xff4455);
        (this.ghostMirrorWire.material as THREE.LineBasicMaterial).color.setHex(0xff7788);
        this.arrowMirror.visible = false;
        this.ghostMirror.visible = true;
      } else {
        this.ghostMirror.visible = false;
      }

      return {
        valid: true,
        mode: 'remove',
        targetX: grid.x,
        targetY: grid.y,
        targetZ: grid.z,
        mirrorX: showMirror ? -grid.x : null,
      };
    }

    // Build mode: compute snapped adjacent voxel cell along clicked face normal in ship-local space!
    let nx = 0;
    let ny = 1;
    let nz = 0;
    if (hit.face) {
      shipHullPivot.updateMatrixWorld(true);
      this.invShipMat.copy(shipHullPivot.matrixWorld).invert();
      const worldNorm = hit.face.normal
        .clone()
        .applyMatrix3(this.normalMat.getNormalMatrix(hit.object.matrixWorld))
        .normalize();
      this.localNormal.copy(worldNorm).transformDirection(this.invShipMat).normalize();
      const ax = Math.abs(this.localNormal.x);
      const ay = Math.abs(this.localNormal.y);
      const az = Math.abs(this.localNormal.z);
      if (ax >= ay && ax >= az) {
        nx = Math.sign(this.localNormal.x) || 1;
        ny = 0;
        nz = 0;
      } else if (ay >= ax && ay >= az) {
        nx = 0;
        ny = Math.sign(this.localNormal.y) || 1;
        nz = 0;
      } else {
        nx = 0;
        ny = 0;
        nz = Math.sign(this.localNormal.z) || 1;
      }
    }

    const tx = grid.x + nx;
    const ty = grid.y + ny;
    const tz = grid.z + nz;

    const autoFacing = this.resolveAutoFacing(this.selectedPart, this.facing, tx);
    const validation = this.validatePlacement(blueprint, tx, ty, tz, this.selectedPart, autoFacing, maxCpu);
    const isHelmSel = isHelmPart(this.selectedPart);

    this.ghostPrimary.position.set(tx * S, (ty + 0.5) * S, tz * S);
    this.ghostPrimary.rotation.set(0, facingToYaw(autoFacing), 0);
    this.ghostPrimary.scale.set(1, 1, isHelmSel ? 3 : 1);
    this.ghostPrimaryMat.color.setHex(validation.ok ? 0x34d399 : 0xff4455);
    (this.ghostPrimaryWire.material as THREE.LineBasicMaterial).color.setHex(validation.ok ? 0x6ee7b7 : 0xff7788);
    this.arrowPrimary.visible = Boolean(spec.directional);
    this.ghostPrimary.visible = true;

    const hasMirror = this.mirrorX && !isHelmSel && tx !== 0 && validation.willMirror;
    if (hasMirror) {
      this.ghostMirror.position.set(-tx * S, (ty + 0.5) * S, tz * S);
      this.ghostMirror.rotation.set(0, facingToYaw(mirrorFacingX(autoFacing)), 0);
      this.ghostMirror.scale.set(1, 1, 1);
      this.ghostMirrorMat.color.setHex(validation.ok ? 0x38bdf8 : 0xff4455);
      (this.ghostMirrorWire.material as THREE.LineBasicMaterial).color.setHex(validation.ok ? 0x7dd3fc : 0xff7788);
      this.arrowMirror.visible = Boolean(spec.directional);
      this.ghostMirror.visible = true;
    } else {
      this.ghostMirror.visible = false;
    }

    return {
      valid: validation.ok,
      mode: 'build',
      targetX: tx,
      targetY: ty,
      targetZ: tz,
      mirrorX: hasMirror ? -tx : null,
      reason: validation.reason,
    };
  }

  /** Smart cannon facing helper: cannons default to pointing outward off whichever flank you place them on! */
  resolveAutoFacing(partId: PartId, userFacing: BlockFacing, tx: number): BlockFacing {
    const spec = PARTS_CATALOG[partId];
    if (spec.cannon && (userFacing === 0 || userFacing === 2) && tx !== 0) {
      return tx > 0 ? 1 : 3;
    }
    return userFacing;
  }

  private validatePlacement(
    blueprint: ShipBlueprint,
    tx: number,
    ty: number,
    tz: number,
    partId: PartId,
    facing: BlockFacing,
    maxCpu: number
  ): { ok: boolean; willMirror: boolean; reason?: string } {
    if (isCrewTechPart(partId)) {
      return { ok: false, willMirror: false, reason: 'Tripulantes atuam automaticamente no convés.' };
    }

    const neededCells = getBlockOccupiedCells(tx, ty, tz, partId, facing);
    for (const c of neededCells) {
      if (!isWithinGridBounds(c.x, c.y, c.z)) {
        return { ok: false, willMirror: false, reason: 'Fora dos limites do estaleiro.' };
      }
    }

    // Build full occupied cell set (accounts for 3-cell Helm footprint cleanly!)
    const occupied = new Set<string>();
    for (let i = 0; i < blueprint.blocks.length; i++) {
      const b = blueprint.blocks[i];
      for (const c of getBlockOccupiedCells(b.x, b.y, b.z, b.partId, b.facing)) {
        occupied.add(blockKey(c.x, c.y, c.z));
      }
    }
    for (const c of neededCells) {
      if (occupied.has(blockKey(c.x, c.y, c.z))) {
        return { ok: false, willMirror: false, reason: 'Espaço já ocupado.' };
      }
    }

    const spec = PARTS_CATALOG[partId];

    // Captain's Helm rule: strictly MAX 1 per ship across ALL helm types, 3-block footprint, never mirrored!
    if (isHelmPart(partId)) {
      const alreadyHasHelm = blueprint.blocks.some((b) => isHelmPart(b.partId));
      if (alreadyHasHelm) {
        return {
          ok: false,
          willMirror: false,
          reason: 'Cada navio só pode ter 1 Leme! Remova o Leme atual para reposicionar ou trocar.',
        };
      }
      return { ok: true, willMirror: false };
    }

    // Free drafting WITHOUT a Helm: player can freely build their hull/weapons/sails before placing the Helm!
    // (Ship validation will enforce CPU <= mounted Helm capacity before sailing.)
    const helmCpu = maxCpu > 0 ? maxCpu : getHelmCpuCapacity(blueprint.blocks);
    const effectiveCap = helmCpu > 0 ? helmCpu : 700;

    const currentCpu = blueprint.blocks.reduce((sum, b) => sum + (PARTS_CATALOG[b.partId]?.cpu ?? 0), 0);
    const currentPartCount = blueprint.blocks.filter((b) => b.partId === partId).length;

    const canMirrorSpot =
      this.mirrorX &&
      tx !== 0 &&
      isWithinGridBounds(-tx, ty, tz) &&
      !occupied.has(blockKey(-tx, ty, tz)) &&
      (!spec.maxPerShip || currentPartCount + 2 <= spec.maxPerShip) &&
      currentCpu + spec.cpu * 2 <= effectiveCap;

    const addCount = canMirrorSpot ? 2 : 1;
    if (spec.maxPerShip && currentPartCount + addCount > spec.maxPerShip) {
      return { ok: false, willMirror: false, reason: `Limite de ${spec.maxPerShip}x ${spec.name} atingido.` };
    }
    if (currentCpu + spec.cpu * addCount > effectiveCap) {
      return {
        ok: false,
        willMirror: false,
        reason: `CPU insuficiente (máx. ${effectiveCap}). Evolua o Leme na Tech Tree!`,
      };
    }
    return { ok: true, willMirror: canMirrorSpot };
  }

  /** Applies a validated click/tap edit onto a cloned ShipBlueprint (supports moving/swapping the Helm freely!) */
  applyAction(
    blueprint: ShipBlueprint,
    hover: BuilderHoverResult,
    maxCpu: number
  ): { ok: boolean; nextBlueprint: ShipBlueprint; message?: string } {
    if (!hover.valid) {
      return { ok: false, nextBlueprint: blueprint, message: hover.reason };
    }

    if (hover.mode === 'remove') {
      const primaryKey = blockKey(hover.targetX, hover.targetY, hover.targetZ);
      const mirrorKey = hover.mirrorX !== null ? blockKey(hover.mirrorX, hover.targetY, hover.targetZ) : null;
      const remaining = blueprint.blocks.filter((b) => {
        const k = blockKey(b.x, b.y, b.z);
        if (k === primaryKey) return false;
        if (mirrorKey && k === mirrorKey && !isHelmPart(b.partId)) return false;
        return true;
      });
      // Keep remaining blocks intact during Shipyard editing so players can relocate/swap the Helm cleanly!
      return {
        ok: true,
        nextBlueprint: { faction: blueprint.faction, blocks: remaining },
      };
    }

    const validation = this.validatePlacement(
      blueprint,
      hover.targetX,
      hover.targetY,
      hover.targetZ,
      this.selectedPart,
      this.facing,
      maxCpu
    );
    if (!validation.ok) {
      return { ok: false, nextBlueprint: blueprint, message: validation.reason };
    }

    const autoFacing = this.resolveAutoFacing(this.selectedPart, this.facing, hover.targetX);
    const nextBlocks: BlueprintBlock[] = [
      ...blueprint.blocks,
      {
        x: hover.targetX,
        y: hover.targetY,
        z: hover.targetZ,
        partId: this.selectedPart,
        facing: autoFacing,
      },
    ];

    if (validation.willMirror) {
      nextBlocks.push({
        x: -hover.targetX,
        y: hover.targetY,
        z: hover.targetZ,
        partId: this.selectedPart,
        facing: mirrorFacingX(autoFacing),
      });
    }

    return {
      ok: true,
      nextBlueprint: { faction: blueprint.faction, blocks: nextBlocks },
    };
  }
}
