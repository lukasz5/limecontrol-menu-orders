/* SPDX-License-Identifier: GPL-2.0-or-later
 * LimeControl Menu & Orders: guest ordering view. No external dependencies.
 * The browser only sends item codes and quantities; the server prices the order again. */
(function (root, factory) {
    'use strict';
    const api = factory(root);
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    } else {
        root.LimeControlMenu = api;
        api.boot(root.document);
    }
}(typeof window !== 'undefined' ? window : globalThis, function (root) {
    'use strict';

    const ISSUES = ['format', 'unavailable', 'quantity', 'limit', 'price', 'mode', 'table', 'note'];
    const TABLE = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,23}$/u;
    const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/gu;
    const CONTROL_LINE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/gu;

    function clean(text, multiline) {
        let value = String(text).replace(/\r\n?/g, '\n');
        value = multiline ? value.replace(CONTROL, '') : value.replace(CONTROL_LINE, ' ');
        return value.replace(/\n{3,}/g, '\n\n').trim();
    }

    function length(text) {
        return Array.from(text).length;
    }

    function index(menu) {
        const out = new Map();
        for (const category of menu.categories || []) {
            for (const item of category.items || []) {
                out.set(item.code, Object.assign({}, item, { category: category.code }));
            }
        }
        return out;
    }

    function validTable(menu, table) {
        if (typeof table !== 'string' || !TABLE.test(table)) return false;
        const allowed = (menu.table && menu.table.allowed) || [];
        return !allowed.length || allowed.indexOf(table) !== -1;
    }

    /** Same rules as LcmoMenuModel::price() on the server (see tests/fixtures/pricing.json). */
    function price(menu, payload, context) {
        context = context || {};
        const issues = new Set();
        if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.v !== 1 || !Array.isArray(payload.lines)) {
            return { order: { v: 1, lines: [], count: 0, total: 0, issues: ['format'] }, issues: ['format'] };
        }
        const items = index(menu);
        const maxQty = menu.maxQty || 20;
        const maxLines = menu.maxLines || 40;
        const lines = new Map();
        let rawLines = payload.lines;
        if (rawLines.length > maxLines * 2) {
            issues.add('limit');
            rawLines = rawLines.slice(0, maxLines * 2);
        }
        for (const raw of rawLines) {
            if (!raw || typeof raw !== 'object' || typeof raw.i !== 'string') { issues.add('format'); continue; }
            const qty = raw.q;
            if (!Number.isInteger(qty) || qty < 1) { issues.add('format'); continue; }
            const item = items.get(raw.i);
            if (!item || !item.available) { issues.add('unavailable'); continue; }
            let unit = item.price;
            let variant = null;
            const requested = raw.vr === undefined ? null : raw.vr;
            if (item.variants.length) {
                variant = item.variants.find(option => option.code === requested) || null;
                if (!variant) { issues.add(typeof requested === 'string' ? 'unavailable' : 'format'); continue; }
                if (!variant.available) { issues.add('unavailable'); continue; }
                unit = variant.price;
            } else if (requested !== null && requested !== '') {
                issues.add('format');
                continue;
            }
            const wantedList = raw.x === undefined ? [] : raw.x;
            if (!Array.isArray(wantedList) || new Set(wantedList.filter(code => typeof code === 'string')).size !== wantedList.length) {
                issues.add('format');
                continue;
            }
            const wanted = new Set(wantedList);
            const extras = [];
            let missing = false;
            for (const extra of item.extras) {
                if (wanted.has(extra.code)) {
                    wanted.delete(extra.code);
                    if (!extra.available) missing = true;
                    extras.push(extra);
                }
            }
            if (wanted.size || missing) { issues.add('unavailable'); continue; }
            if (extras.length > item.maxExtras) { issues.add('limit'); continue; }
            for (const extra of extras) unit += extra.price;
            const key = item.code + '|' + (variant ? variant.code : '') + '|' + extras.map(extra => extra.code).join(',');
            if (!lines.has(key)) {
                if (lines.size >= maxLines) { issues.add('limit'); continue; }
                const line = { item: item.code, category: item.category, name: item.name };
                if (variant) {
                    line.variant = variant.code;
                    line.variantName = variant.name;
                }
                line.extras = extras.map(extra => ({ code: extra.code, name: extra.name, price: extra.price }));
                line.qty = 0;
                line.unit = unit;
                lines.set(key, line);
            }
            const line = lines.get(key);
            line.qty += qty;
            if (line.qty > maxQty) {
                line.qty = maxQty;
                issues.add('quantity');
            }
        }
        let total = 0;
        let count = 0;
        for (const line of lines.values()) {
            line.total = line.unit * line.qty;
            total += line.total;
            count += line.qty;
        }
        if (total > 1000000000) issues.add('limit');
        const modes = menu.modes || ['onsite'];
        let mode = payload.mode === undefined ? null : payload.mode;
        if (modes.indexOf(mode) === -1) {
            if (modes.length === 1 && (mode === null || mode === '')) {
                mode = modes[0];
            } else {
                issues.add('mode');
                mode = null;
            }
        }
        let table = null;
        let tableSource = null;
        const linked = context.table;
        const signed = !!(menu.table && menu.table.signed);
        if (linked && linked.value !== undefined && validTable(menu, linked.value) && (!signed || linked.source === 'signed')) {
            table = linked.value;
            tableSource = linked.source || 'link';
        } else if (!signed && typeof payload.table === 'string' && payload.table.trim() !== '') {
            const typed = clean(payload.table, false);
            if (validTable(menu, typed)) {
                table = typed;
                tableSource = 'guest';
            } else {
                issues.add('table');
            }
        }
        if (mode === 'onsite' && menu.table && menu.table.required && table === null) issues.add('table');
        let note = '';
        if (menu.notes && payload.note !== undefined) {
            if (typeof payload.note !== 'string') {
                issues.add('format');
            } else {
                note = clean(payload.note, true);
                const max = menu.noteMax === undefined ? 300 : menu.noteMax;
                if (length(note) > max) {
                    note = Array.from(note).slice(0, max).join('');
                    issues.add('note');
                }
            }
        }
        if (lines.size && payload.expect !== total) issues.add('price');
        const issueList = ISSUES.filter(code => issues.has(code));
        if (!lines.size && !issueList.length) return { order: null, issues: [] };
        const order = { v: 1, rev: menu.rev || '', currency: menu.currency, decimals: menu.decimals, mode, table, tableSource, note,
            lines: Array.from(lines.values()), count, total };
        if (issueList.length) order.issues = issueList;
        return { order, issues: issueList };
    }

    /* ---------- Browser view ---------- */

    let uid = 0;

    function h(tag, attributes, children) {
        const node = root.document.createElement(tag);
        for (const [name, value] of Object.entries(attributes || {})) {
            if (value === null || value === undefined || value === false) continue;
            if (name === 'text') node.textContent = value;
            else if (name === 'class') node.className = value;
            else if (name.slice(0, 2) === 'on') node.addEventListener(name.slice(2), value);
            else node.setAttribute(name, value === true ? '' : String(value));
        }
        for (const child of [].concat(children || [])) {
            if (child === null || child === undefined || child === false) continue;
            node.appendChild(typeof child === 'string' ? root.document.createTextNode(child) : child);
        }
        return node;
    }

    function format(template, values) {
        return String(template || '').replace(/\{(\w+)\}/g, (match, key) => (values && key in values ? String(values[key]) : match));
    }

    function money(language, currency, decimals) {
        let formatter = null;
        for (const locale of [language, String(language).split('-')[0], 'en']) {
            try {
                formatter = new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: decimals, maximumFractionDigits: decimals });
                break;
            } catch (error) {
                formatter = null;
            }
        }
        return minor => {
            const value = minor / Math.pow(10, decimals);
            return formatter ? formatter.format(value) : value.toFixed(decimals) + ' ' + currency;
        };
    }

    function Menu(container, config) {
        this.container = container;
        this.config = config;
        this.menu = config.menu;
        this.t = config.text || {};
        this.id = 'lcmo' + (++uid);
        this.items = index(this.menu);
        this.money = money(config.language || 'en', this.menu.currency, this.menu.decimals);
        this.field = container.querySelector('.lcmo-native textarea, .lcmo-native input[type="text"]')
            || root.document.getElementsByName(config.field)[0];
        const cart = config.cart || {};
        this.state = {
            lines: Array.isArray(cart.lines) ? cart.lines.filter(line => this.items.has(line.i)).map(line => ({
                i: line.i, vr: line.vr || null, x: Array.isArray(line.x) ? line.x.slice() : [], q: line.q })) : [],
            note: typeof cart.note === 'string' ? cart.note : '',
            mode: this.menu.modes.indexOf(cart.mode) !== -1 ? cart.mode : (this.menu.modes.length === 1 ? this.menu.modes[0]
                : (config.table && this.menu.modes.indexOf('onsite') !== -1 ? 'onsite' : null)),
            table: typeof cart.table === 'string' ? cart.table : ''
        };
        // Keep only lines the current menu can still price, e.g. after an item was switched off.
        this.state.lines = this.state.lines.filter(line => {
            const single = price(this.menu, { v: 1, lines: [line], mode: this.menu.modes[0], expect: -1 }).order;
            if (!single || single.lines.length !== 1) return false;
            line.q = single.lines[0].qty;
            return true;
        });
        this.issues = (config.issues || []).filter(code => ISSUES.indexOf(code) !== -1);
        const initial = this.field ? this.field.value : '';
        this.build();
        this.sync(false);
        // The server copy may carry issues. When the cart replaced it, let ExpressionScript re-check the field, but only
        // after the page finished loading: survey themes set up their live regions in their own ready handlers.
        if (this.field && this.field.value !== initial) {
            const field = this.field;
            const notify = () => root.setTimeout(() => {
                for (const type of ['input', 'change', 'keyup']) field.dispatchEvent(new root.Event(type, { bubbles: true }));
            }, 0);
            if (root.document.readyState === 'complete') notify();
            else root.addEventListener('load', notify, { once: true });
        }
    }

    Menu.prototype.payload = function () {
        const lines = this.state.lines.map(line => {
            const out = { i: line.i, q: line.q };
            if (line.vr) out.vr = line.vr;
            if (line.x.length) out.x = line.x;
            return out;
        });
        const payload = { v: 1, rev: this.menu.rev, lines, note: this.state.note, mode: this.state.mode, table: this.state.table };
        // "expect" is the total the guest saw; the server recomputes it and stops the order when prices changed meanwhile.
        const draft = price(this.menu, Object.assign({}, payload, { expect: -1 }), this.context()).order;
        payload.expect = draft ? draft.total : 0;
        return payload;
    };

    Menu.prototype.context = function () {
        return this.config.table ? { table: { value: this.config.table, source: this.menu.table.signed ? 'signed' : 'link' } } : {};
    };

    Menu.prototype.priced = function () {
        const payload = this.payload();
        return { payload, result: price(this.menu, payload, this.context()) };
    };

    Menu.prototype.announce = function (text) {
        this.live.textContent = '';
        root.setTimeout(() => { this.live.textContent = text; }, 30);
    };

    Menu.prototype.sync = function (changed) {
        const { payload, result } = this.priced();
        const order = result.order;
        if (this.field) {
            const value = payload.lines.length ? JSON.stringify(payload) : '';
            if (this.field.value !== value) {
                this.field.value = value;
                if (changed) {
                    for (const type of ['input', 'change', 'keyup']) {
                        this.field.dispatchEvent(new root.Event(type, { bubbles: true }));
                    }
                }
            }
        }
        this.renderCart(order);
        for (const node of this.container.querySelectorAll('[data-lcmo-item]')) {
            this.renderItemControls(node);
        }
        const count = order ? order.count : 0;
        this.bar.hidden = count === 0;
        this.barButton.textContent = format(this.t.cartButton, { count, total: this.money(order ? order.total : 0) });
        root.document.documentElement.classList.toggle('lcmo-has-bar', count > 0);
    };

    Menu.prototype.quantityOf = function (code) {
        return this.state.lines.filter(line => line.i === code).reduce((sum, line) => sum + line.q, 0);
    };

    Menu.prototype.findLine = function (code, variant, extras) {
        const key = (extras || []).slice().sort().join(',');
        return this.state.lines.find(line => line.i === code && (line.vr || null) === (variant || null) && line.x.slice().sort().join(',') === key);
    };

    Menu.prototype.add = function (code, variant, extras, qty) {
        const item = this.items.get(code);
        let line = this.findLine(code, variant, extras);
        if (!line) {
            if (this.state.lines.length >= this.menu.maxLines) {
                this.announce(format(this.t.maxLines, { n: this.menu.maxLines }));
                return false;
            }
            line = { i: code, vr: variant || null, x: (extras || []).slice(), q: 0 };
            this.state.lines.push(line);
        }
        const before = line.q;
        line.q = Math.min(this.menu.maxQty, line.q + qty);
        this.sync(true);
        const order = this.priced().result.order;
        if (line.q === before) {
            this.announce(format(this.t.maxQty, { n: this.menu.maxQty }));
        } else {
            this.announce(format(this.t.added, { name: item.name, count: order ? order.count : 0, total: this.money(order ? order.total : 0) }));
        }
        return true;
    };

    Menu.prototype.change = function (line, delta) {
        const item = this.items.get(line.i);
        const next = line.q + delta;
        if (next > this.menu.maxQty) {
            this.announce(format(this.t.maxQty, { n: this.menu.maxQty }));
            return;
        }
        if (next < 1) {
            this.state.lines.splice(this.state.lines.indexOf(line), 1);
            this.sync(true);
            const order = this.priced().result.order;
            this.announce(format(this.t.removed, { name: item.name, count: order ? order.count : 0, total: this.money(order ? order.total : 0) }));
            return;
        }
        line.q = next;
        this.sync(true);
        const order = this.priced().result.order;
        this.announce(format(this.t.updated, { name: item.name, qty: line.q, total: this.money(order ? order.total : 0) }));
    };

    Menu.prototype.build = function () {
        const t = this.t;
        const menu = this.menu;
        this.container.classList.add('lcmo-ready');
        const app = h('div', { class: 'lcmo-app', lang: this.config.language });
        this.live = h('p', { class: 'lcmo-sr', 'aria-live': 'polite', 'aria-atomic': 'true' });
        app.appendChild(this.live);
        if (menu.info) app.appendChild(h('p', { class: 'lcmo-info', text: menu.info }));
        if (this.issues.length) {
            this.issueBox = h('div', { class: 'lcmo-issues', role: 'alert', tabindex: '-1' }, [
                h('p', { class: 'lcmo-issues-title', text: t.issues }),
                h('ul', {}, this.issues.map(code => h('li', { text: t['issue.' + code] || code })))]);
            app.appendChild(this.issueBox);
        }
        const categories = menu.categories.filter(category => category.items.length);
        if (categories.length > 1) {
            app.appendChild(h('nav', { class: 'lcmo-cats', 'aria-label': t.categories },
                h('ul', {}, categories.map(category => h('li', {}, h('a', { href: '#' + this.id + '-c-' + category.code, text: category.name }))))));
        }
        for (const category of categories) {
            const headingId = this.id + '-h-' + category.code;
            app.appendChild(h('section', { class: 'lcmo-category', id: this.id + '-c-' + category.code, 'aria-labelledby': headingId }, [
                h('h3', { id: headingId, class: 'lcmo-category-name', text: category.name }),
                category.description ? h('p', { class: 'lcmo-category-desc', text: category.description }) : null,
                h('ul', { class: 'lcmo-items' }, category.items.map(item => this.buildItem(item)))]));
        }
        this.cart = h('section', { class: 'lcmo-cart', id: this.id + '-cart', 'aria-labelledby': this.id + '-cart-h', tabindex: '-1' });
        app.appendChild(this.cart);
        this.barButton = h('button', { type: 'button', class: 'lcmo-bar-button', 'aria-controls': this.id + '-cart',
            onclick: () => {
                this.cart.scrollIntoView({ behavior: this.reducedMotion() ? 'auto' : 'smooth', block: 'start' });
                this.cart.focus({ preventScroll: true });
            } });
        this.bar = h('div', { class: 'lcmo-bar', hidden: true }, this.barButton);
        app.appendChild(this.bar);
        this.dialog = h('dialog', { class: 'lcmo-dialog' });
        this.dialog.addEventListener('close', () => this.restoreFocus());
        this.dialog.addEventListener('click', event => {
            if (event.target === this.dialog) this.closeDialog();
        });
        app.appendChild(this.dialog);
        this.container.insertBefore(app, this.container.firstChild);
        if ('IntersectionObserver' in root) {
            new root.IntersectionObserver(entries => {
                this.bar.classList.toggle('lcmo-bar-away', entries.some(entry => entry.isIntersecting));
            }).observe(this.cart);
        }
        this.followHeader();
        const form = this.container.closest('form');
        if (form) form.addEventListener('submit', event => this.beforeSubmit(event));
        if (this.issueBox) root.setTimeout(() => this.issueBox.focus(), 50);
    };

    // Survey themes keep their own header at the top of the screen (#survey-nav in LimeSurvey themes). The category bar and everything
    // we scroll to go below it. A header taller than half of the screen, e.g. an opened phone menu, is ignored.
    Menu.prototype.followHeader = function () {
        const headers = [...root.document.querySelectorAll('#survey-nav, .fixed-top, .navbar-fixed-top, .sticky-top, body > header')]
            .filter(node => !this.container.contains(node));
        const measure = () => {
            let height = 0;
            for (const node of headers) {
                const style = root.getComputedStyle(node);
                const stuck = style.position === 'fixed' || (style.position === 'sticky' && node.parentElement.contains(this.container));
                const bottom = parseFloat(style.top) + node.getBoundingClientRect().height;
                if (stuck && bottom > height && bottom <= root.innerHeight / 2) height = bottom;
            }
            this.container.style.setProperty('--lcmo-top', height + 'px');
        };
        measure();
        if ('ResizeObserver' in root) {
            const observer = new root.ResizeObserver(measure);
            for (const node of headers) observer.observe(node);
        }
    };

    Menu.prototype.closeDialog = function () {
        if (this.dialog.open) this.dialog.close();
        this.restoreFocus();
    };

    Menu.prototype.restoreFocus = function () {
        // The trigger may have been re-rendered while the dialog was open: find its replacement by item code.
        let target = this.returnFocus;
        if (target && !root.document.contains(target) && this.returnItem) {
            target = this.container.querySelector('[data-lcmo-item="' + this.returnItem + '"] [data-focus="choose"]');
        }
        if (target && root.document.activeElement !== target) target.focus();
    };

    Menu.prototype.reducedMotion = function () {
        return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
    };

    Menu.prototype.buildItem = function (item) {
        const t = this.t;
        const nameId = this.id + '-i-' + item.code;
        const badges = [];
        for (const tag of item.tags) badges.push(h('li', { class: 'lcmo-badge lcmo-tag-' + tag, text: t['tag.' + tag] || tag }));
        if (item.spicy) {
            badges.push(h('li', { class: 'lcmo-badge lcmo-spicy' }, [
                h('span', { 'aria-hidden': 'true', text: '🌶'.repeat(item.spicy) + ' ' }),
                h('span', { text: format(t.spicy, { n: item.spicy }) })]));
        }
        const prices = item.variants.length ? item.variants.filter(v => v.available).map(v => v.price) : [item.price];
        const lowest = prices.length ? Math.min.apply(null, prices) : item.price;
        const priceText = item.variants.length ? format(t.from, { price: this.money(lowest) }) : this.money(item.price);
        const node = h('li', { class: 'lcmo-item' + (item.available ? '' : ' lcmo-unavailable'), 'data-lcmo-item': item.code }, [
            item.image ? h('img', { class: 'lcmo-photo', src: this.config.imageBase + item.image, alt: item.imageAlt || '', loading: 'lazy',
                decoding: 'async', width: '96', height: '96' }) : null,
            h('div', { class: 'lcmo-item-body' }, [
                h('h4', { class: 'lcmo-item-name', id: nameId, text: item.name }),
                item.description ? h('p', { class: 'lcmo-desc', text: item.description }) : null,
                badges.length ? h('ul', { class: 'lcmo-badges' }, badges) : null,
                item.allergens.length ? h('p', { class: 'lcmo-allergens' }, [h('span', { class: 'lcmo-label', text: t.allergens + ': ' }),
                    item.allergens.map(code => t['allergen.' + code] || code).join(', ')]) : null,
                h('div', { class: 'lcmo-item-foot' }, [h('p', { class: 'lcmo-price', text: priceText }), h('div', { class: 'lcmo-controls' })])
            ])]);
        return node;
    };

    Menu.prototype.configurable = function (item) {
        return item.variants.length > 0 || item.extras.some(extra => extra.available);
    };

    Menu.prototype.renderItemControls = function (node) {
        const item = this.items.get(node.getAttribute('data-lcmo-item'));
        const slot = node.querySelector('.lcmo-controls');
        const focused = slot.contains(root.document.activeElement) ? root.document.activeElement.getAttribute('data-focus') : null;
        slot.textContent = '';
        const t = this.t;
        if (!item.available || (item.variants.length && !item.variants.some(v => v.available))) {
            slot.appendChild(h('p', { class: 'lcmo-soldout', text: t.unavailable }));
            return;
        }
        const qty = this.quantityOf(item.code);
        if (this.configurable(item)) {
            if (qty) slot.appendChild(h('p', { class: 'lcmo-in-cart', text: format(t.selected, { qty }) }));
            slot.appendChild(h('button', { type: 'button', class: 'lcmo-btn lcmo-btn-primary', 'data-focus': 'choose', 'aria-haspopup': 'dialog',
                'aria-label': format(t.chooseNamed, { name: item.name }), text: t.choose,
                onclick: event => this.openDialog(item, event.currentTarget) }));
        } else if (qty) {
            const line = this.findLine(item.code, null, []);
            slot.appendChild(this.stepper(item, line, 'item'));
        } else {
            slot.appendChild(h('button', { type: 'button', class: 'lcmo-btn lcmo-btn-primary', 'data-focus': 'add',
                'aria-label': format(t.addNamed, { name: item.name }), text: t.add,
                onclick: () => this.add(item.code, null, [], 1) }));
        }
        if (focused) {
            const target = slot.querySelector('[data-focus="' + focused + '"]') || slot.querySelector('[data-focus="plus"]')
                || slot.querySelector('[data-focus]');
            if (target) target.focus();
        }
    };

    Menu.prototype.stepper = function (item, line, scope) {
        const t = this.t;
        const atMax = line.q >= this.menu.maxQty;
        return h('div', { class: 'lcmo-stepper', role: 'group', 'aria-label': t.quantity + ': ' + item.name }, [
            h('button', { type: 'button', class: 'lcmo-step', 'data-focus': 'minus', 'aria-label': format(line.q === 1 ? t.remove : t.decrease, { name: item.name }),
                onclick: () => this.change(line, -1) }, h('span', { 'aria-hidden': 'true', text: line.q === 1 && scope === 'cart' ? '×' : '−' })),
            h('span', { class: 'lcmo-qty', text: String(line.q) }),
            h('button', { type: 'button', class: 'lcmo-step', 'data-focus': 'plus', 'aria-label': format(t.increase, { name: item.name }),
                'aria-disabled': atMax ? 'true' : null, onclick: () => this.change(line, 1) }, h('span', { 'aria-hidden': 'true', text: '+' }))]);
    };

    Menu.prototype.openDialog = function (item, trigger) {
        const t = this.t;
        const dialog = this.dialog;
        this.returnFocus = trigger;
        this.returnItem = item.code;
        dialog.textContent = '';
        const choice = { variant: (item.variants.find(v => v.available) || {}).code || null, extras: [], qty: 1 };
        const addButton = h('button', { type: 'submit', class: 'lcmo-btn lcmo-btn-primary lcmo-btn-wide' });
        const refresh = () => {
            let unit = item.variants.length ? (item.variants.find(v => v.code === choice.variant) || { price: 0 }).price : item.price;
            for (const code of choice.extras) unit += item.extras.find(extra => extra.code === code).price;
            addButton.textContent = format(t.addToOrder, { price: this.money(unit * choice.qty) });
            qtyValue.textContent = String(choice.qty);
            minus.setAttribute('aria-disabled', choice.qty <= 1 ? 'true' : 'false');
            plus.setAttribute('aria-disabled', choice.qty >= this.menu.maxQty ? 'true' : 'false');
            for (const box of dialog.querySelectorAll('input[type="checkbox"]')) {
                const option = item.extras.find(extra => extra.code === box.value);
                box.disabled = !option.available || (!box.checked && choice.extras.length >= item.maxExtras);
            }
        };
        const form = h('form', { method: 'dialog', class: 'lcmo-dialog-form' });
        form.appendChild(h('h2', { id: this.id + '-d-h', class: 'lcmo-dialog-title', text: item.name }));
        dialog.setAttribute('aria-labelledby', this.id + '-d-h');
        if (item.description) form.appendChild(h('p', { class: 'lcmo-desc', text: item.description }));
        if (item.variants.length) {
            const group = 'v' + this.id + item.code;
            form.appendChild(h('fieldset', { class: 'lcmo-fieldset' }, [h('legend', { text: t.variant })].concat(item.variants.map(variant => h('label', {
                class: 'lcmo-choice' + (variant.available ? '' : ' lcmo-choice-off') }, [
                h('input', { type: 'radio', name: group, value: variant.code, checked: variant.code === choice.variant, disabled: !variant.available,
                    onchange: () => { choice.variant = variant.code; refresh(); } }),
                h('span', { class: 'lcmo-choice-name', text: variant.name }),
                h('span', { class: 'lcmo-choice-price', text: variant.available ? this.money(variant.price) : t.unavailable })])))));
        }
        if (item.extras.length) {
            const hintId = this.id + '-x-' + item.code;
            form.appendChild(h('fieldset', { class: 'lcmo-fieldset', 'aria-describedby': hintId }, [h('legend', { text: t.extras }),
                h('p', { class: 'lcmo-hint', id: hintId, text: format(t.extrasMax, { n: item.maxExtras }) })].concat(item.extras.map(extra => h('label', {
                class: 'lcmo-choice' + (extra.available ? '' : ' lcmo-choice-off') }, [
                h('input', { type: 'checkbox', value: extra.code, disabled: !extra.available, onchange: event => {
                    if (event.target.checked) choice.extras.push(extra.code);
                    else choice.extras = choice.extras.filter(code => code !== extra.code);
                    refresh();
                } }),
                h('span', { class: 'lcmo-choice-name', text: extra.name }),
                h('span', { class: 'lcmo-choice-price', text: extra.available ? '+' + this.money(extra.price) : t.unavailable })])))));
        }
        const qtyValue = h('span', { class: 'lcmo-qty', 'aria-live': 'polite' });
        const minus = h('button', { type: 'button', class: 'lcmo-step', 'aria-label': format(t.decrease, { name: item.name }),
            onclick: () => { if (choice.qty > 1) { choice.qty--; refresh(); } } }, h('span', { 'aria-hidden': 'true', text: '−' }));
        const plus = h('button', { type: 'button', class: 'lcmo-step', 'aria-label': format(t.increase, { name: item.name }),
            onclick: () => { if (choice.qty < this.menu.maxQty) { choice.qty++; refresh(); } } }, h('span', { 'aria-hidden': 'true', text: '+' }));
        form.appendChild(h('div', { class: 'lcmo-dialog-qty' }, [h('span', { class: 'lcmo-label', text: t.quantity }),
            h('div', { class: 'lcmo-stepper', role: 'group', 'aria-label': t.quantity }, [minus, qtyValue, plus])]));
        form.appendChild(h('div', { class: 'lcmo-dialog-actions' }, [
            h('button', { type: 'button', class: 'lcmo-btn', text: t.cancel, onclick: () => this.closeDialog() }), addButton]));
        form.addEventListener('submit', event => {
            event.preventDefault();
            if (this.add(item.code, choice.variant, choice.extras, choice.qty)) this.closeDialog();
        });
        dialog.appendChild(form);
        refresh();
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
        const first = dialog.querySelector('input:checked, input:not([disabled]), button');
        if (first) first.focus();
    };

    Menu.prototype.renderCart = function (order) {
        const t = this.t;
        const cart = this.cart;
        const active = root.document.activeElement;
        const focusKey = cart.contains(active) && active.getAttribute('data-focus') ? active.getAttribute('data-focus') : null;
        const lineKey = cart.contains(active) && active.closest('[data-line]') ? active.closest('[data-line]').getAttribute('data-line') : null;
        // Do not rebuild while the guest is typing in the note or table field; radios are rebuilt and refocused.
        const keepField = cart.contains(active) && (active.tagName === 'TEXTAREA' || (active.tagName === 'INPUT' && active.type === 'text'));
        if (keepField && this.cartBuilt) {
            this.updateTotals(order);
            return;
        }
        cart.textContent = '';
        cart.appendChild(h('h3', { id: this.id + '-cart-h', class: 'lcmo-cart-title', text: t.cart }));
        if (!this.state.lines.length) {
            cart.appendChild(h('p', { class: 'lcmo-empty', text: t.cartEmpty }));
        } else {
            const list = h('ul', { class: 'lcmo-lines' });
            this.state.lines.forEach(line => {
                const item = this.items.get(line.i);
                const priced = order && order.lines.find(entry => entry.item === line.i && (entry.variant || null) === (line.vr || null)
                    && entry.extras.map(extra => extra.code).sort().join(',') === line.x.slice().sort().join(','));
                const details = [];
                if (priced && priced.variantName) details.push(priced.variantName);
                if (priced) for (const extra of priced.extras) details.push('+ ' + extra.name);
                const key = line.i + '|' + (line.vr || '') + '|' + line.x.join(',');
                list.appendChild(h('li', { class: 'lcmo-line', 'data-line': key }, [
                    h('div', { class: 'lcmo-line-text' }, [h('span', { class: 'lcmo-line-name', text: item.name }),
                        details.length ? h('span', { class: 'lcmo-line-details', text: details.join(', ') }) : null,
                        priced ? h('span', { class: 'lcmo-line-unit', text: format(t.each, { price: this.money(priced.unit) }) }) : null]),
                    this.stepper(item, line, 'cart'),
                    h('span', { class: 'lcmo-line-total', text: priced ? this.money(priced.total) : '' })]));
            });
            cart.appendChild(list);
            this.totalNode = h('span', { class: 'lcmo-total-value' });
            cart.appendChild(h('p', { class: 'lcmo-total' }, [h('span', { text: t.total }), this.totalNode]));
        }
        this.buildOptions(cart);
        cart.appendChild(h('p', { class: 'lcmo-hint lcmo-submit-hint', text: t.submitHint }));
        this.cartBuilt = true;
        this.updateTotals(order);
        if (lineKey || focusKey) {
            const scope = lineKey ? cart.querySelector('[data-line="' + lineKey.replace(/"/g, '\\"') + '"]') : cart;
            const target = (scope && (scope.querySelector('[data-focus="' + focusKey + '"]') || scope.querySelector('[data-focus]'))) || cart;
            target.focus({ preventScroll: true });
        }
    };

    Menu.prototype.updateTotals = function (order) {
        if (this.totalNode) this.totalNode.textContent = this.money(order ? order.total : 0);
    };

    Menu.prototype.buildOptions = function (cart) {
        const t = this.t;
        const menu = this.menu;
        if (menu.modes.length > 1) {
            const name = this.id + '-mode';
            this.modeError = h('p', { class: 'lcmo-field-error', id: name + '-e', hidden: true, text: t.modeMissing });
            cart.appendChild(h('fieldset', { class: 'lcmo-fieldset lcmo-modes', 'aria-describedby': name + '-e' }, [h('legend', { text: t.mode })]
                .concat(menu.modes.map(mode => h('label', { class: 'lcmo-choice' }, [
                    h('input', { type: 'radio', name, value: mode, 'data-focus': 'mode-' + mode, checked: this.state.mode === mode, onchange: () => {
                        this.state.mode = mode;
                        this.modeError.hidden = true;
                        this.sync(true);
                    } }),
                    h('span', { class: 'lcmo-choice-name', text: t['mode.' + mode] || mode })]))).concat([this.modeError])));
        }
        if (this.state.mode === 'onsite' || (menu.modes.length === 1 && menu.modes[0] === 'onsite')) {
            if (this.config.table) {
                cart.appendChild(h('p', { class: 'lcmo-table-linked', text: format(t.tableLinked, { table: this.config.table }) }));
            } else if (menu.table.signed) {
                if (menu.table.required) cart.appendChild(h('p', { class: 'lcmo-field-error', role: 'alert', text: t.tableScan }));
            } else {
                const inputId = this.id + '-table';
                this.tableError = h('p', { class: 'lcmo-field-error', id: inputId + '-e', hidden: true, text: t.tableMissing });
                const input = h('input', { type: 'text', id: inputId, class: 'lcmo-input', maxlength: '24', autocomplete: 'off', value: this.state.table,
                    'aria-required': menu.table.required ? 'true' : null, 'aria-describedby': inputId + '-h ' + inputId + '-e',
                    oninput: event => {
                        this.state.table = event.target.value;
                        this.tableError.hidden = true;
                        event.target.removeAttribute('aria-invalid');
                        this.sync(true);
                    } });
                this.tableInput = input;
                cart.appendChild(h('div', { class: 'lcmo-field' }, [h('label', { for: inputId, text: t.table }), input,
                    h('p', { class: 'lcmo-hint', id: inputId + '-h', text: t.tableHelp }), this.tableError]));
            }
        }
        if (menu.notes && menu.noteMax > 0) {
            const noteId = this.id + '-note';
            cart.appendChild(h('div', { class: 'lcmo-field' }, [h('label', { for: noteId, text: t.note }),
                h('textarea', { id: noteId, class: 'lcmo-input', rows: '3', maxlength: String(menu.noteMax), 'aria-describedby': noteId + '-h',
                    oninput: event => { this.state.note = event.target.value; this.sync(true); } }, this.state.note),
                h('p', { class: 'lcmo-hint', id: noteId + '-h', text: format(t.noteHelp, { n: menu.noteMax }) })]));
        }
    };

    /** Friendly early check; the server validation remains authoritative. */
    Menu.prototype.beforeSubmit = function (event) {
        const submitter = event.submitter;
        const move = submitter ? submitter.value || submitter.name : '';
        if (!this.state.lines.length || /prev|save|clear|changelang/i.test(move)) return;
        const issues = this.priced().result.issues;
        if (issues.indexOf('mode') !== -1 && this.modeError) {
            event.preventDefault();
            this.modeError.hidden = false;
            const radio = this.cart.querySelector('.lcmo-modes input');
            if (radio) radio.focus();
            this.announce(this.t.modeMissing);
        } else if (issues.indexOf('table') !== -1 && this.tableInput) {
            event.preventDefault();
            this.tableError.hidden = false;
            this.tableError.textContent = this.state.table.trim() ? this.t['issue.table'] : this.t.tableMissing;
            this.tableInput.setAttribute('aria-invalid', 'true');
            this.tableInput.focus();
        }
    };

    function mount(scope) {
        for (const container of (scope || root.document).querySelectorAll('.lcmo:not([data-lcmo-mounted])')) {
            const source = container.querySelector('.lcmo-config');
            if (!source) continue;
            container.setAttribute('data-lcmo-mounted', '1');
            try {
                const instance = new Menu(container, JSON.parse(source.textContent));
                container.lcmo = instance;
            } catch (error) {
                container.removeAttribute('data-lcmo-mounted');
                if (root.console) root.console.error('LimeControl menu', error);
            }
        }
    }

    function boot(doc) {
        if (!doc) return;
        // ExpressionScript evaluates lcmoValid() in the browser too; the server decides.
        root.lcmoValid = function (value) {
            if (value === '' || value === null || value === undefined) return true;
            try {
                const parsed = JSON.parse(String(value));
                return !!parsed && Array.isArray(parsed.lines) && !(parsed.issues && parsed.issues.length);
            } catch (error) {
                return false;
            }
        };
        if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', () => mount(doc));
        else mount(doc);
        if (root.jQuery) root.jQuery(doc).on('pjax:scriptcomplete.lcmo', () => mount(doc));
    }

    return { price, clean, validTable, mount, boot, format };
}));
