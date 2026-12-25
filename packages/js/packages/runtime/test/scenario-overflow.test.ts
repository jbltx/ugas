// OverflowPolicy in the core scenario format (conformance/core/README.md): the inline field, the
// `refreshed` outcome and event, `remove_at` on a refreshing entry, `after: id` after the whole
// operation, and the trace index of the removal a ReplaceOldest application makes. The scenarios are
// copies of X24, X27, X30 and H16 of the spec corpus that adds OverflowPolicy.
import { describe, expect, test } from "vitest";
import { compareCore } from "../src/scenario/compare.ts";
import { playCoreScenario, type RunTrace } from "../src/scenario/driver.ts";
import type { CoreScenario } from "../src/scenario/types.ts";

const X24 = {"id":"X24-replace-oldest-in-parallel","series":"X","title":"At the cap, ReplaceOldest makes the new instance and removes the oldest","spec":["9.6","12.4"],"comment":"Bleed lasts 6, adds 10 Damage and holds State.Bleeding and Cue.Bleed; MaxInstances 3, OverflowPolicy ReplaceOldest. Applications at 0, 1 and 2 fill the cap. The one at 3 is made as below the cap, then the instance that became active first (applied at 0) is removed (9.6 \"At the cap\"). The count stays at 3, the tag count goes 3, 4, 3 and the cue count never reaches 0, so the only cue notifications are Add at 0 and Remove at 9. The instances applied at 1, 2 and 3 expire at 7, 8 and 9.","world":{"attributes":[{"name":"Damage","baseValue":0}],"effects":[{"name":"Bleed","durationPolicy":"HasDuration","duration":6,"maxInstances":3,"overflowPolicy":"ReplaceOldest","modifiers":[{"attribute":"Damage","operation":"Add","magnitude":10}],"grantedTags":["State.Bleeding"],"gameplayCues":["Cue.Bleed"]}]},"timeline":[{"id":"a","at":0,"apply":"Bleed"},{"id":"b","at":1,"apply":"Bleed"},{"id":"c","at":2,"apply":"Bleed"},{"id":"d","at":3,"apply":"Bleed"}],"duration":10,"expect":[{"check":"application","id":"d","outcome":"applied"},{"check":"events","effect":"Bleed","sequence":[{"event":"applied","at":0},{"event":"applied","at":1},{"event":"applied","at":2},{"event":"applied","at":3},{"event":"removed","at":3},{"event":"expired","at":7},{"event":"expired","at":8},{"event":"expired","at":9}]},{"check":"state","at":3,"current":{"Damage":30},"tags":{"State.Bleeding":3}},{"check":"state","at":6,"current":{"Damage":30}},{"check":"state","at":7,"current":{"Damage":20}},{"check":"state","at":8,"current":{"Damage":10}},{"check":"state","at":9,"current":{"Damage":0},"tags":{"State.Bleeding":0}},{"check":"cues","cue":"Cue.Bleed","sequence":[{"at":0,"cue":"Cue.Bleed","type":"Add","effect":"Bleed"},{"at":9,"cue":"Cue.Bleed","type":"Remove","effect":"Bleed"}]}]} as unknown as CoreScenario;
const X27 = {"id":"X27-replace-oldest-with-a-cap-of-one-keeps-the-tag-and-the-cue","series":"X","title":"ReplaceOldest with MaxInstances 1 keeps the tag and the cue held across the replacement","spec":["9.6","12.4"],"comment":"Mark lasts 5, adds -5 Armor and holds State.Marked and Cue.Mark; MaxInstances 1, ReplaceOldest. Applied at 0 at level 1 and at 3 at level 2 (b). The new instance is made before the old one is removed, so the tag count goes 1, 2, 1 and the cue count never reaches 0: no Remove and no second Add (9.6 \"At the cap\", 12.4). After b the tag is held once and Armor is 10 - 5 = 5. GetActiveCues names the level 2 instance. It expires at 8.","world":{"attributes":[{"name":"Armor","baseValue":10}],"effects":[{"name":"Mark","durationPolicy":"HasDuration","duration":5,"maxInstances":1,"overflowPolicy":"ReplaceOldest","modifiers":[{"attribute":"Armor","operation":"Add","magnitude":-5}],"grantedTags":["State.Marked"],"gameplayCues":["Cue.Mark"]}]},"timeline":[{"id":"a","at":0,"apply":"Mark","level":1},{"id":"b","at":3,"apply":"Mark","level":2}],"duration":9,"expect":[{"check":"application","id":"b","outcome":"applied"},{"check":"events","effect":"Mark","sequence":[{"event":"applied","at":0},{"event":"applied","at":3},{"event":"removed","at":3},{"event":"expired","at":8}]},{"check":"state","after":"b","current":{"Armor":5},"tags":{"State.Marked":1}},{"check":"cues","cue":"Cue.Mark","sequence":[{"at":0,"cue":"Cue.Mark","type":"Add","effect":"Mark"},{"at":8,"cue":"Cue.Mark","type":"Remove","effect":"Mark"}]},{"check":"active_cues","at":4,"cues":[{"cue":"Cue.Mark","effect":"Mark","level":2}]}]} as unknown as CoreScenario;
const X30 = {"id":"X30-a-refreshing-application-refers-to-the-oldest-instance","series":"X","title":"Removing what a refreshing application returned removes the oldest instance","spec":["9.6"],"comment":"Bleed with MaxInstances 2 and RefreshDuration, applied at 0 and 1. The application at 2 is refreshed: both ends become 8, and it returns the handle of the oldest instance (9.6 \"At the cap\"). Its remove_at at 3 removes that instance, the one applied at 0. The other one stays and expires at 8.","world":{"attributes":[{"name":"Damage","baseValue":0}],"effects":[{"name":"Bleed","durationPolicy":"HasDuration","duration":6,"maxInstances":2,"overflowPolicy":"RefreshDuration","modifiers":[{"attribute":"Damage","operation":"Add","magnitude":10}],"grantedTags":["State.Bleeding"],"gameplayCues":["Cue.Bleed"]}]},"timeline":[{"id":"a","at":0,"apply":"Bleed"},{"id":"b","at":1,"apply":"Bleed"},{"id":"c","at":2,"apply":"Bleed","remove_at":3}],"duration":9,"expect":[{"check":"application","id":"c","outcome":"refreshed"},{"check":"events","effect":"Bleed","sequence":[{"event":"applied","at":0},{"event":"applied","at":1},{"event":"refreshed","at":2},{"event":"removed","at":3},{"event":"expired","at":8}]},{"check":"state","at":3,"current":{"Damage":10},"tags":{"State.Bleeding":1}}]} as unknown as CoreScenario;
const H16 = {"id":"H16-replace-oldest-hands-the-grant-over","series":"H","title":"ReplaceOldest grants for the new instance, then removes the oldest instance's grant","spec":["9.6","9.8"],"comment":"Armed lasts 5, grants Strike; MaxInstances 1, ReplaceOldest. Applied at 0 (a) and at 2 (b). At 2 the new instance makes its grant, then the instance of a is removed with its grant (9.8 rules 1 and 4): one grant of Strike, held by b, which expires at 7.","world":{"attributes":[{"name":"Mana","baseValue":100}],"effects":[{"name":"Armed","durationPolicy":"HasDuration","duration":5,"maxInstances":1,"overflowPolicy":"ReplaceOldest","grantedAbilities":[{"abilityClass":"Strike"}]}]},"timeline":[{"id":"a","at":0,"apply":"Armed"},{"id":"b","at":2,"apply":"Armed"}],"duration":8,"expect":[{"check":"application","id":"b","outcome":"applied"},{"check":"grants","at":2,"grants":[{"ability":"Strike","level":1,"held_by":"b"}]},{"check":"events","effect":"Armed","sequence":[{"event":"applied","at":0},{"event":"applied","at":2},{"event":"removed","at":2},{"event":"expired","at":7}]},{"check":"grants","at":7,"grants":[]}]} as unknown as CoreScenario;

