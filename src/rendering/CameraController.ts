import * as THREE from 'three';

export type CameraMode = 'isometric' | 'chase';

export interface CameraAimInput {
  hasPointer: boolean;
  pointerNdcX: number;
  pointerNdcY: number;
  broadsideDirX: number;
  broadsideDirZ: number;
}

export class CameraController {
  public mode: CameraMode = 'isometric';
  private currentPos = new THREE.Vector3(0, 26, -24);
  private currentLook = new THREE.Vector3(0, 1, 0);
  private smoothAimX = 0;
  private smoothAimZ = 0;
  private smoothExpand = 0;
  private attractFocusX = 0;
  private attractFocusZ = 0;
  private zoomFactor = 1.0;
  private trauma = 0;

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
      // Weight ships actively engaged in broadside combat and larger flagships higher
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

    const desiredPos = new THREE.Vector3(
      this.attractFocusX + Math.sin(orbitAngle) * radius,
      height,
      this.attractFocusZ + Math.cos(orbitAngle) * radius
    );
    const desiredLook = new THREE.Vector3(
      this.attractFocusX + Math.cos(orbitAngle * 1.4) * 4.5,
      2.6,
      this.attractFocusZ - Math.sin(orbitAngle * 1.4) * 4.5
    );

    if (camera.far < 720) {
      camera.far = 720;
      camera.updateProjectionMatrix();
    }

    const camSmooth = 1 - Math.exp(-dt * 2.2);
    this.currentPos.lerp(desiredPos, camSmooth);
    this.currentLook.lerp(desiredLook, camSmooth);

    // Subtle combat rumble when nearby broadsides explode
    this.trauma = Math.max(0, this.trauma - dt * 2.1);
    const shake = this.trauma * this.trauma * 0.85;
    const ox = shake > 0.001 ? (Math.random() * 2 - 1) * shake : 0;
    const oy = shake > 0.001 ? (Math.random() * 2 - 1) * shake * 0.6 : 0;
    const oz = shake > 0.001 ? (Math.random() * 2 - 1) * shake : 0;

    camera.position.set(this.currentPos.x + ox, this.currentPos.y + oy, this.currentPos.z + oz);
    camera.lookAt(this.currentLook.x, this.currentLook.y, this.currentLook.z);

