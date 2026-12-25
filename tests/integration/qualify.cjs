// SPDX-License-Identifier: GPL-2.0-or-later
// End-to-end qualification on a disposable LimeSurvey: editor, QR codes, guest orders on a phone viewport, price tampering,
// availability, staff board, CSV export and survey permissions. Writes browser-report.json into the work folder.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { launch, local, login, direct } = require('./common.cjs');

const [baseArg, sidFull, sidBare, work] = process.argv.slice(2);
const base = local(baseArg);
const shots = process.env.LCMO_SCREENSHOTS || '';
const report = { checks: 0, expectedOrders: [] };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

function check(condition, message) {
    assert.ok(condition, message);
    report.checks++;
}

function watch(page, label) {
    const problems = [];
    page.on('pageerror', error => problems.push(label + ' page error: ' + error.message));
    page.on('console', message => {
        if (message.type() === 'error' && !/favicon|Failed to load resource: the server responded with a status of 4\d\d/.test(message.text())) {
            problems.push(label + ' console: ' + message.text());
        }
    });
    page.on('request', request => {
        const url = new URL(request.url());
        if (!['127.0.0.1', 'localhost'].includes(url.hostname) && !['data:', 'blob:'].includes(url.protocol)) problems.push(label + ' external request: ' + url.href);
    });
    return problems;
}

async function shot(page, name) {
    if (!shots) return;
    fs.mkdirSync(shots, { recursive: true });
    await page.screenshot({ path: path.join(shots, name + '.png'), fullPage: false });
}

function png() {
    const crcTable = Array.from({ length: 256 }, (_, n) => {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        return c >>> 0;
    });
    const crc = buffer => {
        let c = 0xffffffff;
        for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (type, data) => {
        const length = Buffer.alloc(4);
        length.writeUInt32BE(data.length);
        const body = Buffer.concat([Buffer.from(type), data]);
        const sum = Buffer.alloc(4);
        sum.writeUInt32BE(crc(body));
        return Buffer.concat([length, body, sum]);
    };
    const header = Buffer.alloc(13);
    header.writeUInt32BE(120, 0);
    header.writeUInt32BE(120, 4);
    header.set([8, 2, 0, 0, 0], 8);
    const rows = [];
    for (let y = 0; y < 120; y++) {
        rows.push(0);
        for (let x = 0; x < 120; x++) rows.push(110 + (x % 40), 60 + (y % 30), 30);
    }
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))]);
}

async function adminAudit(page, label) {
    const problems = await page.evaluate(() => {
        const out = [];
        const ids = new Map();
        for (const node of document.querySelectorAll('[id]')) ids.set(node.id, (ids.get(node.id) || 0) + 1);
        for (const [id, count] of ids) if (count > 1) out.push('duplicate id ' + id);
        for (const node of document.querySelectorAll('[aria-labelledby],[aria-describedby],label[for]')) {
            for (const attr of ['aria-labelledby', 'aria-describedby', 'for']) {
                for (const id of (node.getAttribute(attr) || '').split(/\s+/).filter(Boolean)) if (!document.getElementById(id)) out.push(attr + ' -> missing ' + id);
            }
        }
        for (const node of document.querySelectorAll('#lcmo-app input:not([type=hidden]), #lcmo-app select, #lcmo-app textarea, #lcmo-app button, .lcmo-nav a')) {
            const labelled = node.getAttribute('aria-label') || (node.id && document.querySelector('label[for="' + CSS.escape(node.id) + '"]'))
                || node.closest('label') || (node.textContent || '').trim();
            if (!labelled) out.push('no accessible name: ' + node.outerHTML.slice(0, 90));
        }
        if (!document.documentElement.lang) out.push('missing lang');
        if (document.querySelectorAll('h1').length !== 1) out.push('expected one h1');
        return out;
    });
    assert.deepEqual(problems, [], label + ': accessibility problems');
    report.checks++;
}

