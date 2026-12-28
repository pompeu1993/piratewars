export type FactionId = 'corsairs' | 'imperial' | 'cursed';

export type PartCategory = 'core' | 'hull' | 'sail' | 'weapon' | 'special' | 'crew' | 'accessory';

export type LoadoutSlotKey = 'cannons' | 'ram' | 'sail' | 'armor' | 'helm' | 'skill' | 'accessory';

export type SkillModuleKey = 'dutchman' | 'barrel' | 'mortar' | 'ghost' | 'greek';

export type PartId =
  // Shared Tier 1 Starter parts
  | 'core_helm'
  | 'hull_wood'
  | 'prow_wood'
  | 'sail_basic'
  | 'cannon_light'
  | 'acc_lanterns'
  // Crew Roster Tech Upgrades (unlocked according to Captain's Helm -> ship repair & reconstruction!)
  | 'crew_deckhands'
  | 'crew_carpenters'
  | 'crew_shipwrights'
  | 'crew_masters'
  // Faction Captain Helms
  | 'helm_corsair_raider'
  | 'helm_corsair_tempest'
  | 'helm_corsair_sovereign'
  | 'helm_imperial_guard'
  | 'helm_imperial_admiral'
  | 'helm_imperial_dreadnought'
  | 'helm_cursed_wraith'
  | 'helm_cursed_alchemist'
  | 'helm_cursed_abyss'
  // Corsairs Tech Tree
  | 'hull_light'
  | 'sail_corsair'
  | 'cannon_swivel'
  | 'rudder_turbo'
  | 'sail_grand_corsair'
  | 'cannon_twin'
  | 'cannon_volley'
  // Imperial Armada Tech Tree
  | 'hull_oak'
  | 'armor_iron'
  | 'sail_royal'
  | 'cannon_heavy'
  | 'hull_citadel'
  | 'cannon_imperial_twin'
  | 'sail_galleon'
  | 'cannon_colossus'
  // Cursed Fleet Tech Tree
  | 'hull_cursed'
  | 'ram_iron'
  | 'ram_spike'
  | 'sail_tattered'
  | 'cannon_cursed'
  | 'ram_leviathan'
  | 'sail_abyssal'
  | 'cannon_hellfire'
  // Pre-built FreeSample Deck Accessories
  | 'acc_oars'
  | 'acc_treasure'
  // Permanent Hull Class Upgrades (P -> M -> G: NOT freely selectable!)
  | 'hull_class_m'
  | 'hull_class_g'
  // Equipable Skill Relics
  | 'skill_barrel'
  | 'skill_mortar'
  | 'skill_ghost'
  | 'skill_greek'
  | 'skill_dutchman';

export interface CannonBlockSpec {
  damage: number;
  barrels: number;
  fireInterval: number;
  projectileRadius: number;
  projectileSpeed: number;
  range: number;
  ammoBonus: number;
}

export interface PartSpec {
  id: PartId;
  name: string;
  shortDesc: string;
  category: PartCategory;
  tier: 1 | 2 | 3 | 4;
  hp: number;
  mass: number;
  cpu: number;
  color: string;
  accentColor: string;
  icon: string;
  directional?: boolean;
  maxPerShip?: number;
  sailArea?: number;
  turnBonus?: number;
  accelBonus?: number;
  ramDamageBonus?: number;
  cannon?: CannonBlockSpec;
  skill?: SkillModuleKey;
  /** True for all Captain's Helm cores (3-block footprint, max 1 per ship; defines CPU, crew cap & skills!) */
  isHelm?: boolean;
  /** Maximum ship CPU budget provided by this Captain's Helm */
  cpuCapacity?: number;
  /** Maximum active crew members allowed by this Captain's Helm */
  crewCapacity?: number;
  /** Faction skill(s) granted automatically while this Helm is mounted intact */
  grantedSkills?: SkillModuleKey[];
  /** True for passive Crew Roster tech nodes (not placed as blocks; boosts crew count & HP/s repair!) */
  isCrewTech?: boolean;
  /** Permanent Hull Class upgrade tier ('M' or 'G') — cannot be freely selected, only upgraded! */
  isHullUpgrade?: 'M' | 'G';
  /** Total crew roster unlocked by this crew tech tier */
  crewProvided?: number;
  /** Passive hull/block repair rate (HP/s) granted at this crew tier */
  regenPerSec?: number;
}

export interface FactionTechNode {
  partId: PartId;
  tier: 1 | 2 | 3 | 4;
  lane: 0 | 1 | 2 | 3 | 4; // 0=Casco, 1=Velas, 2=Armas, 3=Lemes (CPU & Skills), 4=Tripulação (Regeneração)
  requires: PartId[];
  unlockGold: number;
  unlockXp: number;
}

export interface FactionDefinition {
  id: FactionId;
  name: string;
  motto: string;
  description: string;
  badgeIcon: string;
  primaryColor: string;
  accentColor: string;
  defaultHullTint: string;
  defaultSailColor: string;
  defaultSailStripe: string;
  /** Subtle passive faction flavor bonuses */
  speedMult: number;
  hpMult: number;
  ramMult: number;
  fireRateMult: number;
  techTree: FactionTechNode[];
}

export const STARTER_PART_IDS: readonly PartId[] = [
  'core_helm',
  'hull_wood',
  'prow_wood',
  'sail_basic',
  'cannon_light',
  'crew_deckhands',
  'acc_lanterns',
];

