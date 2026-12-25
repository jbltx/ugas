using System.Collections.Generic;
using System.IO;
using System.Linq;
using Jbltx.Ugas.Abilities;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Input;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Tests.Editor.Conformance;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// §11.5 axis bindings, HoldThreshold and Tags.RequiredTags, and §11.6 modifiers resolved by name from the pack.
    /// </summary>
    [TestFixture]
    public class InputAxisBindingTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private static InputBinding Axis(params (string device, string input)[] inputs) => new InputBinding
        {
            Action = "Look",
            Kind = BindingKind.Axis,
            Inputs = inputs.Select(i => new DeviceInput(i.device, i.input)).ToList(),
        };

        [Test]
        public void AxisBinding_ComponentsAreReadIndependently()
        {
            var src = new DictionaryInputSource();
            var b = Axis(("Mouse", "Mouse.Axis.X"), ("Mouse", "Mouse.Axis.Y"));
            src.Set("Mouse", "Mouse.Axis.X", 0.5f);
            Assert.That(InputMappingResolver.Resolve(b, src), Is.EqualTo(new Vector3(0.5f, 0f, 0f)), "a Y at rest does not gate X (not a chord)");
            src.Set("Mouse", "Mouse.Axis.Y", -0.25f);
            Assert.That(InputMappingResolver.Resolve(b, src), Is.EqualTo(new Vector3(0.5f, -0.25f, 0f)));
        }

        [Test]
        public void AxisBinding_ThreeEntriesFillXYZ()
        {
            var src = new DictionaryInputSource();
            src.Set("Gyro", "Gyro.Pitch", 0.1f);
            src.Set("Gyro", "Gyro.Yaw", 0.2f);
            src.Set("Gyro", "Gyro.Roll", 0.3f);
            var b = Axis(("Gyro", "Gyro.Pitch"), ("Gyro", "Gyro.Yaw"), ("Gyro", "Gyro.Roll"));
            Assert.That(InputMappingResolver.Resolve(b, src), Is.EqualTo(new Vector3(0.1f, 0.2f, 0.3f)));
        }

        [Test]
        public void AxisBinding_Single2DInputYieldsBothComponents()
        {
            var src = new DictionaryInputSource();
            src.SetVector("Gamepad", "Gamepad.RightStick", new Vector2(0.3f, -0.6f));
            Assert.That(InputMappingResolver.Resolve(Axis(("Gamepad", "Gamepad.RightStick")), src), Is.EqualTo(new Vector3(0.3f, -0.6f, 0f)));
        }

        [Test]
        public void AxisBinding_VectorIsTheRawValueOfTheModifierPipeline()
        {
            var src = new DictionaryInputSource();
            src.Set("Mouse", "Mouse.Axis.X", 3f);
            src.Set("Mouse", "Mouse.Axis.Y", 4f);
            var b = Axis(("Mouse", "Mouse.Axis.X"), ("Mouse", "Mouse.Axis.Y"));
            b.Modifiers.Add(new InputModifierDefinition { Type = InputModifierType.RadialScaling, MaxRadius = 1f });
            var v = InputMappingResolver.Resolve(b, src);
            Assert.That(v.x, Is.EqualTo(0.6f).Within(1e-4f));
            Assert.That(v.y, Is.EqualTo(0.8f).Within(1e-4f));
        }

        [Test]
        public void Modifiers_NewTypes()
        {
            var v = new Vector3(0.5f, 0.25f, 1f);
            Assert.That(InputModifiers.Apply(new InputModifierDefinition { Type = InputModifierType.AxisScale, ScaleX = 2f, ScaleY = 4f, ScaleZ = 0f }, v),
                Is.EqualTo(new Vector3(1f, 1f, 0f)));
            Assert.That(InputModifiers.Apply(new InputModifierDefinition { Type = InputModifierType.AxisSwizzle, SwizzleOrder = "YXZ" }, v),
                Is.EqualTo(new Vector3(0.25f, 0.5f, 1f)));
            Assert.That(InputModifiers.Apply(new InputModifierDefinition
                { Type = InputModifierType.Sensitivity, Multiplier = 2f, PerAxisMultiplier = true, MultiplierX = 1f, MultiplierY = 4f }, v),
                Is.EqualTo(new Vector3(0.5f, 1f, 2f)), "MultiplierX/Y replace Multiplier on X/Y");
            var curve = new InputModifierDefinition
            {
                Type = InputModifierType.ResponseCurve, CurveType = ResponseCurveType.Custom,
                CurvePoints = new List<Vector2> { new Vector2(0f, 0f), new Vector2(0.5f, 0.1f), new Vector2(1f, 1f) },
            };
            var c = InputModifiers.Apply(curve, new Vector3(-0.75f, 0.25f, 0f));
            Assert.That(c.x, Is.EqualTo(-0.55f).Within(1e-4f));
            Assert.That(c.y, Is.EqualTo(0.05f).Within(1e-4f));
            curve.CurvePoints = null;
            Assert.That(InputModifiers.Apply(curve, v), Is.EqualTo(v), "a Custom curve without points is linear");
        }

        // spec main §11.6 One-Component Values: a Digital/Axis1D value sits on X.
        [Test]
        public void Modifiers_OneComponentValues()
        {
            var x = new Vector3(-0.5f, 0f, 0f);
            var swizzle = new List<InputModifierDefinition> { new InputModifierDefinition { Type = InputModifierType.AxisSwizzle, SwizzleOrder = "YXZ" } };
            Assert.That(InputModifiers.Process(swizzle, x, true), Is.EqualTo(Vector3.zero));
            Assert.That(InputModifiers.Apply(new InputModifierDefinition { Type = InputModifierType.Normalize }, x), Is.EqualTo(new Vector3(-1f, 0f, 0f)));
            Assert.That(InputModifiers.Apply(new InputModifierDefinition { Type = InputModifierType.RadialScaling, MaxRadius = 0.25f }, x).x, Is.EqualTo(-0.25f).Within(1e-5f));
        }

        [Test]
        public void Modifiers_AuthoredZeroParameters_AreHonoured_NotReplacedByDefaults()
        {
            var v = new Vector3(0.3f, 0.4f, 0f);
            Assert.That(InputModifiers.Apply(new InputModifierDefinition { Type = InputModifierType.RadialScaling, MaxRadius = 0f }, v), Is.EqualTo(Vector3.zero));
            var curve = new InputModifierDefinition { Type = InputModifierType.ResponseCurve, CurveType = ResponseCurveType.Exponential, Exponent = 0f };
            var r = InputModifiers.Apply(curve, new Vector3(0.25f, -0.5f, 0f));
            Assert.That(r.x, Is.EqualTo(1f).Within(1e-5f));
            Assert.That(r.y, Is.EqualTo(-1f).Within(1e-5f));
            Assert.That(r.z, Is.EqualTo(0f));
        }

        [Test]
        public void CustomModifier_RunsRegisteredCalculator_OtherwisePassesThrough()
        {
            var m = new InputModifierDefinition { Type = InputModifierType.Custom, CalculatorClass = "Test_Halve" };
            Assert.That(InputModifiers.Apply(m, Vector3.one), Is.EqualTo(Vector3.one));
            InputModifiers.RegisterCustom("Test_Halve", v => v * 0.5f);
            try
            {
                Assert.That(InputModifiers.Apply(m, Vector3.one), Is.EqualTo(Vector3.one * 0.5f));
            }
            finally
            {
                InputModifiers.RegisterCustom("Test_Halve", null);
            }
        }

        // ---- importer: modifiers by name ----

        private const string Modifiers =
            "name: StickDeadzone\ntype: DeadZone\nparams:\n  deadZoneShape: Radial\n  innerThreshold: 0.15\n  outerThreshold: 0.95\nuserConfigurable: true\n" +
            "---\nname: Sens\ntype: Sensitivity\nparams:\n  multiplier: 3\n  multiplierY: 2\n" +
            "---\nname: Trig\ntype: TriggerThreshold\n";

        [Test]
        public void ModifierNames_ResolveFromThePack_WithSpecDefaults()
        {
            var pack = InputPackContext.FromFiles(new[] { ("input_modifiers.yaml", Modifiers) });
            string yaml = "actionSet: OnFoot\nbindings:\n  - action: Look\n    inputs:\n" +
                          "      - device: Gamepad\n        input: Gamepad.RightStick\n" +
                          "    modifiers:\n      - StickDeadzone\n      - Sens\n      - Trig\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors, pack);
            _spawned.AddRange(built);
            Assert.That(errors, Is.Empty);
            var mods = ((InputMappingDefinition)built.Single()).Bindings[0].Modifiers;
            Assert.That(mods.Select(m => m.Name), Is.EqualTo(new[] { "StickDeadzone", "Sens", "Trig" }), "pipeline order kept");
            Assert.That(mods[0].DeadZoneShape, Is.EqualTo(DeadZoneShape.Radial));
            Assert.That(mods[0].InnerThreshold, Is.EqualTo(0.15f));
            Assert.That(mods[0].UserConfigurable, Is.True);
            Assert.That(mods[1].MultiplierX, Is.EqualTo(3f), "MultiplierX defaults to Multiplier");
            Assert.That(mods[1].MultiplierY, Is.EqualTo(2f));
            Assert.That(mods[2].PressThreshold, Is.EqualTo(0.5f), "schema default");
        }

        // #167: a neighbouring document that spells its root name `id` (§1.3) is indexed by that name.
        [Test]
        public void PackDocuments_WithTheRootIdSpelling_AreFound()
        {
            var pack = InputPackContext.FromFiles(new[]
            {
                ("input_modifiers.yaml", "id: Dz\ntype: DeadZone\n---\nkind: InputModifier\nid: Sens\ntype: Sensitivity\n"),
                ("input_actions.yaml", "kind: InputAction\nid: Look\nvalueType: Axis2D\n"),
            });
            Assert.That(pack.TryGetModifier("Dz", out _, out var e1), Is.True, e1);
            Assert.That(pack.TryGetModifier("Sens", out _, out var e2), Is.True, e2);
            Assert.That(pack.TryGetActionValueType("Look", out var vt), Is.True);
            Assert.That(vt, Is.EqualTo(InputValueType.Axis2D));
        }

        [TestCase("null")]
        [TestCase("~")]
        [TestCase("")]
        public void NullModifierParam_IsOmitted_AndKeepsItsDefault(string empty)
        {
            string mods = $"name: M\ntype: DeadZone\nparams:\n  innerThreshold: {empty}\n  outerThreshold: {empty}\n  multiplierX: {empty}\n";
            var pack = InputPackContext.FromFiles(new[] { ("input_modifiers.yaml", mods) });
            string yaml = "actionSet: OnFoot\nbindings:\n  - action: Look\n    inputs:\n" +
                          "      - device: Gamepad\n        input: Gamepad.RightStick\n    modifiers:\n      - M\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors, pack);
            _spawned.AddRange(built);
            Assert.That(errors, Is.Empty);
            var m = ((InputMappingDefinition)built.Single()).Bindings[0].Modifiers.Single();
            Assert.That(m.InnerThreshold, Is.EqualTo(0f));
            Assert.That(m.OuterThreshold, Is.EqualTo(1f), "schema default");
            Assert.That(m.PerAxisMultiplier, Is.False);
        }

        [Test]
        public void NullCurvePointIn_IsRefused_BecauseItIsRequired()
        {
            var pack = InputPackContext.FromFiles(new[] { ("input_modifiers.yaml",
                "name: M\ntype: ResponseCurve\nparams:\n  curveType: Custom\n  curvePoints:\n    - {in: null, out: 1}\n") });
            string yaml = "actionSet: OnFoot\nbindings:\n  - action: Fire\n    inputs:\n" +
                          "      - device: Mouse\n        input: Mouse.LeftButton\n    modifiers:\n      - M\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors, pack);
            _spawned.AddRange(built);
            Assert.That(built, Is.Empty);
            Assert.That(errors.Single(), Does.Contain("'in'"));
        }

        // §11.5, a single entry of 'Inputs': declared ValueType (null = not in the pack) x input class -> kind or error.
        [TestCase(null, "Keyboard", "Key.W", BindingKind.Simple, null)]
        [TestCase(null, "Mouse", "Mouse.Axis.X", BindingKind.Simple, null)]
        [TestCase(null, "Mouse", "Mouse.Axis", BindingKind.Axis, null)]
        [TestCase(null, "Touch", "Touch.Drag", BindingKind.Simple, null)]
        [TestCase("Digital", "Keyboard", "Key.W", BindingKind.Simple, null)]
        [TestCase("Digital", "Mouse", "Mouse.Axis.X", BindingKind.Simple, null)]
        [TestCase("Digital", "Mouse", "Mouse.Axis", BindingKind.Axis, null)]
        [TestCase("Digital", "Touch", "Touch.Drag", BindingKind.Simple, null)]
        [TestCase("Axis1D", "Keyboard", "Key.W", BindingKind.Simple, null)]
        [TestCase("Axis1D", "Mouse", "Mouse.Axis.X", BindingKind.Simple, null)]
        [TestCase("Axis1D", "Mouse", "Mouse.Axis", BindingKind.Axis, null)]
        [TestCase("Axis1D", "Touch", "Touch.Drag", BindingKind.Simple, null)]
        [TestCase("Axis2D", "Keyboard", "Key.W", null, "an Axis2D action needs two single-axis inputs")]
        [TestCase("Axis2D", "Mouse", "Mouse.Axis.X", null, "an Axis2D action needs two single-axis inputs")]
        [TestCase("Axis2D", "Mouse", "Mouse.Axis", BindingKind.Axis, null)]
        [TestCase("Axis2D", "Touch", "Touch.Drag", BindingKind.Axis, null)]
        [TestCase("Axis3D", "Keyboard", "Key.W", null, "an Axis3D action needs three single-axis inputs")]
        [TestCase("Axis3D", "Mouse", "Mouse.Axis.X", null, "an Axis3D action needs three single-axis inputs")]
        [TestCase("Axis3D", "Mouse", "Mouse.Axis", null, "a 2D input supplies only X and Y")]
        [TestCase("Axis3D", "Touch", "Touch.Drag", BindingKind.Axis, null)]
        public void SingleInput_KindOrError_FollowsTheDeclaredValueType(string valueType, string device, string input,
                                                                         BindingKind? kind, string error)
        {
            var pack = valueType == null
                ? InputPackContext.Empty
                : InputPackContext.FromFiles(new[] { ("input_actions.yaml", $"name: Act\nvalueType: {valueType}\n") });
            string yaml = $"actionSet: OnFoot\nbindings:\n  - action: Act\n    inputs:\n      - device: {device}\n        input: {input}\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors, pack);
            _spawned.AddRange(built);
            if (error != null)
            {
                Assert.That(errors, Has.Some.Contains(error));
                return;
            }
            Assert.That(errors, Is.Empty);
            Assert.That(((InputMappingDefinition)built.Single()).Bindings.Single().Kind, Is.EqualTo(kind));
        }

        [Test]
        public void SingleUncataloguedInput_OfADeclaredAxis2DAction_IsReadAsAVector()
        {
            var pack = InputPackContext.FromFiles(new[] { ("input_actions.yaml", "name: Pan\nvalueType: Axis2D\n") });
            string yaml = "actionSet: OnFoot\nbindings:\n  - action: Pan\n    inputs:\n" +
                          "      - device: Touch\n        input: Touch.Drag\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors, pack);
            _spawned.AddRange(built);
            Assert.That(errors, Is.Empty);
            var pan = ((InputMappingDefinition)built.Single()).Bindings.Single();
            Assert.That(pan.Kind, Is.EqualTo(BindingKind.Axis));

            var src = new DictionaryInputSource();
            src.SetVector("Touch", "Touch.Drag", new Vector2(0.4f, -0.7f));
            Assert.That(InputMappingResolver.Resolve(pan, src), Is.EqualTo(new Vector3(0.4f, -0.7f, 0f)));
        }

        [TestCase("name: M\ntype: Wobble\n", "unknown modifier Type 'Wobble'")]
        [TestCase("name: M\ntype: Custom\n", "CalculatorClass")]
        [TestCase("name: M\ntype: AxisSwizzle\nparams:\n  swizzleOrder: XXZ\n", "SwizzleOrder")]
        [TestCase("name: M\ntype: Clamp\nparams:\n  Lo: 0\n", "unknown Params field 'Lo'")]
        [TestCase("name: M\ntype: Clamp\n---\nname: M\ntype: Normalize\n", "share this Name")]
        public void InvalidOrDuplicateModifier_IsImportErrorWhereReferenced(string modifiers, string expected)
        {
            var pack = InputPackContext.FromFiles(new[] { ("input_modifiers.yaml", modifiers) });
            string yaml = "actionSet: OnFoot\nbindings:\n  - action: Fire\n    inputs:\n" +
                          "      - device: Mouse\n        input: Mouse.LeftButton\n    modifiers:\n      - M\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors, pack);
            _spawned.AddRange(built);
            Assert.That(built, Is.Empty);
            Assert.That(errors.Single(), Does.Contain("modifier 'M'").And.Contain(expected));
        }

        [Test]
        public void MalformedPackFile_IsStillADependency_AndItsErrorShowsWhereAModifierIsMissing()
        {
            var pack = InputPackContext.FromFiles(new[]
            {
                ("input_modifiers.yaml", "name: M\ntype: [Clamp\n"),
                ("input_actions.yaml", "name: Fire\nvalueType: Digital\n"),
                ("notes.yaml", "Title: unrelated\n"),
            });
            Assert.That(pack.SourceFiles, Is.EquivalentTo(new[] { "input_modifiers.yaml", "input_actions.yaml" }));
            string yaml = "actionSet: OnFoot\nbindings:\n  - action: Fire\n    inputs:\n" +
                          "      - device: Mouse\n        input: Mouse.LeftButton\n    modifiers:\n      - M\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors, pack);
            _spawned.AddRange(built);
            Assert.That(errors.Single(), Does.Contain("modifier 'M'").And.Contain("input_modifiers.yaml"));
        }

        [Test]
        public void FromDirectory_DependsOnEveryCandidateFile_IncludingEmptyOnes()
        {
            string dir = Path.Combine(Path.GetTempPath(), "ugas-pack-" + System.Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(dir);
            try
            {
                string mapping = Path.Combine(dir, "input_mapping.ugasentity");
                File.WriteAllText(mapping, "actionSet: OnFoot\nbindings: []\n");
                File.WriteAllText(Path.Combine(dir, "input_actions.yaml"), "");
                File.WriteAllText(Path.Combine(dir, "notes.yaml"), "Title: unrelated\n");
                File.WriteAllText(Path.Combine(dir, "readme.txt"), "x");
                var pack = InputPackContext.FromDirectory(dir, mapping);
                Assert.That(pack.SourceFiles.Select(Path.GetFileName), Is.EquivalentTo(new[] { "input_actions.yaml", "notes.yaml" }));
            }
            finally { Directory.Delete(dir, true); }
        }

        [Test]
        public void NeedsInputPack_OnlyForFilesWithAnInputMapping()
        {
            Assert.IsTrue(UgasSpecImporter.NeedsInputPack(MappingYaml));
            Assert.IsTrue(UgasSpecImporter.NeedsInputPack("EffectName: Burn\ndurationPolicy: Instant\n---\n" + MappingYaml));
            Assert.IsFalse(UgasSpecImporter.NeedsInputPack("EffectName: Burn\ndurationPolicy: Instant\n"));
            Assert.IsFalse(UgasSpecImporter.NeedsInputPack(Modifiers));
            Assert.IsFalse(UgasSpecImporter.NeedsInputPack("a: [unclosed"));
        }

        private const string MappingYaml = "actionSet: OnFoot\nbindings: []\n";

        private static List<string> Reimports(string[] imported, string[] deleted = null, string[] moved = null, string[] movedFrom = null)
        {
            var files = new Dictionary<string, string>
            {
                { "Assets/Pack/input_mapping_kb.ugasentity", MappingYaml },
                { "Assets/Pack/input_mapping_pad.ugasentity", MappingYaml },
                { "Assets/Pack/input_actions.yaml", "name: Fire\nvalueType: Digital\n" },
                { "Assets/Pack/effect.ugasentity", "name: E\ndurationPolicy: Instant\n" },
                { "Assets/Other/input_mapping.ugasentity", MappingYaml },
            };
            return InputPackPostprocessor.MappingsToReimport(imported, deleted ?? new string[0], moved ?? new string[0],
                movedFrom ?? new string[0],
                dir => files.Keys.Where(k => k.StartsWith(dir + "/")),
                p => files.TryGetValue(p, out var t) && t == MappingYaml);
        }

        [Test]
        public void AddingAPackFile_ReimportsTheFolderMappings()
        {
            Assert.That(Reimports(new[] { "Assets/Pack/input_actions.yaml" }),
                Is.EqualTo(new[] { "Assets/Pack/input_mapping_kb.ugasentity", "Assets/Pack/input_mapping_pad.ugasentity" }));
        }

        [Test]
        public void DeletingOrMovingAPackFile_ReimportsMappingsOfBothFolders()
        {
            Assert.That(Reimports(new string[0], deleted: new[] { "Assets/Pack/input_modifiers.yaml" }), Has.Count.EqualTo(2));
            Assert.That(Reimports(new string[0], moved: new[] { "Assets/Other/input_actions.yaml" },
                    movedFrom: new[] { "Assets/Pack/input_actions.yaml" }),
                Is.EquivalentTo(new[]
                {
                    "Assets/Other/input_mapping.ugasentity", "Assets/Pack/input_mapping_kb.ugasentity",
                    "Assets/Pack/input_mapping_pad.ugasentity"
                }));
        }

        [Test]
        public void ImportingAMapping_DoesNotReimportOtherMappings_AndUnrelatedFilesAreIgnored()
        {
            Assert.That(Reimports(new[] { "Assets/Pack/input_mapping_kb.ugasentity" }), Is.Empty);
            Assert.That(Reimports(new[] { "Assets/Pack/readme.txt" }), Is.Empty);
            Assert.That(Reimports(new[] { "Assets/Pack/input_actions.yaml", "Assets/Pack/input_mapping_kb.ugasentity" }),
                Is.EqualTo(new[] { "Assets/Pack/input_mapping_pad.ugasentity" }));
        }

        [Test]
        [RequiresSpecCorpus]
        public void VendoredShooterGamepad_LookIsAStickAxisThroughItsModifiers()
        {
            string dir = Path.Combine(CorpusPaths.SpecRoot, "genres", "shooter", "entities");
            string file = Path.Combine(dir, "input_mapping_onfoot_gamepad.yaml");
            var built = UgasSpecImporter.BuildAll(File.ReadAllText(file), Path.GetFileName(file), out var errors,
                InputPackContext.FromDirectory(dir, file));
            _spawned.AddRange(built);
            Assert.That(errors, Is.Empty);
            var look = ((InputMappingDefinition)built.Single()).Bindings.Single(b => b.Action == "Look");
            Assert.That(look.Kind, Is.EqualTo(BindingKind.Axis));
            Assert.That(look.Modifiers.Select(m => m.Type), Is.EqualTo(new[] { InputModifierType.DeadZone, InputModifierType.ResponseCurve }));

            var src = new DictionaryInputSource();
            src.Set("Gamepad", "Gamepad.RightStick.X", 0.1f); // inside the 0.15 radial dead zone
            Assert.That(InputMappingResolver.Resolve(look, src), Is.EqualTo(Vector3.zero));
            src.Set("Gamepad", "Gamepad.RightStick.X", 1f);
            Assert.That(InputMappingResolver.Resolve(look, src).x, Is.EqualTo(1f).Within(1e-4f));
        }

        // ---- input system: HoldThreshold, RequiredTags, action vectors ----

        private (UgasController player, DictionaryInputSource src, UgasInputSystem system) Setup(InputBinding binding)
        {
            var go = new GameObject("Player");
            _spawned.Add(go);
            var player = go.AddComponent<UgasController>();
            var ability = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(ability);
            ability.Populate("GA_Act", default, new List<AbilityTaskDefinition>(), null, null);
            player.GrantAbility(ability);
            var set = ScriptableObject.CreateInstance<ActionSetDefinition>();
            _spawned.Add(set);
            set.Populate("OnFoot", new List<string> { binding.Action }, 0, null, null, false);
            var router = new UgasInputRouter(player);
            router.RegisterActionSet(set);
            router.BindAction(binding.Action, "GA_Act");
            var src = new DictionaryInputSource();
            var system = new UgasInputSystem(router, src);
            system.AddBinding(binding);
            return (player, src, system);
        }

        private static InputBinding Key(string action, string key) => new InputBinding
        {
            Action = action,
            Kind = BindingKind.Simple,
            Inputs = new List<DeviceInput> { new DeviceInput("Keyboard", key) },
        };

        [Test]
        public void HoldThreshold_TurnsOnAtPressPlusThreshold()
        {
            var b = Key("Gather", "Key.E");
            b.HoldThreshold = 0.25f;
            var (player, src, system) = Setup(b);

            src.Set("Keyboard", "Key.E", 1f);
            system.Update(0f);
            system.Update(0.2f);
            Assert.That(system.IsActionHeld("Gather"), Is.False, "not yet held for 0.25 s");
            Assert.That(player.GetAbility("GA_Act").State, Is.Not.EqualTo(AbilityState.Active));
            system.Update(0.25f);
            Assert.That(system.IsActionHeld("Gather"), Is.True, "on at exactly press + threshold");
            Assert.That(player.GetAbility("GA_Act").State, Is.EqualTo(AbilityState.Active), "the completed hold is an OnPressed edge");
        }

        [Test]
        public void HoldThreshold_ReleasedEarlierNeverTurnsOn()
        {
            var b = Key("Gather", "Key.E");
            b.HoldThreshold = 0.25f;
            var (_, src, system) = Setup(b);

            src.Set("Keyboard", "Key.E", 1f);
            system.Update(0f);
            src.Set("Keyboard", "Key.E", 0f);
            system.Update(0.1f);
            src.Set("Keyboard", "Key.E", 1f);
            system.Update(0.2f);
            system.Update(0.3f);
            Assert.That(system.IsActionHeld("Gather"), Is.False, "the hold restarted at the 0.2 press");
            system.Update(0.5f);
            Assert.That(system.IsActionHeld("Gather"), Is.True);
        }

        [Test]
        public void RequiredTags_GateTheBinding()
        {
            var b = Key("GroundPound", "Key.S");
            b.RequiredTags = new List<string> { "State.InAir" };
            var (player, src, system) = Setup(b);

            src.Set("Keyboard", "Key.S", 1f);
            system.Update(0f);
            Assert.That(system.IsActionHeld("GroundPound"), Is.False, "the GC lacks State.InAir");
            Assert.That(player.GetAbility("GA_Act").State, Is.Not.EqualTo(AbilityState.Active));

            player.GrantTag("State.InAir");
            system.Update(0.1f);
            Assert.That(system.IsActionHeld("GroundPound"), Is.True);
            Assert.That(player.GetAbility("GA_Act").State, Is.EqualTo(AbilityState.Active));
        }

        // §11.6 One-Component Values: Sensitivity uses Multiplier, not MultiplierX.
        [Test]
        public void Modifiers_OneComponentSensitivity_UsesMultiplier()
        {
            var sens = new List<InputModifierDefinition> { new InputModifierDefinition { Type = InputModifierType.Sensitivity, Multiplier = 2f, PerAxisMultiplier = true, MultiplierX = 5f, MultiplierY = 3f } };
            Assert.That(InputModifiers.Process(sens, new Vector3(0.2f, 0f, 0f), true).x, Is.EqualTo(0.4f).Within(1e-5f));
            Assert.That(InputModifiers.Process(sens, new Vector3(0.2f, 0f, 0f), false).x, Is.EqualTo(1f).Within(1e-5f));
        }


        [Test]
        public void ActionValue_IsTheAxisVector()
        {
            var (_, src, system) = Setup(Axis(("Mouse", "Mouse.Axis.X"), ("Mouse", "Mouse.Axis.Y")));
            src.Set("Mouse", "Mouse.Axis.Y", 0.5f);
            system.Update(0f);
            Assert.That(system.GetActionValue("Look"), Is.EqualTo(new Vector3(0f, 0.5f, 0f)));
        }
    }
}
