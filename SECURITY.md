# Bezpieczeństwo / Security

Zgłoszenie dotyczące bezpieczeństwa wyślij prywatnie na [info@strefabadan.pl](mailto:info@strefabadan.pl). Podaj wersje wtyczki, LimeSurvey i PHP, wpływ problemu i kroki odtworzenia na fikcyjnej ankiecie. Dołącz wyłącznie dane syntetyczne. Potwierdzimy zgłoszenie w ciągu 5 dni roboczych.

Report security issues privately to [info@strefabadan.pl](mailto:info@strefabadan.pl). Include the plugin, LimeSurvey and PHP versions, impact and reproduction steps on a synthetic survey. Share only synthetic data. We acknowledge reports within 5 working days.

## Model zagrożeń / Threat model

- Ceny, sumy, dostępność i limity liczy wyłącznie serwer z menu zapisanego w ankiecie. / Prices, totals, availability and limits are computed only on the server from the menu stored in the survey.
- Zapisane zamówienie ma podpis HMAC-SHA256 serwera; bez ważnego podpisu walidacja, tablica i powiadomienia je odrzucają. Parametry adresu z odpowiedzią na pytanie z menu są usuwane. / A stored order carries a server HMAC-SHA256 signature; validation, the board and notifications refuse it without a valid one. Address parameters that answer a menu question are removed.
- Numer stolika z podpisanego linku: HMAC-SHA256 z losowym sekretem wtyczki (64 znaki hex, generowany przy włączeniu). / Signed table links use HMAC-SHA256 with a random plugin secret created on activation.
- Strony panelu: zalogowany użytkownik, uprawnienia ankiety, token CSRF dla POST, CSP bez inline. / Panel pages: signed-in user, survey permissions, CSRF token on POST, CSP without inline code.
- Wgrywane zdjęcia: do 2 MB i 4000 × 4000 px, typ sprawdzany przez `getimagesize`, losowa nazwa pliku. / Uploaded photos: up to 2 MB and 4000 × 4000 px, type checked with `getimagesize`, random file name.
- Eksport CSV neutralizuje formuły arkusza. / CSV export neutralises spreadsheet formulas.
