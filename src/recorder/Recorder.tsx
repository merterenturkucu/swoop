import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppWindow, FolderOpen, Mic, MicOff, Minus, Monitor, SquareDashed, Trash2, Volume2, VolumeX, X } from "lucide-react";
import { invoke, on, type Devices, type OpenWindow, type RecordingStatus, type Source } from "../api";
import { formatTime } from "../ui/controls";
import { Glide } from "../ui/Glide";
import { t, useLanguage } from "../ui/i18n";
import { Logo } from "../ui/Logo";
import "./recorder.css";

interface Prefs {
    mic: string | null;
    systemAudio: boolean;
    fps: number;
}

const readPrefs = (): Prefs => {
    const defaults: Prefs = { mic: null, systemAudio: true, fps: 60 };
    try { return { ...defaults, ...JSON.parse(localStorage.getItem("swoop_recorder") || "{}") }; } catch { return defaults; }
};

type Menu = "display" | "window" | "mic" | null;

export default function Recorder() {
    useLanguage();
    const [status, setStatus] = useState<RecordingStatus>({ state: "idle" });
    const [source, setSource] = useState<Source>({ type: "display" });
    const [prefs, setPrefs] = useState(readPrefs);
    const [menu, setMenu] = useState<Menu>(null);
    const [devices, setDevices] = useState<Devices>({ mics: [], displays: [] });
    const [windows, setWindows] = useState<OpenWindow[] | null>(null);
    const root = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const refresh = () => invoke<Devices>("recorder:devices").then(setDevices);
        invoke<RecordingStatus>("recorder:status").then(setStatus);
        refresh();
        navigator.mediaDevices?.addEventListener("devicechange", refresh);
        const close = () => setMenu(null);
        window.addEventListener("blur", close);
        const off = on<RecordingStatus>("recording", setStatus);
        return () => {
            off();
            window.removeEventListener("blur", close);
            navigator.mediaDevices?.removeEventListener("devicechange", refresh);
        };
    }, []);

    useEffect(() => localStorage.setItem("swoop_recorder", JSON.stringify(prefs)), [prefs]);

    // The window is exactly as large as what it shows, so it never blocks clicks around it.
    useLayoutEffect(() => {
        const el = root.current!;
        const fit = () => invoke("recorder:resize", { width: Math.ceil(el.offsetWidth), height: Math.ceil(el.offsetHeight) });
        const ro = new ResizeObserver(fit);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    const toggle = (m: Menu) => {
        if (m === "window") {
            setWindows(null);
            invoke<OpenWindow[]>("recorder:windows").then(setWindows);
        }
        setMenu((cur) => (cur === m ? null : m));
    };
    const pickArea = async () => {
        setMenu(null);
        const picked = await invoke<Omit<Extract<Source, { type: "area" }>, "type"> | null>("recorder:pick-area");
        if (picked) setSource({ type: "area", ...picked });
    };
    const pickDisplay = () => {
        if (devices.displays.length > 1) toggle("display");
        else { setMenu(null); setSource({ type: "display" }); }
    };
    const start = () => {
        setMenu(null);
        invoke("recorder:start", { source, ...prefs });
    };

    const mic = devices.mics.find((m) => m.id === prefs.mic);
    const kind = source.type;
    const detail = kind === "window" ? source.title
        : kind === "area" ? `${Math.round(source.rect.width * devicePixelRatio)} × ${Math.round(source.rect.height * devicePixelRatio)}`
        : null;

    if (status.state !== "idle") return <div ref={root} className="rec-root"><Live status={status} /></div>;

    return (
        <div ref={root} className="rec-root">
            <div className="bar">
                <div className="sources" data-glide>
                <button className={`source${kind === "display" ? " on" : ""}`} onClick={pickDisplay} aria-pressed={kind === "display"}><Monitor size={18} />{t("Ekran", "Screen")}</button>
                <button className={`source${kind === "area" ? " on" : ""}`} onClick={pickArea} aria-pressed={kind === "area"}><SquareDashed size={18} />{t("Alan", "Area")}{kind === "area" && <small>{detail}</small>}</button>
                <button className={`source${kind === "window" ? " on" : ""}`} onClick={() => toggle("window")} aria-pressed={kind === "window"} title={detail ?? undefined}><AppWindow size={18} />{t("Pencere", "Window")}{kind === "window" && <small>{detail}</small>}</button>
                <Glide />
                </div>
                <span className="sep" />
                <button className="round" aria-pressed={Boolean(mic)} onClick={() => toggle("mic")} title={mic ? mic.name : t("Mikrofon kapalı", "Microphone off")}>{mic ? <Mic size={18} /> : <MicOff size={18} />}</button>
                <button className="round" aria-pressed={prefs.systemAudio} onClick={() => setPrefs({ ...prefs, systemAudio: !prefs.systemAudio })}
                    title={prefs.systemAudio ? t("Bilgisayar sesi kaydedilecek", "System audio on") : t("Bilgisayar sesi kapalı", "System audio off")}>
                    {prefs.systemAudio ? <Volume2 size={18} /> : <VolumeX size={18} />}
                </button>
                <button className="round fps" onClick={() => setPrefs({ ...prefs, fps: prefs.fps === 60 ? 120 : prefs.fps === 120 ? 30 : 60 })} title={t("Saniyedeki kare sayısı", "Frame rate")}>{prefs.fps}</button>
                <button className="record" onClick={start} title={t("Kaydı başlat (Ctrl+Shift+F9)", "Start recording (Ctrl+Shift+F9)")}><Logo size={44} /></button>
                <span className="sep" />
                <button className="round" onClick={() => invoke("recorder:open-file")} title={t("Kayıt aç", "Open a recording")}><FolderOpen size={18} /></button>
                <span className="window-buttons">
                    <button onClick={() => invoke("app:minimize")} title={t("Küçült", "Minimize")}><Minus size={14} /></button>
                    <button onClick={() => invoke("app:quit")} title={t("Kapat", "Close")}><X size={14} /></button>
                </span>
            </div>

            {status.error && !menu && (
                <div className="sheet note" role="alert">
                    <b>{t("Kayıt başlatılamadı", "Couldn't start recording")}</b>
                    <span>{status.error.includes("window-unavailable")
                        ? t("Pencere kapanmış ya da küçültülmüş. Pencereyi açıp yeniden seç.", "The window was closed or minimized. Open it and select it again.")
                        : status.error}</span>
                    <button className="btn" onClick={() => setStatus({ state: "idle" })}>{t("Tamam", "OK")}</button>
                </div>
            )}

            {menu === "mic" && (
                <div className="sheet list">
                    <button aria-pressed={!mic} onClick={() => { setPrefs({ ...prefs, mic: null }); setMenu(null); }}><MicOff size={16} />{t("Mikrofon kullanma", "No microphone")}</button>
                    {devices.mics.map((m) => <button key={m.id} aria-pressed={m.id === prefs.mic} onClick={() => { setPrefs({ ...prefs, mic: m.id }); setMenu(null); }}><Mic size={16} />{m.name}</button>)}
                </div>
            )}
            {menu === "display" && (
                <div className="sheet list">
                    {devices.displays.map((d, i) => <button key={d.id} aria-pressed={source.type === "display" && source.displayId === d.id} onClick={() => { setSource({ type: "display", displayId: d.id }); setMenu(null); }}><Monitor size={16} />{d.label || `${t("Ekran", "Screen")} ${i + 1}`}<small>{d.width} × {d.height}</small></button>)}
                </div>
            )}
            {menu === "window" && (
                <div className="sheet windows">
                    {windows === null ? <p>{t("Açık pencereler alınıyor", "Looking for open windows…")}</p>
                        : windows.length === 0 ? <p>{t("Açık pencere yok. Kaydetmek istediğin uygulamayı aç.", "No open windows found. Open the app you want to record.")}</p>
                        : windows.map((w) => (
                            <button key={w.hwnd} onClick={() => { setSource({ type: "window", hwnd: w.hwnd, title: w.title }); setMenu(null); }}>
                                <span className="thumb">{w.thumbnail && <img src={w.thumbnail} alt="" />}</span>
                                <span className="name">{w.icon && <img src={w.icon} alt="" />}{w.title}</span>
                            </button>
                        ))}
                </div>
            )}
        </div>
    );
}

function Live({ status }: { status: RecordingStatus }) {
    const [now, setNow] = useState(Date.now());
    useEffect(() => {
        if (status.state !== "countdown") return;
        const id = setInterval(() => setNow(Date.now()), 100);
        return () => clearInterval(id);
    }, [status.state]);

    if (status.state === "countdown") {
        const left = Math.max(1, Math.ceil((status.goAt! - now) / 1000));
        return (
            <div className="bar live">
                <span className="count" key={left}>{left}</span>
                <span>{t("Kayıt başlıyor", "Get ready to record")}</span>
                <button className="btn" onClick={() => invoke("recorder:discard")}>{t("Vazgeç", "Cancel")}</button>
            </div>
        );
    }
    if (status.state === "saving") return <div className="bar live"><Logo size={26} className="pulse" /><span>{t("Kayıt hazırlanıyor", "Getting your recording ready")}</span></div>;
    return (
        <div className="bar live">
            <Logo size={26} className="pulse" />
            <time>{formatTime(status.seconds ?? 0, false)}</time>
            <span className="meter" title={t("Ses düzeyi", "Sound level")}><i style={{ transform: `scaleX(${Math.min(1, Math.sqrt(status.level ?? 0))})` }} /></span>
            {status.audioFailed && status.audioFailed.length > 0 && <span className="warn">{status.audioFailed.includes("mic") ? t("Mikrofon açılamadı", "Microphone unavailable") : t("Bilgisayar sesi alınamıyor", "System audio unavailable")}</span>}
            <button className="btn primary" onClick={() => invoke("recorder:stop")}>{t("Bitir", "Finish")}</button>
            <button className="round" onClick={() => invoke("recorder:discard")} title={t("Kaydı sil", "Discard recording")}><Trash2 size={16} /></button>
        </div>
    );
}
