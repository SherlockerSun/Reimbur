import AppKit
import UniformTypeIdentifiers

enum UtilityTool: String, CaseIterable, Identifiable, Sendable {
    case imageToPDF, pdfToWord, mergeWord, mergeLedger, renameInvoices, generateWord, supplementWord, generateLedger

    var id: Self { self }
    var title: String {
        switch self {
        case .imageToPDF: return "图片转PDF"
        case .pdfToWord: return "PDF转WORD"
        case .mergeWord: return "合并打印文档"
        case .mergeLedger: return "合并报销清单"
        case .renameInvoices: return "重命名发票"
        case .generateWord: return "生成打印文档"
        case .supplementWord: return "文档追加发票"
        case .generateLedger: return "生成报销清单"
        }
    }
    var subtitle: String {
        switch self {
        case .imageToPDF: return "批量选择图片，每张图片分别转换成一份单页 PDF。"
        case .pdfToWord: return "批量将 PDF 转为独立的 Word 文档，可保留版式或提取可编辑文字。"
        case .mergeWord: return "将 Reimbur 导出的 DOCX 合为一份，按原顺序连续排版，每页上下各一张。"
        case .mergeLedger: return "将 Reimbur 导出的 XLSX 合为一张清单，保留一次表头并重新编号。"
        case .renameInvoices: return "按「报销人姓名 + 发票号码」另存副本，打车行程单追加 _1，源文件保留。"
        case .generateWord: return "将 PDF 或图片排成 Word 打印文档；每页上下各一张，火车票打印两份。"
        case .supplementWord: return "追加 PDF 或图片发票，优先填满 Reimbur 打印文档末页的空位。"
        case .generateLedger: return "从 PDF 或图片识别发票号码、金额和日期，导出 Excel 清单。"
        }
    }
    var icon: String {
        switch self {
        case .imageToPDF: return "photo.on.rectangle"
        case .pdfToWord: return "doc.richtext"
        case .mergeWord: return "doc.on.doc"
        case .mergeLedger: return "rectangle.on.rectangle"
        case .renameInvoices: return "pencil.line"
        case .generateWord: return "printer"
        case .supplementWord: return "doc.badge.plus"
        case .generateLedger: return "tablecells"
        }
    }
    var inputTypes: [UTType] {
        switch self {
        case .imageToPDF: return InvoiceFileTypes.images
        case .pdfToWord: return [.pdf]
        case .mergeWord: return [Self.word]
        case .mergeLedger: return [Self.ledger]
        default: return InvoiceFileTypes.invoices
        }
    }
    var outputType: UTType? {
        switch self {
        case .mergeWord, .generateWord, .supplementWord: return Self.word
        case .mergeLedger, .generateLedger: return Self.ledger
        default: return nil
        }
    }
    var minimumFiles: Int { self == .mergeWord || self == .mergeLedger ? 2 : 1 }
    static let word = UTType(filenameExtension: "docx")!
    private static let ledger = UTType(filenameExtension: "xlsx")!
}

struct UtilityJob: Sendable {
    var tool: UtilityTool
    var sources: [URL]
    var destination: URL
    var printDocument: URL? = nil
    var claimant = ""
    var purpose = ""
    var fallbackDate = DayKey.string(Date())
    var editablePDFText = false

    struct Result: Sendable {
        var files: [URL]
        var detail = ""
    }

    func run() throws -> Result {
        guard sources.count >= tool.minimumFiles else { throw ReimburError("请至少选择 \(tool.minimumFiles) 个文件。") }
        let inputs = sources + [printDocument].compactMap { $0 }
        let accessed = (inputs + [destination]).filter { $0.startAccessingSecurityScopedResource() }
        defer { accessed.forEach { $0.stopAccessingSecurityScopedResource() } }
        if tool.outputType != nil, inputs.contains(where: { normalized($0) == normalized(destination) }) {
            throw ReimburError("请选择不同的保存位置，避免覆盖本次选择的源文件。")
        }

        switch tool {
        case .imageToPDF:
            let proposals = sources.map { AttachmentNaming.safeStem($0.deletingPathExtension().lastPathComponent) + ".pdf" }
            let files = try writeBatch(proposals) { index, target in
                let source = sources[index]
                try autoreleasepool {
                    guard let image = NSImage(contentsOf: source), image.isValid else { throw ReimburError("无法读取图片：\(source.lastPathComponent)") }
                    let pdf = try InvoiceImagePDF.document(image: image, filename: source.lastPathComponent)
                    guard pdf.write(to: target) else { throw ReimburError("无法保存转换后的 PDF：\(source.lastPathComponent)") }
                }
            }
            return Result(files: files)
        case .pdfToWord:
            let proposals = sources.map { AttachmentNaming.safeStem($0.deletingPathExtension().lastPathComponent) + ".docx" }
            let files = try writeBatch(proposals) { index, target in
                try autoreleasepool {
                    try WordExporter.convertPDF(sources[index], editableText: editablePDFText, to: target)
                }
            }
            return Result(files: files)
        case .mergeWord:
            try WordExporter.merge(sources, to: destination)
        case .mergeLedger:
            try LedgerExporter.merge(sources, to: destination)
        case .renameInvoices:
            let name = claimant.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !name.isEmpty else { throw ReimburError("请输入报销人姓名。") }
            let inspected = try inspect()
            let proposals = try Self.renamedFiles(inspected, claimant: name)
            // Reserve the itinerary names before resolving any collisions between invoice copies.
            let files = try writeBatch(proposals, itineraryIndices: inspected.indices.filter { inspected[$0].role == .itinerary }) { index, target in
                try FileManager.default.copyItem(at: sources[index].resolvingSymlinksInPath(), to: target)
            }
            return Result(files: files)
        case .generateWord:
            try WordExporter.export(files: printFiles(), to: destination)
        case .supplementWord:
            guard let printDocument, printDocument.pathExtension.lowercased() == "docx" else {
                throw ReimburError("请选择一份 Word（.docx）文档。")
            }
            try WordExporter.append(files: printFiles(), to: printDocument, savingTo: destination)
        case .generateLedger:
            let inspected = try inspect()
            let invoices = inspected.filter { $0.role == .invoice }
            guard !invoices.isEmpty else { throw ReimburError("未找到发票。打车行程单不计入报销清单。") }
            let rows = invoices.map {
                let amount = $0.invoiceAmount ?? 0
                return LedgerExporter.Row(date: $0.invoiceDate ?? fallbackDate, claimant: claimant, number: $0.invoiceNumber ?? "",
                                          invoiceAmount: amount, reimbursementAmount: amount,
                                          detail: $0.suggestedKind?.displayName ?? $0.source.deletingPathExtension().lastPathComponent, purpose: purpose)
            }
            try LedgerExporter.export(rows: rows, to: destination)
            var details = ["已写入 \(rows.count) 条发票记录"]
            let itineraries = inspected.count - invoices.count
            if itineraries > 0 { details.append("未计入 \(itineraries) 份打车行程单") }
            let missing = invoices.filter { $0.invoiceNumber == nil || $0.invoiceAmount == nil }.count
            if missing > 0 { details.append("\(missing) 份发票的号码或金额未识别，请在 Excel 中核对") }
            return Result(files: [destination], detail: details.joined(separator: "；") + "。")
        }
        return Result(files: [destination])
    }

