export type TransitionType =
    | "none"
    | "crossfade"
    | "dip-black"
    | "dip-white"
    | "wipe-left"
    | "wipe-right"
    | "slide-left"
    | "slide-right"
    | "whip"
    | "zoom-blur"
    | "blur"
    | "circle";

export interface ClipTransition {
    type: TransitionType;
    duration: number; // in seconds (e.g. 0.4s)
}

export type CalloutAnimationType = "none" | "fade" | "slide-up" | "slide-down" | "slide-left" | "slide-right" | "zoom" | "pop" | "blur" | "typewriter";

export interface CalloutAnimation {
    type: CalloutAnimationType;
    duration: number; // seconds
}

/** Sizes are pixels of a 1080p picture. Colors are #rrggbb, or "accent" for the item's own accent color. */
export interface CalloutStyle {
    font: string;
    size: number;
    weight: number;
    italic: boolean;
    align: "left" | "center" | "right";
    lineHeight: number;
    maxWidth: number; // percent of the picture, longer lines wrap
    color: string;
    subColor: string;
    background: string;
    backgroundOpacity: number; // 0..100
    borderColor: string;
    borderWidth: number;
    radius: number;
    padding: number;
    shadow: number; // 0..100
    glow: number; // 0..100
    opacity: number; // 0..100
}

export interface Clip {
    id: string;
    start: number;
    end: number;
    speed?: number;
    transitionIn?: ClipTransition;
    transitionOut?: ClipTransition;
    /** Loudness of this clip's own sound, 0..1. */
    volume?: number;
}

/** "frame" stands like a recording in its window, "fit" shows the whole picture without one, "fill" covers the stage. */
export type ImportFit = "frame" | "fit" | "fill";

/** A video added to the project. `start` is its fixed place on the axis of recording seconds, see project/sources.ts. */
export interface ImportedVideo {
    id: string;
    name: string;
    path: string;
    url: string;
    start: number;
    duration: number;
    width: number;
    height: number;
    hasAudio: boolean;
    fit: ImportFit;
}

export interface KeystrokeEvent {
    id: string;
    t: number;
    duration: number; // default 1.6s
    keys: string;     // e.g. "Ctrl + K", "Enter", "Alt + 1"
}

export type CalloutType =
    | "badge"
    | "lower-third"
    | "step-counter"
    | "highlight-box"
    | "privacy-blur"
    | "headline"
    | "terminal-card"
    | "title"
    | "image"
    | "video"
    | "shape";

export type ShapeKind = "rectangle" | "ellipse" | "line" | "arrow";
export type KeyEase = "smooth" | "linear" | "in" | "out" | "hold";

/** Where an item is at one moment. A property without any key keeps the item's own value. */
export interface PoseKey {
    /** Seconds of the recording after the item's start. */
    at: number;
    x?: number;
    y?: number;
    scale?: number;    // 1 is its own size
    rotation?: number; // degrees
    opacity?: number;  // 0..100
    /** How it travels from here to the next key. */
    ease?: KeyEase;
}

export type EffectType =
    | "perspective" | "roll" | "shake"
    | "blur" | "motion-blur" | "radial-blur" | "spin-blur" | "tilt-shift" | "focus"
    | "static" | "glitch" | "rgb-split" | "vhs" | "crt" | "old-film"
    | "glow" | "light-leak" | "flash" | "vignette"
    | "black-white" | "sepia" | "duotone" | "tint" | "invert" | "posterize" | "halftone" | "outline" | "sharpen" | "pixelate"
    | "lens" | "wave" | "mirror" | "kaleidoscope";

/** An effect over the whole picture for a while, like an adjustment layer. Times are seconds of the recording. */
export interface EffectBlock {
    id: string;
    type: EffectType;
    start: number;
    end: number;
    strength: number; // 0..100
    fadeIn: number;   // seconds of the finished video
    fadeOut: number;
    // What is left out has the effect's own default, see render/effects.ts
    size?: number;
    angle?: number;
    speed?: number;
    x?: number;
    y?: number;
    tiltX?: number;
    tiltY?: number;
    color?: string;
    color2?: string;
}

/** Music under the whole finished video. */
export interface Music {
    url: string;
    path: string;
    name: string;
    volume: number;  // 0..1
    offset: number;  // where in the piece it begins, seconds
    fadeIn: number;
    fadeOut: number;
    /** Gets quieter while the recording has sound. */
    duck: boolean;
}

export type ColorLook = "none" | "cinematic" | "warm" | "cool" | "vivid" | "faded" | "noir";

