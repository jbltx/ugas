using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using NUnit.Framework;
using UnityEditor;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// draft.35 short forms (§1.3, §6.5, §7.6, §9.2, §9.3): each reads the same as its long form; the invalid ones are refused.
    /// </summary>
    [TestFixture]
    public class Draft35ShortFormTests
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

        [TestCase("name: GE_Burn\ndurationPolicy: Instant\ndescription: Burns\n",
                  "name: GE_Burn\ndurationPolicy: Instant\nmetadata:\n  description: Burns\n")]
        [TestCase("name: GE_Burn\ndurationPolicy: Instant\ndescription: Burns\nmetadata:\n  displayName: Burn\n",
                  "name: GE_Burn\ndurationPolicy: Instant\nmetadata:\n  displayName: Burn\n  description: Burns\n")]
        [TestCase("name: Vitals\ndescription: Life\nattributes:\n  - name: Health\n    defaultBaseValue: 100\n",
                  "name: Vitals\nattributes:\n  - name: Health\n    defaultBaseValue: 100\nmetadata:\n  description: Life\n")]
        [TestCase("name: GA_Heal\ndescription: Heals\nabilityTags: [Ability.Heal]\n",
                  "name: GA_Heal\nabilityTags: [Ability.Heal]\nmetadata:\n  description: Heals\n")]
        [TestCase("ownerActor: Hero\ndescription: The hero\nownedTags: [Team.Blue]\n",
                  "ownerActor: Hero\nownedTags: [Team.Blue]\nmetadata:\n  description: The hero\n")]
        public void RootDescription_ReadsAsMetadataDescription(string shortForm, string longForm) =>
            AssertSame(shortForm, longForm);

        [Test]
        public void TagRegistry_NameAndDescription_ChangeNoTag() =>
            AssertSame("name: BoardTags\ndescription: Pieces\ntags:\n  - Piece.Rook\n", "tags:\n  - Piece.Rook\n");

        [TestCase("name: GE_Haste\nduration: {policy: HasDuration, seconds: 5}\n",
                  "name: GE_Haste\ndurationPolicy: HasDuration\nduration: 5\n")]
        [TestCase("name: GE_Aura\nduration: {policy: Infinite}\ngrantedTags: [State.Aura]\n",
                  "name: GE_Aura\ndurationPolicy: Infinite\ngrantedTags: [State.Aura]\n")]
        [TestCase("name: GE_Slow\nduration: {seconds: 3}\ngrantedTags: [State.Slowed]\n",
                  "name: GE_Slow\ndurationPolicy: HasDuration\nduration: 3\ngrantedTags: [State.Slowed]\n")]
        [TestCase("name: GE_Hit\nduration: {policy: Instant}\nmodifiers:\n  - attribute: Health\n    operation: Add\n    magnitude: -1\n",
                  "name: GE_Hit\ndurationPolicy: Instant\nmodifiers:\n  - attribute: Health\n    operation: Add\n    magnitude: -1\n")]
        public void Effect_DurationGroup_ReadsAsPolicyAndDuration(string shortForm, string longForm) =>
            AssertSame(shortForm, longForm);

        [Test]
        public void Effect_PeriodSeconds_IsThePeriod() =>
            AssertSame("name: GE_Poison\ndurationPolicy: Infinite\nperiod: {seconds: 1, executeOnApplication: true}\n",
                       "name: GE_Poison\ndurationPolicy: Infinite\nperiod: {period: 1, executeOnApplication: true}\n");

        [Test]
        public void Effect_QualifiedAttributes_AreTheBareAttributes() =>
            AssertSame(
                "name: GE_Bribe\ndurationPolicy: Instant\nmodifiers:\n  - attribute: Fugitive.Cash\n    operation: Add\n    magnitude:\n" +
                "      type: AttributeBased\n      backingAttribute: Fugitive.Greed\n      coefficient: -2\n",
                "name: GE_Bribe\ndurationPolicy: Instant\nmodifiers:\n  - attribute: Cash\n    operation: Add\n    magnitude:\n" +
                "      type: AttributeBased\n      backingAttribute: Greed\n      coefficient: -2\n");

        [Test]
        public void AttributeSet_QualifiedBound_IsTheBareAttribute() =>
            AssertSame(
                "name: Vitals\nattributes:\n  - name: MaxHealth\n    defaultBaseValue: 100\n  - name: Health\n    defaultBaseValue: 100\n    min: 0\n    max: Vitals.MaxHealth\n",
                "name: Vitals\nattributes:\n  - name: MaxHealth\n    defaultBaseValue: 100\n  - name: Health\n    defaultBaseValue: 100\n    min: 0\n    max: MaxHealth\n");

        [Test]
        public void Controller_QualifiedAttribute_IsTheBareAttribute() =>
            AssertSame(
                "ownerActor: Hero\nattributeSets:\n  - name: Vitals\n    attributes:\n      - name: Vitals.Health\n        baseValue: 50\n",
                "ownerActor: Hero\nattributeSets:\n  - name: Vitals\n    attributes:\n      - name: Health\n        baseValue: 50\n");

        [Test]
        public void AttributeSet_QualifiedNumericBound_IsAReference() =>
            AssertSame(
                "name: Vitals\nattributes:\n  - name: \"100\"\n    defaultBaseValue: 50\n  - name: Health\n    defaultBaseValue: 10\n    max: Vitals.100\n",
                "name: Vitals\nattributes:\n  - name: \"100\"\n    defaultBaseValue: 50\n  - name: Health\n    defaultBaseValue: 10\n    max: \"100\"\n");

        [TestCase("null")]
        public void Controller_QualifiedAttribute_StaysAString(string attr) =>
            AssertSame(
                $"ownerActor: Hero\nattributeSets:\n  - name: Vitals\n    attributes:\n      - name: Vitals.{attr}\n        baseValue: 50\n",
                $"ownerActor: Hero\nattributeSets:\n  - name: Vitals\n    attributes:\n      - name: \"{attr}\"\n        baseValue: 50\n");

        [Test]
        public void PackWorld_ReadsShortForms()
        {
            string root = System.IO.Path.Combine(Application.temporaryCachePath, "ugas-short-form-pack");
            string entities = System.IO.Path.Combine(root, "p", "entities");
            if (System.IO.Directory.Exists(root)) System.IO.Directory.Delete(root, true);
            System.IO.Directory.CreateDirectory(entities);
            System.IO.File.WriteAllText(System.IO.Path.Combine(entities, "pack.yaml"),
                "name: Vitals\nattributes:\n  - name: Health\n    defaultBaseValue: 100\n---\n" +
                "name: GE_Poison\nduration: {policy: HasDuration, seconds: 4}\nperiod: {seconds: 1}\n" +
                "modifiers:\n  - attribute: Vitals.Health\n    operation: Add\n    magnitude: -1\n---\n" +
                "name: GC_Hero\nownerActor: Hero\nattributeSets:\n  - name: Vitals\n    attributes:\n      - name: Vitals.Health\n        baseValue: 50\n");
            string scenario = System.IO.Path.Combine(root, "scenario.json");
            System.IO.File.WriteAllText(scenario,
                @"{""id"":""short-form-pack"",""duration"":1,""pack"":{""name"":""p"",""controller"":""GC_Hero""},""timeline"":[],""expect"":[]}");
            try
            {
                var s = Conformance.Scenario.LoadFile(scenario);
                using (var world = Conformance.WorldBuilder.Build(s, root))
                {
                    var effect = world.Effects["GE_Poison"];
                    Assert.That(effect.DurationPolicy, Is.EqualTo(DurationPolicy.HasDuration));
                    Assert.That(effect.Period.Period, Is.EqualTo(1d));
                    Assert.That(effect.Modifiers[0].Attribute, Is.EqualTo("Health"));
                    var start = world.Controllers[0].Config.StartingAttributeValues;
                    Assert.That(start.Count, Is.EqualTo(1));
                    Assert.That(start[0].AttributeName, Is.EqualTo("Health"));
                }
            }
            finally { System.IO.Directory.Delete(root, true); }
        }

        [TestCase("name: GE_Burn\ndurationPolicy: Instant\ndescription: Burns\nmetadata:\n  description: Burns the target\n")]
        [TestCase("name: GE_Haste\ndurationPolicy: HasDuration\nduration: {policy: HasDuration, seconds: 5}\n")]
        [TestCase("name: GE_Haste\nduration: {}\n")]
        [TestCase("name: GE_Haste\nduration: {policy: HasDuration}\n")]
        [TestCase("name: GE_Haste\nduration: {seconds: 0}\n")]
        [TestCase("name: GE_Haste\nduration: {seconds: -1}\n")]
        [TestCase("name: GE_Haste\nduration: {policy: Forever}\n")]
        [TestCase("name: GE_Haste\nduration: {seconds: 4, curve: C}\n")]
        [TestCase("name: GE_Haste\nduration: {type: Duration, seconds: 4}\n")]
        [TestCase("name: GE_Poison\ndurationPolicy: Infinite\nperiod: {period: 1, seconds: 1}\n")]
        [TestCase("name: GE_X\ndurationPolicy: Instant\nmodifiers:\n  - attribute: A.B.C\n    operation: Add\n    magnitude: 1\n")]
        [TestCase("name: Vitals\nattributes:\n  - name: Vitals.Health\n    defaultBaseValue: 100\n")]
        [TestCase("name: My.Vitals\nattributes:\n  - name: Health\n    defaultBaseValue: 100\n")]
        [TestCase("ownerActor: Hero\nattributeSets:\n  - name: Vitals\n    attributes:\n      - name: Combat.Health\n        baseValue: 50\n")]
        public void InvalidShortForm_IsRefused(string yaml) => AssertRefused(yaml);
    }
}
