<#
.SYNOPSIS
    IT Asset Management - Windows Endpoint Agent (Zero-Dependency PowerShell Edition)
.DESCRIPTION
    Thu thap cau hinh phan cung, he dieu hanh, trang thai kich hoat Windows va danh sach phan mem,
    gui ve IT Asset Management Server (Enroll -> Initial Inventory -> Heartbeat & Periodic Snapshot).
.PARAMETER Mode
    Once   : Chay 1 lan (Enroll neu chua dang ky -> Gui Snapshot -> Gui Heartbeat)
    Daemon : Chay ngam lien tuc theo chu ky tu Server Config (mac dinh)
.PARAMETER ConfigPath
    Duong dan file config.json (mac dinh: C:\ProgramData\ITAssetAgent\config.json)
#>
param(
    [ValidateSet("Daemon", "Once")]
    [string]$Mode = "Daemon",
    [string]$ConfigPath = "C:\ProgramData\ITAssetAgent\config.json"
)

$ErrorActionPreference = "Continue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not (Test-Path $ConfigPath)) {
    $fallbackCfg = Join-Path $ScriptDir "config.json"
    if (Test-Path $fallbackCfg) { $ConfigPath = $fallbackCfg }
}

$DataDir = Split-Path -Parent $ConfigPath
if (-not (Test-Path $DataDir)) { New-Item -ItemType Directory -Path $DataDir -Force | Out-Null }
$LogDir = Join-Path $DataDir "logs"
if (-not (Test-Path $LogDir)) { New-Item -ItemType Directory -Path $LogDir -Force | Out-Null }
$StatePath = Join-Path $DataDir "state.json"
$StatusPath = Join-Path $DataDir "status.json"
$LogFile = Join-Path $LogDir "agent.log"

function Write-AgentLog {
    param([string]$Message, [string]$Level = "INFO")
    $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    $line = "[$ts] [$Level] $Message"
    try {
        if ((Test-Path $LogFile) -and (Get-Item $LogFile).Length -gt 5MB) {
            Move-Item -Path $LogFile -Destination "$LogFile.old" -Force
        }
        Add-Content -Path $LogFile -Value $line -Encoding UTF8
    } catch {}
    if ($Mode -eq "Once") { Write-Host $line }
}

function Load-Config {
    if (-not (Test-Path $ConfigPath)) {
        throw "Khong tim thay file cau hinh: $ConfigPath"
    }
    return (Get-Content -Path $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json)
}

function Load-State {
    if (Test-Path $StatePath) {
        try {
            return (Get-Content -Path $StatePath -Raw -Encoding UTF8 | ConvertFrom-Json)
        } catch {}
    }
    return $null
}

function Save-State {
    param([string]$AgentUid, [string]$AgentToken)
    $obj = [ordered]@{
        agentUid   = $AgentUid
        agentToken = $AgentToken
        enrolledAt = (Get-Date).ToString("o")
    }
    $obj | ConvertTo-Json -Depth 4 | Set-Content -Path $StatePath -Encoding UTF8
}

function Save-Status {
    param(
        [string]$StateText,
        [string]$BackendUrl,
        [string]$AgentUid = "",
        [string]$LastHeartbeatAt = "",
        [string]$LastSnapshotAt = "",
        [string]$LastError = ""
    )
    $existing = $null
    if (Test-Path $StatusPath) {
        try { $existing = Get-Content $StatusPath -Raw -Encoding UTF8 | ConvertFrom-Json } catch {}
    }
    $obj = [ordered]@{
        status          = $StateText
        hostname        = $env:COMPUTERNAME
        backendUrl      = $BackendUrl
        agentUid        = if ($AgentUid) { $AgentUid } elseif ($existing) { $existing.agentUid } else { "" }
        lastHeartbeatAt = if ($LastHeartbeatAt) { $LastHeartbeatAt } elseif ($existing) { $existing.lastHeartbeatAt } else { "" }
        lastSnapshotAt  = if ($LastSnapshotAt) { $LastSnapshotAt } elseif ($existing) { $existing.lastSnapshotAt } else { "" }
        lastError       = $LastError
        updatedAt       = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    }
    try {
        $obj | ConvertTo-Json -Depth 4 | Set-Content -Path $StatusPath -Encoding UTF8
    } catch {}
}

function Enable-SelfSignedCertIfAllowed {
    param([bool]$Allow)
    if (-not $Allow) { return }
    try {
        add-type @"
using System.Net;
using System.Security.Cryptography.X509Certificates;
public class ITAMTrustAllCertsPolicy : ICertificatePolicy {
    public bool CheckValidationResult(ServicePoint srvPoint, X509Certificate certificate, WebRequest request, int certificateProblem) { return true; }
}
"@ -ErrorAction SilentlyContinue
        [System.Net.ServicePointManager]::CertificatePolicy = New-Object ITAMTrustAllCertsPolicy
    } catch {}
}

function Invoke-ItamApi {
    param(
        [string]$Method,
        [string]$Url,
        [hashtable]$Headers = @{},
        [object]$Body = $null
    )
    $params = @{
        Method      = $Method
        Uri         = $Url
        Headers     = $Headers
        ContentType = "application/json; charset=utf-8"
        TimeoutSec  = 30
        UseBasicParsing = $true
    }
    if ($null -ne $Body) {
        $json = $Body | ConvertTo-Json -Depth 8 -Compress
        $params.Body = [System.Text.Encoding]::UTF8.GetBytes($json)
    }
    return Invoke-RestMethod @params
}

function Get-WmiOrCim {
    param(
        [string]$ClassName,
        [string]$Namespace = "root\cimv2",
        [string]$Filter = $null
    )
    # Windows PowerShell 5.1: Get-CimInstance throws 0x80041001 Generic failure on some root\wmi classes (e.g. BatteryStaticData)
    if ($PSVersionTable.PSVersion.Major -le 5 -and $Namespace -eq "root\wmi") {
        try {
            $wmiParams = @{ Namespace = $Namespace; Class = $ClassName; ErrorAction = "Stop" }
            if ($Filter) { $wmiParams.Filter = $Filter }
            $res = @(Get-WmiObject @wmiParams)
            if ($res.Count -gt 0) { return $res }
        } catch {}
    }
    try {
        $cimParams = @{ Namespace = $Namespace; ClassName = $ClassName; ErrorAction = "Stop" }
        if ($Filter) { $cimParams.Filter = $Filter }
        $res = @(Get-CimInstance @cimParams)
        if ($res.Count -gt 0) { return $res }
    } catch {}
    if ($PSVersionTable.PSVersion.Major -le 5) {
        try {
            $wmiParams = @{ Namespace = $Namespace; Class = $ClassName; ErrorAction = "Stop" }
            if ($Filter) { $wmiParams.Filter = $Filter }
            return @(Get-WmiObject @wmiParams)
        } catch {}
    }
    return @()
}

