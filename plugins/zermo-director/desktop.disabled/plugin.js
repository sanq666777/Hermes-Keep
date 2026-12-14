// plugin.tsx
import { host, PALETTE_AREA, ROUTES_AREA, SIDEBAR_NAV_AREA } from "@hermes/plugin-sdk";

// page.tsx
import { useCallback, useEffect, useState } from "react";

// tv.css
var tv_default = "/* Director console page: a standalone surface like the publish center.\n   The TV is a normal resizable window: CSS resize handles the corners. A single\n   fixed control button sits above the frame, always outside the screen so it is\n   never covered when the TV turns on. */\n\n.director-page {\n  display: flex;\n  flex-direction: column;\n  gap: 16px;\n  max-width: 960px;\n  margin: 0 auto;\n}\n\n.director-page-head {\n  display: flex;\n  align-items: flex-start;\n  justify-content: space-between;\n  gap: 16px;\n}\n\n.director-page-title {\n  margin: 0 0 6px;\n  font-size: 1.25rem;\n  font-weight: 600;\n  color: var(--ui-text-primary, var(--ui-text-foreground));\n}\n\n.director-page-desc {\n  margin: 0;\n  max-width: 60ch;\n  color: var(--ui-text-tertiary);\n  font-size: 0.8125rem;\n  line-height: 1.6;\n}\n\n/* The fixed control row: the open/close button always sits above the TV frame,\n   outside the screen, so it can never be covered by the picture. */\n.director-tv-control {\n  display: flex;\n  align-items: center;\n}\n\n.director-tv-button {\n  border: 1px solid var(--ui-stroke-secondary);\n  border-radius: 6px;\n  padding: 8px 20px;\n  font-size: 0.875rem;\n  font-weight: 500;\n  color: var(--ui-text-secondary);\n  cursor: pointer;\n}\n\n.director-tv-button:hover {\n  background: var(--ui-control-hover-background);\n  color: var(--ui-text-primary, var(--ui-text-foreground));\n}\n\n.director-tv-button-primary {\n  border-color: var(--ui-accent, #3fb950);\n  color: var(--ui-text-primary, var(--ui-text-foreground));\n}\n\n/* The TV frame: a resizable window, like a normal app window. Resize corners via CSS. */\n.director-tv {\n  display: flex;\n  flex-direction: column;\n  min-width: 320px;\n  min-height: 240px;\n  width: 800px;\n  height: 500px;\n  max-width: 100%;\n  border: 1px solid var(--ui-stroke-secondary);\n  border-radius: 14px;\n  background: #0a0a0c;\n  box-shadow: 0 8px 32px rgb(0 0 0 / 50%);\n  resize: both;\n  overflow: auto;\n}\n\n.director-tv-screen {\n  position: relative;\n  flex: 1;\n  min-height: 0;\n  background: #0a0a0c;\n  overflow: hidden;\n}\n\n.director-tv-screen::after {\n  content: '';\n  position: absolute;\n  inset: 0;\n  z-index: 2;\n  pointer-events: none;\n  background: repeating-linear-gradient(\n    to bottom,\n    rgb(255 255 255 / 2%) 0,\n    rgb(255 255 255 / 2%) 1px,\n    transparent 1px,\n    transparent 4px\n  );\n  mix-blend-mode: screen;\n}\n\n.director-tv-frame {\n  width: 100%;\n  height: 100%;\n  border: 0;\n  background: #0a0a0c;\n}\n\n.director-tv-message {\n  display: grid;\n  height: 100%;\n  place-items: center;\n  padding: 24px;\n  color: var(--ui-text-tertiary);\n  text-align: center;\n  font-size: 0.8125rem;\n}\n";

