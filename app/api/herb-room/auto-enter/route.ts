import { NextResponse } from "next/server";
import pool from "../../dbconnection/db";

/**
 * POST /api/herb-room/auto-enter
 * ยืนยันเข้าใช้บริการอัตโนมัติ: รอบ scheduled ของวันนี้ที่เลยเวลาเข้า (planned_in)
 * มาแล้ว 2 นาที โดยที่ admin ยังไม่ดำเนินการ → in_service + actual_in_at=now(TH)
 *
 * ถูกเรียกจาก HerbRoomAlerter (poll ทุก 30 วิ) — ทำงานเมื่อมี admin เปิดเว็บอยู่
 */

function nowTH(): string {
  const d = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function todayTH(): string {
  const n = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  const p = (x: number) => String(x).padStart(2, "0");
  return `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())}`;
}

function nowMinutesTH(): number {
  const n = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  return n.getHours() * 60 + n.getMinutes();
}

const GRACE_MINUTES = 2;

export async function POST() {
  try {
    const today = todayTH();
    const nowMin = nowMinutesTH();

    const [rows]: any = await pool.query(
      `SELECT r.id, r.planned_in
       FROM herb_room_rounds r
       INNER JOIN herb_room_sessions s ON s.id = r.session_id
       WHERE s.service_date = ?
         AND s.status != 'cancelled'
         AND r.status = 'scheduled'
         AND r.planned_out > r.planned_in`, // เฉพาะรอบที่ระบุเวลาสิ้นสุดแล้ว — รอบ "รอเลือกเวลาอบ" (planned_out=planned_in) ต้องให้ admin เลือก 10/15 เอง
      [today]
    );

    const due = (rows || []).filter((r: any) => {
      const [h, m] = String(r.planned_in).split(":").map(Number);
      return (h || 0) * 60 + (m || 0) + GRACE_MINUTES <= nowMin;
    });

    for (const r of due) {
      // กัน race: update เฉพาะถ้ายัง scheduled อยู่
      await pool.query(
        `UPDATE herb_room_rounds SET status='in_service', actual_in_at=?
         WHERE id=? AND status='scheduled'`,
        [nowTH(), r.id]
      );
    }

    return NextResponse.json({ success: true, auto_entered: due.length });
  } catch (error: any) {
    console.error("herb-room auto-enter error:", {
      code: error?.code,
      message: error?.sqlMessage || error?.message,
    });
    return NextResponse.json({ success: false, message: "เกิดข้อผิดพลาด" }, { status: 500 });
  }
}