    return { focusX: this.attractFocusX, focusZ: this.attractFocusZ };
  }

  /** Heroic close-up turntable camera for the 3D Shipyard customization lobby before spawning */
  updateShowcaseCamera(
    camera: THREE.PerspectiveCamera,
    dt: number,
    simTime: number,
    shipX: number,
    shipZ: number,
    effectiveLength: number,
    userOrbitOffset = 0
  ): void {
    const isDesktopWide = typeof window !== 'undefined' && window.innerWidth >= 920;
    const sizeScale = Math.max(0.88, effectiveLength / 4.2);
    const radius = 10.6 * sizeScale;
    const height = 5.4 * sizeScale + Math.sin(simTime * 0.55) * 0.35;
    const angle = simTime * 0.24 + 0.72 + userOrbitOffset;

    const camX = shipX + Math.sin(angle) * radius;
    const camZ = shipZ + Math.cos(angle) * radius;

    // On wide desktop screens, offset look target slightly right of the ship so the ship frames cleanly
    // on the left side while the Shipyard customization drawer floats on the right!
    const rightX = Math.cos(angle);
    const rightZ = -Math.sin(angle);
    const screenShift = isDesktopWide ? 2.85 * sizeScale : 0;
    const lookY = (isDesktopWide ? 2.15 : 1.0) * sizeScale;

    const desiredPos = new THREE.Vector3(camX + rightX * screenShift, height, camZ + rightZ * screenShift);
    const desiredLook = new THREE.Vector3(shipX + rightX * screenShift, lookY, shipZ + rightZ * screenShift);

    const smooth = 1 - Math.exp(-dt * 4.5);
    this.currentPos.lerp(desiredPos, smooth);
    this.currentLook.lerp(desiredLook, smooth);

    camera.position.copy(this.currentPos);
    camera.lookAt(this.currentLook);
  }

  toggleMode(): CameraMode {
    this.mode = this.mode === 'isometric' ? 'chase' : 'isometric';
    return this.mode;
  }

  adjustZoom(delta: number): void {
    if (delta === 0) return;
    this.zoomFactor = THREE.MathUtils.clamp(this.zoomFactor + delta * 0.1, 0.72, 1.55);
  }

  addTrauma(amount: number): void {
    this.trauma = Math.min(1.0, this.trauma + amount);
  }

  snapTo(x: number, z: number, yaw: number, effectiveLength: number): void {
    this.smoothAimX = 0;
    this.smoothAimZ = 0;
    this.smoothExpand = 0;
    const { pos, look } = this.computeTargets(x, z, yaw, 0, 0, effectiveLength, 0, 0, 0);
    this.currentPos.copy(pos);
    this.currentLook.copy(look);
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
  ): { pos: THREE.Vector3; look: THREE.Vector3 } {
    // Dynamic zoom-out as the ship grows + subtle extra FOV expansion toward aiming direction
    const baseSizeScale = (1 + (effectiveLength - 3.7) * 0.13) * this.zoomFactor;
    const sizeScale = baseSizeScale * (1 + aimExpand * 0.17);
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);

    if (this.mode === 'isometric') {
      const distBack = 25 * sizeScale;
      const height = 27 * sizeScale;
      const sideOffset = -12 * sizeScale;
      const lookAhead = Math.min(8, effectiveLength * 0.55);

      // Shift camera & look target smoothly in the aiming direction so vision always expands where you aim!
      return {
        pos: new THREE.Vector3(
          x + sideOffset + aimOffsetX * 0.82,
          height,
          z - distBack + aimOffsetZ * 0.82
        ),
        look: new THREE.Vector3(
          x + fwdX * lookAhead + vx * 0.16 + aimOffsetX * 1.15,
          Math.min(4.5, effectiveLength * 0.2),
          z + fwdZ * lookAhead + vz * 0.16 + aimOffsetZ * 1.15
        ),
      };
    }

    // Chase camera behind the stern, smoothly shifting sightline toward aim / broadside direction
    const distBack = 18 * sizeScale;
    const height = 10.8 * sizeScale;
    const lookAhead = 10 * sizeScale;
    return {
      pos: new THREE.Vector3(
        x - fwdX * distBack + aimOffsetX * 0.35,
        height,
        z - fwdZ * distBack + aimOffsetZ * 0.35
      ),
      look: new THREE.Vector3(
        x + fwdX * lookAhead + aimOffsetX * 0.95,
        Math.min(4.5, effectiveLength * 0.25),
        z + fwdZ * lookAhead + aimOffsetZ * 0.95
      ),
    };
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

    // Compute feedback-free ground aim offset from screen NDC cursor or active broadside direction
    let targetAimX = 0;
    let targetAimZ = 0;
    let targetExpand = 0;

    // Horizontal camera ground basis (zero oscillation because it uses fixed mode orientation)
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
      // Smooth ease-out curve so vision stretches noticeably toward where you aim
      const eased = Math.pow(strength, 0.9);
      const invMag = rawMag > 0.0001 ? 1 / rawMag : 0;
      const ndcDirX = aim.pointerNdcX * invMag;
      const ndcDirY = aim.pointerNdcY * invMag;

      const worldAimX = camRightX * ndcDirX + camFwdX * ndcDirY;
      const worldAimZ = camRightZ * ndcDirX + camFwdZ * ndcDirY;

      const maxReach = 19.5 * baseSizeScale;
      // Blend cursor aim reach + subtle active broadside bias
      targetAimX = worldAimX * maxReach * eased + aim.broadsideDirX * (4.5 * baseSizeScale);
      targetAimZ = worldAimZ * maxReach * eased + aim.broadsideDirZ * (4.5 * baseSizeScale);
      targetExpand = eased;
    } else {
      // Keyboard-only (Q / E): expand view smoothly in the active broadside firing direction
      const kbReach = 13.5 * baseSizeScale;
      targetAimX = aim.broadsideDirX * kbReach;
      targetAimZ = aim.broadsideDirZ * kbReach;
      targetExpand = 0.55;
    }

    const aimSmooth = 1 - Math.exp(-dt * 4.8);
    this.smoothAimX += (targetAimX - this.smoothAimX) * aimSmooth;
    this.smoothAimZ += (targetAimZ - this.smoothAimZ) * aimSmooth;
    this.smoothExpand += (targetExpand - this.smoothExpand) * aimSmooth;

    const { pos, look } = this.computeTargets(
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

    // Dynamically extend far plane when colossal unbounded ships push the camera high up
    const neededFar = Math.max(650, pos.y * 12 + 300);
    if (Math.abs(camera.far - neededFar) > 40) {
      camera.far = neededFar;
      camera.updateProjectionMatrix();
    }

    const smooth = 1 - Math.exp(-dt * (this.mode === 'chase' ? 5.2 : 6.0));
    this.currentPos.lerp(pos, smooth);
    this.currentLook.lerp(look, 1 - Math.exp(-dt * 8.5));

    // Trauma-based screen shake
    this.trauma = Math.max(0, this.trauma - dt * 1.9);
    const shake = this.trauma * this.trauma * 1.4;
    const ox = shake > 0.001 ? (Math.random() * 2 - 1) * shake : 0;
    const oy = shake > 0.001 ? (Math.random() * 2 - 1) * shake * 0.7 : 0;
    const oz = shake > 0.001 ? (Math.random() * 2 - 1) * shake : 0;

    camera.position.set(this.currentPos.x + ox, this.currentPos.y + oy, this.currentPos.z + oz);
    camera.lookAt(this.currentLook.x, this.currentLook.y, this.currentLook.z);
  }
}
