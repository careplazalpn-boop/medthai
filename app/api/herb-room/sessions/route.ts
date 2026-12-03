import { NextRequest, NextResponse } from "next/server";
import pool from "../../dbconnection/db";

/**
 * POST /api/herb-room/sessions
 * body: {
 *   hn?, patient_name, id_card_number?, phone?,
 *   service_date? (YYYY-MM-DD, default = วันนี้เวลาไทย),
 *   total_rounds (1-10),
 *   rounds: [{ planned_in: "HH:MM", planned_out: "HH:MM" }, ...]  // ต้องครบ total_rounds รอบ
 *   created_by  // ชื่อ admin ผู้บันทึก
 * }
 *
 * สร้าง herb_room_sessions + herb_room_rounds ทั้งหมดใน transaction เดียว
 */

function todayTH(): string {
  const nowTH = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  const y = nowTH.getFullYear();
  const m = String(nowTH.getMonth() + 1).padStart(2, "0");
  const d = String(nowTH.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      hn = "",
      patient_name = "",
      id_card_number = "",
      phone = "",
      service_date = "",
      total_rounds,
      rounds,
      created_by = "",
    } = body || {};

    // ---- validation ----
    if (!String(patient_name).trim()) {
      return NextResponse.json({ success: false, message: "กรุณาระบุชื่อผู้รับบริการ" }, { status: 400 });
    }
    const total = Number(total_rounds);
    if (!Number.isInteger(total) || total < 1 || total > 10) {
      return NextResponse.json({ success: false, message: "จำนวนรอบต้องอยู่ระหว่าง 1-10" }, { status: 400 });
    }
    if (!Array.isArray(rounds) || rounds.length !== total) {
      return NextResponse.json({ success: false, message: `กรุณากำหนดเวลาเข้า-ออกให้ครบ ${total} รอบ` }, { status: 400 });
    }
    for (let i = 0; i < rounds.length; i++) {
      const r = rounds[i] || {};
      if (!TIME_RE.test(r.planned_in) || !TIME_RE.test(r.planned_out)) {
        return NextResponse.json({ success: false, message: `รอบที่ ${i + 1}: รูปแบบเวลาไม่ถูกต้อง (HH:MM)` }, { status: 400 });
      }
      if (r.planned_in >= r.planned_out) {
        return NextResponse.json({ success: false, message: `รอบที่ ${i + 1}: เวลาเข้าต้องน้อยกว่าเวลาออก` }, { status: 400 });
      }
    }
    const serviceDate = /^\d{4}-\d{2}-\d{2}$/.test(service_date) ? service_date : todayTH();
    if (!String(created_by).trim()) {
      return NextResponse.json({ success: false, message: "ไม่พบข้อมูลผู้บันทึก" }, { status: 400 });
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [ins]: any = await conn.query(
        `INSERT INTO herb_room_sessions
           (service_date, hn, patient_name, id_card_number, phone, total_rounds, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`,
        [
          serviceDate,
          String(hn).trim() || null,
          String(patient_name).trim(),
          String(id_card_number).trim() || null,
          String(phone).trim() || null,
          total,
          String(created_by).trim(),
        ]
      );
      const sessionId = ins.insertId;

      for (let i = 0; i < rounds.length; i++) {
        await conn.query(
          `INSERT INTO herb_room_rounds (session_id, round_no, planned_in, planned_out, status)
           VALUES (?, ?, ?, ?, 'scheduled')`,
          [sessionId, i + 1, rounds[i].planned_in, rounds[i].planned_out]
        );
      }

      await conn.commit();
      return NextResponse.json({ success: true, session_id: sessionId });
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  } catch (error: any) {
    console.error("herb-room sessions POST error:", {
      code: error?.code,
      message: error?.sqlMessage || error?.message,
    });
    const message = error?.code === "ER_NO_SUCH_TABLE"
      ? "ยังไม่ได้สร้างตารางฐานข้อมูล กรุณารัน database/herb-room.sql ก่อน"
      : "เกิดข้อผิดพลาดในการบันทึกข้อมูล";
    return NextResponse.json({ success: false, message }, { status: 500 });
  }
}
