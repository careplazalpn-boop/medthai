import { NextRequest, NextResponse } from "next/server";
import pool from "../../dbconnection/db";

/**
 * POST /api/herb-room/rounds
 * body: { round_id: number, action: "enter" | "finish" | "cancel" }
 *   หรือ { action: "add_rounds", session_id: number, rounds: [{planned_in, planned_out}] }
 *   หรือ { round_id, action: "delete" } — ลบรอบ scheduled/finished (เฉพาะวันนี้) หรือ cancelled (ทุกวันที่)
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
    // body: { action:'add_rounds', session_id, duration: 10|15, count?: 1-10, auto_enter?: bool }
    //   หรือ { action:'add_rounds', session_id, pending:true, start_in_minutes:N }
    //     → สร้างรอบ "รอเลือกเวลาอบ" ล่วงหน้า (planned_in = now+N นาที, planned_out = planned_in)
    //       ใช้ตอนตั้งเวลาพัก 5/10 นาที — ครบเวลาค่อยเลือก 10/15 ตอนเข้ารับบริการ
    // เวลาเริ่ม (planned_in) = เวลาที่บันทึก, เวลาสิ้นสุด = +duration นาที
    // auto_enter=true → รอบใหม่เป็น in_service ทันที (actual_in_at=now) สำหรับต่อรอบหลังเวลาพัก
    if (action === "add_rounds") {
      const sessionId = Number(body?.session_id);
      const duration = Number(body?.duration);
      const pending = body?.pending === true; // รอบรอเลือกเวลาอบ (planned_out = planned_in เป็น marker)
      const count = pending ? 1 : Math.max(1, Math.min(MAX_ROUNDS, Number(body?.count) || 1));
      const startInMin = Math.max(0, Math.min(240, Number(body?.start_in_minutes) || 0));
      const autoEnter = !pending && body?.auto_enter === true;
      if (!Number.isInteger(sessionId) || sessionId <= 0) {
        return NextResponse.json({ success: false, message: "session_id ไม่ถูกต้อง" }, { status: 400 });
      }
      if (pending) {
        if (startInMin < 1) {
          return NextResponse.json({ success: false, message: "start_in_minutes ไม่ถูกต้อง" }, { status: 400 });
        }
      } else if (![2, 10, 15].includes(duration)) {
        return NextResponse.json({ success: false, message: "กรุณาเลือกเวลานึ่ง 2, 10 หรือ 15 นาที" }, { status: 400 });
      }

      // คำนวณเวลาเริ่ม-สิ้นสุด (HH:MM เวลาไทย) — รอบที่เพิ่มพร้อมกันเรียงต่อเนื่องกัน
      const nowTHdt = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
      const baseMin = nowTHdt.getHours() * 60 + nowTHdt.getMinutes();
      const toHHMM = (min: number) => {
        const m = ((min % 1440) + 1440) % 1440;
        return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
      };
      // pending → รอบเดียว เริ่มที่ now+start_in_minutes และยังไม่ระบุเวลาสิ้นสุด (รอเลือก 10/15 ตอนเข้ารับ)
      const slots = pending
        ? [{ planned_in: toHHMM(baseMin + startInMin), planned_out: toHHMM(baseMin + startInMin) }]
        : Array.from({ length: count }, (_, i) => ({
            planned_in: toHHMM(baseMin + i * duration),
            planned_out: toHHMM(baseMin + (i + 1) * duration),
          }));

      // ✅ กันเวลาเพี้ยน (เช่น NaN → "NaN:NaN" → DB เก็บเป็น 00:00:00) — ต้องเป็น HH:MM เท่านั้น
      if (slots.some(r => !TIME_RE.test(r.planned_in) || !TIME_RE.test(r.planned_out))) {
        return NextResponse.json({ success: false, message: "คำนวณเวลาไม่ถูกต้อง กรุณาลองใหม่" }, { status: 500 });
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
        // ✅ ห้ามเพิ่มรอบขณะมีรอบที่กำลังให้บริการอยู่ — ต้องสิ้นสุดรอบนั้นก่อน
        const [svcRows]: any = await conn.query(
          `SELECT COUNT(*) AS c FROM herb_room_rounds WHERE session_id = ? AND status = 'in_service'`,
          [sessionId]
        );
        if (Number(svcRows[0]?.c) > 0) {
          await conn.rollback();
          return NextResponse.json({ success: false, message: "กรุณายืนยันสิ้นสุดรอบที่กำลังให้บริการก่อนจึงจะเพิ่มรอบใหม่ได้" }, { status: 409 });
        }
        const [cntRows]: any = await conn.query(
          `SELECT COUNT(*) AS c, MAX(round_no) AS max_no FROM herb_room_rounds WHERE session_id = ?`,
          [sessionId]
        );
        const curCount = Number(cntRows[0]?.c || 0);
        if (curCount + count > MAX_ROUNDS) {
          await conn.rollback();
          return NextResponse.json({ success: false, message: `จำนวนรอบรวมต้องไม่เกิน ${MAX_ROUNDS} รอบ` }, { status: 400 });
        }
        let roundNo = Number(cntRows[0]?.max_no || 0) + 1;

        // ⚠️ ชั่วคราว: ปลดล็อกเงื่อนไขแบบประเมินสำหรับการทดสอบ — เปิดใช้โดยเปลี่ยน ENFORCE_ASSESSMENT = true
        const ENFORCE_ASSESSMENT = false;
        const requiredAssess = Math.min(roundNo, 3);
        let assessCount = 0;
        try {
          const [aRows]: any = await conn.query(
            `SELECT COUNT(*) AS c FROM herb_room_assessments WHERE session_id=?`,
            [sessionId]
          );
          assessCount = Number(aRows[0]?.c || 0);
        } catch (e: any) {
          if (e?.code !== "ER_NO_SUCH_TABLE") throw e; // ยังไม่รัน assessment SQL → นับเป็น 0 (บล็อกการเพิ่มรอบ)
        }
        if (ENFORCE_ASSESSMENT && assessCount < requiredAssess) {
          await conn.rollback();
          return NextResponse.json(
            { success: false, message: `ต้องบันทึกแบบประเมินให้ครบก่อนเพิ่มรอบ (ประเมินแล้ว ${assessCount}/${requiredAssess} ครั้ง)` },
            { status: 409 }
          );
        }

        for (const r of slots) {
          await conn.query(
            `INSERT INTO herb_room_rounds (session_id, round_no, planned_in, planned_out, status, actual_in_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [sessionId, roundNo++, r.planned_in, r.planned_out, autoEnter ? "in_service" : "scheduled", autoEnter ? nowTH() : null]
          );
        }
        await conn.query(
          `UPDATE herb_room_sessions SET total_rounds = ?, status='active', rest_until=NULL WHERE id = ?`,
          [curCount + count, sessionId]
        );
        await conn.commit();
        return NextResponse.json({ success: true, added: count });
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
        `SELECT r.id, r.session_id, r.status, r.planned_in, s.status AS session_status,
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

      // ✅ ลบรอบ: scheduled/finished เฉพาะของวันนี้ — cancelled ลบได้ทุกวันที่ (เป็นแค่รายการยกเลิก)
      // in_service ต้องจบ/ยกเลิกก่อนเสมอ
      if (action === "delete") {
        if (round.status === "in_service") {
          await conn.rollback();
          return NextResponse.json({ success: false, message: "ลบได้เฉพาะรอบที่เสร็จแล้ว ยังไม่เริ่ม หรือถูกยกเลิกแล้ว" }, { status: 409 });
        }
        if (round.status !== "cancelled" && String(round.service_date) < todayTH()) {
          await conn.rollback();
          return NextResponse.json({ success: false, message: "ไม่สามารถลบรอบย้อนหลังได้" }, { status: 400 });
        }
        await conn.query(`DELETE FROM herb_room_rounds WHERE id=?`, [roundId]);
        const [cntRows]: any = await conn.query(
          `SELECT COUNT(*) AS c FROM herb_room_rounds WHERE session_id=?`,
          [round.session_id]
        );
        const remain = Number(cntRows[0]?.c || 0);
        if (remain === 0) {
          // ✅ เหลือ 0 รอบ: คงสถานะ cancelled ไว้ถ้าเคยยกเลิกบริการจริง —
          //    ไม่งั้น (active/completed) กลับเป็น active เพื่อให้เพิ่มรอบใหม่ได้
          await conn.query(
            `UPDATE herb_room_sessions
             SET status = IF(status = 'cancelled', 'cancelled', 'active'), total_rounds = 0, rest_until = NULL
             WHERE id = ?`,
            [round.session_id]
          );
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

        // ยกเลิกรอบ → ล้างเวลาพักคอยด้วย (ถ้ามี) เพราะไม่มีรอบต่อไปให้รอแล้ว
        await conn.query(`UPDATE herb_room_sessions SET rest_until=NULL WHERE id=?`, [round.session_id]);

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
        // ✅ นับเวลาอบจาก "เวลาที่กดเข้าใช้บริการ" ไม่ใช่ตอนเพิ่มรอบ:
        //    planned_in = ตอนนี้, planned_out = ตอนนี้ + duration
        //    duration: รอบ pending ใช้ค่าที่ส่งมา / รอบปกติใช้ช่วงเวลาที่ตั้งไว้ตอนเพิ่มรอบ (out-in)
        const dur = Number(body?.duration);
        const nowHM = nowTH().slice(11, 16); // "HH:MM" เวลาไทย
        const [nh, nm] = nowHM.split(":").map(Number);
        const nowMinTH = (nh || 0) * 60 + (nm || 0);

        let durMin = [2, 10, 15].includes(dur) ? dur : 0;
        if (durMin === 0) {
          // fallback: ใช้ระยะเวลาที่ผู้ใช้เลือกตอนเพิ่มรอบ (planned_out - planned_in)
          const [ih, im] = String(round.planned_in).slice(0, 5).split(":").map(Number);
          const [oh, om] = String(round.planned_out).slice(0, 5).split(":").map(Number);
          durMin = (((oh || 0) * 60 + (om || 0)) - ((ih || 0) * 60 + (im || 0)) + 1440) % 1440;
          // ✅ กันรอบที่ planned_out เสีย (เช่น 00:00:00) — diff จะได้ ~1440 นาที
          //    ซึ่งทำให้ newOut กลับมาเป็น 00:00 อีก (บั๊กวนลูป) → ยอมเฉพาะช่วงเวลาที่สมเหตุสมผล
          if (durMin <= 0 || durMin > 120) durMin = 0;
        }

        const sets = ["status='in_service'", "actual_in_at=?"];
        const params: any[] = [nowTH()];
        if (durMin > 0) {
          const outMin = (nowMinTH + durMin) % 1440;
          const toHHMM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
          const newIn = nowHM;
          const newOut = toHHMM(outMin);
          // ✅ กันเวลาเพี้ยน — ถ้าคำนวณไม่ได้ให้คงเวลาเดิมไว้ (ไม่เขียน 00:00 ทับ)
          if (TIME_RE.test(newIn) && TIME_RE.test(newOut)) {
            sets.push("planned_in=?", "planned_out=?");
            params.push(newIn, newOut);
          }
        }
        params.push(roundId);
        await conn.query(`UPDATE herb_room_rounds SET ${sets.join(", ")} WHERE id=?`, params);
        // เข้ารับบริการแล้ว → ล้างเวลาพักคอย (ถ้ามี)
        await conn.query(`UPDATE herb_room_sessions SET rest_until=NULL WHERE id=?`, [round.session_id]);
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
