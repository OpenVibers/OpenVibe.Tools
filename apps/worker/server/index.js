'use strict';
const fs = require('node:fs');
const { createRuntime, failure } = require('./runtime');
const { sign, MAX_FRAME } = require('./protocol');
const { createProbes } = require('./probes');
const pieces = require('./pieces');
// One connection to the gateway: jobs, cancels, and big files in pieces both ways.
// One status message carries tools, probes, slots and the pieces version; a gateway takes what it knows of it.
function serve(ws, runtime, { timeoutMs, probes = null } = {}) {
    const send = m => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
    const status = () => send({ type: 'status', ...runtime.status(), ...(probes && { probes: probes.kinds }) });
    const link = pieces.createLink({ send, timeoutMs });
    ws.on('message', async (raw, binary) => {
        if (binary) return link.arrive(raw);
        let m; try { m = JSON.parse(String(raw)); } catch { ws.close(); return; }
        if (m.type === 'cancel') { link.drop(m.id); return runtime.cancel(m.id); }
        if (m.type === 'done') return runtime.release(m.id);
        if (m.type === 'pull') { // the gateway takes a piece of a big result
            if (!pieces.valid(m) || m.side !== 1) return;
            try { const data = await runtime.piece(m.id, m.file, m.piece); if (ws.readyState === 1) ws.send(pieces.frame(m.id, 1, m.file, m.piece, data)); } catch { /* the gateway pulls again or gives up */ }
            return;
        }
        if (m.type !== 'job') return;
        if (probes?.kinds.includes(m.jobType)) { // a network probe from where this node stands (probes.js), apart from the file slots
            const reply = await probes.run(m.jobType, m.input).then(result => ({ ok: true, result }), err => ({ ok: false, error: err.code === 'worker.refused' ? 'worker.refused' : 'worker.fault' }));
            send({ type: 'result', id: m.id, ...reply });
            return;
        }
        // Only a gateway that takes pieces hears "received" and "sending" (an older one closes on them); they time the line.
        const fresh = m.pieces === pieces.PIECE;
        try {
            const result = await runtime.run({ id: m.id, type: m.jobType, input: m.input, files: m.files, pieces: fresh,
                pull: (file, n) => link.pull(m.id, 0, file, n), received: () => { if (fresh) send({ type: 'received', id: m.id }); } });
            if (fresh) send({ type: 'sending', id: m.id });
            send({ type: 'result', id: m.id, ok: true, result });
        } catch (err) { send({ type: 'result', id: m.id, ok: false, ...failure(err) }); }
        status();
    });
    ws.on('close', () => { link.drop(); runtime.cancelAll(); });
    return { status, link };
}
async function main() {
    const dry = process.argv.includes('--dry-run');
    const gateway = new URL(process.env.TOOLS_GATEWAY || 'https://openvibe.tools');
    if (gateway.protocol !== 'https:' || gateway.username || gateway.password || gateway.pathname !== '/' || gateway.search || gateway.hash) throw new Error('gateway must be an HTTPS origin');
    if (dry) {
        const r = await fetch(new URL('/api/v1/workers/status', gateway), { signal: AbortSignal.timeout(15000), redirect: 'error' });
        const body = await r.json();
        if (!r.ok || body.protocol !== 1 || body.dry_run !== true) throw new Error('worker protocol unavailable');
        const WebSocket = require('../../gateway/node_modules/ws');
        const endpoint = new URL('/api/v1/workers/dry-run', gateway); endpoint.protocol = 'wss:';
        await new Promise((resolve, reject) => {
            const ws = new WebSocket(endpoint, { handshakeTimeout: 15000, maxPayload: 1024, perMessageDeflate: false });
            const timer = setTimeout(() => { ws.terminate(); reject(new Error('dry handshake timeout')); }, 15000);
            ws.on('error', reject);
            ws.once('message', raw => {
                try { const m = JSON.parse(String(raw)); if (m.protocol !== 1 || m.accepts_real_jobs !== false || m.dry_run !== true) throw new Error('invalid dry handshake'); resolve(); }
                catch (err) { reject(err); }
                finally { clearTimeout(timer); ws.close(); }
            });
            ws.once('close', () => { clearTimeout(timer); reject(new Error('dry handshake closed')); });
        });
        console.log('dry-run: production protocol 1 and outbound WebSocket reachable; accepts_real_jobs=false');
        return;
    }
    const token = fs.readFileSync(process.env.TOOLS_WORKER_TOKEN_FILE, 'utf8').trim();
    const id = process.env.TOOLS_WORKER_ID;
    if (!/^wrk_[a-f0-9]{24}$/.test(id || '') || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('invalid worker credentials');
    const WebSocket = require('../../gateway/node_modules/ws');
    const runtime = createRuntime({ slots: Number(process.env.TOOLS_WORKER_SLOTS || 2) });
    let ws, timer, retry, stopping = false;
    const probes = createProbes({ gateway });
    function connect() {
        const endpoint = new URL('/api/v1/workers/connect', gateway); endpoint.protocol = 'wss:';
        ws = new WebSocket(endpoint, { headers: sign(token, id), maxPayload: MAX_FRAME, perMessageDeflate: false, handshakeTimeout: 15000 });
        const { status } = serve(ws, runtime, { probes });
        ws.on('open', () => { status(); timer = setInterval(status, 15000); });
        ws.on('error', () => {}); // Never log a credential or server-supplied error.
        ws.on('close', () => { clearInterval(timer); if (!stopping) retry = setTimeout(connect, 5000); });
    }
    async function stop() { stopping = true; clearTimeout(retry); clearInterval(timer); ws?.terminate(); await runtime.close(); }
    process.once('SIGTERM', stop); process.once('SIGINT', stop);
    connect();
}
if (require.main === module) main().catch(() => { console.error('Tools worker could not start; check configuration and gateway availability.'); process.exitCode = 1; });
module.exports = { main, serve };
