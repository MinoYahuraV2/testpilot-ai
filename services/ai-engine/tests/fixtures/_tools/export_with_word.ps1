# Exports thai_requirements.docx to thai_word_sarabun.pdf with Microsoft Word (Windows only).
# Requires Word and the "TH Sarabun New" font installed. Run from services/ai-engine:
#   powershell -ExecutionPolicy Bypass -File tests/fixtures/_tools/export_with_word.ps1
$ErrorActionPreference = 'Stop'
$docs = Resolve-Path (Join-Path $PSScriptRoot '..\documents')
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
try {
    $doc = $word.Documents.Open((Join-Path $docs 'thai_requirements.docx'), $false, $true)
    # 17 = wdFormatPDF
    $doc.SaveAs([ref](Join-Path $docs 'thai_word_sarabun.pdf'), [ref]17)
    $doc.Close([ref]0)
    Write-Output 'Wrote thai_word_sarabun.pdf'
}
finally {
    $word.Quit()
    [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($word)
}
