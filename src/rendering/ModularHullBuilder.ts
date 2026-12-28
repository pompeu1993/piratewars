import * as THREE from 'three';
import { FACTIONS, PARTS_CATALOG, type PartId } from '../config/factions';
import {
  getDefaultHullForFaction,
  HULL_MODELS,
  type HullModelSpec,
  type LoadoutModuleSpec,
  type ShipLoadout,
} from '../config/shipLoadout';
import type { AssetManager } from '../core/AssetManager';
import { drawFlagOnCanvas, type ShipFlag } from '../core/FlagGenerator';
import { DEFAULT_SHIP_STYLE, type ShipStyle } from '../core/ShipStyle';

export interface HullModuleVisual {
  idx: number;
  baseX: number;
  baseY: number;
  baseZ: number;
  baseYaw: number;
  partId: PartId;
  group: THREE.Group;
}

export interface ModularHullVisualResult {
  group: THREE.Group;
  moduleVisuals: HullModuleVisual[];
  crewMeshes: THREE.Group[];
  sailBillows: THREE.Object3D[];
  yardPivots: THREE.Object3D[];
  pennants: THREE.Object3D[];
  ghostFadeMaterials: THREE.MeshStandardMaterial[];
  hullEmissiveMaterials: THREE.MeshStandardMaterial[];
  topHeight: number;
  disposables: Array<{ dispose: () => void }>;
}

// Shared primitive geometries (zero redundant GPU allocations across ships!)
const G = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
  cone: new THREE.ConeGeometry(0.5, 1, 6),
  torus: new THREE.TorusGeometry(0.45, 0.08, 6, 12),
  sphere: new THREE.SphereGeometry(0.5, 8, 6),
  capLegs: new THREE.BoxGeometry(0.14, 0.34, 0.16),
  capBody: new THREE.BoxGeometry(0.38, 0.46, 0.26),
  capHead: new THREE.BoxGeometry(0.3, 0.3, 0.3),
  capHat: new THREE.BoxGeometry(0.52, 0.11, 0.46),
  capHatTop: new THREE.BoxGeometry(0.32, 0.18, 0.3),
};

function createSailMaterial(
  flag: ShipFlag,
  style: ShipStyle,
  showEmblem: boolean,
  compactMobile: boolean,
  disposables: Array<{ dispose: () => void }>,
  tintHex?: string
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
    ctx.globalAlpha = 0.9;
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

function createPennantMaterial(
  flag: ShipFlag,
  compactMobile: boolean,
  disposables: Array<{ dispose: () => void }>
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
    roughness: 0.84,
    side: THREE.DoubleSide,
  });
  disposables.push(tex, mat);
  return mat;
}

function makeCurvedSailGeom(width: number, height: number, bulge: number, compactMobile: boolean): THREE.PlaneGeometry {
  const segX = compactMobile ? 3 : 6;
  const segY = compactMobile ? 3 : 5;
  const geom = new THREE.PlaneGeometry(width, height, segX, segY);
  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const nx = px / (width * 0.5);
    const ny = py / (height * 0.5);
    const zB = Math.cos(ny * Math.PI * 0.5) * (0.64 + 0.36 * Math.cos(nx * Math.PI * 0.5)) * bulge;
    pos.setXYZ(i, px * (1 - ny * 0.06), py, zB);
  }
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a complete 3D warship from real FreeSample voxel GLB models (Casco P = Rowboat.glb,
 * Casco M = Boat.glb, Casco G = War-Galleon Boat.glb) + modular pre-built Cannons, Rams,
 * Sails, Side Armor, Captain's Helm, Skill Relics & FreeSample Deck Accessories!
 */
