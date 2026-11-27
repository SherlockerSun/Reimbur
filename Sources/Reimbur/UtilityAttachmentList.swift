import SwiftUI
import AppKit

struct UtilityAttachmentList: View {
    let files: [URL]
    var move: (URL, Int) -> Void
    var remove: (URL) -> Void
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Namespace private var listSpace
    @FocusState private var focusedHandle: URL?
    @GestureState private var draggingHandle = false
    @State private var drag: Reorder?
    @State private var scrollAssist = AttachmentScrollAssist()
    private let rowHeight: CGFloat = 34

    private struct Reorder {
        let file: URL
        let source: Int
        let gripOffset: CGFloat
        var top: CGFloat
        var destination: Int
        var settling = false

        func slot(for index: Int) -> Int {
            if index == source { return destination }
            if source < index && index <= destination { return index - 1 }
            if destination <= index && index < source { return index + 1 }
            return index
        }
    }

    var body: some View {
        ZStack(alignment: .top) {
            ForEach(Array(files.enumerated()), id: \.element) { index, file in
                let lifted = drag?.file == file
                let slot = drag?.slot(for: index) ?? index
                row(file, slot: slot, lifted: lifted)
                    .offset(y: CGFloat(slot) * rowHeight)
                    .animation(lifted ? nil : motion, value: slot)
                    .offset(y: lifted ? (drag?.top ?? 0) - CGFloat(slot) * rowHeight : 0)
                    .zIndex(lifted ? 1 : 0)
            }
        }
        .frame(height: CGFloat(files.count) * rowHeight, alignment: .top)
        .coordinateSpace(name: listSpace)
        .background {
            AttachmentScrollAnchor(assist: scrollAssist)
        }
        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 8))
        .clipShape(RoundedRectangle(cornerRadius: 8))
        .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.ink.opacity(0.12)).allowsHitTesting(false) }
        .onChange(of: draggingHandle) { _, active in
            if !active, drag?.settling == false { finish(commit: false) }
        }
        .onDisappear { scrollAssist.stop() }
    }

    private var motion: Animation? { reduceMotion ? nil : .easeOut(duration: 0.18) }

    private func row(_ file: URL, slot: Int, lifted: Bool) -> some View {
        HStack(spacing: 10) {
            Text("\(slot + 1)").monospacedDigit().foregroundStyle(Palette.muted).frame(width: 27)
            Text(file.lastPathComponent).lineLimit(1).truncationMode(.middle).help(file.path)
            Spacer(minLength: 6)
            Button {} label: { grip }
                .buttonStyle(.plain)
                .focused($focusedHandle, equals: file)
                .onMoveCommand { direction in
                    if direction == .up { nudge(file, by: -1) }
                    if direction == .down { nudge(file, by: 1) }
                }
                .highPriorityGesture(dragGesture(for: file))
                .disabled(files.count < 2)
                .help("拖动调整顺序，或聚焦后按 ↑ / ↓")
                .accessibilityLabel("调整顺序：\(file.lastPathComponent)")
                .accessibilityValue("第 \(slot + 1) 项，共 \(files.count) 项")
                .accessibilityAdjustableAction { direction in
                    switch direction {
                    case .increment: nudge(file, by: 1)
                    case .decrement: nudge(file, by: -1)
                    @unknown default: break
                    }
                }
            Button { withAnimation(motion) { remove(file) } } label: { icon("trash") }
                .buttonStyle(.plain).disabled(drag != nil)
                .help("移除附件").accessibilityLabel("移除附件：\(file.lastPathComponent)")
        }
        .font(.system(size: 12)).padding(.horizontal, 8).frame(height: rowHeight)
        .background(lifted ? Palette.accent.opacity(0.11) : .clear)
        .background(lifted ? .white : Palette.canvas)
        .overlay(alignment: .bottom) {
            if slot < files.count - 1 { Divider() }
        }
        .shadow(color: lifted && !reduceMotion ? .black.opacity(0.16) : .clear, radius: 5, y: 2)
    }

    private func icon(_ symbol: String) -> some View {
        Image(systemName: symbol).frame(width: 26, height: 26).contentShape(Rectangle())
    }

    private var grip: some View {
        VStack(spacing: 2) {
            ForEach(0..<3) { _ in
                HStack(spacing: 2) { Circle().frame(width: 3, height: 3); Circle().frame(width: 3, height: 3) }
            }
        }.foregroundStyle(Palette.muted).frame(width: 26, height: 26).contentShape(Rectangle())
    }

    private func nudge(_ file: URL, by offset: Int) {
        guard drag == nil, let index = files.firstIndex(of: file), files.indices.contains(index + offset) else { return }
        withAnimation(motion) { move(file, index + offset) }
    }

    private func dragGesture(for file: URL) -> some Gesture {
        DragGesture(minimumDistance: 3, coordinateSpace: .named(listSpace))
            .updating($draggingHandle) { _, active, _ in active = true }
            .onChanged { value in
                guard enabled else { return }
                if drag == nil, let index = files.firstIndex(of: file), files.count > 1 {
                    let top = CGFloat(index) * rowHeight
                    drag = Reorder(file: file, source: index, gripOffset: value.startLocation.y - top, top: top, destination: index)
                    scrollAssist.start { updateDrag(file, pointerY: $0) }
                }
                scrollAssist.track(value.location)
                updateDrag(file, pointerY: value.location.y)
            }
            .onEnded { value in
                guard drag?.file == file else { return }
                updateDrag(file, pointerY: value.location.y)
                finish(commit: true)
            }
    }

    private func updateDrag(_ file: URL, pointerY: CGFloat) {
        guard var active = drag, active.file == file, !active.settling else { return }
        active.top = min(max(0, pointerY - active.gripOffset), CGFloat(files.count - 1) * rowHeight)
        active.destination = Int((active.top / rowHeight).rounded())
        drag = active
    }

    private func finish(commit: Bool) {
        scrollAssist.stop()
        guard var active = drag, !active.settling else { return }
        if !commit { active.destination = active.source }
        active.settling = true
        active.top = CGFloat(active.destination) * rowHeight
        let destination = active.destination
        let file = active.file
        withAnimation(motion) { drag = active } completion: {
            if commit { move(file, destination) }
            drag = nil
        }
    }
}

