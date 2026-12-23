# Pull every repo in the workspace (fast-forward only), then pnpm install.
#   powershell -ExecutionPolicy Bypass -File C:\workspace\tools\setup\windows\sync.ps1
param([string]$Path = "C:\workspace")
Push-Location $Path
try {
  node "$Path\tools\setup\core.mjs" sync
  pnpm install
}
finally { Pop-Location }
