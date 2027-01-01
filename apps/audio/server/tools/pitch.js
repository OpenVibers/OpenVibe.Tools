'use strict';

// ═══════════════════════════════════════════════════════════════
// Audio.OpenVibe — Pitch Shift Tool
// Changes pitch without changing speed using FFmpeg rubberband/asetrate.
// ═══════════════════════════════════════════════════════════════

const ffmpeg = require('fluent-ffmpeg');
const path = require('path');
const { tmpFile, probe, getDuration, getMime, num, say } = require('./ffmpeg-helper');

/**
 * Shift audio pitch by semitones.
 * @param {string} inputPath
 * @param {Object} options
 * @param {number} options.semitones - Pitch shift in semitones (-24 to +24, default +2)
 * @param {string} [options.format] - Output format
 * @returns {Promise<{ outputPath, mime, ext, duration }>}
 */
async function pitch(inputPath, options = {}) {
    const semitones = Math.max(-24, Math.min(24, num(options.semitones, 2)));
    if (semitones === 0) throw say('Choose how many semitones up or down: 0 is the recording as it is.');

    const ext = options.format || path.extname(inputPath).slice(1) || 'mp3';
    const outputPath = tmpFile(ext);

    // asetrate shifts the pitch and the speed together; atempo (0.5 to 100 per filter) puts the speed back.
    const ratio = Math.pow(2, semitones / 12);
    const inputInfo = await probe(inputPath);
    const audioStream = inputInfo.streams?.find(s => s.codec_type === 'audio');
    const sampleRate = audioStream?.sample_rate || 44100;
    const newRate = Math.round(sampleRate * ratio);

    await new Promise((resolve, reject) => {
        ffmpeg(inputPath)
            .audioFilters([
                `asetrate=${newRate}`,
                `aresample=${sampleRate}`,
                ...(1 / ratio < 0.5 ? [Math.sqrt(1 / ratio), Math.sqrt(1 / ratio)] : [1 / ratio]).map(t => `atempo=${t.toFixed(5)}`),
            ])
            .on('error', reject)
            .on('end', resolve)
            .save(outputPath);
    });

    let duration = 0;
    try {
        const info = await probe(outputPath);
        duration = getDuration(info);
    } catch { /* ok */ }

    return { outputPath, mime: getMime(ext), ext, duration };
}

module.exports = pitch;
