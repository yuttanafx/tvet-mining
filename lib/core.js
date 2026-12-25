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

// สมาชิกใหม่: rate 0 = รอแอดมินอนุมัติ
export function newUser(email) {
  return { email: email || "", rate: 0, minedUnits: 0, startedAt: null };
}
