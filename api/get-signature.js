import { ethers } from "ethers";
import { getFirestore } from "firebase-admin/firestore";
import { requireUser, settle, pendingUnits } from "../lib/core.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const uid = await requireUser(req);
    const { userAddress } = req.body || {};           // ไม่รับ amount จากหน้าเว็บ
    if (!ethers.isAddress(userAddress)) return res.status(400).json({ error: "กระเป๋าไม่ถูกต้อง" });
    const address = ethers.getAddress(userAddress);
    const db = getFirestore();
    const units = await db.runTransaction(async (tx) => {
      const userRef = db.doc(`users/${uid}`);
      const walletRef = db.doc(`wallets/${address}`);
      const [u, w] = await Promise.all([tx.get(userRef), tx.get(walletRef)]);
      if (!u.exists) throw new Error("ยังไม่ได้รับสิทธิ์ขุด");
      const d = u.data();
      if (!(d.rate > 0)) throw new Error("บัญชีนี้ยังไม่ได้รับอนุมัติ หรือถูกระงับ กรุณาติดต่อแอดมิน");
      if (d.wallet && d.wallet !== address) throw new Error("บัญชีนี้ผูกกับกระเป๋าอื่นแล้ว");
      if (w.exists && w.data().uid !== uid) throw new Error("กระเป๋านี้ผูกกับบัญชีอื่นแล้ว");
      const s = settle(d, Date.now());
      if (pendingUnits({ ...d, ...s }) <= 0) throw new Error("ยังไม่มียอดขุด");
      s.startedAt = null; // หยุดขุดตอนโอน เพื่อให้โอนสำเร็จแล้วยอดเป็น 0
      // บัญชีที่เพิ่งผูกกระเป๋าครั้งแรกยังไม่เคยโอน (บัญชีเก่าปล่อยว่างไว้)
      tx.update(userRef, { ...s, wallet: address, ...(d.wallet ? {} : { claimedUnits: 0 }) });
      tx.set(walletRef, { uid });
      return s.minedUnits;
    });
    if (units <= 0) return res.status(400).json({ error: "ยังไม่มียอดขุด" });
    const amount = BigInt(units) * 10n ** 14n;        // 1 unit = 0.0001 TVE
    const wallet = new ethers.Wallet(process.env.SIGNER_PRIVATE_KEY);
    const hash = ethers.solidityPackedKeccak256(["address", "uint256"], [address, amount]);
    const signature = await wallet.signMessage(ethers.getBytes(hash));
    res.status(200).json({ signature, amount: amount.toString() });
  } catch (e) {
    res.status(403).json({ error: e.message });
  }
}
