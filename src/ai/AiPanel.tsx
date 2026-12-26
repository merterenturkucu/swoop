import { Fragment, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowUp, ChevronDown, ChevronRight, Clapperboard, EyeOff, History, ListOrdered, Play, Plus, RefreshCw, Scissors, Smartphone, Square, Trash2, Undo2, X } from "lucide-react";
import { invoke } from "../api";
import { EFFECT_NAMES } from "../editor/EffectPanel";
import type { Selection } from "../editor/actions";
import type { Project } from "../project/store";
import { formatTime, Menu, Popover } from "../ui/controls";
import { t } from "../ui/i18n";
import { AgentLogo, ModelLogo } from "./Brand";
import type { Agent, Chat, Message, Result } from "./chat";

/** Short names to choose from; the full sentence goes to the AI and can be read in the chat. */
const ideas = (): Array<[typeof Scissors, string, string]> => [
    [Scissors, t("Gereksiz yerleri at", "Cut the boring parts"), t("Videodaki gereksiz yerleri, beklemeleri ve yavaş kısımları at. Görünüme dokunma.", "Cut the pauses, slow parts and anything else this video doesn't need. Don't change the look.")],
    [Clapperboard, t("Sinematik kurgula", "Make it cinematic"), t("Videoyu analiz et, gereksiz yerleri kes ve sinematik bir kurgu yap.", "Analyze the video, cut anything it doesn't need and give it a cinematic edit.")],
    [Smartphone, t("Kısa dikey video yap", "Turn it into a Short"), t("Bunu telefonda izlenecek kısa, hızlı ve dikey bir videoya çevir.", "Turn this into a short, fast, vertical video for phones.")],
    [ListOrdered, t("Adım adım ders yap", "Make a step-by-step tutorial"), t("Bunu adım adım anlatan bir ders videosu yap. Adımları kısa yazılarla göster.", "Turn this into a step-by-step tutorial. Label each step with short text.")],
    [EyeOff, t("Gizli bilgileri kapat", "Hide private info"), t("Videoda görünen şifre, adres ve kişisel bilgileri bulanıklaştır.", "Blur any passwords, addresses and personal info visible in the video.")],
];

function selected(project: Project, s: Selection): string {
    if (s?.kind === "clip") { const c = project.clips.find((x) => x.id === s.id); return c ? `${t("Klip", "Clip")} ${formatTime(c.start)}` : ""; }
    if (s?.kind === "zoom") { const z = project.zoomBlocks.find((x) => x.id === s.id); return z ? `Zoom ${formatTime(z.start)}` : ""; }
    if (s?.kind === "effect") { const e = project.effects?.find((x) => x.id === s.id); return e ? EFFECT_NAMES[e.type]() : ""; }
    const c = s && project.callouts.find((x) => x.id === s.id);
    return c ? c.title || (c.type === "video" ? "Video" : t("Yazı", "Text")) : "";
}

