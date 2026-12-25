import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { requireUser, settle } from "../lib/core.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const uid = await requireUser(req);
    const action = req.body?.action;
    const db = getFirestore();
    const { email } = await getAuth().getUser(uid);
    const out = await db.runTransaction(async (tx) => {
      const ref = db.doc(`users/${uid}`);
      const u = await tx.get(ref);
      // สมาชิกใหม่: สร้างเอกสารให้อัตโนมัติ
      // DEFAULT_RATE ไม่ได้ตั้ง = 0 = รอแอดมินอนุมัติ
      const d = u.exists ? u.data()
        : { email, rate: Number(process.env.DEFAULT_RATE) || 0, minedUnits: 0, startedAt: null };
      const now = Date.now();
      const s = settle(d, now);
      if (action === "start" && !s.startedAt) s.startedAt = now;
      if (action === "stop") s.startedAt = null;
      if (!(d.rate > 0)) s.startedAt = null;
      tx.set(ref, { ...d, ...s });
      return { balance: s.minedUnits / 10000, mining: !!s.startedAt, rate: d.rate };
    });
    res.status(200).json(out);
  } catch (e) {
    res.status(403).json({ error: e.message });
  }
}
