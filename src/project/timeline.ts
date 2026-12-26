import type { Clip } from "../types/editor";
import { newId } from "./store";

/**
 * Clips play one after another with no gaps. `from`/`to` are seconds in the finished video,
 * clip.start/clip.end are seconds in the recording.
 */
export interface Segment {
    clip: Clip;
    index: number;
    speed: number;
    from: number;
    to: number;
}

/** A clip this slow is a still: one picture that stays, without sound. */
export const FREEZE_SPEED = 0.1;
export const isFreeze = (speed: number | undefined) => (speed ?? 1) < FREEZE_SPEED;

export function layout(clips: Clip[]): Segment[] {
    let at = 0;
    return clips.map((clip, index) => {
        const speed = clip.speed || 1;
        const from = at;
        at += (clip.end - clip.start) / speed;
        return { clip, index, speed, from, to: at };
    });
}

export const totalDuration = (segments: Segment[]) => segments[segments.length - 1]?.to ?? 0;

export function segmentAt(segments: Segment[], time: number): Segment | undefined {
    return segments.find((s) => time < s.to) ?? segments[segments.length - 1];
}

export function toSource(segment: Segment, time: number): number {
    const t = segment.clip.start + (time - segment.from) * segment.speed;
    return Math.max(segment.clip.start, Math.min(segment.clip.end, t));
}

export function toOutput(segment: Segment, source: number): number {
    return segment.from + (source - segment.clip.start) / segment.speed;
}

const STILL = 0.03;

/** Holds one picture for a while. The still takes two pictures out of the recording, so everything after it stays in time. */
export function freezeAt(clips: Clip[], at: number, seconds: number): Clip[] {
    const i = clips.findIndex((c) => at >= c.start - 0.001 && at < c.end);
    if (i < 0) return clips;
    const c = clips[i];
    const start = Math.max(c.start, Math.min(at, c.end - STILL));
    const parts: Clip[] = [
        { ...c, end: start, transitionOut: undefined },
        { id: newId("clip"), start, end: start + STILL, speed: STILL / seconds },
        { ...c, id: newId("clip"), start: start + STILL, transitionIn: undefined },
    ];
    return [...clips.slice(0, i), ...parts.filter((p) => p.end - p.start > 0.02), ...clips.slice(i + 1)];
}
