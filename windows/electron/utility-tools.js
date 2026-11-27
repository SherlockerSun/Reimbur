'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { PDFDocument } = require('pdf-lib');
const { createLedgerXlsx, readLedgerRows } = require('./ledger-xlsx');
const { createPrintDocx } = require('./print-docx');
const { createPDFDocx } = require('./pdf-to-word');
const { readPrintImages, appendPrintDocx } = require('./utility-word');
const { invoiceKey, uniqueFilename } = require('../src/core');

const IMAGES = ['png', 'jpg', 'jpeg', 'heic', 'heif', 'tif', 'tiff', 'bmp', 'gif', 'webp'];
const INVOICES = ['pdf', ...IMAGES];
const TOOLS = new Map([
  ['imageToPDF', { title: '图片转PDF', extensions: IMAGES }],
  ['pdfToWord', { title: 'PDF转WORD', extensions: ['pdf'] }],
  ['mergeWord', { title: '合并打印文档', extensions: ['docx'], output: 'docx', minimum: 2 }],
  ['mergeLedger', { title: '合并报销清单', extensions: ['xlsx'], output: 'xlsx', minimum: 2 }],
  ['renameInvoices', { title: '重命名发票', extensions: INVOICES }],
  ['generateWord', { title: '生成打印文档', extensions: INVOICES, output: 'docx' }],
  ['generateLedger', { title: '生成报销清单', extensions: INVOICES, output: 'xlsx' }],
  ['appendWord', { title: '文档追加发票', extensions: INVOICES, output: 'docx' }]
]);
const INVOICE_IMPORT = { title: '导入发票', extensions: ['pdf'] };
const extension = file => path.extname(file).slice(1).toLowerCase();
const stem = file => path.basename(file, path.extname(file));
const normalized = file => path.normalize(file).normalize('NFC').toLowerCase();

function safeName(value) {
  const name = String(value).trim().replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').replace(/[. ]+$/g, '') || '文件';
  return /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name) ? '_' + name : name;
}

async function createImagePDF(bitmap) {
  if (!bitmap?.dataUrl?.startsWith('data:image/png;base64,')) throw new Error('无法读取待转换的图片。');
  const pdf = await PDFDocument.create();
  const image = await pdf.embedPng(Buffer.from(bitmap.dataUrl.split(',')[1], 'base64'));
  const scale = Math.min(.75, 14400 / Math.max(image.width, image.height));
  const { width, height } = image.scale(scale);
  pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  return pdf.save();
}

function renamedInvoices(files, metadata, claimant) {
  const name = String(claimant ?? '').trim();
  if (!name) throw new Error('请输入报销人姓名。');
  if (name.length > 100) throw new Error('报销人姓名过长，无法生成附件文件名。');
  const invoices = metadata.filter(file => file.role === 'invoice');
  const taxis = invoices.filter(file => file.suggestedKind === '打车' || !file.suggestedKind);
  const itineraryCount = files.length - invoices.length;
  return files.map((file, index) => {
    const info = metadata[index];
    let number = info.invoiceNumber;
    const itinerary = info.role === 'itinerary';
    if (itinerary && !number) {
      const order = invoiceKey(info.orderNumber);
      if (order) {
        const matches = new Set(invoices.filter(invoice => invoiceKey(invoice.orderNumber) === order)
          .map(invoice => invoice.invoiceNumber).filter(Boolean));
        if (matches.size === 1) [number] = matches;
      } else if (itineraryCount === 1 && taxis.length === 1) {
        number = taxis[0].invoiceNumber;
      }
    }
    if (!/^\d{8}(?:\d{12})?$/.test(number || '')) {
      const detail = itinerary ? '无法确定对应号码，请同时选择对应的打车发票。' : '未识别到发票号码，请核对文件或在文件名中填入号码后重试。';
      throw new Error(`「${path.basename(file)}」${detail}`);
    }
    return { stem: safeName(name + number), extension: extension(file), itinerary };
  });
}

async function writeBatch(directory, proposals, write) {
  const used = new Set((await fsp.readdir(directory)).map(name => name.normalize('NFC').toLowerCase()));
  const names = [];
  // Reserve the _1 suffix for itineraries before naming any invoice copies.
  for (const [index, proposed] of proposals.entries()) {
    if (!proposed.itinerary) continue;
    const base = proposed.stem.normalize('NFC');
    let name = `${base}_1.${proposed.extension}`;
    for (let suffix = 2; used.has(name.toLowerCase()); suffix++) name = `${base}_${suffix}_1.${proposed.extension}`;
    used.add(name.toLowerCase());
    names[index] = name;
  }
  for (const [index, proposed] of proposals.entries()) {
    if (!names[index]) names[index] = uniqueFilename(`${proposed.stem.normalize('NFC')}.${proposed.extension}`, used);
  }
  const staging = await fsp.mkdtemp(path.join(directory, '.Reimbur-'));
  const written = [];
  try {
    for (const [index, name] of names.entries()) {
      try { await write(index, path.join(staging, name)); }
      catch (error) { throw new Error(`「${name}」${error.message}`); }
    }
    for (const name of names) {
      const target = path.join(directory, name);
      await fsp.copyFile(path.join(staging, name), target, fs.constants.COPYFILE_EXCL);
      written.push(target);
    }
    return written;
  } catch (error) {
    await Promise.allSettled(written.map(file => fsp.unlink(file)));
    throw error;
  } finally {
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => {});
  }
}

