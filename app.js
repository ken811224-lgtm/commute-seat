/* 通勤座席メモ：朝の電車で「どの列車の・何号車の・どのドアから乗れば座れたか」をためて、座りやすい乗り口を出す */
var APP_VERSION = '1.0.0';
document.getElementById('ver').textContent = 'v' + APP_VERSION;

var KEY_REC = 'commute-seat-records';
var KEY_LINES = 'commute-seat-lines';
var DOW = ['日', '月', '火', '水', '木', '金', '土'];

function $(id) { return document.getElementById(id); }
function load(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
function save(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function pad(n) { return (n < 10 ? '0' : '') + n; }
function toast(msg) { var t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(function () { t.classList.remove('show'); }, 2200); }

var records = load(KEY_REC, []);
var lines = load(KEY_LINES, {});      // { 路線名: { cars: 10, doors: 4, note: '1号車は〇〇寄り' } }

function lineConf(name) {
  var c = lines[name] || {};
  return { cars: c.cars || 10, doors: c.doors || 4, note: c.note || '' };
}

/* ---------- 点のつけ方 ----------
 * すぐ座れた 100 点、途中で座れた 80 点から 1 駅ごとに 10 点ずつ下げる（20 点まで）、座れなかった 0 点 */
function score(r) {
  if (r.res === 'now') return 100;
  if (r.res === 'later') return Math.max(20, 80 - 10 * ((r.later || 1) - 1));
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
function uniq(arr) { var o = {}, out = []; arr.forEach(function (v) { if (v && !o[v]) { o[v] = 1; out.push(v); } }); return out; }

/* 乗り口ごとにまとめる。点は記録が少ないと全体の平均に寄せる（1〜2 回のまぐれで 1 位にならないように） */
function aggregate(recs) {
  var g = {}, total = 0;
  recs.forEach(function (r) {
    var k = r.car + '-' + r.door;
    var a = g[k] || (g[k] = { car: r.car, door: r.door, n: 0, now: 0, later: 0, stood: 0, sum: 0, laterSum: 0 });
    a.n++; a[r.res]++; a.sum += score(r); total += score(r);
    if (r.res === 'later') a.laterSum += (r.later || 1);
  });
  var avgAll = recs.length ? total / recs.length : 50, M = 4;
  return Object.keys(g).map(function (k) {
    var a = g[k];
    a.avg = a.sum / a.n;
    a.adj = (a.sum + avgAll * M) / (a.n + M);
    a.seatRate = (a.now + a.later) / a.n;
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
  if (t === 'sum') renderSum();
  if (t === 'hist') renderHist();
  if (t === 'set') renderSet();
  if (t === 'rec') refreshRec();
  window.scrollTo(0, 0);
}

/* ---------- 記録 ---------- */
var sel = { car: null, door: null, res: null, later: null, crowd: null };

function setNow() {
  var d = new Date();
  $('r-date').value = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  $('r-time').value = pad(d.getHours()) + ':' + pad(d.getMinutes());
}

/* 開いたとき：いまの時刻にいちばん近い、よく乗る列車を入れておく */
function guessDefault() {
  if (!records.length) return;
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
  if (best) { $('r-line').value = best[0]; $('r-station').value = best[1]; $('r-train').value = best[2]; }
}

function fillDatalists() {
  var line = $('r-line').value.trim(), st = $('r-station').value.trim();
  $('dl-line').innerHTML = uniq(records.map(function (r) { return r.line; }).concat(Object.keys(lines)))
    .map(function (v) { return '<option value="' + esc(v) + '">'; }).join('');
  $('dl-station').innerHTML = uniq(records.filter(function (r) { return !line || r.line === line; }).map(function (r) { return r.station; }))
    .map(function (v) { return '<option value="' + esc(v) + '">'; }).join('');
  var trains = uniq(records.filter(function (r) { return (!line || r.line === line) && (!st || r.station === st); })
    .map(function (r) { return r.train; })).sort(sortTrains);
  $('dl-train').innerHTML = trains.map(function (v) { return '<option value="' + esc(v) + '">'; }).join('');
  // よく乗る列車をボタンで（最大 6 本）
  $('r-recent-trains').innerHTML = trains.slice(0, 6).map(function (v) {
    return '<button type="button" data-t="' + esc(v) + '">' + esc(v) + '</button>';
  }).join('');
  $('r-recent-trains').querySelectorAll('button').forEach(function (b) {
    b.onclick = function () { $('r-train').value = b.dataset.t; refreshRec(); };
  });
}

function buildGrid(el, n, cur, label, onPick) {
  var h = '';
  for (var i = 1; i <= n; i++) h += '<button type="button" data-v="' + i + '"' + (cur === i ? ' class="on"' : '') + '>' + i + (label || '') + '</button>';
  el.innerHTML = h;
  el.querySelectorAll('button').forEach(function (b) {
    b.onclick = function () { onPick(+b.dataset.v); };
  });
}

function refreshRec() {
  var line = $('r-line').value.trim();
  var c = lineConf(line);
  if (sel.car > c.cars) sel.car = null;
  if (sel.door > c.doors) sel.door = null;
  $('r-carnote').textContent = c.note ? '（' + c.note + '）' : '';
  buildGrid($('r-cars'), c.cars, sel.car, '', function (v) { sel.car = v; refreshRec(); });
  $('r-doors').style.gridTemplateColumns = 'repeat(' + Math.min(c.doors, 5) + ', 1fr)';
  buildGrid($('r-doors'), c.doors, sel.door, '', function (v) { sel.door = v; refreshRec(); });
  buildGrid($('r-later'), 10, sel.later, '駅', function (v) { sel.later = v; refreshRec(); });
  document.querySelectorAll('.result3 button').forEach(function (b) { b.classList.toggle('on', b.dataset.res === sel.res); });
  $('r-laterbox').classList.toggle('hidden', sel.res !== 'later');
  document.querySelectorAll('#r-crowd button').forEach(function (b) { b.classList.toggle('on', +b.dataset.v === sel.crowd); });
  fillDatalists();
  renderHint();
}

/* 記録の画面にも、その列車のおすすめを小さく出す（押すと号車・ドアが入る） */
function renderHint() {
  var line = $('r-line').value.trim(), st = $('r-station').value.trim(), tr = $('r-train').value.trim();
  var box = $('r-hint');
  if (!line || !st || !tr) { box.innerHTML = ''; return; }
  var ag = aggregate(filterRecs(line, st, tr, ''));
  if (!ag.length) { box.innerHTML = '<div class="card">この列車の記録はまだありません。</div>'; return; }
  box.innerHTML = '<div class="card">この列車のおすすめ：' + ag.slice(0, 3).map(function (a) {
    return '<button type="button" data-c="' + a.car + '" data-d="' + a.door + '">' + a.car + '号車 ' + a.door + 'ドア（' + (a.now + a.later) + '/' + a.n + '）</button>';
  }).join('') + '</div>';
  box.querySelectorAll('button').forEach(function (b) {
    b.onclick = function () { sel.car = +b.dataset.c; sel.door = +b.dataset.d; refreshRec(); };
  });
}

document.querySelectorAll('.result3 button').forEach(function (b) {
  b.onclick = function () { sel.res = b.dataset.res; if (sel.res !== 'later') sel.later = null; refreshRec(); };
});
document.querySelectorAll('#r-crowd button').forEach(function (b) {
  b.onclick = function () { var v = +b.dataset.v; sel.crowd = sel.crowd === v ? null : v; refreshRec(); };
});
['r-line', 'r-station', 'r-train'].forEach(function (id) {
  $(id).addEventListener('change', refreshRec);
});

$('r-save').onclick = function () {
  var line = $('r-line').value.trim(), st = $('r-station').value.trim(), tr = $('r-train').value.trim();
  var miss = [];
  if (!line) miss.push('路線');
  if (!st) miss.push('乗る駅');
  if (!tr) miss.push('列車');
  if (!sel.car) miss.push('号車');
  if (!sel.door) miss.push('ドア');
  if (!sel.res) miss.push('座れたか');
  if (sel.res === 'later' && !sel.later) miss.push('何駅目');
  if (miss.length) { toast('まだ選んでいません：' + miss.join('・')); return; }
  var date = $('r-date').value, dt = new Date(date + 'T00:00:00');
  records.push({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    date: date, dow: dt.getDay(), time: $('r-time').value,
    line: line, station: st, train: tr, car: sel.car, door: sel.door,
    res: sel.res, later: sel.res === 'later' ? sel.later : null,
    crowd: sel.crowd, memo: $('r-memo').value.trim()
  });
  save(KEY_REC, records);
  // 路線・駅・列車はそのまま残す（明日も同じのに乗ることが多いので）。号車・結果は空にする
  sel = { car: null, door: null, res: null, later: null, crowd: null };
  $('r-memo').value = '';
  setNow();
  refreshRec();
  toast('記録しました（' + records.length + ' 件目）');
  window.scrollTo(0, 0);
};

/* ---------- おすすめ・集計で使う選択欄 ---------- */
function fillSelect(el, values, keep, allLabel) {
  var cur = keep != null ? keep : el.value;
  el.innerHTML = (allLabel ? '<option value="">' + allLabel + '</option>' : '') +
    values.map(function (v) { return '<option' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('');
  if (!allLabel && values.length && values.indexOf(cur) < 0) el.value = values[0];
}
function chainSelects(p, allLabel) {
  var L = $(p + '-line'), S = $(p + '-station'), T = $(p + '-train');
  fillSelect(L, uniq(records.map(function (r) { return r.line; })), null, allLabel);
  fillSelect(S, uniq(records.filter(function (r) { return !L.value || r.line === L.value; }).map(function (r) { return r.station; })), null, allLabel);
  fillSelect(T, uniq(records.filter(function (r) { return (!L.value || r.line === L.value) && (!S.value || r.station === S.value); })
    .map(function (r) { return r.train; })).sort(sortTrains), null, allLabel);
}

/* ---------- おすすめ ---------- */
function renderBest() {
  if (!records.length) { $('b-out').innerHTML = '<p class="note">まだ記録がありません。「記録」から入れてください。</p>'; return; }
  chainSelects('b', null);
  var recs = filterRecs($('b-line').value, $('b-station').value, $('b-train').value, $('b-weekday').checked ? 'wd' : '');
  var ag = aggregate(recs);
  var c = lineConf($('b-line').value);
  var h = '<p class="note">この列車の記録 ' + recs.length + ' 件' + (c.note ? '　／　' + esc(c.note) : '') + '</p>';
  if (!ag.length) { $('b-out').innerHTML = h + '<p class="note">条件に合う記録がありません。</p>'; return; }
  ag.slice(0, 5).forEach(function (a, i) {
    h += '<div class="rank' + (i === 0 ? ' top' : '') + '"><div class="no">' + (i + 1) + '</div><div style="flex:1">' +
      '<div class="pos">' + a.car + '号車 ' + a.door + 'ドア</div>' +
      '<div class="det">' + a.n + '回のうち すぐ ' + a.now + '・途中 ' + a.later + (a.laterAvg ? '（平均 ' + a.laterAvg.toFixed(1) + ' 駅目）' : '') + '・立ち ' + a.stood +
      (a.n < 3 ? '　<b>※記録が少なめ</b>' : '') + '</div>' +
      '<div class="bar"><i style="width:' + Math.round(a.adj) + '%"></i></div></div></div>';
  });
  // まだ試していない乗り口（記録が少ないうちは、ためしに乗ってみると集計が育つ）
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
}
['b-line', 'b-station', 'b-train', 'b-weekday'].forEach(function (id) { $(id).addEventListener('change', renderBest); });

/* ---------- 集計 ---------- */
function heatColor(v) {
  // 0 点＝薄い赤 → 100 点＝濃い緑
  var h = Math.round(v * 1.2), l = 88 - Math.round(v * 0.25);
  return 'hsl(' + h + ',55%,' + l + '%)';
}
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

  if ($('s-line').value) {
    var c = lineConf($('s-line').value), map = {};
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

  // 列車ごとの座りやすさ
  var byTrain = {};
  recs.forEach(function (r) {
    var k = r.line + '｜' + r.station + '｜' + r.train;
    var t = byTrain[k] || (byTrain[k] = { k: k, train: r.train, n: 0, seat: 0, sum: 0 });
    t.n++; if (r.res !== 'stood') t.seat++; t.sum += score(r);
  });
  var tl = Object.keys(byTrain).map(function (k) { return byTrain[k]; }).sort(function (x, y) { return sortTrains(x.train, y.train); });
  if (tl.length > 1) {
    h += '<h2>列車ごと</h2><table class="list"><tr><th>列車</th><th>回数</th><th>座れた</th><th>点</th></tr>' +
      tl.map(function (t) { return '<tr><td>' + esc(t.k) + '</td><td>' + t.n + '</td><td>' + Math.round(t.seat / t.n * 100) + '%</td><td>' + Math.round(t.sum / t.n) + '</td></tr>'; }).join('') + '</table>';
  }

  // 曜日ごと
  var byDow = [0, 1, 2, 3, 4, 5, 6].map(function () { return { n: 0, sum: 0 }; });
  recs.forEach(function (r) { byDow[r.dow].n++; byDow[r.dow].sum += score(r); });
  h += '<h2>曜日ごと</h2><table class="list"><tr><th>曜日</th><th>回数</th><th>点</th></tr>' +
    [1, 2, 3, 4, 5, 6, 0].filter(function (i) { return byDow[i].n; }).map(function (i) {
      return '<tr><td>' + DOW[i] + '</td><td>' + byDow[i].n + '</td><td>' + Math.round(byDow[i].sum / byDow[i].n) + '</td></tr>';
    }).join('') + '</table>';
  $('s-out').innerHTML = h;
}
['s-line', 's-station', 's-train', 's-dow'].forEach(function (id) { $(id).addEventListener('change', renderSum); });

/* ---------- 履歴 ---------- */
var RES_LABEL = { now: '🪑すぐ座れた', later: '⏳途中で座れた', stood: '🧍座れなかった' };
var CROWD = ['', 'ガラガラ', 'ふつう', '混む', 'すし詰め'];
function renderHist() {
  if (!records.length) { $('h-out').innerHTML = '<p class="note">まだ記録がありません。</p>'; return; }
  var list = records.slice().sort(function (a, b) { return (b.date + b.time) < (a.date + a.time) ? -1 : 1; });
  $('h-out').innerHTML = '<p class="note">' + list.length + ' 件（新しい順）</p>' + list.slice(0, 300).map(function (r) {
    return '<div class="hrow"><button class="del" data-id="' + r.id + '">×</button><div>' +
      '<div class="when">' + esc(r.date) + '（' + DOW[r.dow] + '）' + esc(r.time) + '　' + esc(r.line) + '・' + esc(r.station) + '</div>' +
      '<div><b>' + esc(r.train) + '</b>　' + r.car + '号車 ' + r.door + 'ドア　' + RES_LABEL[r.res] + (r.later ? '（' + r.later + '駅目）' : '') +
      (r.crowd ? '　' + CROWD[r.crowd] : '') + '</div>' +
      (r.memo ? '<div class="when">' + esc(r.memo) + '</div>' : '') + '</div></div>';
  }).join('');
  $('h-out').querySelectorAll('.del').forEach(function (b) {
    b.onclick = function () {
      if (!confirm('この記録を消しますか？')) return;
      records = records.filter(function (r) { return r.id !== b.dataset.id; });
      save(KEY_REC, records);
      renderHist();
    };
  });
}

/* ---------- 設定 ---------- */
function renderSet() {
  var names = uniq(records.map(function (r) { return r.line; }).concat(Object.keys(lines)));
  if (!names.length) { $('set-lines').innerHTML = '<p class="note">記録を入れると、ここに路線が出ます。</p>'; return; }
  $('set-lines').innerHTML = names.map(function (n, i) {
    var c = lineConf(n);
    return '<div class="setline" data-i="' + i + '"><b>' + esc(n) + '</b><div class="row2">' +
      '<label>両数<input type="number" min="1" max="16" class="cars" value="' + c.cars + '"></label>' +
      '<label>1 両のドアの数<input type="number" min="1" max="6" class="doors" value="' + c.doors + '"></label></div>' +
      '<label>メモ（例：1 号車は〇〇寄り・階段は 5 号車）<input class="note" value="' + esc(c.note) + '"></label></div>';
  }).join('');
  $('set-lines').querySelectorAll('.setline').forEach(function (box) {
    var n = names[+box.dataset.i];
    box.querySelectorAll('input').forEach(function (inp) {
      inp.addEventListener('change', function () {
        lines[n] = {
          cars: Math.max(1, Math.min(16, +box.querySelector('.cars').value || 10)),
          doors: Math.max(1, Math.min(6, +box.querySelector('.doors').value || 4)),
          note: box.querySelector('.note').value.trim()
        };
        save(KEY_LINES, lines);
        toast('保存しました');
      });
    });
  });
}

$('set-export').onclick = function () {
  var d = new Date();
  var name = '通勤座席メモ_' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '.json';
  var blob = new Blob([JSON.stringify({ app: 'commute-seat', version: APP_VERSION, records: records, lines: lines }, null, 1)], { type: 'application/json' });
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
      d.records.forEach(function (r) { if (!have[r.id]) { records.push(r); add++; } });
      Object.keys(d.lines || {}).forEach(function (k) { if (!lines[k]) lines[k] = d.lines[k]; });
      save(KEY_REC, records); save(KEY_LINES, lines);
      toast(add + ' 件を戻しました（同じ記録は重ねません）');
      renderSet();
    } catch (err) { alert('読めませんでした：' + err.message); }
    e.target.value = '';
  };
  fr.readAsText(f);
};
$('set-clear').onclick = function () {
  if (!confirm('記録をぜんぶ消します。元に戻せません。先に「控えを保存」しましたか？')) return;
  records = []; save(KEY_REC, records);
  toast('消しました');
  renderSet();
};

/* 見本のデータ（使い方を見るため）。路線名に［見本］が付くので、あとで履歴から分かる */
$('set-sample').onclick = function () {
  if (!confirm('見本のデータを 60 件入れます。よいですか？')) return;
  var line = '［見本］〇〇線 上り', st = '△△駅', trains = ['7:02 各停', '7:12 急行', '7:21 各停'];
  // 乗り口ごとの「座れる見込み」をかってに決めておく
  var good = { '7:02 各停': ['3-2', '8-1'], '7:12 急行': ['1-1', '10-4'], '7:21 各停': ['5-3', '6-1'] };
  var d0 = new Date(); d0.setDate(d0.getDate() - 90);
  var n = 0;
  for (var i = 0; n < 60 && i < 120; i++) {
    var d = new Date(d0); d.setDate(d0.getDate() + i);
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    var tr = trains[n % 3], g = good[tr];
    var useGood = Math.random() < 0.55;
    var car, door;
    if (useGood) { var p = g[Math.floor(Math.random() * g.length)].split('-'); car = +p[0]; door = +p[1]; }
    else { car = 1 + Math.floor(Math.random() * 10); door = 1 + Math.floor(Math.random() * 4); }
    var chance = useGood ? 0.8 : 0.3, x = Math.random(), res, later = null;
    if (x < chance * 0.6) res = 'now';
    else if (x < chance) { res = 'later'; later = 1 + Math.floor(Math.random() * 4); }
    else res = 'stood';
    records.push({
      id: 'sample' + n + Math.random().toString(36).slice(2, 6),
      date: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()), dow: d.getDay(),
      time: tr.split(' ')[0].padStart(5, '0'), line: line, station: st, train: tr,
      car: car, door: door, res: res, later: later, crowd: 2 + Math.floor(Math.random() * 3), memo: ''
    });
    n++;
  }
  lines[line] = { cars: 10, doors: 4, note: '1号車は先頭（◇◇寄り）' };
  save(KEY_REC, records); save(KEY_LINES, lines);
  toast('見本を ' + n + ' 件入れました');
  renderSet();
};

/* ---------- 起動 ---------- */
setNow();
guessDefault();
refreshRec();

AutoUpdate.start({
  isBusy: function () { return curTab === 'rec' && (sel.car || sel.res); },   // 記録の途中なら待つ
  onWaiting: function () { toast('新しい版が届きました。記録が終わったら入れかわります'); }
});
// 記録したあと・タブを変えたあとに、待っていた入れかえをする
document.addEventListener('click', function () { setTimeout(function () { if (!(sel.car || sel.res)) AutoUpdate.idle(); }, 500); });
