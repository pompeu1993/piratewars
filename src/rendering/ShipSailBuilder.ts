import * as THREE from 'three';
import { drawFlagOnCanvas, type ShipFlag } from '../core/FlagGenerator';
import { DEFAULT_SHIP_STYLE, type ShipStyle } from '../core/ShipStyle';
import type { ShipModelType } from '../config/balance';

export interface SailRigResult {
  group: THREE.Group;
  sailBillows: THREE.Object3D[];
  yardPivots: THREE.Object3D[];
  pennants: THREE.Object3D[];
  topHeight: number;
  disposables: Array<{ dispose: () => void }>;
}

const WOOD_MAT = new THREE.MeshStandardMaterial({
  color: 0x5c3c24,
  roughness: 0.9,
  metalness: 0.04,
});

const DARK_WOOD_MAT = new THREE.MeshStandardMaterial({
  color: 0x3f2818,
  roughness: 0.92,
  metalness: 0.04,
});

/** Create a voxel-styled canvas sail texture with subtle stitched stripes and the ship's personal emblem */
function createSailMaterial(
  flag: ShipFlag,
  showEmblem: boolean,
  disposables: Array<{ dispose: () => void }>,
  style: ShipStyle = DEFAULT_SHIP_STYLE,
  compactMobile = false
): THREE.MeshStandardMaterial {
  const size = compactMobile ? 128 : 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    if (compactMobile) ctx.scale(0.5, 0.5);
    // Custom sail cloth color (default warm weathered cream)
    ctx.fillStyle = style.sailColor;
    ctx.fillRect(0, 0, 256, 256);

    // Subtle vertical woven cloth panels (voxel/pixel look)
    for (let x = 0; x < 256; x += 32) {
      ctx.fillStyle = x % 64 === 0 ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.07)';
      ctx.fillRect(x, 0, 32, 256);
    }

    // Subtle horizontal reefing seams
    ctx.fillStyle = 'rgba(20, 14, 10, 0.16)';
    for (const y of [64, 128, 192]) {
      ctx.fillRect(0, y, 256, 4);
    }

    // Custom sail accent bands + trim lines
    ctx.fillStyle = style.sailStripe;
    ctx.globalAlpha = 0.88;
    ctx.fillRect(0, 0, 256, 20);
    ctx.fillRect(0, 236, 256, 20);
    ctx.fillStyle = style.trimColor;
    ctx.fillRect(0, 20, 256, 7);
    ctx.fillRect(0, 229, 256, 7);
    ctx.globalAlpha = 1.0;

    // Personal pirate emblem centered on main sail
    if (showEmblem) {
      const cx = 128;
      const cy = 128;
      const r = 48;

      // Medallion backing
      ctx.fillStyle = flag.bg;
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1.0;

      ctx.strokeStyle = style.trimColor;
      ctx.lineWidth = 6;
      ctx.stroke();

      ctx.fillStyle = flag.emblemColor;
      ctx.strokeStyle = flag.emblemColor;
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';

      if (flag.emblem === 'skull') {
        ctx.beginPath();
        ctx.arc(cx, cy - 8, 28, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(cx - 16, cy + 12, 32, 18);
        ctx.fillStyle = flag.bg;
        ctx.beginPath();
        ctx.arc(cx - 10, cy - 8, 7, 0, Math.PI * 2);
        ctx.arc(cx + 10, cy - 8, 7, 0, Math.PI * 2);
        ctx.fill();
      } else if (flag.emblem === 'crown') {
        ctx.beginPath();
        ctx.moveTo(cx - 32, cy + 20);
        ctx.lineTo(cx - 28, cy - 16);
        ctx.lineTo(cx - 11, cy + 2);
        ctx.lineTo(cx, cy - 26);
        ctx.lineTo(cx + 11, cy + 2);
        ctx.lineTo(cx + 28, cy - 16);
        ctx.lineTo(cx + 32, cy + 20);
        ctx.closePath();
        ctx.fill();
      } else if (flag.emblem === 'star') {
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const a = -Math.PI / 2 + (i * Math.PI) / 5;
          const rad = i % 2 === 0 ? 34 : 15;
          const px = cx + Math.cos(a) * rad;
          const py = cy + Math.sin(a) * rad;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
      } else if (flag.emblem === 'diamond') {
        ctx.beginPath();
        ctx.moveTo(cx, cy - 34);
        ctx.lineTo(cx + 26, cy);
        ctx.lineTo(cx, cy + 34);
        ctx.lineTo(cx - 26, cy);
        ctx.closePath();
        ctx.fill();
      } else if (flag.emblem === 'swords') {
        ctx.beginPath();
        ctx.moveTo(cx - 26, cy - 26);
        ctx.lineTo(cx + 26, cy + 26);
        ctx.moveTo(cx + 26, cy - 26);
        ctx.lineTo(cx - 26, cy + 26);
        ctx.stroke();
      } else {
        // Anchor
        ctx.beginPath();
        ctx.moveTo(cx, cy - 28);
        ctx.lineTo(cx, cy + 26);
        ctx.moveTo(cx - 18, cy - 10);
        ctx.lineTo(cx + 18, cy - 10);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy + 4, 24, 0.18 * Math.PI, 0.82 * Math.PI);
        ctx.stroke();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = compactMobile ? 1 : 4;
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.88,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  disposables.push(tex, mat);
  return mat;
}

function createPennantMaterial(
  flag: ShipFlag,
  disposables: Array<{ dispose: () => void }>,
  compactMobile = false
): THREE.MeshStandardMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = compactMobile ? 64 : 128;
  canvas.height = compactMobile ? 40 : 80;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    if (compactMobile) ctx.scale(0.5, 0.5);
    drawFlagOnCanvas(ctx, flag, 2, 2, 124, 76);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    alphaTest: 0.2,
    roughness: 0.85,
    side: THREE.DoubleSide,
  });
  disposables.push(tex, mat);
  return mat;
}

