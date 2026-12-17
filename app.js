/* 通勤座席メモ：朝の電車で「どの列車の・何号車の・どのドアから乗れば座れたか」「どこで誰が降りたか」をためて、座りやすい乗り口を出す */
var APP_VERSION = '1.6.0';
document.getElementById('ver').textContent = 'v' + APP_VERSION;

var KEY_REC = 'commute-seat-records';
var KEY_LINES = 'commute-seat-lines';
var KEY_CONF = 'commute-seat-conf';
var KEY_DRAFT = 'commute-seat-draft';
var KEY_DIRTY = 'commute-seat-dirty';     // まだスプレッドシートへ送っていない記録の ID
var KEY_DELETED = 'commute-seat-deleted'; // 消したのをまだ伝えていない記録の ID
var DOW = ['日', '月', '火', '水', '木', '金', '土'];
var WHO_DEFAULT = ['会社員・男', '会社員・女', '学生', '高校生', '年配', '子連れ', 'その他'];   // v1.1.0 の「どんな人」（古い記録の表示用）
var SEX_DEFAULT = ['男', '女'];
var AGE_DEFAULT = ['10〜20代', '30代', '中年（40〜50代）', '高齢者'];
var JOB_DEFAULT = ['学生', '会社員', '無職', 'わからない'];
var FEAT_DEFAULT = ['帽子', 'メガネ', 'マスク', 'スーツ', '制服', '作業着', 'リュック', '荷物が多い', 'キャリーケース',
  'イヤホン', 'スマホを見ている', '寝ている', '本・新聞', '杖', 'ベビーカー・子連れ'];

function $(id) { return document.getElementById(id); }
function load(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
function save(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function pad(n) { return (n < 10 ? '0' : '') + n; }
function toast(msg) { var t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(function () { t.classList.remove('show'); }, 2200); }
function uniq(arr) { var o = {}, out = []; arr.forEach(function (v) { if (v && !o[v]) { o[v] = 1; out.push(v); } }); return out; }
function splitList(s) { return uniq(String(s || '').split(/[、,，\s]+/).map(function (x) { return x.trim(); })); }

var records = load(KEY_REC, []);
var lines = load(KEY_LINES, {});      // { 路線名: { cars, doors, note } }
var conf = load(KEY_CONF, {});        // { stations: [...], first: 'front'|'rear'|'', who: [...], memo: { 駅: '自分のメモ' } }
if (!conf.stations || !conf.stations.length) conf.stations = STATION_DEFAULT.slice();
if (!conf.sexes || !conf.sexes.length) conf.sexes = SEX_DEFAULT.slice();
if (!conf.ages || !conf.ages.length) conf.ages = AGE_DEFAULT.slice();
if (!conf.jobs || !conf.jobs.length) conf.jobs = JOB_DEFAULT.slice();
if (!conf.feats || !conf.feats.length) conf.feats = FEAT_DEFAULT.slice();
if (!conf.memo) conf.memo = {};
if (!lines[LINE_DEFAULT]) lines[LINE_DEFAULT] = { cars: 10, doors: 4, note: '' };
function saveConf() { save(KEY_CONF, conf); }

function lineConf(name) {
  var c = lines[name] || {};
  return { cars: c.cars || 10, doors: c.doors || 4, note: c.note || '', ends: c.ends || 3, mids: c.mids || 7 };
}

/* ---------- 座席の図 ----------
 * 車両を上から見た形。上が前（進行方向）。左の列・右の列とも、前の端から 端の席 → ドア1 → ドアの間の席 → ドア2 … → 後ろの端の席。
 * 番号は左の列の前から 1・2・3…、続けて右の列の前から。席が決まると近いドアも決まる */
function seatPlan(c) {
  var benches = [c.ends];
  for (var i = 1; i < c.doors; i++) benches.push(c.mids);
  benches.push(c.ends);
  var per = benches.reduce(function (a, b) { return a + b; }, 0), seats = {};
  [0, 1].forEach(function (side) {
    var no = side * per;
    benches.forEach(function (m, b) {
      for (var j = 0; j < m; j++) {
        no++;
        var door = b === 0 ? 1 : b === benches.length - 1 ? c.doors : (j < m / 2 ? b : b + 1);
        seats[no] = { no: no, side: side, bench: b, j: j, door: door };
      }
    });
  });
  return { benches: benches, per: per, total: per * 2, seats: seats };
}
function seatDoor(c, no) { var s = seatPlan(c).seats[no]; return s ? s.door : null; }
/* 席ごとの空きやすさ。乗った駅の次の駅で降りた人 3 点、2 駅目 2 点、それより先 1 点（早く空く席ほど高い） */
function offPoint(o) {
  var d = stIndex(o.station) - stIndex(o.from);
  if (stIndex(o.station) < 0 || stIndex(o.from) < 0 || d < 1) return 1;
  return d === 1 ? 3 : d === 2 ? 2 : 1;
}
function seatHeat(offs) {
  var h = { pts: {}, n: {}, max: 0 };
  offs.forEach(function (o) {
    if (!o.seat) return;
    h.pts[o.seat] = (h.pts[o.seat] || 0) + offPoint(o);
    h.n[o.seat] = (h.n[o.seat] || 0) + 1;
    if (h.pts[o.seat] > h.max) h.max = h.pts[o.seat];
  });
  h.max = Math.max(h.max, 6);   // 記録が少ないうちは 1 回見ただけの席を赤にしない（赤は 4 点から・黄は 2 点から）
  return h;
}
var HEAT_LEGEND = '<div class="hotlegend"><span class="seat hot3">赤</span>よく空く <span class="seat hot2">黄</span>ときどき空く <span class="seat hot1">薄</span>たまに空く' +
  '<div>点：乗った駅の次の駅で降りた人 3・2 駅目 2・それより先 1 を足す（1 回見ただけでは赤にならない）。「n人」は降りた人数。</div></div>';
function seatText(o) {
  if (o.seat) return o.seat + '番席';
  return o.door ? o.door + 'ドアのそば' : '';
}
/* o = { seat, door, hot: seatHeat() の結果, taken: {番号: 1} } */
function seatDiagram(c, o) {
  var P = seatPlan(c), hot = o.hot || { pts: {}, n: {}, max: 0 }, taken = o.taken || {};
  function cell(no) {
    var p = hot.pts[no] || 0, n = hot.n[no] || 0, cls = 'seat' + (o.seat === no ? ' on' : '') + (taken[no] ? ' taken' : '');
    if (p && o.seat !== no) cls += p >= hot.max * 2 / 3 ? ' hot3' : p >= hot.max / 3 ? ' hot2' : ' hot1';
    return '<button type="button" class="' + cls + '" data-seat="' + no + '">' + no + (n ? '<small>' + n + '人</small>' : '') + (taken[no] ? '<small>👤</small>' : '') + '</button>';
  }
  var h = '<div class="car"><div class="cend">左の列</div><div class="cend">▲ 前</div><div class="cend">右の列</div>';
  var noL = 0, noR = P.per;
  P.benches.forEach(function (m, b) {
    if (b > 0) h += '<div class="dgap"></div><button type="button" class="dbtn' + (o.door === b && !o.seat ? ' on' : o.door === b ? ' near' : '') + '" data-door="' + b + '">🚪 ドア ' + b + '</button><div class="dgap"></div>';
    for (var j = 0; j < m; j++) { noL++; noR++; h += cell(noL) + '<div class="aisle"></div>' + cell(noR); }
  });
  return h + '<div class="cend"></div><div class="cend">▼ 後ろ</div><div class="cend"></div></div>';
}

/* ---------- 降りた人の特徴（チェックボックス） ----------
 * v1.4.0 から o.tags（チェックしたものぜんぶ）。前の版の sex・age・job・feat もここに読みかえる */
function tagsOf(o) {
  if (o.tags) return o.tags;
  return [o.sex, o.age, o.job, o.feat].filter(function (x) { return x; });
}
function tagGroups() {
  return [['性別', conf.sexes], ['年齢層', conf.ages], ['職業', conf.jobs], ['特徴', conf.feats]];
}
/* スプレッドシートの「性別」「年齢層」…の列にも入るように、チェックから昔の欄を作る */
function fillCompat(o, c) {
  var t = o.tags || [], used = {};
  function pick(list) { return t.filter(function (x) { if (list.indexOf(x) >= 0) { used[x] = 1; return true; } return false; }).join('・'); }
  o.sex = pick(conf.sexes); o.age = pick(conf.ages); o.job = pick(conf.jobs);
  o.feat = t.filter(function (x) { return !used[x]; }).join('・');
  if (o.seat && c) o.door = seatDoor(c, o.seat);
  return o;
}

/* 降りた人の入力（記録の画面と「なおす」画面で同じもの）。st が中身、ctx = { c, stations, taken, onChange } */
function renderOffForm(box, st, ctx) {
  var c = ctx.c;
  var h = '<div class="sub">号車</div><div class="grid">' + nums(c.cars).map(function (v) {
    return '<button type="button" data-car="' + v + '"' + (st.car === v ? ' class="on"' : '') + '>' + v + '</button>';
  }).join('') + '</div>';
  h += '<div class="sub">席 <small>（押すと選ぶ・もう一度押すと外す。席が分からなければドアだけでも）</small></div>' +
    seatDiagram(c, { seat: st.seat, door: st.door, taken: typeof ctx.taken === 'function' ? ctx.taken(st.car) : ctx.taken });
  h += '<div class="sub">特徴 <small>（当てはまるものにチェック・いくつでも）</small></div>' + tagBoxes(st.tags);
  h += '<div class="sub">降りた駅</div><div class="grid g3">' + ctx.stations.map(function (v) {
    return '<button type="button" data-st="' + esc(v) + '"' + (st.station === v ? ' class="on"' : '') + '>' + esc(v) + '</button>';
  }).join('') + '</div>';
  h += '<input class="ofmemo" placeholder="メモ（自由に）例：毎朝見る人・グレーのコート" value="' + esc(st.memo || '') + '">';
  box.innerHTML = h;
  box.onclick = function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.car) st.car = +b.dataset.car;
    else if (b.dataset.seat) { var no = +b.dataset.seat; st.seat = st.seat === no ? null : no; st.door = st.seat ? seatDoor(c, st.seat) : null; }
    else if (b.dataset.door) { var d = +b.dataset.door; st.seat = null; st.door = st.door === d ? null : d; }
    else if (b.dataset.st) st.station = b.dataset.st;
    else return;
    var y = window.scrollY, my = box.closest('.mbox') ? box.closest('.mbox').scrollTop : 0;
    renderOffForm(box, st, ctx);
    window.scrollTo(0, y); if (box.closest('.mbox')) box.closest('.mbox').scrollTop = my;
    if (ctx.onChange) ctx.onChange();
  };
  bindTagBoxes(box, st.tags, ctx.onChange);
  box.querySelector('.ofmemo').oninput = function () { st.memo = this.value; if (ctx.onChange) ctx.onChange(); };
}
function tagBoxes(tags) {
  return tagGroups().map(function (g) {
    return '<div class="ckgrp"><div class="ckh">' + g[0] + '</div><div class="cks">' + g[1].map(function (v) {
      return '<label class="ck' + (tags.indexOf(v) >= 0 ? ' on' : '') + '"><input type="checkbox" value="' + esc(v) + '"' + (tags.indexOf(v) >= 0 ? ' checked' : '') + '>' + esc(v) + '</label>';
    }).join('') + '</div></div>';
  }).join('');
}
function bindTagBoxes(box, tags, onChange) {
  box.querySelectorAll('.ck input').forEach(function (cb) {
    cb.onchange = function () {
      var i = tags.indexOf(cb.value);
      if (cb.checked && i < 0) tags.push(cb.value);
      if (!cb.checked && i >= 0) tags.splice(i, 1);
      cb.parentNode.classList.toggle('on', cb.checked);
      if (onChange) onChange();
    };
  });
}

