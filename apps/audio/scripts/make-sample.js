'use strict';
// The audio pages' sample (public/sample.mp3): 12 s of a short tune, so every tool has something to do on it.
// A plucked melody in the middle (vocal removal takes it out), a bass on the left, hats on the right, a kick,
// one second of quiet at 5 s (silence removal takes it out) and a faint hiss (noise reduction takes it out).
//   node scripts/make-sample.js /tmp/sample.wav && ffmpeg -i /tmp/sample.wav -b:a 128k -map_metadata -1 public/sample.mp3
// Merge's second sample (public/sample-2.mp3) is the same tune a fourth higher, at the same length:
//   ffmpeg -i /tmp/sample.wav -af asetrate=58866,aresample=44100,atempo=0.74915 -b:a 96k -map_metadata -1 public/sample-2.mp3
const fs = require('fs');

const RATE = 44100, SECONDS = 12, BEAT = 0.5, N = RATE * SECONDS;
const MELODY = [0, 4, 7, 12, 11, 7, 4, 2, 0, 4, 9, 12, 14, 12, 9, 7, 5, 9, 12, 16, 14, 12, 11, 7];   // semitones over C4, one per half beat
const BASS = [0, 0, -3, -3, -7, -7, -5, -5, 0, 0, -3, -3];                                          // over C2, one per bar of two beats
const quiet = (t) => t >= 5 && t < 6;
let seed = 7;
const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x3fffffff - 1; };
const pluck = (f, age) => Math.exp(-age * 5) * (Math.sin(2 * Math.PI * f * age) + 0.4 * Math.sin(4 * Math.PI * f * age) + 0.2 * Math.sin(6 * Math.PI * f * age));

const pcm = Buffer.alloc(N * 4);
for (let i = 0; i < N; i++) {
    const t = i / RATE;
    let mid = 0, left = 0, right = 0;
    if (!quiet(t)) {
        const half = Math.floor(t / (BEAT / 2)), age = t - half * (BEAT / 2);
        mid += 0.35 * pluck(261.63 * 2 ** (MELODY[half % MELODY.length] / 12), age);
        const bar = Math.floor(t / (BEAT * 2)), bage = t - bar * BEAT * 2;
        left += 0.3 * Math.exp(-bage * 1.5) * Math.sin(2 * Math.PI * 65.41 * 2 ** (BASS[bar % BASS.length] / 12) * bage);
        const beat = Math.floor(t / BEAT), kage = t - beat * BEAT;
        mid += 0.4 * Math.exp(-kage * 18) * Math.sin(2 * Math.PI * (50 + 70 * Math.exp(-kage * 30)) * kage);
        const hage = t - (beat * BEAT + BEAT / 2);
        if (hage >= 0) right += 0.12 * Math.exp(-hage * 60) * noise();
    }
    const hiss = 0.003 * noise();
    pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, mid + left * 0.9 + right * 0.2 + hiss)) * 32767), i * 4);
    pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, mid + left * 0.2 + right * 0.9 + hiss)) * 32767), i * 4 + 2);
}
const head = Buffer.alloc(44);
head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8);
head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(RATE, 24);
head.writeUInt32LE(RATE * 4, 28); head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
fs.writeFileSync(process.argv[2] || 'sample.wav', Buffer.concat([head, pcm]));
