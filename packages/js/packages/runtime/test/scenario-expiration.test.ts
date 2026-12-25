// ExpirationEffects in the core scenario format (conformance/core/README.md): the inline field, the
// `missed` check's `expirations`, an instance an expiry applied (`held_by` / `apply` null) and the
// trace events of those applications, which carry no `timeline`. Copies of F01, F03, F06, S77 and
// E124 of the spec corpus that adds the field, run through the driver directly, since the pinned
// schema does not know the field; and a region-applied instance that expires (§17.4).
import { describe, expect, test } from "vitest";
import { compareCore } from "../src/scenario/compare.ts";
import { playCoreScenario, type RunTrace } from "../src/scenario/driver.ts";
import type { CoreScenario } from "../src/scenario/types.ts";

const F01 = {"id":"F01-immune-after-the-stun","series":"F","title":"A stun that expires applies its immunity, and the immunity refuses the next stun","spec":["9.1","9.2","9.3"],"comment":"Stun lasts 2, is blocked by State.Immune.Stun and lists StunImmunity in ExpirationEffects. StunImmunity lasts 3 and grants State.Immune.Stun. Stun at 0 expires at 2, then StunImmunity is applied (9.2 rule 2) and lasts to 5. Stun at 3 is rejected by it. Stun at 6 is applied, expires at 8 and applies StunImmunity again, to 11.","world":{"attributes":[{"name":"Health","baseValue":100}],"effects":[{"name":"Stun","durationPolicy":"HasDuration","duration":2,"applicationBlockedTags":["State.Immune.Stun"],"expirationEffects":["StunImmunity"]},{"name":"StunImmunity","durationPolicy":"HasDuration","duration":3,"grantedTags":["State.Immune.Stun"]}]},"timeline":[{"id":"s1","at":0,"apply":"Stun"},{"id":"s2","at":3,"apply":"Stun"},{"id":"s3","at":6,"apply":"Stun"}],"duration":12,"expect":[{"check":"application","id":"s2","outcome":"rejected"},{"check":"events","effect":"Stun","sequence":[{"event":"applied","at":0},{"event":"expired","at":2},{"event":"rejected","at":3},{"event":"applied","at":6},{"event":"expired","at":8}]},{"check":"events","effect":"StunImmunity","sequence":[{"event":"applied","at":2},{"event":"expired","at":5},{"event":"applied","at":8},{"event":"expired","at":11}]},{"check":"state","at":2,"tags":{"State.Immune.Stun":1}},{"check":"state","at":5,"tags":{"State.Immune.Stun":0}}]} as unknown as CoreScenario;
const F03 = {"id":"F03-the-level-is-the-instances","series":"F","title":"An effect applied at an expiry is applied at the level of the expired instance","spec":["9.2","9.4.2","9.9"],"comment":"Curve Dmg is 10 at level 1 and 30 at level 3. Explosion adds Dmg(level) x -1 to Health. Bomb at level 3 expires at 3 and applies Explosion at level 3: 100 - 30 = 70. Applied at level 1 it would give 90.","world":{"attributes":[{"name":"Health","baseValue":100}],"curves":[{"name":"Dmg","points":[{"in":1,"out":10},{"in":3,"out":30}]}],"effects":[{"name":"Bomb","durationPolicy":"HasDuration","duration":3,"expirationEffects":["Explosion"]},{"name":"Explosion","durationPolicy":"Instant","modifiers":[{"attribute":"Health","operation":"Add","magnitude":{"type":"ScalableFloat","value":-1,"curve":"Dmg"}}]}]},"timeline":[{"id":"b","at":0,"apply":"Bomb","level":3}],"duration":4,"expect":[{"check":"events","effect":"Explosion","sequence":[{"event":"applied","at":3}]},{"check":"state","at":3,"current":{"Health":70}}]} as unknown as CoreScenario;
const F06 = {"id":"F06-the-successor-starts-first","series":"F","title":"Under RunInSequence the successor starts before the expiration effects are applied","spec":["9.2","9.6"],"comment":"Stun lasts 2, RunInSequence, grants State.Stunned and lists Mark, an Instant +1 Count that needs State.Stunned. s1 at 0 runs, s2 at 1 waits. At 2 s1 expires, s2 starts and grants State.Stunned, then Mark is applied: Count 1. At 4 s2 expires with no successor and Mark is rejected. Count 1 at 5. Had Mark come before the hand-over, it would be rejected at 2.","world":{"attributes":[{"name":"Count","baseValue":0}],"effects":[{"name":"Stun","durationPolicy":"HasDuration","duration":2,"executionPolicy":"RunInSequence","grantedTags":["State.Stunned"],"expirationEffects":["Mark"]},{"name":"Mark","durationPolicy":"Instant","modifiers":[{"attribute":"Count","operation":"Add","magnitude":1}],"applicationRequiredTags":["State.Stunned"]}]},"timeline":[{"id":"s1","at":0,"apply":"Stun"},{"id":"s2","at":1,"apply":"Stun"}],"duration":5,"expect":[{"check":"application","id":"s2","outcome":"queued"},{"check":"events","effect":"Stun","sequence":[{"event":"applied","at":0},{"event":"queued","at":1},{"event":"expired","at":2},{"event":"applied","at":2},{"event":"expired","at":4}]},{"check":"events","effect":"Mark","sequence":[{"event":"applied","at":2},{"event":"rejected","at":4}]},{"check":"state","at":2,"current":{"Count":1}},{"check":"state","at":5,"current":{"Count":1}}]} as unknown as CoreScenario;
const S77 = {"id":"S77-an-advance-lists-the-expiration-effects-and-applies-none","series":"S","title":"An advance lists the expiration effects of a record that expires in the gap, and applies none","spec":["9.2","14.5"],"comment":"Stun and StunImmunity of F01. Stun at 0, saved at 1 with 1 left. Advanced by 3: Stun expires 1 into the gap and is dropped. StunImmunity is not applied, so the advanced document holds no record. The second list has one entry: Stun, its record, At 1, Effects [StunImmunity]. A title that performs it applies StunImmunity after the load.","world":{"attributes":[{"name":"Health","baseValue":100}],"effects":[{"name":"Stun","durationPolicy":"HasDuration","duration":2,"applicationBlockedTags":["State.Immune.Stun"],"expirationEffects":["StunImmunity"]},{"name":"StunImmunity","durationPolicy":"HasDuration","duration":3,"grantedTags":["State.Immune.Stun"]}]},"timeline":[{"id":"s","at":0,"apply":"Stun"},{"at":1,"save":"mid"},{"at":1,"advance":"mid","by":3,"as":"late"}],"duration":2,"expect":[{"check":"advance","as":"late","outcome":"advanced"},{"check":"saved","save":"late","effects":[]},{"check":"missed","as":"late","list":[],"expirations":[{"effect":"Stun","apply":"s","at":1,"effects":["StunImmunity"]}]}]} as unknown as CoreScenario;
const E124 = {"id":"E124-an-expiry-applies-with-the-instigator-it-carries-or-with-none","series":"E","title":"An effect applied at an expiry is applied in the name of the expired instance's instigator, and with no instigator once that one no longer exists","spec":["4.3","9.2","9.4.2","9.9"],"comment":"mage has Power 30, dummy Health 100 and Power 5. Bomb lasts 3 and lists Explosion: Instant, Health + Power x -1, Power read from Source. mage applies Bomb to dummy at 0 and at 1. At 3 the first expires and Explosion is applied with the instigator it carried, mage: 100 - 30 = 70. mage is destroyed at 3.5, so the second Bomb has no instigator when it expires at 4. Explosion is then applied with none, as a region's is, and its Source read reads the target (9.2 rule 4, 9.4.2): 70 - 5 = 65. A runtime that did not make the second application leaves 70; one that read mage's last value gives 40.","world":{"controllers":[{"id":"mage","attributes":[{"name":"Power","baseValue":30}]},{"id":"dummy","attributes":[{"name":"Health","baseValue":100},{"name":"Power","baseValue":5}]}],"effects":[{"name":"Bomb","durationPolicy":"HasDuration","duration":3,"expirationEffects":["Explosion"]},{"name":"Explosion","durationPolicy":"Instant","modifiers":[{"attribute":"Health","operation":"Add","magnitude":{"type":"AttributeBased","backingAttribute":"Power","source":"Source","coefficient":-1}}]}]},"timeline":[{"id":"b1","at":0,"apply":"Bomb","source":"mage","target":"dummy"},{"id":"b2","at":1,"apply":"Bomb","source":"mage","target":"dummy"},{"id":"d","at":3.5,"destroy":"mage"}],"duration":5,"expect":[{"check":"events","controller":"dummy","effect":"Bomb","sequence":[{"event":"applied","at":0},{"event":"applied","at":1},{"event":"expired","at":3},{"event":"expired","at":4}]},{"check":"events","controller":"dummy","effect":"Explosion","sequence":[{"event":"applied","at":3},{"event":"applied","at":4}]},{"check":"state","controller":"dummy","at":3,"current":{"Health":70},"base":{"Health":70}},{"check":"state","controller":"dummy","at":4,"current":{"Health":65},"base":{"Health":65}}]} as unknown as CoreScenario;

