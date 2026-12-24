import type { AuthService, CaptainProfile } from '../core/AuthService';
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
  CREW_STYLE_OPTIONS,
  DEFAULT_SHIP_STYLE,
  HULL_TINT_OPTIONS,
  SAIL_COLOR_OPTIONS,
  SAIL_STRIPE_OPTIONS,
  TRIM_COLOR_OPTIONS,
  type CrewStyleId,
  type ShipStyle,
} from '../core/ShipStyle';

export interface ShipyardCallbacks {
  onPreviewChange: (captainName: string, flag: ShipFlag, shipStyle: ShipStyle, previewGalleon: boolean) => void;
  onOrbitDrag: (deltaRad: number) => void;
  onSail: (profile: CaptainProfile) => void;
  onSignOut: () => void;
}

type ShipyardTab = 'ship' | 'flag';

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

export class ShipyardScreen {
  private readonly root: HTMLDivElement;
  private readonly dragZone: HTMLDivElement;
  private readonly statsText: HTMLSpanElement;
  private readonly tierStarterBtn: HTMLButtonElement;
  private readonly tierGalleonBtn: HTMLButtonElement;

  private readonly nickInput: HTMLInputElement;
  private readonly previewFlagSlot: HTMLDivElement;
  private readonly previewNickEl: HTMLSpanElement;

  private readonly tabShipBtn: HTMLButtonElement;
  private readonly tabFlagBtn: HTMLButtonElement;
  private readonly tabIndicator: HTMLDivElement;
  private readonly shipTabPane: HTMLDivElement;
  private readonly flagTabPane: HTMLDivElement;

  private readonly hullRow: HTMLDivElement;
  private readonly sailRow: HTMLDivElement;
  private readonly stripeRow: HTMLDivElement;
  private readonly trimRow: HTMLDivElement;
  private readonly crewRow: HTMLDivElement;

  private readonly flagPaletteRow: HTMLDivElement;
  private readonly flagPatternRow: HTMLDivElement;
  private readonly flagEmblemRow: HTMLDivElement;

  private readonly statusBanner: HTMLDivElement;
  private readonly sailBtn: HTMLButtonElement;

  private profile: CaptainProfile | null = null;
  private captainName = 'Capitão';
  private flag: ShipFlag = { ...DEFAULT_PLAYER_FLAG };
  private shipStyle: ShipStyle = { ...DEFAULT_SHIP_STYLE };
  private previewGalleon = true;
  private visible = false;
  private busy = false;

  // Interactive 3D ship turntable drag
  private dragging = false;
  private lastDragX = 0;

