import { describe, expect, test } from 'bun:test';
import { NOTCH_PEOPLE_READ_MORE, NOTCH_PEOPLE_READ_PEOPLE, NOTCH_PEOPLE_READ_SAID_MAX, NOTCH_PEOPLE_READ_SYSTEM, peopleIndirect, peopleNameReserved, peopleNamed, peopleReadMessages, peopleOtherSurname, peopleReadParse, peopleStranger } from './people-read.ts';
import { PEER_FILE_WHAT_MAX } from '../peers/notes.ts';

const PEOPLE = [{ name: 'Leo Rossi' }, { name: 'Anna Bianchi' }, { name: 'Will Hart' }, { name: 'Leo Marchetti' }];
const TWO = [{ name: 'Leo' }, { name: 'Anna Bianchi' }];

describe('who a sentence names', () => {
  test('a whole name, or a first name that only one of them has, however it is written down', () => {
    expect(peopleNamed('can you get me the logo from Anna', PEOPLE)).toEqual([1]);
    expect(peopleNamed('i need this from annas laptop', PEOPLE)).toEqual([1]);
    expect(peopleNamed("put it on Anna's Pillow", PEOPLE)).toEqual([1]);
    expect(peopleNamed('tell anna bianchi hi', PEOPLE)).toEqual([1]);
    expect(peopleNamed('tell Leo Rossi and Anna hi', PEOPLE)).toEqual([0, 1]);
    // Two of them are called Leo: "Leo" alone names neither.
    expect(peopleNamed('tell Leo hi', PEOPLE)).toEqual([]);
    expect(peopleNamed('tell Leo hi', TWO)).toEqual([0]);
  });

  test('a name inside another word names nobody, and a name that is also a word needs its capital', () => {
    expect(peopleNamed('Leopold wrote to me', TWO)).toEqual([]);
    expect(peopleNamed('the annals of the firm', TWO)).toEqual([]);
    expect(peopleNamed('will you remind me at five', PEOPLE)).toEqual([]);
    expect(peopleNamed('ask Will if he comes', PEOPLE)).toEqual([2]);
    expect(peopleNamed('what is the weather', PEOPLE)).toEqual([]);
    expect(peopleNamed('tell Leo hi', [])).toEqual([]);
  });
});

describe('a name that is nobody here, beside one that is', () => {
  test('said as a list with somebody here, it is somebody else', () => {
    for (const text of ['send Leo and Bob the deck', 'send Bob and Leo the deck', 'send the deck to Leo, Bob and Anna', 'tell Dana, Leo and Anna hi', 'ask Leo or Marco for it', 'send it to Leo and to Bob', 'get the deck from Leo and Dropbox']) {
      expect(peopleStranger(text, TWO)).toBe(true);
    }
  });

  test('people who are all here, a comma that is no list, and "and I" are not', () => {
    for (const text of ['tell Leo and Anna hi', 'send the deck to Leo, Anna Bianchi and Leo', 'tell Leo, Thursday works', 'tell Leo and I will come', 'Send Leo the deck', 'can you get me the logo from Leo', "give Leo's laptop and Anna's the file", 'tell Leo the deck and the Friday numbers are ready']) {
      expect(peopleStranger(text, TWO)).toBe(false);
    }
    expect(peopleStranger('send Leo and Bob the deck', [])).toBe(false);
  });
});

