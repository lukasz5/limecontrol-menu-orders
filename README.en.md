# LimeControl Menu & Orders — a plugin for LimeSurvey

[Wersja polska](README.md)

Interactive menu and table ordering for bars, cafés and restaurants, built on a LimeSurvey survey. Guests scan the QR code on their table, choose items, options and extras, see a cart with the total and send the order as an ordinary survey response. Staff see orders on a board, change their status and can receive e-mail notifications.

This plugin is an independent LimeControl product. It is not made or endorsed by LimeSurvey GmbH. LimeSurvey is a trademark of LimeSurvey GmbH.

## Features

- **Menus without coding.** An editor in the survey panel: categories, items with name, description, price and photo (from the survey files or uploaded), the 14 allergens of EU Regulation 1169/2011, labels (vegetarian, vegan, gluten-free, lactose-free, contains alcohol, new, recommended), spiciness 0–3, options (e.g. small/large, each with its own price) and paid extras with a limit. Texts in every survey language. JSON import and export, and a sample café menu to start quickly.
- **Live availability.** When something runs out, staff switch off a category, item, option or extra on the order board. A switched-off item is marked "Currently unavailable" and a switched-off category disappears from the menu. If a guest already has the page open, the server rejects the item when the order is sent.
- **Phone-first guest view.** Sticky category navigation, large touch targets, an options dialog, a cart with the total, order notes, eat in / takeaway and the table number. Tested with the Fruity TwentyThree and LimeControl Hospitality themes.
- **Table number from the QR code.** The "Tables and QR codes" page generates printable codes without external services. Links carry a signature (HMAC-SHA256). When you turn on signature checks, guests cannot change the table number in the address. If you also require a table number, eat-in orders work only after scanning a code. A signed link does not expire, but after uninstalling and reinstalling the plugin you need to print new codes.
- **The server sets the prices.** The browser has no say in them: the total on screen only helps detect an outdated page. Before the response is saved, the plugin prices the order from the menu stored in the survey and replaces the answer with its own signed version. Orders without that signature, such as ones typed into the page address, are rejected. If a price changed in the meantime, an item is unavailable or the table is invalid, the question validation fails and the guest sees a message and a corrected cart.
- **Readable answers.** The question answer contains the order JSON with names, options (`variant`), extras, quantities, unit prices, line totals, the total, currency, table and notes. CSV export: one row per item or per order; the regular LimeSurvey response export works as well.
- **Order board.** New and in-progress orders with a refresh every 15 seconds, screen reader announcements for new orders, statuses (new, preparing, ready, served, cancelled) and ticket printing.
- **E-mail notifications** to up to 5 addresses, sent with the mail settings configured in LimeSurvey.
- **Polish, English and German** in the panel and the guest view. The guest language follows the survey language.
- **Accessibility.** The guest view is designed to WCAG 2.2 AA: keyboard support, visible focus, 44 px touch targets, `aria-live` messages, native `<dialog>`, forced colours and reduced motion. It passes our automated checks; manual screen reader testing is still to come.
- **No external CDN.** All scripts and styles ship in the package; the MIT QR code generator is bundled in `assets/vendor/`.

## Requirements

- LimeSurvey Community Edition 6.15 or later in the 6 series, or 7.10 or later in the 7 series (version 0.1.1 verified on 6.15.12 and 7.10.0 with MariaDB and PostgreSQL).
- The PHP version required by your LimeSurvey version (tested on PHP 8.3).

## Installation

1. Download `LimeControlMenuOrders-<version>.zip`.
2. In LimeSurvey: **Configuration → Plugins → Upload & install**, choose the ZIP file and confirm.
3. Activate "LimeControlMenuOrders" in the plugin list.

The plugin creates one table, `{{limecontrolmenuorders_orders}}` (the staff order list). The plugin settings define after how many days entries are removed from that list (90 by default; survey responses themselves are never removed).

## Quick start

1. Create a survey (e.g. "Order — Café") and add a **Huge free text** question, e.g. with the code `ORDER`. Make it mandatory, otherwise a guest can send the survey without an order. You can add other questions, such as a name for collection.
2. In the survey, open **Tools → Menu: editor**. Choose the question, click **Insert sample café menu** or add your own categories and items, then **Save menu**. The plugin stores the menu in a question attribute and adds `lcmoValid(this.NAOK)` to its validation.
3. Activate the survey. The plugin blocks activation if the menu is damaged or the validation was removed.
4. Open **Tools → Menu: tables and QR codes**, enter the tables (e.g. `1-12, Bar`), generate and print the codes.
5. Staff work on **Tools → Menu: orders**.

