import { invoke, type MediaFile } from "../api";
import { autoZoom, type Selection } from "../editor/actions";
import type { Player } from "../editor/Player";
import type { Project, ProjectStore } from "../project/store";
import { layerSounds, layerSource, videoLayers } from "../project/layers";
import { sourceAt, sourceEnd } from "../project/sources";
import { layout, totalDuration } from "../project/timeline";
import { eventLog, pickMoments, readActivity, type Activity, type Span } from "./activity";
import { ANIMATIONS, applyOps, CLEAR, describe, EASES, LAYOUTS, OPS, outputTime, PROPERTIES, review, SHAPES, TEXT_TYPES, TRANSITIONS, ZOOM_MODES, type Op } from "./edit";
import { EFFECT_TYPES, EFFECTS } from "../render/effects";
import type { Source } from "../project/sources";
import { planTempo, type Trim } from "./tempo";
import { Eyes, type Cell, type Crop } from "./eyes";
import { describeRule, SETTING_RULES } from "./settingRules";

export interface ToolResult { text: string; images?: string[]; error?: boolean }

const num = (description: string) => ({ type: "number", description });
const str = (description: string, options?: readonly string[]) => ({ type: "string", description, ...(options && { enum: options }) });
const CROP = { type: "object", description: "Only this part of the picture, in percent. Use it to read small text.", properties: { x: num("left"), y: num("top"), width: num("width"), height: num("height") } };

