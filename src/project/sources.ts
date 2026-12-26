import type { Clip, ImportedVideo, RecordingMetadata } from "../types/editor";
import { newId } from "./store";

/**
 * All videos of a project share one time axis, the "recording seconds" that clips, zooms, texts and
 * effects are stored in. The recording begins at 0; every imported video has a fixed place behind it.
 * Only what touches the files themselves converts to the time inside a file.
 */
export interface Source extends ImportedVideo {
    metadata: RecordingMetadata;
}

type Place = Pick<ImportedVideo, "start" | "duration">;

export const sourceEnd = (s: Place) => s.start + s.duration;
/** The end of the axis. */
export const axisEnd = (sources: Place[]) => Math.max(...sources.map(sourceEnd));

/** The video that a moment belongs to. Between two of them, the earlier one. */
export function sourceAt<S extends Place>(sources: S[], t: number): S {
    let found = sources[0];
    for (const s of sources) if (s.start <= t + 0.001 && s.start >= found.start) found = s;
    return found;
}

/** Where the next import goes. The gap keeps two files from ever looking like one continuous take. */
export const nextStart = (sources: Place[]) => Math.ceil((axisEnd(sources) + 5) / 10) * 10;

/** One uncut clip for every video. */
export const wholeClips = (sources: Place[]): Clip[] => sources.map((s) => ({ id: newId("clip"), start: s.start, end: sourceEnd(s), speed: 1 }));

/** The axis without the empty stretches between videos, for showing it as one strip. */
export function packed(sources: Place[]) {
    const before = (s: Place) => sources.filter((o) => o.start < s.start).reduce((sum, o) => sum + o.duration, 0);
    return {
        length: sources.reduce((sum, s) => sum + s.duration, 0),
        to: (t: number) => { const s = sourceAt(sources, t); return before(s) + Math.min(s.duration, t - s.start); },
        from: (p: number) => { const s = [...sources].sort((a, b) => b.start - a.start).find((o) => p >= before(o)) ?? sources[0]; return s.start + p - before(s); },
    };
}
