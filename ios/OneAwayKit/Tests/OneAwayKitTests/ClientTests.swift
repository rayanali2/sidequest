import XCTest
@testable import OneAwayKit

final class ClientTests: XCTestCase {
    func testBearerTokenAndPathOnEveryCall() async throws {
        let body = try fixture("quest_completed")
        let (session, key) = StubProtocol.session { _ in .init(body: body) }
        let client = APIClient(baseURL: base, credentials: StaticCredentials(.bearer("jwt-1")), session: session)
        let quest = try await client.quest(questID)
        XCTAssertEqual(quest.status, .completed)
        let sent = try XCTUnwrap(StubProtocol.requests(key).first)
        XCTAssertEqual(sent.value(forHTTPHeaderField: "Authorization"), "Bearer jwt-1")
        XCTAssertEqual(sent.url?.path, "/api/quests/2939a96e-ac44-4688-b35a-cad16c5279b9")
        XCTAssertNil(sent.value(forHTTPHeaderField: "X-Dev-User"))
    }

    func testDevUserHeaderForSeededPersonas() async throws {
        let body = try fixture("me")
        let (session, key) = StubProtocol.session { _ in .init(body: body) }
        let client = APIClient(baseURL: base, credentials: StaticCredentials(.devUser("demo_rayan")), session: session)
        _ = try await client.me()
        let sent = try XCTUnwrap(StubProtocol.requests(key).first)
        XCTAssertEqual(sent.value(forHTTPHeaderField: "X-Dev-User"), "demo_rayan")
        XCTAssertNil(sent.value(forHTTPHeaderField: "Authorization"))
    }

