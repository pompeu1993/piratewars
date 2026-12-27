import type { FactionId } from '../config/factions';
import type { DutchmanPhase } from '../simulation/ShipEntity';

export interface SeaRoomInfo {
  id: string;
  name: string;
  region: string;
  world_seed: number;
  max_players: number;
  target_bots: number;
  tick_rate_hz: number;
}

export const GLOBAL_ROOM_ID = 'global-1';

export const DEFAULT_SEA_ROOMS: SeaRoomInfo[] = [
  {
    id: GLOBAL_ROOM_ID,
    name: 'Servidor Global',
    region: 'us-east-2',
    world_seed: 4219,
    max_players: 40,
    target_bots: 10,
    tick_rate_hz: 12,
  },
];

// Ultra-compact 1-char Realtime Broadcast event keys (minimizes Phoenix binary header bytes!)
export const NET_EVENTS = {
  PLAYER_STATE: 's', // 36-byte quantized binary ArrayBuffer
  BOT_BATCH: 'b', // 8 + 24*N bytes quantized binary ArrayBuffer (Host -> Peers)
  COMBAT_ACTION: 'c', // 32-byte quantized binary ArrayBuffer (fire, hit, skill, sunk, ping/pong)
  HELLO: 'h', // Lightweight JSON captain identity handshake (backs up Presence for instant discovery!)
  ROUND_STATE: 'r', // Authoritative Last-Ship-Standing round & waiting queue state (Host -> Peers)
  BLOCK_DAMAGE: 'd', // Rare structural block-break visual sync (indices of destroyed blocks)
} as const;

export type RoundPhase = 'countdown' | 'active' | 'ended';

export interface RoundStatePayload {
  roundNumber: number;
  phase: RoundPhase;
  phaseEndsAtMs: number;
  participantSessions: string[];
  eliminatedSessions: string[];
  winnerName: string;
  winnerFaction: FactionId;
  winnerSessionId: string;
  aliveTotal: number;
  waitingCount: number;
}

export interface BlockDamagePayload {
  peerHash: number;
  entityBotId: number;
  deadIndices: number[];
}

export const enum CombatPacketKind {
  CANNON_FIRE = 1,
  DAMAGE_REQ = 2,
  SKILL_CAST = 3,
  SHIP_SUNK = 4,
  PING = 5,
  PONG = 6,
}

export const enum NetSkillId {
  DUTCHMAN = 1,
  BARRELS = 2,
  MORTAR = 3,
  GHOST_MIST = 4,
  GREEK_FIRE = 5,
}

export const PLAYER_STATE_BYTES = 36;
export const BOT_HEADER_BYTES = 8;
export const BOT_ENTRY_BYTES = 24;
export const COMBAT_PACKET_BYTES = 32;

const TWO_PI = Math.PI * 2;
const VEL_SCALE = 250; // ±131 m/s range at 4 mm/s precision
const YAW_SCALE = 10000; // ±3.1416 rad at 0.0001 rad precision
const ANG_VEL_SCALE = 2000; // ±16.3 rad/s precision

function clampInt16(v: number): number {
  const r = Math.round(v);
  return r > 32767 ? 32767 : r < -32768 ? -32768 : r;
}

function clampUint16(v: number): number {
  const r = Math.round(v);
  return r > 65535 ? 65535 : r < 0 ? 0 : r;
}

