import type { EditorSettings } from "../types/editor";

export const DEFAULT_SETTINGS: EditorSettings = {
    smoothness: 86,
    panStrength: 75,
    zoomStrength: 24,
    zoomMultiplier: 1.6,
    motionBlurStrength: 35,
    zoomSharpenStrength: 80,
    zoomStartDelay: 0,
    idleTimeThreshold: 3.5,
    enableSpotlight: false,
    spotlightOpacity: 55,
    spotlightRadius: 26,
    cursorStyle: "windows_normal",
    cursorSmoothness: 80,
    cursorScale: 1.2,
    cursorTiltMultiplier: 0.4,
    enableClickRipple: true,
    clickRippleColor: "#7257ff",
    clickRippleSize: 38,
    cursorHighlightHalo: false,
    cursorHighlightColor: "#facc15",
    canvasSize: 90,
    aspectRatio: 16 / 9,
    padding: 40,
    borderRadius: 16,
    shadow: 50,
    background: "linear-gradient(135deg, #18052e 0%, #3a0ca3 45%, #7209b7 85%, #f72585 100%)",
    customBackground: null,
    windowFrameStyle: "none",
    browserUrl: "swoop.app",
    borderHighlight: 40,
    perspectiveTiltX: 0,
    perspectiveTiltY: 0,
    backgroundBlur: 0,
    vignetteStrength: 0,
    ambientGlow: 20,
    colorLook: "none",
    lookStrength: 70,
    exposure: 0,
    contrast: 0,
    saturation: 0,
    temperature: 0,
    filmGrain: 0,
    letterbox: 0,
    enableKeystrokeHUD: true,
    keystrokeStyle: "windows-modern",
    keystrokePosition: "bottom-center",
    keystrokeSize: 24,
    keystrokeColor: "#ffffff",
    keystrokeBackground: "#18181e",
    keystrokeOpacity: 94,
    keystrokeFadeIn: 0.2,
    keystrokeFadeOut: 0.35,
    videoVolume: 1,
    videoMuted: false,
    exportResolution: "1080p",
    exportFps: 60,
    exportQuality: "high",
};

/** Keeps only known keys whose type matches, so an old or hand-edited project cannot break the editor. */
export function sanitizeSettings(saved: Partial<EditorSettings> | undefined): Partial<EditorSettings> {
    const out: Record<string, unknown> = {};
    for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
        const value = (saved as Record<string, unknown> | undefined)?.[key];
        if (value === undefined) continue;
        if (typeof value === typeof fallback || (key === "customBackground" && typeof value === "string")) out[key] = value;
    }
    return out as Partial<EditorSettings>;
}
