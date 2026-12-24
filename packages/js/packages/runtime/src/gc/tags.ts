// Gameplay Tags (§7): a reference-counted, hierarchical tag container (§7.2, §7.3).

/** `A.B.C` -> `A`, `A.B`, `A.B.C`. */
export function tagAndParents(tag: string): string[] {
  const parts = tag.split('.');
  return parts.map((_, i) => parts.slice(0, i + 1).join('.'));
}

export class TagContainer {
  /** `ExplicitTagCounts`: grants of each tag itself. */
  private readonly explicit = new Map<string, number>();
  /** `AllTagCounts`: grants of each tag or any of its descendants. */
  private readonly all = new Map<string, number>();

  add(tag: string): void {
    this.explicit.set(tag, (this.explicit.get(tag) ?? 0) + 1);
    for (const t of tagAndParents(tag)) this.all.set(t, (this.all.get(t) ?? 0) + 1);
  }

  /** Releases one grant. Releasing a tag that is not held is an error. */
  remove(tag: string): void {
    const n = this.explicit.get(tag);
    if (!n) throw new Error(`tag ${JSON.stringify(tag)} is not held`);
    if (n === 1) this.explicit.delete(tag);
    else this.explicit.set(tag, n - 1);
    for (const t of tagAndParents(tag)) {
      const m = this.all.get(t)! - 1;
      if (m) this.all.set(t, m);
      else this.all.delete(t);
    }
  }

  count(tag: string): number {
    return this.explicit.get(tag) ?? 0;
  }

  allCount(tag: string): number {
    return this.all.get(tag) ?? 0;
  }

  /** §7.3 `MatchesTag`: the tag or one of its descendants is held. Segments match whole. */
  matches(tag: string): boolean {
    return this.allCount(tag) > 0;
  }

  /** @internal Releases every grant (a checkpoint restore rebuilds them). */
  clear(): void {
    this.explicit.clear();
    this.all.clear();
  }

  /** A copy of the explicit counts. */
  explicitCounts(): Map<string, number> {
    return new Map(this.explicit);
  }
}
