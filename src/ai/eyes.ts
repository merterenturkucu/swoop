import { buildReel } from "../editor/buildEngine";
import type { Library } from "../project/library";
import { layerRuns, layerSource, layerTime, runAt, videoLayers } from "../project/layers";
import { sourceAt, type Source } from "../project/sources";
import { FrameSource } from "../export/frameSource";
import type { Project } from "../project/store";
import { layout, toOutput } from "../project/timeline";
import { loadBackground, loadCursors, loadLayers } from "../render/assets";
import { composeScene, heldPicture } from "../render/composeScene";
import { SceneRenderer } from "../render/SceneRenderer";
import { getCanonicalStageDimensions } from "../render/stage";
import { cursorAt, type Change } from "./activity";

export interface Crop { x: number; y: number; width: number; height: number }
export interface Cell { t: number; note: string }

const SHEET = 1568; // the widest picture current models take without shrinking it
const GAP = 8;
const CAPTION = 30;
const GRID_W = 96;
const GRID_H = 54;

type Ctx = OffscreenCanvasRenderingContext2D;

/** Shows the video to models that can only see pictures. Has its own decoder, so the user's playhead never moves. */
export class Eyes {
    private files = new Map<string, FrameSource>();
    private renderer: SceneRenderer | null = null;
    private canvas = new OffscreenCanvas(2, 2);
    private loaded = "";
    private found = new Map<string, Change[]>();

    constructor(private library: Library, private sources: () => Source[]) {}

    private async picture(t: number): Promise<VideoFrame> {
        const source = sourceAt(this.sources(), t);
        let file = this.files.get(source.id);
        if (!file) {
            // Hardware decoders are few.
            if (this.files.size > 2) { const [id, old] = this.files.entries().next().value!; old.close(); this.files.delete(id); }
            this.files.set(source.id, (file = await FrameSource.open(source.url)));
        }
        const at = Math.max(0, Math.min(source.duration - 0.02, t - source.start));
        file.seek(at);
        return file.at(at);
    }

    /** Where and when the picture changes. */
    async changes(): Promise<Change[]> {
        const out: Change[] = [];
        for (const s of this.sources()) out.push(...(await this.changesIn(s)).map((c) => ({ ...c, start: c.start + s.start, end: c.end + s.start })));
        return out;
    }

    /** The same for one video, in seconds of its file. Measured once. */
    async changesIn(source: Source): Promise<Change[]> {
        const known = this.found.get(source.id);
        if (known) return known;
        const { duration, url } = source;
        // Decoding every picture of a long recording would take minutes.
        let quick = duration > 90 ? await FrameSource.openKeyframes(url) : null;
        if (quick && quick.pictures < duration / 3) { quick.close(); quick = null; }
        const step = quick ? Math.max(1, duration / 3600) : Math.max(0.25, duration / 600);
        const ctx = new OffscreenCanvas(GRID_W, GRID_H).getContext("2d", { willReadFrequently: true })!;
        ctx.imageSmoothingQuality = "high"; // small letters would fall between the samples otherwise
        const steps: Array<{ t: number; cells: number[] }> = [];
        const busy = new Uint16Array(GRID_W * GRID_H);
        let count = 0;
        let last: Uint8ClampedArray | null = null;
        for (let t = 0; t < duration; t += step) {
            ctx.drawImage(quick ? await quick.at(t) : await this.picture(source.start + t), 0, 0, GRID_W, GRID_H);
            const now = ctx.getImageData(0, 0, GRID_W, GRID_H).data;
            if (last) {
                const cells: number[] = [];
                for (let i = 0; i < now.length; i += 4) {
                    if (Math.max(Math.abs(now[i] - last[i]), Math.abs(now[i + 1] - last[i + 1]), Math.abs(now[i + 2] - last[i + 2])) < 14) continue;
                    cells.push(i / 4);
                    busy[i / 4]++;
                }
                steps.push({ t, cells });
                count++;
            }
            last = now;
        }
        // A blinking caret, a clock or a small animation that never rests says nothing about what happens.
        const restless = (cell: number) => count >= 24 && busy[cell] > count * 0.3;
        const out: Change[] = [];
        for (const { t, cells } of steps) {
            const real = cells.filter((c) => !restless(c));
            if (real.length < 2) continue;
            let [l, u, r, b] = [GRID_W, GRID_H, 0, 0];
            for (const c of real) {
                const x = c % GRID_W;
                const y = Math.floor(c / GRID_W);
                l = Math.min(l, x); r = Math.max(r, x + 1); u = Math.min(u, y); b = Math.max(b, y + 1);
            }
            const amount = real.length / (GRID_W * GRID_H);
            const box: Change["box"] = [(l / GRID_W) * 100, (u / GRID_H) * 100, (r / GRID_W) * 100, (b / GRID_H) * 100];
            const prev = out[out.length - 1];
            if (prev && t - step - prev.end < step * 0.5) {
                prev.end = t;
                prev.amount = Math.max(prev.amount, amount);
                prev.box = [Math.min(prev.box[0], box[0]), Math.min(prev.box[1], box[1]), Math.max(prev.box[2], box[2]), Math.max(prev.box[3], box[3])];
            } else out.push({ start: t - step, end: t, amount, box });
        }
        quick?.close();
        this.found.set(source.id, out);
        return out;
    }

