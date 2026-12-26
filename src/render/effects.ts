import type { EffectBlock, EffectType } from "../types/editor";

/** What can be set on an effect besides its strength. */
export const EFFECT_PARAMS = {
    size: { min: 0, max: 100, fallback: 40 },
    angle: { min: -180, max: 180, fallback: 0 },
    speed: { min: 0, max: 100, fallback: 50 },
    x: { min: 0, max: 100, fallback: 50 },
    y: { min: 0, max: 100, fallback: 50 },
    tiltX: { min: -45, max: 45, fallback: 0 },
    tiltY: { min: -45, max: 45, fallback: 0 },
} as const;
export type EffectParam = keyof typeof EFFECT_PARAMS;
export type EffectGroup = "camera" | "blur" | "noise" | "light" | "filter" | "warp";

interface EffectRule {
    /** Number in EFFECT_FRAG_SHADER; 0 is done by the scene itself. */
    kind: number;
    group: EffectGroup;
    params: EffectParam[];
    colors?: 1 | 2;
    /** Where the strength starts, and other values that differ from the usual ones. */
    start?: Partial<Record<EffectParam | "strength", number>>;
    color?: string;
    color2?: string;
    /** For the AI. */
    about: string;
}

/** Every effect. A new one needs a line here, a case in the shader and a name in EffectPanel. */
export const EFFECTS: Record<EffectType, EffectRule> = {
    "perspective": { kind: 0, group: "camera", params: ["tiltX", "tiltY"], start: { strength: 100, tiltX: 8, tiltY: -18 }, about: "turns the window in 3D by tiltX (forward and back) and tiltY (left and right) degrees" },
    "roll": { kind: 1, group: "camera", params: ["angle"], start: { strength: 100, angle: 5 }, about: "tilts the whole picture by angle, enlarged so no corner shows" },
    "shake": { kind: 2, group: "camera", params: ["size", "speed"], start: { strength: 40 }, about: "camera shake" },
    "blur": { kind: 3, group: "blur", params: ["size"], start: { strength: 100, size: 30 }, about: "soft blur of the whole picture" },
    "motion-blur": { kind: 4, group: "blur", params: ["size", "angle"], start: { strength: 100 }, about: "streaks along angle" },
    "radial-blur": { kind: 5, group: "blur", params: ["size", "x", "y"], start: { strength: 100 }, about: "streaks away from x,y" },
    "spin-blur": { kind: 6, group: "blur", params: ["size", "x", "y"], start: { strength: 100 }, about: "streaks around x,y" },
    "tilt-shift": { kind: 7, group: "blur", params: ["size", "y"], start: { strength: 80 }, about: "sharp band at height y, blurred above and below" },
    "focus": { kind: 8, group: "blur", params: ["size", "x", "y"], start: { strength: 80, size: 35 }, about: "sharp only around x,y within size, blurred elsewhere" },
    "static": { kind: 9, group: "noise", params: ["size"], start: { strength: 35, size: 10 }, about: "television noise" },
    "glitch": { kind: 10, group: "noise", params: ["size", "speed"], start: { strength: 60 }, about: "torn blocks and split colors, best under a second" },
    "rgb-split": { kind: 11, group: "noise", params: ["size", "angle"], start: { strength: 60, size: 20 }, about: "red and blue pulled apart along angle" },
    "vhs": { kind: 12, group: "noise", params: ["speed"], start: { strength: 65 }, about: "worn video tape" },
    "crt": { kind: 13, group: "noise", params: ["size"], start: { strength: 70, size: 30 }, about: "curved tube screen with scan lines" },
    "old-film": { kind: 14, group: "noise", params: ["speed"], start: { strength: 60 }, about: "scratches, dust and flicker" },
    "glow": { kind: 15, group: "light", params: ["size"], start: { strength: 50 }, about: "bright parts shine" },
    "light-leak": { kind: 16, group: "light", params: ["angle", "speed"], colors: 1, start: { strength: 50 }, color: "#ff7a2f", about: "warm light drifting over the picture" },
    "flash": { kind: 17, group: "light", params: [], colors: 1, start: { strength: 90 }, color: "#ffffff", about: "one flash that dies away over the block" },
    "vignette": { kind: 18, group: "light", params: ["size", "x", "y"], start: { strength: 60, size: 55 }, about: "darkness closing in around x,y" },
    "black-white": { kind: 19, group: "filter", params: [], start: { strength: 100 }, about: "no color" },
    "sepia": { kind: 20, group: "filter", params: [], start: { strength: 80 }, about: "old brown photograph" },
    "duotone": { kind: 21, group: "filter", params: [], colors: 2, start: { strength: 100 }, color: "#1b0f4f", color2: "#ffd1a8", about: "shadows in color, highlights in color2" },
    "tint": { kind: 22, group: "filter", params: [], colors: 1, start: { strength: 35 }, color: "#7257ff", about: "one color laid over everything" },
    "invert": { kind: 23, group: "filter", params: [], start: { strength: 100 }, about: "negative" },
    "posterize": { kind: 24, group: "filter", params: ["size"], start: { strength: 100 }, about: "few flat colors" },
    "halftone": { kind: 25, group: "filter", params: ["size", "angle"], start: { strength: 100, size: 20, angle: 30 }, about: "printed dots" },
    "outline": { kind: 26, group: "filter", params: [], colors: 1, start: { strength: 100 }, color: "#8be9ff", about: "glowing edges on dark" },
    "sharpen": { kind: 27, group: "filter", params: [], start: { strength: 40 }, about: "crisper detail" },
    "pixelate": { kind: 28, group: "filter", params: ["size"], start: { strength: 100, size: 25 }, about: "large square pixels" },
    "lens": { kind: 29, group: "warp", params: ["size", "x", "y"], start: { strength: 50, size: 100 }, about: "bulge like a wide lens around x,y" },
    "wave": { kind: 30, group: "warp", params: ["size", "speed", "angle"], start: { strength: 40 }, about: "rippling water" },
    "mirror": { kind: 31, group: "warp", params: ["angle"], start: { strength: 100 }, about: "one half mirrored onto the other" },
    "kaleidoscope": { kind: 32, group: "warp", params: ["size", "angle", "speed"], start: { strength: 100, speed: 20 }, about: "repeating wedges" },
};
export const EFFECT_TYPES = Object.keys(EFFECTS) as EffectType[];

