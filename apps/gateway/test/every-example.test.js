'use strict';
// Every example of every tool with an API runs (12-31: the audit ran each tool's published example through the
// public run API, and `metadata`'s failed: it set no tag, so there was nothing to write). On real processes, the
// gateway, img, audio and docs, with a stand-in Network for tokens:
//   • the list is GET /api/v1/tools: each descriptor with api true, its published `examples[0]` as it stands
//   • its sample files (song.mp3, document.pdf, image.png…) are the apps' own sample files, by media type
//   • a job tool is waited for; every run must end `succeeded`, or the test fails and names it with its answer
//   • every tool has an API but webhook, yt, maps, food and pastes, and those say what to use instead
//   • a tool its host cannot run (a program missing: qpdf, heif-dec, ffmpeg) is `unavailable` in the registry
//     and is skipped by name; without a network the network tools are skipped by name too
const assert = require('assert');
const dns = require('dns').promises;
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startApp, freePort } = require('../../_shared/test/spawn');
const { startNetwork } = require('../../_shared/test/network');

const APPS = path.join(__dirname, '..', '..');
// The files a published example names, by media type: the apps' own samples (the ones their pages offer).
const FIXTURES = {
    'audio/mpeg': [path.join(APPS, 'audio/public/sample.mp3'), path.join(APPS, 'audio/public/sample-2.mp3')],
    'application/pdf': [path.join(APPS, 'docs/public/sample.pdf')],
    'image/png': [path.join(APPS, 'img/public/sample.png')],
};

/** A kept-open connection the gateway closes just as it is used again ends in "other side closed": asked once more. A
 *  gateway that is gone refuses the second time too. */
const ask = (url, init) => fetch(url, init).catch((e) => { if (e.cause && e.cause.code === 'UND_ERR_SOCKET') return fetch(url, init); throw e; });

