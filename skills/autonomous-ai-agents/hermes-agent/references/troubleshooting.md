# Troubleshooting

### Voice not working
1. Check `stt.enabled: true` in config.yaml
2. Verify provider: `python -c "import pm; pm.sync_venv(['stt-whisper'], explicit=True)"` or set API key
3. In gateway: `/restart`. In CLI: exit and relaunch.

### Tool not available
1. `hermes tools` — check if toolset is enabled for your platform
2. Some tools need env vars (check `.env`)
3. `/reset` after enabling tools

### Video analysis unavailable (`vision_analyze` rejects `.mp4`)
`vision_analyze` only accepts static images (passing a video returns `source is not a recognized image`). Native video analysis lives in `video_analyze`, which is registered in its own `video` toolset (not included in default platform toolsets):
1. Verify backend readiness: `tools.vision_tools.check_video_requirements()` only checks whether `auxiliary.vision` (or `auto`) resolves a client — it does **not** prove the provider accepts video payloads.
2. Smoke-test `video_url` before editing toolsets or restarting the gateway: `video_analyze` sends an OpenAI-style `video_url` base64 data URL (max ~50 MB) via `auxiliary.video` / `auxiliary.vision`. Local proxies, Anthropic-protocol bridges, and model registries that omit `video` modality will reject `video_url` with HTTP 400. Test with a short `.mp4` first (use `trust_env=False` in `httpx` when probing `127.0.0.1` so system proxies don't intercept loopback). If rejected, point `auxiliary.vision.provider` directly to a video-capable endpoint (e.g. `hermes config set auxiliary.vision.provider gemini` + `GOOGLE_API_KEY` in `$HERMES_HOME/.env`) and **unset any leftover proxy `base_url`** (`hermes config unset auxiliary.vision.base_url`) — leaving it set keeps routing requests to the old proxy.
3. Verify the video payload actually reaches the model (do not trust `success: true` alone): if the `google` provider plugin (`$HERMES_HOME/plugins/google/native_adapter.py` `_inline_data_part` and `interactions.py` `_image_content`) only converts `image_url`, it silently drops `video_url` and Gemini replies asking you to upload the video. Ensure both converters handle `video_url` data URLs and confirm the smoke-test output describes real visuals/audio from the clip.
4. Once the backend returns real video analysis, enable the `video` toolset (`hermes tools enable video`) and restart the gateway or start a fresh session so `video_analyze` registers.

### Model/provider issues
1. `hermes doctor` — check config and dependencies
2. `hermes auth` — re-authenticate OAuth providers (or `hermes auth add <provider>`)
3. Check `.env` has the right API key
4. **GitHub Copilot** (`copilot` / `copilot-acp`) lives in the `github-copilot` labs plugin (`hermes plugins install github-copilot`); sign in with `hermes auth add copilot` — `gh` CLI logins are not read.

### Changes not taking effect
- **Tools/skills:** `/reset` starts a new session with updated toolset
- **Config changes:** In gateway: `/restart`. In CLI: exit and relaunch.
- **Code changes:** Restart the CLI or gateway process

### web_extract shows a stale page (result caching)
`web_search`/`web_extract` cache results for 20 minutes (PR #94618) — a
repeat fetch of the same URL within the TTL is served from cache, which
can look like "my website changes aren't showing up."

Automatic carveouts (always fetched live, never cached):
- localhost / 127.0.0.1 / `*.local` / `*.localhost` / single-label LAN
  hostnames / private + link-local IP ranges (dev servers, hot-reload
  builds, chat-GUI artifact previews)
- URLs matched by `security.website_blocklist`
- failed responses and keyless-rescue-served responses

Developing a site tested over the PUBLIC internet (Vercel/Netlify
preview, ngrok/cloudflared tunnel, staging domain)? Public DNS isn't
auto-carved-out — list the host in config.yaml:

```yaml
web:
  cache_exempt_hosts:      # always fetched live; effective immediately
    - mysite.vercel.app
    - "*.ngrok-free.app"
    - mysite.dev           # suffix match: also covers preview.mysite.dev
```

Blunt instruments: `web.cache_ttl_minutes: 1` (min) or
`web.cache_enabled: false` disables both caches entirely.

### Skills not showing
1. `hermes skills list` — verify installed
2. `hermes skills config` — check platform enablement
3. Load explicitly: `hermes -s name` (or the skill's own `/<name>` slash command)

### Gateway issues
Check logs first: `read_file` the last page of `~/.hermes/logs/gateway.log` (offset from `total_lines`), or `search_files` it for `[Ff]ailed to send|[Ee]rror` (matches come back oldest first, 50 at a time: for the newest, repeat with `offset` 50, 100, … until a call returns fewer than 50).

Common gateway problems:
- **Gateway dies on SSH logout**: Enable linger: `sudo loginctl enable-linger $USER`
- **Gateway dies on WSL2 close**: WSL2 requires `systemd=true` in `/etc/wsl.conf` for systemd services to work. Without it, gateway falls back to `nohup` (dies when session closes).
- **Gateway crash loop**: Reset the failed state: `systemctl --user reset-failed hermes-gateway`

### Platform-specific issues
- **Discord bot silent**: Must enable **Message Content Intent** in Bot → Privileged Gateway Intents.
- **Slack bot only works in DMs**: Must subscribe to `message.channels` event. Without it, the bot ignores public channels.
- **Windows-specific issues** (`Alt+Enter` newline, WinError 10106, UTF-8 BOM config, line endings): see `references/windows-quirks.md`.

### Auxiliary models not working
If `auxiliary` tasks (vision, compression, session_search) fail silently, the `auto` provider can't find a backend. Either set `OPENROUTER_API_KEY` or `GOOGLE_API_KEY`, or explicitly configure each auxiliary task's provider:
```bash
hermes config set auxiliary.vision.provider <your_provider>
hermes config set auxiliary.vision.model <model_name>
```

### "Reset permissions" / auto-approving everything
See `references/security-privacy.md` — wipe the "Always allow" stores, don't touch yolo mode.

