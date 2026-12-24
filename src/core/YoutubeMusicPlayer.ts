// Official YouTube IFrame Player API wrapper for seamless, infinite-loop game soundtrack playback.
// Uses a non-blocking off-screen player (never display:none/0x0 so browsers never throttle audio),
// double-layer infinite repeat (native playlist loop + ENDED seekTo(0) watchdog), and safe guards
// so adblockers or offline clients never interrupt gameplay.

interface YtPlayerInstance {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead?: boolean): void;
  mute(): void;
  unMute(): void;
  setVolume(volume: number): void;
  getPlayerState(): number;
  getCurrentTime(): number;
  getDuration(): number;
  getIframe(): HTMLIFrameElement;
  destroy(): void;
}

interface YtGlobalApi {
  Player: new (
    elementId: string | HTMLElement,
    options: {
      width?: string | number;
      height?: string | number;
      videoId: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (event: { target: YtPlayerInstance }) => void;
        onStateChange?: (event: { data: number; target: YtPlayerInstance }) => void;
        onError?: (event: { data: number }) => void;
      };
    }
  ) => YtPlayerInstance;
  PlayerState?: {
    UNSTARTED: -1;
    ENDED: 0;
    PLAYING: 1;
    PAUSED: 2;
    BUFFERING: 3;
    CUED: 5;
  };
}

