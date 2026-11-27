import SwiftUI
import AppKit

#if !REIMBUR_VERIFY
@main struct ReimburApp: App {
    @StateObject private var store = ClaimStore(root: ProcessInfo.processInfo.environment["REIMBUR_DATA_DIR"].map { URL(fileURLWithPath: $0) })
    var body: some Scene {
        WindowGroup("Reimbur") {
            WorkspaceView().environmentObject(store)
                .frame(minWidth: 1180, minHeight: 760)
                .preferredColorScheme(.light)
                .tint(Palette.accent)
        }
        .defaultSize(width: 1440, height: 940)
        .windowStyle(.hiddenTitleBar)
        .commands {
            CommandGroup(replacing: .newItem) {
                ForEach(ClaimKind.allCases) { kind in
                    Button("新建\(kind.displayName)报销") { _ = store.create(kind, defaults: ExpenseDefaults.saved()) }.disabled(!store.ready)
                }
            }
            CommandGroup(replacing: .appSettings) {
                Button("设置…") { store.showSettings = true }.keyboardShortcut(",", modifiers: .command)
            }
        }
    }
}
#endif

struct WorkspaceView: View {
    @EnvironmentObject private var store: ClaimStore
    @AppStorage("recordsCollapsed") private var recordsCollapsed = false
    @AppStorage("menuCollapsed") private var menuCollapsed = false
    @AppStorage("startupPage") private var startupPage = "home"
    @AppStorage("sidebarCaption") private var sidebarCaption = AppPreferences.defaultCaption
    @StateObject private var utilitySession = UtilityToolsSession()
    @State private var didAppear = false
    @State private var home = true
    @State private var toolsVisible = false
    @State private var filter: ClaimKind?
    @State private var expandedStatuses: Set<ClaimStatus> = [.unreimbursed]
    @State private var selectedID: UUID?
    @State private var search = ""
    @State private var period = ClaimPeriodFilter()
    @State private var batch = false
    @State private var checked = Set<UUID>()
    @State private var deleting = Set<UUID>()
    @State private var renaming: UUID?
    @State private var newTitle = ""
    @State private var invoiceImportTarget: Claim?
    @State private var importedClaim: Claim?
    private var filtered: [Claim] {
        store.claims.filter(ClaimRecordFilter(kind: filter, status: nil, period: period, search: search).matches)
            .sorted { $0.createdAt > $1.createdAt }
    }
    private var expandedClaims: [Claim] {
        filtered.filter { expandedStatuses.contains($0.status) }
    }
    var body: some View {
        HStack(spacing: 0) {
            sidebar
            if store.showSettings {
                SettingsView()
            } else if toolsVisible {
                UtilityToolsView(session: utilitySession)
            } else if home {
                DashboardView(claims: store.claims, period: $period)
            } else {
                RecordSplitView(recordsCollapsed: recordsCollapsed, records: recordPanel, detail: detailPane)
                    .animation(.easeInOut(duration: 0.32), value: recordsCollapsed)
            }
        }
        .animation(.easeInOut(duration: 0.26), value: menuCollapsed)
        .background(Palette.canvas).foregroundStyle(Palette.ink).textFieldStyle(.roundedBorder)
        .sheet(item: $invoiceImportTarget) { claim in
            InvoiceImportDialog(claim: claim) { importedClaim = $0 }
        }
        .alert("操作未完成", isPresented: Binding(get: { store.errorMessage != nil }, set: { if !$0 { store.errorMessage = nil } })) {
            Button("知道了") { store.errorMessage = nil }
        } message: { Text(store.errorMessage ?? "") }
        .alert(store.exportSuccess?.pathExtension == "zip" ? "发票已导出" : store.exportSuccess?.pathExtension == "xlsx" ? "报销清单已导出" : "打印文档已导出", isPresented: Binding(get: { store.exportSuccess != nil }, set: { if !$0 { store.exportSuccess = nil } })) {
            Button("在 Finder 中显示") { if let url = store.exportSuccess { NSWorkspace.shared.activateFileViewerSelecting([url]) }; store.exportSuccess = nil }
            Button("完成", role: .cancel) { store.exportSuccess = nil }
        } message: { Text(store.exportSuccess?.pathExtension == "zip" ? "当前记录的全部发票和行程单已打包，保留原始文件。" : store.exportSuccess?.pathExtension == "xlsx" ? "清单已保存为 Excel 文件，包含日期、姓名、发票号码、金额、报销单金额、明细及用途。" : "仅包含附件，每页上下各一张；行程单已裁切底部空白，火车票每张打印两份。") }
        .alert("导入完成", isPresented: Binding(get: { store.importSuccess != nil }, set: { if !$0 { store.importSuccess = nil } })) {
            Button("完成", role: .cancel) { store.importSuccess = nil }
        } message: { Text(store.importSuccess ?? "") }
        .alert("重命名报销记录", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField("报销名称", text: $newTitle)
            Button("保存") { if let id = renaming { store.rename(id, to: newTitle) }; renaming = nil }
                .disabled(newTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            Button("取消", role: .cancel) { renaming = nil }
        }
        .alert("删除 \(deleting.count) 条报销记录？", isPresented: Binding(get: { !deleting.isEmpty }, set: { if !$0 { deleting = [] } })) {
            Button("删除记录", role: .destructive) {
                if store.delete(ids: deleting) { checked.subtract(deleting); if checked.isEmpty { batch = false } }
                deleting = []
            }
            Button("取消", role: .cancel) { deleting = [] }
        } message: { Text("所选记录、费用及其本地附件将一起删除。") }
        .overlay { WorkspacePreviewLayer() }
        .overlay {
            if store.exporting {
                ZStack {
                    Color.black.opacity(0.25)
                    VStack(spacing: 18) {
                        ProgressView()
                        Text("正在整理附件并导出…")
                    }
                        .padding(35).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 18))
                }
            }
        }
        .onAppear {
            if !didAppear {
                home = startupPage != "records"
                if !home { selectedID = filtered.first?.id }
                didAppear = true
            }
        }
        .onChange(of: store.claims.map(\.id)) { old, new in
            if let added = new.first(where: { !old.contains($0) }) {
                store.showSettings = false; home = false; toolsVisible = false; selectedID = added; period = ClaimPeriodFilter(); search = ""
                if let kind = store.claims.first(where: { $0.id == added })?.kind, filter != nil && filter != kind { filter = kind }
            } else if !new.contains(selectedID ?? UUID()) { selectedID = filtered.first?.id }
            checked.formIntersection(new)
        }
        .onChange(of: filtered.map(\.id)) { _, ids in
            checked.formIntersection(ids)
            if !ids.contains(selectedID ?? UUID()) { selectedID = ids.first }
        }
    }

    private var detailPane: some View {
        detailContent.frame(maxWidth: .infinity, maxHeight: .infinity)
            .overlay(alignment: .topLeading) {
                recordToggle.padding(.leading, 6).padding(.top, 5)
            }
    }
    @ViewBuilder private var detailContent: some View {
        if let claim = store.claims.first(where: { $0.id == selectedID }) {
            ClaimEditor(claim: claim, importedClaim: importedClaim) { invoiceImportTarget = $0 }.id(claim.id)
        } else {
            VStack(spacing: 18) {
                Image(systemName: "doc.text.below.ecg").font(.system(size: 48, weight: .light)).foregroundStyle(Palette.accent)
                Text("选择一条报销记录，或新建开始记录").font(.system(size: 18))
                newButton
            }.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private var sidebar: some View {
        VStack(alignment: .leading, spacing: 8) {
            Group {
                if menuCollapsed { Image(systemName: "doc.text").font(.system(size: 22, weight: .medium)) }
                else { Text("Reimbur").font(.system(size: 22, weight: .semibold, design: .rounded)) }
            }.frame(maxWidth: .infinity, alignment: menuCollapsed ? .center : .leading)
                .frame(height: 28).padding(.bottom, 25)
            SidebarItem(title: "首页", icon: "house", selected: home && !store.showSettings && !toolsVisible, compact: menuCollapsed) {
                store.showSettings = false; toolsVisible = false; home = true; batch = false; checked = []
            }
            SidebarItem(title: "全部记录", icon: "tray.full", selected: !home && !store.showSettings && !toolsVisible && filter == nil, count: store.claims.count, compact: menuCollapsed) { navigate(nil) }
            ForEach(ClaimKind.allCases) { kind in
                SidebarItem(title: "\(kind.displayName)报销", icon: kind.icon, selected: !home && !store.showSettings && !toolsVisible && filter == kind,
                            count: store.claims.filter { $0.kind == kind }.count, compact: menuCollapsed) { navigate(kind) }
            }
            SidebarItem(title: "常用工具", icon: "wrench.and.screwdriver", selected: toolsVisible && !store.showSettings, compact: menuCollapsed) {
                store.showSettings = false; toolsVisible = true; batch = false; checked = []
            }
            Spacer()
            if !menuCollapsed {
                Text(AppPreferences.caption(sidebarCaption)).font(.system(size: 11)).foregroundStyle(.white.opacity(0.45))
                    .frame(maxWidth: .infinity, alignment: .center).multilineTextAlignment(.center).lineLimit(1).padding(.bottom, 3)
            }
            SidebarItem(title: "设置", icon: "gearshape", selected: store.showSettings, centered: true, compact: menuCollapsed) {
                store.showSettings = true; batch = false; checked = []
            }
            SidebarItem(title: menuCollapsed ? "展开菜单栏" : "收起", icon: menuCollapsed ? "chevron.right" : "chevron.left",
                        selected: false, centered: true, compact: menuCollapsed) { menuCollapsed.toggle() }
        }.padding(menuCollapsed ? 12 : 20).padding(.top, 40).frame(width: menuCollapsed ? 76 : 210)
            .background(Palette.ink).foregroundStyle(.white)
    }
    private var recordToggle: some View {
        Button {
            recordsCollapsed.toggle()
            batch = false; checked = []
        } label: { Image(systemName: "sidebar.left").frame(width: 28, height: 28).contentShape(Rectangle()) }
            .buttonStyle(.plain).foregroundStyle(Palette.muted)
            .help(recordsCollapsed ? "展开报销记录列表" : "收起报销记录列表")
            .accessibilityLabel(recordsCollapsed ? "展开报销记录列表" : "收起报销记录列表")
    }
    private var recordPanel: some View {
        HStack(spacing: 0) {
            recordList
            Divider().opacity(0.5)
        }
    }
    private var recordList: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Text(filter.map { "\($0.displayName)报销" } ?? "全部记录").font(.system(size: 18, weight: .semibold))
                    Spacer(); newButton
                }
                HStack { Image(systemName: "magnifyingglass"); TextField("搜索名称、人员或备注", text: $search).textFieldStyle(.plain) }
                    .font(.system(size: 12)).foregroundStyle(Palette.muted).padding(9)
                    .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 8))
                PeriodPicker(claims: store.claims, period: $period)
                    .controlSize(.small)
                HStack {
                    Text("\(filtered.count) 条记录").foregroundStyle(Palette.muted)
                    Spacer()
                    if batch {
                        let expandedIDs = Set(expandedClaims.map(\.id))
                        let allExpandedSelected = !expandedIDs.isEmpty && expandedIDs.isSubset(of: checked)
                        Button(allExpandedSelected ? "取消全选" : "全选") {
                            if allExpandedSelected {
                                checked.subtract(expandedIDs)
                            } else {
                                checked.formUnion(expandedIDs)
                            }
                        }
                        Button("删除 \(checked.count) 条", role: .destructive) { deleting = checked }
                            .buttonStyle(ExportButtonStyle(color: .red)).disabled(checked.isEmpty)
                    }
                    Button(batch ? "完成" : "批量删除") { batch.toggle(); checked = [] }
                        .buttonStyle(ExportButtonStyle(color: batch ? Palette.muted : .red))
                }.font(.system(size: 11)).buttonStyle(.plain)
            }.padding(18).padding(.top, 30)
            Divider().opacity(0.5)
            GeometryReader { viewport in
                ScrollView(.vertical, showsIndicators: true) {
                    NativeOverlayScrollConfigurator()
                        .frame(width: 0, height: 0)
                    if filtered.isEmpty {
                        VStack(spacing: 12) {
                            Image(systemName: "tray")
                                .font(.system(size: 27, weight: .light))
                                .foregroundStyle(Palette.accent)
                                .frame(width: 62, height: 62)
                                .background(Palette.accent.opacity(0.1), in: Circle())
                            Text("暂无报销记录").font(.system(size: 15, weight: .semibold))
                            Text("点击右上角“新建”开始记录")
                                .font(.system(size: 11)).foregroundStyle(Palette.muted)
                        }
                        .padding(.vertical, 28)
                        .frame(maxWidth: .infinity)
                        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Palette.ink.opacity(0.06)))
                        .frame(maxWidth: .infinity, minHeight: max(340, viewport.size.height), alignment: .center)
                        .padding(18)
                    } else {
                        LazyVStack(spacing: 8) {
                        ForEach(ClaimStatus.allCases) { status in
                            let records = filtered.filter { $0.status == status }
                            let isExpanded = expandedStatuses.contains(status)
                            VStack(alignment: .leading, spacing: 0) {
                                Button {
                                    withAnimation(.easeInOut(duration: 0.24)) {
                                        if isExpanded { expandedStatuses.remove(status) } else { expandedStatuses.insert(status) }
                                    }
                                } label: {
                                    HStack(spacing: 10) {
                                        Image(systemName: "chevron.right")
                                            .font(.system(size: 10, weight: .medium))
                                            .foregroundStyle(Palette.muted)
                                            .frame(width: 14)
                                            .rotationEffect(.degrees(isExpanded ? 90 : 0))
                                        Image(systemName: status.icon)
                                            .font(.system(size: 13, weight: .semibold))
                                            .foregroundStyle(status.color)
                                            .frame(width: 24, height: 24)
                                            .background(status.color.opacity(0.12), in: Circle())
                                        Text(status.rawValue)
                                            .font(.system(size: 13, weight: .semibold))
                                            .foregroundStyle(status.color)
                                        Spacer()
                                        Text("\(records.count) 条")
                                            .font(.system(size: 12, weight: .semibold, design: .rounded))
                                            .foregroundStyle(Palette.muted)
                                    }
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .frame(height: 42)
                                    .padding(.horizontal, 11)
                                    .background(status.color.opacity(isExpanded ? 0.075 : 0.035), in: RoundedRectangle(cornerRadius: 9))
                                    .overlay(RoundedRectangle(cornerRadius: 9).stroke(status.color.opacity(isExpanded ? 0.18 : 0.08)))
                                    .contentShape(RoundedRectangle(cornerRadius: 9))
                                }
                                .buttonStyle(.plain)
                                if isExpanded {
                                    VStack(spacing: 8) {
                                        ForEach(records) { claim in row(claim) }
                                    if records.isEmpty {
                                        VStack(spacing: 6) {
                                            Image(systemName: "tray")
                                                .font(.system(size: 16, weight: .light))
                                                .foregroundStyle(status.color.opacity(0.7))
                                            Text("此分类暂无记录")
                                                .font(.system(size: 11, weight: .medium))
                                                .foregroundStyle(Palette.muted)
                                        }
                                        .frame(maxWidth: .infinity, minHeight: 78)
                                        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 8))
                                        }
                                    }
                                    .padding(.top, 8)
                                    .clipped()
                                    .transition(.opacity)
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 4)
                            .animation(.easeInOut(duration: 0.24), value: isExpanded)
                        }
                        }.padding(12)
                    }
                }
            }.frame(maxWidth: .infinity)
        }.frame(width: 320).background(.white)
    }
    @ViewBuilder private var newButton: some View {
        if let filter {
            Button { create(filter) } label: { Label("新建", systemImage: "plus.circle.fill") }
                .buttonStyle(.plain).foregroundStyle(Palette.accent).help("新建\(filter.displayName)报销").disabled(!store.ready)
        } else {
            Menu {
                ForEach(ClaimKind.allCases) { kind in Button("新建\(kind.displayName)报销", systemImage: kind.icon) { create(kind) } }
            } label: { Label("新建", systemImage: "plus.circle.fill").foregroundStyle(Palette.accent) }
                .menuStyle(.borderlessButton).fixedSize().disabled(!store.ready)
        }
    }
    private func row(_ claim: Claim) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Button {
                if batch { if checked.contains(claim.id) { checked.remove(claim.id) } else { checked.insert(claim.id) } }
                else { selectedID = claim.id }
            } label: {
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Label(claim.kind.displayName, systemImage: claim.kind.icon).font(.system(size: 10)).foregroundStyle(claim.status.color)
                        Spacer()
                        Text(DayKey.string(ClaimPeriodFilter.date(for: claim))).font(.system(size: 9)).foregroundStyle(Palette.muted)
                    }
                    Text(claim.title.isEmpty ? "未命名报销" : claim.title).font(.system(size: 13, weight: .medium)).lineLimit(2).multilineTextAlignment(.leading)
                    Text(Money.format(claim.total)).font(.system(size: 17, weight: .semibold, design: .rounded))
                }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
            }.buttonStyle(.plain)
            HStack(spacing: 8) {
                if batch {
                    Toggle("选择记录", isOn: Binding(get: { checked.contains(claim.id) }, set: { if $0 { checked.insert(claim.id) } else { checked.remove(claim.id) } }))
                        .toggleStyle(.checkbox).labelsHidden()
                }
                Text(claim.recordListDetail).font(.system(size: 10)).foregroundStyle(Palette.muted)
                    .lineLimit(1).minimumScaleFactor(0.75)
                    .frame(maxWidth: .infinity, alignment: .leading)
                ClaimStatusMenu(status: claim.status) { store.setStatus($0, for: claim.id) }
            }
        }.padding(14).frame(maxWidth: .infinity)
            .background(claim.status.color.opacity(selectedID == claim.id ? 0.12 : 0.035), in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(claim.status.color.opacity(selectedID == claim.id ? 0.6 : 0.18)))
            .overlay(alignment: .leading) { Capsule().fill(claim.status.color).frame(width: 3).padding(.vertical, 12) }
            .contentShape(Rectangle())
            .onTapGesture {
                if batch { if checked.contains(claim.id) { checked.remove(claim.id) } else { checked.insert(claim.id) } }
                else { selectedID = claim.id }
            }
            .contextMenu {
                Button("预览清单", systemImage: "eye") { store.previewSummary(claim) }
                Button("预览报销单", systemImage: "doc.text.magnifyingglass") {
                    if claim.kind == .trip { store.previewTripForm(claim) }
                    else { store.previewReimbursementForm(claim) }
                }
                Button("导入发票", systemImage: "tray.and.arrow.down") {
                    invoiceImportTarget = claim
                }.disabled(store.exporting)
                Button("导出发票", systemImage: "folder") { store.exportInvoices(claim) }
                    .disabled(store.exporting || claim.invoiceCount == 0)
                Button("打印发票", systemImage: "printer") { store.export([claim]) }
                    .disabled(store.exporting || claim.invoiceCount == 0)
                Menu("切换状态") {
                    ForEach(ClaimStatus.allCases) { status in
                        Button(status.rawValue, systemImage: status == claim.status ? "checkmark" : status.icon) { store.setStatus(status, for: claim.id) }
                    }
                }
                Button("重命名", systemImage: "pencil") { newTitle = claim.title; renaming = claim.id }
                Button("删除记录", systemImage: "trash", role: .destructive) { deleting = [claim.id] }
            }
    }
    private func navigate(_ kind: ClaimKind?) {
        store.showSettings = false; toolsVisible = false; home = false; filter = kind; batch = false; checked = []
        if !filtered.contains(where: { $0.id == selectedID }) { selectedID = filtered.first?.id }
    }
    private func create(_ kind: ClaimKind) {
        if let id = store.create(kind, defaults: ExpenseDefaults.saved()) { store.showSettings = false; toolsVisible = false; home = false; selectedID = id; search = ""; period = ClaimPeriodFilter(); batch = false; checked = [] }
    }
}