/* ---------- 降りた人をなおす画面 ---------- */
var modalCtx = null;
function openOffEditor(off, opt) {
  // opt = { title, info, c, stations, onSave(新しい中身), onDelete() }
  var st = JSON.parse(JSON.stringify(off));
  if (!st.tags) st.tags = tagsOf(off).slice();
  modalCtx = { st: st, opt: opt };
  $('m-title').textContent = opt.title || '降りた人をなおす';
  $('m-info').textContent = opt.info || '';
  renderOffForm($('m-form'), st, { c: opt.c, stations: opt.stations });
  $('modal').classList.remove('hidden');
  document.body.classList.add('noscroll');
  $('modal').querySelector('.mbox').scrollTop = 0;
}
/* 保存した記録の「自分が座った席」をなおす */
function editMySeat(rid, after) {
  var r = records.filter(function (x) { return x.id === rid; })[0];
  if (!r) return;
  var c = lineConf(r.line), st = { seat: r.mySeat || null };
  modalCtx = { st: st, opt: { kind: 'my', onSave: function (no) { r.mySeat = no; save(KEY_REC, records); markDirty([r]); syncSoon(800); after(); } } };
  $('m-title').textContent = '自分が座った席をなおす';
  $('m-info').textContent = r.date + '（' + DOW[r.dow] + '）' + r.station + ' ' + r.train + '　' + r.car + '号車。押すと選ぶ・もう一度で外す';
  $('m-del').classList.add('hidden');
  function draw() {
    $('m-form').innerHTML = seatDiagram(c, { seat: st.seat });
    $('m-form').onclick = function (e) {
      var b = e.target.closest('button[data-seat]');
      if (!b) return;
      var no = +b.dataset.seat, y = $('modal').querySelector('.mbox').scrollTop;
      st.seat = st.seat === no ? null : no; draw();
      $('modal').querySelector('.mbox').scrollTop = y;
    };
  }
  draw();
  $('modal').classList.remove('hidden');
  document.body.classList.add('noscroll');
  $('modal').querySelector('.mbox').scrollTop = 0;
}
function closeModal() { $('m-del').classList.remove('hidden'); $('modal').classList.add('hidden'); document.body.classList.remove('noscroll'); modalCtx = null; }
$('m-cancel').onclick = closeModal;
$('m-save').onclick = function () {
  if (modalCtx.opt.kind === 'my') { modalCtx.opt.onSave(modalCtx.st.seat); closeModal(); toast('なおしました'); return; }
  var st = modalCtx.st, miss = [];
  if (!st.car) miss.push('号車');
  if (!st.station) miss.push('降りた駅');
  if (miss.length) { toast('まだ選んでいません：' + miss.join('・')); return; }
  st.memo = (st.memo || '').trim();
  delete st.who;   // 前の版の「どんな人」はチェックに読みかえた
  fillCompat(st, modalCtx.opt.c);
  modalCtx.opt.onSave(st);
  closeModal();
  toast('なおしました');
};
$('m-del').onclick = function () {
  if (!confirm('この降りた人を消しますか？')) return;
  modalCtx.opt.onDelete();
  closeModal();
  toast('消しました');
};
/* 保存した記録の i 番目の降りた人をなおす */
function editSavedOff(rid, i, after) {
  var r = records.filter(function (x) { return x.id === rid; })[0];
  if (!r || !r.offs || !r.offs[i]) return;
  var c = lineConf(r.line);
  openOffEditor(r.offs[i], {
    title: '降りた人をなおす', c: c, stations: stationsAfter(r.station, false),
    info: r.date + '（' + DOW[r.dow] + '）' + r.station + ' ' + r.train + ' の記録',
    onSave: function (o) { r.offs[i] = o; save(KEY_REC, records); markDirty([r]); syncSoon(800); after(); },
    onDelete: function () { r.offs.splice(i, 1); save(KEY_REC, records); markDirty([r]); syncSoon(800); after(); }
  });
}
function stIndex(s) { return conf.stations.indexOf(s); }
/* その駅より先の駅（座れた駅・降りた駅に使う） */
function stationsAfter(s, includeSelf) {
  var i = stIndex(s);
  if (i < 0) return conf.stations.slice();
  return conf.stations.slice(includeSelf ? i : i + 1);
}

/* ---------- 点のつけ方 ----------
 * すぐ座れた 100 点、途中で座れた 80 点から 1 駅ごとに 10 点ずつ下げる（20 点まで）、座れなかった 0 点
 * 「何駅目」は座れた駅と乗った駅の並びの差（v1.0.0 の記録は later をそのまま使う） */
function laterCount(r) {
  if (r.res !== 'later') return null;
  if (r.seatAt) { var d = stIndex(r.seatAt) - stIndex(r.station); if (stIndex(r.seatAt) >= 0 && stIndex(r.station) >= 0 && d > 0) return d; }
  return r.later || 1;
}
function score(r) {
  if (r.res === 'now') return 100;
  if (r.res === 'later') return Math.max(20, 80 - 10 * (laterCount(r) - 1));
  return 0;
}
function trainMinutes(t) {
  var m = String(t || '').match(/(\d{1,2})[:：](\d{2})/);
  return m ? (+m[1]) * 60 + (+m[2]) : null;
}
function sortTrains(a, b) {
  var x = trainMinutes(a), y = trainMinutes(b);
  if (x != null && y != null && x !== y) return x - y;
  return a < b ? -1 : a > b ? 1 : 0;
}
function sortStations(a, b) {
  var x = stIndex(a), y = stIndex(b);
  if (x < 0) x = 99; if (y < 0) y = 99;
  return x - y || (a < b ? -1 : 1);
}

/* 乗り口ごとにまとめる。点は記録が少ないと全体の平均に寄せる（1〜2 回のまぐれで 1 位にならないように） */
function aggregate(recs) {
  var g = {}, total = 0;
  recs.forEach(function (r) {
    var k = r.car + '-' + r.door;
    var a = g[k] || (g[k] = { car: r.car, door: r.door, n: 0, now: 0, later: 0, stood: 0, sum: 0, laterSum: 0, seatAt: {} });
    a.n++; a[r.res]++; a.sum += score(r); total += score(r);
    if (r.res === 'later') {
      a.laterSum += laterCount(r);
      if (r.seatAt) a.seatAt[r.seatAt] = (a.seatAt[r.seatAt] || 0) + 1;
    }
  });
  var avgAll = recs.length ? total / recs.length : 50, M = 4;
  return Object.keys(g).map(function (k) {
    var a = g[k];
    a.avg = a.sum / a.n;
    a.adj = (a.sum + avgAll * M) / (a.n + M);
    a.laterAvg = a.later ? a.laterSum / a.later : null;
    return a;
  }).sort(function (x, y) { return y.adj - x.adj || y.n - x.n; });
}

function filterRecs(line, station, train, dow) {
  return records.filter(function (r) {
    if (line && r.line !== line) return false;
    if (station && r.station !== station) return false;
    if (train && r.train !== train) return false;
    if (dow === 'wd') { if (r.dow === 0 || r.dow === 6) return false; }
    else if (dow !== '' && dow != null && String(r.dow) !== String(dow)) return false;
    return true;
  });
}
/* 降りた人を短い言葉に（例「男・中年（40〜50代）・会社員」）。v1.1.0 の記録は who をそのまま */
function personLabel(o) {
  var a = tagsOf(o);
  if (a.length) return a.join('・');
  return o.who || '（特徴なし）';
}
function personFull(o) { return personLabel(o); }
/* 記録についている「降りた人」をぜんぶ平らに（日付・列車つき。rid と i はなおすとき用） */
function allOffs(recs) {
  var out = [];
  recs.forEach(function (r) {
    (r.offs || []).forEach(function (o, i) {
      out.push({ car: o.car, door: o.door, seat: o.seat, tags: tagsOf(o), who: o.who, station: o.station, memo: o.memo,
        train: r.train, from: r.station, date: r.date, dow: r.dow, line: r.line, rid: r.id, i: i });
    });
  });
  return out;
}

