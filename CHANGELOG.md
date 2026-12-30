# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/), wersjonowanie / versioning: [SemVer](https://semver.org/).

## [0.1.3] - 2026-12-30

### Naprawiono / Fixed

- Pasek kategorii w widoku gościa zostaje na ekranie podczas przewijania także wtedy, gdy motyw ankiety ma własny przypięty nagłówek. Wcześniej chował się pod nim, również w domyślnym motywie Fruity TwentyThree. Nagłówki kategorii, koszyk i przyciski wybrane klawiaturą też nie są już zasłaniane. Na niskim ekranie (telefon poziomo, duże powiększenie) pasek przewija się razem z menu.
  The category bar in the guest view stays on screen while scrolling also when the survey theme has its own fixed header. Before, it was hidden under that header, also in the default Fruity TwentyThree theme. Category headings, the cart and buttons focused with the keyboard are no longer covered either. On a low screen (a phone held sideways, high zoom) the bar scrolls away with the menu.

## [0.1.2] - 2026-12-23

### Naprawiono / Fixed

- Edycja pytania typu „Bardzo długi tekst” w klasycznym edytorze LimeSurvey nie kończy się już błędem HTTP 500, gdy wtyczka jest aktywna. Błąd dotyczył wszystkich takich pytań, także bez menu. Zapis pytania nie zmienia podłączonego menu.
  Editing a "Huge free text" question in the classic LimeSurvey editor no longer ends with HTTP 500 while the plugin is active. The error affected all such questions, also those without a menu. Saving the question does not change the attached menu.

## [0.1.1] - 2026-12-18

Pierwsze wydanie publiczne. / First public release.

### Bezpieczeństwo / Security

- Zamówienie wpisane w adres ankiety (wstępne wypełnianie LimeSurvey) nie trafia już do odpowiedzi. Wtyczka podpisuje każde wycenione zamówienie (HMAC-SHA256) i odrzuca zamówienia bez ważnego podpisu w walidacji, na tablicy i w powiadomieniach.
  An order placed in the survey address (LimeSurvey answer prefill) no longer reaches the response. The plugin signs every priced order (HMAC-SHA256) and refuses orders without a valid signature in validation, on the board and in notifications.
- Kopia zamówienia na liście dla obsługi jest szyfrowana, gdy pytanie ma włączone szyfrowanie.
  The order copy in the staff list is encrypted when the question is encrypted.
- Uwagi gościa w eksporcie CSV nie tworzą formuł także po średniku, tabulatorze i nowym wierszu.
  Guest notes in the CSV export cannot form formulas after a semicolon, tab or line break either.

### Naprawiono / Fixed

- Tablica pokazuje zawsze najnowsze zamówienia (do 200 naraz) i informuje, ile starszych otwartych się nie zmieściło. Wcześniej po 100 otwartych zamówieniach nowe były niewidoczne.
  The board always shows the newest orders (up to 200 at once) and says how many older open ones did not fit. Before, new orders were hidden after 100 open ones.
- Aktywacja ankiety kasuje listę z poprzedniego uruchomienia, więc pierwsze zamówienia po ponownej aktywacji nie giną. Usunięcie ankiety też kasuje jej listę, a otwarta tablica usuwa kopie skasowanych odpowiedzi.
  Activating a survey clears the list of the previous run, so the first orders after reactivation are not lost. Deleting a survey clears its list too, and an open board removes copies of deleted responses.
- Zamówienia z pytania z włączonym szyfrowaniem trafiają na tablicę i do powiadomień; wcześniej były tylko w odpowiedziach ankiety.
  Orders from an encrypted question reach the board and the notifications; before, they were only in the survey responses.
- Tablica i wydruk pokazują właściwe kwoty w walutach bez groszy (np. HUF).
  The board and its printout show correct amounts in currencies without decimals (e.g. HUF).
- Zamówienie trafia na tablicę także wtedy, gdy baza zgubi znak z uwag (np. emoji przy starym połączeniu `utf8`).
  An order reaches the board even when the database loses a character from the notes (e.g. an emoji on an old `utf8` connection).
- Gdy gość ponownie otworzy wysłaną odpowiedź i zmieni zamówienie, nowe zamówienie zastępuje stare na tablicy.
  When a guest reopens a sent response and changes the order, the new order replaces the old one on the board.
