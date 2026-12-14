"""Extract plain text from macOS .textClipping files, .txt/.md files, or macOS Notes.app."""

from __future__ import annotations

import plistlib
import subprocess
from pathlib import Path


def extract_text_from_file(path: Path | str) -> str:
    """Read UTF-8 text from .textClipping (binary plist RTF/plain) or .txt/.md files."""
    p = Path(path)
    suffix = p.suffix.lower()

    if suffix == ".textclipping":
        with p.open("rb") as f:
            data = plistlib.load(f)
        uti = data.get("UTI-Data", {})
        plain = uti.get("public.utf8-plain-text")
        if plain:
            if isinstance(plain, bytes):
                return plain.decode("utf-8", errors="replace")
            if isinstance(plain, str) and plain.strip():
                return plain

        rtf = uti.get("public.rtf")
        if rtf is not None:
            if isinstance(rtf, str):
                rtf = rtf.encode("utf-8")
            txt = subprocess.check_output(
                ["/usr/bin/textutil", "-stdin", "-format", "rtf", "-convert", "txt", "-stdout"],
                input=rtf,
            )
            return txt.decode("utf-8", errors="replace")

        raise ValueError(f"Unsupported .textClipping UTI-Data keys in {p.name}: {list(uti.keys())}")

    return p.read_text(encoding="utf-8", errors="replace")


def pull_apple_note_macos(note_title: str) -> str | None:
    """Fetch plaintext of a note by exact title from macOS Notes.app via osascript."""
    escaped = note_title.replace("\\", "\\\\").replace('"', '\\"')
    script = f'''
tell application "Notes"
    set matchingNotes to (every note whose name is "{escaped}")
    if (count of matchingNotes) > 0 then
        return plaintext of item 1 of matchingNotes
    end if
end tell
return ""
'''
    try:
        res = subprocess.run(
            ["/usr/bin/osascript", "-e", script],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
    except Exception:
        return None
    if res.returncode != 0:
        return None
    out = res.stdout.strip()
    return out if out else None
