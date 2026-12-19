# Run on a clean Windows account. Never change an existing installation.
[CmdletBinding()]
param(
    [string]$Source,
    [ValidateSet('Portable','Setup','Both')][string]$Variant = 'Both',
    [switch]$CheckMachine
)
$ErrorActionPreference = 'Stop'
if (!$Source) { $Source = "$PSScriptRoot\..\..\build\bin" }
$packages = (Resolve-Path "$PSScriptRoot\..\..\build\windows-x64").Path
$qa = (New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("nx-" + [guid]::NewGuid().ToString('N')))).FullName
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

function Test-NexoraSetup([bool]$machine) {
    $subkey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\NexoraAssistDesktop'
    $ticket = [guid]::NewGuid().ToString()
    if ($machine) {
        $key = "HKLM:\$subkey"
        $other = "HKCU:\$subkey"
        $programs = [Environment]::GetFolderPath('CommonPrograms')
        $desktop = [Environment]::GetFolderPath('CommonDesktopDirectory')
        $dir = Join-Path $env:ProgramFiles "Nexora Test $ticket"
        $flags = "/ALLUSERS /REPORT=$ticket"
    } else {
        $key = "HKCU:\$subkey"
        $other = "HKLM:\$subkey"
        $programs = [Environment]::GetFolderPath('Programs')
        $desktop = [Environment]::GetFolderPath('DesktopDirectory')
        $dir = "$qa\Nexora Test"
        $flags = ''
    }
    $link = Join-Path $programs 'Nexora Assistant Desktop.lnk'
    $icon = Join-Path $desktop 'Nexora Assistant Desktop.lnk'
    foreach ($path in $key,$other,$link,$icon,$dir) {
        if (Test-Path -LiteralPath $path) { throw "Use a clean Windows account. Already exists: $path" }
    }
    $exe = "$packages\Nexora-Setup-x64.exe"
    $setup = Start-Process $exe -ArgumentList "/S $flags /DESKTOP=1 /LANG=1033 /D=$dir" -WindowStyle Hidden -PassThru -Wait
    if ($setup.ExitCode -or (Get-ItemProperty -LiteralPath $key).InstallLocation -ne $dir) { throw 'Setup failed' }
    try {
        $registration = Get-ItemProperty -LiteralPath $key
        if ((Test-Path -LiteralPath $other) -or $registration.DesktopShortcut -ne 1 -or $registration.InstallerLanguage -ne 1033) {
            throw 'Unexpected scope, shortcut or language'
        }
        if ($machine -and ($registration.InstallSession -ne $ticket -or $registration.SetupProgress)) {
            throw 'Incomplete machine installation'
        }
        $shell = New-Object -ComObject WScript.Shell
        foreach ($shortcut in $link,$icon) {
            if (!(Test-Path -LiteralPath $shortcut) -or $shell.CreateShortcut($shortcut).TargetPath -ne "$dir\nexora-assist-desktop.exe") {
                throw "Missing or incorrect shortcut: $shortcut"
            }
        }
        Test-NexoraFiles $dir
        Set-Content -LiteralPath "$dir\keep.txt" -Value 'not owned by the installer'
        if (!$machine) {
            # No /D on update. Reuse the registered path and remove only the optional shortcut.
            $setup = Start-Process $exe -ArgumentList '/S /DESKTOP=0 /LANG=1049' -WindowStyle Hidden -PassThru -Wait
            $updated = Get-ItemProperty -LiteralPath $key
            if ($setup.ExitCode -or $updated.InstallLocation -ne $dir -or $updated.InstallerLanguage -ne 1049 -or
                (Test-Path -LiteralPath $icon) -or !(Test-Path -LiteralPath $link)) { throw 'Setup update failed' }
        }
    } finally {
        if ((Get-ItemProperty -LiteralPath $key).InstallLocation -ne $dir) { throw 'Test installation changed' }
        $remove = Start-Process "$dir\Uninstall.exe" -ArgumentList '/S' -WindowStyle Hidden -PassThru -Wait
        if ($remove.ExitCode -or (Test-Path -LiteralPath $link) -or (Test-Path -LiteralPath $icon) -or
            (Test-Path -LiteralPath $key) -or (Test-Path -LiteralPath "$dir\engine") -or
            (Test-Path -LiteralPath "$dir\nexora-assist-desktop.exe")) { throw 'Uninstall failed' }
    }
    if (!(Test-Path -LiteralPath "$dir\keep.txt")) { throw 'Uninstaller removed user data' }
    Remove-Item -LiteralPath "$dir\keep.txt"
    [System.IO.Directory]::Delete($dir, $false)
    Write-Output "Setup, language, shortcuts and uninstall OK ($key)"
}

if ($Variant -ne 'Portable') {
    Test-NexoraSetup $false
    if ($CheckMachine) {
        $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
        if (![Security.Principal.WindowsPrincipal]::new($identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
            throw 'Machine setup test requires an elevated runner'
        }
        Test-NexoraSetup $true
    }
}