export const PARTS_CATALOG: Record<PartId, PartSpec> = {
  // ---- CREW ROSTER TECH UPGRADES (Active Ship Regeneration, capped by Captain's Helm!) ----
  crew_deckhands: {
    id: 'crew_deckhands',
    name: 'Marujos de Convés',
    shortDesc: '2 tripulantes a bordo consertando blocos danificados (+4 HP/s).',
    category: 'crew',
    tier: 1,
    hp: 0,
    mass: 0,
    cpu: 0,
    color: '#38bdf8',
    accentColor: '#7dd3fc',
    icon: '👥',
    isCrewTech: true,
    crewProvided: 2,
    regenPerSec: 4,
  },
  crew_carpenters: {
    id: 'crew_carpenters',
    name: 'Carpinteiros Navais',
    shortDesc: 'Expande para 4 tripulantes (requer Leme T2) com reparo rápido (+10 HP/s).',
    category: 'crew',
    tier: 2,
    hp: 0,
    mass: 0,
    cpu: 0,
    color: '#34d399',
    accentColor: '#6ee7b7',
    icon: '🔨',
    isCrewTech: true,
    crewProvided: 4,
    regenPerSec: 10,
  },
  crew_shipwrights: {
    id: 'crew_shipwrights',
    name: 'Mestres de Reparo',
    shortDesc: 'Expande para 7 tripulantes (requer Leme T3) com forte regeneração (+18 HP/s).',
    category: 'crew',
    tier: 3,
    hp: 0,
    mass: 0,
    cpu: 0,
    color: '#f59e0b',
    accentColor: '#fde047',
    icon: '🛠️',
    isCrewTech: true,
    crewProvided: 7,
    regenPerSec: 18,
  },
  crew_masters: {
    id: 'crew_masters',
    name: 'Tripulação de Elite',
    shortDesc: 'Máximo de 10 tripulantes (requer Leme T4) regenerando o casco sem parar (+28 HP/s)!',
    category: 'crew',
    tier: 4,
    hp: 0,
    mass: 0,
    cpu: 0,
    color: '#a855f7',
    accentColor: '#e9d5ff',
    icon: '⚓',
    isCrewTech: true,
    crewProvided: 10,
    regenPerSec: 28,
  },

  // ---- TIER 1 STARTER & FACTION CAPTAIN HELMS (3-Block Command Deck: CPU, Crew Cap & Skills!) ----
  core_helm: {
    id: 'core_helm',
    name: 'Leme de Madeira',
    shortDesc: 'Ponte de 3 blocos com o Capitão apoiado (145 CPU · 2 tripulantes). Se destruído ou perder sua base, o navio se despedaça!',
    category: 'core',
    tier: 1,
    hp: 260,
    mass: 2.2,
    cpu: 0,
    cpuCapacity: 145,
    crewCapacity: 2,
    isHelm: true,
    color: '#8c5a32',
    accentColor: '#ffd54f',
    icon: '☸',
    directional: true,
    maxPerShip: 1,
  },
  helm_corsair_raider: {
    id: 'helm_corsair_raider',
    name: 'Leme Saqueador',
    shortDesc: 'Leme Corsário (3 blocos): 245 CPU · 4 trip. + Barris de Bombas (Tecla 2)!',
    category: 'core',
    tier: 2,
    hp: 340,
    mass: 2.3,
    cpu: 0,
    cpuCapacity: 245,
    crewCapacity: 4,
    isHelm: true,
    grantedSkills: ['barrel'],
    accelBonus: 0.45,
    turnBonus: 0.1,
    color: '#9e5c34',
    accentColor: '#00e5c3',
    icon: '☸',
    directional: true,
    maxPerShip: 1,
  },
  helm_corsair_tempest: {
    id: 'helm_corsair_tempest',
    name: 'Leme da Tempestade',
    shortDesc: 'Leme avançado Corsário (3 blocos): 390 CPU · 7 trip. + Barris e Holandês Voador!',
    category: 'core',
    tier: 3,
    hp: 440,
    mass: 2.6,
    cpu: 0,
    cpuCapacity: 390,
    crewCapacity: 7,
    isHelm: true,
    grantedSkills: ['barrel', 'dutchman'],
    accelBonus: 0.9,
    turnBonus: 0.16,
    color: '#0f766e',
    accentColor: '#ffd54f',
    icon: '⚓',
    directional: true,
    maxPerShip: 1,
  },
  helm_corsair_sovereign: {
    id: 'helm_corsair_sovereign',
    name: 'Leme Soberano',
    shortDesc: 'Leme ápice Corsário (3 blocos): 580 CPU · 10 trip. + Barris e Holandês Voador!',
    category: 'core',
    tier: 4,
    hp: 580,
    mass: 2.9,
    cpu: 0,
    cpuCapacity: 580,
    crewCapacity: 10,
    isHelm: true,
    grantedSkills: ['barrel', 'dutchman'],
    accelBonus: 1.6,
    turnBonus: 0.24,
    color: '#b45309',
    accentColor: '#2dd4bf',
    icon: '👑',
    directional: true,
    maxPerShip: 1,
  },
  helm_imperial_guard: {
    id: 'helm_imperial_guard',
    name: 'Leme Guarda Real',
    shortDesc: 'Leme blindado Imperial (3 blocos): 260 CPU · 4 trip. + Barris de Bombas!',
    category: 'core',
    tier: 2,
    hp: 420,
    mass: 3.0,
    cpu: 0,
    cpuCapacity: 260,
    crewCapacity: 4,
    isHelm: true,
    grantedSkills: ['barrel'],
    color: '#475569',
    accentColor: '#60a5fa',
    icon: '☸',
    directional: true,
    maxPerShip: 1,
  },
  helm_imperial_admiral: {
    id: 'helm_imperial_admiral',
    name: 'Leme do Almirante',
    shortDesc: 'Ponte blindada Imperial (3 blocos): 430 CPU · 7 trip. + Barris e Morteiros!',
    category: 'core',
    tier: 3,
    hp: 580,
    mass: 3.6,
    cpu: 0,
    cpuCapacity: 430,
    crewCapacity: 7,
    isHelm: true,
    grantedSkills: ['barrel', 'mortar'],
    color: '#1e3a5f',
    accentColor: '#f59e0b',
    icon: '⚜️',
    directional: true,
    maxPerShip: 1,
  },
  helm_imperial_dreadnought: {
    id: 'helm_imperial_dreadnought',
    name: 'Leme Encouraçado',
    shortDesc: 'Cidadela suprema Imperial (3 blocos): 640 CPU · 10 trip. + Barris e Morteiros!',
    category: 'core',
    tier: 4,
    hp: 760,
    mass: 4.3,
    cpu: 0,
    cpuCapacity: 640,
    crewCapacity: 10,
    isHelm: true,
    grantedSkills: ['barrel', 'mortar'],
    color: '#1e293b',
    accentColor: '#fbbf24',
    icon: '🏰',
    directional: true,
    maxPerShip: 1,
  },
  helm_cursed_wraith: {
    id: 'helm_cursed_wraith',
    name: 'Leme Espectral',
    shortDesc: 'Leme assombrado (3 blocos): 250 CPU · 4 trip. + Névoa Fantasma (Tecla 4)!',
    category: 'core',
    tier: 2,
    hp: 360,
    mass: 2.3,
    cpu: 0,
    cpuCapacity: 250,
    crewCapacity: 4,
    isHelm: true,
    grantedSkills: ['ghost'],
    color: '#1f2937',
    accentColor: '#34d399',
    icon: '☸',
    directional: true,
    maxPerShip: 1,
  },
  helm_cursed_alchemist: {
    id: 'helm_cursed_alchemist',
    name: 'Leme Fogo Abissal',
    shortDesc: 'Leme alquímico (3 blocos): 410 CPU · 7 trip. + Névoa Fantasma e Fogo Grego!',
    category: 'core',
    tier: 3,
    hp: 490,
    mass: 2.7,
    cpu: 0,
    cpuCapacity: 410,
    crewCapacity: 7,
    isHelm: true,
    grantedSkills: ['ghost', 'greek'],
    color: '#1e1b4b',
    accentColor: '#22c55e',
    icon: '☠️',
    directional: true,
    maxPerShip: 1,
  },
  helm_cursed_abyss: {
    id: 'helm_cursed_abyss',
    name: 'Leme do Holandês',
    shortDesc: 'Leme lendário abissal (3 blocos): 610 CPU · 10 trip. + Névoa, Fogo Grego e Holandês!',
    category: 'core',
    tier: 4,
    hp: 650,
    mass: 3.1,
    cpu: 0,
    cpuCapacity: 610,
    crewCapacity: 10,
    isHelm: true,
    grantedSkills: ['ghost', 'greek', 'dutchman'],
    color: '#0f172a',
    accentColor: '#c084fc',
    icon: '🌊',
    directional: true,
    maxPerShip: 1,
  },
  hull_wood: {
    id: 'hull_wood',
    name: 'Casco de Madeira',
    shortDesc: 'Bloco estrutural leve para montar e ampliar o casco.',
    category: 'hull',
    tier: 1,
    hp: 95,
    mass: 0.9,
    cpu: 3,
    color: '#8f5c38',
    accentColor: '#5c3820',
    icon: '🪵',
  },
  prow_wood: {
    id: 'prow_wood',
    name: 'Proa de Madeira',
    shortDesc: 'Cunha hidrodinâmica que corta as ondas e melhora a velocidade.',
    category: 'hull',
    tier: 1,
    hp: 105,
    mass: 0.75,
    cpu: 4,
    color: '#9c6640',
    accentColor: '#d9a441',
    icon: '◣',
    directional: true,
    accelBonus: 0.45,
  },
  sail_basic: {
    id: 'sail_basic',
    name: 'Vela Quadrada',
    shortDesc: 'Mastro básico de lona. Mais velas aumentam sua velocidade máxima.',
    category: 'sail',
    tier: 1,
    hp: 80,
    mass: 0.55,
    cpu: 10,
    color: '#f3e9d4',
    accentColor: '#8d5524',
    icon: '⛵',
    maxPerShip: 6,
    sailArea: 14,
    turnBonus: 0.08,
  },
  cannon_light: {
    id: 'cannon_light',
    name: 'Canhão Leve',
    shortDesc: 'Dispara pelo lado em que for montado no casco.',
    category: 'weapon',
    tier: 1,
    hp: 85,
    mass: 0.7,
    cpu: 11,
    color: '#374151',
    accentColor: '#d97706',
    icon: '💣',
    directional: true,
    maxPerShip: 12,
    cannon: {
      damage: 22,
      barrels: 1,
      fireInterval: 0.34,
      projectileRadius: 0.28,
      projectileSpeed: 40,
      range: 52,
      ammoBonus: 1,
    },
  },

  // ---- CORSAIRS TECH TREE ----
  hull_light: {
    id: 'hull_light',
    name: 'Casco Corsário Leve',
    shortDesc: 'Madeira de balsa reforçada: ultra leve para saltos altos e aceleração.',
    category: 'hull',
    tier: 2,
    hp: 115,
    mass: 0.55,
    cpu: 4,
    color: '#b57b4a',
    accentColor: '#00e5c3',
    icon: '🪶',
    accelBonus: 0.35,
  },
  sail_corsair: {
    id: 'sail_corsair',
    name: 'Vela Latina Veloz',
    shortDesc: 'Vela triangular ágil que turbina velocidade e curvas fechadas.',
    category: 'sail',
    tier: 2,
    hp: 95,
    mass: 0.5,
    cpu: 15,
    color: '#f5efe2',
    accentColor: '#00e5c3',
    icon: '🌬️',
    maxPerShip: 6,
    sailArea: 26,
    turnBonus: 0.22,
    accelBonus: 0.65,
  },
  cannon_swivel: {
    id: 'cannon_swivel',
    name: 'Canhão Giratório Rápido',
    shortDesc: 'Alta cadência de tiro com recarga ágil para duelos em movimento.',
    category: 'weapon',
    tier: 2,
    hp: 95,
    mass: 0.65,
    cpu: 15,
    color: '#475569',
    accentColor: '#38bdf8',
    icon: '⚡',
    directional: true,
    maxPerShip: 12,
    cannon: {
      damage: 20,
      barrels: 1,
      fireInterval: 0.2,
      projectileRadius: 0.26,
      projectileSpeed: 48,
      range: 58,
      ammoBonus: 2,
    },
  },
  rudder_turbo: {
    id: 'rudder_turbo',
    name: 'Leme de Alísios',
    shortDesc: 'Estabilizador de popa que dispara aceleração e manobrabilidade.',
    category: 'sail',
    tier: 3,
    hp: 120,
    mass: 0.6,
    cpu: 14,
    color: '#0f766e',
    accentColor: '#5eead4',
    icon: '🌀',
    maxPerShip: 3,
    sailArea: 8,
    turnBonus: 0.42,
    accelBonus: 2.2,
  },
  sail_grand_corsair: {
    id: 'sail_grand_corsair',
    name: 'Mastro Clipper Duplo',
    shortDesc: 'Mastro alto com duas velas largas para velocidade máxima extrema.',
    category: 'sail',
    tier: 3,
    hp: 135,
    mass: 0.85,
    cpu: 24,
    color: '#fff8ea',
    accentColor: '#fbbf24',
    icon: '⛵',
    maxPerShip: 6,
    sailArea: 46,
    turnBonus: 0.18,
    accelBonus: 0.9,
  },
  cannon_twin: {
    id: 'cannon_twin',
    name: 'Canhão Duplo Corsário',
    shortDesc: 'Dispara 2 balas rápidas simultâneas por tiro lateral.',
    category: 'weapon',
    tier: 3,
    hp: 125,
    mass: 1.0,
    cpu: 22,
    color: '#334155',
    accentColor: '#f59e0b',
    icon: '💥',
    directional: true,
    maxPerShip: 10,
    cannon: {
      damage: 34,
      barrels: 2,
      fireInterval: 0.24,
      projectileRadius: 0.34,
      projectileSpeed: 47,
      range: 62,
      ammoBonus: 2,
    },
  },
  cannon_volley: {
    id: 'cannon_volley',
    name: 'Bateria de Rajada Tripla',
    shortDesc: 'Canhão ápice dos Corsários: 3 canos de disparo frenético!',
    category: 'weapon',
    tier: 4,
    hp: 155,
    mass: 1.35,
    cpu: 32,
    color: '#1e293b',
    accentColor: '#2dd4bf',
    icon: '🔥',
    directional: true,
    maxPerShip: 8,
    cannon: {
      damage: 52,
      barrels: 3,
      fireInterval: 0.2,
      projectileRadius: 0.38,
      projectileSpeed: 52,
      range: 68,
      ammoBonus: 3,
    },
  },

  // ---- IMPERIAL ARMADA TECH TREE ----
  hull_oak: {
    id: 'hull_oak',
    name: 'Casco de Carvalho Real',
    shortDesc: 'Madeira nobre espessa com quase o dobro de resistência.',
    category: 'hull',
    tier: 2,
    hp: 180,
    mass: 1.35,
    cpu: 5,
    color: '#6b4226',
    accentColor: '#eab308',
    icon: '🛡️',
  },
  armor_iron: {
    id: 'armor_iron',
    name: 'Blindagem de Ferro',
    shortDesc: 'Placas rebitadas de aço naval que absorvem salvas inteiras.',
    category: 'hull',
    tier: 2,
    hp: 280,
    mass: 2.1,
    cpu: 8,
    color: '#4b5563',
    accentColor: '#93c5fd',
    icon: '🔩',
  },
  sail_royal: {
    id: 'sail_royal',
    name: 'Vela Real de Batalha',
    shortDesc: 'Mastro reforçado que empurra cascos blindados com firmeza.',
    category: 'sail',
    tier: 2,
    hp: 150,
    mass: 0.9,
    cpu: 16,
    color: '#f8fafc',
    accentColor: '#1d4ed8',
    icon: '⚜️',
    maxPerShip: 6,
    sailArea: 25,
    turnBonus: 0.1,
  },
  cannon_heavy: {
    id: 'cannon_heavy',
    name: 'Canhão Pesado 24lb',
    shortDesc: 'Alto calibre imperial: arranca blocos inimigos com facilidade.',
    category: 'weapon',
    tier: 2,
    hp: 135,
    mass: 1.2,
    cpu: 17,
    color: '#1f2937',
    accentColor: '#fbbf24',
    icon: '🎯',
    directional: true,
    maxPerShip: 12,
    cannon: {
      damage: 44,
      barrels: 1,
      fireInterval: 0.42,
      projectileRadius: 0.46,
      projectileSpeed: 43,
      range: 64,
      ammoBonus: 1,
    },
  },
  hull_citadel: {
    id: 'hull_citadel',
    name: 'Bloco Cidadela Imperial',
    shortDesc: 'Fortaleza blindada de bronze e ferro para proteger o Leme.',
    category: 'hull',
    tier: 3,
    hp: 400,
    mass: 2.7,
    cpu: 12,
    color: '#334155',
    accentColor: '#f59e0b',
    icon: '🏰',
  },
  cannon_imperial_twin: {
    id: 'cannon_imperial_twin',
    name: 'Bateria Dupla Imperial',
    shortDesc: 'Dois canhões pesados de bronze disparando em uníssono.',
    category: 'weapon',
    tier: 3,
    hp: 175,
    mass: 1.7,
    cpu: 26,
    color: '#1e293b',
    accentColor: '#f59e0b',
    icon: '💥',
    directional: true,
    maxPerShip: 10,
    cannon: {
      damage: 72,
      barrels: 2,
      fireInterval: 0.38,
      projectileRadius: 0.52,
      projectileSpeed: 46,
      range: 70,
      ammoBonus: 2,
    },
  },
  sail_galleon: {
    id: 'sail_galleon',
    name: 'Mastro Real de Galeão',
    shortDesc: 'Torre de velas reais imensa para impulsionar encouraçados gigantes.',
    category: 'sail',
    tier: 4,
    hp: 210,
    mass: 1.35,
    cpu: 28,
    color: '#f8fafc',
    accentColor: '#eab308',
    icon: '👑',
    maxPerShip: 6,
    sailArea: 52,
    turnBonus: 0.14,
    accelBonus: 0.85,
  },
  cannon_colossus: {
    id: 'cannon_colossus',
    name: 'Canhão Colosso 64lb',
    shortDesc: 'Artilharia suprema da Armada: projéteis gigantes que destroem tudo!',
    category: 'weapon',
    tier: 4,
    hp: 230,
    mass: 2.3,
    cpu: 36,
    color: '#111827',
    accentColor: '#60a5fa',
    icon: '☄️',
    directional: true,
    maxPerShip: 8,
    cannon: {
      damage: 112,
      barrels: 2,
      fireInterval: 0.44,
      projectileRadius: 0.68,
      projectileSpeed: 50,
      range: 78,
      ammoBonus: 2,
    },
  },

  // ---- CURSED FLEET TECH TREE ----
  hull_cursed: {
    id: 'hull_cursed',
    name: 'Madeira Abissal',
    shortDesc: 'Casco sombrio leve imbuído de névoa esmeralda.',
    category: 'hull',
    tier: 2,
    hp: 145,
    mass: 0.85,
    cpu: 5,
    color: '#2d3748',
    accentColor: '#34d399',
    icon: '☠️',
  },
  ram_spike: {
    id: 'ram_spike',
    name: 'Aríete de Espinhos',
    shortDesc: 'Proa de ferro pontiaguda que rasga cascos em abalroamentos e saltos!',
    category: 'weapon',
    tier: 2,
    hp: 230,
    mass: 1.25,
    cpu: 13,
    color: '#1f2937',
    accentColor: '#10b981',
    icon: '🗡️',
    directional: true,
    maxPerShip: 6,
    ramDamageBonus: 0.65,
  },
  sail_tattered: {
    id: 'sail_tattered',
    name: 'Vela Espectral',
    shortDesc: 'Velas fantasmagóricas que cortam o vento com agilidade sobrenatural.',
    category: 'sail',
    tier: 2,
    hp: 115,
    mass: 0.55,
    cpu: 15,
    color: '#99f6e4',
    accentColor: '#0f766e',
    icon: '👻',
    maxPerShip: 6,
    sailArea: 27,
    turnBonus: 0.18,
    accelBonus: 0.55,
  },
  cannon_cursed: {
    id: 'cannon_cursed',
    name: 'Canhão Abissal',
    shortDesc: 'Dispara projéteis amaldiçoados de alto impacto e alcance.',
    category: 'weapon',
    tier: 2,
    hp: 120,
    mass: 0.95,
    cpu: 16,
    color: '#1e1b4b',
    accentColor: '#34d399',
    icon: '🟢',
    directional: true,
    maxPerShip: 12,
    cannon: {
      damage: 36,
      barrels: 1,
      fireInterval: 0.3,
      projectileRadius: 0.4,
      projectileSpeed: 47,
      range: 62,
      ammoBonus: 1,
    },
  },
  ram_leviathan: {
    id: 'ram_leviathan',
    name: 'Proa Leviatã de Ossos',
    shortDesc: 'Mandíbula colossal que esmaga e parte navios ao meio no impacto!',
    category: 'weapon',
    tier: 3,
    hp: 340,
    mass: 1.7,
    cpu: 22,
    color: '#e2e8f0',
    accentColor: '#a855f7',
    icon: '🦴',
    directional: true,
    maxPerShip: 4,
    ramDamageBonus: 1.25,
  },
  sail_abyssal: {
    id: 'sail_abyssal',
    name: 'Mastro Fantasma Maior',
    shortDesc: 'Mastro espectral gigantesco impulsionado por ventos do abismo.',
    category: 'sail',
    tier: 4,
    hp: 165,
    mass: 0.85,
    cpu: 26,
    color: '#a7f3d0',
    accentColor: '#7e22ce',
    icon: '🌌',
    maxPerShip: 6,
    sailArea: 50,
    turnBonus: 0.24,
    accelBonus: 1.1,
  },
  cannon_hellfire: {
    id: 'cannon_hellfire',
    name: 'Bateria Fogo Infernal',
    shortDesc: 'Canhão duplo amaldiçoado de poder devastador!',
    category: 'weapon',
    tier: 4,
    hp: 185,
    mass: 1.5,
    cpu: 32,
    color: '#312e81',
    accentColor: '#22c55e',
    icon: '🐉',
    directional: true,
    maxPerShip: 8,
    cannon: {
      damage: 86,
      barrels: 2,
      fireInterval: 0.3,
      projectileRadius: 0.56,
      projectileSpeed: 51,
      range: 72,
      ammoBonus: 2,
    },
  },

  // ---- PRE-BUILT FREESAMPLE DECK ACCESSORIES & UNIVERSAL RAM ----
  acc_lanterns: {
    id: 'acc_lanterns',
    name: 'Lanternas de Popa',
    shortDesc: 'Lanternas navais de bronze no convés (modelo FreeSample). Leve reforço estrutural.',
    category: 'accessory',
    tier: 1,
    hp: 90,
    mass: 0.4,
    cpu: 8,
    color: '#d97706',
    accentColor: '#fde047',
    icon: '🏮',
    maxPerShip: 1,
  },
  acc_oars: {
    id: 'acc_oars',
    name: 'Remos de Guerra',
    shortDesc: 'Fileira lateral de remos pesados (FreeSample). Aceleração extra e curvas fechadas!',
    category: 'accessory',
    tier: 2,
    hp: 135,
    mass: 0.8,
    cpu: 14,
    color: '#92400e',
    accentColor: '#38bdf8',
    icon: '🚣',
    maxPerShip: 1,
    accelBonus: 2.1,
    turnBonus: 0.34,
  },
  acc_treasure: {
    id: 'acc_treasure',
    name: 'Cofres de Pólvora',
    shortDesc: 'Baús blindados no convés (FreeSample). +2 tiros por salva e +4 HP/s de reparo!',
    category: 'accessory',
    tier: 3,
    hp: 195,
    mass: 1.3,
    cpu: 20,
    color: '#78350f',
    accentColor: '#fbbf24',
    icon: '🧰',
    maxPerShip: 1,
    regenPerSec: 4,
  },
  ram_iron: {
    id: 'ram_iron',
    name: 'Aríete de Ferro Forjado',
    shortDesc: 'Esporão de ferro maciço na proa que perfura cascos inimigos em abalroamentos.',
    category: 'weapon',
    tier: 2,
    hp: 250,
    mass: 1.4,
    cpu: 14,
    color: '#475569',
    accentColor: '#94a3b8',
    icon: '🦏',
    directional: true,
    maxPerShip: 1,
    ramDamageBonus: 0.55,
  },

  // ---- PERMANENT HULL CLASS UPGRADES (Casco P -> Casco M -> Casco G!) ----
  hull_class_m: {
    id: 'hull_class_m',
    name: 'Upgrade: Casco Classe M',
    shortDesc: 'Evolui permanentemente seu barco para Casco M (Veleiro FreeSample · 4 Canhões Laterais · 2 Mastros · Casco reforçado).',
    category: 'hull',
    tier: 3,
    hp: 450,
    mass: 6.0,
    cpu: 0,
    color: '#0d9488',
    accentColor: '#5eead4',
    icon: '⛵',
    isHullUpgrade: 'M',
  },
  hull_class_g: {
    id: 'hull_class_g',
    name: 'Upgrade: Casco Classe G',
    shortDesc: 'Evolui permanentemente seu navio para Casco G (Galeão de Guerra · 6 Canhões Laterais · 3 Mastros · Castelo de Popa).',
    category: 'hull',
    tier: 4,
    hp: 900,
    mass: 14.0,
    cpu: 0,
    color: '#b45309',
    accentColor: '#fde047',
    icon: '🚢',
    isHullUpgrade: 'G',
  },

  // ---- EQUIPABLE SKILL MODULES (Must be mounted intact on ship to use!) ----
  skill_barrel: {
    id: 'skill_barrel',
    name: 'Lança-Barris Explosivos',
    shortDesc: 'Módulo de convés que habilita a skill Barris de Bombas (Tecla 2).',
    category: 'special',
    tier: 2,
    hp: 130,
    mass: 0.9,
    cpu: 16,
    color: '#dc2626',
    accentColor: '#fbbf24',
    icon: '🛢️',
    maxPerShip: 1,
    skill: 'barrel',
  },
  skill_mortar: {
    id: 'skill_mortar',
    name: 'Torre de Morteiro Real',
    shortDesc: 'Módulo de artilharia aérea que habilita a skill Morteiros (Tecla 3).',
    category: 'special',
    tier: 3,
    hp: 165,
    mass: 1.5,
    cpu: 22,
    color: '#374151',
    accentColor: '#ef4444',
    icon: '🎯',
    maxPerShip: 1,
    skill: 'mortar',
  },
  skill_ghost: {
    id: 'skill_ghost',
    name: 'Véu da Névoa Fantasma',
    shortDesc: 'Relíquia espectral que habilita a skill Névoa Fantasma (Tecla 4).',
    category: 'special',
    tier: 3,
    hp: 135,
    mass: 0.6,
    cpu: 18,
    color: '#0e7490',
    accentColor: '#a5f3fc',
    icon: '🌫️',
    maxPerShip: 1,
    skill: 'ghost',
  },
  skill_greek: {
    id: 'skill_greek',
    name: 'Caldeirão de Fogo Grego',
    shortDesc: 'Alquimia incendiária que habilita a skill Fogo Grego (Tecla 5).',
    category: 'special',
    tier: 3,
    hp: 145,
    mass: 0.95,
    cpu: 20,
    color: '#15803d',
    accentColor: '#86efac',
    icon: '🧪',
    maxPerShip: 1,
    skill: 'greek',
  },
  skill_dutchman: {
    id: 'skill_dutchman',
    name: 'Sino do Holandês Voador',
    shortDesc: 'Relíquia abissal que habilita o mergulho Holandês Voador (Tecla 1).',
    category: 'special',
    tier: 4,
    hp: 175,
    mass: 1.0,
    cpu: 26,
    color: '#0f766e',
    accentColor: '#2dd4bf',
    icon: '🌊',
    maxPerShip: 1,
    skill: 'dutchman',
  },
};

