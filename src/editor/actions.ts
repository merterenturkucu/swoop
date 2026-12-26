import { normalizeMetadata, planAutoZoomBlocks } from "../engine";
import { newId, type Project, type ProjectStore } from "../project/store";
import { layout, segmentAt, toOutput, toSource } from "../project/timeline";
import { lastEnd, layerFromAt, layerSource, lineSources, type VideoLayer } from "../project/layers";
import { getCanonicalStageDimensions } from "../render/stage";
import { axisEnd, nextStart, sourceAt, sourceEnd, wholeClips, type Source } from "../project/sources";
import { DEFAULT_SETTINGS, sanitizeSettings } from "../project/settings";
import type { SavedProject } from "../api";
import { EFFECTS, newEffect } from "../render/effects";
import type { CalloutType, Clip, EffectBlock, EffectType, ImportedVideo, PoseKey, SaaSCallout, ZoomBlock } from "../types/editor";
import { t } from "../ui/i18n";
import { CALLOUT_DEFAULTS, DEFAULT_ENTER, withKey } from "../render/callouts";
import type { Player } from "./Player";

export type Selection = { kind: "clip" | "zoom" | "callout" | "effect"; id: string } | null;

/** Zooms on the clicks. Footage without recorded input has none. */
export const autoZoom = (sources: Source[]): ZoomBlock[] => sources.filter((s) => s.metadata.entries.length > 0).flatMap((s) =>
    planAutoZoomBlocks(normalizeMetadata({ ...s.metadata, duration: s.duration }), { maxScale: 2, minClusterDuration: 2.2, mergeGapThreshold: 1.5 })
        .map((b) => ({ ...b, start: b.start + s.start, end: b.end + s.start })));

/** Turns what is on disk (possibly partial or written by the command-line director) into a full project. `sources` are the videos that could be opened. */
export function openProject(saved: SavedProject | null, sources: Source[]): Project {
    const { metadata } = sources[0];
    const clips = (saved?.clips ?? [])
        .map((c) => {
            const s = sourceAt(sources, c.start);
            return { ...c, start: Math.max(s.start, c.start), end: Math.min(sourceEnd(s), c.end) };
        })
        .filter((c) => c.end - c.start > 0.01);
    const callouts = (saved?.callouts ?? []).map((c) => ({ ...c, title: c.title ?? "", type: c.type in CALLOUT_DEFAULTS ? c.type : "badge" }))
        .filter((c) => c.type !== "video" || layerSource(sources, c.from ?? -1));
    return {
        clips: clips.length > 0 ? clips : wholeClips(lineSources({ clips, callouts }, sources)),
        zoomBlocks: saved?.zoomBlocks ?? autoZoom(sources),
        // The agent may leave fields out.
        callouts,
        keystrokes: saved?.keystrokes ?? (metadata.keystrokes ?? []).map((k) => ({ id: newId("key"), t: k.t, duration: 1.6, keys: k.keys })),
        settings: { ...DEFAULT_SETTINGS, ...sanitizeSettings(saved?.settings) },
        effects: (saved?.effects ?? []).filter((e) => e.type in EFFECTS),
        music: saved?.music?.path && saved.music.url ? saved.music : null,
        media: (saved?.media ?? []).filter((m) => sources.some((s) => s.id === m.id)),
    };
}

const replace = <I extends { id: string }>(list: I[], id: string, patch: Partial<I>) => list.map((i) => (i.id === id ? { ...i, ...patch } : i));

export const patchClip = (store: ProjectStore, id: string, patch: Partial<Clip>, tag = `clip:${id}`) => store.edit({ clips: replace(store.get().clips, id, patch) }, tag);
export const patchZoom = (store: ProjectStore, id: string, patch: Partial<ZoomBlock>) =>
    store.edit({ zoomBlocks: replace(store.get().zoomBlocks, id, patch).sort((a, b) => a.start - b.start) }, `zoom:${id}`);
export const patchCallout = (store: ProjectStore, id: string, patch: Partial<SaaSCallout>) => store.edit({ callouts: replace(store.get().callouts, id, patch) }, `callout:${id}`);

