'use strict';
/*
  90 Days — personal journal & habit app.
  Everything is saved on this device only (browser "localStorage").
  Nothing is ever sent to a server.
*/

/* =========================================================
   1. SAVING & LOADING
   ========================================================= */
const STORE_KEY = 'ninety-day-journal';
const APP_ID = 'ninety-day-journal';
const APP_VERSION = '1.1';

function emptyData() {
  return {
    app: APP_ID,
    version: 1,
    setup: null,        // start date, one thing, fear-setting, habits, sessions
    days: {},           // one entry per date: habit ticks + journal text
    sessionsDone: {},   // session id -> date it was finished
    weekly: {},         // Sunday check-ins, keyed by the week's Monday
    meta: { createdAt: new Date().toISOString(), lastExport: null }
  };
}

const Store = {
  data: null,
  load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      this.data = raw ? Object.assign(emptyData(), JSON.parse(raw)) : emptyData();
    } catch (e) {
      console.error(e);
      this.data = emptyData();
    }
    return this.data;
  },
  save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.data));
      return true;
    } catch (e) {
      console.error(e);
      toast('Could not save — your phone storage may be full.');
      return false;
    }
  },
  isSetUp() { return !!(this.data && this.data.setup); }
};

// Ask the phone to treat our data as important so it isn't cleared automatically.
if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persist().catch(() => {});
}

/* =========================================================
   2. SMALL HELPERS
   ========================================================= */
// Dates are stored as "YYYY-MM-DD" in YOUR local time zone (not UTC).
function dateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function parseKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function isValidKey(key) {
  return /^\d{4}-\d{2}-\d{2}$/.test(key || '') && !isNaN(parseKey(key));
}
function prettyDate(key) {
  return parseKey(key).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}
function uid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
// Makes typed text safe to show on screen.
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function clone(x) { return JSON.parse(JSON.stringify(x)); }

let toastTimer;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

/* =========================================================
   3. SCREENS (which page is showing)
   ========================================================= */
const view = document.getElementById('view');
const tabs = document.getElementById('tabs');

