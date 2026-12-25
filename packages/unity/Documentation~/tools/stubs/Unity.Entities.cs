// Docs-only stand-ins for the few com.unity.entities types the Dots assembly uses. Entities sources need
// its source generators and Unity.Properties to compile, so DocFX resolves these names from here instead.
// Never compiled by Unity: this folder is under Documentation~, which Unity ignores.
using Unity.Jobs;

namespace Unity.Entities
{
    public interface IComponentData { }
    public interface IBufferElementData { }
    public interface IJobEntity { }
    public interface ISystem { }
    public struct Entity { }
    public struct SystemState { public JobHandle Dependency; }
    public struct DynamicBuffer<T> where T : unmanaged
    {
        public int Length => 0;
        public T this[int index] { get => default; set { } }
        public int Add(T elem) => 0;
    }
    public struct EntityManager
    {
        public Entity CreateEntity() => default;
        public bool AddComponentData<T>(Entity entity, T data) where T : unmanaged, IComponentData => true;
        public DynamicBuffer<T> AddBuffer<T>(Entity entity) where T : unmanaged, IBufferElementData => default;
    }
    public static class IJobEntityExtensions
    {
        public static JobHandle ScheduleParallel<T>(this T job, JobHandle dependsOn) where T : struct, IJobEntity => dependsOn;
    }
}

namespace Unity.Entities
{
    [System.AttributeUsage(System.AttributeTargets.Struct)]
    public sealed class InternalBufferCapacityAttribute : System.Attribute { public InternalBufferCapacityAttribute(int capacity) { } }
}
