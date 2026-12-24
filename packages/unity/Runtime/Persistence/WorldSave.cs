using System.Collections.Generic;
using UnityEngine;

namespace Jbltx.Ugas.Persistence
{
    /// <summary>
    /// The state of every GC of a world and what they share (SPEC §14.6): the world's clock, and every instance in
    /// creation order with its anchor and its snapshot. A world save holds no stream of its own: every stream is in the
    /// snapshot of the GC that holds it (§14.3.6).
    /// </summary>
    /// <remarks>
    /// Written by <see cref="Jbltx.Ugas.Scene.LoadedScene.CaptureWorld"/> and loaded by
    /// <see cref="Jbltx.Ugas.Scene.SceneLoader.LoadWorld"/>. Like <see cref="GCSnapshot"/>, it holds live definition
    /// references; a document format maps names at its boundary.
    /// </remarks>
    public sealed class WorldSave
    {
        /// <summary>The world save format this runtime reads and writes (§14.6 <c>Version</c>).</summary>
        public const int CurrentVersion = 1;

        /// <summary>Version of the save format. A load refuses any other (<c>unsupported-version</c>, §14.4.1).</summary>
        public int Version = CurrentVersion;

        /// <summary>Title-defined name of the data the world was captured against. The runtime does not read it.</summary>
        public string ContentVersion;

        /// <summary>Title-defined clock reading at capture (§14.5), written on every snapshot too; null for none.</summary>
        public double? CaptureTimestamp;

        /// <summary><c>Name</c> of the scene the world was loaded from (§18.3).</summary>
        public string Scene;

        /// <summary>The world's tick-time clock at capture (§9.2). Never negative.</summary>
        public double Time;

        /// <summary>Every GC of the world, in creation order (§17.2).</summary>
        public readonly List<SavedInstance> Instances = new List<SavedInstance>();
    }

    /// <summary>One GC of a <see cref="WorldSave"/> (SPEC §14.6 <c>SavedInstance</c>).</summary>
    public sealed class SavedInstance
    {
        /// <summary>The placement's <c>InstanceId</c> (§18.2), or the identity the title gave a spawned instance.</summary>
        public string InstanceId;

        /// <summary>
        /// <c>Name</c> of the controller configuration; null for a placement of the scene. An entry with one is created
        /// from it and its <see cref="Team"/>, also when the scene has a placement of its <see cref="InstanceId"/> (rule 2).
        /// </summary>
        public string Controller;

        /// <summary>The team of an instance that is no placement (§17.2); null for none. Ignored without <see cref="Controller"/>.</summary>
        public string Team;

        /// <summary>The anchor's position (§17.1), or null: the loaded instance has no anchor (rule 9).</summary>
        public Vector3? Position;

        /// <summary>The anchor's orientation; null is identity. Only with <see cref="Position"/> (§14.4.1).</summary>
        public Quaternion? Rotation;

        /// <summary>The instance's state. Its <see cref="GCSnapshot.OwnerActorId"/> equals <see cref="InstanceId"/>.</summary>
        public GCSnapshot Snapshot;
    }
}
