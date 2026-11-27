import Foundation

enum ClaimStatus: String, Codable, CaseIterable, Identifiable {
    case unreimbursed = "未报销", pending = "待审批", archived = "已归档"
    var id: String { rawValue }
}

enum ClaimKind: String, Codable, CaseIterable, Identifiable {
    case trip = "出差", meal = "餐补", allowance = "补助"
    // Keep the stored value for compatibility with existing records while showing the new name.
    var displayName: String {
        switch self {
        case .meal: return "计日"
        case .allowance: return "抵扣"
        default: return rawValue
        }
    }
    var id: String { rawValue }
    var icon: String {
        switch self { case .trip: return "suitcase.rolling"; case .meal: return "calendar"; case .allowance: return "banknote" }
    }
    var categories: [ExpenseKind] {
        switch self {
        case .trip: return [.subsidy, .train, .flight, .taxi, .hotel]
        case .meal: return [.meal]
        case .allowance: return [.allowance]
        }
    }
}

enum ExpenseKind: String, Codable, CaseIterable, Identifiable, Hashable {
    case subsidy = "出差补助", train = "火车", flight = "飞机", taxi = "打车", hotel = "住宿", meal = "餐补", allowance = "补助"
    var displayName: String {
        switch self {
        case .meal: return "计日"
        case .allowance: return "抵扣"
        default: return rawValue
        }
    }
    var id: String { rawValue }
    var icon: String {
        switch self {
        case .subsidy, .allowance: return "banknote"
        case .train: return "tram.fill"
        case .flight: return "airplane"
        case .taxi: return "car.fill"
        case .hotel: return "bed.double.fill"
        case .meal: return "calendar"
        }
    }
    var isTransport: Bool { [.train, .flight, .taxi].contains(self) }
    var hasRoute: Bool { self == .train || self == .flight }
    var acceptsInvoices: Bool { self != .subsidy }
}

enum Money {
    // Money is persisted as integer cents. Decimal avoids binary floating point rounding.
    static let maximumCents: Int64 = 100_000_000_000
    static func parse(_ text: String) -> Int64? {
        let normalized = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard normalized.range(of: #"^\d{1,9}(\.\d{0,2})?$"#, options: .regularExpression) != nil,
              let value = Decimal(string: normalized, locale: Locale(identifier: "en_US_POSIX")),
              value >= 0, value * 100 <= Decimal(maximumCents) else { return nil }
        return NSDecimalNumber(decimal: value * 100).int64Value
    }
    static func input(_ cents: Int64) -> String { String(format: "%.2f", Double(cents) / 100) }
    static func format(_ cents: Int64) -> String {
        let number = NumberFormatter()
        number.numberStyle = .currency
        number.locale = Locale(identifier: "zh_CN")
        number.currencySymbol = "¥"
        return number.string(from: NSNumber(value: Double(cents) / 100)) ?? "¥0.00"
    }
}

enum DayKey {
    static var calendar: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.locale = Locale(identifier: "zh_CN")
        c.firstWeekday = 2
        return c
    }
    static func string(_ date: Date) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year!, parts.month!, parts.day!)
    }
    static func chineseDisplay(_ key: String) -> String {
        let parts = key.split(separator: "-")
        return parts.count == 3 ? "\(parts[0])年\(parts[1])月\(parts[2])日" : key
    }
    static func date(_ key: String) -> Date? {
        let parts = key.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }
}

struct Attachment: Codable, Identifiable, Equatable {
    var id = UUID()
    var name: String
    var storedName: String
    var amount: Int64 = 0
    var pageCount: Int = 1
    var number: String?
}

struct InvoiceLedgerEntry: Codable, Identifiable, Equatable {
    var id = UUID()
    var expenseID: UUID
    var invoiceID: UUID?
    var date: String
    var claimant: String?
    var reimbursementAmount: Int64
    var detail = ""
}

struct InvoiceLedgerRow: Identifiable {
    var entry: InvoiceLedgerEntry
    var invoice: Attachment?
    var purpose: String
    var id: UUID { entry.id }
}

