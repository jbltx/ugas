using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Jbltx.Ugas.Editor.Yaml;
using UnityEditor;

namespace Jbltx.Ugas.Editor
{
    /// <summary>
    /// Reimports the input mappings of a folder when one of its other pack files is added, deleted or moved.
    /// </summary>
    /// <remarks>
    /// <para><see cref="UgasSpecImporter"/> registers every existing candidate file of the folder as a source
    /// dependency, which covers edits. A file that did not exist at import time cannot be a dependency, so
    /// additions (and removals, moves) are caught here instead and the mappings reimported explicitly.</para>
    /// <para>Only changes to files that are not themselves input mappings trigger a reimport, so the
    /// reimported mappings do not trigger each other again.</para>
    /// </remarks>
    public sealed class InputPackPostprocessor : AssetPostprocessor
    {
        private static void OnPostprocessAllAssets(string[] imported, string[] deleted, string[] moved, string[] movedFrom)
        {
            var targets = MappingsToReimport(imported, deleted, moved, movedFrom,
                dir => Directory.Exists(dir) ? Directory.GetFiles(dir).Select(f => f.Replace('\\', '/')) : Enumerable.Empty<string>(),
                IsInputMappingFile);
            if (targets.Count == 0) return;
            AssetDatabase.StartAssetEditing();
            try { foreach (var t in targets) AssetDatabase.ImportAsset(t, ImportAssetOptions.ForceUpdate); }
            finally { AssetDatabase.StopAssetEditing(); }
        }

        /// <summary>
        /// The input mapping files (<c>*.ugasentity</c>) to reimport after an asset change. A changed pack file
        /// (<c>*.yaml</c>/<c>*.ugasentity</c>) that is not an input mapping marks its folder; for moves both the old
        /// and new folders. Mappings imported in the same batch are left out: they already saw the new state.
        /// </summary>
        public static List<string> MappingsToReimport(
            IEnumerable<string> imported, IEnumerable<string> deleted, IEnumerable<string> moved, IEnumerable<string> movedFrom,
            Func<string, IEnumerable<string>> listFolder, Func<string, bool> isInputMapping)
        {
            var importedSet = new HashSet<string>(imported ?? Enumerable.Empty<string>(), StringComparer.Ordinal);
            var folders = new SortedSet<string>(StringComparer.Ordinal);
            void Mark(string p) => folders.Add(Folder(p));

            // Imported or moved-in files still exist: skip input mappings to avoid reimport loops.
            foreach (var p in importedSet.Concat(moved ?? Enumerable.Empty<string>()))
                if (InputPackContext.IsCandidateFile(p) && !isInputMapping(p)) Mark(p);
            // Gone from their folder: content is unknown, so always mark.
            foreach (var p in (deleted ?? Enumerable.Empty<string>()).Concat(movedFrom ?? Enumerable.Empty<string>()))
                if (InputPackContext.IsCandidateFile(p)) Mark(p);

            var result = new List<string>();
            foreach (var folder in folders)
                foreach (var f in listFolder(folder).OrderBy(f => f, StringComparer.Ordinal))
                    if (f.EndsWith(".ugasentity", StringComparison.Ordinal) && !importedSet.Contains(f) && isInputMapping(f))
                        result.Add(f);
            return result;
        }

        private static string Folder(string path) => (Path.GetDirectoryName(path) ?? "").Replace('\\', '/');

        /// <summary>Whether the file at <paramref name="path"/> holds an input mapping entity.</summary>
        public static bool IsInputMappingFile(string path)
        {
            if (!File.Exists(path)) return false;
            try
            {
                return UgasSpecImporter.NeedsInputPack(File.ReadAllText(path));
            }
            catch (IOException) { return false; }
        }
    }
}
