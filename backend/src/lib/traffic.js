// Daily traffic counters stored in `analytics_daily` (one row per day,
// entity and action). Days are UTC dates (YYYY-MM-DD).

function today(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

function bumpDaily(db, entityType, entityId, action, now = new Date()) {
  db.run(
    `INSERT INTO analytics_daily (day, entity_type, entity_id, action, count) VALUES (?, ?, ?, ?, 1)
     ON CONFLICT(day, entity_type, entity_id, action) DO UPDATE SET count = count + 1`,
    [today(now), entityType, String(entityId), action],
  );
}

module.exports = { bumpDaily, today };
