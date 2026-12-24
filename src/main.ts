import './ui/style.css';
import * as THREE from 'three';
import { AssetManager } from './core/AssetManager';
import { AuthService, type CaptainProfile } from './core/AuthService';
import { EventBus } from './core/EventBus';
import { InputManager } from './core/InputManager';
import { SoundManager } from './core/SoundManager';
import { CameraController } from './rendering/CameraController';
import { OceanRenderer } from './rendering/OceanRenderer';
import { SceneManager } from './rendering/SceneManager';
import { OverboardCrewManager } from './rendering/ShipCrewBuilder';
import { ShipRenderer } from './rendering/ShipRenderer';
import { VfxManager } from './rendering/VfxManager';
import { AISystem } from './simulation/AISystem';
import { CollisionSystem } from './simulation/CollisionSystem';
import { CombatSystem } from './simulation/CombatSystem';
import { LootSystem } from './simulation/LootSystem';
import {
  BARREL_SKILL_CONFIG,
  DUTCHMAN_CONFIG,
  GHOST_MIST_CONFIG,
  GREEK_FIRE_CONFIG,
  MORTAR_SKILL_CONFIG,
  ShipEntity,
} from './simulation/ShipEntity';
import { updateShipMovement } from './simulation/ShipMovement';
import { SkillSystem } from './simulation/SkillSystem';
import { AuthScreen } from './ui/AuthScreen';
import { HudController } from './ui/HudController';
import { WORLD_CONFIG } from './config/worldConfig';
import { generateChunk } from './world/ChunkGenerator';
import { WhirlpoolSystem } from './world/WhirlpoolSystem';
import { WorldChunkManager } from './world/WorldChunkManager';

const FIXED_DT = 1 / 60;

