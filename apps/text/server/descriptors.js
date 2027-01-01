'use strict';
// ═══════════════════════════════════════════════════════════════
// Text.OpenVibe + Logo.OpenVibe — what each text tool is, for the tool registry (tools.tool@1 specs,
// ADR-027; apps/_shared/tools/descriptor.js joins them with the catalogue's name, summary and hosts).
//
// Every page here works in the browser (execution client, nothing leaves it). A tool whose engine is
// a pure transform (public/js/text-engine.js, format-engine.js) also has a server engine for the API
// (server/engines.js, named by `engine`): api true, answered inline. The Spanish phrasebook and the
// slang dictionary search the page's own lists (public/js/phrase-engine.js). The logo, wordmark, title,
// badge and transparent makers draw with public/js/logo-engine.js on the server too (server/pictures.js)
// and answer the picture as base64; so do the thumbnail and watermark makers, over a picture of the
// caller's own sent as base64. The ICE rights page answers its own words (server/ice.js, which the text
// server writes into the page). The peso converter converts at the rate the page uses, which the server
// asks through the SSRF guard (server/peso.js): the host is ours to choose, not the caller's, so egress false.
// The enums below come from the engines themselves, so a new style or case shows up here too.
// ═══════════════════════════════════════════════════════════════

const { STYLE_SETS, MAX_DIFF_LINES, CASES, ESCAPES, SYMBOL_CATEGORIES, MOODS, ICE_SECTIONS, PHRASE_CATEGORIES, SLANG_VIBES } = require('./engines');
const { MAX_LINES, MAX_IMAGE_BYTES, MAX_IMAGE_CHARS } = require('./pictures');
const LOGO = require('../public/js/logo-engine');
const PESO = require('../public/js/peso-engine');

const KiB = 1024;
const obj = (properties, required = ['text']) => ({ type: 'object', additionalProperties: false, required, properties });
const text = (maxLength, description) => ({ type: 'string', maxLength, ...(description && { description }) });
const STYLES_OUT = {
    type: 'object', required: ['styles'],
    properties: { styles: { type: 'array', items: { type: 'object', required: ['id', 'name', 'text'], properties: { id: { type: 'string' }, name: { type: 'string' }, text: { type: 'string' } } } } },
};

/** A browser tool with a server engine: api true, answered inline. */
function engine(id, { input, output, maxChars = 100000, example, cost = 1 }) {
    return {
        id, execution: 'client', api: true,
        input, files: null, output,
        limits: { timeoutMs: 5000, maxInputBytes: Math.min(1024 * KiB, Math.ceil(maxChars * 4 + KiB)) },   // the gateway takes JSON bodies up to 1 MiB
        auth: { anonymous: true, capability: 'tools.tool.run' },
        quotaClass: 'tools-run', cost, egress: false,
        engine: id, example: { input: example },
    };
}

const styled = (id, maxChars, example) => engine(id, {
    input: obj({ text: text(maxChars), styles: { type: 'array', uniqueItems: true, items: { enum: STYLE_SETS[id] }, description: 'Only these styles (default: all of them)' } }),
    output: { kind: 'json', schema: STYLES_OUT }, maxChars, example: { text: example },
});

