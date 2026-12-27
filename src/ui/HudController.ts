import * as THREE from 'three';
import { computeFactionRank, FACTIONS, getUnlockedSkillKeys, type PartId } from '../config/factions';
import type { CaptainProfile } from '../core/AuthService';
import { renderFlagSvg } from '../core/FlagGenerator';
import type { NetworkHudStatus } from '../core/MultiplayerManager';
import type { RoundStatePayload } from '../core/NetProtocol';
import type { AimableSkillId } from '../rendering/SkillAimPreview';
import type { ShipEntity } from '../simulation/ShipEntity';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface HudRoundView {
  round: RoundStatePayload;
  localStatus: 'fighting' | 'waiting_queue' | 'eliminated';
  spectatingName: string | null;
  localWon: boolean;
}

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
  onSkillDragStart: (skill: AimableSkillId, clientX: number, clientY: number) => void;
  onSkillDragMove: (skill: AimableSkillId, clientX: number, clientY: number, cancelled: boolean) => void;
  onSkillDragEnd: (
    skill: AimableSkillId,
    clientX: number,
    clientY: number,
    dragged: boolean,
    cancelled: boolean
  ) => void;
  onTouchJoystick: (active: boolean, x: number, y: number) => void;
  onTouchFire: (held: boolean) => void;
  onTouchFlipSide: () => void;
  onTouchReload: () => void;
  onToggleCamera: () => void;
  onToggleMute: () => boolean;
  onSignOut: () => void;
  onOpenShipyard: () => void;
  onCycleSpectate?: () => void;
}

const RING_RADIUS = 14.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const TOP_RANK_COUNT = 7;
const MAX_HUMAN_TRACKERS = 4;

