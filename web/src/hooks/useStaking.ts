"use client";

import { useCallback, useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import {
  PublicKey,
  Transaction,
  TransactionInstruction,
  SystemProgram,
} from "@solana/web3.js";
import {
  STAKING_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  LOCK_TOKEN_DECIMALS,
} from "@/constants";
import {
  deriveConfigPda,
  deriveLockMintPda,
  deriveLockVaultPda,
  deriveUserStakePda,
  parseStakingConfig,
  parseUserStake,
  calculateCredits,
  getMultiplier,
  StakingConfig,
  UserStake,
  STAKING_IDL,
} from "@/idl/staking";
import { showTxSuccess, showTxError } from "@/components/shared/TransactionToast";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { notifyCreditsChanged } from "@/hooks/useCredits";

// ---------------------------------------------------------------------------
// IDL discriminators (from staking.json)
// ---------------------------------------------------------------------------

const DISC_FAUCET_MINT = Buffer.from([47, 229, 221, 88, 0, 56, 156, 38]);
const DISC_STAKE_LOCK = Buffer.from([75, 131, 36, 194, 172, 29, 122, 94]);
const DISC_UNSTAKE_LOCK = Buffer.from([61, 226, 73, 237, 195, 240, 235, 160]);

// UserStake account discriminator
const USER_STAKE_DISC = Buffer.from([102, 53, 163, 107, 9, 138, 87, 153]);

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

export interface StakingState {
  config: StakingConfig | null;
  lockMint: PublicKey | null;
  lockBalance: bigint;
  stakes: UserStake[];
  stakePdas: PublicKey[];
  loading: boolean;
  staking: boolean;
  unstaking: boolean;
  fauceting: boolean;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useStaking() {
  const { connection } = useConnection();
  const { publicKey, sendTransaction, connected } = useWallet();

  const [state, setState] = useState<StakingState>({
    config: null,
    lockMint: null,
    lockBalance: BigInt(0),
    stakes: [],
    stakePdas: [],
    loading: true,
    staking: false,
    unstaking: false,
    fauceting: false,
  });

  const isProgramDeployed = !STAKING_PROGRAM_ID.equals(PublicKey.default);

  // -----------------------------------------------------------------------
  // Fetch config, $LOCK balance, and active stakes
  // -----------------------------------------------------------------------
  const fetchState = useCallback(async () => {
    if (!isProgramDeployed) {
      setState((s) => ({
        ...s,
        loading: false,
        lockBalance: BigInt(1_000_000_000_000), // Mock: 1000 $LOCK
      }));
      return;
    }

    try {
      const [configPda] = deriveConfigPda(STAKING_PROGRAM_ID);
      const configAccount = await connection.getAccountInfo(configPda);

      let config: StakingConfig | null = null;
      let lockMint: PublicKey | null = null;
      if (configAccount) {
        config = parseStakingConfig(configAccount.data as Buffer);
        lockMint = config.lockMint;
      }

      let lockBalance = BigInt(0);
      const stakes: UserStake[] = [];
      const stakePdas: PublicKey[] = [];

      if (publicKey && lockMint) {
        // Fetch $LOCK balance
        try {
          const lockAta = getAssociatedTokenAddressSync(
            lockMint,
            publicKey,
            false,
            TOKEN_2022_PROGRAM_ID
          );
          const lockInfo = await connection.getTokenAccountBalance(lockAta);
          lockBalance = BigInt(lockInfo.value.amount);
        } catch {
          // ATA doesn't exist yet
        }

        // Fetch all UserStake accounts for this user via getProgramAccounts
        try {
          const accounts = await connection.getProgramAccounts(STAKING_PROGRAM_ID, {
            filters: [
              { dataSize: 70 }, // USER_STAKE_SIZE = 8 + 32 + 8 + 4 + 8 + 8 + 1 + 1 = 70
              { memcmp: { offset: 0, bytes: USER_STAKE_DISC.toString("base64"), encoding: "base64" } },
              { memcmp: { offset: 8, bytes: publicKey.toBase58() } },
            ],
          });
          for (const { pubkey, account } of accounts) {
            const parsed = parseUserStake(account.data as Buffer);
            if (!parsed.withdrawn) {
              stakes.push(parsed);
              stakePdas.push(pubkey);
            }
          }
        } catch (err) {
          console.error("Failed to fetch stakes:", err);
        }
      }

      setState((s) => ({
        ...s,
        config,
        lockMint,
        lockBalance,
        stakes,
        stakePdas,
        loading: false,
      }));
    } catch (err) {
      console.error("Failed to fetch staking state:", err);
      setState((s) => ({ ...s, loading: false }));
    }
  }, [connection, publicKey, isProgramDeployed]);

  useEffect(() => {
    fetchState();
  }, [fetchState]);

  // -----------------------------------------------------------------------
  // Faucet: mint $LOCK to user's wallet (devnet only)
  // -----------------------------------------------------------------------
  const faucetMint = useCallback(
    async (amount: bigint) => {
      if (!publicKey || !connected) {
        showTxError(new Error("Wallet not connected"));
        return;
      }
      if (amount <= BigInt(0)) {
        showTxError(new Error("Amount must be greater than zero"));
        return;
      }

      setState((s) => ({ ...s, fauceting: true }));

      try {
        if (!isProgramDeployed) {
          await new Promise((r) => setTimeout(r, 1500));
          setState((s) => ({
            ...s,
            fauceting: false,
            lockBalance: s.lockBalance + amount,
          }));
          showTxSuccess("mock-faucet-" + Date.now(), "Faucet: minted $LOCK!");
          return;
        }

        const config = state.config;
        const lockMint = state.lockMint;
        if (!config || !lockMint) {
          showTxError(new Error("Staking not initialized"));
          setState((s) => ({ ...s, fauceting: false }));
          return;
        }

        const [configPda] = deriveConfigPda(STAKING_PROGRAM_ID);
        const recipientAta = getAssociatedTokenAddressSync(
          lockMint,
          publicKey,
          false,
          TOKEN_2022_PROGRAM_ID
        );

        // Create ATA if needed
        const ataInfo = await connection.getAccountInfo(recipientAta);
        const ixs: TransactionInstruction[] = [];

        if (!ataInfo) {
          const { createAssociatedTokenAccountInstruction } = await import("@solana/spl-token");
          ixs.push(
            createAssociatedTokenAccountInstruction(
              publicKey,
              recipientAta,
              publicKey,
              lockMint,
              TOKEN_2022_PROGRAM_ID
            )
          );
        }

        const data = Buffer.concat([DISC_FAUCET_MINT, u64ToLeBytes(amount)]);

        ixs.push(
          new TransactionInstruction({
            programId: STAKING_PROGRAM_ID,
            keys: [
              { pubkey: publicKey, isSigner: true, isWritable: true },
              { pubkey: configPda, isSigner: false, isWritable: false },
              { pubkey: lockMint, isSigner: false, isWritable: true },
              { pubkey: recipientAta, isSigner: false, isWritable: true },
              { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
            ],
            data,
          })
        );

        const tx = new Transaction().add(...ixs);
        const sig = await sendTransaction(tx, connection);
        await connection.confirmTransaction(sig, "confirmed");
        showTxSuccess(sig, "Faucet: minted $LOCK!");
        await fetchState();
      } catch (err) {
        showTxError(err);
      } finally {
        setState((s) => ({ ...s, fauceting: false }));
      }
    },
    [publicKey, connected, connection, sendTransaction, state.config, state.lockMint, isProgramDeployed, fetchState]
  );

  // -----------------------------------------------------------------------
  // Stake $LOCK with a lock-up duration
  // -----------------------------------------------------------------------
  const stakeLock = useCallback(
    async (amount: bigint, lockHours: number) => {
      if (!publicKey || !connected) {
        showTxError(new Error("Wallet not connected"));
        return;
      }
      if (amount <= BigInt(0)) {
        showTxError(new Error("Amount must be greater than zero"));
        return;
      }
      if (lockHours < 1 || lockHours > 72) {
        showTxError(new Error("Lock duration must be 1-72 hours"));
        return;
      }

      setState((s) => ({ ...s, staking: true }));

      try {
        if (!isProgramDeployed) {
          await new Promise((r) => setTimeout(r, 1500));
          const credits = calculateCredits(amount, lockHours);
          setState((s) => ({
            ...s,
            staking: false,
            lockBalance: s.lockBalance - amount,
          }));
          showTxSuccess(
            "mock-stake-" + Date.now(),
            `Staked $LOCK for ${lockHours}h (${getMultiplier(lockHours).toFixed(2)}x = ${Number(credits) / 1e9} credits)`
          );
          return;
        }

        const config = state.config;
        const lockMint = state.lockMint;
        if (!config || !lockMint) {
          showTxError(new Error("Staking not initialized"));
          setState((s) => ({ ...s, staking: false }));
          return;
        }

        const [configPda] = deriveConfigPda(STAKING_PROGRAM_ID);
        const [lockVaultPda] = deriveLockVaultPda(STAKING_PROGRAM_ID);
        const stakeId = BigInt(Date.now());
        const [userStakePda] = deriveUserStakePda(publicKey, stakeId, STAKING_PROGRAM_ID);

        const userLockAta = getAssociatedTokenAddressSync(
          lockMint,
          publicKey,
          false,
          TOKEN_2022_PROGRAM_ID
        );

        // Data: disc + amount(u64) + lock_hours(u32) + _stake_id(u64)
        const hoursBuf = Buffer.alloc(4);
        hoursBuf.writeUInt32LE(lockHours);
        const data = Buffer.concat([
          DISC_STAKE_LOCK,
          u64ToLeBytes(amount),
          hoursBuf,
          u64ToLeBytes(stakeId),
        ]);

        const ix = new TransactionInstruction({
          programId: STAKING_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: configPda, isSigner: false, isWritable: false },
            { pubkey: lockMint, isSigner: false, isWritable: false },
            { pubkey: userLockAta, isSigner: false, isWritable: true },
            { pubkey: lockVaultPda, isSigner: false, isWritable: true },
            { pubkey: userStakePda, isSigner: false, isWritable: true },
            { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          ],
          data,
        });

        const tx = new Transaction().add(ix);
        const sig = await sendTransaction(tx, connection);
        await connection.confirmTransaction(sig, "confirmed");

        // Credit Supabase
        try {
          await fetch("/api/credits/stake", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              wallet: publicKey.toBase58(),
              stakePda: userStakePda.toBase58(),
              depositTx: sig,
            }),
          });
          notifyCreditsChanged();
        } catch (creditErr) {
          console.error("Failed to credit Supabase (stake still recorded on-chain):", creditErr);
        }

        const credits = calculateCredits(amount, lockHours);
        showTxSuccess(
          sig,
          `Staked $LOCK for ${lockHours}h (${getMultiplier(lockHours).toFixed(2)}x = ${Number(credits) / 1e9} credits)`
        );
        await fetchState();
      } catch (err) {
        showTxError(err);
      } finally {
        setState((s) => ({ ...s, staking: false }));
      }
    },
    [publicKey, connected, connection, sendTransaction, state.config, state.lockMint, isProgramDeployed, fetchState]
  );

  // -----------------------------------------------------------------------
  // Unstake $LOCK (after lock-up period expires)
  // -----------------------------------------------------------------------
  const unstakeLock = useCallback(
    async (userStakePda: PublicKey) => {
      if (!publicKey || !connected) {
        showTxError(new Error("Wallet not connected"));
        return;
      }

      setState((s) => ({ ...s, unstaking: true }));

      try {
        if (!isProgramDeployed) {
          await new Promise((r) => setTimeout(r, 1500));
          setState((s) => ({
            ...s,
            unstaking: false,
            lockBalance: s.lockBalance + BigInt(100_000_000_000),
          }));
          showTxSuccess("mock-unstake-" + Date.now(), "Unstaked $LOCK!");
          return;
        }

        const config = state.config;
        const lockMint = state.lockMint;
        if (!config || !lockMint) {
          showTxError(new Error("Staking not initialized"));
          setState((s) => ({ ...s, unstaking: false }));
          return;
        }

        const [configPda] = deriveConfigPda(STAKING_PROGRAM_ID);
        const [lockVaultPda] = deriveLockVaultPda(STAKING_PROGRAM_ID);
        const userLockAta = getAssociatedTokenAddressSync(
          lockMint,
          publicKey,
          false,
          TOKEN_2022_PROGRAM_ID
        );

        const ix = new TransactionInstruction({
          programId: STAKING_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: configPda, isSigner: false, isWritable: false },
            { pubkey: lockMint, isSigner: false, isWritable: false },
            { pubkey: userLockAta, isSigner: false, isWritable: true },
            { pubkey: lockVaultPda, isSigner: false, isWritable: true },
            { pubkey: userStakePda, isSigner: false, isWritable: true },
            { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
          ],
          data: DISC_UNSTAKE_LOCK,
        });

        const tx = new Transaction().add(ix);
        const sig = await sendTransaction(tx, connection);
        await connection.confirmTransaction(sig, "confirmed");

        // Debit credits in Supabase
        try {
          await fetch("/api/credits/unstake", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              wallet: publicKey.toBase58(),
              stakePda: userStakePda.toBase58(),
              withdrawTx: sig,
            }),
          });
          notifyCreditsChanged();
        } catch (creditErr) {
          console.error("Failed to debit Supabase (unstake still recorded on-chain):", creditErr);
        }

        showTxSuccess(sig, "Unstaked $LOCK!");
        await fetchState();
      } catch (err) {
        showTxError(err);
      } finally {
        setState((s) => ({ ...s, unstaking: false }));
      }
    },
    [publicKey, connected, connection, sendTransaction, state.config, state.lockMint, isProgramDeployed, fetchState]
  );

  return {
    ...state,
    faucetMint,
    stakeLock,
    unstakeLock,
    calculateCredits,
    getMultiplier,
    refetch: fetchState,
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function u64ToLeBytes(value: bigint): Buffer {
  const buf = Buffer.alloc(8);
  let v = BigInt.asUintN(64, value);
  for (let i = 0; i < 8; i++) {
    buf[i] = Number(v & BigInt(0xff));
    v >>= BigInt(8);
  }
  return buf;
}
