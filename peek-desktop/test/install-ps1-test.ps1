# Static checks for install.ps1 that do not need a Windows install to exist.
# Run: powershell -NoProfile -File test/install-ps1-test.ps1
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $PSCommandPath
$script = Get-Content -Raw ([System.IO.Path]::Combine($here, '..', 'install.ps1'))
$errors = @()

# The NSIS per-user install lives under Programs\peek-desktop, not the
# display product name (verified against a real install).
if ($script -notmatch 'Programs\\peek-desktop') {
    $errors += 'install.ps1 does not look in Programs\peek-desktop'
}
if ($script -match 'Programs\\Peek Desktop') {
    $errors += 'install.ps1 still looks in Programs\Peek Desktop'
}
if ($script -notmatch 'Uninstall Peek Desktop\.exe') {
    $errors += 'install.ps1 does not reference the real uninstaller name'
}

if ($errors.Count) {
    $errors | ForEach-Object { Write-Host "FAIL: $_" -ForegroundColor Red }
    exit 1
}
Write-Host 'ok - install.ps1 uninstaller path matches a real install'
Write-Host 'INSTALL PS1 TEST PASSED'
