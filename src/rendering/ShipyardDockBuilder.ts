import * as THREE from 'three';
import { FACTIONS, type FactionId } from '../config/factions';
import type { AssetManager } from '../core/AssetManager';

interface PennantAnim {
  mesh: THREE.Mesh;
  baseRotY: number;
  phase: number;
}

/**
 * Handcrafted 3D Voxel Pirate Shipyard / Sheltered Drydock surrounding the player's ship
 * during modular construction (gameMode === 'customize').
 * - U-shaped heavy timber piers with pilings, bollards, planks & slipway rails
 * - Iconic wooden Shipyard Crane (Guindaste) with boom, winch, rope & iron hook
 * - Shipwright's workshop, dockside lumber stacks, blacksmith forge, lanterns & palm cove
 * - Faction-tinted shipyard banners that update dynamically when switching factions
 * - Zero ocean waves inside the sheltered basin for pixel-accurate 3D block snapping!
 */
export class ShipyardDockBuilder {
  private readonly root = new THREE.Group();
  private readonly factionBannerMats: THREE.MeshStandardMaterial[] = [];
  private readonly pennants: PennantAnim[] = [];
  private readonly lanternLights: THREE.PointLight[] = [];
  private forgeGlowMesh: THREE.Mesh | null = null;
  private craneHookGroup: THREE.Group | null = null;
  private currentFaction: FactionId = 'corsairs';

  constructor(
    scene: THREE.Scene,
    assets: AssetManager,
    isTouchDevice = false
  ) {
    this.root.visible = false;
    this.buildDockStructure(assets, isTouchDevice);
    scene.add(this.root);
  }

