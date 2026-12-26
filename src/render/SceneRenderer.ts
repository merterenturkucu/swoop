/**
 * SceneRenderer: Unified High-Performance WebGL2 Engine for Swoop
 * 
 * Provides bit-exact WYSIWYG parity between the live editor preview
 * and the fast hardware video exporter.
 */

import {
    QUAD_VERT_SHADER,
    SCENE_FRAG_SHADER,
    CURSOR_VERT_SHADER,
    CURSOR_FRAG_SHADER,
    OVERLAY_VERT_SHADER,
    OVERLAY_FRAG_SHADER,
    EFFECT_FRAG_SHADER,
    FINISH_FRAG_SHADER,
    GRADE_FRAG_SHADER,
} from "./shaders";
import type { ActiveEffect } from "./effects";
import { layerImage } from "./assets";
import { calloutPose, drawCallout, itemAt, rgba } from "./callouts";
import { windowLayout } from "./stage";
import { ColorLook, WindowFrameStyle, TransitionType, SaaSCallout } from "../types/editor";

export interface RenderRipple {
    x: number;      // In normalized client coords (0..100%) OR client pixels if legacy
    y: number;
    radius: number; // Pixels
    alpha: number;  // 0..1
    isPercent?: boolean;
}

export type CursorKind = "arrow" | "text" | "pointer";

export interface ShutterState {
    cx: number;
    cy: number;
    zoom: number;
    cursorX: number;
    cursorY: number;
}

export interface SceneRenderParams {
    // Stage canonical dimensions (e.g. 1920x1080)
    stageWidth: number;
    stageHeight: number;

    // Camera state
    cameraCenterX: number; // 0..100 stage percentage
    cameraCenterY: number; // 0..100 stage percentage
    zoom: number;          // Linear scale multiplier (>= 1.0)

    // Window layout & style
    windowRect: { x: number; y: number; width: number; height: number };
    borderRadius: number;
    shadowBlur: number;
    shadowOffsetY: number;
    shadowOpacity: number;
    windowFrameStyle?: WindowFrameStyle;
    browserUrl?: string;
    borderHighlight?: number;
    perspectiveTiltX?: number; // degrees (-20..20)
    perspectiveTiltY?: number; // degrees (-20..20)
    backgroundBlur?: number;   // 0..100
    vignetteStrength?: number; // 0..100
    ambientGlow?: number;      // 0..100

    // Motion blur & dynamics
    /** Camera and cursor when the shutter opens and closes. Leave out for a picture without motion blur. */
    shutter?: { open: ShutterState; close: ShutterState };
    zoomEnhance?: number; // 0..1 auto zoom clarity & vividness

    // Background style
    bgMode: "gradient" | "solid" | "image";
    bgStops: Array<[number, number, number, number]>; // RGB + position
    bgAngleRad: number;

    // Cursor state
    cursor: {
        x: number;       // In window coords percentage (0..100)
        y: number;       // In window coords percentage (0..100)
        scale: number;   // Multiplier (cursorScale * clickScale)
        tiltDeg: number; // Dynamic tilt angle in degrees
        opacity: number; // 0..1
        cursorType: CursorKind;
    } | null;

    // Ripples
    ripples?: RenderRipple[];
    rippleColor?: [number, number, number, number];

    // SaaS Spotlight & Cursor Halo
    spotlight?: {
        active: boolean;
        radiusPct: number;  // 10..60
        dimOpacity: number; // 0..0.85
    };
    cursorHalo?: {
        active: boolean;
        color: [number, number, number, number];
        radiusPx?: number;
    };

    // Privacy Redaction Boxes (0..100% of video client rect)
    privacyBoxes?: Array<{ x: number; y: number; width: number; height: number }>;

    // Stage Overlays (Keystroke HUD & SaaS Feature Callouts)
    keystrokeOverlay?: {
        enabled: boolean;
        style: "macos-glass" | "windows-modern" | "minimal-pill";
        position: "bottom-center" | "bottom-left" | "top-center";
        size: number;
        color: string;
        background: string;
        opacity: number; // 0..1
        /** The shortcut on screen, if any, and how visible it is. */
        active: { keys: string; alpha: number } | null;
    };
    /** Texts on screen, with the seconds since each one started. */
    /** `elapsed` in seconds of the recording, `shown` and `left` in seconds of the finished video. */
    callouts?: Array<{ item: SaaSCallout; elapsed: number; shown: number; left: number }>;
    transition?: {
        type: TransitionType;
        progress: number; // 0..1
        /** The scene that leaves, drawn with the held picture. Without it the video starts from black. */
        from?: SceneRenderParams;
        /** The video ends: this scene leaves and black comes. */
        toBlack?: boolean;
    };
    grade?: Grade;
    /** Drawn over the finished picture one after the other, below texts. */
    effects?: ActiveEffect[];
}

export interface Grade {
    look: ColorLook;
    lookStrength: number; // 0..1
    exposure: number;     // the rest -1..1
    contrast: number;
    saturation: number;
    temperature: number;
    grain: number;        // 0..1
    letterbox: number;    // width / height, 0 for none
    /** Changes with the finished video's time, so the grain moves and every export is the same. */
    seed: number;
}

const TRANSITION_KINDS: Record<TransitionType, number> = {
    "none": 0, "crossfade": 1, "dip-black": 2, "dip-white": 3, "wipe-left": 4, "wipe-right": 5, "slide-left": 6, "slide-right": 7, "whip": 8, "zoom-blur": 9, "blur": 10, "circle": 11,
};
const LOOKS: Record<ColorLook, number> = { none: 0, cinematic: 1, warm: 2, cool: 3, vivid: 4, faded: 5, noir: 6 };

