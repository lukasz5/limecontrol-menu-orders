<?php
// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 LimeControl contributors

/**
 * Pure menu and pricing model. It has no LimeSurvey dependency so it can be unit tested
 * and reused by the JavaScript parity tests (tests/fixtures/pricing.json).
 * Prices are integers in minor currency units (for example grosze or cents).
 */
final class LcmoMenuModel
{
    const VERSION = 1;
    /** EU Regulation 1169/2011, Annex II, in the order of the annex. */
    const ALLERGENS = ['gluten', 'crustaceans', 'eggs', 'fish', 'peanuts', 'soy', 'milk', 'nuts',
        'celery', 'mustard', 'sesame', 'sulphites', 'lupin', 'molluscs'];
    const TAGS = ['vegetarian', 'vegan', 'gluten_free', 'lactose_free', 'alcohol', 'new', 'popular'];
    const MODES = ['onsite', 'takeaway'];
    const ISSUES = ['format', 'unavailable', 'quantity', 'limit', 'price', 'mode', 'table', 'note'];
    const MAX_PRICE = 10000000;
    const MAX_TOTAL = 1000000000;
    const CODE = '/^[A-Za-z0-9_-]{1,32}$/';
    const LANGUAGE = '/^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/';
    const IMAGE = '/^[A-Za-z0-9_\/-]{1,160}\.(jpe?g|png|webp|gif)$/i';
    const TABLE = '/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,23}$/u';

    /** Default settings for a new menu. */
    public static function emptyMenu($currency = 'PLN')
    {
        return ['v' => self::VERSION, 'currency' => $currency, 'decimals' => 2, 'modes' => ['onsite', 'takeaway'],
            'table' => ['required' => false, 'allowed' => '', 'signed' => false], 'notes' => true, 'noteMax' => 300,
            'maxQty' => 20, 'maxLines' => 40, 'notify' => [], 'info' => new stdClass(), 'categories' => []];
    }

