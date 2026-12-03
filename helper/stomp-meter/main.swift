// stomp-meter: the HX Stomp's input levels, every channel, for StompDesk's meters.
//
// Chrome opens at most two channels of an audio input, and the HX Stomp's dry guitar comes on its
// USB channels 5/6 (measured on a unit). This program opens all of them through Core Audio and sends each channel's peak
// and RMS about 30 times a second over a WebSocket on 127.0.0.1, which the app reads when it runs.
// Nothing is recorded or kept: only the two numbers per channel leave the program.
//
//   swiftc -O helper/stomp-meter/main.swift -o helper/stomp-meter/stomp-meter
//   helper/stomp-meter/stomp-meter                 (the HX Stomp, port 7425)
//   helper/stomp-meter/stomp-meter --list          (input devices)
//   helper/stomp-meter/stomp-meter --device "MacBook" --port 7425
//
// The first run asks for microphone access for the terminal that starts it.
//
// Messages (JSON text):
//   {"t":"hello","device":"HX Stomp","channels":8,"rate":48000}   on connect and whenever the device changes
//   {"t":"levels","peak":[...],"rms":[...]}                        linear, 0..1 (and above when the input clips)
//   {"t":"waiting","device":"HX Stomp"}                            while the device isn't there

import AVFoundation
import CoreAudio
import Foundation
import Network

// ---------------------------------------------------------------- arguments
var deviceName = "HX Stomp"
var port: UInt16 = 7425
var listOnly = false
var demo = false
var extraOrigins: [String] = []
/** Where the app is published (Vercel project stomp-desk); other hosts need --allow-origin. */
let publishedOrigins = ["https://stomp-desk.vercel.app"]
do {
    var it = CommandLine.arguments.dropFirst().makeIterator()
    while let a = it.next() {
        switch a {
        case "--device": deviceName = it.next() ?? deviceName
        case "--port": port = UInt16(it.next() ?? "") ?? port
        case "--allow-origin": if let o = it.next() { extraOrigins.append(o) }
        case "--list": listOnly = true
        case "--demo": demo = true
        case "-h", "--help":
            print("uso: stomp-meter [--device NOME] [--port 7425] [--allow-origin https://...] [--list] [--demo]\n  --demo  sem áudio: 8 canais inventados, uma palhetada a cada 2 s nos canais 5/6 e a saída em 1/2")
            exit(0)
        default:
            FileHandle.standardError.write("argumento desconhecido: \(a)\n".data(using: .utf8)!)
            exit(2)
        }
    }
}

func log(_ s: String) {
    let f = DateFormatter(); f.dateFormat = "HH:mm:ss"
    print("[\(f.string(from: Date()))] \(s)")
    fflush(stdout)
}

// ---------------------------------------------------------------- Core Audio devices
struct InputDevice { let id: AudioDeviceID; let name: String; let channels: Int }

func inputDevices() -> [InputDevice] {
    var addr = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyDevices, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size) == noErr else { return [] }
    var ids = [AudioDeviceID](repeating: 0, count: Int(size) / MemoryLayout<AudioDeviceID>.size)
    guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size, &ids) == noErr else { return [] }
    return ids.compactMap { id in
        var nameAddr = AudioObjectPropertyAddress(mSelector: kAudioObjectPropertyName, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        var name: Unmanaged<CFString>?
        var nsize = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        guard AudioObjectGetPropertyData(id, &nameAddr, 0, nil, &nsize, &name) == noErr, let n = name?.takeRetainedValue() else { return nil }
        var cfgAddr = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyStreamConfiguration, mScope: kAudioObjectPropertyScopeInput, mElement: kAudioObjectPropertyElementMain)
        var csize: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(id, &cfgAddr, 0, nil, &csize) == noErr, csize > 0 else { return nil }
        let raw = UnsafeMutableRawPointer.allocate(byteCount: Int(csize), alignment: MemoryLayout<AudioBufferList>.alignment)
        defer { raw.deallocate() }
        guard AudioObjectGetPropertyData(id, &cfgAddr, 0, nil, &csize, raw) == noErr else { return nil }
        let list = UnsafeMutableAudioBufferListPointer(raw.assumingMemoryBound(to: AudioBufferList.self))
        let ch = list.reduce(0) { $0 + Int($1.mNumberChannels) }
        return ch > 0 ? InputDevice(id: id, name: n as String, channels: ch) : nil
    }
}

func findDevice() -> InputDevice? {
    inputDevices().first { $0.name.range(of: deviceName, options: .caseInsensitive) != nil }
}

if listOnly {
    for d in inputDevices() { print("\(d.channels) canais  \(d.name)") }
    exit(0)
}

// ---------------------------------------------------------------- levels
final class Levels {
    private let lock = NSLock()
    private var peak: [Float] = []
    private var sum: [Double] = []
    private var count = 0

    func reset(_ n: Int) { lock.lock(); peak = .init(repeating: 0, count: n); sum = .init(repeating: 0, count: n); count = 0; lock.unlock() }

