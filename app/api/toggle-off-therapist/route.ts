import { NextRequest, NextResponse } from "next/server";
import pool from '../dbconnection/db';

export async function POST(req: NextRequest) {
  try {
    // 🌟 รับค่า role เข้ามาเพิ่ม (ส่งมาจาก page.tsx ที่เราปรับปรุงไป)
    const { therapist, date, slot, role, all }: { therapist?: string; date: string; slot?: string; role?: string; all?: boolean } = await req.json();
    if (!date || (!therapist && all !== true)) return NextResponse.json({ success: false, message: "Missing params" });

    // จัดการสิทธิ์ให้อ่านง่ายขึ้น
    const userRole = (role === "admin" || String(role) === "909") ? "admin" : "user";

    const conn = await pool.getConnection();

    // ==========================================
    // 🗓️ โหมดพิเศษ: ปิด/เปิด "ทั้งวันของทุกคน" (Admin เท่านั้น — สำหรับวันหยุด)
    // ==========================================
    if (all === true) {
      if (userRole !== "admin") {
        conn.release();
        return NextResponse.json({ success: false, error: "เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่ปิด/เปิดทั้งวันได้" }, { status: 403 });
      }

      const [allRows]: any = await conn.query("SELECT name, off_date FROM therapist");
      const isOffOnDate = (offDate: string | null) =>
        !!offDate && offDate.split(",").map((d: string) => d.trim()).some((d: string) => d === date || d.startsWith(date + "|"));

      // ถ้าทุกคนปิดอยู่แล้ว → เปิดทั้งหมด / ถ้ายังมีคนไม่ปิด → ปิดทั้งหมด
      const targetOff = !allRows.every((r: any) => isOffOnDate(r.off_date));

      for (const row of allRows) {
        const kept = (row.off_date || "")
          .split(",")
          .map((d: string) => d.trim())
          .filter(Boolean)
          .filter((d: string) => !(d === date || d.startsWith(date + "|")));
        if (targetOff) kept.push(`${date}|admin`);
        await conn.query(
          "UPDATE therapist SET off_date = ? WHERE name = ?",
          [kept.length > 0 ? kept.join(",") : null, row.name]
        );
      }

      // 📌 บันทึก log การปิด/เปิดทั้งวันของทุกคน (best-effort — ล้มเหลวไม่กระทบ toggle หลัก)
      try {
        const vals = allRows.map((r: any) => [r.name, "day", date, null, "admin", targetOff ? "close" : "open", 1]);
        await conn.query(
          "INSERT INTO therapist_off_log (therapist_name, off_type, off_date, time_slot, actor_role, action, is_holiday) VALUES ?",
          [vals]
        );
      } catch (logErr: any) {
        console.error("therapist off log (all) error:", logErr?.sqlMessage || logErr?.message);
      }

      conn.release();
      return NextResponse.json({ success: true, off: targetOff });
    }

    // ดึงค่า off_date และ disabled_slots ปัจจุบัน
    const [rows]: any = await conn.query("SELECT off_date, disabled_slots FROM therapist WHERE name = ?", [therapist]);
    let offDates: string[] = [];
    let disabledSlots: string[] = [];

    if (rows[0]?.off_date) {
      offDates = rows[0].off_date.split(",").map((d: string) => d.trim()).filter(Boolean);
    }
    if (rows[0]?.disabled_slots) {
      disabledSlots = rows[0].disabled_slots.split(",").map((d: string) => d.trim()).filter(Boolean);
    }

    // ตัวแปรสำหรับบันทึก log การปิด/เปิด (กำหนดค่าตาม branch ด้านล่าง)
    let logType: "day" | "slot" = "day";
    let logSlot: string | null = null;
    let logAction: "close" | "open" = "close";

    if (slot) {
      // ==========================================
      // จัดการระดับ Slot เวลา
      // ==========================================
      // 🛑 ห้ามเปิด/ปิดช่วงเวลาในวันที่ปิดทั้งวันอยู่แล้ว — สถานะทุกช่วงเวลาถูกควบคุมโดยการปิด/เปิดทั้งวัน
      const dayClosed = offDates.some(d => d === date || d.startsWith(date + "|"));
      if (dayClosed) {
        conn.release();
        return NextResponse.json(
          { success: false, error: "ผู้ให้บริการปิดให้บริการทั้งวันในวันนี้ ไม่สามารถเปิด/ปิดช่วงเวลาได้" },
          { status: 409 }
        );
      }
      logType = "slot";
      logSlot = slot;
      const targetPrefix = `${date}|${slot}`;
      // หาว่ามี slot นี้ถูกบันทึกไว้ไหม (เช็คจาก prefix เพื่อรองรับทั้งแบบมีและไม่มี role ต่อท้าย)
      const existingItem = disabledSlots.find(d => d.startsWith(targetPrefix));

      if (existingItem) {
        // 🔴 กรณีมีอยู่แล้ว = ต้องการ "เปิด" (ยกเลิกการปิด)
        const parts = existingItem.split("|");
        const creatorRole = parts[2] || "user"; // ถ้าของเก่าไม่มี role ให้ถือเป็น user

        // 🛑 ดักสิทธิ์: ถ้า Admin เป็นคนปิดไว้ แต่ User พยายามจะเปิด -> ห้ามทำ
        if (creatorRole === "admin" && userRole !== "admin") {
          conn.release();
          return NextResponse.json({ 
            success: false, 
            error: "ไม่สามารถเปิดได้: ช่วงเวลานี้ถูกปิดให้บริการโดยผู้ดูแลระบบ (Admin)" 
          });
        }

        // อนุญาตให้ลบ (เปิดสล็อตคืน)
        disabledSlots = disabledSlots.filter(d => d !== existingItem);
        logAction = "open";
      } else {
        // 🟢 กรณีไม่มี = ต้องการ "ปิด"
        // บันทึกโดยฝัง Role ลงไปด้วย
        disabledSlots.push(`${targetPrefix}|${userRole}`);
        logAction = "close";
      }

      // 🔵 ถ้าปิดครบทุกช่วงเวลาของวันนี้แล้ว → ยกระดับเป็น "ปิดทั้งวัน" อัตโนมัติ
      // (คง slot entries เดิมไว้ — เผื่อเปิดทั้งวันคืนแล้วต้องการปิด slot ซ้ำตามเดิม)
      if (logAction === "close") {
        const [slotRows]: any = await conn.query("SELECT slot FROM time_slot ORDER BY id ASC");
        const allSlots = (slotRows as any[]).map(r => String(r.slot));
        if (allSlots.length > 0) {
          const closedToday = new Set(
            disabledSlots
              .filter(d => d.startsWith(`${date}|`))
              .map(d => d.split("|")[1])
          );
          if (allSlots.every(s => closedToday.has(s)) &&
              !offDates.some(d => d === date || d.startsWith(date + "|"))) {
            offDates.push(`${date}|${userRole}`);
            logType = "day";
            logSlot = null;
          }
        }
      }

    } else {
      // ==========================================
      // จัดการระดับ วันไม่มา (ทั้งวัน)
      // ==========================================
      const existingItem = offDates.find(d => d.startsWith(date));

      if (existingItem) {
        // 🔴 ต้องการ "เปิด" วันนี้
        const parts = existingItem.split("|");
        const creatorRole = parts[1] || "user"; // ของเก่าคือดึง index 1

        // 🛑 ดักสิทธิ์
        if (creatorRole === "admin" && userRole !== "admin") {
          conn.release();
          return NextResponse.json({ 
            success: false, 
            error: "ไม่สามารถเปิดได้: วันนี้ถูกตั้งค่า 'ไม่มา' โดยผู้ดูแลระบบ (Admin)" 
          });
        }

        // อนุญาตให้ลบ
        offDates = offDates.filter(d => d !== existingItem);
        logAction = "open";
      } else {
        // 🟢 ต้องการ "ปิด" วันนี้
        offDates.push(`${date}|${userRole}`);
        logAction = "close";
      }
    }

    // อัปเดต DB กลับเข้าไป
    await conn.query(
      "UPDATE therapist SET off_date = ?, disabled_slots = ? WHERE name = ?",
      [
        offDates.length > 0 ? offDates.join(",") : null,
        disabledSlots.length > 0 ? disabledSlots.join(",") : null,
        therapist
      ]
    );

    // 📌 บันทึก log การปิด/เปิด (best-effort — ล้มเหลวไม่กระทบ toggle หลัก)
    try {
      await conn.query(
        "INSERT INTO therapist_off_log (therapist_name, off_type, off_date, time_slot, actor_role, action, is_holiday) VALUES (?,?,?,?,?,?,0)",
        [therapist, logType, date, logSlot, userRole, logAction]
      );
    } catch (logErr: any) {
      console.error("therapist off log error:", logErr?.sqlMessage || logErr?.message);
    }

    conn.release();
    return NextResponse.json({ 
      success: true, 
      offDates, 
      disabledSlots, 
      toggled: slot ? `${date}|${slot}` : date 
    });
    
  } catch (err) {
    console.error(err);
    return NextResponse.json({ success: false, error: "เกิดข้อผิดพลาดในการเชื่อมต่อฐานข้อมูล" });
  }
}