    /**
     * Validate and normalise an author-supplied menu.
     * @param mixed $raw decoded JSON
     * @param string[] $languages survey languages
     * @return array{menu: array, errors: array<int, array{code: string, path: string}>}
     */
    public static function normalize($raw, array $languages, $maxBytes = 1048576)
    {
        $errors = [];
        $err = static function ($code, $path) use (&$errors) {
            $errors[] = ['code' => $code, 'path' => $path];
        };
        if (!is_array($raw) || ($raw['v'] ?? null) !== self::VERSION) {
            return ['menu' => self::emptyMenu(), 'errors' => [['code' => 'menu.version', 'path' => '']]];
        }
        $menu = self::emptyMenu();
        $currency = $raw['currency'] ?? 'PLN';
        if (!is_string($currency) || !preg_match('/^[A-Z]{3}$/', $currency)) {
            $err('menu.currency', 'currency');
        } else {
            $menu['currency'] = $currency;
        }
        $menu['decimals'] = self::int($raw['decimals'] ?? 2, 0, 3, 'menu.decimals', 'decimals', $err, 2);
        $modes = $raw['modes'] ?? [];
        $modes = is_array($modes) ? array_values(array_intersect(self::MODES, $modes)) : [];
        if (!$modes || count($modes) !== count(array_unique((array)($raw['modes'] ?? [])))) {
            $err('menu.modes', 'modes');
        }
        $menu['modes'] = $modes ?: ['onsite'];
        $table = is_array($raw['table'] ?? null) ? $raw['table'] : [];
        $allowed = $table['allowed'] ?? '';
        if (!is_string($allowed) || strlen($allowed) > 2000 || self::tableList($allowed) === null) {
            $err('menu.tables', 'table.allowed');
            $allowed = '';
        }
        $menu['table'] = ['required' => !empty($table['required']), 'allowed' => trim($allowed), 'signed' => !empty($table['signed'])];
        $menu['notes'] = !array_key_exists('notes', $raw) || !empty($raw['notes']);
        $menu['noteMax'] = self::int($raw['noteMax'] ?? 300, 0, 500, 'menu.limits', 'noteMax', $err, 300);
        $menu['maxQty'] = self::int($raw['maxQty'] ?? 20, 1, 99, 'menu.limits', 'maxQty', $err, 20);
        $menu['maxLines'] = self::int($raw['maxLines'] ?? 40, 1, 100, 'menu.limits', 'maxLines', $err, 40);
        $notify = $raw['notify'] ?? [];
        if (!is_array($notify) || count($notify) > 5) {
            $err('menu.notify', 'notify');
            $notify = [];
        }
        $menu['notify'] = [];
        foreach (array_values($notify) as $i => $address) {
            if (!is_string($address) || strlen($address) > 254 || !filter_var($address, FILTER_VALIDATE_EMAIL)) {
                $err('menu.notify', 'notify.' . $i);
            } else {
                $menu['notify'][] = $address;
            }
        }
        $menu['info'] = self::texts($raw['info'] ?? [], $languages, 600, false, 'info', $err);
        $categories = $raw['categories'] ?? null;
        if (!is_array($categories) || count($categories) > 30) {
            $err('menu.categories', 'categories');
            $categories = [];
        }
        $itemCodes = $categoryCodes = [];
        $itemCount = 0;
        foreach (array_values($categories) as $ci => $category) {
            $path = 'categories.' . $ci;
            if (!is_array($category)) {
                $err('menu.category', $path);
                continue;
            }
            $code = $category['code'] ?? null;
            if (!is_string($code) || !preg_match(self::CODE, $code) || isset($categoryCodes[$code])) {
                $err('menu.code', $path . '.code');
                $code = 'c' . $ci;
            }
            $categoryCodes[$code] = true;
            $outCategory = ['code' => $code, 'name' => self::texts($category['name'] ?? [], $languages, 120, true, $path . '.name', $err),
                'description' => self::texts($category['description'] ?? [], $languages, 600, false, $path . '.description', $err),
                'available' => !array_key_exists('available', $category) || !empty($category['available']), 'items' => []];
            $items = $category['items'] ?? [];
            if (!is_array($items) || count($items) > 100) {
                $err('menu.items', $path . '.items');
                $items = [];
            }
            foreach (array_values($items) as $ii => $item) {
                $itemCount++;
                $outCategory['items'][] = self::item($item, $languages, $path . '.items.' . $ii, $itemCodes, $err);
            }
            $menu['categories'][] = $outCategory;
        }
        if ($itemCount > 300) {
            $err('menu.items', 'categories');
        }
        if ($itemCount === 0) {
            $err('menu.empty', 'categories');
        }
        $menu['rev'] = self::revision($menu);
        if (strlen(self::json($menu)) > $maxBytes) {
            $err('menu.size', '');
        }
        return ['menu' => $menu, 'errors' => $errors];
    }

