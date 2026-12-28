import * as THREE from 'three';

export type CameraMode = 'isometric' | 'chase';

export type GarageCameraFocus =
  | 'turntable'
  | 'overview'
  | 'cannons'
  | 'ram'
  | 'sail'
  | 'armor'
  | 'helm'
  | 'skill'
  | 'accessory'
  | 'paint';

export interface CameraAimInput {
  hasPointer: boolean;
  pointerNdcX: number;
  pointerNdcY: number;
  broadsideDirX: number;
  broadsideDirZ: number;
  /** True only while a touch finger is actively dragging on the sea to aim */
  touchAimHeld?: boolean;
}

export class CameraController {
  public mode: CameraMode = 'isometric';
  private isTouchDevice = false;

  private currentPos = new THREE.Vector3(0, 26, -24);
  private currentLook = new THREE.Vector3(0, 1, 0);
  // Reusable scratch targets -> ZERO per-frame GC allocations!
  private readonly targetPos = new THREE.Vector3();
  private readonly targetLook = new THREE.Vector3();

  private smoothAimX = 0;
  private smoothAimZ = 0;
  private smoothExpand = 0;
  private attractFocusX = 0;
  private attractFocusZ = 0;
  private zoomFactor = 1.0;
  private showcaseZoom = 1.0;
  private targetShowcaseZoom = 1.0;
  private trauma = 0;
  private shakeClock = 0;
  private baseFov = 50;
  private currentFov = 50;

  setTouchMode(isTouch: boolean): void {
    this.isTouchDevice = isTouch;
  }

  /** Dramatic sweeping orbital camera framing the live 3D pirate battle behind the login screen */
  updateAttractCamera(
    camera: THREE.PerspectiveCamera,
    dt: number,
    simTime: number,
    ships: ReadonlyArray<{
      alive: boolean;
      x: number;
      z: number;
      aiState: string;
      stats: { effectiveLength: number; level: number };
    }>
  ): { focusX: number; focusZ: number } {
    let sumX = 0;
    let sumZ = 0;
    let totalW = 0;
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      if (!s.alive) continue;
      const combatWeight = s.aiState === 'engage' ? 2.4 : 1.0;
      const sizeWeight = 0.8 + s.stats.level * 0.16;
      const w = combatWeight * sizeWeight;
      sumX += s.x * w;
      sumZ += s.z * w;
      totalW += w;
    }

    const targetX = totalW > 0.01 ? sumX / totalW : 0;
    const targetZ = totalW > 0.01 ? sumZ / totalW : 0;
    const focusSmooth = 1 - Math.exp(-dt * 0.75);
    this.attractFocusX += (targetX - this.attractFocusX) * focusSmooth;
    this.attractFocusZ += (targetZ - this.attractFocusZ) * focusSmooth;

    const orbitAngle = simTime * 0.125;
    const radius = 43 + Math.sin(simTime * 0.22) * 7;
    const height = 21.5 + Math.sin(simTime * 0.31) * 3.5;

    this.targetPos.set(
      this.attractFocusX + Math.sin(orbitAngle) * radius,
      height,
      this.attractFocusZ + Math.cos(orbitAngle) * radius
    );
    this.targetLook.set(
      this.attractFocusX + Math.cos(orbitAngle * 1.4) * 4.5,
      2.6,
      this.attractFocusZ - Math.sin(orbitAngle * 1.4) * 4.5
    );

    const desiredFar = this.isTouchDevice ? 380 : 720;
    if (Math.abs(camera.far - desiredFar) > 40) {
      camera.far = desiredFar;
      camera.updateProjectionMatrix();
    }

    const camSmooth = 1 - Math.exp(-dt * 2.2);
    this.currentPos.lerp(this.targetPos, camSmooth);
    this.currentLook.lerp(this.targetLook, camSmooth);

