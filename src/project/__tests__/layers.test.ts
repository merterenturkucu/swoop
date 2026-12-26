import { describe, expect, it } from "vitest";
import type { SaaSCallout } from "../../types/editor";
import { lastEnd, layerFromAt, layerRuns, layerSounds, layerTime, lineSources, runAt } from "../layers";
import { layout } from "../timeline";

const clip = (id: string, start: number, end: number, speed = 1) => ({ id, start, end, speed });
const item = (start: number, end: number, more: Partial<SaaSCallout> = {}): SaaSCallout => ({ id: "v", type: "video", title: "", x: 50, y: 50, start, end, from: 30, ...more });
const file = { id: "b", start: 30, duration: 10, hasAudio: true };
const main = { id: "a", start: 0, duration: 20, hasAudio: true };

describe("video layers", () => {
    it("run on over cuts, speed and stills below", () => {
        const segments = layout([clip("a", 0, 4), clip("b", 6, 10, 2), clip("c", 10, 10.03, 0.015), clip("d", 10.03, 14)]);
        expect(layerRuns(item(2, 12), segments)).toEqual([{ from: 2, to: expect.closeTo(9.97, 4), at: 30, speed: 1 }]);
    });
    it("follow the video below when tied", () => {
        const runs = layerRuns(item(2, 12, { tied: true }), layout([clip("a", 0, 4), clip("b", 6, 10, 2), clip("c", 10, 14)]));
        expect(runs).toEqual([{ from: 2, to: 4, at: 30, speed: 1 }, { from: 4, to: 6, at: 34, speed: 2 }, { from: 6, to: 8, at: 38, speed: 1 }]);
        // An invisible split is no interruption.
        expect(layerRuns(item(2, 12, { tied: true }), layout([clip("a", 0, 5), clip("b", 5, 14)]))).toHaveLength(1);
    });
    it("neither restart nor run double on copied and reordered clips", () => {
        const twice = layerRuns(item(0, 4), layout([clip("a", 0, 4), clip("b", 0, 4)]));
        expect(twice).toEqual([{ from: 0, to: 8, at: 30, speed: 1 }]);
        const swapped = layerRuns(item(5, 10), layout([clip("b", 8, 10), clip("x", 14, 15), clip("a", 5, 8)]));
        expect(swapped).toEqual([{ from: 0, to: 2, at: 30, speed: 1 }, { from: 3, to: 6, at: 32, speed: 1 }]);
    });
    it("hold their last picture and fall silent at the end of the file", () => {
        const segments = layout([clip("a", 0, 20)]);
        const runs = layerRuns(item(0, 15), segments);
        expect(layerTime(runAt(runs, 14)!, 14, file)).toBeCloseTo(39.97);
        expect(layerSounds({ callouts: [item(0, 15)] }, [main, file], segments)[0].runs[0].to).toBe(10);
        expect(layerSounds({ callouts: [item(0, 15, { volume: 0 })] }, [main, file], segments)).toEqual([]);
    });
    it("know how far they reach", () => {
        const segments = layout([clip("a", 0, 4), clip("b", 6, 20, 2)]);
        expect(lastEnd(item(2, 3), segments, file)).toBe(Infinity);
        expect(lastEnd(item(2, 3, { from: 35 }), segments, file)).toBe(12);
        expect(lastEnd(item(2, 3, { from: 35, tied: true }), segments, file)).toBe(7);
    });
    it("keep their pictures in place when the beginning moves", () => {
        const segments = layout([clip("a", 0, 4), clip("b", 6, 20, 2)]);
        expect(layerFromAt(item(2, 12), segments, 8)).toBe(33);
        expect(layerFromAt(item(2, 12, { tied: true }), segments, 8)).toBe(36);
        expect(layerFromAt(item(8, 12, { from: 33 }), segments, 2)).toBe(30);
    });
    it("do not count as a part of the main track", () => {
        expect(lineSources({ clips: [clip("a", 0, 20)], callouts: [item(0, 4)] }, [main, file])).toEqual([main]);
        expect(lineSources({ clips: [clip("a", 0, 20), clip("b", 30, 35)], callouts: [item(0, 4)] }, [main, file])).toEqual([main, file]);
        expect(lineSources({ clips: [clip("a", 0, 20)], callouts: [] }, [main, file])).toEqual([main, file]);
    });
});
