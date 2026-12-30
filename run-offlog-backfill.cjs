// ============================================================
// run-offlog-backfill.cjs
// Backfill therapist_off_log จากสถานะปัจจุบันใน therapist.off_date / disabled_slots
// เพื่อให้สถิติการปิด/เปิดบริการสะท้อนสถานะที่ปิดอยู่จริงก่อนที่ระบบ log จะทำงาน
//
// วิธีใช้ (บน server หรือ local):
//   node run-offlog-backfill.cjs
// (อ่าน .env.local สำหรับ DB connection — ทำงานซ้ำได้: ข้ามรายการที่ log มีอยู่แล้ว)
// ============================================================

const mysql = require("mysql2/promise");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env.local") });

const DATE_RE = /^\d{4}-\d{2}-\d{2}/;
const TIME_RE = /\d{1,2}:\d{2}/;

function splitCsv(v) {
  return (v || "").split(",").map(s => s.trim()).filter(Boolean);
}

// parse entry รูปแบบ "YYYY-MM-DD|role" หรือ "YYYY-MM-DD" (legacy) หรือ "YYYY-MM-DD|slot|role"
function parseEntry(entry) {
  const parts = entry.split("|").map(s => s.trim());
  const date = (parts[0] || "").slice(0, 10);
  if (!DATE_RE.test(date)) return null;
  if (parts.length >= 3 || (parts[1] && TIME_RE.test(parts[1]) && !/^(admin|user)$/i.test(parts[1]))) {
    // slot entry: date|slot|role  หรือ date|slot
    return { type: "slot", date, slot: parts[1], role: parts[2] || "user" };
  }
  // day entry: date|role หรือ date (legacy)
  const role = /^(admin|user)$/i.test(parts[1] || "") ? parts[1].toLowerCase() : "user";
  return { type: "day", date, slot: null, role };
}

(async () => {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  });

  const [therapists] = await conn.query("SELECT name, off_date, disabled_slots FROM therapist");
  const total = therapists.length;

  // ---- ขั้นที่ 1: หา "วันหยุด" = วันที่ที่ทุกคนปิดทั้งวันพร้อมกัน (admin ปิดทีเดียว) ----
  const dayCountByDate = new Map(); // date -> Set(therapist)
  const perTherapist = [];
  for (const t of therapists) {
    const dayEntries = [];
    const slotEntries = [];
    for (const e of splitCsv(t.off_date)) {
      const p = parseEntry(e);
      if (!p) continue;
      (p.type === "day" ? dayEntries : slotEntries).push(p);
    }
    for (const e of splitCsv(t.disabled_slots)) {
      const p = parseEntry(e);
      if (p) slotEntries.push(p.type === "slot" ? p : { ...p, type: "slot", slot: p.slot || null });
    }
    // disabled_slots entry ที่ parse ได้เป็น day (ไม่มี slot) ให้ข้าม — format ผิดปกติ
    const validSlots = slotEntries.filter(s => s.type === "slot" && s.slot);
    perTherapist.push({ name: t.name, dayEntries, slotEntries: validSlots });
    for (const d of dayEntries) {
      if (!dayCountByDate.has(d.date)) dayCountByDate.set(d.date, new Set());
      dayCountByDate.get(d.date).add(t.name);
    }
  }
  const holidayDates = new Set(
    [...dayCountByDate.entries()].filter(([, s]) => s.size >= total && total > 0).map(([d]) => d)
  );
  console.log(`therapists: ${total} | holiday dates (all-off): ${[...holidayDates].join(", ") || "-"}`);

  // ---- ขั้นที่ 2: โหลด log ปัจจุบันเพื่อกัน duplicate ----
  const [existing] = await conn.query(
    "SELECT therapist_name, off_type, off_date, time_slot, action FROM therapist_off_log ORDER BY id ASC"
  );
  // key ของสถานะที่ "ปิดอยู่" ล่าสุดใน log
  const closedKeys = new Set();
  const sortById = new Map();
  // เรียงตาม id เพื่อหา action ล่าสุดต่อ key — แต่ไม่มี id ใน select; ใช้ created_at+ลำดับ select ก็พอสำหรับกันซ้ำระดับง่าย
  // ใช้วิธีง่ายกว่า: ถ้ามี close ล่าสุดและไม่มี open หลังหน้า → ถือว่าปิดอยู่
  // (สำหรับ backfill ครั้งแรก log ว่างอยู่แล้ว; การรันซ้ำจะข้ามทั้งหมดเพราะ key ตรงกัน)
  const latestAction = new Map(); // key -> action
  for (const r of existing) {
    const date = String(r.off_date).slice(0, 10);
    const key = `${r.therapist_name}|${r.off_type}|${date}|${r.time_slot || ""}`;
    latestAction.set(key, r.action); // rows เรียงตาม id ASC → ทับด้วยตัวหลังสุด
  }
  for (const [k, a] of latestAction) if (a === "close") closedKeys.add(k);

  // ---- ขั้นที่ 3: สร้าง log close สำหรับสถานะที่ปิดอยู่แต่ยังไม่มีใน log ----
  const inserts = [];
  for (const t of perTherapist) {
    for (const d of t.dayEntries) {
      const key = `${t.name}|day|${d.date}|`;
      if (closedKeys.has(key)) continue;
      inserts.push([t.name, "day", d.date, null, d.role, "close", holidayDates.has(d.date) ? 1 : 0]);
    }
    for (const s of t.slotEntries) {
      if (!s.slot) continue;
      const key = `${t.name}|slot|${s.date}|${s.slot}`;
      if (closedKeys.has(key)) continue;
      inserts.push([t.name, "slot", s.date, s.slot, s.role || "user", "close", 0]);
    }
  }

  if (inserts.length === 0) {
    console.log("ไม่มีรายการใหม่ให้ backfill (log ครอบคลุมสถานะปัจจุบันแล้ว)");
  } else {
    const CHUNK = 200;
    for (let i = 0; i < inserts.length; i += CHUNK) {
      await conn.query(
        "INSERT INTO therapist_off_log (therapist_name, off_type, off_date, time_slot, actor_role, action, is_holiday) VALUES ?",
        [inserts.slice(i, i + CHUNK)]
      );
    }
    console.log(`backfilled ${inserts.length} rows`);
  }

  await conn.end();
})().catch(e => { console.error(e); process.exit(1); });
