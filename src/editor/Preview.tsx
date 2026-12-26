import { useEffect, useRef, useSyncExternalStore } from "react";
import type { ProjectStore } from "../project/store";
import { useProject } from "../project/store";
import { getCanonicalStageDimensions } from "../render/stage";
import { drag } from "../ui/controls";
import { itemAt } from "../render/callouts";
import { EFFECTS } from "../render/effects";
import { patchEffect, patchZoom, setPose, type Selection } from "./actions";
import type { Player } from "./Player";

const clamp = (v: number) => Math.max(0, Math.min(100, v));

export function Preview({ player, store, selection }: { player: Player; store: ProjectStore; selection: Selection }) {
    const project = useProject(store);
    const playing = useSyncExternalStore(player.subscribe, () => player.playing);
    const frame = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const { width, height } = getCanonicalStageDimensions(project.settings.aspectRatio);

    useEffect(() => {
        void player.attach(canvas.current!);
    }, [player]);

    // The canvas has exactly as many pixels as it covers on screen, up to 1620p.
    useEffect(() => {
        const box = frame.current!;
        const el = canvas.current!;
        const fit = () => {
            const k = Math.min(box.clientWidth / width, box.clientHeight / height);
            if (k <= 0) return;
            el.style.width = `${width * k}px`;
            el.style.height = `${height * k}px`;
            const density = Math.min(1.5, k * devicePixelRatio);
            const w = Math.round(width * density);
            const h = Math.round(height * density);
            if (el.width !== w || el.height !== h) {
                el.width = w;
                el.height = h;
            }
            player.invalidate();
        };
        const ro = new ResizeObserver(fit);
        ro.observe(box);
        fit();
        return () => ro.disconnect();
    }, [player, width, height]);

    const callout = selection?.kind === "callout" ? project.callouts.find((c) => c.id === selection.id) : undefined;
    const block = selection?.kind === "zoom" ? project.zoomBlocks.find((b) => b.id === selection.id) : undefined;
    const effect = selection?.kind === "effect" ? project.effects?.find((e) => e.id === selection.id) : undefined;
    const points = effect && EFFECTS[effect.type].params;
    const aiming = block?.mode === "fixed" || points?.includes("y");

    const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const view = player.renderer?.view;
        if (!view) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const unit = view.stageWidth / rect.width;
        if (effect && points?.includes("y")) {
            const place = (ev: { clientX: number; clientY: number }) => patchEffect(store, effect.id, {
                ...(points.includes("x") && { x: Math.round(clamp(((ev.clientX - rect.left) / rect.width) * 100)) }), y: Math.round(clamp(((ev.clientY - rect.top) / rect.height) * 100)),
            });
            place(e);
            drag(e, (_x, _y, ev) => place(ev));
            return;
        }
        if (block && aiming) {
            const sx = ((e.clientX - rect.left) * unit - view.stageWidth / 2) / view.zoom + view.camX;
            const sy = ((e.clientY - rect.top) * unit - view.stageHeight / 2) / view.zoom + view.camY;
            patchZoom(store, block.id, { fixedX: Math.round(clamp(((sx - view.x) / view.width) * 100)), fixedY: Math.round(clamp(((sy - view.y) / view.height) * 100)) });
            return;
        }
        if (!callout) return;
        // These two are attached to the recording, the others to the frame of the video.
        const onRecording = callout.type === "highlight-box" || callout.type === "privacy-blur";
        const perX = onRecording ? unit / view.zoom / view.width : unit / view.stageWidth;
        const perY = onRecording ? unit / view.zoom / view.height : unit / view.stageHeight;
        player.pause();
        const from = itemAt(callout, player.sourceTime - callout.start);
        drag(e, (dx, dy) => setPose(store, player, callout, { x: clamp(from.x + dx * perX * 100), y: clamp(from.y + dy * perY * 100) }));
    };

    return (
        <div className="preview" ref={frame}>
            <div className="finder" data-playing={playing || undefined}>
            <canvas ref={canvas} onPointerDown={down} onClick={() => { if (!callout && !aiming) player.toggle(); }}
                style={{ cursor: aiming ? "crosshair" : callout ? "move" : "default" }} />
            <i /><i /><i /><i />
            </div>
        </div>
    );
}
