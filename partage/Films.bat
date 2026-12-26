@echo off
rem Lance Films sur Windows (double-clic).
title Films
chcp 65001 >nul
cd /d "%~dp0app"
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=9)?0:1)" >nul 2>nul
if errorlevel 1 goto nonode
node lancer.mjs
pause
exit /b

:nonode
echo Films a besoin de Node.js (gratuit), version 22.9 ou plus recente.
echo La page de telechargement s'ouvre : installe la version LTS, puis relance Films.
start "" "https://nodejs.org/fr/download"
pause