/* ---------- タブ ---------- */
var curTab = 'rec';
document.querySelectorAll('#tabs button').forEach(function (b) {
  b.onclick = function () { showTab(b.dataset.tab); };
});
function showTab(t) {
  curTab = t;
  document.querySelectorAll('#tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === t); });
  document.querySelectorAll('.tab').forEach(function (s) { s.classList.toggle('on', s.id === 'tab-' + t); });
  if (t === 'best') renderBest();
  if (t === 'find') renderFind();
  if (t === 'sum') renderSum();
  if (t === 'sta') renderSta();
  if (t === 'hist') renderHist();
  if (t === 'set') renderSet();
  if (t === 'rec') refreshRec();
  window.scrollTo(0, 0);
}

/* ---------- 記録 ---------- */
function emptySel() {
  return { station: null, dow: null, car: null, door: null, res: null, seatAt: null, crowd: null, offs: [],
    o: emptyO() };
}
function emptyO(car) {
  return { car: car || null, seat: null, door: null, tags: [], station: null, memo: '' };
}
var sel = emptySel();

function saveDraft() {
  save(KEY_DRAFT, { sel: sel, line: $('r-line').value, train: $('r-train').value, memo: $('r-memo').value,
    date: $('r-date').value, time: $('r-time').value, at: Date.now() });
}
function busy() { return !!(sel.car || sel.res || sel.offs.length); }

function setNow() {
  var d = new Date();
  $('r-date').value = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  $('r-time').value = pad(d.getHours()) + ':' + pad(d.getMinutes());
  sel.dow = d.getDay();
}

/* 開いたとき：いまの時刻にいちばん近い、よく乗る列車を入れておく */
function guessDefault() {
  $('r-line').value = LINE_DEFAULT;
  if (!records.length) { sel.station = conf.stations[0]; return; }
  var d = new Date(), now = d.getHours() * 60 + d.getMinutes();
  var cnt = {};
  records.forEach(function (r) {
    var k = r.line + '\t' + r.station + '\t' + r.train;
    cnt[k] = (cnt[k] || 0) + 1;
  });
  var best = null, bestVal = -1e9;
  Object.keys(cnt).forEach(function (k) {
    var p = k.split('\t'), m = trainMinutes(p[2]);
    var diff = m == null ? 90 : Math.abs(m - now);
    var v = cnt[k] - diff / 10;
    if (v > bestVal) { bestVal = v; best = p; }
  });
  if (best) { $('r-line').value = best[0]; sel.station = best[1]; $('r-train').value = best[2]; }
}

function fillDatalists() {
  var line = $('r-line').value.trim();
  $('dl-line').innerHTML = uniq(records.map(function (r) { return r.line; }).concat(Object.keys(lines)))
    .map(function (v) { return '<option value="' + esc(v) + '">'; }).join('');
  var trains = uniq(records.filter(function (r) { return (!line || r.line === line) && (!sel.station || r.station === sel.station); })
    .map(function (r) { return r.train; })).sort(sortTrains);
  $('dl-train').innerHTML = trains.map(function (v) { return '<option value="' + esc(v) + '">'; }).join('');
  $('r-recent-trains').innerHTML = trains.slice(0, 6).map(function (v) {
    return '<button type="button" data-t="' + esc(v) + '">' + esc(v) + '</button>';
  }).join('');
  $('r-recent-trains').querySelectorAll('button').forEach(function (b) {
    b.onclick = function () { $('r-train').value = b.dataset.t; refreshRec(); };
  });
}

/* ボタンの並び。values は数か文字の配列 */
function buildButtons(el, values, cur, label, onPick) {
  el.innerHTML = values.map(function (v) {
    return '<button type="button" data-v="' + esc(v) + '"' + (String(cur) === String(v) ? ' class="on"' : '') + '>' + esc(v) + (label || '') + '</button>';
  }).join('');
  el.querySelectorAll('button').forEach(function (b, i) {
    b.onclick = function () { onPick(values[i]); };
  });
}
function nums(n) { var a = []; for (var i = 1; i <= n; i++) a.push(i); return a; }

function refreshRec() {
  var line = $('r-line').value.trim();
  var c = lineConf(line);
  if (sel.car > c.cars) sel.car = null;
  if (sel.door > c.doors) sel.door = null;
  $('r-carnote').textContent = c.note ? '（' + c.note + '）' : '';
  buildButtons($('r-dow'), DOW.map(function (x, i) { return i; }).slice(1).concat([0]).map(function (i) { return DOW[i]; }),
    sel.dow == null ? '' : DOW[sel.dow], '', function (v) { sel.dow = DOW.indexOf(v); refreshRec(); });
  buildButtons($('r-station'), conf.stations, sel.station, '', function (v) {
    sel.station = v;
    if (sel.seatAt && stIndex(sel.seatAt) <= stIndex(v)) sel.seatAt = null;
    refreshRec();
  });
  buildButtons($('r-cars'), nums(c.cars), sel.car, '', function (v) { sel.car = v; refreshRec(); });
  $('r-doors').style.gridTemplateColumns = 'repeat(' + Math.min(c.doors, 5) + ', 1fr)';
  buildButtons($('r-doors'), nums(c.doors), sel.door, '', function (v) { sel.door = v; refreshRec(); });
  buildButtons($('r-seatat'), stationsAfter(sel.station, false), sel.seatAt, '', function (v) { sel.seatAt = v; refreshRec(); });
  document.querySelectorAll('.result3 button').forEach(function (b) { b.classList.toggle('on', b.dataset.res === sel.res); });
  $('r-laterbox').classList.toggle('hidden', sel.res !== 'later');
  // 自分が座った席（座れたときだけ）
  $('r-mybox').classList.toggle('hidden', sel.res !== 'now' && sel.res !== 'later');
  if (sel.mySeat && sel.mySeat > seatPlan(c).total) sel.mySeat = null;
  $('r-mynote').textContent = sel.car ? '（' + sel.car + '号車・任意。押すと選ぶ・もう一度で外す）' : '（任意）';
  $('r-myseat').innerHTML = seatDiagram(c, { seat: sel.mySeat || null });
  $('r-myseat').onclick = function (e) {
    var b = e.target.closest('button[data-seat]');
    if (!b) return;
    var no = +b.dataset.seat;
    sel.mySeat = sel.mySeat === no ? null : no;
    keepY(refreshRec);
  };
  document.querySelectorAll('#r-crowd button').forEach(function (b) { b.classList.toggle('on', +b.dataset.v === sel.crowd); });

  // 降りた人
  var o = sel.o;
  if (!o.car && sel.car) o.car = sel.car;
  function taken(car) {   // この記録で足した人の席に 👤
    var t = {};
    sel.offs.forEach(function (x) { if (x.seat && x.car === car) t[x.seat] = 1; });
    return t;
  }
  renderOffForm($('o-form'), o, { c: c, stations: stationsAfter(sel.station, false), taken: taken, onChange: saveDraft });
  $('o-list').innerHTML = sel.offs.map(function (x, i) {
    return '<div class="hrow"><button class="del" data-i="' + i + '">×</button><div class="offrow" data-i="' + i + '">' + x.car + '号車' + (seatText(x) ? '・' + seatText(x) : '') +
      '　<b>' + esc(personLabel(x)) + '</b>　→ ' + esc(x.station) + 'で降りた' + (x.memo ? '<div class="when">' + esc(x.memo) + '</div>' : '') +
      '<div class="when">押すと直せます</div></div></div>';
  }).join('');
  $('o-list').querySelectorAll('.del').forEach(function (b) {
    b.onclick = function () { if (!confirm('この人を消しますか？')) return; sel.offs.splice(+b.dataset.i, 1); refreshRec(); };
  });
  $('o-list').querySelectorAll('.offrow').forEach(function (d) {
    d.onclick = function () {
      var i = +d.dataset.i;
      openOffEditor(sel.offs[i], { title: '足した人をなおす', c: c, stations: stationsAfter(sel.station, false),
        onSave: function (x) { sel.offs[i] = x; refreshRec(); },
        onDelete: function () { sel.offs.splice(i, 1); refreshRec(); } });
    };
  });

  fillDatalists();
  renderHint();
  saveDraft();
}

/* 記録の画面にも、その列車のおすすめを小さく出す（押すと号車・ドアが入る） */
function renderHint() {
  var line = $('r-line').value.trim(), st = sel.station, tr = $('r-train').value.trim();
  var box = $('r-hint');
  if (!line || !st || !tr) { box.innerHTML = ''; return; }
  var ag = aggregate(filterRecs(line, st, tr, ''));
  if (!ag.length) { box.innerHTML = '<div class="card">この列車・この駅からの記録はまだありません。</div>'; return; }
  box.innerHTML = '<div class="card">この列車のおすすめ：' + ag.slice(0, 3).map(function (a) {
    return '<button type="button" data-c="' + a.car + '" data-d="' + a.door + '">' + a.car + '号車 ' + a.door + 'ドア（' + (a.now + a.later) + '/' + a.n + '）</button>';
  }).join('') + '</div>';
  box.querySelectorAll('button').forEach(function (b) {
    b.onclick = function () { sel.car = +b.dataset.c; sel.door = +b.dataset.d; refreshRec(); };
  });
}

document.querySelectorAll('.result3 button').forEach(function (b) {
  b.onclick = function () { sel.res = b.dataset.res; if (sel.res !== 'later') sel.seatAt = null; refreshRec(); };
});
document.querySelectorAll('#r-crowd button').forEach(function (b) {
  b.onclick = function () { var v = +b.dataset.v; sel.crowd = sel.crowd === v ? null : v; refreshRec(); };
});
['r-line', 'r-train'].forEach(function (id) { $(id).addEventListener('change', refreshRec); });
['r-memo', 'r-time'].forEach(function (id) { $(id).addEventListener('change', saveDraft); });
$('r-date').addEventListener('change', function () {
  if ($('r-date').value) sel.dow = new Date($('r-date').value + 'T00:00:00').getDay();
  refreshRec();
});

$('o-add').onclick = function () {
  var o = sel.o, car = o.car || sel.car, miss = [];
  if (!car) miss.push('号車');
  if (!o.station) miss.push('降りた駅');
  if (miss.length) { toast('まだ選んでいません：' + miss.join('・')); return; }
  var c = lineConf($('r-line').value.trim());
  sel.offs.push(fillCompat({ car: car, seat: o.seat, door: o.door, tags: o.tags.slice(), station: o.station, memo: (o.memo || '').trim() }, c));
  // 同じ号車で続けて入れることが多いので号車は残す
  sel.o = emptyO(car);
  refreshRec();
  toast('降りた人を足しました（' + sel.offs.length + ' 人）');
};

$('r-save').onclick = function () {
  var line = $('r-line').value.trim(), tr = $('r-train').value.trim();
  var miss = [];
  if (!line) miss.push('路線');
  if (!tr) miss.push('列車');
  if (!sel.station) miss.push('乗る駅');
  if (!sel.car) miss.push('号車');
  if (!sel.door) miss.push('ドア');
  if (!sel.res) miss.push('座れたか');
  if (sel.res === 'later' && !sel.seatAt) miss.push('どの駅から座れた');
  if (miss.length) { toast('まだ選んでいません：' + miss.join('・')); return; }
  var date = $('r-date').value;
  var r = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    date: date, dow: sel.dow != null ? sel.dow : new Date(date + 'T00:00:00').getDay(), time: $('r-time').value,
    line: line, station: sel.station, train: tr, car: sel.car, door: sel.door,
    res: sel.res, seatAt: sel.res === 'now' ? sel.station : sel.res === 'later' ? sel.seatAt : null,
    crowd: sel.crowd, memo: $('r-memo').value.trim(), offs: sel.offs.slice(),
    mySeat: sel.res !== 'stood' && sel.mySeat ? sel.mySeat : null
  };
  r.later = laterCount(r);
  records.push(r);
  save(KEY_REC, records);
  markDirty([r]);
  // 路線・駅・列車はそのまま残す（明日も同じのに乗ることが多いので）。号車・結果・降りた人は空にする
  var st = sel.station;
  sel = emptySel(); sel.station = st;
  $('r-memo').value = '';
  setNow();
  refreshRec();
  localStorage.removeItem(KEY_DRAFT);
  toast('記録しました（' + records.length + ' 件目）');
  syncSoon(500);
  window.scrollTo(0, 0);
};

