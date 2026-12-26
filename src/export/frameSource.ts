import * as MP4Box from "mp4box";

interface Sample {
    offset: number;
    size: number;
    cts: number;
    dts: number;
    duration: number;
    is_sync: boolean;
}

const CHUNK = 8 * 1024 * 1024;

async function readRange(url: string, start: number, end: number): Promise<ArrayBuffer> {
    const res = await fetch(url, { headers: { Range: `bytes=${start}-${end - 1}` } });
    if (!res.ok) throw new Error(`Could not read the recording (${res.status})`);
    return res.arrayBuffer();
}

/** Reads only the index; picture data is fetched while decoding, so long recordings do not fill memory. */
async function readIndex(url: string) {
    const head = await fetch(url, { headers: { Range: "bytes=0-0" } });
    const size = Number(head.headers.get("Content-Range")?.split("/")[1]);
    if (!size) throw new Error("Could not read the recording");
    const file = MP4Box.createFile() as any;
    let info: any = null;
    let failure = "";
    file.onReady = (i: any) => { info = i; };
    file.onError = (e: string) => { failure = e; };
    for (let at = 0; at < size && !info && !failure; ) {
        const buf = (await readRange(url, at, Math.min(size, at + CHUNK))) as ArrayBuffer & { fileStart: number };
        buf.fileStart = at;
        const next = file.appendBuffer(buf);
        at = next > at ? next : at + CHUNK;
    }
    const track = info?.videoTracks?.[0];
    if (!track) throw new Error(failure || "The recording has no video track");
    const trak = file.getTrackById(track.id);
    let description: Uint8Array | undefined;
    for (const entry of trak.mdia.minf.stbl.stsd.entries) {
        const box = entry.avcC ?? entry.hvcC ?? entry.vpcC ?? entry.av1C;
        if (!box) continue;
        const stream = new (MP4Box as any).DataStream(undefined, 0, (MP4Box as any).DataStream.BIG_ENDIAN);
        box.write(stream);
        description = new Uint8Array(stream.buffer, 8, stream.getPosition() - 8);
        break;
    }
    const config: VideoDecoderConfig = { codec: track.codec, codedWidth: track.video.width, codedHeight: track.video.height, description };
    const samples = file.getTrackSamplesInfo(track.id) as Sample[];
    // Trimmed files keep the pictures before their start and say in an edit list where the video begins; the players honour it.
    const edits = (trak.edts?.elst?.entries ?? []) as Array<{ segment_duration: number; media_time: number }>;
    const from = edits.find((e) => e.media_time >= 0)?.media_time ?? samples.reduce((m, s) => Math.min(m, s.cts), Infinity);
    const wait = edits[0]?.media_time === -1 ? (edits[0].segment_duration / info.timescale) * track.timescale : 0;
    return { config, timescale: track.timescale as number, samples, epoch: from - wait };
}

/**
 * Decoded pictures of a recording. `at(t)` returns the picture shown at second t; calls inside one
 * clip must not go backwards, `seek` starts a new clip anywhere.
 */
export class FrameSource {
    static async open(url: string) {
        return new FrameSource(url, await readIndex(url));
    }

    /** Only the pictures that stand on their own, one a second in Swoop's recordings: a quick way through a long one. */
    static async openKeyframes(url: string) {
        const index = await readIndex(url);
        return new FrameSource(url, { ...index, samples: index.samples.filter((s) => s.is_sync) });
    }

    get pictures() {
        return this.index.samples.length;
    }

    readonly aspect: number;
    private decoder: VideoDecoder | null = null;
    private queue: VideoFrame[] = [];
    private current: VideoFrame | null = null;
    private next = 0;
    private flushing = false;
    private flushed = false;
    private error: Error | null = null;
    private wake: (() => void) | null = null;
    private cache: { start: number; data: Uint8Array } = { start: 0, data: new Uint8Array() };
    private epoch: number;

    private constructor(private url: string, private index: Awaited<ReturnType<typeof readIndex>>) {
        this.aspect = index.config.codedWidth! / index.config.codedHeight!;
        this.epoch = index.epoch;
    }

    private micros(sample: Sample) {
        return Math.round(((sample.cts - this.epoch) * 1e6) / this.index.timescale);
    }

    private reset() {
        for (const f of this.queue) f.close();
        this.queue = [];
        this.current?.close();
        this.current = null;
        this.flushing = false;
        this.flushed = false;
        if (this.decoder && this.decoder.state !== "closed") this.decoder.close();
        const decoder = new VideoDecoder({
            output: (f) => {
                if (this.decoder !== decoder) return f.close();
                this.queue.push(f);
                this.signal();
            },
            error: (e) => {
                this.error = e;
                this.signal();
            },
        });
        this.decoder = decoder;
        decoder.configure({ ...this.index.config, hardwareAcceleration: "prefer-hardware" });
        decoder.ondequeue = () => this.signal();
    }

    private signal() {
        this.wake?.();
        this.wake = null;
    }

    seek(time: number) {
        const limit = time * 1e6 + 1;
        const { samples } = this.index;
        // Nothing to do when the clip simply continues where the last one stopped.
        if (this.current && this.current.timestamp <= limit && limit - this.current.timestamp < 1e6) return;
        let key = 0;
        for (let i = 0; i < samples.length; i++) {
            if (samples[i].is_sync && this.micros(samples[i]) <= limit) key = i;
        }
        this.reset();
        this.next = key;
    }

    private async bytes(sample: Sample): Promise<Uint8Array> {
        const end = sample.offset + sample.size;
        if (sample.offset < this.cache.start || end > this.cache.start + this.cache.data.length) {
            const data = await readRange(this.url, sample.offset, Math.max(end, sample.offset + CHUNK));
            this.cache = { start: sample.offset, data: new Uint8Array(data) };
        }
        return this.cache.data.subarray(sample.offset - this.cache.start, end - this.cache.start);
    }

    async at(time: number): Promise<VideoFrame> {
        if (!this.decoder) this.seek(time);
        const limit = time * 1e6 + 1;
        const { samples } = this.index;
        for (;;) {
            if (this.error) throw this.error;
            while (this.queue.length > 0 && (!this.current || this.queue[0].timestamp <= limit)) {
                this.current?.close();
                this.current = this.queue.shift()!;
            }
            // A later picture is waiting, so `current` is the one on screen at this moment.
            if (this.current && (this.queue.length > 0 || this.flushed)) return this.current;

            if (this.next < samples.length && this.decoder!.decodeQueueSize < 12) {
                const s = samples[this.next++];
                this.decoder!.decode(new EncodedVideoChunk({
                    type: s.is_sync ? "key" : "delta",
                    timestamp: this.micros(s),
                    duration: Math.round((s.duration * 1e6) / this.index.timescale),
                    data: await this.bytes(s),
                }));
                continue;
            }
            if (this.flushed) throw new Error("The recording contains no readable picture");
            if (this.next >= samples.length && !this.flushing) {
                // Not awaited: hardware decoders own only a few pictures and finish flushing
                // only while we keep taking and closing them.
                this.flushing = true;
                const decoder = this.decoder!;
                decoder.flush().then(() => {
                    if (this.decoder !== decoder) return;
                    this.flushed = true;
                    this.signal();
                }, () => {}); // closed by a seek, or reported through the decoder's error callback
                continue;
            }
            await new Promise<void>((resolve) => { this.wake = resolve; });
        }
    }

    close() {
        for (const f of this.queue) f.close();
        this.queue = [];
        this.current?.close();
        this.current = null;
        const d = this.decoder;
        this.decoder = null;
        if (d && d.state !== "closed") d.close();
    }
}
