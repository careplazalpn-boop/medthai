"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { Volume2 } from "lucide-react";
import { useAuth } from "@/context/AuthContext";

/**
 * HerbRoomAlerter — แจ้งเตือนเสียงห้องอบสมุนไพรระดับ global
 * ทำงานนอกหน้า /herb-room ด้วย (mount ที่ root layout)
 * - poll /api/herb-room/dashboard ทุก 30 วิ
 * - มี alert (due_out) ของเซสชัน → beep ทุก 2 วิ จนกว่าจะดำเนินการครบ
 * - ครบเวลาพักคอย (rest_due) → เสียง triad ต่างจากเสียงเตือนรอบปกติ
 * - เสียงดังขึ้น 30% (gain 0.104 เทียบเดิม 0.08)
 */

const POLL_MS = 30_000;
const BEAT_MS = 2_000;
const GAIN = 0.25; // ดังขึ้นเรื่อย ๆ ตามที่ผู้ใช้ขอ (gain สูงสุดที่ยังไม่แตก)

// สร้างไฟล์ WAV beep หลายโน้ตแบบ synchronous — ใช้เป็น fallback <audio> สำหรับ iOS
// ที่มัก block AudioContext จนกว่าจะมี user gesture (และบางเครื่อง resume() นอก gesture ไม่ได้)
function beepWavDataUri(notes: number[], noteDur = 0.22, gap = 0.06): string {
  const sr = 22050;
  const step = noteDur + gap;
  const dur = notes.length * step + 0.05;
  const n = Math.floor(sr * dur);
  const data = new Int16Array(n);
  notes.forEach((freq, k) => {
    const start = k * step;
    const end = Math.min(dur, start + noteDur);
    for (let i = Math.floor(start * sr); i < Math.min(n, Math.floor(end * sr)); i++) {
      const t = i / sr - start;
      const env = Math.min(1, t * 30) * Math.min(1, (noteDur - t) * 8);
      data[i] = Math.round(Math.sin(2 * Math.PI * freq * t) * env * 32767 * 0.7);
    }
  });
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
// เสียงปกติ: ตุ๊น-ตุ้ย (เตือนครบเวลารอบ) / เสียงพักครบ: triad ไต่ขึ้น (เตือนให้เข้ารอบใหม่)
const BEEP_WAV_URI = beepWavDataUri([880, 660]);
const REST_WAV_URI = beepWavDataUri([1046, 1318, 1568], 0.18, 0.12);

function todayTH(): string {
  const n = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  const p = (x: number) => String(x).padStart(2, "0");
  return `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())}`;
}

export default function HerbRoomAlerter() {
  const { user } = useAuth();
  const pathname = usePathname();
  const isAdmin = user?.role === "admin";
  const audioRef = useRef<AudioContext | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const fallbackSrcRef = useRef("");
  const unlockedRef = useRef(false);
  const alertsRef = useRef({ rounds: 0, rests: 0 });
  const notifiedRef = useRef<Set<string>>(new Set()); // key = sessionId:rest_until ที่แจ้งไปแล้ว
  const notifAskedRef = useRef(false);
  const origTitleRef = useRef("");

  // สร้าง element <audio> สำรองไว้ล่วงหน้า (สร้างได้โดยไม่ต้องมี gesture — เล่นได้ก็ต่อเมื่อ unlock แล้ว)
  useEffect(() => {
    if (!audioElRef.current) {
      try {
        const el = new Audio(BEEP_WAV_URI);
        el.preload = "auto";
        audioElRef.current = el;
      } catch { /* ignore */ }
    }
  }, []);

  // AudioContext ต้องถูกสร้างหลัง user gesture (นโยบาย autoplay ของเบราว์เซอร์)
  // iOS เข้มกว่า: resume() ต้องอยู่ใน gesture เท่านั้น และควรปลดล็อก <audio> สำรองด้วย
  // ปลดล็อกจนกว่าจะ play() สำเร็จจริง — ถ้า gesture แรกถูกปฏิเสธจะได้ลองใหม่ใน gesture ถัดไป
  useEffect(() => {
    const unlock = () => {
      try {
        if (!audioRef.current) {
          audioRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
        }
        const ctx = audioRef.current;
        if (ctx.state !== "running") ctx.resume().catch(() => {});
        // ขอสิทธิ์ Notification ครั้งแรกใน user gesture (สำหรับแจ้งเตือนครบเวลาพัก)
        if (!notifAskedRef.current && "Notification" in window && Notification.permission === "default") {
          notifAskedRef.current = true;
          Notification.requestPermission().catch(() => {});
        }
        if (unlockedRef.current) return;
        const el = audioElRef.current;
        if (!el) return;
        // เล่น/หยุดทันทีด้วยเสียงเบา ๆ ใน gesture เดียวกัน (volume 0 ระหว่างปลดล็อก)
        try {
          el.volume = 0;
          const done = () => setTimeout(() => {
            try { el.pause(); } catch {}
            el.volume = 1;
            el.currentTime = 0;
            unlockedRef.current = true; // play() สำเร็จแล้ว → element นี้ปลดล็อกแล้ว
          }, 200);
          const p = el.play();
          if (p && typeof p.then === "function") {
            p.then(done).catch(() => { try { el.volume = 1; } catch {} });
          } else done();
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

  // เล่น fallback <audio> — สลับ src ตามประเภทเสียง (ปกติ / ครบเวลาพัก)
  const playFallback = (uri: string) => {
    const el = audioElRef.current;
    if (!el) return;
    try {
      el.volume = 1;
      if (fallbackSrcRef.current !== uri) {
        el.src = uri;
        fallbackSrcRef.current = uri;
      }
      el.currentTime = 0;
      const p = el.play();
      if (p && p.catch) p.catch(() => {});
    } catch { /* ignore */ }
  };

  // rest=true → เสียง triad ไต่ขึ้น (ครบเวลาพักให้เข้ารอบใหม่) / false → ตุ๊น-ตุ้ย (ครบเวลารอบ)
  const beep = (rest = false) => {
    try {
      const ctx = audioRef.current;
      // ใช้ WebAudio เมื่อ context ทำงานอยู่ (Android/PC ปกติ)
      if (ctx && ctx.state === "running") {
        const tones: [number, number][] = rest
          ? [[1046, 0], [1318, 0.25], [1568, 0.5]]
          : [[880, 0], [660, 0.28]];
        for (const [freq, when] of tones) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.connect(gain); gain.connect(ctx.destination);
          osc.frequency.value = freq; gain.gain.value = GAIN;
          osc.start(ctx.currentTime + when);
          osc.stop(ctx.currentTime + when + 0.22);
        }
        return;
      }
      // iOS: ลอง resume ไว้ก่อน (ถ้าหลุดเพราะ background/interrupt)
      if (ctx && ctx.state !== "closed") ctx.resume().catch(() => {});
      playFallback(rest ? REST_WAV_URI : BEEP_WAV_URI);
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
        // ✅ แจ้งเตือน (เสียง/notification/title/badge) เฉพาะ admin ที่เป็นผู้บันทึกเซสชันนั้น
        //    admin คนอื่นเห็นสถานะและกดจัดการได้ตามปกติ แต่ไม่มีเสียงของคนอื่น
        const sessions = (d.sessions || []).filter((s: any) => s.created_by === user?.name);
        const nRounds = sessions.reduce(
          (c: number, s: any) => c + s.rounds.filter((r: any) => r.alert).length,
          0
        );
        // รอบที่ครบเวลาพักคอย → เสียงแจ้งเตือนต่างจากเสียงครบเวลารอบ
        const nRests = sessions.filter((s: any) => s.rest_due).length;
        alertsRef.current = { rounds: nRounds, rests: nRests };
        // แจ้ง component อื่น (เช่น HamburgerMenu badge) ผ่าน custom event — รวมทุกรายการที่ต้องดำเนินการ
        window.dispatchEvent(new CustomEvent("herb-room-alert-count", { detail: nRounds + nRests }));

        // กะพริบ title แท็บขณะมีรายการค้าง — เห็นแจ้งเตือนแม้สลับแท็บไป
        if (!origTitleRef.current) origTitleRef.current = document.title;
        document.title = nRounds + nRests > 0
          ? `(${nRounds + nRests}) มีรายการต้องดำเนินการ — ห้องอบสมุนไพร`
          : origTitleRef.current;

        // Notification ครั้งเดียวต่อรอบเวลาพักที่ครบ — "ถึงเวลาเข้ารับบริการรอบต่อไป"
        if ("Notification" in window && Notification.permission === "granted") {
          const dueKeys = new Set<string>();
          for (const s of sessions) {
            if (!s.rest_due) continue;
            const key = `${s.id}:${s.rest_until}`;
            dueKeys.add(key);
            if (!notifiedRef.current.has(key)) {
              try {
                new Notification("ถึงเวลาเข้ารับบริการรอบต่อไป", {
                  body: `${s.patient_name || ""} — เข้าห้องอบและเลือกเวลานึ่ง 10/15 นาที`,
                });
              } catch { /* ignore */ }
            }
          }
          notifiedRef.current = dueKeys; // ล้าง key ที่หมดเวลาแล้ว → รอบพักถัดไปแจ้งใหม่ได้
        }

        if (nRounds + nRests > 0) beep(nRests > 0);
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
      if (origTitleRef.current) document.title = origTitleRef.current;
      window.dispatchEvent(new CustomEvent("herb-room-alert-count", { detail: 0 }));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, user?.name]);

  // beep ต่อเนื่องทุก 2 วิ ขณะที่ยังมี alert ค้าง
  useEffect(() => {
    if (!isAdmin) return;
    const t = setInterval(() => {
      // ครบเวลาพักมี priority — เสียง triad ไต่ขึ้น; อื่น ๆ เป็นเสียงเตือนรอบปกติ
      if (alertsRef.current.rests > 0) beep(true);
      else if (alertsRef.current.rounds > 0) beep(false);
    }, BEAT_MS);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);

  // ปุ่มทดสอบเสียง (admin เฉพาะหน้า herb-room) — ใช้เช็กว่าเครื่องได้ยินแจ้งเตือนจริงไหม
  if (!isAdmin || !pathname?.startsWith("/herb-room")) return null;
  return (
    <button
      type="button"
      onClick={() => beep(false)}
      title="ทดสอบเสียงแจ้งเตือนห้องอบสมุนไพร"
      className="fixed bottom-4 right-4 z-50 w-10 h-10 rounded-full bg-emerald-600 text-white shadow-lg flex items-center justify-center hover:bg-emerald-700 active:scale-95"
    >
      <Volume2 className="w-5 h-5" />
    </button>
  );
}