// The owner's review, 9 December 2026 (C18): a whole name that is nobody here is not somebody of its first name.
describe('a first name with another surname after it', () => {
  const HERE = [{ name: 'Leo Bianchi' }, { name: 'Anna' }, { name: 'Will Hart' }];
  test('is somebody else: "tell Leo Rossi hi" is not Leo Bianchi', () => {
    for (const text of ['tell Leo Rossi hi', 'send the deck to Leo Rossi', 'ask leo Rossi if he comes', "get the logo from Leo Rossi's laptop", 'tell Will Smith hi', 'let Leo Rossi know I am late',
      'send Leo Rossi the deck', 'please tell Leo Rossi that the deck is late',
      // Later in a list of them (the review of 9 December 2026).
      'tell Anna and Leo Rossi hi', 'send Anna, Will Hart and Leo Rossi the deck', 'let Anna and Leo Rossi know I am late', 'send the deck to Anna & Leo Rossi',
      // In small letters, as one types (the review of 9 December 2026), and an initial that is not his.
      'tell leo rossi hi', 'send leo rossi the deck', 'ask leo rossi if he comes', 'send the deck to leo rossi', 'tell Leo R. hi', 'send the deck to Leo R', 'tell Leo Bianchi-Rossi', 'ping Leo Verdi', 'message Leo Verdi.', 'ping leo verdi',
      // One more word after the name (the review of 9 December 2026), and joined surnames.
      "tell leo rossi i'm late", 'tell leo rossi please call me', 'tell leo rossi the meeting moved', 'send the deck to leo rossi now', 'send the deck to leo rossi and anna',
      'email leo rossi now', 'ask leo rossi to call me', 'remind leo rossi to pay', 'message leo rossi now', "send the deck to Leo D'Amico-Verdi",
      'tell leo rossi call me', "tell leo rossi we're late", 'tell leo rossi see you at 8', 'send leo rossi photos', 'send the deck to leo rossi by friday', 'tell leo rossi hey',
      'tell Leo Rossi hey', 'send the deck to Leo Rossi asap', 'send the deck to leo rossi tonight', 'send the deck to Leo Rossi-verdi',
      // A number, a quote or a dash after the name (the review of 9 December 2026).
      'tell leo rossi 8pm works', 'tell leo rossi - call me', 'tell leo rossi "call me"', 'tell leo rossi 2 minutes late', 'tell Leo Rossi 8pm works', 'tell Leo Rossi: call me',
      'tell Leo Rossi - call me', 'tell leo rossi:', 'tell Leo Smith-Ray hi', 'send the deck to Leo Smith-Ray', 'tell Leo Smith-Ray the deck is ready', 'tell Leo Rossi- call me',
      'tell Leo Rossi... call me', 'tell Leo Rossi; call me', 'tell Leo Rossi \u2014 call me', 'tell Leo Rossi\u2010 call me', 'tell Leo Rossi...call me']) {
      expect([text, peopleOtherSurname(text, HERE)]).toEqual([text, true]);
    }
  });
  test('their own surname, a first name alone, a word a message opens with, a day, or a word in small letters are not', () => {
    for (const text of ['tell Leo Bianchi hi', 'tell Leo hi', 'tell Leo Thanks for the deck', 'tell Leo Monday works', "tell Leo I'm late", 'tell Leo The review moved', 'tell Leo rossi is here',
      'tell Anna Rossi hi', 'tell Leo, Rossi called', 'will Smith come', 'Leo Bianchi and Anna',
      // The review of 9 December 2026: what a message opens with, and a name in the words of a word to somebody else.
      'tell Leo Happy birthday', "tell Leo Don't forget the deck", 'ask Leo Does Friday work', 'tell Leo Congrats on the launch', 'tell Leo Lunch is ready',
      'tell Anna I met Leo Rossi', 'tell Anna that Leo Rossi called', 'tell Anna I talked to Leo Rossi', 'let Anna know Leo Rossi is here',
      'tell Leo Congrats', 'tell Leo Stop', 'tell Anna and Leo Happy birthday',
      // A word that ends a word to him is what he is told (the review of 9 December 2026), and so is one in small letters.
      'tell Leo Ciao', 'tell Leo Grazie', 'tell Leo Nice', 'tell Leo Sure', 'tell Leo Bravo', 'tell leo ciao', 'tell Leo bring the deck', 'tell Leo B. hi', 'send the deck to leo now',
      // Words in small letters, joined words, and a letter with a number (the review of 9 December 2026).
      'tell Leo follow-up is tomorrow', 'tell Leo X-ray is fine', 'tell leo e-mail me', 'tell Leo Q3 is done', 'tell Leo V2 shipped', 'tell Leo meeting tomorrow', 'send Leo photos',
      'tell Leo Re-send it', 'tell Leo Check-in', 'tell Leo Co-op today', 'send Leo Follow-up the notes', 'tell Leo Pre-order the deck', 'tell Leo X-ray is fine']) {
      expect([text, peopleOtherSurname(text, HERE)]).toEqual([text, false]);
    }
    // Two people of one first name: that first name alone names neither, and is left to the rules for that.
    expect(peopleOtherSurname('tell Leo Rossi hi', [{ name: 'Leo Bianchi' }, { name: 'Leo Marchetti' }])).toBe(false);
    // The whole name of somebody here is nobody else.
    expect(peopleOtherSurname('tell Leo Rossi hi', [{ name: 'Leo Bianchi' }, { name: 'Leo Rossi' }])).toBe(false);
  });
});

