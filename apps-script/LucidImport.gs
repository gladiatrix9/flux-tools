// ══════ LUCID SERVICE REPORT IMPORT ══════════════════════════
// Reads Lucid Pool & Spa's emailed service reports (Gmail label
// "lucid pool service records") and writes one row per pool per visit to
// the "Lucid Reports" tab of the water testing spreadsheet.
//
// • Run importLucidReports() once from the Apps Script editor to load
//   everything in the label. It skips emails already imported (by
//   Message ID), so it's safe to run again any time.
// • Run installLucidImportTrigger() once to import new reports
//   automatically every morning.
// • Work Lucid describes (filter cleaning, sensor cleaning, tube changes,
//   UV / heater service) is also logged to "Equipment Checks" under the
//   matching Lucid item, so the "Ask Lucid about…" reminders stay current.
//   These rows are Recorded By "Lucid (email)".
//
// Pool names in the reports → pool IDs used by the tools:
//   1MAIN-HOT → sl-hot      2MAIN-COLD → sl-cold
//   6EQUINOX-HOT → eq-hot   4EQUINOXCOLD → eq-cold
//   5SOLSTICE-HOT → so-hot  3SOLSTICECOLD → so-cold

const LUCID_LABEL   = 'lucid pool service records';
const LUCID_SHEET   = 'Lucid Reports';
const LUCID_BY      = 'Lucid (email)';
const LUCID_HEADERS = ['Service Date', 'Time', 'Pool ID', 'Pool', 'Free Cl (ppm)', 'Total Cl (ppm)', 'pH (meter)',
  'Total Alkalinity', 'Total Hardness', 'CYA', 'Salt', 'TDS', 'Water Temp (°F)', 'Chemicals Added',
  'Services Noted', 'Visit Notes', 'Report Type', 'Email Subject', 'Email Date', 'Message ID'];
// Work described in an email → Lucid item on the Equipment tab.
// Each rule needs both patterns to match the work text.
const LUCID_WORK_RULES = [
  { id: 'filter-clean',        item: 'Filter cartridge cleaned / replaced', freq: 'As needed',      perPool: true,  a: /filter/i,                  b: /clean|replac|install|swap/i },
  { id: 'sensor-clean',        item: 'Clean pH & ORP sensor tips',          freq: 'Quarterly',      perPool: true,  a: /sensor|probe|electrode/i,  b: /clean/i },
  { id: 'sensor-test',         item: 'Test pH & ORP sensors',               freq: 'Every 6 months', perPool: true,  a: /sensor|probe|electrode/i,  b: /test|calibrat|replac/i },
  { id: 'stenner-tube-change', item: 'Stenner pump tube replaced',          freq: 'As needed',      perPool: false, a: /tube|stenner|peristaltic/i, b: /replac|chang|new tube/i },
  { id: 'uv-service',          item: 'UV units — leak test & lamp',         freq: 'Yearly',         perPool: false, a: /\bUV\b|ultraviolet/i,      b: /lamp|bulb|leak|sleeve|servic/i },
  { id: 'heater-service',      item: 'Heaters — annual service',            freq: 'Yearly',         perPool: false, a: /heater/i,                  b: /servic|inspect|repair/i },
];
const LUCID_POOL_IDS = { MAINHOT: 'sl-hot', MAINCOLD: 'sl-cold', EQUINOXHOT: 'eq-hot', EQUINOXCOLD: 'eq-cold',
  SOLSTICEHOT: 'so-hot', SOLSTICECOLD: 'so-cold' };
const LUCID_POOL_NAMES = { 'sl-hot': 'Social Lounge Hot', 'sl-cold': 'Social Lounge Cold', 'eq-hot': 'Equinox Hot',
  'eq-cold': 'Equinox Cold', 'so-hot': 'Solstice Hot', 'so-cold': 'Solstice Cold' };