// ── The picture makers: the page's fields, each with the page's own range ──
const int = (minimum, maximum, description) => ({ type: 'integer', minimum, maximum, ...(description && { description }) });
const colour = (description) => ({ type: 'string', pattern: '^#[0-9a-fA-F]{6}$', description });
const FIELDS = {
    font: { enum: LOGO.fonts, description: 'One of our open fonts (the page\'s list)' },
    fontWeight: { enum: [400, 700, 900], description: 'Regular, bold or black (a font without that weight draws its nearest)' },
    preset: { enum: Object.keys(LOGO.presets), description: 'A style from the page\'s presets' },
    format: { enum: ['png', 'webp'], default: 'png' },
};
const PICTURE_OUT = {
    kind: 'json', schema: {
        type: 'object', required: ['image', 'mime', 'width', 'height', 'font', 'name'],
        properties: {
            image: { type: 'string', description: 'The picture as base64, transparent where the page\'s is' }, mime: { enum: ['image/png', 'image/webp'] },
            width: { type: 'integer' }, height: { type: 'integer' }, font: { type: 'string' }, name: { type: 'string', description: 'The file name the page downloads it as' },
        },
    },
};
const picture = (id, properties, example, opens) => ({
    ...engine(id, {
        input: obj({ text: text(200, `What to draw: Latin letters, digits and signs, at most ${MAX_LINES} lines (default: ${JSON.stringify(opens)})`), ...properties, format: FIELDS.format }, []),
        output: PICTURE_OUT, maxChars: 200, cost: 2, example,
    }),
    limits: { timeoutMs: 10000, maxInputBytes: 4 * KiB },
    cacheTtlMs: 0,   // a picture is big, and drawing it again is cheap
});
// The thumbnail and watermark makers: the page's fields over a picture of the caller's own.
const OWN_PICTURE = (what) => ({
    type: 'string', minLength: 16, maxLength: MAX_IMAGE_CHARS, pattern: '^(data:image/[a-z0-9.+-]+;base64,)?[A-Za-z0-9+/=\\s]+$',
    description: `${what}: one PNG, JPEG or WebP picture, up to ${MAX_IMAGE_BYTES / KiB} KB and 4096 pixels a side, as base64 or a data: URL`,
});
const OVER_OUT = {
    kind: 'json', schema: {
        type: 'object', required: ['image', 'mime', 'width', 'height', 'name'],
        properties: {
            image: { type: 'string', description: 'The picture as base64' }, mime: { enum: ['image/png', 'image/webp', 'image/jpeg'] },
            width: { type: 'integer' }, height: { type: 'integer' }, name: { type: 'string', description: 'The file name the page downloads it as' },
        },
    },
};
const over = (id, properties, required, example) => ({
    ...engine(id, { input: obj({ ...properties, format: { enum: ['png', 'webp', 'jpeg'], default: 'png' } }, required), output: OVER_OUT, maxChars: 0, cost: 2, example }),
    limits: { timeoutMs: 10000, maxInputBytes: 1000 * 1000 },
    cacheTtlMs: 0,
});
const EXAMPLE_PICTURE = require('fs').readFileSync(require('path').join(__dirname, 'picture-example.jpg')).toString('base64');
const TH = LOGO.thumbnail.defaults, WM = LOGO.watermark.defaults;
const line = (maxLength, opens) => ({ type: 'string', maxLength, pattern: '^[^\\n]*$', description: `One line of Latin letters, digits and signs (default: ${JSON.stringify(opens)})` });
const HTML_TEXT = { kind: 'text' };

