export type FlagPattern = 'solid' | 'horizontal' | 'vertical' | 'diagonal' | 'cross';
export type FlagEmblem = 'skull' | 'anchor' | 'star' | 'diamond' | 'swords' | 'crown';

export interface ShipFlag {
  bg: string;
  secondary: string;
  emblemColor: string;
  pattern: FlagPattern;
  emblem: FlagEmblem;
}

export const FLAG_PALETTES: Array<{ name: string; bg: string; secondary: string; emblemColor: string }> = [
  { name: 'Marinha Dourada', bg: '#0f2b3c', secondary: '#1b5e7a', emblemColor: '#ffd54f' },
  { name: 'Jolly Roger', bg: '#1e2226', secondary: '#495057', emblemColor: '#f8f9fa' },
  { name: 'Maré Carmesim', bg: '#7f1d1d', secondary: '#b91c1c', emblemColor: '#fef08a' },
  { name: 'Esmeralda', bg: '#14532d', secondary: '#15803d', emblemColor: '#fde68a' },
  { name: 'Púrpura Real', bg: '#3b0764', secondary: '#7e22ce', emblemColor: '#f5d0fe' },
  { name: 'Fogo Corsário', bg: '#7c2d12', secondary: '#c2410c', emblemColor: '#ffedd5' },
  { name: 'Abismo Turquesa', bg: '#134e4a', secondary: '#0f766e', emblemColor: '#ccfbf1' },
  { name: 'Cobalto Real', bg: '#1e3a8a', secondary: '#2563eb', emblemColor: '#dbeafe' },
  { name: 'Rubi & Ouro', bg: '#4c1d95', secondary: '#be185d', emblemColor: '#fde047' },
  { name: 'Corsário Oliva', bg: '#365314', secondary: '#65a30d', emblemColor: '#ecfccb' },
  { name: 'Âmbar Rum', bg: '#451a03', secondary: '#b45309', emblemColor: '#fef3c7' },
  { name: 'Tempestade', bg: '#312e81', secondary: '#0ea5e9', emblemColor: '#e0f2fe' },
];

export const FLAG_PATTERNS: FlagPattern[] = ['solid', 'horizontal', 'vertical', 'diagonal', 'cross'];
export const FLAG_EMBLEMS: FlagEmblem[] = ['crown', 'skull', 'swords', 'anchor', 'star', 'diamond'];

const PALETTES = FLAG_PALETTES;
const PATTERNS = FLAG_PATTERNS;
const EMBLEMS = FLAG_EMBLEMS;

export const DEFAULT_PLAYER_FLAG: ShipFlag = {
  bg: '#0f2b3c',
  secondary: '#1b5e7a',
  emblemColor: '#ffd54f',
  pattern: 'diagonal',
  emblem: 'crown',
};

export function createRandomPlayerFlag(): ShipFlag {
  const palette = FLAG_PALETTES[Math.floor(Math.random() * FLAG_PALETTES.length)];
  const pattern = FLAG_PATTERNS[Math.floor(Math.random() * FLAG_PATTERNS.length)];
  const emblem = FLAG_EMBLEMS[Math.floor(Math.random() * FLAG_EMBLEMS.length)];
  return {
    bg: palette.bg,
    secondary: palette.secondary,
    emblemColor: palette.emblemColor,
    pattern,
    emblem,
  };
}

export function sanitizeShipFlag(raw: unknown): ShipFlag {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PLAYER_FLAG };
  const obj = raw as Record<string, unknown>;
  const hexRe = /^#[0-9a-fA-F]{6}$/;
  const bg = typeof obj.bg === 'string' && hexRe.test(obj.bg) ? obj.bg : DEFAULT_PLAYER_FLAG.bg;
  const secondary =
    typeof obj.secondary === 'string' && hexRe.test(obj.secondary)
      ? obj.secondary
      : DEFAULT_PLAYER_FLAG.secondary;
  const emblemColor =
    typeof obj.emblemColor === 'string' && hexRe.test(obj.emblemColor)
      ? obj.emblemColor
      : DEFAULT_PLAYER_FLAG.emblemColor;
  const pattern = FLAG_PATTERNS.includes(obj.pattern as FlagPattern)
    ? (obj.pattern as FlagPattern)
    : DEFAULT_PLAYER_FLAG.pattern;
  const emblem = FLAG_EMBLEMS.includes(obj.emblem as FlagEmblem)
    ? (obj.emblem as FlagEmblem)
    : DEFAULT_PLAYER_FLAG.emblem;
  return { bg, secondary, emblemColor, pattern, emblem };
}

