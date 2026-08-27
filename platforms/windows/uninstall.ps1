$ErrorActionPreference = "Stop"
$InstallDir = Join-Path $env:LOCALAPPDATA "ModelUsage"
$ShortcutPath = Join-Path ([Environment]::GetFolderPath("Startup")) "Model Usage.lnk"

Get-Process ModelUsage -ErrorAction SilentlyContinue | Stop-Process -Force
Remove-Item -Force -ErrorAction SilentlyContinue $ShortcutPath
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $InstallDir
Write-Host "Removed Model Usage tray."
