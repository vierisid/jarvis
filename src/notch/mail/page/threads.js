// Threads in full (args.ids: thread ids from the list), each read from the page
// Gmail makes for printing it. Answers one entry per id:
// { id, subject, messages: [{ from, to, cc, at, text, files }] } or { id, failed }.
const key = typeof GLOBALS !== 'undefined' && Array.isArray(GLOBALS) && typeof GLOBALS[9] === 'string' ? GLOBALS[9] : null;
if (!key) throw new Error('no key for this mailbox in the page');
const base = location.origin + location.pathname;
// The page is asked for in English (hl=en), but Gmail prints a thread in the language the mailbox is shown
// in all the same (the owner's Italian Gmail, 14 December 2026: "mar 10 nov 2026, 15:04"). So a date is read
// in any language: the names of the months come from the browser's own knowledge of each language.
const LANGUAGES = ['en', 'it', 'de', 'fr', 'es', 'pt', 'nl', 'pl', 'sv', 'da', 'nb', 'fi', 'cs', 'sk', 'hu', 'ro', 'hr', 'sl', 'ca', 'tr', 'ru', 'uk', 'el', 'id'];
let months = null;
// A month's names in lower case and without their dots: long and short, alone and beside a day.
const monthNames = (doc) => {
  if (months) return months;
  months = new Map();
  const asked = [doc && doc.documentElement && doc.documentElement.lang, ...(typeof navigator !== 'undefined' && navigator.languages ? navigator.languages : []), ...LANGUAGES];
  for (const language of asked) {
    if (!language) continue;
    for (const shape of [{ month: 'long' }, { month: 'short' }, { month: 'long', day: 'numeric' }, { month: 'short', day: 'numeric' }]) {
      let format;
      try { format = new Intl.DateTimeFormat(language, shape); } catch { continue; }
      for (let month = 0; month < 12; month++) {
        const part = format.formatToParts(new Date(2026, month, 15)).find((one) => one.type === 'month');
        const name = part ? part.value.toLowerCase().replace(/\./g, '').trim() : '';
        // The first language to name it keeps it; a number is not a name.
        if (name && !/\d/.test(name) && !months.has(name)) months.set(name, month);
      }
    }
  }
  return months;
};
// "Tue, Nov 10, 2026 at 3:04 PM", "mar 10 nov 2026, 15:04", "Di., 10. Nov. 2026 um 15:04", and the year first in
// numbers as in Japanese, in this computer's own time. Null when no day, month, year and time are found.
const when = (text, doc) => {
  const line = String(text).replace(/[\u00a0\u202f\u2009]/g, ' ');
  let day; let month; let year; let rest;
  // The year first, in numbers: 2026<year>11<month>10<day>, 2026. 11. 10.
  const numbers = /(\d{4})\s*[\u5e74./-]\s*(\d{1,2})\s*[\u6708./-]\s*(\d{1,2})\s*[\u65e5\uc77c.]?/u.exec(line);
  if (numbers) {
    [year, month, day] = [Number(numbers[1]), Number(numbers[2]) - 1, Number(numbers[3])];
    rest = line.slice(numbers.index + numbers[0].length);
  } else {
    const names = monthNames(doc);
    // The month is the word between the day and the year, or before the day: "mar" in "mar 10 nov 2026" is
    // a Tuesday, not a March.
    const dayFirst = /(\d{1,2})\.?\s+(?:de\s+)?(\p{L}+)\.?,?\s+(?:de\s+)?(\d{4})/u.exec(line);
    const monthFirst = /(\p{L}+)\.?\s+(\d{1,2}),?\s+(\d{4})/u.exec(line);
    if (dayFirst && names.has(dayFirst[2].toLowerCase())) {
      [day, month, year] = [Number(dayFirst[1]), names.get(dayFirst[2].toLowerCase()), Number(dayFirst[3])];
      rest = line.slice(dayFirst.index + dayFirst[0].length);
    } else if (monthFirst && names.has(monthFirst[1].toLowerCase())) {
      [month, day, year] = [names.get(monthFirst[1].toLowerCase()), Number(monthFirst[2]), Number(monthFirst[3])];
      rest = line.slice(monthFirst.index + monthFirst[0].length);
    } else return null;
  }
  // The time after the date: hours and minutes, and which half of the day in a twelve-hour clock.
  const time = /(?<!\d)(\d{1,2})[:.](\d{2})(?!\d)/.exec(rest);
  if (!time || month < 0 || month > 11 || day < 1 || day > 31) return null;
  let hour = Number(time[1]);
  const after = rest.slice(time.index + time[0].length).trim().toUpperCase().replace(/\./g, '');
  const before = rest.slice(0, time.index).trim();
  // AM and PM, and the same in Japanese, Chinese and Korean, where it stands before the time.
  const pm = /^PM\b/.test(after) || /(?:\u5348\u5f8c|\u4e0b\u5348|\uc624\ud6c4)$/.test(before);
  const am = /^AM\b/.test(after) || /(?:\u5348\u524d|\u4e0a\u5348|\uc624\uc804)$/.test(before);
  if (pm && hour < 12) hour += 12;
  if (am && hour === 12) hour = 0;
  if (hour > 23 || Number(time[2]) > 59) return null;
  const at = new Date(year, month, day, hour, Number(time[2])).getTime();
  return Number.isFinite(at) ? at : null;
};

// Who a message went to, from the lines under its sender: "To: ...", "A: ...", "An: ...". Gmail prints them in
// the mailbox's language, always in the same order: To, then Cc, then Bcc, each only when there is one. Cc is
// called Cc in nearly every language; Bcc has a name of its own in many, and is never taken for To.
const COPY = /^(?:cc|kopie|kopia|kopio|kopi)$/;
const BLIND = /^(?:bcc|ccn|cci|cco|bkopie|blindkopie|ukryta kopia|dold kopia|skjult kopi|piilokopio)$/;
const recipients = (lines) => {
  const found = { to: '', cc: '' };
  let first = true;
  for (const entry of lines) {
    const at = entry.indexOf(':');
    if (at <= 0) continue;
    const label = entry.slice(0, at).replace(/[\s\u00a0.]+/g, ' ').trim().toLowerCase();
    const value = entry.slice(at + 1).trim();
    if (COPY.test(label)) { if (!found.cc) found.cc = value; first = false; continue; }
    if (BLIND.test(label)) { first = false; continue; }
    // The first line, when it is not a copy, is To, whatever it is called. No other is guessed at.
    if (first || label === 'to') found.to = value;
    first = false;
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