/**
 * Builds a chunky voxel-stepped billowing square sail (curved forward toward +Z like wind filling canvas)
 * with top & bottom wooden yardarms.
 */
function buildVoxelSquareSail(
  width: number,
  height: number,
  bulgeDepth: number,
  sailMat: THREE.MeshStandardMaterial,
  disposables: Array<{ dispose: () => void }>,
  compactMobile = false
): { pivot: THREE.Group; billow: THREE.Group } {
  const pivot = new THREE.Group();

  // Top & bottom wooden yardarms (vergas)
  const sparThickness = Math.max(0.11, width * 0.036);
  const topSparGeom = new THREE.BoxGeometry(width * 1.12, sparThickness, sparThickness);
  const botSparGeom = new THREE.BoxGeometry(width * 1.04, sparThickness * 0.82, sparThickness * 0.82);
  disposables.push(topSparGeom, botSparGeom);

  const topSpar = new THREE.Mesh(topSparGeom, DARK_WOOD_MAT);
  topSpar.position.set(0, height * 0.5, 0);
  topSpar.castShadow = !compactMobile;
  pivot.add(topSpar);

  const botSpar = new THREE.Mesh(botSparGeom, DARK_WOOD_MAT);
  botSpar.position.set(0, -height * 0.5, bulgeDepth * 0.18);
  botSpar.castShadow = !compactMobile;
  pivot.add(botSpar);

  // Curved voxel-faceted sail mesh (bulging smoothly forward +Z with crisp flat normals)
  const segX = compactMobile ? 3 : 6;
  const segY = compactMobile ? 3 : 5;
  const sailGeom = new THREE.PlaneGeometry(width, height, segX, segY);
  const posAttr = sailGeom.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const px = posAttr.getX(i);
    const py = posAttr.getY(i);
    const nx = px / (width * 0.5); // -1..1
    const ny = py / (height * 0.5); // -1..1

    // Billow greatest at center, tapers cleanly to yardarms at top/bottom & leeches at sides
    const vertCurve = Math.cos(ny * Math.PI * 0.5);
    const horizCurve = 0.62 + 0.38 * Math.cos(nx * Math.PI * 0.5);
    const zBulge = vertCurve * horizCurve * bulgeDepth;

    // Slight trapezoidal widening toward bottom like real square sails
    const taperX = px * (1 - ny * 0.06);
    posAttr.setXYZ(i, taperX, py, zBulge);
  }
  sailGeom.computeVertexNormals();
  disposables.push(sailGeom);

  const billow = new THREE.Group();
  const sailMesh = new THREE.Mesh(sailGeom, sailMat);
  sailMesh.castShadow = !compactMobile;
  sailMesh.receiveShadow = !compactMobile;
  billow.add(sailMesh);

  // Give the sail subtle voxel cloth thickness on its vertical side edges
  pivot.add(billow);
  return { pivot, billow };
}

