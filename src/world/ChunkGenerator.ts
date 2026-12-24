import { WORLD_CONFIG } from '../config/worldConfig';
import type { ModelName } from '../core/AssetManager';

export interface PropTransform {
  model: ModelName;
  x: number;
  y: number;
  z: number;
  rotY: number;
  scale: number;
}

export interface IslandCollider {
  x: number;
  z: number;
  radius: number;
  height: number;
}

export interface IslandMarker {
  x: number;
  z: number;
  radius: number;
  hasPort: boolean;
}

export interface ChunkData {
  key: string;
  cx: number;
  cz: number;
  props: PropTransform[];
  colliders: IslandCollider[];
  markers: IslandMarker[];
}

function hashCoords(seed: number, cx: number, cz: number): number {
  let h = seed ^ (cx * 374761393) ^ (cz * 668265263);
  h = (h ^ (h >>> 13)) * 1274126177;
  return (h ^ (h >>> 16)) >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

export function generateChunk(cx: number, cz: number): ChunkData {
  const rng = mulberry32(hashCoords(WORLD_CONFIG.seed, cx, cz));
  const size = WORLD_CONFIG.chunkSize;
  const tile = WORLD_CONFIG.tileSize; // 2.5m voxel tile grid
  const baseX = cx * size;
  const baseZ = cz * size;

  const props: PropTransform[] = [];
  const colliders: IslandCollider[] = [];
  const markers: IslandMarker[] = [];

  // 1. Place 1-2 islands per chunk (with deterministic density)
  const islandAttempts = cx === 0 && cz === 0 ? 1 : rng() < WORLD_CONFIG.islandDensity ? 2 : 1;

  for (let a = 0; a < islandAttempts; a++) {
    const margin = 24;
    let ix = baseX + margin + rng() * (size - margin * 2);
    let iz = baseZ + margin + rng() * (size - margin * 2);

    // Ensure starter chunk has a scenic island visible nearby without blocking spawn at (0, 0)
    if (cx === 0 && cz === 0 && a === 0) {
      ix = 46;
      iz = 38;
    }

    // Snap island center to 2.5m voxel tile grid
    ix = Math.round(ix / tile) * tile;
    iz = Math.round(iz / tile) * tile;

    // Keep spawn safe zone clear
    const distOrigin = Math.hypot(ix, iz);
    if (distOrigin < WORLD_CONFIG.spawnSafeRadius) {
      continue;
    }

    // Check overlap with existing islands in this chunk
    const radiusTiles = 2 + Math.floor(rng() * 4); // 2..5 tiles radius (~5m..12.5m)
    const islandRadius = (radiusTiles + 0.6) * tile;
    if (colliders.some((c) => Math.hypot(c.x - ix, c.z - iz) < c.radius + islandRadius + 16)) {
      continue;
    }

    const shapeBiasX = 0.8 + rng() * 0.45;
    const shapeBiasZ = 0.8 + rng() * 0.45;
    const occupied = new Set<string>();
    const innerTiles: Array<{ gx: number; gz: number; wx: number; wz: number }> = [];
    const edgeTiles: Array<{ gx: number; gz: number; wx: number; wz: number }> = [];

    for (let gx = -radiusTiles; gx <= radiusTiles; gx++) {
      for (let gz = -radiusTiles; gz <= radiusTiles; gz++) {
        const d = Math.hypot(gx / shapeBiasX, gz / shapeBiasZ);
        const jitter = (rng() - 0.5) * 0.55;
        if (d + jitter <= radiusTiles) {
          occupied.add(`${gx},${gz}`);
        }
      }
    }

    // Classify interior vs shore tiles so Sand_2 (12 tris) fills inside and Sand_1 edges outside
    for (const key of occupied) {
      const [gxStr, gzStr] = key.split(',');
      const gx = Number(gxStr);
      const gz = Number(gzStr);
      const wx = ix + gx * tile;
      const wz = iz + gz * tile;
      const isEdge =
        !occupied.has(`${gx + 1},${gz}`) ||
        !occupied.has(`${gx - 1},${gz}`) ||
        !occupied.has(`${gx},${gz + 1}`) ||
        !occupied.has(`${gx},${gz - 1}`);

      if (isEdge) {
        edgeTiles.push({ gx, gz, wx, wz });
        props.push({
          model: 'Sand_1',
          x: wx,
          y: -0.05,
          z: wz,
          rotY: Math.floor(rng() * 4) * (Math.PI / 2),
          scale: 1,
        });
      } else {
        innerTiles.push({ gx, gz, wx, wz });
        props.push({
          model: 'Sand_2',
          x: wx,
          y: -0.02,
          z: wz,
          rotY: 0,
          scale: 1,
        });
        // Add second raised sand tier on deeper interior tiles for voxel island silhouette
        if (Math.hypot(gx, gz) <= radiusTiles * 0.48) {
          props.push({
            model: 'Sand_2',
            x: wx,
            y: 0.46,
            z: wz,
            rotY: 0,
            scale: 1,
          });
        }
      }
    }

    // Port outpost on larger islands (Building_1 + Bridge_2 pier + Lantern_1)
    let hasPort = false;
    let buildingPos: { x: number; z: number } | null = null;
    if (radiusTiles >= 3 && innerTiles.length >= 4 && rng() < 0.72) {
      hasPort = true;
      const centerTile = innerTiles[Math.floor(rng() * innerTiles.length)];
      const elevated = Math.hypot(centerTile.gx, centerTile.gz) <= radiusTiles * 0.48;
      buildingPos = { x: centerTile.wx, z: centerTile.wz };
      props.push({
        model: 'Building_1',
        x: centerTile.wx,
        y: elevated ? 0.94 : 0.46,
        z: centerTile.wz,
        rotY: Math.floor(rng() * 4) * (Math.PI / 2),
        scale: 1.05,
      });

      // Extend a Bridge_2 dock + Lantern_1 from one edge tile outward into the water
      if (edgeTiles.length > 0) {
        const dockTile = edgeTiles[Math.floor(rng() * edgeTiles.length)];
        const outAngle = Math.atan2(dockTile.wx - ix, dockTile.wz - iz);
        // Snap dock to nearest cardinal angle
        const cardinal = Math.round(outAngle / (Math.PI / 2)) * (Math.PI / 2);
        const dx = Math.sin(cardinal);
        const dz = Math.cos(cardinal);
        const pierX = dockTile.wx + dx * 2.4;
        const pierZ = dockTile.wz + dz * 2.4;
        props.push({
          model: 'Bridge_2',
          x: pierX,
          y: 0.15,
          z: pierZ,
          rotY: cardinal,
          scale: 1.0,
        });
        props.push({
          model: 'Lantern_1',
          x: pierX + dx * 1.3,
          y: 1.45,
          z: pierZ + dz * 1.3,
          rotY: cardinal,
          scale: 1.25,
        });
      }
    }

    // Scatter PalmTree and coastal Rock_4
    for (const t of innerTiles) {
      if (buildingPos && Math.hypot(t.wx - buildingPos.x, t.wz - buildingPos.z) < 4.2) continue;
      const r = rng();
      const elevated = Math.hypot(t.gx, t.gz) <= radiusTiles * 0.48;
      const baseY = elevated ? 0.92 : 0.44;
      if (r < 0.24) {
        props.push({
          model: 'PalmTree',
          x: t.wx + (rng() - 0.5) * 0.9,
          y: baseY,
          z: t.wz + (rng() - 0.5) * 0.9,
          rotY: rng() * Math.PI * 2,
          scale: 0.85 + rng() * 0.55,
        });
      } else if (r < 0.34) {
        props.push({
          model: 'Rock_4',
          x: t.wx + (rng() - 0.5) * 0.6,
          y: baseY - 0.15,
          z: t.wz + (rng() - 0.5) * 0.6,
          rotY: rng() * Math.PI * 2,
          scale: 0.7 + rng() * 0.5,
        });
      }
    }

    for (const t of edgeTiles) {
      if (rng() < 0.14) {
        props.push({
          model: 'Rock_4',
          x: t.wx + (rng() - 0.5) * 0.8,
          y: -0.1,
          z: t.wz + (rng() - 0.5) * 0.8,
          rotY: rng() * Math.PI * 2,
          scale: 0.65 + rng() * 0.6,
        });
      }
    }

    colliders.push({
      x: ix,
      z: iz,
      radius: islandRadius * 0.92,
      height: hasPort ? 5.2 : 3.2,
    });
    markers.push({ x: ix, z: iz, radius: islandRadius, hasPort });
  }

  // 2. Scatter 2-3 standalone sea rocks / reefs for tactical cover in open sea
  const reefCount = 2 + Math.floor(rng() * 2);
  for (let r = 0; r < reefCount; r++) {
    const rx = baseX + 12 + rng() * (size - 24);
    const rz = baseZ + 12 + rng() * (size - 24);
    if (Math.hypot(rx, rz) < WORLD_CONFIG.spawnSafeRadius * 0.72) continue;
    if (colliders.some((c) => Math.hypot(c.x - rx, c.z - rz) < c.radius + 10)) continue;

    const scale = 1.15 + rng() * 1.1;
    props.push({
      model: 'Rock_4',
      x: rx,
      y: -0.35,
      z: rz,
      rotY: rng() * Math.PI * 2,
      scale,
    });
    colliders.push({
      x: rx,
      z: rz,
      radius: 1.05 * scale,
      height: 2.3 * scale,
    });
  }

  return {
    key: chunkKey(cx, cz),
    cx,
    cz,
    props,
    colliders,
    markers,
  };
}
