import Darwin
import Foundation

let chromeDir = FileManager.default.homeDirectoryForCurrentUser
    .appendingPathComponent("Library/Application Support/Google/Chrome", isDirectory: true)
let srcFile = chromeDir.appendingPathComponent("DevToolsActivePort")
let host = ProcessInfo.processInfo.environment["CHROME_BRIDGE_HOST"] ?? "i9"
let remoteCmd = "/home/w/.local/bin/chrome-bridge-receive"
let statusPort: UInt16 = 47129
let retrySeconds: TimeInterval = 15.0
let wsRegex = try! NSRegularExpression(pattern: "^/devtools/browser/[A-Za-z0-9._-]+$")

final class BridgeState: @unchecked Sendable {
    private let lock = NSLock()
    private var _connections = 0
    private var _stopped = false
    private let stopSem = DispatchSemaphore(value: 0)
    private var stopWaiters: [UUID: DispatchSemaphore] = [:]

    var connections: Int {
        lock.lock()
        defer { lock.unlock() }
        return _connections
    }

    var isStopped: Bool {
        lock.lock()
        defer { lock.unlock() }
        return _stopped
    }

    func increment() {
        lock.lock()
        _connections += 1
        lock.unlock()
    }

    func decrement() {
        lock.lock()
        _connections = max(0, _connections - 1)
        lock.unlock()
    }

    func resetConnections() {
        lock.lock()
        _connections = 0
        lock.unlock()
    }

    func registerStopWaiter(_ sem: DispatchSemaphore) -> UUID {
        let id = UUID()
        lock.lock()
        let alreadyStopped = _stopped
        if !alreadyStopped {
            stopWaiters[id] = sem
        }
        lock.unlock()
        if alreadyStopped {
            sem.signal()
        }
        return id
    }

    func unregisterStopWaiter(_ id: UUID) {
        lock.lock()
        stopWaiters.removeValue(forKey: id)
        lock.unlock()
    }

    func stop() {
        lock.lock()
        let first = !_stopped
        _stopped = true
        let waiters = Array(stopWaiters.values)
        stopWaiters.removeAll()
        lock.unlock()
        if first {
            stopSem.signal()
        }
        for waiter in waiters {
            waiter.signal()
        }
    }

    func waitStop(timeout: TimeInterval) -> Bool {
        if isStopped { return true }
        let res = stopSem.wait(timeout: .now() + timeout)
        if res == .success {
            stopSem.signal()
            return true
        }
        return isStopped
    }
}

enum TargetRead {
    case target(UInt16, String)
    case permissionDenied
    case unavailable
}

let maxPermissionBackoff: TimeInterval = 300.0
let state = BridgeState()
let workQueue = DispatchQueue(label: "io.github.neuramance.chrome-bridge", attributes: .concurrent)

func isPermissionError(_ error: Error) -> Bool {
    let nsErr = error as NSError
    if nsErr.domain == NSCocoaErrorDomain && nsErr.code == NSFileReadNoPermissionError {
        return true
    }
    if nsErr.domain == NSPOSIXErrorDomain && (nsErr.code == Int(EPERM) || nsErr.code == Int(EACCES)) {
        return true
    }
    if let underlying = nsErr.userInfo[NSUnderlyingErrorKey] as? Error {
        return isPermissionError(underlying)
    }
    return false
}

func readTarget() -> TargetRead {
    let text: String
    do {
        text = try String(contentsOf: srcFile, encoding: .utf8)
    } catch {
        return isPermissionError(error) ? .permissionDenied : .unavailable
    }
    let lines = text.split(whereSeparator: \.isNewline)
    guard lines.count >= 2 else { return .unavailable }
    let portStr = lines[0].trimmingCharacters(in: .whitespacesAndNewlines)
    let wsPath = lines[1].trimmingCharacters(in: .whitespacesAndNewlines)
    guard let port = UInt16(portStr), port >= 1024 else { return .unavailable }
    let range = NSRange(location: 0, length: wsPath.utf16.count)
    guard wsRegex.firstMatch(in: wsPath, options: [], range: range) != nil else { return .unavailable }
    return .target(port, wsPath)
}

func connectLoopback(_ port: UInt16, timeoutSec: Int = 5) -> Int32 {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else { return -1 }
    var tv = timeval(tv_sec: timeoutSec, tv_usec: 0)
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
    setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = port.bigEndian
    addr.sin_addr.s_addr = inet_addr("127.0.0.1")
    let rc = withUnsafePointer(to: &addr) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
            Darwin.connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
        }
    }
    if rc != 0 {
        close(fd)
        return -1
    }
    var zero = timeval(tv_sec: 0, tv_usec: 0)
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &zero, socklen_t(MemoryLayout<timeval>.size))
    setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &zero, socklen_t(MemoryLayout<timeval>.size))
    return fd
}

