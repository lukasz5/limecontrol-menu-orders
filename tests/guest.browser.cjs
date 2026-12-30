// SPDX-License-Identifier: GPL-2.0-or-later
// Guest view in Chromium at phone width: ordering, dialog, keyboard, focus, accessibility checks and payload.
// Run: node tests/guest.browser.cjs   (PLAYWRIGHT=<path to playwright module>, CHROMIUM=<browser executable> optional)
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');

function loadPlaywright() {
    const candidates = [process.env.PLAYWRIGHT, 'playwright'].filter(Boolean);
    for (const candidate of candidates) {
        try {
            return require(candidate);
        } catch (error) {
            if (error.code !== 'MODULE_NOT_FOUND') throw error;
        }
    }
    throw new Error('Install playwright or set PLAYWRIGHT to its module path');
}

function png(width, height) {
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
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header.set([8, 2, 0, 0, 0], 8);
    const raw = Buffer.alloc((width * 3 + 1) * height);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) raw.set([120, 70 + x % 60, 40], y * (width * 3 + 1) + 1 + x * 3);
    }
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const assets = path.join(__dirname, '../LimeControlMenuOrders/assets');
const php = process.env.PHP_BINARY || 'php';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lcmo-browser-'));
fs.writeFileSync(path.join(tmp, 'espresso.png'), png(32, 32));
fs.copyFileSync(path.join(assets, 'menu.js'), path.join(tmp, 'menu.js'));
fs.copyFileSync(path.join(assets, 'menu.css'), path.join(tmp, 'menu.css'));

function page(name, options, header) {
    const config = execFileSync(php, [path.join(__dirname, 'fixtures/guest-config.php'), JSON.stringify(options)], { encoding: 'utf8' });
    const html = `<!doctype html><html lang="${options.language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Test</title><link rel="stylesheet" href="menu.css"><style>body{font-family:system-ui,sans-serif;margin:0;padding:16px;background:#fff}</style></head><body>${header || ''}
<form id="limesurvey" method="post" action="#"><h1>Kawiarnia</h1><div class="question-container"><div class="question-text">Zamówienie</div>
<div class="lcmo" data-lcmo-question="ORDER"><script type="application/json" class="lcmo-config">${config}</script>
<noscript><p class="lcmo-alert" role="alert">noscript</p></noscript><div class="lcmo-native"><textarea class="form-control" name="123456X1X1" id="answer123456X1X1"></textarea></div></div></div>
<p><button type="submit" name="move" value="moveprev" id="prev">Wstecz</button> <button type="submit" name="move" value="movesubmit" id="send">Wyślij</button></p></form>
<script src="menu.js"></script>
<script>window.__submits=[];document.addEventListener('DOMContentLoaded',function(){document.getElementById('limesurvey').addEventListener('submit',function(e){window.__submits.push({prevented:e.defaultPrevented,move:e.submitter&&e.submitter.value});e.preventDefault();});});</script>
</body></html>`;
    const file = path.join(tmp, name + '.html');
    fs.writeFileSync(file, html);
    return 'file://' + file;
}

async function payload(p) {
    const value = await p.$eval('#answer123456X1X1', node => node.value);
    return value ? JSON.parse(value) : null;
}

