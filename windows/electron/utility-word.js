'use strict';

const path = require('node:path').posix;
const { randomUUID } = require('node:crypto');
const JSZip = require('jszip');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
const { createPrintDocx, PAGE_WIDTH, PAGE_HEIGHT, MARGIN, EMUS_PER_TWIP, SLOT_HEIGHT } = require('./print-docx');

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const DRAW = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';
const XMLNS = 'http://www.w3.org/2000/xmlns/';
const DOC = 'word/document.xml', RELS = 'word/_rels/document.xml.rels', CONTENT = '[Content_Types].xml';

const nodes = (node, ns, name) => Array.from(node.getElementsByTagNameNS(ns, name));
const children = node => Array.from(node.childNodes).filter(child => child.nodeType === 1);
const direct = (parent, name) => children(parent).find(child => child.namespaceURI === WORD && child.localName === name);

function parseXML(xml) {
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  if (document.doctype) throw new Error('不支持含 DTD 的 Word XML。');
  return document;
}

async function readXML(zip, file, fallback) {
  const entry = zip.file(file);
  if (!entry && !fallback) throw new Error('Word 文档缺少必要内容。');
  return parseXML(entry ? await entry.async('string') : fallback);
}

async function openWord(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const document = await readXML(zip, DOC);
  const rels = await readXML(zip, RELS, `<Relationships xmlns="${PKG}"/>`);
  const types = await readXML(zip, CONTENT);
  const body = direct(document.documentElement, 'body');
  if (!body || document.documentElement.namespaceURI !== WORD || document.documentElement.localName !== 'document' ||
      rels.documentElement.namespaceURI !== PKG || rels.documentElement.localName !== 'Relationships' ||
      types.documentElement.namespaceURI !== TYPES || types.documentElement.localName !== 'Types') {
    throw new Error('请选择有效的 Word（.docx）文档。');
  }
  return { zip, document, body, rels, types };
}

function imageRelations(rels) {
  const result = new Map();
  for (const relation of nodes(rels, PKG, 'Relationship')) {
    if (relation.getAttribute('Type') !== `${REL}/image` || relation.hasAttribute('TargetMode')) continue;
    const target = relation.getAttribute('Target');
    const part = target.startsWith('/') ? target.slice(1) : path.normalize('word/' + target);
    if (/^word\/media\/[^/]+\.(png|jpe?g)$/i.test(part)) result.set(relation.getAttribute('Id'), part);
  }
  return result;
}

// Reimbur writes one paragraph per print page, with one or two embedded drawings.
async function readPrintImages(bytes, readImage) {
  const { zip, document, body, rels } = await openWord(bytes);
  const invalid = new Error('不是 Reimbur 导出的图片打印文档。');
  if (['t', 'object', 'altChunk', 'pict'].some(tag => nodes(document, WORD, tag).length)) throw invalid;
  const targets = imageRelations(rels);
  const pictures = new Map();
  const images = [];
  for (const paragraph of children(body)) {
    if (paragraph.namespaceURI === WORD && paragraph.localName === 'sectPr') continue;
    if (paragraph.namespaceURI !== WORD || paragraph.localName !== 'p') throw invalid;
    const drawings = nodes(paragraph, WORD, 'drawing');
    if (!drawings.length || drawings.length > 2) throw invalid;
    for (const drawing of drawings) {
      const [blip, ...rest] = nodes(drawing, DRAW, 'blip');
      const target = targets.get(blip?.getAttributeNS(REL, 'embed'));
      if (rest.length || !target || !zip.file(target)) throw invalid;
      if (!pictures.has(target)) {
        const image = await zip.file(target).async('nodebuffer');
        const bitmap = readImage(image);
        if (!bitmap) throw invalid;
        pictures.set(target, bitmap);
      }
      images.push({ ...pictures.get(target), title: nodes(drawing, WP, 'docPr')[0]?.getAttribute('descr') });
    }
  }
  if (!images.length) throw invalid;
  return images;
}

