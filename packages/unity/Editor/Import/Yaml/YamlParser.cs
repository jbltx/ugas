using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace Jbltx.Ugas.Editor.Yaml
{
    /// <summary>Thrown when YAML input uses a construct outside the supported subset.</summary>
    public sealed class YamlParseException : Exception
    {
        public YamlParseException(string message) : base(message) { }
    }

    /// <summary>
    /// A small, dependency-free parser for the regular YAML subset used by the UGAS genre-pack
    /// entity files. It supports:
    /// <list type="bullet">
    /// <item>block mappings (<c>key: value</c>) with 2-space-style indentation,</item>
    /// <item>block sequences (<c>- item</c>), including <c>- key: value</c> maps inside sequences,</item>
    /// <item>scalar values (bare or single/double quoted), <c>#</c> comments, and blank lines,</item>
    /// <item>flow mappings (<c>{a: 1, b: 2}</c>) and flow sequences (<c>[a, b]</c>), nested, and
    /// spanning several lines,</item>
    /// <item>several documents separated by <c>---</c> (see <see cref="ParseAll"/>).</item>
    /// </list>
    /// It rejects anchors, aliases, tags, and block scalars (<c>|</c>/<c>&gt;</c>) with a
    /// <see cref="YamlParseException"/> so unsupported input fails loudly rather than silently
    /// mis-parsing. For the authoritative JSON schema variants, use Newtonsoft directly instead.
    /// </summary>
    public static class YamlParser
    {
        private sealed class Line
        {
            public int Indent;
            public string Content;
            public int Number;
        }

        /// <summary>
        /// Parse a single YAML document into a <see cref="YamlNode"/> tree. A stream holding several
        /// documents (separated by <c>---</c>) is an error here; use <see cref="ParseAll"/> for it.
        /// </summary>
        public static YamlNode Parse(string text)
        {
            var documents = ParseAll(text);
            if (documents.Count > 1)
                throw new YamlParseException($"Expected one YAML document, found {documents.Count}; use ParseAll.");
            return documents.Count == 0 ? new YamlMapping() : documents[0];
        }

        /// <summary>
        /// Parse every document of a YAML stream, in order. Documents are separated by a <c>---</c>
        /// line (a UGAS pack entity file may hold several entities this way); empty documents, such as
        /// one before a leading <c>---</c>, are skipped.
        /// </summary>
        public static List<YamlNode> ParseAll(string text)
        {
            if (text == null) throw new ArgumentNullException(nameof(text));

            var result = new List<YamlNode>();
            foreach (var lines in Preprocess(text))
            {
                if (lines.Count == 0) continue;
                int index = 0;
                result.Add(ParseBlock(lines, ref index, lines[0].Indent));
                if (index < lines.Count)
                    throw new YamlParseException(
                        $"Unexpected content at line {lines[index].Number}: '{lines[index].Content}'. Separate documents with '---'.");
            }
            return result;
        }

        // Splits the stream into documents at `---` / `...` markers and drops blank and comment lines.
        private static List<List<Line>> Preprocess(string text)
        {
            var documents = new List<List<Line>>();
            var result = new List<Line>();
            documents.Add(result);
            var rawLines = text.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n');
            for (int i = 0; i < rawLines.Length; i++)
            {
                string raw = rawLines[i];
                if (raw.IndexOf('\t') >= 0)
                {
                    throw new YamlParseException($"Tab indentation is not supported (line {i + 1}).");
                }

                int indent = 0;
                while (indent < raw.Length && raw[indent] == ' ') indent++;

                string content = raw.Substring(indent);

                // Skip blank lines and full-line comments; a document marker starts the next document.
                if (content.Length == 0) continue;
                if (content[0] == '#') continue;
                if (IsDocumentMarker(raw))
                {
                    result = new List<Line>();
                    documents.Add(result);
                    continue;
                }

                int cut = Scan(content, i + 1);
                if (cut >= 0) content = content.Substring(0, cut);
                content = content.TrimEnd();
                if (content.Length == 0) continue;

                result.Add(new Line { Indent = indent, Content = content, Number = i + 1 });
            }
            return documents;
        }

        private static bool IsDocumentMarker(string raw) =>
            raw == "---" || raw.StartsWith("--- ") || raw.TrimEnd() == "---" || raw.TrimEnd() == "...";

        private enum Lex { Between, Plain, Single, Double }

        // Tokenizes one line, tracking lexical state (between tokens, in a plain scalar, in a
        // single- or double-quoted scalar) and flow depth. A quote opens a scalar only between
        // tokens, so an apostrophe inside a plain scalar ("Hero - '90s") is text. Returns the index
        // of the "# comment" that ends the line, or -1. Flow collections and quoted scalars must
        // close on the line that opens them: this subset does not fold scalars across lines, so a
        // multi-line form is rejected rather than guessed at.
        private static int Scan(string s, int lineNumber)
        {
            var mode = Lex.Between;
            int depth = 0;
            int cut = -1;
            bool afterQuoted = false; // the last token was a quoted scalar (a JSON-like node)
            for (int i = 0; i < s.Length && cut < 0; i++)
            {
                char c = s[i];
                bool spaceAfter = i + 1 >= s.Length || s[i + 1] == ' ';
                switch (mode)
                {
                    case Lex.Single:
                        if (c == '\'')
                        {
                            if (i + 1 < s.Length && s[i + 1] == '\'') i++; // '' is an escaped quote
                            else { mode = Lex.Between; afterQuoted = true; }
                        }
                        break;
                    case Lex.Double:
                        if (c == '\\') i++; // an escaped character never closes the quote
                        else if (c == '"') { mode = Lex.Between; afterQuoted = true; }
                        break;
                    case Lex.Plain:
                        if (c == '#' && s[i - 1] == ' ') cut = i;
                        else if (depth > 0 && (c == ',' || c == ']' || c == '}'))
                        {
                            if (c != ',') depth--;
                            mode = Lex.Between;
                        }
                        else if (c == ':' && (spaceAfter || (depth > 0 && IsFlowIndicator(s[i + 1]))))
                            mode = Lex.Between;
                        break;
                    default:
                        if (c == ' ') break;
                        bool jsonLikeKey = afterQuoted;
                        afterQuoted = false;
                        if (c == '#' && (i == 0 || s[i - 1] == ' ')) cut = i;
                        else if (c == '\'') mode = Lex.Single;
                        else if (c == '"') mode = Lex.Double;
                        else if (c == '{' || c == '[') depth++;
                        else if (c == '}' || c == ']') depth--;
                        else if (c == ',' && depth > 0) { }
                        else if ((c == '-' || c == '?' || c == ':') && spaceAfter) { }
                        else if (c == ':' && depth > 0 && IsFlowIndicator(s[i + 1])) { }
                        // In flow context a ':' right after a quoted key is a value indicator even
                        // with no space after it ({"a":"b"}), as YAML 1.2 allows for JSON-like keys.
                        else if (c == ':' && depth > 0 && jsonLikeKey) { }
                        else mode = Lex.Plain;
                        break;
                }
            }
            if (mode == Lex.Single || mode == Lex.Double)
                throw new YamlParseException($"Quoted scalars spanning lines are not supported (line {lineNumber}).");
            if (depth > 0)
                throw new YamlParseException(
                    $"Flow collections spanning lines are not supported (line {lineNumber}); write the collection on one line.");
            return cut;
        }

        private static bool IsFlowIndicator(char c) => c == ',' || c == '[' || c == ']' || c == '{' || c == '}';

        private static bool IsFlowStart(string s) => s.Length > 0 && (s[0] == '{' || s[0] == '[');

        // Parses a block (mapping or sequence) whose entries share the given indent.
        private static YamlNode ParseBlock(List<Line> lines, ref int index, int indent)
        {
            if (index >= lines.Count) return new YamlMapping();

            if (IsFlowStart(lines[index].Content))
            {
                var line = lines[index++];
                return ParseValue(line.Content, line.Number);
            }

            bool isSequence = lines[index].Content.StartsWith("- ") || lines[index].Content == "-";
            return isSequence
                ? (YamlNode)ParseSequence(lines, ref index, indent)
                : ParseMapping(lines, ref index, indent);
        }

        private static YamlMapping ParseMapping(List<Line> lines, ref int index, int indent)
        {
            var map = new YamlMapping();
            while (index < lines.Count)
            {
                var line = lines[index];
                if (line.Indent < indent) break;
                if (line.Indent > indent)
                {
                    throw new YamlParseException(
                        $"Unexpected indentation at line {line.Number}: expected {indent}, found {line.Indent}.");
                }

                int colon = IsFlowStart(line.Content) ? -1 : FindKeyColon(line.Content);
                if (colon < 0)
                {
                    throw new YamlParseException(
                        $"Expected 'key: value' mapping entry at line {line.Number}: '{line.Content}'.");
                }

                string key = Unquote(line.Content.Substring(0, colon).Trim());
                string rest = line.Content.Substring(colon + 1).Trim();
                index++;

                if (rest.Length > 0)
                {
                    map.Add(key, ParseValue(rest, line.Number));
                }
                else
                {
                    // Nested block: must be more-indented, or an equally-indented sequence
                    // (YAML allows a sequence under a key at the same indent as the key).
                    if (index < lines.Count && lines[index].Indent > indent)
                    {
                        int childIndent = lines[index].Indent;
                        map.Add(key, ParseBlock(lines, ref index, childIndent));
                    }
                    else if (index < lines.Count && lines[index].Indent == indent &&
                             (lines[index].Content.StartsWith("- ") || lines[index].Content == "-"))
                    {
                        map.Add(key, ParseSequence(lines, ref index, indent));
                    }
                    else
                    {
                        // Key with no value -> null mapping.
                        map.Add(key, new YamlScalar(string.Empty, false));
                    }
                }
            }
            return map;
        }

        private static YamlSequence ParseSequence(List<Line> lines, ref int index, int indent)
        {
            var seq = new YamlSequence();
            while (index < lines.Count)
            {
                var line = lines[index];
                if (line.Indent < indent) break;
                if (line.Indent > indent)
                {
                    throw new YamlParseException(
                        $"Unexpected indentation at line {line.Number} inside sequence.");
                }
                if (!(line.Content.StartsWith("- ") || line.Content == "-")) break;

                string itemContent = line.Content == "-" ? string.Empty : line.Content.Substring(2).Trim();

                if (itemContent.Length == 0)
                {
                    // Block item on following lines.
                    index++;
                    if (index < lines.Count && lines[index].Indent > indent)
                    {
                        seq.Items.Add(ParseBlock(lines, ref index, lines[index].Indent));
                    }
                    else
                    {
                        seq.Items.Add(new YamlScalar(string.Empty, false));
                    }
                    continue;
                }

                int colon = IsFlowStart(itemContent) ? -1 : FindKeyColon(itemContent);
                if (colon >= 0)
                {
                    // Inline-started mapping: "- key: value" (possibly with more keys indented below).
                    int virtualIndent = indent + 2;
                    var map = new YamlMapping();

                    string key = Unquote(itemContent.Substring(0, colon).Trim());
                    string rest = itemContent.Substring(colon + 1).Trim();
                    index++;

                    if (rest.Length > 0)
                    {
                        map.Add(key, ParseValue(rest, line.Number));
                    }
                    else if (index < lines.Count && lines[index].Indent > virtualIndent)
                    {
                        map.Add(key, ParseBlock(lines, ref index, lines[index].Indent));
                    }
                    else if (index < lines.Count && lines[index].Indent == virtualIndent &&
                             (lines[index].Content.StartsWith("- ") || lines[index].Content == "-"))
                    {
                        map.Add(key, ParseSequence(lines, ref index, virtualIndent));
                    }
                    else
                    {
                        map.Add(key, new YamlScalar(string.Empty, false));
                    }

                    // Continuation keys of the same inline map are indented to virtualIndent.
                    ParseMappingInto(map, lines, ref index, virtualIndent);
                    seq.Items.Add(map);
                }
                else
                {
                    // Scalar sequence item.
                    seq.Items.Add(ParseValue(itemContent, line.Number));
                    index++;
                }
            }
            return seq;
        }

        // Appends additional same-indent mapping entries into an existing map.
        private static void ParseMappingInto(YamlMapping map, List<Line> lines, ref int index, int indent)
        {
            while (index < lines.Count)
            {
                var line = lines[index];
                if (line.Indent != indent) break;
                if (line.Content.StartsWith("- ") || line.Content == "-") break;

                int colon = FindKeyColon(line.Content);
                if (colon < 0) break;

                string key = Unquote(line.Content.Substring(0, colon).Trim());
                string rest = line.Content.Substring(colon + 1).Trim();
                index++;

                if (rest.Length > 0)
                {
                    map.Add(key, ParseValue(rest, line.Number));
                }
                else if (index < lines.Count && lines[index].Indent > indent)
                {
                    map.Add(key, ParseBlock(lines, ref index, lines[index].Indent));
                }
                else if (index < lines.Count && lines[index].Indent == indent &&
                         (lines[index].Content.StartsWith("- ") || lines[index].Content == "-"))
                {
                    map.Add(key, ParseSequence(lines, ref index, indent));
                }
                else
                {
                    map.Add(key, new YamlScalar(string.Empty, false));
                }
            }
        }

        // Parses an inline value: a flow collection, or a scalar. Constructs outside the subset throw.
        private static YamlNode ParseValue(string text, int lineNumber)
        {
            text = text.Trim();
            if (IsFlowStart(text))
            {
                int pos = 0;
                var node = ParseFlowNode(text, ref pos, lineNumber);
                SkipSpaces(text, ref pos);
                if (pos < text.Length)
                    throw new YamlParseException(
                        $"Unexpected '{text.Substring(pos)}' after flow collection at line {lineNumber}.");
                return node;
            }
            RejectUnsupported(text, lineNumber);
            return new YamlScalar(StripQuotes(text, out bool q), q);
        }

        private static void RejectUnsupported(string text, int lineNumber)
        {
            if (text.Length == 0) return;
            switch (text[0])
            {
                case '&': throw new YamlParseException($"Anchors are not supported (line {lineNumber}): '{text}'.");
                case '*': throw new YamlParseException($"Aliases are not supported (line {lineNumber}): '{text}'.");
                case '!': throw new YamlParseException($"Tags are not supported (line {lineNumber}): '{text}'.");
                case '|':
                case '>': throw new YamlParseException($"Block scalars are not supported (line {lineNumber}): '{text}'.");
                case '}':
                case ']': throw new YamlParseException($"Unbalanced '{text[0]}' at line {lineNumber}.");
            }
        }

        private static void SkipSpaces(string s, ref int pos)
        {
            while (pos < s.Length && s[pos] == ' ') pos++;
        }

        private static YamlNode ParseFlowNode(string s, ref int pos, int lineNumber)
        {
            SkipSpaces(s, ref pos);
            if (pos >= s.Length)
                throw new YamlParseException($"Unterminated flow collection at line {lineNumber}.");
            if (s[pos] == '{') return ParseFlowMapping(s, ref pos, lineNumber);
            if (s[pos] == '[') return ParseFlowSequence(s, ref pos, lineNumber);
            return ParseFlowScalar(s, ref pos, lineNumber, isKey: false);
        }

        private static YamlMapping ParseFlowMapping(string s, ref int pos, int lineNumber)
        {
            var map = new YamlMapping();
            pos++; // '{'
            while (true)
            {
                SkipSpaces(s, ref pos);
                if (pos >= s.Length) throw new YamlParseException($"Unterminated flow mapping at line {lineNumber}.");
                if (s[pos] == '}') { pos++; return map; }

                var key = ParseFlowScalar(s, ref pos, lineNumber, isKey: true);
                if (key.Raw.Length == 0 && !key.WasQuoted)
                    throw new YamlParseException($"Empty key in flow mapping at line {lineNumber}.");
                SkipSpaces(s, ref pos);
                YamlNode value;
                if (pos < s.Length && s[pos] == ':')
                {
                    pos++;
                    SkipSpaces(s, ref pos);
                    value = pos < s.Length && (s[pos] == ',' || s[pos] == '}')
                        ? new YamlScalar(string.Empty, false)
                        : ParseFlowNode(s, ref pos, lineNumber);
                }
                else
                {
                    value = new YamlScalar(string.Empty, false); // "{a, b}": keys with null values
                }
                map.Add(key.Raw, value);

                SkipSpaces(s, ref pos);
                if (pos >= s.Length) throw new YamlParseException($"Unterminated flow mapping at line {lineNumber}.");
                if (s[pos] == ',') { pos++; continue; }
                if (s[pos] == '}') { pos++; return map; }
                throw new YamlParseException(
                    $"Expected ',' or '}}' in flow mapping at line {lineNumber}, found '{s.Substring(pos)}'.");
            }
        }

        private static YamlSequence ParseFlowSequence(string s, ref int pos, int lineNumber)
        {
            var seq = new YamlSequence();
            pos++; // '['
            while (true)
            {
                SkipSpaces(s, ref pos);
                if (pos >= s.Length) throw new YamlParseException($"Unterminated flow sequence at line {lineNumber}.");
                if (s[pos] == ']') { pos++; return seq; }
                if (s[pos] == ',') throw new YamlParseException($"Empty entry in flow sequence at line {lineNumber}.");

                seq.Items.Add(ParseFlowNode(s, ref pos, lineNumber));

                SkipSpaces(s, ref pos);
                if (pos >= s.Length) throw new YamlParseException($"Unterminated flow sequence at line {lineNumber}.");
                if (s[pos] == ',') { pos++; continue; }
                if (s[pos] == ']') { pos++; return seq; }
                if (s[pos] == ':')
                    throw new YamlParseException(
                        $"Single-pair mappings inside flow sequences are not supported (line {lineNumber}); use {{key: value}}.");
                throw new YamlParseException(
                    $"Expected ',' or ']' in flow sequence at line {lineNumber}, found '{s.Substring(pos)}'.");
            }
        }

        // A quoted or plain scalar inside a flow collection. Plain scalars end at ',', ']', '}', and
        // (for keys, or any ': ') at a ':' followed by a space or a flow indicator.
        private static YamlScalar ParseFlowScalar(string s, ref int pos, int lineNumber, bool isKey)
        {
            char c = s[pos];
            if (c == '"' || c == '\'')
            {
                int start = pos++;
                var sb = new StringBuilder();
                while (true)
                {
                    if (pos >= s.Length)
                        throw new YamlParseException($"Unterminated quoted scalar at line {lineNumber}.");
                    char d = s[pos];
                    if (c == '"' && d == '\\' && pos + 1 < s.Length)
                    {
                        sb.Append(d).Append(s[pos + 1]);
                        pos += 2;
                        continue;
                    }
                    if (d == c)
                    {
                        if (c == '\'' && pos + 1 < s.Length && s[pos + 1] == '\'')
                        {
                            sb.Append('\'');
                            pos += 2;
                            continue;
                        }
                        pos++;
                        break;
                    }
                    sb.Append(d);
                    pos++;
                }
                return new YamlScalar(c == '"' ? UnescapeDouble(sb.ToString()) : sb.ToString(), true);
            }

            if (c == '{' || c == '[')
                throw new YamlParseException($"Flow collections as mapping keys are not supported (line {lineNumber}).");

            int begin = pos;
            while (pos < s.Length)
            {
                char d = s[pos];
                if (d == ',' || d == ']' || d == '}') break;
                if (d == ':' && (pos + 1 >= s.Length || s[pos + 1] == ' ' || s[pos + 1] == ',' ||
                                 s[pos + 1] == ']' || s[pos + 1] == '}'))
                    break;
                if (d == '{' || d == '[')
                    throw new YamlParseException($"Unexpected '{d}' inside a flow scalar at line {lineNumber}.");
                pos++;
            }
            string raw = s.Substring(begin, pos - begin).Trim();
            RejectUnsupported(raw, lineNumber);
            return new YamlScalar(raw, false);
        }

        // Finds the colon that separates a mapping key from its value, ignoring colons inside
        // quotes and requiring the colon to be followed by EOL or whitespace.
        private static int FindKeyColon(string s)
        {
            bool inSingle = false, inDouble = false;
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                if (c == '\'' && !inDouble) inSingle = !inSingle;
                else if (c == '"' && !inSingle) inDouble = !inDouble;
                else if (c == ':' && !inSingle && !inDouble)
                {
                    if (i + 1 >= s.Length || s[i + 1] == ' ') return i;
                }
            }
            return -1;
        }

        private static string Unquote(string s) => StripQuotes(s, out _);

        // Removes surrounding single/double quotes if present, reporting whether the value was quoted.
        private static string StripQuotes(string s, out bool wasQuoted)
        {
            wasQuoted = false;
            if (s.Length >= 2)
            {
                char first = s[0], last = s[s.Length - 1];
                if (first == '"' && last == '"')
                {
                    wasQuoted = true;
                    return UnescapeDouble(s.Substring(1, s.Length - 2));
                }
                if (first == '\'' && last == '\'')
                {
                    wasQuoted = true;
                    return s.Substring(1, s.Length - 2).Replace("''", "'");
                }
            }
            return s;
        }

        private static string UnescapeDouble(string s)
        {
            var sb = new StringBuilder(s.Length);
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                if (c == '\\' && i + 1 < s.Length)
                {
                    char n = s[++i];
                    switch (n)
                    {
                        case 'n': sb.Append('\n'); break;
                        case 't': sb.Append('\t'); break;
                        case 'r': sb.Append('\r'); break;
                        case '"': sb.Append('"'); break;
                        case '\\': sb.Append('\\'); break;
                        default: sb.Append(n); break;
                    }
                }
                else
                {
                    sb.Append(c);
                }
            }
            return sb.ToString();
        }

        // ---- Scalar typing helpers used by the mappers ----

        /// <summary>Interprets a scalar node as a string (null/empty for the YAML null sentinels).</summary>
        public static string AsString(YamlNode node)
        {
            if (node is YamlScalar s)
            {
                if (!s.WasQuoted && (s.Raw == "null" || s.Raw == "~" || s.Raw.Length == 0)) return null;
                return s.Raw;
            }
            return null;
        }

        /// <summary>Interprets a scalar node as a float using invariant culture.</summary>
        public static float AsFloat(YamlNode node, float fallback = 0f)
        {
            if (node is YamlScalar s &&
                float.TryParse(s.Raw, NumberStyles.Float, CultureInfo.InvariantCulture, out var f))
            {
                return f;
            }
            return fallback;
        }

        /// <summary>Interprets a scalar node as a double using invariant culture, without passing through float.</summary>
        public static double AsDouble(YamlNode node, double fallback = 0.0)
        {
            if (node is YamlScalar s &&
                double.TryParse(s.Raw, NumberStyles.Float, CultureInfo.InvariantCulture, out var d))
            {
                return d;
            }
            return fallback;
        }

        /// <summary>
        /// Whether a node is absent or the YAML null (an omitted field, which takes its schema default). Unquoted
        /// core-schema nulls count: empty, <c>~</c>, <c>null</c>, <c>Null</c>, <c>NULL</c>. A quoted scalar never does.
        /// </summary>
        public static bool IsAbsent(YamlNode node)
        {
            if (node == null) return true;
            if (!(node is YamlScalar s) || s.WasQuoted) return false;
            switch (s.Raw.Trim())
            {
                case "": case "~": case "null": case "Null": case "NULL": return true;
                default: return false;
            }
        }

        /// <summary>
        /// Strictly reads an unquoted numeric scalar, including the YAML core-schema spellings <c>.nan .NaN .NAN</c>
        /// and <c>.inf .Inf .INF</c> with an optional sign. Other spellings (<c>.nAn</c>, <c>NaN</c>, <c>Infinity</c>)
        /// are not numbers. False for a quoted or non-numeric scalar, a mapping or a sequence.
        /// </summary>
        public static bool TryParseNumber(YamlNode node, out double value)
        {
            value = double.NaN;
            if (!(node is YamlScalar s) || s.WasQuoted) return false;
            string r = s.Raw.Trim();
            switch (r)
            {
                case ".nan": case ".NaN": case ".NAN": value = double.NaN; return true;
            }
            string mag = r.Length > 0 && (r[0] == '+' || r[0] == '-') ? r.Substring(1) : r;
            if (mag == ".inf" || mag == ".Inf" || mag == ".INF")
            {
                value = r[0] == '-' ? double.NegativeInfinity : double.PositiveInfinity;
                return true;
            }
            // .NET also reads "NaN", "Infinity" and the culture's symbols, which are strings in YAML.
            foreach (char c in r)
            {
                if (!(char.IsDigit(c) || c == '.' || c == '+' || c == '-' || c == 'e' || c == 'E')) { value = double.NaN; return false; }
            }
            return double.TryParse(r, NumberStyles.Float, CultureInfo.InvariantCulture, out value);
        }

        /// <summary>Interprets a scalar node as an int using invariant culture.</summary>
        public static int AsInt(YamlNode node, int fallback = 0)
        {
            if (node is YamlScalar s &&
                int.TryParse(s.Raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var i))
            {
                return i;
            }
            return fallback;
        }

        /// <summary>
        /// Interprets a scalar node as a bool: the core-schema spellings <c>true True TRUE</c> and
        /// <c>false False FALSE</c>. Anything else returns <paramref name="fallback"/>.
        /// </summary>
        public static bool AsBool(YamlNode node, bool fallback = false)
        {
            if (node is YamlScalar s)
            {
                switch (s.Raw.Trim())
                {
                    case "true": case "True": case "TRUE": return true;
                    case "false": case "False": case "FALSE": return false;
                }
            }
            return fallback;
        }

        /// <summary>Reads a sequence-of-scalars node into a string list (empty if absent).</summary>
        public static List<string> AsStringList(YamlNode node)
        {
            var result = new List<string>();
            if (node is YamlSequence seq)
            {
                foreach (var item in seq.Items)
                {
                    var v = AsString(item);
                    if (v != null) result.Add(v);
                }
            }
            return result;
        }
    }
}