function Get-BatteryReportFallback {
    $xmlPath = Join-Path $env:TEMP ("itam-bat-" + [guid]::NewGuid().ToString("N") + ".xml")
    try {
        $p = Start-Process -FilePath "powercfg.exe" -ArgumentList "/batteryreport /xml /output `"$xmlPath`"" -WindowStyle Hidden -PassThru -Wait
        if (-not (Test-Path -LiteralPath $xmlPath)) { return $null }
        [xml]$doc = Get-Content -LiteralPath $xmlPath -Raw -Encoding UTF8
        $bats = @($doc.BatteryReport.Batteries.Battery)
        if ($bats.Count -eq 0) { return $null }
        $designSum = 0
        $fullSum = 0
        $cycleVal = $null
        $mfgVal = $null
        $nameVal = $null
        $chemVal = $null
        foreach ($b in $bats) {
            if ($b.DesignCapacity -and [double]$b.DesignCapacity -gt 0) { $designSum += [int]$b.DesignCapacity }
            if ($b.FullChargeCapacity -and [double]$b.FullChargeCapacity -gt 0) { $fullSum += [int]$b.FullChargeCapacity }
            if ($null -eq $cycleVal -and $b.CycleCount -and [int]$b.CycleCount -gt 0) { $cycleVal = [int]$b.CycleCount }
            if (-not $mfgVal -and $b.Manufacturer) { $mfgVal = ([string]$b.Manufacturer).Trim() }
            if (-not $nameVal -and $b.Id) { $nameVal = ([string]$b.Id).Trim() }
            if (-not $chemVal -and $b.Chemistry) { $chemVal = ([string]$b.Chemistry).Trim() }
        }
        return [ordered]@{
            designCap  = $designSum
            fullCap    = $fullSum
            cycleCount = $cycleVal
            mfg        = $mfgVal
            name       = $nameVal
            chemistry  = $chemVal
        }
    } catch {
        return $null
    } finally {
        if (Test-Path -LiteralPath $xmlPath) {
            Remove-Item -LiteralPath $xmlPath -Force -ErrorAction SilentlyContinue
        }
    }
}

function Collect-HardwareInventory {
    $cs = Get-CimInstance -ClassName Win32_ComputerSystem -ErrorAction SilentlyContinue
    $csp = Get-CimInstance -ClassName Win32_ComputerSystemProduct -ErrorAction SilentlyContinue
    $bios = Get-CimInstance -ClassName Win32_BIOS -ErrorAction SilentlyContinue
    $bb = Get-CimInstance -ClassName Win32_BaseBoard -ErrorAction SilentlyContinue
    $os = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction SilentlyContinue
    $procs = @(Get-CimInstance -ClassName Win32_Processor -ErrorAction SilentlyContinue)
    $mems = @(Get-CimInstance -ClassName Win32_PhysicalMemory -ErrorAction SilentlyContinue)
    $disks = @(Get-CimInstance -ClassName Win32_DiskDrive -ErrorAction SilentlyContinue)
    $logical = @(Get-CimInstance -ClassName Win32_LogicalDisk -Filter "DriveType=3" -ErrorAction SilentlyContinue)
    $nics = @(Get-CimInstance -ClassName Win32_NetworkAdapterConfiguration -Filter "IPEnabled=TRUE" -ErrorAction SilentlyContinue)
    $gpus = @(Get-CimInstance -ClassName Win32_VideoController -ErrorAction SilentlyContinue)

    $totalRamGb = if ($cs -and $cs.TotalPhysicalMemory) { [math]::Round($cs.TotalPhysicalMemory / 1GB, 1) } else { 0 }
    $totalDiskGb = 0

    # Enrich physical disk media type (NVMe SSD / SATA SSD / HDD) via Storage module
    $physMediaByIndex = @{}
    try {
        $pDisks = @(Get-PhysicalDisk -ErrorAction SilentlyContinue)
        foreach ($pd in $pDisks) {
            if ($null -ne $pd.DeviceId -and "$($pd.DeviceId)" -match '^\d+$') {
                $dIdx = [int]$pd.DeviceId
                $mt = [string]$pd.MediaType
                $bt = [string]$pd.BusType
                $label = if ($bt -match "NVMe") { "NVMe SSD" }
                         elseif ($mt -eq "SSD" -and $bt -match "SATA") { "SATA SSD" }
                         elseif ($mt -eq "SSD") { "SSD" }
                         elseif ($mt -eq "HDD") { "HDD" }
                         else { $null }
                if ($label) { $physMediaByIndex[$dIdx] = $label }
            }
        }
    } catch {}

    # Map LogicalDrive (C:, D:, E:...) -> Physical Disk (DiskIndex & Model)
    $diskByIndex = @{}
    foreach ($d in $disks) {
        if ($null -ne $d.Index) {
            $diskByIndex[[int]$d.Index] = [ordered]@{
                index  = [int]$d.Index
                model  = ($d.Model -as [string]).Trim()
                serial = ($d.SerialNumber -as [string]).Trim()
            }
        }
    }
    $driveToDisk = @{}
    # Primary: Storage module Get-Partition (works reliably with GPT, NVMe, Storage Spaces)
    try {
        $parts = @(Get-Partition -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter })
        foreach ($pt in $parts) {
            $drvId = (([string]$pt.DriveLetter).Trim().ToUpper() + ":")
            $dIdx = [int]$pt.DiskNumber
            if ($diskByIndex.ContainsKey($dIdx)) {
                $driveToDisk[$drvId] = $diskByIndex[$dIdx]
            } else {
                $diskFriendly = "Disk #$dIdx"
                try {
                    $gd = Get-Disk -Number $dIdx -ErrorAction SilentlyContinue
                    if ($gd -and $gd.FriendlyName) { $diskFriendly = ([string]$gd.FriendlyName).Trim() }
                } catch {}
                $driveToDisk[$drvId] = [ordered]@{ index = $dIdx; model = $diskFriendly; serial = "" }
            }
        }
    } catch {}

    # Fallback: Win32_LogicalDiskToPartition
    if ($driveToDisk.Count -eq 0) {
        try {
            $ld2p = Get-CimInstance -ClassName Win32_LogicalDiskToPartition -ErrorAction SilentlyContinue
            foreach ($link in $ld2p) {
                $partId = if ($link.Antecedent -and $link.Antecedent.DeviceID) { [string]$link.Antecedent.DeviceID } else { [string]$link.Antecedent }
                $drvId = if ($link.Dependent -and $link.Dependent.DeviceID) { ([string]$link.Dependent.DeviceID).Trim().ToUpper() } else { "" }
                if (-not $drvId -and ([string]$link.Dependent) -match 'DeviceID="([A-Za-z]:)"') {
                    $drvId = $Matches[1].ToUpper()
                }
                if ($drvId -and $partId -match 'Disk #(\d+)') {
                    $dIdx = [int]$Matches[1]
                    if ($diskByIndex.ContainsKey($dIdx)) {
                        $driveToDisk[$drvId] = $diskByIndex[$dIdx]
                    } else {
                        $driveToDisk[$drvId] = [ordered]@{ index = $dIdx; model = "Disk #$dIdx"; serial = "" }
                    }
                }
            }
        } catch {}
    }

    $freeDiskGb = 0
    $logicalDriveList = New-Object System.Collections.Generic.List[object]
    $partitionsByDisk = @{}
    $freeGbByDisk = @{}

    # Fallback to .NET DriveInfo if Win32_LogicalDisk returns empty
    if ($logical.Count -eq 0) {
        try {
            foreach ($di in [System.IO.DriveInfo]::GetDrives()) {
                if ($di.DriveType -eq [System.IO.DriveType]::Fixed -and $di.IsReady) {
                    $logical += [PSCustomObject]@{
                        DeviceID   = $di.Name.TrimEnd('\').ToUpper()
                        VolumeName = $di.VolumeLabel
                        FileSystem = $di.DriveFormat
                        Size       = $di.TotalSize
                        FreeSpace  = $di.AvailableFreeSpace
                    }
                }
            }
        } catch {}
    }

    foreach ($ld in ($logical | Sort-Object DeviceID)) {
        $sizeBytes = if ($ld.Size) { [double]$ld.Size } else { [double]0 }
        $freeBytes = if ($ld.FreeSpace) { [double]$ld.FreeSpace } else { [double]0 }
        $usedBytes = [math]::Max([double]0, $sizeBytes - $freeBytes)
        $totGb = [math]::Round($sizeBytes / 1GB, 1)
        $frGb = [math]::Round($freeBytes / 1GB, 1)
        $usGb = [math]::Round($usedBytes / 1GB, 1)
        $usedPct = if ($sizeBytes -gt 0) { [math]::Round(($usedBytes / $sizeBytes) * 100, 1) } else { 0 }

        if ($ld.Size) { $totalDiskGb += [math]::Round($ld.Size / 1GB, 0) }
        if ($ld.FreeSpace) { $freeDiskGb += [math]::Round($ld.FreeSpace / 1GB, 0) }

        if ($ld.DeviceID -and $totGb -gt 0) {
            $letter = ($ld.DeviceID -as [string]).Trim().ToUpper()
            $phys = if ($driveToDisk.ContainsKey($letter)) { $driveToDisk[$letter] } else { $null }
            if ($phys) {
                $dIdx = [int]$phys.index
                if (-not $partitionsByDisk.ContainsKey($dIdx)) { $partitionsByDisk[$dIdx] = @() }
                $partitionsByDisk[$dIdx] += $letter
                if (-not $freeGbByDisk.ContainsKey($dIdx)) { $freeGbByDisk[$dIdx] = [double]0 }
                $freeGbByDisk[$dIdx] += $frGb
            }
            $logicalDriveList.Add([ordered]@{
                driveLetter = $letter
                volumeName  = if ($ld.VolumeName) { ($ld.VolumeName -as [string]).Trim() } else { "" }
                fileSystem  = if ($ld.FileSystem) { ($ld.FileSystem -as [string]).Trim() } else { "" }
                totalGb     = $totGb
                usedGb      = $usGb
                freeGb      = $frGb
                usedPercent = $usedPct
                diskIndex   = if ($phys) { $phys.index } else { $null }
                diskModel   = if ($phys) { $phys.model } else { $null }
            })
        }
    }

    # Laptop Battery Info & Wear Level (returns $null on desktops without battery)
    $batteryInfo = $null
    try {
        $bats = @(Get-WmiOrCim -ClassName "Win32_Battery")
        $bStaticList = @(Get-WmiOrCim -Namespace "root\wmi" -ClassName "BatteryStaticData")
        $bFullList = @(Get-WmiOrCim -Namespace "root\wmi" -ClassName "BatteryFullChargedCapacity")
        $bCycleList = @(Get-WmiOrCim -Namespace "root\wmi" -ClassName "BatteryCycleCount")
        $bStatusList = @(Get-WmiOrCim -Namespace "root\wmi" -ClassName "BatteryStatus")

        $bat = $bats | Select-Object -First 1
        $bStatus = $bStatusList | Select-Object -First 1
        if ($bat -or $bStaticList.Count -gt 0 -or $bFullList.Count -gt 0 -or $bStatus) {
            $designCap = 0
            $fullCap = 0
            $cycleCount = $null
            $batMfg = $null
            $batName = if ($bat -and $bat.Name) { ($bat.Name -as [string]).Trim() } else { "System Battery" }

            foreach ($bs in $bStaticList) {
                if ($bs.DesignedCapacity -and [double]$bs.DesignedCapacity -gt 0) {
                    $designCap += [int]$bs.DesignedCapacity
                }
                if (-not $batMfg -and $bs.ManufactureName) { $batMfg = ($bs.ManufactureName -as [string]).Trim() }
                if ($bs.DeviceName -and ($bs.DeviceName -as [string]).Trim() -and $batName -eq "System Battery") {
                    $batName = ($bs.DeviceName -as [string]).Trim()
                }
            }

            foreach ($bf in $bFullList) {
                if ($bf.FullChargedCapacity -and [double]$bf.FullChargedCapacity -gt 0) {
                    $fullCap += [int]$bf.FullChargedCapacity
                }
            }

            foreach ($bc in $bCycleList) {
                if ($null -ne $bc.CycleCount -and [int]$bc.CycleCount -gt 0) {
                    $cycleCount = if ($null -eq $cycleCount) { [int]$bc.CycleCount } else { [math]::Max($cycleCount, [int]$bc.CycleCount) }
                }
            }

            if ($designCap -le 0 -and $bat -and $bat.DesignCapacity -and [double]$bat.DesignCapacity -gt 0) {
                $designCap = [int]$bat.DesignCapacity
            }

            # Fallback to powercfg /batteryreport XML if WMI missed DesignCapacity or FullChargedCapacity
            if ($designCap -le 0 -or $fullCap -le 0) {
                $rep = Get-BatteryReportFallback
                if ($rep) {
                    if ($designCap -le 0 -and $rep.designCap -gt 0) { $designCap = $rep.designCap }
                    if ($fullCap -le 0 -and $rep.fullCap -gt 0) { $fullCap = $rep.fullCap }
                    if ($null -eq $cycleCount -and $null -ne $rep.cycleCount) { $cycleCount = $rep.cycleCount }
                    if (-not $batMfg -and $rep.mfg) { $batMfg = $rep.mfg }
                    if ($batName -eq "System Battery" -and $rep.name) { $batName = $rep.name }
                }
            }

            $healthPct = $null
            $wearPct = $null
            if ($designCap -gt 0 -and $fullCap -gt 0) {
                $healthPct = [math]::Min([double]100, [math]::Round(([double]$fullCap / [double]$designCap) * 100, 1))
                $wearPct = [math]::Max([double]0, [math]::Round(100 - $healthPct, 1))
            }

            $chemMap = @{
                3 = "Lead Acid"; 4 = "NiCd"; 5 = "NiMH"; 6 = "Lithium-Ion"; 7 = "Zinc Air"; 8 = "Lithium Polymer"
            }
            $chem = if ($bat -and $bat.Chemistry -and $chemMap.ContainsKey([int]$bat.Chemistry)) { $chemMap[[int]$bat.Chemistry] } else { "Li-Ion" }

            $chargePct = if ($bat -and $null -ne $bat.EstimatedChargeRemaining) { [int]$bat.EstimatedChargeRemaining } else { $null }
            if ($null -eq $chargePct -and $bStatus -and $bStatus.RemainingCapacity -and $fullCap -gt 0) {
                $chargePct = [math]::Min(100, [math]::Max(0, [int][math]::Round(([double]$bStatus.RemainingCapacity / [double]$fullCap) * 100, 0)))
            }

            $statusStr = "UNKNOWN"
            if ($bat -and $null -ne $bat.BatteryStatus) {
                $statusCode = [int]$bat.BatteryStatus
                $statusStr = switch ($statusCode) {
                    1 { "DISCHARGING" }
                    2 { "AC_CONNECTED" }
                    3 { "FULLY_CHARGED" }
                    4 { "LOW" }
                    5 { "CRITICAL" }
                    6 { "CHARGING" }
                    7 { "CHARGING" }
                    8 { "CHARGING" }
                    9 { "CHARGING" }
                    11 { "CHARGING" }
                    default { "UNKNOWN" }
                }
            }
            # Refine status with live root\wmi BatteryStatus
            if ($bStatus) {
                if ($bStatus.Charging -eq $true) {
                    $statusStr = "CHARGING"
                } elseif ($bStatus.Discharging -eq $true) {
                    if ($null -ne $chargePct -and $chargePct -le 10) { $statusStr = "CRITICAL" }
                    elseif ($null -ne $chargePct -and $chargePct -le 20) { $statusStr = "LOW" }
                    else { $statusStr = "DISCHARGING" }
                } elseif ($bStatus.PowerOnline -eq $true) {
                    if ($null -ne $chargePct -and $chargePct -ge 99) { $statusStr = "FULLY_CHARGED" }
                    else { $statusStr = "AC_CONNECTED" }
                }
            }

            $estRunMin = $null
            if ($bat -and $bat.EstimatedRunTime -and [int64]$bat.EstimatedRunTime -gt 0 -and [int64]$bat.EstimatedRunTime -lt 100000) {
                $estRunMin = [int]$bat.EstimatedRunTime
            }

            $batteryInfo = [ordered]@{
                present               = $true
                name                  = $batName
                manufacturer          = $batMfg
                chemistry             = $chem
                status                = $statusStr
                chargePercent         = $chargePct
                designCapacityMwh     = if ($designCap -gt 0) { $designCap } else { $null }
                fullChargeCapacityMwh = if ($fullCap -gt 0) { $fullCap } else { $null }
                healthPercent         = $healthPct
                wearLevelPercent      = $wearPct
                cycleCount            = $cycleCount
                estimatedRunTimeMin   = $estRunMin
            }
        }
    } catch {}

    $procList = @()
    foreach ($p in $procs) {
        $procList += [ordered]@{
            name              = ($p.Name -as [string]).Trim()
            manufacturer      = $p.Manufacturer
            cores             = [int]($p.NumberOfCores)
            logicalProcessors = [int]($p.NumberOfLogicalProcessors)
            maxClockMhz       = [int]($p.MaxClockSpeed)
        }
    }

    $memTypeMap = @{ 20 = "DDR"; 21 = "DDR2"; 24 = "DDR3"; 26 = "DDR4"; 34 = "DDR5" }
    $memList = @()
    foreach ($m in $mems) {
        $mType = if ($memTypeMap.ContainsKey([int]$m.SMBIOSMemoryType)) { $memTypeMap[[int]$m.SMBIOSMemoryType] } else { "RAM" }
        $memList += [ordered]@{
            slot         = $m.DeviceLocator
            capacityGb   = [math]::Round($m.Capacity / 1GB, 1)
            memoryType   = $mType
            speedMhz     = [int]($m.Speed)
            manufacturer = ($m.Manufacturer -as [string]).Trim()
            serialNumber = ($m.SerialNumber -as [string]).Trim()
        }
    }

    $diskList = New-Object System.Collections.Generic.List[object]
    $idx = 0
    foreach ($d in $disks) {
        $sizeGb = if ($d.Size) { [math]::Round($d.Size / 1GB, 0) } else { 0 }
        $dIdx = if ($null -ne $d.Index) { [int]$d.Index } else { $idx }
        $resolvedMedia = if ($physMediaByIndex.ContainsKey($dIdx)) {
            $physMediaByIndex[$dIdx]
        } elseif ($d.InterfaceType -match "NVMe" -or $d.Model -match "NVMe") {
            "NVMe SSD"
        } elseif ($d.MediaType) {
            $d.MediaType
        } else {
            "Fixed Disk"
        }
        $diskPartStr = if ($partitionsByDisk.ContainsKey($dIdx) -and $partitionsByDisk[$dIdx].Count -gt 0) {
            ($partitionsByDisk[$dIdx] | Sort-Object -Unique) -join ", "
        } else { $null }
        $diskFreeGb = if ($freeGbByDisk.ContainsKey($dIdx)) {
            [math]::Round($freeGbByDisk[$dIdx], 1)
        } elseif ($idx -eq 0 -and $freeDiskGb -gt 0 -and $disks.Count -eq 1) {
            $freeDiskGb
        } else { $null }
        $diskList.Add([ordered]@{
            model        = ($d.Model -as [string]).Trim()
            serialNumber = ($d.SerialNumber -as [string]).Trim()
            mediaType    = $resolvedMedia
            sizeGb       = $sizeGb
            freeGb       = $diskFreeGb
            partitions   = $diskPartStr
        })
        $idx++
    }
    if ($totalDiskGb -eq 0 -and $diskList.Count -gt 0) {
        $totalDiskGb = ($diskList | Measure-Object -Property sizeGb -Sum).Sum
    }

    $nicList = @()
    foreach ($n in $nics) {
        $ipv4 = @($n.IPAddress | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' }) | Select-Object -First 1
        $desc = ($n.Description -as [string]).Trim()
        $isVirt = $desc -match "Virtual|Hyper-V|VMware|TAP|VPN|Loopback|WSL|Bluetooth"
        $nicList += [ordered]@{
            name       = $desc
            macAddress = if ($n.MACAddress) { $n.MACAddress.ToUpper() } else { "" }
            ipAddress  = if ($ipv4) { $ipv4 } else { "" }
            speedMbps  = 1000
            status     = "UP"
            isVirtual  = [bool]$isVirt
        }
    }

    $gpuList = @()
    foreach ($g in $gpus) {
        $vramMb = if ($g.AdapterRAM -and $g.AdapterRAM -gt 0) { [math]::Round($g.AdapterRAM / 1MB, 0) } else { 0 }
        $gpuList += [ordered]@{
            name   = ($g.Name -as [string]).Trim()
            vramMb = $vramMb
        }
    }

    # Windows License status (SRS 4.6: only 5-char partial key, NEVER full product key)
    $actStatus = "UNKNOWN"
    $licChannel = ""
    $partialKey = ""
    $licDesc = ""
    try {
        $slp = Get-CimInstance -ClassName SoftwareLicensingProduct -Filter "ApplicationID='55c92734-d682-4d71-983e-d6ec3f16059f' AND PartialProductKey IS NOT NULL" -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($slp) {
            $actStatus = if ($slp.LicenseStatus -eq 1) { "ACTIVATED" } else { "NOT_ACTIVATED" }
            $partialKey = $slp.PartialProductKey
            $licDesc = $slp.Description
            if ($licDesc -match "OEM") { $licChannel = "OEM" }
            elseif ($licDesc -match "VOLUME|KMS|MAK") { $licChannel = "VOLUME" }
            elseif ($licDesc -match "RETAIL") { $licChannel = "RETAIL" }
        }
    } catch {}

    $displayVer = ""
    try {
        $cv = Get-ItemProperty -Path "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion" -ErrorAction SilentlyContinue
        $displayVer = if ($cv.DisplayVersion) { $cv.DisplayVersion } else { $cv.ReleaseId }
    } catch {}

    # Installed software from 64-bit & 32-bit Uninstall Registry
    $swMap = @{}
    $regPaths = @(
        @{ Path = "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*"; Arch = "x64" },
        @{ Path = "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*"; Arch = "x86" }
    )
    foreach ($rp in $regPaths) {
        $entries = Get-ItemProperty -Path $rp.Path -ErrorAction SilentlyContinue
        foreach ($e in $entries) {
            if (-not $e.DisplayName) { continue }
            $name = ($e.DisplayName -as [string]).Trim()
            if (-not $name -or $e.SystemComponent -eq 1) { continue }
            $key = "$name|$($e.DisplayVersion)"
            if (-not $swMap.ContainsKey($key)) {
                $swMap[$key] = [ordered]@{
                    displayName    = $name
                    publisher      = if ($e.Publisher) { ($e.Publisher -as [string]).Trim() } else { $null }
                    displayVersion = if ($e.DisplayVersion) { ($e.DisplayVersion -as [string]).Trim() } else { $null }
                    architecture   = $rp.Arch
                    installDate    = if ($e.InstallDate) { ($e.InstallDate -as [string]).Trim() } else { $null }
                }
            }
        }
    }
    $softwareList = @($swMap.Values | Select-Object -First 300)

    $biosDate = ""
    if ($bios -and $bios.ReleaseDate) {
        try { $biosDate = ([datetime]$bios.ReleaseDate).ToString("yyyy-MM-dd") } catch {}
    }

    return [ordered]@{
        computerName    = $env:COMPUTERNAME
        hostname        = $env:COMPUTERNAME
        smbiosUuid      = if ($csp -and $csp.UUID) { $csp.UUID.ToUpper() } else { $null }
        serialNumber    = if ($bios -and $bios.SerialNumber) { $bios.SerialNumber.Trim() } else { $null }
        manufacturer    = if ($cs -and $cs.Manufacturer) { $cs.Manufacturer.Trim() } else { $null }
        model           = if ($cs -and $cs.Model) { $cs.Model.Trim() } else { $null }
        mainboardMfg    = if ($bb -and $bb.Manufacturer) { $bb.Manufacturer.Trim() } else { $null }
        mainboardProduct = if ($bb -and $bb.Product) { $bb.Product.Trim() } else { $null }
        mainboardSerial = if ($bb -and $bb.SerialNumber) { $bb.SerialNumber.Trim() } else { $null }
        biosMfg         = if ($bios -and $bios.Manufacturer) { $bios.Manufacturer.Trim() } else { $null }
        biosVersion     = if ($bios -and $bios.SMBIOSBIOSVersion) { $bios.SMBIOSBIOSVersion.Trim() } else { $null }
        biosReleaseDate = $biosDate
        totalRamGb      = $totalRamGb
        totalDiskGb     = $totalDiskGb
        processors      = $procList
        memoryModules   = $memList
        disks           = $diskList
        logicalDrives   = $logicalDriveList
        battery         = $batteryInfo
        networkAdapters = $nicList
        graphics        = $gpuList
        operatingSystem = [ordered]@{
            productName        = if ($os -and $os.Caption) { $os.Caption.Trim() } else { "Windows" }
            edition            = if ($os -and $os.OperatingSystemSKU) { "SKU-$($os.OperatingSystemSKU)" } else { "Windows" }
            version            = $displayVer
            buildNumber        = if ($os) { $os.BuildNumber } else { "" }
            architecture       = if ($os) { $os.OSArchitecture } else { "64-bit" }
            activationStatus   = $actStatus
            licenseChannel     = $licChannel
            partialProductKey  = $partialKey
            licenseDescription = $licDesc
        }
        software        = $softwareList
    }
}

function Get-PrimaryNic {
    param($Inventory)
    $phys = @($Inventory.networkAdapters | Where-Object { -not $_.isVirtual -and $_.ipAddress }) | Select-Object -First 1
    if ($phys) { return $phys }
    return ($Inventory.networkAdapters | Select-Object -First 1)
}

function Get-CurrentUsage {
    $cpuLoad = 0
    $ramPct = 0
    try {
        $p = Get-CimInstance -ClassName Win32_Processor -ErrorAction SilentlyContinue | Measure-Object -Property LoadPercentage -Average
        if ($p -and $null -ne $p.Average) { $cpuLoad = [math]::Round($p.Average, 1) }
    } catch {}
    try {
        $os = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction SilentlyContinue
        if ($os -and $os.TotalVisibleMemorySize -gt 0) {
            $used = $os.TotalVisibleMemorySize - $os.FreePhysicalMemory
            $ramPct = [math]::Round(($used / $os.TotalVisibleMemorySize) * 100, 1)
        }
    } catch {}
    return @{ cpu = $cpuLoad; ram = $ramPct }
}

function Ensure-Enrolled {
    param($Config, $Inventory)
    $state = Load-State
    if ($state -and $state.agentUid -and $state.agentToken) {
        return $state
    }
    if (-not $Config.EnrollmentToken) {
        throw "Thieu EnrollmentToken trong config.json."
    }
    $baseUrl = $Config.BackendBaseUrl.TrimEnd('/')
    $nic = Get-PrimaryNic -Inventory $Inventory
    $payload = [ordered]@{
        enrollmentToken = $Config.EnrollmentToken
        hostname        = $Inventory.hostname
        computerName    = $Inventory.computerName
        smbiosUuid      = $Inventory.smbiosUuid
        biosSerial      = $Inventory.serialNumber
        primaryMac      = if ($nic) { $nic.macAddress } else { $null }
        ipAddress       = if ($nic) { $nic.ipAddress } else { $null }
        manufacturer    = $Inventory.manufacturer
        model           = $Inventory.model
        osSummary       = "$($Inventory.operatingSystem.productName) $($Inventory.operatingSystem.version)".Trim()
        agentVersion    = if ($Config.AgentVersion) { $Config.AgentVersion } else { "1.3.0" }
    }
    Write-AgentLog "Dang dang ky (Enroll) may $($Inventory.hostname) toi $baseUrl..."
    $res = Invoke-ItamApi -Method "POST" -Url "$baseUrl/api/v1/agent/enroll" -Body $payload
    Save-State -AgentUid $res.agentUid -AgentToken $res.agentToken
    Write-AgentLog "Enroll thanh cong! AgentUid=$($res.agentUid)"
    return (Load-State)
}

function Send-Snapshot {
    param($Config, $State, $Inventory, [string]$Source = "PERIODIC")
    $baseUrl = $Config.BackendBaseUrl.TrimEnd('/')
    $headers = @{
        "X-Agent-Id"      = $State.agentUid
        "X-Agent-Token"   = $State.agentToken
        "Idempotency-Key" = [guid]::NewGuid().ToString()
    }
    $endpoint = if ($Source -eq "INITIAL") { "$baseUrl/api/v1/agent/inventory" } else { "$baseUrl/api/v1/agent/snapshot" }
    $Inventory["source"] = $Source
    $res = Invoke-ItamApi -Method "POST" -Url $endpoint -Headers $headers -Body $Inventory
    $nowStr = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    Save-Status -StateText "ONLINE" -BackendUrl $baseUrl -AgentUid $State.agentUid -LastSnapshotAt $nowStr -LastError ""
    Write-AgentLog "Da gui Snapshot ($Source) thanh cong."
    return $res
}

function Get-BytesSha256 {
    param([byte[]]$Bytes)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $hash = $sha.ComputeHash($Bytes)
        return ([System.BitConverter]::ToString($hash) -replace '-', '').ToLower()
    } finally {
        $sha.Dispose()
    }
}

function Get-LocalFileSha256 {
    param([string]$Path)
    if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return "" }
    try {
        return (Get-BytesSha256 -Bytes ([IO.File]::ReadAllBytes($Path)))
    } catch {
        return ""
    }
}

$ScriptSelfPath = $MyInvocation.MyCommand.Path
$LocalScriptSha256 = Get-LocalFileSha256 -Path $ScriptSelfPath
$LocalTrayPath = if ($ScriptSelfPath) { Join-Path (Split-Path -Parent $ScriptSelfPath) "ITAssetAgentTray.ps1" } else { "" }
$LocalTraySha256 = Get-LocalFileSha256 -Path $LocalTrayPath
$script:DaemonMutex = $null
$script:DaemonMutexOwned = $false

function Release-DaemonMutex {
    if ($script:DaemonMutex) {
        try {
            if ($script:DaemonMutexOwned) { $script:DaemonMutex.ReleaseMutex() }
        } catch {}
        try { $script:DaemonMutex.Dispose() } catch {}
        $script:DaemonMutex = $null
        $script:DaemonMutexOwned = $false
    }
}

function Start-HiddenPowerShell {
    param([string]$Arguments, [string]$WorkDir = $ScriptDir)
    $psExe = Join-Path ([Environment]::SystemDirectory) "WindowsPowerShell\v1.0\powershell.exe"
    if (-not (Test-Path -LiteralPath $psExe)) { $psExe = "powershell.exe" }
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $psExe
    $psi.Arguments = $Arguments
    if ($WorkDir -and (Test-Path -LiteralPath $WorkDir)) { $psi.WorkingDirectory = $WorkDir }
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
    return [System.Diagnostics.Process]::Start($psi)
}

function Ensure-SilentLauncherAndTasks {
    param([bool]$UpgradeTasks = $true)
    if (-not $ScriptDir -or -not (Test-Path -LiteralPath $ScriptDir)) { return $null }
    $launcherExe = Join-Path $ScriptDir "ITAssetAgentLauncher.exe"
    $launcherVbs = Join-Path $ScriptDir "ITAssetAgentLauncher.vbs"

    # 1. Ensure VBScript windowless fallback launcher exists
    if (-not (Test-Path -LiteralPath $launcherVbs)) {
        try {
            $vbsLines = @(
                'Dim fso, baseDir, mode, cfg, psExe, cmd, waitExit',
                'Set fso = CreateObject("Scripting.FileSystemObject")',
                'baseDir = fso.GetParentFolderName(WScript.ScriptFullName)',
                'mode = "tray"',
                'If WScript.Arguments.Count >= 1 Then mode = LCase(WScript.Arguments(0))',
                'cfg = "C:\ProgramData\ITAssetAgent\config.json"',
                'If WScript.Arguments.Count >= 2 Then cfg = WScript.Arguments(1)',
                'psExe = fso.BuildPath(fso.GetSpecialFolder(1), "WindowsPowerShell\v1.0\powershell.exe")',
                'If Not fso.FileExists(psExe) Then psExe = "powershell.exe"',
                'waitExit = False',
                'If mode = "daemon" Then',
                '    cmd = """" & psExe & """ -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & baseDir & "\ITAssetAgent.ps1"" -Mode Daemon -ConfigPath """ & cfg & """"',
                '    waitExit = True',
                'ElseIf mode = "once" Then',
                '    cmd = """" & psExe & """ -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & baseDir & "\ITAssetAgent.ps1"" -Mode Once -ConfigPath """ & cfg & """"',
                '    waitExit = True',
                'Else',
                '    cmd = """" & psExe & """ -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & baseDir & "\ITAssetAgentTray.ps1"""',
                'End If',
                'CreateObject("WScript.Shell").Run cmd, 0, waitExit'
            )
            [IO.File]::WriteAllText($launcherVbs, ($vbsLines -join "`r`n"), [System.Text.Encoding]::ASCII)
        } catch {}
    }

    # 2. Compile tiny native Win32 GUI (WindowsApplication) launcher so Windows never allocates a console / Windows Terminal window
    if (-not (Test-Path -LiteralPath $launcherExe)) {
        try {
            $csCode = @"
using System;
using System.Diagnostics;
using System.IO;

public static class ITAssetAgentLauncherProgram {
    [STAThread]
    public static int Main(string[] args) {
        try {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string mode = (args != null && args.Length > 0) ? args[0] : "tray";
            string sysDir = Environment.GetFolderPath(Environment.SpecialFolder.System);
            string psExe = Path.Combine(sysDir, @"WindowsPowerShell\v1.0\powershell.exe");
            if (!File.Exists(psExe)) psExe = "powershell.exe";

            string scriptArgs;
            bool waitExit = false;
            if (string.Equals(mode, "daemon", StringComparison.OrdinalIgnoreCase)) {
                string script = Path.Combine(baseDir, "ITAssetAgent.ps1");
                string cfg = (args != null && args.Length > 1 && !string.IsNullOrWhiteSpace(args[1])) ? args[1] : @"C:\ProgramData\ITAssetAgent\config.json";
                scriptArgs = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + script + "\" -Mode Daemon -ConfigPath \"" + cfg + "\"";
                waitExit = true;
            } else if (string.Equals(mode, "once", StringComparison.OrdinalIgnoreCase)) {
                string script = Path.Combine(baseDir, "ITAssetAgent.ps1");
                string cfg = (args != null && args.Length > 1 && !string.IsNullOrWhiteSpace(args[1])) ? args[1] : @"C:\ProgramData\ITAssetAgent\config.json";
                scriptArgs = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + script + "\" -Mode Once -ConfigPath \"" + cfg + "\"";
                waitExit = true;
            } else {
                string script = Path.Combine(baseDir, "ITAssetAgentTray.ps1");
                scriptArgs = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + script + "\"";
            }

            var psi = new ProcessStartInfo {
                FileName = psExe,
                Arguments = scriptArgs,
                WorkingDirectory = baseDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden
            };
            using (var proc = Process.Start(psi)) {
                if (waitExit && proc != null) {
                    proc.WaitForExit();
                    return proc.ExitCode;
                }
            }
            return 0;
        } catch {
            return 1;
        }
    }
}
"@
            Add-Type -TypeDefinition $csCode -OutputAssembly $launcherExe -OutputType WindowsApplication -ErrorAction Stop | Out-Null
        } catch {
            Write-AgentLog "Khong the bien dich ITAssetAgentLauncher.exe (dung wscript fallback): $($_.Exception.Message)" "WARN"
        }
    }

    $hasExe = Test-Path -LiteralPath $launcherExe
    $wscriptExe = Join-Path ([Environment]::SystemDirectory) "wscript.exe"
    if (-not (Test-Path -LiteralPath $wscriptExe)) { $wscriptExe = "wscript.exe" }

    # 3. Auto-migrate Scheduled Tasks on existing endpoints (fixes blank CMD/PowerShell window on reboot via OTA)
    if ($UpgradeTasks) {
        try {
            $trayTask = Get-ScheduledTask -TaskName "ITAssetManagementAgentTray" -ErrorAction SilentlyContinue
            if ($trayTask) {
                $curExec = [string]($trayTask.Actions | Select-Object -First 1).Execute
                if ($curExec -match "powershell|pwsh" -or ($hasExe -and $curExec -notmatch "ITAssetAgentLauncher\.exe")) {
                    $trayAction = if ($hasExe) {
                        New-ScheduledTaskAction -Execute $launcherExe -Argument "tray" -WorkingDirectory $ScriptDir
                    } else {
                        New-ScheduledTaskAction -Execute $wscriptExe -Argument "//B //Nologo `"$launcherVbs`" tray" -WorkingDirectory $ScriptDir
                    }
                    Set-ScheduledTask -TaskName "ITAssetManagementAgentTray" -Action $trayAction -ErrorAction Stop | Out-Null
                    Write-AgentLog "Da nang cap Scheduled Task ITAssetManagementAgentTray sang che do GUI an (khong hien cua so CMD/PowerShell)."
                }
            }
        } catch {}

        try {
            $daemonTask = Get-ScheduledTask -TaskName "ITAssetManagementAgent" -ErrorAction SilentlyContinue
            if ($daemonTask) {
                $curExec = [string]($daemonTask.Actions | Select-Object -First 1).Execute
                if ($curExec -match "powershell|pwsh" -or ($hasExe -and $curExec -notmatch "ITAssetAgentLauncher\.exe")) {
                    $daemonAction = if ($hasExe) {
                        New-ScheduledTaskAction -Execute $launcherExe -Argument "daemon `"$ConfigPath`"" -WorkingDirectory $ScriptDir
                    } else {
                        New-ScheduledTaskAction -Execute $wscriptExe -Argument "//B //Nologo `"$launcherVbs`" daemon `"$ConfigPath`"" -WorkingDirectory $ScriptDir
                    }
                    Set-ScheduledTask -TaskName "ITAssetManagementAgent" -Action $daemonAction -ErrorAction Stop | Out-Null
                    Write-AgentLog "Da nang cap Scheduled Task ITAssetManagementAgent sang ITAssetAgentLauncher."
                }
            }
        } catch {}
    }

    return @{
        HasExe      = $hasExe
        LauncherExe = $launcherExe
        LauncherVbs = $launcherVbs
        WScriptExe  = $wscriptExe
    }
}

