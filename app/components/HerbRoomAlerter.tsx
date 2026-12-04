"use client";

import { useEffect, useRef } from "react";
import { useAuth } from "@/context/AuthContext";

/**
 * HerbRoomAlerter — แจ้งเตือนเสียงห้องอบสมุนไพรระดับ global
 * ทำงานนอกหน้า /herb-room ด้วย (mount ที่ root layout)
 * - poll /api/herb-room/dashboard ทุก 30 วิ
 * - มี alert (due_in/due_out) ของเซสชันที่ user เป็นผู้บันทึก → beep ทุก 2 วิ
 *   จนกว่าจะดำเนินการครบ
 * - เสียงดังขึ้น 30% (gain 0.104 เทียบเดิม 0.08)
 */

const POLL_MS = 30_000;
const BEAT_MS = 2_000;
const GAIN = 0.25; // ดังขึ้นเรื่อย ๆ ตามที่ผู้ใช้ขอ (gain สูงสุดที่ยังไม่แตก)

function todayTH(): string {
  const n = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  const p = (x: number) => String(x).padStart(2, "0");
  return `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())}`;
}

export default function HerbRoomAlerter() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const audioRef = useRef<AudioContext | null>(null);
  const alertsRef = useRef(0);

  // AudioContext ต้องถูกสร้างหลัง user gesture (นโยบาย autoplay ของเบราว์เซอร์)
  useEffect(() => {
    const unlock = () => {
      try {
        if (!audioRef.current) {
          audioRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
        }
        if (audioRef.current.state === "suspended") audioRef.current.resume().catch(() => {});
      } catch { /* ignore */ }
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  const beep = () => {
    try {
      const ctx = audioRef.current;
      if (!ctx) return;
      if (ctx.state === "suspended") { ctx.resume().catch(() => {}); return; }
      const tone = (freq: number, when: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(ctx.destination);
        osc.frequency.value = freq; gain.gain.value = GAIN;
        osc.start(ctx.currentTime + when);
        osc.stop(ctx.currentTime + when + 0.22);
      };
      tone(880, 0);
      tone(660, 0.28);
    } catch { /* ignore audio errors */ }
  };

  // poll alerts ของวันนี้
  useEffect(() => {
    if (!isAdmin || !user?.name) return;
    const check = async () => {
      try {
        // auto-enter รอบที่เลยเวลาเข้าเกิน 2 นาทีก่อนดึง dashboard
        await fetch("/api/herb-room/auto-enter", { method: "POST" }).catch(() => {});
        const res = await fetch(`/api/herb-room/dashboard?date=${todayTH()}`);
        const d = await res.json();
        if (!d?.success) return;
        // admin ทุกคนได้ยินแจ้งเตือนทุกรายการ (ไม่จำกัดเฉพาะผู้บันทึก)
        const n = (d.sessions || []).reduce(
          (c: number, s: any) => c + s.rounds.filter((r: any) => r.alert).length,
          0
        );
        alertsRef.current = n;
        // แจ้ง component อื่น (เช่น HamburgerMenu badge) ผ่าน custom event
        window.dispatchEvent(new CustomEvent("herb-room-alert-count", { detail: n }));
        if (n > 0) beep();
      } catch { /* ignore */ }
    };
    check();
    const t = setInterval(check, POLL_MS);
    // refresh ทันทีเมื่อหน้า herb-room แจ้งว่า data เปลี่ยน (หลัง enter/finish/cancel/add/delete)
    const onChanged = () => check();
    window.addEventListener("herb-room-data-changed", onChanged);
    // refresh เมื่อ user กลับมาที่แท็บ/หน้าต่าง (กันเสียงค้างจาก state เก่า)
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      clearInterval(t);
      window.removeEventListener("herb-room-data-changed", onChanged);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.dispatchEvent(new CustomEvent("herb-room-alert-count", { detail: 0 }));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, user?.name]);

  // beep ต่อเนื่องทุก 2 วิ ขณะที่ยังมี alert ค้าง
  useEffect(() => {
    if (!isAdmin) return;
    const t = setInterval(() => {
      if (alertsRef.current > 0) beep();
    }, BEAT_MS);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);

  return null;
}
