import { useSyncExternalStore } from "react";

export type Language = "tr" | "en";

const KEY = "swoop_lang";
const chosen = globalThis.localStorage?.getItem(KEY);
/** What the user chose, otherwise the language of Windows: Turkish there, English everywhere else. */
let language: Language = chosen === "tr" || chosen === "en" ? chosen : globalThis.navigator?.language?.startsWith("tr") ? "tr" : "en";
const listeners = new Set<() => void>();

export function setLanguage(next: Language) {
    language = next;
    localStorage.setItem(KEY, next);
    document.documentElement.lang = next;
    for (const fn of listeners) fn();
}

export type T = (tr: string, en: string) => string;
export const t: T = (tr, en) => (language === "tr" ? tr : en);

const subscribe = (fn: () => void) => {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
};

/** Re-renders the component when the language changes. */
export const useLanguage = () => useSyncExternalStore(subscribe, () => language);