async function guestAudit(page, label) {
    const problems = await page.evaluate(() => {
        const out = [];
        const ids = new Map();
        for (const node of document.querySelectorAll('.lcmo [id], dialog [id]')) ids.set(node.id, (ids.get(node.id) || 0) + 1);
        for (const [id, count] of ids) if (count > 1) out.push('duplicate id ' + id);
        for (const node of document.querySelectorAll('.lcmo [aria-labelledby], .lcmo [aria-describedby], .lcmo label[for]')) {
            // LimeSurvey's own hidden field: since 7.16 it always points to a help text, even when the question has none.
            if (node.closest('.lcmo-native')) continue;
            for (const attr of ['aria-labelledby', 'aria-describedby', 'for']) {
                for (const id of (node.getAttribute(attr) || '').split(/\s+/).filter(Boolean)) if (!document.getElementById(id)) out.push(attr + ' -> missing ' + id);
            }
        }
        for (const node of document.querySelectorAll('.lcmo button, .lcmo input:not([type=hidden]), .lcmo textarea')) {
            const r = node.getBoundingClientRect();
            if (!r.width || getComputedStyle(node).visibility === 'hidden' || node.closest('.lcmo-native')) continue;
            const named = node.getAttribute('aria-label') || (node.textContent || '').trim() || (node.id && document.querySelector('label[for="' + CSS.escape(node.id) + '"]')) || node.closest('label');
            if (!named) out.push('no accessible name: ' + node.outerHTML.slice(0, 90));
            if (node.matches('button') && (r.height < 44 || r.width < 44)) out.push('button below 44px: ' + node.outerHTML.slice(0, 90));
        }
        const doc = document.documentElement;
        if (doc.scrollWidth > doc.clientWidth + 1) out.push('horizontal scroll ' + doc.scrollWidth + ' > ' + doc.clientWidth);
        return out;
    });
    assert.deepEqual(problems, [], label + ': guest accessibility problems');
    report.checks++;
}

async function config(page) {
    return JSON.parse(await page.locator('#lcmo-config').textContent());
}

/* ---------------------------------------------------------------- admin: editor */

async function editor(browser) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const problems = watch(page, 'editor');
    await login(page, base);
    await page.goto(direct(base, 'editor', sidBare));
    await page.locator('#lcmo-question').waitFor();
    const cfg = await config(page);
    check(cfg.questions.some(q => q.code === 'ORDER' && !q.attached), 'bare survey: ORDER not attached yet');
    check(await page.locator('.lcmo-notice').first().isVisible(), 'not-attached notice shown');
    check(await page.locator('.lcmo-nav a[aria-current=page]').textContent() === 'Menu editor', 'navigation marks current page');
    await page.getByRole('button', { name: 'Insert sample café menu' }).click();
    check(await page.locator('.lcmo-category-editor').count() === 4, 'sample inserts 4 categories');
    await adminAudit(page, 'editor with sample');

    // Invalid price: the server rejects it and the error summary links to the field.
    await page.locator('details[data-path="categories.0.items.0"] > summary').click();
    const price = page.locator('[id="f-categories.0.items.0.price"]');
    await price.fill('abc');
    await page.locator('#lcmo-save').click();
    const summary = page.locator('.lcmo-error-summary');
    await summary.waitFor({ state: 'visible' });
    check(await summary.evaluate(node => node === document.activeElement), 'error summary receives focus');
    check(/Enter a price between 0 and 100,000/.test(await summary.textContent()), 'price error explained');
    await summary.locator('a').first().click();
    check(await page.evaluate(() => document.activeElement && document.activeElement.id) === 'f-categories.0.items.0.price', 'error link focuses the field');
    check(await page.locator('[id="f-categories.0.items.0.price"]').getAttribute('aria-invalid') === 'true', 'field marked invalid');
    await page.locator('[id="f-categories.0.items.0.price"]').fill('9,50');

    // Photo upload into the survey files, then save.
    await page.locator('[id="f-categories.0.items.0.image-u"]').setInputFiles({ name: 'espresso.png', mimeType: 'image/png', buffer: png() });
    await page.locator('#lcmo-status', { hasText: 'Photo uploaded.' }).waitFor();
    const image = await page.locator('[id="f-categories.0.items.0.image"]').inputValue();
    check(/^lcmo\/[a-f0-9]{16}\.png$/.test(image), 'uploaded photo selected: ' + image);
    const rejected = await page.request.post(new URL(cfg.urls.upload, page.url()).href, { multipart: { [cfg.csrf.name]: cfg.csrf.token,
        image: { name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('<?php echo 1;') } } });
    check(rejected.status() === 415, 'non-image upload rejected: ' + rejected.status());
    await page.locator('#lcmo-save').click();
    await page.locator('#lcmo-status', { hasText: 'Menu saved.' }).waitFor();
    check(await page.locator('.lcmo-ok', { hasText: 'connected' }).isVisible(), 'question now attached');
    const imageResponse = await page.request.get(new URL(cfg.imageBase + image, page.url()).href);
    check(imageResponse.status() === 200, 'uploaded photo is served');
    await shot(page, 'admin-editor');

    // Stale revision and missing CSRF token are refused.
    const saveUrl = new URL(cfg.urls.save, page.url()).href;
    const stale = await page.request.post(saveUrl, { form: { [cfg.csrf.name]: cfg.csrf.token, code: 'ORDER', expected: 'old', menu: JSON.stringify(cfg.sample) } });
    check(stale.status() === 409, 'stale save refused: ' + stale.status());
    const noToken = await page.request.post(saveUrl, { form: { code: 'ORDER', expected: '', menu: JSON.stringify(cfg.sample) } });
    check([400, 403].includes(noToken.status()), 'save without CSRF token refused: ' + noToken.status());

    // Edit the menu of the active example survey: add the kitchen e-mail address.
    await page.goto(direct(base, 'editor', sidFull));
    await page.locator('#lcmo-question').waitFor();
    check(await page.locator('.lcmo-notice', { hasText: 'The survey is active' }).isVisible(), 'active survey warning');
    await page.locator('details.lcmo-settings > summary').click();
    await page.locator('[id="f-notify"]').fill('kuchnia@example.invalid');
    await page.locator('#lcmo-save').click();
    await page.locator('#lcmo-status', { hasText: 'Menu saved.' }).waitFor();
    assert.deepEqual(problems, []);
    await context.close();
}

