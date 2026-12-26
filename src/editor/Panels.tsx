import { useState } from "react";
import { Crosshair, Image as ImageIcon, Layers, Music as MusicIcon, Plus, Scissors, Sparkles, Trash2, X } from "lucide-react";
import { AiPanel } from "../ai/AiPanel";
import type { Chat } from "../ai/chat";
import { invoke, type PickedFile } from "../api";
import { BACKGROUND_PRESETS } from "../constants/backgroundPresets";
import { MOTION_PRESETS } from "../constants/motionPresets";
import { isFreeze } from "../project/timeline";
import { lineSources } from "../project/layers";
import { sourceAt, wholeClips } from "../project/sources";
import { newId, useProject, type Project, type ProjectStore } from "../project/store";
import { EFFECT_TYPES, EFFECTS } from "../render/effects";
import { cursorUrl } from "../render/assets";
import type { CalloutType, Clip, ColorLook, Music, EditorSettings, TransitionType, ZoomBlock } from "../types/editor";
import { ColorField, Colors, formatTime, Group, Segmented, Select, Slider, Text, Toggle } from "../ui/controls";
import { Glide } from "../ui/Glide";
import { t } from "../ui/i18n";
import { ACCENTS, CalloutPanel } from "./CalloutPanel";
import { EFFECT_GROUPS, EFFECT_NAMES, EffectPanel } from "./EffectPanel";
import { addCallout, addEffect, addLayer, autoZoom, liftClip, patchClip, patchZoom, remove, type Selection } from "./actions";
import { LOOKS, MOTION_NAMES } from "./looks";
import type { Player } from "./Player";

export type Section = "ai" | "background" | "frame" | "zoom" | "cursor" | "text" | "effects" | "color" | "keys" | "sound" | "auto";

interface PanelProps {
    store: ProjectStore;
    player: Player;
    videoPath: string;
    chat: Chat;
    onSelect: (s: Selection) => void;
    /** Lets the user choose a file to lay on the video. */
    onAddLayer: () => void;
}

export function Panel({ section, selection, onSection, ...rest }: PanelProps & { section: Section; selection: Selection; onSection: (s: Section) => void }) {
    const project = useProject(rest.store);
    // The chat stays while things are selected, so that you can talk about them.
    if (section === "ai") return <AiPanel chat={rest.chat} project={project} selection={selection} onSelect={rest.onSelect} onOpen={() => onSection(selection?.kind === "zoom" ? "zoom" : selection?.kind === "callout" ? "text" : selection?.kind === "effect" ? "effects" : "auto")} />;
    const p = { ...rest, project, s: project.settings, set: (patch: Partial<EditorSettings>) => rest.store.set(patch) };

    const clip = selection?.kind === "clip" && project.clips.find((c) => c.id === selection.id);
    const block = selection?.kind === "zoom" && project.zoomBlocks.find((b) => b.id === selection.id);
    const callout = selection?.kind === "callout" && project.callouts.find((c) => c.id === selection.id);
    if (clip) return <Selected {...p} selection={selection!} title={t("Klip", "Clip")} canRemove={project.clips.length > 1}><ClipPanel {...p} clip={clip} /></Selected>;
    if (block) return <Selected {...p} selection={selection!} title={t("Zoom", "Zoom")} canRemove><ZoomBlockPanel {...p} block={block} /></Selected>;
    if (callout) return <Selected {...p} selection={selection!} title={CALLOUTS[callout.type]()} canRemove><CalloutPanel key={callout.id} player={rest.player} store={rest.store} callout={callout} /></Selected>;

    const effect = selection?.kind === "effect" && project.effects?.find((e) => e.id === selection.id);
    if (effect) return <Selected {...p} selection={selection!} title={EFFECT_NAMES[effect.type]()} canRemove><EffectPanel store={rest.store} effect={effect} duration={rest.player.duration} /></Selected>;

    const Body = SECTIONS[section];
    return <div className="panel-body" key={section}><Body {...p} /></div>;
}

type Inner = PanelProps & { project: Project; s: EditorSettings; set: (patch: Partial<EditorSettings>) => void };

function Selected({ title, selection, canRemove, store, onSelect, children }: Inner & { title: string; selection: NonNullable<Selection>; canRemove: boolean; children: React.ReactNode }) {
    return (
        <div className="panel-body">
            <header className="panel-title">
                <h2>{title}</h2>
                {canRemove && <button className="icon-btn" title={t("Sil (Del)", "Delete (Del)")} onClick={() => { remove(store, selection); onSelect(null); }}><Trash2 size={16} /></button>}
                <button className="icon-btn" title={t("Seçimi kapat", "Clear selection")} onClick={() => onSelect(null)}><X size={16} /></button>
            </header>
            {children}
        </div>
    );
}

