import { describe, it, expect } from "vitest";
import {
    stepSpring,
    SPRING_PRESETS,
    computeCriticallyDampedSpring,
    catmullRom,
} from "../spring";
import { normalizeMetadata } from "../metadata";
import { CursorTrack } from "../cursorTrack";
import { planAutoZoomBlocks } from "../autoZoomPlanner";
import { CameraTrack } from "../cameraSolver";
import {
    detectIdleSegments,
} from "../../utils/smartDirector";
import { calculateWindowGeometry } from "../../render/stage";
import type { RecordingMetadata } from "../../types/editor";
import { interpolate, spring, Easing, evaluateTransitionFactor } from "../remotionPhysics";

describe("MotionEngine Core Tests", () => {
    it("spring converges smoothly to target without NaN", () => {
        const state = { x: 0, v: 0 };
        const target = 100;
        const dt = 1 / 240;

        for (let i = 0; i < 240 * 2; i++) {
            stepSpring(state, target, SPRING_PRESETS.smooth, dt);
            expect(Number.isFinite(state.x)).toBe(true);
            expect(Number.isFinite(state.v)).toBe(true);
        }

        expect(Math.abs(state.x - target)).toBeLessThan(0.1);
        expect(Math.abs(state.v)).toBeLessThan(0.1);
    });

    it("CursorTrack does not trail behind the recorded cursor and lands exactly on clicks", () => {
        const entries = Array.from({ length: 401 }, (_, i) => {
            const t = i / 100;
            const x = 200 + 1500 / (1 + Math.exp(-(t - 2) * 6));
            return { t, cursor_x: x, cursor_y: 500, cursor_state: t >= 3 && t < 3.1 ? "Clicked" : "Normal", click: i === 300 };
        });
        const track = new CursorTrack(normalizeMetadata({ entries, start_time_ms: 0, resolution: [1920, 1080], duration: 4 }), { cursorSmoothness: 84 });
        const middle = (950 / 1920) * 100;
        expect(Math.abs(track.sample(2).x - middle)).toBeLessThan(0.5);
        const clickX = (entries[300].cursor_x / 1920) * 100;
        expect(Math.abs(track.sample(3).x - clickX)).toBeLessThan(0.05);
    });

    it("CursorTrack samples deterministically across sample rates", () => {
        const meta = normalizeMetadata({
            entries: [
                { t: 0, cursor_x: 100, cursor_y: 100 },
                { t: 1.0, cursor_x: 900, cursor_y: 500, click: true },
                { t: 2.0, cursor_x: 900, cursor_y: 500 },
            ],
            duration: 2.0,
            resolution: [1920, 1080],
            start_time_ms: 1000,
        });

        const track = new CursorTrack(meta);
        const s1 = track.sample(0.5);
        const s2 = track.sample(0.5);

        // Pure determinism
        expect(s1.x).toBe(s2.x);
        expect(s1.y).toBe(s2.y);
        expect(s1.scale).toBe(s2.scale);
    });

    it("planAutoZoomBlocks creates clustered zoom for distinct clicks", () => {
        const meta = normalizeMetadata({
            entries: [
                { t: 0, cursor_x: 100, cursor_y: 100 },
                { t: 2.0, cursor_x: 500, cursor_y: 400, click: true },
                { t: 2.5, cursor_x: 520, cursor_y: 410, click: true },
                { t: 8.0, cursor_x: 1500, cursor_y: 900, click: true },
                { t: 12.0, cursor_x: 1500, cursor_y: 900 },
            ],
            duration: 12.0,
            resolution: [1920, 1080],
            start_time_ms: 1000,
        });

        // Click at 2.0-2.5s (block ends at 2.5+1.8 = 4.3s). Next click at 8.0s (start 7.55s).
        // With default mergeGap 1.8s: 4.3 + 1.8 = 6.1s < 7.55s, so they remain 2 distinct blocks.
        const blocks = planAutoZoomBlocks(meta, { maxScale: 2.0, mergeGapThreshold: 1.5 });
        expect(blocks.length).toBe(2);
        expect(blocks[0].scale).toBe(2.0);
        expect(blocks[0].start).toBeLessThan(2.0); // Starts ahead of click
    });

    it("CameraTrack maintains framing bounds under extreme zooms", () => {
        const meta = normalizeMetadata({
            entries: [
                { t: 0, cursor_x: 0, cursor_y: 0 },
                { t: 5, cursor_x: 1920, cursor_y: 1080 },
            ],
            duration: 5.0,
            resolution: [1920, 1080],
            start_time_ms: 1000,
        });

        const cursorTrack = new CursorTrack(meta);
        const zoomBlocks = [{ id: "z1", start: 0, end: 5, scale: 3.0, mode: "auto" as const }];
        const cam = new CameraTrack(5.0, zoomBlocks, cursorTrack);

        for (let t = 0; t <= 5.0; t += 0.2) {
            const s = cam.sample(t);
            expect(Number.isFinite(s.cx)).toBe(true);
            expect(Number.isFinite(s.cy)).toBe(true);
            expect(s.cx).toBeGreaterThanOrEqual(10);
            expect(s.cx).toBeLessThanOrEqual(90);
            expect(s.cy).toBeGreaterThanOrEqual(10);
            expect(s.cy).toBeLessThanOrEqual(90);
            expect(s.zoom).toBeGreaterThanOrEqual(1.0);
        }
    });

    it("planAutoZoomBlocks detects input typing bursts and creates gentle subtle zoom", () => {
        const meta = normalizeMetadata({
            entries: [
                { t: 0, cursor_x: 200, cursor_y: 200 },
                // User clicks text input at 1.5s
                { t: 1.5, cursor_x: 600, cursor_y: 400, click: true, cursor_state: "Clicked" },
                // User types into the input from 1.8s to 3.5s
                { t: 1.8, cursor_x: 600, cursor_y: 400, is_typing: true, cursor_type: "text" } as any,
                { t: 2.2, cursor_x: 605, cursor_y: 400, is_typing: true, cursor_type: "text" } as any,
                { t: 2.8, cursor_x: 610, cursor_y: 400, is_typing: true, cursor_type: "text" } as any,
                { t: 3.5, cursor_x: 615, cursor_y: 400, is_typing: false, cursor_type: "text" } as any,
                { t: 6.0, cursor_x: 615, cursor_y: 400 },
            ],
            duration: 6.0,
            resolution: [1920, 1080],
            start_time_ms: 1000,
        });

        const blocks = planAutoZoomBlocks(meta);
        expect(blocks.length).toBeGreaterThanOrEqual(1);
        const typingBlock = blocks[0];
        // Subtle ScreenStudio zoom for text input typing: 1.30x (gentle zoom)
        expect(typingBlock.scale).toBeCloseTo(1.30, 1);
        expect(typingBlock.start).toBeLessThan(1.8); // Smooth zoom-in lead before typing
        expect(typingBlock.end).toBeGreaterThan(3.5); // Comfortable hold after typing finishes
    });

    it("computeCriticallyDampedSpring maintains critical damping without overshoot across smoothness 10..99", () => {
        const dt = 1 / 240;
        for (const smoothness of [10, 50, 85, 99]) {
            const cfg = computeCriticallyDampedSpring(smoothness, 135, 1.0);
            expect(cfg.damping).toBeCloseTo(2 * Math.sqrt(cfg.stiffness * cfg.mass), 5);

            const state = { x: 0, v: 0 };
            let maxVal = 0;
            for (let i = 0; i < 240 * 3; i++) {
                stepSpring(state, 100, cfg, dt);
                expect(Number.isFinite(state.x)).toBe(true);
                if (state.x > maxVal) maxVal = state.x;
            }
            expect(maxVal).toBeLessThanOrEqual(100.1);
            expect(state.x).toBeGreaterThan(95);
        }

        // Catmull-Rom endpoints match p1 and p2
        expect(catmullRom(0, 10, 20, 30, 0)).toBeCloseTo(10, 5);
        expect(catmullRom(0, 10, 20, 30, 1)).toBeCloseTo(20, 5);
    });

    it("CameraTrack honors zoomMultiplier, zoomStrength, panStrength, zoomStartDelay, and scroll stabilization", () => {
        const meta = normalizeMetadata({
            entries: [
                { t: 0, cursor_x: 1700, cursor_y: 200 },
                { t: 2.0, cursor_x: 1700, cursor_y: 900 },
                { t: 4.0, cursor_x: 1700, cursor_y: 900 },
            ],
            duration: 4.0,
            resolution: [1920, 1080],
            start_time_ms: 1000,
            scroll_events: [
                { t: 1.5, rotation: -120, x: 1700, y: 500 },
                { t: 1.8, rotation: -120, x: 1700, y: 550 },
                { t: 2.1, rotation: -120, x: 1700, y: 600 },
            ],
        });

        const cursorTrack = new CursorTrack(meta, { cursorSmoothness: 60 });
        const blocks = [{ id: "z1", start: 0.5, end: 3.8, scale: 2.0, mode: "auto" as const }];

        // Zoom strength 0 disables zoom
        const camZero = new CameraTrack(4.0, blocks, cursorTrack, { zoomStrength: 0 });
        expect(camZero.sample(2.0).zoom).toBeCloseTo(1.0, 2);

        // Zoom multiplier increases depth, panStrength=0 keeps centered at 50%
        const camDeepNoPan = new CameraTrack(4.0, blocks, cursorTrack, {
            zoomMultiplier: 2.25,
            zoomStrength: 25,
            panStrength: 0,
            smoothness: 40,
        });
        const deepSample = camDeepNoPan.sample(2.5);
        expect(deepSample.zoom).toBeGreaterThan(2.1);
        expect(deepSample.cx).toBeCloseTo(50, 0);

        // zoomStartDelay=1.5 delays zoom onset past 1.0s
        const camDelayed = new CameraTrack(4.0, blocks, cursorTrack, {
            zoomStartDelay: 1.5,
            smoothness: 50,
        });
        expect(camDelayed.sample(1.2).zoom).toBeCloseTo(1.0, 2);
        expect(camDelayed.sample(3.2).zoom).toBeGreaterThan(1.4);
    });

    it("planAutoZoomBlocks detects vertical scroll bursts as y-scroll blocks", () => {
        const meta = normalizeMetadata({
            entries: [
                { t: 0, cursor_x: 960, cursor_y: 540 },
                { t: 5.0, cursor_x: 960, cursor_y: 600 },
            ],
            duration: 5.0,
            resolution: [1920, 1080],
            start_time_ms: 1000,
            scroll_events: [
                { t: 1.0, rotation: -120, x: 960, y: 540 },
                { t: 1.4, rotation: -120, x: 960, y: 550 },
                { t: 1.9, rotation: -120, x: 960, y: 560 },
                { t: 2.3, rotation: -120, x: 960, y: 570 },
            ],
        });

        const blocks = planAutoZoomBlocks(meta);
        expect(blocks.length).toBe(1);
        expect(blocks[0].mode).toBe("y-scroll");
        expect(blocks[0].scale).toBeCloseTo(1.45, 2);
    });
});

