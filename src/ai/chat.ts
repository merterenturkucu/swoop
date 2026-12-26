import { lineSources } from "../project/layers";
import { packed, type Source } from "../project/sources";
import { invoke, on } from "../api";
import type { Selection } from "../editor/actions";
import type { Player } from "../editor/Player";
import type { Project, ProjectStore } from "../project/store";
import { layout, totalDuration } from "../project/timeline";
import { t } from "../ui/i18n";
import { missed, newestFirst, newSession, readChats, titleOf, writeChats, type Session } from "./sessions";
import { Toolbox, type ToolResult } from "./tools";

/** A model as its program names it. "" is the choice of the program itself. */
export interface Model {
    id: string;
    name: string;
    about?: string;
    /** How hard it can think, from least to most. */
    efforts?: string[];
    effort?: string;
}

export interface Agent {
    id: string;
    name: string;
    installed: boolean;
    signedIn: boolean;
    account?: "key" | "plan";
    video: boolean;
    models: Model[];
}

export interface Message {
    id: number;
    from: "user" | "ai";
    text: string;
    /** What the AI did on the way, in the user's words. */
    steps?: string[];
    started?: number;
    seconds?: number;
    result?: Result;
    undone?: boolean;
    agent?: string;
    /** The program, for its logo. */
    by?: string;
    error?: string;
}

/** What one answer did to the video, small enough to be saved with the chat. */
export interface Result {
    duration: number;
    before: number;
    after: number;
    clips: Array<{ start: number; end: number; speed?: number }>;
    changes: string[];
}

/** Times in a result are packed: the empty stretches between videos are left out of the strip. */
function resultOf(before: Project, after: Project, sources: Source[]): Result | undefined {
    if (before === after) return undefined;
    const strip = packed(lineSources(after, sources));
    const duration = strip.length;
    const place = (c: { start: number; end: number; speed?: number }) => ({ start: strip.to(c.start), end: strip.to(c.end), speed: c.speed });
    const length = (p: Project) => totalDuration(layout(p.clips));
    const added = (a: Array<{ id: string }>, b: Array<{ id: string }>) => b.filter((x) => !a.some((y) => y.id === x.id)).length;
    const count = (p: Project) => {
        const inOrder = p.clips.map(place).sort((a, b) => a.start - b.start);
        return {
            cuts: inOrder.filter((c, i) => c.start - (inOrder[i - 1]?.end ?? 0) > 0.1).length + (duration - inOrder[inOrder.length - 1].end > 0.1 ? 1 : 0),
            fast: p.clips.filter((c) => (c.speed ?? 1) > 1).length,
            moves: p.clips.filter((c, i) => (c.transitionIn ?? p.clips[i - 1]?.transitionOut ?? { type: "none" }).type !== "none").length,
        };
    };
    const [a, b] = [count(before), count(after)];
    const zooms = added(before.zoomBlocks, after.zoomBlocks);
    const layers = added(before.callouts, after.callouts);
    const look = (Object.keys(after.settings) as Array<keyof Project["settings"]>).filter((k) => before.settings[k] !== after.settings[k]).length;
    return {
        duration, before: length(before), after: length(after), clips: after.clips.map(place),
        changes: [
            b.cuts !== a.cuts && b.cuts > 0 && t(`${b.cuts} yer kesildi`, `${b.cuts} ${b.cuts === 1 ? "part" : "parts"} cut`),
            b.fast !== a.fast && b.fast > 0 && t(`${b.fast} yer hızlandı`, `${b.fast} ${b.fast === 1 ? "part" : "parts"} sped up`),
            zooms > 0 && t(`${zooms} zoom`, `${zooms} ${zooms === 1 ? "zoom" : "zooms"}`),
            b.moves > a.moves && t(`${b.moves} geçiş`, `${b.moves} ${b.moves === 1 ? "transition" : "transitions"}`),
            layers > 0 && t(`${layers} yazı ya da katman`, `${layers} ${layers === 1 ? "layer" : "layers"}`),
            added(before.effects ?? [], after.effects ?? []) > 0 && ((n) => t(`${n} efekt`, `${n} ${n === 1 ? "effect" : "effects"}`))(added(before.effects ?? [], after.effects ?? [])),
            after.music && after.music !== before.music && t("müzik", "music"),
            look > 0 && t("görünüm değişti", "updated look"),
        ].filter((x): x is string => !!x),
    };
}

