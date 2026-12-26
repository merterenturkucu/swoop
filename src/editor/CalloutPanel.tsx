import { useEffect, useState, useSyncExternalStore } from "react";
import { Plus, X } from "lucide-react";
import { calloutStyle, DEFAULT_ENTER, DEFAULT_EXIT, itemAt, withKey } from "../render/callouts";
import type { ProjectStore } from "../project/store";
import type { CalloutAnimation, CalloutAnimationType, CalloutStyle, KeyEase, SaaSCallout, ShapeKind } from "../types/editor";
import { ColorField, Colors, Combo, Group, Segmented, Select, Slider, Text, Toggle } from "../ui/controls";
import { t } from "../ui/i18n";
import { outputTime } from "../ai/edit";
import { formatTime } from "../ui/controls";
import { lastEnd, layerSource } from "../project/layers";
import { getCanonicalStageDimensions } from "../render/stage";
import { keyTime, layerPlace, patchCallout, restack, setPose, type LayerPlace } from "./actions";
import type { Player } from "./Player";

export const ACCENTS = ["#7257ff", "#06b6d4", "#22c55e", "#f59e0b", "#f43f5e", "#ffffff"];
const FONTS = ["Segoe UI Variable Display", "Segoe UI", "Arial", "Bahnschrift", "Calibri", "Cascadia Mono", "Consolas", "Georgia", "Impact", "Segoe Print", "Tahoma", "Times New Roman", "Trebuchet MS", "Verdana"];

let installed: string[] | null = null;

/** Every font on this computer, once the system hands them over. */
function useFonts(): string[] {
    const [fonts, setFonts] = useState(installed ?? FONTS);
    useEffect(() => {
        if (installed) return;
        const query = (window as { queryLocalFonts?: () => Promise<Array<{ family: string }>> }).queryLocalFonts;
        query?.call(window).then((list) => {
            if (list.length === 0) return;
            installed = [...new Set([...FONTS, ...list.map((f) => f.family)])].sort((a, b) => a.localeCompare(b));
            setFonts(installed);
        }).catch(() => {});
    }, []);
    return fonts;
}

const ANIMATIONS = (): Array<{ value: CalloutAnimationType; label: string }> => [
    { value: "none", label: t("Yok, aniden", "None") },
    { value: "fade", label: t("Yumuşak geçiş", "Fade") },
    { value: "slide-up", label: t("Yukarı kayma", "Slide up") },
    { value: "slide-down", label: t("Aşağı kayma", "Slide down") },
    { value: "slide-left", label: t("Sola kayma", "Slide left") },
    { value: "slide-right", label: t("Sağa kayma", "Slide right") },
    { value: "zoom", label: t("Büyüme", "Grow") },
    { value: "pop", label: t("Zıplama", "Pop") },
    { value: "blur", label: t("Netleşme", "Blur") },
    { value: "typewriter", label: t("Daktilo", "Typewriter") },
];

function Animation({ label, value, onChange }: { label: string; value: CalloutAnimation; onChange: (v: CalloutAnimation) => void }) {
    return (
        <>
            <Select label={label} value={value.type} options={ANIMATIONS()} onChange={(type) => onChange({ ...value, type })} />
            {value.type !== "none" && <Slider label={t("Süre", "Duration")} value={value.duration} min={0.1} max={3} step={0.1} unit={t(" sn", " s")} onChange={(duration) => onChange({ ...value, duration })} />}
        </>
    );
}

