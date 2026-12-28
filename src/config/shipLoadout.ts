import {
  FACTIONS,
  getHighestOwnedHullSize,
  getPartLoadoutSlot,
  isFactionId,
  isPartId,
  PARTS_CATALOG,
  type FactionId,
  type LoadoutSlotKey,
  type PartId,
  type SkillModuleKey,
} from './factions';
import type { CompiledShipMetrics, MountedCannonRuntime } from '../core/ShipBlueprint';

export type HullSizeClass = 'P' | 'M' | 'G';

export type HullId =
  | 'corsair_p'
  | 'corsair_m'
  | 'corsair_g'
  | 'imperial_p'
  | 'imperial_m'
  | 'imperial_g'
  | 'cursed_p'
  | 'cursed_m'
  | 'cursed_g';

export interface HardpointCoord {
  x: number;
  y: number;
  z: number;
  side?: -1 | 1;
}

export interface HullModelSpec {
  id: HullId;
  faction: FactionId;
  sizeClass: HullSizeClass;
  name: string;
  subtitle: string;
  motto: string;
  /** Base FreeSample GLB model ('Rowboat' for P, 'Boat' for M and War-Galleon G!) */
  baseModel: 'Rowboat' | 'Boat';
  modelScale: { x: number; y: number; z: number };
  /** Extra upper castle & reinforced ribs added visually on Heavy G War-Galleons */
  hasGalleonSuperstructure: boolean;
  /** Core physical & combat baseline (Vigilante 8 / Twisted Metal trade-offs!) */
  baseHp: number;
  baseMass: number;
  baseSpeedMult: number;
  baseTurnMult: number;
  baseAccelMult: number;
  hullHpBonusMult: number;
  /** Effective collision & buoyancy bounds in meters */
  effectiveLength: number;
  effectiveWidth: number;
  effectiveHeight: number;
  /** Number of broadside cannon pairs (1 pair on P = 2 guns, 2 pairs on M = 4 guns, 3 pairs on G = 6 guns!) */
  cannonPairs: 1 | 2 | 3;
  /** Number of masts/sails mounted on deck */
  mastCount: 1 | 2 | 3;
  /** Deck visual hardpoints in ship-local meters (+Z bow, +X port, +Y up) */
  hardpoints: {
    cannons: HardpointCoord[];
    masts: Array<{ x: number; y: number; z: number; scale: number }>;
    ram: { x: number; y: number; z: number; scale: number };
    armorSides: Array<{ x: number; y: number; z: number; length: number; height: number; side: -1 | 1 }>;
    helm: { x: number; y: number; z: number; scale: number };
    skillRelic: { x: number; y: number; z: number; scale: number };
    lanterns: Array<{ x: number; y: number; z: number }>;
    chests: Array<{ x: number; y: number; z: number; rotY: number }>;
    oars: Array<{ x: number; y: number; z: number; side: -1 | 1 }>;
    crewDeck: Array<{ x: number; y: number; z: number; rotY: number }>;
  };
  /** Vigilante 8 showroom stat bars (0..100) */
  showroomBars: {
    speed: number;
    armor: number;
    firepower: number;
    handling: number;
  };
}

export interface ShipLoadoutSlots {
  cannons: PartId;
  ram: PartId;
  sail: PartId;
  armor: PartId;
  helm: PartId;
  skill: PartId | null;
  accessory: PartId | null;
}

export interface ShipLoadout {
  version: 2;
  faction: FactionId;
  hullId: HullId;
  slots: ShipLoadoutSlots;
}

/** Individual destructible & crew-repairable mounted module on a FreeSample hull! */
export interface LoadoutModuleSpec {
  idx: number;
  slot: LoadoutSlotKey | 'core';
  partId: PartId;
  localX: number;
  localY: number;
  localZ: number;
  side?: -1 | 1;
  maxHp: number;
  isCore: boolean;
}

function makeSmallHardpoints(): HullModelSpec['hardpoints'] {
  // Rowboat.glb (2.1 x 1.5 x 3.7) scaled (1.65, 1.45, 1.72) -> ~3.46m wide x 2.18m high x 6.36m long
  // Raised fighting deck sits at y=1.54m, stern helm bench at y=1.76m, bow timber at z=2.55..3.18m
  return {
    cannons: [
      { x: 1.52, y: 1.82, z: 0.35, side: 1 },
      { x: -1.52, y: 1.82, z: 0.35, side: -1 },
    ],
    masts: [{ x: 0, y: 1.54, z: 0.72, scale: 0.88 }],
    // Seated tightly INTO the curved Rowboat wooden prow (zero floating!)
    ram: { x: 0, y: 1.62, z: 2.68, scale: 0.96 },
    armorSides: [
      { x: 1.62, y: 1.32, z: 0.0, length: 3.8, height: 0.68, side: 1 },
      { x: -1.62, y: 1.32, z: 0.0, length: 3.8, height: 0.68, side: -1 },
    ],
    helm: { x: 0, y: 1.76, z: -1.62, scale: 1.08 },
    skillRelic: { x: 0, y: 1.56, z: -0.45, scale: 0.85 },
    lanterns: [
      { x: 0.85, y: 2.02, z: -2.45 },
      { x: -0.85, y: 2.02, z: -2.45 },
    ],
    chests: [{ x: 0, y: 1.56, z: 1.78, rotY: 0 }],
    oars: [
      { x: 1.62, y: 1.52, z: 1.0, side: 1 },
      { x: -1.62, y: 1.52, z: 1.0, side: -1 },
      { x: 1.62, y: 1.52, z: -0.5, side: 1 },
      { x: -1.62, y: 1.52, z: -0.5, side: -1 },
    ],
    crewDeck: [
      { x: 0.82, y: 1.56, z: 0.45, rotY: Math.PI * 0.5 },
      { x: -0.82, y: 1.56, z: 0.45, rotY: -Math.PI * 0.5 },
      { x: 0.6, y: 1.56, z: 1.48, rotY: 0.28 },
      { x: -0.6, y: 1.56, z: 1.48, rotY: -0.28 },
      { x: 0.72, y: 1.56, z: -0.68, rotY: 2.15 },
      { x: -0.72, y: 1.56, z: -0.68, rotY: -2.15 },
    ],
  };
}

