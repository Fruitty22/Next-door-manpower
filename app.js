/* =========================================================
   NEXT DOOR MANPOWER — manpower, events & pay tracker
   Data is stored in this browser (localStorage).
   Use Settings → Backup to save a JSON copy.
   ========================================================= */
(() => {
  'use strict';

  const KEY = 'ndm_data_v1';
  const PAGE_SIZE = 50;
  const METHODS = ['PayNow', 'Bank transfer', 'Cash', 'Other'];
  const COLORS = ['#ff8a00', '#ff5e3a', '#ffb800', '#e0533d', '#ff9f43', '#d35400', '#2fb45a', '#0a84ff', '#af52de'];

  /* ---------------- helpers ---------------- */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const sum = (arr, f) => arr.reduce((a, x) => a + (f ? f(x) : x), 0);
  const round2 = (n) => Math.round(+((+n || 0) * 100).toPrecision(12)) / 100; // toPrecision: 6.175*100 = 617.4999… would round down
  const pad = (n) => String(n).padStart(2, '0');

  // dates are plain "YYYY-MM-DD" strings in local time
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
  const today = () => iso(new Date());
  const diffDays = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
  const mondayOf = (s) => { const d = parse(s); const k = (d.getDay() + 6) % 7; d.setDate(d.getDate() - k); return iso(d); };
  const fmt = (s, withYear) => s ? parse(s).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) }) : '—';
  const fmtDow = (s) => parse(s).toLocaleDateString('en-SG', { weekday: 'short', day: 'numeric', month: 'short' });
  const range = (a, b) => a === b ? fmt(a, true) : `${fmt(a)} – ${fmt(b, true)}`;
  const daysWord = (n) => `${n} day${Math.abs(n) === 1 ? '' : 's'}`;

  /* ---------------- data ---------------- */
  let db;
  const emptyDb = () => ({ version: 1, workers: [], events: [], shifts: [], payments: [], settings: { periodAnchor: mondayOf(today()), payDueDays: 7, currency: 'S$' } });

  function load() {
    let d = null;
    try { const raw = localStorage.getItem(KEY); if (raw) d = JSON.parse(raw); } catch (e) { /* storage blocked */ }
    if (!d) d = window.NDM_SAMPLE ? JSON.parse(JSON.stringify(window.NDM_SAMPLE)) : emptyDb();
    return normalize(d);
  }
  function normalize(d) {
    const base = emptyDb();
    d.workers = d.workers || []; d.events = d.events || []; d.shifts = d.shifts || []; d.payments = d.payments || [];
    // drop records a hand-edited / broken backup could contain that would crash every view
    const isDate = (x) => /^\d{4}-\d{2}-\d{2}$/.test(x); const ok = (x) => x && typeof x === 'object' && x.id;
    ['workers', 'events', 'shifts', 'payments'].forEach((k) => { if (!Array.isArray(d[k])) d[k] = []; });
    d.workers = d.workers.filter(ok); d.events = d.events.filter((e) => ok(e) && isDate(e.startDate) && isDate(e.endDate));
    d.shifts = d.shifts.filter((s) => ok(s) && isDate(s.date)); d.payments = d.payments.filter(ok);
    d.payments.forEach((p) => { p.paidAt = String(p.paidAt || ''); p.workerName = String(p.workerName ?? ''); });
    d.settings = { ...base.settings, ...(d.settings || {}) };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.settings.periodAnchor)) d.settings.periodAnchor = base.settings.periodAnchor;
    d.settings.currency = safeCurrency(d.settings.currency);
    d.workers.forEach((w) => { w.name = String(w.name ?? ''); w.email = String(w.email ?? ''); w.phone = String(w.phone ?? ''); });
    d.events.forEach((e) => { e.rateMode = e.rateMode === 'day' ? 'day' : 'hour'; e.rate = +e.rate || 0; e.dayRates = e.dayRates || {}; });
    d.events.forEach((e) => { e.crewNeeded = Math.max(0, +e.crewNeeded || 0); e.crewByDay = e.crewByDay && typeof e.crewByDay === 'object' ? e.crewByDay : {}; }); // FEATURES
    d.teams = Array.isArray(d.teams) ? d.teams.filter((t) => t && Array.isArray(t.workerIds)) : []; // FEATURES: saved crews
    d.workers.forEach((w) => { w.type = w.type === 'perm' ? 'perm' : 'temp'; if (w.type === 'temp') { w.rate = 0; w.rateType = 'hour'; } });
    // give old payments a frozen snapshot of their lines so history survives deletes
    const sm = new Map(d.shifts.map((s) => [s.id, s]));
    const em = new Map(d.events.map((e) => [e.id, e]));
    d.payments.forEach((p) => {
      if (!p.lines) p.lines = (p.shiftIds || []).map((id) => sm.get(id)).filter(Boolean).map((s) => lineOf(s, em));
    });
    return d;
  }
  // currency symbol is put straight into HTML by money() — keep it free of markup characters
  const safeCurrency = (c) => String(c ?? '').replace(/[<>&"'`]/g, '').trim().slice(0, 6) || 'S$';
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(db)); }
    catch (e) { toast('Could not save — browser storage is blocked or full', 'err'); }
    updateBadge();
  }

  const workerMap = () => new Map(db.workers.map((w) => [w.id, w]));
  const eventMap = () => new Map(db.events.map((e) => [e.id, e]));
  const money = (n) => db.settings.currency + (+n || 0).toLocaleString('en-SG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  /* ---------------- pay maths ---------------- */
  function shiftMins(s) {
    if (!s.start || !s.end) return 0;
    const [h1, m1] = s.start.split(':').map(Number);
    const [h2, m2] = s.end.split(':').map(Number);
    let m = (h2 * 60 + m2) - (h1 * 60 + m1);
    if (m <= 0) m += 1440; // overnight shift
    return Math.max(0, m - (+s.breakMins || 0));
  }
  const shiftHours = (s) => round2(shiftMins(s) / 60);
  const shiftPay = (s) => s.rateType === 'day' ? round2(s.rate) : round2(shiftMins(s) / 60 * (+s.rate || 0));
  const rateText = (s) => s.rateType === 'day' ? `${money(s.rate)}/day` : `${money(s.rate)}/hr`;
  const shiftLabel = (s, em) => s.eventId ? (em.get(s.eventId)?.name || 'Deleted event') : (s.task || 'Manual tasking');

  /* Rates:
     • Perm staff → always their own fixed default rate
     • Temp workers → day override on the event → event rate (no personal rate)
     A typed-in override on the shift / batch beats all of these. */
  const isPerm = (w) => w && w.type === 'perm';
  /* Perm Staff logo: orange ID badge with a gold-seal star */
  let logoN = 0;
  const PERM_LOGO = (size = 22) => `<svg class="perm-logo" viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true"><defs><linearGradient id="pg${size}_${++logoN}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffb340"/><stop offset="1" stop-color="#f25c05"/></linearGradient></defs><rect class="pl-card" x="5" y="9" width="34" height="33" rx="9" fill="url(#pg${size}_${logoN})"/><rect class="pl-clip" x="16" y="3.5" width="12" height="9" rx="3" fill="#fff" stroke="#f25c05" stroke-width="2"/><circle class="pl-fg" cx="22" cy="22.5" r="5.2" fill="#fff"/><path class="pl-fg" d="M12.5 36.5c1.4-5.2 5-7.8 9.5-7.8s8.1 2.6 9.5 7.8z" fill="#fff"/><circle class="pl-seal" cx="36" cy="36" r="8" fill="#fff" stroke="#f25c05" stroke-width="2"/><path class="pl-star" d="M36.00,31.00 L37.29,34.22 L40.76,34.45 L38.09,36.68 L38.94,40.05 L36.00,38.20 L33.06,40.05 L33.91,36.68 L31.24,34.45 L34.71,34.22Z" fill="#f25c05"/></svg>`;
  const POSITIONS = ['Operations Manager', 'Event Supervisor', 'Crew Lead', 'Logistics Coordinator', 'Operations Executive', 'Client Servicing Executive', 'Admin & HR Executive', 'Warehouse Supervisor', 'Driver'];
  const nextStaffId = () => 'NDM-P' + String(Math.max(0, ...db.workers.filter(isPerm).map((w) => +(String(w.staffId || '').match(/\d+$/) || [0])[0])) + 1).padStart(3, '0');
  const yearsSince = (d) => { if (!d) return ''; const m = diffDays(d, today()) / 30.44; return m < 12 ? `${Math.max(0, Math.floor(m))} mth` : `${(m / 12).toFixed(1)} yr`; };
  function rateFor(e, date, w) {
    if (isPerm(w) && +w.rate > 0) return { rateType: w.rateType || 'hour', rate: +w.rate, source: 'perm' };
    const o = e && e.dayRates && e.dayRates[date];
    if (o && +o.rate > 0) return { rateType: o.rateType, rate: +o.rate, source: 'day' };
    if (e && +e.rate > 0) return { rateType: e.rateMode || 'hour', rate: +e.rate, source: 'event' };
    return { rateType: e?.rateMode || 'hour', rate: 0, source: 'none' };
  }
  const rtText = (type, rate) => `${money(rate)}/${type === 'day' ? 'day' : 'hr'}`;
  const eventRateText = (e) => +e.rate > 0 ? rtText(e.rateMode, e.rate) : 'No rate set';
  const SOURCE_TEXT = { day: 'special day rate', event: 'event rate', perm: 'perm staff rate', none: '' };

  /* iOS-style toggles */
  const rateToggle = (name, value) => toggle(name, value, [['hour', 'Hourly'], ['day', 'Fixed / day']]);
  function toggle(name, value, opts) {
    return `<div class="seg rt">${opts.map(([k, l]) => `<button type="button" class="${value === k ? 'on' : ''}" data-rt="${k}">${l}</button>`).join('')}</div><input type="hidden" name="${name}" value="${value}" />`;
  }
  function setToggle(root, name, value) {
    const inp = root.querySelector(`[name=${name}]`); if (!inp) return;
    inp.value = value;
    $$('[data-rt]', inp.previousElementSibling).forEach((b) => b.classList.toggle('on', b.dataset.rt === value));
  }
  function lineOf(s, em) {
    return { shiftId: s.id, date: s.date, label: shiftLabel(s, em), start: s.start, end: s.end, breakMins: +s.breakMins || 0, hours: shiftHours(s), rateType: s.rateType, rate: +s.rate, amount: shiftPay(s) };
  }

  // fortnightly pay periods counted from settings.periodAnchor
  function periodOf(date) {
    const k = Math.floor(diffDays(db.settings.periodAnchor, date) / 14);
    const start = addDays(db.settings.periodAnchor, k * 14);
    const end = addDays(start, 13);
    return { key: start, start, end, due: addDays(end, +db.settings.payDueDays || 0) };
  }

  // unpaid shifts that have been worked (date <= today), grouped by period
  function outstandingPeriods() {
    const t = today();
    const map = new Map();
    db.shifts.forEach((s) => {
      if (s.paid) return;
      const p = periodOf(s.date);
      if (!map.has(p.key)) map.set(p.key, { ...p, worked: [], scheduled: [] });
      (s.date <= t ? map.get(p.key).worked : map.get(p.key).scheduled).push(s);
    });
    return [...map.values()].filter((p) => p.worked.length).sort((a, b) => a.start.localeCompare(b.start));
  }
  function periodStatus(p) {
    const t = today();
    if (p.end >= t) return { cls: 'blue', text: 'Period running', level: 0 };
    const d = diffDays(t, p.due);
    if (d < 0) return { cls: 'red', text: `Overdue ${daysWord(-d)}`, level: 3 };
    if (d === 0) return { cls: 'red', text: 'Due today', level: 2 };
    if (d <= 3) return { cls: 'yellow', text: `Due in ${daysWord(d)}`, level: 2 };
    return { cls: 'orange', text: `Due ${fmt(p.due)}`, level: 1 };
  }

  function clashesFor(shift, list = db.shifts) {
    const a0 = toMin(shift.start), a1 = a0 + shiftMins({ ...shift, breakMins: 0 });
    return list.filter((o) => o.id !== shift.id && o.workerId === shift.workerId && o.date && shift.date && Math.abs(diffDays(shift.date, o.date)) <= 1 && (() => {
      // compare on one timeline so overnight shifts clash with next-day shifts too
      const b0 = toMin(o.start) + diffDays(shift.date, o.date) * 1440, b1 = b0 + shiftMins({ ...o, breakMins: 0 });
      return a0 < b1 && b0 < a1;
    })());
  }
  const toMin = (t) => { if (!t) return 0; const [h, m] = t.split(':').map(Number); return h * 60 + m; };

  /* ---------------- UI primitives ---------------- */
  function toast(msg, type = '') {
    const el = document.createElement('div');
    el.className = 'toast ' + type; el.textContent = msg;
    $('#toastRoot').appendChild(el);
    setTimeout(() => el.remove(), 2800);
  }

  function openModal({ title, body, foot = '', wide = false, onMount }) {
    const ov = document.createElement('div');
    ov.className = 'overlay';
    const hid = 'mh' + (++modalN);
    ov.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="${hid}">
      <div class="modal-head"><h3 id="${hid}">${title}</h3><button class="x" data-close aria-label="Close">✕</button></div>
      <div class="modal-body">${body}</div>
      ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
    </div>`;
    const opener = document.activeElement;
    const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); if (opener && document.body.contains(opener) && !$('#modalRoot').children.length) opener.focus({ preventScroll: true }); };
    const onKey = (e) => {
      if (ov !== $('#modalRoot').lastElementChild) return; // only the top-most popup reacts
      if (e.key === 'Escape') close();
      else modalEnter(e, ov);
    };
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
    ov.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
    document.addEventListener('keydown', onKey);
    $('#modalRoot').appendChild(ov);
    labelTables(ov); a11yClickables(ov); fitTables(ov);
    const m = { el: ov.querySelector('.modal'), close };
    onMount && onMount(m);
    const first = ov.querySelector('input:not([type=checkbox]):not([type=hidden]),select,textarea') || ov.querySelector('[data-autofocus]');
    // phones/tablets: don't auto-focus (it pops the keyboard over the sheet)
    first && !matchMedia('(pointer: coarse)').matches && setTimeout(() => first.focus(), 30);
    return m;
  }

  function confirmBox(message, { title = 'Are you sure?', ok = 'Delete', danger = true } = {}) {
    return new Promise((resolve) => {
      let done = false;
      const m = openModal({
        title,
        body: `<p style="margin:4px 0 6px">${message}</p>`,
        foot: `<button class="btn" data-close ${danger ? 'data-autofocus' : ''}>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok ${danger ? '' : 'data-autofocus'}>${ok}</button>`,
        onMount: (m) => m.el.querySelector('[data-ok]').addEventListener('click', () => { done = true; m.close(); resolve(true); }),
      });
      const obs = new MutationObserver(() => { if (!document.body.contains(m.el)) { obs.disconnect(); if (!done) resolve(false); } });
      obs.observe($('#modalRoot'), { childList: true });
    });
  }

  const formData = (root) => Object.fromEntries($$('[name]', root).map((el) => [el.name, el.type === 'checkbox' ? el.checked : el.value.trim()]));

  /* ---------------- UI/UX helpers ---------------- */
  let modalN = 0;
  // Enter in a popup's text field presses its main button (not in textareas, searches or name pickers)
  function modalEnter(e, ov) {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    const t = e.target;
    if (t.tagName !== 'INPUT' || ['checkbox', 'radio', 'button', 'submit', 'file'].includes(t.type) || t.list || t.classList.contains('search')) return;
    const btn = ov.querySelector('[data-save]') || ov.querySelector('[data-ok]');
    if (btn && !btn.disabled) { e.preventDefault(); btn.click(); }
  }
  // Make div/span/tr "buttons" reachable by keyboard and label icon-only buttons
  function a11yClickables(root) {
    $$('[data-act]:not(button):not(a):not(input):not(select), .chip[data-d], .chip[data-c]', root).forEach((el) => {
      if (el.parentElement.closest('button, a')) return; // never nest a control inside a button
      if (!el.hasAttribute('tabindex')) el.tabIndex = 0;
      if (!el.hasAttribute('role')) el.setAttribute('role', 'button');
    });
    $$('button[title]:not([aria-label])', root).forEach((b) => b.setAttribute('aria-label', b.title));
  }
  // Tables that fit their card stop being a scroll box, so their sticky header works; wide ones keep scrolling sideways
  function fitTables(root = document) {
    $$('.table-wrap', root).forEach((t) => { t.classList.remove('fits'); if (t.scrollWidth <= t.clientWidth + 1) t.classList.add('fits'); });
  }
  let fitT; window.addEventListener('resize', () => { clearTimeout(fitT); fitT = setTimeout(fitTables, 150); });
  // Show a validation message under the field (plus a toast) and focus it
  function invalid(root, name, msg) {
    const inp = root.querySelector(`[name="${name}"]`);
    const field = inp && inp.closest('.field');
    if (field) {
      field.classList.add('invalid');
      let er = field.querySelector('.field-err');
      if (!er) { er = document.createElement('span'); er.className = 'field-err'; er.setAttribute('role', 'alert'); field.appendChild(er); }
      er.textContent = msg;
      inp.setAttribute('aria-invalid', 'true');
      inp.focus();
      const clear = () => { field.classList.remove('invalid'); er.remove(); inp.removeAttribute('aria-invalid'); inp.removeEventListener('input', clear); };
      inp.addEventListener('input', clear);
    }
    toast(msg, 'err');
  }

  /* ---------------- state & routing ---------------- */
  const state = {
    wq: '', wpage: 0, wsort: 'name',
    evFilter: 'upcoming', evq: '',
    calMonth: today().slice(0, 7), calWorker: '',
    payPeriod: '', payOpen: new Set(), paySel: new Set(),
    paidq: '',
  };

  function route() {
    const [view, arg] = (location.hash.slice(1) || 'dashboard').split('/');
    return { view, arg: arg ? decodeURIComponent(arg) : '' };
  }
  function go(hash) { if (location.hash === '#' + hash) render(); else location.hash = hash; }

  /* On phones, tables become stacked cards: each cell gets its column name as a label */
  function labelTables(root) {
    $$('table', root).forEach((t) => {
      const heads = $$('thead th', t).map((th) => th.textContent.trim());
      $$('tbody tr', t).forEach((tr) => {
        let i = 0;
        [...tr.children].forEach((td) => {
          const span = +td.getAttribute('colspan') || 1;
          if (!td.hasAttribute('data-label')) {
            td.setAttribute('data-label', span > 1 ? '' : (heads[i] || ''));
            td.innerHTML = `<div class="tdv">${td.innerHTML}</div>`;
          }
          i += span;
        });
      });
    });
  }

  function render() {
    const { view, arg } = route();
    $$('#nav a').forEach((a) => { const on = a.dataset.view === (view === 'event' ? 'events' : view); a.classList.toggle('active', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); });
    $('#moreBtn')?.classList.toggle('active', ['staff', 'paid', 'settings'].includes(view));
    const app = $('#app');
    const views = { dashboard: viewDashboard, workers: () => viewWorkers('temp'), staff: () => viewWorkers('perm'), events: viewEvents, event: viewEvent, calendar: viewCalendar, payroll: viewPayroll, paid: viewPaid, settings: viewSettings };
    app.innerHTML = (views[view] || viewDashboard)(arg);
    labelTables(app); a11yClickables(app); fitTables(app);
    $('#todayLabel').textContent = 'Today · ' + fmtDow(today());
  }

  function updateBadge() {
    const n = outstandingPeriods().filter((p) => periodStatus(p).level >= 2).length;
    const b = $('#payBadge');
    b.textContent = n; b.classList.toggle('show', n > 0);
  }

  /* =========================================================
     DASHBOARD
     ========================================================= */
  function buildAlerts() {
    const t = today(); const em = eventMap(); const out = [];
    outstandingPeriods().forEach((p) => {
      const st = periodStatus(p);
      const workers = new Set(p.worked.map((s) => s.workerId)).size;
      const amt = sum(p.worked, shiftPay);
      const base = `${workers} worker${workers === 1 ? '' : 's'} · ${money(amt)} · period ${range(p.start, p.end)}`;
      if (st.level === 3) out.push({ lvl: 'danger', ico: '⚠️', title: `Payment overdue by ${daysWord(-diffDays(t, p.due))}`, text: `${base} · was due ${fmt(p.due, true)}`, btn: [['Pay now', 'go', 'payroll/' + p.key]] });
      else if (st.level === 2) out.push({ lvl: 'warn', ico: '⏰', title: `Payment ${st.text.toLowerCase()}`, text: `${base} · due ${fmt(p.due, true)}`, btn: [['Review', 'go', 'payroll/' + p.key]] });
      else if (st.level === 1) out.push({ lvl: 'info', ico: '💸', title: `Pay period closed — due ${fmt(p.due)}`, text: base, btn: [['Review', 'go', 'payroll/' + p.key]] });
    });
    db.events.forEach((e) => {
      const crew = db.shifts.filter((s) => s.eventId === e.id);
      const toStart = diffDays(t, e.startDate);
      if (e.endDate >= t && !(+e.rate > 0)) out.push({ lvl: 'danger', ico: '💲', title: `${e.name} has no event rate`, text: 'Temp workers on this event will show $0 until you set the rate.', btn: [['Set rate', 'edit-event', e.id]] });
      if (toStart >= 0 && toStart <= 5 && crew.length === 0) out.push({ lvl: 'warn', ico: '🙋', title: `${e.name} has no crew yet`, text: `Starts ${toStart === 0 ? 'today' : 'in ' + daysWord(toStart)} · ${e.client || ''}`, btn: [['Assign workers', 'assign', e.id]] });
      else if (e.startDate <= t && e.endDate >= t) out.push({ lvl: 'ok', ico: '🎪', title: `Happening now: ${e.name}`, text: `${new Set(crew.filter((s) => s.date === t).map((s) => s.workerId)).size} on shift today · ${e.location || ''}`, btn: [['Open', 'go', 'event/' + e.id]] });
      if (e.endDate < t) {
        const unpaid = crew.filter((s) => !s.paid).length;
        const ago = diffDays(e.endDate, t);
        if (unpaid === 0 && ago >= 3) out.push({ lvl: 'info', ico: '🗑️', title: `${e.name} is over (${daysWord(ago)} ago) and fully paid`, text: 'Delete it to keep your list tidy — payment history stays in the Paid Log.', btn: [['Delete event', 'del-event', e.id], ['Open', 'go', 'event/' + e.id]] });
        else if (unpaid > 0) out.push({ lvl: 'warn', ico: '📌', title: `${e.name} ended with ${unpaid} unpaid shift${unpaid === 1 ? '' : 's'}`, text: `Ended ${fmt(e.endDate, true)} · settle pay before deleting`, btn: [['Open', 'go', 'event/' + e.id]] });
      }
    });
    // clashes in the next 14 days
    const soon = db.shifts.filter((s) => s.date >= t && s.date <= addDays(t, 14));
    const seen = new Set(); let clashCount = 0;
    soon.forEach((s) => { if (seen.has(s.id)) return; const c = clashesFor(s, soon); if (c.length) { clashCount++; c.forEach((x) => seen.add(x.id)); seen.add(s.id); } });
    if (clashCount) out.push({ lvl: 'danger', ico: '🔁', title: `${clashCount} double-booking${clashCount === 1 ? '' : 's'} in the next 2 weeks`, text: 'A worker is booked on overlapping shifts. Check the calendar.', btn: [['Calendar', 'go', 'calendar']] });
    const noContact = db.workers.filter((w) => !w.phone && !w.email).length;
    if (noContact) out.push({ lvl: 'info', ico: '📇', title: `${noContact} worker${noContact === 1 ? '' : 's'} with no phone or email`, text: 'Add contact details so you can reach them.', btn: [['Workers', 'go', 'workers']] });
    out.push(...fxAlerts()); // FEATURES: understaffed days
    const order = { danger: 0, warn: 1, ok: 2, info: 3 };
    return out.sort((a, b) => order[a.lvl] - order[b.lvl]);
  }

  function viewDashboard() {
    const t = today(); const wm = workerMap(); const em = eventMap();
    const upcoming = db.events.filter((e) => e.endDate >= t).sort((a, b) => a.startDate.localeCompare(b.startDate));
    const next30 = upcoming.filter((e) => e.startDate <= addDays(t, 30));
    const owed = db.shifts.filter((s) => !s.paid && s.date <= t);
    const weekEnd = addDays(t, 6);
    const week = db.shifts.filter((s) => s.date >= t && s.date <= weekEnd).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
    const alerts = buildAlerts();
    const paidMonth = sum(db.payments.filter((p) => p.paidAt.slice(0, 7) === t.slice(0, 7)), (p) => p.amount);

    return `
    <div class="page-head">
      <div><h1>Good ${greet()}, manager</h1><p>${fmtDow(t)} · here's what needs your attention</p></div>
      <div class="head-actions">
        <button class="btn" data-act="new-shift">＋ Shift</button>
        <button class="btn primary" data-act="new-event">＋ New event</button>
      </div>
    </div>

    <div class="grid stats">
      <button type="button" class="stat glass accent tap" data-act="go" data-arg="payroll"><span class="glyph">💸</span><div class="label">Outstanding pay</div><div class="value">${money(sum(owed, shiftPay))}</div><div class="sub">${new Set(owed.map((s) => s.workerId)).size} workers · ${owed.length} shifts worked</div><span class="go">View ›</span></button>
      <button type="button" class="stat glass tap" data-act="stat-events"><span class="glyph">🎪</span><div class="label">Events · next 30 days</div><div class="value">${next30.length}</div><div class="sub">${upcoming.length} upcoming in total</div><span class="go">View ›</span></button>
      <button type="button" class="stat glass tap" data-act="roster"><span class="glyph">🗓️</span><div class="label">Shifts · next 7 days</div><div class="value">${week.length}</div><div class="sub">${new Set(week.map((s) => s.workerId)).size} different workers</div><span class="go">View ›</span></button>
      <button type="button" class="stat glass tap" data-act="go" data-arg="workers"><span class="glyph">👥</span><div class="label">People in database</div><div class="value">${db.workers.length}</div><div class="sub">${db.workers.filter((w) => w.type === 'temp').length} temp · <span class="sub-link" data-act="go" data-arg="staff">${db.workers.filter(isPerm).length} perm</span></div><div class="sub">Paid this month: ${money(paidMonth)}</div><span class="go">View ›</span></button>
    </div>

    <div class="grid two">
      <section class="card glass">
        <h2>Look out for <span class="count">${alerts.length}</span></h2>
        ${alerts.length ? `<div class="alerts">${alerts.map((a) => `
          <div class="alert ${a.lvl}">
            <div class="a-ico">${a.ico}</div>
            <div class="a-body"><div class="a-title">${esc(a.title)}</div><div class="a-text">${esc(a.text)}</div></div>
            <div class="a-actions">${a.btn.map(([l, act, arg], i) => `<button class="btn small ${act === 'del-event' ? 'danger' : (a.lvl === 'danger' && i === 0 ? 'primary' : '')}" data-act="${act}" data-arg="${esc(arg)}">${l}</button>`).join('')}</div>
          </div>`).join('')}</div>` : `<div class="empty"><div class="big">✅</div>All clear — nothing needs you right now.</div>`}
      </section>

      <div class="grid" style="align-content:start">
        <section class="card glass">
          <h2>Upcoming events <span class="count">${upcoming.length}</span></h2>
          ${upcoming.length ? `<div class="list">${upcoming.slice(0, 6).map((e) => eventRow(e)).join('')}</div>` : `<div class="empty">No upcoming events. <br><button class="btn small primary mt" data-act="new-event">Create one</button></div>`}
        </section>
        <section class="card glass">
          <h2>Next 7 days roster <span class="count">${week.length} shifts</span></h2>
          ${week.length ? `<div class="list">${groupBy(week, (s) => s.date).slice(0, 4).map(([d, ss]) => `
            <div class="row-item"><div class="datebox"><b>${parse(d).getDate()}</b><small>${parse(d).toLocaleDateString('en-SG', { weekday: 'short' })}</small></div>
            <div class="grow"><div class="title">${ss.length} on shift</div><div class="meta">${esc([...new Set(ss.map((s) => shiftLabel(s, em)))].join(' · '))}</div></div>
            <button class="btn small" data-act="day" data-arg="${d}">View</button></div>`).join('')}</div>` : `<div class="empty">No shifts booked this week.</div>`}
        </section>
      </div>
    </div>`;
  }
  /* Next 7 days roster (from the dashboard card) */
  function showRoster() {
    const t = today(); const end = addDays(t, 6); const em = eventMap();
    const week = db.shifts.filter((s) => s.date >= t && s.date <= end).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
    openModal({
      title: `Next 7 days · ${week.length} shifts`, wide: true,
      body: week.length ? groupBy(week, (s) => s.date).map(([d, ss]) => `
        <div class="day-head"><span>${fmtDow(d)}${d === t ? ' · Today' : ''}</span><span class="muted">${new Set(ss.map((s) => s.workerId)).size} on shift · ${money(sum(ss, shiftPay))}</span></div>
        ${shiftTable(ss, em, { showDate: false })}`).join('') : '<div class="empty"><div class="big">🗓️</div>No shifts booked in the next 7 days.</div>',
      foot: `<button class="btn" data-close>Close</button><button class="btn primary" data-act="go" data-arg="calendar" data-close>Open calendar</button>`,
    });
  }

  function greet() { const h = new Date().getHours(); return h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'; }
  function eventStatus(e) {
    const t = today();
    if (e.endDate < t) return { cls: 'grey', text: 'Ended' };
    if (e.startDate <= t) return { cls: 'green', text: 'Live now' };
    const d = diffDays(t, e.startDate);
    return { cls: d <= 7 ? 'orange' : 'blue', text: d === 1 ? 'Tomorrow' : `In ${d} days` };
  }
  function eventRow(e) {
    const crew = new Set(db.shifts.filter((s) => s.eventId === e.id).map((s) => s.workerId)).size;
    const st = eventStatus(e);
    return `<div class="row-item" style="cursor:pointer" data-act="go" data-arg="event/${e.id}">
      <div class="datebox"><b>${parse(e.startDate).getDate()}</b><small>${parse(e.startDate).toLocaleDateString('en-SG', { month: 'short' })}</small></div>
      <div class="grow"><div class="title">${esc(e.name)}</div><div class="meta">${esc(e.client || '—')} · ${range(e.startDate, e.endDate)} · ${crew} crew</div></div>
      <span class="pill ${st.cls}">${st.text}</span></div>`;
  }
  function groupBy(arr, f) {
    const m = new Map();
    arr.forEach((x) => { const k = f(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); });
    return [...m.entries()];
  }

  /* =========================================================
     WORKERS
     ========================================================= */
  function viewWorkers(kind = 'temp') {
    const perm = kind === 'perm';
    const q = state.wq.toLowerCase();
    const owed = new Map(); const counts = new Map(); const t = today();
    db.shifts.forEach((s) => {
      counts.set(s.workerId, (counts.get(s.workerId) || 0) + 1);
      if (!s.paid && s.date <= t) owed.set(s.workerId, (owed.get(s.workerId) || 0) + shiftPay(s));
    });
    const pool = db.workers.filter((w) => w.type === kind);
    let list = pool.filter((w) => !q || [w.name, w.email, w.phone, w.staffId, w.position].join(' ').toLowerCase().includes(q));
    const sorters = { id: (a, b) => String(a.staffId || '').localeCompare(String(b.staffId || '')), name: (a, b) => a.name.localeCompare(b.name), owed: (a, b) => (owed.get(b.id) || 0) - (owed.get(a.id) || 0), shifts: (a, b) => (counts.get(b.id) || 0) - (counts.get(a.id) || 0), newest: (a, b) => (b.createdAt || '').localeCompare(a.createdAt || '') };
    const sortKey = state.wsort === 'id' && !perm ? 'name' : state.wsort;
    list.sort(sorters[sortKey]);
    const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    state.wpage = Math.min(state.wpage, pages - 1);
    const pageList = list.slice(state.wpage * PAGE_SIZE, (state.wpage + 1) * PAGE_SIZE);

    return `
    <div class="page-head">
      <div><h1 style="display:flex;align-items:center;gap:12px">${perm ? PERM_LOGO(40) : ''}${perm ? 'Perm Staff' : 'Temp Workers'}</h1><p>${perm ? `${pool.length} permanent staff · each has a fixed default rate` : `${pool.length} temp workers · paid by the event rate or an override you type in`}</p></div>
      <div class="head-actions">
        ${perm ? '' : '<button class="btn" data-act="import-csv">⬆ Import CSV</button>'}
        <button class="btn" data-act="export-workers" data-arg="${kind}">⬇ Excel</button>
        <button class="btn primary" data-act="new-worker" data-arg="${kind}">＋ Add ${perm ? 'perm staff' : 'temp worker'}</button>
      </div>
    </div>
    <section class="card glass">
      <div class="toolbar">
        <input class="search" id="wSearch" placeholder="${perm ? 'Search name, staff ID, position, phone…' : 'Search name, email or phone…'}" value="${esc(state.wq)}" />
        <div class="seg" data-seg="wsort">
          ${[...(perm ? [['id', 'Staff ID']] : []), ['name', 'A–Z'], ['owed', 'Owed'], ['shifts', 'Most shifts'], ['newest', 'Newest']].map(([k, l]) => `<button class="${sortKey === k ? 'on' : ''}" data-act="wsort" data-arg="${k}">${l}</button>`).join('')}
        </div>
      </div>
      ${list.length ? `<div class="table-wrap"><table>
        <thead><tr>${perm ? '<th>Staff ID</th>' : ''}<th>Name</th>${perm ? '<th>Contact</th><th class="hide-sm">Joined</th><th>Default rate</th>' : '<th class="hide-sm">Email</th><th>Phone</th>'}<th class="num hide-sm">Shifts</th><th class="num">Owed</th><th></th></tr></thead>
        <tbody>${pageList.map((w) => `
          <tr class="clickable" data-act="worker" data-arg="${w.id}">
            ${perm ? `<td style="white-space:nowrap"><span class="pill orange" style="font-variant-numeric:tabular-nums">${esc(w.staffId || '—')}</span></td>` : ''}
            <td><b>${esc(w.name)}</b>${perm ? `<span class="sub">${esc(w.position || 'No position')} · ${esc(w.employment || 'Full-time')}</span>` : ''}</td>
            ${perm ? `<td style="white-space:nowrap">${w.phone ? `<a href="tel:${esc(w.phone.replace(/\s/g, ''))}" data-stop>${esc(w.phone)}</a>` : '—'}<span class="sub">${esc(w.email || '')}</span></td>` : `
            <td class="hide-sm">${w.email ? `<a href="mailto:${esc(w.email)}" data-stop>${esc(w.email)}</a>` : '<span class="muted">—</span>'}</td>
            <td style="white-space:nowrap">${w.phone ? `<a href="tel:${esc(w.phone.replace(/\s/g, ''))}" data-stop>${esc(w.phone)}</a>` : '<span class="muted">—</span>'}</td>`}
            ${perm ? `<td class="hide-sm" style="white-space:nowrap">${w.joinDate ? `${fmt(w.joinDate, true)}<span class="sub">${yearsSince(w.joinDate)}</span>` : '<span class="muted">—</span>'}</td><td>${w.rate ? rateText(w) : '<span class="pill red">Not set</span>'}</td>` : ''}
            <td class="num hide-sm">${counts.get(w.id) || 0}</td>
            <td class="num">${owed.get(w.id) ? `<span class="pill orange">${money(owed.get(w.id))}</span>` : '<span class="muted">—</span>'}</td>
            <td class="actions">
              <button class="btn icon small" title="Book shift" data-act="new-shift" data-arg="${w.id}">＋</button>
              <button class="btn icon small" title="Edit" data-act="edit-worker" data-arg="${w.id}">✎</button>
              <button class="btn icon small danger" title="Remove" data-act="del-worker" data-arg="${w.id}">🗑</button>
            </td>
          </tr>`).join('')}</tbody></table></div>
        <div class="pager"><span>Showing ${state.wpage * PAGE_SIZE + 1}–${Math.min(list.length, (state.wpage + 1) * PAGE_SIZE)} of ${list.length}</span>
          <span><button class="btn small" data-act="wpage" data-arg="-1" ${state.wpage === 0 ? 'disabled' : ''}>‹ Prev</button>
          <button class="btn small" data-act="wpage" data-arg="1" ${state.wpage >= pages - 1 ? 'disabled' : ''}>Next ›</button></span></div>`
        : `<div class="empty"><div class="big">🔍</div>${pool.length ? `No one matches “${esc(state.wq)}”.<br><button class="btn small mt" data-act="wsearch-clear">Clear search</button>` : `${perm ? 'No perm staff yet.' : 'No temp workers yet. Add one or import a CSV.'}<br><button class="btn small primary mt" data-act="new-worker" data-arg="${kind}">＋ Add ${perm ? 'perm staff' : 'temp worker'}</button>`}</div>`}
    </section>`;
  }

  function workerForm(w = {}) {
    const perm = w.type === 'perm';
    return `<div class="form">
      <div class="field full"><label>Staff type</label>${toggle('type', perm ? 'perm' : 'temp', [['temp', 'Temp worker'], ['perm', 'Perm staff']])}
        <span class="hint" id="typeHint">${perm ? 'Perm staff always get their fixed default rate.' : 'Temp workers have no rate of their own — they get the event rate, or an override you type in.'}</span></div>
      <div class="field full"><label>Full name *</label><input name="name" value="${esc(w.name)}" placeholder="e.g. John Tan" required /></div>
      <div class="field"><label>Email</label><input name="email" type="email" value="${esc(w.email)}" placeholder="john@email.com" /></div>
      <div class="field"><label>Phone</label><input name="phone" type="tel" inputmode="tel" autocomplete="off" value="${esc(w.phone)}" placeholder="+65 9123 4567" /></div>
      <div class="field perm-only" style="${perm ? '' : 'display:none'}"><label>Default pay type</label>
        ${rateToggle('rateType', w.rateType === 'day' ? 'day' : 'hour')}</div>
      <div class="field perm-only" style="${perm ? '' : 'display:none'}"><label>Default rate (${db.settings.currency}) *</label><input name="rate" type="number" inputmode="decimal" step="0.5" min="0" value="${w.rate ?? ''}" placeholder="13 or 80" /></div>
      <div class="field perm-only" style="${perm ? '' : 'display:none'}"><label>Staff ID</label><input name="staffId" value="${esc(w.staffId || (perm && !w.id ? nextStaffId() : ''))}" placeholder="Auto e.g. NDM-P021" /></div>
      <div class="field perm-only" style="${perm ? '' : 'display:none'}"><label>Position *</label><input name="position" list="posList" value="${esc(w.position)}" placeholder="e.g. Event Supervisor" />
        <datalist id="posList">${POSITIONS.map((p) => `<option value="${p}"></option>`).join('')}</datalist></div>
      <div class="field perm-only" style="${perm ? '' : 'display:none'}"><label>Start date</label><input name="joinDate" type="date" value="${esc(w.joinDate || (w.id ? '' : today()))}" /></div>
      <div class="field perm-only" style="${perm ? '' : 'display:none'}"><label>Employment</label>${toggle('employment', w.employment === 'Part-time' ? 'Part-time' : 'Full-time', [['Full-time', 'Full-time'], ['Part-time', 'Part-time']])}</div>
      <div class="field full perm-only" style="${perm ? '' : 'display:none'};margin-top:4px"><label style="color:var(--orange-deep)">Emergency contact</label></div>
      <div class="field perm-only" style="${perm ? '' : 'display:none'}"><label>Name</label><input name="emergencyName" value="${esc(w.emergencyName)}" placeholder="e.g. Mary Tan" /></div>
      <div class="field perm-only" style="${perm ? '' : 'display:none'}"><label>Relationship · Phone</label><div style="display:flex;gap:8px"><input name="emergencyRel" value="${esc(w.emergencyRel)}" placeholder="Mother" style="max-width:110px" /><input name="emergencyPhone" type="tel" inputmode="tel" value="${esc(w.emergencyPhone)}" placeholder="+65 9xxx xxxx" /></div></div>
      <div class="field full"><label>Notes</label><textarea name="notes" placeholder="Skills, availability, bank / PayNow name…">${esc(w.notes)}</textarea></div>
    </div>`;
  }

  function editWorker(id, kind = 'temp') {
    const w = id ? db.workers.find((x) => x.id === id) : null;
    openModal({
      title: w ? (isPerm(w) ? 'Edit perm staff' : 'Edit temp worker') : (kind === 'perm' ? 'Add perm staff' : 'Add temp worker'),
      body: workerForm(w || { rateType: 'hour', type: kind }),
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" data-save>${w ? 'Save changes' : 'Add worker'}</button>`,
      onMount: (m) => { m.el.querySelector('[name=type]').addEventListener('change', (ev) => {
        const p2 = ev.target.value === 'perm';
        $$('.perm-only', m.el).forEach((x) => { x.style.display = p2 ? '' : 'none'; });
        $('#typeHint', m.el).textContent = p2 ? 'Perm staff always get their fixed default rate.' : 'Temp workers have no rate of their own — they get the event rate, or an override you type in.';
      });
      m.el.querySelector('[data-save]').addEventListener('click', () => {
        const f = formData(m.el);
        if (!f.name) return invalid(m.el, 'name', 'Name is required');
        if (f.type === 'perm' && !(+f.rate > 0)) return invalid(m.el, 'rate', 'Perm staff need a default rate');
        if (f.type === 'perm' && !f.position) return invalid(m.el, 'position', 'Add a position for perm staff');
        if (f.type === 'perm' && f.staffId && db.workers.some((x) => x.id !== id && x.staffId === f.staffId)) return invalid(m.el, 'staffId', 'That staff ID is already used');
        const dup = db.workers.find((x) => x.id !== id && ((f.email && x.email.toLowerCase() === f.email.toLowerCase()) || (f.phone.replace(/\D/g, '') && x.phone.replace(/\D/g, '') === f.phone.replace(/\D/g, ''))));
        if (dup) return invalid(m.el, f.email && dup.email.toLowerCase() === f.email.toLowerCase() ? 'email' : 'phone', `${dup.name} already uses that ${f.email && dup.email.toLowerCase() === f.email.toLowerCase() ? 'email' : 'phone number'}`);
        const data = { name: f.name, email: f.email, phone: f.phone, type: f.type, rateType: f.type === 'perm' ? f.rateType : 'hour', rate: f.type === 'perm' ? +f.rate : 0, notes: f.notes,
          ...(f.type === 'perm' ? { staffId: f.staffId || nextStaffId(), position: f.position, joinDate: f.joinDate, employment: f.employment, emergencyName: f.emergencyName, emergencyRel: f.emergencyRel, emergencyPhone: f.emergencyPhone } : {}) };
        if (w) Object.assign(w, data);
        else db.workers.push({ id: uid('w'), createdAt: today(), ...data });
        save(); m.close(); render(); toast(w ? 'Saved' : (f.type === 'perm' ? 'Perm staff added' : 'Temp worker added'), 'ok');
      }); },
    });
  }

  async function deleteWorker(id) {
    const w = db.workers.find((x) => x.id === id); if (!w) return;
    const unpaid = db.shifts.filter((s) => s.workerId === id && !s.paid);
    const owed = sum(unpaid.filter((s) => s.date <= today()), shiftPay);
    const msg = `Remove <b>${esc(w.name)}</b> from the database?` +
      (unpaid.length ? `<br><br><span class="warnbox" style="display:block">They have ${unpaid.length} unpaid shift(s)${owed ? `, ${money(owed)} owed` : ''}. Those shifts will be deleted too.</span>` : '') +
      '<br><span class="muted">Their past payments stay in the Paid Log.</span>';
    if (!(await confirmBox(msg, { ok: 'Remove worker' }))) return;
    db.workers = db.workers.filter((x) => x.id !== id);
    db.shifts = db.shifts.filter((s) => s.workerId !== id || s.paid);
    save(); render(); toast('Worker removed');
  }

  function showWorker(id) {
    const w = db.workers.find((x) => x.id === id); if (!w) return;
    const em = eventMap(); const t = today();
    const shifts = db.shifts.filter((s) => s.workerId === id).sort((a, b) => b.date.localeCompare(a.date));
    const upcoming = shifts.filter((s) => s.date > t).reverse();
    const owed = shifts.filter((s) => !s.paid && s.date <= t);
    const pays = db.payments.filter((p) => p.workerId === id).sort((a, b) => b.paidAt.localeCompare(a.paidAt));
    openModal({
      title: esc(w.name), wide: true,
      body: `
        <div class="minis" style="margin-top:0">
          <div><b>${w.phone ? `<a href="tel:${esc(w.phone.replace(/\s/g, ''))}">${esc(w.phone)}</a>` : '—'}</b><span>Phone</span></div>
          <div><b style="font-size:15px">${w.email ? `<a href="mailto:${esc(w.email)}">${esc(w.email)}</a>` : '—'}</b><span>Email</span></div>
          <div><b>${isPerm(w) ? rateText(w) : 'Temp'}</b><span>${isPerm(w) ? 'Perm staff rate' : 'Paid event / override rate'}</span></div>
          <div><b>${money(sum(owed, shiftPay))}</b><span>Owed now</span></div>
          <div><b>${money(sum(pays, (p) => p.amount))}</b><span>Paid to date</span></div>
        </div>
        ${isPerm(w) ? `<div class="calc-box perm-card" style="margin-top:14px;align-items:flex-start;gap:14px;font-weight:500">
          ${PERM_LOGO(44)}
          <div style="flex:1;display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:6px 18px;font-size:13.5px">
            <div><span class="muted">Staff ID</span><br><b>${esc(w.staffId || '—')}</b></div>
            <div><span class="muted">Position</span><br><b>${esc(w.position || '—')}</b></div>
            <div><span class="muted">Employment</span><br><b>${esc(w.employment || 'Full-time')}</b></div>
            <div><span class="muted">Started</span><br><b>${w.joinDate ? `${fmt(w.joinDate, true)} (${yearsSince(w.joinDate)})` : '—'}</b></div>
            <div><span class="muted">Emergency contact</span><br><b>${esc(w.emergencyName || '—')}</b>${w.emergencyRel ? ` (${esc(w.emergencyRel)})` : ''}${w.emergencyPhone ? `<br><a href="tel:${esc(w.emergencyPhone.replace(/\s/g, ''))}">${esc(w.emergencyPhone)}</a>` : ''}</div>
          </div></div>` : ''}
        ${w.notes ? `<p class="muted">${esc(w.notes)}</p>` : ''}
        <h4>Upcoming (${upcoming.length})</h4>
        ${upcoming.length ? shiftTable(upcoming, em, { showWorker: false }) : '<p class="muted">Nothing booked.</p>'}
        <h4>Unpaid worked shifts (${owed.length})</h4>
        ${owed.length ? shiftTable(owed, em, { showWorker: false }) : '<p class="muted">All settled.</p>'}
        <h4>Payment history (${pays.length})</h4>
        ${pays.length ? `<div class="table-wrap"><table><thead><tr><th>Paid on</th><th>Period</th><th>Method</th><th class="num">Amount</th></tr></thead><tbody>
          ${pays.map((p) => `<tr><td>${fmt(p.paidAt, true)}</td><td>${range(p.periodStart, p.periodEnd)}</td><td>${esc(p.method)}${p.ref ? ` · ${esc(p.ref)}` : ''}</td><td class="num">${money(p.amount)}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">No payments yet.</p>'}`,
      foot: `<button class="btn danger left" data-act="del-worker" data-arg="${w.id}" data-close>Remove</button>
             <button class="btn" data-act="edit-worker" data-arg="${w.id}" data-close>Edit</button>
             <button class="btn" data-act="fx-qa" data-arg="${w.id}" data-close>🎪 Add to event</button>
             <button class="btn primary" data-act="new-shift" data-arg="${w.id}" data-close>＋ Book shift</button>`,
    });
  }

  /* CSV import: columns name,email,phone[,rateType,rate] (header names flexible) */
  function parseCSV(text) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((x) => x.trim()));
  }
  function importCSV(text) {
    const rows = parseCSV(text);
    if (rows.length < 2) return toast('CSV looks empty', 'err');
    const head = rows[0].map((h) => h.trim().toLowerCase());
    const col = (...names) => { const exact = head.findIndex((h) => names.includes(h)); return exact >= 0 ? exact : head.findIndex((h) => names.some((n) => h.includes(n))); }; // exact header first, so "rate" doesn't pick "rateType"
    const ci = { name: col('name'), email: col('email', 'mail'), phone: col('phone', 'mobile', 'contact', 'hp'), type: col('type', 'staff type'), rate: col('rate', 'pay'), rateType: col('ratetype', 'rate type', 'pay type') };
    if (ci.name < 0) return toast('CSV needs a "name" column', 'err');
    let added = 0, skipped = 0;
    const emails = new Set(db.workers.map((w) => w.email.toLowerCase()).filter(Boolean));
    const phones = new Set(db.workers.map((w) => w.phone.replace(/\D/g, '')).filter(Boolean));
    rows.slice(1).forEach((r) => {
      const g = (i) => (i >= 0 ? (r[i] || '').trim() : '');
      const name = g(ci.name); if (!name) return;
      const email = g(ci.email), phone = g(ci.phone);
      if ((email && emails.has(email.toLowerCase())) || (phone && phones.has(phone.replace(/\D/g, '')))) { skipped++; return; }
      const perm = /perm/i.test(g(ci.type)) && +g(ci.rate) > 0;
      db.workers.push({ id: uid('w'), name, email, phone, type: perm ? 'perm' : 'temp', rateType: perm && /day|fix/i.test(g(ci.type) + ' ' + (ci.rateType !== ci.type ? g(ci.rateType) : '')) ? 'day' : 'hour', rate: perm ? +g(ci.rate) : 0, notes: '', createdAt: today(), ...(perm ? { staffId: nextStaffId() } : {}) });
      email && emails.add(email.toLowerCase()); phone && phones.add(phone.replace(/\D/g, ''));
      added++;
    });
    save(); render(); toast(`Imported ${added} worker(s)${skipped ? `, skipped ${skipped} duplicate(s)` : ''}`, 'ok');
  }

  /* =========================================================
     EVENTS
     ========================================================= */
  function viewEvents() {
    const t = today(); const q = state.evq.toLowerCase();
    let list = db.events.filter((e) => !q || [e.name, e.client, e.location].join(' ').toLowerCase().includes(q));
    if (state.evFilter === 'upcoming') list = list.filter((e) => e.endDate >= t);
    if (state.evFilter === 'past') list = list.filter((e) => e.endDate < t);
    list.sort((a, b) => state.evFilter === 'past' ? b.startDate.localeCompare(a.startDate) : a.startDate.localeCompare(b.startDate));
    return `
    <div class="page-head">
      <div><h1>Events</h1><p>Group workers under each client event</p></div>
      <div class="head-actions"><button class="btn primary" data-act="new-event">＋ New event</button></div>
    </div>
    <div class="toolbar">
      <input class="search" id="evSearch" placeholder="Search event, client or venue…" value="${esc(state.evq)}" />
      <div class="seg">${[['upcoming', 'Upcoming'], ['past', 'Past'], ['all', 'All']].map(([k, l]) => `<button class="${state.evFilter === k ? 'on' : ''}" data-act="evfilter" data-arg="${k}">${l}</button>`).join('')}</div>
    </div>
    ${list.length ? `<div class="grid event-grid">${list.map(eventCard).join('')}</div>`
      : `<div class="card glass empty"><div class="big">🎪</div>No ${state.evFilter === 'all' ? '' : state.evFilter} events.<br><button class="btn primary small mt" data-act="new-event">Create event</button></div>`}`;
  }
  function eventCard(e) {
    const shifts = db.shifts.filter((s) => s.eventId === e.id);
    const crew = new Set(shifts.map((s) => s.workerId)).size;
    const st = eventStatus(e);
    const unpaid = shifts.filter((s) => !s.paid && s.date <= today()).length;
    return `<div class="glass event-card" data-act="go" data-arg="event/${e.id}">
      <div class="strip" style="background:${esc(e.color || COLORS[0])}"></div>
      <div class="body">
        <div style="display:flex;justify-content:space-between;gap:8px"><h3>${esc(e.name)}</h3><span class="pill ${st.cls}">${st.text}</span></div>
        <div class="client">${esc(e.client || 'No client set')}</div>
        <div class="facts"><span>📅 ${range(e.startDate, e.endDate)}</span><span>📍 ${esc(e.location || '—')}</span><span>💲 ${eventRateText(e)}${Object.keys(e.dayRates || {}).length ? ` · ⚡ ${Object.keys(e.dayRates).length} special day(s)` : ''}</span></div>
      </div>
      <div class="foot"><span>👥 <b>${crew}</b> crew · ${shifts.length} shifts</span><span>${unpaid ? `<span class="pill yellow">${unpaid} unpaid</span>` : `<b>${money(sum(shifts, shiftPay))}</b>`}</span></div>
    </div>`;
  }

  function editEvent(id) {
    const e = id ? db.events.find((x) => x.id === id) : null;
    const v = e || { startDate: today(), endDate: today(), color: COLORS[db.events.length % COLORS.length] };
    openModal({
      title: e ? 'Edit event' : 'New event',
      body: `<div class="form">
        <div class="field full"><label>Event name *</label><input name="name" value="${esc(v.name)}" placeholder="e.g. Carlsberg Beer Festival" /></div>
        <div class="field"><label>Client company</label><input name="client" value="${esc(v.client)}" placeholder="e.g. Carlsberg Singapore" /></div>
        <div class="field"><label>Location</label><input name="location" value="${esc(v.location)}" placeholder="Venue" /></div>
        <div class="field"><label>Start date *</label><input name="startDate" type="date" value="${v.startDate}" /></div>
        <div class="field"><label>End date *</label><input name="endDate" type="date" value="${v.endDate}" /></div>
        <div class="field"><label>Event pay type</label>${rateToggle('rateMode', v.rateMode === 'day' ? 'day' : 'hour')}</div>
        <div class="field"><label>Event rate (${db.settings.currency}) * <span id="evUnit">${v.rateMode === 'day' ? 'per day' : 'per hour'}</span></label><input name="rate" type="number" inputmode="decimal" step="0.5" min="0" value="${+v.rate || ''}" placeholder="e.g. 13" /></div>
        <div class="field"><label>Crew needed per day <span class="hint">(optional)</span></label><input name="crewNeeded" type="number" inputmode="numeric" min="0" step="1" value="${+v.crewNeeded || ''}" placeholder="e.g. 12" /></div>
        <span class="hint full" style="margin-top:-6px">Every temp worker on this event gets this rate. Need more on one day? Set a special day rate on the event page. Perm staff keep their own rate.</span>
        ${e ? `<div class="field full"><label style="display:flex;gap:8px;align-items:center;color:var(--text);font-weight:550"><input type="checkbox" name="applyAll" /> Also update this event's unpaid shifts to the new rate (special days and perm staff keep theirs)</label></div>` : ''}
        <div class="field full"><label>Colour</label><div class="chips" id="colorChips">${COLORS.map((c) => `<span class="chip ${c === v.color ? 'on' : ''}" data-c="${c}" style="background:${c};width:30px;height:30px;padding:0;border:3px solid ${c === v.color ? 'var(--text)' : 'transparent'}"></span>`).join('')}</div><input type="hidden" name="color" value="${v.color}" /></div>
        <div class="field full"><label>Notes</label><textarea name="notes" placeholder="Dress code, contact person, call time…">${esc(v.notes)}</textarea></div>
      </div>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" data-save>${e ? 'Save' : 'Create event'}</button>`,
      onMount: (m) => {
        $('#colorChips', m.el).addEventListener('click', (ev) => {
          const c = ev.target.closest('[data-c]'); if (!c) return;
          $$('[data-c]', m.el).forEach((x) => { x.classList.remove('on'); x.style.borderColor = 'transparent'; });
          c.classList.add('on'); c.style.borderColor = 'var(--text)';
          m.el.querySelector('[name=color]').value = c.dataset.c;
        });
        m.el.querySelector('[name=rateMode]').addEventListener('change', (ev) => { $('#evUnit', m.el).textContent = ev.target.value === 'day' ? 'per day' : 'per hour'; });
        m.el.querySelector('[data-save]').addEventListener('click', () => {
          const f = formData(m.el);
          if (!f.name) return invalid(m.el, 'name', 'Give the event a name');
          if (!f.startDate) return invalid(m.el, 'startDate', 'Pick a start date');
          if (!f.endDate) return invalid(m.el, 'endDate', 'Pick an end date');
          if (f.endDate < f.startDate) return invalid(m.el, 'endDate', 'End date is before start date');
          if (!(+f.rate > 0)) return invalid(m.el, 'rate', 'Enter the event rate');
          const data = { name: f.name, client: f.client, location: f.location, startDate: f.startDate, endDate: f.endDate, color: f.color, notes: f.notes, rateMode: f.rateMode, rate: +f.rate, crewNeeded: Math.max(0, Math.round(+f.crewNeeded || 0)) };
          let newId = id, updated = 0;
          if (e) {
            Object.assign(e, data);
            if (f.applyAll) {
              const wm = workerMap();
              db.shifts.forEach((s) => {
                if (s.eventId !== e.id || s.paid) return;
                const r = rateFor(e, s.date, wm.get(s.workerId));
                if (r.rate) { s.rateType = r.rateType; s.rate = r.rate; updated++; }
              });
            }
          } else { newId = uid('e'); db.events.push({ id: newId, dayRates: {}, crewByDay: {}, ...data }); }
          save(); m.close(); toast(e ? `Event updated${updated ? ` · ${updated} shift(s) re-rated` : ''}` : 'Event created', 'ok');
          if (!e) go('event/' + newId); else render();
        });
      },
    });
  }

  async function deleteEvent(id) {
    const e = db.events.find((x) => x.id === id); if (!e) return;
    const sh = db.shifts.filter((s) => s.eventId === id);
    const unpaidWorked = sh.filter((s) => !s.paid && s.date <= today());
    const msg = `Delete <b>${esc(e.name)}</b> and its ${sh.length} shift(s)?` +
      (unpaidWorked.length ? `<br><br><span class="warnbox" style="display:block">${unpaidWorked.length} worked shift(s) are still unpaid (${money(sum(unpaidWorked, shiftPay))}). They will be lost.</span>` : '') +
      '<br><span class="muted">Payments already made stay in the Paid Log.</span>';
    if (!(await confirmBox(msg, { ok: 'Delete event' }))) return;
    db.events = db.events.filter((x) => x.id !== id);
    db.shifts = db.shifts.filter((s) => s.eventId !== id);
    save(); toast('Event deleted');
    route().view === 'event' ? go('events') : render();
  }

  function viewEvent(id) {
    const e = db.events.find((x) => x.id === id);
    if (!e) return `<div class="card glass empty"><div class="big">🤷</div>Event not found.<br><a class="btn small mt" href="#events">Back to events</a></div>`;
    const wm = workerMap(); const em = eventMap();
    const shifts = db.shifts.filter((s) => s.eventId === id).sort((a, b) => (a.date + a.start + (wm.get(a.workerId)?.name || '')).localeCompare(b.date + b.start + (wm.get(b.workerId)?.name || '')));
    const crew = groupBy(shifts, (s) => s.workerId);
    const st = eventStatus(e);
    return `
    <nav class="crumbs" aria-label="Breadcrumb"><a href="#events" class="btn ghost small">‹ Events</a><span class="crumb-sep" aria-hidden="true">/</span><span class="crumb-here" aria-current="page" title="${esc(e.name)}">${esc(e.name)}</span></nav>
    <section class="glass event-hero">
      <div class="strip" style="background:${esc(e.color)}"></div>
      <div class="inner">
        <div>
          <span class="pill ${st.cls}">${st.text}</span>
          <h1>${esc(e.name)}</h1>
          <div class="muted">${esc(e.client || 'No client')} · 📍 ${esc(e.location || '—')} · 📅 ${range(e.startDate, e.endDate)}</div>
          ${e.notes ? `<div class="muted" style="margin-top:6px">📝 ${esc(e.notes)}</div>` : ''}
          <div class="minis">
            <div><b>${crew.length}</b><span>Crew</span></div>
            <div><b>${shifts.length}</b><span>Shifts</span></div>
            <div><b>${round2(sum(shifts, shiftHours))}</b><span>Hours</span></div>
            <div><b>${money(sum(shifts, shiftPay))}</b><span>Total cost</span></div>
            <div><b>${money(sum(shifts.filter((s) => !s.paid), shiftPay))}</b><span>Not yet paid</span></div>
            <div><b>${eventRateText(e)}</b><span>Event rate</span></div>
          </div>
        </div>
        <div class="head-actions" style="align-self:flex-start">
          ${fxEventActions(e)}
          <button class="btn" data-act="export-event" data-arg="${e.id}">⬇ Excel</button>
          <button class="btn" data-act="edit-event" data-arg="${e.id}">✎ Edit</button>
          <button class="btn danger" data-act="del-event" data-arg="${e.id}" title="Delete event">🗑</button>
          <button class="btn primary" data-act="assign" data-arg="${e.id}">＋ Assign workers</button>
        </div>
      </div>
    </section>

    <div class="grid two">
      <section class="card glass">
        <h2>Shifts by day <span class="count">${shifts.length}</span></h2>
        ${shifts.length ? groupBy(shifts, (s) => s.date).map(([d, ss]) => `
          <div class="day-group"><div class="day-head"><span>${fmtDow(d)} ${e.dayRates?.[d] ? `<span class="pill red">⚡ ${rtText(e.dayRates[d].rateType, e.dayRates[d].rate)}</span>` : ''}</span>
            <span class="muted">${ss.length} crew · ${money(sum(ss, shiftPay))} <button class="btn small" data-act="day-rate" data-arg="${e.id}|${d}">💲 Rate</button> ${fxDayTools(e, d)}</span></div>
          ${shiftTable(ss, em, { showEvent: false, showDate: false })}</div>`).join('')
        : `<div class="empty"><div class="big">🙋</div>No one assigned yet.<br><button class="btn primary small mt" data-act="assign" data-arg="${e.id}">Assign workers</button></div>`}
      </section>
      <div class="grid" style="align-content:start">
      ${fxStaffingCard(e, shifts)}
      <section class="card glass">
        <h2>Pay rates <span class="count">tap a day to change it</span></h2>
        <div class="calc-box" style="margin-bottom:10px"><span>Event rate</span><span><b style="font-size:16px">${eventRateText(e)}</b> <button class="btn small" data-act="edit-event" data-arg="${e.id}">Change</button></span></div>
        <div class="list">${eventDays(e).map((d) => {
          const o = e.dayRates?.[d]; const n = shifts.filter((s) => s.date === d).length;
          return `<div class="row-item" style="cursor:pointer;padding:7px 4px" data-act="day-rate" data-arg="${e.id}|${d}">
            <div class="grow"><div class="title" style="font-weight:560">${fmtDow(d)}</div><div class="meta">${n} shift(s)</div></div>
            ${o ? `<span class="pill red">⚡ ${rtText(o.rateType, o.rate)}</span>` : `<span class="pill grey">${eventRateText(e)}</span>`}
            <span class="muted">›</span></div>`;
        }).join('')}</div>
      </section>
      <section class="card glass">
        <h2>Crew summary <span class="count">${crew.length}</span></h2>
        ${crew.length ? `<div class="table-wrap"><table><thead><tr><th>Worker</th><th class="num">Shifts</th><th class="num">Hours</th><th class="num">Pay</th></tr></thead><tbody>
          ${crew.map(([wid, ss]) => { const w = wm.get(wid); return `<tr class="clickable" data-act="worker" data-arg="${wid}"><td><b>${esc(w?.name || 'Removed')}</b><span class="sub">${esc(w?.phone || '')}</span></td><td class="num">${ss.length}</td><td class="num">${round2(sum(ss, shiftHours))}</td><td class="num">${money(sum(ss, shiftPay))}${ss.every((s) => s.paid) ? ' <span class="pill green">Paid</span>' : ''}</td></tr>`; }).join('')}
        </tbody></table></div>` : '<p class="muted">—</p>'}
      </section>
      </div>
    </div>`;
  }

  function eventDays(e) {
    const days = [];
    for (let d = e.startDate; d <= e.endDate && days.length < 62; d = addDays(d, 1)) days.push(d);
    return days;
  }

  /* Set a special rate for one day of an event (e.g. 15/hr when short of crew) */
  function editDayRate(eventId, date) {
    const e = db.events.find((x) => x.id === eventId); if (!e) return;
    e.dayRates = e.dayRates || {};
    const cur = e.dayRates[date];
    const v = cur || { rateType: e.rateMode || 'hour', rate: '' };
    const wmap = workerMap();
    const dayShifts = db.shifts.filter((s) => s.eventId === eventId && s.date === date && !isPerm(wmap.get(s.workerId)));
    const unpaid = dayShifts.filter((s) => !s.paid);
    const paidN = dayShifts.length - unpaid.length;
    openModal({
      title: `Rate for ${fmtDow(date)}`,
      body: `<p class="muted" style="margin-top:0">${esc(e.name)} · normal event rate: <b>${eventRateText(e)}</b></p>
        <div class="form">
          <div class="field full"><label>Pay type for this day</label>${rateToggle('rateType', v.rateType)}</div>
          <div class="field full"><label>Rate (${db.settings.currency})</label><input name="rate" type="number" inputmode="decimal" step="0.5" min="0" value="${v.rate}" placeholder="e.g. 15" /><span class="hint">Applies to temp workers only — perm staff keep their own rate.</span></div>
          <div class="field full"><label style="display:flex;gap:8px;align-items:center;color:var(--text);font-weight:550">
            <input type="checkbox" name="apply" ${unpaid.length ? 'checked' : 'disabled'} /> Apply to the ${unpaid.length} unpaid temp shift(s) already booked on this day</label>
            ${paidN ? `<span class="hint">${paidN} paid shift(s) on this day won't change.</span>` : ''}</div>
          ${unpaid.length ? '<div class="full calc-box"><span id="drText">Day cost</span><b id="drPay"></b></div>' : ''}
        </div>`,
      foot: `${cur ? '<button class="btn left" data-clear>Use normal rate again</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" data-save>Save day rate</button>`,
      onMount: (m) => {
        const calc = () => {
          if (!unpaid.length) return;
          const f = formData(m.el);
          const before = sum(unpaid, shiftPay);
          const after = f.apply && +f.rate > 0 ? sum(unpaid, (s) => shiftPay({ ...s, rateType: f.rateType, rate: +f.rate })) : before;
          $('#drText', m.el).textContent = `Unpaid cost this day: ${money(before)} →`;
          $('#drPay', m.el).textContent = money(after);
        };
        m.el.addEventListener('input', calc); m.el.addEventListener('change', calc); calc();
        m.el.querySelector('[data-save]').addEventListener('click', () => {
          const f = formData(m.el);
          if (!(+f.rate > 0)) return invalid(m.el, 'rate', 'Enter the rate');
          e.dayRates[date] = { rateType: f.rateType, rate: +f.rate };
          if (f.apply) unpaid.forEach((s) => { s.rateType = f.rateType; s.rate = +f.rate; });
          save(); m.close(); render();
          toast(`${fmt(date)} set to ${rtText(f.rateType, +f.rate)}${f.apply && unpaid.length ? ` · ${unpaid.length} shift(s) updated` : ''}`, 'ok');
        });
        m.el.querySelector('[data-clear]')?.addEventListener('click', () => {
          const f = formData(m.el);
          delete e.dayRates[date];
          let n = 0;
          if (f.apply) {
            const wm = workerMap();
            unpaid.forEach((s) => { const r = rateFor(e, date, wm.get(s.workerId)); if (r.rate) { s.rateType = r.rateType; s.rate = r.rate; n++; } });
          }
          save(); m.close(); render(); toast(`${fmt(date)} back to normal rate${n ? ` · ${n} shift(s) updated` : ''}`, 'ok');
        });
      },
    });
  }

  // shared shift table
  function shiftTable(shifts, em, { showWorker = true, showEvent = true, showDate = true } = {}) {
    const wm = workerMap();
    return `<div class="table-wrap"><table><thead><tr>
      ${showDate ? '<th>Date</th>' : ''}${showWorker ? '<th>Worker</th>' : ''}${showEvent ? '<th>Event / task</th>' : ''}
      <th>Time</th><th class="hide-sm">Rate</th><th class="num">Pay</th><th></th></tr></thead><tbody>
      ${shifts.map((s) => { const w = wm.get(s.workerId); const clash = !s.paid && clashesFor(s).length; return `<tr>
        ${showDate ? `<td>${fmtDow(s.date)}</td>` : ''}
        ${showWorker ? `<td><b>${esc(w?.name || 'Removed worker')}</b><span class="sub">${esc(w?.phone || '')}</span></td>` : ''}
        ${showEvent ? `<td>${esc(shiftLabel(s, em))}</td>` : ''}
        <td class="t-time">${s.start}–${s.end}${s.breakMins ? `<span class="sub">${s.breakMins}m break · ${shiftHours(s)}h</span>` : `<span class="sub">${shiftHours(s)}h</span>`}${clash ? ' <span class="pill red">Clash</span>' : ''}</td>
        <td class="hide-sm">${rateText(s)}</td>
        <td class="num">${money(shiftPay(s))} ${s.paid ? '<span class="pill green">Paid</span>' : ''}</td>
        <td class="actions">${s.paid ? '' : `<button class="btn icon small" data-act="edit-shift" data-arg="${s.id}" title="Amend">✎</button><button class="btn icon small danger" data-act="del-shift" data-arg="${s.id}" title="Delete">✕</button>`}</td>
      </tr>`; }).join('')}
    </tbody></table></div>`;
  }

  /* Assign many workers to an event at once */
  function assignWorkers(eventId) {
    const e = db.events.find((x) => x.id === eventId); if (!e) return;
    const days = []; for (let d = e.startDate; d <= e.endDate && days.length < 62; d = addDays(d, 1)) days.push(d);
    const picked = new Set(); const pickedDays = new Set(days.length <= 7 ? days : [days[0]]);
    const sorted = [...db.workers].sort((a, b) => a.name.localeCompare(b.name));

    openModal({
      title: `Assign workers · ${esc(e.name)}`, wide: true,
      body: `<div class="form">
        <div class="field full"><label>Workers <span id="pickCount" class="pill orange">0 selected</span></label>
          <input class="search" id="pickSearch" placeholder="Search to filter…" />
          <div class="picker" id="picker"></div></div>
        <div class="field full"><label>Days <span class="hint">(tap to toggle)</span>
          <button class="btn small ghost" id="allDays" type="button">All days</button></label>
          <div class="chips" id="dayChips">${days.map((d) => `<span class="chip ${pickedDays.has(d) ? 'on' : ''}" data-d="${d}" title="${e.dayRates?.[d] ? 'Special rate ' + rtText(e.dayRates[d].rateType, e.dayRates[d].rate) : ''}">${fmtDow(d)}${e.dayRates?.[d] ? ' ⚡' : ''}</span>`).join('')}</div></div>
        <div class="field"><label>Start time</label><input name="start" type="time" value="09:00" /></div>
        <div class="field"><label>End time</label><input name="end" type="time" value="18:00" /></div>
        <div class="field"><label>Unpaid break (mins)</label><input name="breakMins" type="number" inputmode="numeric" min="0" step="5" value="0" /></div>
        <div class="field"><label>Pay</label>
          ${toggle('rateMode', 'event', [['event', `Event rate · ${eventRateText(e)}`], ['custom', 'Override rate']])}</div>
        <div class="field" id="rateField" style="display:none"><label>Override rate (${db.settings.currency}) ${e.rateMode === 'day' ? 'per day' : 'per hour'}</label>
          <input name="rate" type="number" inputmode="decimal" step="0.5" min="0" placeholder="Type amount, e.g. 15" /></div>
        <span class="hint full" style="margin-top:-6px">${Object.keys(e.dayRates || {}).length ? '⚡ days use their special rate. ' : ''}Perm staff keep their own rate unless you override.</span>
      </div>`,
      foot: `<span class="hint left" id="assignHint"></span><button class="btn" data-close>Cancel</button><button class="btn primary" data-save>Assign</button>`,
      onMount: (m) => {
        const fx = fxAssign(m, e, days, picked, pickedDays, () => draw()); // FEATURES: smart picker
        const picker = $('#picker', m.el); const hint = $('#assignHint', m.el);
        const draw = () => {
          const q = $('#pickSearch', m.el).value.toLowerCase();
          const list = fx.filter(sorted.filter((w) => !q || (w.name + ' ' + w.phone + ' ' + w.email).toLowerCase().includes(q)));
          const show = [...list.filter((w) => picked.has(w.id)), ...list.filter((w) => !picked.has(w.id))].slice(0, 150);
          picker.innerHTML = show.map((w) => `<label><input type="checkbox" data-w="${w.id}" ${picked.has(w.id) ? 'checked' : ''}/> ${esc(w.name)} ${isPerm(w) ? `<span class="pill orange">${PERM_LOGO(14)} Perm · ${rateText(w)}</span>` : ''}${fx.badge(w)}<small>${esc(w.phone)}</small></label>`).join('') || '<div class="empty">No match</div>';
          if (list.length > 150) picker.insertAdjacentHTML('beforeend', `<div class="hint" style="padding:8px 12px">Showing 150 of ${list.length} — search to narrow down</div>`);
          upd();
        };
        const upd = () => {
          $('#pickCount', m.el).textContent = `${picked.size} selected`;
          hint.textContent = `${picked.size * pickedDays.size} shift(s) will be created`;
        };
        $('#pickSearch', m.el).addEventListener('input', draw);
        picker.addEventListener('change', (ev) => { const id = ev.target.dataset.w; if (!id) return; ev.target.checked ? picked.add(id) : picked.delete(id); upd(); });
        $('#dayChips', m.el).addEventListener('click', (ev) => { const c = ev.target.closest('[data-d]'); if (!c) return; c.classList.toggle('on'); c.classList.contains('on') ? pickedDays.add(c.dataset.d) : pickedDays.delete(c.dataset.d); upd(); });
        $('#allDays', m.el).addEventListener('click', () => { days.forEach((d) => pickedDays.add(d)); $$('#dayChips .chip', m.el).forEach((c) => c.classList.add('on')); upd(); });
        m.el.querySelector('[name=rateMode]').addEventListener('change', (ev) => { $('#rateField', m.el).style.display = ev.target.value === 'event' ? 'none' : ''; });
        draw();
        m.el.querySelector('[data-save]').addEventListener('click', () => {
          const f = formData(m.el);
          if (!picked.size) return toast('Pick at least one worker', 'err');
          if (!pickedDays.size) return toast('Pick at least one day', 'err');
          if (!f.start || !f.end) return toast('Set start and end time', 'err');
          if (f.rateMode === 'custom' && !(+f.rate > 0)) return invalid(m.el, 'rate', 'Enter the override rate');
          const wm = workerMap(); let made = 0, dupes = 0, noRate = 0;
          picked.forEach((wid) => pickedDays.forEach((d) => {
            if (db.shifts.some((s) => s.workerId === wid && s.eventId === eventId && s.date === d)) { dupes++; return; }
            const w = wm.get(wid);
            const r = f.rateMode === 'custom' ? { rateType: e.rateMode || 'hour', rate: +f.rate } : rateFor(e, d, w);
            const rateType = r.rateType, rate = r.rate;
            if (!rate) noRate++;
            db.shifts.push({ id: uid('s'), workerId: wid, eventId, task: '', date: d, start: f.start, end: f.end, breakMins: +f.breakMins || 0, rateType, rate, notes: '', paid: false, paidAt: null, paymentId: null });
            made++;
          }));
          save(); m.close(); render();
          toast(`Created ${made} shift(s)${dupes ? ` · ${dupes} already existed` : ''}${noRate ? ` · ${noRate} have no rate — set the event rate` : ''}`, noRate ? 'err' : 'ok');
        });
      },
    });
  }

  /* =========================================================
     SHIFT (single) — add / amend
     ========================================================= */
  function editShift(id, preset = {}) {
    const s = id ? db.shifts.find((x) => x.id === id) : null;
    const wm = workerMap();
    const w0 = s ? wm.get(s.workerId) : (preset.workerId ? wm.get(preset.workerId) : null);
    const v = s || { date: preset.date || today(), start: '09:00', end: '18:00', breakMins: 0, eventId: preset.eventId || '', rateType: w0?.rateType || 'hour', rate: w0?.rate || '' };
    const sortedEvents = [...db.events].sort((a, b) => b.startDate.localeCompare(a.startDate));
    const label = (w) => `${w.name} · ${w.phone || w.email || w.id}`;
    openModal({
      title: s ? 'Amend shift' : 'Book a shift',
      body: `<div class="form">
        <div class="field full"><label>Worker *</label>
          <input name="worker" list="workerList" value="${w0 ? esc(label(w0)) : ''}" placeholder="Start typing a name…" autocomplete="off" />
          <datalist id="workerList">${db.workers.map((w) => `<option value="${esc(label(w))}"></option>`).join('')}</datalist></div>
        <div class="field full"><label>Event</label>
          <select name="eventId"><option value="">— Manual tasking (no event) —</option>${sortedEvents.map((e) => `<option value="${e.id}" ${e.id === v.eventId ? 'selected' : ''}>${esc(e.name)} (${range(e.startDate, e.endDate)})</option>`).join('')}</select></div>
        <div class="field full" id="taskField" style="${v.eventId ? 'display:none' : ''}"><label>Task description</label><input name="task" value="${esc(v.task)}" placeholder="e.g. Warehouse stock-take" /></div>
        <div class="field"><label>Date *</label><input name="date" type="date" value="${v.date}" /></div>
        <div class="field"><label>Unpaid break (mins)</label><input name="breakMins" type="number" inputmode="numeric" min="0" step="5" value="${v.breakMins || 0}" /></div>
        <div class="field"><label>Start *</label><input name="start" type="time" value="${v.start}" /></div>
        <div class="field"><label>End *</label><input name="end" type="time" value="${v.end}" /></div>
        <div class="field"><label>Pay type</label>${rateToggle('rateType', v.rateType === 'day' ? 'day' : 'hour')}</div>
        <div class="field"><label>Rate (${db.settings.currency}) * <span class="hint">type to override</span></label><input name="rate" type="number" inputmode="decimal" step="0.5" min="0" value="${v.rate}" /></div>
        <div class="field full"><label>Notes</label><input name="notes" value="${esc(v.notes)}" placeholder="Optional" /></div>
        <div class="full hint" id="rateSrc" style="display:flex;justify-content:space-between;gap:8px;align-items:center"></div>
        <div class="full calc-box"><span id="calcText">—</span><b id="calcPay">${db.settings.currency}0.00</b></div>
        <div class="full" id="clashBox"></div>
      </div>`,
      foot: `${s ? '<button class="btn danger left" data-del>Delete</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" data-save>${s ? 'Save changes' : 'Book shift'}</button>`,
      onMount: (m) => {
        const el = (n) => m.el.querySelector(`[name=${n}]`);
        const findWorker = () => { const val = el('worker').value.trim(); return db.workers.find((w) => label(w) === val) || db.workers.find((w) => w.name.toLowerCase() === val.toLowerCase()); };
        const calc = () => {
          const f = formData(m.el); const w = findWorker();
          const tmp = { id: s?.id, workerId: w?.id, date: f.date, start: f.start, end: f.end, breakMins: +f.breakMins || 0, rateType: f.rateType, rate: +f.rate || 0 };
          $('#calcText', m.el).textContent = f.rateType === 'day' ? `Fixed day rate · ${shiftHours(tmp)}h on site` : `${shiftHours(tmp)}h × ${money(tmp.rate)}/hr`;
          $('#calcPay', m.el).textContent = money(shiftPay(tmp));
          const c = w && f.date && f.start && f.end ? clashesFor(tmp) : [];
          const em = eventMap();
          $('#clashBox', m.el).innerHTML = c.length ? `<div class="warnbox">⚠ ${esc(w.name)} is already booked: ${c.map((x) => `${esc(shiftLabel(x, em))} ${x.start}–${x.end}`).join(', ')}</div>` : '';
        };
        // suggested rate: day override → event rate → worker default
        const suggest = () => rateFor(db.events.find((x) => x.id === el('eventId').value), el('date').value, findWorker());
        const showSrc = () => {
          const r = suggest();
          const same = r.rate && r.rateType === el('rateType').value && +r.rate === +el('rate').value;
          $('#rateSrc', m.el).innerHTML = r.rate
            ? `<span>Suggested: <b>${rtText(r.rateType, r.rate)}</b> (${SOURCE_TEXT[r.source]})</span>${same ? '<span class="pill green">Using it</span>' : '<button type="button" class="btn small" data-use-rate>Use this rate</button>'}`
            : `<span>${findWorker() ? 'No event rate for this — type the rate in.' : 'Pick a worker and event to fill the rate.'}</span>`;
        };
        const autofill = () => { if (s) return; const r = suggest(); if (r.rate) { setToggle(m.el, 'rateType', r.rateType); el('rate').value = r.rate; } };
        m.el.addEventListener('click', (ev) => { if (ev.target.closest('[data-use-rate]')) { const r = suggest(); setToggle(m.el, 'rateType', r.rateType); el('rate').value = r.rate; calc(); showSrc(); } });
        m.el.addEventListener('input', showSrc); m.el.addEventListener('change', showSrc);
        el('worker').addEventListener('change', () => { autofill(); calc(); showSrc(); });
        el('date').addEventListener('change', () => { autofill(); calc(); showSrc(); });
        el('eventId').addEventListener('change', (ev) => { $('#taskField', m.el).style.display = ev.target.value ? 'none' : ''; autofill(); calc(); showSrc(); });
        autofill(); showSrc();
        m.el.addEventListener('input', calc);
        calc();
        m.el.querySelector('[data-del]')?.addEventListener('click', async () => { m.close(); await deleteShift(s.id); });
        m.el.querySelector('[data-save]').addEventListener('click', () => {
          const f = formData(m.el); const w = findWorker();
          if (!w) return invalid(m.el, 'worker', f.worker ? 'No worker with that name — pick one from the list' : 'Pick a worker from the list');
          if (!f.date) return invalid(m.el, 'date', 'Pick a date');
          if (!f.start) return invalid(m.el, 'start', 'Set a start time');
          if (!f.end) return invalid(m.el, 'end', 'Set an end time');
          if (!(+f.rate > 0)) return invalid(m.el, 'rate', 'Enter a rate');
          const data = { workerId: w.id, eventId: f.eventId || null, task: f.eventId ? '' : f.task, date: f.date, start: f.start, end: f.end, breakMins: +f.breakMins || 0, rateType: f.rateType, rate: +f.rate, notes: f.notes };
          if (s) Object.assign(s, data);
          else db.shifts.push({ id: uid('s'), paid: false, paidAt: null, paymentId: null, ...data });
          save(); m.close(); render(); toast(s ? 'Shift amended' : 'Shift booked', 'ok');
        });
      },
    });
  }
  async function deleteShift(id) {
    const s = db.shifts.find((x) => x.id === id); if (!s) return;
    if (s.paid) return toast('Paid shifts can’t be deleted — revert the payment first', 'err');
    const w = workerMap().get(s.workerId);
    if (!(await confirmBox(`Delete ${esc(w?.name || 'this')}'s shift on ${fmtDow(s.date)} (${s.start}–${s.end})?`, { ok: 'Delete shift' }))) return;
    db.shifts = db.shifts.filter((x) => x.id !== id);
    save(); render(); toast('Shift deleted');
  }

  /* =========================================================
     CALENDAR
     ========================================================= */
  function viewCalendar() {
    if (state.calWorker && !db.workers.some((w) => w.id === state.calWorker)) state.calWorker = ''; // filtered worker was removed
    const [y, mo] = state.calMonth.split('-').map(Number);
    const first = `${y}-${pad(mo)}-01`;
    const start = mondayOf(first);
    const t = today(); const em = eventMap();
    const cells = []; for (let i = 0; i < 42; i++) cells.push(addDays(start, i));
    const lastCell = cells[41];
    const shifts = db.shifts.filter((s) => s.date >= start && s.date <= lastCell && (!state.calWorker || s.workerId === state.calWorker));
    const byDay = new Map(groupBy(shifts, (s) => s.date));
    const evs = db.events.filter((e) => e.endDate >= start && e.startDate <= lastCell);
    const title = parse(first).toLocaleDateString('en-SG', { month: 'long', year: 'numeric' });
    const selW = state.calWorker ? workerMap().get(state.calWorker) : null;

    return `
    <div class="page-head">
      <div><h1>Calendar</h1><p>Click any day to see the roster or book someone</p></div>
      <div class="head-actions"><button class="btn primary" data-act="new-shift">＋ Book shift</button></div>
    </div>
    <section class="card glass">
      <div class="cal-head">
        <h2>${title}</h2>
        <button class="btn small" data-act="cal-move" data-arg="-1">‹</button>
        <button class="btn small" data-act="cal-move" data-arg="0">Today</button>
        <button class="btn small" data-act="cal-move" data-arg="1">›</button>
        <span style="flex:1"></span>
        <input class="search" style="max-width:280px;min-width:180px;flex:0 1 280px" id="calWorker" list="calWorkerList" placeholder="Filter by worker…" value="${selW ? esc(selW.name) : ''}" />
        <datalist id="calWorkerList">${db.workers.map((w) => `<option value="${esc(w.name)}"></option>`).join('')}</datalist>
        ${selW ? '<button class="btn small" data-act="cal-clear">Clear</button>' : ''}
      </div>
      <div class="cal">
        ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div class="dow">${d}</div>`).join('')}
        ${cells.map((d) => {
          const dayEvs = evs.filter((e) => e.startDate <= d && e.endDate >= d);
          const ss = byDay.get(d) || [];
          const unpaid = ss.some((s) => !s.paid && s.date <= t);
          return `<div class="cell ${d.slice(0, 7) !== state.calMonth ? 'other' : ''} ${d === t ? 'today' : ''}" data-act="day" data-arg="${d}">
            <div class="num"><span>${parse(d).getDate()}</span>${ss.length ? `<span class="crew">👥${new Set(ss.map((s) => s.workerId)).size}${unpaid ? ' •' : ''}</span>` : ''}${fxCalFill(d, dayEvs)}</div>
            ${state.calWorker
              ? ss.map((s) => `<div class="wshift">${s.start} ${esc(shiftLabel(s, em))}</div>`).join('')
              : dayEvs.slice(0, 3).map((e) => `<div class="ev" style="background:${esc(e.color)}">${esc(e.name)}</div>`).join('') + (dayEvs.length > 3 ? `<div class="more">+${dayEvs.length - 3} more</div>` : '') +
                (ss.some((s) => !s.eventId) ? `<div class="wshift">${ss.filter((s) => !s.eventId).length} manual task(s)</div>` : '')}
          </div>`;
        }).join('')}
      </div>
      <p class="hint" style="margin-top:10px">👥 = workers on shift · • = has unpaid worked shifts</p>
      ${calAgenda()}
    </section>`;
  }

  /* Phones: compact "today" agenda under the month grid (hidden on wide screens via CSS) */
  function calAgenda() {
    const t = today(); const em = eventMap();
    const ss = db.shifts.filter((s) => s.date === t && (!state.calWorker || s.workerId === state.calWorker));
    const groups = groupBy(ss, (s) => shiftLabel(s, em));
    return `<div class="cal-agenda">
      <div class="day-head"><span>Today · ${fmtDow(t)}</span><span class="muted">${new Set(ss.map((s) => s.workerId)).size} on shift</span></div>
      ${groups.length ? `<div class="list">${groups.map(([lab, list]) => {
        const st = list.map((s) => s.start).sort()[0]; const en = list.map((s) => s.end).sort().pop();
        return `<button type="button" class="row-item" data-act="day" data-arg="${t}"><span class="grow"><span class="title">${esc(lab)}</span><span class="meta">${st}–${en} · ${new Set(list.map((s) => s.workerId)).size} crew · ${money(sum(list, shiftPay))}</span></span><span class="muted">›</span></button>`;
      }).join('')}</div>` : `<button type="button" class="row-item" data-act="day" data-arg="${t}"><span class="grow meta">No one booked today — tap to book</span><span class="muted">›</span></button>`}
    </div>`;
  }

  function showDay(d) {
    const em = eventMap();
    const evs = db.events.filter((e) => e.startDate <= d && e.endDate >= d);
    const ss = db.shifts.filter((s) => s.date === d).sort((a, b) => (shiftLabel(a, em) + a.start).localeCompare(shiftLabel(b, em) + b.start));
    openModal({
      title: fmtDow(d) + ' ' + parse(d).getFullYear(), wide: true,
      body: `
        ${evs.length ? `<div class="chips" style="margin-bottom:10px">${evs.map((e) => `<span class="chip" data-act="go" data-arg="event/${e.id}" data-close style="border-left:4px solid ${esc(e.color)}">🎪 ${esc(e.name)}</span>`).join('')}</div>` : ''}
        ${ss.length ? groupBy(ss, (s) => shiftLabel(s, em)).map(([lab, list]) => `<div class="day-head"><span>${esc(lab)}</span><span class="muted">${list.length} · ${money(sum(list, shiftPay))}</span></div>${shiftTable(list, em, { showEvent: false, showDate: false })}`).join('')
          : '<div class="empty"><div class="big">🗓️</div>No one booked on this day.</div>'}`,
      foot: `<button class="btn" data-close>Close</button>${ss.some((s) => s.eventId) ? `<button class="btn" data-act="fx-roster" data-arg="|${d}" data-close>📋 Copy roster</button>` : ''}${evs.length === 1 ? `<button class="btn" data-act="assign" data-arg="${evs[0].id}" data-close>Assign to ${esc(evs[0].name)}</button>` : ''}<button class="btn primary" data-act="new-shift-date" data-arg="${d}" data-close>＋ Book shift</button>`,
    });
  }

  /* =========================================================
     OUTSTANDING PAYMENTS (fortnightly)
     ========================================================= */
  function periodWorkerRows(p) {
    const wm = workerMap();
    return groupBy(p.worked, (s) => s.workerId).map(([wid, ss]) => ({ wid, w: wm.get(wid), shifts: ss.sort((a, b) => a.date.localeCompare(b.date)), hours: round2(sum(ss, shiftHours)), amount: round2(sum(ss, shiftPay)) }))
      .sort((a, b) => (a.w?.name || '').localeCompare(b.w?.name || ''));
  }

  function viewPayroll(arg) {
    const periods = outstandingPeriods();
    const t = today();
    if (!periods.length) {
      const cur = periodOf(t);
      return `<div class="page-head"><div><h1>Outstanding payments</h1><p>Pay periods run every 2 weeks</p></div></div>
        <section class="card glass empty"><div class="big">🎉</div><b>Everyone has been paid.</b><br>Current period: ${range(cur.start, cur.end)} · pay due ${fmt(cur.due, true)}</section>`;
    }
    let p = periods.find((x) => x.key === (arg || state.payPeriod));
    if (!p) p = periods.find((x) => periodStatus(x).level >= 1) || periods[0];
    if (state.payPeriod !== p.key) { state.payPeriod = p.key; state.paySel = new Set(); state.payOpen = new Set(); }
    const rows = periodWorkerRows(p);
    // drop selections for workers no longer in this period (shift moved / deleted) so counts + select-all stay right
    const rowIds = new Set(rows.map((r) => r.wid));
    state.paySel.forEach((wid) => { if (!rowIds.has(wid)) state.paySel.delete(wid); });
    const st = periodStatus(p);
    const em = eventMap();
    const selTotal = sum(rows.filter((r) => state.paySel.has(r.wid)), (r) => r.amount);
    const allOutstanding = sum(periods, (x) => sum(x.worked, shiftPay));

    return `
    <div class="page-head">
      <div><h1>Outstanding payments</h1><p>${money(allOutstanding)} owed across ${periods.length} fortnight${periods.length === 1 ? '' : 's'} · tick workers off once paid</p></div>
      <div class="head-actions"><button class="btn" data-act="export-period" data-arg="${p.key}">⬇ Excel (this period)</button></div>
    </div>

    <div class="period-tabs">${periods.map((x) => { const s2 = periodStatus(x); return `
      <button class="period-tab lvl-${s2.level} ${x.key === p.key ? 'on' : ''}" data-act="go" data-arg="payroll/${x.key}" ${x.key === p.key ? 'aria-current="true"' : ''}>
        <div class="pt-range">${range(x.start, x.end)}</div>
        <div class="pt-sub">${money(sum(x.worked, shiftPay))} · ${s2.text}</div>
      </button>`; }).join('')}</div>

    <section class="card glass">
      <div class="period-summary">
        <div>
          <h2 style="margin:0">${range(p.start, p.end)} <span class="pill ${st.cls}">${st.text}</span></h2>
          <div class="muted">Pay due ${fmt(p.due, true)} · ${rows.length} workers · ${p.worked.length} shifts worked${p.scheduled.length ? ` · ${p.scheduled.length} more shift(s) still to come this period (${money(sum(p.scheduled, shiftPay))})` : ''}</div>
        </div>
        <div class="right"><div class="muted" style="font-size:12px">PERIOD TOTAL</div><div style="font-size:26px;font-weight:750">${money(sum(rows, (r) => r.amount))}</div></div>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th style="width:36px"><input type="checkbox" data-act="pay-all" ${rows.length && state.paySel.size === rows.length ? 'checked' : ''} title="Select all" /></th>
          <th>Worker</th><th class="hide-sm">Contact</th><th class="num">Shifts</th><th class="num hide-sm">Hours</th><th class="num">Amount</th><th></th></tr></thead>
        <tbody>${rows.map((r) => `
          <tr>
            <td><input type="checkbox" data-act="pay-sel" data-arg="${r.wid}" ${state.paySel.has(r.wid) ? 'checked' : ''} /></td>
            <td><b>${esc(r.w?.name || 'Removed worker')}</b></td>
            <td class="hide-sm">${esc(r.w?.phone || '')}<span class="sub">${esc(r.w?.email || '')}</span></td>
            <td class="num">${r.shifts.length}</td>
            <td class="num hide-sm">${r.hours}</td>
            <td class="num"><b>${money(r.amount)}</b></td>
            <td class="actions"><button class="btn small ghost" data-act="pay-open" data-arg="${r.wid}">${state.payOpen.has(r.wid) ? 'Hide' : 'Details'}</button>
              <button class="btn small success" data-act="pay-one" data-arg="${r.wid}">✓ Paid</button></td>
          </tr>
          ${state.payOpen.has(r.wid) ? `<tr class="detail-row"><td></td><td colspan="6">${r.shifts.map((s) => `<div style="display:flex;justify-content:space-between;gap:10px;padding:3px 0"><span>${fmtDow(s.date)} · ${esc(shiftLabel(s, em))} · ${s.start}–${s.end} (${shiftHours(s)}h) · ${rateText(s)}</span><span><b>${money(shiftPay(s))}</b> <button class="btn icon small" data-act="edit-shift" data-arg="${s.id}" title="Amend">✎</button></span></div>`).join('')}</td></tr>` : ''}
        `).join('')}</tbody>
      </table></div>
      <div class="sticky-actions">
        <span class="muted">${state.paySel.size} selected · <b>${money(selTotal)}</b></span>
        <button class="btn primary" data-act="pay-selected" ${state.paySel.size ? '' : 'disabled'}>✓ Mark selected as paid</button>
      </div>
    </section>`;
  }

  function markPaid(workerIds) {
    const p = outstandingPeriods().find((x) => x.key === state.payPeriod); if (!p) return;
    const rows = periodWorkerRows(p).filter((r) => workerIds.includes(r.wid));
    if (!rows.length) return;
    const total = sum(rows, (r) => r.amount);
    openModal({
      title: `Record payment · ${rows.length === 1 ? esc(rows[0].w?.name || '') : rows.length + ' workers'}`,
      body: `<div class="form">
        <div class="full calc-box"><span>${rows.length} worker(s) · ${sum(rows, (r) => r.shifts.length)} shifts · ${range(p.start, p.end)}</span><b>${money(total)}</b></div>
        <div class="field"><label>Paid on</label><input name="paidAt" type="date" value="${today()}" /></div>
        <div class="field"><label>Method</label><select name="method">${METHODS.map((x) => `<option>${x}</option>`).join('')}</select></div>
        <div class="field full"><label>Reference (optional)</label><input name="ref" placeholder="Transaction ID, cheque no…" /></div>
        <p class="hint full">This moves them to the Paid Log, where you can look it up later or undo it.</p>
      </div>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" data-save>✓ Confirm paid</button>`,
      onMount: (m) => m.el.querySelector('[data-save]').addEventListener('click', () => {
        const f = formData(m.el); const em = eventMap();
        if (!f.paidAt) return toast('Pick the date it was paid', 'err');
        rows.forEach((r) => {
          const pid = uid('p');
          r.shifts.forEach((s) => { s.paid = true; s.paidAt = f.paidAt; s.paymentId = pid; });
          db.payments.push({ id: pid, workerId: r.wid, workerName: r.w?.name || 'Removed worker', workerPhone: r.w?.phone || '', periodStart: p.start, periodEnd: p.end, shiftIds: r.shifts.map((s) => s.id), lines: r.shifts.map((s) => lineOf(s, em)), amount: r.amount, paidAt: f.paidAt, method: f.method, ref: f.ref });
          state.paySel.delete(r.wid);
        });
        save(); m.close(); render(); toast(`Recorded ${rows.length} payment(s) · ${money(total)}`, 'ok');
      }),
    });
  }

  /* =========================================================
     PAID LOG (backlog)
     ========================================================= */
  function viewPaid() {
    const q = state.paidq.toLowerCase();
    const list = db.payments.filter((p) => !q || [p.workerName, p.method, p.ref, p.paidAt, ...(p.lines || []).map((l) => l.label)].join(' ').toLowerCase().includes(q))
      .sort((a, b) => b.paidAt.localeCompare(a.paidAt) || a.workerName.localeCompare(b.workerName));
    return `
    <div class="page-head">
      <div><h1>Paid log</h1><p>Every payment you've ticked off · ${money(sum(db.payments, (p) => p.amount))} paid in total</p></div>
      <div class="head-actions"><button class="btn" data-act="export-paid">⬇ Excel</button></div>
    </div>
    <section class="card glass">
      <div class="toolbar"><input class="search" id="paidSearch" placeholder="Search worker, event, method, reference or date (2026-12)…" value="${esc(state.paidq)}" /></div>
      ${list.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Paid on</th><th>Worker</th><th class="hide-sm">Period</th><th class="hide-sm">Method</th><th class="num">Shifts</th><th class="num">Amount</th></tr></thead>
        <tbody>${list.map((p) => `<tr class="clickable" data-act="payment" data-arg="${p.id}">
          <td>${fmt(p.paidAt, true)}</td><td><b>${esc(p.workerName)}</b></td><td class="hide-sm">${range(p.periodStart, p.periodEnd)}</td>
          <td class="hide-sm">${esc(p.method)}${p.ref ? `<span class="sub">${esc(p.ref)}</span>` : ''}</td><td class="num">${(p.lines || []).length}</td><td class="num"><b>${money(p.amount)}</b></td></tr>`).join('')}
        </tbody></table></div>` : `<div class="empty"><div class="big">🧾</div>${db.payments.length ? 'No payments match.' : 'No payments recorded yet.'}</div>`}
    </section>`;
  }

  function showPayment(id) {
    const p = db.payments.find((x) => x.id === id); if (!p) return;
    openModal({
      title: `Payment · ${esc(p.workerName)}`, wide: true,
      body: `<div class="minis" style="margin-top:0">
          <div><b>${money(p.amount)}</b><span>Amount</span></div>
          <div><b>${fmt(p.paidAt, true)}</b><span>Paid on</span></div>
          <div><b>${esc(p.method)}</b><span>Method</span></div>
          <div><b>${range(p.periodStart, p.periodEnd)}</b><span>Pay period</span></div>
          ${p.ref ? `<div><b>${esc(p.ref)}</b><span>Reference</span></div>` : ''}
        </div>
        <div class="table-wrap mt"><table><thead><tr><th>Date</th><th>Event / task</th><th>Time</th><th class="num">Hours</th><th class="hide-sm">Rate</th><th class="num">Amount</th></tr></thead><tbody>
        ${(p.lines || []).map((l) => `<tr><td>${fmtDow(l.date)}</td><td>${esc(l.label)}</td><td>${l.start}–${l.end}</td><td class="num">${l.hours}</td><td class="hide-sm">${l.rateType === 'day' ? money(l.rate) + '/day' : money(l.rate) + '/hr'}</td><td class="num">${money(l.amount)}</td></tr>`).join('')}
        </tbody></table></div>`,
      foot: `<button class="btn danger left" data-undo>↺ Undo — move back to outstanding</button><button class="btn" data-close>Close</button>`,
      onMount: (m) => m.el.querySelector('[data-undo]').addEventListener('click', async () => {
        m.close();
        const live = db.shifts.filter((s) => s.paymentId === id);
        const msg = `Undo this payment of ${money(p.amount)} to ${esc(p.workerName)}?` + (live.length < (p.lines || []).length ? `<br><span class="muted">${(p.lines || []).length - live.length} shift(s) no longer exist (event or worker deleted) and won't come back.</span>` : '');
        if (!(await confirmBox(msg, { ok: 'Undo payment' }))) return;
        live.forEach((s) => { s.paid = false; s.paidAt = null; s.paymentId = null; });
        db.payments = db.payments.filter((x) => x.id !== id);
        save(); render(); toast('Payment undone — shifts are outstanding again');
      }),
    });
  }

  /* =========================================================
     SETTINGS
     ========================================================= */
  function viewSettings() {
    const s = db.settings; const cur = periodOf(today());
    return `
    <div class="page-head"><div><h1>Settings</h1><p>Pay cycle, backups and data</p></div></div>
    <div class="grid two">
      <section class="card glass">
        <h2>Pay cycle</h2>
        <div class="form" id="setForm">
          <div class="field"><label>A pay period starts on</label><input name="periodAnchor" type="date" value="${s.periodAnchor}" /><span class="hint">Periods repeat every 14 days from this date</span></div>
          <div class="field"><label>Pay due (days after period ends)</label><input name="payDueDays" type="number" inputmode="numeric" min="0" value="${s.payDueDays}" /></div>
          <div class="field"><label>Currency symbol</label><input name="currency" value="${esc(s.currency)}" /></div>
          <div class="field"><label>Current period</label><div class="calc-box" style="font-size:13px"><span>${range(cur.start, cur.end)}</span><span>due ${fmt(cur.due)}</span></div></div>
          <div class="full"><button class="btn primary" data-act="save-settings">Save settings</button></div>
        </div>
      </section>
      <section class="card glass">
        <h2>Data</h2>
        <p class="muted" style="margin-top:0">Everything is saved in this browser only. Back up regularly, especially before clearing your browser.</p>
        <div class="head-actions">
          <button class="btn" data-act="export-all">⬇ Export all to Excel</button>
          <button class="btn" data-act="backup">💾 Backup (.json)</button>
          <button class="btn" data-act="restore">♻ Restore backup</button>
        </div>
        <div class="sp"></div>
        <h2>Testing</h2>
        <p class="muted" style="margin-top:0">${db.workers.length} workers · ${db.events.length} events · ${db.shifts.length} shifts · ${db.payments.length} payments</p>
        <div class="head-actions">
          <button class="btn" data-act="load-sample" ${window.NDM_SAMPLE ? '' : 'disabled'}>Load 300-person sample</button>
          <button class="btn danger" data-act="wipe">Erase all data</button>
        </div>
      </section>
    </div>`;
  }

  /* =========================================================
     EXCEL EXPORT
     ========================================================= */
  function exportBook(filename, sheets) {
    sheets = sheets.map((s) => ({ name: s.name.slice(0, 31), rows: s.rows.length ? s.rows : [{ Info: 'No data' }] }));
    if (window.XLSX) {
      const wb = XLSX.utils.book_new();
      sheets.forEach((s) => {
        const ws = XLSX.utils.json_to_sheet(s.rows);
        const keys = Object.keys(s.rows[0]);
        ws['!cols'] = keys.map((k) => ({ wch: Math.min(48, Math.max(k.length, ...s.rows.map((r) => String(r[k] ?? '').length)) + 2) }));
        XLSX.utils.book_append_sheet(wb, ws, s.name);
      });
      XLSX.writeFile(wb, filename + '.xlsx');
    } else {
      // offline fallback: Excel 2003 XML workbook (opens in Excel with multiple sheets)
      const x = (v) => String(v ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
      const cell = (v) => typeof v === 'number' ? `<Cell><Data ss:Type="Number">${v}</Data></Cell>` : `<Cell><Data ss:Type="String">${x(v)}</Data></Cell>`;
      const xml = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles><Style ss:ID="h"><Font ss:Bold="1"/></Style></Styles>
${sheets.map((s) => { const keys = Object.keys(s.rows[0]); return `<Worksheet ss:Name="${x(s.name)}"><Table>
<Row>${keys.map((k) => `<Cell ss:StyleID="h"><Data ss:Type="String">${x(k)}</Data></Cell>`).join('')}</Row>
${s.rows.map((r) => `<Row>${keys.map((k) => cell(r[k])).join('')}</Row>`).join('\n')}
</Table></Worksheet>`; }).join('\n')}
</Workbook>`;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([xml], { type: 'application/vnd.ms-excel' }));
      a.download = filename + '.xls'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
    toast('Excel file downloaded', 'ok');
  }
  const workerRows = (kind) => db.workers.filter((w) => !kind || w.type === kind).sort((a, b) => kind === 'perm' ? String(a.staffId).localeCompare(String(b.staffId)) : a.name.localeCompare(b.name)).map((w) => (kind === 'perm'
    ? { 'Staff ID': w.staffId || '', Name: w.name, Position: w.position || '', Employment: w.employment || '', 'Start date': w.joinDate || '', Email: w.email, Phone: w.phone, 'Default pay type': w.rateType === 'day' ? 'Per day' : 'Per hour', [`Default rate (${db.settings.currency})`]: +w.rate, 'Emergency contact': w.emergencyName || '', Relationship: w.emergencyRel || '', 'Emergency phone': w.emergencyPhone || '', Notes: w.notes || '' }
    : { Name: w.name, Type: isPerm(w) ? 'Perm' : 'Temp', Email: w.email, Phone: w.phone, Notes: w.notes || '' }));
  const shiftRows = (list) => { const wm = workerMap(), em = eventMap(); return list.slice().sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start)).map((s) => ({ Date: s.date, Worker: wm.get(s.workerId)?.name || 'Removed', Phone: wm.get(s.workerId)?.phone || '', 'Event / task': shiftLabel(s, em), Client: s.eventId ? (em.get(s.eventId)?.client || '') : '', Start: s.start, End: s.end, 'Break (min)': +s.breakMins || 0, Hours: shiftHours(s), 'Pay type': s.rateType === 'day' ? 'Per day' : 'Per hour', Rate: +s.rate, Amount: shiftPay(s), Status: s.paid ? 'Paid' : (s.date <= today() ? 'Outstanding' : 'Scheduled'), 'Paid on': s.paidAt || '' })); };
  const paymentRows = () => db.payments.slice().sort((a, b) => b.paidAt.localeCompare(a.paidAt)).map((p) => ({ 'Paid on': p.paidAt, Worker: p.workerName, 'Period start': p.periodStart, 'Period end': p.periodEnd, Shifts: (p.lines || []).length, Amount: p.amount, Method: p.method, Reference: p.ref || '' }));
  const paymentLineRows = () => db.payments.flatMap((p) => (p.lines || []).map((l) => ({ 'Paid on': p.paidAt, Worker: p.workerName, Date: l.date, 'Event / task': l.label, Start: l.start, End: l.end, Hours: l.hours, Rate: l.rate, 'Pay type': l.rateType === 'day' ? 'Per day' : 'Per hour', Amount: l.amount, Method: p.method, Reference: p.ref || '' })));
  const outstandingRows = () => outstandingPeriods().flatMap((p) => periodWorkerRows(p).map((r) => ({ 'Period start': p.start, 'Period end': p.end, 'Pay due': p.due, Worker: r.w?.name || 'Removed', Phone: r.w?.phone || '', Email: r.w?.email || '', Shifts: r.shifts.length, Hours: r.hours, Amount: r.amount, Paid: '' })));
  const eventRows = () => db.events.slice().sort((a, b) => a.startDate.localeCompare(b.startDate)).map((e) => { const ss = db.shifts.filter((s) => s.eventId === e.id); return { Event: e.name, Client: e.client || '', Location: e.location || '', Start: e.startDate, End: e.endDate, 'Event rate': eventRateText(e), 'Special day rates': Object.entries(e.dayRates || {}).map(([d, r]) => `${d}: ${rtText(r.rateType, r.rate)}`).join('; '), 'Crew needed / day': +e.crewNeeded || '', Crew: new Set(ss.map((s) => s.workerId)).size, Shifts: ss.length, 'Total cost': round2(sum(ss, shiftPay)), Unpaid: round2(sum(ss.filter((s) => !s.paid), shiftPay)) }; });
  const stamp = () => today().replace(/-/g, '');

  /* =========================================================
     EVENT WIRING
     ========================================================= */
  document.addEventListener('click', async (ev) => {
    if (ev.target.closest('[data-stop]')) { ev.stopPropagation(); return; }
    const rt = ev.target.closest('[data-rt]');
    if (rt) {
      const seg = rt.parentElement; const inp = seg.nextElementSibling;
      $$('[data-rt]', seg).forEach((b) => b.classList.toggle('on', b === rt));
      inp.value = rt.dataset.rt;
      inp.dispatchEvent(new Event('change', { bubbles: true })); inp.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    const el = ev.target.closest('[data-act]'); if (!el) return;
    const act = el.dataset.act, arg = el.dataset.arg;
    if (el.tagName === 'INPUT' && el.type === 'checkbox') return; // handled on change
    if (el.closest('.actions') && el.closest('tr.clickable') && el !== el.closest('tr.clickable')) ev.stopPropagation();
    switch (act) {
      case 'go': go(arg); break;
      case 'stat-events': state.evFilter = 'upcoming'; state.evq = ''; go('events'); break;
      case 'roster': showRoster(); break;
      case 'more': openModal({
        title: 'More',
        body: `<div class="list more-list">${[['staff', PERM_LOGO(26), 'Perm Staff'], ['paid', '🧾', 'Paid Log'], ['settings', '⚙️', 'Settings']].map(([h, ic, l]) => `<a class="row-item" href="#${h}" data-close><span class="more-ico">${ic}</span><span class="grow title">${l}</span><span class="muted">›</span></a>`).join('')}
          <button class="row-item" data-act="export-all" data-close><span class="more-ico">⬇</span><span class="grow title" style="text-align:left">Export all to Excel</span></button></div>
          <p class="hint" style="margin-top:12px">Prototype · data is saved on this device only.</p>`,
      }); break;
      case 'new-worker': editWorker(null, arg || 'temp'); break;
      case 'edit-worker': editWorker(arg); break;
      case 'del-worker': deleteWorker(arg); break;
      case 'worker': showWorker(arg); break;
      case 'wsort': state.wsort = arg; state.wpage = 0; render(); break;
      case 'wpage': state.wpage += +arg; render(); break;
      case 'wsearch-clear': state.wq = ''; state.wpage = 0; render(); $('#wSearch')?.focus(); break;
      case 'import-csv': $('#csvInput').click(); break;
      case 'new-event': editEvent(); break;
      case 'edit-event': editEvent(arg); break;
      case 'del-event': deleteEvent(arg); break;
      case 'evfilter': state.evFilter = arg; render(); break;
      case 'assign': assignWorkers(arg); break;
      case 'new-shift': editShift(null, { workerId: arg || '', eventId: route().view === 'event' ? route().arg : '' }); break;
      case 'new-shift-date': editShift(null, { date: arg }); break;
      case 'edit-shift': editShift(arg); break;
      case 'del-shift': deleteShift(arg); break;
      case 'day-rate': { const [eid, d] = arg.split('|'); editDayRate(eid, d); break; }
      case 'day': showDay(arg); break;
      case 'cal-move': {
        if (arg === '0') state.calMonth = today().slice(0, 7);
        else { const [y, m] = state.calMonth.split('-').map(Number); const d = new Date(y, m - 1 + +arg, 1); state.calMonth = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
        render(); break;
      }
      case 'cal-clear': state.calWorker = ''; render(); break;
      case 'pay-open': state.payOpen.has(arg) ? state.payOpen.delete(arg) : state.payOpen.add(arg); render(); break;
      case 'pay-one': markPaid([arg]); break;
      case 'pay-selected': markPaid([...state.paySel]); break;
      case 'payment': showPayment(arg); break;
      case 'save-settings': {
        const f = formData($('#setForm'));
        if (!f.periodAnchor) return toast('Pick a start date', 'err');
        db.settings = { ...db.settings, periodAnchor: f.periodAnchor, payDueDays: Math.max(0, +f.payDueDays || 0), currency: safeCurrency(f.currency) };
        save(); render(); toast('Settings saved', 'ok'); break;
      }
      case 'backup': {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(db, null, 1)], { type: 'application/json' }));
        a.download = `next-door-manpower-backup-${stamp()}.json`; a.click(); toast('Backup downloaded', 'ok'); break;
      }
      case 'restore': $('#jsonInput').click(); break;
      case 'load-sample':
        if (await confirmBox('Replace everything with the 300-person test dataset?', { ok: 'Load sample' })) { db = normalize(JSON.parse(JSON.stringify(window.NDM_SAMPLE))); save(); render(); toast('Sample data loaded', 'ok'); }
        break;
      case 'wipe':
        if (await confirmBox('Erase <b>all</b> workers, events, shifts and payments? Download a backup first if unsure.', { ok: 'Erase everything' })) { db = emptyDb(); save(); render(); toast('All data erased'); }
        break;
      case 'export-workers': exportBook(`NDM-${arg === 'perm' ? 'perm-staff' : 'temp-workers'}-${stamp()}`, [{ name: arg === 'perm' ? 'Perm staff' : 'Temp workers', rows: workerRows(arg) }]); break;
      case 'export-event': { const e = db.events.find((x) => x.id === arg); exportBook(`NDM-${e.name.replace(/[^\w]+/g, '-')}-${stamp()}`, [{ name: 'Shifts', rows: shiftRows(db.shifts.filter((s) => s.eventId === arg)) }]); break; }
      case 'export-period': {
        const p = outstandingPeriods().find((x) => x.key === arg); if (!p) break;
        exportBook(`NDM-outstanding-${p.start}-to-${p.end}`, [
          { name: 'Summary', rows: periodWorkerRows(p).map((r) => ({ Worker: r.w?.name || 'Removed', Phone: r.w?.phone || '', Email: r.w?.email || '', Shifts: r.shifts.length, Hours: r.hours, Amount: r.amount, Paid: '' })) },
          { name: 'Shift breakdown', rows: shiftRows(p.worked) },
        ]); break;
      }
      case 'export-paid': exportBook(`NDM-paid-log-${stamp()}`, [{ name: 'Payments', rows: paymentRows() }, { name: 'Payment lines', rows: paymentLineRows() }]); break;
      case 'export-all': exportBook(`NDM-all-data-${stamp()}`, [
        { name: 'Temp workers', rows: workerRows('temp') }, { name: 'Perm staff', rows: workerRows('perm') }, { name: 'Events', rows: eventRows() }, { name: 'Shifts', rows: shiftRows(db.shifts) },
        { name: 'Outstanding', rows: outstandingRows() }, { name: 'Paid log', rows: paymentRows() }, { name: 'Paid lines', rows: paymentLineRows() },
      ]); break;
      default: if (act.startsWith('fx-')) fxAct(act, arg); // FEATURES
    }
  });

  document.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t.dataset.act === 'pay-sel') { t.checked ? state.paySel.add(t.dataset.arg) : state.paySel.delete(t.dataset.arg); render(); }
    if (t.dataset.act === 'pay-all') {
      const p = outstandingPeriods().find((x) => x.key === state.payPeriod);
      state.paySel = t.checked && p ? new Set(periodWorkerRows(p).map((r) => r.wid)) : new Set(); render();
    }
    if (t.id === 'calWorker') { const w = db.workers.find((x) => x.name.toLowerCase() === t.value.trim().toLowerCase()); state.calWorker = w ? w.id : ''; if (t.value && !w) toast('No worker with that name', 'err'); render(); }
    if (t.id === 'csvInput' && t.files[0]) { t.files[0].text().then(importCSV); t.value = ''; }
    if (t.id === 'jsonInput' && t.files[0]) {
      t.files[0].text().then(async (txt) => {
        try { const d = JSON.parse(txt); if (!Array.isArray(d.workers)) throw 0;
          if (await confirmBox(`Restore backup with ${d.workers.length} workers and ${(d.events || []).length} events? This replaces current data.`, { ok: 'Restore', danger: false })) {
            const prev = db;
            try { db = normalize(d); render(); } catch (err) { db = prev; render(); throw err; } // don't save a backup the app can't show
            save(); render(); toast('Backup restored', 'ok'); }
        } catch (e) { toast('That file is not a valid backup', 'err'); }
      }); t.value = '';
    }
  });

  // live search boxes (keep focus + caret while re-rendering)
  document.addEventListener('input', (ev) => {
    const t = ev.target; const map = { wSearch: 'wq', evSearch: 'evq', paidSearch: 'paidq' };
    if (!map[t.id]) return;
    state[map[t.id]] = t.value; if (t.id === 'wSearch') state.wpage = 0;
    const pos = t.selectionStart; render();
    const n = $('#' + t.id); n.focus(); n.setSelectionRange(pos, pos);
  });

  // Touch: tapping anywhere in a card cell that only holds a checkbox toggles it (bigger tap target)
  document.addEventListener('click', (ev) => {
    const td = ev.target.closest && ev.target.closest('td'); if (!td || ev.target.matches('input, button, a, label')) return;
    const cbs = td.querySelectorAll('input[type=checkbox]'); if (cbs.length !== 1 || td.textContent.trim()) return;
    cbs[0].click();
  });


  // Enter / Space on a keyboard-reachable card, row, calendar day or chip acts like a click
  document.addEventListener('keydown', (ev) => {
    const t = ev.target;
    if ((ev.key === 'Enter' || ev.key === ' ') && t.getAttribute && t.getAttribute('role') === 'button' && !/^(BUTTON|A|INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) { ev.preventDefault(); t.click(); }
  });

  // Coming back from an event page to the events list keeps your place in the list
  const scrollMem = {};
  window.addEventListener('hashchange', (ev) => {
    const from = (ev.oldURL.split('#')[1] || '').split('/')[0], to = route().view;
    if (from) scrollMem[from] = window.scrollY;
    $('#modalRoot').innerHTML = ''; render();
    window.scrollTo({ top: from === 'event' && to === 'events' ? (scrollMem.events || 0) : 0 });
  });

  /* ===== FEATURES: faster assignment ===== */
  /* Crew targets, smart picker, saved teams, duplicate event, bulk day edit,
     WhatsApp/Telegram roster copy and quick-assign. Data: e.crewNeeded, e.crewByDay, db.teams. */
  let fxPending = null; // preset for the next assignWorkers() call
  const fxShowDow = (s) => parse(s).toLocaleDateString('en-SG', { weekday: 'short', day: 'numeric' });
  const fxNeeded = (e, d) => { const o = e.crewByDay && e.crewByDay[d]; return o != null && o !== '' ? +o || 0 : +e.crewNeeded || 0; };
  const fxFilled = (e, d, list = db.shifts) => new Set(list.filter((s) => s.eventId === e.id && s.date === d).map((s) => s.workerId)).size;
  const fxFillPill = (e, d, list) => { const n = fxNeeded(e, d); if (!n) return ''; const f = fxFilled(e, d, list); return `<span class="pill ${f >= n ? 'green' : f ? 'yellow' : 'red'} fx-fill" title="Crew filled / needed">👥 ${f}/${n}</span>`; };
  function fxCommonTimes(eid) {
    const ss = db.shifts.filter((s) => s.eventId === eid); if (!ss.length) return null;
    const c = new Map(); ss.forEach((s) => { const k = `${s.start}|${s.end}|${+s.breakMins || 0}`; c.set(k, (c.get(k) || 0) + 1); });
    const [start, end, br] = [...c.entries()].sort((a, b) => b[1] - a[1])[0][0].split('|');
    return { start, end, breakMins: +br };
  }
  function fxCopy(text, okMsg = 'Copied — paste it into WhatsApp or Telegram') {
    const fallback = () => {
      const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
      document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
      let ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove(); toast(ok ? okMsg : 'Could not copy — select the text and copy it by hand', ok ? 'ok' : 'err');
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(() => toast(okMsg, 'ok'), fallback);
    else fallback();
  }

  /* ---------- dashboard alert + calendar badge ---------- */
  function fxAlerts() {
    const t = today(); const out = [];
    db.events.forEach((e) => {
      if (e.endDate < t || e.startDate > addDays(t, 7)) return;
      const short = eventDays(e).filter((d) => d >= t && d <= addDays(t, 7)).map((d) => ({ d, n: fxNeeded(e, d), f: fxFilled(e, d) })).filter((x) => x.n && x.f < x.n);
      if (!short.length) return;
      const gap = sum(short, (x) => x.n - x.f);
      out.push({ lvl: diffDays(t, short[0].d) <= 2 ? 'danger' : 'warn', ico: '🧩', title: `${e.name} is short ${gap} crew over ${daysWord(short.length)}`,
        text: short.slice(0, 4).map((x) => `${fxShowDow(x.d)} ${x.f}/${x.n}`).join(' · ') + (short.length > 4 ? ` · +${short.length - 4} more` : ''),
        btn: [['Fill crew', 'fx-assign-day', `${e.id}|${short[0].d}`], ['Open', 'go', 'event/' + e.id]] });
    });
    return out;
  }
  function fxCalFill(d, dayEvs) {
    if (state.calWorker) return '';
    let n = 0, f = 0; dayEvs.forEach((e) => { const k = fxNeeded(e, d); if (k) { n += k; f += fxFilled(e, d); } });
    return n ? `<span class="fx-calfill ${f >= n ? 'ok' : 'short'}" title="Crew filled / needed">${f}/${n}</span>` : '';
  }

  /* ---------- event page hooks ---------- */
  const fxEventActions = (e) => `<button class="btn" data-act="fx-roster" data-arg="${e.id}|">📋 Copy roster</button><button class="btn" data-act="fx-dup" data-arg="${e.id}">⧉ Duplicate</button>`;
  const fxDayTools = (e, d) => `${fxFillPill(e, d)} <button class="btn small" data-act="fx-day" data-arg="${e.id}|${d}" title="Day actions: copy roster, bulk edit, copy crew">⋯ Day</button>`;
  function fxStaffingCard(e, shifts) {
    const t = today(); const days = eventDays(e);
    const rows = days.map((d) => {
      const n = fxNeeded(e, d), f = fxFilled(e, d, shifts);
      const pct = n ? Math.min(100, Math.round(f / n * 100)) : 0;
      return `<div class="row-item fx-staff-row ${d < t ? 'fx-past' : ''}">
        <div class="grow"><div class="title" style="font-weight:560">${fmtDow(d)}</div>
          ${n ? `<div class="fx-bar"><i class="${f >= n ? 'ok' : f ? 'mid' : 'low'}" style="width:${pct}%"></i></div>` : `<div class="meta">${f} crew</div>`}</div>
        ${n ? `<b class="fx-count ${f >= n ? 'ok' : 'short'}">${f}/${n}</b>` : ''}
        <button class="btn small icon" data-act="fx-assign-day" data-arg="${e.id}|${d}" title="Add crew to this day">＋</button>
        <button class="btn small icon" data-act="fx-day" data-arg="${e.id}|${d}" title="Day actions">⋯</button></div>`;
    }).join('');
    const need = sum(days, (d) => fxNeeded(e, d)); const fill = sum(days, (d) => Math.min(fxNeeded(e, d), fxFilled(e, d, shifts)));
    return `<section class="card glass fx-staffing">
      <h2>Staffing <span class="count">${need ? `${fill}/${need} filled` : 'no target set'}</span></h2>
      <div class="calc-box" style="margin-bottom:8px"><span>Crew needed</span><span><b style="font-size:16px">${+e.crewNeeded ? `${e.crewNeeded} / day` : '—'}</b>${Object.keys(e.crewByDay || {}).length ? ` <span class="pill orange">${Object.keys(e.crewByDay).length} custom day(s)</span>` : ''} <button class="btn small" data-act="fx-need" data-arg="${e.id}">${+e.crewNeeded || Object.keys(e.crewByDay || {}).length ? 'Change' : 'Set'}</button></span></div>
      <div class="list fx-staff-list">${rows}</div></section>`;
  }

  /* ---------- crew needed editor ---------- */
  function fxCrewNeeded(eid) {
    const e = db.events.find((x) => x.id === eid); if (!e) return;
    const days = eventDays(e);
    openModal({
      title: `Crew needed · ${esc(e.name)}`,
      body: `<div class="form">
        <div class="field full"><label>Crew needed every day</label><input name="fxAll" type="number" min="0" step="1" value="${+e.crewNeeded || ''}" placeholder="e.g. 12" /><span class="hint">Shows "filled 8/12" on the event, calendar and dashboard. Leave a day below blank to use this number.</span></div>
        <div class="field full"><label>Different number on some days <span class="hint">(optional)</span></label>
          <div class="fx-need-grid">${days.map((d) => `<label><span>${fmtDow(d)}</span><input type="number" min="0" step="1" data-fxd="${d}" value="${e.crewByDay?.[d] ?? ''}" placeholder="${+e.crewNeeded || '—'}" /></label>`).join('')}</div></div>
      </div>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" data-save>Save</button>`,
      onMount: (m) => {
        const all = m.el.querySelector('[name=fxAll]');
        all.addEventListener('input', () => $$('[data-fxd]', m.el).forEach((i) => { i.placeholder = all.value || '—'; }));
        m.el.querySelector('[data-save]').addEventListener('click', () => {
          e.crewNeeded = Math.max(0, Math.round(+all.value || 0));
          e.crewByDay = {};
          $$('[data-fxd]', m.el).forEach((i) => { if (i.value !== '' && +i.value !== e.crewNeeded) e.crewByDay[i.dataset.fxd] = Math.max(0, Math.round(+i.value || 0)); });
          save(); m.close(); render(); toast('Crew targets saved', 'ok');
        });
      },
    });
  }

  /* ---------- smart picker (hooked into assignWorkers) ---------- */
  function fxAssign(m, e, days, picked, pickedDays, redraw) {
    const pre = fxPending; fxPending = null;
    const em = eventMap(); const t = today(); const ck = (e.client || '').trim().toLowerCase();
    const byW = new Map(groupBy(db.shifts, (s) => s.workerId));
    const info = new Map();
    db.workers.forEach((w) => {
      const ss = byW.get(w.id) || [];
      const past = ss.filter((s) => s.date <= t);
      info.set(w.id, { last: past.reduce((a, s) => (s.date > a ? s.date : a), ''), client: ck ? ss.filter((s) => s.eventId && s.eventId !== e.id && (em.get(s.eventId)?.client || '').trim().toLowerCase() === ck).length : 0 });
    });
    const st = { show: 'all', type: 'all', sort: 'best' };
    const el = (n) => m.el.querySelector(`[name=${n}]`);
    // default call time: preset → this event's most common times
    const times = pre?.start ? pre : fxCommonTimes(e.id);
    if (times) { el('start').value = times.start; el('end').value = times.end; el('breakMins').value = times.breakMins || 0; }
    if (pre) {
      (pre.workerIds || []).forEach((id) => picked.add(id));
      if (pre.days && pre.days.length) { pickedDays.clear(); pre.days.filter((d) => days.includes(d)).forEach((d) => pickedDays.add(d)); }
      $$('#dayChips .chip', m.el).forEach((c) => c.classList.toggle('on', pickedDays.has(c.dataset.d)));
    }
    // filled/needed on each day chip
    $$('#dayChips .chip', m.el).forEach((c) => { const n = fxNeeded(e, c.dataset.d); if (n) c.insertAdjacentHTML('beforeend', ` <small class="fx-chipfill">${fxFilled(e, c.dataset.d)}/${n}</small>`); });

    const status = (wid) => {
      const start = el('start').value, end = el('end').value; const r = { busy: [], on: 0 };
      if (!start || !end) return r;
      pickedDays.forEach((d) => {
        const mine = (byW.get(wid) || []).filter((s) => s.date === d);
        if (mine.some((s) => s.eventId === e.id)) { r.on++; return; }
        const c = clashesFor({ id: null, workerId: wid, date: d, start, end }, mine);
        if (c.length) r.busy.push({ d, s: c[0] });
      });
      return r;
    };
    const period = () => periodOf([...pickedDays].sort()[0] || days[0]);
    const periodCount = (wid, p) => (byW.get(wid) || []).filter((s) => s.date >= p.start && s.date <= p.end).length;

    const teamChips = () => (db.teams || []).map((tm) => `<span class="chip fx-team" data-fx-team="${tm.id}" title="Add ${tm.workerIds.length} people">👥 ${esc(tm.name)} <small>${tm.workerIds.length}</small><b class="fx-x" data-fx-del="${tm.id}" title="Delete team">×</b></span>`).join('');
    const sourceOpts = () => {
      const dayOpts = groupBy(db.shifts.filter((s) => s.eventId === e.id), (s) => s.date).sort((a, b) => a[0].localeCompare(b[0]))
        .map(([d, ss]) => `<option value="day|${d}">Same crew as ${fmtDow(d)} (${new Set(ss.map((s) => s.workerId)).size})</option>`).join('');
      const evOpts = db.events.filter((x) => x.id !== e.id).sort((a, b) => b.startDate.localeCompare(a.startDate)).map((x) => {
        const n = new Set(db.shifts.filter((s) => s.eventId === x.id).map((s) => s.workerId)).size;
        return n ? `<option value="ev|${x.id}">${esc(x.name)} · ${fmt(x.startDate)} (${n})</option>` : '';
      }).join('');
      return `<option value="">Copy crew from…</option>${dayOpts ? `<optgroup label="This event">${dayOpts}</optgroup>` : ''}${evOpts ? `<optgroup label="Other events">${evOpts}</optgroup>` : ''}`;
    };
    $('#pickSearch', m.el).insertAdjacentHTML('afterend', `
      <div class="fx-pickbar">
        <div class="seg" data-fxseg="show">${[['all', 'All'], ['free', 'Free'], ['client', 'Client regulars'], ['recent', 'Worked recently']].map(([k, l]) => `<button type="button" class="${k === 'all' ? 'on' : ''}" data-fxv="${k}">${l}</button>`).join('')}</div>
        <div class="seg" data-fxseg="type">${[['all', 'Everyone'], ['temp', 'Temp'], ['perm', 'Perm']].map(([k, l]) => `<button type="button" class="${k === 'all' ? 'on' : ''}" data-fxv="${k}">${l}</button>`).join('')}</div>
        <select class="fx-sort" id="fxSort" aria-label="Sort"><option value="best">Sort: best fit</option><option value="name">Sort: A–Z</option><option value="fewest">Sort: fewest shifts this fortnight</option><option value="recent">Sort: worked most recently</option><option value="client">Sort: most shifts for this client</option></select>
      </div>
      <div class="fx-pickacts">
        <button type="button" class="btn small" id="fxAll">✓ Select all shown</button>
        <button type="button" class="btn small ghost" id="fxNone">Clear</button>
        <select class="fx-sort" id="fxFrom">${sourceOpts()}</select>
        <button type="button" class="btn small" id="fxSaveTeam">＋ Save as team</button>
      </div>
      <div class="chips fx-teams" id="fxTeams">${teamChips()}</div>
      <div class="hint fx-warn" id="fxWarn"></div>`);
    let shown = [];
    const warn = () => {
      let busy = 0; picked.forEach((id) => { if (status(id).busy.length) busy++; });
      $('#fxWarn', m.el).innerHTML = busy ? `<span class="pill red">⚠ ${busy} selected ${busy === 1 ? 'is' : 'are'} already booked elsewhere on a picked day</span>` : '';
    };
    const later = () => setTimeout(() => { redraw(); }, 0);
    m.el.addEventListener('click', (ev) => {
      const seg = ev.target.closest('[data-fxseg] [data-fxv]');
      if (seg) { const box = seg.parentElement; $$('[data-fxv]', box).forEach((b) => b.classList.toggle('on', b === seg)); st[box.dataset.fxseg] = seg.dataset.fxv; redraw(); return; }
      const del = ev.target.closest('[data-fx-del]');
      if (del) { ev.stopPropagation(); const tm = db.teams.find((x) => x.id === del.dataset.fxDel); confirmBox(`Delete the saved team <b>${esc(tm?.name)}</b>? Nobody is removed from shifts.`, { ok: 'Delete team' }).then((ok) => { if (!ok) return; db.teams = db.teams.filter((x) => x !== tm); save(); $('#fxTeams', m.el).innerHTML = teamChips(); }); return; }
      const team = ev.target.closest('[data-fx-team]');
      if (team) { const tm = db.teams.find((x) => x.id === team.dataset.fxTeam); const ids = (tm?.workerIds || []).filter((id) => info.has(id)); ids.forEach((id) => picked.add(id)); redraw(); toast(`Added ${ids.length} from ${tm.name}`, 'ok'); return; }
      if (ev.target.closest('#dayChips [data-d], #allDays')) later();
    });
    $('#fxSort', m.el).addEventListener('change', (ev) => { st.sort = ev.target.value; redraw(); });
    $('#fxFrom', m.el).addEventListener('change', (ev) => {
      const [kind, v] = ev.target.value.split('|'); if (!kind) return;
      const ids = new Set(db.shifts.filter((s) => (kind === 'day' ? s.eventId === e.id && s.date === v : s.eventId === v)).map((s) => s.workerId).filter((id) => info.has(id)));
      ids.forEach((id) => picked.add(id)); ev.target.value = ''; redraw(); toast(`Added ${ids.size} people`, 'ok');
    });
    $('#fxAll', m.el).addEventListener('click', () => { shown.forEach((w) => picked.add(w.id)); redraw(); });
    $('#fxNone', m.el).addEventListener('click', () => { picked.clear(); redraw(); });
    $('#fxSaveTeam', m.el).addEventListener('click', () => {
      if (!picked.size) return toast('Select some people first', 'err');
      openModal({
        title: 'Save as team',
        body: `<div class="form"><div class="field full"><label>Team name</label><input name="fxTeamName" placeholder="e.g. ${esc((e.client || e.name).split(' ')[0])} core ${picked.size}" value="" /><span class="hint">${picked.size} people · load them in one tap next time.</span></div></div>`,
        foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" data-save>Save team</button>`,
        onMount: (m2) => {
          const go2 = () => {
            const name = m2.el.querySelector('[name=fxTeamName]').value.trim() || m2.el.querySelector('[name=fxTeamName]').placeholder.replace(/^e\.g\. /, '');
            const ex = db.teams.find((x) => x.name.toLowerCase() === name.toLowerCase());
            if (ex) ex.workerIds = [...picked]; else db.teams.push({ id: uid('t'), name, workerIds: [...picked], createdAt: today() });
            save(); m2.close(); $('#fxTeams', m.el).innerHTML = teamChips(); toast(`${ex ? 'Updated' : 'Saved'} team “${name}”`, 'ok');
          };
          m2.el.querySelector('[data-save]').addEventListener('click', go2);
          m2.el.querySelector('[name=fxTeamName]').addEventListener('keydown', (k) => { if (k.key === 'Enter') go2(); });
        },
      });
    });
    ['start', 'end'].forEach((n) => el(n).addEventListener('change', later));
    $('#picker', m.el).addEventListener('change', () => setTimeout(warn, 0));

    return {
      filter(list) {
        const p = period(); const cache = new Map(); const S = (id) => { if (!cache.has(id)) cache.set(id, status(id)); return cache.get(id); };
        let out = list.filter((w) => {
          if (st.type !== 'all' && w.type !== st.type) return false;
          if (st.show === 'free') { const s = S(w.id); return !s.busy.length && s.on < pickedDays.size; }
          if (st.show === 'client') return info.get(w.id)?.client > 0;
          if (st.show === 'recent') { const l = info.get(w.id)?.last; return l && diffDays(l, t) <= 30; }
          return true;
        });
        const nm = (a, b) => a.name.localeCompare(b.name);
        const by = {
          name: nm,
          fewest: (a, b) => periodCount(a.id, p) - periodCount(b.id, p) || nm(a, b),
          recent: (a, b) => (info.get(b.id)?.last || '').localeCompare(info.get(a.id)?.last || '') || nm(a, b),
          client: (a, b) => (info.get(b.id)?.client || 0) - (info.get(a.id)?.client || 0) || nm(a, b),
          best: (a, b) => { const sa = S(a.id), sb = S(b.id); const ra = sa.busy.length ? 2 : sa.on && sa.on >= pickedDays.size ? 1 : 0, rb = sb.busy.length ? 2 : sb.on && sb.on >= pickedDays.size ? 1 : 0;
            return ra - rb || (info.get(b.id)?.client || 0) - (info.get(a.id)?.client || 0) || (info.get(b.id)?.last || '').localeCompare(info.get(a.id)?.last || '') || nm(a, b); },
        };
        out = out.slice().sort(by[st.sort] || nm);
        shown = out.slice(0, 150);
        setTimeout(warn, 0);
        this._S = S;
        return out;
      },
      badge(w) {
        if (!pickedDays.size) return '';
        const s = (this._S || status)(w.id); const i = info.get(w.id) || {};
        const star = i.client ? `<span class="pill orange fx-mini" title="${i.client} shift(s) for ${esc(e.client)} before">★ ${i.client}</span>` : '';
        if (s.busy.length) return `${star}<span class="pill red fx-busy" title="${esc(s.busy.map((b) => `${fmtDow(b.d)}: ${shiftLabel(b.s, em)} ${b.s.start}–${b.s.end}`).join('\n'))}">Busy ${s.busy.slice(0, 2).map((b) => fxShowDow(b.d)).join(', ')}${s.busy.length > 2 ? '…' : ''}</span>`;
        if (s.on && s.on >= pickedDays.size) return `${star}<span class="pill grey fx-on">Already on</span>`;
        return `${star}<span class="pill green fx-free">${s.on ? `Free ${pickedDays.size - s.on}/${pickedDays.size}` : 'Free'}</span>`;
      },
    };
  }
  function fxAssignPreset(eid, preset) { fxPending = preset; assignWorkers(eid); }

  /* ---------- day action sheet ---------- */
  function fxDayMenu(eid, d) {
    const e = db.events.find((x) => x.id === eid); if (!e) return;
    const n = fxFilled(e, d), need = fxNeeded(e, d);
    const item = (act, arg, ico, l, sub) => `<button class="row-item" data-act="${act}" data-arg="${esc(arg)}" data-close><span class="more-ico">${ico}</span><span class="grow" style="text-align:left"><span class="title">${l}</span>${sub ? `<span class="meta" style="display:block">${sub}</span>` : ''}</span><span class="muted">›</span></button>`;
    openModal({
      title: `${fmtDow(d)} · ${esc(e.name)}`,
      body: `<p class="muted" style="margin:0 0 6px">${n} crew${need ? ` of ${need} needed` : ''}</p><div class="list more-list">
        ${item('fx-roster', `${eid}|${d}`, '📋', 'Copy roster for WhatsApp / Telegram', 'Event, venue, call time, names + times')}
        ${item('fx-phones', `${eid}|${d}`, '☎️', 'Copy phone numbers', `${n} people on this day`)}
        ${item('fx-assign-day', `${eid}|${d}`, '＋', 'Add crew to this day', need && n < need ? `${need - n} more needed` : 'Opens the smart picker')}
        ${item('fx-bulk', `${eid}|${d}`, '✎', 'Bulk edit / copy to other days', 'Change times, rate or delete several shifts; repeat this crew on other days')}
        ${item('fx-need', eid, '🧩', 'Set crew needed', need ? `Now ${need}` : 'Not set')}
        ${item('day-rate', `${eid}|${d}`, '💲', 'Special rate for this day', e.dayRates?.[d] ? rtText(e.dayRates[d].rateType, e.dayRates[d].rate) : eventRateText(e))}
      </div>`,
    });
  }

  /* ---------- bulk edit / copy a day's shifts ---------- */
  function fxBulkDay(eid, d) {
    const e = db.events.find((x) => x.id === eid); if (!e) return;
    const wm = workerMap();
    const ss = db.shifts.filter((s) => s.eventId === eid && s.date === d).sort((a, b) => (a.start + (wm.get(a.workerId)?.name || '')).localeCompare(b.start + (wm.get(b.workerId)?.name || '')));
    if (!ss.length) { toast('No shifts on this day yet — add crew first', 'err'); return fxAssignPreset(eid, { days: [d] }); }
    const others = eventDays(e).filter((x) => x !== d);
    const sel = new Set(ss.filter((s) => !s.paid).map((s) => s.id)); const copyDays = new Set();
    openModal({
      title: `Bulk edit · ${fmtDow(d)}`, wide: true,
      body: `<div class="form">
        <div class="field full"><label>Shifts <span class="pill orange" id="fxBCount"></span> <button type="button" class="btn small ghost" id="fxBAll">All</button><button type="button" class="btn small ghost" id="fxBNone">None</button></label>
          <div class="picker" id="fxBList">${ss.map((s) => `<label class="${s.paid ? 'fx-paid' : ''}"><input type="checkbox" data-s="${s.id}" ${sel.has(s.id) ? 'checked' : ''} ${s.paid ? 'disabled' : ''}/> ${esc(wm.get(s.workerId)?.name || 'Removed worker')} ${s.paid ? '<span class="pill green">Paid</span>' : ''}<small>${s.start}–${s.end}${s.breakMins ? ` · ${s.breakMins}m` : ''} · ${rateText(s)}</small></label>`).join('')}</div></div>
        <div class="field full"><span class="hint">Leave a box blank to keep each shift's own value.</span></div>
        <div class="field"><label>New start</label><input name="bStart" type="time" /></div>
        <div class="field"><label>New end</label><input name="bEnd" type="time" /></div>
        <div class="field"><label>New break (mins)</label><input name="bBreak" type="number" min="0" step="5" placeholder="keep" /></div>
        <div class="field"><label>Rate</label>${toggle('bRateMode', 'keep', [['keep', 'Keep'], ['reset', 'Event/day rate'], ['custom', 'Override']])}</div>
        <div class="field" id="fxBRate" style="display:none"><label>Override rate (${db.settings.currency}) ${e.rateMode === 'day' ? 'per day' : 'per hour'}</label><input name="bRate" type="number" step="0.5" min="0" placeholder="e.g. 15" /></div>
        ${others.length ? `<div class="field full"><label>Also copy the selected shifts to <span class="hint">(same crew, with the times above)</span> <button type="button" class="btn small ghost" id="fxBRest">All other days</button></label>
          <div class="chips" id="fxBDays">${others.map((x) => `<span class="chip" data-bd="${x}">${fmtDow(x)}${fxNeeded(e, x) ? ` <small class="fx-chipfill">${fxFilled(e, x)}/${fxNeeded(e, x)}</small>` : ''}</span>`).join('')}</div></div>` : ''}
      </div>`,
      foot: `<button class="btn danger left" data-fx-bdel>Delete selected</button><button class="btn" data-close>Cancel</button><button class="btn primary" data-save>Apply</button>`,
      onMount: (m) => {
        const cnt = () => { $('#fxBCount', m.el).textContent = `${sel.size} selected`; m.el.querySelector('[data-save]').textContent = copyDays.size ? `Apply + copy to ${daysWord(copyDays.size)}` : 'Apply'; };
        const sync = () => $$('[data-s]', m.el).forEach((c) => { c.checked = sel.has(c.dataset.s); });
        $('#fxBList', m.el).addEventListener('change', (ev) => { const id = ev.target.dataset.s; if (!id) return; ev.target.checked ? sel.add(id) : sel.delete(id); cnt(); });
        $('#fxBAll', m.el).addEventListener('click', () => { ss.forEach((s) => !s.paid && sel.add(s.id)); sync(); cnt(); });
        $('#fxBNone', m.el).addEventListener('click', () => { sel.clear(); sync(); cnt(); });
        $('#fxBDays', m.el)?.addEventListener('click', (ev) => { const c = ev.target.closest('[data-bd]'); if (!c) return; c.classList.toggle('on'); c.classList.contains('on') ? copyDays.add(c.dataset.bd) : copyDays.delete(c.dataset.bd); cnt(); });
        $('#fxBRest', m.el)?.addEventListener('click', () => { others.forEach((x) => copyDays.add(x)); $$('[data-bd]', m.el).forEach((c) => c.classList.add('on')); cnt(); });
        m.el.querySelector('[name=bRateMode]').addEventListener('change', (ev) => { $('#fxBRate', m.el).style.display = ev.target.value === 'custom' ? '' : 'none'; });
        cnt();
        m.el.querySelector('[data-fx-bdel]').addEventListener('click', async () => {
          if (!sel.size) return toast('Select shifts first', 'err');
          if (!(await confirmBox(`Delete ${sel.size} shift(s) on ${fmtDow(d)}?`, { ok: 'Delete shifts' }))) return;
          db.shifts = db.shifts.filter((s) => !sel.has(s.id) || s.paid);
          save(); m.close(); render(); toast(`Deleted ${sel.size} shift(s)`);
        });
        m.el.querySelector('[data-save]').addEventListener('click', () => {
          const f = formData(m.el);
          if (!sel.size) return toast('Select shifts first', 'err');
          if (f.bRateMode === 'custom' && !(+f.bRate > 0)) return toast('Enter the override rate', 'err');
          const wm2 = workerMap(); let edited = 0, made = 0, dupes = 0;
          const patch = (s, date) => {
            if (f.bStart) s.start = f.bStart; if (f.bEnd) s.end = f.bEnd; if (f.bBreak !== '') s.breakMins = Math.max(0, +f.bBreak || 0);
            if (f.bRateMode === 'reset') { const r = rateFor(e, date, wm2.get(s.workerId)); if (r.rate) { s.rateType = r.rateType; s.rate = r.rate; } }
            if (f.bRateMode === 'custom') { s.rateType = e.rateMode || 'hour'; s.rate = +f.bRate; }
          };
          const chosen = ss.filter((s) => sel.has(s.id) && !s.paid);
          chosen.forEach((s) => { patch(s, d); edited++; });
          copyDays.forEach((x) => chosen.forEach((s) => {
            if (db.shifts.some((o) => o.workerId === s.workerId && o.eventId === eid && o.date === x)) { dupes++; return; }
            const r = rateFor(e, x, wm2.get(s.workerId));
            const keepOverride = f.bRateMode === 'custom' || (f.bRateMode === 'keep' && !(s.rateType === r.rateType && +s.rate === +rateFor(e, d, wm2.get(s.workerId)).rate));
            db.shifts.push({ id: uid('s'), workerId: s.workerId, eventId: eid, task: '', date: x, start: s.start, end: s.end, breakMins: s.breakMins, rateType: keepOverride ? s.rateType : r.rateType, rate: keepOverride ? s.rate : r.rate, notes: s.notes || '', paid: false, paidAt: null, paymentId: null });
            made++;
          }));
          save(); m.close(); render();
          toast(`Updated ${edited} shift(s)${made ? ` · created ${made} on ${daysWord(copyDays.size)}` : ''}${dupes ? ` · ${dupes} already booked` : ''}`, 'ok');
        });
      },
    });
  }

  /* ---------- roster text for WhatsApp / Telegram ---------- */
  function fxRosterText({ eid, date, phones }) {
    const wm = workerMap();
    const evs = eid ? db.events.filter((x) => x.id === eid) : db.events.filter((x) => db.shifts.some((s) => s.eventId === x.id && s.date === date));
    return evs.map((e) => {
      const ss = db.shifts.filter((s) => s.eventId === e.id && (!date || s.date === date));
      const head = [`*${e.name}*`, e.client ? `🏢 ${e.client}` : '', e.location ? `📍 ${e.location}` : '', !date ? `📅 ${range(e.startDate, e.endDate)}` : ''].filter(Boolean);
      const days = groupBy(ss.slice().sort((a, b) => (a.date + a.start + (wm.get(a.workerId)?.name || '')).localeCompare(b.date + b.start + (wm.get(b.workerId)?.name || ''))), (s) => s.date);
      const blocks = days.map(([d, list]) => {
        const slots = groupBy(list, (s) => `${s.start}–${s.end}`);
        const need = fxNeeded(e, d); const n = new Set(list.map((s) => s.workerId)).size;
        let i = 0;
        return [`📅 *${fmtDow(d)} ${parse(d).getFullYear()}*  (${n}${need ? `/${need}` : ''} crew)`, `⏰ Call time ${list[0].start}`, ...slots.flatMap(([slot, l]) => [
          ...(slots.length > 1 ? [`_${slot}_`] : []),
          ...l.map((s) => { const w = wm.get(s.workerId); return `${++i}. ${w?.name || 'Removed worker'}${slots.length > 1 ? '' : ` — ${slot}`}${phones && w?.phone ? ` · ${w.phone}` : ''}`; }),
        ])].join('\n');
      });
      return [head.join('\n'), ...(e.notes ? [`📝 ${e.notes}`] : []), ...(blocks.length ? blocks : ['(no crew booked yet)'])].join('\n\n');
    }).join('\n\n— — —\n\n') || 'No event shifts on this day.';
  }
  function fxPhoneList(eid, date) {
    const wm = workerMap(); const ids = new Set(db.shifts.filter((s) => (eid ? s.eventId === eid : s.eventId) && (!date || s.date === date)).map((s) => s.workerId));
    return [...ids].map((id) => wm.get(id)).filter((w) => w && w.phone).sort((a, b) => a.name.localeCompare(b.name));
  }
  function fxRoster(eid, date) {
    const e = eid ? db.events.find((x) => x.id === eid) : null;
    const o = { eid, date, phones: false };
    openModal({
      title: '📋 Roster to share', wide: true,
      body: `<div class="form">
        ${e && date ? `<div class="field"><label>Which days</label>${toggle('fxScope', 'day', [['day', fmtDow(date)], ['all', 'Whole event']])}</div>` : ''}
        <div class="field"><label>Phone numbers</label>${toggle('fxPh', 'no', [['no', 'Names only'], ['yes', 'With phones']])}</div>
        <div class="field full"><label>Preview <span class="hint">(you can edit before copying)</span></label><textarea class="fx-roster" id="fxRosterTxt" spellcheck="false"></textarea></div>
      </div>`,
      foot: `<button class="btn left" data-fx-ph>☎️ Copy phone numbers</button>${navigator.share ? '<button class="btn" data-fx-share>Share…</button>' : ''}<button class="btn primary" data-fx-copy>📋 Copy roster</button>`,
      onMount: (m) => {
        const ta = $('#fxRosterTxt', m.el);
        const build = () => { const f = formData(m.el); o.phones = f.fxPh === 'yes'; o.date = e && f.fxScope === 'all' ? '' : date; ta.value = fxRosterText(o); };
        m.el.addEventListener('change', (ev) => { if (ev.target.name === 'fxScope' || ev.target.name === 'fxPh') build(); });
        build();
        m.el.querySelector('[data-fx-copy]').addEventListener('click', () => fxCopy(ta.value));
        m.el.querySelector('[data-fx-share]')?.addEventListener('click', () => navigator.share({ text: ta.value }).catch(() => {}));
        m.el.querySelector('[data-fx-ph]').addEventListener('click', () => { const l = fxPhoneList(eid, o.date); if (!l.length) return toast('No phone numbers to copy', 'err'); fxCopy(l.map((w) => w.phone).join('\n'), `Copied ${l.length} phone number(s)`); });
      },
    });
  }

  /* ---------- duplicate event ---------- */
  function fxDuplicate(eid) {
    const e = db.events.find((x) => x.id === eid); if (!e) return;
    const len = diffDays(e.startDate, e.endDate);
    const def = addDays(e.startDate, Math.max(7, Math.ceil((diffDays(e.startDate, today()) + 1) / 7) * 7));
    const nShifts = db.shifts.filter((s) => s.eventId === eid).length;
    openModal({
      title: `Duplicate · ${esc(e.name)}`,
      body: `<div class="form">
        <div class="field full"><label>New event name</label><input name="dName" value="${esc(e.name)}" /></div>
        <div class="field"><label>New start date</label><input name="dStart" type="date" value="${def}" /></div>
        <div class="field"><label>Ends</label><div class="calc-box" style="font-size:13.5px"><span id="fxDEnd"></span></div></div>
        <div class="field full fx-checks">
          <label><input type="checkbox" name="dCrew" ${nShifts ? 'checked' : 'disabled'} /> Copy crew &amp; shift times (${nShifts} shift(s), moved to the new dates)</label>
          <label><input type="checkbox" name="dRates" checked /> Copy special day rates${Object.keys(e.dayRates || {}).length ? ` (${Object.keys(e.dayRates).length})` : ''}</label>
          <label><input type="checkbox" name="dNeed" checked /> Copy crew needed${+e.crewNeeded ? ` (${e.crewNeeded}/day)` : ''}</label>
        </div>
        <div class="full" id="fxDWarn"></div>
      </div>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" data-save>Create copy</button>`,
      onMount: (m) => {
        const upd = () => {
          const f = formData(m.el); if (!f.dStart) return;
          const off = diffDays(e.startDate, f.dStart);
          $('#fxDEnd', m.el).textContent = `${fmtDow(addDays(f.dStart, len))} · ${daysWord(len + 1)}`;
          const moved = f.dCrew ? db.shifts.filter((s) => s.eventId === eid).map((s) => ({ ...s, id: null, date: addDays(s.date, off) })) : [];
          const busy = moved.filter((s) => clashesFor(s).length).length;
          $('#fxDWarn', m.el).innerHTML = busy ? `<div class="warnbox">⚠ ${busy} copied shift(s) clash with other bookings on the new dates — they'll show a Clash tag.</div>` : '';
        };
        m.el.addEventListener('input', upd); m.el.addEventListener('change', upd); upd();
        m.el.querySelector('[data-save]').addEventListener('click', () => {
          const f = formData(m.el);
          if (!f.dName || !f.dStart) return toast('Name and start date are required', 'err');
          const off = diffDays(e.startDate, f.dStart); const shiftObj = (o) => Object.fromEntries(Object.entries(o || {}).map(([d, v]) => [addDays(d, off), v]));
          const n = { ...JSON.parse(JSON.stringify(e)), id: uid('e'), name: f.dName, startDate: f.dStart, endDate: addDays(f.dStart, len),
            dayRates: f.dRates ? shiftObj(e.dayRates) : {}, crewNeeded: f.dNeed ? +e.crewNeeded || 0 : 0, crewByDay: f.dNeed ? shiftObj(e.crewByDay) : {} };
          db.events.push(n);
          let made = 0;
          if (f.dCrew) {
            const wm = workerMap();
            db.shifts.filter((s) => s.eventId === eid).forEach((s) => {
              const w = wm.get(s.workerId); if (!w) return;
              const nd = addDays(s.date, off); const std = rateFor(e, s.date, w); const r = rateFor(n, nd, w);
              const override = !(s.rateType === std.rateType && +s.rate === +std.rate);
              db.shifts.push({ id: uid('s'), workerId: s.workerId, eventId: n.id, task: '', date: nd, start: s.start, end: s.end, breakMins: s.breakMins || 0, rateType: override ? s.rateType : r.rateType, rate: override ? s.rate : r.rate, notes: s.notes || '', paid: false, paidAt: null, paymentId: null });
              made++;
            });
          }
          save(); m.close(); toast(`Event copied${made ? ` with ${made} shift(s)` : ''}`, 'ok'); go('event/' + n.id);
        });
      },
    });
  }

  /* ---------- quick-assign one person (from their profile) ---------- */
  function fxQuickAssign(wid) {
    const w = db.workers.find((x) => x.id === wid); if (!w) return;
    const t = today(); const evs = db.events.filter((e) => e.endDate >= t).sort((a, b) => a.startDate.localeCompare(b.startDate));
    openModal({
      title: `Add ${esc(w.name)} to an event`,
      body: evs.length ? `<p class="muted" style="margin-top:0">Pick an event — the days ${esc(w.name.split(' ')[0])} is free are ticked for you.</p><div class="list more-list">${evs.map((e) => {
        const free = eventDays(e).filter((d) => d >= t && !db.shifts.some((s) => s.workerId === wid && s.date === d)).length;
        const on = new Set(db.shifts.filter((s) => s.workerId === wid && s.eventId === e.id).map((s) => s.date)).size;
        return `<button class="row-item" data-act="fx-qa-ev" data-arg="${wid}|${e.id}" data-close><span class="more-ico" style="color:${esc(e.color)}">●</span><span class="grow" style="text-align:left"><span class="title">${esc(e.name)}</span><span class="meta" style="display:block">${range(e.startDate, e.endDate)} · free ${daysWord(free)}${on ? ` · already on ${daysWord(on)}` : ''}</span></span><span class="muted">›</span></button>`;
      }).join('')}</div>` : '<div class="empty"><div class="big">🎪</div>No upcoming events.</div>',
    });
  }
  function fxQuickAssignEvent(wid, eid) {
    const e = db.events.find((x) => x.id === eid); if (!e) return; const t = today();
    const free = eventDays(e).filter((d) => d >= t && !db.shifts.some((s) => s.workerId === wid && s.date === d));
    fxAssignPreset(eid, { workerIds: [wid], days: free.length > 7 ? free.slice(0, 1) : free });
  }

  function fxAct(act, arg) {
    const [a, b] = String(arg || '').split('|');
    switch (act) {
      case 'fx-assign-day': fxAssignPreset(a, { days: [b] }); break;
      case 'fx-day': fxDayMenu(a, b); break;
      case 'fx-bulk': fxBulkDay(a, b); break;
      case 'fx-need': fxCrewNeeded(a); break;
      case 'fx-roster': fxRoster(a, b); break;
      case 'fx-phones': { const l = fxPhoneList(a, b); if (!l.length) { toast('No phone numbers to copy', 'err'); break; } fxCopy(l.map((w) => w.phone).join('\n'), `Copied ${l.length} phone number(s)`); break; }
      case 'fx-dup': fxDuplicate(a); break;
      case 'fx-qa': fxQuickAssign(a); break;
      case 'fx-qa-ev': fxQuickAssignEvent(a, b); break;
    }
  }

  /* ---------------- boot ---------------- */
  db = load();
  save();
  render();

  // Installable app (PWA): works offline once loaded. Only on https (e.g. Vercel / Netlify).
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      // installed app stays open for days: look for a new version whenever it comes back to the front
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => {}));
  }
})();
