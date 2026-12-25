import { ethers } from "ethers";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { requireUser, settle, newUser, pendingUnits, resetUnclaimed, applyClaim } from "../lib/core.js";
import { checkClaim } from "../lib/claim.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const uid = await requireUser(req);
    const action = req.body?.action;
    const db = getFirestore();
    const { email } = await getAuth().getUser(uid);
    // สมาชิกขอเปลี่ยนกระเป๋า: บันทึกคำขอไว้ให้แอดมินอนุมัติ
    if (action === "requestWallet") {
      if (!ethers.isAddress(req.body.newWallet)) throw new Error("ที่อยู่กระเป๋าไม่ถูกต้อง");
      const address = ethers.getAddress(req.body.newWallet);
      const ref = db.doc(`users/${uid}`);
      const d = (await ref.get()).data();
      if (!(d?.rate > 0)) throw new Error("บัญชีนี้ยังไม่ได้รับอนุมัติ หรือถูกระงับ กรุณาติดต่อแอดมิน");
      if (!d.wallet) throw new Error("ยังไม่ได้ผูกกระเป๋า กดโอนด้วยกระเป๋าใหม่ได้เลย");
      if (d.wallet === address) throw new Error("เป็นกระเป๋าเดิมอยู่แล้ว");
      const w = await db.doc(`wallets/${address}`).get();
      if (w.exists && w.data().uid !== uid) throw new Error("กระเป๋านี้ผูกกับบัญชีอื่นแล้ว");
      await ref.update({ walletRequest: address });
      return res.status(200).json({ ok: true });
    }
    let claim = null;
    if (action === "confirm") {
      const snap = await db.doc(`users/${uid}`).get();
      claim = await checkClaim(req.body.txHash, snap.data()?.wallet);
    }
    const out = await db.runTransaction(async (tx) => {
      const ref = db.doc(`users/${uid}`);
      const u = await tx.get(ref);
      // สมาชิกใหม่: สร้างเอกสารให้อัตโนมัติ
      const d = u.exists ? u.data() : newUser(email);
      const now = Date.now();
      let s = settle(d, now);
      if (action === "start" && !s.startedAt) s.startedAt = now;
      if (action === "stop") s.startedAt = null;
      if (action === "reset" && d.rate > 0) s = resetUnclaimed(d);
      if (claim?.status === "ok") Object.assign(s, applyClaim({ ...d, ...s }, claim.units));
      if (!(d.rate > 0)) s.startedAt = null;
      tx.set(ref, { ...d, ...s });
      return { approved: d.rate > 0, balance: pendingUnits({ ...d, ...s }) / 10000, mining: !!s.startedAt, rate: d.rate };
    });
    // ตรวจหลัง transaction เพื่อให้เอกสารสมาชิกใหม่ถูกบันทึกก่อน
    if (!out.approved) return res.status(403).json({ error: "บัญชีนี้ยังไม่ได้รับอนุมัติ หรือถูกระงับ กรุณาติดต่อแอดมิน" });
    res.status(200).json({ ...out, claim: claim?.status });
  } catch (e) {
    res.status(403).json({ error: e.message });
  }
}
