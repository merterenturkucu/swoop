/**
 * WebGL2 Shaders for Screen Studio Quality Cinematic Composition
 */

// Fullscreen quad vertex shader
export const QUAD_VERT_SHADER = `#version 300 es
precision highp float;

in vec2 aPosition;
out vec2 vUv;

void main() {
    vUv = aPosition * 0.5 + 0.5;
    // Flip Y for WebGL texture coordinates
    gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

// Unified scene fragment shader (Background + Blur + Ambient Glow + Dual-Layer Shadows + 3D Perspective + 5 Window Headers + Bicubic Video + Motion Blur + Privacy Blur + Spotlight + Ripples + Cursor Halo + Vignette)
export const SCENE_FRAG_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

// Canvas & Stage uniforms
uniform vec2 uCanvasSize;
uniform vec2 uStageSize;

// Camera uniforms
uniform vec2 uCameraCenter;   // In stage pixels (cx * stageW / 100, cy * stageH / 100)
uniform float uZoom;          // Linear scale >= 1.0

// Window geometry uniforms (in stage pixels)
uniform vec4 uWindowRect;     // vec4(winX, winY, winW, winH)
uniform float uBorderRadius;
uniform float uShadowBlur;
uniform float uShadowOffsetY;
uniform float uShadowOpacity;
uniform int uWindowFrameStyle;// 0 = none, 1 = macos dark, 2 = windows 11, 3 = macos light, 4 = browser
uniform float uHeaderHeight;  // in stage pixels
uniform float uBorderHighlight; // Specular outline 0..100
uniform vec2 uPerspectiveTilt;  // (tiltX_rad, tiltY_rad)
uniform vec4 uAtmosphere;       // (bgBlur 0..1, vignette 0..1, ambientGlow 0..1, unused)

// Video & Browser Bar uniforms
uniform sampler2D uVideoTex;
uniform vec2 uVideoResolution;
uniform bool uHasVideo;
uniform float uTexelsPerPixel; // over 1: the recording is shrunk, under 1: enlarged
uniform float uDetail; // 0..1: how much of the softness that enlarging causes is taken out again
uniform sampler2D uBrowserBarTex;
uniform bool uHasBrowserBar;

// Background uniforms
uniform int uBgMode; // 0 = linear gradient, 1 = solid, 2 = custom texture
uniform vec4 uBgColorStart;
uniform float uBgAngle; // CSS angle in radians: 0 points up, clockwise
uniform int uBgStopCount;
uniform vec4 uBgStops[6]; // rgb, position 0..1
uniform sampler2D uBgTex;
uniform vec2 uBgTexResolution;

// Click Ripple uniforms (up to 4 simultaneous clicks)
uniform int uRippleCount;
uniform vec4 uRippleData[4];  // (x_px, y_px, radius_px, alpha)
uniform vec4 uRippleColor;

// SaaS Spotlight & Cursor Halo uniforms
uniform vec4 uSpotlight;      // (x_px, y_px, radius_px, dimOpacity 0..0.85)
uniform vec4 uCursorHalo;     // (x_px, y_px, radius_px, alpha)
uniform vec4 uCursorHaloColor;

// Privacy Blur Redaction Boxes (up to 4 simultaneous, normalized 0..1 window client UV)
uniform int uPrivacyCount;
uniform vec4 uPrivacyBoxes[4]; // (x, y, w, h)

// SDF rounded rectangle
float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + vec2(r);
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

// SDF line segment distance
float sdSegment(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / max(0.0001, dot(ba, ba)), 0.0, 1.0);
    return length(pa - ba * h);
}

// Edge-adaptive upscaling after AMD FSR 1 (EASU, MIT license): twelve source pixels are weighted along
// the direction of the local edge, so enlarged text and thin lines stay sharp and free of stairs.
void easuTap(inout vec3 sum, inout float total, vec2 off, vec2 dir, vec2 len, float lob, float clp, vec3 c) {
    vec2 v = vec2(dot(off, dir), dot(off, vec2(-dir.y, dir.x))) * len;
    float d2 = min(dot(v, v), clp);
    float wb = 0.4 * d2 - 1.0;
    float wa = lob * d2 - 1.0;
    float w = (1.5625 * wb * wb - 0.5625) * wa * wa;
    sum += c * w;
    total += w;
}

void easuEdge(inout vec2 dir, inout float len, float w, float up, float left, float mid, float right, float down) {
    float dx = right - left;
    float dy = down - up;
    dir += vec2(dx, dy) * w;
    float lx = clamp(abs(dx) / max(max(abs(right - mid), abs(mid - left)), 1e-5), 0.0, 1.0);
    float ly = clamp(abs(dy) / max(max(abs(down - mid), abs(mid - up)), 1e-5), 0.0, 1.0);
    len += (lx * lx + ly * ly) * w;
}

float luma(vec3 c) { return c.g + 0.5 * (c.r + c.b); }

vec3 texel(ivec2 p) { return texelFetch(uVideoTex, clamp(p, ivec2(0), ivec2(uVideoResolution) - 1), 0).rgb; }

vec3 sampleSharp(vec2 uv) {
    vec2 pos = uv * uVideoResolution - 0.5;
    ivec2 i = ivec2(floor(pos));
    vec2 f = fract(pos);
    vec3 c01 = texel(i + ivec2(0, -1)), c02 = texel(i + ivec2(1, -1));
    vec3 c10 = texel(i + ivec2(-1, 0)), c11 = texel(i), c12 = texel(i + ivec2(1, 0)), c13 = texel(i + ivec2(2, 0));
    vec3 c20 = texel(i + ivec2(-1, 1)), c21 = texel(i + ivec2(0, 1)), c22 = texel(i + ivec2(1, 1)), c23 = texel(i + ivec2(2, 1));
    vec3 c31 = texel(i + ivec2(0, 2)), c32 = texel(i + ivec2(1, 2));
    float l11 = luma(c11), l12 = luma(c12), l21 = luma(c21), l22 = luma(c22);

    vec2 dir = vec2(0.0);
    float len = 0.0;
    easuEdge(dir, len, (1.0 - f.x) * (1.0 - f.y), luma(c01), luma(c10), l11, l12, l21);
    easuEdge(dir, len, f.x * (1.0 - f.y), luma(c02), l11, l12, luma(c13), l22);
    easuEdge(dir, len, (1.0 - f.x) * f.y, l11, luma(c20), l21, l22, luma(c31));
    easuEdge(dir, len, f.x * f.y, l12, l21, l22, luma(c23), luma(c32));

    float d = dot(dir, dir);
    dir = d < 3e-5 ? vec2(1.0, 0.0) : dir * inversesqrt(d);
    len = len * 0.5;
    len *= len;
    float stretch = 1.0 / max(abs(dir.x), abs(dir.y));
    vec2 len2 = vec2(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);
    float lob = 0.5 - 0.29 * len;
    float clp = 1.0 / lob;

    vec3 sum = vec3(0.0);
    float total = 0.0;
    easuTap(sum, total, vec2(0.0, -1.0) - f, dir, len2, lob, clp, c01);
    easuTap(sum, total, vec2(1.0, -1.0) - f, dir, len2, lob, clp, c02);
    easuTap(sum, total, vec2(-1.0, 0.0) - f, dir, len2, lob, clp, c10);
    easuTap(sum, total, vec2(0.0, 0.0) - f, dir, len2, lob, clp, c11);
    easuTap(sum, total, vec2(1.0, 0.0) - f, dir, len2, lob, clp, c12);
    easuTap(sum, total, vec2(2.0, 0.0) - f, dir, len2, lob, clp, c13);
    easuTap(sum, total, vec2(-1.0, 1.0) - f, dir, len2, lob, clp, c20);
    easuTap(sum, total, vec2(0.0, 1.0) - f, dir, len2, lob, clp, c21);
    easuTap(sum, total, vec2(1.0, 1.0) - f, dir, len2, lob, clp, c22);
    easuTap(sum, total, vec2(2.0, 1.0) - f, dir, len2, lob, clp, c23);
    easuTap(sum, total, vec2(0.0, 2.0) - f, dir, len2, lob, clp, c31);
    easuTap(sum, total, vec2(1.0, 2.0) - f, dir, len2, lob, clp, c32);
    vec3 lo = min(min(c11, c12), min(c21, c22));
    vec3 hi = max(max(c11, c12), max(c21, c22));
    vec3 c = clamp(sum / total, lo, hi);
    if (uDetail <= 0.0) return c;

    // An enlarged edge is as wide as a source pixel, so it has to be steepened at that size: away from the
    // average of the source pixels around it. Staying within the nearest four keeps halos out.
    vec4 ox = vec4(-1.0, 0.0, 1.0, 2.0) - f.x;
    vec4 oy = vec4(-1.0, 0.0, 1.0, 2.0) - f.y;
    vec4 wx = exp(-0.6 * ox * ox);
    vec4 wy = exp(-0.6 * oy * oy);
    vec3 around = wy.x * (wx.y * c01 + wx.z * c02) + wy.w * (wx.y * c31 + wx.z * c32)
                + wy.y * (wx.x * c10 + wx.y * c11 + wx.z * c12 + wx.w * c13)
                + wy.z * (wx.x * c20 + wx.y * c21 + wx.z * c22 + wx.w * c23);
    around /= (wy.x + wy.w) * (wx.y + wx.z) + (wy.y + wy.z) * (wx.x + wx.y + wx.z + wx.w);
    vec3 margin = (hi - lo) * 0.08 * uDetail;
    return clamp(c + (c - around) * 2.2 * uDetail, max(lo - margin, 0.0), min(hi + margin, 1.0));
}

// Shrinking: four samples inside the output pixel, one mip level finer than usual. Sharper than plain mipmaps.
vec3 sampleShrunk(vec2 uv) {
    vec2 o = 0.25 * uTexelsPerPixel / uVideoResolution;
    float lod = max(0.0, log2(uTexelsPerPixel) - 1.0);
    return 0.25 * (textureLod(uVideoTex, uv + vec2(-o.x, -o.y), lod).rgb + textureLod(uVideoTex, uv + vec2(o.x, -o.y), lod).rgb
                 + textureLod(uVideoTex, uv + vec2(-o.x, o.y), lod).rgb + textureLod(uVideoTex, uv + o, lod).rgb);
}

// Multi-tap frosted privacy redaction blur
vec4 samplePrivacyBlur(sampler2D tex, vec2 uv, vec2 texSize) {
    vec2 pixelUv = floor(uv * (texSize / 16.0)) / (texSize / 16.0);
    vec2 stepUv = 10.0 / max(vec2(64.0), texSize);
    vec4 acc = vec4(0.0);
    acc += textureLod(tex, clamp(pixelUv + vec2(-stepUv.x, -stepUv.y), 0.0, 1.0), 0.0);
    acc += textureLod(tex, clamp(pixelUv + vec2(0.0, -stepUv.y), 0.0, 1.0), 0.0);
    acc += textureLod(tex, clamp(pixelUv + vec2(stepUv.x, -stepUv.y), 0.0, 1.0), 0.0);
    acc += textureLod(tex, clamp(pixelUv + vec2(-stepUv.x, 0.0), 0.0, 1.0), 0.0);
    acc += textureLod(tex, clamp(pixelUv, 0.0, 1.0), 0.0);
    acc += textureLod(tex, clamp(pixelUv + vec2(stepUv.x, 0.0), 0.0, 1.0), 0.0);
    acc += textureLod(tex, clamp(pixelUv + vec2(-stepUv.x, stepUv.y), 0.0, 1.0), 0.0);
    acc += textureLod(tex, clamp(pixelUv + vec2(0.0, stepUv.y), 0.0, 1.0), 0.0);
    acc += textureLod(tex, clamp(pixelUv + vec2(stepUv.x, stepUv.y), 0.0, 1.0), 0.0);
    vec4 blurred = acc / 9.0;
    return mix(blurred, vec4(0.14, 0.15, 0.20, 1.0), 0.18);
}

// Inverse 3D ray-plane intersection around winCenter
vec2 unwarpPerspective(vec2 stagePos, vec2 winCenter, vec2 tiltRad, float camDist) {
    if (abs(tiltRad.x) < 0.0005 && abs(tiltRad.y) < 0.0005) {
        return stagePos;
    }
    float cx = cos(tiltRad.x);
    float sx = sin(tiltRad.x);
    float cy = cos(tiltRad.y);
    float sy = sin(tiltRad.y);

    // Rotation R = Ry(tiltY) * Rx(tiltX)
    vec3 r0 = vec3(cy, 0.0, -sy);
    vec3 r1 = vec3(sy * sx, cx, cy * sx);
    vec3 n  = vec3(sy * cx, -sx, cy * cx);

    vec2 rel = stagePos - winCenter;
    float denom = rel.x * n.x + rel.y * n.y + camDist * n.z;
    if (denom <= 1.0) return stagePos + vec2(100000.0);
    float t = (camDist * n.z) / denom;
    vec3 q = vec3(t * rel.x, t * rel.y, (t - 1.0) * camDist);
    return winCenter + vec2(dot(q, r0), dot(q, r1));
}

void main() {
    vec2 pixelPos = vec2(vUv.x * uStageSize.x, (1.0 - vUv.y) * uStageSize.y);
    vec2 stagePos = (pixelPos - uStageSize * 0.5) / uZoom + uCameraCenter;

    // -------------------------------------------------------------
    // 1. Render Background (Gradients / Solid / Cover Texture + Blur)
    // -------------------------------------------------------------
    float px = uStageSize.x / (uCanvasSize.x * uZoom); // size of one output pixel in stage units
    vec4 bgColor = vec4(0.08, 0.08, 0.11, 1.0);
    float bgBlur = uAtmosphere.x;
    if (uBgMode == 0) {
        vec2 dir = vec2(sin(uBgAngle), -cos(uBgAngle));
        float extent = abs(dir.x) * uStageSize.x + abs(dir.y) * uStageSize.y;
        float t = clamp(dot(stagePos - uStageSize * 0.5, dir) / extent + 0.5, 0.0, 1.0);
        if (bgBlur > 0.01) {
            t = mix(t, smoothstep(0.0, 1.0, t), bgBlur);
        }
        vec3 g = uBgStops[0].rgb;
        for (int i = 1; i < 6; i++) {
            if (i >= uBgStopCount) break;
            g = mix(g, uBgStops[i].rgb, clamp((t - uBgStops[i - 1].a) / max(0.0001, uBgStops[i].a - uBgStops[i - 1].a), 0.0, 1.0));
        }
        bgColor = vec4(g, 1.0);
    } else if (uBgMode == 1) {
        bgColor = uBgColorStart;
    } else if (uBgMode == 2 && uBgTexResolution.x > 0.0) {
        vec2 bgAspect = vec2(uStageSize.x / uBgTexResolution.x, uStageSize.y / uBgTexResolution.y);
        float scale = max(bgAspect.x, bgAspect.y);
        vec2 scaledSize = uBgTexResolution * scale;
        vec2 offset = (scaledSize - uStageSize) * 0.5;
        vec2 bgUv = clamp((stagePos + offset) / scaledSize, 0.0, 1.0);
        if (bgBlur > 0.01) {
            float r = bgBlur * 0.022;
            vec4 bAcc = texture(uBgTex, bgUv) * 0.24;
            bAcc += texture(uBgTex, clamp(bgUv + vec2(r, 0.0), 0.0, 1.0)) * 0.11;
            bAcc += texture(uBgTex, clamp(bgUv + vec2(-r, 0.0), 0.0, 1.0)) * 0.11;
            bAcc += texture(uBgTex, clamp(bgUv + vec2(0.0, r), 0.0, 1.0)) * 0.11;
            bAcc += texture(uBgTex, clamp(bgUv + vec2(0.0, -r), 0.0, 1.0)) * 0.11;
            bAcc += texture(uBgTex, clamp(bgUv + vec2(r * 0.7, r * 0.7), 0.0, 1.0)) * 0.08;
            bAcc += texture(uBgTex, clamp(bgUv + vec2(-r * 0.7, r * 0.7), 0.0, 1.0)) * 0.08;
            bAcc += texture(uBgTex, clamp(bgUv + vec2(r * 0.7, -r * 0.7), 0.0, 1.0)) * 0.08;
            bAcc += texture(uBgTex, clamp(bgUv + vec2(-r * 0.7, -r * 0.7), 0.0, 1.0)) * 0.08;
            bgColor = bAcc;
        } else {
            bgColor = texture(uBgTex, bgUv);
        }
    }

    // -------------------------------------------------------------
    // 2. 3D Perspective Unwarping & Ambient Glow + Multi-layer Studio Shadows
    // -------------------------------------------------------------
    vec2 winCenter = uWindowRect.xy + uWindowRect.zw * 0.5;
    vec2 winHalf = uWindowRect.zw * 0.5;
    float r = min(uBorderRadius, min(winHalf.x, winHalf.y));
    float camDist = max(uStageSize.x, uStageSize.y) * 1.8;

    vec2 planePos = unwarpPerspective(stagePos, winCenter, uPerspectiveTilt, camDist);
    float dWindow = sdRoundedBox(planePos - winCenter, winHalf, r);

    vec4 finalColor = bgColor;

    // Ambient Backlight Glow behind window
    float ambientGlow = uAtmosphere.z;
    if (ambientGlow > 0.01 && dWindow > 0.0) {
        float glowRadius = 110.0 + ambientGlow * 90.0;
        float glowFalloff = pow(1.0 - smoothstep(0.0, glowRadius, dWindow), 2.2);
        vec3 glowHue = mix(uBgStops[0].rgb, uBgStops[max(0, uBgStopCount - 1)].rgb, 0.5);
        glowHue = mix(glowHue, vec3(0.45, 0.38, 0.98), 0.45);
        finalColor.rgb += glowHue * glowFalloff * (ambientGlow * 0.35);
    }

    // Dynamic shadow offset reacts to 3D tilt
    vec2 tiltShadowShift = vec2(sin(uPerspectiveTilt.y) * 28.0, -sin(uPerspectiveTilt.x) * 24.0);

    if (uShadowOpacity > 0.0 && uShadowBlur > 0.0) {
        vec2 contactCenter = winCenter + vec2(0.0, max(2.0, uShadowOffsetY * 0.35)) + tiltShadowShift * 0.4;
        float dContact = sdRoundedBox(planePos - contactCenter, winHalf, r);
        float contactBlur = max(3.5, uShadowBlur * 0.22);
        float contactAlpha = uShadowOpacity * 0.72 * (1.0 - smoothstep(-1.0, contactBlur, dContact));
        contactAlpha = pow(clamp(contactAlpha, 0.0, 1.0), 1.4);

        vec2 ambientCenter = winCenter + vec2(0.0, uShadowOffsetY * 1.15) + tiltShadowShift;
        float dAmbient = sdRoundedBox(planePos - ambientCenter, winHalf, r);
        float ambientBlur = uShadowBlur * 1.35 + 14.0;
        float ambientAlpha = uShadowOpacity * 0.45 * (1.0 - smoothstep(-2.0, ambientBlur, dAmbient));
        ambientAlpha = pow(clamp(ambientAlpha, 0.0, 1.0), 1.15);

        float totalShadow = clamp(contactAlpha + ambientAlpha, 0.0, 1.0);
        finalColor = mix(finalColor, vec4(0.0, 0.0, 0.02, 1.0), totalShadow);
    }

    // -------------------------------------------------------------
    // 3. Window Specular Glass Highlight (1.5px Bevel Light)
    // -------------------------------------------------------------
    if (uBorderHighlight > 0.0) {
        float borderDist = abs(dWindow);
        float borderAlpha = (1.0 - smoothstep(0.0, 1.5, borderDist)) * (uBorderHighlight * 0.01);
        float topLight = clamp(0.5 + 0.5 * (winCenter.y - planePos.y) / max(1.0, winHalf.y), 0.35, 1.0);
        vec4 highlightColor = vec4(1.0, 1.0, 1.0, 0.35 * topLight);
        finalColor = mix(finalColor, highlightColor, borderAlpha * (1.0 - step(0.5, dWindow)));
    }

    // -------------------------------------------------------------
    // 4. Window Content (Header + Video + Privacy Blur + Ripples + Spotlight + Cursor Halo)
    // -------------------------------------------------------------
    if (dWindow <= px) {
        float edgeAlpha = clamp(0.5 - dWindow / px, 0.0, 1.0);

        bool hasHeader = (uWindowFrameStyle != 0 && uHeaderHeight > 4.0);
        bool inHeader = hasHeader && (planePos.y < (uWindowRect.y + uHeaderHeight));

        if (inHeader) {
            vec4 headerColor = vec4(0.11, 0.11, 0.14, 0.98);
            bool isLightMac = (uWindowFrameStyle == 3);
            bool isWindows = (uWindowFrameStyle == 2);
            bool isBrowser = (uWindowFrameStyle == 4);

            if (isLightMac) {
                headerColor = vec4(0.94, 0.94, 0.96, 0.98);
            } else if (isWindows) {
                headerColor = vec4(0.09, 0.09, 0.11, 0.98);
            } else if (isBrowser) {
                headerColor = vec4(0.10, 0.10, 0.13, 0.99);
            }

            // Bottom separator line
            if (planePos.y >= (uWindowRect.y + uHeaderHeight - 1.0)) {
                headerColor = isLightMac ? vec4(0.82, 0.82, 0.85, 1.0) : vec4(0.24, 0.24, 0.28, 1.0);
            }

            float dotY = uWindowRect.y + uHeaderHeight * 0.5;
            if (isWindows) {
                // Windows 11 Caption Buttons on Top-Right (Minimize, Maximize, Close)
                float rightEdge = uWindowRect.x + uWindowRect.z;
                // Close X (right - 22)
                vec2 closeC = vec2(rightEdge - 22.0, dotY);
                float dCloseBg = sdRoundedBox(planePos - closeC, vec2(18.0, uHeaderHeight * 0.48), 2.0);
                float dX = min(
                    sdSegment(planePos, closeC + vec2(-4.5, -4.5), closeC + vec2(4.5, 4.5)),
                    sdSegment(planePos, closeC + vec2(4.5, -4.5), closeC + vec2(-4.5, 4.5))
                );
                if (dX < 1.2 && dCloseBg < 0.0) {
                    headerColor = mix(headerColor, vec4(0.90, 0.90, 0.94, 1.0), clamp(1.2 - dX, 0.0, 1.0));
                }
                // Maximize Square (right - 60)
                vec2 maxC = vec2(rightEdge - 60.0, dotY);
                float dSq = abs(sdRoundedBox(planePos - maxC, vec2(4.5, 4.5), 1.0));
                if (dSq < 1.1) {
                    headerColor = mix(headerColor, vec4(0.75, 0.75, 0.80, 1.0), clamp(1.1 - dSq, 0.0, 1.0));
                }
                // Minimize Dash (right - 96)
                vec2 minC = vec2(rightEdge - 96.0, dotY);
                float dMin = sdSegment(planePos, minC + vec2(-4.5, 0.0), minC + vec2(4.5, 0.0));
                if (dMin < 1.0) {
                    headerColor = mix(headerColor, vec4(0.75, 0.75, 0.80, 1.0), clamp(1.0 - dMin, 0.0, 1.0));
                }
            } else {
                // macOS & Browser traffic lights
                float dotRadius = 5.5;
                float dRed = length(planePos - vec2(uWindowRect.x + 20.0, dotY)) - dotRadius;
                if (dRed <= 1.0) headerColor = mix(headerColor, vec4(1.0, 0.37, 0.34, 1.0), clamp(0.5 - dRed / px, 0.0, 1.0));

                float dYellow = length(planePos - vec2(uWindowRect.x + 38.0, dotY)) - dotRadius;
                if (dYellow <= 1.0) headerColor = mix(headerColor, vec4(1.0, 0.74, 0.18, 1.0), clamp(0.5 - dYellow / px, 0.0, 1.0));

                float dGreen = length(planePos - vec2(uWindowRect.x + 56.0, dotY)) - dotRadius;
                if (dGreen <= 1.0) headerColor = mix(headerColor, vec4(0.15, 0.79, 0.25, 1.0), clamp(0.5 - dGreen / px, 0.0, 1.0));

                if (isBrowser) {
                    // Centered URL address pill
                    float pillW = min(460.0, uWindowRect.z * 0.46);
                    float pillH = 26.0;
                    vec2 pillCenter = vec2(winCenter.x, dotY);
                    float dPill = sdRoundedBox(planePos - pillCenter, vec2(pillW * 0.5, pillH * 0.5), 8.0);
                    if (dPill <= 1.0) {
                        vec4 pillColor = vec4(0.17, 0.17, 0.21, 1.0);
                        if (abs(dPill) < 1.0) {
                            pillColor = mix(pillColor, vec4(1.0, 1.0, 1.0, 0.16), 0.35);
                        }
                        if (uHasBrowserBar) {
                            vec2 barUv = (planePos - (pillCenter - vec2(pillW * 0.5, pillH * 0.5))) / vec2(pillW, pillH);
                            if (barUv.x >= 0.0 && barUv.x <= 1.0 && barUv.y >= 0.0 && barUv.y <= 1.0) {
                                vec4 urlTextCol = texture(uBrowserBarTex, barUv);
                                pillColor = mix(pillColor, vec4(urlTextCol.rgb, 1.0), urlTextCol.a);
                            }
                        }
                        headerColor = mix(headerColor, pillColor, clamp(0.5 - dPill / px, 0.0, 1.0));
                    }
                }
            }

            finalColor = mix(finalColor, headerColor, edgeAlpha);
        } else {
            float topOffset = hasHeader ? uHeaderHeight : 0.0;
            vec2 clientPos = vec2(uWindowRect.x, uWindowRect.y + topOffset);
            vec2 clientSize = vec2(uWindowRect.z, max(1.0, uWindowRect.w - topOffset));
            vec2 texUv = clamp((planePos - clientPos) / clientSize, 0.0, 1.0);

            vec4 videoColor = vec4(0.06, 0.06, 0.08, 1.0);
            if (uHasVideo && uVideoResolution.x > 0.0) {
                // Check Privacy Blur Redaction Boxes first
                bool inPrivacyBox = false;
                for (int p = 0; p < 4; p++) {
                    if (p >= uPrivacyCount) break;
                    vec4 pb = uPrivacyBoxes[p];
                    if (texUv.x >= pb.x && texUv.x <= pb.x + pb.z && texUv.y >= pb.y && texUv.y <= pb.y + pb.w) {
                        inPrivacyBox = true;
                        break;
                    }
                }

                if (inPrivacyBox) {
                    videoColor = samplePrivacyBlur(uVideoTex, texUv, uVideoResolution);
                } else {
                    float shrink = smoothstep(1.0, 1.15, uTexelsPerPixel);
                    vec3 c = shrink < 1.0 ? sampleSharp(texUv) : vec3(0.0);
                    if (shrink > 0.0) c = mix(c, sampleShrunk(texUv), shrink);
                    videoColor = vec4(c, 1.0);
                }
            }

            // Subtle 3D tilt sheen on window glass
            if (abs(uPerspectiveTilt.x) > 0.001 || abs(uPerspectiveTilt.y) > 0.001) {
                float sheen = ((planePos.x - winCenter.x) / max(1.0, winHalf.x)) * sin(uPerspectiveTilt.y)
                            - ((planePos.y - winCenter.y) / max(1.0, winHalf.y)) * sin(uPerspectiveTilt.x);
                videoColor.rgb += vec3(clamp(sheen * 0.08, -0.04, 0.06));
            }

            // SaaS Spotlight / Focus Dimmer
            if (uSpotlight.w > 0.01) {
                float spotDist = length(planePos - uSpotlight.xy);
                float spotMask = smoothstep(uSpotlight.z * 0.72, uSpotlight.z * 1.35, spotDist);
                videoColor.rgb *= (1.0 - spotMask * uSpotlight.w);
            }

            finalColor = mix(finalColor, videoColor, edgeAlpha);

            // Cursor Highlight Halo (behind cursor)
            if (uCursorHalo.w > 0.01) {
                float haloD = length(planePos - uCursorHalo.xy);
                float haloGlow = (1.0 - smoothstep(0.0, uCursorHalo.z, haloD)) * uCursorHalo.w * 0.45;
                float haloRing = (1.0 - smoothstep(0.0, 2.2, abs(haloD - uCursorHalo.z * 0.65))) * uCursorHalo.w * 0.75;
                float haloAlpha = clamp(haloGlow + haloRing, 0.0, 1.0);
                if (haloAlpha > 0.01) {
                    finalColor = mix(finalColor, uCursorHaloColor, haloAlpha * edgeAlpha);
                }
            }

            // ---------------------------------------------------------
            // 5. Screen Studio Click Ripples (Core Flash + Dual Shockwaves)
            // ---------------------------------------------------------
            for (int i = 0; i < 4; i++) {
                if (i >= uRippleCount) break;
                vec2 ripCenter = uRippleData[i].xy;
                float ripRadius = uRippleData[i].z;
                float ripAlpha = uRippleData[i].w;

                float dist = length(planePos - ripCenter);

                float coreRadius = max(4.0, ripRadius * 0.45);
                float coreAlpha = (1.0 - smoothstep(0.0, coreRadius, dist)) * (ripAlpha * 0.50);

                float ringThickness = 2.8;
                float ringD = abs(dist - ripRadius);
                float ring1 = (1.0 - smoothstep(0.0, ringThickness, ringD)) * ripAlpha;

                float echoRadius = ripRadius * 0.62;
                float echoD = abs(dist - echoRadius);
                float ring2 = (1.0 - smoothstep(0.0, ringThickness * 0.8, echoD)) * (ripAlpha * 0.32);

                float totalRipAlpha = clamp(coreAlpha + ring1 + ring2, 0.0, 1.0);
                if (totalRipAlpha > 0.01) {
                    finalColor = mix(finalColor, uRippleColor, totalRipAlpha * edgeAlpha);
                }
            }
        }
    }

    // -------------------------------------------------------------
    // 6. Cinematic Vignette & Subtle Analog Studio Dither
    // -------------------------------------------------------------
    float vignette = uAtmosphere.y;
    if (vignette > 0.01) {
        float edgeDist = length(vUv - 0.5) * 1.414;
        float vigFactor = smoothstep(0.42, 1.15, edgeDist) * (vignette * 0.55);
        finalColor.rgb *= (1.0 - vigFactor);
    }

    if (dWindow > 0.0) {
        float noise = fract(sin(dot(pixelPos, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
        finalColor.rgb += vec3(noise * 0.004);
    }

    fragColor = finalColor;
}
`;

