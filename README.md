# Bursa Belediyesi Şikâyet Hattı

Yazılı vatandaş şikâyetlerini 5 belediye birimine (`su`, `yol`, `temizlik`, `ulasim`, `park`) yönlendiren; emin olamadığı, birden fazla birimi ilgilendiren veya kapsam dışı kalan metinleri güvenle çağrı merkezi görevlisine (`insana_birak`) bırakan karar destek sistemi.

- **Canlı adres:** [https://bursasikayet.xdeapp.com](https://bursasikayet.xdeapp.com)
- **Yöntem:** Türkçe normalizasyon, ön-ek eşleştirme ve `SequenceMatcher` yazım hatası toleransı kullanan sözlük tabanlı Bag-of-Words sınıflandırıcı (ağır ML bağımlılığı yok)
- **Güvenlik ve Kod Denetimi:** [docs/guvenlik-denetimi.md](docs/guvenlik-denetimi.md)

## Ekip, Roller ve Alt Depolar

| Rol | Sorumlu | Depo | Kapsam |
| --- | --- | --- | --- |
| **Proje Yönetimi, Arayüz, Güvenlik & Dağıtım** | Sinan Timur | [bursa-sikayet-hatti-tasarim](https://github.com/Cinofi/bursa-sikayet-hatti-tasarim) | Saf HTML/CSS/JS arayüzü, ana birleştirme, güvenlik sıkılaştırması, Docker/HTTPS canlıya alım |
| **Model & API** | Mehmet Akif Tanyeri | [bursa-sikayet-hatti-model](https://github.com/Vi303832/bursa-sikayet-hatti-model) | Türkçe Bag-of-Words sınıflandırıcı (`model.py`), Flask API (`app.py`) ve hata analiz betiği |
| **İçerik & Veri** | Arda Kaçmaz | [bursa-sikayet-hatti-icerik](https://github.com/ardakcz/bursa-sikayet-hatti-icerik) | 115 kurgusal şikâyet, 5×25 anahtar kelime sözlüğü ve arayüz metinleri |

## Model Özeti ve Hata Analizi

`python test_hata_analizi.py` betiği `data/sikayetler.json` üzerindeki **115 kurgusal şikâyeti** (`normal`, `kisa`, `yazim_hatali`, `belirsiz`) test ederek `data/analiz_sonucu.json` çıktısını üretir; aynı doğrulama `Dockerfile` derleme aşamasında da otomatik çalıştırılır.

- **Genel sonuç (115 örnek):** **97** doğru tahmin, **7** yanlış otomatik yönlendirme, **24** insana bırakılan karar *(beklenen etiketi `insana_birak` olan 13 doğru karar her iki sayaçta yer alır)*.
- **5 ana birim (96 örnek):** **84** doğru, **11** güvenli şekilde insana bırakma, yalnızca **1** yanlış otomatik yönlendirme (`#85`: park aydınlatma şikâyetinin `yol` birimine gitmesi).
- **Karar eşikleri:** Güven skoru `< 0.50` veya en yüksek iki birim arasındaki normalize puan farkı `< 0.15` olduğunda sistem otomatik tahmin yapmaz ve `insana_birak` döner.

## Güvenlik ve KVKK Uyumu

- **Sentetik veri:** Veri setindeki 115 kaydın tamamı kurgusaldır; gerçek vatandaş verisi içermez.
- **Teknik KVKK koruması:** `/api/siniflandir` ucu 11 haneli T.C. kimlik numarası veya Türkiye cep telefonu numarası tespit ettiğinde `400` ile isteği reddeder, ham metni API yanıtında geri döndürmez ve kullanıcı metinlerini diske veya veritabanına kaydetmez.
- **Kod ve altyapı denetimi:** `bandit` (0 bulgu) ve `pip-audit` (0 bilinen CVE) taramaları tamamlanmış; CORS kısıtlaması, IP bazlı hız sınırlama (`429`), 16 KB / 2000 karakter sınırı, CSP/HSTS güvenlik başlıkları, yerel font sunumu (dış CDN yok) ve non-root Docker kullanıcısı uygulanmıştır. Ayrıntılar: [docs/guvenlik-denetimi.md](docs/guvenlik-denetimi.md).

## API Uç Noktaları

| Metot ve Yol | Açıklama |
| --- | --- |
| `GET /api/saglik` | Servis sağlık kontrolü (`{"durum": "ok"}`) |
| `POST /api/siniflandir` | `{"metin": "..."}` gövdesini sınıflandırır; boş, >2000 karakter veya kişisel veri içeren metinlerde `400` döner |
| `GET /api/analiz` | `data/analiz_sonucu.json` özetini, 6×6 karışıklık matrisini ve hata kayıtlarını döner |
| `GET /api/ornekler` | `data/sikayetler.json` etiketli örnek listesini döner |

## Yerelde Çalıştırma

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python test_hata_analizi.py
python app.py
```

Uygulama `http://127.0.0.1:5000` adresinden açılır.

## Docker ile Çalıştırma

```bash
docker build -t bursa-sikayet-hatti .
docker run -p 5000:5000 bursa-sikayet-hatti
```
