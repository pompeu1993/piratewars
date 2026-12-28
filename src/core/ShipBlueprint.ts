import {
  FACTIONS,
  getHelmCpuCapacity,
  isCrewTechPart,
  isFactionId,
  isHelmPart,
  isPartId,
  PARTS_CATALOG,
  type CannonBlockSpec,
  type FactionId,
  type PartId,
  type SkillModuleKey,
} from '../config/factions';

/** Size of 1 voxel cell in world meters (starter 7x3 boat ≈ 9.4m x 4.0m — matches ocean scale 1:1!) */
export const VOXEL_SIZE = 1.35;

export const GRID_BOUNDS = {
  minX: -4,
  maxX: 4,
  minY: 0,
  maxY: 4,
  minZ: -6,
  maxZ: 6,
} as const;

/** Block orientation around +Y: 0=+Z (bow), 1=+X (port/left), 2=-Z (stern), 3=-X (starboard/right) */
export type BlockFacing = 0 | 1 | 2 | 3;

export interface BlueprintBlock {
  x: number;
  y: number;
  z: number;
  partId: PartId;
  facing: BlockFacing;
}

export interface ShipBlueprint {
  faction: FactionId;
  blocks: BlueprintBlock[];
}

export interface MountedCannonRuntime {
  blockIdx: number;
  localX: number;
  localY: number;
  localZ: number;
  facing: BlockFacing;
  side: -1 | 1; // +1 port (+X), -1 starboard (-X)
  spec: CannonBlockSpec;
}

export interface CompiledShipMetrics {
  blockCount: number;
  totalCpu: number;
  maxCpu: number;
  helmPartId: PartId | null;
  maxHp: number;
  mass: number;
  sailArea: number;
  effectiveLength: number;
  effectiveWidth: number;
  effectiveHeight: number;
  hullRadius: number;
  hullCircleOffset: number;
  maxSpeed: number;
  reverseSpeed: number;
  acceleration: number;
  turnSpeed: number;
  ramDamageBonus: number;
  portCannons: MountedCannonRuntime[];
  starboardCannons: MountedCannonRuntime[];
  totalBarrels: number;
  avgCannonDamage: number;
  bestFireInterval: number;
  maxProjectileRadius: number;
  maxProjectileRange: number;
  avgProjectileSpeed: number;
  shotsPerSalvo: number;
  reloadDuration: number;
  skills: Record<SkillModuleKey, boolean>;
  powerRating: number;
}

export function blockKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

export function isWithinGridBounds(x: number, y: number, z: number): boolean {
  return (
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    Number.isInteger(z) &&
    x >= GRID_BOUNDS.minX &&
    x <= GRID_BOUNDS.maxX &&
    y >= GRID_BOUNDS.minY &&
    y <= GRID_BOUNDS.maxY &&
    z >= GRID_BOUNDS.minZ &&
    z <= GRID_BOUNDS.maxZ
  );
}

/** Mirrors a BlockFacing across the X=0 centerline (port +X <-> starboard -X; bow/stern unchanged) */
export function mirrorFacingX(facing: BlockFacing): BlockFacing {
  if (facing === 1) return 3;
  if (facing === 3) return 1;
  return facing;
}

/** Rotates a BlockFacing 90 degrees clockwise */
export function rotateFacing(facing: BlockFacing): BlockFacing {
  return ((facing + 1) & 3) as BlockFacing;
}

const NEIGHBORS_6: ReadonlyArray<[number, number, number]> = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/** Returns all grid cells occupied by a single block (Captain's Helms occupy 3 contiguous cells along their axis!) */
export function getBlockOccupiedCells(
  x: number,
  y: number,
  z: number,
  partId: PartId,
  facing: BlockFacing
): Array<{ x: number; y: number; z: number }> {
  if (!isHelmPart(partId)) {
    return [{ x, y, z }];
  }
  if (facing === 1 || facing === 3) {
    return [
      { x: x - 1, y, z },
      { x, y, z },
      { x: x + 1, y, z },
    ];
  }
  return [
    { x, y, z: z - 1 },
    { x, y, z },
    { x, y, z: z + 1 },
  ];
}

