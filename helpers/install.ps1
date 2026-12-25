# The Install button of Construction Kit. Downloads, checks for viruses and sets up. Skills are only copied, npm runs without scripts. Python packages and Windows installers run their own code.
#   -Action install -Id name -Url https://...   set up (warnings are reported first, -Force continues anyway)
#   -Action remove -Id name                     remove, only what this script created itself
param([Parameter(Mandatory)][ValidateSet('install','remove')][string]$Action,[string]$Id='',[string]$Url='',[string]$Name='',[switch]$Force,[switch]$PlanOnly,
  [string]$Root="$HOME\Construction Kit",[string]$Claude="$HOME\.claude")
$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'
$utf8=New-Object Text.UTF8Encoding $false
[Console]::OutputEncoding=$utf8; [Net.ServicePointManager]::SecurityProtocol='Tls12'
function Send-Json($o){ [Console]::Out.WriteLine((ConvertTo-Json $o -Depth 6 -Compress)); [Console]::Out.Flush() }
function Send-Step($t){ Send-Json @{step=$t} }
function Stop-With($t){ Send-Json @{error=$t}; exit 0 }
function Get-Api($a){ try{ Invoke-RestMethod -Uri $a -UserAgent 'curl' -TimeoutSec 25 }catch{ $null } }
if($Id -cnotmatch '^[a-z0-9][a-z0-9-]{0,72}$'){ Stop-With 'Invalid name.' }
$target=Join-Path $Root "tools\$Id"; $info=Join-Path $target 'installed.json'; $marker='.construction-kit'
function Remove-Target { if(Test-Path -LiteralPath $target){ Remove-Item -LiteralPath $target -Recurse -Force -Confirm:$false -ErrorAction SilentlyContinue } }
function Test-Inside($p,$folder){ [IO.Path]::GetFullPath($p).StartsWith([IO.Path]::GetFullPath($folder).TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase) }
function Invoke-Winget([string[]]$a){ $e=$ErrorActionPreference; $ErrorActionPreference='Continue'; try{ & winget.exe @a --disable-interactivity }finally{ $ErrorActionPreference=$e } }

if($Action -eq 'remove'){
  if(-not (Test-Path -LiteralPath $info)){ Stop-With 'This tool was not set up through Construction Kit.' }
  $i=[IO.File]::ReadAllText($info,$utf8)|ConvertFrom-Json
  foreach($o in @($i.folders)){ $m=Join-Path $o $marker; if($o -and (Test-Inside $o "$Claude\skills") -and (Test-Path -LiteralPath $m) -and [IO.File]::ReadAllText($m).Trim() -eq $Id){ Remove-Item -LiteralPath $o -Recurse -Force -Confirm:$false } }
  foreach($d in @($i.files)){ if($d -and (Test-Inside $d.path "$Claude\agents") -and (Test-Path -LiteralPath $d.path) -and (Get-FileHash -LiteralPath $d.path).Hash -eq $d.hash){ Remove-Item -LiteralPath $d.path -Force -Confirm:$false } }
  if($i.winget){ Send-Step 'Windows is removing the program …'; [void](Invoke-Winget 'uninstall','--id',$i.winget,'--exact','--source','winget','--silent'); if($LASTEXITCODE -ne 0){ Stop-With 'Windows could not remove the program. Use Apps in the Windows settings instead.' } }
  Remove-Target; Send-Json @{ok=$true}; exit 0 }

# --- What is it? Only read details, download nothing yet ---
$uri=$null; if(-not [Uri]::TryCreate($Url,[UriKind]::Absolute,[ref]$uri) -or $uri.Scheme -ne 'https' -or $uri.UserInfo -or $uri.HostNameType -ne 'Dns'){ Stop-With 'This tool has no valid link.' }
if($uri.Host -match '(^|\.)huggingface\.co$'){ Stop-With 'This is an AI model from Hugging Face, not a finished program. Put it on the board and choose “Build it”, then Claude sets it up the right way.' }
Send-Step 'Checking what it is …'
$paths=@(); $g=$null; $b=''; $rp=''; $extra=New-Object Collections.Generic.List[string]
if($uri.Host -match '^(www\.)?github\.com$' -and $uri.AbsolutePath -match '^/([\w.-]+)/([\w.-]+?)(\.git)?(/.*)?$'){
  $b=$Matches[1]; $rp=$Matches[2]; $g=Get-Api "https://api.github.com/repos/$b/$rp"
  if(-not $g){ Stop-With 'GitHub is not answering right now. Please try again in an hour.' }
  $b,$rp=$g.full_name -split '/'; if($g.archived){ $extra.Add('The project is no longer being developed.') }
  $t=Get-Api "https://api.github.com/repos/$b/$rp/git/trees/HEAD?recursive=1"; $paths=@($t.tree|Where-Object type -eq 'blob'|ForEach-Object path) }