interface HumanTrackerSlot {
  el: HTMLDivElement;
  arrowWrap: HTMLDivElement;
  label: HTMLSpanElement;
}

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
  private readonly grimoireEmptySkills: HTMLDivElement;
  private readonly skillCardBarrel: HTMLDivElement;
  private readonly skillCardDutchman: HTMLDivElement;
  private readonly skillCardGhost: HTMLDivElement;
  private readonly skillCardGreek: HTMLDivElement;
  private readonly skillCardMortar: HTMLDivElement;
  private readonly buyDutchmanBtn: HTMLButtonElement;
  private readonly buyBarrelBtn: HTMLButtonElement;
  private readonly buyMortarBtn: HTMLButtonElement;
  private readonly buyGhostBtn: HTMLButtonElement;
  private readonly buyGreekBtn: HTMLButtonElement;

  private readonly bottomHudBar: HTMLDivElement;
  private readonly touchControlsEl: HTMLDivElement;
  private readonly roundPill: HTMLDivElement;
  private readonly roundPillText: HTMLSpanElement;
  private readonly roundQueueBanner: HTMLDivElement;
  private readonly roundQueueTitle: HTMLDivElement;
  private readonly roundQueueSub: HTMLDivElement;
  private readonly roundSpecTargetEl: HTMLSpanElement;
  private readonly roundVictoryOverlay: HTMLDivElement;
  private readonly roundVictoryTitle: HTMLDivElement;
  private readonly roundVictoryWinner: HTMLDivElement;
  private readonly roundVictoryCountdown: HTMLDivElement;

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
  private readonly leaderTracker: HTMLDivElement;
  private readonly leaderArrowWrap: HTMLDivElement;
  private readonly leaderDist: HTMLSpanElement;
  private readonly humanTrackers: HumanTrackerSlot[] = [];
  private readonly toastEl: HTMLDivElement;
  private readonly skillCancelZone: HTMLDivElement;
  private readonly skillDragGhost: HTMLDivElement;
  private readonly touchFireBtn: HTMLButtonElement;
  private readonly touchSideBtn: HTMLButtonElement;
  private readonly mobileMuteBtn: HTMLButtonElement;
  private readonly accountFlagSlot: HTMLDivElement;
  private readonly accountNameEl: HTMLSpanElement;
  private readonly accountMetaEl: HTMLSpanElement;
  private readonly gameOverRecord: HTMLDivElement;
  private currentProfile: CaptainProfile | null = null;

  private readonly isCompactTouch: boolean;
  private lastHudDomUpdateMs = 0;
  private lastTrackerUpdateMs = 0;
  private grimoireOpen = false;
  private rankingCollapsed = false;
  private joyPointerId: number | null = null;
  private firePointerId: number | null = null;
  private resetJoystickFn: (() => void) | null = null;
  private resetFireFn: (() => void) | null = null;
  private activeSkillDrag: {
    skill: AimableSkillId;
    pointerId: number;
    startX: number;
    startY: number;
    dragged: boolean;
    cancelled: boolean;
    btn: HTMLButtonElement;
  } | null = null;
  private toastTimeout: number | null = null;
  private lastRankingSignature = '';
  private wasPlayerLeader = false;
  private readonly tmpWorldPos = new THREE.Vector3();
  private readonly tmpViewPos = new THREE.Vector3();
  private readonly tmpNdcPos = new THREE.Vector3();

  constructor(container: HTMLElement, callbacks: HudCallbacks) {
    this.isCompactTouch =
      window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
    this.root = document.createElement('div');
    this.root.className = 'hud-root';
    this.root.innerHTML = `
      <div class="round-status-pill hidden" data-el="roundPill">
        <span data-el="roundPillText">⚔ Rodada #1</span>
      </div>

      <div class="round-queue-banner hidden" data-el="roundQueueBanner">
        <div class="round-queue-main">
          <div class="round-queue-title" data-el="roundQueueTitle">⏳ FILA DE ESPERA</div>
          <div class="round-queue-sub" data-el="roundQueueSub">Aguardando a rodada atual terminar…</div>
        </div>
        <div class="round-queue-actions">
          <span class="round-spec-label" data-el="roundSpecTarget">👁 Assistindo batalha</span>
          <button type="button" class="round-action-btn" data-el="roundSpecCycleBtn">🎥 Trocar Alvo</button>
          <button type="button" class="round-action-btn accent" data-el="roundQueueShipyardBtn">🔧 Estaleiro</button>
        </div>
      </div>

      <div class="round-victory-overlay hidden" data-el="roundVictoryOverlay">
        <div class="round-victory-card">
          <div class="round-victory-badge">🏆 FIM DE RODADA</div>
          <div class="round-victory-title" data-el="roundVictoryTitle">CAMPEÃO DA RODADA</div>
          <div class="round-victory-winner" data-el="roundVictoryWinner">Capitão</div>
          <div class="round-victory-countdown" data-el="roundVictoryCountdown">Próxima rodada em 6s…</div>
          <button type="button" class="secondary-btn" data-el="roundVictoryShipyardBtn">🔧 Ir ao Estaleiro</button>
        </div>
      </div>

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
          <span class="grimoire-title">Habilidades & Estaleiro</span>
          <div class="grimoire-header-right">
            <span class="grimoire-gold" data-el="grimoireGoldText">0 Gold</span>
            <button class="grimoire-close-btn" data-el="grimoireCloseBtn" aria-label="Fechar">✕</button>
          </div>
        </div>

        <div class="grimoire-empty-skills" data-el="grimoireEmptySkills">
          Nenhuma habilidade pesquisada nesta facção. Abra o Estaleiro e desbloqueie módulos na Árvore de Techs!
        </div>

        <div class="grimoire-skill-card hidden" data-el="skillCardBarrel">
          <div class="grimoire-skill-top">
            <span class="grimoire-skill-name" style="color:#ffcc80">💣 Barris de Bombas</span>
            <span class="grimoire-skill-cost">Tecla 2</span>
          </div>
          <div class="grimoire-skill-desc">
            Joga barris explosivos flutuantes no mar que detonam ao contato com inimigos ou tiros.
          </div>
          <button class="grimoire-buy-btn" data-el="buyBarrelBtn">Módulo Equipado</button>
        </div>

        <div class="grimoire-skill-card hidden" data-el="skillCardDutchman">
          <div class="grimoire-skill-top">
            <span class="grimoire-skill-name">🌊 Holandês Voador</span>
            <span class="grimoire-skill-cost">Tecla 1 / F</span>
          </div>
          <div class="grimoire-skill-desc">
            Submerge sob as ondas com imunidade, dispara um dash subaquático e emerge causando dano de impacto na área.
          </div>
          <button class="grimoire-buy-btn" data-el="buyDutchmanBtn">Módulo Equipado</button>
        </div>

        <div class="grimoire-skill-card hidden" data-el="skillCardGhost">
          <div class="grimoire-skill-top">
            <span class="grimoire-skill-name" style="color:#b2f5ff">👻 Névoa Fantasma</span>
            <span class="grimoire-skill-cost">Tecla 4</span>
          </div>
          <div class="grimoire-skill-desc">
            Transforma o navio em névoa espectral por 4s: não pode ser atingido por tiros, habilidades ou colisões.
          </div>
          <button class="grimoire-buy-btn" data-el="buyGhostBtn">Módulo Equipado</button>
        </div>

        <div class="grimoire-skill-card hidden" data-el="skillCardGreek">
          <div class="grimoire-skill-top">
            <span class="grimoire-skill-name" style="color:#69f0ae">🔥 Barril de Fogo Grego</span>
            <span class="grimoire-skill-cost">Tecla 5</span>
          </div>
          <div class="grimoire-skill-desc">
            Arremessa um barril alquímico que espalha fogo esmeralda na água, queimando todos os navios na área.
          </div>
          <button class="grimoire-buy-btn" data-el="buyGreekBtn">Módulo Equipado</button>
        </div>

        <div class="grimoire-skill-card hidden" data-el="skillCardMortar">
          <div class="grimoire-skill-top">
            <span class="grimoire-skill-name" style="color:#ff8a80">🎯 Morteiros</span>
            <span class="grimoire-skill-cost">Tecla 3</span>
          </div>
          <div class="grimoire-skill-desc">
            Dispara uma salva de morteiros pro alto mirando o cursor; zonas vermelhas demarcam onde as bombas vão cair.
          </div>
          <button class="grimoire-buy-btn" data-el="buyMortarBtn">Módulo Equipado</button>
        </div>

        <div class="grimoire-account-bar">
          <div class="grimoire-account-info">
            <div class="grimoire-account-flag" data-el="accountFlagSlot"></div>
            <div class="grimoire-account-text">
              <span class="grimoire-account-name" data-el="accountName">Capitão</span>
              <span class="grimoire-account-meta" data-el="accountMeta">Recorde Nv.1 · 0 abates</span>
            </div>
          </div>
          <div class="grimoire-account-actions">
            <button type="button" class="grimoire-shipyard-btn" data-el="grimoireShipyardBtn" title="Personalizar navio, bandeira e nick">Estaleiro</button>
            <button type="button" class="grimoire-logout-btn" data-el="grimoireLogoutBtn" title="Sair da conta">Sair</button>
          </div>
        </div>
      </div>

      <div class="hud-minimal-bottom" data-el="bottomHudBar">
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

      <div class="touch-controls" data-el="touchControlsEl">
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

      <div class="skill-cancel-zone" data-el="skillCancelZone">✕ Solte aqui para cancelar</div>
      <div class="skill-drag-ghost" data-el="skillDragGhost"></div>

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
          <button class="secondary-btn" data-el="gameOverShipyardBtn">Personalizar Navio</button>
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
    this.grimoireEmptySkills = q('grimoireEmptySkills');
    this.skillCardBarrel = q('skillCardBarrel');
    this.skillCardDutchman = q('skillCardDutchman');
    this.skillCardGhost = q('skillCardGhost');
    this.skillCardGreek = q('skillCardGreek');
    this.skillCardMortar = q('skillCardMortar');
    this.buyDutchmanBtn = q('buyDutchmanBtn');
    this.buyBarrelBtn = q('buyBarrelBtn');
    this.buyMortarBtn = q('buyMortarBtn');
    this.buyGhostBtn = q('buyGhostBtn');
    this.buyGreekBtn = q('buyGreekBtn');

    this.bottomHudBar = q('bottomHudBar');
    this.touchControlsEl = q('touchControlsEl');
    this.roundPill = q('roundPill');
    this.roundPillText = q('roundPillText');
    this.roundQueueBanner = q('roundQueueBanner');
    this.roundQueueTitle = q('roundQueueTitle');
    this.roundQueueSub = q('roundQueueSub');
    this.roundSpecTargetEl = q('roundSpecTarget');
    this.roundVictoryOverlay = q('roundVictoryOverlay');
    this.roundVictoryTitle = q('roundVictoryTitle');
    this.roundVictoryWinner = q('roundVictoryWinner');
    this.roundVictoryCountdown = q('roundVictoryCountdown');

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
    this.leaderTracker = q('leaderTracker');
    this.leaderArrowWrap = q('leaderArrowWrap');
    this.leaderDist = q('leaderDist');

    // Pooled minimalist off-screen compass markers pointing toward online human captains (no radar clutter!)
    for (let i = 0; i < MAX_HUMAN_TRACKERS; i++) {
      const el = document.createElement('div');
      el.className = 'human-tracker';
      el.innerHTML = `
        <div class="human-tracker-ring">
          <div class="human-arrow-wrap"><div class="human-arrow"></div></div>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 2L5 14h14L12 2zm-8 14c1.2 2.4 4.2 4 8 4s6.8-1.6 8-4H4z"/>
          </svg>
        </div>
        <span class="human-tracker-label"></span>
      `;
      this.root.appendChild(el);
      this.humanTrackers.push({
        el,
        arrowWrap: el.querySelector('.human-arrow-wrap') as HTMLDivElement,
        label: el.querySelector('.human-tracker-label') as HTMLSpanElement,
      });
    }
    this.toastEl = q('toast');
    this.skillCancelZone = q('skillCancelZone');
    this.skillDragGhost = q('skillDragGhost');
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

    // Prevent any HUD button from holding DOM focus after click (so Space/Arrows NEVER trigger HUD buttons or steal ship controls!)
    this.root.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest('button');
      if (btn instanceof HTMLButtonElement) {
        btn.blur();
      }
    });

    // Global safety reset whenever tab blurs or hides so virtual touch controls can NEVER lock up!
    window.addEventListener('blur', () => {
      this.resetJoystickFn?.();
      this.resetFireFn?.();
      this.cancelActiveSkillDrag();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.resetJoystickFn?.();
        this.resetFireFn?.();
        this.cancelActiveSkillDrag();
      }
    });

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

    this.bindDraggableSkill(this.dutchmanSkillBtn, 'dutchman', '🌊', callbacks);
    this.bindDraggableSkill(this.barrelSkillBtn, 'barrel', '💣', callbacks);
    this.bindDraggableSkill(this.mortarSkillBtn, 'mortar', '🎯', callbacks);
    this.bindDraggableSkill(this.ghostSkillBtn, 'ghost', '👻', callbacks);
    this.bindDraggableSkill(this.greekSkillBtn, 'greek', '🔥', callbacks);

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

    q<HTMLButtonElement>('grimoireShipyardBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.setGrimoireOpen(false);
      callbacks.onOpenShipyard();
    });

    q<HTMLButtonElement>('gameOverShipyardBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.hideGameOver();
      this.setGrimoireOpen(false);
      callbacks.onOpenShipyard();
    });

    q<HTMLButtonElement>('gameOverLogoutBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.hideGameOver();
      this.setGrimoireOpen(false);
      callbacks.onSignOut();
    });

    q<HTMLButtonElement>('roundSpecCycleBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onCycleSpectate?.();
    });
    q<HTMLButtonElement>('roundQueueShipyardBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.setGrimoireOpen(false);
      callbacks.onOpenShipyard();
    });
    q<HTMLButtonElement>('roundVictoryShipyardBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.setGrimoireOpen(false);
      callbacks.onOpenShipyard();
    });
  }

  setGameplayVisible(visible: boolean): void {
    this.root.classList.toggle('gameplay-hidden', !visible);
    if (!visible) {
      this.setGrimoireOpen(false);
      this.hideGameOver();
      this.roundPill.classList.add('hidden');
      this.roundQueueBanner.classList.add('hidden');
      this.roundVictoryOverlay.classList.add('hidden');
      this.bottomHudBar.classList.remove('hidden');
      this.touchControlsEl.classList.remove('hidden');
      this.cancelActiveSkillDrag();
      this.resetJoystickFn?.();
      this.resetFireFn?.();
      this.leaderTracker.classList.remove('visible');
      for (let i = 0; i < this.humanTrackers.length; i++) {
        this.humanTrackers[i].el.classList.remove('visible');
      }
    }
  }

  /** Renders Last-Ship-Standing Round phase, Waiting Queue / Spectator status, and Victory Intermission */
  updateRoundView(view: HudRoundView | null): void {
    if (!view) {
      this.roundPill.classList.add('hidden');
      this.roundQueueBanner.classList.add('hidden');
      this.roundVictoryOverlay.classList.add('hidden');
      this.bottomHudBar.classList.remove('hidden');
      this.touchControlsEl.classList.remove('hidden');
      return;
    }

    const { round, localStatus, spectatingName, localWon } = view;
    const secsLeft = Math.max(0, Math.ceil((round.phaseEndsAtMs - Date.now()) / 1000));
    const isSpectating = localStatus !== 'fighting';

    // Hide combat controls cleanly while spectating (waiting queue or eliminated until next round)
    this.bottomHudBar.classList.toggle('hidden', isSpectating);
    this.touchControlsEl.classList.toggle('hidden', isSpectating);
    if (isSpectating) {
      this.cancelActiveSkillDrag();
      this.resetJoystickFn?.();
      this.resetFireFn?.();
    }

    // 1. Minimalist top-center round status pill
    this.roundPill.classList.remove('hidden');
    if (round.phase === 'countdown') {
      this.roundPillText.textContent = `⚔ RODADA #${round.roundNumber} · Começa em ${secsLeft}s`;
    } else if (round.phase === 'active') {
      const qPart = round.waitingCount > 0 ? ` · ${round.waitingCount} na fila` : '';
      this.roundPillText.textContent = `⚔ RODADA #${round.roundNumber} · ${round.aliveTotal} navios vivos${qPart}`;
    } else {
      this.roundPillText.textContent = `🏆 RODADA #${round.roundNumber} encerrada · Próxima em ${secsLeft}s`;
    }

    // 2. Waiting Queue / Eliminated Spectator banner (only during active/countdown when not fighting)
    if (isSpectating && round.phase !== 'ended') {
      this.roundQueueBanner.classList.remove('hidden');
      if (localStatus === 'waiting_queue') {
        this.roundQueueTitle.textContent = '⏳ FILA DE ESPERA';
        this.roundQueueSub.textContent = `Rodada #${round.roundNumber} em andamento (${round.aliveTotal} sobreviventes) — você entrará automaticamente na próxima!`;
      } else {
        this.roundQueueTitle.textContent = '☠ CAPITÃO DERROTADO';
        this.roundQueueSub.textContent = `Seu Leme do Capitão foi destruído · Aguardando o fim da Rodada #${round.roundNumber} (${round.aliveTotal} restantes)`;
      }
      this.roundSpecTargetEl.textContent = spectatingName
        ? `👁 Assistindo: ${spectatingName}`
        : '👁 Observando a batalha';
    } else {
      this.roundQueueBanner.classList.add('hidden');
    }

    // 3. Round Winner & Intermission overlay
    if (round.phase === 'ended') {
      this.roundVictoryOverlay.classList.remove('hidden');
      const fDef = FACTIONS[round.winnerFaction] ?? FACTIONS.corsairs;
      this.roundVictoryTitle.textContent = localWon
        ? `VITÓRIA NA RODADA #${round.roundNumber}!`
        : `CAMPEÃO DA RODADA #${round.roundNumber}`;
      this.roundVictoryWinner.textContent = `${fDef.badgeIcon} ${round.winnerName}`;
      this.roundVictoryCountdown.textContent = `Próxima rodada automática em ${secsLeft}s (todos da fila vão zarpar!)`;
    } else {
      this.roundVictoryOverlay.classList.add('hidden');
    }
  }

  private cancelActiveSkillDrag(): void {
    if (!this.activeSkillDrag) return;
    this.activeSkillDrag.btn.classList.remove('dragging');
    this.activeSkillDrag = null;
    this.skillCancelZone.classList.remove('visible', 'hovered');
    this.skillDragGhost.classList.remove('visible', 'cancelled');
  }

  /** Unified drag-and-drop skill aiming (touch + mouse): drag onto sea to move 3D prediction shadow, release to cast! */
  private bindDraggableSkill(
    btn: HTMLButtonElement,
    skill: AimableSkillId,
    iconText: string,
    callbacks: HudCallbacks
  ): void {
    const isInsideCancel = (cx: number, cy: number): boolean => {
      const r = this.skillCancelZone.getBoundingClientRect();
      return cx >= r.left - 18 && cx <= r.right + 18 && cy >= r.top - 18 && cy <= r.bottom + 18;
    };

    const updateGhost = (cx: number, cy: number, cancelled: boolean) => {
      const yOff = this.isCompactTouch ? -34 : 0;
      this.skillDragGhost.style.transform = `translate3d(${cx.toFixed(1)}px, ${(cy + yOff).toFixed(1)}px, 0) translate(-50%, -50%)`;
      this.skillDragGhost.classList.toggle('cancelled', cancelled);
      this.skillCancelZone.classList.toggle('hovered', cancelled);
    };

    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (btn.classList.contains('cooldown') || btn.classList.contains('active')) return;
      if (this.activeSkillDrag) return;

      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failure on synthetic pointers
      }

      btn.classList.add('dragging');
      this.activeSkillDrag = {
        skill,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        dragged: false,
        cancelled: false,
        btn,
      };

      this.skillCancelZone.classList.add('visible');
      this.skillCancelZone.classList.remove('hovered');
      this.skillDragGhost.textContent = iconText;
      this.skillDragGhost.className = `skill-drag-ghost visible skill-${skill}`;
      updateGhost(e.clientX, e.clientY, false);
      callbacks.onSkillDragStart(skill, e.clientX, e.clientY);
    });

    btn.addEventListener('pointermove', (e) => {
      const drag = this.activeSkillDrag;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();

      if (!drag.dragged && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) >= 14) {
        drag.dragged = true;
      }
      const cancelled = isInsideCancel(e.clientX, e.clientY);
      drag.cancelled = cancelled;
      updateGhost(e.clientX, e.clientY, cancelled);
      callbacks.onSkillDragMove(drag.skill, e.clientX, e.clientY, cancelled);
    });

    const finishDrag = (e: PointerEvent, forceCancel: boolean) => {
      const drag = this.activeSkillDrag;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();

      try {
        if (btn.hasPointerCapture(e.pointerId)) {
          btn.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }

      const cancelled = forceCancel || drag.cancelled || isInsideCancel(e.clientX, e.clientY);
      const dragged = drag.dragged;
      const skillId = drag.skill;

      btn.classList.remove('dragging');
      this.activeSkillDrag = null;
      this.skillCancelZone.classList.remove('visible', 'hovered');
      this.skillDragGhost.classList.remove('visible', 'cancelled');

      callbacks.onSkillDragEnd(skillId, e.clientX, e.clientY, dragged, cancelled);
    };

    btn.addEventListener('pointerup', (e) => finishDrag(e, false));
    btn.addEventListener('pointercancel', (e) => finishDrag(e, true));
    btn.addEventListener('lostpointercapture', (e) => finishDrag(e, true));
    // Prevent native click from falling through to canvas after pointer release
    btn.addEventListener('click', (e) => e.stopPropagation());
  }

  setMutedIcon(muted: boolean): void {
    this.mobileMuteBtn.textContent = muted ? '🔇' : '🔊';
  }

  setAccountProfile(profile: CaptainProfile | null): void {
    this.currentProfile = profile;
    if (!profile) return;
    const fDef = FACTIONS[profile.faction_id];
    const rank = computeFactionRank(profile.faction_xp[profile.faction_id] ?? 0).rank;
    this.accountFlagSlot.innerHTML = renderFlagSvg(profile.flag_config);
    this.accountNameEl.textContent = `${fDef.badgeIcon} ${profile.captain_name}`;
    this.accountMetaEl.textContent = `${fDef.name} Pat.${rank} · 🪙${profile.gold_bank} · ${profile.total_kills} abates`;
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
      this.netText.textContent = net.reconnecting ? 'Conectando…' : 'Global';
      this.netBadge.title = 'Reconectando ao Servidor Global…';
      return;
    }
    const pingPart = net.rttMs > 0 ? ` · ${net.rttMs}ms` : '';
    this.netText.textContent = `Global · ${net.onlineCount}${pingPart}`;
    this.netBadge.title = `Servidor Global · ${net.onlineCount} online (${net.sendHz}Hz binário${net.isHost ? ' · Host' : ''})`;
  }

  private bindTouchJoystick(
    base: HTMLDivElement,
    knob: HTMLDivElement,
    callbacks: HudCallbacks
  ): void {
    const updateFromPoint = (clientX: number, clientY: number) => {
      const rect = base.getBoundingClientRect();
      const maxR = Math.max(20, rect.width * 0.38);
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxR && dist > 0.001) {
        dx = (dx / dist) * maxR;
        dy = (dy / dist) * maxR;
      }
      knob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
      // Normalize to screen axes: x (-1 left..+1 right), y (+1 up..-1 down)
      callbacks.onTouchJoystick(true, dx / maxR, -dy / maxR);
    };

    const reset = () => {
      this.joyPointerId = null;
      base.classList.remove('active');
      knob.style.transform = 'translate3d(0px, 0px, 0)';
      callbacks.onTouchJoystick(false, 0, 0);
    };
    this.resetJoystickFn = reset;

    // Unified Pointer Events + pointer capture + window-level release guarantee the joystick NEVER locks up!
    base.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      // Always accept a fresh press on the joystick (self-heals any dropped previous pointer!)
      if (this.joyPointerId !== null && this.joyPointerId !== e.pointerId) {
        try {
          if (base.hasPointerCapture(this.joyPointerId)) {
            base.releasePointerCapture(this.joyPointerId);
          }
        } catch {
          // Ignore
        }
      }
      this.joyPointerId = e.pointerId;
      try {
        base.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      base.classList.add('active');
      updateFromPoint(e.clientX, e.clientY);
    });

    const onMove = (e: PointerEvent) => {
      if (this.joyPointerId !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      updateFromPoint(e.clientX, e.clientY);
    };

    const onEnd = (e: PointerEvent) => {
      if (this.joyPointerId !== e.pointerId) return;
      try {
        if (base.hasPointerCapture(e.pointerId)) {
          base.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      reset();
    };

    base.addEventListener('pointermove', onMove);
    base.addEventListener('pointerup', onEnd);
    base.addEventListener('pointercancel', onEnd);
    base.addEventListener('lostpointercapture', onEnd);
    // Window-level fallback in case capture is lost or unsupported
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onEnd, { passive: true });
    window.addEventListener('pointercancel', onEnd, { passive: true });
  }

  private bindTouchCombat(
    fireBtn: HTMLButtonElement,
    sideBtn: HTMLButtonElement,
    reloadBtn: HTMLButtonElement,
    callbacks: HudCallbacks
  ): void {
    const resetFire = () => {
      this.firePointerId = null;
      fireBtn.classList.remove('firing');
      callbacks.onTouchFire(false);
    };
    this.resetFireFn = resetFire;

    fireBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.firePointerId = e.pointerId;
      try {
        fireBtn.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      fireBtn.classList.add('firing');
      callbacks.onTouchFire(true);
    });

    const endFire = (e: PointerEvent) => {
      if (this.firePointerId !== null && this.firePointerId !== e.pointerId) return;
      try {
        if (fireBtn.hasPointerCapture(e.pointerId)) {
          fireBtn.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      resetFire();
    };
    fireBtn.addEventListener('pointerup', endFire);
    fireBtn.addEventListener('pointercancel', endFire);
    fireBtn.addEventListener('lostpointercapture', endFire);
    window.addEventListener('pointerup', endFire, { passive: true });
    window.addEventListener('pointercancel', endFire, { passive: true });

    sideBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      callbacks.onTouchFlipSide();
    });

    reloadBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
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
    const fDef = FACTIONS[player.faction];
    this.gameOverSummary.innerHTML =
      `<strong>${fDef.badgeIcon} ${escapeHtml(fDef.name)}</strong> (${player.metrics?.totalCpu ?? 60} CPU) • ` +
      `+<strong>${player.gold}</strong> Gold • +<strong>${player.factionXp}</strong> XP • ` +
      `<strong>${player.shipsDefeated}</strong> navios afundados.`;
    if (this.currentProfile) {
      this.gameOverRecord.textContent = `Banco: 🪙 ${this.currentProfile.gold_bank} Gold • Volte ao Estaleiro para desbloquear peças na Tech Tree!`;
      this.gameOverRecord.classList.remove('hidden');
    } else {
      this.gameOverRecord.classList.add('hidden');
    }
    this.gameOverScreen.classList.remove('hidden');
  }

  hideGameOver(): void {
    this.gameOverScreen.classList.add('hidden');
  }

  private syncSkillCardVisibility(
    card: HTMLDivElement,
    btn: HTMLButtonElement,
    hasTech: boolean,
    mounted: boolean,
    keyHint: string
  ): boolean {
    card.classList.toggle('hidden', !hasTech);
    if (!hasTech) return false;
    if (mounted) {
      btn.textContent = `✓ Módulo Equipado · Tecla ${keyHint}`;
      btn.disabled = true;
      btn.classList.add('owned');
    } else {
      btn.textContent = 'Tech Liberada · Monte no Estaleiro';
      btn.disabled = true;
      btn.classList.remove('owned');
    }
    return true;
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

  update(player: ShipEntity | null, ships: ShipEntity[], camera: THREE.Camera): void {
    const nowMs = performance.now();
    // On mobile, throttle tracker transforms to ~30Hz and static HUD bars/SVGs to ~20Hz to kill DOM layout jank!
    const trackerMinGap = this.isCompactTouch ? 33 : 0;
    const domMinGap = this.isCompactTouch ? 55 : 0;

    if (nowMs - this.lastHudDomUpdateMs >= domMinGap) {
      this.lastHudDomUpdateMs = nowMs;

      if (player) {
        // 1. Minimalist HP bar
        const hpPct = Math.max(0, Math.min(100, (player.hp / Math.max(1, player.stats.maxHp)) * 100));
        this.hpBar.style.width = `${hpPct.toFixed(1)}%`;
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

        // 3. Gold/XP badge & STRICT tech-gated skill cards inside popover
        const totalGold = (this.currentProfile?.gold_bank ?? 0) + player.gold;
        this.grimoireGoldBadge.textContent = String(totalGold);
        this.grimoireBtn.classList.toggle('can-afford', totalGold >= 50);
        this.grimoireGoldText.textContent = `🪙 ${totalGold} Gold · ⭐ +${player.factionXp} XP`;

        const unlocked: PartId[] = this.currentProfile?.unlocked_techs[player.faction] ?? [];
        const unlockedSkills = getUnlockedSkillKeys(unlocked);
        const techBarrel = unlockedSkills.has('barrel') || player.hasBarrelSkill;
        const techDutchman = unlockedSkills.has('dutchman') || player.hasDutchmanSkill;
        const techGhost = unlockedSkills.has('ghost') || player.hasGhostMistSkill;
        const techGreek = unlockedSkills.has('greek') || player.hasGreekFireSkill;
        const techMortar = unlockedSkills.has('mortar') || player.hasMortarSkill;

        if (this.grimoireOpen) {
          let shownSkills = 0;
          if (this.syncSkillCardVisibility(this.skillCardBarrel, this.buyBarrelBtn, techBarrel, player.hasBarrelSkill, '2')) shownSkills++;
          if (this.syncSkillCardVisibility(this.skillCardDutchman, this.buyDutchmanBtn, techDutchman, player.hasDutchmanSkill, '1 / F')) shownSkills++;
          if (this.syncSkillCardVisibility(this.skillCardGhost, this.buyGhostBtn, techGhost, player.hasGhostMistSkill, '4')) shownSkills++;
          if (this.syncSkillCardVisibility(this.skillCardGreek, this.buyGreekBtn, techGreek, player.hasGreekFireSkill, '5')) shownSkills++;
          if (this.syncSkillCardVisibility(this.skillCardMortar, this.buyMortarBtn, techMortar, player.hasMortarSkill, '3')) shownSkills++;
          this.grimoireEmptySkills.classList.toggle('hidden', shownSkills > 0);
        }

        // 4. Minimalist skill cooldown icons — ONLY shown when tech is unlocked AND module is intact!
        this.syncSkillIcon(
          this.dutchmanSkillBtn,
          this.dutchmanRing,
          this.dutchmanBadge,
          techDutchman && player.hasDutchmanSkill,
          player.isDutchmanActive,
          player.dutchmanCooldown,
          player.dutchmanCooldownProgress,
          '1'
        );
        this.syncSkillIcon(
          this.barrelSkillBtn,
          this.barrelRing,
          this.barrelBadge,
          techBarrel && player.hasBarrelSkill,
          false,
          player.barrelCooldown,
          player.barrelCooldownProgress,
          '2'
        );
        this.syncSkillIcon(
          this.mortarSkillBtn,
          this.mortarRing,
          this.mortarBadge,
          techMortar && player.hasMortarSkill,
          false,
          player.mortarCooldown,
          player.mortarCooldownProgress,
          '3'
        );
        this.syncSkillIcon(
          this.ghostSkillBtn,
          this.ghostRing,
          this.ghostBadge,
          techGhost && player.hasGhostMistSkill,
          player.isGhostMistActive,
          player.ghostMistCooldown,
          player.ghostMistCooldownProgress,
          '4'
        );
        this.syncSkillIcon(
          this.greekSkillBtn,
          this.greekRing,
          this.greekBadge,
          techGreek && player.hasGreekFireSkill,
          false,
          player.greekFireCooldown,
          player.greekFireCooldownProgress,
          '5'
        );
      } else {
        // Spectating from Waiting Queue -> hide all combat skill buttons
        this.dutchmanSkillBtn.classList.add('hidden');
        this.barrelSkillBtn.classList.add('hidden');
        this.mortarSkillBtn.classList.add('hidden');
        this.ghostSkillBtn.classList.add('hidden');
        this.greekSkillBtn.classList.add('hidden');
      }

      // 5. Real-time ship ranking leaderboard
      this.cachedLeader = this.updateRanking(player, ships);
    }

    // 6. GPU-composited #1 Man-o'-War skull tracker & online human captain compass pointers
    if (nowMs - this.lastTrackerUpdateMs >= trackerMinGap) {
      this.lastTrackerUpdateMs = nowMs;
      if (player && player.alive) {
        const leader = this.cachedLeader;
        this.updateLeaderTracker(player, leader, camera);
        this.updateHumanTrackers(player, ships, leader, camera);
      } else {
        this.leaderTracker.classList.remove('visible');
        for (let i = 0; i < this.humanTrackers.length; i++) {
          this.humanTrackers[i].el.classList.remove('visible');
        }
      }
    }
  }

  private cachedLeader: ShipEntity | null = null;

  private updateRanking(player: ShipEntity | null, ships: ShipEntity[]): ShipEntity | null {
    const alive = ships.filter((s) => s.alive);
    alive.sort((a, b) => {
      if (b.shipsDefeated !== a.shipsDefeated) return b.shipsDefeated - a.shipsDefeated;
      const cpuA = a.metrics?.totalCpu ?? 0;
      const cpuB = b.metrics?.totalCpu ?? 0;
      if (cpuB !== cpuA) return cpuB - cpuA;
      if (b.gold !== a.gold) return b.gold - a.gold;
      return a.id - b.id;
    });

    const leader = alive.length > 0 ? alive[0] : null;
    for (let i = 0; i < ships.length; i++) {
      ships[i].isRankLeader = leader !== null && ships[i].id === leader.id;
    }

    const isPlayerLeaderNow = leader !== null && leader.isPlayer;
    if (isPlayerLeaderNow && !this.wasPlayerLeader && player && player.shipsDefeated > 0) {
      this.showToast("☠ VOCÊ É O MAN-O'-WAR! (#1 do Ranking)");
    }
    this.wasPlayerLeader = isPlayerLeaderNow;

    const isCompactMobile = window.innerWidth <= 900 || window.matchMedia('(pointer: coarse)').matches;
    const rankLimit = isCompactMobile ? 5 : TOP_RANK_COUNT;
    const top = alive.slice(0, rankLimit);
    const playerRankIdx = player ? alive.findIndex((s) => s.id === player.id) : -1;

    let sig = `${rankLimit}|`;
    for (let i = 0; i < top.length; i++) {
      sig += `${top[i].id}:${top[i].shipsDefeated}:${top[i].metrics?.totalCpu ?? 0}|`;
    }
    if (player && playerRankIdx >= rankLimit) {
      sig += `P${playerRankIdx}:${player.shipsDefeated}:${player.metrics?.totalCpu ?? 0}`;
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

    if (player && playerRankIdx >= rankLimit && player.alive) {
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
      const sy = Math.max(36, (-this.tmpNdcPos.y * 0.5 + 0.5) * vh - 26);
      this.leaderTracker.classList.add('onscreen');
      this.leaderTracker.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
      return;
    }

    this.leaderTracker.classList.remove('onscreen');
    const dirX = this.tmpViewPos.x;
    const dirY = -this.tmpViewPos.y;
    const angle = Math.atan2(dirY, dirX);

    const padX = this.isCompactTouch ? 42 : 56;
    const padY = this.isCompactTouch ? 58 : 64;
    const halfW = vw * 0.5 - padX;
    const halfH = vh * 0.5 - padY;

    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const scaleX = Math.abs(cosA) > 0.0001 ? halfW / Math.abs(cosA) : Infinity;
    const scaleY = Math.abs(sinA) > 0.0001 ? halfH / Math.abs(sinA) : Infinity;
    const edgeT = Math.min(scaleX, scaleY);

    const px = vw * 0.5 + cosA * edgeT;
    let py = vh * 0.5 + sinA * edgeT;

    if (px > vw - 260 && py < 235) {
      py = Math.max(py, 240);
    }

    const distMeters = Math.round(Math.hypot(leader.x - player.x, leader.z - player.z));
    this.leaderTracker.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -50%)`;
    this.leaderArrowWrap.style.transform = `rotate(${(angle + Math.PI * 0.5).toFixed(3)}rad)`;
    this.leaderDist.textContent = leader.isRemotePlayer
      ? `${leader.name} · ${distMeters}m`
      : `${distMeters}m`;
  }

  /** Minimalist cyan screen-edge compass pointers for off-screen online human captains so players always find each other! */
  private updateHumanTrackers(
    player: ShipEntity,
    ships: ShipEntity[],
    leader: ShipEntity | null,
    camera: THREE.Camera
  ): void {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (vw <= 0 || vh <= 0) return;

    const humans: Array<{ ship: ShipEntity; distSq: number }> = [];
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      if (!s.isRemotePlayer || !s.alive) continue;
      if (leader && s.id === leader.id) continue; // Already highlighted by Man-o'-War skull tracker
      const dx = s.x - player.x;
      const dz = s.z - player.z;
      humans.push({ ship: s, distSq: dx * dx + dz * dz });
    }
    if (humans.length > 1) {
      humans.sort((a, b) => a.distSq - b.distSq);
    }

    const padX = this.isCompactTouch ? 42 : 56;
    const padY = this.isCompactTouch ? 64 : 68;
    const halfW = vw * 0.5 - padX;
    const halfH = vh * 0.5 - padY;

    let slotIdx = 0;
    for (let i = 0; i < humans.length && slotIdx < this.humanTrackers.length; i++) {
      const s = humans[i].ship;
      const topY = s.y + (s.stats.modelType === 'Rowboat' ? 3.5 : 7.0) * s.renderedScale;
      this.tmpWorldPos.set(s.x, topY, s.z);
      this.tmpViewPos.copy(this.tmpWorldPos).applyMatrix4(camera.matrixWorldInverse);
      this.tmpNdcPos.copy(this.tmpWorldPos).project(camera);

      const inFront = this.tmpViewPos.z < -0.5;
      const onScreen =
        inFront &&
        Math.abs(this.tmpNdcPos.x) <= 0.9 &&
        Math.abs(this.tmpNdcPos.y) <= 0.86;
      if (onScreen) continue; // Already visible directly on ocean!

      const dirX = this.tmpViewPos.x;
      const dirY = -this.tmpViewPos.y;
      const angle = Math.atan2(dirY, dirX);
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const scaleX = Math.abs(cosA) > 0.0001 ? halfW / Math.abs(cosA) : Infinity;
      const scaleY = Math.abs(sinA) > 0.0001 ? halfH / Math.abs(sinA) : Infinity;
      const edgeT = Math.min(scaleX, scaleY);

      const px = vw * 0.5 + cosA * edgeT;
      let py = vh * 0.5 + sinA * edgeT;
      if (px > vw - 260 && py < 235) {
        py = Math.max(py, 240);
      }

      const distMeters = Math.round(Math.sqrt(humans[i].distSq));
      const slot = this.humanTrackers[slotIdx++];
      slot.el.classList.add('visible');
      slot.el.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -50%)`;
      slot.arrowWrap.style.transform = `rotate(${(angle + Math.PI * 0.5).toFixed(3)}rad)`;
      const shortName = s.name.length > 12 ? `${s.name.slice(0, 11)}…` : s.name;
      slot.label.textContent = `${shortName} · ${distMeters}m`;
    }

    for (let i = slotIdx; i < this.humanTrackers.length; i++) {
      this.humanTrackers[i].el.classList.remove('visible');
    }
  }
}
