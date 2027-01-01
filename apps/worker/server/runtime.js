'use strict';
// Only local byte transforms are advertised. No caller token, URL, path or executable is accepted.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { MAX_BYTES, TYPES, bytes, problem } = require('./protocol');
const { detect } = require('../../_shared/guard/sniff');
const pieces = require('./pieces');
const { poolFromEnv } = require('../../_shared/jobs/pool');
function definitions({ slots = 2 } = {}) {
    const defs = new Map(), pools = [], tools = [], limits = new Map();
    const hasAudio = ['ffmpeg', 'ffprobe'].every(bin => require('node:child_process').spawnSync(bin, ['-version'], { stdio: 'ignore', timeout: 3000 }).status === 0);
    for (const app of ['img', 'docs', 'audio']) {
        try {
            if (app === 'audio' && !hasAudio) continue;
            limits.set(`${app}.process`, require(`../../${app}/server/config`).upload.maxFileSize); // the tool's own limit
            const catalog = require(`../../${app}/server/tools`);
            tools.push(...catalog.listTools().filter(t => t.available !== false).map(t => `${app}.process:${t.id}`));
            const process = require(`../../${app}/server/process`);
            const pool = app === 'audio' ? null : poolFromEnv(app, path.resolve(__dirname, `../../${app}/server/worker.js`), { size: slots, maxQueue: 0 });
            if (pool) pools.push(pool);
            process.defineJobs({ define: def => defs.set(def.type, def), JobError: Error }, pool);
        } catch { /* A missing dependency removes this capability, rather than accepting work it cannot run. */ }
    }
    return { defs, tools, limits, close: () => Promise.all(pools.map(p => p.close())) };
}
// What a node answers when a job fails. The person's fault comes back with the tool's own code and sentence, as the
// host says it; everything else (a missing program, a full disk, memory, a crash, the node's time limit) is the
// node's fault, so the gateway tries another node and then the host before anybody sees an error.
function failure(err) {
    if (err?.code === 'worker.transfer_limit') return { error: 'worker.transfer_limit' };
    if (!err || err.nodeFault || err.guardReason === 'memory') return { error: 'worker.fault' };
    const detail = String(err.message || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/(?:\/[\w.-]+){2,}/g, '[file]').trim().slice(0, 500);
    // As on the host: a tool's own tools.* code, else tools.job.failed for a sentence it chose to show.
    const code = /^tools\.[a-z0-9_.]+$/.test(String(err.code || '')) ? err.code : err.expose ? 'tools.job.failed' : null;
    const p = problem({ status: err.status, code, detail });
    return p ? { error: 'worker.client', problem: p } : { error: 'worker.fault' };
}
function createRuntime({ slots = 2, dry = false, registry = definitions({ slots }), root = os.tmpdir() } = {}) {
    if (!Number.isInteger(slots) || slots < 1 || slots > 8) throw new Error('slots must be 1..8');
    const active = new Map(), held = new Map();
    function status() { return { tools: dry ? [] : (registry.tools || []), capabilities: dry ? [] : [...registry.defs.keys()].filter(k => TYPES.includes(k)), slots, free: dry ? 0 : slots - active.size, load: os.loadavg()[0], dry, pieces: !dry }; }
    // A streamed result stays on this node until the gateway has every piece (done), a cancel, or ten minutes.
    async function release(id) {
        const h = held.get(id); if (!h) return;
        held.delete(id); clearTimeout(h.timer);
        for (const f of h.files) await fs.rm(f.path, { force: true }).catch(() => {});
        await fs.rm(h.dir, { recursive: true, force: true }).catch(() => {});
    }
    async function run(job) {
        const def = registry.defs.get(job.type);
        if (dry || !TYPES.includes(job.type) || !def || active.size >= slots || active.has(job.id) || !/^[a-f0-9]{32}$/.test(job.id || '')) throw new Error('job refused');
        if (!job.input || typeof job.input !== 'object' || Array.isArray(job.input) || JSON.stringify(job.input).length > 65536) throw new Error('invalid input');
        if (!Array.isArray(job.files) || job.files.length < def.minFiles || job.files.length > def.maxFiles) throw new Error('invalid files');
        const limit = registry.limits?.get(job.type) ?? MAX_BYTES;
        const ctrl = new AbortController();
        active.set(job.id, ctrl);
        let dir, result, keep = false;
        const timer = setTimeout(() => ctrl.abort(), def.timeoutMs);
        try {
            dir = await fs.mkdtemp(path.join(root, 'ov-tools-job-'));
            const outDir = path.join(dir, 'out');
            await fs.mkdir(outDir);
            let total = 0;
            const files = [];
            for (const [i, f] of job.files.entries()) {
                let b, local = path.join(dir, `${i}.in`), size;
                if (typeof f?.bytes === 'string') {
                    b = bytes(f); size = b.length; total += size;
                    if (total > MAX_BYTES) throw new Error('job exceeds worker transfer limit');
                } else {
                    // A big file: checked against this tool's own limit, then pulled piece by piece onto disk.
                    if (!job.pull || !Number.isInteger(f?.size) || f.size < 1 || f.size > limit || !/^[a-f0-9]{64}$/.test(f.sha256 || '')) throw new Error('invalid file transfer');
                    size = f.size;
                    await pieces.receive({ pull: n => job.pull(i, n), size, sha256: f.sha256, file: local, signal: ctrl.signal });
                    b = await pieces.read(local, 0, Math.min(size, 65536));
                }
                const detected = detect(b);
                const allowed = job.type === 'img.process' ? /^image\// : job.type === 'docs.process' ? /^(application\/pdf|image\/)/ : /^(audio|video)\//;
                // SVG can contain external resource references. Keep it on the host.
                if (!detected || !allowed.test(detected.mime) || detected.mime === 'image/svg+xml') throw new Error('unsupported file');
                const named = path.join(dir, `${i}.${detected.ext}`);
                if (typeof f.bytes === 'string') await fs.writeFile(named, b, { mode: 0o600 }); else await fs.rename(local, named);
                files.push({ path: named, name: typeof f.name === 'string' ? path.basename(f.name).slice(0,200) : `${i}.${detected.ext}`, mime: detected.mime, size });
            }
            job.received?.();
            const invalid = def.validate(job.input, files);
            if (invalid) throw new Error('invalid tool options');
            if (ctrl.signal.aborted) throw new Error('cancelled');
            result = await def.run({ input: job.input, files, outDir, signal: ctrl.signal, progress() {} });
            if (ctrl.signal.aborted) throw new Error('cancelled');
            const out = [];
            for (const f of result.files || []) out.push({ path: f.path, name: path.basename(f.name), mime: f.mime, size: (await fs.stat(f.path)).size });
            total = out.reduce((n, f) => n + f.size, 0);
            // A gateway that takes pieces gets a big result in pieces; one that does not, and any result over the
            // tool's own limit, goes back to the host.
            if (total > MAX_BYTES) {
                if (!job.pieces || out.some(f => f.size > limit)) throw Object.assign(new Error('result exceeds worker transfer limit'), { code: 'worker.transfer_limit' });
                for (const f of out) f.sha256 = await pieces.digest(f.path);
                // A cancel or the time limit while hashing: the gateway has let the job go, so nothing is kept and no success is sent.
                if (ctrl.signal.aborted) throw new Error('cancelled');
                keep = true;
                held.set(job.id, { dir, files: out, timer: setTimeout(() => release(job.id), 600000).unref() });
                return { files: out.map(({ name, mime, size, sha256 }) => ({ name, mime, size, sha256 })), data: result.data || {} };
            }
            for (const f of out) { f.bytes = (await fs.readFile(f.path)).toString('base64'); delete f.path; delete f.size; }
            return { files: out, data: result.data || {} };
        } catch (err) {
            // Stopped by this node's own time limit or a cancel: never reported as the person's fault.
            if (ctrl.signal.aborted && err && typeof err === 'object') err.nodeFault = true;
            throw err;
        } finally {
            clearTimeout(timer);
            active.delete(job.id);
            if (!keep) {
                // Audio tools write into their own configured temp directory.
                for (const f of result?.files || []) await fs.rm(f.path, { force: true }).catch(() => {});
                if (dir) await fs.rm(dir, { recursive: true, force: true });
            }
        }
    }
    async function piece(id, file, n) {
        const f = held.get(id)?.files[file];
        if (!f) throw new Error('no such result');
        return pieces.read(f.path, n, f.size);
    }
    return { status, run, piece, release, cancel: id => { active.get(id)?.abort(); return release(id); }, cancelAll: () => { for (const c of active.values()) c.abort(); for (const id of held.keys()) release(id); }, close: async () => { for (const c of active.values()) c.abort(); for (const id of [...held.keys()]) await release(id); await registry.close(); } };
}
module.exports = { createRuntime, definitions, failure };
