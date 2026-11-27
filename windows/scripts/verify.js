'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const initSqlJs = require('sql.js');
const XLSX = require('xlsx');
const JSZip = require('jszip');
const C = require('../src/core.js');
const { createLedgerXlsx } = require('../electron/ledger-xlsx');
const { createPrintDocx } = require('../electron/print-docx');
const { appendPrintDocx, readPrintImages } = require('../electron/utility-word');
const tesseractPackage = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'node_modules', 'tesseract.js', 'package.json'), 'utf8'));
assert(Number.parseInt(tesseractPackage.version, 10) >= 6, 'Electron main-process OCR requires Tesseract.js 6 or newer');
const tesseractEnvironment = fs.readFileSync(path.join(__dirname, '..', 'node_modules', 'tesseract.js', 'src', 'utils', 'getEnvironment.js'), 'utf8');
assert(!tesseractEnvironment.includes('is-electron'), 'Tesseract worker must treat Electron main-process workers as Node workers');

const settings = { ...C.defaultSettings(), traveler: '张三,李四', subsidyPrice: '50.00', mealPrice: '30.00' };
const trip = C.createClaim('出差', settings, new Date('2026-11-06T12:00:00+08:00'));
trip.dates = ['2026-11-01', '2026-11-02', '2026-11-03'];
trip.expenses = [
  C.makeExpense('住宿', '0', '李四'),
  C.makeExpense('火车', '0', '张三'),
  C.makeExpense('打车', '0', '李四'),
  C.makeExpense('出差补助', '50.00', '张三'),
  C.makeExpense('出差补助', '50.00', '李四')
];
trip.expenses[0].invoices.push({ id: C.uuid(), name: '住宿.pdf', storedName: 'x', amount: 60000, number: '10000000000000000001' });
trip.expenses[0].totalAmount = 60000;
trip.expenses[1].invoices.push({ id: C.uuid(), name: '火车.pdf', storedName: 'y', amount: 6900, number: '10000000000000000002' });
trip.expenses[2].invoices.push({ id: C.uuid(), name: '打车.pdf', storedName: 'z', amount: 3200, number: '10000000000000000003' });
trip.expenses[2].itineraries.push({ id: C.uuid(), name: '行程单.pdf', storedName: 'w', amount: 0, number: '10000000000000000003' });
trip.expenses[0].dates = ['2026-11-01', '2026-11-02'];
trip.expenses[1].departureTime = '2026-11-01 08:00'; trip.expenses[1].arrivalTime = '2026-11-01';
trip.expenses[2].dates = ['2026-11-03'];
trip.expenses[3].dates = ['2026-11-01', '2026-11-02', '2026-11-03'];
trip.expenses[4].dates = ['2026-11-02'];
C.normalize(trip);
assert.strictEqual(C.reimbursementDayCount(trip), 3);
assert.strictEqual(C.expenseDays(trip.expenses[0], trip), 2, 'one room night across a two-day stay');
assert.strictEqual(C.expenseTotal(trip.expenses[3], trip), 15000);
assert.strictEqual(C.invoiceTotal(trip), 70100);
assert.strictEqual(C.invoiceCount(trip), 3, 'itineraries never count as invoices');
assert.deepStrictEqual(C.ledgerRows(trip).map(row => row.detail), ['火车', '打车', '住宿'], 'trip ledger is grouped by type');
assert.strictEqual(C.displayKind('餐补'), '计日');
assert.strictEqual(C.displayKind('补助'), '抵扣');
const hotelOnly = { ...C.createClaim('出差', { ...settings, traveler: '张三' }, new Date('2026-11-06T12:00:00+08:00')), expenses: [] };
hotelOnly.expenses.push(C.makeExpense('住宿', '0', '张三'));
hotelOnly.expenses[0].dates = ['2026-11-01', '2026-11-02'];
assert.deepStrictEqual(C.personDates(hotelOnly, '张三'), ['2026-11-01', '2026-11-02', '2026-11-03'], 'hotel checkout day belongs to the trip');

const invariantTrip = C.createClaim('出差', settings, new Date('2026-11-06T12:00:00+08:00'));
assert(invariantTrip.expenses.some(expense => expense.kind === '出差补助'), 'a trip starts with its required subsidy row');
invariantTrip.expenses = invariantTrip.expenses.filter(expense => expense.kind !== '出差补助');
C.ensureTripSubsidies(invariantTrip, '60.00');
assert.strictEqual(invariantTrip.expenses.filter(expense => expense.kind === '出差补助').length, 2, 'a required subsidy remains for every traveler');
assert(invariantTrip.expenses.filter(expense => expense.kind === '出差补助').every(expense => expense.unitPrice === 6000));

const meal = C.createClaim('餐补', settings, new Date('2026-11-06T12:00:00+08:00'));
meal.dates = ['2026-11-01', '2026-11-02'];
meal.expenses[0].unitPrice = 3000;
assert.strictEqual(C.claimTotal(meal), 6000);
meal.expenses[0].invoices.push({ id: C.uuid(), name: '餐补发票.pdf', storedName: 'meal', amount: 10000, number: '20000000000000000001' });
assert.strictEqual(C.claimTotal(meal), 6000, 'meal reimbursement stays independent from invoice amount');
assert.strictEqual(C.invoiceTotal(meal), 10000);

const allowance = C.createClaim('补助', settings, new Date('2026-11-06T12:00:00+08:00'));
allowance.allowanceAmount = 88800;
allowance.expenses[0].invoices.push({ id: C.uuid(), name: '补贴发票.pdf', storedName: 'allowance', amount: 50000, number: '30000000000000000001' });
assert.strictEqual(C.claimTotal(allowance), 88800);
assert.strictEqual(C.difference(allowance), 38800);
assert.strictEqual(C.chineseMoney(88800), '捌佰捌拾捌元整');

