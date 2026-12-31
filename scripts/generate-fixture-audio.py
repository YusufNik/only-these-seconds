# SPDX-License-Identifier: Apache-2.0
"""Generate an original, synthetic 48 kHz mono 16-bit PCM spoken oral-history WAV fixture
with exact sample-aligned sentence boundaries and a master-only RIFF LIST/INFO metadata chunk
(which the browser redactor proves it strips on export).
"""
import asyncio
import json
import os
import struct
import subprocess
import tempfile
import wave
from pathlib import Path

import edge_tts

VOICE = "en-GB-SoniaNeural"
RATE = "-4%"
SAMPLE_RATE = 48000
GAP_MS = 180
GAP_SAMPLES = int(SAMPLE_RATE * GAP_MS / 1000)  # 8640 samples

CUES = [
    {
        "id": "cue-1",
        "code": "s1_flood_ovens",
        "speaker": "Maren (Narrator)",
        "sensitivity": "public",
        "defaultWithdrawn": False,
        "text": "In winter ninety-eight, the Mill Street bakery kept its ovens lit through the flood so neighbors had warm bread.",
    },
    {
        "id": "cue-2",
        "code": "s2_flour_chain",
        "speaker": "Maren (Narrator)",
        "sensitivity": "public",
        "defaultWithdrawn": False,
        "text": "Every morning at six, three students hauled flour sacks up the dry steps.",
    },
    {
        "id": "cue-3",
        "code": "s3_tom_eviction",
        "speaker": "Maren (Narrator)",
        "sensitivity": "sensitive_third_party",
        "defaultWithdrawn": False,
        "privateNote": "Names brother-in-law Tom's private rent debt and parish hardship loan; narrator requests removal before broadcast.",
        "text": "My brother-in-law Tom nearly lost his flat that March and quietly borrowed rent money from the parish fund.",
    },
    {
        "id": "cue-4",
        "code": "s4_bridge_reopen",
        "speaker": "Maren (Narrator)",
        "sensitivity": "public",
        "defaultWithdrawn": False,
        "text": "When the river finally dropped in April, the footbridge reopened with bunting along the rail.",
    },
    {
        "id": "cue-5",
        "code": "s5_sourdough_toast",
        "speaker": "Maren (Narrator)",
        "sensitivity": "public",
        "defaultWithdrawn": False,
        "text": "We baked forty sourdough loaves that Sunday and handed every single one across the counter.",
    },
]


def trim_silence_int16(samples, threshold=260, pad_samples=1440):
    """Trim leading/trailing near-silence while keeping a natural 30 ms breath pad."""
    n = len(samples)
    first = 0
    while first < n and abs(samples[first]) < threshold:
        first += 1
    last = n - 1
    while last > first and abs(samples[last]) < threshold:
        last -= 1
    if first >= last:
        return samples
    start = max(0, first - pad_samples)
    end = min(n, last + pad_samples + 1)
    return samples[start:end]


def build_list_info_chunk(entries):
    """Build a RIFF LIST/INFO chunk that only exists in the private master WAV."""
    sub = bytearray(b"INFO")
    for tag, value in entries.items():
        raw = value.encode("ascii", errors="ignore") + b"\x00"
        if len(raw) % 2 == 1:
            raw += b"\x00"
        sub.extend(tag.encode("ascii"))
        sub.extend(struct.pack("<I", len(raw)))
        sub.extend(raw)
    if len(sub) % 2 == 1:
        sub.append(0)
    return b"LIST" + struct.pack("<I", len(sub)) + bytes(sub)


def write_master_wav(out_path: Path, all_samples, info_entries):
    pcm_bytes = struct.pack(f"<{len(all_samples)}h", *all_samples)
    fmt_chunk = b"fmt " + struct.pack("<IHHIIHH", 16, 1, 1, SAMPLE_RATE, SAMPLE_RATE * 2, 2, 16)
    data_chunk = b"data" + struct.pack("<I", len(pcm_bytes)) + pcm_bytes
    info_chunk = build_list_info_chunk(info_entries)
    riff_body = b"WAVE" + fmt_chunk + info_chunk + data_chunk
    wav_bytes = b"RIFF" + struct.pack("<I", len(riff_body)) + riff_body
    out_path.write_bytes(wav_bytes)


async def synth_all(out_dir: Path):
    out_dir.mkdir(parents=True, exist_ok=True)
    all_samples = []
    manifest_cues = []

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        for idx, cue in enumerate(CUES):
            mp3_file = tmp_path / f"{cue['id']}.mp3"
            wav_file = tmp_path / f"{cue['id']}.wav"
            comm = edge_tts.Communicate(cue["text"], voice=VOICE, rate=RATE)
            await comm.save(str(mp3_file))

            subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-loglevel",
                    "error",
                    "-i",
                    str(mp3_file),
                    "-ac",
                    "1",
                    "-ar",
                    str(SAMPLE_RATE),
                    "-sample_fmt",
                    "s16",
                    "-af",
                    "highpass=f=70,dynaudnorm=p=0.88:s=5",
                    str(wav_file),
                ],
                check=True,
            )

            with wave.open(str(wav_file), "rb") as wf:
                assert wf.getnchannels() == 1
                assert wf.getframerate() == SAMPLE_RATE
                assert wf.getsampwidth() == 2
                raw = wf.readframes(wf.getnframes())
                seg = list(struct.unpack(f"<{len(raw)//2}h", raw))

            seg = trim_silence_int16(seg)
            start_sample = len(all_samples)
            all_samples.extend(seg)
            end_sample = len(all_samples)

            manifest_cues.append(
                {
                    "id": cue["id"],
                    "code": cue["code"],
                    "speaker": cue["speaker"],
                    "sensitivity": cue["sensitivity"],
                    "text": cue["text"],
                    "startSample": start_sample,
                    "endSample": end_sample,
                    "startSec": round(start_sample / SAMPLE_RATE, 3),
                    "endSec": round(end_sample / SAMPLE_RATE, 3),
                    "durationSec": round((end_sample - start_sample) / SAMPLE_RATE, 3),
                    "privateNote": cue.get("privateNote", ""),
                }
            )
            if idx < len(CUES) - 1:
                all_samples.extend([0] * GAP_SAMPLES)

    wav_out = out_dir / "mill-street-interview.wav"
    write_master_wav(
        wav_out,
        all_samples,
        {
            "INAM": "Mill Street 1998 Flood Oral History (Master - Restricted)",
            "IART": "Maren Alver (Archive Ref NR-4412-PRIVATE)",
            "ICMT": "PRIVATE_ARCHIVE_META: Contains sensitive third-party mention in cue-3; strip before external broadcast.",
        },
    )

    manifest = {
        "interviewId": "mill-street-1998-master",
        "title": "Mill Street Bakery — 1998 Flood Oral History (Synthetic Demo Fixture)",
        "voice": VOICE,
        "sampleRate": SAMPLE_RATE,
        "channels": 1,
        "bitsPerSample": 16,
        "totalSamples": len(all_samples),
        "durationSec": round(len(all_samples) / SAMPLE_RATE, 3),
        "wavBytes": wav_out.stat().st_size,
        "cues": manifest_cues,
    }
    manifest_out = out_dir / "fixture-manifest.json"
    manifest_out.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    media_dir = Path(
        r"C:\Users\josef\.gemini\antigravity-cli\scratch\open-agentic-web\only-these-seconds\site-a\media"
    )
    asyncio.run(synth_all(media_dir))
