<?php
// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 LimeControl contributors

/**
 * Administration pages and JSON endpoints served through plugins/direct.
 * Every action requires a signed-in user with the matching survey permission; every POST checks the CSRF token.
 */
final class LcmoAdmin
{
    /** Pages shown in the survey tools menu and the permission each needs. */
    const PAGES = ['editor' => 'surveycontent:update', 'orders' => 'responses:read', 'tables' => 'surveycontent:update'];
    const ACTIONS = [
        'editor' => ['GET', 'surveycontent:update'], 'save' => ['POST', 'surveycontent:update'],
        'detach' => ['POST', 'surveycontent:update'], 'images' => ['GET', 'surveycontent:update'],
        'upload' => ['POST', 'surveycontent:update'], 'tables' => ['GET', 'surveycontent:update'],
        'orders' => ['GET', 'responses:read'], 'feed' => ['GET', 'responses:read'],
        'status' => ['POST', 'responses:update'], 'availability' => ['POST', 'responses:update'],
        'export' => ['GET', 'responses:export'],
    ];
    const MAX_UPLOAD = 2097152;

    /** @var LimeControlMenuOrders */
    private $plugin;

    public function __construct($plugin)
    {
        $this->plugin = $plugin;
    }

    public static function allowed($sid, $permission)
    {
        list($area, $action) = explode(':', $permission);
        return !App()->user->isGuest && Permission::model()->hasSurveyPermission((int)$sid, $area, $action);
    }

    public static function url($page, $sid, array $params = [])
    {
        return App()->createUrl('plugins/direct', ['plugin' => 'LimeControlMenuOrders', 'function' => $page, 'sid' => (int)$sid] + $params);
    }

    public function dispatch($function)
    {
        $request = App()->request;
        if (!isset(self::ACTIONS[$function])) {
            throw new CHttpException(404);
        }
        list($method, $permission) = self::ACTIONS[$function];
        $sid = (int)$request->getQuery('sid', 0);
        if (!$sid || !Survey::model()->findByPk($sid)) {
            throw new CHttpException(404);
        }
        // plugins/direct starts in the site's default language; the panel follows the signed-in user's choice.
        $language = App()->session['adminlang'] ?? '';
        if (is_string($language) && $language !== '') {
            App()->setLanguage($language);
        }
        if (App()->user->isGuest) {
            if ($method === 'GET' && in_array($function, ['editor', 'orders', 'tables'], true)) {
                App()->user->setReturnUrl($request->getUrl());
                App()->getController()->redirect(App()->createUrl('admin/authentication/sa/login'));
            }
            throw new CHttpException(401);
        }
        $ok = self::allowed($sid, $permission);
        if ($function === 'availability' && !$ok) {
            $ok = self::allowed($sid, 'surveycontent:update');
        }
        if ($function === 'export') {
            $ok = $ok && self::allowed($sid, 'responses:read');
        }
        if (!$ok) {
            throw new CHttpException(403);
        }
        if ($request->requestType !== $method) {
            throw new CHttpException(405);
        }
        if ($method === 'POST') {
            $token = $request->getPost($request->csrfTokenName);
            if (!is_string($token) || !hash_equals((string)$request->csrfToken, $token)) {
                throw new CHttpException(403, LcmoI18n::t('request'));
            }
        }
        header('Cache-Control: private, no-store');
        header('X-Content-Type-Options: nosniff');
        $this->{'action' . ucfirst($function)}($sid);
        App()->end();
    }

    private static function json($data, $status = 200)
    {
        http_response_code($status);
        header('Content-Type: application/json; charset=UTF-8');
        echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    }

