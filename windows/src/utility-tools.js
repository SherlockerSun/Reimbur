'use strict';

const utilityTools = [
  { key: 'imageToPDF', title: '图片转PDF', icon: 'image', detail: '批量选择图片，每张图片分别转换为一份单页 PDF。', folder: true, read: 'image' },
  { key: 'pdfToWord', title: 'PDF转WORD', icon: 'fileText', detail: '批量将 PDF 转为独立的 Word 文档，可保留版式或提取可编辑文字。', folder: true, read: 'pdfToWord' },
  { key: 'mergeWord', title: '合并打印文档', icon: 'copy', detail: '按附件顺序合并 Reimbur 导出的 DOCX，每页上下各排一张。', minimum: 2 },
  { key: 'mergeLedger', title: '合并报销清单', icon: 'stack', detail: '将 Reimbur 导出的 XLSX 合为一张清单，保留一次表头并重新编号。', minimum: 2 },
  { key: 'renameInvoices', title: '重命名发票', icon: 'edit', detail: '按「报销人姓名 + 发票号码」另存副本，打车行程单追加 _1。', folder: true, read: 'metadata' },
  { key: 'generateWord', title: '生成打印文档', icon: 'printer', detail: '将 PDF 或图片排成 Word 打印文档，每页上下各一张，火车票打印两份。', read: 'print' },
  { key: 'generateLedger', title: '生成报销清单', icon: 'table', detail: '从 PDF 或图片识别发票号码、金额和日期，导出 Excel 清单。', read: 'metadata' },
  { key: 'appendWord', title: '文档追加发票', icon: 'filePlus', detail: '将 PDF 或图片发票追加到 Word 末尾，优先填满 Reimbur 打印文档末页的下半页。', original: true, read: 'print' }
];
const invoiceImportTool = { title: '导入发票', detail: '本次导入的发票将归入所选报销人。' };

let utilityDialog = null;

async function prepareWordPDF(data, editableText) {
  let pdf;
  try {
    pdf = await openAttachmentPdf(data.data);
  } catch (_) {
    throw new Error('无法打开，请确认文件为可读取且无需密码的 PDF。');
  }
  try {
    if (!pdf.numPages) throw new Error('PDF 中没有可转换的页面。');
    const pages = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      try {
        if (editableText) {
          const { items } = await page.getTextContent();
          const text = items.map(item => (item.str || '') + (item.hasEOL ? '\n' : '')).join('').trim();
          if (text) {
            pages.push({ text });
            continue;
          }
        }
        const { width, height } = page.getViewport({ scale: 1 });
        if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
          throw new Error('PDF 页面尺寸无效。');
        }
        const canvas = await renderPdfCanvas(page, Math.min(3.5, 2600 / Math.max(width, height)));
        try {
          pages.push({ width, height, dataUrl: canvas.toDataURL('image/png') });
        } finally {
          canvas.width = canvas.height = 0;
        }
      } catch (error) {
        throw new Error('第 ' + number + ' 页转换失败。' + error.message);
      } finally {
        await page.cleanup?.();
      }
    }
    return pages;
  } finally {
    await pdf.destroy();
  }
}

function renderUtilities() {
  document.getElementById('main-content').innerHTML = `
    <div class="utility-page">
      ${pageHeader({ title: '常用工具', subtitle: '批量整理发票和报销文档，无需新建报销记录。' })}
      <div class="utility-grid">
        ${utilityTools.map(tool => `<button type="button" class="utility-card card" data-action="open-utility" data-tool="${tool.key}">
          <span class="utility-icon">${uiIcon(tool.icon)}</span>
          <span><strong>${tool.title}</strong><small>${tool.detail}</small></span>
        </button>`).join('')}
      </div>
    </div>`;
}

