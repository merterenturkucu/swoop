import type { ClickEvent, ZoomBlock } from "../types/editor";
import type { CursorTrack } from "./cursorTrack";
import { computeCriticallyDampedSpring } from "./spring";

export interface CameraState {
    /** What the middle of the picture looks at, in percent of the recording. */
    cx: number;
    cy: number;
    zoom: number;
}

/** How the recording sits in the picture, in percent of the recording's size. */
export interface CameraFrame {
    /** Size of the whole picture at zoom 1. Over 100 when there is a background around the recording. */
    viewW: number;
    viewH: number;
    /** Size of the area the camera should stay within: the window with its title bar and a little margin. */
    boundsW: number;
    boundsH: number;
    /** How far the recording's middle lies below the picture's middle (the title bar pushes it down). */
    offsetY: number;
}

export interface CameraSolverConfig {
    smoothness?: number;     // 0..100
    panStrength?: number;    // 0..100
    zoomStrength?: number;   // 0..100
    zoomMultiplier?: number; // 0.5..3.0
    zoomStartDelay?: number; // 0..10 s
    scrollEvents?: Array<{ t: number }>;
    clickEvents?: ClickEvent[];
    frame?: CameraFrame;
    /** The parts that are shown, so that the camera moves in the time of the finished video. */
    clips?: Array<{ start: number; end: number; speed?: number }>;
}

const RATE = 240;
const FULL_FRAME: CameraFrame = { viewW: 100, viewH: 100, boundsW: 100, boundsH: 100, offsetY: 0 };
/** Blocks closer together than this keep the camera in, instead of pumping out and back in. */
const BRIDGE_SECONDS = 0.7;

/**
 * Two critically damped springs in a row. A single spring starts with a jolt, because its force is
 * greatest in the first instant. The second one turns that into a gentle start and a gentle stop,
 * and neither ever overshoots.
 */
class Glide {
    private a: number;
    private av = 0;
    private v = 0;
    constructor(public x: number) {
        this.a = x;
    }
    set(x: number) {
        this.x = this.a = x;
        this.v = this.av = 0;
    }
    step(target: number, omega: number, dt: number) {
        this.av += (omega * omega * (target - this.a) - 2 * omega * this.av) * dt;
        this.a += this.av * dt;
        this.v += (omega * omega * (this.a - this.x) - 2 * omega * this.v) * dt;
        this.x += this.v * dt;
    }
}

/** Limits v to ±max, easing into the limit over its last fifth. */
function softLimit(v: number, max: number): number {
    if (max <= 0) return 0;
    const knee = max * 0.8;
    const a = Math.abs(v);
    return a <= knee ? v : Math.sign(v) * (knee + (max - knee) * Math.tanh((a - knee) / (max - knee)));
}

interface Shot {
    block: ZoomBlock;
    start: number;
    end: number;
    zoom: number;
    /** The zoom at its end. The same as `zoom` unless the camera pushes in or pulls out. */
    zoomTo: number;
}

/** How far a zoom goes compared with what is written on it: 1 at strength 25 and multiplier 1.5. */
export function zoomFactor(zoomStrength = 25, zoomMultiplier = 1.5): number {
    const strength = Math.max(0, Math.min(100, zoomStrength));
    const depth = strength === 0 ? 0 : strength <= 25 ? 0.35 + (strength / 25) * 0.65 : 1 + ((strength - 25) / 75) * 0.35;
    return depth * Math.max(0.25, zoomMultiplier / 1.5);
}

/**
 * The camera path for the whole video, solved once.
 *
 * The camera is not "a zoom plus a pan". It is a zoom plus an anchor: the one point of the picture
 * that stays exactly where it is while everything else grows around it. The view's middle follows
 * from both: middle = anchor * (1 - 1/zoom). At zoom 1 the anchor has no effect, so a new shot can
 * choose its anchor freely without a visible jump, and zooming in moves every point of the screen
 * along a straight line, straight towards its final place.
 */
export class CameraTrack {
    private readonly dt = 1 / RATE;
    private readonly total: number;
    private readonly frames: Float32Array; // cx, cy, ln(zoom)

    constructor(duration: number, blocks: ZoomBlock[], cursor: CursorTrack, config: CameraSolverConfig = {}) {
        this.total = Math.ceil(Math.max(0.1, duration) * RATE) + 2;
        this.frames = new Float32Array(this.total * 3);
        this.solve(this.shots(blocks, config), cursor, config);
    }