type GameMode = 'attract' | 'playing';

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) throw new Error('Container #app não encontrado');

  const events = new EventBus();
  const sceneManager = new SceneManager(container);
  const assets = new AssetManager();
  const input = new InputManager(sceneManager.renderer.domElement);
  const cameraCtrl = new CameraController();
  const sound = new SoundManager(events);
  const auth = new AuthService();

  let gameMode: GameMode = 'attract';
  let currentProfile: CaptainProfile | null = null;
  let playerShip: ShipEntity | null = null;
  let ships: ShipEntity[] = [];
  let gameOverShown = false;
  let wasPlayerReloading = false;
  let unsyncedKills = 0;
  let attractFocusX = 0;
  let attractFocusZ = 0;
  let attractBadgeTimer = 0;

  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const oceanPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const cursorWorld = new THREE.Vector3();
  const camRightVec = new THREE.Vector3();
  let lastPointerNdcX = 0;
  let lastPointerNdcY = 0;
  let hasCursorAim = false;

  let skills: SkillSystem | null = null;

  function sampleCursorOnOcean(): { x: number; z: number } | null {
    if (!hasCursorAim) return null;
    pointerNdc.set(lastPointerNdcX, lastPointerNdcY);
    raycaster.setFromCamera(pointerNdc, sceneManager.camera);
    if (raycaster.ray.intersectPlane(oceanPlane, cursorWorld)) {
      return { x: cursorWorld.x, z: cursorWorld.z };
    }
    return null;
  }

  function triggerPlayerDutchman(): void {
    if (gameMode !== 'playing' || !playerShip || !playerShip.dutchmanReady) return;

    let dirYaw = playerShip.yaw;
    const aim = sampleCursorOnOcean();
    if (aim) {
      const dx = aim.x - playerShip.x;
      const dz = aim.z - playerShip.z;
      if (dx * dx + dz * dz > 2.0) {
        dirYaw = Math.atan2(dx, dz);
      }
    }

    if (playerShip.triggerDutchman(dirYaw)) {
      events.emit('dutchman:charge', {
        shipId: playerShip.id,
        x: playerShip.x,
        z: playerShip.z,
        scale: playerShip.renderedScale,
        isPlayer: true,
      });
    }
  }

  function triggerPlayerBarrels(): void {
    if (gameMode !== 'playing' || !playerShip || !skills) return;
    skills.triggerBombBarrels(playerShip);
  }

  function triggerPlayerMortars(): void {
    if (gameMode !== 'playing' || !playerShip || !skills) return;
    const aim = sampleCursorOnOcean();
    if (aim) {
      skills.triggerMortarBarrage(playerShip, aim.x, aim.z);
    } else {
      const side = playerShip.getBroadsideDir(playerShip.aimSide);
      skills.triggerMortarBarrage(
        playerShip,
        playerShip.x + side.x * 46,
        playerShip.z + side.z * 46
      );
    }
  }

  function triggerPlayerGhostMist(): void {
    if (gameMode !== 'playing' || !playerShip) return;
    if (playerShip.triggerGhostMist()) {
      events.emit('ghost:activated', {
        x: playerShip.x,
        z: playerShip.z,
        scale: playerShip.renderedScale,
        isPlayer: true,
      });
    }
  }

  function triggerPlayerGreekFire(): void {
    if (gameMode !== 'playing' || !playerShip || !skills) return;
    const aim = sampleCursorOnOcean();
    if (aim) {
      skills.triggerGreekFireBarrel(playerShip, aim.x, aim.z);
    } else {
      const side = playerShip.getBroadsideDir(playerShip.aimSide);
      skills.triggerGreekFireBarrel(
        playerShip,
        playerShip.x + side.x * 38,
        playerShip.z + side.z * 38
      );
    }
  }

  function toggleGlobalMute(): boolean {
    const muted = sound.toggleMute();
    hud.setMutedIcon(muted);
    authScreen.setMutedIcon(muted);
    return muted;
  }

  async function flushCaptainStats(matchCompleted = false): Promise<void> {
    if (!currentProfile || !playerShip) return;
    const killsDelta = unsyncedKills;
    unsyncedKills = 0;
    const updated = await auth.syncRunStats(currentProfile, {
      level: playerShip.stats.level,
      supplies: playerShip.supplies,
      gold: playerShip.gold,
      killsDelta,
      matchCompleted,
    });
    currentProfile = updated;
    hud.setAccountProfile(updated);
  }

  const hud = new HudController(container, {
    onRespawn: () => respawnPlayer(),
    onBuyDutchman: () => {
      if (!playerShip || playerShip.hasDutchmanSkill || playerShip.gold < DUTCHMAN_CONFIG.goldCost) {
        return false;
      }
      playerShip.gold -= DUTCHMAN_CONFIG.goldCost;
      playerShip.hasDutchmanSkill = true;
      hud.showToast('Holandês Voador desbloqueado! (Tecla 1 / F)');
      return true;
    },
    onUseDutchman: () => triggerPlayerDutchman(),
    onBuyBarrel: () => {
      if (!playerShip || playerShip.hasBarrelSkill || playerShip.gold < BARREL_SKILL_CONFIG.goldCost) {
        return false;
      }
      playerShip.gold -= BARREL_SKILL_CONFIG.goldCost;
      playerShip.hasBarrelSkill = true;
      hud.showToast('Barris de Bombas desbloqueados! (Tecla 2)');
      return true;
    },
    onUseBarrel: () => triggerPlayerBarrels(),
    onBuyMortar: () => {
      if (!playerShip || playerShip.hasMortarSkill || playerShip.gold < MORTAR_SKILL_CONFIG.goldCost) {
        return false;
      }
      playerShip.gold -= MORTAR_SKILL_CONFIG.goldCost;
      playerShip.hasMortarSkill = true;
      hud.showToast('Morteiros desbloqueados! Mire e aperte 3');
      return true;
    },
    onUseMortar: () => triggerPlayerMortars(),
    onBuyGhostMist: () => {
      if (!playerShip || playerShip.hasGhostMistSkill || playerShip.gold < GHOST_MIST_CONFIG.goldCost) {
        return false;
      }
      playerShip.gold -= GHOST_MIST_CONFIG.goldCost;
      playerShip.hasGhostMistSkill = true;
      hud.showToast('Névoa Fantasma desbloqueada! (Tecla 4)');
      return true;
    },
    onUseGhostMist: () => triggerPlayerGhostMist(),
    onBuyGreekFire: () => {
      if (!playerShip || playerShip.hasGreekFireSkill || playerShip.gold < GREEK_FIRE_CONFIG.goldCost) {
        return false;
      }
      playerShip.gold -= GREEK_FIRE_CONFIG.goldCost;
      playerShip.hasGreekFireSkill = true;
      hud.showToast('Barril de Fogo Grego desbloqueado! Mire e aperte 5');
      return true;
    },
    onUseGreekFire: () => triggerPlayerGreekFire(),
    onTouchJoystick: (active, x, y) => input.setVirtualJoystick(active, x, y),
    onTouchFire: (held) => input.setTouchFire(held),
    onTouchFlipSide: () => input.queueSideFlip(),
    onTouchReload: () => input.queueReload(),
    onToggleCamera: () => input.queueCameraToggle(),
    onToggleMute: () => toggleGlobalMute(),
    onSignOut: () => {
      void handleSignOut();
    },
  });

  // Hide gameplay HUD until authenticated
  hud.setGameplayVisible(false);
  input.setEnabled(false);

  const authScreen = new AuthScreen(container, auth, {
    onAuthenticated: (profile) => {
      startGameplayForCaptain(profile);
    },
    onToggleMute: () => toggleGlobalMute(),
  });

  // Keyboard shortcut for mute (M) — ignored while typing inside login/signup inputs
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
    sceneManager.fogFar
  );
  sceneManager.scene.add(ocean.mesh);

  const worldChunks = new WorldChunkManager(sceneManager.scene, assets);
  const whirlpools = new WhirlpoolSystem(sceneManager.scene, events);
  const shipRenderer = new ShipRenderer(sceneManager.scene, assets);
  const overboardCrew = new OverboardCrewManager(sceneManager.scene, events);
  const combat = new CombatSystem(sceneManager.scene, events);
  skills = new SkillSystem(sceneManager.scene, events);
  const collisions = new CollisionSystem(events);
  const loot = new LootSystem(sceneManager.scene, assets, events);
  const ai = new AISystem();
  const vfx = new VfxManager(sceneManager.scene, events);

  // Camera shake & UI toasts bound to gameplay events
  events.on('cannon:fired', (e) => {
    if (gameMode === 'playing' && e.isPlayer) {
      cameraCtrl.addTrauma(0.18);
    }
  });
  events.on('ship:ram', (e) => {
    if (gameMode === 'playing' && e.involvesPlayer) {
      cameraCtrl.addTrauma(0.32 + e.intensity * 0.35);
    }
  });
  events.on('ship:sunk', (e) => {
    if (gameMode === 'attract') {
      const dist = Math.hypot(e.x - attractFocusX, e.z - attractFocusZ);
      if (dist < 100) cameraCtrl.addTrauma(0.32 * (1 - dist / 100));
      return;
    }
    if (e.isPlayer) {
      cameraCtrl.addTrauma(0.85);
    } else if (playerShip) {
      const dist = Math.hypot(e.x - playerShip.x, e.z - playerShip.z);
      if (dist < 110) {
        cameraCtrl.addTrauma(0.35 * (1 - dist / 110));
      }
    }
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
    if (gameMode === 'playing' && e.isPlayer) cameraCtrl.addTrauma(0.32);
  });
  events.on('dutchman:emerge', (e) => {
    if (gameMode === 'playing' && e.isPlayer) cameraCtrl.addTrauma(0.75);
  });
  events.on('barrel:exploded', (e) => {
    if (gameMode === 'playing' && playerShip) {
      const dist = Math.hypot(e.x - playerShip.x, e.z - playerShip.z);
      if (dist < 110) cameraCtrl.addTrauma(0.55 * (1 - dist / 110));
    }
  });
  events.on('mortar:impact', (e) => {
    if (gameMode === 'playing' && playerShip) {
      const dist = Math.hypot(e.x - playerShip.x, e.z - playerShip.z);
      if (dist < 130) cameraCtrl.addTrauma(0.42 * (1 - dist / 130));
    }
  });
  events.on('greekfire:burst', (e) => {
    if (gameMode === 'playing' && playerShip) {
      const dist = Math.hypot(e.x - playerShip.x, e.z - playerShip.z);
      if (dist < 120) cameraCtrl.addTrauma(0.38 * (1 - dist / 120));
    }
  });

  function applyDutchmanEmergeImpact(caster: ShipEntity): void {
    const emergeRadius = Math.max(12, caster.stats.effectiveLength * 1.55);
    events.emit('dutchman:emerge', {
      shipId: caster.id,
      x: caster.x,
      z: caster.z,
      radius: emergeRadius,
      scale: caster.renderedScale,
      isPlayer: caster.isPlayer,
    });

    const baseImpactDamage = Math.round(90 + caster.stats.level * 24 + caster.stats.mass * 10);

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
      const killed = target.applyDamage(dmg);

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

      if (killed) {
        handleShipKilled(target, caster.id);
      }
    }
  }

  function handleShipKilled(victim: ShipEntity, killerId: number): void {
    const dropped = loot.spawnSuppliesFromShip(victim);
    overboardCrew.spawnJumpFromShip(victim);

    if (gameMode === 'playing' && !victim.isPlayer) {
      ai.notifyBotKilled(victim);
      if (victim.isRankLeader && playerShip && killerId === playerShip.id) {
        hud.showToast(`☠ Man-o'-War ${victim.name} derrotado!`);
      }
    }

    const killer = ships.find((s) => s.id === killerId);
    if (killer && killer.id !== victim.id) {
      killer.shipsDefeated++;
      if (gameMode === 'playing' && killer.isPlayer) {
        unsyncedKills++;
        void flushCaptainStats(false);
      }
    }

    events.emit('ship:sunk', {
      shipId: victim.id,
      x: victim.x,
      z: victim.z,
      isPlayer: victim.isPlayer,
      suppliesDropped: dropped,
      scale: victim.renderedScale,
    });
  }

  /** Finds a random open-water respawn spot away from islands and crowded bot battles */
  function findQuietRespawnSpot(originX: number, originZ: number): { x: number; z: number } {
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

    let bestSpot = { x: originX + 180, z: originZ + 180 };
    let bestSafetyScore = -Infinity;

    for (let attempt = 0; attempt < 48; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = 140 + Math.random() * 240;
      const x = originX + Math.sin(angle) * dist;
      const z = originZ + Math.cos(angle) * dist;

      const colliders = getChunkColliders(x, z);
      let minIslandGap = Infinity;
      for (let i = 0; i < colliders.length; i++) {
        const gap = Math.hypot(x - colliders[i].x, z - colliders[i].z) - colliders[i].radius;
        if (gap < minIslandGap) minIslandGap = gap;
      }
      if (minIslandGap < 26) continue;

      let nearWhirlpool = false;
      for (const wp of whirlpools.activeHazards) {
        if (Math.hypot(x - wp.x, z - wp.z) < wp.pullRadius + 24) {
          nearWhirlpool = true;
          break;
        }
      }
      if (nearWhirlpool) continue;

      let minShipDist = Infinity;
      let nearbyBots = 0;
      for (let i = 0; i < ships.length; i++) {
        const s = ships[i];
        if (!s.alive || s.isPlayer) continue;
        const d = Math.hypot(x - s.x, z - s.z);
        if (d < minShipDist) minShipDist = d;
        if (d < 120) nearbyBots++;
      }

      const safetyScore = Math.min(260, minShipDist) - nearbyBots * 55 + Math.min(40, minIslandGap) * 0.4;
      if (safetyScore > bestSafetyScore) {
        bestSafetyScore = safetyScore;
        bestSpot = { x, z };
      }
    }

    return bestSpot;
  }

  function clearArenaState(): void {
    sound.stopReloadLoop();
    combat.clearAll();
    skills?.clearAll();
    loot.clearAll();
    whirlpools.clearAll();
    ai.reset();
    ships = [];
    playerShip = null;
    gameOverShown = false;
    wasPlayerReloading = false;
    unsyncedKills = 0;
  }

  /** Launches the live 3D naval battle scene behind the animated login / signup card */
  function startAttractBattle(): void {
    clearArenaState();
    gameMode = 'attract';
    currentProfile = null;
    input.setEnabled(false);
    hud.setGameplayVisible(false);
    authScreen.show();

    attractFocusX = 0;
    attractFocusZ = 0;
    worldChunks.update(0, 0);
    ai.spawnAttractBattleFleet(0, 0, ships, worldChunks.activeColliders);
    loot.spawnInitialWildSupplies(0, 0, worldChunks.activeColliders);
    whirlpools.spawnInitialWhirlpools(0, 0, worldChunks.activeColliders);
    cameraCtrl.snapTo(0, 0, 0.4, 8);
    authScreen.updateLiveBattleBadge(ships.length);
  }

  /** Transitions cleanly from Login Battle -> Live Open-World Gameplay with the captain's identity */
  function startGameplayForCaptain(profile: CaptainProfile): void {
    if (gameMode === 'playing' && currentProfile?.id === profile.id) return;
    clearArenaState();
    gameMode = 'playing';
    currentProfile = profile;
    hud.setAccountProfile(profile);
    authScreen.hide();
    hud.setGameplayVisible(true);
    input.setEnabled(true);

    playerShip = new ShipEntity(true, 0, 0, 0, 0, {
      name: profile.captain_name,
      flag: profile.flag_config,
    });
    ships = [playerShip];

    worldChunks.update(playerShip.x, playerShip.z);
    ai.spawnInitialFleet(playerShip, ships, worldChunks.activeColliders);
    loot.spawnInitialWildSupplies(playerShip.x, playerShip.z, worldChunks.activeColliders);
    whirlpools.spawnInitialWhirlpools(playerShip.x, playerShip.z, worldChunks.activeColliders);
    cameraCtrl.snapTo(playerShip.x, playerShip.z, playerShip.yaw, playerShip.stats.effectiveLength);
    hud.showToast(`Bem-vindo a bordo, ${profile.captain_name}!`);
  }

  /** Persistent-world respawn: server, bots, rankings and sea crates DO NOT reset! */
  function respawnPlayer(): void {
    const deathX = playerShip ? playerShip.x : 0;
    const deathZ = playerShip ? playerShip.z : 0;

    if (playerShip) {
      playerShip.isPlayer = false;
    }

    const spot = findQuietRespawnSpot(deathX, deathZ);
    const identity = currentProfile
      ? { name: currentProfile.captain_name, flag: currentProfile.flag_config }
      : undefined;
    const freshPlayer = new ShipEntity(true, spot.x, spot.z, Math.random() * Math.PI * 2, 0, identity);
    playerShip = freshPlayer;
    ships.push(freshPlayer);

    gameOverShown = false;
    wasPlayerReloading = false;
    unsyncedKills = 0;

    worldChunks.update(freshPlayer.x, freshPlayer.z);
    cameraCtrl.snapTo(
      freshPlayer.x,
      freshPlayer.z,
      freshPlayer.yaw,
      freshPlayer.stats.effectiveLength
    );
    hud.showToast('Novo barco lançado em águas calmas!');
  }

  async function handleSignOut(): Promise<void> {
    await flushCaptainStats(false);
    await auth.signOut();
    if (gameMode !== 'attract') {
      startAttractBattle();
    }
  }

  // Handle email-confirmation return or session expiration automatically
  auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' && gameMode === 'playing') {
      startAttractBattle();
    } else if (event === 'SIGNED_IN' && session?.user && gameMode === 'attract' && !currentProfile) {
      void auth.fetchOrCreateProfile(session.user).then((profile) => {
        if (gameMode === 'attract') {
          startGameplayForCaptain(profile);
        }
      });
    }
  });

  // Boot directly into gameplay if already signed in, otherwise show animated live-battle login screen!
  const restoredProfile = await sessionPromise;
  if (restoredProfile) {
    startGameplayForCaptain(restoredProfile);
  } else {
    startAttractBattle();
  }
  hud.hideLoading();

  // Fixed-timestep simulation loop + smooth animation frame
  let lastTime = performance.now();
  let accumulator = 0;
  let simTime = 0;

  function tickAttractSimulation(dt: number): void {
    simTime += dt;

    // Stream islands around the scenic battle arena
    worldChunks.update(attractFocusX, attractFocusZ);

    // Keep spatial audio listener centered on the cinematic camera
    camRightVec.set(1, 0, 0).applyQuaternion(sceneManager.camera.quaternion);
    const rightLen = Math.hypot(camRightVec.x, camRightVec.z) || 1;
    sound.setListener(
      attractFocusX,
      attractFocusZ,
      camRightVec.x / rightLen,
      camRightVec.z / rightLen,
      false
    );

    // Drive dramatic free-for-all AI fleet combat
    ai.updateAttractBattle(
      dt,
      attractFocusX,
      attractFocusZ,
      ships,
      loot.drops,
      worldChunks.activeColliders,
      whirlpools.activeHazards
    );

    // Mark the strongest ship in the live background battle as Man-o'-War
    let leader: ShipEntity | null = null;
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      if (!s.alive) continue;
      if (!leader || s.supplies > leader.supplies) leader = s;
    }
    for (let i = 0; i < ships.length; i++) {
      ships[i].isRankLeader = leader !== null && ships[i].id === leader.id;
    }

    for (let i = 0; i < ships.length; i++) {
      updateShipMovement(ships[i], dt, simTime);
    }

    whirlpools.update(
      dt,
      simTime,
      ships,
      loot.drops,
      attractFocusX,
      attractFocusZ,
      worldChunks.activeColliders,
      handleShipKilled
    );

    combat.updateWeapons(ships, dt);
    combat.updateProjectiles(dt, simTime, ships, worldChunks.activeColliders, handleShipKilled);
    skills?.update(dt, simTime, ships, combat.projectiles, handleShipKilled);
    collisions.update(dt, ships, worldChunks.activeColliders, handleShipKilled);
    loot.update(dt, simTime, ships, attractFocusX, attractFocusZ, worldChunks.activeColliders);

    attractBadgeTimer -= dt;
    if (attractBadgeTimer <= 0) {
      attractBadgeTimer = 0.7;
      const aliveCount = ships.reduce((acc, s) => acc + (s.alive ? 1 : 0), 0);
      authScreen.updateLiveBattleBadge(aliveCount);
    }
  }

  function tickGameplaySimulation(dt: number): void {
    if (!playerShip) return;
    simTime += dt;

    // 1. Sample player input
    const sampled = input.sample();
    if (sampled.cameraToggleJustPressed) {
      cameraCtrl.toggleMode();
    }
    if (sampled.grimoireToggleJustPressed) {
      hud.toggleGrimoire();
    }
    cameraCtrl.adjustZoom(input.consumeZoomDelta());

    if (sampled.usePointerSide) {
      lastPointerNdcX = sampled.pointerNdcX;
      lastPointerNdcY = sampled.pointerNdcY;
      hasCursorAim = true;
    }

    if (playerShip.alive) {
      if (sampled.joyActive) {
        const joyMag = Math.hypot(sampled.joyX, sampled.joyY);
        if (joyMag > 0.1) {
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
        } else {
          playerShip.inputSteer = 0;
          playerShip.inputThrottle = 0;
        }
      } else {
        playerShip.inputThrottle = sampled.throttle;
        playerShip.inputSteer = sampled.steer;
      }
      playerShip.inputFire = sampled.fireHeld;
      playerShip.inputReload = sampled.reloadJustPressed;

      if (sampled.skill1JustPressed) triggerPlayerDutchman();
      if (sampled.skill2JustPressed) triggerPlayerBarrels();
      if (sampled.skill3JustPressed) triggerPlayerMortars();
      if (sampled.skill4JustPressed) triggerPlayerGhostMist();
      if (sampled.skill5JustPressed) triggerPlayerGreekFire();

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
    } else {
      playerShip.inputThrottle = 0;
      playerShip.inputSteer = 0;
      playerShip.inputFire = false;
      playerShip.inputReload = false;
    }

    camRightVec.set(1, 0, 0).applyQuaternion(sceneManager.camera.quaternion);
    const rightLen = Math.hypot(camRightVec.x, camRightVec.z) || 1;
    sound.setListener(
      playerShip.x,
      playerShip.z,
      camRightVec.x / rightLen,
      camRightVec.z / rightLen,
      playerShip.isUnderwater
    );

    worldChunks.update(playerShip.x, playerShip.z);
    ai.update(dt, playerShip, ships, loot.drops, worldChunks.activeColliders, whirlpools.activeHazards);

    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      const moveEvents = updateShipMovement(s, dt, simTime);
      if (moveEvents.dutchmanSubmerged) {
        events.emit('dutchman:submerge', {
          shipId: s.id,
          x: s.x,
          z: s.z,
          scale: s.renderedScale,
          isPlayer: s.isPlayer,
        });
      }
      if (moveEvents.dutchmanEmerged) {
        applyDutchmanEmergeImpact(s);
      }
    }

    whirlpools.update(
      dt,
      simTime,
      ships,
      loot.drops,
      playerShip.x,
      playerShip.z,
      worldChunks.activeColliders,
      handleShipKilled
    );

    combat.updateWeapons(ships, dt);
    if (!wasPlayerReloading && playerShip.isReloading && playerShip.alive) {
      sound.startReloadLoop(playerShip.reloadTimer);
    } else if (wasPlayerReloading && (!playerShip.isReloading || !playerShip.alive)) {
      if (playerShip.alive) {
        sound.playReloadReady();
      } else {
        sound.stopReloadLoop();
      }
    }
    wasPlayerReloading = playerShip.isReloading;

    combat.updateProjectiles(dt, simTime, ships, worldChunks.activeColliders, handleShipKilled);
    skills?.update(dt, simTime, ships, combat.projectiles, handleShipKilled);
    collisions.update(dt, ships, worldChunks.activeColliders, handleShipKilled);
    loot.update(dt, simTime, ships, playerShip.x, playerShip.z, worldChunks.activeColliders);

    if (!playerShip.alive && playerShip.sinkProgress >= 0.36 && !gameOverShown) {
      gameOverShown = true;
      void flushCaptainStats(true).finally(() => {
        if (playerShip && gameMode === 'playing') {
          hud.showGameOver(playerShip);
        }
      });
    }
  }

  function frame(now: number): void {
    requestAnimationFrame(frame);
    const frameDt = Math.min(0.08, (now - lastTime) / 1000);
    lastTime = now;

    accumulator = Math.min(accumulator + frameDt, FIXED_DT * 5);
    while (accumulator >= FIXED_DT) {
      accumulator -= FIXED_DT;
      try {
        if (gameMode === 'attract') {
          tickAttractSimulation(FIXED_DT);
        } else {
          tickGameplaySimulation(FIXED_DT);
        }
      } catch (err) {
        console.error('[Simulation] Erro capturado no tick:', err);
      }
    }

    if (gameMode === 'attract') {
      const focus = cameraCtrl.updateAttractCamera(sceneManager.camera, frameDt, simTime, ships);
      attractFocusX = focus.focusX;
      attractFocusZ = focus.focusZ;

      ocean.update(simTime, attractFocusX, attractFocusZ);
      worldChunks.updateVisuals(simTime);
      shipRenderer.sync(ships, null, sceneManager.camera, simTime);
      overboardCrew.update(frameDt, simTime);
      vfx.update(
        frameDt,
        simTime,
        ships,
        combat.projectiles,
        skills ? skills.mortars : [],
        skills ? skills.thrownGreekBarrels : [],
        skills ? skills.greekFireZones : []
      );
      sceneManager.updateSunTarget(attractFocusX, attractFocusZ, 16);
      sceneManager.render();
      return;
    }

    if (!playerShip) return;

    ocean.update(simTime, playerShip.x, playerShip.z);
    worldChunks.updateVisuals(simTime);
    shipRenderer.sync(ships, playerShip, sceneManager.camera, simTime);
    overboardCrew.update(frameDt, simTime);
    vfx.update(
      frameDt,
      simTime,
      ships,
      combat.projectiles,
      skills ? skills.mortars : [],
      skills ? skills.thrownGreekBarrels : [],
      skills ? skills.greekFireZones : []
    );
    const broadsideDir = playerShip.getBroadsideDir(playerShip.aimSide);
    cameraCtrl.update(
      sceneManager.camera,
      frameDt,
      playerShip.x,
      playerShip.z,
      playerShip.yaw,
      playerShip.vx,
      playerShip.vz,
      playerShip.stats.effectiveLength,
      {
        hasPointer: hasCursorAim,
        pointerNdcX: lastPointerNdcX,
        pointerNdcY: lastPointerNdcY,
        broadsideDirX: broadsideDir.x,
        broadsideDirZ: broadsideDir.z,
      }
    );
    sceneManager.updateSunTarget(playerShip.x, playerShip.z, playerShip.stats.effectiveLength);
    hud.update(playerShip, ships, sceneManager.camera);
    sceneManager.render();
  }

  requestAnimationFrame(frame);
}

void bootstrap();
