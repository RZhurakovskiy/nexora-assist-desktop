# Windows x64. Publish only verified files, even if build/bin contains other builds.
[CmdletBinding()]
param(
    [string]$Source,
    [string]$Output,
    [string]$Compiler
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (!$Source) { $Source = Join-Path $PSScriptRoot '..\..\build\bin' }
if (!$Output) { $Output = Join-Path $PSScriptRoot '..\..\build\windows-x64' }
$Source = (Resolve-Path -LiteralPath $Source).Path
$app = Join-Path $Source 'nexora-assist-desktop.exe'
if ((Get-Item -LiteralPath $app).Length -eq 0) { throw 'Empty Wails executable' }

# Codex 0.177.4, win32-x64. Fingerprint includes the paths and hashes of all
# runtime files, including tools, DLLs and license notices, in ordinal order.
$engine = (Get-Item -LiteralPath (Join-Path $Source 'engine')).FullName
[string[]]$names = Get-ChildItem -LiteralPath $engine -Recurse -File -Force |
    ForEach-Object { $_.FullName.Substring($engine.Length + 1) }
[Array]::Sort($names, [StringComparer]::Ordinal)
$manifest = foreach ($name in $names) {
    $hash = (Get-FileHash -LiteralPath (Join-Path $engine $name) -Algorithm SHA256).Hash
    "$hash  $name"
}
$sha = [Security.Cryptography.SHA256]::Create()
try {
    $digest = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes(($manifest -join "`n")))
} finally { $sha.Dispose() }
if ([BitConverter]::ToString($digest).Replace('-', '') -ne '7872D534707DFBE32ED3BB3F556605180B8A0086414468FB941AD465801AD581') {
    throw 'Unexpected Windows engine files. Rebuild with the pinned Codex package.'
}

if (!$Compiler) {
    $cache = Join-Path $PSScriptRoot '..\..\.tools'
    $Compiler = Join-Path $cache 'nsis-3.13\Bin\makensis.exe'
    if (!(Test-Path -LiteralPath $Compiler)) {
        New-Item -ItemType Directory -Force -Path $cache | Out-Null
        $archive = Join-Path $cache 'nsis-3.13.zip'
        curl.exe --fail --location --silent --show-error --retry 3 --max-time 120 'https://downloads.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip' -o $archive
        if ($LASTEXITCODE -or (Get-FileHash -LiteralPath $archive).Hash -ne 'BA63DFFC4410EE89193E1CB5A41989991BD77C61068DA17E3156D136B7B0B3D8') {
            throw 'Cannot verify NSIS 3.13'
        }
        tar.exe -xf $archive -C $cache
        if ($LASTEXITCODE) { throw 'Cannot extract NSIS' }
    }
}
$Compiler = (Resolve-Path -LiteralPath $Compiler).Path
$Output = (New-Item -ItemType Directory -Path $Output -Force).FullName
$icon = (Resolve-Path -LiteralPath "$PSScriptRoot\..\..\build\windows\icon.ico").Path
$version = (Get-Content -Raw -LiteralPath "$PSScriptRoot\..\..\wails.json" | ConvertFrom-Json).info.productVersion

# Generate the install and uninstall instructions from exactly the same file list.
# Never delete a whole installation directory or any profile data.
$window = Join-Path $Output 'SetupUI.exe'
Push-Location "$PSScriptRoot\..\.."
try {
    go build -tags desktop,production -ldflags "-s -w -H windowsgui" -o $window ./cmd/setup
    if ($LASTEXITCODE) { throw 'Cannot build installer window' }
} finally { Pop-Location }

$script = @('!macro Payload','  !insertmacro Step 1')
$bytes = 0
$total = (Get-ChildItem -LiteralPath $engine -File -Recurse -Force | Measure-Object Length -Sum).Sum
$directories = $names | ForEach-Object { Split-Path $_ -Parent } | Sort-Object -Unique
foreach ($dir in $directories) {
    $script += '  SetOutPath "$INSTDIR\engine' + $(if ($dir) { '\' + $dir }) + '"'
    foreach ($name in $names) {
        if ((Split-Path $name -Parent) -eq $dir) {
            $script += '  File "${SOURCE}\engine\' + $name + '"'
            $bytes += (Get-Item -LiteralPath (Join-Path $engine $name)).Length
            $script += '  !insertmacro Step ' + (1 + [Math]::Floor(91 * $bytes / $total))
        }
    }
}
$script += @('  SetOutPath "$INSTDIR"', '  File "${SOURCE}\nexora-assist-desktop.exe"', '!macroend', '!macro RemovePayload')
foreach ($name in $names) { $script += '  Delete "$INSTDIR\engine\' + $name + '"' }
foreach ($dir in ($directories | Sort-Object -Descending)) {
    if ($dir) { $script += '  RMDir "$INSTDIR\engine\' + $dir + '"' }
}
$script += @('  RMDir "$INSTDIR\engine"', '!macroend')
$include = Join-Path $Output 'payload.nsh'
Set-Content -LiteralPath $include -Value $script -Encoding Ascii
foreach ($variant in 'Portable','Setup') {
    $exe = Join-Path $Output "Nexora-$variant-x64.exe"
    & $Compiler /V2 /WX /INPUTCHARSET UTF8 "/D$variant" "/DSOURCE=$Source" "/DICONFILE=$icon" "/DPAYLOAD=$include" "/DVERSION=$version" "/DOUTPUT=$exe" "/DWINDOW=$window" "$PSScriptRoot\nexora.nsi"
    if ($LASTEXITCODE -or !(Test-Path -LiteralPath $exe)) { throw "Cannot create $variant" }
    Get-FileHash -LiteralPath $exe | Format-List Path,Hash
}