/** The value of a parameter, set or not. */
export const effectValue = (e: EffectBlock, key: EffectParam): number => e[key] ?? EFFECTS[e.type].start?.[key] ?? EFFECT_PARAMS[key].fallback;

export const newEffect = (type: EffectType): Omit<EffectBlock, "id" | "start" | "end"> => ({ type, strength: EFFECTS[type].start?.strength ?? 60, fadeIn: type === "flash" ? 0 : 0.3, fadeOut: type === "flash" ? 0 : 0.3 });

/** An effect at one moment, ready for the shader. */
export interface ActiveEffect {
    kind: number;
    amount: number; // 0..1, with its fades
    size: number;   // 0..1
    angle: number;  // radians
    speed: number;  // 0..1
    x: number;
    y: number;
    color: string;
    color2: string;
    time: number;     // seconds of the finished video
    progress: number; // 0..1 through the block
}

const smooth = (k: number) => { const c = Math.max(0, Math.min(1, k)); return c * c * (3 - 2 * c); };

/** `shown` and `left` are seconds of the finished video since the start and until the end of the block. */
export function effectAmount(e: EffectBlock, shown: number, left: number): number {
    // Fades that are longer than the block share it.
    const fit = Math.min(1, (shown + left) / Math.max(0.001, e.fadeIn + e.fadeOut));
    return (e.strength / 100) * (e.fadeIn > 0 ? smooth(shown / (e.fadeIn * fit)) : 1) * (e.fadeOut > 0 ? smooth(left / (e.fadeOut * fit)) : 1);
}

export function activeEffect(e: EffectBlock, shown: number, left: number, time: number): ActiveEffect {
    const rule = EFFECTS[e.type];
    return {
        kind: rule.kind, amount: effectAmount(e, shown, left), size: effectValue(e, "size") / 100, angle: (effectValue(e, "angle") * Math.PI) / 180, speed: effectValue(e, "speed") / 100,
        x: effectValue(e, "x") / 100, y: effectValue(e, "y") / 100, color: e.color ?? rule.color ?? "#ffffff", color2: e.color2 ?? rule.color2 ?? "#ffffff",
        time, progress: shown / Math.max(0.001, shown + left),
    };
}
