import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

const MAX_SESSION = 24 * 60 * 60; // ขุดต่อรอบได้ไม่เกิน 24 ชม.

export async function requireUser(req) {
  if (!getApps().length) initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
  const token = (req.headers.authorization || "").replace("Bearer ", "");
  if (!token) throw new Error("กรุณาล็อกอิน");
  return (await getAuth().verifyIdToken(token)).uid;
}

// คิดยอดจากเวลาของเซิร์ฟเวอร์เท่านั้น
export function settle(d, now) {
  let minedUnits = d.minedUnits || 0;
  let startedAt = d.startedAt || null;
  if (startedAt) {
    const sec = Math.floor(Math.min((now - startedAt) / 1000, MAX_SESSION));
    minedUnits += sec * Math.round((d.rate || 0) * 10000);
    startedAt = now - startedAt >= MAX_SESSION * 1000 ? null : now;
  }
  return { minedUnits, startedAt };
}

// minedUnits = ยอดสะสมทั้งหมด (สัญญาใช้ยอดสะสม), claimedUnits = ยอดที่โอนสำเร็จแล้ว
export function pendingUnits(d) {
  return Math.max(0, (d.minedUnits || 0) - (d.claimedUnits || 0));
}

// รีเซต: ทิ้งเหรียญที่ยังไม่โอน
export function resetUnclaimed(d) {
  // บัญชีเก่าที่เคยขอโอนก่อนมี claimedUnits: ไม่รู้ว่าโอนไปเท่าไร ห้ามเดา
  if (d.wallet && d.claimedUnits === undefined)
    throw new Error("ต้องโอนสำเร็จ 1 ครั้งก่อน จึงจะรีเซตได้");
  return { minedUnits: d.claimedUnits || 0, startedAt: null };
}

// บันทึกการโอนที่สำเร็จ (เรียกซ้ำด้วยธุรกรรมเดิมได้ ยอดไม่เปลี่ยน)
export function applyClaim(d, units) {
  const claimedUnits = Math.max(d.claimedUnits || 0, units);
  return { claimedUnits, minedUnits: Math.max(d.minedUnits || 0, claimedUnits) };
}

// สมาชิกใหม่: rate 0 = รอแอดมินอนุมัติ
export function newUser(email) {
  return { email: email || "", rate: 0, minedUnits: 0, startedAt: null };
}
