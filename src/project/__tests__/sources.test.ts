import { describe, expect, it } from "vitest";
import { applyOps, review, type Op } from "../../ai/edit";
import { openProject } from "../../editor/actions";
import { buildReel } from "../../editor/buildEngine";
import { composeScene } from "../../render/composeScene";
import type { Library } from "../library";
import { nextStart, packed, sourceAt, type Source } from "../sources";
import type { Project } from "../store";
import { layout } from "../timeline";

const entry = (t: number, x: number) => ({ t, cursor_x: x, cursor_y: 500 });
const video = (id: string, start: number, duration: number, width: number, height: number, entries: ReturnType<typeof entry>[], fit: Source["fit"]): Source =>
    ({ id, name: id, path: `${id}.mp4`, url: id, start, duration, width, height, hasAudio: true, fit, metadata: { entries, start_time_ms: 0, resolution: [width, height], duration } });
const screen = video("recording", 0, 12, 1920, 1080, [entry(0, 100), entry(11, 1800)], "frame");
const phone = video("phone", 20, 6, 1080, 1920, [], "fit");
const sources = [screen, phone];
const { metadata: _, ...media } = phone;
const project = openProject({ clips: [{ id: "a", start: 0, end: 12 }, { id: "b", start: 20, end: 26 }], zoomBlocks: [], media: [media] }, sources);
const run = (ops: Op[], from: Project = project) => applyOps(from, ops, { duration: 26, sources, autoZoom: () => [], tempo: () => [] }).project;
const library = { clicks: () => [] } as unknown as Library;
const scene = (p: Project, i: number, t: number) => { const s = layout(p.clips); return composeScene(buildReel(p, p.media === project.media ? sources : [screen, { ...phone, fit: p.media![0].fit }], library), p, s, s[i], t); };

describe("several videos on one axis", () => {
    it("gives every video a place that never touches another", () => {
        expect(nextStart([screen])).toBe(20);
        expect(nextStart(sources)).toBe(40);
        expect([sourceAt(sources, 11.99), sourceAt(sources, 15), sourceAt(sources, 20)].map((s) => s.id)).toEqual(["recording", "recording", "phone"]);
    });

    it("keeps the clips of a video when the project is opened again, and drops those of a missing one", () => {
        expect(project.clips.map((c) => [c.start, c.end])).toEqual([[0, 12], [20, 26]]);
        expect(project.media).toHaveLength(1);
        expect(openProject(project, [screen]).clips.map((c) => c.end)).toEqual([12]);
        expect(openProject(null, [screen]).clips).toHaveLength(1);
    });

    it("draws each video in its own shape and layout", () => {
        expect(scene(project, 1, 22).windowRect).toMatchObject({ x: 656.25, width: 607.5, y: 0, height: 1080 });
        expect(scene(project, 1, 22).cursor).toBeNull();
        expect(scene(project, 0, 5).cursor).not.toBeNull();
        const filled = scene(run([{ op: "layout", start: 21, layout: "fill" }]), 1, 22).windowRect;
        expect(filled.width).toBe(1920);
        expect(filled.y).toBeLessThan(0);
        expect(() => run([{ op: "layout", start: 2, layout: "fill" }])).toThrow(/added video/);
    });

    it("mixes two differently shaped videos in a transition", () => {
        const s = scene(run([{ op: "transition", start: 20, transition: "crossfade", seconds: 1 }]), 1, 20.5);
        expect(s.transition!.from!.windowRect.width).toBeGreaterThan(1000);
        expect(s.transition!.from!.cursor!.x).toBeGreaterThan(80);
        expect(s.windowRect.width).toBe(607.5);
    });

    it("never makes a clip or a zoom that runs from one video into the next", () => {
        expect(run([{ op: "clear", what: "cuts" }]).clips.map((c) => [c.start, c.end])).toEqual([[0, 12], [20, 26]]);
        const back = run([{ op: "restore", start: 0, end: 26 }], run([{ op: "cut", start: 8, end: 22 }]));
        expect(back.clips.map((c) => [c.start, c.end])).toEqual([[0, 8], [8, 12], [20, 22], [22, 26]]);
        expect(run([{ op: "add_zoom", start: 10, end: 22 }]).zoomBlocks[0]).toMatchObject({ start: 10, end: 12 });
        expect(() => run([{ op: "add_zoom", start: 14, end: 17 }])).toThrow(/outside/);
        expect(run([{ op: "move", start: 20, end: 26, to: 0 }]).clips.map((c) => c.start)).toEqual([20, 0]);
    });

    it("lets an effect lie over all videos, also after it was changed", () => {
        const p = run([{ op: "add_effect", effect: "old-film", start: 0, end: 26, strength: 20 }]);
        expect(run([{ op: "update", id: p.effects![0].id, strength: 40 }], p).effects![0]).toMatchObject({ start: 0, end: 26, strength: 40 });
    });

    it("does not question a transition between two videos", () => {
        const p = run([{ op: "transition", start: 20, transition: "dip-black" }]);
        const quiet = { clicks: [], typing: [], scrolls: [], keys: [], idle: [], moves: [] };
        expect(review(p, quiet, null, { sources, changes: [] })).toEqual([]);
    });

    it("shows them as one strip", () => {
        const strip = packed(sources);
        expect([strip.length, strip.to(21), strip.from(13)]).toEqual([18, 13, 21]);
    });
});
