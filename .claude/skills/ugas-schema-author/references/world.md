# World

Read this only when you place characters in a scene, set teams, or define zones. Saves need
no authored data: the game records them.

## Teams

A controller's `team` puts every character made from it on that team. Same team: `Allied`.
Different teams: `Hostile`. No team: `Neutral` to every other character. A placement may name another team.

## Scene

A scene places controllers, defines zones that apply effects, and names spawn points.

```yaml
# scene_arena.yaml
$schema: https://ugas.jbltx.com/<version>/schemas/scene.json
name: Arena
placements:
  - controller: GC_Mage
    instanceId: player-1
    playerIndex: 0
    position: [0, 0, 0]
    team: Player
  - controller: GC_Mage
    instanceId: enemy-1
    position: [6, 0, 4]
    team: Enemy
    attributeOverrides:
      Health: 60
regions:
  - name: LavaPit
    shape: Sphere
    origin: [0, 0, 10]
    radius: 4
    appliedEffects:
      - GE_Burning
spawnPoints:
  - name: PlayerRespawn
    position: [0, 0, -8]
```

```yaml
# effect_burning.yaml - held while inside the zone
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_Burning
durationPolicy: Infinite
period: 1
modifiers:
  - attribute: Health
    operation: Add
    magnitude: -3
```

- `instanceId` is the character's stable identity; give one to every placement.
- `playerIndex: 0` routes the first local player's input to that character. Leave it out for others.
- A zone applies its `appliedEffects` on entry and removes them on exit, so they are
  usually `Infinite`. A zone effect never declares `area`.
- `startupTags` on a placement gives tags for the character's lifetime.
