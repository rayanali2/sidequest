import XCTest
@testable import OneAwayKit

/// The fixtures are real responses written by backend/core/test_ios_fixtures.py, which also fails
/// the backend's CI if the API's shape drifts from them. Decoding them here closes the loop.
final class ModelTests: XCTestCase {
    func testQuestThroughItsLife() throws {
        let created = try decodeFixture(Quest.self, "quest_created")
        XCTAssertEqual(created.status, .created)
        XCTAssertEqual(created.rewardType, .cash)
        XCTAssertEqual(created.split.helper.text, "$16.00 CAD")
        XCTAssertEqual(created.split.scout.text, "$4.00 CAD")
        XCTAssertTrue(created.split.simulated)
        XCTAssertNil(created.meetup)
        XCTAssertFalse(created.viewerToken.isEmpty)

        let accepted = try decodeFixture(Quest.self, "quest_accepted")
        XCTAssertEqual(accepted.status, .accepted)
        XCTAssertTrue(accepted.needsCheckin)
        XCTAssertFalse(accepted.canConfirm)
        XCTAssertEqual(accepted.deadline?.step, .checkin)
        XCTAssertEqual(accepted.meetup?.helper.displayName, "Runbo Li")
        XCTAssertNotNil(accepted.meetup?.brief?.brief)

        let done = try decodeFixture(Quest.self, "quest_completed")
        XCTAssertEqual(done.status, .completed)
        XCTAssertTrue(done.status.isFinal)
        XCTAssertEqual(done.payment.shares.map(\.amountCents), [1600, 400])
        XCTAssertEqual(done.meetup?.requesterConfirmed, true)
        XCTAssertNotNil(done.meetup?.checkedInAt)
        XCTAssertTrue(try decodeFixture([Quest].self, "quests_list").contains { $0.id == done.id })
    }

    func testDatesKeepTheirMicroseconds() throws {
        let date = try XCTUnwrap(OneAwayJSON.parseDate("2026-12-05T16:24:15.852538Z"))
        XCTAssertEqual(date.timeIntervalSince1970, 1_796_487_855.852, accuracy: 0.001)
        XCTAssertNotNil(OneAwayJSON.parseDate("2026-12-05T16:24:15Z"))
        XCTAssertNil(OneAwayJSON.parseDate("yesterday"))
    }

    func testEventsAndTheirData() throws {
        let page = try decodeFixture(EventPage.self, "events_page")
        XCTAssertTrue(page.done)
        XCTAssertEqual(page.questStatus, .completed)
        XCTAssertEqual(page.lastId, page.events.last?.id)
        let picked = try XCTUnwrap(page.events.first { $0.type == "scout_picked" })
        XCTAssertEqual(picked.data.scout?.displayName, "Rythm Panchal")
        XCTAssertEqual(picked.data.ranked?.count, 2)
        let accepted = try XCTUnwrap(page.events.first { $0.type == "route_accepted" })
        XCTAssertEqual(accepted.data.helper?.displayName, "Runbo Li")
        XCTAssertEqual(accepted.data.standIn, false)
        XCTAssertEqual(page.events.first { $0.type == "quest_checked_in" }?.data.method, "PIN")
        XCTAssertEqual(page.events.first { $0.type == "reward_allocated" }?.data.helperCents, 1600)
    }

    func testReceipt() throws {
        let receipt = try decodeFixture(Receipt.self, "receipt")
        XCTAssertEqual(receipt.outcome.status, .completed)
        XCTAssertEqual(receipt.path.requester.displayName, "Rayan")
        XCTAssertEqual(receipt.path.scout?.displayName, "Rythm Panchal")
        XCTAssertEqual(receipt.path.helper?.title, "CEO")
        XCTAssertEqual(receipt.path.helper?.accepted, true)
        XCTAssertNil(receipt.path.scout?.accepted)  // only Helpers are asked
        XCTAssertEqual(receipt.path.helper?.choice, "SUGGESTED")
        XCTAssertEqual(receipt.vouch?.text, "Runbo Li fits")
        XCTAssertEqual(receipt.evidence.checkinMethod, "PIN")
        XCTAssertTrue(receipt.reward.allocated && receipt.reward.simulated)
        XCTAssertEqual(receipt.reward.shares.count, 2)
        XCTAssertFalse(receipt.standInUsed)
        XCTAssertFalse(receipt.summary.text.isEmpty)
    }

    func testTheSmallerShapes() throws {
        XCTAssertEqual(try decodeFixture(Me.self, "me").displayName, "Rayan")
        XCTAssertEqual(try decodeFixture(Split.self, "split_preview").helperCents, 2044)  // $25.55 → 20.44 / 5.11
        XCTAssertEqual(try decodeFixture(Split.self, "split_preview").scoutCents, 511)
        let code = try decodeFixture(CheckinCode.self, "checkin_code")
        XCTAssertEqual(code.pin.count, 6)
        XCTAssertEqual(code.ttlSeconds, 60)
        XCTAssertTrue(code.url.path.hasPrefix("/c/"))
        XCTAssertEqual(try decodeFixture(ConfirmResult.self, "confirm").status, .completed)
        XCTAssertEqual(try decodeFixture(ScoutLink.self, "scout_link").scout.displayName, "Rythm Panchal")
        let payment = try decodeFixture(Payment.self, "payment")
        XCTAssertFalse(payment.required || payment.blocksRun)
        XCTAssertNil(payment.clientSecret)
        let friends = try decodeFixture([Friendship].self, "friends")
        XCTAssertEqual(friends.filter(\.canScoutForMe).count, 2)
        XCTAssertEqual(try decodeFixture(Friendship.self, "friendship_pending").status, .pending)
        XCTAssertEqual(try decodeFixture(Friendship.self, "friendship_confirmed").status, .confirmed)
        XCTAssertTrue(try decodeFixture(FriendInvite.self, "friend_invite").url.absoluteString.contains("/invite/"))
    }

