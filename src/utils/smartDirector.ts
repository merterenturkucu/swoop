import type { RecordingMetadata } from "../types/editor";

export interface IdleSegment {
    start: number;
    end: number;
    duration: number;
}

/**
 * Scans metadata entries, scroll events, and typing states to locate dead-air segments
 * where cursor movement stays under 1.5% of stage dimensions with no clicks/typing/scrolls.
 */
export function detectIdleSegments(
    metadata: RecordingMetadata | null,
    minIdleSec: number = 2.5
): IdleSegment[] {
    if (!metadata || !metadata.entries || metadata.entries.length < 2) return [];

    const [rw, rh] = metadata.resolution && metadata.resolution[0] > 0 ? metadata.resolution : [1920, 1080];
    const entries = metadata.entries;
    const scrollEvents = metadata.scroll_events || [];
    const totalDuration = metadata.duration || entries[entries.length - 1].t;

    const segments: IdleSegment[] = [];
    let anchorX = (entries[0].cursor_x / rw) * 100;
    let anchorY = (entries[0].cursor_y / rh) * 100;
    let idleStart = entries[0].t;

    let scrollPtr = 0;

    for (let i = 1; i < entries.length; i++) {
        const e = entries[i];
        // An entry is only written when something changes: between two typing entries someone typed all the time.
        if (e.is_typing && entries[i - 1].is_typing) {
            idleStart = e.t;
            continue;
        }
        const x = (e.cursor_x / rw) * 100;
        const y = (e.cursor_y / rh) * 100;
        const dist = Math.hypot(x - anchorX, y - anchorY);

        while (scrollPtr < scrollEvents.length && scrollEvents[scrollPtr].t < e.t - 0.3) {
            scrollPtr++;
        }
        const nearScroll =
            scrollPtr < scrollEvents.length &&
            Math.abs(scrollEvents[scrollPtr].t - e.t) <= 0.35;

        const isActive =
            Boolean(e.click || e.cursor_state === "Clicked" || e.cursor_state === "RightClicked") ||
            Boolean(e.is_typing) ||
            nearScroll ||
            dist >= 1.5;

        if (isActive) {
            const idleEnd = e.t;
            if (idleEnd - idleStart >= minIdleSec) {
                segments.push({
                    start: Number(idleStart.toFixed(2)),
                    end: Number(idleEnd.toFixed(2)),
                    duration: Number((idleEnd - idleStart).toFixed(2)),
                });
            }
            anchorX = x;
            anchorY = y;
            idleStart = e.t;
        }
    }

    const tailEnd = Math.max(totalDuration, entries[entries.length - 1].t);
    if (tailEnd - idleStart >= minIdleSec) {
        segments.push({
            start: Number(idleStart.toFixed(2)),
            end: Number(tailEnd.toFixed(2)),
            duration: Number((tailEnd - idleStart).toFixed(2)),
        });
    }

    return segments;
}
