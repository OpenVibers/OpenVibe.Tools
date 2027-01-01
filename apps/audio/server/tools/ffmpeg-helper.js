'use strict';

// ═══════════════════════════════════════════════════════════════
// Audio.OpenVibe — FFmpeg Helper
// Shared utility for running ffmpeg commands via fluent-ffmpeg.
// All tools use this as the processing backbone.
// ═══════════════════════════════════════════════════════════════

const ffmpeg = require('fluent-ffmpeg');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const config = require('../config');

const tmpDir = path.resolve(config.dataDir, 'tmp');
if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

/** An output format that is not a short name: refused in a sentence the job passes on. */
function badFormat() {
    return Object.assign(new Error('Choose an output format such as MP3, WAV or FLAC.'), { status: 400, code: 'tools.bad_format', expose: true });
}

/**
 * Generate a temp file path with the given extension. The extension often comes from a request (an output `format`),
 * so only a short alphanumeric one is accepted: anything with a path separator, a dot or `..` would write outside
 * tmpDir. The resolved path is checked to stay inside tmpDir as well.
 */
function tmpFile(ext) {
    const e = String(ext == null ? '' : ext).toLowerCase();
    if (!/^[a-z0-9]{1,8}$/.test(e)) throw badFormat();
    const file = path.join(tmpDir, `${crypto.randomBytes(16).toString('hex')}.${e}`);
    if (path.dirname(file) !== tmpDir) throw badFormat();
    return file;
}

/**
 * Probe an audio/video file for metadata.
 * @param {string} filePath
 * @returns {Promise<object>} ffprobe data
 */
function probe(filePath) {
    return new Promise((resolve, reject) => {
        ffmpeg.ffprobe(filePath, (err, data) => {
            if (err) return reject(err);
            resolve(data);
        });
    });
}

/**
 * Get the audio stream info from probed data.
 */
function getAudioStream(probeData) {
    return probeData.streams?.find(s => s.codec_type === 'audio') || null;
}

/**
 * Get duration in seconds from probed data.
 */
function getDuration(probeData) {
    if (probeData.format?.duration) return parseFloat(probeData.format.duration);
    const audio = getAudioStream(probeData);
    if (audio?.duration) return parseFloat(audio.duration);
    return 0;
}

/**
 * Run an ffmpeg command and return a promise.
 * @param {function} buildCmd - fn(ffmpeg) → configured ffmpeg command
 * @returns {Promise<string>} output file path
 */
function runFfmpeg(buildCmd) {
    return new Promise((resolve, reject) => {
        const cmd = buildCmd(ffmpeg);
        let outputPath = null;

        cmd.on('start', (cmdLine) => {
            console.log('[FFmpeg] ' + cmdLine);
        });

        cmd.on('error', (err) => {
            // Clean up output on error
            if (outputPath) try { fs.unlinkSync(outputPath); } catch { /* ok */ }
            reject(new Error(err.message || 'FFmpeg processing failed'));
        });

        cmd.on('end', () => {
            resolve(outputPath);
        });

        // Extract output path from the command's _outputs
        // fluent-ffmpeg sets this when .save() or .output() is called
        const origSave = cmd.save.bind(cmd);
        cmd.save = (outPath) => {
            outputPath = outPath;
            return origSave(outPath);
        };

        // If already has output set, extract it
        if (cmd._outputs && cmd._outputs.length > 0) {
            outputPath = cmd._outputs[0].target;
        }
    });
}

/**
 * The mean and peak level of a file (dB) after the given filters, from ffmpeg's volumedetect: nothing is written.
 * Only the first `seconds` are read, so a long recording costs no more than a short one.
 */
function levels(filePath, filters = [], seconds = 120) {
    return new Promise((resolve, reject) => {
        ffmpeg(filePath).setDuration(seconds).audioFilters([...filters, 'volumedetect']).format('null').output('-')
            .on('error', reject)
            .on('end', (stdout, stderr) => {
                const at = (name) => { const m = String(stderr || '').match(new RegExp(`${name}:\\s*(-?[\\d.]+|-inf) dB`)); return m ? (m[1] === '-inf' ? -Infinity : parseFloat(m[1])) : null; };
                resolve({ mean: at('mean_volume'), max: at('max_volume') });
            })
            .run();
    });
}

