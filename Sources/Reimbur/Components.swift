import SwiftUI
import AppKit

// AppKit views can draw outside their bounds by default on newer macOS versions.
// Zoomable previews must clip before their content reaches adjacent controls.
class PreviewCanvasView: NSView {
    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        clipsToBounds = true
    }
    required init?(coder: NSCoder) {
        super.init(coder: coder)
        clipsToBounds = true
    }
    override var wantsDefaultClipping: Bool { true }
}

enum Palette {
    static let ink = Color(red: 0.12, green: 0.19, blue: 0.25)
    static let accent = Color(red: 63 / 255, green: 150 / 255, blue: 1)
    static let canvas = Color(red: 0.96, green: 0.97, blue: 0.99)
    static let muted = Color(red: 0.45, green: 0.50, blue: 0.53)
}

extension ClaimStatus {
    var color: Color {
        switch self {
        case .unreimbursed: return Color(red: 0.82, green: 0.40, blue: 0.05)
        case .pending: return Color(red: 0.15, green: 0.45, blue: 0.85)
        case .archived: return Color(red: 0.12, green: 0.55, blue: 0.34)
        }
    }
    var icon: String {
        switch self {
        case .unreimbursed: return "clock"
        case .pending: return "hourglass"
        case .archived: return "checkmark.seal"
        }
    }
}

struct ClaimStatusMenu: View {
    var status: ClaimStatus
    var change: (ClaimStatus) -> Void
    @State private var showing = false
    var body: some View {
        Button { showing.toggle() } label: {
            HStack(spacing: 4) {
                Image(systemName: status.icon).frame(width: 14)
                Text(status.rawValue)
                Image(systemName: "chevron.down").font(.system(size: 7, weight: .semibold))
            }.font(.system(size: 10, weight: .medium)).foregroundStyle(status.color)
                .padding(.horizontal, 7).padding(.vertical, 5)
                .background(status.color.opacity(0.12), in: Capsule())
        }.buttonStyle(.plain).fixedSize()
            .help("切换报销状态").accessibilityLabel("报销状态：\(status.rawValue)")
            .popover(isPresented: $showing, arrowEdge: .bottom) {
                VStack(spacing: 3) {
                    ForEach(ClaimStatus.allCases) { option in
                        ClaimStatusOption(option: option, selected: option == status) {
                            showing = false
                            change(option)
                        }
                    }
                }.padding(8)
            }
    }
}

struct ClaimStatusOption: View {
    var option: ClaimStatus
    var selected: Bool
    var action: () -> Void
    @State private var hovering = false
    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: option.icon).frame(width: 18)
                Text(option.rawValue).frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: "checkmark").opacity(selected ? 1 : 0).frame(width: 16)
            }.font(.system(size: 12)).foregroundStyle(option.color)
                .padding(9).frame(width: 156)
                .background(option.color.opacity(hovering ? 0.17 : selected ? 0.1 : 0), in: RoundedRectangle(cornerRadius: 6))
                .contentShape(Rectangle())
        }.buttonStyle(.plain).onHover { hovering = $0 }
            .animation(.easeOut(duration: 0.14), value: hovering)
    }
}

struct ExportButtonStyle: ButtonStyle {
    var color: Color
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.system(size: 12, weight: .medium))
            .padding(.horizontal, 13).padding(.vertical, 5)
            .foregroundStyle(color)
            .background(color.opacity(configuration.isPressed ? 0.20 : 0.10), in: RoundedRectangle(cornerRadius: 7))
            .overlay(RoundedRectangle(cornerRadius: 7).stroke(color.opacity(0.25)))
            .opacity(enabled ? 1 : 0.4)
            .contentShape(RoundedRectangle(cornerRadius: 7))
    }
}

struct Card<Content: View>: View {
    var height: CGFloat? = nil
    var fillHeight = false
    var spacing: CGFloat = 16
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: spacing) { content }
            .padding(20).frame(maxWidth: .infinity, alignment: .leading)
            .frame(height: height, alignment: .topLeading)
            .frame(maxHeight: fillHeight ? .infinity : nil, alignment: .topLeading)
            .background(.white, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Palette.ink.opacity(0.07), lineWidth: 1))
    }
}

