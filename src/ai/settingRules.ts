import type { EditorSettings } from "../types/editor";

type Rule = { min: number; max: number } | { options: ReadonlyArray<string | number> } | "boolean" | "color" | "background" | "text";

/** What an AI may change, with the limits the panels have. The order is the order they are listed in. */
export const SETTING_RULES: Partial<Record<keyof EditorSettings, [Rule, string]>> = {
    aspectRatio: [{ options: [16 / 9, 4 / 3, 1, 9 / 16] }, "shape of the finished video: 1.7778 (YouTube), 1.3333, 1, 0.5625 (Shorts, Reels)"],
    background: ["background", "\"#rrggbb\" or \"linear-gradient(135deg, #rrggbb 0%, #rrggbb 100%)\" with 2 to 6 colors"],
    backgroundBlur: [{ min: 0, max: 100 }, "blur of the background"],
    ambientGlow: [{ min: 0, max: 100 }, "light around the window"],
    vignetteStrength: [{ min: 0, max: 100 }, "darker corners"],
    colorLook: [{ options: ["none", "cinematic", "warm", "cool", "vivid", "faded", "noir"] }, "film look over the whole picture; cinematic is teal shadows and warm highlights"],
    lookStrength: [{ min: 0, max: 100 }, "how strong colorLook is"],
    exposure: [{ min: -100, max: 100 }, "darker or brighter, 0 is unchanged"],
    contrast: [{ min: -100, max: 100 }, "contrast, 0 is unchanged"],
    saturation: [{ min: -100, max: 100 }, "color strength, -100 is black and white"],
    temperature: [{ min: -100, max: 100 }, "colder or warmer"],
    filmGrain: [{ min: 0, max: 100 }, "film grain; 10 to 25 is subtle"],
    letterbox: [{ options: [0, 1.85, 2, 2.39] }, "black bars that make the picture this wide, 0 is none. They cover the top and bottom of a 16:9 video"],
    windowFrameStyle: [{ options: ["none", "windows", "macos", "macos-light", "browser"] }, "title bar around the recording"],
    browserUrl: ["text", "address shown when windowFrameStyle is browser"],
    canvasSize: [{ min: 50, max: 100 }, "size of the window in percent; 100 with padding 0 and borderRadius 0 fills the picture"],
    padding: [{ min: 0, max: 120 }, "space around the window"],
    borderRadius: [{ min: 0, max: 48 }, "round corners"],
    shadow: [{ min: 0, max: 100 }, "window shadow"],
    borderHighlight: [{ min: 0, max: 100 }, "bright window edge"],
    perspectiveTiltX: [{ min: -20, max: 20 }, "3D tilt forward and back, degrees"],
    perspectiveTiltY: [{ min: -20, max: 20 }, "3D tilt left and right, degrees"],
    smoothness: [{ min: 10, max: 99 }, "how calm the camera moves"],
    panStrength: [{ min: 0, max: 100 }, "how closely a zoomed camera follows the cursor"],
    zoomMultiplier: [{ min: 0.5, max: 3 }, "multiplies how far every zoom goes in; 1.5 leaves them as written, 1 makes them weaker"],
    zoomStrength: [{ min: 0, max: 100 }, "overall zoom strength; 25 leaves zooms as written"],
    zoomSharpenStrength: [{ min: 0, max: 100 }, "sharpening while zoomed; keep it at 60 or more"],
    motionBlurStrength: [{ min: 0, max: 100 }, "motion blur"],
    enableSpotlight: ["boolean", "dim everything but the cursor"],
    spotlightOpacity: [{ min: 10, max: 85 }, "how dark the spotlight dims"],
    spotlightRadius: [{ min: 10, max: 60 }, "size of the spotlight"],
    cursorStyle: [{ options: ["windows_normal", "windows_dark", "macos_normal"] }, "cursor look"],
    cursorScale: [{ min: 0.5, max: 2.5 }, "cursor size"],
    cursorSmoothness: [{ min: 0, max: 100 }, "smoothness of the cursor path"],
    cursorTiltMultiplier: [{ min: 0, max: 1.5 }, "cursor tilts while it moves"],
    idleTimeThreshold: [{ min: 0, max: 10 }, "hide a still cursor after this many seconds, 0 is never"],
    enableClickRipple: ["boolean", "ripple on every click"],
    clickRippleColor: ["color", "ripple color"],
    clickRippleSize: [{ min: 18, max: 70 }, "ripple size"],
    cursorHighlightHalo: ["boolean", "ring around the cursor"],
    cursorHighlightColor: ["color", "ring color"],
    enableKeystrokeHUD: ["boolean", "show pressed shortcuts"],
    keystrokeStyle: [{ options: ["windows-modern", "macos-glass", "minimal-pill"] }, "look of the shortcuts"],
    keystrokePosition: [{ options: ["bottom-left", "bottom-center", "top-center"] }, "place of the shortcuts"],
    keystrokeSize: [{ min: 12, max: 64 }, "size of the shortcuts"],
    keystrokeColor: ["color", "text color of the shortcuts"],
    keystrokeBackground: ["color", "fill color of the shortcuts"],
    keystrokeOpacity: [{ min: 0, max: 100 }, "fill opacity of the shortcuts"],
    videoVolume: [{ min: 0, max: 1 }, "volume of the recording"],
    videoMuted: ["boolean", "no sound at all"],
};

export const isColor = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
const GRADIENT = /^linear-gradient\(\s*\d{1,3}deg(\s*,\s*#[0-9a-f]{6}(\s+\d{1,3}%)?){2,6}\s*\)$/i;

export function describeRule(rule: Rule): string {
    if (typeof rule === "string") return rule;
    return "options" in rule ? rule.options.map((o) => (typeof o === "number" ? +o.toFixed(4) : o)).join(" | ") : `${rule.min}..${rule.max}`;
}

/** Returns only valid values; throws a message the AI can act on otherwise. */
export function checkSettings(input: unknown): Partial<EditorSettings> {
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length === 0) throw new Error("\"settings\" must be an object such as {\"padding\": 60}");
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input)) {
        const entry = SETTING_RULES[key as keyof EditorSettings];
        if (!entry) throw new Error(`There is no setting "${key}". Call "settings" to see the names.`);
        const [rule] = entry;
        let ok: unknown;
        if (rule === "boolean") ok = typeof value === "boolean" ? value : undefined;
        else if (rule === "color") ok = isColor(value) ? value.toLowerCase() : undefined;
        else if (rule === "text") ok = typeof value === "string" ? value.slice(0, 120) : undefined;
        else if (rule === "background") ok = isColor(value) || (typeof value === "string" && GRADIENT.test(value)) ? value : undefined;
        else if ("options" in rule) ok = rule.options.find((o) => o === value || (typeof o === "number" && typeof value === "number" && Math.abs(o - value) < 0.02));
        else ok = typeof value === "number" && value >= rule.min && value <= rule.max ? value : undefined;
        if (ok === undefined) throw new Error(`"${key}" must be ${describeRule(rule)}, not ${JSON.stringify(value)}`);
        out[key] = ok;
        if (key === "background") out.customBackground = null;
    }
    return out as Partial<EditorSettings>;
}
