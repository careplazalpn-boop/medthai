"use client";

import { useState, useEffect, useContext, useRef, useMemo, createContext } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Calendar as CalendarIcon,
  User as UserIcon,
  Clock,
  AlertCircle,
  AlertTriangle,
  UserCheck,
  UserX,
  Search,
  Loader2,
  Check,
  CheckCircle2,
  X,
  BedDouble,
  Users,
  CalendarCheck,
  CalendarX,
  ClipboardList,
  Activity
} from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";

// === Hook การนำทางจริง / Mock สำรองสำหรับ Preview ===
let useRouterHook: any;
try {
  useRouterHook = require("next/navigation").useRouter;
} catch (e) {
  useRouterHook = () => ({
    push: (path: string) => {
      if (typeof window !== "undefined") {
        console.log("นำทางไปยัง:", path);
        window.location.href = path;
      }
    },
    refresh: () => {},
  });
}

// === AuthContext ===
let AuthContext: any;
try {
  AuthContext = require("@/context/AuthContext").AuthContext;
} catch (e) {
  AuthContext = createContext({
    user: { name: "นายดุสิทธิ์ ไชยศรีหา", role: "admin", role_id: 909, isAdmin: true },
    logout: () => console.log("Logout triggered"),
  });
}

interface UserInfo {
  hn?: string;
  name: string;
  phone: string;
  id_card_number?: string;
}

interface BookingInfo {
  time_slot: string;
  name: string;
  hn?: string | null; 
  is_new_user_pending?: number | boolean; 
  has_confirmed_hn?: number | boolean; 
  bookedbyrole?: string;
  has_special_bed?: number | boolean;
  bed_name?: string;
  status?: string; 
}

interface Therapist {
  id: number;
  name: string;
  shortname?: string;
  therapist_type?: number;
}

interface MedStaff {
  id: number;
  name: string;
  role_id: number;
}

// 🌟 ฟังก์ชันคำนวณวันที่ (Local Time) ป้องกันปฏิทินค้าง
const getLocalDateStr = (addDays = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + addDays);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};
const MIN_DATE_STR = getLocalDateStr(0);
const MAX_DATE_STR = getLocalDateStr(30);

