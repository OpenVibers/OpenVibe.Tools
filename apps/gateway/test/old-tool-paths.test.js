'use strict';
// A tool's old address on openvibe.tools (openvibe.tools/timestamp?q=…, before each tool moved to its own subdomain) is a
// permanent redirect to the tool with its query kept (UI note #248, 12-08: every such link answered 404). A word that
// names no tool is still the helpful 404, and the site's own pages are untouched.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startApp } = require('../../_shared/test/spawn');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-old-tool-paths-'));

(async () => {
    let gateway = null;
    try {
        gateway = await startApp('gateway', {
            DATABASE_URL: '', DATABASE_DIRECT_URL: '', DATA_DIR: path.join(tmp, 'gateway'),
            OV_NETWORK_URL: 'http://127.0.0.1:9', OV_NETWORK_INTERNAL_URL: 'http://127.0.0.1:9',
            OV_COMMUNITY_URL: 'http://127.0.0.1:9', OV_COMMUNITY_INTERNAL_URL: 'http://127.0.0.1:9',
            OV_DOMAINS_URL: 'http://127.0.0.1:9/api/domains', OV_REGISTRY_URL: 'http://127.0.0.1:9/registry',
            TOOLS_SATELLITE_PORTS: 'img=9,audio=9,docs=9,yt=9,text=9,maps=9,food=9',
        });
        const get = (p) => fetch(gateway.base + p, { redirect: 'manual' });
        const old = await get('/timestamp?q=1700000000&mode=To+Date');
        assert.strictEqual(old.status, 301);
        assert.strictEqual(old.headers.get('location'), 'https://timestamp.openvibe.tools/?q=1700000000&mode=To+Date', 'to the tool, the query kept');
        const short = await get('/qr');
        assert.strictEqual(short.status, 301);
        assert.match(short.headers.get('location'), /^https:\/\/[a-z0-9-]+\.openvibe\.tools\/$/, 'a tool known by another name too');
        const none = await get('/no-such-tool-here');
        assert.strictEqual(none.status, 404, 'a word that names no tool is still a 404');
        assert.match(await none.text(), /That page is not here/);
        assert.strictEqual((await get('/timestamp/extra/parts')).status, 404, 'only a single word');
        assert.strictEqual((await get('/all-tools')).status, 200, 'the site\'s own pages are untouched');
        console.log('old tool paths: a tool\'s old address redirects to its subdomain with the query kept');
    } finally {
        if (gateway) await gateway.kill();
        fs.rmSync(tmp, { recursive: true, force: true });
    }
})().catch((e) => { console.error(e); process.exitCode = 1; });
