# Забрать ночной снимок базы горничной с сервера на этот компьютер (копия вне сервера).
# Запуск: powershell -ExecutionPolicy Bypass -File deploy\pull-backup.ps1
# Каждый день сам — Планировщик заданий Windows с этой же командой (ключ SSH без пароля).
# Копии: maid-ГГГГ-ММ-ДД.sqlite в папке $Dest, хранятся последние $Keep. Поднять на сервере — deploy/restore.sh.
# Куда заходить (ревью 03.12.2026, Б-14, Б-15): адрес, пользователь и ключ — в tools\server.local (в git не идёт; образец —
# tools\server.local.example) или в переменных окружения MAID_SSH_HOST, MAID_SSH_USER, MAID_SSH_KEY (они важнее файла).
# Пользователь по умолчанию — root. -Server "пользователь@адрес" и -Key — вместо настройки.
param(
  [string]$Dest = (Join-Path $env:USERPROFILE "Documents\Горничная — копии базы"),
  [string]$Server = "",
  [string]$Key = "",
  [int]$Keep = 30
)
$ErrorActionPreference = "Stop"

$conf = @{}
$confFile = Join-Path $PSScriptRoot "..\tools\server.local"
if (Test-Path -LiteralPath $confFile) {
  foreach ($line in Get-Content -LiteralPath $confFile -Encoding UTF8) {
    $l = $line.Trim()
    if ($l -eq "" -or $l.StartsWith("#") -or -not $l.Contains("=")) { continue }
    $i = $l.IndexOf("=")
    $conf[$l.Substring(0, $i).Trim()] = $l.Substring($i + 1).Trim().Trim('"', "'")
  }
}
function Get-MaidSetting([string]$Name) {
  $v = [Environment]::GetEnvironmentVariable($Name)
  if ([string]::IsNullOrWhiteSpace($v)) { $v = $conf[$Name] }
  if ($null -eq $v) { return "" }
  return $v.Trim()
}
if (-not $Server) {
  $hostName = Get-MaidSetting "MAID_SSH_HOST"
  if (-not $hostName) {
    throw "Адрес сервера не задан. Впишите его в tools\server.local (строка MAID_SSH_HOST=…; образец — tools\server.local.example) или в переменную окружения MAID_SSH_HOST."
  }
  if ($hostName -notmatch '^[A-Za-z0-9.-]+$') { throw "Адрес сервера «$hostName» не похож на IP или имя — поправьте MAID_SSH_HOST в tools\server.local." }
  $user = Get-MaidSetting "MAID_SSH_USER"
  if (-not $user) { $user = "root" }
  if ($user -cnotmatch '^[a-z_][a-z0-9_-]*$') { throw "Пользователь «$user» не похож на имя пользователя Linux — поправьте MAID_SSH_USER в tools\server.local." }
  $Server = "$user@$hostName"
}
if (-not $Key) {
  $Key = Get-MaidSetting "MAID_SSH_KEY"
  if (-not $Key) { $Key = Join-Path $env:USERPROFILE ".ssh\maid_vps" }
  elseif ($Key.StartsWith("~")) { $Key = Join-Path $env:USERPROFILE $Key.Substring(1).TrimStart('/', '\') }
}

New-Item -ItemType Directory -Force -Path $Dest | Out-Null
$ssh = @("-i", $Key, "-o", "BatchMode=yes", "-o", "ConnectTimeout=20")
# Снимок — в домашнюю папку того, кто вошёл (root или пользователь выкладки, deploy/harden-ssh.sh): в /root другой не пишет.
& ssh @ssh $Server "cd /srv && docker compose cp maid:/data/snapshots/latest.sqlite ~/maid-latest.sqlite"
if ($LASTEXITCODE -ne 0) { throw "Сервер не отдал снимок (код $LASTEXITCODE)." }
$tmp = Join-Path $Dest "latest.tmp"
& scp @ssh "${Server}:maid-latest.sqlite" $tmp
if ($LASTEXITCODE -ne 0) { throw "Не удалось скачать снимок (код $LASTEXITCODE)." }
# Файл SQLite начинается с «SQLite format 3».
$head = [System.Text.Encoding]::ASCII.GetString([System.IO.File]::ReadAllBytes($tmp)[0..14])
if ($head -ne "SQLite format 3") { Remove-Item $tmp; throw "Скачанное — не база SQLite." }
$file = Join-Path $Dest ("maid-{0:yyyy-MM-dd}.sqlite" -f (Get-Date))
Move-Item -Force $tmp $file
Get-ChildItem $Dest -Filter "maid-*.sqlite" | Sort-Object Name -Descending | Select-Object -Skip $Keep | Remove-Item
Write-Output ("Копия базы: {0} ({1:N0} КБ)" -f $file, ((Get-Item $file).Length / 1KB))
