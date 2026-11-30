# Document fixtures

`documents/` holds the files used by `tests/test_extract.py`. The tests discover them
automatically, so adding a file adds a test.

## Adding a real sample document

1. Copy the file into `documents/`, e.g. `documents/acme_login_spec.pdf`
   (`.pdf`, `.docx` or `.txt`). Remove personal or confidential data first.
2. Add `documents/acme_login_spec.pdf.expected.txt`: the text a person reads in the
   document, UTF-8, one paragraph per line. Line breaks and spaces are not compared,
   every other character is (after NFC).
3. Optional: add `documents/acme_login_spec.pdf.expected-items.txt` with the expected
   requirement items, one per line, to also check the splitter.
4. Run `uv run pytest tests/test_extract.py`.

## Generated fixtures

| File                                  | Produced by                                                                  | Why                                                                                 |
| ------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `thai_requirements.docx`              | `_tools/make_fixtures.py` (python-docx, TH Sarabun New)                      | Thai DOCX                                                                           |
| `thai_word_sarabun.pdf`               | `_tools/export_with_word.ps1` (Microsoft Word, TH Sarabun New)               | Word export, the most common source; 2 pages; wrapped lines                         |
| `thai_libreoffice_noto.pdf`           | `_tools/export_with_libreoffice.ps1` (LibreOffice in Docker, Noto Sans Thai) | Shaped Thai glyphs mapped only through /ActualText, which breaks most PDF libraries |
| `mixed_th_en.docx`, `mixed_th_en.pdf` | make_fixtures + LibreOffice                                                  | Thai and English mixed, requirement IDs                                             |
| `thai_tis620.txt`                     | make_fixtures                                                                | Legacy TIS-620 / Windows-874 encoding, CRLF                                         |

Regenerate (Windows, Word and the TH Sarabun New font installed, Docker running):

```powershell
uv run python tests/fixtures/_tools/make_fixtures.py
powershell -ExecutionPolicy Bypass -File tests/fixtures/_tools/export_with_word.ps1
powershell -ExecutionPolicy Bypass -File tests/fixtures/_tools/export_with_libreoffice.ps1
```

Fonts are not stored in the repository; the PDFs embed the subsets they use.
