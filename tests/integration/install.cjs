// SPDX-License-Identifier: GPL-2.0-or-later
// Install the release ZIP through the native LimeSurvey plugin upload, confirmation and activation endpoints.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { launch, local, login, csrf } = require('./common.cjs');

async function main() {
    const base = local(process.argv[2]);
    const file = process.env.LCMO_PACKAGE;
    const browser = await launch();
    const page = await browser.newPage();
    try {
        await login(page, base);
        const manager = base + '/index.php/admin/pluginmanager/sa';
        await page.goto(manager + '/index');
        const upload = await page.request.post(manager + '/upload', { multipart: { ...await csrf(page),
            the_file: { name: path.basename(file), mimeType: 'application/zip', buffer: fs.readFileSync(file) } } });
        assert.equal(upload.status(), 200);
        assert.match(upload.url(), /uploadConfirm/i, 'Upload did not reach the native confirmation page');
        await page.goto(upload.url());
        await page.locator('form[action*=installUploadedPlugin]').locator('button[type=submit],input[type=submit]').last().click();
        await page.goto(manager + '/index?pageSize=100');
        const row = page.locator('tr').filter({ hasText: 'LimeControlMenuOrders' }).first();
        await row.waitFor();
        const id = await row.getAttribute('data-id');
        assert.match(id || '', /^\d+$/);
        const activation = await page.request.post(manager + '/activate', { form: { ...await csrf(page), pluginId: id } });
        assert.equal(activation.status(), 200);
        console.log('Native ZIP upload, installation and activation passed.');
    } catch (error) {
        console.error('Page:', page.url(), (await page.locator('body').innerText().catch(() => '')).slice(-800));
        throw error;
    } finally {
        await browser.close();
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
