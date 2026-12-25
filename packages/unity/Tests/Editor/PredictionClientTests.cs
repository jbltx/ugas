using System.Collections.Generic;
using System.Linq;
using Jbltx.Ugas.Prediction;
using NUnit.Framework;

namespace Jbltx.Ugas.Tests.Editor
{
    public class PredictionClientTests
    {
        private sealed class Mana : IPredictedState<Mana, int>
        {
            public int Value;
            public readonly List<PredictionKey> Applied = new List<PredictionKey>();
            public Mana Clone() { var m = new Mana { Value = Value }; m.Applied.AddRange(Applied); return m; }
            public bool TryApply(PredictionKey key, int cost)
            {
                if (Value < cost) return false;
                Value -= cost;
                Applied.Add(key);
                return true;
            }
            public void Tick(long milliseconds) { }
        }

        private static PredictionRequest<int> Req(long b, params (int sub, int? parent, int cost)[] nodes) => new PredictionRequest<int>
        {
            Base = b,
            Nodes = nodes.Select(n => new PredictionNode<int> { Sub = n.sub, Parent = n.parent, Payload = n.cost }).ToList(),
        };

        private static (PredictionClient<Mana, int> client, List<PredictionEvent> events, List<long> sent) Make(int mana = 100, PredictionLimits limits = null)
        {
            var client = new PredictionClient<Mana, int>(new Mana { Value = mana }, limits);
            var events = new List<PredictionEvent>();
            var sent = new List<long>();
            client.Event += events.Add;
            client.Sent += r => sent.Add(r.Base);
            return (client, events, sent);
        }

        private static PredictionError ErrorOf(TestDelegate d) => Assert.Throws<PredictionException>(d).Error;

        [Test]
        public void Submit_PredictsThenSendsOnce_AndRetransmissionIsSilent()
        {
            var (c, events, sent) = Make();
            c.Submit(Req(1, (0, null, 10)));
            c.Submit(Req(1, (0, null, 10)));
            Assert.That(c.State.Value, Is.EqualTo(90));
            Assert.That(sent, Is.EqualTo(new[] { 1L }));
            Assert.That(events.Select(e => e.Kind), Is.EqualTo(new[] { PredictionEventKind.Predict, PredictionEventKind.Send }));
            Assert.That(c.Pending, Is.EqualTo(new[] { 1L }));
            Assert.That(c.JournalBases, Is.EqualTo(new[] { 1L }));
        }

        [Test]
        public void Submit_RetainedRequestIsIsolatedFromCallerAndSubscribers()
        {
            var (c, _, _) = Make();
            var req = Req(1, (0, null, 10));
            c.Sent += r => { r.Nodes[0].Payload = 30; r.Base = 7; };
            c.Submit(req);
            req.Nodes[0].Payload = 30;
            Assert.That(ErrorOf(() => c.Submit(req)), Is.EqualTo(PredictionError.RequestIdentityReused));
            c.Submit(Req(1, (0, null, 10)));
            c.ApplyUpdate(new PredictionUpdate<Mana> { Revision = 1, State = new Mana { Value = 100 } });
            Assert.That(c.State.Value, Is.EqualTo(90));
        }

        [Test]
        public void Submit_ReusedIdentityWithDifferentPayload_Throws()
        {
            var (c, _, _) = Make();
            c.Submit(Req(1, (0, null, 10)));
            Assert.That(ErrorOf(() => c.Submit(Req(1, (0, null, 20)))), Is.EqualTo(PredictionError.RequestIdentityReused));
            var withTarget = Req(1, (0, null, 10));
            withTarget.Nodes[0].Target = "enemy";
            Assert.That(ErrorOf(() => c.Submit(withTarget)), Is.EqualTo(PredictionError.RequestIdentityReused));
            Assert.That(c.State.Value, Is.EqualTo(90));
        }

        [Test]
        public void Submit_BaseMustBeNextAllocation()
        {
            var (c, _, _) = Make();
            Assert.That(ErrorOf(() => c.Submit(Req(2, (0, null, 1)))), Is.EqualTo(PredictionError.InvalidBase));
            Assert.That(c.NextBase, Is.EqualTo(1));
        }