async function writeDocument(destination, data) {
  const temporary = `${destination}.${randomUUID()}.tmp`;
  try {
    await fsp.writeFile(temporary, data, { flag: 'wx' });
    await fsp.rename(temporary, destination);
  } finally {
    await fsp.rm(temporary, { force: true }).catch(() => {});
  }
}

function ledgerFromInvoices(files, metadata, options) {
  const rows = [];
  let missing = 0;
  let skipped = 0;
  for (const [index, file] of metadata.entries()) {
    if (file.role === 'itinerary') { skipped++; continue; }
    const number = file.invoiceNumber || '';
    const amount = file.amount ?? 0;
    if (!number || file.amount == null) missing++;
    rows.push({
      date: file.invoiceDate || options.fallbackDate,
      claimant: String(options.claimant || '').trim(),
      number, invoiceAmount: amount, reimbursementAmount: amount,
      detail: file.suggestedKind || stem(files[index]), purpose: String(options.purpose || '').trim()
    });
  }
  if (!rows.length) throw new Error('未找到发票。打车行程单不计入报销清单。');
  const result = [`已写入 ${rows.length} 条发票记录`];
  if (skipped) result.push(`未计入 ${skipped} 份打车行程单`);
  if (missing) result.push(`${missing} 份发票的号码或金额未识别，请在 Excel 中核对`);
  return { rows, detail: result.join('；') + '。' };
}

async function readSources(files, read) {
  const result = [];
  for (const file of files) {
    try { result.push(...await read(await fsp.readFile(file))); }
    catch (error) { throw new Error(`「${path.basename(file)}」${error.message}`); }
  }
  return result;
}

async function executeTool(tool, paths, payload, readImage) {
  const { files, destination, original } = paths;
  const { images, pages, metadata, claimant, pdfs } = payload;
  if (tool === 'imageToPDF') {
    if (images?.length !== files.length) throw new Error('转换结果与所选文件不一致。');
    const proposals = files.map(file => ({ stem: safeName(stem(file)), extension: 'pdf' }));
    return { files: await writeBatch(destination, proposals, async (index, target) => fsp.writeFile(target, await createImagePDF(images[index]))) };
  }
  if (tool === 'pdfToWord') {
    if (pdfs?.length !== files.length) throw new Error('转换结果与所选文件不一致。');
    const proposals = files.map(file => ({ stem: safeName(stem(file)), extension: 'docx' }));
    return { files: await writeBatch(destination, proposals, async (index, target) => {
      const document = await createPDFDocx(pdfs[index], path.basename(files[index]));
      await fsp.writeFile(target, document);
    }) };
  }
  if (['renameInvoices', 'generateLedger'].includes(tool) && metadata?.length !== files.length) {
    throw new Error('识别结果与所选文件不一致。');
  }
  if (tool === 'renameInvoices') {
    const proposals = renamedInvoices(files, metadata, claimant);
    return { files: await writeBatch(destination, proposals, (index, target) => fsp.copyFile(files[index], target)) };
  }
  let buffer, detail = '';
  switch (tool) {
    case 'mergeWord':
      buffer = await createPrintDocx(await readSources(files, bytes => readPrintImages(bytes, readImage)));
      break;
    case 'mergeLedger':
      buffer = createLedgerXlsx(await readSources(files, readLedgerRows));
      break;
    case 'generateWord':
      buffer = await createPrintDocx(pages);
      break;
    case 'appendWord':
      buffer = await appendPrintDocx(await fsp.readFile(original), pages);
      break;
    case 'generateLedger': {
      const ledger = ledgerFromInvoices(files, metadata, payload);
      buffer = createLedgerXlsx(ledger.rows);
      detail = ledger.detail;
      break;
    }
    default:
      throw new Error('无法识别所选工具。');
  }
  await writeDocument(destination, buffer);
  return { files: [destination], detail };
}

