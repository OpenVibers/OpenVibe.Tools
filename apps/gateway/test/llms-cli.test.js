'use strict';
// Agent discovery and the command line for OpenVibe.Tools: /.well-known/mcp.json names Tools' own MCP server
// and the network server, /llms.txt carries one Command line block with real curl + jq recipes and the agent
// links, and /llms-full.txt keeps the recipes first. The recipes run against the real routes over a loopback app.
const assert = require('assert');
const { execFile } = require('child_process');
const express = require('express');
const site = require('../server/pages/site');
const descriptor = require('../server/agent-descriptor');
const { createAgentPages } = require('../server/pages/agent-pages');
const { createToolsApi } = require('../../_shared/tools/http');
const descriptors = require('../server/registry/descriptors');

const SITE = site.SITE;
const run = (command, base) => new Promise((resolve, reject) => {
    execFile('bash', ['-c', command.replaceAll(SITE, base)], { encoding: 'utf8', timeout: 15000 }, (err, stdout, stderr) => {
        if (err) reject(new Error(`${err.message}: ${stderr || ''}`)); else resolve(stdout);
    });
});

(async () => {
    const app = express();
    app.use(createToolsApi({ snapshot: descriptors.snapshot }));
    app.use(site.createSiteRouter());
    require('openvibe-shared/agent-layer').mount(app, {
        descriptor,
        render: createAgentPages().renderPublicPage,
    });
    const srv = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => srv.once('listening', resolve));
    const base = `http://127.0.0.1:${srv.address().port}`;
    try {
        // The agent card and MCP discovery name Tools' own server and the network server.
        const agent = await fetch(`${base}/.well-known/agent.json`);
        assert.strictEqual(agent.status, 200);
        const manifest = await agent.json();
        assert.strictEqual(manifest.id, 'tools');
        assert.deepStrictEqual(manifest.mcp, { transport: 'streamable-http', url: `${SITE}/mcp` });
        for (const path of ['/.well-known/mcp.json', '/.well-known/mcp']) {
            const card = await fetch(`${base}${path}`);
            assert.strictEqual(card.status, 200, path);
            assert.match(card.headers.get('content-type') || '', /^application\/json/);
            assert.strictEqual(card.headers.get('cache-control'), 'public, max-age=3600');
            const body = await card.json();
            assert.strictEqual(body.site, 'openvibe.tools');
            assert.ok(body.servers.some((s) => s.url === `${SITE}/mcp` && s.transport === 'streamable-http'), 'Tools own MCP server');
            assert.ok(body.servers.some((s) => s.url === 'https://openvibe.services/mcp' && s.transport === 'streamable-http'), 'network MCP server');
            assert.strictEqual(body.agentCard, `${SITE}/.well-known/agent.json`);
            assert.strictEqual(body.llms, `${SITE}/llms.txt`);
            assert.strictEqual(body.network_map, 'https://openvibe.network/llms.txt');
        }

        const index = await (await fetch(`${base}/llms.txt`)).text();
        const recipes = [...index.matchAll(/^curl -fsS .*$/gm)].map((m) => m[0]);
        assert.strictEqual(recipes.length, 3, 'three documented curl recipes');
        assert.ok(recipes[0].includes(`"${SITE}/api/v1/tools?q=pdf" | jq -r '.tools[].id'`), 'tools list recipe');
        assert.ok(recipes[1].includes(`"${SITE}/api/v1/openapi.json" | jq '.paths | keys | length'`), 'OpenAPI recipe');
        assert.ok(recipes[2].includes(`-H "Accept: text/markdown" "${SITE}/" | head -20`), 'home Markdown recipe');

        // Run every recipe against the real fixture routes; selectors match the live JSON.
        const toolsRes = await fetch(`${base}/api/v1/tools?q=pdf`);
        assert.strictEqual(toolsRes.status, 200);
        const tools = await toolsRes.json();
        assert.ok(tools.tools.length > 0, 'the pdf query returns tools');
        assert.strictEqual((await run(recipes[0], base)).trim(), tools.tools.map((t) => t.id).join('\n'), 'tools selector matches');

        const openRes = await fetch(`${base}/api/v1/openapi.json`);
        assert.strictEqual(openRes.status, 200);
        const open = await openRes.json();
        const pathCount = Object.keys(open.paths || {}).length;
        assert.ok(pathCount > 0);
        assert.strictEqual((await run(recipes[1], base)).trim(), String(pathCount), 'OpenAPI selector matches');

        const md = await fetch(`${base}/`, { headers: { accept: 'text/markdown' } });
        assert.strictEqual(md.status, 200);
        assert.match(md.headers.get('content-type') || '', /^text\/markdown/);
        const mdText = await md.text();
        assert.ok(mdText.includes('OpenVibe.Tools'), 'home Markdown twin answers');
        const mdHead = await run(recipes[2], base);
        assert.ok(mdHead.trim().length > 0 && mdText.startsWith(mdHead.trimEnd()), 'Markdown recipe prints the first lines of the twin');

        // One Command line block, agent links, For AI agents section, Optional last.
        assert.strictEqual((index.match(/## Command line/g) || []).length, 1, 'one Command line section');
        assert.ok(index.includes(`${SITE}/.well-known/agent.json`), 'agent manifest linked');
        assert.ok(index.includes(`${SITE}/.well-known/mcp.json`), 'MCP card linked');
        assert.ok(index.includes(`${SITE}/api/v1/openapi.json`), 'OpenAPI linked');
        assert.ok(index.includes('https://openvibe.network/agents'), 'network front door linked');
        assert.ok(index.includes('## For AI agents'), 'For AI agents section present');
        assert.ok(index.includes('```\n\n## Optional\n'), 'Command line ends before Optional');
        assert.ok(index.includes('\n## Optional\n') && index.lastIndexOf('\n## ') === index.indexOf('\n## Optional\n'), 'Optional remains last');
        assert.ok(!index.includes('Disallow') && !index.includes('/auth/'), 'no private paths');

        const full = await (await fetch(`${base}/llms-full.txt`)).text();
        assert.ok(Buffer.byteLength(full, 'utf8') <= 512 * 1024, 'within maxBytes');
        assert.strictEqual((full.match(/## Command line/g) || []).length, 1, 'one Command line section in full text');
        assert.ok(full.indexOf('## Command line') < full.indexOf('## This site'), 'recipes come before page content');
        assert.ok(full.includes(recipes[0]) && full.includes(recipes[1]) && full.includes(recipes[2]), 'full text carries recipes');

        // The visible footer exposes the same agent links on every page, before and after hydration.
        const home = await (await fetch(`${base}/`)).text();
        const footer = home.split('<footer id="ov-footer"')[1] || '';
        for (const href of ['/.well-known/agent.json', '/.well-known/mcp.json', 'https://openvibe.network/agents']) {
            assert.ok(footer.includes(`href="${href}"`), `rendered footer links ${href}`);
        }
        assert.ok(footer.includes('For AI agents &amp; developers') || footer.includes('For AI agents & developers'), 'visible agent column heading');
        const siteJs = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'js', 'site.js'), 'utf8');
        for (const href of ['/.well-known/agent.json', '/.well-known/mcp.json', 'https://openvibe.network/agents']) {
            assert.ok(siteJs.includes(`url: '${href}'`), `footer hydration keeps ${href}`);
        }
        console.log('llms-cli: MCP card, agent links, footer, recipes executed and llms-full ordering passed');
    } finally {
        await new Promise((resolve) => srv.close(resolve));
    }
})().catch((err) => { console.error(err.stack || err); process.exit(1); });
