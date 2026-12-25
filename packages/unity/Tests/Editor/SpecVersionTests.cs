using System.IO;
using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// The pinned spec version must match the version of the spec repo the package lives in (its root
    /// <c>package.json</c>), so the constant cannot drift from the corpus the conformance tests run against.
    /// </summary>
    public class SpecVersionTests
    {
        [Test]
        public void PinnedVersion_MatchesSpecRepo()
        {
            string file = Path.Combine(PackageRoot(), "..", "..", "package.json");
            if (!File.Exists(file)) Assert.Ignore($"No spec repo package.json at {Path.GetFullPath(file)}; the package is installed on its own.");
            var m = Regex.Match(File.ReadAllText(file), "\"version\"\\s*:\\s*\"([^\"]+)\"");
            Assert.That(m.Success, Is.True, $"no version in {file}");
            Assert.That(m.Groups[1].Value, Is.EqualTo(UgasSpec.Version));
        }

        private static string PackageRoot([CallerFilePath] string thisFile = "") =>
            Path.GetFullPath(Path.Combine(Path.GetDirectoryName(thisFile), "..", ".."));
    }
}