export const patchEffect = (store: ProjectStore, id: string, patch: Partial<EffectBlock>) => store.edit({ effects: replace(store.get().effects ?? [], id, patch) }, `effect:${id}`);

export function addEffect(store: ProjectStore, type: EffectType, player: Player): Selection {
    const start = Math.max(0, Math.min(player.sourceTime, player.sourceEnd - 0.5));
    const item: EffectBlock = { id: newId("effect"), start, end: Math.min(player.sourceEnd, start + (type === "flash" ? 0.4 : type === "glitch" ? 0.8 : 3)), ...newEffect(type) };
    store.edit({ effects: [...(store.get().effects ?? []), item] });
    // Step past the fade-in, so that the effect can be seen right away.
    player.pause();
    player.seek(player.time + item.fadeIn + 0.03);
    return { kind: "effect", id: item.id };
}

/** Moves, turns or fades an item. Once it has keys, the change belongs to the moment under the playhead. */
export function setPose(store: ProjectStore, player: Player, c: SaaSCallout, patch: Omit<PoseKey, "at" | "ease">) {
    if (c.keys?.length) return patchCallout(store, c.id, { keys: withKey(c.keys, keyTime(player, c), patch) });
    const { opacity, scale: _, ...own } = patch;
    patchCallout(store, c.id, { ...own, ...(opacity !== undefined && { style: { ...c.style, opacity } }) });
}

/** Adds an opened video after `afterId`, or at the end. */
export function addVideo(store: ProjectStore, player: Player, media: ImportedVideo, afterId?: string): Selection {
    const p = store.get();
    const end = axisEnd(lineSources(p, player.sources));
    const clip: Clip = { id: newId("clip"), start: media.start, end: sourceEnd(media), speed: 1 };
    const clips = [...p.clips];
    const i = clips.findIndex((c) => c.id === afterId);
    clips.splice(i < 0 ? clips.length : i + 1, 0, clip);
    store.edit({
        clips, media: [...(p.media ?? []), media],
        // An effect over the whole video stays one.
        effects: p.effects?.map((e) => (e.start <= 0.01 && e.end >= end - 0.01 ? { ...e, end: sourceEnd(media) } : e)),
        zoomBlocks: [...p.zoomBlocks, ...autoZoom(player.library.sources([media]).slice(1))],
    });
    player.pause();
    player.seek(player.segments.find((g) => g.clip.id === clip.id)!.from);
    return { kind: "clip", id: clip.id };
}

/** Keeps new videos below the texts and pictures that are already there. */
function withLayer(callouts: SaaSCallout[], item: SaaSCallout): SaaSCallout[] {
    const at = callouts.reduce((last, c, i) => (c.type === "video" ? i + 1 : last), 0);
    return [...callouts.slice(0, at), item, ...callouts.slice(at)];
}

export type LayerPlace = "left-top" | "right-top" | "left-bottom" | "right-bottom" | "center" | "left" | "right" | "full";

/** Where a video layer stands and how large it is, in percent of the picture. `ratio` is the width of its file by its height. */
export function layerPlace(place: LayerPlace, c: Pick<SaaSCallout, "width" | "height" | "style">, ratio: number, aspectRatio: number): Partial<SaaSCallout> {
    const stage = getCanonicalStageDimensions(aspectRatio);
    const k = stage.width / stage.height;
    const flat = { style: { ...c.style, radius: 0, shadow: 0, borderWidth: 0 }, shape: "rectangle" as const };
    if (place === "full") return { x: 50, y: 50, width: 100, height: 100, ...flat };
    if (place === "left" || place === "right") return { x: place === "left" ? 25 : 75, y: 50, width: 50, height: 100, ...flat };
    // One that filled the picture becomes a small one again.
    const large = (c.width ?? 100) >= 50 && (c.height ?? 0) >= 99;
    const width = large ? 28 : c.width ?? 28;
    const height = large ? undefined : c.height;
    const { radius: _r, shadow: _s, borderWidth: _b, ...own } = c.style ?? {};
    const [w, h] = [width / 2, (height ?? (width * k) / ratio) / 2];
    const margin = 2.5;
    return {
        width, height, ...(large && { style: own }),
        x: place === "center" ? 50 : place.startsWith("left") ? margin + w : 100 - margin - w,
        y: place === "center" ? 50 : Math.max(0, Math.min(100, place.endsWith("top") ? margin * k + h : 100 - margin * k - h)),
    };
}

