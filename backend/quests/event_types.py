"""Every Event type the timeline, receipt, stage view and /metrics understand (SID-39).

record_event() refuses unknown types, so a typo can't silently drop a step from the timeline.
The enum is published in contract/openapi.yaml as `EventType`.
"""

from django.db import models


class EventType(models.TextChoices):
    # Quest lifecycle (written by quests.state.transition)
    QUEST_CREATED = "quest_created"
    QUEST_SCOUTING = "quest_scouting"
    QUEST_VOUCHED = "quest_vouched"
    QUEST_ACCEPTED = "quest_accepted"
    QUEST_CHECKED_IN = "quest_checked_in"
    QUEST_COMPLETED = "quest_completed"
    QUEST_CANCELLED = "quest_cancelled"
    QUEST_EXPIRED = "quest_expired"
    # Route lifecycle (written by quests.state.transition_route)
    ROUTE_PENDING = "route_pending"
    ROUTE_VOUCHED = "route_vouched"
    ROUTE_FORWARDED = "route_forwarded"
    ROUTE_ACCEPTED = "route_accepted"
    ROUTE_DECLINED = "route_declined"
    ROUTE_ESCALATED = "route_escalated"
    ROUTE_EXPIRED = "route_expired"
    # Steps of the loop
    SCREENED = "screened"
    SCOUT_PICKED = "scout_picked"
    DISPATCHED = "dispatched"
    INVITE_SENT = "invite_sent"
    SEND_FAILED = "send_failed"
    SCOUT_OPENED = "scout_opened"
    HELPER_OPENED = "helper_opened"
    OPTED_OUT = "opted_out"
    MEETUP_BRIEF = "meetup_brief"
    RESCHEDULED = "rescheduled"
    NOTIFIED = "notified"
    STEP_TIMED_OUT = "step_timed_out"
    VOUCH_CHECKED = "vouch_checked"
    CHECKED_IN = "checked_in"
    CONFIRMED = "confirmed"
    STAND_IN_REPLY = "stand_in_reply"
    TAKEOVER = "takeover"
    NO_FIT = "no_fit"
    OUTCOME_SUMMARY = "outcome_summary"
    # Money (Stripe test mode + ledger)
    PAYMENT_AUTHORIZED = "payment_authorized"
    PAYMENT_CAPTURED = "payment_captured"
    PAYMENT_RELEASED = "payment_released"
    PAYMENT_FAILED = "payment_failed"
    REWARD_ALLOCATED = "reward_allocated"
    REWARD_VOIDED = "reward_voided"
    REWARD_TRANSFERRED = "reward_transferred"
    REWARD_UNCLAIMED = "reward_unclaimed"
    REWARD_TRANSFER_FAILED = "reward_transfer_failed"
    # AI and system
    AI_CALL = "ai_call"
    AI_FALLBACK_USED = "ai_fallback_used"
    AGENT_STEP = "agent_step"
    ENRICHMENT_BATCH = "enrichment_batch"
