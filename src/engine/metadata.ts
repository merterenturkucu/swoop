import { MetadataEntry, RecordingMetadata } from "../types/editor";

export interface NormalizedSample {
    t: number;
    x: number; // 0..100 percentage
    y: number; // 0..100 percentage
    pixelX: number;
    pixelY: number;
    cursorState: string;
    cursorType: string;
    isClicked: boolean;
    clickType: string | null;
    isTyping: boolean;
}

export interface NormalizedMetadata {
    entries: NormalizedSample[];
    duration: number;
    resolution: [number, number];
    fps: number;
    scrollEvents: Array<{ t: number; rotation: number; x: number; y: number }>;
    keystrokes: Array<{ t: number; keys: string }>;
}

/**
 * Normalizes both v1 and v2 recording metadata into a single consistent structure.
 */
export function normalizeMetadata(raw: RecordingMetadata | null): NormalizedMetadata {
    if (!raw || !raw.entries || raw.entries.length === 0) {
        return {
            entries: [],
            duration: raw?.duration || 0,
            resolution: raw?.resolution || [1920, 1080],
            fps: raw?.fps || 60,
            scrollEvents: raw?.scroll_events || [],
            keystrokes: raw?.keystrokes || [],
        };
    }

    const [resW, resH] = raw.resolution && raw.resolution[0] > 0 ? raw.resolution : [1920, 1080];
    const duration = raw.duration || raw.entries[raw.entries.length - 1].t || 30;
    const fps = raw.fps || 60;
    const scrollEvents = raw.scroll_events || [];
    const keystrokes = raw.keystrokes || [];

    const samples: NormalizedSample[] = raw.entries.map((e: MetadataEntry) => {
        const isClicked = Boolean(e.click || e.cursor_state === "Clicked" || e.cursor_state === "RightClicked");
        const clickType = e.click_type || (e.cursor_state === "RightClicked" ? "right" : (isClicked ? "left" : null));
        const cursorType = (e as any).cursor_type || (e.cursor_state === "Pointer" ? "pointer" : "arrow");
        const isTyping = Boolean((e as any).is_typing);

        return {
            t: e.t,
            x: (e.cursor_x / resW) * 100,
            y: (e.cursor_y / resH) * 100,
            pixelX: e.cursor_x,
            pixelY: e.cursor_y,
            cursorState: e.cursor_state || "Normal",
            cursorType,
            isClicked,
            clickType,
            isTyping,
        };
    });

    return {
        entries: samples,
        duration,
        resolution: [resW, resH],
        fps,
        scrollEvents,
        keystrokes,
    };
}
