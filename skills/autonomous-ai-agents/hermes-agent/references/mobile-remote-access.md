# Hermes Mobile app: expose a self-hosted gateway

How the official **Hermes Mobile** app reaches a Hermes install on this machine, and how to add it as an extra (switchable) instance next to Hermes Cloud. Official docs: `/docs/user-guide/mobile` and `/docs/user-guide/features/webapp-auth`.

The app talks to the same gateway **Webapp** listener (`hermes webapp`, default `127.0.0.1:9120`) that Desktop uses. Nothing extra is installed on Hermes; the `hermes-mobile-app-connector` plugin handles push pairing and device tools. It is enabled on current installs by default — verify with `hermes plugins list`.

## Free, official, no custom code: the only route

| Layer | Requirement |
|---|---|
| Gateway | running in the background (`hermes gateway status`; install login auto-start with `hermes gateway install` if it says "Running manually") |
| Tunnel | **Tailscale Serve** (free, `.ts.net` hostname) on host + phone; **Cloudflare Tunnel** when an owned domain exists; **Tailscale Funnel** only when the phone cannot keep Tailscale on (see VPN-slot conflict below) and the owner accepts the public exposure in front of the Nous OAuth gate. Never router port-forward `9120` |
| Sign-in gate | Nous Portal OAuth: already-signed-in account (`auth.json` → `providers.nous`), then `hermes webapp register --public-url https://<host>.<tailnet>.ts.net` (registers the OAuth callback and sets `webapp.enabled: true` + `webapp.public_url`), then `hermes gateway restart --detach` |
| App | **Connect to a Self-Hosted Server → Direct** → `https://<host>.<tailnet>.ts.net` (no `:9120` port) → **Sign In / Method: Browser** → connect, sign in with the Nous account, pick agents |

A self-hosted instance needs **no** Nous subscription. The app lists it alongside Hermes Cloud agents and any other servers, so switching between them is just picking the instance. Check what cloud agents this install's Nous account owns with `hermes cloud list` (read-only) before telling the user cloud is present.

Hardening facts worth knowing:
- Any non-loopback bind or non-loopback `webapp.public_url` turns the sign-in gate **on** and Hermes **fails closed** if no auth provider is configured.
- Cloudflare quick tunnels (`trycloudflare.com`) rotate URLs and break the OAuth callback — named tunnel only.
- iOS Hermes Mobile is unavailable in the Mainland China App Store; Android is on Play.

Login auto-start on Windows: `hermes gateway install --start-on-login` prompts `Start the gateway now after install? [Y/n]:` and proceeds without input; when the Scheduled Task install is refused for lacking administrator approval it falls back to a Startup-folder item `Hermes_Gateway.vbs` → `<gateway_home>/gateway-service/Hermes_Gateway.cmd`. Confirm that file exists as proof the login item is in place.

## App screen: Connect to a Self-Hosted Server

Under **Direct**, the fields are Address, Name (optional), Sign In → **Method**, Connection Options, Connect:

