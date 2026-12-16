// 둘이 같이 쓰기: 연결 코드를 넣은 휴대폰끼리 내용과 첫 화면 사진을 맞춥니다(Firebase 실시간 데이터베이스의 REST 주소 사용).
// 연결하지 않으면 아무것도 보내지 않습니다. 연결 코드는 비밀번호와 같으므로 이 파일이나 GitHub에 적지 않습니다.
//
// 합치는 방법: 내용을 'v/후보id/name' 같은 칸으로 나누고, 서버에서 마지막으로 본 값(tree)과 달라진 칸만 주고받습니다.
//  - 서로 다른 칸을 고치면 둘 다 남고, 같은 칸을 고치면 나중에 올라간 것이 남습니다.
//  - 한쪽이 지운 후보는 양쪽에서 지워집니다.
'use strict';

const SHARED = { date: '', budget: 0, bgY: 50, bgId: '' };
const SAFE_KEY = /^(?!__proto__$)[A-Za-z0-9_]{1,60}$/;
const VIDEO_LIMIT = 40 * 1024 * 1024;
const CHUNK = 4 * 1024 * 1024; // base64 글자 수. 4의 배수라서 조각마다 따로 풀 수 있습니다.
let sync = null; // { url, code, joined, tree, acked, photo, photoDirty } - 기기 저장소의 'sync'에 보관
let syncStatus = '';

const saveSync = () => kvSet('sync', sync).catch(console.error);
const unique = (...lists) => new Set(lists.flatMap(Object.keys));

/* ---------- 내용 ↔ 칸 ---------- */
function flatOf(s) {
  const out = {};
  const put = (path, o) => {
    for (const [k, v] of Object.entries(o)) {
      if (k !== 'id' && SAFE_KEY.test(k) && (typeof v === 'number' || v === true || (typeof v === 'string' && v))) out[`${path}/${k}`] = v;
    }
  };
  put('m', Object.fromEntries(Object.keys(SHARED).map((k) => [k, s[k]])));
  for (const c of s.custom) put(`c/${c.id}`, c);
  for (const v of s.vendors) put(`v/${v.id}`, v);
  for (const t of s.tasks) put(`t/${t.id}`, t);
  for (const [cat, list] of Object.entries(s.links)) for (const l of list) put(`l/${l.id}`, { ...l, cat });
  return out;
}
const taskOrder = (t) => { const i = DEFAULT_TASKS.findIndex(([, text]) => text === t.text); return i < 0 ? 999 : i; };
const byId = (a, b) => (a.id < b.id ? -1 : 1); // id는 만든 시각으로 시작하므로 만든 순서가 됩니다.
// 꼭 있어야 할 값이 빠진 것(상대가 지운 뒤 남은 조각 등)은 버립니다.
function settle(s, links) {
  s.custom = s.custom.filter((c) => c.name).sort(byId);
  const known = new Set([...CATEGORIES, ...s.custom].map((c) => c.id));
  s.vendors = s.vendors.filter((v) => known.has(v.cat)).sort(byId);
  s.tasks = s.tasks.filter((t) => t.text).sort((a, b) => taskOrder(a) - taskOrder(b) || byId(a, b));
  s.links = {};
  for (const l of links.filter((x) => known.has(x.cat) && x.url).sort(byId)) (s.links[l.cat] ||= []).push(l);
  return s;
}
function stateOf(tree) {
  const rows = (kind) => Object.entries(tree[kind] || {}).filter(([id, o]) => SAFE_KEY.test(id) && o && typeof o === 'object').map(([id, o]) => ({ ...o, id }));
  return settle({ ...SHARED, ...tree.m, custom: rows('c'), vendors: rows('v'), tasks: rows('t') }, rows('l'));
}
const seen = () => { // 서버에 있다고 알고 있는 값
  const flat = sync.tree.m || sync.tree.t || sync.tree.v ? flatOf(stateOf(sync.tree)) : {};
  for (const [k, v] of Object.entries(sync.acked)) if (v === null) delete flat[k]; else flat[k] = v;
  return flat;
};
// 바뀐 칸만 지금 내용에 반영합니다. 편집 중인 후보 객체는 새로 만들지 않고 그대로 고칩니다.
function applyChanges(changes) {
  const links = Object.entries(state.links).flatMap(([cat, list]) => list.map((l) => Object.assign(l, { cat })));
  const lists = { c: state.custom, v: state.vendors, t: state.tasks, l: links };
  for (const [path, value] of Object.entries(changes)) {
    const [kind, id, key] = path.split('/');
    if (kind === 'm') { if (id in SHARED) state[id] = value ?? SHARED[id]; continue; }
    let row = lists[kind].find((x) => x.id === id);
    if (!row) { if (value == null) continue; lists[kind].push(row = { id }); }
    if (value == null) delete row[key]; else row[key] = value;
  }
  settle(state, links);
}
function differences(from, to) {
  const out = {};
  for (const k of unique(from, to)) if (from[k] !== to[k]) out[k] = to[k] ?? null;
  return out;
}

