$ErrorActionPreference = 'Stop'
$executable = Join-Path $PSScriptRoot '../temperature-host/FillBARSTemperatureHost.exe'
$assembly = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $executable).Path))
$hostClass = $assembly.GetType('Host', $true)
$rowClass = $assembly.GetType('Host+Row', $true)
$requestClass = $assembly.GetType('Host+Request', $true)
$movementClass = $assembly.GetType('Host+MovementDay', $true)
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

function New-MovementRequest([string]$date, [bool]$bootstrap, [bool]$confirmed, [int]$post = 1) {
    $request = [Activator]::CreateInstance($requestClass)
    $request.date = $date
    $request.post = $post
    $request.revision = [guid]::NewGuid().ToString()
    $request.movement = [Activator]::CreateInstance($movementClass)
    $request.movement.bootstrap = $bootstrap
    $request.movement.confirmed = $confirmed
    $request.movement.data = [Collections.Generic.Dictionary[string, object]]::new()
    $request.movement.data['zone'] = 'Asia/Vladivostok'
    $request.movement.data['closing'] = [object[]]@()
    return $request
}

try {
    $date = '2026-12-01'
    $initial = [Activator]::CreateInstance($requestClass)
    $initial.date = $date
    $initial.op = 'write-ward-profiles'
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
    $row.profile = 'surgeryAdult'
    $row.dayCare = $true
    $initial.rows = [Array]::CreateInstance($rowClass, 1)
    $initial.rows[0] = $row
    $saved = Invoke-HostMethod Save $initial
    Assert-Result ($saved.rows[0].profile -eq 'surgeryAdult') 'Ward profile was not saved'
    $initial.op = 'write-vitals'
    $initial.baseRevision = $saved.revision
    $initial.revision = [guid]::NewGuid().ToString()
    $row.profile = ''
    $row.dayCare = $null
    $saved = Invoke-HostMethod Save $initial
    Assert-Result ($saved.rows[0].profile -eq 'surgeryAdult' -and $saved.rows[0].dayCare) 'Older ward client erased the profile or day care marker'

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
    Assert-Result ($destination.room -eq '22a' -and $destination.evening -eq [decimal]38.2 -and $destination.profile -eq 'surgeryAdult' -and $destination.dayCare -and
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
    Assert-Result ($removed.room -eq '' -and $removed.bed -eq '' -and $removed.evening -eq [decimal]38.2 -and $removed.profile -eq 'surgeryAdult' -and $removed.dayCare -and
        $removed.morning -eq [decimal]36.6 -and $removed.urine -eq 0 -and $removed.mode -eq 'Bed rest') 'Removal lost measurements'
    $nextDate = '2026-12-02'
    $profileArgs = [object[]]::new(3)
    $profileArgs[0] = [string]$testRoot
    $profileArgs[1] = [string]$nextDate
    $profileArgs[2] = [int]2
    $profilesMethod = $hostClass.GetMethod('WardProfiles', $flags)
    Assert-Result ($profilesMethod.Invoke($null, $profileArgs)['41'] -eq 'surgeryAdult') 'Profile was not carried to the next date'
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

    $first = New-MovementRequest $date $true $false
    $initialMovement = Invoke-HostMethod SaveMovement $first
    Assert-Result ($initialMovement.bootstrapDate -eq $date) 'Movement starting date was not reserved'
    $duplicate = New-MovementRequest $nextDate $true $false
    $rejected = $false
    try { Invoke-HostMethod SaveMovement $duplicate | Out-Null } catch { $rejected = $true }
    Assert-Result $rejected 'Second movement starting date was accepted'
    $other = New-MovementRequest $nextDate $true $true 2
    $result = Invoke-HostMethod SaveMovement $other
    Assert-Result ($result.post -eq 2 -and $result.day.confirmed -and $result.bootstrapDate -eq $nextDate -and
        $null -eq $result.previous) 'Post confirmation depended on a different post'
    $confirmed = New-MovementRequest $date $true $true
    $confirmed.baseRevision = $first.revision
    $result = Invoke-HostMethod SaveMovement $confirmed
    Assert-Result $result.day.confirmed 'First movement report was not confirmed'
    $retry = Invoke-HostMethod SaveMovement $confirmed
    Assert-Result ($retry.day.revision -eq $confirmed.revision) 'Movement retry did not return the same revision'
    $archive = Join-Path $testRoot ('movement/post-1/revisions/' + $date + '-' + $first.revision + '.json')
    Assert-Result (Test-Path -LiteralPath $archive) 'Movement revision archive was not retained'
    $next = New-MovementRequest $nextDate $false $true
    $next.previousRevision = $first.revision
    $rejected = $false
    try { Invoke-HostMethod SaveMovement $next | Out-Null } catch { $rejected = $true }
    Assert-Result $rejected 'Movement report used an outdated opening revision'
    $next.previousRevision = $confirmed.revision
    $result = Invoke-HostMethod SaveMovement $next
    Assert-Result ($result.day.confirmed -and $result.previous.revision -eq $confirmed.revision -and
        $result.day.previousRevision -eq $confirmed.revision) 'Next report lost the previous confirmation'
    $reopen = New-MovementRequest $date $true $false
    $reopen.baseRevision = $confirmed.revision
    $rejected = $false
    try { Invoke-HostMethod SaveMovement $reopen | Out-Null } catch { $rejected = $true }
    Assert-Result $rejected 'Movement report reopened with a confirmed dependent report'
    $startAfterGap = New-MovementRequest '2026-12-04' $true $false
    $result = Invoke-HostMethod SaveMovement $startAfterGap
    $restartKeptFirst = $result.day.bootstrap -and $result.bootstrapDate -eq $date -and $null -eq $result.previous
    Assert-Result $restartKeptFirst 'A missing previous report did not allow a new starting point, or changed the first report'
    $draftSuccessor = New-MovementRequest '2026-12-05' $true $false
    $rejected = $false
    try { Invoke-HostMethod SaveMovement $draftSuccessor | Out-Null } catch { $rejected = $true }
    Assert-Result $rejected 'A previous report that exists as a draft was bypassed'
    $confirmRestart = New-MovementRequest '2026-12-04' $true $true
    $confirmRestart.baseRevision = $startAfterGap.revision
    $restarted = Invoke-HostMethod SaveMovement $confirmRestart
    $newSuccessor = New-MovementRequest '2026-12-05' $false $true
    $newSuccessor.previousRevision = $restarted.day.revision
    $result = Invoke-HostMethod SaveMovement $newSuccessor
    Assert-Result ($result.previous.revision -eq $restarted.day.revision) 'New starting point did not carry over to the next report'
    $zoneOnly = New-MovementRequest $date $true $false 3
    $zoneOnly.movement.data['opening'] = [object[]]@()
    $zoneOnly.movement.data['events'] = [object[]]@()
    Invoke-HostMethod SaveMovement $zoneOnly | Out-Null
    $afterZone = New-MovementRequest $nextDate $true $false 3
    $result = Invoke-HostMethod SaveMovement $afterZone
    Assert-Result ($result.day.bootstrap -and !$result.previousExists) 'A time-zone-only draft blocked a fresh report'
    Write-Output 'Movement start, restart after a gap, revision archive, previous balance and correction ordering verified.'

    $legacyRoot = Join-Path $testRoot 'legacy-movement'
    $legacyJournal = Join-Path $legacyRoot 'movement'
    [IO.Directory]::CreateDirectory($legacyJournal) | Out-Null
    $legacyRevision = [guid]::NewGuid().ToString()
    $source = @{ id = '41'; name = 'Test patient'; profile = 'urology'; post = 1 }
    $destination = @{ id = '41'; name = 'Test patient'; profile = 'urology'; post = 2 }
    $legacyDay = @{
        date = $date; revision = $legacyRevision; confirmed = $true; bootstrap = $true
        data = @{
            zone = 'Asia/Vladivostok'; opening = @($source); closing = @($destination)
            signatures = @{ '1' = 'Nurse A'; '2' = 'Nurse B'; '3' = 'Nurse C' }
            events = @(@{ id = '41'; name = 'Test patient'; type = 'postMove'; post = 1; to = 2; at = '2026-11-30T00:00:00.000Z' })
        }
    } | ConvertTo-Json -Depth 7
    $legacyFile = Join-Path $legacyJournal "$date.json"
    [IO.File]::WriteAllText($legacyFile, $legacyDay, [Text.UTF8Encoding]::new($false))
    $read = $hostClass.GetMethod('ReadMovement', $flags)
    $readArgs = [object[]]::new(3)
    $readArgs[0] = [string]$legacyRoot
    $readArgs[1] = [string]$date
    $readArgs[2] = [int]1
    $from = $read.Invoke($null, $readArgs)
    $readArgs[2] = [int]2
    $to = $read.Invoke($null, $readArgs)
    Assert-Result ($from.day.data['signature'] -eq 'Nurse A' -and @($from.day.data['closing']).Count -eq 0 -and
        $from.day.data['events'][0]['type'] -eq 'postOut') 'Legacy transfer was not projected for the source post'
    Assert-Result ($to.day.data['signature'] -eq 'Nurse B' -and $to.day.data['closing'][0]['post'] -eq 2 -and
        $to.day.data['events'][0]['type'] -eq 'postIn' -and $to.day.data['events'][0]['profile'] -eq 'urology') 'Legacy transfer was not projected for the receiving post'
    Assert-Result ($profilesMethod.Invoke($null, $readArgs)['41'] -eq 'urology') 'Confirmed movement profile was not available to the ward'
    $separate = New-MovementRequest $date $true $false 1
    $separate.baseRevision = $legacyRevision
    $saveArgs = [object[]]::new(2)
    $saveArgs[0] = [string]$legacyRoot
    $saveArgs[1] = $separate.PSObject.BaseObject
    [void]$hostClass.GetMethod('SaveMovement', $flags).Invoke($null, $saveArgs)
    $original = $read.Invoke($null, $readArgs)
    Assert-Result ($original.day.confirmed -and $original.day.revision -eq $legacyRevision -and
        [IO.File]::ReadAllText($legacyFile) -eq $legacyDay) 'Reopening one post mutated the combined legacy report or the other post'
    Write-Output 'Combined movement reports are projected by post and retained on disk.'
} finally {
    $resolved = (Resolve-Path -LiteralPath $testRoot).Path
    if ([IO.Path]::GetDirectoryName($resolved).TrimEnd('\') -ne $scratch.TrimEnd('\') -or
        [IO.Path]::GetFileName($resolved) -notmatch '^fillbars-ward-check-[0-9a-f]{32}$') {
        throw 'Temporary directory is outside the expected test location.'
    }
    Remove-Item -LiteralPath $resolved -Recurse -Force
}
