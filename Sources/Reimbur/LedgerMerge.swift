import Foundation

extension LedgerExporter {
    static func merge(_ sources: [URL], to destination: URL) throws {
        var combined: [Row] = []
        for source in sources { combined += try readRows(from: source) }
        try export(rows: combined, to: destination)
    }

    static func readRows(from source: URL) throws -> [Row] {
        let archive = OfficePackage(url: source)
        let workbook = try archive.xml("xl/workbook.xml")
        let relationships = try archive.xml("xl/_rels/workbook.xml.rels")
        let invalid = ReimburError("「\(source.lastPathComponent)」没有有效的 Reimbur 报销清单。")
        let sheets = workbook.rootElement()?.officeChild("sheets")?.officeElements ?? []
        guard let sheet = sheets.first(where: { $0.officeAttribute("name") == "报销清单" }),
              let id = sheet.attributes?.first(where: { $0.localName == "id" })?.stringValue,
              let relation = relationships.rootElement()?.officeElements.first(where: { $0.officeAttribute("Id") == id }),
              relation.officeAttribute("TargetMode") == nil,
              let target = relation.officeAttribute("Target") else { throw invalid }
        let path = target.hasPrefix("/") ? String(target.dropFirst()) : "xl/" + target
        guard path.range(of: #"^xl/worksheets/[a-zA-Z0-9_-]+\.xml$"#, options: .regularExpression) != nil else { throw invalid }
        let worksheet = try archive.xml(path)
        let rows = worksheet.rootElement()?.officeChild("sheetData")?.officeElements.filter { $0.localName == "row" } ?? []
        let shared = try archive.xml("xl/sharedStrings.xml", optional: true)?.rootElement()?.officeElements
            .filter { $0.localName == "si" }.map(cellText) ?? []
        let uses1904 = ["1", "true"].contains(workbook.rootElement()?.officeChild("workbookPr")?.officeAttribute("date1904") ?? "")

        func fields(_ row: XMLElement) throws -> [String: (value: String, type: String)] {
            var values: [String: (value: String, type: String)] = [:]
            for cell in row.officeElements where cell.localName == "c" {
                let column = String((cell.officeAttribute("r") ?? "").prefix(while: { $0.isLetter }))
                guard ["A", "B", "C", "D", "E", "F", "G", "H"].contains(column) else { continue }
                let type = cell.officeAttribute("t") ?? "n"
                let raw = cell.officeChild("v")?.stringValue ?? ""
                let value: String
                switch type {
                case "inlineStr": value = cell.officeChild("is").map(cellText) ?? ""
                case "s":
                    guard let index = Int(raw), shared.indices.contains(index) else { throw invalid }
                    value = shared[index]
                case "n", "str", "d": value = raw
                default: throw invalid
                }
                if value.isEmpty && cell.officeChild("f") != nil {
                    throw ReimburError("「\(source.lastPathComponent)」包含未计算的公式，请在 Excel 中保存后再合并。")
                }
                values[column] = (value, type)
            }
            return values
        }

        guard let first = rows.first else { throw invalid }
        let header = try fields(first)
        guard zip("ABCDEFGH", headers).allSatisfy({ header[String($0.0)]?.value == $0.1 }) else { throw invalid }
        func cents(_ text: String) throws -> Int64 {
            let input = text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !input.isEmpty else { return 0 }
            guard input.range(of: #"^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$"#, options: .regularExpression) != nil,
                  let value = Decimal(string: input, locale: Locale(identifier: "en_US_POSIX")),
                  abs(value) <= Decimal(Money.maximumCents) / 100 else {
                throw ReimburError("「\(source.lastPathComponent)」包含无法合并的金额：\(text)")
            }
            var scaled = value * 100
            var rounded = Decimal()
            NSDecimalRound(&rounded, &scaled, 0, .plain)
            return NSDecimalNumber(decimal: rounded).int64Value
        }
        return try rows.dropFirst().compactMap { row in
            let values = try fields(row)
            func value(_ key: String) -> String { values[key]?.value ?? "" }
            guard "BCDEFGH".contains(where: { !value(String($0)).isEmpty }) else { return nil }
            var date = value("B")
            if values["B"]?.type == "n", let serial = Double(date), serial.isFinite, (0...2_958_465).contains(serial) {
                let base = uses1904 ? "1904-01-01" : serial < 60 ? "1899-12-31" : "1899-12-30"
                if let start = DayKey.date(base), let day = DayKey.calendar.date(byAdding: .day, value: Int(serial), to: start) {
                    date = DayKey.string(day)
                }
            } else if values["B"]?.type == "d" { date = String(date.prefix(10)) }
            return Row(date: date, claimant: value("C"), number: value("D"), invoiceAmount: try cents(value("E")),
                       reimbursementAmount: try cents(value("F")), detail: value("G"), purpose: value("H"))
        }
    }

    private static func cellText(_ node: XMLElement) -> String {
        node.officeElements.compactMap { element in
            if element.localName == "t" { return element.stringValue }
            if element.localName == "r" { return element.officeChild("t")?.stringValue }
            return nil
        }.joined()
    }
}

private extension XMLElement {
    var officeElements: [XMLElement] { (children ?? []).compactMap { $0 as? XMLElement } }
    func officeChild(_ name: String) -> XMLElement? { officeElements.first { $0.localName == name } }
    func officeAttribute(_ name: String) -> String? { attribute(forName: name)?.stringValue }
}
