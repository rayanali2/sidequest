"""Typed outputs for every QuestMaster call (SID-61/63). Pydantic AI validates model output against these."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

RejectCategory = Literal[
    "illegal_or_dangerous",
    "sexual",
    "harassment",
    "locating_a_person",
    "fake_reviews",
    "academic_cheating",
    "ai_solvable",
]


class ScreenResult(BaseModel):
    allowed: bool
    category: RejectCategory | None = Field(None, description="Why it was rejected; null when allowed")
    explanation: str | None = Field(None, description="Plain-language reason shown to the Requester when rejected")
    structured_ask: str = Field(description="The ask rewritten as one clear sentence")
    qualifications: list[str] = Field(default_factory=list, description="What the Helper must be or have done")
    tags: list[str] = Field(default_factory=list, description="Lowercase keywords for matching contacts")
    off_wedge: str | None = Field(None, description="Note if it's hiring fees, high-stakes advice or paid endorsements")


class VouchCheck(BaseModel):
    fits: bool
    clarification: str | None = Field(None, description="At most one short question back to the Scout")


class MeetupBrief(BaseModel):
    brief: str
    landmark: str
    time: str


class OutcomeSummary(BaseModel):
    summary: str


class StandInScout(BaseModel):
    action: Literal["vouch", "decline"]
    contact_id: int | None = None
    vouch: str | None = Field(None, max_length=280)


class StandInHelper(BaseModel):
    action: Literal["accept", "decline"]
    message: str = Field(max_length=280)


class Evidence(BaseModel):
    type: Literal["field", "web"]
    field: str | None = None
    value: str | None = None
    url: str | None = None
    quote: str | None = None


class HelperPick(BaseModel):
    contact_id: int
    reason: str
    evidence: list[Evidence]
    confidence: Literal["high", "medium", "low"] = "medium"


class ScoutRank(BaseModel):
    scout_id: int
    reason: str
    helpers: list[HelperPick] = Field(default_factory=list, max_length=3)


class Ranking(BaseModel):
    scouts: list[ScoutRank]


class ProfileRole(BaseModel):
    title: str
    org: str
    dates: str | None = None


class ProfileSource(BaseModel):
    url: str
    title: str = ""


class PublicProfile(BaseModel):
    summary: str = Field(description="2-3 sentences of public work info only")
    roles: list[ProfileRole] = Field(default_factory=list)
    topics: list[str] = Field(default_factory=list)
    sources: list[ProfileSource] = Field(default_factory=list)
    confidence: Literal["high", "medium", "low"] = Field(description="Is this the same person as the contact?")
