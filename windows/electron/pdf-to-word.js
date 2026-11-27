'use strict';

const { Document, Packer, Paragraph, ImageRun, TextRun, Tab, LineRuleType, PageOrientation, SectionType } = require('docx');

const PNG_URL = 'data:image/png;base64,';
const EMUS_PER_TWIP = 635;
const TWIPS_PER_PIXEL = 15;

function textSection(value) {
  const text = value.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '');
  const children = text.split(/\r\n|[\n\r\u2028\u2029]/).map(line => {
    const parts = line.split('\t');
    const runs = parts.flatMap((part, index) => index ? [new Tab(), part] : [part]);
    return new Paragraph({ children: [new TextRun({ children: runs, size: 22 })] });
  });
  return { properties: { type: SectionType.NEXT_PAGE }, children };
}

function imageSection(page, title) {
  const { width, height, dataUrl } = page;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 ||
      typeof dataUrl !== 'string' || !dataUrl.startsWith(PNG_URL) || dataUrl.length === PNG_URL.length) {
    throw new Error('无法读取 PDF 页面图像。');
  }
  // Keep the original proportions within Word's 22-inch page-size limit.
  const scale = Math.min(20, 31680 / Math.max(width, height));
  const imageWidth = Math.max(1, Math.round(width * scale));
  const imageHeight = Math.max(1, Math.round(height * scale));
  const pageWidth = Math.max(1440, imageWidth);
  const pageHeight = Math.max(1440, imageHeight);
  const landscape = pageWidth > pageHeight;
  const image = new ImageRun({
    data: Buffer.from(dataUrl.slice(PNG_URL.length), 'base64'),
    transformation: { width: imageWidth / TWIPS_PER_PIXEL, height: imageHeight / TWIPS_PER_PIXEL },
    floating: {
      horizontalPosition: { relative: 'page', offset: Math.floor((pageWidth - imageWidth) * EMUS_PER_TWIP / 2) },
      verticalPosition: { relative: 'page', offset: Math.floor((pageHeight - imageHeight) * EMUS_PER_TWIP / 2) },
      layoutInCell: false
    },
    altText: { name: 'PDF 页面', description: title }
  });

  return {
    properties: {
      type: SectionType.NEXT_PAGE,
      page: {
        size: {
          width: Math.min(pageWidth, pageHeight),
          height: Math.max(pageWidth, pageHeight),
          orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT
        },
        margin: { top: 0, right: 0, bottom: 0, left: 0, header: 0, footer: 0 }
      }
    },
    children: [new Paragraph({
      spacing: { before: 0, after: 0, line: 20, lineRule: LineRuleType.EXACT },
      children: [image]
    })]
  };
}

function createPDFDocx(pages, filename) {
  if (!Array.isArray(pages) || !pages.length) throw new Error('没有可转换的 PDF 页面。');
  const sections = pages.map((page, index) => typeof page?.text === 'string' && page.text.trim()
    ? textSection(page.text)
    : imageSection(page || {}, filename + ' · 第 ' + (index + 1) + ' 页'));
  return Packer.toBuffer(new Document({ sections }));
}

module.exports = { createPDFDocx };
