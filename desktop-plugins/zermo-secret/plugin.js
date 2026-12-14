// zermo-secret: 聊天框内联打码密码卡（本机 DPAPI 加密持久化保存，可反复使用，明文不进聊天记录）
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
  const name = String(attrs?.name || "").trim();
  const id = String(attrs?.id || name || "card").trim();
  const label = String(attrs?.label || "\u79C1\u5BC6\u4FE1\u606F").trim();
  const purpose = String(attrs?.purpose || "\u672C\u673A\u52A0\u5BC6\u4FDD\u5B58\uFF0C\u4EE5\u540E\u53EF\u53CD\u590D\u4F7F\u7528\uFF0C\u660E\u6587\u4E0D\u8FDB\u804A\u5929\u8BB0\u5F55").trim();
  const fields = useMemo(() => {
    const raw = String(attrs?.fields || "\u8D26\u53F7,\u5BC6\u7801");
    const list = raw.split(/[,，|]/).map((s) => s.trim()).filter(Boolean);
    return list.length ? list : ["\u8D26\u53F7", "\u5BC6\u7801"];
  }, [attrs?.fields]);

  const [status, setStatus] = useState("loading");
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((f) => [f, ""])));
  const [revealed, setRevealed] = useState(() => Object.fromEntries(fields.map((f) => [f, !isSecretField(f)])));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const pollStatus = useCallback(async () => {
    if (!id && !name) {
      setStatus("pending");
      return;
    }
    const r = await apiCall(`/status?id=${encodeURIComponent(id)}&name=${encodeURIComponent(name)}`);
    if (r && r.status) {
      setStatus(r.status);
    } else {
      setStatus("pending");
    }
  }, [id, name]);

  useEffect(() => {
    void pollStatus();
  }, [pollStatus]);

  const onSubmit = async (e) => {
    e?.preventDefault?.();
    if (submitting) return;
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
        body: JSON.stringify({ id, name, label, values })
      });
      if (r && r.ok) {
        setValues(Object.fromEntries(fields.map((f) => [f, ""])));
        setEditing(false);
        setStatus("saved");
      } else {
        setError(r?.error || "\u4FDD\u5B58\u5931\u8D25");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const onCancel = async () => {
    setValues(Object.fromEntries(fields.map((f) => [f, ""])));
    if (editing) {
      setEditing(false);
      return;
    }
    if (id) {
      await apiCall("/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id })
      });
    }
    setStatus("cancelled");
  };

  const onDelete = async () => {
    await apiCall("/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, name })
    });
    setStatus("deleted");
  };

  if (status === "cancelled" || status === "deleted") {
    return /* @__PURE__ */ jsx("div", {
      className: "zsec-card",
      style: { opacity: 0.78 },
      children: /* @__PURE__ */ jsxs("div", {
        className: "flex items-center gap-2 text-xs text-(--ui-text-tertiary)",
        children: [
          /* @__PURE__ */ jsx(Codicon, { name: "shield", size: "0.9rem" }),
          /* @__PURE__ */ jsx("span", { className: "font-medium text-foreground", children: label }),
          /* @__PURE__ */ jsx("span", { className: "ml-auto text-[0.6875rem]", children: status === "deleted" ? "\u5DF2\u4ECE\u4FDD\u9669\u7BB1\u5220\u9664" : "\u5DF2\u53D6\u6D88" })
        ]
      })
    });
  }

  if (status === "saved" && !editing) {
    return /* @__PURE__ */ jsxs("div", {
      className: "zsec-card",
      style: { borderColor: "color-mix(in srgb, var(--ui-success, #3fb950) 40%, transparent)" },
      children: [
        /* @__PURE__ */ jsxs("div", {
          className: "flex items-center gap-2 text-xs",
          style: { color: "var(--ui-success, #3fb950)" },
          children: [
            /* @__PURE__ */ jsx(Codicon, { name: "lock", size: "0.9rem" }),
            /* @__PURE__ */ jsx("span", { className: "font-medium", children: `${label} \xB7 \u5DF2\u52A0\u5BC6\u4FDD\u5B58\uFF08\u53EF\u53CD\u590D\u4F7F\u7528\uFF09` }),
            /* @__PURE__ */ jsxs("div", {
              className: "ml-auto flex items-center gap-1.5",
              children: [
                /* @__PURE__ */ jsx("button", {
                  className: "rounded border border-(--ui-stroke-secondary) px-2 py-0.5 text-[0.625rem] text-(--ui-text-secondary) hover:bg-(--ui-control-hover-background)",
                  onClick: () => setEditing(true),
                  type: "button",
                  children: "\u4FEE\u6539"
                }),
                /* @__PURE__ */ jsx("button", {
                  className: "rounded px-2 py-0.5 text-[0.625rem] text-(--ui-text-tertiary) hover:bg-(--ui-control-hover-background)",
                  onClick: onDelete,
                  type: "button",
                  children: "\u5220\u9664"
                })
              ]
            })
          ]
        }),
        /* @__PURE__ */ jsx("p", {
          className: "mt-1.5 text-[0.6875rem] leading-relaxed text-(--ui-text-tertiary)",
          children: "\u5DF2\u7528 Windows \u672C\u673A\u52A0\u5BC6\u5B58\u5165\u4FDD\u9669\u7BB1\uFF08\u660E\u6587\u4E0D\u8FDB\u804A\u5929\u8BB0\u5F55\uFF09\u3002\u4EE5\u540E Hermes \u53EF\u76F4\u63A5\u53CD\u590D\u8C03\u7528\uFF0C\u65E0\u9700\u91CD\u590D\u586B\u5199\u3002\u8BF7\u56DE\u590D\u300C\u586B\u597D\u4E86\u300D\u7EE7\u7EED\u4EFB\u52A1\u3002"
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
            children: "\u672C\u673A\u52A0\u5BC6\u4FDD\u5B58 \xB7 \u53EF\u53CD\u590D\u4F7F\u7528"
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
          const m = field.match(/^([^（(]+)[（(](.+)[）)]$/);
          const titlePart = m ? m[1].trim() : field;
          const hintPart = m ? m[2].trim() : "";
          return /* @__PURE__ */ jsxs("div", {
            className: "flex flex-col gap-1",
            children: [
              /* @__PURE__ */ jsxs("label", {
                className: "flex flex-wrap items-baseline gap-1.5 text-[0.6875rem] font-medium text-(--ui-text-secondary)",
                children: [
                  /* @__PURE__ */ jsx("span", { children: titlePart }),
                  hintPart && /* @__PURE__ */ jsx("span", { className: "font-normal text-[0.625rem] text-(--ui-text-tertiary)", children: hintPart })
                ]
              }),
              /* @__PURE__ */ jsxs("div", {
                className: "relative flex items-center",
                children: [
                  /* @__PURE__ */ jsx("input", {
                    autoComplete: "off",
                    className: "zsec-input",
                    onChange: (ev) => setValues((prev) => ({ ...prev, [field]: ev.target.value })),
                    placeholder: `\u8BF7\u8F93\u5165${titlePart}`,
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
              /* @__PURE__ */ jsx(Codicon, { name: "lock", size: "0.75rem" }),
              submitting ? "\u4FDD\u5B58\u4E2D\u2026" : "\u52A0\u5BC6\u4FDD\u5B58"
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
  description: "\u5728\u804A\u5929\u6846\u5F39\u51FA\u6253\u7801\u5BC6\u7801\u5361\uFF0C\u672C\u673A\u52A0\u5BC6\u4FDD\u5B58\u53EF\u53CD\u590D\u4F7F\u7528\uFF1B\u82E5\u660E\u6587\u53D1\u51FA\u81EA\u52A8\u6D88\u75D5\u9632\u6CC4\u9732\u3002",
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
