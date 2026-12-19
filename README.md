# LimeControl Menu i zamówienia — wtyczka dla LimeSurvey

[English version](README.en.md)

Interaktywne menu i zamówienia przy stoliku dla barów, kawiarni i restauracji, zbudowane na ankiecie LimeSurvey. Gość skanuje kod QR na stoliku, wybiera pozycje, warianty i dodatki, widzi koszyk z sumą i wysyła zamówienie jako zwykłą odpowiedź ankiety. Obsługa widzi zamówienia na tablicy, zmienia ich status i może dostać powiadomienie e-mail.

Wtyczka jest niezależnym produktem LimeControl. Nie jest produktem LimeSurvey GmbH ani nie jest przez tę firmę wspierana. LimeSurvey jest znakiem towarowym LimeSurvey GmbH.

## Co potrafi

- **Menu bez programowania.** Edytor w panelu ankiety: kategorie, pozycje z nazwą, opisem, ceną i zdjęciem (z biblioteki plików ankiety lub wgrane z dysku), 14 alergenów z rozporządzenia UE 1169/2011, oznaczenia (wegetariańskie, wegańskie, bez glutenu, bez laktozy, zawiera alkohol, nowość, polecane), ostrość 0–3, warianty (np. mała/duża, każdy z własną ceną) i płatne dodatki z limitem. Teksty w każdym języku ankiety. Import i eksport JSON, przykładowe menu kawiarni do szybkiego startu.
- **Dostępność na bieżąco.** Gdy coś się skończy, obsługa wyłącza kategorię, pozycję, wariant albo dodatek jednym przełącznikiem na tablicy zamówień. Wyłączona pozycja ma oznaczenie „Chwilowo niedostępne”, a wyłączona kategoria znika z menu. Jeśli gość ma już otwartą stronę, serwer odrzuci taką pozycję przy wysyłaniu.
- **Widok gościa na telefon.** Przyklejona nawigacja kategorii, duże pola dotyku, okno wyboru opcji, koszyk z sumą, uwagi do zamówienia, na miejscu / na wynos, numer stolika. Testy wykonujemy na motywie Fruity TwentyThree i na motywie LimeControl Hospitality.
- **Numer stolika z kodu QR.** Strona „Stoliki i kody QR” generuje kody do druku (bez zewnętrznych usług). Linki mają podpis (HMAC-SHA256). Gdy włączysz jego sprawdzanie, gość nie zmieni numeru stolika w adresie. Jeśli włączysz też wymaganie numeru stolika, zamówienie na miejscu przejdzie tylko po zeskanowaniu kodu. Podpisany link nie wygasa, ale po odinstalowaniu i ponownej instalacji wtyczki trzeba wydrukować nowe kody.
- **Ceny liczy serwer.** Przeglądarka nie decyduje o cenie: suma z ekranu służy tylko do wykrycia nieaktualnej strony. Wtyczka przed zapisem odpowiedzi przelicza zamówienie z menu zapisanego w ankiecie i nadpisuje odpowiedź własną, podpisaną wersją. Zamówienia bez tego podpisu, np. wpisane w adres strony, są odrzucane. Gdy cena w międzyczasie się zmieniła, pozycja jest niedostępna albo stolik jest błędny, walidacja pytania nie przechodzi, a gość dostaje komunikat i poprawiony koszyk.
- **Czytelna odpowiedź.** Odpowiedź pytania zawiera JSON zamówienia z nazwami, wariantami, dodatkami, ilościami, cenami jednostkowymi, sumami wierszy, sumą całkowitą, walutą, stolikiem i uwagami. Eksport CSV: jeden wiersz na pozycję albo na zamówienie; zwykły eksport odpowiedzi LimeSurvey też działa.
- **Tablica zamówień.** Lista nowych i realizowanych zamówień z odświeżaniem co 15 s, ogłaszaniem nowych zamówień czytnikom ekranu, statusami (nowe, w przygotowaniu, gotowe, wydane, anulowane) i wydrukiem bonu.
- **Powiadomienia e-mail** do maksymalnie 5 adresów, wysyłane przez skonfigurowaną w LimeSurvey pocztę.
- **Polski, angielski i niemiecki** w panelu i widoku gościa. Język gościa wynika z języka ankiety.
- **Dostępność.** Widok gościa zaprojektowaliśmy według WCAG 2.2 AA: obsługa klawiaturą, widoczny fokus, cele dotyku min. 44 px, komunikaty `aria-live`, natywne `<dialog>`, tryb wysokiego kontrastu i ograniczony ruch. Sprawdziliśmy go testami automatycznymi; ręczne testy z czytnikiem ekranu są jeszcze przed nami.
- **Bez zewnętrznych CDN.** Wszystkie skrypty i style są w paczce; generator QR (MIT) jest dołączony w `assets/vendor/`.

