import { describe, expect, it } from "vitest";
import { calloutPose } from "../../render/callouts";
import { calculateWindowGeometry, cameraFrame } from "../../render/stage";
import type { Clip, SaaSCallout, ZoomBlock } from "../../types/editor";
import { MotionEngine } from "../index";

const W = 1920;
const H = 1080;
const win = calculateWindowGeometry(W, H, 40, 90, 16 / 9);
const frame = cameraFrame(W, H, win, "windows");

/** The cursor crosses the screen while the zoom starts, then goes back: the case that used to jump. */
function engine(zoomBlocks: ZoomBlock[], smoothness = 86, clips?: Clip[]) {
    const move = (t: number, from: number, to: number, a: number, b: number) => (to - from) * Math.max(0, Math.min(1, (t - a) / (b - a))) ** 2;
    const entries = Array.from({ length: 1001 }, (_, i) => {
        const t = i / 100;
        return { t, cursor_x: 300 + move(t, 0, 1200, 1.6, 2.5) - move(t, 0, 1300, 5, 5.6), cursor_y: 250 + move(t, 0, 600, 1.6, 2.5) };
    });
    return new MotionEngine({ metadata: { entries, start_time_ms: 0, resolution: [W, H], duration: 10 }, duration: 10, zoomBlocks, clickEvents: [{ t: 2.55, x: 78, y: 78, type: "left" }], smoothness, panStrength: 75, zoomStrength: 24, zoomMultiplier: 1.6, frame, clips });
}

/** Where a point of the recording is in the picture, in pixels. */
const onScreen = (e: MotionEngine, t: number, x: number) => {
    const { cx, zoom } = e.cameraTrack.sample(t);
    return ((x - cx) / 100) * win.winW * zoom;
};
const block = (start: number, end: number, extra: Partial<ZoomBlock> = {}): ZoomBlock => ({ id: `z${start}`, start, end, scale: 2, mode: "auto", ...extra });