/** Returns the 3 support grid cells directly beneath a Captain's Helm (y - 1) */
export function getHelmSupportCells(
  x: number,
  y: number,
  z: number,
  facing: BlockFacing
): Array<{ x: number; y: number; z: number }> {
  if (y <= GRID_BOUNDS.minY) return [];
  return getBlockOccupiedCells(x, y, z, 'core_helm', facing).map((c) => ({
    x: c.x,
    y: c.y - 1,
    z: c.z,
  }));
}

/** Returns the set of anchor block keys reachable from the mounted 3-block Captain's Helm via 6-neighbor connectivity */
export function computeConnectedKeys(
  blocks: ReadonlyArray<{ x: number; y: number; z: number; partId?: PartId; facing?: BlockFacing; alive?: boolean }>
): Set<string> {
  // Map every occupied cell key -> owning block anchor key (handles multi-cell 3-block Helms seamlessly!)
  const cellToAnchor = new Map<string, string>();
  const anchorToCells = new Map<string, Array<{ x: number; y: number; z: number }>>();
  let helmAnchorKey: string | null = null;

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.alive === false) continue;
    const anchorK = blockKey(b.x, b.y, b.z);
    const cells =
      b.partId && isHelmPart(b.partId)
        ? getBlockOccupiedCells(b.x, b.y, b.z, b.partId, b.facing ?? 0)
        : [{ x: b.x, y: b.y, z: b.z }];
    anchorToCells.set(anchorK, cells);
    for (let c = 0; c < cells.length; c++) {
      cellToAnchor.set(blockKey(cells[c].x, cells[c].y, cells[c].z), anchorK);
    }
    if (!helmAnchorKey && b.partId && isHelmPart(b.partId)) {
      helmAnchorKey = anchorK;
    }
  }

  const visitedAnchors = new Set<string>();
  const rootAnchor = helmAnchorKey ?? blockKey(0, 0, 0);
  if (!anchorToCells.has(rootAnchor)) return visitedAnchors;

  const queue: string[] = [rootAnchor];
  visitedAnchors.add(rootAnchor);

  let head = 0;
  while (head < queue.length) {
    const curAnchor = queue[head++];
    const cells = anchorToCells.get(curAnchor);
    if (!cells) continue;
    for (let c = 0; c < cells.length; c++) {
      const cell = cells[c];
      for (let n = 0; n < 6; n++) {
        const nk = blockKey(
          cell.x + NEIGHBORS_6[n][0],
          cell.y + NEIGHBORS_6[n][1],
          cell.z + NEIGHBORS_6[n][2]
        );
        const nbAnchor = cellToAnchor.get(nk);
        if (nbAnchor && !visitedAnchors.has(nbAnchor)) {
          visitedAnchors.add(nbAnchor);
          queue.push(nbAnchor);
        }
      }
    }
  }
  return visitedAnchors;
}

export interface BlueprintValidationResult {
  valid: boolean;
  helmCount: number;
  helmPartId: PartId | null;
  maxCpu: number;
  usedCpu: number;
  disconnectedCount: number;
  missingHelmSupport: number;
  reason?: string;
}

