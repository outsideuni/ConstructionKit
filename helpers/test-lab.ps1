# Test lab of Construction Kit: download (without running), check, open sealed off, delete
param([Parameter(Mandatory)][ValidateSet('status','download','open','remove')][string]$Action,[string]$Id='',[string]$Url='',[switch]$Internet,[string]$Root="$HOME\Construction Kit\test-lab")
$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding $false
[Net.ServicePointManager]::SecurityProtocol='Tls12'
$MAX=800MB
function Send-Json($o){ [Console]::Out.WriteLine((ConvertTo-Json $o -Depth 6 -Compress)) }
function Stop-With($text){ Send-Json @{error=$text}; exit 0 }
function Get-Folder($i){ if($i -cnotmatch '^[a-z0-9][a-z0-9-]{0,79}$'){ Stop-With 'Invalid name.' }; Join-Path $Root $i }
[void](New-Item -ItemType Directory -Force $Root)

function Get-List { $l=@(); foreach($d in Get-ChildItem -LiteralPath $Root -Directory){ $f=Join-Path $d.FullName 'result.json'; if(Test-Path -LiteralPath $f){ try{ $l+=[IO.File]::ReadAllText($f)|ConvertFrom-Json }catch{} } }; ,$l }

if($Action -eq 'status'){
  $c=Get-CimInstance Win32_ComputerSystem; $p=Get-CimInstance Win32_Processor|Select-Object -First 1
  $av=$false; try{ $m=Get-MpComputerStatus; $av=[bool]($m.AntivirusEnabled -and $m.RealTimeProtectionEnabled) }catch{}
  Send-Json @{sandbox=(Test-Path "$env:WINDIR\System32\WindowsSandbox.exe");virtual=[bool]($c.HypervisorPresent -or $p.VirtualizationFirmwareEnabled);antivirus=$av;list=(Get-List)}; exit 0 }

$o=Get-Folder $Id
if($Action -eq 'remove'){ if(Test-Path -LiteralPath $o){ Remove-Item -LiteralPath $o -Recurse -Force -Confirm:$false }; Send-Json @{ok=$true}; exit 0 }