struct Expense: Codable, Identifiable, Equatable {
    var id = UUID()
    var kind: ExpenseKind
    var unitPrice: Int64 = 0
    var quantity: Int = 1
    var origin = ""
    var destination = ""
    // Optional markers preserve manual text while keeping earlier station records readable as cities.
    var originIsCustom: Bool?
    var destinationIsCustom: Bool?
    var originCity: String {
        get { kind == .train && originIsCustom != true ? RailCity.name(origin) : origin }
        set { origin = newValue; originIsCustom = true }
    }
    var destinationCity: String {
        get { kind == .train && destinationIsCustom != true ? RailCity.name(destination) : destination }
        set { destination = newValue; destinationIsCustom = true }
    }
    mutating func applyRecognizedRailRoute(_ route: RailRoute) {
        guard kind == .train else { return }
        if originIsCustom != true { origin = RailCity.name(route.origin) }
        if destinationIsCustom != true { destination = RailCity.name(route.destination) }
    }
    var departureTime: String?
    var arrivalTime: String?
    // A missing train arrival date follows departure; an explicit date supports overnight journeys.
    var effectiveArrivalDate: String? {
        RailMoment.dayKey(arrivalTime) ?? (kind == .train ? RailMoment.dayKey(departureTime) : nil)
    }
    var note = ""
    // nil uses the claim calendar; a non-nil set selects this expense's own dates.
    var dates: Set<String>?
    var invoices: [Attachment] = []
    // Optional for compatibility with records saved before itinerary support.
    var itineraries: [Attachment]?
    var attachments: [Attachment] { invoices + (itineraries ?? []) }
    var itinerarySlots: [Attachment?] {
        let files = itineraries ?? []
        guard !invoices.isEmpty else { return files.map(Optional.some) }
        var slots: [Attachment?] = Array(repeating: nil, count: invoices.count)
        var used = Set<UUID>()
        for (index, invoice) in invoices.enumerated() {
            if let number = invoice.number, let file = files.first(where: { $0.number == number && !used.contains($0.id) }) {
                slots[index] = file; used.insert(file.id)
            }
        }
        for file in files where !used.contains(file.id) {
            if let empty = slots.firstIndex(where: { $0 == nil }) { slots[empty] = file }
            else { slots.append(file) } // Preserve historical extra attachments instead of dropping them.
        }
        return slots
    }
    var claimant: String?
    // Rows split from the same group retain their relationship when names are added/removed.
    var subsidyGroupID: UUID?
    // Optional fields keep records from earlier versions readable.
    var totalAmount: Int64?
    var invoiceTotalLinked: Bool?
    var synchronizesInvoiceTotal: Bool { kind.isTransport || kind == .hotel }

    mutating func setTotalAmount(_ amount: Int64) {
        totalAmount = amount
        invoiceTotalLinked = false
        if kind.isTransport { unitPrice = amount }
    }
    mutating func synchronizeInvoiceTotal() {
        guard synchronizesInvoiceTotal else {
            totalAmount = nil
            invoiceTotalLinked = nil
            return
        }
        totalAmount = invoiceTotal
        invoiceTotalLinked = true
        if kind.isTransport { unitPrice = invoiceTotal }
    }
    mutating func setDailyPrice(_ amount: Int64) {
        unitPrice = amount
        totalAmount = nil
        invoiceTotalLinked = false
    }