function route() {
  const isSetUp = Store.isSetUp();
  tabs.hidden = !isSetUp;
  view.className = '';
  // Addresses look like #today, #history, #day/2026-12-01, #week/2026-11-30
  let [page, param] = (location.hash || '#today').slice(1).split('/');

  if (!isSetUp) page = 'setup';
  else if (!['today', 'history', 'settings', 'day', 'week'].includes(page)) page = 'today';
  if ((page === 'day' || page === 'week') && !isValidKey(param)) page = 'history';

  const tab = (page === 'day' || page === 'week') ? 'history' : page;
  tabs.querySelectorAll('a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab));
  window.scrollTo(0, 0);

  if (page === 'setup') renderSetup(true);
  else if (page === 'settings') renderSetup(false);
  else if (page === 'today') renderToday();
  else if (page === 'history') renderHistory();
  else if (page === 'day') renderDay(param);
  else if (page === 'week') renderWeek(param);
}
window.addEventListener('hashchange', route);

/* =========================================================
   PLAN LOGIC (what day it is, what's done, what's next)
   ========================================================= */
const TOTAL_DAYS = 90;
// Your "day" starts at 3am, so a late-night check-in at 12:30am still counts for the day before.
const DAY_START_HOUR = 3;

function todayKey() {
  const d = new Date();
  d.setHours(d.getHours() - DAY_START_HOUR);
  return dateKey(d);
}
function addDays(key, n) {
  const d = parseKey(key);
  d.setDate(d.getDate() + n);
  return dateKey(d);
}
function daysBetween(a, b) { return Math.round((parseKey(b) - parseKey(a)) / 86400000); }
function dayNumber(key) { return daysBetween(Store.data.setup.startDate, key) + 1; }

// Get the saved entry for a date (optionally creating an empty one).
function getDay(key, create) {
  let d = Store.data.days[key];
  if (!d && create) {
    d = Store.data.days[key] = { habits: {}, habitIds: [], morning: '', evening: { well: '', blocked: '', tomorrow: '' } };
  }
  return d;
}
// Whenever today's entry changes, remember which habits existed that day,
// so editing your habit list later never rewrites past days.
function touchToday() {
  const d = getDay(todayKey(), true);
  d.habitIds = Store.data.setup.habits.map(h => h.id);
  return d;
}
function habitsForDay(key) {
  const d = getDay(key);
  return (key === todayKey() || !d || !d.habitIds || !d.habitIds.length)
    ? Store.data.setup.habits.map(h => h.id)
    : d.habitIds;
}
// A day is complete when every habit is checked (full or shrunk).
function isDayComplete(key) {
  const d = getDay(key);
  if (!d) return false;
  const ids = habitsForDay(key);
  return ids.length > 0 && ids.every(id => d.habits[id]);
}
function sessionsDoneOn(key) {
  return Object.keys(Store.data.sessionsDone).filter(id => Store.data.sessionsDone[id] === key);
}
function hasJournal(d) {
  return !!(d && ((d.morning || '').trim() || Object.values(d.evening || {}).some(v => (v || '').trim())));
}
function dayHasActivity(key) {
  const d = getDay(key);
  return !!((d && Object.keys(d.habits).length) || hasJournal(d) || sessionsDoneOn(key).length);
}
function nextSession() {
  const list = Store.data.setup.sessions;
  const i = list.findIndex(s => !Store.data.sessionsDone[s.id]);
  return i === -1 ? null : { ...list[i], index: i };
}
// How many days in a row (before today) were skipped entirely.
function missedDaysBeforeToday() {
  const today = todayKey();
  const start = Store.data.setup.startDate;
  let k = addDays(today, -1), missed = 0;
  while (daysBetween(start, k) >= 0 && !dayHasActivity(k)) { missed++; k = addDays(k, -1); }
  return missed;
}

/* =========================================================
   TODAY SCREEN
   ========================================================= */
let renderedFor = null; // which date the Today screen was drawn for

function renderToday() {
  const s = Store.data.setup;
  const today = todayKey();
  const n = dayNumber(today);
  renderedFor = today;

  // Before the start date
  if (n < 1) {
    const left = 1 - n;
    view.innerHTML = `
      <h1>Your 90 days start ${left === 1 ? 'tomorrow' : `in ${left} days`}</h1>
      <p class="lede">${esc(prettyDate(s.startDate))}</p>
      ${s.oneThing ? `<div class="card"><p class="label">Your one thing</p><p class="onething">${esc(s.oneThing)}</p></div>` : ''}
      <p class="hint">Your checklist appears here on day 1. You can still change anything in the Setup tab.</p>`;
    return;
  }

  // After day 90
  if (n > TOTAL_DAYS) {
    view.innerHTML = `
      <h1>Cycle complete</h1>
      <p class="lede">Your 90 days ended on ${esc(prettyDate(addDays(s.startDate, TOTAL_DAYS - 1)))}.</p>
      <a class="btn btn-primary btn-block" href="#history">See your 90 days</a>`;
    return;
  }

  const hour = new Date().getHours();
  const isEvening = hour >= 16 || hour < DAY_START_HOUR;
  const day = getDay(today) || { morning: '', evening: {} };
  const missed = dayHasActivity(today) ? 0 : missedDaysBeforeToday();
  const isSunday = parseKey(today).getDay() === 0;
  const lastExp = Store.data.meta.lastExport;
  const exportedToday = lastExp && dateKey(new Date(lastExp)) === dateKey();
  const yesterdayPlan = ((getDay(addDays(today, -1)) || {}).evening || {}).tomorrow;
  const pct = Math.round((n / TOTAL_DAYS) * 100);

  view.innerHTML = `
    <header class="today-head">
      <h1>Day ${n} <span class="of">of ${TOTAL_DAYS}</span></h1>
      <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${TOTAL_DAYS}" aria-valuenow="${n}"><span style="width:${pct}%"></span></div>
      <p class="meta-line">${esc(parseKey(today).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }))}</p>
      ${s.oneThing ? `<p class="onething-line"><span>One thing:</span> ${esc(s.oneThing)}</p>` : ''}
    </header>

    ${missed > 0 ? `<div class="note" id="welcomeNote">Welcome back. Pick up where you left off.</div>` : ''}

    ${reviewCardHTML(isSunday && !exportedToday)}

    <details class="card fold" id="morningCard" ${!isEvening ? 'open' : ''}>
      <summary><h2>Morning</h2><span class="fold-meta" id="morningMeta"></span></summary>
      <label class="field"><span>My intention for today</span>
        ${yesterdayPlan && yesterdayPlan.trim() ? `<p class="carry">Yesterday you said: “${esc(yesterdayPlan)}”</p>` : ''}
        <textarea data-j="morning" rows="2" placeholder="Today I will…">${esc(day.morning)}</textarea>
      </label>
    </details>

    <section class="card">
      <div class="card-head"><h2>Habits</h2><span class="count" id="habitCount"></span></div>
      <div id="habitChecklist"></div>
    </section>

    <section class="card" id="sessionCard"></section>

    <details class="card fold" id="eveningCard" ${isEvening ? 'open' : ''}>
      <summary><h2>Evening</h2><span class="fold-meta" id="eveningMeta"></span></summary>
      <label class="field"><span>What went well?</span>
        <textarea data-j="well" rows="2">${esc(day.evening.well)}</textarea></label>
      <label class="field"><span>What got in the way?</span>
        <textarea data-j="blocked" rows="2">${esc(day.evening.blocked)}</textarea></label>
      <label class="field"><span>One thing for tomorrow</span>
        <textarea data-j="tomorrow" rows="2">${esc(day.evening.tomorrow)}</textarea></label>
    </details>
    <p class="saved-hint" id="savedHint" aria-live="polite"></p>
  `;

  drawHabits();
  drawSession();
  drawFoldMeta();

  // Journal boxes save automatically as you type.
  let saveTimer;
  view.querySelectorAll('[data-j]').forEach(t => t.addEventListener('input', e => {
    const d = touchToday();
    const k = e.target.dataset.j;
    if (k === 'morning') d.morning = e.target.value;
    else d.evening[k] = e.target.value;
    hideWelcome();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (Store.save()) {
        const h = view.querySelector('#savedHint');
        if (h) h.textContent = 'Saved';
        drawFoldMeta();
      }
    }, 400);
  }));

  const sb = view.querySelector('#sundayExportBtn');
  if (sb) sb.onclick = async () => {
    await exportBackup();
    if (Store.data.meta.lastExport && dateKey(new Date(Store.data.meta.lastExport)) === dateKey()) {
      sb.outerHTML = '<span class="ok small">✓ Backed up</span>';
    }
  };
}