describe("camera path", () => {
    it("takes as long to arrive in a fast part as in a normal one", () => {
        const at = (e: MotionEngine, t: number) => Math.log(e.cameraTrack.sample(t).zoom);
        const fixed = { mode: "fixed", fixedX: 50, fixedY: 50 } as const;
        const normal = engine([block(2, 9, fixed)]);
        const fast = engine([block(2, 9, fixed)], 86, [{ id: "a", start: 0, end: 2 }, { id: "b", start: 2, end: 10, speed: 3 }]);
        for (const s of [0.2, 0.5, 0.9, 1.4]) expect(at(fast, 2 + s * 3)).toBeCloseTo(at(normal, 2 + s), 1);
    });

    it("runs on over a cut without a jump", () => {
        const e = engine([block(2, 9, { mode: "fixed", fixedX: 80, fixedY: 30 })], 86, [{ id: "a", start: 0, end: 2.4 }, { id: "b", start: 5, end: 10 }]);
        const [before, after] = [e.cameraTrack.sample(2.4), e.cameraTrack.sample(5)];
        expect(before.zoom).toBeGreaterThan(1.02);
        expect(Math.abs(after.zoom - before.zoom)).toBeLessThan(0.02);
        expect(Math.abs(after.cx - before.cx)).toBeLessThan(0.3);
        expect(e.cameraTrack.sample(7.5).zoom).toBeGreaterThan(1.9);
    });

    for (const smoothness of [20, 60, 86, 99]) {
        it(`zooms in without changing direction (smoothness ${smoothness})`, () => {
            const e = engine([block(2.1, 4.8)], smoothness);
            for (const point of [10, 50, 78, 95]) {
                const directions = new Set<number>();
                for (let t = 2; t < 4.5; t += 1 / 60) {
                    const step = onScreen(e, t + 1 / 60, point) - onScreen(e, t, point);
                    if (Math.abs(step) > 0.3) directions.add(Math.sign(step));
                }
                expect(directions.size).toBeLessThanOrEqual(1);
            }
        });
    }

    // Any cursor movement, with and without clicks: during the zoom-in every point travels one way only.
    for (const mode of ["auto", "follow"] as const) for (const clicks of [[], [1.15]]) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1]]) {
        it(`zooms in straight while the cursor keeps moving ${dx},${dy} (${mode}, ${clicks.length} clicks)`, () => {
            for (const from of [0.9, 1.2, 1.4]) for (const smoothness of [40, 86]) {
                const at = (t: number, d: number) => 50 + d * 40 * (2 * Math.max(0, Math.min(1, (t - from) / 0.7)) - 1);
                const entries = Array.from({ length: 501 }, (_, i) => ({ t: i / 100, cursor_x: at(i / 100, dx) * 19.2, cursor_y: at(i / 100, dy) * 10.8 }));
                const e = new MotionEngine({ metadata: { entries, start_time_ms: 0, resolution: [W, H], duration: 5 }, duration: 5, zoomBlocks: [block(1, 4.5, { mode })],
                    clickEvents: clicks.map((t) => ({ t, x: at(t, dx), y: at(t, dy), type: "left" })), smoothness, panStrength: 100, frame });
                const final = Math.log(e.cameraTrack.sample(4.4).zoom);
                for (const axis of ["cx", "cy"] as const) for (const point of [10, 50, 90]) {
                    const directions = new Set<number>();
                    for (let t = 1; Math.log(e.cameraTrack.sample(t + 1 / 60).zoom) < final * 0.94; t += 1 / 60) {
                        const [a, b] = [t, t + 1 / 60].map((u) => { const c = e.cameraTrack.sample(u); return (point - c[axis]) * c.zoom; });
                        if (Math.abs(b - a) > 0.02) directions.add(Math.sign(b - a));
                    }
                    expect(directions.size).toBeLessThanOrEqual(1);
                }
            }
        });
    }

    it("starts gently and never jumps, also between neighbouring zooms", () => {
        const e = engine([block(1, 3), block(3.2, 5, { mode: "fixed", fixedX: 10, fixedY: 90, scale: 3 }), block(5, 8, { mode: "follow" })]);
        let last = 0;
        for (let t = 1 / 60; t < 9.9; t += 1 / 60) {
            const speed = onScreen(e, t, 50) - onScreen(e, t - 1 / 60, 50);
            // Even a perfectly smooth move from corner to corner in half a second needs about 13.
            expect(Math.abs(speed - last)).toBeLessThan(13);
            last = speed;
        }
        expect(Math.abs(e.cameraTrack.sample(1.03).zoom - 1)).toBeLessThan(0.005);
    });

    it("shows nothing outside the picture", () => {
        const e = engine([block(1, 3), block(3.2, 5, { mode: "fixed", fixedX: 0, fixedY: 100, scale: 3 }), block(5, 9, { mode: "follow" })]);
        for (let t = 0; t < 10; t += 1 / 60) {
            const { cx, cy, zoom } = e.cameraTrack.sample(t);
            const roomX = (frame.viewW - frame.viewW / zoom) / 2;
            const roomY = (frame.viewH - frame.viewH / zoom) / 2;
            expect(Math.abs(cx - 50)).toBeLessThanOrEqual(roomX + 1e-3);
            expect(Math.abs(cy - 50)).toBeLessThanOrEqual(roomY + 1e-3);
        }
    });

    it("keeps the cursor in view while following", () => {
        const e = engine([block(1, 9)]);
        for (let t = 2.6; t < 9; t += 0.05) expect(Math.abs(onScreen(e, t, e.sample(t).cursor.x))).toBeLessThan(W / 2);
    });
});

describe("text appearing and disappearing", () => {
    const text = (patch: Partial<SaaSCallout>): SaaSCallout => ({ id: "a", type: "headline", title: "A", start: 0, end: 4, x: 50, y: 50, ...patch });
    it("uses the chosen durations", () => {
        const c = text({ enter: { type: "fade", duration: 1 }, exit: { type: "fade", duration: 2 } });
        expect(calloutPose(c, 0).alpha).toBe(0);
        expect(calloutPose(c, 0.5).alpha).toBeGreaterThan(0.3);
        expect(calloutPose(c, 1.5).alpha).toBe(1);
        expect(calloutPose(c, 3).alpha).toBeLessThan(1);
        expect(calloutPose(c, 4).alpha).toBe(0);
    });
    it("shows at once without an animation, and fits both into a short text", () => {
        expect(calloutPose(text({ enter: { type: "none", duration: 1 } }), 0).alpha).toBe(1);
        const short = text({ end: 0.5, enter: { type: "fade", duration: 2 }, exit: { type: "fade", duration: 2 } });
        expect(calloutPose(short, 0.25).alpha).toBeGreaterThan(0.95);
    });
});