/* ---------- 받기 ---------- */
function setAt(tree, parts, value) {
  if (!parts.length) return value && typeof value === 'object' ? value : {};
  if (!parts.every((p) => SAFE_KEY.test(p))) return tree;
  let o = tree;
  for (const p of parts.slice(0, -1)) o = o[p] && typeof o[p] === 'object' ? o[p] : (o[p] = {});
  if (value === null) delete o[parts.at(-1)]; else o[parts.at(-1)] = value;
  return tree;
}
function receive(type, path, data) {
  const at = path.split('/').filter(Boolean);
  const whole = type === 'put' && !at.length;
  let next = whole ? null : structuredClone(sync.tree);
  if (type === 'put') next = setAt(next, at, data);
  else for (const [k, v] of Object.entries(data || {})) next = setAt(next, [...at, ...k.split('/')], v);

  // 공유 저장소가 통째로 비었으면 "모두 지움"으로 받지 않고 내 내용을 다시 올립니다.
  if (!sync.joined || (whole && !data)) { if (whole) join(next); return; }
  const before = whole ? seen() : flatOf(stateOf(sync.tree));
  const now = flatOf(stateOf(next));
  const mine = flatOf(state);
  const changes = {};
  // 내가 고치고 아직 못 올린 칸은 내 것을 남깁니다.
  for (const k of unique(before, now)) if (before[k] !== now[k] && mine[k] === before[k]) changes[k] = now[k];
  sync.tree = next;
  for (const k of Object.keys(sync.acked)) if (whole || (now[k] ?? null) === sync.acked[k]) delete sync.acked[k];
  finishReceive(changes);
}
function finishReceive(changes) {
  if (Object.keys(changes).length) {
    applyChanges(changes);
    showRemote();
  }
  save(); // 내용을 먼저, 서버 값을 나중에 저장해야 중간에 꺼져도 옛 내용을 다시 올리지 않습니다.
  saveSync();
  syncPhoto();
}
// 처음 연결할 때: 양쪽 후보는 모두 남기고, 날짜·예산·사진과 겹치는 것은 먼저 연결한 쪽을 따릅니다.
function join(next) {
  const theirs = stateOf(next);
  const flat = next.m || next.t || next.v ? flatOf(theirs) : {};
  const done = new Set();
  state.bgId = '';
  if (Object.keys(flat).length) {
    for (const c of [...state.custom]) {
      const same = theirs.custom.find((x) => x.name === c.name && x.id !== c.id);
      if (!same) continue;
      for (const v of state.vendors) if (v.cat === c.id) v.cat = same.id;
      state.links[same.id] = state.links[c.id] || [];
      delete state.links[c.id];
      state.custom = state.custom.filter((x) => x !== c);
    }
    state.tasks = state.tasks.filter((t) => {
      const same = theirs.tasks.some((x) => x.text === t.text);
      if (same && t.done) done.add(t.text);
      return !same && (t.done || taskOrder(t) === 999);
    });
    for (const [cat, list] of Object.entries(state.links)) state.links[cat] = list.filter((l) => !theirs.links[cat]?.some((x) => x.url === l.url));
    for (const c of CATEGORIES.filter((x) => x.single)) {
      if (theirs.vendors.some((v) => v.cat === c.id && v.ok)) for (const v of state.vendors) if (v.cat === c.id) v.ok = false;
    }
    applyChanges(flat);
    for (const t of state.tasks) if (done.has(t.text)) t.done = true;
  }
  Object.assign(sync, { joined: true, tree: next, acked: {}, photo: '', photoDirty: !state.bgId && !!bgBlob });
  finishReceive({});
  render(true);
  toast('연결했어요. 이제 서로 고친 내용이 함께 바뀌어요.');
}

