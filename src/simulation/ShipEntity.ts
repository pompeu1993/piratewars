import { type ShipStats } from '../config/balance';
import {
  computeCrewStats,
  FACTIONS,
  PARTS_CATALOG,
  type FactionId,
  type LoadoutSlotKey,
  type PartId,
} from '../config/factions';
import {
  buildLoadoutModules,
  compileLoadoutMetrics,
  createAiLoadout,
  createStarterLoadout,
  HULL_MODELS,
  sanitizeShipLoadout,
  type LoadoutModuleSpec,
  type ShipLoadout,
} from '../config/shipLoadout';
import { createShipFlag, type ShipFlag } from '../core/FlagGenerator';
import type { CompiledShipMetrics, MountedCannonRuntime } from '../core/ShipBlueprint';
import { DEFAULT_SHIP_STYLE, type ShipStyle } from '../core/ShipStyle';

export interface RuntimeBlock {
  idx: number;
  x: number;
  y: number;
  z: number;
  slot: LoadoutSlotKey | 'core';
  isCore: boolean;
  side?: -1 | 1;
  partId: PartId;
  hp: number;
  maxHp: number;
  alive: boolean;
  hitFlash: number;
  /** 0 = idle, 0..1 = elastic pop-in reconstruction animation when crew rebuilds this module! */
  repairAnim: number;
  /** 0..1 = brief subtle pulse when crew actively mends this intact damaged module */
  repairPulse: number;
}

export interface DestroyedBlockEvent {
  x: number;
  y: number;
  z: number;
  partId: PartId;
  colorHex: string;
  detached: boolean;
}

export interface RepairedBlockEvent {
  x: number;
  y: number;
  z: number;
  partId: PartId;
  colorHex: string;
  rebuilt: boolean;
}

export type AIState = 'patrol' | 'engage' | 'flee';
export type DutchmanPhase = 'none' | 'charging' | 'submerging' | 'dashing' | 'emerging';

export const DUTCHMAN_CONFIG = {
  goldCost: 50,
  goldPerChest: 5,
  chargeDuration: 1.0, // Exact 1 second stop with bubbles rising before diving
  submergeDuration: 0.6,
  dashDuration: 0.72,
  emergeDuration: 0.68,
  cooldownDuration: 11.0,
  dashBaseSpeed: 54,
};

export const BARREL_SKILL_CONFIG = {
  goldCost: 35,
  cooldownDuration: 9.0,
  armDelay: 0.65,
  lifetime: 42.0,
  triggerRadius: 2.5,
  blastRadius: 10.5,
};

export const MORTAR_SKILL_CONFIG = {
  goldCost: 65,
  cooldownDuration: 10.0,
  flightDuration: 2.05,
  staggerInterval: 0.16,
  minRange: 14,
  baseMaxRange: 92,
  baseImpactRadius: 6.8,
};

export const GHOST_MIST_CONFIG = {
  goldCost: 45,
  duration: 4.0,
  cooldownDuration: 14.0,
  speedMultiplier: 1.2,
};

export const GREEK_FIRE_CONFIG = {
  goldCost: 55,
  cooldownDuration: 15.0,
  throwFlightDuration: 0.92,
  minRange: 10,
  baseMaxRange: 72,
  basePoolRadius: 7.2,
  poolDuration: 6.0,
  burnTickInterval: 0.65,
  lingeringBurnDuration: 1.8,
};

let nextShipId = 1;

export const BOT_NAMES = [
  'Barba Negra',
  'Pérola Negra',
  'Kraken',
  'Holandês',
  'Vingança',
  'Tubarão',
  'Tempestade',
  'Corsário',
  'Ciclone',
  'Maré Rubra',
  'Caveira',
  'Albatroz',
  'Tritão',
  'Trovão',
  'Espectro',
  'Saqueador',
  'Fúria Azul',
  'Relâmpago',
  'Maremoto',
  'Vento Norte',
  'Bússola',
  'Âncora',
  'Serpente',
  'Sereia',
];

export class ShipEntity {
  public readonly id: number;
  public isPlayer: boolean;
  public isRemotePlayer = false;
  /** True for remote human captains AND remote host-simulated bots (driven by Hermite interpolation) */
  public isRemoteControlled = false;
  public remoteSessionId: string | null = null;
  public remotePeerHash = 0;
  public netBotId = 0;
  public netNameIdx = 0;
  public name: string;
  public flag: ShipFlag;
  public shipStyle: ShipStyle;
  public faction: FactionId = 'corsairs';
  public loadout: ShipLoadout;
  public loadoutModules: LoadoutModuleSpec[] = [];
  public blueprintVersion = 1;
  public blocks: RuntimeBlock[] = [];
  public metrics!: CompiledShipMetrics;
  public portCannons: MountedCannonRuntime[] = [];
  public starboardCannons: MountedCannonRuntime[] = [];
  public ramDamageBonus = 0;
  public maxHpAtSpawn = 500;
  /** Active crewmates on board (unlocked via Tech Tree & capped by Captain's Helm!) */
  public activeCrew = 2;
  /** Crewmates temporarily knocked overboard by heavy impacts (recovers smoothly — NEVER includes the Captain!) */
  public knockedCrewCount = 0;
  private knockedCrewRecoverTimer = 0;
  public crewRegenPerSec = 4;
  public unlockedTechs: readonly PartId[] | undefined;
  public timeSinceLastHit = 10;
  private crewRegenAccum = 0;
  private crewRebuildAccum = 0;
  private crewHealFxTimer = 0;
  /** Session-earned Gold & Faction XP from combat & round victories */
  public factionXp = 0;