export function createShipFlag(shipId: number, isPlayer: boolean): ShipFlag {
  if (isPlayer) {
    return {
      bg: '#0f2b3c',
      secondary: '#1b5e7a',
      emblemColor: '#ffd54f',
      pattern: 'diagonal',
      emblem: 'crown',
    };
  }
  const p = PALETTES[1 + ((shipId * 7) % (PALETTES.length - 1))];
  return {
    bg: p.bg,
    secondary: p.secondary,
    emblemColor: p.emblemColor,
    pattern: PATTERNS[(shipId * 3) % PATTERNS.length],
    emblem: EMBLEMS[(shipId * 5) % EMBLEMS.length],
  };
}

/** Draw a crisp custom pirate flag onto a 2D canvas at (x, y, w, h) */
export function drawFlagOnCanvas(
  ctx: CanvasRenderingContext2D,
  flag: ShipFlag,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  ctx.save();

  // Slight swallowtail pirate pennant clip
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w * 0.86, y + h * 0.5);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.clip();

  // Background fill
  ctx.fillStyle = flag.bg;
  ctx.fillRect(x, y, w, h);

  // Pattern layer
  ctx.fillStyle = flag.secondary;
  if (flag.pattern === 'horizontal') {
    ctx.fillRect(x, y + h * 0.34, w, h * 0.32);
  } else if (flag.pattern === 'vertical') {
    ctx.fillRect(x + w * 0.3, y, w * 0.32, h);
  } else if (flag.pattern === 'diagonal') {
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    ctx.lineTo(x + w * 0.38, y + h);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w * 0.62, y);
    ctx.closePath();
    ctx.fill();
  } else if (flag.pattern === 'cross') {
    ctx.fillRect(x, y + h * 0.39, w, h * 0.22);
    ctx.fillRect(x + w * 0.35, y, w * 0.18, h);
  }

  // Emblem centered slightly left of swallowtail notch
  const cx = x + w * 0.44;
  const cy = y + h * 0.5;
  const r = Math.min(w, h) * 0.26;
  ctx.fillStyle = flag.emblemColor;
  ctx.strokeStyle = flag.emblemColor;
  ctx.lineWidth = Math.max(1.5, h * 0.08);
  ctx.lineCap = 'round';

  if (flag.emblem === 'skull') {
    ctx.beginPath();
    ctx.arc(cx, cy - r * 0.12, r * 0.78, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(cx - r * 0.42, cy + r * 0.25, r * 0.84, r * 0.45);
    ctx.fillStyle = flag.bg;
    ctx.beginPath();
    ctx.arc(cx - r * 0.28, cy - r * 0.12, r * 0.18, 0, Math.PI * 2);
    ctx.arc(cx + r * 0.28, cy - r * 0.12, r * 0.18, 0, Math.PI * 2);
    ctx.fill();
  } else if (flag.emblem === 'star') {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rad = i % 2 === 0 ? r : r * 0.44;
      const px = cx + Math.cos(a) * rad;
      const py = cy + Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  } else if (flag.emblem === 'diamond') {
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r * 0.8, cy);
    ctx.lineTo(cx, cy + r);
    ctx.lineTo(cx - r * 0.8, cy);
    ctx.closePath();
    ctx.fill();
  } else if (flag.emblem === 'crown') {
    ctx.beginPath();
    ctx.moveTo(cx - r, cy + r * 0.65);
    ctx.lineTo(cx - r * 0.9, cy - r * 0.45);
    ctx.lineTo(cx - r * 0.35, cy + r * 0.05);
    ctx.lineTo(cx, cy - r * 0.72);
    ctx.lineTo(cx + r * 0.35, cy + r * 0.05);
    ctx.lineTo(cx + r * 0.9, cy - r * 0.45);
    ctx.lineTo(cx + r, cy + r * 0.65);
    ctx.closePath();
    ctx.fill();
  } else if (flag.emblem === 'swords') {
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.85, cy - r * 0.85);
    ctx.lineTo(cx + r * 0.85, cy + r * 0.85);
    ctx.moveTo(cx + r * 0.85, cy - r * 0.85);
    ctx.lineTo(cx - r * 0.85, cy + r * 0.85);
    ctx.stroke();
  } else {
    // Anchor
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.85);
    ctx.lineTo(cx, cy + r * 0.8);
    ctx.moveTo(cx - r * 0.55, cy - r * 0.3);
    ctx.lineTo(cx + r * 0.55, cy - r * 0.3);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.15, r * 0.68, 0.18 * Math.PI, 0.82 * Math.PI);
    ctx.stroke();
  }

  ctx.restore();

  // Subtle pole & crisp outline
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = Math.max(1, h * 0.05);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w * 0.86, y + h * 0.5);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

