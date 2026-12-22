'use strict';
// ═══════════════════════════════════════════════════════════════
// Triggers: a tool runs without anyone pressing Run (plan 2026-11-13 §AD.12 (g); migrations 0019, 0021). Any tool: one
// people made (its owner's alone) or a catalogue tool with an API (anyone signed in sets their own; the owner, 11-15: "all
// existing tools use the same universal shared modular system that users can make tools with").
//
//   link      a secret URL, https://openvibe.tools/hooks/<mth_…>: GET or POST it and the tool runs as its owner with the
//             request's input over the trigger's fixed input. A webhook's own payload (GitHub, a form, a shop) goes
//             whole into the tool's one text field when it is not the tool's input. Only the token's SHA-256 is kept;
//             the URL is shown once, when it is made.
//   schedule  every hour (at a minute) or every day (at a time, UTC), with a fixed input.
//
// Every run is the owner's (their allowance pays) and the last answer is kept for /make. A schedule tells its owner what it
// answered (notify: on unless they turn it off; made/notify.js), a link answers whoever called it. A code tool runs only in the
// browser for now, and a chain that calls tools people made needs a person signed in, so neither takes a trigger yet.
//
// A trigger on a tool people made is bound to the version its owner set it on (tool_version; migration 0022): after the
// owner saves a new version, the trigger does not run it but pauses and says so (stale). Turning it back on (PATCH
// enabled: true) is the owner saying yes to the version the tool has then.
// ═══════════════════════════════════════════════════════════════

const crypto = require('crypto');

const MAX_PER_OWNER = 20;
const RESULT_CHARS = 4000;
const LINK_PER_MINUTE = 30;
const ID_RE = /^mtt_[0-9A-HJKMNP-TV-Z]{26}$/;
const TOKEN_RE = /^mth_[A-Za-z0-9_-]{43}$/;
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

class TriggerError extends Error {
    constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

function newId(now = Date.now()) {
    let t = now, time = '';
    for (let i = 0; i < 10; i++) { time = B32[t % 32] + time; t = Math.floor(t / 32); }
    const bytes = crypto.randomBytes(16);
    let rand = '';
    for (let i = 0; i < 16; i++) rand += B32[bytes[i] % 32];
    return `mtt_${time}${rand}`;
}
const hashOf = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

/** The next time a schedule is due after `from` (ms): every hour at at_minute % 60, or every day at at_minute (UTC). */
function nextRun(everyMinutes, atMinute, from) {
    const d = new Date(from);
    if (everyMinutes === 60) {
        const at = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), atMinute % 60));
        return at.getTime() > from ? at.getTime() : at.getTime() + 3_600_000;
    }
    const at = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), Math.floor(atMinute / 60), atMinute % 60));
    return at.getTime() > from ? at.getTime() : at.getTime() + 86_400_000;
}

/** Words for a trigger, for people: "Every day at 09:00 UTC", "Every hour at :15", "A link …k3Zq". */
function describe(row) {
    if (row.kind === 'link') return `A link …${row.token_hint || ''}`;
    const hh = String(Math.floor(row.at_minute / 60)).padStart(2, '0');
    const mm = String(row.at_minute % 60).padStart(2, '0');
    return row.every_minutes === 60 ? `Every hour at :${mm}` : `Every day at ${hh}:${mm} UTC`;
}

/** Can this tool take a trigger? Words when it cannot. A code tool can once code tools run on machines (codeRuns). A
 *  catalogue tool (kind 'catalogue', its tools.tool@1 descriptor's facts) can when it has an API, needs no file and
 *  runs for anyone: a trigger runs it with no one's sign-in, as a chain's steps do. */
function refusal(tool, { codeRuns = false } = {}) {
    if (tool.kind === 'catalogue') {
        if (!tool.api) return 'This tool works only on its own page, so it cannot run on its own';
        if (tool.files && tool.files.min > 0) return 'This tool takes a file each time, so it runs when you give it one';
        if (tool.auth && tool.auth.anonymous === false) return 'This tool needs you signed in for each run, so it cannot run on its own yet';
        return null;
    }
    if (tool.kind === 'code' && !codeRuns) return 'A code tool runs in your browser for now, so it cannot run on its own yet';
    if (tool.kind === 'chain' && ((tool.chain && tool.chain.steps) || []).some((s) => /^mtl_/.test(String(s.tool)))) {
        return 'A chain that calls tools people made needs you there to run them; a trigger can run chains of catalogue tools';
    }
    return null;
}