function Background({ s, set, videoPath }: Inner) {
    const pick = async () => {
        const picked = await invoke<PickedFile | null>("editor:pick-file", { videoPath, kind: "image" });
        if (picked) set({ customBackground: picked.url });
    };
    const solid = /^#/.test(s.background);
    return (
        <>
            <Group title={t("Hazır görünüm", "Presets")}>
                <div className="chips">{LOOKS.map((l) => <button key={l.id} className="btn" onClick={() => set(l.settings)}>{l.name(t)}</button>)}</div>
            </Group>
            <Group title={t("Arka plan", "Background")}>
                <div className="swatches" data-glide>
                    {BACKGROUND_PRESETS.map((b) => <button key={b.id} title={b.label} style={{ background: b.value }} aria-pressed={!s.customBackground && s.background === b.value} onClick={() => set({ background: b.value, customBackground: null })} />)}
                    <Glide />
                </div>
                <Colors label={t("Düz renk", "Solid color")} value={solid && !s.customBackground ? s.background : "#808080"} options={["#ffffff", "#e8e8ee", "#1c1c22", "#000000", "#7257ff"]} onChange={(background) => set({ background, customBackground: null })} />
                <div className="row">
                    <button className="btn" onClick={pick}><ImageIcon size={16} />{s.customBackground ? t("Resmi değiştir", "Change image") : t("Resim seç", "Choose image")}</button>
                    {s.customBackground && <button className="btn" onClick={() => set({ customBackground: null })}>{t("Resmi kaldır", "Remove image")}</button>}
                </div>
            </Group>
            <Group title={t("Işık", "Light")}>
                <Slider label={t("Bulanıklık", "Blur")} value={s.backgroundBlur} min={0} max={100} unit="%" onChange={(backgroundBlur) => set({ backgroundBlur })} />
                <Slider label={t("Pencere ışığı", "Window glow")} value={s.ambientGlow} min={0} max={100} unit="%" onChange={(ambientGlow) => set({ ambientGlow })} />
                <Slider label={t("Kenar karartma", "Vignette")} value={s.vignetteStrength} min={0} max={100} unit="%" onChange={(vignetteStrength) => set({ vignetteStrength })} />
            </Group>
        </>
    );
}

function Frame({ s, set }: Inner) {
    const frames: Array<[EditorSettings["windowFrameStyle"], string]> = [["none", t("Yok", "None")], ["windows", "Windows"], ["macos", t("macOS koyu", "macOS dark")], ["macos-light", t("macOS açık", "macOS light")], ["browser", t("Tarayıcı", "Browser")]];
    const tilted = s.perspectiveTiltX !== 0 || s.perspectiveTiltY !== 0;
    return (
        <>
            <Group title={t("Video oranı", "Aspect ratio")}>
                <Segmented value={s.aspectRatio} options={[[16 / 9, "16:9"], [4 / 3, "4:3"], [1, "1:1"], [9 / 16, "9:16"]].map(([value, label]) => ({ value: value as number, label }))} onChange={(aspectRatio) => set({ aspectRatio })} />
            </Group>
            <Group title={t("Pencere", "Window")}>
                <div className="choices" data-glide>{frames.map(([id, label]) => <button key={id} aria-pressed={s.windowFrameStyle === id} onClick={() => set({ windowFrameStyle: id })}><i className={`frame-icon ${id}`} />{label}</button>)}<Glide /></div>
                {s.windowFrameStyle === "browser" && <Text label={t("Adres", "Address")} value={s.browserUrl} onChange={(browserUrl) => set({ browserUrl })} />}
                <Slider label={t("Boyut", "Size")} value={s.canvasSize} min={50} max={100} unit="%" onChange={(canvasSize) => set({ canvasSize })} />
                <Slider label={t("Kenar boşluğu", "Padding")} value={s.padding} min={0} max={120} onChange={(padding) => set({ padding })} />
                <Slider label={t("Köşe yuvarlaklığı", "Corner radius")} value={s.borderRadius} min={0} max={48} onChange={(borderRadius) => set({ borderRadius })} />
                <Slider label={t("Gölge", "Shadow")} value={s.shadow} min={0} max={100} unit="%" onChange={(shadow) => set({ shadow })} />
                <Slider label={t("Kenar parlaklığı", "Edge highlight")} value={s.borderHighlight} min={0} max={100} unit="%" onChange={(borderHighlight) => set({ borderHighlight })} />
            </Group>
            <Group title={t("Eğim", "Tilt")} action={tilted && <button className="link" onClick={() => set({ perspectiveTiltX: 0, perspectiveTiltY: 0 })}>{t("Sıfırla", "Reset")}</button>}>
                <Slider label={t("Öne ve arkaya", "Tilt vertically")} value={s.perspectiveTiltX} min={-20} max={20} unit="°" onChange={(perspectiveTiltX) => set({ perspectiveTiltX })} />
                <Slider label={t("Sağa ve sola", "Tilt horizontally")} value={s.perspectiveTiltY} min={-20} max={20} unit="°" onChange={(perspectiveTiltY) => set({ perspectiveTiltY })} />
            </Group>
        </>
    );
}

