"""Local-only pyannote Community-1 turn detection for a single 16 kHz WAV."""

import importlib.util
import json
import os
from pathlib import Path
import sys
import wave


def main():
    if sys.argv[1:] == ["--check"]:
        for module in ["pyannote.audio", "numpy", "torch"]:
            if importlib.util.find_spec(module) is None:
                raise SystemExit(1)
        return

    model, source, output = map(Path, sys.argv[1:])
    if not model.is_absolute() or not (model / "config.yaml").is_file():
        raise ValueError("Seleziona la cartella locale di speaker-diarization-community-1.")

    os.environ.update({
        "HF_HUB_OFFLINE": "1",
        "TRANSFORMERS_OFFLINE": "1",
        "PYANNOTE_METRICS_ENABLED": "0",
        "HF_HUB_DISABLE_TELEMETRY": "1",
    })
    import numpy as np
    import torch
    from pyannote.audio import Pipeline

    pipeline = Pipeline.from_pretrained(str(model))
    if torch.cuda.is_available():
        pipeline.to(torch.device("cuda"))

    # Decode the already-converted WAV directly. No additional codec service,
    # file upload or FFmpeg shared libraries needed by pyannote for input.
    with wave.open(str(source), "rb") as wav:
        if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (16000, 1, 2):
            raise ValueError("Formato WAV inatteso.")
        values = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2")
        samples = torch.from_numpy(values.astype(np.float32)).unsqueeze(0)
        del values
        samples.div_(32768)
    diarized = pipeline({"waveform": samples, "sample_rate": 16000})
    turns = [
        {"start": float(span.start), "end": float(span.end), "speaker": str(label)}
        for span, label in diarized.speaker_diarization
    ]
    output.write_text(json.dumps(turns, allow_nan=False), encoding="utf-8")


if __name__ == "__main__":
    main()
