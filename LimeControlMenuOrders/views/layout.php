<?php
// SPDX-License-Identifier: GPL-2.0-or-later
/** @var string $lang @var string $title @var string $view @var string $assets @var string $json */
?><!doctype html>
<html lang="<?= CHtml::encode($lang) ?>">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title><?= CHtml::encode($title . ' · ' . LcmoI18n::t('plugin.name')) ?></title>
<link rel="stylesheet" href="<?= CHtml::encode($assets . '/admin.css') ?>">
</head>
<body class="lcmo-admin lcmo-page-<?= CHtml::encode($view) ?>">
<a class="lcmo-skip" href="#lcmo-main"><?= CHtml::encode($lang === 'pl' ? 'Przejdź do treści' : ($lang === 'de' ? 'Zum Inhalt springen' : 'Skip to content')) ?></a>
<header class="lcmo-top">
    <p class="lcmo-brand"><?= CHtml::encode(LcmoI18n::t('plugin.name')) ?></p>
    <nav aria-label="<?= CHtml::encode(LcmoI18n::t('plugin.name')) ?>" class="lcmo-nav" id="lcmo-nav"></nav>
</header>
<main id="lcmo-main" tabindex="-1">
    <h1><?= CHtml::encode($title) ?></h1>
    <div id="lcmo-app"><p><?= CHtml::encode($lang === 'pl' ? 'Wczytywanie…' : ($lang === 'de' ? 'Wird geladen…' : 'Loading…')) ?></p></div>
    <noscript><p class="lcmo-error"><?= CHtml::encode($lang === 'pl' ? 'Ta strona wymaga JavaScript.' : ($lang === 'de' ? 'Diese Seite benötigt JavaScript.' : 'This page requires JavaScript.')) ?></p></noscript>
</main>
<div class="lcmo-toast" role="status" aria-live="polite" id="lcmo-status"></div>
<script type="application/json" id="lcmo-config"><?= $json ?></script>
<?php if ($view === 'tables'): ?><script src="<?= CHtml::encode($assets . '/vendor/qrcode-generator.js') ?>"></script><?php endif; ?>
<script src="<?= CHtml::encode($assets . '/admin.js') ?>"></script>
</body>
</html>
