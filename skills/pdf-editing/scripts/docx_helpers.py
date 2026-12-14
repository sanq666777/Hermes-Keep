# -*- coding: utf-8 -*-
"""重建干净 Word 的通用函数（合同类 PDF 转 Word 首选路径）。
用法：from docx_helpers import Document, style_run, para, amount_para, render_docx_preview
"""
from docx import Document
from docx.shared import Pt
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn

CN_BODY = '宋体'
CN_HEAD = '黑体'


def style_run(r, size=12, bold=False, font=CN_BODY, underline=False):
    """中文字体必须三处齐设，否则 w:eastAsia 不生效。"""
    r.font.size = Pt(size)
    r.font.bold = bold
    r.font.name = font
    rPr = r._element.get_or_add_rPr()
    rf = rPr.rFonts
    if rf is None:
        from docx.oxml import OxmlElement
        rf = OxmlElement('w:rFonts')
        rPr.insert(0, rf)
    rf.set(qn('w:eastAsia'), font)
    rf.set(qn('w:ascii'), 'Times New Roman')
    rf.set(qn('w:hAnsi'), 'Times New Roman')
    if underline:
        r.font.underline = True
    return r


def para(doc, text, size=12, bold=False, font=CN_BODY, align=None, indent=0, space_after=4):
    p = doc.add_paragraph()
    if align is not None:
        p.alignment = align
    pf = p.paragraph_format
    pf.space_after = Pt(space_after)
    pf.line_spacing = 1.15
    if indent:
        pf.left_indent = Pt(indent)
    style_run(p.add_run(text), size, bold, font)
    return p


def amount_para(doc, prefix, number, suffix=''):
    """金额横线：空格+数字全带下划线 = 一条贯穿数字的整线，避免生成表格。"""
    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(4)
    p.paragraph_format.line_spacing = 1.15
    style_run(p.add_run(prefix))
    style_run(p.add_run('        ' + number + '        '), underline=True)
    if suffix:
        style_run(p.add_run(suffix))
    return p


def render_docx_preview(docx_path, pdf_path, out_dir, dpi=110):
    """本机无 LibreOffice 时，用 Word COM 转 PDF 再逐页渲染 PNG 供目视验证。"""
    import win32com.client as w
    import pymupdf
    app = w.Dispatch('Word.Application')
    app.Visible = False
    d = app.Documents.Open(docx_path)
    d.SaveAs(pdf_path, FileFormat=17)
    d.Close(False)
    app.Quit()
    pdf = pymupdf.open(pdf_path)
    paths = []
    for i in range(pdf.page_count):
        out = f'{out_dir}/prev{i + 1}.png'
        pdf[i].get_pixmap(dpi=dpi).save(out)
        paths.append(out)
    return paths