export const FACTIONS: Record<FactionId, FactionDefinition> = {
  corsairs: {
    id: 'corsairs',
    name: 'Corsários do Caribe',
    motto: 'Vento nas velas, rajada na lateral',
    description:
      'Mestres da velocidade e manobra. Desbloqueie cascos leves, velas latinas, canhões de rajada tripla, barris explosivos e o Sino do Holandês.',
    badgeIcon: '⚔️',
    primaryColor: '#00e5c3',
    accentColor: '#ffd54f',
    defaultHullTint: '#ffffff',
    defaultSailColor: '#f3e9d4',
    defaultSailStripe: '#0d9488',
    speedMult: 1.1,
    hpMult: 0.96,
    ramMult: 1.0,
    fireRateMult: 1.12,
    techTree: [
      // Helm Progression Chain (Lane 3: CPU + Crew Cap + Built-in Faction Skills!)
      { partId: 'core_helm', tier: 1, lane: 3, requires: [], unlockGold: 0, unlockXp: 0 },
      { partId: 'helm_corsair_raider', tier: 2, lane: 3, requires: ['core_helm'], unlockGold: 240, unlockXp: 160 },
      { partId: 'helm_corsair_tempest', tier: 3, lane: 3, requires: ['helm_corsair_raider'], unlockGold: 640, unlockXp: 450 },
      { partId: 'helm_corsair_sovereign', tier: 4, lane: 3, requires: ['helm_corsair_tempest'], unlockGold: 1350, unlockXp: 980 },
      // Crew Roster Chain (Lane 4: Ship Regeneration — gated by Captain's Helm Tier!)
      { partId: 'crew_deckhands', tier: 1, lane: 4, requires: ['core_helm'], unlockGold: 0, unlockXp: 0 },
      { partId: 'crew_carpenters', tier: 2, lane: 4, requires: ['crew_deckhands', 'helm_corsair_raider'], unlockGold: 160, unlockXp: 110 },
      { partId: 'crew_shipwrights', tier: 3, lane: 4, requires: ['crew_carpenters', 'helm_corsair_tempest'], unlockGold: 420, unlockXp: 300 },
      { partId: 'crew_masters', tier: 4, lane: 4, requires: ['crew_shipwrights', 'helm_corsair_sovereign'], unlockGold: 920, unlockXp: 680 },
      // Tier 1 (Starter)
      { partId: 'hull_wood', tier: 1, lane: 0, requires: [], unlockGold: 0, unlockXp: 0 },
      { partId: 'sail_basic', tier: 1, lane: 1, requires: [], unlockGold: 0, unlockXp: 0 },
      { partId: 'cannon_light', tier: 1, lane: 2, requires: [], unlockGold: 0, unlockXp: 0 },
      // Tier 2
      { partId: 'hull_light', tier: 2, lane: 0, requires: ['hull_wood'], unlockGold: 130, unlockXp: 90 },
      { partId: 'sail_corsair', tier: 2, lane: 1, requires: ['sail_basic'], unlockGold: 155, unlockXp: 105 },
      { partId: 'cannon_swivel', tier: 2, lane: 2, requires: ['cannon_light'], unlockGold: 180, unlockXp: 125 },
      { partId: 'acc_oars', tier: 2, lane: 0, requires: ['hull_wood'], unlockGold: 140, unlockXp: 95 },
      { partId: 'ram_iron', tier: 2, lane: 2, requires: ['cannon_light'], unlockGold: 155, unlockXp: 105 },
      // Tier 3
      { partId: 'skill_barrel', tier: 3, lane: 0, requires: ['hull_light'], unlockGold: 360, unlockXp: 260 },
      { partId: 'hull_class_m', tier: 3, lane: 0, requires: ['hull_light'], unlockGold: 480, unlockXp: 340 },
      { partId: 'sail_grand_corsair', tier: 3, lane: 1, requires: ['sail_corsair'], unlockGold: 440, unlockXp: 320 },
      { partId: 'cannon_twin', tier: 3, lane: 2, requires: ['cannon_swivel'], unlockGold: 500, unlockXp: 360 },
      { partId: 'acc_treasure', tier: 3, lane: 1, requires: ['sail_corsair'], unlockGold: 410, unlockXp: 290 },
      // Tier 4
      { partId: 'rudder_turbo', tier: 4, lane: 0, requires: ['skill_barrel'], unlockGold: 780, unlockXp: 560 },
      { partId: 'hull_class_g', tier: 4, lane: 0, requires: ['hull_class_m'], unlockGold: 1300, unlockXp: 950 },
      { partId: 'skill_dutchman', tier: 4, lane: 1, requires: ['sail_grand_corsair'], unlockGold: 1020, unlockXp: 760 },
      { partId: 'cannon_volley', tier: 4, lane: 2, requires: ['cannon_twin'], unlockGold: 1120, unlockXp: 840 },
    ],
  },
  imperial: {
    id: 'imperial',
    name: 'Armada Imperial',
    motto: 'Aço, pólvora e supremacia naval',
    description:
      'Couraçados indestrutíveis e artilharia pesada. Desbloqueie blindagem de ferro, blocos cidadela, canhões colossais e torres de morteiro.',
    badgeIcon: '👑',
    primaryColor: '#60a5fa',
    accentColor: '#f59e0b',
    defaultHullTint: '#8ca8cf',
    defaultSailColor: '#f8fafc',
    defaultSailStripe: '#1d4ed8',
    speedMult: 0.96,
    hpMult: 1.14,
    ramMult: 1.05,
    fireRateMult: 0.98,
    techTree: [
      // Helm Progression Chain (Lane 3: CPU + Crew Cap + Built-in Faction Skills!)
      { partId: 'core_helm', tier: 1, lane: 3, requires: [], unlockGold: 0, unlockXp: 0 },
      { partId: 'helm_imperial_guard', tier: 2, lane: 3, requires: ['core_helm'], unlockGold: 240, unlockXp: 160 },
      { partId: 'helm_imperial_admiral', tier: 3, lane: 3, requires: ['helm_imperial_guard'], unlockGold: 660, unlockXp: 470 },
      { partId: 'helm_imperial_dreadnought', tier: 4, lane: 3, requires: ['helm_imperial_admiral'], unlockGold: 1450, unlockXp: 1060 },
      // Crew Roster Chain (Lane 4: Ship Regeneration — gated by Captain's Helm Tier!)
      { partId: 'crew_deckhands', tier: 1, lane: 4, requires: ['core_helm'], unlockGold: 0, unlockXp: 0 },
      { partId: 'crew_carpenters', tier: 2, lane: 4, requires: ['crew_deckhands', 'helm_imperial_guard'], unlockGold: 160, unlockXp: 110 },
      { partId: 'crew_shipwrights', tier: 3, lane: 4, requires: ['crew_carpenters', 'helm_imperial_admiral'], unlockGold: 420, unlockXp: 300 },
      { partId: 'crew_masters', tier: 4, lane: 4, requires: ['crew_shipwrights', 'helm_imperial_dreadnought'], unlockGold: 920, unlockXp: 680 },
      // Tier 1
      { partId: 'hull_wood', tier: 1, lane: 0, requires: [], unlockGold: 0, unlockXp: 0 },
      { partId: 'sail_basic', tier: 1, lane: 1, requires: [], unlockGold: 0, unlockXp: 0 },
      { partId: 'cannon_light', tier: 1, lane: 2, requires: [], unlockGold: 0, unlockXp: 0 },
      // Tier 2
      { partId: 'hull_oak', tier: 2, lane: 0, requires: ['hull_wood'], unlockGold: 130, unlockXp: 90 },
      { partId: 'sail_royal', tier: 2, lane: 1, requires: ['sail_basic'], unlockGold: 155, unlockXp: 105 },
      { partId: 'cannon_heavy', tier: 2, lane: 2, requires: ['cannon_light'], unlockGold: 185, unlockXp: 130 },
      { partId: 'ram_iron', tier: 2, lane: 0, requires: ['hull_wood'], unlockGold: 165, unlockXp: 110 },
      // Tier 3
      { partId: 'armor_iron', tier: 3, lane: 0, requires: ['hull_oak'], unlockGold: 400, unlockXp: 285 },
      { partId: 'hull_class_m', tier: 3, lane: 0, requires: ['hull_oak'], unlockGold: 480, unlockXp: 340 },
      { partId: 'skill_mortar', tier: 3, lane: 1, requires: ['sail_royal'], unlockGold: 480, unlockXp: 345 },
      { partId: 'cannon_imperial_twin', tier: 3, lane: 2, requires: ['cannon_heavy'], unlockGold: 540, unlockXp: 390 },
      { partId: 'acc_treasure', tier: 3, lane: 1, requires: ['sail_royal'], unlockGold: 420, unlockXp: 300 },
      // Tier 4
      { partId: 'hull_citadel', tier: 4, lane: 0, requires: ['armor_iron'], unlockGold: 860, unlockXp: 640 },
      { partId: 'hull_class_g', tier: 4, lane: 0, requires: ['hull_class_m'], unlockGold: 1300, unlockXp: 950 },
      { partId: 'sail_galleon', tier: 4, lane: 1, requires: ['skill_mortar'], unlockGold: 960, unlockXp: 720 },
      { partId: 'cannon_colossus', tier: 4, lane: 2, requires: ['cannon_imperial_twin'], unlockGold: 1200, unlockXp: 900 },
    ],
  },
  cursed: {
    id: 'cursed',
    name: 'Frota Amaldiçoada',
    motto: 'Do abismo surgem chamas e ossos',
    description:
      'Navios fantasmagóricos e brutais. Desbloqueie aríetes de espinhos e ossos, névoa fantasma, fogo grego e o poder do Holandês Voador.',
    badgeIcon: '☠️',
    primaryColor: '#34d399',
    accentColor: '#c084fc',
    defaultHullTint: '#7de3d8',
    defaultSailColor: '#242933',
    defaultSailStripe: '#7e22ce',
    speedMult: 1.04,
    hpMult: 1.0,
    ramMult: 1.25,
    fireRateMult: 1.02,
    techTree: [
      // Helm Progression Chain (Lane 3: CPU + Crew Cap + Built-in Faction Skills!)
      { partId: 'core_helm', tier: 1, lane: 3, requires: [], unlockGold: 0, unlockXp: 0 },
      { partId: 'helm_cursed_wraith', tier: 2, lane: 3, requires: ['core_helm'], unlockGold: 240, unlockXp: 160 },
      { partId: 'helm_cursed_alchemist', tier: 3, lane: 3, requires: ['helm_cursed_wraith'], unlockGold: 650, unlockXp: 460 },
      { partId: 'helm_cursed_abyss', tier: 4, lane: 3, requires: ['helm_cursed_alchemist'], unlockGold: 1400, unlockXp: 1020 },
      // Crew Roster Chain (Lane 4: Ship Regeneration — gated by Captain's Helm Tier!)
      { partId: 'crew_deckhands', tier: 1, lane: 4, requires: ['core_helm'], unlockGold: 0, unlockXp: 0 },
      { partId: 'crew_carpenters', tier: 2, lane: 4, requires: ['crew_deckhands', 'helm_cursed_wraith'], unlockGold: 160, unlockXp: 110 },
      { partId: 'crew_shipwrights', tier: 3, lane: 4, requires: ['crew_carpenters', 'helm_cursed_alchemist'], unlockGold: 420, unlockXp: 300 },
      { partId: 'crew_masters', tier: 4, lane: 4, requires: ['crew_shipwrights', 'helm_cursed_abyss'], unlockGold: 920, unlockXp: 680 },
      // Tier 1
      { partId: 'hull_wood', tier: 1, lane: 0, requires: [], unlockGold: 0, unlockXp: 0 },
      { partId: 'sail_basic', tier: 1, lane: 1, requires: [], unlockGold: 0, unlockXp: 0 },
      { partId: 'cannon_light', tier: 1, lane: 2, requires: [], unlockGold: 0, unlockXp: 0 },
      // Tier 2
      { partId: 'hull_cursed', tier: 2, lane: 0, requires: ['hull_wood'], unlockGold: 130, unlockXp: 90 },
      { partId: 'sail_tattered', tier: 2, lane: 1, requires: ['sail_basic'], unlockGold: 155, unlockXp: 105 },
      { partId: 'ram_spike', tier: 2, lane: 2, requires: ['cannon_light'], unlockGold: 170, unlockXp: 115 },
      { partId: 'acc_oars', tier: 2, lane: 0, requires: ['hull_wood'], unlockGold: 145, unlockXp: 95 },
      // Tier 3
      { partId: 'cannon_cursed', tier: 3, lane: 0, requires: ['hull_cursed'], unlockGold: 380, unlockXp: 270 },
      { partId: 'hull_class_m', tier: 3, lane: 0, requires: ['hull_cursed'], unlockGold: 480, unlockXp: 340 },
      { partId: 'skill_ghost', tier: 3, lane: 1, requires: ['sail_tattered'], unlockGold: 460, unlockXp: 335 },
      { partId: 'ram_leviathan', tier: 3, lane: 2, requires: ['ram_spike'], unlockGold: 520, unlockXp: 375 },
      { partId: 'acc_treasure', tier: 3, lane: 1, requires: ['sail_tattered'], unlockGold: 420, unlockXp: 300 },
      // Tier 4
      { partId: 'skill_greek', tier: 4, lane: 0, requires: ['cannon_cursed'], unlockGold: 840, unlockXp: 620 },
      { partId: 'hull_class_g', tier: 4, lane: 0, requires: ['hull_class_m'], unlockGold: 1300, unlockXp: 950 },
      { partId: 'skill_dutchman', tier: 4, lane: 1, requires: ['skill_ghost'], unlockGold: 1020, unlockXp: 760 },
      { partId: 'cannon_hellfire', tier: 4, lane: 2, requires: ['ram_leviathan'], unlockGold: 1140, unlockXp: 860 },
    ],
  },
};