function makeMediumHardpoints(): HullModelSpec['hardpoints'] {
  // Boat.glb (4.1 x 7.55 x 9.25) scaled (1.08, 1.04, 1.08) -> ~4.43m wide x 10.0m long
  // Exact GLB surfaces: main deck y=3.12m, foredeck y=3.64m, stern quarterdeck y=4.22m, solid prow z=3.08..3.32m!
  return {
    cannons: [
      { x: 1.98, y: 3.16, z: 1.45, side: 1 },
      { x: -1.98, y: 3.16, z: 1.45, side: -1 },
      { x: 1.98, y: 3.16, z: -0.85, side: 1 },
      { x: -1.98, y: 3.16, z: -0.85, side: -1 },
    ],
    masts: [
      { x: 0, y: 3.08, z: 0.45, scale: 1.12 },
      { x: 0, y: 3.32, z: 2.65, scale: 0.84 },
    ],
    // Clamped solidly into the Boat.glb wooden bow stem (below bowsprit, zero air gap!)
    ram: { x: 0, y: 2.42, z: 3.12, scale: 1.12 },
    armorSides: [
      { x: 2.12, y: 2.15, z: 0.1, length: 6.0, height: 0.92, side: 1 },
      { x: -2.12, y: 2.15, z: 0.1, length: 6.0, height: 0.92, side: -1 },
    ],
    helm: { x: 0, y: 4.22, z: -3.25, scale: 1.16 },
    skillRelic: { x: 0, y: 3.14, z: -1.45, scale: 1.0 },
    lanterns: [
      { x: 1.32, y: 4.55, z: -4.45 },
      { x: -1.32, y: 4.55, z: -4.45 },
      { x: 0, y: 3.72, z: 3.25 },
    ],
    chests: [
      { x: 0.95, y: 3.12, z: 2.05, rotY: 0.3 },
      { x: -0.95, y: 3.12, z: 2.05, rotY: -0.3 },
    ],
    oars: [
      { x: 2.12, y: 1.92, z: 2.0, side: 1 },
      { x: -2.12, y: 1.92, z: 2.0, side: -1 },
      { x: 2.12, y: 1.92, z: 0.25, side: 1 },
      { x: -2.12, y: 1.92, z: 0.25, side: -1 },
      { x: 2.12, y: 1.92, z: -1.5, side: 1 },
      { x: -2.12, y: 1.92, z: -1.5, side: -1 },
    ],
    crewDeck: [
      { x: 1.15, y: 3.12, z: 1.35, rotY: 1.45 },
      { x: -1.15, y: 3.12, z: 1.35, rotY: -1.45 },
      { x: 1.15, y: 3.12, z: -0.8, rotY: 1.6 },
      { x: -1.15, y: 3.12, z: -0.8, rotY: -1.6 },
      { x: 0.0, y: 3.62, z: 2.55, rotY: 0.0 },
      { x: 1.05, y: 4.22, z: -3.65, rotY: 0.4 },
      { x: -1.05, y: 4.22, z: -3.65, rotY: -0.4 },
      { x: 0.0, y: 3.12, z: 0.15, rotY: 0.2 },
    ],
  };
}