    func testExpiredTokenIsRefreshedOnceAndTheCallRetried() async throws {
        let ok = try fixture("me")
        let expired = Data(#"{"error":{"code":"UNAUTHENTICATED","message":"Your session expired.","fields":{}}}"#.utf8)
        let (session, key) = StubProtocol.session { request in
            request.value(forHTTPHeaderField: "Authorization") == "Bearer fresh" ? .init(body: ok) : .init(status: 401, body: expired)
        }
        let credentials = RotatingCredentials(stale: .bearer("stale"), fresh: .bearer("fresh"))
        let me = try await APIClient(baseURL: base, credentials: credentials, session: session).me()
        XCTAssertEqual(me.displayName, "Rayan")
        XCTAssertEqual(credentials.refreshes, 1)
        XCTAssertEqual(StubProtocol.requests(key).count, 2)
    }

    func testWhenRefreshFailsThePersonMustSignInAgain() async throws {
        let expired = Data(#"{"error":{"code":"UNAUTHENTICATED","message":"Your session expired.","fields":{}}}"#.utf8)
        let (session, key) = StubProtocol.session { _ in .init(status: 401, body: expired) }
        let credentials = RotatingCredentials(stale: .bearer("stale"), fresh: nil)
        do {
            _ = try await APIClient(baseURL: base, credentials: credentials, session: session).me()
            XCTFail("expected an error")
        } catch let error as APIError {
            XCTAssertEqual(error.code, .unauthenticated)
            XCTAssertEqual(error.message, "Your session expired.")
        }
        XCTAssertEqual(StubProtocol.requests(key).count, 1)  // no retry storm
    }

    func testTheErrorEnvelopeBecomesOneError() async throws {
        let cases: [(String, Int, APIError.Code)] = [
            ("error_validation", 400, .validationError), ("error_conflict", 409, .invalidTransition),
            ("error_forbidden", 403, .permissionDenied),
        ]
        for (name, status, code) in cases {
            let body = try fixture(name)
            let (session, _) = StubProtocol.session { _ in .init(status: status, body: body) }
            let client = APIClient(baseURL: base, credentials: StaticCredentials(nil), session: session)
            do {
                _ = try await client.createQuest(QuestDraft(ask: ""))
                XCTFail("expected an error")
            } catch let error as APIError {
                XCTAssertEqual(error.code, code, name)
                XCTAssertEqual(error.status, status)
                XCTAssertFalse(error.message.isEmpty)
                if code == .validationError { XCTAssertEqual(error.fields["ask"], ["This field may not be blank."]) }
            }
        }
    }

    func testScreeningRejectionKeepsQuestMastersReason() async throws {
        let body = Data(#"{"error":{"code":"SCREENING_REJECTED","message":"OneAway doesn't help locate people.","fields":{}}}"#.utf8)
        let (session, _) = StubProtocol.session { _ in .init(status: 422, body: body) }
        let client = APIClient(baseURL: base, credentials: StaticCredentials(nil), session: session)
        do {
            _ = try await client.createQuest(QuestDraft(ask: "Find where my ex lives"))
            XCTFail("expected an error")
        } catch let error as APIError {
            XCTAssertEqual(error.code, .screeningRejected)
            XCTAssertEqual(error.localizedDescription, "OneAway doesn't help locate people.")
        }
    }

    func testOfflineAnHtmlErrorPageAndAnUnreadableBodyAreAllUsable() async throws {
        let (offline, _) = StubProtocol.session { _ in .init(error: URLError(.notConnectedToInternet)) }
        let (html, _) = StubProtocol.session { _ in .init(status: 502, body: Data("<html>Bad gateway</html>".utf8)) }
        let (garbled, _) = StubProtocol.session { _ in .init(body: Data(#"{"nope":true}"#.utf8)) }
        let expected: [(URLSession, APIError.Code)] = [(offline, .network), (html, .serverError), (garbled, .decoding)]
        for (session, code) in expected {
            do {
                _ = try await APIClient(baseURL: base, credentials: StaticCredentials(nil), session: session).me()
                XCTFail("expected an error")
            } catch let error as APIError {
                XCTAssertEqual(error.code, code)
                XCTAssertFalse(error.message.isEmpty)
            }
        }
    }

    func testRescheduleSendsOnlyWhatChangedAndRemoveFriendNeedsNoBody() async throws {
        let quest = try fixture("quest_accepted")
        let (session, key) = StubProtocol.session { request in
            request.httpMethod == "DELETE" ? .init(status: 204) : .init(body: quest)
        }
        let client = APIClient(baseURL: base, credentials: StaticCredentials(.bearer("t")), session: session)
        _ = try await client.reschedule(questID, Reschedule(location: "Front desk"))
        try await client.removeFriend(7)
        let sent = StubProtocol.requests(key)
        XCTAssertEqual(sent.map { $0.url!.path }, ["/api/quests/\(questID.apiString)/reschedule", "/api/friends/7"])
        XCTAssertEqual(sent.map { $0.httpMethod }, ["POST", "DELETE"])
        let body = try XCTUnwrap(sent[0].httpBodyStream.map { Data(reading: $0) } ?? sent[0].httpBody)
        XCTAssertEqual(try JSONSerialization.jsonObject(with: body) as? [String: String], ["location": "Front desk"])
    }

    func testCreateSendsTheDraftAndRunConfirmAndPaymentHitTheirPaths() async throws {
        let quest = try fixture("quest_created"), confirm = try fixture("confirm"), payment = try fixture("payment")
        let split = try fixture("split_preview")
        let (session, key) = StubProtocol.session { request in
            let path = request.url!.path
            let bodies = ["/confirm": confirm, "/payment": payment, "/split-preview": split]
            return .init(body: bodies.first { path.hasSuffix($0.key) }?.value ?? quest)
        }
        let client = APIClient(baseURL: base, credentials: StaticCredentials(.bearer("t")), session: session)
        var draft = QuestDraft(ask: "Intro", idempotencyKey: "tap-1")
        draft.rewardType = .cash
        draft.rewardCents = 2000
        _ = try await client.createQuest(draft)
        _ = try await client.run(questID)
        _ = try await client.confirm(questID, note: "Great chat")
        _ = try await client.preparePayment(questID, testCard: "pm_card_visa")
        _ = try await client.splitPreview(rewardCents: 2555, currency: "CAD")
        let sent = StubProtocol.requests(key)
        XCTAssertEqual(sent.map { $0.httpMethod }, ["POST", "POST", "POST", "POST", "GET"])
        XCTAssertEqual(sent.map { $0.url!.path }, [
            "/api/quests", "/api/quests/\(questID.apiString)/run", "/api/quests/\(questID.apiString)/confirm",
            "/api/quests/\(questID.apiString)/payment", "/api/quests/split-preview",
        ])
        XCTAssertEqual(sent[4].url?.query, "currency=CAD&reward_cents=2555")
    }
}
