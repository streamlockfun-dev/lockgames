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
  GAME_MINT,
  TOKEN_2022_PROGRAM_ID,
} from "@/constants";
import {
  deriveConfigPda,
  deriveLockVaultPda,
  parseStakingConfig,
  StakingConfig,
} from "@/idl/staking";
import { showTxSuccess, showTxError } from "@/components/shared/TransactionToast";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export interface StakingState {
  config: StakingConfig | null;
  lockBalance: bigint;
  gameBalance: bigint;
  loading: boolean;
  converting: boolean;
}

export function useStaking() {
  const { connection } = useConnection();
  const { publicKey, sendTransaction, connected } = useWallet();

  const [state, setState] = useState<StakingState>({
    config: null,
    lockBalance: BigInt(0),
    gameBalance: BigInt(0),
    loading: true,
    converting: false,
  });

  const isProgramDeployed = !STAKING_PROGRAM_ID.equals(PublicKey.default);

  // -----------------------------------------------------------------------
  // Fetch config & balances
  // -----------------------------------------------------------------------
  const fetchState = useCallback(async () => {
    if (!isProgramDeployed) {
      setState((s) => ({
        ...s,
        loading: false,
        lockBalance: BigInt(1_000_000_000_000), // Mock: 1000 $LOCK
        gameBalance: BigInt(500_000_000_000),   // Mock: 500 $GAME
      }));
      return;
    }

    try {
      const [configPda] = deriveConfigPda(STAKING_PROGRAM_ID);
      const configAccount = await connection.getAccountInfo(configPda);

      let config: StakingConfig | null = null;
      if (configAccount) {
        config = parseStakingConfig(configAccount.data as Buffer);
      }

      let lockBalance = BigInt(0);
      let gameBalance = BigInt(0);

      if (publicKey && config) {
        // Fetch $LOCK balance
        try {
          const lockTokenProgram = await getMintTokenProgram(connection, config.lockMint);
          const lockAta = getAssociatedTokenAddressSync(
            config.lockMint,
            publicKey,
            false,
            lockTokenProgram
          );
          const lockInfo = await connection.getTokenAccountBalance(lockAta);
          lockBalance = BigInt(lockInfo.value.amount);
        } catch {
          // ATA doesn't exist yet
        }

        // Fetch $GAME balance
        try {
          const gameAta = getAssociatedTokenAddressSync(
            config.gameMint,
            publicKey,
            false,
            TOKEN_2022_PROGRAM_ID
          );
          const gameInfo = await connection.getTokenAccountBalance(gameAta);
          gameBalance = BigInt(gameInfo.value.amount);
        } catch {
          // ATA doesn't exist yet
        }
      }

      setState((s) => ({
        ...s,
        config,
        lockBalance,
        gameBalance,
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
  // Convert $LOCK → $GAME
  // -----------------------------------------------------------------------
  const convertLockToGame = useCallback(
    async (amount: bigint) => {
      if (!publicKey || !connected) {
        showTxError(new Error("Wallet not connected"));
        return;
      }
      if (amount <= BigInt(0)) {
        showTxError(new Error("Amount must be greater than zero"));
        return;
      }

      setState((s) => ({ ...s, converting: true }));

      try {
        if (!isProgramDeployed) {
          await new Promise((r) => setTimeout(r, 1500));
          setState((s) => ({
            ...s,
            converting: false,
            lockBalance: s.lockBalance - amount,
            gameBalance: s.gameBalance + amount,
          }));
          showTxSuccess("mock-convert-" + Date.now(), `Converted ${amount} $LOCK to $GAME!`);
          return;
        }

        const config = state.config;
        if (!config) {
          showTxError(new Error("Staking not initialized"));
          return;
        }

        const [configPda] = deriveConfigPda(STAKING_PROGRAM_ID);
        const [lockVaultPda] = deriveLockVaultPda(STAKING_PROGRAM_ID);

        const lockTokenProgram = await getMintTokenProgram(connection, config.lockMint);
        const userLockAta = getAssociatedTokenAddressSync(
          config.lockMint,
          publicKey,
          false,
          lockTokenProgram
        );
        const userGameAta = getAssociatedTokenAddressSync(
          config.gameMint,
          publicKey,
          false,
          TOKEN_2022_PROGRAM_ID
        );

        // Anchor discriminator for "convert_lock_to_game"
        const discriminator = Buffer.from([
          // SHA256("global:convert_lock_to_game")[0..8]
          0x0b, 0xed, 0x60, 0x3b, 0x64, 0xb3, 0x3e, 0xf5,
        ]);
        const amountBuf = u64ToLeBytes(amount);

        const ix = new TransactionInstruction({
          programId: STAKING_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: configPda, isSigner: false, isWritable: false },
            { pubkey: config.lockMint, isSigner: false, isWritable: false },
            { pubkey: config.gameMint, isSigner: false, isWritable: true },
            { pubkey: userLockAta, isSigner: false, isWritable: true },
            { pubkey: userGameAta, isSigner: false, isWritable: true },
            { pubkey: lockVaultPda, isSigner: false, isWritable: true },
            { pubkey: lockTokenProgram, isSigner: false, isWritable: false },
            { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
          ],
          data: Buffer.concat([discriminator, amountBuf]),
        });

        const tx = new Transaction().add(ix);
        const sig = await sendTransaction(tx, connection);
        await connection.confirmTransaction(sig, "confirmed");
        showTxSuccess(sig, "Converted $LOCK to $GAME!");
        await fetchState();
      } catch (err) {
        showTxError(err);
      } finally {
        setState((s) => ({ ...s, converting: false }));
      }
    },
    [publicKey, connected, connection, sendTransaction, state.config, isProgramDeployed, fetchState]
  );

  // -----------------------------------------------------------------------
  // Convert $GAME → $LOCK
  // -----------------------------------------------------------------------
  const convertGameToLock = useCallback(
    async (amount: bigint) => {
      if (!publicKey || !connected) {
        showTxError(new Error("Wallet not connected"));
        return;
      }
      if (amount <= BigInt(0)) {
        showTxError(new Error("Amount must be greater than zero"));
        return;
      }

      setState((s) => ({ ...s, converting: true }));

      try {
        if (!isProgramDeployed) {
          await new Promise((r) => setTimeout(r, 1500));
          setState((s) => ({
            ...s,
            converting: false,
            lockBalance: s.lockBalance + amount,
            gameBalance: s.gameBalance - amount,
          }));
          showTxSuccess("mock-convert-" + Date.now(), `Converted ${amount} $GAME to $LOCK!`);
          return;
        }

        const config = state.config;
        if (!config) {
          showTxError(new Error("Staking not initialized"));
          return;
        }

        const [configPda] = deriveConfigPda(STAKING_PROGRAM_ID);
        const [lockVaultPda] = deriveLockVaultPda(STAKING_PROGRAM_ID);

        const lockTokenProgram = await getMintTokenProgram(connection, config.lockMint);
        const userLockAta = getAssociatedTokenAddressSync(
          config.lockMint,
          publicKey,
          false,
          lockTokenProgram
        );
        const userGameAta = getAssociatedTokenAddressSync(
          config.gameMint,
          publicKey,
          false,
          TOKEN_2022_PROGRAM_ID
        );

        // Anchor discriminator for "convert_game_to_lock"
        const discriminator = Buffer.from([
          0xd1, 0x4a, 0x2e, 0x67, 0x89, 0x3c, 0xb2, 0x1f,
        ]);
        const amountBuf = u64ToLeBytes(amount);

        const ix = new TransactionInstruction({
          programId: STAKING_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: configPda, isSigner: false, isWritable: false },
            { pubkey: config.lockMint, isSigner: false, isWritable: false },
            { pubkey: config.gameMint, isSigner: false, isWritable: true },
            { pubkey: userLockAta, isSigner: false, isWritable: true },
            { pubkey: userGameAta, isSigner: false, isWritable: true },
            { pubkey: lockVaultPda, isSigner: false, isWritable: true },
            { pubkey: lockTokenProgram, isSigner: false, isWritable: false },
            { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
          ],
          data: Buffer.concat([discriminator, amountBuf]),
        });

        const tx = new Transaction().add(ix);
        const sig = await sendTransaction(tx, connection);
        await connection.confirmTransaction(sig, "confirmed");
        showTxSuccess(sig, "Converted $GAME to $LOCK!");
        await fetchState();
      } catch (err) {
        showTxError(err);
      } finally {
        setState((s) => ({ ...s, converting: false }));
      }
    },
    [publicKey, connected, connection, sendTransaction, state.config, isProgramDeployed, fetchState]
  );

  return {
    ...state,
    convertLockToGame,
    convertGameToLock,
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

/** Determine which token program owns a given mint */
async function getMintTokenProgram(
  connection: import("@solana/web3.js").Connection,
  mint: PublicKey
): Promise<PublicKey> {
  const info = await connection.getAccountInfo(mint);
  if (info && info.owner.equals(TOKEN_2022_PROGRAM_ID)) {
    return TOKEN_2022_PROGRAM_ID;
  }
  // Default to standard SPL Token
  return new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
}