function makeLargeHardpoints(): HullModelSpec['hardpoints'] {
  // Boat.glb scaled (1.42, 1.32, 1.44) -> ~5.82m wide x 13.3m long War-Galleon / Man-o'-War!
  // Exact GLB surfaces: main deck y=3.98m, foredeck y=4.62m, stern quarterdeck y=5.38m, solid prow z=4.15..4.45m!
  return {
    cannons: [
      { x: 2.65, y: 4.02, z: 2.55, side: 1 },
      { x: -2.65, y: 4.02, z: 2.55, side: -1 },
      { x: 2.72, y: 4.02, z: 0.15, side: 1 },
      { x: -2.72, y: 4.02, z: 0.15, side: -1 },
      { x: 2.58, y: 4.02, z: -2.2, side: 1 },
      { x: -2.58, y: 4.02, z: -2.2, side: -1 },
    ],
    masts: [
      { x: 0, y: 3.92, z: 0.55, scale: 1.4 },
      { x: 0, y: 4.3, z: 3.45, scale: 1.05 },
      { x: 0, y: 5.36, z: -3.45, scale: 0.9 },
    ],
    // Clamped solidly into the War-Galleon wooden prow stem (zero air gap!)
    ram: { x: 0, y: 3.08, z: 4.18, scale: 1.42 },
    armorSides: [
      { x: 2.84, y: 2.75, z: 0.15, length: 8.2, height: 1.2, side: 1 },
      { x: -2.84, y: 2.75, z: 0.15, length: 8.2, height: 1.2, side: -1 },
    ],
    helm: { x: 0, y: 5.38, z: -4.45, scale: 1.34 },
    skillRelic: { x: 0, y: 3.98, z: -1.4, scale: 1.2 },
    lanterns: [
      { x: 1.85, y: 5.82, z: -5.85 },
      { x: -1.85, y: 5.82, z: -5.85 },
      { x: 0, y: 5.95, z: -6.0 },
      { x: 0, y: 4.72, z: 4.35 },
    ],
    chests: [
      { x: 1.35, y: 3.98, z: 2.85, rotY: 0.4 },
      { x: -1.35, y: 3.98, z: 2.85, rotY: -0.4 },
      { x: 1.25, y: 3.98, z: -1.2, rotY: 1.5 },
    ],
    oars: [
      { x: 2.82, y: 2.45, z: 3.0, side: 1 },
      { x: -2.82, y: 2.45, z: 3.0, side: -1 },
      { x: 2.82, y: 2.45, z: 0.9, side: 1 },
      { x: -2.82, y: 2.45, z: 0.9, side: -1 },
      { x: 2.82, y: 2.45, z: -1.2, side: 1 },
      { x: -2.82, y: 2.45, z: -1.2, side: -1 },
      { x: 2.82, y: 2.45, z: -3.1, side: 1 },
      { x: -2.82, y: 2.45, z: -3.1, side: -1 },
    ],
    crewDeck: [
      { x: 1.55, y: 3.98, z: 2.45, rotY: 1.5 },
      { x: -1.55, y: 3.98, z: 2.45, rotY: -1.5 },
      { x: 1.65, y: 3.98, z: 0.1, rotY: 1.5 },
      { x: -1.65, y: 3.98, z: 0.1, rotY: -1.5 },
      { x: 1.5, y: 3.98, z: -2.1, rotY: 1.6 },
      { x: -1.5, y: 3.98, z: -2.1, rotY: -1.6 },
      { x: 0.95, y: 4.62, z: 3.55, rotY: 0.2 },
      { x: -0.95, y: 4.62, z: 3.55, rotY: -0.2 },
      { x: 1.35, y: 5.38, z: -4.9, rotY: 0.4 },
      { x: -1.35, y: 5.38, z: -4.9, rotY: -0.4 },
    ],
  };
}

