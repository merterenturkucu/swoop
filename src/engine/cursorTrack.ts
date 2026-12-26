import { NormalizedMetadata } from "./metadata";
import {
    SpringState,
    stepSpring,
    SPRING_PRESETS,
    SpringConfig,
    computeCriticallyDampedSpring,
    catmullRom,
} from "./spring";

export interface CursorFrame {
    x: number;          // 0..100 percentage
    y: number;          // 0..100 percentage
    scale: number;      // click scale animation
    tilt: number;       // degrees
    opacity: number;    // 0..1 (idle fade)
    cursorType: string;
    vx: number;         // stage %/s
    vy: number;         // stage %/s
}

export interface CursorTrackConfig {
    springPreset?: string;
    customSpring?: SpringConfig;
    cursorSmoothness?: number; // 0..100
    cursorScale?: number;
    cursorTiltMultiplier?: number;
    hideAfterIdleSeconds?: number;
    samplingRate?: number; // 240 Hz
}

/** How long before and after a press the drawn cursor blends into the recorded position. */
const CLICK_LOCK_SECONDS = 0.16;

function clampBetween(v: number, a: number, b: number): number {
    return Math.max(Math.min(a, b), Math.min(Math.max(a, b), v));
}

/**
 * Precomputes the entire smoothed cursor trajectory across the whole video.
 * Returns an array of CursorFrame sampled at constant dt (e.g. 240 Hz).
 */
export class CursorTrack {
    readonly dt: number;
    readonly totalFrames: number;
    readonly frames: Float32Array; // [x, y, scale, tilt, opacity, vx, vy] interleaved
    readonly cursorTypes: string[];
    readonly isTypingFlags: Uint8Array;

    constructor(metadata: NormalizedMetadata, config: CursorTrackConfig = {}) {
        const rate = config.samplingRate || 240;
        this.dt = 1.0 / rate;
        const duration = Math.max(0.1, metadata.duration);
        this.totalFrames = Math.ceil(duration / this.dt) + 1;
        this.frames = new Float32Array(this.totalFrames * 7);
        this.cursorTypes = new Array(this.totalFrames);
        this.isTypingFlags = new Uint8Array(this.totalFrames);

        this.generate(metadata, config);
    }

