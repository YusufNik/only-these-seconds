# SPDX-License-Identifier: Apache-2.0
"""Run after node scripts/build-all.mjs --env local. Requires Playwright and Chrome."""
from contextlib import contextmanager
from io import BytesIO
from pathlib import Path
import json
import struct
import subprocess
import time
import urllib.request
import wave

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT.parent / "agentic-web/skills/agentify-website/scripts"
A, B = "http://127.0.0.1:8080/", "http://localhost:8081/"
DRAFT = "ots_vault_draft_v3"
STATE = "async () => (await import('./js/vault-page.js')).VaultApp.page.getState()"


@contextmanager
def servers():
    processes = []
    try:
        for folder, url in [("site-a", A), ("site-b", B)]:
            host, port = url.split("//")[1].rstrip("/").split(":")
            proc = subprocess.Popen(["node", str(SCRIPTS / "serve_site.mjs"), str(ROOT / folder),
                                     "--port", port, "--open-as", host],
                                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            processes.append(proc)
            for _ in range(100):
                assert proc.poll() is None, "Server failed to start"
                try:
                    with urllib.request.urlopen(url + "js/config.js", timeout=1) as response:
                        assert 'env: "local"' in response.read().decode(), "Build --env local first"
                    break
                except OSError:
                    time.sleep(.1)
            else:
                raise RuntimeError("Server unavailable")
        yield
    finally:
        for proc in processes:
            proc.terminate()
            proc.wait()


def page_for(context):
    page = context.new_page()
    page.set_default_timeout(15000)
    page.on("pageerror", lambda error: print("PAGE ERROR", error))
    page.on("console", lambda msg: print(msg.text) if msg.type == "error" else None)
    return page


def layout(page, name):
    for width in [390, 1440]:
        page.set_viewport_size({"width": width, "height": 900})
        page.wait_for_timeout(150)
        overflow = page.evaluate("document.documentElement.scrollWidth - innerWidth")
        assert overflow == 0, (name, width, overflow)
    print("PASS", name, "overflow 0 px at 390 and 1440")


def ready(page):
    expect(page.locator("#hero-pull-btn")).to_be_enabled(timeout=20000)
    expect(page.locator("#cuts-grid audio")).to_have_count(2)


def repair(page):
    page.locator("#hero-pull-btn").click()
    expect(page.locator("#feature-time")).to_have_text("26.7 s → 20.8 s")
    expect(page.locator("#trailer-time")).to_have_text("10.8 s → 4.9 s ⚠ TOO SHORT")
    page.locator("#repair-options-grid button").first.click()
    expect(page.locator("#trailer-time")).to_have_text("10.8 s → 11.04 s")
    check_repair(page)


def check_repair(page):
    state = page.evaluate(STATE)
    assert state["selectedRepairId"] == "insert_opening"
    assert set(state["cues"][2]["withdrawnPurposes"]) == {"radio_documentary", "promo_teaser"}
    assert [round(c["outputDurationSec"], 2) for c in state["cuts"]] == [20.78, 11.04]
    assert all(c["survivingForbiddenSamples"] == 0 for c in state["cuts"])
    assert not any(x in json.dumps(state) for x in ["Tom", "parish fund", "rent money", "NR-4412"])


def deliver(page):
    page.locator("#open-studio-handoff-btn").click()
    with page.expect_popup() as opened:
        page.locator("dialog[open] .btn").click()
    popup = opened.value
    expect(popup.locator("#handoff-confirm-btn")).to_be_visible(timeout=20000)
    assert popup.url == B + "handoff.html"
    return popup


def reconcile(page):
    with page.expect_popup() as opened:
        page.locator("#reconcile-studio-btn").click()
    popup = opened.value
    expect(popup.locator("#handoff-status")).to_be_visible()
    return popup


def rollback(browser, abort=False):
    context = browser.new_context(reduced_motion="reduce")
    context.add_init_script("""
      if (location.pathname.endsWith('/handoff.html')) {
        addEventListener('message', e => {
          if (e.data?.type === 'caller_init') {
            const { intentId, idempotencyKey } = e.data.envelope;
            window.ids = { intentId, idempotencyKey };
          }
        });
        const original = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function(value, key) {
          if (this.name === 'records' && value.attachment?.cuts?.length) {
            window.attempted = true;
            if (window.abortAfterPut) {
              const request = original.call(this, value, key);
              this.transaction.abort();
              return request;
            }
            throw new DOMException('Test storage full', 'QuotaExceededError');
          }
          return original.call(this, value, key);
        };
      }
    """)
    page = page_for(context)
    page.goto(A)
    ready(page)
    repair(page)
    popup = deliver(page)
    popup.evaluate("value => window.abortAfterPut = value", abort)
    popup.locator("#inject-drop-reply").check()
    popup.locator("#handoff-confirm-btn").click()
    expect(popup.locator("#handoff-status")).to_contain_text("couldn’t confirm" if abort else "rolled back")
    assert popup.evaluate("window.attempted")
    result = popup.evaluate("""async () => {
      const {createOwnerLedger} = await import('./witness/owner-adapter.mjs');
      const ledger = createOwnerLedger('harborlight-studio-v1');
      const {mutationCount, records, versions} = await ledger.getStats();
      const {found} = await ledger.lookup(window.ids);
      return {mutationCount, versions, rows: records.length, found};
    }""")
    assert result == dict(mutationCount=0, versions={}, rows=0, found=False), result
    popup.close()
    popup = reconcile(page)
    expect(popup.locator("#handoff-title")).to_have_text("No matching edition found")
    expect(page.locator("#open-studio-handoff-btn")).to_be_disabled()
    print("PASS P0-1", "explicit abort" if abort else "QuotaExceededError", result)
    context.close()


def recording():
    data = BytesIO()
    with wave.open(data, "wb") as output:
        output.setparams((2, 2, 24000, 0, "NONE", ""))
        # One second per segment. The third carries a distinct positive marker.
        for i in [1000, 2000, 27000, 4000, 5000]:
            output.writeframes(struct.pack("<hh", i, i - 500) * 24000)
    return {"name": "five-segments.wav", "mimeType": "audio/wav", "buffer": data.getvalue()}


def download(link):
    with link.page.expect_download() as event:
        link.click()
    return event.value.path().read_bytes()


def byo(page):
    before = page.evaluate("key => localStorage.getItem(key)", DRAFT)
    requests = []
    page.on("request", lambda req: requests.append(req.url) if req.url.startswith("http") else None)
    page.locator("#byo-audio-input").set_input_files(recording())
    expect(page.locator("#byo-return-btn")).to_be_visible()
    expect(page.locator("#cue-list .cue-row")).to_have_count(5)
    expect(page.locator("#handoff-section")).to_be_hidden()
    expect(page.locator("#cuts-grid h3")).to_have_text(["Full Release Cut", "Highlight Promo Cut"])
    page.locator('[data-toggle-cue="segment-3"]').click()
    expect(page.locator("#aggregate-excised-pill")).to_contain_text("2.00 s removed")
    layout(page, "Personal recording")
    for i, seconds in enumerate([4, 1]):
        card = page.locator("#cuts-grid article").nth(i)
        wav = download(card.locator("a[download$='.wav']"))
        with wave.open(BytesIO(wav)) as audio:
            assert (audio.getframerate(), audio.getnchannels(), audio.getsampwidth()) == (48000, 1, 2)
            assert audio.getnframes() == seconds * 48000
            pcm = audio.readframes(audio.getnframes())
            assert max(v[0] for v in struct.iter_unpack("<h", pcm)) < 10000
        vtt = download(card.locator("a[download$='.vtt']")).decode()
        assert vtt.startswith("WEBVTT") and "Segment 3" not in vtt and "Segment 5" in vtt
        assert f"--> 00:00:0{seconds}.000" in vtt
    captions = b"1\r\n00:00:00,000 --> 00:00:01,000\r\nOpening\r\n\r\n2\r\n00:00:02,000 --> 00:00:03,000\r\nPRIVATE CAPTION\r\n\r\n3\r\n00:00:04,000 --> 00:00:05,000\r\nClosing\r\n"
    page.locator("#byo-vtt-input").set_input_files({"name": "local.srt", "mimeType": "text/plain", "buffer": captions})
    expect(page.locator("#cue-list")).to_contain_text("PRIVATE CAPTION")
    expect(page.locator("#cuts-grid .vtt-box").first).to_contain_text("Opening")
    assert "PRIVATE CAPTION" not in page.locator("#cuts-grid").text_content()
    assert "PRIVATE CAPTION" not in json.dumps(page.evaluate(STATE))
    assert not page.evaluate("async () => (await import('./js/vault-page.js')).VaultApp.page.checkReleasePackage().ok")
    page.locator("#reset-vault-btn").click()
    expect(page.locator("#aggregate-excised-pill")).to_contain_text("0.00 s removed")
    canvas = page.locator("#master-waveform")
    canvas.scroll_into_view_if_needed()
    box = canvas.bounding_box()
    y = box["y"] + box["height"] / 2
    page.mouse.move(box["x"] + box["width"] * .55, y)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] * .45, y, steps=4)
    page.mouse.up()
    page.locator("#byo-mark-btn").click()
    expect(page.locator("#cue-list .withdrawn")).to_have_count(1)
    expect(page.locator("#cuts-grid .vtt-box")).to_have_count(2)
    assert "PRIVATE CAPTION" not in page.locator("#cuts-grid").text_content()
    for card in page.locator("#cuts-grid article").all():
        assert "0.50 s / 0" in card.text_content(), card.text_content()
    assert page.evaluate("key => localStorage.getItem(key)", DRAFT) == before
    assert not requests, requests
    page.locator("#byo-return-btn").click()
    check_repair(page)
    print("PASS BYO stereo 24→48 kHz mono PCM16, both WAV/VTT downloads, SRT, drag, no HTTP requests")


