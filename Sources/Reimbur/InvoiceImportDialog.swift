import AppKit
import SwiftUI

struct InvoiceImportDialog: View {
    @EnvironmentObject private var store: ClaimStore
    @Environment(\.dismiss) private var dismiss
    @State private var claim: Claim
    @State private var claimant: String
    @State private var files: [URL] = []
    @State private var running = false
    @State private var result: String?
    @State private var error: String?
    private let selectFiles: () -> [URL]
    private let didImport: (Claim) -> Void

    init(claim: Claim, selectFiles: @escaping () -> [URL] = Self.openFilePicker, didImport: @escaping (Claim) -> Void) {
        _claim = State(initialValue: claim)
        _claimant = State(initialValue: claim.travelerNames?.first ?? "")
        self.selectFiles = selectFiles
        self.didImport = didImport
    }

    private var name: String { claimant.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        FileBatchDialog(title: "导入发票", subtitle: "本次导入的发票将归入所选报销人。",
                        running: running, status: running ? "正在识别并整理发票…" : "已选择 \(files.count) 个文件",
                        closeTitle: result == nil ? "取消" : "完成", close: { dismiss() }) {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    SectionLabel(title: "文件列表", subtitle: "一次可选择多个文件。")
                    Spacer()
                    Button(action: chooseFiles) { Label("选择文件", systemImage: "folder") }
                        .buttonStyle(ExportButtonStyle(color: Palette.accent))
                }
                LabeledField(title: "报销人姓名（必填）") {
                    ClaimantComboBox(text: $claimant, names: claim.travelerNames ?? [])
                        .frame(width: 250, height: 26)
                }
                if files.isEmpty {
                    Text("尚未选择文件").font(.system(size: 12)).foregroundStyle(Palette.muted)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 8))
                } else {
                    UtilityAttachmentList(files: files, move: moveFile) { file in
                        files.removeAll { $0 == file }
                    }
                }
                if let result {
                    Label(result, systemImage: "checkmark.circle")
                        .font(.system(size: 12)).foregroundStyle(ClaimStatus.archived.color)
                }
                if let error {
                    Label(error, systemImage: "exclamationmark.circle")
                        .font(.system(size: 12)).foregroundStyle(.red).textSelection(.enabled)
                }
            }
            .disabled(running)
            .onChange(of: files) { _, selected in
                error = nil
                if !selected.isEmpty { result = nil }
            }
            .onChange(of: claimant) { _, _ in error = nil }
        } action: {
            Button("确认导入", action: importFiles)
                .buttonStyle(.borderedProminent)
                .disabled(running || files.isEmpty || name.isEmpty)
        }
    }

    private func chooseFiles() {
        var seen = Set(files.map(\.standardizedFileURL))
        files.append(contentsOf: selectFiles().filter { seen.insert($0.standardizedFileURL).inserted })
    }

    static func openFilePicker() -> [URL] {
        let panel = NSOpenPanel()
        panel.title = "导入发票"
        panel.prompt = "选择文件"
        panel.allowedContentTypes = InvoiceFileTypes.invoices
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        return panel.runModal() == .OK ? panel.urls : []
    }

    private func moveFile(_ file: URL, to target: Int) {
        guard let index = files.firstIndex(of: file), files.indices.contains(target), index != target else { return }
        files.remove(at: index)
        files.insert(file, at: target)
    }

    private func importFiles() {
        let selectedName = name
        guard !running, !files.isEmpty, !selectedName.isEmpty else { return }
        running = true
        error = nil
        result = nil
        Task { @MainActor in
            await Task.yield()
            defer { running = false }
            do {
                guard let current = store.claims.first(where: { $0.id == claim.id }) else {
                    throw ReimburError("报销记录已不存在。")
                }
                let existingIDs = Set(current.attachments.map(\.id))
                let updated = try store.importAllInvoices(files, into: current, claimant: selectedName)
                claim = updated
                files = []
                result = "成功导入 \(updated.attachments.filter { !existingIDs.contains($0.id) }.count) 个文件"
                didImport(updated)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

private struct ClaimantComboBox: NSViewRepresentable {
    @Binding var text: String
    let names: [String]
    @Environment(\.isEnabled) private var isEnabled

    func makeCoordinator() -> Coordinator { Coordinator(text: $text) }

    func makeNSView(context: Context) -> NSComboBox {
        let field = NSComboBox()
        field.isEditable = true
        field.completes = false
        field.font = .systemFont(ofSize: NSFont.systemFontSize)
        field.placeholderString = "输入或选择报销人"
        field.setAccessibilityLabel("报销人姓名")
        field.delegate = context.coordinator
        return field
    }

    func updateNSView(_ field: NSComboBox, context: Context) {
        context.coordinator.text = $text
        field.isEnabled = isEnabled
        if field.objectValues as? [String] != names {
            field.removeAllItems()
            field.addItems(withObjectValues: names)
        }
        if field.currentEditor() == nil, field.stringValue != text { field.stringValue = text }
    }

    final class Coordinator: NSObject, NSComboBoxDelegate {
        var text: Binding<String>

        init(text: Binding<String>) { self.text = text }

        func comboBoxSelectionDidChange(_ notification: Notification) {
            guard let field = notification.object as? NSComboBox,
                  let name = field.objectValueOfSelectedItem as? String else { return }
            text.wrappedValue = name
        }

        func controlTextDidChange(_ notification: Notification) {
            guard let field = notification.object as? NSComboBox else { return }
            text.wrappedValue = field.currentEditor()?.string ?? field.stringValue
        }
    }
}