// Cursor Quad Vertex Shader (rotates & scales high-DPI cursor quad with matching 3D perspective)
export const CURSOR_VERT_SHADER = `#version 300 es
precision highp float;

in vec2 aVertex; // Unit quad -0.5..0.5
out vec2 vCursorUv;

uniform vec2 uStageSize;
uniform vec2 uCameraCenter;
uniform float uZoom;
uniform vec2 uWindowCenter;
uniform vec2 uPerspectiveTilt;

uniform vec2 uCursorPos;   // In stage pixels
uniform vec2 uCursorSize;  // Width and height in stage pixels
uniform vec2 uHotspot;     // Normalized hotspot offset (e.g. 0.125, 0.09375)
uniform float uCursorTilt; // Rotation in radians
uniform float uCursorScale;
uniform vec2 uSmear;       // The quad grows by this much, so the blur is not cut off

vec2 projectPerspective(vec2 stagePos, vec2 winCenter, vec2 tiltRad, float camDist) {
    if (abs(tiltRad.x) < 0.0005 && abs(tiltRad.y) < 0.0005) {
        return stagePos;
    }
    float cx = cos(tiltRad.x);
    float sx = sin(tiltRad.x);
    float cy = cos(tiltRad.y);
    float sy = sin(tiltRad.y);

    vec3 r0 = vec3(cy, 0.0, -sy);
    vec3 r1 = vec3(sy * sx, cx, cy * sx);

    vec2 local = stagePos - winCenter;
    vec3 q = local.x * r0 + local.y * r1;
    float factor = camDist / max(1.0, camDist + q.z);
    return winCenter + q.xy * factor;
}

void main() {
    vec2 corner = aVertex * (1.0 + abs(uSmear));
    vCursorUv = corner + 0.5;

    // Offset relative to hotspot
    vec2 p = (corner + 0.5 - uHotspot) * uCursorSize * uCursorScale;

    // Apply Screen Studio dynamic tilt
    float cosT = cos(uCursorTilt);
    float sinT = sin(uCursorTilt);
    vec2 rotated = vec2(p.x * cosT - p.y * sinT, p.x * sinT + p.y * cosT);

    // World position on window plane -> forward 3D project matching scene shader
    vec2 stagePos = uCursorPos + rotated;
    float camDist = max(uStageSize.x, uStageSize.y) * 1.8;
    vec2 projectedPos = projectPerspective(stagePos, uWindowCenter, uPerspectiveTilt, camDist);

    // Transform through camera
    vec2 cameraPos = (projectedPos - uCameraCenter) * uZoom + uStageSize * 0.5;

    // Convert to NDC (-1 to 1) with top-left origin
    vec2 ndc = (cameraPos / uStageSize) * 2.0 - 1.0;
    gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
}
`;