$skills=@(); if($paths.Count){
  $all=@($paths|Where-Object{ $_ -cmatch '(^|/)SKILL\.md$' -and $_ -notmatch '(^|/)(node_modules|tests?|evals?|examples?|fixtures?|templates?|docs|\.github)/' })
  $visible=@($all|Where-Object{ $_ -notmatch '(^|/)\.[^/]+/' }); if(-not $visible.Count -and "$rp $($g.description) $($g.topics)" -match '(?i)skill'){ $visible=$all }
  $seen=@{}; foreach($p in $visible|Sort-Object {($_ -split '/').Count},{$_.Length}){ $o=($p -replace '/?SKILL\.md$',''); $n=if($o){ ($o -split '/')[-1] }else{ $rp }; $n=($n.ToLower() -replace '[^a-z0-9_-]','-').Trim('-'); if($n -and -not $seen[$n]){ $seen[$n]=1; $skills+=@{name=$n;path=$o} } } }

function Find-Winget($word,$address){
  if(-not (Get-Command winget.exe -ErrorAction SilentlyContinue)){ return $null }
  $z=@(Invoke-Winget 'search','--query',$word,'--source','winget','--accept-source-agreements')
  $ids=@($z|ForEach-Object{ $_ -split '\s+' }|Where-Object{ $_ -match '^[A-Za-z][\w+-]*(\.[\w+-]+)+$' }|Select-Object -Unique -First 6)
  foreach($i in $ids){ $s=@(Invoke-Winget 'show','--id',$i,'--exact','--source','winget','--accept-source-agreements'); if($LASTEXITCODE -ne 0){ continue }
    if(@($s|Where-Object{ $_ -match "(?i)^\s*[^:]+:\s*https?://(www\.)?$address(?=[/\s.#?]|$)" }).Count){ return $i } }
  $null }

$type=''; $package=$null; $asset=$null
if($skills.Count){ $type='skill' }
else{
  Send-Step 'Searching the Windows package directory …'
  if($g){ $package=Find-Winget $rp ([regex]::Escape("github.com/$b/$rp")) }
  else{ $h=$uri.Host -replace '^www\.',''; if($h -match '(^|\.)(itch\.io|github\.io)$' -and $h -notmatch '^[\w-]+\.github\.io$'){ $package=$null }else{ $word=($Name -replace '[^\w .+-]','').Trim(); if($word.Length -lt 2 -or $word.StartsWith('-')){ $word=($h -split '\.')[-2] }; $package=Find-Winget $word ([regex]::Escape($h)) } }
  if($package){ $type='winget' }
  elseif($g){
    function Find-Asset($r){ @($r.assets|Where-Object{ $_.name -match '(?i)\.(exe|msi)$|(win|x64|x86_64|amd64).*\.zip$' -and $_.name -notmatch '(?i)arm64|aarch64|linux|macos|mac-|darwin|osx|android|symbols|pdb|debug|source|cuda|windows7' })|Sort-Object {if($_.name -match '(?i)\.(msi|exe)$'){0}else{1}},{if($_.name -match '(?i)setup|install'){0}else{1}},{if($_.name -match '(?i)x86_64|x64|win64|amd64'){0}else{1}}|Select-Object -First 1 }
    $asset=Find-Asset (Get-Api "https://api.github.com/repos/$b/$rp/releases/latest")
    if(-not $asset){ $all=Get-Api "https://api.github.com/repos/$b/$rp/releases?per_page=8"; foreach($r in $all){ if($r.draft){ continue }; $asset=Find-Asset $r; if($asset){ break } } }
    if($asset){ $type='file' }elseif($paths -ccontains 'pyproject.toml' -or $paths -ccontains 'setup.py'){ $type='python' }elseif($paths -ccontains 'package.json'){ $type='node' } } }
