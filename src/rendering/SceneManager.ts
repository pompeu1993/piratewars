import * as THREE from 'three';

export class SceneManager {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly sunDirection = new THREE.Vector3(0.55, 0.78, 0.32).normalize();
  public readonly fogColor = new THREE.Color(0x9be2f5);
  public readonly fogNear = 135;
  public readonly fogFar = 380;

  public readonly isTouchDevice: boolean;

  constructor(container: HTMLElement) {
    this.isTouchDevice =
      window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;

    this.scene = new THREE.Scene();
    this.scene.background = this.fogColor.clone();
    this.scene.fog = new THREE.Fog(this.fogColor, this.fogNear, this.fogFar);

    const aspect = container.clientWidth / Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(aspect < 1 ? 58 : 50, aspect, 0.5, 650);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isTouchDevice,
      powerPreference: 'high-performance',
    });
    // Cap DPR slightly lower on mobile screens for steady 60 FPS without overheating
    const maxDpr = this.isTouchDevice ? 1.5 : 2;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, maxDpr));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.22;
    container.appendChild(this.renderer.domElement);

    // Warm sky + turquoise water bounce light
    const hemi = new THREE.HemisphereLight(0xe8fbff, 0x2a88a8, 1.3);
    this.scene.add(hemi);

    // Tropical sun directional light with shadow frustum following the player
    this.sunLight = new THREE.DirectionalLight(0xfff6dc, 2.35);
    this.sunLight.castShadow = true;
    const shadowRes = this.isTouchDevice ? 1024 : 2048;
    this.sunLight.shadow.mapSize.set(shadowRes, shadowRes);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 260;
    const d = 85;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Subtle cool rim fill light so dark voxel faces remain legible
    const rim = new THREE.DirectionalLight(0x7cc8f0, 0.45);
    rim.position.set(-40, 30, -50);
    this.scene.add(rim);

    window.addEventListener('resize', this.onResize);
  }

  updateSunTarget(x: number, z: number, shipLength: number): void {
    const frustum = Math.max(85, shipLength * 9);
    const cam = this.sunLight.shadow.camera;
    if (Math.abs(cam.right - frustum) > 4) {
      cam.left = -frustum;
      cam.right = frustum;
      cam.top = frustum;
      cam.bottom = -frustum;
      cam.updateProjectionMatrix();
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
    // Slightly wider FOV in portrait phone orientation so seas & enemies stay clearly visible
    this.camera.fov = aspect < 1 ? 58 : 50;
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