/** Validates whether a ShipBlueprint is legal to sail (1 3-block Helm supported below, all connected, CPU <= Helm cap) */
export function validateShipBlueprint(
  bp: ShipBlueprint,
  unlockedTechs?: readonly PartId[]
): BlueprintValidationResult {
  const unlockedSet = unlockedTechs ? new Set<PartId>(unlockedTechs) : null;
  let helmCount = 0;
  let helmBlock: BlueprintBlock | null = null;
  let maxCpu = 0;
  let usedCpu = 0;
  const occupiedCells = new Set<string>();

  for (let i = 0; i < bp.blocks.length; i++) {
    const b = bp.blocks[i];
    const spec = PARTS_CATALOG[b.partId];
    if (!spec || spec.isCrewTech) continue;
    if (unlockedSet && !unlockedSet.has(b.partId)) {
      return {
        valid: false,
        helmCount,
        helmPartId: helmBlock?.partId ?? null,
        maxCpu,
        usedCpu,
        disconnectedCount: 0,
        missingHelmSupport: 0,
        reason: `Peça bloqueada: ${spec.name}`,
      };
    }
    const cells = getBlockOccupiedCells(b.x, b.y, b.z, b.partId, b.facing);
    for (const c of cells) {
      occupiedCells.add(blockKey(c.x, c.y, c.z));
    }
    if (spec.isHelm) {
      helmCount++;
      if (!helmBlock) {
        helmBlock = b;
        maxCpu = spec.cpuCapacity ?? 145;
      }
    }
    usedCpu += spec.cpu;
  }

  if (helmCount === 0 || !helmBlock) {
    return {
      valid: false,
      helmCount: 0,
      helmPartId: null,
      maxCpu: 0,
      usedCpu,
      disconnectedCount: bp.blocks.length,
      missingHelmSupport: 3,
      reason: 'Navio inválido: posicione 1 Leme do Capitão para validar o navio!',
    };
  }
  if (helmCount > 1) {
    return {
      valid: false,
      helmCount,
      helmPartId: helmBlock.partId,
      maxCpu,
      usedCpu,
      disconnectedCount: 0,
      missingHelmSupport: 0,
      reason: 'Navio inválido: cada navio só pode ter 1 Leme do Capitão!',
    };
  }

  // If the 3-block Captain's Helm sits above deck (y >= 1), verify all 3 foundation blocks directly beneath it!
  let missingHelmSupport = 0;
  if (helmBlock.y >= 1) {
    const supportCells = getHelmSupportCells(helmBlock.x, helmBlock.y, helmBlock.z, helmBlock.facing);
    for (const sc of supportCells) {
      if (!occupiedCells.has(blockKey(sc.x, sc.y, sc.z))) {
        missingHelmSupport++;
      }
    }
    if (missingHelmSupport > 0) {
      return {
        valid: false,
        helmCount: 1,
        helmPartId: helmBlock.partId,
        maxCpu,
        usedCpu,
        disconnectedCount: 0,
        missingHelmSupport,
        reason: `Navio inválido: o Leme precisa de 3 blocos de base diretamente abaixo dele (faltam ${missingHelmSupport})!`,
      };
    }
  }

  const connected = computeConnectedKeys(bp.blocks);
  const disconnectedCount = Math.max(0, bp.blocks.length - connected.size);
  if (disconnectedCount > 0) {
    return {
      valid: false,
      helmCount: 1,
      helmPartId: helmBlock.partId,
      maxCpu,
      usedCpu,
      disconnectedCount,
      missingHelmSupport: 0,
      reason: `Navio inválido: ${disconnectedCount} bloco(s) soltos não conectados ao Leme!`,
    };
  }

  if (usedCpu > maxCpu) {
    return {
      valid: false,
      helmCount: 1,
      helmPartId: helmBlock.partId,
      maxCpu,
      usedCpu,
      disconnectedCount: 0,
      missingHelmSupport: 0,
      reason: `Navio inválido: CPU excedida (${usedCpu}/${maxCpu})! Evolua seu Leme ou remova blocos.`,
    };
  }

  return {
    valid: true,
    helmCount: 1,
    helmPartId: helmBlock.partId,
    maxCpu,
    usedCpu,
    disconnectedCount: 0,
    missingHelmSupport: 0,
  };
}

