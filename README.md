# Discord compatibility test

1. Discord Developer Portal → New Application → OAuth2. Copy Client ID and Client Secret.
   Add redirect: https://YOUR-APP.vercel.app/api/callback
2. Push this folder to GitHub and import it in Vercel.
3. Vercel → Storage / Marketplace → add Upstash Redis and connect it to the project.
4. Project settings → Environment Variables: DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, SESSION_SECRET (any long random string).
5. Redeploy.

Optional: set BASE_URL if you use a custom domain.
Matching: % of the 30 questions where two people picked the same answer.
