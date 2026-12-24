import type { RealtimeChannel } from '@supabase/supabase-js';
import type { CaptainProfile } from './AuthService';
import { sanitizeShipFlag, type ShipFlag } from './FlagGenerator';
import { EntityInterpolator, isSequenceNewer } from './NetInterpolator';
import { sanitizeShipStyle, type ShipStyle } from './ShipStyle';
import {
  CombatPacketKind,
  decodeBotBatch,
  decodeCombatPacket,
  decodePlayerState,
  DEFAULT_SEA_ROOMS,
  encodeBotBatch,
  encodeCombatPacket,
  encodePlayerState,
  extractArrayBuffer,
  hashSessionId,
  NET_EVENTS,
  type BotWireEntry,
  type CombatPacket,
  type DecodedPlayerState,
  type NetSkillId,
  type SeaRoomInfo,
} from './NetProtocol';
import { getLastRealtimeRttMs, onRealtimeHeartbeat, supabase } from './SupabaseClient';
import { BOT_NAMES, DUTCHMAN_CONFIG, ShipEntity } from '../simulation/ShipEntity';

export interface PeerPresenceMeta {
  sessionId: string;
  peerHash: number;
  userId: string;
  captainName: string;
  flag: ShipFlag;
  shipStyle: ShipStyle;
  joinedAt: number;
}

export interface NetworkHudStatus {
  connected: boolean;
  reconnecting: boolean;
  roomId: string;
  roomName: string;
  onlineCount: number;
  rttMs: number;
  isHost: boolean;
  sendHz: number;
}

export interface MultiplayerCallbacks {
  onRemoteCannonFire: (packet: CombatPacket) => void;
  onRemoteDamageReq: (packet: CombatPacket) => void;
  onRemoteSkillCast: (packet: CombatPacket) => void;
  onRemoteShipSunk: (packet: CombatPacket) => void;
  onPeerJoined?: (peer: PeerPresenceMeta) => void;
  onPeerLeft?: (peer: PeerPresenceMeta) => void;
  onHostChanged?: (isHost: boolean) => void;
}

interface RemotePeerState {
  meta: PeerPresenceMeta;
  ship: ShipEntity | null;
  interpolator: EntityInterpolator;
  lastPacketAtMs: number;
}

interface RemoteBotState {
  netBotId: number;
  nameIdx: number;
  ship: ShipEntity;
  interpolator: EntityInterpolator;
  lastSeenAtMs: number;
}

// Shared UTC epoch for deterministic ocean waves across all players (zero wave bandwidth!)
// Period of 600s matches exact harmonic wave frequencies in OceanWaveField.ts so wrap is 100% seamless
// and WebGL float32/mediump shaders NEVER suffer precision overflow!
const GLOBAL_WAVE_EPOCH_MS = 1767225600000; // 2026-01-01T00:00:00Z
const GLOBAL_WAVE_PERIOD_SEC = 600;
const REMOTE_INTEREST_RADIUS = 280;