struct SectionLabel: View {
    var title: String
    var subtitle: String
    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(title).font(.system(size: 15, weight: .semibold)).foregroundStyle(Palette.ink)
            Text(subtitle).font(.system(size: 11)).foregroundStyle(Palette.muted)
        }
    }
}

struct Metric: View {
    var title: String
    var value: String
    var icon: String
    var emphasis = false
    var background: Color? = nil
    var shortfall: String? = nil
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 4) {
                Text(title).font(.system(size: 11)).fixedSize()
                Spacer(minLength: 0)
                if let shortfall {
                    Text(shortfall).font(.system(size: 10, weight: .medium)).monospacedDigit()
                        .lineLimit(1).minimumScaleFactor(0.65).foregroundStyle(.red)
                        .help(shortfall)
                } else {
                    Image(systemName: icon)
                }
            }.frame(height: 16)
                .foregroundStyle(emphasis ? .white.opacity(0.75) : Palette.muted)
            Text(value).font(.system(size: 21, weight: .semibold, design: .rounded)).monospacedDigit().minimumScaleFactor(0.6).lineLimit(1)
                .frame(height: 26)
                .foregroundStyle(emphasis ? .white : Palette.ink)
        }.padding(17).frame(maxWidth: .infinity, alignment: .leading)
            .background(background ?? (emphasis ? Palette.accent : .white), in: RoundedRectangle(cornerRadius: 12))
    }
}

struct ReimbursementMetrics: View {
    var days: Int?
    var total: Int64
    var invoiceTotal: Int64
    var invoiceCount: Int
    var showsInvoiceShortfall = false

    private var invoiceShortfall: String? {
        guard showsInvoiceShortfall, total > invoiceTotal else { return nil }
        return "缺少 \(Money.format(total - invoiceTotal))"
    }

    var body: some View {
        HStack(spacing: 12) {
            if let days {
                Metric(title: "报销天数", value: "\(days) 天", icon: "calendar", background: Color(red: 0.88, green: 0.94, blue: 1))
            }
            Metric(title: "报销总额", value: Money.format(total), icon: "yensign.circle", background: Color(red: 0.92, green: 0.89, blue: 1))
            Metric(title: "发票总额", value: Money.format(invoiceTotal), icon: "doc.text",
                   background: Color(red: 1, green: 0.93, blue: 0.84), shortfall: invoiceShortfall)
            Metric(title: "发票数量", value: "\(invoiceCount) 份", icon: "square.stack", background: Color(red: 0.86, green: 0.96, blue: 0.95))
        }
    }
}

struct LabeledField<Content: View>: View {
    var title: String
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(title).font(.system(size: 11, weight: .medium)).foregroundStyle(Palette.muted)
            content
        }
    }
}

struct AmountField: View {
    @Binding var cents: Int64
    @State private var text = ""
    @FocusState private var focused: Bool
    var body: some View {
        HStack(spacing: 5) {
            Text("¥").foregroundStyle(Palette.muted)
            TextField("0.00", text: $text).focused($focused).monospacedDigit()
                .onChange(of: text) { _, new in
                    let ascii = new.filter { "0123456789.".contains($0) }
                    let parts = ascii.split(separator: ".", omittingEmptySubsequences: false)
                    let integer = String((parts.first.map(String.init) ?? "").prefix(9))
                    let clean = integer + (parts.count > 1 ? "." + String(parts[1].prefix(2)) : "")
                    if clean != new { text = clean }
                    cents = Money.parse(clean.hasPrefix(".") ? "0" + clean : clean) ?? 0
                }
        }
        .onAppear { text = Money.input(cents) }
        .onChange(of: cents) { _, new in if !focused { text = Money.input(new) } }
        .onChange(of: focused) { _, new in if !new { text = Money.input(cents) } }
        .accessibilityLabel("金额，人民币元")
    }
}

