-- ============================================================
-- อัปเดตตาราง herb_room สำหรับฟีเจอร์ใหม่ (2026-12)
-- 1. เพิ่ม status 'cancelled' ให้ herb_room_rounds (ยกเลิกรายรอบ)
--    sessions ยกเลิกได้อยู่แล้วใน ENUM เดิม
-- รันบน DB ที่สร้างตารางจาก herb-room.sql ไปแล้ว:
--   mysql -h 127.0.0.1 -u medthai -p medthaidb < database/herb-room-update.sql
-- (ถ้าเพิ่งรัน herb-room.sql เวอร์ชันล่าสุดอยู่แล้ว ไม่ต้องรันไฟล์นี้)
-- ============================================================

ALTER TABLE herb_room_rounds
  MODIFY COLUMN status ENUM('scheduled','in_service','finished','cancelled')
  NOT NULL DEFAULT 'scheduled';
