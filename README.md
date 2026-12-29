# LOOK.CO — Eyewear Store Management

Minimal, mobile-friendly store management web app for **LOOK.CO** (Nepal), built with plain HTML, CSS, JavaScript, and Supabase.

## Structure
- `site/` — Static web app (`index.html`, `styles.css`, `app.js`, `config.js`)
- `supabase_setup.sql` — Database tables, Row Level Security (RLS), and atomic inventory/WAC functions
- `netlify.toml` — Configured with `publish = "site"` for 1-click Netlify deployment

## Setup
1. Run `supabase_setup.sql` in your Supabase **SQL Editor**.
2. Disable public sign-ups in Supabase **Authentication → Sign In / Providers** and create your user(s).
3. Add your Supabase **Project URL** and **Publishable (anon) Key** to `site/config.js` (or enter them in the login screen's **Connect Supabase** box).
4. Deploy `site/` to Netlify (connect this GitHub repo or drag-and-drop `site/`).
