import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppWindow, Blend, CircleHelp, Folder, Image as ImageIcon, Import, Keyboard, Languages, Moon, MousePointer2, Palette, Pause, Play, Plus, Redo2, Repeat, Scissors, SkipBack, Sparkles, Sun, Type, Undo2, Volume2, WandSparkles, Video, ZoomIn } from "lucide-react";
import { Chat } from "../ai/chat";
import { invoke, on, type Imported, type SavedProject, type Session } from "../api";
import { exportVideo } from "../export/exportVideo";
import { Library, openVideo } from "../project/library";
import { newId, ProjectStore, useProject } from "../project/store";
import { freezeAt } from "../project/timeline";
import type { EditorSettings, ImportedVideo, RecordingMetadata } from "../types/editor";
import { formatTime, Popover, Segmented } from "../ui/controls";
import { Glide } from "../ui/Glide";
import { setLanguage, t, useLanguage } from "../ui/i18n";
import { Logo } from "../ui/Logo";
import { addCallout, addLayer, addVideo, addZoom, copy, openProject, paste, placeForNext, remove, split, trimTo, type Copied, type Selection } from "./actions";
import { Panel, type Section } from "./Panels";
import { Player } from "./Player";
import { Preview } from "./Preview";
import { ShortcutList } from "./shortcuts";
import { MAX_SCALE, MIN_SCALE, Timeline } from "./Timeline";
import "./editor.css";

interface Open {
    session: Session;
    store: ProjectStore;
    player: Player;
    chat: Chat;
    /** Imported videos that are gone. */
    missing: string[];
}

async function openSession(videoPath: string): Promise<Open> {
    const session = await invoke<Session>("editor:load", { path: videoPath });
    const video = await openVideo(session.videoUrl);
    const metadata: RecordingMetadata = session.metadata ?? { entries: [], start_time_ms: 0, resolution: [video.videoWidth, video.videoHeight] };
    const duration = Number.isFinite(video.duration) ? video.duration : metadata.duration || 1;
    const hasAudio = metadata.has_audio ?? (await invoke<boolean>("import:has-audio", { file: session.videoPath }).catch(() => false));
    const library = new Library({
        id: "recording", name: displayName(session.name), path: session.videoPath, url: session.videoUrl, start: 0, duration, width: video.videoWidth, height: video.videoHeight, hasAudio, fit: "frame", metadata,
    }, video);
    const missing = [...session.imports.missing];
    await Promise.all(session.imports.found.map(async ({ metadata: own, ...media }) => {
        try { library.keep(media, own, await openVideo(media.url)); } catch { missing.push(media.name); }
    }));
    const store = new ProjectStore();
    // The files may lie somewhere else than when the project was saved.
    store.load(openProject(session.project && { ...session.project, media: session.imports.found.map(({ metadata: _, ...media }) => media) }, library.sources(session.imports.found)));
    const player = new Player(library, store);
    return { session, store, player, missing, chat: new Chat(store, player, session.videoPath) };
}

function close({ player, chat }: Open) {
    chat.destroy();
    player.destroy();
}

