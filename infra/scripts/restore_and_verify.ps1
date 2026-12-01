param(
  [string]$BackupArchive,
  [string]$RestoreTestDir = "$PSScriptRoot\..\..\data\restore_verify_tmp"
)

Add-Type -AssemblyName System.IO.Compression.FileSystem
if (-not $BackupArchive) {
  $latest = Get-ChildItem "$PSScriptRoot\..\..\data\backups\medicore_backup_*.zip" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $latest) { Write-Error "No backup zip found."; exit 1 }
  $BackupArchive = $latest.FullName
}

$hashLine = Get-Content "$BackupArchive.sha256"
$expectedHash = ($hashLine -split '\s+')[0].Trim()
$actualHash = (Get-FileHash $BackupArchive -Algorithm SHA256).Hash
if ($expectedHash -ne $actualHash) {
  Write-Error "Checksum verification failed!"
  exit 1
}

if (Test-Path $RestoreTestDir) { Remove-Item -Recurse -Force $RestoreTestDir }
New-Item -ItemType Directory -Force -Path $RestoreTestDir | Out-Null
[System.IO.Compression.ZipFile]::ExtractToDirectory($BackupArchive, $RestoreTestDir)

$restoredFiles = (Get-ChildItem -Recurse -File $RestoreTestDir).Count
Write-Output "Backup verified & restored cleanly to $RestoreTestDir ($restoredFiles files, SHA256=$actualHash)"
Remove-Item -Recurse -Force $RestoreTestDir
