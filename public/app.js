const $ = (s, r = document) => r.querySelector(s);
const fmtN = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const egp = (p) => fmtN.format(p / 100);
const money = (p) => `<span class="${p < 0 ? 'neg' : ''}" dir="ltr" style="unicode-bidi:isolate">${egp(p)}</span>`;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const TYPES = { asset: 'أصول', liability: 'خصوم', equity: 'حقوق ملكية', revenue: 'إيرادات', expense: 'مصروفات' };
let TOKEN = sessionStorage.getItem('ll_token') || '';
let tab = location.hash.slice(1) || 'dash', branches = [];

async function api(path, opt = {}) {
  const r = await fetch(path, { ...opt, headers: { ...(TOKEN ? { authorization: 'Bearer ' + TOKEN } : {}), 'content-type': 'application/json' }, body: opt.body ? JSON.stringify(opt.body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { TOKEN = ''; sessionStorage.removeItem('ll_token'); render(); throw new Error('انتهت الجلسة. سجّل الدخول من جديد.'); }
  if (!r.ok) throw new Error(j.error || 'خطأ');
  return j;
}
const today = () => new Date().toISOString().slice(0, 10);
const monthStart = () => today().slice(0, 8) + '01';
const branchSel = (id = 'br') => `<label>الفرع<select id="${id}"><option value="">كل الفروع</option>${branches.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></label>`;
const nm = (r) => esc(r.name_ar || r.account_name_ar || r.name || r.account_name);

const views = {
  async dash(el) {
    const [tb, pl, sv] = await Promise.all([api('/api/reports/trial-balance'), api(`/api/reports/pnl?from=${monthStart()}&to=${today()}`), api('/api/stock-valuation')]);
    const stock = sv.reduce((s, w) => s + w.value, 0);
    el.innerHTML = `<div class="cards">
      <div class="card"><small>إيرادات الشهر الحالي</small><b>${egp(pl.revenue)}</b></div>
      <div class="card"><small>مصروفات الشهر الحالي</small><b>${egp(pl.expense)}</b></div>
      <div class="card"><small>صافي الدخل</small><b>${money(pl.netIncome)}</b></div>
      <div class="card"><small>قيمة المخزون (من Tillpoint)</small><b>${egp(stock)}</b></div>
      <div class="card"><small>توازن الدفاتر</small><b class="${tb.balanced ? 'ok' : 'bad'}">${tb.balanced ? 'متوازنة ✓' : 'غير متوازنة'}</b></div></div>
      <div class="box"><h2>الأرصدة الحالية</h2>${tbTable(tb, true)}</div>`;
  },
  async tb(el) {
    el.innerHTML = `<div class="box"><h2>ميزان المراجعة</h2><div class="row">${branchSel()}<label>حتى تاريخ<input type="date" id="to" value="${today()}"></label><button class="btn" id="go">عرض</button></div><div id="o"></div></div>`;
    const load = async () => { const q = new URLSearchParams({ to: $('#to').value }); if ($('#br').value) q.set('branch', $('#br').value); $('#o').innerHTML = tbTable(await api('/api/reports/trial-balance?' + q)); };
    $('#go').onclick = () => load().catch(showErr); await load();
  },
  async pnl(el) {
    el.innerHTML = `<div class="box"><h2>قائمة الدخل</h2><div class="row">${branchSel()}<label>من<input type="date" id="from" value="${monthStart()}"></label><label>إلى<input type="date" id="to" value="${today()}"></label><button class="btn" id="go">عرض</button></div><div id="o"></div></div>`;
    const load = async () => {
      const q = new URLSearchParams({ from: $('#from').value, to: $('#to').value }); if ($('#br').value) q.set('branch', $('#br').value);
      const p = await api('/api/reports/pnl?' + q);
      const sec = (t) => p.lines.filter((l) => l.type === t).map((l) => `<tr><td>${esc(l.code)}</td><td>${nm(l)}</td><td class="n">${money(l.amount)}</td></tr>`).join('') || '<tr><td colspan="3" style="color:var(--mut)">لا حركة</td></tr>';
      $('#o').innerHTML = `<table><thead><tr><th>الكود</th><th>البند</th><th class="n">المبلغ (ج.م)</th></tr></thead>
        <tbody><tr><td colspan="3"><b>الإيرادات</b></td></tr>${sec('revenue')}<tr><td colspan="3"><b>المصروفات</b></td></tr>${sec('expense')}</tbody>
        <tfoot><tr><td colspan="2">صافي الدخل</td><td class="n">${money(p.netIncome)}</td></tr></tfoot></table>`;
    };
    $('#go').onclick = () => load().catch(showErr); await load();
  },
  async journal(el) {
    const es = await api('/api/journal?limit=50');
    el.innerHTML = `<div class="box"><h2>إضافة قيد يدوي</h2><div id="m"></div>
      <div class="row"><label>التاريخ<input type="date" id="d" value="${today()}"></label><label style="flex:1">البيان<input id="memo" style="width:100%"></label>${branchSel('jb').replace('كل الفروع', 'بدون فرع')}</div>
      <div class="row"><label>مدين<input id="da" placeholder="1000"></label><label>مبلغ مدين (ج.م)<input id="dv" type="number" step="0.01"></label><label>دائن<input id="ca" placeholder="4000"></label><button class="btn" id="add">ترحيل القيد</button></div>
      <small style="color:var(--mut)">اكتب كود الحساب (مثال: 1000 خزينة، 4000 إيرادات). القيود المرحّلة لا تُعدّل ولا تُحذف، التصحيح بقيد عكسي.</small></div>
      <div class="box"><h2>آخر القيود</h2>${es.map(entryHtml).join('') || '<p style="color:var(--mut)">لا قيود بعد.</p>'}</div>`;
    $('#add').onclick = async () => {
      try {
        const amt = Math.round(parseFloat($('#dv').value) * 100);
        await api('/api/journal', { method: 'POST', body: { date: $('#d').value, memo: $('#memo').value, branchId: $('#jb').value ? +$('#jb').value : null, lines: [{ account: $('#da').value.trim(), debit: amt }, { account: $('#ca').value.trim(), credit: amt }] } });
        show('journal');
      } catch (e) { $('#m').innerHTML = `<div class="msg">${esc(e.message)}</div>`; }
    };
    el.querySelectorAll('[data-rev]').forEach((b) => (b.onclick = async () => {
      if (!confirm('عكس هذا القيد؟ سيتم ترحيل قيد معاكس.')) return;
      try { await api(`/api/journal/${b.dataset.rev}/reverse`, { method: 'POST', body: { date: today() } }); show('journal'); } catch (e) { showErr(e); }
    }));
  },
  async org(el) {
    const [wh, sv] = await Promise.all([api('/api/warehouses'), api('/api/stock-valuation')]);
    const val = Object.fromEntries(sv.map((x) => [x.warehouse_id, x]));
    el.innerHTML = `<div class="box"><h2>الفروع</h2><div id="m"></div>
      <table><thead><tr><th>الكود</th><th>الاسم</th><th>معرّف Tillpoint</th></tr></thead><tbody>${branches.map((b) => `<tr><td>${esc(b.code)}</td><td>${esc(b.name)}</td><td>${esc(b.tillpoint_ref || '-')}</td></tr>`).join('') || '<tr><td colspan="3">لا فروع</td></tr>'}</tbody></table>
      <div class="row" style="margin-top:12px"><label>الكود<input id="bc"></label><label>الاسم<input id="bn"></label><label>معرّف Tillpoint<input id="bt"></label><button class="btn sec" id="ab">إضافة فرع</button></div></div>
      <div class="box"><h2>المخازن وقيمة المخزون</h2>
      <table><thead><tr><th>الكود</th><th>الاسم</th><th>الفرع</th><th class="n">الوحدات</th><th class="n">القيمة (ج.م)</th></tr></thead><tbody>${wh.map((w) => `<tr><td>${esc(w.code)}</td><td>${esc(w.name)}</td><td>${esc(w.branch_name || '-')}</td><td class="n">${(val[w.id]?.units || 0).toLocaleString('en-US')}</td><td class="n">${egp(val[w.id]?.value || 0)}</td></tr>`).join('') || '<tr><td colspan="5">لا مخازن</td></tr>'}</tbody></table>
      <div class="row" style="margin-top:12px"><label>الكود<input id="wc"></label><label>الاسم<input id="wn"></label>${branchSel('wb').replace('كل الفروع', 'بدون فرع')}<button class="btn sec" id="aw">إضافة مخزن</button></div></div>`;
    $('#ab').onclick = () => act(() => api('/api/branches', { method: 'POST', body: { code: $('#bc').value.trim(), name: $('#bn').value.trim(), tillpointRef: $('#bt').value.trim() || null } }), 'org', true);
    $('#aw').onclick = () => act(() => api('/api/warehouses', { method: 'POST', body: { code: $('#wc').value.trim(), name: $('#wn').value.trim(), branchId: $('#wb').value ? +$('#wb').value : null } }), 'org');
  },
  async sync(el) {
    const st = await api('/api/sync/state');
    el.innerHTML = `<div class="box"><h2>المزامنة مع Tillpoint</h2><div id="m"></div>
      <p>${st.configured ? 'الربط مُعدّ.' : '<span class="bad">الربط غير مُعدّ بعد: يلزم ضبط TILLPOINT_URL و TILLPOINT_API_KEY في الخادم.</span>'} عدد العملاء المزامَنين: ${st.customers}</p>
      <p style="color:var(--mut)">المبيعات والمرتجعات تُرحَّل كقيود يومية، واستلام البضاعة يُرحَّل مقابل «بضاعة مستلمة لم تُفوتر». المدفوعات التجريبية (sandbox) لا تُرحَّل.</p>
      <button class="btn" id="s" ${st.configured ? '' : 'disabled'}>سحب البيانات الآن</button><div id="r" style="margin-top:12px"></div>
      <h2 style="margin-top:20px">آخر مزامنة</h2><table><thead><tr><th>المورد</th><th>آخر تشغيل</th></tr></thead><tbody>${st.state.map((x) => `<tr><td>${esc(x.resource)}</td><td>${esc(x.last_run)}</td></tr>`).join('') || '<tr><td colspan="2">لم تتم بعد</td></tr>'}</tbody></table></div>`;
    $('#s').onclick = async () => {
      $('#s').disabled = true;
      try {
        const r = await api('/api/sync/tillpoint', { method: 'POST' });
        const N = { customers: 'العملاء', stock: 'المخزون', purchases: 'المشتريات', sales: 'المبيعات' };
        $('#r').innerHTML = `<table><thead><tr><th>المورد</th><th class="n">وصل</th><th class="n">طُبّق</th><th class="n">مكرر</th><th>متخطى</th><th>أخطاء</th></tr></thead><tbody>${Object.entries(r).map(([k, v]) => `<tr><td>${N[k]}</td><td class="n">${v.fetched}</td><td class="n">${v.applied}</td><td class="n">${v.duplicates}</td><td>${esc(JSON.stringify(v.skipped))}${v.cost_unknown_lines ? ` · تكلفة غير معروفة: ${v.cost_unknown_lines}` : ''}</td><td class="${v.errors.length ? 'bad' : ''}">${v.errors.length ? esc(v.errors.map((e) => `${e.id}: ${e.error}`).join(' | ')) : '0'}</td></tr>`).join('')}</tbody></table>`;
      } catch (e) { showErr(e); }
      $('#s').disabled = false;
    };
  },
};

function tbTable(tb, nonZero) {
  const rows = nonZero ? tb.rows.filter((r) => r.debit || r.credit) : tb.rows;
  return `<table><thead><tr><th>الكود</th><th>الحساب</th><th>النوع</th><th class="n">مدين</th><th class="n">دائن</th><th class="n">الرصيد</th></tr></thead><tbody>
  ${rows.map((r) => `<tr><td>${esc(r.code)}</td><td>${nm(r)}</td><td>${TYPES[r.type]}</td><td class="n">${egp(r.debit)}</td><td class="n">${egp(r.credit)}</td><td class="n">${money(r.balance)}</td></tr>`).join('') || '<tr><td colspan="6" style="color:var(--mut)">لا حركة بعد.</td></tr>'}</tbody>
  <tfoot><tr><td colspan="3">الإجمالي ${tb.balanced ? '<span class="ok">✓ متوازن</span>' : '<span class="bad">غير متوازن</span>'}</td><td class="n">${egp(tb.totalDebit)}</td><td class="n">${egp(tb.totalCredit)}</td><td></td></tr></tfoot></table>`;
}
function entryHtml(e) {
  return `<div class="entry"><div class="h"><span>#${e.id} · ${esc(e.date)} · ${esc(e.memo)}</span><span>${e.branch_name ? esc(e.branch_name) : ''} ${e.reverses ? `<span class="tag">عكس #${e.reverses}</span>` : ''} ${e.reversed_by ? `<span class="tag">معكوس بـ #${e.reversed_by}</span>` : (e.reverses ? '' : `<button class="btn sec" data-rev="${e.id}" style="padding:2px 10px">عكس</button>`)}</span></div>
  <table><thead><tr><th>الكود</th><th>الحساب</th><th class="n">مدين</th><th class="n">دائن</th></tr></thead><tbody>${e.lines.map((l) => `<tr><td>${esc(l.account_code)}</td><td>${nm(l)}</td><td class="n">${l.debit ? egp(l.debit) : ''}</td><td class="n">${l.credit ? egp(l.credit) : ''}</td></tr>`).join('')}</tbody></table></div>`;
}
function showErr(e) { const m = $('#m') || $('#o'); (m || document.body).insertAdjacentHTML('afterbegin', `<div class="msg">${esc(e.message)}</div>`); }
async function act(fn, t) { try { await fn(); await show(t, true); } catch (e) { showErr(e); } }