  // Spatial state (XZ simulation plane)
  public x: number;
  public z: number;
  public vx = 0;
  public vz = 0;
  public yaw: number;
  public angularVel = 0;

  // Derived visual orientation & Dead-in-the-Water vertical jet-ski jump physics
  public y = 0;
  public vy = 0;
  public airborne = false;
  public airTime = 0;
  /** Peak clearance (meters above water surface) reached during the current jump */
  public peakAirClearance = 0;
  /** Non-zero on the tick a ship splashes down from a jump (used for crush damage & splash VFX!) */
  public lastFallHeight = 0;
  public lastFallSpeed = 0;
  public jumpId = 0;
  public jumpCooldown = 0;
  public pitch = 0;
  public roll = 0;
  // AAA second-order spring velocities for organic nautical pitch, roll, heave & recoil animations
  public pitchVel = 0;
  public rollVel = 0;
  public heaveDip = 0;
  public heaveDipVel = 0;
  public recoilVel = 0;
  // Previous fixed-tick transform snapshot for glass-smooth AAA render interpolation (60/90/120/144Hz+)
  public prevX: number;
  public prevY = 0;
  public prevZ: number;
  public prevYaw: number;
  public prevPitch = 0;
  public prevRoll = 0;
  public prevScale: number;
  public smoothYardBrace = 0;
  public smoothSailBillow = 0.85;

  // Progression, currency & Grimório skills
  public supplies: number;
  public gold = 0;
  public hasDutchmanSkill = false;
  public hasBarrelSkill = false;
  public hasMortarSkill = false;
  public hasGhostMistSkill = false;
  public hasGreekFireSkill = false;
  public barrelCooldown = 0;
  public mortarCooldown = 0;
  public ghostMistTimer = 0;
  public ghostMistCooldown = 0;
  public greekFireCooldown = 0;
  // Lingering Greek Fire burn status applied to any ship that touches a burning oil patch
  public greekFireBurnTimer = 0;
  public greekFireBurnTick = 0;
  public greekFireBurnDamage = 0;
  public greekFireBurnOwnerId = -1;
  public stats: ShipStats;
  public hp: number;
  public alive = true;
  public sinkProgress = 0; // 0..1 when sinking
  public shipsDefeated = 0;
  /** True when this ship currently holds #1 in the live ranking (Man-o'-War title) */
  public isRankLeader = false;

  // Flying Dutchman skill state machine
  public dutchmanPhase: DutchmanPhase = 'none';
  public dutchmanPhaseTimer = 0;
  public dutchmanCooldown = 0;
  public dutchmanDirYaw = 0;
  public dutchmanDepth = 0; // 0 = surface, >0 = submerged meters
  public dutchmanEmergeTriggered = false;

  // Smooth scale interpolation + punchy growth bounce
  public renderedScale: number;
  public growthBounce = 0;
  public hitFlash = 0;
  public recoilOffset = 0;
  public recoilSide: -1 | 1 = -1;

  // Weapon state (broadside-only cadence + reload)
  /** Active lateral firing side: +1 = Port (left / +X local), -1 = Starboard (right / -X local) */
  public aimSide: -1 | 1 = -1;
  /** Mobile auto-aim cannon yaw pointing directly at nearest enemy ship (null on desktop broadsides) */
  public aimOverrideYaw: number | null = null;
  public ammoInSalvo: number;
  public shotCooldown = 0; // Time until next cadence shot
  public reloadTimer = 0; // > 0 means currently reloading
  public reloadDurationCurrent = 0;

  // Control inputs (written by player InputManager or AISystem)
  public inputThrottle = 0;
  public inputSteer = 0;
  public inputFire = false;
  public inputReload = false;

  // AI bookkeeping
  public aiState: AIState = 'patrol';
  public aiTargetShipId: number | null = null;
  public aiWaypointX = 0;
  public aiWaypointZ = 0;
  public aiTimer = 0;
  /** Cooldown between AI tactical skill casts so battles stay readable and dramatic */
  public aiSkillTimer = 2.5 + Math.random() * 4.0;