/** Moves the item over time: a key holds its place, size, angle and opacity at one moment. */
function Movement({ callout: c, store, player }: { callout: SaaSCallout; store: ProjectStore; player: Player }) {
    const eases: Array<{ value: KeyEase; label: string }> = [{ value: "smooth", label: t("Yumuşak", "Smooth") }, { value: "linear", label: t("Düz", "Linear") }, { value: "in", label: t("Hızlanarak", "Ease in") }, { value: "out", label: t("Yavaşlayarak", "Ease out") }, { value: "hold", label: t("Bekle, sonra atla", "Hold") }];
    const add = () => {
        const at = keyTime(player, c);
        const { x, y, scale, rotation = 0, style } = itemAt(c, at);
        patchCallout(store, c.id, { keys: withKey(c.keys, at, { x, y, scale, rotation, opacity: style?.opacity ?? 100 }) });
    };
    const go = (at: number) => { const time = outputTime(store.get().clips, c.start + at); if (time !== null) { player.pause(); player.seek(time); } };
    return (
        <Group title={t("Hareket", "Animation")} action={c.keys?.length ? <button className="link" onClick={() => patchCallout(store, c.id, { keys: undefined })}>{t("Hepsini sil", "Remove all")}</button> : undefined}>
            <p className="muted">{c.keys?.length ? t("Oynatma çizgisini taşı ve yeri, boyutu ya da açıyı değiştir. O ana yeni bir anahtar eklenir.", "Move the playhead, then change the position, size or angle to add a keyframe there.") : t("İki anahtar arasında öğe kendiliğinden hareket eder.", "Swoop animates everything between two keyframes.")}</p>
            <button className="btn" onClick={add}><Plus size={14} />{t("Bu ana anahtar ekle", "Add keyframe")}</button>
            <div className="items">
                {c.keys?.map((k) => (
                    <div key={k.at} className="key-line">
                        <button onClick={() => go(k.at)}><small>{formatTime(c.start + k.at)}</small></button>
                        <Combo label={t("Buradan nasıl ilerlesin", "Easing from this keyframe")} value={k.ease ?? "smooth"} options={eases} onChange={(ease) => patchCallout(store, c.id, { keys: withKey(c.keys, k.at, { ease }) })} />
                        <button className="icon-btn" title={t("Sil", "Delete")} onClick={() => patchCallout(store, c.id, { keys: c.keys!.filter((x) => x !== k) })}><X size={14} /></button>
                    </div>
                ))}
            </div>
        </Group>
    );
}

const PLACES = (): Array<[LayerPlace, string]> => [
    ["left-top", t("Sol üst", "Top left")], ["right-top", t("Sağ üst", "Top right")], ["left-bottom", t("Sol alt", "Bottom left")], ["right-bottom", t("Sağ alt", "Bottom right")],
    ["center", t("Orta", "Center")], ["left", t("Sol yarı", "Left half")], ["right", t("Sağ yarı", "Right half")], ["full", t("Tam ekran", "Full screen")],
];

