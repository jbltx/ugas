using System;
using System.Collections.Generic;
using System.IO;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Input;
using Jbltx.Ugas.Scene;
using NUnit.Framework;
using UnityEditor;
using UnityEngine;
using Jbltx.Ugas.Editor;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// Imports one small file of each kind through the real <see cref="UgasSpecImporter"/> (AssetDatabase), so
    /// Unity's own checks on saved sub-assets run, such as a ScriptableObject sitting in a file of its own name.
    /// </summary>
    public sealed class RealImportTests
    {
        private string _folder;

        [SetUp]
        public void SetUp()
        {
            _folder = "Assets/UgasRealImport_" + Guid.NewGuid().ToString("N");
            Directory.CreateDirectory(_folder);
        }

        [TearDown]
        public void TearDown()
        {
            if (!string.IsNullOrEmpty(_folder) && !AssetDatabase.DeleteAsset(_folder))
            {
                if (Directory.Exists(_folder)) Directory.Delete(_folder, true);
                if (File.Exists(_folder + ".meta")) File.Delete(_folder + ".meta");
            }
            AssetDatabase.Refresh();
        }

        private Object Import(string fileName, string yaml)
        {
            string path = $"{_folder}/{fileName}";
            File.WriteAllText(path, yaml);
            var errors = new List<string>();
            Application.LogCallback onLog = (message, stack, type) =>
            {
                if (type != LogType.Log && type != LogType.Warning) lock (errors) errors.Add(message);
            };
            Application.logMessageReceivedThreaded += onLog;
            try { AssetDatabase.ImportAsset(path, ImportAssetOptions.ForceSynchronousImport); }
            finally { Application.logMessageReceivedThreaded -= onLog; }
            Assert.That(errors, Is.Empty, $"import of {fileName} logged errors");
            return AssetDatabase.LoadMainAssetAtPath(path);
        }

        private static void AssertType<T>(Object main) where T : Object
        {
            Assert.That(main, Is.Not.Null, "main asset did not load");
            Assert.That(main, Is.InstanceOf<T>());
        }

        [Test]
        public void AttributeSet_Imports()
            => AssertType<AttributeSetDefinition>(Import("set.ugasentity",
                "name: CoreStats\nattributes:\n  - name: Health\n    defaultBaseValue: 100.0\n"));

        [Test]
        public void Effect_Imports()
            => AssertType<GameplayEffectDefinition>(Import("effect.ugasentity",
                "name: GE_Damage\ndurationPolicy: Instant\nmodifiers:\n  - attribute: Health\n    operation: Add\n" +
                "    magnitude:\n      type: ScalableFloat\n      value: -25.0\n"));

        [Test]
        public void Ability_Imports()
            => AssertType<GameplayAbilityDefinition>(Import("ability.ugasentity", "kind: GameplayAbility\nname: GA_Fireball\n"));

        [Test]
        public void TagRegistry_Imports()
            => AssertType<GameplayTagRegistry>(Import("tags.ugasentity",
                "tags:\n  - tag: State.Alive\n    description: Entity is alive\n"));

        [Test]
        public void Controller_Imports()
            => AssertType<GameplayControllerConfig>(Import("controller.ugasentity",
                "name: GC_Goblin\nattributeSets:\n  - name: VitalsSet\n    attributes:\n      - name: Health\n" +
                "        baseValue: 60\nownedTags:\n  - Creature.Goblin\n"));

        [Test]
        public void InputMapping_Imports()
        {
            File.WriteAllText($"{_folder}/input_actions.yaml",
                "kind: InputAction\nname: Jump\nvalueType: Digital\ntriggerBehavior: OnPressed\n");
            var main = Import("mapping.ugasentity",
                "actionSet: OnFoot\nbindings:\n  - action: Jump\n    inputs:\n      - device: Keyboard\n        input: Key.Space\n");
            AssertType<InputMappingDefinition>(main);
        }

        [Test]
        public void Curve_Imports()
            => AssertType<CurveDefinition>(Import("curve.ugasentity",
                "name: DamageCurve\npoints:\n  - { in: 1, out: 25 }\n  - { in: 5, out: 60 }\n"));

        [Test]
        public void Scene_WithRegion_Imports()
        {
            string path = $"{_folder}/scene.ugasentity";
            var main = Import("scene.ugasentity",
                "name: Arena\nplacements: []\nregions:\n  - name: LavaPit\n    shape: Sphere\n    origin: [0, 0, 10]\n" +
                "    radius: 4\n    grantedTags:\n      - Zone.Hazard.Fire\n");
            AssertType<SceneDefinition>(main);
            bool hasRegion = false;
            foreach (var sub in AssetDatabase.LoadAllAssetsAtPath(path))
                if (sub is RegionDefinition) hasRegion = true;
            Assert.That(hasRegion, Is.True, "the scene's region was not saved as a sub-asset");
        }
    }
}
