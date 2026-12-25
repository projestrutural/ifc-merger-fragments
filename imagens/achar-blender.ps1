# Procura o blender.exe neste computador e escreve o caminho. Chamado pelo iniciar.bat quando o Blender nao esta na pasta de sempre.
# Se nao achar, abre uma janela para a pessoa apontar o arquivo; a escolha fica guardada em blender.txt. (Sem acentos: o Windows PowerShell le este arquivo na codificacao antiga.)
param([switch]$SemJanela)
$ErrorActionPreference = 'SilentlyContinue'
$guardado = Join-Path $PSScriptRoot 'blender.txt'
if (Test-Path -LiteralPath $guardado) { $p = (Get-Content -LiteralPath $guardado -Encoding UTF8 | Select-Object -First 1); if ($p) { $p = $p.Trim().Trim('"') }; if ($p -and (Test-Path -LiteralPath $p -PathType Leaf)) { $p; exit 0 } }
$l = New-Object System.Collections.ArrayList
function Mais($p) { if ($p) { $p = ([string]$p).Trim('"'); if ((Split-Path $p -Leaf) -ieq 'blender-launcher.exe') { $p = Join-Path (Split-Path $p) 'blender.exe' }; if ((Split-Path $p -Leaf) -ieq 'blender.exe' -and (Test-Path -LiteralPath $p -PathType Leaf) -and -not $l.Contains($p)) { [void]$l.Add($p) } } }
# 1. o config.json e o caminho do Windows
try { Mais ((Get-Content -LiteralPath (Join-Path $PSScriptRoot 'config.json') -Raw -Encoding UTF8 | ConvertFrom-Json).blender) } catch { }
# 2. pastas comuns, em todos os discos
$raizes = @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:ProgramW6432, $env:LOCALAPPDATA, "$env:LOCALAPPDATA\Programs", $env:USERPROFILE, "$env:USERPROFILE\Desktop", "$env:USERPROFILE\Downloads", "$env:USERPROFILE\Documents", $env:PUBLIC)
foreach ($d in (Get-PSDrive -PSProvider FileSystem)) { if ($d.Free) { $raizes += $d.Root; $raizes += (Join-Path $d.Root 'Program Files'); $raizes += (Join-Path $d.Root 'SteamLibrary\steamapps\common') } }
$raizes += "${env:ProgramFiles(x86)}\Steam\steamapps\common"
foreach ($r in ($raizes | Where-Object { $_ } | Select-Object -Unique)) {
  foreach ($a in (Get-ChildItem -LiteralPath $r -Directory -Filter '*blender*')) {
    Mais (Join-Path $a.FullName 'blender.exe')
    foreach ($b in (Get-ChildItem -LiteralPath $a.FullName -Directory)) { Mais (Join-Path $b.FullName 'blender.exe') }
  }
}
# 3. o programa que abre os arquivos .blend, os programas instalados e a Microsoft Store
foreach ($k in 'Registry::HKEY_CLASSES_ROOT\blendfile\shell\open\command', 'Registry::HKEY_CURRENT_USER\Software\Classes\blendfile\shell\open\command', 'Registry::HKEY_CLASSES_ROOT\Applications\blender.exe\shell\open\command') { $v = (Get-ItemProperty -LiteralPath $k).'(default)'; if ($v -match '^\s*"([^"]+)"') { Mais $matches[1] } elseif ($v -match '^\s*(.+?\.exe)') { Mais $matches[1] } }
foreach ($k in 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*') { foreach ($i in (Get-ItemProperty $k | Where-Object { $_.DisplayName -like '*blender*' -and $_.InstallLocation })) { Mais (Join-Path $i.InstallLocation 'blender.exe') } }
foreach ($i in (Get-Command blender.exe -All)) { Mais $i.Source }
if (Get-Command Get-AppxPackage) { foreach ($i in (Get-AppxPackage *Blender*)) { Mais (Join-Path $i.InstallLocation 'Blender\blender.exe'); Mais (Join-Path $i.InstallLocation 'blender.exe') } }
# a versao mais nova
$escolhido = $l | Sort-Object { $v = (Get-Item -LiteralPath $_).VersionInfo; if ($v -and $v.FileMajorPart) { [version]('{0}.{1}.{2}' -f $v.FileMajorPart, $v.FileMinorPart, $v.FileBuildPart) } elseif ($_ -match '(\d+)\.(\d+)') { [version]('{0}.{1}.0' -f $matches[1], $matches[2]) } else { [version]'0.0.0' } } | Select-Object -Last 1
if (-not $escolhido -and -not $SemJanela) {
  Add-Type -AssemblyName System.Windows.Forms
  $j = New-Object System.Windows.Forms.OpenFileDialog; $j.Title = 'Onde esta o Blender? Escolha o arquivo blender.exe'; $j.Filter = 'Blender (blender.exe;blender-launcher.exe)|blender.exe;blender-launcher.exe'; $j.InitialDirectory = $env:ProgramFiles
  $dono = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }
  if ($j.ShowDialog($dono) -eq 'OK') { Mais $j.FileName; $escolhido = $l | Select-Object -Last 1; if ($escolhido) { Set-Content -LiteralPath $guardado -Value $escolhido -Encoding UTF8 } }
}
if ($escolhido) { $escolhido; exit 0 }
exit 1
