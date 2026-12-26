# 🚀 AGENTS.md — Swoop Architecture & Developer Guide

Bu doküman, **Swoop** projesinde çalışacak sonraki AI ajanları ve geliştiriciler için projenin mimarisini, teknik detaylarını, kritik tasarım kararlarını ve dikkat edilmesi gereken noktaları açıklar.

---

## 📌 Proje Özeti
**Swoop**, macOS'taki Screen Studio'nun Windows karşılığıdır: ekranı, sesi ve fareyi kaydeder; editörde akıcı imleç, otomatik zoom, arka plan, yazı, resim, şekil, geçiş, renk ve müzik ekler; MP4 olarak dışa aktarır. Yalnızca yazılım tanıtımı için değildir: ders, oyun, kısa video, sinematik kurgu da hedeftir.

## 🧱 Katmanlar

| Katman | Teknoloji |
|---|---|
| Kayıt motoru | Rust (`engine/`): Windows.Graphics.Capture, D3D11, Media Foundation, WASAPI, düşük seviye fare/klavye kancaları |
| Masaüstü | Electron 28 (ESM main, CJS preload). Chromium 120: `light-dark()` gibi yeni CSS'ler **çalışmaz** |
| Arayüz | React 19 + TypeScript + Vite 7 |
| Çizim | WebGL2 (`src/render`) |
| Dışa aktarım | WebCodecs + mp4box + mp4-muxer; ses ve birleştirme paketle gelen FFmpeg |

## 📁 Dizin Yapısı
```
engine/src/          main (komutlar), capture, encoder, audio, input, clock
electron/
  main.js            pencereler, IPC, swoop://media protokolü
  engine.js          swoop-engine.exe ile konuşur
  ai/                yapay zekâ programları ve araç sunucusu
  exporter.js        dosyaya yazma + sesi ekleme
  importer.js        eklenen videoyu kaydın yanına koyar, gerekirse dönüştürür
  ffmpeg.js          paketle gelen FFmpeg
  preload.cjs        window.swoop.invoke / window.swoop.on
src/
  ai/                yapay zekâ paneli, araçları ve izleme (aşağıda anlatılıyor)
  api.ts             köprünün tipleri
  main.tsx           hash'e göre pencere seçer
  recorder/          kayıt çubuğu, alan seçici
  editor/            Editor (kabuk), Player (oynatma), Preview, Timeline, Panels, actions
  project/           store (geri al/yinele), sources ve library (birden çok video), timeline (zaman dönüşümü), settings, music (ses eğrisi)
  engine/            hareket motoru: imleç yolu, kamera, otomatik zoom + testler
  render/            composeScene, SceneRenderer, shaders, stage, assets
  export/            frameSource (çözme), exportVideo
  ui/                ortak kontroller, dil, logo, tema renkleri
tools/swoop-agent.mjs  editör araçlarının komut satırı
```

## 🪟 Pencereler
- `#recorder`: şeffaf kayıt çubuğu; içeriği kadar büyüktür, ekran yakalamalarında görünmez.
- `#picker?display=ID`: alan seçimi, ekran başına bir pencere.
- `#editor?path=...`: editör, Windows'un kendi pencere düğmeleri. Zemin rengi `main.js` içindeki `base()` ile `base.css` içindeki `--base`'de aynı olmalı. Tema `nativeTheme` ile değişir (`app:toggle-theme`), seçim `%APPDATA%\swoop\theme.txt` içinde.

Pencereleri `showWhenReady` ile göster: `ready-to-show` bazen hiç gelmez ve pencere görünmez kalır.

Genel kısayol: `Ctrl+Shift+F9` kaydı başlatır/bitirir. Editör kısayolları `Editor.tsx` içinde çalışır, kullanıcıya gösterilen liste `editor/shortcuts.tsx` (F1): ikisini birlikte değiştir.