// 🎨 (UI เท่านั้น) แปลงวันที่เป็นข้อความภาษาไทยเพื่อแสดงผล
const formatThaiDateLabel = (value: string) => {
  if (!value) return "";
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return value;
  try {
    return new Date(y, m - 1, d).toLocaleDateString("th-TH", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  } catch {
    return value;
  }
};

export default function BookingPage() {
  const router = useRouterHook();
  const { user, logout } = (useContext(AuthContext) || {}) as { user: any; logout: () => void };
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);
  const isGuest = !user;
  // 🎨 (UI เท่านั้น) Admin เห็นการ์ดสถิติทั้งหมด / user ทั่วไปที่ login ไม่แสดงการ์ด / ไม่ login เห็นเฉพาะสรุปรายช่วงเวลา
  const isAdminView = !!user && (Number(user.role_id) === 909 || user.isAdmin === true);
  const isOwnStatsView = !!user && !isAdminView;

  const [idCardNumber, setIdCardNumber] = useState("");
  const [therapists, setTherapists] = useState<Therapist[]>([]);
  const [medStaff, setMedStaff] = useState<MedStaff[]>([]);
  const [timeSlots, setTimeSlots] = useState<string[]>([]);
  const [date, setDate] = useState("");
  const [selectedTherapist, setSelectedTherapist] = useState("");
  const [selectedTime, setSelectedTime] = useState("");
  const [bookedSlots, setBookedSlots] = useState<Record<string, BookingInfo[]>>({});
  const [disabledSlots, setDisabledSlots] = useState<Record<string, string[]>>({});
  const [showAlert, setShowAlert] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [clientHN, setClientHN] = useState("");
  const [clientName, setClientName] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [searchResults, setSearchResults] = useState<UserInfo[]>([]);
  const [dialogTherapist, setDialogTherapist] = useState<string>("");
  const [offTherapists, setOffTherapists] = useState<string[]>([]);
  const [togglingAll, setTogglingAll] = useState(false);
  // 📊 สถิติการปิด/เปิดบริการของหมอนวดแต่ละคน (จาก therapist_off_log)
  const [offStatsOpen, setOffStatsOpen] = useState(false);
  const [offStats, setOffStats] = useState<any[] | null>(null);
  const [offStatsLoading, setOffStatsLoading] = useState(false);
  const [offStatsFrom, setOffStatsFrom] = useState("");
  const [offStatsTo, setOffStatsTo] = useState("");
  const [addPatientDialog, setAddPatientDialog] = useState(false);
  const [noHN, setNoHN] = useState(false);
  const [hn, setHn] = useState("");
  const [patientPrefix, setPatientPrefix] = useState("");
  const [patientFirstName, setPatientFirstName] = useState("");
  const [patientLastName, setPatientLastName] = useState("");
  const [patientPhone, setPatientPhone] = useState("");

  // --- State สำหรับ Dashboard สรุปคิวแพทย์ทั่วไป ---
  const [generalStats, setGeneralStats] = useState({
    totalCapacity: 0,
    booked: 0,
    available: 0,
    disabled: 0
  });

  useEffect(() => {
    if (!showAlert) return;
    const timer = setTimeout(() => setShowAlert(false), 2000);
    return () => clearTimeout(timer);
  }, [showAlert]);

  useEffect(() => {
    const savedDate = localStorage.getItem("selectedDate");
    if (savedDate) {
      const today = new Date();
      const todayLocal = new Date(today.getFullYear(), today.getMonth(), today.getDate());
      const [year, month, day] = savedDate.split("-").map(Number);
      const selected = new Date(year, month - 1, day);

      if (selected.getTime() < todayLocal.getTime()) {
        localStorage.removeItem("selectedDate");
        setDate(getLocalDateStr(0));
      } else {
        setDate(savedDate);
      }
    } else {
      // เปิดครั้งแรก (ยังไม่เคยเลือกวันที่) → เริ่มที่วันนี้ ทุกสิทธิ์ (admin / user / guest)
      setDate(getLocalDateStr(0));
    }
  }, []);

  useEffect(() => {
    if (user) {
      setDialogTherapist(user.name);
    }
  }, [user]);

  useEffect(() => {
    fetch("/api/med-staff")
      .then(res => res.json())
      .then(data => {
        if (data?.success) {
          setMedStaff(data.staff);
        } else {
          setMedStaff([]);
        }
      })
      .catch(() => setMedStaff([]));
  }, []);

  useEffect(() => {
    if (user && medStaff.length > 0) {
      const matched = medStaff.find(
        s => s.role_id !== 0 && Number(s.role_id) === Number(user.role_id)
      );
      setDialogTherapist(matched ? matched.name : "");
    }
  }, [user?.role_id, medStaff]);

  useEffect(() => {
    const roleQuery = user ? `?role=${encodeURIComponent(user.role || "")}&role_id=${encodeURIComponent(user.role_id || "")}` : "";

    fetch(`/api/therapists${roleQuery}`)
      .then(res => res.json())
      .then(data => {
        if (data?.success) setTherapists(data.therapists);
      })
      .catch(() => {
        setTherapists([
          { id: 1, name: "นายดุสิทธิ์ ไชยศรีหา", therapist_type: 909 },
          { id: 2, name: "น.ส.พิมณ์วิไล สิงห์ชัย", therapist_type: 0 }
        ]);
      });          

    fetch("/api/time-slots")
      .then(res => res.json())
      .then(data => data?.success && setTimeSlots(data.timeSlots))
      .catch(() => {
        setTimeSlots([
          "8:00-9:30",
          "9:30-11:00",
          "11:00-12:30",
          "13:00-14:30",
          "14:30-16:00",
          "16:00-17:30"
        ]);
      });
  }, [user?.role, user?.role_id]);

  useEffect(() => {
    if (!date) {
      setBookedSlots({});
      setOffTherapists([]);
      setDisabledSlots({});
      setSelectedTherapist("");
      setSelectedTime("");
      return;
    }

    const roleQuery = user ? `&role=${encodeURIComponent(user.role || "")}&role_id=${encodeURIComponent(user.role_id || "")}` : "";

    // ✅ รวมเป็น request เดียว (include_off=1) — เดิมยิง /api/bookings และ /api/off-therapists แยกกัน
    //    2 requests ต่อการเปลี่ยนวันที่; API คืน offTherapists/disabledSlotsByTherapist ใน response เดียวกัน
    //    (ผลลัพธ์เหมือนเดิมทุกประการ รวมถึงกรณี error ที่ reset state ทั้ง 3 ตัวเหมือนเดิม)
    fetchWithLoading(`/api/bookings?date=${encodeURIComponent(date)}${roleQuery}&include_off=1`, data => {
      if (data?.success) {
        const grouped: Record<string, BookingInfo[]> = {};
        (data.bookings || []).forEach((b: any) => {
          if (!grouped[b.therapist]) grouped[b.therapist] = [];
          grouped[b.therapist].push({
            time_slot: b.time_slot,
            name: b.name,
            hn: b.hn,
            is_new_user_pending: b.is_new_user_pending,
            has_confirmed_hn: b.has_confirmed_hn,
            bookedbyrole: b.bookedbyrole,
            has_special_bed: b.has_special_bed,
            bed_name: b.bed_name,
            status: b.status
          });
        });
        setBookedSlots(grouped);
        setOffTherapists(data.offTherapists || []);
        setDisabledSlots(data.disabledSlotsByTherapist || {});
      } else {
        setBookedSlots({});
        setOffTherapists([]);
        setDisabledSlots({});
      }
    });
  }, [date, user?.role, user?.role_id]);

  // 🌟 Logic คำนวณสรุปข้อมูลแพทย์ทั่วไป
  useEffect(() => {
    if (!date || therapists.length === 0 || timeSlots.length === 0) return;

    let totalCap = 0;
    let totalBooked = 0;
    let totalDisabled = 0;
    let totalAvailable = 0;

    // กรองเฉพาะแพทย์ทั่วไป (therapist_type !== 1) 
    // (หากเงื่อนไขแพทย์พิเศษของคุณคือค่าอื่น ให้ปรับตรงนี้ครับ)
    const generalTherapists = therapists.filter(t => t.therapist_type !== 1);

    generalTherapists.forEach(t => {
      const disabledByT = disabledSlots[t.name] || [];
      const bookedByT = bookedSlots[t.name] || [];

      // Capacity เริ่มต้นคือจำนวน Time Slot ทั้งหมด (รวมคนที่ปิดทั้งวันด้วย)
      totalCap += timeSlots.length;

      // ✅ ปิดทั้งวัน → นับทุกช่วงเวลาเป็น "ปิดบริการ" (ก่อนหน้านี้ถูกข้าม → สถิติรวมเพี้ยน)
      if (offTherapists.includes(t.name)) {
        totalDisabled += timeSlots.length;
        return;
      }

      timeSlots.forEach(slot => {
        const isSlotDisabled = disabledByT.includes(slot);
        const isSlotBooked = bookedByT.some(b => b.time_slot === slot);

        if (isSlotDisabled) {
          totalDisabled += 1;
        } else if (isSlotBooked) {
          totalBooked += 1;
        } else {
          totalAvailable += 1;
        }
      });
    });

    setGeneralStats({
      totalCapacity: totalCap,
      booked: totalBooked,
      available: totalAvailable,
      disabled: totalDisabled
    });
  }, [date, therapists, timeSlots, bookedSlots, disabledSlots, offTherapists]);

  // 🌟 สรุปรายช่วงเวลา (เฉพาะแพทย์ทั่วไป therapist_type !== 1) — ใช้กับการ์ดด้านล่าง
  // capacity = จำนวนแพทย์ทั่วไปที่ยังไม่หยุดและช่วงเวลานั้นไม่ถูกปิด
  // booked   = จำนวนแพทย์ที่มีคิวจองในช่วงเวลานั้น
  const slotStats = useMemo(() => {
    const generalTherapists = therapists.filter(t => t.therapist_type !== 1);
    return timeSlots.map(slot => {
      let capacity = 0;
      let booked = 0;
      generalTherapists.forEach(t => {
        if (offTherapists.includes(t.name)) return;
        const disabled = disabledSlots[t.name] || [];
        if (disabled.includes(slot)) return;
        capacity += 1;
        if (bookedSlots[t.name]?.some(b => b.time_slot === slot)) booked += 1;
      });
      return { slot, capacity, booked, available: capacity - booked };
    });
  }, [timeSlots, therapists, bookedSlots, disabledSlots, offTherapists]);

  // map สถิติการปิดบริการตามชื่อหมอ (therapist_off_log เก็บด้วย therapist.name)
  const offStatMap = useMemo(() => {
    const m: Record<string, any> = {};
    (offStats || []).forEach((s: any) => { m[s.therapist_name] = s; });
    return m;
  }, [offStats]);

  // แถวสรุปสำหรับ modal: ทุกหมอ + จำนวนวันที่ปิด/ปิด slot (เรียงคนที่ปิดมากขึ้นก่อน)
  const offStatRows = useMemo(() => {
    return therapists
      .map(t => {
        const s = offStatMap[t.name] || {};
        const dayDates = Number(s.closed_days || 0);
        const slotUnits = Number(s.closed_slots || 0);
        return { t, dayDates, slotUnits, s };
      })
      .sort((a, b) => (b.dayDates + b.slotUnits) - (a.dayDates + a.slotUnits));
  }, [therapists, offStatMap]);

  // ผลรวมทั้งตารางสำหรับ footer "รวม"
  const offStatTotals = useMemo(() => {
    return offStatRows.reduce(
      (acc, r) => ({
        days: acc.days + r.dayDates,
        slots: acc.slots + r.slotUnits,
        closes: acc.closes + Number(r.s.close_actions || 0),
        opens: acc.opens + Number(r.s.open_actions || 0),
      }),
      { days: 0, slots: 0, closes: 0, opens: 0 }
    );
  }, [offStatRows]);

  const loadOffStats = async (from?: string, to?: string) => {
    setOffStatsLoading(true);
    try {
      const params = new URLSearchParams();
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      const qs = params.toString();
      const res = await fetch(`/api/therapist-off-stats${qs ? `?${qs}` : ""}`);
      const data = await res.json();
      setOffStats(data?.success ? data.stats : []);
    } catch {
      setOffStats([]);
    } finally {
      setOffStatsLoading(false);
    }
  };

  const openOffStats = () => {
    setOffStatsOpen(true);
    loadOffStats(offStatsFrom, offStatsTo);
  };

  const applyOffStatsRange = (from: string, to: string) => {
    setOffStatsFrom(from);
    setOffStatsTo(to);
    loadOffStats(from, to);
  };

  const formatPhone = (value: string) => {
    const digits = value.replace(/\D/g, "");
    if (!digits) return "";
    return digits.length <= 3 ? digits : `${digits.slice(0, 3)}-${digits.slice(3)}`;
  };
  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => setClientPhone(formatPhone(e.target.value));

  const handleSelect = (therapist: string, time: string) => {
    if (!date) return setShowAlert(true);
    setSelectedTherapist(therapist);
    setSelectedTime(time);
  };

  // ✅ ส่งต่อไปหน้าจองเตียงพิเศษสำหรับคิวที่จองแล้วแต่ยังไม่มีเตียง (พารามิเตอร์ชุดเดียวกับหน้า all-bookings)
  const goToBedBooking = (slotInfo: BookingInfo, slot: string) => {
    const queryParams = new URLSearchParams();

    // ✅ จัดรูปแบบเวลาให้เหมือนหน้า confirm/beds-special (ถอด 0 ด้านหน้า เช่น "08:00-09:30" => "8:00-9:30")
    let normalizedTime = slot ? slot.replace(/\s+/g, "").replace(/–/g, "-") : "";
    normalizedTime = normalizedTime.replace(/(^|-)0+(\d)/g, "$1$2");

    if (date) queryParams.set("date", date);
    if (normalizedTime) queryParams.set("time", normalizedTime);
    if (slotInfo.hn) queryParams.set("hn", slotInfo.hn);
    // ✅ คิวของคนไข้ใหม่ยังไม่มี HN → ส่งชื่อไปให้หน้าเตียงใช้เลือกคิวอัตโนมัติ
    if (!slotInfo.hn && slotInfo.name) queryParams.set("name", slotInfo.name);

    router.push(`/beds-special?${queryParams.toString()}`);
  };

  const handleSubmit = () => {
    if (isGuest) {
      alert("โหมดดูอย่างเดียว ไม่สามารถบันทึกการจองได้");
      return;
    }
    if (!clientName || !clientPhone || !date || !selectedTherapist || !selectedTime) {
      alert("กรุณากรอกข้อมูลให้ครบถ้วน");
      return;
    }
    if (!clientHN && !noHN) {
      alert("กรุณากรอก HN ให้ครบ 9 ตัว");
      return;
    }

    router.push(`/confirm?${new URLSearchParams({
      hn: clientHN,
      name: clientName,
      phone: clientPhone,
      idCard: idCardNumber,
      date,
      therapist: selectedTherapist,
      provider: selectedTherapist,
      time: selectedTime,
      bookedbyrole: user?.role || "user"
    }).toString()}`);
  };

  const handleOpenDialog = () => {
    if (isGuest) {
      alert("โหมดดูอย่างเดียว ไม่สามารถเปิดการจองได้");
      return;
    }
    if (!selectedTime || !date) {
      setShowAlert(true);
      return;
    }

    setClientHN("");
    setClientName("");
    setClientPhone("");
    setSearchResults([]);
    setIdCardNumber("");
    setNoHN(false);

    setDialogOpen(true);
  };

  const handleSearchHN = async () => {
    if (!clientHN.trim()) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/search-users?hn=${encodeURIComponent(clientHN.trim())}`);
      const data = await res.json();
      setSearchResults(data?.success ? data.users : []);
      // ✅ แสดงข้อความ error จริงจาก API (เช่น DB ล่ม) แทน "ไม่พบผู้ใช้" ที่ทำให้เข้าใจผิดว่าว่างจริง
      if (!data?.success) alert(data?.message || "ไม่พบผู้ใช้");
    } catch {
      alert("เกิดข้อผิดพลาดในการค้นหา");
    } finally {
      setLoading(false);
    }
  };

  const handleSearchName = async () => {
    if (!clientName.trim()) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/search-users?name=${encodeURIComponent(clientName.trim())}`);
      const data = await res.json();
      setSearchResults(data?.success ? data.users : []);
      // ✅ แสดงข้อความ error จริงจาก API (เช่น DB ล่ม) แทน "ไม่พบข้อมูลผู้ใช้" ที่ทำให้เข้าใจผิดว่าว่างจริง
      if (!data?.success) alert(data?.message || "ไม่พบข้อมูลผู้ใช้");
    } catch {
      alert("เกิดข้อผิดพลาดในการค้นหา");
    } finally {
      setLoading(false);
    }
  };

  const handleAddPatient = async () => {
    if (isGuest) {
      alert("โหมดดูอย่างเดียว ไม่สามารถเพิ่มคนไข้ได้");
      return;
    }

    const digitsPhone = patientPhone.replace(/\D/g, "");
    if (!hn || !patientPrefix || !patientFirstName || !patientLastName || !digitsPhone) {
      alert("กรุณากรอกข้อมูลให้ครบทุกช่อง");
      return;
    }
    if (hn.length !== 9) {
      alert("กรุณากรอก HN ให้ครบ 9 ตัว");
      return;
    }

    const fullName = `${patientPrefix}${patientFirstName} ${patientLastName}`;

    try {
      const res = await fetch("/api/add-patient", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hn,
          pname: patientPrefix,
          fname: patientFirstName,
          lname: patientLastName,
          name: fullName,
          mobile_phone_number: patientPhone,
        }),
      });

      const data = await res.json();

      if (data?.success) {
        alert(data.message || "เพิ่มคนไข้เรียบร้อยแล้ว");
        setAddPatientDialog(false);
        setHn("");
        setPatientPrefix("");
        setPatientFirstName("");
        setPatientLastName("");
        setPatientPhone("");
      } else {
        alert(data?.message || "ไม่สามารถเพิ่มคนไข้ได้");
      }
    } catch (error) {
      console.error(error);
      alert("เกิดข้อผิดพลาดในการเพิ่มคนไข้");
    }
  };

  const handleSelectUser = (user: UserInfo) => {
    setClientName(user.name);
    setClientHN(user.hn || "");
    setClientPhone(formatPhone(user.phone || ""));
    setIdCardNumber(user.id_card_number || "");
    setSearchResults([]);
  };

  const toggleOffTherapist = async (therapist: string) => {
    if (isGuest) {
      alert("โหมดดูอย่างเดียว ไม่สามารถอัปเดตหมอไม่มาได้");
      return;
    }
    if (!date) return alert("กรุณาเลือกวันที่ก่อน");

    // ✅ ถ้าผู้ให้บริการคนนี้มีเคส "สำเร็จ" แล้วอย่างน้อย 1 ช่วงเวลาในวันนี้
    //    ห้ามปิดการให้บริการทั้งวัน (บล็อกเฉพาะตอนกำลังจะ "ปิด/ไม่มา" — ถ้าปิดอยู่แล้วกดเปิดกลับได้)
    if (!offTherapists.includes(therapist)) {
      const hasCompleted = (bookedSlots[therapist] || []).some(b => b.status === "สำเร็จ");
      if (hasCompleted) {
        alert(`ไม่สามารถปิดการให้บริการทั้งวันของ "${therapist}" ได้!\n\nเนื่องจากมีการให้บริการที่สำเร็จแล้วอย่างน้อย 1 ช่วงเวลาในวันนี้`);
        return;
      }
    }

    try {
      const res = await fetch("/api/toggle-off-therapist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ therapist, date, role: user?.role || "user" }),
      });
      const data = await res.json();
      if (data?.success) {
        setOffTherapists(prev => prev.includes(therapist) ? prev.filter(t => t !== therapist) : [...prev, therapist]);
      } else alert(data.error || "ไม่สามารถอัปเดตหมอไม่มาได้");
    } catch { alert("เกิดข้อผิดพลาดในการอัปเดตหมอไม่มา"); }
  };

  // ✅ Admin: ปิด/เปิดการให้บริการ "ทั้งวันของทุกคน" พร้อมกัน (สำหรับวันหยุด)
  const toggleAllTherapistsOff = async () => {
    if (isGuest) {
      alert("โหมดดูอย่างเดียว ไม่สามารถอัปเดตได้");
      return;
    }
    if (!date) return alert("กรุณาเลือกวันที่ก่อน");
    if (filteredTherapists.length === 0) return;

    const allOffToday = filteredTherapists.every(t => offTherapists.includes(t.name));

    // 🛑 ถ้ากำลังจะ "ปิด" และมีเคส "สำเร็จ" ≥1 รายการของใครก็ได้ → ห้ามปิดทั้งวัน
    if (!allOffToday) {
      const anyCompleted = Object.values(bookedSlots).some(list =>
        list.some(b => b.status === "สำเร็จ")
      );
      if (anyCompleted) {
        alert("ไม่สามารถปิดการให้บริการทั้งวันได้!\n\nเนื่องจากมีการให้บริการที่สำเร็จแล้วอย่างน้อย 1 รายการในวันนี้");
        return;
      }
      if (!confirm(`ยืนยันปิดการให้บริการทั้งวันของผู้ให้บริการทุกคน (${filteredTherapists.length} คน)?\n\nวันที่: ${date}`)) return;
    } else {
      if (!confirm(`ยืนยันเปิดการให้บริการทุกคนในวันที่ ${date}?`)) return;
    }

    setTogglingAll(true);
    try {
      const res = await fetch("/api/toggle-off-therapist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ all: true, date, role: user?.role || "user" }),
      });
      const data = await res.json();
      if (data?.success) {
        // อัปเดต state ตรง ๆ จากผล API — ไม่ต้อง refetch /api/off-therapists ซ้ำ (เร็วกว่ามาก)
        if (data.off) {
          setOffTherapists(prev => {
            const rest = prev.filter(t => !filteredTherapists.some(ft => ft.name === t));
            return [...rest, ...filteredTherapists.map(t => t.name)];
          });
        } else {
          setOffTherapists(prev => prev.filter(t => !filteredTherapists.some(ft => ft.name === t)));
        }
      } else {
        alert(data.error || data.message || "ไม่สามารถอัปเดตได้");
      }
    } catch {
      alert("เกิดข้อผิดพลาดในการอัปเดต");
    } finally {
      setTogglingAll(false);
    }
  };

  const toggleSlot = async (therapist: string, slot: string) => {
    if (isGuest) {
      alert("โหมดดูอย่างเดียว ไม่สามารถอัปเดต slot ได้");
      return;
    }
    if (!date) return alert("กรุณาเลือกวันที่ก่อน");

    const slotInfo = bookedSlots[therapist]?.find(b => b.time_slot === slot);
    const hasSpecialBed = !!slotInfo?.has_special_bed;

    if (slotInfo?.status === "สำเร็จ") {
      alert(`ไม่สามารถเปิด/ปิดช่วงเวลา ${slot} ได้!\n\nเนื่องจากการให้บริการ "${slotInfo?.name}" ในช่วงเวลานี้สำเร็จไปแล้ว`);
      return;
    }

    const isCurrentlyClosed = (disabledSlots[therapist] || []).includes(slot);
    if (slotInfo && !isCurrentlyClosed) {
      alert(`ไม่สามารถปิดช่วงเวลา ${slot} ได้!\n\nเนื่องจากมีการจองคิวของ "${slotInfo.name || "ไม่ระบุ"}" ในช่วงเวลานี้แล้ว`);
      return;
    }

    try {
      const res = await fetch("/api/toggle-off-therapist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ therapist, date, slot, role: user?.role || "user" }),
      });
      const data = await res.json();
      if (data?.success) {
        setDisabledSlots(prev => {
          const current = prev[therapist] || [];
          const updated = current.includes(slot) ? current.filter(s => s !== slot) : [...current, slot];
          return { ...prev, [therapist]: updated };
        });
      } else alert(data.error || "ไม่สามารถอัปเดตช่วงเวลาได้");
    } catch { alert("เกิดข้อผิดพลาดในการอัปเดต slot"); }
  };

  const fetchWithLoading = async (url: string, setter: (data: any) => void) => {
    setLoading(true);
    try {
      const res = await fetch(url);
      const data = await res.json();
      setter(data);
    } catch (err) {
      console.error(err);
      setter(null);
    } finally {
      setLoading(false);
    }
  };

  const filteredTherapists = user
    ? user.role_id === 909
      ? therapists
      : therapists.filter(t => t.id === user.role_id)
    : therapists;

  const inputBase =
    "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[15px] text-slate-900 placeholder:text-slate-400 shadow-sm transition focus:border-emerald-400 focus:outline-none focus:ring-4 focus:ring-emerald-100";
  const labelBase = "mb-1.5 block text-sm font-semibold text-slate-700";

  const legendItems: { color: string; label: string; staffOnly?: boolean }[] = [
    { color: "bg-emerald-500", label: "ว่าง" },
    { color: "bg-rose-400", label: "จองแล้ว / ไม่ว่าง" },
    { color: "bg-violet-400", label: "จองโดยแอดมิน", staffOnly: true },
    { color: "bg-amber-400", label: "รอบันทึก HN / แพทย์พิเศษ", staffOnly: true },
    { color: "bg-sky-400", label: "ให้บริการสำเร็จ", staffOnly: true },
    { color: "bg-slate-300", label: "ปิด/หยุด" },
  ];

  return (
    <div className="relative min-h-screen overflow-hidden bg-gradient-to-b from-emerald-200 via-slate-200 to-teal-200">
      {/* พื้นหลังตกแต่ง */}
      <div aria-hidden className="pointer-events-none fixed -top-32 -right-24 h-96 w-96 rounded-full bg-emerald-200/40 blur-3xl" />
      <div aria-hidden className="pointer-events-none fixed top-1/3 -left-32 h-96 w-96 rounded-full bg-teal-200/30 blur-3xl" />

      {loading && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-900/30 backdrop-blur-[2px]">
          <div className="flex items-center gap-3 rounded-2xl bg-white px-5 py-4 shadow-2xl">
            <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
            <span className="text-sm font-semibold text-slate-700">กำลังโหลดข้อมูล...</span>
          </div>
        </div>
      )}

      {user?.role === "admin" && (
        <>
          <button
            onClick={() => setAddPatientDialog(true)}
            className="fixed top-16 right-3 z-40 flex cursor-pointer items-center gap-1.5 rounded-full border border-emerald-100 bg-white/90 px-3.5 py-2 text-xs font-bold text-emerald-700 shadow-lg backdrop-blur transition hover:bg-emerald-50 hover:shadow-xl sm:right-4 sm:text-sm"
            title="คนไข้มี HN แต่หาไม่เจอ"
          >
            <Search className="h-3.5 w-3.5" />
            HN ?
          </button>
          <Dialog.Root
            open={addPatientDialog}
            onOpenChange={(open) => {
              setAddPatientDialog(open);
              if (!open) {
                setHn("");
                setPatientPrefix("");
                setPatientFirstName("");
                setPatientLastName("");
                setPatientPhone("");
              }
            }}
          >
            <Dialog.Portal>
              <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-sm" />
              <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl ring-1 ring-black/5">
                <Dialog.Title className="mb-1 text-xl font-bold text-emerald-800">
                  เพิ่มข้อมูลคนไข้
                </Dialog.Title>
                <p className="mb-5 text-sm text-slate-500">เพิ่มเสร็จแล้วให้จองใหม่อีกครั้ง</p>

                <label className="mb-4 block">
                  <span className={labelBase}>HN</span>
                  <input
                    type="text"
                    value={hn}
                    onChange={e => setHn(e.target.value.replace(/\D/g, "").slice(0, 9))}
                    placeholder="กรอก HN (9 หลัก)"
                    maxLength={9}
                    className={inputBase}
                  />
                </label>

                <div className="mb-4 flex gap-2">
                  <label className="flex w-24 flex-col">
                    <span className={labelBase}>คำนำหน้า</span>
                    <input
                      type="text"
                      value={patientPrefix}
                      onChange={e => setPatientPrefix(e.target.value)}
                      placeholder="คำย่อ"
                      className={inputBase}
                    />
                  </label>
                  <label className="flex flex-1 flex-col">
                    <span className={labelBase}>ชื่อจริง</span>
                    <input
                      type="text"
                      value={patientFirstName}
                      onChange={e => setPatientFirstName(e.target.value)}
                      placeholder="ชื่อ"
                      className={inputBase}
                    />
                  </label>
                  <label className="flex flex-1 flex-col">
                    <span className={labelBase}>นามสกุล</span>
                    <input
                      type="text"
                      value={patientLastName}
                      onChange={e => setPatientLastName(e.target.value)}
                      placeholder="นามสกุล"
                      className={inputBase}
                    />
                  </label>
                </div>

                <label className="mb-2 block">
                  <span className={labelBase}>เบอร์โทร</span>
                  <input
                    type="text"
                    inputMode="tel"
                    value={patientPhone}
                    onChange={e => {
                      let digits = e.target.value.replace(/\D/g, "");
                      if (digits.length > 3) {
                        digits = digits.slice(0, 3) + "-" + digits.slice(3, 10);
                      }
                      setPatientPhone(digits.slice(0, 11));
                    }}
                    placeholder="กรอกเบอร์โทร"
                    maxLength={11}
                    className={inputBase}
                  />
                </label>

                <div className="mt-6 flex justify-end gap-2">
                  <Dialog.Close asChild>
                    <button className="cursor-pointer rounded-xl bg-slate-100 px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-200">
                      ยกเลิก
                    </button>
                  </Dialog.Close>
                  <button
                    onClick={handleAddPatient}
                    className="cursor-pointer rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white shadow-md shadow-emerald-600/20 transition hover:bg-emerald-700"
                  >
                    ยืนยัน
                  </button>
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </>
      )}

      <div className="relative z-10 mx-auto max-w-[1400px] px-4 pb-16 pt-24 sm:px-6">
        
        {/* 🌟 1. ปรับปรุง Header ให้สวยและเป็นมาตรฐานมากขึ้น */}
        <header className="mb-8 flex flex-col items-center">
          <div className="mb-2 inline-flex items-center justify-center rounded-full bg-white/60 px-3.5 py-1.5 text-xs font-bold tracking-wide text-emerald-800 shadow-sm ring-1 ring-emerald-900/10 backdrop-blur-md">
            <Activity className="mr-1.5 h-3.5 w-3.5 text-emerald-600" />
            {isGuest ? "โหมดดูข้อมูลคิวจอง" : "ระบบนัดหมายบริการ"}
          </div>
          <h1 className="text-xl font-black text-slate-800 sm:text-3xl">
            {isGuest ? "ดูคิวจองนวดแผนไทย" : "เลือกผู้ให้บริการและรอบเวลา"}
          </h1>
        </header>

        {/* 🌟 ส่วนบน: วันที่ + สรุปคิวรวม + สรุปรายช่วงเวลา รวมเป็น card เดียว */}
        <div className="mx-auto mb-8 max-w-5xl rounded-3xl border border-emerald-100 bg-gradient-to-br from-white via-emerald-50/70 to-teal-50/80 p-4 shadow-lg shadow-emerald-900/5 sm:p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end">
          
            {/* วันที่รับบริการ */}
            <div className="w-full lg:w-60 lg:flex-shrink-0">
              <label className="mb-2 flex items-center gap-2 text-sm font-extrabold text-slate-800">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100">
                  <CalendarIcon className="h-4 w-4 text-emerald-700" />
                </span>
                วันที่รับบริการ
              </label>
              <input
                type="date"
                value={date || ""}
                min={MIN_DATE_STR}
                max={MAX_DATE_STR}
                onChange={e => {
                  const val = e.target.value;
                  setDate(val);
                  if (val) localStorage.setItem("selectedDate", val);
                  else localStorage.removeItem("selectedDate");
                }}
                className="w-full cursor-pointer rounded-xl border border-slate-200 bg-slate-50/50 p-3 text-[15px] font-bold text-slate-700 shadow-sm transition hover:bg-slate-50 focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/20"
              />
            </div>

            {/* สรุปจำนวนคิวรวม (แพทย์ทั่วไป) — แบบกะทัดรัด (แสดงเฉพาะ Admin) */}
            {isAdminView && (
            <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { label: "รับได้ทั้งหมด", value: generalStats.totalCapacity, icon: <ClipboardList className="h-4 w-4 text-blue-500" />, box: "border-blue-200 bg-blue-50/80", tone: "text-blue-800" },
                { label: "ว่างให้จอง", value: generalStats.available, icon: <CheckCircle2 className="h-4 w-4 text-emerald-600" />, box: "border-emerald-200 bg-emerald-50/80", tone: "text-emerald-700" },
                { label: "จองแล้ว", value: generalStats.booked, icon: <Users className="h-4 w-4 text-rose-500" />, box: "border-rose-200 bg-rose-50/80", tone: "text-rose-700" },
                { label: "ปิดบริการ", value: generalStats.disabled, icon: <CalendarX className="h-4 w-4 text-slate-500" />, box: "border-slate-300 bg-slate-100/90", tone: "text-slate-700" },
              ].map(item => (
                <div key={item.label} className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 ${item.box}`}>
                  <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-white shadow-sm">{item.icon}</span>
                  <div className="min-w-0">
                    <div className="truncate text-[10px] font-bold uppercase tracking-wide text-slate-500">{item.label}</div>
                    <div className={`text-lg font-black leading-tight ${item.tone}`}>
                      {item.value} <span className="text-[10px] font-bold text-slate-400">คิว</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
            )}
          </div>

          {/* สรุปคิวรายช่วงเวลา — จองแล้ว/รับได้ (เฉพาะแพทย์ทั่วไป) */}
          {date && slotStats.length > 0 && !isOwnStatsView && (
            <div className="mt-4 border-t border-slate-200 pt-4">
              <div className="mb-2.5 flex items-center gap-2 text-sm font-extrabold text-slate-700">
                <ClipboardList className="h-4 w-4 text-emerald-600" />
                สรุปคิวรายช่วงเวลา
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700 border border-amber-200">
                  เฉพาะแพทย์ทั่วไป
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {slotStats.map(s => {
                  const isFull = s.capacity > 0 && s.available <= 0;
                  // 🎨 (UI เท่านั้น) ไล่ระดับสีตามสัดส่วนคิวว่าง: ว่างทั้งหมด → ว่างบางส่วน → ใกล้เต็ม → เต็ม
                  const ratio = s.capacity > 0 ? s.available / s.capacity : 0;
                  const tone =
                    s.capacity === 0
                      ? { box: "border-slate-200 bg-slate-50", icon: "text-slate-400", text: "text-slate-400", bar: "bg-slate-300" }
                      : isFull
                      ? { box: "border-rose-300 bg-gradient-to-br from-rose-100 to-rose-50", icon: "text-rose-500", text: "text-rose-700", bar: "bg-rose-500" }
                      : ratio <= 1 / 3
                      ? { box: "border-amber-300 bg-gradient-to-br from-amber-100 to-amber-50", icon: "text-amber-600", text: "text-amber-700", bar: "bg-amber-500" }
                      : ratio < 1
                      ? { box: "border-lime-300 bg-gradient-to-br from-lime-100 to-emerald-50", icon: "text-lime-700", text: "text-lime-700", bar: "bg-lime-500" }
                      : { box: "border-emerald-400 bg-gradient-to-br from-emerald-200 to-teal-100", icon: "text-emerald-700", text: "text-emerald-800", bar: "bg-emerald-600" };
                  const bookedPct = s.capacity > 0 ? Math.min(100, Math.round((s.booked / s.capacity) * 100)) : 0;
                  return (
                    <div
                      key={s.slot}
                      className={`rounded-xl border px-2.5 py-2 text-center transition ${tone.box}`}
                    >
                      <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600">
                        <Clock className={`h-3 w-3 ${tone.icon}`} /> {s.slot}
                      </div>
                      <div className="mt-0.5 text-lg font-black leading-tight text-slate-800">
                        {s.booked}
                        <span className="text-xs font-bold text-slate-400">/{s.capacity}</span>
                      </div>
                      <div className="mx-auto mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/80">
                        <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${bookedPct}%` }} />
                      </div>
                      <div className={`mt-1 text-[10px] font-bold ${tone.text}`}>
                        {s.capacity === 0
                          ? "ไม่มีคิว"
                          : isFull
                          ? "เต็ม (ว่าง 0)"
                          : ratio >= 1
                          ? `ว่างทั้งหมด ${s.available}`
                          : `ว่าง ${s.available}`}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* ===== Selection summary (แสดงเมื่อเลือกช่วงเวลาแล้ว) ===== */}
        <AnimatePresence>
          {!isGuest && selectedTherapist && selectedTime && date && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="mx-auto mb-6 flex max-w-2xl flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-2xl border border-emerald-200 bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-emerald-600/20"
            >
              <span className="flex items-center gap-1.5"><CheckCircle2 className="h-4 w-4" />เลือกแล้ว</span>
              <span className="flex items-center gap-1.5"><UserIcon className="h-4 w-4" />{selectedTherapist}</span>
              <span className="flex items-center gap-1.5"><Clock className="h-4 w-4" />{selectedTime}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ===== Legend ===== */}
        {/* ===== Legend (สถานะ) + Admin ปิด/เปิดทั้งวัน — อยู่ระดับเดียวกัน ===== */}
        <div className="mx-auto mb-8 flex max-w-6xl flex-wrap items-center gap-3">
          <div className="flex flex-1 flex-wrap items-center justify-center gap-x-5 gap-y-2 rounded-2xl border border-slate-200 bg-white/80 px-5 py-3 text-xs font-bold text-slate-600 shadow-sm lg:flex-nowrap lg:gap-x-6">
            {legendItems
              .filter(item => !item.staffOnly || !isGuest)
              .map(item => (
                <span key={item.label} className="flex items-center gap-1.5">
                  <span className={`h-2.5 w-2.5 rounded-full ${item.color} shadow-sm`} />
                  {item.label}
                </span>
              ))}
          </div>
          {isAdminView && !isGuest && filteredTherapists.length > 0 && (
            <button
              onClick={toggleAllTherapistsOff}
              disabled={togglingAll || !date}
              className={`flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-bold text-white shadow transition disabled:cursor-not-allowed disabled:opacity-60 ${
                filteredTherapists.every(t => offTherapists.includes(t.name))
                  ? "bg-emerald-500 hover:bg-emerald-600"
                  : "bg-rose-500 hover:bg-rose-600"
              }`}
              title={date ? `วันที่ ${date}` : "กรุณาเลือกวันที่ก่อน"}
            >
              {togglingAll ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : filteredTherapists.every(t => offTherapists.includes(t.name)) ? (
                <CalendarCheck className="h-3.5 w-3.5" />
              ) : (
                <CalendarX className="h-3.5 w-3.5" />
              )}
              {filteredTherapists.every(t => offTherapists.includes(t.name))
                ? "เปิดการให้บริการทุกคน"
                : "ปิดทั้งวัน (วันหยุด)"}
            </button>
          )}
          {isAdminView && !isGuest && (
            <button
              onClick={openOffStats}
              className="flex cursor-pointer items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-600 shadow-sm transition hover:bg-slate-50"
              title="สรุปสถิติการปิด/เปิดบริการของหมอนวดแต่ละคน"
            >
              <ClipboardList className="h-3.5 w-3.5" />
              สถิติการปิดบริการ
            </button>
          )}
        </div>

        {/* ===== Therapist & slots rendering ===== */}
        <div className="flex flex-col gap-4">
          {filteredTherapists.length === 0 && (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white/70 p-10 text-center text-slate-500">
              <UserIcon className="mx-auto mb-2 h-8 w-8 text-slate-300" />
              ไม่พบรายชื่อผู้ให้บริการ
            </div>
          )}
          {filteredTherapists.map((t, idx) => {
            const isSelected = selectedTherapist === t.name;
            const isOff = offTherapists.includes(t.name);
            const disabled = disabledSlots[t.name] || [];
            const isSpecialType = t.therapist_type === 1;
            const freeCount = isOff
              ? 0
              : timeSlots.filter(
                  s => !disabled.includes(s) && !bookedSlots[t.name]?.some(b => b.time_slot === s)
                ).length;

            return (
              <div
                key={t.name}
                className={`flex flex-col gap-4 rounded-3xl border p-4 transition-all duration-300 sm:p-5 lg:flex-row lg:items-stretch lg:gap-5 ${
                  isOff
                    ? "border-slate-300 border-l-[6px] border-l-slate-400 bg-slate-100/80"
                    : isSpecialType
                    ? "border-amber-300 border-l-[6px] border-l-amber-500 bg-gradient-to-r from-amber-50/90 via-white to-white"
                    : "border-emerald-300 border-l-[6px] border-l-emerald-600 bg-gradient-to-r from-emerald-50/90 via-white to-white"
                } ${
                  isSelected
                    ? "shadow-xl shadow-emerald-700/20 ring-4 ring-emerald-300"
                    : "shadow-lg shadow-slate-900/5 hover:shadow-xl"
                }`}
              >
                {/* ===== ซ้าย: ข้อมูลผู้ให้บริการ + ปุ่มจัดการ ===== */}
                <div className="flex flex-col justify-between gap-3 lg:w-64 lg:flex-shrink-0">
                  <div className="flex items-center gap-3">
                    <div
                      className={`flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl text-sm font-bold shadow-sm ${
                        isOff
                          ? "bg-slate-300 text-slate-600"
                          : isSpecialType
                          ? "bg-gradient-to-br from-amber-400 to-amber-500 text-white"
                          : "bg-gradient-to-br from-emerald-500 to-teal-600 text-white"
                      }`}
                    >
                      <UserIcon className="h-6 w-6" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h2
                        className={`text-base font-bold leading-snug sm:text-lg ${
                          isOff ? "text-slate-500" : isSpecialType ? "text-amber-800" : "text-emerald-900"
                        }`}
                      >
                        {idx + 1}. {t.shortname}
                      </h2>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {isSpecialType && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700 border border-amber-200">แพทย์พิเศษ</span>
                        )}
                        {isOff ? (
                          <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-600 border border-slate-300">วันนี้ไม่มา</span>
                        ) : date && timeSlots.length > 0 ? (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold border ${
                              freeCount > 0 ? "bg-emerald-100 text-emerald-700 border-emerald-200" : "bg-rose-100 text-rose-600 border-rose-200"
                            }`}
                          >
                            ว่าง {freeCount}/{timeSlots.length}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2">
                    {date && !isGuest && (
                      <button
                        onClick={() => toggleOffTherapist(t.name)}
                        className={`flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-bold text-white shadow-sm transition hover:brightness-95 active:scale-95 ${
                          isOff
                            ? "bg-rose-500 hover:bg-rose-600"
                            : "bg-emerald-500 hover:bg-emerald-600"
                        }`}
                      >
                        {isOff ? "ไม่มา" : "มา"}{isOff ? <UserX className="h-4 w-4" /> : <UserCheck className="h-4 w-4" />}
                      </button>
                    )}
                    {!isGuest && (
                      <button
                        onClick={handleOpenDialog}
                        disabled={!(isSelected && selectedTime && date) || isOff}
                        className={`w-full cursor-pointer rounded-xl py-2.5 text-center text-sm font-bold transition active:scale-[0.99] ${
                          isSelected && selectedTime && date && !isOff
                            ? "bg-emerald-600 text-white shadow-lg shadow-emerald-600/25 hover:bg-emerald-700"
                            : "cursor-not-allowed bg-slate-200 text-slate-400"
                        }`}
                      >
                        เลือก
                      </button>
                    )}
                  </div>
                </div>

                {/* ===== ขวา: ช่วงเวลา ===== */}
                <div
                  style={{ ["--cols" as any]: timeSlots.length || 6 }}
                  className="grid flex-1 grid-cols-2 gap-2.5 border-t border-slate-300/70 pt-4 sm:grid-cols-3 lg:border-l lg:border-l-slate-300/70 lg:border-t-0 lg:pl-5 lg:pt-0 lg:[grid-template-columns:repeat(var(--cols),minmax(0,1fr))]"
                >
                  {timeSlots.map(slot => {
                    const slotInfo = bookedSlots[t.name]?.find(b => b.time_slot === slot);
                    const isBooked = !!slotInfo;
                    const isActive = isSelected && selectedTime === slot;
                    const isSlotDisabled = disabled.includes(slot);
                    const hasSpecialBed = !!slotInfo?.has_special_bed;
                    const isServiceDone = isBooked && slotInfo?.status === "สำเร็จ";
                    const isPendingHN = isBooked && !!slotInfo?.is_new_user_pending && !slotInfo?.has_confirmed_hn;

                    let bookedBg = "bg-rose-50 text-rose-600 border-rose-200";

                    if (!isGuest && slotInfo?.bookedbyrole === "admin") {
                      bookedBg = "bg-violet-50 text-violet-700 border-violet-200";
                    }
                    if (!isGuest && isServiceDone) {
                      bookedBg = "bg-sky-50 text-sky-700 border-sky-200";
                    }
                    if (!isGuest && isPendingHN) {
                      bookedBg = "bg-amber-50 text-amber-700 border-amber-200";
                    }
                    return (
                      <div key={slot} className="relative flex min-w-0 flex-col gap-1.5">
                        <button
                          disabled={isBooked || isOff || isSlotDisabled || isGuest}
                          onClick={() => handleSelect(t.name, slot)}
                          aria-pressed={isActive}
                          className={`flex min-h-[96px] min-w-0 flex-1 flex-col items-center justify-center gap-1.5 rounded-2xl border px-2 py-3 text-sm font-medium transition-all duration-150
                            ${
                              isSlotDisabled || isOff
                                ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400"
                                : isBooked
                                ? `${bookedBg} cursor-not-allowed`
                                : isActive
                                ? "scale-[1.03] cursor-pointer border-emerald-600 bg-emerald-600 text-white shadow-lg shadow-emerald-600/25"
                                : isSpecialType
                                ? "cursor-pointer border-amber-200 bg-white text-amber-800 shadow-sm hover:border-amber-300 hover:bg-amber-50"
                                : "cursor-pointer border-emerald-200 bg-white text-emerald-800 shadow-sm hover:border-emerald-300 hover:bg-emerald-50"
                            }`}
                        >
                          <div className="flex items-center gap-1 text-[13px] font-bold sm:text-sm">
                            <Clock className="h-3.5 w-3.5 flex-shrink-0" /> {slot}
                          </div>
                          {isBooked ? (
                            <div className="flex w-full min-w-0 flex-col items-center gap-1 text-xs">
                              <span className="w-full truncate text-center font-bold text-slate-800">{!isGuest ? `(${slotInfo?.name || "ไม่ระบุ"})` : "ไม่ว่าง"}</span>
                              <div className="flex flex-wrap items-center justify-center gap-1">
                                {!isGuest && isPendingHN && (
                                  <span
                                    className="inline-flex items-center gap-0.5 rounded-md border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 shadow-sm"
                                    title="ผู้มารับบริการรายใหม่ ยังไม่มี HN — รอเจ้าหน้าที่บันทึกข้อมูลให้สมบูรณ์"
                                  >
                                    <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
                                    <span className="hidden xl:inline">รอบันทึก HN</span>
                                  </span>
                                )}
                                {!isGuest && isServiceDone && (
                                  <span
                                    className="inline-flex items-center gap-0.5 rounded-md border border-sky-300 bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800 shadow-sm"
                                    title="ให้บริการในช่วงเวลานี้สำเร็จแล้ว"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5 text-sky-700" />
                                    <span className="hidden xl:inline">สำเร็จแล้ว</span>
                                  </span>
                                )}
                                {hasSpecialBed && (
                                  <span
                                    className="inline-flex items-center gap-0.5 rounded-md border border-emerald-300 bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800 shadow-sm"
                                    title={slotInfo?.bed_name ? `เตียงพิเศษ: ${slotInfo.bed_name}` : "ใช้เตียงพิเศษ"}
                                  >
                                    <BedDouble className="h-3.5 w-3.5 text-emerald-700" />
                                    {slotInfo?.bed_name && <span>{slotInfo.bed_name}</span>}
                                  </span>
                                )}
                              </div>
                            </div>
                          ) : isOff || isSlotDisabled ? (
                            <span className="text-[11px] font-semibold text-slate-400">ปิดให้บริการ</span>
                          ) : isActive ? (
                            <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-50">
                              <CheckCircle2 className="h-3 w-3" />เลือกอยู่
                            </span>
                          ) : (
                            <span className="flex items-center gap-1 text-[11px] font-bold text-emerald-600">
                              <CheckCircle2 className="h-3 w-3" />ว่าง
                            </span>
                          )}
                        </button>
                        {/* ✅ ไอคอนจองเตียงพิเศษ: แสดงเฉพาะคิวที่จองแล้วแต่ยังไม่มีเตียง — กดเพื่อไปหน้าจองเตียงของคิวนั้น */}
                        {isBooked && !hasSpecialBed && !isGuest && date && slotInfo && (
                          <button
                            type="button"
                            onClick={() => goToBedBooking(slotInfo, slot)}
                            className="absolute right-1.5 top-1.5 z-10 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-teal-600 text-white shadow-md ring-2 ring-white/70 transition hover:scale-105 hover:bg-teal-700"
                            title="จองเตียงพิเศษสำหรับคิวนี้"
                          >
                            <BedDouble className="h-4 w-4" />
                          </button>
                        )}
                        {date && !isGuest && (
                          <button
                            onClick={() => toggleSlot(t.name, slot)}
                            disabled={isServiceDone || isOff}
                            className={`flex cursor-pointer items-center justify-center gap-1 rounded-xl py-1.5 text-xs font-semibold text-white shadow-sm transition active:scale-95 ${
                              isServiceDone
                                ? "cursor-not-allowed bg-sky-400 opacity-70"
                                : isOff
                                ? "cursor-not-allowed bg-slate-400"
                                : isSlotDisabled
                                ? "bg-rose-500 hover:bg-rose-600"
                                : "bg-emerald-500 hover:bg-emerald-600"
                            } ${hasSpecialBed || (isBooked && !isSlotDisabled) ? "cursor-not-allowed opacity-60" : ""}`}
                            title={isServiceDone ? "ให้บริการสำเร็จแล้ว ไม่สามารถเปิด/ปิดช่องเวลานี้ได้" : isOff ? "ปิดให้บริการทั้งวันแล้ว ไม่สามารถเปิด/ปิดช่วงเวลาได้" : hasSpecialBed ? "ไม่สามารถปิดช่องเวลานี้ได้เนื่องจากมีการจองเตียงพิเศษแล้ว" : isBooked && !isSlotDisabled ? "ไม่สามารถปิดช่องเวลานี้ได้เนื่องจากมีการจองคิวแล้ว" : "เปิด/ปิด การให้บริการช่องเวลานี้"}
                          >
                            {isServiceDone ? <CheckCircle2 className="h-3.5 w-3.5" /> : isSlotDisabled ? <X className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
                            <span>{isServiceDone ? "สำเร็จ" : isSlotDisabled ? "ปิดอยู่" : "เปิดอยู่"}</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* ===== Booking dialog ===== */}
        <Dialog.Root open={dialogOpen} onOpenChange={setDialogOpen}>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-sm" />
            <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl ring-1 ring-black/5">
              <Dialog.Title className="mb-3 flex items-center justify-between gap-3 text-xl font-bold text-emerald-800">
                <span>กรอกข้อมูลผู้มารับบริการ</span>
                <button
                  type="button"
                  onClick={() => {
                    setNoHN(prev => !prev);
                    setClientHN("");
                    setClientName("");
                    setClientPhone("");
                    setIdCardNumber("");
                    setSearchResults([]);
                  }}
                  className="cursor-pointer whitespace-nowrap rounded-full bg-emerald-500 px-3.5 py-1.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-600"
                >
                  {noHN ? "กลับ" : "คนไข้ใหม่"}
                </button>
              </Dialog.Title>

              <div className="mb-5 flex flex-wrap gap-x-4 gap-y-1 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800 border border-emerald-100">
                <span className="flex items-center gap-1.5"><UserIcon className="h-4 w-4 text-emerald-600" />{selectedTherapist}</span>
                <span className="flex items-center gap-1.5"><CalendarIcon className="h-4 w-4 text-emerald-600" />{date}</span>
                <span className="flex items-center gap-1.5"><Clock className="h-4 w-4 text-emerald-600" />{selectedTime}</span>
              </div>

              {["hn", "name", "phone"].map((field) => {
                if (field === "hn" && noHN) return null;

                return (
                  <label key={field} className="mb-4 block">
                    <span className={labelBase}>
                      {field === "hn" ? "HN" : field === "name" ? "ผู้มารับบริการ" : "เบอร์โทร"}
                    </span>
                    <div className="flex overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition focus-within:border-emerald-400 focus-within:ring-4 focus-within:ring-emerald-100">
                      <input
                        type="text"
                        value={
                          field === "hn" ? clientHN : field === "name" ? clientName : clientPhone
                        }
                        onChange={(e) =>
                          field === "hn"
                            ? setClientHN(e.target.value)
                            : field === "name"
                            ? setClientName(e.target.value)
                            : handlePhoneChange(e)
                        }
                        maxLength={field === "hn" ? 9 : field === "phone" ? 11 : undefined}
                        placeholder={
                          field === "hn" ? "กรอก HN" : field === "name" ? "กรอกชื่อ" : "กรอกเบอร์โทร"
                        }
                        className="flex-1 bg-transparent px-3.5 py-2.5 text-[15px] font-bold text-slate-900 placeholder:font-medium placeholder:text-slate-400 focus:outline-none"
                      />
                      {(field === "name" || field === "hn") && !noHN && (
                        <button
                          type="button"
                          onClick={() =>
                            field === "name" ? handleSearchName() : handleSearchHN()
                          }
                          disabled={loading}
                          className="flex cursor-pointer items-center justify-center bg-emerald-500 px-4 py-2 text-white transition hover:bg-emerald-600 disabled:opacity-60"
                          aria-label="ค้นหา"
                        >
                          <Search className="h-5 w-5" />
                        </button>
                      )}
                    </div>
                  </label>
                );
              })}

              {noHN && (
                <label className="mb-4 block">
                  <span className={labelBase}>หมายเลขบัตรประชาชน</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={idCardNumber}
                    onChange={e =>
                      setIdCardNumber(e.target.value.replace(/\D/g, "").slice(0, 13))
                    }
                    maxLength={13}
                    placeholder="กรอกหมายเลขบัตรประชาชน"
                    className={inputBase + " font-bold"}
                  />
                </label>
              )}

              {searchResults.length > 0 && (
                <div className="mb-4 max-h-44 divide-y divide-slate-100 overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-inner">
                  {searchResults.map(u => (
                    <button
                      key={u.hn || u.name}
                      onClick={() => handleSelectUser(u)}
                      className="flex w-full cursor-pointer items-center justify-between px-3 py-2.5 text-slate-900 transition hover:bg-emerald-50"
                    >
                      <span className="flex flex-col items-start text-left">
                        <span className="font-bold text-emerald-900">{u.name}</span>
                        {u.hn ? (
                          <span className="text-xs font-bold text-emerald-600">HN: {u.hn}</span>
                        ) : (
                          <span
                            className="text-[11px] font-bold text-amber-600"
                            title="ยังไม่มี HN — รอเจ้าหน้าที่บันทึกข้อมูลให้สมบูรณ์"
                          >
                            ⚠ ข้อมูลชั่วคราว ยังไม่มี HN
                          </span>
                        )}
                      </span>
                      <span className="text-right text-sm font-semibold text-slate-500">{u.phone || "ไม่มีเบอร์"}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="mt-6 flex justify-end gap-2">
                <Dialog.Close asChild>
                  <button className="cursor-pointer rounded-xl bg-slate-100 px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-200">ยกเลิก</button>
                </Dialog.Close>
                <button
                  onClick={handleSubmit}
                  className="cursor-pointer rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white shadow-md shadow-emerald-600/20 transition hover:bg-emerald-700"
                >
                  ยืนยัน
                </button>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>

        {/* ===== Modal สถิติการปิด/เปิดบริการของหมอนวด ===== */}
        {offStatsOpen && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4" onClick={() => setOffStatsOpen(false)}>
            <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between bg-gradient-to-r from-slate-700 to-slate-600 px-5 py-4">
                <div className="flex items-center gap-2 text-white">
                  <ClipboardList className="h-5 w-5" />
                  <span className="font-extrabold">สถิติการปิด/เปิดบริการของหมอนวด</span>
                  <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-medium">ไม่รวมวันหยุด</span>
                </div>
                <button onClick={() => setOffStatsOpen(false)} className="rounded-full p-1 text-white/80 hover:bg-white/10 hover:text-white">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="border-b border-slate-100 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span className="font-semibold text-slate-500">ช่วงวันที่:</span>
                  <input
                    type="date"
                    value={offStatsFrom}
                    onChange={e => applyOffStatsRange(e.target.value, offStatsTo)}
                    className="rounded-lg border border-slate-300 px-2 py-1 text-xs"
                  />
                  <span className="text-slate-400">ถึง</span>
                  <input
                    type="date"
                    value={offStatsTo}
                    onChange={e => applyOffStatsRange(offStatsFrom, e.target.value)}
                    className="rounded-lg border border-slate-300 px-2 py-1 text-xs"
                  />
                  {(offStatsFrom || offStatsTo) && (
                    <button
                      onClick={() => applyOffStatsRange("", "")}
                      className="rounded-lg bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-200"
                    >
                      ล้างช่วงเวลา
                    </button>
                  )}
                  <span className="ml-auto text-[10px] text-slate-400">
                    {offStatsFrom || offStatsTo ? `ข้อมูลวันที่ ${offStatsFrom || "เริ่มต้น"} — ${offStatsTo || "ปัจจุบัน"}` : "แสดงทั้งหมด"}
                  </span>
                </div>
              </div>
              <div className="overflow-y-auto p-4">
                {offStatsLoading ? (
                  <div className="flex justify-center py-10"><Loader2 className="h-8 w-8 animate-spin text-emerald-600" /></div>
                ) : offStats === null || offStats.length === 0 ? (
                  <div className="py-10 text-center text-sm text-slate-500">
                    {offStatsFrom || offStatsTo
                      ? "ไม่มีข้อมูลในช่วงวันที่ที่เลือก"
                      : "ยังไม่มีข้อมูลสถิติ — ระบบเริ่มบันทึกตั้งแต่มีการปิด/เปิดบริการครั้งถัดไป"}
                  </div>
                ) : (
                  <>
                    <p className="mb-3 text-[11px] text-slate-400">
                      * นับเฉพาะการปิด/เปิดที่เกิดขึ้นหลังเปิดใช้งานฟีเจอร์นี้ (ข้อมูลย้อนหลังก่อนหน้านี้ไม่มีบันทึก)
                    </p>
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                          <th className="py-2 pr-2 font-bold">ผู้ให้บริการ</th>
                          <th className="py-2 pr-2 text-center font-bold">ปิดทั้งวัน (วัน)</th>
                          <th className="py-2 pr-2 text-center font-bold">ปิดช่วงเวลา (ช่วง)</th>
                          <th className="py-2 pr-2 text-center font-bold">ครั้งที่ปิด</th>
                          <th className="py-2 pr-2 text-center font-bold">เปิดคืน</th>
                          <th className="py-2 text-center font-bold">ปิดล่าสุด</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {offStatRows.map(({ t, dayDates, slotUnits, s }) => (
                          <tr key={t.name} className={dayDates + slotUnits > 0 ? "" : "text-slate-300"}>
                            <td className="py-2 pr-2 font-semibold text-slate-700">{t.shortname || t.name}</td>
                            <td className="py-2 pr-2 text-center">
                              <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${dayDates > 0 ? "bg-rose-100 text-rose-700" : "bg-slate-100 text-slate-400"}`}>{dayDates}</span>
                            </td>
                            <td className="py-2 pr-2 text-center">
                              <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${slotUnits > 0 ? "bg-amber-100 text-amber-700" : "bg-slate-100 text-slate-400"}`}>{slotUnits}</span>
                            </td>
                            <td className="py-2 pr-2 text-center text-slate-500">{s.close_actions ?? 0}</td>
                            <td className="py-2 pr-2 text-center text-slate-500">{s.open_actions ?? 0}</td>
                            <td className="py-2 text-center text-xs text-slate-500">{s.last_off_date ? formatThaiDateLabel(s.last_off_date) : "-"}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold text-slate-700">
                          <td className="py-2 pr-2">รวม</td>
                          <td className="py-2 pr-2 text-center">
                            <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs text-rose-700">{offStatTotals.days}</span>
                          </td>
                          <td className="py-2 pr-2 text-center">
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">{offStatTotals.slots}</span>
                          </td>
                          <td className="py-2 pr-2 text-center">{offStatTotals.closes}</td>
                          <td className="py-2 pr-2 text-center">{offStatTotals.opens}</td>
                          <td className="py-2 text-center">-</td>
                        </tr>
                      </tfoot>
                    </table>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ===== Alert popup ===== */}
        <AnimatePresence>
          {showAlert && (
            <motion.div
              key={Date.now()}
              initial={{ opacity: 0, y: -16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -16 }}
              className="fixed left-1/2 top-6 z-50 flex -translate-x-1/2 items-center gap-2 rounded-2xl bg-rose-500 px-5 py-3 text-sm font-bold text-white shadow-xl shadow-rose-500/30"
            >
              <AlertCircle className="h-5 w-5" />
              <span>กรุณาเลือกวันที่ก่อน</span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}