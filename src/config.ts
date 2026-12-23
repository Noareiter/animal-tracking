// Where the shared data lives. Both values are public by design: the key only
// identifies the project, and the database refuses everyone who is not signed
// in and on the members list (see supabase/schema.sql).
export const SUPABASE_URL = 'https://ctwwfzvncveqbmtwiiqe.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_5T3p8_VT_jhDwq8fOpGCBA_4_8p_tzq';

// `npm run dev:local` works on data/db.json on this computer instead of the
// shared database. The published site always uses the shared database.
export const LOCAL = import.meta.env.MODE === 'offline';