    private static function page($view, $title, array $config)
    {
        $plugin = 'LimeControlMenuOrders';
        $assets = App()->assetManager->publish(dirname(__DIR__) . '/assets');
        $config['csrf'] = ['name' => App()->request->csrfTokenName, 'token' => App()->request->csrfToken];
        $config['language'] = App()->language;
        $config['text'] = LcmoI18n::admin(App()->language);
        $config['nav'] = [];
        foreach (self::PAGES as $page => $permission) {
            if (self::allowed($config['sid'], $permission)) {
                $config['nav'][] = ['page' => $page, 'label' => LcmoI18n::t('title.' . $page), 'url' => self::url($page, $config['sid'])];
            }
        }
        $config['nav'][] = ['page' => 'back', 'label' => LcmoI18n::t('back'), 'url' => App()->createUrl('surveyAdministration/view', ['surveyid' => $config['sid']])];
        $json = json_encode($config, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP | JSON_INVALID_UTF8_SUBSTITUTE);
        $lang = LcmoI18n::code(App()->language);
        header('Content-Type: text/html; charset=UTF-8');
        header("Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; frame-ancestors 'self'; form-action 'self'");
        require dirname(__DIR__) . '/views/layout.php';
    }

    private function question(LcmoSurvey $ctx, $code)
    {
        if (!is_string($code) || !in_array($code, $ctx->textQuestions(), true)) {
            throw new CHttpException(404);
        }
        return $ctx->questions[$code];
    }

    private static function questionTexts(LcmoSurvey $ctx)
    {
        $texts = [];
        try {
            $rows = App()->db->createCommand()->select('l.qid, l.question')->from('{{question_l10ns}} l')
                ->join('{{questions}} q', 'q.qid=l.qid')->where('q.sid=:s AND l.language=:l', [':s' => $ctx->sid, ':l' => $ctx->base])->queryAll();
            foreach ($rows as $row) {
                $texts[(int)$row['qid']] = mb_substr(trim(html_entity_decode(strip_tags((string)$row['question']), ENT_QUOTES, 'UTF-8')), 0, 80, 'UTF-8');
            }
        } catch (CDbException $error) {
            // Question texts are a convenience in the selector; codes are enough.
        }
        return $texts;
    }

    private function actionEditor($sid)
    {
        $ctx = LcmoSurvey::get($sid);
        $texts = self::questionTexts($ctx);
        $questions = [];
        foreach ($ctx->textQuestions() as $code) {
            $qid = (int)$ctx->questions[$code]['qid'];
            $questions[] = ['code' => $code, 'text' => $texts[$qid] ?? '', 'attached' => $ctx->attribute($code, LcmoSurvey::ATTRIBUTE) !== '',
                'theme' => (string)($ctx->questions[$code]['question_theme_name'] ?? '')];
        }
        $code = App()->request->getQuery('code');
        $codes = array_column($questions, 'code');
        if (!in_array($code, $codes, true)) {
            $attached = array_values(array_filter($questions, static function ($q) { return $q['attached']; }));
            $code = $attached ? $attached[0]['code'] : ($codes[0] ?? '');
        }
        $menu = $code !== '' ? $ctx->rawMenu($code) : null;
        self::page('editor', LcmoI18n::t('title.editor'), ['page' => 'editor', 'sid' => $sid, 'code' => $code, 'questions' => $questions,
            'languages' => $ctx->languages, 'base' => $ctx->base, 'menu' => $menu, 'rev' => (string)($menu['rev'] ?? ''),
            'active' => $ctx->survey->active === 'Y', 'imageBase' => $ctx->imageUrl(), 'maxBytes' => LcmoSurvey::maxMenuBytes(),
            'allergens' => LcmoMenuModel::ALLERGENS, 'tags' => LcmoMenuModel::TAGS, 'modes' => LcmoMenuModel::MODES,
            'guest' => LcmoI18n::guest(App()->language), 'sample' => json_decode((string)file_get_contents(dirname(__DIR__) . '/assets/sample-menu.json'), true),
            'urls' => ['save' => self::url('save', $sid), 'detach' => self::url('detach', $sid), 'images' => self::url('images', $sid),
                'upload' => self::url('upload', $sid), 'editor' => self::url('editor', $sid), 'orders' => self::url('orders', $sid),
                'tables' => self::url('tables', $sid), 'back' => App()->createUrl('surveyAdministration/view', ['surveyid' => $sid])]]);
    }

