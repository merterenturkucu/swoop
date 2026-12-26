import { memo, useEffect, useState } from "react";
import type { Clip } from "../types/editor";
import type { Source } from "../project/sources";

const HEIGHT = 56;
const MOST = 48;

interface Strip {
    url: string;
    /** Seconds between two pictures. */
    step: number;
    count: number;
    /** Width of one picture on screen when it is HEIGHT high. */
    width: number;
}

const strips = new Map<string, Promise<Strip | null>>();

/** Reads small pictures across a file, once per file, with a video element of its own so that playback is left alone. */
function makeStrip(url: string, duration: number): Promise<Strip | null> {
    let strip = strips.get(url);
    if (!strip) {
        strip = (async () => {
            const video = document.createElement("video");
            video.muted = true;
            video.preload = "auto";
            video.crossOrigin = "anonymous";
            const when = (event: string) => new Promise<void>((resolve, reject) => {
                const late = setTimeout(() => reject(new Error(event)), 8000);
                video.addEventListener(event, () => { clearTimeout(late); resolve(); }, { once: true });
                video.addEventListener("error", () => { clearTimeout(late); reject(new Error("video")); }, { once: true });
            });
            try {
                const ready = when("loadeddata");
                video.src = url;
                await ready;
                const count = Math.max(1, Math.min(MOST, Math.ceil(duration / 0.5)));
                const step = duration / count;
                const width = Math.round((HEIGHT * video.videoWidth) / video.videoHeight);
                const canvas = document.createElement("canvas");
                canvas.width = width * count;
                canvas.height = HEIGHT;
                const draw = canvas.getContext("2d")!;
                draw.imageSmoothingQuality = "high";
                for (let i = 0; i < count; i++) {
                    // "seeked" can come before the new picture does, so the picture itself is waited for.
                    const picture = new Promise<void>((resolve) => video.requestVideoFrameCallback(() => resolve()));
                    const there = when("seeked");
                    video.currentTime = Math.min(duration - 0.05, (i + 0.5) * step);
                    await there;
                    await Promise.race([picture, new Promise((resolve) => setTimeout(resolve, 500))]);
                    draw.drawImage(video, i * width, 0, width, HEIGHT);
                }
                const picture = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
                return picture && { url: URL.createObjectURL(picture), step, count, width };
            } catch {
                return null; // the clip stays plain
            } finally {
                video.removeAttribute("src");
                video.load();
            }
        })();
        strips.set(url, strip);
    }
    return strip;
}

/** The pictures of a clip, each from the second it stands at. */
export const Filmstrip = memo(function Filmstrip({ source, clip, width }: { source: Source; clip: Clip; width: number }) {
    const [strip, setStrip] = useState<Strip | null>(null);
    useEffect(() => {
        let here = true;
        void makeStrip(source.url, source.duration).then((s) => { if (here) setStrip(s); });
        return () => { here = false; };
    }, [source.url, source.duration]);
    if (!strip) return null;
    const tiles = Math.min(400, Math.ceil(width / strip.width));
    const seconds = (clip.end - clip.start) / Math.max(1, width);
    return (
        <div className="film" aria-hidden="true">
            {Array.from({ length: tiles }, (_, i) => {
                const at = clip.start - source.start + (i + 0.5) * strip.width * seconds;
                const picture = Math.max(0, Math.min(strip.count - 1, Math.floor(at / strip.step)));
                return <i key={i} style={{ width: strip.width, backgroundImage: `url(${strip.url})`, backgroundPositionX: -picture * strip.width }} />;
            })}
        </div>
    );
});