if($Action -eq 'open'){
  if(-not (Test-Path "$env:WINDIR\System32\WindowsSandbox.exe")){ Stop-With 'The test window is not set up yet.' }
  $f=Join-Path $o 'result.json'; if(-not (Test-Path -LiteralPath $f)){ Stop-With 'This file has not been checked yet.' }
  $r=[IO.File]::ReadAllText($f)|ConvertFrom-Json; if($r.level -eq 'bad'){ Stop-With 'Malware was found here. Please delete it instead of opening it.' }
  $network=if($Internet){'Enable'}else{'Disable'}; $path=[Security.SecurityElement]::Escape((Join-Path $o 'file'))
  $w=Join-Path $Root "$Id.wsb"
  [IO.File]::WriteAllText($w,@"
<Configuration>
  <Networking>$network</Networking><VGpu>Disable</VGpu><AudioInput>Disable</AudioInput><VideoInput>Disable</VideoInput>
  <PrinterRedirection>Disable</PrinterRedirection><ClipboardRedirection>Disable</ClipboardRedirection><ProtectedClient>Enable</ProtectedClient>
  <MemoryInMB>8192</MemoryInMB>
  <MappedFolders><MappedFolder><HostFolder>$path</HostFolder><SandboxFolder>C:\Test</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder></MappedFolders>
  <LogonCommand><Command>explorer.exe C:\Test</Command></LogonCommand>
</Configuration>
"@,(New-Object Text.UTF8Encoding $false))
  Start-Process "$env:WINDIR\System32\WindowsSandbox.exe" -ArgumentList "`"$w`""; Send-Json @{ok=$true}; exit 0 }

# --- download ---
$uri=$null; if(-not [Uri]::TryCreate($Url,[UriKind]::Absolute,[ref]$uri) -or $uri.Scheme -ne 'https' -or $uri.UserInfo -or $uri.HostNameType -ne 'Dns' -or $uri.Host -notmatch '\.'){ Stop-With 'Please paste a link that starts with https://.' }
if(Test-Path -LiteralPath $o){ Remove-Item -LiteralPath $o -Recurse -Force -Confirm:$false }
$d=Join-Path $o 'file'; [void](New-Item -ItemType Directory -Force $d)
$notes=New-Object Collections.Generic.List[string]; $warnings=New-Object Collections.Generic.List[string]; $threats=New-Object Collections.Generic.List[string]
$start=(Get-Date).AddSeconds(-5); $source='File'; $name=''; $title=''
function Get-Api($a){ try{ Invoke-RestMethod -Uri $a -UserAgent 'curl' -TimeoutSec 20 }catch{ $null } }
function Save-File($from,$to){
  $code=& curl.exe -sSL --proto '=https' --proto-redir '=https' --retry 4 --retry-delay 3 --connect-timeout 20 --speed-limit 200 --speed-time 90 --max-filesize $MAX -A curl -o $to -w '%{http_code}' $from
  if($LASTEXITCODE -eq 63){ return 'too large' }; if($LASTEXITCODE -eq 23 -or ($LASTEXITCODE -eq 0 -and -not (Test-Path -LiteralPath $to))){ return 'removed' }
  if($LASTEXITCODE -ne 0 -or "$code" -ne '200'){ return 'failed' }; 'ok' }
$ex='\.(exe|scr|msi|msix|dll|com|pif|cpl|hta|vbs|vbe|jse|wsf|lnk|jar|iso|img|reg)$'
$st='ok'
if($uri.Host -eq 'github.com' -and $uri.AbsolutePath -match '^/([\w.-]+)/([\w.-]+?)(\.git)?/?$'){
  $source='GitHub'; $b=$Matches[1]; $rp=$Matches[2]; $title="$b/$rp"; $name="$rp.zip"
  $g=Get-Api "https://api.github.com/repos/$b/$rp"; $n=Get-Api "https://api.github.com/users/$b"
  if($g){ $age=[int]((Get-Date)-[datetime]$g.created_at).TotalDays; $notes.Add("The project is $age days old, $($g.stargazers_count) stars, $($g.forks_count) copies (forks).")
    if($g.stargazers_count -ge 100 -and $g.forks_count -eq 0){ $warnings.Add('Many stars, but nobody has copied it. That is typical of bought stars.') }
    if($n){ $accountAge=[int]((Get-Date)-[datetime]$n.created_at).TotalDays; if($accountAge -lt 60){ $warnings.Add("The account behind it is only $accountAge days old.") } }
    if("$rp $($g.description)" -match '(?i)omnisphere|sylenth|izotope|arturia|steinberg|wavelab|dorico|eastwest|boris ?fx|tracktion|\bcrack|keygen|activator'){ $warnings.Add('It carries the name of well-known paid software. Beware of fake downloads.') } }
  else{ $notes.Add('Details about the project could not be loaded right now.') }
  $st=Save-File "https://codeload.github.com/$b/$rp/zip/HEAD" (Join-Path $d $name)
}elseif($uri.Host -eq 'huggingface.co' -and $uri.AbsolutePath -match '^/([\w.-]+)/([\w.-]+)/?$' -and $Matches[1] -notin 'spaces','datasets','docs','papers'){
  $source='Hugging Face'; $title="$($Matches[1])/$($Matches[2])"; $m=Get-Api "https://huggingface.co/api/models/$title`?blobs=true"
  if(-not $m){ Remove-Item -LiteralPath $o -Recurse -Force -Confirm:$false; Stop-With 'This model was not found.' }
  $s=@($m.siblings); $total=($s|Measure-Object size -Sum).Sum; $notes.Add("Model with $($s.Count) files, $([math]::Round($total/1GB,1)) GB in total. Only the small files are downloaded, not the model itself.")
  $pk=@($s|Where-Object rfilename -match '\.(pkl|pickle|pt|pth|ckpt|bin)$'); if($pk){ $warnings.Add("$($pk.Count) model files in a format that can contain program code. safetensors or GGUF are safer.") }
  if(@($s|Where-Object rfilename -match '\.py$')){ $notes.Add('Comes with its own Python code.') }
  $sum=0; $k=0; foreach($x in $s){ if($x.size -and $x.size -lt 5MB -and $sum+$x.size -lt 50MB -and $k -lt 60 -and $x.rfilename -notmatch '\.(png|jpe?g|gif|webp|mp4|wav|mp3)$'){ $sum+=$x.size; $k++
      $z=Join-Path $d (($x.rfilename -replace '[^\w.-]','_')); $e=Save-File "https://huggingface.co/$title/resolve/main/$(($x.rfilename -split '/'|ForEach-Object{[Uri]::EscapeDataString($_)}) -join '/')" $z; if($e -eq 'removed'){ $st='removed' } } }
}else{
  $name=[Uri]::UnescapeDataString(($uri.Segments|Select-Object -Last 1)).Trim('/') -replace '[^\w. -]','_'; $name=$name.Trim('. '); if(-not $name){ $name='download' }; if($name.Length -gt 100){ $name=$name.Substring($name.Length-100) }
  $title=$name; $notes.Add("Downloaded from $($uri.Host)."); $st=Save-File $Url (Join-Path $d $name)
}
if($st -eq 'too large'){ Remove-Item -LiteralPath $o -Recurse -Force -Confirm:$false; Stop-With 'The file is larger than 800 MB. It is not downloaded here.' }
if($st -eq 'failed'){ Remove-Item -LiteralPath $o -Recurse -Force -Confirm:$false; Stop-With 'The download did not work. Check the link and your internet connection.' }

# A web page instead of a download? Then do not report it as clean
if($source -eq 'File' -and $st -eq 'ok' -and $name -notmatch '\.html?$'){ $k=''; try{ $fs=[IO.File]::OpenRead((Join-Path $d $name)); try{ $bu=New-Object byte[] 600; $z=$fs.Read($bu,0,600); $k=[Text.Encoding]::UTF8.GetString($bu,0,$z) }finally{ $fs.Dispose() } }catch{}
  if($k -match '(?i)^\W*(<!--.*?-->\s*)?<(!doctype html|html)\b'){ Remove-Item -LiteralPath $o -Recurse -Force -Confirm:$false; Stop-With 'This is a web page, not a download. Use the direct link to the file or the link to the GitHub project.' } }
# Virus scan with Microsoft Defender (without running anything)
$scan='missing'; $mp=@(Get-ChildItem "$env:ProgramData\Microsoft\Windows Defender\Platform\*\MpCmdRun.exe" -EA SilentlyContinue|Sort-Object {try{[version]($_.Directory.Name -replace '-.*')}catch{[version]'0.0'}}|Select-Object -Last 1 -Expand FullName)+"$env:ProgramFiles\Windows Defender\MpCmdRun.exe"|Where-Object{$_ -and (Test-Path -LiteralPath $_)}|Select-Object -First 1
$da=@(Get-ChildItem -LiteralPath $d -File)
$hash=''; if($da.Count -eq 1){ try{ $hash=(Get-FileHash -LiteralPath $da[0].FullName -Algorithm SHA256).Hash.ToLower() }catch{} }
if($mp -and $st -ne 'removed'){ $output=& $mp -Scan -ScanType 3 -File $d -DisableRemediation; $rc=$LASTEXITCODE; if($rc -eq 0){ $scan='clean' }elseif($rc -eq 2 -and ($output -join ' ') -notmatch 'hr = 0x'){ $scan='found'; foreach($z in $output){ if($z -match '^\s*Threat\s*:\s*(.+)$'){ $threats.Add($Matches[1].Trim()) } } }else{ $scan='failed' } }
Start-Sleep -Milliseconds 800
$left=@(Get-ChildItem -LiteralPath $d -File)
if($st -eq 'removed' -or $left.Count -lt $da.Count){ $scan='found' }
try{ foreach($x in Get-MpThreatDetection){ if($x.InitialDetectionTime -ge $start -and (($x.Resources -join ' ') -like "*$d*")){ $scan='found'; $tn=(Get-MpThreat -ThreatID $x.ThreatID -EA SilentlyContinue).ThreatName; if($tn){ $threats.Add($tn) } } } }catch{}

# A look into archives and scripts, read only
$programs=New-Object Collections.Generic.List[string]
$patterns=[ordered]@{'(?i)\b(iex|invoke-expression)\b[^\r\n]{0,80}(irm|iwr|downloadstring|invoke-webrequest|invoke-restmethod)|(irm|iwr)\b[^\r\n|]{0,160}\|\s*(iex|invoke-expression)'='downloads code from the internet when it starts and runs it';'(?i)powershell[^\r\n]{0,80}\s-e(nc|ncodedcommand)?\s+[A-Za-z0-9+/=]{40,}'='contains a hidden PowerShell command';'(?i)(Add|Set)-MpPreference[^\r\n]{0,80}(Exclusion|DisableRealtime)'='tries to turn off or bypass the virus protection';'(?i)(Login Data|Local State|wallet\.dat|cookies\.sqlite)[^\r\n]{0,200}(open|copy|read|sqlite)'='may access saved browser data';'(?i)(eval|exec)\s*\(\s*(base64|atob|zlib|marshal|codecs|__import__)'='runs obfuscated code'}
function Test-Text($n,$x){ foreach($k in $patterns.Keys){ if([regex]::IsMatch($x,$k,'None',[TimeSpan]::FromSeconds(2))){ $s="$n $($patterns[$k])."; if($warnings.Count -lt 12 -and -not $warnings.Contains($s)){ $warnings.Add($s) } } }
  if($n -match '(^|/)package\.json$' -and $n -notmatch 'node_modules' -and $x -match '"(preinstall|install|postinstall)"\s*:'){ $s="$n automatically runs a command during installation."; if($notes.Count -lt 12){ $notes.Add($s) } } }
$txt='\.(ps1|psm1|bat|cmd|sh|py|js|mjs|cjs|ts|json|vbs|md)$'
Add-Type -AssemblyName System.IO.Compression.FileSystem
if($scan -ne 'found'){ foreach($f in $left){ try{
  if($f.Extension -eq '.zip'){ $a=[IO.Compression.ZipFile]::OpenRead($f.FullName); try{ $i=0; foreach($e in $a.Entries){ if($e.FullName -match $ex){ $programs.Add($e.FullName) }
      if($e.FullName -match $txt -and $e.Length -lt 512KB -and $i -lt 2500){ $i++; $r=New-Object IO.StreamReader($e.Open()); try{ Test-Text ($e.FullName -replace '^[^/]+/','') $r.ReadToEnd() }finally{ $r.Dispose() } } } }finally{ $a.Dispose() } }
  else{ if($f.Name -match $ex){ $programs.Add($f.Name); $sig=Get-AuthenticodeSignature -LiteralPath $f.FullName; if($sig.Status -eq 'Valid'){ $notes.Add("Validly signed by $(($sig.SignerCertificate.Subject -split ',')[0] -replace '^CN=').") }elseif($f.Name -match '\.(exe|msi|dll)$'){ $warnings.Add('The program has no valid signature from a publisher.') } }
    if($f.Name -match $txt -and $f.Length -lt 2MB){ Test-Text $f.Name ([IO.File]::ReadAllText($f.FullName)) }
    if($f.Extension -in '.rar','.7z'){ $warnings.Add('Packed archive that cannot be inspected from the inside.') } }
}catch{ $warnings.Add("$($f.Name) could not be inspected completely, it may be password-protected.") } } }
if($programs.Count){ $w="Contains $($programs.Count) executable Windows files, for example $(($programs|Select-Object -First 3|ForEach-Object{Split-Path $_ -Leaf}) -join ', ')."; if($source -eq 'GitHub'){ $warnings.Add($w) }else{ $notes.Add($w) } }
if($scan -in 'missing','failed'){ $warnings.Add('The virus scan did not finish.') }
foreach($f in $left){ try{ Set-Content -LiteralPath $f.FullName -Stream Zone.Identifier -Value "[ZoneTransfer]`r`nZoneId=3" }catch{} }
$level=if($scan -eq 'found'){'bad'}elseif($warnings.Count){'warn'}else{'ok'}
if($level -eq 'bad'){ Remove-Item -LiteralPath $d -Recurse -Force -Confirm:$false -EA SilentlyContinue }
$res=[ordered]@{id=$Id;title=$title;url=$Url;source=$source;level=$level;scan=$scan;threats=@($threats|Select-Object -Unique);warnings=@($warnings);notes=@($notes);hash=$hash;mb=[math]::Round((($left|Measure-Object Length -Sum).Sum)/1MB,1);removed=($level -eq 'bad' -and -not (Test-Path -LiteralPath $d));at=[DateTimeOffset]::Now.ToUnixTimeMilliseconds()}
[IO.File]::WriteAllText((Join-Path $o 'result.json'),(ConvertTo-Json $res -Depth 5),(New-Object Text.UTF8Encoding $false)); Send-Json $res