  constructor(
    isPlayer: boolean,
    x: number,
    z: number,
    yaw: number,
    initialSupplies: number,
    identity?: {
      name: string;
      flag: ShipFlag;
      shipStyle?: ShipStyle;
      faction?: FactionId;
      loadout?: ShipLoadout;
      unlockedTechs?: readonly PartId[];
    }
  ) {
    this.id = nextShipId++;
    this.isPlayer = isPlayer;
    this.name = identity ? identity.name : isPlayer ? 'Você' : BOT_NAMES[(this.id - 1) % BOT_NAMES.length];
    this.flag = identity ? identity.flag : createShipFlag(this.id, isPlayer);
    this.shipStyle = identity?.shipStyle ? { ...identity.shipStyle } : { ...DEFAULT_SHIP_STYLE };
    this.unlockedTechs = identity?.unlockedTechs;
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.prevX = x;
    this.prevZ = z;
    this.prevYaw = yaw;
    this.supplies = initialSupplies;

    // Pick faction & FreeSample modular loadout (player's customized hull or faction AI warship!)
    const factionList: FactionId[] = ['corsairs', 'imperial', 'cursed'];
    const resolvedFaction: FactionId =
      identity?.loadout?.faction ??
      identity?.faction ??
      (isPlayer ? 'corsairs' : factionList[this.id % factionList.length]);
    this.faction = resolvedFaction;

    const initialTier: 1 | 2 | 3 | 4 =
      initialSupplies >= 35 ? 4 : initialSupplies >= 18 ? 3 : initialSupplies >= 6 ? 2 : 1;
    const rawLoadout =
      identity?.loadout ??
      (isPlayer ? createStarterLoadout(resolvedFaction, 'P') : createAiLoadout(resolvedFaction, initialTier));
    this.loadout = sanitizeShipLoadout(rawLoadout, resolvedFaction);
    this.loadoutModules = buildLoadoutModules(this.loadout);

    // Initialize runtime modules & live compiled stats from FreeSample hull + attachments
    this.stats = this.buildStatsFromMetrics(compileLoadoutMetrics(this.loadout, this.loadoutModules));
    this.hp = this.stats.maxHp;
    this.renderedScale = 1.0;
    this.prevScale = 1.0;
    this.ammoInSalvo = this.stats.shotsPerSalvo;
    this.setLoadout(this.loadout);
  }

  /** Replaces this ship's modular FreeSample Hull + Attachments loadout and resets all modules to 100% HP */
  setLoadout(lo: ShipLoadout): void {
    const clean = sanitizeShipLoadout(lo, lo.faction);
    this.faction = clean.faction;
    this.loadout = clean;
    this.loadoutModules = buildLoadoutModules(clean);
    this.blueprintVersion++;

    this.blocks = this.loadoutModules.map((m) => ({
      idx: m.idx,
      x: m.localX,
      y: m.localY,
      z: m.localZ,
      slot: m.slot,
      isCore: m.isCore,
      side: m.side,
      partId: m.partId,
      hp: m.maxHp,
      maxHp: m.maxHp,
      alive: true,
      hitFlash: 0,
      repairAnim: 0,
      repairPulse: 0,
    }));

    this.recomputeModularStats(true);
    this.ammoInSalvo = this.stats.shotsPerSalvo;
    this.reloadTimer = 0;
    this.crewRegenAccum = 0;
    this.crewRebuildAccum = 0;
    this.crewHealFxTimer = 0;
  }

  private buildStatsFromMetrics(m: CompiledShipMetrics): ShipStats {
    const hull = HULL_MODELS[this.loadout.hullId];
    const fDef = FACTIONS[this.faction];
    const level = Math.max(1, m.powerRating);
    const tier = level >= 12 ? 4 : level >= 7 ? 3 : level >= 4 ? 2 : 1;
    return {
      level,
      tier,
      tierName: `${fDef.name} (${hull?.sizeClass ?? 'P'})`,
      modelType: hull?.baseModel ?? 'Boat',
      visualScale: 1.0,
      effectiveLength: m.effectiveLength,
      effectiveWidth: m.effectiveWidth,
      hullRadius: m.hullRadius,
      hullCircleOffset: m.hullCircleOffset,
      mass: m.mass,
      sailArea: m.sailArea,
      sailScale: 1.0,
      maxHp: this.maxHpAtSpawn > 0 ? this.maxHpAtSpawn : m.maxHp,
      maxSpeed: m.maxSpeed,
      reverseSpeed: m.reverseSpeed,
      acceleration: m.acceleration,
      turnSpeed: m.turnSpeed,
      shotsPerSalvo: m.shotsPerSalvo,
      barrelsPerShot: Math.max(1, m.totalBarrels),
      fireInterval: m.bestFireInterval,
      fireRatePerSec: Number((1 / Math.max(0.08, m.bestFireInterval)).toFixed(1)),
      reloadDuration: m.reloadDuration,
      cannonDamage: m.avgCannonDamage,
      projectileSpeed: m.avgProjectileSpeed,
      projectileRadius: m.maxProjectileRadius,
      projectileRange: m.maxProjectileRange,
      magnetRadius: 4.5 + m.effectiveLength * 0.9,
      lanternCount: 0,
      deckChestCount: 0,
      nextTierSupplies: null,
      prevTierSupplies: 0,
      nextLevelSupplies: 999,
      prevLevelSupplies: 0,
    };
  }

