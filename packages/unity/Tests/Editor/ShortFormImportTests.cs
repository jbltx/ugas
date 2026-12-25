using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Editor.Yaml;
using NUnit.Framework;
using UnityEditor;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// draft.31 short forms (§4.6, §7.6, §9.4.2, §18.2): each reads the same as its long form.
    /// </summary>
    [TestFixture]
    public class ShortFormImportTests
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

        [Test]
        public void Effect_NumberMagnitudes_ReadAsScalableFloat()
        {
            AssertSame(
                "name: GE_Haste\ndurationPolicy: HasDuration\nduration: 5\nmodifiers:\n  - attribute: MoveSpeed\n    operation: Multiply\n    magnitude: 1.25\n",
                "name: GE_Haste\ndurationPolicy: HasDuration\nduration:\n  type: ScalableFloat\n  value: 5\nmodifiers:\n  - attribute: MoveSpeed\n    operation: Multiply\n    magnitude:\n      type: ScalableFloat\n      value: 1.25\n");
        }

        [TestCase("0")]
        [TestCase("-2")]
        [TestCase(".inf")]
        [TestCase("abc")]
        public void Effect_BadNumberDuration_IsRefused(string value)
        {
            var built = UgasSpecImporter.BuildAll("name: GE_Blink\ndurationPolicy: HasDuration\nduration: " + value + "\n",
                "bad.ugasentity", out var errors);
            Assert.That(built, Is.Empty);
            Assert.That(errors.Count, Is.EqualTo(1));
        }

        [Test]
        public void Effect_StringGrantedAbility_IsRefused()
        {
            var built = UgasSpecImporter.BuildAll("name: GE_Blessing\ndurationPolicy: Infinite\ngrantedAbilities:\n  - GA_Smite\n",
                "bad.ugasentity", out var errors);
            Assert.That(built, Is.Empty);
            Assert.That(errors.Count, Is.EqualTo(1));
        }

        [Test]
        public void Controller_ShortForms_ReadAsLongForms()
        {
            AssertSame(
                "name: GC_Slime\nattributeSets:\n  - VitalsSet\n  - name: MovementSet\n    attributes:\n      - name: MoveSpeed\n        baseValue: 3\nstartupEffects:\n  - GE_Passive_Regen\n  - effectClass: GE_Slime_Armor\n    level: 1\n",
                "name: GC_Slime\nownerActor: {}\nattributeSets:\n  - name: VitalsSet\n  - name: MovementSet\n    attributes:\n      - name: MoveSpeed\n        baseValue: 3\nstartupEffects:\n  - effectClass: GE_Passive_Regen\n  - effectClass: GE_Slime_Armor\n    level: 1\n");
        }

        [Test]
        public void Controller_WithoutOwnerActorOrSets_IsDetected()
        {
            var root = (YamlMapping)YamlParser.Parse("name: GC_Bare\nstartupEffects:\n  - GE_Regen\n");
            Assert.That(SpecEntityMapper.Detect(root), Is.EqualTo(SpecEntityKind.GameplayController));
            Assert.That(SpecEntityMapper.ReadShortForms(root), Is.Null);
            var config = ScriptableObject.CreateInstance<GameplayControllerConfig>();
            SpecEntityMapper.PopulateController(config, root);
            Assert.That(config.StartupEffects.Count, Is.EqualTo(1));
            Assert.That(config.StartupEffects[0].EffectClass, Is.EqualTo("GE_Regen"));
            Assert.That(config.StartupEffects[0].Level, Is.EqualTo(1));
            Object.DestroyImmediate(config);
        }

        [Test]
        public void Controller_StringAbility_ReadsAsAbilityClass()
        {
            var root = (YamlMapping)YamlParser.Parse("name: GC\nabilities:\n  - GA_Hop\n");
            var entry = SpecEntityMapper.EntryMapping(((YamlSequence)root.Get("abilities")).Items[0], "abilityClass");
            Assert.That(YamlParser.AsString(entry.Get("abilityClass")), Is.EqualTo("GA_Hop"));
        }

        [Test]
        public void TagRegistry_StringEntries_ReadAsTag()
        {
            AssertSame(
                "tags:\n  - State.Stunned\n  - tag: State.Alive\n    description: Entity is alive\n",
                "tags:\n  - tag: State.Stunned\n  - tag: State.Alive\n    description: Entity is alive\n");
        }
    }
}