const SEPARABLE = new Set([3, 7, 8]);
const rgb = (hex: string) => { const n = parseInt(hex.slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };

const plain = (g?: Grade) => !g || (g.look === "none" && !g.exposure && !g.contrast && !g.saturation && !g.temperature && !g.grain && !g.letterbox);

interface Target { fbo: WebGLFramebuffer; tex: WebGLTexture; width: number; height: number }

export class SceneRenderer {
    private gl: WebGL2RenderingContext;
    private canvas: HTMLCanvasElement | OffscreenCanvas;

    // WebGL Programs
    private sceneProgram!: WebGLProgram;
    private cursorProgram!: WebGLProgram;
    private overlayProgram!: WebGLProgram;
    private finishProgram!: WebGLProgram;

    // The sharp picture, before motion blur and sharpening
    private picture: Target | null = null;
    // Finished pictures that a transition or the color step still works on
    private finished: [Target | null, Target | null] = [null, null];
    private passes: [Target | null, Target | null] = [null, null];
    private effectProgram!: WebGLProgram;
    private effectUniforms: Record<string, WebGLUniformLocation | null> = {};
    private gradeProgram!: WebGLProgram;
    private gradeUniforms: Record<string, WebGLUniformLocation | null> = {};

    // Buffers & VAOs
    private quadVao!: WebGLVertexArrayObject;
    private cursorVao!: WebGLVertexArrayObject;
    private overlayVao!: WebGLVertexArrayObject;
    private quadVbo!: WebGLBuffer;
    private cursorVbo!: WebGLBuffer;

    // Textures
    private videoTex: WebGLTexture | null = null;
    private heldTex: WebGLTexture | null = null;
    /** Two videos in a transition may differ in size. */
    private sizes = new Map<WebGLTexture, [number, number]>();
    private bgTex: WebGLTexture | null = null;
    private bgTexResolution: [number, number] = [0, 0];
    private cursors: Partial<Record<CursorKind, { tex: WebGLTexture; aspect: number }>> = {};

    // Dynamic 2D Overlays (Browser URL Bar & Stage Keystroke/Callout Overlay)
    private browserBarCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;
    private browserBarCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
    private browserBarTex: WebGLTexture | null = null;
    private lastBrowserUrl: string = "";

    private overlayCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;
    private overlayCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
    private overlayTex: WebGLTexture | null = null;
    private lastOverlaySignature: string = "";
    private hasActiveOverlay: boolean = false;
    private layers = new Map<string, { canvas: OffscreenCanvas; version: number }>();

    /** Where the last frame put the recording, in stage units. Lets the editor turn pointer positions into recording positions. */
    view = { camX: 0, camY: 0, zoom: 1, x: 0, y: 0, width: 1, height: 1, stageWidth: 1920, stageHeight: 1080 };

    // Uniform locations cache
    private sceneUniforms: Record<string, WebGLUniformLocation | null> = {};
    private cursorUniforms: Record<string, WebGLUniformLocation | null> = {};
    private overlayUniforms: Record<string, WebGLUniformLocation | null> = {};
    private finishUniforms: Record<string, WebGLUniformLocation | null> = {};

    constructor(targetCanvas: HTMLCanvasElement | OffscreenCanvas) {
        this.canvas = targetCanvas;
        const ctx = targetCanvas.getContext("webgl2", {
            alpha: false,
            antialias: false,
            powerPreference: "high-performance",
        });

        if (!ctx) {
            throw new Error("WebGL2 is not supported on this device/environment");
        }
        this.gl = ctx as WebGL2RenderingContext;

        this.initPrograms();
        this.initGeometry();
    }

    private create2DCanvas(width: number, height: number): {
        canvas: HTMLCanvasElement | OffscreenCanvas;
        ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    } {
        if (typeof OffscreenCanvas !== "undefined") {
            const c = new OffscreenCanvas(width, height);
            return { canvas: c, ctx: c.getContext("2d") };
        }
        const c = document.createElement("canvas");
        c.width = width;
        c.height = height;
        return { canvas: c, ctx: c.getContext("2d") };
    }

    private createShader(type: number, source: string): WebGLShader {
        const shader = this.gl.createShader(type);
        if (!shader) throw new Error("Failed to create WebGL shader");
        this.gl.shaderSource(shader, source);
        this.gl.compileShader(shader);
        if (!this.gl.getShaderParameter(shader, this.gl.COMPILE_STATUS)) {
            const info = this.gl.getShaderInfoLog(shader);
            this.gl.deleteShader(shader);
            throw new Error(`Shader compilation error: ${info}`);
        }
        return shader;
    }

    private createProgram(vertSrc: string, fragSrc: string): WebGLProgram {
        const vert = this.createShader(this.gl.VERTEX_SHADER, vertSrc);
        const frag = this.createShader(this.gl.FRAGMENT_SHADER, fragSrc);
        const program = this.gl.createProgram();
        if (!program) throw new Error("Failed to create WebGL program");
        this.gl.attachShader(program, vert);
        this.gl.attachShader(program, frag);
        // One attribute each, always in slot 0, so programs can share vertex arrays.
        this.gl.bindAttribLocation(program, 0, vertSrc.includes("aVertex") ? "aVertex" : "aPosition");
        this.gl.linkProgram(program);
        if (!this.gl.getProgramParameter(program, this.gl.LINK_STATUS)) {
            const info = this.gl.getProgramInfoLog(program);
            this.gl.deleteProgram(program);
            throw new Error(`Program link error: ${info}`);
        }
        this.gl.deleteShader(vert);
        this.gl.deleteShader(frag);
        return program;
    }

    private initPrograms(): void {
        this.sceneProgram = this.createProgram(QUAD_VERT_SHADER, SCENE_FRAG_SHADER);
        this.cursorProgram = this.createProgram(CURSOR_VERT_SHADER, CURSOR_FRAG_SHADER);
        this.overlayProgram = this.createProgram(OVERLAY_VERT_SHADER, OVERLAY_FRAG_SHADER);
        this.finishProgram = this.createProgram(QUAD_VERT_SHADER, FINISH_FRAG_SHADER);
        for (const p of ["uPicture", "uPictureSize", "uStage", "uNow", "uOpen", "uClose", "uSharpen"]) {
            this.finishUniforms[p] = this.gl.getUniformLocation(this.finishProgram, p);
        }

        this.gradeProgram = this.createProgram(QUAD_VERT_SHADER, GRADE_FRAG_SHADER);
        for (const p of ["uFrom", "uTo", "uHasFrom", "uHasTo", "uKind", "uT", "uSize", "uTone", "uLook", "uLookStrength", "uGrain", "uSeed", "uBar", "uGrainSize"]) {
            this.gradeUniforms[p] = this.gl.getUniformLocation(this.gradeProgram, p);
        }

        this.effectProgram = this.createProgram(QUAD_VERT_SHADER, EFFECT_FRAG_SHADER);
        for (const p of ["uPicture", "uKind", "uPass", "uAmount", "uSizeOf", "uAngle", "uSpeed", "uPoint", "uColorA", "uColorB", "uTime", "uProgress", "uSize", "uBar"]) {
            this.effectUniforms[p] = this.gl.getUniformLocation(this.effectProgram, p);
        }

        const sceneProps = [
            "uCanvasSize", "uStageSize", "uCameraCenter", "uZoom", 
            "uWindowRect", "uBorderRadius", "uShadowBlur", "uShadowOffsetY", "uShadowOpacity",
            "uWindowFrameStyle", "uHeaderHeight", "uBorderHighlight", "uPerspectiveTilt", "uAtmosphere",
            "uVideoTex", "uVideoResolution", "uHasVideo", "uBrowserBarTex", "uHasBrowserBar",
            "uBgMode", "uBgColorStart", "uBgAngle", "uBgStopCount", "uBgStops[0]", "uTexelsPerPixel", "uDetail", "uBgTex", "uBgTexResolution",
            "uRippleCount", "uRippleData[0]", "uRippleColor",
            "uSpotlight", "uCursorHalo", "uCursorHaloColor",
            "uPrivacyCount", "uPrivacyBoxes[0]",
        ];
        for (const p of sceneProps) {
            this.sceneUniforms[p] = this.gl.getUniformLocation(this.sceneProgram, p);
        }

        const cursorProps = [
            "uStageSize", "uCameraCenter", "uZoom", "uWindowCenter", "uPerspectiveTilt",
            "uCursorPos", "uCursorSize", "uHotspot", "uCursorTilt", "uCursorScale",
            "uCursorTex", "uCursorOpacity", "uSmear",
        ];
        for (const p of cursorProps) {
            this.cursorUniforms[p] = this.gl.getUniformLocation(this.cursorProgram, p);
        }

        this.overlayUniforms.uOverlayTex = this.gl.getUniformLocation(this.overlayProgram, "uOverlayTex");
    }

    private initGeometry(): void {
        const gl = this.gl;

        // 1. Fullscreen quad for scene pass
        this.quadVao = gl.createVertexArray()!;
        this.quadVbo = gl.createBuffer()!;
        gl.bindVertexArray(this.quadVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
        const quadVertices = new Float32Array([
            -1.0, -1.0,
             1.0, -1.0,
            -1.0,  1.0,
            -1.0,  1.0,
             1.0, -1.0,
             1.0,  1.0,
        ]);
        gl.bufferData(gl.ARRAY_BUFFER, quadVertices, gl.STATIC_DRAW);
        const aPos = gl.getAttribLocation(this.sceneProgram, "aPosition");
        if (aPos >= 0) {
            gl.enableVertexAttribArray(aPos);
            gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
        }

        // Overlay VAO sharing quadVbo
        this.overlayVao = gl.createVertexArray()!;
        gl.bindVertexArray(this.overlayVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
        const aOverlayPos = gl.getAttribLocation(this.overlayProgram, "aPosition");
        if (aOverlayPos >= 0) {
            gl.enableVertexAttribArray(aOverlayPos);
            gl.vertexAttribPointer(aOverlayPos, 2, gl.FLOAT, false, 0, 0);
        }

        // 2. Centered quad for cursor pass (-0.5..0.5)
        this.cursorVao = gl.createVertexArray()!;
        this.cursorVbo = gl.createBuffer()!;
        gl.bindVertexArray(this.cursorVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.cursorVbo);
        const cursorVertices = new Float32Array([
            -0.5, -0.5,
             0.5, -0.5,
            -0.5,  0.5,
            -0.5,  0.5,
             0.5, -0.5,
             0.5,  0.5,
        ]);
        gl.bufferData(gl.ARRAY_BUFFER, cursorVertices, gl.STATIC_DRAW);
        const aVertex = gl.getAttribLocation(this.cursorProgram, "aVertex");
        if (aVertex >= 0) {
            gl.enableVertexAttribArray(aVertex);
            gl.vertexAttribPointer(aVertex, 2, gl.FLOAT, false, 0, 0);
        }

        gl.bindVertexArray(null);
    }

    private ensureBrowserBarTexture(urlText: string): void {
        const cleanUrl = urlText.trim() || "app.swoop.studio";
        if (this.browserBarTex && this.lastBrowserUrl === cleanUrl) return;
        this.lastBrowserUrl = cleanUrl;

        if (!this.browserBarCanvas) {
            const created = this.create2DCanvas(640 * 3, 44 * 3);
            this.browserBarCanvas = created.canvas;
            this.browserBarCtx = created.ctx;
            this.browserBarCtx?.scale(3, 3);
        }
        const ctx = this.browserBarCtx;
        if (!ctx) return;

        ctx.clearRect(0, 0, 640, 44);
        ctx.font = "500 20px 'Segoe UI Variable Display', 'Segoe UI', sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "rgba(228, 228, 238, 0.88)";
        ctx.fillText(cleanUrl, 320, 23, 600);

        const gl = this.gl;
        if (!this.browserBarTex) {
            this.browserBarTex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, this.browserBarTex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        } else {
            gl.bindTexture(gl.TEXTURE_2D, this.browserBarTex);
        }
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.browserBarCanvas as any);
    }

    private drawRoundedPath2D(
        ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
        x: number,
        y: number,
        w: number,
        h: number,
        r: number
    ): void {
        const rad = Math.max(0, Math.min(r, Math.min(w, h) / 2));
        ctx.beginPath();
        ctx.moveTo(x + rad, y);
        ctx.arcTo(x + w, y, x + w, y + h, rad);
        ctx.arcTo(x + w, y + h, x, y + h, rad);
        ctx.arcTo(x, y + h, x, y, rad);
        ctx.arcTo(x, y, x + w, y, rad);
        ctx.closePath();
    }

    private ensureStageOverlayTexture(
        params: SceneRenderParams,
        clientRect: { x: number; y: number; width: number; height: number },
        camX: number,
        camY: number
    ): void {
        const hud = params.keystrokeOverlay;
        const keys = hud?.enabled && hud.active && hud.active.alpha > 0.01 ? hud.active : null;
        const callouts = (params.callouts || []).map(({ item, elapsed, shown, left }) => ({ item: itemAt(item, elapsed), pose: calloutPose(item, shown, Math.max(0.05, shown + left)), ready: item.type === "video" ? this.layers.get(item.id)?.version ?? 0 : !item.src || layerImage(item.src) !== null }));

        if (!keys && callouts.length === 0) {
            this.hasActiveOverlay = false;
            return;
        }

        // Redrawn only when something in it looks different.
        const sig = JSON.stringify([
            this.canvas.width, this.canvas.height, params.stageWidth, keys && hud, callouts,
            callouts.some((c) => c.item.type === "highlight-box") && [camX, camY, params.zoom, clientRect],
        ]);

        this.hasActiveOverlay = true;
        if (this.overlayTex && this.lastOverlaySignature === sig) {
            return;
        }
        this.lastOverlaySignature = sig;

        if (!this.overlayCanvas || this.overlayCanvas.width !== this.canvas.width || this.overlayCanvas.height !== this.canvas.height) {
            const created = this.create2DCanvas(this.canvas.width, this.canvas.height);
            this.overlayCanvas = created.canvas;
            this.overlayCtx = created.ctx;
        }
        const ctx = this.overlayCtx;
        if (!ctx) return;

        const W = params.stageWidth;
        const H = params.stageHeight;
        ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
        ctx.clearRect(0, 0, W, H);

        // 1. Texts
        const space = {
            width: W,
            height: H,
            image: layerImage,
            video: (id: string) => this.layers.get(id)?.canvas ?? null,
            onRecording: (x: number, y: number): [number, number] => [
                (clientRect.x + (x / 100) * clientRect.width - camX) * params.zoom + W * 0.5,
                (clientRect.y + (y / 100) * clientRect.height - camY) * params.zoom + H * 0.5,
            ],
        };
        for (const { item, pose } of callouts) drawCallout(ctx, item, pose, space);

        // 2. Render Keystroke Shortcuts HUD
        if (keys && hud) {
            {
                const style = hud.style;
                const pos = hud.position;
                const parts = keys.keys.split(" + ").map((s) => s.trim()).filter(Boolean);

                ctx.save();
                ctx.globalAlpha = keys.alpha;
                // Sized as a whole, from the corner it sits at.
                const k = hud.size / 24;
                const [px, py] = [pos === "bottom-left" ? 48 : W / 2, pos === "top-center" ? 42 : H - 42];
                ctx.translate(px, py);
                ctx.scale(k, k);
                ctx.translate(-px, -py);
                ctx.font = "700 24px 'Segoe UI Variable Text', 'Segoe UI', sans-serif";

                const capGap = 10;
                const capPadX = 18;
                const capH = 48;
                const capWidths = parts.map((p) => Math.max(46, ctx.measureText(p).width + capPadX * 2));
                const totalCapsW = capWidths.reduce((a, b) => a + b, 0) + Math.max(0, parts.length - 1) * capGap;
                const padContainer = 12;
                const boxW = Math.min(W - 32, totalCapsW + padContainer * 2);
                const boxH = capH + padContainer * 2;

                let boxX = (W - boxW) * 0.5;
                let boxY = H - boxH - 42;
                if (pos === "bottom-left") {
                    boxX = 48;
                    boxY = H - boxH - 42;
                } else if (pos === "top-center") {
                    boxX = (W - boxW) * 0.5;
                    boxY = 42;
                }
                boxX = Math.max(16, Math.min(W - boxW - 16, boxX));

                // Container pill
                ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
                ctx.shadowBlur = 24;
                ctx.shadowOffsetY = 8;
                this.drawRoundedPath2D(ctx, boxX, boxY, boxW, boxH, 16);
                ctx.fillStyle = rgba(hud.background, hud.opacity * (style === "windows-modern" ? 1 : 0.85));
                ctx.fill();
                ctx.shadowBlur = 0;
                ctx.shadowOffsetY = 0;
                ctx.lineWidth = 1.5;
                ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
                ctx.stroke();

                let curX = boxX + padContainer;
                const capY = boxY + padContainer;
                for (let i = 0; i < parts.length; i++) {
                    const cw = capWidths[i];
                    if (style !== "minimal-pill") {
                        // Tactile 3D keycap
                        this.drawRoundedPath2D(ctx, curX, capY, cw, capH, 10);
                        ctx.fillStyle = "rgba(255, 255, 255, 0.1)";
                        ctx.fill();
                        ctx.lineWidth = 1;
                        ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
                        ctx.stroke();
                    }
                    ctx.fillStyle = hud.color;
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.fillText(parts[i], curX + cw * 0.5, capY + capH * 0.5 + 1);
                    curX += cw + capGap;
                }

                ctx.restore();
            }
        }

        const gl = this.gl;
        if (!this.overlayTex) {
            this.overlayTex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, this.overlayTex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        } else {
            gl.bindTexture(gl.TEXTURE_2D, this.overlayTex);
        }
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.overlayCanvas as any);
    }

    /** Uploads the picture that is playing. */
    updateVideoFrame(source: HTMLVideoElement | VideoFrame | ImageBitmap): void {
        this.videoTex = this.upload(this.videoTex, source);
    }

    /** Keeps the newest picture of a video that lies on the main one. Copied, so the caller can close it at once. */
    setLayer(id: string, source: HTMLVideoElement | VideoFrame): void {
        const [w, h] = source instanceof HTMLVideoElement ? [source.videoWidth, source.videoHeight] : [source.displayWidth, source.displayHeight];
        if (w <= 0 || h <= 0) return;
        const old = this.layers.get(id);
        const canvas = old?.canvas.width === w && old.canvas.height === h ? old.canvas : new OffscreenCanvas(w, h);
        const ctx = canvas.getContext("2d", { alpha: false });
        if (!ctx) return;
        ctx.drawImage(source, 0, 0, w, h);
        this.layers.set(id, { canvas, version: (old?.version ?? 0) + 1 });
    }

    dropLayer(id: string): void {
        this.layers.delete(id);
    }

    /** Uploads the last picture of the clip before, which a transition still needs. */
    holdPicture(source: VideoFrame | ImageBitmap): void {
        this.heldTex = this.upload(this.heldTex, source);
    }

    /** Keeps the playing picture as the held one. The next one has to be uploaded before drawing. */
    holdCurrent(): void {
        [this.videoTex, this.heldTex] = [this.heldTex, this.videoTex];
    }

    private upload(tex: WebGLTexture | null, source: HTMLVideoElement | VideoFrame | ImageBitmap): WebGLTexture | null {
        const gl = this.gl;
        const [w, h] = source instanceof HTMLVideoElement ? [source.videoWidth, source.videoHeight] : source instanceof VideoFrame ? [source.displayWidth, source.displayHeight] : [source.width, source.height];
        if (w <= 0 || h <= 0) return tex;
        const fresh = !tex;
        tex ??= gl.createTexture();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        if (fresh) {
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        }
        this.sizes.set(tex!, [w, h]);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        gl.generateMipmap(gl.TEXTURE_2D);
        return tex;
    }

    /**
     * Uploads custom background image.
     */
    setBackgroundImage(img: HTMLImageElement | ImageBitmap | null): void {
        const gl = this.gl;
        if (!img) {
            if (this.bgTex) {
                gl.deleteTexture(this.bgTex);
                this.bgTex = null;
            }
            this.bgTexResolution = [0, 0];
            return;
        }

        if (!this.bgTex) {
            this.bgTex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        } else {
            gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
        }

        this.bgTexResolution = [img.width, img.height];
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    }

    /** Uploads one cursor shape. All shapes stay on the GPU, so changing shape costs nothing. */
    setCursorImage(kind: CursorKind, img: HTMLImageElement | ImageBitmap): void {
        const gl = this.gl;
        const tex = this.cursors[kind]?.tex ?? gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.generateMipmap(gl.TEXTURE_2D);
        this.cursors[kind] = { tex, aspect: (img.width || 64) / (img.height || 64) };
    }

    /** Draws one frame of the finished video onto the canvas. */
    render(params: SceneRenderParams): void {
        const gl = this.gl;
        const { width, height } = this.canvas;
        const change = params.transition && params.transition.type !== "none" ? params.transition : undefined;
        if (!change && plain(params.grade) && !params.effects?.length) {
            this.drawScene(params, this.videoTex, null);
        } else {
            this.finished = [this.target(this.finished[0], width, height), this.target(this.finished[1], width, height)];
            const [from, to] = this.finished as [Target, Target];
            const leaving = change?.from && this.heldTex ? change.from : undefined;
            if (leaving) this.drawScene(leaving, this.heldTex, from.fbo);
            // Last, because the editor reads where this one put the recording.
            this.drawScene(params, this.videoTex, to.fbo);
            const effects = params.effects ?? [];
            let into: Target | null = null;
            if (effects.length) into = this.passes[0] = this.target(this.passes[0], width, height);
            this.drawGrade(params, change, from.tex, to.tex, leaving !== undefined, into?.fbo ?? null);
            if (into) this.drawEffects(effects, this.bar(params));
        }

        const { x, y, width: w, height: h, camX, camY } = this.view;
        this.ensureStageOverlayTexture(params, { x, y, width: w, height: h }, camX, camY);
        if (this.hasActiveOverlay && this.overlayTex) {
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
            gl.useProgram(this.overlayProgram);
            gl.bindVertexArray(this.overlayVao);
            gl.activeTexture(gl.TEXTURE4);
            gl.bindTexture(gl.TEXTURE_2D, this.overlayTex);
            gl.uniform1i(this.overlayUniforms.uOverlayTex, 4);
            gl.drawArrays(gl.TRIANGLES, 0, 6);
            gl.disable(gl.BLEND);
        }
        gl.bindVertexArray(null);
        gl.flush();
    }

    private drawGrade(params: SceneRenderParams, change: SceneRenderParams["transition"], from: WebGLTexture, to: WebGLTexture, held: boolean, into: WebGLFramebuffer | null): void {
        const gl = this.gl;
        const u = this.gradeUniforms;
        const { width, height } = this.canvas;
        const g = params.grade;
        const black = change?.toBlack === true;
        // Until the picture that leaves has been fetched, the new one stands alone.
        const missing = change?.from !== undefined && !held;
        gl.bindFramebuffer(gl.FRAMEBUFFER, into);
        gl.useProgram(this.gradeProgram);
        gl.bindVertexArray(this.quadVao);
        gl.activeTexture(gl.TEXTURE6);
        gl.bindTexture(gl.TEXTURE_2D, black ? to : from);
        gl.uniform1i(u.uFrom, 6);
        gl.activeTexture(gl.TEXTURE7);
        gl.bindTexture(gl.TEXTURE_2D, to);
        gl.uniform1i(u.uTo, 7);
        gl.uniform1i(u.uHasFrom, held || black ? 1 : 0);
        gl.uniform1i(u.uHasTo, black ? 0 : 1);
        gl.uniform1i(u.uKind, change && !missing ? TRANSITION_KINDS[change.type] : 0);
        gl.uniform1f(u.uT, Math.max(0, Math.min(1, change?.progress ?? 0)));
        gl.uniform2f(u.uSize, width, height);
        gl.uniform4f(u.uTone, g?.exposure ?? 0, g?.contrast ?? 0, g?.saturation ?? 0, g?.temperature ?? 0);
        gl.uniform1i(u.uLook, LOOKS[g?.look ?? "none"] ?? 0);
        gl.uniform1f(u.uLookStrength, g?.lookStrength ?? 0);
        gl.uniform1f(u.uGrain, g?.grain ?? 0);
        gl.uniform1f(u.uSeed, g?.seed ?? 0);
        gl.uniform1f(u.uGrainSize, Math.max(1, height / 900));
        // Bars go over the effects, so that no blur smears them into the picture.
        gl.uniform1f(u.uBar, into ? 0 : this.bar(params));
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        // Free for drawing into the next time.
        for (const unit of [gl.TEXTURE6, gl.TEXTURE7]) {
            gl.activeTexture(unit);
            gl.bindTexture(gl.TEXTURE_2D, null);
        }
    }

    /** Height of one black bar, as a part of the picture. */
    private bar({ grade, stageWidth, stageHeight }: SceneRenderParams): number {
        const wide = stageWidth / stageHeight;
        return grade && grade.letterbox > wide ? (1 - wide / grade.letterbox) / 2 : 0;
    }

    /** Runs the effects from one picture into the other, the last one onto the canvas. */
    private drawEffects(effects: ActiveEffect[], bar: number): void {
        const gl = this.gl;
        const u = this.effectUniforms;
        const { width, height } = this.canvas;
        // A soft blur is done across first and then down: far fewer reads for the same result.
        const steps = effects.flatMap((e) => (SEPARABLE.has(e.kind) ? [{ e, pass: 0 }, { e, pass: 1 }] : [{ e, pass: 0 }]));
        if (steps.length > 1) this.passes[1] = this.target(this.passes[1], width, height);
        gl.useProgram(this.effectProgram);
        gl.bindVertexArray(this.quadVao);
        gl.activeTexture(gl.TEXTURE6);
        gl.uniform1i(u.uPicture, 6);
        gl.uniform2f(u.uSize, width, height);
        steps.forEach(({ e, pass }, i) => {
            const last = i === steps.length - 1;
            gl.bindTexture(gl.TEXTURE_2D, this.passes[i % 2]!.tex);
            gl.bindFramebuffer(gl.FRAMEBUFFER, last ? null : this.passes[(i + 1) % 2]!.fbo);
            gl.uniform1i(u.uKind, e.kind);
            gl.uniform1i(u.uPass, pass);
            gl.uniform1f(u.uAmount, e.amount);
            gl.uniform1f(u.uSizeOf, e.size);
            // Places count from the top and angles turn clockwise, as for layers; the shader's y goes up.
            gl.uniform1f(u.uAngle, -e.angle);
            gl.uniform1f(u.uSpeed, e.speed);
            gl.uniform2f(u.uPoint, e.x, 1 - e.y);
            gl.uniform3fv(u.uColorA, rgb(e.color));
            gl.uniform3fv(u.uColorB, rgb(e.color2));
            gl.uniform1f(u.uTime, e.time);
            gl.uniform1f(u.uProgress, e.progress);
            gl.uniform1f(u.uBar, last ? bar : 0);
            gl.drawArrays(gl.TRIANGLES, 0, 6);
        });
        gl.bindTexture(gl.TEXTURE_2D, null);
    }

    /** One complete scene: background, window, recording, cursor, motion blur and sharpening. */
    private drawScene(params: SceneRenderParams, video: WebGLTexture | null, into: WebGLFramebuffer | null): void {
        const gl = this.gl;
        const width = this.canvas.width;
        const height = this.canvas.height;

        gl.viewport(0, 0, width, height);
        gl.disable(gl.DEPTH_TEST);

        const frameStyleInt =
            params.windowFrameStyle === "macos"
                ? 1
                : params.windowFrameStyle === "windows"
                ? 2
                : params.windowFrameStyle === "macos-light"
                ? 3
                : params.windowFrameStyle === "browser"
                ? 4
                : 0;

        const { scale: winScale, headerHeight, outerY: outerWinY, outerHeight: outerWinH, clientY } = windowLayout(params.windowRect, params.windowFrameStyle);
        const clientX = params.windowRect.x;
        const clientW = params.windowRect.width;
        const clientH = Math.max(1, params.windowRect.height);

        const tiltXRad = ((params.perspectiveTiltX || 0) * Math.PI) / 180;
        const tiltYRad = ((params.perspectiveTiltY || 0) * Math.PI) / 180;

        // The solver already keeps the camera inside the picture, so nothing is limited here:
        // any correction at this point would show as a jump.
        const cameraAt = (cx: number, cy: number): [number, number] => [
            params.stageWidth / 2 + ((cx - 50) / 100) * clientW,
            params.stageHeight / 2 + ((cy - 50) / 100) * clientH,
        ];
        const [camX, camY] = cameraAt(params.cameraCenterX, params.cameraCenterY);
        this.view = { camX, camY, zoom: params.zoom, x: clientX, y: clientY, width: clientW, height: clientH, stageWidth: params.stageWidth, stageHeight: params.stageHeight };

        if (frameStyleInt === 4) {
            this.ensureBrowserBarTexture(params.browserUrl || "app.swoop.studio");
        }

        // -------------------------------------------------------------
        // PASS 1: Unified Scene (Background + Shadow + 3D Window + Video + Privacy + Spotlight + Ripples + Halo)
        // -------------------------------------------------------------
        this.bindPicture(width, height);
        gl.useProgram(this.sceneProgram);
        gl.bindVertexArray(this.quadVao);

        gl.uniform2f(this.sceneUniforms.uCanvasSize, width, height);
        gl.uniform2f(this.sceneUniforms.uStageSize, params.stageWidth, params.stageHeight);

        gl.uniform2f(this.sceneUniforms.uCameraCenter, camX, camY);
        gl.uniform1f(this.sceneUniforms.uZoom, params.zoom);

        gl.uniform4f(
            this.sceneUniforms.uWindowRect,
            params.windowRect.x,
            outerWinY,
            params.windowRect.width,
            outerWinH
        );
        gl.uniform1f(this.sceneUniforms.uBorderRadius, params.borderRadius);
        gl.uniform1f(this.sceneUniforms.uShadowBlur, params.shadowBlur);
        gl.uniform1f(this.sceneUniforms.uShadowOffsetY, params.shadowOffsetY);
        gl.uniform1f(this.sceneUniforms.uShadowOpacity, params.shadowOpacity);

        gl.uniform1i(this.sceneUniforms.uWindowFrameStyle, frameStyleInt);
        gl.uniform1f(this.sceneUniforms.uHeaderHeight, headerHeight);
        gl.uniform1f(this.sceneUniforms.uBorderHighlight, params.borderHighlight !== undefined ? params.borderHighlight : 40.0);
        gl.uniform2f(this.sceneUniforms.uPerspectiveTilt, tiltXRad, tiltYRad);
        gl.uniform4f(
            this.sceneUniforms.uAtmosphere,
            (params.backgroundBlur || 0) / 100,
            (params.vignetteStrength || 0) / 100,
            (params.ambientGlow || 0) / 100,
            0.0
        );

        // Video texture
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, video);
        gl.uniform1i(this.sceneUniforms.uVideoTex, 0);
        const [videoW, videoH] = (video && this.sizes.get(video)) || [0, 0];
        gl.uniform2f(this.sceneUniforms.uVideoResolution, videoW, videoH);
        const texelsPerPixel = videoW / Math.max(1, clientW * params.zoom * (width / params.stageWidth));
        gl.uniform1f(this.sceneUniforms.uTexelsPerPixel, texelsPerPixel);
        // Only an enlarged recording needs sharpening.
        const sharpen = Math.max(0, Math.min(1, (1 / texelsPerPixel - 1) / 0.35)) * (params.zoomEnhance ?? 0.6);
        gl.uniform1f(this.sceneUniforms.uDetail, sharpen);
        gl.uniform1i(this.sceneUniforms.uHasVideo, video && videoW > 0 ? 1 : 0);

        // Browser bar texture
        if (frameStyleInt === 4 && this.browserBarTex) {
            gl.activeTexture(gl.TEXTURE3);
            gl.bindTexture(gl.TEXTURE_2D, this.browserBarTex);
            gl.uniform1i(this.sceneUniforms.uBrowserBarTex, 3);
            gl.uniform1i(this.sceneUniforms.uHasBrowserBar, 1);
        } else {
            gl.uniform1i(this.sceneUniforms.uHasBrowserBar, 0);
        }

        // Background
        const bgModeInt = params.bgMode === "solid" ? 1 : params.bgMode === "image" ? 2 : 0;
        gl.uniform1i(this.sceneUniforms.uBgMode, bgModeInt);
        const stops = params.bgStops;
        gl.uniform4f(this.sceneUniforms.uBgColorStart, stops[0][0], stops[0][1], stops[0][2], 1);
        gl.uniform1i(this.sceneUniforms.uBgStopCount, stops.length);
        gl.uniform4fv(this.sceneUniforms["uBgStops[0]"], stops.flat());
        gl.uniform1f(this.sceneUniforms.uBgAngle, params.bgAngleRad);

        if (this.bgTex) {
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
            gl.uniform1i(this.sceneUniforms.uBgTex, 1);
            gl.uniform2f(this.sceneUniforms.uBgTexResolution, this.bgTexResolution[0], this.bgTexResolution[1]);
        }

        // Cursor pixel coords in video client rect
        const curPxX = params.cursor ? clientX + (params.cursor.x / 100) * clientW : clientX + clientW * 0.5;
        const curPxY = params.cursor ? clientY + (params.cursor.y / 100) * clientH : clientY + clientH * 0.5;

        // SaaS Spotlight
        if (params.spotlight?.active && params.spotlight.dimOpacity > 0.01) {
            const spotRadiusPx = (params.spotlight.radiusPct / 100) * Math.max(clientW, clientH) * 0.5;
            gl.uniform4f(this.sceneUniforms.uSpotlight, curPxX, curPxY, spotRadiusPx, Math.min(0.85, params.spotlight.dimOpacity));
        } else {
            gl.uniform4f(this.sceneUniforms.uSpotlight, 0, 0, 100, 0);
        }

        // Cursor Highlight Halo
        if (params.cursor && params.cursorHalo?.active && params.cursor.opacity > 0.05) {
            gl.uniform4f(
                this.sceneUniforms.uCursorHalo,
                curPxX,
                curPxY,
                (params.cursorHalo.radiusPx || 30.0) * winScale,
                params.cursor.opacity
            );
            gl.uniform4fv(this.sceneUniforms.uCursorHaloColor, params.cursorHalo.color);
        } else {
            gl.uniform4f(this.sceneUniforms.uCursorHalo, 0, 0, 30 * winScale, 0);
        }

        // Privacy Blur Redaction Boxes
        const privBoxes = params.privacyBoxes || [];
        const privCount = Math.min(4, privBoxes.length);
        gl.uniform1i(this.sceneUniforms.uPrivacyCount, privCount);
        if (privCount > 0) {
            const privData = new Float32Array(16);
            for (let i = 0; i < privCount; i++) {
                const pb = privBoxes[i];
                const off = i * 4;
                privData[off] = pb.x / 100;
                privData[off + 1] = pb.y / 100;
                privData[off + 2] = pb.width / 100;
                privData[off + 3] = pb.height / 100;
            }
            gl.uniform4fv(this.sceneUniforms["uPrivacyBoxes[0]"], privData);
        }

        // Ripples
        const ripples = params.ripples || [];
        const ripCount = Math.min(4, ripples.length);
        gl.uniform1i(this.sceneUniforms.uRippleCount, ripCount);
        if (ripCount > 0) {
            const ripData = new Float32Array(16);
            for (let i = 0; i < ripCount; i++) {
                const r = ripples[i];
                const off = i * 4;
                ripData[off] = clientX + (r.isPercent ? (r.x / 100) * clientW : r.x);
                ripData[off + 1] = clientY + (r.isPercent ? (r.y / 100) * clientH : r.y);
                ripData[off + 2] = r.radius;
                ripData[off + 3] = r.alpha;
            }
            gl.uniform4fv(this.sceneUniforms["uRippleData[0]"], ripData);
            gl.uniform4fv(this.sceneUniforms.uRippleColor, params.rippleColor || [0.24, 0.54, 1.0, 0.85]);
        }

        gl.drawArrays(gl.TRIANGLES, 0, 6);

        // -------------------------------------------------------------
        // PASS 2: High-DPI Cursor Quad
        // -------------------------------------------------------------
        const cursorImage = params.cursor && (this.cursors[params.cursor.cursorType] ?? this.cursors.arrow);
        if (params.cursor && cursorImage && params.cursor.opacity > 0.01) {
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

            gl.useProgram(this.cursorProgram);
            gl.bindVertexArray(this.cursorVao);

            gl.uniform2f(this.cursorUniforms.uStageSize, params.stageWidth, params.stageHeight);
            gl.uniform2f(this.cursorUniforms.uCameraCenter, camX, camY);
            gl.uniform1f(this.cursorUniforms.uZoom, params.zoom);
            gl.uniform2f(
                this.cursorUniforms.uWindowCenter,
                params.windowRect.x + params.windowRect.width * 0.5,
                outerWinY + outerWinH * 0.5
            );
            gl.uniform2f(this.cursorUniforms.uPerspectiveTilt, tiltXRad, tiltYRad);

            gl.uniform2f(this.cursorUniforms.uCursorPos, curPxX, curPxY);

            const { aspect } = cursorImage;
            const isText = params.cursor.cursorType === "text";
            const isPointer = params.cursor.cursorType === "pointer";

            let targetH = 32.0 * winScale;
            let targetW = targetH * aspect;
            let hotspotX = 0.08;
            let hotspotY = 0.06;
            let tiltRad = (params.cursor.tiltDeg * Math.PI) / 180;

            if (isText) {
                targetH = 28.0 * winScale;
                targetW = targetH * aspect;
                hotspotX = 0.5;
                hotspotY = 0.5;
                tiltRad = 0.0;
            } else if (isPointer) {
                targetH = 32.0 * winScale;
                targetW = targetH * aspect;
                hotspotX = 0.30;
                hotspotY = 0.06;
            }

            gl.uniform2f(this.cursorUniforms.uHotspot, hotspotX, hotspotY);
            gl.uniform2f(this.cursorUniforms.uCursorSize, targetW, targetH);
            gl.uniform1f(this.cursorUniforms.uCursorScale, params.cursor.scale);
            gl.uniform1f(this.cursorUniforms.uCursorTilt, tiltRad);
            gl.uniform1f(this.cursorUniforms.uCursorOpacity, params.cursor.opacity);

            // Only the cursor's own movement over the recording; the camera's part comes in the last pass.
            let smearX = 0;
            let smearY = 0;
            if (params.shutter) {
                const { open, close } = params.shutter;
                const dx = ((close.cursorX - open.cursorX) / 100) * clientW;
                const dy = ((close.cursorY - open.cursorY) / 100) * clientH;
                const cos = Math.cos(tiltRad);
                const sin = Math.sin(tiltRad);
                smearX = (dx * cos + dy * sin) / Math.max(1, targetW * params.cursor.scale);
                smearY = (dy * cos - dx * sin) / Math.max(1, targetH * params.cursor.scale);
                const limit = Math.min(1, 2.5 / Math.max(1e-6, Math.hypot(smearX, smearY)));
                smearX *= limit;
                smearY *= limit;
            }
            gl.uniform2f(this.cursorUniforms.uSmear, smearX, smearY);

            gl.activeTexture(gl.TEXTURE2);
            gl.bindTexture(gl.TEXTURE_2D, cursorImage.tex);
            gl.uniform1i(this.cursorUniforms.uCursorTex, 2);

            gl.drawArrays(gl.TRIANGLES, 0, 6);
            gl.disable(gl.BLEND);
        }

        // -------------------------------------------------------------
        // Motion blur and sharpening, onto the canvas
        // -------------------------------------------------------------
        gl.bindFramebuffer(gl.FRAMEBUFFER, into);
        gl.useProgram(this.finishProgram);
        gl.bindVertexArray(this.quadVao);
        gl.activeTexture(gl.TEXTURE5);
        gl.bindTexture(gl.TEXTURE_2D, this.picture!.tex);
        gl.uniform1i(this.finishUniforms.uPicture, 5);
        gl.uniform2f(this.finishUniforms.uPictureSize, width, height);
        gl.uniform2f(this.finishUniforms.uStage, params.stageWidth, params.stageHeight);
        gl.uniform3f(this.finishUniforms.uNow, camX, camY, params.zoom);
        for (const [name, state] of [["uOpen", params.shutter?.open], ["uClose", params.shutter?.close]] as const) {
            const [x, y] = state ? cameraAt(state.cx, state.cy) : [camX, camY];
            gl.uniform3f(this.finishUniforms[name], x, y, state ? state.zoom : params.zoom);
        }
        gl.uniform1f(this.finishUniforms.uSharpen, sharpen);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindVertexArray(null);
    }

    private bindPicture(width: number, height: number): void {
        const gl = this.gl;
        this.picture = this.target(this.picture, width, height);
        // Never bound for reading while it is being drawn to.
        gl.activeTexture(gl.TEXTURE5);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.picture.fbo);
    }

    /** A picture of this size to draw into: the old one if it fits. */
    private target(old: Target | null, width: number, height: number): Target {
        if (old?.width === width && old.height === height) return old;
        const gl = this.gl;
        this.free(old);
        const tex = gl.createTexture()!;
        gl.activeTexture(gl.TEXTURE5);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        const fbo = gl.createFramebuffer()!;
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        return { fbo, tex, width, height };
    }

    private free(target: Target | null): void {
        if (!target) return;
        this.gl.deleteFramebuffer(target.fbo);
        this.gl.deleteTexture(target.tex);
    }

    destroy(): void {
        const gl = this.gl;
        for (const t of [this.picture, ...this.finished, ...this.passes]) this.free(t);
        gl.deleteProgram(this.effectProgram);
        gl.deleteProgram(this.gradeProgram);
        if (this.heldTex) gl.deleteTexture(this.heldTex);
        gl.deleteProgram(this.finishProgram);
        if (this.videoTex) gl.deleteTexture(this.videoTex);
        if (this.bgTex) gl.deleteTexture(this.bgTex);
        for (const c of Object.values(this.cursors)) gl.deleteTexture(c.tex);
        if (this.browserBarTex) gl.deleteTexture(this.browserBarTex);
        if (this.overlayTex) gl.deleteTexture(this.overlayTex);
        if (this.quadVbo) gl.deleteBuffer(this.quadVbo);
        if (this.cursorVbo) gl.deleteBuffer(this.cursorVbo);
        if (this.quadVao) gl.deleteVertexArray(this.quadVao);
        if (this.cursorVao) gl.deleteVertexArray(this.cursorVao);
        if (this.overlayVao) gl.deleteVertexArray(this.overlayVao);
        if (this.sceneProgram) gl.deleteProgram(this.sceneProgram);
        if (this.cursorProgram) gl.deleteProgram(this.cursorProgram);
        if (this.overlayProgram) gl.deleteProgram(this.overlayProgram);
    }
}
