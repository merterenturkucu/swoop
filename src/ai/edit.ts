import { CALLOUT_DEFAULTS, DEFAULT_ENTER, DEFAULT_EXIT, withKey } from "../render/callouts";
import type { MediaFile } from "../api";
import { EFFECT_PARAMS, EFFECT_TYPES, EFFECTS, effectValue, newEffect, type EffectParam } from "../render/effects";
import { lastEnd, layerSource, lineSources } from "../project/layers";
import { sourceAt, sourceEnd, type Source } from "../project/sources";
import { newId, type Project } from "../project/store";
import { freezeAt, isFreeze, layout, toOutput, totalDuration } from "../project/timeline";
import type { CalloutAnimationType, CalloutStyle, CalloutType, Clip, EffectBlock, KeyEase, SaaSCallout, ShapeKind, TransitionType, ZoomBlock, ZoomTrackingMode } from "../types/editor";
import type { Activity, Change, Span } from "./activity";
import { getCanonicalStageDimensions, placeWindow, shotSettings } from "../render/stage";
import type { Trim } from "./tempo";
import { zoomFactor } from "../engine/cameraSolver";
import { checkSettings, isColor } from "./settingRules";

/** One flat shape for every operation: three companies' models have to fill it in. */
export interface Op {
    op: string;
    id?: string;
    start?: number;
    end?: number;
    speed?: number;
    scale?: number;
    mode?: string;
    x?: number;
    y?: number;
    type?: string;
    title?: string;
    subtitle?: string;
    step?: number;
    width?: number;
    height?: number;
    color?: string;
    style?: Record<string, unknown>;
    enter?: string;
    enter_seconds?: number;
    exit?: string;
    exit_seconds?: number;
    transition?: string;
    seconds?: number;
    keys?: string;
    what?: string;
    settings?: Record<string, unknown>;
    effect?: string;
    strength?: number;
    size?: number;
    angle?: number;
    tilt_x?: number;
    tilt_y?: number;
    color2?: string;
    layout?: string;
    scale_to?: number;
    file?: string;
    shape?: string;
    rotation?: number;
    property?: string;
    time?: number;
    value?: number;
    ease?: string;
    to?: number;
    volume?: number;
    offset?: number;
    fade_in?: number;
    fade_out?: number;
    duck?: boolean;
    from?: number;
    tied?: boolean;
    flip?: boolean;
}

export const ZOOM_MODES: ZoomTrackingMode[] = ["auto", "follow", "fixed", "y-scroll"];
export const TEXT_TYPES = Object.keys(CALLOUT_DEFAULTS) as CalloutType[];
export const ANIMATIONS: CalloutAnimationType[] = ["none", "fade", "slide-up", "slide-down", "slide-left", "slide-right", "zoom", "pop", "blur", "typewriter"];
export const TRANSITIONS: TransitionType[] = ["none", "crossfade", "whip", "slide-left", "slide-right", "zoom-blur", "blur", "wipe-left", "wipe-right", "circle", "dip-black", "dip-white"];
export const SHAPES: ShapeKind[] = ["rectangle", "ellipse", "line", "arrow"];
export const EASES: KeyEase[] = ["smooth", "linear", "in", "out", "hold"];
export const PROPERTIES = ["x", "y", "scale", "rotation", "opacity"] as const;
const PROPERTY_RANGE: Record<(typeof PROPERTIES)[number], [number, number]> = { x: [-50, 150], y: [-50, 150], scale: [0, 10], rotation: [-3600, 3600], opacity: [0, 100] };
export const OPS = ["tighten", "cut", "restore", "speed", "volume", "layout", "freeze", "move", "transition", "add_zoom", "auto_zoom", "add_text", "animate", "add_effect", "music", "add_key", "update", "remove", "clear", "settings"] as const;
export const CLEAR = ["zooms", "texts", "keys", "cuts", "transitions", "animation", "effects", "music"] as const;

const STYLE_RANGES: Partial<Record<keyof CalloutStyle, [number, number]>> = {
    size: [8, 160], weight: [100, 900], lineHeight: [0.8, 2.5], maxWidth: [10, 100], backgroundOpacity: [0, 100], borderWidth: [0, 20],
    radius: [0, 100], padding: [0, 80], shadow: [0, 100], glow: [0, 100], opacity: [0, 100],
};

const round = (v: number) => +v.toFixed(3);

function number(op: Op, key: keyof Op, min: number, max: number, fallback?: number): number {
    const v = op[key] ?? fallback;
    if (v === undefined) throw new Error(`"${key}" is missing`);
    if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`"${key}" must be a number`);
    if (v < min || v > max) throw new Error(`"${key}" must be between ${+min.toFixed(2)} and ${+max.toFixed(2)}, not ${v}`);
    return round(v);
}

function choice<V extends string>(op: Op, key: keyof Op, options: readonly V[], fallback?: V): V {
    const v = op[key] ?? fallback;
    if (!options.includes(v as V)) throw new Error(`"${key}" must be one of ${options.join(", ")}`);
    return v as V;
}

function range(op: Op, duration: number, shortest = 0.05): Span {
    const start = number(op, "start", 0, duration);
    const end = Math.min(duration, number(op, "end", 0, duration + 0.5));
    if (end - start < shortest) throw new Error(`"end" must be at least ${shortest} s after "start"`);
    return { start, end };
}