/* ---------------------------------------------------------------- admin: tables */

async function tables(browser) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const problems = watch(page, 'tables');
    await login(page, base);
    await page.goto(direct(base, 'tables', sidFull));
    await page.locator('.lcmo-qr-card').first().waitFor();
    check(await page.locator('.lcmo-qr-card').count() === 14, 'QR codes for tables 1-12, Bar and the counter');
    check(await page.locator('svg.lcmo-qr path').first().getAttribute('d').then(d => d.length > 500), 'QR modules drawn');
    await adminAudit(page, 'tables');
    const links = await page.locator('.lcmo-qr-url a').evaluateAll(nodes => nodes.map(node => node.href));
    const table3 = links.find(link => /[?&/]table[=/]3(?:[&/]|$)/.test(link));
    check(!!table3 && /tsig/.test(table3), 'table 3 link is signed');
    await shot(page, 'admin-tables');
    await page.locator('#lcmo-list').fill('20-21');
    await page.getByRole('button', { name: 'Generate codes' }).click();
    await page.locator('.lcmo-qr-card').first().waitFor();
    check(await page.locator('.lcmo-qr-card').count() === 3, 'custom table list');
    assert.deepEqual(problems, []);
    await context.close();
    return { table3, counter: links[links.length - 1] };
}

/* ---------------------------------------------------------------- guest */

async function guestPage(browser, url, label, locale) {
    const context = await browser.newContext({ ...PHONE, locale: locale || 'pl-PL' });
    const page = await context.newPage();
    const problems = watch(page, label);
    await page.goto(url);
    await page.locator('.lcmo.lcmo-ready').waitFor();
    return { context, page, problems };
}

async function submit(page) {
    await page.locator('#ls-button-submit').scrollIntoViewIfNeeded();
    await Promise.all([page.waitForNavigation(), page.locator('#ls-button-submit').click()]);
}