const LUCID_POOL_ORDER = ['sl-hot', 'sl-cold', 'eq-hot', 'eq-cold', 'so-hot', 'so-cold'];
const LUCID_READINGS = {           // reading label in the email → column
  'free chlorine': 'Free Cl (ppm)', 'total chlorine': 'Total Cl (ppm)', 'ph': 'pH (meter)',
  'total alkalinity': 'Total Alkalinity', 'total hardness': 'Total Hardness', 'calcium hardness': 'Total Hardness',
  'cyanuric acid': 'CYA', 'salt': 'Salt', 'tds': 'TDS', 'water temp': 'Water Temp (°F)',
};

function importLucidReports() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const tz = Session.getScriptTimeZone();
  let sh = ss.getSheetByName(LUCID_SHEET);
  if (!sh) sh = ss.insertSheet(LUCID_SHEET);
  // If the columns changed (or this is the old hand-entered tab), rebuild the
  // whole tab from the emails.
  const head = sh.getLastRow() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String) : [];
  if (head.join('|') !== LUCID_HEADERS.join('|')) {
    sh.clear();
    sh.getRange(1, 1, 1, LUCID_HEADERS.length).setValues([LUCID_HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  const idCol = LUCID_HEADERS.indexOf('Message ID');
  const done = {};
  if (sh.getLastRow() > 1) {
    sh.getRange(2, idCol + 1, sh.getLastRow() - 1, 1).getValues().forEach(r => { if (r[0]) done[String(r[0])] = true; });
  }

  const rows = [], work = [];
  let start = 0, emails = 0, skipped = 0;
  // The label, plus anything from Lucid's Skimmer address the filter missed
  // (invoices and payment notices are skipped).
  const query = '(label:"' + LUCID_LABEL + '" OR from:messages@appmail.getskimmer.com) -subject:invoice -subject:payment';
  while (true) {
    const threads = GmailApp.search(query, start, 100);
    if (!threads.length) break;
    threads.forEach(t => t.getMessages().forEach(m => {
      if (done[m.getId()]) { skipped++; return; }
      if (!/lucid/i.test(m.getFrom()) || /invoice|payment/i.test(m.getSubject())) return;
      emails++;
      const res = lucidParseMessage(m, tz);
      res.rows.forEach(r => rows.push(r));
      res.work.forEach(w => work.push(w));
      done[m.getId()] = true;
    }));
    start += threads.length;
  }
  const logged = work.length ? lucidAppendWork(ss, work) : 0;

  if (rows.length) {
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, LUCID_HEADERS.length).setValues(rows);
    const n = sh.getLastRow() - 1;
    // Oldest first; within a visit, pools in the usual order.
    const all = sh.getRange(2, 1, n, LUCID_HEADERS.length).getValues();
    const ed = LUCID_HEADERS.indexOf('Email Date');
    const stz = ss.getSpreadsheetTimeZone();   // plain dates live in the sheet's zone
    const dkey = v => v instanceof Date ? Utilities.formatDate(v, stz, 'yyyy-MM-dd') : String(v);
    all.sort((a, b) => {
      const d = dkey(a[0]).localeCompare(dkey(b[0]));
      if (d) return d;
      const t = dkey(a[ed]).localeCompare(dkey(b[ed]));
      if (t) return t;
      return lucidOrder(a[2]) - lucidOrder(b[2]);
    });
    sh.getRange(2, 1, n, LUCID_HEADERS.length).setValues(all);
  }
  Logger.log('Lucid import: ' + emails + ' new emails, ' + rows.length + ' rows added, ' + logged +
             ' work-log entries, ' + skipped + ' already imported.');
  return { emails: emails, rows: rows.length, work: logged, skipped: skipped };
}

function lucidOrder(pid) { const i = LUCID_POOL_ORDER.indexOf(pid); return i < 0 ? 99 : i; }

// Turns one email into { rows, work }: one row per pool (or one "visit
// note" row), plus any equipment work it describes.
function lucidParseMessage(m, tz) {
  const subject = m.getSubject();
  const text = lucidText(m.getBody() || m.getPlainBody());
  const emailDate = Utilities.formatDate(m.getDate(), tz, 'yyyy-MM-dd HH:mm');
  // The "Service Email" / "Work Order Email" banner is only in the plain-text
  // version, so check that and the subject.
  const plain = String(m.getPlainBody() || '') + ' ' + subject;
  const type = /Work Order Email|is complete!/i.test(plain) ? 'Work order'
             : /Service Email|Service Report/i.test(plain) ? 'Service report' : 'Other';

  // Date of service / completion (falls back to the email date)
  let svcDate = Utilities.formatDate(m.getDate(), tz, 'yyyy-MM-dd'), svcTime = '';
  const dm = text.match(/DATE (?:OF SERVICE|COMPLETED)\s*([A-Z][a-z]+ \d{1,2}, \d{4})(?:\s+at\s+(\d{1,2}:\d{2}\s*[AP]M))?/);
  if (dm) {
    const d = new Date(dm[1]);
    if (!isNaN(d)) svcDate = Utilities.formatDate(d, tz, 'yyyy-MM-dd');
    svcTime = dm[2] || '';
  }

  // Free-text note the tech wrote (e.g. "Rotated to fresh carboy.")
  const footer = text.search(/Lucid Pool (?:and|&) Spa(?: LLC)?\s*(?:\(|\d{5}|20650)/);
  const before = (footer > 0 ? text.slice(0, footer) : text).split(/DATE OF SERVICE|DATE COMPLETED|LOCATION\s+70 SW/)[0];
  let notes = lucidCleanNotes(before);
  // Work orders list the job under WORK PERFORMED, after the pools.
  const wp = text.search(/WORK PERFORMED/);
  const workText = wp >= 0 ? lucidStrip(text.slice(wp + 14, footer > wp ? footer : text.length)) : '';
  if (workText) notes = (notes ? notes + ' | ' : '') + 'Work performed: ' + workText;

  // Pool sections: "2MAIN-COLD SERVICE INFO READINGS …"
  const re = /\b\d\s*([A-Z][A-Z\- ]{2,30}?)\s+SERVICE INFO/g;
  const marks = [];
  let mm;
  while ((mm = re.exec(text))) marks.push({ name: mm[1].trim(), start: mm.index, end: re.lastIndex });
  const rows = [], pools = [], perPoolText = {};
  marks.forEach((mk, i) => {
    let stop = i + 1 < marks.length ? marks[i + 1].start : (footer > mk.end ? footer : text.length);
    if (wp > mk.end && wp < stop) stop = wp;
    const body = text.slice(mk.end, stop);
    const key = mk.name.replace(/[^A-Z]/g, '');
    const pid = LUCID_POOL_IDS[key] || '';
    const rec = {};
    const rr = /(-?\d+(?:\.\d+)?)\s*(?:ppm|°F|F°|F)?\s*(free chlorine|total chlorine|total alkalinity|total hardness|calcium hardness|cyanuric acid|water temp|salt|tds|ph)\b/gi;
    let r;
    while ((r = rr.exec(body))) {
      const col = LUCID_READINGS[r[2].toLowerCase()];
      if (col && rec[col] === undefined) rec[col] = Number(r[1]);
    }
    const chem = (body.match(/CHEMICALS ADDED\s*([\s\S]*?)(?:SERVICES PERFORMED|$)/) || [])[1] || '';
    const services = lucidStrip((body.match(/SERVICES PERFORMED\s*([\s\S]*)$/) || [])[1] || '');
    if (pid) { pools.push(pid); perPoolText[pid] = services; }
    rows.push(lucidRow(svcDate, svcTime, pid, pid ? LUCID_POOL_NAMES[pid] : mk.name, rec,
      lucidChemicals(chem), services, notes, type, subject, emailDate, m.getId()));
  });
  if (!rows.length) {
    // Courtesy visits etc. — keep the note.
    rows.push(lucidRow(svcDate, svcTime, '', '(visit note)', {}, '', '', notes || lucidStrip(text).slice(0, 500),
      type, subject, emailDate, m.getId()));
  }
  return { rows: rows, work: lucidWork(svcDate, svcTime, notes, workText, pools, perPoolText, subject) };
}

// Equipment work an email describes → Equipment Checks entries.
// Text for the whole visit applies to every pool in the email (all six if
// none are listed); a pool's own "services performed" applies to that pool.
function lucidWork(date, time, notes, workText, pools, perPoolText, subject) {
  const out = [], seen = {};
  const all = pools.length ? pools : LUCID_POOL_ORDER;
  const hit = (rule, t) => rule.a.test(t) && rule.b.test(t);
  const add = (rule, pool, why) => {
    const k = rule.id + '|' + pool;
    if (seen[k]) return;
    seen[k] = true;
    out.push({ date: date, time: time, frequency: rule.freq, item_id: rule.id, item: rule.item, pool: pool,
               notes: subject + ': ' + why.slice(0, 300) });
  };
  LUCID_WORK_RULES.forEach(rule => {
    if (hit(rule, notes)) (rule.perPool ? all : ['']).forEach(p => add(rule, p, workText || notes));
    Object.keys(perPoolText).forEach(p => {
      if (perPoolText[p] && hit(rule, perPoolText[p])) add(rule, rule.perPool ? p : '', perPoolText[p]);
    });
  });
  return out;
}

// Adds work entries to Equipment Checks, dated to the visit, skipping any
// already there (same item, pool and day, recorded by Lucid).
function lucidAppendWork(ss, work) {
  const tz = Session.getScriptTimeZone();
  const sh = getEquipSheet(ss);
  const have = {};
  if (sh.getLastRow() > 1) {
    const vals = sh.getDataRange().getValues();
    const h = vals[0].map(x => String(x).trim().toLowerCase());
    const c = n => h.indexOf(n);
    for (let i = 1; i < vals.length; i++) {
      const r = vals[i];
      if (String(r[c('recorded by')]) !== LUCID_BY) continue;
      const dt = r[c('saved at')] instanceof Date ? r[c('saved at')] : new Date(r[c('saved at')]);
      if (isNaN(dt.getTime())) continue;
      have[r[c('item id')] + '|' + r[c('pool')] + '|' + Utilities.formatDate(dt, tz, 'yyyy-MM-dd')] = true;
    }
  }
  const fresh = work.filter(w => {
    const k = w.item_id + '|' + w.pool + '|' + w.date;
    if (have[k]) return false;
    have[k] = true;
    return true;
  });
  if (!fresh.length) return 0;
  fresh.sort((a, b) => a.date.localeCompare(b.date));
  const when = w => {
    const d = new Date(w.date + 'T12:00:00');
    const t = String(w.time || '').match(/(\d{1,2}):(\d{2})\s*([AP])M/i);
    if (t) d.setHours((+t[1] % 12) + (/p/i.test(t[3]) ? 12 : 0), +t[2], 0, 0);
    return d;
  };
  const start = sh.getLastRow() + 1, n = fresh.length;
  sh.getRange(start, 1, n, 1).setNumberFormat('M/d/yyyy h:mm:ss am/pm').setValues(fresh.map(w => [when(w)]));
  sh.getRange(start, 2, n, EQUIP_HEADERS.length - 1).setNumberFormat('@').setValues(fresh.map(w =>
    [LUCID_BY, w.frequency, w.item_id, w.item, w.pool, 'Done', '', '', '', w.notes]));
  return n;
}

function lucidRow(date, time, pid, pool, rec, chem, services, notes, type, subject, emailDate, id) {
  return LUCID_HEADERS.map(h => {
    switch (h) {
      case 'Service Date': return date;
      case 'Time': return time;
      case 'Pool ID': return pid;
      case 'Pool': return pool;
      case 'Chemicals Added': return chem;
      case 'Services Noted': return services;
      case 'Visit Notes': return notes;
      case 'Report Type': return type;
      case 'Email Subject': return subject;
      case 'Email Date': return emailDate;
      case 'Message ID': return id;
      default: return rec[h] !== undefined ? rec[h] : '';
    }
  });
}

// HTML → one line of plain text.
function lucidText(html) {
  let s = String(html || '');
  s = s.replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<br\s*\/?>|<\/(p|div|td|tr|li|h\d)>/gi, ' ');
  s = s.replace(/<[^>]+>/g, ' ');
  s = s.replace(/&nbsp;/g, ' ').replace(/&deg;/g, '°').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
       .replace(/&#39;|&rsquo;|&lsquo;/g, "'").replace(/&uarr;/g, '↑').replace(/&darr;/g, '↓')
       .replace(/&#(\d+);/g, (x, n) => String.fromCharCode(+n))
       .replace(/&#x([0-9a-f]+);/gi, (x, n) => String.fromCharCode(parseInt(n, 16)));
  return s.replace(/\*/g, ' ').replace(/\s+/g, ' ').trim();
}

function lucidStrip(s) { return String(s || '').replace(/[✅✔☑️✅️]/g, ' ').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim(); }

function lucidCleanNotes(s) {
  const boiler = [
    /SKIMMER\s*\|?\s*(?:Service|Work Order) Email/gi, /Your Pool Is Now Sparkling Clean!?/gi,
    /How did we do\?\s*Takes 30 seconds\.\s*Only Lucid Pool (?:and|&) Spa(?: LLC)? will see your response\.?/gi,
    /Rate your visit/gi, /Hi [A-Z][a-z]+,/g,
    /Thank you for choosing Lucid to keep your pool or spa looking great!?\s*Please let us know if there is anything we can do to improve our service!?/gi,
    /Lucid Pool (?:and|&) Spa(?: LLC)?/gi,
  ];
  let t = lucidStrip(s);
  boiler.forEach(b => { t = t.replace(b, ' '); });
  return t.replace(/\s+/g, ' ').trim();
}

// "10 oz liquid chlorine 8 oz alkalinity ↑" → "10 oz liquid chlorine; 8 oz alkalinity up"
function lucidChemicals(s) {
  const t = lucidStrip(s).replace(/↑/g, 'up').replace(/↓/g, 'down');
  if (!t) return '';
  const unit = '(?:oz|fl oz|gal|gallons?|lbs?|pounds?|qt|quarts?|ml|cups?|tabs?|tablets?|scoops?)';
  const re = new RegExp('(\\d+(?:\\.\\d+)?)\\s*(' + unit + ')\\s+(.+?)(?=\\s+\\d+(?:\\.\\d+)?\\s*' + unit + '\\s|$)', 'gi');
  const out = [];
  let m;
  while ((m = re.exec(t))) out.push(m[1] + ' ' + m[2] + ' ' + m[3].trim());
  return out.length ? out.join('; ') : t;
}

// Clears the Lucid Reports tab and re-imports every email (use after a
// change to how emails are read). Work-log entries aren't duplicated.
function rebuildLucidReports() {
  const sh = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(LUCID_SHEET);
  if (sh) sh.clear();
  return importLucidReports();
}

// Run once: imports new Lucid reports every morning around 6am.
function installLucidImportTrigger() {
  ScriptApp.getProjectTriggers().forEach(tr => { if (tr.getHandlerFunction() === 'importLucidReports') ScriptApp.deleteTrigger(tr); });
  ScriptApp.newTrigger('importLucidReports').timeBased().everyDays(1).atHour(6).create();
}
