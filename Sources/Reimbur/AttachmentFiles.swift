import AppKit
import Compression
import PDFKit
import UniformTypeIdentifiers
import Vision

enum InvoiceFileTypes {
    static let images: [UTType] = [.png, .jpeg, .heic, .tiff, .bmp, .gif]
    static let invoices: [UTType] = [.pdf] + images
}

enum InvoiceImagePDF {
    static func document(image: NSImage, filename: String) throws -> PDFDocument {
        guard let page = PDFPage(image: image) else { throw ReimburError("无法将 \(filename) 转换为 PDF。") }
        let document = PDFDocument()
        document.insert(page, at: 0)
        return document
    }
}

// Settings are read when a record or attachment is created, so existing data keeps its values.
enum AppPreferences {
    static let defaultCaption = "轻记每一笔，安心每一天"
    static let captionLimit = 14
    static func caption(_ value: String) -> String { String(value.filter { !$0.isNewline }.prefix(captionLimit)) }
    static func decodeNames(_ value: String) -> [String] {
        let names = (try? JSONDecoder().decode([String].self, from: Data(value.utf8))) ?? []
        var seen = Set<String>()
        return names.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty && seen.insert($0).inserted }
    }
    static func encodeNames(_ names: [String]) -> String {
        String(data: (try? JSONEncoder().encode(names)) ?? Data("[]".utf8), encoding: .utf8) ?? "[]"
    }
    static func travelerNames(in defaults: UserDefaults) -> [String] { decodeNames(defaults.string(forKey: "defaultTravelerNames") ?? "[]") }
}

enum ExpenseAttachmentRole { case invoice, itinerary }

struct TripImportFile {
    var source: URL
    var role: ExpenseAttachmentRole
    var invoiceNumber: String?
    var orderNumber: String?
    var suggestedKind: ExpenseKind?
    var invoiceAmount: Int64? = nil
    var invoiceDate: String? = nil
}

