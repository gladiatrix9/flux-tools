// ══════ POOL TRENDS TAB ══════════════════════════════════════
// Run buildPoolTrends() once from the Apps Script editor. It creates (or
// rebuilds) a "Pool Trends" tab modelled on "(EX: Water Quality Graph)":
//   • B2: pick a pool    • B3: pick a date range
//   • Three charts that redraw when either changes:
//       1. Water temp & alkalinity (ours + Lucid's)
//       2. pH (our Taylor + Lucid's meter) and chlorine
//       3. LSI
// The chart data is built by one formula in AA1 from "Daily Log",
// " may 1 archive Daily Log" and "Lucid Reports", so it stays current
// with no script running.
//
// Every value is graphed exactly as recorded in the cells (no adjustment).

const TRENDS_SHEET = 'Pool Trends';
const TRENDS_POOLS = ['Social Lounge Hot', 'Social Lounge Cold', 'Equinox Hot', 'Equinox Cold',
                      'Solstice Hot', 'Solstice Cold'];
const TRENDS_RANGES = ['Last 30 days', 'Last 90 days', 'Last 180 days', 'Last 365 days', 'All time'];

function buildPoolTrends() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sh = ss.getSheetByName(TRENDS_SHEET);
  if (sh) { sh.getCharts().forEach(c => sh.removeChart(c)); sh.clear(); sh.clearConditionalFormatRules(); }
  else    { sh = ss.insertSheet(TRENDS_SHEET, 0); }
  if (sh.getMaxRows() < 4000) sh.insertRowsAfter(sh.getMaxRows(), 4000 - sh.getMaxRows());
  if (sh.getMaxColumns() < 36) sh.insertColumnsAfter(sh.getMaxColumns(), 36 - sh.getMaxColumns());

  // ── Controls ──
  sh.getRange('A1').setValue('Pool Trends').setFontSize(16).setFontWeight('bold');
  sh.getRange('A2:A3').setValues([['Pool'], ['Show']]).setFontWeight('bold');
  sh.getRange('B2').setValue(TRENDS_POOLS[0])
    .setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(TRENDS_POOLS, true).build());
  sh.getRange('B3').setValue('Last 90 days')
    .setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(TRENDS_RANGES, true).build());
  sh.getRange('B2:B3').setBackground('#fff2cc').setFontWeight('bold');
  sh.getRange('C2').setValue('← pick a pool and a date range; the charts update on their own.')
    .setFontColor('#666666').setFontStyle('italic').setWrap(false);
  sh.getRange('C3').setValue('All values are plotted exactly as recorded. Our Taylor pH reads ~0.3 higher than Lucid\'s meter.')
    .setFontColor('#666666').setFontStyle('italic').setWrap(false);
  sh.setColumnWidth(1, 70);
  sh.setColumnWidth(2, 170);

  // ── Chart data (AA:AI) ──
  sh.getRange('Z1').setValue('Chart data →').setFontColor('#999999');
  sh.getRange('AA1').setFormula(trendsFormula_());
  sh.getRange('AA2:AA4000').setNumberFormat('M/d/yy h:mm');
  sh.getRange('AB2:AI4000').setNumberFormat('0.0#');
  sh.getRange('AA1:AI1').setFontWeight('bold').setBackground('#eeeeee');

  // ── Charts ──
  const col = c => sh.getRange(c + '1:' + c + '4000');
  const dates = col('AA');
  const base = {
    width: 1050, height: 420, interpolateNulls: true, curveType: 'none', legend: { position: 'right' },
    hAxis: { title: 'Date', format: 'MMM d' }, pointSize: 3, lineWidth: 2,
  };
  const make = (ranges, row, opts) => {
    let b = sh.newChart().asLineChart().setNumHeaders(1).setPosition(row, 1, 10, 10);
    ranges.forEach(r => { b = b.addRange(r); });
    const all = Object.assign({}, base, opts);
    Object.keys(all).forEach(k => { b = b.setOption(k, all[k]); });
    sh.insertChart(b.build());
  };

  // 1. Water temp & alkalinity
  make([dates, col('AB'), col('AC'), col('AD')], 5, {
    title: 'Water Temp & Alkalinity',
    vAxes: { 0: { title: 'Temp (°F) / Alkalinity (ppm)', viewWindow: { min: 0 } } },
    series: { 0: { color: '#4a86e8' }, 1: { color: '#cc0000' }, 2: { color: '#f1c232' } },
  });
  // 2. pH and chlorine (pH on the right axis)
  make([dates, col('AE'), col('AF'), col('AG'), col('AH')], 27, {
    title: 'pH & Chlorine',
    vAxes: { 0: { title: 'Chlorine (ppm)', viewWindow: { min: 0, max: 8 } },
             1: { title: 'pH', viewWindow: { min: 6.6, max: 8.2 } } },
    series: { 0: { targetAxisIndex: 1, color: '#674ea7' },
              1: { targetAxisIndex: 1, color: '#e06666' },
              2: { targetAxisIndex: 0, color: '#e69138' },
              3: { targetAxisIndex: 0, color: '#999999' } },
  });
  // 3. LSI
  make([dates, col('AI')], 49, {
    title: 'Saturation Index (LSI)',
    vAxes: { 0: { title: 'LSI  (balanced −0.3 to +0.3)', viewWindow: { min: -1, max: 0.6 } } },
    series: { 0: { color: '#38761d' } },
  });

  ss.setActiveSheet(sh);
  return 'Pool Trends built';
}

