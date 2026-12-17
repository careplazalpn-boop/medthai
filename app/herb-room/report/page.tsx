"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Leaf, ChevronLeft, ChevronRight, Loader2, Download, Search, Trophy } from "lucide-react";
import * as XLSX from "xlsx";
import { saveAs } from "file-saver";
import { useAuth } from "@/context/AuthContext";

function todayTH() {
  const n = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  const p = (x: number) => String(x).padStart(2, "0");
  return `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())}`;
}
function formatThaiDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d)}/${p(m)}/${y + 543}`;
}
const SEX_LABEL: Record<string, string> = { male: "ชาย", female: "หญิง", unknown: "ไม่ระบุ" };
const ENTITLEMENT_LABEL: Record<string, string> = {
  direct_central: "เบิกตรงกรมบัญชีกลาง",
  direct_local: "เบิกตรง อปท.",
  uc: "บัตรทอง UC",
  paid: "ชำระเงิน",
};
const ENTITLEMENT_BADGE: Record<string, string> = {
  direct_central: "bg-sky-100 text-sky-800 border-sky-300",
  direct_local: "bg-indigo-100 text-indigo-800 border-indigo-300",
  uc: "bg-amber-100 text-amber-800 border-amber-300",
  paid: "bg-emerald-100 text-emerald-800 border-emerald-300",
};
function entitlementLabel(v?: string | null) {
  return ENTITLEMENT_LABEL[v || ""] || "ไม่ระบุ";
}
function entitlementBadgeClass(v?: string | null) {
  return ENTITLEMENT_BADGE[v || ""] || "bg-gray-100 text-gray-600 border-gray-300";
}

export default function HerbRoomReportPage() {
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";

  const today = todayTH();
  const [from, setFrom] = useState(today.slice(0, 8) + "01");
  const [to, setTo] = useState(today);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [q, setQ] = useState("");
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const exportToExcel = async () => {
    setExporting(true);
    try {
      const res = await fetch(`/api/herb-room/report?from=${from}&to=${to}&export=true${q ? `&q=${encodeURIComponent(q)}` : ""}`);
      const d = await res.json();
      if (!d?.success || !d.sessions?.length) { alert("ไม่มีข้อมูลให้ export"); return; }
      const sexLabel = (sx: string) =>
        ["1","ชาย","M","m","male"].includes(String(sx)) ? "ชาย"
        : ["2","หญิง","F","f","female"].includes(String(sx)) ? "หญิง" : "ไม่ระบุ";
      const rows = d.sessions.map((r: any, i: number) => ({
        "ลำดับ": i + 1,
        "วันที่": formatThaiDate(r.service_date),
        "ผู้รับบริการ": r.patient_name,
        "HN": r.hn || "-",
        "เลขบัตรประชาชน": r.id_card_number || "-",
        "เพศ": sexLabel(r.sex),
        "จำนวนรอบ": r.rounds_count,
        "สิทธิการรักษา": entitlementLabel(r.entitlement),
        "รายละเอียดรอบ": (r.rounds || []).map((x: any) =>
          `รอบ${x.round_no}: ${x.planned_in}-${x.planned_out}` +
          (x.actual_in ? ` เข้า${x.actual_in}` : "") +
          (x.actual_out ? ` ออก${x.actual_out}` : "") +
          ` (${({ scheduled: "รอเข้า", in_service: "กำลังให้บริการ", finished: "เสร็จแล้ว", cancelled: "ยกเลิก" } as any)[x.status] || x.status})`
        ).join(" | ") || "-",
        "สถานะ": ({ active: "กำลังให้บริการ", completed: "เสร็จสิ้น", cancelled: "ยกเลิก" } as any)[r.status] || r.status,
        "บันทึกโดย": r.created_by || "-",
      }));
      const ws = XLSX.utils.json_to_sheet(rows);
      ws["!cols"] = Object.keys(rows[0]).map(k => ({ wch: k === "ผู้รับบริการ" ? 25 : k === "เลขบัตรประชาชน" ? 18 : 12 }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "HerbRoom");
      const buf = XLSX.write(wb, { bookType: "xlsx", type: "array" });
      saveAs(new Blob([buf], { type: "application/octet-stream" }), `herb-room-report-${from}_${to}.xlsx`);
    } catch { alert("เกิดข้อผิดพลาดในการ export"); }
    finally { setExporting(false); }
  };

  const fetchReport = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/herb-room/report?from=${from}&to=${to}&page=${page}&limit=${limit}${q ? `&q=${encodeURIComponent(q)}` : ""}`);
      const d = await res.json();
      if (d?.success) { setData(d); setError(""); }
      else setError(d?.message || "โหลดข้อมูลไม่สำเร็จ");
    } catch { setError("เกิดข้อผิดพลาดในการเชื่อมต่อ"); }
    finally { setLoading(false); }
  }, [from, to, page, limit, q]);

  useEffect(() => { if (isAdmin) fetchReport(); }, [isAdmin, fetchReport]);

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center p-4">
        <div className="bg-white rounded-xl shadow p-8 text-center max-w-md">
          <p className="text-gray-600 mb-4">หน้านี้สำหรับ Admin เท่านั้น</p>
          <button onClick={() => router.push("/")} className="px-4 py-2 bg-emerald-600 text-white rounded-lg">กลับหน้าหลัก</button>
        </div>
      </div>
    );
  }

  const s = data?.summary;
  const statusLabel: Record<string, string> = { active: "กำลังให้บริการ", completed: "เสร็จสิ้น", cancelled: "ยกเลิก" };

  return (
    <div className="min-h-screen bg-gray-100">
      <div className="max-w-5xl mx-auto px-3 py-6 pt-20">
        <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Leaf className="w-6 h-6 text-emerald-600" />
            <h1 className="text-xl sm:text-2xl font-bold text-gray-800">รายงานบริการห้องอบสมุนไพร</h1>
          </div>
          <button onClick={() => router.push("/herb-room")} className="px-3 py-1.5 bg-white border rounded-lg text-sm text-gray-600 hover:bg-gray-100">← กลับหน้าบริการ</button>
        </div>

        {/* date range filter */}
        <div className="bg-white rounded-xl shadow p-4 mb-4 flex flex-wrap items-center gap-3">
          <label className="text-sm text-gray-600 flex items-center gap-1">จาก
            <input type="date" value={from} max={to} onChange={e => { setFrom(e.target.value); setPage(1); }}
              className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm" />
          </label>
          <label className="text-sm text-gray-600 flex items-center gap-1">ถึง
            <input type="date" value={to} min={from} max={today} onChange={e => { setTo(e.target.value); setPage(1); }}
              className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm" />
          </label>
          <button onClick={fetchReport} className="px-4 py-1.5 bg-emerald-600 text-white rounded-lg text-sm font-semibold hover:bg-emerald-700">แสดงรายงาน</button>
          <div className="relative">
            <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={q}
              onChange={e => { setQ(e.target.value); setPage(1); }}
              placeholder="ค้นหาผู้รับบริการ (ชื่อ / HN / เลขบัตร)"
              className="border border-gray-300 rounded-lg pl-8 pr-3 py-1.5 text-sm w-64"
            />
          </div>
          <button onClick={exportToExcel} disabled={exporting}
            className="px-4 py-1.5 bg-white border border-emerald-500 text-emerald-700 rounded-lg text-sm font-semibold hover:bg-emerald-50 flex items-center gap-1 disabled:opacity-50">
            {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />} Excel
          </button>
          <label className="text-sm text-gray-600 flex items-center gap-1 ml-auto">แสดง
            <select value={limit} onChange={e => { setLimit(Number(e.target.value)); setPage(1); }}
              className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm bg-white">
              {[10, 20, 50, 100].map(n => <option key={n} value={n}>{n} รายการ</option>)}
            </select>
          </label>
        </div>

        {/* summary cards */}
        {s && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
            <div className="bg-white rounded-xl shadow p-4"><div className="text-xs text-gray-500">ผู้รับบริการ</div><div className="text-2xl font-bold text-emerald-700">{s.sessions}</div></div>
            <div className="bg-white rounded-xl shadow p-4"><div className="text-xs text-gray-500">จำนวนรอบ</div><div className="text-2xl font-bold text-blue-700">{s.rounds}</div></div>
            <div className="bg-white rounded-xl shadow p-4"><div className="text-xs text-gray-500">ชาย / หญิง</div><div className="text-lg font-bold text-gray-800">{s.sex.male} / {s.sex.female}</div></div>
            <div className="bg-white rounded-xl shadow p-4"><div className="text-xs text-gray-500">ไม่ระบุเพศ</div><div className="text-2xl font-bold text-gray-500">{s.sex.unknown}</div></div>
          </div>
        )}

        {loading ? (
          <div className="flex justify-center py-16"><Loader2 className="w-8 h-8 animate-spin text-emerald-600" /></div>
        ) : error ? (
          <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm">{error}</div>
        ) : (
          <>
            <div className="bg-white rounded-xl shadow overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-gray-600 text-xs">
                    <tr>
                      <th className="px-4 py-3 text-center">#</th>
                      <th className="px-4 py-3 text-left">วันที่</th>
                      <th className="px-4 py-3 text-left">ผู้รับบริการ</th>
                      <th className="px-4 py-3 text-left">HN / บัตร</th>
                      <th className="px-4 py-3 text-center">เพศ</th>
                      <th className="px-4 py-3 text-center">รอบ</th>
                      <th className="px-4 py-3 text-center">สิทธิการรักษา</th>
                      <th className="px-4 py-3 text-center">สถานะ</th>
                      <th className="px-4 py-3 text-left">บันทึกโดย</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {(data?.sessions || []).length === 0 && (
                      <tr><td colSpan={9} className="px-4 py-10 text-center text-gray-500">ไม่มีข้อมูลในช่วงที่เลือก</td></tr>
                    )}
                    {(data?.sessions || []).map((r: any, idx: number) => (
                      <Fragment key={r.id}>
                      <tr onClick={() => setExpandedId(expandedId === r.id ? null : r.id)}
                        className={`hover:bg-gray-50 cursor-pointer ${expandedId === r.id ? "bg-emerald-50/60" : ""}`}>
                        <td className="px-4 py-3 text-center text-gray-500 font-semibold">{(page - 1) * limit + idx + 1}</td>
                        <td className="px-4 py-3 whitespace-nowrap">{formatThaiDate(r.service_date)}</td>
                        <td className="px-4 py-3 font-medium text-gray-800">{r.patient_name}</td>
                        <td className="px-4 py-3 text-xs text-gray-500">HN: {r.hn || "-"}{r.id_card_number ? ` · บัตร: ${r.id_card_number}` : ""}</td>
                        <td className="px-4 py-3 text-center">{r.sex ? SEX_LABEL[["1","ชาย","M","m","male"].includes(String(r.sex)) ? "male" : ["2","หญิง","F","f","female"].includes(String(r.sex)) ? "female" : "unknown"] || "-" : "-"}</td>
                        <td className="px-4 py-3 text-center font-semibold">{r.rounds_count}</td>
                        <td className="px-4 py-3 text-center">
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${entitlementBadgeClass(r.entitlement)}`}>
                            {entitlementLabel(r.entitlement)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span className={`px-2 py-0.5 rounded-full text-xs font-semibold border ${
                            r.status === "completed" ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : r.status === "cancelled" ? "bg-gray-100 text-gray-500 border-gray-300"
                            : "bg-blue-50 text-blue-700 border-blue-200"}`}>
                            {statusLabel[r.status] || r.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-500">{r.created_by || "-"}</td>
                      </tr>
                      {expandedId === r.id && (
                        <tr className="bg-emerald-50/40">
                          <td colSpan={9} className="px-6 py-3">
                            <div className="text-xs font-bold text-emerald-800 mb-1.5">รายละเอียดรอบการให้บริการ</div>
                            <div className="flex flex-wrap gap-2">
                              {(r.rounds || []).length === 0 && <span className="text-xs text-gray-400">ไม่มีรอบ</span>}
                              {(r.rounds || []).map((x: any) => (
                                <div key={x.round_no} className="bg-white border border-emerald-200 rounded-lg px-3 py-1.5 text-xs">
                                  <span className="font-bold text-gray-700">รอบ {x.round_no}</span>
                                  <span className="text-gray-600 ml-1">{x.planned_in}–{x.planned_out}</span>
                                  {x.actual_in && <span className="text-gray-500 ml-1">· เข้า {x.actual_in}</span>}
                                  {x.actual_out && <span className="text-gray-500 ml-1">· ออก {x.actual_out}</span>}
                                  <span className={`ml-1 px-1.5 py-0.5 rounded border font-semibold ${
                                    x.status === "finished" ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                    : x.status === "in_service" ? "bg-orange-50 text-orange-700 border-orange-200"
                                    : x.status === "cancelled" ? "bg-gray-100 text-gray-500 border-gray-300"
                                    : "bg-blue-50 text-blue-700 border-blue-200"}`}>
                                    {({ scheduled: "รอเข้า", in_service: "กำลังให้บริการ", finished: "เสร็จแล้ว", cancelled: "ยกเลิก" } as any)[x.status] || x.status}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* pagination */}
            {data && data.totalPages > 1 && (
              <div className="flex items-center justify-center gap-3 mt-4">
                <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1}
                  className="p-2 bg-white rounded-lg shadow hover:bg-gray-100 disabled:opacity-40"><ChevronLeft className="w-5 h-5" /></button>
                <span className="text-sm text-gray-600">หน้า {page} / {data.totalPages} (ทั้งหมด {data.total} รายการ)</span>
                <button onClick={() => setPage(p => Math.min(data.totalPages, p + 1))} disabled={page >= data.totalPages}
                  className="p-2 bg-white rounded-lg shadow hover:bg-gray-100 disabled:opacity-40"><ChevronRight className="w-5 h-5" /></button>
              </div>
            )}

            {/* top 10 ผู้รับบริการ — แยกจากตารางรายงาน */}
            {data?.top?.length > 0 && (
              <div className="mt-6 rounded-xl overflow-hidden shadow-lg border border-amber-200">
                <div className="bg-gradient-to-r from-amber-500 to-orange-500 px-4 py-3 flex items-center gap-2">
                  <Trophy className="w-5 h-5 text-white" />
                  <h2 className="font-bold text-white">อันดับผู้รับบริการสูงสุด 10 อันดับ</h2>
                  <span className="ml-auto text-xs text-amber-100">({formatThaiDate(from)} – {formatThaiDate(to)})</span>
                </div>
                <div className="bg-amber-50/60 p-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
                    {data.top.map((t: any, i: number) => (
                      <div key={`${t.patient_name}-${t.hn}-${i}`}
                        className="flex items-center gap-3 py-2 border-b border-amber-100 last:border-0 text-sm">
                        <span className={`w-8 h-8 flex items-center justify-center rounded-full text-sm font-extrabold shrink-0 shadow-sm ${
                          i === 0 ? "bg-gradient-to-br from-amber-400 to-yellow-500 text-white"
                          : i === 1 ? "bg-gradient-to-br from-gray-300 to-gray-400 text-white"
                          : i === 2 ? "bg-gradient-to-br from-amber-700 to-amber-800 text-white"
                          : "bg-white text-gray-600 border border-gray-200"
                        }`}>{i + 1}</span>
                        <div className="flex-1 min-w-0">
                          <div className="font-semibold text-gray-800 truncate">{t.patient_name}</div>
                          <div className="text-xs text-gray-500">HN: {t.hn || "-"} · {t.service_days} วันที่เข้ารับ</div>
                        </div>
                        <div className="text-right shrink-0 bg-white rounded-lg px-2.5 py-1 border border-amber-200">
                          <div className="font-bold text-emerald-700 leading-tight">{t.visits} ครั้ง</div>
                          <div className="text-xs text-gray-500 leading-tight">{t.rounds} รอบ</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