struct CalendarPicker: View {
    @Binding var selection: Set<String>
    @State private var month: Date
    @State private var frames: [String: CGRect] = [:]
    @State private var paint = CalendarPaintSelection()
    @State private var lastPoint: CGPoint?
    @State private var coordinateID = UUID()
    private let columns = Array(repeating: GridItem(.flexible(), spacing: 0), count: 7)
    init(selection: Binding<Set<String>>) {
        _selection = selection
        _month = State(initialValue: selection.wrappedValue.sorted().first.flatMap(DayKey.date) ?? Date())
    }
    private var first: Date {
        DayKey.calendar.date(from: DayKey.calendar.dateComponents([.year, .month], from: month))!
    }
    private var offset: Int { (DayKey.calendar.component(.weekday, from: first) + 5) % 7 }
    private var count: Int { DayKey.calendar.range(of: .day, in: .month, for: first)!.count }
    var body: some View {
        VStack(spacing: 12) {
            HStack {
                Text(month.formatted(.dateTime.year().month(.wide).locale(Locale(identifier: "zh_CN"))))
                    .font(.system(size: 14, weight: .semibold))
                Spacer()
                Button { move(-1) } label: { Image(systemName: "chevron.left") }.help("上个月")
                Button("今天") { month = Date() }.font(.system(size: 11))
                Button { move(1) } label: { Image(systemName: "chevron.right") }.help("下个月")
            }.buttonStyle(.plain)
            LazyVGrid(columns: columns, spacing: 0) {
                ForEach(["一", "二", "三", "四", "五", "六", "日"], id: \.self) { day in
                    Text(day).font(.system(size: 10)).foregroundStyle(Palette.muted).frame(height: 22)
                }
                ForEach(0..<(offset + count), id: \.self) { index in
                    if index < offset { Color.clear.frame(height: 32) }
                    else {
                        let date = DayKey.calendar.date(byAdding: .day, value: index - offset, to: first)!
                        let key = DayKey.string(date)
                        let selected = selection.contains(key)
                        ZStack {
                            RoundedRectangle(cornerRadius: 7).fill(selected ? Palette.accent : .clear)
                                .padding(2)
                            Text("\(index - offset + 1)").font(.system(size: 11, weight: selected ? .semibold : .regular))
                                .foregroundStyle(selected ? .white : Palette.ink)
                            RoundedRectangle(cornerRadius: 7).stroke(DayKey.calendar.isDateInToday(date) ? Palette.accent : .clear).padding(2)
                        }.frame(maxWidth: .infinity).frame(height: 32)
                            .contentShape(Rectangle())
                            .background(GeometryReader { geo in Color.clear.preference(key: CalendarFrames.self, value: [key: geo.frame(in: .named(coordinateID))]) })
                            .help("\(key)，点击选择，按下拖动批量选择")
                            .accessibilityLabel("\(key)\(selected ? " 已选择" : "")").accessibilityAddTraits(.isButton)
                    }
                }
            }
            .contentShape(Rectangle())
            .coordinateSpace(name: coordinateID)
            .onPreferenceChange(CalendarFrames.self) { frames = $0 }
            .gesture(DragGesture(minimumDistance: 0, coordinateSpace: .named(coordinateID))
                .onChanged { drag in sweep(to: drag.location, from: drag.startLocation) }
                .onEnded { drag in
                    sweep(to: drag.location, from: drag.startLocation)
                    paint = CalendarPaintSelection(); lastPoint = nil
                })
            HStack {
                Text("已选 \(selection.count) 天").foregroundStyle(Palette.accent).fontWeight(.medium)
                Spacer()
                Menu("快捷选择") {
                    Button("选择本月工作日") {
                        for day in 0..<count {
                            let date = DayKey.calendar.date(byAdding: .day, value: day, to: first)!
                            if !DayKey.calendar.isDateInWeekend(date) { selection.insert(DayKey.string(date)) }
                        }
                    }
                    Button("选择整月") {
                        for day in 0..<count { selection.insert(DayKey.string(DayKey.calendar.date(byAdding: .day, value: day, to: first)!)) }
                    }
                    Button("清空所有日期", role: .destructive) { selection.removeAll() }
                }.menuStyle(.borderlessButton).fixedSize()
            }.font(.system(size: 11))
        }.foregroundStyle(Palette.ink)
    }
    private func sweep(to location: CGPoint, from start: CGPoint) {
        if lastPoint == nil { visit(start) }
        let from = lastPoint ?? start
        let steps = max(1, Int(hypot(location.x - from.x, location.y - from.y) / 3))
        for step in 1...steps {
            let fraction = CGFloat(step) / CGFloat(steps)
            visit(CGPoint(x: from.x + (location.x - from.x) * fraction, y: from.y + (location.y - from.y) * fraction))
        }
        lastPoint = location
    }
    private func move(_ amount: Int) { month = DayKey.calendar.date(byAdding: .month, value: amount, to: month)! }
}

