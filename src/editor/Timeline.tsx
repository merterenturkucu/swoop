import { memo, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useProject, type ProjectStore } from "../project/store";
import { isFreeze, type Segment } from "../project/timeline";
import { sourceAt, sourceEnd } from "../project/sources";
import type { Clip, SaaSCallout } from "../types/editor";
import { drag, formatTime } from "../ui/controls";
import { Glide } from "../ui/Glide";
import { Filmstrip } from "./Filmstrip";
import { t } from "../ui/i18n";
import { addZoom, patchCallout, trimCallout, patchClip, patchEffect, patchZoom, type Selection } from "./actions";
import { EFFECT_NAMES } from "./EffectPanel";
import { CALLOUTS } from "./Panels";
import type { Player } from "./Player";

const PAD = 16; // room before 0:00
const CURVE_HEIGHT = 44;
export const MIN_SCALE = 4;
export const MAX_SCALE = 300;

interface Props {
    player: Player;
    store: ProjectStore;
    selection: Selection;
    onSelect: (s: Selection) => void;
    scale: number;
    onScale: (pxPerSecond: number) => void;
}

export function Timeline({ player, store, selection, onSelect, scale, onScale }: Props) {
    const project = useProject(store);
    const scroller = useRef<HTMLDivElement>(null);
    const playhead = useRef<HTMLDivElement>(null);
    // Changes when the clips or the camera path change, not on every frame.
    const segments = useSyncExternalStore(player.subscribe, () => player.segments);
    const reel = useSyncExternalStore(player.subscribe, () => player.reel);
    const total = player.total;
    const width = total * scale;

    useEffect(() => {
        const place = () => {
            const x = PAD + player.time * scale;
            playhead.current!.style.transform = `translateX(${x}px)`;
            const el = scroller.current!;
            if (player.playing && (x > el.scrollLeft + el.clientWidth - 40 || x < el.scrollLeft)) el.scrollLeft = x - 80;
        };
        place();
        return player.subscribe(place);
    }, [player, scale]);

    useEffect(() => {
        const el = scroller.current!;
        const wheel = (e: WheelEvent) => {
            e.preventDefault();
            if (!e.ctrlKey) {
                el.scrollLeft += e.deltaY + e.deltaX;
                return;
            }
            const next = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale * Math.exp(-e.deltaY * 0.002)));
            const x = e.clientX - el.getBoundingClientRect().left;
            const time = (el.scrollLeft + x - PAD) / scale;
            onScale(next);
            requestAnimationFrame(() => { el.scrollLeft = time * next + PAD - x; });
        };
        el.addEventListener("wheel", wheel, { passive: false });
        return () => el.removeEventListener("wheel", wheel);
    }, [scale, onScale]);

    const timeAt = (clientX: number) => {
        const el = scroller.current!;
        return (clientX - el.getBoundingClientRect().left + el.scrollLeft - PAD) / scale;
    };
    const scrub = (e: React.PointerEvent) => {
        player.pause();
        player.seek(timeAt(e.clientX));
        drag(e, (_x, _y, ev) => player.seek(timeAt(ev.clientX)));
    };

    /** Moves an item or one of its edges. Pointer distance counts in recording seconds of the clip it lies on. */
    const editRange = (e: React.PointerEvent, item: { id: string; start: number; end: number }, segment: Segment, kind: "zoom" | "callout" | "effect") => {
        e.stopPropagation();
        onSelect({ kind, id: item.id });
        const edge = (e.target as HTMLElement).dataset.edge;
        const patch = kind === "zoom" ? patchZoom : kind === "effect" ? patchEffect : patchCallout;
        const { start, end } = item;
        // An item stays inside its video, unless it already covers several.
        const own = sourceAt(player.sources, start);
        const [low, high] = end > sourceEnd(own) + 0.01 ? [0, player.duration] : [own.start, sourceEnd(own)];
        drag(e, (dx) => {
            const d = (dx / scale) * segment.speed;
            const range = edge === "start" ? { start: Math.max(low, Math.min(end - 0.3, start + d)) } : { end: Math.min(high, Math.max(start + 0.3, end + d)) };
            if (edge && kind === "callout") trimCallout(store, player, item as SaaSCallout, range);
            else if (edge) patch(store, item.id, range);
            else {
                const by = Math.max(low - start, Math.min(high - end, d));
                patch(store, item.id, { start: start + by, end: end + by });
            }
        });
    };

    const editClip = (e: React.PointerEvent, segment: Segment) => {
        e.stopPropagation();
        const { clip, speed } = segment;
        const edge = (e.target as HTMLElement).dataset.edge;
        onSelect({ kind: "clip", id: clip.id });
        const x = e.clientX;
        const own = sourceAt(player.sources, clip.start);
        drag(e, (dx, _dy, ev) => {
            if (edge && isFreeze(speed)) {
                // Its edges change how long the picture stays, not which part of the recording it is.
                const length = clip.end - clip.start;
                const wanted = length / speed + (dx / scale) * (edge === "end" ? 1 : -1);
                return patchClip(store, clip.id, { speed: length / Math.max(0.4, Math.min(10, wanted)) });
            }
            const d = (dx / scale) * speed;
            if (edge === "start") patchClip(store, clip.id, { start: Math.max(own.start, Math.min(clip.end - 0.2, clip.start + d)) });
            else if (edge === "end") patchClip(store, clip.id, { end: Math.min(sourceEnd(own), Math.max(clip.start + 0.2, clip.end + d)) });
            else reorder(store, player.segments, clip, timeAt(ev.clientX));
        }, (moved) => { if (!moved) player.seek(timeAt(x)); });
    };

    const pieces = <I extends { id: string; start: number; end: number }>(items: I[]) => segments.flatMap((s) =>
        items.filter((i) => i.end > s.clip.start && i.start < s.clip.end).map((item) => {
            const from = Math.max(item.start, s.clip.start);
            const to = Math.min(item.end, s.clip.end);
            return { item, segment: s, left: PAD + (s.from + (from - s.clip.start) / s.speed) * scale, width: ((to - from) / s.speed) * scale, first: from === item.start, last: to === item.end };
        }));

    // Texts shown at the same time get a row each, so every one stays reachable.
    const rowsOf = (items: Array<{ id: string; start: number; end: number }>) => {
        const rows = new Map<string, number>();
        const ends: number[] = [];
        for (const c of [...items].sort((a, b) => a.start - b.start)) {
            const free = ends.findIndex((end) => end <= c.start);
            const row = free < 0 ? ends.length : free;
            ends[row] = c.end;
            rows.set(c.id, row);
        }
        return { rows, height: Math.max(1, ends.length) * 29 - 3 };
    };
    const texts = project.callouts.filter((c) => c.type !== "video");
    const videos = project.callouts.filter((c) => c.type === "video");
    const { rows, height: textHeight } = rowsOf(texts);
    const { rows: videoRows, height: videoHeight } = rowsOf(videos);
    const effects = project.effects ?? [];
    const { rows: effectRows, height: effectHeight } = rowsOf(effects);

    const isOn = (kind: string, id: string) => selection?.kind === kind && selection.id === id;

    return (
        <div className="timeline" ref={scroller}>
            <div className="tracks" data-glide style={{ width: width + PAD * 2 }} onPointerDown={() => onSelect(null)}>
                <Ruler total={total} scale={scale} onPointerDown={scrub} />

                {videos.length > 0 && (
                    <div className="track callouts" style={{ height: videoHeight }}>
                        {pieces(videos).map((p) => (
                            <div key={p.item.id + p.segment.clip.id} className="block callout video" aria-selected={isOn("callout", p.item.id)} style={{ left: p.left, width: p.width, top: videoRows.get(p.item.id)! * 29 }}
                                onPointerDown={(e) => editRange(e, p.item, p.segment, "callout")}>
                                {p.first && <i data-edge="start" />}{p.last && <i data-edge="end" />}
                                <span>{p.item.title || CALLOUTS.video()}</span>
                            </div>
                        ))}
                    </div>
                )}
                <div className="track clips">
                    {segments.map((s) => (
                        <div key={s.clip.id} className="clip" data-import={sourceAt(player.sources, s.clip.start).start > 0 || undefined} aria-selected={isOn("clip", s.clip.id)} style={{ left: PAD + s.from * scale, width: Math.max(4, (s.to - s.from) * scale - 2) }} onPointerDown={(e) => editClip(e, s)}>
                            <Filmstrip source={sourceAt(player.sources, s.clip.start)} clip={s.clip} width={(s.to - s.from) * scale} />
                            <i data-edge="start" /><i data-edge="end" />
                            <span>{player.sources.length > 1 && <em>{sourceAt(player.sources, s.clip.start).name}</em>}{formatTime(s.to - s.from)}{isFreeze(s.speed) ? <b>{t("Donmuş", "Freeze")}</b> : s.speed !== 1 && <b>{+s.speed.toFixed(2)}×</b>}</span>
                        </div>
                    ))}
                </div>

                <div className="track zooms" title={t("Zoom eklemek için çift tıkla", "Double-click to add a zoom")}
                    onDoubleClick={(e) => {
                        const time = timeAt(e.clientX);
                        const s = segments.find((q) => time >= q.from && time < q.to);
                        if (s) onSelect(addZoom(store, player, s.clip.start + (time - s.from) * s.speed));
                    }}>
                    {pieces(project.zoomBlocks).map((p) => (
                        <div key={p.item.id + p.segment.clip.id} className="block zoom" aria-selected={isOn("zoom", p.item.id)} style={{ left: p.left, width: p.width }}
                            onPointerDown={(e) => editRange(e, p.item, p.segment, "zoom")} onDoubleClick={(e) => e.stopPropagation()}>
                            {p.first && <i data-edge="start" />}{p.last && <i data-edge="end" />}
                            <span>{p.item.scale.toFixed(1)}{p.item.scaleTo !== undefined && ` → ${p.item.scaleTo.toFixed(1)}`}×</span>
                        </div>
                    ))}
                    <Curve segments={segments} reel={reel} scale={scale} width={width} />
                </div>

                <div className="track callouts" style={{ height: textHeight }}>
                    {pieces(texts).map((p) => (
                        <div key={p.item.id + p.segment.clip.id} className="block callout" aria-selected={isOn("callout", p.item.id)} style={{ left: p.left, width: p.width, top: rows.get(p.item.id)! * 29 }}
                            onPointerDown={(e) => editRange(e, p.item, p.segment, "callout")}>
                            {p.first && <i data-edge="start" />}{p.last && <i data-edge="end" />}
                            <span>{p.item.title || CALLOUTS[p.item.type]()}</span>
                        </div>
                    ))}
                </div>
                {effects.length > 0 && (
                    <div className="track effects" style={{ height: effectHeight }}>
                        {pieces(effects).map((p) => (
                            <div key={p.item.id + p.segment.clip.id} className="block effect" aria-selected={isOn("effect", p.item.id)} style={{ left: p.left, width: p.width, top: effectRows.get(p.item.id)! * 29 }}
                                onPointerDown={(e) => editRange(e, p.item, p.segment, "effect")}>
                                {p.first && <i data-edge="start" />}{p.last && <i data-edge="end" />}
                                <span>{EFFECT_NAMES[p.item.type]()}</span>
                            </div>
                        ))}
                    </div>
                )}
                {project.music && <div className="track music"><div style={{ left: PAD, width: total * scale }}>{project.music.name}</div></div>}
                <Glide />
                <div className="playhead" ref={playhead}><div onPointerDown={(e) => { e.stopPropagation(); scrub(e); }} /></div>
            </div>
        </div>
    );
}