function element(doc, ns, name, attrs = {}) {
  const node = doc.createElementNS(ns, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function wordElement(doc, name, value) {
  const node = doc.createElementNS(WORD, 'w:' + name);
  if (value !== undefined) node.setAttributeNS(WORD, 'w:val', value);
  return node;
}

function availablePrintPage({ body, rels, zip }, section) {
  const bodyParts = children(body);
  const page = bodyParts.at(-2);
  if (!section || bodyParts.at(-1) !== section || page?.namespaceURI !== WORD || page.localName !== 'p') return null;
  const attr = (node, attribute) => node?.getAttributeNS(WORD, attribute);
  const matches = (node, values) => Object.entries(values).every(([key, value]) => attr(node, key) === String(value));
  if (!matches(direct(section, 'pgSz'), { w: PAGE_WIDTH, h: PAGE_HEIGHT }) ||
      !matches(direct(section, 'pgMar'), { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN, header: 0, footer: 0 }) ||
      !['', '0', null].includes(attr(direct(section, 'pgMar'), 'gutter')) ||
      !children(section).every(node => node.namespaceURI === WORD && [
        'headerReference', 'footerReference', 'type', 'pgSz', 'pgMar', 'pgNumType', 'docGrid'
      ].includes(node.localName))) return null;

  const props = direct(page, 'pPr');
  const run = direct(page, 'r');
  const drawing = run && direct(run, 'drawing');
  const anchor = drawing && nodes(drawing, WP, 'anchor')[0];
  if (!props || !anchor || children(page).length !== 2 ||
      !matches(direct(props, 'spacing'), { before: 0, after: 0, line: 20, lineRule: 'exact' }) ||
      direct(props, 'sectPr') || !children(run).every(node => node.namespaceURI === WORD && ['rPr', 'drawing'].includes(node.localName)) ||
      nodes(run, WORD, 'drawing').length !== 1) return null;

  const name = nodes(anchor, WP, 'docPr')[0]?.getAttribute('name');
  const position = nodes(anchor, WP, 'positionV')[0];
  const offset = Number(position && nodes(position, WP, 'posOffset')[0]?.textContent);
  const height = Number(nodes(anchor, WP, 'extent')[0]?.getAttribute('cy'));
  const blip = nodes(anchor, DRAW, 'blip')[0];
  const part = imageRelations(rels).get(blip?.getAttributeNS(REL, 'embed'));
  if (!(name === '报销附件' || /^附件\d+$/.test(name)) || !part || !zip.file(part) ||
      position?.getAttribute('relativeFrom') !== 'page' || !Number.isFinite(offset) ||
      offset < MARGIN * EMUS_PER_TWIP || !(height > 0) || offset + height > MARGIN * EMUS_PER_TWIP + SLOT_HEIGHT) return null;

  const pageBreak = direct(props, 'pageBreakBefore');
  const preceding = bodyParts.at(-3);
  const precedingProps = preceding && direct(preceding, 'pPr');
  if (bodyParts.length === 2 || (pageBreak && [null, '', '1', 'true', 'on'].includes(attr(pageBreak, 'val'))) ||
      (precedingProps && direct(precedingProps, 'sectPr') && attr(direct(section, 'type'), 'val') === 'nextPage')) return page;
  return null;
}

async function appendPrintDocx(original, pages) {
  const base = await openWord(original);
  const { document, body, rels, types, zip } = base;
  const originalSection = direct(body, 'sectPr');
  const openPage = availablePrintPage(base, originalSection);
  const added = await openWord(await createPrintDocx(pages, { fillPreviousPage: Boolean(openPage) }));
  const token = randomUUID().replaceAll('-', '');
  const relationIds = new Map();
  const addRelation = (kind, target, type) => {
    const id = `rIdReimbur${token}_${relationIds.size}_${kind}`;
    rels.documentElement.appendChild(element(rels, PKG, 'Relationship', { Id: id, Type: `${REL}/${kind}`, Target: target }));
    types.documentElement.appendChild(element(types, TYPES, 'Override', { PartName: '/word/' + target, ContentType: type }));
    return id;
  };
  for (const [id, part] of imageRelations(added.rels)) {
    const target = `media/reimbur-${token}-${path.basename(part)}`;
    zip.file('word/' + target, await added.zip.file(part).async('nodebuffer'));
    relationIds.set(id, addRelation('image', target, target.endsWith('.png') ? 'image/png' : 'image/jpeg'));
  }

  let nextSection = originalSection;
  if (!openPage) {
    // Retain the original layout in its own section, then start the new images on A4.
    if (originalSection) body.removeChild(originalSection);
    const last = children(body).at(-1);
    if (last) {
      let paragraph = last;
      let props = last.namespaceURI === WORD && last.localName === 'p' ? direct(last, 'pPr') : null;
      if (last.namespaceURI !== WORD || last.localName !== 'p' || (props && direct(props, 'sectPr'))) {
        paragraph = body.appendChild(wordElement(document, 'p'));
        props = null;
      }
      if (!props) props = paragraph.insertBefore(wordElement(document, 'pPr'), paragraph.firstChild);
      if (paragraph !== last) {
        props.appendChild(wordElement(document, 'keepNext', '0'));
        props.appendChild(wordElement(document, 'pageBreakBefore', '0'));
        const spacing = props.appendChild(wordElement(document, 'spacing'));
        for (const [key, value] of Object.entries({ before: '0', after: '0', line: '20', lineRule: 'exact' })) {
          spacing.setAttributeNS(WORD, 'w:' + key, value);
        }
      }
      props.insertBefore(originalSection || wordElement(document, 'sectPr'), direct(props, 'pPrChange') || null);
    }
    nextSection = document.importNode(direct(added.body, 'sectPr'), true);
    nextSection.insertBefore(wordElement(document, 'type', 'nextPage'), direct(nextSection, 'pgSz') || nextSection.firstChild);
    for (const [kind, tag] of [['header', 'hdr'], ['footer', 'ftr']]) {
      if (!nodes(body, WORD, kind + 'Reference').length) continue;
      const target = `reimbur-${token}-${kind}.xml`;
      zip.file('word/' + target, `<w:${tag} xmlns:w="${WORD}"><w:p/></w:${tag}>`);
      const id = addRelation(kind, target, `application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml`);
      for (const mode of ['default', 'even', 'first']) {
        const reference = wordElement(document, kind + 'Reference');
        reference.setAttributeNS(WORD, 'w:type', mode);
        reference.setAttributeNS(REL, 'r:id', id);
        nextSection.insertBefore(reference, direct(nextSection, 'type'));
      }
    }
    body.appendChild(nextSection);
  }
  // The document can use different prefixes. Keep those used by the new drawing fragments.
  const bindings = Array.from(added.document.documentElement.attributes)
    .filter(attribute => attribute.namespaceURI === XMLNS && attribute.localName !== 'xmlns');
  const existingDrawings = nodes(body, WP, 'docPr');
  let drawingId = existingDrawings.reduce((max, node) => Math.max(max, Number(node.getAttribute('id')) || 0), 0);
  const seenIds = new Set();
  for (const node of existingDrawings) {
    const id = node.getAttribute('id');
    if (seenIds.has(id)) node.setAttribute('id', String(++drawingId));
    seenIds.add(id);
  }
  const paragraphs = children(added.body).filter(node => node.localName === 'p');
  for (const [index, source] of paragraphs.entries()) {
    const paragraph = document.importNode(source, true);
    const properties = direct(paragraph, 'pPr');
    properties.insertBefore(wordElement(document, 'keepNext', '0'), properties.firstChild);
    properties.insertBefore(wordElement(document, 'keepLines', '0'), properties.firstChild.nextSibling);
    if (!direct(properties, 'pageBreakBefore')) properties.insertBefore(wordElement(document, 'pageBreakBefore', '0'), direct(properties, 'spacing') || null);
    for (const blip of nodes(paragraph, DRAW, 'blip')) {
      const id = relationIds.get(blip.getAttributeNS(REL, 'embed'));
      if (!id) throw new Error('无法读取要追加的发票图片。');
      blip.setAttributeNS(REL, 'r:embed', id);
    }
    for (const node of nodes(paragraph, WP, 'docPr')) node.setAttribute('id', String(++drawingId));
    if (openPage && index === 0) {
      const run = direct(paragraph, 'r');
      for (const binding of bindings) run.setAttributeNS(XMLNS, binding.name, binding.value);
      openPage.appendChild(run);
    } else {
      for (const binding of bindings) paragraph.setAttributeNS(XMLNS, binding.name, binding.value);
      body.insertBefore(paragraph, nextSection);
    }
  }
  const serializer = new XMLSerializer();
  for (const [part, xml] of [[DOC, document], [RELS, rels], [CONTENT, types]]) {
    zip.file(part, serializer.serializeToString(xml));
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = { readPrintImages, appendPrintDocx };
