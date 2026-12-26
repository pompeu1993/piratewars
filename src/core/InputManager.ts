export interface InputState {
  throttle: number; // -1..+1
  steer: number; // +1 left, -1 right
  /** Mobile virtual joystick screen-space vector (x: -1 left..+1 right, y: -1 down..+1 up) */
  joyActive: boolean;
  joyX: number;
  joyY: number;
  fireHeld: boolean;
  reloadJustPressed: boolean;
  cameraToggleJustPressed: boolean;
  skill1JustPressed: boolean; // Flying Dutchman (1 / F / Shift)
  skill2JustPressed: boolean; // Bomb Barrel Trap (2)
  skill3JustPressed: boolean; // Mortar Barrage (3)
  skill4JustPressed: boolean; // Phantom Mist (4)
  skill5JustPressed: boolean; // Greek Fire Barrel (5)
  grimoireToggleJustPressed: boolean;
  /** Explicit broadside pick: +1 port (left), -1 starboard (right), 0 unchanged */
  sideOverride: -1 | 0 | 1;
  sideFlipJustPressed: boolean;
  /** Pointer NDC coords if mouse or touch-aim moved since last override */
  pointerNdcX: number;
  pointerNdcY: number;
  usePointerSide: boolean;
  /** True only while a touch finger is actively pressed on the sea canvas */
  touchAimHeld: boolean;
}

export class InputManager {
  private enabled = true;
  private keys = new Set<string>();
  private mouseFireHeld = false;
  private touchFireHeld = false;
  private joyActive = false;
  private joyX = 0;
  private joyY = 0;

  private reloadQueued = false;
  private cameraToggleQueued = false;
  private skill1Queued = false;
  private skill2Queued = false;
  private skill3Queued = false;
  private skill4Queued = false;
  private skill5Queued = false;
  private grimoireToggleQueued = false;
  private sideFlipQueued = false;
  private zoomDelta = 0;
  private sideOverride: -1 | 0 | 1 = 0;
  private pointerNdcX = 0;
  private pointerNdcY = 0;
  private usePointerSide = false;

  // Canvas touch tracking (aiming on open water + two-finger pinch zoom)
  private canvasTouchId: number | null = null;
  private lastPinchDist = 0;

