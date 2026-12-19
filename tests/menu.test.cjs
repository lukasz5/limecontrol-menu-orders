// SPDX-License-Identifier: GPL-2.0-or-later
// Pricing parity between the browser code and the server model, on the shared cases in fixtures/pricing.json.
'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const menuJs = require('../LimeControlMenuOrders/assets/menu.js');

const php = process.env.PHP_BINARY || 'php';
const server = JSON.parse(execFileSync(php, [path.join(__dirname, 'fixtures', 'server-pricing.php')], { encoding: 'utf8' }));
const cases = require('./fixtures/pricing.json');

function shape(order) {
    if (!order) return null;
    return {
        total: order.total, count: order.count, mode: order.mode === undefined ? null : order.mode,
        table: order.table === undefined ? null : order.table, note: order.note === undefined ? '' : order.note,
        issues: order.issues || [],
        lines: order.lines.map(line => [line.item, line.name, line.variant || null, line.variantName || null,
            line.extras.map(extra => [extra.code, extra.name, extra.price]), line.qty, line.unit, line.total])
    };
}

let checks = 0;
cases.forEach((testCase, position) => {
    for (const language of ['pl', 'en', 'de']) {
        const context = Object.assign({}, testCase.context || {}, { language, base: 'pl' });
        const browser = menuJs.price(server.menus[language], testCase.payload, context);
        const expected = server.results[language][position];
        assert.deepEqual(browser.issues, expected.issues, `${testCase.name} (${language}): issues`);
        assert.deepEqual(shape(browser.order), shape(expected.order), `${testCase.name} (${language}): order`);
        checks += 2;
    }
});

// Cleaning of notes and table numbers matches PHP (control and bidirectional characters).
assert.equal(menuJs.clean('a\u202Eb\u0007c\n\n\n\nd', true), 'abc\n\nd');
assert.equal(menuJs.clean(' 5\t', false), '5');
assert.equal(menuJs.clean('Cafe\u0092s\u0085 😊', false), 'Cafe s  😊');
assert.equal(menuJs.clean('a\u0085b\nc', true), 'ab\nc');
assert.equal(menuJs.validTable({ table: { allowed: ['1', 'Bar'] } }, 'Bar'), true);
assert.equal(menuJs.validTable({ table: { allowed: ['1', 'Bar'] } }, '2'), false);
assert.equal(menuJs.validTable({ table: { allowed: [] } }, '<b>'), false);
assert.equal(menuJs.format('{a} {b} {a}', { a: 1, b: 'x' }), '1 x 1');
checks += 6;

console.log(`All ${checks} browser pricing checks passed`);
