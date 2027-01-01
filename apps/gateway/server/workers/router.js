'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { MAX_BYTES, TYPES, bytes, problem } = require('../../../worker/server/protocol');
const pieces = require('../../../worker/server/pieces');
const { detect } = require('../../../_shared/guard/sniff');
const { createMeasure, decide, MiB } = require('./measure');
const MAX_PIECED = 256 * MiB; // one result file brought back in pieces; each tool's own limit is checked on the node
const free = c => Math.min(c.free, c.slots - c.pending.size);
function choose(connections, order, type, tool, excluded = new Set(), big = false) {
    const eligible = [...connections.values()].filter(c => !excluded.has(c.id) && !c.draining && (!big || c.pieces) && free(c) > 0 && c.capabilities.includes(type) && c.tools?.includes(`${type}:${tool}`));
    for (const key of [...order, 'host']) {
        const candidates = eligible.filter(c => c.id === key || c.location === key);
        candidates.sort((a, b) => free(b) - free(a) || (a.latency_ms ?? Infinity) - (b.latency_ms ?? Infinity) || a.id.localeCompare(b.id));
        if (candidates.length) return candidates[0];
        if (key === 'host') return null;
    }
    return null;
}
// The host's time per MiB for this kind of job and the wait of its queue, from the job records.
function hostFrom(db, hostSlots = 2) {
    return async (type, tool) => {
        try {
            const rows = await db.prepare("SELECT a.took_ms,j.files_json,j.input_json FROM tool_worker_attempts a JOIN tool_jobs j ON j.id=a.job_id WHERE a.worker_id='host' AND a.state='succeeded' AND j.type=? ORDER BY a.at DESC LIMIT 50").all(type);
            let ms = 0, mib = 0, jobs = 0, jobMs = 0;
            for (const r of rows) {
                if (String(JSON.parse(r.input_json).tool || 'convert') !== tool) continue;
                const size = JSON.parse(r.files_json).reduce((n, f) => n + (Number(f.size) || 0), 0);
                jobs++; jobMs += Number(r.took_ms);
                if (size >= 256 * 1024) { ms += Number(r.took_ms); mib += size / MiB; }
            }
            const queued = Number((await db.prepare("SELECT count(*) AS n FROM tool_jobs WHERE type=? AND state='queued'").get(type))?.n) || 0;
            return { msPerMiB: mib ? ms / mib : null, queueMs: jobs ? queued * (jobMs / jobs) / hostSlots : 0 };
        } catch { return { msPerMiB: null, queueMs: 0 }; }
    };
}
function createRouter({ hub, store, db, now = Date.now, measure = createMeasure({ now }), hostNumbers = hostFrom(db), dir = path.join(os.tmpdir(), 'ov-tools-worker-results') }) {
    const active = new Set(), refs = new Map();
    const sweep = setInterval(() => { for (const [ref, r] of refs) if (now() - r.at > 600000) { refs.delete(ref); fs.rm(r.file, { force: true }).catch(() => {}); } }, 60000);
    sweep.unref();
    async function route(id, signal) {
        const host = attempts => ({ mode: 'host', attempts });
        const config = await store.routing();
        if (!config?.enabled) return host([]);
        if (active.has(id)) throw new Error('job already dispatched');
        const row = await db.prepare('SELECT id,type,state,input_json,files_json,execution_prefer,attempts FROM tool_jobs WHERE id=?').get(id);
        if (!row || row.state !== 'running' || !TYPES.includes(row.type) || row.execution_prefer === 'host') return host([]);
        const input = JSON.parse(row.input_json), source = JSON.parse(row.files_json);
        let order; try { order = JSON.parse(config.worker_order); } catch { return host([]); }
        if (!Array.isArray(order) || !order.length) return host([]);
        const tool = String(input.tool || 'convert');
        if (!choose(hub.connections, order, row.type, tool)) return host([]);
        active.add(id);
        try {
            const files = [], sizes = [], pieced = [];
            for (const f of source) sizes.push((await fs.stat(f._path)).size);
            const total = sizes.reduce((n, x) => n + x, 0), big = total > MAX_BYTES, kind = `${row.type}:${tool}`;
            for (const [i, f] of source.entries()) {
                // A big file is read only as its head here; the node pulls the rest piece by piece.
                const b = big ? await pieces.read(f._path, 0, Math.min(sizes[i], 65536)) : await fs.readFile(f._path);
                const type = detect(b);
                if (!type || type.mime === 'image/svg+xml') return host([]);
                if (!big) { files.push({ name: path.basename(f.name), mime: type.mime, bytes: b.toString('base64') }); continue; }
                files.push({ name: path.basename(f.name), mime: type.mime, size: sizes[i], sha256: /^[a-f0-9]{64}$/.test(f.sha256 || '') ? f.sha256 : await pieces.digest(f._path) });
                pieced.push({ path: f._path, size: sizes[i] });
            }
            let h = null;
            if (big) {
                if (!choose(hub.connections, order, row.type, tool, new Set(), true)) return host([]);
                h = await hostNumbers(row.type, tool);
            }
            const excluded = new Set(), attempts = [], made = [];
            // A failure that is not the person's fault (a disconnect, a missing program, a full disk, a crash, a
            // timeout, an unreadable answer) goes once to another worker and then to the host.
            for (let n = 0; n < 2; n++) {
                if (signal.aborted) throw new Error('cancelled');
                const worker = choose(hub.connections, order, row.type, tool, excluded, big);
                if (!worker) return host(attempts);
                excluded.add(worker.id);
                if (big) {
                    // Judged on the line of the worker that gets the file: another may have taken the first one's place
                    // while the host's numbers were read, and the second try goes to a different line.
                    const line = measure.lineOf(worker.id);
                    const d = decide({ bytes: total, up: line.up, down: line.down, nodeMsPerMiB: measure.nodeMsPerMiB(kind), hostMsPerMiB: h.msPerMiB, hostQueueMs: h.queueMs });
                    measure.decided({ job: id, kind, worker: worker.id, where: d.where, reason: d.reason, ...d.numbers }); // the owner's receipt
                    if (d.where === 'host') return host(attempts);
                }
                const started = now();
                const attempt = { worker: worker.id, location: worker.location, took_ms: 0, state: 'failed' };
                attempts.push(attempt);
                // From the moment the node says it has a result until it hears done, one handler covers the handoff:
                // an abort at any await (the result directory, a piece) and any failure tell the node to let it go.
                let held = null;
                const stop = () => { if (!held) return; const job = held; held = null; try { worker.ws.send(JSON.stringify({ type: 'cancel', id: job })); } catch { /* gone */ } worker.link.drop(job); };
                // Commit the assignment before sending bytes so cancellation/restart receipts retain its location.
                await db.prepare('INSERT INTO tool_worker_attempts (job_id,job_attempt,attempt,worker_id,location,took_ms,state,at) VALUES (?,?,?,?,?,0,?,?) ON CONFLICT DO NOTHING').run(id, Number(row.attempts), n, worker.id, worker.location, 'running', started);
                try {
                    if (signal.aborted) throw new Error('cancelled');
                    const reply = await hub.dispatch(worker, big ? { type: row.type, input, files, source: pieced } : { type: row.type, input, files }, signal);
                    if (reply.ok) { held = reply.job; signal.addEventListener('abort', stop, { once: true }); }
                    if (signal.aborted) throw new Error('cancelled'); // aborted after the hub let go, before this listener
                    const t = reply.timing || {};
                    if (t.received) measure.line(worker.id, 'up', total, t.received - t.sent);
                    attempt.took_ms = now() - started;
                    if (!reply.ok) {
                        const fault = reply.error === 'worker.client' ? problem(reply.problem) : null;
                        if (fault) return { mode: 'failed', attempts, problem: fault }; // the person's own file or options
                        if (reply.error === 'worker.transfer_limit') return host(attempts);
                        continue;
                    }
                    const result = reply.result;
                    if (!result || !Array.isArray(result.files) || result.files.length > 50 || !result.data || typeof result.data !== 'object' || Array.isArray(result.data)) throw new Error('invalid worker result');
                    let size = 0, down = 0, downMs = 0;
                    if (t.received && t.sending) measure.work(kind, total, t.sending - t.received);
                    for (const [i, f] of result.files.entries()) {
                        if (typeof f.name !== 'string' || f.name.length > 200 || typeof f.mime !== 'string' || f.mime.length > 100) throw new Error('invalid worker output');
                        f.name = path.basename(f.name);
                        if (typeof f.bytes === 'string') { size += bytes(f).length; if (size > MAX_BYTES) throw new Error('invalid worker output'); continue; }
                        if (!Number.isInteger(f.size) || f.size < 1 || f.size > MAX_PIECED || !/^[a-f0-9]{64}$/.test(f.sha256 || '')) throw new Error('invalid worker output');
                        const ref = crypto.randomBytes(16).toString('hex'), file = path.join(dir, ref), started = now();
                        await fs.mkdir(dir, { recursive: true, mode: 0o700 });
                        made.push(file);
                        await pieces.receive({ pull: n => worker.link.pull(reply.job, 1, i, n), size: f.size, sha256: f.sha256, file, signal });
                        down += f.size; downMs += now() - started;
                        refs.set(ref, { file, size: f.size, at: now() });
                        result.files[i] = { name: f.name, mime: f.mime, size: f.size, sha256: f.sha256, ref };
                    }
                    if (signal.aborted) throw new Error('cancelled');
                    held = null; signal.removeEventListener('abort', stop);
                    if (down) { measure.line(worker.id, 'down', down, downMs); try { worker.ws.send(JSON.stringify({ type: 'done', id: reply.job })); } catch { /* the node lets it go in ten minutes */ } }
                    else if (t.sending) measure.line(worker.id, 'down', size, t.at - t.sending);
                    made.length = 0;
                    attempt.state = 'succeeded';
                    return { mode: 'remote', result, attempts };
                } catch (err) {
                    for (const file of made.splice(0)) { await fs.rm(file, { force: true }).catch(() => {}); for (const [ref, r] of refs) if (r.file === file) refs.delete(ref); }
                    attempt.took_ms = now() - started;
                    attempt.state = signal.aborted ? 'cancelled' : err.code === 'worker.disconnected' ? 'disconnected' : 'failed';
                    if (signal.aborted) return { mode: 'failed', attempts };
                } finally {
                    signal.removeEventListener('abort', stop); stop(); // not handed over whole: the node keeps nothing
                    await db.prepare('UPDATE tool_worker_attempts SET took_ms=?,state=?,at=? WHERE job_id=? AND job_attempt=? AND attempt=? AND state=?').run(attempt.took_ms, attempt.state, now(), id, Number(row.attempts), n, 'running');
                }
            }
            return host(attempts);
        } finally { active.delete(id); }
    }
    // The satellite takes a result brought back in pieces, once, as a stream; then it is gone from here.
    function serve(ref, res) {
        const r = /^[a-f0-9]{32}$/.test(ref || '') ? refs.get(ref) : null;
        if (!r) return res.sendStatus(404);
        refs.delete(ref);
        res.set({ 'content-type': 'application/octet-stream', 'content-length': String(r.size) });
        const stream = require('node:fs').createReadStream(r.file);
        stream.on('error', () => res.destroy());
        res.on('close', () => fs.rm(r.file, { force: true }).catch(() => {}));
        stream.pipe(res);
    }
    return { route, serve, measure, close: () => clearInterval(sweep) };
}
module.exports = { choose, createRouter, free, hostFrom };
