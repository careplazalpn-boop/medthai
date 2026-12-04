import { NextRequest, NextResponse } from "next/server";
import pool from "../../dbconnection/db";

/**
 * POST /api/herb-room/rounds
 * body: { round_id: number, action: "enter" | "finish" | "cancel" }
 *   หรือ { action: "add_rounds", session_id: number, rounds: [{planned_in, planned_out}] }
 *   หรือ { round_id, action: "delete" } — ลบรอบที่ยังไม่เริ่ม (scheduled เท่านั้น)
 *
 * enter  : admin ยืนยันผู้ป่วยเข้ารับบริการ → status='in_service', actual_in_at=now(TH)
 * finish : admin ยืนยันสิ้นสุดบริการรอบนั้น → status='finished', actual_out_at=now(TH)
 *          ถ้าเป็นรอบสุดท้ายของเซสชัน → session.status='completed'
 * cancel : ยกเลิกรอบที่ยังไม่จบ (scheduled/in_service → cancelled)
 * add_rounds : เพิ่มรอบให้เซสชันเดิม (round_no ต่อจากเดิม, เฉพาะเซสชัน active)
 */

// DATETIME เวลาไทย (Asia/Bangkok) — ไม่พึ่ง server TZ กันเพี้ยน
function nowTH(): string {
  const d = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function todayTH(): string {
  const nowTH = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  const p = (n: number) => String(n).padStart(2, "0");
  return `${nowTH.getFullYear()}-${p(nowTH.getMonth() + 1)}-${p(nowTH.getDate())}`;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_ROUNDS = 10;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = String(body?.action || "");

    // ================= add_rounds: เพิ่มรอบให้เซสชันเดิม =================
    if (action === "add_rounds") {
      const sessionId = Number(body?.session_id);
      const newRounds = body?.rounds;
      if (!Number.isInteger(sessionId) || sessionId <= 0) {
        return NextResponse.json({ success: false, message: "session_id ไม่ถูกต้อง" }, { status: 400 });
      }
      if (!Array.isArray(newRounds) || newRounds.length < 1 || newRounds.length > MAX_ROUNDS) {
        return NextResponse.json({ success: false, message: "กรุณาระบุรอบที่ต้องการเพิ่ม 1-10 รอบ" }, { status: 400 });
      }
      for (let i = 0; i < newRounds.length; i++) {
        const r = newRounds[i] || {};
        if (!TIME_RE.test(r.planned_in) || !TIME_RE.test(r.planned_out)) {
          return NextResponse.json({ success: false, message: `รอบที่ ${i + 1}: รูปแบบเวลาไม่ถูกต้อง (HH:MM)` }, { status: 400 });
        }
        if (r.planned_in >= r.planned_out) {
          return NextResponse.json({ success: false, message: `รอบที่ ${i + 1}: เวลาเข้าต้องน้อยกว่าเวลาออก` }, { status: 400 });
        }
      }

      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const [sRows]: any = await conn.query(
          `SELECT id, status, service_date FROM herb_room_sessions WHERE id = ? FOR UPDATE`,
          [sessionId]
        );
        if (!sRows.length) {
          await conn.rollback();
          return NextResponse.json({ success: false, message: "ไม่พบรายการบริการนี้" }, { status: 404 });
        }
        const session = sRows[0];
        // ✅ เพิ่มรอบได้ทั้ง active และ completed — รอบก่อนหน้าอาจจบไปแล้ว
        //    (completed ไม่ใช่สถานะปิดตาย เพิ่มรอบเมื่อไหร่ก็ได้ภายในวันนี้)
        if (session.status !== "active" && session.status !== "completed") {
          await conn.rollback();
          return NextResponse.json({ success: false, message: "เพิ่มรอบได้เฉพาะบริการที่กำลังดำเนินการอยู่" }, { status: 409 });
        }
        // ✅ ห้ามเพิ่มรอบให้บริการย้อนหลัง
        if (String(session.service_date).slice(0, 10) < todayTH()) {
          await conn.rollback();
          return NextResponse.json({ success: false, message: "ไม่สามารถเพิ่มรอบให้บริการย้อนหลังได้" }, { status: 400 });
        }
        const [cntRows]: any = await conn.query(
          `SELECT COUNT(*) AS c, MAX(round_no) AS max_no FROM herb_room_rounds WHERE session_id = ?`,
          [sessionId]
        );
        const curCount = Number(cntRows[0]?.c || 0);
        if (curCount + newRounds.length > MAX_ROUNDS) {
          await conn.rollback();
          return NextResponse.json({ success: false, message: `จำนวนรอบรวมต้องไม่เกิน ${MAX_ROUNDS} รอบ` }, { status: 400 });
        }
        let roundNo = Number(cntRows[0]?.max_no || 0) + 1;
        for (const r of newRounds) {
          await conn.query(
            `INSERT INTO herb_room_rounds (session_id, round_no, planned_in, planned_out, status)
             VALUES (?, ?, ?, ?, 'scheduled')`,
            [sessionId, roundNo++, r.planned_in, r.planned_out]
          );
        }
        await conn.query(
          `UPDATE herb_room_sessions SET total_rounds = ?, status='active' WHERE id = ?`,
          [curCount + newRounds.length, sessionId]
        );
        await conn.commit();
        return NextResponse.json({ success: true, added: newRounds.length });
      } catch (e) {
        await conn.rollback();
        throw e;
      } finally {
        conn.release();
      }
    }

    const roundId = Number(body?.round_id);

    if (!Number.isInteger(roundId) || roundId <= 0) {
      return NextResponse.json({ success: false, message: "round_id ไม่ถูกต้อง" }, { status: 400 });
    }
    if (action !== "enter" && action !== "finish" && action !== "cancel" && action !== "delete") {
      return NextResponse.json({ success: false, message: "action ไม่ถูกต้อง" }, { status: 400 });
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      // ดึงรอบพร้อมสถานะเซสชัน (กัน操作บนเซสชันที่ถูกยกเลิกแล้ว)
      const [roundRows]: any = await conn.query(
        `SELECT r.id, r.session_id, r.status, s.status AS session_status,
                DATE_FORMAT(s.service_date, '%Y-%m-%d') AS service_date
         FROM herb_room_rounds r
         INNER JOIN herb_room_sessions s ON s.id = r.session_id
         WHERE r.id = ? FOR UPDATE`,
        [roundId]
      );
      if (!roundRows.length) {
        await conn.rollback();
        return NextResponse.json({ success: false, message: "ไม่พบรอบบริการนี้" }, { status: 404 });
      }
      const round = roundRows[0];

      if (round.session_status === "cancelled") {
        await conn.rollback();
        return NextResponse.json({ success: false, message: "บริการนี้ถูกยกเลิกแล้ว" }, { status: 409 });
      }

      // ✅ ลบรอบ: เฉพาะรอบ scheduled (ยังไม่เข้าใช้บริการ) ของวันนี้ — ลบจริงออกจาก DB
      if (action === "delete") {
        if (String(round.service_date) < todayTH()) {
          await conn.rollback();
          return NextResponse.json({ success: false, message: "ไม่สามารถลบรอบย้อนหลังได้" }, { status: 400 });
        }
        // ลบได้เฉพาะรอบที่จบแล้วหรือยังไม่เริ่ม — in_service ต้องจบ/ยกเลิกก่อน
        if (round.status === "in_service" || round.status === "cancelled") {
          await conn.rollback();
          return NextResponse.json({ success: false, message: "ลบได้เฉพาะรอบที่เสร็จแล้วหรือยังไม่เริ่มให้บริการ" }, { status: 409 });
        }
        await conn.query(`DELETE FROM herb_room_rounds WHERE id=?`, [roundId]);
        const [cntRows]: any = await conn.query(
          `SELECT COUNT(*) AS c FROM herb_room_rounds WHERE session_id=?`,
          [round.session_id]
        );
        const remain = Number(cntRows[0]?.c || 0);
        if (remain === 0) {
          await conn.query(`UPDATE herb_room_sessions SET status='cancelled' WHERE id=?`, [round.session_id]);
        } else {
          await conn.query(`UPDATE herb_room_sessions SET total_rounds=? WHERE id=?`, [remain, round.session_id]);
          // ถ้าเหลือแต่ cancelled → completed; ถ้ายังมี scheduled/in_service → กลับเป็น active
          const [stRows]: any = await conn.query(
            `SELECT COUNT(*) AS open_cnt FROM herb_room_rounds
             WHERE session_id=? AND status IN ('scheduled','in_service')`,
            [round.session_id]
          );
          const openCnt = Number(stRows[0]?.open_cnt || 0);
          if (openCnt === 0) {
            await conn.query(`UPDATE herb_room_sessions SET status='completed' WHERE id=? AND status='cancelled'`, [round.session_id]);
          }
        }
        await conn.commit();
        return NextResponse.json({ success: true });
      }

      if (action === "cancel") {
        // ✅ ยกเลิกได้เฉพาะภายในวันที่ปัจจุบัน — ย้อนหลังไม่ได้
        if (String(round.service_date) < todayTH()) {
          await conn.rollback();
          return NextResponse.json({ success: false, message: "ไม่สามารถยกเลิกรอบย้อนหลังได้" }, { status: 400 });
        }
        // ยกเลิกรอบที่ยังไม่จบ (scheduled/in_service) — รอบ finished เป็นประวัติจริง ยกเลิกไม่ได้
        if (round.status === "finished") {
          await conn.rollback();
          return NextResponse.json({ success: false, message: "ยกเลิกรอบที่เสร็จสิ้นแล้วไม่ได้" }, { status: 409 });
        }
        if (round.status === "cancelled") {
          await conn.rollback();
          return NextResponse.json({ success: false, message: "รอบนี้ถูกยกเลิกแล้ว" }, { status: 409 });
        }
        await conn.query(
          `UPDATE herb_room_rounds SET status='cancelled' WHERE id=?`,
          [roundId]
        );

        // ปรับสถานะเซสชัน: ทุกรอบยกเลิก → cancelled / ไม่มีรอบค้าง → completed
        const [sumRows]: any = await conn.query(
          `SELECT COUNT(*) AS total,
                  SUM(status='cancelled') AS cancelled,
                  SUM(status='finished') AS finished
           FROM herb_room_rounds WHERE session_id = ?`,
          [round.session_id]
        );
        const total = Number(sumRows[0]?.total || 0);
        const cancelled = Number(sumRows[0]?.cancelled || 0);
        const finished = Number(sumRows[0]?.finished || 0);
        let newSessionStatus: string | null = null;
        if (total > 0 && cancelled === total) newSessionStatus = "cancelled";
        else if (total > 0 && finished + cancelled === total) newSessionStatus = "completed";
        if (newSessionStatus) {
          await conn.query(
            `UPDATE herb_room_sessions SET status=? WHERE id=? AND status='active'`,
            [newSessionStatus, round.session_id]
          );
        }
        await conn.commit();
        return NextResponse.json({ success: true });
      }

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