    func days(in claim: Claim) -> Int {
        if kind == .hotel, dates == nil { return max(0, claim.dates.count - 1) }
        return (dates ?? claim.dates).count
    }
    func defaultStayDates(in claim: Claim) -> Set<String> { Set(claim.dates.sorted().dropLast()) }
    func total(in claim: Claim) -> Int64 {
        if synchronizesInvoiceTotal, let totalAmount { return totalAmount }
        if kind.isTransport { return unitPrice }
        let units = kind == .subsidy ? (claimant == nil ? claim.travelerCount : 1) : (kind == .hotel ? quantity : 1)
        return unitPrice * Int64(units) * Int64(days(in: claim))
    }
    func formula(in claim: Claim) -> String {
        switch kind {
        case .subsidy: return "\(claimant == nil ? claim.travelerCount : 1) 人 × \(Money.format(unitPrice)) × \(days(in: claim)) 天"
        case .hotel: return "住宿总价（\(days(in: claim)) 晚）"
        case .meal, .allowance: return "\(days(in: claim)) 天 × \(Money.format(unitPrice))"
        default: return "按实际交通费用"
        }
    }
    var invoiceTotal: Int64 { invoices.reduce(0) { $0 + $1.amount } }
}

struct Claim: Codable, Identifiable, Equatable {
    var id = UUID()
    var title: String
    var kind: ClaimKind
    // Optional storage keeps JSON from earlier versions readable without a migration.
    var savedStatus: ClaimStatus?
    var invoiceLedgerEntries: [InvoiceLedgerEntry]?
    var reimbursementPurpose: String?
    var department: String?
    var tripPurpose: String?
    // Independent amount for allowances; nil preserves legacy daily totals until migrated.
    var allowanceAmount: Int64?
    var status: ClaimStatus {
        get { savedStatus ?? .unreimbursed }
        set { savedStatus = newValue }
    }
    var travelers = 1
    var travelerNames: [String]?
    var travelerCount: Int { travelerNames?.count ?? travelers }
    @discardableResult mutating func renameTraveler(from old: String, to new: String) -> Bool {
        let name = new.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let index = travelerNames?.firstIndex(of: old), !name.isEmpty,
              name == old || !(travelerNames ?? []).contains(name) else { return false }
        travelerNames?[index] = name
        for index in expenses.indices where expenses[index].claimant == old { expenses[index].claimant = name }
        if invoiceLedgerEntries != nil {
            for index in invoiceLedgerEntries!.indices where invoiceLedgerEntries![index].claimant == old { invoiceLedgerEntries![index].claimant = name }
        }
        return true
    }
    mutating func setTravelerNames(_ names: [String]) {
        let previous = travelerNames ?? []
        var seen = Set<String>()
        travelerNames = names.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty && seen.insert($0).inserted }
        travelers = travelerNames!.count
        let removed = Set(previous).subtracting(travelerNames!)
        let added = travelerNames!.filter { !previous.contains($0) }
        let templates = expenses.filter { $0.subsidyGroupID != nil }
        expenses.removeAll { $0.kind == .subsidy && $0.subsidyGroupID != nil && removed.contains($0.claimant ?? "") && $0.invoices.isEmpty }
        // Keep a zero-person template if the last name is removed, so its price and dates survive.
        if travelerNames!.isEmpty {
            for template in templates where !expenses.contains(where: { $0.subsidyGroupID == template.subsidyGroupID }) {
                var placeholder = template
                placeholder.claimant = nil
                expenses.append(placeholder)
            }
        }
        assignPeopleIfNeeded()
        var visited = Set<UUID>()
        for template in templates {
            guard let group = template.subsidyGroupID, visited.insert(group).inserted else { continue }
            for name in added where !expenses.contains(where: { $0.subsidyGroupID == group && $0.claimant == name }) {
                var expense = template
                expense.id = UUID(); expense.claimant = name; expense.invoices = []
                expenses.append(expense)
            }
        }
        if let first = travelerNames?.first, invoiceLedgerEntries != nil {
            for index in invoiceLedgerEntries!.indices where invoiceLedgerEntries![index].claimant == nil { invoiceLedgerEntries![index].claimant = first }
        }
    }
    var dates: Set<String> = []
    var note = ""
    var expenses: [Expense] = []
    var expenseOrder: [ExpenseKind]?
    var defaultExpenseRowOrder: [UUID]?
    var defaultLedgerRowOrder: [UUID]?
    var covers: [Attachment] = []
    var createdAt = Date()
    var updatedAt = Date()

    static func make(_ kind: ClaimKind, date: Date = Date()) -> Claim {
        let suffix = DayKey.string(date).replacingOccurrences(of: "-", with: "")
        var claim = Claim(title: "\(kind.displayName)报销\(suffix)", kind: kind, createdAt: date, updatedAt: date)
        claim.setTravelerNames([])
        claim.expenses = [Expense(kind: kind.categories[0])]
        if kind != .trip { claim.invoiceLedgerEntries = [] }
        if kind == .allowance { claim.allowanceAmount = 0 }
        if kind == .meal { claim.reimbursementPurpose = UserDefaults.standard.string(forKey: "defaultMealPurpose") ?? "招待费" }
        return claim
    }
    // Legacy aggregate subsidies are expanded once; originals and attachments stay on the first row.
    mutating func assignPeopleIfNeeded() {
        guard let names = travelerNames, let first = names.first else { return }
        expenses = expenses.flatMap { original -> [Expense] in
            guard original.claimant == nil else { return [original] }
            if original.kind == .subsidy {
                return names.enumerated().map { index, name in
                    var expense = original
                    expense.claimant = name; expense.subsidyGroupID = original.subsidyGroupID ?? original.id
                    if index > 0 { expense.id = UUID(); expense.invoices = [] }
                    return expense
                }
            }
            var expense = original
            expense.claimant = first
            return [expense]
        }
    }
    var withPeopleAssigned: Claim {
        var claim = self
        // Restore daily calculations for records previously linked to invoice totals.
        for index in claim.expenses.indices where !claim.expenses[index].synchronizesInvoiceTotal {
            claim.expenses[index].totalAmount = nil
            claim.expenses[index].invoiceTotalLinked = nil
        }
        claim.assignPeopleIfNeeded()
        return claim
    }
    var withDirectHotelTotals: Claim {
        var claim = self
        for index in claim.expenses.indices where claim.expenses[index].kind == .hotel && claim.expenses[index].totalAmount == nil {
            claim.expenses[index].totalAmount = claim.expenses[index].total(in: self)
        }
        return claim
    }
    var ledgerPurpose: String {
        switch kind {
        // Older meal claims had a fixed purpose and no stored value; keep that value for compatibility.
        case .meal: return reimbursementPurpose == "餐补报销" ? "计日报销" : (reimbursementPurpose ?? "计日报销")
        case .trip: return tripPurpose ?? ""
        case .allowance: return reimbursementPurpose ?? ""
        }
    }
    var ledgerReimbursementTotal: Int64 { (invoiceLedgerEntries ?? []).reduce(0) { $0 + $1.reimbursementAmount } }
    var invoiceLedgerRows: [InvoiceLedgerRow] {
        (invoiceLedgerEntries ?? []).map { entry in
            InvoiceLedgerRow(entry: entry, invoice: expenses.first { $0.id == entry.expenseID }?.invoices.first { $0.id == entry.invoiceID }, purpose: ledgerPurpose)
        }
    }
    var invoiceLedgerRowsInTypeOrder: [InvoiceLedgerRow] {
        guard kind == .trip else { return invoiceLedgerRows }
        var seen = Set<ExpenseKind>()
        let typeOrder = (expenseGroups.map(\.kind) + ExpenseKind.allCases).filter { seen.insert($0).inserted }
        let ranks = Dictionary(uniqueKeysWithValues: typeOrder.enumerated().map { ($0.element, $0.offset) })
        let expenseKinds = Dictionary(uniqueKeysWithValues: expenses.map { ($0.id, $0.kind) })
        return invoiceLedgerRows.enumerated().sorted { lhs, rhs in
            let leftRank = expenseKinds[lhs.element.entry.expenseID].flatMap { ranks[$0] } ?? Int.max
            let rightRank = expenseKinds[rhs.element.entry.expenseID].flatMap { ranks[$0] } ?? Int.max
            return leftRank == rightRank ? lhs.offset < rhs.offset : leftRank < rightRank
        }.map(\.element)
    }
    // Backfill invoice metadata once; the existing daily reimbursement calculation stays independent.
    var withInvoiceLedger: Claim {
        if invoiceLedgerEntries != nil {
            guard kind == .trip else { return self }
            var claim = self
            for index in claim.invoiceLedgerEntries!.indices where claim.invoiceLedgerEntries![index].detail.isEmpty {
                if let expense = claim.expenses.first(where: { $0.id == claim.invoiceLedgerEntries![index].expenseID }) {
                    claim.invoiceLedgerEntries![index].detail = expense.kind.displayName
                }
            }
            return claim == self ? self : claim
        }
        if kind == .trip && expenses.flatMap(\.invoices).isEmpty { return self }
        var claim = self
        var entries: [InvoiceLedgerEntry] = []
        for expense in expenses {
            for invoice in expense.invoices {
                entries.append(InvoiceLedgerEntry(id: invoice.id, expenseID: expense.id, invoiceID: invoice.id,
                                                  date: expense.dates?.sorted().first ?? dates.sorted().first ?? DayKey.string(createdAt),
                                                  claimant: expense.claimant ?? travelerNames?.first,
                                                  reimbursementAmount: invoice.amount,
                                                  detail: kind == .trip ? expense.kind.displayName : expense.note))
            }
        }
        claim.invoiceLedgerEntries = entries
        return claim
    }
    mutating func addExpense(_ kind: ExpenseKind, unitPrice: Int64) {
        expenses.append(Expense(kind: kind, unitPrice: unitPrice, claimant: kind == .subsidy ? nil : travelerNames?.first, totalAmount: kind == .hotel ? unitPrice : nil))
        assignPeopleIfNeeded()
        if expenseOrder != nil && !expenseOrder!.contains(kind) { expenseOrder!.append(kind) }
    }
    var personBreakdowns: [PersonBreakdown] {
        let assigned = withPeopleAssigned
        var names = travelerNames ?? []
        for name in assigned.expenses.compactMap(\.claimant) where !names.contains(name) { names.append(name) }
        var people = names.map { name in PersonBreakdown(claimant: name, expenses: assigned.expenses.filter { $0.claimant == name }) }
        let unassigned = assigned.expenses.filter { $0.claimant == nil }
        if !unassigned.isEmpty { people.append(PersonBreakdown(claimant: nil, expenses: unassigned)) }
        return people
    }
    var withAllowanceTotal: Claim {
        guard kind == .allowance, allowanceAmount == nil else { return self }
        var claim = self
        claim.allowanceAmount = total
        return claim
    }
    var total: Int64 {
        if kind == .allowance, let allowanceAmount { return allowanceAmount }
        return expenses.reduce(0) { $0 + $1.total(in: self) }
    }
    var reimbursementDayCount: Int { kind == .allowance ? 0 : personBreakdowns.map { $0.days(in: self) }.max() ?? dates.count }
    var recordDetail: String { (kind == .allowance ? "" : "\(reimbursementDayCount)天 · ") + "\(travelerCount)人 · \(kind != .trip ? invoiceLedgerEntries?.count ?? expenses.count : expenses.count)笔 · \(invoiceCount)份发票" }
    var recordListDetail: String {
        let claimant = travelerNames?.first ?? expenses.compactMap(\.claimant).first ?? "未填写"
        return "\(claimant) · \(recordDetail)"
    }
    var reimbursementDates: Set<String> {
        if kind == .allowance { return [] }
        let resolved = personBreakdowns.reduce(into: Set<String>()) { $0.formUnion($1.dates(in: self)) }
        return resolved.isEmpty ? dates : resolved
    }
    var invoiceTotal: Int64 { expenses.reduce(0) { $0 + $1.invoiceTotal } }
    var invoiceCount: Int { expenses.reduce(0) { $0 + $1.invoices.count } }
    var difference: Int64 { total - invoiceTotal }
    var attachments: [Attachment] { covers + expenses.flatMap(\.attachments) }
    var expenseGroups: [ExpenseGroup] {
        var seen = Set<ExpenseKind>()
        return ((expenseOrder ?? []) + ExpenseKind.allCases).filter { seen.insert($0).inserted }.compactMap { kind in
            let items = expenses.filter { $0.kind == kind }
            return items.isEmpty ? nil : ExpenseGroup(kind: kind, expenses: items)
        }
    }
    mutating func moveExpenseGroup(_ kind: ExpenseKind, to index: Int) {
        var order = expenseGroups.map(\.kind)
        guard let old = order.firstIndex(of: kind), order.indices.contains(index), old != index else { return }
        order.remove(at: old)
        order.insert(kind, at: index)
        expenseOrder = order
    }
    mutating func moveExpense(_ id: UUID, within kind: ExpenseKind, to target: Int) {
        let slots = expenses.indices.filter { expenses[$0].kind == kind }
        var items = slots.map { expenses[$0] }
        guard let old = items.firstIndex(where: { $0.id == id }), items.indices.contains(target), old != target else { return }
        let item = items.remove(at: old); items.insert(item, at: target)
        for (index, item) in zip(slots, items) { expenses[index] = item }
    }
    mutating func moveLedgerRow(_ id: UUID, to target: Int) {
        guard var entries = invoiceLedgerEntries, let old = entries.firstIndex(where: { $0.id == id }),
              entries.indices.contains(target), old != target else { return }
        let item = entries.remove(at: old); entries.insert(item, at: target)
        invoiceLedgerEntries = entries
        // Keep attachment order aligned with the ledger when it is printed or previewed.
        let ranks = Dictionary(entries.enumerated().compactMap { index, entry in entry.invoiceID.map { ($0, index) } }, uniquingKeysWith: min)
        for index in expenses.indices {
            expenses[index].invoices.sort { ranks[$0.id, default: Int.max] < ranks[$1.id, default: Int.max] }
        }
    }
    var dateSummary: String {
        let sorted = dates.sorted()
        guard let first = sorted.first, let last = sorted.last else { return "尚未选择日期" }
        return first == last ? first : "\(first) 至 \(last) · \(sorted.count) 天"
    }
}