function Zoom({ s, set, store, player }: Inner) {
    const active = MOTION_PRESETS.find((p) => Object.entries(p.settings).every(([k, v]) => s[k as keyof EditorSettings] === v));
    return (
        <>
            <Group title={t("Hareket", "Motion")}>
                <div className="chips" data-glide>{MOTION_PRESETS.map((p) => <button key={p.id} className="btn" aria-pressed={p === active} onClick={() => set(p.settings)}>{MOTION_NAMES[p.id](t)}</button>)}<Glide /></div>
                <Slider label={t("Akıcılık", "Smoothness")} value={s.smoothness} min={10} max={99} unit="%" onChange={(smoothness) => set({ smoothness })} />
                <Slider label={t("İmleci takip", "Follow cursor")} value={s.panStrength} min={0} max={100} unit="%" onChange={(panStrength) => set({ panStrength })} />
                <Slider label={t("Hareket bulanıklığı", "Motion blur")} value={s.motionBlurStrength} min={0} max={100} unit="%" onChange={(motionBlurStrength) => set({ motionBlurStrength })} />
            </Group>
            <Group title={t("Bütün zoomlar", "All zooms")}>
                <button className="btn" onClick={() => store.edit({ zoomBlocks: autoZoom(player.sources) })}><Sparkles size={16} />{t("Tıklamalardan yeniden oluştur", "Regenerate from clicks")}</button>
                <Slider label={t("Yakınlık çarpanı", "Zoom multiplier")} value={s.zoomMultiplier} min={0.5} max={3} step={0.1} unit="×" onChange={(zoomMultiplier) => set({ zoomMultiplier })} />
                <Slider label={t("Yoğunluk", "Strength")} value={s.zoomStrength} min={0} max={100} unit="%" onChange={(zoomStrength) => set({ zoomStrength })} />
                <Slider label={t("Netleştirme", "Sharpening")} value={s.zoomSharpenStrength ?? 60} min={0} max={100} unit="%" onChange={(zoomSharpenStrength) => set({ zoomSharpenStrength })} />
                <Slider label={t("Başlama gecikmesi", "Start delay")} value={s.zoomStartDelay} min={0} max={10} step={0.5} unit={t(" sn", " s")} onChange={(zoomStartDelay) => set({ zoomStartDelay })} />
            </Group>
            <Group title={t("Işık odağı", "Spotlight")}>
                <Toggle label={t("İmlecin çevresi dışını karart", "Dim everything except around the cursor")} value={s.enableSpotlight} onChange={(enableSpotlight) => set({ enableSpotlight })} />
                {s.enableSpotlight && <>
                    <Slider label={t("Karartma", "Dimming")} value={s.spotlightOpacity} min={10} max={85} unit="%" onChange={(spotlightOpacity) => set({ spotlightOpacity })} />
                    <Slider label={t("Genişlik", "Radius")} value={s.spotlightRadius} min={10} max={60} unit="%" onChange={(spotlightRadius) => set({ spotlightRadius })} />
                </>}
            </Group>
        </>
    );
}

