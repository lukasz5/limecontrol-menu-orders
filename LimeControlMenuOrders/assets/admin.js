/* SPDX-License-Identifier: GPL-2.0-or-later
 * LimeControl Menu & Orders: menu editor, staff order board and table QR codes. No external dependencies
 * except the bundled MIT qrcode-generator on the tables page. All text is inserted with textContent. */
(function () {
    'use strict';
    const config = JSON.parse(document.getElementById('lcmo-config').textContent);
    const T = config.text || {};
    const app = document.getElementById('lcmo-app');
    const statusNode = document.getElementById('lcmo-status');
    let toastTimer = 0;

    function h(tag, attributes, children) {
        const node = document.createElement(tag);
        for (const [name, value] of Object.entries(attributes || {})) {
            if (value === null || value === undefined || value === false) continue;
            if (name === 'text') node.textContent = value;
            else if (name === 'class') node.className = value;
            else if (name === 'value' && (tag === 'input' || tag === 'textarea' || tag === 'select')) node.value = value;
            else if (name.slice(0, 2) === 'on') node.addEventListener(name.slice(2), value);
            else node.setAttribute(name, value === true ? '' : String(value));
        }
        for (const child of [].concat(children || [])) {
            if (child === null || child === undefined || child === false) continue;
            node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
        }
        return node;
    }

    function t(key, values) {
        return String(T[key] || key).replace(/\{(\w+)\}/g, (match, name) => (values && name in values ? String(values[name]) : match));
    }

    function say(message) {
        statusNode.textContent = '';
        window.clearTimeout(toastTimer);
        window.setTimeout(() => { statusNode.textContent = message; statusNode.classList.add('lcmo-toast-on'); }, 30);
        toastTimer = window.setTimeout(() => statusNode.classList.remove('lcmo-toast-on'), 6000);
    }

    function post(url, data, isForm) {
        const body = isForm ? data : new URLSearchParams();
        if (isForm) body.append(config.csrf.name, config.csrf.token);
        else {
            body.append(config.csrf.name, config.csrf.token);
            for (const [key, value] of Object.entries(data)) body.append(key, value);
        }
        return fetch(url, { method: 'POST', body, credentials: 'same-origin', headers: { Accept: 'application/json' } })
            .then(response => response.json().catch(() => ({ error: t('request') })).then(json => ({ status: response.status, json })));
    }

    function money(minor, currency, decimals) {
        const value = Number(minor) / Math.pow(10, decimals);
        try {
            return new Intl.NumberFormat(config.language, { style: 'currency', currency, minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);
        } catch (error) {
            return value.toFixed(decimals) + ' ' + currency;
        }
    }

    function buildNav() {
        const nav = document.getElementById('lcmo-nav');
        nav.appendChild(h('ul', {}, (config.nav || []).map(entry => h('li', {}, h('a', { href: entry.url, text: entry.label,
            'aria-current': entry.page === config.page ? 'page' : null })))));
    }

    /* ------------------------------------------------------------------ editor */

    function Editor() {
        this.languages = config.languages;
        this.base = config.base;
        this.rev = config.rev || '';
        this.menu = this.prepare(config.menu || this.empty());
        this.errors = new Map();
        this.open = new Set();
        this.dirty = false;
        this.images = [];
        window.addEventListener('beforeunload', event => {
            if (this.dirty) {
                event.preventDefault();
                event.returnValue = t('unsaved');
            }
        });
        this.loadImages();
        this.render();
    }

    Editor.prototype.empty = function () {
        return { v: 1, currency: 'PLN', decimals: 2, modes: ['onsite', 'takeaway'], table: { required: false, allowed: '', signed: false },
            notes: true, noteMax: 300, maxQty: 20, maxLines: 40, notify: [], info: {}, categories: [] };
    };

    /** Prices become editable decimal strings; everything else stays as in the stored menu. */
    Editor.prototype.prepare = function (menu) {
        const copy = JSON.parse(JSON.stringify(menu));
        const decimals = Number.isInteger(copy.decimals) ? copy.decimals : 2;
        const fix = value => (typeof value === 'number' ? (value / Math.pow(10, decimals)).toFixed(decimals) : String(value === undefined ? '' : value));
        copy.categories = (copy.categories || []).map(category => Object.assign({ description: {}, available: true, items: [] }, category, {
            items: (category.items || []).map(item => Object.assign({ description: {}, image: '', imageAlt: {}, allergens: [], tags: [], spicy: 0,
                variants: [], extras: [], available: true }, item, {
                price: fix(item.price),
                variants: (item.variants || []).map(option => Object.assign({ available: true }, option, { price: fix(option.price) })),
                extras: (item.extras || []).map(option => Object.assign({ available: true }, option, { price: fix(option.price) })),
                maxExtras: item.maxExtras === undefined ? (item.extras || []).length : item.maxExtras
            }))
        }));
        copy.notifyText = (copy.notify || []).join(', ');
        copy.table = Object.assign({ required: false, allowed: '', signed: false }, copy.table || {});
        return copy;
    };

    Editor.prototype.toMinor = function (value) {
        const decimals = Number(this.menu.decimals);
        const text = String(value).replace(/\s/g, '').replace(',', '.');
        const pattern = decimals > 0 ? new RegExp('^\\d{1,7}(\\.\\d{0,' + decimals + '})?$') : /^\d{1,9}$/;
        if (!pattern.test(text)) return value;
        return Math.round(parseFloat(text) * Math.pow(10, decimals));
    };

    Editor.prototype.serialize = function () {
        const menu = JSON.parse(JSON.stringify(this.menu));
        menu.decimals = Number(menu.decimals);
        for (const key of ['noteMax', 'maxQty', 'maxLines']) menu[key] = Number(menu[key]);
        menu.notify = String(menu.notifyText || '').split(/[,;\s]+/).filter(Boolean);
        delete menu.notifyText;
        delete menu.rev;
        for (const category of menu.categories) {
            for (const item of category.items) {
                item.price = this.toMinor(item.price);
                item.spicy = Number(item.spicy);
                item.maxExtras = Number(item.maxExtras);
                for (const option of item.variants.concat(item.extras)) option.price = this.toMinor(option.price);
            }
        }
        return menu;
    };

    Editor.prototype.change = function () {
        this.dirty = true;
    };

    Editor.prototype.loadImages = function () {
        if (!config.urls.images) return;
        fetch(config.urls.images, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
            .then(response => response.json()).then(json => {
                this.images = json.files || [];
                for (const select of app.querySelectorAll('select[data-image-select]')) this.fillImages(select);
            }).catch(() => {});
    };

    Editor.prototype.fillImages = function (select) {
        const current = select.value;
        select.textContent = '';
        select.appendChild(h('option', { value: '', text: t('noImage') }));
        const files = this.images.slice();
        if (current && files.indexOf(current) === -1) files.unshift(current);
        for (const file of files) select.appendChild(h('option', { value: file, text: file }));
        select.value = current;
    };

    Editor.prototype.fieldId = function (path) {
        return 'f-' + path.replace(/[^A-Za-z0-9_.-]/g, '_');
    };

    Editor.prototype.error = function (path) {
        return this.errors.get(path) || null;
    };

    /** A labelled control bound to obj[key]. */
    Editor.prototype.control = function (label, path, obj, key, options) {
        options = options || {};
        const id = this.fieldId(path);
        const error = this.error(path);
        const describedBy = [options.help ? id + '-h' : null, error ? id + '-e' : null].filter(Boolean).join(' ') || null;
        let input;
        const update = value => { obj[key] = value; this.change(); if (options.after) options.after(value); };
        if (options.type === 'checkbox') {
            input = h('input', { type: 'checkbox', id, checked: !!obj[key], 'aria-describedby': describedBy, onchange: e => update(e.target.checked) });
            return h('div', { class: 'lcmo-check' }, [input, h('label', { for: id, text: label }),
                options.help ? h('p', { class: 'lcmo-hint', id: id + '-h', text: options.help }) : null,
                error ? h('p', { class: 'lcmo-error-text', id: id + '-e', text: error }) : null]);
        }
        if (options.type === 'textarea') {
            input = h('textarea', { id, rows: options.rows || 2, maxlength: options.max || null, 'aria-describedby': describedBy,
                'aria-invalid': error ? 'true' : null, oninput: e => update(e.target.value) });
            input.value = obj[key] || '';
        } else if (options.type === 'select') {
            input = h('select', { id, 'aria-describedby': describedBy, 'aria-invalid': error ? 'true' : null, onchange: e => update(e.target.value) },
                options.choices.map(choice => h('option', { value: choice[0], text: choice[1] })));
            input.value = String(obj[key] === undefined ? '' : obj[key]);
        } else {
            input = h('input', { type: options.inputType || 'text', id, inputmode: options.inputmode || null, maxlength: options.max || null,
                min: options.min, max: options.maxValue, autocomplete: 'off', spellcheck: options.spellcheck === false ? 'false' : null,
                'aria-describedby': describedBy, 'aria-invalid': error ? 'true' : null, oninput: e => update(e.target.value),
                onblur: options.blur || null });
            input.value = obj[key] === undefined || obj[key] === null ? '' : String(obj[key]);
        }
        return h('div', { class: 'lcmo-control' + (options.wide ? ' lcmo-wide' : '') }, [h('label', { for: id, text: label }), input,
            options.help ? h('p', { class: 'lcmo-hint', id: id + '-h', text: options.help }) : null,
            error ? h('p', { class: 'lcmo-error-text', id: id + '-e', text: error }) : null]);
    };

    /** One input per survey language for a translated text. */
    Editor.prototype.texts = function (label, path, obj, key, options) {
        if (!obj[key] || typeof obj[key] !== 'object' || Array.isArray(obj[key])) obj[key] = {};
        const map = obj[key];
        const groupError = this.error(path);
        const controls = this.languages.map(language => this.control(this.languages.length > 1 ? label + ' (' + language + ')' : label,
            path + '.' + language, map, language, Object.assign({}, options, { help: null })));
        return h('div', { class: 'lcmo-texts' + (options && options.type === 'textarea' ? ' lcmo-wide' : '') }, controls.concat([
            groupError ? h('p', { class: 'lcmo-error-text', id: this.fieldId(path + '.' + this.languages[0]) + '-g', text: groupError }) : null]));
    };

    Editor.prototype.uniqueCode = function (prefix, taken) {
        let n = 1;
        while (taken.has(prefix + n)) n++;
        return prefix + n;
    };

    Editor.prototype.slug = function (text, taken) {
        const base = String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/Ł/g, 'L')
            .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 28);
        if (!base) return '';
        let code = base;
        let n = 2;
        while (taken.has(code)) code = base + '-' + n++;
        return code;
    };

    Editor.prototype.itemCodes = function (except) {
        const codes = new Set();
        for (const category of this.menu.categories) for (const item of category.items) if (item !== except) codes.add(item.code);
        return codes;
    };

    Editor.prototype.move = function (list, index, delta) {
        const target = index + delta;
        if (target < 0 || target >= list.length) return;
        list.splice(target, 0, list.splice(index, 1)[0]);
        this.change();
        this.render();
    };

    Editor.prototype.remove = function (list, index, name) {
        if (!window.confirm(t('confirmRemove', { name: name || '' }))) return;
        list.splice(index, 1);
        this.change();
        this.render();
    };

    Editor.prototype.localName = function (map) {
        return (map && (map[config.language] || map[this.base] || Object.values(map).find(Boolean))) || '';
    };

    Editor.prototype.toolButtons = function (list, index, name, label) {
        return h('div', { class: 'lcmo-tools' }, [
            h('button', { type: 'button', class: 'lcmo-btn lcmo-btn-small', text: t('moveUp'), 'aria-label': t('moveUp') + ': ' + (name || label),
                disabled: index === 0, onclick: () => this.move(list, index, -1) }),
            h('button', { type: 'button', class: 'lcmo-btn lcmo-btn-small', text: t('moveDown'), 'aria-label': t('moveDown') + ': ' + (name || label),
                disabled: index === list.length - 1, onclick: () => this.move(list, index, 1) }),
            h('button', { type: 'button', class: 'lcmo-btn lcmo-btn-small lcmo-btn-danger', text: t('remove'), 'aria-label': t('remove') + ': ' + (name || label),
                onclick: () => this.remove(list, index, name || label) })]);
    };

    Editor.prototype.optionRows = function (item, key, path) {
        const list = item[key];
        const rows = list.map((option, index) => {
            const optionPath = path + '.' + key + '.' + index;
            const name = this.localName(option.name);
            return h('li', { class: 'lcmo-option' }, [
                this.control(t('code'), optionPath + '.code', option, 'code', { max: 32, spellcheck: false }),
                this.texts(t('name'), optionPath + '.name', option, 'name', { max: 80 }),
                this.control(t('price'), optionPath + '.price', option, 'price', { inputmode: 'decimal', max: 12 }),
                this.control(t('available'), optionPath + '.available', option, 'available', { type: 'checkbox' }),
                h('button', { type: 'button', class: 'lcmo-btn lcmo-btn-small lcmo-btn-danger', text: t('remove'),
                    'aria-label': t('remove') + ': ' + (name || option.code), onclick: () => this.remove(list, index, name || option.code) })]);
        });
        const taken = new Set(list.map(option => option.code));
        return h('fieldset', { class: 'lcmo-group' }, [h('legend', { text: t(key) }),
            this.error(path + '.' + key) ? h('p', { class: 'lcmo-error-text', text: this.error(path + '.' + key) }) : null,
            h('ol', { class: 'lcmo-options' }, rows),
            h('button', { type: 'button', class: 'lcmo-btn', text: t(key === 'variants' ? 'addVariant' : 'addExtra'), onclick: () => {
                list.push({ code: this.uniqueCode(key === 'variants' ? 'v' : 'x', taken), name: {}, price: '', available: true });
                if (key === 'extras') item.maxExtras = list.length;
                this.open.add(path);
                this.change();
                this.render();
            } })]);
    };

    Editor.prototype.renderItem = function (category, ci, item, ii) {
        const path = 'categories.' + ci + '.items.' + ii;
        const name = this.localName(item.name);
        const hasError = Array.from(this.errors.keys()).some(key => key === path || key.indexOf(path + '.') === 0);
        const details = h('details', { class: 'lcmo-item-editor' + (hasError ? ' lcmo-has-error' : ''), 'data-path': path });
        if (this.open.has(path) || hasError) details.open = true;
        details.addEventListener('toggle', () => (details.open ? this.open.add(path) : this.open.delete(path)));
        const priceText = item.variants.length ? '' : ' · ' + item.price;
        details.appendChild(h('summary', {}, [h('span', { class: 'lcmo-summary-name', text: (name || t('item')) + priceText }),
            item.available ? null : h('span', { class: 'lcmo-pill', text: t('unavailableState') })]));
        const allergens = h('fieldset', { class: 'lcmo-group lcmo-checks' }, [h('legend', { text: t('allergens') })].concat(config.allergens.map(code => {
            const id = this.fieldId(path + '.allergens.' + code);
            return h('div', { class: 'lcmo-check' }, [h('input', { type: 'checkbox', id, checked: item.allergens.indexOf(code) !== -1, onchange: e => {
                item.allergens = e.target.checked ? item.allergens.concat(code) : item.allergens.filter(value => value !== code);
                this.change();
            } }), h('label', { for: id, text: config.guest['allergen.' + code] || code })]);
        })));
        const tags = h('fieldset', { class: 'lcmo-group lcmo-checks' }, [h('legend', { text: t('tags') })].concat(config.tags.map(code => {
            const id = this.fieldId(path + '.tags.' + code);
            return h('div', { class: 'lcmo-check' }, [h('input', { type: 'checkbox', id, checked: item.tags.indexOf(code) !== -1, onchange: e => {
                item.tags = e.target.checked ? item.tags.concat(code) : item.tags.filter(value => value !== code);
                this.change();
            } }), h('label', { for: id, text: config.guest['tag.' + code] || code })]);
        })));
        const imageId = this.fieldId(path + '.image');
        const imageSelect = h('select', { id: imageId, 'data-image-select': '1', 'aria-invalid': this.error(path + '.image') ? 'true' : null,
            onchange: e => { item.image = e.target.value; this.change(); preview(); } });
        imageSelect.appendChild(h('option', { value: item.image || '', text: item.image || t('noImage') }));
        imageSelect.value = item.image || '';
        this.fillImages(imageSelect);
        const previewBox = h('div', { class: 'lcmo-preview' });
        const preview = () => {
            previewBox.textContent = '';
            if (item.image) previewBox.appendChild(h('img', { src: config.imageBase + item.image, alt: '', width: '80', height: '80' }));
        };
        preview();
        const upload = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif', class: 'lcmo-file', id: imageId + '-u',
            onchange: e => {
                const file = e.target.files[0];
                if (!file) return;
                const form = new FormData();
                form.append('image', file);
                post(config.urls.upload, form, true).then(({ json }) => {
                    if (json.error) { say(json.error); return; }
                    this.images = json.files || this.images;
                    item.image = json.path;
                    this.change();
                    for (const select of app.querySelectorAll('select[data-image-select]')) this.fillImages(select);
                    imageSelect.value = item.image;
                    preview();
                    say(t('uploaded'));
                });
            } });
        details.appendChild(h('div', { class: 'lcmo-grid' }, [
            this.control(t('code'), path + '.code', item, 'code', { max: 32, spellcheck: false }),
            this.control(item.variants.length ? t('priceOptions') : t('price'), path + '.price', item, 'price', { inputmode: 'decimal', max: 12 }),
            this.control(t('available'), path + '.available', item, 'available', { type: 'checkbox' }),
            this.control(t('spicy'), path + '.spicy', item, 'spicy', { type: 'select', choices: [['0', t('spicy0')], ['1', '1'], ['2', '2'], ['3', '3']] }),
            this.texts(t('name'), path + '.name', item, 'name', { max: 120, blur: null }),
            this.texts(t('description'), path + '.description', item, 'description', { type: 'textarea', max: 600 }),
            h('div', { class: 'lcmo-control lcmo-wide' }, [h('label', { for: imageId, text: t('image') }),
                h('div', { class: 'lcmo-image-row' }, [imageSelect, h('label', { class: 'lcmo-btn', for: imageId + '-u', text: t('upload') }), upload, previewBox]),
                this.error(path + '.image') ? h('p', { class: 'lcmo-error-text', text: this.error(path + '.image') }) : null]),
            this.texts(t('imageAlt'), path + '.imageAlt', item, 'imageAlt', { max: 200 }),
            allergens, tags,
            this.optionRows(item, 'variants', path),
            h('p', { class: 'lcmo-hint lcmo-wide', text: t('variants') }),
            this.optionRows(item, 'extras', path),
            item.extras.length ? this.control(t('maxExtras'), path + '.maxExtras', item, 'maxExtras', { inputType: 'number', min: 0, maxValue: 20 }) : null
        ]));
        details.appendChild(this.toolButtons(category.items, ii, name, t('item')));
        return h('li', {}, details);
    };

    Editor.prototype.renderCategory = function (category, ci) {
        const path = 'categories.' + ci;
        const name = this.localName(category.name);
        const section = h('section', { class: 'lcmo-category-editor', 'aria-labelledby': this.fieldId(path) + '-title' }, [
            h('h3', { id: this.fieldId(path) + '-title', text: (name || t('category')) + ' · ' + t('items', { n: category.items.length }) }),
            h('div', { class: 'lcmo-grid' }, [
                this.control(t('code'), path + '.code', category, 'code', { max: 32, spellcheck: false }),
                this.control(t('available'), path + '.available', category, 'available', { type: 'checkbox' }),
                this.texts(t('name'), path + '.name', category, 'name', { max: 120 }),
                this.texts(t('description'), path + '.description', category, 'description', { type: 'textarea', max: 600 })]),
            this.error(path + '.items') ? h('p', { class: 'lcmo-error-text', text: this.error(path + '.items') }) : null,
            h('ol', { class: 'lcmo-item-list' }, category.items.map((item, ii) => this.renderItem(category, ci, item, ii))),
            h('div', { class: 'lcmo-row' }, [h('button', { type: 'button', class: 'lcmo-btn', text: t('addItem'), onclick: () => {
                const code = this.uniqueCode('item', this.itemCodes());
                category.items.push({ code, name: {}, description: {}, price: '', available: true, image: '', imageAlt: {}, allergens: [], tags: [],
                    spicy: 0, variants: [], extras: [], maxExtras: 0 });
                this.open.add(path + '.items.' + (category.items.length - 1));
                this.change();
                this.render(this.fieldId(path + '.items.' + (category.items.length - 1) + '.name.' + this.languages[0]));
            } }), this.toolButtons(this.menu.categories, ci, name, t('category'))])]);
        return section;
    };

    Editor.prototype.renderSettings = function () {
        const menu = this.menu;
        const modes = h('fieldset', { class: 'lcmo-group lcmo-checks' }, [h('legend', { text: t('modes') })].concat(config.modes.map(mode => {
            const id = this.fieldId('modes.' + mode);
            return h('div', { class: 'lcmo-check' }, [h('input', { type: 'checkbox', id, checked: menu.modes.indexOf(mode) !== -1, onchange: e => {
                menu.modes = config.modes.filter(value => (value === mode ? e.target.checked : menu.modes.indexOf(value) !== -1));
                this.change();
            } }), h('label', { for: id, text: config.guest['mode.' + mode] || mode })]);
        })).concat([this.error('modes') ? h('p', { class: 'lcmo-error-text', text: this.error('modes') }) : null]));
        return h('details', { class: 'lcmo-settings', open: this.open.has('settings') || Array.from(this.errors.keys()).some(key => !/^categories/.test(key)) }, [
            h('summary', { text: t('settings') }),
            h('div', { class: 'lcmo-grid' }, [
                this.control(t('currency'), 'currency', menu, 'currency', { max: 3, spellcheck: false }),
                this.control(t('decimals'), 'decimals', menu, 'decimals', { inputType: 'number', min: 0, maxValue: 3 }),
                modes,
                this.control(t('tableRequired'), 'table.required', menu.table, 'required', { type: 'checkbox' }),
                this.control(t('tablesAllowed'), 'table.allowed', menu.table, 'allowed', { max: 2000, wide: true }),
                this.control(t('tablesSigned'), 'table.signed', menu.table, 'signed', { type: 'checkbox' }),
                this.control(t('notes'), 'notes', menu, 'notes', { type: 'checkbox' }),
                this.control(t('noteMax'), 'noteMax', menu, 'noteMax', { inputType: 'number', min: 0, maxValue: 500 }),
                this.control(t('maxQty'), 'maxQty', menu, 'maxQty', { inputType: 'number', min: 1, maxValue: 99 }),
                this.control(t('maxLines'), 'maxLines', menu, 'maxLines', { inputType: 'number', min: 1, maxValue: 100 }),
                this.control(t('notify'), 'notify', menu, 'notifyText', { wide: true, help: t('notifyHelp'), inputType: 'text', spellcheck: false }),
                this.texts(t('info'), 'info', menu, 'info', { type: 'textarea', max: 600 })])]);
    };

    Editor.prototype.render = function (focusId) {
        const active = focusId || (document.activeElement && document.activeElement.id);
        app.textContent = '';
        if (!config.questions.length) {
            app.appendChild(h('p', { class: 'lcmo-notice', text: t('noQuestion') }));
            return;
        }
        const questionSelect = h('select', { id: 'lcmo-question', onchange: e => {
            if (this.dirty && !window.confirm(t('unsaved'))) { e.target.value = config.code; return; }
            this.dirty = false;
            window.location.href = config.urls.editor + (config.urls.editor.indexOf('?') === -1 ? '?' : '&') + 'code=' + encodeURIComponent(e.target.value);
        } }, config.questions.map(q => h('option', { value: q.code, text: q.code + (q.text ? ' · ' + q.text : '') + (q.attached ? ' ✓' : '') })));
        questionSelect.value = config.code;
        const current = config.questions.find(q => q.code === config.code) || {};
        app.appendChild(h('div', { class: 'lcmo-panel' }, [
            h('div', { class: 'lcmo-control' }, [h('label', { for: 'lcmo-question', text: t('question') }), questionSelect,
                h('p', { class: 'lcmo-hint', text: t('questionHelp') })]),
            h('p', { class: current.attached ? 'lcmo-ok' : 'lcmo-notice', text: current.attached ? t('attached') : t('notAttached') }),
            config.active ? h('p', { class: 'lcmo-notice', text: t('activeWarning') }) : null]));
        this.summary = h('div', { class: 'lcmo-error-summary', role: 'alert', tabindex: '-1', hidden: this.errors.size === 0 });
        if (this.errors.size) {
            this.summary.appendChild(h('p', { class: 'lcmo-strong', text: t('errors') }));
            this.summary.appendChild(h('ul', {}, Array.from(this.errors.entries()).map(([path, message]) => h('li', {}, h('a', {
                href: '#' + this.fieldId(this.errorTarget(path)), text: message + ' (' + this.describePath(path) + ')',
                onclick: event => {
                    event.preventDefault();
                    const target = document.getElementById(this.fieldId(this.errorTarget(path)));
                    if (target) {
                        let parent = target.closest('details');
                        while (parent) { parent.open = true; parent = parent.parentElement.closest('details'); }
                        target.focus();
                    }
                } })))));
        }
        app.appendChild(this.summary);
        const toolbar = h('div', { class: 'lcmo-toolbar' }, [
            h('button', { type: 'button', class: 'lcmo-btn lcmo-btn-primary', id: 'lcmo-save', text: t('save'), onclick: () => this.save() }),
            h('button', { type: 'button', class: 'lcmo-btn', text: t('exportJson'), onclick: () => this.download() }),
            h('label', { class: 'lcmo-btn', for: 'lcmo-import', text: t('importJson') }),
            h('input', { type: 'file', id: 'lcmo-import', class: 'lcmo-file', accept: 'application/json,.json', onchange: e => this.importFile(e.target.files[0]) }),
            h('button', { type: 'button', class: 'lcmo-btn', text: t('sample'), onclick: () => {
                if (this.menu.categories.length && !window.confirm(t('confirmSample'))) return;
                this.menu = this.prepare(config.sample);
                this.change();
                this.render();
            } }),
            current.attached ? h('button', { type: 'button', class: 'lcmo-btn lcmo-btn-danger', text: t('detach'), title: t('detachHelp'),
                onclick: () => this.detach() }) : null]);
        app.appendChild(toolbar);
        app.appendChild(this.renderSettings());
        app.appendChild(h('h2', { text: t('categories') }));
        if (this.errors.has('categories')) app.appendChild(h('p', { class: 'lcmo-error-text', text: this.errors.get('categories') }));
        app.appendChild(h('div', { class: 'lcmo-categories' }, this.menu.categories.map((category, ci) => this.renderCategory(category, ci))));
        app.appendChild(h('button', { type: 'button', class: 'lcmo-btn', text: t('addCategory'), onclick: () => {
            const taken = new Set(this.menu.categories.map(category => category.code));
            this.menu.categories.push({ code: this.uniqueCode('cat', taken), name: {}, description: {}, available: true, items: [] });
            this.change();
            this.render(this.fieldId('categories.' + (this.menu.categories.length - 1) + '.name.' + this.languages[0]));
        } }));
        if (active && document.getElementById(active)) document.getElementById(active).focus();
    };

    Editor.prototype.errorTarget = function (path) {
        if (/\.(name|description|info|imageAlt)$/.test(path) || path === 'info') return path + '.' + this.languages[0];
        if (path === 'notify' || /^notify\./.test(path)) return 'notify';
        if (path === 'modes') return 'modes.' + config.modes[0];
        if (/\.(variants|extras)$/.test(path) || /\.items$/.test(path)) return path.replace(/\.(variants|extras|items)$/, '.code');
        if (path === 'categories' || path === '') return 'currency';
        return path;
    };

    Editor.prototype.describePath = function (path) {
        const parts = path.split('.');
        const out = [];
        if (parts[0] === 'categories' && parts[1] !== undefined) {
            const category = this.menu.categories[Number(parts[1])];
            if (category) out.push(this.localName(category.name) || category.code);
            if (parts[2] === 'items' && parts[3] !== undefined && category) {
                const item = category.items[Number(parts[3])];
                if (item) out.push(this.localName(item.name) || item.code);
            }
        } else {
            out.push(t('settings'));
        }
        return out.join(' › ');
    };

    Editor.prototype.save = function () {
        const button = document.getElementById('lcmo-save');
        button.disabled = true;
        button.textContent = t('saving');
        post(config.urls.save, { code: config.code, expected: this.rev, menu: JSON.stringify(this.serialize()) }).then(({ status, json }) => {
            this.errors = new Map();
            if (status === 200 && json.ok) {
                this.rev = json.rev;
                this.dirty = false;
                this.menu = this.prepare(json.menu);
                const question = config.questions.find(q => q.code === config.code);
                if (question) question.attached = true;
                this.render('lcmo-save');
                say(t('saved'));
                return;
            }
            for (const error of json.errors || [{ path: '', message: json.error || t('request') }]) {
                if (!this.errors.has(error.path)) this.errors.set(error.path, error.message);
            }
            this.render();
            this.summary.focus();
        }).catch(() => {
            say(t('request'));
        }).finally(() => {
            const again = document.getElementById('lcmo-save');
            if (again) { again.disabled = false; again.textContent = t('save'); }
        });
    };

    Editor.prototype.detach = function () {
        if (!window.confirm(t('confirmDetach'))) return;
        post(config.urls.detach, { code: config.code }).then(({ json }) => {
            if (json.ok) {
                this.dirty = false;
                window.location.href = config.urls.editor + (config.urls.editor.indexOf('?') === -1 ? '?' : '&') + 'code=' + encodeURIComponent(config.code);
            } else {
                say(json.error || t('request'));
            }
        });
    };

    Editor.prototype.download = function () {
        const blob = new Blob([JSON.stringify(this.serialize(), null, 2)], { type: 'application/json' });
        const link = h('a', { href: URL.createObjectURL(blob), download: 'menu-' + config.sid + '-' + config.code + '.json' });
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    };

    Editor.prototype.importFile = function (file) {
        if (!file) return;
        file.text().then(text => {
            const data = JSON.parse(text);
            if (!data || data.v !== 1 || !Array.isArray(data.categories)) throw new Error('format');
            if (this.menu.categories.length && !window.confirm(t('confirmSample'))) return;
            this.menu = this.prepare(data);
            this.change();
            this.render();
        }).catch(() => say(t('error.menu.version')));
    };

    /* ------------------------------------------------------------------ orders */

    function Board() {
        this.filter = 'open';
        this.seen = null;
        this.timer = 0;
        this.availability = config.availability || [];
        this.render();
        this.refresh();
    }

    Board.prototype.render = function () {
        app.textContent = '';
        if (!config.active) app.appendChild(h('p', { class: 'lcmo-notice', text: t('inactive') }));
        const filter = h('fieldset', { class: 'lcmo-group lcmo-inline' }, [h('legend', { text: t('filter') })].concat(['open', 'all'].map(value => h('label', {
            class: 'lcmo-radio' }, [h('input', { type: 'radio', name: 'lcmo-filter', value, checked: this.filter === value, onchange: () => {
            this.filter = value;
            this.seen = null;
            this.refresh();
        } }), value === 'open' ? t('filter.active') : t('filter.all')]))));
        this.auto = h('input', { type: 'checkbox', id: 'lcmo-auto', checked: true, onchange: () => this.schedule() });
        this.updated = h('p', { class: 'lcmo-hint', 'aria-live': 'off' });
        app.appendChild(h('div', { class: 'lcmo-toolbar' }, [filter,
            h('div', { class: 'lcmo-check' }, [this.auto, h('label', { for: 'lcmo-auto', text: t('autoRefresh') })]),
            h('button', { type: 'button', class: 'lcmo-btn', text: t('refresh'), onclick: () => this.refresh() }),
            config.canExport ? h('a', { class: 'lcmo-btn', href: config.urls.exportLines, text: t('exportLines') }) : null,
            config.canExport ? h('a', { class: 'lcmo-btn', href: config.urls.exportOrders, text: t('exportOrders') }) : null,
            this.updated]));
        this.list = h('div', { class: 'lcmo-orders', 'aria-busy': 'true' });
        app.appendChild(h('h2', { class: 'lcmo-sr', text: t('title.orders') }));
        app.appendChild(this.list);
        if (config.canAvailability && this.availability.length) {
            this.availabilityBox = h('section', { class: 'lcmo-availability', 'aria-labelledby': 'lcmo-av-h' });
            app.appendChild(this.availabilityBox);
            this.renderAvailability();
        }
    };

    Board.prototype.schedule = function () {
        window.clearTimeout(this.timer);
        if (this.auto && this.auto.checked) this.timer = window.setTimeout(() => this.refresh(), 15000);
    };

    Board.prototype.refresh = function () {
        const url = config.urls.feed + (config.urls.feed.indexOf('?') === -1 ? '?' : '&') + 'filter=' + this.filter;
        fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(response => {
            if (!response.ok) throw new Error(String(response.status));
            return response.json();
        }).then(json => {
            const ids = new Set(json.orders.map(order => order.id));
            if (this.seen) {
                const fresh = json.orders.filter(order => !this.seen.has(order.id) && order.status === 'new').length;
                if (fresh) {
                    say(t('newOrders', { n: fresh }));
                    document.title = '(' + fresh + ') ' + document.title.replace(/^\(\d+\)\s/, '');
                }
            }
            this.seen = ids;
            this.renderOrders(json.orders, json.now, json.hidden || 0);
            this.updated.textContent = t('updatedAt', { time: new Date().toLocaleTimeString(config.language) });
        }).catch(() => say(t('request'))).finally(() => this.schedule());
    };

    Board.prototype.renderOrders = function (orders, now, hidden) {
        const focused = document.activeElement && this.list.contains(document.activeElement) ? document.activeElement.id : null;
        this.list.textContent = '';
        this.list.setAttribute('aria-busy', 'false');
        if (!orders.length) {
            this.list.appendChild(h('p', { class: 'lcmo-empty', text: t('noOrders') }));
            return;
        }
        if (hidden) this.list.appendChild(h('p', { class: 'lcmo-notice', text: t('hiddenOrders', { n: hidden }) }));
        const clock = Date.parse(now) || Date.now();
        for (const order of orders) {
            const data = order.order || { lines: [], currency: order.currency, decimals: 2 };
            const lines = Array.isArray(data.lines) ? data.lines : [];
            const createdText = String(order.created).replace(' ', 'T');
            const created = Date.parse(createdText);
            const minutes = Math.max(0, Math.round((clock - created) / 60000));
            const statusId = 'lcmo-status-' + order.id;
            const card = h('article', { class: 'lcmo-order lcmo-order-' + order.status, 'aria-labelledby': 'lcmo-o-' + order.id }, [
                h('header', { class: 'lcmo-order-head' }, [
                    h('h3', { id: 'lcmo-o-' + order.id, text: t('orderNo', { id: order.response }) }),
                    h('time', { datetime: createdText, title: new Date(created).toLocaleString(config.language),
                        text: minutes < 1 ? t('justNow') : t('minutesAgo', { n: minutes }) })]),
                h('p', { class: 'lcmo-order-meta' }, [
                    order.table ? h('span', { class: 'lcmo-pill lcmo-pill-strong', text: t('table') + ' ' + order.table }) : null,
                    order.mode ? h('span', { class: 'lcmo-pill', text: (config.guest && config.guest['mode.' + order.mode]) || order.mode }) : null,
                    h('span', { class: 'lcmo-pill lcmo-status-pill', text: t('status.' + order.status) })]),
                lines.length ? null : h('p', { class: 'lcmo-error-text', text: t('unreadableOrder', { id: order.response }) }),
                h('ul', { class: 'lcmo-order-lines' }, lines.map(line => {
                    const details = [];
                    if (line.variantName) details.push(line.variantName);
                    for (const extra of line.extras || []) details.push('+ ' + extra.name);
                    return h('li', {}, [h('span', { class: 'lcmo-strong', text: line.qty + ' × ' }), line.name,
                        details.length ? h('span', { class: 'lcmo-hint-inline', text: ' (' + details.join('; ') + ')' }) : null]);
                })),
                data.note ? h('p', { class: 'lcmo-order-note' }, [h('span', { class: 'lcmo-strong', text: t('note') + ': ' }), data.note]) : null,
                data.issues && data.issues.length ? h('p', { class: 'lcmo-error-text', text: data.issues.map(code => (config.guest && config.guest['issue.' + code]) || code).join(' ') }) : null,
                h('p', { class: 'lcmo-order-total' }, [h('span', { text: t('total') }), h('span', { text: money(order.total, order.currency || data.currency, Number.isInteger(data.decimals) ? data.decimals : 2) })]),
                h('div', { class: 'lcmo-order-actions' }, [
                    config.canUpdate ? h('label', { for: statusId, class: 'lcmo-sr', text: t('markAs', { id: order.response }) }) : null,
                    config.canUpdate ? (() => {
                        const select = h('select', { id: statusId, onchange: e => this.setStatus(order, e.target.value, e.target) },
                            config.statuses.map(status => h('option', { value: status, text: t('status.' + status) })));
                        select.value = order.status;
                        return select;
                    })() : null,
                    h('button', { type: 'button', class: 'lcmo-btn lcmo-btn-small', id: 'lcmo-print-' + order.id, text: t('print'),
                        'aria-label': t('print') + ': ' + t('orderNo', { id: order.response }), onclick: () => {
                            card.classList.add('lcmo-print-target');
                            document.body.classList.add('lcmo-print-one');
                            window.print();
                            document.body.classList.remove('lcmo-print-one');
                            card.classList.remove('lcmo-print-target');
                        } })])]);
            this.list.appendChild(card);
        }
        if (focused && document.getElementById(focused)) document.getElementById(focused).focus();
    };

    Board.prototype.setStatus = function (order, status, select) {
        post(config.urls.status, { id: order.id, status }).then(({ json }) => {
            if (!json.ok) {
                select.value = order.status;
                say(json.error || t('request'));
                return;
            }
            order.status = status;
            say(t('statusSaved', { id: order.response, status: t('status.' + status) }));
            this.refresh();
        });
    };

    Board.prototype.renderAvailability = function () {
        const box = this.availabilityBox;
        box.textContent = '';
        box.appendChild(h('h2', { id: 'lcmo-av-h', text: t('availability') }));
        box.appendChild(h('p', { class: 'lcmo-hint', text: t('availabilityHelp') }));
        for (const menu of this.availability) {
            for (const category of menu.categories) {
                const toggle = (kind, entry, item, option) => {
                    const id = 'lcmo-av-' + [menu.question, kind, item || '', option || ''].join('-').replace(/[^A-Za-z0-9_-]/g, '_');
                    return h('div', { class: 'lcmo-check lcmo-switch' }, [h('input', { type: 'checkbox', role: 'switch', id, checked: entry.available,
                        onchange: e => this.setAvailability(menu.question, kind, item, option, e.target.checked, entry.name, e.target) }),
                    h('label', { for: id, text: entry.name })]);
                };
                box.appendChild(h('details', { class: 'lcmo-av-category', open: true }, [
                    h('summary', {}, toggle('category', category, category.code, '')),
                    h('ul', {}, category.items.map(item => h('li', {}, [toggle('item', item, item.code, ''),
                        item.variants.length || item.extras.length ? h('ul', { class: 'lcmo-av-options' },
                            item.variants.map(v => h('li', {}, toggle('variant', v, item.code, v.code)))
                                .concat(item.extras.map(x => h('li', {}, toggle('extra', x, item.code, x.code))))) : null])))]));
            }
        }
    };

    Board.prototype.setAvailability = function (question, kind, item, option, available, name, input) {
        post(config.urls.availability, { question, kind, item, option, available: available ? '1' : '0' }).then(({ json }) => {
            if (!json.ok) {
                input.checked = !available;
                say(json.error || t('request'));
                return;
            }
            this.availability = json.availability;
            say(t('availabilitySaved', { name, state: available ? t('availableState') : t('unavailableState') }));
        });
    };

    /* ------------------------------------------------------------------ tables */

    function qrSvg(text) {
        /* global qrcode */
        const qr = qrcode(0, 'M');
        qr.addData(text);
        qr.make();
        const count = qr.getModuleCount();
        const margin = 4;
        const size = count + margin * 2;
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '0 0 ' + size + ' ' + size);
        svg.setAttribute('class', 'lcmo-qr');
        svg.setAttribute('shape-rendering', 'crispEdges');
        const background = document.createElementNS(ns, 'rect');
        background.setAttribute('width', size);
        background.setAttribute('height', size);
        background.setAttribute('fill', '#fff');
        svg.appendChild(background);
        let d = '';
        for (let row = 0; row < count; row++) {
            for (let col = 0; col < count; col++) {
                if (qr.isDark(row, col)) d += 'M' + (col + margin) + ' ' + (row + margin) + 'h1v1h-1z';
            }
        }
        const path = document.createElementNS(ns, 'path');
        path.setAttribute('d', d);
        path.setAttribute('fill', '#000');
        svg.appendChild(path);
        return svg;
    }

    function Tables() {
        app.textContent = '';
        app.appendChild(h('p', { text: t('tablesHelp') }));
        app.appendChild(h('form', { method: 'get', action: config.urls.tables, class: 'lcmo-panel lcmo-no-print' }, [
            ...Array.from(new URL(config.urls.tables, window.location.href).searchParams.entries()).map(([name, value]) => h('input', { type: 'hidden', name, value })),
            h('div', { class: 'lcmo-grid' }, [
                h('div', { class: 'lcmo-control' }, [h('label', { for: 'lcmo-list', text: t('tableList') }),
                    h('input', { type: 'text', id: 'lcmo-list', name: 'list', value: config.spec, maxlength: '2000', 'aria-invalid': config.invalid ? 'true' : null,
                        'aria-describedby': config.invalid ? 'lcmo-list-e' : null }),
                    config.invalid ? h('p', { class: 'lcmo-error-text', id: 'lcmo-list-e', text: t('error.menu.tables') }) : null]),
                config.languages.length > 1 ? h('div', { class: 'lcmo-control' }, [h('label', { for: 'lcmo-lang', text: t('language') }),
                    (() => {
                        const select = h('select', { id: 'lcmo-lang', name: 'lang' }, config.languages.map(language => h('option', { value: language, text: language })));
                        select.value = config.surveyLanguage;
                        return select;
                    })()]) : null]),
            h('div', { class: 'lcmo-toolbar' }, [h('button', { type: 'submit', class: 'lcmo-btn lcmo-btn-primary', text: t('generate') }),
                h('button', { type: 'button', class: 'lcmo-btn', text: t('printCodes'), onclick: () => window.print() })])]));
        app.appendChild(h('p', { class: config.signed ? 'lcmo-ok lcmo-no-print' : 'lcmo-notice lcmo-no-print', text: config.signed ? t('signedNote') : t('unsignedNote') }));
        const cards = config.links.map(link => ({ label: link.label, url: link.url }));
        cards.push({ label: t('counterLink'), url: config.counter, counter: true });
        app.appendChild(h('ul', { class: 'lcmo-qr-grid' }, cards.map(card => {
            const svg = qrSvg(card.url);
            svg.setAttribute('role', 'img');
            svg.setAttribute('aria-label', t('qrAlt', { label: card.label }));
            return h('li', { class: 'lcmo-qr-card' + (card.counter ? ' lcmo-qr-counter' : '') }, [
                h('p', { class: 'lcmo-qr-title', text: card.counter ? config.title : card.label }),
                svg,
                h('p', { class: 'lcmo-qr-caption', text: card.counter ? card.label : config.title }),
                h('p', { class: 'lcmo-qr-url' }, h('a', { href: card.url, text: card.url, target: '_blank', rel: 'noopener' })),
                h('button', { type: 'button', class: 'lcmo-btn lcmo-btn-small lcmo-no-print', text: t('copy'), 'aria-label': t('copy') + ': ' + card.label,
                    onclick: () => navigator.clipboard.writeText(card.url).then(() => say(t('copied'))).catch(() => say(t('request'))) })]);
        })));
    }

    buildNav();
    if (config.page === 'editor') new Editor();
    else if (config.page === 'orders') new Board();
    else if (config.page === 'tables') Tables();
}());