if(-not $type){ Stop-With 'There is no automatic installation for this. Open the project page, or put it on the board and choose “Build it”.' }
if($PlanOnly){ Send-Json @{plan=$type;winget=$package;asset=$asset.name;skills=@($skills|ForEach-Object name)}; exit 0 }

if(Test-Path -LiteralPath $info){ $i=[IO.File]::ReadAllText($info,$utf8)|ConvertFrom-Json; Send-Json ([ordered]@{ok=$true;type=$i.type;text=$i.text;path=$i.path;folder=$target;commands=@($i.commands);winget=$i.winget;confirm=[bool]$i.confirm;count=@($i.folders).Count}); exit 0 }
if((Get-Item $Root).PSDrive.Free -lt 6GB){ Stop-With 'There is not enough space on the drive. Please free up at least 6 GB.' }
Remove-Target; [void](New-Item -ItemType Directory -Force $target)
$res=[ordered]@{id=$Id;type=$type;url=$Url;path=$target;commands=@();folders=@();files=@();winget=$null;at=[DateTimeOffset]::Now.ToUnixTimeMilliseconds()}; $text=''; $waiting=$false
try{
  if($type -eq 'winget'){
    Send-Step "Windows is installing $package. Windows may ask for your permission."
    $output=@(Invoke-Winget 'install','--id',$package,'--exact','--source','winget','--silent','--accept-package-agreements','--accept-source-agreements')
    if($LASTEXITCODE -notin 0,-1978335189,-1978335135){ throw "Windows could not install it (code $LASTEXITCODE). $(($output|Where-Object{$_ -match '\w{4}'}|Select-Object -Last 1))" }
    $res.winget=$package; $res.path=''; $text='Set up as a Windows program. You will find it in the Start menu. Your music software finds audio plugins after a new scan.'
  }else{
    # The test lab downloads and checks without starting anything
    $tid="inst-$Id"; $lab=Join-Path $Root "test-lab\$tid"; $from=if($asset){ $asset.browser_download_url }else{ "https://github.com/$b/$rp" }; $e=$null
    $earlier=Join-Path $lab 'result.json'; if($Force -and (Test-Path -LiteralPath $earlier) -and (Get-Item -LiteralPath $earlier).LastWriteTime -gt (Get-Date).AddHours(-1)){ $e=[IO.File]::ReadAllText($earlier,$utf8)|ConvertFrom-Json; if($e.url -ne $from){ $e=$null } }
    if(-not $e){ Send-Step 'Downloading and checking for viruses. With slow internet this takes a few minutes …'
      $z=@(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'test-lab.ps1') -Action download -Id $tid -Url $from -Root (Join-Path $Root 'test-lab'))|Where-Object{ "$_".Trim().StartsWith('{') }|Select-Object -Last 1
      if(-not $z){ throw 'The check did not finish.' }; $e=$z|ConvertFrom-Json }
    if($e.error){ throw $e.error }
    if($e.level -eq 'bad'){ Remove-Item -LiteralPath $lab -Recurse -Force -Confirm:$false -ErrorAction SilentlyContinue; throw 'The virus protection found malware. Nothing was installed and the file was deleted.' }
    # Example commands in instructions are not a finding in the program
    $w=@(@($e.warnings)+@($extra)|Where-Object{ $_ -and $_ -notmatch '(?i)^(\S*/)?(readme|changelog|contributing|security|install|faq)[^/\s]*\.md\s|^(\S*/)?docs?/\S+\.md\s' })
    if($w.Count -and -not $Force){ Remove-Target; Send-Json @{ask=$true;type=$type;warnings=$w;notes=@($e.notes)}; exit 0 }
    $file=Get-ChildItem -LiteralPath (Join-Path $lab 'file') -File|Select-Object -First 1; if(-not $file){ throw 'The checked file is missing. Please try again.' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    if($type -eq 'file' -and $file.Extension -ne '.zip'){
      $p=Join-Path $target $file.Name; Copy-Item -LiteralPath $file.FullName $p; Send-Step 'Opening the installer …'
      try{ if($file.Extension -eq '.msi'){ Start-Process msiexec.exe -ArgumentList '/i',"`"$p`"" }else{ Start-Process -FilePath $p } }catch{ throw 'The installer was not started, maybe you declined the Windows prompt.' }
      $waiting=$true; $text='The installer is open. Click through it, then confirm here.'
    }else{
      Send-Step 'Unpacking …'; $src=Join-Path $target 'src'; $tmp=Join-Path $target 't'; [IO.Compression.ZipFile]::ExtractToDirectory($file.FullName,$tmp)
      $k=@(Get-ChildItem -LiteralPath $tmp -Force); if($k.Count -eq 1 -and $k[0].PSIsContainer){ Move-Item -LiteralPath $k[0].FullName $src; Remove-Item -LiteralPath $tmp -Recurse -Force -Confirm:$false }else{ Move-Item -LiteralPath $tmp $src }
      $res.path=$src
      if($type -eq 'file'){ $text='Downloaded and checked. The program is in its own folder. Copy audio plugins from there into your plugin folder.' }
      if($type -eq 'skill'){
        Send-Step 'Setting up the skills for Claude …'; $sd=Join-Path $Claude 'skills'; [void](New-Item -ItemType Directory -Force $sd); $skipped=0
        foreach($s in $skills){ $q=if($s.path){ Join-Path $src ($s.path -replace '/','\') }else{ $src }; $zd=Join-Path $sd $s.name
          if(Test-Path -LiteralPath $zd){ $skipped++; continue }
          [void](New-Item -ItemType Directory -Force $zd); [IO.File]::WriteAllText((Join-Path $zd $marker),$Id); $res.folders+=$zd
          Get-ChildItem -LiteralPath $q -Force|Where-Object{ $_.Name -notin '.git','.github','node_modules' }|Copy-Item -Destination $zd -Recurse -Force; $res.commands+="/$($s.name)" }
        if(-not $res.folders.Count){ throw 'You already have skills with these names. Nothing was overwritten.' }
        if($paths -match '^\.claude-plugin/'){ $ad=Join-Path $Claude 'agents'; foreach($a in $paths|Where-Object{ $_ -match '^agents/[\w.-]+\.md$' -and $_ -notmatch '(?i)readme' }){ [void](New-Item -ItemType Directory -Force $ad); $zf=Join-Path $ad (Split-Path $a -Leaf); if(-not (Test-Path -LiteralPath $zf)){ Copy-Item -LiteralPath (Join-Path $src ($a -replace '/','\')) $zf; $res.files+=@{path=$zf;hash=(Get-FileHash -LiteralPath $zf).Hash} } } }
        $n=$res.folders.Count; $text="$(if($n -eq 1){'One skill'}else{"$n skills"}) set up for Claude. You can use $(if($n -eq 1){'it'}else{'them'}) in new Claude chats in the Code tab.$(if($skipped){" $skipped existed already and were left unchanged."})" }
      if($type -eq 'python'){
        $uv=Join-Path $PSScriptRoot 'uv\uv.exe'; if(-not (Test-Path $uv)){ $uv=(Get-Command uv.exe -ErrorAction SilentlyContinue).Source }; if(-not $uv){ throw 'This needs the free program uv. Get it from docs.astral.sh/uv, restart Construction Kit and try again.' }
        $env:UV_PYTHON_INSTALL_DIR=Join-Path $PSScriptRoot 'python'; $env:UV_CACHE_DIR="$HOME\Construction Kit\cache"; $env:PYTHONUTF8='1'; $env:UV_NO_PROGRESS='1'
        $pp=Join-Path $src 'pyproject.toml'; $pt=if(Test-Path $pp){ [IO.File]::ReadAllText($pp,$utf8) }else{ '' }
        $v='3.11'; if($pt -match '(?m)^\s*requires-python\s*=\s*["'']([^"'']+)["'']'){ $q=$Matches[1]; if($q -match '>=\s*3\.(1[2-9])'){ $v="3.$($Matches[1])" }elseif($q -match '<=?\s*3\.(9|10|11)\b' -and $q -notmatch '<=\s*3\.11'){ $v="3.$([int]$Matches[1]-1)" } }
        Send-Step 'Setting up a separate Python environment. This can take a few minutes …'; $ve=Join-Path $target 'venv'; $ErrorActionPreference='Continue'
        & $uv venv $ve --python $v --quiet; if($LASTEXITCODE -ne 0){ throw "Python $v could not be set up." }
        & $uv pip install --python (Join-Path $ve 'Scripts\python.exe') $src --quiet; $c=$LASTEXITCODE; $ErrorActionPreference='Stop'
        if($c -ne 0){ throw 'The required components could not be installed on Windows. Put the tool on the board and choose “Build it”.' }
        if($pt -match '(?ms)^\[project\.scripts\]\s*(.*?)(^\[|\z)'){ $res.commands=@([regex]::Matches($Matches[1],'(?m)^\s*"?([\w.-]+)"?\s*=')|ForEach-Object{ Join-Path $ve "Scripts\$($_.Groups[1].Value).exe" }|Where-Object{ Test-Path -LiteralPath $_ }) }
        $res.path=$target; $text='Set up with its own Python environment. It has no window of its own, but Claude can now use it when building.' }
      if($type -eq 'node'){
        $nd=Join-Path $PSScriptRoot 'node'; if(-not (Test-Path "$nd\npm.cmd")){ $nd=Split-Path "$((Get-Command npm.cmd -ErrorAction SilentlyContinue).Source)" -ErrorAction SilentlyContinue }; if(-not $nd){ throw 'This needs the free program Node.js. Get it from nodejs.org, restart Construction Kit and try again.' }
        $env:PATH="$nd;$env:PATH"; Send-Step 'Downloading the required components …'; Push-Location $src; $ErrorActionPreference='Continue'
        try{ [void](& "$nd\npm.cmd" install --ignore-scripts --no-audit --no-fund --omit=dev --loglevel=error); $c=$LASTEXITCODE }finally{ Pop-Location; $ErrorActionPreference='Stop' }
        if($c -ne 0){ throw 'The required components could not be installed. Put the tool on the board and choose “Build it”.' }
        try{ $pj=[IO.File]::ReadAllText((Join-Path $src 'package.json'),$utf8)|ConvertFrom-Json; if($pj.bin -is [string]){ $res.commands=@($pj.name) }elseif($pj.bin){ $res.commands=@($pj.bin.PSObject.Properties.Name) } }catch{}
        $text='Downloaded, checked and set up with all components. Claude can now use it when building.' } }
    Remove-Item -LiteralPath $lab -Recurse -Force -Confirm:$false -ErrorAction SilentlyContinue }
  $res.commands=@($res.commands|Select-Object -First 40); $res.text=$text; $res.confirm=$waiting
  [IO.File]::WriteAllText($info,(ConvertTo-Json $res -Depth 5),$utf8)
  Send-Json ([ordered]@{ok=$true;type=$type;text=$text;path=$res.path;folder=$target;commands=$res.commands;winget=$package;confirm=$waiting;count=@($res.folders).Count})
}catch{
  foreach($o in @($res.folders)){ if($o -and (Test-Inside $o "$Claude\skills")){ Remove-Item -LiteralPath $o -Recurse -Force -Confirm:$false -ErrorAction SilentlyContinue } }
  foreach($d in @($res.files)){ if($d -and (Test-Inside $d.path "$Claude\agents")){ Remove-Item -LiteralPath $d.path -Force -Confirm:$false -ErrorAction SilentlyContinue } }
  Remove-Target; $m="$($_.Exception.Message)".Trim(); if($_.Exception.GetBaseException() -is [IO.PathTooLongException] -or $_.Exception.GetBaseException() -is [IO.DirectoryNotFoundException]){ $m='The folders in this project are nested too deeply for Windows. Put it on the board and choose “Build it”.' }; Stop-With $m.Substring(0,[math]::Min(400,$m.Length)) }
