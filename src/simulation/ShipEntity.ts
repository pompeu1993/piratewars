import { computeShipStats, type ShipStats } from '../config/balance';
import { createShipFlag, type ShipFlag } from '../core/FlagGenerator';
import { DEFAULT_SHIP_STYLE, type ShipStyle } from '../core/ShipStyle';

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
  cooldownDuration: 11.0,
  throwFlightDuration: 0.88,
  minRange: 10,
  baseMaxRange: 78,
  basePoolRadius: 10.5,
  poolDuration: 9.5,
  burnTickInterval: 0.45,
  lingeringBurnDuration: 3.2,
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

  constructor(
    isPlayer: boolean,
    x: number,
    z: number,
    yaw: number,
    initialSupplies: number,
    identity?: { name: string; flag: ShipFlag; shipStyle?: ShipStyle }
  ) {
    this.id = nextShipId++;
    this.isPlayer = isPlayer;
    this.name = identity ? identity.name : isPlayer ? 'Você' : BOT_NAMES[(this.id - 1) % BOT_NAMES.length];
    this.flag = identity ? identity.flag : createShipFlag(this.id, isPlayer);
    this.shipStyle = identity?.shipStyle ? { ...identity.shipStyle } : { ...DEFAULT_SHIP_STYLE };
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.prevX = x;
    this.prevZ = z;
    this.prevYaw = yaw;
    this.supplies = initialSupplies;
    this.stats = computeShipStats(initialSupplies);
    this.hp = this.stats.maxHp;
    this.renderedScale = this.stats.visualScale;
    this.prevScale = this.renderedScale;
    this.ammoInSalvo = this.stats.shotsPerSalvo;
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
    const prevTier = this.stats.tier;
    const prevSupplies = this.supplies;
    this.supplies = Math.max(0, newSupplies);
    this.stats = computeShipStats(this.supplies);
    if (this.supplies > prevSupplies) {
      this.growthBounce = Math.max(this.growthBounce, 0.85);
    }
    if (this.stats.tier > prevTier) {
      this.renderedScale = this.stats.visualScale * 0.85;
      this.growthBounce = 1.35;
    }
  }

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
    const prevTier = this.stats.tier;
    const prevLevel = this.stats.level;
    const prevMaxHp = this.stats.maxHp;

    this.supplies += amount;
    this.stats = computeShipStats(this.supplies);

    const hpBonus = Math.max(0, this.stats.maxHp - prevMaxHp);
    const heal = this.stats.maxHp * healRatio + hpBonus;
    this.hp = Math.min(this.stats.maxHp, this.hp + heal);
    this.growthBounce = 1.0;

    const levelUp = this.stats.level > prevLevel;
    const tierUp = this.stats.tier > prevTier;

    if (levelUp) {
      // Reward level-up by immediately adding the newly unlocked ammo capacity
      const bonusShots = this.stats.shotsPerSalvo - this.ammoInSalvo;
      if (!this.isReloading && bonusShots > 0) {
        this.ammoInSalvo = Math.min(this.stats.shotsPerSalvo, this.ammoInSalvo + 1);
      }
      this.growthBounce = Math.max(this.growthBounce, 1.25);
    }

    if (tierUp) {
      // Snap rendered scale cleanly on Rowboat -> Boat transition so there's no giant/tiny pop
      this.renderedScale = this.stats.visualScale * 0.85;
      this.growthBounce = 1.5;
      this.ammoInSalvo = this.stats.shotsPerSalvo;
      this.reloadTimer = 0;
    }

    return {
      levelUp,
      newLevel: this.stats.level,
      tierUp,
      newTier: this.stats.tier,
      tierName: this.stats.tierName,
    };
  }

  applyDamage(amount: number): boolean {
    if (!this.alive || amount <= 0) return false;
    this.hp = Math.max(0, this.hp - amount);
    this.hitFlash = 1.0;
    if (this.hp <= 0) {
      this.alive = false;
      this.sinkProgress = 0.001;
      return true;
    }
    return false;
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