// Sunday card: weekly review + backup reminder in one place, so habits stay near the top.
function reviewCardHTML(needsExport) {
  const p = pendingReview();
  const exportBtn = needsExport ? `<button class="btn btn-small" id="sundayExportBtn">Export backup</button>` : '';
  if (!p) return needsExport ? `<div class="note note-action"><span>It's Sunday — save a backup.</span>${exportBtn}</div>` : '';
  if (isReviewed(p.monday)) {
    return `<div class="note note-action"><a href="#week/${p.monday}" class="plain">✓ Weekly review saved</a>${exportBtn}</div>`;
  }
  return `
    <div class="card review-card">
      <h2>${p.late ? "Last week's review" : 'Sunday check-in'}</h2>
      <p class="hint" style="margin:4px 0 12px">${p.late ? 'Still waiting for you — about 3 minutes.' : 'Look back at your week, then save a backup.'}</p>
      <div class="btn-row">
        <a class="btn btn-primary" href="#week/${p.monday}">Start review</a>
        ${exportBtn}
      </div>
    </div>`;
}

function hideWelcome() {
  const w = view.querySelector('#welcomeNote');
  if (w) w.remove();
}

function drawFoldMeta() {
  const d = getDay(todayKey());
  const m = view.querySelector('#morningMeta');
  const ev = view.querySelector('#eveningMeta');
  if (!m || !ev) return;
  const morningDone = !!(d && (d.morning || '').trim());
  const eveningCount = d ? Object.values(d.evening || {}).filter(v => (v || '').trim()).length : 0;
  m.textContent = morningDone ? '✓ Done' : '';
  ev.textContent = eveningCount ? (eveningCount === 3 ? '✓ Done' : `${eveningCount} of 3`) : '';
}

function drawHabits() {
  const box = view.querySelector('#habitChecklist');
  const d = getDay(todayKey()) || { habits: {} };
  const habits = Store.data.setup.habits;
  const doneCount = habits.filter(h => d.habits[h.id]).length;

  view.querySelector('#habitCount').textContent =
    doneCount === habits.length ? 'All done ✓' : `${doneCount} of ${habits.length}`;

  box.innerHTML = habits.map(h => {
    const state = d.habits[h.id] || '';
    return `
      <div class="habit ${state}" data-id="${esc(h.id)}">
        <button class="habit-main" data-act="full" aria-pressed="${state === 'full'}">
          <span class="tick" aria-hidden="true">${state ? '✓' : ''}</span>
          <span class="habit-text">
            <span class="habit-name">${esc(h.name)}</span>
            ${state === 'shrunk' ? `<span class="habit-sub">Shrunk: ${esc(h.shrunk)}</span>` : ''}
          </span>
        </button>
        ${h.shrunk ? `<button class="chip ${state === 'shrunk' ? 'on' : ''}" data-act="shrunk" aria-pressed="${state === 'shrunk'}" aria-label="Did the shrunk version: ${esc(h.shrunk)}">Shrunk</button>` : ''}
      </div>`;
  }).join('');

  box.querySelectorAll('button[data-act]').forEach(b => b.onclick = e => {
    const id = e.currentTarget.closest('[data-id]').dataset.id;
    const want = e.currentTarget.dataset.act; // 'full' or 'shrunk'
    const day = touchToday();
    if (day.habits[id] === want) delete day.habits[id]; // tap again to undo
    else day.habits[id] = want;
    hideWelcome();
    Store.save();
    drawHabits();
  });
}

function sessionMetaHTML(s) {
  const bits = [s.phase, s.duration].filter(Boolean).map(esc);
  if (s.checkpoint) bits.push('<span class="badge">Checkpoint · timed, no notes</span>');
  return `${bits.length ? `<p class="session-meta">${bits.join(' · ')}</p>` : ''}
    ${s.resource ? `<p class="session-meta">Resource: ${esc(s.resource)}</p>` : ''}`;
}

function drawSession() {
  const card = view.querySelector('#sessionCard');
  const list = Store.data.setup.sessions;
  const next = nextSession();
  const doneToday = sessionsDoneOn(todayKey())
    .map(id => list.find(s => s.id === id)).filter(Boolean);

  let body;
  if (!list.length) {
    body = `<p class="empty">No study sessions yet. Add your plan in the Setup tab.</p>`;
  } else if (!next) {
    body = `<p class="session-title">All ${list.length} sessions finished.</p>`;
  } else {
    body = `
      <p class="session-title">${esc(next.title)}</p>
      ${sessionMetaHTML(next)}
      <button class="btn btn-primary btn-block" id="sessionDone">Mark done</button>`;
  }

  card.innerHTML = `
    <div class="card-head"><h2>Next study session</h2>
      ${list.length ? `<span class="count">${next ? `${next.index + 1} of ${list.length}` : 'Complete'}</span>` : ''}</div>
    ${body}
    ${doneToday.length ? `
      <ul class="done-today">
        ${doneToday.map(s => `<li><span>✓ ${esc(s.title)}</span><button class="btn-link" data-undo="${esc(s.id)}">Undo</button></li>`).join('')}
      </ul>` : ''}`;

  const btn = card.querySelector('#sessionDone');
  if (btn) btn.onclick = () => {
    Store.data.sessionsDone[next.id] = todayKey();
    touchToday();
    hideWelcome();
    Store.save();
    drawSession();
  };
  card.querySelectorAll('[data-undo]').forEach(b => b.onclick = () => {
    delete Store.data.sessionsDone[b.dataset.undo];
    Store.save();
    drawSession();
  });
}

// If the app was left open past 3am, redraw for the new day when you come back to it.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Store.isSetUp()
      && (location.hash || '#today') === '#today' && renderedFor !== todayKey()) {
    route();
  }
});

/* =========================================================
   HISTORY: 90-day grid, streak, tap a day to read it
   ========================================================= */
