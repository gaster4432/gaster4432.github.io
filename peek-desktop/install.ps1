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

    # A re-run should behave like a clean install. The NSIS uninstaller is
    # silent here; wait for it to actually release the files before installing.
    $installDir = Join-Path $env:LOCALAPPDATA 'Programs\Peek Desktop'
    $uninstaller = Join-Path $installDir 'Uninstall Peek Desktop.exe'
    if (Test-Path -LiteralPath $uninstaller) {
        Write-Host 'Existing Peek Desktop install found - removing it first...' -ForegroundColor Cyan
        # A running instance would block the uninstaller and keep the old UI.
        Get-Process -Name 'Peek Desktop' -ErrorAction SilentlyContinue | Stop-Process -Force
        Start-Sleep -Milliseconds 500
        $old = Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait -PassThru
        if ($old.ExitCode -ne 0) { throw "the old uninstaller exited with code $($old.ExitCode)" }
        for ($i = 0; $i -lt 40 -and (Test-Path -LiteralPath $installDir); $i++) {
            Start-Sleep -Milliseconds 500
        }
        if (Test-Path -LiteralPath $installDir) {
            throw "the old install did not finish uninstalling: $installDir"
        }
    }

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