/* ---------- おすすめ・集計で使う選択欄 ---------- */
function fillSelect(el, values, allLabel) {
  var cur = el.value;
  el.innerHTML = (allLabel ? '<option value="">' + allLabel + '</option>' : '') +
    values.map(function (v) { return '<option' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('');
  if (!allLabel && values.length && values.indexOf(cur) < 0) el.value = values[0];
}
function chainSelects(p, allLabel) {
  var L = $(p + '-line'), S = $(p + '-station'), T = $(p + '-train');
  fillSelect(L, uniq(records.map(function (r) { return r.line; })), allLabel);
  fillSelect(S, uniq(records.filter(function (r) { return !L.value || r.line === L.value; }).map(function (r) { return r.station; })).sort(sortStations), allLabel);
  fillSelect(T, uniq(records.filter(function (r) { return (!L.value || r.line === L.value) && (!S.value || r.station === S.value); })
    .map(function (r) { return r.train; })).sort(sortTrains), allLabel);
}

/* 号車ごとに「乗った駅より先で座っていた人が降りた」数 */
function offsByCar(offs, fromStation) {
  var m = {};
  offs.forEach(function (o) {
    if (fromStation && stIndex(o.station) <= stIndex(fromStation)) return;
    var c = m[o.car] || (m[o.car] = { car: o.car, n: 0, st: {} });
    c.n++; c.st[o.station] = (c.st[o.station] || 0) + 1;
  });
  return Object.keys(m).map(function (k) { return m[k]; }).sort(function (a, b) { return b.n - a.n; });
}
function topStations(stMap, k) {
  return Object.keys(stMap).sort(function (a, b) { return stMap[b] - stMap[a]; }).slice(0, k || 3)
    .map(function (s) { return s + ' ' + stMap[s]; }).join('・');
}

/* ---------- おすすめ ---------- */
function renderBest() {
  if (!records.length) { $('b-out').innerHTML = '<p class="note">まだ記録がありません。「記録」から入れてください。</p>'; return; }
  chainSelects('b', null);
  var st = $('b-station').value;
  var recs = filterRecs($('b-line').value, st, $('b-train').value, $('b-weekday').checked ? 'wd' : '');
  var ag = aggregate(recs);
  var c = lineConf($('b-line').value);
  var h = '<p class="note">この列車の記録 ' + recs.length + ' 件' + (c.note ? '　／　' + esc(c.note) : '') + '</p>';
  if (!ag.length) { $('b-out').innerHTML = h + '<p class="note">条件に合う記録がありません。</p>'; return; }
  ag.slice(0, 5).forEach(function (a, i) {
    h += '<div class="rank' + (i === 0 ? ' top' : '') + '"><div class="no">' + (i + 1) + '</div><div style="flex:1">' +
      '<div class="pos">' + a.car + '号車 ' + a.door + 'ドア</div>' +
      '<div class="det">' + a.n + '回のうち すぐ ' + a.now + '・途中 ' + a.later + '・立ち ' + a.stood +
      (a.n < 3 ? '　<b>※記録が少なめ</b>' : '') + '</div>' +
      (a.later ? '<div class="det">座れた駅：' + esc(topStations(a.seatAt)) + (a.laterAvg ? '（平均 ' + a.laterAvg.toFixed(1) + ' 駅目）' : '') + '</div>' : '') +
      '<div class="bar"><i style="width:' + Math.round(a.adj) + '%"></i></div></div></div>';
  });
  // 降りる人が多い号車（同じ列車の記録から。同じ列車で足りなければ全部の記録から）
  var offs = allOffs(recs), scope = 'この列車';
  if (offs.length < 5) { offs = allOffs(filterRecs($('b-line').value, '', '', '')); scope = 'すべての列車'; }
  var bc = offsByCar(offs, st);
  if (bc.length) {
    h += '<h2>途中で席が空きやすい号車 <small>（' + scope + '・' + esc(st) + 'より先で降りた人）</small></h2>' +
      '<table class="list"><tr><th>号車</th><th>降りた人</th><th>多い駅</th></tr>' +
      bc.slice(0, 5).map(function (x) { return '<tr><td>' + x.car + '号車</td><td>' + x.n + '人</td><td>' + esc(topStations(x.st)) + '</td></tr>'; }).join('') + '</table>';
    // 号車ごとの空きやすい席（号車を押して切りかえ）
    if (bestCar == null || !bc.some(function (x) { return x.car === bestCar; })) bestCar = bc[0].car;
    var inCar = offs.filter(function (o) { return o.car === bestCar && stIndex(o.station) > stIndex(st); });
    h += '<h2>空きやすい席 <small>（' + scope + '・号車を押して切りかえ）</small></h2><div id="b-cars" class="grid">' +
      bc.map(function (x) { return x.car; }).sort(function (a, b) { return a - b; }).map(function (v) {
        return '<button type="button" data-v="' + v + '"' + (v === bestCar ? ' class="on"' : '') + '>' + v + '</button>';
      }).join('') + '</div>' + HEAT_LEGEND + seatDiagram(lineConf($('b-line').value), { hot: seatHeat(inCar) });
    if (!inCar.some(function (o) { return o.seat; })) h += '<p class="note">この号車は席まで記録した人がまだいません。</p>';
  }
  // まだ試していない乗り口
  var tried = {};
  ag.forEach(function (a) { tried[a.car + '-' + a.door] = 1; });
  var untried = [];
  for (var car = 1; car <= c.cars; car++) for (var d = 1; d <= c.doors; d++) if (!tried[car + '-' + d]) untried.push(car + '-' + d);
  if (untried.length && recs.length < 30) {
    var near = ag[0];
    var pick = untried.filter(function (k) { return Math.abs(+k.split('-')[0] - near.car) <= 1; }).slice(0, 4);
    if (pick.length) h += '<p class="note">まだ試していない近くの乗り口：' + pick.map(function (k) { var p = k.split('-'); return p[0] + '号車' + p[1] + 'ドア'; }).join('、') + '</p>';
  }
  $('b-out').innerHTML = h;
  if ($('b-cars')) $('b-cars').querySelectorAll('button').forEach(function (b) {
    b.onclick = function () { bestCar = +b.dataset.v; keepY(renderBest); };
  });
}
var bestCar = null;
['b-line', 'b-station', 'b-train', 'b-weekday'].forEach(function (id) { $(id).addEventListener('change', renderBest); });

/* ---------- 降りる人をさがす ----------
 * いま座っている人の号車・席・特徴から、前に同じような人がどの駅で降りたかを出す */
var fq = { dow: null, car: null, seat: null, door: null, tags: [] };
(function () { var d = new Date().getDay(); fq.dow = d === 0 || d === 6 ? '' : String(d); })();   // 平日は今日の曜日から
function renderFind() {
  var c = lineConf($('r-line').value.trim() || LINE_DEFAULT);
  // 曜日
  var dows = [['', 'すべて'], ['wd', '平日']].concat([1, 2, 3, 4, 5, 6, 0].map(function (i) { return [String(i), DOW[i]]; }));
  $('f-dow').innerHTML = dows.map(function (x) {
    return '<button type="button" data-v="' + x[0] + '"' + (fq.dow === x[0] ? ' class="on"' : '') + '>' + x[1] + '</button>';
  }).join('');
  $('f-dow').querySelectorAll('button').forEach(function (b) { b.onclick = function () { fq.dow = b.dataset.v; keepY(renderFind); }; });
  // 号車
  $('f-cars').innerHTML = nums(c.cars).map(function (v) {
    return '<button type="button" data-v="' + v + '"' + (fq.car === v ? ' class="on"' : '') + '>' + v + '</button>';
  }).join('');
  $('f-cars').querySelectorAll('button').forEach(function (b) {
    b.onclick = function () { var v = +b.dataset.v; fq.car = fq.car === v ? null : v; keepY(renderFind); };
  });

  var offs = allOffs(filterRecs('', '', '', fq.dow));
  if (fq.car) offs = offs.filter(function (o) { return o.car === fq.car; });
  // 特徴：チェックした数だけ合っているほど上に
  offs.forEach(function (o) { o.hit = fq.tags.filter(function (t) { return o.tags.indexOf(t) >= 0; }).length; });
  if (fq.tags.length) offs = offs.filter(function (o) { return o.hit > 0; });
  // 席の図の数（席はしぼる前の数）
  $('f-seat').innerHTML = HEAT_LEGEND + seatDiagram(c, { seat: fq.seat, door: fq.door, hot: seatHeat(offs) });
  $('f-seat').onclick = function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.seat) { var no = +b.dataset.seat; fq.seat = fq.seat === no ? null : no; fq.door = fq.seat ? seatDoor(c, fq.seat) : null; }
    else if (b.dataset.door) { var d = +b.dataset.door; fq.seat = null; fq.door = fq.door === d ? null : d; }
    keepY(renderFind);
  };
  if (fq.seat) offs = offs.filter(function (o) { return o.seat === fq.seat; });
  else if (fq.door) offs = offs.filter(function (o) { return o.door === fq.door; });
  // 特徴のチェック
  $('f-tags').innerHTML = tagBoxes(fq.tags);
  bindTagBoxes($('f-tags'), fq.tags, function () { keepY(renderFind); });

  // 結果
  var cond = [fq.dow === '' ? '' : fq.dow === 'wd' ? '平日' : DOW[+fq.dow] + '曜', fq.car ? fq.car + '号車' : '',
    fq.seat ? fq.seat + '番席' : fq.door ? fq.door + 'ドアのそば' : '', fq.tags.join('・')].filter(function (x) { return x; }).join('・');
  var h = '<h2>' + esc(cond || 'すべて') + ' の人</h2>';
  if (!offs.length) {
    h += '<p class="note">合う記録がありません。' + (fq.tags.length || fq.seat || fq.door ? 'チェックや席を外すと広がります。' : '') + '</p>';
  } else {
    offs.sort(function (a, b) { return b.hit - a.hit || (a.date < b.date ? 1 : -1); });
    var best = offs.filter(function (o) { return o.hit === offs[0].hit; });
    var full = fq.tags.length && offs[0].hit === fq.tags.length;
    var stc = {};
    best.forEach(function (o) { stc[o.station] = (stc[o.station] || 0) + 1; });
    h += '<div class="card predict"><div class="note">' + (!fq.tags.length ? '全 ' + best.length + ' 人が降りた駅' :
      full ? 'チェックがぜんぶ合う ' + best.length + ' 人が降りた駅' : 'ぜんぶ合う人はいません。いちばん近い（' + offs[0].hit + ' つ合う）' + best.length + ' 人が降りた駅') + '</div>' +
      Object.keys(stc).sort(sortStations).map(function (s2) {
        var p = Math.round(stc[s2] / best.length * 100);
        return '<div class="pst"><span>' + esc(s2) + '</span><div class="bar"><i style="width:' + p + '%"></i></div><b>' + stc[s2] + '人</b><small>' + p + '%</small></div>';
      }).join('') + '</div>';
    h += '<button type="button" id="f-torec" class="addbtn">この人が降りたら記録する（号車・席・特徴を記録の画面へ）</button>';
    h += '<p class="legend">' + offs.length + ' 人（合う数の多い順・新しい順）。押すと直せます。</p>' +
      '<table class="list"><tr><th>日</th><th>号車・席</th><th>特徴・メモ</th><th>降りた駅</th></tr>' +
      offs.slice(0, 100).map(function (o) {
        return '<tr class="offtr" data-rid="' + esc(o.rid) + '" data-i="' + o.i + '"><td>' + esc(o.date.slice(5)) + '（' + DOW[o.dow] + '）<div class="when">' + esc(o.train) + '</div></td><td>' +
          o.car + '号車<div class="when">' + esc(seatText(o) || '－') + '</div></td><td>' +
          o.tags.map(function (t) { return fq.tags.indexOf(t) >= 0 ? '<b class="hitt">' + esc(t) + '</b>' : esc(t); }).join('・') +
          (o.memo ? '<div class="when">' + esc(o.memo) + '</div>' : '') + '</td><td><b>' + esc(o.station) + '</b></td></tr>';
      }).join('') + '</table>';
  }
  if (!offs.length && (fq.car || fq.seat || fq.tags.length)) h += '<button type="button" id="f-torec" class="addbtn">この人が降りたら記録する（号車・席・特徴を記録の画面へ）</button>';
  $('f-out').innerHTML = h;
  $('f-out').querySelectorAll('.offtr').forEach(function (tr) {
    tr.onclick = function () { editSavedOff(tr.dataset.rid, +tr.dataset.i, function () { keepY(renderFind); }); };
  });
  if ($('f-torec')) $('f-torec').onclick = function () {
    sel.o = { car: fq.car || sel.car || null, seat: fq.seat, door: fq.door, tags: fq.tags.slice(), station: null, memo: '' };
    showTab('rec');
    setTimeout(function () { document.querySelector('.offbox').scrollIntoView(); }, 50);
    toast('号車・席・特徴を入れました。降りた駅を選んで［＋足す］');
  };
}
function keepY(fn) { var y = window.scrollY; fn(); window.scrollTo(0, y); }
$('f-clear').onclick = function () { fq.car = null; fq.seat = null; fq.door = null; fq.tags = []; keepY(renderFind); };