function lastPlanDay() { return addDays(Store.data.setup.startDate, TOTAL_DAYS - 1); }
function mondayOf(key) {
  const wd = (parseKey(key).getDay() + 6) % 7; // Monday = 0 … Sunday = 6
  return addDays(key, -wd);
}

// Streak: complete days in a row, ending today (or yesterday, if today isn't finished yet).
function currentStreak() {
  const start = Store.data.setup.startDate;
  let k = todayKey();
  if (daysBetween(lastPlanDay(), k) > 0) k = lastPlanDay();
  if (!isDayComplete(k)) k = addDays(k, -1);
  let n = 0;
  while (daysBetween(start, k) >= 0 && isDayComplete(k)) { n++; k = addDays(k, -1); }
  return n;
}
function totalComplete() {
  let n = 0;
  for (let i = 0; i < TOTAL_DAYS; i++) if (isDayComplete(addDays(Store.data.setup.startDate, i))) n++;
  return n;
}

function renderHistory() {
  const s = Store.data.setup;
  const today = todayKey();
  const first = mondayOf(s.startDate);
  const end = lastPlanDay();
  const weeks = [];
  for (let wk = first; daysBetween(wk, end) >= 0; wk = addDays(wk, 7)) weeks.push(wk);

  const cells = weeks.map(wk => {
    let row = '';
    for (let i = 0; i < 7; i++) {
      const k = addDays(wk, i);
      const n = dayNumber(k);
      if (n < 1 || n > TOTAL_DAYS) { row += `<span class="cell out"></span>`; continue; }
      const future = daysBetween(today, k) > 0;
      const cls = future ? 'future'
        : isDayComplete(k) ? 'complete'
        : dayHasActivity(k) ? 'partial' : 'missed';
      const isToday = k === today ? ' today' : '';
      row += future
        ? `<span class="cell ${cls}">${n}</span>`
        : `<a class="cell ${cls}${isToday}" href="#day/${k}" aria-label="Day ${n}, ${esc(prettyDate(k))}">${n}</a>`;
    }
    return row;
  }).join('');

  // Weekly reviews (only weeks that have started)
  const reviewRows = weeks.filter(wk => daysBetween(wk, today) >= 0).reverse().map((wk, idx, arr) => {
    const saved = isReviewed(wk);
    const num = arr.length - idx;
    return `<a class="week-row" href="#week/${wk}">
      <span>Week ${num} <span class="muted">· ${esc(shortRange(wk))}</span></span>
      <span class="${saved ? 'ok' : 'muted'}">${saved ? '✓ Reviewed' : 'Not reviewed'}</span></a>`;
  }).join('');

  view.innerHTML = `
    <h1>History</h1>
    <div class="stats">
      <div class="stat"><span class="stat-num">${currentStreak()}</span><span class="stat-label">day streak</span></div>
      <div class="stat"><span class="stat-num">${totalComplete()}</span><span class="stat-label">days completed</span></div>
    </div>

    <section class="card">
      <div class="grid-head">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(d => `<span>${d}</span>`).join('')}</div>
      <div class="grid">${cells}</div>
      <div class="legend">
        <span><i class="cell complete"></i>All habits</span>
        <span><i class="cell partial"></i>Some</span>
        <span><i class="cell missed"></i>None</span>
      </div>
      <p class="hint" style="margin:10px 0 0">Tap a day to read it.</p>
    </section>

    ${reviewRows ? `<section class="card"><h2>Weekly reviews</h2>${reviewRows}</section>` : ''}
  `;
}

function shortRange(monday) {
  const opts = { day: 'numeric', month: 'short' };
  return `${parseKey(monday).toLocaleDateString(undefined, opts)} – ${parseKey(addDays(monday, 6)).toLocaleDateString(undefined, opts)}`;
}

/* ---------- One day, read-only ---------- */
function renderDay(key) {
  const s = Store.data.setup;
  const n = dayNumber(key);
  const d = getDay(key) || { habits: {}, morning: '', evening: {} };
  const ids = habitsForDay(key);
  const habitName = id => (s.habits.find(h => h.id === id) || {}).name || '(removed habit)';
  const habitShrunk = id => (s.habits.find(h => h.id === id) || {}).shrunk || '';
  const sessions = sessionsDoneOn(key).map(id => s.sessions.find(x => x.id === id)).filter(Boolean);
  const ev = d.evening || {};
  const block = (label, text) => (text || '').trim()
    ? `<div class="read"><p class="label">${label}</p><p>${esc(text)}</p></div>` : '';

  const journal = block('Intention', d.morning) + block('What went well', ev.well)
    + block('What got in the way', ev.blocked) + block('One thing for tomorrow', ev.tomorrow);

  view.innerHTML = `
    <a class="back" href="#history">‹ History</a>
    <h1>Day ${n}</h1>
    <p class="lede">${esc(prettyDate(key))}</p>

    <section class="card">
      <div class="card-head"><h2>Habits</h2><span class="count">${isDayComplete(key) ? 'All done ✓' : ''}</span></div>
      ${ids.map(id => {
        const st = d.habits[id];
        return `<div class="read-habit ${st || ''}"><span class="tick">${st ? '✓' : ''}</span>
          <span>${esc(habitName(id))}${st === 'shrunk' ? `<span class="habit-sub"> · shrunk${habitShrunk(id) ? ': ' + esc(habitShrunk(id)) : ''}</span>` : ''}</span></div>`;
      }).join('')}
    </section>

    ${sessions.length ? `<section class="card"><h2>Study</h2>
      ${sessions.map(x => `<p class="read-line">✓ ${esc(x.title)}</p>`).join('')}</section>` : ''}

    <section class="card"><h2>Journal</h2>
      ${journal || '<p class="empty">Nothing written this day.</p>'}
    </section>`;
}

