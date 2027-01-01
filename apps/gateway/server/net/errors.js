'use strict';

// ═══════════════════════════════════════════════════════════════
// Net.OpenVibe — the one table that turns what went wrong into words (12-31: fifteen places passed
// err.message on, so a person read "This operation was aborted" or ECONNREFUSED).
// Every kind says who did not answer and what to do, with a stable code for the API (tools.net.*, the
// run API keeps only tools.* codes) and its status. Nothing from an error's own message reaches a
// person or a caller.
// ═══════════════════════════════════════════════════════════════

const KINDS = {
    timeout: { code: 'tools.net.upstream_timeout', status: 504, say: (who) => `${who} did not answer in time. Try again in a moment.` },
    rate_limited: { code: 'tools.net.upstream_busy', status: 503, say: (who) => `${who} is busy and asked us to slow down. Try again in a minute.` },
    upstream_error: { code: 'tools.net.upstream_error', status: 502, say: (who) => `${who} had a problem of its own and could not answer. Try again in a moment.` },
    bad_answer: { code: 'tools.net.bad_answer', status: 502, say: (who) => `${who} sent an answer that could not be read. Try again in a moment.` },
    no_such_name: { code: 'tools.net.no_such_name', status: 404, say: (who) => `${who} does not exist in DNS. Check the spelling.` },
    refused: { code: 'tools.net.refused', status: 502, say: (who) => `${who} refused the connection. It may be down, or closed on that port.` },
    unreachable: { code: 'tools.net.unreachable', status: 502, say: (who) => `${who} could not be reached from here. Check the address, or try again later.` },
    reset: { code: 'tools.net.connection_reset', status: 502, say: (who) => `${who} cut the connection off. Try again in a moment.` },
    tls: { code: 'tools.net.tls_failed', status: 502, say: (who) => `${who} did not offer a certificate we could check, so no safe connection was made.` },
    trace_failed: { code: 'trace_failed', status: 502, say: () => 'The trace could not run from this server. Try again in a moment.' },
    trace_unavailable: { code: 'trace_unavailable', status: 502, say: () => 'Tracing is not set up on this server yet.' },
    failed: { code: 'tools.net.failed', status: 502, say: (who) => `Something went wrong while asking ${lower(who)}. Try again in a moment.` },
};

const lower = (who) => (/^The /.test(who) ? `t${who.slice(1)}` : who);

const TIMEOUT = new Set(['ETIMEDOUT', 'ETIMEOUT', 'ESOCKETTIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'ABORT_ERR', 'trace_timeout']);
const NO_NAME = new Set(['ENOTFOUND', 'ENODATA', 'EAI_NONAME', 'NXDOMAIN', 'ENONAME']);
const RESET = new Set(['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'UND_ERR_SOCKET', 'UND_ERR_CLOSED']);
const UNREACHABLE = new Set(['EHOSTUNREACH', 'ENETUNREACH', 'EHOSTDOWN', 'ENETDOWN', 'EAI_AGAIN', 'ESERVFAIL']);

/** What kind of failure `err` is (a key of KINDS). */
function kindOf(err) {
    if (!err) return 'failed';
    if (err.netKind && KINDS[err.netKind]) return err.netKind;
    const codes = [err.code, err.cause && err.cause.code, err.cause && err.cause.cause && err.cause.cause.code].filter(Boolean).map(String);
    const has = (set) => codes.some((c) => set.has(c));
    if (err.name === 'AbortError' || err.name === 'TimeoutError' || has(TIMEOUT) || /^(timeout|connection timed out)$/i.test(String(err.message))) return 'timeout';
    if (err.upstreamStatus === 429) return 'rate_limited';
    if (err.upstreamStatus >= 500) return 'upstream_error';
    if (err instanceof SyntaxError) return 'bad_answer';
    if (codes.includes('trace_failed')) return 'trace_failed';
    if (codes.includes('trace_unavailable')) return 'trace_unavailable';
    if (has(NO_NAME)) return 'no_such_name';
    if (codes.includes('ECONNREFUSED')) return 'refused';
    if (has(UNREACHABLE)) return 'unreachable';
    if (has(RESET)) return 'reset';
    if (codes.some((c) => /CERT|SSL|TLS|SELF_SIGNED|DEPTH_ZERO|ERR_SSL/i.test(c))) return 'tls';
    return 'failed';
}

/**
 * err + who was asked ("ARIN, which keeps this address,", "example.com", "The location service") →
 * { kind, code, status, message }. `who` starts with a capital: it opens the sentence.
 */
function netError(err, who = 'The service we asked') {
    const kind = kindOf(err);
    const k = KINDS[kind];
    return { kind, code: k.code, status: k.status, message: k.say(who) };
}

/** An error for a failed upstream answer: 429 and 5xx keep their status for the table. */
function upstreamError(status) {
    return Object.assign(new Error(`upstream HTTP ${status}`), { upstreamStatus: status });
}

/** The answer is not what the service should send (not JSON, not an object). */
function badAnswer() {
    return Object.assign(new Error('unreadable answer'), { netKind: 'bad_answer' });
}

/** Every sentence of the table for `who` (tests check an error says one of these). */
function sentences(who) {
    return Object.values(KINDS).map((k) => k.say(who));
}

module.exports = { netError, kindOf, upstreamError, badAnswer, sentences, KINDS };
