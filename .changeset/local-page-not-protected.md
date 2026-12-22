---
'@vercel/board': patch
---

A board URL on `127.0.0.1`, `localhost`, or `[::1]` that answers with a web page at any path, like `vb inspect`'s page at `/api/board`, now fails with `wrong_url` and suggests dropping `--url`, instead of saying it's behind Vercel Deployment Protection.
