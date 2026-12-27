# Bursa Belediyesi Şikâyet Hattı

Vatandaş şikâyetlerini 5 belediye birimine (`su`, `yol`, `temizlik`, `ulasim`, `park`) yönlendiren ve emin olamadığı metinleri çağrı merkezi görevlisine (`insana_birak`) bırakan karar destek sistemi.

- **Canlı adres:** [https://bursasikayet.xdeapp.com](https://bursasikayet.xdeapp.com)
- **Yöntem:** Türkçe normalizasyonlu, sözlük tabanlı Bag-of-Words sınıflandırıcı

## Alt Depolar ve Roller
- **İçerik / Veri (Arda Kaçmaz):** [https://github.com/ardakcz/bursa-sikayet-hatti-icerik](https://github.com/ardakcz/bursa-sikayet-hatti-icerik)
- **Model / API (Mehmet Akif Tanyeri):** [https://github.com/Vi303832/bursa-sikayet-hatti-model](https://github.com/Vi303832/bursa-sikayet-hatti-model)
- **Arayüz / Tasarım (Sinan Timur):** [https://github.com/Cinofi/bursa-sikayet-hatti-tasarim](https://github.com/Cinofi/bursa-sikayet-hatti-tasarim)

## Yerelde Çalıştırma
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python test_hata_analizi.py
python app.py
```

Uygulama `[http://127.0.0.1:5000](http://127.0.0.1:5000)` adresinden açılır.

## Docker ile Çalıştırma
```bash
docker build -t bursa-sikayet-hatti .
docker run -p 5000:5000 bursa-sikayet-hatti
```