const filenames = new Set();
assert.strictEqual(C.uniqueFilename('张三发票.pdf', filenames), '张三发票.pdf');
assert.strictEqual(C.uniqueFilename('张三发票.pdf', filenames), '张三发票_1.pdf');
assert.strictEqual(C.uniqueFilename('张三发票.pdf', filenames), '张三发票_2.pdf');

const itineraryCrop = C.itineraryPrintCrop(1190, 1684, 60);
assert.deepStrictEqual(itineraryCrop, { sx: 0, sy: 43, sw: 1190, sh: 842, width: 2400, height: 1697 });
assert(Math.abs(itineraryCrop.width / itineraryCrop.height - 1414 / 1000) < 0.001, 'itinerary print uses the invoice aspect ratio');
assert(itineraryCrop.sy + itineraryCrop.sh < 1684, 'itinerary print keeps the top and discards the lower part');
const wideItineraryCrop = C.itineraryPrintCrop(2000, 500, 20);
assert.strictEqual(wideItineraryCrop.sh, 500);
assert(Math.abs(wideItineraryCrop.sw / wideItineraryCrop.sh - 1414 / 1000) < 0.001);

const ledgerBytes = createLedgerXlsx([{ date: '2026-11-12', number: '00045678', invoiceAmount: 7700, reimbursementAmount: 15400, purpose: '招待费' }]);
const exported = XLSX.read(ledgerBytes, { type: 'buffer', cellNF: true });
const sheet = exported.Sheets['报销清单'];
assert.strictEqual(sheet['!ref'], 'A1:H2', 'no total row is appended');
assert.strictEqual(sheet.B2.z, 'yyyy-mm-dd');
assert.strictEqual(sheet.B2.w, '2026-11-12');
assert.strictEqual(sheet.D2.v, '00045678');
assert.strictEqual(sheet.E2.z, '#,##0.00');
assert.strictEqual(sheet.F2.v, 154);
assert.strictEqual(sheet.H2.v, '招待费');
assert.deepStrictEqual(exported.Workbook.Names.map(entry => entry.Ref), ["'报销清单'!$1:$1", "'报销清单'!$A$1:$H$2"]);
const ledgerParts = XLSX.CFB.read(ledgerBytes, { type: 'buffer' }).FileIndex;
const worksheetXML = Buffer.from(ledgerParts.find(entry => entry.name === 'sheet1.xml').content).toString();
assert.match(worksheetXML, /<c r="A1" s="\d+"/);
assert.match(worksheetXML, /state="frozen"/);
assert.match(worksheetXML, /paperSize="9" orientation="landscape" fitToWidth="1"/);
assert.match(Buffer.from(ledgerParts.find(entry => entry.name === 'styles.xml').content).toString(), /FFE0EEFC.*style="thin"/s);
assert.strictEqual(XLSX.read(createLedgerXlsx([]), { type: 'buffer' }).Sheets['报销清单']['!ref'], 'A1:H1');

// Mac baseline §24.11, F-001 through F-007 and F-016 through F-018.
const threeDays = ['2026-11-10', '2026-11-11', '2026-11-12'];
const dailyFixture = C.createClaim('餐补', settings);
dailyFixture.dates = threeDays;
assert.strictEqual(C.claimTotal(dailyFixture), 9000, 'F-001');
const subsidy = C.makeExpense('出差补助', '100.00');
const hotel = C.makeExpense('住宿');
const dateFixture = { dates: threeDays, travelerNames: ['张三', '李四'] };
assert.strictEqual(C.expenseTotal(subsidy, dateFixture), 60000, 'F-002');
subsidy.claimant = '张三';
assert.strictEqual(C.expenseTotal(subsidy, dateFixture), 30000, 'F-003');
assert.strictEqual(C.expenseDays(hotel, dateFixture), 2, 'F-004');
assert.strictEqual(C.expenseDays(hotel, { dates: threeDays.slice(0, 1) }), 0, 'F-005');
hotel.dates = ['2026-11-10', '2026-11-13'];
assert.strictEqual(C.expenseDays(hotel, dateFixture), 2, 'F-006');
assert.strictEqual(C.expenseTotal({ kind: '火车', invoices: [{ amount: 7700 }, { amount: 6000 }] }, dateFixture), 13700, 'F-007');
const distinctInvoices = [{ number: '12345678', name: '同名.pdf' }, { number: '12345679', name: '同名.pdf' }];
const usedFilenames = new Set();
assert.deepStrictEqual(distinctInvoices.map(file => C.uniqueFilename(file.name, usedFilenames)), ['同名.pdf', '同名_1.pdf'], 'F-016');
const crossMonth = ['2026-10-31', '2026-11-01'];
assert.deepStrictEqual(C.normalize({ ...dailyFixture, dates: crossMonth }).dates, crossMonth, 'F-017');
assert.strictEqual(C.dateRanges(crossMonth), '2026-10-31~2026-11-01', 'F-017');
assert.strictEqual(C.dateRanges(['2026-11-10', '2026-11-11', '2026-11-13']), '2026-11-10~2026-11-11、2026-11-13', 'F-018');
const legacyMeal = C.normalize({ kind: 'meal', reimbursementPurpose: '餐补报销' });
assert.strictEqual(C.displayKind(legacyMeal.kind), '计日');
assert.strictEqual(C.ledgerPurpose(legacyMeal), '计日报销');
const legacyOther = C.normalize({ kind: 'allowance', dates: threeDays, expenses: [C.makeExpense('allowance', '25.00')] });
assert.strictEqual(C.displayKind(legacyOther.kind), '抵扣');
assert.strictEqual(C.claimTotal(legacyOther), 7500);

