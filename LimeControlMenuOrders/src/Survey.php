<?php
// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 LimeControl contributors

/**
 * Survey-scoped adapter for LimeSurvey 6 and 7. Field names come from the version's own field map;
 * the adapter never derives question codes from SGQA names.
 */
final class LcmoSurvey
{
    const ATTRIBUTE = 'lcmo_menu';
    const EQUATION = 'lcmoValid(this.NAOK)';
    private static $instances = [];
    /** @var Survey */
    public $survey;
    public $sid;
    public $language;
    public $base;
    public $languages = [];
    /** @var array<string, array> question code => row */
    public $questions = [];
    private $attributes = [];
    private $fields;
    private $menus = [];

    public static function get($sid, $language = null)
    {
        $language = $language ?: App()->language;
        $key = (int)$sid . ':' . $language;
        if (!isset(self::$instances[$key])) {
            self::$instances[$key] = new self((int)$sid, $language);
        }
        return self::$instances[$key];
    }

    public static function clear()
    {
        self::$instances = [];
    }

    private function __construct($sid, $language)
    {
        $this->survey = Survey::model()->findByPk($sid);
        if (!$this->survey) {
            throw new CHttpException(404);
        }
        $this->sid = $sid;
        $this->base = (string)$this->survey->language;
        $this->languages = array_values(array_unique(array_filter(array_merge([$this->base], (array)$this->survey->allLanguages))));
        $this->language = in_array($language, $this->languages, true) ? $language : $this->base;
        $rows = App()->db->createCommand()->select('q.qid, q.gid, q.title, q.type, q.mandatory, q.encrypted, q.question_theme_name')
            ->from('{{questions}} q')->join('{{groups}} g', 'g.gid=q.gid AND g.sid=q.sid')
            ->where('q.sid=:sid AND q.parent_qid=0', [':sid' => $sid])
            ->order('g.group_order, q.question_order, q.qid')->queryAll();
        foreach ($rows as $row) {
            $this->questions[(string)$row['title']] = $row;
        }
        $attributes = App()->db->createCommand()->select('a.qid, a.attribute, a.value, a.language')->from('{{question_attributes}} a')
            ->join('{{questions}} q', 'q.qid=a.qid')
            ->where(['and', 'q.sid=:sid', ['in', 'a.attribute', [self::ATTRIBUTE, 'em_validation_q']]], [':sid' => $sid])
            ->queryAll();
        foreach ($attributes as $row) {
            if ((string)$row['language'] === '') {
                $this->attributes[(int)$row['qid']][$row['attribute']] = (string)$row['value'];
            }
        }
    }

    public function attribute($code, $name)
    {
        $qid = (int)($this->questions[$code]['qid'] ?? 0);
        return $this->attributes[$qid][$name] ?? '';
    }

    /** Questions of type "Huge free text" that can hold an order. */
    public function textQuestions()
    {
        $out = [];
        foreach ($this->questions as $code => $question) {
            if ($question['type'] === 'U') {
                $out[] = (string)$code;
            }
        }
        return $out;
    }

    /** @return string[] codes of questions with a menu */
    public function menuCodes()
    {
        $out = [];
        foreach ($this->textQuestions() as $code) {
            if ($this->attribute($code, self::ATTRIBUTE) !== '') {
                $out[] = $code;
            }
        }
        return $out;
    }

    /** The stored menu, validated again so a damaged or hand-edited attribute cannot price an order. */
    public function menu($code)
    {
        if (!array_key_exists($code, $this->menus)) {
            $raw = json_decode($this->attribute($code, self::ATTRIBUTE), true, 32);
            $result = is_array($raw) ? LcmoMenuModel::normalize($raw, $this->languages, PHP_INT_MAX) : null;
            $this->menus[$code] = $result && !$result['errors'] ? $result['menu'] : null;
        }
        return $this->menus[$code];
    }

    public function rawMenu($code)
    {
        $raw = json_decode($this->attribute($code, self::ATTRIBUTE), true, 32);
        return is_array($raw) ? $raw : null;
    }

    public function hasEquation($code)
    {
        return strpos($this->attribute($code, 'em_validation_q'), self::EQUATION) !== false;
    }

    /** True when the owner turned on encryption for the question. */
    public function encrypted($code)
    {
        return ($this->questions[$code]['encrypted'] ?? 'N') === 'Y';
    }

    private function fieldMap()
    {
        if ($this->fields === null) {
            $this->fields = [];
            foreach (createFieldMap($this->survey, 'full', false, false, $this->language) as $field) {
                if (!empty($field['qid'])) {
                    $this->fields[(int)$field['qid']][] = $field;
                }
            }
        }
        return $this->fields;
    }

    public function fieldName($code)
    {
        $qid = (int)($this->questions[$code]['qid'] ?? 0);
        foreach ($this->fieldMap()[$qid] ?? [] as $field) {
            if ((string)($field['aid'] ?? '') === '') {
                return (string)$field['fieldname'];
            }
        }
        return '';
    }

    public function currentValues()
    {
        // LimeSurvey 7 keeps answers in responses_<sid>; LimeSurvey 6 keeps them in survey_<sid>.
        return $_SESSION['responses_' . $this->sid] ?? $_SESSION['survey_' . $this->sid] ?? [];
    }

    /** Largest menu definition the question attribute column can hold. */
    public static function maxMenuBytes()
    {
        // MySQL and MariaDB: TEXT holds 64 KB, MEDIUMTEXT (LimeSurvey 6.15 and later) holds 16 MB.
        $column = App()->db->schema->getTable('{{question_attributes}}')->columns['value'] ?? null;
        return $column && strtolower((string)$column->dbType) === 'text' && App()->db->driverName !== 'pgsql' ? 65000 : 1048576;
    }

    public function imageUrl()
    {
        return rtrim((string)App()->getConfig('uploadurl'), '/') . '/surveys/' . $this->sid . '/images/';
    }

    public function imageDir()
    {
        return rtrim((string)App()->getConfig('uploaddir'), '/\\') . DIRECTORY_SEPARATOR . 'surveys' . DIRECTORY_SEPARATOR
            . $this->sid . DIRECTORY_SEPARATOR . 'images';
    }
}
