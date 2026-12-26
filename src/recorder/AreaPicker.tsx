import { useEffect, useState } from "react";
import { invoke } from "../api";
import { t } from "../ui/i18n";
import "./recorder.css";

type Rect = { x: number; y: number; width: number; height: number };
// NVIDIA encoders refuse pictures narrower than 145 pixels.
const MIN = 160;

export default function AreaPicker({ displayId }: { displayId: number }) {
    const [rect, setRect] = useState<Rect | null>(null);

    useEffect(() => {
        const key = (e: KeyboardEvent) => { if (e.key === "Escape") invoke("picker:done", null); };
        window.addEventListener("keydown", key);
        return () => window.removeEventListener("keydown", key);
    }, []);

    const start = (e: React.PointerEvent<HTMLDivElement>) => {
        const el = e.currentTarget;
        const { clientX: x0, clientY: y0 } = e;
        let last: Rect | null = null;
        el.setPointerCapture(e.pointerId);
        el.onpointermove = (ev) => {
            const x = Math.max(0, Math.min(x0, ev.clientX));
            const y = Math.max(0, Math.min(y0, ev.clientY));
            last = { x, y, width: Math.min(window.innerWidth, Math.max(x0, ev.clientX)) - x, height: Math.min(window.innerHeight, Math.max(y0, ev.clientY)) - y };
            setRect(last);
        };
        el.onpointerup = () => {
            el.onpointermove = null;
            el.onpointerup = null;
            if (last && last.width >= MIN && last.height >= MIN) invoke("picker:done", { displayId, rect: last });
            else setRect(null);
        };
    };

    return (
        <div className={`picker${rect ? " active" : ""}`} onPointerDown={start}>
            {rect ? (
                <div className="selection" style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}>
                    <i /><i /><i /><i />
                    <span>{Math.round(rect.width * devicePixelRatio)} × {Math.round(rect.height * devicePixelRatio)}</span>
                </div>
            ) : <p>{t("Kaydedilecek alanı sürükleyerek seç. Vazgeçmek için Esc.", "Drag to select an area to record. Press Esc to cancel.")}</p>}
        </div>
    );
}