/** Every time that goes in is in seconds of the recording. */
export const TOOLS = [
    {
        name: "project",
        description: "The current edit: clips, zooms, texts and shortcuts with their ids and times, what the user has selected, and warnings. Call it before you change anything.",
        inputSchema: { type: "object", properties: {} },
    },
    {
        name: "watch",
        description: "Watch the recording. Returns a log of everything that happened (clicks, typing, scrolling, picture changes, sound, pauses) and picture sheets of the moments that matter, in order, each with its time. The ring is the cursor: yellow, or red while clicking. Start here.",
        inputSchema: { type: "object", properties: { start: num("from this second"), end: num("to this second"), pictures: num("how many pictures, 1 to 36; 18 if left out") } },
    },
    {
        name: "look",
        description: "Look closely at chosen moments. view \"recording\" is the raw picture; view \"result\" is the finished video with zooms, texts and background, exactly as it will be exported. One time gives one large picture. start, end and count give a film strip, good for judging movement. crop enlarges a part. grid draws numbered percent lines, so you can read off x and y instead of guessing.",
        inputSchema: {
            type: "object",
            properties: {
                times: { type: "array", items: { type: "number" }, description: "up to 12 moments" },
                start: num("start of a film strip"), end: num("end of a film strip"), count: num("pictures in the film strip, 2 to 12"),
                view: str("which picture", ["recording", "result"]), crop: CROP, grid: { type: "boolean", description: "draw percent lines" },
            },
        },
    },
    {
        name: "edit",
        description: `Change the video. All operations are applied together, or none if one is wrong; the answer lists new ids and warnings. Set plan to true to only try it out.
Operations and their fields:
- tighten {start,end,speed}: cuts the wait before the first action, every pause and the tail, and speeds up slow typing and a wandering cursor. Never touches parts with sound, nor added footage without recorded input: cut that yourself. Leave the fields out for the whole recording; speed sets the typing speed, 1 to 8. The right first step for almost every edit.
- cut {start,end}: remove a part. restore {start,end}: bring a removed part back.
- speed {start,end,speed}: 0.25 to 8. Under 1 is slow motion.
- volume {start,end,volume}: 0 to 1, how loud the clips' own sound is there.
- layout {start,layout}: for the added video that second "start" lies in. fit shows its whole picture, fill covers the screen and crops its edges, frame puts it in the window of the recording.
- freeze {start,seconds}: hold the picture at start as a still, for example under a title.
- move {start,end,to}: play a part earlier or later, before the second "to" of the recording. A strong result shown first makes a hook.
- transition {start,transition,seconds}: at the cut nearest to start, or at the start or end of the video. Blends the two pictures on both sides of the cut.
- add_zoom {start,end,scale,scale_to,mode,x,y}: scale 1 to 4. With scale_to the camera keeps moving slowly from scale to scale_to during the whole block: a push-in, or a pull-out when it is smaller. auto follows the cursor calmly, follow sticks to it, y-scroll follows only up and down, fixed looks at x,y in percent of the recording.
- auto_zoom {}: throw away all zooms and make new ones from the clicks.
- add_text {type,start,end,title,subtitle,step,x,y,width,height,color,style,enter,enter_seconds,exit,exit_seconds}. type may also be title (large words without a box), image {file} and shape {shape}; both take width, height, rotation. title, headline, lower-third, badge, step-counter, terminal-card, image and shape stand at x,y (their center) in percent of the finished picture. highlight-box and privacy-blur cover x,y (top left corner), width, height in percent of the recording and stay on their spot while the camera zooms.
- add_text {type:"video",start,end,from,speed,volume,tied,flip,shape,x,y,width,height}: lay a video on the picture, such as a camera in the corner or a full-screen cutaway. from is the second its picture begins at and so says which of the videos it is: one at 30-45 is used from its beginning with from 30. width is percent of the finished picture; leave height out for its own proportions, or give it to crop (width and height 100 cover everything, with style radius 0 and shadow 0). shape ellipse makes it round: for a circle in a 16:9 video, height is 1.78 times width. It plays evenly on while the video below is cut or sped up; tied true cuts and speeds it up together with it, right for a camera that filmed at the same time as the recording. To use a clip of the main track this way, also cut it there.
- animate {id,property,time,value,ease}: a key frame for a text, image or shape. property is x, y, scale (1 is its size), rotation (degrees) or opacity (0 to 100); time is a second of the recording. A video on top can be animated too. Two keys of one property make it move between them; ease is how it leaves this key.
- add_effect {effect,start,end,strength,size,angle,speed,x,y,tilt_x,tilt_y,color,color2,fade_in,fade_out}: an effect over the whole picture for a while, under the texts. strength and size 0 to 100, fades in seconds of the finished video. Effects and what else each one takes:\n${EFFECT_TYPES.map((k) => `  ${k} {${[...EFFECTS[k].params.map((p) => ({ tiltX: "tilt_x", tiltY: "tilt_y" } as Record<string, string>)[p] ?? p), ...(EFFECTS[k].colors ? ["color"] : []), ...(EFFECTS[k].colors === 2 ? ["color2"] : [])].join(",")}}: ${EFFECTS[k].about}`).join("\n")}
- music {file,volume,offset,fade_in,fade_out,duck}: a music file that lies next to the recording ("project" lists them) under the whole video. volume 0 to 1, duck makes it quieter under speech.
- add_key {start,keys,seconds}: show a shortcut such as "Ctrl + K".
- update {id, ...only the fields to change}, remove {id}: a zoom, text, key or effect.
- clear {what}: zooms, texts, keys, cuts, transitions, animation, effects or music.
- settings {settings:{...}}: look of the whole video; names and limits come from the "settings" tool.
style may hold font, size (pixels of a 1080p picture), weight, italic, align, lineHeight, maxWidth, color, subColor, background, backgroundOpacity, borderColor, borderWidth, radius, padding, shadow, glow, opacity. Colors are "#rrggbb".`,
        inputSchema: {
            type: "object",
            properties: {
                plan: { type: "boolean", description: "only check, change nothing" },
                operations: {
                    type: "array",
                    items: {
                        type: "object",
                        properties: {
                            op: str("what to do", OPS), id: str("for update and remove"),
                            start: num("second of the recording"), end: num("second of the recording"), speed: num("playback speed; for add_effect 0 to 100, how fast it moves"), scale: num("zoom"), mode: str("camera", ZOOM_MODES),
                            x: num("percent from the left"), y: num("percent from the top"), width: num("percent"), height: num("percent"),
                            type: str("kind of text or layer", TEXT_TYPES), title: str("text"), subtitle: str("second line"), step: num("step number"), color: str("color #rrggbb"),
                            style: { type: "object", description: "only what differs from the default look" },
                            enter: str("how it appears", ANIMATIONS), enter_seconds: num("seconds"), exit: str("how it disappears", ANIMATIONS), exit_seconds: num("seconds"),
                            transition: str("transition", TRANSITIONS), seconds: num("length"), keys: str("shortcut"), what: str("for clear", CLEAR),
                            effect: str("for add_effect", EFFECT_TYPES), strength: num("0 to 100"), size: num("0 to 100"), angle: num("degrees, clockwise"), tilt_x: num("degrees, -45 to 45"), tilt_y: num("degrees, -45 to 45"), color2: str("second color #rrggbb"),
                            layout: str("for layout", LAYOUTS),
                            scale_to: num("zoom at the end of the block"), file: str("file name from \"project\""), shape: str("for type shape", SHAPES), rotation: num("degrees"),
                            property: str("for animate", PROPERTIES), time: num("second of the recording"), value: num("for animate"), ease: str("for animate", EASES), to: num("for move"),
                            volume: num("0 to 1, for music and volume"), offset: num("second of the music it starts at"), fade_in: num("seconds"), fade_out: num("seconds"), duck: { type: "boolean", description: "quieter under speech" },
                            from: num("for a video on top: the second it begins at"), tied: { type: "boolean", description: "for a video on top: cut and sped up with the video below" }, flip: { type: "boolean", description: "for a video on top: mirrored" },
                            settings: { type: "object", description: "for settings" },
                        },
                        required: ["op"],
                    },
                },
            },
            required: ["operations"],
        },
    },
    { name: "settings", description: "Every setting of the look, with its current value, limits and meaning.", inputSchema: { type: "object", properties: {} } },
    { name: "undo", description: "Take back your last edit.", inputSchema: { type: "object", properties: {} } },
];

