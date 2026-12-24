import * as THREE from 'three';
import type { CaptainProfile } from '../core/AuthService';
import { renderFlagSvg } from '../core/FlagGenerator';
import type { NetworkHudStatus } from '../core/MultiplayerManager';
import type { SeaRoomInfo } from '../core/NetProtocol';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
import {
  BARREL_SKILL_CONFIG,
  DUTCHMAN_CONFIG,
  GHOST_MIST_CONFIG,
  GREEK_FIRE_CONFIG,
  MORTAR_SKILL_CONFIG,
  type ShipEntity,
} from '../simulation/ShipEntity';

export interface HudCallbacks {
  onRespawn: () => void;
  onBuyDutchman: () => boolean;
  onUseDutchman: () => void;
  onBuyBarrel: () => boolean;
  onUseBarrel: () => void;
  onBuyMortar: () => boolean;
  onUseMortar: () => void;
  onBuyGhostMist: () => boolean;
  onUseGhostMist: () => void;
  onBuyGreekFire: () => boolean;
  onUseGreekFire: () => void;
  onTouchJoystick: (active: boolean, x: number, y: number) => void;
  onTouchFire: (held: boolean) => void;
  onTouchFlipSide: () => void;
  onTouchReload: () => void;
  onToggleCamera: () => void;
  onToggleMute: () => boolean;
  onSignOut: () => void;
  onSwitchRoom: (roomId: string) => void;
}

const RING_RADIUS = 14.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const TOP_RANK_COUNT = 7;

export class HudController {
  private readonly root: HTMLDivElement;
  private readonly loadingScreen: HTMLDivElement;
  private readonly loadingText: HTMLDivElement;
  private readonly loadingBar: HTMLDivElement;

  private readonly gameOverScreen: HTMLDivElement;
  private readonly gameOverSummary: HTMLDivElement;

  private readonly hpBar: HTMLDivElement;
  private readonly shotWrap: HTMLDivElement;
  private readonly shotRingProgress: SVGCircleElement;
  private readonly shotCount: HTMLSpanElement;
  private readonly sideIndicator: HTMLSpanElement;

  private readonly grimoireBtn: HTMLButtonElement;
  private readonly grimoireGoldBadge: HTMLSpanElement;
  private readonly grimoirePopover: HTMLDivElement;
  private readonly grimoireGoldText: HTMLSpanElement;
  private readonly buyDutchmanBtn: HTMLButtonElement;
  private readonly buyBarrelBtn: HTMLButtonElement;
  private readonly buyMortarBtn: HTMLButtonElement;
  private readonly buyGhostBtn: HTMLButtonElement;
  private readonly buyGreekBtn: HTMLButtonElement;

  private readonly dutchmanSkillBtn: HTMLButtonElement;
  private readonly dutchmanRing: SVGCircleElement;
  private readonly dutchmanBadge: HTMLSpanElement;

  private readonly barrelSkillBtn: HTMLButtonElement;
  private readonly barrelRing: SVGCircleElement;
  private readonly barrelBadge: HTMLSpanElement;

  private readonly mortarSkillBtn: HTMLButtonElement;
  private readonly mortarRing: SVGCircleElement;
  private readonly mortarBadge: HTMLSpanElement;

  private readonly ghostSkillBtn: HTMLButtonElement;
  private readonly ghostRing: SVGCircleElement;
  private readonly ghostBadge: HTMLSpanElement;

  private readonly greekSkillBtn: HTMLButtonElement;
  private readonly greekRing: SVGCircleElement;
  private readonly greekBadge: HTMLSpanElement;

  private readonly rankingCard: HTMLDivElement;
  private readonly rankingTitle: HTMLDivElement;
  private readonly rankingList: HTMLUListElement;
  private readonly netBadge: HTMLSpanElement;
  private readonly netDot: HTMLSpanElement;
  private readonly netText: HTMLSpanElement;
  private readonly roomSelect: HTMLSelectElement;
  private readonly leaderTracker: HTMLDivElement;
  private readonly leaderArrowWrap: HTMLDivElement;
  private readonly leaderDist: HTMLSpanElement;
  private readonly toastEl: HTMLDivElement;
  private readonly touchFireBtn: HTMLButtonElement;
  private readonly touchSideBtn: HTMLButtonElement;
  private readonly mobileMuteBtn: HTMLButtonElement;
  private readonly accountFlagSlot: HTMLDivElement;
  private readonly accountNameEl: HTMLSpanElement;
  private readonly accountMetaEl: HTMLSpanElement;
  private readonly gameOverRecord: HTMLDivElement;
  private currentProfile: CaptainProfile | null = null;

  private grimoireOpen = false;
  private rankingCollapsed = false;
  private joyTouchId: number | null = null;
  private fireTouchId: number | null = null;
  private toastTimeout: number | null = null;
  private lastRankingSignature = '';
  private wasPlayerLeader = false;
  private readonly tmpWorldPos = new THREE.Vector3();
  private readonly tmpViewPos = new THREE.Vector3();
  private readonly tmpNdcPos = new THREE.Vector3();