/** Basic starter ship for any faction (raised 3-block Captain's Helm resting on 3 center keel hull blocks!) */
export function createStarterBlueprint(faction: FactionId): ShipBlueprint {
  const blocks: BlueprintBlock[] = [
    // Center keel (3 blocks directly beneath the 3-block Captain's Helm at z=-2,-1,0 + bow!)
    { x: 0, y: 0, z: -2, partId: 'hull_wood', facing: 0 },
    { x: 0, y: 0, z: -1, partId: 'hull_wood', facing: 0 },
    { x: 0, y: 0, z: 0, partId: 'hull_wood', facing: 0 },
    { x: 0, y: 0, z: 1, partId: 'hull_wood', facing: 0 },
    { x: 0, y: 0, z: 2, partId: 'prow_wood', facing: 0 },
    // Port (+X) & Starboard (-X) hull flanks
    { x: 1, y: 0, z: -2, partId: 'hull_wood', facing: 0 },
    { x: -1, y: 0, z: -2, partId: 'hull_wood', facing: 0 },
    { x: 1, y: 0, z: -1, partId: 'hull_wood', facing: 0 },
    { x: -1, y: 0, z: -1, partId: 'hull_wood', facing: 0 },
    { x: 1, y: 0, z: 0, partId: 'hull_wood', facing: 0 },
    { x: -1, y: 0, z: 0, partId: 'hull_wood', facing: 0 },
    { x: 1, y: 0, z: 1, partId: 'hull_wood', facing: 0 },
    { x: -1, y: 0, z: 1, partId: 'hull_wood', facing: 0 },
    // 3-block Captain's Helm perched atop the 3 center hull blocks (occupies (0,1,-2), (0,1,-1), (0,1,0))!
    { x: 0, y: 1, z: -1, partId: 'core_helm', facing: 0 },
    // Starter mast sail mounted forward on the main deck
    { x: 0, y: 1, z: 1, partId: 'sail_basic', facing: 0 },
    // Port (+X, facing 1) & Starboard (-X, facing 3) broadside cannons
    { x: 1, y: 1, z: 0, partId: 'cannon_light', facing: 1 },
    { x: -1, y: 1, z: 0, partId: 'cannon_light', facing: 3 },
  ];
  return { faction, blocks };
}

