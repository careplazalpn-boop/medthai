"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Leaf,
  Search,
  UserCheck,
  Clock,
  CheckCircle2,
  Loader2,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Plus,
  X,
  BellRing,
  Trash2,
  BarChart3,
  FileSignature,
  Check,
  X as XIcon,
  CheckCheck,
  CircleX,
  Eraser,
  Maximize2,
  Minimize2,
  RotateCw,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";

// ---------------- Types ----------------
interface PatientResult {
  hn: string;
  name: string;
  id_card_number: string;
  phone: string;
  source: string;
}

interface Round {
  id: number;
  round_no: number;
  planned_in: string;
  planned_out: string;
  actual_in: string | null;
  actual_out: string | null;
  status: "scheduled" | "in_service" | "finished" | "cancelled";
  alert: "due_in" | "due_out" | null;
}

interface Session {
  id: number;
  service_date: string;
  hn: string;
  patient_name: string;
  id_card_number: string;
  phone: string;
  entitlement?: string;
  rest_until?: string | null; // "YYYY-MM-DD HH:MM" เวลาไทย — เวลาที่ต้องแจ้งเตือนเพิ่มรอบ
  rest_due?: boolean;         // ครบเวลาพักแล้ว
  total_rounds: number;
  status: "active" | "completed" | "cancelled";
  created_by: string;
  created_at: string;
  assessment_count: number;
  rounds: Round[];
}

interface Assessment {
  id: number;
  seq: number;
  patient_name: string;
  service_date: string;
  chief_complaint: string;
  temperature: string;
  chronic_disease: string;
  bp_before: string;
  bp_after: string;
  answers: string; // JSON array
  patient_signature: string;
  provider_signature: string;
  provider_name: string;
  created_by: string;
  created_at: string;
}

// ---------------- helpers ----------------
function toISODate(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function timeToMinutes(t: string) {
  const [h, m] = String(t).split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function todayTH() {
  return toISODate(new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" })));
}

function formatThaiDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d)}/${p(m)}/${y + 543}`; // DD/MM/YYYY (พ.ศ.)
}

// รูปแบบยาวภาษาไทย เช่น "ศุกร์ที่ 5 ธันวาคม 2569"
function formatThaiDateLong(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat("th-TH", {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
    timeZone: "Asia/Bangkok",
  }).format(new Date(y, m - 1, d, 12, 0, 0));
}

// สิทธิการรักษาพยาบาล
const ENTITLEMENT_OPTIONS = [
  { value: "direct_central", label: "เบิกตรงกรมบัญชีกลาง", badge: "bg-sky-100 text-sky-800 border-sky-300", dot: "bg-sky-500", select: "border-sky-400 text-sky-800 focus:ring-sky-400" },
  { value: "direct_local", label: "เบิกตรง อปท.", badge: "bg-indigo-100 text-indigo-800 border-indigo-300", dot: "bg-indigo-500", select: "border-indigo-400 text-indigo-800 focus:ring-indigo-400" },
  { value: "uc", label: "บัตรทอง UC", badge: "bg-amber-100 text-amber-800 border-amber-300", dot: "bg-amber-500", select: "border-amber-400 text-amber-800 focus:ring-amber-400" },
  { value: "paid", label: "ชำระเงิน", badge: "bg-emerald-100 text-emerald-800 border-emerald-300", dot: "bg-emerald-500", select: "border-emerald-400 text-emerald-800 focus:ring-emerald-400" },
];
const ENTITLEMENT_LABEL: Record<string, string> = Object.fromEntries(
  ENTITLEMENT_OPTIONS.map(o => [o.value, o.label])
);
const ENTITLEMENT_BADGE: Record<string, string> = Object.fromEntries(
  ENTITLEMENT_OPTIONS.map(o => [o.value, o.badge])
);
const ENTITLEMENT_DOT: Record<string, string> = Object.fromEntries(
  ENTITLEMENT_OPTIONS.map(o => [o.value, o.dot])
);
const ENTITLEMENT_SELECT: Record<string, string> = Object.fromEntries(
  ENTITLEMENT_OPTIONS.map(o => [o.value, o.select])
);
function entitlementLabel(v?: string | null) {
  return ENTITLEMENT_LABEL[v || ""] || "ไม่ระบุ";
}
function entitlementBadgeClass(v?: string | null) {
  return ENTITLEMENT_BADGE[v || ""] || "bg-gray-100 text-gray-600 border-gray-300";
}
function entitlementDotClass(v?: string | null) {
  return ENTITLEMENT_DOT[v || ""] || "bg-gray-400";
}
function entitlementSelectClass(v?: string | null) {
  return ENTITLEMENT_SELECT[v || ""] || "border-gray-300 text-gray-700 focus:ring-gray-400";
}

// เวลาที่เหลือของการพักคอย (นาที) — เทียบเป็นเวลาไทยทั้งคู่
function restMinutesLeft(restUntil: string): number {
  const m = restUntil.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return 0;
  const target = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
  const nowTH = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  const now = new Date(nowTH.getFullYear(), nowTH.getMonth(), nowTH.getDate(), nowTH.getHours(), nowTH.getMinutes()).getTime();
  return Math.max(0, Math.round((target - now) / 60000));
}

// ---------- countdown helpers (เวลาไทย) ----------
// nowTHMs: เวลาไทยปัจจุบันเป็น Date object (local components = เวลาไทย)
function nowTHMs(): number {
  const n = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  return new Date(n.getFullYear(), n.getMonth(), n.getDate(), n.getHours(), n.getMinutes(), n.getSeconds()).getTime();
}

// เวลาที่เหลือ (ms) ของรอบที่กำลังให้บริการ — เทียบ planned_out ของ service_date นั้น (เฉพาะวันนี้)
function roundRemainMs(serviceDate: string, plannedOut: string): number {
  if (serviceDate !== todayTH()) return -1;
  const [h, m] = String(plannedOut).split(":").map(Number);
  const [y, mo, d] = serviceDate.split("-").map(Number);
  const target = new Date(y, mo - 1, d, h || 0, m || 0, 0).getTime();
  return target - nowTHMs();
}

// เวลาที่เหลือ (ms) ของเวลาพัก rest_until ("YYYY-MM-DD HH:MM")
function restRemainMs(restUntil: string): number {
  const m = restUntil.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return -1;
  const target = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0).getTime();
  return target - nowTHMs();
}

// format ms → "M:SS" (หรือ "X วิ" เมื่อไม่ถึง 1 นาที)
function fmtCountdown(ms: number): string {
  if (ms <= 0) return "0:00";
  const totalSec = Math.floor(ms / 1000);
  const mm = Math.floor(totalSec / 60);
  const ss = totalSec % 60;
  return `${mm}:${String(ss).padStart(2, "0")}`;
}

// เวลาพักทั้งหมดที่ตั้งไว้ (นาที) — rest_until ลบด้วยเวลาออกของรอบที่จบล่าสุด (เวลาที่กดตั้งเวลาพัก)
function restTotalMinutes(s: { rest_until?: string | null; service_date: string; rounds: { status: string; actual_out: string | null }[] }): number | null {
  const m = String(s.rest_until || "").match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return null;
  const restEnd = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
  const [y, mo, d] = s.service_date.split("-").map(Number);
  let startMs = NaN;
  for (const r of s.rounds) {
    if (r.status === "finished" && r.actual_out) {
      const [h, mi] = String(r.actual_out).split(":").map(Number);
      const t = new Date(y, mo - 1, d, h || 0, mi || 0).getTime();
      if (Number.isNaN(startMs) || t > startMs) startMs = t;
    }
  }
  if (Number.isNaN(startMs)) return null;
  const diff = Math.round((restEnd - startMs) / 60000);
  return diff > 0 && diff <= 120 ? diff : null;
}

function sessionStatusBadge(s: Session["status"]) {
  switch (s) {
    case "completed": return { text: "เสร็จสิ้น", cls: "bg-emerald-100 text-emerald-800 border-emerald-300" };
    case "cancelled": return { text: "ยกเลิก", cls: "bg-gray-200 text-gray-600 border-gray-300" };
    default: return { text: "ให้บริการอยู่", cls: "bg-blue-100 text-blue-800 border-blue-300" };
  }
}

// คำแนะนำ "ขั้นตอนถัดไป" ของแต่ละเซสชัน — บอกชัดว่าตอนนี้ควรกดอะไร (เฉพาะวันนี้/อนาคต ที่ยังไม่ยกเลิก)
function nextStepHint(s: Session): string | null {
  if (s.status === "cancelled" || s.service_date < todayTH()) return null;
  if (s.rest_due) return "ถึงเวลาเข้ารอบต่อไป — กด \"เพิ่มรอบ\" แล้วเลือกเวลาอบ";
  const pending = s.rounds.filter(r => r.status === "scheduled" || r.status === "in_service");
  if (pending.length) {
    const r = pending.reduce((a, b) => (a.round_no <= b.round_no ? a : b));
    // รอบ "รอเลือกเวลาอบ" (สร้างล่วงหน้าตอนตั้งเวลาพัก) → ให้เลือก 10/15 ตอนถึงเวลา
    if (r.status === "scheduled" && r.planned_in === r.planned_out) {
      return `รอบ ${r.round_no} เข้ารับบริการ ${r.planned_in} — เมื่อถึงเวลาให้เลือกเวลานึ่ง 2/10/15 นาที`;
    }
    if (r.status === "in_service") return `รอบ ${r.round_no} กำลังให้บริการ — กด "สิ้นสุดบริการ" เมื่อครบเวลา`;
    return r.alert === "due_out"
      ? `รอบ ${r.round_no} เลยเวลานัดแล้ว — กด "เข้าใช้บริการ" ได้เลย`
      : `รอบ ${r.round_no} รอเข้า ${r.planned_in} — กด "เข้าใช้บริการ" เมื่อนัดถึงเวลา`;
  }
  if (s.rounds.length === 0) return "ยังไม่มีรอบ — กด \"เพิ่มรอบ\" เพื่อเริ่มบริการ";
  return "ครบทุกรอบแล้ว — กด \"เพิ่มรอบ\" หากต้องการอบต่อ";
}

function roundStatusBadge(r: Round) {
  if (r.status === "cancelled") return { text: "ยกเลิก", cls: "bg-red-50 text-red-600 border-red-300" };
  if (r.status === "finished") return { text: "เสร็จแล้ว", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" };
  if (r.status === "in_service") return { text: "กำลังให้บริการ", cls: "bg-orange-100 text-orange-800 border-orange-300" };
  if (r.alert === "due_in") return { text: "ถึงเวลาเข้า", cls: "bg-amber-100 text-amber-800 border-amber-400" };
  return { text: "รอเข้า", cls: "bg-gray-100 text-gray-600 border-gray-300" };
}

// normalize "9:00"/"9.00"/"22.30" → "09:00" (HH:MM 24h) — ใช้กับ time input ของรอบ
function normTimeInput(v: string): string | null {
  const m = v.trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!m) return null;
  const h = parseInt(m[1], 10), mm = parseInt(m[2], 10);
  if (h > 23 || mm > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

// ---------------- แบบประเมินก่อน/หลังบริการ ----------------
const ASSESS_LABELS = [
  "ประเมินครั้งที่ 1 — ก่อนรับบริการ ครั้งที่ 1",
  "ประเมินครั้งที่ 2 — ก่อนรับบริการ ครั้งที่ 2",
  "ประเมินครั้งที่ 3 — หลังเสร็จสิ้นการรับบริการครั้งที่ 2",
  "ประเมินครั้งที่ 4 — หลังเสร็จสิ้นการรับบริการทั้งหมด",
];
const ASSESS_QUESTIONS = [
  "รับประทานอาหารก่อนมารับบริการไม่เกิน 60 นาที",
  "มีอาการอ่อนเพลีย อดนอน อดอาหาร",
  "ผู้ที่เป็นโรคติดต่อร้ายแรง เช่น วัณโรค HIV HPV ไวรัสตับอักเสบ",
  "ผู้ที่มีโรคประจำตัว เช่น โรคลมชัก โรคลมบ้าหมู โรคหอบหืดระยะรุนแรง โรคไตชนิดรุนแรง โรคหัวใจ มีอาการเจ็บแน่นหน้าอก หอบเหนื่อย",
  "มีอาการหน้ามืด วิงเวียนศีรษะ ปวดศีรษะ หรือคลื่นไส้ อาเจียน",
  "มีบาดแผลเปิด มีการอักเสบของบาดแผล หรือโรคติดเชื้อทางผิวหนัง",
  "มีไข้สูงเกิน 37.5 องศาเซลเซียส",
  "หญิงขณะมีประจำเดือน หรือตั้งครรภ์",
  "ผู้ที่แพ้สมุนไพร หรือแพ้ความร้อน",
];

function SignaturePad({ onChange, label }: { onChange: (v: string | null) => void; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const dirty = useRef(false);
  const [hasInk, setHasInk] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [rotated, setRotated] = useState(false); // หมุน UI 90° เองสำหรับเครื่องที่ lock แนวนอนไม่ได้ (iOS)

  // ปรับขนาด canvas ตาม container — คงลายเซ็นเดิมไว้ตอน resize (ย่อ/ขยาย/เต็มจอ)
  const fit = () => {
    const c = ref.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    const prev = document.createElement("canvas");
    prev.width = c.width; prev.height = c.height;
    prev.getContext("2d")?.drawImage(c, 0, 0);
    c.width = w * dpr;
    c.height = h * dpr;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111827";
    ctx.drawImage(prev, 0, 0, w, h);
  };

  useEffect(() => {
    fit();
    // ResizeObserver ปรับขนาด canvas ทุกครั้งที่ layout เปลี่ยน (ย่อ/ขยาย/หมุนจอ/address bar) — ลายเซ็นไม่ผิดสัดส่วน
    const ro = new ResizeObserver(() => fit());
    if (ref.current) ro.observe(ref.current);
    window.addEventListener("resize", fit);
    return () => { ro.disconnect(); window.removeEventListener("resize", fit); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, rotated]);

  const pos = (e: React.PointerEvent) => {
    const c = ref.current!;
    const r = c.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const emit = () => {
    if (!dirty.current) return;
    onChange(ref.current?.toDataURL("image/png") || null);
  };
  const start = (e: React.PointerEvent) => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    drawing.current = true;
    dirty.current = true;
    setHasInk(true);
    const p = pos(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ref.current?.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    const p = pos(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };
  const end = () => {
    if (drawing.current) { drawing.current = false; emit(); }
  };
  const clear = () => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (c && ctx) ctx.clearRect(0, 0, c.width, c.height);
    dirty.current = false;
    setHasInk(false);
    onChange(null);
  };

  const clearBtn = (
    <button type="button" onClick={clear} className="inline-flex items-center gap-1 text-xs text-red-500 hover:text-red-700 font-semibold">
      <Eraser className="w-3.5 h-3.5" /> ล้างลายเซ็น
    </button>
  );

  // canvas อยู่ตำแหน่งเดิมใน tree เสมอ — toggle expanded แค่เปลี่ยน className ไม่ remount ลายเซ็นไม่หาย
  return (
    <div
      className={expanded ? "fixed z-[950] bg-white flex flex-col" : ""}
      style={expanded ? (rotated
        ? { top: "50%", left: "50%", width: "100vh", height: "100vw", transform: "translate(-50%, -50%) rotate(90deg)" }
        : { inset: 0 }) : undefined}
    >
      {expanded ? (
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 bg-gray-50">
          <div className="text-sm font-bold text-gray-700">{label} — เซ็นชื่อเต็มหน้าจอ</div>
          <div className="flex items-center gap-3">
            {clearBtn}
            <button type="button" onClick={() => setRotated(r => !r)} title="หมุนจอ 90°"
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-bold border ${rotated ? "bg-amber-500 border-amber-500 text-white" : "bg-white border-gray-300 text-gray-700 hover:bg-gray-100"}`}>
              <RotateCw className="w-4 h-4" /> หมุนจอ
            </button>
            <button type="button" onClick={() => {
              setExpanded(false);
              setRotated(false);
              try { (screen.orientation as any)?.unlock?.(); } catch {}
            }}
              className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-sm font-bold hover:bg-emerald-700">
              <Minimize2 className="w-4 h-4" /> ย่อกลับ
            </button>
          </div>
        </div>
      ) : (
        <div className="text-xs font-bold text-gray-600 mb-1 flex items-center justify-between">
          <span>{label}</span>
          <button type="button" onClick={() => {
            setExpanded(true);
            // ล็อกจอเป็นแนวนอนให้พื้นที่เซ็นชื่อกว้างขึ้น (รองรับ Android Chrome; iOS ไม่รองรับให้หมุนเอง)
            try { (screen.orientation as any)?.lock?.("landscape")?.catch?.(() => {}); } catch {}
          }} title="ขยายเต็มหน้าจอและหมุนเป็นแนวนอนเพื่อเซ็นชื่อ"
            className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-semibold hover:text-emerald-800">
            <Maximize2 className="w-3.5 h-3.5" /> ขยายเต็มจอ
          </button>
        </div>
      )}
      <div className={expanded
        ? "flex-1 flex flex-col p-3 min-h-0"
        : "relative border-2 border-dashed border-gray-300 rounded-xl bg-white overflow-hidden"}>
        <canvas
          ref={ref}
          className={expanded
            ? "flex-1 w-full min-h-0 touch-none cursor-crosshair block bg-white border-2 border-dashed border-gray-300 rounded-xl"
            : "w-full h-32 sm:h-36 touch-none cursor-crosshair block"}
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={end}
          onPointerLeave={end}
        />
        {!hasInk && !expanded && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none text-gray-300 text-sm">
            เซ็นชื่อที่นี่
          </div>
        )}
      </div>
      {!expanded && <div className="mt-1">{clearBtn}</div>}
    </div>
  );
}

