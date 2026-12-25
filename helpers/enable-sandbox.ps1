# Turns on Windows Sandbox (an official Windows feature). Needs administrator rights once and a restart afterwards.
param([switch]$Admin)
if(-not $Admin){ try{ $p=Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File',"`"$PSCommandPath`"",'-Admin'; exit $p.ExitCode }catch{ exit 5 } }
try{ $r=Enable-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM -All -NoRestart -ErrorAction Stop; exit 0 }catch{ Write-Host "That did not work: $($_.Exception.Message)"; Start-Sleep 15; exit 6 }