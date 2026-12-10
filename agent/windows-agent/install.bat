@echo off
chcp 65001 >nul
setlocal

:: Auto-elevate to Administrator
net session >nul 2>&1
if %errorLevel% neq 0 (
    echo Dang yeu cau quyen Administrator de cai dat IT Asset Agent...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)

echo ============================================================
echo   IT ASSET MANAGEMENT - CAI DAT WINDOWS AGENT
echo ============================================================

set "SRC=%~dp0"
set "INSTALL_DIR=C:\Program Files\ITAssetAgent"
set "DATA_DIR=C:\ProgramData\ITAssetAgent"

echo [0/3] Kiem tra va dung phien ban Agent cu (neu co) de ghi de...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "foreach ($t in @('ITAssetManagementAgent','ITAssetManagementAgentTray')) { try { Stop-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue } catch {}; try { Unregister-ScheduledTask -TaskName $t -Confirm:$false -ErrorAction SilentlyContinue } catch {} };" ^
  "Get-CimInstance Win32_Process -Filter \"Name='ITAssetAgentLauncher.exe' OR Name='wscript.exe' OR Name='powershell.exe' OR Name='pwsh.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'ITAssetAgentLauncher.exe' -or $_.CommandLine -match 'ITAssetAgent(\.ps1|Tray\.ps1|Launcher\.vbs)' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue };" ^
  "Start-Sleep -Milliseconds 800"

if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%"
if not exist "%DATA_DIR%" mkdir "%DATA_DIR%"

copy /Y "%SRC%ITAssetAgent.ps1" "%INSTALL_DIR%\ITAssetAgent.ps1" >nul
copy /Y "%SRC%ITAssetAgentTray.ps1" "%INSTALL_DIR%\ITAssetAgentTray.ps1" >nul
copy /Y "%SRC%uninstall.bat" "%INSTALL_DIR%\uninstall.bat" >nul
if exist "%INSTALL_DIR%\ITAssetAgentLauncher.exe" del /F /Q "%INSTALL_DIR%\ITAssetAgentLauncher.exe" >nul 2>&1
if exist "%INSTALL_DIR%\ITAssetAgentLauncher.vbs" del /F /Q "%INSTALL_DIR%\ITAssetAgentLauncher.vbs" >nul 2>&1
if exist "%SRC%config.json" (
    copy /Y "%SRC%config.json" "%DATA_DIR%\config.json" >nul
)

echo [1/3] Dang dong bo lan dau (Enroll + Snapshot)...
if exist "%DATA_DIR%\state.json" del /F /Q "%DATA_DIR%\state.json"
powershell -NoProfile -ExecutionPolicy Bypass -File "%INSTALL_DIR%\ITAssetAgent.ps1" -Mode Once -ConfigPath "%DATA_DIR%\config.json"

