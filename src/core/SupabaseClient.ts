import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
const supabaseKey = (
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
  import.meta.env.VITE_SUPABASE_ANON_KEY ??
  ''
).trim();

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseKey);

// Live WebSocket heartbeat RTT listeners (populated by RealtimeClient's built-in heartbeat telemetry)
type LatencyListener = (rttMs: number, status: string) => void;
const latencyListeners = new Set<LatencyListener>();
let lastHeartbeatRttMs = 0;

export function getLastRealtimeRttMs(): number {
  return lastHeartbeatRttMs;
}

export function onRealtimeHeartbeat(listener: LatencyListener): () => void {
  latencyListeners.add(listener);
  return () => latencyListeners.delete(listener);
}

const supportsWorker = typeof window !== 'undefined' && typeof window.Worker !== 'undefined';

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: 'pirates-wars-auth-v1',
      },
      realtime: {
        // Tuned for low-latency multiplayer games:
        // - Web Worker heartbeat prevents silent disconnects when tabs are throttled
        // - Faster 15s heartbeat detects drops quickly & reports live server RTT
        // - Fast stepped reconnect recovers immediately from mobile network handoffs
        // - eventsPerSecond gives headroom for combat bursts while adaptive rate control caps steady state
        worker: supportsWorker,
        heartbeatIntervalMs: 15000,
        timeout: 10000,
        params: {
          eventsPerSecond: 20,
        },
        reconnectAfterMs: (tries: number) => Math.min(4000, Math.round(350 * Math.pow(1.6, tries))),
        heartbeatCallback: (status, latency) => {
          if (status === 'ok' && typeof latency === 'number' && Number.isFinite(latency)) {
            lastHeartbeatRttMs = Math.max(1, Math.round(latency));
          }
          for (const cb of latencyListeners) {
            cb(lastHeartbeatRttMs, status);
          }
        },
      },
    })
  : null;
