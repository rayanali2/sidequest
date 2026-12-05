import Foundation

/// How a request proves who is asking.
public enum Credential: Equatable, Sendable {
    /// A Supabase access token.
    case bearer(String)
    /// A seeded test persona. Only a DEBUG backend with dev auth on accepts it.
    case devUser(String)
}

/// Supplies the credential for each call. `refreshed()` is asked once after an UNAUTHENTICATED answer
/// (the token expired mid-run); returning nil means the person has to sign in again.
public protocol CredentialProvider: Sendable {
    func current() async -> Credential?
    func refreshed() async -> Credential?
}

public struct StaticCredentials: CredentialProvider {
    let credential: Credential?
    public init(_ credential: Credential?) { self.credential = credential }
    public func current() async -> Credential? { credential }
    public func refreshed() async -> Credential? { nil }
}

/// The Requester app's view of the OneAway API. One method per endpoint; every failure is an `APIError`.
public struct APIClient: Sendable {
    public let baseURL: URL
    let session: URLSession
    let credentials: CredentialProvider

    public init(baseURL: URL, credentials: CredentialProvider, session: URLSession = .shared) {
        self.baseURL = baseURL
        self.credentials = credentials
        self.session = session
    }

    // MARK: Me and friends

    public func me() async throws -> Me { try await get("me") }
    public func friends() async throws -> [Friendship] { try await get("friends") }
    public func createFriendInvite() async throws -> FriendInvite { try await post("invites/friend") }
    public func confirmFriend(_ id: Int) async throws -> Friendship { try await post("friends/\(id)/confirm") }

    /// Ignore a pending request or remove a friend. Routing through them stops at once.
    public func removeFriend(_ id: Int) async throws {
        var request = URLRequest(url: url("friends/\(id)"))
        request.httpMethod = "DELETE"
        let _: Nothing = try await send(request)
    }

    // MARK: Quests

    public func splitPreview(rewardCents: Int, currency: String) async throws -> Split {
        try await get("quests/split-preview", query: ["reward_cents": String(rewardCents), "currency": currency])
    }

    public func quests() async throws -> [Quest] { try await get("quests") }
    public func quest(_ id: UUID) async throws -> Quest { try await get("quests/\(id.apiString)") }
    public func createQuest(_ draft: QuestDraft) async throws -> Quest { try await post("quests", body: draft) }
    /// The one button. Safe to call twice: the second call returns the running quest.
    public func run(_ id: UUID) async throws -> Quest { try await post("quests/\(id.apiString)/run") }
    public func cancel(_ id: UUID) async throws -> Quest { try await post("quests/\(id.apiString)/cancel") }

    /// A new time, place or call link, before check-in. A Helper who already said yes is asked again.
    public func reschedule(_ id: UUID, _ changes: Reschedule) async throws -> Quest {
        try await post("quests/\(id.apiString)/reschedule", body: changes)
    }
    public func scoutLink(_ id: UUID) async throws -> ScoutLink { try await post("quests/\(id.apiString)/scout-link") }
    public func receipt(_ id: UUID) async throws -> Receipt { try await get("quests/\(id.apiString)/receipt") }

    // MARK: Payment (Stripe test mode)

    public func payment(_ id: UUID) async throws -> Payment { try await get("quests/\(id.apiString)/payment") }

    /// Creates the card hold and returns its client secret for PaymentSheet. With `testCard`
    /// (e.g. "pm_card_visa") the server confirms it with that Stripe test card instead.
    public func preparePayment(_ id: UUID, testCard: String? = nil) async throws -> Payment {
        struct Body: Encodable { let testCard: String? }
        return try await post("quests/\(id.apiString)/payment", body: Body(testCard: testCard))
    }

    // MARK: Check-in and completion

    public func checkinCode(_ id: UUID) async throws -> CheckinCode { try await post("quests/\(id.apiString)/checkin-code") }

    public func confirm(_ id: UUID, done: Bool = true, note: String? = nil) async throws -> ConfirmResult {
        struct Body: Encodable { let done: Bool; let note: String? }
        return try await post("quests/\(id.apiString)/confirm", body: Body(done: done, note: note))
    }

    // MARK: Timeline

    public func events(_ id: UUID, after: Int = 0) async throws -> EventPage {
        try await get("quests/\(id.apiString)/events", query: ["after": String(after)])
    }

    /// The live stream. EventSource-style: the quest's viewer token travels in the URL, and
    /// `Last-Event-ID` resumes after a drop without missing or repeating an event.
    public func eventStreamRequest(_ id: UUID, viewerToken: String, lastEventID: Int) -> URLRequest {
        var request = URLRequest(url: url("quests/\(id.apiString)/events/stream", query: ["token": viewerToken]))
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        // The server sends a heartbeat every 15 s; 40 s of silence means the connection is dead.
        request.timeoutInterval = 40
        if lastEventID > 0 { request.setValue(String(lastEventID), forHTTPHeaderField: "Last-Event-ID") }
        return request
    }

    // MARK: Plumbing

    func url(_ path: String, query: [String: String] = [:]) -> URL {
        var components = URLComponents(url: baseURL.appendingPathComponent("api/\(path)"), resolvingAgainstBaseURL: false)!
        if !query.isEmpty {
            components.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
        }
        return components.url!
    }

    func get<T: Decodable>(_ path: String, query: [String: String] = [:]) async throws -> T {
        var request = URLRequest(url: url(path, query: query))
        request.httpMethod = "GET"
        return try await send(request)
    }

    func post<T: Decodable>(_ path: String) async throws -> T {
        var request = URLRequest(url: url(path))
        request.httpMethod = "POST"
        return try await send(request)
    }

    func post<T: Decodable, B: Encodable>(_ path: String, body: B) async throws -> T {
        var request = URLRequest(url: url(path))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try OneAwayJSON.encoder().encode(body)
        return try await send(request)
    }

    private func send<T: Decodable>(_ request: URLRequest) async throws -> T {
        var (data, status) = try await perform(request, with: await credentials.current())
        if status == 401 {
            // The token expired mid-run: refresh once and retry. Still refused → sign in again.
            guard let fresh = await credentials.refreshed() else { throw APIError.from(status: status, body: data) }
            (data, status) = try await perform(request, with: fresh)
        }
        guard (200..<300).contains(status) else { throw APIError.from(status: status, body: data) }
        if T.self == Nothing.self { return Nothing() as! T }  // 204: nothing to read
        do {
            return try OneAwayJSON.decoder().decode(T.self, from: data)
        } catch {
            throw APIError.decoding(error)
        }
    }

    private func perform(_ original: URLRequest, with credential: Credential?) async throws -> (Data, Int) {
        var request = original
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        switch credential {
        case .bearer(let token): request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        case .devUser(let username): request.setValue(username, forHTTPHeaderField: "X-Dev-User")
        case nil: break
        }
        do {
            let (data, response) = try await session.data(for: request)
            return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
        } catch {
            throw APIError.network(error)
        }
    }
}

/// The answer to a call that returns no body.
struct Nothing: Decodable {}

extension UUID {
    /// Django prints UUIDs in lowercase.
    var apiString: String { uuidString.lowercased() }
}
