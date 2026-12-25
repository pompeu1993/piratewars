export type ShipModelType = 'Rowboat' | 'Boat';

export interface ShipStats {
  level: number;
  tier: number;
  tierName: string;
  modelType: ShipModelType;
  visualScale: number;
  effectiveLength: number;
  effectiveWidth: number;
  hullRadius: number;
  hullCircleOffset: number;
  mass: number;
  sailArea: number;
  sailScale: number;
  maxHp: number;
  maxSpeed: number;
  reverseSpeed: number;
  acceleration: number;
  turnSpeed: number;
  shotsPerSalvo: number;
  barrelsPerShot: number;
  fireInterval: number;
  fireRatePerSec: number;
  reloadDuration: number;
  cannonDamage: number;
  projectileSpeed: number;
  projectileRadius: number;
  projectileRange: number;
  magnetRadius: number;
  lanternCount: number;
  deckChestCount: number;
  nextTierSupplies: number | null;
  prevTierSupplies: number;
  nextLevelSupplies: number;
  prevLevelSupplies: number;
}

export const TIER_THRESHOLDS = [
  { tier: 1, minSupplies: 0, name: 'Bote Pirata' },
  { tier: 2, minSupplies: 5, name: 'Chalupa Corsária' },
  { tier: 3, minSupplies: 18, name: 'Bergantim Armado' },
  { tier: 4, minSupplies: 40, name: "Man-o'-War" },
] as const;

export const BASE_MODEL_DIMS: Record<ShipModelType, { width: number; height: number; length: number }> = {
  Rowboat: { width: 2.1, height: 1.5, length: 3.7 },
  Boat: { width: 4.1, height: 7.55, length: 9.25 },
};

/** Supplies needed to reach a given level (Lv1=0, Lv2=2, Lv3=5, Lv4=9, Lv5=14, Lv6=20, ...) */
export function suppliesForLevel(level: number): number {
  if (level <= 1) return 0;
  const k = level - 1;
  return Math.round(k * 1.5 + k * k * 0.65);
}

export function computeLevelFromSupplies(supplies: number): number {
  if (!Number.isFinite(supplies) || supplies <= 0) return 1;
  let lvl = 1;
  while (lvl < 250 && supplies >= suppliesForLevel(lvl + 1)) {
    lvl++;
  }
  return lvl;
}

export function computeShipStats(supplies: number): ShipStats {
  const s = Math.max(0, supplies);
  const level = computeLevelFromSupplies(s);
  const prevLevelSupplies = suppliesForLevel(level);
  const nextLevelSupplies = suppliesForLevel(level + 1);

  let tierIdx = 0;
  for (let i = TIER_THRESHOLDS.length - 1; i >= 0; i--) {
    if (s >= TIER_THRESHOLDS[i].minSupplies) {
      tierIdx = i;
      break;
    }
  }

  const tierInfo = TIER_THRESHOLDS[tierIdx];
  const nextTier = TIER_THRESHOLDS[tierIdx + 1] ?? null;
  const tier = tierInfo.tier;
  const modelType: ShipModelType = tier === 1 ? 'Rowboat' : 'Boat';

  // Unbounded continuous growth: ships NEVER stop growing as they collect supplies!
  const visualScale =
    modelType === 'Rowboat'
      ? 1.0 + s * 0.11
      : 0.64 + 0.195 * Math.pow(Math.max(0, s - 4), 0.48);

  const dims = BASE_MODEL_DIMS[modelType];
  const effectiveLength = dims.length * visualScale;
  const effectiveWidth = dims.width * visualScale;

  const hullRadius = effectiveWidth * 0.45;
  const hullCircleOffset = effectiveLength * 0.28;
  const mass = Math.pow(effectiveLength / 3.7, 2.15);

  // Larger hulls have heavier inertia (slower acceleration), while larger sails drive higher cruising top speed!
  const sizeRatio = Math.max(1, effectiveLength / 3.7);
  const baseRigSailArea = tier === 1 ? 5.0 : tier === 2 ? 21.8 : tier === 3 ? 32.7 : 41.3;
  const sailScale = 1.0 + Math.min(0.45, (level - 1) * 0.025);
  const sailArea = baseRigSailArea * (visualScale * sailScale) * (visualScale * sailScale);

  const maxHp = Math.round(75 + s * 15 + (level - 1) * 18 + (tier - 1) * 35);
  const maxSpeed = 12.2 + 4.35 * Math.log1p(sailArea / 4.8);
  const reverseSpeed = maxSpeed * 0.38;
  const acceleration = Math.max(1.35, 22.0 / Math.pow(sizeRatio, 1.02));
  const turnSpeed = Math.max(0.72, 2.35 / (1 + Math.max(0, effectiveLength - 4.2) * 0.055));

  // Level-driven broadside progression:
  // - Higher level noticeably increases cadence (shorter fireInterval)
  // - Higher level increases shots per salvo AND unlocks multi-barrel volleys + bigger cannonballs
  const lvlBonus = level - 1;
  const shotsPerSalvo = Math.min(12, 3 + lvlBonus);
  const barrelsPerShot = level >= 8 ? 3 : level >= 4 ? 2 : 1;
  const fireInterval = Math.max(0.095, 0.36 * Math.pow(0.87, lvlBonus));
  const fireRatePerSec = Number((1 / fireInterval).toFixed(1));
  const reloadDuration = Math.max(1.15, 2.2 - lvlBonus * 0.1);

  const cannonDamage = Math.round(22 + lvlBonus * 6 + s * 1.3);
  const projectileSpeed = 38 + Math.min(28, lvlBonus * 2.2 + effectiveLength * 0.7);
  // Cannonballs keep scaling upward with level & hull size with no artificial 0.85 ceiling!
  const projectileRadius =
    0.25 + Math.min(0.6, lvlBonus * 0.055) + effectiveLength * 0.016 + Math.max(0, lvlBonus - 9) * 0.024;
  const projectileRange = 46 + lvlBonus * 3.5 + effectiveLength * 2.1;

  const magnetRadius = 3.8 + effectiveLength * 0.95;
  const lanternCount = tier >= 4 ? 4 : tier >= 3 ? 2 : 0;
  const deckChestCount = tier >= 4 ? 5 : tier >= 3 ? 3 : tier >= 2 && s >= 10 ? 1 : 0;

  return {
    level,
    tier,
    tierName: tierInfo.name,
    modelType,
    visualScale,
    effectiveLength,
    effectiveWidth,
    hullRadius,
    hullCircleOffset,
    mass,
    sailArea,
    sailScale,
    maxHp,
    maxSpeed,
    reverseSpeed,
    acceleration,
    turnSpeed,
    shotsPerSalvo,
    barrelsPerShot,
    fireInterval,
    fireRatePerSec,
    reloadDuration,
    cannonDamage,
    projectileSpeed,
    projectileRadius,
    projectileRange,
    magnetRadius,
    lanternCount,
    deckChestCount,
    nextTierSupplies: nextTier ? nextTier.minSupplies : null,
    prevTierSupplies: tierInfo.minSupplies,
    nextLevelSupplies,
    prevLevelSupplies,
  };
}

export const COMBAT_CONFIG = {
  ramMinSpeed: 3.5,
  ramDamageScale: 2.8,
  ramPairCooldown: 0.4,
  ramRestitution: 0.45,
  supplyHealRatio: 0.22,
  supplyLifetime: 75,
  projectileGravity: 14.0,
  projectileArcLift: 3.4,
};
