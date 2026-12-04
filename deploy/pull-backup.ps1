# Забрать ночной снимок базы горничной с сервера на этот компьютер (копия вне сервера).
# Запуск: powershell -ExecutionPolicy Bypass -File deploy\pull-backup.ps1
# Каждый день сам — Планировщик заданий Windows с этой же командой (ключ SSH без пароля).
# Копии — в папке $Dest. Поднять на сервере — deploy/restore.sh.
# Шифрование (ревью Б-13, 04.12.2026): на сервере задан BACKUP_PUBLIC_KEY — сервер отдаёт только зашифрованную копию
# (maid-ГГГГ-ММ-ДД.sqlite.gz.enc), открыть её может только закрытый ключ владельца:
#   npm --workspace server run backup-key -- open <копия.enc> <файл закрытого ключа>   → maid-ГГГГ-ММ-ДД.sqlite рядом с копией
# Ключа на сервере нет — копия открытая (maid-ГГГГ-ММ-ДД.sqlite) и предупреждение. Копия во временной папке сервера после
# скачивания стирается.
# Срок (ревью Б-20): копии старше $KeepDays дней (по дате в имени) стираются — и зашифрованные, и открытые (расшифрованные тоже):
# из копий удалённый аккаунт уходит не позже чем через 30 дней, так обещают правила сервиса.
# Куда заходить (ревью 03.12.2026, Б-14, Б-15): адрес, пользователь и ключ — в tools\server.local (в git не идёт; образец —
# tools\server.local.example) или в переменных окружения MAID_SSH_HOST, MAID_SSH_USER, MAID_SSH_KEY (они важнее файла).
# Пользователь по умолчанию — root. -Server "пользователь@адрес" и -Key — вместо настройки.
param(
  [string]$Dest = (Join-Path $env:USERPROFILE "Documents\Горничная — копии базы"),
  [string]$Server = "",
  [string]$Key = "",
  [Alias("Keep")][int]$KeepDays = 30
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
# Срок: копии старше $KeepDays дней (дата — из имени) стираются. До скачивания: сервер недоступен — срок всё равно соблюдается.
$edge = (Get-Date).Date.AddDays(-$KeepDays)
$old = @(Get-ChildItem -LiteralPath $Dest -File | Where-Object {
  $_.Name -match '^maid-(\d{4}-\d{2}-\d{2})\.sqlite(\.gz\.enc)?$' -and
    [datetime]::ParseExact($Matches[1], "yyyy-MM-dd", [Globalization.CultureInfo]::InvariantCulture) -lt $edge
})
$old | Remove-Item
$ssh = @("-i", $Key, "-o", "BatchMode=yes", "-o", "ConnectTimeout=20")
# Снимок — в домашнюю папку того, кто вошёл (root или пользователь выкладки, deploy/harden-ssh.sh): в /root другой не пишет.
# Сначала зашифрованный (latest.sqlite.gz.enc), его нет — открытый (latest.sqlite). Последняя строка ответа — какой отдан.
$get = "cd /srv && rm -f ~/maid-latest.sqlite ~/maid-latest.sqlite.gz.enc && " +
  "if docker compose cp maid:/data/snapshots/latest.sqlite.gz.enc ~/maid-latest.sqlite.gz.enc >/dev/null 2>&1; then echo enc; " +
  "else docker compose cp maid:/data/snapshots/latest.sqlite ~/maid-latest.sqlite && echo plain; fi"
$kind = (& ssh @ssh $Server $get | Select-Object -Last 1)
if ($LASTEXITCODE -ne 0 -or ($kind -ne "enc" -and $kind -ne "plain")) {
  throw "Сервер не отдал снимок (код $LASTEXITCODE). Если ключ шифрования задан неверно, сервер копию с себя не отдаёт — смотрите раздел «Копии базы» в админке."
}
$remote = if ($kind -eq "enc") { "maid-latest.sqlite.gz.enc" } else { "maid-latest.sqlite" }
$tmp = Join-Path $Dest "latest.tmp"
try {
  & scp @ssh "${Server}:$remote" $tmp
  $code = $LASTEXITCODE
} finally {
  # Копия во временной папке сервера больше не нужна (там она лежала бы открыто или лишней).
  & ssh @ssh $Server "rm -f ~/maid-latest.sqlite ~/maid-latest.sqlite.gz.enc" | Out-Null
}
if ($code -ne 0) { throw "Не удалось скачать снимок (код $code)." }
$bytes = [System.IO.File]::ReadAllBytes($tmp)
if ($kind -eq "enc") {
  # Зашифрованная копия начинается с «MAIDENC» (server/src/backup-crypt.ts).
  if ($bytes.Length -lt 8 -or [System.Text.Encoding]::ASCII.GetString($bytes[0..6]) -ne "MAIDENC") { Remove-Item $tmp; throw "Скачанное — не зашифрованная копия горничной." }
  $file = Join-Path $Dest ("maid-{0:yyyy-MM-dd}.sqlite.gz.enc" -f (Get-Date))
} else {
  # Файл SQLite начинается с «SQLite format 3».
  if ($bytes.Length -lt 16 -or [System.Text.Encoding]::ASCII.GetString($bytes[0..14]) -ne "SQLite format 3") { Remove-Item $tmp; throw "Скачанное — не база SQLite." }
  $file = Join-Path $Dest ("maid-{0:yyyy-MM-dd}.sqlite" -f (Get-Date))
}
Move-Item -Force $tmp $file

Write-Output ("Копия базы: {0} ({1:N0} КБ){2}" -f $file, ((Get-Item $file).Length / 1KB), $(if ($old.Count) { ", стёрто старше $KeepDays дней: $(@($old).Count)" } else { "" }))
if ($kind -eq "plain") {
  Write-Warning "Копия НЕ зашифрована: на сервере не задан BACKUP_PUBLIC_KEY (npm --workspace server run backup-key -- new <файл вне проекта>)."
} else {
  $open = @(Get-ChildItem -LiteralPath $Dest -File | Where-Object { $_.Name -match '^maid-\d{4}-\d{2}-\d{2}\.sqlite$' })
  if ($open.Count) { Write-Output "В папке есть открытые копии ($($open.Count)): они сотрутся по сроку, а ненужные можно удалить раньше." }
}
