import base64, json, sys, time, urllib.request
from pathlib import Path

"""WeChat (Weixin) iLink bot QR login without the interactive terminal wizard.

Use when `hermes gateway setup` cannot be driven (no PTY, or the user is in a
GUI chat and must scan from a phone). Publishes each QR as a JS shim
(`qr_data.js`) next to a PNG, so a preview page can hot-reload it via a
<script> tag (fetch() cannot read a sibling file:// path).

Usage:  python weixin_qr_login.py <out_dir> [timeout_seconds]
Writes: <out_dir>/weixin_qr.png, <out_dir>/qr_data.js, and on success
        <out_dir>/weixin_creds.json  (account_id, token, base_url, user_id)

Stdlib only (urllib) on purpose: the adapter's own login path needs aiohttp,
which the plain system python may not have. `qrcode` (+pillow) is required.
The credentials file is a secret — read it, write it into .env, then delete it.
"""

BASE = "https://ilinkai.weixin.qq.com"
HDRS = {"Content-Type": "application/json", "AuthorizationType": "ilink_bot_token",
        "iLink-App-Id": "bot", "iLink-App-ClientVersion": "1"}


def now():
    return time.strftime("%H:%M:%S")


def get(url):
    req = urllib.request.Request(url, headers=HDRS)
    with urllib.request.urlopen(req, timeout=35) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


def publish(out_dir, value, url, seq, status="fresh"):
    try:
        import qrcode
        qr = qrcode.QRCode(box_size=8, border=2)
        qr.add_data(url or value)          # the liteapp URL, not the bare hex token
        qr.make(fit=True)
        png = out_dir / "weixin_qr.png"
        qr.make_image(fill_color="black", back_color="white").save(png)
        payload = {"seq": seq, "status": status, "issued": now(), "url": url,
                   "png": "data:image/png;base64," + base64.b64encode(png.read_bytes()).decode()}
    except Exception as e:
        payload = {"seq": seq, "status": "error", "issued": now(), "png": "", "url": "", "err": str(e)}
    (out_dir / "qr_data.js").write_text("window.QRDATA = " + json.dumps(payload) + ";\n", encoding="utf-8")
    print(f"{now()} PUBLISH seq={seq} status={status} {url}", flush=True)


def main():
    out_dir = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    timeout_seconds = int(sys.argv[2]) if len(sys.argv) > 2 else 7200

    seq = 0
    d = get(f"{BASE}/ilink/bot/get_bot_qrcode?bot_type=3")
    value, url = str(d.get("qrcode") or ""), str(d.get("qrcode_img_content") or "")
    if not value:
        print("FAIL no qrcode", d, flush=True)
        return
    publish(out_dir, value, url, seq)

    issued, base, last = time.monotonic(), BASE, ""
    deadline = time.monotonic() + timeout_seconds
    while time.monotonic() < deadline:
        try:
            r = get(f"{base}/ilink/bot/get_qrcode_status?qrcode={value}")
        except Exception as e:
            print(f"{now()} poll error {e}", flush=True)
            time.sleep(1)
            continue
        st = str(r.get("status") or "wait")
        if st != last:
            print(f"{now()} STATUS {st} (+{int(time.monotonic() - issued)}s)", flush=True)
            last = st
        if st == "scaned_but_redirect" and r.get("redirect_host"):
            base = f"https://{r['redirect_host']}"
        elif st == "expired":
            # iLink codes live ~30s; refresh silently and keep the page current.
            d = get(f"{BASE}/ilink/bot/get_bot_qrcode?bot_type=3")
            value, url = str(d.get("qrcode") or ""), str(d.get("qrcode_img_content") or "")
            seq += 1
            publish(out_dir, value, url, seq)
            issued, last = time.monotonic(), ""
        elif st == "scaned":
            publish(out_dir, value, url, seq, status="scanned")
        elif st == "confirmed":
            creds = {"account_id": str(r.get("ilink_bot_id") or ""),
                     "token": str(r.get("bot_token") or ""),
                     "base_url": str(r.get("baseurl") or BASE),
                     "user_id": str(r.get("ilink_user_id") or "")}
            if not creds["account_id"] or not creds["token"]:
                print("FAIL incomplete creds", flush=True)
                return
            p = out_dir / "weixin_creds.json"
            p.write_text(json.dumps(creds, ensure_ascii=False, indent=2), encoding="utf-8")
            try:
                p.chmod(0o600)
            except Exception:
                pass
            publish(out_dir, value, url, seq, status="confirmed")
            print(f"{now()} CONFIRMED account_id={creds['account_id']}", flush=True)
            return
        time.sleep(1)
    print(f"{now()} TIMEOUT", flush=True)


main()
