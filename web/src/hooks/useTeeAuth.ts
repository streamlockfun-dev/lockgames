"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { BACCARAT_USE_PER, ER_VALIDATORS } from "@/constants";
import {
  createErConnection,
  createTeeConnection,
  getAuthToken,
} from "@/lib/magicblock";

const MAX_AUTH_RETRIES = 3;
const RETRY_DELAYS = [1000, 2000, 4000]; // exponential backoff

// ---- Module-level singleton so token survives component remounts ----
let _cachedToken: { token: string; expiresAt: number } | null = null;
let _authInProgress = false;
let _refreshTimer: ReturnType<typeof setTimeout> | null = null;

export function useTeeAuth(enabled = true) {
  const { publicKey, signMessage } = useWallet();
  const signMessageRef = useRef(signMessage);

  // Keep signMessage ref current without triggering effects
  signMessageRef.current = signMessage;

  const [usePer, setUsePer] = useState(BACCARAT_USE_PER);
  const [authToken, setAuthToken] = useState<string | null>(
    _cachedToken?.token ?? null
  );
  const [error, setError] = useState<string | null>(null);

  const erConnection = useMemo(() => createErConnection(), []);

  const connection = useMemo(() => {
    if (usePer && authToken) {
      return createTeeConnection(authToken);
    }
    return erConnection;
  }, [usePer, authToken, erConnection]);

  const fallbackToEr = useCallback(() => {
    console.warn("[useTeeAuth] Falling back to ER");
    setUsePer(false);
    setAuthToken(null);
    _cachedToken = null;
    _authInProgress = false;
    if (_refreshTimer) {
      clearTimeout(_refreshTimer);
      _refreshTimer = null;
    }
  }, []);

  const authenticate = useCallback(async () => {
    // Already have a valid token (module-level cache)
    if (_cachedToken && _cachedToken.expiresAt > Date.now() + 60_000) {
      setAuthToken(_cachedToken.token);
      return;
    }

    const sign = signMessageRef.current;
    if (!publicKey || !sign) {
      setError("Wallet does not support message signing");
      fallbackToEr();
      return;
    }

    if (_authInProgress) return;
    _authInProgress = true;

    const teeEndpoint = ER_VALIDATORS.tee.endpoint;

    for (let attempt = 0; attempt < MAX_AUTH_RETRIES; attempt++) {
      try {
        const result = await getAuthToken(teeEndpoint, publicKey, sign);
        _cachedToken = result;
        _authInProgress = false;
        setAuthToken(result.token);
        setError(null);

        // Schedule refresh before token expires (1 min early)
        if (_refreshTimer) clearTimeout(_refreshTimer);
        const refreshIn = Math.max(
          result.expiresAt - Date.now() - 60_000,
          30_000
        );
        _refreshTimer = setTimeout(() => {
          _cachedToken = null; // clear so next call re-auths
          _authInProgress = false;
        }, refreshIn);

        console.log(
          `[useTeeAuth] Authenticated, token expires in ${Math.round(refreshIn / 1000)}s`
        );
        return;
      } catch (err) {
        console.error(
          `[useTeeAuth] Auth attempt ${attempt + 1} failed:`,
          err
        );
        if (attempt < MAX_AUTH_RETRIES - 1) {
          await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt]));
        }
      }
    }

    _authInProgress = false;
    setError("TEE authentication failed after 3 retries");
    fallbackToEr();
  }, [publicKey, fallbackToEr]);

  // Auth on wallet connect (only when PER enabled AND hook is enabled)
  useEffect(() => {
    if (!enabled || !BACCARAT_USE_PER || !publicKey || !signMessageRef.current)
      return;
    // Already have a valid cached token — just sync state
    if (_cachedToken && _cachedToken.expiresAt > Date.now() + 60_000) {
      setAuthToken(_cachedToken.token);
      return;
    }
    authenticate();
  }, [enabled, publicKey, authenticate]);

  return { connection, usePer, authToken, authenticate, fallbackToEr, error };
}
