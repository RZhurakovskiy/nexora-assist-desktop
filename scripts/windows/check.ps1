# Run on a clean Windows account. Never change an existing installation.
[CmdletBinding()]
param([string]$Source, [ValidateSet('Portable','Setup','Both')][string]$Variant = 'Both')
$ErrorActionPreference = 'Stop'
if (!$Source) { $Source = "$PSScriptRoot\..\..\build\bin" }
$packages = (Resolve-Path "$PSScriptRoot\..\..\build\windows-x64").Path
$qa = (New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("nx-" + [guid]::NewGuid().ToString('N')))).FullName
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\NexoraAssistDesktop'
$link = Join-Path ([Environment]::GetFolderPath('Programs')) 'Nexora Assistant Desktop.lnk'
function Test-NexoraFiles([string]$dir) {
    $app = 'nexora-assist-desktop.exe'
    foreach ($name in $app,'engine\bin\codex.exe','engine\codex-package.json','engine\codex-path\rg.exe') {
        if ((Get-FileHash -LiteralPath "$dir\$name").Hash -ne (Get-FileHash -LiteralPath "$Source\$name").Hash) {
            throw "Package mismatch: $name"
        }
    }
    & "$dir\engine\bin\codex.exe" --version
    if ($LASTEXITCODE) { throw 'Codex cannot run' }
}
if ($Variant -ne 'Setup') {
    $env:LOCALAPPDATA = (New-Item -ItemType Directory "$qa\data").FullName
    $env:WEBVIEW2_USER_DATA_FOLDER = "$qa\webview"
    $env:TEMP = $env:TMP = $qa
    $wrapper = Start-Process "$packages\Nexora-Portable-x64.exe" -ArgumentList '/S' -WindowStyle Hidden -PassThru
    $limit = (Get-Date).AddSeconds(90)
    do {
        Start-Sleep -Milliseconds 500
        if ($wrapper.HasExited) { throw "Portable exited during startup (exit $($wrapper.ExitCode))" }
        $app = Get-Process -Name 'nexora-assist-desktop' -ErrorAction SilentlyContinue |
            Where-Object { $_.Path -like "$qa\*\Nexora\nexora-assist-desktop.exe" } |
            Select-Object -First 1
        if ((Get-Date) -gt $limit) { throw "Portable window not ready (title '$($app.MainWindowTitle)')" }
    } until ($app -and $app.MainWindowHandle -and $app.MainWindowTitle -eq 'Nexora Assistant Desktop')
    $dir = Split-Path $app.Path
    try {
        Test-NexoraFiles $dir
        if (!(Test-Path -LiteralPath "$qa\data\nexora-code\instance.lock")) { throw 'Unexpected profile directory' }
    } finally {
        # Refresh the cached window handle after hashing the package. A startup
        # dialog may have been replaced, or the window may be temporarily disabled.
        $limit = (Get-Date).AddSeconds(30)
        do {
            $app.Refresh()
            if ($app.HasExited) { break }
            if ($app.MainWindowTitle -eq 'Nexora Assistant Desktop' -and $app.CloseMainWindow()) {
                if ($app.WaitForExit(3000)) { break }
            } else {
                Start-Sleep -Milliseconds 500
            }
        } while ((Get-Date) -lt $limit)
        if (!$app.HasExited) { throw "Portable app did not close (title '$($app.MainWindowTitle)', responding $($app.Responding))" }
        if (!$wrapper.WaitForExit(30000)) { throw 'Portable wrapper did not exit after the app closed' }
        if ($wrapper.ExitCode) { throw "Portable exited with code $($wrapper.ExitCode)" }
        if (Test-Path -LiteralPath $dir) { throw "Portable left its temporary folder: $dir" }
    }
    Write-Output 'Portable launch and cleanup OK'
}
if ($Variant -ne 'Portable') {
    if ((Test-Path -LiteralPath $key) -or (Test-Path -LiteralPath $link)) { throw 'Use an account without Nexora Setup' }
    $dir = "$qa\Nexora Test"
    $setup = Start-Process "$packages\Nexora-Setup-x64.exe" -ArgumentList "/S /D=$dir" -WindowStyle Hidden -PassThru -Wait
    if ($setup.ExitCode -or (Get-ItemProperty -LiteralPath $key).InstallLocation -ne $dir) { throw 'Setup failed' }
    try {
        if (!(Test-Path -LiteralPath $link)) { throw 'Missing shortcut' }
        Test-NexoraFiles $dir
        Set-Content -LiteralPath "$dir\keep.txt" -Value 'not owned by the installer'
    } finally {
        $remove = Start-Process "$dir\Uninstall.exe" -ArgumentList '/S' -WindowStyle Hidden -PassThru -Wait
        if ($remove.ExitCode -or (Test-Path -LiteralPath $link) -or (Test-Path -LiteralPath $key) -or
            (Test-Path -LiteralPath "$dir\engine") -or (Test-Path -LiteralPath "$dir\nexora-assist-desktop.exe")) { throw 'Uninstall failed' }
    }
    if (!(Test-Path -LiteralPath "$dir\keep.txt")) { throw 'Uninstaller removed user data' }
    Write-Output 'Setup, shortcut and uninstall OK'
}