    /** Run $callback inside a transaction holding a lock on the question row. */
    private static function locked($sid, $qid, callable $callback)
    {
        $db = App()->db;
        $tx = $db->beginTransaction();
        try {
            $lock = in_array($db->driverName, ['mysql', 'pgsql'], true) ? ' FOR UPDATE' : '';
            $db->createCommand('SELECT qid FROM {{questions}} WHERE qid=:q AND sid=:s' . $lock)->queryScalar([':q' => (int)$qid, ':s' => (int)$sid]);
            LcmoSurvey::clear();
            $result = $callback(LcmoSurvey::get($sid));
            $tx->commit();
        } catch (Throwable $error) {
            if ($tx->active) {
                $tx->rollback();
            }
            throw $error;
        }
        LcmoSurvey::clear();
        LimeExpressionManager::SetDirtyFlag();
        if (class_exists('EmCacheHelper')) {
            EmCacheHelper::init(['sid' => (int)$sid, 'active' => Survey::model()->findByPk($sid)->active]);
            EmCacheHelper::flush();
        }
        return $result;
    }

    private static function setAttribute($qid, $name, $value)
    {
        $attribute = QuestionAttribute::model()->find('qid=:q AND attribute=:a AND (language IS NULL OR language=:e)',
            [':q' => (int)$qid, ':a' => $name, ':e' => '']) ?: new QuestionAttribute();
        $attribute->qid = (int)$qid;
        $attribute->attribute = $name;
        $attribute->value = $value;
        if (!$attribute->save() || $attribute->value !== $value) {
            throw new CHttpException(500, LcmoI18n::t('invalid'));
        }
    }

    private static function removeAttribute($qid, $name)
    {
        App()->db->createCommand()->delete('{{question_attributes}}', 'qid=:q AND attribute=:a', [':q' => (int)$qid, ':a' => $name]);
    }

    private function actionSave($sid)
    {
        $request = App()->request;
        $ctx = LcmoSurvey::get($sid);
        $code = $request->getPost('code');
        $question = $this->question($ctx, $code);
        $raw = $request->getPost('menu');
        $expected = (string)$request->getPost('expected', '');
        $decoded = is_string($raw) && strlen($raw) <= 2097152 ? json_decode($raw, true, 32) : null;
        $result = LcmoMenuModel::normalize($decoded, $ctx->languages, LcmoSurvey::maxMenuBytes());
        if ($result['errors']) {
            $errors = [];
            foreach ($result['errors'] as $error) {
                $errors[] = $error + ['message' => LcmoI18n::t('error.' . $error['code'])];
            }
            self::json(['errors' => $errors], 422);
            return;
        }
        $menu = $result['menu'];
        $saved = self::locked($sid, $question['qid'], static function (LcmoSurvey $ctx) use ($code, $expected, $menu) {
            $current = $ctx->rawMenu($code);
            if ((string)($current['rev'] ?? '') !== $expected) {
                return false;
            }
            $qid = (int)$ctx->questions[$code]['qid'];
            self::setAttribute($qid, LcmoSurvey::ATTRIBUTE, LcmoMenuModel::json($menu));
            $equation = trim($ctx->attribute($code, 'em_validation_q'));
            if (strpos($equation, LcmoSurvey::EQUATION) === false) {
                self::setAttribute($qid, 'em_validation_q', $equation === '' ? LcmoSurvey::EQUATION : '(' . $equation . ') and ' . LcmoSurvey::EQUATION);
            }
            return true;
        });
        if (!$saved) {
            self::json(['errors' => [['code' => 'stale', 'path' => '', 'message' => LcmoI18n::t('stale')]]], 409);
            return;
        }
        self::json(['ok' => true, 'rev' => $menu['rev'], 'menu' => $menu]);
    }

