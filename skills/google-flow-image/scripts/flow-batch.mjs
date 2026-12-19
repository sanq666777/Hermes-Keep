// flow-batch.mjs — Google Flow 一键极速生图/批量生图 + 自动下载原图脚本（通过 ego-browser nodejs 运行）
// 读取 D:\hermes\home\cache\flow-jobs.json
// 格式:
// {
//   "project_url": "",
//   "model": "Nano Banana 3",
//   "aspect_ratio": "16:9",
//   "resolution": "2K",
//   "count": "x1",
//   "output_dir": "D:/hermes/home/cache/flow-outputs",
//   "download": true,
//   "wait_timeout_s": 90,
//   "prompts": ["纯画面描述1", "纯画面描述2"],
//   "interval_ms": 2500
// }

const fs = await import("node:fs/promises");
const os = await import("node:os");

const HOME_CACHE = `${os.homedir().replace(/\\/g, "/")}/AppData/Local/hermes/cache`;
const CANDIDATE_JOB_FILES = [
  `${HOME_CACHE}/flow-jobs.json`,
  "D:/hermes/home/cache/flow-jobs.json",
];
const STATE_FILE = `${HOME_CACHE}/flow-space.json`;

let jobFile = "";
let job = null;
for (const fp of CANDIDATE_JOB_FILES) {
  try {
    const raw = await fs.readFile(fp, "utf8");
    job = JSON.parse(raw);
    jobFile = fp;
    break;
  } catch {}
}

if (!job || !Array.isArray(job.prompts) || job.prompts.length === 0) {
  console.error("ERROR: flow-jobs.json missing or has empty prompts[]. Expected at:", CANDIDATE_JOB_FILES[0]);
  process.exit(1);
}

const intervalMs = Math.max(1500, Number(job.interval_ms || 2500));
const projectUrl = String(job.project_url || "").trim();
const wantModel = String(job.model || "Nano Banana 3").trim();
const wantRatio = String(job.aspect_ratio || "").trim();
const wantRes = String(job.resolution || "").trim();
const wantCount = String(job.count || "x1").trim();
const shouldDownload = job.download !== false;
const outputDir = String(job.output_dir || `${HOME_CACHE}/flow-outputs`).replace(/\\/g, "/").replace(/\/+$/, "");
const waitTimeoutMs = Math.max(15000, Number(job.wait_timeout_s || 90) * 1000);
const countNum = Math.max(1, parseInt(wantCount.replace(/^x/i, ""), 10) || 1);

// Reuse our own agent-owned taskSpace & cached settings if still alive
let savedState = {};
let task = null;
try {
  savedState = JSON.parse(await fs.readFile(STATE_FILE, "utf8")) || {};
  if (savedState.spaceId) {
    task = await taskSpace(savedState.spaceId);
  }
} catch {}
if (!task) {
  task = await taskSpace("hermes-flow-" + Date.now());
  savedState = { spaceId: task.spaceId };
  try {
    await fs.writeFile(STATE_FILE, JSON.stringify(savedState), "utf8");
  } catch {}
}

const page = task.page("p1");

let curUrl = "";
try {
  curUrl = await page.url();
} catch {}

