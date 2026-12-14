// zermo-secret: 聊天框内联打码密码卡（Muse 风格）
// 当 Hermes 在回复中输出 ::secret-card{id="..." label="..." fields="账号,密码" purpose="..."} 时，
// 在聊天框原地渲染可打码输入的私密卡片，提交直达本机内存保险箱，不落盘、不进聊天记录，用完自动销毁。
import { Codicon, TRANSCRIPT_DIRECTIVE_AREA } from "@hermes/plugin-sdk";
import { useCallback, useEffect, useMemo, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";

var restCall = null;
function bindRest(fn) {
  restCall = fn;
}

async function apiCall(path, init) {
  if (!restCall) return { ok: false, error: "\u5BC6\u7801\u5361\u540E\u53F0\u670D\u52A1\u672A\u5C31\u7EEA\uFF0C\u8BF7\u91CD\u542F Hermes \u540E\u91CD\u8BD5\u3002" };
  try {
    const res = await restCall(path, init);
    if (res && typeof res.json === "function") {
      return await res.json();
    }
    return res ?? { ok: false, error: "\u7A7A\u54CD\u5E94" };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function isSecretField(name) {
  return /密码|密钥|口令|验证码|pass|pwd|key|token|secret|cookie|auth|pin|code/i.test(String(name || ""));
}

var cardCss = `
.zsec-card {
  max-width: 28rem;
  border-radius: 10px;
  border: 1px solid var(--ui-stroke-secondary);
  background: var(--ui-bg-elevated);
  padding: 12px 14px;
  margin: 6px 0;
  box-shadow: 0 4px 16px rgb(0 0 0 / 12%);
}
.zsec-input {
  width: 100%;
  height: 32px;
  border-radius: 6px;
  border: 1px solid var(--ui-stroke-secondary);
  background: var(--ui-surface-background);
  padding: 0 32px 0 10px;
  font-size: 12px;
  color: var(--foreground, var(--ui-text-primary));
  outline: none;
}
.zsec-input:focus {
  border-color: var(--theme-primary, var(--ui-accent, #3b82f6));
}
`;

function ensureCss() {
  if (typeof document === "undefined" || !document.head) return;
  if (document.getElementById("zermo-secret-card-css")) return;
  const s = document.createElement("style");
  s.id = "zermo-secret-card-css";
  s.textContent = cardCss;
  document.head.appendChild(s);
}

function SecretCard({ attrs }) {
  ensureCss();
  const id = String(attrs?.id || "").trim();
  const label = String(attrs?.label || "\u79C1\u5BC6\u4FE1\u606F\u8F93\u5165").trim();
  const purpose = String(attrs?.purpose || "\u4EC5\u5B58\u672C\u673A\u5185\u5B58\uFF0C\u7528\u5B8C\u81EA\u52A8\u9500\u6BC1\u75D5\u8FF9").trim();
  const fields = useMemo(() => {
    const raw = String(attrs?.fields || "\u8D26\u53F7,\u5BC6\u7801");
    const list = raw.split(/[,，|]/).map((s) => s.trim()).filter(Boolean);
    return list.length ? list : ["\u8D26\u53F7", "\u5BC6\u7801"];
  }, [attrs?.fields]);

  const [status, setStatus] = useState("loading");
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((f) => [f, ""])));
  const [revealed, setRevealed] = useState(() => Object.fromEntries(fields.map((f) => [f, !isSecretField(f)])));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const pollStatus = useCallback(async () => {
    if (!id) {
      setStatus("wiped");
      return;
    }
    const r = await apiCall(`/status?id=${encodeURIComponent(id)}`);
    if (r && r.status) {
      setStatus(r.status);
    } else {
      setStatus("pending");
    }
  }, [id]);

  useEffect(() => {
    void pollStatus();
  }, [pollStatus]);

  useEffect(() => {
    if (status !== "submitted") return;
    const t = window.setInterval(() => {
      void pollStatus();
    }, 3000);
    return () => window.clearInterval(t);
  }, [status, pollStatus]);

  const onSubmit = async (e) => {
    e?.preventDefault?.();
    if (!id || submitting) return;
    setError("");
    const nonEmpty = Object.entries(values).filter(([, v]) => String(v || "").trim() !== "");
    if (!nonEmpty.length) {
      setError("\u8BF7\u81F3\u5C11\u586B\u5199\u4E00\u9879\u5185\u5BB9");
      return;
    }
    setSubmitting(true);
    try {
      const r = await apiCall("/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, values })
      });
      if (r && r.ok) {
        // Immediately wipe input state from browser memory after handoff
        setValues(Object.fromEntries(fields.map((f) => [f, ""])));
        setStatus("submitted");
      } else {
        setError(r?.error || "\u63D0\u4EA4\u5931\u8D25");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const onCancel = async () => {
    if (!id) return;
    setValues(Object.fromEntries(fields.map((f) => [f, ""])));
    await apiCall("/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id })
    });
    setStatus("cancelled");
  };

  if (status === "wiped" || status === "expired" || status === "cancelled") {
    const badge = status === "cancelled"
      ? "\u5DF2\u53D6\u6D88\u8F93\u5165"
      : status === "expired"
      ? "\u5DF2\u8FC7\u671F\u5E76\u81EA\u52A8\u9500\u6BC1"
      : "\u5DF2\u4F7F\u7528\u5E76\u5F7B\u5E95\u9500\u6BC1\u75D5\u8FF9";
    return /* @__PURE__ */ jsxs("div", {
      className: "zsec-card",
      style: { opacity: 0.78 },
      children: [
        /* @__PURE__ */ jsxs("div", {
          className: "flex items-center gap-2 text-xs text-(--ui-text-tertiary)",
          children: [
            /* @__PURE__ */ jsx(Codicon, { name: "shield", size: "0.9rem" }),
            /* @__PURE__ */ jsx("span", { className: "font-medium text-foreground", children: label }),
            /* @__PURE__ */ jsx("span", { className: "ml-auto text-[0.6875rem]", children: badge })
          ]
        })
      ]
    });
  }

  if (status === "submitted") {
    return /* @__PURE__ */ jsxs("div", {
      className: "zsec-card",
      style: { borderColor: "color-mix(in srgb, var(--ui-success, #3fb950) 40%, transparent)" },
      children: [
        /* @__PURE__ */ jsxs("div", {
          className: "flex items-center gap-2 text-xs",
          style: { color: "var(--ui-success, #3fb950)" },
          children: [
            /* @__PURE__ */ jsx(Codicon, { name: "lock", size: "0.9rem" }),
            /* @__PURE__ */ jsx("span", { className: "font-medium", children: `${label} \xB7 \u5DF2\u5B89\u5168\u63D0\u4EA4\uFF08\u5DF2\u6253\u7801\u9690\u85CF\uFF09` })
          ]
        }),
        /* @__PURE__ */ jsx("p", {
          className: "mt-1.5 text-[0.6875rem] leading-relaxed text-(--ui-text-tertiary)",
          children: "\u660E\u6587\u672A\u8FDB\u5165\u804A\u5929\u8BB0\u5F55\uFF0C\u4EC5\u6682\u5B58\u672C\u673A\u5185\u5B58\u3002\u8BF7\u5728\u804A\u5929\u6846\u56DE\u590D\u300C\u586B\u597D\u4E86\u300D\u8BA9 Hermes \u7EE7\u7EED\u64CD\u4F5C\uFF0C\u7528\u5B8C\u540E\u5361\u7247\u4F1A\u81EA\u52A8\u9500\u6BC1\u3002"
        })
      ]
    });
  }

  return /* @__PURE__ */ jsxs("form", {
    className: "zsec-card",
    onSubmit,
    children: [
      /* @__PURE__ */ jsxs("div", {
        className: "flex items-center gap-2",
        children: [
          /* @__PURE__ */ jsx(Codicon, { name: "lock", size: "0.9rem" }),
          /* @__PURE__ */ jsx("span", { className: "text-xs font-medium text-foreground", children: label }),
          /* @__PURE__ */ jsx("span", {
            className: "ml-auto rounded px-1.5 py-0.5 text-[0.625rem]",
            style: { backgroundColor: "color-mix(in srgb, var(--theme-primary, #3b82f6) 14%, transparent)", color: "var(--theme-primary, #3b82f6)" },
            children: "\u4EC5\u5B58\u5185\u5B58 \xB7 \u7528\u5B8C\u9500\u6BC1"
          })
        ]
      }),
      purpose && /* @__PURE__ */ jsx("p", {
        className: "mt-1 text-[0.6875rem] leading-relaxed text-(--ui-text-tertiary)",
        children: purpose
      }),
      /* @__PURE__ */ jsx("div", {
        className: "mt-2.5 flex flex-col gap-2",
        children: fields.map((field) => {
          const show = !!revealed[field];
          return /* @__PURE__ */ jsxs("div", {
            className: "flex flex-col gap-1",
            children: [
              /* @__PURE__ */ jsx("label", {
                className: "text-[0.6875rem] text-(--ui-text-secondary)",
                children: field
              }),
              /* @__PURE__ */ jsxs("div", {
                className: "relative flex items-center",
                children: [
                  /* @__PURE__ */ jsx("input", {
                    autoComplete: "off",
                    className: "zsec-input",
                    onChange: (ev) => setValues((prev) => ({ ...prev, [field]: ev.target.value })),
                    placeholder: `\u8F93\u5165${field}\uFF08\u4E0D\u8FDB\u804A\u5929\u8BB0\u5F55\uFF09`,
                    type: show ? "text" : "password",
                    value: values[field] ?? ""
                  }),
                  /* @__PURE__ */ jsx("button", {
                    className: "absolute right-2 text-(--ui-text-tertiary) hover:text-foreground",
                    onClick: () => setRevealed((prev) => ({ ...prev, [field]: !prev[field] })),
                    tabIndex: -1,
                    title: show ? "\u9690\u85CF\u6253\u7801" : "\u663E\u793A\u660E\u6587",
                    type: "button",
                    children: /* @__PURE__ */ jsx(Codicon, { name: show ? "eye-closed" : "eye", size: "0.85rem" })
                  })
                ]
              })
            ]
          }, field);
        })
      }),
      error && /* @__PURE__ */ jsx("div", {
        className: "mt-2 text-[0.6875rem]",
        style: { color: "var(--ui-danger, #f85149)" },
        children: error
      }),
      /* @__PURE__ */ jsxs("div", {
        className: "mt-3 flex items-center justify-end gap-2",
        children: [
          /* @__PURE__ */ jsx("button", {
            className: "inline-flex h-7 items-center rounded-md border border-(--ui-stroke-secondary) px-2.5 text-[0.6875rem] text-(--ui-text-secondary) hover:bg-(--ui-control-hover-background)",
            disabled: submitting,
            onClick: onCancel,
            type: "button",
            children: "\u53D6\u6D88"
          }),
          /* @__PURE__ */ jsx("button", {
            className: "inline-flex h-7 items-center gap-1 rounded-md bg-primary px-3 text-[0.6875rem] font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50",
            disabled: submitting || status === "loading",
            type: "submit",
            children: [
              /* @__PURE__ */ jsx(Codicon, { name: "shield", size: "0.75rem" }),
              submitting ? "\u63D0\u4EA4\u4E2D\u2026" : "\u5B89\u5168\u63D0\u4EA4"
            ]
          })
        ]
      })
    ]
  });
}

var plugin_default = {
  id: "zermo-secret",
  name: "\u79C1\u5BC6\u5BC6\u7801\u5361",
  description: "\u5728\u804A\u5929\u6846\u5F39\u51FA\u6253\u7801\u5BC6\u7801\u5361\uFF0C\u654F\u611F\u4FE1\u606F\u4EC5\u5B58\u672C\u673A\u5185\u5B58\uFF0C\u7528\u5B8C\u81EA\u52A8\u9500\u6BC1\u75D5\u8FF9\u3002",
  register(ctx) {
    bindRest((path, init) => ctx.rest(path, init));
    ctx.onDispose?.(() => bindRest(null));
    ctx.register({
      id: "secret-card",
      area: TRANSCRIPT_DIRECTIVE_AREA,
      data: {
        name: "secret-card",
        render: ({ attrs }) => /* @__PURE__ */ jsx(SecretCard, { attrs })
      }
    });
  }
};

export {
  plugin_default as default
};