function registerUtilityIpc({ ipcMain, dialog, shell, nativeImage, getWindow, readInvoice, storeAttachments }) {
  let session;
  const check = (event, id) => {
    if (event.sender !== getWindow()?.webContents || !session || session.id !== id) {
      throw new Error('请重新打开工具后再试。');
    }
    return session;
  };
  const picker = (file, extensions) => {
    if (!extensions.includes(extension(file))) throw new Error(`不支持的文件：${path.basename(file)}`);
  };
  ipcMain.handle('utility:begin', (event, tool) => {
    if (event.sender !== getWindow()?.webContents || (!TOOLS.has(tool) && tool !== 'importInvoices') || session?.running) {
      throw new Error('无法打开文件操作窗口。');
    }
    session = { id: randomUUID(), tool, sources: new Map(), allowed: new Map(), original: null, destination: null, outputs: [] };
    return session.id;
  });
  ipcMain.handle('utility:end', (event, id) => {
    if (event.sender === getWindow()?.webContents && session?.id === id && !session.running) session = null;
  });
  ipcMain.handle('utility:pick', async (event, id, original) => {
    const job = check(event, id);
    if (job.running || (original && job.tool !== 'appendWord')) throw new Error('当前无法选择文件。');
    const { title, extensions } = job.tool === 'importInvoices' ? INVOICE_IMPORT : TOOLS.get(job.tool);
    const allowed = original ? ['docx'] : extensions;
    const result = await dialog.showOpenDialog(getWindow(), {
      title: original ? '选择原 Word 文档' : title,
      properties: original ? ['openFile'] : ['openFile', 'multiSelections'],
      filters: [{ name: original ? 'Word 文档' : job.tool === 'importInvoices' ? 'PDF 文件' : '支持的文件', extensions: allowed }]
    });
    if (result.canceled) return [];
    check(event, id);
    const files = [];
    for (const file of result.filePaths) {
      picker(file, allowed);
      const canonical = normalized(await fsp.realpath(file));
      if (original) {
        job.original = file;
        return [{ name: path.basename(file) }];
      }
      let token = job.allowed.get(canonical);
      if (!token) {
        token = randomUUID();
        job.allowed.set(canonical, token);
        job.sources.set(token, file);
      }
      files.push({ id: token, name: path.basename(job.sources.get(token)) });
    }
    return files;
  });
  ipcMain.handle('attachment:store-selected', async (event, id, tokens) => {
    const job = check(event, id);
    if (job.running || job.tool !== 'importInvoices' || !Array.isArray(tokens) || !tokens.length) {
      throw new Error('请选择要导入的 PDF 文件。');
    }
    const files = [...new Set(tokens)].map(token => job.sources.get(token));
    if (files.some(file => !file || extension(file) !== 'pdf')) throw new Error('请选择要导入的 PDF 文件。');
    job.running = true;
    try {
      return await storeAttachments(files);
    } finally {
      job.running = false;
    }
  });
  ipcMain.handle('utility:read', async (event, id, token) => {
    const job = check(event, id);
    const source = job.sources.get(token);
    if (job.tool === 'importInvoices' || !source || !INVOICES.includes(extension(source))) throw new Error('请选择 PDF 或图片文件。');
    return readInvoice(source);
  });
  ipcMain.handle('utility:destination', async (event, id) => {
    const job = check(event, id);
    if (job.running || job.tool === 'importInvoices') throw new Error('当前无法选择保存位置。');
    const { title, output } = TOOLS.get(job.tool);
    job.destination = null;
    const result = output ? await dialog.showSaveDialog(getWindow(), {
      title,
      defaultPath: `${job.original ? safeName(stem(job.original)) + '-追加' : title}.${output}`,
      filters: [{ name: output === 'docx' ? 'Word 文档' : 'Excel 工作簿', extensions: [output] }]
    }) : await dialog.showOpenDialog(getWindow(), { title: '选择输出文件夹', properties: ['openDirectory', 'createDirectory'] });
    if (result.canceled) return false;
    check(event, id);
    const selected = output ? result.filePath : result.filePaths[0];
    if (!selected) return false;
    job.destination = output && extension(selected) !== output ? selected + '.' + output : selected;
    return true;
  });
  ipcMain.handle('utility:run', async (event, id, payload) => {
    const job = check(event, id);
    const tool = TOOLS.get(job.tool);
    const files = Array.isArray(payload?.ids) ? [...new Set(payload.ids)].map(token => job.sources.get(token)) : [];
    if (!tool || job.running || !job.destination || files.some(file => !file) || files.length < (tool.minimum || 1) ||
        (job.tool === 'appendWord' && !job.original)) throw new Error('请选择所需文件和保存位置。');
    const destination = job.destination;
    job.destination = null;
    job.running = true;
    job.outputs = [];
    try {
      if (tool.output) {
        const parent = await fsp.realpath(path.dirname(destination));
        const canonical = await fsp.realpath(destination).catch(error => {
          if (error.code !== 'ENOENT') throw error;
          return path.join(parent, path.basename(destination));
        });
        const inputs = await Promise.all([...files, ...(job.original ? [job.original] : [])].map(file => fsp.realpath(file)));
        if (inputs.some(file => normalized(file) === normalized(canonical))) {
          throw new Error('请选择不同的保存位置，避免覆盖源文件。');
        }
      }
      const readImage = buffer => {
        const image = nativeImage.createFromBuffer(buffer);
        if (image.isEmpty()) return null;
        return { ...image.getSize(), dataUrl: image.toDataURL() };
      };
      const result = await executeTool(job.tool, { files, destination, original: job.original }, payload, readImage);
      job.outputs = result.files;
      return { count: job.outputs.length, detail: result.detail };
    } finally {
      job.running = false;
    }
  });
  ipcMain.handle('utility:reveal', (event, id) => {
    const { outputs } = check(event, id);
    if (outputs.length) shell.showItemInFolder(outputs[0]);
  });
}

module.exports = { registerUtilityIpc };
