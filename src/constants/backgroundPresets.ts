export interface BackgroundPreset {
    id: string;
    label: string;
    value: string;
}

export const BACKGROUND_PRESETS: BackgroundPreset[] = [
    // Screen Studio Signature Collection
    { id: "ss-sonoma", label: "Sonoma Sunset", value: "linear-gradient(135deg, #ff4e50 0%, #f9d423 50%, #e03268 100%)" },
    { id: "ss-ventura", label: "Ventura Sky", value: "linear-gradient(135deg, #4facfe 0%, #00f2fe 50%, #6b11ff 100%)" },
    { id: "ss-cosmic", label: "Cosmic Velvet", value: "linear-gradient(135deg, #18052e 0%, #3a0ca3 45%, #7209b7 85%, #f72585 100%)" },
    { id: "ss-noir", label: "Studio Noir", value: "linear-gradient(135deg, #1c1c22 0%, #121216 50%, #08080a 100%)" },
    { id: "ss-amber", label: "Liquid Amber", value: "linear-gradient(135deg, #ea580c 0%, #d97706 40%, #78350f 100%)" },
    { id: "ss-emerald", label: "Emerald Mist", value: "linear-gradient(135deg, #052e16 0%, #047857 50%, #10b981 100%)" },
    { id: "ss-cyber", label: "Cyber Horizon", value: "linear-gradient(135deg, #0f172a 0%, #38bdf8 50%, #818cf8 100%)" },
    { id: "ss-slate", label: "Minimal Slate", value: "linear-gradient(135deg, #1e293b 0%, #0f172a 100%)" },

    // Raycast & Vibrant Collection
    { id: "raycast-amber", label: "Amber Dunes", value: "linear-gradient(135deg, #f97316 0%, #ea580c 50%, #7c2d12 100%)" },
    { id: "sunset-flame", label: "Sunset Flame", value: "linear-gradient(135deg, #ef4444 0%, #f97316 60%, #b91c1c 100%)" },
    { id: "canyon-dusk", label: "Canyon Dusk", value: "linear-gradient(135deg, #c2410c 0%, #854d0e 50%, #431407 100%)" },
    { id: "lush-forest", label: "Emerald Canopy", value: "linear-gradient(135deg, #22c55e 0%, #15803d 50%, #064e3b 100%)" },
    { id: "neon-rainbow", label: "Prismatic Wave", value: "linear-gradient(135deg, #06b6d4 0%, #3b82f6 30%, #ec4899 70%, #f59e0b 100%)" },
    { id: "crimson-glow", label: "Crimson Velvet", value: "linear-gradient(135deg, #e11d48 0%, #be123c 50%, #4c0519 100%)" },
    { id: "sunrise-peach", label: "Sunrise Peach", value: "linear-gradient(135deg, #fdba74 0%, #f472b6 60%, #6366f1 100%)" },
    { id: "soft-sky", label: "Breeze Azure", value: "linear-gradient(135deg, #93c5fd 0%, #60a5fa 50%, #3b82f6 100%)" },
    { id: "electric-violet", label: "Electric Violet", value: "linear-gradient(135deg, #818cf8 0%, #6366f1 50%, #4338ca 100%)" },
    { id: "aurora-borealis", label: "Northern Lights", value: "linear-gradient(135deg, #38bdf8 0%, #4ade80 40%, #818cf8 80%, #c084fc 100%)" },
    { id: "pastel-dream", label: "Desert Sunset", value: "linear-gradient(135deg, #fca5a5 0%, #fdba74 40%, #cbd5e1 100%)" },
    { id: "deep-magenta", label: "Midnight Magenta", value: "linear-gradient(135deg, #a855f7 0%, #6366f1 50%, #1e1b4b 100%)" },
];

export const RIPPLE_COLORS = [
    { label: "Blue", color: "#3b82f6" },
    { label: "Cyan", color: "#06b6d4" },
    { label: "Amber", color: "#f59e0b" },
    { label: "Rose", color: "#f43f5e" },
    { label: "White", color: "#ffffff" },
];

export const CURSOR_STYLES = [
    { id: "macos_normal", label: "macOS Black", desc: "Apple Default & Pointer", icon: "🍎" },
    { id: "windows_normal", label: "Windows White", desc: "Windows Default White", icon: "🪟" },
    { id: "windows_dark", label: "Windows Black", desc: "Windows Default Black", icon: "🪟" },
];