function Cursor({ s, set }: Inner) {
    const styles: Array<[EditorSettings["cursorStyle"], string]> = [["windows_normal", t("Windows beyaz", "Windows white")], ["windows_dark", t("Windows siyah", "Windows black")], ["macos_normal", "macOS"]];
    return (
        <>
            <Group title={t("İmleç", "Cursor")}>
                <div className="choices three" data-glide>{styles.map(([id, label]) => <button key={id} aria-pressed={s.cursorStyle === id} onClick={() => set({ cursorStyle: id })}><img src={cursorUrl(id)} alt="" />{label}</button>)}<Glide /></div>
                <Slider label={t("Boyut", "Size")} value={s.cursorScale} min={0.5} max={2.5} step={0.1} unit="×" onChange={(cursorScale) => set({ cursorScale })} />
                <Slider label={t("Akıcılık", "Smoothness")} value={s.cursorSmoothness} min={0} max={100} unit="%" onChange={(cursorSmoothness) => set({ cursorSmoothness })} />
                <Slider label={t("Harekette eğilme", "Tilt when moving")} value={s.cursorTiltMultiplier} min={0} max={1.5} step={0.1} unit="×" onChange={(cursorTiltMultiplier) => set({ cursorTiltMultiplier })} />
                <Toggle label={t("Durunca gizle", "Hide when idle")} value={s.idleTimeThreshold > 0} onChange={(v) => set({ idleTimeThreshold: v ? 3.5 : 0 })} />
                {s.idleTimeThreshold > 0 && <Slider label={t("Bekleme", "Hide after")} value={s.idleTimeThreshold} min={0.5} max={10} step={0.5} unit={t(" sn", " s")} onChange={(idleTimeThreshold) => set({ idleTimeThreshold })} />}
            </Group>
            <Group title={t("Tıklama", "Click")}>
                <Toggle label={t("Tıklamada dalga", "Click ripple")} value={s.enableClickRipple} onChange={(enableClickRipple) => set({ enableClickRipple })} />
                {s.enableClickRipple && <>
                    <Colors label={t("Renk", "Color")} value={s.clickRippleColor} options={ACCENTS} onChange={(clickRippleColor) => set({ clickRippleColor })} />
                    <Slider label={t("Boyut", "Size")} value={s.clickRippleSize} min={18} max={70} onChange={(clickRippleSize) => set({ clickRippleSize })} />
                </>}
            </Group>
            <Group title={t("Vurgu", "Highlight")}>
                <Toggle label={t("İmlecin çevresinde halka", "Ring around the cursor")} value={s.cursorHighlightHalo} onChange={(cursorHighlightHalo) => set({ cursorHighlightHalo })} />
                {s.cursorHighlightHalo && <Colors label={t("Renk", "Color")} value={s.cursorHighlightColor} options={["#facc15", ...ACCENTS.slice(0, 5)]} onChange={(cursorHighlightColor) => set({ cursorHighlightColor })} />}
            </Group>
        </>
    );
}

export const CALLOUTS: Record<CalloutType, () => string> = {
    "title": () => t("Büyük yazı", "Title"),
    "headline": () => t("Başlık", "Headline"),
    "lower-third": () => t("Alt yazı kartı", "Lower third"),
    "badge": () => t("Etiket", "Label"),
    "step-counter": () => t("Adım numarası", "Step number"),
    "terminal-card": () => t("Komut kartı", "Command card"),
    "highlight-box": () => t("Vurgu kutusu", "Highlight box"),
    "privacy-blur": () => t("Gizle (bulanık)", "Blur"),
    "image": () => t("Resim", "Image"),
    "video": () => t("Video", "Video"),
    "shape": () => t("Şekil", "Shape"),
};

function TextSection({ project, store, player, videoPath, onSelect, onAddLayer }: Inner) {
    const add = async (type: CalloutType) => {
        if (type === "video") return onAddLayer();
        if (type !== "image") return onSelect(addCallout(store, type, player));
        const picked = await invoke<PickedFile | null>("editor:pick-file", { videoPath, kind: "image" });
        if (picked) onSelect(addCallout(store, type, player, { src: picked.url }));
    };
    return (
        <>
            <Group title={t("Oynatma çizgisine ekle", "Add at playhead")}>
                <div className="chips">
                    {(Object.keys(CALLOUTS) as CalloutType[]).map((type) => <button key={type} className="btn" onClick={() => void add(type)}><Plus size={14} />{CALLOUTS[type]()}</button>)}
                </div>
            </Group>
            {player.sources.length > 1 && (
                <Group title={t("Ekli bir videoyu üste koy", "Overlay a video")}>
                    <div className="items">{player.sources.slice(1).map((s) => <button key={s.id} onClick={() => onSelect(addLayer(store, player, s))}><span>{s.name}</span><small>{formatTime(s.duration)}</small></button>)}</div>
                </Group>
            )}
            {project.callouts.length > 0 && (
                <Group title={t("Videodakiler", "In this video")}>
                    <div className="items">{project.callouts.map((c) => <button key={c.id} onClick={() => onSelect({ kind: "callout", id: c.id })}><span>{c.title || CALLOUTS[c.type]()}</span><small>{formatTime(c.start)}</small></button>)}</div>
                </Group>
            )}
        </>
    );
}

