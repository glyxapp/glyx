# Signs one file for Tauri's bundle.windows.signCommand (tauri.release.conf.json): glyx.exe, the
# NSIS uninstaller and the setup.exe, each before the updater signature is made. docs/install.md §4.
#
#   GLYX_SIGN unset    leave the file unsigned (a local build, or a release with no certificate yet)
#   GLYX_SIGN=signtool signtool with the certificate GLYX_SIGN_THUMBPRINT in Cert:\CurrentUser\My
#                      (a token or a cloud key such as Certum SimplySign shows up there);
#                      GLYX_SIGN_TIMESTAMP is the issuer's time server
#   GLYX_SIGN=log      only print which file would be signed, to check the hook
param([Parameter(Mandatory = $true)][string]$File)
$ErrorActionPreference = 'Stop'

switch ($env:GLYX_SIGN) {
    { -not $_ } {
        Write-Host "sign.ps1: GLYX_SIGN is not set, $File stays unsigned"
        exit 0
    }
    'log' {
        Write-Host "sign.ps1: would sign $File"
        exit 0
    }
    'signtool' {
        if (-not $env:GLYX_SIGN_THUMBPRINT) { throw 'GLYX_SIGN_THUMBPRINT is not set' }
        $timestamp = if ($env:GLYX_SIGN_TIMESTAMP) { $env:GLYX_SIGN_TIMESTAMP } else { 'http://time.certum.pl' }
        $signtool = Get-Command signtool.exe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
        if (-not $signtool) {
            $signtool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" -ErrorAction SilentlyContinue |
                Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
        }
        if (-not $signtool) { throw 'signtool.exe not found: install the Windows SDK' }
        & $signtool sign /sha1 $env:GLYX_SIGN_THUMBPRINT /fd sha256 /tr $timestamp /td sha256 /d Glyx $File
        if ($LASTEXITCODE -ne 0) { throw "signtool failed on $File" }
        exit 0
    }
    default { throw "GLYX_SIGN=$($env:GLYX_SIGN) is not known (signtool or log)" }
}
