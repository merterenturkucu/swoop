import { normalizeMetadata, type NormalizedMetadata } from "../engine";
import type { RecordingMetadata } from "../types/editor";
import { detectIdleSegments } from "../utils/smartDirector";

export interface Span { start: number; end: number }
export interface Click { t: number; x: number; y: number; right: boolean }
export interface Change extends Span {
    /** Share of the picture that changed, 0..1. */
    amount: number;
    /** Where, in percent of the recording: left, top, right, bottom. */
    box: [number, number, number, number];
}
export interface Activity {
    clicks: Click[];
    typing: Span[];
    scrolls: Span[];
    keys: Array<{ t: number; keys: string }>;
    idle: Span[];
    /** Where the cursor travels. */
    moves: Span[];
}

const round = (v: number, digits = 2) => +v.toFixed(digits);
export const seconds = (v: number) => v.toFixed(2);

function spans(times: number[], gap: number): Span[] {
    const out: Span[] = [];
    for (const t of times) {
        const last = out[out.length - 1];
        if (last && t - last.end <= gap) last.end = t;
        else out.push({ start: t, end: t });
    }
    return out;
}

/** The engine writes an entry only when something changes, so typing lasts from one typing entry to the next. */
function typingSpans(entries: NormalizedMetadata["entries"]): Span[] {
    const out: Span[] = [];
    let open: Span | null = null;
    for (const e of entries) {
        if (e.isTyping) {
            if (open) open.end = e.t;
            else out.push((open = { start: e.t, end: e.t }));
        } else open = null;
    }
    return out.filter((s) => s.end - s.start > 0.3);
}

function moveSpans(entries: NormalizedMetadata["entries"]): Span[] {
    const times: number[] = [];
    for (let i = 1; i < entries.length; i++) {
        const [p, e] = [entries[i - 1], entries[i]];
        if (Math.hypot(e.x - p.x, e.y - p.y) > 0.02 && e.t - p.t < 0.3) times.push(p.t, e.t);
    }
    return spans(times, 0.15).filter((s) => s.end - s.start > 0.08);
}

/** What the person did, taken from the recorded input rather than from the picture. */
export function readActivity(raw: RecordingMetadata, duration: number): Activity {
    const m: NormalizedMetadata = normalizeMetadata({ ...raw, duration });
    const clicks: Click[] = [];
    let down = false;
    for (const e of m.entries) {
        // The very last click stopped the recording.
        if (e.isClicked && !down && e.t < duration - 0.5) clicks.push({ t: round(e.t), x: round(e.x, 1), y: round(e.y, 1), right: e.clickType === "right" });
        down = e.isClicked;
    }
    const typing = typingSpans(m.entries);
    return {
        clicks,
        typing,
        scrolls: spans(m.scrollEvents.map((e) => e.t), 1),
        keys: m.keystrokes.map((k) => ({ t: k.t, keys: k.keys })),
        idle: detectIdleSegments({ ...raw, duration }, 2),
        moves: moveSpans(m.entries),
    };
}

export function cursorAt(entries: RecordingMetadata["entries"], t: number) {
    if (entries.length === 0) return null;
    let low = 0;
    let high = entries.length - 1;
    while (low < high) {
        const mid = (low + high + 1) >> 1;
        if (entries[mid].t <= t) low = mid;
        else high = mid - 1;
    }
    return entries[low];
}

const place = ([l, t, r, b]: Change["box"]) => `x ${Math.round(l)}-${Math.round(r)}, y ${Math.round(t)}-${Math.round(b)}`;

/** Everything that happened, one line each, in order. */
export function eventLog(a: Activity, changes: Change[], sound: Span[] | null, from = 0, to = Infinity): string {
    const rows: Array<[number, string]> = [];
    const add = (t: number, end: number, text: string) => { if (end >= from && t <= to) rows.push([t, end - t > 0.05 ? `${seconds(t)}-${seconds(end)} ${text}` : `${seconds(t)} ${text}`]); };
    for (const c of a.clicks) add(c.t, c.t, `${c.right ? "right click" : "click"} at x ${c.x}, y ${c.y}`);
    for (const s of a.typing) add(s.start, s.end, "typing");
    for (const s of a.scrolls) add(s.start, s.end, "scrolling");
    for (const k of a.keys) add(k.t, k.t, `pressed ${k.keys}`);
    for (const s of a.idle) add(s.start, s.end, "nothing happens (no input)");
    for (const c of changes) add(c.start, c.end, `picture changes, ${c.amount < 0.01 ? "under 1" : Math.round(c.amount * 100)}% of it (${place(c.box)})`);
    for (const s of sound ?? []) add(s.start, s.end, "sound");
    rows.sort((x, y) => x[0] - y[0]);
    const lines = rows.map((r) => r[1]);
    const limit = 220;
    if (lines.length > limit) return [...lines.slice(0, limit), `... ${lines.length - limit} more. Ask for a shorter range.`].join("\n");
    return lines.join("\n") || "Nothing was recorded here.";
}

export interface Moment { t: number; why: string }

/** The moments worth looking at: before and after each click, when the picture has settled, and enough in between to miss nothing. */
export function pickMoments(a: Activity, changes: Change[], from: number, to: number, max: number): Moment[] {
    const all: Array<Moment & { weight: number }> = [];
    const add = (t: number, why: string, weight: number) => { if (t >= from && t <= to) all.push({ t: round(t), why, weight }); };
    add(Math.min(to, from + 0.05), "start", 10);
    add(Math.max(from, to - 0.1), "end", 6);
    for (const c of changes) add(Math.min(to, c.end + 0.1), "after a change", 3 + Math.min(5, c.amount * 10));
    for (const c of a.clicks) {
        add(c.t, c.right ? "right click" : "click", 5);
        add(c.t + 0.7, "after the click", 2.5);
    }
    for (const s of a.typing) add(s.end, "typed", 4);
    for (const s of a.scrolls) add(s.end + 0.2, "scrolled", 4);
    all.sort((x, y) => y.weight - x.weight || x.t - y.t);

    const apart = Math.max(0.3, (to - from) / (max * 4));
    const chosen: Moment[] = [];
    // A fifth of the frames is kept for the quiet stretches.
    for (const m of all) {
        if (chosen.length >= Math.ceil(max * 0.8)) break;
        if (chosen.every((c) => Math.abs(c.t - m.t) >= apart)) chosen.push({ t: m.t, why: m.why });
    }
    chosen.sort((x, y) => x.t - y.t);
    while (chosen.length < max) {
        let gap = 0;
        let at = -1;
        for (let i = 1; i < chosen.length; i++) if (chosen[i].t - chosen[i - 1].t > gap) { gap = chosen[i].t - chosen[i - 1].t; at = i; }
        if (at < 0 || gap < Math.max(2.5, (to - from) / max)) break;
        chosen.splice(at, 0, { t: round((chosen[at].t + chosen[at - 1].t) / 2), why: "in between" });
    }
    return chosen;
}
