import { describe, expect, it } from "vitest";
import { composeScene, heldPicture } from "../../render/composeScene";
import { itemAt, keyed } from "../../render/callouts";
import { duckStretches, musicVolume } from "../../project/music";
import { layout, totalDuration } from "../../project/timeline";
import { DEFAULT_SETTINGS } from "../../project/settings";
import type { Project } from "../../project/store";
import { MotionEngine } from "../../engine";
import { applyOps, review, type Op } from "../edit";

const base: Project = { clips: [{ id: "a", start: 0, end: 10, speed: 1 }], zoomBlocks: [], callouts: [], keystrokes: [], settings: DEFAULT_SETTINGS };
const files = [{ kind: "music" as const, name: "Song.mp3", path: "C:\\r\\Song.mp3", url: "swoop://media/song" }, { kind: "image" as const, name: "logo.png", path: "C:\\r\\logo.png", url: "swoop://media/logo" }];
const run = (ops: Op[], from = base) => applyOps(from, ops, { duration: 10, autoZoom: () => [], tempo: () => [], files }).project;
const engine = new MotionEngine({ metadata: { entries: [], start_time_ms: 0, resolution: [1920, 1080], duration: 10 }, duration: 10, zoomBlocks: [], clickEvents: [], smoothness: 80, panStrength: 50 });
const scene = (p: Project, i: number, time: number) => { const s = layout(p.clips); return composeScene({ at: () => ({ engine, start: 0, aspect: 16 / 9, fit: "frame" }) }, p, s, s[i], time); };

describe("new operations", () => {
    it("holds a picture and leaves everything after it in time", () => {
        const p = run([{ op: "freeze", start: 4, seconds: 2 }]);
        expect(p.clips).toHaveLength(3);
        expect(totalDuration(layout(p.clips))).toBeCloseTo(11.97, 2);
        expect(p.clips[2]).toMatchObject({ start: 4.03, end: 10, speed: 1 });
    });

    it("does not run a still faster together with the clips around it", () => {
        const p = run([{ op: "freeze", start: 4, seconds: 2 }, { op: "speed", start: 2, end: 8, speed: 2 }]);
        expect(p.clips.map((c) => +c.speed!.toFixed(3))).toEqual([1, 2, 0.015, 2, 1]);
    });

    it("moves a part to the front", () => {
        expect(run([{ op: "move", start: 7, end: 9, to: 0 }]).clips.map((c) => [c.start, c.end])).toEqual([[7, 9], [0, 7], [9, 10]]);
        expect(() => run([{ op: "move", start: 7, end: 9, to: 8 }])).toThrow(/inside/);
    });

    it("only takes files that lie next to the recording", () => {
        expect(run([{ op: "music", file: "song.mp3", volume: 0.3 }]).music).toMatchObject({ volume: 0.3, path: "C:\\r\\Song.mp3" });
        expect(() => run([{ op: "music", file: "C:\\Windows\\x.mp3" }])).toThrow(/Song.mp3/);
        expect(run([{ op: "add_text", type: "image", file: "logo.png", start: 1, end: 3 }]).callouts[0].src).toBe("swoop://media/logo");
        expect(() => run([{ op: "add_text", type: "image", start: 1, end: 3 }])).toThrow();
    });

    it("animates one property without touching the others", () => {
        const p = run([{ op: "add_text", type: "shape", start: 2, end: 6, x: 30, y: 40 }]);
        const { id } = p.callouts[0];
        const q = run([{ op: "animate", id, property: "x", time: 2, value: 10, ease: "linear" }, { op: "animate", id, property: "x", time: 4, value: 50 }], p);
        const at = (t: number) => itemAt(q.callouts[0], t);
        expect([at(0).x, at(1).x, at(2).x, at(4).x]).toEqual([10, 30, 50, 50]);
        expect(at(1)).toMatchObject({ y: 40, scale: 1 });
        expect(keyed([{ at: 0, x: 0, ease: "hold" }, { at: 1, x: 9 }], "x", 0.9, 5)).toBe(0);
    });
});