type AiEvent = { turn: number; conversation?: string; guide?: string; text?: string; block?: boolean; waiting?: boolean; done?: boolean; error?: string };
type Ask = { id: number } & ({ kind: "list"; video: boolean } | { kind: "call"; name: string; args: Record<string, unknown> });

function stepName(name: string, args: Record<string, unknown>): string {
    switch (name) {
        case "watch": return t("Videoyu izledi", "Watched the video");
        case "video_file": return t("Videonun kendisini açtı", "Opened the video file");
        case "look": return args.view === "result" ? t("Sonucu kontrol etti", "Checked the result") : t("Kareye yakından baktı", "Took a closer look");
        case "edit": return args.plan === true ? t("Düzenlemeyi denedi", "Tested an edit") : t("Videoyu düzenledi", "Edited the video");
        case "undo": return t("Son değişikliğini geri aldı", "Undid an edit");
        default: return t("Projeyi inceledi", "Checked the project");
    }
}

function doingName(name: string, args: Record<string, unknown>): string {
    switch (name) {
        case "watch": case "video_file": return t("Videoyu izliyor", "Watching the video");
        case "look": return args.view === "result" ? t("Sonucu kontrol ediyor", "Checking the result") : t("Kareye yakından bakıyor", "Taking a closer look");
        case "edit": return args.plan === true ? t("Düzenlemeyi deniyor", "Testing an edit") : t("Videoyu düzenliyor", "Editing the video");
        case "undo": return t("Son değişikliğini geri alıyor", "Undoing an edit");
        default: return t("Projeyi inceliyor", "Checking the project");
    }
}

/** What the programs say when they do not know a conversation any more. */
const LOST = /(session|conversation|thread|rollout).{0,60}(not found|no longer|does not exist)|no (conversation|session|rollout)/i;

/** The chats about one recording. Lives as long as the editor, whichever panel is open. */
export class Chat {
    readonly tools: Toolbox;
    sessions: Session[] = [newSession()];
    session = this.sessions[0];
    agents: Agent[] | null = null;
    agentId = localStorage.getItem("swoop_ai") ?? "";
    running = false;
    waiting = false;
    /** The tool that runs at this moment, in words. */
    doing = "";
    /** Unsent text, kept while another panel is open. */
    draft = "";
    version = 0;

    private turn = Date.now();
    private retried = false;
    private question = "";
    private results = new Map<number, { before: Project; after: Project }>();
    /** The project as the last answer left it; unknown after another chat was opened. */
    private seen?: Project;
    private listeners = new Set<() => void>();
    private cleanUp: Array<() => void> = [];

    constructor(private store: ProjectStore, private player: Player, private videoPath: string) {
        this.tools = new Toolbox(store, player, videoPath);
        this.cleanUp.push(
            on<Ask>("ai:ask", async (ask) => {
                const value = ask.kind === "list" ? this.tools.list(ask.video) : await this.use(ask.name, ask.args);
                await invoke("ai:answer", { id: ask.id, value });
            }),
            on<AiEvent>("ai:event", (e) => this.hear(e)),
        );
        invoke<unknown>("ai:load-chat", { videoPath }).then((saved) => {
            const { sessions, current } = readChats(saved);
            if (sessions.length === 0) return;
            const used = this.messages.length > 0;
            this.sessions = used ? [...sessions, this.session] : sessions;
            if (!used) this.session = sessions.find((x) => x.id === current)!;
            this.changed();
        });
    }

    subscribe = (fn: () => void) => {
        this.listeners.add(fn);
        return () => {
            this.listeners.delete(fn);
        };
    };
    getVersion = () => this.version;

    private changed() {
        this.version++;
        for (const fn of this.listeners) fn();
    }

    get messages() {
        return this.session.messages;
    }
    /** Every chat that has begun, the latest first. */
    get history() {
        return newestFirst(this.sessions.filter((s) => s.messages.length > 0));
    }
    get agent() {
        return this.agents?.find((a) => a.id === this.agentId);
    }
    get model() {
        const id = localStorage.getItem(`swoop_ai_model_${this.agentId}`) ?? "";
        return this.agent?.models.some((m) => m.id === id) ? id : "";
    }
    /** What the chosen model offers, and what is chosen: "" leaves it to the program. */
    get efforts() {
        return this.agent?.models.find((m) => m.id === this.model)?.efforts ?? [];
    }
    get effort() {
        const effort = localStorage.getItem(`swoop_ai_effort_${this.agentId}`) ?? "";
        return this.efforts.includes(effort) ? effort : "";
    }