// 1. Navigate to target Flow project
if (projectUrl && curUrl !== projectUrl) {
  await page.goto(projectUrl, { waitUntil: "domcontentloaded" });
} else if (!curUrl.startsWith("https://flow.google.com/project/")) {
  await page.goto("https://flow.google.com/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3000);

  const nowUrl = await page.url();
  if (nowUrl.includes("accounts.google.com")) {
    console.log(JSON.stringify({ ok: false, need_login: true, message: "请在浏览器里先登录 Google 账号后再重跑。" }));
    process.exit(0);
  }

  let clickedNew = false;
  for (let attempt = 0; attempt < 10; attempt++) {
    clickedNew = await page.evaluate(() => {
      const btns = [...document.querySelectorAll("button")];
      let b = btns.find((x) => {
        const t = (x.innerText || "").trim();
        return t.includes("新建项目") || t.includes("New project");
      });
      if (b) {
        b.click();
        return true;
      }
      // Flow新版首页需先切到「项目 / Projects」面板才显示「新建项目」
      const projTab = btns.find((x) => {
        const t = (x.innerText || "").trim();
        return t.includes("项目") || t.includes("Projects");
      });
      if (projTab) projTab.click();
      return false;
    });
    if (clickedNew) break;
    await page.waitForTimeout(800);
  }
  if (!clickedNew) {
    console.log(JSON.stringify({ ok: false, message: "未找到「新建项目」按钮，请检查 Flow 首页状态。" }));
    process.exit(1);
  }
}

// 2. Wait until project UI (composer OR settings sub-panel) is mounted
const TEXTBOX_SEL = '[role="textbox"][aria-label*="创作"], [role="textbox"][aria-label*="Create"], [role="textbox"][contenteditable="true"]';
const SETTINGS_BTN_SEL = 'button[aria-label="智能体设置"], button[aria-label*="Agent settings"]';
const IN_SETTINGS_SEL = '[role="radiogroup"][aria-label="模型"], [role="radiogroup"][aria-label="Model"]';
await page.waitForSelector(`${TEXTBOX_SEL}, ${SETTINGS_BTN_SEL}, ${IN_SETTINGS_SEL}`, { timeout: 25000 });
await page.waitForTimeout(300);

// 3. Apply UI Image Settings ONLY when project or settings changed (saves ~2.5s per run!)
const activeUrlBeforeSettings = await page.url();
const settingsKey = `${wantModel}|${wantRatio}|${wantRes}|${wantCount}`;
const settingsAlreadyApplied =
  savedState.projectUrl === activeUrlBeforeSettings &&
  savedState.settingsKey === settingsKey &&
  (await page.evaluate(() => {
    const el = document.querySelector('[role="textbox"][aria-label*="创作"], [role="textbox"][aria-label*="Create"]');
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 50 && r.height > 10;
  }));

if (!settingsAlreadyApplied && (wantModel || wantRatio || wantRes || wantCount)) {
  const inImgSettings = await page.evaluate(() => (document.body?.innerText || "").includes("输出数量") && (document.body?.innerText || "").includes("分辨率"));
  if (!inImgSettings) {
    const hasImgBtn = await page.evaluate(() => {
      const b = [...document.querySelectorAll("button")].find((x) => (x.innerText || "").includes("图片默认设置") || (x.innerText || "").includes("Image defaults"));
      if (b) { b.click(); return true; }
      return false;
    });
    if (!hasImgBtn) {
      await page.click(SETTINGS_BTN_SEL, { label: "Open agent settings" }).catch(() => {});
      await page.waitForTimeout(500);
      await page.evaluate(() => {
        const b = [...document.querySelectorAll("button")].find((x) => (x.innerText || "").includes("图片默认设置") || (x.innerText || "").includes("Image defaults"));
        if (b) b.click();
      });
    }
    await page.waitForTimeout(500);
  }

  await page.evaluate(({ wantModel, wantRes, wantCount }) => {
    if (wantModel) {
      const rg = document.querySelector('[role="radiogroup"][aria-label="模型"], [role="radiogroup"][aria-label="Model"]');
      if (rg) {
        const items = [...rg.children];
        const hit = items.find((el) => (el.innerText || "").includes(wantModel));
        if (hit) hit.click();
      }
    }
    if (wantCount) {
      const target = wantCount.startsWith("x") ? wantCount : `x${wantCount}`;
      const r = [...document.querySelectorAll('[role="radio"]')].find((el) => (el.innerText || "").trim() === target);
      if (r) r.click();
    }
    if (wantRes) {
      const r = [...document.querySelectorAll('[role="radio"]')].find((el) => (el.innerText || "").trim().toUpperCase() === wantRes.toUpperCase());
      if (r) r.click();
    }
  }, { wantModel, wantRes, wantCount });

  if (wantRatio) {
    const needChange = await page.evaluate((r) => {
      const b = document.querySelector('button[aria-label^="宽高比"], button[aria-label^="Aspect ratio"]');
      if (!b) return false;
      if ((b.innerText || "").includes(r)) return false;
      b.click();
      return true;
    }, wantRatio);
    if (needChange) {
      await page.waitForTimeout(350);
      await page.evaluate((r) => {
        const opts = [...document.querySelectorAll('[role="menuitem"], [role="option"], [role="menuitemradio"], button, li')];
        const hit = opts.find((el) => (el.innerText || "").trim().includes(r));
        if (hit) hit.click();
      }, wantRatio);
      await page.waitForTimeout(250);
    }
  }

  // Return from settings back to visible composer
  for (let step = 0; step < 3; step++) {
    const visibleBox = await page.evaluate(() => {
      const el = document.querySelector('[role="textbox"][aria-label*="创作"], [role="textbox"][aria-label*="Create"]');
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 50 && r.height > 10;
    });
    if (visibleBox) break;
    await page.evaluate(() => {
      const back =
        document.querySelector('button[aria-label="返回"], button[aria-label="Back"]') ||
        [...document.querySelectorAll("button")].find((b) => (b.innerText || "").includes("arrow_back")) ||
        document.querySelector('button[aria-label="智能体设置"]');
      if (back) back.click();
    });
    await page.waitForTimeout(350);
  }
  // Persist applied settings for this project so subsequent runs skip settings clicks
  savedState = { spaceId: task.spaceId, projectUrl: activeUrlBeforeSettings, settingsKey };
  try {
    await fs.writeFile(STATE_FILE, JSON.stringify(savedState), "utf8");
  } catch {}
}

await page.waitForSelector(TEXTBOX_SEL, { timeout: 15000 });
await page.waitForTimeout(300);

// Snapshot existing generated image URLs BEFORE submitting new prompts
const getLargeImages = async () =>
  await page.evaluate(() => {
    const seen = new Set();
    const out = [];
    for (const im of document.querySelectorAll("img")) {
      const src = im.currentSrc || im.src || "";
      if (!src || seen.has(src)) continue;
      if (Math.max(im.naturalWidth, im.naturalHeight) >= 400 && Math.min(im.naturalWidth, im.naturalHeight) >= 200) {
        seen.add(src);
        out.push({ src, w: im.naturalWidth, h: im.naturalHeight });
      }
    }
    return out;
  });

const beforeImgs = await getLargeImages();
const beforeSet = new Set(beforeImgs.map((x) => x.src));

const activeProjectUrl = await page.url();
const results = [];

// 4. Submit every pure visual prompt rapidly
for (let i = 0; i < job.prompts.length; i++) {
  const promptText = String(job.prompts[i] || "").trim();
  if (!promptText) continue;

  await page.click(TEXTBOX_SEL, { label: `Focus prompt box #${i + 1}` });
  await page.waitForTimeout(150);
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Backspace");
  await page.waitForTimeout(100);

  await page.cdp("Input.insertText", { text: promptText });
  await page.waitForTimeout(350);

  const SEND_SEL = 'button[aria-label="开始生成"], button[aria-label*="Generate"], button[aria-label*="Send"]';
  try {
    await page.click(SEND_SEL, { label: `Generate image #${i + 1}`, timeout: 4000 });
  } catch {
    await page.keyboard.press("Enter");
  }

  results.push({ index: i + 1, ok: true, prompt: promptText.slice(0, 60) });
  if (i + 1 < job.prompts.length) {
    await page.waitForTimeout(intervalMs);
  }
}

// 5. Wait for new images to finish & download them via fast in-page fetch (0.3s/img, never hangs)
// NOTE: page <img> are 1600px thumbs; rewrite the URL to =s2048-rw to get the real 2K file,
// falling back to the thumbnail if the larger variant ever 404s.
const dimsFromBuffer = (buf) => {
  try {
    if (buf.toString("latin1", 1, 4) === "PNG") return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i < buf.length - 9) {
        if (buf[i] !== 0xff) { i++; continue; }
        const m = buf[i + 1];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
          return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
        }
        i += 2 + buf.readUInt16BE(i + 2);
      }
      return null;
    }
    if (buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") {
      const f = buf.toString("latin1", 12, 16);
      if (f === "VP8X") return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
      if (f === "VP8 ") return { width: buf.readUIntLE(26, 2) & 0x3fff, height: buf.readUIntLE(28, 2) & 0x3fff };
      if (f === "VP8L") { const b = buf.readUInt32LE(21); return { width: (b & 0x3fff) + 1, height: (b >> 14 & 0x3fff) + 1 }; }
    }
  } catch {}
  return null;
};