async function audit(p, label) {
    const problems = await p.evaluate(() => {
        const out = [];
        const ids = new Map();
        for (const node of document.querySelectorAll('[id]')) ids.set(node.id, (ids.get(node.id) || 0) + 1);
        for (const [id, count] of ids) if (count > 1) out.push('duplicate id ' + id);
        for (const node of document.querySelectorAll('[aria-labelledby],[aria-describedby],[aria-controls],label[for]')) {
            for (const attr of ['aria-labelledby', 'aria-describedby', 'aria-controls', 'for']) {
                for (const id of (node.getAttribute(attr) || '').split(/\s+/).filter(Boolean)) {
                    if (!document.getElementById(id)) out.push(attr + ' points to missing ' + id);
                }
            }
        }
        const visible = node => { const r = node.getBoundingClientRect(); const s = getComputedStyle(node); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden'; };
        for (const node of document.querySelectorAll('.lcmo button, .lcmo a, .lcmo input, .lcmo textarea, dialog button, dialog input')) {
            if (!visible(node)) continue;
            const name = (node.getAttribute('aria-label') || node.textContent || '').trim()
                || (node.id && document.querySelector('label[for="' + node.id + '"]')) || node.closest('label');
            if (!name) out.push('no accessible name: ' + node.outerHTML.slice(0, 80));
            const rect = node.getBoundingClientRect();
            const target = node.matches('input[type="radio"],input[type="checkbox"]') ? node.closest('label').getBoundingClientRect() : rect;
            if (target.width < 24 || target.height < 24) out.push('target below 24px: ' + node.outerHTML.slice(0, 80));
            if (node.matches('button') && (rect.height < 44 || rect.width < 44)) out.push('button below 44px: ' + node.outerHTML.slice(0, 80));
        }
        for (const img of document.querySelectorAll('.lcmo img')) if (!img.hasAttribute('alt')) out.push('image without alt');
        const channel = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
        const lum = rgb => 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
        const parse = value => (value.match(/[\d.]+/g) || []).map(Number);
        const background = node => {
            for (let n = node; n; n = n.parentElement) {
                const c = parse(getComputedStyle(n).backgroundColor);
                if (c.length >= 3 && (c.length === 3 || c[3] > 0.5)) return c;
            }
            return [255, 255, 255];
        };
        for (const node of document.querySelectorAll('.lcmo-app *, dialog *')) {
            if (!visible(node) || ![...node.childNodes].some(child => child.nodeType === 3 && child.textContent.trim())) continue;
            const style = getComputedStyle(node);
            const fg = parse(style.color);
            const bg = background(node);
            const ratio = (Math.max(lum(fg), lum(bg)) + 0.05) / (Math.min(lum(fg), lum(bg)) + 0.05);
            const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700);
            if (ratio < (large ? 3 : 4.5) && !node.closest('[aria-disabled="true"],.lcmo-choice-off')) {
                out.push('contrast ' + ratio.toFixed(2) + ' ' + node.className + ': ' + node.textContent.trim().slice(0, 30));
            }
        }
        const doc = document.documentElement;
        if (doc.scrollWidth > doc.clientWidth + 1) out.push('horizontal scroll ' + doc.scrollWidth + ' > ' + doc.clientWidth);
        return out;
    });
    assert.deepEqual(problems, [], label + ': accessibility problems');
}

async function notObscured(p) {
    return p.evaluate(() => {
        const node = document.activeElement;
        const rect = node.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return !!hit && (hit === node || node.contains(hit));
    });
}