    private static function item($item, array $languages, $path, array &$codes, callable $err)
    {
        if (!is_array($item)) {
            $err('menu.item', $path);
            $item = [];
        }
        $code = $item['code'] ?? null;
        if (!is_string($code) || !preg_match(self::CODE, $code) || isset($codes[$code])) {
            $err('menu.code', $path . '.code');
            $code = 'i' . count($codes);
        }
        $codes[$code] = true;
        $out = ['code' => $code, 'name' => self::texts($item['name'] ?? [], $languages, 120, true, $path . '.name', $err),
            'description' => self::texts($item['description'] ?? [], $languages, 600, false, $path . '.description', $err),
            'price' => self::int($item['price'] ?? null, 0, self::MAX_PRICE, 'menu.price', $path . '.price', $err, 0),
            'available' => !array_key_exists('available', $item) || !empty($item['available'])];
        $image = $item['image'] ?? '';
        if ($image !== '' && (!is_string($image) || !preg_match(self::IMAGE, $image) || strpos($image, '..') !== false || $image[0] === '/')) {
            $err('menu.image', $path . '.image');
            $image = '';
        }
        $out['image'] = $image;
        $out['imageAlt'] = self::texts($item['imageAlt'] ?? [], $languages, 200, false, $path . '.imageAlt', $err);
        foreach (['allergens' => self::ALLERGENS, 'tags' => self::TAGS] as $key => $allowed) {
            $values = $item[$key] ?? [];
            if (!is_array($values) || array_diff($values, $allowed)) {
                $err('menu.' . $key, $path . '.' . $key);
                $values = is_array($values) ? array_intersect($allowed, $values) : [];
            }
            // Keep the canonical annex order regardless of input order.
            $out[$key] = array_values(array_intersect($allowed, $values));
        }
        $out['spicy'] = self::int($item['spicy'] ?? 0, 0, 3, 'menu.spicy', $path . '.spicy', $err, 0);
        foreach (['variants' => 10, 'extras' => 20] as $key => $max) {
            $list = $item[$key] ?? [];
            if (!is_array($list) || count($list) > $max) {
                $err('menu.' . $key, $path . '.' . $key);
                $list = [];
            }
            $out[$key] = [];
            $seen = [];
            foreach (array_values($list) as $i => $option) {
                $optionPath = $path . '.' . $key . '.' . $i;
                if (!is_array($option)) {
                    $err('menu.option', $optionPath);
                    continue;
                }
                $optionCode = $option['code'] ?? null;
                if (!is_string($optionCode) || !preg_match(self::CODE, $optionCode) || isset($seen[$optionCode])) {
                    $err('menu.code', $optionPath . '.code');
                    $optionCode = 'o' . $i;
                }
                $seen[$optionCode] = true;
                $out[$key][] = ['code' => $optionCode,
                    'name' => self::texts($option['name'] ?? [], $languages, 80, true, $optionPath . '.name', $err),
                    'price' => self::int($option['price'] ?? null, 0, self::MAX_PRICE, 'menu.price', $optionPath . '.price', $err, 0),
                    'available' => !array_key_exists('available', $option) || !empty($option['available'])];
            }
        }
        if (count($out['variants']) === 1) {
            $err('menu.variants', $path . '.variants');
        }
        $maxExtras = $item['maxExtras'] ?? count($out['extras']);
        $out['maxExtras'] = self::int($maxExtras, 0, 20, 'menu.extras', $path . '.maxExtras', $err, count($out['extras']));
        return $out;
    }

    private static function int($value, $min, $max, $code, $path, callable $err, $fallback)
    {
        if (is_string($value) && preg_match('/^-?[0-9]{1,10}$/', $value)) {
            $value = (int)$value;
        }
        if (!is_int($value) || $value < $min || $value > $max) {
            $err($code, $path);
            return $fallback;
        }
        return $value;
    }

    private static function texts($map, array $languages, $max, $required, $path, callable $err)
    {
        $out = [];
        if (is_string($map)) {
            $map = [$languages[0] ?? 'en' => $map];
        }
        if (!is_array($map)) {
            $err('menu.text', $path);
            $map = [];
        }
        foreach ($map as $language => $text) {
            if (!is_string($language) || !preg_match(self::LANGUAGE, $language) || !is_string($text)) {
                $err('menu.text', $path);
                continue;
            }
            $text = self::clean($text, true);
            if ($text === '') {
                continue;
            }
            if (mb_strlen($text, 'UTF-8') > $max) {
                $err('menu.length', $path . '.' . $language);
                $text = mb_substr($text, 0, $max, 'UTF-8');
            }
            if (!$languages || in_array($language, $languages, true)) {
                $out[$language] = $text;
            }
        }
        if ($required && !$out) {
            $err('menu.name', $path);
        }
        return $out ?: new stdClass();
    }

