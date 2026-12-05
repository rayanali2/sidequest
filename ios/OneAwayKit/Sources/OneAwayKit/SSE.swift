import Foundation

/// One Server-Sent Event as the API sends it: `id:`, `event:` and `data:` lines, then a blank line.
public struct SSEMessage: Equatable, Sendable {
    public var id: String?
    public var event: String
    public var data: String
}

/// Turns the stream's lines into messages. Pure, so it's tested without a network.
/// Comment lines (": ping" heartbeats) and `retry:` are skipped; several `data:` lines join with "\n".
public struct SSEParser: Sendable {
    private var id: String?
    private var event = "message"
    private var data: [String] = []

    public init() {}

    /// Feed one line (without its line ending). Returns a message when a blank line completes one.
    public mutating func feed(_ line: String) -> SSEMessage? {
        if line.isEmpty {
            defer { event = "message"; data = []; id = nil }
            return data.isEmpty ? nil : SSEMessage(id: id, event: event, data: data.joined(separator: "\n"))
        }
        if line.hasPrefix(":") { return nil }
        let field: Substring, value: Substring
        if let colon = line.firstIndex(of: ":") {
            field = line[..<colon]
            let rest = line[line.index(after: colon)...]
            value = rest.hasPrefix(" ") ? rest.dropFirst() : rest
        } else {
            (field, value) = (Substring(line), "")
        }
        switch field {
        case "id": id = String(value)
        case "event": event = String(value)
        case "data": data.append(String(value))
        default: break
        }
        return nil
    }
}

/// Splits a byte stream into lines, keeping the blank ones (URLSession's `.lines` drops them, and
/// in SSE a blank line is what ends a message). Handles "\n" and "\r\n".
public struct LineSplitter: Sendable {
    private var buffer: [UInt8] = []

    public init() {}

    public mutating func feed(_ byte: UInt8) -> String? {
        guard byte == UInt8(ascii: "\n") else {
            buffer.append(byte)
            return nil
        }
        if buffer.last == UInt8(ascii: "\r") { buffer.removeLast() }
        defer { buffer.removeAll(keepingCapacity: true) }
        return String(decoding: buffer, as: UTF8.self)
    }
}

/// What the live stream yields.
public enum StreamItem: Equatable, Sendable {
    case event(QuestEvent)
    /// The server says the quest is over and its log is complete.
    case ended
}

public extension APIClient {
    /// One connection to the live stream, from `lastEventID` onward. Finishes when the server ends it;
    /// throws when the connection drops (the caller reconnects with the last id it saw).
    func eventStream(_ id: UUID, viewerToken: String, lastEventID: Int) -> AsyncThrowingStream<StreamItem, Error> {
        let request = eventStreamRequest(id, viewerToken: viewerToken, lastEventID: lastEventID)
        let session = self.session
        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    let (bytes, response) = try await session.bytes(for: request)
                    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                    guard status == 200 else { throw APIError.from(status: status, body: Data()) }
                    var lines = LineSplitter(), parser = SSEParser()
                    let decoder = OneAwayJSON.decoder()
                    for try await byte in bytes {
                        guard let line = lines.feed(byte), let message = parser.feed(line) else { continue }
                        if message.event == "end" {
                            continuation.yield(.ended)
                            break
                        }
                        // An event this build can't read is skipped, not fatal: the rest still arrive.
                        if let event = try? decoder.decode(QuestEvent.self, from: Data(message.data.utf8)) {
                            continuation.yield(.event(event))
                        }
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: (error as? APIError) ?? APIError.network(error))
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}
