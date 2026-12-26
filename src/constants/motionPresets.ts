export interface MotionPreset {
    id: string;
    name: string;
    description: string;
    settings: {
        smoothness: number;
        panStrength: number;
        zoomStrength: number;
        zoomMultiplier: number;
        motionBlurStrength: number;
        cursorSmoothness: number;
    };
}

export const MOTION_PRESETS: MotionPreset[] = [
    {
        id: "screenstudio",
        name: "Screen Studio",
        description: "Exact Screen Studio macOS spring physics & fluid camera tracking",
        settings: {
            smoothness: 86,
            panStrength: 75,
            zoomStrength: 24,
            zoomMultiplier: 1.85,
            motionBlurStrength: 40,
            cursorSmoothness: 84,
        },
    },
    {
        id: "smooth",
        name: "Smooth",
        description: "Balanced Screen Studio flow",
        settings: {
            smoothness: 85,
            panStrength: 70,
            zoomStrength: 20,
            zoomMultiplier: 1.5,
            motionBlurStrength: 35,
            cursorSmoothness: 80,
        },
    },
    {
        id: "snappy",
        name: "Snappy",
        description: "Quick & responsive movements",
        settings: {
            smoothness: 45,
            panStrength: 85,
            zoomStrength: 28,
            zoomMultiplier: 1.8,
            motionBlurStrength: 30,
            cursorSmoothness: 50,
        },
    },
    {
        id: "cinematic",
        name: "Cinematic",
        description: "Slow, sweeping camera drift",
        settings: {
            smoothness: 88,
            panStrength: 65,
            zoomStrength: 25,
            zoomMultiplier: 1.6,
            motionBlurStrength: 50,
            cursorSmoothness: 80,
        },
    },
    {
        id: "studio",
        name: "Studio Pro",
        description: "Ultra subtle, professional grade",
        settings: {
            smoothness: 95,
            panStrength: 70,
            zoomStrength: 18,
            zoomMultiplier: 1.4,
            motionBlurStrength: 25,
            cursorSmoothness: 90,
        },
    },
];