    private function actionDetach($sid)
    {
        $ctx = LcmoSurvey::get($sid);
        $code = App()->request->getPost('code');
        $question = $this->question($ctx, $code);
        self::locked($sid, $question['qid'], static function (LcmoSurvey $ctx) use ($code) {
            $qid = (int)$ctx->questions[$code]['qid'];
            $equation = trim($ctx->attribute($code, 'em_validation_q'));
            $suffix = ') and ' . LcmoSurvey::EQUATION;
            if ($equation === LcmoSurvey::EQUATION) {
                self::removeAttribute($qid, 'em_validation_q');
            } elseif ($equation !== '' && $equation[0] === '(' && substr($equation, -strlen($suffix)) === $suffix) {
                self::setAttribute($qid, 'em_validation_q', substr($equation, 1, -strlen($suffix)));
            } elseif (strpos($equation, 'lcmoValid(') !== false) {
                self::setAttribute($qid, 'em_validation_q', trim(str_replace(LcmoSurvey::EQUATION, '1', $equation)));
            }
            self::removeAttribute($qid, LcmoSurvey::ATTRIBUTE);
            return true;
        });
        self::json(['ok' => true]);
    }

    private static function imageFiles(LcmoSurvey $ctx)
    {
        $root = $ctx->imageDir();
        $files = [];
        foreach (['', 'lcmo'] as $folder) {
            $dir = $root . ($folder !== '' ? DIRECTORY_SEPARATOR . $folder : '');
            if (!is_dir($dir)) {
                continue;
            }
            foreach (scandir($dir) ?: [] as $name) {
                $path = ($folder !== '' ? $folder . '/' : '') . $name;
                if ($name[0] !== '.' && is_file($dir . DIRECTORY_SEPARATOR . $name) && preg_match(LcmoMenuModel::IMAGE, $path)) {
                    $files[] = $path;
                }
                if (count($files) >= 500) {
                    break 2;
                }
            }
        }
        sort($files);
        return $files;
    }

    private function actionImages($sid)
    {
        $ctx = LcmoSurvey::get($sid);
        self::json(['base' => $ctx->imageUrl(), 'files' => self::imageFiles($ctx)]);
    }

