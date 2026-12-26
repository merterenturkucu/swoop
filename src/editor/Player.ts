import type { Library, Span } from "../project/library";
import { axisEnd, sourceAt, sourceEnd, type Source } from "../project/sources";
import type { Project, ProjectStore } from "../project/store";
import { isFreeze, layout, segmentAt, toOutput, toSource, totalDuration, type Segment } from "../project/timeline";
import { duckStretches, musicVolume, type Stretch } from "../project/music";
import { FrameSource } from "../export/frameSource";
import { loadBackground, loadCursors, loadLayers } from "../render/assets";
import { composeScene, heldPicture } from "../render/composeScene";
import { SceneRenderer } from "../render/SceneRenderer";
import type { EditorSettings } from "../types/editor";
import { layerRuns, layerSounds, layerSource, videoLayers } from "../project/layers";
import { buildReel, type Reel } from "./buildEngine";
import { LayerDeck, type PlacedLayer } from "./LayerDeck";

const MOTION_KEYS: Array<keyof EditorSettings> = [
    "smoothness", "panStrength", "zoomStrength", "zoomMultiplier", "zoomStartDelay",
    "cursorSmoothness", "cursorScale", "cursorTiltMultiplier", "idleTimeThreshold",
    // These decide how much room the camera has
    "aspectRatio", "padding", "canvasSize", "windowFrameStyle",
];

/**
 * Plays the edited video. Lives outside React: only the few parts that show the time listen to it,
 * and nothing is drawn while nothing changes.
 */
export class Player {
    reel: Reel;
    /** The videos of the project, the recording first. */
    sources: Source[];
    segments: Segment[] = [];
    time = 0;
    playing = false;
    loop = false;
    /** Preview speed while playing: 1 is normal, negative rewinds. Never changes the video itself. */
    rate = 1;
    renderer: SceneRenderer | null = null;

    private project: Project;
    private frameId = 0;
    private dirty = true;
    private motionDirty = false;
    private newPicture = false;
    private current: Segment;
    /** The file that is on screen. The others wait, paused. */
    private video: HTMLVideoElement;
    private watched = new Set<HTMLVideoElement>();
    /** Another file came on screen and has not shown its picture yet. */
    private stale = false;
    private primed = "";
    private clock = 0;
    private lastTick = 0;
    private seekTarget: number | null = null;
    private listeners = new Set<() => void>();
    /** Which picture of the recording the renderer holds for a transition, and which one it should. */
    private held: number | null = null;
    private mustUpload = false;
    private wanted: number | null = null;
    private stills = new Map<string, Promise<FrameSource>>();
    private fetching = false;
    private music = new Audio();
    private heard: Span[] | null = null;
    private listening = "";
    private duck: Stretch[] = [];
    private layers: PlacedLayer[] = [];
    private deck = new LayerDeck((id, video) => {
        this.renderer?.setLayer(id, video);
        this.invalidate();
    }, (id) => this.renderer?.dropLayer(id));
    private cleanUp: Array<() => void> = [];

    constructor(readonly library: Library, store: ProjectStore) {
        this.project = store.get();
        this.sources = library.sources(this.project.media);
        this.reel = buildReel(this.project, this.sources, library);
        this.segments = layout(this.project.clips);
        this.current = this.segments[0];
        this.video = library.video(this.source.id);
        for (const s of this.sources) this.watch(library.video(s.id));
        this.cleanUp.push(store.subscribe(() => this.update(store.get())));
        // A minimized window draws nothing, so cuts would be missed while the sound plays on.
        const onHidden = () => { if (document.hidden && this.playing) this.pause(); };
        document.addEventListener("visibilitychange", onHidden);
        this.cleanUp.push(() => document.removeEventListener("visibilitychange", onHidden));
        this.music.loop = true;
        this.placeLayers();
        this.applyAudio();
        this.moveVideo(this.current.clip.start);
        void loadLayers(this.project.callouts).then(this.invalidate);
    }

