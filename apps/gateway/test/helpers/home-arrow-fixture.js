'use strict';
const express = require('express');
const path = require('path');
const serve = require('openvibe-shared/serve');
const { pageIndex } = require('../../server/pages/site');
async function start({ top = [], page = () => pageIndex(top) } = {}) {   // page: another page's html, served at / the same way
    const app = express();
    app.use('/shared', serve.handler());
    app.use(express.static(path.join(__dirname, '../../public')));
    app.get('/', (req, res) => res.type('html').send(page().replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,
        tag => /src="[^"]*theme-loader/.test(tag) ? tag : '')));
    const server = await new Promise(resolve => {
        const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    return { url: 'http://127.0.0.1:' + server.address().port + '/', close: () => new Promise(resolve => server.close(resolve)) };
}
module.exports = { start };