## Wymagania

- LimeSurvey Community Edition 6.15 lub nowsza z serii 6 albo 7.10 lub nowsza z serii 7 (wersja 0.1.1 sprawdzona na 6.15.12 i 7.10.0 z MariaDB i PostgreSQL).
- PHP w wersji wymaganej przez daną wersję LimeSurvey (testy na PHP 8.3).

## Instalacja

1. Pobierz `LimeControlMenuOrders-<wersja>.zip`.
2. W LimeSurvey: **Konfiguracja → Wtyczki → Prześlij i zainstaluj**, wskaż plik ZIP i potwierdź.
3. Włącz wtyczkę „LimeControlMenuOrders” na liście wtyczek.

Wtyczka tworzy jedną tabelę `{{limecontrolmenuorders_orders}}` (lista zamówień dla obsługi). W ustawieniach wtyczki można ustawić, po ilu dniach usuwać wpisy z tej listy (domyślnie 90; same odpowiedzi ankiety nie są usuwane).

## Szybki start

1. Utwórz ankietę (np. „Zamówienie — Kawiarnia”) i dodaj pytanie typu **Bardzo długi dowolny tekst** (*Huge free text*), np. o kodzie `ORDER`. Ustaw je jako obowiązkowe, inaczej gość może wysłać ankietę bez zamówienia. Możesz dodać inne pytania, np. imię do odbioru.
2. W ankiecie otwórz **Narzędzia → Menu: edytor**. Wybierz pytanie, kliknij **Wstaw przykładowe menu kawiarni** albo dodaj własne kategorie i pozycje, a potem **Zapisz menu**. Wtyczka zapisuje menu w atrybucie pytania i dopisuje do jego walidacji `lcmoValid(this.NAOK)`.
3. Aktywuj ankietę. Wtyczka zablokuje aktywację, jeśli menu jest uszkodzone albo usunięto walidację.
4. Otwórz **Narzędzia → Menu: stoliki i kody QR**, podaj stoliki (np. `1-12, Bar`), wygeneruj i wydrukuj kody.
5. Obsługa pracuje na **Narzędzia → Menu: zamówienia**.

Przykładowa ankieta do importu: [`examples/kawiarnia-zamowienia.lss`](examples/kawiarnia-zamowienia.lss) (fikcyjna kawiarnia, PL/EN/DE).

## Uprawnienia

| Strona lub akcja | Wymagane uprawnienie w ankiecie |
| --- | --- |
| Edytor menu, zdjęcia, kody QR | Zawartość badania: Aktualizacja |
| Tablica zamówień | Odpowiedzi: Podgląd |
| Zmiana statusu zamówienia | Odpowiedzi: Aktualizacja |
| Przełączniki dostępności | Odpowiedzi: Aktualizacja albo Zawartość badania: Aktualizacja |
| Eksport CSV | Odpowiedzi: Eksport i Podgląd |

Uprawnienie „Odpowiedzi: Podgląd” otwiera też zwykłą listę odpowiedzi tej ankiety w LimeSurvey, a „Aktualizacja” pozwala je edytować.

Każde żądanie POST sprawdza token CSRF LimeSurvey. Strony panelu mają nagłówki `Content-Security-Policy`, `Cache-Control: no-store` i `X-Content-Type-Options: nosniff`.

## Format zapisanej odpowiedzi