/* ---------- 集計 ---------- */
function heatColor(v) {
  var h = Math.round(v * 1.2), l = 88 - Math.round(v * 0.25);
  return 'hsl(' + h + ',55%,' + l + '%)';
}
function countColor(n, max) {
  var t = max ? n / max : 0;
  return 'hsl(200,60%,' + (95 - Math.round(t * 45)) + '%)';
}
var sumCar = null;
function renderSum() {
  if (!records.length) { $('s-out').innerHTML = '<p class="note">まだ記録がありません。</p>'; return; }
  chainSelects('s', 'すべて');
  var recs = filterRecs($('s-line').value, $('s-station').value, $('s-train').value, $('s-dow').value);
  var ag = aggregate(recs);
  var now = recs.filter(function (r) { return r.res === 'now'; }).length;
  var later = recs.filter(function (r) { return r.res === 'later'; }).length;
  var h = '<div class="stat"><div><b>' + recs.length + '</b><span>記録</span></div>' +
    '<div><b>' + (recs.length ? Math.round(now / recs.length * 100) : 0) + '%</b><span>すぐ座れた</span></div>' +
    '<div><b>' + (recs.length ? Math.round((now + later) / recs.length * 100) : 0) + '%</b><span>どこかで座れた</span></div></div>';

  var c = lineConf($('s-line').value || LINE_DEFAULT);
  if ($('s-line').value) {
    var map = {};
    ag.forEach(function (a) { map[a.car + '-' + a.door] = a; });
    h += '<h2>号車 × ドア</h2><p class="legend">上の数＝点（100 が いつもすぐ座れた）、下＝回数。色が濃い緑ほど座りやすい。' + (c.note ? '<br>' + esc(c.note) : '') + '</p>';
    h += '<table class="heat"><tr><th>号車＼ドア</th>';
    for (var d = 1; d <= c.doors; d++) h += '<th>' + d + '</th>';
    h += '</tr>';
    for (var car = 1; car <= c.cars; car++) {
      h += '<tr><th>' + car + '</th>';
      for (d = 1; d <= c.doors; d++) {
        var a = map[car + '-' + d];
        h += a ? '<td style="background:' + heatColor(a.avg) + '"><b>' + Math.round(a.avg) + '</b>' + a.n + '回</td>' : '<td class="none">－</td>';
      }
      h += '</tr>';
    }
    h += '</table>';
  } else {
    h += '<p class="note">路線を選ぶと、号車 × ドアの表が出ます。</p>';
  }

  // どこから座れた
  var seatSt = {}, seatN = 0;
  recs.forEach(function (r) { if (r.res !== 'stood' && r.seatAt) { seatSt[r.seatAt] = (seatSt[r.seatAt] || 0) + 1; seatN++; } });
  if (seatN) {
    h += '<h2>どの駅から座れたか</h2><table class="list"><tr><th>駅</th><th>回数</th><th>割合</th></tr>' +
      Object.keys(seatSt).sort(sortStations).map(function (s) {
        return '<tr><td>' + esc(s) + (recs.some(function (r) { return r.station === s && r.seatAt === s; }) ? '' : '') + '</td><td>' + seatSt[s] + '</td><td>' + Math.round(seatSt[s] / seatN * 100) + '%</td></tr>';
      }).join('') + '</table><p class="legend">乗った駅＝すぐ座れた回も入っています。</p>';
  }

  // 自分が座った席
  var my = {}, myN = 0;
  recs.forEach(function (r) {
    if (!r.mySeat) return;
    var k = r.car + '号車 ' + r.mySeat + '番席';
    var m = my[k] || (my[k] = { n: 0, st: {} });
    m.n++; myN++; m.st[r.seatAt || r.station] = (m.st[r.seatAt || r.station] || 0) + 1;
  });
  if (myN) {
    h += '<h2>自分が座った席</h2><table class="list"><tr><th>席</th><th>回数</th><th>座れた駅</th></tr>' +
      Object.keys(my).sort(function (a, b) { return my[b].n - my[a].n; }).map(function (k) {
        return '<tr><td>' + esc(k) + '</td><td>' + my[k].n + '</td><td>' + esc(topStations(my[k].st)) + '</td></tr>';
      }).join('') + '</table>';
  }

  // 降りた人：駅 × 号車
  var offs = allOffs(recs);
  if (offs.length) {
    var grid = {}, max = 0, sts = uniq(offs.map(function (o) { return o.station; })).sort(sortStations);
    offs.forEach(function (o) { var k = o.station + '|' + o.car; grid[k] = (grid[k] || 0) + 1; if (grid[k] > max) max = grid[k]; });
    h += '<h2>降りた人（駅 × 号車）</h2><p class="legend">数＝座っていて降りた人。青が濃いほど多い。全 ' + offs.length + ' 人。</p>' +
      '<div class="scrollx"><table class="heat"><tr><th>駅＼号車</th>';
    for (car = 1; car <= c.cars; car++) h += '<th>' + car + '</th>';
    h += '<th>計</th></tr>';
    sts.forEach(function (s) {
      var tot = 0;
      h += '<tr><th>' + esc(s) + '</th>';
      for (car = 1; car <= c.cars; car++) {
        var n = grid[s + '|' + car] || 0; tot += n;
        h += n ? '<td style="background:' + countColor(n, max) + '"><b>' + n + '</b></td>' : '<td class="none">・</td>';
      }
      h += '<th>' + tot + '</th></tr>';
    });
    h += '</table></div>';

    // 号車ごとの降りる人リスト
    var cars = uniq(offs.map(function (o) { return String(o.car); })).map(Number).sort(function (a, b) { return a - b; });
    if (sumCar == null || cars.indexOf(sumCar) < 0) sumCar = cars[0];
    var inCar = offs.filter(function (o) { return o.car === sumCar; })
      .sort(function (a, b) { return sortStations(a.station, b.station) || (a.date < b.date ? 1 : -1); });
    var cst = {};
    inCar.forEach(function (o) { cst[o.station] = (cst[o.station] || 0) + 1; });
    h += '<h2>号車ごとの降りる人リスト</h2><div id="s-cars" class="grid">' + cars.map(function (c2) {
      return '<button type="button" data-v="' + c2 + '"' + (c2 === sumCar ? ' class="on"' : '') + '>' + c2 + '<span class="sub">' +
        offs.filter(function (o) { return o.car === c2; }).length + '人</span></button>';
    }).join('') + '</div>' +
      '<p class="legend">' + sumCar + '号車：' + inCar.length + ' 人（多い駅 ' + esc(topStations(cst)) + '）。駅の順。</p>' +
      '<table class="list"><tr><th>駅</th><th>席</th><th>特徴・メモ</th><th>日</th></tr>' +
      inCar.map(function (o) {
        return '<tr class="offtr" data-rid="' + esc(o.rid) + '" data-i="' + o.i + '"><td>' + esc(o.station) + '</td><td>' + esc(seatText(o) || '－') + '</td><td>' +
          esc([personLabel(o), o.memo].filter(function (x) { return x; }).join('／')) + '</td><td>' + esc(o.date.slice(5)) + '（' + DOW[o.dow] + '）</td></tr>';
      }).join('') + '</table><p class="legend">行を押すと直せます。</p>';

    // どんな人がどこで降りる（性別・年齢層・職業・特徴ごと）
    h += '<h2>どんな人が どこで降りる</h2>';
    var known = {};
    tagGroups().slice(0, 3).forEach(function (g) { g[1].forEach(function (v) { known[v] = 1; }); });
    tagGroups().forEach(function (x, gi) {
      var m = {};
      offs.forEach(function (o) {
        o.tags.forEach(function (v) {
          // 特徴の表には、性別・年齢層・職業のどれでもないもの（設定で消した選択肢も）を入れる
          if (gi < 3 ? x[1].indexOf(v) < 0 : known[v]) return;
          var w = m[v] || (m[v] = { n: 0, st: {}, car: {} });
          w.n++; w.st[o.station] = (w.st[o.station] || 0) + 1; w.car[o.car + '号車'] = (w.car[o.car + '号車'] || 0) + 1;
        });
      });
      var keys = Object.keys(m).sort(function (a, b) { return m[b].n - m[a].n; });
      if (!keys.length) return;
      h += '<table class="list"><tr><th>' + x[0] + '</th><th>人数</th><th>降りる駅</th><th>号車</th></tr>' +
        keys.map(function (k) {
          return '<tr><td>' + esc(k) + '</td><td>' + m[k].n + '</td><td>' + esc(topStations(m[k].st)) + '</td><td>' + esc(topStations(m[k].car, 2)) + '</td></tr>';
        }).join('') + '</table><div style="height:8px"></div>';
    });
    var old = offs.filter(function (o) { return !o.tags.length && o.who; }).length;
    if (old) h += '<p class="legend">v1.1.0 で入れた ' + old + ' 人（「どんな人」で入れた分）は、この表には入らず、号車のリストにだけ出ます。</p>';
  }

  // 列車ごと
  var byTrain = {};
  recs.forEach(function (r) {
    var k = r.station + '｜' + r.train;
    var t = byTrain[k] || (byTrain[k] = { k: k, train: r.train, n: 0, seat: 0, sum: 0 });
    t.n++; if (r.res !== 'stood') t.seat++; t.sum += score(r);
  });
  var tl = Object.keys(byTrain).map(function (k) { return byTrain[k]; }).sort(function (x, y) { return sortTrains(x.train, y.train); });
  if (tl.length > 1) {
    h += '<h2>列車ごと</h2><table class="list"><tr><th>乗る駅｜列車</th><th>回数</th><th>座れた</th><th>点</th></tr>' +
      tl.map(function (t) { return '<tr><td>' + esc(t.k) + '</td><td>' + t.n + '</td><td>' + Math.round(t.seat / t.n * 100) + '%</td><td>' + Math.round(t.sum / t.n) + '</td></tr>'; }).join('') + '</table>';
  }

  // 曜日ごと
  var byDow = [0, 1, 2, 3, 4, 5, 6].map(function () { return { n: 0, sum: 0, seat: 0 }; });
  recs.forEach(function (r) { byDow[r.dow].n++; byDow[r.dow].sum += score(r); if (r.res !== 'stood') byDow[r.dow].seat++; });
  h += '<h2>曜日ごと</h2><table class="list"><tr><th>曜日</th><th>回数</th><th>座れた</th><th>点</th></tr>' +
    [1, 2, 3, 4, 5, 6, 0].filter(function (i) { return byDow[i].n; }).map(function (i) {
      return '<tr><td>' + DOW[i] + '</td><td>' + byDow[i].n + '</td><td>' + Math.round(byDow[i].seat / byDow[i].n * 100) + '%</td><td>' + Math.round(byDow[i].sum / byDow[i].n) + '</td></tr>';
    }).join('') + '</table>';
  $('s-out').innerHTML = h;
  $('s-out').querySelectorAll('.offtr').forEach(function (tr) {
    tr.onclick = function () { var y = window.scrollY; editSavedOff(tr.dataset.rid, +tr.dataset.i, function () { renderSum(); window.scrollTo(0, y); }); };
  });
  if ($('s-cars')) $('s-cars').querySelectorAll('button').forEach(function (b) {
    b.onclick = function () { sumCar = +b.dataset.v; var y = window.scrollY; renderSum(); window.scrollTo(0, y); };
  });
}
['s-line', 's-station', 's-train', 's-dow'].forEach(function (id) { $(id).addEventListener('change', renderSum); });

