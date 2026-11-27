(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ReimburCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const KINDS = ['出差', '餐补', '补助'];
  const TRIP_TYPES = ['出差补助', '火车', '飞机', '打车', '住宿'];
  const STATUSES = ['未报销', '待审批', '已归档'];
  const TYPE_LABEL = { '餐补': '计日', '餐补报销': '计日报销', '补助': '抵扣', '补助报销': '抵扣报销' };

  function uuid() {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID().toUpperCase();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0;
      const v = c === 'x' ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    }).toUpperCase();
  }

  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function pad(value) { return String(value).padStart(2, '0'); }
  function dayKey(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function compactDate(date = new Date()) { return dayKey(date).replaceAll('-', ''); }
  function displayKind(kind) {
    if (kind === '餐补') return '计日';
    if (kind === '补助') return '抵扣';
    return kind;
  }

  function classifyInvoice(text, filename = '') {
    const compact = `${text}\n${filename}`.normalize('NFKC').replace(/\s+/g, '');
    if (/飞机|航空|航班|登机|机场|机票/i.test(compact)) return '飞机';
    if (/火车|铁路|列车|车次|动车|高铁|[GDCZTKLSY]\d{1,4}次/i.test(compact)) return '火车';
    if (/住宿|酒店|宾馆|旅馆|客房|入住|退房/i.test(compact)) return '住宿';
    if (/打车|出租|网约车|滴滴|高德|嘀嗒|曹操出行|T3出行|旅客运输|交通运输服务|客运服务(?:费)?|运输服务.*客运|用车|行程单|行程明细|行程证明/i.test(compact)) return '打车';
    return null;
  }

  function normalizeRecognitionText(value) {
    return String(value || '').normalize('NFKC').replace(/\r/g, '\n').replace(/\u00a0/g, ' ');
  }

  function documentRole(text, filename = '') {
    const compact = normalizeRecognitionText(text).replace(/\s+/g, '');
    if (/航空运输电子客票|航空运输客票/.test(compact) || /航空行程单/.test(filename)) return 'invoice';
    const invoice = /电子(?:普通|专用)?发票|增值税(?:电子)?(?:普通|专用)?发票/.exec(compact);
    const itinerary = /行程单|行程明细|行程证明|用车明细/.exec(compact);
    if (invoice && itinerary) return invoice.index < itinerary.index ? 'invoice' : 'itinerary';
    if (invoice) return 'invoice';
    if (itinerary) return 'itinerary';
    if (/行程单|行程明细|行程证明|用车明细/.test(filename)) return 'itinerary';
    return 'invoice';
  }

  function invoiceNumber(text, filename = '', role = 'invoice') {
    const compact = normalizeRecognitionText(text).replace(/\s+/g, '');
    if (role === 'itinerary') {
      const order = orderNumber(text);
      if (order) return order;
    }
    const labeled = compact.match(/(?:发票(?:号码|编号|号)|票据号码)[:]?((?:\d-?){7,19}\d)(?![-\d])/);
    const labeledNumber = invoiceKey(labeled?.[1]);
    if (labeledNumber?.length === 8 || labeledNumber?.length === 20) return labeledNumber;
    const candidateNumbers = (value, length) => [...new Set(
      [...value.matchAll(/(?<![\d-])\d(?:[ \t-]?\d)*(?![\d-])/g)]
        .map(match => invoiceKey(match[0])).filter(number => number.length === length)
    )];
    const body = normalizeRecognitionText(text).split('\n')
      .filter(line => !/订单|纳税人识别号|信用代码|税号|备注/.test(line)).join('\n');
    const bodyNumbers = candidateNumbers(body, 20);
    if (bodyNumbers.length === 1) return bodyNumbers[0];
    const stem = normalizeRecognitionText(filename).replace(/\.[^.]+$/, '');
    const longNames = candidateNumbers(stem, 20);
    if (longNames.length) return longNames.length === 1 ? longNames[0] : null;
    const shortNames = candidateNumbers(stem, 8).filter(number => {
      const [year, month, day] = [number.slice(0, 4), number.slice(4, 6), number.slice(6)];
      return !/^(19|20)/.test(year) || !validDayKey(year, month, day);
    });
    return shortNames.length === 1 ? shortNames[0] : null;
  }

  function invoiceKey(number) {
    return String(number || '').normalize('NFKC').replace(/[\s-]/g, '').toUpperCase() || null;
  }

  function orderNumber(text) {
    return normalizeRecognitionText(text).replace(/[ \t]+/g, '')
      .match(/(?:行程单(?:编号|号)|订单(?:编号|号))[:]?([A-Z0-9-]{6,40})/i)?.[1] || null;
  }

  function normalizeOcrAmount(value) {
    return String(value || '')
      .replace(/[,，]/g, '')
      .replace(/[Oo]/g, '0')
      .replace(/[Il|]/g, '1')
      .replace(/[−–—]/g, '-');
  }

  function parseChineseMoneyAmount(text, ocr) {
    const compact = normalizeRecognitionText(text).replace(/\s+/g, '')
      .replace(/[圓圆园]/g, '元')
      .replace(/兩/g, '贰')
      .replace(/〇/g, '零');
    const currency = ocr ? '人民币|[A-Za-z]{1,4}' : '人民币|CNY|RMB';
    const uppercase = ocr ? '[\\[(〔【]{0,2}大写[\\])〕】]{0,2}' : '\\(大写\\)|大写';
    const match = compact.match(new RegExp(
      `[价價][税稅][合][计計](?:${uppercase})?[：:]?(?:(?:${currency})[：:]?)?([零壹贰叁肆伍陆柒捌玖拾佰仟万亿元角分整]{2,40})`
    ));
    if (!match) return null;
    const value = match[1].replace(/整$/, '');
    const [integerPart = '', fractionPart = ''] = value.split('元');
    const digit = { '零': 0, '壹': 1, '贰': 2, '叁': 3, '肆': 4, '伍': 5, '陆': 6, '柒': 7, '捌': 8, '玖': 9 };
    const unit = { '拾': 10, '佰': 100, '仟': 1000 };
    let total = 0, section = 0, number = 0;
    for (const char of integerPart) {
      if (char in digit) number = digit[char];
      else if (char in unit) {
        section += (number || 1) * unit[char];
        number = 0;
      } else if (char === '万') {
        total += (section + number) * 10000;
        section = 0; number = 0;
      } else if (char === '亿') {
        total = (total + section + number) * 100000000;
        section = 0; number = 0;
      } else if (char === '元') break;
    }
    total += section + number;
    const jiao = digit[fractionPart.match(/([零壹贰叁肆伍陆柒捌玖])角/)?.[1]] || 0;
    const fen = digit[fractionPart.match(/([零壹贰叁肆伍陆柒捌玖])分/)?.[1]] || 0;
    const cents = total * 100 + jiao * 10 + fen;
    return Number.isSafeInteger(cents) && cents >= 0 && (integerPart || jiao || fen) ? cents : null;
  }

  function invoiceAmount(text, { ocr = false } = {}) {
    const compact = normalizeRecognitionText(text)
      .replace(/[ \t\u00a0]/g, '')
      .replace(/[−–—]/g, '-');
    const digitChars = '0-9OoIl';
    const digit = `[${digitChars}]`;
    const value = `([-]?(?:(?:${digit}{1,3}(?:,${digit}{3})+) | ${digit}{1,9})(?:\.${digit}{1,2})?)(?![${digitChars}.,])`.replace(/ /g, '');
    const candidates = [];
    const collect = (label, priority, gap = 100, allowLineBreak = true) => {
      const gapPattern = allowLineBreak ? `[^0-9OoIl¥￥XY-]{0,${gap}}` : `[^0-9OoIl\n¥￥XY-]{0,${gap}}`;
      const pattern = new RegExp(`${label}${gapPattern}[¥￥XY]?${value}`, 'gi');
      for (const match of compact.matchAll(pattern)) {
        const amount = normalizeOcrAmount(match[1]);
        const cents = parseCents(amount);
        if (cents != null) candidates.push({ cents, priority, index: match.index ?? 0, hasDecimal: amount.includes('.') });
      }
    };
    collect('(?:\\(小写\\)|小写金额|金额\\(小写\\)|小写)', 130, 80);
    collect('(?:[价價][税稅][合][计計]|价税总计|含税总价)', 120, 120);
    collect('(?:合计金额|金额合计|实付金额|支付金额|应付金额|含税金额|总金额|总计金额)', 95, 80, true);
    collect('合计', 90, 60, false);
    collect('(?:票价|票面金额)', 80, 60, false);
    if (!candidates.length) return parseChineseMoneyAmount(text, ocr);
    const bestPriority = Math.max(...candidates.map(candidate => candidate.priority));
    const best = candidates.filter(candidate => candidate.priority === bestPriority)
      .sort((left, right) => right.cents - left.cents || left.index - right.index)[0];
    // OCR can drop the decimal point. Correct it when the uppercase total agrees.
    if (ocr && !best.hasDecimal && parseChineseMoneyAmount(text, true) === best.cents / 100) {
      return best.cents / 100;
    }
    return best.cents;
  }

  function cityFromStation(value) {
    const aliases = {
      '上海虹桥': '上海', '上海松江': '上海', '安亭北': '上海', '安亭西': '上海',
      '北京丰台': '北京', '北京朝阳': '北京', '北京大兴': '北京', '大兴机场': '北京', '清河': '北京',
      '滨海': '天津', '滨海西': '天津', '滨海北': '天津', '塘沽': '天津', '天津滨海': '天津',
      '汉口': '武汉', '武昌': '武汉', '武汉东': '武汉',
      '广州白云': '广州', '广州新塘': '广州', '新塘': '广州',
      '深圳坪山': '深圳', '深圳机场': '深圳', '福田': '深圳', '平湖': '深圳',
      '杭州萧山': '杭州', '杭州余杭': '杭州', '余杭': '杭州', '临平南': '杭州', '富阳': '杭州',
      '庄桥': '宁波', '宁波庄桥': '宁波', '绍兴柯桥': '绍兴', '成都天府': '成都',
      '苏州园区': '苏州', '苏州新区': '苏州', '无锡新区': '无锡', '惠山': '无锡',
      '沙坪坝': '重庆', '重庆沙坪坝': '重庆'
    };
    let name = String(value || '').replace(/[：:]/g, '').trim();
    for (const suffix of ['火车站', '高铁站', '铁路站', '站']) {
      if (name.endsWith(suffix)) { name = name.slice(0, -suffix.length); break; }
    }
    if (aliases[name]) return aliases[name];
    if (name.length > 2 && !['黔东南', '黔西南'].includes(name) && /[东西南北]$/.test(name)) name = name.slice(0, -1);
    return name;
  }

  function trainRoute(text) {
    const normalized = normalizeRecognitionText(text)
      .replace(/(?<=[\u3400-\u9fff])[ \t\u00a0]+(?=[\u3400-\u9fff])/g, '');
    const station = '([\\u3400-\\u9fff]{2,16})';
    const origin = normalized.match(new RegExp('(?:出发站|出发地|起始站|始发站|乘车站|发站|起始地)[ \\t]*[：:]?[ \\t]*([\\u3400-\\u9fff]{2,16}?)(?=\\s*(?:到达站|到达地|终到站|终点站|到站|目的地|$))'));
    const destination = normalized.match(new RegExp('(?:到达站|到达地|终到站|终点站|到站|目的地)[ \\t]*[：:]?[ \\t]*([\\u3400-\\u9fff]{2,16}?)(?=\\n|\\s*(?:出发站|出发地|起始站|始发站|乘车站|发站|起始地|乘车日期|乘车时间|日期|时间|票价|金额|座位|车次|备注|[GDCZTKLSY]\\d|$))'));
    if (origin && destination) return { origin: origin[1], destination: destination[1] };
    const arrow = normalized.match(new RegExp(station + '\\s*(?:→|➜|⟶|->|—>|-->|至)\\s*' + station));
    if (arrow) return { origin: arrow[1], destination: arrow[2] };
    const lines = normalized.split('\n').map(line => line.trim()).filter(Boolean);
    const trainIndex = lines.findIndex(line => /^[GDCZTKLSY]\d{1,4}次?$/i.test(line.replace(/\s+/g, '')));
    if (trainIndex > 0 && trainIndex + 1 < lines.length) {
      let before = trainIndex - 1, after = trainIndex + 1;
      while (before >= 0 && !/^[\u3400-\u9fff]{2,16}$/.test(lines[before])) before--;
      while (after < lines.length && !/^[\u3400-\u9fff]{2,16}$/.test(lines[after])) after++;
      if (before >= 0 && after < lines.length) return { origin: lines[before], destination: lines[after] };
    }
    const sameLineTrain = normalized.match(new RegExp('^\\s*' + station + '\\s*\\n?[A-Za-z\\s]*\\s*[GDCZTKLSY]\\d{1,4}次?\\s*' + station, 'im'));
    if (sameLineTrain) return { origin: sameLineTrain[1], destination: sameLineTrain[2] };
    const excluded = ['发票', '样本', '金额', '合计', '铁路', '客票', '旅客', '姓名', '证件', '购买', '销售', '名称', '项目', '税', '座', '票价', '备注', '开票', '出发', '到达', '乘车', '车次', '时间', '日期', '身份证'];
    for (const line of lines) {
      if (excluded.some(word => line.includes(word))) continue;
      const parts = line.split(/\s+/);
      if (parts.length === 2 && parts.every(part => /^[\u3400-\u9fff]{2,12}$/.test(part))) {
        return { origin: parts[0], destination: parts[1] };
      }
    }
    return null;
  }

  function validDayKey(year, month, day) {
    const y = Number(year), m = Number(month), d = Number(day);
    const value = new Date(y, m - 1, d);
    if (value.getFullYear() !== y || value.getMonth() !== m - 1 || value.getDate() !== d) return null;
    return `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;
  }

  function railTimes(text) {
    const normalized = normalizeRecognitionText(text).replace(/[ \t\u00a0]+/g, '');
    const date = '((?:19|20)\\d{2})\\s*[年/.-]\\s*(\\d{1,2})\\s*[月/.-]\\s*(\\d{1,2})\\s*日?';
    const clock = '(\\d{1,2})\\s*[:时]\\s*(\\d{2})\\s*分?';
    const extract = pattern => {
      const match = normalized.match(pattern);
      return match ? validDayKey(match[1], match[2], match[3]) : null;
    };
    let departure = extract(new RegExp('(?:出发时间|出发日期|发车时间|开车时间|乘车时间|乘车日期)[：:]?\\s*' + date));
    const arrival = extract(new RegExp('(?:到达时间|到达日期|抵达时间|抵达日期)[：:]?\\s*' + date));
    if (!departure) departure = extract(new RegExp(date + '\\s*' + clock + '\\s*(?:开|发车)'));
    return departure || arrival ? { departure, arrival } : null;
  }

  function recognizeDocument(text, filename = '', preferredKind = null) {
    const role = preferredKind && preferredKind !== '打车' ? 'invoice' : documentRole(text, filename);
    const suggestedKind = role === 'itinerary' ? '打车' : classifyInvoice(text, filename);
    const kind = suggestedKind || preferredKind;
    const number = invoiceNumber(text, filename, role);
    const amount = role === 'invoice' ? invoiceAmount(text) : null;
    const route = role === 'invoice' && kind === '火车' ? trainRoute(text) : null;
    const times = role === 'invoice' && kind === '火车' ? railTimes(text) : null;
    return {
      role, suggestedKind, number, invoiceNumber: invoiceNumber(text, role === 'invoice' ? filename : '', 'invoice'),
      orderNumber: orderNumber(text), amount: amount ?? 0, route, railTimes: times,
      date: times?.departure || times?.arrival || null,
      cityRoute: route ? { origin: cityFromStation(route.origin), destination: cityFromStation(route.destination) } : null
    };
  }

  function recognizeInvoiceDate(text, recognized) {
    if (recognized.role !== 'invoice') return null;
    if (recognized.railTimes?.departure) return recognized.railTimes.departure;
    const compact = normalizeRecognitionText(text).replace(/\s+/g, '');
    const match = compact.match(/(?:开票(?:日期|时间)|填开日期):?((?:19|20)\d{2})[年/.-](\d{1,2})[月/.-](\d{1,2})(?!\d)/);
    return match ? validDayKey(match[1], match[2], match[3]) : null;
  }

  function parseCents(value) {
    const normalized = String(value ?? '').trim().replaceAll(',', '');
    if (!/^\d{1,9}(\.\d{0,2})?$/.test(normalized)) return null;
    return Math.round(Number(normalized) * 100);
  }
  function centsFromNumber(value) {
    const number = Number(value || 0);
    return Number.isFinite(number) ? Math.round(number * 100) : 0;
  }
  function inputMoney(cents) { return (Number(cents || 0) / 100).toFixed(2); }
  function formatMoney(cents) {
    const amount = Number(cents || 0) / 100;
    return `${amount < 0 ? '-' : ''}¥${Math.abs(amount).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  function chineseMoney(cents) {
    const digits = '零壹贰叁肆伍陆柒捌玖';
    const units = ['', '拾', '佰', '仟'];
    const groups = ['', '万', '亿'];
    let amount = Math.max(0, Math.round(Number(cents || 0)));
    const yuan = Math.floor(amount / 100);
    const jiao = Math.floor(amount % 100 / 10);
    const fen = amount % 10;
    function integerText(number) {
      if (number === 0) return '零';
      let result = '', groupIndex = 0, zero = false;
      while (number > 0) {
        const group = number % 10000;
        let groupText = '', digitIndex = 0, local = group;
        while (local > 0) {
          const digit = local % 10;
          if (digit === 0) { if (groupText) zero = true; }
          else { groupText = digits[digit] + units[digitIndex] + (zero ? '零' : '') + groupText; zero = false; }
          local = Math.floor(local / 10); digitIndex++;
        }
        if (groupText) result = groupText + groups[groupIndex] + (zero && result ? '零' : '') + result;
        else if (result && !result.startsWith('零')) result = '零' + result;
        number = Math.floor(number / 10000); groupIndex++;
      }
      return result.replace(/零+/g, '零').replace(/零$/g, '');
    }
    let result = integerText(yuan) + '元';
    if (!jiao && !fen) return result + '整';
    result += jiao ? digits[jiao] + '角' : '零';
    if (fen) result += digits[fen] + '分';
    return result;
  }

  function defaultSettings() {
    return {
      traveler: '', department: '', tripPurpose: '', subsidyPrice: '50.00', mealPrice: '30.00',
      mealPurpose: '招待费', caption: '轻记每一笔，安心每一天', invoiceFormat: '{报销人}{发票号码}', itineraryFormat: '{报销人}{行程单号}',
      startup: 'home'
    };
  }

  function createClaim(kind, settings = defaultSettings(), now = new Date()) {
    const id = uuid();
    const names = String(settings.traveler || '').split(/[，,、\s]+/).map(v => v.trim()).filter(Boolean);
    const claim = {
      id, title: `${displayKind(kind)}报销${compactDate(now)}`, kind, savedStatus: '未报销',
      reimbursementPurpose: kind === '餐补' ? settings.mealPurpose || '招待费' : '', department: settings.department || '', tripPurpose: kind === '出差' ? settings.tripPurpose || '' : '',
      allowanceAmount: kind === '补助' ? 0 : null, travelers: names.length, travelerNames: names,
      dates: [], note: '', expenses: [], expenseOrder: [], defaultExpenseRowOrder: [], defaultLedgerRowOrder: [],
      covers: [], createdAt: now.toISOString(), updatedAt: now.toISOString(), invoiceLedgerEntries: kind === '出差' ? null : []
    };
    if (kind === '餐补') claim.expenses.push(makeExpense('餐补', settings.mealPrice));
    if (kind === '补助') claim.expenses.push(makeExpense('补助', '0'));
    if (kind === '出差') ensureTripSubsidies(claim, settings.subsidyPrice);
    return claim;
  }

  function makeExpense(kind, price = '0', claimant = null) {
    return {
      id: uuid(), kind, unitPrice: typeof price === 'number' ? price : (parseCents(price) ?? 0), quantity: 1,
      origin: '', destination: '', originIsCustom: false, destinationIsCustom: false,
      departureTime: '', arrivalTime: '', note: '', dates: null, invoices: [], itineraries: [],
      claimant, subsidyGroupID: kind === '出差补助' ? uuid() : null, totalAmount: null, invoiceTotalLinked: false
    };
  }

  // A trip always keeps at least one subsidy template. When travelers exist,
  // each traveler receives a subsidy row derived from the same template.
  function ensureTripSubsidies(claim, price = null) {
    if (!claim || claim.kind !== '出差') return claim;
    claim.expenses = claim.expenses || [];
    const names = uniqueNames(claim.travelerNames || []);
    const rows = claim.expenses.filter(expense => expense.kind === '出差补助');
    if (!rows.length) {
      const fallbackPrice = parseCents(price ?? defaultSettings().subsidyPrice) ?? 0;
      const template = makeExpense('出差补助', fallbackPrice, names[0] || null);
      const group = names.length ? names.map((name, index) => index ? subsidyFromTemplate(template, name) : template) : [template];
      claim.expenses.unshift(...group);
    }
    return claim;
  }

  function subsidyFromTemplate(template, name) {
    const expense = makeExpense('出差补助', template.unitPrice, name);
    expense.subsidyGroupID = template.subsidyGroupID || template.id;
    expense.dates = template.dates == null ? null : [...template.dates];
    expense.note = template.note;
    return expense;
  }

  function setTripTravelers(claim, names, price) {
    const previous = new Set(claim.travelerNames || []);
    const removed = new Set([...previous].filter(name => !names.includes(name)));
    const added = names.filter(name => !previous.has(name));
    const templates = new Map();
    for (const expense of claim.expenses.filter(item => item.kind === '出差补助')) {
      const id = expense.subsidyGroupID || expense.id;
      if (!templates.has(id)) templates.set(id, expense);
    }
    claim.travelerNames = names;
    claim.travelers = names.length;
    const primary = names[0] || null;
    claim.expenses = claim.expenses.filter(expense => expense.kind !== '出差补助' || !removed.has(expense.claimant) || expense.invoices.length);
    for (const expense of claim.expenses) {
      if (expense.kind !== '出差补助' && (removed.has(expense.claimant) || !expense.claimant)) expense.claimant = primary;
    }
    for (const [id, template] of templates) {
      const group = claim.expenses.filter(expense => (expense.subsidyGroupID || expense.id) === id);
      if (!names.length) {
        if (!group.length) claim.expenses.push({ ...template, claimant: null });
        continue;
      }
      for (const name of added) {
        if (group.some(expense => expense.claimant === name)) continue;
        const placeholder = group.find(expense => !expense.claimant);
        if (placeholder) placeholder.claimant = name;
        else claim.expenses.push(subsidyFromTemplate(template, name));
      }
    }
    for (const entry of claim.invoiceLedgerEntries || []) {
      if (removed.has(entry.claimant) || (!previous.size && !entry.claimant)) entry.claimant = primary;
    }
    return ensureTripSubsidies(claim, price);
  }

  function uniqueNames(names) {
    const seen = new Set();
    return (names || []).map(v => String(v).trim()).filter(v => v && !seen.has(v) && seen.add(v));
  }

  function normalize(claim) {
    const kinds = { trip: '出差', meal: '餐补', allowance: '补助', '计日': '餐补', '其他': '补助', '抵扣': '补助' };
    claim.kind = kinds[claim.kind] || claim.kind;
    claim.travelerNames = uniqueNames(claim.travelerNames || []);
    claim.travelers = claim.travelerNames.length || Math.max(0, Number(claim.travelers) || 0);
    claim.dates = [...new Set(claim.dates || [])].sort();
    claim.covers = claim.covers || [];
    claim.expenses = claim.expenses || [];
    claim.expenseOrder = claim.expenseOrder || [];
    claim.invoiceLedgerEntries = claim.invoiceLedgerEntries === undefined ? null : claim.invoiceLedgerEntries;
    claim.savedStatus = STATUSES.includes(claim.savedStatus) ? claim.savedStatus : '未报销';
    if (claim.allowanceAmount !== null && claim.allowanceAmount !== undefined) claim.allowanceAmount = Number(claim.allowanceAmount);
    for (const expense of claim.expenses) {
      expense.kind = kinds[expense.kind] || expense.kind;
      expense.invoices = expense.invoices || [];
      expense.itineraries = expense.itineraries || [];
      expense.unitPrice = Number(expense.unitPrice || 0);
      if (expense.totalAmount !== null && expense.totalAmount !== undefined) expense.totalAmount = Number(expense.totalAmount);
      expense.claimant = expense.claimant || null;
    }
    if (claim.kind === '补助' && claim.allowanceAmount == null) {
      claim.allowanceAmount = claim.expenses.reduce((sum, expense) => sum + expense.unitPrice * expenseDays(expense, claim), 0);
    }
    ensureTripSubsidies(claim);
    syncLedger(claim);
    return claim;
  }

  function syncLedger(claim) {
    const invoices = new Map();
    for (const expense of claim.expenses || []) for (const invoice of expense.invoices || []) invoices.set(invoice.id, { invoice, expense });
    const existing = claim.invoiceLedgerEntries || [];
    const byInvoice = new Map(existing.filter(entry => entry.invoiceID).map(entry => [entry.invoiceID, entry]));
    const result = [];
    for (const [invoiceID, pair] of invoices) {
      const { invoice, expense } = pair;
      let entry = byInvoice.get(invoiceID);
      if (!entry) {
        entry = {
          id: invoice.id, expenseID: expense.id, invoiceID, date: expense.dates?.slice().sort()[0] || claim.dates?.[0] || dayKey(claim.createdAt),
          claimant: expense.claimant || claim.travelerNames?.[0] || null,
          reimbursementAmount: Number(invoice.amount || 0), detail: claim.kind === '出差' ? expense.kind : expense.note || ''
        };
      }
      entry.expenseID = expense.id;
      if (claim.kind === '出差') entry.detail ||= expense.kind;
      entry.reimbursementAmount = Number(entry.reimbursementAmount || 0);
      result.push(entry);
    }
    const previousOrder = new Map(existing.map((entry, index) => [entry.id, index]));
    claim.invoiceLedgerEntries = result.sort((left, right) =>
      (previousOrder.get(left.id) ?? existing.length) - (previousOrder.get(right.id) ?? existing.length));
    return claim;
  }

  function expenseDates(expense, claim) {
    if (expense.dates != null) return expense.dates;
    const dates = claim.dates || [];
    return expense.kind === '住宿' ? [...dates].sort().slice(0, -1) : dates;
  }
  function expenseDays(expense, claim) {
    return expenseDates(expense, claim).length;
  }
  function synchronizeInvoiceTotal(expense) {
    if (!['火车', '飞机', '打车', '住宿'].includes(expense.kind)) return;
    expense.totalAmount = expense.invoices.reduce((sum, invoice) => sum + Number(invoice.amount || 0), 0);
    expense.invoiceTotalLinked = true;
    if (expense.kind !== '住宿') expense.unitPrice = expense.totalAmount;
  }
  function expenseTotal(expense, claim) {
    const invoiceTotal = (expense.invoices || []).reduce((sum, invoice) => sum + Number(invoice.amount || 0), 0);
    if (['火车', '飞机', '打车'].includes(expense.kind)) return expense.invoices?.length ? invoiceTotal : Number(expense.unitPrice || 0);
    if (expense.kind === '住宿') {
      if (expense.invoices?.length) return invoiceTotal;
      return Number(expense.totalAmount ?? expense.unitPrice * (expense.quantity || 1) * expenseDays(expense, claim)) || 0;
    }
    if (expense.kind === '出差补助' || expense.kind === '餐补') {
      const people = expense.kind === '出差补助' && !expense.claimant ? (claim.travelerNames?.length || claim.travelers || 0) : 1;
      return Number(expense.unitPrice || 0) * expenseDays(expense, claim) * people;
    }
    if (expense.kind === '补助') return claim.allowanceAmount != null ? Number(claim.allowanceAmount) : Number(expense.unitPrice || 0);
    return Number(expense.unitPrice || 0) * Math.max(1, expense.quantity || 1) * expenseDays(expense, claim);
  }
  function claimTotal(claim) {
    if (claim.kind === '补助' && claim.allowanceAmount != null) return Number(claim.allowanceAmount || 0);
    return (claim.expenses || []).reduce((sum, expense) => sum + expenseTotal(expense, claim), 0);
  }
  function invoiceTotal(claim) { return (claim.expenses || []).flatMap(e => e.invoices || []).reduce((sum, invoice) => sum + Number(invoice.amount || 0), 0); }
  function invoiceCount(claim) { return (claim.expenses || []).reduce((sum, e) => sum + (e.invoices || []).length, 0); }
  function difference(claim) { return claimTotal(claim) - invoiceTotal(claim); }

  function personNames(claim) {
    const names = uniqueNames([...(claim.travelerNames || []), ...(claim.expenses || []).map(e => e.claimant).filter(Boolean)]);
    if (!names.length || claim.expenses?.some(expense => !expense.claimant)) names.push(null);
    return names;
  }
  function personExpenses(claim, name) {
    if (!name) return (claim.expenses || []).filter(e => !e.claimant);
    return (claim.expenses || []).filter(e => e.claimant === name);
  }
  function personDates(claim, name) {
    const expenses = personExpenses(claim, name);
    if (claim.kind === '出差' && !expenses.length) return [];
    const allowance = expenses.filter(e => ['出差补助', '餐补', '补助'].includes(e.kind));
    if (allowance.length) return [...new Set(allowance.flatMap(e => e.dates || claim.dates || []))].sort();
    const ownDated = expenses.filter(e => e.dates != null);
    if (!ownDated.length) return [...(claim.dates || [])].sort();
    const dates = new Set(ownDated.flatMap(e => e.dates || []));
    // A hotel date range records stay nights. The checkout day belongs to the trip.
    for (const expense of ownDated.filter(e => e.kind === '住宿')) {
      const last = [...(expense.dates || [])].sort().at(-1);
      if (!last) continue;
      const checkout = new Date(`${last}T12:00:00`);
      if (!Number.isNaN(checkout.getTime())) { checkout.setDate(checkout.getDate() + 1); dates.add(dayKey(checkout)); }
    }
    return [...dates].sort();
  }
  function personDays(claim, name) { return personDates(claim, name).length; }
  function reimbursementDayCount(claim) {
    if (claim.kind === '补助') return 0;
    if (claim.kind === '出差') {
      return claim.expenses?.length ? Math.max(0, ...personNames(claim).map(name => personDays(claim, name))) : (claim.dates || []).length;
    }
    return Math.max(0, ...personNames(claim).map(name => personDays(claim, name)), (claim.dates || []).length);
  }
  function reimbursementDates(claim) {
    if (claim.kind === '补助') return [];
    const resolved = [...new Set(personNames(claim).flatMap(name => personDates(claim, name)))].sort();
    return claim.kind === '出差' && !resolved.length ? [...(claim.dates || [])].sort() : resolved;
  }
  function recordDetail(claim) {
    const count = claim.kind === '出差' ? (claim.expenses || []).length : (claim.invoiceLedgerEntries?.length ?? (claim.expenses || []).length);
    return `${claim.kind === '补助' ? '' : `${reimbursementDayCount(claim)}天 · `}${claim.travelerNames?.length || claim.travelers || 0}人 · ${count}笔 · ${invoiceCount(claim)}份发票`;
  }
  function recordListDetail(claim) {
    const claimant = claim.travelerNames?.[0] || (claim.expenses || []).find(e => e.claimant)?.claimant || '未填写';
    return `${claimant} · ${recordDetail(claim)}`;
  }
  function ledgerPurpose(claim) {
    if (claim.kind === '餐补') return claim.reimbursementPurpose === '餐补报销' ? '计日报销' : (claim.reimbursementPurpose ?? '计日报销');
    if (claim.kind === '出差') return claim.tripPurpose || '';
    return claim.reimbursementPurpose || '';
  }

  function claimPeriodDate(claim) {
    return (claim.kind !== '补助' && claim.dates?.slice().sort()[0]) || dayKey(claim.createdAt);
  }

  function expenseTypeOrder(claim) {
    const seen = new Set();
    return [...(claim.expenseOrder || []), ...TRIP_TYPES].filter(kind => !seen.has(kind) && seen.add(kind));
  }
  function railDay(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})(?=$|[ T])/.exec(String(value || ''));
    return match ? validDayKey(match[1], match[2], match[3]) : null;
  }
  function effectiveArrivalDate(expense) {
    return railDay(expense.arrivalTime) || (expense.kind === '火车' ? railDay(expense.departureTime) : null);
  }
  function nextDay(value) {
    const date = new Date(`${value}T12:00:00`);
    date.setDate(date.getDate() + 1);
    return dayKey(date);
  }
  function dateRanges(dates) {
    const ranges = [];
    for (const date of [...new Set(dates)].sort()) {
      const last = ranges.at(-1);
      if (last && nextDay(last.end) === date) last.end = date;
      else ranges.push({ start: date, end: date });
    }
    return ranges.map(({ start, end }) => start === end ? start : `${start}~${end}`).join('、');
  }
  function rowInvoice(claim, entry) {
    const expense = (claim.expenses || []).find(e => e.id === entry.expenseID);
    return { expense, invoice: expense?.invoices?.find(i => i.id === entry.invoiceID) };
  }
  function ledgerRows(claim, typeOrder = true) {
    syncLedger(claim);
    const entries = [...(claim.invoiceLedgerEntries || [])];
    if (claim.kind !== '出差' || !typeOrder) return entries.map(entry => ({ ...entry, purpose: ledgerPurpose(claim), ...rowInvoice(claim, entry) }));
    const ranks = new Map(expenseTypeOrder(claim).map((kind, index) => [kind, index]));
    return entries.map((entry, index) => ({ entry, index })).sort((a, b) => {
      const ea = (claim.expenses || []).find(e => e.id === a.entry.expenseID);
      const eb = (claim.expenses || []).find(e => e.id === b.entry.expenseID);
      const ar = ranks.get(ea?.kind) ?? 999, br = ranks.get(eb?.kind) ?? 999;
      return ar === br ? a.index - b.index : ar - br;
    }).map(({ entry }) => ({ ...entry, purpose: ledgerPurpose(claim), ...rowInvoice(claim, entry) }));
  }

  function filterClaims(claims, filter = {}) {
    const search = String(filter.search || '').trim().toLowerCase();
    return (claims || []).filter(claim => {
      if (filter.kind && claim.kind !== filter.kind) return false;
      if (filter.status && claim.savedStatus !== filter.status) return false;
      if (filter.period && !claimPeriodDate(claim).startsWith(filter.period)) return false;
      if (!search) return true;
      return [claim.title, claim.note, ...(claim.travelerNames || [])].some(value => String(value || '').toLowerCase().includes(search));
    }).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  function summaryText(claim, person = null) {
    if (claim.kind === '出差') return tripSummaryText(claim, person);
    const lines = [claim.title, `类型：${displayKind(claim.kind)}报销`,
      `报销人：${(claim.travelerNames || []).join('、')}`, `用途：${ledgerPurpose(claim)}`];
    const meal = claim.kind === '餐补';
    if (meal) {
      lines.push(`日期：${dateRanges(claim.dates || []) || '未选择日期'}（${reimbursementDayCount(claim)} 天）`);
      for (const expense of claim.expenses) {
        lines.push(`报销计算：${expenseDays(expense, claim)} 天 × ${formatMoney(expense.unitPrice)} = ${inputMoney(expenseTotal(expense, claim))}`);
      }
    } else {
      lines.push(`报销总额（单独填写）：${inputMoney(claimTotal(claim))}`);
    }
    lines.push('', '报销清单');
    const rows = ledgerRows(claim);
    rows.forEach((row, index) => {
      lines.push(`${index + 1}、${row.date} · ${row.claimant || '未填写'}`, `    发票号码：${row.invoice?.number || '未填写'}`,
        `    发票金额：${inputMoney(row.invoice?.amount)}；报销单金额：${inputMoney(row.reimbursementAmount)}`);
      if (row.detail) lines.push(`    明细：${row.detail}`);
    });
    const total = inputMoney(claimTotal(claim));
    lines.push('', `*总数：${invoiceCount(claim)} 张`, `*总额：${meal ? `${total}=${total}` : total}`,
      `*发票金额：${inputMoney(invoiceTotal(claim))}`, `*清单报销单金额合计：${inputMoney(rows.reduce((sum, row) => sum + row.reimbursementAmount, 0))}`,
      `*差额（总额－发票金额）：${inputMoney(difference(claim))}`);
    if (claim.note) lines.push('', `备注：${claim.note}`);
    return lines.join('\n');
  }

  function tripSummaryText(claim, person) {
    const identity = person === '未分配' ? null : person;
    const expenses = person ? personExpenses(claim, identity) : claim.expenses;
    const dates = person ? personDates(claim, identity) : reimbursementDates(claim);
    const names = (claim.travelerNames || []).join('、') || (claim.travelers ? '历史记录，尚未填写姓名' : '未填写');
    const lines = [claim.title, '类型：出差报销', `出差人：${person || `${names}（${claim.travelers || 0} 人）`}`,
      `日期：${dateRanges(dates) || '未选择日期'}（${person ? dates.length : reimbursementDayCount(claim)} 天）`];
    const sum = values => values.reduce((total, amount) => total + amount, 0);
    const formula = values => `${values.map(inputMoney).join('+') || '0.00'}=${inputMoney(sum(values))}`;
    const totals = [];
    let groups = 0;
    for (const kind of expenseTypeOrder(claim)) {
      const group = expenses.filter(expense => expense.kind === kind);
      if (!group.length) continue;
      lines.push('', `${++groups}、${kind}`);
      if (['火车', '飞机'].includes(kind)) {
        const routes = new Map();
        for (const expense of group) {
          const route = `${expense.origin || '未填起点'}-${expense.destination || '未填终点'}`;
          if (!routes.has(route)) routes.set(route, []);
          routes.get(route).push(expenseTotal(expense, claim));
        }
        for (const [route, amounts] of routes) lines.push(`    ${route}：${formula(amounts)}`);
      } else {
        for (const expense of group) {
          if (kind === '出差补助' || kind === '住宿') {
            lines.push(`    时间：${dateRanges(expenseDates(expense, claim)) || '未选择日期'}`);
          }
          const description = kind === '住宿' ? `住宿总价（${expenseDays(expense, claim)} 晚）` :
            kind === '出差补助' ? `${expense.claimant ? 1 : (claim.travelers || 0)} 人 × ${formatMoney(expense.unitPrice)} × ${expenseDays(expense, claim)} 天` : '按实际交通费用';
          lines.push(`    ${description} = ${inputMoney(expenseTotal(expense, claim))}`);
          if (expense.note) lines.push(`    说明：${expense.note}`);
        }
      }
      const invoices = group.flatMap(expense => expense.invoices);
      if (kind !== '出差补助' || invoices.length) {
        lines.push(`    张数：${invoices.length} 张；票面金额：${inputMoney(sum(invoices.map(invoice => Number(invoice.amount || 0))))}`);
      }
      const amounts = group.map(expense => expenseTotal(expense, claim));
      lines.push(`    共计：${formula(amounts)}`);
      totals.push(sum(amounts));
    }
    const invoices = expenses.flatMap(expense => expense.invoices);
    const face = sum(invoices.map(invoice => Number(invoice.amount || 0)));
    lines.push('', `*总数：${invoices.length} 张`, `*总额：${formula(totals)}`,
      `*发票金额：${inputMoney(face)}`, `*差额（总额－发票金额）：${inputMoney(sum(totals) - face)}`);
    if (claim.note) lines.push('', `备注：${claim.note}`);
    return lines.join('\n');
  }

  function stats(claims, period = '') {
    const records = (claims || []).filter(claim => !period || claimPeriodDate(claim).startsWith(period));
    return {
      records,
      days: records.filter(c => c.kind !== '补助').reduce((sum, c) => sum + reimbursementDayCount(c), 0),
      total: records.reduce((sum, c) => sum + claimTotal(c), 0),
      invoiceTotal: records.reduce((sum, c) => sum + invoiceTotal(c), 0),
      invoiceCount: records.reduce((sum, c) => sum + invoiceCount(c), 0)
    };
  }

  function sanitizeFilename(value) {
    return String(value || '附件').replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim().replace(/[. ]+$/g, '') || '附件';
  }
  function uniqueFilename(name, used) {
    const safe = sanitizeFilename(name);
    const ext = safe.lastIndexOf('.') > 0 ? safe.slice(safe.lastIndexOf('.')) : '';
    const stem = ext ? safe.slice(0, -ext.length) : safe;
    let candidate = safe, index = 1;
    while (used.has(candidate.toLowerCase())) candidate = `${stem}_${index++}${ext}`;
    used.add(candidate.toLowerCase());
    return candidate;
  }

  function itineraryPrintCrop(width, height, contentTop = 0) {
    const canvasWidth = 2400, aspectRatio = 1414 / 1000;
    const canvasHeight = Math.round(canvasWidth / aspectRatio);
    let sx = 0, sy = 0, sw = Math.max(1, Math.round(width)), sh = Math.max(1, Math.round(width / aspectRatio));
    if (width / height > aspectRatio) {
      sw = Math.max(1, Math.round(height * aspectRatio)); sh = Math.max(1, Math.round(height)); sx = Math.round((width - sw) / 2);
    } else {
      sh = Math.min(Math.max(1, Math.round(height)), sh);
      const margin = Math.max(8, Math.round(height / 100));
      sy = Math.min(Math.max(0, Math.round(contentTop) - margin), Math.max(0, Math.round(height) - sh));
    }
    return { sx, sy, sw, sh, width: canvasWidth, height: canvasHeight };
  }
  function attachFilename(attachment, claim, expense, role, settings) {
    const pattern = role === 'itinerary' ? settings.itineraryFormat : settings.invoiceFormat;
    const sourceStem = String(attachment.sourceName || attachment.name || '附件').replace(/\.[^.]+$/, '');
    const date = (expense.dates || claim.dates || [])[0] || dayKey(claim.createdAt);
    const replacements = {
      '{报销人}': expense.claimant || claim.travelerNames?.[0] || '', '{发票号码}': attachment.number || sourceStem,
      '{行程单号}': attachment.number || sourceStem, '{报销名称}': claim.title || '', '{费用类型}': expense.kind || '',
      '{原文件名}': sourceStem, '{日期}': date
    };
    let base = String(pattern || '{报销人}{发票号码}').replace(/\{[^}]+\}/g, token => replacements[token] ?? token).trim();
    if (!base) base = sourceStem;
    const ext = String(attachment.name || '').match(/\.[^.]+$/)?.[0] || '';
    if (ext && base.toLowerCase().endsWith(ext.toLowerCase())) base = base.slice(0, -ext.length);
    return sanitizeFilename(base).slice(0, 100) + ext;
  }

  return {
    KINDS, TRIP_TYPES, STATUSES, TYPE_LABEL, uuid, clone, pad, dayKey, compactDate, displayKind, classifyInvoice,
    normalizeRecognitionText, documentRole, invoiceNumber, invoiceKey, invoiceAmount, cityFromStation, trainRoute, railTimes, recognizeDocument, recognizeInvoiceDate,
    parseCents, centsFromNumber, inputMoney, formatMoney, chineseMoney, defaultSettings,
    createClaim, makeExpense, ensureTripSubsidies, setTripTravelers, uniqueNames, normalize, syncLedger, expenseDates, expenseDays, expenseTotal, synchronizeInvoiceTotal,
    claimTotal, invoiceTotal, invoiceCount, difference, personNames, personExpenses, personDates,
    personDays, reimbursementDayCount, reimbursementDates, recordDetail, recordListDetail, ledgerPurpose, claimPeriodDate,
    expenseTypeOrder, railDay, effectiveArrivalDate, nextDay, dateRanges, ledgerRows, filterClaims, summaryText, stats, sanitizeFilename, uniqueFilename, itineraryPrintCrop, attachFilename
  };
});