const VIDEO_TOOL = {
    name: "video_file",
    description: "Path of a small copy of every video with its sound. Open it with your own file viewer to watch and hear it. The answer says which second of the recording each file begins at. The cursor is not in it; \"watch\" lists the clicks.",
    inputSchema: { type: "object", properties: {} },
};

type Args = Record<string, unknown>;

export class Toolbox {
    private eyes: Eyes;
    private activities = new Map<string, Activity>();
    private line: Promise<unknown> = Promise.resolve();
    /** What the AI changed, newest last, so it can take back its own work but never the user's. */
    private steps: Array<{ before: Project; after: Project }> = [];
    /** Edits with the same tag are one undo step for the user. */
    tag = "";
    private epoch = 0;
    selection: Selection = null;
    /** The project when the user sent the message that is being worked on. */
    before?: Project;

    constructor(private store: ProjectStore, private player: Player, private videoPath: string) {
        this.eyes = new Eyes(player.library, () => player.sources);
    }

    /** What the person did in one video, in seconds of its file. */
    private activityIn(s: Source): Activity {
        let a = this.activities.get(s.id);
        if (!a) this.activities.set(s.id, (a = readActivity(s.metadata, s.duration)));
        return a;
    }

    /** The same for all videos, on their common axis. */
    private get activity(): Activity {
        const all: Activity = { clicks: [], typing: [], scrolls: [], keys: [], idle: [], moves: [] };
        for (const s of this.player.sources) {
            const a = this.activityIn(s);
            const moved = <T extends Span>(items: T[]) => items.map((i) => ({ ...i, start: i.start + s.start, end: i.end + s.start }));
            const at = <T extends { t: number }>(items: T[]) => items.map((i) => ({ ...i, t: i.t + s.start }));
            all.clicks.push(...at(a.clicks));
            all.keys.push(...at(a.keys));
            for (const k of ["typing", "scrolls", "idle", "moves"] as const) all[k].push(...moved(a[k]));
        }
        return all;
    }

    list(video: boolean) {
        return video ? [...TOOLS, VIDEO_TOOL] : TOOLS;
    }

    /** One at a time: agents call tools in parallel, but there is one decoder and one project. */
    call(name: string, args: Args): Promise<ToolResult> {
        const { epoch } = this;
        const next = this.line.then(() => this.run(name, args ?? {}, epoch)).catch((e): ToolResult => ({ text: e instanceof Error ? e.message : String(e), error: true }));
        this.line = next;
        return next;
    }

    /** Calls that still wait must not change the video after the user has stopped the AI. */
    cancel() {
        this.epoch++;
    }

    destroy() {
        this.eyes.destroy();
    }

    /** Where the user is right now, in a sentence or two. */
    context(): string {
        const { player } = this;
        const s = this.selection;
        const clip = s?.kind === "clip" ? this.store.get().clips.find((c) => c.id === s.id) : undefined;
        const picked = clip ? `the clip ${clip.start.toFixed(2)}-${clip.end.toFixed(2)}` : s ? s.id : "";
        return `The playhead is at ${player.sourceTime.toFixed(2)} s of the recording (${player.time.toFixed(2)} s of the finished video).${picked ? ` The user has selected ${picked}.` : ""}`;
    }

    private hear() {
        return this.player.hear();
    }

    private files() {
        return invoke<MediaFile[]>("editor:files", { videoPath: this.videoPath }).catch((): MediaFile[] => []);
    }

