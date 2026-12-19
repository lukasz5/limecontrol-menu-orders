// SPDX-License-Identifier: GPL-2.0-or-later
// Native plugin deactivation (with the dependency guard) and menu detaching through the plugin endpoint.
'use strict';
const assert = require('node:assert/strict');
const { launch, local, login, csrf, direct } = require('./common.cjs');

async function main() {
    const [baseArg, mode, sid] = process.argv.slice(2);
    const base = local(baseArg);
    const browser = await launch();
    const page = await browser.newPage();
    try {
        await login(page, base);
        if (mode === 'detach') {
            await page.goto(direct(base, 'editor', sid));
            const config = JSON.parse(await page.locator('#lcmo-config').textContent());
            for (const question of config.questions.filter(q => q.attached || q.code === 'ORDER')) {
                const response = await page.request.post(new URL(config.urls.detach, page.url()).href, { form: { [config.csrf.name]: config.csrf.token, code: question.code } });
                assert.equal(response.status(), 200, 'detach ' + question.code);
            }
            return;
        }
        assert.ok(['activate', 'deactivate'].includes(mode));
        const manager = base + '/index.php/admin/pluginmanager/sa';
        await page.goto(manager + '/index?pageSize=100');
        const id = await page.locator('tr').filter({ hasText: 'LimeControlMenuOrders' }).first().getAttribute('data-id');
        const response = await page.request.post(manager + '/' + mode, { form: { ...await csrf(page), pluginId: id } });
        assert.equal(response.status(), 200, mode);
    } finally {
        await browser.close();
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
