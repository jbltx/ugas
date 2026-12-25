using Jbltx.Ugas.Editor;
using NUnit.Framework;
using UnityEditor;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// draft.33 short forms (§1.3, §8.7, §9.2, §9.3): each reads the same as its long form; the invalid ones are refused.
    /// </summary>
    [TestFixture]
    public class Draft33ShortFormTests
    {
        private static string Imported(string yaml)
        {
            var built = UgasSpecImporter.BuildAll(yaml, "doc.ugasentity", out var errors);
            Assert.That(errors, Is.Empty);
            Assert.That(built.Count, Is.EqualTo(1));
            string json = EditorJsonUtility.ToJson(built[0]);
            Object.DestroyImmediate(built[0]);
            return json;
        }

        private static void AssertSame(string shortForm, string longForm) =>
            Assert.That(Imported(shortForm), Is.EqualTo(Imported(longForm)));

        private static void AssertRefused(string yaml)
        {
            var built = UgasSpecImporter.BuildAll(yaml, "bad.ugasentity", out var errors);
            Assert.That(built, Is.Empty);
            Assert.That(errors.Count, Is.EqualTo(1));
        }

        [Test]
        public void Ability_EffectsList_ReadsAsItsTasks()
        {
            AssertSame(
                "name: GA_Fireball\ncost: GE_Mana\neffects:\n  - GE_ManaSurge\n  - effect: GE_FireballDamage\n    target: Target\n  - effect: GE_Glow\n    target: Self\n",
                "name: GA_Fireball\ncost: GE_Mana\ntasks:\n  - type: ApplyEffectToOwner\n    params:\n      effectClass: GE_ManaSurge\n" +
                "  - type: ApplyEffectToTarget\n    params:\n      effectClass: GE_FireballDamage\n" +
                "  - type: ApplyEffectToOwner\n    params:\n      effectClass: GE_Glow\n");
        }

        [Test]
        public void Ability_EffectsList_AloneMarksAnAbility()
        {
            Assert.That(SpecEntityMapper.Detect((Jbltx.Ugas.Editor.Yaml.YamlMapping)Jbltx.Ugas.Editor.Yaml.YamlParser.Parse(
                "name: GA_Heal\neffects: [GE_Heal]\n")), Is.EqualTo(SpecEntityKind.GameplayAbility));
        }

        [TestCase("name: GA_X\neffects: [GE_A]\ntasks:\n  - type: ApplyEffectToOwner\n    params:\n      effectClass: GE_A\n")]
        [TestCase("name: GA_X\neffects: []\n")]
        [TestCase("name: GA_X\neffects:\n  - effect: GE_A\n    target: Enemy\n")]
        [TestCase("name: GA_X\neffects:\n  - target: Target\n")]
        [TestCase("name: GA_X\neffects:\n  - effect: GE_A\n    level: 2\n")]
        [TestCase("name: GA_X\neffects: GE_A\n")]
        public void Ability_BadEffectsList_IsRefused(string yaml) => AssertRefused(yaml);

        [Test]
        public void Effect_WithDurationAndNoPolicy_IsHasDuration()
        {
            AssertSame("name: GE_Bomb\nduration: 3\nexpirationEffects: [GE_Boom]\n",
                "name: GE_Bomb\ndurationPolicy: HasDuration\nduration: 3\nexpirationEffects: [GE_Boom]\n");
        }

        [Test]
        public void Effect_WithoutDurationOrPolicy_IsInstant()
        {
            AssertSame("name: GE_Boom\nmodifiers:\n  - attribute: Health\n    operation: Add\n    magnitude: -40\n",
                "name: GE_Boom\ndurationPolicy: Instant\nmodifiers:\n  - attribute: Health\n    operation: Add\n    magnitude: -40\n");
        }

        [Test]
        public void Effect_PeriodWithNeitherDurationNorPolicy_IsRefused() =>
            AssertRefused("name: GE_Tick\nperiod: 1\nmodifiers:\n  - attribute: Health\n    operation: Add\n    magnitude: 1\n");

        [Test]
        public void Effect_InferredInstantWithGrantedAbilities_IsRefused() =>
            AssertRefused("name: GE_Grant\ngrantedAbilities:\n  - abilityClass: GA_Smite\n");

        [Test]
        public void Effect_NumberPeriod_ReadsAsPeriodMapping()
        {
            AssertSame("name: GE_Regen\ndurationPolicy: Infinite\nperiod: 1.5\n",
                "name: GE_Regen\ndurationPolicy: Infinite\nperiod:\n  period: 1.5\n");
            AssertSame("name: GE_Burn\nduration: 4\nperiod: 1\n",
                "name: GE_Burn\ndurationPolicy: HasDuration\nduration: 4\nperiod:\n  period: 1\n");
        }

        [TestCase("Effect", "GameplayEffect", "name: GE_A\ndurationPolicy: Instant\n")]
        [TestCase("Ability", "GameplayAbility", "name: GA_A\n")]
        [TestCase("Controller", "GameplayController", "name: GC_A\n")]
        public void ShortKind_ReadsAsLongKind(string shortKind, string longKind, string body)
        {
            AssertSame("kind: " + shortKind + "\n" + body, "kind: " + longKind + "\n" + body);
        }
    }
}