export const HULL_MODELS: Record<HullId, HullModelSpec> = {
  // ---- CORSAIRS (Speed & Broadside Agility) ----
  corsair_p: {
    id: 'corsair_p',
    faction: 'corsairs',
    sizeClass: 'P',
    name: 'Escuna Relâmpago',
    subtitle: 'Casco P · Bote Corsário Rápido',
    motto: 'Corta ondas como navalha, ideal para emboscadas velozes.',
    baseModel: 'Rowboat',
    modelScale: { x: 1.65, y: 1.45, z: 1.72 },
    hasGalleonSuperstructure: false,
    baseHp: 640,
    baseMass: 7.2,
    baseSpeedMult: 1.16,
    baseTurnMult: 1.24,
    baseAccelMult: 1.28,
    hullHpBonusMult: 0.9,
    effectiveLength: 6.4,
    effectiveWidth: 3.5,
    effectiveHeight: 5.4,
    cannonPairs: 1,
    mastCount: 1,
    hardpoints: makeSmallHardpoints(),
    showroomBars: { speed: 94, armor: 42, firepower: 48, handling: 96 },
  },
  corsair_m: {
    id: 'corsair_m',
    faction: 'corsairs',
    sizeClass: 'M',
    name: 'Bergantim Tempestade',
    subtitle: 'Casco M · Veleiro de Saque',
    motto: 'Equilíbrio letal entre 4 canhões laterais e alta velocidade de cruzeiro.',
    baseModel: 'Boat',
    modelScale: { x: 1.06, y: 1.02, z: 1.08 },
    hasGalleonSuperstructure: false,
    baseHp: 1120,
    baseMass: 15.5,
    baseSpeedMult: 1.05,
    baseTurnMult: 1.02,
    baseAccelMult: 1.0,
    hullHpBonusMult: 1.15,
    effectiveLength: 10.0,
    effectiveWidth: 4.4,
    effectiveHeight: 8.6,
    cannonPairs: 2,
    mastCount: 2,
    hardpoints: makeMediumHardpoints(),
    showroomBars: { speed: 78, armor: 68, firepower: 76, handling: 76 },
  },
  corsair_g: {
    id: 'corsair_g',
    faction: 'corsairs',
    sizeClass: 'G',
    name: 'Galeão Furacão',
    subtitle: 'Casco G · Navio Capitânia Corsário',
    motto: 'Três pares de canhões e velas monumentais que dominam mares abertos.',
    baseModel: 'Boat',
    modelScale: { x: 1.4, y: 1.3, z: 1.44 },
    hasGalleonSuperstructure: true,
    baseHp: 1780,
    baseMass: 29.0,
    baseSpeedMult: 0.92,
    baseTurnMult: 0.78,
    baseAccelMult: 0.74,
    hullHpBonusMult: 1.48,
    effectiveLength: 13.3,
    effectiveWidth: 5.8,
    effectiveHeight: 11.4,
    cannonPairs: 3,
    mastCount: 3,
    hardpoints: makeLargeHardpoints(),
    showroomBars: { speed: 62, armor: 90, firepower: 96, handling: 54 },
  },

  // ---- IMPERIAL ARMADA (Heavy Armor & Broadside Supremacy) ----
  imperial_p: {
    id: 'imperial_p',
    faction: 'imperial',
    sizeClass: 'P',
    name: 'Chalupa Patrulha Real',
    subtitle: 'Casco P · Escolta Blindada',
    motto: 'Compacta, resistente e precisa para interceptação costeira.',
    baseModel: 'Rowboat',
    modelScale: { x: 1.68, y: 1.48, z: 1.72 },
    hasGalleonSuperstructure: false,
    baseHp: 760,
    baseMass: 8.6,
    baseSpeedMult: 1.08,
    baseTurnMult: 1.16,
    baseAccelMult: 1.18,
    hullHpBonusMult: 1.05,
    effectiveLength: 6.4,
    effectiveWidth: 3.6,
    effectiveHeight: 5.5,
    cannonPairs: 1,
    mastCount: 1,
    hardpoints: makeSmallHardpoints(),
    showroomBars: { speed: 82, armor: 60, firepower: 54, handling: 88 },
  },
  imperial_m: {
    id: 'imperial_m',
    faction: 'imperial',
    sizeClass: 'M',
    name: 'Fragata Soberana',
    subtitle: 'Casco M · Cruzador de Linha',
    motto: 'Carvalho reforçado e baterias duplas preparadas para guerra prolongada.',
    baseModel: 'Boat',
    modelScale: { x: 1.1, y: 1.06, z: 1.08 },
    hasGalleonSuperstructure: false,
    baseHp: 1340,
    baseMass: 19.0,
    baseSpeedMult: 0.96,
    baseTurnMult: 0.94,
    baseAccelMult: 0.9,
    hullHpBonusMult: 1.32,
    effectiveLength: 10.1,
    effectiveWidth: 4.5,
    effectiveHeight: 8.8,
    cannonPairs: 2,
    mastCount: 2,
    hardpoints: makeMediumHardpoints(),
    showroomBars: { speed: 66, armor: 84, firepower: 80, handling: 66 },
  },
  imperial_g: {
    id: 'imperial_g',
    faction: 'imperial',
    sizeClass: 'G',
    name: "Couraçado Man-o'-War",
    subtitle: 'Casco G · Fortaleza Flutuante Imperial',
    motto: 'Peso colossal, blindagem impenetrável e 6 canhões devastadores.',
    baseModel: 'Boat',
    modelScale: { x: 1.45, y: 1.35, z: 1.46 },
    hasGalleonSuperstructure: true,
    baseHp: 2150,
    baseMass: 36.0,
    baseSpeedMult: 0.84,
    baseTurnMult: 0.7,
    baseAccelMult: 0.65,
    hullHpBonusMult: 1.65,
    effectiveLength: 13.5,
    effectiveWidth: 6.0,
    effectiveHeight: 11.8,
    cannonPairs: 3,
    mastCount: 3,
    hardpoints: makeLargeHardpoints(),
    showroomBars: { speed: 48, armor: 100, firepower: 100, handling: 44 },
  },

  // ---- CURSED FLEET (Ramming & Abyssal Relics) ----
  cursed_p: {
    id: 'cursed_p',
    faction: 'cursed',
    sizeClass: 'P',
    name: 'Bote Espectral',
    subtitle: 'Casco P · Caçador Abissal',
    motto: 'Desliza na névoa e perfura cascos inimigos com aríetes afiados.',
    baseModel: 'Rowboat',
    modelScale: { x: 1.65, y: 1.45, z: 1.74 },
    hasGalleonSuperstructure: false,
    baseHp: 690,
    baseMass: 7.8,
    baseSpeedMult: 1.12,
    baseTurnMult: 1.2,
    baseAccelMult: 1.22,
    hullHpBonusMult: 0.96,
    effectiveLength: 6.5,
    effectiveWidth: 3.5,
    effectiveHeight: 5.4,
    cannonPairs: 1,
    mastCount: 1,
    hardpoints: makeSmallHardpoints(),
    showroomBars: { speed: 90, armor: 50, firepower: 54, handling: 92 },
  },
  cursed_m: {
    id: 'cursed_m',
    faction: 'cursed',
    sizeClass: 'M',
    name: 'Caravela das Sombras',
    subtitle: 'Casco M · Navio Amaldiçoado',
    motto: 'Madeira sombria veloz, temida por aríetes de ossos e fogo grego.',
    baseModel: 'Boat',
    modelScale: { x: 1.08, y: 1.04, z: 1.1 },
    hasGalleonSuperstructure: false,
    baseHp: 1210,
    baseMass: 17.0,
    baseSpeedMult: 1.02,
    baseTurnMult: 0.98,
    baseAccelMult: 0.96,
    hullHpBonusMult: 1.22,
    effectiveLength: 10.2,
    effectiveWidth: 4.5,
    effectiveHeight: 8.7,
    cannonPairs: 2,
    mastCount: 2,
    hardpoints: makeMediumHardpoints(),
    showroomBars: { speed: 74, armor: 74, firepower: 80, handling: 72 },
  },
  cursed_g: {
    id: 'cursed_g',
    faction: 'cursed',
    sizeClass: 'G',
    name: 'Leviatã do Abismo',
    subtitle: 'Casco G · Navio Fantasma Colossal',
    motto: 'Um titã amaldiçoado capaz de esmagar frotas inteiras sob fogo infernal.',
    baseModel: 'Boat',
    modelScale: { x: 1.43, y: 1.34, z: 1.46 },
    hasGalleonSuperstructure: true,
    baseHp: 1940,
    baseMass: 32.0,
    baseSpeedMult: 0.89,
    baseTurnMult: 0.74,
    baseAccelMult: 0.7,
    hullHpBonusMult: 1.56,
    effectiveLength: 13.5,
    effectiveWidth: 5.9,
    effectiveHeight: 11.6,
    cannonPairs: 3,
    mastCount: 3,
    hardpoints: makeLargeHardpoints(),
    showroomBars: { speed: 56, armor: 94, firepower: 98, handling: 48 },
  },
};

