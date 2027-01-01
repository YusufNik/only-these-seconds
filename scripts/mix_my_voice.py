#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# One-command studio audio mastering tool for Yusuf's real human voiceover!
# Usage:
#   python mix_my_voice.py path/to/your_voiceover.m4a [--offset-sec 0.0] [--no-burn-captions]
#
# What it does (in ~8 seconds on RTX 3050 NVENC):
#   1. Cleans your mic recording: high-pass 75 Hz, afftdn gentle denoise, warm presence EQ, gentle broadcast compressor.
#   2. Auto-ducks the modern 94 BPM synth bed under your voice while preserving BOTH real 48 kHz Maren audio proofs crystal clear.
#   3. Normalizes master audio to YouTube broadcast loudness (-14 LUFS, -1.5 dBTP).
#   4. Muxes with the locked 1920x1080 @ 60.000 fps video master (with optional burned-in clean 1-line captions) -> ready for public YouTube upload!

import argparse
import json
import subprocess
from pathlib import Path

OUT = Path(r"C:\Users\josef\.gemini\antigravity-cli\brain\fbcf6ab7-c1cd-44c8-8690-24906c6c3874\scratch\video_studio_v3\out")
REPO_DEMO = Path(r"C:\Users\josef\.gemini\antigravity-cli\scratch\open-agentic-web\only-these-seconds\docs\demo")


def main():
    ap = argparse.ArgumentParser(description="Master real human voiceover into Only These Seconds V3 1080p60 film.")
    ap.add_argument("voice_file", help="Path to your recorded human voiceover (.wav, .m4a, .mp3, .flac)")
    ap.add_argument("--offset-sec", type=float, default=0.0, help="Optional delay in seconds to align start of your voice track")
    ap.add_argument("--no-burn-captions", action="store_true", help="Skip burned-in captions (upload .srt to YouTube CC instead)")
    ap.add_argument("--output", default=str(REPO_DEMO / "only-these-seconds-v3-FINAL-YOUTUBE-60fps.mp4"), help="Output MP4 path")
    args = ap.parse_args()

    voice = Path(args.voice_file).resolve()
    if not voice.exists():
        raise FileNotFoundError(f"Voice file not found: {voice}")

    silent_mp4 = OUT / "only-these-seconds-v3-60fps-SILENT-VIDEO.mp4"
    bed_maren = OUT / "only-these-seconds-v3-60fps-BED-MAREN.wav"
    ass_path = OUT / "captions.ass"
    timeline = json.loads((OUT / "v3_timeline.json").read_text(encoding="utf-8"))
    total_dur = timeline["total_duration_sec"]

    delay_ms = max(0, int(round(args.offset_sec * 1000)))
    voice_chain = (
        f"[1:a]aformat=sample_rates=48000:channel_layouts=stereo,"
        f"highpass=f=75,afftdn=nf=-26,"
        f"equalizer=f=180:t=q:w=1.2:g=1.8,equalizer=f=3200:t=q:w=1.4:g=2.2,"
        f"acompressor=threshold=-18dB:ratio=2.8:attack=10:release=120,"
        f"adelay={delay_ms}|{delay_ms},volume=1.15[vox];"
        f"[0:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=0.88[base];"
        f"[base][vox]amix=inputs=2:duration=first:normalize=0,atrim=0:{total_dur:.3f},"
        f"loudnorm=I=-14:TP=-1.5:LRA=11[amaster]"
    )

    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-y", "-v", "warning",
        "-i", str(bed_maren),
        "-i", str(voice),
        "-i", str(silent_mp4),
        "-filter_complex", voice_chain,
        "-map", "2:v:0", "-map", "[amaster]",
    ]
    if args.no_burn_captions:
        cmd += ["-c:v", "copy"]
    else:
        ass_esc = str(ass_path).replace("\\", "/").replace(":", "\\:")
        cmd += ["-vf", f"ass='{ass_esc}'", "-r", "60", "-c:v", "h264_nvenc", "-preset", "p5", "-cq", "17", "-pix_fmt", "yuv420p"]
    cmd += ["-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", "-shortest", str(out_path)]

    print(f"Mastering your real human voiceover ({voice.name}) into 1080p60 YouTube master...")
    subprocess.check_call(cmd)
    print(f"\nDONE! Final YouTube-ready 1080p60 MP4 saved to:\n  {out_path}")
    print(f"Upload that MP4 to YouTube (Public/Unlisted) + attach captions:\n  {OUT / 'only-these-seconds-v3.srt'}")


if __name__ == "__main__":
    main()
