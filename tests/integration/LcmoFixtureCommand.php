<?php
// SPDX-License-Identifier: GPL-2.0-or-later
/** Console fixture for the disposable integration installation only (refuses other table prefixes). */
class LcmoFixtureCommand extends CConsoleCommand
{
    public function run($args)
    {
        Yii::import('application.helpers.common_helper', true);
        if (!preg_match('/^lcmo[a-f0-9]{8}_$/D', App()->db->tablePrefix)) {
            throw new RuntimeException('Disposable integration installation required');
        }
        // The console does not load plugins.
        foreach (['MenuModel', 'OrderStore'] as $class) {
            $file = App()->getConfig('uploaddir') . '/plugins/LimeControlMenuOrders/src/' . $class . '.php';
            if (is_file($file)) {
                require_once $file;
            }
        }
        $action = $args[0] ?? '';
        $sid = (int)($args[1] ?? 0);
        if ($action === 'roles') {
            $out = $this->roles($sid);
        } elseif ($action === 'mail') {
            // Deliver notifications to the local SMTP sink of the test runner.
            foreach (['emailmethod' => 'smtp', 'emailsmtphost' => '127.0.0.1:' . (int)$args[1], 'emailsmtpuser' => '', 'emailsmtppassword' => '',
                'emailsmtpssl' => '', 'siteadminemail' => 'orders@example.invalid', 'siteadminbounce' => 'orders@example.invalid'] as $key => $value) {
                SettingGlobal::setSetting($key, $value);
            }
            $out = ['mail' => true];
        } elseif ($action === 'state') {
            $plugin = Plugin::model()->findByAttributes(['name' => 'LimeControlMenuOrders']);
            $table = App()->db->schema->getTable('{{limecontrolmenuorders_orders}}', true);
            $out = ['installed' => (bool)$plugin, 'active' => $plugin && (int)$plugin->active === 1, 'table' => (bool)$table,
                'tickets' => $table ? (int)App()->db->createCommand('SELECT COUNT(*) FROM {{limecontrolmenuorders_orders}}')->queryScalar() : 0,
                'version' => App()->getConfig('versionnumber'), 'driver' => App()->db->driverName];
        } elseif ($action === 'tickets') {
            $rows = App()->db->createCommand()->select('id, srid, status, payload')->from('{{limecontrolmenuorders_orders}}')
                ->where('sid=:s', [':s' => $sid])->order('id')->queryAll();
            $out = ['count' => count($rows), 'payload' => $rows ? mb_substr((string)end($rows)['payload'], 0, 200, 'UTF-8') : ''];
        } elseif ($action === 'flood') {
            // Completed responses with open tickets, more than the board shows at once. $args[2]: number, $args[3]: "stale" adds tickets only.
            // A currency without decimals also checks the amounts on the board.
            $order = ['v' => 1, 'currency' => 'HUF', 'decimals' => 0, 'mode' => 'onsite', 'table' => '1', 'note' => '', 'count' => 1, 'total' => 900,
                'lines' => [['item' => 'espresso', 'name' => 'Espresso', 'extras' => [], 'qty' => 1, 'unit' => 900, 'total' => 900]]];
            $qid = (int)Question::model()->find('sid=:s AND title=:t', [':s' => $sid, ':t' => 'ORDER'])->qid;
            $number = 0;
            for ($i = 1; $i <= (int)$args[2]; $i++) {
                if (($args[3] ?? '') !== 'stale') {
                    App()->db->createCommand()->insert(Response::model($sid)->tableName(), ['submitdate' => gmdate('Y-m-d H:i:s'), 'startlanguage' => 'pl',
                        'startdate' => gmdate('Y-m-d H:i:s'), 'datestamp' => gmdate('Y-m-d H:i:s')]);
                    $number = (int)App()->db->createCommand()->select('MAX(id)')->from(Response::model($sid)->tableName())->queryScalar();
                } else {
                    $number = $i;
                }
                LcmoOrderStore::add($sid, $number, $qid, $order);
            }
            $out = ['last' => $number];
        } elseif ($action === 'resend') {
            // The guest reopens a completed response and sends another order: the board must show the new one.
            $order = static function ($name) {
                return ['v' => 1, 'currency' => 'PLN', 'decimals' => 2, 'mode' => 'takeaway', 'note' => '', 'count' => 1, 'total' => 900,
                    'lines' => [['item' => 'x', 'name' => $name, 'extras' => [], 'qty' => 1, 'unit' => 900, 'total' => 900]]];
            };
            $number = 900000;
            $first = LcmoOrderStore::add($sid, $number, 1, $order('Espresso'));
            $repeated = LcmoOrderStore::add($sid, $number, 1, $order('Espresso'));
            LcmoOrderStore::setStatus($sid, $first, 'served');
            $second = LcmoOrderStore::add($sid, $number, 1, $order('Sernik'));
            $ticket = App()->db->createCommand()->select('id, status, payload')->from('{{limecontrolmenuorders_orders}}')
                ->where('sid=:s AND srid=:r', [':s' => $sid, ':r' => $number])->queryAll();
            $out = ['ok' => $first && $repeated === null && $second > $first && count($ticket) === 1 && $ticket[0]['status'] === 'new'
                && strpos($ticket[0]['payload'], 'Sernik') !== false];
            App()->db->createCommand()->delete('{{limecontrolmenuorders_orders}}', 'sid=:s AND srid=:r', [':s' => $sid, ':r' => $number]);
        } elseif ($action === 'deactivate') {
            $out = ['inactive' => Survey::model()->updateByPk($sid, ['active' => 'N'])];
        } elseif ($action === 'age') {
            $out = ['aged' => App()->db->createCommand()->update('{{limecontrolmenuorders_orders}}', ['created' => '2020-01-01 00:00:00'], 'sid=:s', [':s' => $sid])];
        } elseif ($action === 'wipe') {
            $out = ['deleted' => App()->db->createCommand()->delete(Response::model($sid)->tableName(), 'id>0')];
        } elseif ($action === 'responses') {
            $out = [];
            // Response columns are {sid}X{gid}X{qid} on LimeSurvey 6 and Q{qid} on 7 (createFieldMap needs a web session).
            $columns = Response::model($sid)->getTableSchema()->columnNames;
            $fields = [];
            foreach (Question::model()->findAll('sid=:s AND parent_qid=0', [':s' => $sid]) as $question) {
                foreach ([$sid . 'X' . $question->gid . 'X' . $question->qid, 'Q' . $question->qid] as $name) {
                    if (in_array($question->title, ['ORDER', 'NAME'], true) && in_array($name, $columns, true)) {
                        $fields[$question->title] = $name;
                    }
                }
            }
            // Raw rows: the stored answers, or their encrypted form in the "encrypted" variant.
            $rows = App()->db->createCommand()->select('*')->from(Response::model($sid)->tableName())->order('id')->queryAll();
            foreach ($rows as $response) {
                $row = ['id' => (int)$response['id'], 'submitted' => $response['submitdate'] !== null];
                foreach ($fields as $title => $name) {
                    $row[$title] = $response[$name];
                }
                $out[] = $row;
            }
        } else {
            throw new RuntimeException('Unknown action');
        }
        echo 'LCMO ' . json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . PHP_EOL;
    }