/** Recordings are stored as session_<time>; people recognise them by date. */
function displayName(name: string): string {
    const stamp = /^session_(\d{13})$/.exec(name);
    if (!stamp) return name;
    const date = new Date(Number(stamp[1])).toLocaleString(t("tr-TR", "en-GB"), { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
    return `${t("Kayıt", "Recording")} ${date}`;
}

export default function Editor({ videoPath }: { videoPath: string }) {
    useLanguage();
    const [open, setOpen] = useState<Open | null>(null);
    const [error, setError] = useState("");

    useEffect(() => {
        let active = true;
        let opened: Open | null = null;
        openSession(videoPath).then((o) => {
            if (!active) return close(o);
            opened = o;
            setOpen(o);
        }, (e) => { if (active) setError(e instanceof Error ? e.message : String(e)); });
        return () => {
            active = false;
            if (opened) close(opened);
        };
    }, [videoPath]);

    if (open) return <Workspace {...open} />;
    return (
        <div className="editor empty">
            <div className="titlebar"><Logo size={18} /></div>
            {error ? (
                <div className="message" role="alert">
                    <h2>{t("Bu kayıt açılamadı", "Couldn't open this recording")}</h2>
                    <p className="muted">{t("Dosya taşınmış, silinmiş ya da yarım kalmış olabilir.", "The file may have been moved, deleted or not saved completely.")} ({error})</p>
                    <button className="btn primary" onClick={() => invoke("editor:new-recording")}>{t("Yeni kayıt", "New recording")}</button>
                </div>
            ) : <Logo size={48} />}
        </div>
    );
}

const RAIL: Array<[Section, typeof Type, string, string]> = [
    ["ai", Sparkles, "Yapay zekâ", "AI"],
    ["background", ImageIcon, "Arka plan", "Background"],
    ["frame", AppWindow, "Çerçeve", "Frame"],
    ["zoom", ZoomIn, "Zoom", "Zoom"],
    ["effects", Blend, "Efekt", "Effects"],
    ["color", Palette, "Renk", "Color"],
    ["cursor", MousePointer2, "İmleç", "Cursor"],
    ["text", Type, "Katman", "Layers"],
    ["keys", Keyboard, "Tuşlar", "Keys"],
    ["sound", Volume2, "Ses", "Audio"],
    ["auto", WandSparkles, "Otomatik", "Auto"],
];

function Workspace({ session, store, player, chat, missing }: Open) {
    useProject(store); // undo and redo availability
    const [section, setSection] = useState<Section>("background");
    const [selection, setSelection] = useState<Selection>(null);
    const [notice, setNotice] = useState(() => (missing.length ? t(`Bulunamayan video: ${missing.join(", ")}. Klipleri çıkarıldı.`, `Video not found: ${missing.join(", ")}. Its clips were removed.`) : ""));
    const [importing, setImporting] = useState<{ name: string; part: number } | null>(null);
    const [dropping, setDropping] = useState(false);
    const [scale, setScale] = useState(60);
    const [exporting, setExporting] = useState<{ done: number; total: number; started: number } | null>(null);
    const [exported, setExported] = useState<{ path?: string; error?: string } | null>(null);
    const abort = useRef<AbortController | null>(null);
    const clipboard = useRef<Copied | null>(null);
    const saveNow = useRef<() => Promise<boolean>>(async () => true);
    const [help, setHelp] = useState(false);
    const stage = useRef<HTMLElement>(null);

    // Start with the whole video in view.
    const zoomTimeline = useCallback((px: number) => setScale(Math.max(MIN_SCALE, Math.min(MAX_SCALE, px))), []);
    const fit = useCallback(() => zoomTimeline((window.innerWidth - 60) / player.total), [player, zoomTimeline]);
    useEffect(fit, [fit]);

    useEffect(() => {
        let timer = 0;
        let waiting = false;
        const save = async () => {
            clearTimeout(timer);
            if (!waiting) return true;
            waiting = false;
            return invoke("editor:save", { videoPath: session.videoPath, project: { version: 3, updatedBy: "editor", updatedAt: Date.now(), duration: player.duration, ...store.get() } })
                .then(() => true, () => {
                    waiting = true;
                    setNotice(t("Değişiklikler kaydedilemedi. Disk dolu ya da klasör taşınmış olabilir.", "Couldn't save your changes. Your disk may be full, or the folder may have been moved."));
                    return false;
                });
        };
        saveNow.current = save;
        const offStore = store.subscribe(() => {
            waiting = true;
            clearTimeout(timer);
            timer = window.setTimeout(save, 800);
        });
        const offAgent = on<SavedProject>("project-external-update", (saved) => {
            const next = openProject({ ...store.get(), ...saved, settings: { ...store.get().settings, ...saved.settings } }, player.library.sources(store.get().media));
            store.edit(next);
            setNotice(t("Ajan videoyu düzenledi. Geri almak için Ctrl+Z.", "The agent edited your video. Press Ctrl+Z to undo."));
        });
        window.addEventListener("pagehide", save);
        return () => {
            void save();
            offStore();
            offAgent();
            window.removeEventListener("pagehide", save);
        };
    }, [session, store, player]);

    useEffect(() => {
        if (!notice) return;
        const id = setTimeout(() => setNotice(""), 5000);
        return () => clearTimeout(id);
    }, [notice]);

    const onSelect = useCallback((s: Selection) => setSelection(s), []);
    useEffect(() => chat.select(selection), [chat, selection]);

    useEffect(() => {
        const key = (e: KeyboardEvent) => {
            const el = e.target as HTMLElement;
            if (exporting || importing || el.matches("input:not([type=range]):not([type=checkbox]), textarea, select")) return;
            const k = e.key.toLowerCase();
            if (help) {
                if (k === "escape" || k === "f1") { e.preventDefault(); setHelp(false); }
                return;
            }
            const doSplit = () => setSelection(split(store, player, selection) ?? selection);
            const drop = () => { if (selection) { remove(store, selection); setSelection(null); } };
            const put = (what: Copied | null) => { if (what) setSelection(paste(store, what, player, selection?.kind === "clip" ? selection.id : undefined)); };
            const bigger = () => zoomTimeline(scale * 1.4);
            const smaller = () => zoomTimeline(scale / 1.4);
            const cut = (direction: 1 | -1) => {
                const marks = [0, ...player.segments.map((g) => g.to)];
                const to = direction > 0 ? marks.find((m) => m > player.time + 0.01) : marks.reverse().find((m) => m < player.time - 0.01);
                if (to !== undefined) player.seek(to);
            };
            const step = (d: number) => { player.pause(); player.seek(player.time + d); };
            const redo = () => store.redo();
            const actions: Record<string, (() => void) | undefined> = e.altKey || e.metaKey ? {} : e.ctrlKey ? {
                z: () => (e.shiftKey ? store.redo() : store.undo()),
                y: redo,
                k: doSplit,
                b: doSplit,
                x: () => { const c = copy(store, selection); if (c) { clipboard.current = c; drop(); } },
                c: () => { clipboard.current = copy(store, selection) ?? clipboard.current; },
                v: () => put(clipboard.current),
                d: () => put(copy(store, selection)),
                s: () => void saveNow.current().then((ok) => { if (ok) setNotice(t("Kaydedildi. Swoop değişiklikleri kendiliğinden de kaydeder.", "Saved. Swoop also saves your changes automatically.")); }),
                e: () => void startExport(),
                n: () => invoke("editor:new-recording"),
                i: () => void pickVideos(),
                "+": bigger, "=": bigger, "-": smaller,
            } : {
                " ": player.toggle,
                k: () => player.pause(),
                l: () => player.shuttle(1),
                j: () => player.shuttle(-1),
                s: doSplit,
                q: () => trimTo(store, player, "start"),
                w: () => trimTo(store, player, "end"),
                z: () => (e.shiftKey ? fit() : setSelection(addZoom(store, player))),
                d: () => store.edit({ clips: freezeAt(store.get().clips, player.sourceTime, 1.5) }),
                t: () => setSelection(addCallout(store, "headline", player)),
                m: () => store.set({ videoMuted: !store.get().settings.videoMuted }),
                f: () => void (document.fullscreenElement ? document.exitFullscreen() : stage.current!.requestFullscreen()),
                f1: () => setHelp(true),
                delete: drop,
                backspace: drop,
                escape: () => setSelection(null),
                arrowleft: () => step(e.shiftKey ? -1 : -1 / 30),
                arrowright: () => step(e.shiftKey ? 1 : 1 / 30),
                arrowup: () => cut(-1),
                arrowdown: () => cut(1),
                home: () => player.seek(0),
                end: () => player.seek(player.total),
                "+": bigger, "=": bigger, "-": smaller,
            };
            // Holding a key must not split or add again and again.
            if (e.repeat && !k.startsWith("arrow") && !["+", "=", "-"].includes(k) && !(e.ctrlKey && (k === "z" || k === "y"))) {
                if (actions[k]) e.preventDefault();
                return;
            }
            if (el.matches("input[type=range]") && k.startsWith("arrow")) return;
            const action = actions[k];
            if (!action) return;
            e.preventDefault();
            action();
        };
        window.addEventListener("keydown", key);
        return () => window.removeEventListener("keydown", key);
    });

    /** Converts what has to be converted and adds one video after the other. */
    const addVideos = async (files: string[], onTop = false) => {
        if (importing || files.length === 0) return;
        player.pause();
        let after = selection?.kind === "clip" ? selection.id : undefined;
        const failed: string[] = [];
        const off = on<number>("import:progress", (part) => setImporting((i) => i && { ...i, part }));
        for (const file of files) {
            const title = file.split(/[\\/]/).pop()!;
            setImporting({ name: title, part: 0 });
            try {
                const { metadata, ...got } = await invoke<Imported>("import:add", { videoPath: session.videoPath, file });
                const video = await openVideo(got.url);
                const media: ImportedVideo = {
                    ...got, name: displayName(got.name), id: newId("video"), start: placeForNext(player), duration: video.duration, width: video.videoWidth, height: video.videoHeight,
                    // Another recording gets the same window; footage stands on its own.
                    fit: metadata ? "frame" : "fit",
                };
                player.library.keep(media, metadata, video);
                const added = onTop ? addLayer(store, player, player.library.sources([media])[1], media) : addVideo(store, player, media, after);
                after = added?.id;
                setSelection(added);
            } catch (e) {
                if (String(e).includes("cancelled")) break;
                console.error("Import failed:", e);
                failed.push(title);
            }
        }
        off();
        setImporting(null);
        if (!onTop) fit();
        if (failed.length) setNotice(t(`Bu dosya açılamadı: ${failed.join(", ")}`, `Couldn't open: ${failed.join(", ")}`));
    };
    const pickVideos = async (onTop = false) => addVideos(await invoke<string[]>("import:pick"), onTop);

    const startExport = async () => {
        player.pause();
        setExported(null);
        const controller = new AbortController();
        abort.current = controller;
        const started = Date.now();
        try {
            const path = await exportVideo({
                name: displayName(session.name).replace(/:/g, "."),
                sources: player.sources, sound: store.get().music?.duck ? await player.hear() : null, reel: player.reel, project: store.get(), signal: controller.signal,
                onStart: () => setExporting({ done: 0, total: 1, started }),
                onProgress: (done, total) => setExporting({ done, total, started }),
            });
            if (path) setExported({ path });
        } catch (e) {
            console.error("Export failed:", e);
            setExported({ error: e instanceof Error ? e.message : String(e) });
        } finally {
            setExporting(null);
        }
    };

    const carriesFiles = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");
    return (
        <div className="editor" data-dropping={dropping || undefined}
            onDragOver={(e) => { if (carriesFiles(e)) { e.preventDefault(); setDropping(true); } }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false); }}
            onDrop={(e) => {
                if (!carriesFiles(e)) return;
                e.preventDefault();
                setDropping(false);
                // Electron gives every dropped file its path.
                void addVideos([...e.dataTransfer.files].map((f) => (f as File & { path: string }).path).filter(Boolean));
            }}>
            <div className="titlebar">
                <Logo size={18} />
                <button className="btn quiet" onClick={() => invoke("editor:new-recording")} title="Ctrl+N"><Video size={16} />{t("Yeni kayıt", "New recording")}</button>
                <button className="btn quiet" onClick={() => void pickVideos()} title={t("Ctrl+I. Dosyaları pencereye de bırakabilirsin.", "Ctrl+I. You can also drag files into the window.")}><Import size={16} />{t("Video ekle", "Add video")}</button>
                <button className="icon-btn" disabled={!store.canUndo} onClick={() => store.undo()} title={t("Geri al (Ctrl+Z)", "Undo (Ctrl+Z)")}><Undo2 size={16} /></button>
                <button className="icon-btn" disabled={!store.canRedo} onClick={() => store.redo()} title={t("Yinele (Ctrl+Y)", "Redo (Ctrl+Y)")}><Redo2 size={16} /></button>
                <span className="name">{displayName(session.name)}</span>
                <button className="icon-btn" onClick={() => invoke("editor:reveal", { videoPath: session.videoPath })} title={t("Kayıt klasörünü aç", "Open recording folder")}><Folder size={16} /></button>
                <button className="icon-btn" onClick={() => setLanguage(t("en", "tr") as "tr" | "en")} title={t("Switch to English", "Türkçeye geç")}><Languages size={16} /></button>
                <button className="icon-btn theme" onClick={(e) => { const box = e.currentTarget.getBoundingClientRect(); document.documentElement.style.setProperty("--from", `${box.x + box.width / 2}px ${box.y + box.height / 2}px`); void invoke("app:toggle-theme"); }} title={t("Açık ya da koyu tema", "Switch between light and dark theme")}><Sun size={16} /><Moon size={16} /></button>
                <button className="icon-btn" onClick={() => setHelp(true)} title={t("Klavye kısayolları (F1)", "Keyboard shortcuts (F1)")}><CircleHelp size={16} /></button>
                <Popover button={(toggle, isOpen) => <button className="btn primary" aria-expanded={isOpen} onClick={toggle}>{t("Dışa aktar", "Export")}</button>}>
                    {(close) => <ExportOptions store={store} onStart={() => { close(); void startExport(); }} />}
                </Popover>
            </div>

            <div className="middle">
                <main ref={stage}>
                    <Preview player={player} store={store} selection={selection} />
                    <Transport player={player} scale={scale} onScale={setScale}
                        onSplit={() => setSelection(split(store, player, selection) ?? selection)}
                        onZoom={() => setSelection(addZoom(store, player))} />
                </main>
                <aside><Panel section={section} selection={selection} chat={chat} onSection={setSection} store={store} player={player} videoPath={session.videoPath} onSelect={onSelect} onAddLayer={() => void pickVideos(true)} /></aside>
                <nav className="rail" data-glide>
                    {RAIL.map(([id, Icon, tr, en]) => (
                        <button key={id} aria-pressed={(!selection || section === "ai") && section === id} onClick={() => { setSection(id); setSelection(null); }}><Icon size={20} />{t(tr, en)}</button>
                    ))}
                    <Glide />
                </nav>
            </div>

            <Timeline player={player} store={store} selection={selection} onSelect={onSelect} scale={scale} onScale={setScale} />

            {notice && <div className="notice" role="status">{notice}</div>}
            {exported && !notice && !exporting && (
                <div className="notice" role="status">
                    {exported.path ? <>{t("Video kaydedildi.", "Video saved.")}<button className="btn" onClick={() => invoke("export:reveal", { path: exported.path })}>{t("Klasörde göster", "Show in folder")}</button></>
                        : <span>{t("Video kaydedilemedi", "Couldn't save the video")}: {exported.error}</span>}
                    <button className="btn" onClick={() => setExported(null)}>{t("Kapat", "Close")}</button>
                </div>
            )}
            {help && <ShortcutList onClose={() => setHelp(false)} />}
            {importing && (
                <div className="scrim">
                    <div className="dialog" role="dialog" aria-label={t("Video ekleniyor", "Adding video")}>
                        <h2>{t("Video ekleniyor", "Adding video")}</h2>
                        <p className="muted">{importing.name}</p>
                        <progress value={importing.part || undefined} />
                        <div className="row"><span className="muted">{importing.part > 0 && `%${Math.floor(importing.part * 100)}`}</span>
                            <button className="btn" onClick={() => invoke("import:cancel")}>{t("Vazgeç", "Cancel")}</button></div>
                    </div>
                </div>
            )}
            {exporting && <ExportProgress {...exporting} onCancel={() => abort.current?.abort()} />}
        </div>
    );
}

