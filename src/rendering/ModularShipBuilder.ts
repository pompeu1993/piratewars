import * as THREE from 'three';
import { FACTIONS, PARTS_CATALOG, type FactionId, type PartId } from '../config/factions';
import { drawFlagOnCanvas, type ShipFlag } from '../core/FlagGenerator';
import { VOXEL_SIZE, type BlockFacing, type BlueprintBlock } from '../core/ShipBlueprint';
import { DEFAULT_SHIP_STYLE, type ShipStyle } from '../core/ShipStyle';

export interface ModularBlockVisual {
  idx: number;
  x: number;
  y: number;
  z: number;
  partId: PartId;
  group: THREE.Group;
  materials: THREE.MeshStandardMaterial[];
}

export interface ModularShipVisualResult {
  group: THREE.Group;
  blockVisuals: ModularBlockVisual[];
  pickMeshes: THREE.Object3D[];
  sailBillows: THREE.Object3D[];
  yardPivots: THREE.Object3D[];
  pennants: THREE.Object3D[];
  ghostFadeMaterials: THREE.MeshStandardMaterial[];
  hullEmissiveMaterials: THREE.MeshStandardMaterial[];
  topHeight: number;
  disposables: Array<{ dispose: () => void }>;
}

const S = VOXEL_SIZE;

// Shared immutable unit geometries (zero per-ship geometry duplication -> 60 FPS on mobile!)
const SHARED_GEOMS = {
  cube: new THREE.BoxGeometry(S * 0.98, S * 0.96, S * 0.98),
  helmDeck3: new THREE.BoxGeometry(S * 0.98, S * 0.96, S * 2.94),
  helmTrim3: new THREE.BoxGeometry(S * 1.02, S * 0.16, S * 2.98),
  helmArmor3: new THREE.BoxGeometry(S * 1.04, S * 0.72, S * 2.96),
  helmSideRail3: new THREE.BoxGeometry(S * 0.12, S * 0.14, S * 2.86),
  trimBand: new THREE.BoxGeometry(S * 1.02, S * 0.16, S * 1.02),
  armorPlate: new THREE.BoxGeometry(S * 1.03, S * 0.72, S * 1.03),
  rivet: new THREE.BoxGeometry(S * 0.12, S * 0.12, S * 1.08),
  deckPlank: new THREE.BoxGeometry(S * 0.96, S * 0.12, S * 0.96),
  mastPost: new THREE.BoxGeometry(S * 0.18, S * 3.1, S * 0.18),
  tallMastPost: new THREE.BoxGeometry(S * 0.21, S * 4.6, S * 0.21),
  spar: new THREE.BoxGeometry(S * 2.15, S * 0.13, S * 0.13),
  wideSpar: new THREE.BoxGeometry(S * 2.95, S * 0.15, S * 0.15),
  gunBase: new THREE.BoxGeometry(S * 0.68, S * 0.34, S * 0.76),
  gunBarrel: new THREE.CylinderGeometry(S * 0.14, S * 0.18, S * 0.92, 8),
  heavyBarrel: new THREE.CylinderGeometry(S * 0.19, S * 0.24, S * 1.12, 8),
  wheelRing: new THREE.TorusGeometry(S * 0.34, S * 0.055, 6, 12),
  wheelSpoke: new THREE.BoxGeometry(S * 0.055, S * 0.84, S * 0.055),
  wheelHub: new THREE.CylinderGeometry(S * 0.09, S * 0.09, S * 0.16, 8),
  corePillar: new THREE.BoxGeometry(S * 0.34, S * 0.82, S * 0.3),
  helmRail: new THREE.BoxGeometry(S * 0.94, S * 0.12, S * 0.14),
  helmPost: new THREE.BoxGeometry(S * 0.14, S * 0.56, S * 0.14),
  coreGem: new THREE.OctahedronGeometry(S * 0.24, 0),
  spikeCone: new THREE.ConeGeometry(S * 0.24, S * 1.18, 6),
  bigHorn: new THREE.ConeGeometry(S * 0.3, S * 1.55, 6),
  barrelCyl: new THREE.CylinderGeometry(S * 0.24, S * 0.24, S * 0.56, 8),
  mortarTube: new THREE.CylinderGeometry(S * 0.28, S * 0.36, S * 0.88, 10),
  cauldronBowl: new THREE.CylinderGeometry(S * 0.44, S * 0.32, S * 0.55, 10),
  bellCone: new THREE.ConeGeometry(S * 0.34, S * 0.65, 8),
  rudderFin: new THREE.BoxGeometry(S * 0.14, S * 0.95, S * 0.92),
  prowWedge: createProwWedgeGeometry(),
  squareSail: createCurvedSailGeometry(S * 1.95, S * 1.65, S * 0.42),
  wideSail: createCurvedSailGeometry(S * 2.75, S * 2.05, S * 0.58),
  topSail: createCurvedSailGeometry(S * 2.0, S * 1.32, S * 0.42),
  lateenSail: createLateenSailGeometry(S * 2.35, S * 2.15),
  pennant: createPennantGeometry(S * 1.1, S * 0.52),
  // Captain mini voxel figure leaning forward onto the Helm Wheel!
  capLeg: new THREE.BoxGeometry(0.13, 0.34, 0.14),
  capBody: new THREE.BoxGeometry(0.36, 0.44, 0.24),
  capArm: new THREE.BoxGeometry(0.11, 0.11, 0.44),
  capHead: new THREE.BoxGeometry(0.28, 0.28, 0.28),
  capHat: new THREE.BoxGeometry(0.52, 0.14, 0.34),
  capHatCrown: new THREE.BoxGeometry(0.32, 0.16, 0.26),
  capPlume: new THREE.BoxGeometry(0.08, 0.24, 0.22),
  capEye: new THREE.BoxGeometry(0.06, 0.05, 0.04),
};

