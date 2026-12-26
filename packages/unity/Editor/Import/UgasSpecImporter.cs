using System.Collections.Generic;
using System.IO;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor.Yaml;
using Jbltx.Ugas.Input;
using Jbltx.Ugas.Scene;
using UnityEditor.AssetImporters;
using UnityEngine;

namespace Jbltx.Ugas.Editor
{
    /// <summary>
    /// A <see cref="ScriptedImporter"/> that converts a UGAS spec entity file into the matching
    /// runtime ScriptableObject definition at import time (SPEC packs are an import source only).
    /// </summary>
    /// <remarks>
    /// <para>Bound to the <c>.ugasentity</c> extension. Because a ScriptedImporter claims an extension
    /// project-wide, we use a dedicated extension rather than hijacking all <c>.yaml</c> files: copy
    /// or rename a spec entity (e.g. <c>effect_regeneration.yaml</c>) to <c>*.ugasentity</c>, or use
    /// the <c>Assets ▸ UGAS ▸ Import Spec Pack…</c> menu which does the copy for a whole folder.</para>
    /// <para>A file may hold several entities as <c>---</c>-separated YAML documents (as some genre
    /// pack files do); each becomes a sub-asset of the imported file, and the first is its main object.</para>
    /// <para>The file's entity kind (attribute set / effect / ability / tag registry / controller / input mapping / curve / scene) is
    /// detected from its root <c>kind</c>, else its root keys, so one importer handles every UGAS entity type. YAML parsing and
    /// mapping live entirely in this editor assembly — the runtime never parses YAML.</para>
    /// <para>A name the file does not define itself is bound to the definition of another <c>.ugasentity</c> file of
    /// the same folder (<see cref="PackBinding"/>), so a pack of one entity per file imports bound.</para>
    /// </remarks>
    [ScriptedImporter(version: 23, ext: "ugasentity")]
    public sealed class UgasSpecImporter : ScriptedImporter
    {
        public override void OnImportAsset(AssetImportContext ctx)
        {
            // An input mapping resolves its modifiers and its actions' value types from the pack's other files
            // in the same folder (§11.5, §11.6); depend on every candidate file there so editing one re-imports.
            // Other entities never read the pack, so they neither build it nor depend on their neighbours.
            // Files added, deleted or moved later are handled by InputPackPostprocessor.
            string text = File.ReadAllText(ctx.assetPath);
            InputPackContext pack = null;
            if (NeedsInputPack(text))
            {
                pack = InputPackContext.FromDirectory(Path.GetDirectoryName(ctx.assetPath), ctx.assetPath);
                foreach (var source in pack.SourceFiles) ctx.DependsOnSourceAsset(source.Replace('\\', '/'));
            }
            var entities = BuildAll(text, Path.GetFileName(ctx.assetPath), out var errors, pack);
            foreach (var error in errors) ctx.LogImportError(error);

            if (entities.Count == 0)
            {
                CreatePlaceholder(ctx);
                return;
            }

            // Names this file does not define are bound to the other files of its folder (packs of one entity per file).
            PackBinding.Bind(ctx, entities);

            var ids = ImportIdentifiers(entities);
            for (int i = 0; i < entities.Count; i++) ctx.AddObjectToAsset(ids[i], entities[i]);
            // A scene's regions are definitions it owns (§18.3): sub-assets beside it, so its references persist.
            for (int i = 0; i < entities.Count; i++)
                if (entities[i] is SceneDefinition scene)
                    foreach (var (id, region) in RegionIdentifiers(ids[i], scene))
                        ctx.AddObjectToAsset(id, region);
            ctx.SetMainObject(entities[0]);
        }

        /// <summary>
        /// Whether a spec entity file's <paramref name="text"/> holds an input mapping, the only entity that reads
        /// its pack's neighbouring files. Unparseable text returns false.
        /// </summary>
        public static bool NeedsInputPack(string text)
        {
            try
            {
                return YamlParser.ParseAll(text)
                    .Exists(d => d is YamlMapping m && SpecEntityMapper.Detect(m) == SpecEntityKind.InputMapping);
            }
            catch (YamlParseException) { return false; }
        }

        /// <summary>The identifier the first (main) entity is imported under.</summary>
        /// <remarks>Unchanged from single-document imports: Unity derives local file IDs from it, so
        /// changing it would break existing references to the asset.</remarks>
        public const string MainIdentifier = "main";