function style(input: Record<string, unknown>): Partial<CalloutStyle> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input)) {
        const limits = STYLE_RANGES[key as keyof CalloutStyle];
        const fail = (want: string): never => { throw new Error(`style.${key} must be ${want}`); };
        if (limits) out[key] = typeof value === "number" && value >= limits[0] && value <= limits[1] ? value : fail(`${limits[0]}..${limits[1]}`);
        else if (key === "font") out[key] = typeof value === "string" && /^[\p{L}\p{N} _-]{1,60}$/u.test(value) ? value : fail("a font name");
        else if (key === "italic") out[key] = typeof value === "boolean" ? value : fail("true or false");
        else if (key === "align") out[key] = ["left", "center", "right"].includes(value as string) ? value : fail("left, center or right");
        else if (["color", "subColor", "background", "borderColor"].includes(key)) out[key] = value === "accent" || isColor(value) ? value : fail("#rrggbb or \"accent\"");
        else throw new Error(`There is no style "${key}"`);
    }
    return out as Partial<CalloutStyle>;
}

/** Only files that lie next to the recording, named as "project" lists them. */
function file(op: Op, files: MediaFile[], kind: MediaFile["kind"]): MediaFile {
    const all = files.filter((f) => f.kind === kind);
    const found = all.find((f) => f.name.toLowerCase() === op.file?.trim().toLowerCase());
    if (!found) throw new Error(all.length ? `"file" must be one of ${all.map((f) => f.name).join(", ")}` : `There is no ${kind} file next to the recording. The user has to add one first`);
    return found;
}

/** The fields of a text that `op` names; the same for a new and an existing one. */
function textFields(op: Op, files: MediaFile[], type?: CalloutType): Partial<SaaSCallout> {
    const out: Partial<SaaSCallout> = {};
    if (type === "video") {
        if (op.speed !== undefined) out.speed = number(op, "speed", 0.25, 4);
        if (op.volume !== undefined) out.volume = number(op, "volume", 0, 1);
        if (op.tied !== undefined) out.tied = op.tied === true;
        if (op.flip !== undefined) out.flip = op.flip === true;
        if (op.shape !== undefined) choice(op, "shape", ["rectangle", "ellipse"] as const);
    }
    if (op.file !== undefined) out.src = file(op, files, "image").url;
    if (op.shape !== undefined) out.shape = choice(op, "shape", SHAPES);
    if (op.rotation !== undefined) out.rotation = number(op, "rotation", -360, 360);
    if (op.title !== undefined) out.title = String(op.title).slice(0, 400);
    if (op.subtitle !== undefined) out.subtitle = String(op.subtitle).slice(0, 400);
    if (op.step !== undefined) out.stepNumber = number(op, "step", 0, 999);
    if (op.x !== undefined) out.x = number(op, "x", 0, 100);
    if (op.y !== undefined) out.y = number(op, "y", 0, 100);
    if (op.width !== undefined) out.width = number(op, "width", 1, 100);
    if (op.height !== undefined) out.height = number(op, "height", 1, 100);
    if (op.color !== undefined) {
        if (!isColor(op.color)) throw new Error("\"color\" must be #rrggbb");
        out.accentColor = op.color;
    }
    if (op.enter !== undefined || op.enter_seconds !== undefined) out.enter = { type: choice(op, "enter", ANIMATIONS, DEFAULT_ENTER.type), duration: number(op, "enter_seconds", 0, 3, DEFAULT_ENTER.duration) };
    if (op.exit !== undefined || op.exit_seconds !== undefined) out.exit = { type: choice(op, "exit", ANIMATIONS, DEFAULT_EXIT.type), duration: number(op, "exit_seconds", 0, 3, DEFAULT_EXIT.duration) };
    return out;
}

const PARAM_FIELD: Record<EffectParam, keyof Op> = { size: "size", angle: "angle", speed: "speed", x: "x", y: "y", tiltX: "tilt_x", tiltY: "tilt_y" };

/** What `op` sets on an effect; the same for a new and an existing one. */
function effectFields(op: Op, old: Omit<EffectBlock, "id" | "start" | "end">): Partial<EffectBlock> {
    const rule = EFFECTS[old.type];
    const out: Partial<EffectBlock> = { strength: number(op, "strength", 0, 100, old.strength), fadeIn: number(op, "fade_in", 0, 10, old.fadeIn), fadeOut: number(op, "fade_out", 0, 10, old.fadeOut) };
    for (const [param, field] of Object.entries(PARAM_FIELD) as Array<[EffectParam, keyof Op]>) {
        if (op[field] === undefined) continue;
        if (!rule.params.includes(param)) throw new Error(`"${old.type}" has no "${field}"; it takes strength${rule.params.map((p) => `, ${PARAM_FIELD[p]}`).join("")}`);
        out[param] = number(op, field, EFFECT_PARAMS[param].min, EFFECT_PARAMS[param].max);
    }
    for (const [i, key] of (["color", "color2"] as const).entries()) {
        if (op[key] === undefined) continue;
        if ((rule.colors ?? 0) <= i) throw new Error(`"${old.type}" has no "${key}"`);
        if (!isColor(op[key])) throw new Error(`"${key}" must be #rrggbb`);
        out[key] = op[key];
    }
    return out;
}

/** Splits clips so that `start` and `end` fall on clip edges. */
function splitAt(clips: Clip[], times: number[]): Clip[] {
    let out = clips;
    for (const t of times) {
        out = out.flatMap((c) => (t - c.start > 0.02 && c.end - t > 0.02
            ? [{ ...c, end: t, transitionOut: undefined }, { ...c, id: newId("clip"), start: t, transitionIn: undefined }]
            : [c]));
    }
    return out;
}

