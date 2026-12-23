# Check this PC's codexsun workspace: tools, repos, install, .env, database - with the fix for each problem.
#   powershell -ExecutionPolicy Bypass -File C:\workspace\tools\setup\windows\doctor.ps1
param([string]$Path = "C:\workspace")
Push-Location $Path
try { node "$Path\tools\setup\core.mjs" doctor }
finally { Pop-Location }