// Cursor: averages the cursor over the distance it covers while the shutter is open
export const CURSOR_FRAG_SHADER = `#version 300 es
precision highp float;

in vec2 vCursorUv;
out vec4 fragColor;

uniform sampler2D uCursorTex;
uniform float uCursorOpacity;
uniform vec2 uSmear; // in cursor widths and heights

void main() {
    int n = 1 + int(min(31.0, ceil(length(uSmear) * 28.0)));
    vec4 sum = vec4(0.0);
    for (int i = 0; i < n; i++) {
        vec2 uv = vCursorUv + uSmear * ((float(i) + 0.5) / float(n) - 0.5);
        vec2 inside = step(vec2(0.0), uv) * step(uv, vec2(1.0));
        sum += texture(uCursorTex, uv) * inside.x * inside.y;
    }
    fragColor = sum / float(n) * uCursorOpacity; // premultiplied
}
`;

/**
 * Last pass over the finished sharp picture.
 *
 * Moving: a real shutter. The camera only pans and zooms, so where every pixel was at any moment is
 * known exactly. The picture is averaged along that path in linear light, as on a film frame.
 * The window edge, shadow and background move with it.
 * Resting: contrast-adaptive sharpening (after AMD FSR 1 RCAS, MIT license) for the enlarged recording.
 */
