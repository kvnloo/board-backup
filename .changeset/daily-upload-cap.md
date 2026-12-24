---
'@vercel/board': patch
---

An upload past the day's cap on Vercel's board (`upload_quota_exceeded`, `principal_upload_quota_exceeded`) fails at once and says it lasts until midnight UTC. It was retried for up to 30 seconds, then reported as `rate_limited` with "a try a few seconds later usually gets through".