    async refresh() {
        const agents = await invoke<Agent[]>("ai:agents");
        this.agents = agents;
        if (!agents.some((a) => a.id === this.agentId && a.installed)) this.agentId = (agents.find((a) => a.signedIn) ?? agents.find((a) => a.installed))?.id ?? "";
        this.changed();
    }

    choose(agent: string) {
        this.agentId = agent;
        localStorage.setItem("swoop_ai", agent);
        this.changed();
    }
    chooseModel(model: string) {
        localStorage.setItem(`swoop_ai_model_${this.agentId}`, model);
        this.changed();
    }
    chooseEffort(effort: string) {
        localStorage.setItem(`swoop_ai_effort_${this.agentId}`, effort);
        this.changed();
    }
    select(selection: Selection) {
        this.tools.selection = selection;
    }
    write(text: string) {
        this.draft = text;
        this.changed();
    }

    private get last(): Message | undefined {
        return this.messages[this.messages.length - 1];
    }

    private async use(name: string, args: Record<string, unknown>): Promise<ToolResult> {
        const mine = this.running;
        if (mine) {
            this.doing = doingName(name, args ?? {});
            this.waiting = false;
            this.changed();
        }
        const answer = await this.tools.call(name, args);
        this.doing = "";
        if (this.running && this.last && !answer.error) {
            const step = stepName(name, args ?? {});
            const steps = this.last.steps ?? [];
            if (steps[steps.length - 1] !== step) this.last.steps = [...steps, step];
            this.waiting = false;
            this.changed();
        }
        return answer;
    }

    async send(text: string) {
        if (this.running || !text.trim() || !this.agent) return;
        const agent = this.agentId;
        const { session } = this;
        this.turn++;
        this.tools.tag = `ai:${this.turn}`;
        const id = this.turn;
        this.question = text.trim();
        this.retried = false;
        const message = this.ask(agent);
        if (!session.title) session.title = titleOf(text);
        session.updated = Date.now();
        session.messages = [...session.messages, { id: -id, from: "user", text: text.trim() }, { id, from: "ai", text: "", agent: this.agent.name, by: agent, started: Date.now() }];
        this.tools.before = this.store.get();
        this.results.set(id, { before: this.store.get(), after: this.store.get() });
        this.running = true;
        this.waiting = false;
        this.draft = "";
        this.changed();
        this.save();
        await this.post(agent, message);
    }

    /** The message as the program gets it: where the user is, what it has not heard yet, and the question. */
    private ask(agent: string): string {
        const earlier = missed(this.session, agent);
        const edited = this.messages.length > 0 && (earlier || this.store.get() !== this.seen) ? " The video may have changed since your last answer; call \"project\"." : "";
        return [`[Swoop: ${this.tools.context()}${edited}]`, earlier && `[Said earlier in this chat, without you:\n${earlier}]`, this.question].filter(Boolean).join("\n\n");
    }

    private post(agent: string, text: string) {
        const { conversations, guides } = this.session;
        return invoke("ai:send", { turn: this.turn, agent, model: this.model, effort: this.effort, conversation: conversations[agent], briefed: guides[agent], text })
            .catch((e) => this.end(e instanceof Error ? e.message : String(e)));
    }

    stop() {
        if (!this.running) return;
        void invoke("ai:stop");
        this.tools.cancel();
        this.end(t("Durduruldu.", "Stopped."));
    }

    /** Starts an empty chat. The one before stays in the history. */
    begin() {
        this.stop();
        if (this.messages.length === 0) return;
        this.session = newSession();
        this.sessions = [...this.sessions.filter((s) => s.messages.length > 0), this.session];
        this.save();
        this.changed();
    }
    open(id: string) {
        const session = this.sessions.find((s) => s.id === id);
        if (!session || session === this.session || this.running) return;
        this.session = session;
        this.seen = undefined;
        this.save();
        this.changed();
    }
    forget(id: string) {
        if (this.running && this.session.id === id) return;
        this.sessions = this.sessions.filter((s) => s.id !== id);
        if (this.session.id === id) {
            this.session = newSession();
            this.sessions.push(this.session);
        }
        this.save();
        this.changed();
    }

