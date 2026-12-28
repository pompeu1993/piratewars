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

export type BuilderToolMode = 'build' | 'select' | 'move' | 'remove';

export interface SelectedBlockRef {
  x: number;
  y: number;
  z: number;
  partId: PartId;
  facing: BlockFacing;
}

export interface BuilderHoverResult {
  valid: boolean;
  mode: BuilderToolMode;
  targetX: number;
  targetY: number;
  targetZ: number;
  mirrorX: number | null;
  partId?: PartId;
  facing?: BlockFacing;
  reason?: string;
}

const S = VOXEL_SIZE;

/**
 * Interactive 3D Robocraft / Crossout Voxel Ship Builder overlay inside the Shipyard scene!
 * - Renders subtle 3D build-envelope grid + Bow (+Z) indicator around the floating ship
 * - Supports Build (snap & mirror), Select (inspect, rotate in place, or grab & relocate), and Remove modes
 * - Renders live directional orientation arrows on every preview & selected block so rotation is unmistakable
 */
export class ShipBuilderEditor {
  private readonly root = new THREE.Group();
  private readonly gridGroup = new THREE.Group();

  // Primary + Mirrored 3D Ghost placement/hover/removal boxes with directional arrows
  private readonly ghostPrimary: THREE.Group;
  private readonly ghostMirror: THREE.Group;
  private readonly ghostPrimaryBox: THREE.Mesh;
  private readonly ghostPrimaryMat: THREE.MeshBasicMaterial;
  private readonly ghostMirrorMat: THREE.MeshBasicMaterial;
  private readonly ghostPrimaryWire: THREE.LineSegments;
  private readonly ghostMirrorWire: THREE.LineSegments;
  private readonly arrowPrimary: THREE.Mesh;
  private readonly arrowMirror: THREE.Mesh;

  // Persistent golden 3D frame highlighting the currently SELECTED block (and origin during Move!)
  private readonly selectionGroup: THREE.Group;
  private readonly selectionBox: THREE.Mesh;
  private readonly selectionMat: THREE.MeshBasicMaterial;
  private readonly selectionWire: THREE.LineSegments;
  private readonly selectionArrow: THREE.Mesh;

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
  private selectedBlock: SelectedBlockRef | null = null;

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