private struct CalendarFrames: PreferenceKey {
    static var defaultValue: [String: CGRect] = [:]
    static func reduce(value: inout [String: CGRect], nextValue: () -> [String: CGRect]) { value.merge(nextValue(), uniquingKeysWith: { _, new in new }) }
}

struct CalendarPaintSelection {
    private var path: [String] = []
    private var original: [String: Bool] = [:]
    private var selecting: Bool?
    private var restoredStart = false
    mutating func visit(_ key: String, selection: inout Set<String>) {
        if let index = path.firstIndex(of: key) {
            let returningToStart = index == 0 && path.count > 1
            for removed in path.dropFirst(index + 1) { restore(removed, selection: &selection) }
            path.removeSubrange((index + 1)..<path.count)
            if returningToStart { restore(key, selection: &selection); restoredStart = true }
            return
        }
        if original[key] == nil { original[key] = selection.contains(key) }
        if selecting == nil { selecting = !selection.contains(key) }
        if restoredStart, let start = path.first {
            apply(start, selection: &selection); restoredStart = false
        }
        path.append(key)
        apply(key, selection: &selection)
    }
    private func restore(_ key: String, selection: inout Set<String>) {
        if original[key] == true { selection.insert(key) } else { selection.remove(key) }
    }
    private func apply(_ key: String, selection: inout Set<String>) {
        if selecting == true { selection.insert(key) } else { selection.remove(key) }
    }
}

extension CalendarPicker {
    fileprivate func visit(_ point: CGPoint) {
        if let key = frames.first(where: { $0.value.contains(point) })?.key { paint.visit(key, selection: &selection) }
    }
}

