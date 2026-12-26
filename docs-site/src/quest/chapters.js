// Each checkpoint introduces a single new rule and carries the earlier choices forward.
export const chapters = [
  {
    title: 'Genesis',
    topic: 'World initialization',
    intro:
      'A sanctuary hangs above the clouds. Before anyone can enter, the world needs a scene and a clock.',
    goal: 'Start the world with zero actors. Watch the gate wake up.',
    button: 'Initialize world',
    file: 'EmberSanctum',
    result: 'The world is running. Its placement list is empty, so the gate glows but nobody has spawned.',
  },
  {
    title: 'Awakening',
    topic: 'Gameplay controllers',
    intro: 'The Wanderer needs a controller to own their attributes. Choose how much health they start with.',
    goal: 'Spawn the Wanderer and check the new health bar.',
    button: 'Spawn Wanderer',
    file: 'Vitals',
    rule: ['health', 'Starting health', 80, 160, 10, 100, ' HP'],
    result: 'The controller owns Health and MaxHealth. Both start at the value you chose.',
  },
  {
    title: 'First steps',
    topic: 'Inputs & abilities',
    intro:
      'Movement starts with an ability. UGAS grants a movement tag while the game advances the character using Speed.',
    goal: 'Grant Move, then tap the glowing marker or walk there with WASD.',
    button: 'Grant Move',
    file: 'WandererStats',
    rule: ['speed', 'Movement speed', 3, 7, 0.5, 4, ' m/s'],
    result: 'The movement input activated GA_Move. Its tag let the Wanderer cross the floor.',
  },
  {
    title: 'Vitality',
    topic: 'Base & current values',
    intro:
      'Give the Wanderer a burst of speed. A timed effect changes the current value while preserving the base.',
    goal: 'Apply Haste and move. Watch Speed return to its base when the effect expires.',
    button: 'Apply Haste',
    file: 'GE_Haste',
    rule: ['haste', 'Speed multiplier', 1.25, 2, 0.25, 1.5, '×'],
    result: 'Haste expired. Current Speed now matches its base again.',
  },
  {
    title: 'Discovery',
    topic: 'Range & targeting',
    intro:
      'An object can own a controller too. Add a crystal, then use a targeted ability to awaken it from within reach.',
    goal: 'Place the crystal and select it to approach and attune.',
    button: 'Place crystal',
    file: 'GA_Attune',
    rule: ['reach', 'Interaction range', 1.4, 3, 0.2, 2, ' m'],
    result: 'GA_Attune passed its range check. The crystal now holds the State.Attuned tag.',
  },
  {
    title: 'Arcana',
    topic: 'Resources & effects',
    intro: 'Mana starts empty. A waystone can refill it by applying an instant effect to the Wanderer.',
    goal: 'Place the waystone and draw mana from it.',
    button: 'Place waystone',
    file: 'GE_Charge',
    rule: ['charge', 'Mana per charge', 20, 60, 10, 40, ' MP'],
    result: 'The effect changed Mana instantly. The controller clamps it at MaxMana.',
  },
  {
    title: 'Belongings',
    topic: 'Inventory integration',
    intro:
      'The game owns the backpack. A UGAS interaction unlocks the chest before the game transfers its contents.',
    goal: 'Place the reliquary and open it. Inspect the items in your pack.',
    button: 'Place chest',
    file: 'GA_Open',
    rule: ['potions', 'Elixirs in chest', 2, 5, 1, 3, ''],
    host: true,
    result: 'Emberbrand and the elixirs are in your pack. Carrying a sword alone grants no skill.',
  },
  {
    title: 'Armament',
    topic: 'Granted abilities',
    intro:
      'Equipping Emberbrand applies a persistent effect. It increases weapon damage and grants Flame Strike for as long as the sword is equipped.',
    goal: 'Equip the sword. Take it off to see the skill disappear, then put it back on.',
    button: 'Equip Emberbrand',
    file: 'GE_Emberbrand',
    rule: ['bonus', 'Sword bonus', 10, 50, 5, 25, '%'],
    result: 'The sword is equipped again. Its effect owns both the damage bonus and the ability grant.',
  },
  {
    title: 'First contact',
    topic: 'Teams & affiliations',
    intro: 'Teams define who counts as hostile. A mark can only land on a controller from an opposing team.',
    goal: 'Summon the Guardian and mark it. The mark reveals your target.',
    button: 'Summon Guardian',
    file: 'GA_Mark',
    rule: ['sight', 'Mark range', 2, 7, 0.5, 4, ' m'],
    result: 'UGAS confirmed a hostile target in range and granted State.Marked to the Guardian.',
  },
  {
    title: 'Combat',
    topic: 'Damage & death tags',
    intro:
      'Damage reads the attacker’s current WeaponDamage. When Health reaches zero the game applies State.Dead, blocking further actions.',
    goal: 'Start the duel. Tap the Guardian to approach and strike, or press Space repeatedly.',
    button: 'Start duel',
    file: 'WandererStats',
    rule: ['damage', 'Base damage', 12, 25, 1, 16, ' HP'],
    result: 'The Guardian fell. Inspect the events to see the damage and the death tag.',
  },
  {
    title: 'Recovery',
    topic: 'Healing & limits',
    intro:
      'Start wounded for practice. A ruby elixir activates Restoration, which adds Health up to MaxHealth. A successful heal consumes one elixir.',
    goal: 'Use one elixir to heal the Wanderer.',
    button: 'Drink elixir',
    file: 'GE_Restore',
    rule: ['healing', 'Health restored', 20, 80, 5, 45, ' HP'],
    result: 'Health rose by the amount that fit below the cap. Your remaining elixirs stay in the pack.',
  },
  {
    title: 'Mastery',
    topic: 'Costs & cooldowns',
    intro:
      'Dash grants a brief dodge. Flame Strike hits one foe. Whirlwind hits every hostile within its radius. Each skill spends mana and starts a cooldown.',
    goal: 'Start at full health and mana. Use all three skills. Mana regenerates between casts.',
    button: 'Begin practice',
    file: 'GE_WhirlwindCooldown',
    rule: ['cooldown', 'Whirlwind cooldown', 2, 6, 0.5, 3, ' s'],
    result: 'You activated all three skills. Reusing one too early fails the cooldown check.',
  },
  {
    title: 'Adversity',
    topic: 'Immunity & blocking tags',
    intro:
      'The Oracle attacks at range and blocks physical damage. Its bolts briefly slow you. Flame Strike bypasses physical immunity.',
    goal: 'Defeat both foes. Select the Oracle, then use Flame Strike. Heal or dodge when needed.',
    button: 'Start encounter',
    file: 'GE_Slow',
    rule: ['slow', 'Slow duration', 1, 4, 0.5, 2, ' s'],
    result:
      'You defeated both foes. Fire bypasses the Oracle’s physical immunity. Slow wears off on its own timer.',
  },
  {
    title: 'Ascension',
    topic: 'Stacking modifiers',
    intro:
      'Each rune adds weapon damage. Two parallel effects can coexist. The sword multiplies the new total after those additions.',
    goal: 'Socket two runes and compare base damage with current damage.',
    button: 'Socket rune',
    file: 'GE_Rune',
    rule: ['rune', 'Damage per rune', 2, 8, 1, 4, ' HP'],
    result: 'Two runes now share the stack limit. The base attribute stays intact under all three modifiers.',
  },
  {
    title: 'The Sentinel',
    topic: 'Elite encounter',
    intro:
      'The Sentinel strikes a marked circle after a wind-up. Leave the circle or dash through the impact. Combine your upgraded skills to win.',
    goal: 'Defeat the Sentinel. Keep an eye on mana, cooldowns and the red warning circle.',
    button: 'Challenge Sentinel',
    file: 'Sentinel',
    rule: ['boss', 'Sentinel health', 160, 360, 20, 240, ' HP'],
    result: 'The Sentinel has fallen. Your rules, inputs and combat results are ready to examine.',
  },
  {
    title: 'Beyond',
    topic: 'Replay & export',
    intro:
      'The sanctuary is yours. Try another encounter, inspect the active rules or replay your fight from the same starting state.',
    goal: 'Choose an opponent. Each fight refills health, mana and elixirs. Export your rules and inputs at any time.',
    button: 'New encounter',
    file: 'EmberSanctum',
    result: 'Free play is open. Choose your next encounter or revisit an earlier chapter.',
  },
]
export const defaults = Object.fromEntries(
  chapters.filter((c) => c.rule).map(({ rule }) => [rule[0], rule[5]]),
)
export const skills = {
  interact: ['E', 'Interact', 'hand'],
  attack: ['Space', 'Attack', 'sword'],
  heal: ['R', 'Restore', 'heart-pulse'],
  dash: ['Shift', 'Dash', 'wind'],
  flame: ['Q', 'Flame', 'flame'],
  spin: ['F', 'Whirlwind', 'tornado'],
}
export const labels = {
  hero: 'Wanderer',
  guardian: 'Guardian',
  oracle: 'Oracle',
  sentinel: 'Sentinel',
  quartz: 'Crystal',
  beacon: 'Waystone',
  coffer: 'Reliquary',
  marker: 'Walk here',
}