const newLayer = (source: Source, aspectRatio: number, more: Pick<VideoLayer, "from" | "start" | "end"> & Partial<SaaSCallout>): SaaSCallout => ({
    id: newId("callout"), type: "video", title: source.name, x: 50, y: 50, accentColor: "#7257ff",
    enter: { type: "fade", duration: 0.3 }, exit: { type: "fade", duration: 0.3 },
    ...layerPlace("right-bottom", { width: 28 }, source.width / Math.max(1, source.height), aspectRatio), ...more,
});

/** Lays a video on the picture, from the playhead on. `media` is given when it is new to the project. */
export function addLayer(store: ProjectStore, player: Player, source: Source, media?: ImportedVideo): Selection {
    const p = store.get();
    const start = Math.max(player.source.start, Math.min(player.sourceTime, player.sourceEnd - 0.5));
    const place = { start, from: source.start };
    const end = Math.min(player.sourceEnd, lastEnd({ ...place, end: player.sourceEnd }, player.segments, source));
    const item = newLayer(source, p.settings.aspectRatio, { ...place, end });
    store.edit({ callouts: withLayer(p.callouts, item), ...(media && { media: [...(p.media ?? []), media] }) });
    player.pause();
    player.seek(player.time + 0.35);
    return { kind: "callout", id: item.id };
}

/** Takes a clip out of the main track and lays it on the clip that comes after it, or on the end of the one before. */
export function liftClip(store: ProjectStore, player: Player, clip: Clip): Selection {
    const p = store.get();
    const i = p.clips.findIndex((c) => c.id === clip.id);
    if (i < 0 || p.clips.length < 2) return null;
    const clips = p.clips.filter((c) => c !== p.clips[i]);
    const segments = layout(clips);
    const speed = clip.speed || 1;
    const length = (clip.end - clip.start) / speed;
    const below = segments[i] ?? segments[i - 1];
    const start = segments[i] ? below.clip.start : toSource(below, Math.max(below.from, below.to - length));
    const room = sourceEnd(sourceAt(player.sources, below.clip.start));
    const timed = { start, from: clip.start, speed, end: room };
    const end = Math.min(room, lastEnd(timed, segments, { start: clip.start, duration: clip.end - clip.start }));
    if (end - start < 0.1) return null;
    const item = newLayer(sourceAt(player.sources, clip.start), p.settings.aspectRatio, { ...timed, end, volume: clip.volume });
    store.edit({ clips, callouts: withLayer(p.callouts, item) });
    player.pause();
    player.seek(toOutput(below, start) + 0.35);
    return { kind: "callout", id: item.id };
}

/** Changes the edges of an item. The pictures of a video layer stay where they are, and it never becomes longer than its file. */
export function trimCallout(store: ProjectStore, player: Player, c: SaaSCallout, edge: { start?: number; end?: number }) {
    const source = c.type === "video" ? layerSource(player.sources, c.from ?? -1) : undefined;
    if (!source) return patchCallout(store, c.id, edge);
    if (edge.end !== undefined) return patchCallout(store, c.id, { end: Math.max(c.start + 0.1, Math.min(edge.end, Math.max(c.end, lastEnd(c, player.segments, source)))) });
    const from = layerFromAt(c, player.segments, edge.start!);
    if (from >= source.start - 0.001 && from < sourceEnd(source) - 0.05) patchCallout(store, c.id, { start: edge.start, from: Math.max(source.start, from) });
}

