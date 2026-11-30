const TABS = [['dash', 'لوحة التحكم'], ['tb', 'ميزان المراجعة'], ['pnl', 'قائمة الدخل'], ['journal', 'دفتر اليومية'], ['org', 'الفروع والمخازن'], ['sync', 'المزامنة']];
async function show(t, reloadBranches) {
  tab = t;
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
  const el = $('#view'); el.innerHTML = '<p style="color:var(--mut)">جارٍ التحميل...</p>';
  try { if (reloadBranches || !branches.length) branches = await api('/api/branches'); await views[t](el); } catch (e) { el.innerHTML = `<div class="msg">${esc(e.message)}</div>`; }
}
async function render() {
  $('#out').hidden = !TOKEN;
  if (!TOKEN) {
    let setup = { required: false };
    try { setup = await (await fetch('/api/setup')).json(); } catch {}
    $('#app').innerHTML = `<div class="box login"><h2>${setup.required ? 'إعداد مساحة العمل' : 'تسجيل الدخول'}</h2><div id="lm"></div>${setup.required ? '<label>رمز الإعداد<input id="st" type="password" autocomplete="off"></label><label>الاسم<input id="dn" autocomplete="name"></label>' : ''}<label>البريد الإلكتروني<input id="un" type="email" autocomplete="email" dir="ltr"></label><label>كلمة المرور<input id="pw" type="password" autocomplete="current-password"></label><br><button class="btn" id="l">${setup.required ? 'إنشاء مساحة العمل' : 'دخول'}</button></div>`;
    $('#l').onclick = async () => {
      try {
        const email = $('#un').value.trim(), password = $('#pw').value;
        if (setup.required) {
          const r = await fetch('/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ setup_token: $('#st').value, name: $('#dn').value.trim(), email, password }) });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(j.error || 'تعذر إنشاء مساحة العمل');
        }
        const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error === 'wrong email or password' ? 'البريد الإلكتروني أو كلمة المرور غير صحيحة' : (j.error || 'تعذر الدخول'));
        TOKEN = j.token; sessionStorage.setItem('ll_token', TOKEN); render();
      } catch (e) { $('#lm').innerHTML = `<div class="msg">${esc(e.message)}</div>`; }
    };
    $('#pw').onkeydown = (e) => e.key === 'Enter' && $('#l').click();
    return;
  }
  $('#app').innerHTML = `<nav>${TABS.map(([k, l]) => `<button data-t="${k}">${l}</button>`).join('')}</nav><main id="view"></main>`;
  document.querySelectorAll('nav button').forEach((b) => (b.onclick = () => show(b.dataset.t)));
  show(tab);
}
$('#out').onclick = () => { TOKEN = ''; sessionStorage.removeItem('ll_token'); render(); };
fetch('/api/auth/me', { headers: TOKEN ? { authorization: 'Bearer ' + TOKEN } : {} }).then((r) => { if (!r.ok && TOKEN) { TOKEN = ''; sessionStorage.removeItem('ll_token'); } render(); }).catch(() => render());
