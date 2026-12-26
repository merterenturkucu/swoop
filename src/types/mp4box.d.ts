declare module "mp4box" {
    export interface MP4MediaTrack {
        id: number;
        created: Date;
        modified: Date;
        movie_duration: number;
        movie_timescale: number;
        layer: number;
        alternate_group: number;
        volume: number;
        track_width: number;
        track_height: number;
        timescale: number;
        duration: number;
        bitrate: number;
        codec: string;
        language: string;
        nb_samples: number;
    }

    export interface MP4VideoTrack extends MP4MediaTrack {
        video: {
            width: number;
            height: number;
        };
    }

    export interface MP4Info {
        duration: number;
        timescale: number;
        isFragmented: boolean;
        isProgressive: boolean;
        hasMoov: boolean;
        tracks: MP4MediaTrack[];
        videoTracks: MP4VideoTrack[];
        audioTracks: MP4MediaTrack[];
    }

    export interface MP4Sample {
        track_id: number;
        description: any;
        is_rap: boolean;
        is_sync: boolean;
        dts: number;
        pts: number;
        duration: number;
        cts: number;
        size: number;
        data: Uint8Array;
    }

    export interface MP4File {
        onReady?: (info: MP4Info) => void;
        onError?: (err: string) => void;
        onSamples?: (id: number, user: any, samples: MP4Sample[]) => void;
        appendBuffer(buffer: ArrayBuffer & { fileStart?: number }): number;
        start(): void;
        stop(): void;
        flush(): void;
        setExtractionOptions(id: number, user?: any, options?: { nbSamples?: number; rapAlignment?: boolean }): void;
    }

    export function createFile(): MP4File;
}
