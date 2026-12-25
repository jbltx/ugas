using System.IO;
using System.Linq;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Tests.Editor.Conformance;
using NUnit.Framework;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>The Import Spec Pack menu admits input mapping files and skips unsupported input entities.</summary>
    [TestFixture]
    [RequiresSpecCorpus]
    public class SpecPackImportFilterTests
    {
        [Test]
        public void VendoredGenrePacks_AdmitInputMappingsOnly()
        {
            var files = Directory.GetDirectories(Path.Combine(CorpusPaths.SpecRoot, "genres"))
                .Select(g => Path.Combine(g, "entities"))
                .Where(Directory.Exists)
                .SelectMany(d => Directory.GetFiles(d, "*.yaml"))
                .ToList();
            Assert.That(files.Any(f => Path.GetFileName(f).StartsWith("input_mapping_")), Is.True);

            foreach (string f in files)
            {
                string name = Path.GetFileName(f);
                bool expected = !name.StartsWith("input_") || name.StartsWith("input_mapping_");
                Assert.That(SpecPackImportMenu.ShouldImport(name, File.ReadAllText(f)), Is.EqualTo(expected), name);
            }
        }

        [Test]
        public void InputFile_DetectedByContentNotName()
        {
            const string mapping = "actionSet: OnFoot\nbindings:\n  - action: Jump\n    inputs:\n      - device: Keyboard\n        input: Key.Space\n";
            Assert.That(SpecPackImportMenu.ShouldImport("input_custom.yaml", mapping), Is.True);
            Assert.That(SpecPackImportMenu.ShouldImport("input_custom.yaml", "actions:\n  - name: Jump\n"), Is.False);
            Assert.That(SpecPackImportMenu.ShouldImport("input_bad.yaml", "a: [\n"), Is.False);
        }
    

        [Test]
        public void PlanCopy_SkipsCopyingAFileOntoItself()
        {
            string dir = Path.Combine(Path.GetTempPath(), "ugas_plan_same");
            string src = Path.Combine(dir, "input_mods.yaml");
            Assert.That(SpecPackImportMenu.PlanCopy(src, dir, ".yaml"), Is.Null);
            // Same folder spelled differently (trailing separator, '..' segment) is still the same file.
            Assert.That(SpecPackImportMenu.PlanCopy(src, dir + Path.DirectorySeparatorChar, ".yaml"), Is.Null);
            Assert.That(SpecPackImportMenu.PlanCopy(src, Path.Combine(dir, "sub", ".."), ".yaml"), Is.Null);
            // The entity copy changes extension, so it never targets the source.
            Assert.That(SpecPackImportMenu.PlanCopy(src, dir, ".ugasentity"), Is.EqualTo(Path.Combine(dir, "input_mods.ugasentity")));
        }

        [Test]
        public void PlanCopy_CopiesIntoDifferentOrOverlappingFolders()
        {
            string dir = Path.Combine(Path.GetTempPath(), "ugas_plan_src");
            string src = Path.Combine(dir, "input_mods.yaml");
            string other = Path.Combine(Path.GetTempPath(), "ugas_plan_dst");
            Assert.That(SpecPackImportMenu.PlanCopy(src, other, ".yaml"), Is.EqualTo(Path.Combine(other, "input_mods.yaml")));
            string child = Path.Combine(dir, "entities");
            Assert.That(SpecPackImportMenu.PlanCopy(src, child, ".yaml"), Is.EqualTo(Path.Combine(child, "input_mods.yaml")));
            string parent = Path.GetDirectoryName(dir);
            Assert.That(SpecPackImportMenu.PlanCopy(src, parent, ".yaml"), Is.EqualTo(Path.Combine(parent, "input_mods.yaml")));
        }
    }
}