```json
{"v":1,"rev":"c4743670d7d4","lang":"pl","currency":"PLN","decimals":2,"mode":"onsite","table":"3","tableSource":"signed",
 "note":"Bez cukru, proszę",
 "lines":[{"item":"espresso","category":"coffee","name":"Espresso","extras":[],"qty":1,"unit":900,"total":900},
          {"item":"cappuccino","category":"coffee","name":"Cappuccino","variant":"L","variantName":"Duże 350 ml",
           "extras":[{"code":"oat","name":"Mleko owsiane","price":200},{"code":"shot","name":"Dodatkowe espresso","price":300}],
           "qty":2,"unit":2000,"total":4000}],
 "count":3,"total":4900,"sig":"9f2c…"}
```

Kwoty są w groszach (najmniejszych jednostkach waluty, liczba miejsc po przecinku w `decimals`). `tableSource` to `signed` (podpisany kod QR), `link` (niepodpisany link) albo `guest` (wpisany ręcznie). `rev` wskazuje wersję menu, z której liczono ceny. `sig` to podpis serwera. Wtyczka nie przyjmuje zamówienia bez ważnego podpisu. Nie edytuj tej odpowiedzi ręcznie: tablica nadal pokaże pierwotne zamówienie, a eksport CSV zmienioną odpowiedź.

## Prywatność

Wtyczka nie wymaga danych osobowych gościa. Zamówienie zawiera tylko pozycje, stolik i uwagi wpisane przez gościa. Wtyczka przechowuje kopię każdego zamówienia w tabeli listy zamówień. Jeśli pytanie ma włączone szyfrowanie, kopia pozycji i uwag też jest zaszyfrowana; numer stolika, suma i status pozostają jawne. Kopie starsze niż ustawiona liczba dni są usuwane przy otwarciu tablicy i przy kolejnym zamówieniu. Otwarta tablica usuwa też kopie skasowanych odpowiedzi, a ponowna aktywacja lub usunięcie ankiety kasuje je wszystkie. Powiadomienie e-mail zawiera pełną treść zamówienia. Po odinstalowaniu wtyczki tabela pozostaje w bazie.

## Ograniczenia

- Bez płatności online, integracji z kasą fiskalną/POS, drukarek kuchennych i powiadomień push. Tablica nie ma sygnału dźwiękowego, a wtyczka nie ogranicza liczby zamówień od jednej osoby.
- Jedna ankieta to jeden lokal z jedną walutą. Menu może mieć do 30 kategorii i 300 pozycji. Tablica pokazuje naraz 200 najnowszych zamówień i informuje, ile starszych się nie zmieściło.
- Wtyczka nie zmienia przycisku „Wyślij” ankiety; zamówienie wysyła się standardowym przyciskiem LimeSurvey.

## Odłączanie i wyłączanie

Przed wyłączeniem wtyczki użyj w edytorze **Odłącz menu od pytania** dla każdego pytania z menu. Wtyczka blokuje wyłączenie, dopóki jakaś walidacja korzysta z `lcmoValid`, bo bez wtyczki ankieta przestałaby przyjmować odpowiedzi. Zapisane odpowiedzi zostają.

## Rozwój i testy

```bash
npm test                # testy modelu PHP (839 sprawdzeń) i zgodność cen PHP/JS
npm run test:browser    # widok gościa w Chromium: klawiatura, dialog, koszyk, audyt dostępności
npm run package         # dist/LimeControlMenuOrders-<wersja>.zip i SHA256SUMS
python3 tests/integration/run.py --version 6.15.12 --engine mariadb --archive <źródło LimeSurvey>
```

Katalogi `tests/` i `scripts/` nie wchodzą w skład paczki ZIP. Test integracyjny instaluje paczkę ZIP przez panel LimeSurvey, importuje przykładową ankietę, zapisuje menu w edytorze, aktywuje ankietę, składa zamówienie z telefonu, próbuje podmienić cenę, sprawdza tablicę, statusy, dostępność, eksport CSV i blokadę wyłączenia.

## Licencja

GPL-2.0-or-later, zob. [LICENSE](LICENSE). Dołączony generator QR: [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0.4, licencja MIT (`LimeControlMenuOrders/assets/vendor/qrcode-generator.LICENSE.txt`). „QR Code” jest zastrzeżonym znakiem towarowym DENSO WAVE INCORPORATED.

Bezpieczeństwo: zob. [SECURITY.md](SECURITY.md).
