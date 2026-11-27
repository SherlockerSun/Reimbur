import Foundation

/// Read named parts of an Office ZIP without extracting its paths to disk.
struct OfficePackage {
    var url: URL

    func read(_ part: String) throws -> Data {
        guard let data = try read(part, optional: false) else { throw readError(part) }
        return data
    }

    func xml(_ part: String) throws -> XMLDocument {
        guard let document = try xml(part, optional: false) else { throw readError(part) }
        return document
    }

    func xml(_ part: String, optional: Bool) throws -> XMLDocument? {
        guard let bytes = try read(part, optional: optional) else { return nil }
        guard let source = String(data: bytes, encoding: .utf8), !source.contains("<!DOCTYPE") else {
            throw readError(part)
        }
        do { return try XMLDocument(data: bytes, options: [.nodeLoadExternalEntitiesNever]) }
        catch { throw readError(part) }
    }

    private func read(_ part: String, optional: Bool) throws -> Data? {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/unzip")
        process.arguments = ["-p", url.path, part.replacingOccurrences(of: "[", with: "[[]")]
        let output = Pipe()
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        process.standardInput = FileHandle.nullDevice
        try process.run()
        var result = Data()
        while let chunk = try output.fileHandleForReading.read(upToCount: 64 * 1024), !chunk.isEmpty {
            if result.count + chunk.count > 64 * 1024 * 1024 {
                process.terminate()
                process.waitUntilExit()
                throw ReimburError("「\(url.lastPathComponent)」的内部文件过大：\(part)")
            }
            result.append(chunk)
        }
        process.waitUntilExit()
        if optional && process.terminationStatus == 11 { return nil }
        guard process.terminationStatus == 0, !result.isEmpty else { throw readError(part) }
        return result
    }

    private func readError(_ part: String) -> ReimburError {
        ReimburError("无法读取「\(url.lastPathComponent)」中的 \(part)，请检查文件格式。")
    }

    static func write(to destination: URL, copying original: URL? = nil, contents: (URL) throws -> Void) throws {
        let fm = FileManager.default
        let staging = fm.temporaryDirectory.appendingPathComponent("Reimbur-office-\(UUID())")
        let package = staging.appendingPathComponent("package")
        try fm.createDirectory(at: package, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: staging) }
        try contents(package)
        let archive = staging.appendingPathComponent("office.zip")
        if let original { try fm.copyItem(at: original.resolvingSymlinksInPath(), to: archive) }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/zip")
        process.currentDirectoryURL = package
        process.arguments = ["-q", "-r", archive.path, "."]
        process.standardError = FileHandle.nullDevice
        try process.run()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else { throw ReimburError("文档打包失败，原有文件未被覆盖。") }
        try Data(contentsOf: archive, options: .mappedIfSafe).write(to: destination, options: .atomic)
    }
}