/* ---------- 보내기 ---------- */
let pushTimer, pushing = false;
function syncSoon(ms = 600) {
  if (!sync?.joined) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(push, ms);
}
async function push() {
  clearTimeout(pushTimer);
  if (!sync?.joined || pushing) return;
  const target = sync;
  const patch = differences(seen(), flatOf(state));
  if (!Object.keys(patch).length) return;
  const body = JSON.stringify(patch);
  pushing = true;
  let wait = 0;
  try {
    const res = await fetch(`${target.url}/d.json?print=silent`, { method: 'PATCH', body, keepalive: body.length < 15000 });
    if (!res.ok) { setStatus(res.status === 401 || res.status === 403 ? 'denied' : 'offline'); wait = 30000; } else if (sync === target) {
      Object.assign(target.acked, patch);
      setStatus('on');
      await saveSync();
    }
  } catch { setStatus('offline'); wait = 15000; }
  pushing = false;
  syncSoon(wait || 300); // 보내는 동안 더 고친 것이 있으면 이어서 보냅니다.
}

/* ---------- 연결 유지 ---------- */
let stream, streamTimer, lastBeat = 0;
function setStatus(s) {
  syncStatus = s;
  const el = $('#syncState');
  if (el) el.innerHTML = statusText();
}
const statusText = () => ({
  on: '<b>연결됨</b> 서로 고친 내용이 함께 바뀌어요.',
  offline: '<b>인터넷 연결을 기다리는 중</b> 지금 적는 내용은 연결되면 자동으로 보내요.',
  denied: '<b class="over">공유 저장소에 들어갈 수 없어요</b> 연결 코드나 저장소 규칙이 바뀌었는지 확인해 주세요.',
}[syncStatus] || '<b>연결하는 중</b>');
function listen() {
  clearTimeout(streamTimer);
  stream?.close();
  if (!sync) return;
  const es = stream = new EventSource(`${sync.url}/d.json`);
  lastBeat = Date.now();
  const on = (type, fn) => es.addEventListener(type, (e) => { if (stream === es) { lastBeat = Date.now(); fn(e); } });
  on('keep-alive', () => {});
  for (const type of ['put', 'patch']) on(type, (e) => {
    const { path, data } = JSON.parse(e.data);
    setStatus('on');
    receive(type, path, data);
  });
  on('cancel', () => { es.close(); setStatus('denied'); });
  es.onerror = async () => {
    if (stream !== es) return;
    setStatus('offline');
    if (es.readyState !== EventSource.CLOSED) return; // 브라우저가 스스로 다시 연결합니다.
    streamTimer = setTimeout(listen, 20000);
    if (await probe(sync.url) === 'denied' && stream === es) setStatus('denied');
  };
}
async function probe(url) {
  try {
    const res = await fetch(`${url}/d.json?shallow=true`);
    return res.ok ? 'ok' : res.status === 401 || res.status === 403 ? 'denied' : 'offline';
  } catch { return 'offline'; }
}
function wake() {
  if (!sync) return;
  if (!stream || stream.readyState === EventSource.CLOSED || Date.now() - lastBeat > 35000) listen();
  push();
  syncPhoto();
}
addEventListener('online', () => { if (sync) { listen(); push(); syncPhoto(); } });
document.addEventListener('visibilitychange', () => { if (document.hidden) push(); else wake(); });
setInterval(() => { if (sync && !document.hidden && Date.now() - lastBeat > 70000) listen(); }, 20000);

