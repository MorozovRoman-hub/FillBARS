$ErrorActionPreference = 'Stop'
$executable = Join-Path $PSScriptRoot '../temperature-host/FillBARSTemperatureHost.exe'
$assembly = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $executable).Path))
$hostClass = $assembly.GetType('Host', $true)
$rowClass = $assembly.GetType('Host+Row', $true)
$requestClass = $assembly.GetType('Host+Request', $true)
$flags = [Reflection.BindingFlags]'Static, NonPublic'
$scratch = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$testRoot = Join-Path $scratch ('fillbars-ward-check-' + [guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($testRoot) | Out-Null

function Invoke-HostMethod($name, $value) {
    $arguments = [object[]]::new(2)
    $arguments[0] = [string]$testRoot
    $arguments[1] = $value.PSObject.BaseObject
    $hostClass.GetMethod($name, $flags).Invoke($null, $arguments)
}

function Assert-Result($condition, $message) {
    if (!$condition) { throw $message }
}

function Get-EffectivePlacements([string]$date) {
    $values = [object[]]::new(3)
    $values[0] = [string]$testRoot
    $values[1] = [string]$date
    $values[2] = $null
    $hostClass.GetMethod('EffectivePlacements', $flags).Invoke($null, $values)
}

try {
    $date = '2026-12-01'
    $initial = [Activator]::CreateInstance($requestClass)
    $initial.date = $date
    $initial.op = 'write-vitals'
    $initial.post = 2
    $initial.revision = [guid]::NewGuid().ToString()
    $row = [Activator]::CreateInstance($rowClass)
    $row.id = '41'
    $row.room = '15'
    $row.bed = '2'
    $row.evening = [decimal]38.2
    $row.morning = [decimal]36.6
    $row.urine = 0
    $row.mode = 'Bed rest'
    $initial.rows = [Array]::CreateInstance($rowClass, 1)
    $initial.rows[0] = $row
    $saved = Invoke-HostMethod Save $initial

    $move = [Activator]::CreateInstance($requestClass)
    $move.date = $date
    $move.op = 'move-ward'
    $move.post = 2
    $move.revision = [guid]::NewGuid().ToString()
    $move.patient = [Activator]::CreateInstance($rowClass)
    $move.patient.id = '41'
    $move.patient.room = '22a'
    $move.patient.bed = ''
    $layoutRevision = Invoke-HostMethod MoveWard $move
    Assert-Result ($layoutRevision -eq $move.revision) 'Layout revision was not stored'
    Assert-Result ((Invoke-HostMethod MoveWard $move) -eq $layoutRevision) 'Move retry did not return the same revision'
    $sheets = @(Invoke-HostMethod SheetsForDay $date)
    $destination = ($sheets | Where-Object post -eq 3).rows[0]
    Assert-Result (($sheets | Where-Object post -eq 2).rows.Length -eq 0) 'Patient still on source post'
    Assert-Result ($destination.room -eq '22a' -and $destination.evening -eq [decimal]38.2 -and
        $destination.morning -eq [decimal]36.6 -and $destination.urine -eq 0 -and $destination.mode -eq 'Bed rest') 'Move lost values'

    $blocked = $false
    try {
        $legacy = [IO.File]::Open((Join-Path $testRoot "$date-2.json.lock"), 'OpenOrCreate', 'ReadWrite', 'None')
        $legacy.Dispose()
    } catch { $blocked = $true }
    Assert-Result $blocked 'Legacy host could write an outdated sheet'
    $initial.baseRevision = $saved.revision
    $initial.revision = [guid]::NewGuid().ToString()
    $rejected = $false
    try { Invoke-HostMethod Save $initial | Out-Null } catch { $rejected = $true }
    Assert-Result $rejected 'Old sheet revision was accepted after move'

    $move.post = 3
    $move.baseRevision = $layoutRevision
    $move.revision = [guid]::NewGuid().ToString()
    $move.patient.room = '8'
    Invoke-HostMethod MoveWard $move | Out-Null
    $sheets = @(Invoke-HostMethod SheetsForDay $date)
    Assert-Result (($sheets | Where-Object post -eq 1).rows[0].evening -eq [decimal]38.2) 'Second move lost data'
    Assert-Result (($sheets | Where-Object post -eq 3).rows.Length -eq 0) 'Second move left a duplicate'
    $currentLayout = $move.revision
    $move.post = 1
    $move.op = 'unassign-ward'
    $move.baseRevision = $currentLayout
    $move.revision = [guid]::NewGuid().ToString()
    $move.patient.room = ''
    $move.patient.bed = ''
    Invoke-HostMethod MoveWard $move | Out-Null
    Assert-Result ((Invoke-HostMethod MoveWard $move) -eq $move.revision) 'Removal retry failed'
    $sheets = @(Invoke-HostMethod SheetsForDay $date)
    Assert-Result (($sheets | Where-Object post -eq 1).rows.Length -eq 0) 'Removed patient remains in room'
    $removed = ($sheets | Where-Object post -eq 0).rows[0]
    Assert-Result ($removed.room -eq '' -and $removed.bed -eq '' -and $removed.evening -eq [decimal]38.2 -and
        $removed.morning -eq [decimal]36.6 -and $removed.urine -eq 0 -and $removed.mode -eq 'Bed rest') 'Removal lost measurements'
    $nextDate = '2026-12-02'
    $effective = @(Get-EffectivePlacements $nextDate)
    Assert-Result ($effective.Length -eq 1 -and $effective[0].post -eq 0) 'Removal not inherited by the next date'
    $initial.date = $nextDate
    $requestClass.GetProperty('baseRevision').SetValue($initial, $null, $null)
    $initial.revision = [guid]::NewGuid().ToString()
    $rejected = $false
    try { Invoke-HostMethod Save $initial | Out-Null } catch { $rejected = $true }
    Assert-Result $rejected 'Stale roster restored a removed patient on the next date'
    $move.date = $nextDate
    $move.post = 0
    $move.op = 'move-ward'
    $requestClass.GetProperty('baseRevision').SetValue($move, $null, $null)
    $move.revision = [guid]::NewGuid().ToString()
    $move.patient.room = '12'
    $move.patient.bed = '4'
    Invoke-HostMethod MoveWard $move | Out-Null
    $sheets = @(Invoke-HostMethod SheetsForDay $nextDate)
    Assert-Result (($sheets | Where-Object post -eq 2).rows[0].room -eq '12') 'Restoring the patient failed'
    $effective = @(Get-EffectivePlacements '2026-12-03')
    Assert-Result ($effective.Length -eq 0) 'Old removal reappeared after a later explicit placement'
    Write-Output 'Legacy migration, transfer, retry and stale writes verified.'
} finally {
    $resolved = (Resolve-Path -LiteralPath $testRoot).Path
    if ([IO.Path]::GetDirectoryName($resolved).TrimEnd('\') -ne $scratch.TrimEnd('\') -or
        [IO.Path]::GetFileName($resolved) -notmatch '^fillbars-ward-check-[0-9a-f]{32}$') {
        throw 'Temporary directory is outside the expected test location.'
    }
    Remove-Item -LiteralPath $resolved -Recurse -Force
}
