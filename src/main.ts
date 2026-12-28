import './ui/style.css';
import * as THREE from 'three';
import { FACTIONS, type SkillModuleKey } from './config/factions';
import { AssetManager } from './core/AssetManager';
import { AuthService, getActiveBlueprintForProfile, type CaptainProfile } from './core/AuthService';
import { EventBus } from './core/EventBus';
import { InputManager } from './core/InputManager';
import { MultiplayerManager } from './core/MultiplayerManager';
import {
  DEFAULT_SEA_ROOMS,
  GLOBAL_ROOM_ID,
  NetSkillId,
  type BlockDamagePayload,
  type CombatPacket,
  type RoundStatePayload,
} from './core/NetProtocol';
import { SoundManager } from './core/SoundManager';
import { CameraController } from './rendering/CameraController';
import { OceanRenderer } from './rendering/OceanRenderer';
import { SceneManager } from './rendering/SceneManager';
import { ShipBuilderEditor } from './rendering/ShipBuilderEditor';
import { ShipyardDockBuilder } from './rendering/ShipyardDockBuilder';
import { OverboardCrewManager } from './rendering/ShipCrewBuilder';
import { ShipRenderer } from './rendering/ShipRenderer';
import { SkillAimPreview, type AimableSkillId, type SkillAimState } from './rendering/SkillAimPreview';
import { VfxManager } from './rendering/VfxManager';
import { AISystem } from './simulation/AISystem';
import { CollisionSystem } from './simulation/CollisionSystem';
import { CombatSystem } from './simulation/CombatSystem';
import { LootSystem } from './simulation/LootSystem';
import {
  GHOST_MIST_CONFIG,
  ShipEntity,
  type DestroyedBlockEvent,
  type RepairedBlockEvent,
} from './simulation/ShipEntity';
import { updateShipMovement } from './simulation/ShipMovement';
import { SkillSystem } from './simulation/SkillSystem';
import { AuthScreen } from './ui/AuthScreen';
import { HudController } from './ui/HudController';
import { ShipyardScreen } from './ui/ShipyardScreen';
import { setWorldSeed, WORLD_CONFIG } from './config/worldConfig';
import { generateChunk } from './world/ChunkGenerator';
import {
  clearOceanShockwaves,
  clearWakeTrails,
  setFlatOceanMode,
  triggerShipWeightImpactWave,
  updateOceanShockwaves,
  updateWakeTrails,
  wrapOceanTime,
} from './world/OceanWaveField';
import { WhirlpoolSystem } from './world/WhirlpoolSystem';
import { WorldChunkManager } from './world/WorldChunkManager';

const FIXED_DT = 1 / 60;

