<?php
// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 LimeControl contributors
//
// This program is free software; you can redistribute it and/or modify it under the terms of the
// GNU General Public License as published by the Free Software Foundation; either version 2 of the
// License, or (at your option) any later version. See the LICENSE file for details.

require_once __DIR__ . '/src/MenuModel.php';
require_once __DIR__ . '/src/I18n.php';
require_once __DIR__ . '/src/Survey.php';
require_once __DIR__ . '/src/OrderStore.php';
require_once __DIR__ . '/src/Admin.php';

/**
 * Interactive menu and table ordering for bars, cafés and restaurants, stored in survey responses.
 */
class LimeControlMenuOrders extends PluginBase
{
    protected static $name = 'LimeControlMenuOrders';
    protected static $description = 'Interactive menu and table ordering stored in survey responses.';
    protected $storage = 'DbStorage';

    protected $settings = [
        'retentionDays' => ['type' => 'int', 'label' => 'Ticket retention (days)', 'default' => 90,
            'help' => 'Order tickets on the staff board are removed after this many days. Survey responses are not affected.'],
    ];

    /** Signing secret for the static ExpressionScript callback, read once per request. */
    private static $instance;

    public function init()
    {
        self::$instance = $this;
        foreach (['beforeActivate', 'beforeDeactivate', 'newQuestionAttributes', 'ExpressionManagerStart', 'beforeSurveyPage',
            'beforeQuestionRender', 'afterSurveyComplete', 'beforeSurveyActivate', 'afterSurveyDelete', 'beforeToolsMenuRender', 'newDirectRequest'] as $event) {
            $this->subscribe($event);
        }
    }

    public function getPluginSettings($getValues = true)
    {
        $settings = parent::getPluginSettings($getValues);
        $language = App()->language;
        $labels = ['pl' => ['Przechowywanie zgłoszeń (dni)', 'Zgłoszenia na liście obsługi są usuwane po tylu dniach. Odpowiedzi ankiety pozostają bez zmian.'],
            'de' => ['Aufbewahrung der Bestellkarten (Tage)', 'Karten auf der Bestellliste werden nach so vielen Tagen entfernt. Umfrageantworten bleiben unverändert.']];
        $code = LcmoI18n::code($language);
        if (isset($labels[$code], $settings['retentionDays'])) {
            $settings['retentionDays']['label'] = $labels[$code][0];
            $settings['retentionDays']['help'] = $labels[$code][1];
        }
        return $settings;
    }

    public function beforeActivate()
    {
        LcmoOrderStore::ensure();
        $this->secret();
    }

    public function beforeDeactivate()
    {
        $inUse = App()->db->createCommand()->select('a.qid')->from('{{question_attributes}} a')
            ->where('a.attribute=:name AND a.value LIKE :function', [':name' => 'em_validation_q', ':function' => '%lcmoValid(%'])
            ->limit(1)->queryScalar();
        if ($inUse !== false) {
            $this->getEvent()->set('success', false);
            $this->getEvent()->set('message', LcmoI18n::t('detachFirst'));
        }
    }

    /** Installation secret for signed table links, created on first use. */
    public function secret()
    {
        $secret = $this->get('secret');
        if (!is_string($secret) || strlen($secret) < 32) {
            $secret = bin2hex(random_bytes(32));
            $this->set('secret', $secret);
        }
        return $secret;
    }

    public function retentionDays()
    {
        $days = (int)$this->get('retentionDays', null, null, 90);
        return max(0, min(3650, $days));
    }

    public function newQuestionAttributes()
    {
        // LimeSurvey renders every attribute in the question editor, also hidden ones, and has no view for "none" (HTTP 500).
        // A button group without options is a valid type that renders no input, so saving the question leaves the menu alone.
        $this->getEvent()->append('questionAttributes', [LcmoSurvey::ATTRIBUTE => [
            'types' => 'U', 'category' => 'LimeControl', 'sortorder' => 900, 'inputtype' => 'buttongroup', 'options' => [],
            'hidden' => true, 'default' => '',
            'i18n' => false, 'expression' => 0, 'xssfilter' => false, 'caption' => 'LimeControl menu',
            'help' => 'Managed by the LimeControl menu editor.',
        ]]);
    }

