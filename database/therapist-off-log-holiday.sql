-- ============================================================
-- เพิ่มคอลัมน์ is_holiday ใน therapist_off_log
-- ใช้แยก "ปิดทั้งวันทุกคน (วันหยุด)" ออกจากการปิดรายบุคคล
-- เพื่อไม่ให้นับวันหยุดรวมในสถิติการปิดบริการรายหมอ
-- รันบน DB ที่มีตารางอยู่แล้ว:
--   mysql -h 127.0.0.1 -u medthai -p medthaidb < database/therapist-off-log-holiday.sql
-- ============================================================

ALTER TABLE therapist_off_log
  ADD COLUMN is_holiday TINYINT(1) NOT NULL DEFAULT 0 AFTER action;