function trendsFormula_() {
  // Vectorised (no MAP/LAMBDA over the whole log) so it stays well inside
  // Sheets' calculation limits. IFERROR(0/0) is used to make empty cells.
  const names = TRENDS_POOLS.map(n => '"' + n + '"').join(';');
  return `=LET(
poolNames,{${names}},
poolIds,{"sl-hot";"sl-cold";"eq-hot";"eq-cold";"so-hot";"so-cold"},
poolRts,{"Social Lounge|HOT";"Social Lounge|COLD";"Equinox|HOT";"Equinox|COLD";"Solstice|HOT";"Solstice|COLD"},
poolId,XLOOKUP($B$2,poolNames,poolIds), poolRt,XLOOKUP($B$2,poolNames,poolRts),
startDay,IF($B$3="All time",0,TODAY()-VALUE(REGEXEXTRACT($B$3,"\\d+"))),
allRows,VSTACK('Daily Log'!A2:W,' may 1 archive Daily Log'!A2:W),
logRows,FILTER(allRows,CHOOSECOLS(allRows,20)<>""),
stamp,ARRAYFORMULA(IFERROR(VALUE(SUBSTITUTE(CHOOSECOLS(logRows,20),",","")),0)),
isMine,ARRAYFORMULA((CHOOSECOLS(logRows,21)=poolId)+(CHOOSECOLS(logRows,21)="")*(CHOOSECOLS(logRows,2)&"|"&CHOOSECOLS(logRows,3)=poolRt)),
picked,FILTER(HSTACK(stamp,logRows),isMine>0,stamp>=MAX(startDay,1)),
pickedTime,CHOOSECOLS(picked,1),
gap,ARRAYFORMULA(IFERROR(pickedTime/0)),
toNum,LAMBDA(col,ARRAYFORMULA(IF(col="",IFERROR(0/0),IFERROR(VALUE(col),IFERROR(0/0))))),
phVals,toNum(CHOOSECOLS(picked,11)),
ourRows,HSTACK(pickedTime,toNum(CHOOSECOLS(picked,6)),toNum(CHOOSECOLS(picked,13)),gap,
  phVals,gap,
  toNum(CHOOSECOLS(picked,8)),toNum(CHOOSECOLS(picked,10)),toNum(CHOOSECOLS(picked,17))),
lucRows,FILTER('Lucid Reports'!A2:H,'Lucid Reports'!C2:C=poolId),
lucStamp,ARRAYFORMULA(CHOOSECOLS(lucRows,1)+IFERROR(TIMEVALUE(CHOOSECOLS(lucRows,2)),0.5)),
lucPicked,FILTER(HSTACK(lucStamp,lucRows),lucStamp>=MAX(startDay,1)),
lucTime,CHOOSECOLS(lucPicked,1),
lgap,ARRAYFORMULA(IFERROR(lucTime/0)),
lucOut,HSTACK(lucTime,lgap,lgap,toNum(CHOOSECOLS(lucPicked,9)),lgap,toNum(CHOOSECOLS(lucPicked,8)),lgap,lgap,lgap),
VSTACK({"Date","Water Temp (°F)","Alkalinity (ppm)","Lucid Alkalinity (ppm)","pH (Taylor, as entered)","Lucid pH (meter)","Free Chlorine (ppm)","Combined Chlorine (ppm)","LSI"},
  SORT(IFERROR(VSTACK(ourRows,lucOut),ourRows),1,TRUE)))`;
}

