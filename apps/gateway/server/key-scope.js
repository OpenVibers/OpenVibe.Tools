'use strict';
// What a person's token may do in Tools (one decision for /mcp and /api/v1/made-tools).
//   'full'  the person's own sign-in;
//   'write' a delegated key (Connect's /mcp/all) the person gave read and write;
//   'read'  a delegated key given reading only, or one whose scope is missing or unknown (the strict reading).
// A read key lists and looks; it never runs, makes, drafts, changes or deletes a tool, or touches a trigger.

function keyScope(claims) {
    if (!claims || typeof claims !== 'object') return 'read';
    const d = claims.delegated;
    if (d === undefined || d === null || d === false) return claims.typ === 'delegated' ? 'read' : 'full';
    return typeof d === 'object' && d.scope === 'write' ? 'write' : 'read';
}

const READ_ONLY_TEXT = 'This key may only read in OpenVibe Tools. The person can give it read and write on the Apps page (connect.openvibe.network).';

module.exports = { keyScope, READ_ONLY_TEXT };
