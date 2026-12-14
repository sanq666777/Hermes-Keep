"""Antigravity (Google AI Pro) image generation provider for Hermes.

Port of the image-core of shanliuling/dsh-image-gen (Apache-2.0) to Hermes's
image_gen provider interface. It drives the same internal Code Assist route the
Antigravity IDE uses:

  Google OAuth PKCE (client constants live in oauth_clients.json, extracted from
  the locally installed agy.exe) -> loadCodeAssist project discovery ->
  POST /v1internal:streamGenerateContent?alt=sse -> parse inlineData image.

Credentials are kept ONLY in the profile's .env (ANTIGRAVITY_*). No token is
written to config, memory, recipes or logs. Run login.py (once) to obtain them:
    python <this-dir>/login.py
"""

from __future__ import annotations

import base64
import json
import logging
import os
import re
import time
import uuid
from pathlib import Path
from typing import Any, Dict, Optional

from agent.image_gen_provider import DEFAULT_ASPECT_RATIO, resolve_aspect_ratio, save_b64_image, success_response
from plugins.image_gen._common import StaticImageGenProvider, collect_source_images, error_factory, prompt_required_error

logger = logging.getLogger(__name__)

_HERE = Path(__file__).resolve().parent
_MODEL = "gemini-3.1-flash-image"
_ENDPOINTS = [
    "https://daily-cloudcode-pa.sandbox.googleapis.com",
    "https://autopush-cloudcode-pa.sandbox.googleapis.com",
    "https://daily-cloudcode-pa.googleapis.com",
    "https://cloudcode-pa.googleapis.com",
]
_LOAD_ENDPOINTS = [
    "https://cloudcode-pa.googleapis.com",
    "https://daily-cloudcode-pa.sandbox.googleapis.com",
    "https://autopush-cloudcode-pa.sandbox.googleapis.com",
    "https://daily-cloudcode-pa.googleapis.com",
]
_FALLBACK_PROJECT = "rising-fact-p41fc"
_MIN_VERSION = "3.0.0"
_VERSION_FALLBACK = "3.0.0"
_UPDATER = "https://antigravity-auto-updater-974169037036.us-central1.run.app"
_CHANGELOG = "https://antigravity.google/changelog"
_TIMEOUT = 120

# Semantic aspect -> Antigravity imageConfig.aspectRatio. Antigravity accepts
# 1:1, 2:3, 3:2, 3:4, 4:3, 4:5, 5:4, 9:16, 16:9, 21:9.
# Full Antigravity aspect-ratio set (mirrors dsh-image-gen ASPECT_RATIOS).
# Semantic names map to their closest native ratio; native "W:H" values are also
# accepted by resolve_native_ratio() below so callers can ask for 4:3, 21:9, etc.
_RATIOS = {
    "square": "1:1",
    "landscape": "16:9",
    "portrait": "9:16",
}
_NATIVE_RATIOS = ("1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9")


def resolve_native_ratio(value: str) -> str:
    """Return a native W:H ratio for an aspect input, or "" to let the model auto-pick."""
    v = (value or "").strip()
    if v in _RATIOS:
        return _RATIOS[v]
    if v in _NATIVE_RATIOS:
        return v
    return ""  # unset -> model chooses (matches upstream reference)
_SAFETY_OFF = [
    {"category": c, "threshold": "OFF"}
    for c in (
        "HARM_CATEGORY_HARASSMENT", "HARM_CATEGORY_HATE_SPEECH",
        "HARM_CATEGORY_SEXUALLY_EXPLICIT", "HARM_CATEGORY_DANGEROUS_CONTENT",
        "HARM_CATEGORY_CIVIC_INTEGRITY",
    )
]

MODELS = {
    _MODEL: {
        "display": "Nano Banana 2 (Antigravity)",
        "speed": "medium",
        "strengths": "Google AI Pro subscription, no API key",
        "api_model": _MODEL,
        "quality": None,
    },
}
_NO_AUTH = (
    "No Antigravity credentials. Run "
    'the Hermes bundled Python '
    '"<profile>/plugins/image_gen/antigravity/login.py" to sign in with your Google AI Pro account.'
)


_PROFILE_ENV = _HERE.parent.parent.parent / ".env"  # <profile>/plugins/image_gen/antigravity -> <profile>/.env
_ENV_CACHE: Dict[str, str] = {}


