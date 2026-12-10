# 通勤座席メモを GitHub Pages に公開して、OneDrive\claudecode にも控えを置く
#   .\publish.ps1 "変えたこと"
# 先に app.js の APP_VERSION・sw.js の CACHE・CHANGELOG.md を一緒に上げておく
param([string]$desc = "update")
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$v = (Select-String -Path app.js -Pattern "APP_VERSION = '([^']+)'").Matches[0].Groups[1].Value
$c = (Select-String -Path sw.js -Pattern "PREFIX \+ 'v([^']+)'").Matches[0].Groups[1].Value
if ($v -ne $c) { throw "app.js の版 $v と sw.js の CACHE $c がちがいます" }
git add -A
git commit -m "v$v $desc" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
git push
if ($LASTEXITCODE -ne 0) { throw "push に失敗" }
$od = $env:OneDrive; if (-not $od) { $od = Join-Path $env:USERPROFILE "OneDrive" }
$t = Join-Path (Join-Path $od "claudecode") (Split-Path $PSScriptRoot -Leaf)
robocopy $PSScriptRoot $t /E /XD .git /R:2 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "OneDrive へのコピーに失敗" }
Write-Host "公開しました v$v  https://ken811224-lgtm.github.io/commute-seat/（1 分ほどで入れかわる）"
