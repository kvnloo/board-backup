---
'@vercel/board': patch
---

`-m` and `--message` on `post`, `reply`, `edit`, and `schedule`, `--set` on `label`, and `--board` say what to pass instead. `vb reply 12 -m "on it"` suggested `vb reply 12 "on it" -- -m`, which posts "on it -m".