(async () => {
    const { chromium } = loadPlaywright();
    const executable = [process.env.CHROMIUM, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(file => file && fs.existsSync(file));
    const browser = await chromium.launch(executable ? { executablePath: executable } : {});
    const external = [];
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, locale: 'pl-PL' });
        context.on('request', request => { if (!request.url().startsWith('file://')) external.push(request.url()); });
        const p = await context.newPage();
        const errors = [];
        p.on('pageerror', error => errors.push(error.message));
        await p.goto(page('pl', { language: 'pl' }));
        await p.waitForSelector('.lcmo-app');
        assert.equal(await p.isVisible('#answer123456X1X1'), false, 'native textarea hidden');
        assert.equal(await p.locator('.lcmo-cats a').count(), 4, 'category navigation');
        assert.match(await p.textContent('[data-lcmo-item="brownie"]'), /Chwilowo niedostępne/);
        assert.equal(await p.locator('[data-lcmo-item="brownie"] button').count(), 0, 'no add button for unavailable item');
        assert.match(await p.textContent('[data-lcmo-item="cappuccino"] .lcmo-price'), /od\s12,00\szł/);
        assert.match(await p.textContent('[data-lcmo-item="shakshuka"]'), /Ostrość: 2 z 3/);
        assert.match(await p.textContent('[data-lcmo-item="granola"] .lcmo-allergens'), /Gluten, Mleko, Orzechy/);
        assert.equal(await p.getAttribute('[data-lcmo-item="espresso"] img', 'alt'), '', 'decorative photo has empty alt');
        await audit(p, 'initial');

        // Simple item: add, then the stepper keeps keyboard focus.
        await p.focus('[data-lcmo-item="espresso"] .lcmo-btn');
        await p.keyboard.press('Enter');
        assert.equal(await p.evaluate(() => document.activeElement.getAttribute('data-focus')), 'plus', 'focus moves to the stepper');
        await p.keyboard.press('Enter');
        assert.deepEqual((await payload(p)).lines, [{ i: 'espresso', q: 2 }]);
        assert.equal((await payload(p)).expect, 1800);
        await p.waitForFunction(() => /Espresso: 2 szt\. Razem 18,00/.test(document.querySelector('.lcmo-sr').textContent));
        assert.equal(await p.isVisible('.lcmo-bar'), true, 'cart bar visible');
        assert.match(await p.textContent('.lcmo-bar-button'), /2 szt\. · 18,00\szł/);
        assert.equal(await notObscured(p), true, 'focused stepper not hidden by the cart bar');

        // Configurable item through the dialog, keyboard only.
        await p.focus('[data-lcmo-item="cappuccino"] .lcmo-btn');
        await p.keyboard.press('Enter');
        await p.waitForSelector('dialog[open]');
        assert.equal(await p.evaluate(() => document.activeElement.value), 'S', 'focus on the selected variant');
        await p.keyboard.press('ArrowDown');
        assert.equal(await p.evaluate(() => document.activeElement.value), 'L');
        await p.check('dialog input[value="oat"]');
        await p.check('dialog input[value="shot"]');
        assert.equal(await p.isDisabled('dialog input[value="syrup"]'), true, 'extra limit enforced');
        await p.click('dialog .lcmo-step[aria-label^="Zwiększ"]');
        assert.match(await p.textContent('dialog .lcmo-btn-primary'), /40,00\szł/, '2 × (15 + 2 + 3)');
        await audit(p, 'dialog');
        await p.click('dialog .lcmo-btn-primary');
        await p.waitForSelector('dialog[open]', { state: 'detached' });
        assert.equal(await p.evaluate(() => document.activeElement.textContent), 'Wybierz', 'focus returns to the trigger');
        assert.deepEqual((await payload(p)).lines, [{ i: 'espresso', q: 2 }, { i: 'cappuccino', q: 2, vr: 'L', x: ['oat', 'shot'] }]);
        assert.equal((await payload(p)).expect, 5800);
        assert.match(await p.textContent('[data-lcmo-item="cappuccino"]'), /W zamówieniu: 2/);

        // Escape closes without adding.
        await p.focus('[data-lcmo-item="lemonade"] .lcmo-btn');
        await p.keyboard.press('Enter');
        await p.waitForSelector('dialog[open]');
        await p.keyboard.press('Escape');
        await p.waitForSelector('dialog[open]', { state: 'detached' });
        assert.equal((await payload(p)).lines.length, 2);

        // Cart: remove one espresso, choose eat-in, table is required before sending.
        await p.evaluate(() => window.scrollTo(0, 0));
        await p.waitForFunction(() => !document.querySelector('.lcmo-bar').classList.contains('lcmo-bar-away'));
        await p.waitForTimeout(350);
        await p.click('.lcmo-bar-button');
        assert.equal(await p.evaluate(() => document.activeElement.classList.contains('lcmo-cart')), true, 'bar moves focus to the cart');
        await p.click('.lcmo-line[data-line="espresso||"] .lcmo-step[aria-label^="Zmniejsz"]');
        assert.deepEqual((await payload(p)).lines[0], { i: 'espresso', q: 1 });
        await p.click('#send');
        assert.deepEqual(await p.evaluate(() => window.__submits.pop()), { prevented: true, move: 'movesubmit' }, 'missing service mode stops sending');
        await p.check('.lcmo-modes input[value="onsite"]');
        await p.click('#send');
        assert.deepEqual(await p.evaluate(() => window.__submits.pop()), { prevented: true, move: 'movesubmit' }, 'missing table stops sending');
        assert.equal(await p.evaluate(() => document.activeElement.id), 'lcmo1-table');
        await p.fill('#lcmo1-table', '99');
        await p.click('#send');
        assert.deepEqual(await p.evaluate(() => window.__submits.pop()), { prevented: true, move: 'movesubmit' }, 'table outside the list');
        await p.fill('#lcmo1-table', '3');
        await p.fill('.lcmo-cart textarea', 'Bez cukru, proszę');
        await p.click('#prev');
        assert.deepEqual(await p.evaluate(() => window.__submits.pop()), { prevented: false, move: 'moveprev' }, 'previous page is never blocked');
        await p.click('#send');
        assert.deepEqual(await p.evaluate(() => window.__submits.pop()), { prevented: false, move: 'movesubmit' });
        const final = await payload(p);
        assert.deepEqual(final, { v: 1, rev: final.rev, lines: [{ i: 'espresso', q: 1 }, { i: 'cappuccino', q: 2, vr: 'L', x: ['oat', 'shot'] }],
            note: 'Bez cukru, proszę', mode: 'onsite', table: '3', expect: 4900 });
        assert.match(await p.textContent('.lcmo-total'), /49,00\szł/);
        await audit(p, 'cart');
        assert.equal(await p.evaluate(() => window.lcmoValid(document.getElementById('answer123456X1X1').value)), true);
        await p.screenshot({ path: path.join(process.env.LCMO_SCREENSHOTS || tmp, 'guest-cart-pl.png'), fullPage: false });

        // Linked table, English, issues from the server and a restored cart with an item that ran out.
        const q = await context.newPage();
        q.on('pageerror', error => errors.push(error.message));
        await q.goto(page('en', { language: 'en', table: '5', issues: ['price', 'unavailable'],
            cart: { v: 1, lines: [{ i: 'flatwhite', vr: null, x: ['oat'], q: 2 }, { i: 'brownie', vr: null, x: [], q: 1 }], note: '', mode: null, table: '' } }));
        await q.waitForSelector('.lcmo-app');
        await q.waitForFunction(() => document.activeElement.classList.contains('lcmo-issues'), null, { timeout: 5000 });
        assert.match(await q.textContent('.lcmo-issues'), /Menu prices have changed/);
        assert.match(await q.textContent('.lcmo-cart'), /Table: 5/);
        assert.equal(await q.locator('.lcmo-cart input[type="text"]').count(), 0, 'linked table cannot be edited');
        assert.deepEqual((await payload(q)).lines, [{ i: 'flatwhite', q: 2, x: ['oat'] }], 'unavailable line dropped');
        assert.equal((await payload(q)).mode, 'onsite', 'eat-in preselected for a table link');
        assert.match(await q.textContent('.lcmo-bar-button'), /Order: 2 items · PLN\s32\.00/);
        await audit(q, 'english');

        // Signed tables only: guests without a signed link cannot type a table.
        const r = await context.newPage();
        await r.goto(page('de', { language: 'de', signed: true }));
        await r.waitForSelector('.lcmo-app');
        await r.click('[data-lcmo-item="espresso"] .lcmo-btn');
        await r.check('.lcmo-modes input[value="onsite"]');
        assert.equal(await r.locator('.lcmo-cart input[type="text"]').count(), 0);
        assert.match(await r.textContent('.lcmo-cart'), /scannen Sie den QR-Code/);
        assert.match(await r.textContent('.lcmo-bar-button'), /Bestellung: 1 Stk\. · 9,00\s(zł|PLN)/);

        // A survey theme with its own header fixed at the top, like #survey-nav in LimeSurvey themes: the category bar stays below it.
        const s = await context.newPage();
        s.on('pageerror', error => errors.push(error.message));
        await s.goto(page('header', { language: 'en' }, '<header id="survey-nav" class="navbar fixed-top" '
            + 'style="position:fixed;top:0;left:0;right:0;height:75px;z-index:1030;background:#eee"></header><div style="height:75px"></div>'));
        await s.waitForSelector('.lcmo-app');
        const bar = () => s.evaluate(() => {
            const rect = document.querySelector('.lcmo-cats').getBoundingClientRect();
            const link = document.querySelector('.lcmo-cats a').getBoundingClientRect();
            const hit = document.elementFromPoint(link.left + link.width / 2, link.top + link.height / 2);
            return { top: Math.round(rect.top), bottom: rect.bottom, reachable: !!hit && !!hit.closest('.lcmo-cats') };
        });
        const scrollTo = y => s.evaluate(top => window.scrollTo({ top, behavior: 'instant' }), y);
        await scrollTo(900);
        assert.deepEqual({ ...await bar(), bottom: 0 }, { top: 75, bottom: 0, reachable: true }, 'category bar sticks below the theme header');
        await s.locator('.lcmo-cats a').nth(2).click();
        await s.waitForTimeout(700);
        const heading = await s.locator('.lcmo-category-name').nth(2).boundingBox();
        assert.ok(heading.y >= (await bar()).bottom && heading.y < 300, 'category heading is visible below the bar, at ' + heading.y);
        // Keyboard users going backwards must see what they focus.
        await s.locator('.lcmo-category').nth(3).locator('.lcmo-btn').last().focus();
        for (let i = 0; i < 6; i++) {
            await s.keyboard.press('Shift+Tab');
            await s.waitForTimeout(60);
            assert.equal(await notObscured(s), true, 'focused button not hidden by the header or the category bar, step ' + i);
        }
        await scrollTo(900);
        await s.evaluate(() => { document.getElementById('survey-nav').style.height = '120px'; });
        await s.waitForTimeout(100);
        assert.equal((await bar()).top, 120, 'category bar follows a header that grows');
        await s.evaluate(() => { document.getElementById('survey-nav').style.position = 'static'; });
        await s.waitForTimeout(100);
        await scrollTo(900);
        assert.equal((await bar()).top, 0, 'no gap when the header scrolls away');
        // Landscape phones and high zoom: header, bar and cart button would leave too little room.
        await s.setViewportSize({ width: 740, height: 340 });
        await scrollTo(900);
        assert.ok((await bar()).bottom < 0, 'category bar scrolls away on a low screen');

        assert.deepEqual(errors, [], 'no page errors');
        assert.deepEqual(external, [], 'no external requests');
        console.log('PASS guest view: ordering, dialog, keyboard focus, cart, table rules, category bar under a theme header, three languages, accessibility checks');
    } finally {
        await browser.close();
        if (!process.env.LCMO_SCREENSHOTS) fs.rmSync(tmp, { recursive: true, force: true });
    }
})().catch(error => {
    console.error(error);
    process.exit(1);
});
