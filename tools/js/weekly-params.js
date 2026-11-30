
const SHEET_URL = SCRIPT_URL; // reuse same Apps Script
const POOLS_LIST = ['sl-hot','sl-cold','eq-hot','eq-cold','so-hot','so-cold'];

// CH / TDS come from Lucid's emailed service reports (imported into the
// "Lucid Reports" tab each morning). Nobody types them in. They drive the
// LSI on each pool card and show read-only on the Lucid tab.
let _poolStateParams = null;
const LUCID_STALE_DAYS = 10;   // banner if the newest report is older than this

async function fetchPoolState() {
  try {
    const res  = await fetch(SCRIPT_URL + '?action=getPoolState');
    const data = await res.json();
    if (!data.success) return;
    console.log('Lucid CH/TDS loaded · backend version:', data.version);
    _poolStateParams = data.params || {};

    POOLS_LIST.forEach(function(pid) {
      const row = _poolStateParams[pid];
      if (!row) return;
      const cHid = document.getElementById(pid+'-calcium');
      const tHid = document.getElementById(pid+'-tds');
      const upd  = document.getElementById(pid+'-chtds-updated');
      if (row.calcium !== '' && cHid) cHid.value = row.calcium;
      if (row.tds     !== '' && tHid) tHid.value = row.tds;
      if (row.updated && upd)  upd.textContent = row.updated;
      // Lucid tab (read-only)
      const ca = document.getElementById('wpr-'+pid+'-calcium');
      const td = document.getElementById('wpr-'+pid+'-tds');
      const up = document.getElementById('wpr-'+pid+'-updated');
      if (ca) ca.textContent = row.calcium !== '' ? row.calcium : '—';
      if (td) td.textContent = row.tds     !== '' ? row.tds     : '—';
      if (up) up.textContent = (row.calciumDate && row.tdsDate && row.calciumDate !== row.tdsDate)
        ? 'CH ' + fmtDay(row.calciumDate + 'T12:00') + ' · TDS ' + fmtDay(row.tdsDate + 'T12:00')
        : fmtDay(row.updated + 'T12:00');
      if (row.calcium !== '' || row.tds !== '') {
        calc(pid);
        // If the wizard already rendered the review before the values
        // arrived (race condition on resume), refresh the review.
        const st = (typeof _wizState !== 'undefined') && _wizState[pid];
        if (st && st.step >= WIZ_STEPS.length) wizRenderReview(pid);
      }
    });
    applyTuesdayUI();
  } catch(e) {
    console.log('Could not fetch Lucid CH/TDS:', e);
  }
}

// Newest Lucid report date across the pools ('' if none).
function lucidNewestReport() {
  let newest = '';
  POOLS_LIST.forEach(function(pid) {
    const r = _poolStateParams && _poolStateParams[pid];
    if (r && r.updated && r.updated > newest) newest = r.updated;
  });
  return newest;
}

// Banner on the Log tab when no Lucid report has come in for a while
// (Lucid skipped a visit, or the email import stopped).
function applyTuesdayUI() {
  const banner = document.getElementById('tuesday-banner');
  if (!banner || !_poolStateParams) return;
  const newest = lucidNewestReport();
  let days = null;
  if (newest) {
    const d = new Date(newest + 'T00:00:00'), t = new Date(); t.setHours(0,0,0,0);
    days = Math.round((t - d) / 86400000);
  }
  const stale = days === null || days > LUCID_STALE_DAYS;
  const txt = banner.querySelector('.tuesday-banner-text');
  if (txt && stale) {
    txt.innerHTML = newest
      ? '<strong>No Lucid report in ' + days + ' days.</strong> LSI is using CH and TDS from their ' + fmtDay(newest + 'T12:00') + ' report. Let Dini know if Lucid has been in since then.'
      : '<strong>No Lucid report found.</strong> LSI can\'t be calculated until a Lucid service report comes in. Let Dini know.';
  }
  banner.style.display = stale ? 'flex' : 'none';
}

// Format any date string to "Wed May 28" — strip time and timezone
function fmtDay(str) {
  if (!str) return '';
  try {
    const d = new Date(str);
    if (isNaN(d.getTime())) {
      // If it's already something like "May 28, 2026, 1:21 PM", parse what we can
      const m = String(str).match(/(\w+ \d{1,2})/);
      return m ? m[1] : str;
    }
    return d.toLocaleDateString('en-US', { weekday:'short', month:'short', day:'numeric' });
  } catch(e) { return str; }
}

// On page load: fetch CH/TDS and today's saved pool status
fetchPoolState();
fetchTodayStatus();
updateSummaryStatus();


function wizJumpTo(pid, stepIndex) {
  const st = _wizState[pid];
  if (!st) return;
  // Only allow jumping to completed steps or current step
  if (stepIndex > st.step) return;
  st.step = stepIndex;
  wizRender(pid);
  wizSaveLocal(pid);
}

// ─── RECORDED BY (kept in sync with the Log and Equipment tabs) ───
(function initWeeklyStaff() {
  const sel  = document.getElementById('weekly-staff');
  const main = document.getElementById('session-staff');
  if (!sel || !main) return;
  sel.innerHTML = main.innerHTML;
  sel.value = main.value;
  sel.addEventListener('change', function() {
    sel.classList.remove('required-error');
    const m = document.getElementById('weekly-staff-msg'); if (m) m.style.display = 'none';
    main.value = sel.value; main.dispatchEvent(new Event('change'));
  });
  main.addEventListener('change', function() { if (sel.value !== main.value) sel.value = main.value; });
})();
