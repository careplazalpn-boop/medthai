import { NextRequest, NextResponse } from "next/server";
import pool from "../dbconnection/db";

/**
 * GET /api/therapist-off-stats?from=YYYY-MM-DD&to=YYYY-MM-DD
 * สรุปสถิติการปิด/เปิดบริการของหมอนวดแต่ละคน จาก therapist_off_log
 *
 * ตัวเลขแบบ "net" (สถานะล่าสุดของแต่ละวัน/slot เป็นตัวตัดสิน):
 *   - closed_days   : จำนวนวันที่ปิดทั้งวันอยู่จริง (ปิดแล้วเปิดคืน = ไม่นับ)
 *   - closed_slots  : จำนวนช่วงเวลาที่ปิดอยู่จริง (ไม่รวม slot ในวันที่ปิดทั้งวันอยู่แล้ว — นับรวมในวันนั้น)
 *   - close_actions : จำนวนครั้งที่กดปิด (รวมที่เปิดคืนแล้ว — เป็นสถิติการใช้งาน)
 *   - open_actions  : จำนวนครั้งที่กดเปิดคืน
 *   - last_off_date : วันที่ปิดล่าสุดที่ยังปิดอยู่
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const from = DATE_RE.test(sp.get("from") || "") ? sp.get("from")! : null;
  const to = DATE_RE.test(sp.get("to") || "") ? sp.get("to")! : null;

  const where: string[] = [];
  const params: any[] = [];
  if (from) { where.push("off_date >= ?"); params.push(from); }
  if (to) { where.push("off_date <= ?"); params.push(to); }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  // is_holiday = 1 คือ "ปิดทั้งวันทุกคน (วันหยุด)" — ไม่นับในสถิติรายบุคคล
  // ถ้ายังไม่ได้รัน migration เพิ่มคอลัมน์ ให้ fallback เป็น query เดิม (นับทั้งหมด)
  const baseSql = `SELECT therapist_name, off_type,
              DATE_FORMAT(off_date,'%Y-%m-%d') AS off_date,
              time_slot, action
       FROM therapist_off_log`;

  let rows: any[] = [];
  try {
    const [r]: any = await pool.query(
      `${baseSql}
       ${whereSql ? whereSql + " AND" : "WHERE"} (is_holiday IS NULL OR is_holiday = 0)
       ORDER BY id ASC`,
      params
    );
    rows = r;
  } catch (e: any) {
    if (e?.code !== "ER_BAD_FIELD_ERROR") throw e;
    const [r]: any = await pool.query(`${baseSql} ${whereSql} ORDER BY id ASC`, params);
    rows = r;
  }

  try {
    // key ต่อหน่วยงานที่ถูกปิด/เปิด: หมอ + ประเภท + วันที่ + slot
    const latest = new Map<string, { name: string; type: string; date: string; slot: string; action: string }>();

    for (const r of rows || []) {
      const name = String(r.therapist_name);
      const type = String(r.off_type);
      const date = String(r.off_date).slice(0, 10);
      const slot = r.time_slot ? String(r.time_slot) : "";
      const key = `${name}|${type}|${date}|${slot}`;
      latest.set(key, { name, type, date, slot, action: String(r.action) });
    }

    // pass 1: หา วันที่ที่ปิดทั้งวันอยู่จริง (net) ต่อหมอ — slot ในวันที่เหล่านี้จะไม่ถูกนับแยก
    const closedDaySet = new Map<string, Set<string>>();
    for (const v of latest.values()) {
      if (v.type === "day" && v.action === "close") {
        const s = closedDaySet.get(v.name) || new Set<string>();
        s.add(v.date);
        closedDaySet.set(v.name, s);
      }
    }
    const isCoveredByDay = (name: string, type: string, date: string) =>
      type === "slot" && (closedDaySet.get(name)?.has(date) || false);

    // pass 2: นับ net + จำนวนครั้งกด — ข้าม slot ที่ถูกปิดทั้งวันครอบอยู่แล้ว (นับรวมในวันนั้นไปแล้ว)
    const net = new Map<string, { days: Set<string>; slots: Set<string>; lastDate: string | null }>();
    const agg = new Map<string, { close: number; open: number }>();
    for (const r of rows || []) {
      const name = String(r.therapist_name);
      const type = String(r.off_type);
      const date = String(r.off_date).slice(0, 10);
      const slot = r.time_slot ? String(r.time_slot) : "";

      if (!isCoveredByDay(name, type, date)) {
        const a = agg.get(name) || { close: 0, open: 0 };
        if (r.action === "close") a.close++; else a.open++;
        agg.set(name, a);
      }

      const v = latest.get(`${name}|${type}|${date}|${slot}`);
      if (!v || v.action !== "close" || isCoveredByDay(name, type, date)) continue;
      const n = net.get(v.name) || { days: new Set<string>(), slots: new Set<string>(), lastDate: null };
      if (v.type === "day") n.days.add(v.date);
      else n.slots.add(`${v.date}|${v.slot}`);
      if (!n.lastDate || v.date > n.lastDate) n.lastDate = v.date;
      net.set(v.name, n);
    }

    const names = new Set<string>([...agg.keys(), ...net.keys()]);
    const stats = [...names].map(name => {
      const a = agg.get(name) || { close: 0, open: 0 };
      const n = net.get(name);
      return {
        therapist_name: name,
        closed_days: n?.days.size || 0,
        closed_slots: n?.slots.size || 0,
        close_actions: a.close,
        open_actions: a.open,
        last_off_date: n?.lastDate || null,
      };
    }).sort((x, y) =>
      (y.closed_days + y.closed_slots) - (x.closed_days + x.closed_slots)
      || y.close_actions - x.close_actions
      || x.therapist_name.localeCompare(y.therapist_name, "th")
    );

    return NextResponse.json({ success: true, from, to, stats });
  } catch (error: any) {
    console.error("therapist-off-stats error:", { code: error?.code, message: error?.sqlMessage || error?.message });
    if (error?.code === "ER_NO_SUCH_TABLE") {
      return NextResponse.json(
        { success: false, message: "ยังไม่ได้สร้างตาราง therapist_off_log กรุณารัน database/therapist-off-log.sql ก่อน", stats: [] },
        { status: 500 }
      );
    }
    return NextResponse.json({ success: false, message: "เกิดข้อผิดพลาดในการดึงข้อมูล" }, { status: 500 });
  }
}
