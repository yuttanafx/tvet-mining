import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { requireUser, settle, newUser, pendingUnits } from "../lib/core.js";
import { claimedUnitsOnChain } from "../lib/claim.js";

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
          balance: pendingUnits(d) / 10000, mining: !!d.startedAt, wallet: d.wallet || "", walletRequest: d.walletRequest || "" };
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
    // รีเซตกระเป๋าสมาชิก: walletInfo = ดูอย่างเดียว, resetPrep = ก่อนส่งธุรกรรม, resetDone = หลังสัญญารีเซตแล้ว
    if (["walletInfo", "resetPrep", "resetDone"].includes(action)) {
      if (typeof uid !== "string" || !uid) return res.status(400).json({ error: "ไม่พบผู้ใช้" });
      const ref = db.doc(`users/${uid}`);
      const wallet = (await ref.get()).data()?.wallet;
      if (!wallet) throw new Error("ผู้ใช้นี้ยังไม่ได้ผูกกระเป๋า");
      const chain = await claimedUnitsOnChain(wallet);
      if (action === "resetDone" && chain !== 0) throw new Error("บนเชนยังไม่ถูกรีเซต");
      let d;
      await db.runTransaction(async (tx) => {
        d = (await tx.get(ref)).data();
        if (action === "walletInfo") return;
        const s = { ...settle(d, Date.now()), startedAt: null };
        if (action === "resetPrep") {
          // บันทึกยอดที่โอนไปแล้วจริงก่อน กันจ่ายซ้ำ
          s.claimedUnits = Math.max(d.claimedUnits || 0, chain);
          s.minedUnits = Math.max(s.minedUnits, s.claimedUnits);
        } else {
          // สัญญานับใหม่จาก 0: เหลือเฉพาะยอดที่ยังไม่โอน
          s.minedUnits = pendingUnits({ ...d, ...s });
          s.claimedUnits = 0;
        }
        tx.update(ref, s);
        d = { ...d, ...s };
      });
      return res.status(200).json({ wallet, claimed: chain / 10000, pending: pendingUnits(d) / 10000 });
    }
    // คำขอเปลี่ยนกระเป๋า: อนุมัติ หรือปฏิเสธ
    if (action === "approveWallet" || action === "rejectWallet") {
      if (typeof uid !== "string" || !uid) return res.status(400).json({ error: "ไม่พบผู้ใช้" });
      const ref = db.doc(`users/${uid}`);
      const before = (await ref.get()).data();
      const next = before?.walletRequest;
      // แอดมินต้องอนุมัติที่อยู่เดียวกับที่เห็นบนจอ
      if (!next || next !== req.body.wallet) throw new Error("คำขอเปลี่ยนไปแล้ว กรุณารีเฟรช");
      if (action === "rejectWallet") {
        await ref.update({ walletRequest: "" });
        return res.status(200).json({ ok: true });
      }
      const [oldClaimed, newClaimed] = await Promise.all([claimedUnitsOnChain(before.wallet), claimedUnitsOnChain(next)]);
      if (newClaimed > 0) throw new Error("กระเป๋าใหม่เคยรับเหรียญจากสัญญานี้แล้ว ใช้ไม่ได้");
      await db.runTransaction(async (tx) => {
        const newRef = db.doc(`wallets/${next}`);
        const [u, w] = await Promise.all([tx.get(ref), tx.get(newRef)]);
        const d = u.data();
        if (d.walletRequest !== next || d.wallet !== before.wallet) throw new Error("ข้อมูลเปลี่ยนไปแล้ว กรุณารีเฟรช");
        if (w.exists && w.data().uid !== uid) throw new Error("กระเป๋านี้ผูกกับบัญชีอื่นแล้ว");
        const s = settle(d, Date.now());
        // หักยอดที่โอนแล้วออก (ใช้ค่าที่มากกว่าระหว่างเว็บกับเชน) กันจ่ายซ้ำ
        const claimed = Math.max(d.claimedUnits || 0, oldClaimed);
        tx.update(ref, { minedUnits: Math.max(0, s.minedUnits - claimed), claimedUnits: 0,
          startedAt: null, wallet: next, walletRequest: "" });
        tx.delete(db.doc(`wallets/${d.wallet}`));
        tx.set(newRef, { uid });
      });
      return res.status(200).json({ ok: true });
    }
    res.status(400).json({ error: "คำสั่งไม่ถูกต้อง" });
  } catch (e) {
    res.status(403).json({ error: e.message });
  }
}
