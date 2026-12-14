# Flow 全分辨率取图

页面预览和成品文件不是一回事：对话框里显示的 `<img>` 通常是 1600 宽的缩略图，即使你设了 2K。

## 拿到真图

1. 在生成完成后的页面，收集所有 `img[src*="/asb/"]` 且 `naturalWidth >= 700` 的 URL，去重。
   典型形态：`https://flow.google.com/asb/<asset-id>=s1600-rw`
2. 只改 URL 末尾的尺寸参数，asset id 不变：
   - `=s1600-rw` 缩略图（页面显示的那个）
   - `=s2048-rw` 2K 宽
   - `=s3072-rw` / `=s4096-rw` 更大；16:9 在这个站点上上限约 2720×1530，超过这个参数不会再变大
3. 带页面上下文下载（cookie 走页面）：
   `page.fetch(url, { saveAs: "D:/hermes/home/cache/scratch/flow_test/x.webp" })`
   返回 `{ ok, status }`，200 才算真的拿到文件。
4. 从文件头核尺寸，不要看 DOM 的 naturalWidth：
   - PNG: 读第 16–24 字节，两个 big-endian uint32 就是宽/高
   - 或终端 `file <png>` 会直接出 `1600x900`
5. 给主人尺寸最大的那个副本；同一张图的多份只留一个。

## 注意

- CDN 参数不对时可能返回缩略图或 404，下载前后都核一遍状态码和尺寸。
- 成品常是 WebP（VP8），要不要转 PNG/JPG 由后续步骤决定，别假装已经转换。
- 成品好不好看由主人判断，代理只交参数、路径和核实过的尺寸。