const within = (c: Clip, s: Span) => c.start >= s.start - 0.021 && c.end <= s.end + 0.021;

/** Cuts and speeds up what `trims` names, inside `limit`. A clip whose speed was already changed keeps it. */
export function applyTempo(clips: Clip[], trims: Trim[], limit: Span): [Clip[], string[]] {
    const notes: string[] = [];
    let out = clips;
    for (const trim of trims) {
        const s = { start: Math.max(limit.start, trim.start), end: Math.min(limit.end, trim.end) };
        if (s.end - s.start < 0.2) continue;
        const split = splitAt(out, [s.start, s.end]);
        const hit = split.filter((c) => within(c, s) && !isFreeze(c.speed) && (!trim.speed || (c.speed || 1) === 1));
        if (hit.length === 0) continue;
        out = trim.speed ? split.map((c) => (hit.includes(c) ? { ...c, speed: trim.speed } : c)) : split.filter((c) => !hit.includes(c));
        notes.push(`${s.start.toFixed(2)}-${s.end.toFixed(2)} ${trim.speed ? `${trim.speed}x` : "cut"} (${trim.why})`);
    }
    return [out, notes];
}

const PLACE: Record<CalloutType, [number, number]> = {
    "headline": [50, 20], "lower-third": [50, 84], "badge": [50, 10], "step-counter": [50, 10], "terminal-card": [50, 78], "highlight-box": [38, 40], "privacy-blur": [38, 44], "title": [50, 50], "image": [50, 50], "shape": [50, 50], "video": [83, 83],
};

type Place = Pick<Source, "id" | "name" | "start" | "duration"> & Partial<Pick<Source, "width" | "height">>;
export const LAYOUTS = ["fit", "fill", "frame"] as const;

export interface EditContext {
    /** The end of the axis. */
    duration: number;
    /** The videos on the axis; one from 0 to `duration` when left out. */
    sources?: Place[];
    autoZoom: () => ZoomBlock[];
    /** What to cut and speed up so that the recording never drags. */
    tempo: (typingSpeed?: number) => Trim[];
    /** Pictures and music next to the recording. */
    files?: MediaFile[];
}

/** A video layer never lasts longer than the pictures it has. */
function fitLayer(p: Project, item: SaaSCallout, sources: Place[]): SaaSCallout {
    const source = layerSource(sources, item.from ?? -1);
    if (!source) throw new Error(`"from" must be a second of one of the videos: ${sources.map((s) => `${s.name} is at ${s.start}-${sourceEnd(s).toFixed(2)}`).join(", ")}`);
    const end = Math.min(item.end, lastEnd(item, layout(p.clips), source));
    if (end - item.start < 0.1) throw new Error("There is almost nothing left of the video after \"from\"");
    return { ...item, title: source.name, end: round(end) };
}

