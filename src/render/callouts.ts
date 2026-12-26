import type { CalloutAnimation, CalloutStyle, CalloutType, KeyEase, PoseKey, SaaSCallout } from "../types/editor";

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const BASE: CalloutStyle = {
    font: "Segoe UI Variable Display", size: 24, weight: 700, italic: false, align: "left", lineHeight: 1.25, maxWidth: 90,
    color: "#ffffff", subColor: "#d4d4e0",
    background: "#101018", backgroundOpacity: 92, borderColor: "#3f3f4a", borderWidth: 1.5, radius: 16, padding: 14, shadow: 50, glow: 0, opacity: 100,
};

/** How each kind looks until someone changes it. */
export const CALLOUT_DEFAULTS: Record<CalloutType, CalloutStyle> = {
    "headline": { ...BASE, size: 36, weight: 800, align: "center", borderColor: "accent", borderWidth: 2, radius: 20, glow: 45 },
    "lower-third": { ...BASE, size: 26 },
    "badge": { ...BASE, size: 22, weight: 600, borderColor: "accent", radius: 40, padding: 10 },
    "step-counter": { ...BASE, size: 22, radius: 40, padding: 9 },
    "terminal-card": { ...BASE, font: "Cascadia Mono", size: 18, color: "#38bdf8", subColor: "#94a3b8", background: "#0b0d14", backgroundOpacity: 94, radius: 12, padding: 14 },
    "highlight-box": { ...BASE, size: 18, background: "accent", backgroundOpacity: 6, borderColor: "accent", borderWidth: 3.5, radius: 12, padding: 6, shadow: 0, glow: 45 },
    "privacy-blur": BASE,
    "title": { ...BASE, size: 84, weight: 700, align: "center", lineHeight: 1.1, backgroundOpacity: 0, borderWidth: 0, shadow: 40, padding: 0 },
    "image": { ...BASE, backgroundOpacity: 0, borderWidth: 0, radius: 0, padding: 0, shadow: 0 },
    "video": { ...BASE, backgroundOpacity: 0, borderWidth: 0, borderColor: "#ffffff", radius: 16, padding: 0, shadow: 40 },
    "shape": { ...BASE, background: "accent", backgroundOpacity: 100, borderColor: "accent", borderWidth: 0, radius: 12, padding: 0, shadow: 0 },
};

export const DEFAULT_ENTER: CalloutAnimation = { type: "slide-up", duration: 0.4 };
export const DEFAULT_EXIT: CalloutAnimation = { type: "fade", duration: 0.35 };

export const calloutStyle = (c: Pick<SaaSCallout, "type" | "style">): CalloutStyle => ({ ...CALLOUT_DEFAULTS[c.type], ...c.style });

export interface CalloutPose {
    alpha: number;
    dx: number;
    dy: number;
    scale: number;
    blur: number;
    /** Share of the characters shown, for typing. */
    typed: number;
}

type Property = "x" | "y" | "scale" | "rotation" | "opacity";
const EASES: Record<KeyEase, (k: number) => number> = {
    smooth: (k) => k * k * (3 - 2 * k), linear: (k) => k, in: (k) => k * k * k, out: (k) => 1 - (1 - k) ** 3, hold: () => 0,
};

/** The value of one property at a moment, or `own` when no key names it. */
export function keyed(keys: PoseKey[] | undefined, property: Property, elapsed: number, own: number): number {
    let before: PoseKey | undefined;
    let after: PoseKey | undefined;
    for (const k of keys ?? []) {
        if (k[property] === undefined) continue;
        if (k.at <= elapsed) { if (!before || k.at >= before.at) before = k; } else if (!after || k.at < after.at) after = k;
    }
    if (!before || !after) return (before ?? after)?.[property] ?? own;
    const k = EASES[before.ease ?? "smooth"]((elapsed - before.at) / (after.at - before.at));
    return before[property]! + (after[property]! - before[property]!) * k;
}

/** Changes the key at `at`, or adds one. */
export function withKey(keys: PoseKey[] | undefined, at: number, patch: Partial<PoseKey>): PoseKey[] {
    const near = keys?.find((k) => Math.abs(k.at - at) < 0.04);
    return [...(keys ?? []).filter((k) => k !== near), { ...near, at: near?.at ?? +at.toFixed(3), ...patch }].sort((a, b) => a.at - b.at);
}