describe('words that are about the reader, not to them', () => {
  test('a "he", a "his", a "to", an "if": they cannot go as they are', () => {
    for (const [verb, words] of [['tell', 'I love him'], ['tell', 'his deck is great'], ['tell', "she's late again"], ['tell', 'to call me'], ['tell', 'not to worry'], ['tell', 'about the review'], ['ask', 'if he is coming'], ['ask', 'whether Friday works'], ['ask', 'when the deck is ready'], ['ask', 'for an update'], ['ask', 'how the launch went'], ['message', "they're late"]] as const) {
      expect(peopleIndirect(verb, words)).toBe(true);
    }
  });

  test('words that are already said to the reader go as they are, with no model', () => {
    for (const [verb, words] of [['tell', 'hi'], ['tell', 'I love you'], ['tell', 'the review moved to Friday'], ['tell', 'the theme is fine'], ['tell', 'when the deck is ready I will send it'], ['ask', 'Thursday or Friday?'], ['ask', 'is the deck ready'], ['tell', ''], ['tell', 'thermal paste arrived']] as const) {
      expect(peopleIndirect(verb, words)).toBe(false);
    }
  });
});

describe('the question that is put to the model', () => {
  test('it carries the people by number and the sentence, and nothing else of the owner\'s', () => {
    const messages = peopleReadMessages('  can you   get me the logo\nfrom Leo ', TWO);
    expect(messages[0]).toEqual({ role: 'system', content: NOTCH_PEOPLE_READ_SYSTEM });
    expect(messages[1]).toEqual({ role: 'user', content: "Colleagues:\n1. Leo\n2. Anna Bianchi\n\nThe owner's sentence:\ncan you get me the logo from Leo" });
  });

  test('a long sentence and a long list are cut, and what cannot be seen does not travel', () => {
    const many = Array.from({ length: NOTCH_PEOPLE_READ_PEOPLE + 5 }, (_, at) => ({ name: `Person ${at}` }));
    const messages = peopleReadMessages(`tell Leo ${'x'.repeat(2000)}​\u0007`, many);
    const [list, sentence] = messages[1]!.content.split("\n\nThe owner's sentence:\n");
    expect(list!.split('\n').length).toBe(NOTCH_PEOPLE_READ_PEOPLE + 1);
    expect(sentence!.length).toBe(NOTCH_PEOPLE_READ_SAID_MAX);
    expect(messages[1]!.content).not.toMatch(/[​\u0007]/);
  });

  test('it says each kind, the turning to the reader, and that nothing is added', () => {
    for (const kind of ['"tell"', '"ask"', '"file-from"', '"file-to"', '"do"', '"time"', '"look"', '"none"']) expect(NOTCH_PEOPLE_READ_SYSTEM).toContain(kind);
    expect(NOTCH_PEOPLE_READ_SYSTEM).toContain('"tell Leo I love him" gives "I love you"');
    expect(NOTCH_PEOPLE_READ_SYSTEM).toContain('Add nothing that was not said');
  });
});

