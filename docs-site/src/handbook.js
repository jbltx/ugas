import { chapters } from './quest/chapters.js'

export const paths = ['Create your hero', 'Gather equipment', 'Master combat', 'Face the Sentinel']

// Each exercise starts at its own checkpoint and describes the default rules
// unless it asks the reader to change one of them.
export const experiments = [
  [
    'EmberSanctum',
    'Initialize the world, then open Inspect rules. The empty placements list means there are no controllers ticking in the scene. The gate and weather belong to the renderer.',
  ],
  [
    'Vitals',
    'Set starting health to 120 and spawn the Wanderer. Both Health and MaxHealth start at 120. Changing the maximum later would change the cap for healing.',
  ],
  [
    'GA_Move',
    'Grant Move and tap the marker. Inspect the event log for State.Moving. The ability owns that tag for 0.15 seconds at a time. The game renews the ability while you keep moving.',
  ],
  [
    'GE_Haste',
    'With Speed 4 and the multiplier at 1.5, apply Haste. Walk immediately. Current Speed rises to 6 m/s for three seconds while the base stays at 4.',
  ],
  [
    'GA_Attune',
    'Set interaction range to 1.4 m and select the crystal. A failed range check makes the Wanderer approach. Once in range, the ability applies State.Attuned to its neutral target.',
  ],
  [
    'GE_Charge',
    'Set the charge to 50 and draw from the waystone. The target is the stone, but the effect applies to the caster. Check the Wanderer for 50 of 60 mana.',
  ],
  [
    'GA_Open',
    'Choose five elixirs and open the reliquary. UGAS grants State.Opened. The game reads the successful interaction and transfers the items to your backpack.',
  ],
  [
    'GE_Emberbrand',
    'Equip the sword, remove it, then put it back. With the default 25% bonus, damage changes from 16 to 20 while equipped. The same effect grants and removes Flame Strike.',
  ],
  [
    'GA_Mark',
    'Lower mark range to 2 m. The hero approaches the Guardian before the mark lands. Inspect the target tags to find State.Marked. Only a hostile target can pass this check.',
  ],
  [
    'GE_Hit',
    'Set base damage to 20. With the default sword, each hit deals 25, so three hits defeat the 72 HP Guardian. Open Events to check the final hit and State.Dead.',
  ],
  [
    'GE_Restore',
    'Set healing to 80. Note your missing health, then drink an elixir. Health stops at MaxHealth. Trying again at full health preserves the next elixir.',
  ],
  [
    'GA_Whirlwind',
    'Set Whirlwind’s cooldown to six seconds. Cast it near the practice target and try again after one second. Check the event log for the cooldown rejection and watch mana regenerate.',
  ],
  [
    'Oracle',
    'Target the Oracle and use Attack. Immunity.Physical blocks the hit. Flame Strike applies a separate fire effect, so it still damages the Oracle.',
  ],
  [
    'GE_Rune',
    'Socket two default runes. Each adds 4 before the sword multiplier. With 16 base damage and a 25% sword bonus the final value is (16 + 4 + 4) × 1.25 = 30.',
  ],
  [
    'GA_Quake',
    'When the red circle appears, move out or time a dash. After 1.1 seconds Quake checks the 3.25 m radius. State.Dodging blocks its damage even inside the circle.',
  ],
  [
    'EmberSanctum',
    'Replay your Sentinel fight or choose a new opponent. Export the ZIP. The rules folder holds definitions. The chapter seed, timed inputs and recent events live in journey.json. The Journey host supplies the movement and enemy logic.',
  ],
]

// Title, chapter, example definition and explanation.
export const concepts = [
  [
    'Scenes',
    1,
    'EmberSanctum',
    'A scene lists initial controller instances and their positions. The sanctuary starts empty. The host adds actors as you progress. A controller definition can supply many independent instances.',
  ],
  [
    'Controllers',
    2,
    'Wanderer',
    'The controller is the unit of gameplay state. The Wanderer owns attribute sets, granted abilities, active effects and tags. Every enemy also has its own controller.',
  ],
  [
    'Attributes',
    2,
    'Vitals',
    'An attribute has a base and a current value. Active modifiers contribute to the current value. Health uses MaxHealth as a bound, so an instant heal cannot exceed it.',
  ],
  [
    'Abilities',
    3,
    'GA_Move',
    'An ability checks activation requirements and starts a list of tasks. Move grants State.Moving until its wait task ends. The game uses that window and current Speed to update the character position.',
  ],
  [
    'Gameplay effects',
    4,
    'GE_Haste',
    'Instant effects change a base value. A timed effect such as Haste modifies the current value for a duration. Infinite effects stay active until removed.',
  ],
  [
    'Targeting and teams',
    9,
    'GA_Mark',
    'A targeted ability checks the relationship between the caster and target as well as their distance. The host supplies position anchors. The Wayfarer can mark a hostile Guardian, while the crystal interaction targets a neutral controller.',
  ],
  [
    'Tags and immunity',
    13,
    'GE_Hit',
    'Tags describe state and can prevent a rule from running. The Oracle owns Immunity.Physical. GE_Hit checks applicationBlockedTags against the recipient, so the strike can activate and still deal no damage.',
  ],
  [
    'Inventory and grants',
    8,
    'GE_Emberbrand',
    'The host tracks item counts and equipment slots. The equipped sword applies a persistent effect that grants a skill and modifies damage. Removing the effect revokes its grant.',
  ],
  [
    'Costs and cooldowns',
    12,
    'GA_FlameStrike',
    'Flame Strike spends 10 mana when activated and starts a 1.8 second cooldown. The ability references separate cost and cooldown effects. Open them in the inspector to see the modifier and duration.',
  ],
  [
    'Stacking',
    14,
    'GE_Rune',
    'RunInParallel allows two independent instances of the rune effect. Both add to WeaponDamage. Additive bonuses apply before the multiplier from Emberbrand.',
  ],
  [
    'Area effects',
    15,
    'GA_Quake',
    'The Sentinel waits before applying damage to hostile controllers in a radius. The runtime checks the anchors at impact, so moving away during the warning changes who is hit.',
  ],
  [
    'Replay and export',
    16,
    'EmberSanctum',
    'A repeatable run needs the same rules, checkpoint, host behavior and inputs. Journey records commands by simulation tick at 30 Hz. Rendering and time spent inspecting the rules do not change the command stream.',
  ],
]
export const conceptId = (title) => title.toLowerCase().replaceAll(' ', '-')
export const number = (n) => String(n).padStart(2, '0')
export function learningIndex() {
  return [
    ...chapters.map((c, i) => [
      'Chapter ' + number(i + 1),
      c.title + ' · ' + c.topic,
      'docs/#chapter-' + (i + 1),
      [c.intro, c.goal, c.file, ...experiments[i]].join(' '),
    ]),
    ...concepts.map(([title, n, file, text]) => [
      'Reference',
      title,
      'docs/reference/#' + conceptId(title),
      file + ' ' + text,
    ]),
    [
      'Agents',
      'Agent guide',
      'agents/',
      'AI playtesting validation CLI grading fixtures speed Haste prompt quickstart',
    ],
    [
      'Agents',
      'Download the Haste test',
      'agents/#playtesting',
      'headless Node.js YAML scenario grade replay',
    ],
  ]
}
