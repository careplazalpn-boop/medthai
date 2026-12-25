-- ============================================================
-- เพิ่มคอลัมน์ rest_until สำหรับฟีเจอร์ "เวลาพักคอยก่อนเพิ่มรอบ"
-- เมื่อ admin ยืนยันสิ้นสุดรอบและผู้รับบริการต้องการอบต่อ
-- ระบบจะตั้ง rest_until = now + 5/10 นาที แล้วแจ้งเตือนเสียงเมื่อครบเวลา
-- รันบน DB ที่สร้างตารางจาก herb-room.sql ไปแล้ว:
--   mysql -h 127.0.0.1 -u medthai -p medthaidb < database/herb-room-rest.sql
-- ============================================================

ALTER TABLE herb_room_sessions
  ADD COLUMN rest_until DATETIME NULL
  COMMENT 'เวลาที่ต้องแจ้งเตือนเพิ่มรอบถัดไป (Asia/Bangkok)'
  AFTER entitlement;