    /** A sheet of pictures, each with its time written above it. */
    async sheet(cells: Cell[], project: Project, options: { view: "recording" | "result"; crop?: Crop; grid?: boolean }): Promise<string> {
        const result = options.view === "result";
        const stage = getCanonicalStageDimensions(project.settings.aspectRatio);
        const crop = options.crop ?? { x: 0, y: 0, width: 100, height: 100 };
        const first = await this.picture(cells[0].t);
        const whole = result ? stage : { width: first.displayWidth, height: first.displayHeight };
        const aspect = (whole.width * crop.width) / (whole.height * crop.height);
        const columns = cells.length === 1 ? 1 : cells.length <= 6 || aspect > 2.2 ? (aspect < 0.8 ? 3 : 2) : aspect < 0.8 ? 4 : 3;
        const used = Math.min(columns, cells.length);
        const w = Math.min(Math.floor((SHEET - GAP * (used - 1)) / used), Math.floor(1400 * aspect));
        const h = Math.max(24, Math.round(w / aspect));
        const rows = Math.ceil(cells.length / used);
        const canvas = new OffscreenCanvas(used * w + GAP * (used - 1), rows * (h + CAPTION + GAP) - GAP);
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "#101014";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.imageSmoothingQuality = "high";
        if (result) await this.prepare(project);
        const reel = result ? buildReel(project, this.sources(), this.library) : null;
        const segments = layout(project.clips);

        for (const [i, cell] of cells.entries()) {
            const x = (i % used) * (w + GAP);
            const y = Math.floor(i / used) * (h + CAPTION + GAP);
            const segment = segments.find((s) => cell.t >= s.clip.start - 0.001 && cell.t <= s.clip.end + 0.001);
            const held = result && segment ? heldPicture(segments, segment, cell.t) : null;
            if (held !== null) this.renderer!.holdPicture(await this.picture(held));
            // Copied one after the other, before the main picture: the next one may come from the same decoder.
            if (result && segment) for (const item of videoLayers(project.callouts)) {
                const source = layerSource(this.sources(), item.from);
                const at = toOutput(segment, cell.t);
                const run = source && runAt(layerRuns(item, segments), at);
                if (run) this.renderer!.setLayer(item.id, await this.picture(layerTime(run, at, source)));
            }
            const frame = await this.picture(cell.t);
            const caption = `${cell.t.toFixed(2)} s   ${segment ? `finished ${toOutput(segment, cell.t).toFixed(2)} s` : "CUT OUT"}${cell.note ? `   ${cell.note}` : ""}`;
            ctx.fillStyle = "#ffffff";
            ctx.font = "600 19px 'Segoe UI'";
            ctx.textBaseline = "middle";
            ctx.fillText(caption, x + 6, y + CAPTION / 2, w - 12);
            ctx.save();
            ctx.beginPath();
            ctx.rect(x, y + CAPTION, w, h);
            ctx.clip();
            const kx = w / crop.width;
            let ky = h / crop.height;
            ctx.translate(x, y + CAPTION);
            if (!result) {
                // Another video may have another shape. It keeps its proportions and fits into the cell.
                const own = (frame.displayHeight / frame.displayWidth) * kx;
                if (Math.abs(own / ky - 1) > 0.02) {
                    const k = Math.min(1, ky / own);
                    ctx.scale(k, k);
                    ky = own;
                }
            }
            // kx and ky are the pixels of one percent of the whole picture.
            ctx.translate(-crop.x * kx, -crop.y * ky);
            if (!result) {
                ctx.drawImage(frame, 0, 0, 100 * kx, 100 * ky);
                this.drawCursor(ctx, cell.t, kx, ky);
            } else if (segment) {
                this.renderer!.updateVideoFrame(frame);
                this.renderer!.render(composeScene(reel!, project, segments, segment, cell.t));
                ctx.drawImage(this.canvas, 0, 0, 100 * kx, 100 * ky);
            }
            if (options.grid) drawGrid(ctx, crop, kx, ky);
            ctx.restore();
        }
        const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.86 });
        return base64(new Uint8Array(await blob.arrayBuffer()));
    }

    private async prepare(project: Project) {
        const { aspectRatio, cursorStyle, customBackground } = project.settings;
        await loadLayers(project.callouts);
        const { width, height } = getCanonicalStageDimensions(aspectRatio);
        if (this.canvas.width !== width || this.canvas.height !== height || !this.renderer) {
            this.renderer?.destroy();
            this.canvas = new OffscreenCanvas(width, height);
            this.renderer = new SceneRenderer(this.canvas);
            this.loaded = "";
        }
        const wanted = `${cursorStyle}|${customBackground}`;
        if (wanted !== this.loaded) {
            await Promise.all([loadCursors(this.renderer, cursorStyle), loadBackground(this.renderer, customBackground).catch(() => {})]);
            this.loaded = wanted;
        }
    }

    /** The recording itself has no cursor in it; Swoop draws it later. */
    private drawCursor(ctx: Ctx, t: number, kx: number, ky: number) {
        const source = sourceAt(this.sources(), t);
        const { entries, resolution } = source.metadata;
        const local = t - source.start;
        const e = cursorAt(entries, local);
        if (!e || !resolution?.[0]) return;
        const x = (e.cursor_x / resolution[0]) * 100 * kx;
        const y = (e.cursor_y / resolution[1]) * 100 * ky;
        const clicked = this.library.clicks(source.id).some((c) => local >= c.t - 0.05 && local - c.t < 0.35);
        ctx.lineWidth = 5;
        ctx.strokeStyle = "#000";
        ctx.beginPath();
        ctx.arc(x, y, 13, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = 3;
        ctx.strokeStyle = clicked ? "#ff2d55" : "#ffe600";
        ctx.stroke();
        ctx.fillStyle = ctx.strokeStyle;
        ctx.beginPath();
        ctx.arc(x, y, clicked ? 8 : 2.5, 0, Math.PI * 2);
        ctx.fill();
    }

    destroy() {
        for (const f of this.files.values()) f.close();
        this.files.clear();
        this.renderer?.destroy();
        this.renderer = null;
    }
}

