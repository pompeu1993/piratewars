import type { EventBus } from './EventBus';
import { YoutubeMusicPlayer } from './YoutubeMusicPlayer';

type AudioKey = 'cannon' | 'cannonHeavy' | 'reload' | 'explosion';
const GAME_SOUNDTRACK_YT_ID = 'fhc9jsri6qE';

interface LoadedClip {
  url: string;
  rawBytes: ArrayBuffer | null;
  buffer: AudioBuffer | null;
  trimOffset: number;
  /** Automatic ReplayGain multiplier so wildly different source MP3s enter the mix at calibrated RMS */
  normGain: number;
  decoding: boolean;
}

const TARGET_SFX_RMS = 0.22;

/**
 * AAA-style multi-bus Web Audio mixer:
 * - Master Bus with DynamicsCompressorNode limiter (prevents clipping in chaotic broadside battles)
 * - Dedicated SFX, Ambience (ocean waves), and UI buses
 * - Automatic RMS loudness calibration per decoded MP3 clip
 * - Stereo panning + distance low-pass rolloff for distant bot battles
 * - Underwater low-pass filter sweep while submerged during Flying Dutchman
 */
export class SoundManager {
  private ctx: AudioContext | null = null;

  // Mixing buses
  private masterGain: GainNode | null = null;
  private masterLimiter: DynamicsCompressorNode | null = null;
  private underwaterFilter: BiquadFilterNode | null = null;
  private sfxBus: GainNode | null = null;
  private uiBus: GainNode | null = null;
  private ambienceBus: GainNode | null = null;

  private clips: Record<AudioKey, LoadedClip> = {
    cannon: { url: '/assets/audio/cannon.mp3', rawBytes: null, buffer: null, trimOffset: 0, normGain: 1, decoding: false },
    cannonHeavy: { url: '/assets/audio/cannon_heavy.mp3', rawBytes: null, buffer: null, trimOffset: 0, normGain: 1, decoding: false },
    reload: { url: '/assets/audio/reload.mp3', rawBytes: null, buffer: null, trimOffset: 0, normGain: 1, decoding: false },
    explosion: { url: '/assets/audio/explosion.mp3', rawBytes: null, buffer: null, trimOffset: 0, normGain: 1, decoding: false },
  };

  private activeReloadSource: AudioBufferSourceNode | null = null;
  private activeReloadGain: GainNode | null = null;

  private ambientAudio: HTMLAudioElement;
  private ytMusic: YoutubeMusicPlayer;
  private ambientSourceConnected = false;
  private ambientStarted = false;
  private audioUnlocked = false;
  private isSubmergedAudio = false;

  // AAA calibrated bus target gain (gentle ocean bed leaving full headroom for cannons & explosions)
  private readonly ambientCalmGain = 0.14;

  // Spatial listener (updated every frame from player & camera basis)
  private listenerX = 0;
  private listenerZ = 0;
  private rightX = -1;
  private rightZ = 0;

  // Polyphony & anti-stack guards
  private lastPlayerCannonTime = 0;
  private lastBotCannonTime = 0;
  private lastExplosionTime = 0;
  private lastSplashTime = 0;
  private heavyShotCounter = 0;
  public muted = false;

