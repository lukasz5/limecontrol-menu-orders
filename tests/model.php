<?php
// SPDX-License-Identifier: GPL-2.0-or-later
// Unit tests for the pure menu model. Run: php tests/model.php
require __DIR__ . '/../LimeControlMenuOrders/src/MenuModel.php';
require __DIR__ . '/../LimeControlMenuOrders/src/I18n.php';
require __DIR__ . '/../LimeControlMenuOrders/src/Admin.php';

$failures = 0;
$count = 0;
function check($condition, $label)
{
    global $failures, $count;
    $count++;
    if (!$condition) {
        $failures++;
        fwrite(STDERR, "FAIL: $label\n");
    }
}

$languages = ['pl', 'en', 'de'];
$sample = json_decode(file_get_contents(__DIR__ . '/../LimeControlMenuOrders/assets/sample-menu.json'), true);
$result = LcmoMenuModel::normalize($sample, $languages);
check($result['errors'] === [], 'sample menu is valid: ' . json_encode($result['errors']));
$menu = $result['menu'];
check(strlen($menu['rev']) === 12, 'revision is set');
check(LcmoMenuModel::normalize($menu, $languages)['menu']['rev'] === $menu['rev'], 'normalisation is idempotent');
check(strlen(LcmoMenuModel::json($menu)) < 65000, 'sample fits a MySQL TEXT attribute');

// Shared pricing cases, also executed by tests/menu.test.cjs against the browser code.
$cases = json_decode(file_get_contents(__DIR__ . '/fixtures/pricing.json'), true);
foreach ($cases as $case) {
    $priced = LcmoMenuModel::price($menu, $case['payload'], $case['context'] ?? ['language' => 'pl', 'base' => 'pl']);
    check($priced['issues'] === $case['issues'], $case['name'] . ': issues ' . json_encode($priced['issues']));
    if (array_key_exists('total', $case)) {
        check(($priced['order']['total'] ?? null) === $case['total'], $case['name'] . ': total ' . json_encode($priced['order']['total'] ?? null));
    }
    if (isset($case['lines'])) {
        $lines = array_map(static function ($line) {
            return [$line['item'], $line['variant'] ?? null, array_column($line['extras'], 'code'), $line['qty'], $line['unit']];
        }, $priced['order']['lines'] ?? []);
        check($lines === $case['lines'], $case['name'] . ': lines ' . json_encode($lines));
    }
    if (isset($case['table'])) {
        check(($priced['order']['table'] ?? null) === $case['table'], $case['name'] . ': table ' . json_encode($priced['order']['table'] ?? null));
    }
    if (array_key_exists('accepted', $case)) {
        $stored = $priced['order'] === null ? '' : LcmoMenuModel::json($priced['order']);
        check(LcmoMenuModel::accepted($stored) === $case['accepted'], $case['name'] . ': accepted');
    }
}

// The client cannot set prices: extra keys in the payload are ignored.
$tampered = LcmoMenuModel::price($menu, ['v' => 1, 'lines' => [['i' => 'espresso', 'q' => 1, 'price' => 1, 'unit' => 1, 'total' => 1]],
    'expect' => 900, 'mode' => 'takeaway', 'total' => 1]);
check($tampered['order']['total'] === 900 && $tampered['issues'] === [], 'client prices are ignored');
$cheap = LcmoMenuModel::price($menu, ['v' => 1, 'lines' => [['i' => 'espresso', 'q' => 1]], 'expect' => 1, 'mode' => 'takeaway']);
check($cheap['issues'] === ['price'] && !LcmoMenuModel::accepted(LcmoMenuModel::json($cheap['order'])), 'a lower expected total is rejected');

// Round trip of a stored order into the client cart.
$priced = LcmoMenuModel::price($menu, ['v' => 1, 'lines' => [['i' => 'cappuccino', 'vr' => 'L', 'x' => ['shot', 'oat'], 'q' => 2]],
    'expect' => 4000, 'mode' => 'onsite', 'table' => '7', 'note' => "bez cukru\u{202E}"], ['language' => 'en', 'base' => 'pl']);
