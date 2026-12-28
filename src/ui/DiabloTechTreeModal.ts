import {
  canBuyGaragePart,
  canResearchTechNode,
  FACTIONS,
  isCrewTechPart,
  isHelmPart,
  isHullUpgradePart,
  PARTS_CATALOG,
  SKILL_SHORT_BADGES,
  type FactionId,
  type FactionTechNode,
  type PartId,
} from '../config/factions';

export interface DiabloTechTreeState {
  faction: FactionId;
  /** Researched / unlocked in the Diablo Tech Tree (available to purchase with Gold!) */
  unlocked: readonly PartId[];
  /** Purchased with Gold and ready to equip in the Need for Speed Garage! */
  owned: readonly PartId[];
  gold: number;
  xp: number;
  busy: boolean;
}

export interface DiabloTechTreeCallbacks {
  onResearch: (partId: PartId) => Promise<void> | void;
  onBuy: (partId: PartId) => Promise<void> | void;
  onEquipPart: (partId: PartId) => void;
  onSwitchFaction: () => void;
  onClose: () => void;
}

const CANVAS_W = 1440;
const CANVAS_H = 820;
const ROOT_POS = { x: 720, y: 78 };

const TIER_ROMAN: Record<1 | 2 | 3 | 4, string> = {
  1: 'I',
  2: 'II',
  3: 'III',
  4: 'IV',
};

const TIER_TITLES: Record<1 | 2 | 3 | 4, string> = {
  1: 'FUNDAÇÃO',
  2: 'VETERANO',
  3: 'MESTRE',
  4: 'ÁPICE MÍTICO',
};

/**
 * Diablo-style organic branching coordinates (5 radiating branches around the Center Captain's Helm spine).
 * Side sub-branches sharing a (lane, tier) cell are automatically spread horizontally/vertically with zero overlap!
 */
const BRANCH_COORDS: Record<number, Record<1 | 2 | 3 | 4, { x: number; y: number }>> = {
  0: {
    1: { x: 222, y: 232 },
    2: { x: 222, y: 382 },
    3: { x: 222, y: 545 },
    4: { x: 222, y: 710 },
  },
  1: {
    1: { x: 472, y: 218 },
    2: { x: 458, y: 370 },
    3: { x: 444, y: 535 },
    4: { x: 458, y: 710 },
  },
  3: {
    1: { x: 720, y: 206 },
    2: { x: 720, y: 360 },
    3: { x: 720, y: 525 },
    4: { x: 720, y: 710 },
  },
  4: {
    1: { x: 970, y: 234 },
    2: { x: 988, y: 388 },
    3: { x: 1002, y: 548 },
    4: { x: 984, y: 712 },
  },
  2: {
    1: { x: 1225, y: 232 },
    2: { x: 1225, y: 382 },
    3: { x: 1245, y: 545 },
    4: { x: 1230, y: 710 },
  },
};

const BRANCH_HEADERS: Array<{ x: number; y: number; icon: string; label: string; lane: number }> = [
  { x: 222, y: 152, icon: '🛡️', label: 'CASCO (P→M→G)', lane: 0 },
  { x: 472, y: 142, icon: '⛵', label: 'VELAS & RELÍQUIAS', lane: 1 },
  { x: 720, y: 148, icon: '☸', label: 'LEME · CAPITÃO', lane: 3 },
  { x: 970, y: 158, icon: '👥', label: 'TRIPULAÇÃO', lane: 4 },
  { x: 1225, y: 152, icon: '⚔️', label: 'ARMAS & ARÍETE', lane: 2 },
];

type NodeVisualState = 'owned' | 'researched' | 'available' | 'prereq-met' | 'locked';

export class DiabloTechTreeModal {
  private readonly overlay: HTMLDivElement;
  private readonly factionBadgeEl: HTMLSpanElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly mottoEl: HTMLParagraphElement;
  private readonly goldEl: HTMLSpanElement;
  private readonly xpEl: HTMLSpanElement;
  private readonly progressTextEl: HTMLSpanElement;
  private readonly progressFillEl: HTMLDivElement;
  private readonly viewport: HTMLDivElement;
  private readonly stage: HTMLDivElement;
  private readonly svgLayer: SVGSVGElement;
  private readonly nodesLayer: HTMLDivElement;
  private readonly inspector: HTMLDivElement;
  private readonly zoomLabel: HTMLSpanElement;

  private visible = false;
  private state: DiabloTechTreeState | null = null;
  private selectedPartId: PartId = 'core_helm';

  // Smooth pan & zoom camera for the full tree canvas
  private scale = 1;
  private panX = 0;
  private panY = 0;
  private dragging = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private panStartX = 0;
  private panStartY = 0;

