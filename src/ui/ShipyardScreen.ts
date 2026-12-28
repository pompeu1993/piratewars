import {
  canUnlockTechNode,
  computeCrewStats,
  computeFactionRank,
  FACTION_LIST,
  FACTIONS,
  getFactionPartList,
  getHelmCpuCapacity,
  isCrewTechPart,
  isHelmPart,
  PARTS_CATALOG,
  SKILL_SHORT_BADGES,
  type FactionId,
  type PartCategory,
  type PartId,
} from '../config/factions';
import {
  getActiveBlueprintForProfile,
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
  compileBlocksMetrics,
  createStarterBlueprint,
  rotateFacing,
  sanitizeShipBlueprint,
  validateShipBlueprint,
  type BlockFacing,
  type ShipBlueprint,
} from '../core/ShipBlueprint';
import {
  createRandomShipStyle,
  DEFAULT_SHIP_STYLE,
  HULL_TINT_OPTIONS,
  SAIL_COLOR_OPTIONS,
  SAIL_STRIPE_OPTIONS,
  TRIM_COLOR_OPTIONS,
  type ShipStyle,
} from '../core/ShipStyle';
import type { BuilderToolMode } from '../rendering/ShipBuilderEditor';

export interface ShipyardCallbacks {
  onPreviewChange: (
    captainName: string,
    flag: ShipFlag,
    shipStyle: ShipStyle,
    blueprint: ShipBlueprint,
    unlockedTechs: readonly PartId[]
  ) => void;
  onEditorStateChange: (
    mode: BuilderToolMode,
    partId: PartId,
    facing: BlockFacing,
    mirrorX: boolean
  ) => void;
  onEditorHover: (clientX: number, clientY: number, forceRemove: boolean) => void;
  onEditorClick: (clientX: number, clientY: number, forceRemove: boolean) => void;
  onEditorLeave: () => void;
  onOrbitDrag: (deltaRad: number) => void;
  onZoomWheel: (delta: number) => void;
  onSail: (profile: CaptainProfile) => void;
  onSignOut: () => void;
}

type ShipyardTab = 'build' | 'tech' | 'style';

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

const FACING_ARROWS: Record<BlockFacing, string> = {
  0: '▲ Proa',
  1: '◄ Bomb.',
  2: '▼ Popa',
  3: '► Bores.',
};

const CATEGORY_ORDER: Array<{ key: PartCategory; label: string }> = [
  { key: 'core', label: '☸ Leme do Capitão (Máx. 1 · CPU)' },
  { key: 'hull', label: 'Casco & Blindagem' },
  { key: 'sail', label: 'Velas & Propulsão' },
  { key: 'weapon', label: 'Canhões & Aríetes' },
  { key: 'special', label: 'Módulos de Skill' },
];

export class ShipyardScreen {
  private readonly root: HTMLDivElement;
  private readonly dragZone: HTMLDivElement;
  private readonly factionModal: HTMLDivElement;
  private readonly factionGrid: HTMLDivElement;

  private readonly factionPill: HTMLButtonElement;
  private readonly goldPill: HTMLSpanElement;
  private readonly xpPill: HTMLSpanElement;
  private readonly cpuText: HTMLSpanElement;
  private readonly cpuFill: HTMLDivElement;

  private readonly toolBuildBtn: HTMLButtonElement;
  private readonly toolRemoveBtn: HTMLButtonElement;
  private readonly toolRotateBtn: HTMLButtonElement;
  private readonly toolMirrorBtn: HTMLButtonElement;
  private readonly toolResetBtn: HTMLButtonElement;

  private readonly statHp: HTMLSpanElement;
  private readonly statSpeed: HTMLSpanElement;
  private readonly statGuns: HTMLSpanElement;
  private readonly statMass: HTMLSpanElement;
  private readonly statCrew: HTMLSpanElement;

  private readonly tabBuildBtn: HTMLButtonElement;
  private readonly tabTechBtn: HTMLButtonElement;
  private readonly tabStyleBtn: HTMLButtonElement;
  private readonly buildPane: HTMLDivElement;
  private readonly techPane: HTMLDivElement;
  private readonly stylePane: HTMLDivElement;

  private readonly partsContainer: HTMLDivElement;
  private readonly techTreeContainer: HTMLDivElement;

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
  private readonly invalidShipBanner: HTMLDivElement;
  private readonly sailBtn: HTMLButtonElement;

  private profile: CaptainProfile | null = null;
  private captainName = 'Capitão';
  private flag: ShipFlag = { ...DEFAULT_PLAYER_FLAG };
  private shipStyle: ShipStyle = { ...DEFAULT_SHIP_STYLE };
  private faction: FactionId = 'corsairs';
  private blueprint: ShipBlueprint = createStarterBlueprint('corsairs');
  private activeTab: ShipyardTab = 'build';

  // Interactive 3D Builder state
  private toolMode: BuilderToolMode = 'build';
  private selectedPart: PartId = 'hull_wood';
  private facing: BlockFacing = 0;
  private mirrorX = true;

  private visible = false;
  private busy = false;