## 🎨 Arayüz Dili
- Kaynak logodur: vizör köşeleri ve kayıt noktası. Yüzeyler çizgi ya da gölgeyle değil tonla ayrılır; renkler, yaylar ve ölçüler `ui/base.css` başındaki değişkenlerdedir.
- **Seçili olan** vizör köşeleriyle gösterilir. Grup başına tek işaret vardır ve yeni seçime uçar (`ui/Glide.tsx`): gruba `data-glide` ver, içine `<Glide />` koy. `solid` dolu plakadır.
- **Mor** yalnızca eylem demektir (oynat, gönder, dışa aktar) ve zoom'dur. Süs için kullanma.
- Yazı tipi Hanken Grotesk, paketin içindedir. Seçim listelerinde `Combo` / `Menu` kullan, yerel `<select>` kullanma.
- Klipteki kareler `editor/Filmstrip.tsx` içindedir; kendi `<video>` öğesiyle okur, oynatmaya dokunmaz.
- İmleçler `resources/cursors` içinde kendi SVG çizimlerimizdir; başka yerden alınmış resim ekleme.

## 🎥 Kamera ve Görüntü
- **Kamera = zoom + sabit nokta** (`engine/cameraSolver.ts`). Kaydırma ayrı bir yay değildir; `merkez = nokta × (1 − 1/zoom)`. Böylece yakınlaşırken her nokta ekranda düz bir çizgi izler. Kadraj sınırı da burada uygulanır, çizimde yeniden kırpma ekleme: sıçrama olarak görünür. `__tests__/camera.test.ts` bunu denetler.
- **Büyütme:** FSR 1 EASU (`sampleSharp`), son adımda RCAS keskinleştirme.
- **Hareket bulanıklığı:** Net kare dokuya çizilir, `FINISH_FRAG_SHADER` onu kameranın gerçek yolu boyunca doğrusal ışıkta ortalar. Poz süresi `composeScene.ts` içindeki `SHUTTER`.
- **Kamera süresi:** Yay, bitmiş videonun süresinde ilerler (`CameraTrack.pace`): hızlandırılmış klipte aynı sürede varır, kesilen yerde durur ve kaldığı yerden sürer. `ZoomBlock.scaleTo` varsa blok boyunca durmadan yaklaşır.
- **Geçişler ve renk:** `GRADE_FRAG_SHADER`. Geçiş, gelen klibin başında oynar ve önceki klibin son karesini kullanır; bu yüzden klip süreleri değişmez. Son kare dokuda tutulur (`holdPicture`), açık `VideoFrame` tutma. Hangi kare gerektiğini `heldPicture` söyler: oynatıcı, dışa aktarım ve `eyes.ts` aynısını kullanır.
- **Donmuş kare:** Hızı 0,1'in altındaki 0,03 saniyelik kliptir (`freezeAt`, `isFreeze`). Sesi yoktur, kamera durur.
- **Müzik:** Önizleme `project/music.ts`, çıktı `electron/exporter.js` içindeki `musicFilter`. İkisi aynı eğridir; birini değiştirirsen ötekini de değiştir.
- **Netlik:** Yakınlaşınca `sampleSharp` kenarları kaynak pikseline göre dikleştirir (`uDetail`), ardından RCAS çalışır.
- **Efektler:** `render/effects.ts` tek listedir (33 tür); çizimi `EFFECT_FRAG_SHADER`. Renk ve geçişten sonra, yazıların altında, sırayla uygulanır; sinema şeridi en sonda çizilir. `perspective` gölgelendiricide değil, sahnenin eğimindedir. Yeni efekt: listeye satır, gölgelendiriciye dal, `EffectPanel.tsx` içine ad. Rastgelelik yalnızca çıktı süresinden gelir, böylece önizleme ile çıktı aynı kalır.
- **Katmanlar:** `render/callouts.ts`. Yazı, resim ve şekil aynı listededir. `keys` anahtar kareleridir, öğenin başından itibaren *kayıt* saniyesiyle; belirme ve kaybolma ise *çıktı* süresindedir. Her türün varsayılan görünümü `CALLOUT_DEFAULTS`; projede yalnızca farklar (`style`, `enter`, `exit`) saklanır.

