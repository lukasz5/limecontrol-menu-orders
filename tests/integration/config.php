<?php
// SPDX-License-Identifier: GPL-2.0-or-later
// Copied only into a freshly extracted, disposable LimeSurvey tree by run.py.
return [
    'components' => [
        'db' => [
            'connectionString' => getenv('LCMO_DSN'),
            'emulatePrepare' => true,
            'username' => getenv('LCMO_DB_USER'),
            'password' => (string)getenv('LCMO_DB_PASSWORD'),
            'charset' => strpos((string)getenv('LCMO_DSN'), 'pgsql:') === 0 ? 'utf8' : (getenv('LCMO_DB_CHARSET') ?: 'utf8mb4'),
            'tablePrefix' => getenv('LCMO_TABLE_PREFIX'),
        ],
        'session' => [
            'sessionName' => 'LS-LCMO-TEST',
            'class' => 'application.core.web.DbHttpSession',
            'connectionID' => 'db',
            'sessionTableName' => '{{sessions}}',
        ],
        'urlManager' => ['urlFormat' => 'path', 'rules' => [], 'showScriptName' => true],
    ],
    'config' => ['debug' => 0, 'debugsql' => 0, 'RPCInterface' => 'json'],
];
