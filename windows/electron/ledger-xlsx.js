'use strict';

const XLSX = require('xlsx');
const LEDGER_HEADERS = ['序号', '日期', '姓名', '发票号码', '金额（元）', '报销单金额', '明细', '用途'];
const SHEET_NAME = '报销清单';

function styleLedger(zip, worksheet) {
  const part = zip.FileIndex.find(entry => entry.name === 'styles.xml');
  const xml = Buffer.from(part.content).toString('utf8');
  const standardFont = xml.match(/<font>[\s\S]*?<\/font>/)[0];
  const edge = tag => `<${tag} style="thin"><color rgb="FFD9E1EA"/></${tag}>`;
  const border = `<border>${['left', 'right', 'top', 'bottom'].map(edge).join('')}<diagonal/></border>`;
  const style = (index, header = false) => `<xf numFmtId="${index}" fontId="${header ? 1 : 0}" fillId="${header ? 2 : 0}" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"${header ? ' horizontal="center"' : ''}/></xf>`;
  let headerIndex;
  const styled = xml
    .replace('<fonts count="1">', '<fonts count="2">')
    .replace('</fonts>', standardFont.replace('<font>', '<font><b/>') + '</fonts>')
    .replace('<fills count="2">', '<fills count="3">')
    .replace('</fills>', '<fill><patternFill patternType="solid"><fgColor rgb="FFE0EEFC"/><bgColor indexed="64"/></patternFill></fill></fills>')
    .replace('<borders count="1">', '<borders count="2">')
    .replace('</borders>', border + '</borders>')
    .replace(/<cellXfs count="(\d+)">([\s\S]+?)<\/cellXfs>/, (_match, count, formats) => {
      headerIndex = Number(count);
      const cells = [...formats.matchAll(/<xf numFmtId="(\d+)"[^>]*\/>/g)];
      return `<cellXfs count="${headerIndex + 1}">${cells.map(cell => style(cell[1])).join('')}${style(0, true)}</cellXfs>`;
    });
  part.content = Buffer.from(styled, 'utf8');
  part.size = part.content.length;
  return worksheet.replace(/<c r="[A-H]1"(?=\s|>)/g, match => `${match} s="${headerIndex}"`);
}

function createLedgerXlsx(rows) {
  const name = SHEET_NAME;
  const dates = [];
  const data = [LEDGER_HEADERS];
  for (const [index, row] of rows.entries()) {
    const day = String(row.date || '');
    const date = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T00:00:00Z`) : null;
    const valid = date && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day);
    if (valid) dates.push(index + 2);
    data.push([index + 1, valid ? date.getTime() / 86400000 + 25569 : day,
      row.claimant || '', String(row.number || ''), Number(row.invoiceAmount || 0) / 100,
      Number(row.reimbursementAmount || 0) / 100, row.detail || '', row.purpose || '']);
  }
  const sheet = XLSX.utils.aoa_to_sheet(data);
  sheet['!cols'] = [7, 14, 13, 27, 15, 15, 26, 22].map(wch => ({ wch }));
  sheet['!rows'] = data.map(row => ({
    hpt: Math.max(24, 13 * Math.max(...row.slice(6).map(cell => String(cell).split('\n')
      .reduce((lines, text) => lines + Math.max(1, Math.ceil(text.length / 14)), 0))) + 8)
  }));
  for (const row of dates) sheet[`B${row}`].z = 'yyyy-mm-dd';
  for (let row = 2; row <= data.length; row++) {
    sheet[`E${row}`].z = '#,##0.00';
    sheet[`F${row}`].z = '#,##0.00';
  }
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, name);
  workbook.Workbook = { Names: [
    { Name: '_xlnm.Print_Titles', Sheet: 0, Ref: `'${name}'!$1:$1` },
    { Name: '_xlnm.Print_Area', Sheet: 0, Ref: `'${name}'!$A$1:$H$${data.length}` }
  ] };
  // The community writer omits custom cell styles, freeze panes and print settings.
  const zip = XLSX.CFB.read(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
  const part = zip.FileIndex.find(entry => entry.name === 'sheet1.xml');
  const xml = Buffer.from(part.content).toString('utf8')
    .replace('<sheetView workbookViewId="0"/>', '<sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView>')
    .replace('<dimension', '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension')
    .replace('</sheetData>', '</sheetData><printOptions horizontalCentered="1"/><pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0" footer="0"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>');
  part.content = Buffer.from(styleLedger(zip, xml), 'utf8');
  part.size = part.content.length;
  return XLSX.CFB.write(zip, { type: 'buffer', fileType: 'zip', compression: true });
}

function readLedgerRows(buffer) {
  // SheetJS also accepts non-XLSX formats. A Reimbur ledger is an OOXML ZIP.
  if (buffer.length < 4 || buffer.readUInt32LE(0) !== 0x04034b50) throw new Error('请选择有效的 XLSX 报销清单。');
  const workbook = XLSX.read(buffer, { type: 'buffer', sheetStubs: true, cellText: false });
  const sheet = workbook.Sheets[SHEET_NAME];
  const cell = (row, column) => sheet[XLSX.utils.encode_cell({ r: row, c: column })];
  if (!sheet || !sheet['!ref'] || !LEDGER_HEADERS.every((header, index) => cell(0, index)?.v === header)) {
    throw new Error('没有有效的 Reimbur 报销清单。');
  }
  const lastRow = XLSX.utils.decode_range(sheet['!ref']).e.r;
  const date1904 = /^(true|1)$/i.test(workbook.Workbook?.WBProps?.date1904);
  const rows = [];
  const money = value => {
    if (!String(value).trim()) return 0;
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(String(value).trim()) || Math.abs(Number(value)) > 1e9) {
      throw new Error(`无法合并金额：${value}`);
    }
    return Math.sign(Number(value)) * Math.round((Math.abs(Number(value)) + Number.EPSILON) * 100);
  };
  for (let index = 1; index <= lastRow; index++) {
    const fields = LEDGER_HEADERS.slice(1).map((_, column) => {
      const entry = cell(index, column + 1);
      if (entry?.f && (entry.t === 'z' || entry.v == null || entry.v === '')) {
        throw new Error('清单包含未计算的公式，请在 Excel 中保存后再合并。');
      }
      if (entry && !['s', 'str', 'n', 'd', 'z'].includes(entry.t)) throw new Error('清单包含无法合并的单元格。');
      return entry?.v ?? '';
    });
    if (fields.every(value => value === '')) continue;
    const [dateValue, claimant, number, invoiceAmount, reimbursementAmount, detail, purpose] = fields;
    let date = String(dateValue);
    if (typeof dateValue === 'number') {
      const value = XLSX.SSF.parse_date_code(dateValue, { date1904 });
      if (value) date = [value.y, value.m, value.d].map(part => String(part).padStart(2, '0')).join('-');
    } else if (cell(index, 1)?.t === 'd') {
      date = date.slice(0, 10);
    }
    rows.push({
      date, claimant: String(claimant), number: String(number), detail: String(detail), purpose: String(purpose),
      invoiceAmount: money(invoiceAmount), reimbursementAmount: money(reimbursementAmount)
    });
  }
  return rows;
}

module.exports = { createLedgerXlsx, readLedgerRows };
