// SPDX-License-Identifier: GPL-2.0-or-later
// The native question editor opens and saves an order question while the plugin is active (HTTP 500 in 0.1.1).
'use strict';
const assert = require('node:assert/strict');
const { launch, local, login } = require('./common.cjs');

async function main() {
    const base = local(process.argv[2]);
    const url = base + '/index.php/questionAdministration/edit/questionId/' + Number(process.argv[3]);
    const browser = await launch();
    const page = await browser.newPage();
    try {
        await login(page, base);
        const response = await page.goto(url);
        assert.equal(response.status(), 200, 'question editor');
        const form = page.locator('#edit-question-form');
        await form.waitFor({ state: 'attached' });
        assert.equal(await page.locator('[name*="lcmo_menu"]').count(), 0, 'the menu is not part of the question form');
        // The page opens on the question summary; the form is behind the Edit button.
        await page.locator('[onclick*="questionEditor.showEditor"]').first().click();
        await page.locator('#save-button-create-question').waitFor();
        assert.equal(await page.getByText('LimeControl menu', { exact: true }).filter({ visible: true }).count(), 0, 'no empty setting is shown');
        const [saved] = await Promise.all([
            page.waitForResponse(answer => /saveQuestionData/.test(answer.url()) && answer.request().method() === 'POST'),
            page.locator('#save-button-create-question').click(),
        ]);
        assert.ok(saved.status() < 400, 'saving the question: ' + saved.status());
        await page.waitForLoadState();
        assert.equal((await page.goto(url)).status(), 200, 'question editor after saving');
    } finally {
        await browser.close();
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
