import * as Mp4Muxer from "mp4-muxer";
import { invoke } from "../api";
import type { Reel } from "../editor/buildEngine";
import { layerRuns, layerSounds, layerSource, layerTime, runAt, videoLayers, type Run } from "../project/layers";
import { sourceAt, type Source } from "../project/sources";
import type { Project } from "../project/store";
import { DUCKED, duckStretches } from "../project/music";
import { layout, segmentAt, toSource, totalDuration } from "../project/timeline";
import { loadBackground, loadCursors, loadLayers } from "../render/assets";
import { composeScene, heldPicture } from "../render/composeScene";
import { SceneRenderer } from "../render/SceneRenderer";
import { getCanonicalStageDimensions } from "../render/stage";
import type { EditorSettings } from "../types/editor";
import { FrameSource } from "./frameSource";

export interface ExportJob {
    name: string;
    sources: Source[];
    /** Where the videos have sound, for music that steps back. */
    sound: Array<{ start: number; end: number }> | null;
    reel: Reel;
    project: Project;
    signal: AbortSignal;
    onStart: () => void;
    onProgress: (done: number, total: number) => void;
}

const QUALITY = { standard: 0.1, high: 0.17, ultra: 0.28 }; // bits per pixel

async function encoderConfig(width: number, height: number, s: EditorSettings): Promise<VideoEncoderConfig> {
    // High frame rates need fewer bits per frame because neighbouring frames are more alike.
    const rate = Math.min(s.exportFps, 60) + Math.max(0, s.exportFps - 60) * 0.4;
    const bitrate = Math.round(width * height * rate * QUALITY[s.exportQuality]);
    for (const hardwareAcceleration of ["prefer-hardware", "no-preference"] as const) {
        for (const codec of ["avc1.640033", "avc1.640034", "avc1.64003c", "avc1.4d0034"]) {
            const config: VideoEncoderConfig = { codec, width, height, bitrate, framerate: s.exportFps, hardwareAcceleration, latencyMode: "quality", avc: { format: "avc" } };
            if ((await VideoEncoder.isConfigSupported(config).catch(() => null))?.supported) return config;
        }
    }
    throw new Error(`This computer cannot encode ${width}×${height} at ${s.exportFps} fps`);
}

