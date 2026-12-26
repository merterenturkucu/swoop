import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Glide } from "./Glide";
import { t } from "./i18n";

export function Slider({ label, value, min, max, step = 1, unit = "", onChange }: {
    label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void;
}) {
    const digits = step < 1 ? 1 : 0;
    const [draft, setDraft] = useState<string | null>(null);
    const commit = () => {
        const v = Number(draft?.replace(",", "."));
        if (draft !== null && Number.isFinite(v)) onChange(Math.max(min, Math.min(max, v)));
        setDraft(null);
    };
    return (
        <div className="fader" style={{ "--fill": `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties}>
                <span>{label}</span>
                <label className="value">
                    <input
                        aria-label={label}
                        value={draft ?? value.toFixed(digits)}
                        onFocus={(e) => { setDraft(value.toFixed(digits)); e.target.select(); }}
                        onChange={(e) => setDraft(e.target.value)}
                        onBlur={commit}
                        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                    />
                    {unit}
                </label>
            <input
                type="range" aria-label={label} min={min} max={max} step={step} value={value}
                onChange={(e) => onChange(Number(e.target.value))}
            />
        </div>
    );
}

export function Toggle({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
    return (
        <label className="toggle">
            <span>{label}{hint && <small>{hint}</small>}</span>
            <input type="checkbox" role="switch" checked={value} onChange={(e) => onChange(e.target.checked)} />
        </label>
    );
}

export function Segmented<V extends string | number>({ label, value, options, onChange }: {
    label?: string; value: V; options: Array<{ value: V; label: ReactNode; title?: string }>; onChange: (v: V) => void;
}) {
    return (
        <div className="field">
            {label && <div className="field-head"><span>{label}</span></div>}
            <div className="segmented" data-glide role="group" aria-label={label}>
                {options.map((o) => (
                    <button key={o.value} title={o.title} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>
                ))}
                <Glide solid />
            </div>
        </div>
    );
}

export function Text({ label, value, onChange, placeholder, multiline }: { label: string; value: string; placeholder?: string; multiline?: boolean; onChange: (v: string) => void }) {
    return (
        <label className="field">
            <div className="field-head"><span>{label}</span></div>
            {multiline ? <textarea className="text" rows={Math.min(5, value.split("\n").length + 1)} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
                : <input className="text" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />}
        </label>
    );
}

export interface Choice<V> { value: V; label: ReactNode; icon?: ReactNode; about?: string; style?: CSSProperties }

/** A list to choose one thing from, with the mouse or with arrow keys, letters, Enter and Escape. */
export function Menu<V extends string>({ label, value, options, onPick, onClose }: { label: string; value: V; options: Array<Choice<V>>; onPick: (v: V) => void; onClose: () => void }) {
    const list = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const el = list.current!;
        (el.querySelector<HTMLElement>("[aria-selected=true]") ?? (el.firstElementChild as HTMLElement | null))?.focus();
    }, []);
    const move = (e: React.KeyboardEvent) => {
        if (e.key === "Tab") return onClose();
        // Keys pressed here are for the list, not for the video.
        e.stopPropagation();
        if (e.key === "Escape") return onClose();
        const rows = [...list.current!.children] as HTMLElement[];
        const at = rows.indexOf(document.activeElement as HTMLElement);
        const letter = e.key.length === 1 && e.key !== " " ? e.key.toLocaleLowerCase() : "";
        const next = e.key === "ArrowDown" ? rows[(at + 1) % rows.length]
            : e.key === "ArrowUp" ? rows[(at - 1 + rows.length) % rows.length]
            : e.key === "Home" ? rows[0]
            : e.key === "End" ? rows[rows.length - 1]
            : letter ? [...rows.slice(at + 1), ...rows.slice(0, at + 1)].find((r) => r.textContent!.trim().toLocaleLowerCase().startsWith(letter)) : undefined;
        if (!next) return;
        e.preventDefault();
        next.focus();
    };
    return (
        <div className="menu" role="listbox" aria-label={label} ref={list} onKeyDown={move}>
            {options.map((o) => (
                <button key={o.value} type="button" role="option" aria-selected={o.value === value} style={o.style} onClick={() => onPick(o.value)}>
                    {o.icon}<span>{o.label}{o.about && <small>{o.about}</small>}</span>
                </button>
            ))}
        </div>
    );
}

/** A box that shows the choice and opens the list over everything else. */
export function Combo<V extends string>({ label, value, options, onChange }: { label: string; value: V; options: Array<Choice<V>>; onChange: (v: V) => void }) {
    const [open, setOpen] = useState(false);
    const button = useRef<HTMLButtonElement>(null);
    const flyout = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const el = flyout.current;
        if (!open || !el) return;
        el.showPopover();
        const box = button.current!.getBoundingClientRect();
        el.style.minWidth = `${box.width}px`;
        const height = el.offsetHeight;
        const below = box.bottom + 4 + height <= window.innerHeight - 8;
        el.style.top = `${below ? box.bottom + 4 : Math.max(8, box.top - 4 - height)}px`;
        el.style.left = `${Math.max(8, box.right - el.offsetWidth)}px`;
        const away = (e: Event) => { if (!el.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false); };
        window.addEventListener("pointerdown", away, true);
        window.addEventListener("scroll", away, true);
        window.addEventListener("resize", away);
        return () => {
            window.removeEventListener("pointerdown", away, true);
            window.removeEventListener("scroll", away, true);
            window.removeEventListener("resize", away);
        };
    }, [open]);
    const chosen = options.find((o) => o.value === value);
    return (
        <>
            <button type="button" className="combo" ref={button} aria-label={label} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
                <span style={chosen?.style}>{chosen?.label}</span><ChevronDown size={14} />
            </button>
            {open && <div className="flyout" popover="manual" ref={flyout}><Menu label={label} value={value} options={options} onClose={() => { setOpen(false); button.current?.focus(); }} onPick={(v) => { setOpen(false); onChange(v); }} /></div>}
        </>
    );
}

export function Select<V extends string>({ label, value, options, onChange }: { label: string; value: V; options: Array<{ value: V; label: string; font?: string }>; onChange: (v: V) => void }) {
    return (
        <div className="field inline">
            <span>{label}</span>
            <Combo label={label} value={value} options={options.map((o) => ({ value: o.value, label: o.label, style: o.font ? { fontFamily: o.font } : undefined }))} onChange={onChange} />
        </div>
    );
}

/** One color on one line: a swatch to pick with and a box to type a hex code in. With `accent`, it can follow the item's accent color. */
export function ColorField({ label, value, accent, onChange }: { label: string; value: string; accent?: string; onChange: (v: string) => void }) {
    const shown = value === "accent" ? accent ?? "#7257ff" : value;
    const [draft, setDraft] = useState<string | null>(null);
    const commit = () => {
        const hex = draft?.trim().replace(/^#?/, "#").replace(/^#(.)(.)(.)$/, "#$1$1$2$2$3$3").toLowerCase();
        if (hex && /^#[0-9a-f]{6}$/.test(hex)) onChange(hex);
        setDraft(null);
    };
    return (
        <div className="field inline">
            <span>{label}</span>
            <div className="color-line">
                {accent && <button className="color" style={{ background: accent }} aria-pressed={value === "accent"} title={t("Vurgu rengini kullan", "Use accent color")} onClick={() => onChange("accent")} />}
                <input className="text" aria-label={label} value={draft ?? shown} onFocus={(e) => { setDraft(shown); e.target.select(); }} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
                <label className="color custom" title={shown} style={{ background: shown }}><input type="color" aria-label={label} value={shown} onChange={(e) => onChange(e.target.value)} /></label>
            </div>
        </div>
    );
}

export function Colors({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (v: string) => void }) {
    return (
        <div className="field">
            <div className="field-head"><span>{label}</span></div>
            <div className="colors" data-glide>
                {options.map((c) => <button key={c} className="color" style={{ background: c }} title={c} aria-pressed={c === value.toLowerCase()} onClick={() => onChange(c)} />)}
                <label className="color custom" title={value} style={{ background: options.includes(value.toLowerCase()) ? undefined : value }}>
                    <input type="color" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
                </label>
                <Glide />
            </div>
        </div>
    );
}

export function Group({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
    return (
        <section className="group">
            <header><h3>{title}</h3>{action}</header>
            {children}
        </section>
    );
}

/** A small panel that opens from its button and closes on Escape or a click elsewhere. */
export function Popover({ button, children, className = "" }: { button: (toggle: () => void, open: boolean) => ReactNode; children: (close: () => void) => ReactNode; className?: string }) {
    const [open, setOpen] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!open) return;
        const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
        const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
        window.addEventListener("pointerdown", down);
        window.addEventListener("keydown", key);
        return () => {
            window.removeEventListener("pointerdown", down);
            window.removeEventListener("keydown", key);
        };
    }, [open]);
    return (
        <div className="popover-root" ref={root}>
            {button(() => setOpen((o) => !o), open)}
            {open && <div className={`popover ${className}`}>{children(() => setOpen(false))}</div>}
        </div>
    );
}

/** Follows the pointer until release, also outside the window. */
export function drag(e: React.PointerEvent, move: (dx: number, dy: number, ev: PointerEvent) => void, end?: (moved: boolean) => void) {
    const el = e.currentTarget as HTMLElement;
    const { clientX, clientY, pointerId } = e;
    let moved = false;
    el.setPointerCapture(pointerId);
    const onMove = (ev: PointerEvent) => {
        // A few pixels of slack keep a click from turning into a drag.
        if (!moved && Math.hypot(ev.clientX - clientX, ev.clientY - clientY) < 3) return;
        moved = true;
        move(ev.clientX - clientX, ev.clientY - clientY, ev);
    };
    const onEnd = () => {
        el.removeEventListener("pointermove", onMove);
        el.removeEventListener("pointerup", onEnd);
        el.removeEventListener("pointercancel", onEnd);
        end?.(moved);
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onEnd);
    el.addEventListener("pointercancel", onEnd);
}

export function formatTime(seconds: number, precise = true): string {
    const s = Math.max(0, seconds);
    const base = `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
    return precise ? `${base}.${Math.floor((s % 1) * 10)}` : base;
}
