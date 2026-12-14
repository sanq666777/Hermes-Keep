---
name: pdf-editing
description: 本地 Python 编辑 PDF/Word：去水印、改背景图横线、转 Word 并定点删字；不用 WPS，保留版式。
version: 1.0.0
author: zero
license: MIT
metadata:
  hermes:
    tags: [pdf, document-editing, watermark]
    related_skills: []
---

# PDF/Word 编辑（本地 Python，不用 WPS）

## When to Use

- 主人要改 PDF，但正文、图片、版式必须原样保留（去水印、去标记、拆页合并）。
- 主人明确不走 WPS，或 WPS 要 VIP 时。
- 主人要把 PDF 转成 Word，并删掉某几处指定文字、其余内容和版式不动。
- 不适用：允许整体重排、重写、重新排版的文档生成任务。

主人处理 PDF 不用 WPS（要 VIP），一律用本地 Python 工具链；产出另存新文件，原件保留不动。适用于去水印、去标记、拆并页面等要求“正文一个字都不能变”的编辑。

## 流程

1. **确认文件**：`ls -la "$f"; file "$f"; stat -c '%s bytes' "$f"`，记下页数。
2. **确认解释器**：`python -c "import sys;print(sys.executable,sys.version)"` 与 `pip --version` 必须指向同一解释器；`pip install pymupdf pypdf` 后用 `python -c "import pymupdf"` 实测。别假定 `python3` 和 `pip` 是同一套。
3. **先探对象结构，再决定改法**：
   - `doc = pymupdf.open(path)`；对目标页跑 `page.get_images(full=True)`、`page.get_xobjects()`，再对可疑 xref 跑 `doc.xref_object(xref)`。
   - 水印通常是独立 Form XObject：字典里带 `/PieceInfo<</ADBE_CompoundType<</Private/Watermark/...>>>>` 或 `/OC`，绘制的图片常带 SMask。
   - `page.read_contents()` 看内容流，水印一般是尾部一段 `/Artifact <</Subtype/Watermark/Type/Pagination>>BDC ... q /KSPE* gs ... cm /KSPX* Do Q ... EMC`。资源名逐页不同，用数字通配。
4. **删绘制指令，不覆盖、不栅格化**：逐页断言 `len(page.get_contents()) == 1`，取该 xref 的流，用正则删掉整段 `BDC...EMC`，`doc.update_stream(xref, new)`；每页必须恰好命中一次，命中数不对就停下重新看结构。
5. **保存并验证**：`doc.save(dst, garbage=3, deflate=True)`；重新打开新文件后逐页比对：
   - `page.get_text()` 与编辑前完全相等；
   - `len(page.get_images(full=True))` 相等；
   - 内容流里不再出现 `Watermark` 标记；
   - 每页渲染 PNG 目视确认水印消失、排版正常。
6. **交付**：新文件用 `MEDIA:` 给出，注明原文件未动、逐页验证结果。

## 坑

- **删指令，不要盖图**：涂黑/redaction 会压住正文，栅格化整页会毁掉文字层，两者都违反“不改变内容”。
- **先读内容流再写正则**：水印资源名每页不同，按 `/KSPX\d+`、`/KSPE\d+` 通配，并按页断言命中数，避免误删正文。
- **验证必须逐页比文本和图片**：只渲染一页或只看截图会漏掉别的页。
- **另存新文件**：原件保留，避免不可逆。

## 改填空横线（数字坐落在一整条线上）

合同类 PDF 的填空横线常画在**整页背景图**里，文字层只有数字，所以 `get_drawings()` 返回 0、只有 `page.get_images()` 里那张 1190x1684 的整页图。这时改横线要动背景图，别碰文字层：

1. 导出背景图 `pymupdf.Pixmap(doc, xref).save(...)`；图像像素 = PDF 坐标 × 2。
2. 用 numpy 逐行扫描找横线：`row<210` 的连续像素段即横线，得到每条的 (y, x0, x1)。
3. PIL 先把旧断线刷白，再在同一 y 画贯穿整条线（左右含数字），数字因为是文字层浮在上面，不会被盖。
4. `page.replace_image(xref, filename=new)` 换回去，另存。
5. 验证：文字层 `get_text()` 逐页与改前完全相等；高分辨率 clip 渲染目视确认线贯穿、数字没被遮挡、折行残线清干净。

可复用脚本：`scripts/remove_pdf_watermark.py`（针对上面这种标准水印块；断言失败说明结构不同，回到第 3 步手工探查）。

