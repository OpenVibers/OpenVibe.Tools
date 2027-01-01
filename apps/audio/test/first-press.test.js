'use strict';
// Every audio tool does something at the first press (12-31 audit: distortion never worked, fade/speed/pitch answered
// their own defaults with an error, ringtone and fade failed on the 2 s sample with "ffmpeg exited with code 234",
// metadata failed on any tag with one space in it, and Merge's sample brought one file).
//   • every tool runs for real (ffmpeg as installed) with the defaults its page sends, on the page's own sample, and
//     the output is checked: the format by its bytes, its length, its size, not silent, not the input again;
//   • distortion adds the harmonics of a clipped sound, has no silence and is no louder than the source (+3 dB);
//   • times are held to the recording's length; a tool's own limits, every ffmpeg failure and any other error reach a
//     person as a sentence, never as ffmpeg's or the code's own text;
//   • the pages: the button is never disabled for want of a file, Merge's sample brings two recordings and its form
//     waits for two, metadata's form names the fields only the person can fill.
//   node apps/audio/test/first-press.test.js
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch {
    console.log('audio first press: skipped (no ffmpeg on this machine)');
    process.exit(0);
}
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-audio-first-'));
process.env.DATA_DIR = data;   // the tools' temp files go here
const quiet = console.log; console.log = (...a) => { if (!String(a[0]).startsWith('[FFmpeg]')) quiet(...a); };
const { SPECS } = require('../server/descriptors');
const { runTool } = require('../server/process');
const { FFMPEG_SAYS, plain, tmpFile } = require('../server/tools/ffmpeg-helper');
const { frameFor } = require('../server/frame');

const PUB = path.join(__dirname, '..', 'public');
const SAMPLE = path.join(PUB, 'sample.mp3'), SAMPLE2 = path.join(PUB, 'sample-2.mp3');
const seconds = (f) => parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());
/** Mean and peak (dB) of a file after an optional filter, from volumedetect. */
function level(f, filter) {
    const err = spawnSync('ffmpeg', ['-hide_banner', '-i', f, '-af', [filter, 'volumedetect'].filter(Boolean).join(','), '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    const at = (n) => parseFloat((err.match(new RegExp(`${n}: (-?[\\d.]+|-inf) dB`)) || [])[1]);
    return { mean: at('mean_volume'), max: at('max_volume') };
}
/** The sound itself, mono 8 kHz, so two files in different formats can be compared. */
const pcm = (f) => new Int16Array(new Uint8Array(execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { maxBuffer: 64 << 20 })).buffer);
/** How far two sounds are apart: the RMS of their difference over the RMS of the first (0 = the same). */
function apart(a, b) {
    let d = 0, s = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i++) { d += (a[i] - b[i]) ** 2; s += a[i] ** 2; }
    return Math.sqrt(d / Math.max(1, s)) + Math.abs(a.length - b.length) / a.length;
}
/** The format by its first bytes. */
function formatOf(buf) {
    const at = (s, o = 0) => buf.slice(o, o + s.length).toString('latin1') === s;
    if (at('RIFF') && at('WAVE', 8)) return 'wav';
    if (at('fLaC')) return 'flac';
    if (at('OggS')) return buf.includes(Buffer.from('OpusHead')) ? 'opus' : 'ogg';
    if (at('ftyp', 4)) return 'mp4';
    if (at('FORM') && at('AIFF', 8)) return 'aiff';
    if (buf[0] === 0x30 && buf[1] === 0x26 && buf[2] === 0xb2 && buf[3] === 0x75) return 'wma';
    if (buf[0] === 0x0b && buf[1] === 0x77) return 'ac3';
    if (buf[0] === 0x89 && at('PNG', 1)) return 'png';
    if (at('ID3') || (buf[0] === 0xff && (buf[1] & 0xe6) === 0xe2)) return 'mp3';
    if (buf[0] === 0xff && (buf[1] & 0xf6) === 0xf0) return 'aac';
    return 'unknown';
}
const BYTES = { mp3: 'mp3', wav: 'wav', flac: 'flac', ogg: 'ogg', opus: 'opus', m4a: 'mp4', m4r: 'mp4', aac: 'aac', wma: 'wma', aiff: 'aiff', ac3: 'ac3', png: 'png' };
// Expected length of each operation's output on the 12 s sample (the others keep it): [low, high] seconds.
const LENGTH = { trim: [9.9, 10.1], merge: [23.9, 24.2], speed: [9.5, 9.7], loop: [23.9, 24.2], silence: [10, 11.8], echo: [11.9, 13.5], reverb: [11.9, 13.5], voice: [10, 12.5] };
/** The input the page sends: the descriptor's defaults as a form sends them (strings), and the host's preset. */
const pageInput = (s) => ({ ...Object.fromEntries(Object.entries(s.input.properties).filter(([, v]) => v.default !== undefined).map(([k, v]) => [k, String(v.default)])), ...(s.job.preset || {}) });