/** LimeSurvey reports a failed validation in its own modal; close it like a guest would before continuing. */
async function dismissAlert(page) {
    const modal = page.locator('#bootstrap-alert-box-modal.show, .modal.show[role=dialog]').first();
    try {
        await modal.waitFor({ state: 'visible', timeout: 3000 });
    } catch (error) {
        return false;
    }
    const close = modal.locator('[data-bs-dismiss=modal], [data-dismiss=modal], .modal-footer button').first();
    if (await close.count()) await close.click();
    else await page.keyboard.press('Escape');
    await modal.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => !document.querySelector('.modal-backdrop'));
    return true;
}

async function tamper(page, payload) {
    const cfg = JSON.parse(await page.locator('.lcmo-config').textContent());
    await page.route('**/*', async route => {
        const request = route.request();
        if (request.method() !== 'POST') return route.continue();
        const form = new URLSearchParams(request.postData() || '');
        assert.ok(form.has(cfg.field), 'order field posted');
        form.set(cfg.field, typeof payload === 'function' ? payload(cfg) : payload);
        await route.continue({ postData: form.toString() });
    });
    await submit(page);
    await page.unroute('**/*');
    report.nativeAlerts = (report.nativeAlerts || 0) + (await dismissAlert(page) ? 1 : 0);
}

async function guestOrders(browser, links) {
    // Order 1: table 3 from the signed QR link, Polish, espresso + 2 large cappuccinos with oat milk and extra shot.
    const first = await guestPage(browser, links.table3, 'guest-pl');
    const p = first.page;
    await shot(p, 'guest-menu');
    await p.locator('[data-lcmo-item="espresso"] [data-focus="add"]').click();
    await p.locator('[data-lcmo-item="cappuccino"] [data-focus="choose"]').click();
    const dialog = p.locator('dialog[open]');
    await dialog.waitFor();
    await dialog.locator('input[type=radio][value=L]').check({ force: true });
    await dialog.locator('input[type=checkbox][value=oat]').check({ force: true });
    await dialog.locator('input[type=checkbox][value=shot]').check({ force: true });
    await dialog.locator('.lcmo-stepper button').nth(1).click();
    await shot(p, 'guest-dialog');
    await dialog.locator('.lcmo-btn-primary').click();
    await p.waitForSelector('dialog[open]', { state: 'detached' });
    check(/Stolik: 3/.test(await p.locator('.lcmo-cart').textContent()), 'table 3 shown from QR link');
    await p.locator('input[data-focus="mode-onsite"]').check({ force: true });
    await p.locator('textarea[id$="-note"]').fill('Bez cukru, proszę');
    check(/49,00/.test(await p.locator('.lcmo-total-value').textContent()), 'cart total 49,00');
    await guestAudit(p, 'guest cart');
    await p.locator('.lcmo-cart').scrollIntoViewIfNeeded();
    await shot(p, 'guest-cart');
    await submit(p);
    await p.locator('text=Przyjęliśmy zamówienie nr').waitFor();
    report.firstResponse = Number((await p.locator('text=Przyjęliśmy zamówienie nr').textContent()).match(/\d+/)[0]);
    await shot(p, 'guest-done');
    report.expectedOrders.push({ table: '3', total: 4900, lines: [['espresso', null, [], 1, 900], ['cappuccino', 'L', ['oat', 'shot'], 2, 4000]] });
    assert.deepEqual(first.problems, []);
    await first.context.close();

    // Order 2: English, table 7 typed into an unsigned link; three tampering attempts are rejected before a valid order.
    const second = await guestPage(browser, base + '/index.php/' + sidFull + '?lang=en&newtest=Y', 'guest-en', 'en-GB');
    const q = second.page;
    await q.locator('[data-lcmo-item="espresso"] [data-focus="add"]').click();
    await q.locator('[data-lcmo-item="espresso"] [data-focus="plus"]').click();
    await q.locator('input[data-focus="mode-onsite"]').check({ force: true });
    await q.locator('.lcmo-cart input.lcmo-input[type=text]').fill('7');
    const before = await q.locator('.lcmo-total-value').textContent();
    check(/18\.00/.test(before), 'english cart total 18.00: ' + before);

    await tamper(q, JSON.stringify({ v: 1, lines: [{ item: 'espresso', qty: 1, unit: 1, total: 1 }], count: 1, total: 1, mode: 'onsite', table: '7' }));
    await q.locator('.lcmo-issues').waitFor();
    check(/could not be read/.test(await q.locator('.lcmo-issues').textContent()), 'forged canonical order rejected');

    await tamper(q, cfg => JSON.stringify({ v: 1, rev: cfg.menu.rev, lines: [{ i: 'espresso', q: 2 }], note: '', mode: 'onsite', table: '7', expect: 100 }));
    await q.locator('.lcmo-issues').waitFor();
    check(/prices have changed/.test(await q.locator('.lcmo-issues').textContent()), 'client-side price change rejected');
    check(/18\.00/.test(await q.locator('.lcmo-total-value').textContent()), 'cart restored with the server price');

    await tamper(q, cfg => JSON.stringify({ v: 1, rev: cfg.menu.rev, lines: [{ i: 'espresso', q: 2 }], note: '', mode: 'onsite', table: '99', expect: 1800 }));
    await q.locator('.lcmo-issues').waitFor();
    check(/valid table number/.test(await q.locator('.lcmo-issues').textContent()), 'table outside the list rejected');
    await q.locator('.lcmo-cart input.lcmo-input[type=text]').fill('7');
    await guestAudit(q, 'guest issues');
    await submit(q);
    await q.locator('text=We have received order no.').waitFor();
    report.expectedOrders.push({ table: '7', total: 1800, lines: [['espresso', null, [], 2, 1800]] });
    assert.deepEqual(second.problems, []);
    await second.context.close();
}