/* ---------- 연결 코드 ---------- */
// 코드 = 'SSOM-' + (저장소 주소 + 비밀 경로). 만드는 곳은 tools/share-setup.mjs
function readCode(text) {
  const m = String(text).match(/SSOM-([A-Za-z0-9_-]+)/);
  if (!m) return null;
  let host, room;
  try { [host, room] = atob(m[1].replace(/-/g, '+').replace(/_/g, '/')).split(' '); } catch { return null; }
  const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && /^localhost:\d+$/.test(host); // 개발할 때 시험용
  if (!/^[a-f0-9]{32,64}$/.test(room || '') || !(local || /^[a-z0-9-]+(\.[a-z0-9-]+)?\.(firebasedatabase\.app|firebaseio\.com)$/.test(host))) return null;
  return { code: m[0], url: `${local ? 'http' : 'https'}://${host}/ssungssom/${room}` };
}
async function startJoin(text) {
  const found = readCode(text);
  if (!found) return toast('연결 코드를 확인해 주세요. SSOM-으로 시작해요.');
  toast('연결하는 중이에요.');
  const ok = await probe(found.url);
  if (ok !== 'ok') return toast(ok === 'denied' ? '이 코드로는 들어갈 수 없어요. 코드를 다시 복사해 주세요.' : '연결하지 못했어요. 인터넷을 확인하고 다시 눌러 주세요.');
  sync = { ...found, joined: false, tree: {}, acked: {}, photo: '', photoDirty: false };
  await saveSync();
  syncStatus = '';
  listen();
  render(true);
}
async function stopSync() {
  await push();
  stream?.close();
  stream = sync = null;
  await kvSet('sync', null);
  render(true);
  toast('연결을 끊었어요. 적은 내용은 이 휴대폰에 그대로 있어요.');
}
async function shareCode() {
  const text = `27.09.04 앱을 같이 쓰는 연결 코드예요. 앱의 설정 > 둘이 같이 쓰기에 붙여 넣어 주세요.\n\n${sync.code}`;
  if (window.SsungApp?.shareText) return window.SsungApp.shareText(text);
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(text); toast('연결 코드를 복사했어요.'); } catch { toast('복사하지 못했어요.'); }
}
function syncView() {
  if (!sync) return `<form class="add-site" style="margin:0" data-form="joinSync"><p class="lead" style="grid-column:1/-1;margin:0">연결하면 한쪽에서 고친 내용과 첫 화면 사진이 상대 휴대폰에서도 바뀌어요. 양쪽의 후보는 모두 남고, 날짜와 예산, 사진은 먼저 연결한 휴대폰을 따라가요.</p>
    <input name="code" aria-label="연결 코드" placeholder="연결 코드 붙여넣기" autocapitalize="off" autocomplete="off" style="grid-column:auto" required><button class="btn">연결</button></form>`;
  return `<div class="form"><p id="syncState">${statusText()}</p><p class="lead" style="margin:0">연결 코드를 가진 사람은 내용을 보고 고칠 수 있어요. 상대에게만 보내세요.</p>
    <div class="row-btns" style="margin:0"><button class="btn" data-act="shareCode">연결 코드 보내기</button><button class="btn danger" data-act="stopSync">연결 끊기</button></div></div>`;
}

