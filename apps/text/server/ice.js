'use strict';
// ═══════════════════════════════════════════════════════════════
// ICE Alerts & Know Your Rights (ice.openvibe.tools): its words, in one place.
//
// The page's cards, steps, checklist, wallet card, hotlines, links and key phrases are the data below. The text
// server writes them into public/ice.html where its <!--ice:…--> marks are (server/seo.js), in the page's own
// markup, so the page reads as before and works without a script. The run API answers the same words as plain
// text (engines.js `ice`): one section, or all of them. Nothing here touches the network.
//
// Text marks: **strong** and *emphasis*, as the page shows them; the API answers them without the marks.
// ═══════════════════════════════════════════════════════════════

const WORDS = {
    notice: '**This is not legal advice.** This page provides general educational information about your constitutional rights. For legal counsel specific to your situation, contact an immigration attorney or a legal aid organization listed below.',
    rights: [
        { icon: 'volume-xmark', title: 'Right to Remain Silent', text: 'You have the right to remain silent—the 5th Amendment protects you. You do not have to answer questions about where you were born, your immigration status, or how you entered the country. Say: **"I am exercising my right to remain silent."**' },
        { icon: 'gavel', title: 'Right to a Lawyer', text: 'You have the right to speak with an attorney. If detained, say: **"I want to speak with a lawyer before answering any questions."** You have the right to make a phone call. Immigration detainees must be given a list of free legal service providers.' },
        { icon: 'house', title: 'Protection in Your Home', text: 'ICE generally **cannot enter your home without a judicial warrant** signed by a judge. An ICE administrative warrant (Form I-200) does NOT give them permission to enter. You are not required to open the door. Ask them to slip the warrant under the door.' },
        { icon: 'ban', title: 'Right to Refuse Consent', text: 'You can refuse a search of yourself, your car, or your home. Say clearly: **"I do not consent to a search."** This does not guarantee they won\'t search, but it protects your legal rights.' },
        { icon: 'file-pen', title: 'Don\'t Sign Anything', text: '**Do not sign any documents** without reading them carefully and speaking to a lawyer first. Signing voluntary departure papers waives your right to appear before an immigration judge and could result in a 10-year bar on re-entry.' },
        { icon: 'camera', title: 'Right to Record', text: 'You have the First Amendment right to **record law enforcement** in public places as long as you do not interfere. This includes recording ICE agents. Keep recordings safely backed up.' },
    ],
    donts: [
        { title: 'Don\'t run or resist.', text: 'Running from agents can be used against you and may result in additional charges.' },
        { title: 'Don\'t lie or provide false documents.', text: 'This is a federal crime and can permanently bar you from immigration relief.' },
        { title: 'Don\'t open the door.', text: 'You have no obligation to open your door. Communicate through the closed door and ask for a judicial warrant.' },
        { title: 'Don\'t sign voluntary departure.', text: 'This waives your right to a hearing and could bar re-entry for years.' },
        { title: 'Don\'t carry documents from another country.', text: 'Carrying a foreign passport can be used to establish alienage.' },
    ],
    scenarios: [
        { icon: 'house', title: 'ICE is at Your Door', steps: [
            '**Do NOT open the door.** You have no obligation to open for ICE agents.',
            'Ask (through the closed door): *"Are you immigration agents? Do you have a judicial warrant signed by a judge?"*',
            'If they say yes, ask them to **slide the warrant under the door**. Check that it\'s signed by a federal *judge* (not just an ICE officer) and that your name and address are correct.',
            'An **ICE administrative warrant (Form I-200 or I-205)** does NOT give agents the right to enter your home.',
            'If they do NOT have a judicial warrant: *"I do not consent to your entry. Please leave any paperwork at the door."*',
            'Stay calm. Do not answer questions. Record if possible.',
            '**Call your emergency contact and an immigration lawyer immediately.**',
        ] },
        { icon: 'car', title: 'Stopped While Driving', steps: [
            'Pull over safely. Keep your hands visible on the steering wheel.',
            'You must show your **driver\'s license, registration, and proof of insurance** if asked by a police officer.',
            'You do NOT have to answer questions about your birthplace, immigration status, or where you\'re traveling to/from.',
            'Say: *"I am exercising my right to remain silent. I do not consent to a search."*',
            'If at an interior **immigration checkpoint** (within 100 miles of a border): agents can briefly stop your car but you still have the right to remain silent.',
            'You may ask: *"Am I free to go?"* If yes, calmly drive away.',
        ] },
        { icon: 'city', title: 'ICE at Your Workplace', steps: [
            'Your employer should ask to see a **judicial warrant** before allowing ICE into non-public areas.',
            'You have the right to remain silent. You don\'t have to answer questions about your immigration status.',
            'Do not run. Stay calm. If you can, move to a non-public area.',
            'You have the right to call a lawyer. Ask for your union representative if you have one.',
            'Your employer **cannot retaliate against you** for exercising your rights.',
        ] },
        { icon: 'road', title: 'Stopped on the Street', steps: [
            'Stay calm. You can ask: *"Am I being detained, or am I free to go?"*',
            'If you are free to go, **walk away calmly**.',
            'If detained, exercise your right to remain silent: *"I am exercising my right to remain silent and want to speak with a lawyer."*',
            'Do not provide false information. Do not show foreign documents.',
            'Remember badge numbers, officer names, and vehicle numbers if possible.',
        ] },
        { icon: 'lock', title: 'If You Are Detained', steps: [
            'Stay calm and repeat: *"I wish to remain silent. I want to speak with a lawyer."*',
            '**Do not sign anything** without a lawyer reviewing it—especially voluntary departure forms.',
            'Memorize or carry your emergency contact number. You have the right to make a phone call.',
            'Give your full legal name if asked, but nothing more without a lawyer.',
            'If you have valid immigration documents, inform your lawyer—not the agents—about them.',
            'You have the right to a hearing before an immigration judge. Do not waive this right.',
            'Ask for a list of free legal service providers (detention facilities are required to provide one).',
        ] },
    ],
    checklist: [
        { title: 'Memorize key phone numbers.', text: 'Know by heart the number of at least one trusted person (family, friend, or attorney) who can help in an emergency.' },
        { title: 'Designate a trusted person.', text: 'Choose someone (ideally a U.S. citizen or legal resident) who can care for your children, access your bank account, and communicate with a lawyer on your behalf.' },
        { title: 'Prepare a power of attorney.', text: 'Have a signed, notarized document giving your trusted person the authority to make decisions about your children, finances, and property.' },
        { title: 'Gather important documents.', text: 'Keep copies (physical and digital) of: birth certificates, passports, immigration papers, IDs, school records, medical records, lease/mortgage documents, car title, tax returns, bank information.' },
        { title: 'Know your A-number.', text: 'If you have one, memorize your Alien Registration Number (A-Number). This is crucial if you\'re detained.' },
        { title: 'Download the Signal app.', text: 'Use encrypted messaging (Signal) to communicate with your emergency network. Create a group with your trusted contacts.' },
        { title: 'Have emergency funds accessible.', text: 'Keep some cash where your trusted person can access it. Know your bank account numbers.' },
        { title: 'Talk to your children.', text: 'Have an age-appropriate conversation. Make sure they know who to call and where to go if you\'re not there.' },
        { title: 'Know a lawyer.', text: 'Research immigration attorneys or legal aid organizations before an emergency. Many offer free consultations. See the Resources tab.' },
        { title: 'Practice the plan.', text: 'Role-play what to do if ICE knocks on the door. Make sure everyone in your household knows the plan and the key phrases to say.' },
    ],
    hotlines: [
        { colour: 'red', icon: 'phone', name: 'ICE Detainee Hotline', href: 'tel:1-888-351-4024', label: '1-888-351-4024', note: '24/7' },
        { colour: 'blue', icon: 'balance-scale', name: 'National Immigrant Legal Hotline', href: 'tel:1-800-354-0365', label: '1-800-354-0365' },
        { colour: 'green', icon: 'child', name: 'RAICES Texas', href: 'tel:1-800-732-4237', label: '1-800-732-4237', note: 'Free legal help' },
        { colour: 'purple', icon: 'shield-halved', name: 'ACLU Immigrants\' Rights', href: 'https://www.aclu.org/know-your-rights/immigrants-rights', label: 'aclu.org/know-your-rights' },
        { colour: 'amber', icon: 'users', name: 'United We Dream', href: 'https://unitedwedream.org/protect-yourself/', label: 'unitedwedream.org' },
        { colour: 'blue', icon: 'book-open', name: 'Informed Immigrant', href: 'https://www.informedimmigrant.com/guides/ice-raids/', label: 'informedimmigrant.com' },
        { colour: 'green', icon: 'globe', name: 'NILC — Know Your Rights', href: 'https://www.nilc.org/get-involved/community-education-and-engagement/know-your-rights/', label: 'nilc.org' },
        { colour: 'red', icon: 'comment-dots', name: 'ICE Reporting Tip Line', href: 'tel:1-866-347-2423', label: '1-866-DHS-2-ICE', note: 'Report abuse' },
    ],
    legal: [
        { icon: 'search', name: 'Find Free Legal Help Near You', href: 'https://www.immigrationadvocates.org/legaldirectory/' },
        { icon: 'shield-halved', name: 'ACLU Know Your Rights', href: 'https://www.aclu.org/know-your-rights/immigrants-rights' },
        { icon: 'child', name: 'RAICES Texas', href: 'https://www.raicestexas.org/know-your-rights/' },
        { icon: 'fist-raised', name: 'United We Dream', href: 'https://unitedwedream.org/our-work/deportation-defense/know-your-rights/' },
        { icon: 'gavel', name: 'National Immigration Law Center', href: 'https://www.nilc.org/' },
        { icon: 'scale-balanced', name: 'CLINIC Legal', href: 'https://cliniclegal.org/' },
        { icon: 'book', name: 'Informed Immigrant', href: 'https://www.informedimmigrant.com/' },
    ],
    apps: [
        { icon: 'mobile-screen', name: 'Know Your Rights App (NAKASEC)', text: 'Mobile app for immigrants to understand their legal rights. Available on iOS.', languages: ['English', 'Español', '한국어'] },
        { icon: 'lock', name: 'Signal Messenger', text: 'Encrypted messaging app recommended for secure communication with your emergency network. Free and open source.', languages: ['All Languages'] },
        { icon: 'video', name: 'Mobile Justice (ACLU)', text: 'Record interactions with law enforcement. Automatically uploads to ACLU servers so recordings can\'t be deleted.', languages: ['English', 'Español'] },
    ],
    phrases: [
        { en: 'I am exercising my right to remain silent.', es: 'Estoy ejerciendo mi derecho a guardar silencio.' },
        { en: 'I do not consent to a search.', es: 'No doy mi consentimiento para un registro.' },
        { en: 'I want to speak with a lawyer.', es: 'Quiero hablar con un abogado.' },
        { en: 'Am I free to go?', es: '¿Soy libre de irme?' },
    ],

    card: {
        title: 'KNOW YOUR RIGHTS CARD',
        lines: [
            'I am exercising my right to remain silent. I do not consent to a search of my person or property. I want to speak with a lawyer before answering any questions.',
            'If I am being detained, I request to know the reason and to speak with an attorney. I will not sign any documents without my attorney present.',
        ],
        blanks: ['Emergency Contact', 'Attorney', 'A-Number'],
    },
};
const SECTIONS = ['rights', 'donts', 'scenarios', 'checklist', 'card', 'hotlines', 'legal', 'apps', 'phrases'];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** The text marks as the page's markup. */
const html = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>');
/** The text marks taken out, for the API. */
const plain = (s) => String(s).replace(/\*\*(.+?)\*\*/g, '$1').replace(/\*(.+?)\*/g, '$1');
const attr = (s) => esc(s).replace(/"/g, '&quot;');
const outside = (href) => (href.startsWith('https://') ? ' target="_blank" rel="noopener"' : '');
const X = '<i class="fas fa-xmark" style="color:var(--danger-text, #f87171)"></i>';

/** Each mark's markup: what the page had there. */
const PAGE = {
    notice: () => `<p>${html(WORDS.notice)}</p>`,
    rights: () => WORDS.rights.map((r) => `<div class="rights-card">\n<h3><i class="fas fa-${r.icon}"></i> ${html(r.title)}</h3>\n<p>${html(r.text)}</p>\n</div>`).join('\n'),
    donts: () => WORDS.donts.map((r) => `<li>${X} <span><strong>${html(r.title)}</strong> ${html(r.text)}</span></li>`).join('\n'),
    scenarios: () => WORDS.scenarios.map((s, i) => `<details class="scenario"${i ? '' : ' open'}>\n<summary><i class="fas fa-${s.icon}"></i> ${html(s.title)}</summary>\n<div class="scenario-body">\n<ul>\n${s.steps.map((l) => `<li>${html(l)}</li>`).join('\n')}\n</ul>\n</div>\n</details>`).join('\n'),
    checklist: () => WORDS.checklist.map((r) => `<li><i class="fas fa-check"></i> <span><strong>${html(r.title)}</strong> ${html(r.text)}</span></li>`).join('\n'),
    card: () => [
        `<p style="font-weight:700; text-align:center; margin:0 0 12px; font-size:1rem;">🛡️ ${html(WORDS.card.title)}</p>`,
        ...WORDS.card.lines.map((l) => `<p style="margin:0 0 8px;">${html(l)}</p>`),
        '<hr style="border:none; border-top:1px dashed var(--border); margin:12px 0;">',
        `<p style="margin:0; font-size:0.82rem; color:var(--text-secondary);">${WORDS.card.blanks.map((b) => `${html(b)}: ___________________________`).join('<br>')}</p>`,
    ].join('\n'),
    hotlines: () => WORDS.hotlines.map((h) => `<div class="emergency-card">\n<div class="em-icon ${h.colour}"><i class="fas fa-${h.icon}"></i></div>\n<div class="em-info">\n<h4>${html(h.name)}</h4>\n<p><a href="${attr(h.href)}"${outside(h.href)}>${html(h.label)}</a>${h.note ? ` — ${html(h.note)}` : ''}</p>\n</div>\n</div>`).join('\n'),
    legal: () => WORDS.legal.map((l) => `<a class="resource-link" href="${attr(l.href)}"${outside(l.href)}><i class="fas fa-${l.icon}"></i> ${html(l.name)}</a>`).join('\n'),
    apps: () => WORDS.apps.map((a) => `<div class="rights-card">\n<h3><i class="fas fa-${a.icon}"></i> ${html(a.name)}</h3>\n<p>${html(a.text)}</p>\n<div class="rights-lang">${a.languages.map((l) => `<span class="lang-tag">${html(l)}</span>`).join('')}</div>\n</div>`).join('\n'),
    'phrases-en': () => WORDS.phrases.map((p) => `<p>"${html(p.en)}"</p>`).join('\n'),
    'phrases-es': () => WORDS.phrases.map((p) => `<p>"${html(p.es)}"</p>`).join('\n'),
};

/** The page with its words in: each <!--ice:name--> mark replaced by that section's markup. */
function fill(page) {
    return page.replace(/<!--ice:([a-z-]+)-->/g, (mark, name) => (PAGE[name] ? PAGE[name]() : mark));
}

/** One section as the API answers it: plain text, links and numbers as they are. */
const ANSWER = {
    rights: () => WORDS.rights.map((r) => ({ title: r.title, text: plain(r.text) })),
    donts: () => WORDS.donts.map((r) => ({ title: r.title, text: plain(r.text) })),
    scenarios: () => WORDS.scenarios.map((s) => ({ title: s.title, steps: s.steps.map(plain) })),
    checklist: () => WORDS.checklist.map((r) => ({ title: r.title, text: plain(r.text) })),
    card: () => ({ title: WORDS.card.title, lines: [...WORDS.card.lines], blanks: [...WORDS.card.blanks] }),
    hotlines: () => WORDS.hotlines.map((h) => ({
        name: h.name, label: h.label, ...(h.href.startsWith('tel:') ? { phone: h.href.slice(4) } : { url: h.href }), ...(h.note && { note: h.note }),
    })),
    legal: () => WORDS.legal.map((l) => ({ name: l.name, url: l.href })),
    apps: () => WORDS.apps.map((a) => ({ name: a.name, text: a.text, languages: [...a.languages] })),
    phrases: () => WORDS.phrases.map((p) => ({ en: p.en, es: p.es })),
};

/** The run API's engine: { section } or every section, with the page's notice. */
function ice({ section } = {}) {
    const names = section ? [section] : SECTIONS;
    return { data: { notice: plain(WORDS.notice), sections: Object.fromEntries(names.map((n) => [n, ANSWER[n]()])) } };
}

module.exports = { WORDS, SECTIONS, fill, ice, plain };