/* ---------- 駅 ---------- */
var POS = { front: '前寄り（渋谷寄り）', mid: '中央', rear: '後ろ寄り（押上・曳舟寄り）' };
function posCars(pos, cars) {
  if (!conf.first) return '';
  var third = Math.round(cars / 3), a, b;
  // 1 号車が先頭なら前寄り＝1〜3 号車あたり
  if (pos === 'mid') { a = third + 1; b = cars - third; }
  else if ((pos === 'front') === (conf.first === 'front')) { a = 1; b = third; }
  else { a = cars - third + 1; b = cars; }
  return '（' + a + '〜' + b + '号車あたり）';
}
function renderSta() {
  var c = lineConf(LINE_DEFAULT), offs = allOffs(records);
  $('sta-out').innerHTML = conf.stations.map(function (s, i) {
    var info = (typeof STATION_INFO !== 'undefined' && STATION_INFO[s]) || null;
    var h = '<div class="stacard"><div class="stahead"><span class="stano">' + (i + 1) + '</span>' + esc(s) + '</div>';
    if (info) {
      h += '<div class="official"><div class="tag">公式ページから</div>' +
        '<div>🔁 乗り換え：' + esc(info.transfer) + '</div>' +
        (info.riders ? '<div>👥 乗り降り：' + esc(info.riders) + '</div>' : '') +
        info.facts.map(function (f) { return '<div>・' + esc(f) + '</div>'; }).join('') +
        (info.stairs.length ? '<div class="sub">改札へのエスカレーター（ホームの位置）</div>' +
          info.stairs.map(function (x) { return '<div>・' + POS[x.pos] + esc(posCars(x.pos, c.cars)) + '：' + esc(x.what) + '</div>'; }).join('') : '') +
        '<div class="src"><a href="' + esc(info.src) + '" target="_blank" rel="noopener">出典のページ</a></div></div>';
    }
    // 記録から
    var here = offs.filter(function (o) { return o.station === s; });
    var seatHere = records.filter(function (r) { return r.res === 'later' && r.seatAt === s; }).length;
    var board = records.filter(function (r) { return r.station === s; });
    var mine = [];
    if (board.length) {
      var sat = board.filter(function (r) { return r.res === 'now'; }).length;
      mine.push('ここから乗った ' + board.length + ' 回（すぐ座れた ' + Math.round(sat / board.length * 100) + '%）');
    }
    if (seatHere) mine.push('途中でここから座れた ' + seatHere + ' 回');
    if (here.length) {
      var bc = offsByCar(here);
      mine.push('ここで降りた人 ' + here.length + ' 人：' + bc.slice(0, 3).map(function (x) { return x.car + '号車 ' + x.n; }).join('・'));
      var wm = {};
      here.forEach(function (o) { var k = personLabel(o); wm[k] = (wm[k] || 0) + 1; });
      mine.push('降りた人：' + topStations(wm, 4));
    }
    h += '<div class="mine"><div class="tag">記録から</div>' + (mine.length ? mine.map(function (m) { return '<div>・' + esc(m) + '</div>'; }).join('') : '<div class="note">まだ記録がありません</div>') + '</div>';
    h += '<label>自分のメモ <small>（例：階段は 5 号車・北千住で 3 号車の人がよく降りる）</small><textarea class="stamemo" data-s="' + esc(s) + '" rows="2">' + esc(conf.memo[s] || '') + '</textarea></label>';
    return h + '</div>';
  }).join('');
  $('sta-out').querySelectorAll('.stamemo').forEach(function (t) {
    t.addEventListener('change', function () { conf.memo[t.dataset.s] = t.value.trim(); saveConf(); toast('メモを保存しました'); syncSoon(2000); });
  });
}

