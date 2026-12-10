"""Transcribe a resolved CTranslate2 model using its local tokenizer."""
import json
import sys
from pathlib import Path
from faster_whisper import WhisperModel

root, audio, language = sys.argv[1:]
if not Path(root).is_absolute() or not Path(audio).is_file():
    raise ValueError("Local model and audio paths are required")
for component in ("model.bin", "config.json", "tokenizer.json", "vocabulary.txt"):
    if not (Path(root) / component).is_file():
        raise FileNotFoundError(component)
model = WhisperModel(root, device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)
segments, info = model.transcribe(audio, language=language or None, beam_size=1, vad_filter=True)
rows = [{"start": s.start, "end": s.end, "text": s.text.strip()} for s in segments]
print(json.dumps({"text": " ".join(s["text"] for s in rows), "segments": rows,
                  "duration": info.duration, "language": info.language}))
