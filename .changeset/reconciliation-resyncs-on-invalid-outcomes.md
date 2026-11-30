---
'ugas': patch
---

[Fixed] Spec §13.5 — the reconciliation pseudo-code silently returned on an invalid outcome set, contradicting §13.8.4 ("malformed/partial outcome sets MUST trigger resynchronization"). It now separates the two cases §13.8.6 defines: an update from a foreign epoch or owner, or with a revision that is not newer, is ignored; an update whose outcome set is malformed, partial or accepts a child of a rejected parent, or whose watermark is invalid, discards speculation, keeps the last confirmed baseline and awaits resynchronization without installing anything from that update. The meaning of §13.8 is unchanged. The dirty-bit example in §13.3 also drops the engine-flavoured `bIsDirty` name for `IsDirty`.