/** Handcrafted modular voxel AI warship blueprints for all 3 Factions x 4 Power Tiers! */
export function createAiBlueprint(faction: FactionId, tier: 1 | 2 | 3 | 4): ShipBlueprint {
  if (tier === 1) return createStarterBlueprint(faction);

  const hullPart: PartId =
    faction === 'corsairs'
      ? 'hull_light'
      : faction === 'imperial'
        ? tier >= 3
          ? 'armor_iron'
          : 'hull_oak'
        : 'hull_cursed';
  const coreArmor: PartId =
    faction === 'imperial' && tier >= 4 ? 'hull_citadel' : hullPart;
  const sailPart: PartId =
    faction === 'corsairs'
      ? tier >= 3
        ? 'sail_grand_corsair'
        : 'sail_corsair'
      : faction === 'imperial'
        ? tier >= 4
          ? 'sail_galleon'
          : 'sail_royal'
        : tier >= 4
          ? 'sail_abyssal'
          : 'sail_tattered';
  const cannonPart: PartId =
    faction === 'corsairs'
      ? tier >= 4
        ? 'cannon_volley'
        : tier >= 3
          ? 'cannon_twin'
          : 'cannon_swivel'
      : faction === 'imperial'
        ? tier >= 4
          ? 'cannon_colossus'
          : tier >= 3
            ? 'cannon_imperial_twin'
            : 'cannon_heavy'
        : tier >= 4
          ? 'cannon_hellfire'
          : 'cannon_cursed';
  const bowPart: PartId =
    faction === 'cursed'
      ? tier >= 3
        ? 'ram_leviathan'
        : 'ram_spike'
      : 'prow_wood';

  const blocks: BlueprintBlock[] = [];
  const placed = new Set<string>();
  const add = (x: number, y: number, z: number, partId: PartId, facing: BlockFacing = 0) => {
    const cells = getBlockOccupiedCells(x, y, z, partId, facing);
    for (const c of cells) {
      if (!isWithinGridBounds(c.x, c.y, c.z) || placed.has(blockKey(c.x, c.y, c.z))) return;
    }
    for (const c of cells) placed.add(blockKey(c.x, c.y, c.z));
    blocks.push({ x, y, z, partId, facing });
  };

  const helmPart: PartId =
    faction === 'corsairs'
      ? tier >= 4
        ? 'helm_corsair_sovereign'
        : tier >= 3
          ? 'helm_corsair_tempest'
          : 'helm_corsair_raider'
      : faction === 'imperial'
        ? tier >= 4
          ? 'helm_imperial_dreadnought'
          : tier >= 3
            ? 'helm_imperial_admiral'
            : 'helm_imperial_guard'
        : tier >= 4
          ? 'helm_cursed_abyss'
          : tier >= 3
            ? 'helm_cursed_alchemist'
            : 'helm_cursed_wraith';

  if (tier === 2) {
    // Nimble Raider / Armored Corvette / Cursed Rammer (length 7, width 3)
    for (let z = -3; z <= 2; z++) add(0, 0, z, hullPart);
    add(0, 0, 3, bowPart, 0);
    for (let z = -2; z <= 2; z++) {
      add(1, 0, z, hullPart);
      add(-1, 0, z, hullPart);
    }
    if (faction === 'cursed') {
      add(1, 0, 3, 'ram_spike', 0);
      add(-1, 0, 3, 'ram_spike', 0);
    }
    // 3-block Faction Helm resting cleanly on 3 center keel hull blocks (z=-3,-2,-1 -> anchor z=-2)!
    add(0, 1, -2, helmPart, 0);
    add(0, 1, 1, sailPart);
    add(1, 1, 0, cannonPart, 1);
    add(-1, 1, 0, cannonPart, 3);
    add(1, 1, 1, cannonPart, 1);
    add(-1, 1, 1, cannonPart, 3);
    return { faction, blocks };
  }

  if (tier === 3) {
    // Heavy Frigate / Brigantine / Plague Warship (length 9, width 5)
    for (let z = -4; z <= 3; z++) add(0, 0, z, z <= 0 ? coreArmor : hullPart);
    add(0, 0, 4, bowPart, 0);
    for (let z = -3; z <= 3; z++) {
      add(1, 0, z, hullPart);
      add(-1, 0, z, hullPart);
    }
    for (let z = -2; z <= 1; z++) {
      add(2, 0, z, hullPart);
      add(-2, 0, z, hullPart);
    }
    // 3-block Faction Helm perched on stern deck (z=-4,-3,-2 -> anchor z=-3)
    add(0, 1, -3, helmPart, 0);
    add(1, 1, -3, hullPart);
    add(-1, 1, -3, hullPart);
    // Twin masts ahead of the Helm
    add(0, 1, 2, sailPart);
    add(0, 1, 0, sailPart);
    // 3 broadside cannons per side
    for (const cz of [-2, 0, 2]) {
      const cx = cz === 2 ? 1 : 2;
      add(cx, 1, cz, cannonPart, 1);
      add(-cx, 1, cz, cannonPart, 3);
    }
    if (faction === 'cursed') {
      add(1, 0, 4, 'ram_spike', 0);
      add(-1, 0, 4, 'ram_spike', 0);
    }
    return { faction, blocks };
  }

  // Tier 4: Colossal Apex Dreadnought / Man-o'-War (length 11, width 5)
  for (let z = -5; z <= 4; z++) add(0, 0, z, Math.abs(z) <= 3 ? coreArmor : hullPart);
  add(0, 0, 5, bowPart, 0);
  for (let z = -4; z <= 4; z++) {
    add(1, 0, z, Math.abs(z) <= 2 ? coreArmor : hullPart);
    add(-1, 0, z, Math.abs(z) <= 2 ? coreArmor : hullPart);
  }
  for (let z = -3; z <= 2; z++) {
    add(2, 0, z, hullPart);
    add(-2, 0, z, hullPart);
  }
  // Upper quarterdeck supporting the 3-block Apex Faction Helm!
  for (let z = -4; z <= -2; z++) {
    add(0, 1, z, coreArmor);
    add(1, 1, z, hullPart);
    add(-1, 1, z, hullPart);
  }
  add(0, 2, -3, helmPart, 0);
  // 2 towering forward masts!
  add(0, 1, 2, sailPart);
  add(0, 1, 0, sailPart);
  // 4 devastating broadside guns per side!
  for (const cz of [-3, -1, 1, 2]) {
    add(2, 1, cz, cannonPart, 1);
    add(-2, 1, cz, cannonPart, 3);
  }
  if (faction === 'corsairs') {
    add(0, 1, -5, 'rudder_turbo');
  } else if (faction === 'imperial') {
    add(0, 1, 3, coreArmor);
  } else {
    add(1, 0, 5, 'ram_leviathan', 0);
    add(-1, 0, 5, 'ram_leviathan', 0);
  }

  return { faction, blocks };
}

