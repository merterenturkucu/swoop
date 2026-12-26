import { expect, it } from "vitest";
import type { RecordingMetadata } from "../../types/editor";
import { readActivity, type Change } from "../activity";
import { applyTempo } from "../edit";
import { planTempo } from "../tempo";

/** As the engine writes it: an entry only when something changes. Click, click into a field, type with a pause, wander off. */
const metadata: RecordingMetadata = {
    start_time_ms: 0, resolution: [1000, 500], duration: 20,
    entries: [
        { t: 0, cursor_x: 700, cursor_y: 400 },
        { t: 2.2, cursor_x: 200, cursor_y: 225, click: true }, { t: 2.3, cursor_x: 200, cursor_y: 225 },
        { t: 3.5, cursor_x: 500, cursor_y: 250, click: true }, { t: 3.6, cursor_x: 500, cursor_y: 250 },
        { t: 4.3, cursor_x: 500, cursor_y: 250, is_typing: true }, { t: 8.6, cursor_x: 500, cursor_y: 250, is_typing: true },
        { t: 8.61, cursor_x: 500, cursor_y: 250 },
        { t: 10.1, cursor_x: 500, cursor_y: 250, is_typing: true }, { t: 16, cursor_x: 500, cursor_y: 250, is_typing: true },
        { t: 16.01, cursor_x: 500, cursor_y: 250 }, { t: 19.9, cursor_x: 500, cursor_y: 250, click: true },
    ],
};
const changes: Change[] = [{ start: 2.25, end: 2.75, amount: 0.4, box: [0, 0, 100, 100] }];
const a = readActivity(metadata, 20);
const whole = [{ id: "a", start: 0, end: 20, speed: 1 }];
const length = (sound: Array<{ start: number; end: number }> | null) =>
    applyTempo(whole, planTempo(a, changes, sound, 20), { start: 0, end: 20 })[0].reduce((s, c) => s + (c.end - c.start) / (c.speed ?? 1), 0);

it("reads typing from entries that lie seconds apart, and does not call it idle", () => {
    expect(a.typing).toEqual([{ start: 4.3, end: 8.6 }, { start: 10.1, end: 16 }]);
    expect(a.idle.some((s) => s.start < 8 && s.end > 5)).toBe(false);
    expect(a.clicks).toHaveLength(2); // the last one stopped the recording
});

it("cuts the start, the pause and the end, and speeds typing up", () => {
    const plan = planTempo(a, changes, null, 20);
    const at = (t: number) => plan.find((p) => t > p.start && t < p.end);
    expect(at(0.5)).toMatchObject({ why: "before the first action" });
    expect(at(6)?.speed).toBeGreaterThanOrEqual(2);
    expect(at(9.5)).toMatchObject({ why: "nothing happens" });
    expect(at(9.5)?.speed).toBeUndefined();
    expect(at(12)?.speed).toBeGreaterThanOrEqual(2);
    expect(at(18)).toMatchObject({ why: "after the last action" });
    expect(at(2.2)).toBeUndefined();
    expect(length(null)).toBeLessThan(8);
});

it("leaves everything alone while someone may be speaking", () => {
    expect(length([{ start: 0, end: 20 }])).toBeCloseTo(20);
    const plan = planTempo(a, changes, [{ start: 8.5, end: 10.2 }], 20);
    expect(plan.some((p) => p.start < 10 && p.end > 8.8)).toBe(false);
});

it("finds nothing more to do the second time", () => {
    const plan = planTempo(a, changes, null, 20);
    const once = applyTempo(whole, plan, { start: 0, end: 20 })[0];
    expect(applyTempo(once, plan, { start: 0, end: 20 })[1]).toEqual([]);
});