/* =========================================================
   SUNDAY CHECK-IN (weekly review)
   ========================================================= */
function weekStats(monday) {
  const s = Store.data.setup;
  const today = todayKey();
  let days = 0, checks = 0, possible = 0, journaled = 0;
  for (let i = 0; i < 7; i++) {
    const k = addDays(monday, i);
    const n = dayNumber(k);
    if (n < 1 || n > TOTAL_DAYS || daysBetween(today, k) > 0) continue;
    days++;
    const d = getDay(k);
    const ids = habitsForDay(k);
    possible += ids.length;
    if (d) checks += ids.filter(id => d.habits[id]).length;
    if (hasJournal(d)) journaled++;
  }
  const sunday = addDays(monday, 6);
  const sessions = Object.values(Store.data.sessionsDone)
    .filter(k => daysBetween(monday, k) >= 0 && daysBetween(k, sunday) >= 0).length;
  return { days, pct: possible ? Math.round((checks / possible) * 100) : 0, sessions, journaled };
}

// The review Today should offer: this week's on Sunday, or last week's if it was skipped.
function pendingReview() {
  const today = todayKey();
  const s = Store.data.setup;
  if (dayNumber(today) < 1) return null;
  const thisMon = mondayOf(today);
  if (parseKey(today).getDay() === 0) return { monday: thisMon, late: false };
  const lastMon = addDays(thisMon, -7);
  const lastSun = addDays(lastMon, 6);
  if (daysBetween(s.startDate, lastSun) >= 0 && dayNumber(lastMon) <= TOTAL_DAYS && !isReviewed(lastMon)) {
    return { monday: lastMon, late: true };
  }
  return null;
}

function isReviewed(monday) { return !!(Store.data.weekly[monday] && Store.data.weekly[monday].savedAt); }

function renderWeek(monday) {
  monday = mondayOf(monday);
  const st = weekStats(monday);
  const w = Store.data.weekly[monday] || { worked: '', didnt: '', change: '' };
  const prev = Store.data.weekly[addDays(monday, -7)];
  const weekNum = Math.floor(daysBetween(mondayOf(Store.data.setup.startDate), monday) / 7) + 1;

  view.innerHTML = `
    <a class="back" href="#history">‹ History</a>
    <h1>Week ${weekNum} review</h1>
    <p class="lede">${esc(shortRange(monday))}</p>

    <div class="stats stats-3">
      <div class="stat"><span class="stat-num">${st.pct}%</span><span class="stat-label">habits done</span></div>
      <div class="stat"><span class="stat-num">${st.sessions}</span><span class="stat-label">sessions finished</span></div>
      <div class="stat"><span class="stat-num">${st.journaled}<small>/${st.days}</small></span><span class="stat-label">days journaled</span></div>
    </div>

    <section class="card">
      ${prev && prev.change && prev.change.trim() ? `<p class="carry">Last week you planned to change: “${esc(prev.change)}”</p>` : ''}
      <label class="field"><span>What worked?</span>
        <textarea data-w="worked" rows="3">${esc(w.worked)}</textarea></label>
      <label class="field"><span>What didn't?</span>
        <textarea data-w="didnt" rows="3">${esc(w.didnt)}</textarea></label>
      <label class="field"><span>What I'll change next week</span>
        <textarea data-w="change" rows="3">${esc(w.change)}</textarea></label>
      <button class="btn btn-primary btn-block" id="saveWeek">${isReviewed(monday) ? 'Update review' : 'Save review'}</button>
    </section>`;

  // Typing is kept as a draft straight away, so nothing is lost if you leave this screen.
  const entry = () => (Store.data.weekly[monday] = Store.data.weekly[monday] || { worked: '', didnt: '', change: '', savedAt: null });
  let t;
  view.querySelectorAll('[data-w]').forEach(box => box.addEventListener('input', e => {
    entry()[e.target.dataset.w] = e.target.value;
    clearTimeout(t); t = setTimeout(() => Store.save(), 400);
  }));
  view.querySelector('#saveWeek').onclick = () => {
    const w = entry();
    view.querySelectorAll('[data-w]').forEach(box => { w[box.dataset.w] = box.value.trim(); });
    w.savedAt = new Date().toISOString();
    if (Store.save()) { toast('Weekly review saved.'); location.hash = '#today'; }
  };
}

/* =========================================================
   4. SETUP SCREEN (first time) / SETUP TAB (editing later)
   ========================================================= */
let draft = null; // a working copy, only saved when you tap Save

function defaultSetup() {
  return {
    startDate: dateKey(),
    oneThing: '',
    fear: { fear: '', prevent: '', repair: '' },
    habits: [{ id: uid(), name: '', shrunk: '' }],
    sessions: []
  };
}