    func add(_ buf: AVAudioPCMBuffer) {
        guard let data = buf.floatChannelData else { return }
        let frames = Int(buf.frameLength), n = Int(buf.format.channelCount)
        let stride = buf.stride
        lock.lock(); defer { lock.unlock() }
        if peak.count != n { peak = .init(repeating: 0, count: n); sum = .init(repeating: 0, count: n); count = 0 }
        for c in 0..<n {
            // deinterleaved: one pointer a channel; interleaved: one pointer, stride = channels
            let p = buf.format.isInterleaved ? data[0] + c : data[c]
            var pk = peak[c], s = 0.0
            for i in 0..<frames {
                let x = p[i * stride]
                let a = abs(x)
                if a > pk { pk = a }
                s += Double(x * x)
            }
            peak[c] = pk; sum[c] += s
        }
        count += frames
    }

    /** Peak and RMS of each channel since the last take. */
    func take() -> ([Float], [Float])? {
        lock.lock(); defer { lock.unlock() }
        guard count > 0 else { return nil }
        let rms = sum.map { Float(($0 / Double(count)).squareRoot()) }
        let out = (peak, rms)
        peak = .init(repeating: 0, count: peak.count); sum = .init(repeating: 0, count: sum.count); count = 0
        return out
    }
}

// ---------------------------------------------------------------- WebSocket server (127.0.0.1 only)
final class Server {
    private var listener: NWListener?
    private var clients: [ObjectIdentifier: NWConnection] = [:]
    private let q = DispatchQueue(label: "stomp-meter.ws")
    var hello: String = #"{"t":"waiting"}"#

    /** Pages from this machine (the dev server, a local build), the published app and any origin given with --allow-origin. */
    static func allowed(_ origin: String?) -> Bool {
        guard let o = origin, let u = URL(string: o), let h = u.host else { return true }   // no Origin: not a browser page
        if ["localhost", "127.0.0.1", "[::1]", "::1"].contains(h) || h.hasSuffix(".localhost") { return true }
        return publishedOrigins.contains(o) || extraOrigins.contains(o)
    }

    func start() throws {
        let ws = NWProtocolWebSocket.Options()
        ws.autoReplyPing = true
        ws.setClientRequestHandler(q) { _, headers in
            let origin = headers.first { $0.name.lowercased() == "origin" }?.value
            if Server.allowed(origin) { return .init(status: .accept, subprotocol: nil) }
            log("recusado: página de \(origin ?? "?")")
            return .init(status: .reject, subprotocol: nil)
        }
        let params = NWParameters.tcp
        params.defaultProtocolStack.applicationProtocols.insert(ws, at: 0)
        params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!)
        params.allowLocalEndpointReuse = true
        let l = try NWListener(using: params)
        l.newConnectionHandler = { [weak self] c in self?.accept(c) }
        l.stateUpdateHandler = { s in
            if case .failed(let e) = s { log("o servidor parou: \(e)"); exit(1) }
            if case .ready = s { log("ouvindo em ws://127.0.0.1:\(port)") }
        }
        l.start(queue: q)
        listener = l
    }

    private func accept(_ c: NWConnection) {
        let key = ObjectIdentifier(c)
        c.stateUpdateHandler = { [weak self] s in
            guard let self else { return }
            switch s {
            case .ready:
                self.clients[key] = c
                log("app conectado (\(self.clients.count))")
                self.send(self.hello, to: c)
                self.receive(c)
            case .failed, .cancelled:
                if self.clients.removeValue(forKey: key) != nil { log("app desconectado (\(self.clients.count))") }
            default: break
            }
        }
        c.start(queue: q)
    }

    private func receive(_ c: NWConnection) {
        c.receiveMessage { [weak self] _, _, _, err in
            if err != nil { c.cancel(); return }
            self?.receive(c)          // the app sends nothing; this only notices a close
        }
    }

    private func send(_ text: String, to c: NWConnection) {
        let meta = NWProtocolWebSocket.Metadata(opcode: .text)
        let ctx = NWConnection.ContentContext(identifier: "t", metadata: [meta])
        c.send(content: text.data(using: .utf8), contentContext: ctx, isComplete: true, completion: .contentProcessed { e in if e != nil { c.cancel() } })
    }

    func broadcast(_ text: String) { q.async { for c in self.clients.values { self.send(text, to: c) } } }
    func setHello(_ text: String) { q.async { self.hello = text; for c in self.clients.values { self.send(text, to: c) } } }
    var hasClients: Bool { q.sync { !clients.isEmpty } }
}

// ---------------------------------------------------------------- audio
final class Meter {
    let levels = Levels()
    let server: Server
    private var engine: AVAudioEngine?
    private var current: InputDevice?
    private var changed: NSObjectProtocol?

    init(server: Server) { self.server = server }

    func json(_ xs: [Float]) -> String { "[" + xs.map { String(format: "%.6f", $0) }.joined(separator: ",") + "]" }

