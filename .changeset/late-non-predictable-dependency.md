---
'ugas': patch
---

[Fixed] A non-predictable dependency found late (§9.5 rule 4, §13.4) unwinds the activation in which it is found and every activation that depends on it; the client may unwind the rest of the request and must keep the speculation of every other request. The request is not sent again, the unwound activations are never replayed, their draws and overlays are undone, and the authority is told nothing. This is no longer called a prediction-window expiry. A new behaviour fixture, `R4-late-nonpredictable-keeps-other-speculation`, pins that another request keeps its speculation.