    private shots(blocks: ZoomBlock[], config: CameraSolverConfig): Shot[] {
        const factor = zoomFactor(config.zoomStrength, config.zoomMultiplier);
        const delay = Math.max(0, config.zoomStartDelay ?? 0);
        const goal = (scale: number) => Math.max(1, Math.min(4.5, 1 + (scale - 1) * factor));
        const shots = blocks
            .map((block) => ({
                block,
                start: Math.min(block.end - 0.15, block.start + delay),
                end: block.end,
                zoom: goal(block.scale),
                zoomTo: goal(block.scaleTo ?? block.scale),
            }))
            .sort((a, b) => a.start - b.start);
        for (let i = 1; i < shots.length; i++) {
            const gap = this.lasts(config.clips, shots[i - 1].end, shots[i].start);
            if (shots[i].start > shots[i - 1].end && gap < BRIDGE_SECONDS) shots[i - 1].end = shots[i].start;
        }
        return shots;
    }

    private solve(shots: Shot[], cursor: CursorTrack, config: CameraSolverConfig) {
        const { dt } = this;
        const frame = config.frame ?? FULL_FRAME;
        const pan = Math.max(0, Math.min(1, (config.panStrength ?? 100) / 100));
        const clicks = [...(config.clickEvents ?? [])].sort((a, b) => a.t - b.t);
        const scrolls = [...(config.scrollEvents ?? [])].sort((a, b) => a.t - b.t);

        // Two stages at twice the frequency take as long as the single spring the slider was tuned for.
        const pace = this.pace(config.clips);
        // Time in the finished video at every step, so that a slow push-in keeps its speed in a fast part.
        const shown = new Float64Array(this.total + 1);
        for (let i = 0; i < this.total; i++) shown[i + 1] = shown[i] + (pace[i] > 0 ? dt / pace[i] : 0);
        const shownAt = (t: number) => shown[Math.max(0, Math.min(this.total, Math.round(t / dt)))];

        const omega = 2 * Math.sqrt(computeCriticallyDampedSpring(config.smoothness ?? 80).stiffness);
        const omegaOut = omega * 0.8;
        const omegaPan = omega * 0.72;
        // The camera looks ahead by about its own delay, so it arrives with the cursor and not after it.
        const lead = Math.min(0.45, 3 / omegaPan);
        const settle = 7.75 / omega; // time until 95% of a zoom is done

        const limitX = (z: number) => Math.max(0, (frame.boundsW - frame.viewW / z) / 2);
        const limitY = (z: number) => Math.max(0, (frame.boundsH - frame.viewH / z) / 2);

        const zoom = new Glide(0);
        const ax = new Glide(0);
        const ay = new Glide(0);

        let current: Shot | null = null;
        let fx = 0; // where the camera wants to look, from the picture's middle
        let fy = 0;
        let targetX = 0; // the anchor that gets it there
        let targetY = 0;
        let chasingX = false;
        let chasingY = false;
        let holdUntil = 0;
        let arrived = false;
        let next = 0;
        let scroll = 0;

        for (let i = 0; i < this.total; i++) {
            const t = i * dt;
            const speed = pace[i] || 1;
            // Nothing moves inside a part that is cut out, so the camera goes on after it from where it was.
            // In a still the camera rests.
            const passed = pace[i] === 0 ? 0 : speed < 0.1 ? dt : dt / speed;
            while (next < shots.length && t > shots[next].end) next++;
            const shot = next < shots.length && t >= shots[next].start && Math.max(shots[next].zoom, shots[next].zoomTo) > 1.001 ? shots[next] : null;
            let goal = 1;

            if (shot) {
                const { block } = shot;
                const k = Math.max(0, Math.min(1, (shown[i] - shownAt(shot.start)) / Math.max(0.1, shownAt(shot.end) - shownAt(shot.start))));
                goal = shot.zoom === shot.zoomTo ? shot.zoom : shot.zoom * (shot.zoomTo / shot.zoom) ** k;
                const viewW = frame.viewW / goal;
                const viewH = frame.viewH / goal;
                const ahead = cursor.sample(t + lead * speed);
                const x = ahead.x - 50;
                const y = ahead.y - 50 + frame.offsetY;

                if (shot !== current) {
                    // Aim at what the shot is about: its first click, else where the cursor will be
                    // once the camera has arrived. Never at where the cursor happens to pass now.
                    const click = clicks.find((c) => c.t >= t - 0.1 && c.t <= Math.min(shot.end, t + (settle + 0.8) * speed));
                    const there = cursor.sample(Math.min(shot.end, t + settle * speed));
                    fx = (click ? click.x : there.x) - 50;
                    fy = (click ? click.y : there.y) - 50 + frame.offsetY;
                    holdUntil = click ? click.t : 0;
                    arrived = false;
                    chasingX = chasingY = false;
                    current = shot;
                }

                // The aim never changes on the way in: that would make the picture swing sideways.
                arrived ||= Math.abs(zoom.x - Math.log(goal)) < 0.05 * Math.log(Math.max(shot.zoom, shot.zoomTo));
                const free = arrived && t >= holdUntil;

                if (block.mode === "fixed") {
                    fx = (block.fixedX ?? 50) - 50;
                    fy = (block.fixedY ?? 50) - 50 + frame.offsetY;
                } else if (block.mode === "follow") {
                    if (free) {
                        fx = x;
                        fy = y;
                    }
                } else {
                    while (scroll < scrolls.length && scrolls[scroll].t < t - 0.35) scroll++;
                    const scrolling = scroll < scrolls.length && scrolls[scroll].t <= t + 0.15;
                    if (free && !cursor.isTypingAt(t)) {
                        // Rest while the cursor stays in the calm middle; once it leaves, bring it
                        // well back inside and rest again. Small movements never shake the picture.
                        if (!scrolling) [fx, chasingX] = reframe(fx, x, viewW * 0.27, viewW * 0.1, chasingX);
                        [fy, chasingY] = reframe(fy, y, viewH * 0.27, viewH * 0.1, chasingY);
                    }
                    if (block.mode === "y-scroll") fx = 0;
                }

                const amount = block.mode === "fixed" ? 1 : pan;
                // Aimed for the closest view of the shot, so a push-in heads straight for its goal.
                const near = Math.max(shot.zoom, shot.zoomTo);
                const grow = 1 - 1 / near;
                targetX = softLimit(fx * amount, limitX(near)) / grow;
                targetY = softLimit(fy * amount, limitY(near)) / grow;
                if (zoom.x < 0.0015) {
                    // Still at full view: the anchor is free to be anywhere.
                    ax.set(targetX);
                    ay.set(targetY);
                }
            } else {
                // Zoom out around the same anchor: the way out is the way in, reversed.
                current = null;
            }

            const depth = Math.log(goal);
            zoom.step(depth, depth < zoom.x - 0.001 ? omegaOut : omega, passed);
            ax.step(targetX, omegaPan, passed);
            ay.step(targetY, omegaPan, passed);

            const grow = 1 - Math.exp(-Math.max(0, zoom.x));
            this.frames[i * 3] = 50 + ax.x * grow;
            this.frames[i * 3 + 1] = 50 + ay.x * grow;
            this.frames[i * 3 + 2] = Math.max(0, zoom.x);
        }
    }

