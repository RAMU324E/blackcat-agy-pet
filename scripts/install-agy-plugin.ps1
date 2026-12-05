# Install or update blackcat-agy-pet into Antigravity's global plugins directory (~/.gemini/config/plugins/blackcat-agy-pet)
# Uses a real directory (not a Windows junction/symlink) so Antigravity's plugin loader discovers it natively.
param(
    [string]$RepoUrl = "https://github.com/RAMU324E/blackcat-agy-pet.git",
    [switch]$LocalCopy
)

$ErrorActionPreference = 'Stop'

$PluginsRoot = Join-Path $env:USERPROFILE '.gemini\config\plugins'
$TargetDir = Join-Path $PluginsRoot 'blackcat-agy-pet'
New-Item -ItemType Directory -Force -Path $PluginsRoot | Out-Null

# Remove legacy junction/symlink if present
if (Test-Path $TargetDir) {
    $item = Get-Item $TargetDir -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        cmd /c rmdir "$TargetDir" | Out-Null
    }
}

if ($LocalCopy) {
    $SourceDir = Split-Path -Parent $PSScriptRoot
    New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
    $exclude = @('node_modules', '.git', '.tmp-cache', 'preview')
    Get-ChildItem -Path $SourceDir -Force | Where-Object { $exclude -notcontains $_.Name } | ForEach-Object {
        Copy-Item -Path $_.FullName -Destination $TargetDir -Recurse -Force
    }
} elseif (Test-Path (Join-Path $TargetDir '.git')) {
    Write-Host "Updating existing clone at $TargetDir..."
    git -C $TargetDir pull --ff-only
} else {
    if (Test-Path $TargetDir) {
        Remove-Item -Path $TargetDir -Recurse -Force
    }
    Write-Host "Cloning $RepoUrl -> $TargetDir..."
    git clone --depth 1 $RepoUrl $TargetDir
}

# Resolve hook-bridge.mjs to an absolute path in the installed hooks.json so hooks work from any working directory
$HooksPath = Join-Path $TargetDir 'hooks.json'
if (Test-Path $HooksPath) {
    $BridgePath = (Join-Path $TargetDir 'scripts\hook-bridge.mjs').Replace('\', '\\')
    $HooksRaw = Get-Content -Path $HooksPath -Raw -Encoding UTF8
    $HooksUpdated = $HooksRaw.Replace('node ./scripts/hook-bridge.mjs', "node \`"$BridgePath\`"")
    Set-Content -Path $HooksPath -Value $HooksUpdated -Encoding UTF8 -NoNewline
}

Write-Host "Installing dependencies in $TargetDir..."
Push-Location $TargetDir
try {
    npm install --no-audit --no-fund
} finally {
    Pop-Location
}

Write-Host "Installed blackcat-agy-pet cleanly into $TargetDir"
Write-Host "Open Antigravity -> Customizations / Plugins to confirm blackcat-agy-pet is enabled, and enable its Sidecar (黑猫桌宠)."