struct PeopleTagInput: View {
    @Binding var names: [String]
    var rename: ((String, String) -> Bool)? = nil
    @State private var input = ""
    @FocusState private var focused: Bool
    @State private var editingName: String?
    @State private var editedName = ""
    @State private var renameError = false
    @FocusState private var editingFocused: Bool
    private let inputID = "traveler-name-input"
    @State private var scrollContentWidth: CGFloat = 0
    @State private var scrollOffset: CGFloat = 0
    @State private var scrollCommand: PeopleTagScrollCommand?
    @State private var scrollHovering = false
    @State private var scrolling = false
    @State private var scrollToken = UUID()
    @State private var barDragStartOffset: CGFloat?
    var body: some View {
        GeometryReader { geometry in
            ScrollViewReader { reader in
                VStack(spacing: 2) {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(names, id: \.self) { name in
                                HStack(spacing: 6) {
                                    if editingName == name {
                                        TextField("修改姓名", text: $editedName).textFieldStyle(.plain)
                                            .frame(width: max(60, CGFloat(editedName.count) * 14 + 8))
                                            .focused($editingFocused).onSubmit(commitRename)
                                            .onChange(of: editingFocused) { _, value in if !value { commitRename() } }
                                            .onExitCommand { editingName = nil; editingFocused = false }
                                            .accessibilityLabel("修改报销人姓名")
                                    } else {
                                        Text(name).lineLimit(1)
                                    }
                                    Button { names.removeAll { $0 == name } } label: {
                                        Image(systemName: "xmark").font(.system(size: 9, weight: .bold))
                                    }.buttonStyle(.plain).help("移除\(name)")
                                }.font(.system(size: 12)).padding(.horizontal, 9).padding(.vertical, 5)
                                    .foregroundStyle(Palette.accent).background(Palette.accent.opacity(0.09), in: Capsule())
                                    .contentShape(Capsule()).simultaneousGesture(TapGesture(count: 2).onEnded {
                                        guard editingName == nil else { return }
                                        commit(); focused = false
                                        editingName = name; editedName = name
                                        DispatchQueue.main.async { editingFocused = true }
                                    }).help("双击修改姓名")
                            }
                            TextField("输入姓名，回车确认", text: $input).textFieldStyle(.plain)
                                .font(.system(size: 12)).focused($focused).frame(minWidth: 130)
                                .onSubmit {
                                    commit()
                                    DispatchQueue.main.async { reader.scrollTo(inputID, anchor: .trailing) }
                                }.onChange(of: focused) { _, value in if !value { commit() } }
                                .accessibilityLabel("报销人姓名").id(inputID)
                        }.frame(minWidth: max(0, geometry.size.width - 16), alignment: .leading).padding(.horizontal, 8)
                            .frame(height: 38)
                            .background(GeometryReader { contentGeometry in
                                Color.clear
                                    .preference(key: PeopleTagContentWidthKey.self, value: contentGeometry.size.width)
                            })
                            .background(PeopleTagScrollBridge(command: scrollCommand) { value in
                                guard abs(scrollOffset - value) > 0.5 else { return }
                                scrollOffset = value
                                showScrollbarWhileScrolling()
                            }.frame(width: 0, height: 0))
                            .background(Color.clear.contentShape(Rectangle()).onTapGesture { if editingName == nil { focused = true } })
                    }
                    .frame(height: 38)
                    .background(.white, in: RoundedRectangle(cornerRadius: 7))
                    .overlay(RoundedRectangle(cornerRadius: 7).stroke(focused ? Palette.accent : Palette.ink.opacity(0.18), lineWidth: focused ? 1.5 : 1))
                    .onPreferenceChange(PeopleTagContentWidthKey.self) { scrollContentWidth = $0 }
                    if scrollContentWidth > geometry.size.width + 0.5 {
                        let track = max(0, geometry.size.width - 4)
                        let thumb = max(36, track * geometry.size.width / scrollContentWidth)
                        let travel = max(1, track - thumb)
                        let maximum = scrollContentWidth - geometry.size.width
                        ZStack(alignment: .leading) {
                            Capsule().fill(Palette.ink.opacity(0.04)).frame(height: 4)
                            Capsule().fill(Palette.muted.opacity(0.5)).frame(width: thumb, height: 4)
                                .offset(x: min(max(0, scrollOffset), maximum) / maximum * travel)
                        }.frame(height: 8).padding(.horizontal, 2)
                            .opacity(scrollHovering || scrolling ? 1 : 0)
                            .contentShape(Rectangle())
                            .gesture(DragGesture(minimumDistance: 0).onChanged { value in
                                if barDragStartOffset == nil { barDragStartOffset = scrollOffset }
                                let start = barDragStartOffset ?? 0
                                scrollCommand = PeopleTagScrollCommand(offset: min(max(0, start + value.translation.width / travel * maximum), maximum))
                                showScrollbarWhileScrolling()
                            }.onEnded { _ in
                                barDragStartOffset = nil
                                showScrollbarWhileScrolling()
                            })
                    }
                }
                .background(PeopleTagHoverReader { scrollHovering = $0 })
                .contentShape(Rectangle())
                .onChange(of: focused) { _, value in if value { reader.scrollTo(inputID, anchor: .trailing) } }
            }
        }.frame(height: 50)
            .background(OutsideClickObserver(enabled: (focused && !input.isEmpty) || editingName != nil, action: { commit(); commitRename() }))
            .alert("姓名不能为空或与其他报销人重复", isPresented: $renameError) { Button("知道了", role: .cancel) {} }
    }
    private func showScrollbarWhileScrolling() {
        scrolling = true
        let token = UUID(); scrollToken = token
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
                            if scrollToken == token { scrolling = false }
        }
    }
    private func commit() {
        let name = input.trimmingCharacters(in: .whitespacesAndNewlines)
        if !name.isEmpty && !names.contains(name) { names.append(name) }
        input = ""
    }
    private func commitRename() {
        guard let original = editingName else { return }
        let name = editedName.trimmingCharacters(in: .whitespacesAndNewlines)
        editingName = nil; editingFocused = false
        guard name != original else { return }
        guard !name.isEmpty, !names.contains(name) else { renameError = true; return }
        if let rename {
            if !rename(original, name) { renameError = true }
        } else if let index = names.firstIndex(of: original) { names[index] = name }
    }
}

