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

// สร้างไฟล์ WAV beep สั้น ๆ แบบ synchronous — ใช้เป็น fallback <audio> สำหรับ iOS
// ที่มัก block AudioContext จนกว่าจะมี user gesture (และบางเครื่อง resume() นอก gesture ไม่ได้)
function beepWavDataUri(): string {
  const sr = 22050;
  const dur = 0.6;
  const n = Math.floor(sr * dur);
  const data = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const freq = t < 0.3 ? 880 : 660;
    const env = Math.min(1, t * 30) * Math.min(1, (dur - t) * 8);
    data[i] = Math.round(Math.sin(2 * Math.PI * freq * t) * env * 32767 * 0.7);
  }
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const ws = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); ws(8, "WAVE"); ws(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  ws(36, "data"); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, data[i], true);
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return "data:audio/wav;base64," + btoa(bin);
}
const BEEP_WAV_URI = beepWavDataUri();

function todayTH(): string {
  const n = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  const p = (x: number) => String(x).padStart(2, "0");
  return `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())}`;
}

export default function HerbRoomAlerter() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const audioRef = useRef<AudioContext | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const unlockedRef = useRef(false);
  const alertsRef = useRef(0);

  // AudioContext ต้องถูกสร้างหลัง user gesture (นโยบาย autoplay ของเบราว์เซอร์)
  // iOS เข้มกว่า: resume() ต้องอยู่ใน gesture เท่านั้น และควรปลดล็อก <audio> สำรองด้วย
  useEffect(() => {
    const unlock = () => {
      try {
        if (!audioRef.current) {
          audioRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
        }
        const ctx = audioRef.current;
        if (ctx.state !== "running") ctx.resume().catch(() => {});
        if (unlockedRef.current) return;
        unlockedRef.current = true;
        // ปลดล็อก HTMLAudio บน iOS: เล่น/หยุดทันทีด้วยเสียงเบา ๆ ใน gesture เดียวกัน
        // (volume 0 ระหว่างปลดล็อกเพื่อไม่ให้มีเสียงตอนแตะหน้าจอ)
        try {
          const el = new Audio(BEEP_WAV_URI);
          el.preload = "auto";
          el.volume = 0;
          audioElRef.current = el;
          const done = () => setTimeout(() => { try { el.pause(); } catch {} el.volume = 1; el.currentTime = 0; }, 200);
          const p = el.play();
          if (p && typeof p.then === "function") p.then(done).catch(done);
          else done();
        } catch { /* ignore */ }
      } catch { /* ignore */ }
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("touchstart", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("touchstart", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  const beep = () => {
    try {
      const ctx = audioRef.current;
      // ใช้ WebAudio เมื่อ context ทำงานอยู่ (Android/PC ปกติ)
      if (ctx && ctx.state === "running") {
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
        return;
      }
      // iOS: ลอง resume ไว้ก่อน (ถ้าหลุดเพราะ background/interrupt)
      if (ctx && ctx.state !== "closed") ctx.resume().catch(() => {});
      // fallback <audio> — เล่นได้หลังปลดล็อกด้วย gesture ครั้งแรก
      const el = audioElRef.current;
      if (el) {
        try {
          el.volume = 1;
          el.currentTime = 0;
          const p = el.play();
          if (p && p.catch) p.catch(() => {});
        } catch { /* ignore */ }
      }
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
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      check();
      // iOS มัก suspend AudioContext ตอนสลับแอป — ลอง resume กลับ (ถ้าติด gesture policy จะถูกปฏิเสธเงียบ ๆ)
      try {
        const c = audioRef.current;
        if (c && c.state !== "running" && c.state !== "closed") c.resume().catch(() => {});
      } catch { /* ignore */ }
    };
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