function renderSetup(firstTime) {
  draft = clone(Store.data.setup || defaultSetup());
  view.className = firstTime ? 'setup-first' : '';

  view.innerHTML = `
    <h1>${firstTime ? 'Set up your 90 days' : 'Setup'}</h1>
    <p class="lede">${firstTime
      ? 'Takes about 5 minutes. You can change any of this later from the Setup tab.'
      : 'Edit your plan. Changes are kept only when you tap Save.'}</p>

    <section class="card">
      <h2>Start date</h2>
      <p class="hint">Day 1 of your 90 days.</p>
      <input type="date" id="startDate" value="${esc(draft.startDate)}">
      <p class="error" id="startErr" hidden></p>
    </section>

    <section class="card">
      <h2>Your one thing</h2>
      <p class="hint">The single outcome that matters most this cycle.</p>
      <textarea id="oneThing" rows="2" placeholder="e.g. Land my first data analyst role">${esc(draft.oneThing)}</textarea>
    </section>

    <section class="card">
      <h2>Fear-setting</h2>
      <label class="field"><span>What I fear</span>
        <textarea data-fear="fear" rows="3">${esc(draft.fear.fear)}</textarea></label>
      <label class="field"><span>How I'll prevent it</span>
        <textarea data-fear="prevent" rows="3">${esc(draft.fear.prevent)}</textarea></label>
      <label class="field"><span>How I'll repair it if it happens</span>
        <textarea data-fear="repair" rows="3">${esc(draft.fear.repair)}</textarea></label>
    </section>

    <section class="card">
      <h2>Daily habits</h2>
      <p class="hint">Add a "shrunk version" for hard days — it still counts as done.</p>
      <div id="habitList"></div>
      <button class="btn btn-ghost" id="addHabit">+ Add habit</button>
      <p class="error" id="habitErr" hidden></p>
    </section>

    <section class="card">
      <h2>Study sessions</h2>
      <p class="hint">Done in order, at your own pace. A missed day just means the next one waits for you.</p>
      <div id="sessionList"></div>
      <button class="btn btn-ghost" id="addSession">+ Add session</button>
      <details class="paste">
        <summary>Paste a whole list at once</summary>
        <textarea id="pasteBox" rows="6" placeholder="One session per line, in order. Details after | are optional.&#10;Excel basics | 1h | Phase: Excel&#10;SQL joins | 2h | Resource: Alex The Analyst&#10;Checkpoint 1 | 2h | Checkpoint"></textarea>
        <button class="btn" id="pasteAdd" style="margin-top:8px">Add these to the end</button>
      </details>
    </section>

    ${firstTime ? '' : backupCardHTML()}
    ${firstTime ? '' : `
    <section class="card">
      <h2>Start over</h2>
      <p class="hint">Deletes everything on this phone: setup, journal, habit ticks, finished sessions and weekly reviews. Export a backup first if you might want any of it.</p>
      <button class="btn btn-danger btn-block" id="eraseBtn">Erase everything</button>
    </section>`}
    ${firstTime ? '' : `<p class="hint" style="text-align:center">App version ${APP_VERSION}</p>`}

    <div class="savebar">
      <button class="btn btn-primary btn-block" id="saveSetup">${firstTime ? 'Start my 90 days' : 'Save changes'}</button>
    </div>

    ${firstTime ? `
      <p class="hint" style="text-align:center;margin-top:16px">Moving from another phone?
        <button class="btn btn-ghost" id="importBtn">Import a backup</button></p>` : ''}
  `;

  renderHabitRows();
  renderSessionRows();

  // Typing in a field updates the working copy (no screen redraw, so the keyboard stays open).
  view.querySelector('#startDate').addEventListener('input', e => { draft.startDate = e.target.value; });
  view.querySelector('#oneThing').addEventListener('input', e => { draft.oneThing = e.target.value; });
  view.querySelectorAll('[data-fear]').forEach(t =>
    t.addEventListener('input', e => { draft.fear[e.target.dataset.fear] = e.target.value; }));

  view.querySelector('#addHabit').onclick = () => {
    draft.habits.push({ id: uid(), name: '', shrunk: '' });
    renderHabitRows();
    focusLast('#habitList input[data-k=name]');
  };
  view.querySelector('#addSession').onclick = () => {
    draft.sessions.push({ id: uid(), title: '' });
    renderSessionRows();
    focusLast('#sessionList textarea');
  };
  view.querySelector('#pasteAdd').onclick = () => {
    const box = view.querySelector('#pasteBox');
    const lines = box.value.split('\n')
      .map(l => l.replace(/^\s*(\d+[.)]|[-*•])\s*/, '').trim()) // drops "1." or "-" at the start
      .filter(Boolean);
    if (!lines.length) return toast('Nothing to add — type one session per line.');
    lines.forEach(line => draft.sessions.push(parseSessionLine(line)));
    box.value = '';
    view.querySelector('details.paste').open = false;
    renderSessionRows();
    toast(`Added ${lines.length} session${lines.length > 1 ? 's' : ''}. Tap Save to keep them.`);
  };
  view.querySelector('#saveSetup').onclick = () => saveSetup(firstTime);

  const imp = view.querySelector('#importBtn');
  if (imp) imp.onclick = startImport;
  const exp = view.querySelector('#exportBtn');
  if (exp) exp.onclick = exportBackup;
  const erase = view.querySelector('#eraseBtn');
  if (erase) erase.onclick = eraseEverything;
}

// One pasted line: "Title | 2h | Checkpoint | Phase: SQL | Resource: Alex The Analyst"
// Everything after the title is optional, in any order.
function parseSessionLine(line) {
  const [title, ...parts] = line.split('|').map(p => p.trim());
  const s = { id: uid(), title, duration: '', phase: '', resource: '', checkpoint: false };
  parts.forEach(p => {
    if (/^\d+(\.\d+)?\s*(h|hr|hrs|hours?|m|min|mins)$/i.test(p)) s.duration = p.replace(/\s+/g, '');
    else if (/^checkpoint$/i.test(p)) s.checkpoint = true;
    else if (/^phase\s*:/i.test(p)) s.phase = p.replace(/^phase\s*:\s*/i, '');
    else if (/^resource\s*:/i.test(p)) s.resource = p.replace(/^resource\s*:\s*/i, '');
    else if (p) s.resource = s.resource ? s.resource + ' | ' + p : p;
  });
  return s;
}

