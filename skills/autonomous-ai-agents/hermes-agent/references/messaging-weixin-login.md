# Weixin (personal WeChat) login without the terminal wizard

How to connect a personal WeChat account to Hermes when the user is in a GUI
chat and the interactive `hermes gateway setup` wizard is not an option.

## What the platform actually is

- Gateway platform `weixin`, shipped as the official `weixin` plugin (catalog,
  `default: true`). It is installed on every Hermes home but **`disabled`** until
  credentials exist — check with `hermes plugins list | grep weixin`.
- Transport is Tencent's **iLink Bot API** (`https://ilinkai.weixin.qq.com`),
  long-polling `ilink/bot/getupdates`. No public IP, no webhook, no tunnel needed.
- Login connects an **iLink bot identity** (`...@im.bot`), not the user's own
  account. Say this out loud before they scan: in WeChat other people see a bot,
  and ordinary groups generally cannot invite it — **DMs are the only reliable
  channel**.
- Credentials: `WEIXIN_ACCOUNT_ID` + `WEIXIN_TOKEN` (both required), optional
  `WEIXIN_BASE_URL`, `WEIXIN_CDN_BASE_URL`. Saved to the profile's `.env`.
- Access policy: `WEIXIN_DM_POLICY` = `pairing` (default) / `open` /
  `allowlist` / `disabled`; `WEIXIN_GROUP_POLICY` default `disabled`. Recommend
  `allowlist` with only the user's own id — never `open` for a personal bot.

## Procedure

1. **Confirm the plugin exists and is disabled** rather than assuming it is
   missing: `hermes plugins list | grep -i weixin`.
2. **Run the QR poller** as a background process, pointed at a scratch dir:
   `python <skill>/scripts/weixin_qr_login.py <out_dir> 7200`
   It fetches a code, writes `weixin_qr.png` + `qr_data.js`, polls status, and on
   success writes `weixin_creds.json`.
3. **Open the preview page**, not a chat image: copy
   `<skill>/templates/qr_live_page.html` into the same dir and
   `desktop_preview(action="open", url="<dir>/qr_live_page.html")`. It reloads
   `qr_data.js` every 1.5s, so the code on screen is always live.
4. **Read the credentials** from `weixin_creds.json` and write them into the
   profile `.env` with `hermes config set` (see the next section), then **delete
   the creds file** — it holds the live bot token in plaintext.
5. Enable the plugin: `hermes plugins enable weixin`. The gateway reconciles
   itself; only restart it if `hermes status` still shows no platform.
6. **Verify by reading back**, not by the tool call succeeding: `hermes gateway
   status`, the plugin's connected flag, and a real inbound/outbound message.

## After the scan: first contact and access policy

1. **Write the credentials with `hermes config set`, not by editing files.**
   `hermes config set WEIXIN_ACCOUNT_ID <id>`, then `WEIXIN_TOKEN`, then
   `WEIXIN_BASE_URL` (`https://ilinkai.weixin.qq.com`). Each one lands in the
   profile `.env`; the running gateway reconciles on its own and prints
   `Running gateway applied it now: started weixin; restarted weixin`. No manual
   restart needed. `read_file` refuses `.env` by design — do not try to inspect
   it there.
2. **Enable the plugin**: `hermes plugins enable weixin` (prints
   `Gateway reloaded plugins`). A `plugins.disabled` entry for `weixin` is what
   keeps a fully-credentialed install dark, so enabling is a separate step from
   setting env.
3. **Lock access down before announcing success.** `WEIXIN_DM_POLICY=allowlist`
   plus `WEIXIN_ALLOWED_USERS=<ilink_user_id>` and
   `WEIXIN_HOME_CHANNEL=<ilink_user_id>` — the `user_id` from
   `weixin_creds.json`, shaped `...@im.wechat`, not the `...@im.bot` account id.
   `open` lets anyone who finds the bot talk to the agent; never set it.
4. **The bot cannot speak first.** iLink refuses bot-initiated messages until
   the user has messaged it: `hermes send -t weixin "..."` returns
   `ret=-2 errcode=None errmsg=prepare failed — the user must send the bot a
   message first (or re-pair)`. This is not a broken install and not a bad
   token. Tell the user to send one message from their phone; after that the
   session exists and cron/`hermes send`/notifications all work.
5. **Verify from two places**: `hermes status` shows `Platforms: Weixin /
   WeChat`, and the gateway log carries `[Weixin] Connected account=<prefix>`.
   Confirm the round trip only after the user's first inbound message.

## Pitfalls

- **Never hand the user a static QR image in chat.** iLink codes expire in about
  30 seconds. Pasting one guarantees "it expired again" and burns the whole
  conversation on re-sends. Publish it to a self-refreshing page from the first
  message; treat the chat image as a snapshot only, or omit it. Do not send a
  PNG "as a backup" either — the user scans the picture they can see, and it is
  already stale by the time they get to it. Build the page and the poller
  first, then answer once.
- **A short-timeout poller looks identical to a broken one.** Run it with a long
  window (7200s) from the start; if it exits on `TIMEOUT` or gets killed, the
  page silently keeps showing the last `qr_data.js`, which is a dead code with
  no error on screen.
- **Render the `qrcode_img_content` URL, not the `qrcode` hex.** The hex is an
  opaque token; WeChat must scan the `https://liteapp.weixin.qq.com/q/...` liteapp
  URL. The plugin's own `_print_qr` does the same.
- **A browser page cannot `fetch()` a sibling `file://` file** — it is blocked as
  a cross-origin request. Publish data as `window.QRDATA = {...}` in a `.js` file
  and reload it with a `<script>` tag. This is why the shim exists.
- **Handle `scaned_but_redirect`**: the status response can carry
  `redirect_host`; switch the poll base URL to it or later polls fail.
- **`expired` is normal, not an error** — refresh silently and keep polling. Only
  give up after many consecutive expiries or the overall timeout.
- **Use stdlib `urllib` for the poller.** The adapter's `qr_login()` imports
  `aiohttp`, which the plain system python may not have; a stdlib script runs on
  any interpreter that has `qrcode`. Missing `qrcode` is fixable with
  `python -m pip install qrcode pillow`.

## Related surfaces for "do it from my phone"

- **Weixin** — fastest to set up; delivers finished turns only. The user cannot
  watch intermediate tool steps of a long task through it.
- **Webapp** (`hermes webapp`) — same UI as Desktop in a mobile browser, live
  progress visible. Off by default. Check with `hermes webapp --status` first;
  to turn it on for a phone on the same Wi-Fi, `hermes webapp password
  --username <name>` (sets the sign-in gate) then `hermes webapp --host 0.0.0.0`,
  and open `http://<LAN-IP>:9120`. For a real HTTPS address use `hermes webapp
  register --lan` (Nous sign-in) or `register --public-url` behind a tunnel.
  Binding beyond loopback **requires** a sign-in provider — the gateway refuses
  to serve remotely without one, so configure the password/registration before
  the bind, not after. Plain-HTTP LAN access loses microphone, notifications and
  clipboard; treat Webapp access as shell access to the host.
- **Official mobile app** — best experience (push, live progress) but gated
  behind the Nous beta waitlist at `hermes-agent.nousresearch.com/mobile`; the
  `hermes-mobile-app-connector` plugin already ships in the home for pairing.
- Recommend by need: chat-style task dispatch → Weixin; watching long runs →
  Webapp or the app. Do not sell Weixin as a progress monitor.