private struct RecordSplitView<Records: View, Detail: View>: View, Animatable {
    private static var expandedWidth: CGFloat { 321 }
    private let recordsCollapsed: Bool
    private let records: Records
    private let detail: Detail
    private var recordWidth: CGFloat

    init(recordsCollapsed: Bool, records: Records, detail: Detail) {
        self.recordsCollapsed = recordsCollapsed
        self.records = records
        self.detail = detail
        recordWidth = recordsCollapsed ? 0 : Self.expandedWidth
    }

    var animatableData: CGFloat {
        get { recordWidth }
        set { recordWidth = newValue }
    }

    var body: some View {
        // Lay out the list and detail together at each intermediate width.
        HStack(spacing: 0) {
            records
                .frame(width: Self.expandedWidth)
                .frame(width: recordWidth, alignment: .trailing)
                .clipped()
                .allowsHitTesting(!recordsCollapsed)
                .disabled(recordsCollapsed)
                .accessibilityHidden(recordsCollapsed)
            detail
        }
    }
}

/// Applies overlay-style native scrolling only to the enclosing report-list
/// scroll view. Overlay scrollers keep the list width stable while still
/// appearing automatically when the content overflows and the user scrolls.
private struct NativeOverlayScrollConfigurator: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView {
        let view = NSView(frame: .zero)
        configureLater(view)
        return view
    }

    func updateNSView(_ nsView: NSView, context: Context) {
        configureLater(nsView)
    }

    private func configureLater(_ view: NSView) {
        DispatchQueue.main.async {
            var current: NSView? = view
            while let candidate = current {
                if let scroll = candidate as? NSScrollView {
                    scroll.scrollerStyle = .overlay
                    scroll.autohidesScrollers = true
                    scroll.hasVerticalScroller = true
                    scroll.hasHorizontalScroller = false
                    scroll.verticalScroller?.controlSize = .mini
                    return
                }
                current = candidate.superview
            }
        }
    }
}

