// ../Hermes-Zero/app-v1/zermo/packages/zermo-publish/src/plugin.tsx
import { host, PALETTE_AREA, ROUTES_AREA, SIDEBAR_NAV_AREA } from "@hermes/plugin-sdk";

// ../Hermes-Zero/app-v1/zermo/packages/zermo-publish/src/page.tsx
import { Codicon } from "@hermes/plugin-sdk";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
var BASE = "http://127.0.0.1:3781";
var restCall = null;
function bindRest(rest) {
  restCall = rest;
}
var PROBE_TIMEOUT_MS = 1200;
var RETRY_MS = 2e3;
var STARTUP_WINDOW_MS = 3e4;
var JOB_POLL_MS = 2e3;
var PLATFORM_LABEL = {
  douyin: "\u6296\u97F3",
  wechat_channels: "\u89C6\u9891\u53F7",
  xiaohongshu: "\u5C0F\u7EA2\u4E66"
};
var PLATFORM_ORDER = ["douyin", "wechat_channels", "xiaohongshu"];
function platformLabel(platform) {
  return PLATFORM_LABEL[platform] ?? platform;
}
function jobTitle(job) {
  const first = job.targets[0]?.title?.trim();
  if (first) {
    return first;
  }
  const name = job.video?.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "");
  return name || "\u672A\u547D\u540D";
}
function formatTime(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("zh-CN", { day: "numeric", hour: "2-digit", minute: "2-digit", month: "numeric" });
}
function targetDone(target) {
  return ["published", "dry_run", "failed", "need_login", "unsupported"].includes(target.status);
}
function targetLabel(target) {
  if (target.status === "published") {
    return "\u5DF2\u53D1\u5E03";
  }
  if (target.status === "dry_run") {
    return "\u6F14\u7EC3\u901A\u8FC7";
  }
  if (target.status === "failed") {
    return "\u5931\u8D25";
  }
  if (target.status === "need_login") {
    return "\u9700\u91CD\u767B";
  }
  if (target.status === "unsupported") {
    return "\u4E0D\u53EF\u76F4\u8FDE";
  }
  if (target.status === "running") {
    return "\u53D1\u5E03\u4E2D";
  }
  return "\u7B49\u5F85";
}
async function jsonRequest(path, init) {
  const response = await fetch(`${BASE}${path}`, init);
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.ok === false) {
    throw new Error(body?.error || `\u53D1\u5E03\u670D\u52A1\u8FD4\u56DE ${response.status}`);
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
      if (!alive) {
        return;
      }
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
function Field({ children, label }) {
  return /* @__PURE__ */ jsxs("label", { className: "flex flex-col gap-1.5", children: [
    /* @__PURE__ */ jsx("span", { className: "text-[0.6875rem] font-medium tracking-wide text-(--ui-text-tertiary)", children: label }),
    children
  ] });
}
var inputClass = "h-8 w-full rounded-md border border-(--ui-stroke-secondary) bg-(--ui-surface-background) px-2.5 text-xs text-foreground outline-none placeholder:text-(--ui-text-tertiary) focus:border-(--ui-stroke-tertiary)";
function StatusDot({ status }) {
  const tone = status === "published" || status === "dry_run" ? "bg-emerald-500" : status === "failed" ? "bg-red-500" : status === "running" || status === "need_login" ? "bg-amber-400" : "bg-(--ui-text-tertiary)";
  return /* @__PURE__ */ jsx("span", { className: `inline-block size-1.5 shrink-0 rounded-full ${tone}` });
}
function AccountRow({
  account,
  checked,
  onLogin,
  onToggle,
  pending
}) {
  const known = account.loggedIn === true || account.loggedIn === false;
  return /* @__PURE__ */ jsxs("div", { className: "flex items-center gap-2 rounded-md px-1 py-1.5 transition-colors hover:bg-(--ui-control-hover-background)", children: [
    /* @__PURE__ */ jsx(
      "input",
      {
        checked,
        className: "size-3.5 shrink-0 accent-(--theme-primary)",
        onChange: onToggle,
        type: "checkbox"
      }
    ),
    /* @__PURE__ */ jsx("span", { className: "grid size-6 shrink-0 place-items-center overflow-hidden rounded-full bg-(--ui-control-hover-background) text-[0.625rem] text-(--ui-text-tertiary)", children: account.avatar ? /* @__PURE__ */ jsx("img", { alt: "", className: "size-full object-cover", referrerPolicy: "no-referrer", src: account.avatar }) : account.name.slice(0, 1) }),
    /* @__PURE__ */ jsx("span", { className: "min-w-0 flex-1 truncate text-xs text-foreground", children: account.nickname || account.name }),
    pending ? /* @__PURE__ */ jsx("span", { className: "shrink-0 text-[0.625rem] text-amber-500", children: "\u7B49\u5F85\u626B\u7801" }) : account.loggedIn === true && account.loginUnverified ? /* @__PURE__ */ jsx(
      "button",
      {
        className: "shrink-0 rounded px-1.5 py-0.5 text-[0.625rem] text-amber-500 transition-colors hover:bg-(--ui-control-hover-background)",
        onClick: onLogin,
        type: "button",
        children: "\u91CD\u65B0\u767B\u5F55"
      }
    ) : account.loggedIn === true ? /* @__PURE__ */ jsx("span", { className: "shrink-0 text-[0.625rem] text-emerald-500", children: "\u5DF2\u767B\u5F55" }) : known ? /* @__PURE__ */ jsx(
      "button",
      {
        className: "shrink-0 rounded px-1.5 py-0.5 text-[0.625rem] text-amber-500 transition-colors hover:bg-(--ui-control-hover-background)",
        onClick: onLogin,
        type: "button",
        children: "\u767B\u5F55"
      }
    ) : /* @__PURE__ */ jsx("span", { className: "shrink-0 text-[0.625rem] text-(--ui-text-tertiary)", children: "\u72B6\u6001\u672A\u77E5" })
  ] });
}
function ZeroPublishPage() {
  const { retry, state } = useZeroServer();
  const [view, setView] = useState("publish");
  const [accounts, setAccounts] = useState([]);
  const [stats, setStats] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [selected, setSelected] = useState(/* @__PURE__ */ new Set());
  const [video, setVideo] = useState(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dryRun, setDryRun] = useState(true);
  const [original, setOriginal] = useState(false);
  const [checkingLogin, setCheckingLogin] = useState(false);
  const [loggingIn, setLoggingIn] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [activeJob, setActiveJob] = useState(null);
  const [removing, setRemoving] = useState(null);
  const fileRef = useRef(null);
  const load = useCallback(async () => {
    const [accountList, jobList, statsResult] = await Promise.all([
      jsonRequest("/accounts"),
      jsonRequest("/jobs?limit=50"),
      jsonRequest("/stats")
    ]);
    setAccounts(accountList.accounts);
    setJobs(jobList.jobs);
    setStats(statsResult.stats);
  }, []);
  const refreshLogin = useCallback(async () => {
    setCheckingLogin(true);
    try {
      const deep = await jsonRequest("/accounts?status=deep");
      setAccounts(deep.accounts);
    } catch {
    } finally {
      setCheckingLogin(false);
    }
  }, []);
  useEffect(() => {
    if (state !== "up") {
      return;
    }
    let alive = true;
    void load().catch((error) => {
      if (alive) {
        setNotice({ ok: false, text: error instanceof Error ? error.message : String(error) });
      }
    });
    void refreshLogin();
    return () => {
      alive = false;
    };
  }, [load, refreshLogin, state]);
  useEffect(() => {
    if (!activeJob || activeJob.state === "finished") {
      return;
    }
    let alive = true;
    const timer = window.setInterval(() => {
      void jsonRequest(`/job?id=${encodeURIComponent(activeJob.jobId)}`).then(({ job }) => {
        if (alive) {
          setActiveJob(job);
        }
        if (job.state === "finished") {
          void load().catch(() => void 0);
        }
      }).catch(() => void 0);
    }, JOB_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [activeJob, load]);
  const grouped = useMemo(() => {
    const groups = /* @__PURE__ */ new Map();
    for (const account of accounts) {
      const list = groups.get(account.platform) ?? [];
      list.push(account);
      groups.set(account.platform, list);
    }
    return [...groups.entries()].sort(([a], [b]) => PLATFORM_ORDER.indexOf(a) - PLATFORM_ORDER.indexOf(b));
  }, [accounts]);
  const toggle = (id) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };
  const pickVideo = async (file) => {
    if (!file) {
      return;
    }
    const path = window.hermesDesktop?.getPathForFile(file) || "";
    if (!path) {
      setNotice({ ok: false, text: "\u8BFB\u4E0D\u5230\u8FD9\u4E2A\u6587\u4EF6\u7684\u672C\u5730\u8DEF\u5F84\uFF0C\u6362\u4E00\u4E2A\u6587\u4EF6\u8BD5\u8BD5\u3002" });
      return;
    }
    try {
      const probe = await postJson("/probe", { videoPath: path });
      setVideo(probe);
      if (!title) {
        setTitle(probe.name.replace(/\.[^.]+$/, ""));
      }
      setNotice(null);
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : String(error) });
    }
  };
  const publish = async (confirmed) => {
    if (!video || selected.size === 0) {
      return;
    }
    setBusy(true);
    try {
      const result = await postJson("/publish", {
        accountIds: [...selected],
        confirmPublish: confirmed,
        confirmText: confirmed ? "\u786E\u8BA4\u53D1\u5E03" : "",
        description,
        dryRun: !confirmed,
        original,
        title,
        videoPath: video.path
      });
      setConfirming(false);
      setConfirmText("");
      setNotice(null);
      setActiveJob(result.job);
      await load();
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };
  const login = async (account) => {
    setLoggingIn(account.id);
    setNotice(null);
    try {
      const started = await postJson("/login/start", { id: account.id });
      if (!started.ok || !started.loginId) {
        setNotice({ ok: false, text: started.error || "\u6253\u4E0D\u5F00\u767B\u5F55\u7A97\u53E3" });
        return;
      }
      setNotice({ ok: true, text: "\u5DF2\u6253\u5F00\u767B\u5F55\u7A97\u53E3\uFF0C\u626B\u7801\u6216\u767B\u5F55\u5B8C\u6210\u540E\u8FD9\u91CC\u4F1A\u81EA\u52A8\u5237\u65B0\u3002" });
      let state2 = "waiting";
      let detail = "";
      for (let i = 0; i < 300 && state2 === "waiting"; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2e3));
        const status = await jsonRequest(
          `/login/status?loginId=${encodeURIComponent(started.loginId)}`
        );
        state2 = status.state;
        detail = status.result?.error || "";
      }
      if (state2 !== "done") {
        setNotice({ ok: false, text: detail || "\u767B\u5F55\u6CA1\u6709\u5B8C\u6210" });
        return;
      }
      setNotice({ ok: true, text: "\u767B\u5F55\u597D\u4E86\u3002" });
      await load();
      await refreshLogin();
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : String(error) });
    } finally {
      setLoggingIn(null);
    }
  };
  const addAccount = async (platform) => {
    try {
      await postJson("/accounts/add", { platform });
      await load();
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : String(error) });
    }
  };
  const openBackend = async (account) => {
    try {
      const result = await postJson("/login/start", { id: account.id });
      if (!result.ok) {
        throw new Error(result.error || "\u6253\u4E0D\u5F00\u540E\u53F0\u9875\u9762");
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
      setSelected((previous) => {
        const next = new Set(previous);
        next.delete(account.id);
        return next;
      });
      await load();
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : String(error) });
    }
  };
  const startClicked = () => {
    if (!dryRun) {
      setConfirming(true);
      return;
    }
    void publish(false);
  };
  if (state !== "up") {
    return /* @__PURE__ */ jsx("div", { className: "relative flex h-full flex-col overflow-hidden bg-(--ui-surface-background)", children: /* @__PURE__ */ jsx("div", { className: "grid flex-1 place-items-center px-6", children: /* @__PURE__ */ jsxs("div", { className: "flex max-w-sm flex-col items-center gap-3 text-center", children: [
      /* @__PURE__ */ jsx("span", { className: "grid size-10 place-items-center rounded-full border border-(--ui-stroke-secondary) text-(--ui-text-tertiary)", children: /* @__PURE__ */ jsx(Codicon, { name: state === "checking" ? "loading" : "send", size: "1.15rem" }) }),
      /* @__PURE__ */ jsx("div", { className: "text-sm font-medium text-foreground", children: state === "checking" ? "\u6B63\u5728\u542F\u52A8\u53D1\u5E03\u670D\u52A1\u2026" : "\u53D1\u5E03\u670D\u52A1\u6CA1\u6709\u54CD\u5E94" }),
      /* @__PURE__ */ jsx("div", { className: "text-xs leading-relaxed text-muted-foreground", children: state === "checking" ? "\u8D26\u53F7\u3001\u4E0A\u4F20\u548C\u5E73\u53F0\u767B\u5F55\u90FD\u7531\u5E94\u7528\u81EA\u5E26\u7684\u53D1\u5E03\u670D\u52A1\u5904\u7406\u3002" : "\u5B83\u662F\u968F Hermes \u4E00\u8D77\u542F\u52A8\u7684\u540E\u53F0\u670D\u52A1\u3002\u91CD\u542F\u4E00\u6B21 Hermes\uFF0C\u6216\u70B9\u4E0B\u9762\u7684\u91CD\u65B0\u8FDE\u63A5\u3002" }),
      state === "down" && /* @__PURE__ */ jsxs(
        "button",
        {
          className: "mt-1 inline-flex h-8 items-center gap-1.5 rounded-md border border-(--ui-stroke-secondary) px-3 text-xs font-medium text-foreground transition-colors hover:bg-(--ui-control-hover-background)",
          onClick: retry,
          type: "button",
          children: [
            /* @__PURE__ */ jsx(Codicon, { name: "refresh", size: "0.8rem" }),
            "\u91CD\u65B0\u8FDE\u63A5"
          ]
        }
      )
    ] }) }) });
  }
  const videoLine = video ? `${video.name} \xB7 ${video.sizeMB ?? 0} MB${video.durationSec ? ` \xB7 ${video.durationSec.toFixed(1)}s` : ""}${video.width ? ` \xB7 ${video.width}\xD7${video.height}` : ""}` : "";
  const tabs = [
    { id: "publish", label: "\u53D1\u5E03\u53F0" },
    { id: "douyin", label: "\u6296\u97F3\u8D26\u53F7" },
    { id: "wechat_channels", label: "\u89C6\u9891\u53F7\u8D26\u53F7" },
    { id: "xiaohongshu", label: "\u5C0F\u7EA2\u4E66\u8D26\u53F7" },
    { id: "history", label: "\u53D1\u5E03\u8BB0\u5F55" }
  ];
  const platformAccounts = view === "publish" || view === "history" ? [] : accounts.filter((a) => a.platform === view);
  const jobProgress = activeJob ? {
    done: activeJob.targets.filter(targetDone).length,
    finished: activeJob.state === "finished",
    total: activeJob.targets.length
  } : null;
  return /* @__PURE__ */ jsxs("div", { className: "relative flex h-full flex-col overflow-hidden bg-(--ui-surface-background)", children: [
    /* @__PURE__ */ jsx("header", { className: "flex h-12 shrink-0 items-center gap-3 border-b border-(--ui-stroke-secondary) px-4", children: /* @__PURE__ */ jsxs("div", { className: "min-w-0", children: [
      /* @__PURE__ */ jsx("h1", { className: "text-[0.875rem] font-medium text-foreground", children: "\u53D1\u5E03\u4E2D\u5FC3" }),
      /* @__PURE__ */ jsx("p", { className: "truncate text-[0.6875rem] text-(--ui-text-tertiary)", children: "\u89C6\u9891\u3001\u6587\u6848\u548C\u8D26\u53F7\uFF0C\u4E00\u6B21\u5206\u53D1\u5230\u6296\u97F3\u3001\u89C6\u9891\u53F7\u3001\u5C0F\u7EA2\u4E66" })
    ] }) }),
    /* @__PURE__ */ jsxs("div", { className: "flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-(--ui-stroke-secondary) px-4", children: [
      tabs.map((tab) => /* @__PURE__ */ jsx(
        "button",
        {
          className: `relative inline-flex h-full shrink-0 items-center px-2 text-[0.75rem] transition-colors ${view === tab.id ? "text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-(--theme-primary)" : "text-(--ui-text-tertiary) hover:text-foreground"}`,
          onClick: () => setView(tab.id),
          type: "button",
          children: tab.label
        },
        tab.id
      )),
      /* @__PURE__ */ jsx("div", { className: "ml-auto flex shrink-0 items-center gap-2 pl-2", children: /* @__PURE__ */ jsxs(
        "button",
        {
          className: "inline-flex h-7 items-center gap-1.5 rounded-md border border-(--ui-stroke-secondary) px-2 text-[0.6875rem] text-(--ui-text-secondary) transition-colors hover:bg-(--ui-control-hover-background) hover:text-foreground",
          onClick: () => {
            void load().catch((error) => setNotice({ ok: false, text: String(error) }));
            void refreshLogin();
          },
          type: "button",
          children: [
            /* @__PURE__ */ jsx(Codicon, { name: "refresh", size: "0.75rem" }),
            "\u5237\u65B0"
          ]
        }
      ) })
    ] }),
    /* @__PURE__ */ jsx("div", { className: "flex-1 overflow-y-auto", children: /* @__PURE__ */ jsxs("div", { className: "mx-auto flex w-full max-w-[min(100%,110rem)] flex-col gap-3 p-4 2xl:px-8", children: [
      notice && /* @__PURE__ */ jsxs(
        "div",
        {
          className: `flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${notice.ok ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400" : "border-red-500/30 bg-red-500/10 text-red-400"}`,
          children: [
            /* @__PURE__ */ jsx("span", { className: "min-w-0 flex-1 break-words", children: notice.text }),
            /* @__PURE__ */ jsx("button", { className: "shrink-0 opacity-60 hover:opacity-100", onClick: () => setNotice(null), type: "button", children: /* @__PURE__ */ jsx(Codicon, { name: "close", size: "0.75rem" }) })
          ]
        }
      ),
      view === "publish" && /* @__PURE__ */ jsxs(Fragment, { children: [
        stats && /* @__PURE__ */ jsx("div", { className: "grid grid-cols-2 gap-2 md:grid-cols-4", children: [
          ["\u53D1\u5E03\u4EFB\u52A1", String(stats.totalJobs)],
          ["\u6210\u529F\u63A8\u9001", String(stats.okPushes)],
          ["\u5931\u8D25\u63A8\u9001", String(stats.failedPushes)],
          ["\u6210\u529F\u7387", `${stats.successRate}%`]
        ].map(([label, value]) => /* @__PURE__ */ jsxs(
          "div",
          {
            className: "flex items-baseline justify-between rounded-lg border border-(--ui-stroke-secondary) bg-(--ui-bg-elevated) px-3 py-2",
            children: [
              /* @__PURE__ */ jsx("span", { className: "text-[0.6875rem] text-(--ui-text-tertiary)", children: label }),
              /* @__PURE__ */ jsx("span", { className: "text-sm font-medium tabular-nums text-foreground", children: value })
            ]
          },
          label
        )) }),
        /* @__PURE__ */ jsxs("div", { className: "grid gap-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]", children: [
          /* @__PURE__ */ jsx(Section, { title: "\u53D1\u5E03\u53F0", children: /* @__PURE__ */ jsxs("div", { className: "flex flex-col gap-3", children: [
            /* @__PURE__ */ jsxs("div", { children: [
              /* @__PURE__ */ jsx("span", { className: "mb-1.5 block text-[0.6875rem] font-medium tracking-wide text-(--ui-text-tertiary)", children: "\u89C6\u9891" }),
              /* @__PURE__ */ jsx(
                "input",
                {
                  accept: "video/*,.mp4,.mov,.m4v",
                  className: "hidden",
                  onChange: (event) => {
                    void pickVideo(event.target.files?.[0]);
                    event.target.value = "";
                  },
                  ref: fileRef,
                  type: "file"
                }
              ),
              video ? /* @__PURE__ */ jsxs("div", { className: "flex items-center gap-2 rounded-md border border-(--ui-stroke-secondary) bg-(--ui-surface-background) px-3 py-2", children: [
                /* @__PURE__ */ jsx(Codicon, { name: "file-media", size: "0.95rem" }),
                /* @__PURE__ */ jsx("span", { className: "min-w-0 flex-1 truncate text-xs text-foreground", title: videoLine, children: videoLine }),
                /* @__PURE__ */ jsx(
                  "button",
                  {
                    className: "shrink-0 text-[0.6875rem] text-(--ui-text-tertiary) hover:text-foreground",
                    onClick: () => {
                      setVideo(null);
                      fileRef.current?.click();
                    },
                    type: "button",
                    children: "\u6362\u4E00\u4E2A"
                  }
                )
              ] }) : /* @__PURE__ */ jsxs(
                "button",
                {
                  className: "flex w-full items-center justify-center gap-2 rounded-md border border-dashed border-(--ui-stroke-secondary) bg-(--ui-surface-background) px-3 py-6 text-xs text-(--ui-text-tertiary) transition-colors hover:border-(--ui-stroke-tertiary) hover:text-foreground",
                  onClick: () => fileRef.current?.click(),
                  type: "button",
                  children: [
                    /* @__PURE__ */ jsx(Codicon, { name: "cloud-upload", size: "1rem" }),
                    "\u9009\u62E9\u8981\u5206\u53D1\u7684\u89C6\u9891 \xB7 MP4 / MOV"
                  ]
                }
              )
            ] }),
            /* @__PURE__ */ jsx(Field, { label: "\u6807\u9898", children: /* @__PURE__ */ jsx(
              "input",
              {
                className: inputClass,
                onChange: (event) => setTitle(event.target.value),
                placeholder: "\u4E00\u53E5\u8BDD\u70B9\u51FA\u8FD9\u6761\u89C6\u9891\u7684\u770B\u70B9",
                value: title
              }
            ) }),
            /* @__PURE__ */ jsx(Field, { label: "\u7B80\u4ECB / \u6B63\u6587", children: /* @__PURE__ */ jsx(
              "textarea",
              {
                className: `${inputClass} h-24 resize-none py-2 leading-relaxed`,
                onChange: (event) => setDescription(event.target.value),
                placeholder: "\u6B63\u6587\u76F4\u63A5\u5199\uFF0C\u8BDD\u9898\u7528 #\u8BDD\u9898 \u8DDF\u5728\u91CC\u9762",
                value: description
              }
            ) }),
            /* @__PURE__ */ jsxs("div", { className: "flex items-center gap-3", children: [
              /* @__PURE__ */ jsx(
                "button",
                {
                  "aria-pressed": original,
                  className: `relative h-5 w-9 shrink-0 rounded-full transition-colors ${original ? "bg-(--theme-primary)" : "bg-(--ui-stroke-tertiary)"}`,
                  onClick: () => setOriginal((value) => !value),
                  type: "button",
                  children: /* @__PURE__ */ jsx(
                    "span",
                    {
                      className: `absolute top-0.5 size-4 rounded-full bg-white transition-[left] ${original ? "left-[1.125rem]" : "left-0.5"}`
                    }
                  )
                }
              ),
              /* @__PURE__ */ jsx("span", { className: "min-w-0 flex-1 text-[0.6875rem] leading-relaxed text-(--ui-text-tertiary)", children: "\u539F\u521B\u58F0\u660E\uFF1A\u89C6\u9891\u53F7\u3001\u5C0F\u7EA2\u4E66\u76F4\u8FDE\u90FD\u4F1A\u5E26\u4E0A\uFF08\u5C0F\u7EA2\u4E66\u8981\u89C6\u9891\u6EE1 10 \u79D2\u3001\u8D26\u53F7\u6709\u539F\u521B\u6743\u9650\uFF09" })
            ] }),
            /* @__PURE__ */ jsxs("div", { className: "flex items-center gap-3 border-t border-(--ui-stroke-secondary) pt-3", children: [
              /* @__PURE__ */ jsx(
                "button",
                {
                  "aria-pressed": dryRun,
                  className: `relative h-5 w-9 shrink-0 rounded-full transition-colors ${dryRun ? "bg-(--theme-primary)" : "bg-(--ui-stroke-tertiary)"}`,
                  onClick: () => setDryRun((value) => !value),
                  type: "button",
                  children: /* @__PURE__ */ jsx(
                    "span",
                    {
                      className: `absolute top-0.5 size-4 rounded-full bg-white transition-[left] ${dryRun ? "left-[1.125rem]" : "left-0.5"}`
                    }
                  )
                }
              ),
              /* @__PURE__ */ jsx("span", { className: "min-w-0 flex-1 text-[0.6875rem] leading-relaxed text-(--ui-text-tertiary)", children: dryRun ? "\u6F14\u7EC3\u6A21\u5F0F\uFF1A\u4F1A\u8D70\u5B8C\u6574\u6D41\u7A0B\uFF0C\u4F46\u4E0D\u4F1A\u771F\u7684\u53D1\u5230\u5E73\u53F0" : "\u771F\u53D1\u6A21\u5F0F\uFF1A\u4F1A\u76F4\u63A5\u53D1\u5230\u6240\u9009\u8D26\u53F7" }),
              /* @__PURE__ */ jsxs("span", { className: "shrink-0 text-[0.6875rem] text-(--ui-text-tertiary)", children: [
                "\u5DF2\u9009 ",
                selected.size,
                " \u4E2A\u8D26\u53F7"
              ] }),
              /* @__PURE__ */ jsxs(
                "button",
                {
                  className: "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40",
                  disabled: busy || !video || selected.size === 0,
                  onClick: startClicked,
                  type: "button",
                  children: [
                    /* @__PURE__ */ jsx(Codicon, { name: dryRun ? "play" : "send", size: "0.8rem" }),
                    busy ? "\u63D0\u4EA4\u4E2D\u2026" : dryRun ? "\u6F14\u7EC3\u53D1\u5E03" : "\u5F00\u59CB\u53D1\u5E03"
                  ]
                }
              )
            ] })
          ] }) }),
          /* @__PURE__ */ jsxs("div", { className: "flex flex-col gap-3", children: [
            /* @__PURE__ */ jsx(
              Section,
              {
                aside: /* @__PURE__ */ jsx("span", { className: "flex items-center gap-1.5 text-[0.625rem] text-(--ui-text-tertiary)", children: checkingLogin ? /* @__PURE__ */ jsxs(Fragment, { children: [
                  /* @__PURE__ */ jsx(Codicon, { className: "animate-spin", name: "loading", size: "0.7rem" }),
                  "\u6838\u5BF9\u767B\u5F55\u4E2D"
                ] }) : `\u5DF2\u9009 ${selected.size}` }),
                title: "\u5206\u53D1\u76EE\u6807",
                children: /* @__PURE__ */ jsxs("div", { className: "flex flex-col gap-3", children: [
                  grouped.length === 0 && /* @__PURE__ */ jsx("p", { className: "text-xs text-(--ui-text-tertiary)", children: "\u8FD8\u6CA1\u6709\u63A5\u5165\u5E73\u53F0\u8D26\u53F7\u3002" }),
                  grouped.map(([platform, rows]) => /* @__PURE__ */ jsxs("div", { children: [
                    /* @__PURE__ */ jsxs("div", { className: "mb-1 flex items-center justify-between", children: [
                      /* @__PURE__ */ jsx("span", { className: "text-[0.625rem] font-medium tracking-wide text-(--ui-text-tertiary)", children: platformLabel(platform) }),
                      /* @__PURE__ */ jsx(
                        "button",
                        {
                          className: "text-[0.625rem] text-(--ui-text-tertiary) hover:text-foreground",
                          onClick: () => setSelected((previous) => {
                            const next = new Set(previous);
                            const allChosen = rows.every((row) => next.has(row.id));
                            rows.forEach((row) => allChosen ? next.delete(row.id) : next.add(row.id));
                            return next;
                          }),
                          type: "button",
                          children: rows.every((row) => selected.has(row.id)) ? "\u5168\u4E0D\u9009" : "\u5168\u9009"
                        }
                      )
                    ] }),
                    rows.map((account) => /* @__PURE__ */ jsx(
                      AccountRow,
                      {
                        account,
                        checked: selected.has(account.id),
                        onLogin: () => void login(account),
                        onToggle: () => toggle(account.id),
                        pending: loggingIn === account.id
                      },
                      account.id
                    ))
                  ] }, platform))
                ] })
              }
            ),
            activeJob && jobProgress && /* @__PURE__ */ jsx(
              Section,
              {
                aside: /* @__PURE__ */ jsx("span", { className: "text-[0.625rem] text-(--ui-text-tertiary)", children: jobProgress.finished ? "\u5DF2\u5B8C\u6210" : `${jobProgress.done}/${jobProgress.total}` }),
                title: jobProgress.finished ? "\u53D1\u5E03\u5B8C\u6210" : "\u6B63\u5728\u53D1\u5E03",
                children: /* @__PURE__ */ jsxs("div", { className: "flex flex-col gap-2", children: [
                  /* @__PURE__ */ jsxs("div", { className: "flex items-center gap-2", children: [
                    /* @__PURE__ */ jsx("span", { className: "min-w-0 flex-1 truncate text-xs text-foreground", children: jobTitle(activeJob) }),
                    !jobProgress.finished && /* @__PURE__ */ jsx(Codicon, { className: "animate-spin text-(--ui-text-tertiary)", name: "loading", size: "0.8rem" }),
                    /* @__PURE__ */ jsx(
                      "button",
                      {
                        className: "text-(--ui-text-tertiary) hover:text-foreground",
                        onClick: () => setActiveJob(null),
                        title: "\u6536\u8D77",
                        type: "button",
                        children: /* @__PURE__ */ jsx(Codicon, { name: "close", size: "0.75rem" })
                      }
                    )
                  ] }),
                  /* @__PURE__ */ jsx("div", { className: "h-1 overflow-hidden rounded-full bg-(--ui-stroke-secondary)", children: /* @__PURE__ */ jsx(
                    "div",
                    {
                      className: "h-full rounded-full bg-(--theme-primary) transition-[width] duration-500",
                      style: {
                        width: `${jobProgress.total ? Math.round(jobProgress.done / jobProgress.total * 100) : 5}%`
                      }
                    }
                  ) }),
                  /* @__PURE__ */ jsx("div", { className: "flex flex-col gap-1", children: activeJob.targets.map((target) => /* @__PURE__ */ jsxs("div", { className: "flex flex-col gap-0.5", children: [
                    /* @__PURE__ */ jsxs("div", { className: "flex items-center gap-2 text-[0.6875rem] text-(--ui-text-tertiary)", children: [
                      /* @__PURE__ */ jsx(StatusDot, { status: target.status }),
                      /* @__PURE__ */ jsxs("span", { className: "min-w-0 flex-1 truncate", children: [
                        target.platformLabel || platformLabel(target.platform),
                        " \xB7 ",
                        target.account
                      ] }),
                      /* @__PURE__ */ jsx(
                        "span",
                        {
                          className: target.status === "failed" ? "shrink-0 text-red-400" : target.status === "ok" ? "shrink-0 text-emerald-500" : "shrink-0",
                          children: targetLabel(target)
                        }
                      )
                    ] }),
                    target.step && target.status !== "published" && target.status !== "dry_run" ? /* @__PURE__ */ jsx(
                      "span",
                      {
                        className: `pl-4 text-[0.625rem] leading-relaxed ${target.status === "failed" || target.status === "need_login" ? "text-red-400" : "text-(--ui-text-tertiary)"}`,
                        children: target.step
                      }
                    ) : null,
                    target.hint ? /* @__PURE__ */ jsx("span", { className: "pl-4 text-[0.625rem] leading-relaxed text-amber-500/90", children: target.hint }) : null,
                    (target.warnings || []).map((warning) => /* @__PURE__ */ jsx("span", { className: "pl-4 text-[0.625rem] leading-relaxed text-amber-500/90", children: warning }, warning))
                  ] }, `${target.platform}-${target.account}`)) })
                ] })
              }
            )
          ] })
        ] })
      ] }),
      (view === "douyin" || view === "wechat_channels" || view === "xiaohongshu") && /* @__PURE__ */ jsx(
        Section,
        {
          aside: /* @__PURE__ */ jsxs("span", { className: "text-[0.625rem] text-(--ui-text-tertiary)", children: [
            platformAccounts.length,
            " \u4E2A\u8D26\u53F7"
          ] }),
          title: `${platformLabel(view)}\u8D26\u53F7`,
          children: /* @__PURE__ */ jsxs("div", { className: "flex flex-col gap-3", children: [
            /* @__PURE__ */ jsxs("div", { className: "flex flex-col gap-1", children: [
              platformAccounts.length === 0 && /* @__PURE__ */ jsxs("p", { className: "text-xs text-(--ui-text-tertiary)", children: [
                "\u8FD8\u6CA1\u6709\u6DFB\u52A0",
                platformLabel(view),
                "\u8D26\u53F7\u3002"
              ] }),
              platformAccounts.map((account) => /* @__PURE__ */ jsxs(
                "div",
                {
                  className: "flex items-center gap-2.5 rounded-md border border-(--ui-stroke-secondary) px-3 py-2",
                  children: [
                    /* @__PURE__ */ jsx("span", { className: "grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-(--ui-control-hover-background) text-xs text-(--ui-text-tertiary)", children: account.avatar ? /* @__PURE__ */ jsx(
                      "img",
                      {
                        alt: "",
                        className: "size-full object-cover",
                        referrerPolicy: "no-referrer",
                        src: account.avatar
                      }
                    ) : account.name.slice(0, 1) }),
                    /* @__PURE__ */ jsxs("div", { className: "min-w-0 flex-1", children: [
                      /* @__PURE__ */ jsx("div", { className: "truncate text-xs text-foreground", children: account.nickname || account.name }),
                      /* @__PURE__ */ jsx("div", { className: "text-[0.625rem] text-(--ui-text-tertiary)", children: account.loggedIn === true && account.loginUnverified ? "\u767B\u5F55\u6001\u5F85\u6838\u5BF9" : account.loggedIn === true ? "\u5DF2\u767B\u5F55" : account.loggedIn === false ? "\u672A\u767B\u5F55" : "\u767B\u5F55\u6001\u5F85\u6838\u5BF9" })
                    ] }),
                    (account.loggedIn !== true || account.loginUnverified) && /* @__PURE__ */ jsx(
                      "button",
                      {
                        className: "shrink-0 rounded-md border border-(--ui-stroke-secondary) px-2 py-1 text-[0.625rem] text-(--ui-text-secondary) hover:bg-(--ui-control-hover-background) hover:text-foreground disabled:opacity-50",
                        disabled: loggingIn === account.id,
                        onClick: () => void login(account),
                        type: "button",
                        children: loggingIn === account.id ? "\u7B49\u5F85\u626B\u7801\u2026" : account.loginUnverified ? "\u91CD\u65B0\u767B\u5F55" : "\u767B\u5F55"
                      }
                    ),
                    /* @__PURE__ */ jsx(
                      "button",
                      {
                        className: "shrink-0 rounded-md border border-(--ui-stroke-secondary) px-2 py-1 text-[0.625rem] text-(--ui-text-secondary) hover:bg-(--ui-control-hover-background) hover:text-foreground",
                        onClick: () => void openBackend(account),
                        type: "button",
                        children: "\u6253\u5F00\u540E\u53F0"
                      }
                    ),
                    /* @__PURE__ */ jsx(
                      "button",
                      {
                        className: `shrink-0 rounded-md px-2 py-1 text-[0.625rem] transition-colors ${removing === account.id ? "bg-red-500/15 text-red-400" : "text-(--ui-text-tertiary) hover:bg-(--ui-control-hover-background) hover:text-foreground"}`,
                        onBlur: () => setRemoving(null),
                        onClick: () => void removeAccount(account),
                        type: "button",
                        children: removing === account.id ? "\u786E\u8BA4\u79FB\u9664" : "\u79FB\u9664"
                      }
                    )
                  ]
                },
                account.id
              ))
            ] }),
            /* @__PURE__ */ jsxs("div", { className: "flex items-center gap-2 border-t border-(--ui-stroke-secondary) pt-3", children: [
              /* @__PURE__ */ jsxs(
                "button",
                {
                  className: "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-(--ui-stroke-secondary) px-3 text-xs text-(--ui-text-secondary) hover:bg-(--ui-control-hover-background) hover:text-foreground",
                  onClick: () => void addAccount(view),
                  type: "button",
                  children: [
                    /* @__PURE__ */ jsx(Codicon, { name: "add", size: "0.75rem" }),
                    "\u6DFB\u52A0\u8D26\u53F7"
                  ]
                }
              ),
              /* @__PURE__ */ jsx("span", { className: "text-[0.625rem] leading-relaxed text-(--ui-text-tertiary)", children: "\u76F4\u63A5\u6DFB\u52A0\uFF0C\u767B\u5F55\u540E\u81EA\u52A8\u7528\u5E73\u53F0\u8D26\u53F7\u7684\u540D\u5B57\u548C\u5934\u50CF\uFF1B\u8D26\u53F7\u548C\u767B\u5F55\u72B6\u6001\u90FD\u7559\u5728 Hermes \u91CC\u3002" })
            ] })
          ] })
        }
      ),
      view === "history" && /* @__PURE__ */ jsx(
        Section,
        {
          aside: /* @__PURE__ */ jsxs("span", { className: "text-[0.625rem] text-(--ui-text-tertiary)", children: [
            jobs.length,
            " \u6761"
          ] }),
          title: "\u53D1\u5E03\u8BB0\u5F55",
          children: /* @__PURE__ */ jsxs("div", { className: "flex flex-col gap-2", children: [
            jobs.length === 0 && /* @__PURE__ */ jsx("p", { className: "text-xs text-(--ui-text-tertiary)", children: "\u8FD8\u6CA1\u6709\u53D1\u5E03\u8BB0\u5F55\u3002" }),
            jobs.map((job) => /* @__PURE__ */ jsxs("div", { className: "rounded-md border border-(--ui-stroke-secondary) px-3 py-2", children: [
              /* @__PURE__ */ jsxs("div", { className: "flex items-center gap-2", children: [
                /* @__PURE__ */ jsx("span", { className: "min-w-0 flex-1 truncate text-xs text-foreground", children: jobTitle(job) }),
                /* @__PURE__ */ jsx("span", { className: "shrink-0 text-[0.625rem] text-(--ui-text-tertiary)", children: formatTime(job.createdAt) })
              ] }),
              /* @__PURE__ */ jsx("div", { className: "mt-1 flex flex-wrap items-center gap-x-3 gap-y-1", children: job.targets.map((target) => /* @__PURE__ */ jsxs(
                "span",
                {
                  className: "inline-flex items-center gap-1 text-[0.625rem] text-(--ui-text-tertiary)",
                  title: [target.step || target.status, ...target.warnings || []].join("\n"),
                  children: [
                    /* @__PURE__ */ jsx(StatusDot, { status: target.status }),
                    target.platformLabel || platformLabel(target.platform),
                    " \xB7 ",
                    target.account,
                    target.dryRun ? " \xB7 \u6F14\u7EC3" : ""
                  ]
                },
                `${job.jobId}-${target.platform}-${target.account}`
              )) })
            ] }, job.jobId))
          ] })
        }
      )
    ] }) }),
    confirming && /* @__PURE__ */ jsx("div", { className: "absolute inset-0 z-50 grid place-items-center bg-black/45 p-6", children: /* @__PURE__ */ jsxs("div", { className: "w-full max-w-sm rounded-lg border border-(--ui-stroke-secondary) bg-(--ui-bg-elevated) p-4 shadow-xl", children: [
      /* @__PURE__ */ jsx("div", { className: "text-sm font-medium text-foreground", children: "\u786E\u8BA4\u771F\u53D1\uFF1F" }),
      /* @__PURE__ */ jsxs("p", { className: "mt-1 text-xs leading-relaxed text-(--ui-text-tertiary)", children: [
        "\u8FD9\u6761\u89C6\u9891\u4F1A\u76F4\u63A5\u53D1\u5230\u5DF2\u9009\u7684 ",
        selected.size,
        " \u4E2A\u8D26\u53F7\u3002\u8F93\u5165\u300C\u786E\u8BA4\u53D1\u5E03\u300D\u7EE7\u7EED\u3002"
      ] }),
      /* @__PURE__ */ jsx(
        "input",
        {
          autoFocus: true,
          className: `${inputClass} mt-3`,
          onChange: (event) => setConfirmText(event.target.value),
          placeholder: "\u786E\u8BA4\u53D1\u5E03",
          value: confirmText
        }
      ),
      /* @__PURE__ */ jsxs("div", { className: "mt-3 flex justify-end gap-2", children: [
        /* @__PURE__ */ jsx(
          "button",
          {
            className: "inline-flex h-8 items-center rounded-md border border-(--ui-stroke-secondary) px-3 text-xs text-(--ui-text-secondary) hover:bg-(--ui-control-hover-background)",
            onClick: () => {
              setConfirming(false);
              setConfirmText("");
            },
            type: "button",
            children: "\u53D6\u6D88"
          }
        ),
        /* @__PURE__ */ jsx(
          "button",
          {
            className: "inline-flex h-8 items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-40",
            disabled: busy || confirmText.trim() !== "\u786E\u8BA4\u53D1\u5E03",
            onClick: () => void publish(true),
            type: "button",
            children: "\u786E\u8BA4\u53D1\u5E03"
          }
        )
      ] })
    ] }) })
  ] });
}