function run(p: Project, op: Op, { duration, sources = [{ id: "recording", name: "recording", start: 0, duration }], autoZoom, tempo, files = [] }: EditContext): [Project, string] {
    /** Zooms and texts belong to one video; what reaches past it would never be seen. */
    const inVideo = (s: Span, shortest: number): Span => {
        const own = sourceAt(sources, s.start);
        const end = Math.min(s.end, sourceEnd(own));
        if (end - s.start < shortest) throw new Error(`${s.start}-${s.end} lies outside of the videos. ${own.name} is at ${own.start}-${sourceEnd(own).toFixed(2)}`);
        return { start: s.start, end };
    };
    const kind = choice(op, "op", OPS);
    if (kind === "settings") {
        const patch = checkSettings(op.settings);
        return [{ ...p, settings: { ...p.settings, ...patch } }, `settings: ${Object.keys(op.settings!).join(", ")}`];
    }
    if (kind === "tighten") {
        const s = op.start === undefined && op.end === undefined ? { start: 0, end: duration } : range({ ...op, start: op.start ?? 0, end: op.end ?? duration }, duration);
        const typing = op.speed === undefined ? undefined : number(op, "speed", 1, 8);
        const [clips, notes] = applyTempo(p.clips, tempo(typing), s);
        if (clips.length === 0) throw new Error("This would cut the whole video");
        return [{ ...p, clips }, notes.length ? `tightened: ${notes.join("; ")}` : "tightened: there was nothing slow left"];
    }
    if (kind === "cut") {
        const s = range(op, duration);
        const clips = splitAt(p.clips, [s.start, s.end]).filter((c) => !within(c, s));
        if (clips.length === 0) throw new Error("This would cut the whole video");
        return [{ ...p, clips }, `cut ${s.start}-${s.end}`];
    }
    if (kind === "restore") {
        const s = range(op, duration);
        // Fill only what is missing, each piece before the first clip that plays later material.
        let missing: Span[] = lineSources(p, sources).map((o) => ({ start: Math.max(s.start, o.start), end: Math.min(s.end, sourceEnd(o)) })).filter((o) => o.end - o.start > 0.02);
        for (const c of p.clips) missing = missing.flatMap((m) => [{ start: m.start, end: Math.min(m.end, c.start) }, { start: Math.max(m.start, c.end), end: m.end }].filter((x) => x.end - x.start > 0.02));
        const clips = [...p.clips];
        for (const m of missing) {
            const i = clips.findIndex((c) => c.start >= m.end - 0.02);
            clips.splice(i < 0 ? clips.length : i, 0, { id: newId("clip"), ...m, speed: 1 });
        }
        return [{ ...p, clips }, `restored ${missing.length} piece(s) of ${s.start}-${s.end}`];
    }
    if (kind === "speed") {
        const speed = number(op, "speed", 0.25, 8);
        const s = range(op, duration);
        const clips = splitAt(p.clips, [s.start, s.end]);
        // A still has its own length and is not footage that can run faster.
        const runs = (c: Clip) => within(c, s) && !isFreeze(c.speed);
        if (!clips.some(runs)) throw new Error("This part is cut out");
        return [{ ...p, clips: clips.map((c) => (runs(c) ? { ...c, speed } : c)) }, `${s.start}-${s.end} plays at ${speed}x`];
    }
    if (kind === "volume") {
        const volume = number(op, "volume", 0, 1);
        const s = range(op, duration);
        const clips = splitAt(p.clips, [s.start, s.end]);
        if (!clips.some((c) => within(c, s))) throw new Error("This part is cut out");
        return [{ ...p, clips: clips.map((c) => (within(c, s) ? { ...c, volume } : c)) }, `own sound of ${s.start}-${s.end} at ${volume}`];
    }
    if (kind === "layout") {
        const fit = choice(op, "layout", LAYOUTS);
        const { id, name } = sourceAt(sources, number(op, "start", 0, duration));
        if (!p.media?.some((m) => m.id === id)) throw new Error("Only an added video has a layout; the look of the recording comes from the settings");
        return [{ ...p, media: p.media.map((m) => (m.id === id ? { ...m, fit } : m)) }, `${name}: ${fit}`];
    }
    if (kind === "freeze") {
        const at = number(op, "start", 0, duration);
        const seconds = number(op, "seconds", 0.4, 10, 1.5);
        const clips = freezeAt(p.clips, at, seconds);
        if (clips === p.clips) throw new Error("This moment is cut out");
        return [{ ...p, clips }, `the picture at ${at} stays for ${seconds} s`];
    }
    if (kind === "move") {
        const s = range(op, duration);
        const to = number(op, "to", 0, duration);
        if (to > s.start + 0.02 && to < s.end - 0.02) throw new Error("\"to\" lies inside the part that is moved");
        const clips = splitAt(p.clips, [s.start, s.end, to]);
        const moved = clips.filter((c) => within(c, s));
        if (moved.length === 0) throw new Error("This part is cut out");
        const rest = clips.filter((c) => !moved.includes(c));
        const i = rest.findIndex((c) => c.start >= to - 0.021);
        rest.splice(i < 0 ? rest.length : i, 0, ...moved);
        return [{ ...p, clips: rest }, `${s.start}-${s.end} now plays before ${to}`];
    }
    if (kind === "music") {
        const old = p.music;
        const picked = op.file !== undefined || !old ? file(op, files, "music") : old;
        const music = {
            url: picked.url, path: picked.path, name: picked.name, volume: number(op, "volume", 0, 1, old?.volume ?? 0.5), offset: number(op, "offset", 0, 3600, old?.offset ?? 0),
            fadeIn: number(op, "fade_in", 0, 20, old?.fadeIn ?? 0.5), fadeOut: number(op, "fade_out", 0, 20, old?.fadeOut ?? 2), duck: op.duck ?? old?.duck ?? true,
        };
        return [{ ...p, music }, `music: ${music.name}`];
    }
    if (kind === "add_effect") {
        const s = range(op, duration, 0.1);
        const base = newEffect(choice(op, "effect", EFFECT_TYPES));
        const item: EffectBlock = { id: newId("effect"), ...s, ...base, ...effectFields(op, base) };
        return [{ ...p, effects: [...(p.effects ?? []), item] }, `${item.id} added (${item.type})`];
    }
    if (kind === "animate") {
        const item = p.callouts.find((c) => c.id === op.id);
        if (!item) throw new Error(`There is no text, image or shape with id "${op.id}"`);
        const property = choice(op, "property", PROPERTIES);
        const time = number(op, "time", item.start, item.end);
        const value = number(op, "value", ...PROPERTY_RANGE[property]);
        const keys = withKey(item.keys, time - item.start, { [property]: value, ...(op.ease !== undefined && { ease: choice(op, "ease", EASES) }) });
        return [{ ...p, callouts: p.callouts.map((c) => (c === item ? { ...c, keys } : c)) }, `${op.id}: ${property} is ${value} at ${time}`];
    }
    if (kind === "transition") {
        const type = choice(op, "transition", TRANSITIONS);
        const length = number(op, "seconds", 0.1, 2, 0.4);
        const at = number(op, "start", 0, duration);
        // Edge i lies before clip i; the last one is the end of the video. Where another video was put into a clip, one second is
        // both an end and a start: the clip that starts there is meant.
        const edges = p.clips.flatMap((c, i) => [{ i, away: Math.abs(c.start - at) }, { i: i + 1, away: Math.abs(c.end - at) + 0.01 }]);
        const edge = edges.sort((a, b) => a.away - b.away)[0];
        if (edge.away > 1) throw new Error(`There is no cut near ${at}. Transitions go on cuts, or on the start or end of the video`);
        const set = { type, duration: length };
        const clips = p.clips.map((c, i) => (i === edge.i ? { ...c, transitionIn: set } : i === edge.i - 1 ? { ...c, transitionOut: set } : c));
        return [{ ...p, clips }, `${type} at ${edge.i === 0 ? "the start" : edge.i === p.clips.length ? "the end" : `the cut at ${p.clips[edge.i].start}`}`];
    }
    if (kind === "add_zoom") {
        const s = inVideo(range(op, duration, 0.5), 0.5);
        const aimed = op.x !== undefined || op.y !== undefined;
        const mode = choice(op, "mode", ZOOM_MODES, aimed ? "fixed" : "auto");
        if (mode === "fixed" && (op.x === undefined || op.y === undefined)) throw new Error("A fixed zoom needs \"x\" and \"y\"");
        const block: ZoomBlock = { id: newId("zoom"), ...s, scale: number(op, "scale", 1, 4, 1.8), ...(op.scale_to !== undefined && { scaleTo: number(op, "scale_to", 1, 4) }), mode, ...(mode === "fixed" && { fixedX: number(op, "x", 0, 100), fixedY: number(op, "y", 0, 100) }) };
        return [{ ...p, zoomBlocks: [...p.zoomBlocks, block].sort((a, b) => a.start - b.start) }, `${block.id} added`];
    }
    if (kind === "auto_zoom") return [{ ...p, zoomBlocks: autoZoom() }, "zooms rebuilt from the clicks"];
    if (kind === "add_text") {
        const s = inVideo(range(op, duration, 0.3), 0.3);
        const type = choice(op, "type", TEXT_TYPES);
        const box = type === "highlight-box" || type === "privacy-blur";
        if (type === "image") file(op, files, "image");
        else if (type === "video") { if (op.from === undefined) throw new Error("\"from\" is missing: the second at which the video to lay on top begins"); }
        else if (!box && type !== "shape" && !op.title?.trim()) throw new Error("\"title\" is missing");
        if (box && [op.x, op.y, op.width, op.height].includes(undefined)) throw new Error(`${type} needs "x", "y", "width" and "height"`);
        const [x, y] = PLACE[type];
        const steps = p.callouts.filter((c) => c.type === "step-counter").length + 1;
        const item: SaaSCallout = {
            id: newId("callout"), type, ...s, title: "", x, y, accentColor: "#7257ff", ...(type === "step-counter" && { stepNumber: steps }), ...(type === "terminal-card" && { width: 36, height: 14 }),
            ...(type === "shape" && { shape: "rectangle" as const, width: 24, height: 14 }), ...(type === "image" && { width: 24 }), ...(type === "video" && { width: 28, from: op.from }),
            ...textFields(op, files, type), ...(op.style && { style: style(op.style) }),
        };
        if (type !== "video") return [{ ...p, callouts: [...p.callouts, item] }, `${item.id} added`];
        const layer = fitLayer(p, item, sources);
        const { width: pw = 16, height: ph = 9 } = layerSource(sources, layer.from!)!;
        const stage = getCanonicalStageDimensions(p.settings.aspectRatio);
        const tall = layer.height ?? (layer.width! * stage.width * ph) / (pw * stage.height);
        // Without a place it stands in the lower right corner, all of it visible.
        if (op.x === undefined) layer.x = round(Math.max(50, 97.5 - layer.width! / 2));
        if (op.y === undefined) layer.y = round(Math.max(50, 95.5 - tall / 2));
        // Below the texts that are already there.
        const at = p.callouts.reduce((last, c, i) => (c.type === "video" ? i + 1 : last), 0);
        return [{ ...p, callouts: [...p.callouts.slice(0, at), layer, ...p.callouts.slice(at)] }, `${layer.id} added: ${layer.title} on top, ${layer.start}-${layer.end}${layer.end < s.end - 0.05 ? ", where its pictures end" : ""}`];
    }
    if (kind === "add_key") {
        const t = number(op, "start", 0, duration);
        if (!op.keys?.trim()) throw new Error("\"keys\" is missing, for example \"Ctrl + K\"");
        const item = { id: newId("key"), t, duration: number(op, "seconds", 0.3, 10, 1.6), keys: op.keys.trim().slice(0, 60) };
        return [{ ...p, keystrokes: [...p.keystrokes, item].sort((a, b) => a.t - b.t) }, `${item.id} added`];
    }
    if (kind === "clear") {
        const what = choice(op, "what", CLEAR);
        const empty: Record<(typeof CLEAR)[number], Partial<Project>> = { zooms: { zoomBlocks: [] }, texts: { callouts: [] }, keys: { keystrokes: [] }, cuts: { clips: lineSources(p, sources).map((o) => ({ id: newId("clip"), start: o.start, end: sourceEnd(o), speed: 1 })) },
            transitions: { clips: p.clips.map((c) => ({ ...c, transitionIn: undefined, transitionOut: undefined })) }, music: { music: null }, effects: { effects: [] },
            animation: { callouts: p.callouts.map((c) => (!op.id || c.id === op.id ? { ...c, keys: undefined } : c)) } };
        return [{ ...p, ...empty[what] }, `${what} cleared`];
    }

    const { id } = op;
    const zoom = p.zoomBlocks.find((b) => b.id === id);
    const text = p.callouts.find((c) => c.id === id);
    const key = p.keystrokes.find((k) => k.id === id);
    const effect = p.effects?.find((e) => e.id === id);
    if (!zoom && !text && !key && !effect) throw new Error(`There is no zoom, text or key with id "${id}". Call "project" to see the ids`);
    if (kind === "remove") {
        const keep = (i: { id: string }) => i.id !== id;
        return [{ ...p, zoomBlocks: p.zoomBlocks.filter(keep), callouts: p.callouts.filter(keep), keystrokes: p.keystrokes.filter(keep), effects: p.effects?.filter(keep) }, `${id} removed`];
    }
    if (key) {
        const next = { ...key, t: number(op, "start", 0, duration, key.t), duration: number(op, "seconds", 0.3, 10, key.duration), keys: op.keys?.trim() || key.keys };
        return [{ ...p, keystrokes: p.keystrokes.map((k) => (k === key ? next : k)) }, `${id} updated`];
    }
    if (effect) {
        if (op.effect !== undefined && op.effect !== effect.type) throw new Error("The kind of an effect cannot be changed. Remove it and add another");
        const next: EffectBlock = { ...effect, ...range({ ...op, start: op.start ?? effect.start, end: op.end ?? effect.end }, duration, 0.1), ...effectFields(op, effect) };
        return [{ ...p, effects: p.effects!.map((e) => (e === effect ? next : e)) }, `${id} updated`];
    }
    const old = (zoom ?? text)!;
    const s = inVideo(range({ ...op, start: op.start ?? old.start, end: op.end ?? old.end }, duration, zoom ? 0.5 : 0.3), 0.3);
    if (zoom) {
        const mode = choice(op, "mode", ZOOM_MODES, op.x !== undefined || op.y !== undefined ? "fixed" : zoom.mode);
        const next: ZoomBlock = { ...zoom, ...s, mode, scale: number(op, "scale", 1, 4, Math.max(1, Math.min(4, zoom.scale))), ...(op.scale_to !== undefined && { scaleTo: number(op, "scale_to", 1, 4) }), ...(mode === "fixed" && { fixedX: number(op, "x", 0, 100, zoom.fixedX ?? 50), fixedY: number(op, "y", 0, 100, zoom.fixedY ?? 50) }) };
        return [{ ...p, zoomBlocks: p.zoomBlocks.map((b) => (b === zoom ? next : b)).sort((a, b) => a.start - b.start) }, `${id} updated`];
    }
    const type = choice(op, "type", TEXT_TYPES, text!.type);
    if ((type === "video") !== (text!.type === "video")) throw new Error("A video on top cannot become another kind of layer, nor the other way round");
    const changed: SaaSCallout = { ...text!, ...s, type, ...textFields(op, files, type), ...(type === "video" && { from: op.from ?? text!.from }), ...(op.style && { style: { ...text!.style, ...style(op.style) } }) };
    const next = type === "video" ? fitLayer(p, changed, sources) : changed;
    return [{ ...p, callouts: p.callouts.map((c) => (c === text ? next : c)) }, `${id} updated`];
}