describe("transitions", () => {
    const p = run([{ op: "cut", start: 3, end: 6 }, { op: "transition", start: 3, transition: "crossfade", seconds: 1 }]);

    it("mix the last picture before the cut with the running one after it", () => {
        expect(scene(p, 0, 2.9).transition).toBeUndefined();
        expect(scene(p, 1, 6.5).transition).toMatchObject({ type: "crossfade", progress: 0.5 });
        expect(scene(p, 1, 6.5).transition!.from).toBeDefined();
        expect(heldPicture(layout(p.clips), layout(p.clips)[1], 6.5)).toBeCloseTo(2.99);
        expect(scene(p, 1, 7.2).transition).toBeUndefined();
    });

    it("keep the length of the video and can be taken off", () => {
        expect(totalDuration(layout(p.clips))).toBeCloseTo(7);
        expect(scene(run([{ op: "clear", what: "transitions" }], p), 1, 6.5).transition).toBeUndefined();
    });

    it("fade from and to black at the ends", () => {
        const q = run([{ op: "transition", start: 0, transition: "crossfade", seconds: 1 }, { op: "transition", start: 10, transition: "dip-black", seconds: 1 }]);
        expect(scene(q, 0, 0.5).transition).toMatchObject({ progress: 0.5, from: undefined });
        expect(scene(q, 0, 9.5).transition).toMatchObject({ toBlack: true, type: "dip-black" });
    });
});

it("runs text animation in the time of the finished video, also over a still", () => {
    const p = run([{ op: "freeze", start: 4, seconds: 2 }, { op: "add_text", type: "title", title: "Hi", start: 4, end: 5 }]);
    const c = scene(p, 1, 4.015).callouts![0];
    expect(c.shown).toBeCloseTo(1, 1);
    expect(c.left).toBeCloseTo(1.97, 1);
});

it("lowers music under speech and brings it back", () => {
    const m = { url: "", path: "", name: "", volume: 1, offset: 0, fadeIn: 1, fadeOut: 1, duck: true };
    const duck = duckStretches([{ start: 2, end: 3 }, { start: 3.5, end: 5 }], layout([{ id: "a", start: 1, end: 10, speed: 1 }]));
    expect(duck).toEqual([{ from: 1, to: 4 }]);
    const at = (t: number) => musicVolume(m, t, 9, duck);
    expect([at(0), at(2.5), at(6), at(9)].map((v) => +v.toFixed(2))).toEqual([0, 0.28, 1, 0]);
});

describe("review", () => {
    const quiet = { clicks: [], typing: [], scrolls: [], keys: [], idle: [], moves: [] };
    const joined = run([{ op: "cut", start: 3, end: 6 }, { op: "transition", start: 3, transition: "dip-black", seconds: 0.5 }]);
    const say = (p: Project, evidence: Parameters<typeof review>[3]) => review(p, quiet, null, evidence).join("\n");

    it("objects to a transition where nothing changes, and to black in the middle", () => {
        expect(say(joined, { changes: [] })).toMatch(/nearly the same/);
        expect(say(joined, { changes: [{ start: 4, end: 4.5, amount: 0.6, box: [0, 0, 100, 100] }] })).toMatch(/looks like an ending/);
    });

    it("points at words that were not there when the user asked", () => {
        const p = run([{ op: "add_text", type: "headline", title: "A new world", start: 1, end: 4 }]);
        expect(say(p, { before: base })).toMatch(/You added words/);
        expect(say(p, { before: p })).not.toMatch(/You added words/);
    });

    it("says what drags and what gets soft", () => {
        expect(say(base, { trims: [{ start: 2, end: 6, why: "typing", speed: 3 }] })).toMatch(/2\.7 s of the finished video drag.*typing/);
        expect(say(run([{ op: "add_zoom", start: 1, end: 5, scale: 4, x: 50, y: 50 }]), { sources: [{ id: "recording", name: "r", start: 0, duration: 10, width: 1920, height: 1080, fit: "frame" }] })).toMatch(/look soft/);
    });
});