// ../Hermes-Zero/app-v1/zermo/packages/zermo-publish/src/plugin.tsx
import { jsx as jsx2 } from "react/jsx-runtime";
var PATH = "/publish";
var plugin_default = {
  id: "zermo-publish",
  name: "\u53D1\u5E03\u4E2D\u5FC3",
  description: "\u8D26\u53F7\u3001\u4E0A\u4F20\u3001\u53D1\u5E03\u4E0E\u6570\u636E\u5206\u6790\uFF0C\u76F4\u63A5\u5728\u672C\u673A\u53D1\u5E03\uFF0C\u4E0D\u7ECF\u8FC7\u673A\u5668\u4EBA\u3002",
  register(ctx) {
    bindRest((path, init) => ctx.rest(path, init));
    ctx.onDispose?.(() => bindRest(null));
    ctx.registerMany([
      { id: "page", area: ROUTES_AREA, data: { path: PATH }, render: () => /* @__PURE__ */ jsx2(ZeroPublishPage, {}) },
      { id: "nav", area: SIDEBAR_NAV_AREA, order: 45, data: { codicon: "send", label: "\u53D1\u5E03\u4E2D\u5FC3", path: PATH } },
      { id: "open", area: PALETTE_AREA, data: { id: "zermo-publish.open", label: "\u53D1\u5E03\u4E2D\u5FC3", keywords: ["publish", "\u53D1\u5E03", "\u6296\u97F3", "\u5C0F\u7EA2\u4E66", "\u89C6\u9891\u53F7"], run: () => host.navigate(PATH) } }
    ]);
  }
};
export {
  plugin_default as default
};
