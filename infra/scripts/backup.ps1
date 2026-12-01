param(
  [string]$SourceDir = "$PSScriptRoot\..\..\data\pglite",
  [string]$BackupDir = "$PSScriptRoot\..\..\data\backups"
)

Add-Type -AssemblyName System.IO.Compression.FileSystem
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$resolvedSource = (Resolve-Path $SourceDir -ErrorAction Stop).Path
$resolvedBackupDir = (Resolve-Path $BackupDir).Path
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$archivePath = Join-Path $resolvedBackupDir "medicore_backup_$timestamp.zip"

[System.IO.Compression.ZipFile]::CreateFromDirectory($resolvedSource, $archivePath)
$hash = (Get-FileHash $archivePath -Algorithm SHA256).Hash
"$hash  $(Split-Path $archivePath -Leaf)" | Out-File "$archivePath.sha256" -Encoding utf8
Write-Output "Backup created: $archivePath"
Write-Output "SHA256: $hash"