/** The item as its keys place it at this moment. */
export function itemAt(c: SaaSCallout, elapsed: number): SaaSCallout & { scale: number } {
    if (!c.keys?.length) return { ...c, scale: 1 };
    const { keys } = c;
    const opacity = keyed(keys, "opacity", elapsed, calloutStyle(c).opacity);
    return {
        ...c, keys: undefined, x: keyed(keys, "x", elapsed, c.x), y: keyed(keys, "y", elapsed, c.y),
        rotation: keyed(keys, "rotation", elapsed, c.rotation ?? 0), scale: keyed(keys, "scale", elapsed, 1), style: { ...c.style, opacity },
    };
}

const outCubic = (k: number) => 1 - (1 - k) ** 3;
const outBack = (k: number) => 1 + 2.2 * (k - 1) ** 3 + 1.2 * (k - 1) ** 2;

/** Where a text is in its appearing or disappearing `elapsed` seconds after its start. */
/** `elapsed` and `length` are seconds of the finished video, so fades look the same at every speed. */
export function calloutPose(c: SaaSCallout, elapsed: number, length = Math.max(0.05, c.end - c.start)): CalloutPose {
    const pose: CalloutPose = { alpha: 1, dx: 0, dy: 0, scale: 1, blur: 0, typed: 1 };
    const enter = c.enter ?? DEFAULT_ENTER;
    const exit = c.exit ?? DEFAULT_EXIT;
    const inTime = enter.type === "none" ? 0 : enter.duration;
    const outTime = exit.type === "none" ? 0 : exit.duration;
    // A short text shares its time between both, so they never fight.
    const fit = Math.min(1, length / Math.max(0.001, inTime + outTime));
    if (elapsed < inTime * fit) apply(pose, enter.type, elapsed / (inTime * fit), 1);
    else if (length - elapsed < outTime * fit) apply(pose, exit.type, Math.max(0, length - elapsed) / (outTime * fit), -1);
    return pose;
}

function apply(pose: CalloutPose, type: CalloutAnimation["type"], raw: number, direction: 1 | -1) {
    const k = outCubic(raw);
    const away = (1 - k) * 60 * direction;
    pose.alpha = type === "typewriter" ? Math.min(1, raw * 8) : k;
    if (type === "slide-up") pose.dy = away;
    else if (type === "slide-down") pose.dy = -away;
    else if (type === "slide-left") pose.dx = away;
    else if (type === "slide-right") pose.dx = -away;
    else if (type === "zoom") pose.scale = 0.7 + 0.3 * k;
    else if (type === "pop") {
        pose.scale = Math.max(0, 0.5 + 0.5 * outBack(raw));
        pose.alpha = Math.min(1, raw * 3);
    } else if (type === "blur") pose.blur = (1 - k) * 18;
    else if (type === "typewriter") pose.typed = raw;
}

