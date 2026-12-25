using System.Collections.Generic;
using NUnit.Framework;

namespace Jbltx.Ugas.Tests.Editor.Conformance.Behavior
{
    /// <summary>Issue 140: the prediction adapter keeps request identity and runs the §13.8.6 ignore check first.</summary>
    [TestFixture]
    public class PredictionAdapterTests
    {
        private static Dictionary<string, object> Submit(string seed) => new Dictionary<string, object>
        {
            ["base"] = 1L, ["seed"] = seed,
            ["nodes"] = new List<object> { new Dictionary<string, object> { ["sub"] = 0L } },
        };

        [Test]
        public void Submit_TwoDifferentInvalidSeeds_ForOneBase_AreDifferentRequests()
        {
            var a = new PredictionAdapter();
            a.Init(null);
            a.Do("submit", Submit("not-a-seed"));
            var e = Assert.Throws<BehaviorError>(() => a.Do("submit", Submit("also-bad")));
            Assert.That(e.Message, Is.EqualTo("request identity reused with different payload"));
            Assert.DoesNotThrow(() => a.Do("submit", Submit("not-a-seed")), "the same request again is a duplicate");
        }

        [Test]
        public void Update_FromAnotherEpochOrOwner_IsIgnoredBeforeItsStateIsRead()
        {
            var a = new PredictionAdapter();
            a.Init(null);
            Dictionary<string, object> Bad(string key, object value) => new Dictionary<string, object>
            {
                ["revision"] = 1L, [key] = value,
                ["state"] = new Dictionary<string, object>
                {
                    ["period"] = new Dictionary<string, object>
                    {
                        ["stream"] = new Dictionary<string, object> { ["state"] = "bad", ["increment"] = "bad" },
                    },
                },
            };
            Assert.DoesNotThrow(() => a.Do("update", Bad("epoch", 99L)));
            Assert.DoesNotThrow(() => a.Do("update", Bad("owner", "someone-else")));
            Assert.DoesNotThrow(() => a.Do("update", Bad("revision", 0L)), "a revision that is not newer is ignored");
        }
    }
}
