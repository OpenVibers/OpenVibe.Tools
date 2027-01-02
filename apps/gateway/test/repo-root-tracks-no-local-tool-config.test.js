'use strict';
// The repository root must not track the local tool configs a contributor's own setup writes there. A tracked
// `.claude` or `.gemini` file stops any checkout that has a local `.claude/` or `.gemini/` folder from pulling or
// merging, and an empty `.mcp.json`, `.envrc` or `.pre-commit-config.yaml` is a broken config for the tools that
// read it. They came in once, empty, with an unrelated change (OpenVibe.Tools#761).
const assert = require('assert');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..', '..');
const LOCAL = ['.claude', '.gemini', '.envrc', '.mcp.json', '.pre-commit-config.yaml'];
const r = spawnSync('git', ['ls-files', '-z', '--', ...LOCAL], { cwd: ROOT, encoding: 'utf8' });
if (r.error || r.status !== 0) {
    console.log('repo-root-tracks-no-local-tool-config: skipped (no git checkout here)');
} else {
    // Exact paths only: a `.claude` file blocks the folder, while a file inside a tracked folder would be a choice of its own.
    const tracked = r.stdout.split('\0').filter(p => LOCAL.includes(p));
    assert.deepStrictEqual(tracked, [], `the root tracks none of the local tool configs (tracked: ${tracked.join(', ')})`);
    console.log('repo-root-tracks-no-local-tool-config: none of ' + LOCAL.join(', ') + ' is tracked');
}