/** Moves an item before or behind the others. */
export function restack(store: ProjectStore, id: string, to: "front" | "back") {
    const { callouts } = store.get();
    const item = callouts.find((c) => c.id === id)!;
    const rest = callouts.filter((c) => c !== item);
    store.edit({ callouts: to === "front" ? [...rest, item] : [item, ...rest] });
}

export const placeForNext = (player: Player) => nextStart([...player.sources, ...player.library.taken]);

export const keyTime = (player: Player, c: SaaSCallout) => Math.max(0, Math.min(c.end - c.start, player.sourceTime - c.start));

export function split(store: ProjectStore, player: Player, selection: Selection = null): Selection {
    const layer = selection?.kind === "callout" ? store.get().callouts.find((c) => c.id === selection.id && c.type === "video") : undefined;
    if (layer) {
        const at = player.sourceTime;
        if (at - layer.start < 0.1 || layer.end - at < 0.1) return null;
        const none = { type: "none" as const, duration: 0.3 };
        const second = { ...layer, id: newId("callout"), start: at, from: layerFromAt(layer, player.segments, at), enter: none, keys: layer.keys?.map((k) => ({ ...k, at: k.at - (at - layer.start) })) };
        store.edit({ callouts: store.get().callouts.flatMap((c) => (c === layer ? [{ ...layer, end: at, exit: none }, second] : [c])) });
        return { kind: "callout", id: second.id };
    }
    const segment = segmentAt(player.segments, player.time);
    if (!segment) return null;
    const at = toSource(segment, player.time);
    const { clip, index } = segment;
    if (at - clip.start < 0.1 || clip.end - at < 0.1) return null;
    const second: Clip = { ...clip, id: newId("clip"), start: at, transitionIn: undefined };
    const clips = [...store.get().clips];
    clips.splice(index, 1, { ...clip, end: at, transitionOut: undefined }, second);
    store.edit({ clips });
    return { kind: "clip", id: second.id };
}

/** Puts a copy right after `afterId` (or at the end). */
export function insertCopy(store: ProjectStore, clip: Clip, afterId?: string): Selection {
    const clips = [...store.get().clips];
    const copy = { ...clip, id: newId("clip") };
    const i = clips.findIndex((c) => c.id === afterId);
    clips.splice(i < 0 ? clips.length : i + 1, 0, copy);
    store.edit({ clips });
    return { kind: "clip", id: copy.id };
}

export function remove(store: ProjectStore, selection: NonNullable<Selection>) {
    const p = store.get();
    const without = <I extends { id: string }>(list: I[]) => list.filter((i) => i.id !== selection.id);
    if (selection.kind === "zoom") store.edit({ zoomBlocks: without(p.zoomBlocks) });
    else if (selection.kind === "effect") store.edit({ effects: without(p.effects ?? []) });
    else if (selection.kind === "callout") store.edit({ callouts: without(p.callouts) });
    else if (p.clips.length > 1) store.edit({ clips: without(p.clips) });
}

/** Cuts the clip under the playhead off at the playhead: "start" drops what is before it, "end" what is after. */
export function trimTo(store: ProjectStore, player: Player, side: "start" | "end") {
    const segment = segmentAt(player.segments, player.time);
    if (!segment) return;
    const at = toSource(segment, player.time);
    if (at - segment.clip.start < 0.1 || segment.clip.end - at < 0.1) return;
    patchClip(store, segment.clip.id, { [side]: at }, "");
    // The playhead stays on the picture it was on.
    player.seek(side === "start" ? segment.from : Math.max(segment.from, player.time - 0.001));
}

export type Copied = { kind: "clip"; item: Clip } | { kind: "zoom"; item: ZoomBlock } | { kind: "callout"; item: SaaSCallout } | { kind: "effect"; item: EffectBlock };

export function copy(store: ProjectStore, selection: Selection): Copied | null {
    const p = store.get();
    const find = <I extends { id: string }>(list: I[]) => list.find((i) => i.id === selection!.id);
    if (selection?.kind === "clip") { const item = find(p.clips); return item ? { kind: "clip", item } : null; }
    if (selection?.kind === "zoom") { const item = find(p.zoomBlocks); return item ? { kind: "zoom", item } : null; }
    if (selection?.kind === "callout") { const item = find(p.callouts); return item ? { kind: "callout", item } : null; }
    if (selection?.kind === "effect") { const item = find(p.effects ?? []); return item ? { kind: "effect", item } : null; }
    return null;
}