    private generate(metadata: NormalizedMetadata, config: CursorTrackConfig): void {
        const entries = metadata.entries;
        if (entries.length === 0) {
            for (let i = 0; i < this.totalFrames; i++) {
                const off = i * 7;
                this.frames[off] = 50;
                this.frames[off + 1] = 50;
                this.frames[off + 2] = config.cursorScale || 1.0;
                this.frames[off + 3] = 0;
                this.frames[off + 4] = 1.0;
                this.frames[off + 5] = 0;
                this.frames[off + 6] = 0;
                this.cursorTypes[i] = "arrow";
                this.isTypingFlags[i] = 0;
            }
            return;
        }

        const cs = config.cursorSmoothness;
        const springCfg = config.customSpring ||
            (cs !== undefined
                ? computeCriticallyDampedSpring(cs, 480, 1.0)
                : (SPRING_PRESETS[config.springPreset || "smooth"] || SPRING_PRESETS.smooth));
        const n = this.totalFrames;

        // 1. Raw path and pressed state on the fixed time grid
        const raw = [new Float32Array(n), new Float32Array(n)];
        const entryAt = new Uint32Array(n);
        let e = 0;
        for (let i = 0; i < n; i++) {
            const t = i * this.dt;
            while (e < entries.length - 1 && entries[e + 1].t <= t) e++;
            entryAt[i] = e;
            const cur = entries[e];
            const next = entries[Math.min(entries.length - 1, e + 1)];
            if (next.t <= cur.t || t <= cur.t) {
                raw[0][i] = cur.x;
                raw[1][i] = cur.y;
                continue;
            }
            const prev = entries[Math.max(0, e - 1)];
            const after = entries[Math.min(entries.length - 1, e + 2)];
            const f = (t - cur.t) / (next.t - cur.t);
            raw[0][i] = clampBetween(catmullRom(prev.x, cur.x, next.x, after.x, f), cur.x, next.x);
            raw[1][i] = clampBetween(catmullRom(prev.y, cur.y, next.y, after.y, f), cur.y, next.y);
        }

        // 2. Smooth forwards, then backwards. The two delays cancel out, so the cursor
        //    glides without trailing behind what happens on screen.
        const smooth = raw.map((axis) => {
            const out = new Float32Array(n);
            const state: SpringState = { x: axis[0], v: 0 };
            for (let i = 0; i < n; i++) {
                stepSpring(state, axis[i], springCfg, this.dt);
                out[i] = state.x;
            }
            state.x = out[n - 1];
            state.v = 0;
            for (let i = n - 1; i >= 0; i--) {
                stepSpring(state, out[i], springCfg, this.dt);
                out[i] = state.x;
            }
            return out;
        });

        // 3. Around a press the cursor must be exactly where the click landed.
        const reach = Math.round(CLICK_LOCK_SECONDS / this.dt);
        const distance = new Uint32Array(n).fill(reach);
        for (let i = 0, d = reach; i < n; i++) {
            d = entries[entryAt[i]].isClicked ? 0 : Math.min(reach, d + 1);
            distance[i] = d;
        }
        for (let i = n - 1, d = reach; i >= 0; i--) {
            d = entries[entryAt[i]].isClicked ? 0 : Math.min(reach, d + 1);
            distance[i] = Math.min(distance[i], d);
            const k = 1 - distance[i] / reach;
            const lock = k * k * (3 - 2 * k);
            for (const a of [0, 1]) smooth[a][i] += (raw[a][i] - smooth[a][i]) * lock;
        }

        // 4. Tilt, press animation and idle fade
        const tiltMult = config.cursorTiltMultiplier ?? 0.6;
        const baseScale = config.cursorScale ?? 1.0;
        const idleThreshold = config.hideAfterIdleSeconds || 0; // 0 = always visible
        const tilt: SpringState = { x: 0, v: 0 };
        const press: SpringState = { x: 1, v: 0 };
        let lastActive = 0;
        let opacity = 1;
        let wasClicked = false;

        for (let i = 0; i < n; i++) {
            const t = i * this.dt;
            const entry = entries[entryAt[i]];
            const from = Math.max(0, i - 1);
            const to = Math.min(n - 1, i + 1);
            const span = Math.max(1, to - from) * this.dt;
            const vx = (smooth[0][to] - smooth[0][from]) / span;
            const vy = (smooth[1][to] - smooth[1][from]) / span;

            const isText = entry.cursorType === "text" || entry.cursorType === "ibeam" || entry.isTyping;
            const targetTilt = isText ? 0 : Math.max(-18, Math.min(18, vx * 0.08 * tiltMult));
            stepSpring(tilt, targetTilt, { stiffness: 200, damping: 27, mass: 0.9 }, this.dt);

            if (entry.isClicked && !wasClicked) press.v = -2.0;
            else if (!entry.isClicked && wasClicked) press.v = 2.8;
            wasClicked = entry.isClicked;
            stepSpring(press, entry.isClicked ? 0.84 : 1.0, { stiffness: 320, damping: 22, mass: 0.75 }, this.dt);

            if (entry.isClicked || Math.hypot(vx, vy) > 1.5) lastActive = t;
            const hidden = idleThreshold > 0 && t - lastActive > idleThreshold;
            opacity = hidden ? Math.max(0, opacity - this.dt / 0.5) : Math.min(1, opacity + this.dt / 0.15);

            const off = i * 7;
            this.frames[off] = smooth[0][i];
            this.frames[off + 1] = smooth[1][i];
            this.frames[off + 2] = press.x * baseScale;
            this.frames[off + 3] = isText ? 0 : tilt.x;
            this.frames[off + 4] = opacity;
            this.frames[off + 5] = vx;
            this.frames[off + 6] = vy;
            this.cursorTypes[i] = isText ? "text" : (entry.cursorType || "arrow");
            this.isTypingFlags[i] = entry.isTyping ? 1 : 0;
        }
    }

    isTypingAt(t: number): boolean {
        const idx = Math.max(0, Math.min(this.totalFrames - 1, Math.floor(t / this.dt)));
        return this.isTypingFlags[idx] === 1;
    }

    /**
     * O(1) sampling at any given continuous timestamp t
     */
    sample(t: number): CursorFrame {
        const frameFloat = Math.max(0, t / this.dt);
        const idx = Math.floor(frameFloat);
        if (idx >= this.totalFrames - 1) {
            const off = (this.totalFrames - 1) * 7;
            return {
                x: this.frames[off],
                y: this.frames[off + 1],
                scale: this.frames[off + 2],
                tilt: this.frames[off + 3],
                opacity: this.frames[off + 4],
                cursorType: this.cursorTypes[this.totalFrames - 1] || "arrow",
                vx: this.frames[off + 5],
                vy: this.frames[off + 6],
            };
        }

        const frac = frameFloat - idx;
        const o1 = idx * 7;
        const o2 = (idx + 1) * 7;

        return {
            x: this.frames[o1] + (this.frames[o2] - this.frames[o1]) * frac,
            y: this.frames[o1 + 1] + (this.frames[o2 + 1] - this.frames[o1 + 1]) * frac,
            scale: this.frames[o1 + 2] + (this.frames[o2 + 2] - this.frames[o1 + 2]) * frac,
            tilt: this.frames[o1 + 3] + (this.frames[o2 + 3] - this.frames[o1 + 3]) * frac,
            opacity: this.frames[o1 + 4] + (this.frames[o2 + 4] - this.frames[o1 + 4]) * frac,
            cursorType: this.cursorTypes[idx] || "arrow",
            vx: this.frames[o1 + 5] + (this.frames[o2 + 5] - this.frames[o1 + 5]) * frac,
            vy: this.frames[o1 + 6] + (this.frames[o2 + 6] - this.frames[o1 + 6]) * frac,
        };
    }
}