export const FINISH_FRAG_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uPicture;
uniform vec2 uPictureSize;
uniform vec2 uStage;
uniform vec3 uNow;   // camera x, y (stage pixels, y down) and zoom
uniform vec3 uOpen;  // the same when the shutter opens
uniform vec3 uClose; // and when it closes
uniform float uSharpen;

vec2 trace(vec2 p, float s) {
    vec2 cam = mix(uOpen.xy, uClose.xy, s);
    float zoom = uOpen.z * pow(uClose.z / uOpen.z, s);
    return (p / zoom + cam - uNow.xy) * uNow.z;
}

vec2 toUv(vec2 p) { return clamp(vec2(p.x, -p.y) / uStage + 0.5, 0.0, 1.0); }

void main() {
    vec3 e = texture(uPicture, vUv).rgb;
    vec2 p = vec2(vUv.x - 0.5, 0.5 - vUv.y) * uStage;
    vec2 path = (trace(p, 1.0) - trace(p, 0.0)) * uPictureSize / uStage;
    float distance = length(path);

    vec3 still = e;
    if (uSharpen > 0.0 && distance < 1.5) {
        vec2 px = 1.0 / uPictureSize;
        vec3 b = texture(uPicture, vUv + vec2(0.0, px.y)).rgb;
        vec3 d = texture(uPicture, vUv - vec2(px.x, 0.0)).rgb;
        vec3 f = texture(uPicture, vUv + vec2(px.x, 0.0)).rgb;
        vec3 h = texture(uPicture, vUv - vec2(0.0, px.y)).rgb;
        vec3 lo = min(min(b, d), min(f, h));
        vec3 hi = max(max(b, d), max(f, h));
        vec3 hitLo = min(lo, e) / max(4.0 * hi, vec3(1e-4));
        vec3 hitHi = (1.0 - max(hi, e)) / min(4.0 * lo - 4.0, vec3(-1e-4));
        vec3 room = max(-hitLo, hitHi);
        float lobe = max(-0.1875, min(max(room.r, max(room.g, room.b)), 0.0)) * uSharpen;
        still = (lobe * (b + d + f + h) + e) / (4.0 * lobe + 1.0);
    }
    if (distance < 0.5) {
        fragColor = vec4(still, 1.0);
        return;
    }
    int n = int(clamp(ceil(distance * 0.9), 4.0, 48.0));
    vec3 sum = vec3(0.0);
    for (int i = 0; i < n; i++) {
        vec3 c = textureLod(uPicture, toUv(trace(p, (float(i) + 0.5) / float(n))), 0.0).rgb;
        sum += c * c;
    }
    fragColor = vec4(mix(still, sqrt(sum / float(n)), smoothstep(0.5, 1.5, distance)), 1.0);
}
`;

/**
 * The very last step before the texts: a transition between two finished pictures, then color, bars and grain.
 * Both pictures are complete scenes, so a transition mixes what the viewer really sees.
 */
export const GRADE_FRAG_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform bool uHasFrom; // false: from or to black
uniform bool uHasTo;
uniform int uKind;     // 0: no transition, uTo is the picture
uniform float uT;      // 0..1
uniform vec2 uSize;    // canvas pixels
uniform vec4 uTone;    // exposure, contrast, saturation, temperature, each -1..1
uniform int uLook;
uniform float uLookStrength;
uniform float uGrain;
uniform float uSeed;
uniform float uBar;    // height of each black bar, 0..0.5
uniform float uGrainSize;

vec3 fromAt(vec2 uv) { return uHasFrom ? textureLod(uFrom, clamp(uv, 0.0, 1.0), 0.0).rgb : vec3(0.0); }
vec3 toAt(vec2 uv) { return uHasTo ? textureLod(uTo, clamp(uv, 0.0, 1.0), 0.0).rgb : vec3(0.0); }
// Light adds up linearly; mixing the stored values would dip dark in the middle.
vec3 blend(vec3 a, vec3 b, float t) { return sqrt(mix(a * a, b * b, t)); }
float ease(float t) { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }
float random(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

// Both pictures side by side, moving together; blurred along the way like a fast pan.
vec3 slide(float direction, float t, float smear) {
    vec3 sum = vec3(0.0);
    const int N = 40;
    float jitter = random(vUv * uSize) - 0.5; // turns repeated edges into a smooth streak
    for (int i = 0; i < N; i++) {
        float x = vUv.x + direction * t + ((float(i) + 0.5 + jitter) / float(N) - 0.5) * smear;
        bool next = direction > 0.0 ? x > 1.0 : x < 0.0;
        vec3 c = next ? toAt(vec2(x - direction, vUv.y)) : fromAt(vec2(x, vUv.y));
        sum += c * c;
    }
    return sqrt(sum / float(N));
}

vec3 radial(bool next, float scale, float smear) {
    vec3 sum = vec3(0.0);
    const int N = 20;
    float jitter = random(vUv * uSize) - 0.5;
    for (int i = 0; i < N; i++) {
        float k = scale * (1.0 + ((float(i) + 0.5 + jitter) / float(N) - 0.5) * smear);
        vec2 uv = (vUv - 0.5) / k + 0.5;
        vec3 c = next ? toAt(uv) : fromAt(uv);
        sum += c * c;
    }
    return sqrt(sum / float(N));
}

vec3 soft(bool next, float radius) {
    vec3 sum = vec3(0.0);
    const int N = 40;
    float turn = random(vUv * uSize) * 6.2832;
    for (int i = 0; i < N; i++) {
        float a = float(i) * 2.39996 + turn;
        vec2 uv = vUv + vec2(cos(a) * uSize.y / uSize.x, sin(a)) * sqrt((float(i) + 0.5) / float(N)) * radius;
        vec3 c = next ? toAt(uv) : fromAt(uv);
        sum += c * c;
    }
    return sqrt(sum / float(N));
}

vec3 picture() {
    if (uKind == 0) return toAt(vUv);
    float t = ease(uT);
    float speed = 30.0 * uT * uT * (uT - 1.0) * (uT - 1.0); // of the easing above
    if (uKind == 1) return blend(fromAt(vUv), toAt(vUv), smoothstep(0.0, 1.0, uT));
    if (uKind == 2) return uT < 0.5 ? fromAt(vUv) * (1.0 - smoothstep(0.0, 0.5, uT)) : toAt(vUv) * smoothstep(0.5, 1.0, uT);
    if (uKind == 3) return uT < 0.5 ? blend(fromAt(vUv), vec3(1.0), smoothstep(0.0, 0.5, uT)) : blend(vec3(1.0), toAt(vUv), smoothstep(0.5, 1.0, uT));
    if (uKind == 4 || uKind == 5) {
        float x = uKind == 4 ? 1.0 - vUv.x : vUv.x;
        float edge = t * 1.06 - 0.03;
        return blend(toAt(vUv), fromAt(vUv), smoothstep(edge - 0.03, edge + 0.03, x));
    }
    if (uKind == 6) return slide(1.0, t, speed * 0.03);
    if (uKind == 7) return slide(-1.0, t, speed * 0.03);
    if (uKind == 8) return slide(1.0, t, 0.02 + speed * 0.16);
    if (uKind == 9) {
        // Fly through the old picture into the new one.
        vec3 a = radial(false, 1.0 + 1.1 * t, speed * 0.16);
        vec3 b = radial(true, 0.72 + 0.28 * t, speed * 0.10);
        return blend(a, b, smoothstep(0.32, 0.68, uT));
    }
    if (uKind == 10) {
        float r = sin(uT * 3.14159) * 0.045;
        return blend(soft(false, r), soft(true, r), smoothstep(0.25, 0.75, uT));
    }
    vec2 p = (vUv - 0.5) * vec2(uSize.x / uSize.y, 1.0);
    float reach = length(vec2(uSize.x / uSize.y, 1.0)) * 0.5;
    return blend(toAt(vUv), fromAt(vUv), smoothstep(-0.012, 0.012, length(p) - reach * t * 1.03 + 0.012));
}

float light(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// Contrast around middle grey that never clips.
vec3 curve(vec3 c, float k) { vec3 s = c * c * (3.0 - 2.0 * c); return k >= 0.0 ? mix(c, s, k) : mix(c, vec3(0.5) + (c - 0.5) * 0.5, -k); }
vec3 vivid(vec3 c, float k) { return max(vec3(0.0), mix(vec3(light(c)), c, 1.0 + k)); }
vec3 heat(vec3 c, float k) { vec3 o = c * (vec3(1.0) + k * vec3(0.16, 0.02, -0.18)); return o * (light(c) + 1e-4) / (light(o) + 1e-4); }

vec3 look(vec3 c) {
    float l = light(c);
    if (uLook == 1) { // teal shadows, warm highlights, deep but readable blacks
        vec3 o = curve(c, 0.45);
        o += mix(vec3(-0.020, 0.012, 0.034), vec3(0.040, 0.012, -0.040), smoothstep(0.08, 0.75, l));
        return vivid(o, 0.06);
    }
    if (uLook == 2) return curve(heat(c, 0.75), 0.18) + vec3(0.012, 0.004, 0.0);
    if (uLook == 3) return curve(heat(c, -0.75), 0.22) + vec3(0.0, 0.004, 0.014);
    if (uLook == 4) return vivid(curve(c, 0.35), 0.38);
    if (uLook == 5) return vivid(c, -0.28) * vec3(0.90, 0.88, 0.84) + vec3(0.062, 0.058, 0.070);
    if (uLook == 6) return vec3(curve(vec3(l), 0.75));
    return c;
}

void main() {
    if (vUv.y < uBar || vUv.y > 1.0 - uBar) {
        fragColor = vec4(0.0, 0.0, 0.0, 1.0);
        return;
    }
    vec3 c = picture();
    if (uTone.x != 0.0) c = pow(c, vec3(exp2(-uTone.x * 0.9)));
    if (uTone.w != 0.0) c = heat(c, uTone.w);
    if (uTone.y != 0.0) c = curve(c, uTone.y);
    if (uTone.z != 0.0) c = vivid(c, uTone.z);
    if (uLook != 0) c = mix(c, look(clamp(c, 0.0, 1.0)), uLookStrength);
    if (uGrain > 0.0) {
        vec2 cell = floor(vUv * uSize / uGrainSize);
        float n = random(cell + uSeed) + random(cell * 1.7 + uSeed + 3.1) - 1.0;
        // Film shows its grain in the middle tones, hardly in black or white.
        float l = light(clamp(c, 0.0, 1.0));
        c += n * uGrain * 0.11 * (0.25 + 3.0 * l * (1.0 - l));
    }
    c += (random(vUv * uSize + 7.0) - 0.5) / 255.0; // hides steps in gradients
    fragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

/**
 * The effects of render/effects.ts, one per draw. uKind is the number given there. Lengths are counted in
 * pixels of a 1080p picture, and time in steps of the finished video, so preview and export look the same.
 */
export const EFFECT_FRAG_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uPicture;
uniform int uKind;
uniform int uPass;
uniform float uAmount;
uniform float uSizeOf;
uniform float uAngle;
uniform float uSpeed;
uniform vec2 uPoint;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uTime;
uniform float uProgress;
uniform vec2 uSize;
uniform float uBar;

const float PI = 3.14159265;
vec2 px;      // one 1080p pixel in uv
float aspect;

vec3 at(vec2 uv) {
    // Mirrored past the edge, so that a shifted picture never shows a border.
    uv = 1.0 - abs(1.0 - mod(uv, 2.0));
    return textureLod(uPicture, uv, 0.0).rgb;
}
float light(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float hash1(float n) { return hash(vec2(n, n * 1.37 + 5.1)); }
float value(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
vec2 turn(vec2 p, float a) { float s = sin(a), c = cos(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
// Around a point, with equal lengths both ways.
vec2 square(vec2 uv, vec2 middle) { return (uv - middle) * vec2(aspect, 1.0); }
vec2 unsquare(vec2 p, vec2 middle) { return p / vec2(aspect, 1.0) + middle; }

// Light adds up linearly, so bright spots stay bright when blurred.
vec3 along(vec2 dir, float radius) {
    if (radius < 0.3) return at(vUv);
    vec3 sum = vec3(0.0);
    float total = 0.0;
    float jitter = hash(vUv * uSize) - 0.5;
    for (int i = -20; i <= 20; i++) {
        float k = (float(i) + jitter * 0.8) / 20.0;
        float w = exp(-4.0 * k * k);
        vec3 c = at(vUv + dir * k * radius * px);
        sum += c * c * w;
        total += w;
    }
    return sqrt(sum / total);
}

vec3 split(vec2 uv, vec2 d) { return vec3(at(uv + d).r, at(uv).g, at(uv - d).b); }

vec3 run() {
    vec2 uv = vUv;
    vec3 own = at(uv);
    float a = uAmount;
    vec2 axis = uPass == 0 ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    vec2 dir = vec2(cos(uAngle), sin(uAngle));

    if (uKind == 1) {
        float angle = uAngle * a;
        float grow = abs(cos(angle)) + max(aspect, 1.0 / aspect) * abs(sin(angle));
        return at(unsquare(turn(square(uv, vec2(0.5)), -angle) / grow, vec2(0.5)));
    }
    if (uKind == 2) {
        float t = uTime * (3.0 + uSpeed * 22.0);
        vec2 d = vec2(value(vec2(t, 1.0)), value(vec2(t, 9.0))) - 0.5;
        float angle = (value(vec2(t * 0.8, 17.0)) - 0.5) * 0.05 * uSizeOf * a;
        float reach = 90.0 * uSizeOf * a;
        vec2 p = turn(square(uv, vec2(0.5)), angle) / (1.0 + reach / 1080.0 + abs(angle) * 1.8);
        return at(unsquare(p, vec2(0.5)) + d * reach * px);
    }
    if (uKind == 3) return along(axis, uSizeOf * a * 110.0);
    if (uKind == 4) return along(dir, uSizeOf * a * 220.0);
    if (uKind == 5 || uKind == 6) {
        vec2 p = square(uv, uPoint);
        vec3 sum = vec3(0.0);
        float jitter = hash(uv * uSize) - 0.5;
        for (int i = 0; i < 40; i++) {
            float k = ((float(i) + 0.5 + jitter) / 40.0 - 0.5) * uSizeOf * a;
            vec3 c = at(unsquare(uKind == 5 ? p * (1.0 + k * 0.7) : turn(p, k * 0.8), uPoint));
            sum += c * c;
        }
        return sqrt(sum / 40.0);
    }
    if (uKind == 7) {
        float band = 0.05 + uSizeOf * 0.3;
        return along(axis, a * 40.0 * smoothstep(band, band + 0.3, abs(uv.y - uPoint.y)));
    }
    if (uKind == 8) {
        float r = 0.05 + uSizeOf * 0.75;
        return along(axis, a * 45.0 * smoothstep(r * 0.7, r * 1.3, length(square(uv, uPoint))));
    }
    float frame = floor(uTime * 24.0);
    if (uKind == 9) {
        vec2 cell = floor(uv / px / (1.0 + uSizeOf * 14.0));
        float n = hash(cell + mod(frame, 311.0) * vec2(17.0, 31.0));
        return mix(own, vec3(n), a * 0.85);
    }
    if (uKind == 10) {
        float step = floor(uTime * (4.0 + uSpeed * 14.0));
        float on = smoothstep(0.25, 0.6, hash1(step) + a * 0.35);
        float line = 0.0;
        for (int i = 0; i < 3; i++) {
            float rows = 5.0 + float(i) * 13.0;
            float r = hash(vec2(floor(uv.y * rows + hash1(step + float(i)) * 9.0), step + float(i) * 7.0));
            line += (r > 0.72 ? hash(vec2(r, step)) - 0.5 : 0.0) / (1.0 + float(i));
        }
        float shift = line * on * a * (0.06 + uSizeOf * 0.35);
        vec3 c = split(uv + vec2(shift, 0.0), vec2((6.0 + 30.0 * abs(line)) * a * on * px.x, 0.0));
        vec2 block = floor(uv * vec2(9.0, 16.0));
        if (hash(block + step * 3.1) > 1.0 - 0.07 * a * on) c = c.brg * 1.15;
        return c;
    }
    if (uKind == 11) return split(uv, dir * uSizeOf * a * 60.0 * px);
    if (uKind == 12) {
        float t = uTime * (0.4 + uSpeed * 1.6);
        float wobble = (value(vec2(uv.y * 60.0, t * 14.0)) - 0.5) * 5.0;
        float tear = smoothstep(0.035, 0.0, abs(uv.y - fract(t * 0.21))) * 38.0 * (value(vec2(uv.y * 300.0, frame)) - 0.3);
        float low = smoothstep(0.05, 0.0, uv.y) * 60.0 * value(vec2(uv.y * 200.0, frame));
        vec2 p = uv + vec2((wobble + tear + low) * a * px.x, 0.0);
        // Color has far less detail on tape than brightness, and lags behind.
        vec3 color = vec3(0.0);
        for (int i = 0; i < 8; i++) color += at(p + vec2((float(i) * 2.4 - 3.0) * a * px.x, 0.0));
        color /= 8.0;
        vec3 sharp = at(p);
        vec3 c = mix(sharp, color + (light(sharp) - light(color)), a);
        c = split(p, vec2(1.6 * a * px.x, 0.0)) * 0.35 + c * 0.65;
        c *= 1.0 - 0.16 * a * (0.5 + 0.5 * sin(uv.y / px.y * PI * 0.5));
        c += (hash(floor(vec2(uv.x / px.x * 0.4, uv.y / px.y)) + mod(frame, 97.0) * 13.0) - 0.5) * 0.16 * a;
        return mix(c, vec3(light(c)), 0.15 * a) * mix(vec3(1.0), vec3(1.04, 1.0, 0.96), a) + 0.025 * a;
    }
    if (uKind == 13) {
        vec2 p = uv * 2.0 - 1.0;
        p *= 1.0 + dot(p.yx, p.yx) * vec2(0.09, 0.12) * uSizeOf * 2.0 * a;
        vec2 q = p * 0.5 + 0.5;
        vec2 edge = smoothstep(vec2(0.0), vec2(0.006), q) * smoothstep(vec2(0.0), vec2(0.006), 1.0 - q);
        vec3 c = split(q, vec2(1.2 * a * px.x, 0.0));
        float row = 0.5 + 0.5 * cos(q.y / px.y * 2.0 * PI / 4.0);
        c *= 1.0 - 0.42 * a * row * (1.0 - 0.5 * light(c));
        float col = mod(floor(uv.x / px.x), 3.0);
        vec3 mask = vec3(col == 0.0 ? 1.0 : 0.72, col == 1.0 ? 1.0 : 0.72, col == 2.0 ? 1.0 : 0.72);
        c *= mix(vec3(1.0), mask * 1.22, a * 0.6) * (1.0 + 0.22 * a);
        return c * edge.x * edge.y * (1.0 - 0.28 * a * dot(p, p) * 0.5);
    }
    if (uKind == 14) {
        float f = floor(uTime * (8.0 + uSpeed * 16.0));
        vec2 jump = (vec2(hash1(f), hash1(f + 40.0)) - 0.5) * vec2(2.0, 5.0) * a * px;
        vec3 c = at(uv + jump);
        c = mix(c, vec3(light(c)) * vec3(1.06, 0.99, 0.86), 0.75 * a);
        c *= 1.0 + (hash1(f + 3.0) - 0.5) * 0.18 * a;
        for (int i = 0; i < 3; i++) {
            float g = floor(f / (4.0 + float(i) * 3.0)) + float(i) * 50.0;
            float x = hash1(g) + (hash1(f + float(i)) - 0.5) * 0.003;
            if (hash1(g + 7.0) > 0.35) c += smoothstep(1.4 * px.x, 0.0, abs(uv.x - x)) * 0.45 * a * value(vec2(uv.y * 12.0, g)) * (hash1(g + 2.0) > 0.4 ? 1.0 : -1.0);
        }
        for (int i = 0; i < 4; i++) {
            float n = f * 5.0 + float(i);
            vec2 d = square(uv, vec2(hash1(n), hash1(n + 60.0)));
            float r = (2.0 + 7.0 * hash1(n + 9.0)) * px.y;
            if (hash1(n + 30.0) > 0.45) c = mix(c, vec3(0.05), a * smoothstep(r, r * 0.4, length(d * (1.0 + 0.7 * value(d * 700.0)))));
        }
        c += (hash(floor(uv / px * 0.7) + mod(f, 91.0) * 19.0) - 0.5) * 0.14 * a;
        return c * (1.0 - 0.55 * a * smoothstep(0.35, 0.95, length(uv - 0.5) * 1.25));
    }
    if (uKind == 15) {
        vec3 sum = vec3(0.0);
        float spin = hash(uv * uSize) * 6.2832;
        for (int i = 0; i < 48; i++) {
            float k = float(i) + 0.5;
            vec3 c = at(uv + vec2(cos(k * 2.39996 + spin), sin(k * 2.39996 + spin)) * sqrt(k / 48.0) * (12.0 + uSizeOf * 150.0) * px);
            sum += c * smoothstep(0.35, 0.95, light(c));
        }
        vec3 shine = sum / 48.0 * a * 1.7;
        return 1.0 - (1.0 - clamp(own, 0.0, 1.0)) * (1.0 - clamp(shine, 0.0, 1.0));
    }
    if (uKind == 16) {
        float t = uTime * (0.1 + uSpeed * 0.7);
        float edge = dot(square(uv, vec2(0.5)), dir) / aspect + 0.5;
        float shape = smoothstep(0.45, 1.05, edge + 0.35 * (value(uv * 1.7 + t) - 0.5) + 0.12 * sin(t * 1.7));
        vec3 leak = mix(uColorA, vec3(1.0, 0.86, 0.6), shape * 0.55) * shape * a * 1.25;
        return 1.0 - (1.0 - clamp(own, 0.0, 1.0)) * (1.0 - clamp(leak, 0.0, 1.0));
    }
    if (uKind == 17) return mix(own, uColorA, a * (1.0 - uProgress) * (1.0 - uProgress));
    if (uKind == 18) {
        float r = 0.1 + uSizeOf * 0.9;
        return own * (1.0 - a * smoothstep(r * 0.45, r * 1.15, length(square(uv, uPoint))));
    }
    if (uKind == 19) return mix(own, vec3(light(own)), a);
    if (uKind == 20) return mix(own, clamp(pow(vec3(light(own)), vec3(0.9)) * vec3(1.12, 0.92, 0.68), 0.0, 1.0), a);
    if (uKind == 21) return mix(own, mix(uColorA, uColorB, smoothstep(0.0, 1.0, light(own))), a);
    if (uKind == 22) return mix(own, uColorA * (0.35 + 0.65 * light(own)) + own * 0.25, a);
    if (uKind == 23) return mix(own, 1.0 - own, a);
    if (uKind == 24) { float n = mix(12.0, 2.0, uSizeOf); return mix(own, floor(own * n + 0.5) / n, a); }
    if (uKind == 25) {
        float cell = 5.0 + uSizeOf * 40.0;
        vec2 p = turn(uv / px, uAngle) / cell;
        vec2 middle = (floor(p) + 0.5) * cell;
        vec3 c = at(turn(middle, -uAngle) * px);
        float r = sqrt(light(c)) * 0.72;
        float dot_ = smoothstep(r + 0.7 / cell, r - 0.7 / cell, length(fract(p) - 0.5));
        return mix(own, c / max(0.25, sqrt(light(c))) * dot_, a);
    }
    if (uKind == 26) {
        vec3 gx = at(uv + vec2(px.x, 0.0)) - at(uv - vec2(px.x, 0.0));
        vec3 gy = at(uv + vec2(0.0, px.y)) - at(uv - vec2(0.0, px.y));
        float e = smoothstep(0.04, 0.5, sqrt(dot(gx, gx) + dot(gy, gy)));
        return mix(own, own * 0.07 + uColorA * e, a);
    }
    if (uKind == 27) {
        vec3 around = (at(uv + vec2(px.x, 0.0)) + at(uv - vec2(px.x, 0.0)) + at(uv + vec2(0.0, px.y)) + at(uv - vec2(0.0, px.y))) * 0.25;
        return own + clamp((own - around) * a * 2.2, -0.25, 0.25);
    }
    if (uKind == 28) {
        vec2 cell = px * max(1.0, uSizeOf * 90.0 * a);
        vec2 corner = floor(uv / cell) * cell;
        vec3 sum = vec3(0.0);
        for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) sum += at(corner + (vec2(float(x), float(y)) + 0.5) / 4.0 * cell);
        return sum / 16.0;
    }
    if (uKind == 29) {
        vec2 p = square(uv, uPoint);
        float r = 0.15 + uSizeOf * 0.9;
        float d = min(1.0, length(p) / r);
        return at(unsquare(p * (1.0 - a * 0.6 * (1.0 - d * d)), uPoint));
    }
    if (uKind == 30) {
        float t = uTime * (0.5 + uSpeed * 7.0);
        vec2 across = vec2(-dir.y, dir.x);
        float k = dot(square(uv, vec2(0.5)), dir) * mix(60.0, 9.0, uSizeOf);
        return at(uv + across * (sin(k + t) + 0.4 * sin(k * 1.9 - t * 1.3)) * a * 26.0 * px);
    }
    if (uKind == 31) {
        vec2 p = square(uv, vec2(0.5));
        float side = dot(p, dir);
        return mix(own, at(unsquare(side > 0.0 ? p - 2.0 * side * dir : p, vec2(0.5))), a);
    }
    if (uKind == 32) {
        vec2 p = turn(square(uv, vec2(0.5)), uAngle + uTime * uSpeed * 0.6);
        float n = floor(mix(4.0, 16.0, uSizeOf));
        float w = PI / n;
        float angle = abs(mod(atan(p.y, p.x), 2.0 * w) - w);
        return mix(own, at(unsquare(vec2(cos(angle), sin(angle)) * length(p), vec2(0.5))), a);
    }
    return own;
}

void main() {
    aspect = uSize.x / uSize.y;
    // The shorter side counts as 1080, as on the stage.
    px = vec2(max(1.0, min(uSize.x, uSize.y)) / 1080.0) / uSize;
    vec3 c = vUv.y < uBar || vUv.y > 1.0 - uBar ? vec3(0.0) : run();
    fragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

// Overlay Pass Shaders (Stage-space Keystrokes HUD & SaaS Callouts)
export const OVERLAY_VERT_SHADER = `#version 300 es
precision highp float;

in vec2 aPosition;
out vec2 vUv;

void main() {
    vUv = vec2(aPosition.x * 0.5 + 0.5, 1.0 - (aPosition.y * 0.5 + 0.5));
    gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

export const OVERLAY_FRAG_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uOverlayTex;

void main() {
    fragColor = texture(uOverlayTex, vUv);
}
`;