function generateSessionId(userId: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${userId.slice(0, 8)}_${rand}`;
}

export class MultiplayerManager {
  public readonly sessionId: string;
  public readonly peerHash: number;

  private channel: RealtimeChannel | null = null;
  private rooms: SeaRoomInfo[] = [...DEFAULT_SEA_ROOMS];
  private currentRoom: SeaRoomInfo = DEFAULT_SEA_ROOMS[0];
  private connected = false;
  private reconnecting = false;
  private isHostFlag = true;
  private lastRoomJoinedAtMs = 0;

  private peersBySession = new Map<string, RemotePeerState>();
  private peersByHash = new Map<number, RemotePeerState>();
  private remoteBots = new Map<number, RemoteBotState>();

  // Adaptive rate-limiting & delta-compression state
  private playerSeq = 0;
  private botSeq = 0;
  private lastBotSeqReceived = -1;
  private playerSendAccum = 0;
  private botSendAccum = 0;
  private pingAccum = 0;
  private currentSendHz = 12;

  // Previous transmitted state for delta/dead-reckoning suppression
  private lastSentX = 0;
  private lastSentZ = 0;
  private lastSentVx = 0;
  private lastSentVz = 0;
  private lastSentYaw = 0;
  private lastSentHp = -1;
  private lastSentSupplies = -1;
  private lastSentAlive = true;
  private lastSentPhase = 'none';
  private lastSentGhost = false;
  private lastSentMs = 0;

  // Live latency telemetry (blends Realtime server heartbeat + peer ping/pong)
  private smoothedRttMs = 0;
  private unsubHeartbeat: (() => void) | null = null;
  // Sub-millisecond monotonic anchor to UTC so high-refresh displays (120/144Hz) glide with zero stutter
  private readonly utcOriginOffsetMs = Date.now() - performance.now();

  constructor(private callbacks: MultiplayerCallbacks) {
    this.sessionId = `anon_${Math.random().toString(36).slice(2, 10)}`;
    this.peerHash = hashSessionId(this.sessionId);
    this.unsubHeartbeat = onRealtimeHeartbeat((rttMs, status) => {
      if (status === 'ok' && rttMs > 0) {
        this.recordRttSample(rttMs);
      }
    });
  }

  /** Synchronized global wave clock in [0, 600) so every player rides the exact same Gerstner swells with full float32 precision */
  getSyncedWaveTime(): number {
    const utcSec = (this.utcOriginOffsetMs + performance.now() - GLOBAL_WAVE_EPOCH_MS) * 0.001;
    return ((utcSec % GLOBAL_WAVE_PERIOD_SEC) + GLOBAL_WAVE_PERIOD_SEC) % GLOBAL_WAVE_PERIOD_SEC;
  }

  get isHost(): boolean {
    return this.isHostFlag;
  }

  get isConnected(): boolean {
    return this.connected;
  }

  get activeRoom(): SeaRoomInfo {
    return this.currentRoom;
  }

  get availableRooms(): readonly SeaRoomInfo[] {
    return this.rooms;
  }

  get onlinePlayerCount(): number {
    return 1 + this.peersBySession.size;
  }

  get rttMs(): number {
    return this.smoothedRttMs > 0 ? Math.round(this.smoothedRttMs) : getLastRealtimeRttMs();
  }

  get localSessionId(): string {
    return this.activeSessionId;
  }

  get localPeerHash(): number {
    return this.activePeerHash;
  }

  private activeSessionId = '';
  private activePeerHash = 0;

  getHudStatus(): NetworkHudStatus {
    return {
      connected: this.connected,
      reconnecting: this.reconnecting,
      roomId: this.currentRoom.id,
      roomName: this.currentRoom.name,
      onlineCount: this.onlinePlayerCount,
      rttMs: this.rttMs,
      isHost: this.isHostFlag,
      sendHz: this.currentSendHz,
    };
  }

  /** Fetches active multiplayer sea shards from Supabase public.sea_rooms */
  async fetchRooms(): Promise<SeaRoomInfo[]> {
    if (!supabase) return this.rooms;
    try {
      const { data, error } = await supabase
        .from('sea_rooms')
        .select('id, name, region, world_seed, max_players, target_bots, tick_rate_hz')
        .eq('is_active', true)
        .order('id', { ascending: true });

      if (!error && Array.isArray(data) && data.length > 0) {
        this.rooms = data as SeaRoomInfo[];
        const match = this.rooms.find((r) => r.id === this.currentRoom.id);
        if (match) this.currentRoom = match;
      }
    } catch {
      // Fallback to default room list
    }
    return this.rooms;
  }

  /** Joins a private RLS-protected Supabase Realtime sea channel (`sea:<roomId>`) */
  async joinRoom(roomId: string, profile: CaptainProfile, ships: ShipEntity[]): Promise<SeaRoomInfo> {
    await this.leaveRoom(ships);

    const found = this.rooms.find((r) => r.id === roomId) ?? this.rooms[0] ?? DEFAULT_SEA_ROOMS[0];
    this.currentRoom = found;
    this.activeSessionId = generateSessionId(profile.id);
    this.activePeerHash = hashSessionId(this.activeSessionId);
    this.lastRoomJoinedAtMs = Date.now();
    this.playerSeq = 0;
    this.botSeq = 0;
    this.lastBotSeqReceived = -1;
    this.lastSentHp = -1;
    this.isHostFlag = true;

    if (!supabase) {
      this.connected = false;
      return this.currentRoom;
    }

    // Ensure Realtime WebSocket holds the authenticated user's JWT for private-channel RLS authorization!
    try {
      const { data } = await supabase.auth.getSession();
      if (data.session?.access_token) {
        await supabase.realtime.setAuth(data.session.access_token);
      } else {
        await supabase.realtime.setAuth();
      }
    } catch {
      // Continue and let client attempt auth
    }

    const topic = `sea:${found.id}`;
    const ch = supabase.channel(topic, {
      config: {
        private: true,
        broadcast: {
          self: false, // Never echo our own packets back (halves bandwidth & Realtime billing!)
          ack: false, // Fire-and-forget UDP-like latency over WebSocket (zero ack stall!)
        },
        presence: {
          key: this.activeSessionId,
          enabled: true,
        },
      },
    });

    // 1. Presence sync: discovers online captains, flags, and elects deterministic Sea Host
    ch.on('presence', { event: 'sync' }, () => {
      this.handlePresenceSync(ch, ships);
    });

    // 2. Binary 36-byte remote player state snapshots
    ch.on('broadcast', { event: NET_EVENTS.PLAYER_STATE }, (msg) => {
      const buf = extractArrayBuffer(msg);
      if (!buf) return;
      const decoded = decodePlayerState(buf);
      if (!decoded || decoded.peerHash === this.activePeerHash) return;
      this.handleRemotePlayerState(decoded, ships);
    });

    // 3. Binary batched bot fleet updates from Sea Host
    ch.on('broadcast', { event: NET_EVENTS.BOT_BATCH }, (msg) => {
      if (this.isHostFlag) return; // Host is authoritative for bots
      const buf = extractArrayBuffer(msg);
      if (!buf) return;
      const batch = decodeBotBatch(buf);
      if (!batch) return;
      if (this.lastBotSeqReceived !== -1 && !isSequenceNewer(batch.seq, this.lastBotSeqReceived)) {
        return;
      }
      this.lastBotSeqReceived = batch.seq;
      this.handleRemoteBotBatch(batch.bots, ships);
    });

    // 4. Binary 32-byte instant combat / skill / ping packets
    ch.on('broadcast', { event: NET_EVENTS.COMBAT_ACTION }, (msg) => {
      const buf = extractArrayBuffer(msg);
      if (!buf) return;
      const pkt = decodeCombatPacket(buf);
      if (!pkt || pkt.actorHash === this.activePeerHash) return;

      if (pkt.kind === CombatPacketKind.PING) {
        // Reply immediately to the lowest-latency ping probe so peers get live RTT!
        if (pkt.targetHash === 0 || pkt.targetHash === this.activePeerHash) {
          this.sendCombatPacket({
            kind: CombatPacketKind.PONG,
            subKind: 0,
            actorHash: this.activePeerHash,
            targetHash: pkt.actorHash,
            entityBotId: 0,
            valueA: pkt.valueA,
            x: 0,
            z: 0,
            a1: pkt.a1,
            a2: 0,
          });
        }
        return;
      }

      if (pkt.kind === CombatPacketKind.PONG) {
        if (pkt.targetHash === this.activePeerHash) {
          const rtt = performance.now() - pkt.a1;
          if (rtt > 1 && rtt < 2500) {
            this.recordRttSample(rtt);
          }
        }
        return;
      }

      if (pkt.kind === CombatPacketKind.CANNON_FIRE) {
        this.callbacks.onRemoteCannonFire(pkt);
      } else if (pkt.kind === CombatPacketKind.DAMAGE_REQ) {
        this.callbacks.onRemoteDamageReq(pkt);
      } else if (pkt.kind === CombatPacketKind.SKILL_CAST) {
        this.callbacks.onRemoteSkillCast(pkt);
      } else if (pkt.kind === CombatPacketKind.SHIP_SUNK) {
        this.callbacks.onRemoteShipSunk(pkt);
      }
    });

    this.channel = ch;
    this.reconnecting = true;

    ch.subscribe(async (status) => {
      if (this.channel !== ch) return;
      if (status === 'SUBSCRIBED') {
        this.connected = true;
        this.reconnecting = false;
        // Track lightweight static identity ONCE on join (never track per frame — keeps Presence quota tiny!)
        await ch.track({
          userId: profile.id,
          captainName: profile.captain_name,
          flag: profile.flag_config,
          shipStyle: profile.ship_config,
          joinedAt: this.lastRoomJoinedAtMs,
        });
        // Send an immediate ping probe if peers are present
        this.pingAccum = 0.4;
      } else if (status === 'TIMED_OUT' || status === 'CHANNEL_ERROR' || status === 'CLOSED') {
        this.connected = false;
        this.reconnecting = status !== 'CLOSED';
      }
    });

    return this.currentRoom;
  }

  async leaveRoom(ships?: ShipEntity[]): Promise<void> {
    this.connected = false;
    this.reconnecting = false;

    if (ships) {
      // Remove all remote human ships from local scene list
      for (let i = ships.length - 1; i >= 0; i--) {
        if (ships[i].isRemotePlayer) {
          ships.splice(i, 1);
        }
      }
    }

    this.peersBySession.clear();
    this.peersByHash.clear();
    this.remoteBots.clear();
    this.isHostFlag = true;

    if (this.channel && supabase) {
      const old = this.channel;
      this.channel = null;
      try {
        await old.untrack();
      } catch {
        // Ignore
      }
      try {
        await supabase.removeChannel(old);
      } catch {
        // Ignore
      }
    }
  }

  dispose(): void {
    this.unsubHeartbeat?.();
    this.unsubHeartbeat = null;
    void this.leaveRoom();
  }

  /** Keeps private Realtime WebSocket authenticated seamlessly across 1-hour JWT rotations */
  async refreshRealtimeAuth(accessToken: string): Promise<void> {
    if (!supabase) return;
    try {
      await supabase.realtime.setAuth(accessToken);
    } catch {
      // Ignore transient network errors during refresh
    }
  }

  private recordRttSample(rttMs: number): void {
    if (this.smoothedRttMs <= 0) {
      this.smoothedRttMs = rttMs;
    } else {
      this.smoothedRttMs = this.smoothedRttMs * 0.72 + rttMs * 0.28;
    }
  }

  private handlePresenceSync(ch: RealtimeChannel, ships: ShipEntity[]): void {
    const rawState = ch.presenceState<{
      userId?: string;
      captainName?: string;
      flag?: unknown;
      shipStyle?: unknown;
      joinedAt?: number;
    }>();

    const activeSessions = new Set<string>();
    const allSessionIds: string[] = [this.activeSessionId];

    for (const [sessionKey, entries] of Object.entries(rawState)) {
      if (!entries || entries.length === 0) continue;
      if (sessionKey === this.activeSessionId) continue;

      activeSessions.add(sessionKey);
      allSessionIds.push(sessionKey);

      if (!this.peersBySession.has(sessionKey)) {
        const entry = entries[0];
        const meta: PeerPresenceMeta = {
          sessionId: sessionKey,
          peerHash: hashSessionId(sessionKey),
          userId: typeof entry.userId === 'string' ? entry.userId : sessionKey,
          captainName:
            typeof entry.captainName === 'string' && entry.captainName.trim().length > 0
              ? entry.captainName.trim().slice(0, 24)
              : 'Capitão',
          flag: sanitizeShipFlag(entry.flag),
          shipStyle: sanitizeShipStyle(entry.shipStyle),
          joinedAt: typeof entry.joinedAt === 'number' ? entry.joinedAt : Date.now(),
        };

        const peerState: RemotePeerState = {
          meta,
          ship: null,
          interpolator: new EntityInterpolator(),
          lastPacketAtMs: performance.now(),
        };
        this.peersBySession.set(sessionKey, peerState);
        this.peersByHash.set(meta.peerHash, peerState);
        this.callbacks.onPeerJoined?.(meta);
        // Immediately flush our own position so the newly joined player sees us on frame 1!
        this.lastSentHp = -1;
      }
    }

    // Remove disconnected peers cleanly
    for (const [sessionKey, peer] of this.peersBySession) {
      if (!activeSessions.has(sessionKey)) {
        if (peer.ship) {
          const idx = ships.indexOf(peer.ship);
          if (idx !== -1) ships.splice(idx, 1);
        }
        this.peersBySession.delete(sessionKey);
        this.peersByHash.delete(peer.meta.peerHash);
        this.callbacks.onPeerLeft?.(peer.meta);
      }
    }

    // Deterministic Sea Host election: lexicographically smallest active sessionId owns the AI bots!
    allSessionIds.sort();
    const shouldBeHost = allSessionIds[0] === this.activeSessionId;
    if (shouldBeHost !== this.isHostFlag) {
      this.isHostFlag = shouldBeHost;
      if (shouldBeHost) {
        // Seamless host migration: take ownership of all existing bots right where they are!
        for (const s of ships) {
          if (!s.isPlayer && !s.isRemotePlayer) {
            s.isRemoteControlled = false;
          }
        }
        this.remoteBots.clear();
      } else {
        // Yield bot authority to the elected Host; remove local unsynced bots so Host's authoritative fleet takes over cleanly
        for (let i = ships.length - 1; i >= 0; i--) {
          if (!ships[i].isPlayer && !ships[i].isRemotePlayer) {
            ships.splice(i, 1);
          }
        }
        this.remoteBots.clear();
        this.lastBotSeqReceived = -1;
      }
      this.callbacks.onHostChanged?.(shouldBeHost);
    }

    // Adaptive congestion control: automatically tune broadcast Hz to stay cleanly under Supabase Realtime limits!
    const humanCount = Math.max(1, allSessionIds.length);
    const maxRoomHz = this.currentRoom.tick_rate_hz || 12;
    this.currentSendHz = Math.max(6, Math.min(maxRoomHz, Math.floor(66 / humanCount)));
  }

  private handleRemotePlayerState(state: DecodedPlayerState, ships: ShipEntity[]): void {
    const peer = this.peersByHash.get(state.peerHash);
    if (!peer) return;

    const nowMs = performance.now();
    peer.lastPacketAtMs = nowMs;

    if (!peer.ship) {
      const ship = new ShipEntity(false, state.x, state.z, state.yaw, state.supplies, {
        name: peer.meta.captainName,
        flag: peer.meta.flag,
        shipStyle: peer.meta.shipStyle,
      });
      ship.isRemotePlayer = true;
      ship.isRemoteControlled = true;
      ship.remoteSessionId = peer.meta.sessionId;
      ship.remotePeerHash = peer.meta.peerHash;
      ship.hp = state.hp;
      ship.alive = state.alive;
      ship.shipsDefeated = state.kills;
      peer.ship = ship;
      peer.interpolator.reset(state.x, state.z, state.yaw, nowMs);
      ships.push(ship);
    }

    const ship = peer.ship;
    peer.interpolator.push(
      {
        recvTimeMs: nowMs,
        x: state.x,
        z: state.z,
        vx: state.vx,
        vz: state.vz,
        yaw: state.yaw,
        angularVel: state.angularVel,
      },
      state.seq
    );

    // Sync progression, combat state, and active skills immediately
    if (ship.supplies !== state.supplies) {
      ship.syncSuppliesFromNetwork(state.supplies);
    }
    const wasAlive = ship.alive;
    ship.alive = state.alive;
    if (!wasAlive && state.alive) {
      // Remote player respawned cleanly!
      ship.sinkProgress = 0;
      peer.interpolator.reset(state.x, state.z, state.yaw, nowMs);
      ship.x = state.x;
      ship.z = state.z;
      ship.yaw = state.yaw;
    } else if (wasAlive && !state.alive && ship.sinkProgress <= 0) {
      ship.sinkProgress = 0.001;
    }

    if (state.hp < ship.hp) {
      ship.hitFlash = Math.max(ship.hitFlash, 0.7);
    }
    ship.hp = Math.min(ship.stats.maxHp, state.hp);
    ship.shipsDefeated = state.kills;
    ship.aimSide = state.aimSide;
    ship.reloadTimer = state.isReloading ? 0.5 : 0;
    ship.ghostMistTimer = state.isGhostMist ? Math.max(ship.ghostMistTimer, 0.5) : 0;
    ship.greekFireBurnTimer = state.isGreekBurning ? Math.max(ship.greekFireBurnTimer, 0.5) : 0;
    ship.dutchmanPhase = state.dutchmanPhase;
    ship.dutchmanDirYaw = state.dutchmanDirYaw;
    if (state.dutchmanPhase !== 'none') {
      const phaseDur =
        state.dutchmanPhase === 'charging'
          ? DUTCHMAN_CONFIG.chargeDuration
          : state.dutchmanPhase === 'submerging'
            ? DUTCHMAN_CONFIG.submergeDuration
            : state.dutchmanPhase === 'dashing'
              ? DUTCHMAN_CONFIG.dashDuration
              : DUTCHMAN_CONFIG.emergeDuration;
      ship.dutchmanPhaseTimer = state.dutchmanProgress * phaseDur;
    } else {
      ship.dutchmanDepth = 0;
    }
  }

  private handleRemoteBotBatch(bots: BotWireEntry[], ships: ShipEntity[]): void {
    const nowMs = performance.now();
    const seenIds = new Set<number>();

    for (let i = 0; i < bots.length; i++) {
      const b = bots[i];
      seenIds.add(b.netBotId);
      let entry = this.remoteBots.get(b.netBotId);

      if (!entry) {
        const name = BOT_NAMES[b.nameIdx % BOT_NAMES.length];
        const ship = new ShipEntity(false, b.x, b.z, b.yaw, b.supplies);
        // Ensure bot visual identity matches host deterministically
        ship.setNetworkIdentity(name, b.nameIdx);
        ship.netBotId = b.netBotId;
        ship.isRemoteControlled = true;
        ship.hp = b.hp;
        ship.alive = b.alive;
        ship.shipsDefeated = b.kills;
        const interp = new EntityInterpolator();
        interp.reset(b.x, b.z, b.yaw, nowMs);
        entry = { netBotId: b.netBotId, nameIdx: b.nameIdx, ship, interpolator: interp, lastSeenAtMs: nowMs };
        this.remoteBots.set(b.netBotId, entry);
        ships.push(ship);
      }

      entry.lastSeenAtMs = nowMs;
      entry.interpolator.push(
        {
          recvTimeMs: nowMs,
          x: b.x,
          z: b.z,
          vx: b.vx,
          vz: b.vz,
          yaw: b.yaw,
          angularVel: 0,
        },
        this.lastBotSeqReceived
      );

      const s = entry.ship;
      if (s.supplies !== b.supplies) {
        s.syncSuppliesFromNetwork(b.supplies);
      }
      if (b.hp < s.hp) {
        s.hitFlash = Math.max(s.hitFlash, 0.7);
      }
      s.hp = Math.min(s.stats.maxHp, b.hp);
      const wasAlive = s.alive;
      s.alive = b.alive;
      if (wasAlive && !b.alive && s.sinkProgress <= 0) {
        s.sinkProgress = 0.001;
      } else if (!wasAlive && b.alive) {
        s.sinkProgress = 0;
      }
      s.aimSide = b.aimSide;
      s.reloadTimer = b.isReloading ? 0.5 : 0;
      s.greekFireBurnTimer = b.isGreekBurning ? Math.max(s.greekFireBurnTimer, 0.5) : 0;
      s.shipsDefeated = b.kills;
    }

    // Prune bots that the Host despawned or finished sinking
    for (const [botId, entry] of this.remoteBots) {
      if (!seenIds.has(botId) && nowMs - entry.lastSeenAtMs > 1800) {
        const idx = ships.indexOf(entry.ship);
        if (idx !== -1) ships.splice(idx, 1);
        this.remoteBots.delete(botId);
      }
    }
  }

  /**
   * Called every fixed simulation tick:
   * 1. Smoothly interpolates all remote players & remote bots at 60Hz via Cubic Hermite Spline.
   * 2. Sends local player binary snapshot at adaptive Hz with delta/dead-reckoning compression.
   * 3. If Sea Host and peers are online, sends batched binary bot fleet snapshot at 6Hz.
   * 4. Sends lightweight periodic RTT ping probe every 4s.
   */
  tick(dt: number, playerShip: ShipEntity, ships: ShipEntity[]): void {
    const nowMs = performance.now();

    // 1. Apply 60Hz Hermite interpolation to remote human ships
    for (const peer of this.peersBySession.values()) {
      const ship = peer.ship;
      if (!ship) continue;
      const pose = peer.interpolator.sample(nowMs, dt);
      if (pose && ship.alive) {
        ship.x = pose.x;
        ship.z = pose.z;
        ship.vx = pose.vx;
        ship.vz = pose.vz;
        ship.yaw = pose.yaw;
        ship.angularVel = pose.angularVel;
      }
    }

    // 2. Apply 60Hz Hermite interpolation to remote-hosted bots (when not Host)
    if (!this.isHostFlag) {
      for (const entry of this.remoteBots.values()) {
        const ship = entry.ship;
        const pose = entry.interpolator.sample(nowMs, dt);
        if (pose && ship.alive) {
          ship.x = pose.x;
          ship.z = pose.z;
          ship.vx = pose.vx;
          ship.vz = pose.vz;
          ship.yaw = pose.yaw;
        }
      }
    }

    if (!this.connected || !this.channel) return;

    // 3. Skip broadcasting when completely alone in the room (ZERO wasted Realtime quota while solo!)
    if (this.peersBySession.size === 0) return;

    // 4. Adaptive delta-compressed binary player state broadcast
    this.playerSendAccum += dt;
    const minInterval = 1 / this.currentSendHz;
    const idleInterval = 0.28; // ~3.5Hz heartbeat when sailing straight or stationary

    const stateChanged =
      Math.round(playerShip.hp) !== this.lastSentHp ||
      playerShip.supplies !== this.lastSentSupplies ||
      playerShip.alive !== this.lastSentAlive ||
      playerShip.dutchmanPhase !== this.lastSentPhase ||
      playerShip.isGhostMistActive !== this.lastSentGhost;

    const elapsedSinceLastSec = (nowMs - this.lastSentMs) * 0.001;
    // Dead-reckoning prediction error: how far our actual position drifted from what peers would extrapolate
    const predX = this.lastSentX + this.lastSentVx * elapsedSinceLastSec;
    const predZ = this.lastSentZ + this.lastSentVz * elapsedSinceLastSec;
    const driftSq = (playerShip.x - predX) ** 2 + (playerShip.z - predZ) ** 2;
    const yawDiff = Math.abs(Math.atan2(Math.sin(playerShip.yaw - this.lastSentYaw), Math.cos(playerShip.yaw - this.lastSentYaw)));

    const needsUrgentSend = stateChanged && this.playerSendAccum >= 0.035;
    const needsMotionSend = (driftSq > 0.14 || yawDiff > 0.04) && this.playerSendAccum >= minInterval;
    const needsKeepalive = this.playerSendAccum >= idleInterval;

    if (needsUrgentSend || needsMotionSend || needsKeepalive) {
      this.playerSendAccum = 0;
      this.sendLocalPlayerState(playerShip, nowMs);
    }

    // 5. Sea Host broadcasts batched AI bot fleet in ONE binary frame at 6 Hz
    if (this.isHostFlag) {
      this.botSendAccum += dt;
      if (this.botSendAccum >= 1 / 6) {
        this.botSendAccum = 0;
        this.sendHostBotBatch(playerShip, ships);
      }
    }

    // 6. Lightweight RTT ping probe every 4 seconds (picks first online peer)
    this.pingAccum -= dt;
    if (this.pingAccum <= 0) {
      this.pingAccum = 4.0;
      const firstPeer = this.peersBySession.values().next().value as RemotePeerState | undefined;
      if (firstPeer) {
        this.sendCombatPacket({
          kind: CombatPacketKind.PING,
          subKind: 0,
          actorHash: this.activePeerHash,
          targetHash: firstPeer.meta.peerHash,
          entityBotId: 0,
          valueA: 0,
          x: 0,
          z: 0,
          a1: nowMs,
          a2: 0,
        });
      }
    }
  }

  private sendLocalPlayerState(ship: ShipEntity, nowMs: number): void {
    if (!this.channel || !this.connected) return;
    this.playerSeq = (this.playerSeq + 1) & 0xffff;

    let phaseProgress = 0;
    if (ship.dutchmanPhase !== 'none') {
      const dur =
        ship.dutchmanPhase === 'charging'
          ? DUTCHMAN_CONFIG.chargeDuration
          : ship.dutchmanPhase === 'submerging'
            ? DUTCHMAN_CONFIG.submergeDuration
            : ship.dutchmanPhase === 'dashing'
              ? DUTCHMAN_CONFIG.dashDuration
              : DUTCHMAN_CONFIG.emergeDuration;
      phaseProgress = Math.max(0, Math.min(1, ship.dutchmanPhaseTimer / Math.max(0.1, dur)));
    }

    const buf = encodePlayerState({
      peerHash: this.activePeerHash,
      seq: this.playerSeq,
      sentAtMs: Math.floor(nowMs) >>> 0,
      x: ship.x,
      z: ship.z,
      vx: ship.vx,
      vz: ship.vz,
      yaw: ship.yaw,
      angularVel: ship.angularVel,
      hp: ship.hp,
      supplies: ship.supplies,
      kills: ship.shipsDefeated,
      alive: ship.alive,
      aimSide: ship.aimSide,
      isReloading: ship.isReloading,
      isGhostMist: ship.isGhostMistActive,
      isGreekBurning: ship.greekFireBurnTimer > 0,
      dutchmanPhase: ship.dutchmanPhase,
      dutchmanProgress: phaseProgress,
      dutchmanDirYaw: ship.dutchmanDirYaw,
    });

    this.lastSentX = ship.x;
    this.lastSentZ = ship.z;
    this.lastSentVx = ship.vx;
    this.lastSentVz = ship.vz;
    this.lastSentYaw = ship.yaw;
    this.lastSentHp = Math.round(ship.hp);
    this.lastSentSupplies = ship.supplies;
    this.lastSentAlive = ship.alive;
    this.lastSentPhase = ship.dutchmanPhase;
    this.lastSentGhost = ship.isGhostMistActive;
    this.lastSentMs = nowMs;

    void this.channel.send({
      type: 'broadcast',
      event: NET_EVENTS.PLAYER_STATE,
      payload: buf,
    });
  }

  private sendHostBotBatch(playerShip: ShipEntity, ships: ShipEntity[]): void {
    if (!this.channel || !this.connected) return;

    // Spatial relevance: include alive bots near any human player in the room
    const entries: BotWireEntry[] = [];
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      if (s.isPlayer || s.isRemotePlayer || !s.alive || s.netBotId <= 0) continue;

      let nearAnyHuman = Math.hypot(s.x - playerShip.x, s.z - playerShip.z) <= REMOTE_INTEREST_RADIUS;
      if (!nearAnyHuman) {
        for (const peer of this.peersBySession.values()) {
          if (peer.ship && Math.hypot(s.x - peer.ship.x, s.z - peer.ship.z) <= REMOTE_INTEREST_RADIUS) {
            nearAnyHuman = true;
            break;
          }
        }
      }
      if (!nearAnyHuman) continue;

      entries.push({
        netBotId: s.netBotId,
        nameIdx: s.netNameIdx,
        alive: s.alive,
        aimSide: s.aimSide,
        isReloading: s.isReloading,
        isGreekBurning: s.greekFireBurnTimer > 0,
        x: s.x,
        z: s.z,
        vx: s.vx,
        vz: s.vz,
        yaw: s.yaw,
        hp: s.hp,
        supplies: s.supplies,
        kills: s.shipsDefeated,
      });
      if (entries.length >= 16) break;
    }

    this.botSeq = (this.botSeq + 1) & 0xffff;
    const buf = encodeBotBatch(this.botSeq, Math.floor(performance.now()) >>> 0, entries);
    void this.channel.send({
      type: 'broadcast',
      event: NET_EVENTS.BOT_BATCH,
      payload: buf,
    });
  }

  // --- Instant Binary Combat & Skill Broadcasts ---

  broadcastCannonFire(ship: ShipEntity): void {
    if (!this.connected || !this.channel || this.peersBySession.size === 0) return;
    this.sendCombatPacket({
      kind: CombatPacketKind.CANNON_FIRE,
      subKind: ship.aimSide > 0 ? 1 : 0,
      actorHash: this.activePeerHash,
      targetHash: 0,
      entityBotId: ship.isPlayer ? 0 : ship.netBotId,
      valueA: ship.stats.barrelsPerShot,
      x: ship.x,
      z: ship.z,
      a1: ship.yaw,
      a2: ship.stats.level,
    });
  }

  broadcastDamageRequest(target: ShipEntity, damage: number, hitX: number, hitZ: number): void {
    if (!this.connected || !this.channel || this.peersBySession.size === 0 || damage <= 0) return;
    this.sendCombatPacket({
      kind: CombatPacketKind.DAMAGE_REQ,
      subKind: 0,
      actorHash: this.activePeerHash,
      targetHash: target.isRemotePlayer ? target.remotePeerHash : 0,
      entityBotId: target.isRemotePlayer ? 0 : target.netBotId,
      valueA: Math.round(damage),
      x: hitX,
      z: hitZ,
      a1: 0,
      a2: 0,
    });
  }

  broadcastSkillCast(skillId: NetSkillId, targetX: number, targetZ: number, dirYaw: number): void {
    if (!this.connected || !this.channel || this.peersBySession.size === 0) return;
    this.sendCombatPacket({
      kind: CombatPacketKind.SKILL_CAST,
      subKind: skillId,
      actorHash: this.activePeerHash,
      targetHash: 0,
      entityBotId: 0,
      valueA: 0,
      x: targetX,
      z: targetZ,
      a1: dirYaw,
      a2: 0,
    });
  }

  broadcastShipSunk(victim: ShipEntity, killerHash: number, suppliesDropped: number): void {
    if (!this.connected || !this.channel || this.peersBySession.size === 0) return;
    this.sendCombatPacket({
      kind: CombatPacketKind.SHIP_SUNK,
      subKind: 0,
      actorHash: this.activePeerHash,
      targetHash: killerHash,
      entityBotId: victim.isPlayer ? 0 : victim.netBotId,
      valueA: suppliesDropped,
      x: victim.x,
      z: victim.z,
      a1: victim.renderedScale,
      a2: victim.isPlayer ? this.activePeerHash : 0,
    });
  }

  findRemotePlayerByHash(peerHash: number): ShipEntity | null {
    return this.peersByHash.get(peerHash)?.ship ?? null;
  }

  findRemoteBotById(netBotId: number): ShipEntity | null {
    return this.remoteBots.get(netBotId)?.ship ?? null;
  }

  private sendCombatPacket(pkt: CombatPacket): void {
    if (!this.channel || !this.connected) return;
    void this.channel.send({
      type: 'broadcast',
      event: NET_EVENTS.COMBAT_ACTION,
      payload: encodeCombatPacket(pkt),
    });
  }
}
