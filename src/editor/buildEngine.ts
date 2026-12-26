import { MotionEngine } from "../engine";
import type { Library } from "../project/library";
import { sourceAt, sourceEnd, type Source } from "../project/sources";
import type { Project } from "../project/store";
import { cameraFrame, getCanonicalStageDimensions, placeWindow, shotSettings } from "../render/stage";
import type { ImportFit } from "../types/editor";

/** Everything the camera and cursor do in one video, in seconds of its file. */
export interface Shot {
    engine: MotionEngine;
    start: number;
    aspect: number;
    fit: ImportFit;
}

/** Finds the shot for a moment of the axis. */
export interface Reel {
    at(t: number): Shot;
}

/** Works out every camera and cursor movement of a project, for each video on its own. */
export function buildReel(project: Project, sources: Source[], library: Library): Reel {
    const { width, height } = getCanonicalStageDimensions(project.settings.aspectRatio);
    const shots = sources.map((source) => {
        const s = shotSettings(project.settings, source.fit);
        const aspect = source.width / Math.max(1, source.height);
        const end = sourceEnd(source);
        const local = <I extends { start: number; end: number }>(items: I[]) => items.filter((i) => i.end > source.start && i.start < end).map((i) => ({ ...i, start: Math.max(0, i.start - source.start), end: Math.min(source.duration, i.end - source.start) }));
        return {
            start: source.start, aspect, fit: source.fit, duration: source.duration,
            engine: new MotionEngine({
                frame: cameraFrame(width, height, placeWindow(width, height, s, aspect, source.fit), s.windowFrameStyle),
                clips: local(project.clips), metadata: source.metadata, duration: source.duration, zoomBlocks: local(project.zoomBlocks), clickEvents: library.clicks(source.id),
                smoothness: s.smoothness, panStrength: s.panStrength, zoomStrength: s.zoomStrength, zoomMultiplier: s.zoomMultiplier,
                zoomStartDelay: s.zoomStartDelay, cursorSmoothness: s.cursorSmoothness, cursorScale: s.cursorScale,
                cursorTiltMultiplier: s.cursorTiltMultiplier, hideAfterIdleSeconds: s.idleTimeThreshold,
            }),
        };
    });
    return { at: (t) => sourceAt(shots, t) };
}