declare global {
  interface Window {
    YT?: YtGlobalApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const YT_STATE_ENDED = 0;
const YT_STATE_PLAYING = 1;
const YT_STATE_BUFFERING = 3;

const YT_API_SCRIPT_SRC = 'https://www.youtube.com/iframe_api';

let ytApiPromise: Promise<YtGlobalApi | null> | null = null;

function loadYouTubeIframeApi(): Promise<YtGlobalApi | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  if (window.YT && typeof window.YT.Player === 'function') {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<YtGlobalApi | null>((resolve) => {
    let settled = false;
    const finish = (api: YtGlobalApi | null) => {
      if (settled) return;
      settled = true;
      resolve(api);
    };

    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      try {
        prevReady?.();
      } catch {
        // Ignore third-party handler errors
      }
      finish(window.YT ?? null);
    };

    const existing = document.querySelector<HTMLScriptElement>(`script[src="${YT_API_SCRIPT_SRC}"]`);
    if (!existing) {
      const script = document.createElement('script');
      script.src = YT_API_SCRIPT_SRC;
      script.async = true;
      script.onerror = () => finish(null);
      document.head.appendChild(script);
    }

    // Fail gracefully if blocked by firewall/adblocker
    window.setTimeout(() => {
      finish(window.YT && typeof window.YT.Player === 'function' ? window.YT : null);
    }, 12000);
  });

  return ytApiPromise;
}

export class YoutubeMusicPlayer {
  private readonly videoId: string;
  private hostEl: HTMLDivElement | null = null;
  private player: YtPlayerInstance | null = null;
  private ready = false;
  private playingConfirmed = false;
  private unlocked = false;
  private muted = false;
  private baseVolume: number;
  private currentVolume: number;
  private loopWatchdogId: number | null = null;
  private gestureAttached = false;

  constructor(videoId: string, baseVolume = 36) {
    this.videoId = videoId;
    this.baseVolume = Math.max(0, Math.min(100, Math.round(baseVolume)));
    this.currentVolume = this.baseVolume;

    this.mountAndInit();
    this.attachGestureRetries();
  }

  private mountAndInit(): void {
    if (typeof document === 'undefined') return;

    // Non-zero off-screen host so Chrome/Safari never throttle hidden 0x0 or display:none iframes
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText =
      'position:fixed;left:-9999px;bottom:0;width:200px;height:112px;opacity:0.001;pointer-events:none;overflow:hidden;z-index:-1;';
    const target = document.createElement('div');
    host.appendChild(target);
    document.body.appendChild(host);
    this.hostEl = host;

    void loadYouTubeIframeApi().then((YT) => {
      if (!YT || !this.hostEl) return;
      try {
        const playerVars: Record<string, string | number> = {
          autoplay: 0,
          controls: 0,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          modestbranding: 1,
          playsinline: 1,
          rel: 0,
          vq: 'small', // Lowest video quality (144p) since we only play audio -> saves mobile CPU/battery!
          loop: 1,
          playlist: this.videoId, // Required by YouTube IFrame API for single-video native looping
        };
        if (window.location.origin && window.location.origin.startsWith('http')) {
          playerVars.origin = window.location.origin;
        }

        this.player = new YT.Player(target, {
          width: 200,
          height: 112,
          videoId: this.videoId,
          playerVars,
          events: {
            onReady: (ev) => {
              this.ready = true;
              try {
                const iframe = ev.target.getIframe();
                iframe.setAttribute('allow', 'autoplay; encrypted-media');
                iframe.setAttribute('tabindex', '-1');
              } catch {
                // Ignore
              }
              this.syncPlaybackState();
              this.startLoopWatchdog();
            },
            onStateChange: (ev) => {
              if (ev.data === YT_STATE_PLAYING) {
                this.playingConfirmed = true;
                this.detachGestureRetries();
                this.applyVolumeAndMute();
              } else if (ev.data === YT_STATE_ENDED) {
                // Guaranteed immediate repeat whenever the track finishes
                if (!this.muted && this.unlocked) {
                  try {
                    ev.target.seekTo(0, true);
                    ev.target.playVideo();
                  } catch {
                    // Ignore
                  }
                }
              }
            },
            onError: (ev) => {
              console.warn(`[YoutubeMusicPlayer] Erro de reprodução YouTube (código ${ev.data}) para ${this.videoId}`);
            },
          },
        });
      } catch (err) {
        console.warn('[YoutubeMusicPlayer] Falha ao inicializar player YouTube:', err);
      }
    });
  }

  /** Called from SoundManager on user interaction to unlock browser autoplay */
  unlockAndPlay(): void {
    this.unlocked = true;
    this.syncPlaybackState();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (!muted) {
      this.unlocked = true;
    }
    this.syncPlaybackState();
  }

  /** Smoothly lowers music level while submerged (Flying Dutchman) and restores on surface */
  setUnderwaterDuck(isUnderwater: boolean): void {
    const nextVol = isUnderwater ? Math.max(8, Math.round(this.baseVolume * 0.48)) : this.baseVolume;
    if (nextVol === this.currentVolume) return;
    this.currentVolume = nextVol;
    if (this.ready && this.player && !this.muted) {
      try {
        this.player.setVolume(this.currentVolume);
      } catch {
        // Ignore
      }
    }
  }

  private applyVolumeAndMute(): void {
    if (!this.ready || !this.player) return;
    try {
      if (this.muted) {
        this.player.mute();
      } else {
        this.player.unMute();
        this.player.setVolume(this.currentVolume);
      }
    } catch {
      // Ignore
    }
  }

  private syncPlaybackState(): void {
    if (!this.ready || !this.player) return;
    try {
      if (this.muted) {
        this.player.mute();
        this.player.pauseVideo();
        return;
      }
      if (!this.unlocked) return;

      this.player.unMute();
      this.player.setVolume(this.currentVolume);
      const state = this.player.getPlayerState();
      if (state !== YT_STATE_PLAYING && state !== YT_STATE_BUFFERING) {
        this.player.playVideo();
      }
    } catch {
      // Browser may still require a fresh gesture after onReady; gesture listener retries seamlessly
    }
  }

  private readonly handleUserGesture = (): void => {
    this.unlocked = true;
    if (!this.muted && this.ready && !this.playingConfirmed) {
      this.syncPlaybackState();
    }
  };

  private attachGestureRetries(): void {
    if (this.gestureAttached || typeof window === 'undefined') return;
    this.gestureAttached = true;
    // Keep listening passively until YouTube confirms PLAYING (covers mobile iOS Safari gesture timing)
    window.addEventListener('pointerdown', this.handleUserGesture, { passive: true });
    window.addEventListener('keydown', this.handleUserGesture, { passive: true });
    window.addEventListener('click', this.handleUserGesture, { passive: true });
  }

  private detachGestureRetries(): void {
    if (!this.gestureAttached || typeof window === 'undefined') return;
    this.gestureAttached = false;
    window.removeEventListener('pointerdown', this.handleUserGesture);
    window.removeEventListener('keydown', this.handleUserGesture);
    window.removeEventListener('click', this.handleUserGesture);
  }

  private startLoopWatchdog(): void {
    if (this.loopWatchdogId !== null || typeof window === 'undefined') return;
    // Ultra-lightweight 2.5s safety check so the track ALWAYS repeats even if a browser drops ENDED
    this.loopWatchdogId = window.setInterval(() => {
      if (!this.ready || !this.player || this.muted || !this.unlocked) return;
      try {
        const state = this.player.getPlayerState();
        if (state === YT_STATE_ENDED) {
          this.player.seekTo(0, true);
          this.player.playVideo();
          return;
        }
        if (state === YT_STATE_PLAYING) {
          const dur = this.player.getDuration();
          const cur = this.player.getCurrentTime();
          if (dur > 2 && cur >= dur - 0.35) {
            this.player.seekTo(0, true);
            this.player.playVideo();
          }
        }
      } catch {
        // Ignore
      }
    }, 2500);
  }

  dispose(): void {
    this.detachGestureRetries();
    if (this.loopWatchdogId !== null) {
      window.clearInterval(this.loopWatchdogId);
      this.loopWatchdogId = null;
    }
    try {
      this.player?.destroy();
    } catch {
      // Ignore
    }
    this.player = null;
    this.hostEl?.remove();
    this.hostEl = null;
  }
}