    func testAStandInsShareIsWithheldAndANoShowDeadlineIsNamed() throws {
        let share = Data(#"{"role":"SCOUT","amount_cents":400,"currency":"CAD","simulated":true,"status":"WITHHELD","transfer_id":null,"label":"Scout share: $4.00 CAD · not given, an AI stand-in answered"}"#.utf8)
        XCTAssertEqual(try OneAwayJSON.decoder().decode(Share.self, from: share).status, .withheld)
        let deadline = Data(#"{"step":"NO_SHOW","due_at":"2026-12-05T18:00:00Z"}"#.utf8)
        XCTAssertEqual(try OneAwayJSON.decoder().decode(Deadline.self, from: deadline).waitingFor, "Expires if nobody checks in")
    }

    func testAValueThisBuildDoesntKnowNeverCrashes() throws {
        let json = Data(#"{"status":"PAUSED_BY_ADMIN","requester_confirmed":true,"helper_confirmed":false}"#.utf8)
        XCTAssertEqual(try OneAwayJSON.decoder().decode(ConfirmResult.self, from: json).status, .unknown)
        let odd = Data(#"{"id":9,"type":"brand_new_step","timestamp":"2026-12-05T16:24:15Z","data":"not an object"}"#.utf8)
        let event = try OneAwayJSON.decoder().decode(QuestEvent.self, from: odd)
        XCTAssertEqual(event.data, .empty)
        XCTAssertEqual(event.actorKind, .unknown)
    }

    func testMoneyIsIntegerCents() {
        XCTAssertEqual(Money(cents: 1600, currency: "CAD").text, "$16.00 CAD")
        XCTAssertEqual(Money(cents: 5, currency: "CAD").text, "$0.05 CAD")
        XCTAssertEqual(Money(cents: 123_456_789, currency: "USD").text, "$1,234,567.89 USD")
        XCTAssertEqual(Money.cents(fromTyped: "20"), 2000)
        XCTAssertEqual(Money.cents(fromTyped: "$25.55"), 2555)
        XCTAssertEqual(Money.cents(fromTyped: "25.5"), 2550)
        XCTAssertEqual(Money.cents(fromTyped: "0.07"), 7)
        XCTAssertEqual(Money.cents(fromTyped: "1,000"), 100_000)
        for bad in ["", "abc", "1.234", "-5", "1.2.3", "$"] { XCTAssertNil(Money.cents(fromTyped: bad), bad) }
    }

    func testSplitPreviewMatchesTheServerToTheCent() throws {
        let server = try decodeFixture(Split.self, "split_preview")  // $25.55
        XCTAssertEqual(Split.preview(totalCents: 2555, currency: "CAD"), server)
        for cents in [1, 5, 99, 2000, 2555, 99_999] {
            let split = Split.preview(totalCents: cents, currency: "CAD")
            XCTAssertEqual(split.helperCents + split.scoutCents, cents)
        }
        XCTAssertEqual(Split.preview(totalCents: 99, currency: "CAD").scoutCents, 19)  // rounded down
        XCTAssertEqual(Split.preview(totalCents: 2000, currency: "CAD").helper.text, "$16.00 CAD")
    }

    func testDeadlineCountsDownFromTheServersTime() {
        let due = Date(timeIntervalSince1970: 1_000_000)
        let deadline = Deadline(step: .scout, dueAt: due)
        XCTAssertEqual(deadline.countdown(at: due.addingTimeInterval(-83)), "1:23")
        XCTAssertEqual(deadline.countdown(at: due.addingTimeInterval(-0.4)), "0:01")
        XCTAssertEqual(deadline.countdown(at: due.addingTimeInterval(30)), "0:00")
        XCTAssertEqual(deadline.waitingFor, "Waiting for the Scout")
    }

    func testDraftEncodesSnakeCaseCents() throws {
        var draft = QuestDraft(ask: "Intro to a founder", idempotencyKey: "k1")
        draft.rewardType = .cash
        draft.rewardCents = 2000
        draft.durationMinutes = 10
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: OneAwayJSON.encoder().encode(draft)) as? [String: Any])
        XCTAssertEqual(json["reward_cents"] as? Int, 2000)
        XCTAssertEqual(json["reward_type"] as? String, "CASH")
        XCTAssertEqual(json["idempotency_key"] as? String, "k1")
        XCTAssertEqual(json["duration_minutes"] as? Int, 10)
        XCTAssertEqual(json["mode"] as? String, "IRL")
        XCTAssertNil(json["window_start"])
    }
}
