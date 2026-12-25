import { ethers } from "ethers";

const CONTRACT = "0x19f728d5FbC11771a2519D88971384c8eC9BC133";
const abi = new ethers.Interface(["function claimTokens(uint256 totalCumulativeAmount, bytes signature)"]);
const RPC = process.env.POLYGON_RPC_URL || "https://polygon-bor-rpc.publicnode.com";

// อ่านผลจากบล็อกเชนเอง ไม่เชื่อยอดที่หน้าเว็บส่งมา
export async function checkClaim(txHash, wallet) {
  if (!ethers.isHexString(txHash, 32)) throw new Error("เลขธุรกรรมไม่ถูกต้อง");
  const provider = new ethers.JsonRpcProvider(RPC, 137, { staticNetwork: true });
  const [tx, receipt] = await Promise.all([provider.getTransaction(txHash), provider.getTransactionReceipt(txHash)]);
  if (!tx || !receipt) return { status: "pending" };
  if (tx.to?.toLowerCase() !== CONTRACT.toLowerCase() || !wallet || tx.from.toLowerCase() !== wallet.toLowerCase())
    throw new Error("ธุรกรรมนี้ไม่ใช่การโอนของบัญชีนี้");
  if (receipt.status !== 1) return { status: "failed" };
  const call = abi.parseTransaction({ data: tx.data });
  if (!call) throw new Error("ธุรกรรมนี้ไม่ใช่การโอนเหรียญ");
  return { status: "ok", units: Number(call.args[0] / 10n ** 14n) };
}
