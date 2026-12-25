import { NextRequest, NextResponse } from "next/server";
import pool from "../../dbconnection/db";

/**
 * GET /api/herb-room/dashboard?date=YYYY-MM-DD
 *   (ไม่ส่ง date = วันนี้ตามเวลาไทย)
 *
 * คืนรายการเซสชันบริการห้องอบสมุนไพรของวันที่นั้น พร้อมรอบย่อยทั้งหมด
 * และ flag แจ้งเตือนที่คำนวณจากเวลาไทยปัจจุบัน:
 *   - alert='due_in'   : ถึงเวลาเข้าแล้ว (ทุกรอบที่ยังไม่เสร็จ)
 *   - alert='due_out'  : เลยเวลาออกแล้ว (ทั้ง in_service และ scheduled ที่ไม่ได้ยืนยันเข้า)
 *   (frontend จะกรองอีกชั้นให้แจ้งเตือนเฉพาะ admin ที่เป็นผู้บันทึกเซสชันนั้น)
 */

// เวลาไทยปัจจุบันเป็น "YYYY-MM-DD" และ "HH:MM" (Asia/Bangkok) — ไม่ผ่าน toISOString กัน timezone bug
function todayTH(): string {
  const nowTH = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  const y = nowTH.getFullYear();
  const m = String(nowTH.getMonth() + 1).padStart(2, "0");
  const d = String(nowTH.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function nowMinutesTH(): number {
  const nowTH = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  return nowTH.getHours() * 60 + nowTH.getMinutes();
}

// "YYYY-MM-DD HH:MM" เวลาไทย — ใช้เทียบ rest_until
function nowTHHM(): string {
  const n = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  const p = (x: number) => String(x).padStart(2, "0");
  return `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())} ${p(n.getHours())}:${p(n.getMinutes())}`;
}

function timeToMinutes(t: string): number {
  const [h, m] = String(t).split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export async function GET(req: NextRequest) {
  const dateParam = req.nextUrl.searchParams.get("date")?.trim() || "";
  const serviceDate = /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : todayTH();
  const nowMin = nowMinutesTH();

  try {
    const [sessionRows, roundRows]: any = await Promise.all([
      pool.query(
        `SELECT id, DATE_FORMAT(service_date, '%Y-%m-%d') AS service_date, hn, patient_name, id_card_number, phone,
                entitlement, DATE_FORMAT(rest_until, '%Y-%m-%d %H:%i') AS rest_until,
                total_rounds, status, created_by, created_at
         FROM herb_room_sessions s
         WHERE service_date = ?
         ORDER BY created_at DESC`,
        [serviceDate]
      ),
      pool.query(
        `SELECT r.id, r.session_id, r.round_no, r.planned_in, r.planned_out,
                DATE_FORMAT(r.actual_in_at, '%H:%i') AS actual_in,
                DATE_FORMAT(r.actual_out_at, '%H:%i') AS actual_out,
                r.status
         FROM herb_room_rounds r
         INNER JOIN herb_room_sessions s ON s.id = r.session_id
         WHERE s.service_date = ?
         ORDER BY r.session_id ASC, r.round_no ASC`,
        [serviceDate]
      ),
    ]);

    const roundsBySession = new Map<number, any[]>();
    for (const r of roundRows[0] || []) {
      const list = roundsBySession.get(r.session_id) || [];
      const inMin = timeToMinutes(r.planned_in);
      const outMin = timeToMinutes(r.planned_out);

      // แจ้งเตือนเฉพาะตอนครบเวลา (due_out) — ไม่แจ้งเตือนเวลาเข้าแล้ว
      let alert: string | null = null;
      if (r.status !== "finished" && r.status !== "cancelled" && nowMin >= outMin) {
        alert = "due_out";
      }

      list.push({
        id: r.id,
        round_no: r.round_no,
        planned_in: String(r.planned_in).slice(0, 5),
        planned_out: String(r.planned_out).slice(0, 5),
        actual_in: r.actual_in || null,
        actual_out: r.actual_out || null,
        status: r.status,
        alert,
      });
      roundsBySession.set(r.session_id, list);
    }

    // นับแบบประเมินแยก query — ถ้ายังไม่ได้รัน herb-room-assessment.sql จะนับเป็น 0 แทนที่จะทำทั้งหน้า error
    const assessCountBySession = new Map<number, number>();
    try {
      const [aRows]: any = await pool.query(
        `SELECT session_id, COUNT(*) AS c FROM herb_room_assessments
         WHERE session_id IN (${sessionRows[0]?.length ? sessionRows[0].map(() => "?").join(",") : "NULL"})
         GROUP BY session_id`,
        (sessionRows[0] || []).map((s: any) => s.id)
      );
      for (const r of aRows || []) assessCountBySession.set(Number(r.session_id), Number(r.c));
    } catch (e: any) {
      if (e?.code !== "ER_NO_SUCH_TABLE") throw e;
    }

    const nowHM = nowTHHM();
    const sessions = (sessionRows[0] || []).map((s: any) => ({
      id: s.id,
      service_date: s.service_date,
      hn: s.hn || "",
      patient_name: s.patient_name,
      id_card_number: s.id_card_number || "",
      phone: s.phone || "",
      entitlement: s.entitlement || "",
      rest_until: s.rest_until || null,
      // ครบเวลาพักแล้ว = rest_until <= now (เฉพาะ session ที่ยังไม่จบ/ยกเลิก)
      rest_due: !!s.rest_until && String(s.rest_until) <= nowHM
        && (s.status === "active" || s.status === "completed"),
      total_rounds: s.total_rounds,
      status: s.status,
      created_by: s.created_by || "",
      created_at: s.created_at,
      assessment_count: assessCountBySession.get(Number(s.id)) || 0,
      rounds: roundsBySession.get(s.id) || [],
    }));

    // ✅ summary cards: วันนี้ / เดือนนี้ / ทั้งหมด
    const monthStart = serviceDate.slice(0, 8) + "01";
    const [sumRows]: any = await pool.query(
      `SELECT
        (SELECT COUNT(*) FROM herb_room_sessions WHERE service_date = ?) AS today_sessions,
        (SELECT COUNT(*) FROM herb_room_rounds r JOIN herb_room_sessions s ON s.id=r.session_id WHERE s.service_date = ?) AS today_rounds,
        (SELECT COUNT(*) FROM herb_room_sessions WHERE service_date >= ? AND service_date <= ?) AS month_sessions,
        (SELECT COUNT(*) FROM herb_room_rounds r JOIN herb_room_sessions s ON s.id=r.session_id WHERE s.service_date >= ? AND s.service_date <= ?) AS month_rounds,
        (SELECT COUNT(*) FROM herb_room_sessions) AS all_sessions,
        (SELECT COUNT(*) FROM herb_room_rounds) AS all_rounds`,
      [serviceDate, serviceDate, monthStart, serviceDate, monthStart, serviceDate]
    );
    const sm = sumRows[0] || {};
    const summary = {
      today: { sessions: Number(sm.today_sessions || 0), rounds: Number(sm.today_rounds || 0) },
      month: { sessions: Number(sm.month_sessions || 0), rounds: Number(sm.month_rounds || 0) },
      all: { sessions: Number(sm.all_sessions || 0), rounds: Number(sm.all_rounds || 0) },
    };

    return NextResponse.json({
      success: true,
      service_date: serviceDate,
      server_now_minutes: nowMin,
      sessions,
      summary,
    });
  } catch (error: any) {
    console.error("herb-room dashboard error:", {
      code: error?.code,
      message: error?.sqlMessage || error?.message,
    });
    // ER_NO_SUCH_TABLE (1146) = ยังไม่ได้รัน database/herb-room.sql บน server
    const message = error?.code === "ER_NO_SUCH_TABLE"
      ? "ยังไม่ได้สร้างตารางฐานข้อมูล กรุณารัน database/herb-room.sql ก่อน"
      : "เกิดข้อผิดพลาดในการเชื่อมต่อฐานข้อมูล";
    return NextResponse.json({ success: false, message }, { status: 500 });
  }
}
