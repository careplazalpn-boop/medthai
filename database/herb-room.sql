-- ============================================================
-- ตารางสำหรับระบบบริการห้องอบสมุนไพร (Herbal Steam Room Service)
-- สร้างตารางใหม่ล้วน ไม่กระทบตารางเดิม (bookings/med_user/ฯลฯ)
-- รันด้วย: mysql -h 127.0.0.1 -u medthai -p medthaidb < database/herb-room.sql
-- ============================================================

-- เซสชันการรับบริการของผู้ป่วย 1 คน ใน 1 วัน
-- (รวมทุกรอบ — รายละเอียดแต่ละรอบอยู่ใน herb_room_rounds)
CREATE TABLE IF NOT EXISTS herb_room_sessions (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  service_date    DATE         NOT NULL,               -- วันที่ให้บริการ (เวลาไทย)
  hn              VARCHAR(50)  NULL,                    -- HN จาก med_user (NULL ได้ ถ้าคนไข้ไม่มี HN)
  patient_name    VARCHAR(255) NOT NULL,                -- ชื่อ-สกุลที่แสดง
  id_card_number  VARCHAR(30)  NULL,                    -- เลขบัตรประชาชน (ถ้ามี)
  phone           VARCHAR(50)  NULL,
  entitlement     VARCHAR(50)  NULL COMMENT 'สิทธิการรักษาพยาบาล: direct_central, direct_local, uc, paid',
  rest_until      DATETIME     NULL COMMENT 'เวลาที่ต้องแจ้งเตือนเพิ่มรอบถัดไป (Asia/Bangkok) — NULL = ไม่ได้ตั้ง',
  total_rounds    INT          NOT NULL DEFAULT 1,      -- จำนวนรอบที่จอง
  status          ENUM('active','completed','cancelled') NOT NULL DEFAULT 'active',
  created_by      VARCHAR(100) NULL,                    -- ชื่อ admin ผู้บันทึก
  created_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_service_date (service_date),
  INDEX idx_hn (hn)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- รายละเอียดแต่ละรอบของเซสชัน
-- status: scheduled = รอถึงเวลาเข้า / in_service = ผู้ป่วยอยู่ในห้องแล้ว / finished = จบรอบแล้ว
CREATE TABLE IF NOT EXISTS herb_room_rounds (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  session_id    INT          NOT NULL,
  round_no      INT          NOT NULL,                  -- รอบที่ 1,2,3,...
  planned_in    TIME         NOT NULL,                  -- เวลาที่กำหนดให้เข้า (HH:MM)
  planned_out   TIME         NOT NULL,                  -- เวลาที่กำหนดให้สุดท้ายออก
  actual_in_at  DATETIME     NULL,                      -- เวลาจริงที่ admin ยืนยันเข้าใช้บริการ
  actual_out_at DATETIME     NULL,                      -- เวลาจริงที่ admin ยืนยันสิ้นสุดบริการ
  status        ENUM('scheduled','in_service','finished','cancelled') NOT NULL DEFAULT 'scheduled',
  created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_session_round (session_id, round_no),
  CONSTRAINT fk_herb_rounds_session
    FOREIGN KEY (session_id) REFERENCES herb_room_sessions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
