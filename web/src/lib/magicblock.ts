import { Connection, PublicKey } from "@solana/web3.js";
import {
  DELEGATION_PROGRAM_ID,
  PERMISSION_PROGRAM_ID,
  ER_VALIDATORS,
  CLUSTER,
  getErValidator,
} from "@/constants";

// Re-export for convenience
export { DELEGATION_PROGRAM_ID, PERMISSION_PROGRAM_ID };

// Get ER connection for the active region
export function createErConnection(): Connection {
  const validator = getErValidator();
  return new Connection(validator.endpoint, {
    wsEndpoint: validator.wsEndpoint,
    commitment: "confirmed",
  });
}

// Get TEE connection (for Baccarat PER)
export function createTeeConnection(authToken?: string): Connection {
  const tee = ER_VALIDATORS.tee;
  const endpoint = authToken
    ? `${tee.endpoint}?token=${authToken}`
    : tee.endpoint;
  return new Connection(endpoint, {
    wsEndpoint: tee.wsEndpoint,
    commitment: "confirmed",
  });
}

// Get the ER validator pubkey for delegation
export function getErValidatorPubkey(): PublicKey {
  return getErValidator().pubkey;
}

// Get TEE validator pubkey (for PER delegation)
export function getTeeValidatorPubkey(): PublicKey {
  return ER_VALIDATORS.tee.pubkey;
}

// Subscribe to account changes on ER (for real-time game state updates)
export function subscribeToErAccount(
  accountPubkey: PublicKey,
  callback: (accountInfo: { data: Buffer; lamports: number }) => void
): number {
  const connection = createErConnection();
  return connection.onAccountChange(accountPubkey, (accountInfo) => {
    callback({
      data: accountInfo.data as Buffer,
      lamports: accountInfo.lamports,
    });
  });
}

// Unsubscribe from ER account changes
export async function unsubscribeFromErAccount(
  subscriptionId: number
): Promise<void> {
  const connection = createErConnection();
  await connection.removeAccountChangeListener(subscriptionId);
}

// Re-export SDK TEE auth functions
export {
  verifyTeeRpcIntegrity,
  getAuthToken,
} from "@magicblock-labs/ephemeral-rollups-sdk";

// Permission PDA derivation (for PER)
export function derivePermissionPda(
  account: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("permission:"), account.toBuffer()],
    PERMISSION_PROGRAM_ID
  );
}

// Check if an account is currently delegated
export async function isDelegated(
  connection: Connection,
  accountPubkey: PublicKey
): Promise<boolean> {
  const accountInfo = await connection.getAccountInfo(accountPubkey);
  if (!accountInfo) return false;
  return accountInfo.owner.equals(DELEGATION_PROGRAM_ID);
}