    /** How long a stretch of the recording is on screen. */
    private lasts(clips: CameraSolverConfig["clips"], start: number, end: number): number {
        if (!clips?.length) return end - start;
        return clips.reduce((sum, c) => sum + Math.max(0, Math.min(end, c.end) - Math.max(start, c.start)) / (c.speed || 1), 0);
    }

    /** Playback speed at every step, 0 where the recording is cut out. */
    private pace(clips: CameraSolverConfig["clips"]): Float32Array {
        const pace = new Float32Array(this.total).fill(1);
        if (!clips?.length) return pace;
        // Only while the clips play in their recorded order does the camera run on across a cut.
        const inOrder = clips.every((c, i) => i === 0 || c.start >= clips[i - 1].end - 0.001);
        if (inOrder) pace.fill(0);
        for (const c of clips) pace.fill(c.speed || 1, Math.max(0, Math.floor(c.start * RATE)), Math.min(this.total, Math.ceil(c.end * RATE) + 1));
        return pace;
    }

    sample(t: number): CameraState {
        const at = Math.max(0, Math.min(this.total - 1.001, t * RATE));
        const o = Math.floor(at) * 3;
        const k = at - Math.floor(at);
        const f = this.frames;
        return {
            cx: f[o] + (f[o + 3] - f[o]) * k,
            cy: f[o + 1] + (f[o + 4] - f[o + 1]) * k,
            zoom: Math.exp(f[o + 2] + (f[o + 5] - f[o + 2]) * k),
        };
    }
}

/** Returns the new focus and whether the camera is still bringing the cursor back in. */
function reframe(focus: number, cursor: number, outer: number, inner: number, chasing: boolean): [number, boolean] {
    const d = cursor - focus;
    const distance = Math.abs(d);
    if (!chasing && distance <= outer) return [focus, false];
    if (distance <= inner) return [focus, false];
    return [cursor - Math.sign(d) * inner, true];
}