function Keys({ project, s, set, store, player }: Inner) {
    const [keys, setKeys] = useState("");
    const add = () => {
        if (!keys.trim()) return;
        const text = keys.split("+").map((k) => k.trim()).filter(Boolean).join(" + ");
        store.edit({ keystrokes: [...project.keystrokes, { id: newId("key"), t: player.sourceTime, duration: 1.6, keys: text }].sort((a, b) => a.t - b.t) });
        setKeys("");
    };
    return (
        <>
            <Group title={t("Kısayollar", "Shortcuts")}>
                <Toggle label={t("Basılan kısayolları göster", "Show keyboard shortcuts")} hint={t("Yazdığın metin kaydedilmez.", "Swoop never records the text you type.")} value={s.enableKeystrokeHUD} onChange={(enableKeystrokeHUD) => set({ enableKeystrokeHUD })} />
                {s.enableKeystrokeHUD && <>
                    <Segmented label={t("Görünüm", "Style")} value={s.keystrokeStyle} options={[{ value: "windows-modern", label: t("Koyu", "Dark") }, { value: "macos-glass", label: t("Cam", "Glass") }, { value: "minimal-pill", label: t("Sade", "Minimal") }]} onChange={(keystrokeStyle) => set({ keystrokeStyle })} />
                    <Segmented label={t("Yer", "Position")} value={s.keystrokePosition} options={[{ value: "bottom-left", label: t("Sol alt", "Bottom left") }, { value: "bottom-center", label: t("Alt", "Bottom") }, { value: "top-center", label: t("Üst", "Top") }]} onChange={(keystrokePosition) => set({ keystrokePosition })} />
                    <Slider label={t("Boyut", "Size")} value={s.keystrokeSize} min={12} max={64} unit=" px" onChange={(keystrokeSize) => set({ keystrokeSize })} />
                    <ColorField label={t("Yazı rengi", "Text color")} value={s.keystrokeColor} onChange={(keystrokeColor) => set({ keystrokeColor })} />
                    <ColorField label={t("Zemin rengi", "Fill color")} value={s.keystrokeBackground} onChange={(keystrokeBackground) => set({ keystrokeBackground })} />
                    <Slider label={t("Zemin görünürlüğü", "Fill opacity")} value={s.keystrokeOpacity} min={0} max={100} unit="%" onChange={(keystrokeOpacity) => set({ keystrokeOpacity })} />
                    <Slider label={t("Belirme süresi", "Fade in")} value={s.keystrokeFadeIn} min={0} max={0.8} step={0.1} unit={t(" sn", " s")} onChange={(keystrokeFadeIn) => set({ keystrokeFadeIn })} />
                    <Slider label={t("Kaybolma süresi", "Fade out")} value={s.keystrokeFadeOut} min={0} max={0.8} step={0.1} unit={t(" sn", " s")} onChange={(keystrokeFadeOut) => set({ keystrokeFadeOut })} />
                </>}
            </Group>
            <Group title={t("Liste", "List")}>
                <form className="row" onSubmit={(e) => { e.preventDefault(); add(); }}>
                    <input className="text" value={keys} placeholder="Ctrl + K" aria-label={t("Yeni kısayol", "New shortcut")} onChange={(e) => setKeys(e.target.value)} />
                    <button className="btn">{t("Ekle", "Add")}</button>
                </form>
                <div className="items">
                    {project.keystrokes.map((k) => (
                        <div key={k.id}>
                            <button onClick={() => { const seg = player.segments.find((g) => k.t >= g.clip.start && k.t < g.clip.end); if (seg) player.seek(seg.from + (k.t - seg.clip.start) / seg.speed); }}><span>{k.keys}</span><small>{formatTime(k.t)}</small></button>
                            <button className="icon-btn" title={t("Sil", "Delete")} onClick={() => store.edit({ keystrokes: project.keystrokes.filter((x) => x.id !== k.id) })}><X size={14} /></button>
                        </div>
                    ))}
                </div>
            </Group>
        </>
    );
}

function Effects({ project, store, player, onSelect }: Inner) {
    const used = project.effects ?? [];
    return (
        <>
            {used.length > 0 && (
                <Group title={t("Videodakiler", "In this video")}>
                    <div className="items">{used.map((e) => <button key={e.id} onClick={() => onSelect({ kind: "effect", id: e.id })}><span>{EFFECT_NAMES[e.type]()}</span><small>{formatTime(e.start)}</small></button>)}</div>
                </Group>
            )}
            {EFFECT_GROUPS().map(([group, title]) => (
                <Group key={group} title={title}>
                    <div className="chips">{EFFECT_TYPES.filter((k) => EFFECTS[k].group === group).map((k) => <button key={k} className="btn" onClick={() => onSelect(addEffect(store, k, player))}>{EFFECT_NAMES[k]()}</button>)}</div>
                </Group>
            ))}
        </>
    );
}