// page.tsx
import { jsx, jsxs } from "react/jsx-runtime";
var rest = null;
function bindRest(fn) {
  rest = fn;
}
var tvOpen = false;
var tvListeners = /* @__PURE__ */ new Set();
function setTvOpen(open) {
  tvOpen = open;
  tvListeners.forEach((fn) => fn(open));
}
function useTvOpen() {
  const [open, setOpen] = useState(tvOpen);
  useEffect(() => {
    tvListeners.add(setOpen);
    return () => {
      tvListeners.delete(setOpen);
    };
  }, []);
  return open;
}
var bridge = {
  directorStatus: () => rest?.("/status") ?? Promise.resolve({ ok: false, error: "\u5BFC\u6F14\u53F0\u63D2\u4EF6\u6CA1\u542F\u7528" }),
  installDirector: () => rest?.("/install", { method: "POST" }) ?? Promise.resolve({ ok: false }),
  openDirector: () => rest?.("/open", { method: "POST" }) ?? Promise.resolve({ ok: false }),
  closeDirector: () => rest?.("/close", { method: "POST" }) ?? Promise.resolve({ ok: false })
};
var STUDIO_URL = "http://127.0.0.1:5180/app/";
var DESCRIPTION = "\u672C\u673A 3D \u9884\u6F14\u68DA\uFF1A\u667A\u80FD\u4F53\u5148\u6446\u573A\u666F\u3001\u7AD9\u4F4D\u548C\u673A\u4F4D\uFF0C\u6838\u5BF9\u6CA1\u6709\u7A7F\u5E2E\uFF0C\u518D\u51FA\u63D0\u793A\u8BCD\u3002\u6240\u6709\u667A\u80FD\u4F53\u5171\u7528\u8FD9\u4E00\u4E2A\u68DA\uFF0C\u4F60\u5728\u8FD9\u91CC\u770B\u5230\u7684\u5C31\u662F\u5B83\u6B63\u5728\u9884\u6F14\u7684\u753B\u9762\u3002";
function DirectorTv() {
  const open = useTvOpen();
  const [state, setState] = useState({ kind: "checking" });
  const install = useCallback(async () => {
    if (!bridge?.installDirector) {
      setState({ kind: "error", message: "\u5BFC\u6F14\u53F0\u53EA\u5728\u684C\u9762\u7248\u91CC\u80FD\u5B89\u88C5\u3002", installed: false });
      return;
    }
    setState({ kind: "installing" });
    const result = await bridge.installDirector();
    if (result.ok) {
      setState({ kind: "checking" });
    } else {
      setState({ kind: "error", message: result.error || "\u5B89\u88C5\u5931\u8D25", installed: false });
    }
  }, [bridge]);
  useEffect(() => {
    if (!open) {
      return;
    }
    let alive = true;
    const start = async () => {
      if (!bridge?.openDirector || !bridge.directorStatus) {
        setState({ kind: "error", message: "\u5BFC\u6F14\u53F0\u53EA\u5728\u684C\u9762\u7248\u91CC\u80FD\u7528\u3002", installed: false });
        return;
      }
      setState({ kind: "checking" });
      const status2 = await bridge.directorStatus();
      if (!alive) {
        return;
      }
      if (status2.installing) {
        setState({ kind: "installing" });
        return;
      }
      if (!status2.installed) {
        setState({ kind: "not-installed" });
        return;
      }
      setState({ kind: "opening" });
      const result = await bridge.openDirector();
      if (alive) {
        setState(result.ok ? { kind: "open" } : { kind: "error", message: result.error || "\u6253\u5F00\u5931\u8D25", installed: true });
      }
    };
    void start();
    return () => {
      alive = false;
    };
  }, [bridge, open]);
  const turnOn = useCallback(async () => {
    setTvOpen(true);
  }, []);
  const turnOff = useCallback(async () => {
    setTvOpen(false);
    setState({ kind: "checking" });
    try {
      const result = await bridge?.closeDirector?.();
      if (result && !result.ok) {
        setState({ kind: "error", message: result.error || "\u5173\u95ED\u5931\u8D25", installed: true });
      }
    } catch {
      setState({ kind: "error", message: "\u5173\u95ED\u5931\u8D25", installed: true });
    }
  }, [bridge]);
  const status = state.kind === "checking" ? "\u6B63\u5728\u68C0\u67E5\u5BFC\u6F14\u53F0\u2026" : state.kind === "installing" ? "\u6B63\u5728\u5B89\u88C5 3D \u9884\u6F14\u68DA\u2026" : state.kind === "opening" ? "\u6B63\u5728\u63A5\u901A\u5BFC\u6F14\u53F0\u2026" : state.kind === "error" ? state.message : "\u667A\u80FD\u4F53\u548C\u4F60\u770B\u5230\u7684\u662F\u540C\u4E00\u4E2A\u68DA";
  return /* @__PURE__ */ jsxs("section", { "aria-label": "\u5BFC\u6F14\u53F0", className: "director-page", children: [
    /* @__PURE__ */ jsx("style", { children: tv_default }),
    /* @__PURE__ */ jsx("header", { className: "director-page-head", children: /* @__PURE__ */ jsxs("div", { children: [
      /* @__PURE__ */ jsx("h1", { className: "director-page-title", children: "\u5BFC\u6F14\u53F0" }),
      /* @__PURE__ */ jsx("p", { className: "director-page-desc", children: DESCRIPTION })
    ] }) }),
    /* @__PURE__ */ jsx("div", { className: "director-tv-control", children: open ? /* @__PURE__ */ jsx("button", { className: "director-tv-button", onClick: () => void turnOff(), type: "button", children: "\u5173\u7535\u89C6" }) : /* @__PURE__ */ jsx(
      "button",
      {
        className: "director-tv-button director-tv-button-primary",
        onClick: () => void turnOn(),
        type: "button",
        children: "\u6253\u5F00\u5BFC\u6F14\u53F0"
      }
    ) }),
    /* @__PURE__ */ jsx(
      "section",
      {
        className: "director-tv",
        "data-off": !open ? "true" : void 0,
        children: /* @__PURE__ */ jsx("div", { className: "director-tv-screen", children: state.kind === "open" ? /* @__PURE__ */ jsx(
          "webview",
          {
            className: "director-tv-frame",
            src: STUDIO_URL,
            webpreferences: "contextIsolation=yes,nodeIntegration=no,sandbox=yes"
          }
        ) : /* @__PURE__ */ jsx("div", { className: "director-tv-message", children: /* @__PURE__ */ jsx("div", { children: status }) }) })
      }
    )
  ] });
}

