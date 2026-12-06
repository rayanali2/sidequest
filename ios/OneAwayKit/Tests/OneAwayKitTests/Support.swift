import Foundation
import XCTest
@testable import OneAwayKit

func fixture(_ name: String) throws -> Data {
    let url = try XCTUnwrap(Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures"))
    return try Data(contentsOf: url)
}

func decodeFixture<T: Decodable>(_ type: T.Type, _ name: String) throws -> T {
    try OneAwayJSON.decoder().decode(T.self, from: fixture(name))
}

/// Answers requests from a script, and records what was sent. Each test gets its own session.
final class StubProtocol: URLProtocol, @unchecked Sendable {
    struct Reply {
        var status = 200
        var body = Data()
        var chunks: [Data]? = nil  // for streams: sent one by one
        var error: URLError? = nil
    }

    private static let lock = NSLock()
    nonisolated(unsafe) private static var handlers: [String: (URLRequest) -> Reply] = [:]
    nonisolated(unsafe) private static var seen: [String: [URLRequest]] = [:]

    static func session(_ handler: @escaping (URLRequest) -> Reply) -> (URLSession, String) {
        let key = UUID().uuidString
        lock.withLock { handlers[key] = handler }
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        config.httpAdditionalHeaders = ["X-Stub": key]
        return (URLSession(configuration: config), key)
    }

    static func requests(_ key: String) -> [URLRequest] { lock.withLock { seen[key] ?? [] } }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let key = request.value(forHTTPHeaderField: "X-Stub") ?? ""
        let handler = StubProtocol.lock.withLock { () -> ((URLRequest) -> Reply)? in
            StubProtocol.seen[key, default: []].append(request)
            return StubProtocol.handlers[key]
        }
        let reply = handler?(request) ?? Reply(status: 500)
        if let error = reply.error {
            client?.urlProtocol(self, didFailWithError: error)
            return
        }
        let response = HTTPURLResponse(url: request.url!, statusCode: reply.status, httpVersion: "HTTP/1.1", headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        for chunk in reply.chunks ?? [reply.body] { client?.urlProtocol(self, didLoad: chunk) }
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

/// A credential that expires: `current` is the stale one, `refreshed` hands out the next (or nil).
final class RotatingCredentials: CredentialProvider, @unchecked Sendable {
    private let lock = NSLock()
    private var stale: Credential?
    private var fresh: Credential?
    private(set) var refreshes = 0

    init(stale: Credential?, fresh: Credential?) {
        self.stale = stale
        self.fresh = fresh
    }

    func current() async -> Credential? { lock.withLock { stale } }
    func refreshed() async -> Credential? {
        lock.withLock {
            refreshes += 1
            stale = fresh
            return fresh
        }
    }
}

extension Data {
    /// URLProtocol hands a request's body over as a stream.
    init(reading stream: InputStream) {
        self.init()
        stream.open()
        defer { stream.close() }
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 { break }
            append(buffer, count: count)
        }
    }
}

let base = URL(string: "https://api.oneaway.test")!
let questID = UUID(uuidString: "2939A96E-AC44-4688-B35A-CAD16C5279B9")!

func sse(_ id: Int, _ type: String, standIn: Bool = false) -> String {
    let kind = standIn ? "STAND_IN" : "HUMAN"
    let data = #"{"id":\#(id),"type":"\#(type)","actor":"Adarsh","actor_kind":"\#(kind)","reference":"","summary":"s\#(id)","timestamp":"2026-12-05T16:24:15.858585Z","data":{"stand_in":\#(standIn)}}"#
    return "id: \(id)\nevent: \(type)\ndata: \(data)\n\n"
}