function Color({ s, set }: Inner) {
    const looks: Array<[ColorLook, string]> = [["none", t("Doğal", "Natural")], ["cinematic", t("Sinema", "Cinematic")], ["warm", t("Sıcak", "Warm")], ["cool", t("Soğuk", "Cool")], ["vivid", t("Canlı", "Vivid")], ["faded", t("Solgun film", "Faded film")], ["noir", t("Siyah beyaz", "Black and white")]];
    const tones = { exposure: 0, contrast: 0, saturation: 0, temperature: 0 };
    const changed = s.exposure || s.contrast || s.saturation || s.temperature;
    return (
        <>
            <Group title={t("Film görünümü", "Film look")}>
                <div className="chips" data-glide>{looks.map(([id, label]) => <button key={id} className="btn" aria-pressed={s.colorLook === id} onClick={() => set({ colorLook: id })}>{label}</button>)}<Glide /></div>
                {s.colorLook !== "none" && <Slider label={t("Güç", "Strength")} value={s.lookStrength} min={0} max={100} unit="%" onChange={(lookStrength) => set({ lookStrength })} />}
            </Group>
            <Group title={t("Ton", "Tone")} action={changed ? <button className="link" onClick={() => set(tones)}>{t("Sıfırla", "Reset")}</button> : undefined}>
                <Slider label={t("Parlaklık", "Exposure")} value={s.exposure} min={-100} max={100} onChange={(exposure) => set({ exposure })} />
                <Slider label={t("Karşıtlık", "Contrast")} value={s.contrast} min={-100} max={100} onChange={(contrast) => set({ contrast })} />
                <Slider label={t("Doygunluk", "Saturation")} value={s.saturation} min={-100} max={100} onChange={(saturation) => set({ saturation })} />
                <Slider label={t("Sıcaklık", "Temperature")} value={s.temperature} min={-100} max={100} onChange={(temperature) => set({ temperature })} />
            </Group>
            <Group title={t("Film dokusu", "Film grain")}>
                <Slider label={t("Gren", "Amount")} value={s.filmGrain} min={0} max={100} unit="%" onChange={(filmGrain) => set({ filmGrain })} />
                <Segmented label={t("Sinema şeridi", "Letterbox")} value={s.letterbox} options={[{ value: 0, label: t("Yok", "None") }, { value: 1.85, label: "1.85" }, { value: 2, label: "2.00" }, { value: 2.39, label: "2.39" }]} onChange={(letterbox) => set({ letterbox })} />
            </Group>
        </>
    );
}

function Sound(p: Inner) {
    return <><OwnSound {...p} /><MusicGroup {...p} /></>;
}

function MusicGroup({ project, store, videoPath }: Inner) {
    const { music } = project;
    const patch = (m: Partial<Music>) => store.edit({ music: { ...music!, ...m } }, "music");
    const pick = async () => {
        const picked = await invoke<PickedFile | null>("editor:pick-file", { videoPath, kind: "music" });
        if (picked) store.edit({ music: { volume: 0.5, offset: 0, fadeIn: 0.5, fadeOut: 2, duck: true, ...music, ...picked } });
    };
    const seconds = { step: 0.5, unit: t(" sn", " s") };
    return (
        <Group title={t("Müzik", "Music")} action={music ? <button className="link" onClick={() => store.edit({ music: null })}>{t("Kaldır", "Remove")}</button> : undefined}>
            {music && <p className="file-name" title={music.name}><MusicIcon size={14} />{music.name}</p>}
            <button className="btn" onClick={() => void pick()}><MusicIcon size={16} />{music ? t("Müziği değiştir", "Change music") : t("Müzik seç", "Choose music")}</button>
            {music && <>
                <Slider label={t("Düzey", "Volume")} value={Math.round(music.volume * 100)} min={0} max={100} unit="%" onChange={(v) => patch({ volume: v / 100 })} />
                <Slider label={t("Müziğin başlama yeri", "Start at")} value={music.offset} min={0} max={180} {...seconds} onChange={(offset) => patch({ offset })} />
                <Slider label={t("Yavaşça girme", "Fade in")} value={music.fadeIn} min={0} max={8} {...seconds} onChange={(fadeIn) => patch({ fadeIn })} />
                <Slider label={t("Yavaşça bitme", "Fade out")} value={music.fadeOut} min={0} max={8} {...seconds} onChange={(fadeOut) => patch({ fadeOut })} />
                <Toggle label={t("Konuşurken kısılsın", "Lower music during speech")} value={music.duck} onChange={(duck) => patch({ duck })} />
            </>}
        </Group>
    );
}

function OwnSound({ s, set, player }: Inner) {
    if (!player.sources.some((x) => x.hasAudio)) return <Group title={t("Ses", "Audio")}><p className="muted">{t("Bu videoda ses yok. Yeni kayıtta mikrofonu ya da bilgisayar sesini aç.", "This video has no audio. Turn on your mic or system audio before the next recording.")}</p></Group>;
    return (
        <Group title={t("Ses", "Audio")}>
            <Toggle label={t("Sesi kullan", "Include audio")} value={!s.videoMuted} onChange={(v) => set({ videoMuted: !v })} />
            {!s.videoMuted && <Slider label={t("Düzey", "Volume")} value={Math.round(s.videoVolume * 100)} min={0} max={100} unit="%" onChange={(v) => set({ videoVolume: v / 100 })} />}
        </Group>
    );
}