function bindUtilityReordering(filesView, moveFile) {
  const scroller = filesView.closest('.utility-body');
  let drag = null;

  function position() {
    const { list, rows, from, height, grabOffset, y } = drag;
    const top = Math.max(0, Math.min((rows.length - 1) * height, y - list.getBoundingClientRect().top - grabOffset));
    const to = Math.round(top / height);
    rows[from].style.transform = `translateY(${top - from * height}px)`;
    if (to === drag.to) return;
    drag.to = to;
    rows.forEach((row, index) => {
      if (index === from) return;
      const shift = index > from && index <= to ? -height :
        index < from && index >= to ? height : 0;
      row.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  }

  function frame() {
    const { top, bottom } = scroller.getBoundingClientRect();
    const { y } = drag;
    const edge = 34;
    const speed = y < top + edge ? -Math.min(16, (top + edge - y) / 2) :
      y > bottom - edge ? Math.min(16, (y - bottom + edge) / 2) : 0;
    if (speed) scroller.scrollTop += speed;
    position();
    drag.frame = requestAnimationFrame(frame);
  }

  function finish(commit = false) {
    if (!drag) return false;
    const { handle, pointerId, rows, from, to, frame: frameId } = drag;
    drag = null;
    cancelAnimationFrame(frameId);
    if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
    if (commit && from !== to) {
      moveFile(from, to);
    } else {
      rows[from].classList.remove('utility-dragging');
      rows.forEach(row => { row.style.transform = ''; });
    }
    return Boolean(frameId);
  }

  filesView.addEventListener('pointerdown', event => {
    const handle = event.target.closest('[data-utility-grip]:enabled');
    if (drag || !handle || !event.isPrimary || event.button !== 0) return;
    const row = handle.closest('li');
    const list = row.parentElement;
    const rows = Array.from(list.children);
    // A new drag can interrupt the previous drop animation.
    rows.forEach(item => item.getAnimations().forEach(animation => animation.cancel()));
    const { top, height } = row.getBoundingClientRect();
    const y = event.clientY;
    const from = Number(handle.dataset.utilityGrip);
    event.preventDefault();
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
    drag = { handle, list, rows, from, to: from, height, pointerId: event.pointerId,
      grabOffset: y - top, y, startY: y, frame: 0 };
  });

  filesView.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.pointerId) return;
    drag.y = event.clientY;
    if (!drag.frame && Math.abs(drag.y - drag.startY) >= 4) {
      drag.rows[drag.from].classList.add('utility-dragging');
      frame();
    }
  });
  filesView.addEventListener('pointerup', event => {
    if (event.pointerId !== drag?.pointerId) return;
    if (drag.frame) {
      drag.y = event.clientY;
      position();
    }
    finish(true);
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    filesView.addEventListener(type, event => { if (event.pointerId === drag?.pointerId) finish(); });
  }
  return finish;
}

