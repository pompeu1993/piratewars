import type { PartId } from '../config/factions';

export interface GameEvents {
  'cannon:fired': {
    x: number;
    y: number;
    z: number;
    yaw: number;
    isPlayer: boolean;
    scale: number;
    level: number;
    barrels: number;
    projectileRadius: number;
  };
  'ship:hit': {
    shipId: number;
    x: number;
    y: number;
    z: number;
    damage: number;
    isPlayer: boolean;
    projectileRadius?: number;
    level?: number;
  };
  'ship:ram': {
    shipAId: number;
    shipBId: number;
    nx: number;
    nz: number;
    x: number;
    y: number;
    z: number;
    intensity: number;
    mass?: number;
    involvesPlayer: boolean;
  };
  'ship:crush': {
    attackerId: number;
    victimId: number;
    x: number;
    y: number;
    z: number;
    damage: number;
    fallHeight: number;
    impactSpeed: number;
    involvesPlayer: boolean;
    attackerIsPlayer: boolean;
    victimIsPlayer: boolean;
    attackerMass: number;
    attackerLevel: number;
  };
  'ship:sunk': {
    shipId: number;
    x: number;
    z: number;
    isPlayer: boolean;
    suppliesDropped: number;
    scale: number;
    level?: number;
    mass?: number;
  };
  'block:destroyed': {
    shipId: number;
    x: number;
    y: number;
    z: number;
    partId: PartId;
    colorHex: string;
    detached: boolean;
    isPlayer: boolean;
  };
  'block:repaired': {
    shipId: number;
    x: number;
    y: number;
    z: number;
    partId: PartId;
    colorHex: string;
    rebuilt: boolean;
    isPlayer: boolean;
  };
  'supply:collected': {
    shipId: number;
    x: number;
    y: number;
    z: number;
    value: number;
    goldGained?: number;
    xpGained?: number;
    repairedHp?: number;
    isPlayer: boolean;
  };
  'ship:levelUp': {
    shipId: number;
    level: number;
    shotsPerSalvo: number;
    barrelsPerShot: number;
    fireRatePerSec: number;
    isPlayer: boolean;
    x: number;
    z: number;
  };
  'ship:tierUp': { shipId: number; tier: number; tierName: string; isPlayer: boolean; x: number; z: number };
  'water:splash': {
    x: number;
    z: number;
    scale: number;
    source?: 'cannon' | 'jump' | 'crew' | 'whirlpool';
    projectileRadius?: number;
    level?: number;
    damage?: number;
    fallHeight?: number;
    impactSpeed?: number;
    shipMass?: number;
  };
  'dutchman:charge': { shipId: number; x: number; z: number; scale: number; isPlayer: boolean; level?: number };
  'dutchman:submerge': { shipId: number; x: number; z: number; scale: number; isPlayer: boolean; level?: number; mass?: number };
  'dutchman:emerge': {
    shipId: number;
    x: number;
    z: number;
    radius: number;
    scale: number;
    isPlayer: boolean;
    level?: number;
    mass?: number;
    damage?: number;
  };
  'barrel:dropped': { x: number; z: number; isPlayer: boolean; level?: number; scale?: number };
  'barrel:exploded': { x: number; z: number; radius: number; isPlayer: boolean; level?: number; damage?: number };
  'mortar:fired': { x: number; y: number; z: number; isPlayer: boolean; scale: number };
  'mortar:impact': { x: number; z: number; radius: number; isPlayer: boolean; level?: number; damage?: number };
  'ghost:activated': { x: number; z: number; scale: number; isPlayer: boolean; level?: number };
  'greekfire:thrown': { x: number; y: number; z: number; isPlayer: boolean };
  'greekfire:burst': { x: number; z: number; radius: number; isPlayer: boolean; level?: number; damage?: number };
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private listeners = new Map<keyof GameEvents, Set<Handler<unknown>>>();

  on<K extends keyof GameEvents>(event: K, handler: Handler<GameEvents[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler as Handler<unknown>);
    return () => set?.delete(handler as Handler<unknown>);
  }

  emit<K extends keyof GameEvents>(event: K, payload: GameEvents[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const handler of set) {
      try {
        (handler as Handler<GameEvents[K]>)(payload);
      } catch (err) {
        console.error(`[EventBus] Erro no listener "${String(event)}":`, err);
      }
    }
  }
}