/** What only a video on the picture has: its place, crop, speed and sound. */
function VideoGroups({ callout: c, store, player }: { callout: SaaSCallout; store: ProjectStore; player: Player }) {
    const source = layerSource(player.sources, c.from ?? -1);
    if (!source) return null;
    const { aspectRatio } = store.get().settings;
    const stage = getCanonicalStageDimensions(aspectRatio);
    const k = stage.width / stage.height;
    const width = c.width ?? 28;
    const square = c.height !== undefined && Math.abs(c.height - width * k) < 0.5;
    const form = c.shape === "ellipse" ? "circle" : c.height === undefined ? "own" : square ? "square" : "free";
    const patch = (p: Partial<SaaSCallout>) => patchCallout(store, c.id, p);
    /** Another speed or beginning may leave fewer pictures than the layer is long. */
    const retime = (p: Partial<SaaSCallout>) => { const next = { ...c, ...p }; patch({ ...p, end: Math.max(c.start + 0.1, Math.min(c.end, lastEnd(next, player.segments, source))) }); };
    const go = (place: LayerPlace) => {
        const { x, y, ...rest } = layerPlace(place, c, source.width / source.height, aspectRatio);
        if (!c.keys?.length) return patch({ x, y, ...rest });
        patch(rest);
        setPose(store, player, { ...c, ...rest }, { x, y });
    };
    /** One that stood inside the picture stays inside when it grows. */
    const resize = (p: Partial<SaaSCallout>) => {
        const half = (o: Partial<SaaSCallout>) => [(o.width ?? 28) / 2, (o.height ?? ((o.width ?? 28) * k * source.height) / source.width) / 2];
        const now = half(c);
        const next = half({ ...c, ...p });
        const keep = (at: number, i: number) => (at - now[i] < -0.5 || at + now[i] > 100.5 ? at : Math.max(Math.min(50, next[i] + 2.5), Math.min(Math.max(50, 97.5 - next[i]), at)));
        patch({ ...p, ...(!c.keys?.length && { x: keep(c.x, 0), y: keep(c.y, 1) }) });
    };
    const cropped = (w: number) => Math.min(100, w * k);
    return (
        <>
            <Group title={t("Yerleşim", "Position")}>
                <div className="places">{PLACES().map(([place, label]) => <button key={place} className="btn" onClick={() => go(place)}>{label}</button>)}</div>
                <Segmented label={t("Biçim", "Shape")} value={form} options={[{ value: "own", label: t("Özgün", "Original") }, { value: "square", label: t("Kare", "Square") }, { value: "circle", label: t("Daire", "Circle") }, { value: "free", label: t("Serbest", "Custom") }]}
                    onChange={(v) => resize(v === "own" ? { shape: "rectangle", height: undefined } : v === "free" ? { shape: "rectangle", height: Math.round(c.height ?? (width * k) / (source.width / source.height)) + (square ? 5 : 0) }
                        : { shape: v === "circle" ? "ellipse" : "rectangle", width: Math.min(width, 100 / k), height: cropped(Math.min(width, 100 / k)) })} />
                <Slider label={t("Genişlik", "Width")} value={Math.round(width)} min={5} max={form === "circle" || form === "square" ? Math.min(100, Math.floor(100 / k)) : 100} unit="%" onChange={(w) => resize({ width: w, ...((form === "circle" || form === "square") && { height: cropped(w) }) })} />
                {form === "free" && <Slider label={t("Yükseklik", "Height")} value={Math.round(c.height!)} min={5} max={100} unit="%" onChange={(height) => resize({ height })} />}
                <Toggle label={t("Aynala", "Flip")} value={!!c.flip} onChange={(flip) => patch({ flip })} />
            </Group>
            <Group title={t("Oynatma", "Playback")}>
                <Slider label={t("Videonun başlama yeri", "Start at")} value={+(c.from! - source.start).toFixed(1)} min={0} max={Math.max(0.1, +(source.duration - 0.2).toFixed(1))} step={0.1} unit={t(" sn", " s")} onChange={(v) => retime({ from: source.start + v })} />
                <Slider label={t("Hız", "Speed")} value={c.speed ?? 1} min={0.25} max={4} step={0.05} unit="×" onChange={(speed) => retime({ speed })} />
                <Toggle label={t("Alttaki videoyla birlikte ilerlesin", "Sync with the video below")} hint={t("Alttaki video kesilir, durur ya da hızlanırsa bu da öyle olur. Kayıtla aynı anda çekilen kamera için.", "Cuts, freezes and speed changes apply to both. Useful for webcam footage recorded at the same time.")} value={!!c.tied} onChange={(tied) => retime({ tied })} />
                {source.hasAudio && <Slider label={t("Ses düzeyi", "Volume")} value={Math.round((c.volume ?? 1) * 100)} min={0} max={100} unit="%" onChange={(v) => patch({ volume: v / 100 })} />}
            </Group>
        </>
    );
}