async function verifyPaginationAndBatchImport() {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8').replace(/init\(\);\s*$/, '');
  const context = vm.createContext({
    window: { ReimburCore: C, reimbur: {} }, localStorage: { getItem: () => null },
    console, setTimeout, clearTimeout, fixture: C.clone(trip)
  });
  vm.runInContext(source, context);
  const run = code => vm.runInContext(code, context);
  for (const kind of ['餐补', '补助']) {
    for (const [total, invoice, expected] of [[15400, 7700, 7700], [15400, 15400, 0], [7700, 15400, -7700]]) {
      const example = C.createClaim(kind, { ...settings, mealPrice: C.inputMoney(total) });
      example.dates = ['2026-11-10'];
      example.allowanceAmount = total;
      example.expenses[0].invoices = [{ id: C.uuid(), name: '发票.pdf', amount: invoice, number: '12345678' }];
      context.example = C.normalize(example);
      assert.strictEqual(C.difference(example), expected, 'F-008 to F-010');
      const badge = run('renderClaimMetrics(example)').match(/class="metric-shortfall">([^<]+)/)?.[1];
      assert.strictEqual(badge, expected > 0 ? '缺少 ¥77.00' : undefined);
      assert(run('renderLedgerCard(example)').includes(`<strong>${C.formatMoney(expected)}</strong>`));
    }
  }
  run(`
    fixture.expenses = Array.from({ length: 25 }, (_, index) => {
      const expense = C.makeExpense('火车');
      expense.invoices = [{ id: C.uuid(), name: index + '.pdf', storedName: 'file-' + index, amount: 100 }];
      return expense;
    });
    C.syncLedger(fixture); state.claims = [fixture]; state.selectedId = fixture.id;
    renderClaim = () => {}; renderAll = () => {}; renderMain = () => {};
    showToast = () => {}; showError = error => { globalThis.lastError = error; };
  `);
  const key = `ledger.${context.fixture.id}`;
  const sequence = () => [...run('renderLedgerCard(fixture)').matchAll(/<td>(\d+)<\/td><td>/g)].map(match => Number(match[1]));
  assert.deepStrictEqual(sequence(), [1, 2, 3, 4, 5], 'new lists default to five rows per page');
  await run(`handleClick({ target: { closest: () => ({ dataset: { action: 'page-next', pageKey: '${key}' } }) } })`);
  assert.deepStrictEqual(sequence(), [6, 7, 8, 9, 10], 'next-page button must update the stored page');
  run(`handleChange({ target: { dataset: { pageSizeKey: '${key}' }, value: '7' } })`);
  assert.deepStrictEqual(sequence(), [1, 2, 3, 4, 5, 6, 7]);
  assert(run('renderLedgerCard(fixture)').includes('票面合计 <strong>¥25.00'), 'totals cover all pages');
  run(`state.pagination['${key}'].page = 4; fixture.expenses.splice(7); C.syncLedger(fixture);`);
  assert.deepStrictEqual(sequence(), [1, 2, 3, 4, 5, 6, 7], 'deleting the last page clamps to a valid page');

  context.mockRaw = Array.from({ length: 5 }, (_, index) => ({ id: C.uuid(), name: index + '.pdf', storedName: String(index), mime: 'application/pdf' }));
  context.mockText = [
    '电子发票 铁路电子客票 发票号码：12345678901234567890 票价 ¥69.00',
    '电子发票 航空运输电子客票行程单 发票号码：12345678901234567891 价税合计 ¥800.00',
    '电子发票 *运输服务*客运服务 发票号码：12345678901234567892 价税合计 ¥38.00',
    '电子发票 住宿服务 发票号码：12345678901234567893 价税合计 ¥300.00',
    '打车行程单 发票号码：12345678901234567892 合计金额 ¥999.00'
  ];
  run(`
    state.claims = [C.createClaim('出差')]; state.selectedId = state.claims[0].id;
    globalThis.removed = [];
    API.saveClaim = async claim => C.clone(claim);
    API.importAttachments = async () => C.clone(mockRaw);
    API.readAttachment = async name => ({ data: [Number(name)] });
    API.deleteAttachment = async name => removed.push(name);
    window.pdfjsLib = {
      GlobalWorkerOptions: {},
      getDocument: ({ data }) => ({ promise: Promise.resolve({
        numPages: 1, getPage: async () => ({ getTextContent: async () => ({ items: [{ str: mockText[data[0]] }] }) })
      }) })
    };
    globalThis.location = { href: 'http://localhost/' };
    globalThis.URL = class { constructor() { this.href = 'worker.js'; } };
  `);
  run('API.importAttachments = async () => [];');
  const canceledImport = await run(`performLedgerImport(getClaim(), '不应保存的姓名', API.importAttachments)`);
  assert.strictEqual(canceledImport.canceled, true);
  assert(!run(`(getClaim().travelerNames || []).includes('不应保存的姓名')`), 'canceling a file picker must not add the typed claimant');
  run('API.importAttachments = async () => C.clone(mockRaw);');
  await run(`performLedgerImport(getClaim(), '王五', API.importAttachments)`);
  assert.strictEqual(run('globalThis.lastError?.message'), undefined);
  assert(run(`getClaim().travelerNames.includes('王五')`), 'a manually entered claimant is saved through the single editable import field');
  assert(run(`getClaim().expenses.filter(e => e.invoices.length).every(e => e.claimant === '王五')`), 'imported invoices use the manually entered claimant');
  assert.strictEqual(run('C.invoiceCount(getClaim())'), 4);
  assert.strictEqual(run('C.invoiceTotal(getClaim())'), 120700);
  assert.strictEqual(run('C.claimTotal(getClaim())'), 120700);
  assert.strictEqual(run(`getClaim().expenses.find(e => e.kind === '打车').itineraries.length`), 1);
  const beforeFailure = run('JSON.stringify({ ...getClaim(), updatedAt: null })');
  run(`API.readAttachment = async () => { throw new Error('corrupt PDF'); };`);
  await assert.rejects(run(`performLedgerImport(getClaim(), '失败时不写入的姓名', API.importAttachments)`), /corrupt PDF/);
  assert.strictEqual(run('JSON.stringify({ ...getClaim(), updatedAt: null })'), beforeFailure);
  assert.strictEqual(run('removed.length'), 5, 'a failed batch removes every new attachment');
  assert(!run(`getClaim().travelerNames.includes('失败时不写入的姓名')`));
  assert.strictEqual(C.classifyInvoice('普通发票'), null, 'unknown invoices require a type choice');

  const multiInvoiceHTML = run(`(() => {
    const expense = C.makeExpense('火车', 0, '张三');
    expense.invoices = [
      { id: C.uuid(), name: '车票A.pdf', storedName: 'a', amount: 6900, number: '11111111111111111111' },
      { id: C.uuid(), name: '车票B.pdf', storedName: 'b', amount: 7200, number: '22222222222222222222' }
    ];
    return renderTransportTable(fixture, [expense], '火车', 0);
  })()`);
  assert(multiInvoiceHTML.includes('11111111111111111111') && multiInvoiceHTML.includes('22222222222222222222'), 'all invoices must remain visible');
  assert(multiInvoiceHTML.includes('69.00') && multiInvoiceHTML.includes('72.00'), 'all invoice amounts must remain editable');

  run(`
    globalThis.tripFixture = C.createClaim('出差');
    tripFixture.dates = ['2026-11-10', '2026-11-11'];
    tripFixture.expenses = [
      C.makeExpense('出差补助', '100.00', '张三'),
      { ...C.makeExpense('出差补助', '100.00', '李四'), dates: ['2026-11-11', '2026-11-12', '2026-11-13'] }
    ];
    const invoice = (id, number, amount) => ({ id, number, amount, name: id + '.pdf', storedName: id });
    const attach = (kind, ticket, extra = {}) => {
      const expense = { ...C.makeExpense(kind, 0, '张三'), ...extra, invoices: [ticket] };
      tripFixture.expenses.push(expense);
      return expense;
    };
    globalThis.first = attach('火车', invoice('old', '12345678', 7700), {
      departureTime: '2026-11-12 08:00', origin: '杭州', destination: '宁波', originIsCustom: true
    });
    attach('火车', invoice('second', '12345679', 7700), {
      departureTime: '2026-11-12 18:00', arrivalTime: '2026-11-12', origin: '杭州', destination: '宁波'
    });
    attach('火车', invoice('overnight', '12345680', 7000), {
      departureTime: '2026-11-12', arrivalTime: '2026-11-13', origin: '杭州', destination: '宁波'
    });
    attach('飞机', invoice('flight', '12345681', 7000), { origin: '杭州', destination: '宁波' });
    C.syncLedger(tripFixture);
    globalThis.form = tripFormPreviewData(tripFixture);
    applyRecognition(first, { route: { origin: '上海' } });
    const newInvoice = invoice('new', '1234-5678', 8000);
    attach('火车', newInvoice);
    globalThis.retired = deduplicateInvoices(tripFixture, [newInvoice.id]);
    state.claims = [tripFixture]; state.selectedId = tripFixture.id;
    globalThis.retiredFiles = [];
    API.deleteAttachment = async name => retiredFiles.push(name);
  `);
  assert.strictEqual(run('form.legs.length'), 3, 'same-day train legs are grouped, overnight and flight remain separate');
  assert.strictEqual(run('form.legs[0].amount'), 15400);
  assert.strictEqual(run('form.legs[0].invoices.length'), 2);
  assert.strictEqual(run('form.legInvoiceCount'), 4);
  assert.strictEqual(run('form.subsidy'), 50000, 'trip form aggregates subsidy rows with different dates');
  assert.strictEqual(run('first.origin'), '杭州', 'manual city survives recognition');
  assert.strictEqual(run('first.invoices[0].id'), 'new');
  assert.strictEqual(run('retired[0].id'), 'old');
  assert.strictEqual(run('tripFixture.invoiceLedgerEntries[0].id'), 'old', 'deduplication preserves original ledger position and row identity');
  assert.strictEqual(run("tripFixture.expenses.flatMap(expense => expense.invoices).filter(file => C.invoiceKey(file.number) === '12345678').length"), 1, 'F-015');
  for (const capacity of [1, 2]) {
    const taxiClaim = C.createClaim('出差', settings);
    const taxi = C.makeExpense('打车');
    taxi.invoices = Array.from({ length: capacity }, (_, index) => ({
      id: C.uuid(), number: String(12345678 + index), name: `发票${index}.pdf`, amount: 7700
    }));
    taxiClaim.expenses.push(taxi);
    context.taxiClaim = taxiClaim;
    context.itineraries = [...taxi.invoices.map(file => file.number), null].map((number, index) => ({
      role: 'itinerary', invoiceNumber: number, attachment: { id: C.uuid(), name: `行程单${index}.pdf`, referenceInvoiceNumber: number }
    }));
    run("attachTripFiles(taxiClaim, itineraries, '打车')");
    assert.strictEqual(taxi.itineraries.length, capacity, 'F-013/F-014');
    assert.deepStrictEqual(Array.from(run('itinerarySlots(taxiClaim.expenses.find(expense => expense.invoices.length)).map(file => file.referenceInvoiceNumber)')),
      taxi.invoices.map(file => file.number));
    assert(taxiClaim.expenses.some(expense => expense.note === '行程单（待关联）' && expense.itineraries.length === 1));
  }
  run("first.itineraries.push({ id: 'linked-itinerary', storedName: 'linked-itinerary' }); globalThis.firstId = first.id;");
  await run("deleteLedgerRows(tripFixture, ['old'])");
  assert(!run('tripFixture.expenses.some(expense => expense.id === firstId)'));
  assert.deepStrictEqual(Array.from(run('retiredFiles')), ['new', 'linked-itinerary']);

  assert.strictEqual(C.invoiceNumber('纳税人识别号：12345678901234567890\n发票号：1234-5678'), '12345678');
  assert.strictEqual(C.invoiceNumber('纳税人识别号：12345678901234567890', '20261124.pdf'), null);
  assert.strictEqual(C.invoiceNumber('11111111111111111111\n22222222222222222222'), null);

  run(`
    globalThis.printGetDocumentCalls = 0;
    globalThis.printRenderedPages = [];
    globalThis.printPdfClaim = C.createClaim('出差', C.defaultSettings(), new Date('2026-11-06T12:00:00+08:00'));
    const printExpense = C.makeExpense('打车', '0', '张三');
    printExpense.invoices = [{ id: C.uuid(), name: '多页发票.pdf', storedName: 'multi-page', amount: 6900, number: '12345678901234567890' }];
    globalThis.printPdfClaim.expenses.push(printExpense);
    API.readAttachment = async () => ({ data: new Uint8Array([37,80,68,70]), mime: 'application/pdf' });
    globalThis.document = {
      createElement: () => ({
        width: 0, height: 0,
        getContext: () => ({ fillRect() {}, drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(4) }) }),
        toDataURL: () => 'data:image/png;base64,page-' + globalThis.printRenderedPages.at(-1)
      })
    };
    window.pdfjsLib = {
      GlobalWorkerOptions: {},
      getDocument: ({ data }) => {
        globalThis.printGetDocumentCalls += 1;
        if (!(data instanceof Uint8Array)) throw new Error('PDF data must remain a typed array');
        return { promise: Promise.resolve({
          numPages: 3,
          getPage: async number => ({
            getViewport: ({ scale }) => ({ width: 800 * scale, height: 1100 * scale }),
            render: async () => { globalThis.printRenderedPages.push(number); },
            cleanup: async () => {}
          }),
          destroy: async () => {}
        }) };
      }
    };
  `);
  const printPages = await run('preparePrintPages(printPdfClaim)');
  assert.strictEqual(printPages.length, 3, 'every page of a PDF must reach the print document');
  assert.strictEqual(run('printGetDocumentCalls'), 1, 'a multi-page PDF must be loaded once instead of transferring its buffer per page');
  assert.deepStrictEqual(Array.from(run('printRenderedPages')), [1, 2, 3]);
  assert.strictEqual(printPages[0].height, 2600, 'print resolution uses the long edge');
  assert(Math.abs(printPages[0].width / printPages[0].height - 800 / 1100) < .001, 'print bitmap retains the source proportions');
  run("printPdfClaim.expenses.find(expense => expense.invoices.length).kind = '火车';");
  const trainPrintPages = await run('preparePrintPages(printPdfClaim)');
  assert.deepStrictEqual(Array.from(trainPrintPages, page => page.title.match(/第 (\d) 页/)?.[1]),
    ['1', '1', '2', '2', '3', '3'], 'each train ticket page is printed twice in consecutive slots');

  run(`
    API.readAttachment = async () => ({ data: new Uint8Array([1,2,3]), mime: 'image/png' });
    API.recognizeImages = async () => '电子发票（铁路电子客票）发票号码：12345678901234567890 出发站：杭州东 到达站：宁波 乘车日期：2026年11月3日 票价：¥69.00';
  `);
  const imageRecognition = await run(`inspectAttachment({ name: 'OCR车票.png', sourceName: 'OCR车票.png', storedName: 'ocr-image' }, '打车')`);
  assert.strictEqual(imageRecognition.suggestedKind, '火车');
  assert.strictEqual(imageRecognition.number, '12345678901234567890');
  assert.strictEqual(imageRecognition.amount, 6900);
  assert.deepStrictEqual(imageRecognition.route, { origin: '杭州', destination: '宁波' });
  assert.deepStrictEqual(imageRecognition.railTimes, { departure: '2026-11-03', arrival: null });

assert.strictEqual(C.invoiceAmount('金额 858.49 税额 51.51\n价税合计（大写）玖佰壹拾圆整\n（小写）\n¥910.00'), 91000);
assert.strictEqual(C.invoiceAmount('价税合计（大写）叁拾伍圆肆角壹分 ¥35.41\n（小写）\n备注'), 3541);
assert.strictEqual(C.invoiceAmount('票价（人民币）：￥1,234.50'), 123450);
assert.strictEqual(C.invoiceAmount('实付金额：88.80元'), 8880);
assert.strictEqual(C.invoiceAmount('票价: X69.00'), 6900);
assert.strictEqual(C.invoiceAmount('价税合计 ¥0.00'), 0);
assert.strictEqual(C.invoiceAmount('单价 ¥99.00\n数量2\n金额198.00 税额5.94'), null);
assert.strictEqual(C.invoiceAmount('价税合计 ¥-35.41'), null);
assert.strictEqual(C.invoiceAmount('价税合计 ¥35.411'), null);
assert.strictEqual(C.invoiceAmount('价 税 合 计（大写）玖佰壹拾圆整（小写）￥91O.OO'), 91000, 'OCR spacing and O/0 confusion must still resolve the final total');
assert.strictEqual(C.invoiceAmount('金额 100.00 税额 13.00\n合计金额 113.00'), 11300, 'the final total must outrank line-item amount and tax');
assert.strictEqual(C.invoiceAmount('价税合计\n￥910.00'), 91000, 'final-total labels may be separated from the amount by OCR line breaks');
assert.strictEqual(C.invoiceAmount('（小写）\n￥35.41'), 3541, 'the lowercase-total label may also wrap to the next OCR line');
assert.strictEqual(C.invoiceAmount('运费金额 ¥35.00'), null, 'a generic line-item amount must not be treated as a final total');
assert.strictEqual(C.invoiceAmount('价税合计（大写）玖佰壹拾圆整'), 91000, 'uppercase Chinese totals must be a fallback when OCR loses the digits');
assert.strictEqual(C.invoiceAmount('价 税 合 计 〔( 大 写 ) RQ 叁 拾 圆 肆 角 玖 分 ( 小 写 ) ¥ 3049', { ocr: true }), 3049,
  'use the uppercase total to recover a missing decimal point in an image invoice');
assert.strictEqual(C.invoiceAmount('价税合计（大写）叁仟零肆拾玖圆整（小写）¥3049', { ocr: true }), 304900,
  'retain a whole-yuan total when the uppercase amount confirms it');
  const taxiInvoiceText = '电子发票（普通发票）\n发票号码：26152000000830648866\n开票日期：2026年08月28日\n旅客运输服务\n*交通运输服务*客运服务费\n¥29.60\n¥0.89\n价税合计（大写）叁拾圆肆角玖分\n（小写）¥ 30.49';
  assert.strictEqual(C.classifyInvoice(taxiInvoiceText, '孙毅强26152000000830648866.pdf'), '打车');
  assert.deepStrictEqual(
    (({ suggestedKind, number, amount }) => ({ suggestedKind, number, amount }))(C.recognizeDocument(taxiInvoiceText, '孙毅强26152000000830648866.pdf')),
    { suggestedKind: '打车', number: '26152000000830648866', amount: 3049 },
    'taxi e-invoices must use the final tax-inclusive amount without falling back to OCR'
  );
assert.deepStrictEqual(C.trainRoute('出发站：上海虹桥\n到达站：杭州东'), { origin: '上海虹桥', destination: '杭州东' });
assert.deepStrictEqual(C.trainRoute('上海虹桥 → 杭州东'), { origin: '上海虹桥', destination: '杭州东' });
assert.deepStrictEqual(C.trainRoute('上海虹桥\nShanghaihongqiao\nG1234\n杭州东\nHangzhoudong'), { origin: '上海虹桥', destination: '杭州东' });
assert.strictEqual(C.trainRoute('电子发票\n发票号码：12345678\n价税合计¥10.00'), null);
assert.deepStrictEqual(C.railTimes('开票日期：2026-11-02\n乘车日期：2026年10月7日\n开车时间：08:30\n到达时间：2026-10-07 10:35'), { departure: '2026-10-07', arrival: '2026-10-07' });
assert.deepStrictEqual(C.railTimes('2026年10月07日 08:30开'), { departure: '2026-10-07', arrival: null });
assert.deepStrictEqual(C.railTimes('乘车日期：2026-10-07'), { departure: '2026-10-07', arrival: null });
assert.strictEqual(C.railTimes('开票日期：2026-11-02 12:30\n出发地：杭州东\n目的地：宁波'), null);
assert.strictEqual(C.railTimes('出发日期：2026-02-30'), null);
assert.strictEqual(C.invoiceNumber('发票号码：1234 5678 9012 3456 7890', '附件.pdf'), '12345678901234567890');
assert.strictEqual(C.invoiceNumber('订单号：ORDER000002', '行程单.pdf', 'itinerary'), 'ORDER000002');
assert.strictEqual(C.documentRole('电子发票（普通发票）\n备注：另附行程单', '行程单.pdf'), 'invoice');
assert.strictEqual(C.documentRole('高德地图 打车 行 程 单\n底部说明：电子发票另附', '附件.pdf'), 'itinerary');
const recognizedTrain = C.recognizeDocument(
  '电子发票（铁路电子客票）\n发票号码：12345678901234567890\n出发站：上海虹桥\n到达站：杭州东\n乘车日期：2026年10月7日\n票价 ¥69.00',
  '车票.pdf', '打车'
);
assert.strictEqual(recognizedTrain.suggestedKind, '火车');
assert.strictEqual(recognizedTrain.number, '12345678901234567890');
assert.strictEqual(recognizedTrain.amount, 6900);
assert.deepStrictEqual(recognizedTrain.cityRoute, { origin: '上海', destination: '杭州' });
assert.deepStrictEqual(recognizedTrain.railTimes, { departure: '2026-10-07', arrival: null });
const recognizedOCR = C.recognizeDocument(
  '电 子 发 票 ( 铁 路 电 子 客 票 )\n发 票 号 码 : 12345678901234567890\n出 发 站 : 上 海 虹 桥 到 达 站 : 杭 州 东\n乘 车 日 期 : 2026 年 10 月 7 日\n票 价 : X69.00',
  'OCR车票.png', '打车'
);
assert.strictEqual(recognizedOCR.suggestedKind, '火车');
assert.strictEqual(recognizedOCR.number, '12345678901234567890');
assert.strictEqual(recognizedOCR.amount, 6900);
assert.deepStrictEqual(recognizedOCR.cityRoute, { origin: '上海', destination: '杭州' });
assert.deepStrictEqual(recognizedOCR.railTimes, { departure: '2026-10-07', arrival: null });
}

