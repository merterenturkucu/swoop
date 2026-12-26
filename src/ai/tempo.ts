import type { Activity, Change, Span } from "./activity";

/** One thing to do about slow footage. Without a speed, the stretch goes. */
export interface Trim extends Span {
    speed?: number;
    why: string;
}

const STEP = 0.05;
/** A key press counts as typing for 0.8 s in the recording, so the last letter came earlier than the end says. */
const TYPING_TAIL = 0.6;
const DEAD = 0, MOVE = 1, TYPE = 2, KEEP = 3;

/**
 * Finds what makes a recording slow: the wait before the first action, pauses, slow typing, a cursor
 * that wanders, and what follows the last action. Stretches with sound are never touched, because
 * someone may be speaking there.
 */
export function planTempo(a: Activity, changes: Change[], sound: Span[] | null, duration: number, typing?: number): Trim[] {
    const n = Math.ceil(duration / STEP);
    if (n < 10) return [];
    const kind = new Uint8Array(n);
    const locked = new Uint8Array(n);
    const paint = (start: number, end: number, value: number, on = kind) => {
        for (let i = Math.max(0, Math.floor(start / STEP)); i < Math.min(n, Math.ceil(end / STEP)); i++) on[i] = Math.max(on[i], value);
    };
    // The click and the flicker of the first half second belong to starting the recording.
    const clicks = a.clicks.filter((c) => c.t > 0.6);
    // A small change without any input is a blinking caret or a spinner. A larger one is worth seeing.
    const seen = changes.filter((c) => c.amount >= 0.004 && c.end > 0.8);
    const typed = a.typing.map((s) => ({ start: s.start, end: Math.max(s.start + 0.2, s.end - TYPING_TAIL) }));
    for (const s of a.moves) paint(s.start, s.end, MOVE);
    for (const c of seen) paint(c.start, c.end + 0.5, KEEP);
    // Letters that appear are picture changes too, but typing is what they are.
    for (const s of typed) kind.fill(TYPE, Math.floor(s.start / STEP), Math.min(n, Math.ceil(s.end / STEP)));
    for (const c of clicks) paint(c.t - 0.45, c.t + 0.6, KEEP);
    for (const k of a.keys) paint(k.t - 0.3, k.t + 0.6, KEEP);
    for (const s of a.scrolls) paint(s.start - 0.1, s.end + 0.5, KEEP);
    for (const s of sound ?? []) paint(s.start - 0.15, s.end + 0.15, 1, locked);

    const out: Trim[] = [];
    const add = (start: number, end: number, why: string, speed?: number) => {
        if (end - start >= 0.3) out.push({ start: +start.toFixed(2), end: +end.toFixed(2), why, ...(speed && { speed }) });
    };

    // The opening starts just before the first thing that matters: a click that changes the picture, typing or scrolling.
    const answered = clicks.filter((c) => seen.some((s) => s.amount >= 0.05 && s.end > c.t && s.start < c.t + 1));
    const firsts = [answered[0]?.t ?? clicks[0]?.t, typed[0]?.start, a.scrolls[0]?.start, a.keys[0]?.t].filter((t): t is number => t !== undefined);
    const lasts = [
        clicks[clicks.length - 1]?.t, typed[typed.length - 1]?.end, a.scrolls[a.scrolls.length - 1]?.end, a.keys[a.keys.length - 1]?.t,
        // The mouse on its way to the stop button lights up things too; that is not the last thing worth seeing.
        seen.filter((c) => c.start < duration - 1.6).pop()?.end,
    ].filter((t): t is number => t !== undefined);
    let from = firsts.length ? Math.max(0, Math.min(...firsts) - 0.7) : 0;
    const end = Math.max(...lasts);
    // The mouse sets off for the stop button.
    const leaving = a.moves.find((m) => m.start > end + 0.3)?.start ?? duration;
    let to = lasts.length ? Math.min(duration, leaving, end + 1.1) : duration;
    for (const s of sound ?? []) {
        if (s.start < from) from = Math.max(0, s.start - 0.3);
        if (s.end > to) to = Math.min(duration, s.end + 0.4);
    }
    if (from >= 0.4) add(0, from, "before the first action");

    const first = Math.round((from >= 0.4 ? from : 0) / STEP);
    const last = Math.round((duration - to >= 0.4 ? to : duration) / STEP);
    for (let i = first; i < last; ) {
        let j = i;
        while (j < last && kind[j] === kind[i] && locked[j] === locked[i]) j++;
        const [start, end] = [i * STEP, j * STEP];
        const length = end - start;
        if (!locked[i]) {
            if (kind[i] === DEAD && length >= 0.7) {
                // A little rest around an action, but none inside typing: it would flash by.
                const [before, after] = [i > first ? kind[i - 1] : KEEP, j < last ? kind[j] : DEAD];
                add(start + (before === TYPE ? 0 : 0.2), end - (after === KEEP || after === MOVE ? 0.15 : 0), "nothing happens");
            }
            else if (kind[i] === MOVE && length >= 1.4) add(start, end - 0.4, "only the cursor moves", 2);
            else if (kind[i] === TYPE && length >= 1.2) add(start, end, "typing", typing ?? (length > 12 ? 4 : length > 4 ? 3 : 2.5));
        }
        i = j;
    }
    if (duration - to >= 0.4) add(to, duration, "after the last action");
    // What is left between two of them must be long enough to be seen.
    for (let i = 1; i < out.length; i++) {
        const [p, q] = [out[i - 1], out[i]];
        const gap = q.start - p.end;
        if (gap <= 0 || gap >= 0.35 || locked[Math.floor((p.end + gap / 2) / STEP)]) continue;
        if (q.speed && !p.speed) q.start = p.end;
        else p.end = q.start;
    }
    return out;
}
