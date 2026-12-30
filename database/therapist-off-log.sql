-- ============================================================
-- therapist_off_log: บันทึกประวัติการปิด/เปิดบริการของหมอนวดแต่ละคน
-- ใช้สำหรับสรุปสถิติ "ปิดบริการกี่ครั้ง กี่วัน" โดยไม่กระทบข้อมูลเดิม
-- (off_date / disabled_slots เดิมยังเป็น CSV เหมือนเดิม — ตารางนี้เป็น log เพิ่มเติมเท่านั้น)
-- รันบน DB:
--   mysql -h 127.0.0.1 -u medthai -p medthaidb < database/therapist-off-log.sql
-- ============================================================

CREATE TABLE IF NOT EXISTS therapist_off_log (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  therapist_name VARCHAR(255)  NOT NULL,                -- therapist.name ตอนที่กดปิด/เปิด
  off_type       ENUM('day','slot') NOT NULL,           -- day = ปิดทั้งวัน / slot = ปิดเฉพาะช่วงเวลา
  off_date       DATE          NOT NULL,                -- วันที่ปิด (YYYY-MM-DD)
  time_slot      VARCHAR(20)   NULL,                    -- ช่วงเวลาที่ปิด (เฉพาะ off_type='slot')
  actor_role     VARCHAR(50)   NULL,                    -- role ของคนที่กด (admin/user)
  action         ENUM('close','open') NOT NULL,         -- close = กดปิด / open = กดเปิดคืน
  is_holiday     TINYINT(1)    NOT NULL DEFAULT 0,      -- 1 = ปิด/เปิดทั้งวันทุกคน (วันหยุด) — ไม่นับในสถิติรายบุคคล
  created_at     TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_therapist (therapist_name),
  INDEX idx_off_date (off_date),
  INDEX idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