export function isHullId(v: unknown): v is HullId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(HULL_MODELS, v);
}

export function getFactionHulls(faction: FactionId): HullModelSpec[] {
  const sizes: HullSizeClass[] = ['P', 'M', 'G'];
  return sizes.map((sz) => {
    const id = `${faction === 'corsairs' ? 'corsair' : faction}_${sz.toLowerCase()}` as HullId;
    return HULL_MODELS[id];
  });
}

export function getDefaultHullForFaction(faction: FactionId, size: HullSizeClass = 'P'): HullId {
  const prefix = faction === 'corsairs' ? 'corsair' : faction;
  return `${prefix}_${size.toLowerCase()}` as HullId;
}

export function createStarterLoadout(faction: FactionId, size: HullSizeClass = 'P'): ShipLoadout {
  return {
    version: 2,
    faction,
    hullId: getDefaultHullForFaction(faction, size),
    slots: {
      cannons: 'cannon_light',
      ram: 'prow_wood',
      sail: 'sail_basic',
      armor: 'hull_wood',
      helm: 'core_helm',
      skill: null,
      accessory: 'acc_lanterns',
    },
  };
}

/** Creates an AI enemy modular loadout using FreeSample P, M or G hulls + faction weapons & skills! */
export function createAiLoadout(faction: FactionId, tier: 1 | 2 | 3 | 4): ShipLoadout {
  const size: HullSizeClass = tier === 1 ? 'P' : tier === 2 ? (Math.random() < 0.45 ? 'P' : 'M') : tier === 3 ? 'M' : 'G';
  const hullId = getDefaultHullForFaction(faction, size);

  if (tier === 1) {
    return createStarterLoadout(faction, 'P');
  }

  if (faction === 'corsairs') {
    return {
      version: 2,
      faction,
      hullId,
      slots: {
        cannons: tier >= 4 ? 'cannon_volley' : tier >= 3 ? 'cannon_twin' : 'cannon_swivel',
        ram: 'prow_wood',
        sail: tier >= 3 ? 'sail_grand_corsair' : 'sail_corsair',
        armor: 'hull_light',
        helm: tier >= 4 ? 'helm_corsair_sovereign' : tier >= 3 ? 'helm_corsair_tempest' : 'helm_corsair_raider',
        skill: tier >= 4 ? 'skill_dutchman' : tier >= 3 ? 'skill_barrel' : null,
        accessory: tier >= 4 ? 'rudder_turbo' : tier >= 3 ? 'acc_treasure' : 'acc_oars',
      },
    };
  }

  if (faction === 'imperial') {
    return {
      version: 2,
      faction,
      hullId,
      slots: {
        cannons: tier >= 4 ? 'cannon_colossus' : tier >= 3 ? 'cannon_imperial_twin' : 'cannon_heavy',
        ram: tier >= 2 ? 'ram_iron' : 'prow_wood',
        sail: tier >= 4 ? 'sail_galleon' : 'sail_royal',
        armor: tier >= 4 ? 'hull_citadel' : tier >= 3 ? 'armor_iron' : 'hull_oak',
        helm: tier >= 4 ? 'helm_imperial_dreadnought' : tier >= 3 ? 'helm_imperial_admiral' : 'helm_imperial_guard',
        skill: tier >= 3 ? 'skill_mortar' : null,
        accessory: tier >= 3 ? 'acc_treasure' : 'acc_lanterns',
      },
    };
  }

  return {
    version: 2,
    faction,
    hullId,
    slots: {
      cannons: tier >= 4 ? 'cannon_hellfire' : tier >= 3 ? 'cannon_cursed' : 'cannon_light',
      ram: tier >= 3 ? 'ram_leviathan' : 'ram_spike',
      sail: tier >= 4 ? 'sail_abyssal' : 'sail_tattered',
      armor: 'hull_cursed',
      helm: tier >= 4 ? 'helm_cursed_abyss' : tier >= 3 ? 'helm_cursed_alchemist' : 'helm_cursed_wraith',
      skill: tier >= 4 ? 'skill_greek' : tier >= 3 ? 'skill_ghost' : null,
      accessory: tier >= 3 ? 'acc_treasure' : 'acc_oars',
    },
  };
}

