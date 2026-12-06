import XCTest
@testable import OneAwayKit

final class StreamParsingTests: XCTestCase {
    func lines(_ text: String) -> [String] {
        var splitter = LineSplitter()
        return Array(text.utf8).compactMap { splitter.feed($0) }
    }

    func testBlankLinesSurviveAndCarriageReturnsDont() {
        XCTAssertEqual(lines("id: 1\r\ndata: x\r\n\r\n: ping\n\n"), ["id: 1", "data: x", "", ": ping", ""])
    }

    func testMessagesHeartbeatsAndTheEndMarker() {
        var parser = SSEParser()
        let text = "retry: 2000\n\n: ping\n\n" + sse(4, "scout_picked") + "event: end\ndata: {\"quest_status\":\"COMPLETED\"}\n\n"
        let messages = lines(text).compactMap { parser.feed($0) }
        XCTAssertEqual(messages.map(\.event), ["scout_picked", "end"])
        XCTAssertEqual(messages[0].id, "4")
        XCTAssertTrue(messages[0].data.hasPrefix(#"{"id":4"#))
        XCTAssertNil(messages[1].id)  // an id never leaks into the next message
    }

    func testMultiLineDataAndFieldsWithoutASpace() {
        var parser = SSEParser()
        let messages = ["data:one", "data: two", ""].compactMap { parser.feed($0) }
        XCTAssertEqual(messages, [SSEMessage(id: nil, event: "message", data: "one\ntwo")])
    }
}

final class TimelineTests: XCTestCase {
    func event(_ id: Int, _ type: String, standIn: Bool = false) -> QuestEvent {
        QuestEvent(id: id, type: type, actor: "Adarsh", actorKind: standIn ? .standIn : .human, summary: "s\(id)")
    }

    func testReconnectsNeverDuplicateOrReorder() {
        var timeline = Timeline()
        XCTAssertTrue(timeline.merge([event(3, "dispatched"), event(1, "quest_created")]))
        XCTAssertTrue(timeline.merge([event(2, "scout_picked"), event(3, "dispatched")]))  // 3 replayed
        XCTAssertFalse(timeline.merge([event(1, "quest_created")]))
        XCTAssertEqual(timeline.events.map(\.id), [1, 2, 3])
        XCTAssertEqual(timeline.lastEventID, 3)
        XCTAssertEqual(timeline.rows.map(\.title), ["Quest created", "Scout picked", "Sent to the Scout"])
    }

    func testStandInRowsAreBadgedAndATakeoverShowsBoth() {
        var timeline = Timeline()
        timeline.merge([event(1, "route_vouched", standIn: true), event(2, "stand_in_reply", standIn: true), event(3, "takeover")])
        XCTAssertEqual(timeline.rows.map(\.byStandIn), [true, true, false])
        XCTAssertEqual(timeline.rows.map(\.title), ["Scout vouched", "AI stand-in answered", "Answered in person"])
        let flagged = QuestEvent(id: 4, type: "invite_sent", actorKind: .system, data: try! OneAwayJSON.decoder().decode(EventData.self, from: Data(#"{"stand_in":true}"#.utf8)))
        XCTAssertTrue(flagged.byStandIn)  // the server's flag counts even when the actor is "system"
    }

    func testStatusBookkeepingReroutesAndUnknownSteps() {
        var timeline = Timeline()
        XCTAssertNil(timeline.status)
        timeline.merge([
            event(1, "quest_scouting"), event(2, "ai_call"), event(3, "route_declined"), event(4, "scout_picked"),
            event(5, "brand_new_step"), event(6, "quest_expired"),
        ])
        XCTAssertEqual(timeline.status, .expired)
        XCTAssertEqual(timeline.rows.map(\.title), ["Trying another Scout", "Scout picked", "Brand new step", "Expired"])
        XCTAssertEqual(timeline.rows.last?.weight, .ending)
        XCTAssertEqual(timeline.rows.first?.detail, "s3")  // the server's words, not ours
    }

    func testTheScoutIsDoneOnceTheInviteIsForwardedUntilTheHelperSaysNo() {
        var timeline = Timeline()
        XCTAssertFalse(timeline.scoutIsDone)
        timeline.merge([event(1, "scout_picked"), event(2, "dispatched"), event(3, "route_vouched")])
        XCTAssertFalse(timeline.scoutIsDone)  // vouched, not sent on yet: the Scout still has a step
        timeline.merge([event(4, "route_forwarded"), event(5, "invite_sent"), event(6, "ai_call")])
        XCTAssertTrue(timeline.scoutIsDone)
        timeline.merge([event(7, "route_pending")])  // the Helper said no: back to the Scout
        XCTAssertFalse(timeline.scoutIsDone)
        timeline.merge([event(8, "route_vouched"), event(9, "route_forwarded"), event(10, "route_accepted"), event(11, "rescheduled")])
        XCTAssertTrue(timeline.scoutIsDone)  // a reschedule asks the Helper again, not the Scout
    }

    func testAllFixtureEventsMapToRowsInOrder() throws {
        var timeline = Timeline()
        timeline.merge(try decodeFixture(EventPage.self, "events_page").events)
        let titles = timeline.rows.map(\.title)
        for step in ["Scout picked", "Sent to the Scout", "Scout vouched", "Helper accepted", "Checked in", "Completed", "Reward split"] {
            XCTAssertTrue(titles.contains(step), step)
        }
        XCTAssertEqual(timeline.status, .completed)
        XCTAssertEqual(timeline.rows.map(\.id), timeline.rows.map(\.id).sorted())
    }

    func testPolicyBacksOffThenPollsThenTriesTheStreamAgain() {
        var policy = FeedPolicy()
        XCTAssertEqual(policy.streamFailed(), 1)
        XCTAssertEqual(policy.streamFailed(), 2)
        XCTAssertEqual(policy.mode, .streaming)
        XCTAssertEqual(policy.streamFailed(), 0)
        XCTAssertEqual(policy.mode, .polling)
        for _ in 0..<14 { policy.polled() }
        XCTAssertEqual(policy.mode, .polling)
        policy.polled()  // 30 s of polling
        XCTAssertEqual(policy.mode, .streaming)
        XCTAssertEqual(policy.streamFailed(), 0)  // still broken: straight back to polling
        XCTAssertEqual(policy.mode, .polling)
        var healthy = FeedPolicy()
        _ = healthy.streamFailed()
        healthy.streamDelivered()
        XCTAssertEqual(healthy.failures, 0)
    }
}

final class LiveFeedTests: XCTestCase {
    func collect(_ stream: AsyncStream<FeedUpdate>) async -> [FeedUpdate] {
        var updates: [FeedUpdate] = []
        for await update in stream { updates.append(update) }
        return updates
    }

    func ids(_ updates: [FeedUpdate]) -> [Int] {
        updates.flatMap { update -> [Int] in
            if case .events(let events) = update { return events.map(\.id) }
            return []
        }
    }

    func testStreamDropsThenResumesFromTheLastEventWithNoGapOrRepeat() async throws {
        let counter = Counter()
        let (session, key) = StubProtocol.session { request in
            let attempt = counter.next()
            if attempt == 1 { return .init(chunks: [Data((sse(1, "quest_created") + sse(2, "scout_picked")).utf8)]) }
            XCTAssertEqual(request.value(forHTTPHeaderField: "Last-Event-ID"), "2")
            return .init(chunks: [Data((sse(3, "dispatched") + "event: end\ndata: {}\n\n").utf8)])
        }
        let client = APIClient(baseURL: base, credentials: StaticCredentials(nil), session: session)
        let updates = await collect(client.liveEvents(questID, viewerToken: "vt", sleep: { _ in }))
        XCTAssertEqual(ids(updates), [1, 2, 3])
        XCTAssertEqual(updates.last, .finished)
        let sent = StubProtocol.requests(key)
        XCTAssertEqual(sent.count, 2)
        XCTAssertEqual(sent[0].url?.query, "token=vt")
        XCTAssertNil(sent[0].value(forHTTPHeaderField: "Last-Event-ID"))
        XCTAssertNil(sent[0].value(forHTTPHeaderField: "Authorization"))  // the viewer token is the credential
    }

    func testAfterThreeFailedConnectionsItPollsAndFinishesWhenTheServerSaysDone() async throws {
        let page = try fixture("events_page")
        let (session, key) = StubProtocol.session { request in
            request.url!.path.hasSuffix("/stream") ? .init(error: URLError(.networkConnectionLost)) : .init(body: page)
        }
        let client = APIClient(baseURL: base, credentials: StaticCredentials(.bearer("t")), session: session)
        let updates = await collect(client.liveEvents(questID, viewerToken: "vt", sleep: { _ in }))
        XCTAssertEqual(updates.filter { $0 == .connection(.reconnecting) }.count, 2)
        XCTAssertTrue(updates.contains(.connection(.polling)))
        XCTAssertEqual(ids(updates).count, 23)
        XCTAssertEqual(updates.last, .finished)
        let paths = StubProtocol.requests(key).map { $0.url!.lastPathComponent }
        XCTAssertEqual(paths, ["stream", "stream", "stream", "events"])
    }
}

final class Counter: @unchecked Sendable {
    private let lock = NSLock()
    private var value = 0
    func next() -> Int { lock.withLock { value += 1; return value } }
}