        /// <summary>
        /// Stable import identifiers for <paramref name="entities"/>, in order. The first keeps
        /// <see cref="MainIdentifier"/>; the others use their name, suffixed when it repeats or
        /// collides with the main identifier.
        /// </summary>
        public static List<string> ImportIdentifiers(IReadOnlyList<Object> entities)
        {
            var ids = new List<string>(entities.Count);
            var used = new HashSet<string>();
            for (int i = 0; i < entities.Count; i++)
            {
                string baseId = i == 0 ? MainIdentifier : entities[i].name;
                string id = baseId;
                for (int n = 2; !used.Add(id); n++) id = $"{baseId}#{n}";
                ids.Add(id);
            }
            return ids;
        }

        /// <summary>
        /// The import identifier of each region a <paramref name="scene"/> owns, under the scene's own
        /// <paramref name="sceneId"/>: <c>sceneId/region/Name</c>, suffixed when a name repeats.
        /// </summary>
        public static List<(string id, RegionDefinition region)> RegionIdentifiers(string sceneId, SceneDefinition scene)
        {
            var result = new List<(string, RegionDefinition)>();
            var used = new HashSet<string>();
            foreach (var r in scene.Regions)
            {
                if (r?.Region == null) continue;
                string baseId = $"{sceneId}/region/{r.Region.name}";
                string id = baseId;
                for (int n = 2; !used.Add(id); n++) id = $"{baseId}#{n}";
                result.Add((id, r.Region));
            }
            return result;
        }