    /** What drags in this recording, measured from input, picture and sound. */
    private async tempo() {
        // Without recorded input a quiet picture is no proof of a pause.
        const plans = await Promise.all(this.player.sources.filter((s) => s.metadata.entries.length > 0).map(async (s) => ({ s, sound: await this.player.library.sound(s) })));
        const p = this.store.get();
        // Cutting below a layer that is heard would tear it, or lose its place.
        const covered = layerSounds(p, this.player.sources, layout(p.clips)).length ? videoLayers(p.callouts).filter((c) => (c.volume ?? 1) > 0 && layerSource(this.player.sources, c.from)?.hasAudio) : [];
        const measured: Array<(typing?: number) => Trim[]> = [];
        for (const { s, sound: own } of plans) {
            const above = covered.filter((c) => c.end > s.start && c.start < sourceEnd(s)).map((c) => ({ start: Math.max(0, c.start - s.start), end: Math.min(s.duration, c.end - s.start) }));
            const sound = above.length ? [...(own ?? []), ...above].sort((a, b) => a.start - b.start) : own;
            const changes = await this.eyes.changesIn(s);
            measured.push((typing) => planTempo(this.activityIn(s), changes, sound, s.duration, typing).map((x) => ({ ...x, start: x.start + s.start, end: x.end + s.start })));
        }
        return (typing?: number) => measured.flatMap((plan) => plan(typing));
    }

    private async review(p: Project) {
        return review(p, this.activity, await this.hear(), { trims: (await this.tempo())(), changes: await this.eyes.changes(), before: this.before, sources: this.player.sources });
    }

    /** The same as the AI's "tighten", for the button in the panel. Returns how many seconds it saved. */
    async tighten(typing?: number): Promise<number> {
        const tempo = await this.tempo();
        const length = () => totalDuration(layout(this.store.get().clips));
        const before = length();
        this.store.edit({ clips: applyOps(this.store.get(), [{ op: "tighten", speed: typing }], { duration: this.player.duration, sources: this.player.sources, autoZoom: () => [], tempo }).project.clips });
        return before - length();
    }

