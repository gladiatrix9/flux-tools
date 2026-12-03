// ─── POOL DEFINITIONS ────────────────────────────────────────
const POOLS = {
  'sl-hot':  { room: 'Social Lounge', type: 'hot',  vol: 1822 },
  'sl-cold': { room: 'Social Lounge', type: 'cold', vol: 1106 },
  'eq-hot':  { room: 'Equinox',       type: 'hot',  vol: 888  },
  'eq-cold': { room: 'Equinox',       type: 'cold', vol: 490  },
  'so-hot':  { room: 'Solstice',      type: 'hot',  vol: 888  },
  'so-cold': { room: 'Solstice',      type: 'cold', vol: 490  },
};

// ─── BASE DOSES (from Lucid dosing reference) ─────────────────
// cl: fl oz per +1 ppm free chlorine (12.5% Hasachlor)
// alk: oz by weight per +10 ppm alkalinity (sodium bicarbonate)
// (ph: fl oz per -0.1 pH — auto-doser handles, not host action)
const DOSES = {
  'sl-hot':  { cl: 1.82, alk: 2.55, ch: 1.37, ph: 0.90 },
  'sl-cold': { cl: 1.11, alk: 1.55, ch: 0.83, ph: 0.55 },
  'eq-hot':  { cl: 0.89, alk: 1.24, ch: 0.67, ph: 0.44 },
  'eq-cold': { cl: 0.49, alk: 0.69, ch: 0.37, ph: 0.25 },
  'so-hot':  { cl: 0.89, alk: 1.24, ch: 0.67, ph: 0.44 },
  'so-cold': { cl: 0.49, alk: 0.69, ch: 0.37, ph: 0.25 },
};
// ph: fl oz muriatic acid per -0.1 pH unit (31.45% HCl)

// ─── DOSE FORMATTING ─────────────────────────────────────────
// Chlorine: fl oz (liquid)
function fmtDry(ozWeight) {
  return (Math.round(ozWeight * 2) / 2) + ' oz';
}

function fmtLiquid(floz) {
  return `${Math.round(floz * 10) / 10} fl oz`;
}

// Alkalinity: oz weight → tablespoons or cups
// 1 tbsp baking soda ≈ 0.49 oz by weight


// ─── RANGES ──────────────────────────────────────────────────
// free.ok = the comfortable range (no action). Below warnLow = urgent
// manual dosing + feed check. Above warnHigh = pause the feed.
// orp = how the IPS display reading is judged; bands sit around the
// commissioning set levels (spa 750 mV, plunge 700 mV — O&M manual).
function getRanges(type) {
  return {
    temp: type === 'hot'
      ? { okLow:100, okHigh:106, warnLow:98,  warnHigh:108 }
      : { okLow:45,  okHigh:58,  warnLow:40,  warnHigh:65  },
    free: type === 'hot'
      ? { okLow:2.5, okHigh:5,   warnLow:2,   warnHigh:6   }
      : { okLow:1.5, okHigh:4,   warnLow:1,   warnHigh:5   },
    combined: { warnHigh: 0.5 },
    ph:  { okLow:7.4, okHigh:7.6, warnLow:7.2, warnHigh:7.8 },
    alk: { okLow:80,  okHigh:100, warnLow:60,  warnHigh:120 },
    orp: type === 'hot'
      ? { okLow:700, okHigh:800, warnLow:650, warnHigh:850 }
      : { okLow:650, okHigh:750, warnLow:600, warnHigh:800 },
  };
}

// ─── IPS M920 ORP1 SET LEVEL — host adjustment guardrails ────
// default = commissioning set level (O&M manual, "Setpoints"), used only
// until the current set level has been recorded. Hosts move it 5 mV at a
// time, once per pool per day. No min/max: ORP doesn't track real
// chlorine closely enough to cap it — every change is logged instead.
const ORP_SET = {
  hot:  { default: 750, step: 5 },
  cold: { default: 700, step: 5 },
};