// ถามหลังยืนยันสิ้นสุดรอบ — ต้องการอบสมุนไพรต่อไหม + เลือกเวลาพักคอย
function RestModal({ session, busy, onChoose, onClose }: {
  session: Session;
  busy: boolean;
  onChoose: (m: number | "now" | null) => void;
  onClose: () => void;
}) {
  const btn = "w-full py-2.5 rounded-xl text-sm font-bold transition disabled:opacity-50 flex items-center justify-center gap-2";
  return (
    <div className="fixed inset-0 z-[900] bg-black/50 flex items-center justify-center p-3" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md" onClick={e => e.stopPropagation()}>
        <div className="bg-gradient-to-r from-sky-600 to-blue-600 px-5 py-4 rounded-t-2xl">
          <div className="text-white font-extrabold flex items-center gap-2"><Clock className="w-5 h-5" /> อบสมุนไพรรอบต่อไป?</div>
          <div className="text-sky-100 text-xs mt-0.5">{session.patient_name} · {formatThaiDate(session.service_date)}</div>
        </div>
        <div className="p-5">
          <p className="text-sm text-gray-700 mb-4">ผู้รับบริการต้องการอบสมุนไพรรอบต่อไปหรือไม่?</p>
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => onChoose(5)} disabled={busy}
              className={`${btn} bg-sky-100 text-sky-800 border border-sky-300 hover:bg-sky-200`}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Clock className="w-4 h-4" />} พัก 5 นาที
            </button>
            <button onClick={() => onChoose(10)} disabled={busy}
              className={`${btn} bg-sky-100 text-sky-800 border border-sky-300 hover:bg-sky-200`}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Clock className="w-4 h-4" />} พัก 10 นาที
            </button>
            <button onClick={() => onChoose("now")} disabled={busy}
              className={`${btn} col-span-2 bg-emerald-600 text-white hover:bg-emerald-700`}>
              <UserCheck className="w-4 h-4" /> เข้ารับบริการรอบต่อไปทันที (ไม่พัก)
            </button>
            <button onClick={() => onChoose(null)} disabled={busy}
              className={`${btn} col-span-2 bg-gray-100 text-gray-600 border border-gray-300 hover:bg-gray-200`}>
              สิ้นสุดบริการวันนี้ (ไม่อบต่อ)
            </button>
          </div>
          <p className="text-[11px] text-gray-400 mt-3 text-center leading-relaxed">
            ระบบจะเพิ่มรอบถัดไปให้ทันที — เมื่อครบเวลาพักจะมีเสียงแจ้งเตือน<br />
            ให้เข้ารับบริการและเลือกเวลานึ่ง 2, 10 หรือ 15 นาที
          </p>
        </div>
      </div>
    </div>
  );
}