        /// <summary>
        /// Builds one definition per entity in a spec entity file. A file may hold several entities as
        /// <c>---</c>-separated YAML documents; they come back in file order, the first being the
        /// imported asset's main object. Documents that are not a known entity are reported in
        /// <paramref name="errors"/> and skipped.
        /// </summary>
        public static List<Object> BuildAll(string text, string fileName, out List<string> errors, InputPackContext pack = null)
        {
            errors = new List<string>();
            var entities = new List<Object>();

            List<YamlNode> documents;
            try
            {
                documents = YamlParser.ParseAll(text);
            }
            catch (YamlParseException e)
            {
                errors.Add($"UGAS import failed to parse YAML: {e.Message}");
                return entities;
            }

            var curveDocs = new List<(CurveDefinition curve, int doc)>();
            for (int i = 0; i < documents.Count; i++)
            {
                if (documents[i] is YamlMapping kindDoc && SpecEntityMapper.ValidateKind(kindDoc) is string badKind)
                {
                    errors.Add($"UGAS import: document {i + 1} in '{fileName}': {badKind}");
                    continue;
                }
                if (documents[i] is YamlMapping shortDoc && SpecEntityMapper.ReadShortForms(shortDoc) is string badShort)
                {
                    errors.Add($"UGAS import: document {i + 1} in '{fileName}': {badShort}");
                    continue;
                }
                if (documents[i] is YamlMapping mapping &&
                    SpecEntityMapper.Detect(mapping) == SpecEntityKind.InputMapping &&
                    SpecEntityMapper.ValidateInputMapping(mapping, pack) is var inputErrors && inputErrors.Count > 0)
                {
                    foreach (var e in inputErrors) errors.Add($"UGAS import: document {i + 1} in '{fileName}': {e}");
                    continue;
                }
                if (documents[i] is YamlMapping effectDoc &&
                    SpecEntityMapper.Detect(effectDoc) == SpecEntityKind.GameplayEffect &&
                    SpecEntityMapper.ValidateEffectDocument(effectDoc) is string refused)
                {
                    errors.Add($"UGAS import: document {i + 1} in '{fileName}': {refused}");
                    continue;
                }
                if (documents[i] is YamlMapping sceneDoc &&
                    SpecEntityMapper.Detect(sceneDoc) == SpecEntityKind.Scene &&
                    SpecEntityMapper.ValidateSceneDocument(sceneDoc) is string badScene)
                {
                    errors.Add($"UGAS import: document {i + 1} in '{fileName}': {badScene}");
                    continue;
                }
                SpecEntityMapper.ResetNumberErrors();
                var built = documents[i] is YamlMapping root ? BuildNormalized(root, pack) : null;
                var numberErrors = SpecEntityMapper.TakeNumberErrors();
                if (built == null)
                {
                    errors.Add(documents[i] is YamlMapping named && named.Has("kind")
                        ? $"UGAS import: document {i + 1} in '{fileName}' is a {YamlParser.AsString(named.Get("kind"))}, which this importer does not build."
                        : $"UGAS import: could not determine entity kind of document {i + 1} in '{fileName}'.");
                    continue;
                }
                if (numberErrors.Count > 0)
                {
                    foreach (var e in numberErrors) errors.Add($"UGAS import: document {i + 1} in '{fileName}': {e}.");
                    DestroyBuilt(built);
                    continue;
                }
                if (built is GameplayEffectDefinition effect && SpecEntityMapper.ValidateEffect(effect) is string invalid)
                {
                    errors.Add($"UGAS import: document {i + 1} in '{fileName}': {invalid}");
                    Object.DestroyImmediate(built);
                    continue;
                }
                entities.Add(built);
                if (built is CurveDefinition curve) curveDocs.Add((curve, i + 1));
            }
            // §9.4.2: refusals are judged on the whole file (a repeated Name refuses every curve of that name, valid
            // or not), with the same rules as UgasController.RegisterCurves. A refused curve is reported but kept, so
            // registering the data set still refuses its name rather than accepting a surviving namesake.
            var refusals = CurveDefinition.RefusalReasons(curveDocs.ConvertAll(d => d.curve));
            for (int k = 0; k < curveDocs.Count; k++)
                if (refusals[k] != null)
                    errors.Add($"UGAS import: document {curveDocs[k].doc} in '{fileName}': {refusals[k]}.");
            // §4.6: a controller names attribute sets, startup effects and abilities; the ones defined in this file
            // are bound here, the others stay names for GameplayControllerConfig.BindNames.
            var abilities = new Dictionary<string, GameplayAbilityDefinition>();
            var setDefs = new Dictionary<string, AttributeSetDefinition>();
            var effects = new Dictionary<string, GameplayEffectDefinition>();
            foreach (var e in entities)
            {
                if (e is GameplayAbilityDefinition a && !string.IsNullOrEmpty(a.AbilityName) && !abilities.ContainsKey(a.AbilityName))
                    abilities.Add(a.AbilityName, a);
                if (e is AttributeSetDefinition sd && !string.IsNullOrEmpty(sd.SetName) && !setDefs.ContainsKey(sd.SetName))
                    setDefs.Add(sd.SetName, sd);
                if (e is GameplayEffectDefinition ef && !string.IsNullOrEmpty(ef.EffectName) && !effects.ContainsKey(ef.EffectName))
                    effects.Add(ef.EffectName, ef);
            }
            foreach (var e in entities)
                if (e is GameplayControllerConfig c)
                    c.BindNames(n => setDefs.TryGetValue(n, out var sd) ? sd : null,
                        n => effects.TryGetValue(n, out var ef) ? ef : null,
                        n => abilities.TryGetValue(n, out var a) ? a : null);
            // §18.2, §17.4: a scene names controllers and effects; the ones defined in this file are bound here, the
            // others stay names for SceneDefinition.BindNames.
            var controllers = new Dictionary<string, GameplayControllerConfig>();
            foreach (var e in entities)
                if (e is GameplayControllerConfig c && !controllers.ContainsKey(c.name)) controllers.Add(c.name, c);
            var scenes = new Dictionary<string, SceneDefinition>();
            foreach (var e in entities)
                if (e is SceneDefinition sc && !string.IsNullOrEmpty(sc.SceneName) && !scenes.ContainsKey(sc.SceneName)) scenes.Add(sc.SceneName, sc);
            foreach (var e in entities)
                if (e is SceneDefinition scene)
                    scene.BindNames(n => controllers.TryGetValue(n, out var c) ? c : null,
                        n => effects.TryGetValue(n, out var ef) ? ef : null,
                        n => scenes.TryGetValue(n, out var ps) ? ps : null);
            return entities;
        }

