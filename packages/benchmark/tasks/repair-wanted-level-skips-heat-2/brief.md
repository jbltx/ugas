The data in `ugas/wanted/` drives police attention on an outlaw in an open-world game: misdeeds add stars up to three, stars fade one at a time, lying low or paying off officers takes them away, and two or three stars make the police shoot. Find and fix the cause of the bug below in the data.

Observed: the outlaw racks up three stars and waits. When the third star fades, every star vanishes at once and the shooting stops. The outlaw never goes through two stars or one star on the way down.

Expected: stars fade one at a time. When three stars fade, the outlaw has two stars, which then last their own full time starting at that moment and hurt as two stars always do, and then fade to one star and to none, just as when two stars are earned by misdeeds.