    /** Follows the pictures of a file. What a file does while it is not on screen is of no interest. */
    private watch(video: HTMLVideoElement) {
        if (this.watched.has(video)) return;
        this.watched.add(video);
        const onSeeked = () => {
            if (video !== this.video) return;
            this.stale = false;
            // Shown even if the pointer has moved on, so scrubbing and rewinding never look frozen.
            this.newPicture = true;
            this.invalidate();
            if (this.seekTarget !== null) {
                const target = this.seekTarget;
                this.seekTarget = null;
                video.currentTime = target;
                return;
            }
            if (this.rate < 0) return;
            this.clock = video.currentTime + this.source.start;
            this.lastTick = performance.now();
        };
        const onPicture = () => {
            if (video === this.video) {
                this.newPicture = true;
                this.invalidate();
            }
            handle = video.requestVideoFrameCallback(onPicture);
        };
        let handle = video.requestVideoFrameCallback(onPicture);
        video.addEventListener("seeked", onSeeked);
        this.cleanUp.push(() => {
            video.removeEventListener("seeked", onSeeked);
            video.cancelVideoFrameCallback(handle);
            video.pause();
        });
    }

    /** The video under the playhead. */
    get source(): Source {
        return sourceAt(this.sources, this.current.clip.start);
    }

    /** The end of the axis that clips, zooms and texts are placed on. */
    get duration() {
        return axisEnd(this.sources);
    }

    /** Where new items under the playhead have to end: they belong to the video there. */
    get sourceEnd() {
        return sourceEnd(this.source);
    }

    /** `on` is called whenever time, playback or the timeline layout changes. */
    subscribe = (on: () => void) => {
        this.listeners.add(on);
        return () => {
            this.listeners.delete(on);
        };
    };

    get total() {
        return totalDuration(this.segments);
    }

    /** Position in the recording that is on screen now. */
    get sourceTime() {
        return toSource(this.current, this.time);
    }

    async attach(canvas: HTMLCanvasElement) {
        this.renderer?.destroy();
        const renderer = new SceneRenderer(canvas);
        this.renderer = renderer;
        this.deck.refresh();
        this.newPicture = true;
        this.held = null;
        const { cursorStyle, customBackground } = this.project.settings;
        await Promise.all([loadCursors(renderer, cursorStyle), loadBackground(renderer, customBackground).catch(() => {})]);
        this.invalidate();
    }

    private update(next: Project) {
        const prev = this.project;
        this.project = next;
        const a = prev.settings;
        const b = next.settings;
        if (prev.media !== next.media) {
            this.sources = this.library.sources(next.media);
            for (const s of this.sources) this.watch(this.library.video(s.id));
            this.motionDirty = true;
        }
        if (prev.zoomBlocks !== next.zoomBlocks || prev.clips !== next.clips || MOTION_KEYS.some((k) => a[k] !== b[k])) this.motionDirty = true;
        if (this.renderer && a.cursorStyle !== b.cursorStyle) loadCursors(this.renderer, b.cursorStyle).then(this.invalidate);
        if (this.renderer && a.customBackground !== b.customBackground) loadBackground(this.renderer, b.customBackground).then(this.invalidate, this.invalidate);
        if (prev.callouts !== next.callouts) void loadLayers(next.callouts).then(this.invalidate);
        if (prev.clips !== next.clips) {
            const source = this.sourceTime;
            const id = this.current.clip.id;
            this.segments = layout(next.clips);
            // Stay on the same picture if it still exists.
            const same = this.segments.find((s) => s.clip.id === id && source >= s.clip.start && source <= s.clip.end)
                ?? this.segments.find((s) => source >= s.clip.start && source <= s.clip.end);
            if (same) {
                this.enter(same);
                this.time = toOutput(same, source);
                this.applyRate();
            } else this.seek(Math.min(this.time, this.total));
        }
        if (prev.callouts !== next.callouts || prev.clips !== next.clips || prev.media !== next.media) this.placeLayers();
        this.applyAudio();
        this.invalidate();
        this.notify();
    }

    private placeLayers() {
        this.layers = videoLayers(this.project.callouts).flatMap((item) => {
            const source = layerSource(this.sources, item.from);
            return source ? [{ item, source, runs: layerRuns(item, this.segments) }] : [];
        });
    }

    private applyAudio() {
        this.video.muted = this.project.settings.videoMuted;
        this.video.volume = Math.min(1, this.project.settings.videoVolume * (this.current.clip.volume ?? 1));
        const { music } = this.project;
        if (music?.duck && this.listening !== this.sources.map((s) => s.id).join()) void this.hear();
        this.duck = music?.duck && !this.project.settings.videoMuted ? duckStretches(this.heard, this.segments, layerSounds(this.project, this.sources, this.segments)) : [];
        if (music && this.music.src !== music.url) this.music.src = music.url;
        this.playMusic();
    }