/** Sanitizes a ShipLoadout (and seamlessly upgrades legacy block blueprints saved in Supabase!) */
export function sanitizeShipLoadout(
  raw: unknown,
  fallbackFaction: FactionId,
  ownedParts?: readonly PartId[]
): ShipLoadout {
  const ownedSet = ownedParts ? new Set<PartId>(ownedParts) : null;
  const resolveSlot = (candidate: unknown, expectedSlot: LoadoutSlotKey, fallback: PartId | null): PartId | null => {
    if (candidate === null) return expectedSlot === 'skill' || expectedSlot === 'accessory' ? null : fallback;
    if (!isPartId(candidate)) return fallback;
    if (getPartLoadoutSlot(candidate) !== expectedSlot) return fallback;
    if (ownedSet && !ownedSet.has(candidate)) return fallback;
    return candidate;
  };

  if (!raw || typeof raw !== 'object') {
    const size = ownedParts ? getHighestOwnedHullSize(ownedParts) : 'P';
    return createStarterLoadout(fallbackFaction, size);
  }
  const obj = raw as Record<string, unknown>;
  const faction: FactionId = isFactionId(obj.faction) ? obj.faction : fallbackFaction;
  const enforcedSize = ownedParts ? getHighestOwnedHullSize(ownedParts) : null;
  const starter = createStarterLoadout(faction, enforcedSize ?? 'P');

  if (obj.version === 2 && obj.slots && typeof obj.slots === 'object') {
    const s = obj.slots as Record<string, unknown>;
    let hullId: HullId = enforcedSize
      ? getDefaultHullForFaction(faction, enforcedSize)
      : isHullId(obj.hullId)
        ? obj.hullId
        : starter.hullId;
    if (HULL_MODELS[hullId].faction !== faction) {
      hullId = getDefaultHullForFaction(faction, enforcedSize ?? HULL_MODELS[hullId].sizeClass);
    }
    return {
      version: 2,
      faction,
      hullId,
      slots: {
        cannons: resolveSlot(s.cannons, 'cannons', starter.slots.cannons) ?? starter.slots.cannons,
        ram: resolveSlot(s.ram, 'ram', starter.slots.ram) ?? starter.slots.ram,
        sail: resolveSlot(s.sail, 'sail', starter.slots.sail) ?? starter.slots.sail,
        armor: resolveSlot(s.armor, 'armor', starter.slots.armor) ?? starter.slots.armor,
        helm: resolveSlot(s.helm, 'helm', starter.slots.helm) ?? starter.slots.helm,
        skill: resolveSlot(s.skill, 'skill', null),
        accessory: resolveSlot(s.accessory, 'accessory', starter.slots.accessory),
      },
    };
  }

  // Graceful migration from legacy voxel-block ShipBlueprint: strictly respect owned hull upgrade tier!
  if (Array.isArray(obj.blocks)) {
    const blocks = obj.blocks as Array<{ partId?: unknown }>;
    const size: HullSizeClass = enforcedSize ?? (blocks.length >= 44 ? 'G' : blocks.length >= 24 ? 'M' : 'P');
    const migrated = createStarterLoadout(faction, size);
    for (const b of blocks) {
      if (!isPartId(b.partId)) continue;
      if (ownedSet && !ownedSet.has(b.partId)) continue;
      const slot = getPartLoadoutSlot(b.partId);
      if (!slot) continue;
      const curId = migrated.slots[slot];
      const curTier = curId ? PARTS_CATALOG[curId].tier : 0;
      if (PARTS_CATALOG[b.partId].tier >= curTier) {
        (migrated.slots as Record<LoadoutSlotKey, PartId | null>)[slot] = b.partId;
      }
    }
    return migrated;
  }

  return starter;
}

/** Builds the deterministic list of destructible mounted modules for a given FreeSample Hull + Loadout */
export function buildLoadoutModules(loadout: ShipLoadout): LoadoutModuleSpec[] {
  const hull = HULL_MODELS[loadout.hullId] ?? HULL_MODELS[getDefaultHullForFaction(loadout.faction, 'P')];
  const fDef = FACTIONS[loadout.faction];
  const hpScale = fDef.hpMult;
  const out: LoadoutModuleSpec[] = [];
  let idx = 0;

  // 0. Core Captain's Helm (destroying this sinks the ship!)
  const helmSpec = PARTS_CATALOG[loadout.slots.helm];
  const armorSpec = PARTS_CATALOG[loadout.slots.armor];
  const coreMaxHp = Math.round(
    (hull.baseHp * 0.56 + helmSpec.hp * 1.15 + armorSpec.hp * 0.9 * hull.hullHpBonusMult) * hpScale
  );
  out.push({
    idx: idx++,
    slot: 'core',
    partId: loadout.slots.helm,
    localX: hull.hardpoints.helm.x,
    localY: hull.hardpoints.helm.y,
    localZ: hull.hardpoints.helm.z,
    maxHp: Math.max(220, coreMaxHp),
    isCore: true,
  });

  // 1. Port & Starboard Side Armor Bulwarks (absorb flank hits & fly off when shattered!)
  for (let i = 0; i < hull.hardpoints.armorSides.length; i++) {
    const a = hull.hardpoints.armorSides[i];
    out.push({
      idx: idx++,
      slot: 'armor',
      partId: loadout.slots.armor,
      localX: a.x,
      localY: a.y,
      localZ: a.z,
      side: a.side,
      maxHp: Math.round((hull.baseHp * 0.22 + armorSpec.hp * 1.45 * hull.hullHpBonusMult) * hpScale),
      isCore: false,
    });
  }

  // 2. Mounted Broadside Cannons (every gun is individually destructible & crew-reconstructable!)
  const cannonSpec = PARTS_CATALOG[loadout.slots.cannons];
  for (let i = 0; i < hull.hardpoints.cannons.length; i++) {
    const c = hull.hardpoints.cannons[i];
    out.push({
      idx: idx++,
      slot: 'cannons',
      partId: loadout.slots.cannons,
      localX: c.x,
      localY: c.y,
      localZ: c.z,
      side: c.side,
      maxHp: Math.round((95 + cannonSpec.hp * 0.95) * hpScale),
      isCore: false,
    });
  }

  // 3. Mounted Masts / Sails (losing a mast lowers top speed until crew repairs it!)
  const sailSpec = PARTS_CATALOG[loadout.slots.sail];
  for (let i = 0; i < hull.hardpoints.masts.length; i++) {
    const m = hull.hardpoints.masts[i];
    out.push({
      idx: idx++,
      slot: 'sail',
      partId: loadout.slots.sail,
      localX: m.x,
      localY: m.y + 1.8 * m.scale,
      localZ: m.z,
      maxHp: Math.round((110 + sailSpec.hp * 1.1) * hpScale),
      isCore: false,
    });
  }

  // 4. Bow Ram / Prow
  const ramSpec = PARTS_CATALOG[loadout.slots.ram];
  out.push({
    idx: idx++,
    slot: 'ram',
    partId: loadout.slots.ram,
    localX: hull.hardpoints.ram.x,
    localY: hull.hardpoints.ram.y,
    localZ: hull.hardpoints.ram.z,
    maxHp: Math.round((130 + ramSpec.hp * 1.25) * hpScale),
    isCore: false,
  });

  // 5. Optional Skill Relic Module
  if (loadout.slots.skill) {
    const skSpec = PARTS_CATALOG[loadout.slots.skill];
    out.push({
      idx: idx++,
      slot: 'skill',
      partId: loadout.slots.skill,
      localX: hull.hardpoints.skillRelic.x,
      localY: hull.hardpoints.skillRelic.y,
      localZ: hull.hardpoints.skillRelic.z,
      maxHp: Math.round((120 + skSpec.hp * 1.1) * hpScale),
      isCore: false,
    });
  }

  // 6. Optional FreeSample Deck Accessory Module
  if (loadout.slots.accessory) {
    const accSpec = PARTS_CATALOG[loadout.slots.accessory];
    out.push({
      idx: idx++,
      slot: 'accessory',
      partId: loadout.slots.accessory,
      localX: 0,
      localY: hull.hardpoints.helm.y,
      localZ: hull.sizeClass === 'P' ? -1.1 : -2.2,
      maxHp: Math.round((100 + accSpec.hp * 1.15) * hpScale),
      isCore: false,
    });
  }

  return out;
}

