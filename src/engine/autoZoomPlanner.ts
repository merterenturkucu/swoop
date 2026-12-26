import { NormalizedMetadata } from "./metadata";
import { ZoomBlock, ZoomTrackingMode } from "../types/editor";

export interface AutoZoomPlannerConfig {
    maxScale?: number;
    typingScale?: number;
    scrollScale?: number;
    minClusterDuration?: number;
    mergeGapThreshold?: number;
}

/**
 * Intelligent activity-based automatic zoom block planner.
 * Features ScreenStudio-grade subtle input typing detection with smooth focus,
 * scroll-burst Y-scroll framing, and action click clustering.
 */
export function planAutoZoomBlocks(
    metadata: NormalizedMetadata,
    config: AutoZoomPlannerConfig = {}
): ZoomBlock[] {
    const entries = metadata.entries;
    const duration = metadata.duration;
    if (entries.length === 0 || duration <= 2) {
        return [];
    }

    const maxScale = config.maxScale || 2.0;
    const typingScale = config.typingScale || 1.30; // Screen Studio signature gentle zoom for text inputs
    const scrollScale = config.scrollScale || 1.45;
    const mergeGap = config.mergeGapThreshold || 1.8;

    // -------------------------------------------------------------
    // 1. Detect Dedicated Input Typing Bursts
    // -------------------------------------------------------------
    interface TypingSession {
        start: number;
        end: number;
        positions: Array<{ x: number; y: number }>;
    }

    const typingSessions: TypingSession[] = [];
    let curSession: TypingSession | null = null;

    for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const isTypingNow = Boolean(e.isTyping || (e.cursorType === "text" && entries[Math.min(entries.length - 1, i + 1)]?.isTyping));

        if (isTypingNow) {
            if (!curSession) {
                // If previous entry was a click within 0.8s near this position, include it as field focus
                let startTime = e.t;
                if (i > 0 && (entries[i - 1].isClicked || entries[i - 1].cursorType === "text") && (e.t - entries[i - 1].t) <= 0.8) {
                    startTime = entries[i - 1].t;
                }
                curSession = {
                    start: startTime,
                    end: e.t,
                    positions: [{ x: e.x, y: e.y }],
                };
            } else {
                curSession.end = e.t;
                curSession.positions.push({ x: e.x, y: e.y });
            }
        } else if (curSession) {
            // Check if typing resumes within 1.2s (word pause during typing)
            const gap = e.t - curSession.end;
            if (gap > 1.2) {
                if (curSession.end - curSession.start >= 0.25) {
                    typingSessions.push(curSession);
                }
                curSession = null;
            }
        }
    }
    if (curSession && (curSession.end - curSession.start >= 0.25)) {
        typingSessions.push(curSession);
    }

    // -------------------------------------------------------------
    // 2. Collect Click Activity Events
    // -------------------------------------------------------------
    const activityEvents: Array<{ t: number; x: number; y: number; weight: number }> = [];

    let prevClicked = false;
    for (const e of entries) {
        if (e.isClicked) {
            // Check if this click is already part of an input typing session
            const insideTyping = typingSessions.some(
                (s) => e.t >= s.start - 0.5 && e.t <= s.end + 0.5
            );
            if (!insideTyping && (!prevClicked || e.clickType)) {
                activityEvents.push({ t: e.t, x: e.x, y: e.y, weight: 1.0 });
            }
        }
        prevClicked = e.isClicked;
    }

    activityEvents.sort((a, b) => a.t - b.t);

    // -------------------------------------------------------------
    // 3. Cluster Regular Click Actions
    // -------------------------------------------------------------
    const clusters: Array<typeof activityEvents> = [];
    if (activityEvents.length > 0) {
        let currentCluster: typeof activityEvents = [activityEvents[0]];
        for (let i = 1; i < activityEvents.length; i++) {
            const ev = activityEvents[i];
            const lastEv = currentCluster[currentCluster.length - 1];

            const dt = ev.t - lastEv.t;
            const dx = ev.x - lastEv.x;
            const dy = ev.y - lastEv.y;
            const dist = Math.sqrt(dx * dx + dy * dy);

            if (dt <= 2.5 && dist <= 35) {
                currentCluster.push(ev);
            } else {
                clusters.push(currentCluster);
                currentCluster = [ev];
            }
        }
        clusters.push(currentCluster);
    }

    // -------------------------------------------------------------
    // 4. Generate ZoomBlocks (Typing Subtle Zooms + Click Action Zooms)
    // -------------------------------------------------------------
    const rawBlocks: ZoomBlock[] = [];

    // A. Generate gentle typing zoom blocks (Screen Studio style)
    for (let i = 0; i < typingSessions.length; i++) {
        const ts = typingSessions[i];
        const start = Math.max(0, ts.start - 0.45);
        const end = Math.min(duration, ts.end + 1.4);

        let sumX = 0;
        let sumY = 0;
        for (const p of ts.positions) {
            sumX += p.x;
            sumY += p.y;
        }
        const avgX = ts.positions.length > 0 ? sumX / ts.positions.length : 50;
        const avgY = ts.positions.length > 0 ? sumY / ts.positions.length : 50;

        rawBlocks.push({
            id: `zoom-typing-${i}-${Date.now()}`,
            start: Number(start.toFixed(2)),
            end: Number(end.toFixed(2)),
            scale: typingScale, // Subtle / gentle focus on input field!
            mode: "auto" as ZoomTrackingMode,
            fixedX: Number(avgX.toFixed(1)),
            fixedY: Number(avgY.toFixed(1)),
        });
    }

    // B. Generate standard action click zoom blocks
    for (let i = 0; i < clusters.length; i++) {
        const c = clusters[i];
        const firstT = c[0].t;
        const lastT = c[c.length - 1].t;

        const start = Math.max(0, firstT - 0.65);
        const end = Math.min(duration, lastT + 1.8);

        let sumX = 0;
        let sumY = 0;
        let totalW = 0;
        for (const pt of c) {
            sumX += pt.x * pt.weight;
            sumY += pt.y * pt.weight;
            totalW += pt.weight;
        }

        const avgX = totalW > 0 ? sumX / totalW : 50;
        const avgY = totalW > 0 ? sumY / totalW : 50;

        rawBlocks.push({
            id: `zoom-click-${i}-${Date.now()}`,
            start: Number(start.toFixed(2)),
            end: Number(end.toFixed(2)),
            scale: maxScale,
            mode: "auto" as ZoomTrackingMode,
            fixedX: Number(avgX.toFixed(1)),
            fixedY: Number(avgY.toFixed(1)),
        });
    }

    // C. Detect Scroll Bursts (>0.8s) outside click/typing sessions and emit y-scroll blocks
    const scrollEvents = (metadata.scrollEvents || []).slice().sort((a, b) => a.t - b.t);
    if (scrollEvents.length >= 3) {
        const scrollBursts: Array<{ start: number; end: number }> = [];
        let burstStart = scrollEvents[0].t;
        let burstEnd = scrollEvents[0].t;
        let burstCount = 1;

        for (let i = 1; i < scrollEvents.length; i++) {
            const se = scrollEvents[i];
            if (se.t - burstEnd <= 0.7) {
                burstEnd = se.t;
                burstCount++;
            } else {
                if (burstEnd - burstStart >= 0.8 && burstCount >= 3) {
                    scrollBursts.push({ start: burstStart, end: burstEnd });
                }
                burstStart = se.t;
                burstEnd = se.t;
                burstCount = 1;
            }
        }
        if (burstEnd - burstStart >= 0.8 && burstCount >= 3) {
            scrollBursts.push({ start: burstStart, end: burstEnd });
        }

        for (let i = 0; i < scrollBursts.length; i++) {
            const sb = scrollBursts[i];
            const start = Math.max(0, sb.start - 0.35);
            const end = Math.min(duration, sb.end + 0.75);
            const overlapsExisting = rawBlocks.some(
                (rb) => start <= rb.end + 0.5 && end >= rb.start - 0.5
            );
            if (!overlapsExisting) {
                rawBlocks.push({
                    id: `zoom-scroll-${i}-${Date.now()}`,
                    start: Number(start.toFixed(2)),
                    end: Number(end.toFixed(2)),
                    scale: scrollScale,
                    mode: "y-scroll" as ZoomTrackingMode,
                });
            }
        }
    }

    if (rawBlocks.length === 0) {
        return [];
    }

    // Sort by start timestamp
    rawBlocks.sort((a, b) => a.start - b.start);

    // -------------------------------------------------------------
    // 5. Merge Adjacent/Overlapping Blocks
    // -------------------------------------------------------------
    const mergedBlocks: ZoomBlock[] = [];
    for (const b of rawBlocks) {
        if (mergedBlocks.length === 0) {
            mergedBlocks.push(b);
            continue;
        }

        const prev = mergedBlocks[mergedBlocks.length - 1];
        if (b.start <= prev.end + mergeGap) {
            prev.end = Math.max(prev.end, b.end);
            // If one of the blocks was a click block with higher scale, preserve appropriate focus
            if (b.scale > prev.scale && (b.end - b.start) > (prev.end - prev.start) * 0.5) {
                prev.scale = b.scale;
            }
            if (b.fixedX !== undefined && b.fixedY !== undefined && prev.fixedX !== undefined && prev.fixedY !== undefined) {
                prev.fixedX = Number(((prev.fixedX + b.fixedX) / 2).toFixed(1));
                prev.fixedY = Number(((prev.fixedY + b.fixedY) / 2).toFixed(1));
            }
        } else {
            mergedBlocks.push(b);
        }
    }

    return mergedBlocks;
}
