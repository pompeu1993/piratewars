import type { AuthService, CaptainProfile } from '../core/AuthService';
import { DEFAULT_SEA_ROOMS, type SeaRoomInfo } from '../core/NetProtocol';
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

export interface AuthScreenCallbacks {
  onAuthenticated: (profile: CaptainProfile, roomId: string) => void;
  onToggleMute: () => boolean;
}

type AuthTab = 'login' | 'signup';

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

export class AuthScreen {
  private readonly root: HTMLDivElement;
  private readonly tabLoginBtn: HTMLButtonElement;
  private readonly tabSignupBtn: HTMLButtonElement;
  private readonly tabIndicator: HTMLDivElement;

  private readonly loginForm: HTMLFormElement;
  private readonly loginEmail: HTMLInputElement;
  private readonly loginPassword: HTMLInputElement;
  private readonly loginSubmitBtn: HTMLButtonElement;

  private readonly signupForm: HTMLFormElement;
  private readonly signupCaptain: HTMLInputElement;
  private readonly signupEmail: HTMLInputElement;
  private readonly signupPassword: HTMLInputElement;
  private readonly signupSubmitBtn: HTMLButtonElement;

  private readonly flagPreviewSvg: HTMLDivElement;
  private readonly flagPreviewName: HTMLSpanElement;
  private readonly paletteRow: HTMLDivElement;
  private readonly patternRow: HTMLDivElement;
  private readonly emblemRow: HTMLDivElement;

  private readonly statusBanner: HTMLDivElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly battleCountEl: HTMLSpanElement;
  private readonly roomPillsEl: HTMLDivElement;

  private activeTab: AuthTab = 'login';
  private selectedRoomId: string = DEFAULT_SEA_ROOMS[0].id;
  private rooms: SeaRoomInfo[] = [...DEFAULT_SEA_ROOMS];
  private flag: ShipFlag = { ...DEFAULT_PLAYER_FLAG };
  private busy = false;
  private visible = false;