  constructor(private domElement: HTMLElement) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.domElement.addEventListener('mousedown', this.onMouseDown);
    this.domElement.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('mouseup', this.onMouseUp);
    this.domElement.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    this.domElement.addEventListener('touchstart', this.onCanvasTouchStart, { passive: false });
    this.domElement.addEventListener('touchmove', this.onCanvasTouchMove, { passive: false });
    this.domElement.addEventListener('touchend', this.onCanvasTouchEnd, { passive: true });
    this.domElement.addEventListener('touchcancel', this.onCanvasTouchEnd, { passive: true });
  }

  // --- Mobile virtual control hooks (called by HudController touch controls) ---
  setVirtualJoystick(active: boolean, x: number, y: number): void {
    this.joyActive = active;
    this.joyX = x;
    this.joyY = y;
  }

  setTouchFire(held: boolean): void {
    this.touchFireHeld = held;
  }

  setTouchAimNdc(ndcX: number, ndcY: number): void {
    this.pointerNdcX = Math.max(-1, Math.min(1, ndcX));
    this.pointerNdcY = Math.max(-1, Math.min(1, ndcY));
    this.usePointerSide = true;
  }

  queueReload(): void {
    this.reloadQueued = true;
  }

  queueSideFlip(): void {
    this.sideFlipQueued = true;
    this.usePointerSide = false;
  }

  queueCameraToggle(): void {
    this.cameraToggleQueued = true;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.onBlur();
      this.reloadQueued = false;
      this.cameraToggleQueued = false;
      this.skill1Queued = false;
      this.skill2Queued = false;
      this.skill3Queued = false;
      this.skill4Queued = false;
      this.skill5Queued = false;
      this.grimoireToggleQueued = false;
      this.sideFlipQueued = false;
      this.sideOverride = 0;
      this.zoomDelta = 0;
    }
  }

  private isTypingTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.enabled || this.isTypingTarget(e.target)) return;
    const code = this.normalizeMoveCode(e);
    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      e.preventDefault();
    }
    if (!this.keys.has(code)) {
      if (code === 'KeyR') this.reloadQueued = true;
      if (code === 'KeyC') this.cameraToggleQueued = true;
      if (code === 'Digit1' || code === 'KeyF' || code === 'ShiftLeft' || code === 'ShiftRight') {
        this.skill1Queued = true;
      }
      if (code === 'Digit2') this.skill2Queued = true;
      if (code === 'Digit3') this.skill3Queued = true;
      if (code === 'Digit4') this.skill4Queued = true;
      if (code === 'Digit5') this.skill5Queued = true;
      if (code === 'KeyG') this.grimoireToggleQueued = true;
      if (code === 'KeyQ') {
        this.sideOverride = 1; // Bombordo (Esquerda)
        this.usePointerSide = false;
      }
      if (code === 'KeyE') {
        this.sideOverride = -1; // Boreste (Direita)
        this.usePointerSide = false;
      }
    }
    this.keys.add(code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
    this.keys.delete(this.normalizeMoveCode(e));
  };

  private normalizeMoveCode(e: KeyboardEvent): string {
    if (e.code) return e.code;
    const k = e.key?.toLowerCase();
    if (k === 'w') return 'KeyW';
    if (k === 's') return 'KeyS';
    if (k === 'a') return 'KeyA';
    if (k === 'd') return 'KeyD';
    if (k === ' ') return 'Space';
    return e.key || '';
  }

  private onContextMenu = (e: MouseEvent): void => {
    if (this.enabled) e.preventDefault();
  };

  private onVisibilityChange = (): void => {
    if (document.hidden) {
      this.onBlur();
    }
  };

  private onBlur = (): void => {
    this.keys.clear();
    this.mouseFireHeld = false;
    this.touchFireHeld = false;
    this.joyActive = false;
    this.joyX = 0;
    this.joyY = 0;
    this.canvasTouchId = null;
    this.lastPinchDist = 0;
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (!this.enabled) return;
    if (e.button === 0) {
      this.updatePointerFromCoords(e.clientX, e.clientY);
      this.usePointerSide = true;
      this.mouseFireHeld = true;
    }
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (!this.enabled) return;
    this.updatePointerFromCoords(e.clientX, e.clientY);
    this.usePointerSide = true;
  };

  private updatePointerFromCoords(clientX: number, clientY: number): void {
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.pointerNdcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdcY = -((clientY - rect.top) / rect.height) * 2 + 1;
  }

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) {
      this.mouseFireHeld = false;
    }
  };

  // Touch directly on the ocean canvas sets aim direction (broadside, mortars, Greek fire, Dutchman) & pinch zoom
  private onCanvasTouchStart = (e: TouchEvent): void => {
    if (!this.enabled) return;
    e.preventDefault();
    // Self-heal stale canvasTouchId if a previous touchend was dropped by the OS
    if (this.canvasTouchId !== null) {
      let stillActive = false;
      for (let i = 0; i < e.touches.length; i++) {
        if (e.touches[i].identifier === this.canvasTouchId) {
          stillActive = true;
          break;
        }
      }
      if (!stillActive) this.canvasTouchId = null;
    }
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      this.lastPinchDist = Math.hypot(dx, dy);
      this.canvasTouchId = null;
      return;
    }
    if (e.changedTouches.length > 0 && this.canvasTouchId === null) {
      const t = e.changedTouches[0];
      this.canvasTouchId = t.identifier;
      this.updatePointerFromCoords(t.clientX, t.clientY);
      this.usePointerSide = true;
    }
  };

  private onCanvasTouchMove = (e: TouchEvent): void => {
    if (!this.enabled) return;
    e.preventDefault();
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (this.lastPinchDist > 0) {
        const diff = this.lastPinchDist - dist;
        if (Math.abs(diff) > 10) {
          this.zoomDelta += Math.sign(diff) * 0.45;
          this.lastPinchDist = dist;
        }
      }
      return;
    }
    if (this.canvasTouchId !== null) {
      for (let i = 0; i < e.touches.length; i++) {
        const t = e.touches[i];
        if (t.identifier === this.canvasTouchId) {
          this.updatePointerFromCoords(t.clientX, t.clientY);
          this.usePointerSide = true;
          break;
        }
      }
    }
  };

  private onCanvasTouchEnd = (e: TouchEvent): void => {
    if (e.touches.length < 2) {
      this.lastPinchDist = 0;
    }
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === this.canvasTouchId) {
        this.canvasTouchId = null;
        break;
      }
    }
  };

  private onWheel = (e: WheelEvent): void => {
    if (!this.enabled) return;
    this.zoomDelta += Math.sign(e.deltaY);
  };

  consumeZoomDelta(): number {
    const d = this.zoomDelta;
    this.zoomDelta = 0;
    return d;
  }

  sample(): InputState {
    const forward = this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0;
    const backward = this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0;
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0;
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0;

    const state: InputState = {
      throttle: forward - backward,
      steer: left - right,
      joyActive: this.joyActive,
      joyX: this.joyX,
      joyY: this.joyY,
      fireHeld: this.keys.has('Space') || this.mouseFireHeld || this.touchFireHeld,
      reloadJustPressed: this.reloadQueued,
      cameraToggleJustPressed: this.cameraToggleQueued,
      skill1JustPressed: this.skill1Queued,
      skill2JustPressed: this.skill2Queued,
      skill3JustPressed: this.skill3Queued,
      skill4JustPressed: this.skill4Queued,
      skill5JustPressed: this.skill5Queued,
      grimoireToggleJustPressed: this.grimoireToggleQueued,
      sideOverride: this.sideOverride,
      sideFlipJustPressed: this.sideFlipQueued,
      pointerNdcX: this.pointerNdcX,
      pointerNdcY: this.pointerNdcY,
      usePointerSide: this.usePointerSide,
      touchAimHeld: this.canvasTouchId !== null,
    };

    this.reloadQueued = false;
    this.cameraToggleQueued = false;
    this.skill1Queued = false;
    this.skill2Queued = false;
    this.skill3Queued = false;
    this.skill4Queued = false;
    this.skill5Queued = false;
    this.grimoireToggleQueued = false;
    this.sideFlipQueued = false;
    this.sideOverride = 0;
    return state;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.domElement.removeEventListener('mousedown', this.onMouseDown);
    this.domElement.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('mouseup', this.onMouseUp);
    this.domElement.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('wheel', this.onWheel);
    this.domElement.removeEventListener('touchstart', this.onCanvasTouchStart);
    this.domElement.removeEventListener('touchmove', this.onCanvasTouchMove);
    this.domElement.removeEventListener('touchend', this.onCanvasTouchEnd);
    this.domElement.removeEventListener('touchcancel', this.onCanvasTouchEnd);
  }
}
