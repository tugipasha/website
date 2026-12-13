# Sonic Sculpture · Türkçe rehber

[Proje sayfası](../README.md) · [Kırılmayı izle](fracture.webp)

Konuştuğunda porselenin üzerinde ince bir iz ilerler. Parmağını şıklattığında şakakta kısa bir altın yansıma belirir. Tek bir alkış, heykeli 156 parçaya ayırır. Parçalar tekrar birleştiğinde kırıkların yerini altın dikişler gösterir.

## Yerel kurulum

Node.js 22.21 veya uyumlu bir üst sürüm, npm ve WebGL 2 destekleyen bir tarayıcı gerekir. Depoyu bilgisayarına indirdikten sonra proje klasöründe çalıştır.

```sh
npm ci
npm run dev -- --open
```

**Mikrofonsuz denemek için** önce <kbd>5</kbd> tuşuna bas. Onarımın tamamlanması yaklaşık beş saniye sürer. Heykeli döndürüp altın çizgileri incele. <kbd>R</kbd> ile ilk hâline dönebilirsin.

## 30 saniyelik ses provası

**Mikrofonu aç** düğmesini kullan, sonra <kbd>D</kbd> ile tanılama panelini aç. Panelde seçili girişin adını kontrol et. Mikrofon erişimi için localhost veya HTTPS gerekir.

| Süre | Ne yapmalı | Neye bakmalı |
| --- | --- | --- |
| 0–2 sn | **Konuşmamı ayarla** düğmesine bas ve sus. | Ortam gürültüsü ölçülür. |
| 2–6 sn | Normal mesafeden bir cümle söyle. | Konuşma seviyen ölçülür. |
| 6–12 sn | Aynı cümleyi önce sakin, sonra vurgulu oku. | İnce çizgiler ve açıklıklar hecelerle değişir. |
| 12–15 sn | Bir kâğıdı hafifçe buruştur, sonra dur. | Darbe sayısı sabit kalmalı. |
| 15–18 sn | Bir kez şıklat. | Şakakta kısa bir altın vurgu belirir. |
| 18–25 sn | Tek alkıştan sonra konuşmayı sürdür. | Heykel dağılır ve konuşurken de birleşir. |
| 25–30 sn | <kbd>R</kbd> ile sıfırla, sonra <kbd>H</kbd> ile kontrolleri gizle. | Kamera ortalanır, mikrofon açık kalır. |

**İnce ayar** · Konuşma tepkisi yüzdesi hareket miktarını gösterir. Hafif heceler görünmüyorsa **Konuşma hassasiyeti** ayarını birkaç dB yükselt. **Alkış ve şıklatma** her yeni mikrofon oturumunda +30 dB ile başlar. Bu sürgü mikrofonun donanım kazancını değiştirmez. **Darbeleri tanıt** ile üç şıklatma ve üç alkış örneği verebilirsin. Çok kısa ve keskin bir çıtırtı bazen şıklatmayla karışabilir.

## Kontroller

| Tuş veya hareket | İşlev |
| --- | --- |
| <kbd>2</kbd> · <kbd>4</kbd> · <kbd>5</kbd> | Konuşma, şıklatma ve alkış demosu. Sesli girişi durdurur. |
| <kbd>F</kbd> | Canlı ses, dosya veya kırılma sırasında o anı dondurur. Boştayken örnek kırılma karesini açar. |
| Boşluk veya dokunma | Hareketi durdurur veya sürdürür. Sesin analizi sürer. |
| Sürükleme · Tekerlek veya iki parmak | Kamerayı döndürür ve yakınlaştırır. |
| <kbd>0</kbd> · <kbd>T</kbd> | Kamerayı ortalar veya görüntüyü ters çevirir. |
| <kbd>D</kbd> · <kbd>H</kbd> | Tanılamayı açar veya arayüzü gizler. Mobilde gizli kontroller için sahneye dokun. |
| <kbd>R</kbd> | Heykeli, kamerayı ve analizi sıfırlar. Açık mikrofonu ve tamamlanmış ayarları korur. |

## Kayıt ve gizlilik

**Demo → Kayıt testi → Dosya seç** ile kendi ses veya müzik dosyanı tarayıcıda çalabilirsin. Mikrofon ve dosya aynı ses analizinden geçer. Ses tarayıcıda işlenir. Uygulama mikrofonu kaydetmez ve sesi sunucuya göndermez. Mikrofonu kapattığında ses izlerini serbest bırakır ve o oturumun kalibrasyonunu siler.

## Yayın

`npm run build` ile oluşturulan `dist/` klasörünü HTTPS destekleyen bir sunucuda yayınlayabilirsin. Cihaz zorlanıyorsa sayfa adresinin sonuna `?quality=lite` ekle. Bu modda da 156 parça ve aynı fizik sistemi çalışır.