function Transport({ player, scale, onScale, onSplit, onZoom }: { player: Player; scale: number; onScale: (v: number) => void; onSplit: () => void; onZoom: () => void }) {
    const playing = useSyncExternalStore(player.subscribe, () => player.playing);
    const total = useSyncExternalStore(player.subscribe, () => player.total);
    const [loop, setLoop] = useState(player.loop);
    const time = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        const show = () => { time.current!.textContent = formatTime(player.time); };
        show();
        return player.subscribe(show);
    }, [player]);
    return (
        <div className="transport">
            <div>
                <button className="btn quiet" onClick={onSplit} title="S"><Scissors size={16} />{t("Böl", "Split")}</button>
                <button className="btn quiet" onClick={onZoom} title="Z"><Plus size={16} />{t("Zoom", "Zoom")}</button>
            </div>
            <div>
                <button className="icon-btn" onClick={() => player.seek(0)} title={t("Başa dön", "Back to start")}><SkipBack size={16} /></button>
                <button className="play" data-playing={playing || undefined} onClick={player.toggle} title={playing ? t("Duraklat (boşluk)", "Pause (space)") : t("Oynat (boşluk)", "Play (space)")}>{playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}</button>
                <button className="icon-btn" aria-pressed={loop} onClick={() => { player.loop = !loop; setLoop(!loop); }} title={t("Döngü", "Loop")}><Repeat size={16} /></button>
                <span className="time"><span ref={time} /> / {formatTime(total)}</span>
            </div>
            <div>
                <input type="range" aria-label={t("Zaman çizelgesi ölçeği", "Timeline zoom")} min={0} max={100} value={(Math.log(scale / MIN_SCALE) / Math.log(MAX_SCALE / MIN_SCALE)) * 100}
                    style={{ "--fill": `${(Math.log(scale / MIN_SCALE) / Math.log(MAX_SCALE / MIN_SCALE)) * 100}%` } as React.CSSProperties}
                    onChange={(e) => onScale(MIN_SCALE * (MAX_SCALE / MIN_SCALE) ** (Number(e.target.value) / 100))} />
            </div>
        </div>
    );
}

