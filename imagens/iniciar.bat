@echo off
rem Central de imagens: calcula as imagens pedidas no Tour virtual e no IFC Merger e envia por e-mail. Deixe esta janela aberta (pode minimizar).
title Central de imagens
cd /d "%~dp0"
set "B=%BLENDER%"
if "%B%"=="" for /d %%D in ("%ProgramFiles%\Blender Foundation\Blender *") do set "B=%%D\blender.exe"
if not exist "%B%" (echo Blender nao encontrado. Instale em blender.org ou defina a variavel BLENDER com o caminho do blender.exe. & pause & exit /b 1)
:de_novo
"%B%" --background --factory-startup --python trabalhador.py -- config.json --painel %*
if errorlevel 3 if not errorlevel 4 exit /b 0
if not "%~1"=="" (pause & exit /b)
set CENTRAL_ABERTA=1
echo O programa parou. Tentando de novo em 30 segundos...
timeout /t 30
goto de_novo
