import AppKit
import PDFKit

enum WordExporter {
    struct PrintFile {
        var url: URL
        var title: String
        var itinerary = false
        var copies = 1
    }
    private struct Picture { var filename: String; var width: Int; var height: Int; var title: String }

    static func export(claims: [Claim], attachmentRoot: URL, to destination: URL) throws {
        guard !claims.isEmpty else { throw ReimburError("请先创建报销记录。") }
        let files = claims.flatMap { claim in
            claim.covers.map { PrintFile(url: attachmentRoot.appendingPathComponent($0.storedName), title: "报销单 · " + $0.name) }
            + claim.expenses.flatMap { expense in
                expense.attachments.map { attachment in
                    let invoice = expense.invoices.contains { $0.id == attachment.id }
                    return PrintFile(url: attachmentRoot.appendingPathComponent(attachment.storedName),
                                     title: "\(expense.kind.displayName) · \(invoice ? "发票" : "行程单") · \(attachment.name)",
                                     itinerary: !invoice, copies: invoice && expense.kind == .train ? 2 : 1)
                }
            }
        }
        try export(files: files, to: destination)
    }

    static func export(files: [PrintFile], to destination: URL) throws {
        try withPackage(to: destination) { try render(files, into: $0) }
    }

    static func convertPDF(_ source: URL, editableText: Bool, to destination: URL) throws {
        let name = source.lastPathComponent
        guard source.pathExtension.lowercased() == "pdf",
              let pdf = PDFDocument(url: source), !pdf.isLocked, pdf.pageCount > 0 else {
            throw ReimburError("无法打开「\(name)」，请确认文件为可读取且无需密码的 PDF。")
        }

        try OfficePackage.write(to: destination) { package in
            let media = try prepareMedia(in: package)
            var pictures: [Picture] = []
            var body = ""
            for index in 0..<pdf.pageCount {
                let title = "\(name) · 第 \(index + 1) 页"
                try autoreleasepool {
                    guard let page = pdf.page(at: index) else { throw ReimburError("无法读取 \(title)。") }
                    let text = editableText ? page.string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" : ""
                    let isLast = index == pdf.pageCount - 1
                    var width = 11906, height = 16838, margin = 1440
                    let paragraphs: [String]
                    if text.isEmpty {
                        let box = page.bounds(for: .cropBox).isEmpty ? PDFDisplayBox.mediaBox : .cropBox
                        let size = page.bounds(for: box).size
                        guard size.width.isFinite, size.height.isFinite, size.width > 0, size.height > 0 else {
                            throw ReimburError("PDF 页面尺寸无效：\(title)")
                        }
                        let longest = max(size.width, size.height)
                        let renderScale = min(3.5, 2600 / longest)
                        let rendered = page.thumbnail(of: NSSize(width: max(1, size.width * renderScale),
                                                                 height: max(1, size.height * renderScale)), for: box)
                        let id = pictures.count + 1
                        let filename = "image\(id).jpg"
                        let picture = try rasterize(rendered, filename: filename, title: title, itinerary: false,
                                                    destination: media.appendingPathComponent(filename))
                        pictures.append(picture)
                        // Word supports page sizes up to 22 inches. Keep very small pages printable.
                        let pageScale = min(20, 31680 / longest)
                        let imageWidth = max(1, Int((size.width * pageScale).rounded()))
                        let imageHeight = max(1, Int((size.height * pageScale).rounded()))
                        width = max(1440, imageWidth)
                        height = max(1440, imageHeight)
                        margin = 0
                        paragraphs = [drawing(picture, id: id, relationship: "rIdImage\(id)",
                                              width: imageWidth * 635, height: imageHeight * 635,
                                              x: (width - imageWidth) * 635 / 2, y: (height - imageHeight) * 635 / 2)]
                    } else {
                        paragraphs = text.components(separatedBy: .newlines).map { line in
                            let runs = line.components(separatedBy: "\t")
                                .map { "<w:t xml:space=\"preserve\">\(xml($0))</w:t>" }
                                .joined(separator: "<w:tab/>")
                            return "<w:r><w:rPr><w:sz w:val=\"22\"/></w:rPr>\(runs)</w:r>"
                        }
                    }
                    let orientation = width > height ? #" w:orient="landscape""# : ""
                    let section = """
                    <w:sectPr><w:type w:val="nextPage"/><w:pgSz w:w="\(width)" w:h="\(height)"\(orientation)/><w:pgMar w:top="\(margin)" w:right="\(margin)" w:bottom="\(margin)" w:left="\(margin)" w:header="0" w:footer="0"/></w:sectPr>
                    """
                    let spacing = text.isEmpty ? #"<w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>"# : ""
                    for (paragraphIndex, paragraph) in paragraphs.enumerated() {
                        let sectionEnd = !isLast && paragraphIndex == paragraphs.count - 1 ? section : ""
                        body += "<w:p><w:pPr>\(spacing)\(sectionEnd)</w:pPr>\(paragraph)</w:p>"
                    }
                    if isLast { body += section }
                }
            }
            try writeDocument(pictures: pictures, body: body, to: package)
        }
    }

