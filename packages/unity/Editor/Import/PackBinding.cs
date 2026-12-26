using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Scene;
using UnityEditor;
using UnityEditor.AssetImporters;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Editor
{
    /// <summary>
    /// Binds the names a definition leaves unresolved in its own file to the definitions of the other
    /// <c>.ugasentity</c> files of the same folder, during that file's import.
    /// </summary>
    /// <remarks>
    /// <para>Genre packs hold one entity per file. A controller names attribute sets, startup effects and abilities, a
    /// scene names controllers, effects and parent scenes, an effect names the abilities it grants and an ability names
    /// its Cost and Cooldown effects. Each name is bound to the one imported asset of the file that defines it: a
    /// reference to that asset, never a copy.</para>
    /// <para><b>How a reference is made.</b> The import reads the text of the other files to learn which file defines
    /// each name, then writes a reference from two facts that text gives: the file's GUID and the local id of the
    /// object in it (<see cref="LocalId"/>). It never needs the other file's import result, so the order of imports
    /// does not matter and two files may name each other. (A dependency on the other file's import result, with
    /// <see cref="AssetImportContext.DependsOnArtifact(string)"/>, imports a file before and after each file it names
    /// in the same batch, and fails on two files that name each other.)</para>
    /// <para><b>What the import depends on.</b> The text of every other <c>.ugasentity</c> file of the folder
    /// (<see cref="AssetImportContext.DependsOnSourceAsset(string)"/>), and the folder's listing: the names and GUIDs of
    /// its <c>.ugasentity</c> files, as a custom dependency <see cref="PackBindingPostprocessor"/> keeps up to date. So
    /// a file changed, added, removed or moved in the folder imports again the files that bind across it, and nothing
    /// outside the folder does. The import result is a function of those inputs only. A file whose names are all bound
    /// in its own file depends on nothing.</para>
    /// <para><b>Passes.</b> On a first import, a file that binds across its folder is imported up to three times: Unity
    /// imports it again when a file it depends on was imported after it, and the folder is imported once more when its
    /// listing is registered after the batch. Each pass writes the same references. Later, a changed file imports each
    /// file that binds across the folder once (twice for the first change of an editor session, which registers the
    /// listing again), and a file added or removed imports them twice.</para>
    /// <para><b>Rules.</b> A definition of the same file wins. Otherwise a name is bound when exactly one other file of
    /// the folder defines it. A name two or more files define is not bound and is reported as an import error. A name
    /// no file defines stays a name, without an error, for the Bind methods of the definitions.</para>
    /// <para><b>Not bound.</b> A name defined in another folder, and the definitions of a file that also holds an
    /// input mapping (that file's import reads the pack's input files).</para>
    /// </remarks>
    public static class PackBinding
    {
        /// <summary>The extension of a spec entity file, with its dot.</summary>
        internal const string Extension = ".ugasentity";

        /// <summary>Whether <paramref name="path"/> is a spec entity file.</summary>
        internal static bool IsEntityFile(string path) => path != null && path.EndsWith(Extension, StringComparison.Ordinal);

        /// <summary>The folder of an asset path, with forward slashes.</summary>
        internal static string FolderOf(string path) => (Path.GetDirectoryName(path) ?? "").Replace('\\', '/');

        /// <summary>
        /// The local file id Unity gives an object a <see cref="ScriptedImporter"/> adds under
        /// <paramref name="identifier"/> (<see cref="AssetImportContext.AddObjectToAsset(string, Object)"/>), when that
        /// object is a ScriptableObject: XXH64 of <c>Type:MonoBehaviour-&gt;{identifier}0</c>.
        /// </summary>
        /// <remarks>
        /// With the asset's GUID this is the whole of a reference to the object, so a reference can be written before
        /// the asset is imported. Unity cannot change the rule without breaking the references every project holds to
        /// imported sub-assets; a test compares it with the ids Unity gives, and
        /// <see cref="PackBindingPostprocessor"/> reports a mismatch.
        /// </remarks>
        public static long LocalId(string identifier) =>
            unchecked((long)Xxh64(Encoding.UTF8.GetBytes("Type:MonoBehaviour->" + identifier + "0")));

        /// <summary>
        /// The <c>.ugasentity</c> files of the asset folder <paramref name="folder"/> the asset database knows, as
        /// (asset path, GUID) in ordinal order of path.
        /// </summary>
        internal static List<(string path, string guid)> EntityFiles(string folder)
        {
            var result = new List<(string, string)>();
            string disk = FileUtil.GetPhysicalPath(folder);
            if (string.IsNullOrEmpty(disk) || !Directory.Exists(disk)) return result;
            foreach (var file in Directory.GetFiles(disk, "*" + Extension))
            {
                if (!IsEntityFile(file)) continue;
                string path = folder + "/" + Path.GetFileName(file);
                string guid = AssetDatabase.AssetPathToGUID(path);
                if (!string.IsNullOrEmpty(guid)) result.Add((path, guid));
            }
            result.Sort((a, b) => string.CompareOrdinal(a.Item1, b.Item1));
            return result;
        }

        /// <summary>A hash of a folder's listing: the file name and GUID of each of <paramref name="files"/>, in order.</summary>
        internal static Hash128 ListingHash(IReadOnlyList<(string path, string guid)> files)
        {
            var hash = new Hash128();
            hash.Append(files.Count);
            foreach (var (path, guid) in files)
            {
                hash.Append(Path.GetFileName(path));
                hash.Append(guid);
            }
            return hash;
        }

        /// <summary>
        /// Binds the names <paramref name="entities"/> (the definitions built from the file <paramref name="ctx"/>
        /// imports) leave unresolved, and registers the dependencies that redo it. A file that names nothing outside
        /// itself gets no dependency.
        /// </summary>
        internal static void Bind(AssetImportContext ctx, IReadOnlyList<Object> entities)
        {
            var own = new Dictionary<(Type, string), Object>();
            foreach (var e in entities)
                if (NameOf(e) is string name && !own.ContainsKey((e.GetType(), name))) own.Add((e.GetType(), name), e);

            Dictionary<(Type, string), List<Definition>> folder = null;
            var reported = new HashSet<(Type, string)>();

            T Lookup<T>(string name) where T : Object
            {
                if (string.IsNullOrEmpty(name)) return null;
                if (own.TryGetValue((typeof(T), name), out var mine)) return (T)mine;
                folder ??= FolderDefinitions(ctx);
                if (!folder.TryGetValue((typeof(T), name), out var found)) return null;
                if (found.Count == 1) return Reference<T>(found[0]);
                if (reported.Add((typeof(T), name)))
                    ctx.LogImportError(
                        $"UGAS import: '{Path.GetFileName(ctx.assetPath)}' names the {Kind(typeof(T))} '{name}', which " +
                        $"{found.Count} files of its folder define ({string.Join(", ", found.Select(d => Path.GetFileName(d.Path)))}). " +
                        "A name more than one file defines is not bound: keep one definition.");
                return null;
            }

            foreach (var e in entities)
                switch (e)
                {
                    case GameplayControllerConfig controller:
                        controller.BindNames(Lookup<AttributeSetDefinition>, Lookup<GameplayEffectDefinition>, Lookup<GameplayAbilityDefinition>);
                        break;
                    case SceneDefinition scene:
                        scene.BindNames(Lookup<GameplayControllerConfig>, Lookup<GameplayEffectDefinition>, Lookup<SceneDefinition>);
                        break;
                    case GameplayEffectDefinition effect:
                        effect.BindGrantedAbilities(Lookup<GameplayAbilityDefinition>);
                        break;
                    case GameplayAbilityDefinition ability:
                        // An ability's Cost and Cooldown are named too (§8.3); nothing else binds them at import.
                        if (ability.Cost == null || ability.Cooldown == null)
                            ability.BindEffects(
                                ability.Cost == null ? Lookup<GameplayEffectDefinition>(ability.CostRef) : ability.Cost,
                                ability.Cooldown == null ? Lookup<GameplayEffectDefinition>(ability.CooldownRef) : ability.Cooldown);
                        break;
                }
        }

        /// <summary>
        /// Reads again, from their serialized form, the references the loaded definitions of the imported file at
        /// <paramref name="path"/> hold.
        /// </summary>
        /// <remarks>
        /// A file imported before the file it names, in one batch, is given a reference to an object Unity has not
        /// loaded yet. Its import result is right, but a copy of it already in memory keeps that unloaded reference
        /// (it reads as null) until it is read again; this reads it again once the batch is done.
        /// </remarks>
        public static void ReloadReferences(string path)
        {
            foreach (var o in AssetDatabase.LoadAllAssetsAtPath(path))
                if (o is GameplayControllerConfig || o is SceneDefinition || o is RegionDefinition ||
                    o is GameplayEffectDefinition || o is GameplayAbilityDefinition)
                {
                    bool dirty = EditorUtility.IsDirty(o);
                    EditorJsonUtility.FromJsonOverwrite(EditorJsonUtility.ToJson(o), o);
                    if (!dirty) EditorUtility.ClearDirty(o);
                }
        }

        // ---- A folder's listing as an import dependency -------------------------------------------------------

        /// <summary>The custom dependency holding the listing hash of <paramref name="folder"/>.</summary>
        internal static string ListingDependency(string folder) => "ugas-pack/" + folder + ":";

        /// <summary>
        /// The custom dependency of an import that ran while a folder's listing dependency was not up to date. Its value
        /// is new each time, so such an import result is never taken for the result of another state.
        /// </summary>
        internal const string UnsettledDependency = "ugas-pack-unsettled";

        private const string SessionKey = "Jbltx.Ugas.PackListing:";

        // The files imported while their folder's listing dependency was not up to date.
        private static readonly HashSet<string> Unsettled = new HashSet<string>(StringComparer.Ordinal);

        // The listing hash this editor session registered for a folder, or "": a custom dependency cannot be read back.
        private static string Registered(string folder) => SessionState.GetString(SessionKey + folder, "");

        private static void DependOnListing(AssetImportContext ctx, string folder, Hash128 listing)
        {
            ctx.DependsOnCustomDependency(ListingDependency(folder));
            if (Registered(folder) == listing.ToString()) return;
            // The registered listing is not the one this import reads (a file was added or removed, or this session
            // registered none yet), and a custom dependency cannot be registered during an import. Without more, this
            // result would be keyed like the result of the registered listing. So it also depends on a value used
            // once: no other state can take it for its own, and the postprocessor imports the file again.
            ctx.DependsOnCustomDependency(UnsettledDependency);
            Unsettled.Add(ctx.assetPath.Replace('\\', '/'));
        }

        /// <summary>
        /// Registers the current listing of each of <paramref name="folders"/> as its custom dependency. Returns the
        /// files to import again, in order: every file of a folder whose listing changed, and every file imported
        /// before its folder's dependency was up to date.
        /// </summary>
        internal static List<string> Settle(IEnumerable<string> folders)
        {
            var again = new SortedSet<string>(StringComparer.Ordinal);
            foreach (var folder in folders)
            {
                var files = EntityFiles(folder);
                string listing = ListingHash(files).ToString();
                if (Registered(folder) == listing) continue;
                AssetDatabase.RegisterCustomDependency(ListingDependency(folder), Hash128.Parse(listing));
                SessionState.SetString(SessionKey + folder, listing);
                foreach (var (path, _) in files) again.Add(path);
            }
            if (Unsettled.Count > 0)
            {
                foreach (var path in Unsettled)
                    if (File.Exists(FileUtil.GetPhysicalPath(path))) again.Add(path);
                Unsettled.Clear();
                AssetDatabase.RegisterCustomDependency(UnsettledDependency, Hash128.Compute(Guid.NewGuid().ToString("N")));
            }
            return again.ToList();
        }

        // ---- The definitions of a folder ----------------------------------------------------------------------

        private sealed class Definition
        {
            public string Path;
            public string Guid;
            public string Identifier;
        }

        // What one file defines: (definition type, name, import identifier), by the text it was read from.
        private static readonly Dictionary<string, (string text, List<(Type type, string name, string identifier)> defined)> Parsed =
            new Dictionary<string, (string, List<(Type, string, string)>)>(StringComparer.Ordinal);

        // The definitions of the other files of the importing file's folder, with the dependencies that follow them.
        private static Dictionary<(Type, string), List<Definition>> FolderDefinitions(AssetImportContext ctx)
        {
            string self = ctx.assetPath.Replace('\\', '/');
            string folder = FolderOf(self);
            var files = EntityFiles(folder);
            DependOnListing(ctx, folder, ListingHash(files));

            var result = new Dictionary<(Type, string), List<Definition>>();
            foreach (var (path, guid) in files)
            {
                if (path == self) continue;
                ctx.DependsOnSourceAsset(path);
                foreach (var (type, name, identifier) in DefinedBy(path))
                {
                    if (!result.TryGetValue((type, name), out var list)) result.Add((type, name), list = new List<Definition>());
                    list.Add(new Definition { Path = path, Guid = guid, Identifier = identifier });
                }
            }
            return result;
        }

        /// <summary>
        /// The definitions the file at <paramref name="path"/> imports as, each with the identifier it is imported
        /// under. In a file, the first definition of a name wins, as in <see cref="UgasSpecImporter.BuildAll"/>.
        /// </summary>
        private static List<(Type type, string name, string identifier)> DefinedBy(string path)
        {
            string text;
            try { text = File.ReadAllText(FileUtil.GetPhysicalPath(path)); }
            catch (IOException) { return new List<(Type, string, string)>(); }
            if (Parsed.TryGetValue(path, out var known) && known.text == text) return known.defined;

            var defined = new List<(Type, string, string)>();
            // A file with an input mapping is built from the pack's input files too; its definitions are not targets.
            if (!UgasSpecImporter.NeedsInputPack(text))
            {
                var built = UgasSpecImporter.BuildAll(text, Path.GetFileName(path), out _);
                var ids = UgasSpecImporter.ImportIdentifiers(built);
                var seen = new HashSet<(Type, string)>();
                for (int i = 0; i < built.Count; i++)
                    if (NameOf(built[i]) is string name && seen.Add((built[i].GetType(), name)))
                        defined.Add((built[i].GetType(), name, ids[i]));
                foreach (var b in built) UgasSpecImporter.DestroyBuilt(b);
            }
            Parsed[path] = (text, defined);
            return defined;
        }

        // The name other files use for a definition, or null when it is not one a name can be bound to.
        private static string NameOf(Object o)
        {
            string name = o switch
            {
                AttributeSetDefinition set => set.SetName,
                GameplayEffectDefinition effect => effect.EffectName,
                GameplayAbilityDefinition ability => ability.AbilityName,
                GameplayControllerConfig controller => controller.name,
                SceneDefinition scene => scene.SceneName,
                _ => null
            };
            return string.IsNullOrEmpty(name) ? null : name;
        }

        private static string Kind(Type type) =>
            type == typeof(AttributeSetDefinition) ? "attribute set" :
            type == typeof(GameplayEffectDefinition) ? "effect" :
            type == typeof(GameplayAbilityDefinition) ? "ability" :
            type == typeof(GameplayControllerConfig) ? "controller" : "scene";

        // ---- A reference to an object of another imported file ------------------------------------------------

        // A reference to the object the file `definition.Guid` imports under `definition.Identifier`. The object is the
        // loaded one when Unity can load it now, else an unloaded reference that carries the same GUID and local id;
        // both are written the same way into the import result.
        private static T Reference<T>(Definition definition) where T : Object
        {
            var holder = ScriptableObject.CreateInstance<PackReference>();
            try
            {
                string field = PackReference.FieldFor(typeof(T));
                string id = LocalId(definition.Identifier).ToString(CultureInfo.InvariantCulture);
                EditorJsonUtility.FromJsonOverwrite(
                    "{\"MonoBehaviour\":{\"" + field + "\":{\"fileID\":" + id + ",\"guid\":\"" + definition.Guid + "\",\"type\":3}}}",
                    holder);
                return (T)holder.Get(typeof(T));
            }
            finally
            {
                Object.DestroyImmediate(holder);
            }
        }

        // ---- XXH64 (seed 0) -----------------------------------------------------------------------------------

        private const ulong P1 = 11400714785074694791UL, P2 = 14029467366897019727UL, P3 = 1609587929392839161UL,
            P4 = 9650029242287828579UL, P5 = 2870177450012600261UL;

        private static ulong Rotl(ulong x, int r) => (x << r) | (x >> (64 - r));
        private static ulong Round(ulong acc, ulong input) => unchecked(Rotl(acc + input * P2, 31) * P1);
        private static ulong Merge(ulong acc, ulong value) => unchecked((acc ^ Round(0, value)) * P1 + P4);
        private static ulong U64(byte[] d, int p) => BitConverter.IsLittleEndian ? BitConverter.ToUInt64(d, p)
            : d[p] | (ulong)d[p + 1] << 8 | (ulong)d[p + 2] << 16 | (ulong)d[p + 3] << 24 | (ulong)d[p + 4] << 32 |
              (ulong)d[p + 5] << 40 | (ulong)d[p + 6] << 48 | (ulong)d[p + 7] << 56;
        private static ulong U32(byte[] d, int p) => d[p] | (ulong)d[p + 1] << 8 | (ulong)d[p + 2] << 16 | (ulong)d[p + 3] << 24;

        private static ulong Xxh64(byte[] data)
        {
            unchecked
            {
                int n = data.Length, p = 0;
                ulong h;
                if (n >= 32)
                {
                    ulong v1 = P1 + P2, v2 = P2, v3 = 0, v4 = 0UL - P1;
                    for (; p <= n - 32; p += 32)
                    {
                        v1 = Round(v1, U64(data, p));
                        v2 = Round(v2, U64(data, p + 8));
                        v3 = Round(v3, U64(data, p + 16));
                        v4 = Round(v4, U64(data, p + 24));
                    }
                    h = Rotl(v1, 1) + Rotl(v2, 7) + Rotl(v3, 12) + Rotl(v4, 18);
                    h = Merge(h, v1);
                    h = Merge(h, v2);
                    h = Merge(h, v3);
                    h = Merge(h, v4);
                }
                else
                {
                    h = P5;
                }
                h += (ulong)n;
                for (; p + 8 <= n; p += 8) h = Rotl(h ^ Round(0, U64(data, p)), 27) * P1 + P4;
                if (p + 4 <= n)
                {
                    h = Rotl(h ^ (U32(data, p) * P1), 23) * P2 + P3;
                    p += 4;
                }
                for (; p < n; p++) h = Rotl(h ^ (data[p] * P5), 11) * P1;
                h ^= h >> 33;
                h *= P2;
                h ^= h >> 29;
                h *= P3;
                h ^= h >> 32;
                return h;
            }
        }
    }

    /// <summary>
    /// Keeps the listing dependency of each pack folder up to date, and finishes a batch of imports.
    /// </summary>
    /// <remarks>
    /// <para>After a batch that imported, removed or moved a <c>.ugasentity</c> file, the listing of each folder
    /// concerned is registered again (<see cref="PackBinding.Settle"/>). When one changed, the files of that folder are
    /// imported again, inside the same call, and the ones that bind across it see the file that was added, removed or
    /// moved. That second pass changes no listing, so there is no third.</para>
    /// <para>It also reads again the references of the imported definitions already in memory
    /// (<see cref="PackBinding.ReloadReferences"/>).</para>
    /// </remarks>
    public sealed class PackBindingPostprocessor : AssetPostprocessor
    {
        private static bool _checkedLocalId;
        private static int _depth;

        private static void OnPostprocessAllAssets(string[] imported, string[] deleted, string[] moved, string[] movedFrom)
        {
            var folders = new SortedSet<string>(StringComparer.Ordinal);
            foreach (var p in imported.Concat(deleted).Concat(moved).Concat(movedFrom))
                if (PackBinding.IsEntityFile(p)) folders.Add(PackBinding.FolderOf(p));
            if (folders.Count == 0) return;

            foreach (var p in imported)
            {
                if (!PackBinding.IsEntityFile(p)) continue;
                CheckLocalId(p);
                PackBinding.ReloadReferences(p);
            }

            var again = PackBinding.Settle(folders);
            // The second pass settles everything; the depth only guards against a loop.
            if (again.Count == 0 || _depth >= 3) return;
            _depth++;
            AssetDatabase.StartAssetEditing();
            try
            {
                foreach (var path in again) AssetDatabase.ImportAsset(path);
            }
            finally
            {
                AssetDatabase.StopAssetEditing();
                _depth--;
            }
        }

        // Once per session: the id rule the references rely on still holds in this Unity version.
        private static void CheckLocalId(string path)
        {
            if (_checkedLocalId) return;
            var main = AssetDatabase.LoadMainAssetAtPath(path);
            if (main == null || !AssetDatabase.TryGetGUIDAndLocalFileIdentifier(main, out _, out long id)) return;
            _checkedLocalId = true;
            if (id != PackBinding.LocalId(UgasSpecImporter.MainIdentifier))
                Debug.LogError(
                    "UGAS import: this Unity version gives imported objects other local ids than expected, so names are " +
                    "not bound across the files of a pack. Bind them with the Bind methods of the definitions, and report this.");
        }
    }
}