  // Pointer drag vs click disambiguation on 3D canvas
  private pointerDown = false;
  private pointerButton = 0;
  private downX = 0;
  private downY = 0;
  private lastDragX = 0;
  private didDragOrbit = false;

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
          <button type="button" class="shipyard-faction-pill" data-el="factionPill" title="Trocar de Facção">
            ⚔️ Corsários · Trocar
          </button>

          <div class="shipyard-economy-strip">
            <span class="shipyard-econ-pill gold" data-el="goldPill">🪙 80 Gold</span>
            <span class="shipyard-econ-pill xp" data-el="xpPill">⭐ 30 XP · Pat. 1</span>
            <div class="shipyard-cpu-box" title="Capacidade de blocos (CPU) definida pelo Leme do Capitão montado no navio — evolua o Leme na Tech Tree!">
              <span data-el="cpuText">58 / 145 CPU</span>
              <div class="shipyard-cpu-track">
                <div class="shipyard-cpu-fill" data-el="cpuFill" style="width:40%"></div>
              </div>
            </div>
          </div>
        </div>

        <div class="builder-toolbar" data-el="builderToolbar">
          <button type="button" class="builder-tool-btn active" data-el="toolBuildBtn">🔨 Construir</button>
          <button type="button" class="builder-tool-btn danger" data-el="toolRemoveBtn">🗑 Remover</button>
          <button type="button" class="builder-tool-btn" data-el="toolRotateBtn" title="Girar peça (Tecla R)">↻ ▲ Proa</button>
          <button type="button" class="builder-tool-btn active" data-el="toolMirrorBtn" title="Espelhar blocos esquerda/direita">⇄ Espelho X</button>
          <button type="button" class="builder-tool-btn" data-el="toolResetBtn" title="Voltar ao barco básico">↺ Básico</button>
        </div>

        <div class="shipyard-drag-hint">
          Clique para encaixar · Botão direito remove · Roda do mouse dá zoom · Arraste para girar 360°
        </div>
      </div>

      <aside class="shipyard-panel builder-panel" role="dialog" aria-label="Estaleiro Modular">
        <div class="shipyard-header">
          <div>
            <h2 class="shipyard-title">ESTALEIRO MODULAR</h2>
            <p class="shipyard-sub">Monte seu navio bloco a bloco e evolua sua Facção</p>
          </div>
          <button type="button" class="auth-random-flag-btn" data-el="randomAllBtn" title="Sortear cores e bandeira">
            🎲
          </button>
        </div>

        <div class="builder-stats-bar cols-5">
          <div class="builder-stat"><span class="builder-stat-lbl">HP</span><strong data-el="statHp">1200</strong></div>
          <div class="builder-stat"><span class="builder-stat-lbl">Vel.</span><strong data-el="statSpeed">18 m/s</strong></div>
          <div class="builder-stat"><span class="builder-stat-lbl">Canhões</span><strong data-el="statGuns">1E/1D</strong></div>
          <div class="builder-stat"><span class="builder-stat-lbl">Peso</span><strong data-el="statMass">12t</strong></div>
          <div class="builder-stat"><span class="builder-stat-lbl">Trip.</span><strong data-el="statCrew">2 (+4/s)</strong></div>
        </div>

        <div class="shipyard-tabs-3" role="tablist">
          <button type="button" role="tab" class="shipyard-tab-3 active" data-el="tabBuildBtn">🧱 Construir</button>
          <button type="button" role="tab" class="shipyard-tab-3" data-el="tabTechBtn">🌳 Tech Tree</button>
          <button type="button" role="tab" class="shipyard-tab-3" data-el="tabStyleBtn">🎨 Estilo</button>
        </div>

        <div class="shipyard-pane" data-el="buildPane">
          <div class="builder-parts-scroll" data-el="partsContainer"></div>
        </div>

        <div class="shipyard-pane hidden" data-el="techPane">
          <div class="tech-tree-wrap" data-el="techTreeContainer"></div>
        </div>

        <div class="shipyard-pane hidden" data-el="stylePane">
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

        <div class="shipyard-invalid-banner hidden" data-el="invalidShipBanner" role="alert"></div>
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

