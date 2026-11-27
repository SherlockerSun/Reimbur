const { app, BrowserWindow, ipcMain, dialog, shell, Menu, clipboard, nativeImage } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const initSqlJs = require('sql.js');
const { createLedgerXlsx } = require('./ledger-xlsx');
const archiver = require('archiver');
const Tesseract = require('tesseract.js');
const { createPrintDocx } = require('./print-docx');
const { registerUtilityIpc } = require('./utility-tools');

let mainWindow = null;
let database = null;
let databaseError = '';
let databaseWrites = Promise.resolve();
let databasePath = '';
let attachmentRoot = '';
let sqlModulePromise = null;
let ocrWorkerPromise = null;
let allowWindowClose = false;
let closePromptOpen = false;
const execFileAsync = promisify(execFile);

function dataRoot() {
  return process.env.REIMBUR_WINDOWS_DATA_DIR || app.getPath('userData');
}

function uuid() {
  return require('crypto').randomUUID().toUpperCase();
}

function safeStem(value, fallback = '报销记录') {
  const stem = String(value || '').replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim().replace(/[. ]+$/g, '');
  return stem || fallback;
}

function sqlWasmPath() {
  const packaged = path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
  if (fs.existsSync(packaged)) return packaged;
  return path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
}

async function getSql() {
  if (!sqlModulePromise) sqlModulePromise = initSqlJs({ locateFile: () => sqlWasmPath() });
  return sqlModulePromise;
}

function ocrLanguagePath() {
  const packaged = path.join(process.resourcesPath, 'app.asar.unpacked', 'electron', 'ocr-lang');
  return fs.existsSync(packaged) ? packaged : path.join(__dirname, 'ocr-lang');
}

function ocrWorkerPath() {
  const packaged = path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'tesseract.js', 'src', 'worker-script', 'node', 'index.js');
  return fs.existsSync(packaged) ? packaged : path.join(__dirname, '..', 'node_modules', 'tesseract.js', 'src', 'worker-script', 'node', 'index.js');
}

function ocrCachePath() {
  const cache = path.join(app.getPath('userData'), 'ocr-cache-v6');
  fs.mkdirSync(cache, { recursive: true });
  return cache;
}

async function getOcrWorker() {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = Tesseract.createWorker(['chi_sim', 'eng'], 1, {
      langPath: ocrLanguagePath(),
      workerPath: ocrWorkerPath(),
      cachePath: ocrCachePath(),
      logger: () => {}
    }).catch(error => {
      ocrWorkerPromise = null;
      throw error;
    });
  }
  return ocrWorkerPromise;
}

async function persistDatabase() {
  if (!database || !databasePath) return;
  const temporary = `${databasePath}.tmp`;
  await fsp.writeFile(temporary, Buffer.from(database.export()));
  await fsp.rename(temporary, databasePath);
}

async function openDatabase() {
  const root = dataRoot();
  attachmentRoot = path.join(root, 'Attachments');
  await fsp.mkdir(attachmentRoot, { recursive: true });
  databasePath = path.join(root, 'reimbur.sqlite3');
  const SQL = await getSql();
  database = fs.existsSync(databasePath)
    ? new SQL.Database(new Uint8Array(await fsp.readFile(databasePath)))
    : new SQL.Database();
  database.run('CREATE TABLE IF NOT EXISTS claims (id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL, updated_at REAL NOT NULL, payload BLOB NOT NULL)');
  database.run('CREATE INDEX IF NOT EXISTS claims_updated ON claims(updated_at DESC)');
  database.run('PRAGMA user_version=1');
  if (!fs.existsSync(databasePath)) await persistDatabase();
}

function listClaims() {
  if (!database) return [];
  const result = database.exec('SELECT payload FROM claims ORDER BY updated_at DESC');
  if (!result.length) return [];
  const index = result[0].columns.indexOf('payload');
  return result[0].values.map(row => {
    const value = row[index];
    const text = typeof value === 'string' ? value : Buffer.from(value).toString('utf8');
    return JSON.parse(text);
  });
}

