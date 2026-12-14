'use strict';
// An empty box counts nothing (12-13, Codex's UI note #836: Text Counter read 1m to read and 1m to speak, and 1 line,
// with no words). No words: 0 minutes (the page shows a dash) and 0 lines; any words: a minute at least, as before.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const T = require('../public/js/text-engine');

const empty = T.analyze('');
assert.strictEqual(empty.words, 0);
assert.strictEqual(empty.readingTimeMinutes, 0, 'no words, no reading time');
assert.strictEqual(empty.speakingTimeMinutes, 0, 'no words, no speaking time');
assert.strictEqual(empty.lines, 0, 'an empty box has no lines');
const one = T.analyze('hello there');
assert.strictEqual(one.readingTimeMinutes, 1, 'a few words: a minute');
assert.strictEqual(one.speakingTimeMinutes, 1);
assert.strictEqual(one.lines, 1);
assert.strictEqual(T.analyze('a\nb').lines, 2);
const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'count.html'), 'utf8');
assert.ok(page.includes("value: data.readingTimeMinutes ? data.readingTimeMinutes + 'm' : '–'"), 'the page shows a dash when there is no time');
console.log('count-empty: an empty box counts no time and no lines: passed');