function Invoke-AgentSelfUpdate {
    param(
        $Config,
        $State,
        $UpdateInfo,
        [bool]$RestartDaemon = $true
    )
    if (-not $ScriptSelfPath -or -not (Test-Path -LiteralPath $ScriptSelfPath)) { return $false }
    $baseUrl = $Config.BackendBaseUrl.TrimEnd('/')
    $bundlePath = if ($UpdateInfo -and $UpdateInfo.bundleUrl) { $UpdateInfo.bundleUrl } else { "/api/v1/agent/self-update/bundle" }
    $headers = @{
        "X-Agent-Id"    = $State.agentUid
        "X-Agent-Token" = $State.agentToken
    }

    Write-AgentLog "Phat hien ban cap nhat Agent moi (v$($UpdateInfo.version)) -> bat dau tu dong cap nhat OTA..."
    $bundle = Invoke-ItamApi -Method "GET" -Url "$baseUrl$bundlePath" -Headers $headers
    if (-not $bundle -or -not $bundle.agentPs1Base64 -or -not $bundle.agentSha256) {
        Write-AgentLog "Goi cap nhat OTA khong hop le, bo qua." "WARN"
        return $false
    }

    $newAgentBytes = [Convert]::FromBase64String($bundle.agentPs1Base64)
    $actualSha = Get-BytesSha256 -Bytes $newAgentBytes
    if ($actualSha -ne ($bundle.agentSha256.ToLower())) {
        Write-AgentLog "Loi kiem tra SHA-256 goi cap nhat OTA! Huy bo de dam bao an toan." "ERROR"
        return $false
    }

    # Check if already identical (both agent and tray)
    $trayNeedsUpdate = $false
    $trayBytes = $null
    if ($bundle.trayPs1Base64 -and $bundle.traySha256) {
        $trayBytes = [Convert]::FromBase64String($bundle.trayPs1Base64)
        if ((Get-BytesSha256 -Bytes $trayBytes) -eq ($bundle.traySha256.ToLower())) {
            $trayNeedsUpdate = ($LocalTraySha256 -ne $bundle.traySha256.ToLower())
        } else {
            $trayBytes = $null
        }
    }
    if ($actualSha -eq $LocalScriptSha256 -and -not $trayNeedsUpdate) {
        Write-AgentLog "Agent dang chay ban moi nhat (SHA-256 khop), bo qua ghi de."
        return $false
    }

    # Verify PowerShell syntax before overwriting
    $newText = [System.Text.Encoding]::UTF8.GetString($newAgentBytes)
    $parseErrs = $null
    [System.Management.Automation.Language.Parser]::ParseInput($newText, [ref]$null, [ref]$parseErrs) | Out-Null
    if ($parseErrs -and $parseErrs.Count -gt 0) {
        Write-AgentLog "File Agent moi co loi cu phap PowerShell, huy cap nhat OTA." "ERROR"
        return $false
    }

    # Overwrite ITAssetAgent.ps1 safely with retry
    for ($i = 1; $i -le 5; $i++) {
        try {
            Set-ItemProperty -LiteralPath $ScriptSelfPath -Name IsReadOnly -Value $false -ErrorAction SilentlyContinue
            [IO.File]::WriteAllBytes($ScriptSelfPath, $newAgentBytes)
            break
        } catch {
            if ($i -eq 5) { throw $_ }
            Start-Sleep -Milliseconds 400
        }
    }

    # Optionally update ITAssetAgentTray.ps1 if provided and valid
    if ($trayBytes -and $LocalTrayPath) {
        try {
            $trayText = [System.Text.Encoding]::UTF8.GetString($trayBytes)
            $trayErrs = $null
            [System.Management.Automation.Language.Parser]::ParseInput($trayText, [ref]$null, [ref]$trayErrs) | Out-Null
            if (-not $trayErrs -or $trayErrs.Count -eq 0) {
                Set-ItemProperty -LiteralPath $LocalTrayPath -Name IsReadOnly -Value $false -ErrorAction SilentlyContinue
                [IO.File]::WriteAllBytes($LocalTrayPath, $trayBytes)
            }
        } catch {}
    }

    # Update AgentVersion in config.json
    if ($bundle.version -and (Test-Path -LiteralPath $ConfigPath)) {
        try {
            $cfgObj = Get-Content -LiteralPath $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($cfgObj.PSObject.Properties.Name -contains "AgentVersion") {
                $cfgObj.AgentVersion = $bundle.version
            } else {
                $cfgObj | Add-Member -NotePropertyName "AgentVersion" -NotePropertyValue $bundle.version -Force
            }
            $cfgObj | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $ConfigPath -Encoding UTF8
        } catch {}
    }

    # Ensure silent Win32 GUI launcher & migrate any legacy powershell.exe Scheduled Tasks
    try { Ensure-SilentLauncherAndTasks -UpgradeTasks $true | Out-Null } catch {}

    if ($RestartDaemon) {
        Write-AgentLog "Cap nhat OTA thanh cong len v$($bundle.version)! Dang khoi dong phien ban moi..."
        # Release singleton mutex BEFORE spawning the new daemon so handoff is seamless and never blocked by Task Scheduler IgnoreNew
        Release-DaemonMutex
        $spawnArgs = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$ScriptSelfPath`" -Mode Daemon -ConfigPath `"$ConfigPath`""
        Start-HiddenPowerShell -Arguments $spawnArgs | Out-Null
    } else {
        Write-AgentLog "Cap nhat OTA thanh cong len v$($bundle.version) (Mode=Once)."
    }
    return $true
}