/* ---------------------------------------------------------------- staff board */

async function board(browser) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    const problems = watch(page, 'board');
    await login(page, base);
    await page.goto(direct(base, 'orders', sidFull));
    await page.locator('.lcmo-order').nth(1).waitFor();
    check(await page.locator('.lcmo-order').count() === 2, 'two open orders on the board');
    const firstCard = page.locator('.lcmo-order').filter({ hasText: 'Table 3' });
    check(/2 × Cappuccino/.test(await firstCard.textContent()) && /Bez cukru/.test(await firstCard.textContent()), 'ticket shows items and note');
    check(/49\.00|49,00/.test(await firstCard.locator('.lcmo-order-total').textContent()), 'ticket total');
    await adminAudit(page, 'board');
    await shot(page, 'admin-orders');
    const cfg = await config(page);
    await firstCard.locator('select').selectOption('preparing');
    await page.locator('#lcmo-status', { hasText: 'Preparing' }).waitFor();
    const secondCard = page.locator('.lcmo-order').filter({ hasText: 'Table 7' });
    await secondCard.locator('select').selectOption('served');
    await page.locator('#lcmo-status', { hasText: 'Served' }).waitFor();
    await page.waitForFunction(() => document.querySelectorAll('.lcmo-order').length === 1);
    check(true, 'served order leaves the open list');
    const feedUrl = new URL(cfg.urls.feed, page.url());
    feedUrl.searchParams.set('filter', 'all');
    const feed = await (await page.request.get(feedUrl.href)).json();
    check(feed.orders.map(order => order.status).sort().join() === 'preparing,served', 'statuses stored: ' + feed.orders.map(o => o.status));

    // Availability: switch espresso off; the guest sees it sold out and the server rejects it.
    await page.locator('[id="lcmo-av-ORDER-item-espresso-"]').click();
    await page.locator('#lcmo-status', { hasText: 'unavailable' }).waitFor();
    const guest = await guestPage(browser, base + '/index.php/' + sidFull + '?lang=pl&newtest=Y', 'guest-soldout');
    check(await guest.page.locator('[data-lcmo-item="espresso"] .lcmo-soldout').isVisible(), 'guest sees espresso sold out');
    await guest.page.locator('[data-lcmo-item="granola"] [data-focus="add"]').click();
    await guest.page.locator('input[data-focus="mode-takeaway"]').check({ force: true });
    await tamper(guest.page, cfg => JSON.stringify({ v: 1, rev: cfg.menu.rev, lines: [{ i: 'espresso', q: 1 }], note: '', mode: 'takeaway', expect: 900 }));
    await guest.page.locator('.lcmo-issues').waitFor();
    check(/nie są już dostępne|niedostępn/i.test(await guest.page.locator('.lcmo-issues').textContent()), 'sold-out item rejected by the server');
    assert.deepEqual(guest.problems, []);
    await guest.context.close();
    await page.locator('[id="lcmo-av-ORDER-item-espresso-"]').click();
    await page.locator('#lcmo-status', { hasText: ': available' }).waitFor();

    // CSV exports.
    for (const format of ['lines', 'orders']) {
        const response = await page.request.get(new URL(cfg.urls[format === 'lines' ? 'exportLines' : 'exportOrders'], page.url()).href);
        check(response.status() === 200 && /text\/csv/.test(response.headers()['content-type']), 'CSV export ' + format);
        fs.writeFileSync(path.join(work, 'export-' + format + '.csv'), await response.body());
    }
    assert.deepEqual(problems, []);
    await context.close();
}

