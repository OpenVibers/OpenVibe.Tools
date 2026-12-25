/* The one shape of a tool people make (tools.made-tool-create-request@1), for every way to make one. The make page
 * (public/js/make.js, as window.OVMadeBody) builds its POST body here. The server (server/made/prompt.js, required)
 * builds the body that /draft and /import answer here too, and the command line, MCP and agents post that body. So
 * a tool made from any of them is the same tool. Plain ES5, no DOM: it runs in the page and in Node. */
(function (root, factory) {
    var api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.OVMadeBody = api;
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    /** A label as a schema key: "Meeting note" → meeting_note; a second one → meeting_note_2. `taken` is an object. */
    function keyOf(label, taken) {
        var k = String(label || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'field';
        if (!/^[a-z]/.test(k)) k = 'f_' + k;
        var out = k, n = 2;
        // Its own keys only: "constructor" is a label like any other, not one taken by Object.prototype.
        while (Object.prototype.hasOwnProperty.call(taken, out)) out = k + '_' + (n++);
        taken[out] = true;
        return out;
    }

    /** A name as a short name (slug): 2 to 40 lower-case letters, digits and hyphens, starting with a letter. */
    function slugOf(name) {
        var s = String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
        if (!/^[a-z]/.test(s)) s = ('tool-' + s).slice(0, 40);
        s = s.replace(/-+$/, '');
        return s.length >= 2 ? s : 'my-tool';
    }

    /** Another short name for a taken one: the same start and four random letters or digits. */
    function freshSlug(slug, random) {
        var tail = String(random || Math.random().toString(36).slice(2) + '0000').slice(0, 4);
        return String(slug || 'my-tool').slice(0, 34).replace(/-+$/, '') + '-' + tail;
    }

    /** A draft (from /draft, /import/val or /import/pipedream) as the make form's fields. `keep` carries what the
     *  person already chose and a draft does not say: kind, source, model, visibility, net. */
    function formOfDraft(d, keep) {
        d = d || {};
        keep = keep || {};
        var fields = (d.fields || []).map(function (x) { return { label: x.label }; });
        return {
            kind: d.kind === 'code' ? 'code' : (keep.kind || 'prompt'),
            source: d.source || keep.source || '',
            name: String(d.name || ''),
            summary: String(d.summary || d.name || ''),
            instructions: String(d.instructions || ''),
            inputs: (d.inputs || []).map(function (x) { return { label: x.label, kind: x.kind }; }),
            answer: d.answer === 'fields' && fields.length ? 'fields' : 'text',
            fields: fields.length ? fields : [{ label: 'Answer' }],
            model: keep.model || 'auto',
            visibility: keep.visibility || 'private',
            net: keep.net === 'public' ? 'public' : 'deny',
        };
    }

    /** The make form's fields as the body POST /api/v1/made-tools takes. */
    function bodyOf(f) {
        var taken = {}, props = {}, required = [];
        (f.inputs || []).forEach(function (i) {
            var key = keyOf(i.label, taken);
            props[key] = i.kind === 'number' ? { type: 'number', title: i.label } : { type: 'string', title: i.label, maxLength: i.kind === 'short' ? 500 : 20000 };
            required.push(key);
        });
        var output = { kind: 'text' };
        if (f.answer === 'fields') {
            var t2 = {}, op = {}, oreq = [];
            (f.fields || []).forEach(function (x) { var k = keyOf(x.label, t2); op[k] = { type: 'string', title: x.label }; oreq.push(k); });
            output = { kind: 'json', schema: { type: 'object', required: oreq, properties: op } };
        }
        var base = { slug: f.slug || slugOf(f.name), name: String(f.name || '').trim(), summary: String(f.summary || '').trim(), input: { type: 'object', required: required, properties: props }, output: output, visibility: f.visibility || 'private' };
        if (f.kind === 'code') return Object.assign(base, { kind: 'code', source_code: f.source || '', net: f.net === 'public' ? 'public' : 'deny', hosting: 'openvibe' });
        if (f.kind === 'chain') {
            return Object.assign(base, { kind: 'chain', chain: { steps: (f.steps || []).map(function (s) {
                var input = {};
                Object.keys(s.input || {}).forEach(function (k) { var v = s.input[k]; if (v !== '' && v != null) input[k] = /^-?\d+(\.\d+)?$/.test(String(v)) ? Number(v) : v; });
                return { tool: s.tool, name: (s.name || s.tool).slice(0, 80), input: input };
            }) } });
        }
        return Object.assign(base, { kind: 'prompt', prompt: { instructions: String(f.instructions || '').trim(), model: f.model || 'auto' } });
    }

    return { keyOf: keyOf, slugOf: slugOf, freshSlug: freshSlug, formOfDraft: formOfDraft, bodyOf: bodyOf };
});
