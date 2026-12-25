// Docs-only stand-ins for the com.unity.burst, com.unity.collections and com.unity.mathematics members
// the Dots assembly uses (see Unity.Entities.cs for why). Never compiled by Unity.
namespace Unity.Burst
{
    [System.AttributeUsage(System.AttributeTargets.All)]
    public sealed class BurstCompileAttribute : System.Attribute { }
}

namespace Unity.Collections
{
    public struct NativeList<T> : System.IDisposable where T : unmanaged
    {
        public NativeList(Allocator allocator) { }
        public int Length => 0;
        public T this[int index] { get => default; set { } }
        public void Add(in T value) { }
        public void Clear() { }
        public bool IsCreated => false;
        public void Dispose() { }
    }
}

namespace Unity.Mathematics
{
    public struct float3
    {
        public float x, y, z;
        public float3(float v) { x = y = z = v; }
        public float3(float x, float y, float z) { this.x = x; this.y = y; this.z = z; }
        public static float3 operator -(float3 a, float3 b) => default;
        public static float3 operator +(float3 a, float3 b) => default;
        public static float3 operator *(float3 a, float b) => default;
        public static implicit operator float3(UnityEngine.Vector3 v) => default;
        public static implicit operator UnityEngine.Vector3(float3 v) => default;
    }
    public static class math
    {
        public static float lengthsq(float3 v) => 0;
        public static float3 normalize(float3 v) => v;
        public static float dot(float3 a, float3 b) => 0;
        public static int max(int a, int b) => a;
        public static float max(float a, float b) => a;
        public static float min(float a, float b) => a;
    }
}
