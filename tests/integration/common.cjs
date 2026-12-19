// SPDX-License-Identifier: GPL-2.0-or-later
// Shared helpers for the integration scripts (local disposable LimeSurvey only).
'use strict';
const fs = require('node:fs');

function playwright() {
    for (const candidate of [process.env.PLAYWRIGHT, 'playwright']) {
        if (!candidate) continue;
        try {
            return require(candidate);
        } catch (error) {
            if (error.code !== 'MODULE_NOT_FOUND') throw error;
        }
    }
    throw new Error('Install playwright or set PLAYWRIGHT to its module path');
}

async function launch() {
    const executable = [process.env.CHROMIUM, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(file => file && fs.existsSync(file));
    return playwright().chromium.launch(executable ? { executablePath: executable } : {});
}

function local(base) {
    if (!['127.0.0.1', 'localhost'].includes(new URL(base).hostname)) throw new Error('Loopback LimeSurvey required');
    return base;
}

async function login(page, base, user, password, lang) {
    await page.goto(base + '/index.php/admin/authentication/sa/login');
    await page.locator('#user').fill(user || process.env.LCMO_ADMIN_USER);
    await page.locator('#password').fill(password || process.env.LCMO_ADMIN_PASSWORD);
    const language = page.locator('select[name=loginlang]');
    if (await language.count()) await language.selectOption(lang || 'en', { force: true });
    await page.locator('[name=login_submit]').click();
    await page.locator('#user').waitFor({ state: 'detached' });
}

async function csrf(page) {
    const token = page.locator('input[type=hidden][name*=CSRF i]').first();
    return { [await token.getAttribute('name')]: await token.inputValue() };
}

function direct(base, fn, sid, params) {
    return base + '/index.php/plugins/direct?' + new URLSearchParams({ plugin: 'LimeControlMenuOrders', function: fn, sid: String(sid), ...(params || {}) });
}

module.exports = { playwright, launch, local, login, csrf, direct };