describe('what the model answered', () => {
  const said = 'can you tell Leo I love him';
  test('each form is read, with the people as places in the list', () => {
    expect(peopleReadParse('{"kind":"tell","to":[1],"words":"I love you"}', 2, said)).toEqual({ kind: 'tell', to: [0], words: 'I love you' });
    expect(peopleReadParse('```json\n{"kind":"ask","to":[2],"words":"Are you coming?"}\n```', 2, 'ask Anna if she is coming')).toEqual({ kind: 'ask', to: [1], words: 'Are you coming?' });
    expect(peopleReadParse('Here it is: {"kind":"do","to":[1],"words":"Restart the server."}', 2, "restart the server on Leo's laptop")).toEqual({ kind: 'do', to: [0], words: 'Restart the server.' });
    expect(peopleReadParse('{"kind":"file-from","to":[1],"what":"the logo"}', 2, said)).toEqual({ kind: 'file-from', to: [0], what: 'the logo' });
    expect(peopleReadParse('{"kind":"file-to","to":[1,2,1],"what":"the deck"}', 2, said)).toEqual({ kind: 'file-to', to: [0, 1], what: 'the deck' });
    expect(peopleReadParse('{"kind":"time","to":[1],"minutes":60}', 2, said)).toEqual({ kind: 'time', to: [0], minutes: 60 });
    expect(peopleReadParse('{"kind":"time","to":[1]}', 2, said)).toEqual({ kind: 'time', to: [0], minutes: 30 });
    expect(peopleReadParse('{"kind":"time","to":[1],"minutes":100000}', 2, said)).toEqual({ kind: 'time', to: [0], minutes: 30 });
    expect(peopleReadParse('{"kind":"look","to":[2]}', 2, said)).toEqual({ kind: 'look', to: [1] });
    expect(peopleReadParse('{"kind":"none"}', 2, said)).toEqual({ kind: 'none' });
  });

  test('anything that is none of the forms is no reading', () => {
    for (const raw of ['', 'I think it is a message.', '{"kind":"tell"', '[1,2]', '{"kind":"poem","to":[1],"words":"x"}', '{"kind":"tell","words":"hi"}', '{"kind":"tell","to":[],"words":"hi"}', '{"kind":"tell","to":"1","words":"hi"}',
      '{"kind":"tell","to":[1],"words":""}', '{"kind":"tell","to":[1],"words":"   "}', '{"kind":"tell","to":[1],"words":5}', '{"kind":"tell","to":[1]}', '{"kind":"file-from","to":[1]}', '{"kind":"file-from","to":[1],"what":""}']) {
      expect(peopleReadParse(raw, 2, said)).toBeNull();
    }
  });

  test('somebody who was not in the list is nobody, and the whole reading falls', () => {
    for (const to of ['[3]', '[0]', '[-1]', '[1.5]', '[1,3]', '["Leo"]', '[null]']) {
      expect(peopleReadParse(`{"kind":"file-to","to":${to},"what":"the deck"}`, 2, said)).toBeNull();
    }
  });

  test('a word, a question and a file of the owner\'s own can be for several, and nothing else', () => {
    // Since 3 December 2026: "tell Leo and Anna I'm late" is for both.
    expect(peopleReadParse('{"kind":"tell","to":[1,2],"words":"hi"}', 2, said)).toEqual({ kind: 'tell', to: [0, 1], words: 'hi' });
    expect(peopleReadParse('{"kind":"ask","to":[2,1,2],"words":"Coming?"}', 2, said)).toEqual({ kind: 'ask', to: [1, 0], words: 'Coming?' });
    expect(peopleReadParse('{"kind":"file-to","to":[1,2],"what":"the deck"}', 2, said)).toEqual({ kind: 'file-to', to: [0, 1], what: 'the deck' });
    expect(peopleReadParse('{"kind":"do","to":[1,2],"words":"hi"}', 2, said)).toBeNull();
    expect(peopleReadParse('{"kind":"file-from","to":[1,2],"what":"the deck"}', 2, said)).toBeNull();
    expect(peopleReadParse('{"kind":"time","to":[1,2],"minutes":30}', 2, said)).toBeNull();
    expect(peopleReadParse('{"kind":"look","to":[1,2]}', 2, said)).toBeNull();
  });

  test('the words for the reader cannot be much longer than what was said, and a file\'s words not longer than a file\'s may be', () => {
    const just = 'y'.repeat(said.length + NOTCH_PEOPLE_READ_MORE);
    expect(peopleReadParse(JSON.stringify({ kind: 'tell', to: [1], words: just }), 2, said)).toEqual({ kind: 'tell', to: [0], words: just });
    expect(peopleReadParse(JSON.stringify({ kind: 'tell', to: [1], words: `${just}y` }), 2, said)).toBeNull();
    expect(peopleReadParse(JSON.stringify({ kind: 'file-from', to: [1], what: 'z'.repeat(PEER_FILE_WHAT_MAX + 1) }), 2, said)).toBeNull();
  });

  test('what cannot be seen is taken out of the words before they are counted or sent', () => {
    expect(peopleReadParse('{"kind":"tell","to":[1],"words":"I love\\u200b you\\n\\u0007"}', 2, said)).toEqual({ kind: 'tell', to: [0], words: 'I love you' });
  });
});