  constructor(
    container: HTMLElement,
    private callbacks: DiabloTechTreeCallbacks
  ) {
    this.overlay = document.createElement('div');
    this.overlay.className = 'diablo-tree-overlay hidden';
    this.overlay.setAttribute('role', 'dialog');
    this.overlay.setAttribute('aria-modal', 'true');
    this.overlay.setAttribute('aria-label', 'Árvore de Tecnologias Completa');

    this.overlay.innerHTML = `
      <div class="diablo-tree-shell">
        <header class="diablo-tree-header">
          <div class="diablo-tree-brand">
            <span class="diablo-tree-crest" data-el="factionBadge">⚔️</span>
            <div>
              <h2 class="diablo-tree-title" data-el="title">ÁRVORE DE TECNOLOGIAS</h2>
              <p class="diablo-tree-motto" data-el="motto">Libere acessórios com XP para poder comprá-los com Gold na Garagem</p>
            </div>
          </div>

          <div class="diablo-tree-metrics">
            <span class="diablo-metric gold" data-el="gold">🪙 0 Gold</span>
            <span class="diablo-metric xp" data-el="xp">⭐ 0 XP</span>
            <div class="diablo-progress-box">
              <span data-el="progressText">0 / 22</span>
              <div class="diablo-progress-track">
                <div class="diablo-progress-fill" data-el="progressFill" style="width:0%"></div>
              </div>
            </div>
          </div>

          <div class="diablo-tree-header-actions">
            <button type="button" class="diablo-btn-ghost" data-el="switchFactionBtn">⇄ Trocar Facção</button>
            <button type="button" class="diablo-btn-close" data-el="closeBtn" title="Fechar (ESC)">✕ Fechar</button>
          </div>
        </header>

        <div class="diablo-tree-body">
          <div class="diablo-tree-viewport" data-el="viewport">
            <div class="diablo-tree-vignette"></div>
            <div class="diablo-tree-stage" data-el="stage" style="width:${CANVAS_W}px;height:${CANVAS_H}px">
              <svg class="diablo-tree-svg" data-el="svgLayer" viewBox="0 0 ${CANVAS_W} ${CANVAS_H}" width="${CANVAS_W}" height="${CANVAS_H}"></svg>
              <div class="diablo-tree-nodes" data-el="nodesLayer"></div>
            </div>

            <div class="diablo-tree-legend">
              <span><i class="dot unlocked"></i>Comprado</span>
              <span><i class="dot researched"></i>Liberado p/ Compra</span>
              <span><i class="dot available"></i>Liberar (XP)</span>
              <span><i class="dot prereq"></i>Falta XP</span>
              <span><i class="dot locked"></i>Bloqueado</span>
            </div>

            <div class="diablo-zoom-bar">
              <button type="button" class="diablo-zoom-btn" data-el="zoomOutBtn" title="Diminuir zoom">−</button>
              <button type="button" class="diablo-zoom-fit" data-el="zoomFitBtn" title="Enquadrar árvore completa">
                <span data-el="zoomLabel">100%</span> · Ajustar
              </button>
              <button type="button" class="diablo-zoom-btn" data-el="zoomInBtn" title="Aumentar zoom">+</button>
            </div>
          </div>

          <aside class="diablo-inspector" data-el="inspector"></aside>
        </div>
      </div>
    `;
    container.appendChild(this.overlay);

    const q = <T extends Element>(name: string): T => {
      const el = this.overlay.querySelector(`[data-el="${name}"]`);
      if (!el) throw new Error(`DiabloTechTreeModal element missing: ${name}`);
      return el as T;
    };

    this.factionBadgeEl = q('factionBadge');
    this.titleEl = q('title');
    this.mottoEl = q('motto');
    this.goldEl = q('gold');
    this.xpEl = q('xp');
    this.progressTextEl = q('progressText');
    this.progressFillEl = q('progressFill');
    this.viewport = q('viewport');
    this.stage = q('stage');
    this.svgLayer = q('svgLayer');
    this.nodesLayer = q('nodesLayer');
    this.inspector = q('inspector');
    this.zoomLabel = q('zoomLabel');

    this.overlay.addEventListener('mousedown', (e) => e.stopPropagation());
    this.overlay.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });

    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) this.close();
    });
    q<HTMLButtonElement>('closeBtn').addEventListener('click', () => this.close());
    q<HTMLButtonElement>('switchFactionBtn').addEventListener('click', () => {
      this.close();
      this.callbacks.onSwitchFaction();
    });

    q<HTMLButtonElement>('zoomInBtn').addEventListener('click', () => this.stepZoom(1.18));
    q<HTMLButtonElement>('zoomOutBtn').addEventListener('click', () => this.stepZoom(1 / 1.18));
    q<HTMLButtonElement>('zoomFitBtn').addEventListener('click', () => this.fitToView());

    this.viewport.addEventListener(
      'wheel',
      (e) => {
        if (!this.visible) return;
        e.preventDefault();
        const rect = this.viewport.getBoundingClientRect();
        const cx = e.clientX - rect.left;
        const cy = e.clientY - rect.top;
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        this.zoomAround(cx, cy, factor);
      },
      { passive: false }
    );

    this.viewport.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button, .diablo-node')) return;
      this.dragging = true;
      this.dragStartX = e.clientX;
      this.dragStartY = e.clientY;
      this.panStartX = this.panX;
      this.panStartY = this.panY;
      this.viewport.classList.add('grabbing');
      try {
        this.viewport.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    });

    this.viewport.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.panX = this.panStartX + (e.clientX - this.dragStartX);
      this.panY = this.panStartY + (e.clientY - this.dragStartY);
      this.applyTransform();
    });

    const endDrag = (e: PointerEvent) => {
      if (!this.dragging) return;
      this.dragging = false;
      this.viewport.classList.remove('grabbing');
      try {
        if (this.viewport.hasPointerCapture(e.pointerId)) {
          this.viewport.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
    };
    this.viewport.addEventListener('pointerup', endDrag);
    this.viewport.addEventListener('pointercancel', endDrag);

    window.addEventListener('keydown', (e) => {
      if (!this.visible) return;
      if (e.code === 'Escape') {
        e.preventDefault();
        this.close();
      }
    });

    window.addEventListener('resize', () => {
      if (this.visible) this.fitToView();
    });
  }

  open(state: DiabloTechTreeState, focusPartId?: PartId): void {
    this.state = state;
    const fDef = FACTIONS[state.faction];
    if (focusPartId && fDef.techTree.some((n) => n.partId === focusPartId)) {
      this.selectedPartId = focusPartId;
    } else if (!fDef.techTree.some((n) => n.partId === this.selectedPartId)) {
      const firstResearch = fDef.techTree.find(
        (n) =>
          !state.unlocked.includes(n.partId) &&
          canResearchTechNode(state.faction, n.partId, state.unlocked, state.xp).ok
      );
      const firstBuy = fDef.techTree.find(
        (n) =>
          state.unlocked.includes(n.partId) &&
          !state.owned.includes(n.partId) &&
          canBuyGaragePart(state.faction, n.partId, state.unlocked, state.owned, state.gold).ok
      );
      this.selectedPartId =
        firstResearch?.partId ??
        firstBuy?.partId ??
        fDef.techTree.find((n) => n.lane === 3 && n.tier === 2)?.partId ??
        'core_helm';
    }

    this.visible = true;
    this.overlay.classList.remove('hidden');
    this.render();
    requestAnimationFrame(() => this.fitToView());
  }

  update(state: DiabloTechTreeState): void {
    this.state = state;
    if (!this.visible) return;
    const fDef = FACTIONS[state.faction];
    if (!fDef.techTree.some((n) => n.partId === this.selectedPartId)) {
      this.selectedPartId = 'core_helm';
    }
    this.render();
  }

  close(): void {
    if (!this.visible) return;
    this.visible = false;
    this.dragging = false;
    this.overlay.classList.add('hidden');
    this.callbacks.onClose();
  }

  get isVisible(): boolean {
    return this.visible;
  }

  private fitToView(): void {
    const rect = this.viewport.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) return;
    const padX = 24;
    const padY = 44;
    const sx = (rect.width - padX) / CANVAS_W;
    const sy = (rect.height - padY) / CANVAS_H;
    this.scale = Math.max(0.36, Math.min(1.15, Math.min(sx, sy)));
    this.panX = (rect.width - CANVAS_W * this.scale) * 0.5;
    this.panY = (rect.height - CANVAS_H * this.scale) * 0.5 - 6;
    this.applyTransform();
  }

  private stepZoom(factor: number): void {
    const rect = this.viewport.getBoundingClientRect();
    this.zoomAround(rect.width * 0.5, rect.height * 0.5, factor);
  }

  private zoomAround(cx: number, cy: number, factor: number): void {
    const nextScale = Math.max(0.36, Math.min(1.75, this.scale * factor));
    const ratio = nextScale / this.scale;
    this.panX = cx - (cx - this.panX) * ratio;
    this.panY = cy - (cy - this.panY) * ratio;
    this.scale = nextScale;
    this.applyTransform();
  }

  private applyTransform(): void {
    this.stage.style.transform = `translate(${this.panX.toFixed(1)}px, ${this.panY.toFixed(1)}px) scale(${this.scale.toFixed(4)})`;
    this.zoomLabel.textContent = `${Math.round(this.scale * 100)}%`;
  }

  /**
   * Computes non-overlapping Diablo constellation coordinates for every node in the tree,
   * gracefully fanning out side sub-branches (e.g. acc_oars, ram_iron, acc_treasure) that share a (lane, tier).
   */
  private computeNodePositions(tree: readonly FactionTechNode[]): Map<PartId, { x: number; y: number }> {
    const groups = new Map<string, FactionTechNode[]>();
    for (const node of tree) {
      const key = `${node.lane}:${node.tier}`;
      const list = groups.get(key);
      if (list) list.push(node);
      else groups.set(key, [node]);
    }

    const posMap = new Map<PartId, { x: number; y: number }>();
    for (const [, list] of groups) {
      const base = BRANCH_COORDS[list[0].lane]?.[list[0].tier] ?? { x: 720, y: 380 };
      if (list.length === 1) {
        posMap.set(list[0].partId, { x: base.x, y: base.y });
        continue;
      }

      // Main branch node stays aligned near spine; side sub-branch fans cleanly outward into open space!
      const lane = list[0].lane;
      const sideSign = lane === 0 ? -1 : lane === 2 ? 1 : lane === 1 ? 1 : -1;
      for (let i = 0; i < list.length; i++) {
        if (i === 0) {
          posMap.set(list[i].partId, {
            x: base.x - sideSign * 18,
            y: base.y - 10,
          });
        } else {
          posMap.set(list[i].partId, {
            x: base.x + sideSign * (112 + (i - 1) * 95),
            y: base.y + 38,
          });
        }
      }
    }

    return posMap;
  }

  private getNodeState(node: FactionTechNode, state: DiabloTechTreeState): NodeVisualState {
    if (state.owned.includes(node.partId)) return 'owned';
    if (state.unlocked.includes(node.partId)) return 'researched';
    const prereqsMet = node.requires.every((r) => state.unlocked.includes(r));
    if (!prereqsMet) return 'locked';
    if (state.xp >= node.unlockXp) return 'available';
    return 'prereq-met';
  }

  private collectAncestorChain(partId: PartId, tree: readonly FactionTechNode[]): Set<PartId> {
    const out = new Set<PartId>();
    const byId = new Map<PartId, FactionTechNode>();
    for (const n of tree) byId.set(n.partId, n);
    const stack: PartId[] = [partId];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (out.has(cur)) continue;
      out.add(cur);
      const node = byId.get(cur);
      if (node) {
        for (const req of node.requires) {
          stack.push(req);
        }
      }
    }
    return out;
  }

  private render(): void {
    if (!this.state) return;
    const st = this.state;
    const fDef = FACTIONS[st.faction];
    const tree = fDef.techTree;
    const unlockedSet = new Set<PartId>(st.unlocked);
    const ownedSet = new Set<PartId>(st.owned);
    const unlockedCount = tree.filter((n) => unlockedSet.has(n.partId)).length;
    const ownedCount = tree.filter((n) => ownedSet.has(n.partId)).length;
    const totalCount = tree.length;

    this.overlay.style.setProperty('--diablo-faction-color', fDef.primaryColor);
    this.overlay.style.setProperty('--diablo-faction-accent', fDef.accentColor);

    this.factionBadgeEl.textContent = fDef.badgeIcon;
    this.titleEl.textContent = `ÁRVORE DE TECNOLOGIAS · ${fDef.name.toUpperCase()}`;
    this.mottoEl.textContent = '1º Libere o acessório na Árvore com XP · 2º Compre com Gold e equipe na Garagem';
    this.goldEl.textContent = `🪙 ${st.gold} Gold`;
    this.xpEl.textContent = `⭐ ${st.xp} XP`;
    this.progressTextEl.textContent = `${unlockedCount}/${totalCount} Liberadas · ${ownedCount} Compradas`;
    this.progressFillEl.style.width = `${Math.round((unlockedCount / Math.max(1, totalCount)) * 100)}%`;

    const ancestorChain = this.collectAncestorChain(this.selectedPartId, tree);
    const byId = new Map<PartId, FactionTechNode>();
    for (const n of tree) byId.set(n.partId, n);
    const posMap = this.computeNodePositions(tree);

    // 1. Render SVG Diablo Branching Conduits + Engraved Tier Arcs
    const svgParts: string[] = [];
    svgParts.push(`
      <defs>
        <filter id="diabloGlowGold" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="3.4" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <radialGradient id="diabloHalo" cx="50%" cy="10%" r="72%">
          <stop offset="0%" stop-color="${fDef.primaryColor}" stop-opacity="0.16" />
          <stop offset="55%" stop-color="#f59e0b" stop-opacity="0.04" />
          <stop offset="100%" stop-color="#000000" stop-opacity="0" />
        </radialGradient>
      </defs>
      <rect x="0" y="0" width="${CANVAS_W}" height="${CANVAS_H}" fill="url(#diabloHalo)" />
    `);

    const tierYs: Array<{ tier: 1 | 2 | 3 | 4; y: number }> = [
      { tier: 1, y: 222 },
      { tier: 2, y: 374 },
      { tier: 3, y: 536 },
      { tier: 4, y: 710 },
    ];
    for (const ty of tierYs) {
      svgParts.push(`
        <line x1="42" y1="${ty.y}" x2="${CANVAS_W - 42}" y2="${ty.y}"
          stroke="rgba(214, 178, 114, 0.08)" stroke-width="1" stroke-dasharray="6 8" />
        <text x="20" y="${ty.y - 10}" fill="rgba(214, 178, 114, 0.42)"
          font-size="11" font-weight="800" letter-spacing="2.2">TIER ${TIER_ROMAN[ty.tier]}</text>
      `);
    }

    for (const bh of BRANCH_HEADERS) {
      svgParts.push(`
        <text x="${bh.x}" y="${bh.y}" text-anchor="middle"
          fill="rgba(235, 210, 165, 0.56)" font-size="11" font-weight="800" letter-spacing="1.8">
          ${bh.icon} ${bh.label}
        </text>
      `);
    }

    const drawCurve = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      cls: string,
      isDiagonal = false
    ) => {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const d = isDiagonal
        ? `M ${x1} ${y1} C ${x1 + dx * 0.55} ${y1 + dy * 0.08}, ${x1 + dx * 0.45} ${y2 - dy * 0.08}, ${x2} ${y2}`
        : `M ${x1} ${y1} C ${x1} ${y1 + dy * 0.52}, ${x2} ${y2 - dy * 0.52}, ${x2} ${y2}`;
      svgParts.push(`<path d="${d}" class="diablo-edge-groove" />`);
      svgParts.push(`<path d="${d}" class="diablo-edge ${cls}" />`);
    };

    for (const node of tree) {
      if (node.requires.length > 0) continue;
      const pos = posMap.get(node.partId) ?? ROOT_POS;
      const highlighted = ancestorChain.has(node.partId);
      const cls = `unlocked${highlighted ? ' highlighted' : ''}`;
      drawCurve(ROOT_POS.x, ROOT_POS.y + 34, pos.x, pos.y - 30, cls, false);
    }

    for (const node of tree) {
      const childPos = posMap.get(node.partId) ?? ROOT_POS;
      const childState = this.getNodeState(node, st);
      for (const reqId of node.requires) {
        const parent = byId.get(reqId);
        if (!parent) continue;
        const parentPos = posMap.get(parent.partId) ?? ROOT_POS;
        const parentUnlocked = unlockedSet.has(parent.partId);
        const isDiagonal = parent.lane !== node.lane || Math.abs(childPos.x - parentPos.x) > 75;
        const highlighted = ancestorChain.has(node.partId) && ancestorChain.has(parent.partId);

        let edgeState = 'locked';
        if (parentUnlocked && childState === 'owned') edgeState = 'unlocked';
        else if (parentUnlocked && childState === 'researched') edgeState = 'researched';
        else if (parentUnlocked && childState === 'available') edgeState = 'available';
        else if (parentUnlocked && childState === 'prereq-met') edgeState = 'prereq-met';

        const extra = `${parent.lane !== node.lane ? ' cross-branch' : ''}${highlighted ? ' highlighted' : ''}`;
        drawCurve(parentPos.x, parentPos.y, childPos.x, childPos.y, `${edgeState}${extra}`, isDiagonal);
      }
    }

    this.svgLayer.innerHTML = svgParts.join('');

    // 2. Render Root Medallion + All Interactive Diablo Sockets
    this.nodesLayer.innerHTML = '';

    const rootHub = document.createElement('div');
    rootHub.className = 'diablo-root-medallion';
    rootHub.style.left = `${ROOT_POS.x}px`;
    rootHub.style.top = `${ROOT_POS.y}px`;
    rootHub.innerHTML = `
      <div class="diablo-root-ring"></div>
      <span class="diablo-root-icon">${fDef.badgeIcon}</span>
      <span class="diablo-root-name">${fDef.name}</span>
    `;
    this.nodesLayer.appendChild(rootHub);

    for (const node of tree) {
      const spec = PARTS_CATALOG[node.partId];
      const pos = posMap.get(node.partId) ?? ROOT_POS;
      const vState = this.getNodeState(node, st);
      const isSelected = this.selectedPartId === node.partId;
      const inChain = ancestorChain.has(node.partId);
      const isApex = node.tier === 4;
      const isHelm = isHelmPart(node.partId);
      const isCrew = isCrewTechPart(node.partId);
      const isHullUp = isHullUpgradePart(node.partId);
      const isSkill = Boolean(spec.skill);

      const shapeClass = isApex || isHullUp
        ? 'shape-keystone'
        : isHelm
          ? 'shape-helm'
          : isSkill || spec.category === 'weapon'
            ? 'shape-active'
            : 'shape-passive';

      // Map 'owned' -> CSS class state-unlocked so all emerald glow styles apply seamlessly
      const cssState = vState === 'owned' ? 'unlocked' : vState;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `diablo-node ${shapeClass} state-${cssState}${isSelected ? ' selected' : ''}${inChain ? ' in-chain' : ''}`;
      btn.style.left = `${pos.x}px`;
      btn.style.top = `${pos.y}px`;
      btn.title = `${spec.name} (Tier ${TIER_ROMAN[node.tier]})`;

      const subBadge =
        vState === 'owned'
          ? isCrew
            ? `✓ +${spec.regenPerSec ?? 4}/s`
            : isHullUp
              ? `✓ Casco ${spec.isHullUpgrade}`
              : `✓ Na Garagem`
          : vState === 'researched'
            ? `🛒 🪙${node.unlockGold}`
            : `⭐${node.unlockXp} XP`;

      const statusPip =
        vState === 'owned'
          ? `<span class="diablo-pip unlocked">✓</span>`
          : vState === 'researched'
            ? `<span class="diablo-pip researched">🛒</span>`
            : vState === 'available'
              ? `<span class="diablo-pip available">!</span>`
              : vState === 'locked'
                ? `<span class="diablo-pip locked">🔒</span>`
                : `<span class="diablo-pip prereq">⭐</span>`;

      btn.innerHTML = `
        <div class="diablo-socket-frame">
          <div class="diablo-socket-core">
            <span class="diablo-socket-icon">${spec.icon}</span>
          </div>
          ${statusPip}
        </div>
        <div class="diablo-node-caption">
          <span class="diablo-node-title">${spec.name}</span>
          <span class="diablo-node-tag">${subBadge}</span>
        </div>
      `;

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selectedPartId = node.partId;
        this.render();
      });

      btn.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        if (st.busy) return;
        if (vState === 'available') {
          void this.callbacks.onResearch(node.partId);
        } else if (vState === 'researched' && st.gold >= node.unlockGold) {
          void this.callbacks.onBuy(node.partId);
        } else if (vState === 'owned' && !isCrew && !isHullUp) {
          this.close();
          this.callbacks.onEquipPart(node.partId);
        }
      });

      this.nodesLayer.appendChild(btn);
    }

    this.renderInspector(st, byId);
  }

  private renderInspector(st: DiabloTechTreeState, byId: Map<PartId, FactionTechNode>): void {
    const node = byId.get(this.selectedPartId) ?? FACTIONS[st.faction].techTree[0];
    if (!node) return;
    const spec = PARTS_CATALOG[node.partId];
    const vState = this.getNodeState(node, st);
    const researchCheck = canResearchTechNode(st.faction, node.partId, st.unlocked, st.xp);
    const buyCheck = canBuyGaragePart(st.faction, node.partId, st.unlocked, st.owned, st.gold);
    const isHelm = isHelmPart(node.partId);
    const isCrew = isCrewTechPart(node.partId);
    const isHullUp = isHullUpgradePart(node.partId);

    const categoryLabel = isHullUp
      ? `Evolução Permanente do Casco · Classe ${spec.isHullUpgrade}`
      : isHelm
        ? 'Leme do Capitão · Comando'
        : isCrew
          ? 'Tripulação · Regeneração Passiva'
          : spec.skill
            ? 'Relíquia · Habilidade Especial'
            : spec.ramDamageBonus
              ? 'Aríete de Proa · Abalroamento'
              : spec.category === 'accessory'
                ? 'Acessório de Convés (FreeSample)'
                : spec.category === 'hull'
                  ? 'Blindagem Lateral do Casco'
                  : spec.category === 'sail'
                    ? 'Velas & Propulsão'
                    : 'Armamento Naval';

    const stats: Array<{ lbl: string; val: string; highlight?: boolean }> = [];
    if (isHullUp) {
      const isG = spec.isHullUpgrade === 'G';
      stats.push({
        lbl: 'Evolução do Casco',
        val: isG ? 'Casco M → Casco G (Galeão)' : 'Casco P → Casco M (Veleiro)',
        highlight: true,
      });
      stats.push({
        lbl: 'Canhões Laterais',
        val: isG ? '💣 6 Canhões (3 pares)' : '💣 4 Canhões (2 pares)',
        highlight: true,
      });
      stats.push({
        lbl: 'Mastros & Velas',
        val: isG ? '⛵ 3 Mastros Completos' : '⛵ 2 Mastros',
      });
      stats.push({
        lbl: 'Tipo de Upgrade',
        val: '⬆ Permanente (substitui o casco)',
      });
    } else if (isHelm) {
      stats.push({ lbl: 'Limite de Tripulação', val: `👥 até ${spec.crewCapacity ?? 2} trip.`, highlight: true });
      stats.push({ lbl: 'Resistência do Leme', val: `❤️ ${spec.hp} HP` });
      stats.push({ lbl: 'Peso', val: `⚖ ${spec.mass}t` });
    } else if (isCrew) {
      stats.push({ lbl: 'Tripulantes', val: `👥 ${spec.crewProvided ?? 2} marinheiros`, highlight: true });
      stats.push({ lbl: 'Regeneração', val: `💚 +${spec.regenPerSec ?? 4} HP/s`, highlight: true });
      stats.push({ lbl: 'Reconstrução', val: `🔨 Reconstrói módulos destruídos` });
    } else {
      stats.push({ lbl: 'Vida do Módulo', val: `❤️ ${spec.hp} HP` });
      stats.push({ lbl: 'Peso no Casco', val: `⚖ ${spec.mass}t` });
      if (spec.cannon) {
        stats.push({
          lbl: 'Poder de Fogo',
          val: `⚔ ${spec.cannon.damage} × ${spec.cannon.barrels} cano(s)`,
          highlight: true,
        });
        stats.push({ lbl: 'Cadência', val: `⏱ ${(1 / spec.cannon.fireInterval).toFixed(1)} tiros/s` });
        stats.push({ lbl: 'Alcance', val: `🎯 ${spec.cannon.range}m` });
      }
      if (spec.sailArea) {
        stats.push({ lbl: 'Área de Vela', val: `⛵ +${spec.sailArea}`, highlight: true });
      }
      if (spec.turnBonus) {
        stats.push({ lbl: 'Manobrabilidade', val: `🌀 +${Math.round(spec.turnBonus * 100)}%` });
      }
      if (spec.accelBonus) {
        stats.push({ lbl: 'Aceleração', val: `⚡ +${spec.accelBonus.toFixed(1)}` });
      }
      if (spec.ramDamageBonus) {
        stats.push({
          lbl: 'Dano de Aríete',
          val: `🗡 +${Math.round(spec.ramDamageBonus * 100)}%`,
          highlight: true,
        });
      }
      if (spec.regenPerSec) {
        stats.push({ lbl: 'Reparo Extra', val: `💚 +${spec.regenPerSec} HP/s`, highlight: true });
      }
    }

    const grantedSkills = [
      ...(spec.skill ? [spec.skill] : []),
      ...(spec.grantedSkills ?? []),
    ];

    const skillsHtml = grantedSkills.length
      ? `
        <div class="diablo-insp-section">
          <div class="diablo-insp-label">Habilidades Concedidas</div>
          <div class="diablo-skill-pills">
            ${grantedSkills
              .map(
                (sk) =>
                  `<span class="diablo-skill-pill">${SKILL_SHORT_BADGES[sk].icon} ${SKILL_SHORT_BADGES[sk].name} <kbd>${SKILL_SHORT_BADGES[sk].key}</kbd></span>`
              )
              .join('')}
          </div>
        </div>
      `
      : '';

    const reqHtml = node.requires.length
      ? `
        <div class="diablo-insp-section">
          <div class="diablo-insp-label">Pré-requisitos na Árvore</div>
          <div class="diablo-req-list">
            ${node.requires
              .map((reqId) => {
                const rSpec = PARTS_CATALOG[reqId];
                const met = st.unlocked.includes(reqId);
                return `<button type="button" class="diablo-req-chip ${met ? 'met' : 'miss'}" data-req="${reqId}">
                  <span>${met ? '✓' : '✗'} ${rSpec.icon} ${rSpec.name}</span>
                </button>`;
              })
              .join('')}
          </div>
        </div>
      `
      : '';

    let costHtml = '';
    if (vState === 'owned') {
      costHtml = `<div class="diablo-owned-ribbon">✦ COMPRADO · NA GARAGEM ✦</div>`;
    } else if (vState === 'researched') {
      costHtml = `
        <div class="diablo-researched-ribbon">✦ LIBERADO PARA COMPRA ✦</div>
        <div class="diablo-cost-panel">
          <div class="diablo-cost-item ok">
            <span>1º Árvore (XP)</span>
            <strong>✓ Liberado</strong>
          </div>
          <div class="diablo-cost-item ${st.gold >= node.unlockGold ? 'ok' : 'miss'}">
            <span>2º Preço na Garagem</span>
            <strong>🪙 ${node.unlockGold}</strong>
          </div>
        </div>
      `;
    } else {
      costHtml = `
        <div class="diablo-cost-panel">
          <div class="diablo-cost-item ${st.xp >= node.unlockXp ? 'ok' : 'miss'}">
            <span>1º Liberar (XP)</span>
            <strong>⭐ ${node.unlockXp} XP</strong>
          </div>
          <div class="diablo-cost-item ${st.gold >= node.unlockGold ? 'ok' : 'miss'}">
            <span>2º Comprar (Gold)</span>
            <strong>🪙 ${node.unlockGold}</strong>
          </div>
        </div>
      `;
    }

    this.inspector.innerHTML = `
      <div class="diablo-insp-header tier-${node.tier}">
        <div class="diablo-insp-tier">TIER ${TIER_ROMAN[node.tier]} · ${TIER_TITLES[node.tier]}</div>
        <div class="diablo-insp-title-row">
          <div class="diablo-insp-icon">${spec.icon}</div>
          <div>
            <h3 class="diablo-insp-name">${spec.name}</h3>
            <div class="diablo-insp-cat">${categoryLabel}</div>
          </div>
        </div>
      </div>

      <p class="diablo-insp-desc">${spec.shortDesc}</p>

      <div class="diablo-insp-stats">
        ${stats
          .map(
            (s) => `
          <div class="diablo-stat-row${s.highlight ? ' hi' : ''}">
            <span>${s.lbl}</span>
            <strong>${s.val}</strong>
          </div>
        `
          )
          .join('')}
      </div>

      ${skillsHtml}
      ${reqHtml}

      <div class="diablo-insp-footer">
        ${costHtml}
        <div data-el="actionSlot"></div>
      </div>
    `;

    this.inspector.querySelectorAll<HTMLButtonElement>('[data-req]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const target = chip.dataset.req as PartId | undefined;
        if (target && byId.has(target)) {
          this.selectedPartId = target;
          this.render();
        }
      });
    });

    const actionSlot = this.inspector.querySelector('[data-el="actionSlot"]');
    if (!actionSlot) return;

    if (vState === 'locked' || vState === 'prereq-met' || vState === 'available') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'diablo-action-btn unlock';
      btn.disabled = !researchCheck.ok || st.busy;
      btn.textContent = st.busy
        ? 'Liberando...'
        : researchCheck.ok
          ? `🔬 Liberar p/ Compra (⭐ ${node.unlockXp} XP)`
          : (researchCheck.reason ?? 'Pré-requisitos pendentes');
      btn.addEventListener('click', () => void this.callbacks.onResearch(node.partId));
      actionSlot.appendChild(btn);
    } else if (vState === 'researched') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'diablo-action-btn buy';
      btn.disabled = !buyCheck.ok || st.busy;
      btn.textContent = st.busy
        ? 'Comprando...'
        : buyCheck.ok
          ? isHullUp
            ? `⬆ Evoluir p/ Casco ${spec.isHullUpgrade} · 🪙 ${node.unlockGold}`
            : isCrew
              ? `👥 Recrutar Tripulação · 🪙 ${node.unlockGold}`
              : `🛒 Comprar & Equipar · 🪙 ${node.unlockGold}`
          : (buyCheck.reason ?? 'Gold insuficiente');
      btn.addEventListener('click', () => void this.callbacks.onBuy(node.partId));
      actionSlot.appendChild(btn);
    } else if (isHullUp) {
      const note = document.createElement('div');
      note.className = 'diablo-passive-note';
      note.textContent = `Evolução permanente concluída! Seu navio já opera com Casco Classe ${spec.isHullUpgrade}.`;
      actionSlot.appendChild(note);
    } else if (!isCrew) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'diablo-action-btn equip';
      btn.textContent = '🔧 Equipar na Garagem';
      btn.addEventListener('click', () => {
        this.close();
        this.callbacks.onEquipPart(node.partId);
      });
      actionSlot.appendChild(btn);
    } else {
      const note = document.createElement('div');
      note.className = 'diablo-passive-note';
      note.textContent = 'Tripulação recrutada! Ativa automaticamente em batalha conforme o limite do seu Leme.';
      actionSlot.appendChild(note);
    }
  }
}