/** Numbered lines, so positions can be read off instead of guessed. */
function drawGrid(ctx: Ctx, crop: Crop, kx: number, ky: number) {
    const step = Math.max(crop.width, crop.height) > 50 ? 10 : Math.max(crop.width, crop.height) > 20 ? 5 : 2;
    ctx.font = "600 15px 'Segoe UI'";
    ctx.textBaseline = "top";
    const line = (x0: number, y0: number, x1: number, y1: number) => {
        ctx.strokeStyle = "rgba(0,0,0,0.55)";
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        ctx.strokeStyle = "rgba(0,255,200,0.75)";
        ctx.lineWidth = 1;
        ctx.stroke();
    };
    const label = (text: string, x: number, y: number) => {
        const wide = ctx.measureText(text).width + 6;
        ctx.fillStyle = "rgba(0,0,0,0.75)";
        ctx.fillRect(x, y, wide, 18);
        ctx.fillStyle = "#00ffc8";
        ctx.fillText(text, x + 3, y + 1);
    };
    const top = crop.y * ky;
    const left = crop.x * kx;
    const start = (v: number) => Math.ceil((v + 0.01) / step) * step;
    for (let v = start(crop.x); v < crop.x + crop.width - 0.01; v += step) { line(v * kx, top, v * kx, top + crop.height * ky); label(`x${v}`, v * kx + 2, top + 1); }
    for (let v = start(crop.y); v < crop.y + crop.height - 0.01; v += step) { line(left, v * ky, left + crop.width * kx, v * ky); label(`y${v}`, left + 1, v * ky + 2); }
}

function base64(bytes: Uint8Array): string {
    let s = "";
    for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(s);
}
