using System.Linq;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Editor.Yaml;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// draft.32 format: lowerCamelCase keys, flat attribute bounds, top-level ability tag lists, a controller's
    /// <c>abilities</c>, and the optional root <c>kind</c> that decides the type.
    /// </summary>
    [TestFixture]
    public class FormatImportTests
    {
        private static T ImportOne<T>(string yaml) where T : Object
        {
            var built = UgasSpecImporter.BuildAll(yaml, "doc.ugasentity", out var errors);
            Assert.That(errors, Is.Empty);
            Assert.That(built.Count, Is.EqualTo(1));
            Assert.That(built[0], Is.InstanceOf<T>());
            return (T)built[0];
        }

        private static SpecEntityKind Detect(string yaml) => SpecEntityMapper.Detect((YamlMapping)YamlParser.Parse(yaml));

        [TestCase("kind: AttributeSet\nname: S\n", SpecEntityKind.AttributeSet)]
        [TestCase("kind: TagRegistry\n", SpecEntityKind.GameplayTagRegistry)]
        [TestCase("kind: GameplayEffect\nname: GE\n", SpecEntityKind.GameplayEffect)]
        [TestCase("kind: GameplayAbility\nname: GA\n", SpecEntityKind.GameplayAbility)]
        [TestCase("kind: GameplayController\nname: GC\n", SpecEntityKind.GameplayController)]
        [TestCase("kind: Curve\nname: C\n", SpecEntityKind.Curve)]
        [TestCase("kind: InputMapping\nactionSet: OnFoot\n", SpecEntityKind.InputMapping)]
        public void Kind_DecidesTheType(string yaml, SpecEntityKind expected)
        {
            Assert.That(Detect(yaml), Is.EqualTo(expected));
        }

        [Test]
        public void Kind_DecidesOverKeysAndSchema()
        {
            // The keys and $schema say effect; the kind says ability.
            const string yaml = "$schema: https://raw.githubusercontent.com/jbltx/ugas/1.0.0-draft.32/schemas/gameplay_effect.json\n"
                + "kind: GameplayAbility\nname: GA_Odd\ndurationPolicy: Instant\n";
            Assert.That(Detect(yaml), Is.EqualTo(SpecEntityKind.GameplayAbility));
            var ability = ImportOne<GameplayAbilityDefinition>(yaml);
            Assert.That(ability.AbilityName, Is.EqualTo("GA_Odd"));
            Object.DestroyImmediate(ability);
        }

        [TestCase("kind: Effects\nname: GE\ndurationPolicy: Instant\n")]
        [TestCase("kind: gameplay_effect\nname: GE\ndurationPolicy: Instant\n")]
        [TestCase("kind: [GameplayEffect]\nname: GE\ndurationPolicy: Instant\n")]
        public void UnknownKind_IsRefused(string yaml)
        {
            Assert.That(Detect(yaml), Is.EqualTo(SpecEntityKind.Unknown));
            var built = UgasSpecImporter.BuildAll(yaml, "bad.ugasentity", out var errors);
            Assert.That(built, Is.Empty);
            Assert.That(errors.Single(), Does.Contain("unknown kind"));
        }

        [Test]
        public void SpecKindNotImported_IsReportedByName()
        {
            var built = UgasSpecImporter.BuildAll("kind: Scene\nname: Arena\nplacements: []\n", "scene.ugasentity", out var errors);
            Assert.That(built, Is.Empty);
            Assert.That(errors.Single(), Does.Contain("is a Scene"));
        }

        [Test]
        public void Attribute_FlatMinAndMax_AreItsBounds()
        {
            var set = ImportOne<AttributeSetDefinition>(
                "name: Vitals\nattributes:\n  - name: MaxHealth\n    defaultBaseValue: 100\n"
                + "  - name: Health\n    defaultBaseValue: 100\n    min: 0\n    max: MaxHealth\n"
                + "    metadata:\n      uiCategory: Vitals\n");
            var health = set.Attributes[1];
            Assert.That(health.Min.Enabled && !health.Min.IsReference && health.Min.Literal == 0f, Is.True);
            Assert.That(health.Max.Enabled && health.Max.IsReference, Is.True);
            Assert.That(health.Max.AttributeReference, Is.EqualTo("MaxHealth"));
            Assert.That(health.UICategory, Is.EqualTo("Vitals"));
            Assert.That(set.Attributes[0].Min.Enabled || set.Attributes[0].Max.Enabled, Is.False);
            Object.DestroyImmediate(set);
        }

        [Test]
        public void Attribute_ClampingBlock_IsNotRead()
        {
            var set = ImportOne<AttributeSetDefinition>(
                "name: Vitals\nattributes:\n  - name: Health\n    clamping:\n      min: 0\n      max: 100\n");
            Assert.That(set.Attributes[0].Min.Enabled || set.Attributes[0].Max.Enabled, Is.False);
            Object.DestroyImmediate(set);
        }

        [Test]
        public void Ability_TopLevelTagLists_AreRead()
        {
            const string yaml = "name: GA_Slash\nabilityTags: [Ability.Melee]\nblockAbilitiesWithTags: [Ability.Cast]\n"
                + "cancelAbilitiesWithTags: [Ability.Channel]\nactivationRequiredTags: [State.Armed]\n"
                + "activationBlockedTags: [State.Stunned]\nactivationOwnedTags: [State.Attacking]\n";
            Assert.That(Detect(yaml), Is.EqualTo(SpecEntityKind.GameplayAbility), "the tag lists alone mark an ability");
            var ability = ImportOne<GameplayAbilityDefinition>(yaml);
            var tags = ability.Tags;
            Assert.That(tags.AbilityTags, Is.EqualTo(new[] { "Ability.Melee" }));
            Assert.That(tags.BlockAbilitiesWithTags, Is.EqualTo(new[] { "Ability.Cast" }));
            Assert.That(tags.CancelAbilitiesWithTags, Is.EqualTo(new[] { "Ability.Channel" }));
            Assert.That(tags.ActivationRequiredTags, Is.EqualTo(new[] { "State.Armed" }));
            Assert.That(tags.ActivationBlockedTags, Is.EqualTo(new[] { "State.Stunned" }));
            Assert.That(tags.ActivationOwnedTags, Is.EqualTo(new[] { "State.Attacking" }));
            Object.DestroyImmediate(ability);
        }

        [Test]
        public void Ability_CoreTaskParams_AreRead()
        {
            var ability = ImportOne<GameplayAbilityDefinition>(
                "name: GA_Zap\ntasks:\n  - type: WaitDelay\n    params:\n      duration: 0.5\n"
                + "  - type: ApplyEffectToOwner\n    params:\n      effectClass: GE_Zap\n"
                + "  - type: PlayMontage\n    params:\n      montageToPlay: Anim_Zap\n");
            var tasks = ability.Tasks;
            Assert.That(tasks[0].Params.Single().Key, Is.EqualTo("Duration"));
            Assert.That(tasks[1].Params.Single().Key, Is.EqualTo("EffectClass"));
            Assert.That(tasks[1].Params.Single().Value, Is.EqualTo("GE_Zap"));
            Assert.That(tasks[2].Params.Single().Key, Is.EqualTo("montageToPlay"), "a custom task's params are kept as authored");
            Object.DestroyImmediate(ability);
        }

        [Test]
        public void Controller_Abilities_MarkAController()
        {
            Assert.That(Detect("name: GC_Hero\nabilities:\n  - abilityClass: GA_Hop\n    inputId: Jump\n"),
                Is.EqualTo(SpecEntityKind.GameplayController));
            // An effect keeps grantedAbilities, so it never marks a controller; draft.33: an effect may leave out
            // durationPolicy, so it marks an effect (an inferred Instant one, which the importer then refuses).
            Assert.That(Detect("name: GC_Hero\ngrantedAbilities:\n  - abilityClass: GA_Hop\n"), Is.EqualTo(SpecEntityKind.GameplayEffect));
        }

        [Test]
        public void Controller_OwnerActorId_IsCamelCase()
        {
            var config = ImportOne<GameplayControllerConfig>(
                "kind: GameplayController\nname: GC_Hero\nownerActor:\n  actorId: Hero_01\n  actorType: PlayerCharacter\n"
                + "attributeSets:\n  - name: Vitals\n    attributes:\n      - name: Health\n        baseValue: 50\n");
            Assert.That(config.StartingAttributeValues.Single().BaseValue, Is.EqualTo(50f));
            Object.DestroyImmediate(config);
        }
    }
}
