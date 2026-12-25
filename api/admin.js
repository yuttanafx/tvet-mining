import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { requireUser, settle, newUser, pendingUnits } from "../lib/core.js";

// ADMIN_UIDS = UID ของแอดมิน คั่นด้วย , (ตั้งใน Environment Variables)
const isAdmin = (uid) => (process.env.ADMIN_UIDS || "").split(",").map((s) => s.trim()).includes(uid);

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const me = await requireUser(req);
    if (!isAdmin(me)) return res.status(403).json({ error: `ไม่มีสิทธิ์แอดมิน (UID: ${me})` });
    const db = getFirestore();
    const { action, uid, rate, pageToken } = req.body || {};

    if (action === "list") {
      const page = await getAuth().listUsers(500, pageToken || undefined);
      if (!page.users.length) return res.status(200).json({ users: [] });
      const snaps = await db.getAll(...page.users.map((u) => db.doc(`users/${u.uid}`)));
      const users = await Promise.all(page.users.map(async (u, i) => {
        let d = snaps[i].data();
        if (!d) {
          // สมัครแล้วแต่ยังไม่มีเอกสาร: สร้างให้ (create จะไม่ทับของเดิม)
          d = newUser(u.email);
          await snaps[i].ref.create(d).catch((e) => { if (e.code !== 6) throw e; });
        }
        return { uid: u.uid, email: u.email || "", rate: d.rate || 0,
          balance: pendingUnits(d) / 10000, mining: !!d.startedAt, wallet: d.wallet || "" };
      }));
      return res.status(200).json({ users, next: page.pageToken || null });
    }

    if (action === "setRate") {
      const units = Math.round(Number(rate) * 10000);
      if (typeof uid !== "string" || !uid || !Number.isFinite(units) || units < 0 || Math.abs(units / 10000 - Number(rate)) > 1e-9)
        return res.status(400).json({ error: "กำลังขุดต้องเป็น 0 หรือมากกว่า และทศนิยมไม่เกิน 4 ตำแหน่ง" });
      await db.runTransaction(async (tx) => {
        const ref = db.doc(`users/${uid}`);
        const snap = await tx.get(ref);
        if (!snap.exists) throw new Error("ไม่พบผู้ใช้");
        const s = settle(snap.data(), Date.now()); // คิดยอดด้วยอัตราเดิมก่อนเปลี่ยน
        if (units === 0) s.startedAt = null;
        tx.update(ref, { ...s, rate: units / 10000 });
      });
      return res.status(200).json({ ok: true });
    }
    res.status(400).json({ error: "คำสั่งไม่ถูกต้อง" });
  } catch (e) {
    res.status(403).json({ error: e.message });
  }
}