  constructor(container: HTMLElement, callbacks: HudCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'hud-root';
    this.root.innerHTML = `
      <div class="hud-ranking" data-el="rankingCard">
        <div class="ranking-title" data-el="rankingTitle">
          <span>Ranking</span>
          <span class="net-mini-badge" data-el="netBadge" title="Status Multiplayer Supabase Realtime">
            <span class="net-mini-dot" data-el="netDot"></span>
            <span data-el="netText">Online</span>
          </span>
        </div>
        <ul class="ranking-list" data-el="rankingList"></ul>
      </div>

      <div class="leader-tracker" data-el="leaderTracker">
        <div class="leader-skull-ring">
          <div class="leader-arrow-wrap" data-el="leaderArrowWrap">
            <div class="leader-arrow"></div>
          </div>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 2C7.03 2 3 5.58 3 10c0 2.52 1.31 4.77 3.36 6.23L6.5 19.5c0 .83.67 1.5 1.5 1.5h1v-2.2h1.5V21h3v-2.2H15V21h1c.83 0 1.5-.67 1.5-1.5l.14-3.27C19.69 14.77 21 12.52 21 10c0-4.42-4.03-8-9-8zm-3.2 9.5a1.9 1.9 0 1 1 0-3.8 1.9 1.9 0 0 1 0 3.8zm3.2 2.9-1.15-2h2.3L12 14.4zm3.2-2.9a1.9 1.9 0 1 1 0-3.8 1.9 1.9 0 0 1 0 3.8z" />
          </svg>
        </div>
        <span class="leader-dist" data-el="leaderDist">Man-o'-War</span>
      </div>

      <div class="grimoire-popover" data-el="grimoirePopover">
        <div class="grimoire-header">
          <span class="grimoire-title">Grimório Pirata</span>
          <div class="grimoire-header-right">
            <span class="grimoire-gold" data-el="grimoireGoldText">0 Gold</span>
            <button class="grimoire-close-btn" data-el="grimoireCloseBtn" aria-label="Fechar">✕</button>
          </div>
        </div>

        <div class="grimoire-skill-card">
          <div class="grimoire-skill-top">
            <span class="grimoire-skill-name" style="color:#ffcc80">Barris de Bombas</span>
            <span class="grimoire-skill-cost">${BARREL_SKILL_CONFIG.goldCost} Gold</span>
          </div>
          <div class="grimoire-skill-desc">
            Joga barris explosivos flutuantes no mar atrás do barco que detonam ao contato com inimigos ou tiros.
          </div>
          <button class="grimoire-buy-btn" data-el="buyBarrelBtn">
            Comprar (${BARREL_SKILL_CONFIG.goldCost} Gold)
          </button>
        </div>

        <div class="grimoire-skill-card">
          <div class="grimoire-skill-top">
            <span class="grimoire-skill-name">Holandês Voador</span>
            <span class="grimoire-skill-cost">${DUTCHMAN_CONFIG.goldCost} Gold</span>
          </div>
          <div class="grimoire-skill-desc">
            Para por 1s com bolhas, submerge sob as ondas com imunidade, dispara um dash subaquático e emerge causando dano de impacto na área.
          </div>
          <button class="grimoire-buy-btn" data-el="buyDutchmanBtn">
            Comprar (${DUTCHMAN_CONFIG.goldCost} Gold)
          </button>
        </div>

        <div class="grimoire-skill-card">
          <div class="grimoire-skill-top">
            <span class="grimoire-skill-name" style="color:#b2f5ff">Névoa Fantasma</span>
            <span class="grimoire-skill-cost">${GHOST_MIST_CONFIG.goldCost} Gold</span>
          </div>
          <div class="grimoire-skill-desc">
            Transforma o navio em névoa espectral por 4s: não pode ser atingido por tiros, habilidades ou colisões e desliza mais rápido.
          </div>
          <button class="grimoire-buy-btn" data-el="buyGhostBtn">
            Comprar (${GHOST_MIST_CONFIG.goldCost} Gold)
          </button>
        </div>

        <div class="grimoire-skill-card">
          <div class="grimoire-skill-top">
            <span class="grimoire-skill-name" style="color:#69f0ae">Barril de Fogo Grego</span>
            <span class="grimoire-skill-cost">${GREEK_FIRE_CONFIG.goldCost} Gold</span>
          </div>
          <div class="grimoire-skill-desc">
            Arremessa um barril alquímico que espalha fogo esmeralda na água, queimando todos os navios que estiverem ou passarem pela área.
          </div>
          <button class="grimoire-buy-btn" data-el="buyGreekBtn">
            Comprar (${GREEK_FIRE_CONFIG.goldCost} Gold)
          </button>
        </div>

        <div class="grimoire-skill-card">
          <div class="grimoire-skill-top">
            <span class="grimoire-skill-name" style="color:#ff8a80">Morteiros</span>
            <span class="grimoire-skill-cost">${MORTAR_SKILL_CONFIG.goldCost} Gold</span>
          </div>
          <div class="grimoire-skill-desc">
            Dispara uma salva de morteiros pro alto mirando o cursor; zonas vermelhas no mar demarcam onde as bombas vão cair.
          </div>
          <button class="grimoire-buy-btn" data-el="buyMortarBtn">
            Comprar (${MORTAR_SKILL_CONFIG.goldCost} Gold)
          </button>
        </div>

        <div class="grimoire-room-row">
          <span class="grimoire-room-label">Mar / Servidor</span>
          <select class="grimoire-room-select" data-el="roomSelect" aria-label="Escolher servidor multiplayer"></select>
        </div>

        <div class="grimoire-account-bar">
          <div class="grimoire-account-info">
            <div class="grimoire-account-flag" data-el="accountFlagSlot"></div>
            <div class="grimoire-account-text">
              <span class="grimoire-account-name" data-el="accountName">Capitão</span>
              <span class="grimoire-account-meta" data-el="accountMeta">Recorde Nv.1 · 0 abates</span>
            </div>
          </div>
          <button type="button" class="grimoire-logout-btn" data-el="grimoireLogoutBtn" title="Sair da conta">Sair</button>
        </div>
      </div>

      <div class="hud-minimal-bottom">
        <div class="shot-icon-wrap" data-el="shotWrap" title="Disparo Lateral">
          <svg class="shot-ring" viewBox="0 0 34 34" width="34" height="34" aria-hidden="true">
            <circle class="shot-ring-bg" cx="17" cy="17" r="${RING_RADIUS}" />
            <circle
              class="shot-ring-progress"
              data-el="shotRingProgress"
              cx="17"
              cy="17"
              r="${RING_RADIUS}"
              stroke-dasharray="${RING_CIRCUMFERENCE.toFixed(2)}"
              stroke-dashoffset="0"
            />
          </svg>
          <svg class="shot-glyph" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="11" cy="13" r="6.5" />
            <path d="M16.5 6.5 L20.5 3.5 M18 9.5 L22 9.5 M14.5 5 L15.5 2" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" fill="none" />
          </svg>
          <span class="shot-count" data-el="shotCount">3</span>
        </div>

        <div class="hp-minimal-wrap">
          <div class="hp-minimal-track">
            <div class="hp-minimal-fill" data-el="hpBar" style="width:100%"></div>
          </div>
        </div>

        <span class="side-indicator" data-el="sideIndicator" title="Lado ativo (Q / E ou Mouse)">►</span>

        <span class="hud-divider"></span>

        <button class="grimoire-btn" data-el="grimoireBtn" title="Grimório Pirata (G)">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
            <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
            <path d="M9 7h7M9 11h5" />
          </svg>
          <span class="grimoire-gold-badge" data-el="grimoireGoldBadge">0</span>
        </button>

        <button class="skill-btn hidden" data-el="dutchmanSkillBtn" title="Holandês Voador (1 / F / Shift)">
          <svg class="shot-ring" viewBox="0 0 34 34" width="34" height="34" aria-hidden="true">
            <circle class="shot-ring-bg" cx="17" cy="17" r="${RING_RADIUS}" />
            <circle
              class="skill-ring-progress"
              data-el="dutchmanRing"
              cx="17"
              cy="17"
              r="${RING_RADIUS}"
              stroke-dasharray="${RING_CIRCUMFERENCE.toFixed(2)}"
              stroke-dashoffset="0"
            />
          </svg>
          <svg class="skill-glyph" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M2 15c2-2 4-2 6 0s4 2 6 0 4-2 6 0" />
            <path d="M4 19c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 4 0" />
            <path d="M12 4v7m0 0-3-3m3 3 3-3" />
          </svg>
          <span class="skill-key-badge" data-el="dutchmanBadge">1</span>
        </button>

        <button class="skill-btn barrel-skill hidden" data-el="barrelSkillBtn" title="Barris de Bombas (2)">
          <svg class="shot-ring" viewBox="0 0 34 34" width="34" height="34" aria-hidden="true">
            <circle class="shot-ring-bg" cx="17" cy="17" r="${RING_RADIUS}" />
            <circle
              class="skill-ring-progress"
              data-el="barrelRing"
              cx="17"
              cy="17"
              r="${RING_RADIUS}"
              stroke-dasharray="${RING_CIRCUMFERENCE.toFixed(2)}"
              stroke-dashoffset="0"
            />
          </svg>
          <svg class="skill-glyph" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="6" y="7" width="12" height="14" rx="3" />
            <path d="M6 12h12M6 16h12M12 7V4m0 0 2.5-1.5" />
          </svg>
          <span class="skill-key-badge" data-el="barrelBadge">2</span>
        </button>

        <button class="skill-btn mortar-skill hidden" data-el="mortarSkillBtn" title="Morteiros (3)">
          <svg class="shot-ring" viewBox="0 0 34 34" width="34" height="34" aria-hidden="true">
            <circle class="shot-ring-bg" cx="17" cy="17" r="${RING_RADIUS}" />
            <circle
              class="skill-ring-progress"
              data-el="mortarRing"
              cx="17"
              cy="17"
              r="${RING_RADIUS}"
              stroke-dasharray="${RING_CIRCUMFERENCE.toFixed(2)}"
              stroke-dashoffset="0"
            />
          </svg>
          <svg class="skill-glyph" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="7" />
            <circle cx="12" cy="12" r="2.2" fill="currentColor" />
            <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
          </svg>
          <span class="skill-key-badge" data-el="mortarBadge">3</span>
        </button>

        <button class="skill-btn ghost-skill hidden" data-el="ghostSkillBtn" title="Névoa Fantasma (4)">
          <svg class="shot-ring" viewBox="0 0 34 34" width="34" height="34" aria-hidden="true">
            <circle class="shot-ring-bg" cx="17" cy="17" r="${RING_RADIUS}" />
            <circle
              class="skill-ring-progress"
              data-el="ghostRing"
              cx="17"
              cy="17"
              r="${RING_RADIUS}"
              stroke-dasharray="${RING_CIRCUMFERENCE.toFixed(2)}"
              stroke-dashoffset="0"
            />
          </svg>
          <svg class="skill-glyph" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M5 10c2-2 4-2 6 0s4 2 6 0 2-1 3-1" />
            <path d="M3 15c2-2 5-2 7 0s5 2 7 0 2-1 4-1" />
            <path d="M7 6c1.5-1.2 3.5-1.2 5 0s3.5 1.2 5 0" />
          </svg>
          <span class="skill-key-badge" data-el="ghostBadge">4</span>
        </button>

        <button class="skill-btn greek-skill hidden" data-el="greekSkillBtn" title="Barril de Fogo Grego (5)">
          <svg class="shot-ring" viewBox="0 0 34 34" width="34" height="34" aria-hidden="true">
            <circle class="shot-ring-bg" cx="17" cy="17" r="${RING_RADIUS}" />
            <circle
              class="skill-ring-progress"
              data-el="greekRing"
              cx="17"
              cy="17"
              r="${RING_RADIUS}"
              stroke-dasharray="${RING_CIRCUMFERENCE.toFixed(2)}"
              stroke-dashoffset="0"
            />
          </svg>
          <svg class="skill-glyph" width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12.5 2.5c.8 3.2-1.8 4.9-1.8 7.3 0 1.4 1 2.4 2.2 2.4 1.6 0 2.6-1.5 2.3-3.5 2.7 1.9 4.3 4.6 4.3 7.4 0 3.7-3.1 6.4-7.5 6.4S4.5 19.8 4.5 16c0-4 2.9-7.4 8-13.5z" />
          </svg>
          <span class="skill-key-badge" data-el="greekBadge">5</span>
        </button>

        <div class="mobile-top-utils">
          <button class="mobile-util-btn" data-el="mobileCamBtn" title="Alternar Câmera">🎥</button>
          <button class="mobile-util-btn" data-el="mobileMuteBtn" title="Som">🔊</button>
        </div>
      </div>

      <div class="touch-controls">
        <div class="touch-joystick-base" data-el="joyBase">
          <div class="touch-joystick-knob" data-el="joyKnob"></div>
        </div>
        <div class="touch-combat-pad">
          <div class="touch-sub-btns">
            <button class="touch-action-btn" data-el="touchSideBtn" title="Trocar Lado">►</button>
            <button class="touch-action-btn" data-el="touchReloadBtn" title="Recarregar">↻</button>
          </div>
          <button class="touch-fire-btn" data-el="touchFireBtn" title="Atirar">
            <svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="11" cy="13" r="6.5" />
              <path d="M16.5 6.5 L20.5 3.5 M18 9.5 L22 9.5 M14.5 5 L15.5 2" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" fill="none" />
            </svg>
          </button>
        </div>
      </div>

      <div class="hud-toast" data-el="toast"></div>

      <div class="overlay-screen" data-el="loadingScreen">
        <div class="overlay-card">
          <div class="overlay-title">PIRATES WARS</div>
          <div class="overlay-sub" data-el="loadingText">Preparando frota voxel...</div>
          <div class="loading-track">
            <div class="loading-fill" data-el="loadingBar" style="width:5%"></div>
          </div>
        </div>
      </div>

      <div class="overlay-screen hidden" data-el="gameOverScreen">
        <div class="overlay-card">
          <div class="overlay-title">NAVIO AFUNDADO!</div>
          <div class="overlay-sub" data-el="gameOverSummary">Seu navio sucumbiu aos sete mares.</div>
          <div class="gameover-record" data-el="gameOverRecord"></div>
          <button class="primary-btn" data-el="respawnBtn">Zarpar Novamente</button>
          <button class="secondary-btn" data-el="gameOverLogoutBtn">Trocar Conta / Sair</button>
        </div>
      </div>
    `;
    container.appendChild(this.root);

    const q = <T extends Element>(name: string): T => {
      const el = this.root.querySelector(`[data-el="${name}"]`);
      if (!el) throw new Error(`HUD element missing: ${name}`);
      return el as T;
    };

    this.loadingScreen = q('loadingScreen');
    this.loadingText = q('loadingText');
    this.loadingBar = q('loadingBar');
    this.gameOverScreen = q('gameOverScreen');
    this.gameOverSummary = q('gameOverSummary');

    this.hpBar = q('hpBar');
    this.shotWrap = q('shotWrap');
    this.shotRingProgress = q('shotRingProgress');
    this.shotCount = q('shotCount');
    this.sideIndicator = q('sideIndicator');
    this.grimoireBtn = q('grimoireBtn');
    this.grimoireGoldBadge = q('grimoireGoldBadge');
    this.grimoirePopover = q('grimoirePopover');
    this.grimoireGoldText = q('grimoireGoldText');
    this.buyDutchmanBtn = q('buyDutchmanBtn');
    this.buyBarrelBtn = q('buyBarrelBtn');
    this.buyMortarBtn = q('buyMortarBtn');
    this.buyGhostBtn = q('buyGhostBtn');
    this.buyGreekBtn = q('buyGreekBtn');

    this.dutchmanSkillBtn = q('dutchmanSkillBtn');
    this.dutchmanRing = q('dutchmanRing');
    this.dutchmanBadge = q('dutchmanBadge');

    this.barrelSkillBtn = q('barrelSkillBtn');
    this.barrelRing = q('barrelRing');
    this.barrelBadge = q('barrelBadge');

    this.mortarSkillBtn = q('mortarSkillBtn');
    this.mortarRing = q('mortarRing');
    this.mortarBadge = q('mortarBadge');

    this.ghostSkillBtn = q('ghostSkillBtn');
    this.ghostRing = q('ghostRing');
    this.ghostBadge = q('ghostBadge');

    this.greekSkillBtn = q('greekSkillBtn');
    this.greekRing = q('greekRing');
    this.greekBadge = q('greekBadge');

    this.rankingCard = q('rankingCard');
    this.rankingTitle = q('rankingTitle');
    this.rankingList = q('rankingList');
    this.netBadge = q('netBadge');
    this.netDot = q('netDot');
    this.netText = q('netText');
    this.roomSelect = q('roomSelect');
    this.leaderTracker = q('leaderTracker');
    this.leaderArrowWrap = q('leaderArrowWrap');
    this.leaderDist = q('leaderDist');
    this.toastEl = q('toast');
    this.touchFireBtn = q('touchFireBtn');
    this.touchSideBtn = q('touchSideBtn');
    this.mobileMuteBtn = q('mobileMuteBtn');
    this.accountFlagSlot = q('accountFlagSlot');
    this.accountNameEl = q('accountName');
    this.accountMetaEl = q('accountMeta');
    this.gameOverRecord = q('gameOverRecord');

    this.grimoireBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleGrimoire();
    });
    q<HTMLButtonElement>('grimoireCloseBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.setGrimoireOpen(false);
    });
    this.rankingTitle.addEventListener('click', (e) => {
      e.stopPropagation();
      if (window.innerWidth <= 900 || window.matchMedia('(pointer: coarse)').matches) {
        this.rankingCollapsed = !this.rankingCollapsed;
        this.rankingCard.classList.toggle('collapsed', this.rankingCollapsed);
      }
    });
    this.shotWrap.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onTouchReload();
    });
    q<HTMLButtonElement>('mobileCamBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onToggleCamera();
    });
    this.mobileMuteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const muted = callbacks.onToggleMute();
      this.mobileMuteBtn.textContent = muted ? '🔇' : '🔊';
    });

    this.bindTouchJoystick(q('joyBase'), q('joyKnob'), callbacks);
    this.bindTouchCombat(this.touchFireBtn, this.touchSideBtn, q('touchReloadBtn'), callbacks);

    this.buyDutchmanBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (callbacks.onBuyDutchman()) this.setGrimoireOpen(false);
    });
    this.buyBarrelBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (callbacks.onBuyBarrel()) this.setGrimoireOpen(false);
    });
    this.buyMortarBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (callbacks.onBuyMortar()) this.setGrimoireOpen(false);
    });
    this.buyGhostBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (callbacks.onBuyGhostMist()) this.setGrimoireOpen(false);
    });
    this.buyGreekBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (callbacks.onBuyGreekFire()) this.setGrimoireOpen(false);
    });

    this.dutchmanSkillBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onUseDutchman();
    });
    this.barrelSkillBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onUseBarrel();
    });
    this.mortarSkillBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onUseMortar();
    });
    this.ghostSkillBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onUseGhostMist();
    });
    this.greekSkillBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onUseGreekFire();
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.grimoireOpen) {
        this.setGrimoireOpen(false);
      }
    });

    q<HTMLButtonElement>('respawnBtn').addEventListener('click', () => {
      this.hideGameOver();
      this.setGrimoireOpen(false);
      callbacks.onRespawn();
    });

    q<HTMLButtonElement>('grimoireLogoutBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.setGrimoireOpen(false);
      callbacks.onSignOut();
    });

    this.roomSelect.addEventListener('change', (e) => {
      e.stopPropagation();
      const targetId = this.roomSelect.value;
      if (targetId) {
        this.setGrimoireOpen(false);
        callbacks.onSwitchRoom(targetId);
      }
    });

    q<HTMLButtonElement>('gameOverLogoutBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.hideGameOver();
      this.setGrimoireOpen(false);
      callbacks.onSignOut();
    });
  }

  setGameplayVisible(visible: boolean): void {
    this.root.classList.toggle('gameplay-hidden', !visible);
    if (!visible) {
      this.setGrimoireOpen(false);
      this.hideGameOver();
      this.leaderTracker.classList.remove('visible');
    }
  }

  setMutedIcon(muted: boolean): void {
    this.mobileMuteBtn.textContent = muted ? '🔇' : '🔊';
  }

  setAccountProfile(profile: CaptainProfile | null): void {
    this.currentProfile = profile;
    if (!profile) return;
    this.accountFlagSlot.innerHTML = renderFlagSvg(profile.flag_config);
    this.accountNameEl.textContent = profile.captain_name;
    this.accountMetaEl.textContent = `Recorde Nv.${profile.best_level} · ${profile.total_kills} abates`;
  }

  setRoomList(rooms: readonly SeaRoomInfo[], activeRoomId: string): void {
    this.roomSelect.innerHTML = '';
    for (const r of rooms) {
      const opt = document.createElement('option');
      opt.value = r.id;
      opt.textContent = r.name;
      opt.selected = r.id === activeRoomId;
      this.roomSelect.appendChild(opt);
    }
  }

  updateNetworkStatus(net: NetworkHudStatus): void {
    const quality = !net.connected
      ? 'offline'
      : net.rttMs === 0 || net.rttMs < 75
        ? 'good'
        : net.rttMs < 150
          ? 'warn'
          : 'bad';
    this.netDot.className = `net-mini-dot ${quality}`;
    if (!net.connected) {
      this.netText.textContent = net.reconnecting ? 'Conectando…' : 'Solo';
      this.netBadge.title = 'Reconectando ao Supabase Realtime…';
      return;
    }
    const pingPart = net.rttMs > 0 ? ` · ${net.rttMs}ms` : '';
    this.netText.textContent = `${net.onlineCount} online${pingPart}`;
    this.netBadge.title = `${net.roomName} (${net.sendHz}Hz binário${net.isHost ? ' · Host' : ''})`;
  }

  private bindTouchJoystick(
    base: HTMLDivElement,
    knob: HTMLDivElement,
    callbacks: HudCallbacks
  ): void {
    const updateFromPoint = (clientX: number, clientY: number) => {
      const rect = base.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const maxR = rect.width * 0.38;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxR && dist > 0.001) {
        dx = (dx / dist) * maxR;
        dy = (dy / dist) * maxR;
      }
      knob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
      // Normalize to screen axes: x (-1 left..+1 right), y (+1 up..-1 down)
      callbacks.onTouchJoystick(true, dx / maxR, -dy / maxR);
    };

    const reset = () => {
      this.joyTouchId = null;
      base.classList.remove('active');
      knob.style.transform = 'translate(0px, 0px)';
      callbacks.onTouchJoystick(false, 0, 0);
    };

    base.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.joyTouchId !== null || e.changedTouches.length === 0) return;
        const t = e.changedTouches[0];
        this.joyTouchId = t.identifier;
        base.classList.add('active');
        updateFromPoint(t.clientX, t.clientY);
      },
      { passive: false }
    );

    base.addEventListener(
      'touchmove',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.joyTouchId === null) return;
        for (let i = 0; i < e.touches.length; i++) {
          const t = e.touches[i];
          if (t.identifier === this.joyTouchId) {
            updateFromPoint(t.clientX, t.clientY);
            break;
          }
        }
      },
      { passive: false }
    );

    const onEnd = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.joyTouchId) {
          reset();
          break;
        }
      }
    };
    base.addEventListener('touchend', onEnd, { passive: true });
    base.addEventListener('touchcancel', onEnd, { passive: true });
  }

  private bindTouchCombat(
    fireBtn: HTMLButtonElement,
    sideBtn: HTMLButtonElement,
    reloadBtn: HTMLButtonElement,
    callbacks: HudCallbacks
  ): void {
    fireBtn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.changedTouches.length > 0) {
          this.fireTouchId = e.changedTouches[0].identifier;
        }
        fireBtn.classList.add('firing');
        callbacks.onTouchFire(true);
      },
      { passive: false }
    );

    const endFire = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (this.fireTouchId === null || e.changedTouches[i].identifier === this.fireTouchId) {
          this.fireTouchId = null;
          fireBtn.classList.remove('firing');
          callbacks.onTouchFire(false);
          break;
        }
      }
    };
    fireBtn.addEventListener('touchend', endFire, { passive: true });
    fireBtn.addEventListener('touchcancel', endFire, { passive: true });

    sideBtn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        callbacks.onTouchFlipSide();
      },
      { passive: false }
    );
    sideBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onTouchFlipSide();
    });

    reloadBtn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        callbacks.onTouchReload();
      },
      { passive: false }
    );
    reloadBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onTouchReload();
    });
  }

  toggleGrimoire(): void {
    this.setGrimoireOpen(!this.grimoireOpen);
  }

  setGrimoireOpen(open: boolean): void {
    this.grimoireOpen = open;
    this.grimoirePopover.classList.toggle('open', open);
    this.grimoireBtn.classList.toggle('open', open);
  }

  setLoadingProgress(pct: number, label: string): void {
    this.loadingBar.style.width = `${Math.min(100, Math.max(0, pct))}%`;
    this.loadingText.textContent = label;
  }

  hideLoading(): void {
    this.loadingScreen.classList.add('hidden');
  }

  showToast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('visible');
    if (this.toastTimeout !== null) window.clearTimeout(this.toastTimeout);
    this.toastTimeout = window.setTimeout(() => {
      this.toastEl.classList.remove('visible');
    }, 2600);
  }

  showGameOver(player: ShipEntity): void {
    this.setGrimoireOpen(false);
    this.gameOverSummary.innerHTML =
      `Nível <strong>${player.stats.level}</strong> (${escapeHtml(player.stats.tierName)}) • ` +
      `<strong>${player.gold}</strong> Gold • <strong>${player.shipsDefeated}</strong> navios afundados.`;
    if (this.currentProfile) {
      const bestLvl = Math.max(this.currentProfile.best_level, player.stats.level);
      this.gameOverRecord.textContent = `Capitão ${this.currentProfile.captain_name} • Melhor Nível: ${bestLvl} • Total de Abates: ${this.currentProfile.total_kills}`;
      this.gameOverRecord.classList.remove('hidden');
    } else {
      this.gameOverRecord.classList.add('hidden');
    }
    this.gameOverScreen.classList.remove('hidden');
  }

  hideGameOver(): void {
    this.gameOverScreen.classList.add('hidden');
  }

  private syncStoreBtn(
    btn: HTMLButtonElement,
    owned: boolean,
    gold: number,
    cost: number,
    keyHint: string
  ): void {
    if (owned) {
      btn.textContent = `Adquirida · Tecla ${keyHint}`;
      btn.disabled = true;
      btn.classList.add('owned');
    } else {
      btn.textContent = `Comprar (${cost} Gold)`;
      btn.disabled = gold < cost;
      btn.classList.remove('owned');
    }
  }

  private syncSkillIcon(
    btn: HTMLButtonElement,
    ring: SVGCircleElement,
    badge: HTMLSpanElement,
    owned: boolean,
    active: boolean,
    cooldownLeft: number,
    progress: number,
    keyLabel: string
  ): void {
    btn.classList.toggle('hidden', !owned);
    if (!owned) return;
    const onCooldown = cooldownLeft > 0 && !active;
    btn.classList.toggle('active', active);
    btn.classList.toggle('cooldown', onCooldown);
    ring.classList.toggle('cooldown', onCooldown);
    const frac = active ? 1 : progress;
    ring.style.strokeDashoffset = (RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(1, frac)))).toFixed(2);
    badge.textContent = onCooldown ? String(Math.ceil(cooldownLeft)) : keyLabel;
  }

  update(player: ShipEntity, ships: ShipEntity[], camera: THREE.Camera): void {
    // 1. Minimalist HP bar
    const hpPct = Math.max(0, Math.min(100, (player.hp / Math.max(1, player.stats.maxHp)) * 100));
    this.hpBar.style.width = `${hpPct}%`;
    this.hpBar.classList.toggle('warn', hpPct <= 55 && hpPct > 28);
    this.hpBar.classList.toggle('low', hpPct <= 28);

    // 2. Minimalist shot icon + radial reload/ammo ring
    const reloading = player.isReloading;
    this.shotWrap.classList.toggle('reloading', reloading);
    this.shotRingProgress.classList.toggle('reloading', reloading);

    const ringFrac = reloading
      ? player.reloadProgress
      : player.ammoInSalvo / Math.max(1, player.stats.shotsPerSalvo);
    const offset = RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(1, ringFrac)));
    this.shotRingProgress.style.strokeDashoffset = offset.toFixed(2);
    this.shotCount.textContent = reloading ? '…' : String(player.ammoInSalvo);
    const sideArrow = player.aimSide === 1 ? '◄' : '►';
    this.sideIndicator.textContent = sideArrow;
    this.touchSideBtn.textContent = sideArrow;
    this.touchFireBtn.classList.toggle('reloading', reloading);

    // 3. Grimório Pirata gold & 5-skill store sync
    const canAffordAny =
      (!player.hasBarrelSkill && player.gold >= BARREL_SKILL_CONFIG.goldCost) ||
      (!player.hasGhostMistSkill && player.gold >= GHOST_MIST_CONFIG.goldCost) ||
      (!player.hasDutchmanSkill && player.gold >= DUTCHMAN_CONFIG.goldCost) ||
      (!player.hasGreekFireSkill && player.gold >= GREEK_FIRE_CONFIG.goldCost) ||
      (!player.hasMortarSkill && player.gold >= MORTAR_SKILL_CONFIG.goldCost);

    this.grimoireGoldBadge.textContent = String(player.gold);
    this.grimoireBtn.classList.toggle('can-afford', canAffordAny);
    this.grimoireGoldText.textContent = `${player.gold} Gold`;

    this.syncStoreBtn(this.buyBarrelBtn, player.hasBarrelSkill, player.gold, BARREL_SKILL_CONFIG.goldCost, '2');
    this.syncStoreBtn(this.buyDutchmanBtn, player.hasDutchmanSkill, player.gold, DUTCHMAN_CONFIG.goldCost, '1 / F');
    this.syncStoreBtn(this.buyGhostBtn, player.hasGhostMistSkill, player.gold, GHOST_MIST_CONFIG.goldCost, '4');
    this.syncStoreBtn(this.buyGreekBtn, player.hasGreekFireSkill, player.gold, GREEK_FIRE_CONFIG.goldCost, '5');
    this.syncStoreBtn(this.buyMortarBtn, player.hasMortarSkill, player.gold, MORTAR_SKILL_CONFIG.goldCost, '3');

    // 4. Minimalist skill cooldown icons (visible once bought)
    this.syncSkillIcon(
      this.dutchmanSkillBtn,
      this.dutchmanRing,
      this.dutchmanBadge,
      player.hasDutchmanSkill,
      player.isDutchmanActive,
      player.dutchmanCooldown,
      player.dutchmanCooldownProgress,
      '1'
    );
    this.syncSkillIcon(
      this.barrelSkillBtn,
      this.barrelRing,
      this.barrelBadge,
      player.hasBarrelSkill,
      false,
      player.barrelCooldown,
      player.barrelCooldownProgress,
      '2'
    );
    this.syncSkillIcon(
      this.mortarSkillBtn,
      this.mortarRing,
      this.mortarBadge,
      player.hasMortarSkill,
      false,
      player.mortarCooldown,
      player.mortarCooldownProgress,
      '3'
    );
    this.syncSkillIcon(
      this.ghostSkillBtn,
      this.ghostRing,
      this.ghostBadge,
      player.hasGhostMistSkill,
      player.isGhostMistActive,
      player.ghostMistCooldown,
      player.ghostMistCooldownProgress,
      '4'
    );
    this.syncSkillIcon(
      this.greekSkillBtn,
      this.greekRing,
      this.greekBadge,
      player.hasGreekFireSkill,
      false,
      player.greekFireCooldown,
      player.greekFireCooldownProgress,
      '5'
    );

    // 5. Real-time ship ranking leaderboard & #1 Man-o'-War directional skull tracker
    const leader = this.updateRanking(player, ships);
    this.updateLeaderTracker(player, leader, camera);
  }

  private updateRanking(player: ShipEntity, ships: ShipEntity[]): ShipEntity | null {
    const alive = ships.filter((s) => s.alive);
    alive.sort((a, b) => {
      if (b.supplies !== a.supplies) return b.supplies - a.supplies;
      if (b.shipsDefeated !== a.shipsDefeated) return b.shipsDefeated - a.shipsDefeated;
      if (b.stats.effectiveLength !== a.stats.effectiveLength) {
        return b.stats.effectiveLength - a.stats.effectiveLength;
      }
      return a.id - b.id;
    });

    const leader = alive.length > 0 ? alive[0] : null;
    for (let i = 0; i < ships.length; i++) {
      ships[i].isRankLeader = leader !== null && ships[i].id === leader.id;
    }

    const isPlayerLeaderNow = leader !== null && leader.isPlayer;
    if (isPlayerLeaderNow && !this.wasPlayerLeader && player.supplies > 0) {
      this.showToast("☠ VOCÊ É O MAN-O'-WAR! (#1 do Ranking)");
    }
    this.wasPlayerLeader = isPlayerLeaderNow;

    const isCompactMobile = window.innerWidth <= 900 || window.matchMedia('(pointer: coarse)').matches;
    const rankLimit = isCompactMobile ? 5 : TOP_RANK_COUNT;
    const top = alive.slice(0, rankLimit);
    const playerRankIdx = alive.findIndex((s) => s.id === player.id);

    let sig = `${rankLimit}|`;
    for (let i = 0; i < top.length; i++) {
      sig += `${top[i].id}:${top[i].stats.level}:${top[i].supplies}|`;
    }
    if (playerRankIdx >= rankLimit) {
      sig += `P${playerRankIdx}:${player.stats.level}:${player.supplies}`;
    }
    if (sig === this.lastRankingSignature) return leader;
    this.lastRankingSignature = sig;

    const rows: string[] = [];
    for (let i = 0; i < top.length; i++) {
      const s = top[i];
      const isFirst = i === 0;
      const cls = `ranking-row${s.isPlayer ? ' is-player' : ''}${s.isRemotePlayer ? ' is-human' : ''}${isFirst ? ' is-leader' : ''}`;
      rows.push(
        `<li class="${cls}">` +
        `<span class="rank-pos">${isFirst ? '☠' : `#${i + 1}`}</span>` +
        renderFlagSvg(s.flag) +
        `<span class="rank-name">${escapeHtml(s.name)}</span>` +
        (isFirst ? `<span class="rank-leader-tag">Man-o'-War</span>` : '') +
        `<span class="rank-score">Nv.${s.stats.level}</span>` +
        `</li>`
      );
    }

    if (playerRankIdx >= rankLimit && player.alive) {
      rows.push('<li class="ranking-sep"></li>');
      rows.push(
        `<li class="ranking-row is-player">` +
        `<span class="rank-pos">#${playerRankIdx + 1}</span>` +
        renderFlagSvg(player.flag) +
        `<span class="rank-name">${escapeHtml(player.name)}</span>` +
        `<span class="rank-score">Nv.${player.stats.level}</span>` +
        `</li>`
      );
    }

    this.rankingList.innerHTML = rows.join('');
    return leader;
  }

  private updateLeaderTracker(
    player: ShipEntity,
    leader: ShipEntity | null,
    camera: THREE.Camera
  ): void {
    if (!leader || !leader.alive || leader.isPlayer) {
      this.leaderTracker.classList.remove('visible');
      return;
    }

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (vw <= 0 || vh <= 0) return;

    const topY = leader.y + (leader.stats.modelType === 'Rowboat' ? 4.8 : 9.6) * leader.renderedScale;
    this.tmpWorldPos.set(leader.x, topY, leader.z);

    this.tmpViewPos.copy(this.tmpWorldPos).applyMatrix4(camera.matrixWorldInverse);
    this.tmpNdcPos.copy(this.tmpWorldPos).project(camera);

    const inFront = this.tmpViewPos.z < -0.5;
    const onScreen =
      inFront &&
      Math.abs(this.tmpNdcPos.x) <= 0.88 &&
      Math.abs(this.tmpNdcPos.y) <= 0.84;

    this.leaderTracker.classList.add('visible');

    if (onScreen) {
      const sx = (this.tmpNdcPos.x * 0.5 + 0.5) * vw;
      const sy = (-this.tmpNdcPos.y * 0.5 + 0.5) * vh - 26;
      this.leaderTracker.classList.add('onscreen');
      this.leaderTracker.style.left = `${sx.toFixed(1)}px`;
      this.leaderTracker.style.top = `${Math.max(36, sy).toFixed(1)}px`;
      return;
    }

    this.leaderTracker.classList.remove('onscreen');
    const dirX = this.tmpViewPos.x;
    const dirY = -this.tmpViewPos.y;
    const angle = Math.atan2(dirY, dirX);

    const padX = 56;
    const padY = 64;
    const halfW = vw * 0.5 - padX;
    const halfH = vh * 0.5 - padY;

    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const scaleX = Math.abs(cosA) > 0.0001 ? halfW / Math.abs(cosA) : Infinity;
    const scaleY = Math.abs(sinA) > 0.0001 ? halfH / Math.abs(sinA) : Infinity;
    const edgeT = Math.min(scaleX, scaleY);

    let px = vw * 0.5 + cosA * edgeT;
    let py = vh * 0.5 + sinA * edgeT;

    if (px > vw - 280 && py < 245) {
      py = Math.max(py, 250);
    }

    const distMeters = Math.round(Math.hypot(leader.x - player.x, leader.z - player.z));
    this.leaderTracker.style.left = `${px.toFixed(1)}px`;
    this.leaderTracker.style.top = `${py.toFixed(1)}px`;
    this.leaderArrowWrap.style.transform = `rotate(${(angle + Math.PI * 0.5).toFixed(3)}rad)`;
    this.leaderDist.textContent = `${distMeters}m`;
  }
}