function focusLast(selector) {
  const all = view.querySelectorAll(selector);
  if (all.length) all[all.length - 1].focus();
}

function renderHabitRows() {
  const box = view.querySelector('#habitList');
  if (!draft.habits.length) {
    box.innerHTML = `<p class="empty">No habits yet.</p>`;
    return;
  }
  box.innerHTML = draft.habits.map((h, i) => `
    <div class="list-row habit-row" data-i="${i}">
      <div class="grow">
        <input type="text" data-k="name" value="${esc(h.name)}" placeholder="Habit, e.g. Read 20 pages" aria-label="Habit ${i + 1}">
        <p class="shrunk-label">Shrunk version</p>
        <input type="text" data-k="shrunk" value="${esc(h.shrunk)}" placeholder="e.g. Read 1 page" aria-label="Shrunk version of habit ${i + 1}">
      </div>
      <button class="icon-btn danger" data-act="del" aria-label="Remove habit">×</button>
    </div>`).join('');

  box.querySelectorAll('input').forEach(inp => inp.addEventListener('input', e => {
    const i = +e.target.closest('[data-i]').dataset.i;
    draft.habits[i][e.target.dataset.k] = e.target.value;
    view.querySelector('#habitErr').hidden = true;
  }));
  box.querySelectorAll('[data-act=del]').forEach(b => b.onclick = e => {
    const i = +e.target.closest('[data-i]').dataset.i;
    draft.habits.splice(i, 1);
    renderHabitRows();
  });
}

// Makes a text box grow to fit long titles; Enter is ignored so titles stay on one line.
function autoGrow(t) {
  const fit = () => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; };
  t.addEventListener('input', () => { t.value = t.value.replace(/\n/g, ' '); fit(); });
  t.addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); });
  requestAnimationFrame(fit);
  // Re-measure once the font has loaded (it changes how many lines a title needs).
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
}
window.addEventListener('resize', () => document.querySelectorAll('textarea.autogrow').forEach(t => {
  t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px';
}));

const openSessionDetails = new Set(); // which sessions have their details showing

