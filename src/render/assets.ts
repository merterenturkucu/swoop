import type { EditorSettings } from "../types/editor";
import type { CursorKind, SceneRenderer } from "./SceneRenderer";

const files = import.meta.glob<string>("../../resources/cursors/*.svg", { query: "?url", import: "default", eager: true });
/** Drawn, not pictures, so that they stay smooth at any zoom. */
export const cursorUrl = (name: string) => files[`../../resources/cursors/${name}.svg`];

const SETS: Record<EditorSettings["cursorStyle"], Record<CursorKind, string>> = {
    macos_normal: { arrow: "macos_normal", pointer: "macos_hand", text: "macos_ibeam" },
    windows_normal: { arrow: "windows_normal", pointer: "windows_hand", text: "windows_ibeam" },
    windows_dark: { arrow: "windows_dark", pointer: "windows_dark_hand", text: "windows_dark_ibeam" },
};

export async function loadImage(url: string): Promise<HTMLImageElement> {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = url;
    await img.decode();
    return img;
}

export async function loadCursors(renderer: SceneRenderer, style: EditorSettings["cursorStyle"]) {
    const set = SETS[style] ?? SETS.windows_normal;
    await Promise.all((Object.keys(set) as CursorKind[]).map(async (kind) => renderer.setCursorImage(kind, await loadImage(cursorUrl(set[kind])))));
}

const pictures = new Map<string, HTMLImageElement | null>();

/** A picture that lies on the video, or null while it is not loaded. */
export const layerImage = (url: string) => pictures.get(url) ?? null;

/** Loads the pictures that lie on the video. A missing file must not stop an export, so it is left out. */
export async function loadLayers(items: Array<{ src?: string }>): Promise<void> {
    const missing = [...new Set(items.map((i) => i.src).filter((s): s is string => !!s && !pictures.get(s)))];
    await Promise.all(missing.map(async (url) => pictures.set(url, await loadImage(url).catch(() => null))));
}

export async function loadBackground(renderer: SceneRenderer, url: string | null) {
    renderer.setBackgroundImage(url ? await loadImage(url) : null);
}