function reorder(store: ProjectStore, segments: Segment[], clip: Clip, time: number) {
    const from = segments.findIndex((s) => s.clip.id === clip.id);
    const target = segments.findIndex((s) => time >= s.from && time < s.to);
    if (target < 0 || target === from) return;
    // Swap only past the middle of the neighbour, otherwise clips of unequal length flicker back and forth.
    const middle = (segments[target].from + segments[target].to) / 2;
    if ((target > from && time < middle) || (target < from && time > middle)) return;
    const clips = [...store.get().clips];
    clips.splice(target, 0, ...clips.splice(from, 1));
    store.edit({ clips }, `order:${clip.id}`);
}

const Ruler = memo(function Ruler({ total, scale, onPointerDown }: { total: number; scale: number; onPointerDown: (e: React.PointerEvent) => void }) {
    const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => s * scale >= 64) ?? 1200;
    return (
        <div className="ruler" onPointerDown={(e) => { e.stopPropagation(); onPointerDown(e); }}>
            {Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => <span key={i} style={{ left: PAD + i * step * scale }}>{formatTime(i * step, step < 1)}</span>)}
        </div>
    );
});

/** The camera's real zoom over time, taken from the same path the video is drawn with. */
const Curve = memo(function Curve({ segments, reel, scale, width }: { segments: Segment[]; reel: Player["reel"]; scale: number; width: number }) {
    const d = useMemo(() => {
        const step = Math.max(2, width / 4000);
        const points: string[] = [];
        for (const s of segments) {
            const end = (s.to - s.from) * scale;
            const { engine, start } = reel.at(s.clip.start);
            for (let x = 0; ; x += step) {
                const at = Math.min(x, end);
                const zoom = engine.cameraTrack.sample(s.clip.start - start + (at / scale) * s.speed).zoom;
                const y = CURVE_HEIGHT - 3 - (Math.min(zoom - 1, 2) / 2) * (CURVE_HEIGHT - 8);
                points.push(`${(PAD + s.from * scale + at).toFixed(1)} ${y.toFixed(1)}`);
                if (at === end) break;
            }
        }
        return `M${points.join("L")}`;
    }, [segments, reel, scale, width]);
    return (
        <svg className="curve" width={width + PAD * 2} height={CURVE_HEIGHT} aria-hidden="true">
            <path className="area" d={`${d}L${PAD + width} ${CURVE_HEIGHT}L${PAD} ${CURVE_HEIGHT}Z`} />
            <path className="line" d={d} />
        </svg>
    );
});