// Orient cylinder barrels, wheel hub & spikes forward along +Z cleanly once
SHARED_GEOMS.wheelHub.rotateX(Math.PI / 2);
SHARED_GEOMS.gunBarrel.rotateX(Math.PI / 2);
SHARED_GEOMS.heavyBarrel.rotateX(Math.PI / 2);
SHARED_GEOMS.spikeCone.rotateX(Math.PI / 2);
SHARED_GEOMS.bigHorn.rotateX(Math.PI / 2);

function createProwWedgeGeometry(): THREE.BufferGeometry {
  const hw = S * 0.49;
  const hh = S * 0.48;
  const hl = S * 0.49;
  // Sleek triangular voxel bow prism tapering cleanly to a knife edge at +Z
  const positions = new Float32Array([
    // Back face (-Z)
    -hw, -hh, -hl,   hw, -hh, -hl,   hw,  hh, -hl,
    -hw, -hh, -hl,   hw,  hh, -hl,  -hw,  hh, -hl,
    // Port sloped face (+X)
     hw, -hh, -hl,    0, -hh * 0.65, hl * 1.25,    0,  hh, hl * 1.35,
     hw, -hh, -hl,    0,  hh, hl * 1.35,   hw,  hh, -hl,
    // Starboard sloped face (-X)
     0, -hh * 0.65, hl * 1.25,  -hw, -hh, -hl,  -hw,  hh, -hl,
     0, -hh * 0.65, hl * 1.25,  -hw,  hh, -hl,    0,  hh, hl * 1.35,
    // Top deck triangle (+Y)
    -hw,  hh, -hl,   hw,  hh, -hl,    0,  hh, hl * 1.35,
    // Bottom keel triangle (-Y)
     hw, -hh, -hl,  -hw, -hh, -hl,    0, -hh * 0.65, hl * 1.25,
  ]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.computeVertexNormals();
  return g;
}

function createCurvedSailGeometry(width: number, height: number, bulge: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(width, height, 5, 4);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const nx = px / (width * 0.5);
    const ny = py / (height * 0.5);
    const z = Math.cos(ny * Math.PI * 0.5) * (0.62 + 0.38 * Math.cos(nx * Math.PI * 0.5)) * bulge;
    pos.setXYZ(i, px * (1 - ny * 0.06), py, z);
  }
  g.computeVertexNormals();
  return g;
}

