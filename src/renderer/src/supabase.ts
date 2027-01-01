import { createClient } from "@supabase/supabase-js";
export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
  { auth: { detectSessionInUrl: false } },
);
export type Profile = {
  id: string;
  email: string;
  display_name: string | null;
  avatar_url: string | null;
  role: string;
  status: string;
  created_at: string;
};
export const profileFields =
  "id,email,display_name,avatar_url,role,status,created_at";
export const picture = (value: string | null) =>
  value && /^(https:\/\/|data:image\/jpeg;base64,)/i.test(value)
    ? value
    : undefined;
