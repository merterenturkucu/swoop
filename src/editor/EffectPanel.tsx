import type { ProjectStore } from "../project/store";
import { EFFECT_PARAMS, EFFECTS, effectValue, type EffectGroup, type EffectParam } from "../render/effects";
import type { EffectBlock, EffectType } from "../types/editor";
import { ColorField, Group, Slider } from "../ui/controls";
import { t } from "../ui/i18n";
import { patchEffect } from "./actions";

export const EFFECT_NAMES: Record<EffectType, () => string> = {
    "perspective": () => t("3B perspektif", "3D perspective"),
    "roll": () => t("Eğik kadraj", "Dutch angle"),
    "shake": () => t("Kamera sarsıntısı", "Camera shake"),
    "blur": () => t("Bulanıklık", "Blur"),
    "motion-blur": () => t("Yönlü bulanıklık", "Directional blur"),
    "radial-blur": () => t("Merkezden kaçan", "Radial blur"),
    "spin-blur": () => t("Dönen bulanıklık", "Spin blur"),
    "tilt-shift": () => t("Minyatür", "Tilt-shift"),
    "focus": () => t("Nokta odak", "Spot focus"),
    "static": () => t("Parazit", "Static"),
    "glitch": () => t("Bozulma", "Glitch"),
    "rgb-split": () => t("Renk ayrılması", "RGB split"),
    "vhs": () => t("VHS kaset", "VHS tape"),
    "crt": () => t("Tüplü ekran", "CRT screen"),
    "old-film": () => t("Eski film", "Old film"),
    "glow": () => t("Parlama", "Glow"),
    "light-leak": () => t("Işık sızması", "Light leak"),
    "flash": () => t("Flaş", "Flash"),
    "vignette": () => t("Kenar karartma", "Vignette"),
    "black-white": () => t("Siyah beyaz", "Black and white"),
    "sepia": () => t("Sepya", "Sepia"),
    "duotone": () => t("İki renk", "Duotone"),
    "tint": () => t("Renk filtresi", "Color tint"),
    "invert": () => t("Negatif", "Invert"),
    "posterize": () => t("Afiş", "Posterize"),
    "halftone": () => t("Baskı noktaları", "Halftone"),
    "outline": () => t("Neon çizgi", "Neon outline"),
    "sharpen": () => t("Keskinleştirme", "Sharpen"),
    "pixelate": () => t("Pikselleme", "Pixelate"),
    "lens": () => t("Geniş mercek", "Fisheye"),
    "wave": () => t("Dalga", "Wave"),
    "mirror": () => t("Ayna", "Mirror"),
    "kaleidoscope": () => t("Kaleydoskop", "Kaleidoscope"),
};

export const EFFECT_GROUPS = (): Array<[EffectGroup, string]> => [
    ["camera", t("Kamera ve perspektif", "Camera & perspective")], ["blur", t("Bulanıklık", "Blur")], ["noise", t("Parazit ve bozulma", "Noise & glitch")],
    ["light", t("Işık", "Light")], ["filter", t("Filtre", "Filters")], ["warp", t("Bükme", "Distort")],
];

const PARAMS: Record<EffectParam, () => [string, string]> = {
    size: () => [t("Büyüklük", "Size"), "%"], angle: () => [t("Açı", "Angle"), "°"], speed: () => [t("Hız", "Speed"), "%"], x: () => [t("Yatay yer", "Horizontal position"), "%"], y: () => [t("Dikey yer", "Vertical position"), "%"],
    tiltX: () => [t("Öne ve arkaya", "Tilt vertically"), "°"], tiltY: () => [t("Sağa ve sola", "Tilt horizontally"), "°"],
};

export function EffectPanel({ effect: e, store, duration }: { effect: EffectBlock; store: ProjectStore; duration: number }) {
    const rule = EFFECTS[e.type];
    const patch = (p: Partial<EffectBlock>) => patchEffect(store, e.id, p);
    const second = { min: 0, max: 5, step: 0.1, unit: t(" sn", " s") };
    return (
        <>
            <Group title={t("Ayar", "Settings")}>
                <Slider label={t("Güç", "Strength")} value={e.strength} min={0} max={100} unit="%" onChange={(strength) => patch({ strength })} />
                {rule.params.map((key) => {
                    const [label, unit] = PARAMS[key]();
                    const { min, max } = EFFECT_PARAMS[key];
                    return <Slider key={key} label={label} value={effectValue(e, key)} min={min} max={max} unit={unit} onChange={(v) => patch({ [key]: v })} />;
                })}
                {rule.params.includes("y") && <p className="muted">{t("Yerini önizlemede tıklayarak da seçebilirsin.", "You can also click the preview to place it.")}</p>}
                {rule.colors && <ColorField label={rule.colors === 2 ? t("Koyu yerler", "Shadows") : t("Renk", "Color")} value={e.color ?? rule.color!} onChange={(color) => patch({ color })} />}
                {rule.colors === 2 && <ColorField label={t("Açık yerler", "Highlights")} value={e.color2 ?? rule.color2!} onChange={(color2) => patch({ color2 })} />}
            </Group>
            <Group title={t("Giriş ve çıkış", "Fade")}>
                <Slider label={t("Yavaşça gelme", "Fade in")} value={e.fadeIn} {...second} onChange={(fadeIn) => patch({ fadeIn })} />
                <Slider label={t("Yavaşça gitme", "Fade out")} value={e.fadeOut} {...second} onChange={(fadeOut) => patch({ fadeOut })} />
                <button className="btn" onClick={() => patch({ start: 0, end: duration })}>{t("Bütün videoya uygula", "Apply to the whole video")}</button>
            </Group>
        </>
    );
}