/** Builds a triangular bow jib sail stretching along the bowsprit */
function buildJibSail(
  length: number,
  height: number,
  sailMat: THREE.MeshStandardMaterial,
  disposables: Array<{ dispose: () => void }>
): THREE.Mesh {
  const geom = new THREE.BufferGeometry();
  // Triangle in YZ plane (mast stay top -> bowsprit tip -> deck tack) with slight lateral curve
  const verts = new Float32Array([
    0.0, height, 0.0,
    0.0, 0.15, length,
    0.22, height * 0.42, length * 0.48,

    0.0, 0.15, length,
    0.0, 0.0, 0.2,
    0.22, height * 0.42, length * 0.48,

    0.0, 0.0, 0.2,
    0.0, height, 0.0,
    0.22, height * 0.42, length * 0.48,
  ]);
  const uvs = new Float32Array([
    0.5, 0.95, 0.05, 0.05, 0.5, 0.45,
    0.05, 0.05, 0.95, 0.05, 0.5, 0.45,
    0.95, 0.05, 0.5, 0.95, 0.5, 0.45,
  ]);
  geom.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  disposables.push(geom);

  const mesh = new THREE.Mesh(geom, sailMat);
  mesh.castShadow = true;
  return mesh;
}

/** Builds a fluttering custom pirate pennant at the top of a mast */
function buildPennant(
  length: number,
  height: number,
  pennantMat: THREE.MeshStandardMaterial,
  disposables: Array<{ dispose: () => void }>
): THREE.Group {
  const pivot = new THREE.Group();
  const geom = new THREE.PlaneGeometry(length, height);
  // Rotate so pennant flies backward along -Z from the mast pole
  geom.rotateY(Math.PI / 2);
  geom.translate(0, 0, -length * 0.5);
  disposables.push(geom);

  const mesh = new THREE.Mesh(geom, pennantMat);
  pivot.add(mesh);
  return pivot;
}

function addWoodenMast(
  parent: THREE.Group,
  x: number,
  yBottom: number,
  yTop: number,
  z: number,
  radius: number,
  disposables: Array<{ dispose: () => void }>
): void {
  const h = yTop - yBottom;
  const geom = new THREE.BoxGeometry(radius * 2, h, radius * 2);
  disposables.push(geom);
  const mast = new THREE.Mesh(geom, WOOD_MAT);
  mast.position.set(x, yBottom + h * 0.5, z);
  mast.castShadow = true;
  mast.receiveShadow = true;
  parent.add(mast);
}