  constructor(
    container: HTMLElement,
    private auth: AuthService,
    private callbacks: ShipyardCallbacks
  ) {
    this.root = document.createElement('div');
    this.root.className = 'shipyard-overlay hidden';
    this.root.innerHTML = `
      <div class="shipyard-drag-zone" data-el="dragZone" title="Arraste para girar o navio">
        <div class="shipyard-top-bar">
          <div class="shipyard-server-pill">
            <span class="net-mini-dot good"></span>
            <span>Servidor Global</span>
            <span class="shipyard-stats-sep">•</span>
            <span data-el="statsText">Recorde Nv.1 · 0 abates</span>
          </div>

          <div class="shipyard-tier-switch" title="Alternar prévia entre bote inicial e galeão evoluído">
            <button type="button" class="shipyard-tier-btn" data-el="tierStarterBtn">Bote (Nv.1)</button>
            <button type="button" class="shipyard-tier-btn active" data-el="tierGalleonBtn">Galeão</button>
          </div>
        </div>

        <div class="shipyard-drag-hint">⟲ Arraste para girar o navio</div>
      </div>

      <aside class="shipyard-panel" role="dialog" aria-label="Personalização do Navio">
        <div class="shipyard-header">
          <div>
            <h2 class="shipyard-title">ESTALEIRO PIRATA</h2>
            <p class="shipyard-sub">Personalize seu navio, bandeira e nick antes de zarpar</p>
          </div>
          <button type="button" class="auth-random-flag-btn" data-el="randomAllBtn" title="Sortear visual completo">
            🎲 Sortear
          </button>
        </div>

        <div class="shipyard-identity-box">
          <div class="shipyard-nameplate-preview">
            <div class="auth-flag-svg" data-el="previewFlagSlot"></div>
            <span class="shipyard-preview-nick" data-el="previewNick">Capitão</span>
            <span class="auth-flag-preview-lvl">Nv.1</span>
          </div>
          <label class="auth-field">
            <span class="auth-label">Nick do Capitão</span>
            <input
              type="text"
              class="auth-input"
              data-el="nickInput"
              placeholder="Seu nome nos sete mares"
              maxlength="24"
              minlength="2"
              autocomplete="nickname"
            />
          </label>
        </div>

        <div class="auth-tabs" role="tablist">
          <div class="auth-tab-indicator" data-el="tabIndicator"></div>
          <button type="button" role="tab" class="auth-tab active" data-el="tabShipBtn" aria-selected="true">
            ⛵ Navio
          </button>
          <button type="button" role="tab" class="auth-tab" data-el="tabFlagBtn" aria-selected="false">
            🏴 Bandeira
          </button>
        </div>

        <div class="shipyard-pane" data-el="shipTabPane">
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
            <span class="shipyard-group-label">Acabamento & Brasão</span>
            <div class="shipyard-swatches cols-5" data-el="trimRow"></div>
          </div>

          <div class="shipyard-group">
            <span class="shipyard-group-label">Uniforme da Tripulação</span>
            <div class="auth-flag-chips" data-el="crewRow"></div>
          </div>
        </div>

        <div class="shipyard-pane hidden" data-el="flagTabPane">
          <div class="shipyard-group">
            <span class="shipyard-group-label">Paleta da Bandeira</span>
            <div class="shipyard-swatches cols-6" data-el="flagPaletteRow"></div>
          </div>

          <div class="shipyard-group">
            <span class="shipyard-group-label">Padrão</span>
            <div class="auth-flag-chips" data-el="flagPatternRow"></div>
          </div>

          <div class="shipyard-group">
            <span class="shipyard-group-label">Emblema</span>
            <div class="auth-flag-chips" data-el="flagEmblemRow"></div>
          </div>
        </div>

        <div class="auth-status hidden" data-el="statusBanner" role="alert"></div>

        <div class="shipyard-actions">
          <button type="button" class="auth-submit-btn shipyard-sail-btn" data-el="sailBtn">
            <span class="auth-btn-label">⚓ Zarpar no Servidor Global</span>
          </button>
          <button type="button" class="secondary-btn shipyard-logout-btn" data-el="logoutBtn">
            Sair da Conta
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
    this.statsText = q('statsText');
    this.tierStarterBtn = q('tierStarterBtn');
    this.tierGalleonBtn = q('tierGalleonBtn');

    this.nickInput = q('nickInput');
    this.previewFlagSlot = q('previewFlagSlot');
    this.previewNickEl = q('previewNick');

    this.tabShipBtn = q('tabShipBtn');
    this.tabFlagBtn = q('tabFlagBtn');
    this.tabIndicator = q('tabIndicator');
    this.shipTabPane = q('shipTabPane');
    this.flagTabPane = q('flagTabPane');

    this.hullRow = q('hullRow');
    this.sailRow = q('sailRow');
    this.stripeRow = q('stripeRow');
    this.trimRow = q('trimRow');
    this.crewRow = q('crewRow');

    this.flagPaletteRow = q('flagPaletteRow');
    this.flagPatternRow = q('flagPatternRow');
    this.flagEmblemRow = q('flagEmblemRow');

    this.statusBanner = q('statusBanner');
    this.sailBtn = q('sailBtn');

    // Prevent UI clicks from falling through to gameplay canvas
    this.root.addEventListener('mousedown', (e) => e.stopPropagation());
    this.root.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });

    // 3D turntable drag rotation on open sea preview area
    this.dragZone.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      this.dragging = true;
      this.lastDragX = e.clientX;
      this.dragZone.setPointerCapture(e.pointerId);
    });
    this.dragZone.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastDragX;
      this.lastDragX = e.clientX;
      this.callbacks.onOrbitDrag(-dx * 0.0085);
    });
    const endDrag = () => {
      this.dragging = false;
    };
    this.dragZone.addEventListener('pointerup', endDrag);
    this.dragZone.addEventListener('pointercancel', endDrag);

    this.tierStarterBtn.addEventListener('click', () => this.setPreviewTier(false));
    this.tierGalleonBtn.addEventListener('click', () => this.setPreviewTier(true));

    this.tabShipBtn.addEventListener('click', () => this.setTab('ship'));
    this.tabFlagBtn.addEventListener('click', () => this.setTab('flag'));

    this.nickInput.addEventListener('input', () => {
      const clean = this.nickInput.value.trim();
      this.captainName = clean.length > 0 ? clean.slice(0, 24) : 'Capitão';
      this.previewNickEl.textContent = this.captainName;
      this.emitPreview();
    });

    q<HTMLButtonElement>('randomAllBtn').addEventListener('click', () => {
      this.flag = createRandomPlayerFlag();
      this.shipStyle = createRandomShipStyle();
      this.syncControls();
      this.emitPreview();
    });

    this.sailBtn.addEventListener('click', () => {
      void this.handleSail();
    });

    q<HTMLButtonElement>('logoutBtn').addEventListener('click', () => {
      if (this.busy) return;
      this.callbacks.onSignOut();
    });

    this.buildPickers();
    this.syncControls();
  }

  private buildPickers(): void {
    // Hull wood tints
    this.hullRow.innerHTML = '';
    for (const h of HULL_TINT_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'auth-swatch-btn';
      btn.title = h.name;
      btn.dataset.value = h.color;
      btn.style.background = h.preview;
      btn.addEventListener('click', () => {
        this.shipStyle = { ...this.shipStyle, hullTint: h.color };
        this.syncControls();
        this.emitPreview();
      });
      this.hullRow.appendChild(btn);
    }

    // Sail cloth colors
    this.sailRow.innerHTML = '';
    for (const s of SAIL_COLOR_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'auth-swatch-btn';
      btn.title = s.name;
      btn.dataset.value = s.color;
      btn.style.background = s.color;
      btn.addEventListener('click', () => {
        this.shipStyle = { ...this.shipStyle, sailColor: s.color };
        this.syncControls();
        this.emitPreview();
      });
      this.sailRow.appendChild(btn);
    }

    // Sail accent stripes
    this.stripeRow.innerHTML = '';
    for (const st of SAIL_STRIPE_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'auth-swatch-btn';
      btn.title = st.name;
      btn.dataset.value = st.color;
      btn.style.background = st.color;
      btn.addEventListener('click', () => {
        this.shipStyle = { ...this.shipStyle, sailStripe: st.color };
        this.syncControls();
        this.emitPreview();
      });
      this.stripeRow.appendChild(btn);
    }

    // Trim & medallion accent
    this.trimRow.innerHTML = '';
    for (const tr of TRIM_COLOR_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'auth-swatch-btn';
      btn.title = tr.name;
      btn.dataset.value = tr.color;
      btn.style.background = tr.color;
      btn.addEventListener('click', () => {
        this.shipStyle = { ...this.shipStyle, trimColor: tr.color };
        this.syncControls();
        this.emitPreview();
      });
      this.trimRow.appendChild(btn);
    }

    // Crew uniform styles
    this.crewRow.innerHTML = '';
    for (const c of CREW_STYLE_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'auth-chip-btn';
      btn.dataset.crew = c.id;
      btn.textContent = c.name;
      btn.addEventListener('click', () => {
        this.shipStyle = { ...this.shipStyle, crewStyle: c.id as CrewStyleId };
        this.syncControls();
        this.emitPreview();
      });
      this.crewRow.appendChild(btn);
    }

    // Flag palettes (all 12!)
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
        this.syncControls();
        this.emitPreview();
      });
      this.flagPaletteRow.appendChild(btn);
    }

    // Flag patterns
    this.flagPatternRow.innerHTML = '';
    for (const pat of FLAG_PATTERNS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'auth-chip-btn';
      btn.dataset.pattern = pat;
      btn.textContent = PATTERN_LABELS[pat];
      btn.addEventListener('click', () => {
        this.flag = { ...this.flag, pattern: pat };
        this.syncControls();
        this.emitPreview();
      });
      this.flagPatternRow.appendChild(btn);
    }

    // Flag emblems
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
        this.syncControls();
        this.emitPreview();
      });
      this.flagEmblemRow.appendChild(btn);
    }
  }

  private setTab(tab: ShipyardTab): void {
    const isShip = tab === 'ship';
    this.tabShipBtn.classList.toggle('active', isShip);
    this.tabShipBtn.setAttribute('aria-selected', String(isShip));
    this.tabFlagBtn.classList.toggle('active', !isShip);
    this.tabFlagBtn.setAttribute('aria-selected', String(!isShip));
    this.tabIndicator.classList.toggle('right', !isShip);
    this.shipTabPane.classList.toggle('hidden', !isShip);
    this.flagTabPane.classList.toggle('hidden', isShip);
  }

  private setPreviewTier(galleon: boolean): void {
    this.previewGalleon = galleon;
    this.tierStarterBtn.classList.toggle('active', !galleon);
    this.tierGalleonBtn.classList.toggle('active', galleon);
    this.emitPreview();
  }

  private syncControls(): void {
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
    this.crewRow.querySelectorAll<HTMLButtonElement>('[data-crew]').forEach((b) => {
      b.classList.toggle('selected', b.dataset.crew === this.shipStyle.crewStyle);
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

  private emitPreview(): void {
    if (!this.visible) return;
    this.callbacks.onPreviewChange(this.captainName, this.flag, this.shipStyle, this.previewGalleon);
  }

  show(profile: CaptainProfile): void {
    this.profile = profile;
    this.captainName = profile.captain_name;
    this.flag = { ...profile.flag_config };
    this.shipStyle = { ...profile.ship_config };
    this.nickInput.value = profile.captain_name;
    this.statsText.textContent = `Recorde Nv.${profile.best_level} · ${profile.total_kills} abates`;

    this.visible = true;
    this.busy = false;
    this.sailBtn.disabled = false;
    this.sailBtn.classList.remove('loading');
    this.clearStatus();
    this.setTab('ship');
    this.setPreviewTier(true);
    this.syncControls();
    this.root.classList.remove('hidden');
    this.emitPreview();
  }

  hide(): void {
    this.visible = false;
    this.dragging = false;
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
      this.showStatus('error', 'Escolha um nick entre 2 e 24 caracteres.');
      this.nickInput.focus();
      return;
    }

    this.busy = true;
    this.sailBtn.disabled = true;
    this.sailBtn.classList.add('loading');
    this.clearStatus();

    try {
      const res = await this.auth.saveCustomization(this.profile, nick, this.flag, this.shipStyle);
      if (!res.ok) {
        this.showStatus('error', res.message ?? 'Erro ao salvar personalização.');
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