    /** Remove control characters (except new lines when allowed) and normalise spaces. */
    public static function clean($text, $multiline = false)
    {
        $text = (string)$text;
        if (!mb_check_encoding($text, 'UTF-8')) {
            return '';
        }
        $text = str_replace(["\r\n", "\r"], "\n", $text);
        $text = preg_replace($multiline ? '/[\x00-\x09\x0B-\x1F\x7F-\x{9F}\x{200B}-\x{200F}\x{202A}-\x{202E}\x{2066}-\x{2069}]/u'
            : '/[\x00-\x1F\x7F-\x{9F}\x{200B}-\x{200F}\x{202A}-\x{202E}\x{2066}-\x{2069}]/u', $multiline ? '' : ' ', $text);
        $text = preg_replace("/\n{3,}/", "\n\n", (string)$text);
        return trim((string)$text);
    }

    public static function revision(array $menu)
    {
        unset($menu['rev']);
        return substr(hash('sha256', self::json($menu)), 0, 12);
    }

    public static function json($value)
    {
        return json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION);
    }

    /**
     * Parse an allowed tables list such as "1-20, Bar, Terrace 2".
     * @return string[]|null null when the specification is invalid; empty array means "any table".
     */
    public static function tableList($spec)
    {
        $out = [];
        foreach (preg_split('/[,;\n]+/', (string)$spec) as $token) {
            $token = trim($token);
            if ($token === '') {
                continue;
            }
            if (preg_match('/^([0-9]{1,4})\s*-\s*([0-9]{1,4})$/', $token, $m)) {
                $from = (int)$m[1];
                $to = (int)$m[2];
                if ($from > $to || $to - $from > 500) {
                    return null;
                }
                for ($n = $from; $n <= $to; $n++) {
                    $out[(string)$n] = true;
                }
            } elseif (preg_match(self::TABLE, $token)) {
                $out[$token] = true;
            } else {
                return null;
            }
            if (count($out) > 1000) {
                return null;
            }
        }
        return array_map('strval', array_keys($out));
    }

    public static function validTable(array $menu, $table)
    {
        if (!is_string($table) || !preg_match(self::TABLE, $table)) {
            return false;
        }
        $list = self::tableList($menu['table']['allowed'] ?? '');
        return $list !== null && (!$list || in_array($table, $list, true));
    }

    /** Localised text with fallback to the base language and then to any language. */
    public static function text($map, $language, $base = '')
    {
        if (is_string($map)) {
            return $map;
        }
        $map = (array)$map;
        foreach ([$language, strtok((string)$language, '-'), $base] as $candidate) {
            if ($candidate !== '' && $candidate !== false && isset($map[$candidate]) && $map[$candidate] !== '') {
                return $map[$candidate];
            }
        }
        foreach ($map as $text) {
            if (is_string($text) && $text !== '') {
                return $text;
            }
        }
        return '';
    }

    /** Index items by code for pricing. */
    public static function index(array $menu)
    {
        $index = [];
        foreach ($menu['categories'] ?? [] as $category) {
            foreach ($category['items'] ?? [] as $item) {
                $item['_category'] = $category['code'];
                $item['_categoryAvailable'] = !empty($category['available']);
                $index[$item['code']] = $item;
            }
        }
        return $index;
    }

    /**
     * Price a client payload against the menu. The client never supplies prices: it sends codes,
     * quantities and the total it displayed ("expect"), which is used only to detect stale pages.
     *
     * @param mixed $payload decoded client JSON
     * @param array $context language, base, table => [value, source] captured from the link
     * @return array{order: ?array, issues: string[]}
     */
    public static function price(array $menu, $payload, array $context = [])
    {
        $language = (string)($context['language'] ?? 'en');
        $base = (string)($context['base'] ?? '');
        $issues = [];
        $issue = static function ($code) use (&$issues) {
            $issues[$code] = true;
        };
        if (!is_array($payload) || ($payload['v'] ?? null) !== self::VERSION || !is_array($payload['lines'] ?? null)) {
            // Keep an explicit rejected order so the validation stops the guest instead of storing an empty answer.
            return ['order' => ['v' => self::VERSION, 'rev' => (string)($menu['rev'] ?? ''), 'lines' => [], 'count' => 0, 'total' => 0,
                'issues' => ['format']], 'issues' => ['format']];
        }
        $index = self::index($menu);
        $maxQty = (int)($menu['maxQty'] ?? 20);
        $maxLines = (int)($menu['maxLines'] ?? 40);
        $lines = [];
        $rawLines = $payload['lines'];
        if (count($rawLines) > $maxLines * 2) {
            $issue('limit');
            $rawLines = array_slice($rawLines, 0, $maxLines * 2);
        }
        foreach ($rawLines as $raw) {
            if (!is_array($raw) || !is_string($raw['i'] ?? null)) {
                $issue('format');
                continue;
            }
            $qty = $raw['q'] ?? null;
            if (!is_int($qty) || $qty < 1) {
                $issue('format');
                continue;
            }
            $item = $index[$raw['i']] ?? null;
            if (!$item || !$item['available'] || !$item['_categoryAvailable']) {
                $issue('unavailable');
                continue;
            }
            $unit = $item['price'];
            $variant = null;
            $requested = $raw['vr'] ?? null;
            if ($item['variants']) {
                foreach ($item['variants'] as $candidate) {
                    if ($candidate['code'] === $requested) {
                        $variant = $candidate;
                    }
                }
                if (!$variant) {
                    $issue(is_string($requested) ? 'unavailable' : 'format');
                    continue;
                }
                if (!$variant['available']) {
                    $issue('unavailable');
                    continue;
                }
                $unit = $variant['price'];
            } elseif ($requested !== null && $requested !== '') {
                $issue('format');
                continue;
            }
            $requestedExtras = $raw['x'] ?? [];
            if (!is_array($requestedExtras) || count($requestedExtras) !== count(array_unique(array_filter($requestedExtras, 'is_string')))) {
                $issue('format');
                continue;
            }
            $extras = [];
            $missing = false;
            // Preserve the menu order of extras so equal configurations merge and render identically.
            $wanted = array_flip($requestedExtras);
            foreach ($item['extras'] as $extra) {
                if (isset($wanted[$extra['code']])) {
                    unset($wanted[$extra['code']]);
                    if (!$extra['available']) {
                        $missing = true;
                    }
                    $extras[] = $extra;
                }
            }
            if ($wanted || $missing) {
                $issue('unavailable');
                continue;
            }
            if (count($extras) > $item['maxExtras']) {
                $issue('limit');
                continue;
            }
            foreach ($extras as $extra) {
                $unit += $extra['price'];
            }
            $key = $item['code'] . '|' . ($variant['code'] ?? '') . '|' . implode(',', array_column($extras, 'code'));
            if (!isset($lines[$key])) {
                if (count($lines) >= $maxLines) {
                    $issue('limit');
                    continue;
                }
                $line = ['item' => $item['code'], 'category' => $item['_category'], 'name' => self::text($item['name'], $language, $base)];
                if ($variant) {
                    $line['variant'] = $variant['code'];
                    $line['variantName'] = self::text($variant['name'], $language, $base);
                }
                $line['extras'] = [];
                foreach ($extras as $extra) {
                    $line['extras'][] = ['code' => $extra['code'], 'name' => self::text($extra['name'], $language, $base), 'price' => $extra['price']];
                }
                $line['qty'] = 0;
                $line['unit'] = $unit;
                $lines[$key] = $line;
            }
            $lines[$key]['qty'] += $qty;
            if ($lines[$key]['qty'] > $maxQty) {
                $lines[$key]['qty'] = $maxQty;
                $issue('quantity');
            }
        }
        $total = $count = 0;
        foreach ($lines as &$line) {
            $line['total'] = $line['unit'] * $line['qty'];
            $total += $line['total'];
            $count += $line['qty'];
        }
        unset($line);
        if ($total > self::MAX_TOTAL) {
            $issue('limit');
        }
        $modes = $menu['modes'] ?? ['onsite'];
        $mode = $payload['mode'] ?? null;
        if (!in_array($mode, $modes, true)) {
            if (count($modes) === 1 && ($mode === null || $mode === '')) {
                $mode = $modes[0];
            } else {
                $issue('mode');
                $mode = null;
            }
        }
        $table = null;
        $tableSource = null;
        $linked = $context['table'] ?? null;
        if (is_array($linked) && isset($linked['value']) && self::validTable($menu, $linked['value'])
            && (empty($menu['table']['signed']) || ($linked['source'] ?? '') === 'signed')) {
            $table = $linked['value'];
            $tableSource = $linked['source'] ?? 'link';
        } elseif (empty($menu['table']['signed'])) {
            $typed = $payload['table'] ?? null;
            if (is_string($typed) && trim($typed) !== '') {
                $typed = self::clean($typed);
                if (self::validTable($menu, $typed)) {
                    $table = $typed;
                    $tableSource = 'guest';
                } else {
                    $issue('table');
                }
            }
        }
        if ($mode === 'onsite' && !empty($menu['table']['required']) && $table === null) {
            $issue('table');
        }
        $note = '';
        if (!empty($menu['notes']) && isset($payload['note'])) {
            if (!is_string($payload['note'])) {
                $issue('format');
            } else {
                $note = self::clean($payload['note'], true);
                $max = (int)($menu['noteMax'] ?? 300);
                if (mb_strlen($note, 'UTF-8') > $max) {
                    $note = mb_substr($note, 0, $max, 'UTF-8');
                    $issue('note');
                }
            }
        }
        if ($lines && ($payload['expect'] ?? null) !== $total) {
            $issue('price');
        }
        if (!$lines && !$issues) {
            return ['order' => null, 'issues' => []];
        }
        $order = ['v' => self::VERSION, 'rev' => (string)($menu['rev'] ?? ''), 'lang' => $language,
            'currency' => (string)($menu['currency'] ?? 'PLN'), 'decimals' => (int)($menu['decimals'] ?? 2),
            'mode' => $mode, 'table' => $table, 'tableSource' => $tableSource, 'note' => $note,
            'lines' => array_values($lines), 'count' => $count, 'total' => $total];
        $issues = array_values(array_intersect(self::ISSUES, array_keys($issues)));
        if ($issues) {
            $order['issues'] = $issues;
        }
        return ['order' => $order, 'issues' => $issues];
    }

    /** Decode a stored or posted value. LimeSurvey may HTML-escape text values once in ExpressionScript. */
    public static function decode($raw)
    {
        if (!is_string($raw) || $raw === '' || strlen($raw) > 262144) {
            return null;
        }
        $value = json_decode($raw, true, 16);
        if (!is_array($value)) {
            $value = json_decode(html_entity_decode($raw, ENT_QUOTES | ENT_HTML5, 'UTF-8'), true, 16);
        }
        return is_array($value) ? $value : null;
    }

    /** True for an accepted server-side order, used by the ExpressionScript validation. */
    public static function accepted($raw)
    {
        if ($raw === null || $raw === '') {
            return true;
        }
        $order = self::decode((string)$raw);
        return self::wellFormed($order) && ($order['v'] ?? null) === self::VERSION && empty($order['issues']);
    }

    /** True when a decoded order has the shape written by price(), so the board, e-mail and export can rely on it. */
    public static function wellFormed($order)
    {
        $isList = static function ($value) {
            return is_array($value) && array_keys($value) === array_keys(array_keys($value));
        };
        $isText = static function ($value) {
            return $value === null || is_string($value);
        };
        if (!is_array($order) || !is_int($order['total'] ?? null) || !$isList($order['lines'] ?? null) || !$order['lines']
            || count($order['lines']) > 200 || !$isText($order['note'] ?? null) || !$isText($order['table'] ?? null)
            || !$isText($order['mode'] ?? null) || !$isText($order['currency'] ?? null) || !$isList($order['issues'] ?? [])) {
            return false;
        }
        foreach ($order['lines'] as $line) {
            if (!is_array($line) || !is_string($line['item'] ?? null) || !is_string($line['name'] ?? null)
                || !is_int($line['qty'] ?? null) || !is_int($line['unit'] ?? null) || !is_int($line['total'] ?? null)
                || !$isText($line['category'] ?? null) || !$isText($line['variant'] ?? null) || !$isText($line['variantName'] ?? null)
                || !$isList($line['extras'] ?? [])) {
                return false;
            }
            foreach ($line['extras'] ?? [] as $extra) {
                if (!is_array($extra) || !is_string($extra['code'] ?? null) || !is_string($extra['name'] ?? null)) {
                    return false;
                }
            }
        }
        return true;
    }

    /** Add a signature that proves this installation priced the order. */
    public static function sign(array $order, $secret)
    {
        unset($order['sig']);
        $order['sig'] = substr(hash_hmac('sha256', 'order|' . self::json($order), (string)$secret), 0, 32);
        return $order;
    }

    public static function verified($order, $secret)
    {
        return is_array($order) && is_string($order['sig'] ?? null) && hash_equals(self::sign($order, $secret)['sig'], $order['sig']);
    }

    /** Convert a canonical order back into the compact client cart representation. */
    public static function cart(array $order)
    {
        $lines = [];
        foreach ($order['lines'] ?? [] as $line) {
            if (is_array($line) && isset($line['item'], $line['qty'])) {
                $lines[] = ['i' => (string)$line['item'], 'vr' => $line['variant'] ?? null,
                    'x' => array_column($line['extras'] ?? [], 'code'), 'q' => (int)$line['qty']];
            }
        }
        return ['v' => self::VERSION, 'lines' => $lines, 'note' => (string)($order['note'] ?? ''),
            'mode' => $order['mode'] ?? null, 'table' => ($order['tableSource'] ?? null) === 'guest' ? (string)($order['table'] ?? '') : ''];
    }

    /** Format minor units as a decimal string with a dot, for CSV and machine use. */
    public static function decimal($minor, $decimals)
    {
        $minor = (int)$minor;
        $decimals = (int)$decimals;
        if ($decimals === 0) {
            return (string)$minor;
        }
        $sign = $minor < 0 ? '-' : '';
        $minor = abs($minor);
        $factor = 10 ** $decimals;
        return $sign . intdiv($minor, $factor) . '.' . str_pad((string)($minor % $factor), $decimals, '0', STR_PAD_LEFT);
    }

    /** Human readable money for e-mails: comma decimal separator except for English. */
    public static function money($minor, $currency, $decimals, $language)
    {
        $value = self::decimal($minor, $decimals);
        if (strpos((string)$language, 'en') !== 0) {
            $value = str_replace('.', ',', $value);
        }
        return $value . "\u{00A0}" . $currency;
    }

    /** One line per position, e.g. "2 × Cappuccino (Large; oat milk)". */
    public static function lineLabel(array $line)
    {
        $details = [];
        if (!empty($line['variantName'])) {
            $details[] = $line['variantName'];
        }
        foreach ($line['extras'] ?? [] as $extra) {
            $details[] = '+ ' . ($extra['name'] ?? $extra['code'] ?? '');
        }
        return ($line['qty'] ?? 0) . " \u{00D7} " . ($line['name'] ?? $line['item'] ?? '') . ($details ? ' (' . implode('; ', $details) . ')' : '');
    }

    /** Plain-text receipt used in e-mails and the "summary" CSV column. */
    public static function summary(array $order, array $labels, $language)
    {
        $rows = [];
        foreach ($order['lines'] ?? [] as $line) {
            $rows[] = self::lineLabel($line) . ' = ' . self::money($line['total'] ?? 0, $order['currency'] ?? '', $order['decimals'] ?? 2, $language);
        }
        $rows[] = ($labels['total'] ?? 'Total') . ': ' . self::money($order['total'] ?? 0, $order['currency'] ?? '', $order['decimals'] ?? 2, $language);
        return implode("\n", $rows);
    }

    /** Restrict a menu to one language for the guest view, dropping unavailable categories. */
    public static function localize(array $menu, $language, $base)
    {
        $out = ['currency' => $menu['currency'], 'decimals' => $menu['decimals'], 'modes' => $menu['modes'],
            'notes' => $menu['notes'], 'noteMax' => $menu['noteMax'], 'maxQty' => $menu['maxQty'], 'maxLines' => $menu['maxLines'],
            'rev' => $menu['rev'] ?? '', 'info' => self::text($menu['info'] ?? [], $language, $base),
            'table' => ['required' => !empty($menu['table']['required']), 'signed' => !empty($menu['table']['signed']),
                'allowed' => self::tableList($menu['table']['allowed'] ?? '') ?: []],
            'categories' => []];
        foreach ($menu['categories'] as $category) {
            if (!$category['available']) {
                continue;
            }
            $items = [];
            foreach ($category['items'] as $item) {
                $copy = ['code' => $item['code'], 'name' => self::text($item['name'], $language, $base),
                    'description' => self::text($item['description'], $language, $base), 'price' => $item['price'],
                    'available' => $item['available'], 'image' => $item['image'], 'imageAlt' => self::text($item['imageAlt'], $language, $base),
                    'allergens' => $item['allergens'], 'tags' => $item['tags'], 'spicy' => $item['spicy'], 'maxExtras' => $item['maxExtras'],
                    'variants' => [], 'extras' => []];
                foreach (['variants', 'extras'] as $key) {
                    foreach ($item[$key] as $option) {
                        $copy[$key][] = ['code' => $option['code'], 'name' => self::text($option['name'], $language, $base),
                            'price' => $option['price'], 'available' => $option['available']];
                    }
                }
                $items[] = $copy;
            }
            $out['categories'][] = ['code' => $category['code'], 'name' => self::text($category['name'], $language, $base),
                'description' => self::text($category['description'], $language, $base), 'items' => $items];
        }
        return $out;
    }

    /** Signature for a table link: first 16 hex characters of HMAC-SHA256. */
    public static function tableSignature($secret, $sid, $table)
    {
        return substr(hash_hmac('sha256', (int)$sid . '|' . $table, (string)$secret), 0, 16);
    }

    /**
     * Toggle the availability of an item, variant or extra.
     * @return array|null the updated menu or null when the target does not exist
     */
    public static function setAvailability(array $menu, $kind, $item, $option, $available)
    {
        $found = false;
        foreach ($menu['categories'] as &$category) {
            if ($kind === 'category' && $category['code'] === $item) {
                $category['available'] = (bool)$available;
                $found = true;
            }
            foreach ($category['items'] as &$entry) {
                if ($entry['code'] !== $item) {
                    continue;
                }
                if ($kind === 'item') {
                    $entry['available'] = (bool)$available;
                    $found = true;
                } elseif ($kind === 'variant' || $kind === 'extra') {
                    foreach ($entry[$kind . 's'] as &$choice) {
                        if ($choice['code'] === $option) {
                            $choice['available'] = (bool)$available;
                            $found = true;
                        }
                    }
                    unset($choice);
                }
            }
            unset($entry);
        }
        unset($category);
        if (!$found) {
            return null;
        }
        $menu['rev'] = self::revision($menu);
        return $menu;
    }
}