export function buildShipSailRig(
  modelType: ShipModelType,
  tier: number,
  flag: ShipFlag,
  shipStyle: ShipStyle = DEFAULT_SHIP_STYLE,
  compactMobile = false
): SailRigResult {
  const group = new THREE.Group();
  const sailBillows: THREE.Object3D[] = [];
  const yardPivots: THREE.Object3D[] = [];
  const pennants: THREE.Object3D[] = [];
  const disposables: Array<{ dispose: () => void }> = [];

  const mainSailMat = createSailMaterial(flag, true, disposables, shipStyle, compactMobile);
  const auxSailMat = createSailMaterial(flag, false, disposables, shipStyle, compactMobile);
  const pennantMat = createPennantMaterial(flag, disposables, compactMobile);

  if (modelType === 'Rowboat') {
    // Tier 1: Compact voxel wooden mast + single pirate square sail + custom top pennant
    const mastZ = 0.12;
    addWoodenMast(group, 0, 0.55, 4.05, mastZ, 0.11, disposables);

    const main = buildVoxelSquareSail(2.45, 2.05, 0.52, mainSailMat, disposables, compactMobile);
    main.pivot.position.set(0, 2.55, mastZ + 0.16);
    group.add(main.pivot);
    yardPivots.push(main.pivot);
    sailBillows.push(main.billow);

    const pen = buildPennant(1.25, 0.65, pennantMat, disposables);
    pen.position.set(0, 3.88, mastZ);
    group.add(pen);
    pennants.push(pen);

    return { group, sailBillows, yardPivots, pennants, topHeight: 4.35, disposables };
  }

  // Boat.glb has its built-in main mast centered at z = -0.35 (up to y = 7.55)
  const mainMastZ = -0.35;

  // Main Mast Lower Sail (big heroic square sail with personal pirate emblem)
  const mainLower = buildVoxelSquareSail(4.75, 2.6, 0.92, mainSailMat, disposables, compactMobile);
  mainLower.pivot.position.set(0, 4.1, mainMastZ + 0.34);
  group.add(mainLower.pivot);
  yardPivots.push(mainLower.pivot);
  sailBillows.push(mainLower.billow);

  // Main Mast Topsail (above crow's nest)
  const mainTop = buildVoxelSquareSail(3.35, 1.55, 0.62, auxSailMat, disposables, compactMobile);
  mainTop.pivot.position.set(0, 6.45, mainMastZ + 0.28);
  group.add(mainTop.pivot);
  yardPivots.push(mainTop.pivot);
  sailBillows.push(mainTop.billow);

  // Forward Jib Sail stretching toward Boat.glb's bowsprit (+Z)
  const jib = buildJibSail(3.25, 2.6, auxSailMat, disposables);
  jib.position.set(0, 2.65, 1.45);
  group.add(jib);
  sailBillows.push(jib);

  let topHeight = 8.4;

  // Main mast pennant (elevated on Tier 4 royal mast)
  if (tier >= 4) {
    // Extend main mast upward + add Royal Sail at the summit!
    addWoodenMast(group, 0, 6.6, 9.6, mainMastZ, 0.14, disposables);
    const royal = buildVoxelSquareSail(2.25, 1.15, 0.44, auxSailMat, disposables, compactMobile);
    royal.pivot.position.set(0, 8.2, mainMastZ + 0.22);
    group.add(royal.pivot);
    yardPivots.push(royal.pivot);
    sailBillows.push(royal.billow);

    const mainPen = buildPennant(2.1, 1.05, pennantMat, disposables);
    mainPen.position.set(0, 9.35, mainMastZ);
    group.add(mainPen);
    pennants.push(mainPen);
    topHeight = 9.95;
  } else {
    const mainPen = buildPennant(1.85, 0.95, pennantMat, disposables);
    mainPen.position.set(0, 7.65, mainMastZ);
    group.add(mainPen);
    pennants.push(mainPen);
  }

  // Tier 3+: Add full Foremast (Mastro de Proa) with Foresail + Fore Topsail!
  if (tier >= 3) {
    const foreZ = 2.0;
    addWoodenMast(group, 0, 2.1, 7.25, foreZ, 0.15, disposables);

    const foreLower = buildVoxelSquareSail(3.65, 2.15, 0.72, auxSailMat, disposables, compactMobile);
    foreLower.pivot.position.set(0, 4.15, foreZ + 0.26);
    group.add(foreLower.pivot);
    yardPivots.push(foreLower.pivot);
    sailBillows.push(foreLower.billow);

    const foreTop = buildVoxelSquareSail(2.45, 1.25, 0.48, auxSailMat, disposables, compactMobile);
    foreTop.pivot.position.set(0, 6.1, foreZ + 0.22);
    group.add(foreTop.pivot);
    yardPivots.push(foreTop.pivot);
    sailBillows.push(foreTop.billow);

    const forePen = buildPennant(1.4, 0.72, pennantMat, disposables);
    forePen.position.set(0, 7.1, foreZ);
    group.add(forePen);
    pennants.push(forePen);
  }

  // Tier 4 (Flagship Galeão): Add Stern Mizzenmast (Mastro de Popa) for classic 3-masted galleon silhouette!
  if (tier >= 4) {
    const mizzenZ = -3.05;
    addWoodenMast(group, 0, 3.3, 7.65, mizzenZ, 0.14, disposables);

    const mizzen = buildVoxelSquareSail(3.15, 1.9, 0.62, mainSailMat, disposables, compactMobile);
    mizzen.pivot.position.set(0, 5.55, mizzenZ + 0.24);
    group.add(mizzen.pivot);
    yardPivots.push(mizzen.pivot);
    sailBillows.push(mizzen.billow);

    const mizzenPen = buildPennant(1.45, 0.72, pennantMat, disposables);
    mizzenPen.position.set(0, 7.5, mizzenZ);
    group.add(mizzenPen);
    pennants.push(mizzenPen);
  }

  return { group, sailBillows, yardPivots, pennants, topHeight, disposables };
}