describe('a name that is also words the owner says', () => {
  test('is reserved whole, by its first word, or not at all', () => {
    for (const name of ['Me', 'them', 'Everyone', 'The Team', 'Support', 'the sales team', 'Pillow', 'Jarvis', 'Notch', 'No One', 'Him']) expect(peopleNameReserved(name)).toBe('whole');
    for (const name of ['Them Rossi', 'Me Too Lee', 'Pillow Smith', 'Them-Rossi', 'No-One Else', 'Everyone Else']) expect(peopleNameReserved(name)).toBe('first');
    for (const name of ['No-One', 'Leo and Anna', 'Sam or Max', 'The Guys', 'The Rest', 'Y\'all']) expect(peopleNameReserved(name)).toBe('whole');
    for (const name of ['Leo Bianchi', 'Ada', 'Hermione', 'Meg', 'Theo', 'Will Smith', 'Rossi Them', 'Gang Li', 'Else Muller', 'Andrea Orsini', 'Or Cohen', 'John N. Smith', 'Nor Aziz']) expect(peopleNameReserved(name)).toBeNull();
  });

  // Review of 10 December 2026 (R4-5; owner, 10 Dec 2026): common given names that are also reserved words.
  test('Dev, An, U and Ya are reserved as a whole name, not as the first word of one', () => {
    for (const name of ['Dev Patel', 'An Nguyen', 'U Thant', 'Ya Li']) expect(peopleNameReserved(name)).toBeNull();
    for (const name of ['Dev', 'Dev Team', 'the dev team', 'An', 'U', 'Ya', 'Ya U']) expect(peopleNameReserved(name)).toBe('whole');
    // The rest stay as they were.
    for (const name of ['Data Smith', 'Them Rossi', 'Sales Rossi']) expect(peopleNameReserved(name)).toBe('first');
  });

  // Review of 10 December 2026 (P3, P4): in small letters these are the owner's words, in every reading of a sentence.
  test('An, Dev, U and Ya name a teammate only with their capital', () => {
    const team = ['Leo Bianchi', 'An Nguyen', 'U Thant', 'Ya Li', 'Dev Patel'].map((name) => { const reserved = peopleNameReserved(name); return reserved ? { name, reserved } : { name }; });
    for (const said of ['can you summarize an article for me', 'write an email to the dev team', 'tell u later', 'ask ya mom']) expect([said, peopleNamed(said, team)]).toEqual([said, []]);
    expect(peopleNamed('tell An the file is ready', team)).toEqual([1]);
    expect(peopleNamed('tell Dev the build is green', team)).toEqual([4]);
    expect(peopleNamed('tell dev patel the build is green', team)).toEqual([4]);
    for (const said of ['tell Leo, an update is coming', 'send an invoice to Leo', 'tell Leo and an intern hi', 'tell dev team the build is green']) expect([said, peopleOtherSurname(said, team)]).toEqual([said, false]);
    expect(peopleOtherSurname('tell An Rossi hi', team)).toBe(true);
  });

  test('family and work words are reserved too, and names that only contain them are not', () => {
    for (const word of ['mom', 'mum', 'dad', 'wife', 'husband', 'honey', 'boss', 'client', 'clients', 'customer', 'customers']) {
      expect(peopleNameReserved(word)).toBe('whole');
      expect(peopleNameReserved(word.toUpperCase())).toBe('whole');
      expect(peopleNameReserved(`${word[0]!.toUpperCase()}${word.slice(1)} Rossi`)).toBe('first');
    }
    for (const name of ['My Mom', 'The Boss', 'The Client', 'Our Customers']) expect(peopleNameReserved(name)).toBe('whole');
    for (const name of ['Momo', 'Dadu', 'Bossi', 'Clientele', 'Mumtaz', 'Honeyman Lee', 'Wifey Cruz', 'Or Cohen', 'Leo Bianchi']) expect(peopleNameReserved(name)).toBeNull();
  });

  test('its first word alone names nobody, in a sentence and beside others', () => {
    const people = [{ name: 'Leo Bianchi' }, { name: 'Them Rossi', reserved: 'first' as const }];
    expect(peopleNamed('tell them I am late', people)).toEqual([]);
    expect(peopleNamed('tell Them Rossi I am late', people)).toEqual([1]);
    expect(peopleNamed('tell Leo I am late', people)).toEqual([0]);
    expect(peopleStranger('tell them and Leo hi', people)).toBe(false);
    expect(peopleOtherSurname('tell Them Bianchi hi', people)).toBe(false);
  });
});
