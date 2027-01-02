"""Orchestrate the Blood live probe. Speech/network transport is entirely Blood."""
import json
import os
from pathlib import Path
import subprocess
import tempfile

host = os.environ.get("PHONON_HOST", "127.0.0.1")
voice = os.environ.get("PHONON_VOICE", "default")
ports = json.loads(os.environ.get("PHONON_PORTS", '{"phonon":[8581,10201],"phononIT":[8582,10202],"phononKO":[8583,10203]}'))
samples = json.loads(os.environ.get("PHONON_SAMPLES", '{"en":"Hello! This is Sparlatorium. It is 12:30.","it":"Ciao! Questo è Sparlatorium. Sono le 12:30.","ko":"안녕하세요! 스팔라토리움입니다. 지금은 12시 30분입니다."}'))
native_langs = json.loads(os.environ.get("PHONON_NATIVE_LANGS", '{"phonon":"en","phononIT":"it","phononKO":"ko"}'))
root = Path(tempfile.mkdtemp(prefix="probe-", dir=os.environ.get("PROBE_OUTPUT", "/out")))
results = []
print(f"Outputs: {root}", flush=True)

def execute(label, args, expected=True):
    print(f"\n--- {label} ---", flush=True)
    try:
        p = subprocess.run(args, capture_output=True, text=True, timeout=90)
        log = p.stdout + p.stderr
        ok = p.returncode == 0
    except subprocess.TimeoutExpired as e:
        log = "Timed out after 90 seconds"
        ok = False
    (root / f"{label}.log").write_text(log)
    print(log, end="" if log.endswith("\n") else "\n", flush=True)
    results.append({"test": label, "ok": ok, "baseline": expected})
    return ok

def probe(label, args, expected=True):
    return execute(label, ["sparlatorium-blood-live", *args], expected)

def speech(label, url, text, lang=None, expected=True):
    body = {"model": "tts-1", "input": text, "voice": voice, "response_format": "pcm"}
    if lang is not None:
        body["language"] = lang
    req = root / f"{label}.request.json"
    req.write_text(json.dumps(body, ensure_ascii=False))
    pcm = root / f"{label}.pcm"
    if probe(label, ["post", url, str(req), str(pcm)], expected):
        execute(f"{label}.wav", ["ffmpeg", "-nostdin", "-v", "error", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", str(pcm), str(root / f"{label}.wav")], expected)

for name, (http_port, wy_port) in ports.items():
    base = f"http://{host}:{http_port}"
    url = f"{base}/v1/audio/speech"
    for endpoint, label in [("/health", "health"), ("/v1/models", "models"), ("/v1/audio/voices", "voices")]:
        probe(f"{name}.{label}", ["get", base + endpoint, str(root / f"{name}.{label}.json")])
    native = native_langs.get(name, "en")
    text = samples[native] if native in samples else next(iter(samples.values()))
    speech(f"{name}.default", url, text)
    for lang, sample in samples.items():
        speech(f"{name}.{lang}", url, sample, lang, expected=False)
    speech(f"{name}.mixed", url, " ".join(samples.values()), native, expected=False)
    addr = f"{host}:{wy_port}"
    probe(f"{name}.wy-info", ["wy-info", addr, str(root / f"{name}.wy-info.json")])
    req = root / f"{name}.wy.request.json"
    req.write_text(json.dumps({"text": text, "voice": {"name": voice, "language": native}}, ensure_ascii=False))
    pcm = root / f"{name}.wy.pcm"
    if probe(f"{name}.wy-speech", ["wy-speak", addr, str(req), str(pcm)]):
        fmt = json.loads(Path(str(pcm) + ".json").read_text())
        codec = {1:"u8", 2:"s16le", 3:"s24le", 4:"s32le"}.get(fmt["width"])
        if codec:
            execute(f"{name}.wy.wav", ["ffmpeg", "-nostdin", "-v", "error", "-f", codec, "-ar", str(fmt["rate"]), "-ac", str(fmt["channels"]), "-i", str(pcm), str(root / f"{name}.wy.wav")])
        else:
            results.append({"test": f"{name}.wy.wav", "ok": False, "baseline": True})

(root / "results.json").write_text(json.dumps(results, indent=2))
for r in results:
    print(f"{'PASS' if r['ok'] else 'FAIL'} {r['test']}{' (experimental)' if not r['baseline'] else ''}")
print(f"Outputs: {root}", flush=True)
strict = os.environ.get("PROBE_STRICT") == "1"
raise SystemExit(1 if any(not r["ok"] and (strict or r["baseline"]) for r in results) else 0)
