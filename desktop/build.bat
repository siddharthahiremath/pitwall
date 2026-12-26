@echo off
rem Run from an "x64 Native Tools Command Prompt for VS". Needs Python 3 for the shader list. Writes bin\PITWALL.exe and bin\data.
if "%OUT%"=="" set "OUT=%~dp0bin"
if not exist "%OUT%\data" mkdir "%OUT%\data"
if not exist "%~dp0build" mkdir "%~dp0build"
copy /y "%~dp0CREDITS.txt" "%OUT%\data\" >nul
call "%~dp0scripts\shaders.bat" || exit /b 1
cd /d "%~dp0build"
rc /nologo /fo app.res ..\src\app.rc || exit /b 1
cl /nologo /std:c++17 /EHsc /O2 /GL /MT /DUNICODE /DNOMINMAX /D_SILENCE_EXPERIMENTAL_COROUTINE_DEPRECATION_WARNINGS /W3 /wd4244 /wd4838 ..\src\main.cpp ..\src\net.cpp ..\src\world.cpp ..\src\structures.cpp ..\src\hud.cpp ..\src\audio.cpp app.res /Fe:"%OUT%\PITWALL.exe" /link /LTCG /SUBSYSTEM:WINDOWS || exit /b 1
del /q "%OUT%\PITWALL.exp" "%OUT%\PITWALL.lib" 2>nul
if not exist "%OUT%\data\car.pwm" echo Models and pictures are missing: copy the data folder of the release zip over "%OUT%\data" without replacing files.
exit /b 0
