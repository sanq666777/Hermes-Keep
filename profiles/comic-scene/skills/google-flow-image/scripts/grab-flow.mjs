// grab-flow.mjs — 只读抓取当前 Flow 项目页所有已生成大图，不提交任何 prompt。
// 用途：批量任务错位后，把项目页现有图全部取回逐张 vision 分类归位。
// 运行：ego-browser nodejs -e "await import('file:///.../scripts/grab-flow.mjs')"
import fs from "node:fs/promises";
import os from "node:os";

const HOME_CACHE = `${os.homedir().replace(/\\/g, "/")}/AppData/Local/hermes/cache`;
const STATE_CANDIDATES = [
  `${HOME_CACHE}/flow-space.json`,
  "D:/hermes/home/cache/flow-space.json",
];
let st = {};
for (const fp of STATE_CANDIDATES) {
  try { st = JSON.parse(await fs.readFile(fp, "utf8")); break; } catch {}
}
if (!st.spaceId) { console.log(JSON.stringify({ ok: false, msg: "no spaceId" })); process.exit(1); }

const task = await taskSpace(st.spaceId);
// 用 space 里实际存在的页面标签；label not found 时按报错提示改用实际标签
const page = task.page("p1");
const projectUrl = st.projectUrl || "https://flow.google.com/";
await page.goto(projectUrl, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(6000);
for (let i = 0; i < 6; i++) { await page.evaluate(() => window.scrollBy(0, 3000)); await page.waitForTimeout(1200); }

const imgs = await page.evaluate(() => {
  const seen = new Set(); const out = [];
  for (const im of document.querySelectorAll("img")) {
    const src = im.currentSrc || im.src || "";
    if (!src || seen.has(src)) continue;
    if (im.naturalWidth >= 400 && im.naturalHeight >= 300) {
      seen.add(src); out.push({ src, w: im.naturalWidth, h: im.naturalHeight });
    }
  }
  return out;
});

const outDir = "D:/hermes/home/cache/flow-grab";
await fs.mkdir(outDir, { recursive: true });
const saved = [];
const readAsB64 = async (src) => page.evaluate(async (s) => {
  const res = await fetch(s, { credentials: "include" }); const blob = await res.blob();
  return await new Promise((resolve, reject) => {
    const r = new FileReader(); r.onloadend = () => resolve(String(r.result || "")); r.onerror = reject; r.readAsDataURL(blob);
  });
}, src);
for (let i = 0; i < imgs.length; i++) {
  const im = imgs[i];
  try {
    const full = im.src.replace(/=s\d+-rw/, "=s2048-rw");
    let b64 = "";
    try { b64 = await readAsB64(full); } catch { b64 = await readAsB64(im.src); }
    const comma = b64.indexOf(",");
    const mime = b64.slice(5, b64.indexOf(";"));
    const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
    const fp = `${outDir}/grab-${String(i + 1).padStart(2, "0")}.${ext}`;
    await fs.writeFile(fp, Buffer.from(b64.slice(comma + 1), "base64"));
    saved.push({ path: fp, w: im.w, h: im.h });
  } catch (e) { saved.push({ index: i + 1, err: String(e).slice(0, 120) }); }
}
console.log(JSON.stringify({ ok: true, spaceId: st.spaceId, project_url: projectUrl, count: imgs.length, saved }, null, 2));