    /** Where the videos have sound, or null when none has. Measured once, and only when someone needs to know. */
    async hear(): Promise<Span[] | null> {
        const { sources } = this;
        const names = sources.map((s) => s.id).join();
        const all = await Promise.all(sources.map(async (s) => (await this.library.sound(s))?.map((x) => ({ start: x.start + s.start, end: x.end + s.start })) ?? null));
        const heard = all.every((x) => x === null) ? null : all.flatMap((x) => x ?? []);
        if (this.listening !== names && sources === this.sources) {
            this.listening = names;
            this.heard = heard;
            this.applyAudio();
        }
        return heard;
    }

    private playMusic() {
        const { music } = this.project;
        const el = this.music;
        if (!music || !this.playing || this.rate !== 1) {
            if (!el.paused) el.pause();
            return;
        }
        el.volume = Math.max(0, Math.min(1, musicVolume(music, this.time, this.total, this.duck)));
        if (!Number.isFinite(el.duration)) { if (el.paused) el.play().catch(() => {}); return; }
        const at = (music.offset + this.time) % el.duration;
        if (Math.abs(el.currentTime - at) > 0.2 && !el.seeking) el.currentTime = at;
        if (el.paused) el.play().catch(() => {});
    }

    private notify() {
        for (const fn of this.listeners) fn();
    }

    invalidate = () => {
        this.dirty = true;
        if (!this.frameId) this.frameId = requestAnimationFrame(this.tick);
    };

    private moveVideo(source: number) {
        this.clock = source;
        const at = source - this.source.start;
        // While scrubbing, only the newest position matters.
        if (this.video.seeking) this.seekTarget = at;
        else this.video.currentTime = at;
    }

    /** Makes a clip the current one and puts its file on screen. */
    private enter(segment: Segment) {
        this.current = segment;
        const video = this.library.video(this.source.id);
        if (video !== this.video) {
            this.video.pause();
            this.video = video;
            this.seekTarget = null;
            this.stale = true;
        }
        this.primed = "";
        this.applyAudio();
    }

    /** Moves the next file to its first picture ahead of the cut, so that nothing stutters there. */
    private prime() {
        const next = this.segments[this.current.index + 1];
        if (!next || this.primed === next.clip.id) return;
        const source = sourceAt(this.sources, next.clip.start);
        const video = this.library.video(source.id);
        if (video === this.video || this.current.to - this.time > 2) return;
        this.primed = next.clip.id;
        video.currentTime = next.clip.start - source.start;
    }

    seek(time: number) {
        this.time = Math.max(0, Math.min(this.total, time));
        this.enter(segmentAt(this.segments, this.time)!);
        this.applyRate();
        this.moveVideo(toSource(this.current, this.time));
        this.invalidate();
        this.notify();
    }

    private applyRate() {
        this.video.playbackRate = Math.max(0.0625, Math.min(16, this.current.speed * Math.max(0, this.rate)));
        if (!this.playing || this.rate < 0) return;
        // A still does not play the recording at all.
        if (isFreeze(this.current.speed)) this.video.pause();
        else if (this.video.paused) this.video.play().catch(() => this.pause());
    }

    /** J and L: play that way, and faster with every further press. */
    shuttle(direction: 1 | -1) {
        const same = this.playing && Math.sign(this.rate) === direction;
        const rate = same ? direction * Math.min(8, Math.abs(this.rate) * 2) : direction;
        this.pause();
        this.play(rate);
    }

    play(rate = 1) {
        if (this.playing) return;
        this.rate = rate;
        if (rate < 0) {
            this.playing = true;
            this.lastTick = performance.now();
            this.invalidate();
            this.notify();
            return;
        }
        if (this.time >= this.total - 0.05) this.seek(0);
        this.playing = true;
        this.lastTick = performance.now();
        this.applyRate();
        this.invalidate();
        this.notify();
    }

    pause() {
        this.playing = false;
        this.video.pause();
        this.primed = "";
        this.playMusic();
        this.invalidate();
        this.notify();
    }

    toggle = () => (this.playing ? this.pause() : this.play());