check($priced['issues'] === [], 'guest typed table accepted');
check($priced['order']['lines'][0]['name'] === 'Cappuccino' && $priced['order']['lines'][0]['variantName'] === 'Large 350 ml', 'names in guest language');
check(array_column($priced['order']['lines'][0]['extras'], 'code') === ['oat', 'shot'], 'extras in menu order');
check($priced['order']['note'] === 'bez cukru', 'bidi override removed from notes');
check(LcmoMenuModel::clean("Cafe\u{92}s\u{85} 😊") === 'Cafe s  😊' && LcmoMenuModel::clean("a\u{85}b\nc", true) === "ab\nc", 'C1 controls removed: LimeSurvey drops them after the order is signed');
check(LcmoMenuModel::cart($priced['order'])['lines'][0] === ['i' => 'cappuccino', 'vr' => 'L', 'x' => ['oat', 'shot'], 'q' => 2], 'cart round trip');
check(LcmoMenuModel::cart($priced['order'])['table'] === '7', 'guest table kept in cart');

// Table links and signatures.
$signedMenu = $menu;
$signedMenu['table']['signed'] = true;
$secret = str_repeat('a', 64);
$signature = LcmoMenuModel::tableSignature($secret, 123456, '5');
check(strlen($signature) === 16 && $signature !== LcmoMenuModel::tableSignature($secret, 123456, '6'), 'signature depends on table');
$unsigned = LcmoMenuModel::price($signedMenu, ['v' => 1, 'lines' => [['i' => 'espresso', 'q' => 1]], 'expect' => 900, 'mode' => 'onsite', 'table' => '5'],
    ['table' => ['value' => '5', 'source' => 'link']]);
check($unsigned['issues'] === ['table'], 'signed mode rejects unsigned and typed tables');
$signed = LcmoMenuModel::price($signedMenu, ['v' => 1, 'lines' => [['i' => 'espresso', 'q' => 1]], 'expect' => 900, 'mode' => 'onsite', 'table' => '9'],
    ['table' => ['value' => '5', 'source' => 'signed']]);
check($signed['issues'] === [] && $signed['order']['table'] === '5' && $signed['order']['tableSource'] === 'signed', 'signed link wins over typed table');
check(LcmoMenuModel::tableList('1-3, Bar') === ['1', '2', '3', 'Bar'], 'table list parser');
check(LcmoMenuModel::tableList('1-900') === null && LcmoMenuModel::tableList('<b>') === null, 'table list rejects large ranges and markup');

// Availability toggles change the revision and are enforced.
$off = LcmoMenuModel::setAvailability($menu, 'extra', 'cappuccino', 'oat', false);
check($off['rev'] !== $menu['rev'], 'availability changes revision');
$blocked = LcmoMenuModel::price($off, ['v' => 1, 'lines' => [['i' => 'cappuccino', 'vr' => 'S', 'x' => ['oat'], 'q' => 1]], 'expect' => 1400, 'mode' => 'takeaway']);
check($blocked['issues'] === ['unavailable'] && $blocked['order']['lines'] === [], 'unavailable extra removes the line');
check(LcmoMenuModel::setAvailability($menu, 'item', 'nope', '', false) === null, 'unknown availability target');

// Menu validation errors.
$bad = $sample;
$bad['categories'][0]['items'][1]['code'] = 'espresso';
$bad['categories'][0]['items'][0]['price'] = -5;
$bad['categories'][0]['items'][0]['image'] = '../../etc/passwd.png';
$bad['categories'][1]['items'][0]['variants'] = [['code' => 'one', 'name' => 'Jedna', 'price' => 100]];
$bad['currency'] = 'zł';
$bad['notify'] = ['not-an-address'];
$codes = array_column(LcmoMenuModel::normalize($bad, $languages)['errors'], 'code');
foreach (['menu.code', 'menu.price', 'menu.image', 'menu.variants', 'menu.currency', 'menu.notify'] as $expected) {
    check(in_array($expected, $codes, true), 'validation reports ' . $expected);
}
check(LcmoMenuModel::normalize($sample, $languages, 1000)['errors'][0]['code'] === 'menu.size', 'size limit');
check(LcmoMenuModel::normalize(['v' => 2], $languages)['errors'][0]['code'] === 'menu.version', 'version check');
$html = $sample;
$html['categories'][0]['items'][0]['name']['pl'] = '<img src=x onerror=alert(1)>';
check(LcmoMenuModel::normalize($html, $languages)['menu']['categories'][0]['items'][0]['name']['pl'] === '<img src=x onerror=alert(1)>',
    'text is stored verbatim and must be escaped on output (the views use textContent)');