def _load_env_file() -> None:
    """Read the profile .env directly as a fallback for sessions whose gateway
    does not inject it into os.environ (tool availability checks run early)."""
    try:
        if not _PROFILE_ENV.is_file():
            return
        for line in _PROFILE_ENV.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key, value = key.strip(), value.strip()
            if key.startswith("ANTIGRAVITY_"):
                _ENV_CACHE[key] = value
    except Exception:
        pass


_load_env_file()


def _env(name: str) -> str:
    return (os.environ.get(name) or _ENV_CACHE.get(name) or "").strip()


def _credentials() -> Dict[str, str]:
    return {
        "access_token": _env("ANTIGRAVITY_ACCESS_TOKEN"),
        "refresh_token": _env("ANTIGRAVITY_REFRESH_TOKEN"),
        "expires_at": _env("ANTIGRAVITY_TOKEN_EXPIRES"),
        "project_id": _env("ANTIGRAVITY_PROJECT_ID"),
        "email": _env("ANTIGRAVITY_ACCOUNT_EMAIL"),
    }


def _httpx():
    try:
        import httpx
        return httpx
    except ImportError:
        return None


def _version() -> str:
    """Fetch current Antigravity client version once, else the safe floor."""
    cached = getattr(_version, "value", None)
    if cached:
        return cached
    version = _VERSION_FALLBACK
    try:
        httpx = _httpx()
        if httpx is not None:
            for url, cap in ((_UPDATER, None), (_CHANGELOG, 5000)):
                try:
                    with httpx.Client(timeout=5.0) as client:
                        text = client.get(url).text
                    if cap:
                        text = text[:cap]
                    match = re.search(r"\d+\.\d+\.\d+", text)
                    if match and _cmp(match.group(), _MIN_VERSION) >= 0:
                        version = match.group()
                        break
                except Exception:
                    continue
    except Exception:
        pass
    _version.value = version
    return version


def _cmp(a: str, b: str) -> int:
    x = [int(n) for n in a.split(".")]
    y = [int(n) for n in b.split(".")]
    for i in range(3):
        p, q = (x[i] if i < len(x) else 0), (y[i] if i < len(y) else 0)
        if p != q:
            return p - q
    return 0


def _ua() -> str:
    platform = "Windows NT 10.0; Win64; x64"
    return (
        f"Mozilla/5.0 ({platform}) AppleWebKit/537.36 (KHTML, like Gecko) "
        f"Antigravity/{_version()} Chrome/138.0.7204.235 Electron/37.3.1 Safari/537.36"
    )


def _client_metadata(project: str = "") -> Dict[str, str]:
    meta = {"ideType": "ANTIGRAVITY", "platform": "WINDOWS_AMD64", "pluginType": "GEMINI"}
    if project:
        meta["duetProject"] = project
    return meta


def _content_headers(project: str) -> Dict[str, str]:
    return {
        "User-Agent": _ua(),
        "X-Goog-Api-Client": "google-cloud-sdk vscode_cloudshelleditor/0.1",
        "Client-Metadata": json.dumps(_client_metadata(project)),
        "Content-Type": "application/json",
        "Accept": "text/event-stream",
    }


def _load_headers() -> Dict[str, str]:
    return {
        "User-Agent": "google-api-nodejs-client/9.15.1",
        "X-Goog-Api-Client": "google-cloud-sdk vscode_cloudshelleditor/0.1",
        "Client-Metadata": json.dumps(_client_metadata()),
        "Content-Type": "application/json",
    }


def _redact(text: str, token: str) -> str:
    if token:
        text = text.replace(token, "[redacted]")
    return re.sub(r"Bearer\s+\S+", "Bearer [redacted]", text).replace("\n", " ")[:300]


def _refresh(creds: Dict[str, str], fail) -> Optional[str]:
    """Refresh the access token using the refresh token; return new token or None."""
    if not creds["refresh_token"]:
        return None
    cfg = json.loads((_HERE / "oauth_clients.json").read_text(encoding="utf-8"))
    headers = cfg.get("token_exchange_headers", {})
    httpx = _httpx()
    if httpx is None:
        return None
    cid = cfg["client_ids"][0]
    for secret in cfg["client_secrets"]:
        try:
            with httpx.Client(timeout=25.0, headers=headers) as client:
                resp = client.post("https://oauth2.googleapis.com/token", data={
                    "client_id": cid, "client_secret": secret,
                    "grant_type": "refresh_token", "refresh_token": creds["refresh_token"],
                })
            if resp.status_code == 200:
                data = resp.json()
                token = data.get("access_token", "")
                if token:
                    _update_env({
                        "ANTIGRAVITY_ACCESS_TOKEN": token,
                        "ANTIGRAVITY_REFRESH_TOKEN": data.get("refresh_token") or creds["refresh_token"],
                        "ANTIGRAVITY_TOKEN_EXPIRES": str(int(time.time()) + int(data.get("expires_in", 3600))),
                    })
                    return token
        except Exception:
            continue
    return None


