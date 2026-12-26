using System.Collections.Generic;
using System.IO;
using System.Linq;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Scene;
using NUnit.Framework;
using UnityEditor;
using UnityEditor.Experimental;
using UnityEngine;
using UnityEngine.TestTools;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// A pack written one entity per file and imported through the real importer is bound across its files
    /// (jbltx/ugas #379): each name is a reference to the one imported asset of the file that defines it, and the
    /// binding follows the folder when a file is changed, added or removed.
    /// </summary>
    [TestFixture]
    public class PackBindingTests
    {
        private readonly List<string> _folders = new List<string>();
        private readonly List<GameObject> _spawned = new List<GameObject>();
        private readonly List<string> _errors = new List<string>();
        private string _folder;

        private const string Vitals = "kind: AttributeSet\nname: Vitals\nattributes:\n  - name: Health\n    defaultBaseValue: 100\n  - name: Mana\n    defaultBaseValue: 30\n";
        private const string Shield = "kind: GameplayEffect\nname: GE_Shield\ndurationPolicy: Infinite\nmodifiers:\n  - attribute: Health\n    operation: Add\n    magnitude:\n      type: ScalableFloat\n      value: 5\ngrantedAbilities:\n  - abilityClass: GA_Guard\n";
        private const string SlashCost = "kind: GameplayEffect\nname: GE_SlashCost\ndurationPolicy: Instant\nmodifiers:\n  - attribute: Mana\n    operation: Add\n    magnitude:\n      type: ScalableFloat\n      value: -10\n";
        private const string Slash = "kind: GameplayAbility\nname: GA_Slash\ncost: GE_SlashCost\n";
        private const string Guard = "kind: GameplayAbility\nname: GA_Guard\n";
        private const string Knight = "kind: GameplayController\nname: GC_Knight\nattributeSets: [Vitals]\nstartupEffects: [GE_Shield]\nabilities: [GA_Slash]\n";
        private const string Base = "kind: Scene\nname: Base\nplacements: []\nregions:\n  - name: Sanctuary\n    shape: Sphere\n    origin: [0, 0, 0]\n    radius: 4\n    appliedEffects: [GE_Shield]\n";
        private const string Arena = "kind: Scene\nname: Arena\nextends: [Base]\nplacements:\n  - controller: GC_Knight\n    instanceId: knight_1\n";

        [SetUp]
        public void SetUp()
        {
            Application.logMessageReceived += OnLog;
            try
            {
                _folder = NewFolder();
                Write("attribute_vitals", Vitals);
                Write("effect_shield", Shield);
                Write("effect_slash_cost", SlashCost);
                Write("ability_slash", Slash);
                Write("ability_guard", Guard);
                Write("gc_knight", Knight);
                Write("scene_base", Base);
                Write("scene_arena", Arena);
                AssetDatabase.Refresh();
                PackImportLog.Imported.Clear();
            }
            catch
            {
                TearDown();
                throw;
            }
        }

        [TearDown]
        public void TearDown()
        {
            Application.logMessageReceived -= OnLog;
            foreach (var go in _spawned) if (go != null) Object.DestroyImmediate(go);
            _spawned.Clear();
            // Leave the project's Assets as it was, also after a failure.
            bool ignore = LogAssert.ignoreFailingMessages;
            LogAssert.ignoreFailingMessages = true;
            try
            {
                foreach (var folder in _folders)
                {
                    if (AssetDatabase.IsValidFolder(folder)) AssetDatabase.DeleteAsset(folder);
                    if (Directory.Exists(folder)) Directory.Delete(folder, true);
                    if (File.Exists(folder + ".meta")) File.Delete(folder + ".meta");
                }
                _folders.Clear();
                AssetDatabase.Refresh();
            }
            finally
            {
                LogAssert.ignoreFailingMessages = ignore;
                _errors.Clear();
                PackImportLog.Imported.Clear();
            }
        }

        private void OnLog(string message, string stackTrace, LogType type)
        {
            if (type == LogType.Error || type == LogType.Assert || type == LogType.Exception) _errors.Add(message);
        }

        // ---- helpers ------------------------------------------------------------------------------------------

        private string NewFolder()
        {
            string folder = "Assets/UgasPackBindingTest_" + System.Guid.NewGuid().ToString("N").Substring(0, 8);
            _folders.Add(folder);
            Directory.CreateDirectory(folder);
            return folder;
        }

        private string PathOf(string file) => $"{_folder}/{file}.ugasentity";
        private void Write(string file, string text) => File.WriteAllText(PathOf(file), text);

        private void Remove(string file)
        {
            File.Delete(PathOf(file));
            File.Delete(PathOf(file) + ".meta");
        }

        private T Load<T>(string file) where T : Object
        {
            var asset = AssetDatabase.LoadAssetAtPath<T>(PathOf(file));
            Assert.That(asset, Is.Not.Null, $"{file} did not import as a {typeof(T).Name}");
            return asset;
        }

        private UgasController Start(GameplayControllerConfig config)
        {
            var go = new GameObject("UGAS Pack Binding Test");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.Bootstrap(config);
            return gc;
        }

        private List<string> ImportedInPack() => PackImportLog.Imported.Where(p => p.StartsWith(_folder + "/")).ToList();

        // The bytes of a file's import result.
        private Hash128 Artifact(string file)
        {
            var id = AssetDatabaseExperimental.LookupArtifact(new ArtifactKey(new GUID(AssetDatabase.AssetPathToGUID(PathOf(file)))));
            Assert.That(AssetDatabaseExperimental.GetArtifactPaths(id, out var paths), Is.True, file);
            var hash = new Hash128();
            foreach (var p in paths.OrderBy(p => Path.GetExtension(p), System.StringComparer.Ordinal))
            {
                hash.Append(Path.GetExtension(p));
                hash.Append(File.ReadAllBytes(p));
            }
            return hash;
        }

        private static readonly string[] PackFiles =
        {
            "attribute_vitals", "effect_shield", "effect_slash_cost", "ability_slash", "ability_guard", "gc_knight",
            "scene_base", "scene_arena"
        };

        // Every name of the pack is a reference to the one imported asset of the file that defines it.
        private void AssertBound()
        {
            var vitals = Load<AttributeSetDefinition>("attribute_vitals");
            var shield = Load<GameplayEffectDefinition>("effect_shield");
            var slashCost = Load<GameplayEffectDefinition>("effect_slash_cost");
            var slash = Load<GameplayAbilityDefinition>("ability_slash");
            var guard = Load<GameplayAbilityDefinition>("ability_guard");
            var knight = Load<GameplayControllerConfig>("gc_knight");
            var scene = Load<SceneDefinition>("scene_base");
            var arena = Load<SceneDefinition>("scene_arena");

            Assert.That(knight.AttributeSets.Single(), Is.SameAs(vitals));
            Assert.That(knight.StartupEffects.Single().Effect, Is.SameAs(shield));
            Assert.That(knight.GrantedAbilities[0].Ability, Is.SameAs(slash));
            Assert.That(shield.GrantedAbilities.Single().Ability, Is.SameAs(guard));
            Assert.That(slash.Cost, Is.SameAs(slashCost));
            Assert.That(arena.Placements.Single().Controller, Is.SameAs(knight));
            Assert.That(arena.Parents.Single(), Is.SameAs(scene));
            Assert.That(scene.Regions.Single().Region.AppliedEffects.Single(), Is.SameAs(shield));
        }

        // ---- tests --------------------------------------------------------------------------------------------

        [Test]
        public void ImportedPack_IsBoundAcrossItsFiles_AndAControllerMadeFromItWorks()
        {
            AssertBound();
            Assert.That(_errors, Is.Empty);

            var knight = Load<GameplayControllerConfig>("gc_knight");
            var gc = Start(knight);
            Assert.That(gc.AttributeSets.ContainsKey("Vitals"));
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(105f));
            var granted = gc.GrantedAbilities.Select(a => a.Definition).ToList();
            Assert.That(granted, Does.Contain(Load<GameplayAbilityDefinition>("ability_slash")));
            Assert.That(granted, Does.Contain(Load<GameplayAbilityDefinition>("ability_guard")), "granted by the bound startup effect");
            Assert.That(gc.CanAfford(Load<GameplayAbilityDefinition>("ability_slash").Cost), Is.True);

            var arena = Load<SceneDefinition>("scene_arena");
            Assert.That(arena.Composition(out string error), Is.EqualTo(new[] { Load<SceneDefinition>("scene_base"), arena }), error);

            // The references are ordinary asset references: Unity's own dependency walk (the one a build uses) follows them.
            Assert.That(AssetDatabase.GetDependencies(PathOf("scene_arena"), true), Is.SupersetOf(PackFiles.Select(PathOf)));
        }

        [Test]
        public void ChangedFile_IsBoundAgainAfterTheRefresh()
        {
            AssertBound(); // every definition is now in memory, as in an open project

            Write("attribute_vitals", Vitals.Replace("defaultBaseValue: 100", "defaultBaseValue: 1250"));
            AssetDatabase.Refresh();
            AssertBound();
            Assert.That(Start(Load<GameplayControllerConfig>("gc_knight")).GetCurrentValue("Health"), Is.EqualTo(1255f));

            // Files that name each other, changed in one batch: whatever order they import in, the loaded assets agree.
            foreach (var file in new[] { ("effect_shield", Shield), ("ability_guard", Guard), ("ability_slash", Slash),
                         ("effect_slash_cost", SlashCost), ("gc_knight", Knight), ("scene_base", Base), ("scene_arena", Arena) })
                Write(file.Item1, file.Item2 + "# edited\n");
            AssetDatabase.Refresh();
            AssertBound();
            Assert.That(_errors, Is.Empty);
        }

        [Test]
        public void AddedFile_BindsANameThatWasUnresolved()
        {
            Write("gc_knight", Knight.Replace("abilities: [GA_Slash]", "abilities: [GA_Slash, GA_Parry]"));
            AssetDatabase.Refresh();
            var knight = Load<GameplayControllerConfig>("gc_knight");
            Assert.That(knight.GrantedAbilities[1].Ability == null, "no file defines GA_Parry yet");
            Assert.That(knight.GrantedAbilities[1].AbilityClass, Is.EqualTo("GA_Parry"));

            Write("ability_parry", "kind: GameplayAbility\nname: GA_Parry\n");
            AssetDatabase.Refresh();

            Assert.That(Load<GameplayControllerConfig>("gc_knight").GrantedAbilities[1].Ability,
                Is.SameAs(Load<GameplayAbilityDefinition>("ability_parry")));
            AssertBound();
            Assert.That(_errors, Is.Empty);

            PackImportLog.Imported.Clear();
            AssetDatabase.Refresh();
            Assert.That(ImportedInPack(), Is.Empty, "the folder is settled: nothing imports again");
        }

        [Test]
        public void RemovedFile_LeavesItsNameUnbound_AndNothingThrows()
        {
            AssertBound();
            Remove("effect_slash_cost");
            Remove("scene_base");
            AssetDatabase.Refresh();

            var slash = Load<GameplayAbilityDefinition>("ability_slash");
            Assert.That(slash.Cost == null, "the Cost effect's file is gone");
            Assert.That(slash.CostRef, Is.EqualTo("GE_SlashCost"));
            var arena = Load<SceneDefinition>("scene_arena");
            Assert.That(arena.Parents.Single() == null, "the parent scene's file is gone");
            Assert.That(arena.Extends, Is.EqualTo(new[] { "Base" }));
            Assert.That(arena.Composition(out string error), Is.Null);
            Assert.That(error, Does.Contain("names no available scene"));

            // What is still defined stays bound, and the controller still starts.
            var knight = Load<GameplayControllerConfig>("gc_knight");
            Assert.That(knight.GrantedAbilities[0].Ability, Is.SameAs(slash));
            Assert.That(arena.Placements.Single().Controller, Is.SameAs(knight));
            var gc = Start(knight);
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(105f));
            Assert.That(gc.GrantedAbilities.Select(a => a.Definition), Does.Contain(slash));
            Assert.That(_errors, Is.Empty);

            // The file comes back: the name is bound again.
            Write("effect_slash_cost", SlashCost);
            AssetDatabase.Refresh();
            Assert.That(Load<GameplayAbilityDefinition>("ability_slash").Cost, Is.SameAs(Load<GameplayEffectDefinition>("effect_slash_cost")));
        }

        [Test]
        public void SecondRefresh_WithNoChange_ReimportsNothing()
        {
            var before = PackFiles.Select(Artifact).ToList();
            AssetDatabase.Refresh();
            AssetDatabase.Refresh();
            Assert.That(PackImportLog.Imported, Is.Empty);
            Assert.That(PackFiles.Select(Artifact).ToList(), Is.EqualTo(before));
        }

        [Test]
        public void FileElsewhereInTheProject_DoesNotReimportThePack()
        {
            string other = NewFolder();
            File.WriteAllText(other + "/attribute_other.ugasentity", Vitals.Replace("Vitals", "Other"));
            File.WriteAllText(other + "/gc_other.ugasentity", "kind: GameplayController\nname: GC_Other\nattributeSets: [Other]\nabilities: [GA_Slash]\n");
            File.WriteAllText(other + "/notes.txt", "not a pack file");
            AssetDatabase.Refresh();
            File.WriteAllText(other + "/attribute_other.ugasentity", Vitals.Replace("Vitals", "Other") + "# edited\n");
            AssetDatabase.Refresh();

            Assert.That(ImportedInPack(), Is.Empty);
            var config = AssetDatabase.LoadAssetAtPath<GameplayControllerConfig>(other + "/gc_other.ugasentity");
            Assert.That(config.AttributeSets.Single(), Is.SameAs(AssetDatabase.LoadAssetAtPath<AttributeSetDefinition>(other + "/attribute_other.ugasentity")));
            Assert.That(config.GrantedAbilities.Single().Ability == null, "a name is bound in its own folder only");
            Assert.That(_errors, Is.Empty);
        }

        [Test]
        public void NameTwoFilesDefine_IsReported_AndNotBound()
        {
            LogAssert.ignoreFailingMessages = true; // the import error is asserted below
            try
            {
                Write("ability_slash_again", "kind: GameplayAbility\nname: GA_Slash\n");
                AssetDatabase.Refresh();

                var knight = Load<GameplayControllerConfig>("gc_knight");
                Assert.That(knight.GrantedAbilities[0].Ability == null, "neither definition is picked");
                Assert.That(knight.GrantedAbilities[0].AbilityClass, Is.EqualTo("GA_Slash"));
                Assert.That(_errors, Has.Some.Matches<string>(e =>
                    e.Contains("'gc_knight.ugasentity' names the ability 'GA_Slash'") &&
                    e.Contains("ability_slash.ugasentity, ability_slash_again.ugasentity") &&
                    e.Contains("is not bound")), string.Join("\n", _errors));
                // The rest of the pack is untouched.
                Assert.That(knight.AttributeSets.Single(), Is.SameAs(Load<AttributeSetDefinition>("attribute_vitals")));

                _errors.Clear();
                Remove("ability_slash_again");
                AssetDatabase.Refresh();
                AssertBound();
                Assert.That(_errors, Is.Empty);
            }
            finally
            {
                LogAssert.ignoreFailingMessages = false;
            }
        }

        [Test]
        public void NameNoFileDefines_StaysAName_AndBindsByHand()
        {
            Write("gc_knight", Knight.Replace("startupEffects: [GE_Shield]", "startupEffects: [GE_Shield, GE_Elsewhere]"));
            AssetDatabase.Refresh();

            var knight = Load<GameplayControllerConfig>("gc_knight");
            Assert.That(knight.StartupEffects[0].Effect, Is.SameAs(Load<GameplayEffectDefinition>("effect_shield")));
            Assert.That(knight.StartupEffects[1].Effect == null);
            Assert.That(knight.StartupEffects[1].EffectClass, Is.EqualTo("GE_Elsewhere"));
            Assert.That(_errors, Is.Empty);

            var elsewhere = Load<GameplayEffectDefinition>("effect_slash_cost");
            Assert.That(knight.BindStartupEffects(n => n == "GE_Elsewhere" ? elsewhere : null), Is.Empty);
            Assert.That(knight.StartupEffects[1].Effect, Is.SameAs(elsewhere));
        }

        [Test]
        public void FilesThatNameEachOther_AreBoundBothWays()
        {
            // An effect grants an ability whose Cost is that effect; two scenes extend each other. Neither is an
            // import cycle: a reference is written from the other file's text, not from its import result.
            Write("effect_loop", "kind: GameplayEffect\nname: GE_Loop\ndurationPolicy: Instant\nmodifiers:\n  - attribute: Mana\n    operation: Add\n    magnitude:\n      type: ScalableFloat\n      value: -1\n");
            Write("effect_loop_grant", "kind: GameplayEffect\nname: GE_LoopGrant\ndurationPolicy: Infinite\ngrantedAbilities:\n  - abilityClass: GA_Loop\n");
            Write("ability_loop", "kind: GameplayAbility\nname: GA_Loop\ncost: GE_Loop\ncooldown: GE_LoopGrant\n");
            Write("scene_day", "kind: Scene\nname: Day\nextends: [Night]\nplacements: []\n");
            Write("scene_night", "kind: Scene\nname: Night\nextends: [Day]\nplacements: []\n");
            AssetDatabase.Refresh();

            var ability = Load<GameplayAbilityDefinition>("ability_loop");
            var grant = Load<GameplayEffectDefinition>("effect_loop_grant");
            Assert.That(ability.Cost, Is.SameAs(Load<GameplayEffectDefinition>("effect_loop")));
            Assert.That(ability.Cooldown, Is.SameAs(grant));
            Assert.That(grant.GrantedAbilities.Single().Ability, Is.SameAs(ability));
            var day = Load<SceneDefinition>("scene_day");
            var night = Load<SceneDefinition>("scene_night");
            Assert.That(day.Parents.Single(), Is.SameAs(night));
            Assert.That(night.Parents.Single(), Is.SameAs(day));
            Assert.That(day.Composition(out string error), Is.Null);
            Assert.That(error, Does.Contain("cycle"));
            AssertBound();
            Assert.That(_errors, Is.Empty);

            PackImportLog.Imported.Clear();
            AssetDatabase.Refresh();
            Assert.That(ImportedInPack(), Is.Empty);
        }

        [Test]
        public void EachFileImportedAlone_InAnyOrder_GivesTheSameResult()
        {
            var together = PackFiles.ToDictionary(f => f, Artifact);

            foreach (var file in PackFiles.Reverse())
            {
                AssetDatabase.ImportAsset(PathOf(file), ImportAssetOptions.ForceUpdate);
                Assert.That(Artifact(file), Is.EqualTo(together[file]), file);
            }
            foreach (var file in PackFiles)
            {
                AssetDatabase.ImportAsset(PathOf(file), ImportAssetOptions.ForceUpdate);
                Assert.That(Artifact(file), Is.EqualTo(together[file]), file);
            }
            AssertBound();
            Assert.That(_errors, Is.Empty);
        }

        [Test]
        public void EntityOfAFileWithSeveral_IsBound_AndLocalIdIsTheIdUnityGives()
        {
            Write("effects_phases", SlashCost.Replace("GE_SlashCost", "GE_PhaseOne") + "---\n" +
                                    SlashCost.Replace("GE_SlashCost", "GE_PhaseTwo") + "---\n" +
                                    Guard.Replace("GA_Guard", "GA_PhaseShift") + "cost: GE_PhaseOne\n");
            Write("gc_mage", "kind: GameplayController\nname: GC_Mage\nattributeSets: [Vitals]\nstartupEffects: [GE_PhaseTwo]\nabilities: [GA_PhaseShift]\n");
            AssetDatabase.Refresh();

            var objects = AssetDatabase.LoadAllAssetsAtPath(PathOf("effects_phases"));
            Assert.That(objects.Length, Is.EqualTo(3));
            var main = AssetDatabase.LoadMainAssetAtPath(PathOf("effects_phases"));
            Assert.That(((GameplayEffectDefinition)main).EffectName, Is.EqualTo("GE_PhaseOne"));
            foreach (var o in objects)
            {
                Assert.That(AssetDatabase.TryGetGUIDAndLocalFileIdentifier(o, out _, out long id), Is.True);
                string identifier = o == main ? UgasSpecImporter.MainIdentifier : o.name;
                Assert.That(PackBinding.LocalId(identifier), Is.EqualTo(id), $"local id of '{identifier}'");
            }

            var mage = Load<GameplayControllerConfig>("gc_mage");
            Assert.That(mage.StartupEffects.Single().Effect, Is.SameAs(objects.Single(o => o.name == "GE_PhaseTwo")));
            var shift = (GameplayAbilityDefinition)objects.Single(o => o.name == "GA_PhaseShift");
            Assert.That(mage.GrantedAbilities.Single().Ability, Is.SameAs(shift));
            Assert.That(shift.Cost, Is.SameAs(main), "a Cost effect of the ability's own file is bound too");
            Assert.That(_errors, Is.Empty);
        }

        [Test]
        public void ReloadReferences_KeepsEveryValueOfALoadedDefinition()
        {
            string Modifier(string value) => $"  - attribute: Health\n    operation: Add\n    magnitude:\n      type: ScalableFloat\n      value: {value}\n";
            Write("effect_values", "kind: GameplayEffect\nname: GE_Values\ndurationPolicy: Infinite\ngrantedAbilities:\n  - abilityClass: GA_Guard\nmodifiers:\n" +
                                   Modifier("0.1") + Modifier("0.33333334") + Modifier("-123456.79") + Modifier("1e-7") + Modifier("16777215"));
            AssetDatabase.Refresh();

            var effect = Load<GameplayEffectDefinition>("effect_values");
            var values = effect.Modifiers.Select(m => m.Magnitude.Value).ToList();
            Assert.That(values, Is.EqualTo(new[] { 0.1f, 0.33333334f, -123456.79f, 1e-7f, 16777215f }));
            string json = EditorJsonUtility.ToJson(effect);

            PackBinding.ReloadReferences(PathOf("effect_values"));

            Assert.That(effect.Modifiers.Select(m => m.Magnitude.Value).ToList(), Is.EqualTo(values));
            Assert.That(EditorJsonUtility.ToJson(effect), Is.EqualTo(json));
            Assert.That(effect.GrantedAbilities.Single().Ability, Is.SameAs(Load<GameplayAbilityDefinition>("ability_guard")));
            Assert.That(EditorUtility.IsDirty(effect), Is.False);
        }

        [Test]
        public void MovedFolder_KeepsTheBinding_AndFollowsItsNewFiles()
        {
            AssertBound();
            string moved = _folder + "_Moved";
            _folders.Add(moved);
            Assert.That(AssetDatabase.MoveAsset(_folder, moved), Is.Empty);
            _folder = moved;
            AssetDatabase.Refresh();
            AssertBound();

            Write("gc_knight", Knight.Replace("abilities: [GA_Slash]", "abilities: [GA_Slash, GA_Parry]"));
            AssetDatabase.Refresh();
            Write("ability_parry", "kind: GameplayAbility\nname: GA_Parry\n");
            AssetDatabase.Refresh();
            Assert.That(Load<GameplayControllerConfig>("gc_knight").GrantedAbilities[1].Ability,
                Is.SameAs(Load<GameplayAbilityDefinition>("ability_parry")));
            AssertBound();
            Assert.That(_errors, Is.Empty);
        }
    }

    /// <summary>Records every asset path an import batch imported, for <see cref="PackBindingTests"/>.</summary>
    public sealed class PackImportLog : AssetPostprocessor
    {
        public static readonly List<string> Imported = new List<string>();

        private static void OnPostprocessAllAssets(string[] imported, string[] deleted, string[] moved, string[] movedFrom)
            => Imported.AddRange(imported);
    }
}
