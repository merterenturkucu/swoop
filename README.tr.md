<p align="center"><img src="public/icon.svg" width="72" alt=""></p>
<h1 align="center">Swoop</h1>
<p align="center">Windows'ta ekranını kaydet, saatlerce kurguyla uğraşmadan profesyonel görünen videolar hazırla.<br>Ücretsiz ve açık kaynak.</p>
<p align="center"><a href="https://github.com/merterenturkucu/swoop/releases/latest"><b>Windows için indir</b></a> &nbsp;|&nbsp; <a href="README.md">English</a></p>

![Swoop'ta kurgulanan bir ürün tanıtımı](docs/assets/film.webp)

Bu videoyu hazırlamak için Swoop'a tek bir mesaj yazdım: *"Bunu sade bir ürün tanıtımına çevir. Beklemeleri kes, sakin zoom'larla takip et, arkaya açık mavi bir fon koy. Yazı ekleme."* Claude videoyu 18,5 saniyeden 12,1 saniyeye indirdi, zoom'ları da ekledi. Sonrasında elle hiçbir şeye dokunmadım. (Mesajın aslı İngilizceydi. Harbor da gerçek bir uygulama değil; ekranını ve fare hareketlerini bu tanıtım için kodla hazırladım.)

## Özellikler

![Swoop editörü](docs/assets/editor.webp)

- **İstediğini kaydet.** Tüm ekranı, tek bir pencereyi ya da seçtiğin alanı; bilgisayar sesi ve mikrofonla birlikte.
- **Akıcı imleç.** Titrek fare hareketleri düzelir. İmlecin boyutunu ve stilini kayıttan sonra da değiştirebilirsin.
- **Otomatik zoom.** Tıkladığın ve yazı yazdığın yerlere kendiliğinden yakınlaşır.
- **Boş anlara son.** Uzun beklemeler kesilir, yavaş yazılan yerler hızlandırılır. Ses olan bölümlere dokunulmaz.
- **Tam bir video editörü.** Kesme, hızlandırma, geçişler, yazı, görsel, şekil, animasyon, video üstüne video, bulanıklaştırma, müzik ve 33 efekt.
- **MP4 olarak dışa aktarma.** 4K çözünürlüğe ve 144 fps'e kadar.

Üyelik yok, filigran yok. Yapay zekâyı kullanmadığın sürece kayıtların bilgisayarından çıkmaz.

## Yapay zekâ ile kurgu

<img src="docs/assets/ai-panel.png" width="324" align="right" alt="Kurgu bittikten sonra yapay zekâ paneli">

Ne istediğini yaz, kurgu zaman çizelgesinde belirsin. Swoop'un kendi yapay zekâ servisi yok; bilgisayarında kurulu olan komut satırı aracını (CLI) arka planda çalıştırıyor:

| Araç | Komut |
|---|---|
| [Claude Code](https://claude.com/claude-code) | `claude` |
| [Codex](https://developers.openai.com/codex/cli) | `codex` |
| Antigravity | `agy` |

- CLI'da bir kez giriş yapman yeterli. Swoop şifreni ya da API anahtarını görmez.
- Modeli ve ne kadar düşüneceğini kendin seçersin. Sohbetin ortasında başka bir araca bile geçebilirsin.
- Sohbetler kayıtla birlikte saklanır, sonra kaldığın yerden devam edersin.
- Yapay zekâ yalnızca Swoop'un kurgu araçlarını kullanabilir. Komut çalıştıramaz, dosya yazamaz, internete giremez.
- Sonucu beğenmedin mi? Tek <kbd>Ctrl</kbd>+<kbd>Z</kbd> hepsini geri alır.

**Gizlilik:** Yapay zekâyı kullandığında videodan kareler ve kayıt bilgileri, kendi hesabın üzerinden o aracın sağlayıcısına gönderilir ve oradaki kullanım hakkından düşer.

<br clear="right">

### Yapay zekânın kullandığı araçlar

| Araç | Ne işe yarar |
|---|---|
| `project` | Mevcut kurguyu okur: klipler, zoom'lar, yazılar, efektler |
| `watch` | Kaydı baştan sona inceler: tıklamalar, yazılanların zamanı, beklemeler, ses ve önemli kareler |
| `look` | Belirli anlara yakından bakar; ham kayda da, kurgulanmış hâline de |
| `edit` | Kurguyu yapar: kesme, hız, zoom, yazı, efekt, geçiş ve müzik |
| `settings` | Tüm görünüm ayarlarını ve sınırlarını listeler |
| `undo` | Son yaptığını geri alır |
| `video_file` | Videonun sesli, küçük bir kopyasını açar (yalnızca Antigravity) |

### Kodlama ajanınla kullan

Depoda `swoop-director` adında hazır bir [skill](.agents/skills/swoop-director/SKILL.md) var. Kodlama ajanın bununla, Swoop'ta açık olan videoyu doğrudan terminalden kurgulayabilir:

```powershell
npm run agent -- guide     # kurgu rehberi
npm run agent -- tools     # kullanılabilir araçlar
npm run agent -- watch
npm run agent -- edit --file edit.json
```

Kurgu tarzını değiştirmek istersen [`director.md`](electron/ai/director.md) dosyasını düzenlemen yeterli; yapay zekâ bu rehbere göre çalışıyor.

## Kurulum

[Son sürümü](https://github.com/merterenturkucu/swoop/releases/latest) indirip kur. Uygulamanın henüz kod imzası olmadığı için Windows SmartScreen uyarısı çıkabilir. **Ek bilgi**'ye, ardından **Yine de çalıştır**'a tıkla.

Swoop 64 bit Windows 11'de geliştirildi ve test edildi. Uygulama Türkçe ve İngilizce kullanılabiliyor.

Kaydı her yerden <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F9</kbd> ile başlatıp durdurabilirsin. Editördeki tüm kısayollar için <kbd>F1</kbd>'e bas.

## Kendin derlemek istersen

Node.js 22, Rust ve Visual Studio C++ derleme araçları gerekiyor.

```powershell
npm install
npm run build:engine
npm run dev
```

Testler için `npm test`, kurulum dosyası oluşturmak için `npm run build:electron` komutunu kullan.

Kayıt tarafında Rust, uygulamada Electron ve React, görüntü işlemede WebGL2, dışa aktarmada WebCodecs ve FFmpeg var. Katkıda bulunmak istersen projenin yapısı [AGENTS.md](AGENTS.md) dosyasında anlatılıyor. Hata bildirimlerini ve pull request'leri bekliyorum!

## Lisans

[MIT](LICENSE). Kullanılan diğer projelerin lisansları [burada](THIRD_PARTY_NOTICES.md). Swoop'un Screen Studio, Anthropic, OpenAI ya da Google ile bir bağlantısı yok.
