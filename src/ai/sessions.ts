import type { Message } from "./chat";

/** One chat about a recording. A recording can have many. */
export interface Session {
    id: string;
    title: string;
    updated: number;
    messages: Message[];
    /** The conversation each program has of this chat, by which it remembers everything said in it. */
    conversations: Record<string, string>;
    /** The last answer each program knows of. Another one may have spoken since. */
    known: Record<string, number>;
    /** The version of the guide each conversation was last given. */
    guides: Record<string, string>;
}

export interface SavedChats {
    version: 2;
    current: string;
    sessions: Session[];
}

const KEPT = 40;
let last = 0;

export function newSession(): Session {
    last = Math.max(last + 1, Date.now());
    return { id: `chat-${last}`, title: "", updated: last, messages: [], conversations: {}, known: {}, guides: {} };
}

export function titleOf(text: string): string {
    const line = text.trim().split("\n")[0].replace(/\s+/g, " ");
    return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
}

/** Reads what was saved, also from the time when a recording had a single chat. */
export function readChats(raw: unknown): SavedChats {
    const saved = (raw ?? {}) as Partial<SavedChats> & { messages?: Message[]; conversations?: Record<string, string>; guide?: string };
    let sessions: Session[] = [];
    if (Array.isArray(saved.sessions)) sessions = saved.sessions.filter((s) => s?.id && Array.isArray(s.messages)).map((s) => ({ ...newSession(), ...s }));
    else if (saved.messages?.length) {
        const conversations = saved.conversations ?? {};
        const end = Math.abs(saved.messages[saved.messages.length - 1].id);
        const all = <V,>(value: V) => Object.fromEntries(Object.keys(conversations).map((agent) => [agent, value]));
        const first = saved.messages.find((m) => m.from === "user");
        sessions = [{ ...newSession(), title: titleOf(first?.text ?? ""), updated: end, messages: saved.messages, conversations, known: all(end), guides: saved.guide ? all(saved.guide) : {} }];
    }
    if (!sessions.some((s) => s.id === saved.current)) return { version: 2, current: newestFirst(sessions)[0]?.id ?? "", sessions };
    return { version: 2, current: saved.current!, sessions };
}

export const newestFirst = (sessions: Session[]) => [...sessions].sort((a, b) => b.updated - a.updated);

export function writeChats(sessions: Session[], current: string): SavedChats {
    return { version: 2, current, sessions: newestFirst(sessions.filter((s) => s.messages.length > 0)).slice(0, KEPT).map((s) => ({ ...s, messages: s.messages.slice(-100) })) };
}

/** What was said in this chat without the program that is asked now: all of it when it is new here. */
export function missed(session: Session, agent: string): string {
    const since = session.conversations[agent] ? session.known[agent] ?? 0 : 0;
    return session.messages
        .filter((m) => Math.abs(m.id) > since && m.text)
        .slice(-12)
        .map((m) => `${m.from === "user" ? "User" : "Editor"}: ${m.text.slice(0, 2000)}`)
        .join("\n");
}
