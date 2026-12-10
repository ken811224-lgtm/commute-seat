# 通勤座席メモ

朝の通勤電車で、どの列車のどの入り口（号車・ドア）から乗れば座りやすいかをためていくスマホ用のアプリ（HTML 1 式・サーバー不要）。

- 部品：index.html・style.css・stations.js（駅の公式情報）・app.js・manifest.json・icon.svg・sw.js・auto-update.js
- データ：スマホの中（localStorage の `commute-seat-records`・`commute-seat-lines`）。外へは送らない
- 点のつけ方：すぐ座れた 100、途中で座れた 80 から 1 駅ごとに −10（最低 20）、座れなかった 0。
  おすすめの順位は、記録が少ない乗り口を全体の平均に寄せた点（4 回分の重み）で決める
- 版を上げるとき：app.js の APP_VERSION と sw.js の CACHE を両方上げる
- 試すとき：このフォルダで `python -m http.server 8795`（.claude/launch.json の「通勤座席メモ」）
- 公開先：https://ken811224-lgtm.github.io/commute-seat/（GitHub ken811224-lgtm/commute-seat）。スマホで開く QR は docs\スマホで開くQR.png
- 公開のしかた：`.\publish.ps1 "変えたこと"`（GitHub へ公開＋OneDrive\claudecode へ控え）
- スプレッドシート保存：gas-deploy\（GitHub に上げない。Code.js・URL.txt・secret.txt・つなぐQR.png・やり方.txt）。GAS を直したら やり方.txt の手順で push・deploy
