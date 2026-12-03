# klasnote(Windows): Node.js가 없을 때 nodejs.org의 공식 Node.js를 klasnote 전용 폴더에 받는다. install.cmd가 묻고 부른다.
# - 받은 파일은 scripts\node-dist.txt에 고정한 SHA-256과 같을 때만 쓴다.
# - node.exe 하나만 %LOCALAPPDATA%\klasnote-node 에 둔다. 관리자 권한·PATH 설정 변경 없음.
# - 이 파일은 UTF-8(BOM)로 저장해야 Windows PowerShell 5.1에서 한글이 깨지지 않는다.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # 진행 막대를 그리면 5.1에서 받기가 몇 배 느려진다.
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
$code = 1
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('klasnote-node-' + [guid]::NewGuid().ToString('N') + '.zip')
try {
  $arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
  $suffix = switch ($arch) { 'AMD64' { 'win-x64.zip' } 'ARM64' { 'win-arm64.zip' } default { $null } }
  if (-not $suffix) { throw "이 PC($arch)용 Node.js는 자동으로 받을 수 없어요." }
  $pattern = '^([0-9a-f]{64})  (node-v[0-9.]+-' + [regex]::Escape($suffix) + ')$'
  $line = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'node-dist.txt') | Where-Object { $_ -match $pattern } | Select-Object -First 1
  if (-not $line -or -not ($line -match $pattern)) { throw 'Node.js 파일 목록(node-dist.txt)을 읽지 못했어요.' }
  $sha = $Matches[1]; $file = $Matches[2]
  $version = $file.Split('-')[1]
  $folder = $file.Substring(0, $file.Length - 4)
  $dest = Join-Path $env:LOCALAPPDATA 'klasnote-node'
  Write-Host "Node.js $version 받는 중... (nodejs.org, 약 40MB)"
  Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/$version/$file" -OutFile $tmp
  $got = (Get-FileHash -Algorithm SHA256 -LiteralPath $tmp).Hash.ToLowerInvariant()
  if ($got -ne $sha) { throw '받은 파일이 공식 파일과 달라서 설치하지 않았어요.' }
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  $new = Join-Path $dest 'node.exe.new'
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [IO.Compression.ZipFile]::OpenRead($tmp)
  try {
    $entry = $zip.Entries | Where-Object { $_.FullName -eq "$folder/node.exe" } | Select-Object -First 1
    if (-not $entry) { throw '받은 파일에 node.exe가 없어요.' }
    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $new, $true)
  } finally { $zip.Dispose() }
  $exe = Join-Path $dest 'node.exe'
  # 실행 중인 node.exe는 지울 수 없지만 이름은 바꿀 수 있다.
  if (Test-Path -LiteralPath $exe) { Move-Item -LiteralPath $exe -Destination (Join-Path $dest ('node.old-' + [guid]::NewGuid().ToString('N') + '.exe')) -Force }
  Move-Item -LiteralPath $new -Destination $exe
  Set-Content -LiteralPath (Join-Path $dest '.klasnote-node') -Value $version -Encoding Ascii
  $v = & $exe --version
  if ($LASTEXITCODE -ne 0) { throw '받은 Node.js가 실행되지 않아요.' }
  Write-Host "Node.js $v 설치 완료 (klasnote 전용): $exe"
  $code = 0
} catch {
  Write-Host ('Node.js를 자동으로 설치하지 못했어요: ' + $_.Exception.Message)
} finally {
  Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
}
exit $code