/* ---------- 첫 화면 사진 ---------- */
let photoBusy = false, photoTimer;
// 사진을 새로 올리거나 지웠을 때 app.js가 부릅니다.
function photoChanged() {
  if (!sync?.joined) return;
  if (bgBlob) sync.photoDirty = true;
  else {
    dropPhoto(state.bgId);
    state.bgId = sync.photo = '';
    sync.photoDirty = false;
    save();
  }
  saveSync();
  syncPhoto();
}
const photoPath = (bgId) => `${sync.url}/p/${bgId.split('|')[0]}`;
const dropPhoto = (bgId) => { if (bgId) fetch(`${photoPath(bgId)}.json?print=silent`, { method: 'DELETE' }).catch(() => {}); };
async function syncPhoto() {
  clearTimeout(photoTimer);
  if (!sync?.joined || photoBusy) return;
  const target = sync;
  if (!sync.photoDirty && state.bgId === sync.photo) return;
  photoBusy = true;
  let wait = 0;
  try { if (sync.photoDirty) await sendPhoto(target); else await takePhoto(target, state.bgId); } catch (e) { console.error(e); wait = 20000; }
  photoBusy = false;
  photoTimer = setTimeout(syncPhoto, wait);
}
async function shrink(blob) { // 사진은 휴대폰 화면에 충분한 크기의 JPG로 줄여 보냅니다.
  const { el, url } = await makeMedia(blob);
  const k = Math.min(1, 2200 / Math.max(el.naturalWidth, el.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(el.naturalWidth * k);
  c.height = Math.round(el.naturalHeight * k);
  c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('shrink'))), 'image/jpeg', 0.86));
}
async function sendPhoto(target) {
  const blob = bgBlob;
  const isVideo = blob.type.startsWith('video/');
  if (isVideo && blob.size > VIDEO_LIMIT) {
    Object.assign(target, { photoDirty: false, photo: state.bgId });
    saveSync();
    return toast('동영상이 40MB보다 커서 이 휴대폰에만 나와요. 짧은 동영상은 상대에게도 보여요.');
  }
  const out = isVideo ? blob : await shrink(blob);
  const b64 = await new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
    r.onerror = () => no(r.error);
    r.readAsDataURL(out);
  });
  const count = Math.ceil(b64.length / CHUNK);
  const bgId = `${uid()}|${count}|${out.type.split(';')[0]}`;
  for (let i = 0; i < count; i++) {
    const res = await fetch(`${target.url}/p/${bgId.split('|')[0]}/${i}.json?print=silent`, { method: 'PUT', body: JSON.stringify(b64.slice(i * CHUNK, (i + 1) * CHUNK)) });
    if (!res.ok) throw new Error(`photo ${res.status}`);
  }
  if (sync !== target) return;
  if (bgBlob !== blob) return dropPhoto(bgId); // 보내는 동안 다른 사진으로 바꿈
  const old = state.bgId;
  state.bgId = target.photo = bgId;
  target.photoDirty = false;
  save();
  await saveSync();
  await push();
  dropPhoto(old);
}
async function takePhoto(target, bgId) {
  let blob = null, media = null;
  if (bgId) {
    const [, count, type] = bgId.split('|');
    if (!/^(image|video)\/[\w.+-]+$/.test(type) || !(count > 0 && count < 50)) return void (target.photo = bgId);
    const parts = [];
    for (let i = 0; i < count; i++) {
      const res = await fetch(`${photoPath(bgId)}/${i}.json`);
      const text = res.ok ? await res.json() : null;
      if (typeof text !== 'string') throw new Error(`photo ${res.status}`);
      parts.push(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)));
    }
    blob = new Blob(parts, { type });
    try { media = await makeMedia(blob); } catch {
      target.photo = bgId;
      saveSync();
      return toast('상대가 올린 첫 화면 동영상은 이 휴대폰에서 열 수 없는 형식이에요.');
    }
  }
  if (sync !== target || state.bgId !== bgId || target.photoDirty) return media && URL.revokeObjectURL(media.url);
  await kvSet('bg', blob);
  bgBlob = blob;
  useMedia(media);
  target.photo = bgId;
  saveSync();
  showRemote();
}

/* ---------- 상대가 고친 내용을 화면에 보이기 ---------- */
let lastInput = 0, lastTouch = 0, viewTimer;
document.addEventListener('input', () => { lastInput = Date.now(); }, true);
document.addEventListener('pointerdown', () => { lastTouch = Date.now(); }, true);
// 글을 쓰거나 날짜를 고르는 중이면 끝난 뒤에 다시 그립니다.
function showRemote() {
  clearTimeout(viewTimer);
  const el = document.activeElement;
  const field = view.contains(el) && el.matches('input:not([type=checkbox]), textarea, select') ? el : null;
  const choosing = field && /^(date|datetime-local|select-one)$/.test(field.type);
  if (choosing || Date.now() - lastTouch < 700 || Date.now() - lastInput < (field ? 4000 : 400)) { viewTimer = setTimeout(showRemote, 500); return; }
  const same = field && (field.dataset.key ? `[data-key="${field.dataset.key}"]` : field.dataset.setting ? `[data-setting="${field.dataset.setting}"]` : field.name ? `form [name="${field.name}"]` : null);
  const range = field && field.type !== 'range' ? [field.selectionStart, field.selectionEnd] : null;
  const typed = [...view.querySelectorAll('form[data-form]')].map((f) => [f.dataset.form, [...new FormData(f)]]);
  render(true);
  for (const [name, values] of typed) for (const [k, v] of values) { const x = $(`form[data-form="${name}"] [name="${k}"]`); if (x) x.value = v; }
  const again = same && $(same);
  if (!again) return;
  again.focus({ preventScroll: true });
  if (range?.[0] != null) again.setSelectionRange(...range);
}

async function startSync(hasState) {
  sync = (await kvGet('sync')) || null;
  if (!sync) return;
  if (!hasState) sync.joined = false; // 내용만 사라졌다면 '모두 지움'으로 올리지 않고 처음부터 다시 맞춥니다.
  listen();
  push();
  syncPhoto();
}