(async () => {
    // ── The samples: 12 s of something worth hearing, in stereo, not silent ──
    for (const f of [SAMPLE, SAMPLE2]) {
        assert.ok(Math.abs(seconds(f) - 12) < 0.2, `${path.basename(f)} is 12 s (${seconds(f)})`);
        assert.ok(level(f).mean > -25, `${path.basename(f)} is worth hearing (${level(f).mean} dB)`);
    }
    const source = pcm(SAMPLE);

    // ── Every tool, with its page's defaults, on the sample ──
    for (const s of SPECS) {
        const op = s.job.operation;
        const input = pageInput(s);
        if (op === 'metadata') input.title = 'A sample song';   // only the person knows it: the page asks first
        const out = await runTool(op, op === 'merge' ? [SAMPLE, SAMPLE2] : SAMPLE, input);
        const buf = fs.readFileSync(out.outputPath);
        assert.strictEqual(formatOf(buf), BYTES[out.ext], `${s.id}: a ${out.ext} by its bytes (${buf.slice(0, 8).toString('hex')})`);
        assert.ok(buf.length > 2048, `${s.id}: not empty (${buf.length} bytes)`);
        assert.notStrictEqual(crypto.createHash('sha256').update(buf).digest('hex'), crypto.createHash('sha256').update(fs.readFileSync(SAMPLE)).digest('hex'), `${s.id}: not the input's bytes`);
        if (op === 'waveform') {
            assert.deepStrictEqual([buf.readUInt32BE(16), buf.readUInt32BE(20)], [1200, 200], 'waveform: the default 1200 × 200 picture');
        } else {
            const [lo, hi] = LENGTH[op] || [11.9, 12.3];   // an encoder pads the end: 12.234 s for AAC with the ffmpeg of 2026-12
            const len = seconds(out.outputPath);
            assert.ok(len >= lo && len <= hi, `${s.id}: ${len} s, between ${lo} and ${hi}`);
            assert.ok(level(out.outputPath).mean > -40, `${s.id}: not silent (${level(out.outputPath).mean} dB)`);
            // An effect changes the sound; a converter, the extractor and the tag editor keep it in another file.
            if (!['convert', 'extract', 'metadata'].includes(op)) {
                const d = apart(source, pcm(out.outputPath));
                assert.ok(d > 0.05, `${s.id}: the sound changed (${d.toFixed(3)})`);
            }
        }
        if (op === 'metadata') assert.strictEqual(out.metadata.title, 'A sample song', 'metadata: a title with spaces is written whole');
        fs.rmSync(out.outputPath, { force: true });
    }
    console.log(`audio first press: ${SPECS.length} tools made their output on the sample`);

    // ── The API's empty input gets the same useful defaults ──
    for (const op of ['fade', 'speed', 'pitch', 'trim', 'ringtone', 'distortion']) {
        const out = await runTool(op, SAMPLE, {});
        assert.ok(apart(source, pcm(out.outputPath)) > 0.05, `${op}: {} does the thing its name says`);
        fs.rmSync(out.outputPath, { force: true });
    }
    // fade: quieter at both ends than the source there.
    const faded = await runTool('fade', SAMPLE, {});
    for (const [name, ss] of [['start', '0'], ['end', '11.3']]) {
        const part = (f) => { const p = path.join(data, `${name}-${crypto.randomUUID()}.wav`); execFileSync('ffmpeg', ['-v', 'error', '-ss', ss, '-t', '0.6', '-i', f, p]); return level(p).mean; };
        assert.ok(part(faded.outputPath) < part(SAMPLE) - 6, `fade: the ${name} fades`);
    }
    // pitch: up, at the same length.
    const up = await runTool('pitch', SAMPLE, {});
    assert.ok(Math.abs(seconds(up.outputPath) - seconds(SAMPLE)) < 0.1, 'pitch: the length is kept');

    // ── Distortion, by numbers ──
    const sine = path.join(data, 'sine.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-af', 'volume=-6dB', sine]);
    const dist = await runTool('distortion', sine, {});
    const third = (f) => level(f, 'bandpass=f=1320:w=100,bandpass=f=1320:w=100').mean;
    assert.ok(third(dist.outputPath) > third(sine) + 30, `distortion: the clipped sine has a 3rd harmonic (${third(sine)} → ${third(dist.outputPath)} dB)`);
    assert.ok(level(dist.outputPath).mean <= level(sine).mean + 3, 'distortion: a sine comes back no louder than +3 dB');
    const gaps = spawnSync('ffmpeg', ['-hide_banner', '-i', dist.outputPath, '-af', 'silencedetect=n=-50dB:d=0.2', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    assert.ok(!gaps.includes('silence_start'), 'distortion: no silence');
    const song = await runTool('distortion', SAMPLE, { gain: '60' });
    assert.ok(level(song.outputPath).mean <= level(SAMPLE).mean + 3, `distortion: the sample, driven hard, is no louder than +3 dB (${level(SAMPLE).mean} → ${level(song.outputPath).mean})`);

    // ── Times are held to the recording ──
    const ring = await runTool('ringtone', SAMPLE, { start: '2', end: '99' });
    assert.ok(Math.abs(seconds(ring.outputPath) - 10) < 0.2, 'ringtone: an end past the recording stops at its end');
    const rest = await runTool('trim', SAMPLE, { start: '4' });
    assert.ok(Math.abs(seconds(rest.outputPath) - 8) < 0.2, 'trim: a start alone runs to the end');
    const long = await runTool('fade', SAMPLE, { fadeIn: '30', fadeOut: '30' });
    assert.ok(Math.abs(seconds(long.outputPath) - 12) < 0.2, 'fade: fades longer than the recording share it');

    // ── Sentences, never ffmpeg's text ──
    const said = async (op, input, re) => {
        const err = await runTool(op, SAMPLE, input).then(() => null, (e) => e);
        assert.ok(err, `${op} ${JSON.stringify(input)} refuses`);
        assert.ok(err.expose && err.status === 422 && /^tools\./.test(err.code), `${op}: a sentence the job passes on (${err.message})`);
        assert.ok(!/ffmpeg|ffprobe|exited|code \d|\/tmp|Error opening/i.test(err.message), `${op}: no ffmpeg text (${err.message})`);
        assert.match(err.message, re);
    };
    await said('speed', { speed: '1' }, /other than 1x/);
    await said('pitch', { semitones: '0' }, /semitones/);
    await said('fade', { fadeIn: '0', fadeOut: '0' }, /longer than 0/);
    await said('trim', { start: '40' }, /start is after the end of the recording, which is 12 s long/);
    await said('metadata', {}, /Type a title/);
    await said('trim', { format: 'xyz' }, new RegExp(FFMPEG_SAYS[1][1].replace(/\./g, '\\.')));   // ffmpeg cannot write .xyz
    // A tool's own refusals that used to pass on their raw text ("Unsupported output format: exe", "Unknown EQ preset: …").
    await said('convert', { format: 'exe' }, /^We cannot make that format\. Choose MP3, WAV, .* or WEBM\.$/);
    await said('equalizer', { preset: 'nope' }, /^Choose one of the presets: bass boost, treble boost, .*\.$/);
    await said('voice', { preset: 'nope' }, /^Choose one of the voices: chipmunk, deep, .*\.$/);
    // Any other error a tool meets (not ffmpeg's text, not a sentence) reaches the person as the table's last line.
    for (const raw of [new Error("ENOENT: no such file or directory, open '/var/tmp/x.wav'"), new TypeError("Cannot read properties of undefined (reading 'streams')"), new Error(''), null]) {
        const p = plain(raw);
        assert.ok(p.expose && p.status === 422 && p.code === 'tools.audio.failed', `plain(${raw && raw.message}) is a sentence the job passes on`);
        assert.strictEqual(p.message, FFMPEG_SAYS[FFMPEG_SAYS.length - 1][1], `plain(${raw && raw.message}): the table's last line`);
    }
    assert.throws(() => tmpFile('../x'), (e) => e.expose && e.status === 400 && e.code === 'tools.bad_format' && e.message === 'Choose an output format such as MP3, WAV or FLAC.', 'a format that is no short name: a sentence');
    console.log('audio first press: defaults, distortion, lengths and sentences ok');

    // ── The pages ──
    const merge = frameFor('merge.openvibe.tools');
    assert.match(merge, /data-min-files="2"/, 'merge: the form waits for two recordings');
    assert.match(merge, /data-ovk-sample="\/sample\.mp3 \/sample-2\.mp3">Two sample recordings</, 'merge: the sample brings two');
    assert.match(frameFor('metadata.openvibe.tools'), /data-ovk-needs="title,artist,album,genre,year,track,comment" data-ovk-needs-say="Type a title, an artist or another tag first\."/, 'metadata: the page knows what to ask');
    for (const s of SPECS) {
        const html = frameFor(`${s.id}.openvibe.tools`);
        assert.ok(!/id="process-btn"[^>]*disabled|disabled[^>]*id="process-btn"/.test(html), `${s.id}: the button is never disabled for want of a file`);
        if (s.id !== 'merge') assert.match(html, /data-min-files="1"/, `${s.id}: one file`);
    }
    const app = fs.readFileSync(path.join(PUB, 'js', 'app.js'), 'utf8');
    assert.ok(app.includes("'Choose a file first.'") && app.includes('openPicker()'), 'app.js: an empty press says so and opens the picker');
    fs.rmSync(data, { recursive: true, force: true });
    console.log('audio first press: ok');
})().catch((e) => { console.error(e); process.exit(1); });
