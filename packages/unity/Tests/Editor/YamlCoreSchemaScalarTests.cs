using Jbltx.Ugas.Editor.Yaml;
using NUnit.Framework;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// Unquoted scalars read with the YAML core-schema spellings for null, .nan/.inf and booleans; quoted
    /// scalars stay strings.
    /// </summary>
    public class YamlCoreSchemaScalarTests
    {
        private static YamlNode Value(string scalar) => ((YamlMapping)YamlParser.Parse("V: " + scalar + "\n")).Get("V");

        [TestCase("null", true)]
        [TestCase("Null", true)]
        [TestCase("NULL", true)]
        [TestCase("~", true)]
        [TestCase("", true)]
        [TestCase("\"null\"", false)]
        [TestCase("'Null'", false)]
        [TestCase("'~'", false)]
        [TestCase("nULL", false)]
        [TestCase("0", false)]
        public void IsAbsent_CoreSchemaNulls(string scalar, bool expected)
            => Assert.That(YamlParser.IsAbsent(Value(scalar)), Is.EqualTo(expected));

        [TestCase(".nan", double.NaN)]
        [TestCase(".NaN", double.NaN)]
        [TestCase(".NAN", double.NaN)]
        [TestCase(".inf", double.PositiveInfinity)]
        [TestCase(".Inf", double.PositiveInfinity)]
        [TestCase("+.INF", double.PositiveInfinity)]
        [TestCase("-.inf", double.NegativeInfinity)]
        [TestCase("-.Inf", double.NegativeInfinity)]
        [TestCase("-.INF", double.NegativeInfinity)]
        [TestCase("1.5e2", 150.0)]
        [TestCase("-3", -3.0)]
        public void TryParseNumber_CoreSchemaFloats(string scalar, double expected)
        {
            Assert.That(YamlParser.TryParseNumber(Value(scalar), out double v), Is.True);
            Assert.That(v, Is.EqualTo(expected));
        }

        [TestCase(".nAn")]
        [TestCase(".iNf")]
        [TestCase("NaN")]
        [TestCase("Infinity")]
        [TestCase("\".nan\"")]
        [TestCase("'1'")]
        [TestCase("abc")]
        public void TryParseNumber_RejectsOtherSpellings(string scalar)
            => Assert.That(YamlParser.TryParseNumber(Value(scalar), out _), Is.False);

        [TestCase("true", true)]
        [TestCase("True", true)]
        [TestCase("TRUE", true)]
        [TestCase("false", false)]
        [TestCase("False", false)]
        [TestCase("FALSE", false)]
        public void AsBool_CoreSchemaBooleans(string scalar, bool expected)
        {
            Assert.That(YamlParser.AsBool(Value(scalar), !expected), Is.EqualTo(expected));
        }

        [TestCase("tRUE")]
        [TestCase("fAlse")]
        [TestCase("yes")]
        public void AsBool_OtherSpellingsUseFallback(string scalar)
        {
            Assert.That(YamlParser.AsBool(Value(scalar), true), Is.True);
            Assert.That(YamlParser.AsBool(Value(scalar), false), Is.False);
        }
    }
}