/* ---------- 履歴 ---------- */
var RES_LABEL = { now: '🪑すぐ座れた', later: '⏳途中で座れた', stood: '🧍座れなかった' };
var CROWD = ['', 'ガラガラ', 'ふつう', '混む', 'すし詰め'];
function renderHist() {
  if (!records.length) { $('h-out').innerHTML = '<p class="note">まだ記録がありません。</p>'; return; }
  var list = records.slice().sort(function (a, b) { return (b.date + b.time) < (a.date + a.time) ? -1 : 1; });
  $('h-out').innerHTML = '<p class="note">' + list.length + ' 件（新しい順）</p>' + list.slice(0, 300).map(function (r) {
    return '<div class="hrow"><button class="del" data-id="' + r.id + '">×</button><div>' +
      '<div class="when">' + esc(r.date) + '（' + DOW[r.dow] + '）' + esc(r.time) + '　' + esc(r.line) + '</div>' +
      '<div><b>' + esc(r.station) + ' ' + esc(r.train) + '</b>　' + r.car + '号車 ' + r.door + 'ドア　' + RES_LABEL[r.res] +
      (r.res === 'later' ? '（' + (r.seatAt ? esc(r.seatAt) + 'から' : laterCount(r) + '駅目') + '）' : '') +
      (r.crowd ? '　' + CROWD[r.crowd] : '') + '</div>' +
      (r.res !== 'stood' ? '<div><button type="button" class="offbtn mybtn" data-rid="' + r.id + '">🪑 自分の席：' + (r.mySeat ? r.mySeat + '番席' : 'まだ入れていない') + '（押すと直せます）</button></div>' : '') +
      ((r.offs || []).length ? '<div class="when">降りた人（押すと直せます）</div><div class="offbtns">' + r.offs.map(function (o, i) {
        return '<button type="button" class="offbtn" data-rid="' + r.id + '" data-i="' + i + '">' + o.car + '号車' + (seatText(o) ? ' ' + seatText(o) : '') + ' ' + esc(personLabel(o)) + ' → ' + esc(o.station) + '</button>';
      }).join('') + '</div>' : '') +
      (r.memo ? '<div class="when">' + esc(r.memo) + '</div>' : '') + '</div></div>';
  }).join('');
  $('h-out').querySelectorAll('.mybtn').forEach(function (b) {
    b.onclick = function () { var y = window.scrollY; editMySeat(b.dataset.rid, function () { renderHist(); window.scrollTo(0, y); }); };
  });
  $('h-out').querySelectorAll('.offbtn:not(.mybtn)').forEach(function (b) {
    b.onclick = function () { var y = window.scrollY; editSavedOff(b.dataset.rid, +b.dataset.i, function () { renderHist(); window.scrollTo(0, y); }); };
  });
  $('h-out').querySelectorAll('.del').forEach(function (b) {
    b.onclick = function () {
      if (!confirm('この記録を消しますか？')) return;
      records = records.filter(function (r) { return r.id !== b.dataset.id; });
      save(KEY_REC, records);
      markDeleted(b.dataset.id);
      renderHist();
      syncSoon(500);
    };
  });
}

/* ---------- 設定 ---------- */
function renderSet() {
  $('set-stations').value = conf.stations.join('、');
  $('set-sexes').value = conf.sexes.join('、');
  $('set-ages').value = conf.ages.join('、');
  $('set-jobs').value = conf.jobs.join('、');
  $('set-feats').value = conf.feats.join('、');
  $('set-first').value = conf.first || '';
  $('sync-url').value = conf.sync.url || '';
  $('sync-secret').value = conf.sync.secret || '';
  showCloud();
  var names = uniq(Object.keys(lines).concat(records.map(function (r) { return r.line; })));
  $('set-lines').innerHTML = names.map(function (n, i) {
    var c = lineConf(n);
    return '<div class="setline" data-i="' + i + '"><b>' + esc(n) + '</b><div class="row2">' +
      '<label>両数<input type="number" min="1" max="16" class="cars" value="' + c.cars + '"></label>' +
      '<label>1 両のドアの数<input type="number" min="1" max="6" class="doors" value="' + c.doors + '"></label></div>' +
      '<div class="row2"><label>端の席の数<input type="number" min="1" max="6" class="ends" value="' + c.ends + '"></label>' +
      '<label>ドアの間の席の数<input type="number" min="1" max="12" class="mids" value="' + c.mids + '"></label></div>' +
      '<label>メモ（例：1 号車は〇〇寄り）<input class="note" value="' + esc(c.note) + '"></label></div>';
  }).join('');
  $('set-lines').querySelectorAll('.setline').forEach(function (box) {
    var n = names[+box.dataset.i];
    box.querySelectorAll('input').forEach(function (inp) {
      inp.addEventListener('change', function () {
        lines[n] = {
          cars: Math.max(1, Math.min(16, +box.querySelector('.cars').value || 10)),
          doors: Math.max(1, Math.min(6, +box.querySelector('.doors').value || 4)),
          ends: Math.max(1, Math.min(6, +box.querySelector('.ends').value || 3)),
          mids: Math.max(1, Math.min(12, +box.querySelector('.mids').value || 7)),
          note: box.querySelector('.note').value.trim()
        };
        save(KEY_LINES, lines);
        toast('保存しました');
      });
    });
  });
}
$('set-stations').addEventListener('change', function () {
  var v = splitList($('set-stations').value);
  conf.stations = v.length ? v : STATION_DEFAULT.slice(); saveConf(); renderSet(); toast('駅を保存しました');
});
[['set-sexes', 'sexes', SEX_DEFAULT], ['set-ages', 'ages', AGE_DEFAULT], ['set-jobs', 'jobs', JOB_DEFAULT], ['set-feats', 'feats', FEAT_DEFAULT]].forEach(function (x) {
  $(x[0]).addEventListener('change', function () {
    var v = splitList($(x[0]).value);
    conf[x[1]] = v.length ? v : x[2].slice(); saveConf(); renderSet(); toast('保存しました');
  });
});
$('set-first').addEventListener('change', function () { conf.first = $('set-first').value; saveConf(); toast('保存しました'); });