## PDF 转 Word + 定点删字

先分流，别一律 `pdf2docx` 直转：

- **rebuild 路径（合同类 PDF 默认走这条）**：可见页是整页背景图 + 文字层，字体常是 Type3 / `*KS*` 子集。这种 `pdf2docx` 直转有两个必现毛病：①把嵌入字体原样搬进 Word，显示成怪字体；②把背景图里的横线误判成表格边框，把正文塞进窄格、字被框挡住。主人明确要「适配 Word 的字体、字别被框挡」时，**从文字层重建**，不要直转。
- ** surgical 路径**：仅当 PDF 字体干净、无背景图横线、只要删几处字且版式必须原样时，才用 `pdf2docx` + run 层删字（见下）。

### rebuild 路径（合同类首选）

1. `page.get_text()` 取文字层。注意文字层顺序会乱（标题跑到说明后、「周期」被拆成两行），必须按阅读顺序手工重排；正文条款措辞逐字照抄，别改写。
2. `pip install python-docx pywin32`。用 `Document()` 从头建：A4 页面，正文宋体 12pt、条款标题黑体 14pt 加粗、主标题黑体 18pt 居中。**这是主人对 Word 的硬要求：用 Word 自带中文字体（宋体/黑体），不要沿用 PDF 的嵌入字体。**
3. 设中文字体必须同时写三处，否则东亚字体不生效：
   `r.font.name=font; r._element.rPr.rFonts.set(qn('w:eastAsia'),font); .set(qn('w:ascii'),'Times New Roman'); .set(qn('w:hAnsi'),'Times New Roman')`。
4. 金额横线不要用表格、也不要画背景图，用下划线 run 一次成型：
   `p.add_run('        '+number+'        ')` 整段 `font.underline=True` —— 前后空格加数字全带下划线，就是一条贯穿数字的整线。
5. **不要生成任何表格**：重建版一律普通段落，从根上消除「字被框挡住」。
6. 另存新文件名（`..._新版.docx`）：目标 docx 正被 Word/WPS 打开时保存会 `PermissionError`，换名保存即可，不覆盖原件。

### 渲染验证（本机无 LibreOffice 时）

`pip install pywin32`，用 Word COM 把 docx 转 PDF 再逐页渲染 PNG 目视：
`app=win32com.client.Dispatch('Word.Application'); app.Visible=False; d=app.Documents.Open(docx); d.SaveAs(pdf, FileFormat=17); d.Close(False); app.Quit()`，然后 `pymupdf.open(pdf)[i].get_pixmap(dpi=110).save(...)`。逐页看：字体是否正常、金额线是否贯穿、有无框挡字/乱码、签字区是否完整。

### surgical 路径（仅在字体干净时用）

1. `Converter(src).convert(dst, start=0, end=None)` 全本转换。
2. 转换质量先核：段落数、表格数、section 数；背景图是否保住——用 `zipfile` 看 `word/media/*` 和 `document.xml` 里 `<w:drawing` 计数。**别只看 `inline_shapes`**：背景图是浮动图，锚定型不计入 inline，实测 `inline_shapes=0` 但 media 里有 4 张图，横线照样在。
3. 定位要删的字：逐段打 `repr(p.text[:90])`，注意同一词可能在正文多处合法出现（如标题「模具专用」要删，正文「模具开发」「模具备料」要留），只删主人圈的那一处。
4. **在 run 层删，不要重写段落**：`pdf2docx` 把字拆成单字 run（`['+','模','具']`），`run.text.replace("+模具","")` 永远不命中（没有单个 run 含整串）。遍历 runs 找到连续序列 `'+','模','具'`，把这几个 run 的 `.text=''`——保留字体等格式。
5. 验证三件事：目标段落文本等于预期；被删短语全文不再出现；合法的同词出现仍在（`"模具开发" in alltext` 必须为 True），防止误删一片。
6. 两份文件内容相同、只有改动点不同，主人要「最终一份」时：选那份已经带了其中一处改动的作底，把剩下的改动补上，只交付一个 docx。动手前先看清哪份已经改过，别重做。
7. `MEDIA:` 给出 docx，说明删了哪几处、保留了什么。

可复用脚本：`scripts/docx_helpers.py`（重建用字体/段落/下划线横线/Word COM 渲染的通用函数）、`scripts/pdf_to_word_surgical_edit.py`（surgical 路径骨架）。
