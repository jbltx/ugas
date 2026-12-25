using System.Linq;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Editor.Yaml;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// A pack entity file may hold several entities as `---`-separated YAML documents. The parser
    /// returns each document on its own, and the importer turns each into its own definition, instead
    /// of merging them (which lost all but the last value of every shared key).
    /// </summary>
    public class YamlMultiDocumentTests
    {
        private const string TwoEffects =
            "# comment\n" +
            "name: GE_Form\n" +
            "durationPolicy: Infinite\n" +
            "grantedTags:\n" +
            "  - State.PowerUp.Super\n" +
            "---\n" +
            "name: GE_Heal\n" +
            "durationPolicy: Instant\n" +
            "modifiers:\n" +
            "  - attribute: Health\n" +
            "    operation: Add\n" +
            "    magnitude:\n" +
            "      type: ScalableFloat\n" +
            "      value: 1.0\n";

        [Test]
        public void ParseAll_ReturnsOneDocumentPerSeparator()
        {
            var docs = YamlParser.ParseAll(TwoEffects);
            Assert.That(docs.Count, Is.EqualTo(2));
            Assert.That(YamlParser.AsString(((YamlMapping)docs[0]).Get("name")), Is.EqualTo("GE_Form"));
            Assert.That(YamlParser.AsString(((YamlMapping)docs[1]).Get("name")), Is.EqualTo("GE_Heal"));
        }

        [Test]
        public void ParseAll_SkipsAnEmptyLeadingDocument()
        {
            var docs = YamlParser.ParseAll("---\nname: A\n");
            Assert.That(docs.Count, Is.EqualTo(1));
        }

        [Test]
        public void Parse_RefusesSeveralDocuments_InsteadOfMergingThem()
        {
            Assert.Throws<YamlParseException>(() => YamlParser.Parse(TwoEffects));
        }

        [Test]
        public void Build_TurnsEachDocumentIntoItsOwnDefinition()
        {
            var built = YamlParser.ParseAll(TwoEffects)
                .Select(d => (GameplayEffectDefinition)UgasSpecImporter.Build((YamlMapping)d)).ToList();
            try
            {
                Assert.That(built.Select(e => e.EffectName), Is.EqualTo(new[] { "GE_Form", "GE_Heal" }));
                Assert.That(built[0].DurationPolicy, Is.EqualTo(DurationPolicy.Infinite));
                Assert.That(built[0].Modifiers.Count, Is.EqualTo(0));
                Assert.That(built[1].DurationPolicy, Is.EqualTo(DurationPolicy.Instant));
                Assert.That(built[1].Modifiers.Count, Is.EqualTo(1));
            }
            finally
            {
                foreach (var e in built) Object.DestroyImmediate(e);
            }
        }

        [Test]
        public void BuildAll_ProducesOneDefinitionPerEntity_InFileOrder()
        {
            var built = UgasSpecImporter.BuildAll(TwoEffects + "---\nNotAnEntity: true\n", "test.ugasentity", out var errors);
            try
            {
                Assert.That(built.Cast<GameplayEffectDefinition>().Select(e => e.EffectName),
                    Is.EqualTo(new[] { "GE_Form", "GE_Heal" }));
                Assert.That(built.Select(e => e.name), Is.EqualTo(new[] { "GE_Form", "GE_Heal" }));
                Assert.That(errors.Count, Is.EqualTo(1), "the unknown third document is reported, not merged");
            }
            finally
            {
                foreach (var e in built) Object.DestroyImmediate(e);
            }
        }

        [Test]
        public void ImportIdentifiers_KeepMainForTheFirstEntity_AndAreUniqueForTheRest()
        {
            var built = UgasSpecImporter.BuildAll(TwoEffects + "---\n" + TwoEffects, "t.ugasentity", out var errors);
            try
            {
                Assert.That(errors, Is.Empty);
                var ids = UgasSpecImporter.ImportIdentifiers(built);
                Assert.That(ids[0], Is.EqualTo("main"));
                Assert.That(ids, Is.EqualTo(new[] { "main", "GE_Heal", "GE_Form", "GE_Heal#2" }));
            }
            finally
            {
                foreach (var e in built) Object.DestroyImmediate(e);
            }
        }
    }
}