  constructor(events: EventBus) {
    // Pre-fetch all SFX MP3s immediately
    for (const key of Object.keys(this.clips) as AudioKey[]) {
      const clip = this.clips[key];
      void fetch(clip.url)
        .then((res) => (res.ok ? res.arrayBuffer() : null))
        .then((buf) => {
          if (!buf) return;
          clip.rawBytes = buf;
          this.tryDecodeClip(key);
        })
        .catch(() => {
          // Fallback to procedural sound
        });
    }

    // Streaming ambient ocean waves track routed through Web Audio ambience bus on unlock
    this.ambientAudio = new Audio('/assets/audio/ocean_ambient.mp3');
    this.ambientAudio.loop = true;
    this.ambientAudio.preload = 'auto';
    this.ambientAudio.volume = 1.0;

    // Looping YouTube soundtrack (https://www.youtube.com/watch?v=fhc9jsri6qE) balanced in AAA mix
    this.ytMusic = new YoutubeMusicPlayer(GAME_SOUNDTRACK_YT_ID, 36);

    const unlock = () => {
      this.audioUnlocked = true;
      this.initAudioGraph();
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      this.tryDecodeAllClips();
      this.startAmbientOcean();
      this.ytMusic.unlockAndPlay();
    };
    window.addEventListener('keydown', unlock, { once: true });
    window.addEventListener('pointerdown', unlock, { once: true });

    // --- Event bindings calibrated into AAA loudness tiers ---
    events.on('cannon:fired', (e) => {
      const dist = this.distanceTo(e.x, e.z);
      const gain = e.isPlayer ? 0.62 : 0.42 * this.distanceGainFromDist(dist, 155);
      if (gain > 0.015) {
        this.playCannon(gain, e.barrels, e.level, e.isPlayer, e.x, e.z, dist);
      }
    });

    events.on('ship:hit', (e) => {
      const dist = this.distanceTo(e.x, e.z);
      const gain = e.isPlayer ? 0.24 : 0.16 * this.distanceGainFromDist(dist, 125);
      if (gain > 0.012) this.playWoodCrunch(gain, e.x, e.z, dist);
    });

    events.on('ship:ram', (e) => {
      const dist = this.distanceTo(e.x, e.z);
      const gain = e.involvesPlayer
        ? 0.34 * Math.max(0.45, e.intensity)
        : 0.2 * Math.max(0.4, e.intensity) * this.distanceGainFromDist(dist, 115);
      if (gain > 0.012) this.playWoodCrunch(gain, e.x, e.z, dist);
    });

    events.on('ship:crush', (e) => {
      const dist = this.distanceTo(e.x, e.z);
      const scale = Math.min(2.4, 0.9 + e.fallHeight * 0.22);
      const distAtten = this.distanceGainFromDist(dist, 165);
      const crunchGain = e.involvesPlayer ? 0.56 : 0.38 * distAtten;
      const splashGain = e.involvesPlayer ? 0.42 : 0.28 * distAtten;
      if (crunchGain > 0.015) this.playWoodCrunch(crunchGain, e.x, e.z, dist);
      if (splashGain > 0.015) this.playWaterSplash(splashGain, e.x, e.z, scale);
    });

    events.on('ship:sunk', (e) => {
      const dist = this.distanceTo(e.x, e.z);
      const gain = e.isPlayer ? 0.84 : 0.72 * this.distanceGainFromDist(dist, 210);
      if (gain > 0.018) this.playShipExplosion(gain, e.x, e.z, dist);
    });

    events.on('supply:collected', (e) => {
      if (e.isPlayer) this.playPickup();
    });

    events.on('ship:tierUp', (e) => {
      if (e.isPlayer) this.playTierFanfare();
    });

    events.on('dutchman:charge', () => {
      this.playDutchmanCharge();
    });

    events.on('dutchman:submerge', () => {
      this.playDutchmanSubmerge();
    });

    events.on('dutchman:emerge', () => {
      this.playDutchmanEmerge();
    });

    events.on('barrel:dropped', (e) => {
      const dist = this.distanceTo(e.x, e.z);
      const gain = e.isPlayer ? 0.18 : 0.11 * this.distanceGainFromDist(dist, 100);
      if (gain > 0.01) this.playNoiseBurst(0.18, gain, 520, this.computePan(e.x, e.z));
    });

    events.on('barrel:exploded', (e) => {
      const dist = this.distanceTo(e.x, e.z);
      const gain = 0.76 * Math.max(e.isPlayer ? 0.55 : 0, this.distanceGainFromDist(dist, 190));
      if (gain > 0.018) this.playHeavyBlast(gain, e.x, e.z, dist);
    });

    events.on('mortar:fired', (e) => {
      const dist = this.distanceTo(e.x, e.z);
      const gain = e.isPlayer ? 0.54 : 0.34 * this.distanceGainFromDist(dist, 150);
      if (gain > 0.015) this.playMortarThoomp(gain, e.x, e.z, dist);
    });

    events.on('mortar:impact', (e) => {
      const dist = this.distanceTo(e.x, e.z);
      const gain = 0.7 * Math.max(e.isPlayer ? 0.5 : 0, this.distanceGainFromDist(dist, 195));
      if (gain > 0.018) this.playHeavyBlast(gain, e.x, e.z, dist);
    });

    events.on('ghost:activated', () => {
      this.playGhostMist();
    });

    events.on('greekfire:burst', (e) => {
      const dist = this.distanceTo(e.x, e.z);
      const gain = 0.42 * Math.max(e.isPlayer ? 0.55 : 0, this.distanceGainFromDist(dist, 180));
      if (gain > 0.015) this.playGreekFireBurst(gain, e.x, e.z);
    });

    events.on('water:splash', (e) => {
      const dist = this.distanceTo(e.x, e.z);
      const gain = 0.24 * Math.min(1.4, Math.max(0.5, e.scale)) * this.distanceGainFromDist(dist, 95);
      if (gain > 0.025) this.playWaterSplash(gain, e.x, e.z, e.scale);
    });
  }