type GameMode = 'attract' | 'customize' | 'playing';

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) throw new Error('Container #app não encontrado');

  const events = new EventBus();
  const sceneManager = new SceneManager(container);
  const assets = new AssetManager();
  const input = new InputManager(sceneManager.renderer.domElement);
  const cameraCtrl = new CameraController();
  cameraCtrl.setTouchMode(sceneManager.isTouchDevice);
  const sound = new SoundManager(events);
  const auth = new AuthService();

  let gameMode: GameMode = 'attract';
  let currentProfile: CaptainProfile | null = null;
  let playerShip: ShipEntity | null = null;
  let showcaseShip: ShipEntity | null = null;
  let showcaseOrbitOffset = 0;
  let ships: ShipEntity[] = [];
  let wasPlayerReloading = false;
  let unsyncedKills = 0;
  let unsyncedGold = 0;
  let unsyncedXp = 0;
  let attractFocusX = 0;
  let attractFocusZ = 0;
  let attractBadgeTimer = 0;
  let netHudTimer = 0;
  let lastTouchAimHeld = false;
  let activeSkillAim: SkillAimState | null = null;
  let skillAimPreview: SkillAimPreview | null = null;
  let builderEditor: ShipBuilderEditor | null = null;
  let shipyardDock: ShipyardDockBuilder | null = null;

  // Automatic Last-Ship-Standing Round & Waiting Queue state
  let currentRound: RoundStatePayload | null = null;
  let localRoundStatus: 'fighting' | 'waiting_queue' | 'eliminated' = 'fighting';
  let roundBroadcastTimer = 0;
  let roundBotsSpawnedForNumber = 0;
  let roundActiveSinceMs = 0;
  let roundVictoryRewardedNumber = 0;
  let spectateTargetShipId: number | null = null;
  let awaitingHostSyncUntilMs = 0;
  const dirtyBlockSyncIds = new Set<number>();

  /** Hard-earned rewards credited STRICTLY when a ship is eliminated (higher bounty for human captains!) */
  function computeEliminationBounty(
    victimLevel: number,
    isHumanVictim: boolean
  ): { gold: number; xp: number } {
    const lvl = Math.max(1, Math.min(20, Math.round(victimLevel)));
    if (isHumanVictim) {
      return {
        gold: 8 + Math.floor(lvl * 1.5),
        xp: 7 + Math.floor(lvl * 1.2),
      };
    }
    return {
      gold: 3 + Math.floor(lvl * 0.8),
      xp: 3 + Math.floor(lvl * 0.6),
    };
  }

  function emitDestroyedBlocks(ship: ShipEntity, destroyed: DestroyedBlockEvent[]): void {
    for (let i = 0; i < destroyed.length; i++) {
      const d = destroyed[i];
      events.emit('block:destroyed', {
        shipId: ship.id,
        x: d.x,
        y: d.y,
        z: d.z,
        partId: d.partId,
        colorHex: d.colorHex,
        detached: d.detached,
        isPlayer: ship.isPlayer,
      });
    }
  }

  function emitRepairedBlocks(ship: ShipEntity, repaired: RepairedBlockEvent[]): void {
    for (let i = 0; i < repaired.length; i++) {
      const r = repaired[i];
      events.emit('block:repaired', {
        shipId: ship.id,
        x: r.x,
        y: r.y,
        z: r.z,
        partId: r.partId,
        colorHex: r.colorHex,
        rebuilt: r.rebuilt,
        isPlayer: ship.isPlayer,
      });
    }
  }

  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const oceanPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const cursorWorld = new THREE.Vector3();
  const camRightVec = new THREE.Vector3();
  let lastPointerNdcX = 0;
  let lastPointerNdcY = 0;
  let hasCursorAim = false;

  let skills: SkillSystem | null = null;
  let combat: CombatSystem | null = null;
  let loot: LootSystem | null = null;
  let overboardCrew: OverboardCrewManager | null = null;
  let ai: AISystem | null = null;

  // --- AAA Low-Latency Supabase Realtime Global Multiplayer Manager ---
  const mp = new MultiplayerManager({
    onRemoteCannonFire: (pkt: CombatPacket) => {
      if (gameMode !== 'playing' || !combat) return;
      const shooter =
        pkt.entityBotId > 0
          ? mp.findRemoteBotById(pkt.entityBotId)
          : mp.findRemotePlayerByHash(pkt.actorHash);
      if (!shooter || !shooter.alive) return;
      const side: -1 | 1 = pkt.subKind === 1 ? 1 : -1;
      const halfRttSec = mp.rttMs > 0 ? (mp.rttMs * 0.5) / 1000 : 0.03;
      combat.spawnRemoteBroadside(shooter, side, halfRttSec, pkt.a1);
    },
    onRemoteDamageReq: (pkt: CombatPacket) => {
      if (gameMode !== 'playing') return;
      const dmg = Math.max(0, Math.min(2500, pkt.valueA));
      if (dmg <= 0) return;

      if (pkt.targetHash === mp.localPeerHash && playerShip && playerShip.alive) {
        if (playerShip.isUntouchable) return;
        const hx = pkt.x || playerShip.x;
        const hz = pkt.z || playerShip.z;
        const res = playerShip.applyLocalizedDamage(hx, playerShip.y + 1.0, hz, dmg, 2.0);
        emitDestroyedBlocks(playerShip, res.destroyed);
        events.emit('ship:hit', {
          shipId: playerShip.id,
          x: hx,
          y: playerShip.y + 1.3,
          z: hz,
          damage: dmg,
          isPlayer: true,
        });
        if (res.killed) {
          const attacker = mp.findRemotePlayerByHash(pkt.actorHash);
          handleShipKilled(playerShip, attacker ? attacker.id : -1, pkt.actorHash);
        }
        return;
      }

      if (pkt.entityBotId > 0 && mp.isHost) {
        const bot = ships.find((s) => !s.isPlayer && !s.isRemotePlayer && s.netBotId === pkt.entityBotId);
        if (!bot || !bot.alive || bot.isUntouchable) return;
        const hx = pkt.x || bot.x;
        const hz = pkt.z || bot.z;
        const res = bot.applyLocalizedDamage(hx, bot.y + 1.0, hz, dmg, 2.0);
        emitDestroyedBlocks(bot, res.destroyed);
        events.emit('ship:hit', {
          shipId: bot.id,
          x: hx,
          y: bot.y + 1.2,
          z: hz,
          damage: dmg,
          isPlayer: false,
        });
        if (res.killed) {
          const attacker = mp.findRemotePlayerByHash(pkt.actorHash);
          handleShipKilled(bot, attacker ? attacker.id : -1, pkt.actorHash);
        }
      }
    },
    onRemoteSkillCast: (pkt: CombatPacket) => {
      if (gameMode !== 'playing' || !skills) return;
      const caster =
        pkt.entityBotId > 0
          ? mp.findRemoteBotById(pkt.entityBotId)
          : mp.findRemotePlayerByHash(pkt.actorHash);
      if (!caster || !caster.alive) return;

      if (pkt.subKind === NetSkillId.DUTCHMAN) {
        caster.dutchmanDirYaw = pkt.a1;
        caster.dutchmanPhase = 'charging';
        caster.dutchmanPhaseTimer = 0;
        events.emit('dutchman:charge', {
          shipId: caster.id,
          x: caster.x,
          z: caster.z,
          scale: caster.renderedScale,
          isPlayer: false,
          level: caster.stats.level,
        });
      } else if (pkt.subKind === NetSkillId.BARRELS) {
        const hasDropPos = Math.abs(pkt.x) > 0.01 || Math.abs(pkt.z) > 0.01;
        skills.triggerBombBarrels(
          caster,
          true,
          hasDropPos ? pkt.x : undefined,
          hasDropPos ? pkt.z : undefined
        );
      } else if (pkt.subKind === NetSkillId.MORTAR) {
        skills.triggerMortarBarrage(caster, pkt.x, pkt.z, true);
      } else if (pkt.subKind === NetSkillId.GHOST_MIST) {
        caster.ghostMistTimer = GHOST_MIST_CONFIG.duration;
        events.emit('ghost:activated', {
          x: caster.x,
          z: caster.z,
          scale: caster.renderedScale,
          isPlayer: false,
          level: caster.stats.level,
        });
      } else if (pkt.subKind === NetSkillId.GREEK_FIRE) {
        skills.triggerGreekFireBarrel(caster, pkt.x, pkt.z, true);
      }
    },
    onRemoteShipSunk: (pkt: CombatPacket) => {
      if (gameMode !== 'playing') return;
      const victim =
        pkt.entityBotId > 0
          ? mp.findRemoteBotById(pkt.entityBotId)
          : mp.findRemotePlayerByHash(pkt.actorHash);

      if (victim) {
        if (victim.alive) {
          victim.hp = 0;
          victim.alive = false;
          victim.sinkProgress = 0.001;
        }
        overboardCrew?.spawnJumpFromShip(victim);
        loot?.spawnSuppliesFromShip(victim);
        events.emit('ship:sunk', {
          shipId: victim.id,
          x: victim.x,
          z: victim.z,
          isPlayer: false,
          suppliesDropped: pkt.valueA || 1,
          scale: victim.renderedScale,
          level: victim.stats.level,
          mass: victim.stats.mass,
        });
      }

      if (pkt.targetHash === mp.localPeerHash && playerShip) {
        const victimLvl = victim ? victim.stats.level : 2;
        const { gold: bountyGold, xp: bountyXp } = computeEliminationBounty(
          victimLvl,
          Boolean(victim?.isRemotePlayer)
        );
        playerShip.shipsDefeated++;
        playerShip.gold += bountyGold;
        playerShip.factionXp += bountyXp;
        if (playerShip.alive) {
          playerShip.applyFieldRepair(0.18);
        }
        unsyncedKills++;
        unsyncedGold += bountyGold;
        unsyncedXp += bountyXp;
        void flushCaptainStats(false);
        if (victim) {
          hud.showToast(
            victim.isRemotePlayer
              ? `☠ Capitão ${victim.name} eliminado! +${bountyGold}g · +${bountyXp} XP`
              : `☠ ${victim.name} eliminado! +${bountyGold}g · +${bountyXp} XP`
          );
        }
      }
    },
    onRoundState: (state: RoundStatePayload) => {
      if (gameMode !== 'playing') return;
      applyRoundStateLocally(state);
    },
    onRoundSyncRequested: (sessionId: string) => {
      if (gameMode !== 'playing' || !mp.isHost || !currentRound) return;
      if (
        currentRound.phase === 'countdown' &&
        !currentRound.participantSessions.includes(sessionId)
      ) {
        currentRound.participantSessions.push(sessionId);
      }
      mp.broadcastRoundState(currentRound);
    },
    onRemoteBlockDamage: (payload: BlockDamagePayload) => {
      if (gameMode !== 'playing') return;
      const target =
        payload.entityBotId > 0
          ? mp.findRemoteBotById(payload.entityBotId)
          : mp.findRemotePlayerByHash(payload.peerHash);
      if (!target) return;
      const syncRes = target.syncDeadBlockIndices(payload.deadIndices);
      if (syncRes.broken.length > 0) {
        emitDestroyedBlocks(target, syncRes.broken);
      }
      if (syncRes.rebuilt.length > 0) {
        emitRepairedBlocks(target, syncRes.rebuilt);
      }
    },
    onPeerJoined: (peer) => {
      if (gameMode === 'playing') {
        hud.showToast(`⛵ ${peer.captainName} entrou no Servidor Global!`);
        // Immediately inform joining captains about any active round so they enter the Waiting Queue seamlessly!
        if (mp.isHost && currentRound) {
          if (
            currentRound.phase === 'countdown' &&
            !currentRound.participantSessions.includes(peer.sessionId)
          ) {
            currentRound.participantSessions.push(peer.sessionId);
          }
          mp.broadcastRoundState(currentRound);
        }
      }
    },
    onPeerLeft: (peer) => {
      if (gameMode === 'playing') {
        hud.showToast(`${peer.captainName} deixou o mar`);
      }
    },
    onRoomSubscribed: () => {
      if (gameMode === 'playing' && !currentRound) {
        // Start the Host-discovery grace window ONLY AFTER Realtime is actually subscribed & HELLO was broadcast!
        awaitingHostSyncUntilMs = performance.now() + 1600;
      }
    },
  });

  function isOwnedLocallyByUs(ownerId: number): boolean {
    if (playerShip && ownerId === playerShip.id) return true;
    if (mp.isHost) {
      const s = ships.find((x) => x.id === ownerId);
      return Boolean(s && !s.isRemotePlayer && !s.isRemoteControlled);
    }
    return false;
  }

  function handleOutgoingRemoteHit(
    target: ShipEntity,
    damage: number,
    hitX: number,
    hitZ: number,
    ownerId: number
  ): void {
    if (gameMode !== 'playing' || damage <= 0) return;
    if (!isOwnedLocallyByUs(ownerId)) return;
    mp.broadcastDamageRequest(target, damage, hitX, hitZ);
  }

  function sampleCursorOnOcean(): { x: number; z: number } | null {
    if (!hasCursorAim) return null;
    pointerNdc.set(lastPointerNdcX, lastPointerNdcY);
    raycaster.setFromCamera(pointerNdc, sceneManager.camera);
    if (raycaster.ray.intersectPlane(oceanPlane, cursorWorld)) {
      return { x: cursorWorld.x, z: cursorWorld.z };
    }
    return null;
  }

  function screenToOceanWorld(clientX: number, clientY: number): { x: number; z: number } | null {
    const rect = sceneManager.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    // Slight upward finger offset on touch devices so the thumb never blocks the 3D prediction shadow!
    const effY = sceneManager.isTouchDevice ? clientY - 34 : clientY;
    pointerNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((effY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(pointerNdc, sceneManager.camera);
    if (raycaster.ray.intersectPlane(oceanPlane, cursorWorld)) {
      return { x: cursorWorld.x, z: cursorWorld.z };
    }
    return null;
  }

  /** Finds the nearest alive targetable enemy ship (used for mobile auto-aim cannons & quick-tap skills) */
  function findNearestEnemyShip(origin: ShipEntity, maxDist = 260): ShipEntity | null {
    let best: ShipEntity | null = null;
    let bestDistSq = maxDist * maxDist;
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      if (!s.alive || s.id === origin.id || s.isUntouchable) continue;
      const dx = s.x - origin.x;
      const dz = s.z - origin.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = s;
      }
    }
    return best;
  }

  function triggerPlayerDutchman(overrideYaw?: number): void {
    if (gameMode !== 'playing' || !playerShip || !playerShip.dutchmanReady) return;

    let dirYaw = typeof overrideYaw === 'number' ? overrideYaw : playerShip.yaw;
    if (typeof overrideYaw !== 'number') {
      const nearest = sceneManager.isTouchDevice ? findNearestEnemyShip(playerShip, 160) : null;
      if (nearest) {
        dirYaw = Math.atan2(nearest.x - playerShip.x, nearest.z - playerShip.z);
      } else {
        const aim = sampleCursorOnOcean();
        if (aim) {
          const dx = aim.x - playerShip.x;
          const dz = aim.z - playerShip.z;
          if (dx * dx + dz * dz > 2.0) {
            dirYaw = Math.atan2(dx, dz);
          }
        }
      }
    }

    if (playerShip.triggerDutchman(dirYaw)) {
      mp.broadcastSkillCast(NetSkillId.DUTCHMAN, playerShip.x, playerShip.z, dirYaw);
      events.emit('dutchman:charge', {
        shipId: playerShip.id,
        x: playerShip.x,
        z: playerShip.z,
        scale: playerShip.renderedScale,
        isPlayer: true,
      });
    }
  }

  function triggerPlayerBarrels(targetX?: number, targetZ?: number): void {
    if (gameMode !== 'playing' || !playerShip || !skills) return;
    if (skills.triggerBombBarrels(playerShip, false, targetX, targetZ)) {
      const sendX = typeof targetX === 'number' ? targetX : 0;
      const sendZ = typeof targetZ === 'number' ? targetZ : 0;
      mp.broadcastSkillCast(NetSkillId.BARRELS, sendX, sendZ, playerShip.yaw);
    }
  }

  function triggerPlayerMortars(overrideX?: number, overrideZ?: number): void {
    if (gameMode !== 'playing' || !playerShip || !skills) return;
    let tx: number;
    let tz: number;
    if (typeof overrideX === 'number' && typeof overrideZ === 'number') {
      tx = overrideX;
      tz = overrideZ;
    } else {
      const nearest = sceneManager.isTouchDevice ? findNearestEnemyShip(playerShip, 130) : null;
      if (nearest) {
        tx = nearest.x + nearest.vx * 0.9;
        tz = nearest.z + nearest.vz * 0.9;
      } else {
        const aim = sampleCursorOnOcean();
        tx = aim ? aim.x : playerShip.x + playerShip.getBroadsideDir(playerShip.aimSide).x * 46;
        tz = aim ? aim.z : playerShip.z + playerShip.getBroadsideDir(playerShip.aimSide).z * 46;
      }
    }
    if (skills.triggerMortarBarrage(playerShip, tx, tz)) {
      mp.broadcastSkillCast(NetSkillId.MORTAR, tx, tz, playerShip.yaw);
    }
  }

  function triggerPlayerGhostMist(): void {
    if (gameMode !== 'playing' || !playerShip) return;
    if (playerShip.triggerGhostMist()) {
      mp.broadcastSkillCast(NetSkillId.GHOST_MIST, playerShip.x, playerShip.z, playerShip.yaw);
      events.emit('ghost:activated', {
        x: playerShip.x,
        z: playerShip.z,
        scale: playerShip.renderedScale,
        isPlayer: true,
        level: playerShip.stats.level,
      });
    }
  }

  /** Executes tactical faction skills cast by AI enemy warships & syncs them to all multiplayer clients! */
  function handleAiSkillCast(
    caster: ShipEntity,
    skill: SkillModuleKey,
    targetX: number,
    targetZ: number,
    dirYaw: number
  ): void {
    if (!caster.alive || !skills) return;
    const shouldBroadcast = gameMode === 'playing' && mp.isHost && caster.netBotId > 0;

    if (skill === 'dutchman') {
      if (caster.triggerDutchman(dirYaw)) {
        if (shouldBroadcast) {
          mp.broadcastSkillCast(NetSkillId.DUTCHMAN, caster.x, caster.z, dirYaw, caster.netBotId);
        }
        events.emit('dutchman:charge', {
          shipId: caster.id,
          x: caster.x,
          z: caster.z,
          scale: caster.renderedScale,
          isPlayer: false,
          level: caster.stats.level,
        });
      }
    } else if (skill === 'barrel') {
      if (skills.triggerBombBarrels(caster, false, targetX, targetZ)) {
        if (shouldBroadcast) {
          mp.broadcastSkillCast(NetSkillId.BARRELS, targetX, targetZ, caster.yaw, caster.netBotId);
        }
      }
    } else if (skill === 'mortar') {
      if (skills.triggerMortarBarrage(caster, targetX, targetZ, false)) {
        if (shouldBroadcast) {
          mp.broadcastSkillCast(NetSkillId.MORTAR, targetX, targetZ, caster.yaw, caster.netBotId);
        }
      }
    } else if (skill === 'ghost') {
      if (caster.triggerGhostMist()) {
        if (shouldBroadcast) {
          mp.broadcastSkillCast(NetSkillId.GHOST_MIST, caster.x, caster.z, caster.yaw, caster.netBotId);
        }
        events.emit('ghost:activated', {
          x: caster.x,
          z: caster.z,
          scale: caster.renderedScale,
          isPlayer: false,
          level: caster.stats.level,
        });
      }
    } else if (skill === 'greek') {
      if (skills.triggerGreekFireBarrel(caster, targetX, targetZ, false)) {
        if (shouldBroadcast) {
          mp.broadcastSkillCast(NetSkillId.GREEK_FIRE, targetX, targetZ, caster.yaw, caster.netBotId);
        }
      }
    }
  }

  function triggerPlayerGreekFire(overrideX?: number, overrideZ?: number): void {
    if (gameMode !== 'playing' || !playerShip || !skills) return;
    let tx: number;
    let tz: number;
    if (typeof overrideX === 'number' && typeof overrideZ === 'number') {
      tx = overrideX;
      tz = overrideZ;
    } else {
      const nearest = sceneManager.isTouchDevice ? findNearestEnemyShip(playerShip, 115) : null;
      if (nearest) {
        tx = nearest.x + nearest.vx * 0.5;
        tz = nearest.z + nearest.vz * 0.5;
      } else {
        const aim = sampleCursorOnOcean();
        tx = aim ? aim.x : playerShip.x + playerShip.getBroadsideDir(playerShip.aimSide).x * 38;
        tz = aim ? aim.z : playerShip.z + playerShip.getBroadsideDir(playerShip.aimSide).z * 38;
      }
    }
    if (skills.triggerGreekFireBarrel(playerShip, tx, tz)) {
      mp.broadcastSkillCast(NetSkillId.GREEK_FIRE, tx, tz, playerShip.yaw);
    }
  }

  function updateDraggedSkillPreview(
    skill: AimableSkillId,
    clientX: number,
    clientY: number,
    cancelled: boolean
  ): void {
    if (gameMode !== 'playing' || !playerShip || !playerShip.alive) {
      activeSkillAim = null;
      skillAimPreview?.hide();
      return;
    }
    const hit = screenToOceanWorld(clientX, clientY);
    const rawX = hit ? hit.x : playerShip.x + Math.sin(playerShip.yaw) * 32;
    const rawZ = hit ? hit.z : playerShip.z + Math.cos(playerShip.yaw) * 32;
    const resolved = SkillAimPreview.resolveTarget(skill, playerShip, rawX, rawZ);
    activeSkillAim = {
      skill,
      targetX: resolved.targetX,
      targetZ: resolved.targetZ,
      dirYaw: resolved.dirYaw,
      cancelled,
    };
  }

  function commitDraggedSkill(
    skill: AimableSkillId,
    clientX: number,
    clientY: number,
    dragged: boolean,
    cancelled: boolean
  ): void {
    activeSkillAim = null;
    skillAimPreview?.hide();
    if (cancelled || gameMode !== 'playing' || !playerShip || !playerShip.alive) return;

    if (!dragged) {
      // Quick-tap fallback: auto-cast at nearest enemy / default spot
      if (skill === 'dutchman') triggerPlayerDutchman();
      else if (skill === 'barrel') triggerPlayerBarrels();
      else if (skill === 'mortar') triggerPlayerMortars();
      else if (skill === 'ghost') triggerPlayerGhostMist();
      else if (skill === 'greek') triggerPlayerGreekFire();
      return;
    }

    const hit = screenToOceanWorld(clientX, clientY);
    const rawX = hit ? hit.x : playerShip.x + Math.sin(playerShip.yaw) * 32;
    const rawZ = hit ? hit.z : playerShip.z + Math.cos(playerShip.yaw) * 32;
    const resolved = SkillAimPreview.resolveTarget(skill, playerShip, rawX, rawZ);

    if (skill === 'dutchman') {
      triggerPlayerDutchman(resolved.dirYaw);
    } else if (skill === 'barrel') {
      triggerPlayerBarrels(resolved.targetX, resolved.targetZ);
    } else if (skill === 'mortar') {
      triggerPlayerMortars(resolved.targetX, resolved.targetZ);
    } else if (skill === 'ghost') {
      triggerPlayerGhostMist();
    } else if (skill === 'greek') {
      triggerPlayerGreekFire(resolved.targetX, resolved.targetZ);
    }
  }

  function toggleGlobalMute(): boolean {
    const muted = sound.toggleMute();
    hud.setMutedIcon(muted);
    authScreen.setMutedIcon(muted);
    return muted;
  }

  async function flushCaptainStats(matchCompleted = false): Promise<void> {
    if (!currentProfile) return;
    const killsDelta = unsyncedKills;
    const goldDelta = unsyncedGold;
    const xpDelta = unsyncedXp;
    unsyncedKills = 0;
    unsyncedGold = 0;
    unsyncedXp = 0;
    const updated = await auth.syncRunStats(currentProfile, {
      level: playerShip ? playerShip.stats.level : currentProfile.best_level,
      supplies: playerShip ? playerShip.supplies : 0,
      gold: playerShip ? playerShip.gold : 0,
      killsDelta,
      goldDelta,
      xpDelta,
      faction: playerShip ? playerShip.faction : currentProfile.faction_id,
      matchCompleted,
    });
    currentProfile = updated;
    hud.setAccountProfile(updated);
  }

  function cycleSpectateTarget(): void {
    const alive = ships.filter((s) => s.alive);
    if (alive.length === 0) {
      spectateTargetShipId = null;
      return;
    }
    const idx = alive.findIndex((s) => s.id === spectateTargetShipId);
    spectateTargetShipId = alive[(idx + 1) % alive.length].id;
  }

  function resolveSpectateShip(): ShipEntity | null {
    const alive = ships.filter((s) => s.alive);
    if (alive.length === 0) {
      spectateTargetShipId = null;
      return null;
    }
    if (spectateTargetShipId !== null) {
      const found = alive.find((s) => s.id === spectateTargetShipId);
      if (found) return found;
    }
    const leader = alive.find((s) => s.isRankLeader) ?? alive[0];
    spectateTargetShipId = leader.id;
    return leader;
  }

  const hud = new HudController(container, {
    onRespawn: () => {
      if (currentProfile) startShipyardCustomization(currentProfile);
    },
    onUseDutchman: () => triggerPlayerDutchman(),
    onUseBarrel: () => triggerPlayerBarrels(),
    onUseMortar: () => triggerPlayerMortars(),
    onUseGhostMist: () => triggerPlayerGhostMist(),
    onUseGreekFire: () => triggerPlayerGreekFire(),
    onSkillDragStart: (skill, cx, cy) => updateDraggedSkillPreview(skill, cx, cy, false),
    onSkillDragMove: (skill, cx, cy, cancelled) => updateDraggedSkillPreview(skill, cx, cy, cancelled),
    onSkillDragEnd: (skill, cx, cy, dragged, cancelled) =>
      commitDraggedSkill(skill, cx, cy, dragged, cancelled),
    onTouchJoystick: (active, x, y) => input.setVirtualJoystick(active, x, y),
    onTouchFire: (held) => input.setTouchFire(held),
    onTouchFlipSide: () => input.queueSideFlip(),
    onTouchReload: () => input.queueReload(),
    onToggleCamera: () => input.queueCameraToggle(),
    onToggleMute: () => toggleGlobalMute(),
    onSignOut: () => {
      void handleSignOut();
    },
    onOpenShipyard: () => {
      if (currentProfile) {
        void flushCaptainStats(false).finally(() => {
          if (currentProfile) {
            startShipyardCustomization(currentProfile);
          }
        });
      }
    },
    onCycleSpectate: () => cycleSpectateTarget(),
  });

  hud.setGameplayVisible(false);
  input.setEnabled(false);

  const authScreen = new AuthScreen(container, auth, {
    onAuthenticated: (profile) => {
      startShipyardCustomization(profile);
    },
    onToggleMute: () => toggleGlobalMute(),
  });

  const shipyardScreen = new ShipyardScreen(container, auth, {
    onPreviewChange: (captainName, flag, shipStyle, blueprint, unlockedTechs) => {
      if (gameMode !== 'customize' || !showcaseShip) return;
      showcaseShip.unlockedTechs = unlockedTechs;
      if (JSON.stringify(showcaseShip.blueprint) !== JSON.stringify(blueprint)) {
        showcaseShip.setBlueprint(blueprint, true);
      } else {
        showcaseShip.recomputeModularStats(false);
      }
      showcaseShip.applyCustomization(captainName, flag, shipStyle);
      shipyardDock?.setFaction(blueprint.faction);
    },
    onEditorStateChange: (mode, partId, facing, mirrorX, selectedBlock) => {
      builderEditor?.setState(mode, partId, facing, mirrorX, selectedBlock);
    },
    onEditorHover: (clientX, clientY, forceRemove) => {
      if (gameMode !== 'customize' || !showcaseShip || !builderEditor) return;
      const pick = shipRenderer.getShipPickData(showcaseShip.id);
      if (!pick) return;
      builderEditor.hoverPointer(
        clientX,
        clientY,
        sceneManager.renderer.domElement,
        sceneManager.camera,
        pick.hullPivot,
        pick.pickMeshes,
        shipyardScreen.getCurrentBlueprint(),
        shipyardScreen.getCurrentMaxCpu(),
        forceRemove
      );
    },
    onEditorClick: (clientX, clientY, forceRemove) => {
      if (gameMode !== 'customize' || !showcaseShip || !builderEditor) return;
      const pick = shipRenderer.getShipPickData(showcaseShip.id);
      if (!pick) return;
      const bp = shipyardScreen.getCurrentBlueprint();
      const maxCpu = shipyardScreen.getCurrentMaxCpu();
      const hover = builderEditor.hoverPointer(
        clientX,
        clientY,
        sceneManager.renderer.domElement,
        sceneManager.camera,
        pick.hullPivot,
        pick.pickMeshes,
        bp,
        maxCpu,
        forceRemove
      );
      if (!hover) {
        if (shipyardScreen.getToolMode() === 'select' && shipyardScreen.getSelectedBlock() && !forceRemove) {
          shipyardScreen.setSelectedBlockFromEditor(null);
        }
        return;
      }
      const res = builderEditor.applyAction(bp, hover, maxCpu);
      if (res.ok) {
        if (hover.mode === 'select') {
          shipyardScreen.setSelectedBlockFromEditor(res.selectedBlock ?? null);
          builderEditor.hideGhost();
        } else {
          shipyardScreen.setBlueprintFromEditor(
            res.nextBlueprint,
            res.selectedBlock,
            Boolean(res.completedMove)
          );
          builderEditor.hideGhost();
          if (res.completedMove) {
            shipyardScreen.showEditorFeedback('Bloco reposicionado! Você pode girar ou mover novamente.', 'success');
          }
        }
      } else if (res.message) {
        shipyardScreen.showEditorFeedback(res.message, 'error');
      }
    },
    onEditorLeave: () => {
      builderEditor?.hideGhost();
    },
    onRotateSelectedBlock: (dir) => {
      if (gameMode !== 'customize' || !builderEditor) return;
      const sel = shipyardScreen.getSelectedBlock();
      if (!sel) return;
      const bp = shipyardScreen.getCurrentBlueprint();
      const res = builderEditor.rotateSelectedBlock(bp, sel, dir);
      if (res.ok) {
        shipyardScreen.setBlueprintFromEditor(res.nextBlueprint, res.nextSelected);
      } else if (res.message) {
        shipyardScreen.showEditorFeedback(res.message, 'error');
      }
    },
    onRemoveSelectedBlock: () => {
      if (gameMode !== 'customize' || !builderEditor) return;
      const sel = shipyardScreen.getSelectedBlock();
      if (!sel) return;
      const bp = shipyardScreen.getCurrentBlueprint();
      const res = builderEditor.removeSelectedBlock(bp, sel);
      if (res.ok) {
        shipyardScreen.setBlueprintFromEditor(res.nextBlueprint, null);
        builderEditor.hideGhost();
      }
    },
    onOrbitDrag: (deltaRad) => {
      showcaseOrbitOffset += deltaRad;
    },
    onZoomWheel: (delta) => {
      cameraCtrl.adjustShowcaseZoom(delta);
    },
    onSail: (updatedProfile) => {
      void startGameplayForCaptain(updatedProfile);
    },
    onSignOut: () => {
      void handleSignOut();
    },
  });

  // Keyboard shortcut for mute (M) — ignored while typing inside inputs
  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLElement) {
      const tag = e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable) {
        return;
      }
    }
    if (e.code === 'KeyM') {
      const muted = toggleGlobalMute();
      if (gameMode === 'playing') {
        hud.showToast(muted ? 'Som desligado' : 'Som ligado');
      }
    }
  });

  window.addEventListener('beforeunload', () => {
    mp.dispose();
  });

  // Load normalized voxel GLBs + check existing Supabase session in parallel
  const sessionPromise = auth.restoreSession().catch(() => null);
  try {
    await assets.loadAll(sceneManager.renderer, (pct, label) => {
      hud.setLoadingProgress(pct, label);
    });
  } catch (err) {
    hud.setLoadingProgress(0, `Erro ao carregar assets: ${String(err)}`);
    console.error(err);
    return;
  }

  // Build world & simulation systems
  const ocean = new OceanRenderer(
    sceneManager.sunDirection,
    sceneManager.fogColor,
    sceneManager.fogNear,
    sceneManager.fogFar,
    sceneManager.isTouchDevice,
    sceneManager.renderer.capabilities.getMaxAnisotropy()
  );
  sceneManager.scene.add(ocean.mesh);

  const worldChunks = new WorldChunkManager(sceneManager.scene, assets, sceneManager.isTouchDevice);
  const whirlpools = new WhirlpoolSystem(sceneManager.scene, events);
  const shipRenderer = new ShipRenderer(sceneManager.scene, assets, sceneManager.isTouchDevice);
  builderEditor = new ShipBuilderEditor(sceneManager.scene);
  shipyardDock = new ShipyardDockBuilder(sceneManager.scene, assets, sceneManager.isTouchDevice);
  skillAimPreview = new SkillAimPreview(sceneManager.scene);
  overboardCrew = new OverboardCrewManager(sceneManager.scene, events);
  combat = new CombatSystem(sceneManager.scene, events);
  skills = new SkillSystem(sceneManager.scene, events);
  const collisions = new CollisionSystem(events);
  loot = new LootSystem(sceneManager.scene, assets, events);
  ai = new AISystem();
  const vfx = new VfxManager(sceneManager.scene, events, sceneManager.isTouchDevice);

  // Camera shake, UI toasts & realistic AAA normal impact waves scaled strictly by ship weight (`mass`)!
  // (No exaggerated high-impact tsunami walls; no shockwaves from regular cannonballs or normal landings!)
  events.on('cannon:fired', (e) => {
    if (gameMode === 'playing' && e.isPlayer) cameraCtrl.addTrauma(0.16);
  });
  events.on('ship:crush', (e) => {
    // Realistic normal water-displacement impact ripple scaled by the falling ship's weight!
    triggerShipWeightImpactWave({
      x: e.x,
      z: e.z,
      mass: e.attackerMass,
      intensity: Math.min(1.15, 0.65 + e.fallHeight * 0.08),
      kind: 'crush',
    });
    if (gameMode === 'playing') {
      if (e.involvesPlayer) {
        cameraCtrl.addTrauma(Math.min(0.7, 0.36 + e.fallHeight * 0.07));
      } else if (playerShip) {
        const dist = Math.hypot(e.x - playerShip.x, e.z - playerShip.z);
        if (dist < 100) cameraCtrl.addTrauma(0.24 * (1 - dist / 100));
      }
      if (e.attackerIsPlayer && e.damage > 0) {
        hud.showToast(`💥 ESMAGAMENTO! ${e.damage} de dano!`);
      } else if (e.victimIsPlayer && e.damage > 0) {
        hud.showToast(`⚠ ESMAGADO! -${e.damage} HP`);
      }
    }
  });
  events.on('ship:ram', (e) => {
    // Realistic normal collision ripple scaled by the colliding ships' displacement weight!
    if (e.intensity > 0.25) {
      triggerShipWeightImpactWave({
        x: e.x,
        z: e.z,
        mass: e.mass ?? 14,
        intensity: e.intensity,
        kind: 'collision',
      });
    }
    if (gameMode === 'playing' && e.involvesPlayer) cameraCtrl.addTrauma(0.28 + e.intensity * 0.28);
  });
  events.on('ship:sunk', (e) => {
    // Normal AAA sinking displacement ripple scaled by the sinking ship's weight (no giant tsunami!)
    triggerShipWeightImpactWave({
      x: e.x,
      z: e.z,
      mass: e.mass ?? 12,
      intensity: 1.0,
      kind: 'sunk',
    });
    if (gameMode === 'attract') {
      const dist = Math.hypot(e.x - attractFocusX, e.z - attractFocusZ);
      if (dist < 100) cameraCtrl.addTrauma(0.28 * (1 - dist / 100));
      return;
    }
    if (e.isPlayer) {
      cameraCtrl.addTrauma(0.72);
    } else if (playerShip) {
      const dist = Math.hypot(e.x - playerShip.x, e.z - playerShip.z);
      if (dist < 100) cameraCtrl.addTrauma(0.3 * (1 - dist / 100));
    }
  });
  events.on('block:destroyed', (e) => {
    if (gameMode === 'playing') {
      dirtyBlockSyncIds.add(e.shipId);
    }
  });
  events.on('supply:collected', () => {
    // Rewards are strictly credited ONLY by eliminating enemy ships (never by collecting map crates).
  });
  events.on('ship:levelUp', (e) => {
    if (gameMode === 'playing' && e.isPlayer) {
      cameraCtrl.addTrauma(0.26);
      const totalBalls = e.shotsPerSalvo * e.barrelsPerShot;
      hud.showToast(
        `NÍVEL ${e.level}! Cadência ${e.fireRatePerSec.toFixed(1)}/s • ${totalBalls} balas/salva`
      );
      void flushCaptainStats(false);
    }
  });
  events.on('ship:tierUp', (e) => {
    if (gameMode === 'playing' && e.isPlayer) {
      cameraCtrl.addTrauma(0.45);
      hud.showToast(`EVOLUÇÃO! Tier ${e.tier}: ${e.tierName}!`);
      void flushCaptainStats(false);
    }
  });
  events.on('dutchman:submerge', (e) => {
    triggerShipWeightImpactWave({
      x: e.x,
      z: e.z,
      mass: e.mass ?? 14,
      intensity: 0.9,
      kind: 'submerge',
    });
    if (gameMode === 'playing' && e.isPlayer) cameraCtrl.addTrauma(0.28);
  });
  events.on('dutchman:emerge', (e) => {
    triggerShipWeightImpactWave({
      x: e.x,
      z: e.z,
      mass: e.mass ?? 14,
      intensity: 1.05,
      kind: 'emerge',
    });
    if (gameMode === 'playing' && e.isPlayer) cameraCtrl.addTrauma(0.6);
  });
  events.on('barrel:exploded', (e) => {
    triggerShipWeightImpactWave({
      x: e.x,
      z: e.z,
      mass: 12,
      intensity: 0.9,
      kind: 'blast',
    });
    if (gameMode === 'playing' && playerShip) {
      const dist = Math.hypot(e.x - playerShip.x, e.z - playerShip.z);
      if (dist < 100) cameraCtrl.addTrauma(0.42 * (1 - dist / 100));
    }
  });
  events.on('mortar:impact', (e) => {
    triggerShipWeightImpactWave({
      x: e.x,
      z: e.z,
      mass: 10,
      intensity: 0.82,
      kind: 'blast',
    });
    if (gameMode === 'playing' && playerShip) {
      const dist = Math.hypot(e.x - playerShip.x, e.z - playerShip.z);
      if (dist < 110) cameraCtrl.addTrauma(0.34 * (1 - dist / 110));
    }
  });
  events.on('greekfire:burst', (e) => {
    triggerShipWeightImpactWave({
      x: e.x,
      z: e.z,
      mass: 9,
      intensity: 0.72,
      kind: 'blast',
    });
    if (gameMode === 'playing' && playerShip) {
      const dist = Math.hypot(e.x - playerShip.x, e.z - playerShip.z);
      if (dist < 100) cameraCtrl.addTrauma(0.3 * (1 - dist / 100));
    }
  });

  function applyDutchmanEmergeImpact(caster: ShipEntity): void {
    const emergeRadius = Math.max(12, caster.stats.effectiveLength * 1.55);
    const baseImpactDamage = Math.round(90 + caster.stats.level * 24 + caster.stats.mass * 10);
    events.emit('dutchman:emerge', {
      shipId: caster.id,
      x: caster.x,
      z: caster.z,
      radius: emergeRadius,
      scale: caster.renderedScale,
      isPlayer: caster.isPlayer,
      level: caster.stats.level,
      mass: caster.stats.mass,
      damage: baseImpactDamage,
    });

    for (let i = 0; i < ships.length; i++) {
      const target = ships[i];
      if (!target.alive || target.id === caster.id || target.isUntouchable) continue;

      const dx = target.x - caster.x;
      const dz = target.z - caster.z;
      const dist = Math.hypot(dx, dz);
      const hitLimit = emergeRadius + target.stats.hullRadius;
      if (dist > hitLimit) continue;

      const directFactor = dist < emergeRadius * 0.55 ? 1.0 : Math.max(0.6, 1 - (dist / hitLimit) * 0.4);
      const dmg = Math.round(baseImpactDamage * directFactor);

      if (target.isRemoteControlled) {
        target.hitFlash = 1.0;
        events.emit('ship:hit', {
          shipId: target.id,
          x: target.x,
          y: target.y + 1.4,
          z: target.z,
          damage: dmg,
          isPlayer: false,
        });
        handleOutgoingRemoteHit(target, dmg, target.x, target.z, caster.id);
        continue;
      }

      const res = target.applyLocalizedDamage(caster.x, target.y + 1.1, caster.z, dmg, 3.2);
      emitDestroyedBlocks(target, res.destroyed);

      const nx = dist > 0.01 ? dx / dist : Math.sin(caster.yaw);
      const nz = dist > 0.01 ? dz / dist : Math.cos(caster.yaw);
      const impulse = (18 + caster.stats.mass * 3) / Math.max(0.8, target.stats.mass * 0.7);
      target.vx += nx * impulse;
      target.vz += nz * impulse;
      target.roll += (Math.random() < 0.5 ? 1 : -1) * 0.45;

      events.emit('ship:hit', {
        shipId: target.id,
        x: target.x,
        y: target.y + 1.4,
        z: target.z,
        damage: dmg,
        isPlayer: target.isPlayer,
      });

      if (res.killed) {
        handleShipKilled(target, caster.id);
      }
    }
  }

  function handleShipKilled(victim: ShipEntity, killerId: number, killerPeerHashOverride?: number): void {
    const dropped = loot ? loot.spawnSuppliesFromShip(victim) : 0;
    overboardCrew?.spawnJumpFromShip(victim);

    if (gameMode === 'playing' && !victim.isPlayer && !victim.isRemotePlayer) {
      ai?.notifyBotKilled(victim);
      if (victim.isRankLeader && playerShip && killerId === playerShip.id) {
        hud.showToast(`☠ Man-o'-War ${victim.name} derrotado!`);
      }
    }

    const killer = ships.find((s) => s.id === killerId);
    if (killer && killer.id !== victim.id) {
      killer.shipsDefeated++;
      if (gameMode === 'playing' && killer.isPlayer) {
        const { gold: bountyGold, xp: bountyXp } = computeEliminationBounty(
          victim.stats.level,
          victim.isRemotePlayer
        );
        killer.gold += bountyGold;
        killer.factionXp += bountyXp;
        if (killer.alive) {
          killer.applyFieldRepair(0.18);
        }
        unsyncedKills++;
        unsyncedGold += bountyGold;
        unsyncedXp += bountyXp;
        void flushCaptainStats(false);
        hud.showToast(
          victim.isRankLeader
            ? `☠ Man-o'-War ${victim.name} eliminado! +${bountyGold}g · +${bountyXp} XP`
            : `☠ ${victim.name} eliminado! +${bountyGold}g · +${bountyXp} XP`
        );
      }
    }

    if (gameMode === 'playing' && victim.isPlayer) {
      localRoundStatus = 'eliminated';
      if (currentRound && !currentRound.eliminatedSessions.includes(mp.localSessionId)) {
        currentRound.eliminatedSessions.push(mp.localSessionId);
      }
      hud.showToast('☠ Leme do Capitão destruído! Aguardando a próxima rodada…');
      void flushCaptainStats(true);
    }

    if (gameMode === 'playing' && (victim.isPlayer || (!victim.isRemotePlayer && mp.isHost))) {
      const killerHash =
        killerPeerHashOverride ??
        (killer?.isPlayer
          ? mp.localPeerHash
          : killer?.isRemotePlayer
            ? killer.remotePeerHash
            : 0);
      mp.broadcastShipSunk(victim, killerHash, dropped);
    }

    events.emit('ship:sunk', {
      shipId: victim.id,
      x: victim.x,
      z: victim.z,
      isPlayer: victim.isPlayer,
      suppliesDropped: dropped,
      scale: victim.renderedScale,
      level: victim.stats.level,
      mass: victim.stats.mass,
    });
  }

  function findQuietRespawnSpot(
    originX: number,
    originZ: number,
    preferNearAnchor = false
  ): { x: number; z: number } {
    const chunkCache = new Map<string, ReturnType<typeof generateChunk>>();
    const getChunkColliders = (wx: number, wz: number) => {
      const cx = Math.floor(wx / WORLD_CONFIG.chunkSize);
      const cz = Math.floor(wz / WORLD_CONFIG.chunkSize);
      const out = [];
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const key = `${cx + dx},${cz + dz}`;
          let ch = chunkCache.get(key);
          if (!ch) {
            ch = generateChunk(cx + dx, cz + dz);
            chunkCache.set(key, ch);
          }
          for (const c of ch.colliders) out.push(c);
        }
      }
      return out;
    };

    // If online human captains are sailing in the Global Server, anchor respawn nearby (safe ~70..130m)
    // so captains always stay in the same live archipelago and quickly cross paths!
    let anchorX = originX;
    let anchorZ = originZ;
    let nearHumanMode = preferNearAnchor;
    if (!nearHumanMode) {
      const humans = mp.getRemoteHumanShips();
      if (humans.length > 0) {
        const pick = humans[Math.floor(Math.random() * humans.length)];
        anchorX = pick.x;
        anchorZ = pick.z;
        nearHumanMode = true;
      }
    }

    const maxArena = WORLD_CONFIG.arenaRadius - 40;
    const minDist = nearHumanMode ? 68 : 95;
    const maxDist = nearHumanMode ? 128 : 210;

    let bestSpot = {
      x: Math.max(-maxArena, Math.min(maxArena, anchorX + 82)),
      z: Math.max(-maxArena, Math.min(maxArena, anchorZ + 82)),
    };
    let bestSafetyScore = -Infinity;

    for (let attempt = 0; attempt < 48; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = minDist + Math.random() * (maxDist - minDist);
      let x = anchorX + Math.sin(angle) * dist;
      let z = anchorZ + Math.cos(angle) * dist;

      // Keep every spawn cleanly inside the bounded Global Sea Arena!
      const fromCenter = Math.hypot(x, z);
      if (fromCenter > maxArena) {
        const scale = maxArena / fromCenter;
        x *= scale;
        z *= scale;
      }

      const colliders = getChunkColliders(x, z);
      let minIslandGap = Infinity;
      for (let i = 0; i < colliders.length; i++) {
        const gap = Math.hypot(x - colliders[i].x, z - colliders[i].z) - colliders[i].radius;
        if (gap < minIslandGap) minIslandGap = gap;
      }
      if (minIslandGap < 24) continue;

      let nearWhirlpool = false;
      for (const wp of whirlpools.activeHazards) {
        if (Math.hypot(x - wp.x, z - wp.z) < wp.pullRadius + 24) {
          nearWhirlpool = true;
          break;
        }
      }
      if (nearWhirlpool) continue;

      let minShipDist = Infinity;
      let nearbyShips = 0;
      for (let i = 0; i < ships.length; i++) {
        const s = ships[i];
        if (!s.alive || s.isPlayer) continue;
        const d = Math.hypot(x - s.x, z - s.z);
        if (d < minShipDist) minShipDist = d;
        if (d < 56) nearbyShips++;
      }
      if (minShipDist < 48) continue; // Never spawn-kill inside cannon fire!

      const safetyScore = Math.min(180, minShipDist) - nearbyShips * 65 + Math.min(40, minIslandGap) * 0.4;
      if (safetyScore > bestSafetyScore) {
        bestSafetyScore = safetyScore;
        bestSpot = { x, z };
      }
    }

    return bestSpot;
  }

  function clearArenaState(): void {
    sound.stopReloadLoop();
    clearOceanShockwaves();
    clearWakeTrails();
    activeSkillAim = null;
    skillAimPreview?.hide();
    combat?.clearAll();
    skills?.clearAll();
    loot?.clearAll();
    whirlpools.clearAll();
    ai?.reset();
    ships = [];
    playerShip = null;
    showcaseShip = null;
    wasPlayerReloading = false;
    unsyncedKills = 0;
    unsyncedGold = 0;
    unsyncedXp = 0;
    currentRound = null;
    localRoundStatus = 'fighting';
    roundBroadcastTimer = 0;
    roundBotsSpawnedForNumber = 0;
    roundActiveSinceMs = 0;
    roundVictoryRewardedNumber = 0;
    spectateTargetShipId = null;
    awaitingHostSyncUntilMs = 0;
    dirtyBlockSyncIds.clear();
  }

  /** State 1: Unauthenticated — Live 3D pirate battle behind the Login / Sign-Up card */
  function startAttractBattle(): void {
    void mp.leaveRoom(ships);
    clearArenaState();
    setFlatOceanMode(false);
    ocean.setFlatCalmMode(false);
    shipyardDock?.setVisible(false);
    setWorldSeed(DEFAULT_SEA_ROOMS[0].world_seed);
    worldChunks.resetWorld();

    gameMode = 'attract';
    currentProfile = null;
    builderEditor?.setActive(false);
    input.setEnabled(false);
    hud.setGameplayVisible(false);
    hud.updateRoundView(null);
    shipyardScreen.hide();
    authScreen.show();

    attractFocusX = 0;
    attractFocusZ = 0;
    worldChunks.update(0, 0);
    ai?.spawnAttractBattleFleet(0, 0, ships, worldChunks.activeColliders);
    whirlpools.spawnInitialWhirlpools(0, 0, worldChunks.activeColliders);
    cameraCtrl.snapTo(0, 0, 0.4, 8);
    authScreen.updateLiveBattleBadge(ships.length);
  }

  /** State 2: Authenticated 3D Voxel Shipyard Drydock — Wave-free calm harbor for modular ship building! */
  function startShipyardCustomization(profile: CaptainProfile): void {
    void mp.leaveRoom(ships);
    clearArenaState();
    setFlatOceanMode(true);
    ocean.setFlatCalmMode(true);
    setWorldSeed(DEFAULT_SEA_ROOMS[0].world_seed);
    worldChunks.resetWorld(); // Keep shipyard harbor clean with zero colliding sea islands!

    gameMode = 'customize';
    currentProfile = profile;
    showcaseOrbitOffset = 0;
    cameraCtrl.resetShowcaseZoom();
    input.setEnabled(false);
    hud.setGameplayVisible(false);
    hud.updateRoundView(null);
    authScreen.hide();

    // Place the player's own 3D modular ship dead-center & level inside the calm timber drydock slipway!
    const bp = getActiveBlueprintForProfile(profile, profile.faction_id);
    showcaseShip = new ShipEntity(true, 0, 0, 0, 0, {
      name: profile.captain_name,
      flag: profile.flag_config,
      shipStyle: profile.ship_config,
      faction: profile.faction_id,
      blueprint: bp,
      unlockedTechs: profile.unlocked_techs[profile.faction_id],
    });
    showcaseShip.isRemoteControlled = true;
    showcaseShip.y = 0;
    showcaseShip.pitch = 0;
    showcaseShip.roll = 0;
    showcaseShip.snapshotPrevTransform();
    ships = [showcaseShip];

    shipyardDock?.setVisible(true, profile.faction_id);
    builderEditor?.setActive(true);
    shipyardScreen.show(profile);
  }

  /** Spawns local player's fresh intact modular warship for a new Last-Ship-Standing round */
  function spawnLocalShipForRound(slotIdx: number, totalHumans: number): void {
    if (!currentProfile) return;
    if (playerShip) {
      const oldIdx = ships.indexOf(playerShip);
      if (oldIdx !== -1) ships.splice(oldIdx, 1);
      playerShip = null;
    }

    const baseAngle = (slotIdx / Math.max(1, totalHumans)) * Math.PI * 2 + 0.35;
    const spot = findQuietRespawnSpot(
      Math.sin(baseAngle) * 32,
      Math.cos(baseAngle) * 32,
      true
    );
    const activeBp = getActiveBlueprintForProfile(currentProfile, currentProfile.faction_id);
    const spawnYaw = Math.atan2(-spot.x, -spot.z);
    playerShip = new ShipEntity(true, spot.x, spot.z, spawnYaw, 0, {
      name: currentProfile.captain_name,
      flag: currentProfile.flag_config,
      shipStyle: currentProfile.ship_config,
      faction: currentProfile.faction_id,
      blueprint: activeBp,
      unlockedTechs: currentProfile.unlocked_techs[currentProfile.faction_id],
    });
    ships.push(playerShip);
    localRoundStatus = 'fighting';
    wasPlayerReloading = false;
    spectateTargetShipId = null;

    worldChunks.update(playerShip.x, playerShip.z);
    cameraCtrl.snapTo(playerShip.x, playerShip.z, playerShip.yaw, playerShip.stats.effectiveLength);
  }

  /** Applies an authoritative RoundStatePayload identically on Sea Host and Peers */
  function applyRoundStateLocally(incoming: RoundStatePayload): void {
    const prevRoundNum = currentRound?.roundNumber ?? 0;
    const prevPhase = currentRound?.phase ?? null;
    const isNewRound = incoming.roundNumber !== prevRoundNum;

    currentRound = {
      ...incoming,
      participantSessions: [...incoming.participantSessions],
      eliminatedSessions: [...incoming.eliminatedSessions],
    };

    const localInRound = currentRound.participantSessions.includes(mp.localSessionId);

    if (isNewRound) {
      // Latecomer joining an ALREADY STARTED match -> stay strictly as spectator without wiping live ships!
      if (prevRoundNum === 0 && !localInRound) {
        localRoundStatus = 'waiting_queue';
        if (playerShip) {
          const idx = ships.indexOf(playerShip);
          if (idx !== -1) ships.splice(idx, 1);
          playerShip = null;
        }
        spectateTargetShipId = null;
        const watchShip = resolveSpectateShip();
        if (watchShip) {
          worldChunks.update(watchShip.x, watchShip.z);
          cameraCtrl.snapTo(watchShip.x, watchShip.z, watchShip.yaw, watchShip.stats.effectiveLength);
        }
        hud.showToast(
          `👁 Partida #${currentRound.roundNumber} em andamento — Assistindo até reiniciar!`
        );
      } else {
        // Fresh round launch / automatic restart: clear old wrecks & spawn all participants cleanly!
        sound.stopReloadLoop();
        clearOceanShockwaves();
        clearWakeTrails();
        activeSkillAim = null;
        skillAimPreview?.hide();
        combat?.clearAll();
        skills?.clearAll();
        whirlpools.clearAll();
        ai?.reset();
        mp.resetRoundEntities(ships);
        ships.length = 0;
        playerShip = null;
        roundBotsSpawnedForNumber = 0;
        spectateTargetShipId = null;
        worldChunks.update(0, 0);
        whirlpools.spawnInitialWhirlpools(0, 0, worldChunks.activeColliders);

        if (localInRound && currentRound.phase !== 'ended') {
          const slotIdx = Math.max(0, currentRound.participantSessions.indexOf(mp.localSessionId));
          spawnLocalShipForRound(slotIdx, currentRound.participantSessions.length);
          hud.showToast(`⚔ Rodada #${currentRound.roundNumber} — Prepare-se para a batalha!`);
        } else {
          localRoundStatus = 'waiting_queue';
          hud.showToast(
            `👁 Partida #${currentRound.roundNumber} em andamento — Assistindo até reiniciar!`
          );
        }
      }
    } else if (
      currentRound.phase === 'countdown' &&
      localInRound &&
      !playerShip
    ) {
      const slotIdx = Math.max(0, currentRound.participantSessions.indexOf(mp.localSessionId));
      spawnLocalShipForRound(slotIdx, currentRound.participantSessions.length);
    } else if (!localInRound) {
      // Strictly keep any non-participant in Spectator mode (strip any accidental pre-sync ship/bots!)
      localRoundStatus = 'waiting_queue';
      if (playerShip) {
        const idx = ships.indexOf(playerShip);
        if (idx !== -1) ships.splice(idx, 1);
        playerShip = null;
      }
      if (!mp.isHost) {
        for (let i = ships.length - 1; i >= 0; i--) {
          if (!ships[i].isPlayer && !ships[i].isRemotePlayer && !ships[i].isRemoteControlled) {
            ships.splice(i, 1);
          }
        }
      }
    }

    // Countdown -> Active transition: launch battle & spawn Host's round bot fleet!
    if (currentRound.phase === 'active' && prevPhase !== 'active') {
      roundActiveSinceMs = performance.now();
      if (mp.isHost && roundBotsSpawnedForNumber !== currentRound.roundNumber) {
        roundBotsSpawnedForNumber = currentRound.roundNumber;
        const baseBots = sceneManager.isTouchDevice ? 5 : 7;
        const humanParticipants = currentRound.participantSessions.length;
        const botCount = Math.max(humanParticipants <= 1 ? 4 : 2, baseBots - Math.max(0, humanParticipants - 1));
        ai?.spawnRoundFleet(0, 0, ships, worldChunks.activeColliders, botCount);
      }
      if (localRoundStatus === 'fighting') {
        hud.showToast(`🔥 RODADA #${currentRound.roundNumber} COMEÇOU! Último navio de pé vence!`);
      }
    }

    // Active -> Ended transition: announce winner & immediately prepare automatic match restart (NO free victory Gold/XP!)
    if (currentRound.phase === 'ended' && prevPhase !== 'ended') {
      activeSkillAim = null;
      skillAimPreview?.hide();
      if (roundVictoryRewardedNumber !== currentRound.roundNumber) {
        roundVictoryRewardedNumber = currentRound.roundNumber;
        if (currentRound.winnerSessionId === mp.localSessionId) {
          hud.showToast(`🏆 VITÓRIA NA RODADA #${currentRound.roundNumber}! Reiniciando partida…`);
        } else if (currentRound.winnerName) {
          hud.showToast(`🏆 ${currentRound.winnerName} venceu a Rodada #${currentRound.roundNumber}! Reiniciando…`);
        }
      }
      void flushCaptainStats(true);
    }
  }

  /** Sea Host creates a brand-new automatic Last-Ship-Standing round including ALL waiting spectators! */
  function hostCreateRound(roundNumber: number): void {
    const allHumans = mp.getAllHumanSessionIds();
    const nextRound: RoundStatePayload = {
      roundNumber,
      phase: 'countdown',
      phaseEndsAtMs: Date.now() + 1800,
      participantSessions: allHumans.length > 0 ? allHumans : [mp.localSessionId],
      eliminatedSessions: [],
      winnerName: '',
      winnerFaction: 'corsairs',
      winnerSessionId: '',
      aliveTotal: Math.max(1, allHumans.length),
      waitingCount: 0,
    };
    applyRoundStateLocally(nextRound);
    mp.broadcastRoundState(nextRound);
    roundBroadcastTimer = 0.7;
  }

  /** Sea Host advances countdown -> active -> brief victory flash (1.5s) -> automatic match restart! */
  function tickHostRoundManager(dt: number): void {
    if (!mp.isHost) return;

    if (!currentRound) {
      // Wait for Realtime SUBSCRIBED + Host discovery grace window before auto-creating Round #1!
      if (mp.isConfigured && !mp.isConnected && performance.now() < awaitingHostSyncUntilMs) {
        return;
      }
      if (performance.now() >= awaitingHostSyncUntilMs) {
        hostCreateRound(1);
      }
      return;
    }

    const nowEpoch = Date.now();
    const allHumans = mp.getAllHumanSessionIds();

    if (currentRound.phase === 'countdown') {
      // Let any captain arriving during the brief pre-start countdown join this round immediately!
      for (const sid of allHumans) {
        if (!currentRound.participantSessions.includes(sid)) {
          currentRound.participantSessions.push(sid);
        }
      }
      currentRound.aliveTotal = Math.max(
        currentRound.participantSessions.length,
        ships.filter((s) => s.alive).length
      );
      currentRound.waitingCount = 0;

      if (nowEpoch >= currentRound.phaseEndsAtMs) {
        const activeState: RoundStatePayload = {
          ...currentRound,
          phase: 'active',
          phaseEndsAtMs: 0,
        };
        applyRoundStateLocally(activeState);
        if (currentRound) {
          currentRound.aliveTotal = ships.filter((s) => s.alive).length;
          mp.broadcastRoundState(currentRound);
        }
        roundBroadcastTimer = 0.7;
        return;
      }
    } else if (currentRound.phase === 'active') {
      const aliveShips = ships.filter((s) => s.alive);
      const waitingCount = allHumans.filter(
        (sid) => !currentRound!.participantSessions.includes(sid)
      ).length;
      currentRound.aliveTotal = aliveShips.length;
      currentRound.waitingCount = waitingCount;

      // Round ends as soon as only 1 surviving ship remains -> 1.5s victory flash & AUTOMATIC match restart!
      if (performance.now() - roundActiveSinceMs > 2000 && aliveShips.length <= 1) {
        const winner = aliveShips[0] ?? null;
        const endedState: RoundStatePayload = {
          ...currentRound,
          phase: 'ended',
          phaseEndsAtMs: nowEpoch + 1500,
          winnerName: winner ? winner.name : 'Empate Naval',
          winnerFaction: winner ? winner.faction : 'corsairs',
          winnerSessionId: winner
            ? winner.isPlayer
              ? mp.localSessionId
              : winner.isRemotePlayer
                ? (winner.remoteSessionId ?? '')
                : ''
            : '',
          aliveTotal: aliveShips.length,
          waitingCount,
        };
        applyRoundStateLocally(endedState);
        if (currentRound) mp.broadcastRoundState(currentRound);
        roundBroadcastTimer = 0.6;
        return;
      }
    } else if (currentRound.phase === 'ended') {
      currentRound.waitingCount = allHumans.filter(
        (sid) => !currentRound!.participantSessions.includes(sid)
      ).length;
      if (nowEpoch >= currentRound.phaseEndsAtMs) {
        hostCreateRound(currentRound.roundNumber + 1);
        return;
      }
    }

    roundBroadcastTimer -= dt;
    if (roundBroadcastTimer <= 0) {
      roundBroadcastTimer = 0.8;
      mp.broadcastRoundState(currentRound);
    }
  }

  /** State 3: Live Global Multiplayer Server — Auto-create round OR spectate Waiting Queue if already started! */
  async function startGameplayForCaptain(profile: CaptainProfile): Promise<void> {
    if (gameMode === 'playing' && currentProfile?.id === profile.id) return;

    const rooms = await mp.fetchRooms();
    const globalRoom = rooms.find((r) => r.id === GLOBAL_ROOM_ID) ?? rooms[0] ?? DEFAULT_SEA_ROOMS[0];

    await mp.leaveRoom(ships);
    clearArenaState();
    setFlatOceanMode(false);
    ocean.setFlatCalmMode(false);
    shipyardDock?.setVisible(false);

    setWorldSeed(globalRoom.world_seed);
    worldChunks.resetWorld();

    gameMode = 'playing';
    currentProfile = profile;
    builderEditor?.setActive(false);
    hud.setAccountProfile(profile);
    authScreen.hide();
    shipyardScreen.hide();
    hud.setGameplayVisible(true);
    input.setEnabled(true);

    hasCursorAim = false;
    lastTouchAimHeld = false;
    localRoundStatus = 'waiting_queue';
    worldChunks.update(0, 0);
    cameraCtrl.snapTo(0, 0, 0.4, 9);

    // Wait for Realtime SUBSCRIBED (up to 5.5s offline fallback) before checking whether an active match is running!
    awaitingHostSyncUntilMs = performance.now() + (mp.isConfigured ? 5500 : 350);
    await mp.joinRoom(globalRoom.id, profile, ships);
    hud.updateNetworkStatus(mp.getHudStatus());
    hud.showToast(
      `${FACTIONS[profile.faction_id].badgeIcon} ${FACTIONS[profile.faction_id].name} — Sincronizando partida…`
    );
  }

  async function handleSignOut(): Promise<void> {
    await flushCaptainStats(false);
    await mp.leaveRoom(ships);
    await auth.signOut();
    if (gameMode !== 'attract') {
      startAttractBattle();
    }
  }

  auth.onAuthStateChange((event, session) => {
    if (event === 'TOKEN_REFRESHED' && session?.access_token) {
      void mp.refreshRealtimeAuth(session.access_token);
    } else if (event === 'SIGNED_OUT' && gameMode !== 'attract') {
      startAttractBattle();
    } else if (event === 'SIGNED_IN' && session?.user && gameMode === 'attract' && !currentProfile) {
      void auth.fetchOrCreateProfile(session.user).then((profile) => {
        if (gameMode === 'attract') {
          startShipyardCustomization(profile);
        }
      });
    }
  });

  // Returning signed-in captain lands in the 3D Shipyard Customization Lobby before spawning!
  const restoredProfile = await sessionPromise;
  if (restoredProfile) {
    startShipyardCustomization(restoredProfile);
  } else {
    startAttractBattle();
  }
  hud.hideLoading();

  // Fixed-timestep simulation loop + smooth animation frame
  let lastTime = performance.now();
  let accumulator = 0;
  let simTime = 0;

  function tickAttractSimulation(dt: number): void {
    simTime = wrapOceanTime(simTime + dt);
    updateOceanShockwaves(dt);

    worldChunks.update(attractFocusX, attractFocusZ);

    camRightVec.set(1, 0, 0).applyQuaternion(sceneManager.camera.quaternion);
    const rightLen = Math.hypot(camRightVec.x, camRightVec.z) || 1;
    sound.setListener(
      attractFocusX,
      attractFocusZ,
      camRightVec.x / rightLen,
      camRightVec.z / rightLen,
      false
    );

    ai?.updateAttractBattle(
      dt,
      attractFocusX,
      attractFocusZ,
      ships,
      loot ? loot.drops : [],
      worldChunks.activeColliders,
      whirlpools.activeHazards,
      handleAiSkillCast
    );

    let leader: ShipEntity | null = null;
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      if (!s.alive) continue;
      if (
        !leader ||
        s.shipsDefeated > leader.shipsDefeated ||
        (s.shipsDefeated === leader.shipsDefeated && s.metrics.totalCpu > leader.metrics.totalCpu)
      ) {
        leader = s;
      }
    }
    for (let i = 0; i < ships.length; i++) {
      ships[i].isRankLeader = leader !== null && ships[i].id === leader.id;
    }

    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      const repairRes = s.tickCrewRegeneration(dt);
      if (repairRes.repairedBlocks.length > 0) {
        emitRepairedBlocks(s, repairRes.repairedBlocks);
      }
      const ev = updateShipMovement(s, dt, simTime, worldChunks.activeColliders);
      if (ev.dutchmanSubmerged) {
        events.emit('dutchman:submerge', {
          shipId: s.id,
          x: s.x,
          z: s.z,
          scale: s.renderedScale,
          isPlayer: false,
          level: s.stats.level,
          mass: s.stats.mass,
        });
      }
      if (ev.dutchmanEmerged) {
        applyDutchmanEmergeImpact(s);
      }
      if (ev.landing) {
        events.emit('water:splash', {
          x: s.x,
          z: s.z,
          scale: ev.landing.splashIntensity * (0.75 + s.renderedScale * 0.25),
          source: 'jump',
          fallHeight: ev.landing.fallHeight,
          impactSpeed: ev.landing.impactSpeed,
          shipMass: s.stats.mass,
          level: s.stats.level,
        });
      }
    }
    updateWakeTrails(dt, ships);

    whirlpools.update(
      dt,
      simTime,
      ships,
      loot ? loot.drops : [],
      attractFocusX,
      attractFocusZ,
      worldChunks.activeColliders,
      handleShipKilled
    );

    combat?.updateWeapons(ships, dt);
    combat?.updateProjectiles(dt, simTime, ships, worldChunks.activeColliders, handleShipKilled);
    skills?.update(dt, simTime, ships, combat ? combat.projectiles : [], handleShipKilled);
    collisions.update(dt, ships, worldChunks.activeColliders, handleShipKilled);
    loot?.update(dt, simTime, ships, attractFocusX, attractFocusZ, worldChunks.activeColliders);

    attractBadgeTimer -= dt;
    if (attractBadgeTimer <= 0) {
      attractBadgeTimer = 0.7;
      const aliveCount = ships.reduce((acc, s) => acc + (s.alive ? 1 : 0), 0);
      authScreen.updateLiveBattleBadge(aliveCount);
    }
  }

  function tickCustomizeSimulation(dt: number): void {
    simTime = wrapOceanTime(simTime + dt);
    if (!showcaseShip) return;
    // Completely calm, wave-free Shipyard drydock: ship stays 100% level & centered for pixel-accurate voxel snapping!
    showcaseShip.x = 0;
    showcaseShip.y = 0;
    showcaseShip.z = 0;
    showcaseShip.vx = 0;
    showcaseShip.vz = 0;
    showcaseShip.vy = 0;
    showcaseShip.yaw = 0;
    showcaseShip.pitch = 0;
    showcaseShip.roll = 0;
    showcaseShip.heaveDip = 0;
    showcaseShip.pitchVel = 0;
    showcaseShip.rollVel = 0;
    showcaseShip.heaveDipVel = 0;
    showcaseShip.snapshotPrevTransform();
  }

  function tickGameplaySimulation(dt: number): void {
    simTime = mp.getSyncedWaveTime();
    updateOceanShockwaves(dt);

    // Advance Last-Ship-Standing round state machine on the Sea Host
    tickHostRoundManager(dt);

    const sampled = input.sample();
    if (sampled.cameraToggleJustPressed) {
      const nextMode = cameraCtrl.toggleMode();
      hud.showToast(
        nextMode === 'isometric'
          ? '🎥 Câmera Fixa (Bússola)'
          : sceneManager.isTouchDevice
            ? '🎥 Câmera Perseguição (Leme)'
            : '🎥 Câmera Perseguição'
      );
    }
    cameraCtrl.adjustZoom(input.consumeZoomDelta());

    lastTouchAimHeld = sampled.touchAimHeld;
    if (sampled.usePointerSide) {
      lastPointerNdcX = sampled.pointerNdcX;
      lastPointerNdcY = sampled.pointerNdcY;
      hasCursorAim = true;
    }

    const combatOpen = currentRound?.phase === 'active';

    if (playerShip && playerShip.alive) {
      const hasKbMove = sampled.throttle !== 0 || sampled.steer !== 0;
      if (sampled.joyActive && !hasKbMove) {
        const joyMag = Math.hypot(sampled.joyX, sampled.joyY);
        if (joyMag > 0.08) {
          if (cameraCtrl.mode === 'chase') {
            playerShip.inputSteer = Math.max(-1, Math.min(1, -sampled.joyX * 1.15));
            playerShip.inputThrottle = Math.max(-1, Math.min(1, sampled.joyY * 1.2));
          } else {
            camRightVec.set(1, 0, 0).applyQuaternion(sceneManager.camera.quaternion);
            const rLen = Math.hypot(camRightVec.x, camRightVec.z) || 1;
            const rX = camRightVec.x / rLen;
            const rZ = camRightVec.z / rLen;
            const fX = rZ;
            const fZ = -rX;

            const worldDirX = rX * sampled.joyX + fX * sampled.joyY;
            const worldDirZ = rZ * sampled.joyX + fZ * sampled.joyY;
            const targetYaw = Math.atan2(worldDirX, worldDirZ);
            let diff = targetYaw - playerShip.yaw;
            diff = ((((diff + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;

            playerShip.inputSteer = Math.max(-1, Math.min(1, diff * 2.4));
            playerShip.inputThrottle = Math.min(1, joyMag * 1.15);
          }
        } else {
          playerShip.inputSteer = 0;
          playerShip.inputThrottle = 0;
        }
      } else {
        playerShip.inputThrottle = sampled.throttle;
        playerShip.inputSteer = sampled.steer;
      }

      // Weapons & skills unlock once the round countdown finishes and battle begins!
      playerShip.inputFire = combatOpen ? sampled.fireHeld : false;
      playerShip.inputReload = combatOpen ? sampled.reloadJustPressed : false;

      if (combatOpen) {
        if (sampled.skill1JustPressed) triggerPlayerDutchman();
        if (sampled.skill2JustPressed) triggerPlayerBarrels();
        if (sampled.skill3JustPressed) triggerPlayerMortars();
        if (sampled.skill4JustPressed) triggerPlayerGhostMist();
        if (sampled.skill5JustPressed) triggerPlayerGreekFire();
      }

      if (sceneManager.isTouchDevice) {
        const nearestEnemy = findNearestEnemyShip(playerShip, 240);
        if (nearestEnemy) {
          const leadX = nearestEnemy.x + nearestEnemy.vx * 0.2;
          const leadZ = nearestEnemy.z + nearestEnemy.vz * 0.2;
          const dx = leadX - playerShip.x;
          const dz = leadZ - playerShip.z;
          playerShip.aimOverrideYaw = Math.atan2(dx, dz);
          const portX = Math.cos(playerShip.yaw);
          const portZ = -Math.sin(playerShip.yaw);
          playerShip.aimSide = dx * portX + dz * portZ >= 0 ? 1 : -1;
        } else {
          playerShip.aimOverrideYaw = null;
          if (sampled.sideFlipJustPressed) {
            playerShip.aimSide = playerShip.aimSide === 1 ? -1 : 1;
          }
        }
      } else {
        playerShip.aimOverrideYaw = null;
        if (sampled.sideFlipJustPressed) {
          playerShip.aimSide = playerShip.aimSide === 1 ? -1 : 1;
          hasCursorAim = false;
        } else if (sampled.sideOverride !== 0) {
          playerShip.aimSide = sampled.sideOverride;
          hasCursorAim = false;
        } else if (sampled.usePointerSide) {
          pointerNdc.set(sampled.pointerNdcX, sampled.pointerNdcY);
          raycaster.setFromCamera(pointerNdc, sceneManager.camera);
          if (raycaster.ray.intersectPlane(oceanPlane, cursorWorld)) {
            const dx = cursorWorld.x - playerShip.x;
            const dz = cursorWorld.z - playerShip.z;
            const portX = Math.cos(playerShip.yaw);
            const portZ = -Math.sin(playerShip.yaw);
            playerShip.aimSide = dx * portX + dz * portZ >= 0 ? 1 : -1;
          }
        }
      }
    } else if (playerShip) {
      playerShip.inputThrottle = 0;
      playerShip.inputSteer = 0;
      playerShip.inputFire = false;
      playerShip.inputReload = false;
    }

    const activeSpec = !playerShip || !playerShip.alive ? resolveSpectateShip() : null;
    const focusX = playerShip && playerShip.alive ? playerShip.x : activeSpec ? activeSpec.x : 0;
    const focusZ = playerShip && playerShip.alive ? playerShip.z : activeSpec ? activeSpec.z : 0;

    camRightVec.set(1, 0, 0).applyQuaternion(sceneManager.camera.quaternion);
    const rightLen = Math.hypot(camRightVec.x, camRightVec.z) || 1;
    sound.setListener(
      focusX,
      focusZ,
      camRightVec.x / rightLen,
      camRightVec.z / rightLen,
      Boolean(playerShip && playerShip.alive && playerShip.isUnderwater)
    );

    worldChunks.update(focusX, focusZ);

    if (mp.isHost) {
      if (combatOpen) {
        ai?.updateRound(
          dt,
          0,
          0,
          ships,
          worldChunks.activeColliders,
          whirlpools.activeHazards,
          handleAiSkillCast
        );
      }
    } else {
      for (let i = ships.length - 1; i >= 0; i--) {
        const s = ships[i];
        if (!s.isPlayer && !s.isRemotePlayer && !s.isRemoteControlled && !s.alive && s.sinkProgress >= 1) {
          ships.splice(i, 1);
        }
      }
    }

    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      const repairRes = s.tickCrewRegeneration(dt);
      if (repairRes.repairedBlocks.length > 0) {
        emitRepairedBlocks(s, repairRes.repairedBlocks);
      }
      if (repairRes.rebuiltAny) {
        dirtyBlockSyncIds.add(s.id);
      }
      const moveEvents = updateShipMovement(s, dt, simTime, worldChunks.activeColliders);
      if (moveEvents.dutchmanSubmerged) {
        events.emit('dutchman:submerge', {
          shipId: s.id,
          x: s.x,
          z: s.z,
          scale: s.renderedScale,
          isPlayer: s.isPlayer,
          level: s.stats.level,
          mass: s.stats.mass,
        });
      }
      if (moveEvents.dutchmanEmerged) {
        if (s.isRemoteControlled) {
          events.emit('dutchman:emerge', {
            shipId: s.id,
            x: s.x,
            z: s.z,
            radius: Math.max(12, s.stats.effectiveLength * 1.55),
            scale: s.renderedScale,
            isPlayer: false,
            level: s.stats.level,
            mass: s.stats.mass,
            damage: 0,
          });
        } else {
          applyDutchmanEmergeImpact(s);
        }
      }
      if (moveEvents.landing) {
        events.emit('water:splash', {
          x: s.x,
          z: s.z,
          scale: moveEvents.landing.splashIntensity * (0.75 + s.renderedScale * 0.25),
          source: 'jump',
          fallHeight: moveEvents.landing.fallHeight,
          impactSpeed: moveEvents.landing.impactSpeed,
          shipMass: s.stats.mass,
          level: s.stats.level,
        });
        if (s.isPlayer) {
          cameraCtrl.addTrauma(Math.min(0.45, 0.08 + moveEvents.landing.fallHeight * 0.055));
        }
      }
    }
    updateWakeTrails(dt, ships);

    mp.tick(dt, playerShip, ships);

    whirlpools.update(
      dt,
      simTime,
      combatOpen ? ships : [],
      [],
      focusX,
      focusZ,
      worldChunks.activeColliders,
      handleShipKilled
    );

    if (combatOpen) {
      combat?.updateWeapons(ships, dt, (firedShip) => {
        if (firedShip.isPlayer || (!firedShip.isRemotePlayer && mp.isHost)) {
          mp.broadcastCannonFire(firedShip);
        }
      });
    }
    if (playerShip && !wasPlayerReloading && playerShip.isReloading && playerShip.alive) {
      sound.startReloadLoop(playerShip.reloadTimer);
    } else if (wasPlayerReloading && (!playerShip || !playerShip.isReloading || !playerShip.alive)) {
      if (playerShip && playerShip.alive) {
        sound.playReloadReady();
      } else {
        sound.stopReloadLoop();
      }
    }
    wasPlayerReloading = Boolean(playerShip && playerShip.isReloading);

    combat?.updateProjectiles(
      dt,
      simTime,
      ships,
      worldChunks.activeColliders,
      handleShipKilled,
      handleOutgoingRemoteHit
    );
    skills?.update(
      dt,
      simTime,
      ships,
      combat ? combat.projectiles : [],
      handleShipKilled,
      handleOutgoingRemoteHit
    );
    collisions.update(
      dt,
      ships,
      worldChunks.activeColliders,
      handleShipKilled,
      handleOutgoingRemoteHit
    );

    // Flush batched block-destruction visual sync to remote peers
    if (dirtyBlockSyncIds.size > 0) {
      for (const sid of dirtyBlockSyncIds) {
        const s = ships.find((x) => x.id === sid);
        if (s && (s.isPlayer || (!s.isRemotePlayer && mp.isHost))) {
          mp.broadcastBlockDamage(s);
        }
      }
      dirtyBlockSyncIds.clear();
    }

    netHudTimer -= dt;
    if (netHudTimer <= 0) {
      netHudTimer = 0.25;
      hud.updateNetworkStatus(mp.getHudStatus());
      if (currentRound) {
        const specShip = localRoundStatus !== 'fighting' ? resolveSpectateShip() : null;
        hud.updateRoundView({
          round: currentRound,
          localStatus: localRoundStatus,
          spectatingName: specShip ? specShip.name : null,
          localWon: currentRound.winnerSessionId === mp.localSessionId,
        });
      } else if (localRoundStatus === 'waiting_queue') {
        const specShip = resolveSpectateShip();
        hud.updateRoundView({
          round: {
            roundNumber: 1,
            phase: 'active',
            phaseEndsAtMs: 0,
            participantSessions: [],
            eliminatedSessions: [],
            winnerName: '',
            winnerFaction: 'corsairs',
            winnerSessionId: '',
            aliveTotal: ships.filter((s) => s.alive).length,
            waitingCount: 1,
          },
          localStatus: 'waiting_queue',
          spectatingName: specShip ? specShip.name : null,
          localWon: false,
        });
      }
    }
  }

  function frame(now: number): void {
    requestAnimationFrame(frame);
    const frameDt = Math.min(0.08, (now - lastTime) / 1000);
    lastTime = now;
    sceneManager.updateDynamicResolution(frameDt);

    accumulator = Math.min(accumulator + frameDt, FIXED_DT * 5);
    while (accumulator >= FIXED_DT) {
      accumulator -= FIXED_DT;
      for (let i = 0; i < ships.length; i++) {
        ships[i].snapshotPrevTransform();
      }
      try {
        if (gameMode === 'attract') {
          tickAttractSimulation(FIXED_DT);
        } else if (gameMode === 'customize') {
          tickCustomizeSimulation(FIXED_DT);
        } else {
          tickGameplaySimulation(FIXED_DT);
        }
      } catch (err) {
        console.error('[Simulation] Erro capturado no tick:', err);
      }
    }

    const renderAlpha = Math.max(0, Math.min(1, accumulator / FIXED_DT));

    if (gameMode === 'attract') {
      const renderTime = wrapOceanTime(simTime + accumulator);
      const focus = cameraCtrl.updateAttractCamera(sceneManager.camera, frameDt, renderTime, ships);
      attractFocusX = focus.focusX;
      attractFocusZ = focus.focusZ;

      ocean.update(renderTime, attractFocusX, attractFocusZ, worldChunks.activeColliders, ships);
      shipRenderer.sync(
        ships,
        null,
        sceneManager.camera,
        renderTime,
        true,
        worldChunks.activeColliders,
        renderAlpha
      );
      overboardCrew?.update(frameDt, renderTime);
      vfx.update(
        frameDt,
        renderTime,
        ships,
        combat ? combat.projectiles : [],
        skills ? skills.mortars : [],
        skills ? skills.thrownGreekBarrels : [],
        skills ? skills.greekFireZones : []
      );
      sceneManager.updateSunTarget(attractFocusX, attractFocusZ, 16);
      sceneManager.render();
      return;
    }

    if (gameMode === 'customize') {
      if (!showcaseShip) return;
      const renderTime = wrapOceanTime(simTime + accumulator);
      cameraCtrl.updateShowcaseCamera(
        sceneManager.camera,
        frameDt,
        renderTime,
        showcaseShip.x,
        showcaseShip.z,
        showcaseShip.stats.effectiveLength,
        showcaseOrbitOffset
      );
      shipyardDock?.update(renderTime);
      ocean.update(renderTime, 0, 0, undefined, undefined);
      shipRenderer.sync(
        ships,
        showcaseShip,
        sceneManager.camera,
        renderTime,
        true,
        undefined,
        1.0,
        true
      );
      const pick = shipRenderer.getShipPickData(showcaseShip.id);
      if (pick && builderEditor) {
        builderEditor.syncShipTransform(pick.root);
      }
      sceneManager.updateSunTarget(0, 0, 18);
      sceneManager.render();
      return;
    }

    // Playing mode (either actively commanding our modular warship OR spectating from Waiting Queue / Eliminated!)
    const renderWaveTime = mp.getSyncedWaveTime();
    const followShip = playerShip && playerShip.alive ? playerShip : resolveSpectateShip();

    if (!followShip) {
      const focus = cameraCtrl.updateAttractCamera(sceneManager.camera, frameDt, renderWaveTime, ships);
      ocean.update(renderWaveTime, focus.focusX, focus.focusZ, worldChunks.activeColliders, ships);
      shipRenderer.sync(
        ships,
        playerShip,
        sceneManager.camera,
        renderWaveTime,
        true,
        worldChunks.activeColliders,
        renderAlpha
      );
      overboardCrew?.update(frameDt, renderWaveTime);
      vfx.update(
        frameDt,
        renderWaveTime,
        ships,
        combat ? combat.projectiles : [],
        skills ? skills.mortars : [],
        skills ? skills.thrownGreekBarrels : [],
        skills ? skills.greekFireZones : []
      );
      sceneManager.updateSunTarget(focus.focusX, focus.focusZ, 16);
      hud.update(playerShip, ships, sceneManager.camera);
      sceneManager.render();
      return;
    }

    // Smooth sub-millisecond synchronized global wave clock + interpolated camera target
    const pDx = followShip.x - followShip.prevX;
    const pDz = followShip.z - followShip.prevZ;
    const camAlpha = pDx * pDx + pDz * pDz > 900 ? 1 : renderAlpha;
    const camShipX = followShip.prevX + pDx * camAlpha;
    const camShipZ = followShip.prevZ + pDz * camAlpha;
    const rawCamDyaw = followShip.yaw - followShip.prevYaw;
    const shortCamDyaw =
      ((((rawCamDyaw + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
    const camShipYaw = followShip.prevYaw + shortCamDyaw * camAlpha;

    const isControlling = Boolean(playerShip && playerShip.alive && followShip.id === playerShip.id);

    ocean.update(renderWaveTime, camShipX, camShipZ, worldChunks.activeColliders, ships);
    shipRenderer.sync(
      ships,
      isControlling ? playerShip : null,
      sceneManager.camera,
      renderWaveTime,
      !isControlling,
      worldChunks.activeColliders,
      renderAlpha
    );
    if (isControlling && playerShip) {
      skillAimPreview?.update(activeSkillAim, playerShip, renderWaveTime, worldChunks.activeColliders);
    } else {
      skillAimPreview?.hide();
    }
    overboardCrew?.update(frameDt, renderWaveTime);
    vfx.update(
      frameDt,
      renderWaveTime,
      ships,
      combat ? combat.projectiles : [],
      skills ? skills.mortars : [],
      skills ? skills.thrownGreekBarrels : [],
      skills ? skills.greekFireZones : []
    );
    const broadsideDir = followShip.getBroadsideDir(followShip.aimSide);
    cameraCtrl.update(
      sceneManager.camera,
      frameDt,
      camShipX,
      camShipZ,
      camShipYaw,
      followShip.vx,
      followShip.vz,
      followShip.stats.effectiveLength,
      {
        hasPointer: isControlling ? hasCursorAim : false,
        pointerNdcX: lastPointerNdcX,
        pointerNdcY: lastPointerNdcY,
        broadsideDirX: broadsideDir.x,
        broadsideDirZ: broadsideDir.z,
        touchAimHeld: isControlling ? lastTouchAimHeld : false,
      }
    );
    sceneManager.updateSunTarget(camShipX, camShipZ, followShip.stats.effectiveLength);
    hud.update(playerShip, ships, sceneManager.camera);
    sceneManager.render();
  }

  requestAnimationFrame(frame);
}

void bootstrap();