/** Applies all operations or none. */
export function applyOps(project: Project, ops: Op[], context: EditContext): { project: Project; done: string[] } {
    if (!Array.isArray(ops) || ops.length === 0) throw new Error("\"operations\" must be a list with at least one operation");
    const done: string[] = [];
    let p = project;
    ops.forEach((op, i) => {
        try {
            const [next, note] = run(p, op, context);
            p = next;
            done.push(note);
        } catch (e) {
            throw new Error(`Operation ${i + 1} (${op?.op}): ${(e as Error).message}. Nothing was changed.`);
        }
    });
    return { project: p, done };
}

const overlap = (a: Span, b: Span) => Math.min(a.end, b.end) - Math.max(a.start, b.start);

/** Recording seconds to seconds in the finished video, or null when that moment is cut out. */
export function outputTime(clips: Clip[], t: number): number | null {
    const g = layout(clips).find((s) => t >= s.clip.start - 0.001 && t <= s.clip.end + 0.001);
    return g ? toOutput(g, t) : null;
}

/** How long a stretch of the recording is on screen in the finished video. */
function shown(clips: Clip[], s: Span): number {
    return clips.reduce((sum, c) => sum + Math.max(0, overlap(c, s)) / (c.speed || 1), 0);
}

export interface Evidence {
    /** What drags, from the tempo plan. */
    trims?: Trim[];
    changes?: Change[];
    /** The project when the user sent the message, to tell what the AI added since. */
    before?: Project;
    sources?: Array<Place & Pick<Source, "width" | "height" | "fit">>;
}

