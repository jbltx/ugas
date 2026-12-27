The hero needs a way to defend. Please add a block, `GA_Block`, that lasts as long as the player holds the button. When the player lets go, the game cancels `GA_Block`, and the block must end right then.

- While blocking, the hero has the `State.Blocking` tag and takes half damage from enemy attacks (grunt stabs and brute smashes) and from burning. A grunt stab does 2 instead of 4, for example.
- Blocking drains 10 stamina per second, and stamina doesn't come back while blocking. When stamina runs out, the game cancels `GA_Block` too, the same way as when the player lets go.
- The hero can't attack (sword swings or firebolt) or dash while blocking.
- If the hero is blocking when a brute's smash lands, the smash still does half damage, but it staggers the hero: they get `State.Staggered` for 0.5 seconds and can't attack or dash until it passes. Grunt stabs don't stagger, and a smash that isn't blocked doesn't either.

Everything else stays as it is.