// ══════ FILL MISSING LSI IN DAILY LOG ═══════════════════════
// Run fillMissingLsi() once. For every Daily Log row that has temp, pH,
// alkalinity, CH and TDS but no LSI, it calculates the LSI the same way
// the tools do (lsi-calc.js) and writes it in. It follows the convention
// of the time the row was saved: rows before Nov 30, 2026, 1 PM use the
// pH as entered (that's how the tool calculated then); later rows use
// the adjusted pH (entered − 0.3). Obvious typos (pH outside 6–9,
// alkalinity over 300 ppm) are skipped and listed in the log.

const LSI_PH_CUTOVER = new Date(2026, 10, 30, 13, 0, 0);   // Nov 30, 2026 1:00 PM

function fillMissingLsi() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sh = ss.getSheetByName('Daily Log');
  const vals = sh.getDataRange().getValues();
  const h = vals[0].map(x => String(x).trim().toLowerCase());
  const c = n => h.indexOf(n);
  const iT = c('temp (°f)'), iPh = c('ph'), iTa = c('alkalinity — ppm'), iCa = c('calcium hardness (ppm)'),
        iTds = c('tds (ppm)'), iL = c('lsi'), iS = c('saved at');
  const num = v => (v === '' || v === null) ? NaN : Number(v);
  const filled = [], skipped = [];
  for (let i = 1; i < vals.length; i++) {
    const r = vals[i];
    if (String(r[iL]).trim() !== '') continue;
    const t = num(r[iT]), ph = num(r[iPh]), ta = num(r[iTa]), ca = num(r[iCa]), tds = num(r[iTds]);
    if ([t, ph, ta, ca, tds].some(v => isNaN(v) || v <= 0)) continue;
    if (ph < 6 || ph > 9 || ta > 300) { skipped.push(i + 1); continue; }
    const saved = r[iS] instanceof Date ? r[iS] : new Date(String(r[iS]).replace(',', ''));
    const usePh = (!isNaN(saved) && saved >= LSI_PH_CUTOVER) ? ph - 0.3 : ph;
    const lsi = lsiCalc_(usePh, t, ca, ta, tds);
    sh.getRange(i + 1, iL + 1).setValue(lsi);
    filled.push((i + 1) + ': ' + lsi);
  }
  Logger.log('Filled ' + filled.length + ' rows: ' + filled.join(', '));
  Logger.log('Skipped (look like typos) rows: ' + (skipped.join(', ') || 'none'));
}

// Same tables and interpolation as tools/js/lsi-calc.js.
function lsiCalc_(pH, tempF, ca, ta, tds) {
  const look = (pts, v) => {
    if (v <= pts[0][0]) return pts[0][1];
    if (v >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
      if (v >= x0 && v <= x1) return y0 + (y1 - y0) * (v - x0) / (x1 - x0);
    }
    return pts[pts.length - 1][1];
  };
  const tf = look([[0,0.0],[3,0.1],[8,0.2],[12,0.3],[16,0.4],[19,0.5],[24,0.6],[29,0.7],[34,0.8],[40,0.9],[53,1.0]], (tempF - 32) * 5 / 9);
  const cf = look([[5,0.3],[25,1.0],[50,1.3],[75,1.5],[100,1.6],[150,1.8],[200,1.9],[300,2.1],[400,2.2],[800,2.5],[1000,2.6]], ca);
  const af = look([[5,0.7],[25,1.4],[50,1.7],[75,1.9],[100,2.0],[150,2.2],[200,2.3],[300,2.5],[400,2.6],[800,2.9],[1000,3.0]], ta);
  const k = tds < 1000 ? 12.1 : tds < 2000 ? 12.2 : 12.3;
  return Math.round((pH + tf + cf + af - k) * 100) / 100;
}

// ══════ FILL MISSING CH / TDS IN DAILY LOG (ESTIMATES) ═══════
// Run fillMissingChTds() once. For Daily Log rows that have temp, pH and
// alkalinity but no CH/TDS, it fills in that pool's CH and TDS from the
// Lucid report closest before the test (or the first one after, if none
// before). Each filled cell gets a note saying it's an estimate and which
// report it came from. Then it runs fillMissingLsi() so those rows get an
// LSI too. CH barely moves (~450–550) and TDS only changes the LSI
// constant in big steps (under 1,000 / under 2,000 / above), so the
// estimates move the LSI very little.

