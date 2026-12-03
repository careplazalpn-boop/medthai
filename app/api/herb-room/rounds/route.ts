import { NextRequest, NextResponse } from "next/server";
import pool from "../../dbconnection/db";

/**
 * POST /api/herb-room/rounds
 * body: { round_id: number, action: "enter" | "finish" }
 *
 * enter  : admin ยืนยันผู้ป่วยเข้ารับบริการ → status='in_service', actual_in_at=now(TH)
 * finish : admin ยืนยันสิ้นสุดบริการรอบนั้น → status='finished', actual_out_at=now(TH)
 *          ถ้าเป็นรอบสุดท้ายของเซสชัน → session.status='completed'
 */

// DATETIME เวลาไทย (Asia/Bangkok) — ไม่พึ่ง server TZ กันเพี้ยน
function nowTH(): string {
  const d = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const roundId = Number(body?.round_id);
    const action = String(body?.action || "");

    if (!Number.isInteger(roundId) || roundId <= 0) {
      return NextResponse.json({ success: false, message: "round_id ไม่ถูกต้อง" }, { status: 400 });
    }
    if (action !== "enter" && action !== "finish") {
      return NextResponse.json({ success: false, message: "action ต้องเป็น enter หรือ finish" }, { status: 400 });
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [roundRows]: any = await conn.query(
        `SELECT id, session_id, status FROM herb_room_rounds WHERE id = ? FOR UPDATE`,
        [roundId]
      );
      if (!roundRows.length) {
        await conn.rollback();
        return NextResponse.json({ success: false, message: "ไม่พบรอบบริการนี้" }, { status: 404 });
      }
      const round = roundRows[0];

      if (action === "enter") {
        if (round.status !== "scheduled") {
          await conn.rollback();
          return NextResponse.json({ success: false, message: "รอบนี้ถูกดำเนินการแล้ว" }, { status: 409 });
        }
        await conn.query(
          `UPDATE herb_room_rounds SET status='in_service', actual_in_at=? WHERE id=?`,
          [nowTH(), roundId]
        );
      } else {
        if (round.status !== "in_service") {
          await conn.rollback();
          return NextResponse.json({ success: false, message: "ต้องยืนยันเข้าใช้บริการก่อนจึงจะสิ้นสุดรอบได้" }, { status: 409 });
        }
        await conn.query(
          `UPDATE herb_room_rounds SET status='finished', actual_out_at=? WHERE id=?`,
          [nowTH(), roundId]
        );

        // ถ้าทุกรอบของเซสชันเสร็จแล้ว → ปิดเซสชัน
        const [leftRows]: any = await conn.query(
          `SELECT COUNT(*) AS c FROM herb_room_rounds
           WHERE session_id = ? AND status != 'finished'`,
          [round.session_id]
        );
        if (Number(leftRows[0]?.c) === 0) {
          await conn.query(
            `UPDATE herb_room_sessions SET status='completed' WHERE id=? AND status='active'`,
            [round.session_id]
          );
        }
      }

      await conn.commit();
      return NextResponse.json({ success: true });
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  } catch (error: any) {
    console.error("herb-room rounds POST error:", {
      code: error?.code,
      message: error?.sqlMessage || error?.message,
    });
    const message = error?.code === "ER_NO_SUCH_TABLE"
      ? "ยังไม่ได้สร้างตารางฐานข้อมูล กรุณารัน database/herb-room.sql ก่อน"
      : "เกิดข้อผิดพลาดในการบันทึก";
    return NextResponse.json({ success: false, message }, { status: 500 });
  }
}
