// Threads in full (args.ids: thread ids from the list), each read from the page
// Gmail makes for printing it. Answers one entry per id:
// { id, subject, messages: [{ from, to, cc, at, text, files }] } or { id, failed }.
const key = typeof GLOBALS !== 'undefined' && Array.isArray(GLOBALS) && typeof GLOBALS[9] === 'string' ? GLOBALS[9] : null;
if (!key) throw new Error('no key for this mailbox in the page');
const base = location.origin + location.pathname;
// The page is asked for in English (hl=en), but Gmail prints a thread in the language the mailbox is shown
// in all the same (the owner's Italian Gmail, 14 December 2026: "mar 10 nov 2026, 15:04"). So a date is read
// in any language: the names of the months, and of the halves of the day, come from the browser's own
// knowledge of each language, in the Gregorian calendar.
const LANGUAGES = ['en', 'it', 'de', 'fr', 'es', 'pt', 'nl', 'pl', 'sv', 'da', 'nb', 'fi', 'cs', 'sk', 'hu', 'ro', 'hr', 'sl', 'ca', 'tr', 'ru', 'uk', 'el', 'id'];
// Languages that write the half of the day in words of their own, besides those above.
const HALVES = [...LANGUAGES, 'ms', 'sq', 'ko', 'ja', 'zh'];
// The mailbox's language, as far as it is known: the Gmail page this runs in says it (the print page is asked
// for in English, so its own word on it is weaker), then the browser's languages (the review of 14 December 2026).
const live = typeof document !== 'undefined' && document && document.documentElement && typeof document.documentElement.lang === 'string' ? document.documentElement.lang : '';
const browser = typeof navigator !== 'undefined' && navigator && Array.isArray(navigator.languages) ? navigator.languages : [];
const formatter = (language, shape) => {
  try { return new Intl.DateTimeFormat(language, { ...shape, calendar: 'gregory' }); } catch { return null; }
};
// One language's names of the months, in lower case and without their dots: long and short, alone and beside a day.
const monthsOf = (language) => {
  const out = [];
  for (const shape of [{ month: 'long' }, { month: 'short' }, { month: 'long', day: 'numeric' }, { month: 'short', day: 'numeric' }]) {
    const format = formatter(language, shape);
    if (!format) continue;
    for (let month = 0; month < 12; month++) {
      const part = format.formatToParts(new Date(2026, month, 15)).find((one) => one.type === 'month');
      const name = part ? part.value.toLowerCase().replace(/\./g, '').trim() : '';
      // A number is not a name.
      if (name && !/\d/.test(name)) out.push([name, month]);
    }
  }
  return out;
};
const tables = new Map();
// The names of the months: those of the languages the mailbox is known to be in first, the first to name one
// keeping it; then those of the other languages, only when they all agree ("lis" is October in Croatian and
// November in Polish: without a language that says which, it is no month).
const monthNames = (hints) => {
  const key = hints.join('|');
  if (tables.has(key)) return tables.get(key);
  const names = new Map();
  for (const language of hints) for (const [name, month] of monthsOf(language)) if (!names.has(name)) names.set(name, month);
  const others = new Map();
  for (const language of LANGUAGES) {
    for (const [name, month] of monthsOf(language)) {
      if (!others.has(name)) others.set(name, new Set());
      others.get(name).add(month);
    }
  }
  for (const [name, months] of others) if (!names.has(name) && months.size === 1) names.set(name, [...months][0]);
  tables.set(key, names);
  return names;
};
// A half of the day as it is written, without dots or spaces, in upper case: "p. m." is "PM", the Greek "m.m." is "MM".
const bare = (text) => String(text).replace(/[\s.\u00a0\u202f]/g, '').toUpperCase();
let halves = null;
// The words for the two halves of the day, in every language known: one that is morning in one language and
// afternoon in another is neither.
const halvesOfDay = () => {
  if (halves) return halves;
  const found = new Map();
  for (const language of [...new Set([live, ...browser, ...HALVES].filter(Boolean))]) {
    const format = formatter(language, { hour: 'numeric', hourCycle: 'h12' });
    if (!format) continue;
    for (const [hour, half] of [[3, 'am'], [15, 'pm']]) {
      const part = format.formatToParts(new Date(2026, 10, 10, hour, 4)).find((one) => one.type === 'dayPeriod');
      const word = part ? bare(part.value) : '';
      if (!word) continue;
      found.set(word, found.has(word) && found.get(word) !== half ? null : half);
    }
  }
  halves = found;
  return halves;
};
// Which way round a date in numbers is written in a language: "dmy", "mdy" or "ymd". Empty when not known.
const orderOf = (language) => {
  const format = language ? formatter(language, { year: 'numeric', month: 'numeric', day: 'numeric' }) : null;
  return format ? format.formatToParts(new Date(2026, 10, 10)).filter((part) => part.type === 'day' || part.type === 'month' || part.type === 'year').map((part) => part.type[0]).join('') : '';
};
// "Tue, Nov 10, 2026 at 3:04 PM", "mar 10 nov 2026, 15:04", "Di., 10. Nov. 2026 um 15:04", "2026. nov. 10. 15:04",
// the year first in numbers as in Japanese and Korean, and a date all in numbers when the Gmail page's language
// says which way round it is; in this computer's own time. Null when no day, month, year and time are found, or
// when what stands by the time is not known: a date twelve hours wrong is worse than none.
const when = (text, doc) => {
  const line = String(text).replace(/[\u00a0\u202f\u2009]/g, ' ');
  const printedIn = doc && doc.documentElement && typeof doc.documentElement.lang === 'string' ? doc.documentElement.lang : '';
  const hints = [...new Set([live, printedIn, ...browser].filter(Boolean))];
  let day; let month; let year; let rest;
  const from = (found) => line.slice(found.index + found[0].length);
  // The year first, in numbers: 2026<year>11<month>10<day>, 2026. 11. 10.
  const numbers = /(?<!\d)(\d{4})\s*[\u5e74\ub144./-]\s*(\d{1,2})\s*[\u6708\uc6d4./-]\s*(\d{1,2})(?!\d)\s*[\u65e5\uc77c.]?/u.exec(line);
  if (numbers) {
    [year, month, day] = [Number(numbers[1]), Number(numbers[2]) - 1, Number(numbers[3])];
    rest = from(numbers);
  } else {
    const names = monthNames(hints);
    const named = (word) => (names.has(word.toLowerCase()) ? names.get(word.toLowerCase()) : undefined);
    // The month is the word between the day and the year, or before the day, or after the year: "mar" in
    // "mar 10 nov 2026" is a Tuesday, not a March.
    const dayFirst = /(?<!\d)(\d{1,2})\.?\s+(?:de\s+)?(\p{L}+)\.?,?\s+(?:de\s+)?(\d{4})(?!\d)/u.exec(line);
    const monthFirst = /(\p{L}+)\.?\s+(\d{1,2}),?\s+(\d{4})(?!\d)/u.exec(line);
    const yearFirst = /(?<!\d)(\d{4})\.?\s+(\p{L}+)\.?\s+(\d{1,2})(?!\d)\.?/u.exec(line);
    // A date all in numbers, day and month the way round the Gmail page's language writes them, and only then.
    const order = orderOf(live);
    const digits = order === 'dmy' || order === 'mdy' ? /(?<!\d)(\d{1,2})([./-])\s?(\d{1,2})\2\s?(\d{4})(?!\d)/.exec(line) : null;
    if (dayFirst && named(dayFirst[2]) !== undefined) {
      [day, month, year] = [Number(dayFirst[1]), named(dayFirst[2]), Number(dayFirst[3])];
      rest = from(dayFirst);
    } else if (monthFirst && named(monthFirst[1]) !== undefined) {
      [month, day, year] = [named(monthFirst[1]), Number(monthFirst[2]), Number(monthFirst[3])];
      rest = from(monthFirst);
    } else if (yearFirst && named(yearFirst[2]) !== undefined) {
      [year, month, day] = [Number(yearFirst[1]), named(yearFirst[2]), Number(yearFirst[3])];
      rest = from(yearFirst);
    } else if (digits) {
      const [first, second] = [Number(digits[1]), Number(digits[3])];
      [day, month] = order === 'dmy' ? [first, second - 1] : [second, first - 1];
      year = Number(digits[4]);
      rest = from(digits);
    } else return null;
  }
  // The time after the date: hours and minutes, and which half of the day in a twelve-hour clock.
  const time = /(?<!\d)(\d{1,2})[:.](\d{2})(?!\d)/.exec(rest);
  if (!time || month < 0 || month > 11 || day < 1 || day > 31) return null;
  let hour = Number(time[1]);
  const known = halvesOfDay();
  // Written after the time, up to a zone or what follows in brackets: "PM", "p. m.", the Greek "m.m.". A zone is no half.
  const after = bare(rest.slice(time.index + time[0].length).replace(/^[\s,]+/, '').split(/[(,\d]/)[0]);
  // Written before it, in Japanese, Chinese and Korean.
  const before = rest.slice(0, time.index).trim().split(/\s+/).pop() || '';
  let half = null;
  if (/\p{L}/u.test(after) && !/^(?:GMT|UTC)/.test(after)) {
    half = known.get(after);
    if (!half) return null;
  } else if (/[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/.test(before) && known.get(bare(before))) {
    half = known.get(bare(before));
  }
  if (half && (hour < 1 || hour > 12)) return null;
  if (half === 'pm' && hour < 12) hour += 12;
  if (half === 'am' && hour === 12) hour = 0;
  if (hour > 23 || Number(time[2]) > 59) return null;
  const at = new Date(year, month, day, hour, Number(time[2])).getTime();
  return Number.isFinite(at) ? at : null;
};

// Who a message went to, from the lines under its sender: "To: ...", "A: ...", "An: ...", in the mailbox's
// language. A line is taken by what it is called, and only then: a Reply-To line, a Bcc line, or a line of a
// name not known here is never To (the review of 14 December 2026), and To is then left empty.
const TO = /^(?:to|a|an|\u00e0|para|aan|till|til|do|komu|za|p\u00ebr|kepada|c\u0103tre|catre|c\u00edmzett|vastaanottaja|kime|al\u0131c\u0131|\u043a\u043e\u043c\u0443|\u03c0\u03c1\u03bf\u03c2|\ubc1b\ub294\uc0ac\ub78c|\u5b9b\u5148|\u6536\u4ef6\u4eba)$/;
const REPLY = /^(?:reply-to|reply to|rispondi a|antwort an|r\u00e9pondre \u00e0|responder a|responder para|antwoord aan|svara till|odpowiedz do|odpowied\u017a do|\u043e\u0442\u0432\u0435\u0442\u0438\u0442\u044c)$/;
const COPY = /^(?:cc|dw|kopie|kopia|kopio|kopi|m\u00e1solat|\u043a\u043e\u043f\u0438\u044f|\u03ba\u03bf\u03b9\u03bd|\ucc38\uc870)$/;
const BLIND = /^(?:bcc|ccn|cci|cco|udw|bkopie|blindkopie|blindkopi|skryt\u00e1 kopie|skryta kopie|hemlig kopia|dold kopia|skjult kopi|piilokopio|titkos m\u00e1solat|\u0441\u043a\u0440\u044b\u0442\u0430\u044f \u043a\u043e\u043f\u0438\u044f|\u03b9\u03b4\u03b9\u03b1\u03af\u03c4 \u03ba\u03bf\u03b9\u03bd|\uc228\uc740\ucc38\uc870)$/;
const recipients = (lines) => {
  const found = { to: '', cc: '' };
  for (const entry of lines) {
    const at = entry.indexOf(':');
    if (at <= 0) continue;
    const label = entry.slice(0, at).replace(/[\s\u00a0.]+/g, ' ').trim().toLowerCase();
    const value = entry.slice(at + 1).trim();
    if (REPLY.test(label) || BLIND.test(label)) continue;
    if (COPY.test(label)) { if (!found.cc) found.cc = value; continue; }
    if (TO.test(label) && !found.to) found.to = value;
  }
  return found;
};

// The text of a piece of mail, with its line breaks, and without the history quoted inside it.
const BLOCK = new Set(['P', 'DIV', 'TR', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TABLE', 'BLOCKQUOTE', 'PRE', 'HR', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER']);
const SKIP = new Set(['STYLE', 'SCRIPT', 'HEAD', 'TITLE', 'IMG', 'SVG', 'NOSCRIPT']);
// What the sender hid from the eye. These words go to a model, and what the model writes is sent in
// the owner's name: text that only the model would read is an instruction slipped past the owner, so
// it is not read. Only what an element says of itself, in its own style attribute, can be asked:
// this page is never drawn, so nothing is known of what a style sheet or a class does, nor of white
// words on white. It is a first fence, not the wall: the wall is that the owner sees the letter
// before it goes.
//
// Two kinds of hiding, and they are not treated alike:
//   - not drawn at all, see-through, or given no room with the rest cut off: nothing inside it can
//     be brought back, so everything in it is left out (`cut`);
//   - no size of letters, or not visible: what is inside can set its own size, or be visible again,
//     and then it is seen. Mail made with the common tools sets font-size:0 on the cell that holds
//     its columns and a size on each column. So only the words that have no size, or are not
//     visible, where they stand are left out, and what is inside is still gone through.
const ZERO = /^[+-]?(0+(\.0*)?|\.0+)(px|pt|pc|em|rem|ex|ch|vw|vh|vmin|vmax|cm|mm|in|q|%)?$/;
const SIZED = /^[+-]?(\d+\.?\d*|\.\d+)(px|pt|pc|em|rem|ex|ch|vw|vh|vmin|vmax|cm|mm|in|q|%)$/;
// What an element's own style says, the last word on each thing standing. Comments and "!important"
// are not part of a value.
const declared = (node) => {
  const style = node.getAttribute('style');
  if (!style) return null;
  const says = {};
  for (const one of style.toLowerCase().replace(/\/\*[\s\S]*?\*\//g, '').replace(/!\s*important/g, '').split(';')) {
    const at = one.indexOf(':');
    if (at <= 0) continue;
    const name = one.slice(0, at).trim();
    const value = one.slice(at + 1).trim().replace(/\s+/g, ' ');
    if (name === 'font') {
      // The short form sets a size every time: the one it names (before a "/" and the line height), or a usual one.
      const size = value.split(' ').map((word) => word.split('/')[0]).find((word) => ZERO.test(word) || SIZED.test(word));
      says['font-size'] = size === undefined ? 'medium' : size;
    } else {
      says[name] = value;
    }
  }
  return says;
};
// Not drawn, see-through, or no room with what does not fit cut off: nothing in it is seen.
const cut = (node) => {
  if (node.hasAttribute('hidden')) return true;
  const says = declared(node);
  if (!says) return false;
  if (says.display === 'none' || says['mso-hide'] === 'all' || ZERO.test(says.opacity || '')) return true;
  // Which way what does not fit is cut off: across, and downward. One word is both; two are across, then downward.
  const over = (says.overflow || '').split(' ');
  const off = (value) => /^(hidden|clip)/.test(value || '');
  const across = off(says['overflow-x'] !== undefined ? says['overflow-x'] : over[0]);
  const down = off(says['overflow-y'] !== undefined ? says['overflow-y'] : over[1] !== undefined ? over[1] : over[0]);
  return (across && (ZERO.test(says.width || '') || ZERO.test(says['max-width'] || '')))
    || (down && (ZERO.test(says.height || '') || ZERO.test(says['max-height'] || '')));
};
// How words stand in an element, given how they stood round it: with no size, or not visible.
const standing = (node, round) => {
  const says = declared(node);
  if (!says) return round;
  const size = says['font-size'];
  const seen = says.visibility;
  return {
    small: size === undefined || size === 'inherit' ? round.small : ZERO.test(size),
    veiled: seen === 'hidden' || seen === 'collapse' ? true : seen === 'visible' ? false : round.veiled,
  };
};
const textOf = (root) => {
  let out = '';
  const walk = (node, round) => {
    if (node.nodeType === 3) { if (!round.small && !round.veiled) out += node.textContent.replace(/\s+/g, ' '); return; }
    if (node.nodeType !== 1 || SKIP.has(node.tagName)) return;
    if (cut(node)) return;
    const here = standing(node, round);
    // A line break is a line break every time: two of them, or one alone in a block, are the empty line
    // between two paragraphs, which is how the writer set their mail out.
    if (node.tagName === 'BR') { out += '\n'; return; }
    // What a mail program quotes of the earlier messages: the thread already has them.
    if (node.tagName === 'BLOCKQUOTE' || node.classList.contains('gmail_quote') || node.classList.contains('gmail_extra') || node.id === 'divRplyFwdMsg') {
      // A forwarded message is the point of the mail that carries it, so it stays.
      if (!/forwarded message|messaggio inoltrato/i.test(node.textContent.slice(0, 200))) { out += '\n'; return; }
    }
    if (node.tagName === 'A') {
      // A link is its words and where it goes. The words alone ("book a time here") are not the link:
      // the address is left beside them, between marks, and ../gmail.ts decides how it is shown.
      const before = out.length;
      for (const child of node.childNodes) walk(child, here);
      if (out.length === before) {
        // A picture that is a link says what it is in its alt: a picture that is itself shown, in
        // nothing between it and the link that is not. A picture has its size whatever the letters have.
        const shown = (picture) => {
          let veiled = here.veiled;
          const chain = [];
          for (let at = picture; at && at !== node; at = at.parentElement) { if (cut(at)) return false; chain.unshift(at); }
          for (const at of chain) {
            const seen = (declared(at) || {}).visibility;
            if (seen === 'hidden' || seen === 'collapse') veiled = true; else if (seen === 'visible') veiled = false;
          }
          return !veiled;
        };
        const pictures = [...node.querySelectorAll('img')];
        const picture = pictures.find((one) => one.hasAttribute('alt') && shown(one));
        const alt = picture ? (picture.getAttribute('alt') || '').replace(/\s+/g, ' ').trim() : '';
        if (alt) out += alt;
        // A link with nothing of it seen (its words have no size or are not visible, its pictures
        // are hidden) is not left as a bare address: nobody reading the mail sees that link.
        else if (here.small || here.veiled || (pictures.length > 0 && !pictures.some(shown))) return;
      }
      const href = node.getAttribute('href') || '';
      if (/^https?:\/\//i.test(href)) out += ` ⟦${href.replace(/\s/g, '')}⟧`;
      return;
    }
    const block = BLOCK.has(node.tagName);
    if (block && !out.endsWith('\n')) out += '\n';
    for (const child of node.childNodes) walk(child, here);
    if (block && !out.endsWith('\n')) out += '\n';
  };
  walk(root, { small: false, veiled: false });
  return out.split('\n').map((line) => line.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
};

// Gmail lets no script turn text into a page (Trusted Types), so the browser is
// asked to do the parsing itself: a request whose answer is a document.
const printed = (id) => new Promise((resolve) => {
  const request = new XMLHttpRequest();
  request.open('GET', `${base}?ui=2&ik=${key}&view=pt&search=all&th=${id}&hl=en`);
  request.responseType = 'document';
  request.withCredentials = true;
  request.timeout = 25000;
  request.onload = () => resolve(request);
  request.onerror = () => resolve(null);
  request.ontimeout = () => resolve(null);
  request.send();
});

const one = async (id) => {
  const fail = (failed) => ({ id, failed, subject: '', messages: [] });
  if (!/^[0-9a-f]{16}$/.test(id)) return fail('no thread id');
  const request = await printed(id);
  if (!request) return fail('could not be fetched');
  if (request.status !== 200) return fail('status ' + request.status);
  if (new URL(request.responseURL).hostname !== 'mail.google.com') return fail('sent elsewhere');
  const doc = request.responseXML;
  if (!doc) return fail('not a page');
  const tables = [...doc.querySelectorAll('table.message')];
  if (!tables.length) return fail('no messages in the print page');
  const title = doc.querySelector('.maincontent font[size="+1"] b, .maincontent b');
  const messages = tables.map((table) => {
    // The first row: who wrote it, and when. The second: who it went to. The third: what it says.
    const rows = [...table.querySelectorAll(':scope > tbody > tr')];
    const head = rows[0];
    const cells = head ? [...head.children].filter((cell) => cell.tagName === 'TD') : [];
    const sent = recipients([...table.querySelectorAll('.recipient div')].map((div) => div.textContent.trim()));
    // The third row holds a table of one cell: the message in its first block, and under it the list of files that came with it.
    const cell = rows[2] ? rows[2].querySelector(':scope > td > table > tbody > tr > td') : null;
    const body = cell ? (cell.querySelector(':scope > div') || cell) : null;
    return {
      from: cells[0] ? cells[0].textContent.trim() : '',
      to: sent.to,
      cc: sent.cc,
      at: when(cells[1] ? cells[1].textContent : '', doc),
      text: body ? textOf(body) : '',
      // The files that came with it, by name: each is listed under the message with its name in bold.
      files: cell ? [...cell.querySelectorAll('table.att b')].map((name) => name.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 12) : [],
    };
  });
  return { id, subject: title ? title.textContent.trim() : '', messages };
};

const out = [];
// Two at a time, with a breath between: asked faster than this for long, Gmail
// starts answering with pages that have no mail in them.
for (let at = 0; at < args.ids.length; at += 2) {
  out.push(...await Promise.all(args.ids.slice(at, at + 2).map(one)));
  await new Promise((resolve) => setTimeout(resolve, 250));
}
return out;