Example survey to import: [`examples/kawiarnia-zamowienia.lss`](examples/kawiarnia-zamowienia.lss) (a fictional café, PL/EN/DE).

## Permissions

| Page or action | Required survey permission |
| --- | --- |
| Menu editor, photos, QR codes | Survey content: Update |
| Order board | Responses: View/read |
| Change order status | Responses: Update |
| Availability switches | Responses: Update or Survey content: Update |
| CSV export | Responses: Export and View/read |

The permission "Responses: View/read" also opens the regular response list of this survey in LimeSurvey, and "Update" allows editing responses.

Every POST request checks the LimeSurvey CSRF token. Panel pages send `Content-Security-Policy`, `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.

## Stored answer format

```json
{"v":1,"rev":"c4743670d7d4","lang":"en","currency":"PLN","decimals":2,"mode":"onsite","table":"3","tableSource":"signed",
 "note":"No sugar, please",
 "lines":[{"item":"espresso","category":"coffee","name":"Espresso","extras":[],"qty":1,"unit":900,"total":900},
          {"item":"cappuccino","category":"coffee","name":"Cappuccino","variant":"L","variantName":"Large 350 ml",
           "extras":[{"code":"oat","name":"Oat milk","price":200},{"code":"shot","name":"Extra shot","price":300}],
           "qty":2,"unit":2000,"total":4000}],
 "count":3,"total":4900,"sig":"9f2c…"}
```

Amounts are in minor currency units (the number of decimals is in `decimals`). `tableSource` is `signed` (signed QR code), `link` (unsigned link) or `guest` (typed in). `rev` identifies the menu version used for pricing. `sig` is the server signature. The plugin does not accept an order without a valid signature. Do not edit this answer by hand: the board keeps showing the original order, while the CSV export uses the edited answer.

## Privacy

The plugin needs no personal data from guests. An order contains only the items, the table and the notes the guest typed. The plugin keeps a copy of every order in the order list table. If the question is encrypted, the copy of the items and notes is encrypted too; the table number, total and status stay readable. Copies older than the configured number of days are removed when the board is opened and when the next order arrives. An open board also removes copies of deleted responses, and reactivating or deleting the survey removes them all. The notification e-mail contains the full order. The table stays in the database after the plugin is uninstalled.

## Limitations

- No online payments, fiscal printer/POS integration, kitchen printers or push notifications. The board has no sound alert, and the plugin does not limit the number of orders from one person.
- One survey is one venue with one currency. A menu can have up to 30 categories and 300 items. The board shows the 200 newest orders at once and says how many older ones did not fit.
- The plugin does not change the survey "Submit" button; guests send the order with the standard LimeSurvey button.

## Disconnecting and deactivating

Before deactivating the plugin, use **Disconnect menu from question** in the editor for every question with a menu. The plugin refuses to deactivate while any validation still uses `lcmoValid`, because the survey would stop accepting responses without it. Saved responses are kept.

## Development and tests

```bash
npm test                # PHP model tests (839 checks) and PHP/JS pricing parity
npm run test:browser    # guest view in Chromium: keyboard, dialog, cart, accessibility audit
npm run package         # dist/LimeControlMenuOrders-<version>.zip and SHA256SUMS
python3 tests/integration/run.py --version 6.15.12 --engine mariadb --archive <LimeSurvey source>
```

The `tests/` and `scripts/` folders are not part of the ZIP package. The integration test installs the ZIP through the LimeSurvey panel, imports the example survey, saves a menu in the editor, activates the survey, places an order on a phone viewport, tries to tamper with the price, and checks the board, statuses, availability, CSV export and the deactivation guard.

## Licence

GPL-2.0-or-later, see [LICENSE](LICENSE). Bundled QR code generator: [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0.4, MIT licence (`LimeControlMenuOrders/assets/vendor/qrcode-generator.LICENSE.txt`). "QR Code" is a registered trademark of DENSO WAVE INCORPORATED.

Security: see [SECURITY.md](SECURITY.md).
