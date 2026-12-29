# Automatic Discord role permissions

This change replaces manual member-to-portal-role assignments with permissions inherited from every verified Discord role ID a crew member holds. Existing linked role settings and the explicit portal admin account are preserved. Existing operations/discipline safeguards continue to work.

## Deployment order

1. In the **Emirates eCrew Supabase project** (`qwvvzzmofyuywjkmdzgr`), review and run `supabase/migrations/20261229114300_discord_role_permissions.sql` using the existing migration process or SQL editor.
2. Merge and deploy [Emirates Core PR #2](https://github.com/jacobcormack5-png/Emirates-Core/pull/2) to Railway. It now persists verified role IDs at sign-in and on access rechecks. Do not deploy this bot before the migration.
3. Merge this eCrew change into the production branch and let Vercel rebuild.
4. Sign out and back in with a crew test account. Check that permissions are the union of all matching Discord roles. Remove one role in Discord, wait for access recheck, then sign in again and verify revoked permissions. Test an account without matching roles and an existing admin account.

In Portal Management, edit permissions on the roles the bot has synced. Previously configured unlinked role names are matched when a uniquely named Discord role is first synced; duplicate names are deliberately not auto-linked. No per-member assignment is required. The database retains old manual assignments only as a rollout fallback until a profile has received verified Discord IDs; the assignment RPC is no longer callable by normal authenticated clients.

The live database and deployments could not be accessed from the connected account during preparation, so verify in staging before production rollout.
