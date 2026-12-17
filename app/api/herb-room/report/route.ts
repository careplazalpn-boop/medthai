import { NextRequest, NextResponse } from "next/server";
import pool from "../../dbconnection/db";

/**
 * GET /api/herb-room/report?from=YYYY-MM-DD&to=YYYY-MM-DD&page=1&limit=20
 * รายงานรายละเอียดผู้รับบริการช่วงวันที่ + summary cards (sessions/rounds/เพศ)
 */
function todayTH(): string {
  const n = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  const p = (x: number) => String(x).padStart(2, "0");
  return `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())}`;
}
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const today = todayTH();
  const monthStart = today.slice(0, 8) + "01";
  const from = DATE_RE.test(sp.get("from") || "") ? sp.get("from")! : monthStart;
  const to = DATE_RE.test(sp.get("to") || "") ? sp.get("to")! : today;
  const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1);
  const isExport = sp.get("export") === "true";
  const q = (sp.get("q") || "").trim().slice(0, 100);
  const like = `%${q}%`;
  const qFilter = q
    ? `AND (s.patient_name LIKE ? OR s.hn LIKE ? OR s.id_card_number LIKE ?)`
    : "";
  const qParams = q ? [like, like, like] : [];
  const limit = isExport
    ? 10000
    : [10, 20, 50, 100].includes(parseInt(sp.get("limit") || "20", 10))
      ? parseInt(sp.get("limit") || "20", 10) : 20;
  const offset = isExport ? 0 : (page - 1) * limit;

  try {
    // summary: จำนวนเซสชัน / รอบ / เพศ ในช่วง
    const [sumRows, sexRows, listRows, countRows, topRows]: any = await Promise.all([
      pool.query(
        `SELECT COUNT(*) AS sessions,
                (SELECT COUNT(*) FROM herb_room_rounds r
                 INNER JOIN herb_room_sessions s ON s.id=r.session_id
                 WHERE s.service_date BETWEEN ? AND ?) AS rounds
         FROM herb_room_sessions WHERE service_date BETWEEN ? AND ?`,
        [from, to, from, to]
      ),
      pool.query(
        `SELECT COALESCE(u.sex,'') AS sex, COUNT(*) AS c
         FROM herb_room_sessions s
         LEFT JOIN med_user u ON u.hn = CONVERT(s.hn USING tis620)
         WHERE s.service_date BETWEEN ? AND ?
         GROUP BY u.sex`,
        [from, to]
      ),
      pool.query(
        `SELECT s.id, DATE_FORMAT(s.service_date,'%Y-%m-%d') AS service_date,
                s.hn, s.patient_name,
                -- ✅ CID: ใช้ค่าที่บันทึกไว้ก่อน ถ้าว่าง (คนไข้ med_user) ให้ค้นจาก new_user ด้วยชื่อ
                COALESCE(NULLIF(s.id_card_number,''),
                  (SELECT nu.id_card_number FROM new_user nu
                   WHERE CONVERT(nu.name USING utf8mb4) COLLATE utf8mb4_general_ci
                         = CONVERT(s.patient_name USING utf8mb4) COLLATE utf8mb4_general_ci
                   LIMIT 1)) AS id_card_number,
                s.phone,
                s.entitlement,
                s.total_rounds, s.status, s.created_by,
                COALESCE(u.sex,'') AS sex,
                (SELECT COUNT(*) FROM herb_room_rounds r WHERE r.session_id=s.id) AS rounds_count
         FROM herb_room_sessions s
         LEFT JOIN med_user u ON u.hn = CONVERT(s.hn USING tis620)
         WHERE s.service_date BETWEEN ? AND ? ${qFilter}
         ORDER BY s.service_date DESC, s.created_at DESC
         LIMIT ? OFFSET ?`,
        [from, to, ...qParams, limit, offset]
      ),
      pool.query(
        `SELECT COUNT(*) AS c FROM herb_room_sessions s WHERE s.service_date BETWEEN ? AND ? ${qFilter}`,
        [from, to, ...qParams]
      ),
      // top 10 ผู้รับบริการ: จำนวนครั้ง (เซสชัน) / จำนวนรอบ ในช่วงเวลาที่เลือก
      pool.query(
        `SELECT s.patient_name, s.hn,
                COUNT(*) AS visits,
                COALESCE(SUM(s.total_rounds),0) AS rounds,
                COUNT(DISTINCT s.service_date) AS service_days
         FROM herb_room_sessions s
         WHERE s.service_date BETWEEN ? AND ? ${qFilter}
         GROUP BY s.patient_name, s.hn
         ORDER BY visits DESC, rounds DESC, service_days DESC
         LIMIT 10`,
        [from, to, ...qParams]
      ),
    ]);

    const sm = sumRows[0]?.[0] || {};
    const sexMap: Record<string, number> = { male: 0, female: 0, unknown: 0 };
    for (const r of sexRows[0] || []) {
      const s = String(r.sex || "").trim();
      const isMale = ["1", "ชาย", "M", "m", "male"].includes(s);
      const isFemale = ["2", "หญิง", "F", "f", "female"].includes(s);
      if (isMale) sexMap.male += Number(r.c);
      else if (isFemale) sexMap.female += Number(r.c);
      else sexMap.unknown += Number(r.c);
    }

    // ดึงรายละเอียดรอบของทุก session ในหน้านี้ (รวม export)
    const pageSessions = listRows[0] || [];
    const sids = pageSessions.map((r: any) => r.id);
    const roundsBySession = new Map<number, any[]>();
    if (sids.length > 0) {
      const [roundRows]: any = await pool.query(
        `SELECT session_id, round_no, planned_in, planned_out,
                DATE_FORMAT(actual_in_at, '%H:%i') AS actual_in,
                DATE_FORMAT(actual_out_at, '%H:%i') AS actual_out,
                status
         FROM herb_room_rounds
         WHERE session_id IN (${sids.map(() => "?").join(",")})
         ORDER BY session_id ASC, round_no ASC`,
        sids
      );
      for (const r of roundRows || []) {
        const list = roundsBySession.get(r.session_id) || [];
        list.push({
          round_no: r.round_no,
          planned_in: String(r.planned_in).slice(0, 5),
          planned_out: String(r.planned_out).slice(0, 5),
          actual_in: r.actual_in || null,
          actual_out: r.actual_out || null,
          status: r.status,
        });
        roundsBySession.set(r.session_id, list);
      }
    }

    return NextResponse.json({
      success: true,
      from, to, page, limit, q,
      total: Number(countRows[0]?.[0]?.c || 0),
      totalPages: Math.max(1, Math.ceil(Number(countRows[0]?.[0]?.c || 0) / limit)),
      summary: {
        sessions: Number(sm.sessions || 0),
        rounds: Number(sm.rounds || 0),
        sex: sexMap,
      },
      sessions: pageSessions.map((r: any) => ({ ...r, rounds: roundsBySession.get(r.id) || [] })),
      top: topRows[0] || [],
    });
  } catch (error: any) {
    console.error("herb-room report error:", { code: error?.code, message: error?.sqlMessage || error?.message });
    const message = error?.code === "ER_NO_SUCH_TABLE"
      ? "ยังไม่ได้สร้างตารางฐานข้อมูล กรุณารัน database/herb-room.sql ก่อน"
      : "เกิดข้อผิดพลาดในการเชื่อมต่อฐานข้อมูล";
    return NextResponse.json({ success: false, message }, { status: 500 });
  }
}
