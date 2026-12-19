<?php
// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 LimeControl contributors

/**
 * Order tickets for the staff board. The survey response remains the source of truth; a ticket
 * stores a copy of the accepted order and its kitchen status.
 */
final class LcmoOrderStore
{
    const TABLE = '{{limecontrolmenuorders_orders}}';
    const STATUSES = ['new', 'preparing', 'ready', 'served', 'cancelled'];
    const OPEN = ['new', 'preparing', 'ready'];
    /** Prefix of an encrypted order copy; a plain copy starts with "{". */
    const ENCRYPTED = 'enc:';
    /** Most recent orders shown on the board at once. */
    const BOARD_LIMIT = 200;
    private static $ready = false;

    /** @param CDbConnection|null $db */
    public static function ensure($db = null)
    {
        $db = $db ?: App()->db;
        if (self::$ready) {
            return;
        }
        // The cached table definition answers almost every request; refresh it only when the table looks missing.
        if ($db->schema->getTable(self::TABLE) !== null) {
            self::$ready = true;
            return;
        }
        $name = $db->tablePrefix . 'limecontrolmenuorders_orders';
        $db->schema->refresh();
        if (!in_array($name, $db->schema->getTableNames(), true)) {
            $db->createCommand()->createTable(self::TABLE, [
                'id' => 'pk',
                'sid' => 'integer NOT NULL',
                'srid' => 'integer NOT NULL',
                'qid' => 'integer NOT NULL',
                'created' => 'datetime NOT NULL',
                'updated' => 'datetime NOT NULL',
                'status' => "string(16) NOT NULL DEFAULT 'new'",
                'table_no' => 'string(32) NULL',
                'mode' => 'string(16) NULL',
                'item_count' => 'integer NOT NULL DEFAULT 0',
                'total' => 'bigint NOT NULL DEFAULT 0',
                'currency' => 'string(3) NULL',
                // TEXT holds only 64 KB on MySQL and MariaDB, and an encrypted copy is larger than the plain one.
                'payload' => $db->driverName === 'mysql' ? 'mediumtext NOT NULL' : 'text NOT NULL',
            ]);
            $db->createCommand()->createIndex('lcmo_orders_response', self::TABLE, 'sid,srid,qid', true);
            $db->createCommand()->createIndex('lcmo_orders_board', self::TABLE, 'sid,status,id');
            $db->schema->refresh();
        }
        self::$ready = true;
    }

    public static function now()
    {
        return gmdate('Y-m-d H:i:s');
    }

    /**
     * Insert a ticket once per response and question. Returns the ticket id, or null when the same order is already open.
     * A completed response that the guest reopened and sent again is a new order: it replaces the old ticket.
     * The copy of the order is encrypted when the question is.
     */
    public static function add($sid, $srid, $qid, array $order, $db = null, $encrypted = false)
    {
        $db = $db ?: App()->db;
        self::ensure($db);
        $ticket = $db->createCommand()->select('id, status, payload')->from(self::TABLE)
            ->where('sid=:s AND srid=:r AND qid=:q', [':s' => (int)$sid, ':r' => (int)$srid, ':q' => (int)$qid])->queryRow();
        if ($ticket !== false) {
            if (in_array($ticket['status'], self::OPEN, true) && self::payload((string)$ticket['payload']) === LcmoMenuModel::json($order)) {
                return null;
            }
            $db->createCommand()->delete(self::TABLE, 'id=:id', [':id' => (int)$ticket['id']]);
        }
        $now = self::now();
        try {
            $db->createCommand()->insert(self::TABLE, ['sid' => (int)$sid, 'srid' => (int)$srid, 'qid' => (int)$qid,
                'created' => $now, 'updated' => $now, 'status' => 'new',
                'table_no' => isset($order['table']) ? mb_substr((string)$order['table'], 0, 32, 'UTF-8') : null,
                'mode' => isset($order['mode']) ? (string)$order['mode'] : null,
                'item_count' => (int)($order['count'] ?? 0), 'total' => (int)($order['total'] ?? 0),
                'currency' => isset($order['currency']) ? substr((string)$order['currency'], 0, 3) : null,
                'payload' => $encrypted ? self::ENCRYPTED . LSActiveRecord::encryptSingle(LcmoMenuModel::json($order)) : LcmoMenuModel::json($order)]);
        } catch (CDbException $error) {
            // A concurrent completion may have inserted the same ticket: then the unique index wins. Anything else is a fault.
            $duplicate = $db->createCommand()->select('id')->from(self::TABLE)
                ->where('sid=:s AND srid=:r AND qid=:q', [':s' => (int)$sid, ':r' => (int)$srid, ':q' => (int)$qid])->queryScalar();
            if ($duplicate === false) {
                Yii::log('Order of response ' . (int)$srid . ' in survey ' . (int)$sid . ' could not be added to the board: ' . $error->getMessage(),
                    CLogger::LEVEL_ERROR, 'plugin.LimeControlMenuOrders');
            }
            return null;
        }
        // Read the id back through the unique key: PostgreSQL's lastInsertId() needs a sequence name.
        $id = $db->createCommand()->select('id')->from(self::TABLE)
            ->where('sid=:s AND srid=:r AND qid=:q', [':s' => (int)$sid, ':r' => (int)$srid, ':q' => (int)$qid])->queryScalar();
        return $id === false ? null : (int)$id;
    }