export const FACTION_LIST: readonly FactionDefinition[] = [
  FACTIONS.corsairs,
  FACTIONS.imperial,
  FACTIONS.cursed,
];

export function isFactionId(v: unknown): v is FactionId {
  return v === 'corsairs' || v === 'imperial' || v === 'cursed';
}

export function isPartId(v: unknown): v is PartId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(PARTS_CATALOG, v);
}

/** True when a PartId is any Captain's Helm core (starter or faction upgrade) */
export function isHelmPart(partId: PartId): boolean {
  return Boolean(PARTS_CATALOG[partId]?.isHelm);
}

/** Returns the CPU capacity granted by the mounted Captain's Helm (0 if ship has no helm!) */
export function getHelmCpuCapacity(
  blocks: ReadonlyArray<{ partId: PartId; alive?: boolean }>
): number {
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.alive === false) continue;
    const spec = PARTS_CATALOG[b.partId];
    if (spec?.isHelm) {
      return spec.cpuCapacity ?? 145;
    }
  }
  return 0;
}

/** True when a PartId is a passive Crew Roster Tech upgrade */
export function isCrewTechPart(partId: PartId): boolean {
  return Boolean(PARTS_CATALOG[partId]?.isCrewTech);
}

/** True when a PartId is a permanent Hull Class Upgrade (Casco P -> Casco M -> Casco G) */
export function isHullUpgradePart(partId: PartId): boolean {
  return Boolean(PARTS_CATALOG[partId]?.isHullUpgrade);
}

