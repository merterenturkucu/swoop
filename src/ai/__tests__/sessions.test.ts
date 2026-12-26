import { describe, expect, it } from "vitest";
import type { Message } from "../chat";
import { missed, newSession, readChats, titleOf, writeChats } from "../sessions";

const say = (id: number, text: string): Message[] => [{ id: -id, from: "user", text }, { id, from: "ai", text: `did ${text}` }];

describe("chats of a recording", () => {
    it("keeps the single chat of older versions, with what each program remembers", () => {
        const { sessions, current } = readChats({ messages: say(5, "cut it"), conversations: { claude: "c1" }, guide: "g1" });
        expect(sessions).toHaveLength(1);
        expect(current).toBe(sessions[0].id);
        expect(sessions[0]).toMatchObject({ title: "cut it", conversations: { claude: "c1" }, known: { claude: 5 }, guides: { claude: "g1" } });
        expect(missed(sessions[0], "claude")).toBe("");
    });

    it("survives a missing or strange file", () => {
        for (const raw of [null, undefined, {}, { sessions: [{}] }]) expect(readChats(raw)).toEqual({ version: 2, current: "", sessions: [] });
    });

    it("comes back as it was saved, without empty chats", () => {
        const a = { ...newSession(), messages: say(1, "a"), updated: 1 };
        const b = { ...newSession(), messages: say(2, "b"), updated: 2 };
        const saved = writeChats([a, newSession(), b], a.id);
        expect(readChats(JSON.parse(JSON.stringify(saved)))).toEqual({ version: 2, current: a.id, sessions: [b, a] });
    });

    it("tells a program only what was said without it", () => {
        const s = { ...newSession(), messages: [...say(1, "one"), ...say(2, "two"), ...say(3, "three")], conversations: { claude: "c", codex: "x" }, known: { claude: 1, codex: 3 } };
        expect(missed(s, "claude")).toBe("User: two\nEditor: did two\nUser: three\nEditor: did three");
        expect(missed(s, "codex")).toBe("");
        expect(missed(s, "agy")).toContain("User: one");
    });

    it("makes a short title from the first line", () => {
        expect(titleOf("  Cut  it\nand more")).toBe("Cut it");
        expect(titleOf("x".repeat(90))).toHaveLength(60);
    });
});