function createLateenSailGeometry(width: number, height: number): THREE.BufferGeometry {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const verts = new Float32Array([
    -hw, -hh, 0,
     hw, -hh * 0.35, 0.25,
     0,  hh, 0.32,
  ]);
  const uvs = new Float32Array([0.05, 0.05, 0.95, 0.25, 0.5, 0.95]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

function createPennantGeometry(length: number, height: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(length, height);
  g.rotateY(Math.PI / 2);
  g.translate(0, 0, -length * 0.5);
  return g;
}

export function facingToYaw(facing: BlockFacing): number {
  switch (facing) {
    case 1:
      return Math.PI * 0.5; // +X (Port)
    case 2:
      return Math.PI; // -Z (Stern)
    case 3:
      return -Math.PI * 0.5; // -X (Starboard)
    default:
      return 0; // +Z (Bow)
  }
}

function createSailCanvasMaterial(
  flag: ShipFlag,
  style: ShipStyle,
  showEmblem: boolean,
  tintHex: string | null,
  disposables: Array<{ dispose: () => void }>,
  compactMobile: boolean
): THREE.MeshStandardMaterial {
  const size = compactMobile ? 128 : 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    if (compactMobile) ctx.scale(0.5, 0.5);
    ctx.fillStyle = tintHex ?? style.sailColor;
    ctx.fillRect(0, 0, 256, 256);

    for (let x = 0; x < 256; x += 32) {
      ctx.fillStyle = x % 64 === 0 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.07)';
      ctx.fillRect(x, 0, 32, 256);
    }
    ctx.fillStyle = style.sailStripe;
    ctx.globalAlpha = 0.88;
    ctx.fillRect(0, 0, 256, 22);
    ctx.fillRect(0, 234, 256, 22);
    ctx.fillStyle = style.trimColor;
    ctx.fillRect(0, 22, 256, 7);
    ctx.fillRect(0, 227, 256, 7);
    ctx.globalAlpha = 1.0;

    if (showEmblem) {
      const cx = 128;
      const cy = 128;
      ctx.fillStyle = flag.bg;
      ctx.beginPath();
      ctx.arc(cx, cy, 52, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = style.trimColor;
      ctx.lineWidth = 6;
      ctx.stroke();

      ctx.fillStyle = flag.emblemColor;
      ctx.strokeStyle = flag.emblemColor;
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      if (flag.emblem === 'skull') {
        ctx.beginPath();
        ctx.arc(cx, cy - 8, 26, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(cx - 14, cy + 12, 28, 16);
      } else if (flag.emblem === 'crown') {
        ctx.beginPath();
        ctx.moveTo(cx - 30, cy + 18);
        ctx.lineTo(cx - 26, cy - 16);
        ctx.lineTo(cx - 10, cy + 2);
        ctx.lineTo(cx, cy - 24);
        ctx.lineTo(cx + 10, cy + 2);
        ctx.lineTo(cx + 26, cy - 16);
        ctx.lineTo(cx + 30, cy + 18);
        ctx.closePath();
        ctx.fill();
      } else if (flag.emblem === 'swords') {
        ctx.beginPath();
        ctx.moveTo(cx - 24, cy - 24);
        ctx.lineTo(cx + 24, cy + 24);
        ctx.moveTo(cx + 24, cy - 24);
        ctx.lineTo(cx - 24, cy + 24);
        ctx.stroke();
      } else if (flag.emblem === 'star') {
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const a = -Math.PI / 2 + (i * Math.PI) / 5;
          const rad = i % 2 === 0 ? 32 : 14;
          const px = cx + Math.cos(a) * rad;
          const py = cy + Math.sin(a) * rad;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(cx, cy, 24, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.86,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  disposables.push(tex, mat);
  return mat;
}

function createPennantMat(
  flag: ShipFlag,
  disposables: Array<{ dispose: () => void }>,
  compactMobile: boolean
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

/** Builds a single stylized 3D voxel part mesh (also reused by the 3D Editor ghost preview!) */
export function buildSingleBlockGroup(
  partId: PartId,
  faction: FactionId,
  shipStyle: ShipStyle,
  sailMatMain: THREE.MeshStandardMaterial,
  sailMatAux: THREE.MeshStandardMaterial,
  pennantMat: THREE.MeshStandardMaterial,
  matCache: Map<string, THREE.MeshStandardMaterial>,
  disposables: Array<{ dispose: () => void }>,
  sailBillows: THREE.Object3D[],
  yardPivots: THREE.Object3D[],
  pennants: THREE.Object3D[],
  castShadow: boolean,
  isPrimarySail: boolean
): { group: THREE.Group; topLocalY: number; ownMaterials: THREE.MeshStandardMaterial[] } {
  const spec = PARTS_CATALOG[partId];
  const fDef = FACTIONS[faction];
  const group = new THREE.Group();
  const ownMaterials: THREE.MeshStandardMaterial[] = [];

  const getMat = (
    key: string,
    hex: string,
    roughness = 0.84,
    metalness = 0.08,
    emissiveHex?: string,
    emissiveInt = 0,
    applyHullTint = false
  ): THREE.MeshStandardMaterial => {
    const fullKey = `${key}:${hex}:${roughness}:${metalness}:${emissiveHex ?? ''}:${emissiveInt}:${applyHullTint ? shipStyle.hullTint : ''}`;
    let m = matCache.get(fullKey);
    if (!m) {
      const col = new THREE.Color(hex);
      if (applyHullTint && shipStyle.hullTint !== '#ffffff') {
        col.multiply(new THREE.Color(shipStyle.hullTint));
      }
      m = new THREE.MeshStandardMaterial({
        color: col,
        roughness,
        metalness,
        emissive: emissiveHex ? new THREE.Color(emissiveHex) : new THREE.Color(0x000000),
        emissiveIntensity: emissiveInt,
      });
      matCache.set(fullKey, m);
      disposables.push(m);
    }
    if (!ownMaterials.includes(m)) ownMaterials.push(m);
    return m;
  };

  const woodMat = getMat('wood', spec.color, 0.86, 0.06, undefined, 0, spec.category === 'hull');
  const accentMat = getMat('acc', spec.accentColor, 0.55, 0.35);
  const darkWoodMat = getMat('dwood', '#4a2e1b', 0.9, 0.05);
  const ironMat = getMat('iron', '#26303c', 0.45, 0.62);
  const trimMat = getMat('trim', shipStyle.trimColor, 0.42, 0.52);

  let topLocalY = S * 0.5;

  const addMesh = (
    geom: THREE.BufferGeometry,
    mat: THREE.MeshStandardMaterial,
    px = 0,
    py = 0,
    pz = 0,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1
  ): THREE.Mesh => {
    const m = new THREE.Mesh(geom, mat);
    m.position.set(px, py, pz);
    m.rotation.set(rx, ry, rz);
    m.scale.set(sx, sy, sz);
    m.castShadow = castShadow;
    m.receiveShadow = castShadow;
    group.add(m);
    return m;
  };

  if (spec.isHelm) {
    // =========================================================================
    // 3-BLOCK CAPTAIN'S HELM QUARTERDECK (Starter + Tier 2/3/4 Faction Helms with leaning Captain!)
    // Spans 3 contiguous blocks along local Z: front (+S), center (0), stern (-S)
    // =========================================================================
    const isImperialHelm = partId.startsWith('helm_imperial_');
    const isCursedHelm = partId.startsWith('helm_cursed_');
    const isCorsairHelm = partId.startsWith('helm_corsair_');
    const tier = spec.tier;

    // 1. 3-block-long Command Quarterdeck Base (oak / ironclad steel / cursed obsidian!)
    const baseMat = getMat(
      `helmBase_${partId}`,
      spec.color,
      isImperialHelm ? 0.52 : 0.82,
      isImperialHelm ? 0.42 : 0.1,
      isCursedHelm ? spec.accentColor : undefined,
      isCursedHelm ? 0.16 : 0,
      partId === 'core_helm'
    );
    addMesh(SHARED_GEOMS.helmDeck3, baseMat, 0, 0, 0);
    if (isImperialHelm && tier >= 3) {
      addMesh(SHARED_GEOMS.helmArmor3, ironMat, 0, 0, 0);
    }
    const helmTrim = getMat(
      `helmTrim_${partId}`,
      tier >= 2 ? spec.accentColor : shipStyle.trimColor,
      0.38,
      0.52,
      isCursedHelm ? spec.accentColor : undefined,
      isCursedHelm ? 0.35 : 0
    );
    addMesh(SHARED_GEOMS.helmTrim3, helmTrim, 0, S * 0.42, 0);

    // Quarterdeck perimeter posts & timber/iron handrails along the 3-block length
    const railMat = isImperialHelm ? ironMat : darkWoodMat;
    for (const rz of [-S * 1.32, 0, S * 1.32]) {
      addMesh(SHARED_GEOMS.helmPost, railMat, -S * 0.43, S * 0.72, rz);
      addMesh(SHARED_GEOMS.helmPost, railMat, S * 0.43, S * 0.72, rz);
    }
    addMesh(SHARED_GEOMS.helmSideRail3, helmTrim, -S * 0.43, S * 0.98, 0);
    addMesh(SHARED_GEOMS.helmSideRail3, helmTrim, S * 0.43, S * 0.98, 0);
    addMesh(SHARED_GEOMS.helmRail, helmTrim, 0, S * 0.98, -S * 1.34);

    // 2. Forward Helm Binnacle Post + Detailed 8-Spoke Captain's Ship Wheel (centered cleanly in front of Captain)
    const wheelZ = S * 0.44;
    const wheelY = S * 1.08;
    addMesh(SHARED_GEOMS.corePillar, railMat, 0, S * 0.78, S * 0.56);
    const wheelMat = tier >= 2 ? helmTrim : darkWoodMat;
    addMesh(SHARED_GEOMS.wheelRing, wheelMat, 0, wheelY, wheelZ);
    addMesh(SHARED_GEOMS.wheelHub, trimMat, 0, wheelY, wheelZ);
    // 4 intersecting spoke bars -> iconic 8-spoke nautical helm wheel!
    addMesh(SHARED_GEOMS.wheelSpoke, wheelMat, 0, wheelY, wheelZ, 0, 0, 0);
    addMesh(SHARED_GEOMS.wheelSpoke, wheelMat, 0, wheelY, wheelZ, 0, 0, Math.PI * 0.5);
    addMesh(SHARED_GEOMS.wheelSpoke, wheelMat, 0, wheelY, wheelZ, 0, 0, Math.PI * 0.25);
    addMesh(SHARED_GEOMS.wheelSpoke, wheelMat, 0, wheelY, wheelZ, 0, 0, -Math.PI * 0.25);

    // Forward compass pedestal + glowing faction crest at the front cell (+S)
    const crestColor = tier >= 2 ? spec.accentColor : fDef.primaryColor;
    const gemMat = getMat(`helmGem_${partId}`, crestColor, 0.22, 0.2, crestColor, tier >= 3 ? 1.15 : 0.75);
    const gemScale = 0.82 + tier * 0.16;
    addMesh(SHARED_GEOMS.corePillar, railMat, 0, S * 0.68, S * 1.12, 0, 0, 0, 0.8, 0.7, 0.8);
    addMesh(SHARED_GEOMS.coreGem, gemMat, 0, S * 1.24, S * 1.12, 0, 0, 0, gemScale, gemScale, gemScale);
    if (tier >= 3) {
      // Stern quarterdeck lanterns / braziers on Tier 3+ Helms!
      addMesh(SHARED_GEOMS.coreGem, gemMat, -S * 0.43, S * 1.26, -S * 1.32, 0, 0, 0, 0.62, 0.62, 0.62);
      addMesh(SHARED_GEOMS.coreGem, gemMat, S * 0.43, S * 1.26, -S * 1.32, 0, 0, 0, 0.62, 0.62, 0.62);
    }

    // 3. CAPTAIN STANDING BEHIND & LEANING FORWARD ONTO THE WHEEL (O Leme vem com o capitão apoiado!)
    const coatHex = isImperialHelm
      ? '#1d4ed8'
      : isCursedHelm
        ? '#1f2937'
        : isCorsairHelm
          ? '#b91c1c'
          : fDef.primaryColor;
    const coatMat = getMat(`capCoat_${partId}`, coatHex, 0.76, 0.08);
    const pantsMat = getMat('capPants', '#23272f', 0.88, 0.05);
    const skinMat = getMat(
      isCursedHelm ? 'skinCursed' : 'skinWarm',
      isCursedHelm ? '#a7f3d0' : '#f1c29b',
      0.8,
      0.04,
      isCursedHelm ? '#34d399' : undefined,
      isCursedHelm ? 0.35 : 0
    );
    const hatMat = getMat('hatDark', isImperialHelm ? '#0f172a' : '#1c1917', 0.82, 0.08);
    const plumeMat = getMat(`capPlume_${partId}`, tier >= 2 ? spec.accentColor : '#ef4444', 0.65, 0.12);

    // Planted boots/legs standing firmly on deck behind the wheel
    addMesh(SHARED_GEOMS.capLeg, pantsMat, -0.12, S * 0.64, -S * 0.12, 0.16, 0, 0);
    addMesh(SHARED_GEOMS.capLeg, pantsMat, 0.12, S * 0.64, -S * 0.12, 0.16, 0, 0);
    // Torso leaning forward over the helm wheel (rx = +0.28 tilts shoulders straight toward +Z wheel!)
    addMesh(SHARED_GEOMS.capBody, coatMat, 0, S * 0.94, -S * 0.04, 0.28, 0, 0);
    if (tier >= 2) {
      addMesh(SHARED_GEOMS.capArm, helmTrim, -0.22, S * 1.09, 0.0, 0, 0, 0, 1.15, 0.85, 0.35);
      addMesh(SHARED_GEOMS.capArm, helmTrim, 0.22, S * 1.09, 0.0, 0, 0, 0, 1.15, 0.85, 0.35);
    }
    // BOTH outstretched arms reaching forward gripping the left & right rims of the wheel!
    addMesh(SHARED_GEOMS.capArm, coatMat, -0.25, S * 1.06, S * 0.2, -0.06, -0.18, 0);
    addMesh(SHARED_GEOMS.capArm, coatMat, 0.25, S * 1.06, S * 0.2, -0.06, 0.18, 0);
    // Captain head looking forward across the bow
    addMesh(SHARED_GEOMS.capHead, skinMat, 0, S * 1.26, S * 0.04, 0.08, 0, 0);
    if (isCursedHelm) {
      const eyeMat = getMat('cursedEye', '#5eead4', 0.1, 0.1, '#2dd4bf', 1.8);
      addMesh(SHARED_GEOMS.capEye, eyeMat, -0.06, S * 1.28, S * 0.04 + 0.14);
      addMesh(SHARED_GEOMS.capEye, eyeMat, 0.06, S * 1.28, S * 0.04 + 0.14);
    }
    // Captain Tricorn / Admiral Bicorn hat + feather plume!
    addMesh(SHARED_GEOMS.capHat, hatMat, 0, S * 1.42, S * 0.04, 0.06, 0, 0);
    addMesh(SHARED_GEOMS.capHatCrown, hatMat, 0, S * 1.52, S * 0.04, 0.06, 0, 0);
    if (tier >= 2 || isCorsairHelm) {
      addMesh(SHARED_GEOMS.capPlume, plumeMat, 0.18, S * 1.6, 0.0, -0.25, 0, -0.28);
    }
    topLocalY = S * 1.88;
  } else if (partId === 'prow_wood') {
    addMesh(SHARED_GEOMS.prowWedge, woodMat, 0, 0, 0);
    addMesh(SHARED_GEOMS.trimBand, trimMat, 0, S * 0.42, -S * 0.28, 0, 0, 0, 0.72, 0.8, 0.45);
    topLocalY = S * 0.52;
  } else if (partId === 'armor_iron' || partId === 'hull_citadel') {
    addMesh(SHARED_GEOMS.cube, woodMat, 0, 0, 0);
    addMesh(SHARED_GEOMS.armorPlate, ironMat, 0, 0, 0);
    addMesh(SHARED_GEOMS.trimBand, partId === 'hull_citadel' ? trimMat : accentMat, 0, S * 0.42, 0);
    addMesh(SHARED_GEOMS.rivet, trimMat, -S * 0.34, 0.12, 0);
    addMesh(SHARED_GEOMS.rivet, trimMat, S * 0.34, 0.12, 0);
  } else if (partId === 'hull_wood' || partId === 'hull_light' || partId === 'hull_oak' || partId === 'hull_cursed') {
    addMesh(SHARED_GEOMS.cube, woodMat, 0, 0, 0);
    const bandColor = partId === 'hull_cursed'
      ? getMat('cursedGlow', '#34d399', 0.4, 0.2, '#10b981', 0.45)
      : partId === 'hull_oak'
        ? trimMat
        : accentMat;
    addMesh(SHARED_GEOMS.trimBand, bandColor, 0, S * 0.38, 0);
  } else if (partId === 'ram_spike' || partId === 'ram_leviathan') {
    const isBig = partId === 'ram_leviathan';
    addMesh(SHARED_GEOMS.prowWedge, isBig ? getMat('boneBase', '#3b2f3f', 0.72, 0.25) : ironMat, 0, 0, 0);
    const spikeMat = isBig
      ? getMat('boneHorn', '#e2e8f0', 0.45, 0.15, '#a855f7', 0.38)
      : getMat('spikeIron', '#94a3b8', 0.35, 0.78, '#10b981', 0.25);
    addMesh(isBig ? SHARED_GEOMS.bigHorn : SHARED_GEOMS.spikeCone, spikeMat, 0, 0.05, S * 0.82);
    addMesh(SHARED_GEOMS.spikeCone, spikeMat, S * 0.28, -0.05, S * 0.56, 0, 0.22, 0, 0.78, 0.78, 0.78);
    addMesh(SHARED_GEOMS.spikeCone, spikeMat, -S * 0.28, -0.05, S * 0.56, 0, -0.22, 0, 0.78, 0.78, 0.78);
    topLocalY = S * 0.7;
  } else if (partId === 'rudder_turbo') {
    addMesh(SHARED_GEOMS.deckPlank, darkWoodMat, 0, -S * 0.32, 0);
    const glowFinMat = getMat('rudderFin', '#14b8a6', 0.38, 0.42, '#2dd4bf', 0.42);
    addMesh(SHARED_GEOMS.rudderFin, glowFinMat, 0, 0.05, -S * 0.22);
    addMesh(SHARED_GEOMS.rudderFin, trimMat, S * 0.28, -0.08, -S * 0.18, 0, 0, 0.35, 0.7, 0.65, 0.7);
    addMesh(SHARED_GEOMS.rudderFin, trimMat, -S * 0.28, -0.08, -S * 0.18, 0, 0, -0.35, 0.7, 0.65, 0.7);
    topLocalY = S * 0.85;
  } else if (spec.category === 'sail') {
    const isGrand =
      partId === 'sail_grand_corsair' || partId === 'sail_galleon' || partId === 'sail_abyssal';
    const isLateen = partId === 'sail_corsair' || partId === 'sail_tattered';
    const sMat = isPrimarySail ? sailMatMain : sailMatAux;

    addMesh(SHARED_GEOMS.deckPlank, darkWoodMat, 0, -S * 0.4, 0);
    addMesh(isGrand ? SHARED_GEOMS.tallMastPost : SHARED_GEOMS.mastPost, darkWoodMat, 0, isGrand ? S * 1.9 : S * 1.2, 0);

    const yardPivot = new THREE.Group();
    yardPivot.position.set(0, isGrand ? S * 1.65 : S * 1.35, S * 0.14);
    const billow = new THREE.Group();

    if (isLateen) {
      const spar = new THREE.Mesh(SHARED_GEOMS.spar, darkWoodMat);
      spar.rotation.z = 0.42;
      spar.position.set(0, 0.12, 0);
      yardPivot.add(spar);
      const sailMesh = new THREE.Mesh(SHARED_GEOMS.lateenSail, sMat);
      sailMesh.castShadow = castShadow;
      billow.add(sailMesh);
    } else if (isGrand) {
      const botSpar = new THREE.Mesh(SHARED_GEOMS.wideSpar, darkWoodMat);
      botSpar.position.set(0, S * 0.98, 0);
      yardPivot.add(botSpar);
      const lowerSail = new THREE.Mesh(SHARED_GEOMS.wideSail, sMat);
      lowerSail.castShadow = castShadow;
      billow.add(lowerSail);

      const topSpar = new THREE.Mesh(SHARED_GEOMS.spar, darkWoodMat);
      topSpar.position.set(0, S * 2.15, 0);
      yardPivot.add(topSpar);
      const upperSail = new THREE.Mesh(SHARED_GEOMS.topSail, sailMatAux);
      upperSail.position.set(0, S * 1.72, 0);
      upperSail.castShadow = castShadow;
      billow.add(upperSail);
    } else {
      const topSpar = new THREE.Mesh(SHARED_GEOMS.spar, darkWoodMat);
      topSpar.position.set(0, S * 0.82, 0);
      yardPivot.add(topSpar);
      const sailMesh = new THREE.Mesh(SHARED_GEOMS.squareSail, sMat);
      sailMesh.castShadow = castShadow;
      billow.add(sailMesh);
    }

    yardPivot.add(billow);
    group.add(yardPivot);
    yardPivots.push(yardPivot);
    sailBillows.push(billow);

    const penPivot = new THREE.Group();
    penPivot.position.set(0, isGrand ? S * 4.05 : S * 2.65, 0);
    const penMesh = new THREE.Mesh(SHARED_GEOMS.pennant, pennantMat);
    penPivot.add(penMesh);
    group.add(penPivot);
    pennants.push(penPivot);

    topLocalY = isGrand ? S * 4.35 : S * 2.95;
  } else if (spec.cannon) {
    // 1, 2, or 3 cannon barrels mounted on a wooden gun carriage pointing along +Z!
    addMesh(SHARED_GEOMS.deckPlank, darkWoodMat, 0, -S * 0.42, 0);
    addMesh(SHARED_GEOMS.gunBase, darkWoodMat, 0, -S * 0.18, -S * 0.05);
    const isHeavy = spec.cannon.projectileRadius >= 0.45;
    const isCursed = partId === 'cannon_cursed' || partId === 'cannon_hellfire';
    const barrelMat = isCursed
      ? getMat('cursedGun', '#2e1065', 0.35, 0.72, '#22c55e', 0.48)
      : getMat('gunMetal', spec.color, 0.36, 0.78);
    const bGeom = isHeavy ? SHARED_GEOMS.heavyBarrel : SHARED_GEOMS.gunBarrel;
    const barrels = spec.cannon.barrels;
    for (let b = 0; b < barrels; b++) {
      const offset = barrels === 1 ? 0 : (b / (barrels - 1) - 0.5) * (isHeavy ? S * 0.46 : S * 0.42);
      addMesh(bGeom, barrelMat, offset, S * 0.06, S * 0.22);
    }
    // Accent breech ring
    addMesh(SHARED_GEOMS.trimBand, accentMat, 0, S * 0.06, -S * 0.16, 0, 0, 0, 0.55, 1.3, 0.25);
    topLocalY = S * 0.55;
  } else if (partId === 'skill_barrel') {
    addMesh(SHARED_GEOMS.deckPlank, darkWoodMat, 0, -S * 0.42, 0);
    const redMat = getMat('redBar', '#dc2626', 0.55, 0.18, '#ef4444', 0.35);
    addMesh(SHARED_GEOMS.barrelCyl, redMat, -S * 0.22, -S * 0.06, 0);
    addMesh(SHARED_GEOMS.barrelCyl, redMat, S * 0.22, -S * 0.06, 0);
    addMesh(SHARED_GEOMS.barrelCyl, trimMat, 0, S * 0.28, 0, 0, 0, Math.PI * 0.5);
    topLocalY = S * 0.68;
  } else if (partId === 'skill_mortar') {
    addMesh(SHARED_GEOMS.deckPlank, ironMat, 0, -S * 0.42, 0);
    addMesh(SHARED_GEOMS.gunBase, ironMat, 0, -S * 0.16, 0);
    const tubeMat = getMat('mortarTube', '#1f2937', 0.35, 0.78, '#ff3d00', 0.32);
    addMesh(SHARED_GEOMS.mortarTube, tubeMat, 0, S * 0.22, 0, -0.32, 0, 0);
    topLocalY = S * 0.92;
  } else if (partId === 'skill_ghost') {
    addMesh(SHARED_GEOMS.deckPlank, darkWoodMat, 0, -S * 0.42, 0);
    const mistGemMat = getMat('ghostOrb', '#67e8f9', 0.2, 0.1, '#22d3ee', 0.95);
    addMesh(SHARED_GEOMS.corePillar, ironMat, 0, -S * 0.02, 0, 0, 0, 0, 0.7, 0.7, 0.7);
    addMesh(SHARED_GEOMS.coreGem, mistGemMat, 0, S * 0.55, 0, 0, 0, 0, 1.35, 1.55, 1.35);
    topLocalY = S * 1.05;
  } else if (partId === 'skill_greek') {
    addMesh(SHARED_GEOMS.deckPlank, darkWoodMat, 0, -S * 0.42, 0);
    addMesh(SHARED_GEOMS.cauldronBowl, ironMat, 0, -S * 0.08, 0);
    const greenFireMat = getMat('greekGlow', '#4ade80', 0.2, 0.05, '#22c55e', 1.0);
    addMesh(SHARED_GEOMS.coreGem, greenFireMat, 0, S * 0.28, 0, 0, 0, 0, 1.25, 0.85, 1.25);
    topLocalY = S * 0.78;
  } else if (partId === 'skill_dutchman') {
    addMesh(SHARED_GEOMS.deckPlank, darkWoodMat, 0, -S * 0.42, 0);
    const bellMat = getMat('dutchBell', '#14b8a6', 0.3, 0.65, '#2dd4bf', 0.75);
    addMesh(SHARED_GEOMS.corePillar, darkWoodMat, -S * 0.3, S * 0.05, 0, 0, 0, 0, 0.4, 1.1, 0.4);
    addMesh(SHARED_GEOMS.corePillar, darkWoodMat, S * 0.3, S * 0.05, 0, 0, 0, 0, 0.4, 1.1, 0.4);
    addMesh(SHARED_GEOMS.bellCone, bellMat, 0, S * 0.28, 0);
    topLocalY = S * 0.95;
  } else {
    addMesh(SHARED_GEOMS.cube, woodMat, 0, 0, 0);
  }

  return { group, topLocalY, ownMaterials };
}

/** Builds the complete live 3D modular voxel ship from a list of BlueprintBlocks (with visible deck crew!) */
export function buildModularShipVisual(
  blocks: readonly BlueprintBlock[],
  faction: FactionId,
  flag: ShipFlag,
  shipStyle: ShipStyle = DEFAULT_SHIP_STYLE,
  compactMobile = false,
  activeCrewCount = 2
): ModularShipVisualResult {
  const group = new THREE.Group();
  const blockVisuals: ModularBlockVisual[] = [];
  const pickMeshes: THREE.Object3D[] = [];
  const sailBillows: THREE.Object3D[] = [];
  const yardPivots: THREE.Object3D[] = [];
  const pennants: THREE.Object3D[] = [];
  const disposables: Array<{ dispose: () => void }> = [];
  const matCache = new Map<string, THREE.MeshStandardMaterial>();

  const sailMatMain = createSailCanvasMaterial(flag, shipStyle, true, null, disposables, compactMobile);
  const sailMatAux = createSailCanvasMaterial(flag, shipStyle, false, null, disposables, compactMobile);
  const pennantMat = createPennantMat(flag, disposables, compactMobile);
  const castShadow = !compactMobile;

  let primarySailPlaced = false;
  let topHeight = 3.2;

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const spec = PARTS_CATALOG[b.partId];
    if (!spec) continue;

    const isPrimary = spec.category === 'sail' && !primarySailPlaced;
    if (isPrimary) primarySailPlaced = true;

    const built = buildSingleBlockGroup(
      b.partId,
      faction,
      shipStyle,
      sailMatMain,
      sailMatAux,
      pennantMat,
      matCache,
      disposables,
      sailBillows,
      yardPivots,
      pennants,
      castShadow,
      isPrimary
    );

    const worldY = (b.y + 0.5) * S;
    built.group.position.set(b.x * S, worldY, b.z * S);
    built.group.rotation.y = facingToYaw(b.facing);
    built.group.userData.blockIdx = i;
    built.group.userData.blockGrid = { x: b.x, y: b.y, z: b.z, partId: b.partId, idx: i };

    // Tag child meshes for fast raycasting in the 3D Ship Builder Editor
    built.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.userData.blockGrid = { x: b.x, y: b.y, z: b.z, partId: b.partId, idx: i };
        pickMeshes.push(obj);
      }
    });

    const blkTop = worldY + built.topLocalY;
    if (blkTop > topHeight) topHeight = blkTop;

    group.add(built.group);
    blockVisuals.push({
      idx: i,
      x: b.x,
      y: b.y,
      z: b.z,
      partId: b.partId,
      group: built.group,
      materials: built.ownMaterials,
    });
  }

  // Place active mini voxel repair crewmates standing right on open hull deck blocks!
  if (activeCrewCount > 0 && blockVisuals.length > 0) {
    const occupiedSet = new Set<string>();
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (PARTS_CATALOG[b.partId]?.isHelm) {
        occupiedSet.add(`${b.x},${b.y},${b.z}`);
        if (b.facing === 1 || b.facing === 3) {
          occupiedSet.add(`${b.x - 1},${b.y},${b.z}`);
          occupiedSet.add(`${b.x + 1},${b.y},${b.z}`);
        } else {
          occupiedSet.add(`${b.x},${b.y},${b.z - 1}`);
          occupiedSet.add(`${b.x},${b.y},${b.z + 1}`);
        }
      } else {
        occupiedSet.add(`${b.x},${b.y},${b.z}`);
      }
    }

    const shirtMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(FACTIONS[faction].primaryColor),
      roughness: 0.82,
    });
    const skinMat = new THREE.MeshStandardMaterial({
      color: faction === 'cursed' ? 0xa7f3d0 : 0xf1c29b,
      roughness: 0.84,
    });
    const bandanaMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(flag.bg),
      roughness: 0.82,
    });
    disposables.push(shirtMat, skinMat, bandanaMat);

    let placedCrew = 0;
    for (let i = 0; i < blockVisuals.length && placedCrew < activeCrewCount; i++) {
      const bv = blockVisuals[i];
      const spec = PARTS_CATALOG[bv.partId];
      if (!spec || spec.category !== 'hull') continue;
      if (occupiedSet.has(`${bv.x},${bv.y + 1},${bv.z}`)) continue;

      const sailor = new THREE.Group();
      const ox = ((placedCrew % 2) * 2 - 1) * 0.22;
      const oz = ((placedCrew % 3) - 1) * 0.16;
      sailor.position.set(ox, S * 0.5, oz);
      sailor.rotation.y = (placedCrew * 1.7) % (Math.PI * 2);

      const torso = new THREE.Mesh(SHARED_GEOMS.capBody, shirtMat);
      torso.scale.setScalar(0.74);
      torso.position.y = 0.22;
      sailor.add(torso);

      const head = new THREE.Mesh(SHARED_GEOMS.capHead, skinMat);
      head.scale.setScalar(0.76);
      head.position.y = 0.48;
      sailor.add(head);

      const band = new THREE.Mesh(SHARED_GEOMS.capHat, bandanaMat);
      band.scale.set(0.62, 0.72, 0.72);
      band.position.y = 0.6;
      sailor.add(band);

      // Attach sailor directly to their deck block so if that block breaks, they disappear with it!
      bv.group.add(sailor);
      placedCrew++;
    }
  }

  const hullEmissiveMaterials: THREE.MeshStandardMaterial[] = Array.from(matCache.values());
  const ghostFadeMaterials: THREE.MeshStandardMaterial[] = [
    ...hullEmissiveMaterials,
    sailMatMain,
    sailMatAux,
    pennantMat,
  ];

  return {
    group,
    blockVisuals,
    pickMeshes,
    sailBillows,
    yardPivots,
    pennants,
    ghostFadeMaterials,
    hullEmissiveMaterials,
    topHeight,
    disposables,
  };
}