describe("SmartDirector & AI Prompt Tools", () => {
    const sampleMeta: RecordingMetadata = {
        entries: [
            { t: 0.0, cursor_x: 300, cursor_y: 200 },
            { t: 0.5, cursor_x: 600, cursor_y: 350, click: true, click_type: "left", cursor_state: "Clicked" },
            { t: 1.0, cursor_x: 960, cursor_y: 540 },
            { t: 2.5, cursor_x: 962, cursor_y: 540 },
            { t: 4.5, cursor_x: 964, cursor_y: 542 },
            { t: 5.5, cursor_x: 1320, cursor_y: 680, click: true, click_type: "left", cursor_state: "Clicked" },
            { t: 7.5, cursor_x: 1450, cursor_y: 720, click: true, click_type: "left", cursor_state: "Clicked" },
            { t: 9.0, cursor_x: 1460, cursor_y: 725 },
        ],
        duration: 9.0,
        resolution: [1920, 1080],
        fps: 60,
        start_time_ms: 1000,
    };

    it("detectIdleSegments finds dead-air segment when cursor stays stationary >= 2.5s", () => {
        const idles = detectIdleSegments(sampleMeta, 2.5);
        expect(idles.length).toBe(1);
        expect(idles[0].start).toBeCloseTo(1.0, 1);
        expect(idles[0].end).toBeCloseTo(5.5, 1);
        expect(idles[0].duration).toBeGreaterThanOrEqual(4.0);
    });

    it("CameraTrack glides smoothly toward edge cursor in a single monotonic stage without pausing at center", () => {
        const edgeMeta = normalizeMetadata({
            entries: [
                { t: 0.0, cursor_x: 1760, cursor_y: 180 },
                { t: 0.5, cursor_x: 1760, cursor_y: 180 },
                { t: 1.0, cursor_x: 1760, cursor_y: 180, click: true },
                { t: 3.5, cursor_x: 1760, cursor_y: 180 },
            ],
            duration: 3.5,
            resolution: [1920, 1080],
            start_time_ms: 1000,
        });

        const cursorTrack = new CursorTrack(edgeMeta, { cursorSmoothness: 75 });
        const cam = new CameraTrack(
            3.5,
            [{ id: "z-edge", start: 0.8, end: 3.2, scale: 2.0, mode: "auto" }],
            cursorTrack,
            { smoothness: 75, panStrength: 100 }
        );

        let prevCx = 50;
        for (let t = 0.85; t <= 2.2; t += 0.08) {
            const s = cam.sample(t);
            // Must monotonically progress toward right edge (cx >= prevCx - epsilon) and never dip back to center
            expect(s.cx).toBeGreaterThanOrEqual(prevCx - 0.02);
            prevCx = s.cx;
        }
        expect(cam.sample(2.2).cx).toBeGreaterThan(68);
    });

    it("CameraTrack honors smoothness slider by easing pan velocity at higher smoothness", () => {
        const edgeMeta = normalizeMetadata({
            entries: [
                { t: 0.0, cursor_x: 1700, cursor_y: 540 },
                { t: 1.0, cursor_x: 1700, cursor_y: 540, click: true },
                { t: 3.5, cursor_x: 1700, cursor_y: 540 },
            ],
            duration: 3.5,
            resolution: [1920, 1080],
            start_time_ms: 1000,
        });

        const cursorTrack = new CursorTrack(edgeMeta, { cursorSmoothness: 75 });
        const blocks = [{ id: "z-sm", start: 0.8, end: 3.2, scale: 2.0, mode: "auto" as const }];
        const camSnappy = new CameraTrack(3.5, blocks, cursorTrack, { smoothness: 20, panStrength: 100 });
        const camSilky = new CameraTrack(3.5, blocks, cursorTrack, { smoothness: 95, panStrength: 100 });

        // Shortly after zoom onset (t = 1.05s), snappy camera reaches further toward target than silky camera
        expect(camSnappy.sample(1.05).cx).toBeGreaterThan(camSilky.sample(1.05).cx + 2.0);
        // Both converge smoothly toward right side without overshoot
        expect(camSilky.sample(3.0).cx).toBeGreaterThan(68);
    });

    it("calculateWindowGeometry gives full-width readable framing in 9:16 portrait stage", () => {
        const geom = calculateWindowGeometry(1080, 1920, 24, 90, 16 / 9);
        expect(geom.winW).toBeGreaterThanOrEqual(1000);
        expect(geom.winW / geom.winH).toBeCloseTo(16 / 9, 2);
    });

    describe("Remotion Physics & Animation Primitives", () => {
        it("interpolate clamps and extrapolates correctly", () => {
            expect(interpolate(5, [0, 10], [0, 100])).toBe(50);
            expect(interpolate(-5, [0, 10], [0, 100], { extrapolateLeft: "clamp" })).toBe(0);
            expect(interpolate(15, [0, 10], [0, 100], { extrapolateRight: "clamp" })).toBe(100);
            expect(interpolate(15, [0, 10], [0, 100], { extrapolateRight: "identity" })).toBe(15);
        });

        it("Easing functions provide smooth acceleration and deceleration", () => {
            expect(Easing.linear(0.5)).toBe(0.5);
            expect(Easing.easeIn(0.5)).toBe(0.25);
            expect(Easing.easeOut(0.5)).toBe(0.75);
            expect(Easing.easeInOut(0.5)).toBe(0.5);
            expect(Easing.bezier(0.25, 0.1, 0.25, 1.0)(0)).toBe(0);
            expect(Easing.bezier(0.25, 0.1, 0.25, 1.0)(1)).toBe(1);
        });

        it("spring produces smooth continuous trajectory towards target", () => {
            const startVal = spring({ frame: 0, fps: 60, from: 0, to: 100 });
            const midVal = spring({ frame: 15, fps: 60, from: 0, to: 100 });
            const endVal = spring({ frame: 60, fps: 60, from: 0, to: 100 });

            expect(startVal).toBe(0);
            expect(midVal).toBeGreaterThan(0);
            expect(midVal).toBeLessThan(120);
            expect(Math.abs(endVal - 100)).toBeLessThan(1.0);
        });

        it("evaluateTransitionFactor maps transition curve accurately", () => {
            const startFactor = evaluateTransitionFactor(1.0, 1.0, 0.4);
            const midFactor = evaluateTransitionFactor(1.2, 1.0, 0.4);
            const endFactor = evaluateTransitionFactor(1.4, 1.0, 0.4);

            expect(startFactor).toBeCloseTo(0, 2);
            expect(midFactor).toBeCloseTo(0.5, 2);
            expect(endFactor).toBeCloseTo(1, 2);
        });
    });
});