/** Compiles live combat, speed, mass, cannon & skill stats from a ShipLoadout and intact module states */
export function compileLoadoutMetrics(
  loadout: ShipLoadout,
  modules: ReadonlyArray<LoadoutModuleSpec & { alive?: boolean }>
): CompiledShipMetrics & { bonusRegenPerSec: number } {
  const hull = HULL_MODELS[loadout.hullId] ?? HULL_MODELS[getDefaultHullForFaction(loadout.faction, 'P')];
  const fDef = FACTIONS[loadout.faction];

  const skills: Record<SkillModuleKey, boolean> = {
    dutchman: false,
    barrel: false,
    mortar: false,
    ghost: false,
    greek: false,
  };

  let maxHp = 0;
  let mass = hull.baseMass;
  let sailArea = 0;
  let turnBonus = 0;
  let accelBonus = 0;
  let ramDamageBonus = 0;
  let bonusRegenPerSec = 0;
  let extraSalvoAmmo = 0;
  let helmPartId: PartId | null = null;
  let totalCpu = 0;
  let maxCpu = 145;
  let aliveCount = 0;

  const portCannons: MountedCannonRuntime[] = [];
  const starboardCannons: MountedCannonRuntime[] = [];

  for (let i = 0; i < modules.length; i++) {
    const m = modules[i];
    maxHp += m.maxHp;
    if (m.alive === false) continue;
    aliveCount++;

    const spec = PARTS_CATALOG[m.partId];
    if (!spec) continue;
    totalCpu += spec.cpu;
    mass += spec.mass * (m.slot === 'armor' ? hull.hullHpBonusMult * 1.4 : 1.0);

    if (m.isCore && spec.isHelm) {
      helmPartId = m.partId;
      maxCpu = spec.cpuCapacity ?? 145;
      if (spec.grantedSkills) {
        for (const sk of spec.grantedSkills) skills[sk] = true;
      }
      if (spec.turnBonus) turnBonus += spec.turnBonus;
      if (spec.accelBonus) accelBonus += spec.accelBonus;
    }

    if (m.slot === 'sail' && spec.sailArea) {
      sailArea += spec.sailArea;
      if (spec.turnBonus) turnBonus += spec.turnBonus;
      if (spec.accelBonus) accelBonus += spec.accelBonus;
    }

    if (m.slot === 'ram' && spec.ramDamageBonus) {
      ramDamageBonus += spec.ramDamageBonus;
    }

    if (m.slot === 'skill' && spec.skill) {
      skills[spec.skill] = true;
    }

    if (m.slot === 'accessory') {
      if (spec.turnBonus) turnBonus += spec.turnBonus;
      if (spec.accelBonus) accelBonus += spec.accelBonus;
      if (spec.regenPerSec) bonusRegenPerSec += spec.regenPerSec;
      if (m.partId === 'acc_treasure') extraSalvoAmmo += 2;
    }

    if (m.slot === 'cannons' && spec.cannon) {
      const side: -1 | 1 = m.side === -1 ? -1 : 1;
      const gun: MountedCannonRuntime = {
        blockIdx: m.idx,
        localX: m.localX,
        localY: m.localY,
        localZ: m.localZ,
        facing: side === 1 ? 1 : 3,
        side,
        spec: spec.cannon,
      };
      if (side === 1) portCannons.push(gun);
      else starboardCannons.push(gun);
    }
  }

  const safeMass = Math.max(4.0, mass);
  const hullRadius = Math.max(1.4, hull.effectiveWidth * 0.46);
  const hullCircleOffset = hull.effectiveLength * 0.28;

  const baseSailDrive = sailArea > 0 ? 4.4 * Math.log1p(sailArea / 4.4) : 0;
  const rawMaxSpeed = (8.2 + baseSailDrive) * fDef.speedMult * hull.baseSpeedMult;
  const weightPenalty = Math.max(0.72, 1 - Math.max(0, safeMass - 12) * 0.0042);
  const maxSpeed = Math.max(7.2, rawMaxSpeed * weightPenalty);
  const reverseSpeed = maxSpeed * 0.38;

  const weightRatio = Math.max(0.75, safeMass / 10.0);
  const acceleration = Math.max(
    1.8,
    ((18.5 + accelBonus * 2.2) / Math.pow(weightRatio, 0.72)) * hull.baseAccelMult
  );
  const turnSpeed = Math.max(
    0.72,
    (2.05 + turnBonus * 0.65) * hull.baseTurnMult
  );

  const allCannons = [...portCannons, ...starboardCannons];
  let totalBarrels = 0;
  let sumDmg = 0;
  let bestInterval = 0.42;
  let maxRadius = 0.28;
  let maxRange = 54;
  let sumSpeed = 42;
  let ammoSum = 2 + extraSalvoAmmo;

  if (allCannons.length > 0) {
    bestInterval = Infinity;
    sumSpeed = 0;
    for (const c of allCannons) {
      totalBarrels += c.spec.barrels;
      sumDmg += c.spec.damage;
      if (c.spec.fireInterval < bestInterval) bestInterval = c.spec.fireInterval;
      if (c.spec.projectileRadius > maxRadius) maxRadius = c.spec.projectileRadius;
      if (c.spec.range > maxRange) maxRange = c.spec.range;
      sumSpeed += c.spec.projectileSpeed;
      ammoSum += c.spec.ammoBonus;
    }
    bestInterval = Math.max(0.14, bestInterval / fDef.fireRateMult);
  }

  const avgCannonDamage = allCannons.length > 0 ? Math.round(sumDmg / allCannons.length) : 20;
  const avgProjectileSpeed = allCannons.length > 0 ? sumSpeed / allCannons.length : 42;
  const shotsPerSalvo = Math.min(12, Math.max(2, Math.round(ammoSum * 0.85)));
  const reloadDuration = Math.max(1.25, 2.0 - Math.min(0.55, allCannons.length * 0.06));

  // Power rating reflects hull class + tier of mounted upgrades
  const slotTierSum =
    PARTS_CATALOG[loadout.slots.cannons].tier +
    PARTS_CATALOG[loadout.slots.sail].tier +
    PARTS_CATALOG[loadout.slots.armor].tier +
    PARTS_CATALOG[loadout.slots.ram].tier +
    PARTS_CATALOG[loadout.slots.helm].tier +
    (loadout.slots.skill ? PARTS_CATALOG[loadout.slots.skill].tier : 0) +
    (loadout.slots.accessory ? PARTS_CATALOG[loadout.slots.accessory].tier : 0);
  const hullTierBonus = hull.sizeClass === 'G' ? 6 : hull.sizeClass === 'M' ? 3 : 0;
  const powerRating = Math.max(1, Math.round(slotTierSum * 0.72 + hullTierBonus));

  return {
    blockCount: aliveCount,
    totalCpu,
    maxCpu,
    helmPartId,
    maxHp: Math.max(200, Math.round(maxHp)),
    mass: safeMass,
    sailArea,
    effectiveLength: hull.effectiveLength,
    effectiveWidth: hull.effectiveWidth,
    effectiveHeight: hull.effectiveHeight,
    hullRadius,
    hullCircleOffset,
    maxSpeed,
    reverseSpeed,
    acceleration,
    turnSpeed,
    ramDamageBonus: ramDamageBonus * fDef.ramMult,
    portCannons,
    starboardCannons,
    totalBarrels,
    avgCannonDamage,
    bestFireInterval: bestInterval,
    maxProjectileRadius: maxRadius,
    maxProjectileRange: maxRange,
    avgProjectileSpeed,
    shotsPerSalvo,
    reloadDuration,
    skills,
    powerRating,
    bonusRegenPerSec,
  };
}

