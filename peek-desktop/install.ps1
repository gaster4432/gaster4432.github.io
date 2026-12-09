# Peek Desktop - Windows installer
#
# One-liner:
#   irm https://gaster4432.github.io/peek-desktop/install.ps1 | iex
#
# Fetches the release manifest from the website, downloads the NSIS
# installer, verifies its SHA256, and runs it silently. Per-user install:
# no administrator prompt.

$ErrorActionPreference = 'Stop'
$Base = 'https://gaster4432.github.io/peek-desktop'

function Fail($Message) {
    Write-Host "Peek Desktop install failed: $Message" -ForegroundColor Red
    exit 1
}

try {
    $manifest = Invoke-RestMethod -Uri "$Base/latest.json" -UseBasicParsing
    $asset = $manifest.windows.x64
    if (-not $asset -or -not $asset.url) { Fail 'No Windows build has been published yet.' }
    if (-not $asset.sha256) { Fail 'The release manifest has no checksum.' }

    $tmp = Join-Path $env:TEMP $asset.name
    if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force }

    Write-Host "Downloading Peek Desktop $($manifest.version)..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $asset.url -OutFile $tmp -UseBasicParsing

    $actual = (Get-FileHash -LiteralPath $tmp -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $asset.sha256.ToLowerInvariant()) {
        Remove-Item -LiteralPath $tmp -Force
        Fail "checksum mismatch (expected $($asset.sha256), got $actual)"
    }

    Write-Host "Installing..." -ForegroundColor Cyan
    $proc = Start-Process -FilePath $tmp -ArgumentList '/S' -Wait -PassThru
    if ($proc.ExitCode -ne 0) { Fail "installer exited with code $($proc.ExitCode)" }

    Write-Host "Peek Desktop installed. Find it in the Start menu." -ForegroundColor Green
}
catch {
    Fail $_.Exception.Message
}
