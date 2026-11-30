# Exports the Noto Sans Thai DOCX fixtures to PDF with LibreOffice in Docker.
# Run from services/ai-engine:
#   powershell -ExecutionPolicy Bypass -File tests/fixtures/_tools/export_with_libreoffice.ps1
$ErrorActionPreference = 'Stop'
$tools = $PSScriptRoot
$docs = (Resolve-Path (Join-Path $tools '..\documents')).Path
docker build -q -t testpilot-fixture-libreoffice -f (Join-Path $tools 'libreoffice.Dockerfile') $tools | Out-Null
docker run --rm -v "${docs}:/work" testpilot-fixture-libreoffice thai_requirements_noto.docx mixed_th_en.docx
Move-Item -Force (Join-Path $docs 'thai_requirements_noto.pdf') (Join-Path $docs 'thai_libreoffice_noto.pdf')
Remove-Item (Join-Path $docs 'thai_requirements_noto.docx')
Write-Output 'Wrote thai_libreoffice_noto.pdf and mixed_th_en.pdf'