/** Validates, sanitizes, and enforces single-Helm, connectivity & Helm CPU caps on a ShipBlueprint */
export function sanitizeShipBlueprint(
  raw: unknown,
  fallbackFaction: FactionId,
  unlockedTechs?: readonly PartId[],
  maxCpuOverride?: number
): ShipBlueprint {
  if (!raw || typeof raw !== 'object') return createStarterBlueprint(fallbackFaction);
  const obj = raw as Record<string, unknown>;
  const faction: FactionId = isFactionId(obj.faction) ? obj.faction : fallbackFaction;
  if (!Array.isArray(obj.blocks)) return createStarterBlueprint(faction);

  const unlockedSet = unlockedTechs ? new Set<PartId>(unlockedTechs) : null;
  const counts = new Map<PartId, number>();
  const byKey = new Map<string, BlueprintBlock>();
  const occupiedCells = new Set<string>();

  // Pass 1: Locate the first valid 3-block Captain's Helm (at whatever position the player placed it!)
  let helmBlock: BlueprintBlock | null = null;
  for (const item of obj.blocks) {
    if (!item || typeof item !== 'object') continue;
    const b = item as Record<string, unknown>;
    const x = Math.round(Number(b.x));
    const y = Math.round(Number(b.y));
    const z = Math.round(Number(b.z));
    if (!isPartId(b.partId) || !isHelmPart(b.partId)) continue;
    if (unlockedSet && !unlockedSet.has(b.partId)) continue;
    const rawFacing = Math.round(Number(b.facing));
    const facing: BlockFacing =
      rawFacing === 1 || rawFacing === 2 || rawFacing === 3 ? rawFacing : 0;
    const cells = getBlockOccupiedCells(x, y, z, b.partId, facing);
    if (!cells.every((c) => isWithinGridBounds(c.x, c.y, c.z))) continue;
    helmBlock = { x, y, z, partId: b.partId, facing };
    break;
  }

  // Fallback if legacy/corrupt saved blueprint lacked a valid 3-block helm
  if (!helmBlock) {
    return createStarterBlueprint(faction);
  }

  const helmSpec = PARTS_CATALOG[helmBlock.partId];
  const effectiveMaxCpu =
    typeof maxCpuOverride === 'number' ? maxCpuOverride : (helmSpec.cpuCapacity ?? 145);

  byKey.set(blockKey(helmBlock.x, helmBlock.y, helmBlock.z), helmBlock);
  for (const c of getBlockOccupiedCells(helmBlock.x, helmBlock.y, helmBlock.z, helmBlock.partId, helmBlock.facing)) {
    occupiedCells.add(blockKey(c.x, c.y, c.z));
  }
  counts.set(helmBlock.partId, 1);
  let cpuSum = helmSpec.cpu;

  // Pass 2: Add non-helm blocks without overlapping the 3-block Helm, up to Helm CPU capacity!
  for (const item of obj.blocks) {
    if (!item || typeof item !== 'object') continue;
    const b = item as Record<string, unknown>;
    const x = Math.round(Number(b.x));
    const y = Math.round(Number(b.y));
    const z = Math.round(Number(b.z));
    if (!isWithinGridBounds(x, y, z)) continue;

    if (!isPartId(b.partId)) continue;
    const partId: PartId = b.partId;
    if (isHelmPart(partId) || isCrewTechPart(partId)) continue;
    if (unlockedSet && !unlockedSet.has(partId)) continue;

    const spec = PARTS_CATALOG[partId];
    const usedCount = counts.get(partId) ?? 0;
    if (spec.maxPerShip && usedCount >= spec.maxPerShip) continue;
    if (cpuSum + spec.cpu > effectiveMaxCpu) continue;

    const k = blockKey(x, y, z);
    if (occupiedCells.has(k) || byKey.has(k)) continue;

    const rawFacing = Math.round(Number(b.facing));
    const facing: BlockFacing =
      rawFacing === 1 || rawFacing === 2 || rawFacing === 3 ? rawFacing : 0;

    byKey.set(k, { x, y, z, partId, facing });
    occupiedCells.add(k);
    counts.set(partId, usedCount + 1);
    cpuSum += spec.cpu;
  }

  const allBlocks = Array.from(byKey.values());
  const connected = computeConnectedKeys(allBlocks);
  const pruned = allBlocks.filter((b) => connected.has(blockKey(b.x, b.y, b.z)));

  if (pruned.length < 2) return createStarterBlueprint(faction);
  return { faction, blocks: pruned };
}

