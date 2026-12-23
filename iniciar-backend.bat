@echo off
chcp 65001 >nul
title Cuenta tu historia - backend
cd /d "%~dp0backend"

where node >nul 2>nul
if errorlevel 1 (
  echo No encontre Node.js. Instalalo desde https://nodejs.org ^(version LTS^) y vuelve a abrir este archivo.
  pause
  exit /b 1
)

node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)"
if errorlevel 1 (
  echo Tu version de Node.js es antigua. Se necesita la 22.13 o superior: https://nodejs.org
  pause
  exit /b 1
)

if not exist node_modules (
  echo Instalando dependencias, solo la primera vez...
  call npm ci --omit=dev
  if errorlevel 1 (
    echo No se pudieron instalar las dependencias. Revisa tu conexion a internet.
    pause
    exit /b 1
  )
)

node scripts/preparar-env.js
node --env-file-if-exists=.env scripts/crear-admin.js --inicial
echo Para detener el servidor: Ctrl + C
call npm start
pause
