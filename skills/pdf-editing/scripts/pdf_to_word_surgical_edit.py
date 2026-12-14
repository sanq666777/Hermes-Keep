"""PDF 转 Word + 定点删字骨架。Usage: python pdf_to_word_surgical_edit.py
按本任务实际情况改 SRC / OUT / TITLE_IDX / DELETE_SEQ / EXPECTED_TITLE。
"""
import zipfile
from pdf2docx import Converter
from docx import Document

SRC = r"D:\Zero工作\input.pdf"
OUT = r"D:\Zero工作\output.docx"
TITLE_IDX = 1                      # 标题所在段落序号
DELETE_SEQ = ['+', '模', '具']      # 要删的连续字符（pdf2docx 拆成单字 run）
EXPECTED_TITLE = '深圳欧乐加产品开发定制合同（ODM研发专用）'
KEEP_WORDS = ['模具开发', '模具备料']  # 合法出现，删完必须还在
GONE_WORDS = ['模具专用']              # 目标短语，删完必须不在

# 1. 转换
Converter(SRC).convert(OUT, start=0, end=None)

# 2. 转换质量：背景图/表格是否保住（别只看 inline_shapes，浮动图不计入）
z = zipfile.ZipFile(OUT)
media = [n for n in z.namelist() if n.startswith('word/media/')]
xml = z.read('word/document.xml').decode('utf-8', 'ignore')
print('media:', media, 'drawings:', xml.count('<w:drawing'), 'tables:', xml.count('<w:tbl'))

# 3. run 层删字（保留格式）
d = Document(OUT)
p = d.paragraphs[TITLE_IDX]
runs = p.runs
texts = [r.text for r in runs]
idx = None
for i in range(len(texts) - len(DELETE_SEQ) + 1):
    if texts[i:i + len(DELETE_SEQ)] == DELETE_SEQ:
        idx = i
        break
assert idx is not None, f'没找到连续序列 {DELETE_SEQ}，当前 runs={texts}'
for j in range(idx, idx + len(DELETE_SEQ)):
    runs[j].text = ''
assert p.text == EXPECTED_TITLE, repr(p.text)
d.save(OUT)

# 4. 三重验证
v = Document(OUT)
alltext = '\n'.join(x.text for x in v.paragraphs)
for w in GONE_WORDS:
    assert w not in alltext, f'目标短语仍残留: {w}'
for w in KEEP_WORDS:
    assert w in alltext, f'误删了合法出现: {w}'
print('OK ->', OUT, repr(v.paragraphs[TITLE_IDX].text))