function ExportOptions({ store, onStart }: { store: ProjectStore; onStart: () => void }) {
    const { settings: s } = useProject(store);
    const set = (p: Partial<EditorSettings>) => store.set(p);
    return (
        <div className="export-options">
            <Segmented label={t("Çözünürlük", "Resolution")} value={s.exportResolution} options={[{ value: "1080p", label: "1080p" }, { value: "1440p", label: "1440p" }, { value: "4k", label: "4K" }]} onChange={(exportResolution) => set({ exportResolution })} />
            <Segmented label={t("Saniyedeki kare", "Frame rate")} value={s.exportFps} options={([30, 60, 120, 144] as const).map((value) => ({ value, label: String(value) }))} onChange={(exportFps) => set({ exportFps })} />
            <Segmented label={t("Kalite", "Quality")} value={s.exportQuality} options={[{ value: "standard", label: t("Küçük dosya", "Small file") }, { value: "high", label: t("Yüksek", "High") }, { value: "ultra", label: t("En iyi", "Best") }]} onChange={(exportQuality) => set({ exportQuality })} />
            <button className="btn primary" onClick={onStart}>{t("Yer seç ve başlat", "Export video")}</button>
        </div>
    );
}

function ExportProgress({ done, total, started, onCancel }: { done: number; total: number; started: number; onCancel: () => void }) {
    const part = done / total;
    const left = part > 0.05 ? ((Date.now() - started) / part) * (1 - part) / 1000 : null;
    return (
        <div className="scrim">
            <div className="dialog" role="dialog" aria-label={t("Dışa aktarma", "Export")}>
                <h2>{t("Video hazırlanıyor", "Exporting your video")}</h2>
                <progress value={part} />
                <div className="row"><span className="muted">%{Math.floor(part * 100)}{left !== null && `, ${t(`yaklaşık ${Math.ceil(left)} saniye kaldı`, `about ${Math.ceil(left)} seconds left`)}`}</span>
                    <button className="btn" onClick={onCancel}>{t("Vazgeç", "Cancel")}</button></div>
            </div>
        </div>
    );
}
