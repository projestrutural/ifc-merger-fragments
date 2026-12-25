@echo off
rem Central de imagens: calcula as imagens pedidas no Tour virtual e no IFC Merger e envia por e-mail. Deixe esta janela aberta (pode minimizar).
title Central de imagens
cd /d "%~dp0"
set "B="
if exist "%~dp0blender.txt" goto procurar
if not "%BLENDER%"=="" if exist "%BLENDER%" set "B=%BLENDER%"
if "%B%"=="" for /d %%D in ("%ProgramFiles%\Blender Foundation\Blender *") do if exist "%%D\blender.exe" set "B=%%D\blender.exe"
if not "%B%"=="" goto achou
:procurar
echo Procurando o Blender neste computador...
for /f "usebackq delims=" %%P in (`powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0achar-blender.ps1"`) do set "B=%%P"
if not "%B%"=="" if exist "%B%" goto achou
echo.
echo O Blender nao foi encontrado. Instale em https://www.blender.org/download e abra este arquivo de novo.
echo Se ele ja esta instalado, abra este arquivo de novo e, na janela que aparece, escolha o blender.exe.
pause
exit /b 1
:achou
echo Blender: %B%
:de_novo
"%B%" --background --factory-startup --python trabalhador.py -- config.json --painel %*
if errorlevel 3 if not errorlevel 4 exit /b 0
if not "%~1"=="" (pause & exit /b)
set CENTRAL_ABERTA=1
echo O programa parou. Tentando de novo em 30 segundos...
timeout /t 30
goto de_novo
