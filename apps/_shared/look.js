'use strict';
// The look before the first paint, on every html page a Tools app sends (the owner, 12-25: "the page flashes").
// The pages load theme-loader.js deferred, behind a small inline script that knew only a theme the visitor picked
// (localStorage ov_theme): a visitor on the default look got the stylesheet's blue, then the loader's teal.
// openvibe-shared/look-boot paints what theme-loader.js last painted on this site (ov_paint), whichever look it was.
//
//   const lookBoot = require('openvibe-shared/look-boot');           // the app's own pin
//   res.send(lookFirst(html, lookBoot));
//
// lookFirst() drops the old ov_theme script and puts look-boot first in <head> (after a leading <meta charset>), once.
// The app passes its own look-boot: this package has no dependencies.

const OLD = /(?:<!-- Critical theme bootstrap \(ov-theme-boot\)[\s\S]*?-->\s*)?<script>\s*\(function\(\)\{try\{var raw=localStorage\.getItem\('ov_theme'\)[\s\S]*?<\/script>[ \t]*\r?\n?/g;
const HEAD = /<head(?:\s[^>]*)?>(?:\s*<meta charset=[^>]*>)?/i;

/** The page with look-boot first in its <head> in place of the old ov_theme script; not a page: as it came. */
function lookFirst(html, lookBoot) {
    if (typeof html !== 'string' || !HEAD.test(html)) return html;
    const out = html.replace(OLD, '');
    if (out.includes(lookBoot.BOOT)) return out;
    return out.replace(HEAD, (m) => m + lookBoot.tag());
}

module.exports = { lookFirst };
