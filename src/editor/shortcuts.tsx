import { t } from "../ui/i18n";

/** The list people see. The keys themselves are handled in Editor.tsx. */
const SHORTCUTS = (): Array<[string, Array<[string, string]>]> => [
    [t("Oynatma", "Playback"), [
        [t("Boşluk", "Space"), t("Oynat ya da duraklat", "Play or pause")],
        ["J  K  L", t("Geri sar, dur, ileri oynat. Yeniden basınca hızlanır.", "Rewind, stop, play. Press again to speed up.")],
        ["←  →", t("Bir kare geri ya da ileri", "One frame back or forward")],
        ["Shift + ←  →", t("Bir saniye geri ya da ileri", "One second back or forward")],
        ["↑  ↓", t("Önceki ya da sonraki kesim", "Previous or next cut")],
        ["Home  End", t("Başa ya da sona git", "Go to the start or end")],
        ["M", t("Sesi aç ya da kapat", "Mute or unmute")],
        ["F", t("Tam ekran önizleme", "Full-screen preview")],
    ]],
    [t("Kurgu", "Editing"), [
        ["S  /  Ctrl + K  /  Ctrl + B", t("Oynatma çizgisinden böl. Seçiliyse üstteki videoyu.", "Split at the playhead, or split the selected overlay")],
        ["Q", t("Klibin başını çizgiye kadar kırp", "Trim the start of the clip to the playhead")],
        ["W", t("Klibin sonunu çizgiye kadar kırp", "Trim the end of the clip to the playhead")],
        ["Del", t("Seçileni sil", "Delete selection")],
        ["Ctrl + X  C  V", t("Kes, kopyala, yapıştır", "Cut, copy, paste")],
        ["Ctrl + D", t("Çoğalt", "Duplicate")],
        ["Ctrl + I", t("Video ekle. Dosyayı pencereye bırakmak da olur.", "Add a video. You can also drag a file into the window.")],
        ["Z", t("Zoom ekle", "Add zoom")],
        ["D", t("Bu kareyi 1,5 saniye dondur", "Freeze this frame for 1.5 seconds")],
        ["T", t("Başlık ekle", "Add headline")],
        ["Ctrl + Z  /  Ctrl + Y", t("Geri al, yinele", "Undo, redo")],
        ["Esc", t("Seçimi kaldır", "Clear selection")],
    ]],
    [t("Görünüm ve dosya", "View & file"), [
        ["+  −", t("Zaman çizelgesini büyüt ya da küçült", "Zoom the timeline in or out")],
        ["Shift + Z", t("Bütün videoyu sığdır", "Fit the whole video on screen")],
        ["Ctrl + S", t("Şimdi kaydet", "Save now")],
        ["Ctrl + E", t("Dışa aktar", "Export")],
        ["Ctrl + N", t("Yeni kayıt", "New recording")],
        ["F1", t("Bu listeyi aç", "Show this list")],
    ]],
];

export function ShortcutList({ onClose }: { onClose: () => void }) {
    return (
        <div className="scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
            <div className="dialog shortcuts" role="dialog" aria-label={t("Klavye kısayolları", "Keyboard shortcuts")}>
                <div className="row"><h2>{t("Klavye kısayolları", "Keyboard shortcuts")}</h2><button className="btn" autoFocus onClick={onClose}>{t("Kapat", "Close")}</button></div>
                <div className="shortcut-groups">
                    {SHORTCUTS().map(([title, rows]) => (
                        <section key={title}><h3>{title}</h3><dl>{rows.map(([keys, what]) => <div key={keys}><dt>{keys}</dt><dd>{what}</dd></div>)}</dl></section>
                    ))}
                </div>
            </div>
        </div>
    );
}