    private func normalized(_ url: URL) -> String {
        url.standardizedFileURL.resolvingSymlinksInPath().path.precomposedStringWithCanonicalMapping.lowercased()
    }

    private func inspect() throws -> [TripImportFile] {
        try sources.map { url in try autoreleasepool { try TripImportRecognition.inspect(url, forUtility: true) } }
    }

    private func printFiles() throws -> [WordExporter.PrintFile] {
        try inspect().map {
            WordExporter.PrintFile(url: $0.source, title: $0.source.lastPathComponent,
                                   itinerary: $0.role == .itinerary, copies: $0.suggestedKind == .train && $0.role == .invoice ? 2 : 1)
        }
    }

    static func renamedFiles(_ files: [TripImportFile], claimant: String) throws -> [String] {
        let invoices = files.filter { $0.role == .invoice }
        let taxiCandidates = invoices.filter { $0.suggestedKind == .taxi || $0.suggestedKind == nil }
        let itineraryCount = files.count - invoices.count
        func key(_ number: String) -> String {
            number.uppercased().filter { !$0.isWhitespace && $0 != "-" }
        }
        return try files.map { file in
            var number = file.invoiceNumber
            if file.role == .itinerary, number == nil {
                if let order = file.orderNumber {
                    let matches = Set(invoices.filter { $0.orderNumber.map(key) == key(order) }.compactMap(\.invoiceNumber))
                    if matches.count == 1 { number = matches.first }
                } else if itineraryCount == 1, taxiCandidates.count == 1 {
                    number = taxiCandidates.first?.invoiceNumber
                }
            }
            guard let number else {
                let detail = file.role == .itinerary ? "无法确定对应发票号码，请同时选择对应的打车发票。" : "未识别到发票号码，请检查文件或在文件名中填入号码后重试。"
                throw ReimburError("「\(file.source.lastPathComponent)」\(detail)")
            }
            let stem = (claimant + number).components(separatedBy: CharacterSet(charactersIn: "<>\"|?*")).joined(separator: "_")
            let suffix = file.role == .itinerary ? "_1" : ""
            let ext = file.source.pathExtension.lowercased()
            let filename = AttachmentNaming.safeStem(stem) + suffix + "." + ext
            guard stem.count <= 100, filename.utf8.count <= 250 else { throw ReimburError("报销人姓名过长，无法生成附件文件名。") }
            return filename
        }
    }

    private func writeBatch(_ proposals: [String], itineraryIndices: [Int] = [], write: (Int, URL) throws -> Void) throws -> [URL] {
        let fm = FileManager.default
        let staging = destination.appendingPathComponent(".Reimbur-\(UUID())", isDirectory: true)
        var used = Set(try fm.contentsOfDirectory(atPath: destination.path).map { $0.precomposedStringWithCanonicalMapping.lowercased() })
        var names = proposals
        let itinerarySet = Set(itineraryIndices)
        for index in itineraryIndices {
            let proposed = proposals[index].precomposedStringWithCanonicalMapping
            let file = URL(fileURLWithPath: proposed)
            let base = file.deletingPathExtension().lastPathComponent.dropLast(2)
            var name = proposed
            var collision = 2
            while !used.insert(name.lowercased()).inserted {
                name = "\(base)_\(collision)_1.\(file.pathExtension)"
                collision += 1
            }
            names[index] = name
        }
        for index in proposals.indices where !itinerarySet.contains(index) {
            names[index] = AttachmentNaming.uniqueFilename(proposals[index].precomposedStringWithCanonicalMapping, usedNames: &used)
        }

        try fm.createDirectory(at: staging, withIntermediateDirectories: false)
        defer { try? fm.removeItem(at: staging) }
        for (index, name) in names.enumerated() {
            try write(index, staging.appendingPathComponent(name))
        }
        var written: [URL] = []
        do {
            for name in names {
                let target = destination.appendingPathComponent(name)
                try fm.moveItem(at: staging.appendingPathComponent(name), to: target)
                written.append(target)
            }
        } catch {
            for target in written { try? fm.removeItem(at: target) }
            throw error
        }
        return written
    }
}