private struct PeopleTagContentWidthKey: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

private struct PeopleTagScrollCommand {
    let id = UUID()
    var offset: CGFloat
}

// Keep hover tracking off the SwiftUI content view. Text fields and tag buttons
// install their own tracking areas; changing their ancestor's hover state can
// swallow the click that switches pages or closes an overlay.
private struct PeopleTagHoverReader: NSViewRepresentable {
    var onChange: (Bool) -> Void
    func makeNSView(context: Context) -> TrackingView {
        let view = TrackingView()
        view.onChange = onChange
        return view
    }
    func updateNSView(_ view: TrackingView, context: Context) { view.onChange = onChange }
    final class TrackingView: NSView {
        var onChange: ((Bool) -> Void)?
        private var tracking: NSTrackingArea?
        override func updateTrackingAreas() {
            if let tracking { removeTrackingArea(tracking) }
            let area = NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect], owner: self)
            addTrackingArea(area); tracking = area
            super.updateTrackingAreas()
        }
        override func mouseEntered(with event: NSEvent) { onChange?(true) }
        override func mouseExited(with event: NSEvent) { onChange?(false) }
    }
}

private struct PeopleTagScrollBridge: NSViewRepresentable {
    var command: PeopleTagScrollCommand?
    var onScroll: (CGFloat) -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> NSView {
        let view = NSView(frame: .zero)
        sync(view, coordinator: context.coordinator)
        return view
    }

    func updateNSView(_ nsView: NSView, context: Context) {
        sync(nsView, coordinator: context.coordinator)
    }

    static func dismantleNSView(_ nsView: NSView, coordinator: Coordinator) {
        coordinator.disconnect()
    }

    private func sync(_ view: NSView, coordinator: Coordinator) {
        coordinator.onScroll = onScroll
        coordinator.command = command
        DispatchQueue.main.async { [weak view, weak coordinator] in
            var current: NSView? = view
            while let candidate = current {
                if let scroll = candidate as? NSScrollView {
                    coordinator?.connect(to: scroll)
                    return
                }
                current = candidate.superview
            }
        }
    }

    final class Coordinator {
        var onScroll: ((CGFloat) -> Void)?
        var command: PeopleTagScrollCommand?
        private weak var scrollView: NSScrollView?
        private var boundsObserver: NSObjectProtocol?
        private var lastCommandID: UUID?