enum TripImportRecognition {
    static func role(text: String, filename: String) -> ExpenseAttachmentRole {
        let compact = text.replacingOccurrences(of: #"\s"#, with: "", options: .regularExpression)
        if compact.contains("航空运输电子客票") || compact.contains("航空运输客票") || filename.contains("航空行程单") { return .invoice }
        // Use the first document title: either kind can mention the other in its notes/footer.
        let invoiceTitle = compact.range(of: #"电子(?:普通|专用)?发票|增值税(?:电子)?(?:普通|专用)?发票"#, options: .regularExpression)
        let itineraryTitle = compact.range(of: #"行程单|行程明细|行程证明|用车明细"#, options: .regularExpression)
        if let invoiceTitle, let itineraryTitle { return invoiceTitle.lowerBound < itineraryTitle.lowerBound ? .invoice : .itinerary }
        if invoiceTitle != nil { return .invoice }
        if itineraryTitle != nil { return .itinerary }
        if ["行程单", "行程明细", "行程证明", "用车明细"].contains(where: { filename.contains($0) }) { return .itinerary }
        return .invoice
    }
    static func inspect(_ source: URL, kind: ExpenseKind? = nil, forUtility: Bool = false) throws -> TripImportFile {
        let scoped = source.startAccessingSecurityScopedResource()
        defer { if scoped { source.stopAccessingSecurityScopedResource() } }
        var text = ""
        var role: ExpenseAttachmentRole = .invoice
        var scannedText = ""
        if source.pathExtension.lowercased() == "pdf" {
            guard let pdf = PDFDocument(url: source), !pdf.isLocked, pdf.pageCount > 0 else {
                throw ReimburError("\(source.lastPathComponent) 不是有效的 PDF，或文件已加密。")
            }
            text = (0..<min(pdf.pageCount, 2)).compactMap { pdf.page(at: $0)?.string }.joined(separator: "\n")
            if kind == nil || kind == .taxi {
                let initialRole = Self.role(text: text, filename: source.lastPathComponent)
                if text.trimmingCharacters(in: .whitespacesAndNewlines).count < 12 ||
                    (forUtility && initialRole == .invoice && (AttachmentNaming.labeledNumber(in: text, role: .invoice) == nil || AttachmentRecognition.amount(in: text) == nil)) {
                    for index in 0..<min(pdf.pageCount, 2) {
                        guard let page = pdf.page(at: index) else { continue }
                        scannedText += "\n" + AttachmentRecognition.recognizedText(image: page.thumbnail(of: NSSize(width: 1800, height: 2400), for: .mediaBox))
                    }
                }
                role = Self.role(text: text + scannedText, filename: source.lastPathComponent)
            }
        } else {
            guard let image = NSImage(contentsOf: source), image.isValid else {
                throw ReimburError("\(source.lastPathComponent) 无法读取，请选择 PDF 或常见图片。")
            }
            text = AttachmentRecognition.recognizedText(image: image)
            role = Self.role(text: text, filename: source.lastPathComponent)
        }
        let combined = text + scannedText
        let filename = source.deletingPathExtension().lastPathComponent
        let suggestedKind: ExpenseKind? = role == .itinerary ? .taxi : classify(text: combined, filename: filename)
        return TripImportFile(source: source, role: role,
                              invoiceNumber: AttachmentNaming.number(in: combined, filename: filename, role: .invoice),
                              orderNumber: forUtility ? AttachmentNaming.orderNumber(in: combined) : AttachmentNaming.number(in: combined, filename: filename, role: .itinerary),
                              suggestedKind: suggestedKind,
                              invoiceAmount: forUtility && role == .invoice ? AttachmentRecognition.amount(in: text) ?? AttachmentRecognition.amount(in: scannedText) : nil,
                              invoiceDate: forUtility && role == .invoice ? invoiceDate(in: combined, kind: suggestedKind) : nil)
    }

    private static func invoiceDate(in text: String, kind: ExpenseKind?) -> String? {
        if kind == .train, let departure = RailTimes.recognize(text)?.departure { return departure }
        let normalized = text.folding(options: .widthInsensitive, locale: Locale(identifier: "zh_CN"))
        let pattern = #"(?:开\s*票\s*(?:日\s*期|时\s*间)|填\s*开\s*日\s*期)[:：\s]*((?:19|20)[0-9]{2})\s*[年/.-]\s*([0-9]{1,2})\s*[月/.-]\s*([0-9]{1,2})"#
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let match = regex.firstMatch(in: normalized, range: NSRange(normalized.startIndex..., in: normalized)) else { return nil }
        let parts = (1...3).compactMap { Range(match.range(at: $0), in: normalized).flatMap { Int(normalized[$0]) } }
        guard parts.count == 3 else { return nil }
        let key = String(format: "%04d-%02d-%02d", parts[0], parts[1], parts[2])
        return DayKey.date(key).map(DayKey.string) == key ? key : nil
    }

    static func classify(text: String, filename: String) -> ExpenseKind? {
        let compact = (text + "\n" + filename).folding(options: .widthInsensitive, locale: Locale(identifier: "zh_CN"))
            .replacingOccurrences(of: #"\s"#, with: "", options: .regularExpression).lowercased()
        if compact.range(of: #"飞机|航空|航班|登机|机场|机票"#, options: .regularExpression) != nil { return .flight }
        if compact.range(of: #"火车|铁路|列车|车次|动车|高铁|[gdcztklsy][0-9]{1,4}次"#, options: .regularExpression) != nil { return .train }
        if compact.range(of: #"住宿|酒店|宾馆|旅馆|客房|入住|退房"#, options: .regularExpression) != nil { return .hotel }
        if compact.range(of: #"打车|出租|网约车|滴滴|高德|嘀嗒|曹操出行|t3出行|客运服务|运输服务.*客运|用车|行程单|行程明细|行程证明"#, options: .regularExpression) != nil { return .taxi }
        return nil
    }
}

struct AttachmentNaming {
    static let defaultFormat = "{报销人}{发票号码}"
    var invoiceFormat = Self.defaultFormat
    var itineraryFormat = Self.defaultFormat
    static func saved(in defaults: UserDefaults = .standard) -> Self {
        Self(invoiceFormat: defaults.string(forKey: "invoiceNameFormat") ?? defaultFormat,
             itineraryFormat: defaults.string(forKey: "itineraryNameFormat") ?? defaultFormat)
    }
    func filename(source: URL, number: String?, claim: Claim, expense: Expense, role: ExpenseAttachmentRole, claimantOverride: String? = nil) -> String {
        let original = source.deletingPathExtension().lastPathComponent
        let pattern = role == .invoice ? invoiceFormat : itineraryFormat
        var value = pattern.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? Self.defaultFormat : pattern
        let linkedNumbers = Set(expense.invoices.compactMap { $0.number ?? Self.number(in: "", filename: $0.name, role: .invoice) })
        let invoiceNumber = number ?? (role == .itinerary && linkedNumbers.count == 1 ? linkedNumbers.first : nil)
        // File names identify the reimbursement record. Personal attribution is edited in
        // the detail list and must not change the common prefix of imported files.
        let primaryClaimant = claimantOverride ?? claim.travelerNames?.first ?? expense.claimant ?? "未分配"
        let fields = ["报销人": primaryClaimant, "发票号码": invoiceNumber ?? original,
                      "行程单号": number ?? original, "报销名称": claim.title, "费用类型": expense.kind.displayName,
                      "原文件名": original, "日期": claim.dates.sorted().first ?? DayKey.string(claim.createdAt)]
        for (key, replacement) in fields { value = value.replacingOccurrences(of: "{\(key)}", with: replacement) }
        return Self.safeStem(value, fallback: original) + "." + source.pathExtension.lowercased()
    }
    static func safeStem(_ value: String, fallback: String = "附件") -> String {
        let disallowed = CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "/\\:"))
        let clean = value.components(separatedBy: disallowed).joined(separator: "_").trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmed = clean.trimmingCharacters(in: CharacterSet(charactersIn: ". "))
        return String((trimmed.isEmpty ? fallback : trimmed).prefix(100))
    }
    // Reserve each name immediately so duplicates within a single upload batch also get a suffix.
    static func uniqueFilename(_ filename: String, usedNames: inout Set<String>) -> String {
        let file = URL(fileURLWithPath: filename)
        let stem = file.deletingPathExtension().lastPathComponent
        let ext = file.pathExtension.isEmpty ? "" : "." + file.pathExtension
        var candidate = filename
        var index = 1
        while !usedNames.insert(candidate.lowercased()).inserted {
            candidate = "\(stem)_\(index)\(ext)"
            index += 1
        }
        return candidate
    }
    static func number(in text: String, filename: String = "", role: ExpenseAttachmentRole) -> String? {
        let filename = filename.folding(options: .widthInsensitive, locale: Locale(identifier: "zh_CN"))
        return labeledNumber(in: text, role: role)
            ?? fallbackNumber(in: text)
            ?? uniqueMatch(#"(?<![0-9])([0-9]{20})(?![0-9])"#, in: filename)
            ?? uniqueDateFreeShortNumber(in: filename)
    }
    static func labeledNumber(in text: String, role: ExpenseAttachmentRole) -> String? {
        let text = text.folding(options: .widthInsensitive, locale: Locale(identifier: "zh_CN"))
        if role == .itinerary, let order = orderNumber(in: text) { return order }
        let label = #"(?:发\s*票\s*(?:号(?:\s*码)?|编\s*号)|票\s*据\s*号\s*码)[:\s]*"#
        // OCR and PDF text extraction can split a number into multiple runs on the same line.
        let digits = #"((?>[0-9]+(?:[\p{Zs}\t-]+[0-9]+)*))(?![0-9A-Z.])"#
        return matches(label + digits, in: text)
            .map { $0.filter(\.isNumber) }
            .first { $0.count == 8 || $0.count == 20 }
    }
    static func orderNumber(in text: String) -> String? {
        let normalized = text.folding(options: .widthInsensitive, locale: Locale(identifier: "zh_CN"))
        return matches(#"(?:行\s*程\s*单\s*(?:编\s*号|号)|订\s*单\s*号)[:\s]*([A-Z0-9-]{6,40})"#, in: normalized).first
    }
    private static func fallbackNumber(in text: String) -> String? {
        let normalized = text.folding(options: .widthInsensitive, locale: Locale(identifier: "zh_CN"))
        let lines = normalized.components(separatedBy: .newlines).filter {
            $0.range(of: #"订\s*单|纳\s*税\s*人|信\s*用\s*代\s*码|备\s*注|加\s*油\s*:"#, options: .regularExpression) == nil
        }
        return uniqueMatch(#"(?<![A-Z0-9])([0-9]{20})(?![A-Z0-9])"#, in: lines.joined(separator: "\n"))
    }
    private static func uniqueDateFreeShortNumber(in filename: String) -> String? {
        let candidates = matches(#"(?<![0-9])([0-9]{8})(?![0-9])"#, in: filename).filter { number in
            let year = number.prefix(4)
            let day = "\(year)-\(number.dropFirst(4).prefix(2))-\(number.suffix(2))"
            guard ("1900"..."2099").contains(String(year)), let date = DayKey.date(day) else { return true }
            return DayKey.string(date) != day
        }
        return unique(candidates)
    }
    private static func uniqueMatch(_ pattern: String, in value: String) -> String? {
        unique(matches(pattern, in: value))
    }
    private static func unique(_ values: [String]) -> String? {
        let candidates = Set(values)
        return candidates.count == 1 ? candidates.first : nil
    }
    private static func matches(_ pattern: String, in value: String) -> [String] {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive) else { return [] }
        return regex.matches(in: value, range: NSRange(value.startIndex..., in: value)).compactMap { match in
            Range(match.range(at: 1), in: value).map { String(value[$0]) }
        }
    }
    static func number(in pdf: PDFDocument, source: URL, role: ExpenseAttachmentRole) -> String? {
        AttachmentRecognition.read(pdf: pdf, source: source, role: role).number
    }
}

struct AttachmentMetadata {
    var number: String?
    var amount: Int64?
    var route: RailRoute?
    var railTimes: RailTimes?
}

struct RailRoute: Hashable {
    var origin: String
    var destination: String
}

enum AttachmentRecognition {
    static func trainRoute(in text: String) -> RailRoute? {
        let text = text.folding(options: .widthInsensitive, locale: Locale(identifier: "zh_CN"))
            .replacingOccurrences(of: "\r", with: "\n")
        func captures(_ pattern: String) -> [String]? {
            guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]),
                  let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
            return (1..<match.numberOfRanges).compactMap { Range(match.range(at: $0), in: text).map { String(text[$0]).trimmingCharacters(in: .whitespacesAndNewlines) } }
        }
        let station = #"([\p{Han}]{2,16})"#
        let origin = captures(#"(?:出发站|出发地|起始站|始发站|乘车站|发站|起始地)[：:\s]*"# + station)?.first
        let destination = captures(#"(?:到达站|到达地|终到站|终点站|到站|目的地)[：:\s]*"# + station)?.first
        if let origin, let destination { return RailRoute(origin: origin, destination: destination) }
        let patterns = [
            station + #"\s*(?:→|➜|⟶|->|—>|-->|至)\s*"# + station,
            #"(?m)^\s*"# + station + #"[ \t]*(?:\n[A-Za-z][A-Za-z \t]*[ \t]*)?\s+[GDCZTKLSY][0-9]{1,4}次?\s+"# + station,
            #"(?m)^\s*"# + station + #"[ \t]+"# + station + #"\s*\n(?:[A-Za-z \t]+\n)?\s*[GDCZTKLSY][0-9]{1,4}次?\b"#
        ]
        for pattern in patterns {
            if let values = captures(pattern), values.count == 2 { return RailRoute(origin: values[0], destination: values[1]) }
        }
        // OCR may omit the arrow between the two station names on the same line.
        let excluded = ["发票", "样本", "金额", "合计", "铁路", "客票", "旅客", "姓名", "证件", "购买", "销售", "名称", "项目", "税", "座", "票价", "备注", "开票", "出发", "到达", "乘车", "车次", "时间", "日期", "身份证"]
        for line in text.components(separatedBy: .newlines) where !excluded.contains(where: { line.contains($0) }) {
            let parts = line.split(whereSeparator: { $0.isWhitespace }).map(String.init)
            if parts.count == 2 && parts.allSatisfy({ $0.range(of: #"^[\p{Han}]{2,12}$"#, options: .regularExpression) != nil }) {
                return RailRoute(origin: parts[0], destination: parts[1])
            }
        }
        return nil
    }
    static func amount(in text: String) -> Int64? {
        let text = text.folding(options: .widthInsensitive, locale: Locale(identifier: "zh_CN"))
            .replacingOccurrences(of: #"[\t \u00a0]"#, with: "", options: .regularExpression)
        let value = #"([-−]?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,9})(?:\.[0-9]{1,2})?)(?![0-9.,])"#
        // Prefer the tax-inclusive total, never the line-item price or pre-tax subtotal.
        let patterns = [
            #"(?:\(小写\)|小写金额|小写)[：:\s]*[¥￥]?\s*"# + value,
            #"价税合计[^0-9¥￥−-]{0,100}[¥￥]?\s*"# + value,
            #"票价(?:\([^\)\n]{0,12}\))?[：:\s]*(?:人民币|CNY|RMB)?[¥￥]?\s*"# + value,
            #"(?:实付金额|支付金额|应付金额|合计金额|总金额|票面金额|金额合计|含税金额|实付)[：:\s]*[¥￥]?\s*"# + value
        ]
        for pattern in patterns {
            guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]),
                  let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
                  let range = Range(match.range(at: 1), in: text) else { continue }
            return Money.parse(String(text[range]).replacingOccurrences(of: ",", with: ""))
        }
        return nil
    }
    static func read(pdf: PDFDocument, source: URL, role: ExpenseAttachmentRole, kind: ExpenseKind? = nil) -> AttachmentMetadata {
        let text = (0..<min(pdf.pageCount, 2)).compactMap { pdf.page(at: $0)?.string }.joined(separator: "\n")
        var result = metadata(text: text, source: source, role: role, kind: kind)
        var labeledNumber = AttachmentNaming.labeledNumber(in: text, role: role)
        guard labeledNumber == nil || (role == .invoice && result.amount == nil) || (kind == .train && (result.route == nil || result.railTimes?.departure == nil)) else { return result }
        var recognizedText = ""
        // Scans and PDFs with incomplete text layers are recognized locally, once for both fields.
        for index in 0..<min(pdf.pageCount, 2) {
            guard let page = pdf.page(at: index) else { continue }
            let bounds = page.bounds(for: .mediaBox)
            guard bounds.width > 0, bounds.height > 0 else { continue }
            let scale = min(3, 2400 / max(bounds.width, bounds.height))
            let image = page.thumbnail(of: NSSize(width: bounds.width * scale, height: bounds.height * scale), for: .mediaBox)
            let pageText = Self.recognizedText(image: image)
            recognizedText += pageText + "\n"
            let recognized = metadata(text: pageText, source: source, role: role, kind: kind)
            labeledNumber = labeledNumber ?? AttachmentNaming.labeledNumber(in: pageText, role: role)
            result.amount = result.amount ?? recognized.amount
            result.route = result.route ?? recognized.route
            if let times = recognized.railTimes {
                result.railTimes = RailTimes(departure: result.railTimes?.departure ?? times.departure, arrival: result.railTimes?.arrival ?? times.arrival)
            }
            if labeledNumber != nil && (role == .itinerary || result.amount != nil) && (kind != .train || (result.route != nil && result.railTimes?.departure != nil)) { break }
        }
        result.number = labeledNumber ?? AttachmentNaming.number(in: text + "\n" + recognizedText, filename: source.deletingPathExtension().lastPathComponent, role: role)
        return result
    }
    static func read(image: NSImage, source: URL, role: ExpenseAttachmentRole, kind: ExpenseKind? = nil) -> AttachmentMetadata {
        metadata(text: recognizedText(image: image), source: source, role: role, kind: kind)
    }
    static func recognizedText(image: NSImage) -> String {
        var rect = CGRect(origin: .zero, size: image.size)
        guard let cgImage = image.cgImage(forProposedRect: &rect, context: nil, hints: nil) else { return "" }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["zh-Hans", "en-US"]
        request.usesLanguageCorrection = false
        try? VNImageRequestHandler(cgImage: cgImage).perform([request])
        return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
    }
    private static func metadata(text: String, source: URL, role: ExpenseAttachmentRole, kind: ExpenseKind? = nil) -> AttachmentMetadata {
        AttachmentMetadata(number: AttachmentNaming.number(in: text, filename: source.deletingPathExtension().lastPathComponent, role: role),
                           amount: role == .invoice ? amount(in: text) : nil, route: kind == .train && role == .invoice ? trainRoute(in: text) : nil,
                           railTimes: kind == .train && role == .invoice ? RailTimes.recognize(text) : nil)
    }
}

enum InvoiceArchiveExporter {
    static func export(claim: Claim, attachmentRoot: URL, to destination: URL) throws {
        let fm = FileManager.default
        let attachments = claim.expenses.flatMap(\.attachments)
        guard !attachments.isEmpty else { throw ReimburError("这条记录还没有发票或行程单。") }
        let staging = fm.temporaryDirectory.appendingPathComponent("Reimbur-invoices-\(UUID())", isDirectory: true)
        defer { try? fm.removeItem(at: staging) }
        let folder = staging.appendingPathComponent(AttachmentNaming.safeStem(claim.title, fallback: "报销发票"), isDirectory: true)
        try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        var used = Set<String>()
        for attachment in attachments {
            let original = URL(fileURLWithPath: attachment.name)
            let stem = AttachmentNaming.safeStem(original.deletingPathExtension().lastPathComponent)
            let source = attachmentRoot.appendingPathComponent(attachment.storedName)
            guard fm.fileExists(atPath: source.path) else { throw ReimburError("附件已丢失：\(attachment.name)") }
            // Use the stored source type, not only the editable display name. This keeps
            // legacy PDFs as .pdf files when their visible name has an outdated extension.
            let ext = source.pathExtension.isEmpty ? (original.pathExtension.isEmpty ? "pdf" : original.pathExtension) : source.pathExtension
            let name = AttachmentNaming.uniqueFilename("\(stem).\(ext.lowercased())", usedNames: &used)
            try fm.copyItem(at: source, to: folder.appendingPathComponent(name))
        }
        let archive = staging.appendingPathComponent("output.zip")
        // Generate the ZIP in-process so the UTF-8 filename flag is present. macOS's
        // system zip omits that flag for Chinese names, which makes Windows Explorer
        // show the extracted directory as empty.
        try PortableZipArchive.write(directory: folder, to: archive)
        try Data(contentsOf: archive, options: .mappedIfSafe).write(to: destination, options: .atomic)
    }
}

private enum PortableZipArchive {
    private struct Entry {
        let name: Data
        let data: Data
        let compressed: Data
        let method: UInt16
        let crc: UInt32
        let offset: UInt32
        let isDirectory: Bool
    }

    static func write(directory: URL, to destination: URL) throws {
        let fm = FileManager.default
        let directoryName = directory.lastPathComponent + "/"
        let directoryData = Data(directoryName.utf8)
        var output = Data()
        var entries: [Entry] = []

        func appendUInt16(_ value: UInt16, to data: inout Data) {
            var value = value.littleEndian
            withUnsafeBytes(of: &value) { data.append(contentsOf: $0) }
        }
        func appendUInt32(_ value: UInt32, to data: inout Data) {
            var value = value.littleEndian
            withUnsafeBytes(of: &value) { data.append(contentsOf: $0) }
        }
        func appendHeader(signature: UInt32, version: UInt16, flags: UInt16, method: UInt16,
                          crc: UInt32, compressedSize: UInt32, size: UInt32, name: Data,
                          offset: UInt32? = nil, externalAttributes: UInt32 = 0,
                          to data: inout Data) {
            appendUInt32(signature, to: &data)
            if signature == 0x02014b50 {
                appendUInt16(0x0314, to: &data) // Unix creator, ZIP 2.0
            }
            appendUInt16(version, to: &data)
            appendUInt16(flags, to: &data)
            appendUInt16(method, to: &data)
            appendUInt16(0, to: &data) // modification time
            appendUInt16(0, to: &data) // modification date
            appendUInt32(crc, to: &data)
            appendUInt32(compressedSize, to: &data)
            appendUInt32(size, to: &data)
            appendUInt16(UInt16(name.count), to: &data)
            appendUInt16(0, to: &data) // extra length
            if signature == 0x02014b50 {
                appendUInt16(0, to: &data) // comment length
                appendUInt16(0, to: &data) // disk number
                appendUInt16(0, to: &data) // internal attributes
                appendUInt32(externalAttributes, to: &data)
                appendUInt32(offset ?? 0, to: &data)
            }
            data.append(contentsOf: name)
        }

        // Directory entries make the intended extracted folder visible even before
        // an unzipper has inspected the contained files.
        appendHeader(signature: 0x04034b50, version: 20, flags: 0x0800, method: 0,
                     crc: 0, compressedSize: 0, size: 0, name: directoryData, to: &output)
        entries.append(Entry(name: directoryData, data: Data(), compressed: Data(), method: 0,
                             crc: 0, offset: 0, isDirectory: true))

        let files = try fm.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.isRegularFileKey], options: [.skipsHiddenFiles])
            .filter { (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true }
            .sorted { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }
        for file in files {
            let data = try Data(contentsOf: file, options: .mappedIfSafe)
            let name = Data((directoryName + file.lastPathComponent).utf8)
            let crc = crc32(data)
            let (compressed, method): (Data, UInt16) = deflate(data)
            let offset = UInt32(output.count)
            appendHeader(signature: 0x04034b50, version: 20, flags: 0x0800, method: method,
                         crc: crc, compressedSize: UInt32(compressed.count), size: UInt32(data.count),
                         name: name, to: &output)
            output.append(contentsOf: compressed)
            entries.append(Entry(name: name, data: data, compressed: compressed, method: method,
                                 crc: crc, offset: offset, isDirectory: false))
        }

        let centralOffset = UInt32(output.count)
        for entry in entries {
            appendHeader(signature: 0x02014b50, version: 20, flags: 0x0800, method: entry.method,
                         crc: entry.crc, compressedSize: UInt32(entry.compressed.count), size: UInt32(entry.data.count),
                         name: entry.name, offset: entry.offset, externalAttributes: entry.isDirectory ? 0x10 : 0,
                         to: &output)
        }
        let centralSize = UInt32(output.count) - centralOffset
        appendUInt32(0x06054b50, to: &output)
        appendUInt16(0, to: &output); appendUInt16(0, to: &output)
        appendUInt16(UInt16(entries.count), to: &output); appendUInt16(UInt16(entries.count), to: &output)
        appendUInt32(centralSize, to: &output); appendUInt32(centralOffset, to: &output)
        appendUInt16(0, to: &output)
        try output.write(to: destination, options: .atomic)
    }

    private static func deflate(_ data: Data) -> (Data, UInt16) {
        guard !data.isEmpty else { return (data, 0) }
        var buffer = Data(count: data.count + max(64 * 1024, data.count / 100 + 64))
        let capacity = buffer.count
        let count = data.withUnsafeBytes { source in
            buffer.withUnsafeMutableBytes { target in
                compression_encode_buffer(target.bindMemory(to: UInt8.self).baseAddress!, capacity,
                                           source.bindMemory(to: UInt8.self).baseAddress!, data.count,
                                           nil, COMPRESSION_ZLIB)
            }
        }
        guard count > 0, count < data.count else { return (data, 0) }
        buffer.count = count
        return (buffer, 8)
    }

    private static func crc32(_ data: Data) -> UInt32 {
        var crc: UInt32 = 0xffffffff
        for byte in data {
            crc ^= UInt32(byte)
            for _ in 0..<8 { crc = (crc & 1) == 1 ? (crc >> 1) ^ 0xedb88320 : crc >> 1 }
        }
        return ~crc
    }
}
