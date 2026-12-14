// zermo-publish: 多账号独立后台工作台（精简版，移除自动发布与发布记录，专注独立账号登录与一键打开后台）
import { host, PALETTE_AREA, ROUTES_AREA, SIDEBAR_NAV_AREA, Codicon } from "@hermes/plugin-sdk";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";

var BASE = "http://127.0.0.1:3781";
var restCall = null;
function bindRest(rest) {
  restCall = rest;
}

var PROBE_TIMEOUT_MS = 1200;
var RETRY_MS = 2e3;
var STARTUP_WINDOW_MS = 3e4;

var PLATFORM_LABEL = {
  douyin: "\u6296\u97F3",
  wechat_channels: "\u89C6\u9891\u53F7",
  xiaohongshu: "\u5C0F\u7EA2\u4E66"
};
var PLATFORM_ORDER = ["douyin", "wechat_channels", "xiaohongshu"];

function platformLabel(platform) {
  return PLATFORM_LABEL[platform] ?? platform;
}

async function jsonRequest(path, init) {
  const response = await fetch(`${BASE}${path}`, init);
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.ok === false) {
    throw new Error(body?.error || `\u540E\u53F0\u670D\u52A1\u8FD4\u56DE ${response.status}`);
  }
  return body;
}

function postJson(path, payload) {
  return jsonRequest(path, {
    body: JSON.stringify(payload),
    headers: { "Content-Type": "application/json" },
    method: "POST"
  });
}

async function ensureZeroService() {
  try {
    await restCall?.("/ensure", { method: "POST" });
  } catch {
  }
}

function useZeroServer() {
  const [state, setState] = useState("checking");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const startedAt = Date.now();
    const check = async () => {
      await ensureZeroService();
      const controller = new AbortController();
      const deadline = window.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
      const up = await fetch(`${BASE}/health`, { signal: controller.signal }).then(
        (response) => response.ok,
        () => false
      );
      window.clearTimeout(deadline);
      if (!alive) return;
      if (up) {
        setState("up");
        return;
      }
      if (Date.now() - startedAt < STARTUP_WINDOW_MS) {
        setState("checking");
        timer = window.setTimeout(check, RETRY_MS);
        return;
      }
      setState("down");
    };
    void check();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [attempt]);
  const retry = useCallback(() => {
    setState("checking");
    setAttempt((value) => value + 1);
  }, []);
  return { retry, state };
}

function Section({ children, title, aside }) {
  return /* @__PURE__ */ jsxs("section", { className: "rounded-lg border border-(--ui-stroke-secondary) bg-(--ui-bg-elevated)", children: [
    /* @__PURE__ */ jsxs("header", { className: "flex h-10 items-center gap-2 border-b border-(--ui-stroke-secondary) px-3", children: [
      /* @__PURE__ */ jsx("h2", { className: "text-[0.8125rem] font-medium text-foreground", children: title }),
      aside ? /* @__PURE__ */ jsx("div", { className: "ml-auto flex items-center gap-2", children: aside }) : null
    ] }),
    /* @__PURE__ */ jsx("div", { className: "p-3", children })
  ] });
}

var pageCss = `
.zp-page { max-width: 72rem; }
.zp-tab::after { content: ''; position: absolute; left: 8px; right: 8px; bottom: 0; height: 2px; border-radius: 9999px; background: transparent; }
.zp-tab-active::after { background: var(--theme-primary, var(--ui-accent)); }
`;

function PageCss() {
  return /* @__PURE__ */ jsx("style", { children: pageCss });
}