export function AiPanel({ chat, project, selection, onSelect, onOpen }: { chat: Chat; project: Project; selection: Selection; onSelect: (s: Selection) => void; onOpen: () => void }) {
    useSyncExternalStore(chat.subscribe, chat.getVersion);
    const list = useRef<HTMLDivElement>(null);
    const atEnd = useRef(true);
    const box = useRef<HTMLTextAreaElement>(null);
    const { agents, agent, messages, running } = chat;

    useEffect(() => {
        if (!chat.agents) void chat.refresh();
        // Someone who just signed in in the terminal comes back to this window.
        const back = () => { if (chat.agents && !chat.agent?.signedIn) void chat.refresh(); };
        window.addEventListener("focus", back);
        return () => window.removeEventListener("focus", back);
    }, [chat]);

    // Follow the answer, unless the user has scrolled up to read.
    useLayoutEffect(() => {
        if (atEnd.current && list.current) list.current.scrollTop = list.current.scrollHeight;
    });

    // The box grows with what is written in it.
    useLayoutEffect(() => {
        const el = box.current!;
        el.style.height = "auto";
        el.style.height = `${Math.min(180, el.scrollHeight)}px`;
    }, [chat.draft]);

    const send = (text: string) => {
        atEnd.current = true;
        void chat.send(text);
    };
    const about = selected(project, selection);

    return (
        <div className="ai">
            <header>
                <h2 title={chat.session.title || undefined}>{chat.session.title || t("Yeni sohbet", "New chat")}</h2>
                <button className="icon-btn" disabled={messages.length === 0} title={t("Yeni sohbet", "New chat")} onClick={() => { chat.begin(); box.current?.focus(); }}><Plus size={16} /></button>
                <Popover className="ai-history" button={(toggle, open) => <button className="icon-btn" aria-expanded={open} aria-pressed={open} title={t("Sohbet geçmişi", "Chat history")} onClick={toggle}><History size={16} /></button>}>
                    {(close) => <Past chat={chat} onDone={close} />}
                </Popover>
            </header>

            <div className="ai-list" ref={list} onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
                {messages.length === 0 ? (
                    <div className="ai-start">
                        <h3>{t("Nasıl bir video olsun?", "What do you want to make?")}</h3>
                        {agent?.signedIn && <div className="ai-ideas">{ideas().map(([Icon, name, prompt]) => <button key={name} title={prompt} onClick={() => send(prompt)}><Icon size={18} />{name}</button>)}</div>}
                        {!agents ? <p className="muted">{t("Bilgisayarındaki yapay zekâ programları aranıyor.", "Looking for AI tools on your PC…")}</p>
                            : agent?.signedIn ? <p className="muted">{t(`Arka planda, bilgisayarında kurulu ${agent.name} komut satırı programı (CLI) çalışır. Videodan kareler onun üzerinden, kendi hesabınla gönderilir.${agent.video ? " Gerekirse videonun küçük bir kopyası da gönderilir." : ""}`, `Swoop runs the ${agent.name} command-line tool (CLI) on your PC in the background. Frames from your video are sent through it, using your own account.${agent.video ? " It may also send a small copy of the video." : ""}`)}</p>
                            : <Agents chat={chat} agents={agents} />}
                    </div>
                ) : messages.map((m) => <Entry key={m.id} chat={chat} message={m} live={running && m === messages[messages.length - 1]} />)}
            </div>

            <form className="ai-write" onSubmit={(e) => { e.preventDefault(); send(chat.draft); }}>
                {about && <div className="ai-about"><button type="button" onClick={onOpen} title={t("Ayarlarını aç", "Open settings")}>{about}</button><button type="button" title={t("Seçimi kapat", "Clear selection")} onClick={() => onSelect(null)}><X size={14} /></button></div>}
                <textarea rows={2} ref={box} value={chat.draft} disabled={!agent?.signedIn} aria-label={t("Mesaj", "Message")}
                    placeholder={about ? t("Seçtiğin yer için ne yapılsın?", "What should I do with this part?") : t("Ne değişsin?", "Describe your edit…")}
                    onChange={(e) => chat.write(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(chat.draft); } }} />
                <div className="ai-bar">
                    {agents && <Pickers chat={chat} agents={agents} />}
                    {running ? <button type="button" className="ai-send stop" title={t("Durdur", "Stop")} onClick={() => chat.stop()}><Square size={12} fill="currentColor" /></button>
                        : <button className="ai-send" disabled={!chat.draft.trim() || !agent?.signedIn} title={t("Gönder (Enter)", "Send (Enter)")}><ArrowUp size={16} /></button>}
                </div>
            </form>
        </div>
    );
}

const ago = (time: number) => {
    const minutes = Math.round((Date.now() - time) / 60000);
    const words = new Intl.RelativeTimeFormat(t("tr", "en"), { numeric: "auto" });
    if (minutes < 1) return t("az önce", "just now");
    if (minutes < 60) return words.format(-minutes, "minute");
    if (minutes < 24 * 60) return words.format(-Math.round(minutes / 60), "hour");
    if (minutes < 30 * 24 * 60) return words.format(-Math.round(minutes / 60 / 24), "day");
    return new Date(time).toLocaleDateString(t("tr", "en"));
};

