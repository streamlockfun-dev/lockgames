const { Connection, PublicKey, Keypair, Transaction, TransactionInstruction, SystemProgram, SYSVAR_SLOT_HASHES_PUBKEY } = require('@solana/web3.js');

const RPC = 'https://api.devnet.solana.com';
const PROGRAM_ID = new PublicKey('EGcSm7UMv723722XWjQNekyqnBkzSAfwnKCMmnib7zvH');
const VRF_PROGRAM_ID = new PublicKey('Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz');
const DEFAULT_QUEUE = new PublicKey('Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh');
const TRIGGER_DISC = Buffer.from([121,238,5,71,167,160,211,124]);
const INIT_DISC = Buffer.from([132,251,146,199,134,119,21,221]);

async function main() {
  const drawIdNum = parseInt(process.argv[2] || '0');
  if (!drawIdNum) { console.error('Usage: node test-vrf.js <drawId>'); return; }

  const secret = process.env.FAUCET_PAYER_SECRET;
  if (!secret) { console.error('FAUCET_PAYER_SECRET not set'); return; }
  const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(secret)));
  const conn = new Connection(RPC, 'confirmed');

  const drawId = BigInt(drawIdNum);
  const [drawStatePda] = PublicKey.findProgramAddressSync(
    [Buffer.from('draw'), Buffer.from(new BigUint64Array([drawId]).buffer)],
    PROGRAM_ID
  );
  const [programIdentityPda] = PublicKey.findProgramAddressSync(
    [Buffer.from('identity')],
    PROGRAM_ID
  );

  // Check if PDA exists, init if not
  let info = await conn.getAccountInfo(drawStatePda);
  if (!info) {
    console.log('DrawState not found, initializing...');
    const ts = BigInt(Math.floor(Date.now()/1000) + 5); // 5s from now
    const drawIdBuf = Buffer.from(new BigUint64Array([drawId]).buffer);
    const tsBuf = Buffer.from(new BigInt64Array([ts]).buffer);
    const initIx = new TransactionInstruction({
      programId: PROGRAM_ID,
      keys: [
        { pubkey: payer.publicKey, isSigner: true, isWritable: true },
        { pubkey: drawStatePda, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: Buffer.concat([INIT_DISC, drawIdBuf, tsBuf]),
    });
    const initTx = new Transaction().add(initIx);
    initTx.feePayer = payer.publicKey;
    initTx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
    initTx.sign(payer);
    const initSig = await conn.sendRawTransaction(initTx.serialize());
    await conn.confirmTransaction(initSig, 'confirmed');
    console.log('Initialized:', initSig);
    console.log('Waiting 6s for draw timestamp...');
    await new Promise(r => setTimeout(r, 6000));
    info = await conn.getAccountInfo(drawStatePda);
  }

  const phase = info.data[8+8+8+8+8+1+7];
  console.log('Phase:', ['Open','Drawing','Claiming','Closed'][phase]);
  if (phase !== 0) { console.log('Not Open, cannot trigger'); return; }

  // Send trigger_draw
  const drawIdBuf = Buffer.from(new BigUint64Array([drawId]).buffer);
  const ix = new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: payer.publicKey, isSigner: true, isWritable: true },
      { pubkey: drawStatePda, isSigner: false, isWritable: true },
      { pubkey: DEFAULT_QUEUE, isSigner: false, isWritable: true },
      { pubkey: programIdentityPda, isSigner: false, isWritable: false },
      { pubkey: VRF_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_SLOT_HASHES_PUBKEY, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([TRIGGER_DISC, drawIdBuf]),
  });

  const tx = new Transaction().add(ix);
  tx.feePayer = payer.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
  tx.sign(payer);

  const t0 = Date.now();
  console.log('Sending trigger_draw...');
  try {
    const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false });
    console.log('TX confirmed:', sig, `(${Date.now()-t0}ms)`);
    await conn.confirmTransaction(sig, 'confirmed');
    console.log('Confirmed at', Date.now()-t0, 'ms');

    // Poll for VRF callback (90s, every 2s)
    for (let i = 0; i < 45; i++) {
      await new Promise(r => setTimeout(r, 2000));
      const acc = await conn.getAccountInfo(drawStatePda);
      if (!acc) continue;
      const p = acc.data[8+8+8+8+8+1+7];
      const elapsed = Math.floor((Date.now()-t0)/1000);
      if (p === 2) {
        const hasNums = acc.data[8+8+8+8+8] === 1;
        console.log(`VRF callback received at ${elapsed}s!`);
        if (hasNums) {
          const nums = Array.from(acc.data.subarray(8+8+8+8+8+1, 8+8+8+8+8+1+7));
          console.log('Winning numbers:', nums);
        }
        return;
      }
      if (i % 5 === 0) console.log(`Polling... ${elapsed}s (phase=${p})`);
    }
    console.log('Timeout after 90s');
  } catch(e) {
    console.error('TX FAILED:', e.message);
    if (e.logs) console.error('Logs:\n' + e.logs.join('\n'));
  }
}
main();
