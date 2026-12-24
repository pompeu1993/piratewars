export type CrewStyleId = 'classic' | 'corsair' | 'navy' | 'spectral';

export interface ShipStyle {
  hullTint: string;
  sailColor: string;
  sailStripe: string;
  trimColor: string;
  crewStyle: CrewStyleId;
}

export const HULL_TINT_OPTIONS: Array<{ name: string; color: string; preview: string }> = [
  { name: 'Carvalho', color: '#ffffff', preview: '#a8764b' },
  { name: 'Pérola Negra', color: '#6b7280', preview: '#2f3540' },
  { name: 'Mogno Real', color: '#d88c6c', preview: '#8c3f2b' },
  { name: 'Ouro Solar', color: '#f5d48c', preview: '#c9973e' },
  { name: 'Marinha', color: '#8ca8cf', preview: '#3a5882' },
  { name: 'Espectral', color: '#7de3d8', preview: '#2d8a86' },
];

export const SAIL_COLOR_OPTIONS: Array<{ name: string; color: string }> = [
  { name: 'Linho', color: '#f3e9d4' },
  { name: 'Negras', color: '#242933' },
  { name: 'Carmesim', color: '#8f1d24' },
  { name: 'Branco Real', color: '#f8fafc' },
  { name: 'Esmeralda', color: '#145a3d' },
  { name: 'Espectral', color: '#b2f5ea' },
];

export const SAIL_STRIPE_OPTIONS: Array<{ name: string; color: string }> = [
  { name: 'Carmesim', color: '#b91c1c' },
  { name: 'Ouro', color: '#e0a422' },
  { name: 'Obsidiana', color: '#181c24' },
  { name: 'Cobalto', color: '#1d4ed8' },
  { name: 'Turquesa', color: '#0d9488' },
  { name: 'Púrpura', color: '#7e22ce' },
];

export const TRIM_COLOR_OPTIONS: Array<{ name: string; color: string }> = [
  { name: 'Ouro', color: '#ffd54f' },
  { name: 'Prata', color: '#e2e8f0' },
  { name: 'Bronze', color: '#d97706' },
  { name: 'Jade', color: '#34d399' },
  { name: 'Rubi', color: '#f87171' },
];

export const CREW_STYLE_OPTIONS: Array<{ id: CrewStyleId; name: string }> = [
  { id: 'classic', name: 'Bandeira' },
  { id: 'corsair', name: 'Corsários' },
  { id: 'navy', name: 'Marinha' },
  { id: 'spectral', name: 'Espectros' },
];

export const DEFAULT_SHIP_STYLE: ShipStyle = {
  hullTint: '#ffffff',
  sailColor: '#f3e9d4',
  sailStripe: '#b91c1c',
  trimColor: '#ffd54f',
  crewStyle: 'classic',
};

const VALID_CREW_STYLES: CrewStyleId[] = ['classic', 'corsair', 'navy', 'spectral'];
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function sanitizeShipStyle(raw: unknown): ShipStyle {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SHIP_STYLE };
  const o = raw as Record<string, unknown>;
  return {
    hullTint: typeof o.hullTint === 'string' && HEX_RE.test(o.hullTint) ? o.hullTint : DEFAULT_SHIP_STYLE.hullTint,
    sailColor: typeof o.sailColor === 'string' && HEX_RE.test(o.sailColor) ? o.sailColor : DEFAULT_SHIP_STYLE.sailColor,
    sailStripe: typeof o.sailStripe === 'string' && HEX_RE.test(o.sailStripe) ? o.sailStripe : DEFAULT_SHIP_STYLE.sailStripe,
    trimColor: typeof o.trimColor === 'string' && HEX_RE.test(o.trimColor) ? o.trimColor : DEFAULT_SHIP_STYLE.trimColor,
    crewStyle: VALID_CREW_STYLES.includes(o.crewStyle as CrewStyleId)
      ? (o.crewStyle as CrewStyleId)
      : DEFAULT_SHIP_STYLE.crewStyle,
  };
}

export function createRandomShipStyle(): ShipStyle {
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)];
  return {
    hullTint: pick(HULL_TINT_OPTIONS).color,
    sailColor: pick(SAIL_COLOR_OPTIONS).color,
    sailStripe: pick(SAIL_STRIPE_OPTIONS).color,
    trimColor: pick(TRIM_COLOR_OPTIONS).color,
    crewStyle: pick(CREW_STYLE_OPTIONS).id,
  };
}

export function shipStyleSignature(style: ShipStyle): string {
  return `${style.hullTint}|${style.sailColor}|${style.sailStripe}|${style.trimColor}|${style.crewStyle}`;
}