## 🎞️ Birden Çok Video
- **Tek eksen:** Kayıt 0'da başlar; eklenen her video (`Project.media`) *kayıt saniyesi* ekseninde kaydın arkasında sabit bir yer alır, arada en az 5 saniye boşluk kalır. Bir yer yeniden hesaplanmaz ve başka videoya verilmez. Klip, zoom, yazı, efekt ve yapay zekâ saatleri bu yüzden hiç değişmez.
- Dosyanın içindeki saniyeye yalnızca dosyaya dokunan kod çevirir: `sourceAt(sources, t)` ve `t - source.start`. Bir klip iki videoya yayılamaz.
- **Her videonun kendi `MotionEngine`'i vardır** (`buildReel`), dosyanın kendi saniyesiyle çalışır. `fit`: `frame` (penceresiyle), `fit` (tamamı görünür), `fill` (ekranı kaplar).
- `player.duration` eksenin sonudur, bir videonun süresi değil. Öğeleri `player.sourceEnd` ile sınırla.
- **Üst üste video:** `type: "video"` olan bir katmandır (`callouts`). `from`, görüntüsünün eksende başladığı saniyedir ve dosyayı da belirler; `tied` ise alttaki videoyla birlikte kesilir, durur, hızlanır. Hangi karenin ne zaman görüneceğini ve sesini yalnızca `project/layers.ts` (`layerRuns`) söyler; önizleme, dışa aktarım, `eyes.ts` ve müzik kısma aynısını kullanır.
- Önizlemede üst videoları `editor/LayerDeck.ts` oynatır: her katmana bir `<video>`, sıradaki sıçramaya hazır bekleyen ikinci bir tane. Dışa aktarımda her katmanın kendi `FrameSource`'u, `exporter.js` içinde kendi ses izi vardır.
- Yalnızca üstte duran videolar ana sıraya katılmaz: "tümünü geri al" gibi işlemler `lineSources` kullanır.
- Dışa aktarım yalnızca MP4 içindeki H.264'ü okur ve döndürmeyi bilmez. `importer.js` uymayanı dönüştürür; uyanı sabit bağlantıyla koyar. Eklenen Swoop kaydının imleci `<dosya>.mp4.json` içindedir.
- Girdisi kaydedilmemiş görüntüde (kamera vb.) `tighten` ve otomatik zoom çalışmaz: duran resim, boş an demek değildir.

