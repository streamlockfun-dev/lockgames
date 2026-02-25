import { SocialFi } from "socialfi";

const API_URL = "https://api.usetapestry.dev/api/v1";

/** Server-side Tapestry client — never import this from client components */
export const tapestry = new SocialFi({
  baseURL: API_URL,
});

export const TAPESTRY_API_KEY = process.env.TAPESTRY_API_KEY || "";

/** Namespace for Lock Games profiles on Tapestry */
export const TAPESTRY_NAMESPACE = "lockgames";
