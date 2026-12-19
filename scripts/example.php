<?php
// SPDX-License-Identifier: GPL-2.0-or-later
// Generates examples/kawiarnia-zamowienia.lss: a fictional café ordering survey (PL base, EN, DE) with the sample menu.
// Usage: php scripts/example.php [output.lss] [--sid=NNNNNN] [--variant=bare|noequation|twopages|welcome|encrypted]
// The variants are integration fixtures: "bare" has no menu yet, "noequation" lost its validation equation, "twopages" shows the
// menu on the second page, "welcome" starts with a welcome page and "encrypted" turns on encryption for the order.
require __DIR__ . '/../LimeControlMenuOrders/src/MenuModel.php';

$out = __DIR__ . '/../examples/kawiarnia-zamowienia.lss';
$sid = 462701;
$variant = 'full';
foreach (array_slice($argv, 1) as $arg) {
    if (preg_match('/^--sid=(\d{6})$/', $arg, $m)) {
        $sid = (int)$m[1];
    } elseif (preg_match('/^--variant=(bare|noequation|twopages|welcome|encrypted)$/', $arg, $m)) {
        $variant = $m[1];
    } else {
        $out = $arg;
    }
}
$languages = ['pl', 'en', 'de'];
$sample = json_decode(file_get_contents(__DIR__ . '/../LimeControlMenuOrders/assets/sample-menu.json'), true);
$result = LcmoMenuModel::normalize($sample, $languages);
if ($result['errors']) {
    fwrite(STDERR, json_encode($result['errors']) . "\n");
    exit(1);
}
$menu = LcmoMenuModel::json($result['menu']);

$doc = new DOMDocument('1.0', 'UTF-8');
$doc->formatOutput = true;
$root = $doc->appendChild($doc->createElement('document'));
$root->appendChild($doc->createElement('LimeSurveyDocType', 'Survey'));
$root->appendChild($doc->createElement('DBVersion', '636'));
$list = $root->appendChild($doc->createElement('languages'));
foreach ($languages as $language) {
    $list->appendChild($doc->createElement('language', $language));
}

function lcmo_table(DOMDocument $doc, DOMElement $root, $name, array $records)
{
    $table = $root->appendChild($doc->createElement($name));
    $fields = $table->appendChild($doc->createElement('fields'));
    foreach (array_keys($records[0]) as $key) {
        $fields->appendChild($doc->createElement('fieldname', $key));
    }
    $rows = $table->appendChild($doc->createElement('rows'));
    foreach ($records as $record) {
        $row = $rows->appendChild($doc->createElement('row'));
        foreach ($record as $key => $value) {
            $cell = $row->appendChild($doc->createElement($key));
            $cell->appendChild($doc->createCDATASection((string)$value));
        }
    }
}

$t = static function ($pl, $en, $de) {
    return ['pl' => $pl, 'en' => $en, 'de' => $de];
};
$title = $t('Kawiarnia Lipowa — zamówienie (przykład)', 'Linden Café — order (example)', 'Café Linde — Bestellung (Beispiel)');
$description = $t('<p>Fikcyjna kawiarnia do wypróbowania wtyczki LimeControl Menu i zamówienia.</p>',
    '<p>A fictional café for trying the LimeControl Menu &amp; Orders plugin.</p>',
    '<p>Ein fiktives Café zum Ausprobieren des Plugins LimeControl Speisekarte &amp; Bestellungen.</p>');
$end = $t('<p>Dziękujemy! Przyjęliśmy zamówienie nr <strong>{SAVEDID}</strong>.</p>',
    '<p>Thank you! We have received order no. <strong>{SAVEDID}</strong>.</p>',
    '<p>Vielen Dank! Wir haben Bestellung Nr. <strong>{SAVEDID}</strong> erhalten.</p>');
$group = $t('Zamówienie', 'Order', 'Bestellung');
$questions = [
    ['qid' => 1001, 'type' => 'U', 'title' => 'ORDER', 'theme' => 'hugefreetext', 'order' => 0, 'mandatory' => 'Y',
        'text' => $t('Wybierz z menu', 'Choose from the menu', 'Aus der Speisekarte wählen'),
        'help' => $t('', '', '')],
    ['qid' => 1002, 'type' => 'S', 'title' => 'NAME', 'theme' => 'shortfreetext', 'order' => 1, 'mandatory' => 'N',
        'text' => $t('Imię do odbioru zamówienia (opcjonalnie)', 'Name for collecting your order (optional)', 'Name für die Abholung (optional)'),
        'help' => $t('Zawołamy Cię, gdy zamówienie będzie gotowe.', 'We will call you when your order is ready.', 'Wir rufen Sie, wenn Ihre Bestellung fertig ist.')],
];