    private function roles($sid)
    {
        $suffix = getenv('LCMO_ROLE_RUN');
        $password = getenv('LCMO_ROLE_PASSWORD');
        if (!preg_match('/^[a-f0-9]{10}$/D', (string)$suffix) || strlen((string)$password) < 24 || !Survey::model()->findByPk($sid)) {
            throw new RuntimeException('Synthetic credentials and survey required');
        }
        $roles = ['waiter' => [['responses', ['read', 'update']]], 'viewer' => [['responses', ['read']]],
            'author' => [['surveycontent', ['read', 'update']]], 'none' => []];
        foreach ($roles as $role => $grants) {
            $login = 'lcmo_' . $role . '_' . $suffix;
            $uid = User::insertUser($login, $password, 'Synthetic ' . $role, 1, $login . '@example.invalid');
            if (!$uid) {
                throw new RuntimeException('Could not create the synthetic account');
            }
            foreach (array_merge([['global', 0, 'auth_db', ['read']]], array_map(static function ($grant) use ($sid) {
                return ['survey', $sid, $grant[0], $grant[1]];
            }, $grants)) as [$entity, $entityId, $name, $rights]) {
                $permission = new Permission();
                $permission->uid = $uid;
                $permission->entity = $entity;
                $permission->entity_id = $entityId;
                $permission->permission = $name;
                foreach (['create', 'read', 'update', 'delete', 'import', 'export'] as $right) {
                    $permission->{$right . '_p'} = (int)in_array($right, $rights, true);
                }
                if (!$permission->save()) {
                    throw new RuntimeException('Could not save the synthetic permission');
                }
            }
        }
        return ['accounts' => count($roles)];
    }
}
