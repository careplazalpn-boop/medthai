-- แบบประเมินก่อน/หลังบริการ ห้องอบสมุนไพร
-- 1 session มีแบบประเมินได้สูงสุด 4 ครั้ง (seq 1-4)
-- answers เก็บเป็น JSON array 9 ข้อ: "yes" | "no" | ""

CREATE TABLE IF NOT EXISTS herb_room_assessments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  session_id INT NOT NULL,
  seq TINYINT NOT NULL COMMENT 'ลำดับการประเมิน 1-4',
  patient_name VARCHAR(255) DEFAULT NULL,
  service_date DATE DEFAULT NULL,
  chief_complaint TEXT DEFAULT NULL COMMENT 'อาการสำคัญ',
  temperature VARCHAR(20) DEFAULT NULL COMMENT 'อุณหภูมิร่างกาย',
  chronic_disease TEXT DEFAULT NULL COMMENT 'โรคประจำตัว',
  bp_before VARCHAR(20) DEFAULT NULL COMMENT 'ความดันโลหิต ก่อนรับบริการ',
  bp_after VARCHAR(20) DEFAULT NULL COMMENT 'ความดันโลหิต หลังรับบริการ',
  answers TEXT DEFAULT NULL COMMENT 'JSON array 9 คำตอบ yes/no',
  patient_signature LONGTEXT DEFAULT NULL COMMENT 'ลายเซ็นผู้รับบริการ (dataURL PNG)',
  provider_signature LONGTEXT DEFAULT NULL COMMENT 'ลายเซ็นผู้ให้บริการ (dataURL PNG)',
  provider_name VARCHAR(255) DEFAULT NULL COMMENT 'ชื่อแพทย์/ผู้ให้บริการที่เลือก',
  created_by VARCHAR(255) DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_session_seq (session_id, seq),
  KEY idx_session (session_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