  /** Recomputes real-time ship speed, mass, cannons & skills from currently INTACT mounted modules! */
  recomputeModularStats(resetMaxHp = false): void {
    const liveSpecs = this.loadoutModules.map((m, idx) => ({
      ...m,
      alive: this.blocks[idx] ? this.blocks[idx].alive : true,
    }));
    const m = compileLoadoutMetrics(this.loadout, liveSpecs);
    this.metrics = m;
    this.portCannons = m.portCannons;
    this.starboardCannons = m.starboardCannons;
    this.ramDamageBonus = m.ramDamageBonus;

    let intactHpSum = 0;
    let totalSpawnHp = 0;
    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      totalSpawnHp += b.maxHp;
      if (b.alive) intactHpSum += Math.max(0, b.hp);
    }

    if (resetMaxHp || this.maxHpAtSpawn <= 0) {
      this.maxHpAtSpawn = Math.max(200, totalSpawnHp);
    }

    this.stats = this.buildStatsFromMetrics(m);
    this.stats.maxHp = this.maxHpAtSpawn;
    this.hp = Math.min(this.maxHpAtSpawn, Math.round(intactHpSum));
    this.renderedScale = 1.0;

    // Active Crew Count & Regeneration Rate (capped by mounted intact Captain's Helm + deck accessories!)
    const crewInfo = computeCrewStats(this.unlockedTechs, m.helmPartId);
    this.activeCrew = crewInfo.activeCrew;
    this.crewRegenPerSec = crewInfo.regenPerSec + (m.bonusRegenPerSec ?? 0);