async function verifyPrintReflow() {
  const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aYlEAAAAASUVORK5CYII=';
  const bitmap = { width: 1, height: 1, dataUrl };
  const page = title => ({ ...bitmap, title });
  const first = await createPrintDocx([page('A')]);
  const second = await createPrintDocx([page('B'), page('C')]);
  const pageTitles = async bytes => {
    const zip = await JSZip.loadAsync(bytes);
    const document = await zip.file('word/document.xml').async('string');
    return [...document.matchAll(/<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g)].map(([, paragraph]) =>
      [...paragraph.matchAll(/<wp:docPr\b[^>]*\bdescr="([^"]+)"/g)].map(([, title]) => title));
  };
  const merged = await createPrintDocx([
    ...await readPrintImages(first, () => bitmap),
    ...await readPrintImages(second, () => bitmap)
  ]);
  assert.deepStrictEqual(await pageTitles(merged), [['A', 'B'], ['C']], 'merge must fill the empty half across documents');
  const appended = await appendPrintDocx(first, [page('B'), page('C')]);
  assert.deepStrictEqual(await pageTitles(appended), [['A', 'B'], ['C']], 'append must fill the last half before adding pages');
  assert.deepStrictEqual(await pageTitles(await appendPrintDocx(appended, [page('D')])), [['A', 'B'], ['C', 'D']],
    'a previously appended page is eligible for another fill');
}

(async () => {
  await verifyPaginationAndBatchImport();
  await verifyPrintReflow();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'reimbur-windows-'));
  const wasm = require.resolve('sql.js/dist/sql-wasm.wasm');
  const SQL = await initSqlJs({ locateFile: () => wasm });
  const db = new SQL.Database();
  db.run('CREATE TABLE claims (id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL, updated_at REAL NOT NULL, payload BLOB NOT NULL)');
  db.run('INSERT INTO claims VALUES (?,?,?,?,?)', [trip.id, trip.title, trip.kind, Date.parse(trip.updatedAt), Buffer.from(JSON.stringify(trip))]);
  const file = path.join(temp, 'reimbur.sqlite3');
  fs.writeFileSync(file, Buffer.from(db.export()));
  const reopened = new SQL.Database(new Uint8Array(fs.readFileSync(file)));
  const value = reopened.exec('SELECT payload FROM claims')[0].values[0][0];
  assert.strictEqual(JSON.parse(Buffer.from(value).toString('utf8')).id, trip.id);
  reopened.close(); db.close(); fs.rmSync(temp, { recursive: true, force: true });

  const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
  const index = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.html'), 'utf8');
  const styles = fs.readFileSync(path.join(__dirname, '..', 'src', 'styles.css'), 'utf8');
  const main = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
  const preload = fs.readFileSync(path.join(__dirname, '..', 'electron', 'preload.js'), 'utf8');
  assert(app.includes("data-action=\"preview-summary\""));
  assert(app.includes("data-action=\"export-ledger\""));
  assert(app.includes('record-section') || app.includes('recordsCollapsed'));
  assert(app.includes('formatItineraryCanvas(canvas)'));
  assert(app.includes('C.itineraryPrintCrop('));
  assert(!app.includes('trimCanvasBottom'));
  assert(index.includes('data-view="records"'), 'Windows navigation must expose 全部记录 like macOS');
  assert(index.includes('data-ui-icon="briefcase"') && index.includes('data-ui-icon="calendar"') && index.includes('data-ui-icon="banknote"'));
  assert(index.includes('计日报销') && index.includes('抵扣报销'));
  assert(!index.includes('id="claimant-filter"'), 'record filters must not include claimant');
  assert(app.includes('h2>报销状态分布</h2>') && app.includes('h2>分类统计</h2>'));
  assert(app.includes("action === 'toggle-record-group'") && app.includes('C.recordListDetail(claim)'));
  assert(app.includes('class="record-kind-icon"') && app.includes('C.displayKind(claim.kind)'), 'record cards must show kind icon and label');
  assert(app.includes('--metric-count:${count}') && app.includes("metricCard('报销天数'") && app.includes("'invoice-count')") && app.includes('class="metric-card metric-card-${tone}"'), 'claim metrics must use macOS tone cards');
  assert(app.includes('class="field span-12 ${claim.kind ===') && app.includes('trip-note-field'), 'note field must fill the card row');
  const recordContextStart = app.indexOf("contextMenu.className = 'context-menu record-context-menu'");
  const recordContextEnd = app.indexOf('} else if (file)', recordContextStart);
  const recordContext = app.slice(recordContextStart, recordContextEnd);
  const contextLabels = ['预览清单', '预览报销单', '导入发票', '导出发票', '打印发票', '切换状态', '重命名', '删除记录'];
  const contextPositions = contextLabels.map(label => recordContext.indexOf(`'${label}'`));
  assert(contextPositions.every(position => position >= 0), 'record context menu must expose every macOS action');
  assert(contextPositions.every((position, index) => index === 0 || position > contextPositions[index - 1]), 'record context menu actions must match macOS order');
  assert(app.includes("C.invoiceCount(claim) > 0") && app.includes("data-context=\"export-invoices\" ${hasInvoices ? '' : 'disabled") && app.includes("data-context=\"print-invoices\" ${hasInvoices ? '' : 'disabled"), 'invoice actions must be disabled without invoices');
  assert(app.includes('class="context-submenu"') && app.includes("action === 'toggle-status'") && app.includes('C.STATUSES.map(status =>'), 'context menu must expose all claim statuses in a submenu');
  assert(styles.includes('.metric-card-days { background: rgb(224, 240, 255)') && styles.includes('.metric-card-invoice-count { background: rgb(219, 245, 242)'), 'metric card colors must match macOS');
  assert(styles.includes('.record-kind-icon .ui-icon') && styles.includes('.context-menu.status-open .context-submenu'), 'kind icons and context submenu must be visible');
  assert(app.includes("action === 'expense-sort'") && app.includes('bindTableResizers()'), 'expense tables must expose sorting and draggable columns');
  assert(app.includes('data-calendar-quick') && app.includes('workdays'));
  assert(app.includes('recognizeAttachmentImages') && app.includes("API.recognizeImages({ storedName })"));
  assert(app.includes('3000 / Math.max(base.width, base.height)') && app.includes("canvas.toDataURL('image/png')"), 'PDF OCR should render high-resolution lossless pages');
  assert(main.includes("ipcMain.handle('attachment:ocr'") && main.includes("['chi_sim', 'eng']"));
  assert(preload.includes('recognizeImages:'));
  assert(!app.includes('data-setting="confirmOnClose"') && !preload.includes('setCloseConfirmation:') && !main.includes('closeConfirmationEnabled'), 'closing must always prompt independently of legacy settings');
  assert(main.includes("mainWindow.on('close'") && main.includes("window:close-confirmation-requested") && !main.includes('showMessageBox'), 'window close must use the in-app confirmation flow');
  assert(index.includes('<dialog id="close-confirmation"') && !index.includes('data-ui-icon="circleQuestion"') && !index.includes('close-confirmation-remember') &&
    app.includes('dialog.showModal()') && preload.includes('respondToCloseConfirmation:'), 'close confirmation must use the app dialog and return the user choice');
  assert(main.includes("{ name: 'PDF 文件', extensions: ['pdf'] }") && main.includes('!filters[0].extensions.includes'), 'invoice uploads are checked in the picker and the main process');
  assert(app.includes("coverImage: true") && app.includes('发票与行程单仅支持 PDF'), 'cover images and invoice PDFs use separate filters');
  assert(fs.existsSync(path.join(__dirname, '..', 'electron', 'ocr-lang', 'chi_sim.traineddata.gz')));
  assert(app.includes("iconLabel('download', '导入发票')"));
  assert(app.includes("iconLabel('folder', '导出发票')"));
  assert(app.includes('id="import-claimant-input"') && app.includes('id="import-claimant-options" role="listbox"'), 'invoice import must use one editable claimant combobox with a custom listbox');
  assert(!app.includes('list="import-claimant-options"') && !app.includes('<datalist id="import-claimant-options"'), 'the native unstyled claimant dropdown must stay removed');
  assert(app.includes('const chooseOption = name =>') && app.includes("event.key === 'ArrowDown'"), 'claimant combobox must support mouse and keyboard selection');
  assert(!app.includes('import-claimant-existing') && !app.includes('pendingImportClaimant'), 'invoice import must not keep a separate claimant picker');
  assert(app.includes('class="import-progress-track" role="progressbar"') && app.includes('class="import-progress-results hidden"'), 'invoice import must expose progress and result rows');
  assert(app.includes('function batchSequenceHeader(items)') && app.includes('class="no-sort sequence-select-header"'), 'batch select-all must live in the sequence header');
  assert(app.includes('function expenseSequenceCell(') && app.includes('function ledgerSequenceCell('), 'batch rows must render their checkbox in the sequence cell');
  assert(!app.includes("expenseSelectCell") && !app.includes("ledgerSelectCell"), 'the old separate selection column must stay removed');
  assert(app.includes('function renderTripFormPreview(claim)') && app.includes('class="trip-form-table"') && app.includes('function openReimbursementFormPreview(claim)'), 'record preview must use the macOS trip and voucher forms');
  assert(app.includes("claim.kind === '补助' ? renderBasicCard(claim) : `<div class=\"info-calendar-row\">"), 'allowance layout must render the full-width basic card');
  assert(app.includes('renderPdfPageFromDocument(pdf, page, entry.role') && !app.slice(app.indexOf('async function preparePrintPages'), app.indexOf('function toggleLedgerSort')).includes('renderPdfPageData(bytes, page'), 'multi-page printing must reuse one loaded PDF document');
  assert(app.includes('cMapUrl: new URL(\'vendor/cmaps/\'') && app.includes('standardFontDataUrl: new URL(\'vendor/standard_fonts/\'') && app.includes('function extractPdfText(content)'), 'PDF text extraction must load CJK maps and rebuild visual lines');
  assert(fs.existsSync(path.join(__dirname, '..', 'src', 'vendor', 'cmaps', 'UniGB-UCS2-H.bcmap')) && fs.existsSync(path.join(__dirname, '..', 'src', 'vendor', 'standard_fonts', 'LiberationSans-Regular.ttf')), 'PDF CJK maps and standard fonts must ship with Windows');
  assert(app.includes('data-file-context="upload-invoice"') && app.includes('data-file-context="remove-invoice"') && app.includes('data-file-context="remove-itinerary"'), 'expense rows must expose the same attachment action menu as macOS');
  assert(styles.includes('.data-table td:last-child { position: sticky;') && styles.includes('.data-table th:last-child { position: sticky;'), 'expense and ledger operation columns must stay fixed while scrolling');
  assert(index.includes('id="records-panel-toggle"') && !index.includes('id="records-toggle"') && !app.includes("action === 'toggle-records' title="), 'record list collapse control must be a single floating toggle');
  assert(styles.includes('.claim-basic-card-trip .trip-note-field textarea'), 'trip notes must fill the remaining basic-information card height');
  assert(!app.includes('基本信息与报销明细') && !app.includes('出差费用明细') && !app.includes('左下角文字'));
  console.log('PASS Windows OCR recognition, pagination, mixed invoice import and rollback, multi-page printing, trip subsidy invariants, macOS-parity previews/forms and UI wiring, sortable/resizable tables, SQLite persistence, and XLSX shape');
})().catch(error => { console.error(error); process.exitCode = 1; });
