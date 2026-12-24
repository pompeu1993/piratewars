export const WORLD_CONFIG = {
  seed: 4219,
  chunkSize: 140,
  activeChunkRadius: 3, // 7x7 chunks around player
  tileSize: 2.5, // Matches Sand_1 / Sand_2 exact voxel grid
  spawnSafeRadius: 48,
  islandDensity: 0.56,
  maxEnemyShips: 20,
  enemySpawnMinDist: 78,
  enemySpawnMaxDist: 195,
  enemyDespawnDist: 720,
  oceanSize: 960,
  oceanSegments: 140,
};

export function setWorldSeed(seed: number): void {
  if (Number.isFinite(seed) && seed > 0) {
    WORLD_CONFIG.seed = Math.floor(seed);
  }
}
