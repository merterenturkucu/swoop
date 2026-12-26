import type { ImportedVideo, RecordingMetadata } from "./types/editor";
import type { Project } from "./project/store";

declare global {
    interface Window {
        swoop: {
            invoke<T = void>(channel: string, args?: unknown): Promise<T>;
            on<T>(channel: string, callback: (payload: T) => void): () => void;
        };
    }
}

export interface PickedFile { url: string; path: string; name: string }
export interface MediaFile extends PickedFile { kind: "image" | "music" }

export type Source =
    | { type: "display"; displayId?: number }
    | { type: "area"; displayId: number; rect: { x: number; y: number; width: number; height: number } }
    | { type: "window"; hwnd: number; title: string };

export interface RecordingStatus {
    state: "idle" | "countdown" | "recording" | "saving";
    goAt?: number;
    seconds?: number;
    level?: number;
    audioFailed?: string[];
    error?: string;
}

export interface Devices {
    mics: Array<{ id: string; name: string; default: boolean }>;
    displays: Array<{ id: number; label: string; width: number; height: number; hz: number }>;
}

export interface OpenWindow {
    hwnd: number;
    title: string;
    thumbnail: string | null;
    icon: string | null;
}

export type SavedProject = Partial<Omit<Project, "settings">> & { settings?: Partial<Project["settings"]>; updatedBy?: string };

export interface Session {
    videoPath: string;
    videoUrl: string;
    name: string;
    metadata: RecordingMetadata | null;
    project: SavedProject | null;
    imports: { found: Array<ImportedVideo & { metadata: RecordingMetadata | null }>; missing: string[] };
}

export interface Imported { path: string; url: string; name: string; hasAudio: boolean; metadata: RecordingMetadata | null }

export const invoke = <T = void,>(channel: string, args?: unknown) => window.swoop.invoke<T>(channel, args);
export const on = <T,>(channel: string, callback: (payload: T) => void) => window.swoop.on<T>(channel, callback);