/* ---------------------------------------------------------------- permissions */

async function permissions(browser) {
    const suffix = process.env.LCMO_ROLE_RUN;
    const password = process.env.LCMO_ROLE_PASSWORD;
    const expected = {
        waiter: { editor: 403, tables: 403, orders: 200, feed: 200, export: 403, status: 200, availability: 200, save: 403 },
        viewer: { editor: 403, tables: 403, orders: 200, feed: 200, export: 403, status: 403, availability: 403, save: 403 },
        author: { editor: 200, tables: 200, orders: 403, feed: 403, export: 403, status: 403, availability: 200, save: 422 },
        none: { editor: 403, tables: 403, orders: 403, feed: 403, export: 403, status: 403, availability: 403, save: 403 },
    };
    for (const [role, rules] of Object.entries(expected)) {
        const context = await browser.newContext();
        const page = await context.newPage();
        await login(page, base, 'lcmo_' + role + '_' + suffix, password);
        // The CSRF token changes at sign-in; take the current one from the LimeSurvey admin page.
        await page.goto(base + '/index.php/admin');
        const pair = await page.evaluate(() => (window.LS && LS.data && LS.data.csrfToken ? [LS.data.csrfTokenName, LS.data.csrfToken]
            : (input => input && [input.name, input.value])(document.querySelector('input[type=hidden][name*=CSRF i]'))));
        assert.ok(pair && pair[1], role + ': CSRF token available');
        const token = { [pair[0]]: pair[1] };
        for (const [action, status] of Object.entries(rules)) {
            let response;
            if (['status', 'availability', 'save'].includes(action)) {
                const form = { ...token, ...{ status: { id: '1', status: 'ready' }, availability: { question: 'ORDER', kind: 'item', item: 'granola', option: '', available: '1' },
                    save: { code: 'ORDER', expected: '', menu: '{}' } }[action] };
                response = await page.request.post(direct(base, action, sidFull), { form, maxRedirects: 0 });
            } else {
                response = await page.request.get(direct(base, action, sidFull, action === 'export' ? { format: 'lines' } : {}), { maxRedirects: 0 });
            }
            check(response.status() === status, role + ' ' + action + ': ' + response.status() + ' (expected ' + status + ')');
        }
        await context.close();
    }
    const anonymous = await browser.newContext();
    const page = await anonymous.newPage();
    const feed = await page.request.get(direct(base, 'feed', sidFull), { maxRedirects: 0 });
    check(feed.status() === 401, 'anonymous feed refused: ' + feed.status());
    await page.goto(direct(base, 'orders', sidFull));
    check(/authentication/.test(page.url()), 'anonymous board redirects to login');
    await anonymous.close();
}

async function main() {
    const browser = await launch();
    try {
        await editor(browser);
        const links = await tables(browser);
        await guestOrders(browser, links);
        await board(browser);
        await permissions(browser);
        fs.writeFileSync(path.join(work, 'browser-report.json'), JSON.stringify(report, null, 2));
        console.log('Browser qualification passed: ' + report.checks + ' checks.');
    } finally {
        await browser.close();
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
