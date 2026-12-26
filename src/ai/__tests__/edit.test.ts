import { describe as group, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../project/settings";
import { ProjectStore, type Project } from "../../project/store";
import type { RecordingMetadata } from "../../types/editor";
import { pickMoments, readActivity } from "../activity";
import { applyOps, outputTime, review, type Op } from "../edit";

const base: Project = { clips: [{ id: "a", start: 0, end: 20, speed: 1 }], zoomBlocks: [], callouts: [], keystrokes: [], settings: DEFAULT_SETTINGS };
const run = (ops: Op[], p = base) => applyOps(p, ops, { duration: 20, autoZoom: () => [], tempo: () => [] }).project;
const metadata: RecordingMetadata = {
    start_time_ms: 0, resolution: [1000, 500], duration: 20,
    entries: Array.from({ length: 201 }, (_, i) => ({ t: i / 10, cursor_x: 500, cursor_y: 250, click: i === 50 || i === 51 || i === 120 })),
};
const activity = readActivity(metadata, 20);

group("AI edits", () => {
    it("cuts, speeds up and restores in recording time", () => {
        const p = run([{ op: "cut", start: 5, end: 10 }, { op: "speed", start: 12, end: 16, speed: 2 }]);
        expect(p.clips.map((c) => [c.start, c.end, c.speed])).toEqual([[0, 5, 1], [10, 12, 1], [12, 16, 2], [16, 20, 1]]);
        expect(outputTime(p.clips, 7)).toBeNull();
        expect(outputTime(p.clips, 16)).toBeCloseTo(9);
        const back = run([{ op: "restore", start: 4, end: 11 }], p);
        expect(back.clips.map((c) => [c.start, c.end])).toEqual([[0, 5], [5, 10], [10, 12], [12, 16], [16, 20]]);
        expect(new Set(back.clips.map((c) => c.id)).size).toBe(5);
    });

    it("applies all or nothing, and says what is wrong", () => {
        expect(() => run([{ op: "add_zoom", start: 1, end: 4 }, { op: "add_text", type: "headline", start: 2, end: 1, title: "x" }])).toThrow(/Operation 2.*Nothing was changed/);
        expect(() => run([{ op: "cut", start: 0, end: 20 }])).toThrow(/whole video/);
        expect(() => run([{ op: "remove", id: "nope" }])).toThrow(/no zoom, text or key/);
        expect(() => run([{ op: "settings", settings: { aspectRatio: "16:9" } }])).toThrow(/aspectRatio/);
        expect(() => run([{ op: "settings", settings: { padding: 4000 } }])).toThrow(/0\.\.120/);
        expect(() => run([{ op: "add_text", type: "badge", start: 1, end: 3, title: "x", style: { color: "url(x)" } }])).toThrow(/style\.color/);
    });

    it("changes only the named fields", () => {
        const p = run([{ op: "add_text", type: "headline", start: 1, end: 4, title: "Merhaba", y: 30, style: { size: 60 } }]);
        const next = run([{ op: "update", id: p.callouts[0].id, title: "Selam", style: { glow: 0 } }], p).callouts[0];
        expect(next).toMatchObject({ title: "Selam", start: 1, end: 4, y: 30, style: { size: 60, glow: 0 } });
    });

    it("puts a transition on both sides of a cut", () => {
        const p = run([{ op: "cut", start: 5, end: 10 }, { op: "transition", start: 5, transition: "crossfade", seconds: 0.5 }]);
        expect(p.clips[0].transitionOut?.type).toBe("crossfade");
        expect(p.clips[1].transitionIn?.type).toBe("crossfade");
        expect(() => run([{ op: "transition", start: 9, transition: "crossfade" }])).toThrow(/no cut near/);
    });

    it("warns about what an editor would notice", () => {
        const p = run([{ op: "cut", start: 4, end: 6 }, { op: "add_text", type: "headline", start: 4.2, end: 5.5, title: "Gizli" }, { op: "add_zoom", start: 7, end: 10 }, { op: "add_zoom", start: 9, end: 12 }]);
        const text = review(p, activity, [{ start: 4.5, end: 5.5 }]).join("\n");
        expect(text).toMatch(/cut out/);
        expect(text).toMatch(/overlaps/);
        expect(text).toMatch(/removes 1 click/);
        expect(text).toMatch(/removes sound/);
        expect(review(base, activity, null)).toEqual([]);
    });

    it("counts a held button once and looks at it", () => {
        expect(activity.clicks.map((c) => c.t)).toEqual([5, 12]);
        const moments = pickMoments(activity, [], 0, 20, 12);
        expect(moments.filter((m) => m.why === "click").map((m) => m.t)).toEqual([5, 12]);
        expect(moments.length).toBeLessThanOrEqual(12);
        expect(moments.every((m, i) => i === 0 || m.t > moments[i - 1].t)).toBe(true);
    });

    it("makes one undo step of a whole turn, and none of the user's own edits", () => {
        const store = new ProjectStore();
        store.load(base);
        store.edit(run([{ op: "cut", start: 1, end: 2 }]), "ai:1");
        store.edit(run([{ op: "cut", start: 3, end: 4 }], store.get()), "ai:1");
        store.undo();
        expect(store.get().clips).toHaveLength(1);
        store.redo();
        store.edit(run([{ op: "cut", start: 5, end: 6 }], store.get()), "ai:2");
        store.undo();
        expect(store.get().clips).toHaveLength(3);
    });
});
