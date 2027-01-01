// ═══════════════════════════════════════════════════════════════
// Text.OpenVibe — the words of the Spanish phrasebook and the Mexican slang dictionary.
//
// spanish.html and slang.html load this file and show its lists; server/engines.js requires it for the
// tools API (ADR-027), so a search by API finds what the page's search box finds. Like text-engine.js it
// is pure (no DOM, no network) and runs unchanged in Node.
// ═══════════════════════════════════════════════════════════════
(function (root) {
'use strict';

// ── Spanish and English: everyday phrases (spanish.openvibe.tools) ──
const PHRASES = [
    // ── Greetings & Basics ──
    { cat: 'Greetings', en: 'Hello', es: 'Hola', pron: 'OH-lah' },
    { cat: 'Greetings', en: 'Good morning', es: 'Buenos días', pron: 'BWEH-nos DEE-as' },
    { cat: 'Greetings', en: 'Good afternoon', es: 'Buenas tardes', pron: 'BWEH-nas TAR-des' },
    { cat: 'Greetings', en: 'Good evening / Good night', es: 'Buenas noches', pron: 'BWEH-nas NO-ches' },
    { cat: 'Greetings', en: 'How are you?', es: '¿Cómo estás?', pron: 'KOH-mo es-TAS' },
    { cat: 'Greetings', en: "I'm fine, thank you", es: 'Estoy bien, gracias', pron: 'es-TOY bee-EN, GRAH-see-as' },
    { cat: 'Greetings', en: 'What is your name?', es: '¿Cómo te llamas?', pron: 'KOH-mo teh YAH-mas' },
    { cat: 'Greetings', en: 'My name is…', es: 'Me llamo…', pron: 'meh YAH-mo' },
    { cat: 'Greetings', en: 'Nice to meet you', es: 'Mucho gusto', pron: 'MOO-cho GOOS-toh' },
    { cat: 'Greetings', en: 'Goodbye', es: 'Adiós', pron: 'ah-dee-OHS' },
    { cat: 'Greetings', en: 'See you later', es: 'Hasta luego', pron: 'AH-stah LWEH-go' },
    { cat: 'Greetings', en: 'Please', es: 'Por favor', pron: 'por fah-VOR' },
    { cat: 'Greetings', en: 'Thank you', es: 'Gracias', pron: 'GRAH-see-as' },
    { cat: 'Greetings', en: 'Thank you very much', es: 'Muchas gracias', pron: 'MOO-chas GRAH-see-as' },
    { cat: 'Greetings', en: "You're welcome", es: 'De nada', pron: 'deh NAH-dah' },
    { cat: 'Greetings', en: 'Excuse me / Sorry', es: 'Disculpe / Perdón', pron: 'dees-KOOL-peh / per-DOHN' },
    { cat: 'Greetings', en: 'Yes', es: 'Sí', pron: 'SEE' },
    { cat: 'Greetings', en: 'No', es: 'No', pron: 'NOH' },

    // ── Survival / Getting By ──
    { cat: 'Survival', en: 'I don\'t speak Spanish', es: 'No hablo español', pron: 'no AH-blo es-pahn-YOL' },
    { cat: 'Survival', en: 'Do you speak English?', es: '¿Hablas inglés?', pron: 'AH-blas een-GLES' },
    { cat: 'Survival', en: 'I don\'t understand', es: 'No entiendo', pron: 'no en-tee-EN-doh' },
    { cat: 'Survival', en: 'Can you repeat that?', es: '¿Puede repetir?', pron: 'PWEH-deh reh-peh-TEER' },
    { cat: 'Survival', en: 'Speak more slowly, please', es: 'Hable más despacio, por favor', pron: 'AH-bleh mas des-PAH-see-oh' },
    { cat: 'Survival', en: 'How much does it cost?', es: '¿Cuánto cuesta?', pron: 'KWAN-toh KWES-tah' },
    { cat: 'Survival', en: 'Where is the bathroom?', es: '¿Dónde está el baño?', pron: 'DOHN-deh es-TAH el BAHN-yoh' },
    { cat: 'Survival', en: 'I need help', es: 'Necesito ayuda', pron: 'neh-seh-SEE-toh ah-YOO-dah' },
    { cat: 'Survival', en: 'Where is…?', es: '¿Dónde está…?', pron: 'DOHN-deh es-TAH' },
    { cat: 'Survival', en: 'I\'m lost', es: 'Estoy perdido/a', pron: 'es-TOY per-DEE-doh/dah' },
    { cat: 'Survival', en: 'Can you help me?', es: '¿Me puede ayudar?', pron: 'meh PWEH-deh ah-yoo-DAR' },
    { cat: 'Survival', en: 'I\'m looking for…', es: 'Estoy buscando…', pron: 'es-TOY boos-KAHN-doh' },

    // ── Emergency ──
    { cat: 'Emergency', en: 'Help!', es: '¡Ayuda!', pron: 'ah-YOO-dah' },
    { cat: 'Emergency', en: 'Call the police', es: 'Llame a la policía', pron: 'YAH-meh ah lah poh-lee-SEE-ah' },
    { cat: 'Emergency', en: 'Call an ambulance', es: 'Llame una ambulancia', pron: 'YAH-meh OO-nah am-boo-LAN-see-ah' },
    { cat: 'Emergency', en: 'I need a doctor', es: 'Necesito un doctor', pron: 'neh-seh-SEE-toh oon dok-TOR' },
    { cat: 'Emergency', en: 'It\'s an emergency', es: 'Es una emergencia', pron: 'es OO-nah eh-mer-HEN-see-ah' },
    { cat: 'Emergency', en: 'I\'m hurt / I\'m sick', es: 'Estoy herido/a / Estoy enfermo/a', pron: 'es-TOY eh-REE-doh / en-FER-moh' },
    { cat: 'Emergency', en: 'Fire!', es: '¡Fuego!', pron: 'FWEH-goh' },
    { cat: 'Emergency', en: 'I want to call a lawyer', es: 'Quiero llamar a un abogado', pron: 'kee-EH-roh yah-MAR ah oon ah-boh-GAH-doh' },
    { cat: 'Emergency', en: 'I have the right to remain silent', es: 'Tengo el derecho a guardar silencio', pron: 'TEN-go el deh-REH-cho ah gwar-DAR see-LEN-see-oh' },
    { cat: 'Emergency', en: 'I do not consent to a search', es: 'No doy mi consentimiento para un registro', pron: 'no doy mee kon-sen-tee-mee-EN-toh PAH-rah oon reh-HEES-troh' },

    // ── Food & Dining ──
    { cat: 'Food', en: 'I\'m hungry', es: 'Tengo hambre', pron: 'TEN-go AHM-breh' },
    { cat: 'Food', en: 'I\'m thirsty', es: 'Tengo sed', pron: 'TEN-go SED' },
    { cat: 'Food', en: 'Water', es: 'Agua', pron: 'AH-gwah' },
    { cat: 'Food', en: 'Beer', es: 'Cerveza', pron: 'ser-VEH-sah' },
    { cat: 'Food', en: 'The check, please', es: 'La cuenta, por favor', pron: 'lah KWEN-tah, por fah-VOR' },
    { cat: 'Food', en: 'It\'s delicious', es: 'Está delicioso', pron: 'es-TAH deh-lee-see-OH-soh' },
    { cat: 'Food', en: 'No spicy, please', es: 'Sin picante, por favor', pron: 'seen pee-KAHN-teh' },
    { cat: 'Food', en: 'Extra spicy, please', es: 'Muy picante, por favor', pron: 'MOO-ee pee-KAHN-teh' },
    { cat: 'Food', en: 'A table for two', es: 'Una mesa para dos', pron: 'OO-nah MEH-sah PAH-rah dohs' },
    { cat: 'Food', en: 'What do you recommend?', es: '¿Qué recomienda?', pron: 'keh reh-koh-mee-EN-dah' },
    { cat: 'Food', en: 'To go / Takeout', es: 'Para llevar', pron: 'PAH-rah yeh-VAR' },
    { cat: 'Food', en: 'Breakfast', es: 'Desayuno', pron: 'deh-sah-YOO-noh' },
    { cat: 'Food', en: 'Lunch', es: 'Comida / Almuerzo', pron: 'koh-MEE-dah / al-MWER-soh' },
    { cat: 'Food', en: 'Dinner', es: 'Cena', pron: 'SEH-nah' },

    // ── Numbers ──
    { cat: 'Numbers', en: 'One / Two / Three', es: 'Uno / Dos / Tres', pron: 'OO-noh / DOHS / TRES' },
    { cat: 'Numbers', en: 'Four / Five / Six', es: 'Cuatro / Cinco / Seis', pron: 'KWAH-troh / SEEN-koh / SAYS' },
    { cat: 'Numbers', en: 'Seven / Eight / Nine / Ten', es: 'Siete / Ocho / Nueve / Diez', pron: 'see-EH-teh / OH-cho / NWEH-veh / dee-ES' },
    { cat: 'Numbers', en: 'Twenty', es: 'Veinte', pron: 'VAYN-teh' },
    { cat: 'Numbers', en: 'Fifty', es: 'Cincuenta', pron: 'seen-KWEN-tah' },
    { cat: 'Numbers', en: 'One hundred', es: 'Cien', pron: 'see-EN' },
    { cat: 'Numbers', en: 'One thousand', es: 'Mil', pron: 'MEEL' },

    // ── Work ──
    { cat: 'Work', en: 'I\'m looking for work', es: 'Estoy buscando trabajo', pron: 'es-TOY boos-KAHN-doh trah-BAH-ho' },
    { cat: 'Work', en: 'What time do I start?', es: '¿A qué hora empiezo?', pron: 'ah keh OH-rah em-pee-EH-soh' },
    { cat: 'Work', en: 'How much do you pay?', es: '¿Cuánto pagan?', pron: 'KWAN-toh PAH-gan' },
    { cat: 'Work', en: 'I can do that', es: 'Yo puedo hacer eso', pron: 'yoh PWEH-doh ah-SER EH-soh' },
    { cat: 'Work', en: 'Day off', es: 'Día libre', pron: 'DEE-ah LEE-breh' },
    { cat: 'Work', en: 'Boss', es: 'Jefe / Jefa', pron: 'HEH-feh / HEH-fah' },
    { cat: 'Work', en: 'I finished', es: 'Ya terminé', pron: 'yah ter-mee-NEH' },

    // ── Transportation ──
    { cat: 'Transport', en: 'Where is the bus stop?', es: '¿Dónde está la parada de autobús?', pron: 'DOHN-deh es-TAH lah pah-RAH-dah deh ow-toh-BOOS' },
    { cat: 'Transport', en: 'How do I get to…?', es: '¿Cómo llego a…?', pron: 'KOH-mo YEH-go ah' },
    { cat: 'Transport', en: 'Turn left / Turn right', es: 'Gire a la izquierda / Gire a la derecha', pron: 'HEE-reh ah lah ees-kee-ER-dah / deh-REH-chah' },
    { cat: 'Transport', en: 'Go straight', es: 'Siga derecho', pron: 'SEE-gah deh-REH-cho' },
    { cat: 'Transport', en: 'How far is it?', es: '¿Qué tan lejos está?', pron: 'keh tan LEH-hos es-TAH' },
    { cat: 'Transport', en: 'Stop here, please', es: 'Pare aquí, por favor', pron: 'PAH-reh ah-KEE' },

    // ── Time & Days ──
    { cat: 'Time', en: 'What time is it?', es: '¿Qué hora es?', pron: 'keh OH-rah es' },
    { cat: 'Time', en: 'Today / Tomorrow / Yesterday', es: 'Hoy / Mañana / Ayer', pron: 'OY / mahn-YAH-nah / ah-YER' },
    { cat: 'Time', en: 'Monday / Tuesday / Wednesday', es: 'Lunes / Martes / Miércoles', pron: 'LOO-nes / MAR-tes / mee-ER-koh-les' },
    { cat: 'Time', en: 'Thursday / Friday', es: 'Jueves / Viernes', pron: 'HWEH-ves / vee-ER-nes' },
    { cat: 'Time', en: 'Saturday / Sunday', es: 'Sábado / Domingo', pron: 'SAH-bah-doh / doh-MEEN-goh' },
    { cat: 'Time', en: 'Morning / Afternoon / Night', es: 'Mañana / Tarde / Noche', pron: 'mahn-YAH-nah / TAR-deh / NO-cheh' },

    // ── Family ──
    { cat: 'Family', en: 'Mother / Father', es: 'Madre (Mamá) / Padre (Papá)', pron: 'MAH-dreh (mah-MAH) / PAH-dreh (pah-PAH)' },
    { cat: 'Family', en: 'Son / Daughter', es: 'Hijo / Hija', pron: 'EE-hoh / EE-hah' },
    { cat: 'Family', en: 'Brother / Sister', es: 'Hermano / Hermana', pron: 'er-MAH-noh / er-MAH-nah' },
    { cat: 'Family', en: 'Husband / Wife', es: 'Esposo / Esposa', pron: 'es-POH-soh / es-POH-sah' },
    { cat: 'Family', en: 'Children', es: 'Hijos / Niños', pron: 'EE-hos / NEEN-yos' },
    { cat: 'Family', en: 'Grandmother / Grandfather', es: 'Abuela / Abuelo', pron: 'ah-BWEH-lah / ah-BWEH-loh' },

    // ── Expressions ──
    { cat: 'Expressions', en: "What's up? (informal)", es: '¿Qué onda?', pron: 'keh OHN-dah' },
    { cat: 'Expressions', en: 'Cool / Awesome', es: '¡Qué chido! / ¡Qué padre!', pron: 'keh CHEE-doh / keh PAH-dreh' },
    { cat: 'Expressions', en: 'No way!', es: '¡No manches!', pron: 'no MAHN-ches' },
    { cat: 'Expressions', en: 'Cheers!', es: '¡Salud!', pron: 'sah-LOOD' },
    { cat: 'Expressions', en: 'Bless you (after a sneeze)', es: '¡Salud!', pron: 'sah-LOOD' },
    { cat: 'Expressions', en: 'Happy birthday!', es: '¡Feliz cumpleaños!', pron: 'feh-LEES koom-pleh-AHN-yos' },
    { cat: 'Expressions', en: 'I love you', es: 'Te quiero / Te amo', pron: 'teh kee-EH-roh / teh AH-moh' },
    { cat: 'Expressions', en: "Let's go!", es: '¡Vámonos!', pron: 'VAH-moh-nos' },
    { cat: 'Expressions', en: "That's life", es: 'Así es la vida', pron: 'ah-SEE es lah VEE-dah' },
];
// ── Mexican slang (slang.openvibe.tools) ──
const SLANG = [
    // ── A ──
    { word: 'Aguas', pron: 'AH-gwas', meaning: 'Watch out! Be careful! Originally a warning shout when emptying chamber pots from windows.', example: { es: '¡Aguas con el escalón!', en: 'Watch out for the step!' }, vibes: ['casual'] },
    { word: 'A huevo', pron: 'ah WEH-voh', meaning: 'Hell yeah! Absolutely! Strong agreement or affirmation.', example: { es: '¿Vienes a la fiesta? —¡A huevo!', en: 'Coming to the party? —Hell yeah!' }, vibes: ['vulgar', 'street'] },
    { word: 'A poco', pron: 'ah POH-koh', meaning: 'Really? No way! Used to express disbelief or surprise.', example: { es: '¿A poco te corrieron? ¡No mames!', en: 'They really fired you? No way!' }, vibes: ['casual'] },
    { word: 'A toda madre', pron: 'ah TOH-dah MAH-dreh', meaning: 'Awesome, excellent, the best. Can be abbreviated as ATM.', example: { es: 'La fiesta estuvo a toda madre.', en: 'The party was awesome.' }, vibes: ['casual', 'vulgar'] },

    // ── B ──
    { word: 'Bronca', pron: 'BRON-kah', meaning: 'Problem, fight, trouble. "No hay bronca" = "No problem."', example: { es: 'No hay bronca, carnal. Yo te ayudo.', en: "No problem, bro. I'll help you." }, vibes: ['casual'] },
    { word: 'Buena onda', pron: 'BWEH-nah OHN-dah', meaning: 'Good vibes, cool person, chill. One of the most important phrases in Mexican Spanish.', example: { es: 'Tu jefa es muy buena onda.', en: 'Your mom is really cool.' }, vibes: ['friendly'] },

    // ── C ──
    { word: 'Cabrón / Cabrona', pron: 'kah-BROHN / kah-BROH-nah', meaning: 'Can mean badass, tough, jerk, or dude — completely context-dependent. Among friends = respect. Otherwise = insult.', example: { es: '¡Eres un cabrón! ¡Ganaste otra vez!', en: 'You beast! You won again!' }, vibes: ['vulgar', 'street'] },
    { word: 'Caguama', pron: 'kah-GWAH-mah', meaning: 'A 40oz (1.2L) beer bottle. Named after the sea turtle for its size. Essential Mexican cultural artifact.', example: { es: 'Vamos por unas caguamas a la tienda.', en: "Let's go grab some 40s from the store." }, vibes: ['casual', 'funny'] },
    { word: 'Carnal', pron: 'kar-NAL', meaning: 'Bro, blood brother, close friend. From "carne" (flesh) — someone who is your people.', example: { es: '¿Qué onda, carnal? ¿Cómo has estado?', en: "What's up, bro? How you been?" }, vibes: ['friendly', 'street'] },
    { word: 'Chafa', pron: 'CHAH-fah', meaning: 'Cheap, crappy, low quality, bootleg.', example: { es: 'No compres eso, está bien chafa.', en: "Don't buy that, it's really crappy." }, vibes: ['casual'] },
    { word: 'Chamba', pron: 'CHAHM-bah', meaning: 'Work, job, hustle. "Chambear" = to work.', example: { es: 'Ya me voy a la chamba.', en: "I'm heading to work." }, vibes: ['casual'] },
    { word: 'Chela', pron: 'CHEH-lah', meaning: 'Beer. One of the most common Mexican slang words.', example: { es: '¿Echamos unas chelas después del trabajo?', en: 'Wanna grab some beers after work?' }, vibes: ['casual', 'friendly'] },
    { word: 'Chido / Chida', pron: 'CHEE-doh / CHEE-dah', meaning: 'Cool, awesome, great. The quintessential Mexican word for something good.', example: { es: '¡Qué chido tu carro nuevo, güey!', en: 'Your new car is sick, dude!' }, vibes: ['friendly', 'casual'] },
    { word: 'Chingar', pron: 'cheen-GAR', meaning: 'Mexico\'s most versatile verb. Can mean to annoy, to mess up, to fight, to drink, or used in "chingón" (badass) and many more. Context is everything.', example: { es: 'No me chingues, estoy ocupado.', en: "Don't bother me, I'm busy." }, vibes: ['vulgar', 'street'] },
    { word: 'Chingón / Chingona', pron: 'cheen-GOHN / cheen-GOH-nah', meaning: 'Badass, amazing, incredibly good at something. Despite vulgar origins, used widely as high praise.', example: { es: 'La comida de tu abuela está bien chingona.', en: "Your grandma's food is amazing." }, vibes: ['vulgar', 'street'] },
    { word: 'Compa', pron: 'KOHM-pah', meaning: 'Short for "compadre" — buddy, pal, homie.', example: { es: 'Ese es mi compa desde la primaria.', en: "That's my buddy since elementary school." }, vibes: ['friendly'] },
    { word: 'Crudo / Cruda', pron: 'KROO-doh / KROO-dah', meaning: 'Hungover. Literally "raw." Also "la cruda" = the hangover itself.', example: { es: 'No puedo trabajar hoy, ando bien crudo.', en: "I can't work today, I'm super hungover." }, vibes: ['casual', 'funny'] },
    { word: 'Cuate', pron: 'KWAH-teh', meaning: 'Friend, buddy, dude. Originally Nahuatl for "twin."', example: { es: 'Mis cuates vienen a cenar.', en: 'My buddies are coming over for dinner.' }, vibes: ['friendly'] },

    // ── D ──
    { word: 'Desmadre', pron: 'des-MAH-dreh', meaning: 'A total mess, chaos, wild party, disaster. "Hacer desmadre" = to cause chaos / party hard.', example: { es: 'La fiesta se convirtió en un desmadre.', en: 'The party turned into total chaos.' }, vibes: ['vulgar', 'funny'] },

    // ── E ──
    { word: 'Está cañón', pron: 'es-TAH kahn-YOHN', meaning: 'It\'s intense, difficult, or hardcore. Like saying "that\'s heavy."', example: { es: 'El examen está cañón, estudia mucho.', en: 'The exam is brutal, study hard.' }, vibes: ['casual'] },

    // ── F ──
    { word: 'Feria', pron: 'FEH-ree-ah', meaning: 'Money, cash. Not the fair/festival meaning — straight up "dinero."', example: { es: 'No traigo feria. ¿Me prestas?', en: "I don't have cash. Can you lend me some?" }, vibes: ['casual', 'street'] },
    { word: 'Fresa', pron: 'FREH-sah', meaning: 'Preppy, snobby, bougie. Someone stuck-up who thinks they\'re better than everyone.', example: { es: 'No seas fresa, vamos a los tacos de la esquina.', en: "Don't be bougie, let's go to the corner taco stand." }, vibes: ['casual', 'funny'] },

    // ── G ──
    { word: 'Gacho / Gacha', pron: 'GAH-cho / GAH-chah', meaning: 'Mean, ugly, shitty, not cool. The opposite of "chido."', example: { es: 'No seas gacho, invítame.', en: "Don't be mean, invite me." }, vibes: ['casual'] },
    { word: 'Güey / Wey', pron: 'WEH', meaning: 'Dude, bro, man. The most used word in Mexican Spanish. Can be used for anyone. Originally meant "ox" (stupid), now just means "person."', example: { es: '¡No mames, güey! ¿Neta?', en: 'No way, dude! For real?' }, vibes: ['casual', 'friendly'] },

    // ── H ──
    { word: 'Huevón / Huevona', pron: 'weh-VOHN / weh-VOH-nah', meaning: 'Lazy person. From "huevos" (eggs/balls) — someone sitting on their eggs doing nothing.', example: { es: 'No seas huevón, levántate ya.', en: "Don't be lazy, get up already." }, vibes: ['vulgar', 'funny'] },

    // ── J ──
    { word: 'Jefe / Jefa', pron: 'HEH-feh / HEH-fah', meaning: 'Dad / Mom. Literally "boss" but used affectionately for parents.', example: { es: 'Voy a casa de mis jefes para la comida.', en: "I'm going to my parents' house for dinner." }, vibes: ['friendly', 'affection'] },

    // ── L ──
    { word: 'La neta', pron: 'la NEH-tah', meaning: 'The truth, for real, honestly. Can mean both "the truth is…" and "for real?"', example: { es: 'La neta, tu mole está mejor que el de mi mamá.', en: 'Honestly, your mole is better than my mom\'s.' }, vibes: ['casual'] },
    { word: 'Lana', pron: 'LAH-nah', meaning: 'Money, cash. Literally "wool." One of many Mexican words for money.', example: { es: 'Necesito lana para la renta.', en: 'I need money for rent.' }, vibes: ['casual'] },

    // ── M ──
    { word: 'Maje', pron: 'MAH-heh', meaning: 'Fool, sucker, gullible person. "Hacerle al maje" = to play dumb.', example: { es: 'No te hagas el maje, tú sabes qué pasó.', en: "Don't play dumb, you know what happened." }, vibes: ['casual', 'funny'] },
    { word: 'Mala copa', pron: 'MAH-lah KOH-pah', meaning: 'Someone who gets aggressive or annoying when drunk.', example: { es: 'No lo invites, es bien mala copa.', en: "Don't invite him, he's a mean drunk." }, vibes: ['casual'] },
    { word: 'Mande', pron: 'MAHN-deh', meaning: 'Pardon? What did you say? Used instead of "¿Qué?" which is considered rude. Shows good Mexican manners.', example: { es: '—Juan, ven acá. —¿Mande?', en: '—Juan, come here. —Pardon?' }, vibes: ['friendly'] },
    { word: 'Morro / Morra', pron: 'MOH-rro / MOH-rrah', meaning: 'Kid, young person, teenager. Also used for boyfriend/girlfriend among young people.', example: { es: '¿Quién es esa morra? Está bonita.', en: "Who's that girl? She's cute." }, vibes: ['casual', 'street'] },

    // ── N ──
    { word: 'Naco / Naca', pron: 'NAH-koh / NAH-kah', meaning: 'Tacky, lowbrow, classless. Can be offensive — be careful with this one.', example: { es: 'Esas luces de Navidad se ven bien nacas.', en: 'Those Christmas lights look really tacky.' }, vibes: ['casual'] },
    { word: 'Neta', pron: 'NEH-tah', meaning: 'For real, seriously, truthfully. "¿Neta?" = "Really/For real?"', example: { es: '¿Neta güey? ¡No lo puedo creer!', en: 'For real, dude? I can\'t believe it!' }, vibes: ['casual'] },
    { word: 'No manches', pron: 'no MAHN-ches', meaning: 'No way! You\'re kidding! The polite version of "no mames." Safe for all audiences.', example: { es: '¡No manches! ¿Te ganaste la lotería?', en: 'No way! You won the lottery?' }, vibes: ['casual', 'friendly'] },
    { word: 'No mames', pron: 'no MAH-mes', meaning: 'No f***ing way! Stronger version of "no manches." Universal Mexican expression of shock, disbelief, or protest.', example: { es: '¡No mames! ¡Me cobraron 500 pesos por un taco!', en: 'No f***ing way! They charged me 500 pesos for a taco!' }, vibes: ['vulgar', 'street'] },
    { word: 'Nomas', pron: 'NOH-mas', meaning: 'Just, only. Short for "nada más." Super common filler.', example: { es: 'Ando nomás viendo.', en: "I'm just looking." }, vibes: ['casual'] },

    // ── O ──
    { word: 'Órale', pron: 'OH-rah-leh', meaning: 'All-purpose exclamation — can mean "hell yeah," "come on," "alright," "wow," or "let\'s do it" depending on tone.', example: { es: '¿Vamos por tacos? —¡Órale!', en: "Let's go get tacos? —Let's go!" }, vibes: ['casual', 'friendly'] },

    // ── P ──
    { word: 'Padre', pron: 'PAH-dreh', meaning: 'Cool, awesome, great. "¡Qué padre!" is one of the most Mexican ways to say "how cool."', example: { es: '¡Qué padre tu playera, güey!', en: 'Your shirt is so cool, dude!' }, vibes: ['friendly', 'casual'] },
    { word: 'Peda', pron: 'PEH-dah', meaning: 'Drinking party, getting drunk. "Ponerse peda" = to get drunk.', example: { es: 'Ayer nos pusimos una peda bien loca.', en: 'We got so hammered last night.' }, vibes: ['casual', 'vulgar'] },
    { word: 'Pedo', pron: 'PEH-doh', meaning: 'Problem, situation, or drunk — extremely versatile. "¿Qué pedo?" = "What\'s up?/What\'s the deal?" "Andar pedo" = to be drunk.', example: { es: '¿Qué pedo, güey? ¿Por qué no viniste?', en: "What's the deal, dude? Why didn't you come?" }, vibes: ['vulgar', 'casual'] },
    { word: 'Pinche', pron: 'PEEN-cheh', meaning: 'F***ing, damn. Intensifier used before nouns. Vulgar but extremely common.', example: { es: '¡Pinche calor! Está de la chingada.', en: 'This f***ing heat! It\'s unbearable.' }, vibes: ['vulgar', 'street'] },
    { word: 'Pisto', pron: 'PEES-toh', meaning: 'Alcohol, booze, drinks. "Echarse un pisto" = to have a drink.', example: { es: '¿Quieres ir por un pisto?', en: 'Want to go get a drink?' }, vibes: ['casual'] },

    // ── Q ──
    { word: 'Qué onda', pron: 'keh OHN-dah', meaning: 'What\'s up? What\'s going on? The standard Mexican greeting among friends.', example: { es: 'Hey, ¿qué onda? ¿Todo bien?', en: "Hey, what's up? Everything good?" }, vibes: ['casual', 'friendly'] },
    { word: 'Qué poca', pron: 'keh POH-kah', meaning: 'That\'s messed up, that\'s cold, how could you. Short for "qué poca madre."', example: { es: 'Le quitó el novio a su amiga. ¡Qué poca!', en: 'She stole her friend\'s boyfriend. That\'s cold!' }, vibes: ['casual'] },

    // ── R ──
    { word: 'Rajarse', pron: 'rah-HAR-seh', meaning: 'To chicken out, to bail, to flake. "No te rajes" = "don\'t bail on me."', example: { es: 'Dijiste que ibas a venir. ¡No te rajes!', en: "You said you were coming. Don't flake!" }, vibes: ['casual'] },
    { word: 'Rata', pron: 'RAH-tah', meaning: 'Thief, snitch, or stingy person. Literally "rat."', example: { es: 'Cuidado con tu teléfono, aquí hay mucha rata.', en: 'Watch your phone, there are a lot of thieves here.' }, vibes: ['casual', 'street'] },
    { word: 'Reventón', pron: 'reh-ven-TOHN', meaning: 'Big party, blowout. When the party is going to be legendary.', example: { es: 'El sábado va a ser un reventón en casa de Luis.', en: "Saturday's going to be a blowout at Luis's place." }, vibes: ['casual', 'funny'] },

    // ── S ──
    { word: 'Simón', pron: 'see-MOHN', meaning: 'Yeah, yep, that\'s right. Slang alternative to "sí."', example: { es: '¿Vas a ir mañana? —Simón, ahí nos vemos.', en: "You going tomorrow? —Yeah, see you there." }, vibes: ['casual', 'friendly'] },

    // ── T ──
    { word: 'Tener huevos', pron: 'teh-NER WEH-vos', meaning: 'To have balls / courage. "¡Échale huevos!" = "Go hard! Give it your all!"', example: { es: '¡Échale huevos al examen!', en: 'Give that exam everything you\'ve got!' }, vibes: ['vulgar'] },
    { word: 'Tirar la onda', pron: 'tee-RAR lah OHN-dah', meaning: 'To flirt, to hit on someone, to make a move.', example: { es: '¿Viste cómo le tiraba la onda a la mesera?', en: 'Did you see how he was hitting on the waitress?' }, vibes: ['casual', 'funny'] },
    { word: 'Transa', pron: 'TRAHN-sah', meaning: 'Scammer, con artist, dishonest person. Also an adjective: "muy transa" = very shady.', example: { es: 'No compres ahí, el señor es bien transa.', en: "Don't buy there, the guy is a total scammer." }, vibes: ['casual', 'street'] },

    // ── V ──
    { word: 'Valedores', pron: 'vah-leh-DOH-res', meaning: 'Homies, friends, people you\'re ride or die with.', example: { es: 'Ahí vienen mis valedores.', en: 'Here come my homies.' }, vibes: ['friendly', 'street'] },
    { word: 'Verga', pron: 'VER-gah', meaning: 'Dick. But used in countless expressions: "a la verga" (wow/get out), "de la verga" (terrible/awesome), "me vale verga" (I don\'t give a f***). Extremely vulgar, extremely common.', example: { es: '¡A la verga! ¡Qué golazo!', en: 'Holy sh*t! What a goal!' }, vibes: ['vulgar', 'street'] },
    { word: 'Vete a la fregada', pron: 'VEH-teh ah lah freh-GAH-dah', meaning: 'Go to hell / Get lost. The politer cousin of "vete a la chingada."', example: { es: 'Si no te gusta, vete a la fregada.', en: "If you don't like it, get lost." }, vibes: ['vulgar'] },

    // ── Food slang ──
    { word: 'Antojitos', pron: 'an-toh-HEE-tos', meaning: 'Street food snacks / Mexican appetizers. Literally "little cravings." Tacos, elotes, esquites, tlayudas, etc.', example: { es: 'Vamos por unos antojitos al mercado.', en: "Let's go get some street food at the market." }, vibes: ['friendly'] },
    { word: 'Birria', pron: 'BEE-rree-ah', meaning: 'Slow-cooked spiced meat stew (traditionally goat, now often beef). Also slang for something messy or poorly done.', example: { es: '¿Ya probaste los tacos de birria del nuevo lugar?', en: 'Have you tried the birria tacos from the new place?' }, vibes: ['friendly'] },
    { word: 'Botanear', pron: 'boh-tah-neh-AR', meaning: 'To snack, to munch. "Botana" = snacks/appetizers, especially with drinking.', example: { es: 'Trae unas papitas para botanear.', en: 'Bring some chips to snack on.' }, vibes: ['casual', 'friendly'] },
    { word: 'Changarro', pron: 'chan-GAH-rro', meaning: 'Small business, street stall, little shop. Mom-and-pop operation.', example: { es: 'Mi tío tiene un changarro de tacos afuera del estadio.', en: 'My uncle has a little taco stand outside the stadium.' }, vibes: ['casual'] },
];
const PHRASE_CATEGORIES = [...new Set(PHRASES.map(p => p.cat))];
const SLANG_VIBES = [...new Set(SLANG.flatMap(s => s.vibes))].sort();

const has = (needle, ...fields) => fields.some(f => f.toLowerCase().includes(needle));

/** The phrases the page shows for a search and a category ('all' or none: every category). */
function findPhrases({ q = '', category = 'all' } = {}) {
    const needle = String(q).toLowerCase().trim();
    return PHRASES.filter(p => (!category || category === 'all' || p.cat === category)
        && (!needle || has(needle, p.en, p.es, p.pron)));
}

/** The slang entries the page shows for a search, a vibe and a first letter ('all' or none: any). */
function findSlang({ q = '', vibe = 'all', letter = 'all' } = {}) {
    const needle = String(q).toLowerCase().trim();
    const first = !letter || letter === 'all' ? '' : String(letter).toUpperCase();
    return SLANG.filter(s => (!vibe || vibe === 'all' || s.vibes.includes(vibe))
        && (!first || s.word[0].toUpperCase() === first)
        && (!needle || has(needle, s.word, s.meaning, s.example.es, s.example.en)));
}

const PhraseOpenVibeEngine = { PHRASES, SLANG, PHRASE_CATEGORIES, SLANG_VIBES, findPhrases, findSlang };

if (typeof module !== 'undefined' && module.exports) module.exports = PhraseOpenVibeEngine;
else root.PhraseOpenVibeEngine = PhraseOpenVibeEngine;
})(typeof window !== 'undefined' ? window : this);
