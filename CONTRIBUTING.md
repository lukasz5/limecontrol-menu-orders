# Współpraca / Contributing

[English](#english)

Błędy i propozycje zgłaszaj w [Issues](https://github.com/lukasz5/limecontrol-menu-orders/issues), wyłącznie na danych fikcyjnych. Problemy bezpieczeństwa zgłoś prywatnie, zgodnie z [SECURITY.md](SECURITY.md).

Do testów potrzebujesz PHP 8.3, Node.js 22 i Pythona 3.12.

```bash
npm test                          # model menu, tłumaczenia i zgodność cen PHP/JS
npm install                       # Playwright do testów w przeglądarce
npx playwright install chromium   # albo CHROMIUM=<ścieżka do Chrome>
npm run test:browser              # widok gościa
npm run package                   # ZIP i SHA256SUMS w dist/
```

Test integracyjny `tests/integration/run.py` instaluje ZIP na jednorazowym LimeSurvey z lokalną bazą MariaDB lub PostgreSQL. Opis parametrów: `python3 tests/integration/run.py --help`.

Każdy tekst widoczny dla użytkownika dodaj po polsku, angielsku i niemiecku (`LimeControlMenuOrders/i18n/`), a zmianę opisz w `CHANGELOG.md`. Wysyłając zmiany, zgadzasz się na licencję GPL-2.0-or-later.

## English

Report bugs and ideas in [Issues](https://github.com/lukasz5/limecontrol-menu-orders/issues), using synthetic data only. Report security issues privately, see [SECURITY.md](SECURITY.md).

You need PHP 8.3, Node.js 22 and Python 3.12 to run the tests.

```bash
npm test                          # menu model, translations and PHP/JS pricing parity
npm install                       # Playwright for the browser test
npx playwright install chromium   # or CHROMIUM=<path to Chrome>
npm run test:browser              # guest view
npm run package                   # ZIP and SHA256SUMS in dist/
```

The integration test `tests/integration/run.py` installs the ZIP on a disposable LimeSurvey with a local MariaDB or PostgreSQL database. For its options, run `python3 tests/integration/run.py --help`.

Add every user-facing text in Polish, English and German (`LimeControlMenuOrders/i18n/`) and describe the change in `CHANGELOG.md`. By sending changes you agree to license them under GPL-2.0-or-later.