  private initAudioGraph(): void {
    if (this.ctx) return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    // Master Limiter / Glue Compressor (AAA headroom protection!)
    this.masterLimiter = ctx.createDynamicsCompressor();
    this.masterLimiter.threshold.value = -10;
    this.masterLimiter.knee.value = 14;
    this.masterLimiter.ratio.value = 6;
    this.masterLimiter.attack.value = 0.004;
    this.masterLimiter.release.value = 0.16;

    // Master Volume (handles clean mute fades with zero clicks)
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.92;

    // Underwater muffle low-pass filter (20kHz open on surface -> 420Hz underwater!)
    this.underwaterFilter = ctx.createBiquadFilter();
    this.underwaterFilter.type = 'lowpass';
    this.underwaterFilter.frequency.value = 20000;
    this.underwaterFilter.Q.value = 0.7;

    this.underwaterFilter.connect(this.masterLimiter);
    this.masterLimiter.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);

    // 1. SFX Bus (Cannons, Explosions, Skills, Impacts)
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 1.0;
    this.sfxBus.connect(this.underwaterFilter);

    // 2. UI Bus (Pickups, Reload Ready, Fanfares — bypasses underwater muffle so feedback stays clear)
    this.uiBus = ctx.createGain();
    this.uiBus.gain.value = 0.82;
    this.uiBus.connect(this.masterLimiter);

    // 3. Ambience Bus (Ocean Waves with gentle sub-rumble cleanup so explosions own the sub-bass!)
    this.ambienceBus = ctx.createGain();
    this.ambienceBus.gain.value = 0;
    const ambienceHighPass = ctx.createBiquadFilter();
    ambienceHighPass.type = 'highpass';
    ambienceHighPass.frequency.value = 110; // Frees sub-bass (<110Hz) for cannons & explosions!
    this.ambienceBus.connect(ambienceHighPass);
    ambienceHighPass.connect(this.underwaterFilter);

