'use strict';

const { Document, Packer, Paragraph, ImageRun, LineRuleType } = require('docx');
const JSZip = require('jszip');

// A4 with the same page margins as the macOS exporter. Word positions
// drawings in EMUs, while ImageRun interprets dimensions as 96 DPI pixels.
const PAGE_WIDTH = 11906;
const PAGE_HEIGHT = 16838;
const MARGIN = 284;
const EMUS_PER_TWIP = 635;
const EMUS_PER_PIXEL = 9525;
const SLOT_WIDTH = (PAGE_WIDTH - 2 * MARGIN) * EMUS_PER_TWIP;
const SLOT_HEIGHT = (PAGE_HEIGHT - 2 * MARGIN) * EMUS_PER_TWIP / 2;

function printDrawing(page, slot) {
  const { width, height, dataUrl, title } = page;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 ||
      !dataUrl?.startsWith('data:image/png;base64,')) {
    throw new Error(`无法读取打印图片${title ? `：${title}` : '。'}`);
  }

  const scale = Math.min(SLOT_WIDTH / width, SLOT_HEIGHT / height);
  const cx = width * scale;
  const cy = height * scale;
  return new ImageRun({
    data: Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64'),
    transformation: { width: cx / EMUS_PER_PIXEL, height: cy / EMUS_PER_PIXEL },
    floating: {
      horizontalPosition: { relative: 'page', offset: Math.round((PAGE_WIDTH * EMUS_PER_TWIP - cx) / 2) },
      verticalPosition: {
        relative: 'page',
        offset: Math.round(MARGIN * EMUS_PER_TWIP + slot * SLOT_HEIGHT + (SLOT_HEIGHT - cy) / 2)
      },
      layoutInCell: false
    },
    altText: { name: '报销附件', description: title || '报销附件' }
  });
}

async function createPrintDocx(pages = [], { fillPreviousPage = false } = {}) {
  if (!pages.length) throw new Error('没有可打印的附件。');
  const children = [];
  for (let index = 0; index < pages.length;) {
    const lowerSlot = index === 0 && fillPreviousPage;
    const images = pages.slice(index, index + (lowerSlot ? 1 : 2));
    children.push(new Paragraph({
      pageBreakBefore: index > 0,
      spacing: { before: 0, after: 0, line: 20, lineRule: LineRuleType.EXACT },
      children: images.map((image, slot) => printDrawing(image, lowerSlot ? 1 : slot))
    }));
    index += images.length;
  }
  const document = new Document({
    sections: [{
      properties: {
        page: {
          size: { width: PAGE_WIDTH, height: PAGE_HEIGHT },
          margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN, header: 0, footer: 0 }
        }
      },
      children
    }]
  });
  const zip = await JSZip.loadAsync(await Packer.toBuffer(document));
  // docx 8.5 gives each ImageRun the same drawing ID.
  const part = 'word/document.xml';
  let id = 0;
  const xml = (await zip.file(part).async('string')).replace(/(<wp:docPr\s+id=")\d+"/g, (_match, start) => start + ++id + '"');
  zip.file(part, xml);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = { createPrintDocx, PAGE_WIDTH, PAGE_HEIGHT, MARGIN, EMUS_PER_TWIP, SLOT_HEIGHT };