    private hear(e: AiEvent) {
        if (!this.running || e.turn !== this.turn || !this.last) return;
        const { session, agentId } = this;
        if (e.conversation) {
            session.conversations[agentId] = e.conversation;
            if (e.guide) session.guides[agentId] = e.guide;
        }
        if (e.waiting) this.waiting = true;
        if (e.block && !e.text && this.last.text) this.last.text += "\n\n";
        if (e.text) {
            this.waiting = false;
            // A new paragraph for each time it speaks up again after working.
            this.last.text += (e.block && this.last.text ? "\n\n" : "") + e.text;
        }
        if (e.error && LOST.test(e.error) && !this.retried && !this.last.text && !this.last.steps) {
            // The program no longer has this conversation. It gets a new one, with what was said so far.
            this.retried = true;
            delete session.conversations[agentId];
            const [question, answer] = session.messages.splice(-2);
            const message = this.ask(agentId);
            session.messages.push(question, answer);
            void this.post(agentId, message);
            return;
        }
        if (e.done || e.error) return this.end(e.error);
        this.changed();
    }

    private end(error?: string) {
        const { last } = this;
        if (last) {
            last.text = last.text.trim();
            if (error) last.error = explain(error);
            const r = this.results.get(last.id)!;
            r.after = this.store.get();
            last.result = resultOf(r.before, r.after, this.player.sources);
            last.seconds = last.started && Math.round((Date.now() - last.started) / 1000);
        }
        const { session, agentId } = this;
        if (error && LOST.test(error)) delete session.conversations[agentId];
        else if (session.conversations[agentId]) session.known[agentId] = this.turn;
        session.updated = Date.now();
        this.seen = this.store.get();
        this.running = false;
        this.waiting = false;
        // Edits from outside after this are a step of their own.
        this.tools.tag = "";
        this.tools.before = undefined;
        this.doing = "";
        this.save();
        this.changed();
    }

    private save() {
        void invoke("ai:save-chat", { videoPath: this.videoPath, chat: writeChats(this.sessions, this.session.id) }).catch(() => {});
    }

    /** Only while nothing has changed since, so that no later work is lost. */
    canRevert(message: Message) {
        const r = this.results.get(message.id);
        return !this.running && r !== undefined && r.before !== r.after && this.store.get() === r.after;
    }
    revert(message: Message) {
        if (!this.canRevert(message)) return;
        this.store.edit(this.results.get(message.id)!.before);
        this.results.delete(message.id);
        message.result = undefined;
        message.undone = true;
        this.save();
        this.changed();
    }

    /** Shows the finished video from this second of the recording, or from the next picture that is still in it. */
    /** `at` is a time of the strip in a result. */
    show(at: number) {
        const source = packed(lineSources(this.store.get(), this.player.sources)).from(at);
        const { segments } = this.player;
        const s = segments.find((g) => source >= g.clip.start && source < g.clip.end) ?? segments.find((g) => g.clip.start >= source) ?? segments[segments.length - 1];
        this.player.pause();
        this.player.seek(s.from + Math.max(0, source - s.clip.start) / s.speed);
    }
    playAll() {
        this.player.pause();
        this.player.seek(0);
        this.player.play();
    }

    destroy() {
        if (this.running) void invoke("ai:stop");
        for (const fn of this.cleanUp) fn();
        this.tools.destroy();
    }
}

function explain(error: string): string {
    if (/ECONNREFUSED|ENOTFOUND|unable to connect|connection (error|refused)|fetch failed|network/i.test(error)) return t("Yapay zekâ sunucusuna ulaşılamadı. İnternetini ya da programın kendi bağlantı ayarını kontrol et.", "Couldn't reach the AI server. Check your internet connection or the tool's network settings.");
    if (/log ?in|sign ?in|authenticat|unauthorized|401/i.test(error)) return t("Oturum açman gerekiyor.", "You need to sign in.");
    if (/usage limit|rate limit|quota|429/i.test(error)) return `${t("Hesabının kullanım sınırına ulaşıldı.", "You've reached your account's usage limit.")} ${error.slice(0, 200)}`;
    if (error === "not-installed") return t("Bu program artık kurulu değil.", "This tool is no longer installed.");
    return error.slice(0, 400);
}