/** Returns the captain's current permanent Hull Size Class ('P' starter -> 'M' -> 'G') from owned upgrades! */
export function getHighestOwnedHullSize(owned: readonly PartId[] | undefined): 'P' | 'M' | 'G' {
  if (!owned || owned.length === 0) return 'P';
  if (owned.includes('hull_class_g')) return 'G';
  if (owned.includes('hull_class_m')) return 'M';
  return 'P';
}

/** Computes active crew count & HP/s repair regeneration from unlocked Crew Techs capped by the mounted Helm! */
export function computeCrewStats(
  unlocked: readonly PartId[] | undefined,
  helmPartId: PartId | null
): {
  activeCrew: number;
  helmCrewCap: number;
  unlockedCrew: number;
  regenPerSec: number;
} {
  const helmSpec = helmPartId ? PARTS_CATALOG[helmPartId] : null;
  const helmCrewCap = helmSpec?.isHelm ? (helmSpec.crewCapacity ?? 2) : 0;

  let unlockedCrew = 2;
  let unlockedRegen = 4;
  if (unlocked && unlocked.length > 0) {
    for (let i = 0; i < unlocked.length; i++) {
      const spec = PARTS_CATALOG[unlocked[i]];
      if (spec?.isCrewTech) {
        if ((spec.crewProvided ?? 0) > unlockedCrew) {
          unlockedCrew = spec.crewProvided ?? unlockedCrew;
        }
        if ((spec.regenPerSec ?? 0) > unlockedRegen) {
          unlockedRegen = spec.regenPerSec ?? unlockedRegen;
        }
      }
    }
  } else if (helmSpec?.isHelm) {
    unlockedCrew = helmCrewCap;
    unlockedRegen =
      helmSpec.tier >= 4 ? 22 : helmSpec.tier === 3 ? 15 : helmSpec.tier === 2 ? 9 : 4;
  }

  const activeCrew = Math.min(unlockedCrew, helmCrewCap);
  const ratio = unlockedCrew > 0 ? activeCrew / unlockedCrew : 0;
  const regenPerSec = helmCrewCap > 0 ? Math.max(2, Math.round(unlockedRegen * ratio)) : 0;
  return { activeCrew, helmCrewCap, unlockedCrew, regenPerSec };
}

