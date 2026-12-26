import { NormalizedMetadata, normalizeMetadata } from "./metadata";
import { ZoomBlock, ClickEvent, RecordingMetadata } from "../types/editor";
import { CursorTrack, CursorFrame, CursorTrackConfig } from "./cursorTrack";
import { CameraTrack, CameraFrame, CameraState, CameraSolverConfig } from "./cameraSolver";
import { SPRING_PRESETS, SpringConfig, stepSpring } from "./spring";
import { planAutoZoomBlocks, AutoZoomPlannerConfig } from "./autoZoomPlanner";

import {
    interpolate,
    spring,
    Easing,
    evaluateTransitionFactor,
    InterpolateOptions,
    SpringConfig as RemotionSpringConfig,
    SpringOptions as RemotionSpringOptions,
} from "./remotionPhysics";

export {
    normalizeMetadata,
    planAutoZoomBlocks,
    SPRING_PRESETS,
    stepSpring,
    CursorTrack,
    CameraTrack,
    interpolate,
    spring,
    Easing,
    evaluateTransitionFactor,
};
export type {
    NormalizedMetadata,
    AutoZoomPlannerConfig,
    SpringConfig,
    CursorFrame,
    CameraState,
    InterpolateOptions,
    RemotionSpringConfig,
    RemotionSpringOptions,
};

export interface RippleSample {
    x: number;
    y: number;
    progress: number; // 0..1
    type: string;
}

export interface SceneState {
    camera: CameraState;
    cursor: CursorFrame;
    ripples: RippleSample[];
    time: number;
}

export interface MotionEngineConfig {
    cursor?: CursorTrackConfig;
    camera?: CameraSolverConfig;
}

export interface MotionEngineOptions {
    metadata: RecordingMetadata | NormalizedMetadata;
    duration?: number;
    zoomBlocks?: ZoomBlock[];
    clickEvents?: ClickEvent[];
    springPreset?: string;
    smoothness?: number;
    panStrength?: number;
    zoomStrength?: number;
    zoomMultiplier?: number;
    zoomStartDelay?: number;
    cursorSmoothness?: number;
    cursorScale?: number;
    cursorTiltMultiplier?: number;
    hideAfterIdleSeconds?: number;
    frame?: CameraFrame;
    clips?: CameraSolverConfig["clips"];
    config?: MotionEngineConfig;
}

function toNormalizedMetadata(meta: RecordingMetadata | NormalizedMetadata): NormalizedMetadata {
    if ("scrollEvents" in meta) {
        const normMeta = meta as NormalizedMetadata;
        return {
            ...normMeta,
            keystrokes: normMeta.keystrokes || [],
        };
    }
    return normalizeMetadata(meta);
}

/**
 * Top-level deterministic MotionEngine
 * Computes all trajectories once and provides instant, pure, frame-rate independent
 * sampling at any timestamp t.
 */
export class MotionEngine {
    readonly metadata: NormalizedMetadata;
    readonly cursorTrack: CursorTrack;
    readonly cameraTrack: CameraTrack;
    readonly clickEvents: ClickEvent[];

    get duration(): number {
        return this.metadata.duration;
    }

    get normalizedMetadata(): NormalizedMetadata {
        return this.metadata;
    }

    constructor(
        optionsOrMeta: MotionEngineOptions | NormalizedMetadata | RecordingMetadata,
        zoomBlocks?: ZoomBlock[],
        clickEvents?: ClickEvent[],
        config?: MotionEngineConfig
    ) {
        if ("metadata" in optionsOrMeta && !("entries" in optionsOrMeta)) {
            // Options object signature
            const opts = optionsOrMeta as MotionEngineOptions;
            const norm = toNormalizedMetadata(opts.metadata);
            if (opts.duration && opts.duration > 0) {
                norm.duration = opts.duration;
            }
            this.metadata = norm;
            this.clickEvents = opts.clickEvents || [];

            const cursorCfg: CursorTrackConfig = {
                springPreset: opts.springPreset,
                cursorSmoothness: opts.cursorSmoothness,
                cursorScale: opts.cursorScale,
                cursorTiltMultiplier: opts.cursorTiltMultiplier,
                hideAfterIdleSeconds: opts.hideAfterIdleSeconds,
                ...opts.config?.cursor,
            };

            const cameraCfg: CameraSolverConfig = {
                smoothness: opts.smoothness,
                panStrength: opts.panStrength,
                zoomStrength: opts.zoomStrength,
                zoomMultiplier: opts.zoomMultiplier,
                zoomStartDelay: opts.zoomStartDelay,
                scrollEvents: this.metadata.scrollEvents,
                clickEvents: this.clickEvents,
                frame: opts.frame,
                clips: opts.clips,
                ...opts.config?.camera,
            };

            this.cursorTrack = new CursorTrack(this.metadata, cursorCfg);
            this.cameraTrack = new CameraTrack(
                this.metadata.duration,
                opts.zoomBlocks || [],
                this.cursorTrack,
                cameraCfg
            );
        } else {
            // Positional arguments signature
            this.metadata = toNormalizedMetadata(optionsOrMeta as RecordingMetadata | NormalizedMetadata);
            this.clickEvents = clickEvents || [];
            this.cursorTrack = new CursorTrack(this.metadata, config?.cursor);
            this.cameraTrack = new CameraTrack(
                this.metadata.duration,
                zoomBlocks || [],
                this.cursorTrack,
                {
                    scrollEvents: this.metadata.scrollEvents,
                    clickEvents: this.clickEvents,
                    ...config?.camera,
                }
            );
        }
    }

    sample(t: number): SceneState {
        const camera = this.cameraTrack.sample(t);
        const cursor = this.cursorTrack.sample(t);

        // Active click ripples within 0.42s window
        const ripples: RippleSample[] = [];
        for (const c of this.clickEvents) {
            if (t >= c.t && t <= c.t + 0.42) {
                ripples.push({
                    x: c.x,
                    y: c.y,
                    progress: (t - c.t) / 0.42,
                    type: c.type,
                });
            }
        }

        return {
            camera,
            cursor,
            ripples,
            time: t,
        };
    }
}
