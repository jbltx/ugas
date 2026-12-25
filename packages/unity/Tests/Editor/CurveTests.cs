using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Editor.Yaml;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// §9.4.2 curves and §9.6 merge Level: a RunInMerge merge takes the latest Level, an unresolved curve fails
    /// the application, a refused curve (unordered points, repeated Name) resolves nothing, and the importer
    /// reads the <c>curve</c> entity and a magnitude's Curve.
    /// </summary>
    [TestFixture]
    public class CurveTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private UgasController NewController()
        {
            var go = new GameObject("UGAS Curves");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("Stats", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "Power", DefaultBaseValue = 100f },
                new AttributeDefinition { Name = "Armor", DefaultBaseValue = 10f },
            });
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            gc.RecalculateAttributes();
            return gc;
        }

        private CurveDefinition Curve(string name, params float[] inOut)
        {
            var c = ScriptableObject.CreateInstance<CurveDefinition>();
            _spawned.Add(c);
            var pts = new List<CurvePoint>();
            for (int i = 0; i < inOut.Length; i += 2) pts.Add(new CurvePoint(inOut[i], inOut[i + 1]));
            c.Populate(name, pts);
            return c;
        }

        private GameplayEffectDefinition Effect(DurationPolicy policy, ExecutionPolicy exec, double period, params ModifierDefinition[] mods)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("E", policy, MagnitudeDefinition.Scalable(policy == DurationPolicy.HasDuration ? 8f : 0f),
                new PeriodDefinition { Period = period }, exec, 0, new List<ModifierDefinition>(mods), new List<string> { "State.Test" }, null, null);
            return e;
        }

        private static ModifierDefinition Add(string attribute, MagnitudeDefinition m) =>
            new ModifierDefinition { Attribute = attribute, Operation = ModifierOp.Add, Magnitude = m };

        [Test]
        public void Merge_TakesTheLatestLevel()
        {
            var gc = NewController();
            gc.RegisterCurves(new[] { Curve("PowerByLevel", 1, 10, 3, 30) });
            var might = Effect(DurationPolicy.HasDuration, ExecutionPolicy.RunInMerge, 0,
                Add("Power", MagnitudeDefinition.ScalableCurved(1f, "PowerByLevel", null)));

            var a = gc.ApplyEffect(might, 1);
            Assert.That(gc.FindAttribute("Power").CurrentValue, Is.EqualTo(110f));
            gc.ApplyEffect(might, 3);
            Assert.That(a.Level, Is.EqualTo(3));
            Assert.That(gc.FindAttribute("Power").CurrentValue, Is.EqualTo(130f));
            gc.ApplyEffect(might, 2);
            Assert.That(gc.FindAttribute("Power").CurrentValue, Is.EqualTo(120f));
        }

        [Test]
        public void Merge_LaterPeriodicExecutionsReadTheNewLevel()
        {
            var gc = NewController();
            gc.RegisterCurves(new[] { Curve("BurnByLevel", 1, 5, 4, 20) });
            var burn = Effect(DurationPolicy.HasDuration, ExecutionPolicy.RunInMerge, 1.0,
                Add("Power", MagnitudeDefinition.ScalableCurved(-1f, "BurnByLevel", null)));

            gc.ApplyEffect(burn, 1);
            gc.Tick(1.25f);
            Assert.That(gc.FindAttribute("Power").BaseValue, Is.EqualTo(95f));
            gc.Tick(0.25f);
            gc.ApplyEffect(burn, 4);
            gc.Tick(0.75f);
            Assert.That(gc.FindAttribute("Power").BaseValue, Is.EqualTo(75f));
        }

        [Test]
        public void UnresolvedCurve_FailsTheWholeApplication()
        {
            var gc = NewController();
            var cursed = Effect(DurationPolicy.HasDuration, ExecutionPolicy.RunInParallel, 0,
                Add("Armor", MagnitudeDefinition.Scalable(-5f)),
                Add("Power", MagnitudeDefinition.ScalableCurved(-1f, "NoSuchCurve", null)));

            Assert.That(gc.ApplyEffect(cursed), Is.Null);
            Assert.That(gc.FindAttribute("Armor").CurrentValue, Is.EqualTo(10f));
            Assert.That(gc.FindAttribute("Power").CurrentValue, Is.EqualTo(100f));
            Assert.That(gc.Effects.ActiveEffects, Is.Empty);
        }

        [Test]
        public void UnresolvedCurve_OnAnInstant_ChangesNothing()
        {
            var gc = NewController();
            var hit = Effect(DurationPolicy.Instant, ExecutionPolicy.RunInParallel, 0,
                Add("Power", MagnitudeDefinition.ScalableCurved(-1f, "Missing", null)));
            gc.ApplyEffect(hit);
            Assert.That(gc.FindAttribute("Power").BaseValue, Is.EqualTo(100f));
        }

        [Test]
        public void RegisterCurves_RefusesUnorderedPointsAndEveryCurveOfARepeatedName()
        {
            var gc = NewController();
            var refusals = gc.RegisterCurves(new[]
            {
                Curve("Falling", 5, 1, 1, 2),
                Curve("Flat", 1, 1, 1, 2),
                Curve("Twice", 1, 3),
                Curve("Twice", 1, 4),
                Curve("Damage", 1, 25, 5, 60, 10, 90),
            });
            Assert.That(refusals.Count, Is.EqualTo(4));

            foreach (var name in new[] { "Falling", "Flat", "Twice" })
            {
                var e = Effect(DurationPolicy.Instant, ExecutionPolicy.RunInParallel, 0,
                    Add("Power", MagnitudeDefinition.ScalableCurved(-1f, name, null)));
                gc.ApplyEffect(e);
                Assert.That(gc.FindAttribute("Power").BaseValue, Is.EqualTo(100f), name);
            }

            var hit = Effect(DurationPolicy.Instant, ExecutionPolicy.RunInParallel, 0,
                Add("Power", MagnitudeDefinition.ScalableCurved(-1f, "Damage", null)));
            gc.ApplyEffect(hit, 3);
            Assert.That(gc.FindAttribute("Power").BaseValue, Is.EqualTo(57.5f));
        }

        [Test]
        public void RegisterCurves_ARefusedNameUnregistersAnEarlierCurve()
        {
            var gc = NewController();
            gc.RegisterCurves(new[] { Curve("C", 1, 2) });
            gc.RegisterCurves(new[] { Curve("C", 2, 1, 1, 1) });
            var e = Effect(DurationPolicy.Instant, ExecutionPolicy.RunInParallel, 0,
                Add("Power", MagnitudeDefinition.ScalableCurved(1f, "C", null)));
            gc.ApplyEffect(e);
            Assert.That(gc.FindAttribute("Power").BaseValue, Is.EqualTo(100f));
        }

        [Test]
        public void CurveDefinition_EvaluatesFlatOutsideAndLinearBetween()
        {
            var c = Curve("D", 1, 25, 5, 60, 10, 90);
            Assert.That(c.Validate(), Is.Null);
            Assert.That(c.Evaluate(0f), Is.EqualTo(25f));
            Assert.That(c.Evaluate(3f), Is.EqualTo(42.5f));
            Assert.That(c.Evaluate(40f), Is.EqualTo(90f));
            Assert.That(Curve("One", 2, 7).Evaluate(-3f), Is.EqualTo(7f));
        }

        [Test]
        public void CurveDefinition_InterpolatesLargeFinitePointsWithoutOverflow()
        {
            var c = Curve("Big", 0, 0, 1e20f, 1e20f);
            Assert.That(c.Validate(), Is.Null);
            Assert.That(c.Evaluate(5e19f), Is.EqualTo(5e19f).Within(1e13f));
            var wide = Curve("Wide", -3e38f, -3e38f, 3e38f, 3e38f);
            Assert.That(wide.Evaluate(1e38f), Is.EqualTo(1e38f).Within(1e32f));
        }

        [Test]
        public void CurveDefinition_KeepsSmallEndpointNextToALargeOne()
        {
            var c = Curve("Steep", 1, 1e20f, 2, 1, 3, 1);
            Assert.That(c.Validate(), Is.Null);
            Assert.That(c.Evaluate(1f), Is.EqualTo(1e20f));
            Assert.That(c.Evaluate(2f), Is.EqualTo(1f));
            Assert.That(c.Evaluate(3f), Is.EqualTo(1f));
            Assert.That(c.Evaluate(1.5f), Is.EqualTo(5e19f).Within(1e13f));
            Assert.That(c.Evaluate(1.75f), Is.EqualTo(2.5e19f).Within(1e13f));
            Assert.That(c.Evaluate(2.5f), Is.EqualTo(1f));
            var big = Curve("Big", 0, 0, 1e20f, 1e20f);
            Assert.That(big.Evaluate(0f), Is.EqualTo(0f));
            Assert.That(big.Evaluate(1e20f), Is.EqualTo(1e20f));
            Assert.That(big.Evaluate(5e19f), Is.EqualTo(5e19f).Within(1e13f));
        }

        [Test]
        public void Importer_ReadsTheCurveEntity()
        {
            const string yaml = "name: DamageCurve\npoints:\n  - { in: 1, out: 25 }\n  - { in: 5, out: 60 }\nmetadata:\n  displayName: Damage\n";
            var root = (YamlMapping)YamlParser.Parse(yaml);
            Assert.That(SpecEntityMapper.Detect(root), Is.EqualTo(SpecEntityKind.Curve));
            var built = UgasSpecImporter.BuildAll(yaml, "curve.ugasentity", out var errors);
            foreach (var o in built) _spawned.Add(o);
            Assert.That(errors, Is.Empty);
            var curve = (CurveDefinition)built[0];
            Assert.That(curve.CurveName, Is.EqualTo("DamageCurve"));
            Assert.That(curve.Points.Count, Is.EqualTo(2));
            Assert.That(curve.DisplayName, Is.EqualTo("Damage"));
        }

        [Test]
        public void Importer_RefusesACurveWithUnorderedPoints()
        {
            const string yaml = "name: Falling\npoints:\n  - { in: 5, out: 1 }\n  - { in: 1, out: 2 }\n";
            var built = UgasSpecImporter.BuildAll(yaml, "curve.ugasentity", out var errors);
            foreach (var o in built) _spawned.Add(o);
            Assert.That(errors.Count, Is.EqualTo(1));
            // Kept so that registering the data set refuses the name too.
            var gc = NewController();
            Assert.That(gc.RegisterCurves(built.ConvertAll(o => (CurveDefinition)o)).Count, Is.EqualTo(1));
        }

        [TestCase(".nan")]
        [TestCase(".inf")]
        [TestCase("-.inf")]
        [TestCase("high")]
        [TestCase("'3'")]
        public void Importer_RefusesACurveWhosePointIsNotAFiniteNumber(string value)
        {
            string yaml = "name: Bad\npoints:\n  - { in: 0, out: 1 }\n  - { in: 1, out: " + value + " }\n";
            var built = UgasSpecImporter.BuildAll(yaml, "curve.ugasentity", out var errors);
            foreach (var o in built) _spawned.Add(o);
            Assert.That(errors.Count, Is.EqualTo(1), string.Join("\n", errors));
            Assert.That(errors[0], Does.Contain("point 1 is not a finite number"));
            var gc = NewController();
            Assert.That(gc.RegisterCurves(built.ConvertAll(o => (CurveDefinition)o)).Count, Is.EqualTo(1));
        }

        [TestCase("value: .nan")]
        [TestCase("value: lots")]
        [TestCase("coefficient: .inf")]
        public void Importer_ReportsANonNumericMagnitudeInsteadOfDefaulting(string field)
        {
            string yaml = "name: Hit\ndurationPolicy: Instant\nmodifiers:\n  - attribute: Health\n    operation: Add\n"
                + "    magnitude:\n      type: AttributeBased\n      backingAttribute: Power\n      " + field + "\n";
            var built = UgasSpecImporter.BuildAll(yaml, "effect.ugasentity", out var errors);
            foreach (var o in built) _spawned.Add(o);
            Assert.That(built, Is.Empty);
            Assert.That(errors.Count, Is.EqualTo(1), string.Join("\n", errors));
            Assert.That(errors[0], Does.Contain("must be a finite number"));
        }

        [Test]
        public void Importer_OmittedNumbersKeepTheirDefaults()
        {
            const string yaml = "name: Hit\ndurationPolicy: Instant\nmodifiers:\n  - attribute: Health\n    operation: Add\n"
                + "    magnitude:\n      type: ScalableFloat\n      value: 5\n      coefficient: null\n";
            var built = UgasSpecImporter.BuildAll(yaml, "effect.ugasentity", out var errors);
            foreach (var o in built) _spawned.Add(o);
            Assert.That(errors, Is.Empty);
            var m = ((GameplayEffectDefinition)built[0]).Modifiers[0].Magnitude;
            Assert.That(m.Value, Is.EqualTo(5f));
            Assert.That(m.Coefficient, Is.EqualTo(1f));
        }

        [Test]
        public void Importer_ARepeatedNameRefusesEveryCurveOfThatName_EvenWhenOneIsInvalid()
        {
            const string yaml = "name: C\npoints:\n  - { in: 1, out: 2 }\n---\n"
                + "name: C\npoints:\n  - { in: 5, out: 1 }\n  - { in: 1, out: 2 }\n";
            var built = UgasSpecImporter.BuildAll(yaml, "curves.ugasentity", out var errors);
            foreach (var o in built) _spawned.Add(o);
            Assert.That(errors.Count, Is.EqualTo(2), string.Join("\n", errors));
            Assert.That(errors[0], Does.Contain("document 1").And.Contain("repeated"));

            var gc = NewController();
            gc.RegisterCurves(built.ConvertAll(o => (CurveDefinition)o));
            var e = Effect(DurationPolicy.Instant, ExecutionPolicy.RunInParallel, 0,
                Add("Power", MagnitudeDefinition.ScalableCurved(1f, "C", null)));
            gc.ApplyEffect(e);
            Assert.That(gc.FindAttribute("Power").BaseValue, Is.EqualTo(100f));
        }

        [TestCase("points: null\n")]
        [TestCase("points:\n")]
        [TestCase("points: 3\n")]
        [TestCase("points: { in: 1, out: 2 }\n")]
        [TestCase("points: []\n")]
        [TestCase("points:\n  - 7\n")]
        public void Importer_AMalformedCurveStillRefusesItsValidNamesake(string points)
        {
            string yaml = "name: C\npoints:\n  - { in: 1, out: 2 }\n---\nname: C\n" + points;
            var built = UgasSpecImporter.BuildAll(yaml, "curves.ugasentity", out var errors);
            foreach (var o in built) _spawned.Add(o);
            Assert.That(errors.Count, Is.EqualTo(2), string.Join("\n", errors));
            Assert.That(errors[0], Does.Contain("document 1").And.Contain("repeated"));
            Assert.That(errors[1], Does.Contain("document 2").And.Contain("curve 'C'"));
            Assert.That(built.TrueForAll(o => o is CurveDefinition), Is.True);
        }

        [Test]
        public void Importer_MapsAMagnitudeCurve_ValueDefaultsToOne()
        {
            const string yaml = "name: Hit\ndurationPolicy: Instant\nmodifiers:\n  - attribute: Health\n    operation: Add\n"
                + "    magnitude:\n      type: ScalableFloat\n      curve: DamageCurve\n      curveInput: Level\n";
            var so = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(so);
            SpecEntityMapper.PopulateEffect(so, (YamlMapping)YamlParser.Parse(yaml));
            var m = so.Modifiers[0].Magnitude;
            Assert.That(m.Curve, Is.EqualTo("DamageCurve"));
            Assert.That(m.CurveInput, Is.EqualTo("Level"));
            Assert.That(m.Value, Is.EqualTo(1f));
        }
    
        [TestCase("modifiers:\n  - attribute: Health\n    operation: Add\n    magnitude:\n      type: ScalableFloat\n      curve: C\n      curveInput: Strength\n")]
        [TestCase("duration:\n  type: ScalableFloat\n  curve: C\n  curveInput: Strength\n")]
        public void Importer_RejectsACurveInputOtherThanLevel(string body)
        {
            // §9.4.2: Level is the only curve input (schema enum [Level]).
            string yaml = "name: Hit\ndurationPolicy: HasDuration\n" + body;
            var built = UgasSpecImporter.BuildAll(yaml, "effect.ugasentity", out var errors);
            foreach (var o in built) _spawned.Add(o);
            Assert.That(built, Is.Empty);
            Assert.That(errors.Count, Is.EqualTo(1), string.Join("\n", errors));
            Assert.That(errors[0], Does.Contain("CurveInput 'Strength'"));
        }

        [Test]
        public void ValidateEffect_AcceptsCurveBackedDurationWithNonPositiveMultiplier()
        {
            // Value -1 × Curve(x) -5 resolves to 5 s; only the runtime can judge the resolved Duration (§9.1).
            const string yaml = "name: Buff\ndurationPolicy: HasDuration\nduration:\n  type: ScalableFloat\n  value: -1\n"
                + "  curve: NegCurve\n  curveInput: Level\n";
            var so = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(so);
            SpecEntityMapper.PopulateEffect(so, (YamlMapping)YamlParser.Parse(yaml));
            Assert.That(so.Duration.Curve, Is.EqualTo("NegCurve"));
            Assert.That(SpecEntityMapper.ValidateEffect(so), Is.Null);
        }

        [Test]
        public void ValidateEffect_StillRejectsFlatNonPositiveDuration()
        {
            const string yaml = "name: Buff\ndurationPolicy: HasDuration\nduration:\n  type: ScalableFloat\n  value: -1\n";
            var so = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(so);
            SpecEntityMapper.PopulateEffect(so, (YamlMapping)YamlParser.Parse(yaml));
            Assert.That(SpecEntityMapper.ValidateEffect(so), Is.Not.Null);
        }

        [Test]
        public void CurveDefinition_KeepsTheUpperEndpointWhenTheLowerInIsHuge()
        {
            var c = Curve("FarLow", -1e20f, 1e20f, 2f, 0f);
            Assert.That(c.Evaluate(1f), Is.EqualTo(1f).Within(1e-3f));
            Assert.That(c.Evaluate(2f), Is.EqualTo(0f));
        }

        [Test]
        public void CurveDefinition_InterpolationHoldsItsPropertiesAcrossMagnitudes()
        {
            float[] mags = { 1e-20f, 1e-5f, 1f, 3f, 1e5f, 1e20f };
            var values = new List<float> { 0f };
            foreach (var m in mags) { values.Add(m); values.Add(-m); }
            values.Sort();
            var c = Curve("P", 0f, 0f);
            foreach (var aIn in values)
            foreach (var bIn in values)
            {
                if (!(bIn > aIn)) continue;
                foreach (var aOut in values)
                foreach (var bOut in values)
                {
                    c.Populate("P", new List<CurvePoint> { new CurvePoint(aIn, aOut), new CurvePoint(bIn, bOut) });
                    string ctx = $"({aIn:R},{aOut:R})-({bIn:R},{bOut:R})";
                    Assert.That(c.Evaluate(aIn), Is.EqualTo(aOut), ctx + " at a");
                    Assert.That(c.Evaluate(bIn), Is.EqualTo(bOut), ctx + " at b");
                    float lo = Mathf.Min(aOut, bOut), hi = Mathf.Max(aOut, bOut);
                    var xs = new List<float> { aIn, bIn };
                    foreach (var k in new[] { aIn, bIn, 0f, 1f, -1f })
                        if (k >= aIn && k <= bIn) xs.Add(k);
                    for (int s = 1; s < 16; s++) xs.Add((float)(aIn + ((double)bIn - aIn) * s / 16.0));
                    foreach (var v in values) if (v > aIn && v < bIn) xs.Add(v);
                    xs.Sort();
                    float prev = aOut;
                    foreach (var x in xs)
                    {
                        if (x < aIn || x > bIn) continue;
                        float y = c.Evaluate(x);
                        string at = ctx + $" x={x:R} y={y:R}";
                        Assert.That(float.IsNaN(y) || float.IsInfinity(y), Is.False, at + " finite");
                        Assert.That(y >= lo && y <= hi, at + " between Outs");
                        Assert.That(bOut >= aOut ? y >= prev : y <= prev, at + " monotonic");
                        prev = y;
                    }
                }
            }
        }
    }
}
