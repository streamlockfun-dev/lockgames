/**
 * Initialize the staking program on devnet.
 * Creates Config PDA, $LOCK mint (Token-2022), and $LOCK vault.
 * Run once: node scripts/init-staking.js
 */
const { Connection, Keypair, PublicKey, SystemProgram } = require("@solana/web3.js");
const { Program, AnchorProvider, Wallet, BN } = require("@coral-xyz/anchor");
const fs = require("fs");
const path = require("path");

const STAKING_PROGRAM_ID = new PublicKey("YZshQ49EcyisAsGJ5hWpqSW6q62LzvyybTrwcMN5WcC");
const TOKEN_2022_PROGRAM_ID = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
const LOCK_TOKEN_DECIMALS = 9;

async function main() {
  // Load deployer keypair
  const keypairPath = path.resolve(process.env.HOME, ".config/solana/deployer-devnet.json");
  const secretKey = JSON.parse(fs.readFileSync(keypairPath, "utf-8"));
  const admin = Keypair.fromSecretKey(Uint8Array.from(secretKey));
  console.log("Admin:", admin.publicKey.toBase58());

  // Connect to devnet
  const connection = new Connection("https://api.devnet.solana.com", "confirmed");
  const wallet = new Wallet(admin);
  const provider = new AnchorProvider(connection, wallet, { commitment: "confirmed" });

  // Load IDL
  const idlPath = path.resolve(__dirname, "../target/idl/staking.json");
  const idl = JSON.parse(fs.readFileSync(idlPath, "utf-8"));
  const program = new Program(idl, provider);

  // Derive PDAs
  const [configPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    STAKING_PROGRAM_ID
  );
  const [lockMintPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("lock_mint")],
    STAKING_PROGRAM_ID
  );
  const [lockVaultPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("lock_vault")],
    STAKING_PROGRAM_ID
  );

  console.log("Config PDA:", configPda.toBase58());
  console.log("Lock Mint PDA:", lockMintPda.toBase58());
  console.log("Lock Vault PDA:", lockVaultPda.toBase58());

  // Check if already initialized
  const configAccount = await connection.getAccountInfo(configPda);
  if (configAccount) {
    console.log("Staking program already initialized!");
    return;
  }

  console.log("\nInitializing staking program...");

  const tx = await program.methods
    .initialize(LOCK_TOKEN_DECIMALS)
    .accounts({
      admin: admin.publicKey,
      config: configPda,
      lockMint: lockMintPda,
      lockVault: lockVaultPda,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .signers([admin])
    .rpc();

  console.log("Initialization tx:", tx);
  console.log("\nDone! $LOCK mint address:", lockMintPda.toBase58());
  console.log("\nAdd to .env.local:");
  console.log(`NEXT_PUBLIC_LOCK_MINT=${lockMintPda.toBase58()}`);
}

main().catch((err) => {
  console.error("Error:", err);
  process.exit(1);
});
