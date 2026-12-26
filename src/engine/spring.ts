export interface SpringConfig {
    stiffness: number;
    damping: number;
    mass: number;
}

export interface SpringState {
    x: number;
    v: number;
}

/**
 * Step a 1D spring using semi-implicit Euler integration.
 * Semi-implicit Euler preserves energy well and is unconditionally stable for reasonable dt.
 */
export function stepSpring(
    s: SpringState,
    target: number,
    config: SpringConfig,
    dt: number
): void {
    const displacement = s.x - target;
    const springForce = -config.stiffness * displacement;
    const dampingForce = -config.damping * s.v;
    const acceleration = (springForce + dampingForce) / config.mass;

    // Semi-implicit: update velocity first, then position
    s.v += acceleration * dt;
    s.x += s.v * dt;
}

/**
 * Maps a user smoothness value (0..100) to a critically damped 2nd-order spring (zeta = 1.0).
 * Higher smoothness yields slower, gentler angular frequency (omega_n) with zero oscillation/overshoot.
 */
export function computeCriticallyDampedSpring(
    smoothness: number,
    baseStiffness: number = 135,
    mass: number = 1.0
): SpringConfig {
    const s = Math.max(0, Math.min(100, smoothness)) / 100;
    const omegaScale = Math.sqrt(Math.max(20, baseStiffness) / 135);
    const omega = Math.max(4.5, Math.min(36.0, (22.0 - s * 16.5) * omegaScale));
    const stiffness = mass * omega * omega;
    const damping = 2.0 * mass * omega; // critical damping zeta = 1.0
    return { stiffness, damping, mass };
}

/**
 * Smooth C1-continuous Catmull-Rom spline interpolation between p1 and p2 (t in [0, 1]).
 */
export function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
    const t2 = t * t;
    const t3 = t2 * t;
    return 0.5 * (
        2.0 * p1 +
        (-p0 + p2) * t +
        (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2 +
        (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
    );
}

/**
 * Screen Studio signature physical motion presets.
 * Near critical damping with natural weight and zero jarring snaps.
 */
export const SPRING_PRESETS: Record<string, SpringConfig> = {
    // Screen Studio authentic fluid mass & stiffness
    screenstudio: { stiffness: 135, damping: 26, mass: 1.15 },
    // Smooth & balanced (Screen Studio default feel)
    smooth: { stiffness: 120, damping: 25, mass: 1.2 },
    // Mellow, gentle flow
    mellow: { stiffness: 90, damping: 22, mass: 1.4 },
    // Snappy, energetic responsiveness
    snappy: { stiffness: 220, damping: 32, mass: 1.0 },
    // Cinematic slow, sweeping drift
    cinematic: { stiffness: 65, damping: 19, mass: 1.6 },
    // Studio Pro ultra-refined
    studio: { stiffness: 100, damping: 24, mass: 1.3 },
};