export function CalloutPanel({ callout: c, store, player }: { callout: SaaSCallout; store: ProjectStore; player: Player }) {
    useSyncExternalStore(player.subscribe, () => (player.playing ? -1 : player.time));
    const now = itemAt(c, player.sourceTime - c.start);
    const move = (p: Parameters<typeof setPose>[3]) => setPose(store, player, c, p);
    const video = c.type === "video";
    const layer = c.type === "image" || c.type === "shape" || video;
    const stroke = c.shape === "line" || c.shape === "arrow";
    const fonts = useFonts();
    const patch = (p: Partial<SaaSCallout>) => patchCallout(store, c.id, p);
    const s = calloutStyle(c);
    const style = (p: Partial<CalloutStyle>) => patch({ style: { ...c.style, ...p } });
    const accent = c.accentColor ?? "#7257ff";
    const box = c.type === "highlight-box";
    const hidden = c.type === "privacy-blur";
    const percent = { min: 0, max: 100, unit: "%" };
    const alike = store.get().callouts.filter((x) => x.type === c.type);
    const color = (key: "color" | "subColor" | "background" | "borderColor", label: string) =>
        <ColorField label={label} value={s[key]} accent={accent} onChange={(v) => style({ [key]: v })} />;

    return (
        <>
            {video ? <VideoGroups callout={c} store={store} player={player} /> : <Group title={t("İçerik", "Content")}>
                {c.type === "shape" && <Segmented label={t("Şekil", "Shape")} value={c.shape ?? "rectangle"} options={([["rectangle", t("Kutu", "Box")], ["ellipse", t("Daire", "Ellipse")], ["line", t("Çizgi", "Line")], ["arrow", t("Ok", "Arrow")]] as Array<[ShapeKind, string]>).map(([value, label]) => ({ value, label }))} onChange={(shape) => patch({ shape })} />}
                {!hidden && !layer && <Text multiline={!box} label={c.type === "terminal-card" ? t("Komut", "Command") : t("Yazı", "Text")} value={c.title} onChange={(title) => patch({ title })} />}
                {!hidden && !box && !layer && <Text label={t("Alt yazı", "Subtitle")} value={c.subtitle ?? ""} onChange={(subtitle) => patch({ subtitle })} />}
                {c.type === "step-counter" && <Slider label={t("Numara", "Number")} value={c.stepNumber ?? 1} min={1} max={20} onChange={(stepNumber) => patch({ stepNumber })} />}
                {!hidden && c.type !== "image" && <Colors label={t("Vurgu rengi", "Accent color")} value={accent} options={ACCENTS} onChange={(accentColor) => patch({ accentColor })} />}
            </Group>}

            <Group title={t("Yer ve boyut", "Position and size")}>
                <p className="muted">{t("Önizlemede sürükleyerek de taşıyabilirsin.", "You can also drag it in the preview.")}</p>
                <Slider label={t("Yatay", "Horizontal")} value={Math.round(now.x)} {...percent} onChange={(x) => move({ x })} />
                <Slider label={t("Dikey", "Vertical")} value={Math.round(now.y)} {...percent} onChange={(y) => move({ y })} />
                {!hidden && !box && <Slider label={t("Açı", "Angle")} value={Math.round(now.rotation ?? 0)} min={-180} max={180} unit="°" onChange={(rotation) => move({ rotation })} />}
                {!!c.keys?.length && !hidden && <Slider label={t("Büyüklük", "Scale")} value={+now.scale.toFixed(2)} min={0} max={4} step={0.05} unit="×" onChange={(scale) => move({ scale })} />}
                {layer && !stroke && c.type === "shape" && <Slider label={t("Yükseklik", "Height")} value={c.height ?? 14} min={1} max={100} unit="%" onChange={(height) => patch({ height })} />}
                {layer && !video && <Slider label={t("Genişlik", "Width")} value={c.width ?? 24} min={1} max={100} unit="%" onChange={(width) => patch({ width })} />}
                {(box || hidden || c.type === "terminal-card") && <>
                    <Slider label={t("Genişlik", "Width")} value={c.width ?? 24} min={2} max={100} unit="%" onChange={(width) => patch({ width })} />
                    <Slider label={t("Yükseklik", "Height")} value={c.height ?? 14} min={2} max={100} unit="%" onChange={(height) => patch({ height })} />
                </>}
            </Group>

            {(!hidden || c.keys?.length) && <Movement callout={c} store={store} player={player} />}

            {!hidden && <>
                <Group title={t("Belirme ve kaybolma", "Animation in and out")}>
                    <Animation label={t("Belirme", "In")} value={c.enter ?? DEFAULT_ENTER} onChange={(enter) => patch({ enter })} />
                    <Animation label={t("Kaybolma", "Out")} value={c.exit ?? DEFAULT_EXIT} onChange={(exit) => patch({ exit })} />
                </Group>

                {!layer && <Group title={t("Yazı tipi", "Font")}>
                    <Select label={t("Yazı tipi", "Font")} value={s.font} options={(fonts.includes(s.font) ? fonts : [s.font, ...fonts]).map((f) => ({ value: f, label: f, font: f }))} onChange={(font) => style({ font })} />
                    <Slider label={t("Boyut", "Size")} value={s.size} min={10} max={160} unit=" px" onChange={(size) => style({ size })} />
                    <Slider label={t("Kalınlık", "Weight")} value={s.weight} min={100} max={900} step={100} onChange={(weight) => style({ weight })} />
                    <Toggle label={t("Eğik", "Italic")} value={s.italic} onChange={(italic) => style({ italic })} />
                    {!box && <>
                        <Segmented label={t("Hizalama", "Alignment")} value={s.align} options={[{ value: "left", label: t("Sol", "Left") }, { value: "center", label: t("Orta", "Center") }, { value: "right", label: t("Sağ", "Right") }]} onChange={(align) => style({ align })} />
                        <Slider label={t("Satır aralığı", "Line spacing")} value={s.lineHeight} min={0.9} max={2.2} step={0.1} unit="×" onChange={(lineHeight) => style({ lineHeight })} />
                        <Slider label={t("En fazla genişlik", "Maximum width")} value={s.maxWidth} min={10} max={100} unit="%" onChange={(maxWidth) => style({ maxWidth })} />
                    </>}
                    {color("color", t("Yazı rengi", "Text color"))}
                    {!box && c.subtitle && color("subColor", t("Alt yazı rengi", "Subtitle color"))}
                </Group>}

                <Group title={t("Kutu", "Box")}>
                    {c.type !== "image" && !video && color("background", t("Zemin rengi", "Fill color"))}
                    {c.type !== "image" && !video && !stroke && <Slider label={t("Zemin görünürlüğü", "Fill opacity")} value={s.backgroundOpacity} {...percent} onChange={(backgroundOpacity) => style({ backgroundOpacity })} />}
                    <Slider label={stroke ? t("Çizgi kalınlığı", "Line width") : t("Kenarlık", "Border")} value={s.borderWidth || (stroke ? 8 : 0)} min={0} max={20} step={0.5} unit=" px" onChange={(borderWidth) => style({ borderWidth })} />
                    {s.borderWidth > 0 && !stroke && color("borderColor", t("Kenarlık rengi", "Border color"))}
                    {c.shape !== "ellipse" && <Slider label={t("Köşe yuvarlaklığı", "Corner radius")} value={s.radius} min={0} max={80} unit=" px" onChange={(radius) => style({ radius })} />}
                    {!layer && <Slider label={t("İç boşluk", "Padding")} value={s.padding} min={0} max={60} unit=" px" onChange={(padding) => style({ padding })} />}
                    <Slider label={t("Gölge", "Shadow")} value={s.shadow} {...percent} onChange={(shadow) => style({ shadow })} />
                    <Slider label={t("Parıltı", "Glow")} value={s.glow} {...percent} onChange={(glow) => style({ glow })} />
                    {video && s.glow > 0 && <Colors label={t("Parıltı rengi", "Glow color")} value={accent} options={ACCENTS} onChange={(accentColor) => patch({ accentColor })} />}
                    <Slider label={t("Bütününün görünürlüğü", "Opacity")} value={Math.round(now.style?.opacity ?? s.opacity)} {...percent} onChange={(opacity) => move({ opacity })} />
                </Group>

                <Group title={t("Tasarım", "Style")}>
                    <div className="chips">
                        {store.get().callouts.length > 1 && <>
                            <button className="btn" onClick={() => restack(store, c.id, "front")}>{t("En öne al", "Bring to front")}</button>
                            <button className="btn" onClick={() => restack(store, c.id, "back")}>{t("En arkaya al", "Send to back")}</button>
                        </>}
                        {!box && !layer && <button className="btn" onClick={() => style({ backgroundOpacity: 0, borderWidth: 0, shadow: 80, glow: 0 })}>{t("Yalnızca yazı", "Text only")}</button>}
                        <button className="btn" onClick={() => patch({ style: undefined, enter: undefined, exit: undefined })}>{t("Varsayılana dön", "Reset to default")}</button>
                        {alike.length > 1 && <button className="btn" onClick={() => store.edit({ callouts: store.get().callouts.map((x) => (x.type === c.type ? { ...x, style: c.style, accentColor: c.accentColor, enter: c.enter, exit: c.exit } : x)) })}>{t(`Aynı türden ${alike.length} öğeye uygula`, `Apply to all ${alike.length} of this type`)}</button>}
                    </div>
                </Group>
            </>}
        </>
    );
}
