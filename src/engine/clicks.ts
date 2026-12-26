import type { ClickEvent, RecordingMetadata } from "../types/editor";

/** One event per press, however long the button was held. Positions are percent of the recording. */
export function clickEvents(metadata: RecordingMetadata): ClickEvent[] {
    const [w, h] = metadata.resolution;
    const out: ClickEvent[] = [];
    let held = false;
    for (const e of metadata.entries) {
        const pressed = Boolean(e.click || e.cursor_state === "Clicked" || e.cursor_state === "RightClicked");
        if (pressed && !held) {
            out.push({ t: e.t, x: (e.cursor_x / w) * 100, y: (e.cursor_y / h) * 100, type: e.click_type || (e.cursor_state === "RightClicked" ? "right" : "left") });
        }
        held = pressed;
    }
    return out;
}
