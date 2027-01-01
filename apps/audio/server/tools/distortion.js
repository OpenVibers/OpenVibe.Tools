'use strict';

// ═══════════════════════════════════════════════════════════════
// Audio.OpenVibe — Distortion Tool
// ═══════════════════════════════════════════════════════════════

const ffmpeg = require('fluent-ffmpeg');
const path = require('path');
const { tmpFile, probe, getDuration, getMime, levels } = require('./ffmpeg-helper');

/**
 * Apply distortion: the recording is driven past full scale and soft-clipped (the clipped peaks are the harmonics
 * a distorted guitar has), then set back to the source's own loudness, so it sounds rougher, not louder.
 * ffmpeg has no `overdrive` (that is SoX): this is volume + asoftclip + a level at the end.
 * @param {string} inputPath
 * @param {Object} options
 * @param {number} [options.gain] - Drive (1-100, default 20): the peaks go gain/2 dB past full scale
 * @param {string} [options.format]
 */
async function distortion(inputPath, options = {}) {
    const gain = Math.max(1, Math.min(100, parseInt(options.gain, 10) || 20));

    const ext = options.format || path.extname(inputPath).slice(1) || 'mp3';
    const outputPath = tmpFile(ext);

    const source = await levels(inputPath);
    const peak = Number.isFinite(source.max) ? source.max : 0;
    const drive = [`volume=${(gain / 2 - peak).toFixed(2)}dB`, 'asoftclip=type=tanh'];
    const driven = await levels(inputPath, drive);
    // Back to the source's mean level, never above what the clipper made (which tops out at full scale).
    const level = Number.isFinite(source.mean) && Number.isFinite(driven.mean) ? Math.min(0, source.mean - driven.mean) : -6;

    await new Promise((resolve, reject) => {
        ffmpeg(inputPath)
            .audioFilters([...drive, `volume=${level.toFixed(2)}dB`])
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

module.exports = distortion;
