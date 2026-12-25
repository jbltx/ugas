using System.Collections.Generic;
using NUnit.Framework;

namespace Jbltx.Ugas.Tests.Editor.Conformance
{
    /// <summary>How an expectation compares with an observation, apart from any scenario.</summary>
    [TestFixture]
    public class ObservationCompareTests
    {
        [Test]
        public void Application_Targets_CompareEachEntryWhateverItsPropertyOrder()
        {
            var expected = new Dictionary<string, object>
            {
                ["check"] = "application", ["outcome"] = "made",
                ["targets"] = new List<object> { new Dictionary<string, object> { ["outcome"] = "applied", ["controller"] = "a" } },
            };
            var observed = new Dictionary<string, object>
            {
                ["outcome"] = "made",
                ["targets"] = new List<object> { new Dictionary<string, object> { ["controller"] = "a", ["outcome"] = "applied" } },
            };
            var failures = new List<string>();
            ObservationCompare.Expectation(expected, observed, "x", failures);
            Assert.That(failures, Is.Empty);
        }

        [Test]
        public void Application_Targets_StillCompareInOrder()
        {
            var a = new Dictionary<string, object> { ["controller"] = "a", ["outcome"] = "applied" };
            var b = new Dictionary<string, object> { ["controller"] = "b", ["outcome"] = "applied" };
            var expected = new Dictionary<string, object>
            {
                ["check"] = "application", ["outcome"] = "made", ["targets"] = new List<object> { a, b },
            };
            var observed = new Dictionary<string, object> { ["outcome"] = "made", ["targets"] = new List<object> { b, a } };
            var failures = new List<string>();
            ObservationCompare.Expectation(expected, observed, "x", failures);
            Assert.That(failures, Is.Not.Empty);
        }
    }
}