(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-every-example-'));
    const net = await startNetwork();
    const procs = [];
    const start = async (...a) => { const p = await startApp(...a); procs.push(p); return p; };
    const ran = [], skipped = [], failed = [], took = [];
    try {
        const ports = { img: await freePort(), audio: await freePort(), docs: await freePort() };
        // The guard reports instead of refusing: this runs 180 tools from one place in a minute, and some name the same host.
        const env = { TOOLS_GUARD: 'report', OV_NETWORK_URL: net.url, OV_NETWORK_INTERNAL_URL: net.url, TOOLS_SATELLITE_PORTS: Object.entries(ports).map(([k, v]) => `${k}=${v}`).join(',') };
        const dirs = (app) => ({ DATA_DIR: path.join(tmp, app), UPLOADS_DIR: path.join(tmp, app, 'up'), OUTPUT_DIR: path.join(tmp, app, 'out') });
        await Promise.all(['img', 'audio', 'docs'].map((app) => start(app, { ...env, ...dirs(app) }, ports[app])));
        const gateway = (n) => start('gateway', { ...env, DATA_DIR: path.join(tmp, `gw${n}`), OV_DOMAINS_URL: 'http://127.0.0.1:9/api/domains', OV_REGISTRY_URL: 'http://127.0.0.1:9/registry' });
        const gw = await gateway(0);
        // A person runs the tools (a job tool wants a sign-in); the network probes want a token with tools.net.probe.
        const person = { Authorization: `Bearer ${net.user()}` };
        const prober = { Authorization: `Bearer ${net.service(['tools.tool.run', 'tools.net.probe'])}` };
        let online = true;
        try { await dns.lookup('example.com'); } catch { online = false; }
        // The traces run mtr, which sends ICMP through unprivileged sockets (net.ipv4.ping_group_range): not every host allows it.
        let icmp = true;
        try { execFileSync(process.env.NET_MTR_BIN || '/usr/bin/mtr', ['-n', '-r', '-c', '1', '-m', '1', '127.0.0.1'], { timeout: 10000, stdio: 'ignore' }); } catch { icmp = false; }
        const TRACES = new Set(['traceroute', 'mtr']);
        // Asks a service of ours to choose (egress false: not a host the caller names), so it needs a network too.
        const ASKS = new Set(['peso']);

        // The gateway reads each satellite's own status once they are up (what a missing program makes unavailable).
        let tools = [];
        for (let i = 0; i < 50; i++) {
            tools = (await (await ask(`${gw.base}/api/v1/tools`)).json()).tools;
            if (!tools.some((d) => d.family === 'audio' && d.status === 'unknown')) break;
            await new Promise((r) => setTimeout(r, 100));
        }
        const withApi = tools.filter((d) => d.api);
        assert.ok(withApi.length >= 170, `tools with an API: ${withApi.length}`);
        // Every tool has an API but five, page-only by decision or moved, and each of those says what to use instead.
        const without = tools.filter((d) => !d.api);
        assert.deepStrictEqual(without.map((d) => d.id).sort(), ['food', 'maps', 'pastes', 'webhook', 'yt'], 'the tools with no run API');
        for (const d of without) {
            // The list names each schema by $ref: the tool's own document holds it.
            const one = await (await ask(`${gw.base}/api/v1/tools/${d.id}`)).json();
            assert.match(String(one.output.schema && one.output.schema.description), /^No run API: .+\.$/, `${d.id} says what to use instead`);
        }

        // The per-target throttle is a hard limit, one per gateway process: it holds one minute of work, and a run
        // costs 1 / limits.perTargetPerMinute of it. The examples name example.com for about four minutes of work, so
        // the network tools are spread over gateways whose budgets they fit (a real client would wait instead).
        const gateways = [{ base: gw.base, used: 0 }];
        const gatewayFor = async (d) => {
            const cost = d.limits && d.limits.perTargetPerMinute ? 1 / d.limits.perTargetPerMinute : 0;
            let g = gateways.find((x) => x.used + cost <= 0.999);
            if (!g) { g = { base: (await gateway(gateways.length)).base, used: 0 }; gateways.push(g); }
            g.used += cost;
            return g.base;
        };

        let ip = 1;
        const runOne = async (d) => {
            const ex = (d.examples || [])[0];
            if (!ex) { failed.push(`${d.id}: no published example`); return; }
            if (d.status === 'unavailable') { skipped.push(`${d.id} (${d.statusReason || 'unavailable here'})`); return; }
            if ((d.egress || ASKS.has(d.id)) && !online) { skipped.push(`${d.id} (no network)`); return; }
            if (TRACES.has(d.id) && !icmp) { skipped.push(`${d.id} (mtr cannot send ICMP on this host)`); return; }
            const headers = { ...(d.auth.capability === 'tools.net.probe' ? prober : person), 'X-Forwarded-For': `198.51.7.${ip++ % 250}` };
            let body;
            if (ex.files && ex.files.length) {
                body = new FormData();
                body.append('input', JSON.stringify(ex.input));
                body.append('wait_ms', '60000');
                const seen = {};
                for (const f of ex.files) {
                    const list = FIXTURES[f.mime];
                    assert.ok(list, `${d.id}: no fixture for ${f.mime} (${f.name})`);
                    const n = seen[f.mime] = (seen[f.mime] || 0) + 1;
                    body.append('file', new Blob([fs.readFileSync(list[(n - 1) % list.length])], { type: f.mime }), f.name);
                }
            } else {
                headers['Content-Type'] = 'application/json';
                body = JSON.stringify({ input: ex.input, wait_ms: 60000 });
            }
            const t0 = Date.now(), base = await gatewayFor(d);
            let r = await ask(`${base}${d.run.path}`, { method: 'POST', headers, body });
            let answer = await r.json().catch(() => null);
            // A job that is still running after wait_ms: follow its Location until it ends.
            while (r.status === 202 || (answer && ['queued', 'running'].includes(answer.state))) {
                await new Promise((ok) => setTimeout(ok, 250));
                r = await ask(`${base}${answer.location || r.headers.get('location')}`, { headers });
                answer = await r.json().catch(() => null);
                if (Date.now() - t0 > 120000) break;
            }
            took.push([d.id, Date.now() - t0]);
            if (answer && answer.state === 'succeeded') ran.push(d.id);
            // An outside service that does not answer is nobody's fault here: the tool said so in its own words.
            else if (answer && /"code":"tools\.[a-z.]*upstream_timeout"/.test(JSON.stringify(answer))) skipped.push(`${d.id} (its outside service did not answer)`);
            else failed.push(`${d.id}: ${r.status} ${JSON.stringify(answer && (answer.error || answer.detail || answer)).slice(0, 300)}`);
        };
        // Four lanes at once: the tools that reach out to the network (mostly waiting on it), the audio jobs in two
        // (ffmpeg, the longest), and the rest; each lane one run at a time.
        const lane = async (list) => { for (const d of list) await runOne(d); };
        const audio = withApi.filter((d) => !d.egress && d.family === 'audio');
        await Promise.all([
            lane(withApi.filter((d) => d.egress)), lane(audio.filter((_, i) => i % 2)), lane(audio.filter((_, i) => !(i % 2))),
            lane(withApi.filter((d) => !d.egress && d.family !== 'audio')),
        ]);
    } finally {
        for (const p of procs.reverse()) await p.kill('SIGTERM');
        await net.close();
        fs.rmSync(tmp, { recursive: true, force: true });
    }
    console.log(`every example: the slowest ${took.sort((a, b) => b[1] - a[1]).slice(0, 6).map(([id, ms]) => `${id} ${(ms / 1000).toFixed(1)} s`).join(', ')}`);
    if (skipped.length) console.log(`every example: skipped here: ${skipped.join(', ')}`);
    assert.deepStrictEqual(failed, [], `examples that did not succeed:\n  ${failed.join('\n  ')}`);
    console.log(`every example: ${ran.length} tools ran their published example and succeeded${skipped.length ? `, ${skipped.length} skipped` : ''}`);
})().catch((err) => { console.error(err); process.exit(1); });
