// SPDX-License-Identifier: GPL-2.0-or-later
// Regression checks for the defects fixed in 0.1.1: real orders next to rejected forgeries, a full board, deleted responses
// and the language of the staff panel. Later: the category bar under the fixed header of LimeSurvey's own survey themes.
'use strict';
const assert = require('node:assert/strict');
const { launch, local, login, direct } = require('./common.cjs');

const TITLES = { pl: 'Zamówienia', en: 'Orders', de: 'Bestellungen' };

async function feed(page, base, sid) {
    const response = await page.request.get(direct(base, 'feed', sid, { filter: 'open' }));
    assert.equal(response.status(), 200, 'feed');
    return response.json();
}

async function order(browser, base, sid, variant) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'pl-PL' });
    const page = await context.newPage();
    // A table scanned earlier in the same browser must not stay with an order started from the counter link.
    await page.goto(base + '/index.php/' + sid + '?lang=pl&table=5');
    await page.goto(base + '/index.php/' + sid + '?lang=pl&newtest=Y');
    if (variant !== 'encrypted') await Promise.all([page.waitForNavigation(), page.locator('#ls-button-submit').click()]);
    await page.locator('.lcmo.lcmo-ready').waitFor();
    await page.locator('[data-lcmo-item="espresso"] [data-focus="add"]').click();
    await page.locator('input[data-focus="mode-takeaway"]').check({ force: true });
    await page.locator('textarea[id$="-note"]').fill('Uwaga: {6*7} "cudzysłów" & <b>znacznik</b>\u0085 😊');
    await page.locator('#ls-button-submit').scrollIntoViewIfNeeded();
    await Promise.all([page.waitForNavigation(), page.locator('#ls-button-submit').click()]);
    await page.locator('text=Przyjęliśmy zamówienie nr').waitFor();
    await context.close();
}

async function header(browser, base, sid, theme) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'pl-PL' });
    const page = await context.newPage();
    await page.goto(base + '/index.php/' + sid + '?lang=pl&newtest=Y');
    await page.locator('.lcmo.lcmo-ready').waitFor();
    const look = () => page.evaluate(() => {
        const nav = document.querySelector('#survey-nav').getBoundingClientRect();
        const bar = document.querySelector('.lcmo-cats').getBoundingClientRect();
        const link = document.querySelector('.lcmo-cats a').getBoundingClientRect();
        const hit = document.elementFromPoint(link.left + link.width / 2, link.top + link.height / 2);
        return { fixed: getComputedStyle(document.querySelector('#survey-nav')).position, nav: nav.bottom, top: bar.top, bottom: bar.bottom,
            reachable: !!hit && !!hit.closest('.lcmo-cats') };
    });
    await page.evaluate(() => window.scrollTo({ top: 900, behavior: 'instant' }));
    await page.waitForTimeout(200);
    const seen = await look();
    assert.equal(seen.fixed, 'fixed', theme + ': the theme has a fixed header');
    assert.ok(seen.reachable && Math.abs(seen.top - seen.nav) <= 1, theme + ': category bar sticks below the theme header: ' + JSON.stringify(seen));
    await page.locator('.lcmo-cats a').nth(2).click();
    await page.waitForTimeout(900);
    const heading = await page.locator('.lcmo-category-name').nth(2).boundingBox();
    assert.ok(heading.y >= (await look()).bottom && heading.y < 400, theme + ': category heading visible below the bar, at ' + heading.y);
    await context.close();
}

async function main() {
    const [baseArg, mode, json] = process.argv.slice(2);
    const base = local(baseArg);
    const data = JSON.parse(json);
    const browser = await launch();
    try {
        if (mode === 'orders') {
            for (const [variant, sid] of Object.entries(data)) await order(browser, base, sid, variant);
            return;
        }
        if (mode === 'header') {
            await header(browser, base, data.sid, data.theme);
            return;
        }
        if (mode === 'languages') {
            for (const language of ['pl', 'de', 'en']) {
                const context = await browser.newContext();
                const page = await context.newPage();
                await login(page, base, null, null, language);
                await page.goto(direct(base, 'orders', data.sid));
                await page.locator('.lcmo-order').first().waitFor();
                assert.equal((await page.locator('h1').first().textContent()).trim(), TITLES[language], 'panel language ' + language);
                assert.equal(await page.locator('html').getAttribute('lang'), language);
                const text = await page.locator('.lcmo-order').first().textContent();
                assert.ok(/Espresso/.test(text) && text.includes('{6*7} "cudzysłów" & <b>znacznik</b>'), 'encrypted order readable on the board: ' + text);
                await context.close();
            }
            return;
        }
        const page = await browser.newPage();
        await login(page, base);
        const answer = await feed(page, base, data.sid);
        if (mode === 'full') {
            assert.equal(answer.orders.length, 200);
            assert.equal(answer.hidden, data.hidden);
            assert.equal(answer.orders[199].response, data.last, 'the newest order is on the board');
            await page.goto(direct(base, 'orders', data.sid));
            await page.locator('.lcmo-orders .lcmo-notice', { hasText: String(data.hidden) }).waitFor();
            const total = await page.locator('.lcmo-order-total').last().textContent();
            assert.ok(/900/.test(total) && !/[.,]\d\d/.test(total), 'amount in a currency without decimals: ' + total);
        } else {
            assert.deepEqual([answer.orders.length, answer.hidden], [0, 0]);
            await page.goto(direct(base, 'tables', data.sid));
            const links = await page.evaluate(() => document.documentElement.innerHTML.match(/"counter":"[^"]*"/)?.[0] || '');
            assert.match(links, /newtest(=|\\u003D|\/)Y/, 'counter link forgets the scanned table: ' + links);
        }
    } finally {
        await browser.close();
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
