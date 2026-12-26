import type { Reel } from "../editor/buildEngine";
import type { Project } from "../project/store";
import { toOutput, type Segment } from "../project/timeline";
import { hexToRgba, parseCssBackground } from "./colorUtils";
import { itemAt } from "./callouts";
import { activeEffect, effectAmount, effectValue } from "./effects";
import type { TransitionType } from "../types/editor";
import type { CursorKind, SceneRenderParams } from "./SceneRenderer";
import { getCanonicalStageDimensions, placeWindow, shotSettings } from "./stage";

/**
 * How long the shutter stays open at full strength, in seconds of finished video. The usual setting of
 * about 35% comes to 1/115 s, the classic half-open shutter at 60 pictures per second.
 */
const SHUTTER = 1 / 40;

const cursorKind = (type: string): CursorKind => (type === "text" || type === "ibeam" ? "text" : type === "pointer" ? "pointer" : "arrow");

/**
 * The one description of a frame. Preview and export both draw what this returns, in 1080p stage
 * units; the canvas size alone decides the resolution.
 */
export function composeScene(reel: Reel, project: Project, segments: Segment[], segment: Segment, time: number): SceneRenderParams {
    const at = toOutput(segment, time);
    const scene = sceneAt(reel, project, segments, segment, time);
    const s = project.settings;
    const change = transitionAt(segments, segment, at);
    return {
        ...scene,
        transition: change && {
            type: change.type,
            progress: change.progress,
            toBlack: change.toBlack,
            from: change.from && sceneAt(reel, project, segments, change.from, lastPicture(change.from)),
        },
        effects: (project.effects ?? []).filter((e) => e.type !== "perspective" && time >= e.start && time <= e.end)
            .map((e) => activeEffect(e, ...around(segments, segment, time, e), at)).filter((e) => e.amount > 0.001),
        grade: {
            look: s.colorLook, lookStrength: s.lookStrength / 100, exposure: s.exposure / 100, contrast: s.contrast / 100, saturation: s.saturation / 100,
            temperature: s.temperature / 100, grain: s.filmGrain / 100, letterbox: s.letterbox, seed: Math.floor(at * 24) % 997,
        },
    };
}

/** The moment of the recording a clip ends on. */
export const lastPicture = (segment: Segment) => Math.max(segment.clip.start, segment.clip.end - 0.01);

/** The picture of the recording that has to be held to draw this moment, or null outside of a transition. */
export function heldPicture(segments: Segment[], segment: Segment, time: number): number | null {
    const from = transitionAt(segments, segment, toOutput(segment, time))?.from;
    return from ? lastPicture(from) : null;
}

