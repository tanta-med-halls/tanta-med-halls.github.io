'use strict';
(function () {
  const cfg = window.APP_CONFIG || {};
  const app = document.getElementById('app');
  const tabsEl = document.getElementById('tabs');

  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY) {
    app.textContent = 'النظام غير مضبوط بعد.';
    return;
  }
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

  // ---------- helpers ----------
  const ROLES = ['أستاذ', 'أستاذ مساعد', 'مدرس', 'مدرس مساعد / معيد'];
  const DAYS = [
    [6, 'السبت'], [0, 'الأحد'], [1, 'الاثنين'], [2, 'الثلاثاء'], [3, 'الأربعاء'], [4, 'الخميس'], [5, 'الجمعة'],
  ];
  const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const FLOORS = [[1, 'الدور الأول'], [2, 'الدور الثاني'], [3, 'الدور الثالث']];
  const TIMES = [];
  for (let t = 8; t <= 21; t++) TIMES.push(String(t).padStart(2, '0') + ':00');
  const STATUS = { pending: 'قيد المراجعة', approved: 'تمت الموافقة', rejected: 'مرفوض', replied: 'تم الرد (محتاج تعديل)' };

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === false || v == null) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const fmtDate = (d) => { const [y, m, day] = d.split('-'); return `${Number(day)} ${MONTHS[Number(m) - 1]} ${y}`; };
  const fmtTime = (t) => t.slice(0, 5);
  const todayISO = () => { const n = new Date(); return new Date(n.getTime() - n.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  function sessionDates(start, end, days) {
    const out = []; if (!start || !end) return out;
    const d = new Date(start + 'T00:00:00Z'), e = new Date(end + 'T00:00:00Z');
    for (let i = 0; d <= e && i < 400; i++, d.setUTCDate(d.getUTCDate() + 1)) {
      if (!days.length || days.includes(d.getUTCDay())) out.push(d.toISOString().slice(0, 10));
    }
    return out;
  }
  function whenText(r) {
    if (r.mode !== 'period') return fmtDate(r.start_date);
    const dn = r.days.length ? 'أيام: ' + DAYS.filter(([v]) => r.days.includes(v)).map(([, l]) => l).join('، ') : 'كل الأيام';
    return `من ${fmtDate(r.start_date)} إلى ${fmtDate(r.end_date)}، ${dn} (${sessionDates(r.start_date, r.end_date, r.days).length} موعد)`;
  }
  function facts(items) {
    return h('dl', { class: 'facts' }, items.filter(Boolean).map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))));
  }
  const badge = (s) => h('span', { class: 'badge ' + s }, STATUS[s] || s);
  const hallLabel = (halls, id) => { const x = halls.find((q) => q.id === id); return x ? `${id} - ${x.kind} ${x.dept}` : id; };
  function errText(e) {
    const m = (e && e.message) || '';
    if (m.includes('OVER_CAPACITY')) return 'عدد الحضور أكبر من سعة القاعة.';
    if (m.includes('PAST_DATE')) return 'التاريخ لازم يكون النهارده أو بعده.';
    if (m.includes('CONFLICT:')) return 'مينفعش الموافقة: الطلب بيتعارض مع الطلب ' + m.split('CONFLICT:')[1].trim().split(/\s|"|\)/)[0] + ' اللي اتوافق عليه قبل كده لنفس القاعة في نفس الوقت.';
    if (m.includes('NOT_ADMIN')) return 'الحساب ده مش مسموح له بالرد على الطلبات.';
    return 'حصل خطأ، حاول تاني. ' + (m ? '(' + m + ')' : '');
  }

  // ---------- state ----------
  let halls = [];
  let route = location.hash.replace('#/', '') || 'new';
  const form = { step: 0, role: '', floor: 1, hall: '', name: '', dept: '', phone: '', purpose: '', people: '', mode: 'single', start: '', end: '', days: [], from: '', to: '' };
  let doneCode = null;
  let formError = '';
  let busy = false;
  let trackCode = new URLSearchParams(location.hash.split('?')[1] || '').get('code') || '';
  let trackResult;       // undefined: not searched, null: not found, object: found
  let trackError = '';
  let session = null;
  let adminRows = [];
  let adminFilter = 'all';
  let adminMsg = {};
  let adminErr = '';

  window.addEventListener('hashchange', () => { route = location.hash.replace('#/', '').split('?')[0] || 'new'; render(); if (route === 'admin') loadAdmin(); });

  // ---------- views ----------
  function renderTabs() {
    tabsEl.replaceChildren(
      ...[['new', 'طلب جديد'], ['track', 'متابعة الطلب'], ['admin', 'دخول مسئولة القاعات']].map(([k, l]) =>
        h('button', { type: 'button', class: 'tab' + (route === k ? ' on' : ''), onclick: () => { location.hash = '#/' + k; } }, l))
    );
  }

  function stepsBar(n) { return h('div', { class: 'steps', 'aria-hidden': 'true' }, [0, 1, 2, 3, 4].map((i) => h('i', { class: i <= n ? 'on' : '' }))); }

  function stepValid() {
    const f = form;
    if (f.step === 0) return !!f.role;
    if (f.step === 1) return !!f.hall;
    if (f.step === 2) return f.name.trim().length >= 2 && f.dept.trim().length >= 2 && /^01\d{9}$/.test(f.phone.trim()) && f.purpose.trim().length >= 2 && Number(f.people) > 0 && !overCap();
    if (f.step === 3) return timeValid();
    return true;
  }
  const hallObj = () => halls.find((x) => x.id === form.hall);
  const overCap = () => { const x = hallObj(); return !!(x && Number(form.people) > x.capacity); };
  function spanDays() { return form.start && form.end ? Math.round((Date.parse(form.end) - Date.parse(form.start)) / 86400000) + 1 : 0; }
  function timeValid() {
    const f = form;
    if (!f.start || f.start < todayISO() || !f.from || !f.to || f.to <= f.from) return false;
    if (f.mode === 'single') return true;
    return !!f.end && f.end >= f.start && spanDays() <= 62 && sessionDates(f.start, f.end, f.days).length > 0;
  }
  const draft = () => ({
    mode: form.mode, start_date: form.start, end_date: form.mode === 'period' ? form.end : form.start, days: form.mode === 'period' ? form.days : [],
  });

  function field(label, input) { return h('label', { class: 'field' }, label, input); }
  function textInput(key, label, extra) {
    return field(label, h('input', Object.assign({ type: 'text', value: form[key], oninput: (e) => { form[key] = e.target.value; refreshNav(); } }, extra || {})));
  }
  let navBtn;
  function refreshNav() { if (navBtn) navBtn.disabled = busy || !stepValid(); const w = document.getElementById('warn'); if (w) w.textContent = warnText(); }
  function warnText() {
    if (form.step === 2) {
      if (form.phone.trim() && !/^01\d{9}$/.test(form.phone.trim())) return 'رقم الموبايل لازم يكون 11 رقم ويبدأ بـ 01.';
      if (overCap()) return `عدد الحضور أكبر من سعة القاعة (${hallObj().capacity}).`;
    }
    if (form.step === 3) {
      if (form.start && form.start < todayISO()) return 'التاريخ لازم يكون النهارده أو بعده.';
      if (form.from && form.to && form.to <= form.from) return 'وقت النهاية لازم يكون بعد وقت البداية.';
      if (form.mode === 'period' && form.start && form.end) {
        if (form.end < form.start) return 'تاريخ النهاية لازم يكون بعد البداية.';
        if (spanDays() > 62) return 'أقصى مدة للحجز شهرين (62 يوم).';
      }
    }
    return '';
  }

  function viewNew() {
    if (doneCode) return viewDone();
    const f = form;
    const body = [];
    if (f.step === 0) {
      body.push(h('h2', {}, 'الصفة'), h('p', { class: 'muted' }, 'اختار صفتك الوظيفية.'),
        h('div', { class: 'chips' }, ROLES.map((r) => h('button', { type: 'button', class: 'chip' + (f.role === r ? ' on' : ''), 'aria-pressed': String(f.role === r), onclick: () => { f.role = r; render(); } }, r))));
    } else if (f.step === 1) {
      body.push(h('h2', {}, 'القاعة'), h('p', { class: 'muted' }, 'اختار الدور وبعدين القاعة. السعة هي العدد المقدّر للقاعة.'),
        h('div', { class: 'chips' }, FLOORS.map(([n, l]) => h('button', { type: 'button', class: 'chip' + (f.floor === n ? ' on' : ''), onclick: () => { f.floor = n; render(); } }, l))),
        h('div', { class: 'halls' }, halls.filter((x) => x.floor === f.floor).map((x) =>
          h('button', { type: 'button', class: 'hall' + (f.hall === x.id ? ' on' : ''), 'aria-pressed': String(f.hall === x.id), onclick: () => { f.hall = x.id; render(); } },
            h('b', {}, `${x.kind} ${x.dept}`), h('small', {}, h('bdi', {}, x.id), '، تسع ', h('bdi', {}, x.capacity), '، مساحة ', h('bdi', {}, x.area))))));
    } else if (f.step === 2) {
      body.push(h('h2', {}, 'البيانات'),
        textInput('name', 'الاسم بالكامل', { autocomplete: 'name', maxlength: 100 }),
        textInput('dept', 'القسم', { maxlength: 100 }),
        textInput('phone', 'رقم الموبايل (01xxxxxxxxx)', { inputmode: 'numeric', autocomplete: 'tel', dir: 'ltr', maxlength: 11 }),
        textInput('purpose', 'الغرض من الحجز', { maxlength: 200 }),
        textInput('people', 'عدد الحضور المتوقع', { inputmode: 'numeric', maxlength: 4 }),
        h('p', { class: 'err', id: 'warn' }, warnText()));
    } else if (f.step === 3) {
      body.push(h('h2', {}, 'الموعد'),
        h('div', { class: 'chips' }, [['single', 'يوم واحد'], ['period', 'فترة (حتى شهرين)']].map(([k, l]) => h('button', { type: 'button', class: 'chip' + (f.mode === k ? ' on' : ''), onclick: () => { f.mode = k; render(); } }, l))),
        field(f.mode === 'period' ? 'تاريخ بداية الفترة' : 'تاريخ الحجز', h('input', { type: 'date', dir: 'ltr', min: todayISO(), value: f.start, onchange: (e) => { f.start = e.target.value; render(); } })),
        f.mode === 'period' && field('تاريخ نهاية الفترة', h('input', { type: 'date', dir: 'ltr', min: f.start || todayISO(), value: f.end, onchange: (e) => { f.end = e.target.value; render(); } })),
        f.mode === 'period' && h('div', { class: 'field' }, 'أيام الأسبوع (سيبها فاضية لو عايز كل الأيام)',
          h('div', { class: 'chips' }, DAYS.map(([v, l]) => h('button', { type: 'button', class: 'chip' + (f.days.includes(v) ? ' on' : ''), 'aria-pressed': String(f.days.includes(v)), onclick: () => { f.days = f.days.includes(v) ? f.days.filter((x) => x !== v) : [...f.days, v]; render(); } }, l)))),
        f.mode === 'period' && f.start && f.end && f.end >= f.start && spanDays() <= 62 && h('p', { class: 'ok-msg' }, 'عدد المواعيد: ', h('bdi', {}, sessionDates(f.start, f.end, f.days).length)),
        field('من الساعة', h('select', { dir: 'ltr', onchange: (e) => { f.from = e.target.value; render(); } }, h('option', { value: '' }, 'اختار'), TIMES.map((t) => h('option', { value: t, selected: f.from === t }, t)))),
        field('إلى الساعة', h('select', { dir: 'ltr', onchange: (e) => { f.to = e.target.value; render(); } }, h('option', { value: '' }, 'اختار'), TIMES.map((t) => h('option', { value: t, selected: f.to === t }, t)))),
        h('p', { class: 'err', id: 'warn' }, warnText()));
    } else {
      const d = draft();
      body.push(h('h2', {}, 'مراجعة وتأكيد'), h('p', { class: 'muted' }, 'راجع بيانات الطلب قبل ما تبعته.'),
        facts([
          ['الاسم', f.name.trim()], ['الصفة', f.role], ['القسم', f.dept.trim()], ['الموبايل', h('bdi', {}, f.phone.trim())],
          ['القاعة', hallLabel(halls, f.hall)], ['الغرض', f.purpose.trim()], ['عدد الحضور', f.people],
          ['نوع الحجز', f.mode === 'period' ? 'فترة' : 'يوم واحد'], ['التاريخ', whenText(d)], ['الوقت', `من ${f.from} إلى ${f.to}`],
        ]));
    }
    if (formError) body.push(h('p', { class: 'err' }, formError));
    navBtn = h('button', { type: 'button', class: 'btn', disabled: busy || !stepValid(), onclick: f.step < 4 ? () => { f.step++; formError = ''; render(); } : submit }, f.step < 4 ? 'التالي' : busy ? 'جاري الإرسال...' : 'تأكيد وإرسال الطلب');
    body.push(h('div', { class: 'row' }, f.step > 0 && h('button', { type: 'button', class: 'btn sec', onclick: () => { f.step--; formError = ''; render(); } }, 'السابق'), navBtn));
    return h('section', {}, stepsBar(f.step), body);
  }

  async function submit() {
    if (busy) return;
    busy = true; formError = ''; render();
    const f = form, d = draft();
    const { data, error } = await sb.rpc('submit_request', {
      p_name: f.name, p_role: f.role, p_dept: f.dept, p_phone: f.phone.trim(), p_purpose: f.purpose, p_attendees: Number(f.people),
      p_hall: f.hall, p_mode: f.mode, p_start: d.start_date, p_end: d.end_date, p_days: d.days, p_from: f.from, p_to: f.to,
    });
    busy = false;
    if (error) { formError = errText(error); render(); return; }
    doneCode = data; render();
  }

  function viewDone() {
    return h('section', {}, h('h2', {}, 'تم إرسال الطلب'), h('p', { class: 'muted' }, 'ده كود المتابعة بتاعك. احتفظ بيه عشان تتابع الطلب ورد مسئولة القاعات.'),
      h('div', { class: 'code' }, doneCode),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn', onclick: () => copy(doneCode, 'تم نسخ الكود') }, 'انسخ الكود'),
        h('button', { type: 'button', class: 'btn sec', onclick: () => { trackCode = doneCode; trackResult = undefined; location.hash = '#/track'; doTrack(); } }, 'تابع الطلب'),
        h('button', { type: 'button', class: 'btn sec', onclick: () => { Object.assign(form, { step: 0, hall: '', purpose: '', people: '', mode: 'single', start: '', end: '', days: [], from: '', to: '' }); doneCode = null; render(); } }, 'طلب جديد')),
      h('p', { class: 'muted', id: 'copied' }, ''));
  }
  async function copy(text, msg) {
    try { await navigator.clipboard.writeText(text); const el = document.getElementById('copied'); if (el) el.textContent = msg; } catch (e) { const el = document.getElementById('copied'); if (el) el.textContent = 'انسخ الكود يدوياً: ' + text; }
  }

  // ---------- track ----------
  async function doTrack() {
    trackError = ''; trackResult = undefined; render();
    const code = trackCode.trim();
    if (!code) return;
    const { data, error } = await sb.rpc('track_request', { p_code: code });
    if (error) { trackError = errText(error); } else { trackResult = data && data.length ? data[0] : null; }
    render();
  }
  function viewTrack() {
    const r = trackResult;
    return h('section', {}, h('h2', {}, 'تابع طلبك بالكود'),
      field('كود المتابعة', h('input', { type: 'text', dir: 'ltr', value: trackCode, placeholder: 'TM-XXXXXX', autocapitalize: 'characters', oninput: (e) => { trackCode = e.target.value; }, onkeydown: (e) => { if (e.key === 'Enter') doTrack(); } })),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: doTrack }, 'بحث')),
      trackError && h('p', { class: 'err' }, trackError),
      r === null && h('p', { class: 'err' }, 'مفيش طلب بالكود ده.'),
      r && h('div', { class: 'card' }, facts([
        ['الكود', h('bdi', {}, r.code)], ['الحالة', badge(r.status)],
        ['القاعة', hallLabel(halls, r.hall_id)], ['الغرض', r.purpose], ['الموعد', whenText(r)], ['الوقت', `من ${fmtTime(r.time_from)} إلى ${fmtTime(r.time_to)}`],
      ]), r.admin_reply ? h('div', { class: 'reply-box' }, h('b', {}, 'رد مسئولة القاعات: '), r.admin_reply) : h('p', { class: 'muted' }, r.status === 'pending' ? 'الطلب لسه مستني مراجعة مسئولة القاعات.' : '')));
  }

  // ---------- admin ----------
  async function loadAdmin() {
    const { data } = await sb.auth.getSession();
    session = data.session;
    if (session) {
      const { data: rows, error } = await sb.from('requests').select('*').order('created_at', { ascending: false });
      adminRows = error ? [] : rows;
      adminErr = error ? errText(error) : '';
    }
    render();
  }
  let loginErr = '';
  function viewAdmin() {
    if (!session) {
      let email = '', pw = '';
      return h('section', {}, h('h2', {}, 'دخول مسئولة القاعات'), h('p', { class: 'muted' }, 'للمسئولة عن القاعات فقط.'),
        field('الإيميل', h('input', { type: 'email', dir: 'ltr', autocomplete: 'username', oninput: (e) => { email = e.target.value; } })),
        field('كلمة السر', h('input', { type: 'password', dir: 'ltr', autocomplete: 'current-password', oninput: (e) => { pw = e.target.value; }, onkeydown: (e) => { if (e.key === 'Enter') login(email, pw); } })),
        loginErr && h('p', { class: 'err' }, loginErr),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => login(email, pw) }, 'دخول')));
    }
    const rows = adminRows.filter((r) => adminFilter === 'all' || r.status === adminFilter);
    const counts = (s) => adminRows.filter((r) => r.status === s).length;
    return h('section', {}, h('h2', {}, 'صندوق الطلبات'),
      h('p', { class: 'muted' }, session.user.email, ' ', h('button', { type: 'button', class: 'btn sec', style: 'min-height:34px;padding:0 12px', onclick: logout }, 'خروج')),
      h('div', { class: 'chips' }, [['all', `الكل (${adminRows.length})`], ['pending', `قيد المراجعة (${counts('pending')})`], ['approved', `موافق (${counts('approved')})`], ['rejected', `مرفوض (${counts('rejected')})`], ['replied', `تم الرد (${counts('replied')})`]]
        .map(([k, l]) => h('button', { type: 'button', class: 'chip' + (adminFilter === k ? ' on' : ''), onclick: () => { adminFilter = k; render(); } }, l))),
      adminErr && h('p', { class: 'err' }, adminErr),
      !rows.length && h('p', { class: 'muted' }, 'مفيش طلبات.'),
      rows.map(adminCard));
  }
  function adminCard(r) {
    let reply = r.admin_reply || '';
    const msg = adminMsg[r.id];
    const act = (status) => async () => {
      adminMsg[r.id] = { t: '', e: false };
      const { error } = await sb.rpc('decide_request', { p_id: r.id, p_status: status, p_reply: reply });
      if (error) adminMsg[r.id] = { t: errText(error), e: true }; else adminMsg[r.id] = { t: 'تم الحفظ، والدكتور هيشوف الرد بالكود.', e: false };
      await loadAdmin();
    };
    return h('div', { class: 'card' },
      facts([
        ['الكود', h('bdi', {}, r.code)], ['الحالة', badge(r.status)], ['مقدم الطلب', `${r.name}، ${r.role}، ${r.dept}`], ['الموبايل', h('bdi', {}, r.phone)],
        ['القاعة', hallLabel(halls, r.hall_id)], ['الغرض', `${r.purpose} (${r.attendees} حضور)`], ['الموعد', whenText(r)], ['الوقت', `من ${fmtTime(r.time_from)} إلى ${fmtTime(r.time_to)}`],
      ]),
      field('الرد على مقدم الطلب (اختياري)', h('textarea', { rows: 2, maxlength: 500, oninput: (e) => { reply = e.target.value; } }, reply)),
      msg && msg.t && h('p', { class: msg.e ? 'err' : 'ok-msg' }, msg.t),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn ok', onclick: act('approved') }, 'موافقة'),
        h('button', { type: 'button', class: 'btn bad', onclick: act('rejected') }, 'رفض'),
        h('button', { type: 'button', class: 'btn sec', onclick: () => { if (!reply.trim()) { adminMsg[r.id] = { t: 'اكتب الرد الأول.', e: true }; render(); return; } act('replied')(); } }, 'إرسال رد فقط')));
  }
  async function login(email, pw) {
    loginErr = '';
    const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password: pw });
    if (error) { loginErr = 'الإيميل أو كلمة السر غلط.'; render(); return; }
    await loadAdmin();
  }
  async function logout() { await sb.auth.signOut(); session = null; adminRows = []; render(); }

  // ---------- render ----------
  function render() {
    renderTabs();
    const view = route === 'track' ? viewTrack() : route === 'admin' ? viewAdmin() : viewNew();
    app.replaceChildren(view);
    if (route !== 'new' || doneCode) navBtn = null;
  }

  (async function init() {
    const { data, error } = await sb.from('halls').select('*').order('id');
    if (error) { app.textContent = 'تعذر تحميل البيانات. حاول بعد قليل.'; return; }
    halls = data;
    const s = await sb.auth.getSession(); session = s.data.session;
    render();
    if (route === 'admin') loadAdmin();
    if (route === 'track' && trackCode) doTrack();
  })();
})();
