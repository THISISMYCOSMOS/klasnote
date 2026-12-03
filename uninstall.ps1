[CmdletBinding(SupportsShouldProcess=$true)]
param()
$ErrorActionPreference='Stop'
$installRoot=[IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'KlasSummarizer'))
$expectedRoot=[IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'KlasSummarizer'))
if ($installRoot -ne $expectedRoot -or -not $installRoot.StartsWith([IO.Path]::GetFullPath($env:LOCALAPPDATA)+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw '삭제 대상 경로가 설치 폴더를 벗어납니다.' }
$marker=Join-Path $installRoot '.klas-summarizer-host'
# 앞선 uninstall이 호스트 폴더만 지우고 전용 Node.js를 못 지웠다면, 다시 실행했을 때 Node.js 정리까지 가야 한다.
$hostGone=-not (Test-Path -LiteralPath $installRoot)
if (-not $hostGone -and (-not (Test-Path -LiteralPath $marker) -or (Get-Content -LiteralPath $marker -Raw).Trim() -ne 'com.klas_summarizer.host')) { throw '호스트 설치 확인 파일이 없습니다. 삭제하지 않습니다.' }
$registryPath='HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.klas_summarizer.host'
$manifestPath=Join-Path $installRoot 'com.klas_summarizer.host.json'
if (Test-Path -LiteralPath $registryPath) {
  if ((Get-Item -LiteralPath $registryPath).GetValue('') -ne $manifestPath) { throw '다른 호스트 등록이므로 삭제하지 않습니다.' }
  if ($PSCmdlet.ShouldProcess($registryPath,'네이티브 호스트 등록 해제')) { Remove-Item -LiteralPath $registryPath }
}
if (-not $hostGone -and $PSCmdlet.ShouldProcess($installRoot,'확인된 KLAS 호스트 폴더 삭제')) { Remove-Item -LiteralPath $installRoot -Recurse -Force }
# install이 받아 둔 klasnote 전용 Node.js(표식 파일이 있을 때만). Chrome이 쓰는 중이면 못 지울 수 있어 안내만 한다.
$nodeRoot=Join-Path $env:LOCALAPPDATA 'klasnote-node'
if (Test-Path -LiteralPath (Join-Path $nodeRoot '.klasnote-node')) {
  if ($PSCmdlet.ShouldProcess($nodeRoot,'klasnote 전용 Node.js 삭제')) {
    # 표식 파일은 맨 나중에 지운다. node.exe가 사용 중이라 실패해도 표식이 남아야 다음 uninstall이 다시 지울 수 있다.
    try {
      Get-ChildItem -LiteralPath $nodeRoot -Force | Where-Object { $_.Name -ne '.klasnote-node' } | Remove-Item -Recurse -Force
      Remove-Item -LiteralPath $nodeRoot -Recurse -Force
    } catch { Write-Output 'klasnote 전용 Node.js 폴더를 지우지 못했어요. Chrome을 모두 닫고 uninstall을 다시 실행하세요.' }
  }
}
Write-Output '브라우저 로컬 강의 데이터는 확장의 로컬 기록에서 별도로 삭제하세요.'
