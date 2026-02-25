"use client";

import { useWallet, useConnection } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { useEffect, useState } from "react";
import { truncatePubkey } from "@/lib/solana";
import { useCredits } from "@/hooks/useCredits";
import { useProfile } from "@/hooks/useProfile";
import { ProfileSetup } from "@/components/shared/ProfileSetup";

export function WalletButton() {
  const { publicKey, disconnect, connected } = useWallet();
  const { setVisible } = useWalletModal();
  const { connection } = useConnection();
  const [balance, setBalance] = useState<number | null>(null);
  const [showMenu, setShowMenu] = useState(false);
  const [showProfileSetup, setShowProfileSetup] = useState(false);
  const { credits } = useCredits();
  const { profile, loading: profileLoading, createProfile, updateProfile } = useProfile();
  const [editMode, setEditMode] = useState(false);

  // Show profile setup prompt when wallet is connected but no profile exists
  const [hasPrompted, setHasPrompted] = useState(false);
  useEffect(() => {
    if (connected && !profileLoading && !profile && !hasPrompted) {
      // Small delay to avoid flash
      const timer = setTimeout(() => {
        setShowProfileSetup(true);
        setHasPrompted(true);
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, [connected, profileLoading, profile, hasPrompted]);

  // Reset prompt state on disconnect
  useEffect(() => {
    if (!connected) setHasPrompted(false);
  }, [connected]);

  const creditsDisplay =
    credits !== null
      ? credits.toLocaleString(undefined, {
          minimumFractionDigits: 0,
          maximumFractionDigits: 1,
        })
      : null;

  useEffect(() => {
    if (!publicKey) {
      setBalance(null);
      return;
    }

    let cancelled = false;

    async function fetchBalance() {
      try {
        const bal = await connection.getBalance(publicKey!);
        if (!cancelled) setBalance(bal / LAMPORTS_PER_SOL);
      } catch {
        if (!cancelled) setBalance(null);
      }
    }

    fetchBalance();
    const id = connection.onAccountChange(publicKey, (info) => {
      if (!cancelled) setBalance(info.lamports / LAMPORTS_PER_SOL);
    });

    return () => {
      cancelled = true;
      connection.removeAccountChangeListener(id);
    };
  }, [publicKey, connection]);

  if (!connected || !publicKey) {
    return (
      <button
        onClick={() => setVisible(true)}
        className="rounded-lg bg-gold-primary px-3 py-1.5 text-xs font-semibold text-bg-dark transition-colors hover:bg-gold-light focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark sm:px-4 sm:py-2 sm:text-sm"
      >
        Connect<span className="hidden sm:inline"> Wallet</span>
      </button>
    );
  }

  const displayName = profile?.username ?? truncatePubkey(publicKey.toBase58());

  return (
    <>
      <div className="relative">
        <button
          onClick={() => setShowMenu(!showMenu)}
          aria-label="Wallet menu"
          aria-expanded={showMenu}
          aria-haspopup="true"
          className="flex items-center gap-1.5 rounded-lg border border-border bg-bg-card px-2 py-1.5 text-xs transition-colors hover:border-gold-primary focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark sm:gap-2 sm:px-3 sm:py-2 sm:text-sm"
        >
          {creditsDisplay !== null && (
            <>
              <span className="text-text-primary">
                {creditsDisplay} <span className="text-text-muted">cr</span>
              </span>
              <span className="text-border">|</span>
            </>
          )}
          <span className="text-gold-primary">
            {balance !== null ? `${balance.toFixed(2)} SOL` : "..."}
          </span>
          <span className="hidden text-text-muted sm:inline">
            {profile ? (
              <span className="text-gold-primary font-medium">{displayName}</span>
            ) : (
              truncatePubkey(publicKey.toBase58())
            )}
          </span>
        </button>

        {showMenu && (
          <>
            <div
              className="fixed inset-0 z-10"
              onClick={() => setShowMenu(false)}
            />
            <div role="menu" aria-label="Wallet options" className="absolute right-0 top-full z-20 mt-2 w-48 rounded-lg border border-border bg-bg-card p-2 shadow-lg">
              {!profile ? (
                <button
                  role="menuitem"
                  onClick={() => {
                    setShowProfileSetup(true);
                    setEditMode(false);
                    setShowMenu(false);
                  }}
                  className="w-full rounded-md px-3 py-2 text-left text-sm text-gold-primary transition-colors hover:bg-bg-surface focus-visible:ring-2 focus-visible:ring-gold-primary"
                >
                  Set Up Profile
                </button>
              ) : (
                <button
                  role="menuitem"
                  onClick={() => {
                    setShowProfileSetup(true);
                    setEditMode(true);
                    setShowMenu(false);
                  }}
                  className="w-full rounded-md px-3 py-2 text-left text-sm text-text-primary transition-colors hover:bg-bg-surface focus-visible:ring-2 focus-visible:ring-gold-primary"
                >
                  Edit Profile
                </button>
              )}
              <button
                role="menuitem"
                onClick={() => {
                  navigator.clipboard.writeText(publicKey.toBase58());
                  setShowMenu(false);
                }}
                className="w-full rounded-md px-3 py-2 text-left text-sm text-text-primary transition-colors hover:bg-bg-surface focus-visible:ring-2 focus-visible:ring-gold-primary"
              >
                Copy Address
              </button>
              <button
                role="menuitem"
                onClick={() => {
                  disconnect();
                  setShowMenu(false);
                }}
                className="w-full rounded-md px-3 py-2 text-left text-sm text-red-light transition-colors hover:bg-bg-surface focus-visible:ring-2 focus-visible:ring-gold-primary"
              >
                Disconnect
              </button>
            </div>
          </>
        )}
      </div>

      {showProfileSetup && (
        <ProfileSetup
          onSubmit={
            editMode
              ? (username, bio) => updateProfile({ username, bio })
              : createProfile
          }
          onClose={() => setShowProfileSetup(false)}
          existingProfile={editMode ? profile : null}
        />
      )}
    </>
  );
}