function Send-Heartbeat {
    param($Config, $State, $Inventory)
    $baseUrl = $Config.BackendBaseUrl.TrimEnd('/')
    $headers = @{
        "X-Agent-Id"    = $State.agentUid
        "X-Agent-Token" = $State.agentToken
    }
    $nic = Get-PrimaryNic -Inventory $Inventory
    $usage = Get-CurrentUsage
    $body = [ordered]@{
        ipAddress      = if ($nic) { $nic.ipAddress } else { $null }
        agentVersion   = if ($Config.AgentVersion) { $Config.AgentVersion } else { "1.7.0-ps" }
        scriptSha256   = $LocalScriptSha256
        traySha256     = $LocalTraySha256
        cpuLoadPercent = $usage.cpu
        ramUsedPercent = $usage.ram
    }
    $res = Invoke-ItamApi -Method "POST" -Url "$baseUrl/api/v1/agent/heartbeat" -Headers $headers -Body $body
    $nowStr = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    Save-Status -StateText "ONLINE" -BackendUrl $baseUrl -AgentUid $State.agentUid -LastHeartbeatAt $nowStr -LastError ""
    return $res
}

# ==================== MAIN ====================
try {
    $cfg = Load-Config
    Enable-SelfSignedCertIfAllowed -Allow ([bool]$cfg.AllowSelfSignedCert)
    $baseUrl = $cfg.BackendBaseUrl.TrimEnd('/')

    if ($Mode -eq "Once") {
        Write-AgentLog "Chay dong bo thu cong (Mode=Once)..."
        $inv = Collect-HardwareInventory
        $wasNew = -not (Test-Path $StatePath)
        $state = Ensure-Enrolled -Config $cfg -Inventory $inv
        $hb = $null
        try {
            Send-Snapshot -Config $cfg -State $state -Inventory $inv -Source $(if ($wasNew) { "INITIAL" } else { "MANUAL" }) | Out-Null
            $hb = Send-Heartbeat -Config $cfg -State $state -Inventory $inv
        } catch {
            if ($_.Exception.Message -match "401|Unauthorized" -and $cfg.EnrollmentToken) {
                Write-AgentLog "Token cu khong hop le (401). Dang xoa state.json va dang ky lai (Re-Enroll)..." "WARN"
                Remove-Item -Path $StatePath -Force -ErrorAction SilentlyContinue
                $state = Ensure-Enrolled -Config $cfg -Inventory $inv
                Send-Snapshot -Config $cfg -State $state -Inventory $inv -Source "INITIAL" | Out-Null
                $hb = Send-Heartbeat -Config $cfg -State $state -Inventory $inv
            } else {
                throw
            }
        }
        if ($hb -and $hb.update -and $hb.update.available -eq $true) {
            try {
                Invoke-AgentSelfUpdate -Config $cfg -State $state -UpdateInfo $hb.update -RestartDaemon $false | Out-Null
            } catch {
                Write-AgentLog "Cap nhat OTA trong Mode=Once that bai: $($_.Exception.Message)" "WARN"
            }
        }
        Write-AgentLog "Hoan tat dong bo thu cong."
        exit 0
    }

    # Ensure single active Daemon instance (allows clean handoff during OTA self-update)
    try {
        $script:DaemonMutex = New-Object System.Threading.Mutex($false, "Global\ITAssetManagementAgentDaemon")
        try {
            $script:DaemonMutexOwned = $script:DaemonMutex.WaitOne(12000, $false)
        } catch [System.Threading.AbandonedMutexException] {
            $script:DaemonMutexOwned = $true
        }
        if (-not $script:DaemonMutexOwned) {
            Write-AgentLog "Mot tien trinh ITAssetAgent Daemon khac dang chay -> thoat ban trung lap."
            exit 0
        }
    } catch {}

    try { Ensure-SilentLauncherAndTasks -UpgradeTasks $true | Out-Null } catch {}
    Write-AgentLog "Khoi dong ITAssetAgent Daemon v$(if ($cfg.AgentVersion) { $cfg.AgentVersion } else { '1.7.0-ps' }) (Server=$baseUrl)..."
    $heartbeatSec = if ($cfg.HeartbeatIntervalSec) { [int]$cfg.HeartbeatIntervalSec } else { 120 }
    $snapshotSec = if ($cfg.SnapshotIntervalSec) { [int]$cfg.SnapshotIntervalSec } else { 1800 }
    $lastSnapTime = [datetime]::MinValue
    $isFirstRun = -not (Test-Path $StatePath)

    while ($true) {
        try {
            $cfg = Load-Config
            $baseUrl = $cfg.BackendBaseUrl.TrimEnd('/')
            $needSnap = $isFirstRun -or (((Get-Date) - $lastSnapTime).TotalSeconds -ge $snapshotSec)

            if ($needSnap) {
                $inv = Collect-HardwareInventory
                $state = Ensure-Enrolled -Config $cfg -Inventory $inv
                Send-Snapshot -Config $cfg -State $state -Inventory $inv -Source $(if ($isFirstRun) { "INITIAL" } else { "PERIODIC" }) | Out-Null
                $lastSnapTime = Get-Date
                $isFirstRun = $false

                # Refresh intervals from server config
                try {
                    $srvCfg = Invoke-ItamApi -Method "GET" -Url "$baseUrl/api/v1/agent/config" -Headers @{
                        "X-Agent-Id"    = $state.agentUid
                        "X-Agent-Token" = $state.agentToken
                    }
                    if ($srvCfg.heartbeatIntervalSec -ge 30) { $heartbeatSec = [int]$srvCfg.heartbeatIntervalSec }
                    if ($srvCfg.fullSnapshotIntervalSec -ge 300) { $snapshotSec = [int]$srvCfg.fullSnapshotIntervalSec }
                } catch {}
            } else {
                $state = Load-State
                if (-not $state) {
                    $isFirstRun = $true
                    continue
                }
                $inv = [ordered]@{ networkAdapters = @() }
                $nics = @(Get-CimInstance -ClassName Win32_NetworkAdapterConfiguration -Filter "IPEnabled=TRUE" -ErrorAction SilentlyContinue)
                foreach ($n in $nics) {
                    $ipv4 = @($n.IPAddress | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' }) | Select-Object -First 1
                    $inv.networkAdapters += [ordered]@{ ipAddress = $ipv4; isVirtual = ($n.Description -match "Virtual|Hyper-V|VMware|VPN|Loopback|WSL") }
                }
            }

            $hb = Send-Heartbeat -Config $cfg -State $state -Inventory $inv

            # OTA Auto-Update: if server has a newer ITAssetAgent.ps1 / Tray, self-update and restart cleanly
            if ($hb -and $hb.update -and $hb.update.available -eq $true) {
                try {
                    $updated = Invoke-AgentSelfUpdate -Config $cfg -State $state -UpdateInfo $hb.update -RestartDaemon $true
                    if ($updated) { exit 0 }
                } catch {
                    Write-AgentLog "Cap nhat OTA that bai (se thu lai o chu ky sau): $($_.Exception.Message)" "WARN"
                }
            }

            if ($hb -and $hb.commands) {
                foreach ($cmd in @($hb.commands)) {
                    $cType = if ($cmd.type) { $cmd.type } else { $cmd.commandType }
                    if ($cType -eq "SYNC_INVENTORY" -or $cType -eq "SYNC_SOFTWARE") {
                        Write-AgentLog "Nhan lenh $cType tu may chu..."
                        $freshInv = Collect-HardwareInventory
                        Send-Snapshot -Config $cfg -State $state -Inventory $freshInv -Source "ON_DEMAND" | Out-Null
                        $lastSnapTime = Get-Date
                    } elseif ($cType -eq "RELOAD_CONFIG") {
                        Write-AgentLog "Nhan lenh RELOAD_CONFIG tu may chu..."
                        try {
                            $srvCfg = Invoke-ItamApi -Method "GET" -Url "$baseUrl/api/v1/agent/config" -Headers @{
                                "X-Agent-Id"    = $state.agentUid
                                "X-Agent-Token" = $state.agentToken
                            }
                            if ($srvCfg.heartbeatIntervalSec -ge 30) { $heartbeatSec = [int]$srvCfg.heartbeatIntervalSec }
                            if ($srvCfg.fullSnapshotIntervalSec -ge 300) { $snapshotSec = [int]$srvCfg.fullSnapshotIntervalSec }
                        } catch {}
                    } elseif ($cType -eq "CHECK_UPDATE") {
                        Write-AgentLog "Nhan lenh CHECK_UPDATE tu may chu..."
                        try {
                            $updated = Invoke-AgentSelfUpdate -Config $cfg -State $state -UpdateInfo $hb.update -RestartDaemon $true
                            if ($updated) { exit 0 }
                        } catch {
                            Write-AgentLog "Kiem tra cap nhat OTA that bai: $($_.Exception.Message)" "WARN"
                        }
                    }
                }
            }
        } catch {
            $errText = $_.Exception.Message
            if ($errText -match "401|Unauthorized" -and (Test-Path $StatePath) -and $cfg.EnrollmentToken) {
                Write-AgentLog "Token cu bi tu choi (401). Dang xoa state.json de tu dang ky lai o chu ky ke tiep..." "WARN"
                Remove-Item -Path $StatePath -Force -ErrorAction SilentlyContinue
                $isFirstRun = $true
            }
            Write-AgentLog "Loi dong bo: $errText" "ERROR"
            Save-Status -StateText "ERROR" -BackendUrl $baseUrl -LastError $errText
        }

        Start-Sleep -Seconds ([math]::Max(30, $heartbeatSec))
    }
} catch {
    Write-AgentLog "Loi nghiem trong: $($_.Exception.Message)" "ERROR"
    Save-Status -StateText "ERROR" -BackendUrl "" -LastError $_.Exception.Message
    Release-DaemonMutex
    exit 1
} finally {
    Release-DaemonMutex
}