const play = (s: CoreScenario) => {
  const p = playCoreScenario(s, { trace: true });
  if (typeof p === "symbol") throw new Error("unsupported");
  expect(compareCore(s, p.observations)).toEqual([]);
  return { trace: p.trace as RunTrace, observations: p.observations };
};
const marked = (t: RunTrace) => t.events.filter((e) => e.effect !== undefined && e.event !== "cue")
  .map((e) => `${e.event} ${e.effect}@${e.at}${e.timeline !== undefined ? "#" + e.timeline : ""}`);

describe("ExpirationEffects scenarios", () => {
  test("F01: the immunity an expiry applies refuses the next stun; its events carry no timeline", () => {
    expect(marked(play(F01).trace)).toEqual(["applied Stun@0#0", "expired Stun@2", "applied StunImmunity@2", "rejected Stun@3#1",
      "expired StunImmunity@5", "applied Stun@6#2", "expired Stun@8", "applied StunImmunity@8", "expired StunImmunity@11"]);
  });
  test("F03: the level of the expired instance", () => { play(F03); });
  test("F06: the successor starts first", () => { play(F06); });
  test("S77: the advance lists the expiration and applies none", () => {
    const { observations } = play(S77);
    expect(observations[2]).toEqual({ list: [], expirations: [{ effect: "Stun", apply: "s", at: 1, effects: ["StunImmunity"] }] });
  });
  test("S77: a wrong expirations list is reported, and without the key it is not compared", () => {
    const bad = { ...S77, expect: [{ check: "missed", as: "late", list: [], expirations: [] }] } as unknown as CoreScenario;
    const p = playCoreScenario(bad, {});
    if (typeof p === "symbol") throw new Error("unsupported");
    expect(compareCore(bad, p.observations)).not.toEqual([]);
    const none = { ...S77, expect: [{ check: "missed", as: "late", list: [] }] } as unknown as CoreScenario;
    const q = playCoreScenario(none, {});
    if (typeof q === "symbol") throw new Error("unsupported");
    expect(q.observations[0]).toEqual({ list: [] });
  });
  test("E124: the instigator it carries, then none once the mage is destroyed", () => { play(E124); });
  test("a grant held by an instance an expiry applied has held_by null", () => {
    const s = {
      id: "F90-held-by", series: "F", title: "t", spec: ["9.2"],
      world: { attributes: [{ name: "Health", baseValue: 100 }], effects: [
        { name: "Stun", durationPolicy: "HasDuration", duration: 1, expirationEffects: ["Kit"] },
        { name: "Kit", durationPolicy: "HasDuration", duration: 5, grantedAbilities: [{ abilityClass: "Zap" }] }] },
      timeline: [{ id: "s", at: 0, apply: "Stun" }], duration: 3,
      expect: [{ check: "grants", at: 2, grants: [{ ability: "Zap", level: 1, held_by: null }] }],
    } as unknown as CoreScenario;
    play(s);
  });
});