function fillMissingChTds() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sh = ss.getSheetByName('Daily Log');
  const vals = sh.getDataRange().getValues();
  const h = vals[0].map(x => String(x).trim().toLowerCase());
  const c = n => h.indexOf(n);
  const iT = c('temp (°f)'), iPh = c('ph'), iTa = c('alkalinity — ppm'), iCa = c('calcium hardness (ppm)'),
        iTds = c('tds (ppm)'), iS = c('saved at'), iP = c('pool id'), iRoom = c('room'), iPool = c('pool');
  const ROOM = { 'Social Lounge': 'sl', 'Equinox': 'eq', 'Solstice': 'so' };
  const blank = v => v === '' || v === null;

  // Lucid readings per pool, oldest first: { t, ch, tds, day }
  const tz = ss.getSpreadsheetTimeZone();
  const lr = ss.getSheetByName('Lucid Reports').getDataRange().getValues();
  const lh = lr[0].map(x => String(x).trim().toLowerCase());
  const lc = n => lh.indexOf(n);
  const luc = {};
  for (let i = 1; i < lr.length; i++) {
    const r = lr[i], pid = String(r[lc('pool id')] || ''), d = r[lc('service date')];
    if (!pid || !(d instanceof Date)) continue;
    (luc[pid] = luc[pid] || []).push({ t: d.getTime(), ch: r[lc('total hardness')], tds: r[lc('tds')],
      day: Utilities.formatDate(d, tz, 'MMM d, yyyy') });
  }
  Object.keys(luc).forEach(p => luc[p].sort((a, b) => a.t - b.t));
  // Latest non-blank value of a field on or before t (else the first after).
  const pick = (pid, t, field) => {
    const list = (luc[pid] || []).filter(x => !blank(x[field]));
    if (!list.length) return null;
    let best = null;
    list.forEach(x => { if (x.t <= t) best = x; });
    return best || list[0];
  };

  let n = 0;
  for (let i = 1; i < vals.length; i++) {
    const r = vals[i];
    if ([iT, iPh, iTa].some(k => blank(r[k]))) continue;
    if (!blank(r[iCa]) && !blank(r[iTds])) continue;
    let pid = String(r[iP] || '');
    if (!pid) pid = (ROOM[String(r[iRoom])] || '') + '-' + String(r[iPool]).toLowerCase();
    const saved = r[iS] instanceof Date ? r[iS] : new Date(String(r[iS]).replace(',', ''));
    if (isNaN(saved)) continue;
    const ch = blank(r[iCa]) ? pick(pid, saved.getTime(), 'ch') : null;
    const td = blank(r[iTds]) ? pick(pid, saved.getTime(), 'tds') : null;
    if (ch) sh.getRange(i + 1, iCa + 1).setValue(ch.ch).setNote('Estimate: from Lucid report ' + ch.day);
    if (td) sh.getRange(i + 1, iTds + 1).setValue(td.tds).setNote('Estimate: from Lucid report ' + td.day);
    if (ch || td) n++;
  }
  Logger.log('Filled estimated CH/TDS on ' + n + ' rows.');
  SpreadsheetApp.flush();
  fillMissingLsi();
}

// ══════ REPLACE PLACEHOLDER CH / TDS WITH LUCID'S NUMBERS ════
// Run replacePlaceholderChTds() once. Some early Daily Log rows carry
// placeholder CH/TDS (210 / 850) instead of real readings. This replaces
// them with the pool's Lucid numbers (closest report on or before the test),
// adds an "Estimate: from Lucid report …" note, and recalculates that row's
// LSI with the new numbers (same method the tools used at the time).

const PLACEHOLDER_CH_TDS = [[210, 850]];