function AccountCard({ account, loggingIn, removing, onLogin, onOpenBackend, onRemove, onCancelRemove }) {
  const isLoggedIn = account.loggedIn === true && !account.loginUnverified;
  const statusText = account.loggedIn === true && account.loginUnverified
    ? "\u767B\u5F55\u6001\u5F85\u6838\u5BF9"
    : account.loggedIn === true
    ? "\u5DF2\u767B\u5F55"
    : account.loggedIn === false
    ? "\u672A\u767B\u5F55"
    : "\u68C0\u6D4B\u4E2D\u2026";
  const dotColor = isLoggedIn
    ? "var(--ui-success, #3fb950)"
    : account.loggedIn === false
    ? "var(--ui-warning, #d29922)"
    : "var(--ui-text-tertiary)";

  return /* @__PURE__ */ jsxs("div", {
    className: "flex items-center gap-3 rounded-md border border-(--ui-stroke-secondary) bg-(--ui-surface-background) px-3 py-2.5 transition-colors hover:border-(--ui-stroke-tertiary)",
    children: [
      /* @__PURE__ */ jsx("span", {
        className: "grid size-9 shrink-0 place-items-center overflow-hidden rounded-full bg-(--ui-control-hover-background) text-xs font-medium text-(--ui-text-tertiary)",
        children: account.avatar
          ? /* @__PURE__ */ jsx("img", { alt: "", className: "size-full object-cover", referrerPolicy: "no-referrer", src: account.avatar })
          : (account.nickname || account.name || "?").slice(0, 1)
      }),
      /* @__PURE__ */ jsxs("div", { className: "min-w-0 flex-1", children: [
        /* @__PURE__ */ jsx("div", { className: "truncate text-xs font-medium text-foreground", children: account.nickname || account.name }),
        /* @__PURE__ */ jsxs("div", { className: "mt-0.5 flex items-center gap-1.5 text-[0.6875rem] text-(--ui-text-tertiary)", children: [
          /* @__PURE__ */ jsx("span", { className: "inline-block size-1.5 shrink-0 rounded-full", style: { backgroundColor: dotColor } }),
          /* @__PURE__ */ jsx("span", { children: statusText })
        ] })
      ] }),
      /* @__PURE__ */ jsxs("div", { className: "flex shrink-0 items-center gap-1.5", children: [
        !isLoggedIn && /* @__PURE__ */ jsx("button", {
          className: "inline-flex h-7 items-center rounded-md bg-primary px-2.5 text-[0.6875rem] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50",
          disabled: loggingIn,
          onClick: onLogin,
          type: "button",
          children: loggingIn ? "\u7B49\u5F85\u626B\u7801\u2026" : account.loginUnverified ? "\u91CD\u65B0\u767B\u5F55" : "\u626B\u7801\u767B\u5F55"
        }),
        /* @__PURE__ */ jsx("button", {
          className: isLoggedIn
            ? "inline-flex h-7 items-center rounded-md bg-primary px-3 text-[0.6875rem] font-medium text-primary-foreground transition-opacity hover:opacity-90"
            : "inline-flex h-7 items-center rounded-md border border-(--ui-stroke-secondary) px-2.5 text-[0.6875rem] text-(--ui-text-secondary) transition-colors hover:bg-(--ui-control-hover-background) hover:text-foreground",
          onClick: onOpenBackend,
          type: "button",
          children: "\u6253\u5F00\u540E\u53F0"
        }),
        /* @__PURE__ */ jsx("button", {
          className: `inline-flex h-7 items-center rounded-md px-2 text-[0.6875rem] transition-colors ${removing ? "" : "text-(--ui-text-tertiary) hover:bg-(--ui-control-hover-background) hover:text-foreground"}`,
          style: removing ? { backgroundColor: "color-mix(in srgb, var(--ui-danger, #f85149) 15%, transparent)", color: "var(--ui-danger, #f85149)" } : void 0,
          onBlur: onCancelRemove,
          onClick: onRemove,
          type: "button",
          children: removing ? "\u786E\u8BA4\u79FB\u9664" : "\u79FB\u9664"
        })
      ] })
    ]
  });
}