function AssessmentModal({ session, onClose, onSaved }: { session: Session; onClose: () => void; onSaved: () => void }) {
  const { user } = useAuth();
  const [list, setList] = useState<Assessment[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewing, setViewing] = useState<Assessment | null>(null);
  const [staff, setStaff] = useState<{ id: number; name: string }[]>([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  const [complaint, setComplaint] = useState("");
  const [temp, setTemp] = useState("");
  const [chronic, setChronic] = useState("");
  const [bpBefore, setBpBefore] = useState("");
  const [bpAfter, setBpAfter] = useState("");
  const [answers, setAnswers] = useState<string[]>(Array(9).fill(""));
  const [opinion, setOpinion] = useState("");       // ความเห็นแพทย์: ใช้บริการอบสมุนไพรได้ไหม (เฉพาะประเมินครั้งที่ 1)
  const [opinionNote, setOpinionNote] = useState("");
  const [providerName, setProviderName] = useState("");
  const [patientSig, setPatientSig] = useState<string | null>(null);
  const [providerSig, setProviderSig] = useState<string | null>(null);
  const [sigKey, setSigKey] = useState(0); // เปลี่ยนค่า = reset canvas ลายเซ็นหลังบันทึก
  const [provSigKey, setProvSigKey] = useState(0); // reset เฉพาะลายเซ็นแพทย์เมื่อเปลี่ยนชื่อ

  const nextSeq = Math.min(list.length + 1, 4);
  const canAdd = list.length < 4;
  // ลายเซ็นเซ็นครั้งเดียวใช้ได้ทุกการประเมิน — ถ้ามีการประเมินก่อนหน้าที่เซ็นแล้ว ให้ใช้ลายเซ็นเดิม
  const prevSigned = [...list].reverse().find(a => a.patient_signature && a.provider_signature) || null;

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/herb-room/assessments?session_id=${session.id}`);
      const d = await res.json();
      if (d?.success) setList(d.assessments || []);
    } catch { /* ignore */ }
    finally { setLoading(false); }
  }, [session.id]);

  useEffect(() => {
    load();
    fetch("/api/med-staff").then(r => r.json()).then(d => {
      if (d?.success) setStaff((d.staff || []).filter((s: any) => Number(s.role_id) === 0).map((s: any) => ({ id: s.id, name: s.name })));
    }).catch(() => {});
  }, [load]);

  const save = async () => {
    if (!prevSigned) {
      if (!patientSig) { setMsg("กรุณาให้ผู้รับบริการลงลายมือชื่อ"); return; }
      if (!providerSig || !providerName) { setMsg("กรุณาเลือกชื่อแพทย์/ผู้ให้บริการและลงลายมือชื่อ"); return; }
    }
    const unanswered = answers.filter(a => !a).length;
    if (unanswered > 0 && !confirm(`ยังมีคำถาม ${unanswered} ข้อที่ไม่ได้ตอบ — บันทึกต่อหรือไม่?`)) return;
    setSaving(true); setMsg("");
    try {
      const res = await fetch("/api/herb-room/assessments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: session.id,
          chief_complaint: complaint,
          temperature: temp,
          chronic_disease: chronic,
          bp_before: bpBefore,
          bp_after: bpAfter,
          answers: [...answers, opinion, opinionNote],
          patient_signature: patientSig,
          provider_signature: providerSig,
          provider_name: providerName || prevSigned?.provider_name || "",
          created_by: user?.name || "",
        }),
      });
      const d = await res.json();
      if (d?.success) {
        setMsg(`บันทึกแบบประเมินครั้งที่ ${d.seq} เรียบร้อย`);
        setComplaint(""); setTemp(""); setChronic(""); setBpBefore(""); setBpAfter("");
        setAnswers(Array(9).fill("")); setProviderName(""); setPatientSig(null); setProviderSig(null);
        setOpinion(""); setOpinionNote("");
        setSigKey(k => k + 1);
        await load();
        onSaved();
      } else setMsg(d?.message || "บันทึกไม่สำเร็จ");
    } catch { setMsg("เกิดข้อผิดพลาดในการเชื่อมต่อ"); }
    finally { setSaving(false); }
  };

  const parsedAnswers = (a: Assessment) => {
    try { const v = JSON.parse(a.answers || "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
  };

  return (
    <div className="fixed inset-0 z-[900] bg-black/50 flex items-center justify-center p-3" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="sticky top-0 bg-gradient-to-r from-emerald-600 to-teal-600 px-5 py-4 flex items-center justify-between rounded-t-2xl">
          <div>
            <div className="text-white font-extrabold flex items-center gap-2"><FileSignature className="w-5 h-5" /> แบบประเมินก่อน/หลังบริการ</div>
            <div className="text-emerald-100 text-xs mt-0.5">{session.patient_name} · HN: {session.hn || "-"} · {formatThaiDate(session.service_date)}</div>
          </div>
          <button onClick={onClose} className="text-white/80 hover:text-white text-xl leading-none">×</button>
        </div>

        <div className="p-5">
          {/* รายการที่ประเมินแล้ว */}
          {loading ? (
            <div className="flex justify-center py-6"><Loader2 className="w-6 h-6 animate-spin text-emerald-600" /></div>
          ) : list.length > 0 && !viewing ? (
            <div className="mb-4">
              <div className="text-xs font-bold text-gray-500 mb-2">บันทึกการประเมินแล้ว ({list.length}/4)</div>
              <div className="flex flex-wrap gap-2">
                {list.map(a => (
                  <button key={a.id} onClick={() => setViewing(a)}
                    className="px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-semibold hover:bg-emerald-100">
                    ครั้งที่ {a.seq} · {a.created_at}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {/* สรุปสถิติ: นับจำนวน "ใช่" ของแต่ละข้อย่อยตามการประเมินที่มี */}
          {list.length > 0 && !viewing && (() => {
            const denom = list.length;
            const stats = ASSESS_QUESTIONS.map((q, qi) => ({
              q, qi,
              yes: list.reduce((n, a) => n + (parsedAnswers(a)[qi] === "yes" ? 1 : 0), 0),
            }));
            const totalYes = stats.reduce((n, s) => n + s.yes, 0);
            return (
              <div className="mb-4 bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="flex items-center justify-between mb-2">
                  <div className="text-xs font-extrabold text-slate-700">สรุปสถิติการประเมิน</div>
                  <div className="text-xs text-slate-500">ประเมินแล้ว {denom}/4 ครั้ง · พบอาการเสี่ยงรวม {totalYes} ครั้ง</div>
                </div>
                <div className="space-y-1.5">
                  {stats.map(s => (
                    <div key={s.qi} className="flex items-center gap-2 text-[11px]">
                      <span className="w-4 text-slate-400 font-bold shrink-0">{s.qi + 1}</span>
                      <span className="flex-1 text-slate-600 leading-tight">{s.q}</span>
                      <div className="w-20 sm:w-28 h-2 bg-slate-200 rounded-full overflow-hidden shrink-0">
                        <div className={`h-full rounded-full ${s.yes > 0 ? "bg-red-500" : "bg-emerald-400"}`}
                          style={{ width: `${(s.yes / denom) * 100}%` }} />
                      </div>
                      <span className={`w-10 text-right font-bold shrink-0 ${s.yes > 0 ? "text-red-600" : "text-emerald-600"}`}>
                        {s.yes}/{denom}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          {viewing ? (
            /* ---- ดูย้อนหลัง (readonly) ---- */
            <div>
              <button onClick={() => setViewing(null)} className="mb-3 text-sm text-emerald-700 font-semibold hover:underline">← กลับไปบันทึกการประเมิน</button>
              <div className="bg-gray-50 rounded-xl p-4 text-sm space-y-2">
                <div className="font-bold text-emerald-800">{ASSESS_LABELS[viewing.seq - 1] || `ประเมินครั้งที่ ${viewing.seq}`}</div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-gray-700">
                  <div>ชื่อ-สกุล: <b>{viewing.patient_name}</b></div>
                  <div>วันที่รับบริการ: <b>{formatThaiDate(viewing.service_date)}</b></div>
                  <div className="col-span-2">อาการสำคัญ: {viewing.chief_complaint || "-"}</div>
                  <div>อุณหภูมิร่างกาย: {viewing.temperature || "-"}</div>
                  <div>โรคประจำตัว: {viewing.chronic_disease || "-"}</div>
                  <div>ความดันก่อน: {viewing.bp_before || "-"}</div>
                  <div>ความดันหลัง: {viewing.bp_after || "-"}</div>
                </div>
                <div className="mt-2 space-y-1">
                  {ASSESS_QUESTIONS.map((q, i) => {
                    const v = parsedAnswers(viewing)[i];
                    return (
                      <div key={i} className="flex items-start gap-2 text-xs">
                        <span className={`mt-0.5 px-1.5 py-0.5 rounded font-bold shrink-0 ${v === "yes" ? "bg-red-100 text-red-700" : v === "no" ? "bg-emerald-100 text-emerald-700" : "bg-gray-200 text-gray-500"}`}>
                          {v === "yes" ? "ใช่" : v === "no" ? "ไม่ใช่" : "-"}
                        </span>
                        <span className="text-gray-700">{i + 1}. {q}</span>
                      </div>
                    );
                  })}
                </div>
                {(() => {
                  const ov = parsedAnswers(viewing)[9];
                  const note = parsedAnswers(viewing)[10];
                  if (!ov && !note) return null;
                  return (
                    <div className="mt-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-xs">
                      <span className="font-extrabold text-amber-800">ความเห็นของแพทย์แผนไทย — สามารถใช้บริการอบสมุนไพรได้หรือไม่: </span>
                      <span className={`font-bold ${ov === "yes" ? "text-emerald-700" : ov === "no" ? "text-red-600" : "text-gray-500"}`}>
                        {ov === "yes" ? "ใช้บริการได้" : ov === "no" ? "ใช้บริการไม่ได้" : "ไม่ระบุ"}
                      </span>
                      {note ? <div className="text-gray-600 mt-1">ความเห็น: {note}</div> : null}
                    </div>
                  );
                })()}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                  <div><div className="text-xs font-bold text-teal-700 mb-1">ลายเซ็นผู้รับบริการ (ผู้ป่วย/คนไข้)</div>
                    {viewing.patient_signature ? <img src={viewing.patient_signature} className="h-24 bg-white border border-teal-200 rounded-lg" alt="patient sig" /> : <div className="text-xs text-gray-400">ไม่มี</div>}
                    <div className="text-xs text-teal-700 font-semibold mt-1">ลงชื่อ: {viewing.patient_name}</div></div>
                  <div><div className="text-xs font-bold text-indigo-700 mb-1">ลายเซ็นแพทย์ผู้ประเมิน (ผู้ให้บริการ){viewing.provider_name ? ` — ${viewing.provider_name}` : ""}</div>
                    {viewing.provider_signature ? <img src={viewing.provider_signature} className="h-24 bg-white border border-indigo-200 rounded-lg" alt="provider sig" /> : <div className="text-xs text-gray-400">ไม่มี</div>}
                    <div className="text-xs text-indigo-700 font-semibold mt-1">ลงชื่อ: {viewing.provider_name || "-"}</div></div>
                </div>
                <div className="text-xs text-gray-400">บันทึกโดย {viewing.created_by || "-"} · {viewing.created_at}</div>
              </div>
            </div>
          ) : canAdd ? (
            /* ---- ฟอร์มประเมินครั้งถัดไป ---- */
            <div className="space-y-4">
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 text-sm font-bold text-emerald-800">
                {ASSESS_LABELS[nextSeq - 1]}
              </div>

              {/* ส่วนที่ 1: ข้อมูลทั่วไป */}
              <div>
                <div className="text-sm font-extrabold text-gray-800 mb-2 border-b pb-1">ส่วนที่ 1: ข้อมูลทั่วไป</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 mb-1">ชื่อ-สกุล</label>
                    <input value={session.patient_name} disabled className="w-full border border-gray-200 bg-gray-50 rounded-lg px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 mb-1">วันที่รับบริการ</label>
                    <input value={formatThaiDate(session.service_date)} disabled className="w-full border border-gray-200 bg-gray-50 rounded-lg px-3 py-2 text-sm" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-gray-500 mb-1">อาการสำคัญ</label>
                    <input value={complaint} onChange={e => setComplaint(e.target.value)} placeholder="เช่น ปวดเมื่อยกล้ามเนื้อ หลัง ปวดศีรษะ" className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 mb-1">อุณหภูมิร่างกาย (°C)</label>
                    <input value={temp} onChange={e => setTemp(e.target.value)} placeholder="เช่น 36.5" className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 mb-1">โรคประจำตัว</label>
                    <input value={chronic} onChange={e => setChronic(e.target.value)} placeholder="เช่น ความดันโลหิต เบาหวาน" className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 mb-1">ความดันโลหิต ก่อนรับบริการ</label>
                    <input value={bpBefore} onChange={e => setBpBefore(e.target.value)} placeholder="เช่น 120/80" className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 mb-1">ความดันโลหิต หลังรับบริการ</label>
                    <input value={bpAfter} onChange={e => setBpAfter(e.target.value)} placeholder="เช่น 120/80" className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                </div>
              </div>

              {/* ส่วนที่ 2: คำถามประเมินอาการ */}
              <div>
                <div className="text-sm font-extrabold text-gray-800 mb-2 border-b pb-1 flex flex-wrap items-center justify-between gap-2">
                  <span>การประเมินอาการ (ตอบ ใช่ / ไม่ใช่ ทุกข้อ)</span>
                  <span className="flex gap-1.5">
                    <button type="button" onClick={() => setAnswers(Array(9).fill("yes"))} title="เลือก ใช่ ทั้งหมด"
                      className="p-1.5 rounded-lg bg-red-500 text-white hover:bg-red-600 transition"><CheckCheck className="w-4 h-4" /></button>
                    <button type="button" onClick={() => setAnswers(Array(9).fill("no"))} title="เลือก ไม่ใช่ ทั้งหมด"
                      className="p-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition"><CircleX className="w-4 h-4" /></button>
                    <button type="button" onClick={() => setAnswers(Array(9).fill(""))} title="ล้างคำตอบทั้งหมด"
                      className="p-1.5 rounded-lg bg-gray-400 text-white hover:bg-gray-500 transition"><Eraser className="w-4 h-4" /></button>
                  </span>
                </div>
                <div className="space-y-2">
                  {ASSESS_QUESTIONS.map((q, i) => (
                    <div key={i} className="flex items-start gap-3 bg-gray-50 rounded-lg px-3 py-2">
                      <span className="text-xs font-bold text-gray-500 w-5 pt-1 shrink-0">{i + 1}.</span>
                      <span className="flex-1 text-sm text-gray-700 pt-1">{q}</span>
                      <div className="flex gap-1.5 shrink-0">
                        {([["yes", Check, "bg-red-500", "hover:bg-red-600"], ["no", XIcon, "bg-emerald-600", "hover:bg-emerald-700"]] as const).map(([v, Icon, activeCls, hoverCls]) => {
                          const active = answers[i] === v;
                          return (
                            <button key={v} type="button" title={v === "yes" ? "ใช่ (กดซ้ำเพื่อล้าง)" : "ไม่ใช่ (กดซ้ำเพื่อล้าง)"}
                              onClick={() => setAnswers(prev => { const n = [...prev]; n[i] = active ? "" : v; return n; })}
                              className={`p-1.5 rounded-lg transition ${active ? `${activeCls} text-white ring-2 ring-offset-1 ring-gray-400` : `bg-gray-200 text-gray-400 ${hoverCls} hover:text-white`}`}>
                              <Icon className="w-4 h-4" />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* ความเห็นแพทย์แผนไทย — เฉพาะการประเมินครั้งที่ 1 */}
              {nextSeq === 1 && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
                  <div className="text-sm font-extrabold text-amber-800 mb-2">ความเห็นของแพทย์แผนไทย</div>
                  <div className="text-sm text-gray-700 mb-2">สามารถใช้บริการอบสมุนไพรได้หรือไม่</div>
                  <div className="flex gap-2 mb-2">
                    {([["yes", "ใช้บริการได้", Check, "bg-red-500", "hover:bg-red-600"], ["no", "ใช้บริการไม่ได้", XIcon, "bg-emerald-600", "hover:bg-emerald-700"]] as const).map(([v, label, Icon, activeCls, hoverCls]) => {
                      const active = opinion === v;
                      return (
                        <button key={v} type="button" title={label}
                          onClick={() => setOpinion(active ? "" : v)}
                          className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm font-bold transition ${active ? `${activeCls} text-white ring-2 ring-offset-1 ring-gray-400` : `bg-white border border-gray-300 text-gray-500 ${hoverCls} hover:text-white`}`}>
                          <Icon className="w-4 h-4" /> {label}
                        </button>
                      );
                    })}
                  </div>
                  <input value={opinionNote} onChange={e => setOpinionNote(e.target.value)}
                    placeholder="ความเห็นเพิ่มเติมของแพทย์ (ถ้ามี) เช่น เหตุผล/ข้อแนะนำ"
                    className="w-full border border-amber-200 bg-white rounded-lg px-3 py-2 text-sm" />
                </div>
              )}

              {/* ส่วนที่ 3: ลายเซ็น — เซ็นครั้งเดียวใช้ได้ทุกการประเมิน */}
              <div>
                <div className="text-sm font-extrabold text-gray-800 mb-2 border-b pb-1">การลงลายมือชื่อ</div>
                {prevSigned ? (
                  <div className="bg-teal-50 border border-teal-200 rounded-xl p-3">
                    <div className="text-xs font-bold text-teal-800 mb-2">
                      ใช้ลายเซ็นจากการประเมินครั้งที่ {prevSigned.seq} (เซ็นครั้งเดียวใช้ได้ทุกการประเมิน)
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <div className="text-xs font-bold text-teal-700 mb-1">ลายเซ็นผู้รับบริการ (ผู้ป่วย/คนไข้)</div>
                        <img src={prevSigned.patient_signature} className="h-20 bg-white border border-teal-200 rounded-lg" alt="patient sig" />
                        <div className="text-xs text-teal-700 font-semibold mt-1">ลงชื่อ: {prevSigned.patient_name}</div>
                      </div>
                      <div>
                        <div className="text-xs font-bold text-indigo-700 mb-1">ลายเซ็นแพทย์ผู้ประเมิน (ผู้ให้บริการ)</div>
                        <img src={prevSigned.provider_signature} className="h-20 bg-white border border-indigo-200 rounded-lg" alt="provider sig" />
                        <div className="text-xs text-indigo-700 font-semibold mt-1">ลงชื่อ: {prevSigned.provider_name || "-"}</div>
                      </div>
                    </div>
                  </div>
                ) : (
                <>
                <div className="mb-3">
                  <label className="block text-xs font-semibold text-gray-500 mb-1">เลือกแพทย์แผนไทยประยุกต์ (ผู้ประเมิน)</label>
                  <select value={providerName} onChange={e => {
                    setProviderName(e.target.value);
                    // เปลี่ยนแพทย์ → ล้างลายเซ็นผู้ให้บริการเดิมอัตโนมัติ
                    setProviderSig(null);
                    setProvSigKey(k => k + 1);
                  }}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white">
                    <option value="">-- เลือกชื่อ --</option>
                    {staff.map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
                  </select>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="rounded-xl border-2 border-teal-200 bg-teal-50/40 p-1">
                    <SignaturePad key={`p${sigKey}`} label="ลายเซ็นผู้รับบริการ (ผู้ป่วย/คนไข้)" onChange={setPatientSig} />
                    <div className="text-center text-xs text-teal-700 font-semibold pb-1">ลงชื่อ: {session.patient_name}</div>
                  </div>
                  <div className="rounded-xl border-2 border-indigo-200 bg-indigo-50/40 p-1">
                    {providerName ? (
                      <>
                        <SignaturePad key={`s${sigKey}-${provSigKey}`} label="ลายเซ็นแพทย์ผู้ประเมิน (ผู้ให้บริการ)" onChange={setProviderSig} />
                        <div className="text-center text-xs text-indigo-700 font-semibold pb-1">ลงชื่อ: {providerName}</div>
                      </>
                    ) : (
                      <div className="h-32 sm:h-36 flex items-center justify-center text-sm text-indigo-400 font-semibold">
                        เลือกชื่อแพทย์ก่อนจึงจะลงลายเซ็นได้
                      </div>
                    )}
                  </div>
                </div>
                </>
                )}
              </div>

              {msg && <div className="text-sm font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{msg}</div>}

              <button onClick={save} disabled={saving}
                className="w-full py-3 bg-emerald-600 text-white rounded-xl font-extrabold hover:bg-emerald-700 disabled:opacity-50 flex items-center justify-center gap-2">
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                บันทึกแบบประเมินครั้งที่ {nextSeq}
              </button>
            </div>
          ) : (
            <div className="text-center py-8 text-gray-500">
              <FileSignature className="w-10 h-10 text-gray-300 mx-auto mb-2" />
              ครบจำนวนแบบประเมิน 4 ครั้งแล้ว
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const POLL_MS = 30_000;

export default function HerbRoomPage() {
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";

  // dashboard state
  const [serviceDate, setServiceDate] = useState(todayTH());
  const [sessions, setSessions] = useState<Session[]>([]);
  const [summary, setSummary] = useState<{ today: { sessions: number; rounds: number }; month: { sessions: number; rounds: number }; all: { sessions: number; rounds: number } } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"dashboard" | "new">("dashboard");
  const [busyRound, setBusyRound] = useState<number | null>(null);

  // new-service form state
  const [keyword, setKeyword] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<PatientResult[]>([]);
  const [searched, setSearched] = useState(false);
  const [patient, setPatient] = useState<PatientResult | null>(null);
  const [serviceDateInput, setServiceDateInput] = useState(todayTH());
  const [entitlement, setEntitlement] = useState("paid");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [formOk, setFormOk] = useState("");

  // add-rounds / cancel UI state
  const [addRoundFor, setAddRoundFor] = useState<number | null>(null);
  // session ที่เปิดฟอร์มเพิ่มรอบจากสถานะ "ครบเวลาพัก" → เลือกเวลาแล้วเข้ารับบริการทันที (ไม่ต้องกดเข้าใช้อีกรอบ)
  const [restContinueFor, setRestContinueFor] = useState<number | null>(null);
  const [busySession, setBusySession] = useState<number | null>(null);
  const [expandedSessions, setExpandedSessions] = useState<Record<number, boolean>>({});
  const [dashPage, setDashPage] = useState(1);
  const [dashLimit, setDashLimit] = useState(10);
  const [assessFor, setAssessFor] = useState<Session | null>(null);
  const [restFor, setRestFor] = useState<Session | null>(null); // modal ถามรอบต่อไปหลัง finish
  // tick ทุก 1 วิ สำหรับ countdown เวลาบริการ/เวลาพัก (render เฉพาะตัวเลข ไม่กระทบ logic)
  const [nowMs, setNowMs] = useState(() => Date.now());

  // ---------- data ----------
  const fetchDashboard = useCallback(async (date: string) => {
    try {
      const res = await fetch(`/api/herb-room/dashboard?date=${date}`);
      const data = await res.json();
      if (data?.success) {
        setSessions(data.sessions || []);
        setSummary(data.summary || null);
        setError("");
      } else {
        setError(data?.message || "โหลดข้อมูลไม่สำเร็จ");
      }
    } catch {
      setError("เกิดข้อผิดพลาดในการเชื่อมต่อ");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    setLoading(true);
    fetchDashboard(serviceDate);
    const t = setInterval(() => fetchDashboard(serviceDate), POLL_MS);
    return () => clearInterval(t);
  }, [isAdmin, serviceDate, fetchDashboard]);

  // tick เวลาทุก 1 วินาที เพื่อให้ countdown เดิน (เฉพาะหน้า dashboard ที่แสดง countdown)
  useEffect(() => {
    if (tab !== "dashboard") return;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [tab]);

  // ---------- actions ----------
  // ล้างข้อความผลลัพธ์ทุกครั้งที่สลับแท็บ — กันข้อความ "บันทึกเรียบร้อยแล้ว" ค้างแสดงตอนเปิดฟอร์มใหม่
  useEffect(() => {
    setFormError("");
    setFormOk("");
  }, [tab]);

  const doSearch = async () => {
    const kw = keyword.trim();
    if (kw.length < 2) return;
    setSearching(true);
    setSearched(true);
    setFormError("");
    try {
      const res = await fetch(`/api/herb-room/patients?keyword=${encodeURIComponent(kw)}`);
      const data = await res.json();
      setResults(data?.success ? data.users : []);
      if (!data?.success) setFormError(data?.message || "ค้นหาไม่สำเร็จ");
    } catch {
      setFormError("เกิดข้อผิดพลาดในการค้นหา");
    } finally {
      setSearching(false);
    }
  };

  const selectPatient = (p: PatientResult) => {
    setPatient(p);
    setResults([]);
    setKeyword("");
    setSearched(false);
  };

  const saveSession = async () => {
    setFormError("");
    setFormOk("");
    if (!patient) { setFormError("กรุณาเลือกผู้รับบริการก่อน"); return; }
    // ✅ ห้ามบันทึกย้อนหลัง
    if (serviceDateInput < todayTH()) {
      setFormError("ไม่สามารถบันทึกบริการย้อนหลังได้");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/herb-room/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hn: patient.hn,
          patient_name: patient.name,
          id_card_number: patient.id_card_number,
          phone: patient.phone,
          entitlement,
          service_date: serviceDateInput,
          created_by: user?.name || "admin",
        }),
      });
      const data = await res.json();
      if (data?.success) {
        setFormOk("บันทึกบริการเรียบร้อยแล้ว");
        setPatient(null);
        setServiceDateInput(todayTH());
        setEntitlement("paid");
        setTab("dashboard");
        setServiceDate(serviceDateInput);
        window.dispatchEvent(new Event("herb-room-data-changed"));
        fetchDashboard(serviceDateInput);
      } else {
        setFormError(data?.message || "บันทึกไม่สำเร็จ");
      }
    } catch {
      setFormError("เกิดข้อผิดพลาดในการบันทึก");
    } finally {
      setSaving(false);
    }
  };

  const roundAction = async (roundId: number, action: "enter" | "finish" | "cancel" | "delete") => {
    const labels: Record<string, string> = { enter: "ยืนยันเข้าใช้บริการ", finish: "ยืนยันสิ้นสุดบริการ", cancel: "ยกเลิกรอบนี้", delete: "ลบรอบนี้ออกจากระบบ" };
    if ((action === "cancel" || action === "delete") && !confirm(`ยืนยัน${labels[action]}?`)) return;
    setBusyRound(roundId);
    try {
      const res = await fetch("/api/herb-room/rounds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ round_id: roundId, action }),
      });
      const data = await res.json();
      if (!data?.success) {
        alert(data?.message || "ดำเนินการไม่สำเร็จ");
      } else if (action === "finish") {
        // ถามต่อว่าต้องการอบสมุนไพรรอบต่อไปไหม (เฉพาะบริการวันนี้/อนาคตที่ยังไม่ยกเลิก)
        const sess = sessions.find(s => s.rounds.some(r => r.id === roundId));
        if (sess && (sess.status === "active" || sess.status === "completed") && sess.service_date >= todayTH()) {
          setRestFor(sess);
        }
      }
      window.dispatchEvent(new Event("herb-room-data-changed"));
      fetchDashboard(serviceDate);
    } catch {
      alert("เกิดข้อผิดพลาด");
    } finally {
      setBusyRound(null);
    }
  };

  // เลือกจาก modal หลัง finish: พัก 5/10 นาที / เพิ่มรอบทันที / ไม่ต้องการ
  const chooseRest = async (minutes: number | "now" | null) => {
    if (!restFor) return;
    if (minutes === "now") {
      setAddRoundFor(restFor.id); // เด้งไปเลือกเวลาอบ 10/15 นาทีเหมือนเดิม — เข้ารับบริการทันทีหลังเลือก
      setRestContinueFor(restFor.id);
      setRestFor(null);
      return;
    }
    setBusySession(restFor.id);
    try {
      // เลือกพัก 5/10 นาที → เพิ่มรอบล่วงหน้าเลย (รอเลือกเวลาอบตอนครบเวลา) แล้วค่อยตั้งเวลาพัก
      if (typeof minutes === "number" && minutes > 0) {
        const addRes = await fetch("/api/herb-room/rounds", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "add_rounds", session_id: restFor.id, pending: true, start_in_minutes: minutes }),
        });
        const addData = await addRes.json();
        if (!addData?.success) alert(addData?.message || "เพิ่มรอบไม่สำเร็จ");
      }
      const res = await fetch("/api/herb-room/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_rest", session_id: restFor.id, rest_minutes: minutes ?? 0 }),
      });
      const data = await res.json();
      if (!data?.success) alert(data?.message || "ตั้งเวลาพักไม่สำเร็จ");
      window.dispatchEvent(new Event("herb-room-data-changed"));
      fetchDashboard(serviceDate);
    } catch {
      alert("เกิดข้อผิดพลาด");
    } finally {
      setBusySession(null);
      setRestFor(null);
    }
  };

  // ยกเลิกเวลาพักคอย (กด x บนแถบแจ้งเตือนในการ์ด)
  const clearRest = async (sessionId: number) => {
    setBusySession(sessionId);
    try {
      const res = await fetch("/api/herb-room/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_rest", session_id: sessionId, rest_minutes: 0 }),
      });
      const data = await res.json();
      if (!data?.success) alert(data?.message || "ยกเลิกเวลาพักไม่สำเร็จ");
      window.dispatchEvent(new Event("herb-room-data-changed"));
      fetchDashboard(serviceDate);
    } catch {
      alert("เกิดข้อผิดพลาด");
    } finally {
      setBusySession(null);
    }
  };

  // เปิด/ปิดฟอร์มเพิ่มรอบ — ถ้าเปิดจากสถานะครบเวลาพัก จะล้าง rest_until (หยุดเสียง) และเข้ารับบริการทันทีหลังเลือกเวลา
  const toggleAddRound = (s: Session) => {
    const opening = addRoundFor !== s.id;
    setAddRoundFor(opening ? s.id : null);
    setRestContinueFor(opening && s.rest_due ? s.id : null);
    if (opening && s.rest_due) clearRest(s.id);
  };

  // เพิ่มรอบให้เซสชันเดิม — เวลาเริ่ม = ตอนนี้, เลือกอบ 10 หรือ 15 นาที
  // autoEnter=true (ต่อจากเวลาพัก/"เพิ่มรอบทันที") → รอบใหม่เข้ารับบริการทันที ไม่ต้องกด "เข้าใช้บริการ" ซ้ำ
  const addRound = async (sessionId: number, duration: 2 | 10 | 15, autoEnter = false) => {
    setBusySession(sessionId);
    try {
      const res = await fetch("/api/herb-room/rounds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "add_rounds", session_id: sessionId, duration, ...(autoEnter ? { auto_enter: true } : {}) }),
      });
      const data = await res.json();
      if (data?.success) {
        setAddRoundFor(null);
        setRestContinueFor(null);
        window.dispatchEvent(new Event("herb-room-data-changed"));
        fetchDashboard(serviceDate);
      } else {
        alert(data?.message || "เพิ่มรอบไม่สำเร็จ");
      }
    } catch {
      alert("เกิดข้อผิดพลาด");
    } finally {
      setBusySession(null);
    }
  };

  // เข้ารับบริการรอบที่ "รอเลือกเวลาอบ" (pending) — เลือก 10/15 นาทีแล้วเข้าใช้บริการทันที
  const enterWithDuration = async (roundId: number, duration: 2 | 10 | 15) => {
    setBusyRound(roundId);
    try {
      const res = await fetch("/api/herb-room/rounds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ round_id: roundId, action: "enter", duration }),
      });
      const data = await res.json();
      if (data?.success) {
        setAddRoundFor(null);
        setRestContinueFor(null);
        window.dispatchEvent(new Event("herb-room-data-changed"));
        fetchDashboard(serviceDate);
      } else {
        alert(data?.message || "เข้ารับบริการไม่สำเร็จ");
      }
    } catch {
      alert("เกิดข้อผิดพลาด");
    } finally {
      setBusyRound(null);
    }
  };

  // ยกเลิกการรับบริการประจำวัน (ยกเลิกทุกรอบที่ยังไม่จบด้วย)
  const cancelSession = async (sessionId: number, patientName: string) => {
    if (!confirm(`ยืนยันยกเลิกบริการของ "${patientName}" วันนี้?\nทุกรอบที่ยังไม่จบจะถูกยกเลิกด้วย`)) return;
    setBusySession(sessionId);
    try {
      const res = await fetch("/api/herb-room/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel", session_id: sessionId }),
      });
      const data = await res.json();
      if (!data?.success) alert(data?.message || "ยกเลิกไม่สำเร็จ");
      window.dispatchEvent(new Event("herb-room-data-changed"));
      fetchDashboard(serviceDate);
    } catch {
      alert("เกิดข้อผิดพลาด");
    } finally {
      setBusySession(null);
    }
  };

  // ลบข้อมูลการรับบริการที่ถูกยกเลิกแล้วออกจากระบบถาวร
  const deleteSession = async (sessionId: number, patientName: string) => {
    if (!confirm(`ยืนยันลบข้อมูลการรับบริการของ "${patientName}" ออกจากระบบถาวร?`)) return;
    setBusySession(sessionId);
    try {
      const res = await fetch("/api/herb-room/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", session_id: sessionId }),
      });
      const data = await res.json();
      if (!data?.success) alert(data?.message || "ลบไม่สำเร็จ");
      window.dispatchEvent(new Event("herb-room-data-changed"));
      fetchDashboard(serviceDate);
    } catch {
      alert("เกิดข้อผิดพลาด");
    } finally {
      setBusySession(null);
    }
  };

  // อัปเดตสิทธิการรักษาพยาบาลของเซสชัน
  const updateEntitlement = async (sessionId: number, value: string) => {
    setBusySession(sessionId);
    try {
      const res = await fetch("/api/herb-room/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update_entitlement", session_id: sessionId, entitlement: value }),
      });
      const data = await res.json();
      if (!data?.success) alert(data?.message || "อัปเดตสิทธิไม่สำเร็จ");
      window.dispatchEvent(new Event("herb-room-data-changed"));
      fetchDashboard(serviceDate);
    } catch {
      alert("เกิดข้อผิดพลาด");
    } finally {
      setBusySession(null);
    }
  };

  const shiftDate = (days: number) => {
    const d = new Date(serviceDate + "T00:00:00");
    d.setDate(d.getDate() + days);
    setServiceDate(toISODate(d));
    setDashPage(1);
  };

  // นับ alert ทั้งหมด (admin ทุกคนได้ยินแจ้งเตือน ไม่จำกัดเฉพาะผู้บันทึก)
  // นับเฉพาะ alert ของเซสชันที่ admin ปัจจุบันเป็นผู้บันทึก — เสียง/beep จะดังเฉพาะคนนี้
  const alertCount = useMemo(
    () => sessions.reduce((n, s) =>
      n + (s.created_by && s.created_by === user?.name
        ? s.rounds.filter(r => r.alert).length
        : 0), 0),
    [sessions, user?.name]
  );

  // สรุปสิ่งที่ต้องดำเนินการวันนี้ — แสดงเป็น chips เหนือรายการ
  const dashStats = useMemo(() => {
    let enter = 0, service = 0, due = 0, rest = 0;
    for (const s of sessions) {
      if (s.rest_due) rest++;
      for (const r of s.rounds) {
        // รอบ "รอเลือกเวลาอบ" (planned_out=planned_in) นับรวมใน rest ไม่ใช่รอเข้า/ครบเวลา
        const isPending = r.status === "scheduled" && r.planned_in === r.planned_out;
        if (r.status === "scheduled" && !isPending) enter++;
        else if (r.status === "in_service") service++;
        if (r.alert === "due_out" && !isPending) due++;
      }
    }
    return { enter, service, due, rest };
  }, [sessions]);

  // คิว "รอเข้ารอบต่อไป" — session ที่ตั้งเวลาพักไว้ เรียงตามเวลาที่ครบก่อนขึ้นก่อน
  const restQueue = useMemo(
    () => sessions
      .filter(s => s.rest_until && (s.status === "active" || s.status === "completed") && s.service_date >= todayTH())
      .sort((a, b) => String(a.rest_until).localeCompare(String(b.rest_until))),
    [sessions]
  );

  // ---------- เสียงแจ้งเตือน: ย้ายไป HerbRoomAlerter (global, ดังขึ้น 30%, ดังทุกหน้า) ----------
  // dashboard: รอบที่ใกล้สิ้นสุดขึ้นก่อน (pending rounds เรียงตาม planned_out ใกล้สุด→ไกลสุด) ที่เหลือใหม่→เก่า + pagination ฝั่ง client
  const sortedSessions = useMemo(() => {
    const nextOut = (s: Session) => {
      const pending = s.rounds.filter(r => r.status === "scheduled" || r.status === "in_service");
      return pending.length ? Math.min(...pending.map(r => timeToMinutes(r.planned_out))) : Infinity;
    };
    return [...sessions].sort((a, b) => {
      const na = nextOut(a), nb = nextOut(b);
      if (na !== nb) return na - nb;
      return String(b.created_at).localeCompare(String(a.created_at));
    });
  }, [sessions]);
  const dashTotalPages = Math.max(1, Math.ceil(sortedSessions.length / dashLimit));
  const safeDashPage = Math.min(dashPage, dashTotalPages);
  const pagedSessions = sortedSessions.slice((safeDashPage - 1) * dashLimit, safeDashPage * dashLimit);

  // ---------- guards ----------
  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center p-4">
        <div className="bg-white rounded-xl shadow p-8 text-center max-w-md">
          <AlertTriangle className="w-12 h-12 text-amber-500 mx-auto mb-4" />
          <h1 className="text-xl font-bold text-gray-800 mb-2">ไม่มีสิทธิ์เข้าถึง</h1>
          <p className="text-gray-600 mb-4">หน้านี้สำหรับ Admin เท่านั้น</p>
          <button onClick={() => router.push("/")} className="px-4 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700">
            กลับหน้าหลัก
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-100">
      <div className="max-w-5xl mx-auto px-3 py-6 pt-20">
        {/* header */}
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Leaf className="w-6 h-6 text-emerald-600" />
            <h1 className="text-xl sm:text-2xl font-bold text-gray-800">บริการห้องอบสมุนไพร</h1>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => router.push("/herb-room/report")}
              className="px-3 py-1.5 bg-white border border-emerald-300 text-emerald-700 rounded-lg text-sm font-semibold hover:bg-emerald-50 flex items-center gap-1"
            >
              <BarChart3 className="w-4 h-4" /> รายงาน
            </button>
            {alertCount > 0 && (
              <div className="flex items-center gap-1.5 px-3 py-1.5 bg-red-600 text-white rounded-full text-sm font-semibold animate-pulse">
                <BellRing className="w-4 h-4" />
                {alertCount} รายการต้องดำเนินการ
              </div>
            )}
          </div>
        </div>

        {/* tabs */}
        <div className="flex gap-2 mb-4">
          <button
            onClick={() => setTab("dashboard")}
            className={`px-4 py-2 rounded-lg font-semibold text-sm transition ${
              tab === "dashboard" ? "bg-emerald-600 text-white" : "bg-white text-gray-700 hover:bg-gray-200"
            }`}
          >
            สถานะประจำวัน
          </button>
          <button
            onClick={() => setTab("new")}
            className={`px-4 py-2 rounded-lg font-semibold text-sm transition flex items-center gap-1 ${
              tab === "new" ? "bg-emerald-600 text-white" : "bg-white text-gray-700 hover:bg-gray-200"
            }`}
          >
            <Plus className="w-4 h-4" /> บันทึกบริการใหม่
          </button>
        </div>

        {/* ================= NEW SERVICE FORM ================= */}
        {tab === "new" && (
          <div className="bg-white rounded-xl shadow p-4 sm:p-6 space-y-4">
            {/* step 1: patient search */}
            <div>
              <h2 className="font-semibold text-gray-800 mb-2 flex items-center gap-1">
                <Search className="w-4 h-4" /> 1. ค้นหาผู้รับบริการ (HN / บัตรประชาชน / ชื่อ-สกุล / เบอร์โทร)
              </h2>
              {patient ? (
                <div className="flex items-center justify-between bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-3">
                  <div>
                    <div className="font-semibold text-gray-800">{patient.name}</div>
                    <div className="text-xs text-gray-500">
                      HN: {patient.hn || "-"} {patient.id_card_number ? `· บัตร: ${patient.id_card_number}` : ""} {patient.phone ? `· ${patient.phone}` : ""}
                    </div>
                  </div>
                  <button onClick={() => setPatient(null)} className="text-red-500 hover:text-red-700" title="เปลี่ยนผู้รับบริการ">
                    <X className="w-5 h-5" />
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex gap-2">
                    <input
                      value={keyword}
                      onChange={e => setKeyword(e.target.value)}
                      onKeyDown={e => e.key === "Enter" && doSearch()}
                      placeholder="พิมพ์ HN / เลขบัตร / ชื่อ-สกุล / เบอร์โทร"
                      className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
                    />
                    <button
                      onClick={doSearch}
                      disabled={searching || keyword.trim().length < 2}
                      className="px-4 py-2 bg-emerald-600 text-white rounded-lg text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-1"
                    >
                      {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                      ค้นหา
                    </button>
                  </div>
                  {searched && results.length === 0 && !searching && (
                    <p className="text-sm text-gray-500 mt-2">ไม่พบผู้รับบริการที่ตรงกับคำค้น</p>
                  )}
                  {results.length > 0 && (
                    <div className="mt-2 border border-gray-200 rounded-lg divide-y max-h-64 overflow-y-auto">
                      {results.map((p, i) => (
                        <button
                          key={i}
                          onClick={() => selectPatient(p)}
                          className="w-full text-left px-3 py-2 hover:bg-emerald-50 text-sm flex justify-between items-center"
                        >
                          <span className="font-medium text-gray-800">{p.name}</span>
                          <span className="text-xs text-gray-500">
                            HN: {p.hn || "-"} {p.id_card_number ? `· บัตร: ${p.id_card_number}` : ""}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* step 2: วันที่ให้บริการ — บันทึกแค่ผู้รับบริการ รอบเพิ่มทีหลัง */}
            <div>
              <h2 className="font-semibold text-gray-800 mb-2 flex items-center gap-1">
                <Clock className="w-4 h-4" /> 2. วันที่ให้บริการ
              </h2>
              <div className="flex items-center gap-3 flex-wrap">
                <label className="text-sm text-gray-600 flex items-center gap-1">
                  วันที่:
                  <input
                    type="date"
                    value={serviceDateInput}
                    min={todayTH()}
                    onChange={e => setServiceDateInput(e.target.value)}
                    className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm"
                  />
                </label>
                <span className="text-xs text-gray-400">รอบการอบสมุนไพรเพิ่มได้ภายหลังที่หน้าสถานะประจำวัน</span>
              </div>
            </div>

            {/* step 3: สิทธิการรักษาพยาบาล */}
            <div>
              <h2 className="font-semibold text-gray-800 mb-2 flex items-center gap-1">
                <UserCheck className="w-4 h-4" /> 3. สิทธิการรักษาพยาบาล
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {ENTITLEMENT_OPTIONS.map(opt => (
                  <label
                    key={opt.value}
                    className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border cursor-pointer text-sm font-semibold transition ${
                      entitlement === opt.value
                        ? "border-emerald-500 bg-emerald-50 text-emerald-800"
                        : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                    }`}
                  >
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${opt.dot}`} />
                    <input
                      type="radio"
                      name="entitlement"
                      value={opt.value}
                      checked={entitlement === opt.value}
                      onChange={e => setEntitlement(e.target.value)}
                      className="accent-emerald-600"
                    />
                    {opt.label}
                  </label>
                ))}
              </div>
            </div>

            {formError && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">{formError}</p>}
            {formOk && <p className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-3 py-2">{formOk}</p>}

            <button
              onClick={saveSession}
              disabled={saving || !patient}
              className="w-full py-3 bg-emerald-600 text-white rounded-lg font-semibold hover:bg-emerald-700 disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : <CheckCircle2 className="w-5 h-5" />}
              บันทึกบริการ
            </button>
            {!patient && <p className="text-xs text-gray-400 text-center">กรุณาเลือกผู้รับบริการก่อนบันทึก</p>}
          </div>
        )}

        {/* ================= DASHBOARD ================= */}
        {tab === "dashboard" && (
          <div>
            {/* date nav — แถบวันที่รูปแบบไทย โดดเด่น */}
            <div className="flex items-center justify-between mb-4 gap-2">
              <button onClick={() => shiftDate(-1)} className="p-2.5 bg-white rounded-xl shadow border border-gray-200 hover:bg-emerald-50 hover:border-emerald-300 transition shrink-0">
                <ChevronLeft className="w-5 h-5 text-emerald-700" />
              </button>
              <div className="flex-1 bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-500 rounded-2xl shadow-lg shadow-emerald-500/25 px-4 py-3 text-center">
                <div className="text-white/80 text-[11px] font-semibold uppercase tracking-widest">วันที่ให้บริการ</div>
                <div className="text-white font-extrabold text-base sm:text-xl leading-tight">{formatThaiDateLong(serviceDate)}</div>
                {serviceDate === todayTH() && (
                  <span className="inline-block mt-1 px-3 py-0.5 bg-white/20 text-white text-[11px] font-bold rounded-full border border-white/30">วันนี้</span>
                )}
              </div>
              <button onClick={() => shiftDate(1)} className="p-2.5 bg-white rounded-xl shadow border border-gray-200 hover:bg-emerald-50 hover:border-emerald-300 transition shrink-0">
                <ChevronRight className="w-5 h-5 text-emerald-700" />
              </button>
            </div>

            {/* summary cards: วันนี้ / เดือนนี้ / ทั้งหมด — สีต่างกันชัดเจน */}
            {summary && (
              <div className="grid grid-cols-3 gap-2 sm:gap-3 mb-4">
                {([
                  { label: "วันนี้", d: summary.today, icon: <Clock className="w-4 h-4 sm:w-5 sm:h-5" />, card: "bg-gradient-to-br from-emerald-500 to-teal-600" },
                  { label: "เดือนนี้", d: summary.month, icon: <BarChart3 className="w-4 h-4 sm:w-5 sm:h-5" />, card: "bg-gradient-to-br from-blue-500 to-indigo-600" },
                  { label: "ทั้งหมด", d: summary.all, icon: <Leaf className="w-4 h-4 sm:w-5 sm:h-5" />, card: "bg-gradient-to-br from-violet-500 to-purple-600" },
                ]).map(c => (
                  <div key={c.label} className={`${c.card} rounded-xl sm:rounded-2xl shadow-md sm:shadow-lg p-2.5 sm:p-4 text-white relative overflow-hidden`}>
                    <div className="absolute -right-2 -bottom-2 opacity-15 scale-75 sm:scale-100">{c.icon}</div>
                    <div className="flex items-center justify-between relative">
                      <span className="px-1.5 sm:px-2.5 py-0.5 rounded-full text-[9px] sm:text-[11px] font-bold bg-white/20 text-white">{c.label}</span>
                      <span className="opacity-80 hidden sm:inline">{c.icon}</span>
                    </div>
                    <div className="flex items-baseline gap-1 sm:gap-2 mt-1 sm:mt-2 relative">
                      <span className="text-xl sm:text-3xl font-black tracking-tight">{c.d.sessions}</span>
                      <span className="text-[9px] sm:text-xs font-semibold text-white/80">ผู้รับบริการ</span>
                    </div>
                    <div className="text-[10px] sm:text-sm font-medium text-white/85 mt-0.5 relative">{c.d.rounds} รอบ</div>
                  </div>
                ))}
              </div>
            )}

            {loading ? (
              <div className="flex justify-center py-16"><Loader2 className="w-8 h-8 animate-spin text-emerald-600" /></div>
            ) : error ? (
              <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm">{error}</div>
            ) : sessions.length === 0 ? (
              <div className="bg-white rounded-xl shadow p-10 text-center text-gray-500">
                ไม่มีรายการบริการในวันนี้
              </div>
            ) : (
              <div className="space-y-4">
                {/* แถบบนสุด: คิวรอเข้ารอบต่อไป (ครบเวลาขึ้นก่อน) — สถานะ + เวลาที่ต้องดำเนินการ */}
                {restQueue.length > 0 && (
                  <div className="bg-white rounded-xl shadow overflow-hidden border border-sky-200">
                    <div className="px-4 py-2 bg-sky-600 text-white text-xs font-bold flex items-center gap-2">
                      <Clock className="w-4 h-4" /> รอเข้ารับบริการรอบต่อไป ({restQueue.length})
                    </div>
                    <div className="divide-y divide-gray-100">
                      {restQueue.map(s => (
                        <div key={s.id} className={`px-4 py-2.5 flex flex-wrap items-center gap-2 text-sm ${s.rest_due ? "bg-emerald-50" : "bg-sky-50/60"}`}>
                          <UserCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span className="font-bold text-gray-800">{s.patient_name}</span>
                          <span className="text-xs text-gray-500">HN: {s.hn || "-"}</span>
                          {s.rest_due ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-600 text-white animate-pulse">
                              <BellRing className="w-3 h-3" /> ถึงเวลาเข้ารอบต่อไป — แจ้งเตือนแล้ว
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-sky-100 text-sky-800 border border-sky-300">
                              <Clock className="w-3 h-3" /> พัก {restTotalMinutes(s) ?? "-"} นาที · คงเหลือ {fmtCountdown(restRemainMs(s.rest_until || ""))}
                            </span>
                          )}
                          <button
                            onClick={() => toggleAddRound(s)}
                            disabled={busySession === s.id || addRoundFor === s.id}
                            title={addRoundFor === s.id ? "กรุณาเลือกเวลานึ่ง หรือกดปิดก่อน" : undefined}
                            className={`ml-auto px-3 py-1.5 rounded-lg text-xs font-bold text-white flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed ${
                              s.rest_due ? "bg-emerald-600 hover:bg-emerald-700 animate-pulse" : "bg-sky-600 hover:bg-sky-700"
                            }`}
                          >
                            {busySession === s.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserCheck className="w-3.5 h-3.5" />}
                            เข้ารับบริการรอบต่อไป
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {/* สรุปสิ่งที่ต้องดำเนินการ + legend สถานะรอบ */}
                {(dashStats.enter + dashStats.service + dashStats.due + dashStats.rest) > 0 && (
                  <div className="bg-white rounded-xl shadow px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                      <span className="text-gray-500 mr-1">ต้องดำเนินการ:</span>
                      {dashStats.enter > 0 && <span className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-700 border border-gray-300">รอเข้า {dashStats.enter}</span>}
                      {dashStats.service > 0 && <span className="px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 border border-orange-300">กำลังบริการ {dashStats.service}</span>}
                      {dashStats.due > 0 && <span className="px-2 py-0.5 rounded-full bg-red-600 text-white border border-red-700 animate-pulse">ครบเวลา {dashStats.due}</span>}
                      {dashStats.rest > 0 && <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">รอเพิ่มรอบ {dashStats.rest}</span>}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-400">
                      <span className="font-semibold text-gray-500">สถานะรอบ:</span>
                      <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-gray-400" />รอเข้า</span>
                      <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-orange-500" />กำลังให้บริการ</span>
                      <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" />เสร็จแล้ว</span>
                      <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-400" />ยกเลิก</span>
                    </div>
                  </div>
                )}
                {pagedSessions.map((s, sIdx) => {
                  // เลขลำดับเรียงจากมากไปน้อย — รายการใหม่สุดได้เลขสูงสุด คงที่ไม่ขยับ
                  const rowNo = sortedSessions.length - ((safeDashPage - 1) * dashLimit + sIdx);
                  const sb = sessionStatusBadge(s.status);
                  // admin ผู้บันทึกเท่านั้นที่ได้แจ้งเตือน (เสียง/กระพริบ) — ตรงกับเงื่อนไข alertCount
                  const isOwner = !!s.created_by && s.created_by === user?.name;
                  const roundsExpanded = !!expandedSessions[s.id];
                  const COLLAPSED_COUNT = 3;
                  const visibleRounds = roundsExpanded ? s.rounds : s.rounds.slice(0, COLLAPSED_COUNT);
                  return (
                    <div key={s.id} className={`bg-white rounded-xl shadow overflow-hidden border-l-4 ${
                      s.status === "active" ? "border-l-blue-500" : s.status === "completed" ? "border-l-emerald-500" : "border-l-gray-400"
                    }`}>
                      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="w-8 h-8 flex items-center justify-center bg-emerald-600 text-white font-extrabold rounded-full text-sm shadow-sm shrink-0">{rowNo}</span>
                          <div>
                          <div className="font-bold text-gray-800 flex items-center gap-2">
                            <UserCheck className="w-4 h-4 text-emerald-600" />
                            {s.patient_name}
                            {s.rounds.some(r => r.alert === "due_out") && (
                              <span className="relative inline-flex items-center justify-center w-6 h-6 rounded-full bg-red-600 text-white animate-pulse" title="มีรอบครบเวลาแล้ว">
                                <BellRing className="w-3.5 h-3.5" />
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-gray-500 mt-0.5">
                            HN: {s.hn || "-"} {s.id_card_number ? `· บัตร: ${s.id_card_number}` : ""} {s.phone ? `· ${s.phone}` : ""}
                            {" · "}{s.total_rounds} รอบ{ s.created_by ? ` · โดย ${s.created_by}` : ""}
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 text-xs">
                            <span className="text-gray-500">สิทธิ:</span>
                            {(s.status === "active" || s.status === "completed") && s.service_date >= todayTH() ? (
                              <select
                                value={s.entitlement || ""}
                                onChange={e => { if (e.target.value) updateEntitlement(s.id, e.target.value); }}
                                disabled={busySession === s.id}
                                className={`border rounded px-1.5 py-0.5 text-xs bg-white focus:outline-none focus:ring-2 disabled:opacity-50 ${entitlementSelectClass(s.entitlement)}`}
                              >
                                <option value="">เลือกสิทธิ</option>
                                {ENTITLEMENT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                              </select>
                            ) : (
                              <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${entitlementBadgeClass(s.entitlement)}`}>
                                {entitlementLabel(s.entitlement)}
                              </span>
                            )}
                          </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          {s.status === "cancelled" && (
                            <button
                              onClick={() => deleteSession(s.id, s.patient_name)}
                              disabled={busySession === s.id}
                              title="ลบข้อมูลการรับบริการนี้ออกจากระบบ"
                              className="px-3 py-1.5 border border-gray-300 text-gray-500 rounded-lg text-xs font-semibold hover:bg-red-50 hover:text-red-600 hover:border-red-300 disabled:opacity-50 flex items-center gap-1"
                            >
                              {busySession === s.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                              ลบข้อมูล
                            </button>
                          )}
                          {(() => {
                            // ระดับสีตามความคืบหน้าแบบประเมิน 0→4 (เทา → เขียวมรกตเข้ม = ครบ)
                            const ac = ["border-amber-400 text-amber-700 bg-amber-50 hover:bg-amber-100",
                              "border-emerald-200 text-emerald-600 bg-emerald-50 hover:bg-emerald-100",
                              "border-emerald-300 text-emerald-700 bg-emerald-100 hover:bg-emerald-200/60",
                              "border-emerald-500 text-emerald-800 bg-emerald-200/70 hover:bg-emerald-300/50",
                              "border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700"][Math.min(s.assessment_count || 0, 4)];
                            return (
                              <button
                                onClick={() => setAssessFor(s)}
                                className={`px-3 py-1.5 border rounded-lg text-xs font-semibold flex items-center gap-1 ${ac}`}
                                title="แบบประเมินก่อน/หลังบริการ"
                              >
                                <FileSignature className="w-3.5 h-3.5" />
                                ประเมิน {s.assessment_count || 0}/4
                              </button>
                            );
                          })()}
                          {(s.status === "active" || s.status === "completed") && s.service_date >= todayTH() && (
                            <>
                              <button
                                onClick={() => toggleAddRound(s)}
                                disabled={s.rounds.some(r => r.status === "in_service") || addRoundFor === s.id}
                                title={addRoundFor === s.id ? "กรุณาเลือกเวลานึ่ง หรือกดปิดก่อน" : s.rounds.some(r => r.status === "in_service") ? "กรุณายืนยันสิ้นสุดรอบที่กำลังให้บริการก่อน" : undefined}
                                className={`px-3 py-1.5 border border-emerald-600 text-emerald-700 rounded-lg text-xs font-semibold hover:bg-emerald-50 flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed ${s.rest_due ? "ring-2 ring-emerald-400 animate-pulse" : ""}`}
                              >
                                <UserCheck className="w-3.5 h-3.5" /> {s.rest_due ? "เข้ารับบริการรอบต่อไป" : "เพิ่มรอบ"}
                              </button>
                              <button
                                onClick={() => cancelSession(s.id, s.patient_name)}
                                disabled={busySession === s.id}
                                className="px-3 py-1.5 border border-red-400 text-red-600 rounded-lg text-xs font-semibold hover:bg-red-50 disabled:opacity-50"
                              >
                                {busySession === s.id ? <Loader2 className="w-3.5 h-3.5 animate-spin inline" /> : "ยกเลิกบริการ"}
                              </button>
                            </>
                          )}
                          <span className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${sb.cls}`}>{sb.text}</span>
                        </div>
                      </div>

                      {/* คำแนะนำขั้นตอนถัดไป — บอกชัดว่าตอนนี้ควรกดอะไร */}
                      {(() => {
                        const hint = nextStepHint(s);
                        if (!hint) return null;
                        return (
                          <div className="px-4 py-2 bg-blue-50/70 border-y border-blue-100 flex items-center gap-2 text-xs font-semibold text-blue-800">
                            <ChevronRight className="w-4 h-4 shrink-0" />
                            <span className="text-blue-500 font-bold shrink-0">ขั้นตอนถัดไป:</span>
                            <span>{hint}</span>
                          </div>
                        );
                      })()}

                      {/* แถบเวลาพักคอยก่อนเพิ่มรอบ — เสร็จเวลาจะเปลี่ยนเป็นสีเขียว + เสียงแจ้งเตือน */}
                      {s.rest_until && (s.status === "active" || s.status === "completed") && s.service_date >= todayTH() && (
                        <div className={`px-4 py-2 flex flex-wrap items-center gap-2 text-xs font-semibold border-y ${
                          s.rest_due
                            ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                            : "bg-sky-50 border-sky-100 text-sky-800"
                        }`}>
                          {s.rest_due ? (
                            <><BellRing className="w-4 h-4 animate-pulse" /> ถึงเวลาเข้ารอบต่อไป — กด "เพิ่มรอบ" เพื่อให้บริการ</>
                          ) : (
                            <><Clock className="w-4 h-4" /> พัก {restTotalMinutes(s) ?? "-"} นาที · คงเหลือ {fmtCountdown(restRemainMs(s.rest_until))}</>
                          )}
                          <button
                            onClick={() => clearRest(s.id)}
                            disabled={busySession === s.id}
                            title="ยกเลิกเวลาพัก"
                            className="ml-auto p-1 text-gray-400 hover:text-red-500 disabled:opacity-50"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      )}

                      {/* inline form เพิ่มรอบ — เลือกเวลาอบ 10/15 นาที (เวลาเริ่ม = ตอนนี้) */}
                      {addRoundFor === s.id && (() => {
                        // รอบ "รอเลือกเวลาอบ" ที่สร้างล่วงหน้าตอนตั้งเวลาพัก (planned_out = planned_in)
                        const pendingRound = s.rounds.find(r => r.status === "scheduled" && r.planned_in === r.planned_out);
                        // ต้องประเมินก่อนเพิ่มรอบ: รอบ 1-3 ใช้ประเมินครั้งที่ 1-3 ตามลำดับ (server บังคับอีกชั้น)
                        const needAssess = Math.min(s.rounds.length + 1, 3);
                        const lackAssess = false && (s.assessment_count || 0) < needAssess; // ⚠️ ชั่วคราว: ไม่บังคับประเมินก่อนเพิ่มรอบ (ทดสอบ)
                        return (
                        <div className="px-4 py-3 bg-emerald-50 border-y border-emerald-100 flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-emerald-800">
                            {restContinueFor === s.id || pendingRound ? "เข้ารับบริการ — เลือกเวลานึ่ง:" : "เพิ่มรอบใหม่ (เริ่มตอนนี้):"}
                          </span>
                          {lackAssess ? (
                            <span className="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-300 rounded-lg px-3 py-1.5">
                              ต้องบันทึกแบบประเมินก่อน (ประเมินแล้ว {s.assessment_count || 0}/{needAssess} ครั้ง)
                            </span>
                          ) : null}
                          {([2, 10, 15] as const).map(d => (
                            <button
                              key={d}
                              onClick={() => pendingRound ? enterWithDuration(pendingRound.id, d) : addRound(s.id, d, restContinueFor === s.id)}
                              disabled={busySession === s.id || busyRound === pendingRound?.id || lackAssess}
                              className="px-4 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50"
                            >
                              {busySession === s.id ? <Loader2 className="w-3.5 h-3.5 animate-spin inline" /> : `อบ ${d} นาที`}
                            </button>
                          ))}
                          <button onClick={() => { setAddRoundFor(null); setRestContinueFor(null); }} className="px-3 py-1.5 text-gray-500 text-xs hover:text-gray-700">ปิด</button>
                        </div>
                        );
                      })()}

                      <div className="border-t border-emerald-100 divide-y divide-emerald-100 bg-emerald-50/50">
                        {s.rounds.length === 0 && (
                          <div className="px-4 py-4 text-sm text-gray-400 text-center">ยังไม่มีรอบการให้บริการ — กด "เพิ่มรอบ" เพื่อเริ่ม</div>
                        )}
                        {visibleRounds.map(r => {
                          const rb = roundStatusBadge(r);
                          const hasAlert = !!r.alert && isOwner;
                          return (
                            <div key={r.id} className={`px-4 py-3 flex flex-wrap items-center gap-3 ${hasAlert ? "bg-amber-50" : ""} ${r.status === "cancelled" ? "opacity-60" : ""}`}>
                              <div className="w-14 text-sm font-bold text-gray-500">รอบ {r.round_no}</div>
                              <div className={`text-sm ${r.status === "cancelled" ? "line-through text-gray-400" : "text-gray-700"}`}>
                                <Clock className="w-3.5 h-3.5 inline mr-1 text-gray-400" />
                                {r.planned_in === r.planned_out
                                  ? <>รอเข้า {r.planned_in} <span className="text-[11px] text-sky-600 font-semibold">(ยังไม่ระบุเวลานึ่ง)</span></>
                                  : <>{r.planned_in} – {r.planned_out}</>}
                              </div>
                              {r.actual_in && (
                                <div className="text-xs text-gray-500">เข้า {r.actual_in}</div>
                              )}
                              {r.actual_out && (
                                <div className="text-xs text-gray-500">ออก {r.actual_out}</div>
                              )}
                              {/* countdown เวลาคงเหลือของรอบที่กำลังให้บริการ (เฉพาะวันนี้) */}
                              {r.status === "in_service" && (() => {
                                const remain = roundRemainMs(s.service_date, r.planned_out);
                                if (remain < 0) return null;
                                const urgent = remain <= 60_000;
                                return (
                                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold border ${
                                    urgent ? "bg-red-600 text-white border-red-700 animate-pulse" : "bg-sky-100 text-sky-800 border-sky-300"
                                  }`} title="เวลาคงเหลือจนถึงเวลาที่กำหนดให้ออก">
                                    <Clock className="w-3 h-3" /> เวลาคงเหลือ {fmtCountdown(remain)}
                                  </span>
                                );
                              })()}
                              <span className={`px-2 py-0.5 rounded-full text-xs font-semibold border ${rb.cls}`}>{rb.text}</span>
                              {/* badge ครบเวลา: กระพริบ+เสียงเฉพาะ admin ผู้บันทึก (isOwner) — คนอื่นเห็นปกติไม่กระพริบ กันเสียง/ภาพไม่ sync กัน */}
                              {r.alert === "due_out" && (isOwner ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-600 text-white animate-pulse shadow-sm">
                                  <BellRing className="w-3.5 h-3.5" /> ครบเวลาแล้ว
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-gray-200 text-gray-600 border border-gray-300">
                                  ครบเวลาแล้ว
                                </span>
                              ))}

                              <div className="ml-auto flex gap-2">
                                {r.status === "scheduled" && (
                                  <button
                                    // รอบ "รอเลือกเวลาอบ" (planned_out=planned_in) ต้องเลือก 10/15 นาทีก่อนเข้าใช้บริการ
                                    onClick={() => r.planned_in === r.planned_out ? toggleAddRound(s) : roundAction(r.id, "enter")}
                                    disabled={busyRound === r.id || (r.planned_in === r.planned_out && addRoundFor === s.id)}
                                    title={r.planned_in === r.planned_out && addRoundFor === s.id ? "กรุณาเลือกเวลานึ่ง หรือกดปิดก่อน" : "บันทึกเวลาที่ผู้รับบริการเข้าห้องอบ"}
                                    className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-1"
                                  >
                                    {busyRound === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserCheck className="w-3.5 h-3.5" />}
                                    เข้าใช้บริการ
                                  </button>
                                )}
                                {r.status === "in_service" && (
                                  <button
                                    onClick={() => roundAction(r.id, "finish")}
                                    disabled={busyRound === r.id}
                                    title="บันทึกเวลาที่ผู้รับบริการออกจากห้องอบ"
                                    className="px-3 py-1.5 bg-red-600 text-white rounded-lg text-xs font-semibold hover:bg-red-700 disabled:opacity-50 flex items-center gap-1"
                                  >
                                    {busyRound === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                                    สิ้นสุดบริการ
                                  </button>
                                )}
                                {(r.status === "scheduled" || r.status === "in_service") &&
                                 (s.status === "active" || s.status === "completed") && s.service_date >= todayTH() && (
                                  <button
                                    onClick={() => roundAction(r.id, "cancel")}
                                    disabled={busyRound === r.id}
                                    className="px-3 py-1.5 border border-red-300 text-red-600 rounded-lg text-xs font-semibold hover:bg-red-50 disabled:opacity-50"
                                  >
                                    ยกเลิกรอบ
                                  </button>
                                )}
                                {(s.status === "active" || s.status === "completed") && (
                                  r.status === "cancelled" ||
                                  ((r.status === "scheduled" || r.status === "finished") && s.service_date >= todayTH())
                                ) && (
                                  <button
                                    onClick={() => roundAction(r.id, "delete")}
                                    disabled={busyRound === r.id}
                                    title="ลบรอบนี้ออกจากระบบ"
                                    className="p-1.5 border border-gray-300 text-gray-500 rounded-lg hover:bg-red-50 hover:text-red-600 hover:border-red-300 disabled:opacity-50"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* ปุ่มย่อ/ขยายรอบเมื่อมีมากกว่า 3 รอบ */}
                      {s.rounds.length > COLLAPSED_COUNT && (
                        <button
                          onClick={() => setExpandedSessions(prev => ({ ...prev, [s.id]: !roundsExpanded }))}
                          className="w-full py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 border-t border-emerald-100 flex items-center justify-center gap-1"
                        >
                          {roundsExpanded ? (
                            <>ย่อรายการ <ChevronUp className="w-3.5 h-3.5" /></>
                          ) : (
                            <>แสดงทั้งหมด {s.rounds.length} รอบ <ChevronDown className="w-3.5 h-3.5" /></>
                          )}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {/* pagination รายการบริการ */}
            {sortedSessions.length > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-3 mt-4">
                <label className="text-xs text-gray-500 flex items-center gap-1">แสดง
                  <select value={dashLimit} onChange={e => { setDashLimit(Number(e.target.value)); setDashPage(1); }}
                    className="border border-gray-300 rounded-lg px-2 py-1 text-sm bg-white">
                    {[10, 20, 50].map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
                <button onClick={() => setDashPage(p => Math.max(1, p - 1))} disabled={safeDashPage <= 1}
                  className="px-3 py-1.5 bg-white border rounded-lg text-sm disabled:opacity-40">‹ ก่อนหน้า</button>
                <span className="text-sm text-gray-600">หน้า {safeDashPage} / {dashTotalPages} ({sortedSessions.length} รายการ)</span>
                <button onClick={() => setDashPage(p => Math.min(dashTotalPages, p + 1))} disabled={safeDashPage >= dashTotalPages}
                  className="px-3 py-1.5 bg-white border rounded-lg text-sm disabled:opacity-40">ถัดไป ›</button>
              </div>
            )}
            <p className="text-xs text-gray-400 text-center mt-4">อัปเดตอัตโนมัติทุก 30 วินาที</p>
          </div>
        )}
      </div>

      {restFor && (
        <RestModal
          session={restFor}
          busy={busySession === restFor.id}
          onChoose={chooseRest}
          onClose={() => setRestFor(null)}
        />
      )}

      {assessFor && (
        <AssessmentModal
          session={assessFor}
          onClose={() => setAssessFor(null)}
          onSaved={() => { fetchDashboard(serviceDate); window.dispatchEvent(new Event("herb-room-data-changed")); }}
        />
      )}
    </div>
  );
}
