import type { SaaSCallout } from "../types/editor";
import type { Stretch } from "./music";
import { sourceEnd, type Source } from "./sources";
import type { Project } from "./store";
import { isFreeze, type Segment } from "./timeline";

/** A video that lies on the picture. `from` is the second of the axis its picture begins at, so it also names the video. */
export type VideoLayer = SaaSCallout & { type: "video"; from: number };

export const videoLayers = (callouts: SaaSCallout[]) => callouts.filter((c): c is VideoLayer => c.type === "video" && c.from !== undefined);

type Place = Pick<Source, "start" | "duration">;

/** The video a layer shows, or undefined when its file is gone. */
export const layerSource = <S extends Place>(sources: S[], from: number): S | undefined => sources.find((s) => from >= s.start - 0.001 && from < sourceEnd(s));

/** One uninterrupted stretch of a layer: `from`..`to` in seconds of the finished video, `at` on the axis, playing at `speed`. */
export interface Run extends Stretch { at: number; speed: number }

type Timed = Pick<SaaSCallout, "start" | "end" | "from" | "speed" | "tied">;

/**
 * When a layer plays what. By itself it runs on evenly in the finished video, whatever is cut, held or sped up below it.
 * A tied one is cut, held and sped up together with the video below, as a camera has to be that filmed at the same time.
 */
export function layerRuns(item: Timed, segments: Segment[]): Run[] {
    const rate = item.speed ?? 1;
    const out: Run[] = [];
    let shown = 0;
    for (const { clip, from: begin, speed } of segments) {
        const a = Math.max(item.start, clip.start);
        const b = Math.min(item.end, clip.end);
        if (b - a < 1e-4) continue;
        const from = begin + (a - clip.start) / speed;
        const to = begin + (b - clip.start) / speed;
        const run = item.tied ? { from, to, at: item.from! + (a - item.start) * rate, speed: speed * rate } : { from, to, at: item.from! + shown * rate, speed: rate };
        shown += to - from;
        const last = out[out.length - 1];
        if (last && Math.abs(last.to - from) < 1e-4 && last.speed === run.speed && Math.abs(last.at + (last.to - last.from) * last.speed - run.at) < 1e-3) last.to = to;
        else out.push(run);
    }
    return out;
}

/** The stretch that plays at a moment of the finished video. */
export function runAt(runs: Run[], time: number): Run | undefined {
    let found: Run | undefined;
    for (const r of runs) if (time >= r.from - 1e-4 && time <= r.to + 1e-3) found = r;
    return found;
}

/** The second of the axis that a layer shows. After its end the last picture stays. */
export const layerTime = (run: Run, time: number, source: Place) => Math.max(source.start, Math.min(sourceEnd(source) - 0.03, run.at + Math.max(0, time - run.from) * run.speed));

/** Where layers are heard: their stretches without what lies past the end of the file. */
export function layerSounds<S extends Pick<Source, "start" | "duration" | "hasAudio">>(project: Pick<Project, "callouts">, sources: S[], segments: Segment[]): Array<{ source: S; volume: number; runs: Run[] }> {
    return videoLayers(project.callouts).flatMap((item) => {
        const source = layerSource(sources, item.from);
        const volume = item.volume ?? 1;
        if (!source?.hasAudio || volume <= 0) return [];
        const runs = layerRuns(item, segments).filter((r) => !isFreeze(r.speed)).map((r) => ({ ...r, to: Math.min(r.to, r.from + (sourceEnd(source) - r.at) / r.speed) })).filter((r) => r.to - r.from > 0.02);
        return runs.length ? [{ source, volume, runs }] : [];
    });
}

/** The latest end, in recording seconds, at which the layer still has pictures. */
export function lastEnd(item: Timed, segments: Segment[], source: Place): number {
    const left = (sourceEnd(source) - item.from!) / (item.speed ?? 1);
    if (item.tied) return item.start + left;
    let shown = 0;
    for (const { clip, speed } of segments) {
        const a = Math.max(item.start, clip.start);
        if (a >= clip.end) continue;
        const long = (clip.end - a) / speed;
        if (shown + long >= left - 1e-6) return a + (left - shown) * speed;
        shown += long;
    }
    return Infinity;
}

/** What a layer shows at `t`, a second of the recording inside or before it. Lets its beginning move without moving the pictures. */
export function layerFromAt(item: Timed, segments: Segment[], t: number): number {
    const [a, b] = [Math.min(t, item.start), Math.max(t, item.start)];
    const away = item.tied ? b - a : segments.reduce((sum, { clip, speed }) => sum + Math.max(0, Math.min(b, clip.end) - Math.max(a, clip.start)) / speed, 0);
    return item.from! + Math.sign(t - item.start) * away * (item.speed ?? 1);
}

/** The videos the main track is made of. One that only lies on top is not among them. */
export function lineSources<S extends Place & { id: string }>(project: Pick<Project, "clips" | "callouts">, sources: S[]): S[] {
    const layers = videoLayers(project.callouts);
    return sources.filter((s, i) => i === 0 || project.clips.some((c) => layerSource([s], c.start)) || !layers.some((l) => layerSource([s], l.from)));
}
