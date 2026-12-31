#!/usr/bin/env python3
"""Create synthetic browser fixtures outside the repository; no musical content."""
from pathlib import Path
import tempfile
import wave
import shutil

root = Path(tempfile.mkdtemp(prefix="piamp-browser-")) / "Music"
for name in ("Albums", "Singles", "Other"):
    (root / name).mkdir(parents=True)
first = root / "Singles/0001 - Test silence.wav"
with wave.open(str(first), "wb") as audio:
    audio.setnchannels(1)
    audio.setsampwidth(2)
    audio.setframerate(22050)
    audio.writeframes(bytes(22050 * 2 * 30))
for i in range(2, 2002):
    (root / "Singles" / f"{i:04} - Fixture song.wav").touch()
for i in range(300):
    album = root / "Albums" / f"Artist {i} - Album {i}"
    album.mkdir()
    shutil.copyfile(Path(__file__).resolve().parents[1] / "web/icon-192.png", album / "folder.png")
for i in range(1, 4):
    (root / "Albums/Artist 0 - Album 0" / f"Artist 0 - Album 0 - {i:02} - Test {i}.wav").write_bytes(first.read_bytes())
(root / "Singles/._hidden.mp3").touch()
(root / "Other/private.mp3").touch()
print(root)