- Kod bez stolika (bar, na wynos) nie przejmuje numeru stolika zeskanowanego wcześniej w tej samej przeglądarce.
  The code without a table (counter, takeaway) no longer keeps a table scanned earlier in the same browser.
- Stare kopie zamówień są usuwane także po dezaktywacji ankiety, gdy ktoś otworzy tablicę.
  Old order copies are also removed after the survey is deactivated, when the board is opened.
- Błąd bazy przy dodawaniu zamówienia na tablicę trafia do dziennika LimeSurvey, a kopia zamówienia może mieć ponad 64 KB na MySQL i MariaDB.
  A database error while adding an order to the board is written to the LimeSurvey log, and an order copy may exceed 64 KB on MySQL and MariaDB.
- Panel używa języka wybranego przez użytkownika, a nie domyślnego języka strony.
  The panel uses the language chosen by the signed-in user, not the site default.
- Jedno uszkodzone zamówienie nie blokuje już tablicy ani eksportu.
  A single damaged order no longer breaks the board or the export.
- Limit rozmiaru menu wynika z typu kolumny w bazie (64 KB dotyczy tylko kolumny TEXT).
  The menu size limit follows the database column type (64 KB applies only to a TEXT column).

### Zmieniono / Changed

- Minimalna wersja z serii 7 to LimeSurvey 7.10 (wcześniej 7.11), czyli także ta z naszego zestawu Docker.
  The minimum version in the 7 series is LimeSurvey 7.10 (was 7.11), which includes the one in our Docker kit.
- Paczka zawiera przykładową ankietę (`examples/`) i `SECURITY.md`; poprawione opisy podpisanych linków, dostępności i prywatności.
  The package includes the example survey (`examples/`) and `SECURITY.md`; corrected descriptions of signed links, accessibility and privacy.

## [0.1.0] - 2026-11-25

### Dodano / Added

- Edytor menu w panelu ankiety: kategorie, pozycje (nazwa, opis, cena, zdjęcie, tekst alternatywny), 14 alergenów UE, oznaczenia (wegetariańskie, wegańskie, bez glutenu, bez laktozy, alkohol, nowość, polecane), ostrość 0–3, warianty (np. rozmiar) i dodatki płatne z limitem; dostępność kategorii, pozycji, wariantów i dodatków; import i eksport JSON; przykładowe menu kawiarni.
  Menu editor in the survey panel: categories, items (name, description, price, photo, alternative text), the 14 EU allergens, labels, spiciness 0–3, variants (e.g. size) and paid extras with a limit; availability of categories, items, variants and extras; JSON import and export; sample café menu.
- Widok gościa (mobile first): nawigacja kategorii, karty pozycji, okno wyboru wariantów i dodatków, koszyk z sumą, uwagi, numer stolika (z linku QR, opcjonalnie podpisanego HMAC), na miejscu / na wynos.
  Guest view (mobile first): category navigation, item cards, variant and extras dialog, cart with total, notes, table number (from a QR link, optionally HMAC-signed), eat in / takeaway.
- Serwer wylicza ceny i sumy z menu zapisanego w ankiecie; klient przesyła tylko kody i ilości. Zamówienie z nieaktualną ceną, niedostępną pozycją lub błędnym stolikiem nie przechodzi walidacji.
  The server prices every order from the menu stored in the survey; the client sends only codes and quantities. Orders with a changed price, unavailable item or invalid table fail validation.
- Odpowiedź ankiety zawiera czytelny, kanoniczny JSON zamówienia; eksport CSV (wiersz na pozycję lub na zamówienie) z ochroną przed formułami arkusza.
  The survey response stores a readable canonical order JSON; CSV export (one row per item or per order) with spreadsheet formula protection.
- Tablica zamówień dla obsługi (statusy, auto-odświeżanie, wydruk bonu, szybkie wyłączanie dostępności), powiadomienia e-mail, strona kodów QR dla stolików.
  Staff order board (statuses, auto refresh, ticket print, quick availability switches), e-mail notifications, table QR code page.
- Interfejs po polsku, angielsku i niemiecku; WCAG 2.2 AA; bez zewnętrznych CDN.
  Polish, English and German interface; WCAG 2.2 AA; no external CDN.