    /** Open the device if it is there and not open yet; close when it went away. */
    func check() {
        let found = findDevice()
        if let cur = current, found?.id != cur.id {
            log("\(cur.name) saiu")
            stop()
        }
        guard current == nil else { return }
        guard let d = found else {
            server.setHello(#"{"t":"waiting","device":"\#(deviceName)"}"#)
            return
        }
        do { try open(d) } catch { log("não abriu \(d.name): \(error)"); stop() }
    }

    private func open(_ d: InputDevice) throws {
        let e = AVAudioEngine()
        let input = e.inputNode
        guard let au = input.audioUnit else { throw NSError(domain: "stomp-meter", code: 1) }
        var id = d.id
        let st = AudioUnitSetProperty(au, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global, 0, &id, UInt32(MemoryLayout<AudioDeviceID>.size))
        guard st == noErr else { throw NSError(domain: "stomp-meter", code: Int(st), userInfo: [NSLocalizedDescriptionKey: "CurrentDevice \(st)"]) }
        let fmt = input.inputFormat(forBus: 0)
        guard fmt.channelCount > 0 else { throw NSError(domain: "stomp-meter", code: 2, userInfo: [NSLocalizedDescriptionKey: "sem canais (permissão de microfone?)"]) }
        levels.reset(Int(fmt.channelCount))
        input.installTap(onBus: 0, bufferSize: 1024, format: fmt) { [weak self] buf, _ in self?.levels.add(buf) }
        // Pointing the input unit at a device raises this too, once the engine runs: reopen only when the
        // engine stopped or the device now has another channel count, or it would reopen forever.
        changed = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: e, queue: .main) { [weak self, weak e] _ in
            guard let self, let e else { return }
            let now = e.inputNode.inputFormat(forBus: 0)
            if e.isRunning && now.channelCount == fmt.channelCount && now.sampleRate == fmt.sampleRate { return }
            log("a configuração de áudio mudou (\(now.channelCount) canais a \(Int(now.sampleRate)) Hz): reabrindo")
            self.stop()
        }
        e.prepare()
        try e.start()
        engine = e; current = d
        log("aberto: \(d.name), \(fmt.channelCount) canais a \(Int(fmt.sampleRate)) Hz")
        let name = d.name.replacingOccurrences(of: "\"", with: "'")
        server.setHello(#"{"t":"hello","device":"\#(name)","channels":\#(fmt.channelCount),"rate":\#(Int(fmt.sampleRate))}"#)
    }

    func stop() {
        if let e = engine {
            e.inputNode.removeTap(onBus: 0)
            e.stop()
        }
        if let c = changed { NotificationCenter.default.removeObserver(c) }
        engine = nil; current = nil; changed = nil
    }

    func tick() {
        guard current != nil, let (pk, rms) = levels.take() else { return }
        server.broadcast(#"{"t":"levels","peak":\#(json(pk)),"rms":\#(json(rms))}"#)
    }
}

// ---------------------------------------------------------------- demo: a made-up HX Stomp, for testing without one
if demo {
    let server = Server()
    do { try server.start() } catch { log("não deu para abrir a porta \(port): \(error)"); exit(1) }
    server.setHello(#"{"t":"hello","device":"HX Stomp (demo)","channels":8,"rate":48000}"#)
    log("modo demo: 8 canais inventados")
    let t0 = Date()
    Timer.scheduledTimer(withTimeInterval: 1.0 / 30, repeats: true) { _ in
        let t = Date().timeIntervalSince(t0).truncatingRemainder(dividingBy: 2)
        let pluck = Float(0.25 * exp(-t * 2.5))                       // the guitar: -12 dBFS, dying away
        var peak = [Float](repeating: 0.0005, count: 8), rms = [Float](repeating: 0.0002, count: 8)
        peak[4] = pluck; rms[4] = pluck * 0.3; peak[5] = pluck; rms[5] = pluck * 0.3
        peak[0] = min(1, pluck * 2.2); peak[1] = min(1, pluck * 2.0)  // the preset's output, louder
        rms[0] = peak[0] * 0.35; rms[1] = peak[1] * 0.35
        let j = { (xs: [Float]) in "[" + xs.map { String(format: "%.6f", $0) }.joined(separator: ",") + "]" }
        server.broadcast(#"{"t":"levels","peak":\#(j(peak)),"rms":\#(j(rms))}"#)
    }
    signal(SIGINT) { _ in exit(0) }
    RunLoop.main.run()
}

// ---------------------------------------------------------------- main
switch AVCaptureDevice.authorizationStatus(for: .audio) {
case .denied, .restricted:
    log("Sem permissão de microfone para este terminal: Ajustes do Sistema > Privacidade e Segurança > Microfone.")
    exit(1)
case .notDetermined:
    let s = DispatchSemaphore(value: 0)
    AVCaptureDevice.requestAccess(for: .audio) { ok in if !ok { log("permissão de microfone negada"); exit(1) }; s.signal() }
    s.wait()
default: break
}

let server = Server()
do { try server.start() } catch { log("não deu para abrir a porta \(port): \(error)"); exit(1) }
let meter = Meter(server: server)
log("procurando \"\(deviceName)\"…")
meter.check()
Timer.scheduledTimer(withTimeInterval: 1.0 / 30, repeats: true) { _ in meter.tick() }
Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { _ in meter.check() }
signal(SIGINT) { _ in exit(0) }
RunLoop.main.run()