func portListening(_ port: UInt16) -> Bool {
    let fd = connectLoopback(port, timeoutSec: 1)
    guard fd >= 0 else { return false }
    close(fd)
    return true
}

func bindLoopback(_ port: UInt16) -> (Int32, UInt16)? {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else { return nil }
    var yes: Int32 = 1
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = port.bigEndian
    addr.sin_addr.s_addr = inet_addr("127.0.0.1")
    let bound = withUnsafePointer(to: &addr) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
            Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
        }
    }
    guard bound == 0, Darwin.listen(fd, 64) == 0 else {
        close(fd)
        return nil
    }
    var actual = sockaddr_in()
    var len = socklen_t(MemoryLayout<sockaddr_in>.size)
    let got = withUnsafeMutablePointer(to: &actual) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
            Darwin.getsockname(fd, $0, &len)
        }
    }
    guard got == 0 else {
        close(fd)
        return nil
    }
    return (fd, UInt16(bigEndian: actual.sin_port))
}

func startStatusServer() -> Int32 {
    guard let (listenFd, _) = bindLoopback(statusPort) else { return -1 }
    workQueue.async {
        while !state.isStopped {
            let clientFd = Darwin.accept(listenFd, nil, nil)
            if clientFd < 0 { break }
            workQueue.async {
                defer { close(clientFd) }
                var tv = timeval(tv_sec: 1, tv_usec: 0)
                setsockopt(clientFd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
                var reqBuf = [UInt8](repeating: 0, count: 1024)
                _ = Darwin.read(clientFd, &reqBuf, reqBuf.count)
                let c = state.connections
                let body = "{\"active\": \(c > 0 ? "true" : "false"), \"connections\": \(c)}"
                let resp = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: \(body.utf8.count)\r\n\r\n\(body)"
                let bytes = Array(resp.utf8)
                _ = bytes.withUnsafeBytes { ptr in
                    Darwin.write(clientFd, ptr.baseAddress, bytes.count)
                }
            }
        }
    }
    return listenFd
}

func relayOneWay(from srcFd: Int32, to dstFd: Int32) {
    var buf = [UInt8](repeating: 0, count: 65536)
    while true {
        let n = Darwin.read(srcFd, &buf, buf.count)
        if n <= 0 { break }
        var sent = 0
        while sent < n {
            let w = buf.withUnsafeBytes { ptr in
                Darwin.write(dstFd, ptr.baseAddress!.advanced(by: sent), n - sent)
            }
            if w <= 0 { return }
            sent += w
        }
    }
    Darwin.shutdown(dstFd, SHUT_WR)
}

func startProxy(chromePort: UInt16) -> (Int32, UInt16)? {
    guard let (listenFd, boundPort) = bindLoopback(0) else { return nil }
    workQueue.async {
        while !state.isStopped {
            let clientFd = Darwin.accept(listenFd, nil, nil)
            if clientFd < 0 { break }
            workQueue.async {
                state.increment()
                defer {
                    close(clientFd)
                    state.decrement()
                }
                let upstreamFd = connectLoopback(chromePort, timeoutSec: 5)
                guard upstreamFd >= 0 else { return }
                defer { close(upstreamFd) }
                let group = DispatchGroup()
                group.enter()
                workQueue.async {
                    relayOneWay(from: clientFd, to: upstreamFd)
                    group.leave()
                }
                group.enter()
                workQueue.async {
                    relayOneWay(from: upstreamFd, to: clientFd)
                    group.leave()
                }
                group.wait()
            }
        }
    }
    return (listenFd, boundPort)
}

func waitVnode(path: String, timeout: TimeInterval?) {
    let fd = open(path, O_EVTONLY)
    if fd < 0 {
        _ = state.waitStop(timeout: timeout ?? retrySeconds)
        return
    }
    let sem = DispatchSemaphore(value: 0)
    let waiterId = state.registerStopWaiter(sem)
    defer { state.unregisterStopWaiter(waiterId) }
    let source = DispatchSource.makeFileSystemObjectSource(
        fileDescriptor: fd,
        eventMask: [.delete, .write, .extend, .rename, .attrib],
        queue: workQueue
    )
    source.setEventHandler { sem.signal() }
    source.setCancelHandler { close(fd) }
    source.resume()

    let deadline: DispatchTime = timeout.map { .now() + $0 } ?? .distantFuture
    _ = sem.wait(timeout: deadline)
    source.cancel()
}

func stopProcess(_ proc: Process, stdinPipe: Pipe) {
    try? stdinPipe.fileHandleForWriting.close()
    if !proc.isRunning { return }
    let deadline = Date().addingTimeInterval(2.0)
    while proc.isRunning && Date() < deadline {
        Thread.sleep(forTimeInterval: 0.05)
    }
    if proc.isRunning {
        proc.terminate()
        let termDeadline = Date().addingTimeInterval(2.0)
        while proc.isRunning && Date() < termDeadline {
            Thread.sleep(forTimeInterval: 0.05)
        }
    }
    if proc.isRunning {
        kill(proc.processIdentifier, SIGKILL)
        proc.waitUntilExit()
    }
}

signal(SIGPIPE, SIG_IGN)
let sigTerm = DispatchSource.makeSignalSource(signal: SIGTERM, queue: workQueue)
signal(SIGTERM, SIG_IGN)
sigTerm.setEventHandler { state.stop() }
sigTerm.resume()

let sigInt = DispatchSource.makeSignalSource(signal: SIGINT, queue: workQueue)
signal(SIGINT, SIG_IGN)
sigInt.setEventHandler { state.stop() }
sigInt.resume()

let statusFd = startStatusServer()
var permissionBackoff = retrySeconds
var loggedPermissionDenied = false

while !state.isStopped {
    if !FileManager.default.fileExists(atPath: srcFile.path) {
        let dirExists = FileManager.default.fileExists(atPath: chromeDir.path)
        let watchPath = dirExists ? chromeDir.path : FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support").path
        waitVnode(path: watchPath, timeout: dirExists ? nil : retrySeconds)
        continue
    }

    let chromePort: UInt16
    let wsPath: String
    switch readTarget() {
    case .target(let p, let w):
        permissionBackoff = retrySeconds
        loggedPermissionDenied = false
        guard portListening(p) else {
            waitVnode(path: srcFile.path, timeout: retrySeconds)
            continue
        }
        chromePort = p
        wsPath = w
    case .permissionDenied:
        if !loggedPermissionDenied {
            let msg = "chrome-bridge: permission denied reading \(srcFile.path) (grant App Data / Full Disk Access to chrome-bridge.app)\n"
            FileHandle.standardError.write(Data(msg.utf8))
            loggedPermissionDenied = true
        }
        _ = state.waitStop(timeout: permissionBackoff)
        permissionBackoff = min(permissionBackoff * 2, maxPermissionBackoff)
        continue
    case .unavailable:
        waitVnode(path: srcFile.path, timeout: retrySeconds)
        continue
    }

    guard let (proxyFd, proxyPort) = startProxy(chromePort: chromePort) else {
        _ = state.waitStop(timeout: retrySeconds)
        continue
    }

    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: "/usr/bin/ssh")
    proc.arguments = [
        "-T",
        "-o", "BatchMode=yes",
        "-o", "ControlMaster=no",
        "-o", "ControlPath=none",
        "-o", "ExitOnForwardFailure=yes",
        "-o", "ServerAliveInterval=15",
        "-o", "ServerAliveCountMax=3",
        "-o", "ConnectTimeout=10",
        "-R", "127.0.0.1:\(chromePort):127.0.0.1:\(proxyPort)",
        host,
        remoteCmd
    ]
    let stdinPipe = Pipe()
    proc.standardInput = stdinPipe
    proc.standardOutput = FileHandle.nullDevice
    proc.standardError = FileHandle.standardError

    let wakeSem = DispatchSemaphore(value: 0)
    let stopWaiterId = state.registerStopWaiter(wakeSem)
    proc.terminationHandler = { _ in wakeSem.signal() }

    do {
        try proc.run()
        let payload = Data("\(chromePort)\n\(wsPath)\n".utf8)
        try stdinPipe.fileHandleForWriting.write(contentsOf: payload)
    } catch {
        state.unregisterStopWaiter(stopWaiterId)
        stopProcess(proc, stdinPipe: stdinPipe)
        close(proxyFd)
        _ = state.waitStop(timeout: retrySeconds)
        continue
    }

    let vnodeFd = open(srcFile.path, O_EVTONLY)
    var vnodeSource: DispatchSourceFileSystemObject?
    if vnodeFd >= 0 {
        let src = DispatchSource.makeFileSystemObjectSource(
            fileDescriptor: vnodeFd,
            eventMask: [.delete, .write, .extend, .rename, .attrib],
            queue: workQueue
        )
        src.setEventHandler { wakeSem.signal() }
        src.setCancelHandler { close(vnodeFd) }
        src.resume()
        vnodeSource = src
    }

    if !state.isStopped && proc.isRunning {
        wakeSem.wait()
    }

    state.unregisterStopWaiter(stopWaiterId)
    vnodeSource?.cancel()
    let sshExited = !proc.isRunning
    stopProcess(proc, stdinPipe: stdinPipe)
    close(proxyFd)
    state.resetConnections()

    if sshExited && !state.isStopped {
        waitVnode(path: srcFile.path, timeout: retrySeconds)
    }
}

if statusFd >= 0 { close(statusFd) }
