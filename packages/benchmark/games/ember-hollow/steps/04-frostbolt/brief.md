Please give the hero a frost bolt, `GA_Frostbolt`, the cold twin of the firebolt.

- Every character gets a movement speed attribute, `MoveSpeed`, 5 by default.
- The frost bolt is cast at an enemy up to 15 away, like the firebolt. It costs 15 mana, has its own 4 second cooldown, and hits for 8 damage.
- It chills the target: `State.Debuff.Chilled` for 3 seconds, and the target's `MoveSpeed` is 40% lower while chilled (5 becomes 3). It goes back to normal when the chill ends.
- Frost and fire cancel each other out on the same target. A frost bolt on a burning target puts the burn out and does not chill it. A firebolt on a chilled target removes the chill and does not set it on fire. The bolt's hit damage lands either way.
- The firebolt and the frost bolt share nothing but the mana: casting one never puts the other on cooldown.
- Like the firebolt, it can't be cast while blocking or staggered.

Everything else stays as it is.
