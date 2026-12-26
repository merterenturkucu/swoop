/**
 * Color and CSS gradient parsing utilities for SceneRenderer
 */

export function hexToRgba(hex: string, alpha = 1.0): [number, number, number, number] {
    let clean = hex.replace("#", "").trim();
    if (clean.length === 3) {
        clean = clean.split("").map((c) => c + c).join("");
    }
    if (clean.length === 6) {
        const num = parseInt(clean, 16);
        return [
            ((num >> 16) & 255) / 255,
            ((num >> 8) & 255) / 255,
            (num & 255) / 255,
            alpha,
        ];
    }
    return [0.1, 0.1, 0.14, alpha];
}

export interface ParsedBackground {
    mode: "gradient" | "solid" | "image";
    /** RGB plus position, 0..1 each. A solid colour has one stop. */
    stops: Array<[number, number, number, number]>;
    angleRad: number;
}

/** Understands "#rrggbb" and "linear-gradient(<n>deg, #rrggbb <n>%, ...)". */
export function parseCssBackground(css: string, image: string | null): ParsedBackground {
    const colors = [...css.matchAll(/(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3})(?:\s+([\d.]+)%)?/g)].slice(0, 6);
    if (colors.length === 0) colors.push(...[..."#1c1c22".matchAll(/(#[0-9a-f]{6})()/g)]);
    const stops = colors.map(([, hex, pos], i): [number, number, number, number] => {
        const [r, g, b] = hexToRgba(hex);
        return [r, g, b, pos ? Number(pos) / 100 : i / Math.max(1, colors.length - 1)];
    });
    const angle = Number(/([\d.]+)deg/.exec(css)?.[1] ?? 180);
    return { mode: image ? "image" : stops.length > 1 ? "gradient" : "solid", stops, angleRad: (angle * Math.PI) / 180 };
}
