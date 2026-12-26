/**
 * Remotion-Inspired Animation & Physics Primitives
 * 
 * Provides pure mathematical animation functions:
 * - interpolate(frame, inputRange, outputRange, options)
 * - spring({ frame, fps, from, to, config })
 * - Easing curves (linear, ease-in, ease-out, ease-in-out, bezier)
 * - Transition evaluation (crossfade, dip-black, wipe, zoom-blur)
 */

export interface InterpolateOptions {
    extrapolateLeft?: "clamp" | "identity" | "extend";
    extrapolateRight?: "clamp" | "identity" | "extend";
    easing?: (t: number) => number;
}

export interface SpringConfig {
    damping?: number;   // default: 12
    stiffness?: number; // default: 120
    mass?: number;      // default: 1
    overshootClamping?: boolean;
}

export interface SpringOptions {
    frame: number;
    fps?: number;
    from?: number;
    to?: number;
    config?: SpringConfig;
}

export const Easing = {
    linear: (t: number): number => t,
    easeIn: (t: number): number => t * t,
    easeOut: (t: number): number => t * (2 - t),
    easeInOut: (t: number): number =>
        t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t,
    cubic: (t: number): number => t * t * t,
    outCubic: (t: number): number => {
        const f = t - 1;
        return f * f * f + 1;
    },
    inOutCubic: (t: number): number =>
        t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1,
    outBack: (t: number): number => {
        const c1 = 1.70158;
        const c3 = c1 + 1;
        return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    },
    bezier: (x1: number, y1: number, x2: number, y2: number) => {
        // Newton-Raphson cubic-bezier solver identical to CSS & Remotion
        return (t: number): number => {
            if (t <= 0) return 0;
            if (t >= 1) return 1;

            // Solve for parameter u given t = B_x(u)
            let u = t;
            for (let i = 0; i < 8; i++) {
                const currentT = 3 * (1 - u) * (1 - u) * u * x1 + 3 * (1 - u) * u * u * x2 + u * u * u;
                const slope = 3 * (1 - u) * (1 - u) * x1 + 6 * (1 - u) * u * (x2 - x1) + 3 * u * u * (1 - x2);
                if (Math.abs(currentT - t) < 1e-5) break;
                if (Math.abs(slope) < 1e-6) break;
                u -= (currentT - t) / slope;
                u = Math.max(0, Math.min(1, u));
            }

            // Evaluate B_y(u)
            return 3 * (1 - u) * (1 - u) * u * y1 + 3 * (1 - u) * u * u * y2 + u * u * u;
        };
    },
};

/**
 * Pure Remotion-style interpolation function.
 */
export function interpolate(
    input: number,
    inputRange: [number, number],
    outputRange: [number, number],
    options?: InterpolateOptions
): number {
    const [inMin, inMax] = inputRange;
    const [outMin, outMax] = outputRange;

    if (inMax === inMin) {
        return outMin;
    }

    const {
        extrapolateLeft = "clamp",
        extrapolateRight = "clamp",
        easing = Easing.linear,
    } = options || {};

    if (input < inMin) {
        if (extrapolateLeft === "clamp") return outMin;
        if (extrapolateLeft === "identity") return input;
    }

    if (input > inMax) {
        if (extrapolateRight === "clamp") return outMax;
        if (extrapolateRight === "identity") return input;
    }

    // Normalized progress [0..1]
    const progress = Math.max(0, Math.min(1, (input - inMin) / (inMax - inMin)));
    const eased = easing(progress);

    return outMin + eased * (outMax - outMin);
}

/**
 * Analytical Remotion-style spring physics.
 * Solves the damped harmonic oscillator without numeric Euler integration drift.
 */
export function spring(options: SpringOptions): number {
    const {
        frame,
        fps = 60,
        from = 0,
        to = 1,
        config = {},
    } = options;

    if (frame <= 0) return from;

    const damping = config.damping ?? 12;
    const stiffness = config.stiffness ?? 120;
    const mass = config.mass ?? 1;

    const t = frame / fps;
    const delta = to - from;

    // Damped harmonic oscillator parameters: m*x'' + c*x' + k*x = 0
    const omega0 = Math.sqrt(stiffness / mass); // Natural frequency
    const zeta = damping / (2 * Math.sqrt(stiffness * mass)); // Damping ratio

    let position = 0;

    if (zeta < 1) {
        // Underdamped (oscillates and settles)
        const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
        const envelope = Math.exp(-zeta * omega0 * t);
        const sinPart = ((zeta * omega0) / omegaD) * Math.sin(omegaD * t);
        const cosPart = Math.cos(omegaD * t);
        position = 1 - envelope * (cosPart + sinPart);
    } else if (zeta === 1) {
        // Critically damped
        const envelope = Math.exp(-omega0 * t);
        position = 1 - envelope * (1 + omega0 * t);
    } else {
        // Overdamped
        const r1 = -omega0 * (zeta - Math.sqrt(zeta * zeta - 1));
        const r2 = -omega0 * (zeta + Math.sqrt(zeta * zeta - 1));
        const c1 = r2 / (r2 - r1);
        const c2 = -r1 / (r2 - r1);
        position = 1 - (c1 * Math.exp(r1 * t) + c2 * Math.exp(r2 * t));
    }

    if (config.overshootClamping && position > 1) {
        position = 1;
    }

    return from + position * delta;
}

/**
 * Evaluates transition factor (0..1) for a timestamp inside a transition window.
 */
export function evaluateTransitionFactor(
    time: number,
    transitionStart: number,
    duration: number,
    easing: (t: number) => number = Easing.easeInOut
): number {
    if (duration <= 0) return 1;
    return interpolate(time, [transitionStart, transitionStart + duration], [0, 1], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing,
    });
}