    public function ExpressionManagerStart()
    {
        $this->getEvent()->append('functions', ['lcmoValid' => [
            '\\LimeControlMenuOrders::validateExpression', 'lcmoValid',
            'Accept only orders priced by the LimeControl menu plugin', 'boolean lcmoValid(answer)', '', 1,
        ]]);
    }

    /** ExpressionScript validation: the stored value must be a server-priced, server-signed order without open issues. */
    public static function validateExpression($raw)
    {
        $raw = is_scalar($raw) ? (string)$raw : '';
        if ($raw === '') {
            return true;
        }
        return self::$instance !== null && LcmoMenuModel::accepted($raw)
            && LcmoMenuModel::verified(LcmoMenuModel::decode($raw), self::$instance->secret());
    }

    /** Table number captured from the start link, kept for the whole interview. */
    public static function linkedTable($sid)
    {
        $value = $_SESSION['lcmo_table_' . (int)$sid] ?? null;
        return is_array($value) ? $value : null;
    }

    private function captureTable($sid)
    {
        $request = App()->request;
        $table = $request->getQuery('table');
        $key = 'lcmo_table_' . $sid;
        if (is_string($table) && $table !== '') {
            $table = LcmoMenuModel::clean($table);
            if (!preg_match(LcmoMenuModel::TABLE, $table)) {
                unset($_SESSION[$key]);
                return;
            }
            $signature = $request->getQuery('tsig');
            $source = is_string($signature) && hash_equals(LcmoMenuModel::tableSignature($this->secret(), $sid, $table), $signature)
                ? 'signed' : 'link';
            $_SESSION[$key] = ['value' => $table, 'source' => $source];
        } elseif ($request->getQuery('newtest') === 'Y') {
            unset($_SESSION[$key]);
        }
    }

    public function beforeSurveyPage()
    {
        $sid = (int)$this->getEvent()->get('surveyId');
        if (!$sid) {
            return;
        }
        $this->captureTable($sid);
        $ctx = LcmoSurvey::get($sid);
        $codes = $ctx->menuCodes();
        foreach ($codes as $code) {
            // LimeSurvey pre-fills answers from the address. An order may only arrive through the priced POST field.
            unset($_GET[$code], $_GET[$ctx->fieldName($code)]);
        }
        if (!App()->request->isPostRequest) {
            return;
        }
        foreach ($codes as $code) {
            $field = $ctx->fieldName($code);
            if ($field === '' || !array_key_exists($field, $_POST)) {
                continue;
            }
            $raw = $_POST[$field];
            if ($raw === '' || $raw === null) {
                continue;
            }
            $menu = $ctx->menu($code);
            $payload = is_string($raw) && strlen($raw) <= 65536 ? json_decode($raw, true, 16) : null;
            $result = $menu ? LcmoMenuModel::price($menu, $payload, ['language' => $ctx->language, 'base' => $ctx->base,
                'table' => self::linkedTable($sid)]) : ['order' => ['v' => 1, 'lines' => [], 'issues' => ['format']]];
            // Replace the posted value before LimeSurvey stores it: prices always come from the server menu.
            $_POST[$field] = $result['order'] === null ? '' : LcmoMenuModel::json(LcmoMenuModel::sign($result['order'], $this->secret()));
        }
    }

