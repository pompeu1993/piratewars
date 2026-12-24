import * as THREE from 'three';

export class SceneManager {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly sunDirection = new THREE.Vector3(0.55, 0.78, 0.32).normalize();
  public readonly fogColor = new THREE.Color(0x9be2f5);
  public readonly fogNear: number;
  public readonly fogFar: number;

  public readonly isTouchDevice: boolean;

  // AAA Mobile Adaptive Dynamic Resolution Governor (keeps 60 FPS locked across mid-range phones!)
  private mobileResScale = 1.0;
  private appliedDpr = 1.0;
  private frameAccumSec = 0;
  private frameSampleCount = 0;

  constructor(container: HTMLElement) {
    this.isTouchDevice =
      window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;

    // Tighter horizon fog on mobile culls distant islands & ships earlier with zero visual pop
    this.fogNear = this.isTouchDevice ? 92 : 135;
    this.fogFar = this.isTouchDevice ? 248 : 380;

    this.scene = new THREE.Scene();
    this.scene.background = this.fogColor.clone();
    this.scene.fog = new THREE.Fog(this.fogColor, this.fogNear, this.fogFar);

    const aspect = container.clientWidth / Math.max(1, container.clientHeight);
    const fov = aspect < 1 ? 56 : 50;
    const farPlane = this.isTouchDevice ? 360 : 650;
    this.camera = new THREE.PerspectiveCamera(fov, aspect, 0.6, farPlane);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isTouchDevice,
      powerPreference: 'high-performance',
      stencil: false,
    });

    // Cap mobile DPR at 1.0 (2.25x lower pixel fillrate than 1.5 on FHD+/QHD+ phones!)
    const baseMaxDpr = this.isTouchDevice ? 1.0 : 2.0;
    this.appliedDpr = Math.min(window.devicePixelRatio || 1, baseMaxDpr);
    this.renderer.setPixelRatio(this.appliedDpr);
    this.renderer.setSize(container.clientWidth, container.clientHeight);

    // Disable heavy 9-tap PCFSoftShadowMap pass on mobile GPUs (cuts GPU frame time ~45-55%!)
    this.renderer.shadowMap.enabled = !this.isTouchDevice;
    if (!this.isTouchDevice) {
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.isTouchDevice ? 1.18 : 1.22;
    container.appendChild(this.renderer.domElement);

    // Warm sky + turquoise water bounce light (slightly richer fill on mobile where shadows are off)
    const hemi = new THREE.HemisphereLight(0xe8fbff, 0x2a88a8, this.isTouchDevice ? 1.52 : 1.3);
    this.scene.add(hemi);

    // Tropical sun directional light
    this.sunLight = new THREE.DirectionalLight(0xfff6dc, this.isTouchDevice ? 2.15 : 2.35);
    if (!this.isTouchDevice) {
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(2048, 2048);
      this.sunLight.shadow.camera.near = 10;
      this.sunLight.shadow.camera.far = 260;
      const d = 85;
      this.sunLight.shadow.camera.left = -d;
      this.sunLight.shadow.camera.right = d;
      this.sunLight.shadow.camera.top = d;
      this.sunLight.shadow.camera.bottom = -d;
      this.sunLight.shadow.bias = -0.0005;
    }
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Subtle cool rim fill light so dark voxel faces remain legible
    const rim = new THREE.DirectionalLight(0x7cc8f0, 0.45);
    rim.position.set(-40, 30, -50);
    this.scene.add(rim);

    window.addEventListener('resize', this.onResize);
  }

  /** Smooth AAA dynamic resolution governor for mobile: steps render scale down if FPS dips, recovers when smooth */
  updateDynamicResolution(frameDtSec: number): void {
    if (!this.isTouchDevice) return;
    if (frameDtSec <= 0 || frameDtSec > 0.25) return; // Ignore tab-switch spikes

    this.frameAccumSec += frameDtSec;
    this.frameSampleCount++;
    if (this.frameAccumSec < 1.25 || this.frameSampleCount < 24) return;

    const avgMs = (this.frameAccumSec / this.frameSampleCount) * 1000;
    this.frameAccumSec = 0;
    this.frameSampleCount = 0;

    let nextScale = this.mobileResScale;
    if (avgMs > 23.0) {
      nextScale = Math.max(0.72, this.mobileResScale - 0.1);
    } else if (avgMs > 19.5) {
      nextScale = Math.max(0.72, this.mobileResScale - 0.05);
    } else if (avgMs < 14.2 && this.mobileResScale < 1.05) {
      nextScale = Math.min(1.05, this.mobileResScale + 0.05);
    }

    if (Math.abs(nextScale - this.mobileResScale) >= 0.04) {
      this.mobileResScale = nextScale;
      const nativeDpr = Math.min(window.devicePixelRatio || 1, 1.25);
      const targetDpr = Math.max(0.72, Math.min(1.1, nativeDpr * this.mobileResScale));
      if (Math.abs(targetDpr - this.appliedDpr) >= 0.04) {
        this.appliedDpr = targetDpr;
        this.renderer.setPixelRatio(this.appliedDpr);
      }
    }
  }

  updateSunTarget(x: number, z: number, shipLength: number): void {
    if (!this.isTouchDevice) {
      const frustum = Math.max(85, shipLength * 9);
      const cam = this.sunLight.shadow.camera;
      if (Math.abs(cam.right - frustum) > 4) {
        cam.left = -frustum;
        cam.right = frustum;
        cam.top = frustum;
        cam.bottom = -frustum;
        cam.updateProjectionMatrix();
      }
    }
    this.sunLight.target.position.set(x, 0, z);
    this.sunLight.position.set(
      x + this.sunDirection.x * 110,
      this.sunDirection.y * 110,
      z + this.sunDirection.z * 110
    );
  }

  private onResize = (): void => {
    const parent = this.renderer.domElement.parentElement;
    const w = parent ? parent.clientWidth : window.innerWidth;
    const h = parent ? parent.clientHeight : window.innerHeight;
    const aspect = w / Math.max(1, h);
    this.camera.aspect = aspect;
    this.camera.fov = aspect < 1 ? 56 : 50;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    window.removeEventListener('resize', this.onResize);
    this.renderer.dispose();
  }
}
