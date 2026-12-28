import {
  canBuyGaragePart,
  canResearchTechNode,
  computeCrewStats,
  computeFactionRank,
  FACTION_LIST,
  FACTIONS,
  getFactionPartList,
  getHighestOwnedHullSize,
  getPartLoadoutSlot,
  isCrewTechPart,
  isHullUpgradePart,
  PARTS_CATALOG,
  SKILL_SHORT_BADGES,
  type FactionId,
  type LoadoutSlotKey,
  type PartId,
} from '../config/factions';
import {
  buildLoadoutModules,
  compileLoadoutMetrics,
  getDefaultHullForFaction,
  HULL_MODELS,
  sanitizeShipLoadout,
  type HullSizeClass,
  type ShipLoadout,
} from '../config/shipLoadout';
import {
  getActiveLoadoutForProfile,
  type AuthService,
  type CaptainProfile,
} from '../core/AuthService';
import {
  createRandomPlayerFlag,
  DEFAULT_PLAYER_FLAG,
  FLAG_EMBLEMS,
  FLAG_PALETTES,
  FLAG_PATTERNS,
  renderFlagSvg,
  type FlagEmblem,
  type FlagPattern,
  type ShipFlag,
} from '../core/FlagGenerator';
import {
  createRandomShipStyle,
  DEFAULT_SHIP_STYLE,
  HULL_TINT_OPTIONS,
  SAIL_COLOR_OPTIONS,
  SAIL_STRIPE_OPTIONS,
  TRIM_COLOR_OPTIONS,
  type ShipStyle,
} from '../core/ShipStyle';
import type { GarageCameraFocus } from '../rendering/CameraController';
import { DiabloTechTreeModal, type DiabloTechTreeState } from './DiabloTechTreeModal';

export interface ShipyardCallbacks {
  onPreviewChange: (
    captainName: string,
    flag: ShipFlag,
    shipStyle: ShipStyle,
    loadout: ShipLoadout,
    ownedParts: readonly PartId[]
  ) => void;
  onCameraFocusChange: (focus: GarageCameraFocus) => void;
  onOrbitDrag: (deltaRad: number) => void;
  onZoomWheel: (delta: number) => void;
  onSail: (profile: CaptainProfile) => void;
  onSignOut: () => void;
}

type ShipyardStage = 'select_faction' | 'garage';
type GarageTab = LoadoutSlotKey | 'paint';

const PATTERN_LABELS: Record<FlagPattern, string> = {
  solid: 'Lisa',
  horizontal: 'Faixa',
  vertical: 'Pilar',
  diagonal: 'Diagonal',
  cross: 'Cruz',
};

const EMBLEM_ICONS: Record<FlagEmblem, { glyph: string; title: string }> = {
  crown: { glyph: '♛', title: 'Coroa' },
  skull: { glyph: '☠', title: 'Caveira' },
  swords: { glyph: '⚔', title: 'Espadas' },
  anchor: { glyph: '⚓', title: 'Âncora' },
  star: { glyph: '★', title: 'Estrela' },
  diamond: { glyph: '◆', title: 'Diamante' },
};

const TIER_ROMAN: Record<1 | 2 | 3 | 4, string> = {
  1: 'I',
  2: 'II',
  3: 'III',
  4: 'IV',
};

const CLASS_BADGES: Record<HullSizeClass, { label: string; tone: string }> = {
  P: { label: 'CASCO P · INICIAL', tone: 'p' },
  M: { label: 'CASCO M · VELEIRO', tone: 'm' },
  G: { label: 'CASCO G · GALEÃO', tone: 'g' },
};

const GARAGE_TABS: Array<{ key: GarageTab; icon: string; label: string; cameraLabel: string }> = [
  { key: 'cannons', icon: '💣', label: 'Armas', cameraLabel: 'Canhões Laterais' },
  { key: 'ram', icon: '🗡️', label: 'Aríete', cameraLabel: 'Proa & Aríete' },
  { key: 'sail', icon: '⛵', label: 'Velas', cameraLabel: 'Mastros & Velas' },
  { key: 'armor', icon: '🛡️', label: 'Casco', cameraLabel: 'Blindagem & Casco' },
  { key: 'helm', icon: '☸', label: 'Leme', cameraLabel: 'Ponte do Capitão' },
  { key: 'skill', icon: '✨', label: 'Skill', cameraLabel: 'Relíquia Especial' },
  { key: 'accessory', icon: '🏮', label: 'Extras', cameraLabel: 'Acessórios de Convés' },
  { key: 'paint', icon: '🎨', label: 'Pintura', cameraLabel: 'Estilo & Bandeira' },
];

export class ShipyardScreen {
  private readonly root: HTMLDivElement;
  private readonly dragZone: HTMLDivElement;

  private readonly factionPill: HTMLButtonElement;
  private readonly openDiabloTreeBtn: HTMLButtonElement;
  private readonly treeBadgeEl: HTMLSpanElement;
  private readonly goldPill: HTMLSpanElement;
  private readonly xpPill: HTMLSpanElement;

  // Stage 1: Vigilante 8 / Twisted Metal 3D Turntable Faction Ship Selector
  private readonly v8ControlsWrap: HTMLDivElement;
  private readonly v8PrevBtn: HTMLButtonElement;
  private readonly v8NextBtn: HTMLButtonElement;
  private readonly v8Strip: HTMLDivElement;
  private readonly v8Panel: HTMLElement;
  private readonly v8ClassBadge: HTMLSpanElement;
  private readonly v8FactionTag: HTMLSpanElement;
  private readonly v8HullName: HTMLHeadingElement;
  private readonly v8HullSub: HTMLParagraphElement;
  private readonly v8HullMotto: HTMLParagraphElement;
  private readonly v8BarSpeed: HTMLDivElement;
  private readonly v8BarArmor: HTMLDivElement;
  private readonly v8BarFire: HTMLDivElement;
  private readonly v8BarHandling: HTMLDivElement;
  private readonly v8ValSpeed: HTMLSpanElement;
  private readonly v8ValArmor: HTMLSpanElement;
  private readonly v8ValFire: HTMLSpanElement;
  private readonly v8ValHandling: HTMLSpanElement;
  private readonly v8Hardpoints: HTMLDivElement;
  private readonly v8ConfirmBtn: HTMLButtonElement;
  private readonly v8SailBtn: HTMLButtonElement;

  // Stage 2: Need for Speed Modular Garage + Non-Selectable P -> M -> G Hull Upgrade Track
  private readonly garageFocusPill: HTMLDivElement;
  private readonly garagePanel: HTMLElement;
  private readonly garageHullBadge: HTMLSpanElement;
  private readonly garageHullNameSub: HTMLParagraphElement;
  private readonly hullUpgradeBox: HTMLDivElement;
  private readonly statHp: HTMLSpanElement;
  private readonly statSpeed: HTMLSpanElement;
  private readonly statGuns: HTMLSpanElement;
  private readonly statMass: HTMLSpanElement;
  private readonly statCrew: HTMLSpanElement;
  private readonly deltaHp: HTMLSpanElement;
  private readonly deltaSpeed: HTMLSpanElement;
  private readonly deltaGuns: HTMLSpanElement;
  private readonly deltaMass: HTMLSpanElement;
  private readonly garageTabsRow: HTMLDivElement;
  private readonly garagePartsPane: HTMLDivElement;
  private readonly garagePartsList: HTMLDivElement;
  private readonly garagePaintPane: HTMLDivElement;

  private readonly nickInput: HTMLInputElement;
  private readonly previewFlagSlot: HTMLDivElement;
  private readonly previewNickEl: HTMLSpanElement;
  private readonly hullRow: HTMLDivElement;
  private readonly sailRow: HTMLDivElement;
  private readonly stripeRow: HTMLDivElement;
  private readonly trimRow: HTMLDivElement;
  private readonly flagPaletteRow: HTMLDivElement;
  private readonly flagPatternRow: HTMLDivElement;
  private readonly flagEmblemRow: HTMLDivElement;

  private readonly statusBanner: HTMLDivElement;
  private readonly v8StatusBanner: HTMLDivElement;
  private readonly sailBtn: HTMLButtonElement;
  private readonly diabloTree: DiabloTechTreeModal;

