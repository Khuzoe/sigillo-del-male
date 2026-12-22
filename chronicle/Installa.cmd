@echo off
setlocal
cd /d "%~dp0"
echo Khuzoe Chronicle - installazione per Windows
echo Prima di proseguire chiudi Chronicle anche dall'area di notifica.
where node.exe >nul 2>nul || goto :missing
where npm.cmd >nul 2>nul || goto :missing
node -e "const [m,n]=process.versions.node.split('.').map(Number);process.exit(m>22||(m===22&&n>=14)?0:1)" || goto :missing
call npm.cmd run setup || goto :failure
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File ".\media\setup.ps1" || goto :failure
node semantic\setup.mjs || goto :failure
call npm.cmd run windows || goto :failure
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File ".\windows\test.ps1" || goto :failure
echo Installazione riuscita. Apri Khuzoe Chronicle.exe in questa cartella.
pause
exit /b 0
:missing
echo Installa prima Node.js 22.14 o superiore a 64 bit con npm.
:failure
echo Installazione incompleta. Controlla il messaggio qui sopra.
pause
exit /b 1