        /// <summary>
        /// Builds the definition for one entity document, or null if its kind is unknown or the document is refused.
        /// The document is first read in its long form (<see cref="SpecEntityMapper.ReadShortForms"/>), in place, as
        /// <see cref="BuildAll"/> does.
        /// </summary>
        public static Object Build(YamlMapping root, InputPackContext pack = null)
        {
            if (root == null || SpecEntityMapper.ValidateKind(root) != null) return null;
            if (SpecEntityMapper.ReadShortForms(root) != null) return null;
            return BuildNormalized(root, pack);
        }

        // Builds a document already read in its long form.
        private static Object BuildNormalized(YamlMapping root, InputPackContext pack) => SpecEntityMapper.Detect(root) switch
        {
            SpecEntityKind.AttributeSet => BuildAttributeSet(root),
            SpecEntityKind.GameplayEffect => BuildEffect(root),
            SpecEntityKind.GameplayAbility => BuildAbility(root),
            SpecEntityKind.GameplayTagRegistry => BuildTagRegistry(root),
            SpecEntityKind.GameplayController => BuildController(root),
            SpecEntityKind.InputMapping => BuildInputMapping(root, pack),
            SpecEntityKind.Curve => BuildCurve(root),
            SpecEntityKind.Scene => BuildScene(root),
            _ => null
        };

        private static Object BuildAttributeSet(YamlMapping root)
        {
            var so = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            SpecEntityMapper.PopulateAttributeSet(so, root);
            so.name = NameOrDefault(so.SetName, "AttributeSet");
            return so;
        }

        private static Object BuildEffect(YamlMapping root)
        {
            var so = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            SpecEntityMapper.PopulateEffect(so, root);
            so.name = NameOrDefault(so.EffectName, "GameplayEffect");
            return so;
        }

        private static Object BuildAbility(YamlMapping root)
        {
            var so = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            SpecEntityMapper.PopulateAbility(so, root);
            so.name = NameOrDefault(so.AbilityName, "GameplayAbility");
            return so;
        }

        private static Object BuildTagRegistry(YamlMapping root)
        {
            var so = ScriptableObject.CreateInstance<GameplayTagRegistry>();
            SpecEntityMapper.PopulateTagRegistry(so, root);
            so.name = "GameplayTagRegistry";
            return so;
        }

        private static Object BuildController(YamlMapping root)
        {
            var so = ScriptableObject.CreateInstance<GameplayControllerConfig>();
            SpecEntityMapper.PopulateController(so, root);
            so.name = NameOrDefault(YamlParser.AsString(root.Get("name")), "GameplayControllerConfig");
            return so;
        }

        private static Object BuildInputMapping(YamlMapping root, InputPackContext pack)
        {
            var so = ScriptableObject.CreateInstance<InputMappingDefinition>();
            SpecEntityMapper.PopulateInputMapping(so, root, pack);
            so.name = NameOrDefault(so.ActionSet, "InputMapping");
            return so;
        }

        private static Object BuildCurve(YamlMapping root)
        {
            var so = ScriptableObject.CreateInstance<CurveDefinition>();
            SpecEntityMapper.PopulateCurve(so, root);
            so.name = NameOrDefault(so.CurveName, "Curve");
            return so;
        }

        private static Object BuildScene(YamlMapping root)
        {
            // Build refuses what BuildAll refuses, so a caller of Build never gets a scene the schema refuses.
            if (SpecEntityMapper.ValidateSceneDocument(root) != null) return null;
            var so = ScriptableObject.CreateInstance<SceneDefinition>();
            SpecEntityMapper.PopulateScene(so, root);
            so.name = NameOrDefault(so.SceneName, "Scene");
            return so;
        }

        /// <summary>Destroys a built definition and, for a scene, the regions it owns.</summary>
        public static void DestroyBuilt(Object built)
        {
            if (built is SceneDefinition scene)
                foreach (var r in scene.Regions)
                    if (r?.Region != null) Object.DestroyImmediate(r.Region);
            Object.DestroyImmediate(built);
        }

        private static void CreatePlaceholder(AssetImportContext ctx)
        {
            // Produce an empty main object so the import "succeeds" with a logged error rather than
            // leaving the asset in a broken state.
            var placeholder = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            placeholder.name = Path.GetFileNameWithoutExtension(ctx.assetPath);
            ctx.AddObjectToAsset("main", placeholder);
            ctx.SetMainObject(placeholder);
        }

        private static string NameOrDefault(string n, string fallback) => string.IsNullOrEmpty(n) ? fallback : n;
    }
}