const readAsB64 = async (src) =>
  page.evaluate(async (src) => {
    const res = await fetch(src, { credentials: "include" });
    const blob = await res.blob();
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || ""));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }, src);

const savedFiles = [];
if (shouldDownload && results.length > 0) {
  const expectedNew = results.length * countNum;
  const deadline = Date.now() + waitTimeoutMs;
  let newImgs = [];
  while (Date.now() < deadline) {
    await page.waitForTimeout(2000);
    const curImgs = await getLargeImages();
    newImgs = curImgs.filter((x) => !beforeSet.has(x.src));
    if (newImgs.length >= expectedNew) break;
  }

  if (newImgs.length > 0) {
    await fs.mkdir(outputDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    for (let i = 0; i < newImgs.length; i++) {
      const im = newImgs[i];
      try {
        const fullSrc = im.src.replace(/=s\d+-rw/, "=s2048-rw");
        let b64 = "";
        try {
          b64 = await readAsB64(fullSrc);
        } catch {
          b64 = await readAsB64(im.src);
        }
        const comma = b64.indexOf(",");
        const mime = b64.slice(5, b64.indexOf(";"));
        const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
        const filePath = `${outputDir}/flow-${stamp}-${String(i + 1).padStart(2, "0")}.${ext}`;
        const buf = Buffer.from(b64.slice(comma + 1), "base64");
        await fs.writeFile(filePath, buf);
        const d = dimsFromBuffer(buf);
        savedFiles.push({ path: filePath, width: d?.width ?? im.w, height: d?.height ?? im.h, full_res: !!d });
      } catch {}
    }
  }
}

console.log(
  JSON.stringify(
    {
      ok: results.every((r) => r.ok),
      space_id: task.spaceId,
      project_url: activeProjectUrl,
      settings: { model: wantModel, aspect_ratio: wantRatio, resolution: wantRes, count: wantCount },
      submitted: results.length,
      saved_files: savedFiles,
      results,
    },
    null,
    2
  )
);