function createTriggers({ db, now = () => Date.now(), baseUrl = 'https://openvibe.tools' }) {
    const present = (row, extra = {}) => ({
        id: row.id, tool: row.tool_id, kind: row.kind, says: describe(row),
        ...(row.kind === 'schedule' ? { every: row.every_minutes === 60 ? 'hour' : 'day', at: `${String(Math.floor(row.at_minute / 60)).padStart(2, '0')}:${String(row.at_minute % 60).padStart(2, '0')}` } : { hint: row.token_hint }),
        input: row.input || {}, enabled: row.enabled !== false, notify: row.notify === true,
        next_run_at: row.next_run_at ? new Date(row.next_run_at).toISOString() : null,
        last_run_at: row.last_run_at ? new Date(row.last_run_at).toISOString() : null,
        last_state: row.last_state || null, last_result: row.last_result || null, runs: Number(row.runs) || 0,
        tool_version: row.tool_version == null ? null : Number(row.tool_version),
        created_at: new Date(row.created_at).toISOString(), ...extra,
    });

    /** A new trigger on the owner's tool. A link's URL comes back here, once. */
    async function create(tool, owner, body = {}, { codeRuns = false } = {}) {
        const why = refusal(tool, { codeRuns });
        if (why) throw new TriggerError(422, 'tools.trigger.unsupported', why);
        const count = Number((await db.one('SELECT count(*)::int AS n FROM made_tool_triggers WHERE owner_subject = $1', [owner])).n);
        if (count >= MAX_PER_OWNER) throw new TriggerError(422, 'tools.trigger.limit', `You have ${MAX_PER_OWNER} triggers: delete one first`);
        const input = body.input && typeof body.input === 'object' && !Array.isArray(body.input) ? body.input : {};
        if (JSON.stringify(input).length > 20000) throw new TriggerError(422, 'tools.trigger.invalid', 'The fixed input is at most 20 KB');
        const id = newId(now());
        const at = new Date(now());
        const version = versionOf(tool);
        if (body.kind === 'link') {
            const token = `mth_${crypto.randomBytes(32).toString('base64url')}`;
            const row = await db.one(`INSERT INTO made_tool_triggers (id, tool_id, owner_subject, kind, token_hash, token_hint, input, tool_version, created_at, updated_at)
                VALUES ($1, $2, $3, 'link', $4, $5, $6::jsonb, $8, $7, $7) RETURNING *`, [id, tool.id, owner, hashOf(token), token.slice(-4), JSON.stringify(input), at, version]);
            return present(row, { url: `${baseUrl}/hooks/${token}` });
        }
        if (body.kind !== 'schedule') throw new TriggerError(422, 'tools.trigger.invalid', 'kind is link or schedule');
        const every = body.every === 'hour' ? 60 : body.every === 'day' ? 1440 : null;
        if (!every) throw new TriggerError(422, 'tools.trigger.invalid', 'every is hour or day');
        const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(body.at || '00:00'));
        if (!m) throw new TriggerError(422, 'tools.trigger.invalid', 'at is a time, HH:MM (UTC)');
        const atMinute = every === 60 ? Number(m[2]) : Number(m[1]) * 60 + Number(m[2]);
        const row = await db.one(`INSERT INTO made_tool_triggers (id, tool_id, owner_subject, kind, every_minutes, at_minute, input, notify, next_run_at, tool_version, created_at, updated_at)
            VALUES ($1, $2, $3, 'schedule', $4, $5, $6::jsonb, $7, $8, $10, $9, $9) RETURNING *`, [id, tool.id, owner, every, atMinute, JSON.stringify(input), body.notify !== false, new Date(nextRun(every, atMinute, now())), at, version]);
        return present(row);
    }

    async function list(toolId, owner) {
        return (await db.many('SELECT * FROM made_tool_triggers WHERE tool_id = $1 AND owner_subject = $2 ORDER BY created_at', [toolId, owner])).map((r) => present(r));
    }

    /** Every trigger the owner has, on any tool (GET /api/v1/me/triggers). */
    async function listOwner(owner) {
        return (await db.many('SELECT * FROM made_tool_triggers WHERE owner_subject = $1 ORDER BY created_at LIMIT $2', [owner, MAX_PER_OWNER * 2])).map((r) => present(r));
    }

    /** A made tool deleted: its triggers go with it (the table no longer cascades, since a trigger may name a catalogue
     *  tool; migration 0021). */
    async function removeForTool(toolId, owner) {
        return db.exec('DELETE FROM made_tool_triggers WHERE tool_id = $1 AND owner_subject = $2', [toolId, owner]);
    }

    /** { enabled?, notify? }: pause or resume, and whether a schedule tells its owner. `version` is the version the
     *  owner's tool has now: turning a trigger on binds it to that version (the owner said yes to it). */
    async function change(id, owner, patch = {}, { version = null } = {}) {
        if (!ID_RE.test(String(id || ''))) return null;
        const row = await db.maybe('SELECT * FROM made_tool_triggers WHERE id = $1 AND owner_subject = $2', [id, owner]);
        if (!row) return null;
        const enabled = patch.enabled === undefined ? row.enabled : !!patch.enabled;
        const notify = patch.notify === undefined ? row.notify : !!patch.notify;
        // A schedule turned back on counts from now: it never makes up the runs it missed.
        const next = row.kind === 'schedule' && enabled && !row.enabled ? new Date(nextRun(row.every_minutes, row.at_minute, now())) : row.next_run_at;
        const bound = patch.enabled === true && version != null ? version : row.tool_version;
        return present(await db.one('UPDATE made_tool_triggers SET enabled = $3, notify = $4, next_run_at = $5, updated_at = $6, tool_version = $7 WHERE id = $1 AND owner_subject = $2 RETURNING *', [id, owner, enabled, notify, next, new Date(now()), bound]));
    }

    /** The owner's tool changed since they set this trigger: it is paused and runs nothing until they turn it back on. */
    async function pauseStale(trig, version) {
        await db.exec('UPDATE made_tool_triggers SET enabled = false, updated_at = $3 WHERE id = $1 AND owner_subject = $2', [trig.id, trig.owner_subject, new Date(now())]);
        return { state: 'failed', error: { detail: staleWords(trig, version) } };
    }
    const setEnabled = (id, owner, enabled) => change(id, owner, { enabled });

    async function remove(id, owner) {
        if (!ID_RE.test(String(id || ''))) return false;
        return (await db.exec('DELETE FROM made_tool_triggers WHERE id = $1 AND owner_subject = $2', [id, owner])) > 0;
    }

    async function byToken(token) {
        if (!TOKEN_RE.test(String(token || ''))) return null;
        return db.maybe('SELECT * FROM made_tool_triggers WHERE token_hash = $1', [hashOf(token)]);
    }

    /**
     * Claims up to `limit` due schedules: each is moved to its next time with a check on the time it had, so two
     * processes never run one twice. A missed hour or day is not made up: the next time counts from now.
     */
    async function claimDue(limit = 5) {
        const t = now();
        const due = await db.many(`SELECT * FROM made_tool_triggers WHERE kind = 'schedule' AND enabled AND next_run_at <= $1 ORDER BY next_run_at LIMIT $2`, [new Date(t), limit]);
        const won = [];
        for (const row of due) {
            const n = await db.exec('UPDATE made_tool_triggers SET next_run_at = $3 WHERE id = $1 AND next_run_at = $2', [row.id, row.next_run_at, new Date(nextRun(row.every_minutes, row.at_minute, t))]);
            if (n > 0) won.push(row);
        }
        return won;
    }

    /** What a run answered, kept short, and one more run counted. */
    async function record(id, out) {
        let result = out.state === 'succeeded' ? out.result || null : { error: (out.error && (out.error.detail || out.error.title)) || 'The run failed' };
        let text = JSON.stringify(result);
        if (text && text.length > RESULT_CHARS) result = { text: `${text.slice(0, RESULT_CHARS)}…`, clipped: true };
        await db.exec('UPDATE made_tool_triggers SET last_run_at = $2, last_state = $3, last_result = $4::jsonb, runs = runs + 1 WHERE id = $1',
            [id, new Date(now()), out.state === 'succeeded' ? 'succeeded' : 'failed', result == null ? null : JSON.stringify(result)]);
    }

    // A link answers at most LINK_PER_MINUTE runs a minute (each costs its owner).
    const windows = new Map();
    function allowLink(id) {
        const t = now();
        for (const [k, w] of windows) if (w.until <= t) windows.delete(k);
        const w = windows.get(id) || { until: t + 60_000, n: 0 };
        if (w.n >= LINK_PER_MINUTE) return false;
        w.n++;
        windows.set(id, w);
        return true;
    }

    /** The scheduler: every `everyMs`, the due schedules run (run(row) → tools.run@1), `width` at a time (a slow model
     *  or a 90-second job never holds up the hour's other schedules); told(row, out) after each one whose owner wants to
     *  know. */
    function start({ run, told = null, everyMs = 30_000, width = 4, log = console } = {}) {
        let busy = false;
        const one = async (row) => {
            let out;
            try { out = await run(row); } catch (err) { out = { state: 'failed', error: { detail: (err && err.message) || 'The run failed' } }; }
            await record(row.id, out).catch(() => {});
            if (told && row.notify) await Promise.resolve(told(row, out)).catch(() => {});
        };
        const tick = async () => {
            if (busy) return;
            busy = true;
            try {
                const due = await claimDue(width * 3);
                let next = 0;
                await Promise.all(Array.from({ length: Math.min(width, due.length) }, async () => {
                    while (next < due.length) await one(due[next++]);
                }));
            } catch (err) {
                log.error(`[made-triggers] ${(err && err.message) || err}`);
            } finally { busy = false; }
        };
        const timer = setInterval(tick, everyMs);
        if (timer.unref) timer.unref();
        return { stop: () => clearInterval(timer), tick };
    }

    return { create, list, listOwner, removeForTool, change, setEnabled, remove, byToken, claimDue, record, allowLink, start, present, pauseStale };
}

/** The version a trigger binds to: a made tool's (its owner edits it), none for a catalogue tool. */
function versionOf(tool) {
    return tool && tool.kind !== 'catalogue' && Number.isInteger(tool.version) ? tool.version : null;
}

/** Did the owner's tool change since they set (or last turned on) this trigger? */
function isStale(trig, tool) {
    const version = versionOf(tool);
    return trig.tool_version != null && version != null && Number(trig.tool_version) !== version;
}

function staleWords(trig, version) {
    return `The tool changed since this trigger was set (version ${trig.tool_version}, now ${version}), so it is paused: turn it on to run the new version`;
}

module.exports = { createTriggers, nextRun, describe, refusal, TriggerError, hashOf, versionOf, isStale };