def _update_env(values: Dict[str, str]) -> None:
    """Update/add keys in the profile .env without touching other lines."""
    # The .env of the profile this plugin copy lives in. HERMES_HOME can name another
    # profile when a gateway serves several, and refreshed tokens must stay with their owner.
    env_path = _PROFILE_ENV
    lines = env_path.read_text(encoding="utf-8").splitlines() if env_path.is_file() else []
    out, seen = [], set()
    for line in lines:
        key = line.split("=", 1)[0].strip() if "=" in line else None
        if key in values:
            out.append(f"{key}={values[key]}")
            seen.add(key)
        else:
            out.append(line)
    for key, value in values.items():
        if key not in seen:
            out.append(f"{key}={value}")
    env_path.write_text("\n".join(out) + "\n", encoding="utf-8")


def _discover_headers(identity: str) -> Dict[str, str]:
    """Headers for loadCodeAssist. Google routes by UA: `sdk` may report
    UNSUPPORTED_CLIENT for personal/Pro accounts, in which case the full
    Antigravity Electron identity must be retried to surface the account project."""
    if identity == "antigravity":
        return {
            "User-Agent": _ua(),
            "X-Goog-Api-Client": "google-cloud-sdk vscode_cloudshelleditor/0.1",
            "Client-Metadata": json.dumps(_client_metadata()),
            "Content-Type": "application/json",
        }
    return dict(_load_headers())


def _resolve_project(token: str, fail, diagnostics: list) -> str:
    httpx = _httpx()
    if httpx is None:
        return _FALLBACK_PROJECT
    # Mirrors dsh-image-gen antigravityResolveProjectContext: try `sdk` identity
    # first; on UNSUPPORTED_CLIENT retry the same endpoints with the Antigravity
    # Electron identity. Without the second pass we fall back to the shared
    # compatibility project, which has no image capacity for Pro accounts.
    retry_endpoints: list[str] = []
    for identity, bases in (("sdk", _LOAD_ENDPOINTS), ("antigravity", retry_endpoints)):
        if identity == "antigravity":
            _version()  # warm the fetched client version before building the UA
        for base in bases:
            label = f"loadCodeAssist {base.split('//')[1].split('/')[0]} [{identity}]"
            try:
                with httpx.Client(timeout=25.0) as client:
                    resp = client.post(
                        f"{base}/v1internal:loadCodeAssist",
                        headers={**_discover_headers(identity), "Authorization": f"Bearer {token}"},
                        json={"metadata": _client_metadata()},
                    )
                if not resp.is_success:
                    diagnostics.append(f"{label}: HTTP {resp.status_code}")
                    continue
                data = resp.json()
                project = data.get("cloudaicompanionProject")
                pid = ""
                if isinstance(project, str):
                    pid = project.strip()
                elif isinstance(project, dict):
                    pid = str(project.get("id", "")).strip()
                if pid:
                    _update_env({"ANTIGRAVITY_PROJECT_ID": pid})
                    return pid
                diagnostics.append(f"{label}: no project returned")
                tiers = data.get("ineligibleTiers") or []
                if identity == "sdk" and any(
                    isinstance(t, dict) and t.get("reasonCode") == "UNSUPPORTED_CLIENT" for t in tiers
                ) and base not in retry_endpoints:
                    retry_endpoints.append(base)
            except Exception as exc:
                diagnostics.append(f"{label}: {_redact(str(exc), token)}")
    diagnostics.append("using compatibility fallback project")
    return _FALLBACK_PROJECT