// pH difference (IPS display vs adjusted Taylor) that calls for a pH Cal.
const PH_CAL_THRESHOLD = 0.2;

// Our Taylor color-match pH reads about 0.3 higher than Lucid's electronic
// meter (Nov 2026: 213 same-day pairs, average +0.27, median +0.28; next-day
// pairs average +0.31). Hosts enter the color match as they see it; the
// tool applies this once, in adjustedPh(), and everything downstream
// (ranges, LSI, dosing, controller calibration) uses the adjusted value.
const TAYLOR_PH_OFFSET = 0.3;
function adjustedPh(read) {
  return isNaN(read) ? NaN : Math.round((read - TAYLOR_PH_OFFSET) * 10) / 10;
}

// Latest Equipment Checks entries, keyed "itemId|poolId" — filled by
// equipment-checks.js on load. Used for the once-a-day ORP guardrail
// and to know the current ORP set level.
let _equipLast = {};
let _equipToday = '';

function currentOrpSetLevel(poolId) {
  const e = _equipLast['orp-setlevel|' + poolId];
  const v = e ? parseFloat(e.to) : NaN;
  return isNaN(v) ? null : v;
}
function orpAdjustedToday(poolId) {
  const e = _equipLast['orp-setlevel|' + poolId];
  // A baseline recording ("Recorded") doesn't count as an adjustment.
  return !!(e && _equipToday && e.date === _equipToday && (e.result === 'Adjusted' || e.result === 'Changed')) ? e : null;
}

// History (oldest → newest) for trended items, keyed "itemId|poolId".
let _equipHist = {};

// ─── IPS M920 SETTINGS RECORD ────────────────────────────────
// Each controller's settings are recorded once on the Equipment tab, then
// again whenever anything changes. `def` = factory default from the IPS
// manual (shown as a placeholder only — not assumed to be what's set).
const IPS_SETTINGS = [
  { id:'ips-ph-setlevel',   grp:'pH',   label:'Set Level',  unit:'',   def:'7.4', step:'0.1' },
  { id:'ips-ph-high',       grp:'pH',   label:'High Alert', unit:'',   def:'8.0', step:'0.1' },
  { id:'ips-ph-low',        grp:'pH',   label:'Low Alert',  unit:'',   def:'7.0', step:'0.1' },
  { id:'ips-ph-overtimer',  grp:'pH',   label:'Over Timer', unit:'',   def:'60',  text:true },
  { id:'orp-setlevel',      grp:'ORP1', label:'Set Level',  unit:'mV', def:'650', step:'5' },
  { id:'ips-orp-high',      grp:'ORP1', label:'High Alert', unit:'mV', def:'900', step:'5' },
  { id:'ips-orp-low',       grp:'ORP1', label:'Low Alert',  unit:'mV', def:'100', step:'5' },
  { id:'ips-orp-overtimer', grp:'ORP1', label:'Over Timer', unit:'',   def:'60',  text:true },
];

// Last recorded value of a controller setting, or null if never recorded.
function ipsSetting(poolId, id) {
  const e = _equipLast[id + '|' + poolId];
  if (!e) return null;
  const v = (e.to !== undefined && e.to !== '') ? e.to : e.value;
  return (v === undefined || v === '') ? null : String(v);
}
function ipsSettingNum(poolId, id) {
  const v = parseFloat(ipsSetting(poolId, id));
  return isNaN(v) ? null : v;
}

// ─── CHIP HELPERS ────────────────────────────────────────────
function setChip(id, text, st) {
  const el = document.getElementById(id);
  if (!el) return;
  el.className = `result-chip ${st}`;
  el.innerHTML = `<span class="chip-dot"></span>${text}`;
}
function clearChip(id, ph = '— ppm') {
  const el = document.getElementById(id);
  if (!el) return;
  el.className = 'result-chip empty';
  el.innerHTML = `<span class="chip-dot"></span>${ph}`;
}

