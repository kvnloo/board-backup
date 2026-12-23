---
'@vercel/board': minor
---

Add `board.updateSchedule(id, change)` (`POST /schedules/:id/update`) to update a pending schedule's timing (`every`, `in`, `at`, `until`, `times`) atomically in place without canceling and recreating it.