describe("§17.4: a region-applied instance that expires", () => {
  // Toxin (HasDuration 2) is the Swamp's; it lists Sick, Infinite, whose Speed modifier reads Vigor
  // from Source. Applied with no instigator, Source reads the walker (12 x -0.5 = -6): Speed 4.
  // The walker leaves at 4: Zone.Swamp goes, Sick stays (not the region's instance).
  const s = {
    id: "E901-region-expiry", series: "E", title: "t", spec: ["9.2", "17.4"],
    world: {
      configurations: [{ name: "Walker", attributes: [{ name: "Speed", baseValue: 10 }, { name: "Vigor", baseValue: 12 }] }],
      effects: [
        { name: "Toxin", durationPolicy: "HasDuration", duration: 2, expirationEffects: ["Sick"] },
        { name: "Sick", durationPolicy: "Infinite", grantedTags: ["State.Sick"],
          modifiers: [{ attribute: "Speed", operation: "Add", magnitude: { type: "AttributeBased", backingAttribute: "Vigor", source: "Source", coefficient: -0.5 } }] },
      ],
      scene: { name: "Marsh", placements: [{ controller: "Walker", instanceId: "walker", position: [0, 0, 0] }],
        regions: [{ name: "Swamp", shape: "Sphere", origin: [10, 0, 0], radius: 5, appliedEffects: ["Toxin"], grantedTags: ["Zone.Swamp"] }] },
    },
    timeline: [
      { at: 1, move: "walker", to: [10, 0, 0] }, { at: 1, evaluate: "regions" }, { at: 3.5, save: "in" },
      { at: 4, move: "walker", to: [30, 0, 0] }, { at: 4, evaluate: "regions" },
    ],
    duration: 5,
    expect: [
      { check: "events", controller: "walker", effect: "Toxin", sequence: [{ event: "applied", at: 1 }, { event: "expired", at: 3 }] },
      { check: "events", controller: "walker", effect: "Sick", sequence: [{ event: "applied", at: 3 }] },
      { check: "state", controller: "walker", at: 3, current: { Speed: 4 }, tags: { "State.Sick": 1, "Zone.Swamp": 1 } },
      // The membership lists only the region's own instance, none here: Toxin expired, Sick is not the region's.
      { check: "saved", save: "in", controller: "walker", regions: [{ region: "Swamp", appliedEffects: [] }] },
      { check: "state", controller: "walker", at: 4, current: { Speed: 4 }, tags: { "State.Sick": 1, "Zone.Swamp": 0 } },
    ],
  } as unknown as CoreScenario;
  test("applies its list with no instigator at level 1, and an exit does not remove what it started", () => { play(s); });
  test("an exit before the expiry is a removal: nothing is applied", () => {
    const early = { ...s, timeline: [
      { at: 1, move: "walker", to: [10, 0, 0] }, { at: 1, evaluate: "regions" },
      { at: 2, move: "walker", to: [30, 0, 0] }, { at: 2, evaluate: "regions" },
    ], expect: [
      { check: "events", controller: "walker", effect: "Toxin", sequence: [{ event: "applied", at: 1 }, { event: "removed", at: 2 }] },
      { check: "events", controller: "walker", effect: "Sick", sequence: [] },
      { check: "state", controller: "walker", at: 4, current: { Speed: 10 }, tags: { "State.Sick": 0 } },
    ] } as unknown as CoreScenario;
    play(early);
  });
});
