'use strict';
// A PDF tool run by the run API without an account (no token, no cookie), as curl sends it: it runs, with a
// smaller allowance than a token gets (one file, or up to three for a tool that takes several, 10 MB together);
// the Link header names its file with the session the run started (?key=), so it works without the cookie until the job
// expires (one hour); Accept: application/octet-stream answers the file's bytes, and the page's own curl line runs
// as pasted. Docs as a real process,
// guard enforcing (the default). Before this, every such run was 401 tools.session_required.
const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const contracts = require('openvibe-contracts');
const { PDFDocument } = require('pdf-lib');
const { startApp } = require('../../_shared/test/spawn');

const MB = 1024 * 1024;

async function pdf(pages) {
    const doc = await PDFDocument.create();
    for (let i = 0; i < pages; i++) doc.addPage([200, 300]);
    return Buffer.from(await doc.save());
}

/** A multipart run with no cookie and no token. */
async function run(app, id, files, { accept, input = {} } = {}) {
    const form = new FormData();
    form.append('input', JSON.stringify(input));
    form.append('wait_ms', '30000');
    files.forEach((b, i) => form.append('file', new Blob([b], { type: 'application/pdf' }), `doc-${i + 1}.pdf`));
    const headers = accept ? { Accept: accept } : {};
    return fetch(`${app.base}/api/v1/tools/${id}/run`, { method: 'POST', body: form, headers });
}