function openUtility(key, trigger, claim = null) {
  if (utilityDialog || state.busy) return;
  if (!API.beginUtility) return showToast('请在 Reimbur 桌面应用中使用此工具。', true);
  const importing = key === 'importInvoices' && Boolean(claim);
  const tool = importing ? invoiceImportTool : utilityTools.find(item => item.key === key);
  if (!tool) return;
  const defaults = String(state.settings.traveler || '').split(/[，,、\s]+/);
  const rename = key === 'renameInvoices', ledger = key === 'generateLedger';
  const minimum = tool.minimum || 1;
  openModal(`<div class="modal-card utility-dialog${importing ? ' invoice-import-modal' : ''}" role="document">
    <header class="modal-header">
      <div><h2 id="utility-title">${tool.title}</h2><p>${tool.detail}</p></div>
      <button type="button" class="btn icon-only" data-action="close-modal" aria-label="关闭">${uiIcon('close')}</button>
    </header>
    <div class="modal-body utility-body">
      ${tool.original ? `<section class="utility-original">
        <div class="utility-section-head"><div><h3>原 Word 文档</h3><p>选择一份 .docx 文件</p></div>
        <button type="button" class="btn" data-utility-pick="original">${iconLabel('folder', '选择 Word 文档')}</button></div>
        <div class="utility-original-name" id="utility-original-name"></div>
      </section>` : ''}
      <div class="utility-section-head">
        <div><h3>${tool.original ? '待追加发票' : '文件列表'}</h3><p>${minimum > 1 ? '至少选择两个文件，输出顺序与列表一致。' : '可以一次选择多个文件。'}</p></div>
        <button type="button" class="btn" data-utility-pick="files">${iconLabel('folder', tool.original ? '导入发票' : '选择文件')}</button>
      </div>
      ${importing ? invoiceClaimantField(claim) : ''}
      ${key === 'pdfToWord' ? '<label class="field"><span class="field-label">转换方式</span><select id="utility-pdf-mode" aria-describedby="utility-pdf-mode-detail"><option value="layout">保留版式</option><option value="text">提取文字</option></select><small class="field-hint" id="utility-pdf-mode-detail"></small></label>' : ''}
      ${rename || ledger ? `<div class="utility-fields">
        <label class="field"><span class="field-label">报销人姓名（${rename ? '必填' : '选填'}）</span>
        <input id="utility-claimant" type="text" maxlength="100" value="${attr(C.uniqueNames(defaults)[0] || '')}" placeholder="输入报销人姓名"></label>
        ${ledger ? `<label class="field"><span class="field-label">用途（选填）</span><input id="utility-purpose" type="text" placeholder="输入用途"></label>
        <label class="field"><span class="field-label">日期未识别时使用</span><input id="utility-date" type="date" value="${C.dayKey()}"></label>` : ''}
      </div>` : ''}
      <div id="utility-files" class="utility-files"></div>
      <span class="utility-sort-status" role="status" aria-live="polite"></span>
      ${importing ? invoiceImportProgress() : ''}
      <div class="utility-feedback" id="utility-feedback" role="status" aria-live="polite" hidden></div>
    </div>
    <footer class="utility-footer">
      <span id="utility-spinner" class="spinner" aria-hidden="true" hidden></span>
      <span id="utility-progress" class="utility-progress" aria-live="polite"></span>
      <button type="button" class="btn" id="utility-close" data-action="close-modal">关闭</button>
      <button type="button" class="btn primary" id="utility-run">${importing ? '确认导入' : tool.folder ? '选择输出文件夹并处理' : '另存为…'}</button>
    </footer>
  </div>`);
  const root = document.getElementById('modal-root');
  document.getElementById('app').inert = true;
  root.setAttribute('aria-labelledby', 'utility-title');
  const modal = root.querySelector('.utility-dialog');
  const filesView = modal.querySelector('#utility-files');
  const progress = modal.querySelector('#utility-progress');
  const spinner = modal.querySelector('#utility-spinner');
  const feedback = modal.querySelector('#utility-feedback');
  const execute = modal.querySelector('#utility-run');
  const pdfMode = modal.querySelector('#utility-pdf-mode');
  const pdfModeDetail = modal.querySelector('#utility-pdf-mode-detail');
  const closeClaimantOptions = importing ? bindInvoiceClaimant(modal, claim) : null;
  const importProgress = modal.querySelector('#invoice-import-progress');
  const files = [];
  const cancelReorder = bindUtilityReordering(filesView, moveFile);
  const current = { trigger, claimId: claim?.id, session: null, busy: false, cancelReorder };
  utilityDialog = current;
  let original = null;
  let succeeded = false;
  const field = selector => modal.querySelector(selector)?.value.trim() || '';

  function update() {
    cancelReorder();
    const busy = current.busy;
    for (const control of modal.querySelectorAll('[data-utility-pick], input, select, [data-action="close-modal"], #import-claimant-toggle')) control.disabled = busy;
    execute.disabled = busy || files.length < minimum || (tool.original && !original) ||
      (rename && !field('#utility-claimant')) || (ledger && !field('#utility-date')) ||
      (importing && !field('#import-claimant-input'));
    spinner.hidden = !busy;
    progress.textContent = busy ? '正在处理…' : `已选择 ${files.length} 个文件`;
    modal.querySelector('#utility-close').textContent = succeeded ? '完成' : importing ? '取消' : '关闭';
    if (pdfMode) {
      pdfModeDetail.textContent = pdfMode.value === 'text'
        ? '以可编辑段落输出 PDF 自带的文字，表格和排版会变化。扫描页保留为图片。'
        : '按原页顺序将页面插入 Word，保留页面外观，文字以图片呈现。';
    }
    if (tool.original) {
      modal.querySelector('#utility-original-name').textContent = original?.name || '尚未选择 Word 文档';
      modal.querySelector('[data-utility-pick="original"] span').textContent = original ? '更换 Word 文档' : '选择 Word 文档';
    }
    filesView.innerHTML = files.length ? `<ol>${files.map((file, index) => `<li>
      <span class="utility-filename" title="${attr(file.name)}">${escapeHTML(file.name)}</span>
      <button type="button" class="btn icon-only" data-utility-grip="${index}" aria-label="调整 ${attr(file.name)} 的顺序" aria-keyshortcuts="ArrowUp ArrowDown" title="拖动排序，或按 ↑ / ↓ 调整" ${busy || files.length < 2 ? 'disabled' : ''}>${uiIcon('grip')}</button>
      <button type="button" class="btn icon-only" data-utility-remove="${index}" aria-label="移除 ${attr(file.name)}" title="移除" ${busy ? 'disabled' : ''}>${uiIcon('trash')}</button>
      </li>`).join('')}</ol>` : '<p class="utility-empty">尚未选择文件</p>';
  }

  function moveFile(from, to) {
    if (current.busy || to < 0 || to >= files.length || from === to) return;
    const tops = Array.from(filesView.querySelectorAll('li'), row => row.getBoundingClientRect().top);
    const [file] = files.splice(from, 1);
    const [top] = tops.splice(from, 1);
    files.splice(to, 0, file);
    tops.splice(to, 0, top);
    setFeedback();
    update();
    const handle = filesView.querySelector(`[data-utility-grip="${to}"]`);
    handle.focus({ preventScroll: true });
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      filesView.querySelectorAll('li').forEach((row, index) => {
        const delta = tops[index] - row.getBoundingClientRect().top;
        if (Math.abs(delta) > 1) row.animate([{ transform: `translateY(${delta}px)` }, { transform: 'none' }], {
          duration: 150, easing: 'ease-out'
        });
      });
    }
    modal.querySelector('.utility-sort-status').textContent = `已将 ${file.name} 移至第 ${to + 1} 项`;
  }

  function setFeedback(message = '', error = false) {
    succeeded = Boolean(message && !error);
    importProgress?.classList.add('hidden');
    feedback.hidden = !message;
    feedback.classList.toggle('utility-error', error);
    feedback.innerHTML = !message ? '' : `<span>${escapeHTML(message)}</span>${succeeded ?
      '<button type="button" class="btn" data-utility-reveal>打开文件位置</button>' : ''}`;
  }

  async function useTool(work) {
    if (current.busy || state.busy) return;
    current.busy = state.busy = true;
    update();
    try {
      current.session ??= await API.beginUtility(key);
      await work();
    } catch (error) {
      const message = error.message || String(error);
      if (importProgress && !importProgress.classList.contains('hidden')) {
        updateInvoiceImportProgress(100, message, 'failed');
      } else {
        setFeedback(message, true);
      }
    } finally {
      current.busy = state.busy = false;
      update();
      if (importing && getClaim()) updateClaimHeader(getClaim());
      if (importing) {
        if (!importProgress.classList.contains('hidden')) importProgress.scrollIntoView({ block: 'nearest' });
        else if (!feedback.hidden) feedback.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  modal.addEventListener('input', () => {
    setFeedback();
    update();
  });
  modal.addEventListener('keydown', event => {
    if (event.key === 'Escape' && cancelReorder()) {
      event.stopPropagation();
      return;
    }
    const handle = event.target.closest('[data-utility-grip]:enabled');
    if (!handle || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const from = Number(handle.dataset.utilityGrip);
    const to = from + (event.key === 'ArrowUp' ? -1 : 1);
    moveFile(from, to);
    filesView.querySelector(`[data-utility-grip="${to}"]`)?.scrollIntoView({ block: 'nearest' });
  });
  modal.addEventListener('click', async event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    const { utilityPick, utilityRemove } = button.dataset;
    if (utilityPick) {
      await useTool(async () => {
        const selected = await API.pickUtilityFiles(current.session, utilityPick === 'original');
        if (!selected.length) return;
        if (utilityPick === 'original') [original] = selected;
        else {
          const existing = new Set(files.map(file => file.id));
          for (const file of selected) {
            if (!existing.has(file.id)) files.push(file);
            existing.add(file.id);
          }
        }
        setFeedback();
      });
      return;
    }
    if (utilityRemove !== undefined) {
      const removed = Number(utilityRemove);
      files.splice(removed, 1);
      const nextFocus = `[data-utility-remove="${Math.min(removed, files.length - 1)}"]`;
      setFeedback();
      update();
      (filesView.querySelector(nextFocus) || modal.querySelector('[data-utility-pick="files"]')).focus();
      return;
    }
    if (button.hasAttribute('data-utility-reveal')) {
      try { await API.revealUtilityOutput(current.session); }
      catch (error) { setFeedback(error.message, true); update(); }
    }
  });
  execute.addEventListener('click', () => useTool(async () => {
    if (importing) {
      closeClaimantOptions();
      setFeedback();
      updateInvoiceImportProgress(0, '正在准备导入…');
      importProgress.scrollIntoView({ block: 'nearest' });
      const result = await performLedgerImport(claim, field('#import-claimant-input'),
        () => API.storeSelectedInvoices(current.session, files.map(file => file.id)), updateInvoiceImportProgress);
      files.length = 0;
      succeeded = true;
      updateInvoiceImportProgress(100, `成功导入 ${result.invoiceCount} 份发票${result.itineraryCount ? `、${result.itineraryCount} 份行程单` : ''}`, 'completed');
      renderInvoiceImportResults(result.files);
      return;
    }
    if (!await API.chooseUtilityDestination(current.session)) return;
    setFeedback();
    const payload = {
      ids: files.map(file => file.id), claimant: field('#utility-claimant'),
      purpose: field('#utility-purpose'), fallbackDate: field('#utility-date') || C.dayKey(),
      images: [], metadata: [], pages: [], pdfs: []
    };
    if (tool.read) {
      for (const [index, file] of files.entries()) {
        progress.textContent = `正在处理 ${index + 1}/${files.length}`;
        try {
          const data = await API.readUtilityFile(current.session, file.id);
          if (tool.read === 'image') payload.images.push(await renderInvoiceImage(data, false, 4800));
          else if (tool.read === 'pdfToWord') payload.pdfs.push(await prepareWordPDF(data, pdfMode.value === 'text'));
          else {
            const metadata = await inspectInvoiceData(data, file.name, { ledger });
            if (tool.read === 'metadata') payload.metadata.push(metadata);
            else payload.pages.push(...await preparePrintFile(data, { file, kind: metadata.suggestedKind, role: metadata.role }));
          }
        } catch (error) {
          throw new Error(`「${file.name}」${error instanceof Error ? error.message : '无法读取文件，请检查格式。'}`);
        }
      }
    }
    progress.textContent = '正在写入输出文件…';
    const result = await API.executeUtility(current.session, payload);
    setFeedback(result.detail || `已生成 ${result.count} 个文件。`);
  }));
  update();
  modal.querySelector('[data-utility-pick]').focus();
}

function dismissUtility() {
  if (!utilityDialog) return true;
  if (utilityDialog.busy) return false;
  const { session, trigger, claimId, cancelReorder } = utilityDialog;
  cancelReorder();
  utilityDialog = null;
  document.getElementById('app').inert = false;
  document.getElementById('modal-root').removeAttribute('aria-labelledby');
  if (session) API.endUtility(session).catch(showError);
  requestAnimationFrame(() => {
    const target = trigger?.isConnected ? trigger : (claimId && getClaim()?.id === claimId
      ? document.querySelector('[data-action="import-ledger"]') : null);
    target?.focus();
  });
  return true;
}