echo [2/3] Bien dich trinh khoi chay an GUI va dang ky dich vu ngam (SYSTEM)...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$installDir = 'C:\Program Files\ITAssetAgent';" ^
  "$cfgPath = 'C:\ProgramData\ITAssetAgent\config.json';" ^
  "$launcherExe = Join-Path $installDir 'ITAssetAgentLauncher.exe';" ^
  "$launcherVbs = Join-Path $installDir 'ITAssetAgentLauncher.vbs';" ^
  "$vbs = @('Dim fso, baseDir, mode, cfg, psExe, cmd, waitExit','Set fso = CreateObject(\"Scripting.FileSystemObject\")','baseDir = fso.GetParentFolderName(WScript.ScriptFullName)','mode = \"tray\"','If WScript.Arguments.Count >= 1 Then mode = LCase(WScript.Arguments(0))','cfg = \"C:\ProgramData\ITAssetAgent\config.json\"','If WScript.Arguments.Count >= 2 Then cfg = WScript.Arguments(1)','psExe = fso.BuildPath(fso.GetSpecialFolder(1), \"WindowsPowerShell\v1.0\powershell.exe\")','If Not fso.FileExists(psExe) Then psExe = \"powershell.exe\"','waitExit = False','If mode = \"daemon\" Then','    cmd = \"\"\"\" & psExe & \"\"\" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File \"\"\" & baseDir & \"\ITAssetAgent.ps1\"\" -Mode Daemon -ConfigPath \"\"\" & cfg & \"\"\"\"','    waitExit = True','ElseIf mode = \"once\" Then','    cmd = \"\"\"\" & psExe & \"\"\" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File \"\"\" & baseDir & \"\ITAssetAgent.ps1\"\" -Mode Once -ConfigPath \"\"\" & cfg & \"\"\"\"','    waitExit = True','Else','    cmd = \"\"\"\" & psExe & \"\"\" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File \"\"\" & baseDir & \"\ITAssetAgentTray.ps1\"\"\"','End If','CreateObject(\"WScript.Shell\").Run cmd, 0, waitExit') -join \"`r`n\";" ^
  "[IO.File]::WriteAllText($launcherVbs, $vbs, [System.Text.Encoding]::ASCII);" ^
  "$cs = 'using System; using System.Diagnostics; using System.IO; public static class ITAssetAgentLauncherProgram { [STAThread] public static int Main(string[] args) { try { string baseDir = AppDomain.CurrentDomain.BaseDirectory; string mode = (args != null && args.Length > 0) ? args[0] : \"tray\"; string sysDir = Environment.GetFolderPath(Environment.SpecialFolder.System); string psExe = Path.Combine(sysDir, @\"WindowsPowerShell\v1.0\powershell.exe\"); if (!File.Exists(psExe)) psExe = \"powershell.exe\"; string scriptArgs; bool waitExit = false; if (string.Equals(mode, \"daemon\", StringComparison.OrdinalIgnoreCase)) { string script = Path.Combine(baseDir, \"ITAssetAgent.ps1\"); string cfg = (args != null && args.Length > 1 && !string.IsNullOrWhiteSpace(args[1])) ? args[1] : @\"C:\ProgramData\ITAssetAgent\config.json\"; scriptArgs = \"-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File \\\"\" + script + \"\\\" -Mode Daemon -ConfigPath \\\"\" + cfg + \"\\\"\"; waitExit = true; } else if (string.Equals(mode, \"once\", StringComparison.OrdinalIgnoreCase)) { string script = Path.Combine(baseDir, \"ITAssetAgent.ps1\"); string cfg = (args != null && args.Length > 1 && !string.IsNullOrWhiteSpace(args[1])) ? args[1] : @\"C:\ProgramData\ITAssetAgent\config.json\"; scriptArgs = \"-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File \\\"\" + script + \"\\\" -Mode Once -ConfigPath \\\"\" + cfg + \"\\\"\"; waitExit = true; } else { string script = Path.Combine(baseDir, \"ITAssetAgentTray.ps1\"); scriptArgs = \"-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File \\\"\" + script + \"\\\"\"; } var psi = new ProcessStartInfo { FileName = psExe, Arguments = scriptArgs, WorkingDirectory = baseDir, UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden }; using (var proc = Process.Start(psi)) { if (waitExit && proc != null) { proc.WaitForExit(); return proc.ExitCode; } } return 0; } catch { return 1; } } }';" ^
  "try { Add-Type -TypeDefinition $cs -OutputAssembly $launcherExe -OutputType WindowsApplication -ErrorAction Stop | Out-Null } catch {};" ^
  "$hasExe = Test-Path -LiteralPath $launcherExe;" ^
  "$wscript = Join-Path ([Environment]::SystemDirectory) 'wscript.exe';" ^
  "$a1 = if ($hasExe) { New-ScheduledTaskAction -Execute $launcherExe -Argument \"daemon `\"$cfgPath`\"\" -WorkingDirectory $installDir } else { New-ScheduledTaskAction -Execute $wscript -Argument \"//B //Nologo `\"$launcherVbs`\" daemon `\"$cfgPath`\"\" -WorkingDirectory $installDir };" ^
  "$t1 = New-ScheduledTaskTrigger -AtStartup;" ^
  "$p1 = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest;" ^
  "$s1 = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances Parallel -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero);" ^
  "Register-ScheduledTask -TaskName 'ITAssetManagementAgent' -Action $a1 -Trigger $t1 -Principal $p1 -Settings $s1 -Force | Out-Null;" ^
  "Start-ScheduledTask -TaskName 'ITAssetManagementAgent';" ^
  "Write-Host '[3/3] Dang ky bieu tuong khay he thong an hoan toan (System Tray)...';" ^
  "$a2 = if ($hasExe) { New-ScheduledTaskAction -Execute $launcherExe -Argument 'tray' -WorkingDirectory $installDir } else { New-ScheduledTaskAction -Execute $wscript -Argument \"//B //Nologo `\"$launcherVbs`\" tray\" -WorkingDirectory $installDir };" ^
  "$t2 = New-ScheduledTaskTrigger -AtLogOn;" ^
  "$p2 = New-ScheduledTaskPrincipal -GroupId 'BUILTIN\Users' -RunLevel Limited;" ^
  "$s2 = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero);" ^
  "Register-ScheduledTask -TaskName 'ITAssetManagementAgentTray' -Action $a2 -Trigger $t2 -Principal $p2 -Settings $s2 -Force | Out-Null;" ^
  "if ($hasExe) { Start-Process -FilePath $launcherExe -ArgumentList 'tray' -WorkingDirectory $installDir } else { Start-Process -FilePath $wscript -ArgumentList \"//B //Nologo `\"$launcherVbs`\" tray\" -WorkingDirectory $installDir }"

echo.
echo ============================================================
echo   CAI DAT THANH CONG!
echo   - Thu muc cai dat : %INSTALL_DIR%
echo   - File cau hinh   : %DATA_DIR%\config.json
echo   - File nhat ky    : %DATA_DIR%\logs\agent.log
echo   - Go cai dat      : %INSTALL_DIR%\uninstall.bat
echo ============================================================
pause
endlocal