struct PersonBreakdown: Identifiable {
    var claimant: String?
    var expenses: [Expense]
    var id: String { claimant.map { "person:\($0)" } ?? "unassigned" }
    var name: String { claimant ?? "未分配" }
    var invoiceCount: Int { expenses.reduce(0) { $0 + $1.invoices.count } }
    var invoiceTotal: Int64 { expenses.reduce(0) { $0 + $1.invoiceTotal } }
    func total(in claim: Claim) -> Int64 { expenses.reduce(0) { $0 + $1.total(in: claim) } }
    func dates(in claim: Claim) -> Set<String> {
        guard !expenses.isEmpty else { return [] }
        // Allowance calendars define a person's trip; transport and hotel dates must not inflate it.
        let allowances = expenses.filter { [.subsidy, .meal, .allowance].contains($0.kind) }
        if !allowances.isEmpty { return allowances.reduce(into: Set<String>()) { $0.formUnion($1.dates ?? claim.dates) } }
        let dated = expenses.filter { $0.dates != nil }
        if dated.isEmpty { return claim.dates }
        return dated.reduce(into: Set<String>()) { result, expense in
            result.formUnion(expense.dates ?? [])
            if expense.kind == .hotel, let last = expense.dates?.sorted().last.flatMap(DayKey.date),
               let checkout = DayKey.calendar.date(byAdding: .day, value: 1, to: last) {
                result.insert(DayKey.string(checkout))
            }
        }
    }
    func days(in claim: Claim) -> Int { dates(in: claim).count }
}

struct ExpenseGroup: Identifiable {
    var kind: ExpenseKind
    var expenses: [Expense]
    var id: ExpenseKind { kind }
    var invoiceCount: Int { expenses.reduce(0) { $0 + $1.invoices.count } }
    var invoiceTotal: Int64 { expenses.reduce(0) { $0 + $1.invoiceTotal } }
    func total(in claim: Claim) -> Int64 { expenses.reduce(0) { $0 + $1.total(in: claim) } }
}
