'use strict';
/**
 * The guard's own problem+json (used when an app has no openvibe-contracts) carries the standard HTTP
 * title for every status: Conflict, Internal Server Error and Bad Gateway as openvibe-contracts names
 * them, any other status its HTTP reason phrase, never the bare "Error". The request and trace ids,
 * the legacy { error } field and the extra fields stay.
 */
const assert = require('assert');
const { sendProblem } = require('../guard');

function fakeRes() {
    const headers = {};
    return { statusCode: 200, headers, body: null, setHeader(k, v) { headers[k.toLowerCase()] = v; }, end(b) { this.body = JSON.parse(b); } };
}

function send(status, { req = {}, detail, extra } = {}) {
    const res = fakeRes();
    sendProblem(req, res, status, 'tools.test', detail, extra, null);
    return res;
}

const expected = {
    400: 'Bad Request', 403: 'Forbidden', 409: 'Conflict', 413: 'Payload Too Large', 422: 'Unprocessable Content',
    429: 'Too Many Requests', 500: 'Internal Server Error', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout',
    // not listed by the guard: the standard reason phrase
    405: 'Method Not Allowed', 507: 'Insufficient Storage',
};
for (const [status, title] of Object.entries(expected)) {
    const res = send(Number(status));
    assert.strictEqual(res.statusCode, Number(status));
    assert.strictEqual(res.body.title, title, `${status} is titled ${title}`);
    assert.strictEqual(res.body.error, title, `${status}: with no detail the legacy error field is the title`);
    assert.strictEqual(res.headers['content-type'], 'application/problem+json');
}

assert.strictEqual(send(599).body.title, 'Error', 'a status without a standard phrase still has a title');

const res = send(409, { req: { ov: { requestId: 'req_1', traceId: 'trace_1' } }, detail: 'That key was used for another request.', extra: { scope: 'job' } });
assert.deepStrictEqual(res.body, {
    type: 'https://openvibe.network/problems/tools.test', title: 'Conflict', status: 409, code: 'tools.test',
    detail: 'That key was used for another request.', request_id: 'req_1', trace_id: 'trace_1',
    error: 'That key was used for another request.', scope: 'job',
});

console.log('guard problem titles: standard titles without contracts (409, 500, 502 and the rest), reason phrases for the others, ids and details kept: all checks passed');