    // 2. Primary + Mirrored 3D Ghost placement/removal boxes with directional orientation arrows
    const boxGeom = new THREE.BoxGeometry(S * 1.02, S * 1.02, S * 1.02);
    const wireGeom = new THREE.EdgesGeometry(new THREE.BoxGeometry(S * 1.06, S * 1.06, S * 1.06));
    const dirCone = new THREE.ConeGeometry(S * 0.22, S * 0.56, 4);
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
    this.ghostPrimaryBox = new THREE.Mesh(boxGeom, this.ghostPrimaryMat);
    this.ghostPrimary.add(this.ghostPrimaryBox);
    this.ghostPrimaryWire = new THREE.LineSegments(
      wireGeom,
      new THREE.LineBasicMaterial({ color: 0x6ee7b7, transparent: true, opacity: 0.95 })
    );
    this.ghostPrimary.add(this.ghostPrimaryWire);
    this.arrowPrimary = new THREE.Mesh(
      dirCone,
      new THREE.MeshBasicMaterial({ color: 0xffd54f, transparent: true, opacity: 0.95 })
    );
    this.arrowPrimary.position.set(0, 0, S * 0.78);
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
      new THREE.MeshBasicMaterial({ color: 0xffd54f, transparent: true, opacity: 0.88 })
    );
    this.arrowMirror.position.set(0, 0, S * 0.78);
    this.ghostMirror.add(this.arrowMirror);
    this.ghostMirror.visible = false;
    this.root.add(this.ghostMirror);

    // 3. Persistent golden 3D selection highlight frame (tracks the currently selected block!)
    this.selectionGroup = new THREE.Group();
    this.selectionMat = new THREE.MeshBasicMaterial({
      color: 0xffd54f,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    this.selectionBox = new THREE.Mesh(boxGeom, this.selectionMat);
    this.selectionGroup.add(this.selectionBox);
    this.selectionWire = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(S * 1.1, S * 1.1, S * 1.1)),
      new THREE.LineBasicMaterial({ color: 0xffe066, transparent: true, opacity: 1.0 })
    );
    this.selectionGroup.add(this.selectionWire);
    this.selectionArrow = new THREE.Mesh(
      dirCone,
      new THREE.MeshBasicMaterial({ color: 0xfff3b0, transparent: true, opacity: 0.98 })
    );
    this.selectionArrow.position.set(0, 0, S * 0.82);
    this.selectionGroup.add(this.selectionArrow);
    this.selectionGroup.visible = false;
    this.root.add(this.selectionGroup);

    scene.add(this.root);
  }

  setActive(active: boolean): void {
    this.active = active;
    this.root.visible = active;
    if (!active) {
      this.ghostPrimary.visible = false;
      this.ghostMirror.visible = false;
      this.selectionGroup.visible = false;
    } else {
      this.refreshSelectionVisual();
    }
  }

  setState(
    mode: BuilderToolMode,
    partId: PartId,
    facing: BlockFacing,
    mirrorX: boolean,
    selectedBlock: SelectedBlockRef | null = null
  ): void {
    this.mode = mode;
    this.selectedPart = partId;
    this.facing = facing;
    this.mirrorX = mirrorX;
    this.selectedBlock = selectedBlock ? { ...selectedBlock } : null;
    this.refreshSelectionVisual();
  }

  /** Updates the persistent golden selection cage around the selected block (dimmed amber when actively moving it) */
  private refreshSelectionVisual(): void {
    if (!this.active || !this.selectedBlock) {
      this.selectionGroup.visible = false;
      return;
    }
    const sel = this.selectedBlock;
    const isHelm = isHelmPart(sel.partId);
    const isMoving = this.mode === 'move';
    this.selectionGroup.position.set(sel.x * S, (sel.y + 0.5) * S, sel.z * S);
    this.selectionGroup.rotation.set(0, facingToYaw(sel.facing), 0);
    this.selectionBox.scale.set(1, 1, isHelm ? 3 : 1);
    this.selectionWire.scale.set(1, 1, isHelm ? 3 : 1);
    this.selectionArrow.position.set(0, 0, isHelm ? S * 1.85 : S * 0.84);
    this.selectionArrow.visible = !isMoving;
    this.selectionMat.color.setHex(isMoving ? 0xf59e0b : 0xffd54f);
    this.selectionMat.opacity = isMoving ? 0.14 : 0.25;
    (this.selectionWire.material as THREE.LineBasicMaterial).color.setHex(isMoving ? 0xfbbf24 : 0xffe066);
    (this.selectionWire.material as THREE.LineBasicMaterial).opacity = isMoving ? 0.6 : 1.0;
    this.selectionGroup.visible = true;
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

  private setPrimaryGhostFootprint(isHelm: boolean): void {
    this.ghostPrimaryBox.scale.set(1, 1, isHelm ? 3 : 1);
    this.ghostPrimaryWire.scale.set(1, 1, isHelm ? 3 : 1);
    this.arrowPrimary.position.set(0, 0, isHelm ? S * 1.82 : S * 0.78);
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
    const rawHits =
      pickMeshes.length > 0 ? this.raycaster.intersectObjects(pickMeshes as THREE.Object3D[], false) : [];

    // In MOVE mode, ignore rays hitting the block currently being relocated so you can place right through/beside it!
    const hits =
      activeMode === 'move' && this.selectedBlock
        ? rawHits.filter((h) => {
            const g = h.object.userData.blockGrid as { x: number; y: number; z: number } | undefined;
            if (!g) return false;
            return !(
              g.x === this.selectedBlock!.x &&
              g.y === this.selectedBlock!.y &&
              g.z === this.selectedBlock!.z
            );
          })
        : rawHits;

    // ---------------------------------------------------------
    // MODE: SELECT (hover any existing block to pick it!)
    // ---------------------------------------------------------
    if (activeMode === 'select') {
      if (hits.length === 0) {
        this.hideGhost();
        return null;
      }
      const grid = hits[0].object.userData.blockGrid as
        | { x: number; y: number; z: number; partId: PartId }
        | undefined;
      if (!grid) {
        this.hideGhost();
        return null;
      }
      const blk = blueprint.blocks.find((b) => b.x === grid.x && b.y === grid.y && b.z === grid.z);
      if (!blk) {
        this.hideGhost();
        return null;
      }
      const isHelm = isHelmPart(blk.partId);
      this.ghostPrimary.position.set(blk.x * S, (blk.y + 0.5) * S, blk.z * S);
      this.ghostPrimary.rotation.set(0, facingToYaw(blk.facing), 0);
      this.setPrimaryGhostFootprint(isHelm);
      this.ghostPrimaryMat.color.setHex(0x38bdf8);
      (this.ghostPrimaryWire.material as THREE.LineBasicMaterial).color.setHex(0x7dd3fc);
      this.arrowPrimary.visible = true;
      this.ghostPrimary.visible = true;
      this.ghostMirror.visible = false;
      return {
        valid: true,
        mode: 'select',
        targetX: blk.x,
        targetY: blk.y,
        targetZ: blk.z,
        mirrorX: null,
        partId: blk.partId,
        facing: blk.facing,
      };
    }

    // ---------------------------------------------------------
    // MODE: MOVE (relocate the currently selected block anywhere!)
    // ---------------------------------------------------------
    if (activeMode === 'move') {
      if (!this.selectedBlock) {
        this.hideGhost();
        return null;
      }
      const sel = this.selectedBlock;
      const moveFacing = this.facing;
      const isHelm = isHelmPart(sel.partId);

      let tx = 0;
      let ty = 0;
      let tz = 0;
      let hasTarget = false;

      if (hits.length > 0) {
        const hit = hits[0];
        const grid = hit.object.userData.blockGrid as { x: number; y: number; z: number } | undefined;
        if (grid) {
          const { nx, ny, nz } = this.computeLocalFaceStep(hit, shipHullPivot);
          tx = grid.x + nx;
          ty = grid.y + ny;
          tz = grid.z + nz;
          hasTarget = true;
        }
      } else if (this.raycaster.ray.intersectPlane(this.floorPlane, this.floorHit)) {
        shipHullPivot.updateMatrixWorld(true);
        this.invShipMat.copy(shipHullPivot.matrixWorld).invert();
        const localPt = this.floorHit.clone().applyMatrix4(this.invShipMat);
        const gx = Math.round(localPt.x / S);
        const gz = Math.round(localPt.z / S);
        if (isWithinGridBounds(gx, 0, gz)) {
          tx = gx;
          ty = 0;
          tz = gz;
          hasTarget = true;
        }
      }

      if (!hasTarget) {
        this.hideGhost();
        return null;
      }

      const check = this.validateMove(blueprint, sel, tx, ty, tz, moveFacing);
      this.ghostPrimary.position.set(tx * S, (ty + 0.5) * S, tz * S);
      this.ghostPrimary.rotation.set(0, facingToYaw(moveFacing), 0);
      this.setPrimaryGhostFootprint(isHelm);
      this.ghostPrimaryMat.color.setHex(check.ok ? 0x34d399 : 0xff4455);
      (this.ghostPrimaryWire.material as THREE.LineBasicMaterial).color.setHex(check.ok ? 0x6ee7b7 : 0xff7788);
      this.arrowPrimary.visible = true;
      this.ghostPrimary.visible = true;

      if (check.willMirrorMove) {
        this.ghostMirror.position.set(-tx * S, (ty + 0.5) * S, tz * S);
        this.ghostMirror.rotation.set(0, facingToYaw(mirrorFacingX(moveFacing)), 0);
        this.ghostMirror.scale.set(1, 1, 1);
        this.ghostMirrorMat.color.setHex(check.ok ? 0x38bdf8 : 0xff4455);
        (this.ghostMirrorWire.material as THREE.LineBasicMaterial).color.setHex(check.ok ? 0x7dd3fc : 0xff7788);
        this.arrowMirror.visible = true;
        this.ghostMirror.visible = true;
      } else {
        this.ghostMirror.visible = false;
      }

      return {
        valid: check.ok,
        mode: 'move',
        targetX: tx,
        targetY: ty,
        targetZ: tz,
        mirrorX: check.willMirrorMove ? -tx : null,
        partId: sel.partId,
        facing: moveFacing,
        reason: check.reason,
      };
    }

    // ---------------------------------------------------------
    // MODE: BUILD (empty dock floor fallback)
    // ---------------------------------------------------------
    if (hits.length === 0) {
      if (activeMode === 'build') {
        if (this.raycaster.ray.intersectPlane(this.floorPlane, this.floorHit)) {
          shipHullPivot.updateMatrixWorld(true);
          this.invShipMat.copy(shipHullPivot.matrixWorld).invert();
          const localPt = this.floorHit.clone().applyMatrix4(this.invShipMat);
          const gx = Math.round(localPt.x / S);
          const gz = Math.round(localPt.z / S);
          if (isWithinGridBounds(gx, 0, gz)) {
            const validation = this.validatePlacement(blueprint, gx, 0, gz, this.selectedPart, this.facing, maxCpu);
            const isHelmSel = isHelmPart(this.selectedPart);
            this.ghostPrimary.position.set(gx * S, 0.5 * S, gz * S);
            this.ghostPrimary.rotation.set(0, facingToYaw(this.facing), 0);
            this.setPrimaryGhostFootprint(isHelmSel);
            this.ghostPrimaryMat.color.setHex(validation.ok ? 0x34d399 : 0xff4455);
            (this.ghostPrimaryWire.material as THREE.LineBasicMaterial).color.setHex(
              validation.ok ? 0x6ee7b7 : 0xff7788
            );
            this.arrowPrimary.visible = true;
            this.ghostPrimary.visible = true;

            const hasMirror = this.mirrorX && !isHelmSel && gx !== 0 && validation.willMirror;
            if (hasMirror) {
              this.ghostMirror.position.set(-gx * S, 0.5 * S, gz * S);
              this.ghostMirror.rotation.set(0, facingToYaw(mirrorFacingX(this.facing)), 0);
              this.ghostMirror.scale.set(1, 1, 1);
              this.ghostMirrorMat.color.setHex(validation.ok ? 0x38bdf8 : 0xff4455);
              (this.ghostMirrorWire.material as THREE.LineBasicMaterial).color.setHex(
                validation.ok ? 0x7dd3fc : 0xff7788
              );
              this.arrowMirror.visible = true;
              this.ghostMirror.visible = true;
            } else {
              this.ghostMirror.visible = false;
            }

            return {
              valid: validation.ok,
              mode: 'build',
              targetX: gx,
              targetY: 0,
              targetZ: gz,
              mirrorX: hasMirror ? -gx : null,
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

    // ---------------------------------------------------------
    // MODE: REMOVE
    // ---------------------------------------------------------
    if (activeMode === 'remove') {
      const removingHelm = isHelmPart(grid.partId);
      const helmBlock = removingHelm
        ? blueprint.blocks.find((b) => b.x === grid.x && b.y === grid.y && b.z === grid.z)
        : undefined;
      const showMirror = this.mirrorX && !removingHelm && grid.x !== 0;

      this.ghostPrimary.position.set(grid.x * S, (grid.y + 0.5) * S, grid.z * S);
      this.ghostPrimary.rotation.set(0, helmBlock ? facingToYaw(helmBlock.facing) : 0, 0);
      this.setPrimaryGhostFootprint(removingHelm);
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

    // ---------------------------------------------------------
    // MODE: BUILD (snap onto clicked block face using exact player-chosen rotation!)
    // ---------------------------------------------------------
    const { nx, ny, nz } = this.computeLocalFaceStep(hit, shipHullPivot);
    const tx = grid.x + nx;
    const ty = grid.y + ny;
    const tz = grid.z + nz;

    const placeFacing = this.facing;
    const validation = this.validatePlacement(blueprint, tx, ty, tz, this.selectedPart, placeFacing, maxCpu);
    const isHelmSel = isHelmPart(this.selectedPart);

    this.ghostPrimary.position.set(tx * S, (ty + 0.5) * S, tz * S);
    this.ghostPrimary.rotation.set(0, facingToYaw(placeFacing), 0);
    this.setPrimaryGhostFootprint(isHelmSel);
    this.ghostPrimaryMat.color.setHex(validation.ok ? 0x34d399 : 0xff4455);
    (this.ghostPrimaryWire.material as THREE.LineBasicMaterial).color.setHex(validation.ok ? 0x6ee7b7 : 0xff7788);
    this.arrowPrimary.visible = true;
    this.ghostPrimary.visible = true;

    const hasMirror = this.mirrorX && !isHelmSel && tx !== 0 && validation.willMirror;
    if (hasMirror) {
      this.ghostMirror.position.set(-tx * S, (ty + 0.5) * S, tz * S);
      this.ghostMirror.rotation.set(0, facingToYaw(mirrorFacingX(placeFacing)), 0);
      this.ghostMirror.scale.set(1, 1, 1);
      this.ghostMirrorMat.color.setHex(validation.ok ? 0x38bdf8 : 0xff4455);
      (this.ghostMirrorWire.material as THREE.LineBasicMaterial).color.setHex(validation.ok ? 0x7dd3fc : 0xff7788);
      this.arrowMirror.visible = true;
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

  private computeLocalFaceStep(
    hit: THREE.Intersection,
    shipHullPivot: THREE.Object3D
  ): { nx: number; ny: number; nz: number } {
    if (!hit.face) return { nx: 0, ny: 1, nz: 0 };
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
      return { nx: Math.sign(this.localNormal.x) || 1, ny: 0, nz: 0 };
    }
    if (ay >= ax && ay >= az) {
      return { nx: 0, ny: Math.sign(this.localNormal.y) || 1, nz: 0 };
    }
    return { nx: 0, ny: 0, nz: Math.sign(this.localNormal.z) || 1 };
  }

  /** Finds a symmetric mirror twin block at (-x, y, z) of the same partId (never for Helms or centerline blocks) */
  private findMirrorTwinIndex(blueprint: ShipBlueprint, sel: SelectedBlockRef): number {
    if (!this.mirrorX || sel.x === 0 || isHelmPart(sel.partId)) return -1;
    return blueprint.blocks.findIndex(
      (b) => b.x === -sel.x && b.y === sel.y && b.z === sel.z && b.partId === sel.partId
    );
  }

  private validateMove(
    blueprint: ShipBlueprint,
    sel: SelectedBlockRef,
    tx: number,
    ty: number,
    tz: number,
    newFacing: BlockFacing
  ): { ok: boolean; willMirrorMove: boolean; reason?: string } {
    const neededCells = getBlockOccupiedCells(tx, ty, tz, sel.partId, newFacing);
    for (const c of neededCells) {
      if (!isWithinGridBounds(c.x, c.y, c.z)) {
        return { ok: false, willMirrorMove: false, reason: 'Fora dos limites do estaleiro.' };
      }
    }

    const selIdx = blueprint.blocks.findIndex((b) => b.x === sel.x && b.y === sel.y && b.z === sel.z);
    if (selIdx < 0) {
      return { ok: false, willMirrorMove: false, reason: 'Bloco selecionado não encontrado.' };
    }
    const twinIdx = this.findMirrorTwinIndex(blueprint, sel);

    // Occupancy of all OTHER blocks (excluding the block being moved & its mirror twin if mirroring)
    const occupied = new Set<string>();
    for (let i = 0; i < blueprint.blocks.length; i++) {
      if (i === selIdx || i === twinIdx) continue;
      const b = blueprint.blocks[i];
      for (const c of getBlockOccupiedCells(b.x, b.y, b.z, b.partId, b.facing)) {
        occupied.add(blockKey(c.x, c.y, c.z));
      }
    }

    for (const c of neededCells) {
      if (occupied.has(blockKey(c.x, c.y, c.z))) {
        return { ok: false, willMirrorMove: false, reason: 'Espaço já ocupado por outro bloco.' };
      }
    }

    const canMirrorMove =
      twinIdx >= 0 &&
      !isHelmPart(sel.partId) &&
      tx !== 0 &&
      isWithinGridBounds(-tx, ty, tz) &&
      !occupied.has(blockKey(-tx, ty, tz));

    return { ok: true, willMirrorMove: canMirrorMove };
  }

  /** Rotates an already-selected block in place (+1 = 90° clockwise, -1 = 90° counter-clockwise) */
  rotateSelectedBlock(
    blueprint: ShipBlueprint,
    sel: SelectedBlockRef,
    dir: 1 | -1 = 1
  ): { ok: boolean; nextBlueprint: ShipBlueprint; nextSelected: SelectedBlockRef | null; message?: string } {
    const selIdx = blueprint.blocks.findIndex((b) => b.x === sel.x && b.y === sel.y && b.z === sel.z);
    if (selIdx < 0) {
      return { ok: false, nextBlueprint: blueprint, nextSelected: null, message: 'Bloco selecionado não encontrado.' };
    }

    const current = blueprint.blocks[selIdx];
    const candidateFacings: BlockFacing[] = [
      (((current.facing + dir) % 4 + 4) % 4) as BlockFacing,
      (((current.facing + 2) % 4 + 4) % 4) as BlockFacing,
    ];

    // Build occupancy of all OTHER blocks
    const occupied = new Set<string>();
    for (let i = 0; i < blueprint.blocks.length; i++) {
      if (i === selIdx) continue;
      const b = blueprint.blocks[i];
      for (const c of getBlockOccupiedCells(b.x, b.y, b.z, b.partId, b.facing)) {
        occupied.add(blockKey(c.x, c.y, c.z));
      }
    }

    let chosenFacing: BlockFacing | null = null;
    for (const f of candidateFacings) {
      const cells = getBlockOccupiedCells(current.x, current.y, current.z, current.partId, f);
      const fits = cells.every((c) => isWithinGridBounds(c.x, c.y, c.z) && !occupied.has(blockKey(c.x, c.y, c.z)));
      if (fits) {
        chosenFacing = f;
        break;
      }
    }

    if (chosenFacing === null) {
      return {
        ok: false,
        nextBlueprint: blueprint,
        nextSelected: sel,
        message: 'Sem espaço para girar este bloco aqui — mova-o ou libere espaço ao redor.',
      };
    }

    const twinIdx = this.findMirrorTwinIndex(blueprint, sel);
    const nextBlocks = blueprint.blocks.map((b, idx) => {
      if (idx === selIdx) return { ...b, facing: chosenFacing! };
      if (idx === twinIdx) return { ...b, facing: mirrorFacingX(chosenFacing!) };
      return { ...b };
    });

    const nextSelected: SelectedBlockRef = {
      x: current.x,
      y: current.y,
      z: current.z,
      partId: current.partId,
      facing: chosenFacing,
    };

    return {
      ok: true,
      nextBlueprint: { faction: blueprint.faction, blocks: nextBlocks },
      nextSelected,
    };
  }

  /** Moves the selected block cleanly to a new grid position & facing (without altering CPU or limits) */
  moveSelectedBlock(
    blueprint: ShipBlueprint,
    sel: SelectedBlockRef,
    tx: number,
    ty: number,
    tz: number,
    newFacing: BlockFacing
  ): { ok: boolean; nextBlueprint: ShipBlueprint; nextSelected: SelectedBlockRef | null; message?: string } {
    const check = this.validateMove(blueprint, sel, tx, ty, tz, newFacing);
    if (!check.ok) {
      return { ok: false, nextBlueprint: blueprint, nextSelected: sel, message: check.reason };
    }

    const selIdx = blueprint.blocks.findIndex((b) => b.x === sel.x && b.y === sel.y && b.z === sel.z);
    if (selIdx < 0) {
      return { ok: false, nextBlueprint: blueprint, nextSelected: null, message: 'Bloco selecionado não encontrado.' };
    }
    const twinIdx = this.findMirrorTwinIndex(blueprint, sel);

    const nextBlocks = blueprint.blocks.map((b, idx) => {
      if (idx === selIdx) {
        return { ...b, x: tx, y: ty, z: tz, facing: newFacing };
      }
      if (check.willMirrorMove && idx === twinIdx) {
        return { ...b, x: -tx, y: ty, z: tz, facing: mirrorFacingX(newFacing) };
      }
      return { ...b };
    });

    const nextSelected: SelectedBlockRef = {
      x: tx,
      y: ty,
      z: tz,
      partId: sel.partId,
      facing: newFacing,
    };

    return {
      ok: true,
      nextBlueprint: { faction: blueprint.faction, blocks: nextBlocks },
      nextSelected,
    };
  }

  /** Removes the currently selected block (and its symmetric twin when Mirror X is active) */
  removeSelectedBlock(
    blueprint: ShipBlueprint,
    sel: SelectedBlockRef
  ): { ok: boolean; nextBlueprint: ShipBlueprint } {
    const selIdx = blueprint.blocks.findIndex((b) => b.x === sel.x && b.y === sel.y && b.z === sel.z);
    if (selIdx < 0) return { ok: false, nextBlueprint: blueprint };
    const twinIdx = this.findMirrorTwinIndex(blueprint, sel);
    const remaining = blueprint.blocks.filter((_, idx) => idx !== selIdx && idx !== twinIdx);
    return {
      ok: true,
      nextBlueprint: { faction: blueprint.faction, blocks: remaining },
    };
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
          reason: 'Cada navio só pode ter 1 Leme! Use Selecionar para mover/girar ou remova o Leme atual.',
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

  /** Applies a validated click/tap edit onto a cloned ShipBlueprint (build, select, move, or remove!) */
  applyAction(
    blueprint: ShipBlueprint,
    hover: BuilderHoverResult,
    maxCpu: number
  ): {
    ok: boolean;
    nextBlueprint: ShipBlueprint;
    selectedBlock?: SelectedBlockRef | null;
    completedMove?: boolean;
    message?: string;
  } {
    if (!hover.valid) {
      return { ok: false, nextBlueprint: blueprint, message: hover.reason };
    }

    if (hover.mode === 'select') {
      const blk = blueprint.blocks.find(
        (b) => b.x === hover.targetX && b.y === hover.targetY && b.z === hover.targetZ
      );
      if (!blk) {
        return { ok: false, nextBlueprint: blueprint, message: 'Bloco não encontrado.' };
      }
      return {
        ok: true,
        nextBlueprint: blueprint,
        selectedBlock: {
          x: blk.x,
          y: blk.y,
          z: blk.z,
          partId: blk.partId,
          facing: blk.facing,
        },
      };
    }

    if (hover.mode === 'move') {
      if (!this.selectedBlock) {
        return { ok: false, nextBlueprint: blueprint, message: 'Nenhum bloco selecionado para mover.' };
      }
      const res = this.moveSelectedBlock(
        blueprint,
        this.selectedBlock,
        hover.targetX,
        hover.targetY,
        hover.targetZ,
        hover.facing ?? this.facing
      );
      return {
        ok: res.ok,
        nextBlueprint: res.nextBlueprint,
        selectedBlock: res.nextSelected,
        completedMove: res.ok,
        message: res.message,
      };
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
      return {
        ok: true,
        nextBlueprint: { faction: blueprint.faction, blocks: remaining },
        selectedBlock: null,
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

    const placeFacing = this.facing;
    const nextBlocks: BlueprintBlock[] = [
      ...blueprint.blocks,
      {
        x: hover.targetX,
        y: hover.targetY,
        z: hover.targetZ,
        partId: this.selectedPart,
        facing: placeFacing,
      },
    ];

    if (validation.willMirror) {
      nextBlocks.push({
        x: -hover.targetX,
        y: hover.targetY,
        z: hover.targetZ,
        partId: this.selectedPart,
        facing: mirrorFacingX(placeFacing),
      });
    }

    return {
      ok: true,
      nextBlueprint: { faction: blueprint.faction, blocks: nextBlocks },
    };
  }
}
