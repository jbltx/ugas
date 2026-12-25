Build me the gameplay data for the flask belt of a hero in an action RPG, in one go, no questions. The hero drinks flasks that hold charges. The game places the hero, and when something happens it makes the hero use the matching ability on itself, so leave position and team out of the data.

- The hero starts with 60 `Life`, 10 `Mana`, 4 `LifeCharges`, 2 `ManaCharges` and 1 `RemedyCharges`. Life stays between 0 and 100. The hero holds at most 6 life charges, 3 mana charges and 2 remedy charges.
- Life flask: costs 2 life charges. The hero heals 8 Life every second for 4 seconds, the first heal one second after drinking, 4 heals in all. While it heals, the hero has the tag `State.Flask.Life` and shows the looping cue `GameplayCue.Flask.Life`, the only cue in this data. Drinking it while it still heals is refused.
- Mana flask: costs 1 mana charge. The hero gains 5 Mana every second for 3 seconds, the first one second after drinking, 3 gains in all. Each drink runs on its own timer and gives the tag `State.Flask.Mana` while it runs. At most 2 run at once: drinking a third ends the oldest at once, with no more Mana from it, and starts the new one.
- Remedy flask: costs 1 remedy charge. For 5 seconds the hero has the tag `State.Flask.Remedy`. Drinking it ends any bleeding at once, and the hero cannot start bleeding while it lasts. Drinking it while it lasts spends a charge and starts its 5 seconds again.
- When the remedy flask runs out, the hero is exhausted (tag `State.Exhausted`) for 3 seconds and cannot drink any flask.
- Hit: the hero loses 10 Life at once, the life flask stops healing at once (its charges are not given back), and the hero bleeds (tag `State.Ailment.Bleeding`): 2 Life every second for 4 seconds, the first loss one second after the hit, 4 losses in all. A hit on a bleeding hero adds no second bleed: the bleed then lasts until 4 seconds after the newest hit and keeps its rhythm, one loss every second counted from the hit that started it. A hit does not stop a mana flask or the remedy flask.
- Kill: the hero gains 1 charge for each flask, up to its maximum.
- A flask cannot be drunk without enough charges for it. An ability that cannot be used changes nothing. Each tag named here is held at most once, except `State.Flask.Mana`, held once per running mana flask.

Use these names:

- attribute set `HeroAttributes` with `Life`, `Mana`, `LifeCharges`, `ManaCharges` and `RemedyCharges`; you may add other attributes of your own
- abilities `GA_LifeFlask`, `GA_ManaFlask`, `GA_RemedyFlask`, `GA_Hit` and `GA_Kill`
- controller `GC_Hero`, which has all five abilities

Write the entity files as YAML under `ugas/belt/entities/`, including the tag registry.