def _image_extension(raw: bytes, mime: str = "") -> str:
    """Pick the real file suffix from the decoded bytes, not from the API's word.

    Google's image endpoint sometimes returns JPEG bytes where callers assume
    PNG. Saving those as ``.png`` lies to every downstream consumer. Magic bytes
    are authoritative; the declared MIME type is only a fallback for containers
    we don't recognise here.
    """
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if raw.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "webp"
    if raw[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    declared = mime.split(";", 1)[0].strip().lower()
    return {"image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png",
            "image/webp": "webp", "image/gif": "gif"}.get(declared, "png")


def _generate_once(token: str, project: str, prompt: str, aspect: str, references, fail, resolution: Optional[str] = None) -> Dict[str, Any]:
    httpx = _httpx()
    if httpx is None:
        return fail("httpx not installed (pip install httpx)", "missing_dependency")

    parts = []
    for data, mime in references:
        parts.append({"inlineData": {"mimeType": mime, "data": base64.b64encode(data).decode("ascii")}})
    parts.append({"text": prompt})
    ratio = resolve_native_ratio(aspect) or "1:1"
    image_config = {"aspectRatio": ratio}
    # Google's清晰度 control: imageSize. 1K/2K/4K (upstream maps standard->default, hd->4K).
    _RES_MAP = {"1K": "1K", "2K": "2K", "4K": "4K", "standard": "1K", "hd": "4K"}
    size = _RES_MAP.get((resolution or "").strip().upper()) or _RES_MAP.get((resolution or "").strip())
    if size:
        image_config["imageSize"] = size
    inner = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {
            "candidateCount": 1,
            "imageConfig": image_config,
            "responseModalities": ["TEXT", "IMAGE"],
        },
        "safetySettings": _SAFETY_OFF,
    }
    body = {
        "project": project,
        "model": _MODEL,
        "userAgent": "antigravity",
        "requestId": f"req_{int(time.time()*1000):x}_{uuid.uuid4().hex[:8]}",
        "requestType": "agent",
        "request": {**inner, "session_id": f"sess-{uuid.uuid4()}"},
    }

    failures = []
    for base in _ENDPOINTS:
        url = f"{base}/v1internal:streamGenerateContent?alt=sse"
        try:
            with httpx.Client(timeout=_TIMEOUT) as client:
                resp = client.post(url, headers={**_content_headers(project), "Authorization": f"Bearer {token}"}, json=body)
            if resp.status_code >= 400:
                failures.append(f"{base.split('//')[1].split('/')[0]}: HTTP {resp.status_code} {_redact(resp.text, token)}")
                continue
            for line in resp.text.splitlines():
                if not line.startswith("data: "):
                    continue
                raw = line[6:].strip()
                if not raw or raw == "[DONE]":
                    continue
                try:
                    payload = json.loads(raw)
                except ValueError:
                    continue
                err = payload.get("error")
                if isinstance(err, dict):
                    failures.append(f"api error: {_redact(str(err.get('message', '')), token)}")
                    continue
                for candidate in (payload.get("response", {}).get("candidates") or []):
                    for part in (candidate.get("content", {}).get("parts") or []):
                        inline = part.get("inlineData") or part.get("inline_data")
                        if isinstance(inline, dict) and isinstance(inline.get("data"), str) and str(inline.get("mimeType", "")).startswith("image/"):
                            b64 = inline["data"]
                            mime = inline["mimeType"]
                            # Detect the suffix from the actual bytes (JPEG often arrives
                            # labelled/assumed PNG) so the cached file's extension is honest.
                            suffix = _image_extension(base64.b64decode(b64), mime)
                            saved = save_b64_image(
                                b64, prefix=f"antigravity_{ratio.replace(':', 'x')}", extension=suffix,
                            )
                            # save_b64_image returns the real on-disk path — use it verbatim.
                            # The suffix was already chosen from the image bytes above; do not
                            # rename the returned string, that would point at a missing file.
                            return success_response(
                                image=str(saved), model=_MODEL, prompt=prompt, aspect_ratio=aspect,
                                provider="antigravity", modality="image" if references else "text",
                                extra={"aspect_ratio": ratio, "mime_type": mime, "endpoint": base, "reference_count": len(references)},
                            )
            failures.append(f"{base.split('//')[1].split('/')[0]}: no image in response")
        except Exception as exc:
            failures.append(f"{base.split('//')[1].split('/')[0]}: {_redact(str(exc), token)}")
    return fail("Antigravity image generation failed: " + " | ".join(failures), "api_error")