$('set-export').onclick = function () {
  var d = new Date();
  var name = '通勤座席メモ_' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '.json';
  var blob = new Blob([JSON.stringify({ app: 'commute-seat', version: APP_VERSION, records: records, lines: lines, conf: conf }, null, 1)], { type: 'application/json' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
};
$('set-import').onchange = function (e) {
  var f = e.target.files[0];
  if (!f) return;
  var fr = new FileReader();
  fr.onload = function () {
    try {
      var d = JSON.parse(fr.result);
      if (!d || !Array.isArray(d.records)) throw new Error('形がちがいます');
      var have = {}, add = 0;
      records.forEach(function (r) { have[r.id] = 1; });
      var news = [];
      d.records.forEach(function (r) { if (!have[r.id]) { records.push(r); news.push(r); add++; } });
      markDirty(news);
      Object.keys(d.lines || {}).forEach(function (k) { if (!lines[k]) lines[k] = d.lines[k]; });
      if (d.conf && d.conf.memo) Object.keys(d.conf.memo).forEach(function (k) { if (!conf.memo[k]) conf.memo[k] = d.conf.memo[k]; });
      save(KEY_REC, records); save(KEY_LINES, lines); saveConf();
      toast(add + ' 件を戻しました（同じ記録は重ねません）');
      renderSet();
    } catch (err) { alert('読めませんでした：' + err.message); }
    e.target.value = '';
  };
  fr.readAsText(f);
};
$('set-clear').onclick = function () {
  if (!confirm('このスマホの記録をぜんぶ消します（スプレッドシートの記録は消えません）。よいですか？')) return;
  records = []; save(KEY_REC, records);
  toast('消しました');
  renderSet();
};

/* 見本のデータ（使い方を見るため）。路線名に［見本］が付くので、あとで履歴から分かる */
$('set-sample').onclick = function () {
  if (!confirm('見本のデータを 60 件入れます。よいですか？')) return;
  var line = '［見本］' + LINE_DEFAULT, trains = ['7:02 準急', '7:12 急行', '7:21 急行'];
  var good = { '7:02 準急': ['3-2', '8-1'], '7:12 急行': ['1-1', '10-4'], '7:21 急行': ['5-3', '6-1'] };
  var S = conf.stations, d0 = new Date(); d0.setDate(d0.getDate() - 90);
  var n = 0;
  function rnd(k) { return Math.floor(Math.random() * k); }
  for (var i = 0; n < 60 && i < 120; i++) {
    var d = new Date(d0); d.setDate(d0.getDate() + i);
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    var tr = trains[n % 3], g = good[tr], from = S[0];
    var useGood = Math.random() < 0.55, car, door;
    if (useGood) { var p = g[rnd(g.length)].split('-'); car = +p[0]; door = +p[1]; }
    else { car = 1 + rnd(10); door = 1 + rnd(4); }
    var chance = useGood ? 0.8 : 0.4, x = Math.random(), res, seatAt = null;
    if (x < chance * 0.4) { res = 'now'; seatAt = from; }
    else if (x < chance) { res = 'later'; seatAt = Math.random() < 0.6 ? S[2] : S[1 + rnd(S.length - 2)]; }
    else res = 'stood';
    var offs = [];
    for (var k = rnd(4); k > 0; k--) {
      var st = Math.random() < 0.6 ? S[2] : S[1 + rnd(S.length - 1)];
      var tags = [SEX_DEFAULT[rnd(2)], AGE_DEFAULT[rnd(4)], JOB_DEFAULT[rnd(3)]];
      if (Math.random() < 0.6) tags.push(FEAT_DEFAULT[rnd(FEAT_DEFAULT.length)]);
      if (Math.random() < 0.3) tags.push(FEAT_DEFAULT[rnd(FEAT_DEFAULT.length)]);
      offs.push(fillCompat({ car: Math.random() < 0.5 ? car : 1 + rnd(10), seat: 1 + rnd(54), tags: uniq(tags), station: st, memo: '' }, lineConf(LINE_DEFAULT)));
    }
    var r = {
      id: 'sample' + n + Math.random().toString(36).slice(2, 6),
      date: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()), dow: d.getDay(),
      time: pad(+tr.split(':')[0]) + ':' + tr.split(':')[1].slice(0, 2), line: line, station: from, train: tr,
      car: car, door: door, res: res, seatAt: seatAt, crowd: 2 + rnd(3), memo: '', offs: offs
    };
    r.later = laterCount(r);
    records.push(r);
    n++;
  }
  lines[line] = { cars: 10, doors: 4, note: '' };
  save(KEY_REC, records); save(KEY_LINES, lines);
  toast('見本を ' + n + ' 件入れました');
  renderSet();
};

/* ---------- スプレッドシートへの保存（GAS） ---------- */
if (!conf.sync) conf.sync = { url: '', secret: '', lastAt: 0, lastMsg: '' };
function isSample(r) { return String(r.line || '').indexOf('［見本］') === 0; }
function markDirty(list) {
  var d = load(KEY_DIRTY, []);
  list.forEach(function (r) { if (!isSample(r) && d.indexOf(r.id) < 0) d.push(r.id); });
  save(KEY_DIRTY, d); showCloud();
}
function markDeleted(id) {
  var d = load(KEY_DIRTY, []).filter(function (x) { return x !== id; });
  save(KEY_DIRTY, d);
  if (id.indexOf('sample') === 0) { showCloud(); return; }
  var g = load(KEY_DELETED, []);
  if (g.indexOf(id) < 0) g.push(id);
  save(KEY_DELETED, g); showCloud();
}
function pending() { return load(KEY_DIRTY, []).length + load(KEY_DELETED, []).length; }
function showCloud() {
  var el = $('cloud');
  if (!conf.sync.url) { el.textContent = ''; return; }
  var n = pending();
  el.textContent = n ? '☁ 未送信 ' + n : '☁ ✓';
  el.title = conf.sync.lastMsg || '';
  if ($('sync-status')) $('sync-status').textContent = (n ? 'まだ送っていない記録：' + n + ' 件。' : 'ぜんぶ送ってあります。') +
    (conf.sync.lastAt ? '　最後に送った時刻：' + new Date(conf.sync.lastAt).toLocaleString('ja-JP') : '') +
    (conf.sync.lastMsg ? '　' + conf.sync.lastMsg : '');
}
async function gasCall(body) {
  body.secret = conf.sync.secret;
  var res = await fetch(conf.sync.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow' });
  var t = await res.text(), j;
  try { j = JSON.parse(t); } catch (e) { throw new Error('保存先から答えが読めません（許可がまだ・URL ちがい？）'); }
  if (!j.ok) throw new Error(j.error || 'うまくいきませんでした');
  return j;
}
var syncing = false, syncTimer = null;
function syncSoon(ms) { clearTimeout(syncTimer); syncTimer = setTimeout(function () { syncNow(false); }, ms || 1000); }
async function syncNow(manual) {
  if (!conf.sync.url || !conf.sync.secret) { if (manual) toast('先に保存先の URL と合言葉を入れてください'); return; }
  if (syncing) return;
  if (navigator.onLine === false) { if (manual) toast('電波がありません。あとで自動で送ります'); return; }
  var dirty = load(KEY_DIRTY, []), deleted = load(KEY_DELETED, []);
  var byId = {};
  records.forEach(function (r) { byId[r.id] = r; });
  var send = dirty.map(function (id) { return byId[id]; }).filter(function (r) { return r && !isSample(r); });
  syncing = true;
  if (manual) toast('送っています…');
  try {
    var c = JSON.parse(JSON.stringify(conf)); delete c.sync;   // URL と合言葉はシートに書かない
    var j = await gasCall({ action: 'save', records: send, deleted: deleted, conf: c, lines: lines, app: APP_VERSION });
    // 送っている間に増えた分は残す
    save(KEY_DIRTY, load(KEY_DIRTY, []).filter(function (id) { return dirty.indexOf(id) < 0; }));
    save(KEY_DELETED, load(KEY_DELETED, []).filter(function (id) { return deleted.indexOf(id) < 0; }));
    conf.sync.lastAt = Date.now(); conf.sync.lastMsg = 'スプレッドシートの記録 ' + j.total + ' 件';
    saveConf();
    if (manual) toast('送りました（' + send.length + ' 件・シートは全部で ' + j.total + ' 件）');
  } catch (err) {
    conf.sync.lastMsg = '送れませんでした：' + err.message; saveConf();
    if (manual) toast(conf.sync.lastMsg);
  } finally { syncing = false; showCloud(); }
}
async function pullNow() {
  if (!conf.sync.url || !conf.sync.secret) { toast('先に保存先の URL と合言葉を入れてください'); return; }
  if (!confirm('スプレッドシートの記録をこのスマホに戻します（このスマホにない記録だけ足します）。よいですか？')) return;
  toast('読んでいます…');
  try {
    var j = await gasCall({ action: 'pull' });
    var have = {}, add = 0;
    records.forEach(function (r) { have[r.id] = 1; });
    (j.records || []).forEach(function (r) { if (r && r.id && !have[r.id]) { records.push(r); add++; } });
    if (j.lines) Object.keys(j.lines).forEach(function (k) { if (!lines[k]) lines[k] = j.lines[k]; });
    if (j.conf) {
      Object.keys(j.conf.memo || {}).forEach(function (k) { if (!conf.memo[k] && j.conf.memo[k]) conf.memo[k] = j.conf.memo[k]; });
      ['first', 'stations', 'sexes', 'ages', 'jobs', 'feats'].forEach(function (k) { if (j.conf[k] && (!records.length || add === records.length)) conf[k] = j.conf[k]; });
    }
    save(KEY_REC, records); save(KEY_LINES, lines); saveConf();
    toast('スプレッドシートから ' + add + ' 件を戻しました');
    renderSet();
  } catch (err) { toast('戻せませんでした：' + err.message); }
}
/* 「つなぐ QR」：…/commute-seat/#setup=<URL と合言葉> で開くと設定に入る（# より後ろはサーバーへ送られない） */
function readSetupHash() {
  var m = location.hash.match(/setup=([^&]+)/);
  if (!m) return;
  try {
    var b = m[1].replace(/-/g, '+').replace(/_/g, '/');
    var d = JSON.parse(decodeURIComponent(escape(atob(b))));
    if (d.u && d.s) {
      conf.sync.url = d.u; conf.sync.secret = d.s; saveConf();
      markDirty(records);
      setTimeout(function () { toast('スプレッドシートにつなぎました'); syncNow(false); }, 400);
    }
  } catch (e) { toast('つなぐ QR が読めませんでした'); }
  history.replaceState(null, '', location.pathname + location.search);
}
$('sync-url').addEventListener('change', function () {
  var first = !conf.sync.url;
  conf.sync.url = $('sync-url').value.trim(); saveConf();
  if (first) markDirty(records);
  showCloud();
});
$('sync-secret').addEventListener('change', function () { conf.sync.secret = $('sync-secret').value.trim(); saveConf(); });
$('sync-now').onclick = function () { syncNow(true); };
$('sync-pull').onclick = pullNow;
window.addEventListener('online', function () { syncSoon(2000); });
document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && pending()) syncSoon(1500); });

/* ---------- 起動 ---------- */
(function start() {
  save(KEY_LINES, lines); saveConf();
  var dr = load(KEY_DRAFT, null);
  // 12 時間以内の入れかけがあれば戻す
  if (dr && dr.sel && Date.now() - dr.at < 12 * 3600 * 1000) {
    sel = dr.sel; if (!sel.offs) sel.offs = [];
    if (!sel.o || !sel.o.tags) sel.o = emptyO(sel.o && sel.o.car);   // v1.3.0 までの入れかけは降りた人の欄だけ空に
    if (dr.omemo && !sel.o.memo) sel.o.memo = dr.omemo;
    $('r-line').value = dr.line || LINE_DEFAULT; $('r-train').value = dr.train || '';
    $('r-memo').value = dr.memo || '';
    $('r-date').value = dr.date; $('r-time').value = dr.time;
    if (busy()) setTimeout(function () { toast('入れかけの記録を戻しました'); }, 300);
  } else {
    setNow();
    guessDefault();
  }
  refreshRec();
  readSetupHash();
  showCloud();
  if (pending()) syncSoon(3000);
})();

AutoUpdate.start({
  isBusy: function () { return curTab === 'rec' && busy(); },   // 記録の途中なら待つ（入れかけはしまってあるので消えはしない）
  beforeReload: saveDraft,
  onWaiting: function () { toast('新しい版が届きました。記録が終わったら入れかわります'); }
});
document.addEventListener('click', function () { setTimeout(function () { if (!busy()) AutoUpdate.idle(); }, 500); });