/** The chats about this recording. Each is taken up again by the program that was in it. */
function Past({ chat, onDone }: { chat: Chat; onDone: () => void }) {
    const { history } = chat;
    return (
        <>
            <h3>{t("Bu kaydın sohbetleri", "Chats for this recording")}</h3>
            {history.length === 0 ? <p className="muted">{t("Henüz sohbet yok. İlk mesajınla burada görünür.", "No chats yet. Send a message to start one.")}</p> : (
                <ul>
                    {history.map((s) => {
                        const by = [...s.messages].reverse().find((m) => m.by)?.by;
                        return (
                            <li key={s.id}>
                                <button aria-current={s === chat.session || undefined} disabled={chat.running && s !== chat.session} title={s.title} onClick={() => { chat.open(s.id); onDone(); }}>
                                    {by && <AgentLogo id={by} size={16} />}<span>{s.title || t("Adsız sohbet", "Untitled chat")}<small>{ago(s.updated)}</small></span>
                                </button>
                                <button className="icon-btn" disabled={chat.running && s === chat.session} title={t("Sohbeti sil", "Delete chat")} onClick={() => chat.forget(s.id)}><Trash2 size={14} /></button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </>
    );
}

const EFFORTS: Record<string, () => string> = {
    none: () => t("Kapalı", "Off"), low: () => t("Düşük", "Low"), medium: () => t("Orta", "Medium"), high: () => t("Yüksek", "High"),
    xhigh: () => t("Çok yüksek", "Very high"), max: () => t("En yüksek", "Max"), ultra: () => "Ultra",
};

/** As many bars as there are levels, filled up to this one. */
function Bars({ of, at }: { of: number; at: number }) {
    return <i className="bars" aria-hidden="true">{Array.from({ length: of }, (_, i) => <b key={i} data-on={i <= at || undefined} style={{ height: `${30 + (70 * (i + 1)) / of}%` }} />)}</i>;
}

/** Who answers, with which model, and how long it thinks: three things, three buttons. */
function Pickers({ chat, agents }: { chat: Chat; agents: Agent[] }) {
    const { agent, efforts } = chat;
    const model = agent?.models.find((m) => m.id === chat.model);
    const modelName = model?.id ? model.name : t("Otomatik", "Auto");
    const auto = model?.effort && EFFORTS[model.effort]?.();
    const effortName = chat.effort ? EFFORTS[chat.effort]() : t("Otomatik", "Auto");
    return (
        <div className="ai-picks">
            <Popover button={(toggle, open) => (
                <button type="button" className="ai-pick" aria-expanded={open} disabled={chat.running} title={t(`Program: ${agent?.name ?? "seçilmedi"}`, `Tool: ${agent?.name ?? "none"}`)} onClick={toggle}>
                    {agent ? <AgentLogo id={agent.id} /> : <span>{t("Program seç", "Choose a tool")}</span>}<ChevronDown size={12} />
                </button>
            )}>
                {(close) => <Agents chat={chat} agents={agents} onDone={close} />}
            </Popover>
            {agent?.signedIn && agent.models.length > 1 && <Popover button={(toggle, open) => (
                <button type="button" className="ai-pick" aria-expanded={open} disabled={chat.running} title={t(`Model: ${modelName}`, `Model: ${modelName}`)} onClick={toggle}><span>{modelName}</span><ChevronDown size={12} /></button>
            )}>
                {(close) => <Menu label="Model" value={chat.model} onClose={close} onPick={(id) => { chat.chooseModel(id); close(); }}
                    options={agent.models.map((m) => ({ value: m.id, label: m.id ? m.name : t("Otomatik", "Auto"), about: m.id ? t("", m.about ?? "") : t(`${agent.name} seçsin`, `Let ${agent.name} decide`), icon: m.id ? <ModelLogo agent={agent.id} model={m.id} /> : <AgentLogo id={agent.id} /> }))} />}
            </Popover>}
            {efforts.length > 0 && <Popover button={(toggle, open) => (
                <button type="button" className="ai-pick" aria-expanded={open} disabled={chat.running} title={t(`Düşünme: ${effortName}`, `Effort: ${effortName}`)} onClick={toggle}><Bars of={efforts.length} at={efforts.indexOf(chat.effort || model?.effort || "")} /><span>{effortName}</span><ChevronDown size={12} /></button>
            )}>
                {(close) => <>
                    <p className="muted">{t("Çok düşünmek daha iyi kurgu demektir, ama daha uzun sürer ve kullanım hakkından daha çok harcar.", "Higher effort usually means better edits, but it's slower and uses more of your plan.")}</p>
                    <Menu label={t("Düşünme", "Effort")} value={chat.effort} onClose={close} onPick={(id) => { chat.chooseEffort(id); close(); }}
                        options={[{ value: "", label: t("Otomatik", "Auto"), about: auto, icon: <Bars of={efforts.length} at={efforts.indexOf(model?.effort ?? "")} /> }, ...efforts.map((id, i) => ({ value: id, label: EFFORTS[id](), icon: <Bars of={efforts.length} at={i} /> }))]} />
                </>}
            </Popover>}
        </div>
    );
}

function Agents({ chat, agents, onDone }: { chat: Chat; agents: Agent[]; onDone?: () => void }) {
    return (
        <div className="ai-agents">
            <ul>
                {agents.map((a) => {
                    const about = !a.installed ? t("Kurulu değil", "Not installed") : !a.signedIn ? t("Oturum açılmamış", "Not signed in") : `${a.account === "key" ? t("API anahtarınla", "With your API key") : t("Hesabınla", "With your account")}${a.video ? t(", video izleyebilir", ", can watch video") : ""}`;
                    return (
                        <li key={a.id}>
                            <button type="button" aria-current={a.id === chat.agentId || undefined} disabled={!a.signedIn || chat.running} onClick={() => { chat.choose(a.id); onDone?.(); }}>
                                <AgentLogo id={a.id} size={22} /><span>{a.name}<small>{about}</small></span>
                            </button>
                            {!a.installed ? <button type="button" className="btn" onClick={() => invoke("ai:install-page", { agent: a.id })}>{t("Nasıl kurulur", "How to install it")}</button>
                                : !a.signedIn && <button type="button" className="btn" onClick={() => invoke("ai:sign-in", { agent: a.id })}>{t("Oturum aç", "Sign in")}</button>}
                        </li>
                    );
                })}
            </ul>
            <p className="muted">{t("Swoop bu programların komut satırı sürümünü (CLI) arka planda çalıştırır. Oturumu programın kendisi açar; Swoop şifreni ya da anahtarını görmez.", "Swoop runs these command-line tools (CLIs) in the background. You sign in with the tool itself, so Swoop never sees your password or API key.")}</p>
            <button type="button" className="link" onClick={() => void chat.refresh()}><RefreshCw size={13} /> {t("Yeniden kontrol et", "Check again")}</button>
        </div>
    );
}

function Entry({ chat, message: m, live }: { chat: Chat; message: Message; live: boolean }) {
    if (m.from === "user") return <p className="ai-user">{m.text}</p>;
    return (
        <div className="ai-answer">
            {m.agent && <p className="ai-by">{m.by && <AgentLogo id={m.by} size={16} />}{m.agent}</p>}
            {live ? <Working chat={chat} message={m} /> : m.steps && <Steps steps={m.steps} seconds={m.seconds} />}
            {m.text && <Prose text={m.text} />}
            {m.error && <p className="ai-error" role="alert">{m.error}</p>}
            {m.result && <ResultCard chat={chat} message={m} result={m.result} />}
            {m.undone && <p className="muted">{t("Bu düzenleme geri alındı.", "Edit undone.")}</p>}
        </div>
    );
}

const clock = (s: number) => (s < 60 ? t(`${s} sn`, `${s} s`) : t(`${Math.floor(s / 60)} dk ${s % 60} sn`, `${Math.floor(s / 60)} min ${s % 60} s`));

/** One line that says what happens now, so a long job does not fill the chat. */
function Working({ chat, message: m }: { chat: Chat; message: Message }) {
    const [, tick] = useState(0);
    useEffect(() => {
        const timer = setInterval(() => tick((n) => n + 1), 1000);
        return () => clearInterval(timer);
    }, []);
    const now = chat.waiting ? t(`${m.agent} sunucusuna ulaşmaya çalışıyor`, `${m.agent} is trying to connect`) : chat.doing || (m.steps ? t("Düşünüyor", "Thinking") : t(`${m.agent} başlıyor`, `${m.agent} is starting`));
    return <p className="ai-now"><i aria-hidden="true" /><span role="status">{now}</span><small>{clock(Math.round((Date.now() - (m.started ?? Date.now())) / 1000))}</small></p>;
}

function Steps({ steps, seconds }: { steps: string[]; seconds?: number }) {
    const count = new Map<string, number>();
    for (const s of steps) count.set(s, (count.get(s) ?? 0) + 1);
    return (
        <details className="ai-steps">
            <summary><ChevronRight size={14} />{t(`${steps.length} adım`, `${steps.length} ${steps.length === 1 ? "step" : "steps"}`)}{seconds ? `, ${clock(seconds)}` : ""}</summary>
            <ul>{[...count].map(([s, n]) => <li key={s}>{s}{n > 1 && <small> {t(`${n} kez`, `${n} times`)}</small>}</li>)}</ul>
        </details>
    );
}

/** The recording as a strip: what stayed is solid, what plays fast is striped, what was cut is a gap. */
function ResultCard({ chat, message, result: r }: { chat: Chat; message: Message; result: Result }) {
    const number = (v: number) => v.toFixed(1).replace(".", t(",", "."));
    const shorter = r.before - r.after > 0.15;
    const canRevert = chat.canRevert(message);
    return (
        <section className="ai-result">
            <p className="ai-length">
                {shorter ? <><del>{number(r.before)}</del> <b>{number(r.after)}</b> {t("saniye", "seconds")}</> : <><b>{number(r.after)}</b> {t("saniye", "seconds")}</>}
            </p>
            <button className="ai-strip" title={t("Kalan ve kesilen yerler. Tıkladığın yer önizlemede açılır.", "What was kept and what was cut. Click to jump to that moment.")}
                onClick={(e) => { const box = e.currentTarget.getBoundingClientRect(); chat.show(((e.clientX - box.left) / box.width) * r.duration); }}>
                {r.clips.map((c, i) => <i key={i} data-fast={(c.speed ?? 1) > 1 || undefined} style={{ left: `${(c.start / r.duration) * 100}%`, width: `${((c.end - c.start) / r.duration) * 100}%` }} />)}
            </button>
            {r.changes.length > 0 && <p className="ai-changes">{r.changes.join(", ")}</p>}
            <div className="row">
                <button className="btn" onClick={() => chat.playAll()}><Play size={14} />{t("Baştan izle", "Play video")}</button>
                {canRevert && <button className="btn" onClick={() => chat.revert(message)}><Undo2 size={14} />{t("Geri al", "Undo")}</button>}
            </div>
        </section>
    );
}

/** The little formatting that answers use: paragraphs, lists, bold and code. */
function Prose({ text }: { text: string }) {
    const inline = (line: string) => line.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, i) => (part.startsWith("**") ? <b key={i}>{part.slice(2, -2)}</b> : part.startsWith("`") && part.length > 2 ? <code key={i}>{part.slice(1, -1)}</code> : <Fragment key={i}>{part}</Fragment>));
    return <>{text.split(/\n{2,}/).filter((p) => p.trim()).map((p, i) => <p key={i}>{p.trim().split("\n").map((line, j) => <Fragment key={j}>{j > 0 && <br />}{inline(line.replace(/^#+ /, "").replace(/^\s*[-*] /, "• "))}</Fragment>)}</p>)}</>;
}
