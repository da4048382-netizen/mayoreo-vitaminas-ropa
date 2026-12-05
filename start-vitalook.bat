@echo off
title Vitalook - Servidor de Tienda
cd /d "%~dp0"
echo Iniciando Vitalook...
start "" http://localhost:3000
node server.js
pause