## ⚠️ Bozulmaması Gereken Kurallar
1. **Tek saat:** Görüntü, ses ve imleç zamanları motorda QPC'den gelir. Başka saatle damgalama yapma.
2. **Önizleme = çıktı:** İkisi de `composeScene` kullanır. Görsel bir özelliği yalnızca birine ekleme. Sahne birimi hep 1080p'dir; çözünürlüğü sadece tuval boyutu değiştirir.
3. **İki zaman:** Zaman çizelgesi *çıktı* süresindedir. `zoomBlocks`, `callouts`, `effects`, `keystrokes` *kayıt* süresindedir (ajan CLI'ı buna dayanır). Dönüşüm yalnızca `src/project/timeline.ts` içinde.
4. **Oynatma React dışında:** `Player` her karede çizer; zamanı React durumuna koyma.
5. **Çözücü kareleri:** `VideoFrame`'leri hemen kapat ve `decoder.flush()`'ı bekleme. Donanım çözücüsünün kare havuzu küçüktür, aksi halde dışa aktarım kilitlenir.
6. **Motoru durdurma:** Stdin'e `stop` yaz. Süreci öldürmek MP4'ü yarım bırakır.
7. **Medya okuma:** `swoop://media` akışı `main.js` içindeki `readPart` ile verilir. `Readable.toWeb` kullanma: sayfa okumayı yarıda bırakınca ana süreci yakalanamayan bir hatayla düşürür.
8. **Gizlilik:** Motor yalnızca kısayolları kaydeder, yazılan metni kaydetmez.

---

## 🤖 Yapay Zekâ ile Kurgu

Editördeki **Yapay zekâ** paneli, kullanıcının bilgisayarında kurulu programları (`claude`, `codex`, `agy`) arka planda çalıştırır. Her program kendi oturumunu kullanır. Swoop giriş ekranı, şifre, anahtar ya da token **görmez ve saklamaz**; bunu değiştirme.

```
panel (src/ai/AiPanel, chat) → ana süreç (electron/ai/agents.js) → claude | codex | agy
                                                                        │ MCP, 127.0.0.1, her açılışta yeni anahtar
editör (src/ai/tools.ts) ← ai:ask / ai:answer ← electron/ai/server.js ←─┘
```

| Dosya | İş |
|---|---|
| `electron/ai/director.md` | Modele verilen **tek** kurgu rehberi. Davranışı buradan değiştir |
| `electron/ai/agents.js` | Programı bulma, oturum durumu, modeller, çalıştırma, akışı okuma, durdurma |
| `electron/ai/models.js` | Model listesini model ve düşünme düzeyi olarak ayırır |
| `src/ai/sessions.ts` | Bir kaydın sohbetleri (`swoop_chat.json`). `missed`, bir ajana o yokken konuşulanı anlatır |
| `src/ai/Brand.tsx` | Program ve model logoları (Lobe Icons, MIT) |
| `src/ai/tools.ts` | Araçlar: `project`, `watch`, `look`, `edit`, `settings`, `undo`; Gemini için ayrıca `video_file` |
| `src/ai/edit.ts` | Kurgu işlemleri: saf, sınırları denetler, ya hepsi ya hiçbiri; `review` uyarıları üretir (sürüklenen yerler, istenmemiş yazı, gereksiz geçiş, bulanıklaşan zoom) |
| `src/ai/tempo.ts` | Neyin kesilip neyin hızlanacağını ölçer: boş baş ve son, duraklama, yavaş yazma. `tighten` ve Otomatik paneli kullanır; ses olan yere dokunmaz |
| `src/ai/activity.ts`, `eyes.ts` | Yalnızca resim gören modeller için: olay günlüğü, önemli anlar, zaman damgalı kare sayfaları |

Kurallar:
1. Araç şemaları düz kalsın (`oneOf`, `$ref` yok): üç ayrı şirketin modeli dolduruyor.
2. Araçlara giren her zaman *kayıt* saniyesidir.
3. `eyes.ts` kendi çözücüsünü kullanır; kullanıcının oynatma konumuna dokunmaz. `view: "result"` dışa aktarımla aynı `composeScene`'den çizilir.
4. Bir istekteki tüm değişiklikler tek Ctrl+Z'dir (`ai:` ile başlayan etiket, `store.ts`).
5. Yeni bir ayar eklersen `src/ai/settingRules.ts` içine de sınırıyla ekle.
6. Programlara dosya yazma, komut çalıştırma ve internet izni verilmez; yalnızca Swoop araçları açıktır.

7. **Programlar açık kalır** (`Live`): her mesajda yeniden başlamaz, 30 dakika boş kalınca ya da editör kapanınca kapanır. Claude ve agy `stream-json`, Codex `app-server` ile konuşur. agy durdurma bilmez: süreç kapatılıp sohbet numarasıyla sürdürülür.
8. **Codex yalıtımı:** `app-server` kullanıcının kendi MCP sunucularını yükler. Hepsi `thread/start` ayarında kapatılır ve Swoop'tan başkasının aracı görünürse çalışma reddedilir. Bu denetimi kaldırma.

9. Motor yalnızca bir şey değişince satır yazar. Yazma, bir `is_typing` satırından sonrakine kadar sürer; satır yokluğunu "boşta" sayma.

Kodlama ajanları aynı araçları terminalden kullanır (editörde bir kayıt açıkken):

```powershell
npm run agent -- guide
npm run agent -- watch
npm run agent -- edit --file islem.json
```

---

## 🛠️ Çalıştırma ve Derleme Komutları

```powershell
# Kayıt motorunu derle (ilk kurulumda ve engine/ değişince; Rust + MSVC gerekir)
npm run build:engine

# Hareket motoru testleri
npm test

# Geliştirme Modu (Vite + Electron)
npm run dev

# Sadece TypeScript ve Vite Build Kontrolü
npm run build

# Açık kaydın kurgu araçları (kodlama ajanları için)
npm run agent -- help

# Masaüstü Paketleme (.exe / NSIS)
npm run build:electron
```
