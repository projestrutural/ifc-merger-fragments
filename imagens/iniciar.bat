@echo off
rem Calcula as imagens pedidas no Tour virtual. Deixe esta janela aberta, ou agende no Agendador de Tarefas ao iniciar o Windows.
cd /d "%~dp0"
set "B=%BLENDER%"
if "%B%"=="" for /d %%D in ("%ProgramFiles%\Blender Foundation\Blender *") do set "B=%%D\blender.exe"
if not exist "%B%" (echo Blender nao encontrado. Instale em blender.org ou defina a variavel BLENDER com o caminho do blender.exe. & pause & exit /b 1)
if not exist config.json (echo Copie config.exemplo.json para config.json e preencha. & pause & exit /b 1)
:de_novo
"%B%" --background --factory-startup --python trabalhador.py -- config.json %*
if "%~1"=="" (timeout /t 30 & goto de_novo)
pause