function Auto({ store, chat, player }: Inner) {
    const [state, setState] = useState<"" | "busy" | number>("");
    const run = async () => {
        setState("busy");
        setState(await chat.tools.tighten().catch(() => 0));
    };
    return (
        <Group title={t("Tempo", "Pacing")}>
            <p className="muted">{t("Baştaki ve sondaki boşluğu, duraklamaları keser; yavaş yazmayı hızlandırır. Ses olan yerlere dokunmaz.", "Trims the start and end, cuts pauses and speeds up slow typing. Parts with audio aren't changed.")}</p>
            <button className="btn primary" disabled={state === "busy"} onClick={run}><Scissors size={16} />{state === "busy" ? t("Kayıt inceleniyor", "Analyzing the recording…") : t("Boşlukları ve yavaş yerleri at", "Remove pauses and slow parts")}</button>
            {typeof state === "number" && <p className="muted" role="status">{state > 0.1 ? t(`Video ${state.toFixed(1)} saniye kısaldı. Geri almak için Ctrl+Z.`, `The video is ${state.toFixed(1)} seconds shorter. Press Ctrl+Z to undo.`) : t("Atılacak boşluk kalmamış.", "Nothing left to trim.")}</p>}
            <button className="btn" onClick={() => store.edit({ clips: wholeClips(lineSources(store.get(), player.sources)) })}>{t("Bütün kesmeleri geri al", "Restore all cuts")}</button>
        </Group>
    );
}

const SECTIONS: Record<Exclude<Section, "ai">, (p: Inner) => React.ReactNode> = { background: Background, frame: Frame, zoom: Zoom, cursor: Cursor, text: TextSection, effects: Effects, color: Color, keys: Keys, sound: Sound, auto: Auto };

export const TRANSITION_NAMES = (): Array<{ value: TransitionType; label: string }> => [
    { value: "none", label: t("Yok, düz kesme", "None (straight cut)") },
    { value: "crossfade", label: t("Yumuşak karışma", "Crossfade") },
    { value: "whip", label: t("Hızlı kamera savurma", "Whip pan") },
    { value: "zoom-blur", label: t("İçinden geçme", "Zoom through") },
    { value: "slide-left", label: t("Sola itme", "Push left") },
    { value: "slide-right", label: t("Sağa itme", "Push right") },
    { value: "blur", label: t("Bulanıklaşma", "Blur") },
    { value: "wipe-left", label: t("Sola silme", "Wipe left") },
    { value: "wipe-right", label: t("Sağa silme", "Wipe right") },
    { value: "circle", label: t("Daire", "Circle") },
    { value: "dip-black", label: t("Siyahtan geçme", "Dip to black") },
    { value: "dip-white", label: t("Beyazdan geçme", "Dip to white") },
];

