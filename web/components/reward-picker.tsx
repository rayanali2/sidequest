"use client";

import { useState } from "react";
import { TestMoney } from "@/components/test-money";
import { money } from "@/lib/quest";
import { rewardChip, rewardChoices, rewardFromDollars, splitReward } from "@/lib/reward";

/**
 * The cash reward, picked before Start, like the iOS app's: a few amounts or one typed in, and the split shown
 * before anyone is asked. Django runs only (`django-only`): the agent demo reads its reward out of the ask.
 */
export function RewardPicker({ cents, onChange, disabled = false }: { cents: number; onChange: (cents: number) => void; disabled?: boolean }) {
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState("");
  const split = splitReward(cents);
  return (
    <div className="reward-pick django-only" role="group" aria-label="Reward">
      <span className="reward-pick-label">Reward</span>
      {rewardChoices.map((choice) => (
        <button key={choice} className="preset" type="button" disabled={disabled} aria-pressed={!typing && cents === choice}
          onClick={() => { setTyping(false); onChange(choice); }}>
          {rewardChip(choice)}
        </button>
      ))}
      <button className="preset" type="button" disabled={disabled} aria-pressed={typing} onClick={() => setTyping(true)}>Other</button>
      {typing && (
        <input className="reward-pick-input" aria-label="Reward in dollars" inputMode="decimal" autoFocus disabled={disabled}
          placeholder="75" value={typed}
          onChange={(event) => { setTyped(event.target.value); const parsed = rewardFromDollars(event.target.value); if (parsed) onChange(parsed); }} />
      )}
      <p className="reward-pick-split">
        {money(split.total)}: {money(split.helper)} to the Helper, {money(split.scout)} to the Scout <TestMoney />
      </p>
    </div>
  );
}