/** Returns the saved path, or null when the user closes the save dialog or cancels. */
export async function exportVideo(job: ExportJob): Promise<string | null> {
    const { reel, project, sources, signal } = job;
    const s = project.settings;
    const { width, height } = getCanonicalStageDimensions(s.aspectRatio, s.exportResolution);
    const segments = layout(project.clips);
    const total = Math.max(1, Math.round(totalDuration(segments) * s.exportFps));
    const config = await encoderConfig(width, height, s);

    if (!(await invoke<string | null>("export:begin", { name: job.name }))) return null;
    job.onStart();

    let failure: Error | null = null;
    const fail = (e: unknown) => { failure ??= e instanceof Error ? e : new Error(String(e)); };
    let writes: Promise<unknown> = Promise.resolve();
    const files = new Map<Source, FrameSource>();
    // Every layer reads its file by itself: the same video may play below it at another place.
    const layers = videoLayers(project.callouts).flatMap((item) => {
        const source = layerSource(sources, item.from);
        return source ? [{ id: item.id, source, runs: layerRuns(item, segments), file: null as FrameSource | null, run: undefined as Run | undefined, shown: null as VideoFrame | null }] : [];
    });
    let renderer: SceneRenderer | null = null;
    const muxer = new Mp4Muxer.Muxer({
        target: new Mp4Muxer.StreamTarget({
            chunked: true,
            onData: (data, position) => { writes = writes.then(() => invoke("export:write", { position, data })).catch(fail); },
        }),
        video: { codec: "avc", width, height, frameRate: s.exportFps },
        fastStart: false,
    });
    const encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: fail });

    try {
        encoder.configure(config);
        const canvas = new OffscreenCanvas(width, height);
        renderer = new SceneRenderer(canvas);
        await Promise.all([loadCursors(renderer, s.cursorStyle), loadBackground(renderer, s.customBackground), loadLayers(project.callouts)]);
        const fileAt = async (t: number) => {
            const source = sourceAt(sources, t);
            if (!files.has(source)) files.set(source, await FrameSource.open(source.url));
            return { file: files.get(source)!, at: t - source.start };
        };
        const pictureAt = async (t: number, jump: boolean) => {
            const { file, at } = await fileAt(t);
            if (jump) file.seek(at);
            return file.at(at);
        };

        let playing = -1;
        let shown: VideoFrame | null = null;
        for (let i = 0; i < total; i++) {
            if (failure) throw failure;
            if (signal.aborted) return null;
            const out = i / s.exportFps;
            const segment = segmentAt(segments, out)!;
            const time = toSource(segment, out);
            if (segment.index !== playing) {
                const held = heldPicture(segments, segment, time);
                if (held !== null) {
                    // Usually the picture that was just shown; after a very short clip it is one further on.
                    renderer.holdPicture(await pictureAt(held, true));
                    shown = null;
                }
                // Hardware decoders are few, so a file goes as soon as no later clip needs it.
                for (const [source, file] of files) {
                    if (segments.slice(segment.index).some((g) => sourceAt(sources, g.clip.start) === source)) continue;
                    file.close();
                    files.delete(source);
                }
            }
            const frame = await pictureAt(time, segment.index !== playing);
            playing = segment.index;
            if (frame !== shown) {
                renderer.updateVideoFrame(frame);
                shown = frame;
            }
            for (const layer of layers) {
                const run = runAt(layer.runs, out);
                if (!run) {
                    if (layer.file && !layer.runs.some((r) => r.from > out)) {
                        layer.file.close();
                        layer.file = null;
                        renderer.dropLayer(layer.id);
                    }
                    continue;
                }
                layer.file ??= await FrameSource.open(layer.source.url);
                const at = layerTime(run, out, layer.source) - layer.source.start;
                if (run !== layer.run) layer.file.seek(at);
                layer.run = run;
                const picture = await layer.file.at(at);
                if (picture === layer.shown) continue;
                layer.shown = picture;
                renderer.setLayer(layer.id, picture);
            }
            renderer.render(composeScene(reel, project, segments, segment, time));

            const picture = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / s.exportFps), duration: Math.round(1e6 / s.exportFps) });
            encoder.encode(picture, { keyFrame: i % (s.exportFps * 2) === 0 });
            picture.close();
            while (encoder.encodeQueueSize > 8 && !failure) {
                // The timeout covers an encoder that fails while we wait: it reports an error but never dequeues.
                await new Promise((resolve) => {
                    encoder.addEventListener("dequeue", resolve, { once: true });
                    setTimeout(resolve, 100);
                });
            }
            if (i % 10 === 0) job.onProgress(i, total);
        }
        await encoder.flush();
        muxer.finalize();
        await writes;
        if (failure) throw failure;
        const heard = layerSounds(project, sources, segments);
        return await invoke<string>("export:finish", {
            sources: sources.map(({ path, hasAudio }) => ({ path, hasAudio })),
            clips: segments.map(({ clip, speed }) => {
                const source = sourceAt(sources, clip.start);
                return { source: sources.indexOf(source), start: clip.start - source.start, end: clip.end - source.start, speed, volume: clip.volume ?? 1 };
            }),
            layers: heard.map((l) => ({ source: sources.indexOf(l.source), volume: l.volume, runs: l.runs.map((r) => ({ from: r.from, to: r.to, start: r.at - l.source.start, speed: r.speed })) })),
            volume: s.videoMuted ? 0 : s.videoVolume,
            music: project.music && { ...project.music, ducked: DUCKED, duck: project.music.duck && !s.videoMuted ? duckStretches(job.sound, segments, heard) : [] },
        });
    } finally {
        if (encoder.state !== "closed") encoder.close();
        for (const f of files.values()) f.close();
        for (const l of layers) l.file?.close();
        renderer?.destroy();
        // Harmless after a finished export: the job is already gone by then.
        await writes.catch(() => {});
        await invoke("export:cancel");
    }
}