function ZeroPublishPage() {
  const { retry, state } = useZeroServer();
  const [view, setView] = useState("all");
  const [accounts, setAccounts] = useState([]);
  const [checkingLogin, setCheckingLogin] = useState(false);
  const [loggingIn, setLoggingIn] = useState(null);
  const [notice, setNotice] = useState(null);
  const [removing, setRemoving] = useState(null);

  const load = useCallback(async () => {
    const accountList = await jsonRequest("/accounts");
    setAccounts(accountList.accounts || []);
  }, []);

  const refreshLogin = useCallback(async () => {
    setCheckingLogin(true);
    try {
      const deep = await jsonRequest("/accounts?status=deep");
      setAccounts(deep.accounts || []);
    } catch {
    } finally {
      setCheckingLogin(false);
    }
  }, []);

  useEffect(() => {
    if (state !== "up") return;
    let alive = true;
    void load().catch((error) => {
      if (alive) setNotice({ ok: false, text: error instanceof Error ? error.message : String(error) });
    });
    return () => {
      alive = false;
    };
  }, [load, state]);

  const login = async (account) => {
    setLoggingIn(account.id);
    setNotice(null);
    try {
      const started = await postJson("/login/start", { id: account.id, mode: "login" });
      if (!started.ok || !started.loginId) {
        setNotice({ ok: false, text: started.error || "\u6253\u4E0D\u5F00\u767B\u5F55\u7A97\u53E3" });
        return;
      }
      setNotice({ ok: true, text: `\u5DF2\u6253\u5F00 ${platformLabel(account.platform)} \u767B\u5F55\u7A97\u53E3\uFF0C\u626B\u7801\u5B8C\u6210\u540E\u4F1A\u81EA\u52A8\u540C\u6B65\u72B6\u6001\u3002` });
      let stState = "waiting";
      while (stState === "waiting") {
        await new Promise((resolve) => window.setTimeout(resolve, 2e3));
        const st = await jsonRequest(`/login/status?loginId=${encodeURIComponent(started.loginId)}`);
        stState = st.state;
        if (stState !== "waiting") {
          if (st.result?.ok) {
            setNotice({ ok: true, text: `\u767B\u5F55\u6210\u529F\uFF1A${st.result.nickname || account.nickname || account.name}` });
          } else {
            setNotice({ ok: false, text: st.result?.error || "\u767B\u5F55\u672A\u5B8C\u6210" });
          }
        }
      }
      await load();
      await refreshLogin();
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : String(error) });
    } finally {
      setLoggingIn(null);
    }
  };

  const addAccount = async (platform) => {
    setNotice(null);
    try {
      const added = await postJson("/accounts/add", { platform, name: "\u5F85\u767B\u5F55" });
      await load();
      if (added.account) {
        void login(added.account);
      }
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : String(error) });
    }
  };

  const openBackend = async (account) => {
    setNotice(null);
    try {
      const result = await postJson("/login/start", { id: account.id, mode: "backend" });
      if (!result.ok) {
        throw new Error(result.error || "\u6253\u4E0D\u5F00\u540E\u53F0\u9875\u9762");
      }
      if (result.loginId) {
        const timer = window.setInterval(async () => {
          try {
            const st = await jsonRequest(`/login/status?loginId=${encodeURIComponent(result.loginId)}`);
            await load().catch(() => void 0);
            if (st.state !== "waiting") {
              window.clearInterval(timer);
              await refreshLogin().catch(() => void 0);
            }
          } catch {
            window.clearInterval(timer);
          }
        }, 4000);
      }
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : String(error) });
    }
  };

  const removeAccount = async (account) => {
    if (removing !== account.id) {
      setRemoving(account.id);
      return;
    }
    try {
      await postJson("/accounts/remove", { id: account.id });
      setRemoving(null);
      await load();
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : String(error) });
    }
  };

  const platformsToShow = useMemo(
    () => (view === "all" ? PLATFORM_ORDER : [view]),
    [view]
  );

  if (state !== "up") {
    return /* @__PURE__ */ jsx("div", { className: "relative flex h-full flex-col overflow-hidden bg-(--ui-surface-background)", children: /* @__PURE__ */ jsx("div", { className: "grid flex-1 place-items-center px-6", children: /* @__PURE__ */ jsxs("div", { className: "flex max-w-sm flex-col items-center gap-3 text-center", children: [
      /* @__PURE__ */ jsx("span", { className: "grid size-10 place-items-center rounded-full border border-(--ui-stroke-secondary) text-(--ui-text-tertiary)", children: /* @__PURE__ */ jsx(Codicon, { name: state === "checking" ? "loading" : "send", size: "1.15rem" }) }),
      /* @__PURE__ */ jsx("div", { className: "text-sm font-medium text-foreground", children: state === "checking" ? "\u6B63\u5728\u542F\u52A8\u8D26\u53F7\u540E\u53F0\u670D\u52A1\u2026" : "\u8D26\u53F7\u540E\u53F0\u670D\u52A1\u6CA1\u6709\u54CD\u5E94" }),
      /* @__PURE__ */ jsx("div", { className: "text-xs leading-relaxed text-muted-foreground", children: state === "checking" ? "\u6B63\u5728\u52A0\u8F7D\u591A\u8D26\u53F7\u72EC\u7ACB\u73AF\u5883\u2026" : "\u70B9\u4E0B\u9762\u7684\u91CD\u65B0\u8FDE\u63A5\uFF0C\u6216\u91CD\u542F\u4E00\u6B21 Hermes\u3002" }),
      state === "down" && /* @__PURE__ */ jsxs("button", {
        className: "mt-1 inline-flex h-8 items-center gap-1.5 rounded-md border border-(--ui-stroke-secondary) px-3 text-xs font-medium text-foreground transition-colors hover:bg-(--ui-control-hover-background)",
        onClick: retry,
        type: "button",
        children: [
          /* @__PURE__ */ jsx(Codicon, { name: "refresh", size: "0.8rem" }),
          "\u91CD\u65B0\u8FDE\u63A5"
        ]
      })
    ] }) }) });
  }

  const tabs = [
    { id: "all", label: `\u5168\u90E8\u8D26\u53F7 (${accounts.length})` },
    { id: "douyin", label: `\u6296\u97F3 (${accounts.filter((a) => a.platform === "douyin").length})` },
    { id: "wechat_channels", label: `\u89C6\u9891\u53F7 (${accounts.filter((a) => a.platform === "wechat_channels").length})` },
    { id: "xiaohongshu", label: `\u5C0F\u7EA2\u4E66 (${accounts.filter((a) => a.platform === "xiaohongshu").length})` }
  ];

  return /* @__PURE__ */ jsxs("div", { className: "relative flex h-full flex-col overflow-hidden bg-(--ui-surface-background)", children: [
    /* @__PURE__ */ jsx(PageCss, {}),
    /* @__PURE__ */ jsx("header", { className: "flex h-12 shrink-0 items-center gap-3 border-b border-(--ui-stroke-secondary) px-4", children: /* @__PURE__ */ jsxs("div", { className: "min-w-0", children: [
      /* @__PURE__ */ jsx("h1", { className: "text-[0.875rem] font-medium text-foreground", children: "\u53D1\u5E03\u4E2D\u5FC3" }),
      /* @__PURE__ */ jsx("p", { className: "truncate text-[0.6875rem] text-(--ui-text-tertiary)", children: "\u591A\u8D26\u53F7\u72EC\u7ACB\u540E\u53F0 \xB7 \u6BCF\u4E2A\u8D26\u53F7\u72EC\u7ACB\u7A97\u53E3\u4E0D\u4E32\u53F7\uFF0C\u767B\u5F55\u540E\u76F4\u63A5\u6253\u5F00\u540E\u53F0\u81EA\u5DF1\u53D1" })
    ] }) }),
    /* @__PURE__ */ jsxs("div", { className: "flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-(--ui-stroke-secondary) px-4", children: [
      tabs.map((tab) => /* @__PURE__ */ jsx("button", {
        className: `relative inline-flex h-full shrink-0 items-center px-2.5 text-[0.75rem] transition-colors ${view === tab.id ? "zp-tab zp-tab-active font-medium text-foreground" : "zp-tab text-(--ui-text-tertiary) hover:text-foreground"}`,
        onClick: () => setView(tab.id),
        type: "button",
        children: tab.label
      }, tab.id)),
      /* @__PURE__ */ jsx("div", { className: "ml-auto flex shrink-0 items-center gap-2 pl-2", children: /* @__PURE__ */ jsxs("button", {
        className: "inline-flex h-7 items-center gap-1.5 rounded-md border border-(--ui-stroke-secondary) px-2.5 text-[0.6875rem] text-(--ui-text-secondary) transition-colors hover:bg-(--ui-control-hover-background) hover:text-foreground",
        onClick: () => {
          void load().catch((error) => setNotice({ ok: false, text: String(error) }));
          void refreshLogin();
        },
        type: "button",
        children: [
          /* @__PURE__ */ jsx(Codicon, { className: checkingLogin ? "animate-spin" : "", name: checkingLogin ? "loading" : "refresh", size: "0.75rem" }),
          checkingLogin ? "\u6838\u5BF9\u4E2D\u2026" : "\u5237\u65B0\u72B6\u6001"
        ]
      }) })
    ] }),
    /* @__PURE__ */ jsx("div", { className: "flex-1 overflow-y-auto", children: /* @__PURE__ */ jsxs("div", { className: "zp-page mx-auto flex w-full flex-col gap-3 p-4", children: [
      notice && /* @__PURE__ */ jsxs("div", {
        className: "flex items-start gap-2 rounded-md border px-3 py-2 text-xs",
        style: {
          borderColor: notice.ok ? "color-mix(in srgb, var(--ui-success, #3fb950) 30%, transparent)" : "color-mix(in srgb, var(--ui-danger, #f85149) 30%, transparent)",
          backgroundColor: notice.ok ? "color-mix(in srgb, var(--ui-success, #3fb950) 10%, transparent)" : "color-mix(in srgb, var(--ui-danger, #f85149) 10%, transparent)",
          color: notice.ok ? "var(--ui-success, #3fb950)" : "var(--ui-danger, #f85149)"
        },
        children: [
          /* @__PURE__ */ jsx("span", { className: "min-w-0 flex-1 break-words", children: notice.text }),
          /* @__PURE__ */ jsx("button", { className: "shrink-0 opacity-60 hover:opacity-100", onClick: () => setNotice(null), type: "button", children: /* @__PURE__ */ jsx(Codicon, { name: "close", size: "0.75rem" }) })
        ]
      }),
      platformsToShow.map((platform) => {
        const list = accounts.filter((a) => a.platform === platform);
        return /* @__PURE__ */ jsx(Section, {
          aside: /* @__PURE__ */ jsxs("button", {
            className: "inline-flex h-6 items-center gap-1 rounded border border-(--ui-stroke-secondary) px-2 text-[0.6875rem] text-(--ui-text-secondary) transition-colors hover:bg-(--ui-control-hover-background) hover:text-foreground",
            onClick: () => void addAccount(platform),
            type: "button",
            children: [
              /* @__PURE__ */ jsx(Codicon, { name: "add", size: "0.7rem" }),
              `\u6DFB\u52A0${platformLabel(platform)}\u8D26\u53F7`
            ]
          }),
          title: `${platformLabel(platform)}\u8D26\u53F7 (${list.length})`,
          children: /* @__PURE__ */ jsxs("div", { className: "flex flex-col gap-2", children: [
            list.length === 0 && /* @__PURE__ */ jsxs("p", { className: "py-1 text-xs text-(--ui-text-tertiary)", children: [
              "\u8FD8\u6CA1\u6709\u6DFB\u52A0",
              platformLabel(platform),
              "\u8D26\u53F7\uFF0C\u70B9\u53F3\u4E0A\u89D2\u300C+\u6DFB\u52A0",
              platformLabel(platform),
              "\u8D26\u53F7\u300D\u5373\u53EF\u65B0\u5EFA\u72EC\u7ACB\u7A97\u53E3\u3002"
            ] }),
            list.map((account) => /* @__PURE__ */ jsx(AccountCard, {
              account,
              loggingIn: loggingIn === account.id,
              removing: removing === account.id,
              onLogin: () => void login(account),
              onOpenBackend: () => void openBackend(account),
              onRemove: () => void removeAccount(account),
              onCancelRemove: () => setRemoving(null)
            }, account.id))
          ] })
        }, platform);
      })
    ] }) })
  ] });
}

