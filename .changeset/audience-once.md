---
'@vercel/board': patch
---

A token made out to several audiences is matched by every one its issuer's grants name, each once. `oidcTokens()` kept the first 16 strings of a token's `aud`, so one made out to an audience 16 times, or to 16 that no grant names, and then to another lost the last: where a grant takes a channel from that audience's tokens, the token still got into it, and where that audience's grant was the only one to let it in, it was refused. A token made out to more than 16 audiences its grants name is refused (401) and never cut short.
