import { ethers } from "ethers";

const CONTRACT = "0x19f728d5FbC11771a2519D88971384c8eC9BC133";
const abi = new ethers.Interface(["function claimTokens(uint256 totalCumulativeAmount, bytes signature)"]);
const RPC = process.env.POLYGON_RPC_URL || "https://polygon-bor-rpc.publicnode.com";

const TOKEN = "0xa5CF2B6A6E333924ECFaA5C9566578DA7cD571f7";
const erc20 = new ethers.Interface(["event Transfer(address indexed from, address indexed to, uint256 value)"]);

// Smart Account (เช่น MetaMask) ห่อคำสั่ง claimTokens ไว้ในธุรกรรมอีกชั้น
// ยอมรับเฉพาะเมื่อ 1) สัญญาจ่ายเหรียญเข้ากระเป๋านี้จริง 2) ยอดมีลายเซ็นที่เซิร์ฟเวอร์เราออกให้กระเป๋านี้
function wrappedClaim(tx, receipt, wallet) {
  const paid = receipt.logs.some((log) => {
    if (log.address.toLowerCase() !== TOKEN.toLowerCase()) return false;
    const e = erc20.parseLog(log);
    return e?.name === "Transfer" && e.args.from.toLowerCase() === CONTRACT.toLowerCase() &&
      e.args.to.toLowerCase() === wallet.toLowerCase();
  });
  if (!paid) return null;
  const signer = new ethers.Wallet(process.env.SIGNER_PRIVATE_KEY).address;
  const selector = abi.getFunction("claimTokens").selector.slice(2);
  const data = tx.data.toLowerCase();
  let best = null;
  for (let i = data.indexOf(selector, 2); i !== -1; i = data.indexOf(selector, i + 1)) {
    try {
      const [amount, signature] = abi.decodeFunctionData("claimTokens", "0x" + data.slice(i));
      const hash = ethers.solidityPackedKeccak256(["address", "uint256"], [wallet, amount]);
      if (ethers.verifyMessage(ethers.getBytes(hash), signature) === signer && (best === null || amount > best)) best = amount;
    } catch {} // ตำแหน่งนี้ไม่ใช่คำสั่ง claimTokens
  }
  return best;
}

// ยอดสะสมที่สัญญาบันทึกว่ากระเป๋านี้รับไปแล้ว (หน่วย 0.0001 TVE)
export async function claimedUnitsOnChain(wallet) {
  const provider = new ethers.JsonRpcProvider(RPC, 137, { staticNetwork: true });
  const c = new ethers.Contract(CONTRACT, ["function claimedAmounts(address) view returns (uint256)"], provider);
  return Number((await c.claimedAmounts(wallet)) / 10n ** 14n);
}

// อ่านผลจากบล็อกเชนเอง ไม่เชื่อยอดที่หน้าเว็บส่งมา
export async function checkClaim(txHash, wallet) {
  if (!ethers.isHexString(txHash, 32)) throw new Error("เลขธุรกรรมไม่ถูกต้อง");
  const provider = new ethers.JsonRpcProvider(RPC, 137, { staticNetwork: true });
  const [tx, receipt] = await Promise.all([provider.getTransaction(txHash), provider.getTransactionReceipt(txHash)]);
  if (!tx || !receipt) return { status: "pending" };
  if (!wallet) throw new Error("ธุรกรรมนี้ไม่ใช่การโอนของบัญชีนี้");
  const own = tx.from.toLowerCase() === wallet.toLowerCase();
  const direct = tx.to?.toLowerCase() === CONTRACT.toLowerCase();
  if (receipt.status !== 1) {
    if (!own) throw new Error("ธุรกรรมนี้ไม่ใช่การโอนของบัญชีนี้");
    return { status: "failed" };
  }
  let amount;
  if (direct && own) {
    const call = abi.parseTransaction({ data: tx.data });
    if (!call) throw new Error("ธุรกรรมนี้ไม่ใช่การโอนเหรียญ");
    amount = call.args[0];
  } else {
    amount = wrappedClaim(tx, receipt, wallet);
    if (amount === null) throw new Error("ธุรกรรมนี้ไม่ใช่การโอนของบัญชีนี้");
  }
  return { status: "ok", units: Number(amount / 10n ** 14n) };
}
