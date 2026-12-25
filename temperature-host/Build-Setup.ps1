[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$OutputPath
)

$ErrorActionPreference = 'Stop'
$destination = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
$hostExecutable = Join-Path $PSScriptRoot 'FillBARSTemperatureHost.exe'
& (Join-Path $PSScriptRoot 'Build.ps1') -OutputPath $hostExecutable

$compiler = @(
    (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe')
    (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe')
) | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (-not $compiler) { throw 'Windows .NET Framework 4.x compiler was not found.' }

Push-Location -LiteralPath $PSScriptRoot
try {
    & $compiler /nologo /target:winexe /codepage:65001 /r:System.Web.Extensions.dll /r:System.Windows.Forms.dll `
        /r:System.Drawing.dll /resource:FillBARSTemperatureHost.exe,FillBARSTemperatureHost.exe "/out:$destination" Setup.cs
    if ($LASTEXITCODE -ne 0) { throw "Setup build failed with exit code $LASTEXITCODE." }
} finally {
    Pop-Location
}
