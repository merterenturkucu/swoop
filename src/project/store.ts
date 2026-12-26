import { useSyncExternalStore } from "react";
import type { Clip, EditorSettings, EffectBlock, ImportedVideo, KeystrokeEvent, Music, SaaSCallout, ZoomBlock } from "../types/editor";
import { DEFAULT_SETTINGS } from "./settings";

/** Everything that is saved, undone and exported. Block, callout and key times are in recording seconds. */
export interface Project {
    clips: Clip[];
    zoomBlocks: ZoomBlock[];
    callouts: SaaSCallout[];
    keystrokes: KeystrokeEvent[];
    settings: EditorSettings;
    /** Drawn in this order, one on top of the other. */
    effects?: EffectBlock[];
    music?: Music | null;
    /** Videos besides the recording. */
    media?: ImportedVideo[];
}

export const newId = (kind: string) => `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** Edits with the same tag within this time become one undo step (dragging, moving a slider). */
const MERGE_MS = 700;

export class ProjectStore {
    private current: Project = { clips: [], zoomBlocks: [], callouts: [], keystrokes: [], settings: DEFAULT_SETTINGS };
    private past: Project[] = [];
    private future: Project[] = [];
    private lastTag = "";
    private lastAt = 0;
    private listeners = new Set<() => void>();

    get = () => this.current;
    subscribe = (fn: () => void) => {
        this.listeners.add(fn);
        return () => {
            this.listeners.delete(fn);
        };
    };

    private publish(next: Project) {
        this.current = next;
        for (const fn of this.listeners) fn();
    }

    /** Replaces the project without an undo step. */
    load(project: Project) {
        this.past = [];
        this.future = [];
        this.lastTag = "";
        this.publish(project);
    }

    edit(patch: Partial<Project>, tag = "") {
        const now = performance.now();
        // All that an AI does in one turn is one step, however long it takes.
        const merge = tag !== "" && tag === this.lastTag && (tag.startsWith("ai:") || now - this.lastAt < MERGE_MS);
        if (!merge) this.past = [...this.past.slice(-99), this.current];
        this.future = [];
        this.lastTag = tag;
        this.lastAt = now;
        this.publish({ ...this.current, ...patch });
    }

    set(patch: Partial<EditorSettings>) {
        this.edit({ settings: { ...this.current.settings, ...patch } }, `settings:${Object.keys(patch).join()}`);
    }

    get canUndo() {
        return this.past.length > 0;
    }
    get canRedo() {
        return this.future.length > 0;
    }

    undo() {
        const prev = this.past.pop();
        if (!prev) return;
        this.future.push(this.current);
        this.lastTag = "";
        this.publish(prev);
    }

    redo() {
        const next = this.future.pop();
        if (!next) return;
        this.past.push(this.current);
        this.lastTag = "";
        this.publish(next);
    }
}

export const useProject = (store: ProjectStore) => useSyncExternalStore(store.subscribe, store.get);
