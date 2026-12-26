import { BACKGROUND_PRESETS } from "../constants/backgroundPresets";
import { MOTION_PRESETS, type MotionPreset } from "../constants/motionPresets";
import type { EditorSettings } from "../types/editor";
import type { T } from "../ui/i18n";

const motion = (id: string): MotionPreset["settings"] => MOTION_PRESETS.find((p) => p.id === id)!.settings;
const background = (id: string) => ({ background: BACKGROUND_PRESETS.find((b) => b.id === id)!.value, customBackground: null });
const flat = { perspectiveTiltX: 0, perspectiveTiltY: 0 };

export const LOOKS: Array<{ id: string; name: (t: T) => string; settings: Partial<EditorSettings> }> = [
    { id: "clean", name: (t) => t("Sade", "Clean"), settings: { ...motion("screenstudio"), ...flat, ...background("ss-cosmic"), windowFrameStyle: "none", aspectRatio: 16 / 9, enableSpotlight: false, cursorHighlightHalo: false, padding: 40, borderRadius: 16, ambientGlow: 20, vignetteStrength: 0 } },
    { id: "launch", name: (t) => t("Tanıtım", "Promo"), settings: { ...motion("cinematic"), ...background("ss-cosmic"), windowFrameStyle: "browser", aspectRatio: 16 / 9, perspectiveTiltX: 4, perspectiveTiltY: -9, ambientGlow: 65, vignetteStrength: 25, padding: 56, borderRadius: 18 } },
    { id: "lesson", name: (t) => t("Ders", "Tutorial"), settings: { ...motion("smooth"), ...flat, enableSpotlight: true, spotlightOpacity: 55, spotlightRadius: 26, cursorHighlightHalo: true, enableClickRipple: true, enableKeystrokeHUD: true } },
    { id: "vertical", name: (t) => t("Dikey video", "Vertical"), settings: { ...motion("snappy"), ...flat, ...background("ss-sonoma"), aspectRatio: 9 / 16, padding: 24, enableSpotlight: false } },
    { id: "dark", name: (t) => t("Koyu", "Dark"), settings: { ...motion("studio"), ...flat, ...background("ss-noir"), windowFrameStyle: "none", vignetteStrength: 40, ambientGlow: 15, padding: 48 } },
];

export const MOTION_NAMES: Record<string, (t: T) => string> = {
    screenstudio: (t) => t("Akıcı", "Smooth"),
    smooth: (t) => t("Dengeli", "Balanced"),
    snappy: (t) => t("Çevik", "Snappy"),
    cinematic: (t) => t("Sinema", "Cinematic"),
    studio: (t) => t("Sakin", "Calm"),
};