/** Collects every skill unlocked through either standalone skill modules OR unlocked Faction Helms! */
export function getUnlockedSkillKeys(unlocked: readonly PartId[]): Set<SkillModuleKey> {
  const out = new Set<SkillModuleKey>();
  for (let i = 0; i < unlocked.length; i++) {
    const spec = PARTS_CATALOG[unlocked[i]];
    if (!spec) continue;
    if (spec.skill) out.add(spec.skill);
    if (spec.grantedSkills) {
      for (const sk of spec.grantedSkills) out.add(sk);
    }
  }
  return out;
}

export const SKILL_SHORT_BADGES: Record<SkillModuleKey, { icon: string; name: string; key: string }> = {
  dutchman: { icon: '🌊', name: 'Holandês', key: '1' },
  barrel: { icon: '💣', name: 'Barris', key: '2' },
  mortar: { icon: '🎯', name: 'Morteiros', key: '3' },
  ghost: { icon: '👻', name: 'Névoa', key: '4' },
  greek: { icon: '🔥', name: 'Fogo Grego', key: '5' },
};

/** Computes captain's Faction Rank & allowed Ship CPU Budget from cumulative Faction XP */
export function computeFactionRank(factionXp: number): {
  rank: number;
  maxCpu: number;
  prevRankXp: number;
  nextRankXp: number;
} {
  const xp = Math.max(0, Math.floor(factionXp));
  const rank = Math.max(1, 1 + Math.floor(Math.sqrt(xp / 35)));
  const prevRankXp = (rank - 1) * (rank - 1) * 35;
  const nextRankXp = rank * rank * 35;
  // Starts at 135 CPU (starter ship is ~64 CPU -> instant room to customize!) and scales smoothly up to 680+ CPU!
  const maxCpu = Math.min(720, 135 + (rank - 1) * 42);
  return { rank, maxCpu, prevRankXp, nextRankXp };
}