        func connect(to scroll: NSScrollView) {
            if scrollView !== scroll {
                disconnect()
                scrollView = scroll
                let clip = scroll.contentView
                clip.postsBoundsChangedNotifications = true
                boundsObserver = NotificationCenter.default.addObserver(forName: NSView.boundsDidChangeNotification, object: clip, queue: .main) { [weak self] _ in
                    // Native gestures and ScrollViewReader are the source of truth.
                    // Never write the observed offset back to the clip view.
                    DispatchQueue.main.async { [weak self] in self?.publishOffset() }
                }
            }
            if let command, command.id != lastCommandID {
                lastCommandID = command.id
                let clip = scroll.contentView
                let maximum = max(0, (scroll.documentView?.bounds.width ?? 0) - clip.bounds.width)
                let x = min(max(0, command.offset), maximum)
                clip.scroll(to: NSPoint(x: x, y: clip.bounds.minY))
                scroll.reflectScrolledClipView(clip)
            }
            publishOffset()
        }

        private func publishOffset() {
            guard let scroll = scrollView else { return }
            let maximum = max(0, (scroll.documentView?.bounds.width ?? 0) - scroll.contentView.bounds.width)
            onScroll?(min(max(0, scroll.contentView.bounds.minX), maximum))
        }

        func disconnect() {
            if let boundsObserver { NotificationCenter.default.removeObserver(boundsObserver) }
            boundsObserver = nil
            scrollView = nil
        }

        deinit { disconnect() }
    }
}

struct DismissibleOverlay<Content: View>: View {
    var close: () -> Void
    @ViewBuilder var content: Content
    var body: some View {
        GeometryReader { geometry in
            ZStack {
                Color.black.opacity(0.35).contentShape(Rectangle()).onTapGesture(perform: close)
                content.frame(width: min(1000, geometry.size.width - 80), height: min(740, geometry.size.height - 80))
                    .background(Palette.canvas).clipShape(RoundedRectangle(cornerRadius: 16))
                    .shadow(color: .black.opacity(0.22), radius: 30, y: 12)
                    .contentShape(Rectangle()).onTapGesture {}
                    .overlay(alignment: .topTrailing) {
                        Button(action: close) {
                            Image(systemName: "xmark").font(.system(size: 12, weight: .semibold))
                                .frame(width: 28, height: 28)
                                .background(Palette.ink.opacity(0.055), in: Circle())
                                .contentShape(Circle())
                        }.buttonStyle(.plain).help("关闭预览（Esc）").accessibilityLabel("关闭预览")
                            .padding(16)
                    }
            }.frame(maxWidth: .infinity, maxHeight: .infinity)
        }.ignoresSafeArea().onExitCommand(perform: close)
    }
}

// A click on an unfocusable area (such as the calendar) does not blur a macOS text field.
// Observe local mouse events so a pending name is confirmed on those clicks too.
struct OutsideClickObserver: NSViewRepresentable {
    var enabled: Bool
    var action: () -> Void
    func makeCoordinator() -> Coordinator { Coordinator() }
    func makeNSView(context: Context) -> NSView {
        let view = NSView()
        context.coordinator.view = view
        context.coordinator.monitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak coordinator = context.coordinator] event in
            if let coordinator, coordinator.enabled, let view = coordinator.view, event.window === view.window,
               !view.convert(view.bounds, to: nil).contains(event.locationInWindow) { coordinator.action?() }
            return event
        }
        return view
    }
    func updateNSView(_ view: NSView, context: Context) {
        context.coordinator.enabled = enabled
        context.coordinator.action = action
    }
    final class Coordinator {
        weak var view: NSView?
        var monitor: Any?
        var enabled = false
        var action: (() -> Void)?
        deinit { if let monitor { NSEvent.removeMonitor(monitor) } }
    }
}

// Measure each card at its natural height, then give both cards the taller height.
struct InfoCalendarRow: Layout {
    private func widths(_ width: CGFloat) -> [CGFloat] { [max(0, width - 310), 294] }
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 700
        let heights = zip(subviews, widths(width)).map { $0.sizeThatFits(ProposedViewSize(width: $1, height: nil)).height }
        return CGSize(width: width, height: heights.max() ?? 0)
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX
        for (view, width) in zip(subviews, widths(bounds.width)) {
            view.place(at: CGPoint(x: x, y: bounds.minY), proposal: ProposedViewSize(width: width, height: bounds.height))
            x += width + 16
        }
    }
}
