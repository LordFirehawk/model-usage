param(
  [ValidateSet("win-x64", "win-arm64")]
  [string]$Runtime = "win-x64"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$InstallDir = Join-Path $env:LOCALAPPDATA "ModelUsage"
$StartupDir = [Environment]::GetFolderPath("Startup")
$ShortcutPath = Join-Path $StartupDir "Model Usage.lnk"

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
dotnet publish (Join-Path $Root "ModelUsage.Windows.csproj") `
  -c Release -r $Runtime --self-contained true -o $InstallDir

$Shell = New-Object -ComObject WScript.Shell
$Shortcut = $Shell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = Join-Path $InstallDir "ModelUsage.exe"
$Shortcut.WorkingDirectory = $InstallDir
$Shortcut.Description = "Model Usage five-hour capacity tray"
$Shortcut.Save()

Start-Process (Join-Path $InstallDir "ModelUsage.exe")
Write-Host "Installed Model Usage tray at $InstallDir"
Write-Host "Startup shortcut: $ShortcutPath"
