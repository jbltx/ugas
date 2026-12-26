using System.Collections.Generic;
using System.Linq;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// The importer reads a Gameplay Controller's <c>abilities</c> (§4.6, jbltx/ugas #359): each entry becomes a
    /// granted ability, bound by name to an ability of the same file, and the controller grants it at start-up.
    /// </summary>
    [TestFixture]
    public class ControllerAbilityImportTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private List<Object> Import(string text, out List<string> errors)
        {
            var entities = UgasSpecImporter.BuildAll(text, "gc.ugasentity", out errors);
            _spawned.AddRange(entities);
            return entities;
        }

        private const string Hop = "kind: GameplayAbility\nname: GA_Hop\n---\n";

        [Test]
        public void LongFormEntry_IsGrantedAndBound()
        {
            var entities = Import(Hop + "name: GC_Frog\nabilities:\n  - abilityClass: GA_Hop\n", out var errors);
            Assert.That(errors, Is.Empty);
            var config = entities.OfType<GameplayControllerConfig>().Single();
            Assert.That(config.GrantedAbilities.Count, Is.EqualTo(1));
            Assert.That(config.GrantedAbilities[0].AbilityClass, Is.EqualTo("GA_Hop"));
            Assert.That(config.GrantedAbilities[0].Ability, Is.SameAs(entities.OfType<GameplayAbilityDefinition>().Single()));
            Assert.That(config.GrantedAbilities[0].Level, Is.EqualTo(1));
            Assert.That(config.GrantedAbilities[0].InputID, Is.Null.Or.Empty);
        }

        [Test]
        public void ShortFormEntry_IsAnAbilityName()
        {
            var entities = Import(Hop + "name: GC_Frog\nabilities:\n  - GA_Hop\n", out var errors);
            Assert.That(errors, Is.Empty);
            var config = entities.OfType<GameplayControllerConfig>().Single();
            Assert.That(config.GrantedAbilities.Count, Is.EqualTo(1));
            Assert.That(config.GrantedAbilities[0].Ability, Is.Not.Null);
            Assert.That(config.GrantedAbilities[0].Ability.AbilityName, Is.EqualTo("GA_Hop"));
        }

        [Test]
        public void LevelAndInputId_AreCarriedOver()
        {
            var entities = Import(Hop + "name: GC_Frog\nabilities:\n  - abilityClass: GA_Hop\n    level: 3\n    inputId: Jump\n", out var errors);
            Assert.That(errors, Is.Empty);
            var grant = entities.OfType<GameplayControllerConfig>().Single().GrantedAbilities[0];
            Assert.That(grant.Level, Is.EqualTo(3));
            Assert.That(grant.InputID, Is.EqualTo("Jump"));
        }

        [Test]
        public void UnknownAbilityName_StaysUnboundAndIsReportedByBind()
        {
            var entities = Import("name: GC_Frog\nabilities:\n  - GA_Nowhere\n", out var errors);
            Assert.That(errors, Is.Empty, "an ability may be defined in another file");
            var config = entities.OfType<GameplayControllerConfig>().Single();
            Assert.That(config.GrantedAbilities[0].Ability, Is.Null);
            Assert.That(config.BindGrantedAbilities(_ => null), Is.EqualTo(new[] { "GA_Nowhere" }));

            var go = new GameObject("UGAS Unknown Ability Test");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.Bootstrap(config);
            Assert.That(gc.GetGrantedAbilities(), Is.Empty);
        }

        [TestCase("abilities:\n  - abilityClass: GA_Hop\n    level: 0\n", "'level' must be an integer >= 1")]
        [TestCase("abilities:\n  - abilityClass: GA_Hop\n    level: 1.5\n", "'level' must be an integer >= 1")]
        [TestCase("abilities:\n  - abilityClass: GA_Hop\n    cooldown: 2\n", "unknown field 'cooldown'")]
        [TestCase("abilities:\n  - level: 2\n", "missing 'abilityClass'")]
        [TestCase("abilities:\n  - [GA_Hop]\n", "neither an ability name")]
        [TestCase("abilities: GA_Hop\n", "'abilities' must be a list")]
        public void InvalidEntry_IsRefused(string abilities, string reason)
        {
            var entities = Import(Hop + "name: GC_Frog\n" + abilities, out var errors);
            Assert.That(entities.OfType<GameplayControllerConfig>(), Is.Empty);
            Assert.That(errors.Count, Is.EqualTo(1));
            Assert.That(errors[0], Does.Contain(reason));
        }

        [Test]
        public void ImportedController_GrantsItsAbilitiesAtStartup()
        {
            var entities = Import(Hop + "name: GC_Frog\nabilities:\n  - abilityClass: GA_Hop\n    level: 2\n    inputId: Jump\n", out var errors);
            Assert.That(errors, Is.Empty);
            var config = entities.OfType<GameplayControllerConfig>().Single();

            var go = new GameObject("UGAS Ability Import Test");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.Bootstrap(config);

            var granted = gc.GetGrantedAbilities();
            Assert.That(granted.Count, Is.EqualTo(1));
            Assert.That(granted[0].Definition.AbilityName, Is.EqualTo("GA_Hop"));
            Assert.That(granted[0].Level, Is.EqualTo(2));
            Assert.That(granted[0].InputID, Is.EqualTo("Jump"));
        }
    }
}