var PATH = "/publish";
var plugin_default = {
  id: "zermo-publish",
  name: "\u53D1\u5E03\u4E2D\u5FC3",
  description: "\u591A\u8D26\u53F7\u72EC\u7ACB\u540E\u53F0\u5DE5\u4F5C\u53F0\uFF1A\u6296\u97F3\u3001\u89C6\u9891\u53F7\u3001\u5C0F\u7EA2\u4E66\u5404\u8D26\u53F7\u72EC\u7ACB\u767B\u5F55\u4E0E\u4E00\u952E\u6253\u5F00\u540E\u53F0\u3002",
  register(ctx) {
    bindRest((path, init) => ctx.rest(path, init));
    ctx.onDispose?.(() => bindRest(null));
    ctx.registerMany([
      { id: "page", area: ROUTES_AREA, data: { path: PATH }, render: () => /* @__PURE__ */ jsx(ZeroPublishPage, {}) },
      { id: "nav", area: SIDEBAR_NAV_AREA, order: 45, data: { codicon: "send", label: "\u53D1\u5E03\u4E2D\u5FC3", path: PATH } },
      { id: "open", area: PALETTE_AREA, data: { id: "zermo-publish.open", label: "\u53D1\u5E03\u4E2D\u5FC3", keywords: ["publish", "\u53D1\u5E03", "\u6296\u97F3", "\u5C0F\u7EA2\u4E66", "\u89C6\u9891\u53F7", "\u8D26\u53F7"], run: () => host.navigate(PATH) } }
    ]);
  }
};
export {
  plugin_default as default
};