- **Method must be `Browser`.** The picker offers `Password`, `Browser`, `Token`; only Browser works on this setup because no dashboard password and no `HERMES_DASHBOARD_SESSION_TOKEN` exist. Browser opens the gateway's own `/auth/login?provider=nous` page in the phone browser; after the Nous sign-in the callback returns to the app and it lets you choose which agents to expose.
- **Name** is just the label shown in the instance switcher (e.g. the machine's name); **Connection Options: Default** is fine.
- **`Enter the full HTTP or HTTPS dashboard address`** on tapping Connect means the Address field is malformed — usually a dropped scheme (`tps://`), missing characters, or a space after `:`. It is not a server fault; have the user clear the field and **paste** `https://<host>.<tailnet>.ts.net` exactly (long URL, easy to mangle by typing/voice input).
- Before blaming the app, confirm the phone's Tailscale is actually on: `tailscale status` should show the phone peer as `active` (not `offline`), and `tailscale ping <phone 100.x IP>` returns `pong`.
- Once connected the app remembers this server; switching between it and Hermes Cloud/other instances is just picking the entry in the instance list.

## Windows: installing and logging in Tailscale

1. Download and install silently:
   ```bash
   curl -sL -o tailscale-setup.exe https://pkgs.tailscale.com/stable/tailscale-setup-latest.exe
   ./tailscale-setup.exe /quiet
   ```
   The installer takes a minute or more and the shell call may time out; that is not a failure. Check with `sc query Tailscale` (SERVICE RUNNING) and `ls "/c/Program Files/Tailscale"`. A stale `tailscale-setup-1.x.exe` process can be killed afterwards; note MSYS mangles `//PID` — use `cmd //c "taskkill /PID <pid> /F"` or leave it.
2. Start login:
   ```bash
   "/c/Program Files/Tailscale/tailscale.exe" login   # background; prints NOTHING on Windows
   "/c/Program Files/Tailscale/tailscale.exe" status --json
   ```
   On Windows the CLI does not print the login URL to stdout (the `tailscale-ipn.exe` GUI/browser handles it). Read it from `status --json` → **`AuthURL`** and give that URL to the owner to open and sign in (any email/Google account, free). This is the one step the agent cannot do for them.
3. If the user needs to install Tailscale on the phone too, say so up front: phone must be signed into the same tailnet.
4. Poll for login completion with `tailscale status --json` → `BackendState == "Running"` (optionally as a background poller with `notify=true`).
5. After login, confirm the host and the phone share the tailnet: `tailscale status` should list the phone's node (e.g. an `android`/`ios` peer) next to the host. If only the host is shown, the two are on different accounts — go back to step 8. Then get the hostname from `status --json` → `Self.DNSName` (strip trailing dot) and run:
   ```bash
   tailscale serve --bg 9120
   hermes webapp register --public-url https://<host>.<tailnet>.ts.net
   hermes gateway restart --detach
   hermes webapp --status     # must print Serving at http://127.0.0.1:9120
   ```
   `tailscale serve` may first print a one-click approval link for HTTPS certificates — hand that to the user. Once the host is on the right tailnet it usually starts directly (`Serve started and running in the background`).
   After switching tailnets, `tailscale serve status` can keep listing the old `<host>.<old-tailnet>.ts.net` route beside the new one (serve config survives a logout). Run `tailscale serve reset`, then `tailscale serve --bg 9120` again, and confirm only the new hostname remains.
6. **Serve-not-enabled consent link:** if Serve is off on the tailnet, `tailscale serve --bg 9120` prints only `Serve is not enabled on your tailnet. To enable, visit: https://login.tailscale.com/f/serve?node=<nodeID>` and then **blocks** (run it background / with a timeout). `<nodeID>` is `status --json` → `Self.ID`. The user must open it in a browser signed into the **same** Tailscale account as the host.
7. **`Error 404 · node not found` on the consent link** means the browser session belongs to a different Tailscale account/tailnet than the node: the page resolves `node=` inside the logged-in tailnet. Do not resend the same link. Have the user check `https://login.tailscale.com/admin/machines` shows this machine and that the account email matches `status --json` → `CurrentTailnet.Name` / `User.<id>.LoginName`; also turn on **HTTPS Certificates** at `https://login.tailscale.com/admin/dns`. Only then retry `tailscale serve --bg 9120`.
8. **Host logged into the wrong account (must match the phone's)** — ask/verify which Tailscale account the phone uses, and compare with `status --json` → `CurrentTailnet.Name`. If they differ, the host node must be moved: both phones and host must sit in the same tailnet or Serve is unreachable.
   - Kill any stale background `tailscale up`/`login` process first (it holds the old login flow).
   - `tailscale logout` → then `tailscale login` in the background and poll `status --json` for a few seconds (`AuthURL` is empty right at start; read it once `BackendState == "NeedsLogin"` and it appears). Old login links are dead after logout — always hand over the fresh `AuthURL`.
   - Tell the user to sign in with **the same account as on the phone**, and to open the link in a private/incognito window if their browser auto-carries the previous account (that is how the wrong tailnet gets joined).
   - After login completes, re-read `status --json`: confirm `BackendState == "Running"`, `CurrentTailnet.Name` is the phone's account, and take the new `Self.DNSName` (it changes with the new tailnet) before running `tailscale serve` and `hermes webapp register`.
   - Note: `tailscale up` on Windows does not expose `AuthURL` in `status --json`; `tailscale login` does. Use `login` whenever a URL is needed.

## Phone VPN-slot conflict → Tailscale Funnel

A phone can keep only one VPN active. Tailscale is itself a VPN; when the owner's normal VPN must be on to sign in (e.g. mainland China opening Portal / Google / Apple login), Tailscale is dropped and the Serve route dies mid-login. Symptoms: `tailscale status` shows the phone peer `offline`, and `logs/dashboard-auth.log` has `login_start` / `native_authorize_start` but no callback — the browser can no longer reach `https://<host>.<tailnet>.ts.net/auth/callback`.

Free fix with no domain: publish the same ts.net URL with **Tailscale Funnel**; the phone then needs no Tailscale at all.

- `tailscale funnel --bg 9120` — the first time prints `Funnel is not enabled on your tailnet. To enable, visit: https://login.tailscale.com/f/funnel?node=<Self.ID>` and blocks (run it backgrounded or with a timeout). Hand that one-click link to the owner; it must be opened by the same Tailscale account as the host. Re-run after approval: `Funnel started and running in the background`; `tailscale funnel status` shows `(Funnel on)` and the proxied route.
- Funnel puts the sign-in page on the public internet. Do it only with the owner's explicit OK and only while the Nous OAuth gate is active (`webapp.public_url` set, `webapp/sign-in-registration.json` present). Tell the owner the trade-off and the way back: `tailscale funnel --https=443 off` then `tailscale serve --bg 9120`.
- Verify real public reachability from outside the tailnet: a local curl and public DNS both point at the 100.x tailnet address and prove nothing, and `web_extract` refuses 100.64/10 (`Blocked: URL targets a private or internal network address`). Fetch `https://r.jina.ai/https://<host>.<tailnet>.ts.net/` (or any external fetcher): it must land on the Portal sign-in page (`Sign in with Nous Portal`).

## Keeping the tunnel up on Windows (the "又连不了" cause)

- **Tailscale tray GUI exit kills connectivity on Windows.** If `tailscale-ipn.exe` exits (user quits the tray, logoff, update), `tailscale status` sits on `# Health check: Tailscale is starting. Please wait.` / `unexpected state: NoState` while the Windows service still shows `RUNNING`; `tailscale funnel status` then says `No serve config`, and the phone fails even though the Hermes gateway and `http://127.0.0.1:9120` are fine. Fix: start `C:\Program Files\Tailscale\tailscale-ipn.exe` again (no elevation needed: `powershell -NoProfile -Command "Start-Process 'C:\Program Files\Tailscale\tailscale-ipn.exe'"`). After a few seconds `tailscale status` lists peers and `tailscale funnel status` shows `(Funnel on)`; confirm publicly with `curl --ssl-no-revoke` (302 → `/auth/login?provider=nous`) and, if wanted, an external fetch via `https://r.jina.ai/https://<host>.<tailnet>.ts.net/`.
- **Make it stick:** `tailscale set --unattended` (shows `"ForceDaemon": true` in `tailscale debug prefs`; daemon keeps running when the GUI user logs out or the tray exits) plus a Startup-folder shortcut `Tailscale.lnk` pointing at `C:\Program Files\Tailscale\tailscale-ipn.exe` so the GUI comes back at login. Create it via a `.ps1` run with `powershell -File` — inline `-Command` through bash eats `$` and quotes; and the non-elevated session cannot `sc stop/start Tailscale` (`OpenService failed 5`).
- **Black screen is OK; sleep is not.** The default Balanced plan sleeps on AC after 30 min (`powercfg /q SCHEME_CURRENT SUB_SLEEP STANDBYIDLE`: `当前交流电源设置索引: 0x708`). Run `powercfg /change standby-timeout-ac 0` (leaves the 30-min screen-off timeout so ambient black-screen still works; verify `0x0`). Sleep/shutdown/manual VPN-off stops the gateway. On zh-CN Windows `powercfg` output is GBK — decode with `gbk`/`cp936` in Python, not UTF-8.

## Diagnosing a failed sign-in

- `$HERMES_HOME/logs/dashboard-auth.log` is JSONL: `login_start` → `native_authorize_start` → `login_success` | `login_failure`. `ip` is the caller's public IP (phone over its VPN shows the VPN exit IP; 100.x is a tailnet client). `login_start` / `native_authorize_start` with no later event means the round trip never came back: phone tailnet offline, or Portal refused before redirecting.
- **Portal admits only the Nous account that registered the Webapp client** (`NousDashboardAuthProvider.single_account = True` in `plugins/dashboard_auth/nous/__init__.py`). On this host that account is `auth.json` → `credential_pool.nous[0].label`. Signing into Portal on the phone browser with any other Nous account yields access-denied ("授权失败" / "拒绝访问"). Fix: sign out at `https://portal.nousresearch.com` in the phone browser, sign in with the owning account, retry Connect — or re-register the Webapp under the account the phone uses if the owner wants that account to own the instance (next bullet).
- **Re-registering under the phone's Nous account** (owner switched the app to another account and wants that one to own this host):
  1. Confirm the split first: `hermes auth list` shows the host's Nous label, `hermes cloud list` shows whether that account owns the cloud agents the app sees.
  2. Run `hermes auth add nous --label <phone account email> --type oauth` in the background. It prints a device-code page (`https://portal.nousresearch.com/manage-subscription?user_code=XXXX-XXXX`, code shown in the log) and polls; hand the URL + code to the owner, who approves it in a browser signed into the phone's account. The code expires — rerun to mint a fresh one.
  3. On approval the host's `providers.nous` login becomes that account (Portal login only; model, SOUL, memory and profiles are untouched). The command's printed label (`Saved nous OAuth …: "<old label>"`) can be stale — verify the switch by base64-decoding the new `auth.json` → `providers.nous.access_token` payload and checking its `email` claim, not the pool label.
  4. A plain re-run of `hermes webapp register --public-url …` against the existing registration answers `Updated Webapp OAuth client` with the SAME `client_id` and does NOT transfer ownership: Portal still checks membership of the old account's team, and the phone shows `Authorization failed — Error: access_denied: You are not a member of this agent's team.` Back up and delete `<gateway_home>/webapp/sign-in-registration.json` first, then run `hermes webapp register --public-url https://<host>.<tailnet>.ts.net` (with no prior record it registers a NEW client id, e.g. `webapp_<adjective>_<noun>`) — confirm the printed Client ID differs from the old one. The abandoned old client can be revoked at `https://portal.nousresearch.com/local-dashboards`.
  5. Restart the gateway (delayed restart, below) and have the phone tap Connect again; success = `dashboard-auth.log` shows `login_success` → `native_code_issued` → `native_token_success` → `ws_ticket_minted`.
- Portal's Chinese UI labels **注销账号 = Log out** (safe), while **删除账号 = delete account** (never click). When the phone browser keeps auto-signing into the old account, use a private/incognito window instead of hunting for a logout button.
- Confirm the phone peer state with `tailscale status` before blaming the app or Portal.
- The gateway's `/auth/native/authorize` redirects Portal with `redirect_uri=https://<host>.<tailnet>.ts.net/auth/callback` even when the phone app uses the native flow; a curl of that authorize URL (302 → `portal.nousresearch.com/oauth/authorize`) is a harmless way to confirm the host-side chain.

## Respecting "do not touch my config / soul / memory"

When the owner asks for mobile access without disturbing their setup:
- Do **not** edit `config.yaml` by hand or change model/provider/profile/soul/memory files.
- `hermes webapp register --public-url` is the only sanctioned writer; it adds only `webapp.enabled` and `webapp.public_url` and creates `<gateway_home>/webapp/sign-in-registration.json`. State this explicitly to the owner before running it.
- Restarting the gateway briefly interrupts messaging platforms (WeChat etc.) on that host — mention it, run it once, and verify with `hermes webapp --status` afterwards.

## Restarting the gateway without cutting off your own reply

`hermes gateway restart --detach` refuses when any live session exists — normally the very chat turn running it (`Refusing to restart the gateway: 1 live session(s) would be interrupted ... hermes gateway restart --yes`).

- **Normal turn:** if you want the final message to reach the owner first, launch a hidden detached script that sleeps ~35 s, then runs `hermes gateway restart --yes --detach` and `hermes webapp --status` into a log file; send the reply as usual and the gateway restarts a few seconds later (the chat flashes and reconnects). On Windows: `powershell -NoProfile -Command "Start-Process -WindowStyle Hidden -FilePath '<python.exe>' -ArgumentList '<script.py>'"`.
- **Turn started by a background-process notification:** dangerous commands are blocked in that turn (`approvals...`), so prepare everything, then ask the owner to reply once (e.g. "继续") and run the restart in that normal turn.
- After the restart, verify with `hermes webapp --status` (`Serving at http://127.0.0.1:9120`) rather than trusting that the restart succeeded; the app-side connection is only confirmed when the owner says the instance shows up.
- Host-side smoke test of the public HTTPS endpoint: plain `curl https://<host>.<tailnet>.ts.net/` fails on Windows with `schannel: CRYPT_E_REVOCATION_OFFLINE` (a local certificate-revocation check, not a server fault). Use `curl --ssl-no-revoke`; success is `302` with `Location: /auth/login?provider=nous&next=%2F` — that proves Serve proxying plus the Nous sign-in gate are both live.

## Owner expectations

When the owner says the phone steps are too much / asks you to just do it: finish every PC-side item yourself — Tailscale install and login link, Serve, `hermes webapp register`, the delayed gateway restart, and login auto-start — and leave them only the phone-side taps (Tailscale on, app server URL, Nous sign-in). Check `adb devices` first: no attached device means the phone cannot be driven from this machine, and that limit should be stated plainly in one line rather than hinted at. Never ask the owner to check something the host can read itself (`tailscale status --json`, `logs/dashboard-auth.log`, `curl --ssl-no-revoke`).

Bundle every owner-only action into ONE message with exact links and what to tap ("click Connect, sign in with this account"), instead of one reminder per turn — repeated "now do this, now that" round-trips are what earns "太麻烦了你直接帮我弄好" / "你怎么不让我做这做那的".

## When the owner wants a private tunnel instead of Funnel

Funnel is public-but-authenticated (Nous OAuth gate). If the owner objects to a public entry, the choices are:
- Tailscale Serve — truly private, but the phone must keep Tailscale on, which collides with the phone's own VPN slot (the reason Funnel was chosen).
- Reverse/SSH tunnel through the owner's own server (e.g. a tailnet Linux peer) — needs that server up and access details.
- **Cloudflare Tunnel** — cloudflared runs as a background service, no phone VPN, hides the origin; requires a domain whose DNS is on Cloudflare. Named tunnel only: quick `trycloudflare.com` URLs rotate and break the OAuth callback.

No domain yet? Free subdomains exist (e.g. DigitalPlat `*.dpdns.org` / `*.us.kg` / `*.qzz.io`, then point their nameservers at Cloudflare) and both DigitalPlat and Cloudflare signup accept Google/GitHub OAuth or email + profile/phone/captcha. That signup is owner-only — hand over the links once and do not attempt to create the account yourself; continue when they come back with the domain. Then `hermes webapp register --public-url https://<domain>`, restart the gateway, verify the gate, and only after the new URL works turn Funnel off (`tailscale funnel --https=443 off`).

## Push notifications (after the server is connected)

In Hermes Mobile: **Settings → Notifications → Instances → tap the server → Set up notifications** (calls the plugin's `/api/plugins/hermes-mobile-app-connector/pair` route over the authenticated dashboard connection; previews are AES-256-GCM end-to-end encrypted; sends work immediately without a gateway restart). Verify from the host: pairing succeeded when `<gateway_home>/plugin-data/hermes-mobile-push/pairing.json` exists (`relay_url` e.g. `https://mobile-push-relay.nousresearch.com`, `install_key` — never print the key). Per-device notification switches: Agent Replies, Approvals & Questions, Automations & Deliveries, Gateway Status, Desktop Messages, Sub-agent Completions.