export function getDefaultUnlockedTechsMap(): Record<FactionId, PartId[]> {
  return {
    corsairs: [...STARTER_PART_IDS],
    imperial: [...STARTER_PART_IDS],
    cursed: [...STARTER_PART_IDS],
  };
}

export function getDefaultFactionXpMap(): Record<FactionId, number> {
  return {
    corsairs: 0,
    imperial: 0,
    cursed: 0,
  };
}

export function sanitizeFactionXpMap(raw: unknown): Record<FactionId, number> {
  const base = getDefaultFactionXpMap();
  if (!raw || typeof raw !== 'object') return base;
  const o = raw as Record<string, unknown>;
  for (const id of ['corsairs', 'imperial', 'cursed'] as FactionId[]) {
    const val = Number(o[id]);
    if (Number.isFinite(val) && val >= 0) base[id] = Math.floor(val);
  }
  return base;
}

export function sanitizeUnlockedTechsMap(raw: unknown): Record<FactionId, PartId[]> {
  const base = getDefaultUnlockedTechsMap();
  if (!raw || typeof raw !== 'object') return base;
  const o = raw as Record<string, unknown>;
  for (const id of ['corsairs', 'imperial', 'cursed'] as FactionId[]) {
    const arr = o[id];
    const set = new Set<PartId>(STARTER_PART_IDS);
    if (Array.isArray(arr)) {
      for (const item of arr) {
        if (isPartId(item)) set.add(item);
      }
    }
    base[id] = Array.from(set);
  }
  return base;
}