    private advance(now: number) {
        const dt = Math.min(0.1, (now - this.lastTick) / 1000);
        this.lastTick = now;
        const { video } = this;
        if (this.rate < 0) {
            this.seek(this.time + dt * this.rate);
            if (this.time <= 0) this.pause();
            return;
        }
        if (video.seeking || video.readyState < 3) return;
        // The display clock runs evenly; the video clock moves in steps and only corrects it.
        this.clock += dt * this.current.speed * this.rate;
        const frozen = isFreeze(this.current.speed);
        const drift = frozen ? 0 : video.currentTime + this.source.start - this.clock;
        this.clock += Math.abs(drift) > 0.12 * Math.max(1, this.rate) ? drift : drift * 0.06;

        const { clip } = this.current;
        if (this.clock >= clip.end - 0.002 || (video.ended && !frozen)) {
            const next = this.segments[this.current.index + 1];
            if (next) {
                // What the clock ran past the cut counts in the speed of the clip that comes: in a still it would be half a second.
                this.clock = next.clip.start + (Math.max(0, this.clock - clip.end) / this.current.speed) * next.speed;
                this.enter(next);
                const held = heldPicture(this.segments, next, next.clip.start);
                if (held !== null && this.renderer) {
                    // What is on screen now is exactly the picture that the transition needs.
                    this.renderer.holdCurrent();
                    this.held = held;
                    this.newPicture = this.mustUpload = true;
                }
                this.applyRate();
                const now = this.video;
                if (now !== video && !now.seeking && now.readyState >= 2 && Math.abs(now.currentTime + this.source.start - next.clip.start) < 0.05) {
                    // The file was waiting at this very picture.
                    this.clock = next.clip.start;
                    this.stale = false;
                    this.newPicture = this.mustUpload = true;
                } else if (Math.abs(next.clip.start - clip.end) > 0.02) {
                    this.moveVideo(next.clip.start);
                    if (now.paused && !isFreeze(next.speed)) now.play().catch(() => {});
                }
            } else if (this.loop) {
                this.seek(0);
                if (this.video.paused) this.video.play().catch(() => {});
            } else {
                this.time = this.total;
                this.pause();
                return;
            }
        }
        this.time = Math.max(this.current.from, Math.min(this.current.to, toOutput(this.current, this.clock)));
        this.prime();
        this.dirty = true;
        this.notify();
    }

    private tick = (now: number) => {
        this.frameId = 0;
        if (this.playing) this.advance(now);
        if (this.motionDirty) {
            this.motionDirty = false;
            this.reel = buildReel(this.project, this.sources, this.library);
            this.notify();
        }
        const { videoMuted, videoVolume } = this.project.settings;
        this.deck.sync(this.layers, this.time, !this.playing || this.rate < 0 ? "still" : this.video.seeking || this.video.readyState < 3 ? "waiting" : "playing", this.rate, videoMuted ? 0 : videoVolume);
        const { renderer, video } = this;
        // After a cut the screen keeps its picture until the next one is there.
        const waiting = this.stale || (this.mustUpload && video.readyState < 2);
        if (this.dirty && renderer && video.videoWidth > 0 && !waiting) {
            this.dirty = false;
            if (this.newPicture && video.readyState >= 2) {
                renderer.updateVideoFrame(video);
                this.newPicture = this.mustUpload = false;
            }
            const params = composeScene(this.reel, this.project, this.segments, this.current, this.sourceTime);
            if (params.transition?.from) {
                const want = heldPicture(this.segments, this.current, this.sourceTime)!;
                if (this.held === null || Math.abs(this.held - want) > 0.02) {
                    params.transition = undefined;
                    this.fetchHeld(want);
                }
            }
            renderer.render(params);
        }
        if (this.playing) this.playMusic();
        // Seeking inside advance() may have asked for the next frame already.
        if (this.playing && !this.frameId) this.frameId = requestAnimationFrame(this.tick);
    };

    /** Gets the picture a transition needs when the playhead was put into the middle of it. */
    private fetchHeld(time: number) {
        this.wanted = time;
        if (this.fetching) return;
        this.fetching = true;
        const run = async () => {
            while (this.wanted !== null && this.wanted !== this.held && this.renderer) {
                const at = this.wanted;
                const { id, url, start } = sourceAt(this.sources, at);
                if (!this.stills.has(id)) this.stills.set(id, FrameSource.open(url));
                const file = await this.stills.get(id)!;
                file.seek(at - start);
                const picture = await file.at(at - start);
                if (!this.renderer) break;
                this.renderer.holdPicture(picture);
                this.held = at;
            }
        };
        run().catch((e) => console.warn("Transition picture:", e)).finally(() => {
            this.fetching = false;
            this.invalidate();
        });
    }

    destroy() {
        cancelAnimationFrame(this.frameId);
        this.frameId = -1;
        for (const fn of this.cleanUp) fn();
        this.listeners.clear();
        this.deck.destroy();
        this.renderer?.destroy();
        this.renderer = null;
        this.music.pause();
        this.music.removeAttribute("src");
        for (const file of this.stills.values()) void file.then((s) => s.close(), () => {});
    }
}