function ClipPanel({ clip, store, project, player, s, onSelect }: Inner & { clip: Clip }) {
    const { clips } = project;
    const i = clips.indexOf(clip);
    const before = clips[i - 1];
    const next = clips[i + 1];
    // A cut has one transition, whichever of its two clips is selected.
    const start = clip.transitionIn ?? before?.transitionOut ?? { type: "none" as const, duration: 0.5 };
    const end = (next ? next.transitionIn ?? clip.transitionOut : clip.transitionOut) ?? { type: "none" as const, duration: 0.5 };
    const length = (v: Transition, set: (v: Transition) => void) => v.type !== "none" && <Slider label={t("Süre", "Duration")} value={v.duration} min={0.1} max={2} step={0.1} unit={t(" sn", " s")} onChange={(duration) => set({ ...v, duration })} />;
    const setStart = (transitionIn: Transition) => patchClip(store, clip.id, { transitionIn }, `transition:${clip.id}`);
    const setEnd = (v: Transition) => patchClip(store, (next ?? clip).id, next ? { transitionIn: v } : { transitionOut: v }, `transition:${(next ?? clip).id}`);
    const still = isFreeze(clip.speed);
    const source = sourceAt(player.sources, clip.start);
    const imported = project.media?.find((m) => m.id === source.id);
    return (
        <>
            {imported && (
                <Group title={imported.name}>
                    <Segmented label={t("Görünüm", "Layout")} value={imported.fit} onChange={(fit) => store.edit({ media: project.media!.map((m) => (m === imported ? { ...m, fit } : m)) })}
                        options={[{ value: "fit", label: t("Sığdır", "Fit"), title: t("Bütün görüntü, çerçevesiz", "Shows the whole video, without a frame") }, { value: "fill", label: t("Doldur", "Fill"), title: t("Ekranı kaplar, kenarları kırpar", "Fills the screen and crops the edges") }, { value: "frame", label: t("Çerçeve", "Frame"), title: t("Kayıt gibi pencerede", "Shown in a window, like your recording") }]} />
                </Group>
            )}
            {imported && !still && clips.length > 1 && (
                <button className="btn" onClick={() => { const lifted = liftClip(store, player, clip); if (lifted) onSelect(lifted); }}><Layers size={16} />{t("Üst katmana taşı", "Move to overlay")}</button>
            )}
            {still ? (
                <Group title={t("Donmuş kare", "Freeze frame")}>
                    <Slider label={t("Süre", "Duration")} value={+((clip.end - clip.start) / clip.speed!).toFixed(1)} min={0.4} max={10} step={0.1} unit={t(" sn", " s")} onChange={(v) => patchClip(store, clip.id, { speed: (clip.end - clip.start) / v })} />
                </Group>
            ) : (
                <Group title={t("Hız", "Speed")}>
                    <Segmented value={clip.speed || 1} options={[0.5, 1, 1.5, 2, 4, 8].map((v) => ({ value: v, label: `${v}×` }))} onChange={(speed) => patchClip(store, clip.id, { speed }, "")} />
                    <Slider label={t("Tam değer", "Exact speed")} value={clip.speed || 1} min={0.25} max={8} step={0.05} unit="×" onChange={(speed) => patchClip(store, clip.id, { speed })} />
                </Group>
            )}
            {source.hasAudio && !still && !s.videoMuted && (
                <Group title={t("Ses", "Audio")}>
                    <Slider label={t("Bu klibin düzeyi", "Clip volume")} value={Math.round((clip.volume ?? 1) * 100)} min={0} max={100} unit="%" onChange={(v) => patchClip(store, clip.id, { volume: v / 100 })} />
                </Group>
            )}
            <Group title={t("Baştaki geçiş", "Transition in")}>
                <Select label={t("Tür", "Type")} value={start.type} options={TRANSITION_NAMES()} onChange={(type) => setStart({ ...start, type })} />
                {length(start, setStart)}
            </Group>
            <Group title={t("Sondaki geçiş", "Transition out")}>
                <Select label={t("Tür", "Type")} value={end.type} options={TRANSITION_NAMES()} onChange={(type) => setEnd({ ...end, type })} />
                {length(end, setEnd)}
            </Group>
        </>
    );
}

type Transition = NonNullable<Clip["transitionIn"]>;

function ZoomBlockPanel({ block, store }: Inner & { block: ZoomBlock }) {
    const patch = (p: Partial<ZoomBlock>) => patchZoom(store, block.id, p);
    return (
        <Group title={t("Yakınlaştırma", "Zoom level")}>
            <Slider label={block.scaleTo ? t("Başta yakınlık", "Start") : t("Yakınlık", "Amount")} value={block.scale} min={1} max={4} step={0.05} unit="×" onChange={(scale) => patch({ scale })} />
            <Toggle label={t("Yavaşça ilerle", "Slow zoom")} hint={t("Kamera blok boyunca durmadan yaklaşır ya da uzaklaşır.", "Slowly zooms in or out for the whole block.")} value={block.scaleTo !== undefined} onChange={(v) => patch({ scaleTo: v ? Math.min(4, +(block.scale * 1.2).toFixed(2)) : undefined })} />
            {block.scaleTo !== undefined && <Slider label={t("Sonda yakınlık", "End")} value={block.scaleTo} min={1} max={4} step={0.05} unit="×" onChange={(scaleTo) => patch({ scaleTo })} />}
            <Segmented label={t("Kamera", "Camera")} value={block.mode} onChange={(mode) => patch(mode === "fixed" ? { mode, fixedX: block.fixedX ?? 50, fixedY: block.fixedY ?? 50 } : { mode })}
                options={[{ value: "auto", label: t("Akıllı", "Smart"), title: t("İmleci sakin izler, yazarken sabit durur", "Follows the cursor smoothly and stays still while you type") }, { value: "follow", label: t("Takip", "Follow") }, { value: "y-scroll", label: t("Dikey", "Vertical") }, { value: "fixed", label: t("Sabit", "Fixed") }]} />
            {block.mode === "fixed" && <>
                <p className="muted"><Crosshair size={14} /> {t("Kameranın bakacağı yeri önizlemede tıkla.", "Click the preview to choose where the camera points.")}</p>
                <Slider label={t("Yatay", "Horizontal")} value={block.fixedX ?? 50} min={0} max={100} unit="%" onChange={(fixedX) => patch({ fixedX })} />
                <Slider label={t("Dikey", "Vertical")} value={block.fixedY ?? 50} min={0} max={100} unit="%" onChange={(fixedY) => patch({ fixedY })} />
            </>}
        </Group>
    );
}
