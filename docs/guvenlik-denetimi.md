# Güvenlik ve Kod Denetimi Raporu

Bu belge, **Bursa Belediyesi Şikâyet Hattı** uygulamasında canlıya alım sonrasında yürütülen güvenlik taramasının bulgularını ve uygulanan sıkılaştırmaları özetler.

## Kullanılan Yöntem ve Araçlar

- **Statik kod analizi (`bandit 1.9.4`):** `app.py`, `model.py` ve `test_hata_analizi.py` tarandı — **0 bulgu**.
- **Bağımlılık CVE taraması (`pip-audit 2.10.1`):** `Flask`, `flask-cors`, `gunicorn` ve alt bağımlılıkları tarandı — **bilinen CVE yok**.
- **Derin manuel kod ve altyapı denetimi:** Flask API, sınıflandırıcı, ön yüz (`index.html`, `app.js`), `Dockerfile` ve canlı HTTP yanıtları incelendi; 10 iyileştirme noktası tespit edilip kapatıldı.

## Tespit Edilen Bulgular: Öncesi → Sonrası

| # | Önem | Bulgu (Öncesi) | Alınan Önlem (Sonrası) |
| --- | --- | --- | --- |
| 1 | Yüksek | Sınırsız istek gövdesi/metin uzunluğu ve `sozluk.json` dosyasının her istekte diskten tekrar okunması (DoS riski). | `MAX_CONTENT_LENGTH = 16 KB` (`413`), sunucu + arayüzde `2000` karakter sınırı (`400` / `maxlength`) ve `model.py` içinde `@lru_cache` sözlük önbelleği eklendi. |
| 2 | Yüksek | `.dockerignore` yoktu; `COPY . .` komutu `.git` ve sunucudaki `docker-compose.yml` gibi dosyaları imaja alıyordu. | `.dockerignore` eklendi ve `Dockerfile` içinde `COPY . .` yerine yalnızca gerekli uygulama dosyaları açıkça kopyalandı. |
| 3 | Orta | `CORS(app)` tüm origin, metot ve rotalara (`*`) açıktı. | Yalnızca `/api/*`, `GET/POST/OPTIONS`, `Content-Type` ve izinli origin listesi (`bursasikayet.xdeapp.com` + yerel geliştirme) ile sınırlandı. |
| 4 | Orta | API uç noktalarında hız sınırlaması (rate limiting) yoktu. | `app.py` içine `ProxyFix` destekli, IP bazlı bellek içi hız sınırlayıcı eklendi (`/api/siniflandir`: 30 istek/dk, diğer uçlar: 120 istek/dk, aşımında `429` + `Retry-After`). *Not: Limit Gunicorn worker başına bellek içi tutulduğu için 2 worker ile efektif üst sınır yaklaşık 2 kattır; daha büyük ölçekte paylaşımlı depo (Redis/reverse proxy) önerilir.* |
| 5 | Orta | Uygulama katmanında `CSP`, `HSTS` ve `Permissions-Policy` başlıkları eksikti; `index.html` içinde satır içi `<script>` vardı. | Tema betiği `static/theme-init.js` dosyasına taşındı; Flask `after_request` ile `Content-Security-Policy`, `Permissions-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` ve HTTPS isteklerinde `Strict-Transport-Security` eklendi. |
| 6 | Orta | Konteyner varsayılan `root` kullanıcısıyla çalışıyordu ve statik dosyalar `0600` izinliydi. | `Dockerfile` içinde `appuser` (UID `10001`) non-root kullanıcı oluşturuldu, statik dosya izinleri `644` yapıldı. |
| 7 | Orta | `requirements.txt` içindeki paketlerin sürümleri sabitlenmemişti. | Bağımlılıklar doğrulanan sürümlere (`Flask==3.1.3`, `flask-cors==6.0.5`, `gunicorn==27.0.1`) sabitlendi. |
| 8 | Düşük | Gunicorn zaman aşımı ve sağlık kontrolü tanımlı değildi. | `--timeout 20`, `--max-requests 1000`, `--max-requests-jitter 100` ve `/api/saglik` için Docker `HEALTHCHECK` eklendi. |
| 9 | Düşük | Ön yüz üretim ortamında da `http://127.0.0.1:5000` yedek adresini deniyordu. | `apiCandidates()` yedek adresi yalnızca `localhost`, `127.0.0.1` ve `file:` ortamlarında kullanacak şekilde kısıtlandı. |
| 10 | Düşük | KVKK uyarısı teknik kontrolle desteklenmiyordu ve API ham `metin` alanını yanıtta aynen geri dönüyordu. | 11 haneli T.C. kimlik ve Türkiye cep telefonu kalıpları için sunucu tarafı `400` KVKK engeli eklendi (115 örnekte 0 yanlış pozitif) ve ham `metin` alanı API yanıtından çıkarıldı. |

## Hâlihazırda Doğru Olan Güvenlik Uygulamaları

- **XSS koruması:** Arayüzde tüm kullanıcı ve API metinleri `innerHTML` yerine `textContent` ile DOM'a yazılır; yazı tipleri dış CDN yerine yerel sunulur.
- **Güvenli durum yönetimi:** URL hash ve `localStorage` tema değerleri yalnızca izinli sabit listelerle doğrulanır.
- **Path traversal ve ReDoS koruması:** API yalnızca sabit veri dosyalarını okur; normalizasyon düzenli ifadesi (`[a-z0-9]+`) doğrusal zamanlıdır.
- **Gizli dosya koruması ve HTTPS:** Canlı sunucuda HTTP istekleri 308 ile HTTPS'ye yönlendirilir; `app.py`, `model.py`, `.env`, `docker-compose.yml` ve `data/sozluk.json` dışarıdan `404` döner.
