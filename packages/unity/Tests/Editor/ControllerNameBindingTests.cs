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
    /// The importer binds a Gameplay Controller's attribute sets and startup effects (§4.6) by name, as it binds its
    /// abilities: a definition of the same file is bound at import, the others with GameplayControllerConfig.BindNames.
    /// </summary>
    [TestFixture]
    public class ControllerNameBindingTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private List<Object> Import(string text)
        {
            var entities = UgasSpecImporter.BuildAll(text, "gc.ugasentity", out var errors);
            _spawned.AddRange(entities);
            Assert.That(errors, Is.Empty);
            return entities;
        }

        private UgasController Start(GameplayControllerConfig config)
        {
            var go = new GameObject("UGAS Controller Binding Test");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.Bootstrap(config);
            return gc;
        }

        private const string Vitals = "kind: AttributeSet\nname: Vitals\nattributes:\n  - name: Health\n    defaultBaseValue: 100\n  - name: Mana\n    defaultBaseValue: 30\n---\n";
        private const string Shield = "kind: GameplayEffect\nname: GE_Shield\ndurationPolicy: Infinite\nmodifiers:\n  - attribute: Health\n    operation: Add\n    magnitude:\n      type: ScalableFloat\n      value: 5\n---\n";

        [Test]
        public void AttributeSetInTheSameFile_IsBoundAndRegisteredAtStartingValues()
        {
            var entities = Import(Vitals + "name: GC_Knight\nattributeSets:\n  - name: Vitals\n    attributes:\n      - name: Health\n        baseValue: 80\n");
            var config = entities.OfType<GameplayControllerConfig>().Single();
            Assert.That(config.AttributeSetNames, Is.EqualTo(new[] { "Vitals" }));
            Assert.That(config.AttributeSets.Single(), Is.SameAs(entities.OfType<AttributeSetDefinition>().Single()));

            var gc = Start(config);
            Assert.That(gc.AttributeSets.ContainsKey("Vitals"));
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(80f));
            Assert.That(gc.GetCurrentValue("Mana"), Is.EqualTo(30f));
        }

        [Test]
        public void StartupEffectInTheSameFile_IsBoundAndApplied()
        {
            var entities = Import(Vitals + Shield + "name: GC_Knight\nattributeSets: [Vitals]\nstartupEffects:\n  - GE_Shield\n");
            var config = entities.OfType<GameplayControllerConfig>().Single();
            Assert.That(config.StartupEffects.Single().Effect, Is.SameAs(entities.OfType<GameplayEffectDefinition>().Single()));

            var gc = Start(config);
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(105f));
        }

        [Test]
        public void NamesFromAnotherFile_StayUnbound_AndBindNamesResolvesThem()
        {
            var config = Import("name: GC_Knight\nattributeSets: [Vitals]\nstartupEffects: [GE_Shield]\nabilities: [GA_Slash]\n")
                .OfType<GameplayControllerConfig>().Single();
            Assert.That(config.AttributeSets.Single(), Is.Null);
            Assert.That(config.StartupEffects.Single().Effect, Is.Null);
            Assert.That(config.GrantedAbilities.Single().Ability, Is.Null);

            var other = Import(Vitals + Shield + "kind: GameplayAbility\nname: GA_Slash\n");
            var set = other.OfType<AttributeSetDefinition>().Single();
            var effect = other.OfType<GameplayEffectDefinition>().Single();
            var ability = other.OfType<GameplayAbilityDefinition>().Single();
            var unresolved = config.BindNames(n => n == "Vitals" ? set : null,
                n => n == "GE_Shield" ? effect : null, n => n == "GA_Slash" ? ability : null);
            Assert.That(unresolved, Is.Empty);
            Assert.That(config.AttributeSets.Single(), Is.SameAs(set));
            Assert.That(config.StartupEffects.Single().Effect, Is.SameAs(effect));
            Assert.That(config.GrantedAbilities.Single().Ability, Is.SameAs(ability));

            var gc = Start(config);
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(100f));
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(105f));
        }

        [Test]
        public void UnresolvedNames_AreReturnedInOrder()
        {
            var config = Import("name: GC_Knight\nattributeSets: [Vitals, Stamina]\nstartupEffects: [GE_Shield]\nabilities: [GA_Slash]\n")
                .OfType<GameplayControllerConfig>().Single();
            Assert.That(config.BindNames(_ => null, _ => null, _ => null),
                Is.EqualTo(new[] { "Vitals", "Stamina", "GE_Shield", "GA_Slash" }));
            Assert.That(config.BindAttributeSets(_ => null), Is.EqualTo(new[] { "Vitals", "Stamina" }));
            Assert.That(config.BindStartupEffects(_ => null), Is.EqualTo(new[] { "GE_Shield" }));
        }
    }
}
