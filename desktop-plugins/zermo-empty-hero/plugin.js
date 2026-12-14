// zermo-empty-hero — 在普通「新建对话 / + 新建对话」空白页显示当前智能体头像与名称；
// 若当前标签页已有官方 [data-slot="bot_chat_empty"]，通过纯 CSS 兄弟选择器 0ms 隐藏；
// 切换不同智能体新建对话时先校验归属，绝不先闪一下 Hermes 头像。
import { AgentMark, CHAT_EMPTY_AREA, host } from "@hermes/plugin-sdk";
import { useEffect, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";

const STYLE_ID = "zermo-empty-hero-dedup-style";
const DEDUP_CSS = `
[data-slot="bot_chat_empty"] ~ [data-zermo="empty-hero"],
[data-zermo="empty-hero"]:has(~ [data-slot="bot_chat_empty"]) {
  display: none !important;
}
`;

function ensureDedupStyle() {
  if (!document.head || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = DEDUP_CSS;
  document.head.appendChild(style);
}

function useObservable(obs, fallback) {
  const [val, setVal] = useState(() => {
    try {
      return obs?.get?.() ?? fallback;
    } catch {
      return fallback;
    }
  });
  useEffect(() => {
    if (!obs?.subscribe) return;
    const sync = () => {
      try {
        setVal(obs.get?.() ?? fallback);
      } catch {}
    };
    sync();
    const unsub = obs.subscribe(sync);
    return () => {
      if (typeof unsub === "function") unsub();
    };
  }, [obs]);
  return val;
}

let _profileMetaCache = null;
let _profileMetaPromise = null;

async function loadProfileMeta() {
  if (_profileMetaCache) return _profileMetaCache;
  if (_profileMetaPromise) return _profileMetaPromise;
  _profileMetaPromise = (async () => {
    try {
      const api = window.hermesDesktop?.api;
      if (typeof api === "function") {
        const res = await api({ path: "/api/profiles" });
        const list = res?.profiles || res?.data?.profiles || [];
        if (Array.isArray(list) && list.length > 0) {
          const map = {};
          for (const p of list) {
            const key = String(p?.name || p?.id || "").trim();
            if (!key) continue;
            map[key] = String(p?.display_name || p?.title || (key === "default" ? "Hermes" : key)).trim();
          }
          _profileMetaCache = map;
          return map;
        }
      }
    } catch {}
    return {};
  })().finally(() => {
    _profileMetaPromise = null;
  });
  return _profileMetaPromise;
}

function readComposerBotName() {
  const input = document.querySelector("textarea[placeholder], [contenteditable][data-placeholder]");
  const ph = input?.getAttribute("placeholder") || input?.getAttribute("data-placeholder") || "";
  const m = ph.match(/^向\s*(.+?)\s*提问/) || ph.match(/^Ask\s+(.+?)\.{0,3}$/i);
  return m && m[1] ? m[1].trim() : "";
}

function extractProfileFromOwner(owner) {
  if (!owner) return "";
  if (typeof owner === "string") {
    const parts = owner.split("::");
    return (parts[parts.length - 1] || "").trim();
  }
  if (typeof owner === "object") {
    return String(owner.targetProfile || owner.profile || "").trim();
  }
  return "";
}

function EmptyChatHero({ sessionId }) {
  const focusedProfile = useObservable(host?.state?.focusedSessionProfile, "");
  const focusedOwner = useObservable(host?.state?.focusedSessionOwner, null);
  const activeProfile = useObservable(host?.state?.profile, "");

  const ownerProfile = extractProfileFromOwner(focusedOwner);
  const rawProfileId = String(focusedProfile || ownerProfile || activeProfile || "").trim();

  const [metaMap, setMetaMap] = useState(() => _profileMetaCache || {});

  useEffect(() => {
    ensureDedupStyle();
    let alive = true;
    loadProfileMeta().then((map) => {
      if (alive && map && Object.keys(map).length > 0) {
        setMetaMap(map);
      }
    });
    return () => {
      alive = false;
    };
  }, [sessionId]);

  // If profile is not resolved yet, wait instead of flashing "default" (Hermes)
  if (!rawProfileId) return null;

  const composerName = readComposerBotName();
  let resolvedProfileId = rawProfileId;
  let resolvedName = metaMap[resolvedProfileId] || (resolvedProfileId === "default" ? "Hermes" : resolvedProfileId);

  // If composer already shows the target bot name (e.g. "场景设计师") while rawProfileId is still stale ("default"),
  // resolve the matching profile directly from metaMap or wait briefly so Hermes never flashes.
  if (composerName && resolvedName && composerName !== resolvedName) {
    const matchedEntry = Object.entries(metaMap).find(([, displayName]) => displayName === composerName);
    if (matchedEntry) {
      resolvedProfileId = matchedEntry[0];
      resolvedName = matchedEntry[1];
    } else {
      return null;
    }
  }

  return jsxs("div", {
    "data-zermo": "empty-hero",
    className:
      "pointer-events-none flex w-full min-w-0 flex-col items-center justify-center px-0.5 py-6 text-center text-muted-foreground sm:px-6 lg:px-8 select-none",
    style: { transform: "translateY(-16px)" },
    children: [
      jsx("div", {
        className: "flex justify-center",
        style: { marginBottom: "16px" },
        children: jsx("div", {
          style: {
            width: "84px",
            height: "84px",
            borderRadius: "9999px",
            overflow: "hidden",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          },
          children: jsx(AgentMark, { profile: resolvedProfileId, size: 84 }),
        }),
      }),
      jsx("div", {
        className: "mb-1",
        style: {
          fontSize: "26px",
          fontWeight: 500,
          letterSpacing: "-0.02em",
          color: "var(--ui-text-primary, var(--ui-text-foreground, inherit))",
          lineHeight: 1.25,
        },
        children: resolvedName,
      }),
      jsx("p", {
        className: "m-0 text-center leading-normal tracking-tight",
        style: {
          fontSize: "13px",
          color: "var(--ui-text-tertiary, var(--ui-text-muted-foreground, #6b7280))",
        },
        children: `\u4F60\u60F3\u8BA9${resolvedName}\u505A\u4EC0\u4E48\uFF1F`,
      }),
    ],
  });
}

const plugin_default = {
  id: "zermo-empty-hero",
  name: "\u65B0\u5EFA\u5BF9\u8BDD\u5934\u50CF\u6B22\u8FCE\u9875",
  description: "\u5728\u65B0\u5EFA\u5BF9\u8BDD\u7A7A\u767D\u9875\u663E\u793A\u5F53\u524D\u667A\u80FD\u4F53\u5934\u50CF\u4E0E\u6B22\u8FCE\u5B57\uFF0C\u5DF2\u6709\u5B98\u65B9\u5934\u50CF\u65F6\u81EA\u52A8\u907F\u8BA9\u3002",
  register(ctx) {
    ensureDedupStyle();
    // Pre-warm profile metadata cache right at app boot
    loadProfileMeta();
    ctx.register({
      id: "empty-hero",
      area: CHAT_EMPTY_AREA,
      data: {
        render: ({ sessionId }) => jsx(EmptyChatHero, { sessionId }),
      },
    });
    ctx.onDispose?.(() => {
      document.getElementById(STYLE_ID)?.remove();
    });
  },
};

export { plugin_default as default };
