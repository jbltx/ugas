The data in `ugas/kitchen/` drives a small co-op restaurant game: chefs prepare ingredients, carry plates and sprint, and pans on the stove simmer, can be lifted away from the flame or sent out to the customers, and scorch when left too long. Find and fix the cause of the bug below in the data.

Observed: a chef sends a finished pan out straight from the stove. The order counts and the pan comes back clean, but a few seconds later the clean pan scorches anyway, and from then on nobody can ever use it again.

Expected: a pan sent out comes back clean and stays clean until a chef gets it simmering again. Nothing it was simmering before it went out can scorch it later. Once simmering again, it gets ready and can be sent out again like any pan.
