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

// DATETIME เวลาไทย (Asia/Bangkok) — ใช้กับ rest_until
function nowTH(): string {
  const d = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const ENTITLEMENTS = ["direct_central", "direct_local", "uc", "paid"];

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    // ---- action: ลบข้อมูลการรับบริการ (เฉพาะรายการที่ถูกยกเลิกแล้ว) ----
    // rounds จะถูกลบตาม FK ON DELETE CASCADE
    if (String(body?.action || "") === "delete") {
      const sessionId = Number(body?.session_id);
      if (!Number.isInteger(sessionId) || sessionId <= 0) {
        return NextResponse.json({ success: false, message: "session_id ไม่ถูกต้อง" }, { status: 400 });
      }
      const [sRows]: any = await pool.query(
        `SELECT id, status FROM herb_room_sessions WHERE id = ?`,
        [sessionId]
      );
      if (!sRows.length) {
        return NextResponse.json({ success: false, message: "ไม่พบรายการบริการนี้" }, { status: 404 });
      }
      if (sRows[0].status !== "cancelled") {
        return NextResponse.json({ success: false, message: "ลบได้เฉพาะรายการที่ถูกยกเลิกแล้วเท่านั้น" }, { status: 409 });
      }
      await pool.query(`DELETE FROM herb_room_sessions WHERE id = ?`, [sessionId]);
      return NextResponse.json({ success: true });
    }

    // ---- action: ยกเลิกการให้บริการประจำวัน ----
    // ยกเลิก session + ยกเลิกทุกรอบที่ยังไม่จบรอบ (scheduled/in_service → cancelled)
    // รอบที่ finished แล้วคงไว้เป็นประวัติ
    if (String(body?.action || "") === "cancel") {
      const sessionId = Number(body?.session_id);
      if (!Number.isInteger(sessionId) || sessionId <= 0) {
        return NextResponse.json({ success: false, message: "session_id ไม่ถูกต้อง" }, { status: 400 });
      }
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const [sRows]: any = await conn.query(
          `SELECT id, status, DATE_FORMAT(service_date, '%Y-%m-%d') AS service_date
           FROM herb_room_sessions WHERE id = ? FOR UPDATE`,
          [sessionId]
        );
        if (!sRows.length) {
          await conn.rollback();
          return NextResponse.json({ success: false, message: "ไม่พบรายการบริการนี้" }, { status: 404 });
        }
        // ✅ ยกเลิกได้เฉพาะภายในวันที่ปัจจุบัน — ย้อนหลังไม่ได้
        if (String(sRows[0].service_date) < todayTH()) {
          await conn.rollback();
          return NextResponse.json({ success: false, message: "ไม่สามารถยกเลิกบริการย้อนหลังได้" }, { status: 400 });
        }
        if (sRows[0].status === "cancelled") {
          await conn.rollback();
          return NextResponse.json({ success: false, message: "บริการนี้ถูกยกเลิกแล้ว" }, { status: 409 });
        }
        await conn.query(
          `UPDATE herb_room_sessions SET status='cancelled', rest_until=NULL WHERE id=?`,
          [sessionId]
        );
        await conn.query(
          `UPDATE herb_room_rounds SET status='cancelled'
           WHERE session_id=? AND status IN ('scheduled','in_service')`,
          [sessionId]
        );
        // ถ้าเซสชันเสร็จแล้วแต่ยังยกเลิกได้ (วันนี้) → คงสถานะ cancelled ตามที่ตั้ง
        await conn.commit();
        return NextResponse.json({ success: true });
      } catch (e) {
        await conn.rollback();
        throw e;
      } finally {
        conn.release();
      }
    }

    // ---- action: อัปเดตสิทธิการรักษาพยาบาลของเซสชัน ----
    if (String(body?.action || "") === "update_entitlement") {
      const sessionId = Number(body?.session_id);
      const entitlement = String(body?.entitlement || "").trim();
      if (!Number.isInteger(sessionId) || sessionId <= 0) {
        return NextResponse.json({ success: false, message: "session_id ไม่ถูกต้อง" }, { status: 400 });
      }
      if (!ENTITLEMENTS.includes(entitlement)) {
        return NextResponse.json({ success: false, message: "สิทธิการรักษาพยาบาลไม่ถูกต้อง" }, { status: 400 });
      }
      const [rows]: any = await pool.query(
        `SELECT id, status, DATE_FORMAT(service_date, '%Y-%m-%d') AS service_date
         FROM herb_room_sessions WHERE id = ?`,
        [sessionId]
      );
      if (!rows.length) {
        return NextResponse.json({ success: false, message: "ไม่พบรายการบริการนี้" }, { status: 404 });
      }
      if (rows[0].status === "cancelled") {
        return NextResponse.json({ success: false, message: "ไม่สามารถแก้ไขสิทธิของรายการที่ยกเลิกแล้ว" }, { status: 409 });
      }
      // ✅ ห้ามแก้ไขย้อนหลัง — รับเฉพาะวันนี้หรืออนาคต
      if (String(rows[0].service_date) < todayTH()) {
        return NextResponse.json({ success: false, message: "ไม่สามารถแก้ไขสิทธิย้อนหลังได้" }, { status: 400 });
      }
      await pool.query(
        `UPDATE herb_room_sessions SET entitlement = ? WHERE id = ?`,
        [entitlement, sessionId]
      );
      return NextResponse.json({ success: true });
    }

    // ---- action: ตั้ง/ยกเลิกเวลาพักคอยก่อนเพิ่มรอบถัดไป ----
    // body: { action:'set_rest', session_id, rest_minutes: 5|10 }  → ตั้ง rest_until = now + N นาที
    //       { action:'set_rest', session_id, rest_minutes: 0|null } → ยกเลิกเวลาพัก
    if (String(body?.action || "") === "set_rest") {
      const sessionId = Number(body?.session_id);
      const restMin = body?.rest_minutes === null || body?.rest_minutes === undefined || body?.rest_minutes === ""
        ? 0 : Number(body?.rest_minutes);
      if (!Number.isInteger(sessionId) || sessionId <= 0) {
        return NextResponse.json({ success: false, message: "session_id ไม่ถูกต้อง" }, { status: 400 });
      }
      if (restMin !== 0 && restMin !== 5 && restMin !== 10) {
        return NextResponse.json({ success: false, message: "เวลาพักคอยต้องเป็น 5 หรือ 10 นาที" }, { status: 400 });
      }
      const [rows]: any = await pool.query(
        `SELECT id, status, DATE_FORMAT(service_date, '%Y-%m-%d') AS service_date
         FROM herb_room_sessions WHERE id = ?`,
        [sessionId]
      );
      if (!rows.length) {
        return NextResponse.json({ success: false, message: "ไม่พบรายการบริการนี้" }, { status: 404 });
      }
      if (rows[0].status === "cancelled") {
        return NextResponse.json({ success: false, message: "ไม่สามารถตั้งเวลาพักของรายการที่ยกเลิกแล้ว" }, { status: 409 });
      }
      if (restMin > 0) {
        // ตั้งเวลาพักได้เฉพาะบริการวันนี้/อนาคต ที่กำลังดำเนินการอยู่
        if (rows[0].status !== "active" && rows[0].status !== "completed") {
          return NextResponse.json({ success: false, message: "ไม่สามารถตั้งเวลาพักในสถานะนี้" }, { status: 409 });
        }
        if (String(rows[0].service_date) < todayTH()) {
          return NextResponse.json({ success: false, message: "ไม่สามารถตั้งเวลาพักย้อนหลังได้" }, { status: 400 });
        }
        const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
        now.setMinutes(now.getMinutes() + restMin);
        const p = (n: number) => String(n).padStart(2, "0");
        const restUntil = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`;
        await pool.query(
          `UPDATE herb_room_sessions SET rest_until = ? WHERE id = ?`,
          [restUntil, sessionId]
        );
      } else {
        await pool.query(
          `UPDATE herb_room_sessions SET rest_until = NULL WHERE id = ?`,
          [sessionId]
        );
      }
      return NextResponse.json({ success: true });
    }

    const {
      hn = "",
      patient_name = "",
      id_card_number = "",
      phone = "",
      entitlement = "",
      service_date = "",
      total_rounds,
      rounds,
      created_by = "",
    } = body || {};

    // ---- validation ----
    if (!String(patient_name).trim()) {
      return NextResponse.json({ success: false, message: "กรุณาระบุชื่อผู้รับบริการ" }, { status: 400 });
    }
    // ✅ บันทึกบริการใหม่ = ลงทะเบียนผู้รับบริการก่อน ยังไม่ต้องระบุเวลา/รอบ
    //    รอบจะถูกเพิ่มทีหลังผ่าน add_rounds (เริ่มนับตั้งแต่รอบที่ 1)
    const serviceDate = /^\d{4}-\d{2}-\d{2}$/.test(service_date) ? service_date : todayTH();
    // ✅ ห้ามบันทึกย้อนหลัง — รับเฉพาะวันนี้หรืออนาคต
    if (serviceDate < todayTH()) {
      return NextResponse.json({ success: false, message: "ไม่สามารถบันทึกบริการย้อนหลังได้" }, { status: 400 });
    }
    if (!String(created_by).trim()) {
      return NextResponse.json({ success: false, message: "ไม่พบข้อมูลผู้บันทึก" }, { status: 400 });
    }
    const entitlementVal = ENTITLEMENTS.includes(String(entitlement).trim()) ? String(entitlement).trim() : null;

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      // ✅ กันบันทึกซ้ำ: ผู้ป่วยคนเดิมในวันเดียวกันมีเซสชันได้แค่ 1 อัน
      //    (รอบแรกบันทึกได้รอบเดียว — รอบเพิ่มเติมให้ใช้ action add_rounds แทน)
      //    ระบุผู้ป่วยด้วย hn → id_card → phone → ชื่อ (ตามลำดับที่มีข้อมูล)
      const hnKey = String(hn).trim();
      const idKey = String(id_card_number).trim();
      const phKey = String(phone).trim();
      const nmKey = String(patient_name).trim();
      const keyOf = (r: any) =>
        r.hn ? `hn:${r.hn}`
        : r.id_card_number ? `id:${r.id_card_number}`
        : r.phone ? `ph:${r.phone}`
        : `nm:${r.patient_name}`;
      const patientKey = hnKey ? `hn:${hnKey}` : idKey ? `id:${idKey}` : phKey ? `ph:${phKey}` : `nm:${nmKey}`;

      const [existRows]: any = await conn.query(
        `SELECT hn, id_card_number, phone, patient_name
         FROM herb_room_sessions
         WHERE service_date = ? AND status IN ('active','completed')`,
        [serviceDate]
      );
      if ((existRows || []).some((r: any) => keyOf(r) === patientKey)) {
        await conn.rollback();
        return NextResponse.json(
          { success: false, message: "ผู้รับบริการนี้มีรายการบริการในวันนี้แล้ว — กรุณาเพิ่มรอบในหน้าสถานะประจำวันแทน" },
          { status: 409 }
        );
      }

      const [ins]: any = await conn.query(
        `INSERT INTO herb_room_sessions
           (service_date, hn, patient_name, id_card_number, phone, entitlement, total_rounds, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
        [
          serviceDate,
          String(hn).trim() || null,
          String(patient_name).trim(),
          String(id_card_number).trim() || null,
          String(phone).trim() || null,
          entitlementVal,
          0, // ยังไม่มีรอบ — เพิ่มภายหลังผ่าน add_rounds
          String(created_by).trim(),
        ]
      );
      const sessionId = ins.insertId;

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