        [Test]
        public void Submit_GroupShapeIsChecked_AndRejectionChangesNothing()
        {
            var (c, events, _) = Make();
            Assert.That(ErrorOf(() => c.Submit(Req(1, (1, null, 1)))), Is.EqualTo(PredictionError.InvalidSubAllocation));
            Assert.That(ErrorOf(() => c.Submit(Req(1, (0, null, 1), (2, 0, 1)))), Is.EqualTo(PredictionError.InvalidSubAllocation));
            Assert.That(ErrorOf(() => c.Submit(Req(1, (0, 0, 1)))), Is.EqualTo(PredictionError.InvalidParent));
            Assert.That(ErrorOf(() => c.Submit(Req(1, (0, null, 1), (1, null, 1)))), Is.EqualTo(PredictionError.InvalidParent));
            Assert.That(ErrorOf(() => c.Submit(Req(1, (0, null, 1), (1, 1, 1)))), Is.EqualTo(PredictionError.InvalidParent));
            Assert.That(events, Is.Empty);
            Assert.That(c.Pending, Is.Empty);
            c.Submit(Req(1, (0, null, 10), (1, 0, 5), (2, 1, 1)));
            Assert.That(c.State.Value, Is.EqualTo(84));
        }

        [Test]
        public void Submit_RequestBudgetHoldsIdentitiesUntilWatermark()
        {
            var (c, _, _) = Make(limits: new PredictionLimits { MaxRequests = 1 });
            c.Submit(Req(1, (0, null, 10)));
            Assert.That(ErrorOf(() => c.Submit(Req(2, (0, null, 10)))), Is.EqualTo(PredictionError.RequestBudgetExhausted));
            c.ApplyUpdate(new PredictionUpdate<Mana>
            {
                Revision = 1, State = new Mana { Value = 90 }, ResolvedThrough = 1,
                Outcomes = new[] { new PredictionOutcome(1, new[] { true }) },
            });
            c.Submit(Req(2, (0, null, 10)));
            Assert.That(c.Pending, Is.EqualTo(new[] { 2L }));
            c.Submit(Req(1, (0, null, 999))); // retired identity: ignored
        }

        [Test]
        public void Submit_OverPerFrameActionBound_FallsBackToAuthority()
        {
            var (c, events, sent) = Make(limits: new PredictionLimits { MaxActions = 1 });
            c.Submit(Req(1, (0, null, 10)));
            c.Submit(Req(2, (0, null, 10)));
            Assert.That(c.State.Value, Is.EqualTo(90));
            Assert.That(sent, Is.EqualTo(new[] { 1L, 2L }));
            Assert.That(events.Last(e => e.Kind != PredictionEventKind.Send).Kind, Is.EqualTo(PredictionEventKind.Authority));
            c.Advance(16);
            c.Submit(Req(3, (0, null, 10)));
            Assert.That(c.State.Value, Is.EqualTo(80));
        }

        [Test]
        public void Submit_NotPredictable_SendsWithoutPredicting()
        {
            var (c, events, sent) = Make();
            var r = Req(1, (0, null, 10));
            r.Predictable = false;
            c.Submit(r);
            Assert.That(c.State.Value, Is.EqualTo(100));
            Assert.That(c.JournalBases, Is.Empty);
            Assert.That(sent, Is.EqualTo(new[] { 1L }));
            Assert.That(events.Select(e => e.Kind), Is.EqualTo(new[] { PredictionEventKind.Authority, PredictionEventKind.Send }));
        }

        [Test]
        public void Submit_LateNonPredictable_UnwindsPartialWork()
        {
            var (c, events, _) = Make();
            var r = Req(1, (0, null, 10));
            r.LateNonPredictable = true;
            c.Submit(r);
            Assert.That(c.State.Value, Is.EqualTo(100));
            Assert.That(c.State.Applied, Is.Empty);
            Assert.That(c.JournalBases, Is.Empty);
            Assert.That(events.Select(e => e.Kind), Is.EqualTo(new[] { PredictionEventKind.Predict, PredictionEventKind.Unwind, PredictionEventKind.Send }));
        }

        [Test]
        public void Update_ReplaysUnresolvedSpeculationOnNewBaseline()
        {
            var (c, events, _) = Make(mana: 10);
            c.Submit(Req(1, (0, null, 10)));
            c.ApplyUpdate(new PredictionUpdate<Mana> { Revision = 1, State = new Mana { Value = 9 } });
            Assert.That(c.State.Value, Is.EqualTo(9));
            Assert.That(c.JournalBases, Is.Empty);
            Assert.That(c.Pending, Is.EqualTo(new[] { 1L }));
            Assert.That(events.Select(e => e.Kind), Does.Contain(PredictionEventKind.Ineligible));
            c.ApplyUpdate(new PredictionUpdate<Mana> { Revision = 1, State = new Mana { Value = 50 } }); // not newer: ignored
            Assert.That(c.State.Value, Is.EqualTo(9));
        }

