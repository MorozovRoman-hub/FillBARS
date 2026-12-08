[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^[a-p]{32}$')]
    [string]$ExtensionId,

    [ValidateSet('Yandex', 'Chrome', 'Edge')]
    [string]$Browser = 'Yandex'
)

$ErrorActionPreference = 'Stop'
$hostName = 'ru.fillbars.temperature'
$source = Join-Path $PSScriptRoot 'FillBARSTemperatureHost.exe'
if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
    throw 'FillBARSTemperatureHost.exe must be beside Install.ps1.'
}
$destination = Join-Path $env:LOCALAPPDATA 'FillBARS\TemperatureHost'
$manifest = Join-Path $destination "$hostName.json"
$executable = Join-Path $destination 'FillBARSTemperatureHost.exe'
$browserKey = @{
    Yandex = 'Chromium'
    Chrome = 'Google\Chrome'
    Edge = 'Microsoft\Edge'
}[$Browser]
$registration = "HKCU:\Software\$browserKey\NativeMessagingHosts\$hostName"

if ($PSCmdlet.ShouldProcess($destination, "Install and register $hostName for $Browser")) {
    New-Item -ItemType Directory -Path $destination -Force | Out-Null
    Copy-Item -LiteralPath $source -Destination $executable -Force
    @{
        name = $hostName
        description = 'FillBARS access to a departmental temperature folder'
        path = $executable
        type = 'stdio'
        allowed_origins = @("chrome-extension://$ExtensionId/")
    } | ConvertTo-Json | ForEach-Object {
        [IO.File]::WriteAllText($manifest, $_, [Text.UTF8Encoding]::new($false))
    }
    New-Item -Path $registration -Force | Out-Null
    Set-Item -LiteralPath $registration -Value $manifest
}