    private async run(name: string, args: Args, epoch: number): Promise<ToolResult> {
        const check = () => { if (epoch !== this.epoch) throw new Error("The user stopped this."); };
        check();
        const { store, player } = this;
        const number = (key: string, fallback: number, min: number, max: number) => {
            const v = args[key] ?? fallback;
            if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`"${key}" must be a number`);
            return Math.max(min, Math.min(max, v));
        };
        if (name === "project") {
            const p = store.get();
            const warnings = await this.review(p);
            const files = await this.files();
            const beside = files.length ? `Files next to the recording: ${files.map((f) => `${f.name} (${f.kind})`).join(", ")}.` : "There are no images or music next to the recording.";
            return { text: [describe(p, player.sources), "", beside, this.context(), "", warnings.length ? `Warnings:\n${warnings.map((w) => `- ${w}`).join("\n")}` : "No warnings."].join("\n") };
        }
        if (name === "settings") {
            const s = store.get().settings;
            return { text: Object.entries(SETTING_RULES).map(([k, [rule, about]]) => `${k} = ${JSON.stringify(s[k as keyof typeof s])}  (${describeRule(rule)}) ${about}`).join("\n") };
        }
        if (name === "watch") {
            const from = number("start", 0, 0, player.duration);
            const to = number("end", player.duration, 0, player.duration);
            if (to - from < 0.1) throw new Error("\"end\" must be after \"start\"");
            const [changes, sound] = [await this.eyes.changes(), await this.hear()];
            const parts = player.sources.map((s) => ({ from: Math.max(from, s.start), to: Math.min(to, sourceEnd(s)) })).filter((x) => x.to - x.from > 0.05);
            const span = parts.reduce((sum, x) => sum + x.to - x.from, 0);
            if (!span) throw new Error("There is no video in this range");
            const wanted = Math.round(number("pictures", 18, 1, 36));
            const { activity } = this;
            // Every video gets its share of the pictures.
            const moments = parts.flatMap((x) => pickMoments(activity, changes, x.from, x.to, Math.max(parts.length > 1 ? 2 : 1, Math.round((wanted * (x.to - x.from)) / span))));
            const images: string[] = [];
            for (let i = 0; i < moments.length; i += 6) images.push(await this.eyes.sheet(moments.slice(i, i + 6).map((m) => ({ t: m.t, note: m.why })), store.get(), { view: "recording" }));
            const heard = !player.sources.some((s) => s.hasAudio) ? "The recording has no sound." : sound ? `Sound is heard in ${sound.length} stretch(es). You cannot hear what is said.` : "Whether there is sound could not be measured.";
            return { text: `${player.sources.length > 1 ? `Videos: ${player.sources.map((s) => `${JSON.stringify(s.name)} at ${s.start.toFixed(2)}-${sourceEnd(s).toFixed(2)}`).join(", ")}` : `Recording ${player.duration.toFixed(2)} s`}. Log of ${from.toFixed(2)}-${to.toFixed(2)}, times in seconds, places in percent of the recording:\n${eventLog(this.activity, changes, sound, from, to)}\n\n${heard}\n${moments.length} pictures follow, ${images.length} sheet(s), in order. Use "look" to see a moment larger.`, images };
        }
        if (name === "look") {
            const view = args.view === "result" ? "result" : "recording";
            let times: number[];
            if (Array.isArray(args.times) && args.times.length > 0) times = args.times.map(Number).slice(0, 12);
            else {
                const from = number("start", player.sourceTime, 0, player.duration);
                const to = number("end", from, 0, player.duration);
                const count = to > from ? Math.round(number("count", 6, 2, 12)) : 1;
                times = Array.from({ length: count }, (_, i) => from + ((to - from) * i) / Math.max(1, count - 1));
            }
            if (times.some((t) => !Number.isFinite(t) || t < 0 || t > player.duration + 0.5)) throw new Error(`Times must be between 0 and ${player.duration.toFixed(2)}`);
            // Between two videos there is nothing to see.
            const cells: Cell[] = times.map((t) => ({ t: Math.min(t, sourceEnd(sourceAt(player.sources, t))), note: "" }));
            const c = args.crop as Partial<Crop> | undefined;
            const crop = c && { x: clamp(c.x ?? 0, 0, 98), y: clamp(c.y ?? 0, 0, 98), width: 0, height: 0 };
            if (crop) { crop.width = clamp(c!.width ?? 100, 2, 100 - crop.x); crop.height = clamp(c!.height ?? 100, 2, 100 - crop.y); }
            const image = await this.eyes.sheet(cells, store.get(), { view, crop: crop || undefined, grid: args.grid === true });
            const gone = view === "result" ? times.filter((t) => outputTime(store.get().clips, t) === null) : [];
            return { text: `${view === "result" ? "Finished video. Places are in percent of the finished picture" : "Raw recording. Places are in percent of the recording"}.${gone.length ? ` Cut out, so empty: ${gone.map((t) => t.toFixed(2)).join(", ")}.` : ""}`, images: [image] };
        }
        if (name === "edit") {
            const before = store.get();
            const tempo = await this.tempo();
            const { project, done } = applyOps(before, args.operations as Op[], { duration: player.duration, sources: player.sources, autoZoom: () => autoZoom(player.sources), tempo, files: await this.files() });
            const old = new Set(await this.review(before));
            const warnings = await this.review(project);
            if (args.plan !== true) {
                check();
                // The user may have changed something while the sound was measured.
                if (store.get() !== before) throw new Error("The user changed the video at the same moment. Call \"project\" and try again.");
                store.edit(project, this.tag);
                this.steps = [...this.steps.slice(-19), { before, after: store.get() }];
            }
            const list = warnings.map((w) => `- ${w}${old.has(w) ? " (was so before)" : ""}`).join("\n");
            const length = project.clips.reduce((sum, c) => sum + (c.end - c.start) / (c.speed || 1), 0);
            return { text: `${args.plan === true ? "Nothing changed, this was a plan. It would do:" : "Done:"}\n${done.map((d) => `- ${d}`).join("\n")}\nThe finished video ${args.plan === true ? "would be" : "is"} ${length.toFixed(2)} s long.\n${list ? `Warnings:\n${list}` : "No warnings."}` };
        }
        if (name === "undo") {
            const step = this.steps[this.steps.length - 1];
            if (!step) throw new Error("There is nothing of yours to take back.");
            if (store.get() !== step.after) throw new Error("The user changed the video after your edit, so it was not taken back. Change it with \"edit\" instead.");
            this.steps.pop();
            store.edit(step.before, this.tag);
            const previous = this.steps[this.steps.length - 1];
            if (previous) previous.after = store.get();
            return { text: "Your last edit was taken back." };
        }
        if (name === "video_file") {
            const lines: string[] = [];
            const keep = player.sources.map((s) => s.path);
            for (const s of player.sources) {
                const file = await invoke<string>("ai:video", { videoPath: s.path, keep });
                lines.push(keep.length > 1 ? `${file}\n${JSON.stringify(s.name)}. Add ${s.start} to a time in this file to get the second for the tools.` : file);
            }
            return { text: `${lines.join("\n")}\nOpen ${keep.length > 1 ? "these files" : "this file"} with your file viewer.` };
        }
        throw new Error(`There is no tool "${name}"`);
    }
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, Number(v) || 0));
