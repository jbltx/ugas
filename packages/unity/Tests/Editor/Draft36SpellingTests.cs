using Jbltx.Ugas.Editor;
using NUnit.Framework;
using UnityEditor;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// draft.36 spellings (§1.3, §4.6, §5.7, §6.5, §7, §9.4): each reads the same as its long form; the invalid ones are refused.
    /// </summary>
    [TestFixture]
    public class Draft36SpellingTests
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

        [TestCase("id: GE_Heal\ndurationPolicy: Instant\n", "name: GE_Heal\ndurationPolicy: Instant\n")]
        [TestCase("id: GA_Heal\nabilityTags: [Ability.Heal]\n", "name: GA_Heal\nabilityTags: [Ability.Heal]\n")]
        [TestCase("id: Vitals\nattributes:\n  - name: Health\n    defaultBaseValue: 100\n",
                  "name: Vitals\nattributes:\n  - name: Health\n    defaultBaseValue: 100\n")]
        [TestCase("id: GC_Hero\nattributeSets:\n  - name: Vitals\n", "name: GC_Hero\nattributeSets:\n  - name: Vitals\n")]
        public void RootId_IsTheRootName(string shortForm, string longForm) => AssertSame(shortForm, longForm);

        [TestCase("default")]
        [TestCase("base")]
        [TestCase("initial")]
        public void StartValueSpellings_AreDefaultBaseValue(string key) =>
            AssertSame($"name: Vitals\nattributes:\n  - name: Health\n    {key}: 100\n",
                       "name: Vitals\nattributes:\n  - name: Health\n    defaultBaseValue: 100\n");

        [Test]
        public void AttributesMapping_IsTheList() =>
            AssertSame("name: Vitals\nattributes:\n  MaxHealth:\n    default: 100\n  Health:\n    base: 100\n    min: 0\n    max: MaxHealth\n",
                       "name: Vitals\nattributes:\n  - name: MaxHealth\n    defaultBaseValue: 100\n  - name: Health\n    defaultBaseValue: 100\n    min: 0\n    max: MaxHealth\n");

        [Test]
        public void ControllerSetAndInitial_AreNameAndAttributes() =>
            AssertSame("name: GC_Hero\nattributeSets:\n  - set: Vitals\n    initial: {MaxHealth: 120, Vitals.Health: 80}\n",
                       "name: GC_Hero\nattributeSets:\n  - name: Vitals\n    attributes:\n      - name: MaxHealth\n        baseValue: 120\n      - name: Health\n        baseValue: 80\n");

        [Test]
        public void TagEntryName_IsTheTag() =>
            AssertSame("tags:\n  - name: State.Stunned\n    description: Unable to act\n",
                       "tags:\n  - tag: State.Stunned\n    description: Unable to act\n");

        [TestCase("op: add", "operation: Add")]
        [TestCase("op: addPost", "operation: AddPost")]
        [TestCase("op: Multiply", "operation: Multiply")]
        [TestCase("operation: override", "operation: Override")]
        public void ModifierOp_IsTheOperation(string shortForm, string longForm) =>
            AssertSame($"name: GE_Bless\ndurationPolicy: Infinite\nmodifiers:\n  - attribute: Health\n    {shortForm}\n    magnitude: 2\n",
                       $"name: GE_Bless\ndurationPolicy: Infinite\nmodifiers:\n  - attribute: Health\n    {longForm}\n    magnitude: 2\n");

        [TestCase("name: GE_Heal\nid: GE_Heal\ndurationPolicy: Instant\n")]
        [TestCase("name: Vitals\nattributes:\n  - id: Health\n    defaultBaseValue: 100\n")]
        [TestCase("name: Vitals\nattributes:\n  - name: Health\n    base: 100\n    initial: 100\n")]
        [TestCase("name: Vitals\nattributes:\n  Vitals.Health:\n    default: 100\n")]
        [TestCase("name: Vitals\nattributes:\n  Health:\n    name: Health\n    default: 100\n")]
        [TestCase("name: Vitals\nattributes:\n  Health: 100\n")]
        [TestCase("name: GC_Hero\nattributeSets:\n  - name: Vitals\n    set: Vitals\n")]
        [TestCase("name: GC_Hero\nattributeSets:\n  - set: Vitals\n    initial: {Health: full}\n")]
        [TestCase("name: GC_Hero\nattributeSets:\n  - set: Vitals\n    initial: {Health: 100}\n    attributes:\n      - name: Health\n        baseValue: 100\n")]
        [TestCase("tags:\n  - tag: State.Stunned\n    name: State.Stunned\n")]
        [TestCase("name: GE_Heal\ndurationPolicy: Instant\nmodifiers:\n  - {attribute: Health, op: Add, operation: Add, magnitude: 20}\n")]
        [TestCase("name: GE_Heal\ndurationPolicy: Instant\nmodifiers:\n  - {attribute: Health, op: set, magnitude: 20}\n")]
        [TestCase("name: GE_Heal\ndurationPolicy: Instant\nmodifiers:\n  - {attribute: Health, op: ADD, magnitude: 20}\n")]
        [TestCase("name: GE_Heal\ndurationPolicy: Instant\nmodifiers:\n  - {attribute: Health, magnitude: 20}\n")]
        public void Invalid_IsRefused(string yaml) => AssertRefused(yaml);
    }
}