        private static PredictionUpdate<Mana> Upd(long rev, long through, params PredictionOutcome[] outcomes)
            => new PredictionUpdate<Mana> { Revision = rev, State = new Mana { Value = 100 }, ResolvedThrough = through, Outcomes = outcomes };

        [Test]
        public void Update_Invalid_ThrowsAndForcesResync()
        {
            var (c, events, _) = Make();
            c.Submit(Req(1, (0, null, 10), (1, 0, 5)));
            Assert.That(ErrorOf(() => c.ApplyUpdate(Upd(1, 0, new PredictionOutcome(1, new[] { false, true })))),
                Is.EqualTo(PredictionError.AcceptedDescendantOfRejectedParent));
            Assert.That(c.Ready, Is.False);
            Assert.That(c.Revision, Is.EqualTo(0));
            Assert.That(c.JournalBases, Is.Empty);
            Assert.That(events.Last().Kind, Is.EqualTo(PredictionEventKind.Resync));
            Assert.That(ErrorOf(() => c.ApplyUpdate(Upd(1, 0, new PredictionOutcome(1, new[] { false })))), Is.EqualTo(PredictionError.PartialOutcome));
            Assert.That(ErrorOf(() => c.ApplyUpdate(Upd(1, 0, new PredictionOutcome(7, new[] { true })))), Is.EqualTo(PredictionError.UnknownOrDuplicateOutcome));
            Assert.That(ErrorOf(() => c.ApplyUpdate(Upd(1, 2))), Is.EqualTo(PredictionError.WatermarkExceedsAllocated));
            Assert.That(ErrorOf(() => c.ApplyUpdate(Upd(1, 1))), Is.EqualTo(PredictionError.WatermarkCrossedPending));
        }

        [Test]
        public void Update_TerminalOutcomeAndWatermarkMustNotRegress()
        {
            var (c, _, _) = Make();
            c.Submit(Req(1, (0, null, 10)));
            c.Submit(Req(2, (0, null, 10)));
            c.ApplyUpdate(Upd(1, 0, new PredictionOutcome(2, new[] { true })));
            Assert.That(ErrorOf(() => c.ApplyUpdate(Upd(2, 0, new PredictionOutcome(2, new[] { false })))), Is.EqualTo(PredictionError.TerminalOutcomeChanged));
            c.ApplyUpdate(Upd(3, 2, new PredictionOutcome(1, new[] { true })));
            Assert.That(c.Watermark, Is.EqualTo(2));
            Assert.That(ErrorOf(() => c.ApplyUpdate(Upd(4, 1))), Is.EqualTo(PredictionError.DecreasingWatermark));
        }

        [Test]
        public void Update_StaleOrForeign_IsIgnoredWithoutValidation()
        {
            var (c, events, _) = Make();
            c.Submit(Req(1, (0, null, 10)));
            int count = events.Count;
            var bad = Upd(1, 99);
            bad.Epoch = 9;
            c.ApplyUpdate(bad);
            c.ApplyUpdate(Upd(0, 99));
            Assert.That(c.Ready, Is.True);
            Assert.That(events.Count, Is.EqualTo(count));
        }

        [Test]
        public void Reconnect_FreesIdentitiesKeepsOwnerAndRejectsOldEpochs()
        {
            var (c, events, _) = Make(limits: new PredictionLimits { MaxRequests = 1 });
            c.Submit(Req(1, (0, null, 10)));
            c.Reconnect(2);
            Assert.That(c.Epoch, Is.EqualTo(2));
            Assert.That(c.Pending, Is.Empty);
            Assert.That(c.NextBase, Is.EqualTo(1));
            Assert.That(c.Ready, Is.False);
            Assert.That(c.State.Value, Is.EqualTo(100));
            Assert.That(events.Last().Kind, Is.EqualTo(PredictionEventKind.Reconnect));
            c.Submit(Req(1, (0, null, 10))); // budget freed, Base restarts
            Assert.That(ErrorOf(() => c.Reconnect(2)), Is.EqualTo(PredictionError.EpochUnchanged));
            c.Reconnect(3);
            Assert.That(ErrorOf(() => c.Reconnect(1)), Is.EqualTo(PredictionError.EpochRetired));
            var old = Upd(1, 0);
            old.Epoch = 2;
            c.ApplyUpdate(old);
            Assert.That(c.Revision, Is.EqualTo(0));
        }

        [Test]
        public void Key_OrdersNumerically()
        {
            var keys = new List<PredictionKey> { new PredictionKey(10, 0), new PredictionKey(2, 1), new PredictionKey(2, 0) };
            keys.Sort();
            Assert.That(keys.Select(k => k.ToString()), Is.EqualTo(new[] { "2:0", "2:1", "10:0" }));
        }
    }
}