function replacePlaceholderChTds() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sh = ss.getSheetByName('Daily Log');
  const vals = sh.getDataRange().getValues();
  const h = vals[0].map(x => String(x).trim().toLowerCase());
  const c = n => h.indexOf(n);
  const iT = c('temp (°f)'), iPh = c('ph'), iTa = c('alkalinity — ppm'), iCa = c('calcium hardness (ppm)'),
        iTds = c('tds (ppm)'), iL = c('lsi'), iS = c('saved at'), iP = c('pool id'), iRoom = c('room'), iPool = c('pool');
  const ROOM = { 'Social Lounge': 'sl', 'Equinox': 'eq', 'Solstice': 'so' };
  const pick = lucidPicker_(ss);
  const done = [];
  for (let i = 1; i < vals.length; i++) {
    const r = vals[i];
    if (!PLACEHOLDER_CH_TDS.some(p => Number(r[iCa]) === p[0] && Number(r[iTds]) === p[1])) continue;
    let pid = String(r[iP] || '');
    if (!pid) pid = (ROOM[String(r[iRoom])] || '') + '-' + String(r[iPool]).toLowerCase();
    const saved = r[iS] instanceof Date ? r[iS] : new Date(String(r[iS]).replace(',', ''));
    if (isNaN(saved)) continue;
    const ch = pick(pid, saved.getTime(), 'ch'), td = pick(pid, saved.getTime(), 'tds');
    if (!ch || !td) continue;
    sh.getRange(i + 1, iCa + 1).setValue(ch.ch).setNote('Estimate: from Lucid report ' + ch.day + ' (was 210, a placeholder)');
    sh.getRange(i + 1, iTds + 1).setValue(td.tds).setNote('Estimate: from Lucid report ' + td.day + ' (was 850, a placeholder)');
    const t = Number(r[iT]), ph = Number(r[iPh]), ta = Number(r[iTa]);
    if (t > 0 && ph >= 6 && ph <= 9 && ta > 0 && ta <= 300) {
      const usePh = saved >= LSI_PH_CUTOVER ? ph - 0.3 : ph;
      sh.getRange(i + 1, iL + 1).setValue(lsiCalc_(usePh, t, Number(ch.ch), ta, Number(td.tds)));
    }
    done.push(i + 1);
  }
  Logger.log('Replaced placeholder CH/TDS on ' + done.length + ' rows: ' + done.join(', '));
}

// Returns pick(poolId, timeMs, 'ch'|'tds') → closest Lucid reading on or
// before that time (else the first after), as { ch, tds, day }.
function lucidPicker_(ss) {
  const tz = ss.getSpreadsheetTimeZone();
  const lr = ss.getSheetByName('Lucid Reports').getDataRange().getValues();
  const lh = lr[0].map(x => String(x).trim().toLowerCase());
  const lc = n => lh.indexOf(n);
  const luc = {};
  for (let i = 1; i < lr.length; i++) {
    const r = lr[i], pid = String(r[lc('pool id')] || ''), d = r[lc('service date')];
    if (!pid || !(d instanceof Date)) continue;
    (luc[pid] = luc[pid] || []).push({ t: d.getTime(), ch: r[lc('total hardness')], tds: r[lc('tds')],
      day: Utilities.formatDate(d, tz, 'MMM d, yyyy') });
  }
  Object.keys(luc).forEach(p => luc[p].sort((a, b) => a.t - b.t));
  return (pid, t, field) => {
    const list = (luc[pid] || []).filter(x => x[field] !== '' && x[field] !== null);
    if (!list.length) return null;
    let best = null;
    list.forEach(x => { if (x.t <= t) best = x; });
    return best || list[0];
  };
}

// ══════ RECOVER ACTION NOTES SAVED AS #ERROR! ═══════════════
// Run recoverActionNotes() once. Notes that began with "+" (e.g.
// "+2.1 fl oz H") were stored by Sheets as broken formulas. The text is
// still inside the formula, so this turns each one back into plain text
// and logs what it restored.
function recoverActionNotes() {
  const sh = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName('Daily Log');
  const h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(x => String(x).trim().toLowerCase());
  const out = [];
  ['action taken', 'recommended action'].forEach(name => {
    const col = h.indexOf(name) + 1;
    if (!col) return;
    const rng = sh.getRange(2, col, sh.getLastRow() - 1, 1);
    const f = rng.getFormulas();
    f.forEach((r, i) => {
      if (!r[0]) return;
      const text = r[0].replace(/^=/, '');
      sh.getRange(i + 2, col).setValue("'" + text);
      out.push('row ' + (i + 2) + ' (' + name + '): ' + text);
    });
  });
  Logger.log('Restored ' + out.length + ' notes:\n' + out.join('\n'));
}