function renderSessionRows() {
  const box = view.querySelector('#sessionList');
  const done = Store.data.sessionsDone || {};
  if (!draft.sessions.length) {
    box.innerHTML = `<p class="empty">No sessions yet. Add them one by one, or paste your whole plan.</p>`;
    return;
  }
  const last = draft.sessions.length - 1;
  box.innerHTML = draft.sessions.map((s, i) => {
    const isDone = !!done[s.id];
    const open = openSessionDetails.has(s.id);
    const summary = [s.duration, s.phase, s.checkpoint ? 'Checkpoint' : '', s.resource].filter(Boolean).join(' · ');
    return `
    <div class="list-row session-row" data-i="${i}">
      <span class="num ${isDone ? 'done' : ''}" title="${isDone ? 'Done' : ''}">${isDone ? '✓' : i + 1}</span>
      <div class="grow">
        <textarea data-f="title" rows="1" class="autogrow" placeholder="Session title" aria-label="Session ${i + 1}">${esc(s.title)}</textarea>
        <div class="row-foot">
          <button class="details-toggle" data-act="details" aria-expanded="${open}">${summary ? esc(summary) : 'Add details'} <span aria-hidden="true">${open ? '▴' : '▾'}</span></button>
          <div class="tools">
            <button class="icon-btn sm" data-act="up" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
            <button class="icon-btn sm" data-act="down" ${i === last ? 'disabled' : ''} aria-label="Move down">↓</button>
            <button class="icon-btn sm danger" data-act="del" aria-label="Remove session">×</button>
          </div>
        </div>
        ${open ? `
        <div class="session-details">
          <div class="two-col">
            <label class="field"><span>Duration</span><input type="text" data-f="duration" value="${esc(s.duration || '')}" placeholder="1h"></label>
            <label class="field"><span>Phase</span><input type="text" data-f="phase" value="${esc(s.phase || '')}" placeholder="SQL"></label>
          </div>
          <label class="field"><span>Resource</span><input type="text" data-f="resource" value="${esc(s.resource || '')}" placeholder="Course or website"></label>
          <label class="check"><input type="checkbox" data-f="checkpoint" ${s.checkpoint ? 'checked' : ''}> Checkpoint (timed, no notes)</label>
        </div>` : ''}
      </div>
    </div>`;
  }).join('');

  box.querySelectorAll('textarea.autogrow').forEach(autoGrow);
  box.querySelectorAll('[data-f]').forEach(inp => inp.addEventListener(inp.type === 'checkbox' ? 'change' : 'input', e => {
    const i = +e.target.closest('[data-i]').dataset.i;
    const f = e.target.dataset.f;
    draft.sessions[i][f] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  }));
  box.querySelectorAll('[data-act]').forEach(b => b.onclick = e => {
    const i = +e.target.closest('[data-i]').dataset.i;
    const act = e.currentTarget.dataset.act;
    const list = draft.sessions;
    if (act === 'details') {
      const id = list[i].id;
      openSessionDetails.has(id) ? openSessionDetails.delete(id) : openSessionDetails.add(id);
    }
    if (act === 'up' && i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
    if (act === 'down' && i < list.length - 1) [list[i + 1], list[i]] = [list[i], list[i + 1]];
    if (act === 'del') {
      if (done[list[i].id] && !confirm('This session is already marked done. Remove it anyway?')) return;
      list.splice(i, 1);
    }
    renderSessionRows();
  });
}

function saveSetup(firstTime) {
  // Tidy up: trim text and drop empty rows.
  draft.oneThing = draft.oneThing.trim();
  draft.habits = draft.habits
    .map(h => ({ ...h, name: h.name.trim(), shrunk: h.shrunk.trim() }))
    .filter(h => h.name);
  draft.sessions = draft.sessions
    .map(s => ({ ...s, title: s.title.trim(), duration: (s.duration || '').trim(), phase: (s.phase || '').trim(), resource: (s.resource || '').trim(), checkpoint: !!s.checkpoint }))
    .filter(s => s.title);

  // Check the essentials.
  const startErr = view.querySelector('#startErr');
  const habitErr = view.querySelector('#habitErr');
  startErr.hidden = habitErr.hidden = true;
  let ok = true;
  if (!isValidKey(draft.startDate)) {
    startErr.textContent = 'Please pick a start date.';
    startErr.hidden = false; ok = false;
  }
  if (!draft.habits.length) {
    habitErr.textContent = 'Add at least one daily habit.';
    habitErr.hidden = false; ok = false;
    if (!draft.habits.length) { draft.habits.push({ id: uid(), name: '', shrunk: '' }); renderHabitRows(); }
  }
  if (!ok) {
    (startErr.hidden ? habitErr : startErr).scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

  Store.data.setup = draft;
  if (Store.save()) {
    toast(firstTime ? 'Your 90 days are set up.' : 'Saved.');
    if (firstTime) { location.hash = '#today'; route(); }
    else renderSetup(false); // redraw so tidied rows show
  }
}

/* =========================================================
   5. BACKUP: EXPORT & IMPORT
   ========================================================= */
function backupCardHTML() {
  const last = Store.data.meta.lastExport;
  return `
    <section class="card">
      <h2>Backup</h2>
      <p class="hint">Your journal lives only on this phone. Export a backup every Sunday and save it to Files or iCloud Drive.</p>
      <p class="meta-line">Last backup: ${last ? esc(new Date(last).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })) : 'never'}</p>
      <div class="btn-row">
        <button class="btn" id="exportBtn">Export backup</button>
        <button class="btn" id="importBtn">Import backup</button>
      </div>
    </section>`;
}

async function exportBackup() {
  // Stamp the backup with today's time so Import can say how old it is.
  const copy = clone(Store.data);
  copy.meta.lastExport = new Date().toISOString();
  const json = JSON.stringify(copy, null, 2);
  const name = `90days-backup-${dateKey()}.json`;
  const file = new File([json], name, { type: 'application/json' });

  // On iPhone the Share sheet is the reliable way to save a file ("Save to Files").
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      markExported();
    } catch (e) {
      if (e.name !== 'AbortError') downloadFile(file);
    }
    return;
  }
  downloadFile(file);
}

function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  markExported();
}

function markExported() {
  Store.data.meta.lastExport = new Date().toISOString();
  Store.save();
  toast('Backup exported.');
  if (location.hash === '#settings') {
    // Refresh the "Last backup" line without losing unsaved edits.
    const line = view.querySelector('.meta-line');
    if (line) line.textContent = 'Last backup: just now';
  }
}

// Two confirmations, because this can't be undone.
function eraseEverything() {
  if (!confirm('Erase everything in this app? Your setup, journal, habits, sessions and weekly reviews will be deleted from this phone.')) return;
  if (!confirm('Last check: this cannot be undone. Erase now?')) return;
  try { localStorage.removeItem(STORE_KEY); } catch (e) { console.error(e); }
  Store.data = emptyData();
  history.replaceState(null, '', location.pathname);
  route();
  toast('Everything erased. Set up your 90 days.');
}

const importInput = document.getElementById('importFile');
function startImport() {
  importInput.value = '';
  importInput.click();
}
importInput.addEventListener('change', async () => {
  const f = importInput.files && importInput.files[0];
  if (!f) return;
  let incoming;
  try {
    incoming = JSON.parse(await f.text());
  } catch {
    return toast('That file isn’t a readable backup.');
  }
  if (!incoming || incoming.app !== APP_ID || !incoming.setup) {
    return toast('That file isn’t a backup from this app.');
  }
  const when = incoming.meta && incoming.meta.lastExport
    ? new Date(incoming.meta.lastExport).toLocaleDateString() : 'unknown date';
  const msg = Store.isSetUp()
    ? `Replace everything on this phone with the backup from ${when}? This can't be undone.`
    : `Load the backup from ${when}?`;
  if (!confirm(msg)) return;

  Store.data = Object.assign(emptyData(), incoming);
  Store.save();
  toast('Backup loaded.');
  location.hash = '#today';
  route();
});

/* =========================================================
   6. OFFLINE SUPPORT & UPDATES
   ========================================================= */
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch(err => console.warn('Offline mode unavailable', err));
  // A new version was installed: reload to use it — unless you're mid-typing.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return; // first install, nothing to refresh
    const typing = document.activeElement && /TEXTAREA|INPUT/.test(document.activeElement.tagName);
    if (typing) toast('App updated — changes apply next time you open it.');
    else location.reload();
  });
}

/* =========================================================
   7. START THE APP
   ========================================================= */
Store.load();
route();