    private function actionUpload($sid)
    {
        $ctx = LcmoSurvey::get($sid);
        $file = $_FILES['image'] ?? null;
        if (!is_array($file) || ($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || !is_uploaded_file((string)$file['tmp_name'])) {
            self::json(['error' => LcmoI18n::t('uploadFailed')], 400);
            return;
        }
        if ((int)$file['size'] > self::MAX_UPLOAD) {
            self::json(['error' => LcmoI18n::t('uploadSize')], 413);
            return;
        }
        $info = @getimagesize((string)$file['tmp_name']);
        $types = [IMAGETYPE_JPEG => 'jpg', IMAGETYPE_PNG => 'png', IMAGETYPE_GIF => 'gif'];
        if (defined('IMAGETYPE_WEBP')) {
            $types[IMAGETYPE_WEBP] = 'webp';
        }
        if (!$info || !isset($types[$info[2]])) {
            self::json(['error' => LcmoI18n::t('uploadType')], 415);
            return;
        }
        if ($info[0] > 4000 || $info[1] > 4000) {
            self::json(['error' => LcmoI18n::t('uploadSize')], 413);
            return;
        }
        $dir = $ctx->imageDir() . DIRECTORY_SEPARATOR . 'lcmo';
        if (!is_dir($dir) && !mkdir($dir, 0755, true) && !is_dir($dir)) {
            self::json(['error' => LcmoI18n::t('uploadFailed')], 500);
            return;
        }
        $name = bin2hex(random_bytes(8)) . '.' . $types[$info[2]];
        if (!move_uploaded_file((string)$file['tmp_name'], $dir . DIRECTORY_SEPARATOR . $name)) {
            self::json(['error' => LcmoI18n::t('uploadFailed')], 500);
            return;
        }
        @chmod($dir . DIRECTORY_SEPARATOR . $name, 0644);
        self::json(['ok' => true, 'path' => 'lcmo/' . $name, 'url' => $ctx->imageUrl() . 'lcmo/' . $name, 'files' => self::imageFiles($ctx)]);
    }

    /** Menus of the survey reduced to what the availability panel needs, in the administrator's language. */
    private static function availability(LcmoSurvey $ctx)
    {
        $out = [];
        $language = in_array(App()->language, $ctx->languages, true) ? App()->language : $ctx->base;
        foreach ($ctx->menuCodes() as $code) {
            $menu = $ctx->menu($code);
            if (!$menu) {
                continue;
            }
            $categories = [];
            foreach ($menu['categories'] as $category) {
                $items = [];
                foreach ($category['items'] as $item) {
                    $entry = ['code' => $item['code'], 'name' => LcmoMenuModel::text($item['name'], $language, $ctx->base),
                        'available' => $item['available'], 'variants' => [], 'extras' => []];
                    foreach (['variants', 'extras'] as $key) {
                        foreach ($item[$key] as $option) {
                            $entry[$key][] = ['code' => $option['code'], 'name' => LcmoMenuModel::text($option['name'], $language, $ctx->base),
                                'available' => $option['available']];
                        }
                    }
                    $items[] = $entry;
                }
                $categories[] = ['code' => $category['code'], 'name' => LcmoMenuModel::text($category['name'], $language, $ctx->base),
                    'available' => $category['available'], 'items' => $items];
            }
            $out[] = ['question' => $code, 'rev' => $menu['rev'], 'categories' => $categories];
        }
        return $out;
    }

    private function actionOrders($sid)
    {
        $ctx = LcmoSurvey::get($sid);
        self::page('orders', LcmoI18n::t('title.orders'), ['page' => 'orders', 'sid' => $sid, 'active' => $ctx->survey->active === 'Y',
            'canUpdate' => self::allowed($sid, 'responses:update'),
            'canAvailability' => self::allowed($sid, 'responses:update') || self::allowed($sid, 'surveycontent:update'),
            'canExport' => self::allowed($sid, 'responses:export'),
            'availability' => self::availability($ctx), 'statuses' => LcmoOrderStore::STATUSES, 'guest' => LcmoI18n::guest(App()->language),
            'urls' => ['feed' => self::url('feed', $sid), 'status' => self::url('status', $sid), 'availability' => self::url('availability', $sid),
                'exportLines' => self::url('export', $sid, ['format' => 'lines']), 'exportOrders' => self::url('export', $sid, ['format' => 'orders']),
                'editor' => self::url('editor', $sid), 'back' => App()->createUrl('surveyAdministration/view', ['surveyid' => $sid])]]);
    }

    private function actionFeed($sid)
    {
        $ctx = LcmoSurvey::get($sid);
        $filter = App()->request->getQuery('filter') === 'all' ? 'all' : 'open';
        $tickets = [];
        $hidden = 0;
        // Also after deactivation: old copies must not wait for the next activation.
        LcmoOrderStore::purge($sid, $this->plugin->retentionDays());
        if ($ctx->survey->active === 'Y') {
            LcmoOrderStore::removeOrphans($sid);
            $tickets = LcmoOrderStore::listing($sid, $filter, LcmoOrderStore::BOARD_LIMIT);
            $hidden = $filter === 'open' ? max(0, LcmoOrderStore::openCount($sid) - count($tickets)) : 0;
        }
        self::json(['now' => gmdate('Y-m-d\TH:i:s\Z'), 'orders' => $tickets, 'hidden' => $hidden]);
    }

    private function actionStatus($sid)
    {
        $request = App()->request;
        $status = (string)$request->getPost('status', '');
        if (!LcmoOrderStore::setStatus($sid, (int)$request->getPost('id', 0), $status)) {
            self::json(['error' => LcmoI18n::t('request')], 422);
            return;
        }
        self::json(['ok' => true]);
    }

    private function actionAvailability($sid)
    {
        $request = App()->request;
        $ctx = LcmoSurvey::get($sid);
        $code = $request->getPost('question');
        $question = $this->question($ctx, $code);
        $kind = (string)$request->getPost('kind', '');
        $item = (string)$request->getPost('item', '');
        $option = (string)$request->getPost('option', '');
        $available = $request->getPost('available') === '1';
        if (!in_array($kind, ['category', 'item', 'variant', 'extra'], true)) {
            self::json(['error' => LcmoI18n::t('request')], 422);
            return;
        }
        $menu = self::locked($sid, $question['qid'], static function (LcmoSurvey $ctx) use ($code, $kind, $item, $option, $available) {
            $menu = $ctx->menu($code);
            $updated = $menu ? LcmoMenuModel::setAvailability($menu, $kind, $item, $option, $available) : null;
            if ($updated) {
                self::setAttribute((int)$ctx->questions[$code]['qid'], LcmoSurvey::ATTRIBUTE, LcmoMenuModel::json($updated));
            }
            return $updated;
        });
        if (!$menu) {
            self::json(['error' => LcmoI18n::t('request')], 404);
            return;
        }
        self::json(['ok' => true, 'rev' => $menu['rev'], 'availability' => self::availability(LcmoSurvey::get($sid))]);
    }

    private function actionTables($sid)
    {
        $ctx = LcmoSurvey::get($sid);
        $request = App()->request;
        $language = $request->getQuery('lang');
        if (!in_array($language, $ctx->languages, true)) {
            $language = $ctx->base;
        }
        $spec = (string)$request->getQuery('list', '');
        $menus = array_filter(array_map([$ctx, 'menu'], $ctx->menuCodes()));
        $menu = $menus ? reset($menus) : LcmoMenuModel::emptyMenu();
        if ($spec === '') {
            $spec = $menu['table']['allowed'] !== '' ? $menu['table']['allowed'] : '1-10';
        }
        $tables = LcmoMenuModel::tableList(mb_substr($spec, 0, 2000, 'UTF-8'));
        $secret = $this->plugin->secret();
        $links = [];
        foreach (array_slice($tables ?: [], 0, 200) as $table) {
            $links[] = ['table' => $table, 'label' => LcmoI18n::t('tableLabel', ['table' => $table], $language),
                'url' => App()->createPublicUrl('survey/index', ['sid' => $sid, 'lang' => $language, 'table' => $table,
                    'tsig' => LcmoMenuModel::tableSignature($secret, $sid, $table)])];
        }
        self::page('tables', LcmoI18n::t('title.tables'), ['page' => 'tables', 'sid' => $sid, 'spec' => $spec, 'invalid' => $tables === null,
            'languages' => $ctx->languages, 'surveyLanguage' => $language, 'links' => $links, 'signed' => !empty($menu['table']['signed']),
            // newtest=Y also forgets a table scanned earlier in the same browser.
            'counter' => App()->createPublicUrl('survey/index', ['sid' => $sid, 'lang' => $language, 'newtest' => 'Y']),
            'title' => LcmoI18n::t('scanToOrder', [], $language),
            'urls' => ['tables' => self::url('tables', $sid), 'editor' => self::url('editor', $sid),
                'back' => App()->createUrl('surveyAdministration/view', ['surveyid' => $sid])]]);
    }

    private function actionExport($sid)
    {
        $ctx = LcmoSurvey::get($sid);
        if ($ctx->survey->active !== 'Y') {
            throw new CHttpException(409, LcmoI18n::t('inactive'));
        }
        $format = App()->request->getQuery('format') === 'orders' ? 'orders' : 'lines';
        $fields = [];
        foreach ($ctx->menuCodes() as $code) {
            if (($name = $ctx->fieldName($code)) !== '') {
                $fields[$code] = $name;
            }
        }
        $statuses = LcmoOrderStore::statuses($sid);
        $out = fopen('php://temp/maxmemory:4194304', 'w+b');
        fwrite($out, "\xEF\xBB\xBF");
        self::row($out, $format === 'lines'
            ? ['response_id', 'submitted', 'question', 'table', 'mode', 'item', 'category', 'name', 'variant', 'variant_name', 'extras', 'extras_names',
                'quantity', 'unit_price', 'line_total', 'order_total', 'currency', 'note']
            : ['response_id', 'submitted', 'question', 'table', 'mode', 'items', 'total', 'currency', 'summary', 'note', 'status']);
        $last = 0;
        $language = $ctx->base;
        while ($fields) {
            $criteria = new CDbCriteria();
            $criteria->addCondition('id > :after AND submitdate IS NOT NULL');
            $criteria->params[':after'] = $last;
            $criteria->order = 'id';
            $criteria->limit = 200;
            $responses = Response::model($sid)->findAll($criteria);
            foreach ($responses as $response) {
                $last = (int)$response->getPrimaryKey();
                $response->decrypt();
                foreach ($fields as $code => $field) {
                    $order = LcmoMenuModel::decode((string)$response->getAttribute($field));
                    if (!LcmoMenuModel::wellFormed($order)) {
                        continue;
                    }
                    $decimals = (int)($order['decimals'] ?? 2);
                    $common = [$last, (string)$response->getAttribute('submitdate'), $code, (string)($order['table'] ?? ''), (string)($order['mode'] ?? '')];
                    if ($format === 'orders') {
                        self::row($out, array_merge($common, [(int)($order['count'] ?? 0), LcmoMenuModel::decimal($order['total'] ?? 0, $decimals),
                            (string)($order['currency'] ?? ''), LcmoMenuModel::summary($order, ['total' => LcmoI18n::t('total', [], $language)], $language),
                            self::guestText($order['note'] ?? ''), $statuses[$last . ':' . (int)$ctx->questions[$code]['qid']] ?? '']));
                        continue;
                    }
                    foreach ($order['lines'] as $line) {
                        self::row($out, array_merge($common, [(string)($line['item'] ?? ''), (string)($line['category'] ?? ''), (string)($line['name'] ?? ''),
                            (string)($line['variant'] ?? ''), (string)($line['variantName'] ?? ''),
                            implode('|', array_column($line['extras'] ?? [], 'code')), implode('|', array_column($line['extras'] ?? [], 'name')),
                            (int)($line['qty'] ?? 0), LcmoMenuModel::decimal($line['unit'] ?? 0, $decimals), LcmoMenuModel::decimal($line['total'] ?? 0, $decimals),
                            LcmoMenuModel::decimal($order['total'] ?? 0, $decimals), (string)($order['currency'] ?? ''), self::guestText($order['note'] ?? '')]));
                    }
                }
            }
            if (count($responses) < 200) {
                break;
            }
        }
        rewind($out);
        header('Content-Type: text/csv; charset=UTF-8');
        header('Content-Disposition: attachment; filename="limecontrol-orders-' . $sid . '-' . $format . '.csv"');
        fpassthru($out);
        fclose($out);
    }

    /**
     * Text typed by a guest. A spreadsheet may split the file at semicolons, tabs or line breaks inside the note,
     * so a formula must not start after them either.
     */
    public static function guestText($text)
    {
        return preg_replace('/([;,\t\r\n]\s*)(?=[=+@\-])/u', "$1'", (string)$text) ?? '';
    }

    /** Write a CSV row and neutralise spreadsheet formulas. */
    public static function row($file, array $cells)
    {
        foreach ($cells as &$cell) {
            if (is_string($cell) && preg_match('/^[\x00-\x20]*[=+@\-\t\r]/u', $cell) && !preg_match('/^-?[0-9]+(\.[0-9]+)?$/', $cell)) {
                $cell = "'" . $cell;
            }
        }
        unset($cell);
        fputcsv($file, $cells, ',', '"', '');
    }
}
