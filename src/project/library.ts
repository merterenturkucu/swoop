import { invoke } from "../api";
import { clickEvents } from "../engine/clicks";
import type { ImportedVideo, RecordingMetadata } from "../types/editor";
import type { Source } from "./sources";

export async function openVideo(url: string): Promise<HTMLVideoElement> {
    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.preload = "auto";
    video.src = url;
    await new Promise<void>((resolve, reject) => {
        video.onloadeddata = () => resolve();
        video.onerror = () => reject(new Error(video.error?.message || "video"));
    });
    return video;
}

export interface Span { start: number; end: number }

/** The opened video files. Files stay open when an import is undone, so that redo can bring them back at once. */
export class Library {
    private open = new Map<string, { video: HTMLVideoElement; metadata: RecordingMetadata; clicks: ReturnType<typeof clickEvents>; sound?: Promise<Span[] | null> }>();
    private places: ImportedVideo[] = [];

    constructor(readonly main: Source, video: HTMLVideoElement) {
        this.keep(main, main.metadata, video);
    }

    keep(media: ImportedVideo, metadata: RecordingMetadata | null, video: HTMLVideoElement) {
        const m = metadata ?? { entries: [], start_time_ms: 0, resolution: [media.width, media.height] as [number, number], duration: media.duration };
        this.open.set(media.id, { video, metadata: m, clicks: clickEvents(m) });
        this.places.push(media);
    }

    has = (id: string) => this.open.has(id);
    video = (id: string) => this.open.get(id)!.video;
    clicks = (id: string) => this.open.get(id)!.clicks;

    /** Every place ever given away, also those of undone imports. */
    get taken(): ImportedVideo[] {
        return this.places;
    }

    /** The videos of a project, the recording first. */
    sources(media: ImportedVideo[] = []): Source[] {
        return [this.main, ...media.filter((m) => this.open.has(m.id)).map((m) => ({ ...m, metadata: this.open.get(m.id)!.metadata }))];
    }

    /** Where a video has sound, in seconds of its file. Measured once. */
    sound(s: Source): Promise<Span[] | null> {
        const item = this.open.get(s.id)!;
        return item.sound ??= s.hasAudio ? invoke<Span[] | null>("ai:sound", { videoPath: s.path, duration: s.duration }).catch(() => null) : Promise.resolve(null);
    }
}