(async () => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-docs-noacct-'));
    const a = await pdf(2), b = await pdf(3);
    let app;
    try {
        // The per-address quota is real (an anonymous caller's fifth heavy run in a burst is 429): raised here, so
        // each refusal below is the one it checks.
        const limits = JSON.stringify({ 'tools-job': { anonymous: { perMinute: 6000, burst: 3000, perDay: 100000 } } });
        app = await startApp('docs', { DATA_DIR: data, UPLOADS_DIR: path.join(data, 'uploads'), OUTPUT_DIR: path.join(data, 'output'), TOOLS_GUARD_LIMITS: limits });

        // 1. Two PDFs merged: the answer names a link that works with no cookie, for one hour.
        let r = await run(app, 'mergepdf', [a, b]);
        let body = await r.json();
        assert.strictEqual(r.status, 200, JSON.stringify(body));
        assert.strictEqual(body.state, 'succeeded', JSON.stringify(body.error));
        const valid = contracts.validate('tools.run@1', body);
        assert.ok(valid.valid, `tools.run@1: ${JSON.stringify(valid.errors && valid.errors.slice(0, 3))}`);
        const keyed = /^<([^>]+)>; rel="enclosure"; type="application\/pdf"$/.exec(r.headers.get('link') || '');
        assert.ok(keyed, `the Link header names the file: ${r.headers.get('link')}`);
        const url = keyed[1];
        assert.strictEqual(url.split('?')[0], body.result.files[0].url, 'the body keeps tools.run@1\'s bare url');
        assert.match(url, /^\/api\/v1\/jobs\/job_[0-9A-Z]{26}\/files\/0\?key=[A-Za-z0-9_-]{32,64}$/, url);
        const life = Date.parse(body.job.expires_at) - Date.parse(body.job.created_at);
        assert.ok(life > 59 * 60 * 1000 && life <= 61 * 60 * 1000, `the job is kept one hour (${life} ms)`);
        r = await fetch(`${app.base}${url}`);
        assert.strictEqual(r.status, 200, await r.clone().text());
        assert.strictEqual((await PDFDocument.load(Buffer.from(await r.arrayBuffer()))).getPageCount(), 5, 'the link gives the merged PDF');
        r = await fetch(`${app.base}/api/v1/jobs/${body.job.id}?key=${url.split('key=')[1]}`);
        assert.strictEqual((await r.json()).state, 'succeeded', 'the key reads the job too');
        r = await fetch(`${app.base}${url.replace(/key=.*/, `key=${'x'.repeat(32)}`)}`);
        assert.strictEqual(r.status, 404, 'another key reads nothing');
        r = await fetch(`${app.base}${url.replace(/\?.*/, '')}`);
        assert.strictEqual(r.status, 404, 'no key, no cookie: nothing');
        r = await fetch(`${app.base}/api/v1/jobs/${body.job.id}?key=${url.split('key=')[1]}`, { method: 'DELETE' });
        assert.notStrictEqual(r.status, 200, 'the key only reads');

        // 2. Accept: application/octet-stream: the bytes themselves.
        r = await run(app, 'mergepdf', [b, a], { accept: 'application/octet-stream' });
        assert.strictEqual(r.status, 200, await r.clone().text());
        assert.strictEqual(r.headers.get('content-type'), 'application/pdf');
        assert.match(r.headers.get('x-ov-job'), /^job_/);
        assert.match(r.headers.get('content-disposition'), /^attachment;/);
        assert.strictEqual((await PDFDocument.load(Buffer.from(await r.arrayBuffer()))).getPageCount(), 5, 'the answer is the merged PDF');

        // 3. The allowance without an account, and what a token gets, in the refusal.
        r = await run(app, 'mergepdf', [a, b, a, b]);
        body = await r.json();
        assert.strictEqual(r.status, 400, JSON.stringify(body));
        assert.match(body.detail, /at most 3 files without an account \(with a token or a sign-in: 50 files, 100 MB each\)/);
        const big = Buffer.concat([a, Buffer.alloc(11 * MB, 0x20)]);
        r = await run(app, 'rotatepdf', [big]);
        body = await r.json();
        assert.strictEqual(r.status, 413, JSON.stringify(body));
        assert.match(body.detail, /over 10 MB, the limit for rotatepdf without an account/);
        const six = Buffer.concat([a, Buffer.alloc(6 * MB, 0x20)]);
        r = await run(app, 'mergepdf', [six, six]);
        body = await r.json();
        assert.strictEqual(r.status, 413, JSON.stringify(body));
        assert.match(body.detail, /Together the files are over 10 MB/);

        // 4. The guards still apply: bytes that are not a PDF are refused.
        r = await run(app, 'rotatepdf', [Buffer.from('not a pdf at all, only text')]);
        assert.strictEqual(r.status, 415, await r.clone().text());

        // 5. The page's own "Use it from code" line, pasted into a shell as it stands (only the host is this test's):
        // its sample files in the current directory, the merged PDF saved beside them as result.pdf.
        const page = await (await fetch(`${app.base}/`, { headers: { Host: 'mergepdf.openvibe.tools' } })).text();
        const snip = /<pre tabindex="0" id="ovk-snip[^"]*"><code>(curl -X POST https:\/\/openvibe\.tools\/api\/v1\/tools\/mergepdf\/run[^<]*)<\/code>/.exec(page);
        assert.ok(snip, 'the merge page shows its curl line');
        const line = snip[1].replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
        assert.doesNotMatch(line, /Authorization|Content-Type: application\/json/, 'a file tool is one multipart POST, no token');
        assert.match(page, /Without an account: up to 3 files, 10 MB together\. The answer is the file\. A sign-in or a token/);
        const cwd = fs.mkdtempSync(path.join(data, 'paste-'));
        for (const m of line.matchAll(/file=@([\w.-]+)/g)) fs.writeFileSync(path.join(cwd, m[1]), m[1].endsWith('-1.pdf') ? a : b);
        execFileSync('bash', ['-c', line.replace('https://openvibe.tools', app.base)], { cwd, stdio: 'pipe', timeout: 60000 });
        const saved = fs.readdirSync(cwd).filter((n) => !/^document-\d\.pdf$/.test(n));
        assert.deepStrictEqual(saved, ['result.pdf'], 'curl saved the answer as result.pdf, apart from the uploads');
        assert.match(fs.readFileSync(path.join(cwd, saved[0]), 'latin1').slice(0, 5), /^%PDF-/, `${saved[0]}: ${fs.readFileSync(path.join(cwd, saved[0]), 'utf8').slice(0, 300)}`);
        assert.strictEqual((await PDFDocument.load(fs.readFileSync(path.join(cwd, saved[0])))).getPageCount(), 5, `${saved[0]} is the merged PDF`);

        console.log('✓ docs run API without an account: merged by curl, a keyed one-hour link, the bytes, the smaller allowance, the page\'s curl line as pasted');
    } finally {
        if (app) await app.kill();
        fs.rmSync(data, { recursive: true, force: true });
    }
})().catch((err) => { console.error(err); process.exit(1); });