class AntigravityImageGenProvider(StaticImageGenProvider):
    """Nano Banana 2 through a Google AI Pro / Antigravity subscription."""

    provider_id = "antigravity"
    label = "Google Antigravity (Nano Banana 2)"
    models = MODELS
    default_model_id = _MODEL
    price = "subscription"

    def is_available(self) -> bool:
        creds = _credentials()
        return bool(creds["access_token"] or creds["refresh_token"]) and _httpx() is not None

    def get_setup_schema(self) -> dict[str, Any]:
        return {
            "name": "Google Antigravity (Nano Banana 2)",
            "badge": "subscription",
            "tag": "Uses your Google AI Pro / Antigravity subscription (PKCE sign-in, no API key)",
            "env_vars": [],
            "post_setup_hint": (
                'Run the Hermes bundled Python '
                '"<profile>/plugins/image_gen/antigravity/login.py" and sign in with the Google '
                "account that has your Antigravity / AI Pro subscription."
            ),
        }

    def capabilities(self) -> dict[str, Any]:
        return {
            "modalities": ["text", "image"],
            "max_reference_images": 5,
            # Surfaces the `resolution` control in the image_generate tool schema so
            # agents can request 1K/2K (mapped to imageConfig.imageSize, Google's
            #清晰度 control). 4K is accepted when calling the provider directly.
            "creative_controls": ["resolution"],
            # Zermo: offered in the image_generate schema so bots can ask for 4K and any native ratio.
            "aspect_ratios": ["16:9", "1:1", "9:16", "4:3", "3:4", "3:2", "2:3", "4:5", "5:4", "21:9", "landscape", "square", "portrait"],
            "resolutions": ["1K", "2K", "4K"],
        }

    def generate(
        self, prompt: str, aspect_ratio: str = DEFAULT_ASPECT_RATIO, *,
        image_url: Optional[str] = None, reference_image_urls: Optional[list[str]] = None,
        resolution: Optional[str] = None,
        **kwargs: Any,
    ) -> dict[str, Any]:
        prompt = (prompt or "").strip()
        # Keep native "W:H" ratios intact; only clamp unknown semantic values.
        _raw = (aspect_ratio or "").strip()
        aspect = _raw if (_raw in _NATIVE_RATIOS or _raw in _RATIOS) else resolve_aspect_ratio(aspect_ratio)
        if not prompt:
            return prompt_required_error("antigravity", aspect)
        fail = error_factory("antigravity", aspect, model=_MODEL, prompt=prompt)
        httpx = _httpx()
        if httpx is None:
            return fail("httpx not installed (pip install httpx)", "missing_dependency")

        creds = _credentials()
        token = creds["access_token"]
        if not token and not creds["refresh_token"]:
            return fail(_NO_AUTH, "auth_required")
        if not token or (creds["expires_at"] and creds["expires_at"].isdigit() and int(creds["expires_at"]) < time.time() + 60):
            refreshed = _refresh(creds, fail)
            if not refreshed:
                return fail("Antigravity token expired and refresh failed. Re-run login.py.", "auth_required")
            token = refreshed
            creds = _credentials()

        references = []
        for source in collect_source_images(image_url, reference_image_urls, limit=5)[:5]:
            try:
                p = Path(os.path.expanduser(source)).resolve()
                if p.is_file():
                    raw = p.read_bytes()
                elif source.lower().startswith("data:"):
                    raw = base64.b64decode(source.split(",", 1)[1])
                else:
                    with httpx.Client(timeout=30.0) as client:
                        raw = client.get(source).content
                if not raw:
                    continue
                ext = raw[:16]
                mime = "image/png" if ext.startswith(b"\x89PNG") else "image/jpeg" if ext[:3] == b"\xff\xd8\xff" else "image/webp"
                references.append((raw, mime))
            except Exception as exc:
                logger.debug("skip reference %s: %s", source[:60], exc)

        diagnostics: list[str] = []
        project = creds["project_id"] or _resolve_project(token, fail, diagnostics)
        result = _generate_once(token, project, prompt, aspect, references, fail, resolution=resolution)

        # A 401/403 means the token died mid-flight: refresh once and retry.
        if result.get("error") and ("401" in str(result.get("error")) or "403" in str(result.get("error"))):
            refreshed = _refresh(creds, fail)
            if refreshed:
                result = _generate_once(refreshed, project, prompt, aspect, references, fail, resolution=resolution)
        return result


def register(ctx) -> None:
    ctx.register_image_gen_provider(AntigravityImageGenProvider())