describe("effects", () => {
    const p = run([{ op: "add_effect", effect: "blur", start: 2, end: 6, strength: 80, size: 50, fade_in: 1, fade_out: 1 }, { op: "add_effect", effect: "perspective", start: 2, end: 6, tilt_y: 20, fade_in: 0, fade_out: 0 }]);

    it("come and go over their fades, in the time of the finished video", () => {
        const amount = (t: number, q = p) => scene(q, 0, t).effects!.find((e) => e.kind === 3)?.amount ?? 0;
        expect([amount(1.9), amount(2.5), amount(4), amount(5.5), amount(6.1)].map((v) => +v.toFixed(2))).toEqual([0, 0.4, 0.8, 0.4, 0]);
        const fast = run([{ op: "speed", start: 0, end: 10, speed: 2 }], p);
        expect(amount(3, fast)).toBeCloseTo(0.4);
    });

    it("turn the window itself for perspective", () => {
        expect(scene(p, 0, 4).perspectiveTiltY).toBe(20);
        expect(scene(p, 0, 7).perspectiveTiltY).toBe(0);
        expect(scene(p, 0, 4).effects).toHaveLength(1);
    });

    it("take only what they have", () => {
        expect(() => run([{ op: "add_effect", effect: "blur", start: 1, end: 2, angle: 5 }])).toThrow(/has no "angle"; it takes strength, size/);
        expect(() => run([{ op: "add_effect", effect: "sparkle", start: 1, end: 2 }])).toThrow(/one of/);
        const id = p.effects![0].id;
        expect(run([{ op: "update", id, strength: 10 }], p).effects![0]).toMatchObject({ strength: 10, size: 50, start: 2, fadeIn: 1 });
        expect(run([{ op: "remove", id }], p).effects).toHaveLength(1);
    });
});

describe("a video on top", () => {
    const sources = [{ id: "recording", name: "Kayıt", start: 0, duration: 10 }, { id: "cam", name: "Kamera", start: 20, duration: 4 }];
    const edit = (ops: Op[], p: Project = base) => applyOps(p, ops, { duration: 24, sources, autoZoom: () => [], tempo: () => [] }).project;
    it("is added below texts and ends with its pictures", () => {
        const text = edit([{ op: "add_text", type: "title", title: "A", start: 0, end: 3 }]);
        const p = edit([{ op: "add_text", type: "video", from: 21, start: 2, end: 9, width: 30, shape: "ellipse", height: 53, volume: 0.5 }], text);
        expect(p.callouts.map((c) => c.type)).toEqual(["video", "title"]);
        expect(p.callouts[0]).toMatchObject({ from: 21, start: 2, end: 5, title: "Kamera", shape: "ellipse", volume: 0.5 });
        const q = edit([{ op: "update", id: p.callouts[0].id, speed: 0.5, end: 9 }], p);
        expect(q.callouts[0]).toMatchObject({ end: 8, speed: 0.5 });
    });
    it("refuses what cannot be", () => {
        expect(() => edit([{ op: "add_text", type: "video", start: 2, end: 5 }])).toThrow(/from/);
        expect(() => edit([{ op: "add_text", type: "video", from: 15, start: 2, end: 5 }])).toThrow(/one of the videos/);
        const p = edit([{ op: "add_text", type: "title", title: "A", start: 0, end: 3 }]);
        expect(() => edit([{ op: "update", id: p.callouts[0].id, type: "video", from: 21 }], p)).toThrow(/another kind/);
    });
    it("does not come onto the main track when cuts are cleared", () => {
        const p = edit([{ op: "add_text", type: "video", from: 20, start: 2, end: 5 }, { op: "cut", start: 4, end: 6 }, { op: "clear", what: "cuts" }]);
        expect(p.clips.map((c) => [c.start, c.end])).toEqual([[0, 10]]);
    });
});
