const TWO_PI = Math.PI * 2;

function normalizeAngle(a: number): number {
  if (!Number.isFinite(a)) return 0;
  return ((((a + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
}

function lerpAngle(a: number, b: number, t: number): number {
  return normalizeAngle(a + normalizeAngle(b - a) * t);
}

/** Wrapping uint16 sequence comparison (handles 65535 -> 0 rollover cleanly) */
export function isSequenceNewer(seq: number, lastSeq: number): boolean {
  const diff = (seq - lastSeq + 65536) & 0xffff;
  return diff > 0 && diff < 32768;
}

export interface NetSnapshot {
  recvTimeMs: number;
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  angularVel: number;
}

export interface InterpolatedPose {
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  angularVel: number;
  extrapolatedMs: number;
}

const MAX_BUFFER = 8;
const MAX_EXTRAPOLATION_MS = 280;
const TELEPORT_SNAP_DIST_SQ = 75 * 75;

/**
 * AAA Entity Snapshot Interpolation + Adaptive Jitter Buffer + Cubic Hermite Spline + Damped Dead Reckoning.
 *
 * Why this eliminates visible lag / rubber-banding even at 8–12 Hz network ticks:
 * 1. Adaptive Jitter Buffer automatically widens slightly on spiky mobile/Wi-Fi connections and tightens on fiber.
 * 2. Cubic Hermite Spline uses BOTH position and velocity vectors (vx, vz) so turning pirate ships carve
 *    silky-smooth curved wakes instead of choppy polygon corners.
 * 3. Packet loss triggers smooth velocity-damped dead reckoning (capped at 280ms) instead of freezing!
 */
export class EntityInterpolator {
  private readonly snapshots: NetSnapshot[] = [];
  private lastSeq = -1;
  private lastArrivalMs = 0;
  private expectedIntervalMs = 100;
  private jitterMs = 12;
  private adaptiveDelayMs = 105;

  // Smoothed error-blending offset (absorbs sudden respawn/correction deltas cleanly without visual pop)
  private errX = 0;
  private errZ = 0;

  push(snap: NetSnapshot, seq: number): boolean {
    if (this.lastSeq !== -1 && !isSequenceNewer(seq, this.lastSeq)) {
      return false; // Drop out-of-order / duplicate packet
    }
    this.lastSeq = seq;

    if (this.lastArrivalMs > 0) {
      const interval = snap.recvTimeMs - this.lastArrivalMs;
      if (interval > 10 && interval < 900) {
        // Track exponential moving average of packet arrival interval and jitter
        const dev = Math.abs(interval - this.expectedIntervalMs);
        this.expectedIntervalMs += (interval - this.expectedIntervalMs) * 0.12;
        this.jitterMs += (dev - this.jitterMs) * 0.18;
        const targetDelay = Math.max(80, Math.min(200, this.expectedIntervalMs * 1.05 + this.jitterMs * 1.75));
        this.adaptiveDelayMs += (targetDelay - this.adaptiveDelayMs) * 0.15;
      }
    }
    this.lastArrivalMs = snap.recvTimeMs;

    // If entity teleported (respawn across the map), flush old history immediately
    const prev = this.snapshots.length > 0 ? this.snapshots[this.snapshots.length - 1] : null;
    if (prev) {
      const dx = snap.x - prev.x;
      const dz = snap.z - prev.z;
      if (dx * dx + dz * dz > TELEPORT_SNAP_DIST_SQ) {
        this.snapshots.length = 0;
        this.errX = 0;
        this.errZ = 0;
      }
    }

    this.snapshots.push(snap);
    if (this.snapshots.length > MAX_BUFFER) {
      this.snapshots.shift();
    }
    return true;
  }

  reset(x: number, z: number, yaw: number, nowMs: number): void {
    this.snapshots.length = 0;
    this.lastSeq = -1;
    this.lastArrivalMs = nowMs;
    this.errX = 0;
    this.errZ = 0;
    this.snapshots.push({ recvTimeMs: nowMs, x, z, vx: 0, vz: 0, yaw, angularVel: 0 });
  }

  get delayMs(): number {
    return this.adaptiveDelayMs;
  }

  sample(nowMs: number, dtSec: number): InterpolatedPose | null {
    const len = this.snapshots.length;
    if (len === 0) return null;

    // Decay residual error-correction blend smoothly
    const errDecay = Math.exp(-dtSec * 10);
    this.errX *= errDecay;
    this.errZ *= errDecay;

    const renderTime = nowMs - this.adaptiveDelayMs;

    // Case 1: Only 1 snapshot or renderTime older than earliest snapshot -> hold earliest pose
    if (len === 1 || renderTime <= this.snapshots[0].recvTimeMs) {
      const s = this.snapshots[0];
      return {
        x: s.x + this.errX,
        z: s.z + this.errZ,
        vx: s.vx,
        vz: s.vz,
        yaw: s.yaw,
        angularVel: s.angularVel,
        extrapolatedMs: 0,
      };
    }

    // Case 2: Interpolate between bracketing snapshots [A, B] using Cubic Hermite Spline!
    for (let i = len - 2; i >= 0; i--) {
      const a = this.snapshots[i];
      const b = this.snapshots[i + 1];
      if (renderTime >= a.recvTimeMs && renderTime <= b.recvTimeMs) {
        const spanMs = Math.max(1, b.recvTimeMs - a.recvTimeMs);
        const spanSec = spanMs * 0.001;
        const u = Math.max(0, Math.min(1, (renderTime - a.recvTimeMs) / spanMs));

        // Hermite cubic basis polynomials: smoothly matches BOTH endpoints AND tangent velocities!
        const u2 = u * u;
        const u3 = u2 * u;
        const h00 = 2 * u3 - 3 * u2 + 1;
        const h10 = u3 - 2 * u2 + u;
        const h01 = -2 * u3 + 3 * u2;
        const h11 = u3 - u2;

        // Clamp tangents so sudden collisions never overshoot wildly
        const maxTan = Math.max(8, Math.hypot(b.x - a.x, b.z - a.z) * 1.9);
        const m0x = clampTangent(a.vx * spanSec, maxTan);
        const m0z = clampTangent(a.vz * spanSec, maxTan);
        const m1x = clampTangent(b.vx * spanSec, maxTan);
        const m1z = clampTangent(b.vz * spanSec, maxTan);

        const x = h00 * a.x + h10 * m0x + h01 * b.x + h11 * m1x;
        const z = h00 * a.z + h10 * m0z + h01 * b.z + h11 * m1z;
        const vx = a.vx + (b.vx - a.vx) * u;
        const vz = a.vz + (b.vz - a.vz) * u;
        const yaw = lerpAngle(a.yaw, b.yaw, u);
        const angularVel = a.angularVel + (b.angularVel - a.angularVel) * u;

        return {
          x: x + this.errX,
          z: z + this.errZ,
          vx,
          vz,
          yaw,
          angularVel,
          extrapolatedMs: 0,
        };
      }
    }

    // Case 3: Latest snapshot is older than renderTime (jitter spike / packet loss) -> Damped Dead Reckoning!
    const latest = this.snapshots[len - 1];
    const overMs = Math.max(0, renderTime - latest.recvTimeMs);
    const clampedMs = Math.min(MAX_EXTRAPOLATION_MS, overMs);
    const extSec = clampedMs * 0.001;
    // Exponential velocity damping prevents ships from flying through islands during a lag spike
    const damp = (1 - Math.exp(-extSec * 2.4)) / 2.4;

    return {
      x: latest.x + latest.vx * damp + this.errX,
      z: latest.z + latest.vz * damp + this.errZ,
      vx: latest.vx * Math.exp(-extSec * 2.4),
      vz: latest.vz * Math.exp(-extSec * 2.4),
      yaw: normalizeAngle(latest.yaw + latest.angularVel * damp * 0.6),
      angularVel: latest.angularVel * Math.exp(-extSec * 3.0),
      extrapolatedMs: overMs,
    };
  }
}

function clampTangent(v: number, limit: number): number {
  return v > limit ? limit : v < -limit ? -limit : v;
}
