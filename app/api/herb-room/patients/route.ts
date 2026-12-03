import { NextRequest, NextResponse } from "next/server";
import pool from "../../dbconnection/db";

/**
 * GET /api/herb-room/patients?keyword=...
 * ค้นหาคนไข้สำหรับบริการห้องอบสมุนไพร — ใช้ตารางเดียวกับการจองคิว (med_user + new_user)
 *
 * keyword รองรับ:
 *   - HN บางส่วน        (เช่น 46488 → เจอ 000046488)
 *   - เลขบัตรประชาชน   (new_user.id_card_number — med_user ไม่มีคอลัมน์นี้)
 *   - ชื่อ-สกุลบางส่วน (หลายคำ AND กัน เช่น "สา แก้" เจอ "สามารถ แก้วใจ")
 *   - เบอร์โทรบางส่วน
 *
 * ✅ CONVERT(... USING utf8mb4) COLLATE utf8mb4_general_ci: คอลัมน์ med_user/new_user
 *    เป็น tis620_thai_ci แต่ connection เป็น utf8mb4 → LIKE จะ error 1267 บน MariaDB 12.3
 *    (pattern เดียวกับ api/search-users และ api/check-que)
 */
export async function GET(req: NextRequest) {
  const keyword = req.nextUrl.searchParams.get("keyword")?.trim() || "";

  if (!keyword) {
    return NextResponse.json({ success: false, message: "กรุณาระบุคำค้นหา" }, { status: 400 });
  }
  if (keyword.length < 2) {
    return NextResponse.json({ success: false, message: "กรุณาระบุคำค้นหาอย่างน้อย 2 ตัวอักษร" }, { status: 400 });
  }

  // ✅ อนุญาตเฉพาะตัวอักษรไทย/อังกฤษ ตัวเลข ช่องว่าง จุด ขีดกลาง — กัน wildcard/injection
  if (!/^[a-zA-Z0-9\u0E00-\u0E7F\s.-]+$/.test(keyword)) {
    return NextResponse.json({ success: false, message: "คำค้นหามีอักขระที่ไม่ได้รับอนุญาต" }, { status: 400 });
  }

  const conv = (expr: string) => `CONVERT(${expr} USING utf8mb4) COLLATE utf8mb4_general_ci`;
  const words = keyword.split(/\s+/).filter(Boolean).map(w => w.replace(/[%_]/g, ""));
  if (words.length === 0) {
    return NextResponse.json({ success: false, message: "คำค้นหาไม่ถูกต้อง" }, { status: 400 });
  }

  // แต่ละคำต้องเจอในฟิลด์ใดฟิลด์หนึ่ง (AND ระหว่างคำ, OR ระหว่างฟิลด์)
  const medCondition = words.map(() => `(
    ${conv("hn")} LIKE ?
    OR ${conv("name")} LIKE ?
    OR ${conv("fname")} LIKE ?
    OR ${conv("lname")} LIKE ?
    OR ${conv("mobile_phone_number")} LIKE ?
    OR ${conv("CONCAT(IFNULL(fname,''), ' ', IFNULL(lname,''))")} LIKE ?
    OR ${conv("CONCAT(IFNULL(pname,''), IFNULL(fname,''), ' ', IFNULL(lname,''))")} LIKE ?
  )`).join(" AND ");

  const newCondition = words.map(() => `(
    ${conv("name")} LIKE ?
    OR ${conv("id_card_number")} LIKE ?
    OR ${conv("mobile_phone_number")} LIKE ?
  )`).join(" AND ");

  // สร้าง params ให้ตรงลำดับกับเงื่อนไข: แต่ละคำ → 7 params (med_user) / 3 params (new_user)
  const medParamsFinal: string[] = [];
  const newParamsFinal: string[] = [];
  for (const w of words) {
    const like = `%${w}%`;
    for (let i = 0; i < 7; i++) medParamsFinal.push(like);
    for (let i = 0; i < 3; i++) newParamsFinal.push(like);
  }

  try {
    const [medRows, newRows]: any = await Promise.all([
      pool.query(
        `SELECT hn, name, pname, fname, lname, mobile_phone_number
         FROM med_user
         WHERE ${medCondition}
         ORDER BY name ASC
         LIMIT 30`,
        medParamsFinal
      ),
      pool.query(
        `SELECT NULL AS hn, name, id_card_number, mobile_phone_number
         FROM new_user
         WHERE ${newCondition}
         ORDER BY name ASC
         LIMIT 30`,
        newParamsFinal
      ),
    ]);

    const med = (medRows[0] || []).map((r: any) => ({
      hn: r.hn || "",
      name: (r.name && String(r.name).trim()) || `${r.pname || ""}${r.fname || ""} ${r.lname || ""}`.trim(),
      id_card_number: "",
      phone: r.mobile_phone_number || "",
      source: "med_user",
    }));

    const neu = (newRows[0] || []).map((r: any) => ({
      hn: r.hn || "",
      name: r.name || "",
      id_card_number: r.id_card_number || "",
      phone: r.mobile_phone_number || "",
      source: "new_user",
    }));

    return NextResponse.json({ success: true, users: [...med, ...neu].slice(0, 60) });
  } catch (error: any) {
    console.error("herb-room patients error:", {
      code: error?.code,
      message: error?.sqlMessage || error?.message,
    });
    return NextResponse.json({ success: false, message: "เกิดข้อผิดพลาดในการเชื่อมต่อฐานข้อมูล" }, { status: 500 });
  }
}
