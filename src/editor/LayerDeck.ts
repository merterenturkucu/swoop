import { layerTime, runAt, type Run, type VideoLayer } from "../project/layers";
import type { Source } from "../project/sources";
import { isFreeze } from "../project/timeline";

export interface PlacedLayer { item: VideoLayer; source: Source; runs: Run[] }

interface Player {
    video: HTMLVideoElement;
    url: string;
    run: Run | null;
    /** Where the last seek went. */
    target: number;
    handle: number;
}

/** Files are opened this long before they are seen, and closed this long after. */
const AHEAD = 3;
const KEEP = 15;
/** What a jump takes while the main video runs on. */
const SEEK = 0.08;

/**
 * Plays the videos that lie on the main one in the preview. Each layer has a file of its own open, because the same
 * video may lie on itself or run twice. All of them follow the playhead; none decides about time.
 */
export class LayerDeck {
    private open = new Map<string, Player>();
    /** A second look at the same file that already waits where the layer jumps to next. */
    private ready = new Map<string, Player>();

    constructor(private show: (id: string, video: HTMLVideoElement) => void, private gone: (id: string) => void) {}

    sync(layers: PlacedLayer[], time: number, state: "playing" | "waiting" | "still", rate: number, volume: number) {
        for (const [id, p] of this.open) {
            const layer = layers.find((l) => l.item.id === id);
            if (!layer || layer.source.url !== p.url || !layer.runs.some((r) => time > r.from - KEEP && time < r.to + KEEP)) this.close(id);
        }
        for (const { item, source, runs } of layers) {
            const run = runAt(runs, time);
            // One that comes soon waits at its first picture.
            const next = run ? undefined : runs.find((r) => r.from > time && r.from - time < AHEAD);
            const shown = run ?? next;
            if (!shown) {
                this.open.get(item.id)?.video.pause();
                continue;
            }
            let p = this.open.get(item.id);
            if (!p) this.open.set(item.id, (p = this.start(item.id, source.url)));
            const waiting = this.ready.get(item.id);
            if (state !== "still" && waiting && waiting.run === shown && p.run !== shown) {
                p.video.pause();
                this.ready.set(item.id, p);
                this.open.set(item.id, (p = waiting));
                if (p.video.readyState >= 2) this.show(item.id, p.video);
            }
            // A jump of its own, as at a cut that it follows. Without one it simply runs on.
            const jump = run && state !== "still" && runs.find((r) => r.from > time && r.from - time < AHEAD);
            if (jump) {
                let other = this.ready.get(item.id);
                if (!other) this.ready.set(item.id, (other = this.start(item.id, source.url)));
                if (other.run !== jump) this.seek(other, layerTime(jump, jump.from, source) - source.start);
                if (!other.video.seeking) other.run = jump;
            }
            const { video } = p;
            const at = layerTime(shown, Math.max(time, shown.from), source) - source.start;
            const jumped = p.run !== shown;
            video.volume = Math.min(1, volume * (item.volume ?? 1));
            video.muted = video.volume === 0;
            if (state === "waiting" && run) {
                // The main video is being moved. Running on would only have to be taken back.
                video.pause();
                if (jumped) this.seek(p, at);
                p.run = shown;
                continue;
            }
            p.run = shown;
            if (!run || state !== "playing" || isFreeze(run.speed) || at >= source.duration - 0.05) {
                if (!video.paused) video.pause();
                this.seek(p, at);
                continue;
            }
            const speed = run.speed * rate;
            const behind = at - video.currentTime;
            if (!video.seeking && Math.abs(behind) > (jumped ? 0.05 : 0.25)) this.seek(p, Math.min(source.duration - 0.05, at + SEEK * speed));
            // Small differences are made up by running a little faster or slower, which nobody notices.
            const nudge = video.seeking || Math.abs(behind) < 0.015 ? 1 : 1 + Math.max(-0.12, Math.min(0.12, behind * 2));
            const wanted = Math.max(0.0625, Math.min(16, speed * nudge));
            if (Math.abs(video.playbackRate - wanted) > 0.004) video.playbackRate = wanted;
            if (video.paused) void video.play().catch(() => {});
        }
    }

    /** Hands out every picture again, for a new renderer. */
    refresh() {
        for (const [id, { video }] of this.open) if (video.readyState >= 2) this.show(id, video);
    }

    private seek(p: Player, at: number) {
        // While scrubbing only the newest position matters: the next call asks again.
        if (p.video.seeking || Math.abs(p.target - at) < 0.001 && Math.abs(p.video.currentTime - at) < 0.02) return;
        p.target = at;
        // A hair later, so that rounding never lands on the picture before.
        p.video.currentTime = at + 0.0005;
    }

    private start(id: string, url: string): Player {
        const video = document.createElement("video");
        video.crossOrigin = "anonymous";
        video.preload = "auto";
        video.src = url;
        const p: Player = { video, url, run: null, target: -1, handle: 0 };
        const onPicture = () => {
            if (this.open.get(id) === p) this.show(id, video);
            p.handle = video.requestVideoFrameCallback(onPicture);
        };
        p.handle = video.requestVideoFrameCallback(onPicture);
        video.addEventListener("seeked", () => { if (this.open.get(id) === p) this.show(id, video); });
        return p;
    }

    private close(id: string) {
        for (const p of [this.open.get(id), this.ready.get(id)]) {
            if (!p) continue;
            p.video.cancelVideoFrameCallback(p.handle);
            p.video.pause();
            p.video.removeAttribute("src");
            p.video.load();
        }
        this.open.delete(id);
        this.ready.delete(id);
        this.gone(id);
    }

    destroy() {
        for (const id of [...this.open.keys()]) this.close(id);
    }
}