const play = (s: CoreScenario) => {
  const p = playCoreScenario(s, { trace: true });
  if (typeof p === "symbol") throw new Error("unsupported");
  expect(compareCore(s, p.observations)).toEqual([]);
  return p.trace as RunTrace;
};
const effectEvents = (t: RunTrace) => t.events.filter((e) => e.event !== "cue" && e.effect !== undefined)
  .map((e) => `${e.event}@${e.at}${e.timeline !== undefined ? "#" + e.timeline : ""}`);

describe("OverflowPolicy scenarios", () => {
  test("X24: ReplaceOldest under RunInParallel; the removal carries the replacing entry", () => {
    expect(effectEvents(play(X24))).toEqual(["applied@0#0", "applied@1#1", "applied@2#2", "applied@3#3", "removed@3#3", "expired@7", "expired@8", "expired@9"]);
  });
  test("X27: a cap of one keeps the tag and the cue; after: b is after the removal", () => {
    const t = play(X27);
    expect(t.events.filter((e) => e.event === "cue").map((e) => `${e.type}@${e.at}`)).toEqual(["Add@0", "Remove@8"]);
  });
  test("X30: refreshed outcome and event, and remove_at removes the oldest instance", () => {
    expect(effectEvents(play(X30))).toEqual(["applied@0#0", "applied@1#1", "refreshed@2#2", "removed@3", "expired@8"]);
  });
  test("H16: the grant is handed over to the replacing entry", () => {
    play(H16);
  });
  test("a wrong outcome is reported", () => {
    const bad = { ...X30, expect: [{ check: "application", id: "c", outcome: "applied" }] } as unknown as CoreScenario;
    const p = playCoreScenario(bad, {});
    if (typeof p === "symbol") throw new Error("unsupported");
    expect(compareCore(bad, p.observations)).not.toEqual([]);
  });
});

