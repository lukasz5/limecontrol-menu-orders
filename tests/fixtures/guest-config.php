<?php
// SPDX-License-Identifier: GPL-2.0-or-later
// Builds the guest view configuration exactly like LimeControlMenuOrders::beforeQuestionRender for the browser test.
// Usage: php guest-config.php '{"language":"pl","table":null,"issues":[],"cart":null,"signed":false}'
require __DIR__ . '/../../LimeControlMenuOrders/src/MenuModel.php';
require __DIR__ . '/../../LimeControlMenuOrders/src/I18n.php';

$options = json_decode($argv[1] ?? '{}', true) ?: [];
$language = $options['language'] ?? 'pl';
$sample = json_decode(file_get_contents(__DIR__ . '/../../LimeControlMenuOrders/assets/sample-menu.json'), true);
if (!empty($options['signed'])) {
    $sample['table']['signed'] = true;
}
$sample['categories'][0]['items'][0]['image'] = 'espresso.png';
$menu = LcmoMenuModel::normalize($sample, ['pl', 'en', 'de'])['menu'];
echo json_encode(['field' => '123456X1X1', 'question' => 'ORDER', 'language' => $language,
    'menu' => LcmoMenuModel::localize($menu, $language, 'pl'), 'imageBase' => './',
    'cart' => $options['cart'] ?? null, 'issues' => $options['issues'] ?? [], 'table' => $options['table'] ?? null,
    'text' => LcmoI18n::guest($language)], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP);
