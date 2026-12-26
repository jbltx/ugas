using System.Collections.Generic;
using System.Linq;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Editor.Yaml;
using Jbltx.Ugas.Spatial;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// Importer follow-ups (jbltx/ugas #354, #355): the public Build reads short forms like BuildAll, an ability
    /// target is one of the six names exactly, a target marks an ability, and the Import Spec Pack menu sees an input
    /// modifier written with a root id.
    /// </summary>
    public class ImporterFollowupTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private T Build<T>(string yaml) where T : Object
        {
            var built = UgasSpecImporter.Build((YamlMapping)YamlParser.Parse(yaml));
            if (built != null) _spawned.Add(built);
            return built as T;
        }

        [Test]
        public void Build_ReadsAnEffectsList_AsTasks()
        {
            var ability = Build<GameplayAbilityDefinition>("name: GA_Heal\neffects: [GE_Heal]\n");
            Assert.That(ability, Is.Not.Null);
            Assert.That(ability.Tasks, Is.Not.Empty);
        }

        [Test]
        public void Build_ReadsANumberMagnitude()
        {
            var effect = Build<GameplayEffectDefinition>(
                "name: GE_Heal\ndurationPolicy: Instant\nmodifiers:\n  - attribute: Health\n    operation: Add\n    magnitude: 5\n");
            Assert.That(effect, Is.Not.Null);
            Assert.That(effect.Modifiers[0].Magnitude.Value, Is.EqualTo(5f));
        }

        [TestCase("Allied, Any")]
        [TestCase("1")]
        [TestCase("allied")]
        public void AbilityTarget_RefusesAnythingButTheSixNames(string target)
        {
            var ability = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(ability);
            SpecEntityMapper.ResetNumberErrors();
            SpecEntityMapper.PopulateAbility(ability, (YamlMapping)YamlParser.Parse($"name: GA_X\ntarget: \"{target}\"\n"));
            Assert.That(SpecEntityMapper.TakeNumberErrors(), Has.Count.EqualTo(1));
            Assert.That(ability.Target, Is.Null);
        }

        [Test]
        public void Detect_NameAndTarget_IsAnAbility()
        {
            var entities = UgasSpecImporter.BuildAll("name: GA_Point\ntarget: Hostile\n", "ga.ugasentity", out var errors);
            _spawned.AddRange(entities);
            Assert.That(errors, Is.Empty);
            var ability = entities.OfType<GameplayAbilityDefinition>().Single();
            Assert.That(ability.Target, Is.EqualTo(Affiliation.Hostile));
        }

        [Test]
        public void ImportMenu_CopiesAModifierWrittenWithId()
        {
            Assert.That(SpecPackImportMenu.IsInputPackContext("input_modifiers.yaml",
                "id: IM_Dead\ntype: DeadZone\nparams:\n  innerThreshold: 0.2\n"), Is.True);
        }
    }
}