// Money formatting.
check(LcmoMenuModel::decimal(1205, 2) === '12.05' && LcmoMenuModel::decimal(7, 0) === '7' && LcmoMenuModel::decimal(-5, 2) === '-0.05', 'decimal');
check(LcmoMenuModel::money(123456, 'PLN', 2, 'pl') === "1234,56\u{00A0}PLN", 'money pl');
$signedOrder = LcmoMenuModel::sign($signed['order'], 'secret');
$roundTrip = LcmoMenuModel::decode(htmlspecialchars(LcmoMenuModel::json($signedOrder), ENT_QUOTES, 'UTF-8'));
check(LcmoMenuModel::verified($roundTrip, 'secret') && !LcmoMenuModel::verified($roundTrip, 'other') && !LcmoMenuModel::verified($signed['order'], 'secret'), 'order signature');
check(!LcmoMenuModel::verified(array_merge($signedOrder, ['total' => 1]), 'secret'), 'a changed order fails the signature');
foreach (['{"v":1,"total":1,"lines":{"a":"x"}}', '{"v":1,"total":1,"lines":[{"name":"x","qty":1,"extras":"x"}]}', '{"v":1,"total":"1","lines":[]}'] as $broken) {
    check(!LcmoMenuModel::wellFormed(json_decode($broken, true)) && !LcmoMenuModel::accepted($broken), 'malformed order refused');
}
check(LcmoMenuModel::wellFormed($signed['order']), 'priced order is well formed');
check(LcmoAdmin::guestText("Bez cukru;=1+1\n@x, -2 i a-b") === "Bez cukru;'=1+1\n'@x, '-2 i a-b", 'formulas after separators in notes');
check(LcmoMenuModel::accepted('') && !LcmoMenuModel::accepted('{"v":1,"lines":[],"total":0}') && !LcmoMenuModel::accepted('nonsense'), 'accepted');

// Translation tables have identical keys.
$tables = [];
foreach (LcmoI18n::LANGUAGES as $language) {
    $tables[$language] = require __DIR__ . '/../LimeControlMenuOrders/i18n/' . $language . '.php';
}
foreach ($tables as $language => $table) {
    check(array_keys($table) === array_keys($tables['en']), "i18n $language has the same keys in the same order as en: "
        . json_encode(array_values(array_diff(array_keys($tables['en']), array_keys($table)))) . json_encode(array_values(array_diff(array_keys($table), array_keys($tables['en'])))));
    foreach ($table as $key => $text) {
        preg_match_all('/\{[a-z]+\}/', $tables['en'][$key] ?? '', $want);
        preg_match_all('/\{[a-z]+\}/', $text, $have);
        $want = $want[0];
        $have = $have[0];
        sort($want);
        sort($have);
        check($want === $have, "i18n $language $key placeholders");
    }
}
foreach (LcmoMenuModel::ALLERGENS as $allergen) {
    check(isset($tables['pl']['g.allergen.' . $allergen]), 'allergen label ' . $allergen);
}
foreach (LcmoMenuModel::TAGS as $tag) {
    check(isset($tables['pl']['g.tag.' . $tag]), 'tag label ' . $tag);
}
foreach (LcmoMenuModel::ISSUES as $issue) {
    check(isset($tables['pl']['g.issue.' . $issue]), 'issue label ' . $issue);
}

echo $failures ? "$failures of $count checks failed\n" : "All $count model checks passed\n";
exit($failures ? 1 : 0);