    this.shakeClock += dt;
    this.trauma = Math.max(0, this.trauma - dt * 2.1);
    const shake = this.trauma * this.trauma * 0.85;
    const ox = shake > 0.001 ? (Math.sin(this.shakeClock * 31.7) * 0.65 + Math.sin(this.shakeClock * 53.1) * 0.35) * shake : 0;
    const oy = shake > 0.001 ? (Math.cos(this.shakeClock * 27.3) * 0.65 + Math.sin(this.shakeClock * 47.9) * 0.35) * shake * 0.6 : 0;
    const oz = shake > 0.001 ? (Math.sin(this.shakeClock * 37.9 + 1.4) * 0.65 + Math.cos(this.shakeClock * 59.3) * 0.35) * shake : 0;

    camera.position.set(this.currentPos.x + ox, this.currentPos.y + oy, this.currentPos.z + oz);
    camera.lookAt(this.currentLook.x, this.currentLook.y, this.currentLook.z);

    return { focusX: this.attractFocusX, focusZ: this.attractFocusZ };
  }

  /** Smooth mouse-wheel zoom inside the 3D Shipyard drydock */
  adjustShowcaseZoom(delta: number): void {
    if (delta === 0) return;
    this.targetShowcaseZoom = THREE.MathUtils.clamp(
      this.targetShowcaseZoom + delta * 0.12,
      0.42,
      1.75
    );
  }

  resetShowcaseZoom(): void {
    this.showcaseZoom = 1.0;
    this.targetShowcaseZoom = 1.0;
  }

  /**
   * Dynamic 3D Shipyard & Garage Camera:
   * - 'turntable': Vigilante 8 / Twisted Metal heroic slow-rotating showcase!
   * - Slot focuses ('cannons', 'ram', 'sail', 'armor', 'helm', 'skill', 'accessory', 'paint'):
   *   Need for Speed style smooth orbital glide focusing right onto the part being customized!
   */
  updateShowcaseCamera(
    camera: THREE.PerspectiveCamera,
    dt: number,
    simTime: number,
    shipX: number,
    shipZ: number,
    effectiveLength: number,
    userOrbitOffset = 0,
    focus: GarageCameraFocus = 'overview'
  ): void {
    this.showcaseZoom += (this.targetShowcaseZoom - this.showcaseZoom) * (1 - Math.exp(-dt * 10));
    const isDesktopWide = typeof window !== 'undefined' && window.innerWidth >= 920;
    const baseScale = Math.max(0.85, effectiveLength / 8.5) * this.showcaseZoom;

    let baseAngle = 0.68;
    let radius = 15.8 * baseScale;
    let height = 8.4 * baseScale;
    let lookY = 2.4;
    let lookZ = 0;

    switch (focus) {
      case 'turntable':
        baseAngle = simTime * 0.34;
        radius = 16.5 * baseScale;
        height = 6.8 * baseScale;
        lookY = 2.6;
        break;
      case 'cannons':
        baseAngle = 1.48;
        radius = 12.2 * baseScale;
        height = 5.4 * baseScale;
        lookY = 2.2;
        break;
      case 'ram':
        baseAngle = 0.28;
        radius = 11.4 * baseScale;
        height = 4.6 * baseScale;
        lookY = 1.8;
        lookZ = effectiveLength * 0.36;
        break;
      case 'sail':
        baseAngle = 0.86;
        radius = 18.8 * baseScale;
        height = 8.4 * baseScale;
        lookY = 4.6;
        break;
      case 'armor':
        baseAngle = 1.18;
        radius = 12.8 * baseScale;
        height = 5.0 * baseScale;
        lookY = 1.7;
        break;
      case 'helm':
        baseAngle = Math.PI - 0.44;
        radius = 11.6 * baseScale;
        height = 6.0 * baseScale;
        lookY = 2.8;
        lookZ = -effectiveLength * 0.3;
        break;
      case 'skill':
      case 'accessory':
        baseAngle = 0.72;
        radius = 13.8 * baseScale;
        height = 7.4 * baseScale;
        lookY = 2.4;
        break;
      case 'paint':
      case 'overview':
      default:
        baseAngle = 0.66;
        radius = 15.8 * baseScale;
        height = 8.0 * baseScale;
        lookY = 2.5;
        break;
    }

    const angle = baseAngle + userOrbitOffset;
    const camX = shipX + Math.sin(angle) * radius;
    const camZ = shipZ + Math.cos(angle) * radius;

    const rightX = Math.cos(angle);
    const rightZ = -Math.sin(angle);
    const screenShift =
      focus === 'turntable'
        ? isDesktopWide
          ? 2.2 * Math.max(0.7, baseScale)
          : 0
        : isDesktopWide
          ? 2.8 * Math.max(0.7, baseScale)
          : 0;

    this.targetPos.set(camX + rightX * screenShift, height, camZ + rightZ * screenShift);
    this.targetLook.set(shipX + rightX * screenShift, lookY, shipZ + lookZ + rightZ * screenShift);

    const smooth = 1 - Math.exp(-dt * 6.5);
    this.currentPos.lerp(this.targetPos, smooth);
    this.currentLook.lerp(this.targetLook, smooth);

    camera.position.copy(this.currentPos);
    camera.lookAt(this.currentLook);
  }

  toggleMode(): CameraMode {
    this.mode = this.mode === 'isometric' ? 'chase' : 'isometric';
    return this.mode;
  }

  adjustZoom(delta: number): void {
    if (delta === 0) return;
    this.zoomFactor = THREE.MathUtils.clamp(this.zoomFactor + delta * 0.11, 0.52, 1.85);
  }

  addTrauma(amount: number): void {
    this.trauma = Math.min(1.0, this.trauma + amount);
  }

  snapTo(x: number, z: number, yaw: number, effectiveLength: number): void {
    this.smoothAimX = 0;
    this.smoothAimZ = 0;
    this.smoothExpand = 0;
    this.computeTargets(x, z, yaw, 0, 0, effectiveLength, 0, 0, 0);
    this.currentPos.copy(this.targetPos);
    this.currentLook.copy(this.targetLook);
  }

  private computeTargets(
    x: number,
    z: number,
    yaw: number,
    vx: number,
    vz: number,
    effectiveLength: number,
    aimOffsetX: number,
    aimOffsetZ: number,
    aimExpand: number
  ): void {
    const baseSizeScale = (1 + (effectiveLength - 3.7) * 0.13) * this.zoomFactor;
    const sizeScale = baseSizeScale * (1 + aimExpand * (this.isTouchDevice ? 0.08 : 0.17));
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);

    if (this.mode === 'isometric') {
      if (this.isTouchDevice) {
        // AAA Mobile Camera (Brawl Stars / Wild Rift style):
        // - Pure North-Up alignment (sideOffset = 0) -> Joystick UP/DOWN/LEFT/RIGHT maps 1:1 to screen!
        // - Ship stays comfortably centered slightly above bottom thumb controls (slight -Z framing offset).
        // - Equal pan on pos & look -> camera orientation NEVER twists under the player's thumb!
        const isPortrait = typeof window !== 'undefined' && window.innerHeight > window.innerWidth;
        const distBack = (isPortrait ? 25.5 : 23.0) * sizeScale;
        const height = (isPortrait ? 33.0 : 28.0) * sizeScale;
        const thumbClearanceZ = isPortrait ? -2.4 * sizeScale : -1.0 * sizeScale;
        const velLeadX = THREE.MathUtils.clamp(vx * 0.22, -4.5, 4.5);
        const velLeadZ = THREE.MathUtils.clamp(vz * 0.22, -4.5, 4.5);

        const panX = velLeadX + aimOffsetX;
        const panZ = velLeadZ + aimOffsetZ + thumbClearanceZ;

        this.targetPos.set(x + panX, height, z - distBack + panZ);
        this.targetLook.set(x + panX, Math.min(3.8, effectiveLength * 0.18), z + panZ);
        return;
      }

      const distBack = 25 * sizeScale;
      const height = 27 * sizeScale;
      const sideOffset = -12 * sizeScale;
      const lookAhead = Math.min(8, effectiveLength * 0.55);

      // Desktop: shift camera & look target smoothly in aiming direction so vision expands where you aim
      this.targetPos.set(
        x + sideOffset + aimOffsetX * 0.85,
        height,
        z - distBack + aimOffsetZ * 0.85
      );
      this.targetLook.set(
        x + fwdX * lookAhead + vx * 0.16 + aimOffsetX * 1.12,
        Math.min(4.5, effectiveLength * 0.2),
        z + fwdZ * lookAhead + vz * 0.16 + aimOffsetZ * 1.12
      );
      return;
    }

    // Chase camera directly behind the stern
    const distBack = (this.isTouchDevice ? 21 : 18) * sizeScale;
    const height = (this.isTouchDevice ? 13.5 : 10.8) * sizeScale;
    const lookAhead = (this.isTouchDevice ? 8.5 : 10) * sizeScale;
    const aimScalePos = this.isTouchDevice ? 0.12 : 0.35;
    const aimScaleLook = this.isTouchDevice ? 0.32 : 0.95;

    this.targetPos.set(
      x - fwdX * distBack + aimOffsetX * aimScalePos,
      height,
      z - fwdZ * distBack + aimOffsetZ * aimScalePos
    );
    this.targetLook.set(
      x + fwdX * lookAhead + aimOffsetX * aimScaleLook,
      Math.min(4.5, effectiveLength * 0.25),
      z + fwdZ * lookAhead + aimOffsetZ * aimScaleLook
    );
  }

  update(
    camera: THREE.PerspectiveCamera,
    dt: number,
    x: number,
    z: number,
    yaw: number,
    vx: number,
    vz: number,
    effectiveLength: number,
    aim: CameraAimInput
  ): void {
    const baseSizeScale = (1 + (effectiveLength - 3.7) * 0.13) * this.zoomFactor;

    let targetAimX = 0;
    let targetAimZ = 0;
    let targetExpand = 0;

    if (this.isTouchDevice) {
      // Mobile: NEVER fling the ship off-screen!
      // Only apply a subtle, comfortable aim shift while actively touching the sea; recenter gently on release.
      if (aim.touchAimHeld && aim.hasPointer) {
        const rawMag = Math.hypot(aim.pointerNdcX, aim.pointerNdcY);
        const strength = Math.max(0, Math.min(1, (rawMag - 0.12) / 0.88));
        const invMag = rawMag > 0.0001 ? 1 / rawMag : 0;
        const ndcX = aim.pointerNdcX * invMag;
        const ndcY = aim.pointerNdcY * invMag;
        const mobileReach = 5.5 * baseSizeScale * strength;
        if (this.mode === 'isometric') {
          // North-up basis: screen +X is world -X (camera looks from -Z toward +Z!), screen +Y is world +Z!
          targetAimX = -ndcX * mobileReach;
          targetAimZ = ndcY * mobileReach;
        } else {
          const camFwdX = Math.sin(yaw);
          const camFwdZ = Math.cos(yaw);
          const camRightX = -camFwdZ;
          const camRightZ = camFwdX;
          targetAimX = (camRightX * ndcX + camFwdX * ndcY) * mobileReach;
          targetAimZ = (camRightZ * ndcX + camFwdZ * ndcY) * mobileReach;
        }
        targetExpand = strength * 0.45;
      } else {
        // Very gentle broadside peek (3m) keeping the player ship squarely in view at all times
        const peek = 2.8 * baseSizeScale;
        targetAimX = aim.broadsideDirX * peek;
        targetAimZ = aim.broadsideDirZ * peek;
        targetExpand = 0.15;
      }
    } else {
      // Desktop: full tactical cursor-guided vision expansion
      let camFwdX: number;
      let camFwdZ: number;
      if (this.mode === 'isometric') {
        const inv = 1 / Math.hypot(12, 25);
        camFwdX = 12 * inv;
        camFwdZ = 25 * inv;
      } else {
        camFwdX = Math.sin(yaw);
        camFwdZ = Math.cos(yaw);
      }
      const camRightX = -camFwdZ;
      const camRightZ = camFwdX;

      if (aim.hasPointer) {
        const rawMag = Math.hypot(aim.pointerNdcX, aim.pointerNdcY);
        const clampedMag = Math.min(1, rawMag);
        const deadzone = 0.08;
        const strength = clampedMag <= deadzone ? 0 : (clampedMag - deadzone) / (1 - deadzone);
        const eased = Math.pow(strength, 0.9);
        const invMag = rawMag > 0.0001 ? 1 / rawMag : 0;
        const ndcDirX = aim.pointerNdcX * invMag;
        const ndcDirY = aim.pointerNdcY * invMag;

        const worldAimX = camRightX * ndcDirX + camFwdX * ndcDirY;
        const worldAimZ = camRightZ * ndcDirX + camFwdZ * ndcDirY;

        const maxReach = 19.5 * baseSizeScale;
        targetAimX = worldAimX * maxReach * eased + aim.broadsideDirX * (4.5 * baseSizeScale);
        targetAimZ = worldAimZ * maxReach * eased + aim.broadsideDirZ * (4.5 * baseSizeScale);
        targetExpand = eased;
      } else {
        const kbReach = 13.5 * baseSizeScale;
        targetAimX = aim.broadsideDirX * kbReach;
        targetAimZ = aim.broadsideDirZ * kbReach;
        targetExpand = 0.55;
      }
    }

    const aimSmooth = 1 - Math.exp(-dt * (this.isTouchDevice ? 3.8 : 4.8));
    this.smoothAimX += (targetAimX - this.smoothAimX) * aimSmooth;
    this.smoothAimZ += (targetAimZ - this.smoothAimZ) * aimSmooth;
    this.smoothExpand += (targetExpand - this.smoothExpand) * aimSmooth;

    this.computeTargets(
      x,
      z,
      yaw,
      vx,
      vz,
      effectiveLength,
      this.smoothAimX,
      this.smoothAimZ,
      this.smoothExpand
    );

    const minFar = this.isTouchDevice ? 360 : 650;
    const neededFar = Math.max(minFar, this.targetPos.y * (this.isTouchDevice ? 9 : 12) + 220);
    // AAA subtle dynamic FOV breathing at high sail speed (zero disorientation, rich speed sensation!)
    const speedMag = Math.hypot(vx, vz);
    const desiredFov = this.baseFov + THREE.MathUtils.clamp((speedMag - 8) * 0.24, 0, this.isTouchDevice ? 3.5 : 5.5);
    this.currentFov += (desiredFov - this.currentFov) * (1 - Math.exp(-dt * 3.8));
    let projDirty = false;
    if (Math.abs(camera.far - neededFar) > 40) {
      camera.far = neededFar;
      projDirty = true;
    }
    if (Math.abs(camera.fov - this.currentFov) > 0.08) {
      camera.fov = this.currentFov;
      projDirty = true;
    }
    if (projDirty) {
      camera.updateProjectionMatrix();
    }

    const posRate = this.mode === 'chase' ? 5.2 : this.isTouchDevice ? 8.8 : 6.2;
    const lookRate = this.isTouchDevice ? 10.8 : 8.8;
    this.currentPos.lerp(this.targetPos, 1 - Math.exp(-dt * posRate));
    this.currentLook.lerp(this.targetLook, 1 - Math.exp(-dt * lookRate));

    // AAA multi-frequency smooth harmonic trauma shake (punchy & clean, zero harsh white-noise jitter!)
    this.shakeClock += dt;
    this.trauma = Math.max(0, this.trauma - dt * 1.9);
    const shake = this.trauma * this.trauma * (this.isTouchDevice ? 0.95 : 1.4);
    const ox = shake > 0.001 ? (Math.sin(this.shakeClock * 34.3) * 0.65 + Math.cos(this.shakeClock * 57.1) * 0.35) * shake : 0;
    const oy = shake > 0.001 ? (Math.cos(this.shakeClock * 29.7) * 0.65 + Math.sin(this.shakeClock * 51.3) * 0.35) * shake * 0.7 : 0;
    const oz = shake > 0.001 ? (Math.sin(this.shakeClock * 41.1 + 1.2) * 0.65 + Math.cos(this.shakeClock * 63.7) * 0.35) * shake : 0;

    camera.position.set(this.currentPos.x + ox, this.currentPos.y + oy, this.currentPos.z + oz);
    camera.lookAt(this.currentLook.x, this.currentLook.y, this.currentLook.z);
  }
}