$groups = $variant === 'twopages' ? [9, 10] : [10];
$groupRows = $groupTexts = [];
foreach ($groups as $position => $gid) {
    $groupRows[] = ['gid' => $gid, 'sid' => $sid, 'group_order' => $position, 'randomization_group' => '', 'grelevance' => '1'];
    foreach ($languages as $language) {
        $groupTexts[] = ['gid' => $gid, 'language' => $language, 'group_name' => $group[$language], 'description' => ''];
    }
}
lcmo_table($doc, $root, 'groups', $groupRows);
lcmo_table($doc, $root, 'group_l10ns', $groupTexts);
lcmo_table($doc, $root, 'questions', array_map(static function ($q) use ($sid, $variant, $groups) {
    return ['qid' => $q['qid'], 'parent_qid' => 0, 'sid' => $sid, 'gid' => $q['title'] === 'ORDER' ? 10 : $groups[0], 'type' => $q['type'], 'title' => $q['title'], 'preg' => '',
        'other' => 'N', 'mandatory' => $q['mandatory'], 'encrypted' => $variant === 'encrypted' && $q['title'] === 'ORDER' ? 'Y' : 'N', 'question_order' => $q['order'], 'scale_id' => 0, 'same_default' => 0,
        'relevance' => '1', 'question_theme_name' => $q['theme'], 'modulename' => '', 'same_script' => 0];
}, $questions));
$texts = [];
foreach ($questions as $q) {
    foreach ($languages as $language) {
        $texts[] = ['qid' => $q['qid'], 'language' => $language, 'question' => $q['text'][$language], 'help' => $q['help'][$language], 'script' => ''];
    }
}
lcmo_table($doc, $root, 'question_l10ns', $texts);
$attributes = [['qid' => 1002, 'attribute' => 'maximum_chars', 'value' => '40', 'language' => '']];
if ($variant !== 'bare') {
    $attributes[] = ['qid' => 1001, 'attribute' => 'lcmo_menu', 'value' => $menu, 'language' => ''];
}
if (!in_array($variant, ['bare', 'noequation'], true)) {
    $attributes[] = ['qid' => 1001, 'attribute' => 'em_validation_q', 'value' => 'lcmoValid(this.NAOK)', 'language' => ''];
}
lcmo_table($doc, $root, 'question_attributes', $attributes);
lcmo_table($doc, $root, 'surveys', [['sid' => $sid, 'gsid' => 1, 'admin' => '', 'adminemail' => '', 'anonymized' => 'N', 'format' => 'G',
    'template' => 'fruity_twentythree', 'language' => 'pl', 'additional_languages' => 'en de', 'datestamp' => 'Y', 'ipaddr' => 'N',
    'refurl' => 'N', 'usecookie' => 'N', 'allowsave' => 'N', 'allowprev' => 'N', 'autoredirect' => 'N', 'showwelcome' => $variant === 'welcome' ? 'Y' : 'N',
    'showgroupinfo' => 'N', 'showxquestions' => 'N', 'showqnumcode' => 'X', 'shownoanswer' => 'N', 'showprogress' => 'N',
    'questionindex' => 0, 'navigationdelay' => 0, 'nokeyboard' => 'N', 'alloweditaftercompletion' => 'N', 'tokenanswerspersistence' => 'N',
    'printanswers' => 'N', 'publicstatistics' => 'N', 'publicgraphs' => 'N', 'listpublic' => 'N', 'htmlemail' => 'Y', 'active' => 'N']]);
lcmo_table($doc, $root, 'surveys_languagesettings', array_map(static function ($language) use ($sid, $title, $description, $end) {
    return ['surveyls_survey_id' => $sid, 'surveyls_language' => $language, 'surveyls_title' => $title[$language],
        'surveyls_description' => $description[$language], 'surveyls_welcometext' => '', 'surveyls_endtext' => $end[$language],
        'surveyls_url' => '', 'surveyls_urldescription' => '', 'surveyls_dateformat' => 1, 'surveyls_numberformat' => $language === 'en' ? 0 : 1];
}, $languages));
file_put_contents($out, $doc->saveXML());
echo $out, "\n";