@MainActor
private final class AttachmentScrollAssist {
    weak var anchor: NSView?
    private var timer: Timer?
    private var locationInWindow: CGPoint?

    func start(update: @escaping (CGFloat) -> Void) {
        stop()
        let timer = Timer(timeInterval: 1.0 / 60, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick(update) }
        }
        self.timer = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    func stop() {
        timer?.invalidate()
        timer = nil
        locationInWindow = nil
    }

    func track(_ point: CGPoint) {
        locationInWindow = anchor?.convert(point, to: nil)
    }

    private func tick(_ update: (CGFloat) -> Void) {
        guard let anchor, let location = locationInWindow, let scroll = anchor.enclosingScrollView else { return }
        let clip = scroll.contentView
        let point = clip.convert(location, from: nil)
        let bounds = clip.bounds
        guard point.x >= bounds.minX - 32, point.x <= bounds.maxX + 32 else { return }
        let y = clip.isFlipped ? point.y - bounds.minY : bounds.maxY - point.y
        let edge: CGFloat = 26
        let up = min(1, max(0, (edge - y) / edge))
        let down = min(1, max(0, (y - (bounds.height - edge)) / edge))
        let delta = (down - up) * 9
        guard delta != 0 else { return }
        let next = NSPoint(x: bounds.minX, y: bounds.minY + (clip.isFlipped ? delta : -delta))
        let proposed = clip.constrainBoundsRect(NSRect(origin: next, size: bounds.size)).origin
        guard proposed.y != bounds.minY else { return }
        clip.scroll(to: proposed)
        scroll.reflectScrolledClipView(clip)
        update(anchor.convert(location, from: nil).y)
    }
}

private struct AttachmentScrollAnchor: NSViewRepresentable {
    let assist: AttachmentScrollAssist

    func makeNSView(context: Context) -> NSView { AnchorView() }
    func updateNSView(_ view: NSView, context: Context) { assist.anchor = view }

    private final class AnchorView: NSView {
        override var isFlipped: Bool { true }
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
    }
}
