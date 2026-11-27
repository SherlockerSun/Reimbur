import SwiftUI
import AppKit

@MainActor
final class UtilityToolsSession: ObservableObject {
    @Published private(set) var tool: UtilityTool?
    @Published private(set) var files: [URL] = []
    @Published private(set) var printDocument: URL?
    @Published private(set) var running = false
    @Published private(set) var result: UtilityJob.Result?
    @Published private(set) var error: String?
    @Published var claimant = ""
    @Published var purpose = ""
    @Published var fallbackDate = Date()
    @Published var editablePDFText = false

    var canRun: Bool {
        guard let tool, !running, files.count >= tool.minimumFiles else { return false }
        if tool == .supplementWord { return printDocument != nil }
        return tool != .renameInvoices || !claimant.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    func select(_ next: UtilityTool) {
        guard !running, tool != next else { return }
        tool = next
        files = []
        printDocument = nil
        result = nil
        error = nil
        claimant = AppPreferences.travelerNames(in: .standard).first ?? ""
        purpose = ""
        fallbackDate = Date()
        editablePDFText = false
    }

    func close() {
        guard !running else { return }
        tool = nil
    }

    func choosePrintDocument() {
        guard tool == .supplementWord, !running else { return }
        let panel = NSOpenPanel()
        panel.title = "选择原 Word 文档"
        panel.prompt = "选择 Word 文档"
        panel.allowedContentTypes = [UtilityTool.word]
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        guard panel.runModal() == .OK, let url = panel.url else { return }
        printDocument = url
        resetFeedback()
    }

    func addFiles() {
        guard let tool, !running else { return }
        let panel = NSOpenPanel()
        panel.title = tool.title
        panel.prompt = tool == .supplementWord ? "导入发票" : "选择文件"
        panel.allowedContentTypes = tool.inputTypes
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        guard panel.runModal() == .OK else { return }
        addFiles(panel.urls)
    }

    func addFiles(_ urls: [URL]) {
        guard !running else { return }
        var seen = Set(files.map(\.standardizedFileURL))
        files.append(contentsOf: urls.filter { seen.insert($0.standardizedFileURL).inserted })
        resetFeedback()
    }

    func move(_ file: URL, to target: Int) {
        guard !running, let index = files.firstIndex(of: file), files.indices.contains(target), index != target else { return }
        files.remove(at: index)
        files.insert(file, at: target)
        resetFeedback()
    }

    func remove(_ file: URL) {
        guard !running else { return }
        files.removeAll { $0 == file }
        resetFeedback()
    }

    func resetFeedback() {
        error = nil
        result = nil
    }

    func start() {
        guard canRun, let tool, let destination = chooseDestination(for: tool) else { return }
        let job = UtilityJob(tool: tool, sources: files, destination: destination,
                             printDocument: printDocument,
                             claimant: claimant.trimmingCharacters(in: .whitespacesAndNewlines),
                             purpose: purpose.trimmingCharacters(in: .whitespacesAndNewlines),
                             fallbackDate: DayKey.string(fallbackDate),
                             editablePDFText: editablePDFText)
        resetFeedback()
        running = true
        Task {
            defer { running = false }
            do { result = try await Task.detached(priority: .userInitiated) { try job.run() }.value }
            catch { self.error = error.localizedDescription }
        }
    }

    private func chooseDestination(for tool: UtilityTool) -> URL? {
        if let type = tool.outputType {
            let panel = NSSavePanel()
            panel.title = tool.title
            panel.allowedContentTypes = [type]
            let filename = printDocument.map { AttachmentNaming.safeStem($0.deletingPathExtension().lastPathComponent) + "-追加" } ?? tool.title
            panel.nameFieldStringValue = filename + "." + (type == UtilityTool.word ? "docx" : "xlsx")
            return panel.runModal() == .OK ? panel.url : nil
        }
        let panel = NSOpenPanel()
        panel.title = "选择输出文件夹"
        panel.prompt = "选择文件夹"
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = true
        return panel.runModal() == .OK ? panel.url : nil
    }
}

struct UtilityToolsView: View {
    @ObservedObject var session: UtilityToolsSession

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("常用工具").font(.system(size: 29, weight: .semibold))
                    Text("批量整理发票和报销文档，无需新建报销记录。")
                        .font(.system(size: 12)).foregroundStyle(Palette.muted)
                }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 295), spacing: 12)], spacing: 12) {
                    ForEach(UtilityTool.allCases) { tool in toolButton(tool) }
                }
            }
            .frame(maxWidth: 940).frame(maxWidth: .infinity, alignment: .leading)
            .padding(32).padding(.top, 32)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .sheet(item: Binding(get: { session.tool }, set: { if $0 == nil { session.close() } })) { tool in
            UtilityToolDialog(tool: tool, session: session)
        }
    }

    private func toolButton(_ tool: UtilityTool) -> some View {
        let selected = session.tool == tool
        return Button { session.select(tool) } label: {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: tool.icon)
                    .font(.system(size: 16, weight: .medium)).foregroundStyle(Palette.accent)
                    .frame(width: 32, height: 32)
                    .background(Palette.accent.opacity(0.10), in: RoundedRectangle(cornerRadius: 7))
                VStack(alignment: .leading, spacing: 5) {
                    Text(tool.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Palette.ink)
                    Text(tool.subtitle).font(.system(size: 11)).foregroundStyle(Palette.muted)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            .padding(14).frame(maxWidth: .infinity, minHeight: 78, alignment: .topLeading)
            .background(selected ? Palette.accent.opacity(0.08) : .white, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(selected ? Palette.accent.opacity(0.55) : Palette.ink.opacity(0.07)))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(session.running)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

private struct UtilityToolDialog: View {
    let tool: UtilityTool
    @ObservedObject var session: UtilityToolsSession

    var body: some View {
        FileBatchDialog(title: tool.title, subtitle: tool.subtitle, running: session.running,
                        status: session.running ? "正在处理 \(session.files.count) 个文件…" : "已选择 \(session.files.count) 个文件",
                        closeTitle: session.result == nil ? "关闭" : "完成", close: session.close) {
            toolInputs(tool)
        } action: {
            Button(tool.outputType == nil ? "选择输出文件夹并处理" : "另存为…") { session.start() }
                .buttonStyle(.borderedProminent).disabled(!session.canRun)
        }
    }

    private func toolInputs(_ tool: UtilityTool) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            if tool == .supplementWord {
                HStack {
                    SectionLabel(title: "原 Word 文档", subtitle: "原文档保留，追加后的文档会另存。")
                    Spacer()
                    Button { session.choosePrintDocument() } label: {
                        Label(session.printDocument == nil ? "选择 Word 文档" : "更换 Word 文档", systemImage: "doc")
                    }
                    .buttonStyle(ExportButtonStyle(color: Palette.accent)).disabled(session.running)
                }
                if let document = session.printDocument {
                    Label(document.lastPathComponent, systemImage: "doc.text")
                        .font(.system(size: 12)).lineLimit(1).truncationMode(.middle).help(document.path)
                }
                Divider()
            }
            HStack {
                SectionLabel(title: tool == .supplementWord ? "待追加发票" : "文件列表",
                             subtitle: tool.minimumFiles > 1 ? "至少选择两个文件，输出顺序与下方列表一致。" : "一次可选择多个文件。")
                Spacer()
                Button { session.addFiles() } label: { Label(tool == .supplementWord ? "导入发票" : "选择文件", systemImage: "folder") }
                    .buttonStyle(ExportButtonStyle(color: Palette.accent))
                    .disabled(session.running)
            }
            if tool == .pdfToWord {
                VStack(alignment: .leading, spacing: 5) {
                    Picker("转换方式", selection: $session.editablePDFText) {
                        Text("保留版式").tag(false)
                        Text("提取文字").tag(true)
                    }.pickerStyle(.segmented)
                    Text(session.editablePDFText
                         ? "以可编辑段落输出 PDF 自带的文字，表格和排版会变化。扫描页保留为图片。"
                         : "按原页顺序将页面插入 Word，保留页面外观，文字以图片呈现。")
                        .font(.system(size: 12)).foregroundStyle(Palette.muted)
                }
                .disabled(session.running)
                .onChange(of: session.editablePDFText) { _, _ in session.resetFeedback() }
            }
            if tool == .renameInvoices || tool == .generateLedger {
                HStack(alignment: .top, spacing: 16) {
                    LabeledField(title: tool == .renameInvoices ? "报销人姓名（必填）" : "报销人姓名（选填）") {
                        TextField("输入报销人姓名", text: $session.claimant)
                    }.frame(maxWidth: 250)
                    if tool == .generateLedger {
                        LabeledField(title: "用途（选填）") { TextField("输入用途", text: $session.purpose) }
                        LabeledField(title: "日期未识别时使用") {
                            DatePicker("日期未识别时使用", selection: $session.fallbackDate, displayedComponents: .date)
                                .labelsHidden()
                        }
                    }
                }
                .disabled(session.running)
                .onChange(of: session.claimant) { _, _ in session.resetFeedback() }
                .onChange(of: session.purpose) { _, _ in session.resetFeedback() }
                .onChange(of: session.fallbackDate) { _, _ in session.resetFeedback() }
            }
            if session.files.isEmpty {
                Text("尚未选择文件").font(.system(size: 12)).foregroundStyle(Palette.muted)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 8))
            } else {
                UtilityAttachmentList(files: session.files, move: session.move, remove: session.remove)
                    .disabled(session.running)
            }
            if let result = session.result {
                HStack {
                    Label(result.detail.isEmpty ? "已生成 \(result.files.count) 个文件。" : result.detail, systemImage: "checkmark.circle")
                        .font(.system(size: 12)).foregroundStyle(ClaimStatus.archived.color)
                    Spacer()
                    Button("在 Finder 中显示") { NSWorkspace.shared.activateFileViewerSelecting(result.files) }
                }
            }
            if let error = session.error {
                Label(error, systemImage: "exclamationmark.circle")
                    .font(.system(size: 12)).foregroundStyle(.red).textSelection(.enabled)
            }
        }
    }

}

struct FileBatchDialog<Inputs: View, Action: View>: View {
    let title: String
    let subtitle: String
    let running: Bool
    let status: String
    let closeTitle: String
    let close: () -> Void
    @ViewBuilder var inputs: () -> Inputs
    @ViewBuilder var action: () -> Action

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 5) {
                Text(title).font(.system(size: 20, weight: .semibold))
                Text(subtitle).font(.system(size: 12)).foregroundStyle(Palette.muted)
            }.padding(20)
            Divider()
            ScrollView { inputs().padding(20) }.frame(height: 350)
            Divider()
            HStack {
                if running { ProgressView().controlSize(.small) }
                Text(status).font(.system(size: 12)).foregroundStyle(Palette.muted)
                Spacer()
                Button(closeTitle, action: close).disabled(running)
                action()
            }.padding(16)
        }
        .frame(width: 650)
        .interactiveDismissDisabled(running)
        .onExitCommand { if !running { close() } }
    }
}