export function rgba(hex: string, opacity: number): string {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Math.max(0, Math.min(1, opacity))})`;
}

function wrap(ctx: Ctx, text: string, width: number): string[] {
    return text.split("\n").flatMap((line) => {
        const out: string[] = [];
        let row = "";
        for (const word of line.split(" ")) {
            const next = row ? `${row} ${word}` : word;
            if (row && ctx.measureText(next).width > width) {
                out.push(row);
                row = word;
            } else row = next;
        }
        return [...out, row];
    });
}

export interface CalloutSpace {
    width: number;
    height: number;
    /** Turns a position on the recording (percent) into a position in the picture. */
    image: (url: string) => HTMLImageElement | null;
    /** The picture a video layer shows now. */
    video: (id: string) => OffscreenCanvas | null;
    onRecording: (x: number, y: number) => [number, number];
}

export function drawCallout(ctx: Ctx, c: SaaSCallout & { scale: number }, moving: CalloutPose, space: CalloutSpace): void {
    const pose = { ...moving, scale: moving.scale * Math.max(0, c.scale), turn: ((c.rotation ?? 0) * Math.PI) / 180 };
    const s = calloutStyle(c);
    if (pose.alpha <= 0.004 || s.opacity <= 0) return;
    const accent = c.accentColor || "#7257ff";
    const paint = (color: string) => (color === "accent" ? accent : color);
    const font = (size: number, weight = s.weight) => `${s.italic ? "italic " : ""}${weight} ${size}px "${s.font}", "Segoe UI Variable Display", "Segoe UI", sans-serif`;
    const typed = (lines: string[]) => {
        let left = pose.typed >= 1 ? Infinity : Math.floor(lines.join("").length * pose.typed);
        return lines.map((l) => {
            const part = l.slice(0, Math.max(0, left));
            left -= l.length;
            return part;
        });
    };
    const box = (x: number, y: number, w: number, h: number, radius: number) => {
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, Math.max(0, Math.min(radius, w / 2, h / 2)));
    };
    // Without a box, shadow and glow belong to the letters.
    const bare = c.type !== "highlight-box" && s.backgroundOpacity === 0 && s.borderWidth === 0;
    /** Shadow, glow, fill and border, each only if it is wanted. */
    const panel = (x: number, y: number, w: number, h: number) => {
        if (bare) return;
        const fill = rgba(paint(s.background), s.backgroundOpacity / 100);
        const layers: Array<[string, number, number]> = [];
        if (s.shadow > 0) layers.push([`rgba(0, 0, 0, ${s.shadow / 90})`, 8 + s.shadow * 0.4, 2 + s.shadow * 0.12]);
        if (s.glow > 0) layers.push([rgba(accent, 0.35 + s.glow / 150), 6 + s.glow * 0.7, 0]);
        for (const [color, blur, y0] of layers) {
            // Drawn outside the box only, so the shadow does not darken a see-through background.
            ctx.save();
            ctx.beginPath();
            ctx.rect(x - 400, y - 400, w + 800, h + 800);
            ctx.roundRect(x, y, w, h, Math.max(0, Math.min(s.radius, w / 2, h / 2)));
            ctx.clip("evenodd");
            const m = ctx.getTransform(); // canvas shadows ignore the transform
            ctx.shadowColor = color;
            ctx.shadowBlur = blur * m.a;
            ctx.shadowOffsetY = y0 * m.a;
            box(x, y, w, h, s.radius);
            ctx.fillStyle = "#000";
            ctx.fill();
            ctx.restore();
        }
        box(x, y, w, h, s.radius);
        ctx.fillStyle = fill;
        ctx.fill();
        if (s.borderWidth > 0) {
            ctx.lineWidth = s.borderWidth;
            ctx.strokeStyle = paint(s.borderColor);
            ctx.stroke();
        }
    };

    ctx.save();
    ctx.globalAlpha = pose.alpha * (s.opacity / 100);
    ctx.textBaseline = "middle";
    if (pose.blur > 0.2) ctx.filter = `blur(${pose.blur * ctx.getTransform().a}px)`;

    if (c.type === "highlight-box") {
        const [x0, y0] = space.onRecording(c.x, c.y);
        const [x1, y1] = space.onRecording(c.x + (c.width ?? 24), c.y + (c.height ?? 16));
        const w = x1 - x0;
        const h = y1 - y0;
        place(ctx, pose, x0 + w / 2, y0 + h / 2);
        panel(-w / 2, -h / 2, w, h);
        if (c.title.trim()) {
            ctx.font = font(s.size);
            const tagW = ctx.measureText(c.title).width + s.padding * 4;
            const tagH = s.size * s.lineHeight + s.padding * 1.4;
            const top = y0 - tagH - 8 < 8 ? h / 2 + 8 : -h / 2 - tagH - 8;
            box(-w / 2, top, tagW, tagH, 8);
            ctx.fillStyle = accent;
            ctx.fill();
            ctx.fillStyle = paint(s.color);
            ctx.textAlign = "left";
            ctx.fillText(typed([c.title])[0], -w / 2 + s.padding * 2, top + tagH / 2 + 1);
        }
        ctx.restore();
        return;
    }

    if (c.type === "image" || c.type === "video" || c.type === "shape") {
        const picture = c.type === "video" ? space.video(c.id) : c.type === "image" && c.src ? space.image(c.src) : null;
        const [pw, ph] = !picture ? [1, 1] : "naturalWidth" in picture ? [picture.naturalWidth, picture.naturalHeight] : [picture.width, picture.height];
        const w = ((c.width ?? 24) / 100) * space.width;
        const h = picture && (c.type === "image" || !c.height) ? (w * ph) / pw : ((c.height ?? 14) / 100) * space.height;
        if (c.type !== "shape" && !picture) return ctx.restore();
        place(ctx, pose, (c.x / 100) * space.width, (c.y / 100) * space.height);
        if (!picture && (c.shape === "line" || c.shape === "arrow")) {
            const thick = Math.max(2, s.borderWidth || 8);
            const head = c.shape === "arrow" ? thick * 3.2 : 0;
            ctx.strokeStyle = ctx.fillStyle = paint(s.background);
            ctx.lineWidth = thick;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(-w / 2, 0);
            ctx.lineTo(w / 2 - head, 0);
            ctx.stroke();
            if (head) {
                ctx.beginPath();
                ctx.moveTo(w / 2, 0);
                ctx.lineTo(w / 2 - head * 1.25, -head * 0.75);
                ctx.lineTo(w / 2 - head * 1.25, head * 0.75);
                ctx.fill();
            }
        } else if (picture) {
            const k = ctx.getTransform();
            const lit = s.shadow > 0 || s.glow > 0;
            if (lit) {
                ctx.shadowColor = s.glow > 0 ? rgba(accent, 0.4 + s.glow / 170) : `rgba(0, 0, 0, ${s.shadow / 120})`;
                ctx.shadowBlur = (s.glow > 0 ? 6 + s.glow * 0.7 : 8 + s.shadow * 0.4) * Math.hypot(k.a, k.b);
            }
            const outline = () => {
                if (c.type !== "video" || c.shape !== "ellipse") return box(-w / 2, -h / 2, w, h, s.radius);
                ctx.beginPath();
                ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
            };
            // A box of another shape shows the middle of the picture and crops the rest.
            const cut = Math.min(pw / w, ph / h);
            const [sw, sh] = [w * cut, h * cut];
            ctx.imageSmoothingQuality = "high";
            const draw = () => {
                if (c.flip) ctx.scale(-1, 1);
                ctx.drawImage(picture, (pw - sw) / 2, (ph - sh) / 2, sw, sh, -w / 2, -h / 2, w, h);
                if (c.flip) ctx.scale(-1, 1);
            };
            if (s.radius > 0 || c.shape === "ellipse") {
                outline();
                if (lit) { ctx.fillStyle = "#000"; ctx.fill(); ctx.shadowColor = "transparent"; }
                ctx.save();
                ctx.clip();
                draw();
                ctx.restore();
            } else draw();
            if (s.borderWidth > 0) {
                ctx.shadowColor = "transparent";
                outline();
                ctx.lineWidth = s.borderWidth;
                ctx.strokeStyle = paint(s.borderColor);
                ctx.stroke();
            }
        } else if (c.shape === "ellipse") {
            ctx.beginPath();
            ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
            ctx.fillStyle = rgba(paint(s.background), s.backgroundOpacity / 100);
            ctx.fill();
            if (s.borderWidth > 0) { ctx.lineWidth = s.borderWidth; ctx.strokeStyle = paint(s.borderColor); ctx.stroke(); }
        } else panel(-w / 2, -h / 2, w, h);
        return ctx.restore();
    }

    const terminal = c.type === "terminal-card";
    const padX = s.padding * (terminal ? 1.3 : 1.8);
    const header = terminal ? 28 : 0;
    const subSize = Math.max(8, s.size * 0.6);
    const circle = s.size * 1.6;
    const lead = c.type === "badge" ? s.size * 0.95 : c.type === "step-counter" ? circle + s.size * 0.5 : c.type === "lower-third" ? 21 : terminal ? s.size * 1.15 : 0;
    const room = Math.max(60, Math.min(space.width - 48, (space.width * s.maxWidth) / 100) - padX * 2 - lead);

    ctx.font = font(s.size);
    const title = wrap(ctx, c.title, room);
    let textW = Math.max(...title.map((l) => ctx.measureText(l).width));
    const subtitle = c.subtitle && !terminal ? c.subtitle : "";
    ctx.font = font(subSize, 500);
    const sub = subtitle ? wrap(ctx, subtitle, room) : [];
    for (const l of sub) textW = Math.max(textW, ctx.measureText(l).width);

    const row = s.size * s.lineHeight;
    const subRow = subSize * s.lineHeight * 1.1;
    const textH = title.length * row + sub.length * subRow;
    let w = textW + lead + padX * 2;
    let h = Math.max(textH, c.type === "step-counter" ? circle : 0) + s.padding * 2 + header;
    if (terminal) {
        w = Math.max(w, ((c.width ?? 0) / 100) * space.width);
        h = Math.max(h, ((c.height ?? 0) / 100) * space.height);
    }

    // A plain title may leave the picture, for example to slide through it.
    const middle = (at: number, size: number, whole: number) => (c.type === "title" ? at : size + 32 > whole ? whole / 2 : Math.max(size / 2 + 16, Math.min(whole - size / 2 - 16, at)));
    place(ctx, pose, middle((c.x / 100) * space.width, w, space.width), middle((c.y / 100) * space.height, h, space.height));
    const x = -w / 2;
    const y = -h / 2;
    panel(x, y, w, h);

    const body = y + header + (h - header) / 2;
    ctx.fillStyle = accent;
    if (c.type === "badge") {
        ctx.beginPath();
        ctx.arc(x + padX + s.size * 0.25, body, s.size * 0.27, 0, 7);
        ctx.fill();
    } else if (c.type === "step-counter") {
        ctx.beginPath();
        ctx.arc(x + padX * 0.55 + circle / 2, body, circle / 2, 0, 7);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "center";
        ctx.font = font(s.size * 0.9, 800);
        ctx.fillText(String(c.stepNumber ?? 1), x + padX * 0.55 + circle / 2, body + 1);
    } else if (c.type === "lower-third") {
        box(x + padX - 10, y + s.padding, 5, h - s.padding * 2, 3);
        ctx.fill();
    } else if (terminal) {
        ["#ef4444", "#f59e0b", "#10b981"].forEach((color, i) => {
            ctx.beginPath();
            ctx.arc(x + 16 + i * 14, y + 14, 4.5, 0, 7);
            ctx.fillStyle = color;
            ctx.fill();
        });
        if (c.subtitle) {
            ctx.fillStyle = paint(s.subColor);
            ctx.textAlign = "center";
            ctx.font = font(12, 600);
            ctx.fillText(c.subtitle, 0, y + 14);
        }
    }

    const left = x + padX + lead - (c.type === "step-counter" ? padX * 0.45 : 0);
    const right = x + w - padX;
    const tx = s.align === "center" ? (left + right) / 2 : s.align === "right" ? right : left;
    ctx.textAlign = s.align;
    let line = body - textH / 2 + row / 2 + 1;
    if (terminal) {
        ctx.fillStyle = accent;
        ctx.textAlign = "left";
        ctx.font = font(s.size);
        ctx.fillText(">", x + padX, line);
        ctx.textAlign = s.align;
    }
    if (bare && (s.shadow > 0 || s.glow > 0)) {
        const k = ctx.getTransform().a; // canvas shadows ignore the transform
        ctx.shadowColor = s.glow > 0 ? rgba(accent, 0.5 + s.glow / 200) : `rgba(0, 0, 0, ${0.3 + s.shadow / 150})`;
        ctx.shadowBlur = (4 + (s.glow || s.shadow) * 0.25) * k;
        ctx.shadowOffsetY = s.glow > 0 ? 0 : s.shadow * 0.04 * k;
    }
    const shown = typed([...title, ...sub]);
    ctx.font = font(s.size);
    ctx.fillStyle = paint(s.color);
    for (let i = 0; i < title.length; i++, line += row) ctx.fillText(shown[i], tx, line);
    line += (subRow - row) / 2;
    ctx.font = font(subSize, 500);
    ctx.fillStyle = paint(s.subColor);
    for (let i = 0; i < sub.length; i++, line += subRow) ctx.fillText(shown[title.length + i], tx, line);
    ctx.restore();
}

function place(ctx: Ctx, pose: CalloutPose & { turn: number }, x: number, y: number) {
    ctx.translate(x + pose.dx, y + pose.dy);
    if (pose.turn) ctx.rotate(pose.turn);
    ctx.scale(pose.scale, pose.scale);
}