    // Wire ambient ocean HTMLAudioElement into its Web Audio bus
    if (!this.ambientSourceConnected) {
      this.ambientSourceConnected = true;
      const ambSrc = ctx.createMediaElementSource(this.ambientAudio);
      ambSrc.connect(this.ambienceBus);
    }
  }

  setListener(x: number, z: number, camRightX: number, camRightZ: number, isUnderwater: boolean): void {
    this.listenerX = x;
    this.listenerZ = z;
    this.rightX = camRightX;
    this.rightZ = camRightZ;

    if (this.isSubmergedAudio !== isUnderwater) {
      this.isSubmergedAudio = isUnderwater;
      this.ytMusic.setUnderwaterDuck(isUnderwater);
      if (this.ctx && this.underwaterFilter) {
        const now = this.ctx.currentTime;
        this.underwaterFilter.frequency.cancelScheduledValues(now);
        this.underwaterFilter.frequency.setTargetAtTime(
          isUnderwater ? 420 : 20000,
          now,
          isUnderwater ? 0.14 : 0.08
        );
      }
    }
  }

  private distanceTo(x: number, z: number): number {
    return Math.hypot(x - this.listenerX, z - this.listenerZ);
  }

  private distanceGainFromDist(d: number, maxDist: number): number {
    if (d >= maxDist) return 0;
    const t = 1 - d / maxDist;
    return t * t;
  }

  private computePan(x: number, z: number): number {
    const dx = x - this.listenerX;
    const dz = z - this.listenerZ;
    const lateral = dx * this.rightX + dz * this.rightZ;
    return Math.max(-0.85, Math.min(0.85, lateral / 62));
  }

  /** Routes a spatial SFX node through stereo panner + distance low-pass, disconnecting cleanly on end! */
  private connectSpatialSfx(
    sourceNode: AudioScheduledSourceNode,
    gainValue: number,
    x: number,
    z: number,
    dist: number
  ): void {
    if (!this.ctx || !this.sfxBus) return;
    const now = this.ctx.currentTime;
    const safeGain = Number.isFinite(gainValue) ? Math.max(0.0001, Math.min(1.5, gainValue)) : 0.2;
    const nodes: AudioNode[] = [sourceNode];

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(safeGain, now);

    let tail: AudioNode = sourceNode;
    if (Number.isFinite(dist) && dist > 32) {
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      const cutoff = Math.max(950, 14000 * Math.exp(-(dist - 32) / 72));
      lp.frequency.setValueAtTime(cutoff, now);
      tail.connect(lp);
      tail = lp;
      nodes.push(lp);
    }

    tail.connect(gain);
    nodes.push(gain);

    if (typeof this.ctx.createStereoPanner === 'function' && Number.isFinite(dist) && dist > 3) {
      const panner = this.ctx.createStereoPanner();
      const pan = this.computePan(x, z);
      panner.pan.setValueAtTime(Number.isFinite(pan) ? pan : 0, now);
      gain.connect(panner);
      panner.connect(this.sfxBus);
      nodes.push(panner);
    } else {
      gain.connect(this.sfxBus);
    }

    // Release Web Audio graph nodes immediately after sound finishes to prevent graph bloat/stutter!
    sourceNode.onended = () => {
      for (const n of nodes) {
        try {
          n.disconnect();
        } catch {
          // Already disconnected
        }
      }
    };
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    this.ytMusic.setMuted(this.muted);
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.92, now, 0.03);
    }
    if (this.muted) {
      this.stopReloadLoop();
    } else if (!this.ambientStarted && this.audioUnlocked) {
      this.startAmbientOcean();
    }
    return this.muted;
  }

  private startAmbientOcean(): void {
    if (this.ambientStarted || !this.ctx || !this.ambienceBus) return;
    void this.ambientAudio
      .play()
      .then(() => {
        this.ambientStarted = true;
        if (this.ctx && this.ambienceBus) {
          const now = this.ctx.currentTime;
          this.ambienceBus.gain.setValueAtTime(0.0001, now);
          this.ambienceBus.gain.linearRampToValueAtTime(this.ambientCalmGain, now + 1.5);
        }
      })
      .catch(() => {
        // Browser blocked autoplay until next gesture
      });
  }

  private tryDecodeAllClips(): void {
    for (const key of Object.keys(this.clips) as AudioKey[]) {
      this.tryDecodeClip(key);
    }
  }

  private tryDecodeClip(key: AudioKey): void {
    const clip = this.clips[key];
    if (!this.ctx || !clip.rawBytes || clip.buffer || clip.decoding) return;
    clip.decoding = true;
    const copy = clip.rawBytes.slice(0);
    void this.ctx
      .decodeAudioData(copy)
      .then((decoded) => {
        clip.buffer = decoded;
        const ch = decoded.getChannelData(0);

        // 1. Trim leading silence for zero-latency punch
        let firstIdx = 0;
        for (let i = 0; i < ch.length; i++) {
          if (Math.abs(ch[i]) > 0.02) {
            firstIdx = i;
            break;
          }
        }
        clip.trimOffset = Math.max(0, firstIdx / decoded.sampleRate - 0.008);

        // 2. Compute active-window RMS loudness (first 1.2s of active audio) to calibrate levels cleanly
        const endIdx = Math.min(ch.length, firstIdx + Math.floor(decoded.sampleRate * 1.2));
        let sumSq = 0;
        let activeSamples = 0;
        for (let i = firstIdx; i < endIdx; i++) {
          const v = ch[i];
          if (Math.abs(v) > 0.008) {
            sumSq += v * v;
            activeSamples++;
          }
        }
        const rms = activeSamples > 0 ? Math.sqrt(sumSq / activeSamples) : TARGET_SFX_RMS;
        // Clamp auto-gain so quiet clips lift nicely without amplifying noise floors excessively
        clip.normGain = Math.max(0.45, Math.min(2.2, TARGET_SFX_RMS / Math.max(0.025, rms)));
      })
      .catch(() => {
        clip.decoding = false;
      });
  }

  /** Plays the mechanical reloading sound cleanly for the duration of the reload cycle */
  startReloadLoop(durationSec: number): void {
    this.stopReloadLoop();
    if (this.muted || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const clip = this.clips.reload;
    if (!clip.buffer) return;

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = clip.buffer;
    src.loop = true;
    src.loopStart = clip.trimOffset;
    src.loopEnd = clip.buffer.duration;

    // Gentle band-shaping keeps shutter click crisp & tactile without harsh ear fatigue
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 5400;

    const safeDur = Math.max(0.25, durationSec);
    const gain = this.ctx.createGain();
    const targetLevel = Math.min(0.42, 0.27 * clip.normGain);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(targetLevel, now + 0.06);
    const fadeStart = now + Math.max(0.1, safeDur - 0.14);
    const fadeEnd = now + safeDur + 0.02;
    gain.gain.setValueAtTime(targetLevel, fadeStart);
    gain.gain.exponentialRampToValueAtTime(0.001, Math.max(fadeStart + 0.03, fadeEnd));

    src.connect(filter).connect(gain).connect(this.sfxBus);
    src.start(now, clip.trimOffset);
    src.stop(Math.max(fadeStart + 0.05, fadeEnd + 0.03));

    this.activeReloadSource = src;
    this.activeReloadGain = gain;
    src.onended = () => {
      try {
        src.disconnect();
        filter.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
      if (this.activeReloadSource === src) {
        this.activeReloadSource = null;
        this.activeReloadGain = null;
      }
    };
  }

  stopReloadLoop(): void {
    if (this.activeReloadSource && this.ctx) {
      try {
        const now = this.ctx.currentTime;
        this.activeReloadGain?.gain.cancelScheduledValues(now);
        this.activeReloadGain?.gain.setTargetAtTime(0.0001, now, 0.02);
        this.activeReloadSource.stop(now + 0.06);
      } catch {
        // Already stopped
      }
    }
    this.activeReloadSource = null;
    this.activeReloadGain = null;
  }

  playReloadReady(): void {
    this.stopReloadLoop();
    if (this.muted || !this.ctx || !this.uiBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(780, now + 0.08);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(gain).connect(this.uiBus);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  private playCannon(
    volume: number,
    barrels: number,
    level: number,
    isPlayer: boolean,
    x: number,
    z: number,
    dist: number
  ): void {
    if (this.muted || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // Separate player vs bot polyphony guards so bot battles never silence the player's own cannons!
    if (isPlayer) {
      if (now - this.lastPlayerCannonTime < 0.055) return;
      this.lastPlayerCannonTime = now;
    } else {
      if (now - this.lastBotCannonTime < 0.085) return;
      this.lastBotCannonTime = now;
    }

    let chosenClip = this.clips.cannon;
    let isHeavyClip = false;
    if (level >= 10 && this.clips.cannonHeavy.buffer) {
      this.heavyShotCounter++;
      if (this.heavyShotCounter % 3 !== 0) {
        chosenClip = this.clips.cannonHeavy;
        isHeavyClip = true;
      }
    }

    if (chosenClip.buffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = chosenClip.buffer;
      const pitchJitter = 0.94 + Math.random() * 0.12;
      const barrelDepth = Math.max(0.84, 1 - (barrels - 1) * 0.05);
      src.playbackRate.setValueAtTime(pitchJitter * barrelDepth, now);

      const heavyBoost = isHeavyClip ? 1.18 : 1.0;
      const calibratedGain = Math.min(
        0.95,
        volume * chosenClip.normGain * heavyBoost * (1 + (barrels - 1) * 0.06)
      );
      this.connectSpatialSfx(src, calibratedGain, x, z, isPlayer ? 0 : dist);
      src.start(now, chosenClip.trimOffset);
      return;
    }

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    const startFreq = Math.max(95, 148 - (barrels - 1) * 18);
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.24);
    gain.gain.setValueAtTime(Math.min(0.28, volume * 0.45), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    osc.connect(gain).connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.27);
  }

  private playShipExplosion(volume: number, x: number, z: number, dist: number): void {
    if (this.muted || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - this.lastExplosionTime < 0.1) return;
    this.lastExplosionTime = now;

    const clip = this.clips.explosion;
    if (clip.buffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = clip.buffer;
      src.playbackRate.setValueAtTime(0.92 + Math.random() * 0.14, now);
      const calibratedGain = Math.min(1.05, volume * clip.normGain);
      this.connectSpatialSfx(src, calibratedGain, x, z, dist);
      src.start(now, clip.trimOffset);
      return;
    }
    this.playNoiseBurst(0.45, volume * 0.45, 280, this.computePan(x, z));
  }

  private playWoodCrunch(volume: number, x: number, z: number, dist: number): void {
    if (this.muted || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const cutoff = Math.max(280, 520 - dist * 2);
    this.playNoiseBurst(0.14, volume, cutoff, this.computePan(x, z));
  }

  private playPickup(): void {
    if (this.muted || !this.ctx || !this.uiBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.uiBus) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.045;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.12, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(gain).connect(this.uiBus);
      osc.start(t);
      osc.stop(t + 0.18);
    });
  }

  private playTierFanfare(): void {
    if (this.muted || !this.ctx || !this.uiBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const chord = [392.0, 493.88, 587.33, 783.99];
    chord.forEach((freq, idx) => {
      if (!this.ctx || !this.uiBus) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 1150;

      const t = now + idx * 0.06;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.11, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.52);
      osc.connect(filter).connect(gain).connect(this.uiBus);
      osc.start(t);
      osc.stop(t + 0.54);
    });
  }

  private playDutchmanCharge(): void {
    if (this.muted || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(160, now + 0.95);
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.95);
    gain.gain.setValueAtTime(0.01, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.25);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.98);
    osc.connect(filter).connect(gain).connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 1.0);
    this.playNoiseBurst(0.85, 0.13, 480, 0);
  }

  private playDutchmanSubmerge(): void {
    if (this.muted || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    this.playNoiseBurst(0.55, 0.26, 340, 0);
  }

  private playDutchmanEmerge(): void {
    if (this.muted || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.45);
    gain.gain.setValueAtTime(0.42, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    osc.connect(gain).connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.5);
    this.playNoiseBurst(0.65, 0.34, 900, 0);
  }

  private playMortarThoomp(volume: number, x: number, z: number, dist: number): void {
    if (this.muted || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const clip = this.clips.cannonHeavy.buffer ? this.clips.cannonHeavy : this.clips.cannon;
    if (clip.buffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = clip.buffer;
      src.playbackRate.setValueAtTime(0.74 + Math.random() * 0.06, now);
      const calibratedGain = Math.min(0.82, volume * clip.normGain);
      this.connectSpatialSfx(src, calibratedGain, x, z, dist);
      src.start(now, clip.trimOffset);
      return;
    }
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(58, now + 0.22);
    gain.gain.setValueAtTime(volume * 0.4, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc.connect(gain).connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  private playHeavyBlast(volume: number, x: number, z: number, dist: number): void {
    if (this.muted || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const clip = this.clips.explosion;
    if (clip.buffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = clip.buffer;
      src.playbackRate.setValueAtTime(1.02 + Math.random() * 0.14, now);
      const calibratedGain = Math.min(0.9, volume * clip.normGain);
      this.connectSpatialSfx(src, calibratedGain, x, z, dist);
      src.start(now, clip.trimOffset);
      return;
    }
    this.playNoiseBurst(0.5, volume * 0.4, 460, this.computePan(x, z));
  }

  private playGhostMist(): void {
    if (this.muted || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    for (const [freq, delay] of [
      [587.33, 0],
      [880.0, 0.05],
      [1174.66, 0.1],
    ]) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + delay);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.18, now + delay + 0.55);
      gain.gain.setValueAtTime(0.001, now + delay);
      gain.gain.linearRampToValueAtTime(0.09, now + delay + 0.1);
      gain.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.6);
      osc.connect(gain).connect(this.sfxBus);
      osc.start(now + delay);
      osc.stop(now + delay + 0.62);
    }
    this.playNoiseBurst(0.55, 0.14, 1400, 0);
  }

  private playGreekFireBurst(volume: number, x: number, z: number): void {
    if (this.muted || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(620, now);
    filter.frequency.exponentialRampToValueAtTime(190, now + 0.45);
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(65, now + 0.45);
    gain.gain.setValueAtTime(Math.max(0.001, volume * 0.65), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    osc.connect(filter).connect(gain).connect(this.sfxBus);
    osc.onended = () => {
      try {
        osc.disconnect();
        filter.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
    };
    osc.start(now);
    osc.stop(now + 0.5);
    this.playNoiseBurst(0.5, volume * 0.75, 1150, this.computePan(x, z));
  }

  private playWaterSplash(volume: number, x: number, z: number, scale: number): void {
    if (this.muted || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - this.lastSplashTime < 0.14) return;
    this.lastSplashTime = now;
    const dur = Math.min(0.45, 0.22 + scale * 0.1);
    const cutoff = Math.min(1400, 680 + scale * 320);
    this.playNoiseBurst(dur, Math.min(0.32, volume), cutoff, this.computePan(x, z));
  }

  private playNoiseBurst(duration: number, volume: number, cutoffHz: number, pan = 0): void {
    if (!this.ctx || !this.sfxBus) return;
    const sampleCount = Math.max(64, Math.floor(this.ctx.sampleRate * duration));
    const buffer = this.ctx.createBuffer(1, sampleCount, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount);
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = Math.max(120, cutoffHz);

    const gain = this.ctx.createGain();
    const now = this.ctx.currentTime;
    const safeVol = Number.isFinite(volume) ? Math.max(0.001, volume) : 0.1;
    gain.gain.setValueAtTime(safeVol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + Math.max(0.04, duration));

    let panner: StereoPannerNode | null = null;
    src.connect(filter).connect(gain);
    if (typeof this.ctx.createStereoPanner === 'function' && Number.isFinite(pan) && Math.abs(pan) > 0.02) {
      panner = this.ctx.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-0.9, Math.min(0.9, pan)), now);
      gain.connect(panner).connect(this.sfxBus);
    } else {
      gain.connect(this.sfxBus);
    }
    src.onended = () => {
      try {
        src.disconnect();
        filter.disconnect();
        gain.disconnect();
        panner?.disconnect();
      } catch {
        // Ignore
      }
    };
    src.start(now);
  }
}