  private profile: CaptainProfile | null = null;
  private captainName = 'Capitão';
  private flag: ShipFlag = { ...DEFAULT_PLAYER_FLAG };
  private shipStyle: ShipStyle = { ...DEFAULT_SHIP_STYLE };
  private faction: FactionId = 'corsairs';
  private previewFaction: FactionId = 'corsairs';
  private loadout: ShipLoadout = {
    version: 2,
    faction: 'corsairs',
    hullId: 'corsair_p',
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
  private hoverLoadout: ShipLoadout | null = null;
  private stage: ShipyardStage = 'garage';
  private garageTab: GarageTab = 'cannons';

  private visible = false;
  private busy = false;

  // Pointer drag orbit on 3D canvas
  private pointerDown = false;
  private lastDragX = 0;

  constructor(
    container: HTMLElement,
    private auth: AuthService,
    private callbacks: ShipyardCallbacks
  ) {
    this.root = document.createElement('div');
    this.root.className = 'shipyard-overlay hidden';
    this.root.innerHTML = `
      <div class="shipyard-drag-zone" data-el="dragZone">
        <div class="shipyard-top-bar">
          <div class="shipyard-top-left-btns">
            <button type="button" class="shipyard-faction-pill" data-el="factionPill" title="Trocar de Facção (Palco 3D)">
              ⚔️ Corsários · Trocar Facção
            </button>
            <button type="button" class="shipyard-diablo-btn" data-el="openDiabloTreeBtn" title="Abrir Árvore de Tecnologias Completa (Tecla T)">
              🌳 Árvore de Techs
              <span class="diablo-ready-badge hidden" data-el="treeBadge">0</span>
            </button>
          </div>

          <div class="shipyard-economy-strip">
            <span class="shipyard-econ-pill gold" data-el="goldPill">🪙 0 Gold</span>
            <span class="shipyard-econ-pill xp" data-el="xpPill">⭐ 0 XP · Pat. 1</span>
          </div>
        </div>

        <!-- Stage 1: Vigilante 8 / Twisted Metal 3D Turntable Faction Selection -->
        <div class="v8-viewport-controls hidden" data-el="v8ControlsWrap">
          <button type="button" class="v8-arrow-btn left" data-el="v8PrevBtn" aria-label="Facção Anterior" title="Facção Anterior (←)">◀</button>
          <button type="button" class="v8-arrow-btn right" data-el="v8NextBtn" aria-label="Próxima Facção" title="Próxima Facção (→)">▶</button>
          <div class="v8-hull-strip" data-el="v8Strip"></div>
        </div>

        <!-- Stage 2: Need for Speed Camera Focus Indicator -->
        <div class="nfs-focus-pill" data-el="garageFocusPill">
          Arraste para girar 360° · Roda do mouse dá zoom
        </div>
      </div>

      <!-- Stage 1 Right Panel: Vigilante 8 / Twisted Metal Faction Spec Sheet -->
      <aside class="shipyard-panel v8-spec-panel hidden" data-el="v8Panel" role="dialog" aria-label="Seleção de Facção">
        <div class="v8-spec-header">
          <div class="v8-kicker-row">
            <span class="v8-class-badge" data-el="v8ClassBadge">CASCO P · INICIAL</span>
            <span class="v8-faction-tag" data-el="v8FactionTag">⚔️ Corsários</span>
          </div>
          <h2 class="v8-hull-name" data-el="v8HullName">Corsários do Caribe</h2>
          <p class="v8-hull-sub" data-el="v8HullSub">Escuna Relâmpago · Casco P</p>
          <p class="v8-hull-motto" data-el="v8HullMotto">Vento nas velas, rajada na lateral.</p>
        </div>

        <div class="v8-bars-box">
          <div class="v8-bar-row">
            <div class="v8-bar-head"><span>⚡ VELOCIDADE</span><strong data-el="v8ValSpeed">94</strong></div>
            <div class="v8-bar-track"><div class="v8-bar-fill speed" data-el="v8BarSpeed" style="width:94%"></div></div>
          </div>
          <div class="v8-bar-row">
            <div class="v8-bar-head"><span>🛡️ BLINDAGEM</span><strong data-el="v8ValArmor">42</strong></div>
            <div class="v8-bar-track"><div class="v8-bar-fill armor" data-el="v8BarArmor" style="width:42%"></div></div>
          </div>
          <div class="v8-bar-row">
            <div class="v8-bar-head"><span>💣 PODER DE FOGO</span><strong data-el="v8ValFire">48</strong></div>
            <div class="v8-bar-track"><div class="v8-bar-fill fire" data-el="v8BarFire" style="width:48%"></div></div>
          </div>
          <div class="v8-bar-row">
            <div class="v8-bar-head"><span>🌀 MANOBRA</span><strong data-el="v8ValHandling">96</strong></div>
            <div class="v8-bar-track"><div class="v8-bar-fill handling" data-el="v8BarHandling" style="width:96%"></div></div>
          </div>
        </div>

        <div class="v8-hardpoints-section">
          <div class="v8-section-lbl">BÔNUS DA FACÇÃO & EVOLUÇÃO DO CASCO</div>
          <div class="v8-hardpoints-grid" data-el="v8Hardpoints"></div>
        </div>

        <div class="auth-status hidden" data-el="v8StatusBanner" role="alert"></div>

        <div class="shipyard-actions">
          <button type="button" class="v8-customize-cta" data-el="v8ConfirmBtn">
            ✓ Escolher Facção & Ir à Garagem ▶
          </button>
          <button type="button" class="auth-submit-btn shipyard-sail-btn" data-el="v8SailBtn">
            <span class="auth-btn-label">⚓ Zarpar Agora</span>
          </button>
          <button type="button" class="secondary-btn shipyard-logout-btn" data-el="v8LogoutBtn">
            Sair
          </button>
        </div>
      </aside>

      <!-- Stage 2 Right Panel: Need for Speed Modular Garage -->
      <aside class="shipyard-panel nfs-garage-panel" data-el="garagePanel" role="dialog" aria-label="Garagem Modular">
        <div class="shipyard-header">
          <div>
            <div class="nfs-title-row">
              <h2 class="shipyard-title">GARAGEM MODULAR</h2>
              <span class="nfs-hull-pill" data-el="garageHullBadge">Casco P</span>
            </div>
            <p class="shipyard-sub" data-el="garageHullNameSub">Escuna Relâmpago · Evolua P → M → G na Árvore</p>
          </div>
          <button type="button" class="auth-random-flag-btn" data-el="randomAllBtn" title="Sortear cores e bandeira">
            🎲
          </button>
        </div>

        <div class="builder-stats-bar cols-5 nfs-stats-bar">
          <div class="builder-stat">
            <span class="builder-stat-lbl">HP</span>
            <strong data-el="statHp">900</strong>
            <span class="nfs-stat-delta" data-el="deltaHp"></span>
          </div>
          <div class="builder-stat">
            <span class="builder-stat-lbl">Vel.</span>
            <strong data-el="statSpeed">18 m/s</strong>
            <span class="nfs-stat-delta" data-el="deltaSpeed"></span>
          </div>
          <div class="builder-stat">
            <span class="builder-stat-lbl">Canhões</span>
            <strong data-el="statGuns">2</strong>
            <span class="nfs-stat-delta" data-el="deltaGuns"></span>
          </div>
          <div class="builder-stat">
            <span class="builder-stat-lbl">Peso</span>
            <strong data-el="statMass">12t</strong>
            <span class="nfs-stat-delta" data-el="deltaMass"></span>
          </div>
          <button type="button" class="builder-stat nfs-crew-stat-btn" data-el="crewStatBtn" title="Abrir ramo de Tripulação na Árvore de Techs">
            <span class="builder-stat-lbl">Trip. ↗</span>
            <strong data-el="statCrew">2 (+4/s)</strong>
            <span class="nfs-stat-delta"></span>
          </button>
        </div>

        <!-- Non-Selectable Hull Evolution Ladder: Casco P -> Casco M -> Casco G (Upgrades ONLY!) -->
        <div class="hull-upgrade-track-box" data-el="hullUpgradeBox"></div>

        <div class="nfs-cat-tabs" data-el="garageTabsRow" role="tablist"></div>

        <div class="shipyard-pane nfs-parts-pane" data-el="garagePartsPane">
          <div class="nfs-parts-list" data-el="garagePartsList"></div>
        </div>

        <div class="shipyard-pane hidden" data-el="garagePaintPane">
          <div class="shipyard-identity-box">
            <div class="shipyard-nameplate-preview">
              <div class="auth-flag-svg" data-el="previewFlagSlot"></div>
              <span class="shipyard-preview-nick" data-el="previewNick">Capitão</span>
            </div>
            <label class="auth-field">
              <span class="auth-label">Nick do Capitão</span>
              <input type="text" class="auth-input" data-el="nickInput" maxlength="24" minlength="2" autocomplete="nickname" />
            </label>
          </div>

          <div class="shipyard-group">
            <span class="shipyard-group-label">Madeira do Casco</span>
            <div class="shipyard-swatches cols-6" data-el="hullRow"></div>
          </div>
          <div class="shipyard-group">
            <span class="shipyard-group-label">Cor das Velas</span>
            <div class="shipyard-swatches cols-6" data-el="sailRow"></div>
          </div>
          <div class="shipyard-group">
            <span class="shipyard-group-label">Faixa das Velas</span>
            <div class="shipyard-swatches cols-6" data-el="stripeRow"></div>
          </div>
          <div class="shipyard-group">
            <span class="shipyard-group-label">Acabamento</span>
            <div class="shipyard-swatches cols-5" data-el="trimRow"></div>
          </div>
          <div class="shipyard-group">
            <span class="shipyard-group-label">Paleta da Bandeira</span>
            <div class="shipyard-swatches cols-6" data-el="flagPaletteRow"></div>
          </div>
          <div class="shipyard-group">
            <span class="shipyard-group-label">Padrão & Emblema</span>
            <div class="auth-flag-chips" data-el="flagPatternRow"></div>
            <div class="auth-flag-chips" data-el="flagEmblemRow" style="margin-top:6px"></div>
          </div>
        </div>

        <div class="auth-status hidden" data-el="statusBanner" role="alert"></div>

        <div class="shipyard-actions">
          <button type="button" class="auth-submit-btn shipyard-sail-btn" data-el="sailBtn">
            <span class="auth-btn-label">⚓ Zarpar com Este Navio</span>
          </button>
          <button type="button" class="secondary-btn shipyard-logout-btn" data-el="logoutBtn">
            Sair
          </button>
        </div>
      </aside>
    `;
    container.appendChild(this.root);

    const q = <T extends Element>(name: string): T => {
      const el = this.root.querySelector(`[data-el="${name}"]`);
      if (!el) throw new Error(`ShipyardScreen element missing: ${name}`);
      return el as T;
    };

    this.dragZone = q('dragZone');

    this.factionPill = q('factionPill');
    this.openDiabloTreeBtn = q('openDiabloTreeBtn');
    this.treeBadgeEl = q('treeBadge');
    this.goldPill = q('goldPill');
    this.xpPill = q('xpPill');

    this.v8ControlsWrap = q('v8ControlsWrap');
    this.v8PrevBtn = q('v8PrevBtn');
    this.v8NextBtn = q('v8NextBtn');
    this.v8Strip = q('v8Strip');
    this.v8Panel = q('v8Panel');
    this.v8ClassBadge = q('v8ClassBadge');
    this.v8FactionTag = q('v8FactionTag');
    this.v8HullName = q('v8HullName');
    this.v8HullSub = q('v8HullSub');
    this.v8HullMotto = q('v8HullMotto');
    this.v8BarSpeed = q('v8BarSpeed');
    this.v8BarArmor = q('v8BarArmor');
    this.v8BarFire = q('v8BarFire');
    this.v8BarHandling = q('v8BarHandling');
    this.v8ValSpeed = q('v8ValSpeed');
    this.v8ValArmor = q('v8ValArmor');
    this.v8ValFire = q('v8ValFire');
    this.v8ValHandling = q('v8ValHandling');
    this.v8Hardpoints = q('v8Hardpoints');
    this.v8ConfirmBtn = q('v8ConfirmBtn');
    this.v8SailBtn = q('v8SailBtn');

    this.garageFocusPill = q('garageFocusPill');
    this.garagePanel = q('garagePanel');
    this.garageHullBadge = q('garageHullBadge');
    this.garageHullNameSub = q('garageHullNameSub');
    this.hullUpgradeBox = q('hullUpgradeBox');
    this.statHp = q('statHp');
    this.statSpeed = q('statSpeed');
    this.statGuns = q('statGuns');
    this.statMass = q('statMass');
    this.statCrew = q('statCrew');
    this.deltaHp = q('deltaHp');
    this.deltaSpeed = q('deltaSpeed');
    this.deltaGuns = q('deltaGuns');
    this.deltaMass = q('deltaMass');
    this.garageTabsRow = q('garageTabsRow');
    this.garagePartsPane = q('garagePartsPane');
    this.garagePartsList = q('garagePartsList');
    this.garagePaintPane = q('garagePaintPane');

    this.nickInput = q('nickInput');
    this.previewFlagSlot = q('previewFlagSlot');
    this.previewNickEl = q('previewNick');
    this.hullRow = q('hullRow');
    this.sailRow = q('sailRow');
    this.stripeRow = q('stripeRow');
    this.trimRow = q('trimRow');
    this.flagPaletteRow = q('flagPaletteRow');
    this.flagPatternRow = q('flagPatternRow');
    this.flagEmblemRow = q('flagEmblemRow');

    this.statusBanner = q('statusBanner');
    this.v8StatusBanner = q('v8StatusBanner');
    this.sailBtn = q('sailBtn');

    // Prevent clicks from leaking to underlying gameplay canvas
    this.root.addEventListener('mousedown', (e) => e.stopPropagation());
    this.root.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
    this.dragZone.addEventListener('contextmenu', (e) => e.preventDefault());

    // Smooth mouse-wheel zoom inside the 3D Showroom / Garage
    this.dragZone.addEventListener(
      'wheel',
      (e) => {
        if (!this.visible) return;
        e.preventDefault();
        this.callbacks.onZoomWheel(Math.sign(e.deltaY));
      },
      { passive: false }
    );

    // 360° orbital camera drag on 3D canvas
    this.dragZone.addEventListener('pointerdown', (e) => {
      if (
        (e.target as HTMLElement).closest(
          'button, .shipyard-top-bar, .v8-hull-strip, .v8-arrow-btn, .nfs-focus-pill'
        )
      ) {
        return;
      }
      this.pointerDown = true;
      this.lastDragX = e.clientX;
      try {
        this.dragZone.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    });

    this.dragZone.addEventListener('pointermove', (e) => {
      if (!this.pointerDown) return;
      const dx = e.clientX - this.lastDragX;
      this.lastDragX = e.clientX;
      this.callbacks.onOrbitDrag(-dx * 0.0085);
    });

    const endDrag = (e: PointerEvent) => {
      if (!this.pointerDown) return;
      this.pointerDown = false;
      try {
        if (this.dragZone.hasPointerCapture(e.pointerId)) {
          this.dragZone.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
    };
    this.dragZone.addEventListener('pointerup', endDrag);
    this.dragZone.addEventListener('pointercancel', endDrag);

    // Keyboard shortcuts inside Shipyard (Left/Right cycle Factions on turntable, T opens Diablo Tech Tree)
    window.addEventListener('keydown', (e) => {
      if (!this.visible) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'KeyT') {
        e.preventDefault();
        if (this.diabloTree.isVisible) this.diabloTree.close();
        else this.openFullTechTree();
        return;
      }
      if (this.diabloTree.isVisible) return;
      if (this.stage === 'select_faction') {
        if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
          e.preventDefault();
          this.stepPreviewFaction(-1);
        } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
          e.preventDefault();
          this.stepPreviewFaction(1);
        } else if (e.code === 'Enter') {
          e.preventDefault();
          this.confirmSelectedFaction(false);
        }
      }
    });

    // Top bar actions
    this.factionPill.addEventListener('click', () => {
      this.previewFaction = this.faction;
      this.setStage('select_faction');
    });
    this.openDiabloTreeBtn.addEventListener('click', () => this.openFullTechTree());

    // Stage 1: Vigilante 8 Faction Turntable actions
    this.v8PrevBtn.addEventListener('click', () => this.stepPreviewFaction(-1));
    this.v8NextBtn.addEventListener('click', () => this.stepPreviewFaction(1));
    this.v8ConfirmBtn.addEventListener('click', () => this.confirmSelectedFaction(false));
    this.v8SailBtn.addEventListener('click', () => this.confirmSelectedFaction(true));
    q<HTMLButtonElement>('v8LogoutBtn').addEventListener('click', () => {
      if (!this.busy) this.callbacks.onSignOut();
    });

    // Stage 2: Need for Speed Garage actions
    q<HTMLButtonElement>('crewStatBtn').addEventListener('click', () => {
      const nextCrew = FACTIONS[this.faction].techTree.find(
        (n) => isCrewTechPart(n.partId) && !(this.profile?.owned_parts[this.faction] ?? []).includes(n.partId)
      );
      this.openFullTechTree(nextCrew?.partId ?? 'crew_carpenters');
    });

    this.nickInput.addEventListener('input', () => {
      const clean = this.nickInput.value.trim();
      this.captainName = clean.length > 0 ? clean.slice(0, 24) : 'Capitão';
      this.previewNickEl.textContent = this.captainName;
      this.emitPreview();
    });

    q<HTMLButtonElement>('randomAllBtn').addEventListener('click', () => {
      this.flag = createRandomPlayerFlag();
      this.shipStyle = createRandomShipStyle();
      this.syncStylePickers();
      this.emitPreview();
    });

    this.sailBtn.addEventListener('click', () => void this.handleSail());
    q<HTMLButtonElement>('logoutBtn').addEventListener('click', () => {
      if (!this.busy) this.callbacks.onSignOut();
    });

    // Diablo Full Tech Tree Modal (1º Libera com XP -> 2º Compra / Evolui com Gold -> Equipa na Garagem!)
    this.diabloTree = new DiabloTechTreeModal(this.root, {
      onResearch: async (partId) => {
        await this.handleResearchTech(partId);
      },
      onBuy: async (partId) => {
        await this.handleBuyPart(partId, true);
      },
      onEquipPart: (partId) => {
        const slot = getPartLoadoutSlot(partId);
        if (!slot) return;
        this.equipPartInSlot(slot, partId);
        this.setStage('garage', slot);
        this.showStatus('success', `${PARTS_CATALOG[partId].icon} ${PARTS_CATALOG[partId].name} equipado na Garagem!`);
      },
      onSwitchFaction: () => {
        this.previewFaction = this.faction;
        this.setStage('select_faction');
      },
      onClose: () => {
        // Keep current stage active
      },
    });

    this.buildGarageTabs();
    this.buildStylePickers();
  }

  private buildGarageTabs(): void {
    this.garageTabsRow.innerHTML = '';
    for (const tab of GARAGE_TABS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'tab';
      btn.className = 'nfs-cat-tab';
      btn.dataset.tab = tab.key;
      btn.innerHTML = `<span class="nfs-cat-icon">${tab.icon}</span><span class="nfs-cat-lbl">${tab.label}</span>`;
      btn.addEventListener('click', () => this.setGarageTab(tab.key));
      this.garageTabsRow.appendChild(btn);
    }
  }

  private stepPreviewFaction(dir: -1 | 1): void {
    const idx = Math.max(
      0,
      FACTION_LIST.findIndex((f) => f.id === this.previewFaction)
    );
    const next = FACTION_LIST[(idx + dir + FACTION_LIST.length) % FACTION_LIST.length];
    this.setPreviewFaction(next.id);
  }

  private setPreviewFaction(fid: FactionId): void {
    this.previewFaction = fid;
    this.renderVigilanteFactionSelector();
    this.emitPreview();
  }

  private confirmSelectedFaction(sailImmediately: boolean): void {
    if (!this.profile) return;
    const nextFaction = this.previewFaction;

    // Save current faction's draft loadout before switching
    const nextBlueprints = { ...this.profile.ship_blueprints, [this.faction]: this.loadout };
    this.profile = {
      ...this.profile,
      faction_id: nextFaction,
      faction_selected: true,
      ship_blueprints: nextBlueprints,
    };
    this.faction = nextFaction;
    this.loadout = getActiveLoadoutForProfile(this.profile, nextFaction);
    this.hoverLoadout = null;

    // Apply signature faction palette if player is still on default stripe
    const fDef = FACTIONS[nextFaction];
    if (this.shipStyle.sailStripe === DEFAULT_SHIP_STYLE.sailStripe) {
      this.shipStyle = {
        ...this.shipStyle,
        hullTint: fDef.defaultHullTint,
        sailColor: fDef.defaultSailColor,
        sailStripe: fDef.defaultSailStripe,
      };
    }

    if (sailImmediately) {
      this.setStage('garage', this.garageTab);
      void this.handleSail();
      return;
    }

    this.setStage('garage', 'cannons');
    this.showStatus(
      'success',
      `${fDef.badgeIcon} ${fDef.name} selecionada! Customize armas, aríete e evolua seu casco (P → M → G).`
    );

    const snapshot = this.profile;
    void this.auth
      .saveCustomization(snapshot, this.captainName, this.flag, this.shipStyle, nextFaction, this.loadout)
      .then((res) => {
        if (res.ok && this.profile && this.faction === nextFaction) {
          this.profile = { ...this.profile, faction_id: nextFaction, faction_selected: true };
        }
      });
  }

  private setStage(nextStage: ShipyardStage, focusGarageTab?: GarageTab): void {
    this.stage = nextStage;
    this.hoverLoadout = null;
    if (focusGarageTab) {
      this.garageTab = focusGarageTab;
    }

    const isSelectFaction = nextStage === 'select_faction';
    this.v8ControlsWrap.classList.toggle('hidden', !isSelectFaction);
    this.v8Panel.classList.toggle('hidden', !isSelectFaction);
    this.garagePanel.classList.toggle('hidden', isSelectFaction);
    this.garageFocusPill.classList.toggle('hidden', isSelectFaction);

    if (isSelectFaction) {
      this.callbacks.onCameraFocusChange('turntable');
    } else {
      this.callbacks.onCameraFocusChange(this.garageTab);
    }

    this.syncAll();
    this.emitPreview();
  }

  private setGarageTab(tab: GarageTab): void {
    this.garageTab = tab;
    this.hoverLoadout = null;
    this.garageTabsRow.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tab);
    });
    const isPaint = tab === 'paint';
    this.garagePartsPane.classList.toggle('hidden', isPaint);
    this.garagePaintPane.classList.toggle('hidden', !isPaint);

    if (this.stage === 'garage') {
      this.callbacks.onCameraFocusChange(tab);
    }
    this.syncGarageFocusPill();
    this.syncStatsWithDelta(null);
    if (!isPaint) {
      this.renderGarageSlotCards(tab);
    }
    this.emitPreview();
  }

  private equipPartInSlot(slot: LoadoutSlotKey, partId: PartId | null): void {
    if (partId !== null) {
      const owned = this.profile?.owned_parts[this.faction] ?? [];
      if (!owned.includes(partId)) return;
    } else if (slot !== 'skill' && slot !== 'accessory') {
      return;
    }
    this.loadout = {
      ...this.loadout,
      slots: {
        ...this.loadout.slots,
        [slot]: partId,
      },
    };
    this.hoverLoadout = null;
    this.persistDraftLoadoutInMemory();
    this.syncAll();
    this.emitPreview();
  }

  private persistDraftLoadoutInMemory(): void {
    if (!this.profile) return;
    this.profile = {
      ...this.profile,
      ship_blueprints: {
        ...this.profile.ship_blueprints,
        [this.faction]: this.loadout,
      },
    };
  }

  /** Stage 1 (Vigilante 8 / Twisted Metal Turntable): Compare and pick Faction — hull class is strictly your earned tier! */
  private renderVigilanteFactionSelector(): void {
    const fDef = FACTIONS[this.previewFaction];
    const ownedForF = this.profile?.owned_parts[this.previewFaction] ?? [];
    const hullSize = getHighestOwnedHullSize(ownedForF);
    const hull = HULL_MODELS[getDefaultHullForFaction(this.previewFaction, hullSize)];
    const badge = CLASS_BADGES[hullSize];

    this.v8ClassBadge.textContent = badge.label;
    this.v8ClassBadge.className = `v8-class-badge size-${badge.tone}`;
    this.v8FactionTag.innerHTML = `<span style="color:${fDef.primaryColor}">${fDef.badgeIcon} ${fDef.name}</span>`;
    this.v8HullName.textContent = fDef.name;
    this.v8HullSub.textContent = `${hull.name} · Casco ${hullSize} (${hull.cannonPairs * 2} Canhões · ${hull.mastCount} Mastro${hull.mastCount > 1 ? 's' : ''})`;
    this.v8HullMotto.textContent = fDef.description;

    this.v8BarSpeed.style.width = `${hull.showroomBars.speed}%`;
    this.v8BarArmor.style.width = `${hull.showroomBars.armor}%`;
    this.v8BarFire.style.width = `${hull.showroomBars.firepower}%`;
    this.v8BarHandling.style.width = `${hull.showroomBars.handling}%`;
    this.v8ValSpeed.textContent = String(hull.showroomBars.speed);
    this.v8ValArmor.textContent = String(hull.showroomBars.armor);
    this.v8ValFire.textContent = String(hull.showroomBars.firepower);
    this.v8ValHandling.textContent = String(hull.showroomBars.handling);

    const tier4Apex = fDef.techTree
      .filter((n) => n.tier === 4 && !isHullUpgradePart(n.partId) && !isCrewTechPart(n.partId))
      .slice(0, 2)
      .map((n) => `${PARTS_CATALOG[n.partId].icon} ${PARTS_CATALOG[n.partId].name}`)
      .join(' · ');

    this.v8Hardpoints.innerHTML = `
      <div class="v8-hp-chip"><span>⚡ Velocidade</span><strong>${Math.round(fDef.speedMult * 100)}%</strong></div>
      <div class="v8-hp-chip"><span>🛡️ Resistência</span><strong>${Math.round(fDef.hpMult * 100)}%</strong></div>
      <div class="v8-hp-chip"><span>💣 Cadência</span><strong>${Math.round(fDef.fireRateMult * 100)}%</strong></div>
      <div class="v8-hp-chip"><span>🗡️ Aríete</span><strong>${Math.round(fDef.ramMult * 100)}%</strong></div>
      <div class="v8-hp-chip"><span>⬆ Evolução</span><strong>Casco P → M → G</strong></div>
      <div class="v8-hp-chip"><span>👑 Ápice</span><strong>${tier4Apex}</strong></div>
    `;

    // Bottom Vigilante 8 Faction Selector Strip (Corsários / Armada Imperial / Frota Amaldiçoada)
    this.v8Strip.innerHTML = '';
    for (const f of FACTION_LIST) {
      const fOwned = this.profile?.owned_parts[f.id] ?? [];
      const fSize = getHighestOwnedHullSize(fOwned);
      const isSelected = f.id === this.previewFaction;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `v8-hull-card size-${fSize.toLowerCase()}${isSelected ? ' active' : ''}`;
      card.innerHTML = `
        <div class="v8-card-top">
          <span class="v8-card-size">${f.badgeIcon} FACÇÃO</span>
          <span class="v8-card-model">Casco ${fSize}</span>
        </div>
        <div class="v8-card-name" style="color:${f.primaryColor}">${f.name}</div>
        <div class="v8-card-specs">
          <span>⚡${Math.round(f.speedMult * 100)}%</span>
          <span>🛡️${Math.round(f.hpMult * 100)}%</span>
          <span>🗡️${Math.round(f.ramMult * 100)}%</span>
        </div>
      `;
      card.addEventListener('click', () => this.setPreviewFaction(f.id));
      this.v8Strip.appendChild(card);
    }
  }

  /** Renders the non-selectable P -> M -> G permanent Hull Upgrade Ladder inside the Need for Speed Garage! */
  private renderHullUpgradeLadder(): void {
    if (!this.profile) return;
    const unlocked = this.profile.unlocked_techs[this.faction] ?? [];
    const owned = this.profile.owned_parts[this.faction] ?? [];
    const gold = this.profile.gold_bank;
    const xp = this.profile.faction_xp[this.faction] ?? 0;
    const curSize = getHighestOwnedHullSize(owned);

    const stepState = (sz: HullSizeClass): string => {
      if (sz === curSize) return 'current';
      if (sz === 'P' || (sz === 'M' && curSize === 'G')) return 'done';
      return 'locked';
    };

    const nextUpgradeId: PartId | null =
      curSize === 'P' ? 'hull_class_m' : curSize === 'M' ? 'hull_class_g' : null;

    let actionHtml = '';
    if (!nextUpgradeId) {
      actionHtml = `<div class="hull-upgrade-max-ribbon">👑 CASCO MÁXIMO ATINGIDO · CLASSE G (6 CANHÕES · 3 MASTROS)</div>`;
    } else {
      const nextSize: HullSizeClass = nextUpgradeId === 'hull_class_m' ? 'M' : 'G';
      const nextHull = HULL_MODELS[getDefaultHullForFaction(this.faction, nextSize)];
      const node = FACTIONS[this.faction].techTree.find((n) => n.partId === nextUpgradeId);
      const isResearched = unlocked.includes(nextUpgradeId);
      const researchCheck = canResearchTechNode(this.faction, nextUpgradeId, unlocked, xp);
      const buyCheck = canBuyGaragePart(this.faction, nextUpgradeId, unlocked, owned, gold);

      if (isResearched) {
        const price = node?.unlockGold ?? buyCheck.price;
        const canAfford = buyCheck.ok && !this.busy;
        actionHtml = `
          <button type="button" class="nfs-btn buy hull-up-cta" data-act="buy-hull" ${canAfford ? '' : 'disabled'}>
            ${
              canAfford
                ? `⬆ Evoluir p/ Casco ${nextSize} (${nextHull.cannonPairs * 2} Canhões · ${nextHull.mastCount} Mastros) · 🪙 ${price}`
                : `⬆ Casco ${nextSize}: 🪙 ${price} Gold (${buyCheck.reason ?? 'Gold insuficiente'})`
            }
          </button>
        `;
      } else {
        const reqXp = node?.unlockXp ?? 340;
        const reqGold = node?.unlockGold ?? 480;
        actionHtml = `
          <button type="button" class="nfs-btn tree hull-up-cta${researchCheck.ok ? ' ready' : ''}" data-act="tree-hull">
            ${
              researchCheck.ok
                ? `🌳 Liberar Upgrade Casco ${nextSize} na Árvore (⭐ ${reqXp} XP)`
                : `🔒 Evoluir p/ Casco ${nextSize} na Árvore · ⭐ ${reqXp} XP → 🪙 ${reqGold}`
            }
          </button>
        `;
      }
    }

    this.hullUpgradeBox.innerHTML = `
      <div class="hull-up-head">
        <span class="hull-up-title">⬆ EVOLUÇÃO DO CASCO</span>
        <span class="hull-up-sub">Upgrade permanente</span>
      </div>
      <div class="hull-up-steps" aria-label="Progresso de Upgrade do Casco">
        <span class="hull-step ${stepState('P')}"><strong>P</strong><small>2 Canhões</small></span>
        <span class="hull-step-arrow">→</span>
        <span class="hull-step ${stepState('M')}"><strong>M</strong><small>4 Canhões</small></span>
        <span class="hull-step-arrow">→</span>
        <span class="hull-step ${stepState('G')}"><strong>G</strong><small>6 Canhões</small></span>
      </div>
      ${actionHtml}
    `;

    const cta = this.hullUpgradeBox.querySelector<HTMLButtonElement>('[data-act]');
    if (cta && nextUpgradeId) {
      const nextSize: HullSizeClass = nextUpgradeId === 'hull_class_m' ? 'M' : 'G';
      // Hovering the upgrade CTA previews the stat jump (+HP, +Canhões, +Peso) without letting you select it!
      cta.addEventListener('pointerenter', () => {
        const previewUpgradeLo: ShipLoadout = {
          ...this.loadout,
          hullId: getDefaultHullForFaction(this.faction, nextSize),
        };
        this.syncStatsWithDelta(previewUpgradeLo);
      });
      cta.addEventListener('pointerleave', () => {
        this.syncStatsWithDelta(this.hoverLoadout);
      });
      cta.addEventListener('click', () => {
        if (cta.dataset.act === 'buy-hull') {
          void this.handleBuyPart(nextUpgradeId, true);
        } else {
          this.openFullTechTree(nextUpgradeId);
        }
      });
    }
  }

  private renderGarageSlotCards(slot: LoadoutSlotKey): void {
    if (!this.profile) return;
    const unlocked = this.profile.unlocked_techs[this.faction] ?? [];
    const owned = this.profile.owned_parts[this.faction] ?? [];
    const gold = this.profile.gold_bank;
    const xp = this.profile.faction_xp[this.faction] ?? 0;

    const slotParts = getFactionPartList(this.faction)
      .filter((id) => getPartLoadoutSlot(id) === slot)
      .sort((a, b) => PARTS_CATALOG[a].tier - PARTS_CATALOG[b].tier);

    const activePartId = this.loadout.slots[slot];
    this.garagePartsList.innerHTML = '';

    // Optional empty card for Skill Relic & Deck Accessories
    if (slot === 'skill' || slot === 'accessory') {
      const isNone = activePartId === null;
      const noneCard = document.createElement('div');
      noneCard.className = `nfs-part-card state-owned${isNone ? ' equipped' : ''}`;
      noneCard.innerHTML = `
        <div class="nfs-part-head">
          <span class="nfs-part-icon">∅</span>
          <div class="nfs-part-titles">
            <div class="nfs-part-name">Sem ${slot === 'skill' ? 'Relíquia' : 'Acessório Extra'}</div>
            <div class="nfs-part-tier">Remove peso extra do convés</div>
          </div>
          ${isNone ? `<span class="nfs-state-badge equipped">✓ Ativo</span>` : ''}
        </div>
        <div class="nfs-part-actions">
          ${
            isNone
              ? `<span class="nfs-equipped-note">Slot vazio</span>`
              : `<button type="button" class="nfs-btn equip">Desequipar</button>`
          }
        </div>
      `;
      noneCard.addEventListener('pointerenter', () => this.setHoverSlotPreview(slot, null));
      noneCard.addEventListener('pointerleave', () => this.clearHoverSlotPreview());
      noneCard.querySelector('.nfs-btn')?.addEventListener('click', () => this.equipPartInSlot(slot, null));
      this.garagePartsList.appendChild(noneCard);
    }

    for (const pid of slotParts) {
      const spec = PARTS_CATALOG[pid];
      const node = FACTIONS[this.faction].techTree.find((n) => n.partId === pid);
      const isEquipped = activePartId === pid;
      const isOwned = owned.includes(pid);
      const isResearched = unlocked.includes(pid);
      const buyCheck = canBuyGaragePart(this.faction, pid, unlocked, owned, gold);
      const researchCheck = canResearchTechNode(this.faction, pid, unlocked, xp);

      const cardState = isEquipped
        ? 'equipped'
        : isOwned
          ? 'owned'
          : isResearched
            ? 'buyable'
            : 'locked';

      const chips: string[] = [];
      if (spec.cannon) {
        chips.push(`⚔ ${spec.cannon.damage}×${spec.cannon.barrels}`);
        chips.push(`⏱ ${(1 / spec.cannon.fireInterval).toFixed(1)}/s`);
        chips.push(`🎯 ${spec.cannon.range}m`);
      }
      if (spec.ramDamageBonus) {
        chips.push(`🗡 +${Math.round(spec.ramDamageBonus * 100)}% Aríete`);
      }
      if (spec.sailArea) {
        chips.push(`⛵ +${spec.sailArea} Vela`);
      }
      if (spec.turnBonus) {
        chips.push(`🌀 +${Math.round(spec.turnBonus * 100)}% Giro`);
      }
      if (spec.accelBonus) {
        chips.push(`⚡ +${spec.accelBonus.toFixed(1)} Acel.`);
      }
      if (spec.isHelm) {
        chips.push(`👥 Até ${spec.crewCapacity ?? 2} trip.`);
      }
      if (spec.regenPerSec) {
        chips.push(`💚 +${spec.regenPerSec} HP/s`);
      }
      if (spec.hp > 0) {
        chips.push(`❤️ ${spec.hp} HP`);
      }
      chips.push(`⚖ ${spec.mass}t`);

      const skills = [...(spec.skill ? [spec.skill] : []), ...(spec.grantedSkills ?? [])];
      for (const sk of skills) {
        chips.push(`${SKILL_SHORT_BADGES[sk].icon} ${SKILL_SHORT_BADGES[sk].name}`);
      }

      const card = document.createElement('div');
      card.className = `nfs-part-card state-${cardState}${isEquipped ? ' equipped' : ''}`;

      const badgeHtml = isEquipped
        ? `<span class="nfs-state-badge equipped">✓ Equipado</span>`
        : isOwned
          ? `<span class="nfs-state-badge owned">Na Garagem</span>`
          : isResearched
            ? `<span class="nfs-state-badge buyable">🛒 Liberado</span>`
            : `<span class="nfs-state-badge locked">🔒 Árvore</span>`;

      let actionHtml = '';
      if (isEquipped) {
        actionHtml = `<span class="nfs-equipped-note">Montado no navio</span>`;
      } else if (isOwned) {
        actionHtml = `<button type="button" class="nfs-btn equip" data-act="equip">🔧 Equipar</button>`;
      } else if (isResearched) {
        const price = node?.unlockGold ?? buyCheck.price;
        const canAfford = buyCheck.ok && !this.busy;
        actionHtml = `<button type="button" class="nfs-btn buy" data-act="buy" ${canAfford ? '' : 'disabled'}>
          ${canAfford ? `🛒 Comprar & Equipar · 🪙 ${price}` : `🪙 ${price} Gold (${buyCheck.reason ?? 'Gold insuficiente'})`}
        </button>`;
      } else {
        const reqXp = node?.unlockXp ?? 0;
        const reqPrice = node?.unlockGold ?? 0;
        actionHtml = `<button type="button" class="nfs-btn tree${researchCheck.ok ? ' ready' : ''}" data-act="tree">
          ${researchCheck.ok ? `🌳 Liberar Agora na Árvore (⭐ ${reqXp} XP)` : `🔒 Abrir na Árvore · ⭐ ${reqXp} XP → 🪙 ${reqPrice}`}
        </button>`;
      }

      card.innerHTML = `
        <div class="nfs-part-head">
          <span class="nfs-part-icon" style="border-color:${spec.accentColor}">${spec.icon}</span>
          <div class="nfs-part-titles">
            <div class="nfs-part-name">${spec.name}</div>
            <div class="nfs-part-tier">TIER ${TIER_ROMAN[spec.tier]}</div>
          </div>
          ${badgeHtml}
        </div>
        <p class="nfs-part-desc">${spec.shortDesc}</p>
        <div class="nfs-part-chips">${chips.map((c) => `<span>${c}</span>`).join('')}</div>
        <div class="nfs-part-actions">${actionHtml}</div>
      `;

      // Live Need-for-Speed 3D showroom preview + green/red stat delta on hover!
      card.addEventListener('pointerenter', () => this.setHoverSlotPreview(slot, pid));
      card.addEventListener('pointerleave', () => this.clearHoverSlotPreview());

      const actBtn = card.querySelector<HTMLButtonElement>('[data-act]');
      actBtn?.addEventListener('click', () => {
        const act = actBtn.dataset.act;
        if (act === 'equip') {
          this.equipPartInSlot(slot, pid);
        } else if (act === 'buy') {
          void this.handleBuyPart(pid, true);
        } else if (act === 'tree') {
          this.openFullTechTree(pid);
        }
      });

      this.garagePartsList.appendChild(card);
    }
  }

  private setHoverSlotPreview(slot: LoadoutSlotKey, partId: PartId | null): void {
    if (this.stage !== 'garage') return;
    if (this.loadout.slots[slot] === partId) {
      this.clearHoverSlotPreview();
      return;
    }
    this.hoverLoadout = {
      ...this.loadout,
      slots: {
        ...this.loadout.slots,
        [slot]: partId,
      },
    };
    this.syncStatsWithDelta(this.hoverLoadout);
    this.emitPreview();
  }

  private clearHoverSlotPreview(): void {
    if (!this.hoverLoadout) return;
    this.hoverLoadout = null;
    this.syncStatsWithDelta(null);
    this.emitPreview();
  }

  private syncGarageFocusPill(): void {
    const hull = HULL_MODELS[this.loadout.hullId];
    const tabMeta = GARAGE_TABS.find((t) => t.key === this.garageTab) ?? GARAGE_TABS[0];
    this.garageFocusPill.textContent =
      `Casco ${hull.sizeClass} · ${hull.name} · Foco: ${tabMeta.icon} ${tabMeta.cameraLabel} — Arraste 360° ou role p/ zoom`;
  }

  private syncStatsWithDelta(preview: ShipLoadout | null): void {
    const curMetrics = compileLoadoutMetrics(this.loadout, buildLoadoutModules(this.loadout));
    const owned = this.profile?.owned_parts[this.faction] ?? [];
    const crewInfo = computeCrewStats(owned, curMetrics.helmPartId);
    const totalRegen = crewInfo.regenPerSec + (curMetrics.bonusRegenPerSec ?? 0);

    const curGuns = curMetrics.portCannons.length + curMetrics.starboardCannons.length;
    this.statHp.textContent = String(curMetrics.maxHp);
    this.statSpeed.textContent = `${curMetrics.maxSpeed.toFixed(1)} m/s`;
    this.statGuns.textContent = `${curGuns} (${curMetrics.totalBarrels}c)`;
    this.statMass.textContent = `${curMetrics.mass.toFixed(1)}t`;
    this.statCrew.textContent = `${crewInfo.activeCrew} (+${totalRegen}/s)`;

    const renderDelta = (el: HTMLSpanElement, diff: number, unit = '', invertGood = false, decimals = 0) => {
      if (Math.abs(diff) < (decimals > 0 ? 0.05 : 0.5)) {
        el.textContent = '';
        el.className = 'nfs-stat-delta';
        return;
      }
      const good = invertGood ? diff < 0 : diff > 0;
      const sign = diff > 0 ? '+' : '';
      el.textContent = `${sign}${decimals > 0 ? diff.toFixed(decimals) : Math.round(diff)}${unit}`;
      el.className = `nfs-stat-delta ${good ? 'pos' : 'neg'}`;
    };

    if (!preview) {
      this.deltaHp.textContent = '';
      this.deltaSpeed.textContent = '';
      this.deltaGuns.textContent = '';
      this.deltaMass.textContent = '';
      return;
    }

    const nextMetrics = compileLoadoutMetrics(preview, buildLoadoutModules(preview));
    renderDelta(this.deltaHp, nextMetrics.maxHp - curMetrics.maxHp);
    renderDelta(this.deltaSpeed, nextMetrics.maxSpeed - curMetrics.maxSpeed, '', false, 1);
    renderDelta(this.deltaGuns, nextMetrics.totalBarrels - curMetrics.totalBarrels, 'c');
    renderDelta(this.deltaMass, nextMetrics.mass - curMetrics.mass, 't', true, 1);
  }

  private getDiabloTreeState(): DiabloTechTreeState {
    const activeFaction = this.stage === 'select_faction' ? this.previewFaction : this.faction;
    return {
      faction: activeFaction,
      unlocked: this.profile?.unlocked_techs[activeFaction] ?? [],
      owned: this.profile?.owned_parts[activeFaction] ?? [],
      gold: this.profile?.gold_bank ?? 0,
      xp: this.profile?.faction_xp[activeFaction] ?? 0,
      busy: this.busy,
    };
  }

  private openFullTechTree(focusPartId?: PartId): void {
    if (!this.profile) return;
    this.diabloTree.open(this.getDiabloTreeState(), focusPartId);
  }

  private async handleResearchTech(partId: PartId): Promise<void> {
    if (this.busy || !this.profile) return;
    const activeFaction = this.stage === 'select_faction' ? this.previewFaction : this.faction;
    this.busy = true;
    this.diabloTree.update(this.getDiabloTreeState());
    this.clearStatus();
    try {
      const res = await this.auth.researchFactionTech(this.profile, activeFaction, partId);
      if (!res.ok) {
        this.showStatus('error', res.message ?? 'Não foi possível liberar na Árvore.');
        return;
      }
      this.profile = res.profile;
      this.syncAll();
      const spec = PARTS_CATALOG[partId];
      this.showStatus(
        'success',
        isHullUpgradePart(partId)
          ? `${spec.icon} ${spec.name} liberado! Agora você pode evoluir seu casco com Gold na Garagem.`
          : `${spec.icon} ${spec.name} liberado na Árvore! Agora pode comprar com Gold na Garagem.`
      );
    } finally {
      this.busy = false;
      this.diabloTree.update(this.getDiabloTreeState());
    }
  }

  private async handleBuyPart(partId: PartId, autoEquip: boolean): Promise<void> {
    if (this.busy || !this.profile) return;
    const activeFaction = this.stage === 'select_faction' ? this.previewFaction : this.faction;
    this.busy = true;
    this.diabloTree.update(this.getDiabloTreeState());
    this.clearStatus();
    try {
      const res = await this.auth.buyGaragePart(this.profile, activeFaction, partId);
      if (!res.ok) {
        this.showStatus('error', res.message ?? 'Não foi possível comprar este acessório.');
        return;
      }
      this.profile = res.profile;
      const spec = PARTS_CATALOG[partId];

      if (isHullUpgradePart(partId)) {
        // Permanently evolve the faction's hull class (P -> M -> G) and persist immediately!
        const nextSize = getHighestOwnedHullSize(res.profile.owned_parts[activeFaction]);
        const nextHullId = getDefaultHullForFaction(activeFaction, nextSize);
        if (activeFaction === this.faction) {
          this.loadout = {
            ...this.loadout,
            hullId: nextHullId,
          };
          this.persistDraftLoadoutInMemory();
        }
        const saved = await this.auth.saveCustomization(
          this.profile,
          this.captainName,
          this.flag,
          this.shipStyle,
          this.faction,
          this.loadout
        );
        if (saved.ok) this.profile = saved.profile;
      } else if (autoEquip && activeFaction === this.faction) {
        const slot = getPartLoadoutSlot(partId);
        if (slot) {
          this.loadout = {
            ...this.loadout,
            slots: {
              ...this.loadout.slots,
              [slot]: partId,
            },
          };
          this.persistDraftLoadoutInMemory();
        }
      }

      this.syncAll();
      this.emitPreview();
      this.showStatus(
        'success',
        isHullUpgradePart(partId)
          ? `🚢 Casco evoluído permanentemente para Classe ${spec.isHullUpgrade}!`
          : isCrewTechPart(partId)
            ? `${spec.icon} ${spec.name} recrutada! Regeneração do navio aumentada.`
            : `${spec.icon} ${spec.name} comprado e equipado no navio!`
      );
    } finally {
      this.busy = false;
      this.diabloTree.update(this.getDiabloTreeState());
    }
  }

  private buildStylePickers(): void {
    const bindSwatches = (
      row: HTMLDivElement,
      items: Array<{ name: string; color: string; preview?: string }>,
      onPick: (color: string) => void
    ) => {
      row.innerHTML = '';
      for (const it of items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'auth-swatch-btn';
        btn.title = it.name;
        btn.dataset.value = it.color;
        btn.style.background = it.preview ?? it.color;
        btn.addEventListener('click', () => {
          onPick(it.color);
          this.syncStylePickers();
          this.emitPreview();
        });
        row.appendChild(btn);
      }
    };

    bindSwatches(this.hullRow, HULL_TINT_OPTIONS, (c) => {
      this.shipStyle = { ...this.shipStyle, hullTint: c };
    });
    bindSwatches(this.sailRow, SAIL_COLOR_OPTIONS, (c) => {
      this.shipStyle = { ...this.shipStyle, sailColor: c };
    });
    bindSwatches(this.stripeRow, SAIL_STRIPE_OPTIONS, (c) => {
      this.shipStyle = { ...this.shipStyle, sailStripe: c };
    });
    bindSwatches(this.trimRow, TRIM_COLOR_OPTIONS, (c) => {
      this.shipStyle = { ...this.shipStyle, trimColor: c };
    });

    this.flagPaletteRow.innerHTML = '';
    for (const p of FLAG_PALETTES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'auth-swatch-btn';
      btn.title = p.name;
      btn.dataset.bg = p.bg;
      btn.style.background = `linear-gradient(135deg, ${p.bg} 48%, ${p.secondary} 48%, ${p.secondary} 80%, ${p.emblemColor} 80%)`;
      btn.addEventListener('click', () => {
        this.flag = { ...this.flag, bg: p.bg, secondary: p.secondary, emblemColor: p.emblemColor };
        this.syncStylePickers();
        this.emitPreview();
      });
      this.flagPaletteRow.appendChild(btn);
    }

    this.flagPatternRow.innerHTML = '';
    for (const pat of FLAG_PATTERNS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'auth-chip-btn';
      btn.dataset.pattern = pat;
      btn.textContent = PATTERN_LABELS[pat];
      btn.addEventListener('click', () => {
        this.flag = { ...this.flag, pattern: pat };
        this.syncStylePickers();
        this.emitPreview();
      });
      this.flagPatternRow.appendChild(btn);
    }

    this.flagEmblemRow.innerHTML = '';
    for (const emb of FLAG_EMBLEMS) {
      const info = EMBLEM_ICONS[emb];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'auth-chip-btn emblem';
      btn.dataset.emblem = emb;
      btn.title = info.title;
      btn.textContent = info.glyph;
      btn.addEventListener('click', () => {
        this.flag = { ...this.flag, emblem: emb };
        this.syncStylePickers();
        this.emitPreview();
      });
      this.flagEmblemRow.appendChild(btn);
    }
  }

  private syncTopEconomyBar(): void {
    const shownFaction = this.stage === 'select_faction' ? this.previewFaction : this.faction;
    const fDef = FACTIONS[shownFaction];
    const xp = this.profile?.faction_xp[shownFaction] ?? 0;
    const gold = this.profile?.gold_bank ?? 0;
    const unlocked = this.profile?.unlocked_techs[shownFaction] ?? [];
    const rankInfo = computeFactionRank(xp);

    this.factionPill.innerHTML = `<span style="color:${fDef.primaryColor}">${fDef.badgeIcon} ${fDef.name}</span> · Trocar`;
    this.goldPill.textContent = `🪙 ${gold} Gold`;
    this.xpPill.textContent = `⭐ ${xp} XP · Pat. ${rankInfo.rank}`;

    const readyResearch = fDef.techTree.filter(
      (n) => !unlocked.includes(n.partId) && canResearchTechNode(shownFaction, n.partId, unlocked, xp).ok
    ).length;
    if (readyResearch > 0) {
      this.treeBadgeEl.textContent = String(readyResearch);
      this.treeBadgeEl.classList.remove('hidden');
    } else {
      this.treeBadgeEl.classList.add('hidden');
    }

    const hull = HULL_MODELS[this.loadout.hullId];
    this.garageHullBadge.textContent = `Casco ${hull.sizeClass}`;
    this.garageHullNameSub.textContent = `${hull.name} · Evolua seu casco P → M → G na Árvore`;
  }

  private syncStylePickers(): void {
    this.previewFlagSlot.innerHTML = renderFlagSvg(this.flag);
    this.previewNickEl.textContent = this.captainName;

    this.hullRow.querySelectorAll<HTMLButtonElement>('[data-value]').forEach((b) => {
      b.classList.toggle('selected', b.dataset.value === this.shipStyle.hullTint);
    });
    this.sailRow.querySelectorAll<HTMLButtonElement>('[data-value]').forEach((b) => {
      b.classList.toggle('selected', b.dataset.value === this.shipStyle.sailColor);
    });
    this.stripeRow.querySelectorAll<HTMLButtonElement>('[data-value]').forEach((b) => {
      b.classList.toggle('selected', b.dataset.value === this.shipStyle.sailStripe);
    });
    this.trimRow.querySelectorAll<HTMLButtonElement>('[data-value]').forEach((b) => {
      b.classList.toggle('selected', b.dataset.value === this.shipStyle.trimColor);
    });
    this.flagPaletteRow.querySelectorAll<HTMLButtonElement>('[data-bg]').forEach((b) => {
      b.classList.toggle('selected', b.dataset.bg === this.flag.bg);
    });
    this.flagPatternRow.querySelectorAll<HTMLButtonElement>('[data-pattern]').forEach((b) => {
      b.classList.toggle('selected', b.dataset.pattern === this.flag.pattern);
    });
    this.flagEmblemRow.querySelectorAll<HTMLButtonElement>('[data-emblem]').forEach((b) => {
      b.classList.toggle('selected', b.dataset.emblem === this.flag.emblem);
    });
  }

  private syncAll(): void {
    this.syncTopEconomyBar();
    this.syncStylePickers();
    this.renderVigilanteFactionSelector();
    this.renderHullUpgradeLadder();
    this.syncStatsWithDelta(this.hoverLoadout);
    this.syncGarageFocusPill();

    this.garageTabsRow.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === this.garageTab);
    });
    const isPaint = this.garageTab === 'paint';
    this.garagePartsPane.classList.toggle('hidden', isPaint);
    this.garagePaintPane.classList.toggle('hidden', !isPaint);
    if (this.garageTab !== 'paint') {
      this.renderGarageSlotCards(this.garageTab);
    }

    if (this.diabloTree.isVisible) {
      this.diabloTree.update(this.getDiabloTreeState());
    }
  }

  private emitPreview(): void {
    if (!this.visible) return;
    if (this.stage === 'select_faction' && this.profile) {
      const fLoadout = getActiveLoadoutForProfile(this.profile, this.previewFaction);
      const fOwned = this.profile.owned_parts[this.previewFaction] ?? [];
      const fDef = FACTIONS[this.previewFaction];
      const previewStyle: ShipStyle =
        this.previewFaction === this.faction
          ? this.shipStyle
          : {
              ...this.shipStyle,
              hullTint: fDef.defaultHullTint,
              sailColor: fDef.defaultSailColor,
              sailStripe: fDef.defaultSailStripe,
            };
      this.callbacks.onPreviewChange(this.captainName, this.flag, previewStyle, fLoadout, fOwned);
      return;
    }

    const owned = this.profile?.owned_parts[this.faction] ?? [];
    const activeLo = this.hoverLoadout ?? this.loadout;
    this.callbacks.onPreviewChange(this.captainName, this.flag, this.shipStyle, activeLo, owned);
  }

  show(profile: CaptainProfile): void {
    this.profile = profile;
    this.captainName = profile.captain_name;
    this.flag = { ...profile.flag_config };
    this.shipStyle = { ...profile.ship_config };
    this.faction = profile.faction_id;
    this.previewFaction = profile.faction_id;
    this.loadout = getActiveLoadoutForProfile(profile, this.faction);
    this.hoverLoadout = null;
    this.nickInput.value = profile.captain_name;

    this.visible = true;
    this.busy = false;
    this.sailBtn.disabled = false;
    this.v8SailBtn.disabled = false;
    this.sailBtn.classList.remove('loading');
    this.v8SailBtn.classList.remove('loading');
    this.clearStatus();
    this.root.classList.remove('hidden');

    // Stage 1: Vigilante 8 3D Faction Showcase if not chosen yet; otherwise straight to Stage 2: NFS Modular Garage!
    if (!profile.faction_selected) {
      this.setStage('select_faction');
    } else {
      this.setStage('garage', 'cannons');
    }
  }

  hide(): void {
    this.visible = false;
    this.pointerDown = false;
    this.hoverLoadout = null;
    this.diabloTree.close();
    this.root.classList.add('hidden');
  }

  get isVisible(): boolean {
    return this.visible;
  }

  private showStatus(kind: 'error' | 'success', msg: string): void {
    this.statusBanner.textContent = msg;
    this.statusBanner.className = `auth-status ${kind}`;
    this.v8StatusBanner.textContent = msg;
    this.v8StatusBanner.className = `auth-status ${kind}`;
  }

  private clearStatus(): void {
    this.statusBanner.textContent = '';
    this.statusBanner.className = 'auth-status hidden';
    this.v8StatusBanner.textContent = '';
    this.v8StatusBanner.className = 'auth-status hidden';
  }

  private async handleSail(): Promise<void> {
    if (this.busy || !this.profile) return;
    const nick = this.nickInput.value.trim();
    if (nick.length < 2 || nick.length > 24) {
      this.setStage('garage', 'paint');
      this.showStatus('error', 'Escolha um nick entre 2 e 24 caracteres.');
      this.nickInput.focus();
      return;
    }

    const cleanLo = sanitizeShipLoadout(
      this.loadout,
      this.faction,
      this.profile.owned_parts[this.faction]
    );

    this.busy = true;
    this.sailBtn.disabled = true;
    this.v8SailBtn.disabled = true;
    this.sailBtn.classList.add('loading');
    this.v8SailBtn.classList.add('loading');
    this.clearStatus();

    try {
      const res = await this.auth.saveCustomization(
        this.profile,
        nick,
        this.flag,
        this.shipStyle,
        this.faction,
        cleanLo
      );
      if (!res.ok) {
        this.showStatus('error', res.message ?? 'Erro ao salvar navio.');
        return;
      }
      this.profile = res.profile;
      this.callbacks.onSail(res.profile);
    } finally {
      this.busy = false;
      this.sailBtn.disabled = false;
      this.v8SailBtn.disabled = false;
      this.sailBtn.classList.remove('loading');
      this.v8SailBtn.classList.remove('loading');
    }
  }
}