/** Ultra-compact wire format (~85 bytes) for Supabase Presence & Realtime HELLO multiplayer sync! */
export interface CompactLoadoutWire {
  v: 2;
  f: FactionId;
  h: HullId;
  s: [PartId, PartId, PartId, PartId, PartId, PartId | null, PartId | null];
}

export function encodeLoadoutWire(lo: ShipLoadout): CompactLoadoutWire {
  return {
    v: 2,
    f: lo.faction,
    h: lo.hullId,
    s: [
      lo.slots.cannons,
      lo.slots.ram,
      lo.slots.sail,
      lo.slots.armor,
      lo.slots.helm,
      lo.slots.skill,
      lo.slots.accessory,
    ],
  };
}

export function decodeLoadoutWire(wire: unknown, fallbackFaction: FactionId = 'corsairs'): ShipLoadout {
  if (!wire || typeof wire !== 'object') return createStarterLoadout(fallbackFaction, 'P');
  const w = wire as Record<string, unknown>;
  if (w.v === 2 && Array.isArray(w.s) && w.s.length >= 7) {
    const faction: FactionId = isFactionId(w.f) ? w.f : fallbackFaction;
    const hullId: HullId = isHullId(w.h) ? w.h : getDefaultHullForFaction(faction, 'P');
    return sanitizeShipLoadout(
      {
        version: 2,
        faction,
        hullId,
        slots: {
          cannons: w.s[0],
          ram: w.s[1],
          sail: w.s[2],
          armor: w.s[3],
          helm: w.s[4],
          skill: w.s[5],
          accessory: w.s[6],
        },
      },
      faction
    );
  }
  return sanitizeShipLoadout(wire, fallbackFaction);
}