  private buildDockStructure(assets: AssetManager, isTouchDevice: boolean): void {
    const cast = !isTouchDevice;
    const recv = !isTouchDevice;

    // Shared voxel materials
    const deckWoodMat = new THREE.MeshStandardMaterial({ color: 0x8b6239, roughness: 0.9, metalness: 0.03 });
    const plankAltMat = new THREE.MeshStandardMaterial({ color: 0x7c5430, roughness: 0.92, metalness: 0.03 });
    const darkTimberMat = new THREE.MeshStandardMaterial({ color: 0x4b301b, roughness: 0.92, metalness: 0.04 });
    const paleLumberMat = new THREE.MeshStandardMaterial({ color: 0xb58958, roughness: 0.86, metalness: 0.02 });
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x6b727a, roughness: 0.94, metalness: 0.05 });
    const darkStoneMat = new THREE.MeshStandardMaterial({ color: 0x4e555d, roughness: 0.95, metalness: 0.06 });
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x3b424c, roughness: 0.55, metalness: 0.55 });
    const ropeMat = new THREE.MeshStandardMaterial({ color: 0xc8a974, roughness: 0.92, metalness: 0.02 });
    const roofTileMat = new THREE.MeshStandardMaterial({ color: 0x7a3425, roughness: 0.86, metalness: 0.06 });
    const emberMat = new THREE.MeshBasicMaterial({ color: 0xff7b29 });
    const lanternGlassMat = new THREE.MeshBasicMaterial({ color: 0xffe29a });

    const bannerMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(FACTIONS.corsairs.primaryColor),
      roughness: 0.78,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    this.factionBannerMats.push(bannerMat);

    const addBox = (
      parent: THREE.Object3D,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      rotY = 0,
      rotZ = 0,
      rotX = 0
    ): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.rotation.set(rotX, rotY, rotZ);
      m.castShadow = cast;
      m.receiveShadow = recv;
      parent.add(m);
      return m;
    };

    const addCyl = (
      parent: THREE.Object3D,
      rTop: number,
      rBot: number,
      h: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      seg = 8
    ): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, seg), mat);
      m.position.set(x, y, z);
      m.castShadow = cast;
      m.receiveShadow = recv;
      parent.add(m);
      return m;
    };

    // =========================================================================
    // 1. U-SHAPED HEAVY TIMBER DRYDOCK PIERS (Port +X, Starboard -X, Stern -Z)
    //    Generous clear basin X: -8.5..+8.5, Z: -10.8..+11.5 around build grid!
    // =========================================================================
    const deckY = 1.05;

    // Port pier (X = +11.2, width 4.8, Z = -14..+11.5)
    addBox(this.root, 4.8, 0.48, 25.5, 11.2, deckY, -1.25, deckWoodMat);
    // Starboard pier (X = -11.2, width 4.8, Z = -14..+11.5)
    addBox(this.root, 4.8, 0.48, 25.5, -11.2, deckY, -1.25, deckWoodMat);
    // Stern Quay bridge connecting both piers (Z = -13.6, depth 5.6, X = -14..+14)
    addBox(this.root, 28.0, 0.52, 5.6, 0, deckY + 0.02, -13.6, deckWoodMat);

    // Individual voxel cross-planks along both side piers for crisp nautical timber texture
    for (let pz = -10.4; pz <= 11.0; pz += 1.45) {
      addBox(this.root, 4.92, 0.09, 0.56, 11.2, deckY + 0.27, pz, plankAltMat);
      addBox(this.root, 4.92, 0.09, 0.56, -11.2, deckY + 0.27, pz, plankAltMat);
    }
    // Edge curb beams along inner basin walls
    addBox(this.root, 0.36, 0.34, 22.8, 8.92, deckY + 0.32, 0.1, darkTimberMat);
    addBox(this.root, 0.36, 0.34, 22.8, -8.92, deckY + 0.32, 0.1, darkTimberMat);
    addBox(this.root, 18.2, 0.34, 0.38, 0, deckY + 0.34, -10.92, darkTimberMat);

    // Sturdy sunken pier pilings + wooden mooring bollards every 4.5m
    const pilingZ = [-10.6, -6.2, -1.8, 2.6, 7.0, 10.9];
    for (const z of pilingZ) {
      for (const side of [-1, 1]) {
        // Inner basin-edge tall mooring piling
        addCyl(this.root, 0.34, 0.38, 4.4, side * 9.0, 0.35, z, darkTimberMat, 8);
        // Iron mooring band around top of piling
        addCyl(this.root, 0.37, 0.37, 0.16, side * 9.0, 2.15, z, ironMat, 8);
        // Outer structural piling
        addCyl(this.root, 0.32, 0.36, 3.6, side * 13.2, -0.35, z, darkTimberMat, 8);
      }
    }
    // Stern quay pilings
    for (let px = -12; px <= 12; px += 4) {
      addCyl(this.root, 0.34, 0.38, 3.8, px, -0.3, -11.0, darkTimberMat, 8);
      addCyl(this.root, 0.34, 0.38, 3.8, px, -0.3, -16.0, darkTimberMat, 8);
    }

    // Wooden dockside catwalk ladders & subtle submerged keel slipway beams under the calm basin
    for (let sz = -7.5; sz <= 7.5; sz += 3.0) {
      addBox(this.root, 9.5, 0.24, 0.55, 0, -0.45, sz, darkTimberMat);
    }
    addBox(this.root, 0.45, 0.26, 18.0, -3.2, -0.38, 0, stoneMat);
    addBox(this.root, 0.45, 0.26, 18.0, 3.2, -0.38, 0, stoneMat);

    // =========================================================================
    // 2. ICONIC WOODEN SHIPYARD CRANE (GUINDASTE) ON STARBOARD PIER (X = -11.4, Z = +1.8)
    // =========================================================================
    const crane = new THREE.Group();
    crane.position.set(-11.4, deckY + 0.24, 1.8);
    // Heavy stone & timber pedestal
    addBox(crane, 3.2, 0.7, 3.2, 0, 0.35, 0, darkStoneMat);
    addBox(crane, 2.5, 0.35, 2.5, 0, 0.85, 0, darkTimberMat);
    // Main vertical mast + angled timber struts
    addBox(crane, 0.65, 8.8, 0.65, 0, 5.2, 0, darkTimberMat);
    addBox(crane, 0.34, 4.4, 0.34, -1.1, 2.6, 0, plankAltMat, 0, -0.44);
    addBox(crane, 0.34, 4.4, 0.34, 0, 2.6, -1.1, plankAltMat, 0, 0, 0.44);
    addBox(crane, 0.34, 4.4, 0.34, 0, 2.6, 1.1, plankAltMat, 0, 0, -0.44);
    // Counterweight stone box at rear
    addBox(crane, 1.6, 1.1, 1.4, -1.6, 3.2, 0, stoneMat);
    addBox(crane, 0.25, 0.25, 0.25, -0.8, 3.5, 0, ironMat);
    // Angled heavy timber jib boom reaching gracefully over the edge of the slipway
    addBox(crane, 7.2, 0.46, 0.48, 2.9, 9.6, 0, deckWoodMat, 0, 0.34);
    // Support diagonal brace under boom
    addBox(crane, 4.2, 0.3, 0.3, 1.8, 7.1, 0, darkTimberMat, 0, 0.72);
    // Top iron pulley block + rope stay back to mast
    addBox(crane, 0.55, 0.55, 0.65, 6.1, 10.75, 0, ironMat);
    addBox(crane, 6.4, 0.1, 0.1, 3.0, 10.1, 0, ropeMat, 0, 0.2);
    // Winch drum & crank handle near crane base
    addCyl(crane, 0.45, 0.45, 1.2, 0.55, 1.8, 0.65, ropeMat, 10).rotation.x = Math.PI / 2;
    addBox(crane, 0.15, 1.0, 0.15, 0.55, 1.8, 1.35, ironMat);
    // Hanging rope & iron hook gently swaying above the dock edge
    this.craneHookGroup = new THREE.Group();
    this.craneHookGroup.position.set(6.1, 10.5, 0);
    addCyl(this.craneHookGroup, 0.07, 0.07, 4.8, 0, -2.4, 0, ropeMat, 6);
    addBox(this.craneHookGroup, 0.52, 0.68, 0.42, 0, -4.95, 0, ironMat);
    addBox(this.craneHookGroup, 0.16, 0.52, 0.16, 0, -5.52, 0, ironMat);
    addBox(this.craneHookGroup, 0.42, 0.16, 0.16, 0.16, -5.75, 0, ironMat);
    crane.add(this.craneHookGroup);
    this.root.add(crane);

    // =========================================================================
    // 3. COVERED SHIPWRIGHT BOATSHED & LUMBER YARD ON PORT PIER (X = +12.2, Z = -3.8)
    // =========================================================================
    const shed = new THREE.Group();
    shed.position.set(12.0, deckY + 0.24, -3.5);
    // 4 timber corner posts
    for (const sx of [-1.8, 1.8]) {
      for (const sz of [-3.6, 3.6]) {
        addBox(shed, 0.36, 4.2, 0.36, sx, 2.1, sz, darkTimberMat);
      }
    }
    // Pitched voxel terracotta-brown roof
    addBox(shed, 2.7, 0.28, 8.2, -1.05, 4.55, 0, roofTileMat, 0, 0.38);
    addBox(shed, 2.7, 0.28, 8.2, 1.05, 4.55, 0, roofTileMat, 0, -0.38);
    addBox(shed, 0.45, 0.35, 8.3, 0, 5.05, 0, darkTimberMat);
    // Shipwright workbench + neatly stacked fresh hull planks inside shed
    addBox(shed, 1.1, 0.95, 3.0, -0.9, 0.48, 0, plankAltMat);
    addBox(shed, 1.25, 0.14, 3.2, -0.9, 1.0, 0, paleLumberMat);
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        addBox(shed, 0.36, 0.22, 3.8, 0.55 + col * 0.42, 0.14 + row * 0.25, 0.8, paleLumberMat);
      }
    }
    this.root.add(shed);

    // =========================================================================
    // 4. BLACKSMITH FORGE & BRAZIER ON STERN QUAY (X = -5.5, Z = -13.8)
    // =========================================================================
    const forge = new THREE.Group();
    forge.position.set(-5.6, deckY + 0.26, -13.6);
    addBox(forge, 2.4, 1.1, 1.8, 0, 0.55, 0, darkStoneMat);
    addBox(forge, 1.5, 2.6, 1.2, 0, 2.3, -0.25, stoneMat);
    this.forgeGlowMesh = addBox(forge, 1.25, 0.32, 0.95, 0, 1.16, 0.28, emberMat);
    // Anvil next to forge
    addBox(forge, 0.72, 0.62, 0.72, 2.1, 0.31, 0.2, darkTimberMat);
    addBox(forge, 0.95, 0.36, 0.48, 2.1, 0.78, 0.2, ironMat);
    this.root.add(forge);

    // =========================================================================
    // 5. DOCKSIDE NAUTICAL PROPS (Stacked Barrels, Planks, Coiled Ropes — ALL ON PIER!)
    // =========================================================================
    const barrelCoords: Array<[number, number, number]> = [
      [10.2, 4.8, 0.42],
      [10.9, 5.4, 0.42],
      [10.3, 5.7, 0.42],
      [-10.4, -5.8, 0.44],
      [-11.2, -6.3, 0.42],
      [4.5, -12.6, 0.44],
      [5.4, -12.9, 0.42],
    ];
    for (const [bx, bz, r] of barrelCoords) {
      addCyl(this.root, r * 0.88, r, 1.15, bx, deckY + 0.82, bz, plankAltMat, 8);
      addCyl(this.root, r * 0.96, r * 0.96, 0.1, bx, deckY + 1.05, bz, ironMat, 8);
      addCyl(this.root, r * 0.98, r * 0.98, 0.1, bx, deckY + 0.58, bz, ironMat, 8);
    }

    // Extra timber stack on starboard pier near bow
    for (let i = 0; i < 4; i++) {
      addBox(this.root, 0.42, 0.24, 3.6, -11.8 + (i % 2) * 0.48, deckY + 0.38 + Math.floor(i / 2) * 0.26, 7.6, paleLumberMat);
    }

    // Decorative wooden crates stacked neatly on the stern dock (far from water)
    try {
      const dockChestA = assets.createMesh('Chest', cast, recv);
      dockChestA.position.set(3.2, deckY + 0.25, -13.1);
      dockChestA.rotation.y = 0.35;
      dockChestA.scale.setScalar(1.1);
      this.root.add(dockChestA);

      const dockChestB = assets.createMesh('Chest', cast, recv);
      dockChestB.position.set(-9.9, deckY + 0.25, -8.8);
      dockChestB.rotation.y = -0.5;
      dockChestB.scale.setScalar(1.0);
      this.root.add(dockChestB);
    } catch {
      // Ignore if asset missing
    }

    // =========================================================================
    // 6. WARM SHIPYARD LANTERN POSTS & FACTION PENNANT BANNERS
    // =========================================================================
    const lanternSpots: Array<[number, number]> = [
      [9.2, 9.8],
      [-9.2, 9.8],
      [9.2, -9.8],
      [-9.2, -9.8],
    ];
    for (let i = 0; i < lanternSpots.length; i++) {
      const [lx, lz] = lanternSpots[i];
      const post = new THREE.Group();
      post.position.set(lx, deckY + 0.24, lz);
      addBox(post, 0.24, 4.4, 0.24, 0, 2.2, 0, darkTimberMat);
      const inward = lx > 0 ? -1 : 1;
      addBox(post, 1.05, 0.18, 0.18, inward * 0.45, 4.2, 0, darkTimberMat);
      addBox(post, 0.42, 0.56, 0.42, inward * 0.85, 3.78, 0, lanternGlassMat);
      addBox(post, 0.52, 0.12, 0.52, inward * 0.85, 4.1, 0, ironMat);
      addBox(post, 0.52, 0.1, 0.52, inward * 0.85, 3.46, 0, ironMat);

      // Faction pennant fluttering from each entrance/corner lantern mast!
      const pennant = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 0.62, 2, 1), bannerMat);
      pennant.position.set(inward * -0.92, 3.88, 0);
      pennant.castShadow = false;
      post.add(pennant);
      this.pennants.push({ mesh: pennant, baseRotY: 0, phase: i * 1.45 });

      // Warm point lights on front piers (desktop) for atmospheric shipwright lighting!
      if (!isTouchDevice && i < 2) {
        const pt = new THREE.PointLight(0xffbe66, 14, 24, 1.6);
        pt.position.set(inward * 0.85, 3.7, 0);
        post.add(pt);
        this.lanternLights.push(pt);
      }

      this.root.add(post);
    }

    // =========================================================================
    // 7. SHELTERED HARBOR COVE BACKDROP (Stone Seawall, Native Voxel Buildings & Palms)
    //    Encloses the stern (-Z) and outer flanks cleanly while leaving +Z open to horizon!
    // =========================================================================
    // Low stone seawall embankment right behind the stern quay
    addBox(this.root, 36.0, 2.8, 6.4, 0, 0.35, -19.2, stoneMat);
    addBox(this.root, 36.5, 0.45, 6.8, 0, 1.85, -19.2, darkStoneMat);

    // Flanking stone harbor breakwaters extending subtly outward
    addBox(this.root, 5.2, 2.2, 22.0, 16.4, 0.1, -9.2, stoneMat);
    addBox(this.root, 5.2, 2.2, 22.0, -16.4, 0.1, -9.2, stoneMat);

    // Reuse loaded crisp voxel GLBs from AssetManager for authentic Pirate Harbor background!
    try {
      // Main Master Shipwright House behind stern quay
      const houseA = assets.createMesh('Building_1', cast, recv);
      houseA.position.set(7.4, 2.0, -19.6);
      houseA.rotation.y = -0.18;
      houseA.scale.setScalar(1.75);
      this.root.add(houseA);

      const houseB = assets.createMesh('Building_1', cast, recv);
      houseB.position.set(-10.8, 2.0, -19.8);
      houseB.rotation.y = 0.28;
      houseB.scale.setScalar(1.45);
      this.root.add(houseB);

      // Sandy island cove hills framing far behind the seawall
      const sandPlacements: Array<[number, number, number, number]> = [
        [0, -27.5, 0.2, 4.4],
        [18.5, -24.5, 1.1, 3.8],
        [-19.5, -24.0, -0.7, 3.9],
        [24.5, -10.5, 0.5, 3.0],
        [-24.5, -11.0, -0.4, 3.1],
      ];
      for (let i = 0; i < sandPlacements.length; i++) {
        const [sx, sz, rot, sc] = sandPlacements[i];
        const sand = assets.createMesh(i % 2 === 0 ? 'Sand_1' : 'Sand_2', false, recv);
        sand.position.set(sx, -0.6, sz);
        sand.rotation.y = rot;
        sand.scale.set(sc, sc * 0.72, sc);
        this.root.add(sand);
      }

      // Coastal rocks hugging breakwater tips
      const rockPlacements: Array<[number, number, number, number]> = [
        [17.5, 3.8, 0.4, 2.1],
        [-17.8, 4.2, -0.9, 2.3],
        [20.2, -16.0, 1.2, 2.5],
        [-20.8, -16.5, 0.2, 2.4],
        [1.5, -23.5, 0.8, 2.0],
      ];
      for (const [rx, rz, rot, sc] of rockPlacements) {
        const rock = assets.createMesh('Rock_4', cast, recv);
        rock.position.set(rx, -0.2, rz);
        rock.rotation.y = rot;
        rock.scale.setScalar(sc);
        this.root.add(rock);
      }

      // Lush tropical palms behind the shipwright buildings
      const palmPlacements: Array<[number, number, number, number]> = [
        [-2.8, -22.2, 0.5, 1.65],
        [14.2, -21.0, 1.7, 1.75],
        [-16.4, -20.6, 2.3, 1.6],
        [18.6, -11.5, 0.9, 1.5],
        [-18.8, -12.8, 3.1, 1.55],
      ];
      for (const [px, pz, rot, sc] of palmPlacements) {
        const palm = assets.createMesh('PalmTree', cast, false);
        palm.position.set(px, 1.5, pz);
        palm.rotation.y = rot;
        palm.scale.setScalar(sc);
        this.root.add(palm);
      }
    } catch {
      // Ignore if GLBs are unavailable
    }
  }

  setVisible(visible: boolean, faction?: FactionId): void {
    this.root.visible = visible;
    if (faction) {
      this.setFaction(faction);
    }
  }

  setFaction(faction: FactionId): void {
    if (this.currentFaction === faction) return;
    this.currentFaction = faction;
    const hex = FACTIONS[faction].primaryColor;
    for (let i = 0; i < this.factionBannerMats.length; i++) {
      this.factionBannerMats[i].color.set(hex);
    }
  }

  update(time: number): void {
    if (!this.root.visible) return;
    // Gentle nautical pennant flutter in the sheltered harbor breeze
    for (let i = 0; i < this.pennants.length; i++) {
      const p = this.pennants[i];
      p.mesh.rotation.y = p.baseRotY + Math.sin(time * 2.4 + p.phase) * 0.14;
    }
    // Subtle crane hook pendulum sway
    if (this.craneHookGroup) {
      this.craneHookGroup.rotation.z = Math.sin(time * 0.85) * 0.035;
      this.craneHookGroup.rotation.x = Math.cos(time * 0.65) * 0.025;
    }
    // Warm flickering blacksmith forge embers & dock lanterns
    if (this.forgeGlowMesh) {
      const pulse = 0.85 + Math.sin(time * 7.2) * 0.15;
      this.forgeGlowMesh.scale.y = pulse;
    }
    for (let i = 0; i < this.lanternLights.length; i++) {
      this.lanternLights[i].intensity = 13.5 + Math.sin(time * 5.2 + i * 2.1) * 1.4;
    }
  }
}