private struct SidebarItem: View {
    var title: String
    var icon: String
    var selected: Bool
    var count: Int? = nil
    var centered = false
    var compact = false
    var action: () -> Void
    @State private var hovering = false
    var body: some View {
        Button(action: action) {
            HStack(spacing: compact ? 0 : centered ? 5 : 10) {
                if centered && !compact { Spacer(minLength: 0) }
                Image(systemName: icon).frame(width: 20)
                if !compact {
                    Text(title).font(.system(size: 12, weight: selected ? .semibold : .regular)).lineLimit(1)
                    Spacer()
                    if !centered, let count { Text("\(count)").font(.system(size: 10)).foregroundStyle(.white.opacity(0.5)) }
                }
            }.padding(12).frame(maxWidth: .infinity)
                .background(.white.opacity(selected ? 0.16 : (hovering ? 0.09 : 0)), in: RoundedRectangle(cornerRadius: 8)).contentShape(Rectangle())
        }.buttonStyle(.plain).onHover { hovering = $0 }.help(title).accessibilityLabel(title)
    }
}

func copySummary(_ claim: Claim) {
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(ClaimSummary.render(claim), forType: .string)
}

struct ClaimTextPreview: View {
    var claim: Claim
    var close: () -> Void
    @State private var copied = false
    @State private var selectedPersonID: String
    init(claim: Claim, initialPersonID: String? = nil, close: @escaping () -> Void) {
        self.claim = claim.withPeopleAssigned
        self.close = close
        _selectedPersonID = State(initialValue: initialPersonID ?? "")
    }
    private var person: PersonBreakdown? { claim.personBreakdowns.first { $0.id == selectedPersonID } }
    private var text: String { person.map { ClaimSummary.renderPerson(claim, person: $0) } ?? ClaimSummary.renderOverview(claim) }
    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Label("报销清单预览", systemImage: "doc.plaintext").font(.system(size: 15, weight: .semibold))
                Spacer()
                PreviewIconButton(title: copied ? "已复制" : (person == nil ? "复制总览" : "复制个人清单"), icon: copied ? "checkmark" : "doc.on.doc") {
                    NSPasteboard.general.clearContents(); NSPasteboard.general.setString(text, forType: .string); copied = true
                }
            }.padding(.trailing, 38).padding(18).background(.white)
            Divider()
            HStack(spacing: 16) {
                ScrollViewReader { reader in
                    ScrollView(.horizontal, showsIndicators: true) {
                        HStack(spacing: 6) {
                            summaryTab("总览", id: "")
                            ForEach(claim.personBreakdowns) { person in summaryTab(person.name, id: person.id) }
                        }.padding(.vertical, 1)
                    }.frame(height: 36)
                        .onAppear { reader.scrollTo(selectedPersonID, anchor: .center) }
                        .onChange(of: selectedPersonID) { _, id in withAnimation { reader.scrollTo(id, anchor: .center) } }
                }
                VStack(alignment: .trailing, spacing: 5) {
                    Text(Money.format(person?.total(in: claim) ?? claim.total)).font(.system(size: 19, weight: .semibold, design: .rounded)).foregroundStyle(Palette.accent)
                    Text("\(person?.invoiceCount ?? claim.invoiceCount) 份发票 · 票面 \(Money.format(person?.invoiceTotal ?? claim.invoiceTotal))")
                        .font(.system(size: 10)).foregroundStyle(Palette.muted)
                }
            }.padding(.horizontal, 20).padding(.vertical, 14).background(.white)
            Divider()
            ScrollView(.vertical, showsIndicators: true) {
                Text(text).font(.system(size: 13, design: .monospaced)).lineSpacing(7)
                    .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(26)
            }
            .id(selectedPersonID)
        }.background(Palette.canvas)
            .onChange(of: selectedPersonID) { _, _ in copied = false }
            .onExitCommand(perform: close)
    }
    private func summaryTab(_ title: String, id: String) -> some View {
        Button { selectedPersonID = id } label: {
            Text(title).font(.system(size: 12, weight: selectedPersonID == id ? .semibold : .regular))
                .lineLimit(1).fixedSize().padding(.horizontal, 14).padding(.vertical, 8)
                .foregroundStyle(selectedPersonID == id ? Palette.accent : Palette.muted)
                .background(selectedPersonID == id ? Palette.accent.opacity(0.08) : .clear, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(selectedPersonID == id ? Palette.accent.opacity(0.3) : .clear))
                .contentShape(Rectangle())
        }.buttonStyle(.plain).id(id)
            .accessibilityAddTraits(selectedPersonID == id ? .isSelected : [])
    }
}