export interface SaaSCallout {
    id: string;
    start: number;
    end: number;
    type: CalloutType;
    title: string;
    subtitle?: string;
    stepNumber?: number;
    x: number; // 0..100 stage/window %
    y: number; // 0..100 stage/window %
    width?: number;  // for privacy-blur / highlight-box / cards (0..100 %)
    height?: number; // for privacy-blur / highlight-box / cards (0..100 %)
    accentColor?: string;
    /** Only what differs from the default look of its type. */
    style?: Partial<CalloutStyle>;
    enter?: CalloutAnimation;
    exit?: CalloutAnimation;
    /** For an image: where it is loaded from. */
    src?: string;
    shape?: ShapeKind;
    rotation?: number; // degrees
    keys?: PoseKey[];
    /** For a video, see project/layers.ts: the second of the axis it begins at, its speed and loudness. `height` crops it. */
    from?: number;
    speed?: number;
    volume?: number;
    /** Cut, held and sped up together with the video below. */
    tied?: boolean;
    /** Mirrored left to right. */
    flip?: boolean;
}

export interface MetadataEntry {
    t: number;
    cursor_x: number;
    cursor_y: number;
    cursor_state?: string;
    cursor_type?: string;
    is_typing?: boolean;
    click?: boolean;
    click_type?: string | null;
    window_rect?: { x: number; y: number; width: number; height: number } | null;
}

export interface RecordingMetadata {
    entries: MetadataEntry[];
    start_time_ms: number;
    resolution: [number, number];
    fps?: number;
    duration?: number;
    has_audio?: boolean;
    keystrokes?: Array<{ t: number; keys: string }>;
    scroll_events?: Array<{ t: number; rotation: number; x: number; y: number }>;
}

export interface ClickEvent {
    t: number;
    x: number;
    y: number;
    type: string;
}

export type WindowFrameStyle = "none" | "macos" | "macos-light" | "windows" | "browser";

export interface EditorSettings {
    // Camera & Zoom
    smoothness: number;
    panStrength: number;
    zoomStrength: number;
    zoomMultiplier: number;
    motionBlurStrength: number;
    zoomSharpenStrength?: number;
    zoomStartDelay: number;
    idleTimeThreshold: number;

    // SaaS Spotlight / Focus Dimmer
    enableSpotlight: boolean;
    spotlightOpacity: number;
    spotlightRadius: number;

    // Cursor
    cursorStyle: "macos_normal" | "windows_normal" | "windows_dark";
    cursorSmoothness: number;
    cursorScale: number;
    cursorTiltMultiplier: number;
    enableClickRipple: boolean;
    clickRippleColor: string;
    clickRippleSize: number;
    cursorHighlightHalo: boolean;
    cursorHighlightColor: string;

    // Canvas & Layout & 3D Showcase
    canvasSize: number;
    aspectRatio: number;
    padding: number;
    borderRadius: number;
    shadow: number;
    background: string;
    customBackground: string | null;
    windowFrameStyle: WindowFrameStyle;
    browserUrl: string;
    borderHighlight: number; // 0..100
    perspectiveTiltX: number;
    perspectiveTiltY: number;
    backgroundBlur: number;
    vignetteStrength: number;
    ambientGlow: number;

    // Color of the whole picture
    colorLook: ColorLook;
    lookStrength: number;     // 0..100
    exposure: number;         // -100..100
    contrast: number;         // -100..100
    saturation: number;       // -100..100
    temperature: number;      // -100 cold .. 100 warm
    filmGrain: number;        // 0..100
    /** Shape of the picture between black bars, 0 for none. */
    letterbox: number;

    // Keystroke HUD
    enableKeystrokeHUD: boolean;
    keystrokeStyle: "macos-glass" | "windows-modern" | "minimal-pill";
    keystrokePosition: "bottom-center" | "bottom-left" | "top-center";
    keystrokeSize: number;
    keystrokeColor: string;
    keystrokeBackground: string;
    keystrokeOpacity: number;
    keystrokeFadeIn: number;
    keystrokeFadeOut: number;

    // Audio
    videoVolume: number; // 0..1
    videoMuted: boolean;

    // Export Configuration
    exportResolution: "1080p" | "1440p" | "4k";
    exportFps: 30 | 60 | 120 | 144;
    exportQuality: "standard" | "high" | "ultra";
}

export type ZoomTrackingMode = 'auto' | 'follow' | 'fixed' | 'y-scroll';

export interface ZoomBlock {
    id: string;
    start: number;
    end: number;
    scale: number;
    /** The zoom at the end of the block: the camera keeps moving in or out slowly. */
    scaleTo?: number;
    mode: ZoomTrackingMode;
    fixedX?: number;
    fixedY?: number;
    introLead?: number;
    smoothingPreset?: string;
}