async function saveClaim(payload) {
  const claim = JSON.parse(JSON.stringify(payload));
  claim.updatedAt = new Date().toISOString();
  const blob = Buffer.from(JSON.stringify(claim), 'utf8');
  await writeDatabase(() => database.run(
    'INSERT INTO claims(id,title,kind,updated_at,payload) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,kind=excluded.kind,updated_at=excluded.updated_at,payload=excluded.payload',
    [String(claim.id), String(claim.title || ''), String(claim.kind || ''), Date.parse(claim.updatedAt), blob]
  ));
  return claim;
}

async function deleteClaims(ids) {
  await writeDatabase(() => {
    for (const id of ids || []) database.run('DELETE FROM claims WHERE id=?', [String(id)]);
  });
}

function writeDatabase(change) {
  const writing = databaseWrites.then(async () => {
    if (!database) throw new Error('数据库尚未就绪，无法保存。');
    const previous = database.export();
    try {
      change();
      await persistDatabase();
    } catch (error) {
      const SQL = await getSql();
      database.close();
      database = new SQL.Database(previous);
      throw error;
    }
  });
  databaseWrites = writing.catch(() => {});
  return writing;
}

function insideAttachmentRoot(relative) {
  if (!relative) return null;
  const resolved = path.resolve(attachmentRoot, String(relative || ''));
  return resolved.startsWith(attachmentRoot + path.sep) ? resolved : null;
}

function mimeFor(file) {
  switch (path.extname(file).toLowerCase()) {
    case '.pdf': return 'application/pdf';
    case '.png': return 'image/png';
    case '.jpg':
    case '.jpeg': return 'image/jpeg';
    case '.webp': return 'image/webp';
    case '.gif': return 'image/gif';
    case '.bmp': return 'image/bmp';
    case '.tif':
    case '.tiff': return 'image/tiff';
    case '.heic': return 'image/heic';
    case '.heif': return 'image/heif';
    default: return 'application/octet-stream';
  }
}

async function attachmentImagePreview(file, mime) {
  const image = nativeImage.createFromPath(file);
  if (!image.isEmpty()) return image.toDataURL();
  if (!/^image\/(heic|heif|tiff)$/.test(mime)) return null;
  const temporary = await fsp.mkdtemp(path.join(app.getPath('temp'), 'reimbur-image-'));
  const output = path.join(temporary, 'preview.png');
  try {
    if (process.platform === 'win32') {
      const literal = value => "'" + value.replaceAll("'", "''") + "'";
      const script = `
        Add-Type -AssemblyName PresentationCore
        $inputStream = [System.IO.File]::OpenRead(${literal(file)})
        try {
          $frame = [System.Windows.Media.Imaging.BitmapDecoder]::Create($inputStream, 'PreservePixelFormat', 'OnLoad').Frames[0]
          $encoder = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
          $encoder.Frames.Add($frame)
          $outputStream = [System.IO.File]::Create(${literal(output)})
          try { $encoder.Save($outputStream) } finally { $outputStream.Dispose() }
        } finally { $inputStream.Dispose() }
      `;
      await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true });
    } else if (process.platform === 'darwin') {
      await execFileAsync('sips', ['-s', 'format', 'png', file, '--out', output]);
    } else {
      return null;
    }
    return `data:image/png;base64,${(await fsp.readFile(output)).toString('base64')}`;
  } catch {
    throw new Error(`无法读取图片 ${path.basename(file)}。请确认系统支持该图片格式，或选择 PNG、JPEG 图片。`);
  } finally {
    await fsp.rm(temporary, { recursive: true, force: true });
  }
}