    public function beforeQuestionRender()
    {
        $event = $this->getEvent();
        if ($event->get('type') !== 'U') {
            return;
        }
        $sid = (int)$event->get('surveyId');
        $code = (string)$event->get('code');
        $ctx = LcmoSurvey::get($sid);
        if (!in_array($code, $ctx->menuCodes(), true)) {
            return;
        }
        $menu = $ctx->menu($code);
        $text = LcmoI18n::guest($ctx->language);
        if (!$menu) {
            $event->set('answers', CHtml::tag('p', ['class' => 'lcmo-alert', 'role' => 'alert'], CHtml::encode($text['invalidMenu'])));
            return;
        }
        $field = $ctx->fieldName($code);
        $stored = LcmoMenuModel::decode((string)($ctx->currentValues()[$field] ?? ''));
        $linked = self::linkedTable($sid);
        $lockedTable = $linked && LcmoMenuModel::validTable($menu, $linked['value'])
            && (empty($menu['table']['signed']) || $linked['source'] === 'signed');
        $config = ['field' => $field, 'question' => $code, 'language' => $ctx->language,
            'menu' => LcmoMenuModel::localize($menu, $ctx->language, $ctx->base), 'imageBase' => $ctx->imageUrl(),
            'cart' => $stored ? LcmoMenuModel::cart($stored) : null, 'issues' => array_values((array)($stored['issues'] ?? [])),
            'table' => $lockedTable ? $linked['value'] : null, 'text' => $text];
        $assets = App()->assetManager->publish(__DIR__ . '/assets');
        App()->clientScript->registerScript('lcmoValid', 'window.lcmoValid=window.lcmoValid||function(){return true;};', CClientScript::POS_HEAD);
        App()->clientScript->registerCssFile($assets . '/menu.css');
        App()->clientScript->registerScriptFile($assets . '/menu.js', CClientScript::POS_END);
        $json = json_encode($config, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP | JSON_INVALID_UTF8_SUBSTITUTE);
        $event->set('answers', CHtml::tag('div', ['class' => 'lcmo', 'data-lcmo-question' => $code],
            CHtml::tag('script', ['type' => 'application/json', 'class' => 'lcmo-config'], $json)
            . '<noscript><p class="lcmo-alert" role="alert">' . CHtml::encode($text['noscript']) . '</p></noscript>'
            . CHtml::tag('div', ['class' => 'lcmo-native'], $event->get('answers'))));
    }

    public function afterSurveyComplete()
    {
        $event = $this->getEvent();
        $sid = (int)$event->get('surveyId');
        $srid = (int)$event->get('responseId');
        if (!$sid || !$srid) {
            return;
        }
        $ctx = LcmoSurvey::get($sid);
        $codes = $ctx->menuCodes();
        if (!$codes) {
            return;
        }
        $response = Response::model($sid)->findByPk($srid);
        if (!$response) {
            return;
        }
        foreach ($codes as $code) {
            $field = $ctx->fieldName($code);
            $order = $field !== '' ? LcmoMenuModel::decode($this->answer($ctx, $code, (string)$response->getAttribute($field))) : null;
            if (!$order) {
                continue;
            }
            if (!LcmoMenuModel::verified($order, $this->secret())) {
                // LimeSurvey and an old "utf8" connection can drop characters on the way to the database (emoji, C1 controls).
                // The session still holds the exact order that passed the validation a moment ago.
                $copy = LcmoMenuModel::decode((string)($ctx->currentValues()[$field] ?? ''));
                if (LcmoMenuModel::verified($copy, $this->secret())) {
                    $order = $copy;
                }
            }
            if (!LcmoMenuModel::wellFormed($order) || !LcmoMenuModel::verified($order, $this->secret())) {
                $this->log('Order in response ' . $srid . ' of survey ' . $sid . ' was not priced by this server and was ignored.', CLogger::LEVEL_WARNING);
                continue;
            }
            $id = LcmoOrderStore::add($sid, $srid, (int)$ctx->questions[$code]['qid'], $order, null, $ctx->encrypted($code));
            $menu = $ctx->menu($code);
            if ($id && $menu && $menu['notify']) {
                $this->notify($ctx, $menu['notify'], $srid, $order);
            }
        }
        LcmoOrderStore::purge($sid, $this->retentionDays());
    }

    /**
     * Plain text of a stored answer. Response::decrypt() skips the answers saved in the same request,
     * so an encrypted order has to be decrypted on its own.
     */
    private function answer(LcmoSurvey $ctx, $code, $stored)
    {
        if ($stored === '' || !$ctx->encrypted($code)) {
            return $stored;
        }
        try {
            return LSActiveRecord::decryptSingle($stored);
        } catch (Throwable $error) {
            $this->log('Encrypted order could not be read in survey ' . $ctx->sid . '.', CLogger::LEVEL_ERROR);
            return '';
        }
    }

