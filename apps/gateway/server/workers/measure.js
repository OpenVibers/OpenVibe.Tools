'use strict';
// What the gateway has seen: the line to each worker (bytes a second, both ways, from real transfers) and how long
// each kind of job takes per MiB on a node. The host's own time per MiB and its queue come from the job records.
const MiB = 1024 * 1024;
const blend = (old, v) => old == null ? v : old * 0.7 + v * 0.3;
function createMeasure({ now = Date.now } = {}) {
    const lines = new Map(), work = new Map(), decisions = [];
    return {
        // Under 1 MiB the round trip, not the line, decides the time: those samples are not kept.
        line(worker, way, bytes, ms) {
            if (!(bytes >= MiB) || !(ms > 0) || !['up', 'down'].includes(way)) return;
            const l = lines.get(worker) || { up: null, down: null, at: 0 };
            l[way] = blend(l[way], bytes * 1000 / ms); l.at = now();
            lines.set(worker, l);
        },
        work(kind, bytes, ms) {
            if (!(bytes >= 256 * 1024) || !(ms >= 0)) return;
            work.set(kind, blend(work.get(kind), ms / (bytes / MiB)));
        },
        lineOf: worker => lines.get(worker) || { up: null, down: null, at: 0 },
        nodeMsPerMiB: kind => work.get(kind) ?? null,
        decided(entry) { decisions.unshift({ at: now(), ...entry }); decisions.length = Math.min(decisions.length, 20); },
        snapshot: () => ({
            lines: Object.fromEntries([...lines].map(([k, v]) => [k, { up_bytes_s: Math.round(v.up ?? 0) || null, down_bytes_s: Math.round(v.down ?? 0) || null, at: v.at }])),
            node_ms_per_mib: Object.fromEntries([...work].map(([k, v]) => [k, Math.round(v)])), decisions: [...decisions],
        }),
    };
}
// A big file goes to a node only when moving it there and back plus the work there is expected to be shorter than
// the host's queue plus its work. An unmeasured line keeps it on the host; an unknown time per MiB is taken to be
// the other side's (the same code runs on both).
function decide({ bytes, outBytes = bytes, up, down, nodeMsPerMiB, hostMsPerMiB, hostQueueMs = 0 }) {
    const mib = bytes / MiB, node = nodeMsPerMiB ?? hostMsPerMiB ?? 0, host = hostMsPerMiB ?? nodeMsPerMiB ?? 0;
    const numbers = { mib: +mib.toFixed(2), up_bytes_s: up ? Math.round(up) : null, down_bytes_s: down ? Math.round(down) : null, move_ms: null, node_work_ms: Math.round(node * mib), host_queue_ms: Math.round(hostQueueMs), host_work_ms: Math.round(host * mib) };
    if (!(up > 0) || !(down > 0)) return { where: 'host', reason: 'line not measured yet', numbers };
    numbers.move_ms = Math.round(bytes * 1000 / up + outBytes * 1000 / down);
    const nodeMs = numbers.move_ms + numbers.node_work_ms, hostMs = numbers.host_queue_ms + numbers.host_work_ms;
    return nodeMs < hostMs ? { where: 'node', reason: 'node is faster', numbers: { ...numbers, node_ms: nodeMs, host_ms: hostMs } } : { where: 'host', reason: 'host is faster', numbers: { ...numbers, node_ms: nodeMs, host_ms: hostMs } };
}
module.exports = { createMeasure, decide, MiB };
