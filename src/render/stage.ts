import type { CameraFrame } from "../engine/cameraSolver";
import type { EditorSettings, ImportFit, WindowFrameStyle } from "../types/editor";

/**
 * Returns the canonical export/preview stage dimensions for a given aspect ratio and resolution tier.
 */
export function getCanonicalStageDimensions(
    aspectRatio: number,
    resolution: "1080p" | "1440p" | "4k" = "1080p"
): { width: number; height: number } {
    const scale = resolution === "4k" ? 2.0 : resolution === "1440p" ? 4 / 3 : 1.0;
    let baseW = 1920;
    let baseH = 1080;

    if (Math.abs(aspectRatio - 9 / 16) < 0.05) {
        baseW = 1080;
        baseH = 1920;
    } else if (Math.abs(aspectRatio - 1) < 0.05) {
        baseW = 1080;
        baseH = 1080;
    } else if (Math.abs(aspectRatio - 4 / 3) < 0.05) {
        baseW = 1440;
        baseH = 1080;
    }

    // Ensure even dimensions for H.264 YUV420 encoding
    const w = Math.round((baseW * scale) / 2) * 2;
    const h = Math.round((baseH * scale) / 2) * 2;
    return { width: w, height: h };
}

/**
 * Calculates exact window position and size matching preview DOM flexbox behavior 1:1.
 */
export function calculateWindowGeometry(
    stageWidth: number,
    stageHeight: number,
    padding: number,
    canvasSize: number,
    videoAspect: number
): { winX: number; winY: number; winW: number; winH: number } {
    const isPortraitStage = stageHeight > stageWidth * 1.15;
    const isLandscapeVideo = videoAspect > 1.05;

    if (isPortraitStage && isLandscapeVideo) {
        // Portrait stage (e.g. 9:16 Shorts/Reels) displaying a landscape screen recording:
        // Fit cleanly across full 9:16 stage width at canvasSize <= 90, allowing oversized crop above 90.
        const effPadX = Math.min(padding * 0.15, 10);
        const availW = Math.max(20, stageWidth - effPadX * 2);
        const availH = Math.max(20, stageHeight - padding * 2);
        const clampedSize = Math.max(50, Math.min(100, canvasSize));
        const scale =
            clampedSize <= 90
                ? 0.80 + ((clampedSize - 50) / 40) * 0.20
                : 1.0 + ((clampedSize - 90) / 10) * 0.22;

        let winW = availW * scale;
        let winH = winW / videoAspect;
        if (winH > availH) {
            winH = availH;
            winW = winH * videoAspect;
        }

        const winX = (stageWidth - winW) / 2;
        const winY = (stageHeight - winH) / 2;
        return { winX, winY, winW, winH };
    }

    const availW = Math.max(20, stageWidth - padding * 2);
    const availH = Math.max(20, stageHeight - padding * 2);
    const scaleFactor = Math.max(0.1, Math.min(1.0, canvasSize / 100));

    let winW = availW * scaleFactor;
    let winH = winW / videoAspect;

    if (winH > availH) {
        winH = availH;
        winW = winH * videoAspect;
        if (winW > availW) {
            winW = availW;
            winH = winW / videoAspect;
        }
    }

    const winX = (stageWidth - winW) / 2;
    const winY = (stageHeight - winH) / 2;

    return { winX, winY, winW, winH };
}

/** Footage without a window has none of its decoration either. */
export const shotSettings = (s: EditorSettings, fit: ImportFit): EditorSettings =>
    fit === "frame" ? s : { ...s, padding: 0, canvasSize: 100, windowFrameStyle: "none", borderRadius: 0, shadow: 0, borderHighlight: 0, ambientGlow: 0 };

/** Where a video stands on the stage. `s` comes from shotSettings. */
export function placeWindow(stageWidth: number, stageHeight: number, s: EditorSettings, aspect: number, fit: ImportFit) {
    if (fit === "frame") return calculateWindowGeometry(stageWidth, stageHeight, s.padding, s.canvasSize, aspect);
    const wide = aspect > stageWidth / stageHeight;
    const winW = wide === (fit === "fit") ? stageWidth : stageHeight * aspect;
    const winH = winW / aspect;
    return { winX: (stageWidth - winW) / 2, winY: (stageHeight - winH) / 2, winW, winH };
}

export interface WindowLayout {
    /** Size factor for the title bar, cursor and other window details. */
    scale: number;
    headerHeight: number;
    outerY: number;
    outerHeight: number;
    /** Top of the recording itself, below the title bar. */
    clientY: number;
}

/** Puts the title bar above the recording, so the recording is never squashed. */
export function windowLayout(win: { y: number; width: number; height: number }, style: WindowFrameStyle = "none"): WindowLayout {
    const scale = Math.max(0.58, Math.min(1.15, win.width / 1440));
    const headerHeight = { none: 0, windows: 34, macos: 36, "macos-light": 36, browser: 44 }[style] * scale;
    const outerY = headerHeight > 0 ? Math.max(4, win.y - headerHeight / 2) : win.y;
    return { scale, headerHeight, outerY, outerHeight: win.height + headerHeight, clientY: outerY + headerHeight };
}

/** The same layout as the camera solver wants it: in percent of the recording. */
export function cameraFrame(stageWidth: number, stageHeight: number, win: { winY: number; winW: number; winH: number }, style: WindowFrameStyle): CameraFrame {
    const l = windowLayout({ y: win.winY, width: win.winW, height: win.winH }, style);
    const margin = 24 * l.scale;
    return {
        viewW: (stageWidth / win.winW) * 100,
        viewH: (stageHeight / win.winH) * 100,
        boundsW: ((win.winW + margin * 2) / win.winW) * 100,
        boundsH: ((l.outerHeight + margin * 2) / win.winH) * 100,
        offsetY: ((l.clientY + win.winH / 2 - stageHeight / 2) / win.winH) * 100,
    };
}