    /**
     * @param string $filter "open" or "all"
     * @return array<int, array>
     */
    public static function listing($sid, $filter = 'open', $limit = 100, $db = null)
    {
        $db = $db ?: App()->db;
        self::ensure($db);
        $command = $db->createCommand()->select('id, srid, qid, created, updated, status, table_no, mode, item_count, total, currency, payload')
            ->from(self::TABLE)->where('sid=:s', [':s' => (int)$sid]);
        if ($filter === 'open') {
            $command->andWhere(['in', 'status', self::OPEN]);
        }
        // Newest first before the limit: a long list must never hide the orders that have just arrived.
        $command->order('id DESC');
        $rows = $command->limit(max(1, min(500, (int)$limit)))->queryAll();
        $out = [];
        foreach ($rows as $row) {
            $order = json_decode(self::payload((string)$row['payload']), true);
            $out[] = ['id' => (int)$row['id'], 'response' => (int)$row['srid'], 'created' => $row['created'] . 'Z',
                'updated' => $row['updated'] . 'Z', 'status' => $row['status'], 'table' => $row['table_no'], 'mode' => $row['mode'],
                'count' => (int)$row['item_count'], 'total' => (int)$row['total'], 'currency' => $row['currency'],
                'order' => LcmoMenuModel::wellFormed($order) ? $order : null];
        }
        return $filter === 'open' ? array_reverse($out) : $out;
    }

    private static function payload($stored)
    {
        if (strpos($stored, self::ENCRYPTED) !== 0) {
            return $stored;
        }
        try {
            return (string)LSActiveRecord::decryptSingle(substr($stored, strlen(self::ENCRYPTED)));
        } catch (Throwable $error) {
            return '';
        }
    }

    /** Number of orders that are still open, also beyond the board limit. */
    public static function openCount($sid, $db = null)
    {
        $db = $db ?: App()->db;
        self::ensure($db);
        return (int)$db->createCommand()->select('COUNT(*)')->from(self::TABLE)
            ->where(['and', 'sid=:s', ['in', 'status', self::OPEN]], [':s' => (int)$sid])->queryScalar();
    }

    /** @return array<string, string> "response:question id" => status, for every ticket of the survey */
    public static function statuses($sid, $db = null)
    {
        $db = $db ?: App()->db;
        self::ensure($db);
        $out = [];
        $rows = $db->createCommand()->select('srid, qid, status')->from(self::TABLE)->where('sid=:s', [':s' => (int)$sid])->queryAll();
        foreach ($rows as $row) {
            $out[(int)$row['srid'] . ':' . (int)$row['qid']] = $row['status'];
        }
        return $out;
    }

    /** Remove every ticket of a survey. */
    public static function clear($sid, $db = null)
    {
        $db = $db ?: App()->db;
        self::ensure($db);
        return $db->createCommand()->delete(self::TABLE, 'sid=:s', [':s' => (int)$sid]);
    }

    public static function setStatus($sid, $id, $status, $db = null)
    {
        if (!in_array($status, self::STATUSES, true)) {
            return false;
        }
        $db = $db ?: App()->db;
        self::ensure($db);
        return $db->createCommand()->update(self::TABLE, ['status' => $status, 'updated' => self::now()],
            'id=:id AND sid=:s', [':id' => (int)$id, ':s' => (int)$sid]) > 0;
    }

    /** Remove tickets older than the retention period. Responses are governed by the survey itself. */
    public static function purge($sid, $days, $db = null)
    {
        $db = $db ?: App()->db;
        self::ensure($db);
        if ($days <= 0) {
            return 0;
        }
        return $db->createCommand()->delete(self::TABLE, 'sid=:s AND created < :c',
            [':s' => (int)$sid, ':c' => gmdate('Y-m-d H:i:s', time() - (int)$days * 86400)]);
    }

    /**
     * Remove tickets whose survey response was deleted in LimeSurvey: the copy must not outlive the response.
     * Call it only for an active survey.
     */
    public static function removeOrphans($sid, $db = null)
    {
        $db = $db ?: App()->db;
        self::ensure($db);
        $responses = Response::model((int)$sid)->tableName();
        $ids = $db->createCommand()->selectDistinct('t.srid')->from(self::TABLE . ' t')
            ->leftJoin($responses . ' r', 'r.id=t.srid')->where('t.sid=:s AND r.id IS NULL', [':s' => (int)$sid])->queryColumn();
        foreach (array_chunk(array_map('intval', $ids), 500) as $chunk) {
            $db->createCommand()->delete(self::TABLE, ['and', 'sid=:s', ['in', 'srid', $chunk]], [':s' => (int)$sid]);
        }
        return count($ids);
    }
}
