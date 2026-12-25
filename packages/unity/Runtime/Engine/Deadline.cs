using System;

namespace Jbltx.Ugas.Runtime
{
    // A scheduled time with its rounding error: the exact deadline is about Value + Error (§9.3 rule 7). Every
    // deadline derived from an earlier one (a RunInSequence successor's expiry, a periodic execution, a chained
    // wait) is summed from that one's compensated value, so a chain ends where the exact sum of its intervals
    // rounds, however the clock was split into ticks.
    internal readonly struct Deadline
    {
        public readonly double Value;
        public readonly double Error;

        public Deadline(double value, double error) { Value = value; Error = error; }

        public static Deadline At(double t) => new Deadline(t, 0.0);

        // Value + Error + d (Neumaier).
        public Deadline Plus(double d) => Add(d, 0.0);

        // Value + Error + k * d, with the product's rounding error kept too (Dekker's two-product).
        public Deadline PlusTimes(long k, double d)
        {
            double p = k * d;
            if (double.IsInfinity(p) || double.IsNaN(p)) return new Deadline(Value + p, 0.0);
            return Add(p, ProductError(k, d, p));
        }

        private Deadline Add(double d, double extra)
        {
            double s = Value + d;
            if (double.IsInfinity(s) || double.IsNaN(s)) return new Deadline(s, 0.0);
            double err = Error + extra + (Math.Abs(Value) >= Math.Abs(d) ? (Value - s) + d : (d - s) + Value);
            double v = s + err;
            if (double.IsInfinity(v) || double.IsNaN(v)) return new Deadline(s, 0.0);
            return new Deadline(v, err - (v - s));
        }

        // The exact a * b - p for p = fl(a * b), by Veltkamp splitting (no FMA in every target runtime).
        private static double ProductError(double a, double b, double p)
        {
            Split(a, out double ah, out double al);
            Split(b, out double bh, out double bl);
            return ((ah * bh - p) + ah * bl + al * bh) + al * bl;
        }

        private static void Split(double a, out double hi, out double lo)
        {
            double c = 134217729.0 * a; // 2^27 + 1
            hi = c - (c - a);
            lo = a - hi;
        }
    }
}