      <div class="faction-select-modal hidden" data-el="factionModal" role="dialog" aria-label="Escolher Facção">
        <div class="faction-select-card">
          <div class="faction-select-header">
            <h2>ESCOLHA SUA FACÇÃO NAVAL</h2>
            <p>Cada facção possui sua própria Árvore de Tecnologias, blocos exclusivos e estilo de combate</p>
          </div>
          <div class="faction-cards-grid" data-el="factionGrid"></div>
        </div>
      </div>
    `;
    container.appendChild(this.root);

    const q = <T extends Element>(name: string): T => {
      const el = this.root.querySelector(`[data-el="${name}"]`);
      if (!el) throw new Error(`ShipyardScreen element missing: ${name}`);
      return el as T;
    };

    this.dragZone = q('dragZone');
    this.factionModal = q('factionModal');
    this.factionGrid = q('factionGrid');

    this.factionPill = q('factionPill');
    this.goldPill = q('goldPill');
    this.xpPill = q('xpPill');
    this.cpuText = q('cpuText');
    this.cpuFill = q('cpuFill');

    this.toolBuildBtn = q('toolBuildBtn');
    this.toolRemoveBtn = q('toolRemoveBtn');
    this.toolRotateBtn = q('toolRotateBtn');
    this.toolMirrorBtn = q('toolMirrorBtn');
    this.toolResetBtn = q('toolResetBtn');

    this.statHp = q('statHp');
    this.statSpeed = q('statSpeed');
    this.statGuns = q('statGuns');
    this.statMass = q('statMass');
    this.statCrew = q('statCrew');

    this.tabBuildBtn = q('tabBuildBtn');
    this.tabTechBtn = q('tabTechBtn');
    this.tabStyleBtn = q('tabStyleBtn');
    this.buildPane = q('buildPane');
    this.techPane = q('techPane');
    this.stylePane = q('stylePane');

    this.partsContainer = q('partsContainer');
    this.techTreeContainer = q('techTreeContainer');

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

    this.invalidShipBanner = q('invalidShipBanner');
    this.statusBanner = q('statusBanner');
    this.sailBtn = q('sailBtn');

    this.root.addEventListener('mousedown', (e) => e.stopPropagation());
    this.root.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
    this.dragZone.addEventListener('contextmenu', (e) => e.preventDefault());
    // Mouse wheel smoothly zooms in/out around the ship inside the 3D Shipyard!
    this.dragZone.addEventListener(
      'wheel',
      (e) => {
        if (!this.visible) return;
        e.preventDefault();
        this.callbacks.onZoomWheel(Math.sign(e.deltaY));
      },
      { passive: false }
    );

    // Interactive 3D Viewport: hover ghost + short click places/removes + drag orbits 360°!
    this.dragZone.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button, .builder-toolbar, .shipyard-top-bar')) return;
      this.pointerDown = true;
      this.pointerButton = e.button;
      this.downX = e.clientX;
      this.downY = e.clientY;
      this.lastDragX = e.clientX;
      this.didDragOrbit = false;
      try {
        this.dragZone.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    });

    this.dragZone.addEventListener('pointermove', (e) => {
      if ((e.target as HTMLElement).closest('button, .builder-toolbar, .shipyard-top-bar')) {
        if (!this.pointerDown) this.callbacks.onEditorLeave();
        return;
      }
      if (this.pointerDown) {
        const moved = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);
        if (moved >= 7) {
          this.didDragOrbit = true;
          this.callbacks.onEditorLeave();
        }
        if (this.didDragOrbit) {
          const dx = e.clientX - this.lastDragX;
          this.lastDragX = e.clientX;
          this.callbacks.onOrbitDrag(-dx * 0.0085);
        }
        return;
      }
      // Desktop live hover 3D ghost preview!
      this.callbacks.onEditorHover(e.clientX, e.clientY, false);
    });

    const endPointer = (e: PointerEvent) => {
      if (!this.pointerDown) return;
      const wasDrag = this.didDragOrbit;
      const btn = this.pointerButton;
      this.pointerDown = false;
      this.didDragOrbit = false;
      try {
        if (this.dragZone.hasPointerCapture(e.pointerId)) {
          this.dragZone.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      if (!wasDrag) {
        const forceRemove = btn === 2;
        this.callbacks.onEditorClick(e.clientX, e.clientY, forceRemove);
      }
    };
    this.dragZone.addEventListener('pointerup', endPointer);
    this.dragZone.addEventListener('pointercancel', () => {
      this.pointerDown = false;
      this.didDragOrbit = false;
    });
    this.dragZone.addEventListener('pointerleave', () => {
      if (!this.pointerDown) this.callbacks.onEditorLeave();
    });

    // Keyboard shortcut R to rotate block inside Shipyard!
    window.addEventListener('keydown', (e) => {
      if (!this.visible) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'KeyR') {
        this.facing = rotateFacing(this.facing);
        this.syncToolbar();
        this.emitEditorState();
      } else if (e.code === 'KeyX') {
        this.mirrorX = !this.mirrorX;
        this.syncToolbar();
        this.emitEditorState();
      }
    });

    // Toolbar buttons
    this.toolBuildBtn.addEventListener('click', () => {
      this.toolMode = 'build';
      this.syncToolbar();
      this.emitEditorState();
    });
    this.toolRemoveBtn.addEventListener('click', () => {
      this.toolMode = 'remove';
      this.syncToolbar();
      this.emitEditorState();
    });
    this.toolRotateBtn.addEventListener('click', () => {
      this.facing = rotateFacing(this.facing);
      this.syncToolbar();
      this.emitEditorState();
    });
    this.toolMirrorBtn.addEventListener('click', () => {
      this.mirrorX = !this.mirrorX;
      this.syncToolbar();
      this.emitEditorState();
    });
    this.toolResetBtn.addEventListener('click', () => {
      this.blueprint = createStarterBlueprint(this.faction);
      this.syncStatsAndCpu();
      this.emitPreview();
      this.showStatus('success', 'Navio restaurado para o modelo básico da facção.');
    });

    this.factionPill.addEventListener('click', () => this.openFactionModal());
    this.factionModal.addEventListener('click', (e) => {
      if (e.target === this.factionModal && this.profile?.faction_selected) {
        this.factionModal.classList.add('hidden');
      }
    });

    this.tabBuildBtn.addEventListener('click', () => this.setTab('build'));
    this.tabTechBtn.addEventListener('click', () => this.setTab('tech'));
    this.tabStyleBtn.addEventListener('click', () => this.setTab('style'));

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

    this.buildStylePickers();
    this.buildFactionCards();
  }

  private buildFactionCards(): void {
    this.factionGrid.innerHTML = '';
    for (const f of FACTION_LIST) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `faction-card faction-${f.id}`;
      card.dataset.faction = f.id;
      const tier4Names = f.techTree
        .filter((n) => n.tier === 4)
        .map((n) => `${PARTS_CATALOG[n.partId].icon} ${PARTS_CATALOG[n.partId].name}`)
        .join(' · ');

      card.innerHTML = `
        <div class="faction-card-top">
          <span class="faction-card-icon">${f.badgeIcon}</span>
          <div>
            <div class="faction-card-name" style="color:${f.primaryColor}">${f.name}</div>
            <div class="faction-card-motto">${f.motto}</div>
          </div>
        </div>
        <p class="faction-card-desc">${f.description}</p>
        <div class="faction-card-perks">
          <span>Vel. ${Math.round(f.speedMult * 100)}%</span>
          <span>Casco ${Math.round(f.hpMult * 100)}%</span>
          <span>Cadência ${Math.round(f.fireRateMult * 100)}%</span>
          <span>Aríete ${Math.round(f.ramMult * 100)}%</span>
        </div>
        <div class="faction-card-apex">Ápice: ${tier4Names}</div>
        <span class="faction-card-cta">Escolher ${f.name}</span>
      `;
      card.addEventListener('click', () => this.selectFaction(f.id));
      this.factionGrid.appendChild(card);
    }
  }

  private openFactionModal(): void {
    this.factionGrid.querySelectorAll<HTMLButtonElement>('[data-faction]').forEach((el) => {
      el.classList.toggle('current', el.dataset.faction === this.faction);
    });
    this.factionModal.classList.remove('hidden');
  }

  private selectFaction(nextFaction: FactionId): void {
    this.factionModal.classList.add('hidden');
    if (!this.profile) return;

    // Save current faction's draft blueprint in memory before switching
    const nextBlueprints = { ...this.profile.ship_blueprints, [this.faction]: this.blueprint };
    this.profile = {
      ...this.profile,
      faction_id: nextFaction,
      faction_selected: true,
      ship_blueprints: nextBlueprints,
    };
    this.faction = nextFaction;
    this.blueprint = getActiveBlueprintForProfile(this.profile, nextFaction);

    // Ensure selected part is unlocked in the new faction
    const unlocked = this.profile.unlocked_techs[nextFaction] ?? [];
    if (!unlocked.includes(this.selectedPart)) {
      this.selectedPart = 'hull_wood';
    }

    // Apply faction's signature colors if user hasn't customized away yet
    const fDef = FACTIONS[nextFaction];
    if (this.shipStyle.sailStripe === DEFAULT_SHIP_STYLE.sailStripe) {
      this.shipStyle = {
        ...this.shipStyle,
        hullTint: fDef.defaultHullTint,
        sailColor: fDef.defaultSailColor,
        sailStripe: fDef.defaultSailStripe,
      };
    }

    this.syncAll();
    this.emitPreview();
    this.emitEditorState();
    this.showStatus('success', `Facção ${fDef.name} selecionada! Acesse a Tech Tree para desbloquear peças.`);

    // Persist chosen faction immediately to Supabase so it survives refreshes even before sailing!
    const snapshot = this.profile;
    void this.auth
      .saveCustomization(snapshot, this.captainName, this.flag, this.shipStyle, nextFaction, this.blueprint)
      .then((res) => {
        if (res.ok && this.profile && this.faction === nextFaction) {
          this.profile = { ...this.profile, faction_id: nextFaction, faction_selected: true };
        }
      });
  }

  /** Called by main.ts when the 3D Editor successfully places or removes a block */
  setBlueprintFromEditor(nextBlueprint: ShipBlueprint): void {
    this.blueprint = nextBlueprint;
    if (this.profile) {
      this.profile = {
        ...this.profile,
        ship_blueprints: {
          ...this.profile.ship_blueprints,
          [this.faction]: nextBlueprint,
        },
      };
    }
    this.syncStatsAndCpu();
    this.renderPartsPalette();
    this.emitPreview();
  }

  showEditorFeedback(msg: string, kind: 'error' | 'success' = 'error'): void {
    this.showStatus(kind, msg);
  }

  getCurrentBlueprint(): ShipBlueprint {
    return this.blueprint;
  }

  getCurrentMaxCpu(): number {
    return getHelmCpuCapacity(this.blueprint.blocks);
  }

  private renderPartsPalette(): void {
    if (!this.profile) return;
    const unlocked = new Set<PartId>(this.profile.unlocked_techs[this.faction] ?? []);
    const factionParts = getFactionPartList(this.faction).filter((id) => !isCrewTechPart(id));

    // Count currently placed pieces per partId + total mounted Helms (max 1 across all helm types!)
    const usedCounts = new Map<PartId, number>();
    let totalHelmsMounted = 0;
    for (const b of this.blueprint.blocks) {
      usedCounts.set(b.partId, (usedCounts.get(b.partId) ?? 0) + 1);
      if (isHelmPart(b.partId)) totalHelmsMounted++;
    }

    this.partsContainer.innerHTML = '';

    for (const cat of CATEGORY_ORDER) {
      let catParts = factionParts.filter((id) => PARTS_CATALOG[id].category === cat.key);
      // Skill modules are ONLY shown in the builder once their required Tech is unlocked!
      if (cat.key === 'special') {
        catParts = catParts.filter((id) => unlocked.has(id));
      }
      if (catParts.length === 0) continue;

      const sec = document.createElement('div');
      sec.className = 'builder-cat-group';
      sec.innerHTML = `<div class="builder-cat-title">${cat.label}</div>`;
      const grid = document.createElement('div');
      grid.className = 'builder-part-grid';

      for (const pid of catParts) {
        const spec = PARTS_CATALOG[pid];
        const isUnlocked = unlocked.has(pid);
        const used = usedCounts.get(pid) ?? 0;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `builder-part-card${spec.isHelm ? ' helm-card' : ''}${this.selectedPart === pid && this.toolMode === 'build' ? ' selected' : ''}${!isUnlocked ? ' locked' : ''}`;
        btn.title = `${spec.name}: ${spec.shortDesc}`;

        const helmSkillTags = spec.grantedSkills?.length
          ? spec.grantedSkills.map((sk) => `${SKILL_SHORT_BADGES[sk].icon} ${SKILL_SHORT_BADGES[sk].name}`).join(' · ')
          : '';

        const statPill = spec.isHelm
          ? `❤️ ${spec.hp} · 👥 ${spec.crewCapacity ?? 2}`
          : spec.cannon
            ? `⚔ ${spec.cannon.damage}×${spec.cannon.barrels}`
            : spec.sailArea
              ? `⛵ +${spec.sailArea}`
              : spec.ramDamageBonus
                ? `🗡 +${Math.round(spec.ramDamageBonus * 100)}%`
                : spec.skill
                  ? `✨ Skill`
                  : `❤️ ${spec.hp}`;

        const cpuBadgeText = spec.isHelm
          ? `⚡ ${spec.cpuCapacity ?? 145} CPU`
          : `${spec.cpu} CPU`;

        const countBadge = spec.isHelm
          ? `${used > 0 ? '✓' : totalHelmsMounted}/1`
          : spec.maxPerShip
            ? `${used}/${spec.maxPerShip}`
            : '';

        btn.innerHTML = `
          <div class="bpart-top">
            <span class="bpart-icon" style="border-color:${spec.accentColor}">${spec.icon}</span>
            <span class="bpart-cpu${spec.isHelm ? ' helm-cpu' : ''}">${cpuBadgeText}</span>
          </div>
          <div class="bpart-name">${spec.name}</div>
          ${helmSkillTags ? `<div class="bpart-helm-skills">${helmSkillTags}</div>` : ''}
          <div class="bpart-meta">
            <span>${statPill}</span>
            ${countBadge ? `<span>${countBadge}</span>` : ''}
          </div>
          ${!isUnlocked ? `<div class="bpart-lock-tag">🔒 Tech Tree</div>` : ''}
        `;

        btn.addEventListener('click', () => {
          if (!isUnlocked) {
            this.setTab('tech');
            this.showStatus('error', `Desbloqueie "${spec.name}" na Árvore de Techs da facção!`);
            return;
          }
          this.selectedPart = pid;
          this.toolMode = 'build';
          if (spec.cannon) this.facing = 1;
          else if (spec.directional) this.facing = 0;
          this.syncToolbar();
          this.renderPartsPalette();
          this.emitEditorState();
        });

        grid.appendChild(btn);
      }

      sec.appendChild(grid);
      this.partsContainer.appendChild(sec);
    }
  }

  private renderTechTree(): void {
    if (!this.profile) return;
    const fDef = FACTIONS[this.faction];
    const unlocked = this.profile.unlocked_techs[this.faction] ?? [];
    const gold = this.profile.gold_bank;
    const xp = this.profile.faction_xp[this.faction] ?? 0;

    this.techTreeContainer.innerHTML = `
      <div class="tech-tree-banner" style="border-color:${fDef.primaryColor}44">
        <span class="tech-tree-banner-icon">${fDef.badgeIcon}</span>
        <div>
          <strong style="color:${fDef.primaryColor}">${fDef.name}</strong>
          <div class="tech-tree-banner-sub">Evolua o Leme do Capitão para aumentar a CPU e liberar habilidades exclusivas!</div>
        </div>
      </div>
    `;

    // Dedicated Faction Helm Progression Section (Lane 3: T1 -> T2 -> T3 -> T4)
    const helmNodes = fDef.techTree
      .filter((n) => n.lane === 3)
      .sort((a, b) => a.tier - b.tier);

    if (helmNodes.length > 0) {
      const helmSec = document.createElement('div');
      helmSec.className = 'tech-helm-section';
      helmSec.innerHTML = `<div class="tech-helm-title">☸ Lemes do Capitão — CPU & Habilidades da Facção</div>`;
      const strip = document.createElement('div');
      strip.className = 'tech-helm-strip';

      for (const node of helmNodes) {
        const spec = PARTS_CATALOG[node.partId];
        const isUnlocked = unlocked.includes(node.partId);
        const check = canUnlockTechNode(this.faction, node.partId, unlocked, gold, xp);
        const skillLine = spec.grantedSkills?.length
          ? spec.grantedSkills.map((sk) => `${SKILL_SHORT_BADGES[sk].icon} ${SKILL_SHORT_BADGES[sk].name}`).join(' + ')
          : 'Sem skill inclusa';

        const card = document.createElement('div');
        card.className = `tech-node-card tech-helm-card ${isUnlocked ? 'unlocked' : check.ok ? 'available' : 'locked'}`;
        card.title = spec.shortDesc;

        const costLine = isUnlocked
          ? `<span class="tech-node-owned">✓ Liberado</span>`
          : `<div class="tech-node-cost">
               <span class="${gold >= node.unlockGold ? 'ok' : 'miss'}">🪙${node.unlockGold}</span>
               <span class="${xp >= node.unlockXp ? 'ok' : 'miss'}">⭐${node.unlockXp}</span>
             </div>`;

        card.innerHTML = `
          <div class="tech-node-head">
            <span class="tech-node-icon">${spec.icon} T${node.tier}</span>
            <span class="tech-node-cpu helm-cpu">⚡${spec.cpuCapacity ?? 145} CPU</span>
          </div>
          <div class="tech-node-name">${spec.name}</div>
          <div class="tech-helm-skills">${skillLine} · 👥 ${spec.crewCapacity ?? 2} trip.</div>
          ${costLine}
        `;

        if (!isUnlocked) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'tech-unlock-btn';
          btn.disabled = !check.ok || this.busy;
          btn.textContent = check.ok ? 'Desbloquear' : (check.reason ?? 'Bloqueado');
          btn.addEventListener('click', () => void this.handleUnlockTech(node.partId));
          card.appendChild(btn);
        } else {
          const equipBtn = document.createElement('button');
          equipBtn.type = 'button';
          equipBtn.className = 'tech-use-btn';
          equipBtn.textContent = 'Equipar Leme';
          equipBtn.addEventListener('click', () => {
            this.selectedPart = node.partId;
            this.toolMode = 'build';
            this.facing = 0;
            this.setTab('build');
            this.syncToolbar();
            this.renderPartsPalette();
            this.emitEditorState();
            if (this.blueprint.blocks.some((b) => isHelmPart(b.partId))) {
              this.showStatus('success', `Remova o Leme atual (botão direito) e clique para posicionar o ${spec.name}!`);
            }
          });
          card.appendChild(equipBtn);
        }
        strip.appendChild(card);
      }

      helmSec.appendChild(strip);
      this.techTreeContainer.appendChild(helmSec);
    }

    // Dedicated Crew Roster & Ship Regeneration Section (Lane 4: unlocked according to Captain's Helm!)
    const crewNodes = fDef.techTree
      .filter((n) => n.lane === 4)
      .sort((a, b) => a.tier - b.tier);

    if (crewNodes.length > 0) {
      const crewSec = document.createElement('div');
      crewSec.className = 'tech-crew-section';
      crewSec.innerHTML = `<div class="tech-crew-title">👥 Tripulação & Regeneração (Desbloqueada pelo Leme)</div>`;
      const strip = document.createElement('div');
      strip.className = 'tech-helm-strip';

      for (const node of crewNodes) {
        const spec = PARTS_CATALOG[node.partId];
        const isUnlocked = unlocked.includes(node.partId);
        const check = canUnlockTechNode(this.faction, node.partId, unlocked, gold, xp);

        const card = document.createElement('div');
        card.className = `tech-node-card ${isUnlocked ? 'unlocked' : check.ok ? 'available' : 'locked'}`;
        card.title = spec.shortDesc;

        const costLine = isUnlocked
          ? `<span class="tech-node-owned">✓ Ativo no Navio</span>`
          : `<div class="tech-node-cost">
               <span class="${gold >= node.unlockGold ? 'ok' : 'miss'}">🪙${node.unlockGold}</span>
               <span class="${xp >= node.unlockXp ? 'ok' : 'miss'}">⭐${node.unlockXp}</span>
             </div>`;

        card.innerHTML = `
          <div class="tech-node-head">
            <span class="tech-node-icon">${spec.icon} ${spec.crewProvided ?? 2} Trip.</span>
            <span class="tech-node-cpu">+${spec.regenPerSec ?? 4} HP/s</span>
          </div>
          <div class="tech-node-name">${spec.name}</div>
          <div class="tech-node-desc">${spec.shortDesc}</div>
          ${costLine}
        `;

        if (!isUnlocked) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'tech-unlock-btn';
          btn.disabled = !check.ok || this.busy;
          btn.textContent = check.ok ? 'Recrutar' : (check.reason ?? 'Bloqueado');
          btn.addEventListener('click', () => void this.handleUnlockTech(node.partId));
          card.appendChild(btn);
        }
        strip.appendChild(card);
      }

      crewSec.appendChild(strip);
      this.techTreeContainer.appendChild(crewSec);
    }

    const headers = document.createElement('div');
    headers.className = 'tech-lane-headers';
    headers.innerHTML = `
      <span>Casco / Defesa</span>
      <span>Velas / Especial</span>
      <span>Armas / Poder</span>
    `;
    this.techTreeContainer.appendChild(headers);

    for (const tier of [1, 2, 3, 4] as const) {
      const row = document.createElement('div');
      row.className = 'tech-tier-row';
      row.innerHTML = `<div class="tech-tier-badge">T${tier}</div>`;

      const lanes = document.createElement('div');
      lanes.className = 'tech-tier-lanes';

      for (const lane of [0, 1, 2] as const) {
        const node = fDef.techTree.find((n) => n.tier === tier && n.lane === lane);
        if (!node) {
          const empty = document.createElement('div');
          empty.className = 'tech-node-empty';
          lanes.appendChild(empty);
          continue;
        }

        const spec = PARTS_CATALOG[node.partId];
        const isUnlocked = unlocked.includes(node.partId);
        const check = canUnlockTechNode(this.faction, node.partId, unlocked, gold, xp);

        const card = document.createElement('div');
        card.className = `tech-node-card ${isUnlocked ? 'unlocked' : check.ok ? 'available' : 'locked'}`;
        card.title = spec.shortDesc;

        const costLine = isUnlocked
          ? `<span class="tech-node-owned">✓ Liberado</span>`
          : `<div class="tech-node-cost">
               <span class="${gold >= node.unlockGold ? 'ok' : 'miss'}">🪙${node.unlockGold}</span>
               <span class="${xp >= node.unlockXp ? 'ok' : 'miss'}">⭐${node.unlockXp}</span>
             </div>`;

        card.innerHTML = `
          <div class="tech-node-head">
            <span class="tech-node-icon">${spec.icon}</span>
            <span class="tech-node-cpu">${spec.cpu} CPU</span>
          </div>
          <div class="tech-node-name">${spec.name}</div>
          <div class="tech-node-desc">${spec.shortDesc}</div>
          ${costLine}
        `;

        if (!isUnlocked) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'tech-unlock-btn';
          btn.disabled = !check.ok || this.busy;
          btn.textContent = check.ok ? 'Desbloquear' : (check.reason ?? 'Bloqueado');
          btn.addEventListener('click', () => void this.handleUnlockTech(node.partId));
          card.appendChild(btn);
        } else {
          const equipBtn = document.createElement('button');
          equipBtn.type = 'button';
          equipBtn.className = 'tech-use-btn';
          equipBtn.textContent = 'Montar no Navio';
          equipBtn.addEventListener('click', () => {
            this.selectedPart = node.partId;
            this.toolMode = 'build';
            this.setTab('build');
            this.syncToolbar();
            this.renderPartsPalette();
            this.emitEditorState();
          });
          card.appendChild(equipBtn);
        }

        lanes.appendChild(card);
      }

      row.appendChild(lanes);
      this.techTreeContainer.appendChild(row);
    }
  }

  private async handleUnlockTech(partId: PartId): Promise<void> {
    if (this.busy || !this.profile) return;
    this.busy = true;
    this.clearStatus();
    try {
      const res = await this.auth.unlockFactionTech(this.profile, this.faction, partId);
      if (!res.ok) {
        this.showStatus('error', res.message ?? 'Não foi possível desbloquear.');
        return;
      }
      this.profile = res.profile;
      if (!isCrewTechPart(partId)) {
        this.selectedPart = partId;
        this.toolMode = 'build';
      }
      this.syncAll();
      this.emitPreview();
      this.emitEditorState();
      this.showStatus('success', `${PARTS_CATALOG[partId].icon} ${PARTS_CATALOG[partId].name} desbloqueado!`);
    } finally {
      this.busy = false;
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

  private setTab(tab: ShipyardTab): void {
    this.activeTab = tab;
    this.tabBuildBtn.classList.toggle('active', tab === 'build');
    this.tabTechBtn.classList.toggle('active', tab === 'tech');
    this.tabStyleBtn.classList.toggle('active', tab === 'style');
    this.buildPane.classList.toggle('hidden', tab !== 'build');
    this.techPane.classList.toggle('hidden', tab !== 'tech');
    this.stylePane.classList.toggle('hidden', tab !== 'style');
    if (tab === 'tech') this.renderTechTree();
    if (tab === 'build') this.renderPartsPalette();
  }

  private syncToolbar(): void {
    this.toolBuildBtn.classList.toggle('active', this.toolMode === 'build');
    this.toolRemoveBtn.classList.toggle('active', this.toolMode === 'remove');
    this.toolMirrorBtn.classList.toggle('active', this.mirrorX);
    this.toolRotateBtn.textContent = `↻ ${FACING_ARROWS[this.facing]}`;
  }

  private syncStatsAndCpu(): void {
    const fDef = FACTIONS[this.faction];
    const xp = this.profile?.faction_xp[this.faction] ?? 30;
    const gold = this.profile?.gold_bank ?? 80;
    const rankInfo = computeFactionRank(xp);
    const metrics = compileBlocksMetrics(this.blueprint.blocks, this.faction);
    const validation = validateShipBlueprint(
      this.blueprint,
      this.profile?.unlocked_techs[this.faction]
    );

    this.factionPill.innerHTML = `<span style="color:${fDef.primaryColor}">${fDef.badgeIcon} ${fDef.name}</span> · Trocar`;
    this.goldPill.textContent = `🪙 ${gold} Gold`;
    this.xpPill.textContent = `⭐ ${xp} XP · Pat. ${rankInfo.rank}`;

    if (validation.helmCount === 0) {
      this.cpuText.textContent = `⚠ SEM LEME (${validation.usedCpu} / 0 CPU)`;
      this.cpuFill.style.width = '100%';
      this.cpuFill.classList.add('high');
    } else {
      this.cpuText.textContent = `${validation.usedCpu} / ${validation.maxCpu} CPU`;
      const cpuPct = Math.min(100, (validation.usedCpu / Math.max(1, validation.maxCpu)) * 100);
      this.cpuFill.style.width = `${cpuPct.toFixed(1)}%`;
      this.cpuFill.classList.toggle('high', cpuPct > 85 || validation.usedCpu > validation.maxCpu);
    }

    if (!validation.valid) {
      this.invalidShipBanner.textContent = `⚠ ${validation.reason ?? 'Navio inválido!'}`;
      this.invalidShipBanner.classList.remove('hidden');
      this.sailBtn.disabled = true;
    } else {
      this.invalidShipBanner.textContent = '';
      this.invalidShipBanner.classList.add('hidden');
      if (!this.busy) this.sailBtn.disabled = false;
    }

    this.statHp.textContent = String(metrics.maxHp);
    this.statSpeed.textContent = `${metrics.maxSpeed.toFixed(1)} m/s`;
    this.statGuns.textContent = `${metrics.portCannons.length}E/${metrics.starboardCannons.length}D`;
    this.statMass.textContent = `${metrics.mass.toFixed(1)}t`;
    const crewInfo = computeCrewStats(this.profile?.unlocked_techs[this.faction], metrics.helmPartId);
    this.statCrew.textContent = `${crewInfo.activeCrew} (+${crewInfo.regenPerSec}/s)`;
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
    this.syncToolbar();
    this.syncStatsAndCpu();
    this.syncStylePickers();
    this.renderPartsPalette();
    if (this.activeTab === 'tech') this.renderTechTree();
  }

  private emitPreview(): void {
    if (!this.visible) return;
    const unlocked = this.profile?.unlocked_techs[this.faction] ?? [];
    this.callbacks.onPreviewChange(this.captainName, this.flag, this.shipStyle, this.blueprint, unlocked);
  }

  private emitEditorState(): void {
    if (!this.visible) return;
    this.callbacks.onEditorStateChange(this.toolMode, this.selectedPart, this.facing, this.mirrorX);
  }

  show(profile: CaptainProfile): void {
    this.profile = profile;
    this.captainName = profile.captain_name;
    this.flag = { ...profile.flag_config };
    this.shipStyle = { ...profile.ship_config };
    this.faction = profile.faction_id;
    this.blueprint = getActiveBlueprintForProfile(profile, this.faction);
    this.nickInput.value = profile.captain_name;

    const unlocked = profile.unlocked_techs[this.faction] ?? [];
    if (!unlocked.includes(this.selectedPart)) {
      this.selectedPart = 'hull_wood';
    }

    this.visible = true;
    this.busy = false;
    this.sailBtn.disabled = false;
    this.sailBtn.classList.remove('loading');
    this.clearStatus();
    this.setTab('build');
    this.syncAll();
    this.root.classList.remove('hidden');

    // First time entering Shipyard? Prompt captain to pick their Faction first!
    if (!profile.faction_selected) {
      this.openFactionModal();
    } else {
      this.factionModal.classList.add('hidden');
    }

    this.emitPreview();
    this.emitEditorState();
  }

  hide(): void {
    this.visible = false;
    this.pointerDown = false;
    this.factionModal.classList.add('hidden');
    this.root.classList.add('hidden');
  }

  get isVisible(): boolean {
    return this.visible;
  }

  private showStatus(kind: 'error' | 'success', msg: string): void {
    this.statusBanner.textContent = msg;
    this.statusBanner.className = `auth-status ${kind}`;
  }

  private clearStatus(): void {
    this.statusBanner.textContent = '';
    this.statusBanner.className = 'auth-status hidden';
  }

  private async handleSail(): Promise<void> {
    if (this.busy || !this.profile) return;
    const nick = this.nickInput.value.trim();
    if (nick.length < 2 || nick.length > 24) {
      this.setTab('style');
      this.showStatus('error', 'Escolha um nick entre 2 e 24 caracteres.');
      this.nickInput.focus();
      return;
    }

    const validation = validateShipBlueprint(
      this.blueprint,
      this.profile.unlocked_techs[this.faction]
    );
    if (!validation.valid) {
      this.setTab('build');
      this.showStatus('error', validation.reason ?? 'Navio inválido: posicione 1 Leme do Capitão!');
      return;
    }

    const cleanBp = sanitizeShipBlueprint(
      this.blueprint,
      this.faction,
      this.profile.unlocked_techs[this.faction]
    );

    this.busy = true;
    this.sailBtn.disabled = true;
    this.sailBtn.classList.add('loading');
    this.clearStatus();

    try {
      const res = await this.auth.saveCustomization(
        this.profile,
        nick,
        this.flag,
        this.shipStyle,
        this.faction,
        cleanBp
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
      this.sailBtn.classList.remove('loading');
    }
  }
}