const WORDS: CalloutType[] = ["title", "headline", "lower-third", "badge", "step-counter", "terminal-card"];

/** Things a careful editor would notice. Empty when all is well. */
export function review(p: Project, activity: Activity, sound: Span[] | null, { trims = [], changes, before, sources }: Evidence = {}): string[] {
    const out: string[] = [];
    if (before) {
        const fresh = p.callouts.filter((c) => WORDS.includes(c.type) && !before.callouts.some((o) => o.id === c.id));
        if (fresh.length) out.push(`You added words to the picture: ${fresh.map((c) => `${c.id} "${c.title}"`).join(", ")}. Remove them unless the user asked for text or for a kind of video that needs it.`);
    }
    p.clips.forEach((c, i) => {
        const last = p.clips[i - 1];
        const type = (c.transitionIn ?? last?.transitionOut)?.type ?? "none";
        if (!last || type === "none") return;
        // Another video is another place: a transition has a reason there.
        if (sources && sourceAt(sources, last.start) !== sourceAt(sources, c.start)) return;
        const at = `The ${type} at ${c.start.toFixed(2)}`;
        const between = { start: Math.min(last.end, c.start), end: Math.max(last.end, c.start) };
        // Only judged between neighbours: elsewhere the pictures were never compared.
        const same = changes && c.start >= last.end - 0.02 && !changes.some((x) => x.amount >= 0.05 && x.end > between.start && x.start < between.end);
        if (same) out.push(`${at} joins two pictures that are nearly the same. A straight cut cannot be seen there; the transition can. Remove it.`);
        else if (type.startsWith("dip")) out.push(`${at} stands in the middle of the video and looks like an ending. Keep it only between real chapters.`);
    });
    const say = (s: Span) => `${s.start.toFixed(2)}-${s.end.toFixed(2)}`;
    const slow = trims.map((s) => ({ ...s, wasted: shown(p.clips, s) - (s.speed ? (s.end - s.start) / s.speed : 0) })).filter((s) => s.wasted > 0.5);
    const wasted = slow.reduce((sum, s) => sum + s.wasted, 0);
    if (wasted > 0.8) out.push(`About ${wasted.toFixed(1)} s of the finished video drag: ${slow.map((s) => `${say(s)} ${s.why}`).join(", ")}. "tighten" fixes all of it.`);
    p.zoomBlocks.forEach((b, i) => {
        const next = p.zoomBlocks[i + 1];
        if (next && overlap(b, next) > 0.01) out.push(`${b.id} (${say(b)}) overlaps ${next.id} (${say(next)}). Shorten or merge them.`);
        else if (next && next.start - b.end < 0.6 && next.start - b.end > 0.01) out.push(`Only ${(next.start - b.end).toFixed(2)} s between ${b.id} and ${next.id}: the camera pumps out and in. Let them touch or leave more than a second.`);
        if (sources) {
            const { width: pixels, height: rows, fit } = sourceAt(sources, b.start);
            const s = shotSettings(p.settings, fit);
            const { width: w, height: h } = getCanonicalStageDimensions(s.aspectRatio);
            const zoom = 1 + (Math.max(b.scale, b.scaleTo ?? 1) - 1) * zoomFactor(s.zoomStrength, s.zoomMultiplier);
            const enlarged = (placeWindow(w, h, s, pixels / rows, fit).winW * zoom) / pixels;
            if (enlarged > 2.6) out.push(`${b.id} enlarges the recording ${enlarged.toFixed(1)} times and will look soft. Go down to ${Math.max(1.1, b.scale * (2.4 / enlarged)).toFixed(1)}x or less.`);
        }
        const time = shown(p.clips, b);
        if (time < 0.05) out.push(`${b.id} (${say(b)}) lies in a part that is cut out. Remove it.`);
        else if (time < 1.3) out.push(`${b.id} is on screen for only ${time.toFixed(1)} s; the camera needs about 1.5 s to arrive and rest.`);
    });
    p.callouts.forEach((c, i) => {
        const time = shown(p.clips, c);
        const letters = c.type === "video" ? 0 : c.title.length + (c.subtitle?.length ?? 0);
        const need = 0.8 + letters / 16;
        if (time < 0.05) out.push(`${c.id} "${c.title}" lies in a part that is cut out. Remove or move it.`);
        else if (letters > 0 && time < need - 0.05) out.push(`${c.id} "${c.title}" is on screen for ${time.toFixed(1)} s; reading it takes about ${need.toFixed(1)} s.`);
        const box = (t: CalloutType) => t === "highlight-box" || t === "privacy-blur";
        if (box(c.type)) {
            if (c.x + (c.width ?? 0) > 101 || c.y + (c.height ?? 0) > 101) out.push(`${c.id} reaches past the edge of the recording.`);
            return;
        }
        const picture = (t: CalloutType) => t === "image" || t === "shape" || t === "video";
        if (picture(c.type)) return;
        for (const o of p.callouts.slice(i + 1)) if (!box(o.type) && !picture(o.type) && overlap(c, o) > 0.1 && Math.abs(o.y - c.y) < 12 && Math.abs(o.x - c.x) < 30) out.push(`${c.id} and ${o.id} are in the same place at the same time.`);
    });
    // Join neighbours first, so that a split is not mistaken for a cut.
    for (const e of p.effects ?? []) if (shown(p.clips, e) < 0.05) out.push(`${e.id} (${say(e)}) lies in a part that is cut out. Remove it.`);
    const total = totalDuration(layout(p.clips));
    const torn = (p.effects ?? []).filter((e) => ["glitch", "static", "shake", "rgb-split"].includes(e.type) && shown(p.clips, e) > Math.max(1.5, total * 0.4) && e.strength > 25);
    if (torn.length) out.push(`${torn.map((e) => `${e.id} (${e.type})`).join(", ")} covers much of the video and will tire the eye. These work as short accents, under about a second, or at a strength below 25.`);
    const kept = [...p.clips].sort((a, b) => a.start - b.start);
    const gaps: Span[] = kept.slice(1).flatMap((c, i) => {
        const [a, b] = sources ? [sourceAt(sources, kept[i].start), sourceAt(sources, c.start)] : [];
        // Between two videos lies nothing that could be missing.
        return a && b && a !== b ? [{ start: kept[i].end, end: sourceEnd(a) }, { start: b.start, end: c.start }] : [{ start: kept[i].end, end: c.start }];
    }).filter((g) => g.end - g.start > 0.05);
    for (const g of gaps) {
        const lost = activity.clicks.filter((c) => c.t > g.start && c.t < g.end).length;
        if (lost > 0) out.push(`The cut ${say(g)} removes ${lost} click(s). Make sure the next picture still makes sense.`);
        const heard = (sound ?? []).filter((s) => overlap(s, g) > 0.2);
        if (heard.length > 0) out.push(`The cut ${say(g)} removes sound (${heard.map(say).join(", ")}). Someone may be speaking there.`);
    }
    for (const c of p.clips) {
        const speed = c.speed || 1;
        const heard = (sound ?? []).reduce((sum, s) => sum + Math.max(0, overlap(s, c)), 0);
        if (speed >= 1.3 && heard > 0.5 && !p.settings.videoMuted) out.push(`${say(c)} plays at ${speed}x over ${heard.toFixed(1)} s of sound; speech will sound rushed.`);
        if ((c.end - c.start) / speed < 0.35) out.push(`The clip ${say(c)} is on screen for under 0.35 s and will look like a glitch.`);
    }
    return out;
}