function normalizeRad(a: number): number {
  if (!Number.isFinite(a)) return 0;
  return ((((a + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
}

/** Fast deterministic 32-bit FNV-1a hash mapping string session IDs into compact uint32 wire IDs */
export function hashSessionId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const u = h >>> 0;
  return u === 0 ? 1 : u;
}

export function encodeDutchmanPhase(phase: DutchmanPhase): number {
  switch (phase) {
    case 'charging':
      return 1;
    case 'submerging':
      return 2;
    case 'dashing':
      return 3;
    case 'emerging':
      return 4;
    default:
      return 0;
  }
}

export function decodeDutchmanPhase(code: number): DutchmanPhase {
  switch (code) {
    case 1:
      return 'charging';
    case 2:
      return 'submerging';
    case 3:
      return 'dashing';
    case 4:
      return 'emerging';
    default:
      return 'none';
  }
}

export interface DecodedPlayerState {
  peerHash: number;
  seq: number;
  sentAtMs: number;
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  angularVel: number;
  hp: number;
  supplies: number;
  kills: number;
  alive: boolean;
  aimSide: -1 | 1;
  isReloading: boolean;
  isGhostMist: boolean;
  isGreekBurning: boolean;
  dutchmanPhase: DutchmanPhase;
  dutchmanProgress: number;
  dutchmanDirYaw: number;
}

/** Encodes local ship state into a 36-byte fixed binary ArrayBuffer (zero JSON overhead!) */
export function encodePlayerState(input: {
  peerHash: number;
  seq: number;
  sentAtMs: number;
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  angularVel: number;
  hp: number;
  supplies: number;
  kills: number;
  alive: boolean;
  aimSide: -1 | 1;
  isReloading: boolean;
  isGhostMist: boolean;
  isGreekBurning: boolean;
  dutchmanPhase: DutchmanPhase;
  dutchmanProgress: number;
  dutchmanDirYaw: number;
}): ArrayBuffer {
  const buf = new ArrayBuffer(PLAYER_STATE_BYTES);
  const dv = new DataView(buf);

  dv.setUint32(0, input.peerHash >>> 0, true);
  dv.setUint16(4, input.seq & 0xffff, true);
  dv.setUint32(6, input.sentAtMs >>> 0, true);
  dv.setFloat32(10, input.x, true);
  dv.setFloat32(14, input.z, true);
  dv.setInt16(18, clampInt16(input.vx * VEL_SCALE), true);
  dv.setInt16(20, clampInt16(input.vz * VEL_SCALE), true);
  dv.setInt16(22, clampInt16(normalizeRad(input.yaw) * YAW_SCALE), true);
  dv.setInt16(24, clampInt16(input.angularVel * ANG_VEL_SCALE), true);
  dv.setUint16(26, clampUint16(input.hp), true);
  dv.setUint16(28, clampUint16(input.supplies), true);
  dv.setUint16(30, clampUint16(input.kills), true);

  const phaseBits = encodeDutchmanPhase(input.dutchmanPhase) & 0x7;
  const flags =
    (input.alive ? 1 : 0) |
    (input.aimSide > 0 ? 2 : 0) |
    (input.isReloading ? 4 : 0) |
    (input.isGhostMist ? 8 : 0) |
    (input.isGreekBurning ? 16 : 0) |
    (phaseBits << 5);
  dv.setUint8(32, flags);
  dv.setUint8(33, Math.max(0, Math.min(255, Math.round(input.dutchmanProgress * 255))));
  dv.setInt16(34, clampInt16(normalizeRad(input.dutchmanDirYaw) * YAW_SCALE), true);

  return buf;
}

export function decodePlayerState(buf: ArrayBuffer): DecodedPlayerState | null {
  if (buf.byteLength < PLAYER_STATE_BYTES) return null;
  const dv = new DataView(buf);
  const flags = dv.getUint8(32);

  return {
    peerHash: dv.getUint32(0, true),
    seq: dv.getUint16(4, true),
    sentAtMs: dv.getUint32(6, true),
    x: dv.getFloat32(10, true),
    z: dv.getFloat32(14, true),
    vx: dv.getInt16(18, true) / VEL_SCALE,
    vz: dv.getInt16(20, true) / VEL_SCALE,
    yaw: dv.getInt16(22, true) / YAW_SCALE,
    angularVel: dv.getInt16(24, true) / ANG_VEL_SCALE,
    hp: dv.getUint16(26, true),
    supplies: dv.getUint16(28, true),
    kills: dv.getUint16(30, true),
    alive: (flags & 1) !== 0,
    aimSide: (flags & 2) !== 0 ? 1 : -1,
    isReloading: (flags & 4) !== 0,
    isGhostMist: (flags & 8) !== 0,
    isGreekBurning: (flags & 16) !== 0,
    dutchmanPhase: decodeDutchmanPhase((flags >> 5) & 0x7),
    dutchmanProgress: dv.getUint8(33) / 255,
    dutchmanDirYaw: dv.getInt16(34, true) / YAW_SCALE,
  };
}

export interface BotWireEntry {
  netBotId: number;
  nameIdx: number;
  alive: boolean;
  aimSide: -1 | 1;
  isReloading: boolean;
  isGreekBurning: boolean;
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  hp: number;
  supplies: number;
  kills: number;
}

export interface DecodedBotBatch {
  seq: number;
  sentAtMs: number;
  bots: BotWireEntry[];
}

/** Packs ALL room bots into a single compact binary frame (8 + 24*N bytes) to save Realtime msg/s quota! */
export function encodeBotBatch(seq: number, sentAtMs: number, bots: readonly BotWireEntry[]): ArrayBuffer {
  const count = Math.min(24, bots.length);
  const buf = new ArrayBuffer(BOT_HEADER_BYTES + count * BOT_ENTRY_BYTES);
  const dv = new DataView(buf);

  dv.setUint16(0, seq & 0xffff, true);
  dv.setUint8(2, count);
  dv.setUint8(3, 0);
  dv.setUint32(4, sentAtMs >>> 0, true);

  for (let i = 0; i < count; i++) {
    const b = bots[i];
    const off = BOT_HEADER_BYTES + i * BOT_ENTRY_BYTES;
    const flags =
      (b.alive ? 1 : 0) |
      (b.aimSide > 0 ? 2 : 0) |
      (b.isReloading ? 4 : 0) |
      (b.isGreekBurning ? 8 : 0);
    dv.setUint16(off, clampUint16(b.netBotId), true);
    dv.setUint8(off + 2, b.nameIdx & 0xff);
    dv.setUint8(off + 3, flags);
    dv.setFloat32(off + 4, b.x, true);
    dv.setFloat32(off + 8, b.z, true);
    dv.setInt16(off + 12, clampInt16(b.vx * VEL_SCALE), true);
    dv.setInt16(off + 14, clampInt16(b.vz * VEL_SCALE), true);
    dv.setInt16(off + 16, clampInt16(normalizeRad(b.yaw) * YAW_SCALE), true);
    dv.setUint16(off + 18, clampUint16(b.hp), true);
    dv.setUint16(off + 20, clampUint16(b.supplies), true);
    dv.setUint16(off + 22, clampUint16(b.kills), true);
  }

  return buf;
}

export function decodeBotBatch(buf: ArrayBuffer): DecodedBotBatch | null {
  if (buf.byteLength < BOT_HEADER_BYTES) return null;
  const dv = new DataView(buf);
  const seq = dv.getUint16(0, true);
  const count = dv.getUint8(2);
  const sentAtMs = dv.getUint32(4, true);

  const maxFit = Math.floor((buf.byteLength - BOT_HEADER_BYTES) / BOT_ENTRY_BYTES);
  const safeCount = Math.min(count, maxFit);
  const bots: BotWireEntry[] = new Array(safeCount);

  for (let i = 0; i < safeCount; i++) {
    const off = BOT_HEADER_BYTES + i * BOT_ENTRY_BYTES;
    const flags = dv.getUint8(off + 3);
    bots[i] = {
      netBotId: dv.getUint16(off, true),
      nameIdx: dv.getUint8(off + 2),
      alive: (flags & 1) !== 0,
      aimSide: (flags & 2) !== 0 ? 1 : -1,
      isReloading: (flags & 4) !== 0,
      isGreekBurning: (flags & 8) !== 0,
      x: dv.getFloat32(off + 4, true),
      z: dv.getFloat32(off + 8, true),
      vx: dv.getInt16(off + 12, true) / VEL_SCALE,
      vz: dv.getInt16(off + 14, true) / VEL_SCALE,
      yaw: dv.getInt16(off + 16, true) / YAW_SCALE,
      hp: dv.getUint16(off + 18, true),
      supplies: dv.getUint16(off + 20, true),
      kills: dv.getUint16(off + 22, true),
    };
  }

  return { seq, sentAtMs, bots };
}

export interface CombatPacket {
  kind: CombatPacketKind;
  subKind: number; // side (+1/-1 encoded as 1/0), skillId, or damage source
  actorHash: number;
  targetHash: number;
  entityBotId: number; // >0 when targeting or fired by a synced bot
  valueA: number; // damage, barrels, suppliesDropped, etc.
  x: number;
  z: number;
  a1: number; // yaw / vx / pingTimeHi
  a2: number; // level / vz / pingTimeLo
}

/** 32-byte fixed binary combat/skill/ping packet */
export function encodeCombatPacket(p: CombatPacket): ArrayBuffer {
  const buf = new ArrayBuffer(COMBAT_PACKET_BYTES);
  const dv = new DataView(buf);
  dv.setUint8(0, p.kind & 0xff);
  dv.setUint8(1, p.subKind & 0xff);
  dv.setUint16(2, clampUint16(p.entityBotId), true);
  dv.setUint32(4, p.actorHash >>> 0, true);
  dv.setUint32(8, p.targetHash >>> 0, true);
  dv.setUint32(12, p.valueA >>> 0, true);
  dv.setFloat32(16, p.x, true);
  dv.setFloat32(20, p.z, true);
  dv.setFloat32(24, p.a1, true);
  dv.setFloat32(28, p.a2, true);
  return buf;
}

export function decodeCombatPacket(buf: ArrayBuffer): CombatPacket | null {
  if (buf.byteLength < COMBAT_PACKET_BYTES) return null;
  const dv = new DataView(buf);
  return {
    kind: dv.getUint8(0) as CombatPacketKind,
    subKind: dv.getUint8(1),
    entityBotId: dv.getUint16(2, true),
    actorHash: dv.getUint32(4, true),
    targetHash: dv.getUint32(8, true),
    valueA: dv.getUint32(12, true),
    x: dv.getFloat32(16, true),
    z: dv.getFloat32(20, true),
    a1: dv.getFloat32(24, true),
    a2: dv.getFloat32(28, true),
  };
}

/** Safely extracts an ArrayBuffer from Supabase Realtime v2 broadcast payload */
export function extractArrayBuffer(msg: unknown): ArrayBuffer | null {
  if (!msg || typeof msg !== 'object') return null;
  const raw = (msg as { payload?: unknown }).payload;
  if (raw instanceof ArrayBuffer) return raw;
  if (ArrayBuffer.isView(raw)) {
    return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
  }
  return null;
}