    static func append(files: [PrintFile], to original: URL, savingTo destination: URL) throws {
        let source = OfficePackage(url: original)
        let documentPath = "word/document.xml", relationsPath = "word/_rels/document.xml.rels", typesPath = "[Content_Types].xml"
        let document = try source.xml(documentPath)
        let types = try source.xml(typesPath)
        let relationships = try source.xml(relationsPath, optional: true) ?? XMLDocument(xmlString:
            #"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>"#)
        let relationURI = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        let invalid = ReimburError("无法向「\(original.lastPathComponent)」追加发票：请选择受支持的 Word（.docx）文档。")
        let root = document.rootElement()
        guard let root, root.localName == "document", root.uri == wordURI,
              let body = wordElements(root, "body").first,
              let contentTypes = types.rootElement(), contentTypes.localName == "Types",
              let relationList = relationships.rootElement(), relationList.localName == "Relationships" else { throw invalid }

        func add(_ name: String, to root: XMLElement, attributes: [(String, String)]) {
            let qualifiedName = root.prefix.flatMap { $0.isEmpty ? nil : "\($0):\(name)" } ?? name
            let node = XMLElement(name: qualifiedName)
            for (key, value) in attributes { node.addAttribute(XMLNode.attribute(withName: key, stringValue: value) as! XMLNode) }
            root.addChild(node)
        }
        func wordFragment(_ xml: String) throws -> [XMLElement] {
            let wrapper = try XMLElement(xmlString: "<fragment \(wordNamespaces)>\(xml)</fragment>")
            let elements = (wrapper.children ?? []).compactMap { $0 as? XMLElement }
            for element in elements {
                for namespace in wrapper.namespaces ?? [] { element.addNamespace(namespace.copy() as! XMLNode) }
                element.detach()
            }
            return elements
        }

        let token = UUID().uuidString.replacingOccurrences(of: "-", with: "")
        let idPrefix = "rIdReimbur" + token
        let partPrefix = "reimbur-" + token + "-"
        func relationship(_ id: String, _ kind: String, _ target: String) {
            add("Relationship", to: relationList, attributes: [("Id", id), ("Type", relationURI + "/" + kind), ("Target", target)])
        }
        func override(_ part: String, _ type: String) {
            add("Override", to: contentTypes, attributes: [("PartName", "/word/" + part), ("ContentType", type)])
        }

        try OfficePackage.write(to: destination, copying: original) { package in
            let media = package.appendingPathComponent("word/media")
            for path in ["word/_rels", "word/media"] {
                try FileManager.default.createDirectory(at: package.appendingPathComponent(path), withIntermediateDirectories: true)
            }
            let (pictures, placements) = try render(files, into: media, filenamePrefix: partPrefix)
            guard let firstPicture = placements.first else { throw ReimburError("请至少选择一份要追加的发票。") }
            let maxDrawingID = descendants(of: body, named: "docPr").compactMap { $0.attribute(forName: "id")?.stringValue.flatMap(Int.init) }.max() ?? 0
            guard maxDrawingID >= 0, maxDrawingID < Int(UInt32.max) - placements.count else { throw invalid }
            for (index, picture) in pictures.enumerated() {
                relationship(idPrefix + String(index + 1), "image", "media/" + picture.filename)
                override("media/" + picture.filename, "image/jpeg")
            }

            let lastSection = wordElements(body, "sectPr").last
            if let lastSection, let lastPage = openPrintPage(in: body, section: lastSection) {
                let firstID = maxDrawingID + 1
                let run = placedDrawing(pictures[firstPicture], slot: 1, id: firstID,
                                         relationship: idPrefix + String(firstPicture + 1))
                lastPage.addChild(try wordFragment(run)[0])
                let paragraphs = pageParagraphs(pictures: pictures, placements: placements.dropFirst(),
                                                relationshipPrefix: idPrefix, afterDrawingID: firstID,
                                                appendix: true, startsOnNewPage: true)
                for element in try wordFragment(paragraphs) { body.insertChild(element, at: lastSection.index) }
            } else {
                // A general Word document retains its own section and gets a fresh A4 print section.
                let hadContent = (body.children ?? []).contains { $0 is XMLElement && $0 !== lastSection }
                var appendixReferences = ""
                for (kind, tag) in [("header", "hdr"), ("footer", "ftr")] where !descendants(of: body, named: kind + "Reference").isEmpty {
                    let part = partPrefix + kind + ".xml"
                    let id = idPrefix + kind
                    relationship(id, kind, part)
                    override(part, "application/vnd.openxmlformats-officedocument.wordprocessingml.\(kind)+xml")
                    try "<w:\(tag) xmlns:w=\"\(wordURI)\"><w:p/></w:\(tag)>".write(to: package.appendingPathComponent("word/" + part), atomically: true, encoding: .utf8)
                    for variant in ["default", "even", "first"] {
                        appendixReferences += "<w:\(kind)Reference w:type=\"\(variant)\" r:id=\"\(id)\"/>"
                    }
                }
                lastSection?.detach()
                if hadContent {
                    let section = try lastSection ?? wordFragment("<w:sectPr/>")[0]
                    let last = body.children?.last(where: { $0 is XMLElement }) as? XMLElement
                    if let last, last.localName == "p", last.uri == wordURI,
                       !wordElements(last, "pPr").contains(where: { !wordElements($0, "sectPr").isEmpty }) {
                        let properties = try wordElements(last, "pPr").first ?? wordFragment("<w:pPr/>")[0]
                        if properties.parent == nil { last.insertChild(properties, at: 0) }
                        if let tracked = wordElements(properties, "pPrChange").first { properties.insertChild(section, at: tracked.index) }
                        else { properties.addChild(section) }
                    } else {
                        let carrier = try wordFragment(#"<w:p><w:pPr><w:keepNext w:val="0"/><w:pageBreakBefore w:val="0"/><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/></w:rPr></w:pPr></w:p>"#)[0]
                        (carrier.children?.first as? XMLElement)?.addChild(section)
                        body.addChild(carrier)
                    }
                }
                let paragraphs = pageParagraphs(pictures: pictures, placements: placements[...], relationshipPrefix: idPrefix,
                                                afterDrawingID: maxDrawingID, appendix: true)
                let settings = "<w:sectPr>\(appendixReferences)<w:type w:val=\"nextPage\"/>\(printPageSettings)</w:sectPr>"
                for element in try wordFragment(paragraphs + settings) { body.addChild(element) }
            }

            for (name, xml) in [(documentPath, document), (relationsPath, relationships), (typesPath, types)] {
                try xml.xmlData.write(to: package.appendingPathComponent(name), options: .atomic)
            }
        }
    }

    private static func render(_ files: [PrintFile], into media: URL, filenamePrefix: String = "image") throws -> ([Picture], [Int]) {
        var pictures: [Picture] = []
        var placements: [Int] = []
        for file in files {
            func add(_ image: NSImage, title: String) throws {
                let filename = "\(filenamePrefix)\(pictures.count + 1).jpg"
                pictures.append(try rasterize(image, filename: filename, title: title, itinerary: file.itinerary,
                                              destination: media.appendingPathComponent(filename)))
                placements.append(contentsOf: Array(repeating: pictures.count - 1, count: file.copies))
            }
            if file.url.pathExtension.lowercased() == "pdf" {
                guard let pdf = PDFDocument(url: file.url), !pdf.isLocked, pdf.pageCount > 0 else {
                    throw ReimburError("PDF 文件丢失、损坏或已加密：\(file.title)")
                }
                for index in 0..<pdf.pageCount {
                    try autoreleasepool {
                        guard let page = pdf.page(at: index) else { throw ReimburError("无法读取 \(file.title) 第 \(index + 1) 页。") }
                        let crop = page.bounds(for: .cropBox)
                        let box: PDFDisplayBox = crop.width > 0 && crop.height > 0 ? .cropBox : .mediaBox
                        let bounds = page.bounds(for: box)
                        guard bounds.width > 0, bounds.height > 0 else { throw ReimburError("PDF 页面尺寸无效：\(file.title)") }
                        let scale = min(3.5, 2600 / max(bounds.width, bounds.height))
                        try add(page.thumbnail(of: NSSize(width: bounds.width * scale, height: bounds.height * scale), for: box),
                                title: "\(file.title) · 第 \(index + 1)/\(pdf.pageCount) 页")
                    }
                }
            } else {
                try autoreleasepool {
                    guard let image = NSImage(contentsOf: file.url), image.isValid else {
                        throw ReimburError("图片丢失或损坏：\(file.title)")
                    }
                    try add(image, title: file.title)
                }
            }
        }
        return (pictures, placements)
    }

    static func merge(_ sources: [URL], to destination: URL) throws {
        try withPackage(to: destination) { media in
            var pictures: [Picture] = []
            var placements: [Int] = []
            for source in sources {
                let archive = OfficePackage(url: source)
                let document = try archive.xml("word/document.xml")
                let relations = try archive.xml("word/_rels/document.xml.rels")
                let unsupported = ReimburError("「\(source.lastPathComponent)」不是 Reimbur 导出的图片打印文档。")
                let nodes = try document.nodes(forXPath: "/*[local-name()='document']/*[local-name()='body']/*")
                guard !nodes.isEmpty,
                      nodes.allSatisfy({ $0.localName == "p" || $0.localName == "sectPr" }),
                      try document.nodes(forXPath: "//*[local-name()='t' or local-name()='object' or local-name()='altChunk' or local-name()='pict']").isEmpty else { throw unsupported }
                var targets: [String: String] = [:]
                for case let relation as XMLElement in relations.rootElement()?.children ?? [] {
                    guard relation.attribute(forName: "Type")?.stringValue?.hasSuffix("/image") == true,
                          relation.attribute(forName: "TargetMode") == nil,
                          let id = relation.attribute(forName: "Id")?.stringValue,
                          let path = relation.attribute(forName: "Target")?.stringValue,
                          path.range(of: #"^media/[a-zA-Z0-9_.-]+\.(?:jpg|jpeg|png)$"#, options: [.regularExpression, .caseInsensitive]) != nil else { continue }
                    targets[id] = path
                }
                let placementStart = placements.count
                var indices: [String: Int] = [:]
                for paragraph in nodes where paragraph.localName == "p" {
                    let drawings = descendants(of: paragraph, named: "drawing")
                    guard !drawings.isEmpty, drawings.count <= 2 else { throw unsupported }
                    for drawing in drawings {
                        let embeds = descendants(of: drawing, named: "blip").flatMap { $0.attributes ?? [] }.filter { $0.localName == "embed" }
                        guard embeds.count == 1, let id = embeds.first?.stringValue, let target = targets[id] else { throw unsupported }
                        if let index = indices[id] { placements.append(index); continue }
                        let bytes = try archive.read("word/" + target)
                        let picture: Picture = try autoreleasepool {
                            guard let bitmap = NSBitmapImageRep(data: bytes), bitmap.pixelsWide > 0, bitmap.pixelsHigh > 0 else { throw unsupported }
                            let filename = "image\(pictures.count + 1)." + (target.lowercased().hasSuffix(".png") ? "png" : "jpg")
                            try bytes.write(to: media.appendingPathComponent(filename))
                            let title = descendants(of: drawing, named: "docPr").first?.attribute(forName: "descr")?.stringValue ?? source.lastPathComponent
                            return Picture(filename: filename, width: bitmap.pixelsWide, height: bitmap.pixelsHigh, title: title)
                        }
                        indices[id] = pictures.count
                        placements.append(pictures.count)
                        pictures.append(picture)
                    }
                }
                guard placements.count > placementStart else { throw unsupported }
            }
            return (pictures, placements)
        }
    }

    private static func descendants(of node: XMLNode, named name: String) -> [XMLElement] {
        (node.children ?? []).flatMap { child -> [XMLElement] in
            let nested = descendants(of: child, named: name)
            if let element = child as? XMLElement, element.localName == name { return [element] + nested }
            return nested
        }
    }

    private static func wordElements(_ node: XMLElement, _ name: String) -> [XMLElement] {
        (node.children ?? []).compactMap { $0 as? XMLElement }.filter { $0.localName == name && $0.uri == wordURI }
    }

    private static func openPrintPage(in body: XMLElement, section: XMLElement) -> XMLElement? {
        func attributesMatch(_ element: XMLElement?, _ values: [String: Int]) -> Bool {
            guard let element, element.attributes?.count == values.count else { return false }
            return values.allSatisfy { key, value in
                element.attribute(forLocalName: key, uri: wordURI)?.stringValue == String(value)
            }
        }
        let children = (body.children ?? []).compactMap { $0 as? XMLElement }
        guard children.last === section, children.count >= 2,
              (section.children ?? []).compactMap({ ($0 as? XMLElement)?.localName })
                .allSatisfy({ ["headerReference", "footerReference", "type", "pgSz", "pgMar"].contains($0) }),
              attributesMatch(wordElements(section, "pgSz").first, ["w": pageWidth, "h": pageHeight]),
              attributesMatch(wordElements(section, "pgMar").first,
                              ["top": margin, "right": margin, "bottom": margin, "left": margin, "header": 0, "footer": 0])
        else { return nil }

        let paragraph = children[children.count - 2]
        let parts = (paragraph.children ?? []).compactMap { $0 as? XMLElement }
        guard paragraph.localName == "p", paragraph.uri == wordURI,
              parts.count == 2, let properties = wordElements(paragraph, "pPr").first,
              let run = wordElements(paragraph, "r").first,
              let spacing = wordElements(properties, "spacing").first,
              spacing.attribute(forLocalName: "lineRule", uri: wordURI)?.stringValue == "exact",
              spacing.attribute(forLocalName: "line", uri: wordURI)?.stringValue == "20",
              wordElements(properties, "sectPr").isEmpty,
              (run.children ?? []).compactMap({ ($0 as? XMLElement)?.localName }) == ["rPr", "drawing"],
              let image = wordElements(run, "drawing").first,
              let anchor = (image.children ?? []).compactMap({ $0 as? XMLElement }).first, anchor.localName == "anchor",
              let name = descendants(of: anchor, named: "docPr").first?.attribute(forName: "name")?.stringValue,
              name.hasPrefix("附件"),
              let position = descendants(of: anchor, named: "positionV").first,
              position.attribute(forName: "relativeFrom")?.stringValue == "page",
              let y = descendants(of: position, named: "posOffset").first?.stringValue.flatMap(Int.init),
              let height = descendants(of: anchor, named: "extent").first?.attribute(forName: "cy")?.stringValue.flatMap(Int.init),
              y >= margin * 635, height > 0, y < (margin + slotHeight) * 635, height <= (margin + slotHeight) * 635 - y
        else { return nil }

        if children.count == 2 { return paragraph }
        if let newPage = wordElements(properties, "pageBreakBefore").first,
           [nil, "1", "true", "on"].contains(newPage.attribute(forLocalName: "val", uri: wordURI)?.stringValue) {
            return paragraph
        }
        // The first invoice page of an older appendix starts at a section break.
        let preceding = children[children.count - 3]
        if let precedingProperties = wordElements(preceding, "pPr").first,
           !wordElements(precedingProperties, "sectPr").isEmpty,
           wordElements(section, "type").first?.attribute(forLocalName: "val", uri: wordURI)?.stringValue == "nextPage" {
            return paragraph
        }
        return nil
    }

    private static func withPackage(to destination: URL, build: (URL) throws -> ([Picture], [Int])) throws {
        try OfficePackage.write(to: destination) { package in
            let media = try prepareMedia(in: package)
            let (pictures, placements) = try build(media)
            guard !placements.isEmpty else { throw ReimburError("没有可导出的附件。") }
            let body = pageParagraphs(pictures: pictures, placements: placements[...]) + "<w:sectPr>\(printPageSettings)</w:sectPr>"
            try writeDocument(pictures: pictures, body: body, to: package)
        }
    }

    private static func prepareMedia(in package: URL) throws -> URL {
        for path in ["_rels", "word/_rels", "word/media"] {
            try FileManager.default.createDirectory(at: package.appendingPathComponent(path), withIntermediateDirectories: true)
        }
        return package.appendingPathComponent("word/media")
    }

    private static let pageWidth = 11906, pageHeight = 16838, margin = 284
    private static let slotHeight = (pageHeight - margin * 2) / 2

    private static func pageParagraphs(pictures: [Picture], placements: ArraySlice<Int>, relationshipPrefix: String = "rIdImage",
                                       afterDrawingID: Int = 0, appendix: Bool = false, startsOnNewPage: Bool = false) -> String {
        // Fixed page-relative positions give every attachment the same half-page slot, regardless
        // of aspect ratio. A one-point paragraph owns each page; no captions or layout tables print.
        var body = ""
        var drawingID = afterDrawingID
        for start in stride(from: placements.startIndex, to: placements.endIndex, by: 2) {
            let page = placements[start..<min(start + 2, placements.endIndex)]
            let newPage = startsOnNewPage || start > placements.startIndex
            body += "<w:p><w:pPr>\(appendix ? #"<w:keepNext w:val="0"/><w:keepLines w:val="0"/>"# : "")\(newPage ? "<w:pageBreakBefore/>" : appendix ? #"<w:pageBreakBefore w:val="0"/>"# : "")<w:spacing w:before=\"0\" w:after=\"0\" w:line=\"20\" w:lineRule=\"exact\"/></w:pPr>"
            for (slot, pictureIndex) in page.enumerated() {
                drawingID += 1
                body += placedDrawing(pictures[pictureIndex], slot: slot, id: drawingID,
                                      relationship: relationshipPrefix + String(pictureIndex + 1))
            }
            body += "</w:p>"
        }
        return body
    }

    private static func placedDrawing(_ picture: Picture, slot: Int, id: Int, relationship: String) -> String {
        let scale = min(Double((pageWidth - margin * 2) * 635) / Double(picture.width),
                        Double((slotHeight - 160) * 635) / Double(picture.height))
        let cx = Int(Double(picture.width) * scale), cy = Int(Double(picture.height) * scale)
        let x = (pageWidth * 635 - cx) / 2
        let y = (margin + slot * slotHeight) * 635 + (slotHeight * 635 - cy) / 2
        return drawing(picture, id: id, relationship: relationship, width: cx, height: cy, x: x, y: y)
    }

    private static func drawing(_ picture: Picture, id: Int, relationship: String, width: Int, height: Int, x: Int, y: Int) -> String {
        """
        <w:r><w:rPr><w:sz w:val="2"/></w:rPr><w:drawing>
        <wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="0" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">
        <wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>\(x)</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>\(y)</wp:posOffset></wp:positionV>
        <wp:extent cx="\(width)" cy="\(height)"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/>
        <wp:docPr id="\(id)" name="附件\(id)" descr="\(xml(picture.title))"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>
        <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>
        <pic:nvPicPr><pic:cNvPr id="\(id)" name="\(picture.filename)"/><pic:cNvPicPr><a:picLocks noChangeAspect="1"/></pic:cNvPicPr></pic:nvPicPr>
        <pic:blipFill><a:blip r:embed="\(relationship)"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
        <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="\(width)" cy="\(height)"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
        </pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>
        """
    }

    private static let wordURI = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    private static let printPageSettings = #"<w:pgSz w:w="\#(pageWidth)" w:h="\#(pageHeight)"/><w:pgMar w:top="\#(margin)" w:right="\#(margin)" w:bottom="\#(margin)" w:left="\#(margin)" w:header="0" w:footer="0"/>"#
    private static let wordNamespaces = #"xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture""#

    private static func writeDocument(pictures: [Picture], body: String, to package: URL) throws {
        let document = """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <w:document \(wordNamespaces)><w:body>\(body)</w:body></w:document>
        """
        let styles = """
        <?xml version="1.0" encoding="UTF-8"?>
        <w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="2"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr></w:pPrDefault></w:docDefaults>
        <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
        </w:styles>
        """
        let relationships = """
        <?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>\(pictures.enumerated().map { i, p in "<Relationship Id=\"rIdImage\(i + 1)\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/image\" Target=\"media/\(p.filename)\"/>" }.joined())</Relationships>
        """
        let types = """
        <?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>
        """
        for (path, text) in ["word/document.xml": document, "word/styles.xml": styles, "word/_rels/document.xml.rels": relationships, "[Content_Types].xml": types,
                             "_rels/.rels": "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships>"] {
            try text.write(to: package.appendingPathComponent(path), atomically: true, encoding: .utf8)
        }
    }

    private static func rasterize(_ image: NSImage, filename: String, title: String, itinerary: Bool, destination: URL) throws -> Picture {
        var rect = CGRect(origin: .zero, size: image.size)
        guard let source = image.cgImage(forProposedRect: &rect, context: nil, hints: nil) else { throw ReimburError("无法转换图片：\(title)") }
        let scale = min(1, 2600 / Double(max(source.width, source.height)))
        let width = max(1, Int(Double(source.width) * scale)), height = max(1, Int(Double(source.height) * scale))
        guard let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { throw ReimburError("图片转换内存不足。") }
        context.setFillColor(CGColor.white)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.interpolationQuality = .high
        context.draw(source, in: CGRect(x: 0, y: 0, width: width, height: height))
        guard let rendered = context.makeImage() else { throw ReimburError("无法转换打印图片。") }
        let printable = itinerary ? formattingItinerary(rendered) : rendered
        guard let data = NSBitmapImageRep(cgImage: printable).representation(using: .jpeg, properties: [.compressionFactor: 0.92]) else { throw ReimburError("无法编码打印图片。") }
        try data.write(to: destination)
        return Picture(filename: filename, width: printable.width, height: printable.height, title: title)
    }

    /// Itineraries are printed on the same A4 landscape canvas as a normal electronic invoice.
    /// Keep the useful top section, discard the lower portion, and scale it up to fill that canvas.
    private static func formattingItinerary(_ image: CGImage) -> CGImage {
        let targetWidth = 2400
        let targetHeight = 1697
        let targetRatio = Double(targetWidth) / Double(targetHeight)
        let sourceWidth = image.width, sourceHeight = image.height
        var cropWidth = sourceWidth
        var cropHeight = min(sourceHeight, max(1, Int((Double(sourceWidth) / targetRatio).rounded())))
        var cropX = 0, cropY = 0

        if Double(sourceWidth) / Double(sourceHeight) > targetRatio {
            cropWidth = min(sourceWidth, max(1, Int((Double(sourceHeight) * targetRatio).rounded())))
            cropHeight = sourceHeight
            cropX = (sourceWidth - cropWidth) / 2
        } else if let firstInk = firstInkRow(image) {
            let margin = max(8, sourceHeight / 100)
            cropY = min(max(0, firstInk - margin), max(0, sourceHeight - cropHeight))
        }

        guard let cropped = image.cropping(to: CGRect(x: cropX, y: cropY, width: cropWidth, height: cropHeight)),
              let context = CGContext(data: nil, width: targetWidth, height: targetHeight, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else {
            return image
        }
        context.setFillColor(CGColor.white)
        context.fill(CGRect(x: 0, y: 0, width: targetWidth, height: targetHeight))
        context.interpolationQuality = .high
        context.draw(cropped, in: CGRect(x: 0, y: 0, width: targetWidth, height: targetHeight))
        return context.makeImage() ?? image
    }

    /// Scan the white-composited raster so the crop starts just above the first visible header,
    /// including scanned receipts, logos and stamps. CGImage rows start at the visible top.
    private static func firstInkRow(_ image: CGImage) -> Int? {
        let width = image.width, height = image.height, rowBytes = image.width * 4
        var pixels = [UInt8](repeating: 255, count: rowBytes * height)
        return pixels.withUnsafeMutableBytes { buffer in
            guard let context = CGContext(data: buffer.baseAddress, width: width, height: height,
                                          bitsPerComponent: 8, bytesPerRow: rowBytes, space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue) else { return nil }
            context.setFillColor(CGColor.white)
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
            context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
            let bytes = buffer.bindMemory(to: UInt8.self)
            for row in 0..<height {
                for column in stride(from: 0, to: width, by: 2) {
                    let offset = row * rowBytes + column * 4
                    if min(bytes[offset], bytes[offset + 1], bytes[offset + 2]) < 245 { return row }
                }
            }
            return nil
        }
    }

    private static func xml(_ text: String) -> String {
        let clean = String(text.unicodeScalars.filter {
            $0.value == 9 || $0.value == 10 || $0.value == 13 || (32...0xFFFD).contains($0.value) || $0.value >= 0x10000
        })
        return clean.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
            .replacingOccurrences(of: "'", with: "&apos;")
    }
}
