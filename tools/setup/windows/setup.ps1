# codexsun developer setup - Windows.
# First time on a new PC (PowerShell):
#   git clone https://github.com/CODEXSUN/workspace C:\workspace
#   powershell -ExecutionPolicy Bypass -File C:\workspace\tools\setup\windows\setup.ps1 -Profile tconnect
# Profiles: core | texlabs | tconnect | lead   (see C:\workspace\repos.json)
param(
  [Parameter(Mandatory = $true)][ValidateSet("core", "texlabs", "tconnect", "lead")][string]$Profile,
  [string]$Path = "C:\workspace",
  [switch]$InstallTools,   # install missing Node 26 / Git with winget
  [switch]$NoBuild,
  [switch]$NoWorktree
)
$ErrorActionPreference = "Stop"

function Test-Tool([string]$Name) { return [bool](Get-Command $Name -ErrorAction SilentlyContinue) }

Write-Host "== codexsun setup (Windows) - profile $Profile, folder $Path"

# 1. Node 26 and Git (the only things needed before the shared steps).
$missing = @()
if (-not (Test-Tool "git")) { $missing += "Git.Git" }
if (-not (Test-Tool "node")) { $missing += "OpenJS.NodeJS" }
elseif ([int]((node --version).TrimStart("v").Split(".")[0]) -lt 26) { $missing += "OpenJS.NodeJS" }
if ($missing.Count -gt 0) {
  if ($InstallTools -and (Test-Tool "winget")) {
    foreach ($id in $missing) { winget install --id $id --exact --accept-source-agreements --accept-package-agreements }
    Write-Host "Tools installed. Close and reopen PowerShell (so PATH updates), then run this script again."
    exit 0
  }
  Write-Host "Missing: $($missing -join ', ')"
  Write-Host "Install them (Node must be version 26), or run again with -InstallTools to use winget:"
  foreach ($id in $missing) { Write-Host "  winget install --id $id --exact" }
  exit 1
}

# 2. The workspace repo itself.
if (-not (Test-Path (Join-Path $Path ".git"))) {
  Write-Host "Cloning the workspace into $Path"
  git clone https://github.com/CODEXSUN/workspace.git $Path
}

# 3. Shared steps: clone the profile's repos, pnpm install, .env (asks the DB login once), build, worktree.
$coreArgs = @("$Path\tools\setup\core.mjs", "setup", "--profile", $Profile)
if ($NoBuild) { $coreArgs += "--no-build" }
if ($NoWorktree) { $coreArgs += "--no-worktree" }
Push-Location $Path
try { node @coreArgs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE } }
finally { Pop-Location }