let svgClipSeq = 1;

/** Tiny inline SVG matching the ship's custom flag for the real-time ranking list */
export function renderFlagSvg(flag: ShipFlag): string {
  const clipId = `fc_${svgClipSeq++}`;
  let pat = '';
  if (flag.pattern === 'horizontal') {
    pat = `<rect x="0" y="4.5" width="18" height="4" fill="${flag.secondary}" />`;
  } else if (flag.pattern === 'vertical') {
    pat = `<rect x="5" y="0" width="5.5" height="13" fill="${flag.secondary}" />`;
  } else if (flag.pattern === 'diagonal') {
    pat = `<polygon points="0,13 6,13 18,0 12,0" fill="${flag.secondary}" />`;
  } else if (flag.pattern === 'cross') {
    pat = `<rect x="0" y="5" width="18" height="3" fill="${flag.secondary}" /><rect x="6" y="0" width="3" height="13" fill="${flag.secondary}" />`;
  }

  let emb = '';
  if (flag.emblem === 'crown') {
    emb = `<polygon points="4.5,9.5 5,4.5 7,6.8 8.2,3.5 9.4,6.8 11.4,4.5 11.9,9.5" fill="${flag.emblemColor}" />`;
  } else if (flag.emblem === 'diamond') {
    emb = `<polygon points="8,3 11,6.5 8,10 5,6.5" fill="${flag.emblemColor}" />`;
  } else if (flag.emblem === 'swords') {
    emb = `<path d="M5.2,3.6 L10.8,9.4 M10.8,3.6 L5.2,9.4" stroke="${flag.emblemColor}" stroke-width="1.5" stroke-linecap="round" />`;
  } else if (flag.emblem === 'anchor') {
    emb = `<path d="M8,3.2 L8,9.8 M5.8,5.2 L10.2,5.2 M5.4,7.6 Q8,10.4 10.6,7.6" stroke="${flag.emblemColor}" stroke-width="1.3" fill="none" stroke-linecap="round" />`;
  } else if (flag.emblem === 'star') {
    emb = `<polygon points="8,2.8 9.1,5.3 11.8,5.6 9.7,7.4 10.3,10 8,8.6 5.7,10 6.3,7.4 4.2,5.6 6.9,5.3" fill="${flag.emblemColor}" />`;
  } else {
    emb = `<circle cx="8" cy="5.8" r="2.6" fill="${flag.emblemColor}" /><rect x="6.6" y="7.5" width="2.8" height="2" fill="${flag.emblemColor}" />`;
  }

  return (
    `<svg class="rank-flag" viewBox="0 0 18 13" width="18" height="13" aria-hidden="true">` +
      `<defs><clipPath id="${clipId}"><polygon points="0,0 18,0 15.5,6.5 18,13 0,13" /></clipPath></defs>` +
      `<g clip-path="url(#${clipId})">` +
        `<rect x="0" y="0" width="18" height="13" fill="${flag.bg}" />` +
        pat +
        emb +
      `</g>` +
      `<polygon points="0,0 18,0 15.5,6.5 18,13 0,13" fill="none" stroke="rgba(255,255,255,0.35)" stroke-width="0.8" />` +
    `</svg>`
  );
}
