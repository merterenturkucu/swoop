import type { Music } from "../types/editor";
import type { Run } from "./layers";
import type { Segment } from "./timeline";

export interface Stretch { from: number; to: number }

/** Music goes down to this share of its volume under sound in the recording. */
export const DUCKED = 0.28;
const DOWN = 0.35;
const UP = 0.7;

/** Where the finished video has sound of its own. Short gaps are bridged, so the music does not pump. */
export function duckStretches(sound: Array<{ start: number; end: number }> | null, segments: Segment[], layers: Array<{ runs: Run[] }> = []): Stretch[] {
    const all = segments.flatMap(({ clip, from, speed }) => (speed < 0.1 || clip.volume === 0 ? [] : (sound ?? [])
        .map((s) => ({ from: from + (Math.max(s.start, clip.start) - clip.start) / speed, to: from + (Math.min(s.end, clip.end) - clip.start) / speed }))
        .filter((s) => s.to - s.from > 0.05)));
    for (const r of layers.flatMap((l) => l.runs)) for (const s of sound ?? []) {
        const [from, to] = [Math.max(r.from, r.from + (s.start - r.at) / r.speed), Math.min(r.to, r.from + (s.end - r.at) / r.speed)];
        if (to - from > 0.05) all.push({ from, to });
    }
    all.sort((a, b) => a.from - b.from);
    const out: Stretch[] = [];
    for (const s of all) {
        const last = out[out.length - 1];
        if (last && s.from - last.to < 1.5) last.to = Math.max(last.to, s.to);
        else out.push({ ...s });
    }
    return out;
}

const unit = (v: number) => Math.max(0, Math.min(1, v));

/** Volume of the music at a moment of the finished video. electron/exporter.js writes the same formula for FFmpeg. */
export function musicVolume(m: Music, t: number, total: number, duck: Stretch[]): number {
    const fade = Math.min(m.fadeIn > 0 ? unit(t / m.fadeIn) : 1, m.fadeOut > 0 ? unit((total - t) / m.fadeOut) : 1);
    const down = m.duck ? unit(duck.reduce((sum, s) => sum + unit((t - s.from + DOWN) / DOWN) * unit((s.to + UP - t) / UP), 0)) : 0;
    return m.volume * fade * (1 - (1 - DUCKED) * down);
}
