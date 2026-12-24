export const WORLD_CONFIG = {
  seed: 4219,
  chunkSize: 140,
  activeChunkRadius: 3, // 7x7 chunks desktop (automatically trimmed to 2 on mobile)
  arenaRadius: 360, // Bounded 720m x 720m global archipelago so human captains always find each other!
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