/** Compiles live gameplay & physics stats from currently INTACT blocks on a ship! */
export function compileBlocksMetrics(
  blocks: ReadonlyArray<{ x: number; y: number; z: number; partId: PartId; facing: BlockFacing; alive?: boolean }>,
  faction: FactionId
): CompiledShipMetrics {
  const fDef = FACTIONS[faction];

  let blockCount = 0;
  let totalCpu = 0;
  let maxCpu = 0;
  let helmPartId: PartId | null = null;
  let maxHp = 0;
  let mass = 0;
  let sailArea = 0;
  let turnBonus = 0;
  let accelBonus = 0;
  let ramDamageBonus = 0;

  let minX = 0;
  let maxX = 0;
  let minY = 0;
  let maxY = 0;
  let minZ = 0;
  let maxZ = 0;

  const portCannons: MountedCannonRuntime[] = [];
  const starboardCannons: MountedCannonRuntime[] = [];
  const skills: Record<SkillModuleKey, boolean> = {
    dutchman: false,
    barrel: false,
    mortar: false,
    ghost: false,
    greek: false,
  };

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.alive === false) continue;
    const spec = PARTS_CATALOG[b.partId];
    if (!spec) continue;

    blockCount++;
    totalCpu += spec.cpu;
    maxHp += spec.hp * fDef.hpMult;
    mass += spec.mass;

    const cells = getBlockOccupiedCells(b.x, b.y, b.z, b.partId, b.facing);
    for (let c = 0; c < cells.length; c++) {
      const cell = cells[c];
      if (cell.x < minX) minX = cell.x;
      if (cell.x > maxX) maxX = cell.x;
      if (cell.y < minY) minY = cell.y;
      if (cell.y > maxY) maxY = cell.y;
      if (cell.z < minZ) minZ = cell.z;
      if (cell.z > maxZ) maxZ = cell.z;
    }

    if (spec.isHelm && !helmPartId) {
      helmPartId = b.partId;
      maxCpu = spec.cpuCapacity ?? 145;
    }
    if (spec.sailArea) sailArea += spec.sailArea;
    if (spec.turnBonus) turnBonus += spec.turnBonus;
    if (spec.accelBonus) accelBonus += spec.accelBonus;
    if (spec.ramDamageBonus) ramDamageBonus += spec.ramDamageBonus;
    if (spec.skill) skills[spec.skill] = true;
    if (spec.grantedSkills) {
      for (let sk = 0; sk < spec.grantedSkills.length; sk++) {
        skills[spec.grantedSkills[sk]] = true;
      }
    }

    if (spec.cannon) {
      // Determine effective broadside side from block facing (facing 1=+X port, 3=-X starboard; bow/stern guns default to side of hull!)
      const side: -1 | 1 =
        b.facing === 1 ? 1 : b.facing === 3 ? -1 : b.x >= 0 ? 1 : -1;
      const mounted: MountedCannonRuntime = {
        blockIdx: i,
        localX: b.x * VOXEL_SIZE,
        localY: (b.y + 0.55) * VOXEL_SIZE,
        localZ: b.z * VOXEL_SIZE,
        facing: b.facing,
        side,
        spec: spec.cannon,
      };
      if (side === 1) portCannons.push(mounted);
      else starboardCannons.push(mounted);
    }
  }

  const safeMass = Math.max(1.8, mass);
  const effectiveLength = Math.max(3.6, (maxZ - minZ + 1) * VOXEL_SIZE);
  const effectiveWidth = Math.max(2.2, (maxX - minX + 1) * VOXEL_SIZE);
  const effectiveHeight = Math.max(2.4, (maxY - minY + 1) * VOXEL_SIZE + (sailArea > 0 ? 3.4 : 0.8));

  const hullRadius = Math.max(1.25, effectiveWidth * 0.45);
  const hullCircleOffset = effectiveLength * 0.28;

  // Larger/heavier builds accelerate more slowly, while larger sails push top speed dramatically higher!
  const weightRatio = Math.max(1, safeMass / 8.0);
  const baseSailDrive = sailArea > 0 ? 4.3 * Math.log1p(sailArea / 4.2) : 0;
  // Even if all sails are shot off, emergency oars/drift let the captain limp along at ~7.5 m/s!
  const rawMaxSpeed = (7.5 + baseSailDrive) * fDef.speedMult;
  const weightPenalty = Math.max(0.76, 1 - Math.max(0, safeMass - 14) * 0.0045);
  const maxSpeed = Math.max(6.8, rawMaxSpeed * weightPenalty);
  const reverseSpeed = maxSpeed * 0.38;

  const acceleration = Math.max(1.65, (19.5 + accelBonus * 2.1) / Math.pow(weightRatio, 0.72));
  const turnSpeed = Math.max(
    0.72,
    (2.15 + turnBonus * 0.65) / (1 + Math.max(0, effectiveLength - 5.2) * 0.042)
  );

  // Aggregate cannon stats across intact cannons
  const allCannons = [...portCannons, ...starboardCannons];
  let totalBarrels = 0;
  let sumDmg = 0;
  let bestInterval = 0.42;
  let maxRadius = 0.28;
  let maxRange = 50;
  let sumSpeed = 0;
  let ammoSum = 2;

  if (allCannons.length > 0) {
    bestInterval = Infinity;
    for (const c of allCannons) {
      totalBarrels += c.spec.barrels;
      sumDmg += c.spec.damage;
      if (c.spec.fireInterval < bestInterval) bestInterval = c.spec.fireInterval;
      if (c.spec.projectileRadius > maxRadius) maxRadius = c.spec.projectileRadius;
      if (c.spec.range > maxRange) maxRange = c.spec.range;
      sumSpeed += c.spec.projectileSpeed;
      ammoSum += c.spec.ammoBonus;
    }
    bestInterval = Math.max(0.12, bestInterval / fDef.fireRateMult);
  } else {
    bestInterval = 0.45;
  }

  const avgCannonDamage = allCannons.length > 0 ? Math.round(sumDmg / allCannons.length) : 20;
  const avgProjectileSpeed = allCannons.length > 0 ? sumSpeed / allCannons.length : 40;
  const shotsPerSalvo = Math.min(12, Math.max(2, Math.round(ammoSum * 0.75)));
  const reloadDuration = Math.max(1.25, 2.05 - Math.min(0.6, allCannons.length * 0.05));
  const maxCpuResolved = maxCpu > 0 ? maxCpu : getHelmCpuCapacity(blocks);
  const powerRating = Math.max(1, Math.round((totalCpu + maxCpuResolved * 0.12) / 18));

  return {
    blockCount,
    totalCpu,
    maxCpu: maxCpuResolved,
    helmPartId,
    maxHp: Math.max(100, Math.round(maxHp)),
    mass: safeMass,
    sailArea,
    effectiveLength,
    effectiveWidth,
    effectiveHeight,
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
  };
}