    private function notify(LcmoSurvey $ctx, array $recipients, $srid, array $order)
    {
        $language = $ctx->base;
        $lines = [LcmoI18n::t('email.subject', ['id' => $srid], $language), ''];
        if (!empty($order['table'])) {
            $lines[] = LcmoI18n::t('email.table', ['table' => $order['table']], $language);
        }
        if (!empty($order['mode'])) {
            $lines[] = LcmoI18n::t('email.mode', ['mode' => LcmoI18n::t('g.mode.' . $order['mode'], [], $language)], $language);
        }
        $lines[] = '';
        $lines[] = LcmoMenuModel::summary($order, ['total' => LcmoI18n::t('total', [], $language)], $language);
        if (!empty($order['note'])) {
            $lines[] = '';
            $lines[] = LcmoI18n::t('email.note', ['note' => $order['note']], $language);
        }
        $lines[] = '';
        $lines[] = LcmoI18n::t('email.open', ['url' => App()->createAbsoluteUrl('plugins/direct',
            ['plugin' => self::$name, 'function' => 'orders', 'sid' => $ctx->sid])], $language);
        try {
            $mailer = new LimeMailer();
            $mailer->setSurvey($ctx->sid);
            $mailer->isHtml(false);
            foreach ($recipients as $address) {
                $mailer->addAddress($address);
            }
            $mailer->Subject = LcmoI18n::t('email.subject', ['id' => $srid], $language)
                . (!empty($order['table']) ? ' · ' . LcmoI18n::t('tableLabel', ['table' => $order['table']], $language) : '');
            $mailer->Body = implode("\n", $lines);
            if (!$mailer->sendMessage()) {
                $this->log('Order notification failed: ' . $mailer->getError(), CLogger::LEVEL_WARNING);
            }
        } catch (Throwable $error) {
            // Notification problems must never prevent the guest from completing the order.
            $this->log('Order notification failed: ' . $error->getMessage(), CLogger::LEVEL_WARNING);
        }
    }

    public function beforeSurveyActivate()
    {
        $event = $this->getEvent();
        $ctx = LcmoSurvey::get((int)$event->get('surveyId'));
        $broken = [];
        foreach ($ctx->menuCodes() as $code) {
            if (!$ctx->menu($code) || !$ctx->hasEquation($code)) {
                $broken[] = $code;
            }
        }
        if ($broken) {
            $event->set('success', false);
            $event->set('message', CHtml::encode(LcmoI18n::t('fixBeforeActivation', ['codes' => implode(', ', $broken)])));
        }
        LcmoOrderStore::ensure();
        // Activation creates an empty response table and numbers restart: old tickets would shadow new orders.
        if (!$broken && !$event->get('simulate') && $ctx->survey->active !== 'Y') {
            LcmoOrderStore::clear($ctx->sid);
        }
    }

    /** Tickets hold a copy of the order, so they go together with the survey. */
    public function afterSurveyDelete()
    {
        $model = $this->getEvent()->get('model');
        if ($model && !empty($model->sid)) {
            LcmoOrderStore::clear((int)$model->sid);
        }
    }

    public function beforeToolsMenuRender()
    {
        $event = $this->getEvent();
        $sid = (int)$event->get('surveyId');
        if (!$sid || App()->user->isGuest) {
            return;
        }
        $items = $event->get('menuItems') ?: [];
        foreach (LcmoAdmin::PAGES as $page => $permission) {
            if (LcmoAdmin::allowed($sid, $permission)) {
                $items[] = new \LimeSurvey\Menu\MenuItem(['label' => LcmoI18n::t('menu.' . $page),
                    'href' => LcmoAdmin::url($page, $sid), 'iconClass' => 'ri-restaurant-line']);
            }
        }
        $event->set('menuItems', $items);
    }

    public function newDirectRequest()
    {
        $event = $this->getEvent();
        if ($event->get('target') !== self::$name) {
            return;
        }
        (new LcmoAdmin($this))->dispatch((string)$event->get('function'));
    }
}
