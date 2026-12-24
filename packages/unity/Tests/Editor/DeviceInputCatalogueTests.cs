using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Input;
using Jbltx.Ugas.Tests.Editor.Conformance;
using NUnit.Framework;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// §11.4: Keyboard, Mouse, Gamepad and Gyro input names are a closed catalogue. The importer rejects an
    /// input mapping that binds a name outside it, and every vendored pack still imports.
    /// </summary>
    [TestFixture]
    public class DeviceInputCatalogueTests
    {
        private static string Mapping(string device, string input) =>
            "actionSet: OnFoot\n" +
            "bindings:\n" +
            "  - action: Slot1\n" +
            "    inputs:\n" +
            $"      - device: {device}\n" +
            $"        input: {input}\n";

        [TestCase("Keyboard", "Key.1")]
        [TestCase("Mouse", "Mouse.Axis.X")]
        [TestCase("Gamepad", "Gamepad.Start")]
        [TestCase("Gyro", "Gyro.Yaw")]
        [TestCase("Touch", "Touch.Button.Hint")]
        [TestCase("Custom", "Throttle")]
        public void CataloguedOrUncataloguedDevice_Imports(string device, string input)
        {
            var built = UgasSpecImporter.BuildAll(Mapping(device, input), "input_mapping_test.yaml", out var errors);
            try
            {
                Assert.That(errors, Is.Empty);
                Assert.That(built, Has.Count.EqualTo(1));
                var mapping = (InputMappingDefinition)built[0];
                Assert.That(mapping.ActionSet, Is.EqualTo("OnFoot"));
                Assert.That(mapping.Bindings[0].Inputs[0].Input, Is.EqualTo(input));
            }
            finally
            {
                foreach (var o in built) Object.DestroyImmediate(o);
            }
        }

        [TestCase("Keyboard", "Key.Digit1")]
        [TestCase("Mouse", "Mouse.LeftButton.Double")]
        [TestCase("Gamepad", "Gamepad.A")]
        public void NameOutsideCatalogue_IsImportError(string device, string input)
        {
            var built = UgasSpecImporter.BuildAll(Mapping(device, input), "input_mapping_test.yaml", out var errors);
            Assert.That(built, Is.Empty);
            Assert.That(errors, Has.Count.EqualTo(1));
            Assert.That(errors[0], Does.Contain($"'{input}'").And.Contain("§11.4").And.Contain(device));
        }

        [TestCase("keyboard", "Key.E")]
        [TestCase("Keybaord", "Key.E")]
        [TestCase("Joystick", "Trigger")]
        [TestCase("touch", "Touch.Button.Hint")]
        [TestCase("custom", "Throttle")]
        public void UnknownDevice_IsImportError(string device, string input)
        {
            var built = UgasSpecImporter.BuildAll(Mapping(device, input), "input_mapping_test.yaml", out var errors);
            Assert.That(built, Is.Empty);
            Assert.That(errors.Single(), Does.Contain($"'{device}'").And.Contain("Keyboard, Mouse, Gamepad, Touch, Gyro, Custom"));
        }

        [Test]
        public void MissingDevice_IsImportError()
        {
            const string yaml = "actionSet: OnFoot\nbindings:\n  - action: Slot1\n    inputs:\n      - input: Key.E\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors);
            Assert.That(built, Is.Empty);
            Assert.That(errors.Single(), Does.Contain("missing 'device'").And.Contain("Keyboard, Mouse, Gamepad, Touch, Gyro, Custom"));
        }

        [TestCase("Touch")]
        [TestCase("Custom")]
        public void MissingInput_IsImportError(string device)
        {
            string yaml = $"actionSet: OnFoot\nbindings:\n  - action: Slot1\n    inputs:\n      - device: {device}\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors);
            Assert.That(built, Is.Empty);
            Assert.That(errors.Single(), Does.Contain("missing 'input'"));
        }

        private const string Head = "actionSet: OnFoot\nbindings:\n  - action: Move\n";

        [TestCase(Head + "    inputs: [Key.Space]\n", "'inputs[0]'", "{device, input}")]
        [TestCase(Head + "    inputs:\n      - Key.Space\n", "'inputs[0]'", "{device, input}")]
        [TestCase(Head + "    inputs:\n      - [Keyboard, Key.Space]\n", "'inputs[0]'", "{device, input}")]
        [TestCase(Head + "    compositeInputs:\n      up: Key.W\n", "'compositeInputs.up'", "{device, input}")]
        [TestCase(Head + "    compositeInputs:\n      up:\n", "'compositeInputs.up'", "{device, input}")]
        [TestCase(Head + "    inputs: Key.Space\n", "'inputs' must be a non-empty sequence", "Move")]
        [TestCase(Head + "    inputs: []\n", "'inputs' must be a non-empty sequence", "Move")]
        [TestCase(Head + "    compositeInputs: [Key.W]\n", "'compositeInputs' must be a mapping", "Move")]
        [TestCase(Head + "    compositeInputs:\n      Jump:\n        device: Keyboard\n        input: Key.W\n", "unknown compositeInputs slot 'Jump'", "up, down")]
        [TestCase(Head + "    priority: 1\n", "exactly one of 'inputs' or 'compositeInputs'", "Move")]
        [TestCase(Head + "    input: Key.W\n", "unknown field 'input'", "Move")]
        [TestCase(Head + "    inputs:\n      - device: Keyboard\n        input: Key.W\n        Key: W\n", "unknown field 'Key'", "'inputs[0]'")]
        [TestCase("actionSet: OnFoot\nbindings:\n  - Move\n", "binding #0", "expected a mapping")]
        [TestCase("actionSet: OnFoot\nbindings:\n  - inputs:\n      - device: Keyboard\n        input: Key.W\n", "missing 'action'", "binding #0")]
        [TestCase("actionSet: OnFoot\nbindings: []\n", "'bindings'", "non-empty sequence")]
        public void MalformedShape_IsImportError(string yaml, string expected, string alsoExpected)
        {
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors);
            try
            {
                Assert.That(built, Is.Empty);
                Assert.That(errors, Has.Some.Contains(expected).And.Contains(alsoExpected), string.Join("\n", errors));
            }
            finally
            {
                foreach (var o in built) Object.DestroyImmediate(o);
            }
        }

        [Test]
        public void CompositeSlotOutsideCatalogue_IsImportError()
        {
            const string yaml =
                "actionSet: OnFoot\n" +
                "bindings:\n" +
                "  - action: Move\n" +
                "    compositeInputs:\n" +
                "      up:\n" +
                "        device: Keyboard\n" +
                "        input: Key.Up\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors);
            Assert.That(built, Is.Empty);
            Assert.That(errors.Single(), Does.Contain("'Key.Up'"));
        }

        [Test]
        public void CustomDeviceName_IsStillImportError()
        {
            string yaml = Mapping("Custom", "Throttle") + "        customDeviceName: FlightStick\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors);
            try
            {
                Assert.That(built, Is.Empty);
                Assert.That(errors.Single(), Does.Contain("'customDeviceName'").And.Contain("not supported yet"));
            }
            finally
            {
                foreach (var o in built) Object.DestroyImmediate(o);
            }
        }

        [Test]
        public void HoldThresholdAndRequiredTags_Import()
        {
            string yaml = Mapping("Keyboard", "Key.E") + "    holdThreshold: 0.25\n    tags:\n      requiredTags:\n        - State.Airborne\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors);
            try
            {
                Assert.That(errors, Is.Empty);
                var b = ((InputMappingDefinition)built.Single()).Bindings[0];
                Assert.That(b.HoldThreshold, Is.EqualTo(0.25f));
                Assert.That(b.RequiredTags, Is.EqualTo(new[] { "State.Airborne" }));
            }
            finally
            {
                foreach (var o in built) Object.DestroyImmediate(o);
            }
        }

        [TestCase("    holdThreshold: -1\n", "'holdThreshold'")]
        [TestCase("    holdThreshold: soon\n", "'holdThreshold'")]
        [TestCase("    tags: [State.Airborne]\n", "'tags' must be a mapping")]
        [TestCase("    tags:\n      blockedTags:\n        - State.Airborne\n", "unknown tags field 'blockedTags'")]
        [TestCase("    modifiers:\n      - Nowhere\n", "modifier 'Nowhere'")]
        public void InvalidHoldTagsOrModifier_IsImportError(string extra, string expected)
        {
            var built = UgasSpecImporter.BuildAll(Mapping("Keyboard", "Key.E") + extra, "input_mapping_test.yaml", out var errors);
            try
            {
                Assert.That(built, Is.Empty);
                Assert.That(errors.Single(), Does.Contain(expected));
            }
            finally
            {
                foreach (var o in built) Object.DestroyImmediate(o);
            }
        }

        private static string TwoInputs(string action, string d1, string i1, string d2, string i2) =>
            "actionSet: OnFoot\n" +
            "bindings:\n" +
            $"  - action: {action}\n" +
            "    inputs:\n" +
            $"      - device: {d1}\n        input: {i1}\n" +
            $"      - device: {d2}\n        input: {i2}\n";

        // §11.5 axis binding: with no action file in the pack, two single-axis analog inputs are the X and Y components.
        [TestCase("Gamepad", "Gamepad.LeftStick.X", "Gamepad", "Gamepad.LeftStick.Y")]
        [TestCase("Gamepad", "Gamepad.LeftTrigger", "Gamepad", "Gamepad.RightTrigger")]
        [TestCase("Mouse", "Mouse.Axis.X", "Mouse", "Mouse.Axis.Y")]
        [TestCase("Gyro", "Gyro.Pitch", "Gyro", "Gyro.Yaw")]
        public void MultiAnalogInput_ImportsAsAxis(string d1, string i1, string d2, string i2)
        {
            var built = UgasSpecImporter.BuildAll(TwoInputs("Move", d1, i1, d2, i2), "input_mapping_test.yaml", out var errors);
            try
            {
                Assert.That(errors, Is.Empty);
                var b = ((InputMappingDefinition)built.Single()).Bindings[0];
                Assert.That(b.Kind, Is.EqualTo(BindingKind.Axis));
                Assert.That(b.Inputs.Select(i => i.Input), Is.EqualTo(new[] { i1, i2 }));
            }
            finally
            {
                foreach (var o in built) Object.DestroyImmediate(o);
            }
        }

        // Undeclared action: a 2D input among several, or buttons mixed with analog inputs, cannot be read either way.
        [TestCase("Gamepad", "Gamepad.LeftStick", "Gamepad", "Gamepad.FaceBottom", "2D input")]
        [TestCase("Mouse", "Mouse.Axis", "Keyboard", "Key.LeftShift", "2D input")]
        [TestCase("Gamepad", "Gamepad.FaceBottom", "Gamepad", "Gamepad.RightTrigger", "mixes buttons and analog")]
        [TestCase("Keyboard", "Key.LeftCtrl", "Mouse", "Mouse.Scroll", "mixes buttons and analog")]
        public void AmbiguousMultiInput_IsImportError(string d1, string i1, string d2, string i2, string expected)
        {
            var built = UgasSpecImporter.BuildAll(TwoInputs("Move", d1, i1, d2, i2), "input_mapping_test.yaml", out var errors);
            try
            {
                Assert.That(built, Is.Empty);
                Assert.That(errors.Single(), Does.Contain("'Move'").And.Contain(expected));
            }
            finally
            {
                foreach (var o in built) Object.DestroyImmediate(o);
            }
        }

        private static InputPackContext Actions(string yaml) =>
            InputPackContext.FromFiles(new[] { ("input_actions.yaml", yaml) });

        // §11.5: the Action's ValueType decides. Digital → chord, whatever the inputs; Axis2D → components.
        [Test]
        public void DeclaredDigitalAction_MakesAnalogInputsAChord()
        {
            var pack = Actions("name: BothTriggers\nvalueType: Digital\n");
            var built = UgasSpecImporter.BuildAll(TwoInputs("BothTriggers", "Gamepad", "Gamepad.LeftTrigger", "Gamepad", "Gamepad.RightTrigger"),
                "input_mapping_test.yaml", out var errors, pack);
            try
            {
                Assert.That(errors, Is.Empty);
                Assert.That(((InputMappingDefinition)built.Single()).Bindings[0].Kind, Is.EqualTo(BindingKind.Chord));
            }
            finally
            {
                foreach (var o in built) Object.DestroyImmediate(o);
            }
        }

        [TestCase("Axis2D", 3, "needs 2")]
        [TestCase("Axis3D", 2, "needs 3")]
        [TestCase("Axis1D", 2, "single entry")]
        public void DeclaredAxisAction_WrongInputCount_IsImportError(string valueType, int count, string expected)
        {
            var pack = Actions($"name: Move\nvalueType: {valueType}\n");
            string yaml = "actionSet: OnFoot\nbindings:\n  - action: Move\n    inputs:\n";
            var axes = new[] { "Gyro.Pitch", "Gyro.Yaw", "Gyro.Roll" };
            for (int i = 0; i < count; i++) yaml += $"      - device: Gyro\n        input: {axes[i]}\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors, pack);
            try
            {
                Assert.That(built, Is.Empty);
                Assert.That(errors.Single(), Does.Contain(expected));
            }
            finally
            {
                foreach (var o in built) Object.DestroyImmediate(o);
            }
        }

        [Test]
        public void DeclaredAxis3DAction_ThreeComponents_ImportsAsAxis()
        {
            var pack = Actions("name: Turn\nvalueType: Axis3D\n");
            string yaml = "actionSet: OnFoot\nbindings:\n  - action: Turn\n    inputs:\n" +
                          "      - device: Gyro\n        input: Gyro.Pitch\n" +
                          "      - device: Gyro\n        input: Gyro.Yaw\n" +
                          "      - device: Gyro\n        input: Gyro.Roll\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors, pack);
            try
            {
                Assert.That(errors, Is.Empty);
                Assert.That(((InputMappingDefinition)built.Single()).Bindings[0].Kind, Is.EqualTo(BindingKind.Axis));
            }
            finally
            {
                foreach (var o in built) Object.DestroyImmediate(o);
            }
        }

        [TestCase("Mouse", "Mouse.Axis")]
        [TestCase("Gamepad", "Gamepad.LeftStick")]
        [TestCase("Gamepad", "Gamepad.RightStick")]
        public void Single2DInput_ImportsAsVectorAxis(string device, string input)
        {
            string yaml = "actionSet: OnFoot\nbindings:\n  - action: Look\n    inputs:\n" +
                          $"      - device: {device}\n        input: {input}\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors);
            try
            {
                Assert.That(errors, Is.Empty);
                var b = ((InputMappingDefinition)built.Single()).Bindings[0];
                Assert.That(b.Kind, Is.EqualTo(BindingKind.Axis));
                Assert.That(b.Inputs, Has.Count.EqualTo(1));
            }
            finally
            {
                foreach (var o in built) Object.DestroyImmediate(o);
            }
        }

        [TestCase("Mouse", "Mouse.Axis", "digital input")]
        [TestCase("Gamepad", "Gamepad.LeftStick", "digital input")]
        [TestCase("Gamepad", "Gamepad.RightTrigger", "digital input")]
        [TestCase("Gamepad", "Gamepad.LeftStick.X", "digital input")]
        [TestCase("Mouse", "Mouse.Scroll", "digital input")]
        [TestCase("Gyro", "Gyro.Yaw", "digital input")]
        public void AnalogCompositeSlot_IsNotImported(string device, string input, string reason)
        {
            string yaml = "actionSet: OnFoot\nbindings:\n  - action: Move\n    compositeInputs:\n" +
                          $"      up:\n        device: {device}\n        input: {input}\n" +
                          "      down:\n        device: Keyboard\n        input: Key.S\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors);
            try
            {
                Assert.That(built, Is.Empty, "a composite slot is read as one digital scalar");
                Assert.That(errors.Single(), Does.Contain("'compositeInputs.up'").And.Contain(reason));
            }
            finally
            {
                foreach (var o in built) Object.DestroyImmediate(o);
            }
        }

        [TestCase("Keyboard", "Key.W")]
        [TestCase("Gamepad", "Gamepad.DPad.Up")]
        [TestCase("Touch", "Touch.Button.Hint")]
        [TestCase("Custom", "PedalUp")]
        public void DigitalOrUncataloguedCompositeSlot_Imports(string device, string input)
        {
            string yaml = "actionSet: OnFoot\nbindings:\n  - action: Move\n    compositeInputs:\n" +
                          $"      up:\n        device: {device}\n        input: {input}\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors);
            try
            {
                Assert.That(errors, Is.Empty);
                Assert.That(built, Has.Count.EqualTo(1));
            }
            finally
            {
                foreach (var o in built) Object.DestroyImmediate(o);
            }
        }

        [TestCase("Gamepad", "Gamepad.RightTrigger")]
        [TestCase("Gamepad", "Gamepad.LeftStick.X")]
        [TestCase("Mouse", "Mouse.Axis.Y")]
        [TestCase("Mouse", "Mouse.Scroll")]
        [TestCase("Gyro", "Gyro.Yaw")]
        public void SingleScalarAxis_ImportsAsSimple(string device, string input)
        {
            string yaml = "actionSet: OnFoot\nbindings:\n  - action: Throttle\n    inputs:\n" +
                          $"      - device: {device}\n        input: {input}\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors);
            try
            {
                Assert.That(errors, Is.Empty);
                Assert.That(((InputMappingDefinition)built.Single()).Bindings[0].Kind, Is.EqualTo(BindingKind.Simple));
            }
            finally
            {
                foreach (var o in built) Object.DestroyImmediate(o);
            }
        }

        [TestCase("Keyboard", "Key.LeftShift", "Keyboard", "Key.1")]
        [TestCase("Keyboard", "Key.X", "Keyboard", "Key.Y")]
        [TestCase("Gamepad", "Gamepad.LeftShoulder", "Gamepad", "Gamepad.FaceBottom")]
        [TestCase("Keyboard", "Key.LeftCtrl", "Mouse", "Mouse.LeftButton")]
        public void ButtonChord_StillImportsAsChord(string d1, string i1, string d2, string i2)
        {
            string yaml =
                "actionSet: OnFoot\n" +
                "bindings:\n" +
                "  - action: AltSlot\n" +
                "    inputs:\n" +
                $"      - device: {d1}\n        input: {i1}\n" +
                $"      - device: {d2}\n        input: {i2}\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors);
            try
            {
                Assert.That(errors, Is.Empty);
                Assert.That(((InputMappingDefinition)built.Single()).Bindings[0].Kind, Is.EqualTo(BindingKind.Chord));
            }
            finally
            {
                foreach (var o in built) Object.DestroyImmediate(o);
            }
        }

        [TestCase("Touch", "Touch.Region.Left.X", "Touch", "Touch.Region.Left.Y", "Touch.Region.Left.X")]
        [TestCase("Keyboard", "Key.LeftShift", "Custom", "Throttle", "Throttle")]
        public void MultiInputWithUncataloguedInput_IsRejected(string d1, string i1, string d2, string i2, string named)
        {
            string yaml =
                "actionSet: OnFoot\n" +
                "bindings:\n" +
                "  - action: Move\n" +
                "    inputs:\n" +
                $"      - device: {d1}\n        input: {i1}\n" +
                $"      - device: {d2}\n        input: {i2}\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors);
            try
            {
                Assert.That(built.OfType<InputMappingDefinition>(), Is.Empty);
                Assert.That(errors, Has.Some.Contains("ValueType").And.Contains(named));
            }
            finally
            {
                foreach (var o in built) Object.DestroyImmediate(o);
            }
        }

        [TestCase("Touch", "Touch.Region.Left.X")]
        [TestCase("Custom", "Throttle")]
        public void SingleUncataloguedInput_ImportsAsSimple(string device, string input)
        {
            string yaml = "actionSet: OnFoot\nbindings:\n  - action: Throttle\n    inputs:\n" +
                          $"      - device: {device}\n        input: {input}\n";
            var built = UgasSpecImporter.BuildAll(yaml, "input_mapping_test.yaml", out var errors);
            try
            {
                Assert.That(errors, Is.Empty);
                Assert.That(((InputMappingDefinition)built.Single()).Bindings[0].Kind, Is.EqualTo(BindingKind.Simple));
            }
            finally
            {
                foreach (var o in built) Object.DestroyImmediate(o);
            }
        }

        [Test]
        public void EveryCataloguedInput_HasAClass()
        {
            foreach (var device in new[] { "Keyboard", "Mouse", "Gamepad", "Gyro" })
            {
                Assert.That(DeviceInputCatalogue.NamesOf(device), Is.Not.Empty, device);
                foreach (var input in DeviceInputCatalogue.NamesOf(device))
                    Assert.That(DeviceInputCatalogue.Classify(device, input), Is.Not.Null, $"{device} {input}");
            }
            Assert.That(DeviceInputCatalogue.Classify("Custom", "Throttle"), Is.Null);
            Assert.That(DeviceInputCatalogue.Classify("Gamepad", "Gamepad.A"), Is.Null);
        }

        // §11.4 table rows: names in the "Axis" rows are analog, the rest are buttons.
        [TestCase("Mouse", "Mouse.Scroll", InputClass.Axis)]
        [TestCase("Mouse", "Mouse.Axis", InputClass.Axis2D)]
        [TestCase("Mouse", "Mouse.Axis.X", InputClass.Axis)]
        [TestCase("Gamepad", "Gamepad.LeftStick", InputClass.Axis2D)]
        [TestCase("Gamepad", "Gamepad.LeftStick.Y", InputClass.Axis)]
        [TestCase("Gamepad", "Gamepad.LeftTrigger", InputClass.Axis)]
        [TestCase("Gamepad", "Gamepad.RightStick", InputClass.Axis2D)]
        [TestCase("Gyro", "Gyro.Roll", InputClass.Axis)]
        [TestCase("Keyboard", "Key.X", InputClass.Button)]
        [TestCase("Gamepad", "Gamepad.LeftStickPress", InputClass.Button)]
        [TestCase("Gamepad", "Gamepad.DPad.Up", InputClass.Button)]
        [TestCase("Mouse", "Mouse.LeftButton", InputClass.Button)]
        public void Classify_FollowsSpecTableRows(string device, string input, InputClass expected)
            => Assert.That(DeviceInputCatalogue.Classify(device, input), Is.EqualTo(expected));

        private static IEnumerable<string> VendoredEntityFiles()
        {
            string root = CorpusPaths.SpecRoot;
            var dirs = new List<string>();
            dirs.AddRange(Directory.GetDirectories(Path.Combine(root, "genres")).Select(g => Path.Combine(g, "entities")));
            string tasks = Path.Combine(root, "evals", "authoring", "tasks");
            if (Directory.Exists(tasks))
                dirs.AddRange(Directory.GetDirectories(tasks, "entities", SearchOption.AllDirectories)
                    .Where(d => d.Contains(Path.DirectorySeparatorChar + "reference" + Path.DirectorySeparatorChar)));
            return dirs.Where(Directory.Exists)
                .SelectMany(d => Directory.GetFiles(d, "*.yaml"))
                .OrderBy(f => f, StringComparer.Ordinal);
        }

        [Test]
        [RequiresSpecCorpus]
        public void EveryVendoredPack_ImportsWithoutCatalogueErrors()
        {
            var failures = new List<string>();
            int mappings = 0;
            foreach (string file in VendoredEntityFiles())
            {
                var pack = InputPackContext.FromDirectory(Path.GetDirectoryName(file), file);
                var built = UgasSpecImporter.BuildAll(File.ReadAllText(file), Path.GetFileName(file), out var errors, pack);
                mappings += built.Count(o => o is InputMappingDefinition);
                // Action sets, actions, modifiers and scenes are not imported as entities; that error predates the catalogue.
                failures.AddRange(errors.Where(e => !e.Contains("could not determine entity kind")).Select(e => $"{file}: {e}"));
                foreach (var o in built) Object.DestroyImmediate(o);
            }
            Assert.That(failures, Is.Empty);
            Assert.That(mappings, Is.EqualTo(15), "every input mapping of the genre packs imports at draft.17");
        }
    }
}