const SPECS = [
    styled('fancy', 2000, 'OpenVibe'),
    engine('zalgo', {
        input: obj({
            text: text(2000), mode: { enum: ['add', 'remove'], default: 'add', description: 'remove strips the marks again' },
            intensity: { enum: ['low', 'medium', 'high', 'insane'], default: 'medium' },
            up: { type: 'boolean', default: true }, mid: { type: 'boolean', default: true }, down: { type: 'boolean', default: true },
        }),
        output: { kind: 'text' }, maxChars: 2000, example: { text: 'hello' },
    }),
    styled('bubble', 5000, 'bubble'),
    engine('ascii', { input: obj({ text: text(40), blockChar: { type: 'string', minLength: 1, maxLength: 2, default: '█' }, spaceChar: { type: 'string', minLength: 1, maxLength: 2, default: ' ' } }), output: { kind: 'text' }, maxChars: 40, example: { text: 'HI' } }),
    engine('symbols', {
        input: obj({ category: { enum: SYMBOL_CATEGORIES, description: 'One category (default: every one)' } }, []),
        output: { kind: 'json', schema: { type: 'object', required: ['categories'], properties: { categories: { type: 'object', additionalProperties: { type: 'array', items: { type: 'string' } } } } } },
        maxChars: 0, example: { category: 'arrows' },
    }),
    engine('kaomoji', {
        input: obj({ mood: { enum: MOODS, description: 'One mood (default: every one)' } }, []),
        output: { kind: 'json', schema: { type: 'object', required: ['moods'], properties: { moods: { type: 'object', additionalProperties: { type: 'array', items: { type: 'string' } } } } } },
        maxChars: 0, example: { mood: 'shrug' },
    }),
    engine('unicode', {
        input: obj({ text: text(10000) }),
        output: {
            kind: 'json', schema: {
                type: 'object', required: ['characters'],
                properties: { characters: { type: 'array', items: { type: 'object', properties: { char: { type: 'string' }, codePoint: { type: 'string' }, hex: { type: 'string' }, utf8Bytes: { type: 'integer' }, category: { type: 'string' }, invisible: { type: 'boolean' } } } } },
            },
        },
        maxChars: 10000, example: { text: 'A\u200b' },
    }),
    engine('braille', { input: obj({ text: text(100000), mode: { enum: ['encode', 'decode'], default: 'encode' } }), output: { kind: 'text' }, example: { text: 'hello 42' } }),
    engine('morse', { input: obj({ text: text(100000), mode: { enum: ['encode', 'decode'], default: 'encode' } }), output: { kind: 'text' }, example: { text: 'SOS' } }),
    engine('binary', { input: obj({ text: text(100000), to: { enum: ['binary', 'hex', 'decimal', 'octal', 'text'], default: 'binary', description: 'text: read binary back into text' } }), output: { kind: 'text' }, example: { text: 'Hi' } }),
    engine('case', { input: obj({ text: text(100000), to: { enum: CASES } }, ['text', 'to']), output: { kind: 'text' }, example: { text: 'hello world', to: 'title' } }),
    engine('count', {
        input: obj({ text: text(1000000) }), maxChars: 1000000,
        output: { kind: 'json', schema: { type: 'object', properties: Object.fromEntries(['characters', 'charactersNoSpaces', 'words', 'lines', 'sentences', 'paragraphs', 'readingTimeMinutes', 'speakingTimeMinutes', 'bytes'].map(k => [k, { type: 'integer' }]).concat([['avgWordLength', { type: 'number' }]])) } },
        example: { text: 'One two. Three.' },
    }),
    styled('reversetext', 5000, 'hello'),
    engine('clean', {
        input: obj({
            text: text(1000000),
            invisible: { type: 'boolean', default: true, description: 'Remove zero-width and invisible characters' }, zalgo: { type: 'boolean', default: false, description: 'Remove stacked combining marks' },
            quotes: { type: 'boolean', default: true, description: 'Straighten curly quotes' }, hyphens: { type: 'boolean', default: true, description: 'Dashes to plain hyphens' },
            html: { type: 'boolean', default: false, description: 'Strip HTML tags' }, spaces: { type: 'boolean', default: true, description: 'Collapse runs of spaces' },
            trim: { type: 'boolean', default: true, description: 'Trim every line' }, blank: { type: 'boolean', default: false, description: 'Remove blank lines' },
            lines: { type: 'boolean', default: true, description: 'Collapse three or more line breaks to two' },
        }),
        output: { kind: 'text' }, maxChars: 1000000, example: { text: 'a\u200b  “b”' },
    }),
    engine('sort', { input: obj({ text: text(1000000), mode: { enum: ['asc', 'desc', 'shuffle', 'dedupe', 'reverse'], default: 'asc' } }), output: { kind: 'text' }, maxChars: 1000000, example: { text: 'b\na\nb', mode: 'dedupe' } }),
    engine('compare', {
        input: obj({ a: text(262144, `First text (at most ${MAX_DIFF_LINES} lines)`), b: text(262144, `Second text (at most ${MAX_DIFF_LINES} lines)`) }, ['a', 'b']),
        output: {
            kind: 'json', schema: {
                type: 'object', required: ['lines', 'added', 'removed', 'unchanged'],
                properties: { lines: { type: 'array', items: { type: 'object', properties: { type: { enum: ['same', 'add', 'del'] }, text: { type: 'string' } } } }, added: { type: 'integer' }, removed: { type: 'integer' }, unchanged: { type: 'integer' } },
            },
        },
        maxChars: 524288, cost: 2, example: { a: 'one\ntwo', b: 'one\n2' },
    }),
    engine('json', { input: obj({ text: text(1000000), mode: { enum: ['format', 'minify', 'sort-keys'], default: 'format' }, indent: { type: 'integer', minimum: 0, maximum: 8, default: 2 } }), output: { kind: 'text' }, maxChars: 1000000, example: { text: '{"b":1,"a":2}', mode: 'sort-keys' } }),
    engine('markdown', { input: obj({ text: text(262144) }), output: HTML_TEXT, maxChars: 262144, example: { text: '# Hi\n\n**bold**' } }),
    engine('escape', { input: obj({ text: text(262144), transform: { enum: ESCAPES } }, ['text', 'transform']), output: { kind: 'text' }, maxChars: 262144, example: { text: '<b>', transform: 'htmlEscape' } }),
    engine('slug', { input: obj({ text: text(2000) }), output: { kind: 'text' }, maxChars: 2000, example: { text: 'Hello, World!' } }),
    engine('bio', { input: obj({}, []), output: { kind: 'text' }, maxChars: 0, example: {} }),
    engine('nickname', { input: obj({}, []), output: { kind: 'text' }, maxChars: 0, example: {} }),
    engine('spanish', {
        input: obj({
            q: text(100, 'Words to find in the English, the Spanish or the pronunciation (default: every phrase)'),
            category: { enum: PHRASE_CATEGORIES, description: 'Only this category (default: every one)' },
        }, []),
        output: {
            kind: 'json', schema: {
                type: 'object', required: ['total', 'matched', 'phrases'],
                properties: {
                    total: { type: 'integer', description: 'Phrases in the book' }, matched: { type: 'integer' },
                    phrases: { type: 'array', items: { type: 'object', required: ['category', 'en', 'es', 'pronunciation'], properties: { category: { type: 'string' }, en: { type: 'string' }, es: { type: 'string' }, pronunciation: { type: 'string' } } } },
                },
            },
        },
        maxChars: 100, example: { q: 'bathroom' },
    }),
    engine('slang', {
        input: obj({
            q: text(100, 'Words to find in the word, its meaning or its example (default: every entry)'),
            vibe: { enum: SLANG_VIBES, description: 'Only entries with this vibe (default: any)' },
            letter: { type: 'string', pattern: '^[A-Za-z]$', description: 'Only words that start with this letter (default: any)' },
        }, []),
        output: {
            kind: 'json', schema: {
                type: 'object', required: ['total', 'matched', 'entries'],
                properties: {
                    total: { type: 'integer', description: 'Entries in the dictionary' }, matched: { type: 'integer' },
                    entries: {
                        type: 'array', items: {
                            type: 'object', required: ['word', 'pronunciation', 'meaning', 'example', 'vibes'],
                            properties: {
                                word: { type: 'string' }, pronunciation: { type: 'string' }, meaning: { type: 'string' },
                                example: { type: 'object', required: ['es', 'en'], properties: { es: { type: 'string' }, en: { type: 'string' } } },
                                vibes: { type: 'array', items: { enum: SLANG_VIBES } },
                            },
                        },
                    },
                },
            },
        },
        maxChars: 100, example: { q: 'cool' },
    }),
    // Canvas graphics: drawn by the page, and by the run API with the page's engine and fonts.
    picture('logo', { preset: { ...FIELDS.preset, default: 'gold' } }, { text: 'Logo.OpenVibe', preset: 'gold' }, 'Logo.OpenVibe'),
    picture('wordmark', { font: { ...FIELDS.font, default: 'Inter' }, fontWeight: { ...FIELDS.fontWeight, default: 700 }, color: colour('Text colour (default #ffffff)') },
        { text: 'openvibe tools', font: 'Montserrat' }, 'openvibe tools'),
    picture('title', {
        preset: { ...FIELDS.preset, default: 'neon', description: 'A style from the page\'s presets; it sets the font, colours, stroke and glow the fields below then change' },
        font: FIELDS.font, fontSize: int(16, 200, 'Default 72'), fontWeight: FIELDS.fontWeight, color: colour('Text colour'),
        background: { type: 'string', pattern: '^(#[0-9a-fA-F]{6}|transparent)$', description: 'A colour, or transparent (the default)' },
        strokeColor: colour('Outline colour'), strokeWidth: int(0, 10, 'Outline width'), shadowColor: colour('Glow colour'), shadowBlur: int(0, 50, 'Glow size'), padding: int(10, 120, 'Default 40'),
    }, { text: 'OPENVIBE TOOLS', preset: 'neon' }, 'OPENVIBE TOOLS'),
    over('thumbnail', {
        image: OWN_PICTURE('The background, cover-fitted and darkened (default: a plain colour)'),
        size: { enum: LOGO.thumbnail.sizes, default: TH.size }, background: colour(`The colour without a picture (default ${TH.background})`),
        darken: int(0, 80, `Percent darker over the picture (default ${TH.darken})`),
        text: line(120, TH.text), font: { ...FIELDS.font, enum: LOGO.thumbnail.fonts, default: TH.font }, fontSize: int(24, 160, `Default ${TH.fontSize}`),
        color: colour(`Title colour (default ${TH.color})`), strokeColor: colour(`Outline colour (default ${TH.strokeColor})`), strokeWidth: int(0, 10, `Outline width (default ${TH.strokeWidth})`),
        y: int(5, 95, `Where the title sits, percent from the top (default ${TH.y})`),
        subtitle: line(160, TH.subtitle), subtitleSize: int(12, 80, `Default ${TH.subtitleSize}`), subtitleColor: colour(`Default ${TH.subtitleColor}`),
    }, [], { image: EXAMPLE_PICTURE, text: 'EPIC STREAM', subtitle: 'Tonight 8 PM', size: '800x450' }),
    picture('badge', {
        font: { ...FIELDS.font, default: 'Inter' }, fontSize: int(16, 120, 'Default 48'), shape: { enum: ['roundedRect', 'rect', 'pill', 'circle'], default: 'roundedRect' },
        radius: int(0, 60, 'Corner radius of a rounded badge (default 16); a pill and a circle are round, a rect has corners'), padding: int(8, 80, 'Default 30'),
        background: colour('Default #c0965c'), color: colour('Text colour (default #0b0c12)'), strokeColor: colour('Outline colour'), strokeWidth: int(0, 8, 'Outline width (default 0)'),
    }, { text: 'NEW', shape: 'pill', background: '#3498db', color: '#ffffff' }, 'NEW'),
    over('watermark', {
        image: OWN_PICTURE('The picture to watermark'),
        text: line(120, WM.text), font: { ...FIELDS.font, default: WM.font }, fontSize: int(10, 80, `Default ${WM.fontSize}`),
        position: { enum: LOGO.watermark.positions, default: WM.position, description: 'One of the page\'s nine places, or tile: the text repeated across the picture' },
        color: colour(`Default ${WM.color}`), opacity: int(5, 100, `Percent (default ${WM.opacity})`), padding: int(5, 80, `From the edge (default ${WM.padding})`),
    }, ['image'], { image: EXAMPLE_PICTURE, text: '© OpenVibe', position: 'bottom-right' }),
    picture('transparent', { font: { ...FIELDS.font, default: 'Inter' }, fontSize: int(16, 200, 'Default 96'), fontWeight: { ...FIELDS.fontWeight, default: 700 }, color: colour('Text colour (default #ffffff)') },
        { text: 'TRANSPARENT', font: 'Bebas Neue', color: '#c0965c' }, 'TRANSPARENT'),
    // Pesos and dollars at the day's rate, rounded as the page rounds; no rate, no answer (a plain sentence why).
    {
        ...engine('peso', {
            input: obj({
                amount: { type: 'number', minimum: 0, maximum: 1e12, description: 'How much to convert' },
                direction: { enum: Object.keys(PESO.DIRECTIONS), default: 'mxn-to-usd', description: 'mxn-to-usd: pesos to dollars (the page\'s first way); usd-to-mxn: dollars to pesos' },
            }, ['amount']),
            output: {
                kind: 'json', schema: {
                    type: 'object', required: ['amount', 'direction', 'from', 'to', 'result', 'formatted', 'rate', 'updated', 'source'],
                    properties: {
                        amount: { type: 'number' }, direction: { enum: Object.keys(PESO.DIRECTIONS) }, from: { enum: ['MXN', 'USD'] }, to: { enum: ['MXN', 'USD'] },
                        result: { type: 'number', description: 'The amount in the other currency, to the cent as the page shows it' },
                        formatted: { type: 'string', description: 'As the page shows it: 1,234.50' },
                        rate: { type: 'number', description: 'Pesos for one dollar' }, updated: { type: ['string', 'null'], description: 'When the rate service last updated the rate' },
                        source: { const: 'ExchangeRate-API' },
                    },
                },
            },
            maxChars: 0, example: { amount: 1000, direction: 'mxn-to-usd' },
        }),
        limits: { timeoutMs: 8000, maxInputBytes: KiB },
        cacheTtlMs: 0,   // the engine keeps the rate itself, for the 30 minutes the page does
    },
    // The rights page: its words, the ones it shows, as plain text.
    engine('ice', {
        input: obj({ section: { enum: ICE_SECTIONS, description: 'One part of the page (default: all of them): rights, donts (what not to do), scenarios (step by step), checklist (to prepare), card (the wallet card), hotlines, legal (legal aid), apps, phrases (English and Spanish)' } }, []),
        output: {
            kind: 'json', schema: {
                type: 'object', required: ['notice', 'sections'],
                properties: {
                    notice: { type: 'string', description: 'Not legal advice: the page\'s notice, to show with the words' },
                    sections: { type: 'object', description: 'The sections asked for, by name', properties: Object.fromEntries(ICE_SECTIONS.map((n) => [n, { type: n === 'card' ? 'object' : 'array' }])) },
                },
            },
        },
        maxChars: 0, example: { section: 'phrases' },
    }),
];

// The run API reuses an engine's answer for 10 minutes (same tool, same input): not for these, whose
// output is random (zalgo, the mocking case, shuffle, the bio and nickname generators).
const FRESH = new Set(['zalgo', 'case', 'sort', 'bio', 'nickname']);
for (const spec of SPECS) if (FRESH.has(spec.id)) spec.cacheTtlMs = 0;

module.exports = { SPECS };