export function getFactionPartList(faction: FactionId): PartId[] {
  const set = new Set<PartId>(STARTER_PART_IDS);
  for (const node of FACTIONS[faction].techTree) {
    set.add(node.partId);
  }
  return Array.from(set);
}

/** Maps any equipable PartId to its Need-for-Speed Garage modular slot (null for passive crew & permanent hull upgrades) */
export function getPartLoadoutSlot(partId: PartId): LoadoutSlotKey | null {
  const spec = PARTS_CATALOG[partId];
  if (!spec || spec.isCrewTech || spec.isHullUpgrade) return null;
  if (spec.isHelm) return 'helm';
  if (spec.cannon) return 'cannons';
  if (spec.ramDamageBonus || partId === 'prow_wood') return 'ram';
  if (partId === 'rudder_turbo' || spec.category === 'accessory') return 'accessory';
  if (spec.sailArea) return 'sail';
  if (spec.skill) return 'skill';
  if (spec.category === 'hull') return 'armor';
  return 'accessory';
}

/** Step 1 (Diablo Tech Tree): Checks if a captain can RESEARCH/UNLOCK a tech node using Faction XP + prerequisites! */
export function canResearchTechNode(
  faction: FactionId,
  partId: PartId,
  unlocked: readonly PartId[],
  factionXp: number
): { ok: boolean; reason?: string; node?: FactionTechNode } {
  const node = FACTIONS[faction].techTree.find((n) => n.partId === partId);
  if (!node) return { ok: false, reason: 'Tecnologia não pertence a esta facção.' };
  if (unlocked.includes(partId)) return { ok: false, reason: 'Já liberado na Árvore.', node };
  for (const req of node.requires) {
    if (!unlocked.includes(req)) {
      return {
        ok: false,
        reason: `Requer ${PARTS_CATALOG[req].name}`,
        node,
      };
    }
  }
  if (factionXp < node.unlockXp) {
    return { ok: false, reason: `Faltam ${node.unlockXp - factionXp} XP`, node };
  }
  return { ok: true, node };
}

/** Step 2 (Need for Speed Garage): Checks if an unlocked accessory can be PURCHASED with Gold! */
export function canBuyGaragePart(
  faction: FactionId,
  partId: PartId,
  unlocked: readonly PartId[],
  owned: readonly PartId[],
  gold: number
): { ok: boolean; reason?: string; node?: FactionTechNode; price: number } {
  const node = FACTIONS[faction].techTree.find((n) => n.partId === partId);
  if (owned.includes(partId)) return { ok: false, reason: 'Já comprado.', node, price: 0 };
  if (STARTER_PART_IDS.includes(partId)) return { ok: true, node, price: 0 };
  if (!node) return { ok: false, reason: 'Peça indisponível nesta facção.', price: 0 };
  if (!unlocked.includes(partId)) {
    return { ok: false, reason: 'Libere primeiro na Árvore de Techs!', node, price: node.unlockGold };
  }
  if (gold < node.unlockGold) {
    return { ok: false, reason: `Faltam ${node.unlockGold - gold} Gold`, node, price: node.unlockGold };
  }
  return { ok: true, node, price: node.unlockGold };
}

export function canUnlockTechNode(
  faction: FactionId,
  partId: PartId,
  unlocked: readonly PartId[],
  gold: number,
  factionXp: number
): { ok: boolean; reason?: string; node?: FactionTechNode } {
  void gold;
  return canResearchTechNode(faction, partId, unlocked, factionXp);
}