function createWindow() {
  allowWindowClose = false;
  closePromptOpen = false;
  const windowsTitleBar = process.platform === 'win32' ? {
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#1e3040', symbolColor: '#f4f7fb', height: 36 }
  } : {};
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1180,
    minHeight: 760,
    backgroundColor: '#f4f7fb',
    title: 'Reimbur',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    ...windowsTitleBar,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  });
  mainWindow.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  mainWindow.webContents.on('did-finish-load', () => {
    if (closePromptOpen) mainWindow.webContents.send('window:close-confirmation-requested');
  });
  mainWindow.on('close', event => {
    if (allowWindowClose || process.env.REIMBUR_SMOKE_SCREENSHOT) return;
    event.preventDefault();
    if (closePromptOpen) return;
    closePromptOpen = true;
    mainWindow.webContents.send('window:close-confirmation-requested');
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  if (process.env.REIMBUR_SMOKE_SCREENSHOT) {
    mainWindow.webContents.once('did-finish-load', async () => {
      const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
      try {
        await wait(500);
        const destination = process.env.REIMBUR_SMOKE_SCREENSHOT;
        await fsp.mkdir(path.dirname(destination), { recursive: true });
        await fsp.writeFile(destination, (await mainWindow.webContents.capturePage()).toPNG());
        await mainWindow.webContents.executeJavaScript(`document.querySelector('[data-kind="出差"]').click()`);
        await wait(250);
        await mainWindow.webContents.executeJavaScript(`document.querySelector('[data-action="new-claim"]').click()`);
        await wait(700);
        await mainWindow.webContents.executeJavaScript(`
          const department = document.querySelector('[data-field="department"]');
          if (department) { department.value = '软件部'; department.dispatchEvent(new Event('change', { bubbles: true })); }
          const purpose = document.querySelector('[data-field="tripPurpose"]');
          if (purpose) { purpose.value = '客户项目现场支持'; purpose.dispatchEvent(new Event('change', { bubbles: true })); }
          const traveler = document.getElementById('traveler-input');
          if (traveler) { traveler.value = '张三 李四'; traveler.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }
        `);
        await wait(700);
        await fsp.writeFile(destination.replace(/\.png$/i, '-claim.png'), (await mainWindow.webContents.capturePage()).toPNG());
        await mainWindow.webContents.executeJavaScript(`
          document.querySelector('[data-action="add-expense"]')?.click();
          setTimeout(() => { document.getElementById('main-content').scrollTo({ top: 720, behavior: 'instant' }); }, 100);
        `);
        await wait(600);
        await fsp.writeFile(destination.replace(/\.png$/i, '-expenses.png'), (await mainWindow.webContents.capturePage()).toPNG());
      } catch (error) {
        console.error('Smoke screenshot failed', error);
      } finally {
        app.quit();
      }
    });
  }
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function makeMenu() {
  return Menu.buildFromTemplate([
    {
      label: '文件',
      submenu: [
        { label: '新建出差报销', accelerator: 'CmdOrCtrl+1', click: () => mainWindow?.webContents.send('menu:new', '出差') },
        { label: '新建计日报销', accelerator: 'CmdOrCtrl+2', click: () => mainWindow?.webContents.send('menu:new', '餐补') },
        { label: '新建抵扣报销', accelerator: 'CmdOrCtrl+3', click: () => mainWindow?.webContents.send('menu:new', '补助') },
        { type: 'separator' },
        { label: '设置', accelerator: 'CmdOrCtrl+,', click: () => mainWindow?.webContents.send('menu:settings') },
        { role: 'quit', label: '退出' }
      ]
    },
    {
      label: '视图',
      submenu: [
        { label: '首页', accelerator: 'CmdOrCtrl+H', click: () => mainWindow?.webContents.send('menu:home') },
        { type: 'separator' },
        { role: 'reload', label: '刷新' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' }
      ]
    },
    {
      label: '帮助',
      submenu: [{ label: 'GitHub 项目主页', click: () => shell.openExternal('https://github.com/SherlockerSun/Reimbur') }]
    }
  ]);
}

async function renderFormImage(markup) {
  const surface = new BrowserWindow({
    show: false, frame: false, useContentSize: true, backgroundColor: '#ffffff',
    webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true }
  });
  try {
    await surface.loadFile(path.join(__dirname, '..', 'src', 'form-image.html'));
    const { width, height } = await surface.webContents.executeJavaScript(`
      (async () => {
        document.body.innerHTML = ${JSON.stringify(markup)};
        const paper = document.body.firstElementChild;
        await document.fonts.ready;
        return { width: paper.offsetWidth, height: paper.offsetHeight };
      })()
    `);
    const scale = Math.min(2, 8192 / Math.max(width, height));
    const pixelWidth = Math.ceil(width * scale), pixelHeight = Math.ceil(height * scale);
    surface.setContentSize(pixelWidth, pixelHeight);
    surface.webContents.setZoomFactor(scale);
    await surface.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const image = await surface.webContents.capturePage({ x: 0, y: 0, width: pixelWidth, height: pixelHeight });
    if (image.isEmpty()) throw new Error('无法生成报销单图片。');
    return image.toPNG();
  } finally {
    surface.destroy();
  }
}

async function storeAttachments(sources) {
  const imported = [];
  const createdFolders = [];
  try {
    for (const source of sources) {
      const id = uuid();
      const original = path.basename(source);
      const folder = path.join(attachmentRoot, id);
      await fsp.mkdir(folder, { recursive: true });
      createdFolders.push(folder);
      const storedName = `${id}/${original}`;
      await fsp.copyFile(source, path.join(attachmentRoot, storedName));
      imported.push({
        id,
        name: original,
        storedName,
        amount: 0,
        pageCount: 1,
        number: null,
        sourceName: original,
        mime: mimeFor(source)
      });
    }
    return imported;
  } catch (error) {
    await Promise.allSettled(createdFolders.map(folder => fsp.rm(folder, { recursive: true, force: true })));
    throw error;
  }
}

function registerIpc() {
  registerUtilityIpc({
    ipcMain, dialog, shell, nativeImage, getWindow: () => mainWindow, storeAttachments,
    readInvoice: async file => {
      const mime = mimeFor(file);
      const previewDataUrl = mime.startsWith('image/') ? await attachmentImagePreview(file, mime) : null;
      return { data: await fsp.readFile(file), mime, previewDataUrl };
    }
  });
  ipcMain.handle('db:list', () => listClaims());
  ipcMain.handle('claim:save', (_event, claim) => saveClaim(claim));
  ipcMain.handle('claim:delete', (_event, ids) => deleteClaims(ids));
  ipcMain.handle('system:data-path', () => ({ root: dataRoot(), database: databasePath, attachments: attachmentRoot, ready: Boolean(database), error: databaseError }));
  ipcMain.handle('system:open-data-dir', () => shell.openPath(dataRoot()));
  ipcMain.handle('system:copy', (_event, text) => { clipboard.writeText(String(text || '')); return true; });
  ipcMain.handle('system:open-external', (_event, url) => {
    if (!/^https:\/\//i.test(String(url || ''))) throw new Error('仅支持打开 HTTPS 链接');
    return shell.openExternal(url);
  });

  ipcMain.handle('window:close-confirmation-response', async (event, close) => {
    const window = mainWindow;
    if (!closePromptOpen || event.sender !== window?.webContents) return false;
    if (close === true) await databaseWrites;
    closePromptOpen = false;
    if (close !== true) return true;
    allowWindowClose = true;
    setImmediate(() => {
      if (!window.isDestroyed()) window.close();
    });
    return true;
  });

  ipcMain.handle('form:save-image', async (event, { title, markup }) => {
    if (event.sender !== mainWindow?.webContents || typeof markup !== 'string' ||
        !/^<div class="(?:trip-form-paper|reimbursement-paper)"[ >]/.test(markup)) {
      throw new Error('找不到要保存的报销单。');
    }
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '保存报销单图片',
      defaultPath: `${safeStem(title)}-报销单.png`,
      filters: [{ name: 'PNG 图片', extensions: ['png'] }]
    });
    if (result.canceled || !result.filePath) return null;
    const destination = /\.png$/i.test(result.filePath) ? result.filePath : `${result.filePath}.png`;
    const buffer = await renderFormImage(markup);
    const temporary = `${destination}.${uuid()}.tmp`;
    try {
      await fsp.writeFile(temporary, buffer);
      await fsp.rename(temporary, destination);
    } finally {
      await fsp.rm(temporary, { force: true }).catch(() => {});
    }
    return destination;
  });

  ipcMain.handle('attachment:import', async (_event, options = {}) => {
    const owner = BrowserWindow.getFocusedWindow() || mainWindow;
    const images = ['png', 'jpg', 'jpeg', 'heic', 'heif', 'tif', 'tiff', 'bmp', 'gif'];
    const filters = options.coverImage
      ? [{ name: '图片文件', extensions: images }]
      : [{ name: 'PDF 文件', extensions: ['pdf'] }];
    const result = await dialog.showOpenDialog(owner, {
      title: options.title || '导入发票',
      properties: options.single ? ['openFile'] : ['openFile', 'multiSelections'],
      filters
    });
    if (result.canceled) return [];
    const invalid = result.filePaths.find(source => !filters[0].extensions.includes(path.extname(source).slice(1).toLowerCase()));
    if (invalid) throw new Error(`不支持的${options.coverImage ? '图片' : 'PDF'}文件：${path.basename(invalid)}`);
    return storeAttachments(result.filePaths);
  });

  ipcMain.handle('attachment:read', async (_event, storedName) => {
    const file = insideAttachmentRoot(storedName);
    if (!file || !fs.existsSync(file)) throw new Error('附件文件不存在，可能已被移动或删除。');
    const mime = mimeFor(file);
    let previewDataUrl = null;
    if (/^image\//.test(mime)) {
      previewDataUrl = await attachmentImagePreview(file, mime);
    }
    return { data: await fsp.readFile(file), mime, name: path.basename(file), previewDataUrl };
  });

  ipcMain.handle('attachment:ocr', async (_event, payload = {}) => {
    const images = (payload.images || []).filter(image => /^data:image\//.test(String(image)));
    const storedFile = payload.storedName ? insideAttachmentRoot(payload.storedName) : null;
    if (!images.length && (!storedFile || !fs.existsSync(storedFile))) throw new Error('没有可供识别的图片或 PDF 页面。');
    try {
      const worker = await getOcrWorker();
      const pages = [];
      const storedIsPdf = storedFile && path.extname(storedFile).toLowerCase() === '.pdf';
      if (storedFile && !storedIsPdf) {
        let result = await worker.recognize(storedFile);
        if (!result?.data?.text) {
          const image = nativeImage.createFromPath(storedFile);
          if (!image.isEmpty()) result = await worker.recognize(image.toPNG());
        }
        if (result?.data?.text) pages.push(result.data.text);
      }
      for (const image of images.slice(0, 2)) {
        const bytes = Buffer.from(String(image).split(',')[1] || '', 'base64');
        const result = await worker.recognize(bytes);
        if (result?.data?.text) pages.push(result.data.text);
      }
      return pages.join('\n');
    } catch (error) {
      const worker = await ocrWorkerPromise?.catch(() => null);
      ocrWorkerPromise = null;
      await worker?.terminate().catch(() => {});
      throw error;
    }
  });

  ipcMain.handle('attachment:duplicate', async (_event, storedName) => {
    const source = insideAttachmentRoot(storedName);
    if (!source || !fs.existsSync(source)) throw new Error('原附件文件不存在，无法复制。');
    const id = uuid(), name = path.basename(source), folder = path.join(attachmentRoot, id);
    await fsp.mkdir(folder, { recursive: true });
    const nextStoredName = `${id}/${name}`;
    await fsp.copyFile(source, path.join(attachmentRoot, nextStoredName));
    return { id, storedName: nextStoredName };
  });

  ipcMain.handle('attachment:copy-file', async (_event, storedName) => {
    const file = insideAttachmentRoot(storedName);
    if (!file || !fs.existsSync(file)) throw new Error('附件文件不存在，无法复制。');
    if (/\.(png|jpe?g|webp|bmp|gif)$/i.test(file)) {
      const image = nativeImage.createFromPath(file);
      if (!image.isEmpty()) { clipboard.writeImage(image); return true; }
    }
    if (process.platform === 'win32') {
      const escaped = file.replaceAll("'", "''");
      const script = `Add-Type -AssemblyName System.Windows.Forms; $files = New-Object System.Collections.Specialized.StringCollection; $files.Add('${escaped}'); [System.Windows.Forms.Clipboard]::SetFileDropList($files)`;
      await execFileAsync('powershell.exe', ['-NoProfile', '-STA', '-Command', script], { windowsHide: true });
    } else {
      clipboard.writeText(file);
    }
    return true;
  });

  ipcMain.handle('attachment:delete', async (_event, storedName) => {
    const file = insideAttachmentRoot(storedName);
    if (!file) return false;
    const folder = path.dirname(file);
    if (folder === attachmentRoot) await fsp.unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
    else await fsp.rm(folder, { recursive: true, force: true });
    return true;
  });

  ipcMain.handle('attachment:export-zip', async (_event, { defaultName, folder, files }) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出发票（含行程单）',
      defaultPath: `${safeStem(defaultName)}.zip`,
      filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }]
    });
    if (result.canceled || !result.filePath) return null;
    const sources = (files || []).map(item => {
      const file = insideAttachmentRoot(item.storedName);
      if (!file || !fs.existsSync(file)) throw new Error(`附件文件不存在：${item.name || item.storedName}`);
      return { item, file };
    });
    const temporary = `${result.filePath}.${uuid()}.tmp`;
    try {
      await new Promise((resolve, reject) => {
        const output = fs.createWriteStream(temporary);
        const archive = archiver('zip', { zlib: { level: 9 } });
        const fail = error => {
          archive.abort();
          output.destroy();
          reject(error);
        };
        output.on('close', resolve);
        output.on('error', fail);
        archive.on('error', fail);
        archive.on('warning', fail);
        archive.pipe(output);
        const used = new Set();
        for (const { item, file } of sources) {
          const display = path.basename(item.name || path.basename(file));
          const ext = path.extname(path.basename(file));
          const name = safeStem(path.basename(display, path.extname(display)), '附件') + ext;
          let candidate = name, index = 1;
          while (used.has(candidate.toLowerCase())) {
            const suffix = path.extname(name);
            candidate = `${path.basename(name, suffix)}_${index++}${suffix}`;
          }
          used.add(candidate.toLowerCase());
          archive.file(file, { name: folder ? `${safeStem(folder)}/${candidate}` : candidate });
        }
        archive.finalize().catch(fail);
      });
      await fsp.rename(temporary, result.filePath);
    } finally {
      await fsp.rm(temporary, { force: true }).catch(() => {});
    }
    return result.filePath;
  });

  ipcMain.handle('ledger:export', async (_event, { defaultName, rows }) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出报销清单',
      defaultPath: `${safeStem(defaultName)}-报销清单.xlsx`,
      filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }]
    });
    if (result.canceled || !result.filePath) return null;
    const buffer = createLedgerXlsx(rows || []);
    const temporary = `${result.filePath}.${uuid()}.tmp`;
    try {
      await fsp.writeFile(temporary, buffer);
      await fsp.rename(temporary, result.filePath);
    } finally {
      await fsp.rm(temporary, { force: true }).catch(() => {});
    }
    return result.filePath;
  });

  ipcMain.handle('print:docx', async (_event, { defaultName, pages }) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '打印发票',
      defaultPath: `${safeStem(defaultName)}-打印发票.docx`,
      filters: [{ name: 'Word 文档', extensions: ['docx'] }]
    });
    if (result.canceled || !result.filePath) return null;
    const buffer = await createPrintDocx(pages);
    const temporary = `${result.filePath}.${uuid()}.tmp`;
    try {
      await fsp.writeFile(temporary, buffer);
      await fsp.rename(temporary, result.filePath);
    } finally {
      await fsp.rm(temporary, { force: true }).catch(() => {});
    }
    return result.filePath;
  });

  ipcMain.handle('app:version', () => app.getVersion());
}

app.whenReady().then(async () => {
  if (process.platform === 'win32') app.setAppUserModelId('com.reimbur.windows');
  try {
    await openDatabase();
  } catch (error) {
    database?.close();
    database = null;
    databaseError = error.message || String(error);
    console.error(error);
  }
  registerIpc();
  Menu.setApplicationMenu(makeMenu());
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}).catch(error => {
  dialog.showErrorBox('Reimbur 启动失败', error.stack || error.message || String(error));
  app.quit();
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('will-quit', () => {
  try { database?.close(); } catch (_) {}
  ocrWorkerPromise?.then(worker => worker.terminate()).catch(() => {});
});