  constructor(
    container: HTMLElement,
    private auth: AuthService,
    private callbacks: AuthScreenCallbacks
  ) {
    this.root = document.createElement('div');
    this.root.className = 'auth-overlay hidden';
    this.root.innerHTML = `
      <div class="auth-vignette" aria-hidden="true"></div>
      <div class="auth-embers" aria-hidden="true">
        <span></span><span></span><span></span><span></span>
        <span></span><span></span><span></span><span></span>
      </div>

      <div class="auth-live-pill">
        <span class="auth-live-dot"></span>
        <span data-el="battleCount">Batalha ao vivo nos Sete Mares</span>
      </div>

      <button type="button" class="auth-sound-btn" data-el="muteBtn" title="Som da batalha">🔊</button>

      <div class="auth-card" role="dialog" aria-labelledby="auth-brand-title">
        <div class="auth-brand">
          <div class="auth-crest" aria-hidden="true">
            <svg width="34" height="34" viewBox="0 0 36 36" fill="none">
              <circle cx="18" cy="18" r="16" stroke="url(#crestGold)" stroke-width="1.6" stroke-dasharray="3 2.5" opacity="0.7" />
              <path d="M10 25L25 10M25 10H20M25 10V15" stroke="#ffd54f" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
              <path d="M26 25L11 10M11 10H16M11 10V15" stroke="#ffe8a3" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
              <circle cx="18" cy="17.5" r="4.6" fill="#0d2236" stroke="#ffd54f" stroke-width="1.6" />
              <circle cx="16.4" cy="17.2" r="0.9" fill="#ffd54f" />
              <circle cx="19.6" cy="17.2" r="0.9" fill="#ffd54f" />
              <defs>
                <linearGradient id="crestGold" x1="2" y1="2" x2="34" y2="34">
                  <stop stop-color="#ffe082" />
                  <stop offset="1" stop-color="#ff8f00" />
                </linearGradient>
              </defs>
            </svg>
          </div>
          <h1 id="auth-brand-title" class="auth-title">PIRATES WARS</h1>
          <p class="auth-subtitle">Comande seu navio, saqueie os mares e torne-se o Man-o'-War</p>
        </div>

        <div class="auth-tabs" role="tablist">
          <div class="auth-tab-indicator" data-el="tabIndicator"></div>
          <button type="button" role="tab" class="auth-tab active" data-el="tabLoginBtn" aria-selected="true">
            Entrar
          </button>
          <button type="button" role="tab" class="auth-tab" data-el="tabSignupBtn" aria-selected="false">
            Criar Conta
          </button>
        </div>

        <div class="auth-room-picker">
          <span class="auth-room-label">Servidor Multiplayer</span>
          <div class="auth-room-pills" data-el="roomPills"></div>
        </div>

        <div class="auth-status hidden" data-el="statusBanner" role="alert"></div>

        <form class="auth-form" data-el="loginForm" novalidate>
          <label class="auth-field">
            <span class="auth-label">E-mail</span>
            <input
              type="email"
              class="auth-input"
              data-el="loginEmail"
              placeholder="capitao@mares.com"
              autocomplete="email"
              required
            />
          </label>

          <label class="auth-field">
            <span class="auth-label">Senha</span>
            <div class="auth-password-wrap">
              <input
                type="password"
                class="auth-input"
                data-el="loginPassword"
                placeholder="Sua senha secreta"
                autocomplete="current-password"
                minlength="6"
                required
              />
              <button type="button" class="auth-eye-btn" data-toggle-pw="loginPassword" title="Mostrar senha">👁</button>
            </div>
          </label>

          <button type="submit" class="auth-submit-btn" data-el="loginSubmitBtn">
            <span class="auth-btn-label">Zarpar para a Batalha</span>
          </button>
        </form>

        <form class="auth-form hidden" data-el="signupForm" novalidate>
          <label class="auth-field">
            <span class="auth-label">Nome do Capitão</span>
            <input
              type="text"
              class="auth-input"
              data-el="signupCaptain"
              placeholder="Ex: Barba Dourada"
              maxlength="24"
              minlength="2"
              autocomplete="nickname"
              required
            />
          </label>

          <div class="auth-flag-box">
            <div class="auth-flag-header">
              <div class="auth-flag-preview-pill">
                <div class="auth-flag-svg" data-el="flagPreviewSvg"></div>
                <span class="auth-flag-preview-name" data-el="flagPreviewName">Seu Capitão</span>
                <span class="auth-flag-preview-lvl">Nv.1</span>
              </div>
              <button type="button" class="auth-random-flag-btn" data-el="randomFlagBtn" title="Sortear bandeira">
                🎲 Sortear
              </button>
            </div>

            <div class="auth-flag-swatches" data-el="paletteRow" aria-label="Cores da bandeira"></div>

            <div class="auth-flag-controls">
              <div class="auth-flag-chips" data-el="patternRow" aria-label="Padrão da bandeira"></div>
              <div class="auth-flag-chips" data-el="emblemRow" aria-label="Emblema da bandeira"></div>
            </div>
          </div>

          <label class="auth-field">
            <span class="auth-label">E-mail</span>
            <input
              type="email"
              class="auth-input"
              data-el="signupEmail"
              placeholder="capitao@mares.com"
              autocomplete="email"
              required
            />
          </label>

          <label class="auth-field">
            <span class="auth-label">Senha (mínimo 6 caracteres)</span>
            <div class="auth-password-wrap">
              <input
                type="password"
                class="auth-input"
                data-el="signupPassword"
                placeholder="Crie uma senha forte"
                autocomplete="new-password"
                minlength="6"
                required
              />
              <button type="button" class="auth-eye-btn" data-toggle-pw="signupPassword" title="Mostrar senha">👁</button>
            </div>
          </label>

          <button type="submit" class="auth-submit-btn" data-el="signupSubmitBtn">
            <span class="auth-btn-label">Criar Conta e Zarpar</span>
          </button>
        </form>

        <div class="auth-footer-note">
          Progresso, bandeira e recordes salvos na nuvem
        </div>
      </div>
    `;
    container.appendChild(this.root);

    const q = <T extends Element>(name: string): T => {
      const el = this.root.querySelector(`[data-el="${name}"]`);
      if (!el) throw new Error(`AuthScreen element missing: ${name}`);
      return el as T;
    };

    this.tabLoginBtn = q('tabLoginBtn');
    this.tabSignupBtn = q('tabSignupBtn');
    this.tabIndicator = q('tabIndicator');
    this.loginForm = q('loginForm');
    this.loginEmail = q('loginEmail');
    this.loginPassword = q('loginPassword');
    this.loginSubmitBtn = q('loginSubmitBtn');

    this.signupForm = q('signupForm');
    this.signupCaptain = q('signupCaptain');
    this.signupEmail = q('signupEmail');
    this.signupPassword = q('signupPassword');
    this.signupSubmitBtn = q('signupSubmitBtn');

    this.flagPreviewSvg = q('flagPreviewSvg');
    this.flagPreviewName = q('flagPreviewName');
    this.paletteRow = q('paletteRow');
    this.patternRow = q('patternRow');
    this.emblemRow = q('emblemRow');

    this.statusBanner = q('statusBanner');
    this.muteBtn = q('muteBtn');
    this.battleCountEl = q('battleCount');
    this.roomPillsEl = q('roomPills');

    // Prevent clicks/touches inside AuthScreen from reaching the 3D canvas
    this.root.addEventListener('mousedown', (e) => e.stopPropagation());
    this.root.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });

    this.tabLoginBtn.addEventListener('click', () => this.setTab('login'));
    this.tabSignupBtn.addEventListener('click', () => this.setTab('signup'));

    this.root.querySelectorAll<HTMLButtonElement>('[data-toggle-pw]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.togglePw;
        const target = key === 'loginPassword' ? this.loginPassword : this.signupPassword;
        const show = target.type === 'password';
        target.type = show ? 'text' : 'password';
        btn.textContent = show ? '🙈' : '👁';
      });
    });

    q<HTMLButtonElement>('randomFlagBtn').addEventListener('click', () => {
      this.flag = createRandomPlayerFlag();
      this.syncFlagCustomizers();
    });

    this.signupCaptain.addEventListener('input', () => {
      const clean = this.signupCaptain.value.trim();
      this.flagPreviewName.textContent = clean.length > 0 ? clean : 'Seu Capitão';
    });

    this.muteBtn.addEventListener('click', () => {
      const muted = this.callbacks.onToggleMute();
      this.muteBtn.textContent = muted ? '🔇' : '🔊';
    });

    this.loginForm.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.handleLogin();
    });

    this.signupForm.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.handleSignup();
    });

    this.buildFlagPickers();
    this.syncFlagCustomizers();
    this.renderRoomPills();

    if (!this.auth.isConfigured) {
      this.showStatus(
        'error',
        'Variáveis do Supabase (VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY) não configuradas.'
      );
    }
  }

  setRooms(rooms: readonly SeaRoomInfo[]): void {
    if (rooms.length === 0) return;
    this.rooms = [...rooms];
    if (!this.rooms.some((r) => r.id === this.selectedRoomId)) {
      this.selectedRoomId = this.rooms[0].id;
    }
    this.renderRoomPills();
  }

  getSelectedRoomId(): string {
    return this.selectedRoomId;
  }

  private renderRoomPills(): void {
    this.roomPillsEl.innerHTML = '';
    for (const room of this.rooms) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `auth-room-pill${room.id === this.selectedRoomId ? ' selected' : ''}`;
      btn.textContent = room.name;
      btn.addEventListener('click', () => {
        this.selectedRoomId = room.id;
        this.renderRoomPills();
      });
      this.roomPillsEl.appendChild(btn);
    }
  }

  private buildFlagPickers(): void {
    // 8 crisp curated pirate color palettes
    const featured = FLAG_PALETTES.slice(0, 8);
    this.paletteRow.innerHTML = '';
    for (const p of featured) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'auth-swatch-btn';
      btn.title = p.name;
      btn.dataset.bg = p.bg;
      btn.style.background = `linear-gradient(135deg, ${p.bg} 48%, ${p.secondary} 48%, ${p.secondary} 80%, ${p.emblemColor} 80%)`;
      btn.addEventListener('click', () => {
        this.flag = { ...this.flag, bg: p.bg, secondary: p.secondary, emblemColor: p.emblemColor };
        this.syncFlagCustomizers();
      });
      this.paletteRow.appendChild(btn);
    }

    // Patterns
    this.patternRow.innerHTML = '';
    for (const pat of FLAG_PATTERNS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'auth-chip-btn';
      btn.dataset.pattern = pat;
      btn.textContent = PATTERN_LABELS[pat];
      btn.addEventListener('click', () => {
        this.flag = { ...this.flag, pattern: pat };
        this.syncFlagCustomizers();
      });
      this.patternRow.appendChild(btn);
    }

    // Emblems
    this.emblemRow.innerHTML = '';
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
        this.syncFlagCustomizers();
      });
      this.emblemRow.appendChild(btn);
    }
  }

  private syncFlagCustomizers(): void {
    this.flagPreviewSvg.innerHTML = renderFlagSvg(this.flag);
    this.paletteRow.querySelectorAll<HTMLButtonElement>('.auth-swatch-btn').forEach((b) => {
      b.classList.toggle('selected', b.dataset.bg === this.flag.bg);
    });
    this.patternRow.querySelectorAll<HTMLButtonElement>('[data-pattern]').forEach((b) => {
      b.classList.toggle('selected', b.dataset.pattern === this.flag.pattern);
    });
    this.emblemRow.querySelectorAll<HTMLButtonElement>('[data-emblem]').forEach((b) => {
      b.classList.toggle('selected', b.dataset.emblem === this.flag.emblem);
    });
  }

  setTab(tab: AuthTab): void {
    if (this.busy) return;
    this.activeTab = tab;
    const isLogin = tab === 'login';
    this.tabLoginBtn.classList.toggle('active', isLogin);
    this.tabLoginBtn.setAttribute('aria-selected', String(isLogin));
    this.tabSignupBtn.classList.toggle('active', !isLogin);
    this.tabSignupBtn.setAttribute('aria-selected', String(!isLogin));
    this.tabIndicator.classList.toggle('right', !isLogin);

    this.loginForm.classList.toggle('hidden', !isLogin);
    this.signupForm.classList.toggle('hidden', isLogin);
    this.clearStatus();
  }

  show(): void {
    this.visible = true;
    this.root.classList.remove('hidden');
    this.setBusy(false);
    this.clearStatus();
  }

  hide(): void {
    this.visible = false;
    this.root.classList.add('hidden');
  }

  get isVisible(): boolean {
    return this.visible;
  }

  updateLiveBattleBadge(activeShipCount: number): void {
    if (!this.visible) return;
    this.battleCountEl.textContent = `Batalha ao vivo • ${activeShipCount} navios em combate`;
  }

  setMutedIcon(muted: boolean): void {
    this.muteBtn.textContent = muted ? '🔇' : '🔊';
  }

  private showStatus(kind: 'error' | 'success', text: string): void {
    this.statusBanner.textContent = text;
    this.statusBanner.className = `auth-status ${kind}`;
  }

  private clearStatus(): void {
    this.statusBanner.textContent = '';
    this.statusBanner.className = 'auth-status hidden';
  }

  private setBusy(busy: boolean): void {
    this.busy = busy;
    this.loginSubmitBtn.disabled = busy;
    this.signupSubmitBtn.disabled = busy;
    this.loginSubmitBtn.classList.toggle('loading', busy && this.activeTab === 'login');
    this.signupSubmitBtn.classList.toggle('loading', busy && this.activeTab === 'signup');
  }

  private async handleLogin(): Promise<void> {
    if (this.busy) return;
    const email = this.loginEmail.value.trim();
    const password = this.loginPassword.value;
    if (!email || !password) {
      this.showStatus('error', 'Preencha seu e-mail e sua senha para entrar.');
      return;
    }

    this.clearStatus();
    this.setBusy(true);
    try {
      const res = await this.auth.signIn(email, password);
      if (!res.ok || !res.profile) {
        this.showStatus('error', res.message ?? 'Não foi possível entrar.');
        return;
      }
      this.loginPassword.value = '';
      this.callbacks.onAuthenticated(res.profile, this.selectedRoomId);
    } finally {
      this.setBusy(false);
    }
  }

  private async handleSignup(): Promise<void> {
    if (this.busy) return;
    const captain = this.signupCaptain.value.trim();
    const email = this.signupEmail.value.trim();
    const password = this.signupPassword.value;

    if (captain.length < 2 || captain.length > 24) {
      this.showStatus('error', 'Escolha um nome de capitão entre 2 e 24 caracteres.');
      this.signupCaptain.focus();
      return;
    }
    if (!email || !email.includes('@')) {
      this.showStatus('error', 'Informe um endereço de e-mail válido.');
      this.signupEmail.focus();
      return;
    }
    if (password.length < 6) {
      this.showStatus('error', 'A senha precisa ter pelo menos 6 caracteres.');
      this.signupPassword.focus();
      return;
    }

    this.clearStatus();
    this.setBusy(true);
    try {
      const res = await this.auth.signUp(email, password, captain, this.flag);
      if (!res.ok) {
        this.showStatus('error', res.message ?? 'Erro ao criar conta.');
        return;
      }
      if (res.needsEmailConfirmation) {
        this.signupPassword.value = '';
        this.showStatus(
          'success',
          res.message ?? 'Conta criada! Confirme seu e-mail para começar a jogar.'
        );
        return;
      }
      if (res.profile) {
        this.signupPassword.value = '';
        this.callbacks.onAuthenticated(res.profile, this.selectedRoomId);
      }
    } finally {
      this.setBusy(false);
    }
  }
}