// plugin.tsx
import { jsx as jsx2 } from "react/jsx-runtime";
var PATH = "/director";
var plugin_default = {
  id: "zermo-director",
  name: "\u5BFC\u6F14\u53F0",
  description: "\u672C\u673A 3D \u9884\u6F14\u68DA\uFF1A\u667A\u80FD\u4F53\u5148\u6446\u573A\u666F\u3001\u7AD9\u4F4D\u548C\u673A\u4F4D\uFF0C\u6838\u5BF9\u6CA1\u6709\u7A7F\u5E2E\uFF0C\u518D\u51FA\u63D0\u793A\u8BCD\u3002",
  register(ctx) {
    bindRest((path, init) => ctx.rest(path, init));
    ctx.onDispose?.(() => bindRest(null));
    ctx.registerMany([
      { id: "page", area: ROUTES_AREA, data: { path: PATH }, render: () => /* @__PURE__ */ jsx2(DirectorTv, {}) },
      { id: "nav", area: SIDEBAR_NAV_AREA, order: 46, data: { codicon: "device-camera-video", label: "\u5BFC\u6F14\u53F0", path: PATH } },
      { id: "open", area: PALETTE_AREA, data: { id: "zermo-director.open", label: "\u5BFC\u6F14\u53F0", keywords: ["director", "previs", "\u5BFC\u6F14", "\u5206\u955C", "\u673A\u4F4D", "\u9884\u6F14"], run: () => host.navigate(PATH) } }
    ]);
  }
};
export {
  plugin_default as default
};
