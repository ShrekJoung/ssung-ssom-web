// 27.09.04 (씅♥쏨): 내용은 이 기기의 브라우저 저장소(IndexedDB)에 저장합니다. '둘이 같이 쓰기'로 연결했을 때만 sync.js가 공유 저장소와 맞춥니다.
'use strict';

const $ = (s) => document.querySelector(s);
const view = $('#view');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ---------- 저장소 ---------- */
let dbPromise;
function openDb() {
  dbPromise ??= new Promise((ok, no) => {
    const r = indexedDB.open('ssung-ssom', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  return dbPromise;
}
async function kvGet(key) {
  const db = await openDb();
  return new Promise((ok, no) => {
    const r = db.transaction('kv').objectStore('kv').get(key);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
async function kvSet(key, value) {
  const db = await openDb();
  return new Promise((ok, no) => {
    const t = db.transaction('kv', 'readwrite');
    if (value == null) t.objectStore('kv').delete(key); else t.objectStore('kv').put(value, key);
    t.oncomplete = () => ok();
    t.onerror = t.onabort = () => no(t.error);
  });
}

const freshState = () => ({
  version: 1, date: '', budget: 0, bgY: 50, bgId: '', custom: [], vendors: [], // bgId: 공유 중인 첫 화면 사진
  links: {}, // 항목별 참고 사이트: { 항목id: [{ id, name, url }] }
  tasks: DEFAULT_TASKS.map(([days, text]) => ({ id: uid(), days, text, done: false })),
});
let state = freshState();
let bgBlob = null;
const save = () => {
  syncSoon();
  return kvSet('state', state).catch((e) => {
    console.error(e);
    toast('저장하지 못했어요. 기기 저장 공간을 확인해 주세요.');
  });
};

/* ---------- 계산 ---------- */
const cats = () => [...CATEGORIES, ...state.custom.map((c) => ({ ...c, hint: '직접 추가한 항목', fields: CUSTOM_FIELDS, isCustom: true }))];
const catOf = (id) => cats().find((c) => c.id === id);
const vendorsOf = (id) => state.vendors.filter((v) => v.cat === id);
const totalOf = (v) => catOf(v.cat).fields.reduce((sum, f) =>
  f.type === 'money' ? sum + (v[f.key] || 0) * (f.times ? (v[f.times] || 0) : 1) : sum, 0);
// 예식 일시: 확정한 예식장의 일시가 있으면 그것을, 없으면 설정에 적은 날짜를 씁니다.
const weddingVenue = () => state.vendors.find((v) => v.cat === 'venue' && v.ok && v.when);
const weddingWhen = () => weddingVenue()?.when || state.date;

const comma = (n) => Number(n || 0).toLocaleString('ko-KR');
const won = (n) => (n && n % 10000 === 0 ? `${comma(n / 10000)}만 원` : `${comma(n)}원`);
const toDate = (s) => {
  const [d, t] = s.split('T');
  const [y, m, day] = d.split('-').map(Number);
  const [h, min] = (t || '0:0').split(':').map(Number);
  return new Date(y, m - 1, day, h, min);
};
const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const daysUntil = (s) => Math.round((dayStart(toDate(s)) - dayStart(new Date())) / 864e5);
function when(s, withYear = true) {
  if (!s) return '';
  const d = toDate(s);
  let out = d.toLocaleDateString('ko-KR', { ...(withYear && { year: 'numeric' }), month: 'long', day: 'numeric', weekday: 'short' });
  if (s.includes('T')) out += ' ' + d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  return out;
}
// 붙여 넣은 글에서 사이트 주소만 찾습니다. 앱에서 '공유'로 복사하면 설명이 함께 붙는 경우가 많습니다.
function siteUrl(text) {
  const s = String(text || '').trim();
  const found = s.match(/https?:\/\/[^\s<>"']+/i)?.[0] || (/^[^\s/@:]+\.[^\s/@:.]{2,}(:\d+)?([/?#]\S*)?$/.test(s) ? 'https://' + s : '');
  try {
    const u = new URL(found);
    return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u.href : '';
  } catch { return ''; }
}
const siteName = (url) => new URL(url).hostname.replace(/^(www|m)\./, '');
const OUT = '<svg class="out" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8"/></svg>';
const siteLink = (url, cls, label) => `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label}${OUT}</a>`;
const linksOf = (id) => (state.links[id] || []).filter((l) => siteUrl(l.url));
const ddayText = (n) => (n === 0 ? 'D-DAY' : n > 0 ? `D-${n}` : `D+${-n}`);

function upcoming() {
  const list = [];
  for (const v of state.vendors) {
    const c = catOf(v.cat);
    const href = `#/v/${v.id}`;
    // 확정 전 예식장의 일시는 실제 약속이 아니므로 뺍니다.
    if (v.when && (v.ok || v.cat !== 'venue')) list.push({ at: v.when, text: `${c.name} ${v.name || ''}`.trim(), href });
    if (v.ok && v.due && totalOf(v) > (v.paid || 0)) list.push({ at: v.due, text: `${v.name || c.name} 잔금 ${won(totalOf(v) - (v.paid || 0))}`, href });
  }
  const now = new Date();
  return list.filter((x) => (x.at.includes('T') ? toDate(x.at) >= now : daysUntil(x.at) >= 0)).sort((a, b) => toDate(a.at) - toDate(b.at));
}
function money() {
  const ok = state.vendors.filter((v) => v.ok);
  const total = ok.reduce((s, v) => s + totalOf(v), 0);
  const paid = ok.reduce((s, v) => s + (v.paid || 0), 0);
  return { total, paid, left: Math.max(0, total - paid) };
}

/* ---------- 화면 ---------- */
// 아이폰은 Safari와 홈 화면 앱의 저장 공간이 서로 달라서, 내용을 적기 전에 먼저 홈 화면에 추가하게 안내합니다.
const iosBrowser = /iPhone|iPod/.test(navigator.userAgent) && !navigator.standalone;
function homeView() {
  const w = weddingWhen();
  const next = upcoming()[0];
  const m = money();
  const left = state.tasks.filter((t) => !t.done).length;
  return `<div class="home">
    <section class="hero">${bgMedia ? '<div class="media-slot" aria-hidden="true"></div>' : ''}
      <header class="home-top"><h1 class="brand num">27.09.04</h1>
        <div class="home-btns">${bgMedia ? '<button data-act="pickBg">사진 바꾸기</button>' : ''}<a href="#/settings">설정</a></div></header>
      ${bgMedia ? '' : '<button class="add-photo" data-act="pickBg"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M4 12h16"/></svg>우리 사진이나 동영상 올리기</button>'}
      <div class="home-main">
        ${w ? `<p class="dday num">${ddayText(daysUntil(w))}</p><p class="home-date">${when(w)}${weddingVenue()?.name ? `<br>${esc(weddingVenue().name)}` : ''}</p>`
        : '<p class="dday empty">예식 날짜를<br>정해 볼까요?</p><p class="home-date"><a class="btn" href="#/settings">날짜 정하기</a></p>'}
      </div></section>
    <div class="home-info">
      ${iosBrowser ? '<p class="ios-tip">먼저 홈 화면에 추가해 주세요. Safari의 공유 버튼을 누르고 <b>홈 화면에 추가</b>를 고른 다음, 새로 생긴 아이콘으로 열면 돼요.</p>' : ''}
      ${next ? `<a class="next" href="${next.href}"><span><small>다음 일정</small><strong>${esc(next.text)}</strong></span><small>${when(next.at, false)}</small></a>` : ''}
      <div class="stats">
        <a class="stat" href="#/todo"><small>남은 할 일</small><strong class="num">${left}개</strong><small>전체 ${state.tasks.length}개</small></a>
        <a class="stat" href="#/budget"><small>확정 비용</small><strong class="num">${won(m.total)}</strong><small>${state.budget ? `예산 ${won(state.budget)}` : '예산 미정'}</small></a>
      </div>
    </div></div>`;
}

function itemsView() {
  return `<div class="page"><div class="head"><div><h1>준비 항목</h1><p class="lead">알아본 곳을 모아 비교하고, 정한 곳은 확정해 두세요.</p></div></div>
    <ul class="list">${cats().map((c) => {
      const vs = vendorsOf(c.id);
      const ok = vs.filter((v) => v.ok);
      const right = ok.length ? `<span class="tag ok">확정</span><small>${esc(ok.map((v) => v.name || '이름 없음').join(', '))}</small>`
        : vs.length ? `<span class="tag">후보 ${vs.length}곳</span>` : '';
      return `<li><a class="item" href="#/c/${c.id}"><span><strong>${esc(c.name)}</strong><small>${esc(c.hint)}</small></span><span class="right">${right}</span></a></li>`;
    }).join('')}</ul>
    <h2><label for="newCat">항목 추가</label></h2>
    <form class="add" style="grid-template-columns:1fr auto" data-form="addCat"><input id="newCat" name="name" style="grid-column:auto" maxlength="30" placeholder="예: 부케, 한복, 사회자" required><button class="btn">추가</button></form></div>`;
}

function categoryView(id) {
  const c = catOf(id);
  if (!c) return missing();
  const vs = vendorsOf(id).sort((a, b) => !!b.ok - !!a.ok);
  return `<div class="page"><a class="back" href="#/items">‹ 준비 항목</a>
    <div class="head"><h1>${esc(c.name)}</h1>${vs.length ? `<a class="btn" href="#/new/${id}">추가</a>` : ''}</div>
    ${vs.length ? vs.map((v) => vendorCard(c, v)).join('') : `<div class="empty-box"><strong>아직 등록한 곳이 없어요</strong><p>상담받은 곳이나 마음에 드는 곳을 적어 두면 나란히 비교할 수 있어요.</p><a class="btn" href="#/new/${id}">첫 후보 추가</a></div>`}
    <h2>참고 사이트</h2>
    ${linksOf(id).length ? `<ul class="list">${linksOf(id).map((l) => `<li class="site">${siteLink(siteUrl(l.url), 'site-open', `<span><strong>${esc(l.name || siteName(siteUrl(l.url)))}</strong>${l.name ? `<small>${esc(siteName(siteUrl(l.url)))}</small>` : ''}</span>`)}<button data-act="delLink" data-cat="${id}" data-id="${esc(l.id)}" aria-label="${esc(l.name || siteName(siteUrl(l.url)))} 삭제">×</button></li>`).join('')}</ul>` : '<p class="lead">블로그 후기나 가격표처럼 다시 볼 사이트를 모아 두세요.</p>'}
    <form class="add-site" data-form="addLink" data-cat="${id}"><input name="url" inputmode="url" autocapitalize="off" autocomplete="off" aria-label="사이트 주소" placeholder="사이트 주소 붙여넣기" required><input name="name" aria-label="사이트 이름" placeholder="이름 (안 적어도 돼요)" maxlength="40"><button class="btn">추가</button></form>
    ${c.isCustom ? `<div class="row-btns"><button class="btn danger" data-act="delCat" data-id="${id}">이 항목 삭제</button></div>` : ''}</div>`;
}

function vendorCard(c, v) {
  const facts = [];
  if (v.place) facts.push(['장소', v.place]);
  for (const f of c.fields) {
    if (!v[f.key]) continue;
    const val = f.type === 'money' ? won(v[f.key]) : f.type === 'count' ? comma(v[f.key]) + f.unit : f.type === 'text' ? v[f.key] : when(v[f.key]);
    facts.push([f.label.replace(/ \((?!1인).*\)$/, ''), val]);
  }
  if (v.phone) facts.push(['연락처', v.phone]);
  const url = siteUrl(v.link);
  return `<div class="vendor ${v.ok ? 'ok' : ''}"><a class="vendor-main" href="#/v/${v.id}"><div class="vendor-top"><strong>${esc(v.name || '이름 없음')}</strong><span class="tag ${v.ok ? 'ok' : ''}">${v.ok ? '확정' : '후보'}</span></div>
    <p class="vendor-sum num">${totalOf(v) ? won(totalOf(v)) : '비용 미입력'}</p>
    <dl class="facts num">${facts.map(([k, x]) => `<dt>${esc(k)}</dt><dd>${esc(x)}</dd>`).join('')}</dl>
    ${v.memo ? `<p class="note">${esc(v.memo)}</p>` : ''}</a>${url ? siteLink(url, 'vendor-site', `<span>${esc(siteName(url))}</span>`) : ''}</div>`;
}

const siteSlot = (v) => {
  const url = siteUrl(v.link);
  return url ? siteLink(url, 'btn line', `${esc(siteName(url))} 열기`) : v.link ? '<p class="bad">주소를 확인해 주세요. 예: naver.com</p>' : '';
};
let draft = null; // 새로 추가하는 중인 곳. 한 글자라도 적으면 저장됩니다.
function vendorView(v, isNew) {
  if (!v) return missing();
  const c = catOf(v.cat);
  const input = (f) => {
    const val = v[f.key] ?? '';
    if (f.type === 'money' || f.type === 'count') return `<label>${f.label}<span class="unit"><input data-key="${f.key}" data-num inputmode="numeric" autocomplete="off" value="${val ? comma(val) : ''}" placeholder="0"><span>${f.unit || '원'}</span></span></label>`;
    const type = { datetime: 'datetime-local', date: 'date', tel: 'tel', url: 'url' }[f.type] || 'text';
    return `<label>${f.label}<input data-key="${f.key}" type="${type}" value="${esc(val)}" ${f.ph ? `placeholder="${f.ph}"` : ''}></label>`;
  };
  return `<div class="page"><a class="back" href="#/c/${c.id}">‹ ${esc(c.name)}</a>
    <div class="head"><div><h1>${isNew ? '새 후보' : esc(v.name || '이름 없음')}</h1><p class="lead">적는 대로 자동 저장돼요.</p></div></div>
    <div class="form" data-vendor="${v.id}">
      <div class="seg" role="group" aria-label="상태"><button data-act="setOk" data-ok="" aria-pressed="${!v.ok}">후보</button><button class="yes" data-act="setOk" data-ok="1" aria-pressed="${!!v.ok}">확정</button></div>
      ${input({ key: 'name', label: '이름', type: 'text', ph: '업체나 장소 이름' })}
      ${input({ key: 'place', label: '장소', type: 'text', ph: '주소나 위치' })}
      <label>사이트 주소<input data-key="link" inputmode="url" autocapitalize="off" autocomplete="off" value="${esc(v.link)}" placeholder="홈페이지, 인스타그램, 네이버 지도 등"></label>
      <div id="siteSlot">${siteSlot(v)}</div>
      ${c.fields.map(input).join('')}
      <p class="sum-line"><span>예상 합계</span><b class="num" id="sum">${won(totalOf(v))}</b></p>
    </div>
    <h2>결제</h2><div class="form" data-vendor="${v.id}">
      ${input({ key: 'paid', label: '지금까지 낸 돈 (계약금 포함)', type: 'money' })}${input({ key: 'due', label: '잔금 내는 날', type: 'date' })}</div>
    <h2>연락처와 메모</h2><div class="form" data-vendor="${v.id}">
      ${input({ key: 'phone', label: '전화번호', type: 'tel' })}
      <label>메모<textarea data-key="memo" placeholder="상담 내용, 분위기, 좋았던 점과 아쉬운 점">${esc(v.memo)}</textarea></label></div>
    <div class="row-btns"><a class="btn" href="#/c/${c.id}">완료</a>
      ${v.phone ? `<a class="btn line" href="tel:${esc(v.phone)}">전화하기</a>` : ''}
      ${isNew ? '' : `<button class="btn danger" data-act="delVendor" data-id="${v.id}">삭제</button>`}</div></div>`;
}

function todoView() {
  const w = weddingWhen();
  const done = state.tasks.filter((t) => t.done).length;
  return `<div class="page"><div class="head"><div><h1>할 일</h1><p class="lead">${state.tasks.length}개 중 ${done}개 끝냈어요.${w ? '' : ' 예식 날짜를 정하면 언제까지 할지 날짜로 보여요.'}</p></div></div>
    <form class="add" data-form="addTask"><input name="text" aria-label="새 할 일" placeholder="할 일 적기" maxlength="80" required>
      <select name="days" aria-label="시기">${PHASES.map((p) => `<option value="${p.days}" ${p.days === 90 ? 'selected' : ''}>${p.label}</option>`).join('')}</select><button class="btn">추가</button></form>
    ${PHASES.map((p) => {
      const ts = state.tasks.filter((t) => t.days === p.days);
      if (!ts.length) return '';
      let due = '';
      if (w) {
        const d = dayStart(toDate(w));
        d.setDate(d.getDate() - p.days);
        const late = d < dayStart(new Date()) && ts.some((t) => !t.done);
        due = `<span class="${late ? 'late' : ''}">${d.toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' })}${late ? ' 지남' : '까지'}</span>`;
      }
      return `<h2 class="phase">${p.label}${due}</h2><ul class="list">${ts.map((t) => `<li class="task"><label><input type="checkbox" data-task="${t.id}" ${t.done ? 'checked' : ''}><span>${esc(t.text)}</span></label><button data-act="delTask" data-id="${t.id}" aria-label="${esc(t.text)} 삭제">×</button></li>`).join('')}</ul>`;
    }).join('')}</div>`;
}

function budgetView() {
  const m = money();
  const base = Math.max(state.budget, m.total, m.paid, 1);
  const diff = state.budget - m.total;
  const rows = cats().map((c) => {
    const vs = vendorsOf(c.id);
    if (!vs.length) return '';
    const ok = vs.filter((v) => v.ok);
    let right;
    if (ok.length) {
      const t = ok.reduce((s, v) => s + totalOf(v), 0);
      const p = ok.reduce((s, v) => s + (v.paid || 0), 0);
      right = `<strong>${won(t)}</strong><small>${t > p ? `${won(t - p)} 남음` : '모두 냄'}</small>`;
    } else {
      const ts = vs.map(totalOf).filter(Boolean);
      const lo = Math.min(...ts), hi = Math.max(...ts);
      right = `<small>${!ts.length ? '비용 미입력' : lo === hi ? won(lo) : `${won(lo)} ~ ${won(hi)}`}</small><small>아직 후보</small>`;
    }
    return `<li><a class="item" href="#/c/${c.id}"><strong>${esc(c.name)}</strong><span class="right num">${right}</span></a></li>`;
  }).join('');
  return `<div class="page"><div class="head"><h1>예산</h1></div>
    <p class="lead">확정한 곳의 비용 합계</p><p class="total num">${won(m.total)}</p>
    <div class="bar" aria-hidden="true"><i class="paid" style="width:${m.paid / base * 100}%"></i><i class="left" style="width:${m.left / base * 100}%"></i></div>
    <p class="key num"><span><i class="paid"></i>낸 돈 ${won(m.paid)}</span><span><i class="left"></i>낼 돈 ${won(m.left)}</span>
      ${state.budget ? (diff >= 0 ? `<span>예산까지 ${won(diff)} 여유</span>` : `<span class="over">예산보다 ${won(-diff)} 초과</span>`) : ''}</p>
    <h2>전체 예산</h2><div class="form"><label>둘이 정한 총예산<span class="unit"><input data-setting="budget" data-num inputmode="numeric" autocomplete="off" value="${state.budget ? comma(state.budget) : ''}" placeholder="0"><span>원</span></span></label></div>
    <h2>항목별</h2>${rows ? `<ul class="list">${rows}</ul>` : `<div class="empty-box"><strong>아직 적은 비용이 없어요</strong><p>준비 항목에 후보를 추가하면 여기에 모여요.</p><a class="btn" href="#/items">준비 항목 보기</a></div>`}</div>`;
}

function settingsView() {
  const v = weddingVenue();
  return `<div class="page"><a class="back" href="#/">‹ 홈</a><div class="head"><h1>설정</h1></div>
    <h2>예식 날짜</h2><div class="form">${v ? `<p>${when(v.when)}</p><p class="lead">확정한 예식장의 일시를 따라가요. 바꾸려면 <a href="#/v/${v.id}" style="text-decoration:underline">${esc(v.name || '예식장')} 정보</a>에서 고치세요.</p>`
      : `<label>예식일<input type="date" data-setting="date" value="${esc(state.date)}"></label><p class="lead">예식장을 확정하면 그 일시로 자동으로 바뀌어요.</p>`}</div>
    <h2>첫 화면 사진</h2><div class="form"><p class="lead" style="margin:0">사진이나 동영상 한 개를 올릴 수 있어요. 동영상은 소리 없이 반복 재생돼요.</p>
      ${bgMedia ? `<div class="photo-set"><div class="media-slot" aria-hidden="true"></div><label>보이는 위치 (위 ↔ 아래)<input type="range" min="0" max="100" data-setting="bgY" value="${state.bgY}"></label></div>` : ''}
      <div class="row-btns" style="margin:0"><button class="btn" data-act="pickBg">${bgMedia ? '사진 바꾸기' : '사진·동영상 올리기'}</button>${bgBlob ? '<button class="btn danger" data-act="delBg">사진 지우기</button>' : ''}</div></div>
    <h2>둘이 같이 쓰기</h2>${syncView()}
    <h2>백업</h2><div class="form"><p class="lead">${sync ? '백업을 불러오면 이 휴대폰과 상대 휴대폰의 내용이 모두 백업한 때로 바뀌어요.' : '내용은 이 기기에만 저장돼요. 앱이나 사이트 데이터를 지우면 함께 사라지니 가끔 백업해 두세요. 불러오면 지금 있는 내용은 바뀌어요.'} 첫 화면 사진은 들어가지 않아요.</p>
      <div class="row-btns" style="margin:0"><button class="btn" data-act="backup">백업 파일 저장</button><button class="btn line" data-act="pickRestore">백업 불러오기</button></div></div></div>`;
}
const missing = () => `<div class="page"><h1>찾을 수 없어요</h1><p class="lead">삭제된 내용일 수 있어요.</p><div class="row-btns"><a class="btn" href="#/items">준비 항목으로</a></div></div>`;

const ICONS = {
  home: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>', items: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  todo: '<path d="M4 12l5 5L20 6"/>', budget: '<path d="M3 7h18v12H3zM3 11h18M7 15h4"/>',
};
function render(keepScroll) {
  const [, page = '', id] = location.hash.split('/');
  if (page !== 'new') draft = null;
  let tab = 'items';
  if (page === '') { tab = 'home'; view.innerHTML = homeView(); }
  else if (page === 'c') view.innerHTML = categoryView(id);
  else if (page === 'v') view.innerHTML = vendorView(state.vendors.find((v) => v.id === id), false);
  else if (page === 'new' && catOf(id)) {
    if (draft?.cat !== id) draft = { id: uid(), cat: id, ok: false };
    view.innerHTML = vendorView(draft, true);
  } else if (page === 'todo') { tab = 'todo'; view.innerHTML = todoView(); }
  else if (page === 'budget') { tab = 'budget'; view.innerHTML = budgetView(); }
  else if (page === 'settings') { tab = 'home'; view.innerHTML = settingsView(); }
  else view.innerHTML = itemsView();

  placeMedia();
  const onPhoto = page === '' && !!bgMedia;
  document.body.classList.toggle('is-home', page === '');
  document.body.classList.toggle('on-photo', onPhoto);
  window.SsungApp?.setOnPhoto?.(onPhoto); // 안드로이드 앱: 위쪽 시계 글자색
  $('#tabs').innerHTML = [['home', '홈', ''], ['items', '준비 항목', 'items'], ['todo', '할 일', 'todo'], ['budget', '예산', 'budget']]
    .map(([k, label, path]) => `<a href="#/${path}" ${k === tab ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[k]}</svg>${label}</a>`).join('');
  if (!keepScroll) { scrollTo(0, 0); view.focus({ preventScroll: true }); }
}

/* ---------- 배경 ---------- */
let bgMedia = null; // { el, url } 첫 화면과 설정의 사진 자리(.media-slot)에 옮겨 가며 씁니다.
function placeMedia() {
  const slot = $('.media-slot');
  if (!bgMedia) return;
  bgMedia.el.style.objectPosition = `50% ${state.bgY}%`;
  if (slot) slot.replaceChildren(bgMedia.el);
  if (bgMedia.el.tagName === 'VIDEO') { if (slot) bgMedia.el.play().catch(() => {}); else bgMedia.el.pause(); }
}
function makeMedia(blob) {
  return new Promise((ok, no) => {
    const url = URL.createObjectURL(blob);
    const isVideo = blob.type.startsWith('video/');
    const el = document.createElement(isVideo ? 'video' : 'img');
    const fail = () => { URL.revokeObjectURL(url); no(new Error('unsupported')); };
    const timer = setTimeout(fail, 20000);
    el.onerror = () => { clearTimeout(timer); fail(); };
    // 아이폰은 재생 전에는 영상 본문을 읽지 않으므로 정보(metadata)까지만 기다립니다.
    el[isVideo ? 'onloadedmetadata' : 'onload'] = () => {
      clearTimeout(timer);
      if (isVideo && !el.videoWidth) return fail();
      ok({ el, url });
    };
    if (isVideo) Object.assign(el, { muted: true, loop: true, playsInline: true, preload: 'auto' });
    else el.alt = '';
    el.src = url;
    if (isVideo) el.load();
  });
}
function useMedia(media) {
  if (bgMedia) { bgMedia.el.remove(); URL.revokeObjectURL(bgMedia.url); }
  bgMedia = media;
}
async function setBg(file) {
  if (!file.type) { // 휴대폰 사진첩이 파일 종류를 알려 주지 않을 때
    const ext = file.name.split('.').pop().toLowerCase();
    const type = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' }[ext];
    if (type) file = new File([file], file.name, { type });
  }
  if (!/^(image|video)\//.test(file.type)) return toast('사진이나 동영상 파일을 골라 주세요.');
  let media;
  try { media = await makeMedia(file); } catch {
    return toast('이 파일은 이 브라우저에서 열 수 없어요. JPG, PNG 사진이나 MP4 동영상으로 올려 주세요.');
  }
  try { await kvSet('bg', file); } catch (e) {
    console.error(e);
    URL.revokeObjectURL(media.url);
    return toast('사진을 저장하지 못했어요. 더 작은 파일로 해 보세요.');
  }
  bgBlob = file;
  state.bgY = 50;
  save();
  useMedia(media);
  photoChanged();
  render(true);
  toast('첫 화면 사진을 바꿨어요.');
}

/* ---------- 알림 ---------- */
let toastTimer;
function toast(msg, undo) {
  const box = $('#toast');
  box.textContent = msg;
  if (undo) {
    const b = document.createElement('button');
    b.textContent = '되돌리기';
    b.onclick = () => { box.classList.remove('on'); undo(); };
    box.append(b);
  }
  box.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('on'), undo ? 8000 : 4000);
}
function changeWithUndo(msg, change) {
  const before = flatOf(state);
  change();
  const undo = differences(flatOf(state), before);
  save();
  toast(msg, () => { applyChanges(undo); save(); render(true); }); // 그 사이 상대가 고친 다른 칸은 건드리지 않습니다.
}

/* ---------- 동작 ---------- */
const editing = (el) => {
  const id = el.closest('[data-vendor]').dataset.vendor;
  return state.vendors.find((v) => v.id === id) || (draft?.id === id ? draft : null);
};
function keep(v) { // 새 후보는 처음 바뀔 때 목록에 넣습니다.
  if (!state.vendors.includes(v)) state.vendors.push(v);
  save();
}
const actions = {
  pickBg: () => $('#bgFile').click(),
  pickRestore: () => $('#restoreFile').click(),
  shareCode,
  stopSync,
  async delBg() { await kvSet('bg', null); bgBlob = null; useMedia(null); photoChanged(); render(true); toast('첫 화면 사진을 지웠어요.'); },
  setOk(b) {
    const v = editing(b);
    if (!v) return;
    v.ok = !!b.dataset.ok;
    let msg = '';
    if (v.ok && catOf(v.cat).single) {
      for (const o of vendorsOf(v.cat)) if (o !== v && o.ok) { o.ok = false; msg = `먼저 확정했던 곳은 후보로 바꿨어요: ${o.name || '이름 없음'}`; }
    }
    keep(v);
    b.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    if (msg) toast(msg);
  },
  delVendor(b) {
    const v = state.vendors.find((x) => x.id === b.dataset.id);
    changeWithUndo('삭제했어요.', () => { state.vendors = state.vendors.filter((x) => x !== v); });
    location.hash = `#/c/${v.cat}`;
  },
  delCat(b) {
    const id = b.dataset.id;
    changeWithUndo('항목과 그 안의 후보를 삭제했어요.', () => {
      state.custom = state.custom.filter((c) => c.id !== id);
      state.vendors = state.vendors.filter((v) => v.cat !== id);
      delete state.links[id];
    });
    location.hash = '#/items';
  },
  delLink(b) {
    const { cat, id } = b.dataset;
    changeWithUndo('사이트를 삭제했어요.', () => { state.links[cat] = state.links[cat].filter((l) => l.id !== id); });
    render(true);
  },
  delTask(b) {
    changeWithUndo('할 일을 삭제했어요.', () => { state.tasks = state.tasks.filter((t) => t.id !== b.dataset.id); });
    render(true);
  },
  async backup() {
    const d = new Date();
    const name = `ssungssom-backup-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
    const text = JSON.stringify({ app: 'ssung-ssom', state }, null, 2);
    if (window.SsungApp) return window.SsungApp.saveBackup(name, text); // 안드로이드 앱
    const file = new File([text], name, { type: 'application/json' });
    // 휴대폰에서는 되면 공유 창(카톡, 파일에 저장 등)을 엽니다.
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    const url = URL.createObjectURL(file);
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  },
};
async function restore(file) {
  let next;
  try {
    const j = JSON.parse(await file.text());
    const s = j.state;
    const known = new Set([...CATEGORIES, ...s.custom].map((c) => c.id));
    const idOk = (x) => /^[a-z0-9]+$/i.test(x.id);
    if (j.app !== 'ssung-ssom' || !s.vendors.every((v) => idOk(v) && known.has(v.cat)) || !s.custom.every(idOk) || !s.tasks.every(idOk)) throw new Error('bad file');
    next = { ...freshState(), ...s, bgId: state.bgId };
    if (!Object.values(next.links).every(Array.isArray)) throw new Error('bad links');
  } catch { return toast('이 앱의 백업 파일이 아니에요. 다른 파일을 골라 주세요.'); }
  changeWithUndo('백업 내용으로 바꿨어요.', () => { state = next; });
  render(true);
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b) actions[b.dataset.act](b);
});
document.addEventListener('input', (e) => {
  const el = e.target;
  const value = 'num' in el.dataset ? Number(el.value.replace(/\D/g, '').slice(0, 12)) : el.value;
  if (el.dataset.key) {
    const v = editing(el);
    if (!v) return;
    v[el.dataset.key] = value;
    keep(v);
    $('#sum').textContent = won(totalOf(v));
    if (el.dataset.key === 'link') $('#siteSlot').innerHTML = siteSlot(v);
  } else if (el.dataset.setting) {
    state[el.dataset.setting] = el.type === 'range' ? Number(value) : value;
    save();
    if (el.dataset.setting === 'bgY') bgMedia.el.style.objectPosition = `50% ${state.bgY}%`;
  } else if (el.dataset.task) {
    state.tasks.find((t) => t.id === el.dataset.task).done = el.checked;
    save();
  }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if ('num' in el.dataset) { const n = Number(el.value.replace(/\D/g, '').slice(0, 12)); el.value = n ? comma(n) : ''; }
  if (el.dataset.task) { render(true); $(`[data-task="${el.dataset.task}"]`)?.focus({ preventScroll: true }); }
  // 바로 다른 버튼을 누른 경우 그 클릭이 먼저 처리되도록 조금 늦게 다시 그립니다.
  if (el.dataset.setting === 'budget') setTimeout(() => render(true), 250);
  if (el.type === 'file' && el.files[0]) {
    const file = el.files[0];
    if (el.id === 'bgFile') setBg(file); else restore(file);
    el.value = '';
  }
});
document.addEventListener('submit', (e) => {
  e.preventDefault();
  const data = new FormData(e.target);
  if (e.target.dataset.form === 'addCat') {
    const name = data.get('name').trim();
    if (!name) return;
    const id = 'x' + uid();
    state.custom.push({ id, name });
    save();
    location.hash = `#/c/${id}`;
  } else if (e.target.dataset.form === 'addLink') {
    const url = siteUrl(data.get('url'));
    if (!url) return toast('사이트 주소를 확인해 주세요. 예: naver.com');
    const cat = e.target.dataset.cat;
    (state.links[cat] ||= []).push({ id: uid(), name: data.get('name').trim(), url });
    save();
    render(true);
    toast('사이트를 추가했어요.');
  } else if (e.target.dataset.form === 'joinSync') {
    startJoin(data.get('code'));
  } else {
    const text = data.get('text').trim();
    if (!text) return;
    state.tasks.push({ id: uid(), days: Number(data.get('days')), text, done: false });
    save();
    render(true);
    toast('할 일을 추가했어요.');
  }
});
addEventListener('hashchange', () => render());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (document.body.classList.contains('is-home')) render(true); // 날짜가 바뀌었으면 D-day도 새로 계산하고, 멈춘 영상을 다시 재생
});
if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !window.SsungApp) navigator.serviceWorker.register('sw.js').catch(console.error);

(async function start() {
  document.body.classList.toggle('native', !!window.SsungApp);
  try {
    const saved = await kvGet('state');
    if (saved) state = { ...freshState(), ...saved }; else await save();
    bgBlob = (await kvGet('bg')) || null;
    if (bgBlob) await makeMedia(bgBlob).then(useMedia, console.error);
    navigator.storage?.persist?.().catch(() => {});
    await startSync(!!saved); // 내용을 제대로 불러왔을 때만
  } catch (e) {
    console.error(e);
    toast('저장된 내용을 일부 불러오지 못했어요.');
  }
  render();
})();
