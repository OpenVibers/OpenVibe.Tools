'use strict';
// The tool sites' header says "Tools" once, touch screens included (12-16, Codex's UI notes #1411, #1438: "ToolsTools" at
// 1280 px). Each tool app hides the brand's last parts, and the shared navbar's touch rule (pointer: coarse,
// .name .b-tld { display: inline-flex }) showed the last word again where the hiding rule was less specific. Measured
// in Chrome with touch on docs.openvibe.tools: "ToolsTools" before, "Tools" with this rule.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const apps = path.join(__dirname, '..', '..');
const files = [];
for (const app of fs.readdirSync(apps)) {
    const dir = path.join(apps, app, 'public');
    const walk = (d) => { if (!fs.existsSync(d)) return; for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) { if (f !== 'node_modules') walk(p); } else if (/\.(css|html)$/.test(f)) files.push(p); } };
    walk(dir);
}
let hiding = 0;
for (const f of files) {
    const s = fs.readFileSync(f, 'utf8');
    if (!/openvibe-navbar-brand[^{]*\.b-tld[^{]*\{\s*display:\s*none/.test(s)) continue;
    hiding++;
    assert.ok(/openvibe-navbar-brand\.has-sub \.name \.b-tld \{ display: none; \}/.test(s), `${path.relative(apps, f)}: as specific as the navbar's touch rule`);
    assert.ok(!/openvibe-navbar-brand \.b-tld \{ display: none; \}/.test(s), `${path.relative(apps, f)}: no weaker rule left`);
}
assert.ok(hiding >= 8, `the tool apps that hide the brand's last parts (${hiding})`);
console.log(`tool-brand-one-word: ${hiding} tool pages say Tools once, touch screens included`);