def recovery(browser):
    context = browser.new_context(reduced_motion="reduce")
    page = page_for(context)
    held = []
    page.route("**/runtime/index.js", lambda route: held.append(route), times=1)
    page.goto(A, wait_until="commit")
    page.locator("#step-fetch-peer-btn").click()
    page.locator("dialog[open] .btn").click()
    assert held and page.evaluate("window.__otsCustomsReady instanceof Promise")
    held[0].continue_()
    expect(page.locator("#peer-source-pill")).to_contain_text("Live studio list", timeout=30000)
    print("PASS P0-5 Step 1 approved before runtime load, guarded live bridge completed")
    ready(page)
    layout(page, "Vault")
    assert "Tom" in page.locator("#cue-list").text_content()
    assert not any(s in json.dumps(page.evaluate(STATE)) for s in ["Tom", "parish fund", "rent money", "NR-4412"])
    print("PASS P0-3 full local text, masked tool state")
    page.locator("#hear-cue3-btn").click()
    expect(page.locator(".timelines")).to_have_class("timelines playing")
    page.locator("#hear-cue3-btn").click()
    repair(page)
    popup = deliver(page)
    popup.locator("#inject-drop-reply").check()
    popup.locator("#handoff-confirm-btn").click()
    expect(popup.locator("#handoff-status")).to_contain_text("Saved once")
    expect(page.locator("#reconcile-studio-btn")).to_be_visible()
    popup.close()
    page.reload()
    ready(page)
    expect(page.locator("#open-studio-handoff-btn")).to_be_disabled()
    check_repair(page)
    state = page.evaluate(STATE)
    assert state["peerCutSource"] == "live_origin_b" and state["studioRevision"] == 4
    popup = reconcile(page)
    expect(popup.locator("#handoff-title")).to_have_text("Already saved")
    expect(page.locator("#handoff-summary-line")).to_contain_text("Signed receipt verified")
    check_repair(page)
    popup.close()
    print("PASS P0-2 lost reply, F5, signed reconcile, rev 4, documentary 20.78 s, trailer 11.04 s")
    studio = page_for(context)
    studio.goto(B)
    expect(studio.locator("#metric-mutations")).to_have_text("1")
    expect(studio.locator("#metric-editions")).to_have_text("1")
    expect(studio.locator("#metric-duplicates")).to_have_text("0")
    studio.wait_for_function("""() => {
      const audio = [...document.querySelectorAll('#accepted-editions-list audio')];
      return audio.length === 2 && audio.every(a => a.readyState >= 1 && a.duration > 0 && !a.error);
    }""")
    assert await_durations(studio) == [20.78, 11.04]
    layout(studio, "Studio ledger")
    print("PASS P0-1 dropped reply, 1 edition, 2 playable files, 0 receipts without audio")
    studio.evaluate("""async () => {
      const {StudioApp} = await import('./js/studio-page.js');
      const p = StudioApp.page, [row] = p.acceptedSnapshot.records;
      await p.renderAcceptedLedger({mutationCount: 2, records: [row, {...row, attachment: null}]});
    }""")
    expect(studio.locator("#metric-duplicates")).to_have_text("1")
    expect(studio.locator("#accepted-editions-list .pill-vermilion")).to_contain_text("Missing")
    print("PASS P0-4 duplicate in 2 rows/2 mutations and missing audio visibly flagged")
    byo(page)
    page.locator("#reset-vault-btn").click()
    expect(page.locator("#feature-time")).to_have_text("26.7 s")
    assert page.evaluate("key => localStorage.getItem(key)", DRAFT) is None
    page.evaluate("""key => localStorage.setItem(key, JSON.stringify({
      sourceFingerprint: 'different recording', withdrawals: [['cue-3',['radio_documentary']]],
      selectedRepairId: 'insert_bridge', peerSource: 'live_origin_b', peerRevision: 4
    }))""", DRAFT)
    page.reload()
    ready(page)
    expect(page.locator("#draft-warning")).to_contain_text("different recording")
    assert page.evaluate(STATE)["selectedRepairId"] == "none"
    print("PASS P0-2 reset clears the draft and a different fingerprint is rejected")
    context.close()


def await_durations(studio):
    return studio.locator("#accepted-editions-list audio").evaluate_all("els => els.map(a => +a.duration.toFixed(2))")


if __name__ == "__main__":
    with servers(), sync_playwright() as p:
        chrome = p.chromium.launch(channel="chrome")
        recovery(chrome)
        rollback(chrome)
        rollback(chrome, abort=True)
        chrome.close()
        print("ALL RECOVERY CHECKS PASSED")
