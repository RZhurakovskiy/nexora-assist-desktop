# Only for the disposable Windows x64 runner. A missing runtime opens a Wails prompt.
$ErrorActionPreference = 'Stop'
function Get-WebViewRuntimeVersion {
    $client = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    foreach ($root in 'HKLM:\SOFTWARE\WOW6432Node', 'HKCU:\Software') {
        $version = Get-ItemPropertyValue -LiteralPath "$root\$client" -Name pv -ErrorAction SilentlyContinue
        if ($version -and [version]$version -gt [version]'0.0.0.0') { return $version }
    }
}
$version = Get-WebViewRuntimeVersion
if (!$version) {
    if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'WebView2 Runtime is required' }
    $installer = Join-Path $env:RUNNER_TEMP 'MicrosoftEdgeWebview2Setup.exe'
    Invoke-WebRequest 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $installer
    $signature = Get-AuthenticodeSignature -LiteralPath $installer
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(^|, )CN=Microsoft Corporation(,|$)') {
        throw 'Invalid WebView2 bootstrapper signature'
    }
    $setup = Start-Process $installer -ArgumentList '/silent /install' -WindowStyle Hidden -PassThru -Wait
    $version = Get-WebViewRuntimeVersion
    if (!$version) { throw "WebView2 installation failed (exit $($setup.ExitCode))" }
}
Write-Output "WebView2 Runtime $version"
