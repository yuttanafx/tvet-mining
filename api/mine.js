import { getFirestore } from "firebase-admin/firestore";
import { requireUser, settle } from "../lib/core.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const uid = await requireUser(req);
    const action = req.body?.action;
    const db = getFirestore();
    const out = await db.runTransaction(async (tx) => {
      const ref = db.doc(`users/${uid}`);
      const u = await tx.get(ref);
      if (!u.exists) throw new Error(`ยังไม่ได้รับสิทธิ์ขุด (สร้างเอกสาร users/${uid})`);
      const d = u.data(), now = Date.now();
      const s = settle(d, now);
      if (action === "start" && !s.startedAt) s.startedAt = now;
      if (action === "stop") s.startedAt = null;
      tx.update(ref, s);
      return { balance: s.minedUnits / 10000, mining: !!s.startedAt, rate: d.rate };
    });
    res.status(200).json(out);
  } catch (e) {
    res.status(403).json({ error: e.message });
  }
}