const VIDEOS = "Every video has its own range of seconds. All times you give and get are on this one scale:";

/** The whole project as text, in the times the operations take. */
export function describe(p: Project, sources: Source[]): string {
    const at = (t: number) => { const o = outputTime(p.clips, t); return o === null ? "cut" : o.toFixed(2); };
    const span = (s: Span) => `${s.start.toFixed(2)}-${s.end.toFixed(2)} (finished video ${at(s.start)}-${at(s.end)})`;
    const several = sources.length > 1;
    const nameAt = (t: number) => (several ? ` of ${JSON.stringify(sourceAt(sources, t).name)}` : "");
    const lines = [`${several ? `${sources.length} videos` : `Recording ${sources[0].duration.toFixed(2)} s`}, finished video ${totalDuration(layout(p.clips)).toFixed(2)} s.`, ...(several ? ["", VIDEOS, ...sources.map((s) => `- ${JSON.stringify(s.name)}: ${s.start.toFixed(2)}-${sourceEnd(s).toFixed(2)}, ${s.width}x${s.height}, ${s.hasAudio ? "with sound" : "silent"}${s.metadata.entries.length ? ", a screen recording" : ", footage without recorded input"}${s.start > 0 ? `, layout ${s.fit}` : ""}`)] : []), "", "Clips, in playing order:"];
    for (const g of layout(p.clips)) {
        const fx = [g.clip.transitionIn && g.clip.transitionIn.type !== "none" && `starts with ${g.clip.transitionIn.type} ${g.clip.transitionIn.duration} s`, g.clip.transitionOut && g.clip.transitionOut.type !== "none" && `ends with ${g.clip.transitionOut.type} ${g.clip.transitionOut.duration} s`].filter(Boolean);
        lines.push(`- ${g.clip.start.toFixed(2)}-${g.clip.end.toFixed(2)}${nameAt(g.clip.start)} ${isFreeze(g.speed) ? "held as a still" : `at ${g.speed}x`}${g.clip.volume !== undefined && g.clip.volume !== 1 ? `, own sound at ${g.clip.volume}` : ""} (finished video ${g.from.toFixed(2)}-${g.to.toFixed(2)})${fx.length ? `, ${fx.join(", ")}` : ""}`);
    }
    lines.push("", `Zooms (${p.zoomBlocks.length}):`, ...p.zoomBlocks.map((b) => `- ${b.id}: ${span(b)}, ${b.scale}x${b.scaleTo ? ` to ${b.scaleTo}x` : ""}, ${b.mode}${b.mode === "fixed" ? ` at x ${b.fixedX ?? 50}, y ${b.fixedY ?? 50}` : ""}`));
    lines.push("", `Texts, images, shapes and videos on top (${p.callouts.length}), the last one in front:`, ...p.callouts.map((c) => {
        const more = { ...(c.type === "video" && { from: c.from, speed: c.speed ?? 1, volume: c.volume ?? 1, tied: !!c.tied, flip: !!c.flip }), ...(c.src && { file: decodeURIComponent(c.src.split(/[\\/]|%5C|%2F/i).pop()!) }), ...(c.shape && { shape: c.shape }), ...(c.rotation && { rotation: c.rotation }), ...(c.keys?.length && { animation: c.keys.map(({ at: k, ...rest }) => ({ time: +(c.start + k).toFixed(2), ...rest })) }), ...(c.stepNumber !== undefined && { step: c.stepNumber }), ...(c.width && { width: c.width }), ...(c.height && { height: c.height }), color: c.accentColor, ...(c.style && { style: c.style }), ...(c.enter && { enter: c.enter }), ...(c.exit && { exit: c.exit }) };
        return `- ${c.id}: ${span(c)}, ${c.type} at x ${c.x}, y ${c.y}, title ${JSON.stringify(c.title)}${c.subtitle ? `, subtitle ${JSON.stringify(c.subtitle)}` : ""}, ${JSON.stringify(more)}`;
    }));
    lines.push("", `Effects (${p.effects?.length ?? 0}):`, ...(p.effects ?? []).map((e) => `- ${e.id}: ${span(e)}, ${e.type}, strength ${e.strength}, fade in ${e.fadeIn} s, fade out ${e.fadeOut} s${EFFECTS[e.type].params.map((k) => `, ${PARAM_FIELD[k]} ${effectValue(e, k)}`).join("")}${e.color ? `, color ${e.color}` : ""}${e.color2 ? `, color2 ${e.color2}` : ""}`));
    if (p.music) lines.push("", `Music: ${p.music.name}, volume ${p.music.volume}, from ${p.music.offset} s, fade in ${p.music.fadeIn} s, fade out ${p.music.fadeOut} s${p.music.duck ? ", quieter under sound" : ""}`);
    lines.push("", `Shown shortcuts (${p.keystrokes.length}):`, ...p.keystrokes.slice(0, 60).map((k) => `- ${k.id}: ${k.t.toFixed(2)}, ${k.keys}`));
    return lines.join("\n");
}