/** Compact serialization for Supabase Presence / Realtime HELLO sync */
export interface CompactBlueprintWire {
  f: FactionId;
  // Each block packed as [x, y, z, partId, facing]
  b: Array<[number, number, number, PartId, BlockFacing]>;
}

export function encodeBlueprintWire(bp: ShipBlueprint): CompactBlueprintWire {
  return {
    f: bp.faction,
    b: bp.blocks.map((blk) => [blk.x, blk.y, blk.z, blk.partId, blk.facing]),
  };
}

export function decodeBlueprintWire(wire: unknown, fallbackFaction: FactionId = 'corsairs'): ShipBlueprint {
  if (!wire || typeof wire !== 'object') return createStarterBlueprint(fallbackFaction);
  const w = wire as { f?: unknown; b?: unknown };
  const faction: FactionId = isFactionId(w.f) ? w.f : fallbackFaction;
  if (!Array.isArray(w.b)) return createStarterBlueprint(faction);
  const blocks: BlueprintBlock[] = [];
  for (const tup of w.b) {
    if (!Array.isArray(tup) || tup.length < 5) continue;
    blocks.push({
      x: Number(tup[0]),
      y: Number(tup[1]),
      z: Number(tup[2]),
      partId: tup[3] as PartId,
      facing: (Number(tup[4]) & 3) as BlockFacing,
    });
  }
  return sanitizeShipBlueprint({ faction, blocks }, faction);
}