/** Clips go after the selected one, zooms and texts to the playhead. */
export function paste(store: ProjectStore, copied: Copied, player: Player, afterId?: string): Selection {
    if (copied.kind === "clip") return insertCopy(store, copied.item, afterId);
    const { item } = copied;
    const length = item.end - item.start;
    const start = Math.max(player.source.start, Math.min(player.sourceTime, player.sourceEnd - length));
    const moved = { id: newId(copied.kind), start, end: Math.min(player.sourceEnd, start + length) };
    if (copied.kind === "zoom") store.edit({ zoomBlocks: [...store.get().zoomBlocks, { ...copied.item, ...moved }].sort((a, b) => a.start - b.start) });
    else if (copied.kind === "effect") store.edit({ effects: [...(store.get().effects ?? []), { ...copied.item, ...moved }] });
    else store.edit({ callouts: [...store.get().callouts, { ...copied.item, ...moved }] });
    return { kind: copied.kind, id: moved.id };
}

export function addZoom(store: ProjectStore, player: Player, at = player.sourceTime): Selection {
    const source = sourceAt(player.sources, at);
    const end = sourceEnd(source);
    const start = Math.max(source.start, Math.min(at, end - 0.5));
    // Without a cursor there is nothing to follow.
    const aim = source.metadata.entries.length ? { mode: "auto" as const } : { mode: "fixed" as const, fixedX: 50, fixedY: 50 };
    const block: ZoomBlock = { id: newId("zoom"), start, end: Math.min(end, start + 3), scale: 2, ...aim };
    store.edit({ zoomBlocks: [...store.get().zoomBlocks, block].sort((a, b) => a.start - b.start) });
    return { kind: "zoom", id: block.id };
}

export function addCallout(store: ProjectStore, type: CalloutType, player: Player, extra: Partial<SaaSCallout> = {}): Selection {
    const { sourceTime: source, sourceEnd: duration } = player;
    const { callouts } = store.get();
    const step = callouts.filter((c) => c.type === "step-counter").length + 1;
    const start = Math.max(0, Math.min(source, duration - 0.5));
    const shape: Record<CalloutType, Partial<SaaSCallout>> = {
        "headline": { title: t("Başlık", "Headline"), subtitle: "", x: 50, y: 20 },
        "lower-third": { title: t("Ad ya da konu", "Name or title"), subtitle: t("Kısa açıklama", "Short description"), x: 50, y: 84 },
        "badge": { title: t("Etiket", "Label"), x: 50, y: 10 },
        "step-counter": { title: t(`Adım ${step}`, `Step ${step}`), stepNumber: step, x: 50, y: 10 },
        "terminal-card": { title: "npm run build", subtitle: "", x: 50, y: 78, width: 36, height: 14 },
        "highlight-box": { title: "", x: 38, y: 40, width: 24, height: 16 },
        "privacy-blur": { title: "", x: 38, y: 44, width: 24, height: 10 },
        "title": { title: t("Büyük yazı", "Title"), x: 50, y: 50, enter: { type: "blur", duration: 0.7 }, exit: { type: "blur", duration: 0.5 } },
        "image": { title: "", x: 50, y: 50, width: 24 },
        "video": {},
        "shape": { title: "", x: 50, y: 50, width: 24, height: 14, shape: "rectangle" },
    };
    const callout = { id: newId("callout"), type, start, end: Math.min(duration, start + 3), accentColor: "#7257ff", ...shape[type], ...extra } as SaaSCallout;
    store.edit({ callouts: [...callouts, callout] });
    // Step past the fade-in, so the new text can be seen right away.
    player.pause();
    player.seek(player.time + DEFAULT_ENTER.duration + 0.05);
    return { kind: "callout", id: callout.id };
}