function sceneAt(reel: Reel, project: Project, segments: Segment[], segment: Segment, time: number): SceneRenderParams {
    const { engine, start, aspect, fit } = reel.at(time);
    const s = shotSettings(project.settings, fit);
    const hasCursor = engine.metadata.entries.length > 0;
    const { width, height } = getCanonicalStageDimensions(s.aspectRatio);
    const win = placeWindow(width, height, s, aspect, fit);
    const now = engine.sample(time - start);
    const half = (SHUTTER / 2) * (s.motionBlurStrength / 100) * segment.speed;
    // Centred on the picture, so blur never shifts anything, and never across a cut.
    const shutterAt = (t: number) => {
        const m = engine.sample(Math.max(segment.clip.start, Math.min(segment.clip.end, t)) - start);
        return { ...m.camera, cursorX: m.cursor.x, cursorY: m.cursor.y };
    };
    const bg = parseCssBackground(s.background, s.customBackground);
    const kind = cursorKind(now.cursor.cursorType);
    const key = project.keystrokes.filter((k) => time >= k.t && time <= k.t + k.duration).pop();
    // Fades are set in seconds of finished video, so on a sped-up clip they cover more of the recording.
    const speedAt = (t: number) => project.clips.find((c) => t >= c.start && t <= c.end)?.speed || 1;
    const active = project.callouts.filter((c) => time >= c.start && time <= c.end);

    const turned = (project.effects ?? []).filter((e) => e.type === "perspective" && time >= e.start && time <= e.end)
        .map((e) => ({ k: effectAmount(e, ...around(segments, segment, time, e)), x: effectValue(e, "tiltX"), y: effectValue(e, "tiltY") }));
    const tilt = (own: number, axis: "x" | "y") => Math.max(-50, Math.min(50, own + turned.reduce((sum, e) => sum + e[axis] * e.k, 0)));

    return {
        stageWidth: width,
        stageHeight: height,
        cameraCenterX: now.camera.cx,
        cameraCenterY: now.camera.cy,
        zoom: now.camera.zoom,
        shutter: half > 0 ? { open: shutterAt(time - half), close: shutterAt(time + half) } : undefined,
        windowRect: { x: win.winX, y: win.winY, width: win.winW, height: win.winH },
        borderRadius: s.borderRadius,
        shadowBlur: s.shadow,
        shadowOffsetY: s.shadow / 2,
        shadowOpacity: s.shadow > 0 ? 0.65 : 0,
        windowFrameStyle: s.windowFrameStyle,
        browserUrl: s.browserUrl,
        borderHighlight: s.borderHighlight,
        perspectiveTiltX: tilt(s.perspectiveTiltX, "x"),
        perspectiveTiltY: tilt(s.perspectiveTiltY, "y"),
        backgroundBlur: s.backgroundBlur,
        vignetteStrength: s.vignetteStrength,
        ambientGlow: s.ambientGlow,
        zoomEnhance: (s.zoomSharpenStrength ?? 60) / 100,
        bgMode: bg.mode,
        bgStops: bg.stops,
        bgAngleRad: bg.angleRad,
        cursor: !hasCursor ? null : {
            x: now.cursor.x,
            y: now.cursor.y,
            scale: now.cursor.scale,
            tiltDeg: kind === "text" ? 0 : now.cursor.tilt,
            opacity: now.cursor.opacity,
            cursorType: kind,
        },
        ripples: s.enableClickRipple
            ? now.ripples.map((r) => ({ x: r.x, y: r.y, radius: Math.max(3, r.progress * s.clickRippleSize), alpha: (1 - r.progress) * 0.85, isPercent: true }))
            : [],
        rippleColor: hexToRgba(s.clickRippleColor, 0.85),
        spotlight: s.enableSpotlight && hasCursor ? { active: true, radiusPct: s.spotlightRadius, dimOpacity: s.spotlightOpacity / 100 } : undefined,
        cursorHalo: s.cursorHighlightHalo && hasCursor ? { active: true, color: hexToRgba(s.cursorHighlightColor, 0.75), radiusPx: 28 } : undefined,
        privacyBoxes: active
            .filter((c) => c.type === "privacy-blur")
            .map((c) => itemAt(c, time - c.start))
            .map((c) => ({ x: c.x, y: c.y, width: c.width ?? 22, height: c.height ?? 10 })),
        keystrokeOverlay: {
            enabled: s.enableKeystrokeHUD,
            style: s.keystrokeStyle,
            position: s.keystrokePosition,
            size: s.keystrokeSize,
            color: s.keystrokeColor,
            background: s.keystrokeBackground,
            opacity: s.keystrokeOpacity / 100,
            active: key ? { keys: key.keys, alpha: Math.min(1, ramp(time - key.t, s.keystrokeFadeIn * speedAt(key.t)), ramp(key.t + key.duration - time, s.keystrokeFadeOut * speedAt(key.t + key.duration))) } : null,
        },
        callouts: active.filter((c) => c.type !== "privacy-blur").map((item) => ({
            item,
            elapsed: time - item.start,
            ...(([shown, left]) => ({ shown, left }))(around(segments, segment, time, item)),
        })),
    };
}

/** How long a stretch of the recording takes in these clips. */
const onScreen = (segments: Segment[], start: number, end: number) =>
    segments.reduce((sum, { clip, speed }) => sum + Math.max(0, Math.min(end, clip.end) - Math.max(start, clip.start)) / speed, 0);

/** Seconds of the finished video since an item began and until it ends. */
const around = (segments: Segment[], segment: Segment, time: number, item: { start: number; end: number }): [number, number] =>
    [onScreen(segments.slice(0, segment.index + 1), item.start, time), onScreen(segments.slice(segment.index), time, item.end)];

const ramp = (elapsed: number, duration: number) => (duration <= 0 ? 1 : elapsed / duration);

/**
 * A transition plays at the beginning of the clip that comes, over the last picture of the one before.
 * So clips keep their length, and nothing after a cut moves when a transition is added.
 */
function transitionAt(segments: Segment[], segment: Segment, at: number): { type: TransitionType; progress: number; from?: Segment; toBlack?: boolean } | undefined {
    const { clip, from, to, index } = segment;
    const before = segments[index - 1];
    const enter = clip.transitionIn ?? before?.clip.transitionOut;
    if (enter && enter.type !== "none") {
        const length = Math.min(enter.duration, (to - from) * 0.9);
        if (at < from + length) return { type: enter.type, progress: (at - from) / length, from: before };
    }
    const leave = index === segments.length - 1 ? clip.transitionOut : undefined;
    if (leave && leave.type !== "none") {
        const length = Math.min(leave.duration, (to - from) * 0.9);
        if (at > to - length) return { type: leave.type, progress: (at - to + length) / length, toBlack: true };
    }
    return undefined;
}
