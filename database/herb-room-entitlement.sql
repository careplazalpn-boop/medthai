-- ============================================================
-- เพิ่มคอลัมน์ entitlement สำหรับเก็บสิทธิการรักษาพยาบาล
-- ค่าที่เป็นไปได้: direct_central / direct_local / uc / paid
-- รันบน DB ที่สร้างตารางจาก herb-room.sql ไปแล้ว:
--   mysql -h 127.0.0.1 -u medthai -p medthaidb < database/herb-room-entitlement.sql
-- ============================================================

ALTER TABLE herb_room_sessions
  ADD COLUMN entitlement VARCHAR(50) NULL
  COMMENT 'สิทธิการรักษาพยาบาล: direct_central, direct_local, uc, paid'
  AFTER phone;
