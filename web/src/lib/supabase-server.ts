import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

/** Server-only Supabase client (uses service role key, bypasses RLS) */
export const supabaseAdmin = createClient<Database>(supabaseUrl, supabaseServiceKey);