// The removal a ReplaceOldest target makes carries that target's own `timeline` (§9.6): the area
// entry's index for an area application, an `evaluate` entry's for its evaluation, none at load.
describe("ReplaceOldest in area applications and region evaluations", () => {
  const configurations = [
    { name: "Mage", attributes: [{ name: "Armor", baseValue: 10 }], team: "blue" },
    { name: "Grunt", attributes: [{ name: "Armor", baseValue: 10 }], team: "red" },
  ];
  const mark = (extra: object = {}) => ({ name: "Mark", durationPolicy: "HasDuration", duration: 5, maxInstances: 1, overflowPolicy: "ReplaceOldest",
    modifiers: [{ attribute: "Armor", operation: "Add", magnitude: -5 }], grantedTags: ["State.Marked"], gameplayCues: ["Cue.Mark"], ...extra });
  const scene = (extra: object) => ({ series: "E", title: "", spec: ["9.6"], duration: 4, ...extra }) as unknown as CoreScenario;
  const playE = (s: CoreScenario) => {
    const p = playCoreScenario(s, { trace: true });
    if (typeof p === "symbol") throw new Error("unsupported");
    expect(compareCore(s, p.observations)).toEqual([]);
    return p.trace as RunTrace;
  };
  const marks = (t: RunTrace) => t.events.filter((e) => e.effect === "Mark" && e.event !== "cue")
    .map((e) => `${e.event}@${e.at}/${e.controller}#${e.timeline ?? "-"}`);
  const placements = [{ controller: "Mage", instanceId: "caster", position: [0, 0, 0] }, { controller: "Grunt", instanceId: "g", position: [1, 0, 0] }];

  test("an area target at the cap: its removal has the area entry's index", () => {
    const t = playE(scene({
      id: "OA1",
      world: { configurations, effects: [mark({ area: { shape: "Sphere", radius: 4, affiliation: "Hostile" } })], scene: { name: "Field", placements: placements } },
      timeline: [{ id: "a", at: 0, apply: "Mark", source: "caster", target: "caster" }, { id: "b", at: 1, apply: "Mark", source: "caster", target: "caster" }],
      expect: [
        { check: "application", id: "b", outcome: "made", targets: [{ controller: "g", outcome: "applied" }] },
        { check: "state", controller: "g", after: "b", current: { Armor: 5 }, tags: { "State.Marked": 1 } },
      ],
    }));
    expect(marks(t)).toEqual(["applied@0/g#0", "applied@1/g#1", "removed@1/g#1"]);
  });

  test("an area target at the cap under RunInSequence: the removal and the successor's start have the area entry's index", () => {
    const t = playE(scene({
      id: "OA2", duration: 2,
      world: { configurations, effects: [mark({ executionPolicy: "RunInSequence", maxInstances: 2, area: { shape: "Sphere", radius: 4, affiliation: "Hostile" } })],
        scene: { name: "Field", placements: placements } },
      timeline: [
        { id: "a", at: 0, apply: "Mark", source: "caster", target: "caster" },
        { id: "b", at: 0.5, apply: "Mark", source: "caster", target: "caster" },
        { id: "c", at: 1, apply: "Mark", source: "caster", target: "caster" },
      ],
      expect: [{ check: "application", id: "c", outcome: "made", targets: [{ controller: "g", outcome: "queued" }] }],
    }));
    expect(marks(t)).toEqual(["applied@0/g#0", "queued@0.5/g#1", "queued@1/g#2", "removed@1/g#2", "applied@1/g#2"]);
    // The cue events of that operation carry it too.
    expect(t.events.filter((e) => e.event === "cue" && e.at === 1).every((e) => e.timeline === 2)).toBe(true);
  });

  test("a region evaluation at the cap: the evaluate entry's index, and none at load", () => {
    const t = playE(scene({
      id: "OR1",
      world: { configurations, effects: [mark()], scene: { name: "Field", placements: placements, regions: [
        { name: "Pit", shape: "Sphere", origin: [1, 0, 0], radius: 0.5, appliedEffects: ["Mark"] },
        { name: "Moat", shape: "Sphere", origin: [1, 0, 0], radius: 0.5, appliedEffects: ["Mark"] },
        { name: "Ring", shape: "Sphere", origin: [5, 0, 0], radius: 0.5, appliedEffects: ["Mark"] },
      ] } },
      timeline: [{ at: 1, move: "g", to: [5, 0, 0] }, { id: "e", at: 1, evaluate: "regions" }],
      expect: [{ check: "state", controller: "g", after: "e", current: { Armor: 5 }, tags: { "State.Marked": 1 } }],
    }));
    expect(marks(t).filter((x) => x.includes("/g#"))).toEqual(["applied@0/g#-", "applied@0/g#-", "removed@0/g#-", "applied@1/g#1", "removed@1/g#1"]);
  });
});