export function buildModularHullVisual(
  assets: AssetManager,
  loadout: ShipLoadout,
  modules: readonly LoadoutModuleSpec[],
  flag: ShipFlag,
  style: ShipStyle = DEFAULT_SHIP_STYLE,
  compactMobile = false,
  activeCrewCount = 0
): ModularHullVisualResult {
  const hull: HullModelSpec =
    HULL_MODELS[loadout.hullId] ?? HULL_MODELS[getDefaultHullForFaction(loadout.faction, 'P')];
  const fDef = FACTIONS[loadout.faction];
  const castShadow = !compactMobile;

  const root = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const matCache = new Map<string, THREE.MeshStandardMaterial>();
  const sailBillows: THREE.Object3D[] = [];
  const yardPivots: THREE.Object3D[] = [];
  const pennants: THREE.Object3D[] = [];
  const moduleVisuals: HullModuleVisual[] = [];
  const crewMeshes: THREE.Group[] = [];

  const getMat = (
    hex: string,
    opts?: { roughness?: number; metalness?: number; emissive?: string; emissiveIntensity?: number }
  ): THREE.MeshStandardMaterial => {
    const key = `${hex}|${opts?.roughness ?? 0.84}|${opts?.metalness ?? 0.1}|${opts?.emissive ?? ''}|${opts?.emissiveIntensity ?? 0}`;
    let m = matCache.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        color: new THREE.Color(hex),
        roughness: opts?.roughness ?? 0.84,
        metalness: opts?.metalness ?? 0.1,
        emissive: opts?.emissive ? new THREE.Color(opts.emissive) : new THREE.Color(0x000000),
        emissiveIntensity: opts?.emissiveIntensity ?? 0,
      });
      matCache.set(key, m);
      disposables.push(m);
    }
    return m;
  };

  // -----------------------------------------------------------------
  // 1. REAL FREESAMPLE BASE HULL (Rowboat.glb for P, Boat.glb for M/G!)
  // -----------------------------------------------------------------
  const baseHullMat = assets.getMaterialForModel(hull.baseModel).clone();
  baseHullMat.color.set(style.hullTint || fDef.defaultHullTint);
  disposables.push(baseHullMat);

  const hullMesh = new THREE.Mesh(assets.getGeometry(hull.baseModel), baseHullMat);
  hullMesh.scale.set(hull.modelScale.x, hull.modelScale.y, hull.modelScale.z);
  hullMesh.castShadow = castShadow;
  hullMesh.receiveShadow = true;
  root.add(hullMesh);

  // Add sturdy planked deck platform on Rowboat (Casco P) & upper War-Galleon quarterdeck on Casco G!
  const deckWoodMat = getMat('#6f4728', { roughness: 0.9 });
  const trimMat = getMat(style.trimColor || '#d4a259', { roughness: 0.45, metalness: 0.55 });
  const darkWoodMat = getMat('#422917', { roughness: 0.92 });

  if (hull.sizeClass === 'P') {
    // Raised planked fighting deck flush near the Rowboat gunwale so crew & captain stand clearly visible!
    const deck = new THREE.Mesh(G.box, deckWoodMat);
    deck.scale.set(2.75, 0.22, 4.45);
    deck.position.set(0, 1.44, -0.05);
    deck.receiveShadow = true;
    root.add(deck);

    // Stern raised captain's helm bench
    const sternBench = new THREE.Mesh(G.box, darkWoodMat);
    sternBench.scale.set(2.35, 0.24, 1.35);
    sternBench.position.set(0, 1.66, -1.65);
    root.add(sternBench);
  } else if (hull.hasGalleonSuperstructure) {
    // War-Galleon (Casco G) majestic ornate gold rail & extended bowsprit mounted on the REAL top quarterdeck!
    const railTrim = new THREE.Mesh(G.box, trimMat);
    railTrim.scale.set(4.95, 0.18, 2.85);
    railTrim.position.set(0, 5.34, -4.65);
    root.add(railTrim);

    // Extended heavy bowsprit spar jutting forward seamlessly from the prow
    const sprit = new THREE.Mesh(G.cyl, darkWoodMat);
    sprit.scale.set(0.28, 3.6, 0.28);
    sprit.rotation.x = Math.PI * 0.42;
    sprit.position.set(0, 3.9, 6.25);
    sprit.castShadow = castShadow;
    root.add(sprit);
  }

  // Sail & pennant textures shared across this ship's masts
  const sailSpec = PARTS_CATALOG[loadout.slots.sail];
  const sailTint =
    loadout.slots.sail === 'sail_tattered' || loadout.slots.sail === 'sail_abyssal'
      ? '#9be8d8'
      : loadout.slots.sail === 'sail_royal' || loadout.slots.sail === 'sail_galleon'
        ? '#f8fafc'
        : undefined;
  const sailMatMain = createSailMaterial(flag, style, true, compactMobile, disposables, sailTint);
  const sailMatAux = createSailMaterial(flag, style, false, compactMobile, disposables, sailTint);
  const pennantMat = createPennantMaterial(flag, compactMobile, disposables);

  let topHeight = hull.effectiveHeight;
  let mastCounter = 0;

  // -----------------------------------------------------------------
  // 2. MOUNT EVERY MODULAR ATTACHMENT (destructible & crew-reconstructable!)
  // -----------------------------------------------------------------
  for (let i = 0; i < modules.length; i++) {
    const mod = modules[i];
    const spec = PARTS_CATALOG[mod.partId];
    const mg = new THREE.Group();
    let baseYaw = 0;
    let baseX = mod.localX;
    let baseY = mod.localY;
    let baseZ = mod.localZ;

    if (mod.slot === 'core') {
      // ---- CAPTAIN'S HELM + LEANING VOXEL CAPTAIN ----
      const hs = hull.hardpoints.helm.scale;
      const helmBase = new THREE.Mesh(G.box, getMat(spec.color, { roughness: 0.82 }));
      helmBase.scale.set(1.35 * hs, 0.24 * hs, 1.45 * hs);
      helmBase.position.set(0, 0.12 * hs, 0);
      helmBase.castShadow = castShadow;
      mg.add(helmBase);

      const post = new THREE.Mesh(G.box, darkWoodMat);
      post.scale.set(0.26 * hs, 0.92 * hs, 0.24 * hs);
      post.position.set(0, 0.56 * hs, 0.42 * hs);
      mg.add(post);

      const wheelMat = getMat(spec.tier >= 3 ? spec.accentColor : '#c89b3c', {
        roughness: 0.42,
        metalness: 0.55,
      });
      const wheel = new THREE.Mesh(G.torus, wheelMat);
      wheel.scale.setScalar(0.95 * hs);
      wheel.position.set(0, 0.96 * hs, 0.3 * hs);
      mg.add(wheel);

      for (let sp = 0; sp < 4; sp++) {
        const spoke = new THREE.Mesh(G.box, darkWoodMat);
        spoke.scale.set(0.06 * hs, 1.05 * hs, 0.06 * hs);
        spoke.position.set(0, 0.96 * hs, 0.3 * hs);
        spoke.rotation.z = (sp * Math.PI) / 4;
        mg.add(spoke);
      }

      // Faction Tier 3-4 ornate stern crest pillars flanking the wheel
      if (spec.tier >= 3) {
        const glowMat = getMat(spec.accentColor, {
          emissive: spec.accentColor,
          emissiveIntensity: 0.5,
          roughness: 0.35,
          metalness: 0.5,
        });
        for (const sx of [-0.62, 0.62]) {
          const finial = new THREE.Mesh(G.box, glowMat);
          finial.scale.set(0.14 * hs, 0.72 * hs, 0.14 * hs);
          finial.position.set(sx * hs, 0.48 * hs, -0.45 * hs);
          mg.add(finial);
        }
      }

      // Leaning Voxel Captain proudly gripping the helm (ALWAYS stays on deck — never thrown off on impact!)
      const capCoat = getMat(fDef.primaryColor, { roughness: 0.72 });
      const capPants = getMat('#231f1b', { roughness: 0.9 });
      const capSkin = getMat(loadout.faction === 'cursed' ? '#a7f3d0' : '#f1c29b', { roughness: 0.82 });
      const capHat = getMat('#16181f', { roughness: 0.82 });
      const capTrim = getMat(style.trimColor || '#ffd54f', { roughness: 0.45, metalness: 0.45 });

      const captain = new THREE.Group();
      captain.position.set(0, 0.22 * hs, -0.24 * hs);
      captain.rotation.x = 0.1;

      for (const lx of [-0.1, 0.1]) {
        const leg = new THREE.Mesh(G.capLegs, capPants);
        leg.scale.setScalar(1.12 * hs);
        leg.position.set(lx * hs, 0.18 * hs, 0);
        captain.add(leg);
      }

      const body = new THREE.Mesh(G.capBody, capCoat);
      body.scale.setScalar(1.15 * hs);
      body.position.set(0, 0.56 * hs, 0);
      body.castShadow = castShadow;
      captain.add(body);

      const head = new THREE.Mesh(G.capHead, capSkin);
      head.scale.setScalar(1.12 * hs);
      head.position.set(0, 0.96 * hs, 0.02 * hs);
      captain.add(head);

      const hat = new THREE.Mesh(G.capHat, capHat);
      hat.scale.setScalar(1.15 * hs);
      hat.position.set(0, 1.15 * hs, 0.02 * hs);
      captain.add(hat);

      const hatTop = new THREE.Mesh(G.capHatTop, capHat);
      hatTop.scale.setScalar(1.15 * hs);
      hatTop.position.set(0, 1.26 * hs, 0.0 * hs);
      captain.add(hatTop);

      const feather = new THREE.Mesh(G.box, capTrim);
      feather.scale.set(0.08 * hs, 0.24 * hs, 0.22 * hs);
      feather.position.set(0.16 * hs, 1.28 * hs, 0.04 * hs);
      captain.add(feather);

      // Arms reaching forward onto wheel grips
      for (const ax of [-0.26, 0.26]) {
        const arm = new THREE.Mesh(G.box, capCoat);
        arm.scale.set(0.14 * hs, 0.14 * hs, 0.5 * hs);
        arm.position.set(ax * hs, 0.68 * hs, 0.24 * hs);
        captain.add(arm);
      }
      mg.add(captain);
    } else if (mod.slot === 'armor') {
      // ---- SIDE ARMOR BULWARKS (Wood / Light / Oak / Riveted Iron / Citadel / Cursed!) ----
      const sideSpec = hull.hardpoints.armorSides.find((a) => a.side === mod.side) ?? hull.hardpoints.armorSides[0];
      const armorMat = getMat(spec.color, {
        roughness: spec.tier >= 3 ? 0.46 : 0.82,
        metalness: spec.tier >= 3 ? 0.58 : 0.12,
        emissive: loadout.slots.armor === 'hull_cursed' ? '#10b981' : undefined,
        emissiveIntensity: loadout.slots.armor === 'hull_cursed' ? 0.25 : 0,
      });
      const accentMat = getMat(spec.accentColor, { roughness: 0.42, metalness: 0.6 });

      const thickness = spec.tier >= 4 ? 0.34 : spec.tier >= 3 ? 0.26 : 0.18;
      const mainPlate = new THREE.Mesh(G.box, armorMat);
      mainPlate.scale.set(thickness, sideSpec.height, sideSpec.length);
      mainPlate.castShadow = castShadow;
      mainPlate.receiveShadow = true;
      mg.add(mainPlate);

      // Vertical reinforcement ribs / iron shields along hull flank
      const ribCount = hull.sizeClass === 'G' ? 6 : hull.sizeClass === 'M' ? 4 : 3;
      for (let r = 0; r < ribCount; r++) {
        const frac = r / (ribCount - 1) - 0.5;
        const rib = new THREE.Mesh(G.box, accentMat);
        rib.scale.set(thickness + 0.09, sideSpec.height * 1.08, 0.22);
        rib.position.set(0, 0, frac * (sideSpec.length * 0.84));
        mg.add(rib);
      }
    } else if (mod.slot === 'cannons') {
      // ---- PRE-BUILT BROADSIDE CANNON BATTERY (1, 2, or 3 barrels per gunport!) ----
      baseYaw = mod.side === -1 ? -Math.PI / 2 : Math.PI / 2;
      const barrels = spec.cannon?.barrels ?? 1;
      const caliber = Math.max(0.24, Math.min(0.46, (spec.cannon?.projectileRadius ?? 0.28) * 0.85));
      const barrelLen = 1.05 + (spec.tier - 1) * 0.22;

      const carriageMat = getMat('#5a3920', { roughness: 0.88 });
      const barrelMat = getMat(spec.color, { roughness: 0.42, metalness: 0.65 });
      const bandMat = getMat(spec.accentColor, {
        roughness: 0.35,
        metalness: 0.65,
        emissive: spec.id === 'cannon_cursed' || spec.id === 'cannon_hellfire' ? spec.accentColor : undefined,
        emissiveIntensity: spec.id === 'cannon_cursed' || spec.id === 'cannon_hellfire' ? 0.55 : 0,
      });

      const carriage = new THREE.Mesh(G.box, carriageMat);
      carriage.scale.set(0.62 + (barrels - 1) * 0.22, 0.38, 0.88);
      carriage.position.set(0, 0.19, -0.05);
      carriage.castShadow = castShadow;
      mg.add(carriage);

      for (let b = 0; b < barrels; b++) {
        const ox = barrels === 1 ? 0 : (b / (barrels - 1) - 0.5) * (0.36 + caliber * 0.55);
        const barrel = new THREE.Mesh(G.cyl, barrelMat);
        barrel.scale.set(caliber, barrelLen, caliber);
        barrel.rotation.x = Math.PI / 2;
        barrel.position.set(ox, 0.42, barrelLen * 0.34);
        barrel.castShadow = castShadow;
        mg.add(barrel);

        const muzzleRing = new THREE.Mesh(G.cyl, bandMat);
        muzzleRing.scale.set(caliber * 1.24, 0.12, caliber * 1.24);
        muzzleRing.rotation.x = Math.PI / 2;
        muzzleRing.position.set(ox, 0.42, barrelLen * 0.78);
        mg.add(muzzleRing);
      }
    } else if (mod.slot === 'sail') {
      // ---- TOWERING VOXEL MAST + BILLOWING EMBLEM SAIL + PENNANT ----
      const mp = hull.hardpoints.masts[mastCounter] ?? hull.hardpoints.masts[0];
      const isPrimary = mastCounter === 0;
      mastCounter++;
      baseX = mp.x;
      baseY = mp.y;
      baseZ = mp.z;

      const sScale = mp.scale * (0.94 + (sailSpec.tier - 1) * 0.08);
      const mastH = 4.6 * sScale;
      const sailW = (2.6 + (sailSpec.tier - 1) * 0.32) * sScale;
      const sailH = 2.65 * sScale;

      const mast = new THREE.Mesh(G.cyl, darkWoodMat);
      mast.scale.set(0.2 * sScale, mastH, 0.2 * sScale);
      mast.position.set(0, mastH * 0.5, 0);
      mast.castShadow = castShadow;
      mg.add(mast);

      // Crow's nest wooden ring on main mast
      if (isPrimary) {
        const nest = new THREE.Mesh(G.cyl, getMat('#5a3920', { roughness: 0.88 }));
        nest.scale.set(0.68 * sScale, 0.28 * sScale, 0.68 * sScale);
        nest.position.set(0, mastH * 0.84, 0);
        mg.add(nest);
      }

      const yardPivot = new THREE.Group();
      yardPivot.position.set(0, mastH * 0.56, 0.16 * sScale);
      mg.add(yardPivot);
      yardPivots.push(yardPivot);

      const topSpar = new THREE.Mesh(G.box, darkWoodMat);
      topSpar.scale.set(sailW * 1.12, 0.13 * sScale, 0.13 * sScale);
      topSpar.position.set(0, sailH * 0.5, 0);
      yardPivot.add(topSpar);

      const botSpar = new THREE.Mesh(G.box, darkWoodMat);
      botSpar.scale.set(sailW * 1.04, 0.1 * sScale, 0.1 * sScale);
      botSpar.position.set(0, -sailH * 0.5, 0.14 * sScale);
      yardPivot.add(botSpar);

      const billow = new THREE.Group();
      const sGeom = makeCurvedSailGeom(sailW, sailH, 0.44 * sScale, compactMobile);
      disposables.push(sGeom);
      const sMesh = new THREE.Mesh(sGeom, isPrimary ? sailMatMain : sailMatAux);
      sMesh.castShadow = castShadow;
      billow.add(sMesh);
      yardPivot.add(billow);
      sailBillows.push(billow);

      // Double topsail on Tier 3-4 grand sails!
      if (sailSpec.tier >= 3) {
        const upperW = sailW * 0.72;
        const upperH = sailH * 0.48;
        const uGeom = makeCurvedSailGeom(upperW, upperH, 0.3 * sScale, compactMobile);
        disposables.push(uGeom);
        const uMesh = new THREE.Mesh(uGeom, sailMatAux);
        uMesh.position.set(0, sailH * 0.78, 0.04);
        billow.add(uMesh);
      }

      // Fluttering personal pirate pennant at mast top
      const penPivot = new THREE.Group();
      penPivot.position.set(0, mastH - 0.12, 0);
      const penGeom = new THREE.PlaneGeometry(1.45 * sScale, 0.72 * sScale);
      penGeom.rotateY(Math.PI / 2);
      penGeom.translate(0, 0, -0.72 * sScale);
      disposables.push(penGeom);
      penPivot.add(new THREE.Mesh(penGeom, pennantMat));
      mg.add(penPivot);
      pennants.push(penPivot);

      const mastTop = baseY + mastH + 0.5;
      if (mastTop > topHeight) topHeight = mastTop;
    } else if (mod.slot === 'ram') {
      // ---- BOW RAM / ARÍETE — Mounted tightly INTO the wooden prow stem with a rear hull-clamp collar (ZERO floating!) ----
      const rs = hull.hardpoints.ram.scale;
      const ramMat = getMat(spec.color, {
        roughness: spec.tier >= 2 ? 0.44 : 0.85,
        metalness: spec.tier >= 2 ? 0.62 : 0.08,
      });
      const accMat = getMat(spec.accentColor, {
        roughness: 0.38,
        metalness: 0.55,
        emissive: spec.id === 'ram_leviathan' || spec.id === 'ram_spike' ? spec.accentColor : undefined,
        emissiveIntensity: spec.id === 'ram_leviathan' ? 0.45 : spec.id === 'ram_spike' ? 0.3 : 0,
      });

      // Heavy structural bow-clamp socket extending BACKWARD into the wooden hull prow so there is NEVER an air gap!
      const mountBrace = new THREE.Mesh(G.box, spec.tier >= 2 ? ramMat : darkWoodMat);
      mountBrace.scale.set(1.05 * rs, 0.66 * rs, 0.95 * rs);
      mountBrace.position.set(0, 0, -0.35 * rs);
      mountBrace.castShadow = castShadow;
      mg.add(mountBrace);

      if (mod.partId === 'prow_wood') {
        const prow = new THREE.Mesh(G.cone, ramMat);
        prow.scale.set(0.82 * rs, 1.45 * rs, 0.72 * rs);
        prow.rotation.x = Math.PI / 2;
        prow.position.set(0, 0, 0.35 * rs);
        prow.castShadow = castShadow;
        mg.add(prow);
      } else if (mod.partId === 'ram_iron') {
        const blade = new THREE.Mesh(G.cone, ramMat);
        blade.scale.set(0.98 * rs, 2.05 * rs, 0.82 * rs);
        blade.rotation.x = Math.PI / 2;
        blade.position.set(0, -0.02, 0.68 * rs);
        blade.castShadow = castShadow;
        mg.add(blade);
        const collar = new THREE.Mesh(G.box, accMat);
        collar.scale.set(1.24 * rs, 0.76 * rs, 0.55 * rs);
        collar.position.set(0, 0, -0.08 * rs);
        mg.add(collar);
      } else if (mod.partId === 'ram_spike') {
        // Triple serrated war spikes bolted directly into the bow clamp!
        for (const ox of [-0.42, 0, 0.42]) {
          const spike = new THREE.Mesh(G.cone, ox === 0 ? ramMat : accMat);
          const len = ox === 0 ? 2.35 : 1.65;
          spike.scale.set((ox === 0 ? 0.55 : 0.34) * rs, len * rs, (ox === 0 ? 0.55 : 0.34) * rs);
          spike.rotation.x = Math.PI / 2;
          spike.position.set(ox * rs, ox === 0 ? 0 : 0.08 * rs, (len * 0.36) * rs);
          spike.castShadow = castShadow;
          mg.add(spike);
        }
      } else {
        // Leviathan Bone Jaw + Glowing Cursed Horns seated directly onto the bow!
        const skull = new THREE.Mesh(G.box, ramMat);
        skull.scale.set(1.38 * rs, 0.94 * rs, 1.32 * rs);
        skull.position.set(0, 0.04 * rs, 0.16 * rs);
        skull.castShadow = castShadow;
        mg.add(skull);
        for (const sx of [-0.52, 0.52]) {
          const tusk = new THREE.Mesh(G.cone, ramMat);
          tusk.scale.set(0.36 * rs, 2.35 * rs, 0.36 * rs);
          tusk.rotation.x = Math.PI * 0.46;
          tusk.rotation.z = -sx * 0.24;
          tusk.position.set(sx * rs, -0.04 * rs, 1.18 * rs);
          mg.add(tusk);
          const eye = new THREE.Mesh(G.sphere, accMat);
          eye.scale.setScalar(0.24 * rs);
          eye.position.set(sx * 0.65 * rs, 0.24 * rs, 0.66 * rs);
          mg.add(eye);
        }
      }
    } else if (mod.slot === 'skill') {
      // ---- EQUIPABLE SKILL RELIC ON DECK ----
      const ss = hull.hardpoints.skillRelic.scale;
      const baseMat = getMat(spec.color, { roughness: 0.55, metalness: 0.45 });
      const glowMat = getMat(spec.accentColor, {
        emissive: spec.accentColor,
        emissiveIntensity: 0.65,
        roughness: 0.35,
      });

      if (mod.partId === 'skill_mortar') {
        const plinth = new THREE.Mesh(G.box, baseMat);
        plinth.scale.set(1.1 * ss, 0.35 * ss, 1.1 * ss);
        mg.add(plinth);
        const tube = new THREE.Mesh(G.cyl, baseMat);
        tube.scale.set(0.62 * ss, 0.98 * ss, 0.62 * ss);
        tube.rotation.x = -0.22;
        tube.position.set(0, 0.52 * ss, 0.08 * ss);
        mg.add(tube);
        const ring = new THREE.Mesh(G.torus, glowMat);
        ring.scale.setScalar(0.68 * ss);
        ring.rotation.x = Math.PI / 2 - 0.22;
        ring.position.set(0, 0.94 * ss, 0.18 * ss);
        mg.add(ring);
      } else if (mod.partId === 'skill_barrel') {
        for (const ox of [-0.36, 0.36]) {
          const brl = new THREE.Mesh(G.cyl, baseMat);
          brl.scale.set(0.48 * ss, 0.78 * ss, 0.48 * ss);
          brl.position.set(ox * ss, 0.38 * ss, 0);
          mg.add(brl);
          const band = new THREE.Mesh(G.cyl, glowMat);
          band.scale.set(0.51 * ss, 0.18 * ss, 0.51 * ss);
          band.position.set(ox * ss, 0.38 * ss, 0);
          mg.add(band);
        }
      } else if (mod.partId === 'skill_greek') {
        const pot = new THREE.Mesh(G.cyl, baseMat);
        pot.scale.set(0.88 * ss, 0.72 * ss, 0.88 * ss);
        pot.position.set(0, 0.36 * ss, 0);
        mg.add(pot);
        const flame = new THREE.Mesh(G.sphere, glowMat);
        flame.scale.set(0.68 * ss, 0.42 * ss, 0.68 * ss);
        flame.position.set(0, 0.72 * ss, 0);
        mg.add(flame);
      } else if (mod.partId === 'skill_dutchman') {
        for (const sx of [-0.46, 0.46]) {
          const pil = new THREE.Mesh(G.box, darkWoodMat);
          pil.scale.set(0.14 * ss, 1.15 * ss, 0.14 * ss);
          pil.position.set(sx * ss, 0.56 * ss, 0);
          mg.add(pil);
        }
        const beam = new THREE.Mesh(G.box, darkWoodMat);
        beam.scale.set(1.12 * ss, 0.14 * ss, 0.18 * ss);
        beam.position.set(0, 1.12 * ss, 0);
        mg.add(beam);
        const bell = new THREE.Mesh(G.cone, glowMat);
        bell.scale.set(0.58 * ss, 0.64 * ss, 0.58 * ss);
        bell.position.set(0, 0.76 * ss, 0);
        mg.add(bell);
      } else {
        // Ghost Mist ethereal beacon
        const lantern = new THREE.Mesh(G.box, baseMat);
        lantern.scale.set(0.65 * ss, 0.92 * ss, 0.65 * ss);
        lantern.position.set(0, 0.46 * ss, 0);
        mg.add(lantern);
        const orb = new THREE.Mesh(G.sphere, glowMat);
        orb.scale.setScalar(0.52 * ss);
        orb.position.set(0, 0.52 * ss, 0);
        mg.add(orb);
      }
    } else if (mod.slot === 'accessory') {
      // ---- REAL FREESAMPLE DECK ACCESSORIES (Lantern_1.glb / Paddle.glb / Chest.glb / Rudder Turbo!) ----
      baseX = 0;
      baseY = 0;
      baseZ = 0;
      if (mod.partId === 'acc_lanterns') {
        const lMat = assets.getMaterialForModel('Lantern_1').clone();
        disposables.push(lMat);
        const bulbMat = getMat('#ffe066', { emissive: '#ffb300', emissiveIntensity: 0.95 });
        for (const lp of hull.hardpoints.lanterns) {
          const lm = new THREE.Mesh(assets.getGeometry('Lantern_1'), lMat);
          lm.scale.setScalar(1.35);
          lm.position.set(lp.x, lp.y, lp.z);
          mg.add(lm);
          const bulb = new THREE.Mesh(G.sphere, bulbMat);
          bulb.scale.setScalar(0.18);
          bulb.position.set(lp.x, lp.y + 0.34, lp.z);
          mg.add(bulb);
        }
      } else if (mod.partId === 'acc_oars') {
        const pMat = assets.getMaterialForModel('Paddle').clone();
        disposables.push(pMat);
        for (const op of hull.hardpoints.oars) {
          const oar = new THREE.Mesh(assets.getGeometry('Paddle'), pMat);
          oar.scale.set(0.75, 0.85, 0.72);
          oar.position.set(op.x + op.side * 0.72, op.y - 0.18, op.z);
          oar.rotation.y = op.side === 1 ? Math.PI * 0.48 : -Math.PI * 0.48;
          oar.rotation.x = 0.28;
          mg.add(oar);
        }
      } else if (mod.partId === 'acc_treasure') {
        const cMat = assets.getMaterialForModel('Chest').clone();
        disposables.push(cMat);
        for (const cp of hull.hardpoints.chests) {
          const chest = new THREE.Mesh(assets.getGeometry('Chest'), cMat);
          chest.scale.setScalar(1.05);
          chest.position.set(cp.x, cp.y, cp.z);
          chest.rotation.y = cp.rotY;
          chest.castShadow = castShadow;
          mg.add(chest);
        }
      } else {
        // Rudder Turbo stern hydrofoil stabilizer fin!
        const finMat = getMat(spec.color, { roughness: 0.45, metalness: 0.45 });
        const trimFin = getMat(spec.accentColor, { emissive: spec.accentColor, emissiveIntensity: 0.4 });
        const sternZ = -hull.effectiveLength * 0.5 - 0.35;
        const fin = new THREE.Mesh(G.box, finMat);
        fin.scale.set(0.24, 1.45, 1.35);
        fin.position.set(0, 0.85, sternZ);
        mg.add(fin);
        const wing = new THREE.Mesh(G.box, trimFin);
        wing.scale.set(1.65, 0.14, 0.55);
        wing.position.set(0, 1.45, sternZ - 0.1);
        mg.add(wing);
      }
    }

    mg.position.set(baseX, baseY, baseZ);
    mg.rotation.y = baseYaw;
    root.add(mg);
    moduleVisuals.push({
      idx: mod.idx,
      baseX,
      baseY,
      baseZ,
      baseYaw,
      partId: mod.partId,
      group: mg,
    });
  }

  // -----------------------------------------------------------------
  // 3. VISIBLE DECK REPAIR CREWMATES (Hidden when activeCrewCount === 0 in Shipyard;
  //    individual sailors toggle off cleanly when flung overboard on collision impact!)
  // -----------------------------------------------------------------
  if (activeCrewCount > 0) {
    const shirtMat = getMat(flag.secondary || fDef.accentColor, { roughness: 0.78 });
    const pantsMat = getMat('#231f1b', { roughness: 0.9 });
    const skinMat = getMat(loadout.faction === 'cursed' ? '#a7f3d0' : '#f1c29b', { roughness: 0.84 });
    const bandanaMat = getMat(flag.bg || fDef.primaryColor, { roughness: 0.8 });

    const deckSlots = hull.hardpoints.crewDeck;
    const crewScale = hull.sizeClass === 'G' ? 1.24 : hull.sizeClass === 'M' ? 1.12 : 1.02;
    const count = Math.min(activeCrewCount, deckSlots.length);
    for (let c = 0; c < count; c++) {
      const slot = deckSlots[c];
      const sailor = new THREE.Group();
      sailor.position.set(slot.x, slot.y, slot.z);
      sailor.rotation.y = slot.rotY;
      sailor.scale.setScalar(crewScale);

      for (const lx of [-0.09, 0.09]) {
        const leg = new THREE.Mesh(G.capLegs, pantsMat);
        leg.position.set(lx, 0.17, 0);
        sailor.add(leg);
      }

      const torso = new THREE.Mesh(G.capBody, shirtMat);
      torso.position.y = 0.54;
      torso.castShadow = castShadow;
      sailor.add(torso);

      for (const ax of [-0.25, 0.25]) {
        const arm = new THREE.Mesh(G.box, skinMat);
        arm.scale.set(0.11, 0.32, 0.12);
        arm.position.set(ax, 0.54, 0.05);
        sailor.add(arm);
      }

      const head = new THREE.Mesh(G.capHead, skinMat);
      head.position.y = 0.9;
      sailor.add(head);

      const band = new THREE.Mesh(G.capHat, bandanaMat);
      band.scale.set(0.68, 0.85, 0.72);
      band.position.y = 1.05;
      sailor.add(band);

      root.add(sailor);
      crewMeshes.push(sailor);
    }
  }

  const hullEmissiveMaterials: THREE.MeshStandardMaterial[] = [
    baseHullMat,
    ...Array.from(matCache.values()),
  ];
  const ghostFadeMaterials: THREE.MeshStandardMaterial[] = [
    ...hullEmissiveMaterials,
    sailMatMain,
    sailMatAux,
    pennantMat,
  ];

  return {
    group: root,
    moduleVisuals,
    crewMeshes,
    sailBillows,
    yardPivots,
    pennants,
    ghostFadeMaterials,
    hullEmissiveMaterials,
    topHeight,
    disposables,
  };
}