/**
 * Clean up temporary files (best-effort).
 */
function cleanTmp(...paths) {
    for (const p of paths) {
        if (p) try { fs.unlinkSync(p); } catch { /* ok */ }
    }
}

// Format → MIME mapping
const FORMAT_MIME = {
    mp3:  'audio/mpeg',
    wav:  'audio/wav',
    flac: 'audio/flac',
    ogg:  'audio/ogg',
    m4a:  'audio/mp4',
    aac:  'audio/aac',
    opus: 'audio/opus',
    wma:  'audio/x-ms-wma',
    aiff: 'audio/aiff',
    ac3:  'audio/ac3',
    webm: 'audio/webm',
    amr:  'audio/amr',
    png:  'image/png',  // for waveform
};

/**
 * Get MIME type for an audio format.
 */
function getMime(format) {
    return FORMAT_MIME[format] || 'application/octet-stream';
}

/** A number option: the default only when the option is missing or not a number (0 stays 0). */
function num(value, dflt) {
    const n = parseFloat(value);
    return Number.isFinite(n) ? n : dflt;
}

/** A tool's own mistake or limit, in a sentence a person reads as it is (the job passes it on unchanged). */
function say(message, code = 'tools.audio.options') {
    return Object.assign(new Error(message), { status: 422, code, expose: true });
}

/**
 * A start and an end (seconds) held to the recording: the end is at most its length, the start before the end.
 * @returns {{start: number, end: number}}
 */
function span(start, end, total) {
    const s = Math.max(0, start || 0);
    const e = total > 0 ? Math.min(end, total) : end;
    if (total > 0 && s >= total) throw say(`The start is after the end of the recording, which is ${Math.round(total * 10) / 10} s long.`);
    if (!(e > s)) throw say('The end must come after the start.');
    return { start: s, end: e };
}

/**
 * The one table of what a person reads when ffmpeg fails: its own text (command lines, codes, paths) never
 * reaches them. The first line whose pattern matches ffmpeg's message wins; the last line catches the rest.
 */
const FFMPEG_SAYS = [
    [/Invalid data found|could not find codec parameters|moov atom not found|does not contain any stream|Output file #0 does not contain/i, 'This file has no sound we can read. Try an MP3, WAV or another common recording.', 'tools.audio.unreadable'],
    [/Unable to (choose|find a suitable) an? output format|Unknown encoder|Requested output format|Error (initializing the muxer|opening output)/i, 'We cannot make that format from this recording. Choose another output format.', 'tools.audio.format'],
    [/No such filter|Filter not found/i, 'This effect is not working on our server right now. Try another tool meanwhile.', 'tools.audio.effect'],
    [/Cannot allocate memory|Killed|SIGKILL|out of memory/i, 'This recording needs more memory than we can give one file. Try a shorter one.', 'tools.audio.memory'],
    [/./, 'We could not change this recording. Try another file or other settings.', 'tools.audio.failed'],
];

/**
 * An error from a tool, as the person reads it: a sentence the tool chose (expose), or else the table's line. Any
 * other error (ffmpeg's, a file system's, a message a tool did not write for a person) gets the table's line too:
 * its own text never reaches the person, the caller logs it.
 */
function plain(err) {
    if (err && err.expose) return err;
    const text = String((err && err.message) || '');
    const [, sentence, code] = FFMPEG_SAYS.find(([re]) => re.test(text)) || FFMPEG_SAYS[FFMPEG_SAYS.length - 1];
    return Object.assign(new Error(sentence), { status: 422, code, expose: true, cause: err });
}

module.exports = { tmpFile, probe, getAudioStream, getDuration, runFfmpeg, cleanTmp, getMime, tmpDir, levels, num, say, span, plain, FFMPEG_SAYS };
