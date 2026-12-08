import { NextRequest, NextResponse } from "next/server";
import pool from "../../dbconnection/db";

/**
 * GET  /api/herb-room/assessments?session_id=N  — ดึงแบบประเมินทั้งหมดของ session
 * POST /api/herb-room/assessments
 *   body: { session_id, seq?, chief_complaint, temperature, chronic_disease,
 *           bp_before, bp_after, answers: string[9],
 *           patient_signature, provider_signature, provider_name, created_by }
 *   seq ถูกกำหนดอัตโนมัติ = จำนวนที่มีอยู่ + 1 (สูงสุด 4) — บันทึกตามลำดับเท่านั้น
 */

const MAX_SEQ = 4;

export async function GET(req: NextRequest) {
  const sessionId = Number(req.nextUrl.searchParams.get("session_id"));
  if (!sessionId) return NextResponse.json({ success: false, message: "ไม่พบ session_id" }, { status: 400 });
  try {
    const [rows]: any = await pool.query(
      `SELECT id, session_id, seq, patient_name, DATE_FORMAT(service_date,'%Y-%m-%d') AS service_date,
              chief_complaint, temperature, chronic_disease, bp_before, bp_after,
              answers, patient_signature, provider_signature, provider_name,
              created_by, DATE_FORMAT(created_at,'%Y-%m-%d %H:%i') AS created_at
       FROM herb_room_assessments WHERE session_id=? ORDER BY seq ASC`,
      [sessionId]
    );
    return NextResponse.json({ success: true, assessments: rows });
  } catch (e: any) {
    console.error("assessments GET error:", e?.sqlMessage || e?.message);
    return NextResponse.json({ success: false, message: "เกิดข้อผิดพลาดในการดึงข้อมูล" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const sessionId = Number(body?.session_id);
    if (!sessionId) return NextResponse.json({ success: false, message: "ไม่พบ session_id" }, { status: 400 });

    // index 0-8 = คำถาม 9 ข้อ, index 9 = ความเห็นแพทย์ (ใช้บริการอบสมุนไพรได้ yes/no), index 10 = ความเห็นเพิ่มเติม
    const answers = Array.isArray(body?.answers) ? body.answers.slice(0, 11).map((a: any) => (a === "yes" || a === "no" ? a : String(a ?? "").slice(0, 500))) : [];
    while (answers.length < 11) answers.push("");

    let patientSig = String(body?.patient_signature || "");
    let providerSig = String(body?.provider_signature || "");
    let providerName = String(body?.provider_name || "").trim();

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [sRows]: any = await conn.query(
        `SELECT id, patient_name, DATE_FORMAT(service_date,'%Y-%m-%d') AS service_date, status
         FROM herb_room_sessions WHERE id=? FOR UPDATE`,
        [sessionId]
      );
      if (!sRows.length) {
        await conn.rollback();
        return NextResponse.json({ success: false, message: "ไม่พบรายการบริการนี้" }, { status: 404 });
      }
      const session = sRows[0];

      // ลายเซ็นเซ็นครั้งเดียวใช้ได้ทุกการประเมิน — ถ้าครั้งนี้ไม่ได้ส่งลายเซ็นมา ให้ใช้ของการประเมินล่าสุดที่เคยเซ็นแล้ว
      if (!patientSig.startsWith("data:image") || !providerSig.startsWith("data:image")) {
        const [prevRows]: any = await conn.query(
          `SELECT patient_signature, provider_signature, provider_name
           FROM herb_room_assessments
           WHERE session_id=? AND patient_signature IS NOT NULL AND patient_signature != ''
             AND provider_signature IS NOT NULL AND provider_signature != ''
           ORDER BY seq DESC LIMIT 1`,
          [sessionId]
        );
        const prev = prevRows?.[0];
        if (prev) {
          if (!patientSig.startsWith("data:image")) patientSig = String(prev.patient_signature || "");
          if (!providerSig.startsWith("data:image")) providerSig = String(prev.provider_signature || "");
          if (!providerName) providerName = String(prev.provider_name || "");
        }
      }
      if (!patientSig.startsWith("data:image")) {
        await conn.rollback();
        return NextResponse.json({ success: false, message: "กรุณาให้ผู้รับบริการลงลายมือชื่อก่อนบันทึก" }, { status: 400 });
      }
      if (!providerSig.startsWith("data:image") || !providerName) {
        await conn.rollback();
        return NextResponse.json({ success: false, message: "กรุณาเลือกชื่อแพทย์/ผู้ให้บริการและลงลายมือชื่อก่อนบันทึก" }, { status: 400 });
      }

      const [cntRows]: any = await conn.query(
        `SELECT COUNT(*) AS c, MAX(seq) AS max_seq FROM herb_room_assessments WHERE session_id=?`,
        [sessionId]
      );
      const nextSeq = Number(cntRows[0]?.max_seq || 0) + 1;
      if (nextSeq > MAX_SEQ) {
        await conn.rollback();
        return NextResponse.json({ success: false, message: "ครบจำนวนแบบประเมิน 4 ครั้งแล้ว" }, { status: 400 });
      }

      await conn.query(
        `INSERT INTO herb_room_assessments
           (session_id, seq, patient_name, service_date, chief_complaint, temperature,
            chronic_disease, bp_before, bp_after, answers,
            patient_signature, provider_signature, provider_name, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          sessionId, nextSeq, session.patient_name, session.service_date,
          String(body?.chief_complaint || "").slice(0, 2000),
          String(body?.temperature || "").slice(0, 50),
          String(body?.chronic_disease || "").slice(0, 2000),
          String(body?.bp_before || "").slice(0, 50),
          String(body?.bp_after || "").slice(0, 50),
          JSON.stringify(answers),
          patientSig, providerSig, providerName,
          String(body?.created_by || "").slice(0, 255),
        ]
      );
      await conn.commit();
      return NextResponse.json({ success: true, seq: nextSeq });
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  } catch (e: any) {
    console.error("assessments POST error:", e?.code, e?.sqlMessage || e?.message);
    const message = e?.code === "ER_NO_SUCH_TABLE"
      ? "ยังไม่ได้สร้างตาราง herb_room_assessments กรุณารัน database/herb-room-assessment.sql ก่อน"
      : "บันทึกแบบประเมินไม่สำเร็จ";
    return NextResponse.json({ success: false, message }, { status: 500 });
  }
}
