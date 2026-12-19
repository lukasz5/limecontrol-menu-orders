<?php
// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 LimeControl contributors

/** Interface strings for Polish, English and German. Other languages fall back to English. */
final class LcmoI18n
{
    const LANGUAGES = ['pl', 'en', 'de'];
    private static $tables = [];

    public static function code($language)
    {
        $code = strtolower(substr((string)$language, 0, 2));
        return in_array($code, self::LANGUAGES, true) ? $code : 'en';
    }

    public static function table($language)
    {
        $code = self::code($language);
        if (!isset(self::$tables[$code])) {
            $english = require __DIR__ . '/../i18n/en.php';
            self::$tables[$code] = $code === 'en' ? $english : array_merge($english, require __DIR__ . '/../i18n/' . $code . '.php');
        }
        return self::$tables[$code];
    }

    public static function t($key, array $params = [], $language = null)
    {
        if ($language === null) {
            $language = function_exists('App') ? App()->language : 'en';
        }
        $text = self::table($language)[$key] ?? $key;
        foreach ($params as $name => $value) {
            $text = str_replace('{' . $name . '}', (string)$value, $text);
        }
        return $text;
    }

    /** Strings for the guest page without the "g." prefix. */
    public static function guest($language)
    {
        $out = [];
        foreach (self::table($language) as $key => $text) {
            if (strpos($key, 'g.') === 0) {
                $out[substr($key, 2)] = $text;
            }
        }
        return $out;
    }

    /** Administration strings (everything except the guest strings). */
    public static function admin($language)
    {
        $out = [];
        foreach (self::table($language) as $key => $text) {
            if (strpos($key, 'g.') !== 0) {
                $out[$key] = $text;
            }
        }
        return $out;
    }
}
