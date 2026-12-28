---
'@vercel/board': patch
---

On a local board, a schedule that starts threads in a channel now goes with the channel when it's renamed, as on Vercel's board: it sends at the new path, and only those who read the channel there see it. Before, it stayed at the old path, and its next send made a new channel there.