    // Skills are granted strictly by INTACT mounted Helm / skill relic modules!
    this.hasDutchmanSkill = m.skills.dutchman;
    this.hasBarrelSkill = m.skills.barrel;
    this.hasMortarSkill = m.skills.mortar;
    this.hasGhostMistSkill = m.skills.ghost;
    this.hasGreekFireSkill = m.skills.greek;
  }

  /** Helper to transform a module's local offset (meters) into current world coordinates */
  private blockToWorldPos(b: RuntimeBlock): { x: number; y: number; z: number } {
    const sinF = Math.sin(this.yaw);
    const cosF = Math.cos(this.yaw);
    return {
      x: this.x + cosF * b.x + sinF * b.z,
      y: this.y + b.y,
      z: this.z - sinF * b.x + cosF * b.z,
    };
  }

  /**
   * Active Crew Regeneration & Modular Reconstruction:
   * 1. Advances pop-in & pulse repair animations on every module (including remote ships!).
   * 2. While crew > 0, steadily repairs damaged intact modules AND rebuilds destroyed cannons/armor/sails/rams
   *    one by one with elastic pop-in & 3D repair scaffold animation!
   */
  tickCrewRegeneration(dt: number): {
    healed: number;
    repairedBlocks: RepairedBlockEvent[];
    rebuiltAny: boolean;
  } {
    const repairedBlocks: RepairedBlockEvent[] = [];

    // Always advance visual repair animations & recover temporarily knocked-overboard sailors!
    if (this.knockedCrewCount > 0) {
      this.knockedCrewRecoverTimer -= dt;
      if (this.knockedCrewRecoverTimer <= 0) {
        this.knockedCrewCount = Math.max(0, this.knockedCrewCount - 1);
        this.knockedCrewRecoverTimer = this.knockedCrewCount > 0 ? 3.5 : 0;
      }
    }
    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      if (b.repairAnim > 0) {
        b.repairAnim += dt / 0.58;
        if (b.repairAnim >= 1) b.repairAnim = 0;
      }
      if (b.repairPulse > 0) {
        b.repairPulse = Math.max(0, b.repairPulse - dt * 2.2);
      }
    }

    if (!this.alive || this.isRemoteControlled || this.activeCrew <= 0 || this.crewRegenPerSec <= 0) {
      return { healed: 0, repairedBlocks, rebuiltAny: false };
    }

    this.timeSinceLastHit += dt;
    if (this.crewHealFxTimer > 0) {
      this.crewHealFxTimer = Math.max(0, this.crewHealFxTimer - dt);
    }
    const rateMult = this.timeSinceLastHit >= 3.5 ? 1.85 : 1.0;

    // 1. Repair damaged intact modules (priority: Core Helm -> Cannons/Sails -> Armor/Ram/Accessories)
    this.crewRegenAccum += this.crewRegenPerSec * rateMult * dt;
    let totalHealed = 0;
    let healedTarget: RuntimeBlock | null = null;

    if (this.crewRegenAccum >= 1.0) {
      let budget = Math.floor(this.crewRegenAccum);
      this.crewRegenAccum -= budget;

      for (let pass = 0; pass < 3 && budget > 0; pass++) {
        for (let i = 0; i < this.blocks.length && budget > 0; i++) {
          const b = this.blocks[i];
          if (!b.alive || b.hp >= b.maxHp) continue;
          const tierPass = b.isCore ? 0 : b.slot === 'cannons' || b.slot === 'sail' ? 1 : 2;
          if (tierPass !== pass) continue;
          const heal = Math.min(budget, b.maxHp - b.hp);
          b.hp += heal;
          budget -= heal;
          totalHealed += heal;
          if (!healedTarget) healedTarget = b;
        }
      }
    }

    if (totalHealed > 0 && healedTarget) {
      healedTarget.repairPulse = Math.max(healedTarget.repairPulse, 0.72);
      if (this.crewHealFxTimer <= 0) {
        this.crewHealFxTimer = 0.55;
        const wp = this.blockToWorldPos(healedTarget);
        repairedBlocks.push({
          x: wp.x,
          y: wp.y,
          z: wp.z,
          partId: healedTarget.partId,
          colorHex: PARTS_CATALOG[healedTarget.partId]?.color ?? '#8f5c38',
          rebuilt: false,
        });
      }
      let intactSum = 0;
      for (let i = 0; i < this.blocks.length; i++) {
        if (this.blocks[i].alive) intactSum += this.blocks[i].hp;
      }
      this.hp = Math.min(this.maxHpAtSpawn, Math.round(intactSum));
    }

    // 2. Rebuild destroyed non-core modules back onto the FreeSample hull!
    let candidate: RuntimeBlock | null = null;
    let candidatePriority = 99;
    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      if (b.alive || b.isCore) continue;
      const prio =
        b.slot === 'armor'
          ? 0
          : b.slot === 'cannons' || b.slot === 'sail'
            ? 1
            : b.slot === 'ram' || b.slot === 'skill'
              ? 2
              : 3;
      if (prio < candidatePriority) {
        candidatePriority = prio;
        candidate = b;
        if (prio === 0) break;
      }
    }

    let rebuiltAny = false;
    if (candidate) {
      this.crewRebuildAccum += this.crewRegenPerSec * rateMult * 1.15 * dt;
      const rebuildCost = Math.max(32, Math.min(82, Math.round(candidate.maxHp * 0.36)));
      if (this.crewRebuildAccum >= rebuildCost) {
        this.crewRebuildAccum -= rebuildCost;
        candidate.alive = true;
        candidate.hp = Math.max(25, Math.round(candidate.maxHp * 0.65));
        candidate.repairAnim = 0.001;
        candidate.repairPulse = 1.0;
        rebuiltAny = true;

        this.recomputeModularStats(false);
        const wp = this.blockToWorldPos(candidate);
        repairedBlocks.push({
          x: wp.x,
          y: wp.y,
          z: wp.z,
          partId: candidate.partId,
          colorHex: PARTS_CATALOG[candidate.partId]?.color ?? '#8f5c38',
          rebuilt: true,
        });
      }
    } else {
      this.crewRebuildAccum = 0;
    }

    return { healed: totalHealed, repairedBlocks, rebuiltAny };
  }

  /** Number of non-captain crewmates currently standing on deck (excluding sailors knocked overboard by impact) */
  get visibleDeckCrew(): number {
    return Math.max(0, this.activeCrew - this.knockedCrewCount);
  }

  /** Knocks non-captain crewmates overboard on a heavy impact; returns how many sailors were actually thrown! */
  knockCrewOverboard(requested: number): number {
    if (!this.alive || requested <= 0) return 0;
    const available = this.visibleDeckCrew;
    const thrown = Math.min(requested, available);
    if (thrown > 0) {
      this.knockedCrewCount += thrown;
      if (this.knockedCrewRecoverTimer <= 0) {
        this.knockedCrewRecoverTimer = 3.8;
      }
    }
    return thrown;
  }

  /** Returns intact cannons mounted on the requested side (+1 port, -1 starboard) */
  getCannonsForSide(side: -1 | 1): MountedCannonRuntime[] {
    return side === 1 ? this.portCannons : this.starboardCannons;
  }

  /** Returns intact alive blocks count / total blocks count (0..1) */
  get intactRatio(): number {
    if (this.blocks.length === 0) return 1;
    let alive = 0;
    for (let i = 0; i < this.blocks.length; i++) {
      if (this.blocks[i].alive) alive++;
    }
    return alive / this.blocks.length;
  }

  /** Field repair from salvage crates: restores a fraction of HP to damaged intact blocks (NO auto-growth!) */
  applyFieldRepair(healRatio: number): number {
    if (!this.alive) return 0;
    let totalHealed = 0;
    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      if (!b.alive || b.hp >= b.maxHp) continue;
      const gain = Math.min(b.maxHp - b.hp, Math.ceil(b.maxHp * healRatio));
      b.hp += gain;
      totalHealed += gain;
    }
    if (totalHealed > 0) {
      this.recomputeModularStats(false);
    }
    return totalHealed;
  }

  /**
   * True Robocraft / Crossout block-by-block localized damage + BFS structural detachment!
   * Hits the exact closest intact block(s) in world space; when a block breaks, any blocks cut off
   * from the Captain Core at (0,0,0) snap off and burst into debris immediately!
   */
  applyLocalizedDamage(
    worldX: number,
    worldY: number,
    worldZ: number,
    damage: number,
    splashRadius = 1.65
  ): { killed: boolean; destroyed: DestroyedBlockEvent[] } {
    const destroyed: DestroyedBlockEvent[] = [];
    if (!this.alive || damage <= 0 || this.blocks.length === 0) {
      return { killed: false, destroyed };
    }

    // Transform impact point into ship-local meters
    const dxW = worldX - this.x;
    const dzW = worldZ - this.z;
    const cosY = Math.cos(-this.yaw);
    const sinY = Math.sin(-this.yaw);
    const locX = dxW * cosY + dzW * sinY;
    const locZ = -dxW * sinY + dzW * cosY;
    const locY = Math.max(0.4, worldY - this.y);

    // Find closest intact mounted module(s) inside splashRadius
    const effRadius = Math.max(2.2, splashRadius * 1.45);
    const srSq = effRadius * effRadius;
    let closestIdx = -1;
    let closestDistSq = Infinity;
    const splashTargets: Array<{ idx: number; dist: number }> = [];

    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      if (!b.alive) continue;
      const dSq =
        (b.x - locX) * (b.x - locX) +
        (b.y - locY) * (b.y - locY) * 0.42 +
        (b.z - locZ) * (b.z - locZ);
      if (dSq < closestDistSq) {
        closestDistSq = dSq;
        closestIdx = i;
      }
      if (dSq <= srSq) {
        splashTargets.push({ idx: i, dist: Math.sqrt(dSq) });
      }
    }

    if (closestIdx < 0) {
      this.alive = false;
      this.sinkProgress = 0.001;
      return { killed: true, destroyed };
    }

    if (!splashTargets.some((t) => t.idx === closestIdx)) {
      splashTargets.push({ idx: closestIdx, dist: 0 });
    }

    const pushDestroyed = (b: RuntimeBlock, detached: boolean) => {
      const wp = this.blockToWorldPos(b);
      destroyed.push({
        x: wp.x,
        y: wp.y,
        z: wp.z,
        partId: b.partId,
        colorHex: PARTS_CATALOG[b.partId]?.color ?? '#8f5c38',
        detached,
      });
    };

    let coreDestroyed = false;
    let overflowDamage = 0;
    const coreBlock = this.blocks.find((b) => b.isCore) ?? null;

    for (let i = 0; i < splashTargets.length; i++) {
      const t = splashTargets[i];
      const b = this.blocks[t.idx];
      if (!b.alive) continue;
      const falloff =
        t.idx === closestIdx
          ? 1.0
          : Math.max(0.32, 1 - (t.dist / Math.max(1.0, effRadius)) * 0.65);
      const dealt = damage * falloff;
      b.hp -= dealt;
      b.hitFlash = 1.0;
      if (b.hp <= 0) {
        overflowDamage += Math.abs(b.hp) * 0.72;
        b.hp = 0;
        b.alive = false;
        b.repairAnim = 0;
        b.repairPulse = 0;
        if (b.isCore) coreDestroyed = true;
        pushDestroyed(b, false);
      }
    }

    // Hull hits also transfer a portion of structural impact shock into the Core Captain's Helm so battles always progress decisively!
    if (coreBlock && coreBlock.alive && !coreDestroyed) {
      const coreHitDirectly = splashTargets.some((t) => this.blocks[t.idx].isCore);
      const structuralBleed = (coreHitDirectly ? 0 : damage * 0.34) + overflowDamage;
      if (structuralBleed > 0) {
        coreBlock.hp -= structuralBleed;
        coreBlock.hitFlash = 1.0;
        if (coreBlock.hp <= 0) {
          coreBlock.hp = 0;
          coreBlock.alive = false;
          coreBlock.repairAnim = 0;
          coreBlock.repairPulse = 0;
          coreDestroyed = true;
          pushDestroyed(coreBlock, false);
        }
      }
    }

    this.hitFlash = 1.0;
    this.timeSinceLastHit = 0;

    const coreAlive = !coreDestroyed && coreBlock !== null && coreBlock.alive;
    if (!coreAlive) {
      // Captain's Helm destroyed -> shatter all remaining mounted modules into thrown 3D debris!
      for (let i = 0; i < this.blocks.length; i++) {
        const b = this.blocks[i];
        if (!b.alive) continue;
        b.alive = false;
        b.hp = 0;
        b.repairAnim = 0;
        b.repairPulse = 0;
        pushDestroyed(b, true);
      }
    }

    this.recomputeModularStats(false);

    const sunk = !coreAlive;
    if (sunk) {
      this.hp = 0;
      this.alive = false;
      this.sinkProgress = 0.001;
    }

    return { killed: sunk, destroyed };
  }

  /** Returns indices of currently destroyed blocks for lightweight network visual synchronization */
  getDeadBlockIndices(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.blocks.length; i++) {
      if (!this.blocks[i].alive) out.push(i);
    }
    return out;
  }

  /** Applies destroyed & crew-rebuilt block indices received from a remote ship and returns VFX events! */
  syncDeadBlockIndices(
    deadIndices: readonly number[]
  ): { broken: DestroyedBlockEvent[]; rebuilt: RepairedBlockEvent[] } {
    const broken: DestroyedBlockEvent[] = [];
    const rebuilt: RepairedBlockEvent[] = [];
    const deadSet = new Set(deadIndices);
    let hitChanged = false;
    let rebuildChanged = false;

    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      if (b.alive && deadSet.has(i)) {
        b.alive = false;
        b.hp = 0;
        b.repairAnim = 0;
        hitChanged = true;
        const wp = this.blockToWorldPos(b);
        broken.push({
          x: wp.x,
          y: wp.y,
          z: wp.z,
          partId: b.partId,
          colorHex: PARTS_CATALOG[b.partId]?.color ?? '#8f5c38',
          detached: false,
        });
      } else if (!b.alive && !deadSet.has(i)) {
        b.alive = true;
        b.hp = Math.max(20, Math.round(b.maxHp * 0.65));
        b.repairAnim = 0.001;
        b.repairPulse = 1.0;
        rebuildChanged = true;
        const wp = this.blockToWorldPos(b);
        rebuilt.push({
          x: wp.x,
          y: wp.y,
          z: wp.z,
          partId: b.partId,
          colorHex: PARTS_CATALOG[b.partId]?.color ?? '#8f5c38',
          rebuilt: true,
        });
      }
    }
    if (hitChanged || rebuildChanged) {
      if (hitChanged) this.hitFlash = 1.0;
      this.recomputeModularStats(false);
    }
    return { broken, rebuilt };
  }

  /** Snapshots current transform before a fixed simulation step so ShipRenderer & Camera interpolate at full Hz! */
  snapshotPrevTransform(): void {
    this.prevX = this.x;
    this.prevY = this.y;
    this.prevZ = this.z;
    this.prevYaw = this.yaw;
    this.prevPitch = this.pitch;
    this.prevRoll = this.roll;
    this.prevScale = this.renderedScale;
  }

  get isReloading(): boolean {
    return this.reloadTimer > 0;
  }

  get reloadProgress(): number {
    if (this.reloadTimer <= 0 || this.reloadDurationCurrent <= 0) return 1;
    return 1 - this.reloadTimer / this.reloadDurationCurrent;
  }

  get isDutchmanActive(): boolean {
    return this.dutchmanPhase !== 'none';
  }

  /** Ship is completely immune during the entire Dutchman sequence (charge -> dive -> dash -> emerge) */
  get isDutchmanImmune(): boolean {
    return this.dutchmanPhase !== 'none';
  }

  /** Ship is deep underwater and can pass directly underneath enemy hulls */
  get isUnderwater(): boolean {
    return this.dutchmanPhase === 'submerging' || this.dutchmanPhase === 'dashing';
  }

  get isGhostMistActive(): boolean {
    return this.ghostMistTimer > 0;
  }

  /** Complete untargetable immunity during either Flying Dutchman or Phantom Mist */
  get isUntouchable(): boolean {
    return this.isDutchmanImmune || this.isGhostMistActive;
  }

  /** Ship phases harmlessly through other ship hulls while underwater or transformed into mist */
  get canPhaseThroughShips(): boolean {
    return this.isUnderwater || this.isGhostMistActive;
  }

  get dutchmanReady(): boolean {
    return (
      this.hasDutchmanSkill &&
      this.alive &&
      this.dutchmanPhase === 'none' &&
      !this.isGhostMistActive &&
      this.dutchmanCooldown <= 0
    );
  }

  get dutchmanCooldownProgress(): number {
    if (this.dutchmanCooldown <= 0) return 1;
    return 1 - this.dutchmanCooldown / DUTCHMAN_CONFIG.cooldownDuration;
  }

  get barrelReady(): boolean {
    return this.hasBarrelSkill && this.alive && !this.isUnderwater && this.barrelCooldown <= 0;
  }

  get barrelCooldownProgress(): number {
    if (this.barrelCooldown <= 0) return 1;
    return 1 - this.barrelCooldown / BARREL_SKILL_CONFIG.cooldownDuration;
  }

  get mortarReady(): boolean {
    return (
      this.hasMortarSkill &&
      this.alive &&
      !this.isDutchmanActive &&
      !this.isGhostMistActive &&
      this.mortarCooldown <= 0
    );
  }

  get mortarCooldownProgress(): number {
    if (this.mortarCooldown <= 0) return 1;
    return 1 - this.mortarCooldown / MORTAR_SKILL_CONFIG.cooldownDuration;
  }

  get ghostMistReady(): boolean {
    return (
      this.hasGhostMistSkill &&
      this.alive &&
      !this.isDutchmanActive &&
      !this.isGhostMistActive &&
      this.ghostMistCooldown <= 0
    );
  }

  get ghostMistCooldownProgress(): number {
    if (this.ghostMistCooldown <= 0) return 1;
    return 1 - this.ghostMistCooldown / GHOST_MIST_CONFIG.cooldownDuration;
  }

  triggerGhostMist(): boolean {
    if (!this.ghostMistReady) return false;
    this.ghostMistTimer = GHOST_MIST_CONFIG.duration;
    // Turning into ethereal mist extinguishes lingering Greek Fire too
    this.greekFireBurnTimer = 0;
    return true;
  }

  get greekFireReady(): boolean {
    return (
      this.hasGreekFireSkill &&
      this.alive &&
      !this.isDutchmanActive &&
      !this.isGhostMistActive &&
      this.greekFireCooldown <= 0
    );
  }

  get greekFireCooldownProgress(): number {
    if (this.greekFireCooldown <= 0) return 1;
    return 1 - this.greekFireCooldown / GREEK_FIRE_CONFIG.cooldownDuration;
  }

  triggerDutchman(dirYaw: number): boolean {
    if (!this.dutchmanReady) return false;
    this.dutchmanPhase = 'charging';
    this.dutchmanPhaseTimer = 0;
    this.dutchmanDirYaw = dirYaw;
    this.dutchmanDepth = 0;
    this.dutchmanEmergeTriggered = false;
    return true;
  }

  setNetworkIdentity(name: string, nameIdx: number): void {
    this.name = name;
    this.netNameIdx = nameIdx;
    this.flag = createShipFlag(nameIdx + 2, false);
  }

  applyCustomization(name: string, flag: ShipFlag, shipStyle: ShipStyle): void {
    this.name = name;
    this.flag = { ...flag };
    this.shipStyle = { ...shipStyle };
  }

  syncSuppliesFromNetwork(newSupplies: number): void {
    this.supplies = Math.max(0, newSupplies);
  }

  /** Legacy shim: salvage crates now award Gold + Faction XP + field repair (NO auto-growth!) */
  addSupplies(
    amount: number,
    healRatio: number
  ): {
    levelUp: boolean;
    newLevel: number;
    tierUp: boolean;
    newTier: number;
    tierName: string;
  } {
    this.supplies += amount;
    this.applyFieldRepair(healRatio);
    return {
      levelUp: false,
      newLevel: this.stats.level,
      tierUp: false,
      newTier: this.stats.tier,
      tierName: this.stats.tierName,
    };
  }

  applyDamage(amount: number): boolean {
    if (!this.alive || amount <= 0) return false;
    // Spread non-localized damage (Greek Fire / Whirlpool) onto intact blocks
    const res = this.applyLocalizedDamage(this.x, this.y + 1.0, this.z, amount, 3.2);
    return res.killed;
  }

  getForward(): { x: number; z: number } {
    return { x: Math.sin(this.yaw), z: Math.cos(this.yaw) };
  }

  /** World-space unit vector pointing outward from the active broadside (+1 port, -1 starboard) */
  getBroadsideDir(side: -1 | 1 = this.aimSide): { x: number; z: number; yaw: number } {
    const broadsideYaw = this.yaw + side * (Math.PI / 2);
    return {
      x: Math.sin(broadsideYaw),
      z: Math.cos(broadsideYaw),
      yaw: broadsideYaw,
    };
  }

  getHullCircles(): Array<{ x: number; z: number; r: number }> {
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const off = this.stats.hullCircleOffset;
    const r = this.stats.hullRadius;
    if (this.stats.modelType === 'Rowboat') {
      return [
        { x: this.x + fx * off * 0.85, z: this.z + fz * off * 0.85, r: r * 0.92 },
        { x: this.x - fx * off * 0.85, z: this.z - fz * off * 0.85, r: r * 0.92 },
      ];
    }
    return [
      { x: this.x + fx * off, z: this.z + fz * off, r: r * 0.85 },
      { x: this.x, z: this.z, r },
      { x: this.x - fx * off, z: this.z - fz * off, r: r * 0.95 },
    ];
  }
}
