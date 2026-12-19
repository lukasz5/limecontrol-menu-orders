<?php
// SPDX-License-Identifier: GPL-2.0-or-later
// Prints the localised sample menu and the server pricing results for tests/menu.test.cjs.
require __DIR__ . '/../../LimeControlMenuOrders/src/MenuModel.php';

$languages = ['pl', 'en', 'de'];
$sample = json_decode(file_get_contents(__DIR__ . '/../../LimeControlMenuOrders/assets/sample-menu.json'), true);
$menu = LcmoMenuModel::normalize($sample, $languages)['menu'];
$cases = json_decode(file_get_contents(__DIR__ . '/pricing.json'), true);
$out = ['menus' => [], 'results' => []];
foreach ($languages as $language) {
    $out['menus'][$language] = LcmoMenuModel::localize($menu, $language, 'pl');
    foreach ($cases as $case) {
        $context = ($case['context'] ?? []) + ['language' => $language, 'base' => 'pl'];
        $context['language'] = $language;
        $out['results'][$language][] = LcmoMenuModel::price($menu, $case['payload'], $context);
    }
}
echo json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
