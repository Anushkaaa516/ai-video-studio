# Farmhouse Studio

Make short booking videos for a farmhouse, then upload them.

## Every day use
1. Open PowerShell in this folder and run `node server.js`.
2. Open http://localhost:3002 in Chrome.
3. Step 1: type the farmhouse details and add real photos. Click **Save details**.
4. Step 2: pick a video type and click **Generate script and voice**.
5. Click **Record the video** and keep the tab open and in front for about 30 seconds.
6. Step 3: **Download video** and **Copy caption** for Instagram, or **Upload to YouTube**.

Only the details you type are used. Nothing is invented. Leave price blank to hide it.

## Instagram (post straight from the studio)
Always works without setup: **Download video** + **Copy caption**, then post from the Instagram app or Meta Business Suite.

To get the **Post to Instagram** button working you need three things. Set up once:
1. The Instagram account must be a Professional account (Business or Creator) linked to a Facebook Page.
2. At developers.facebook.com create an app, add "Instagram Graph API", and generate an access token for your own account
   with the `instagram_content_publish` permission. Exchange it for a long-lived token (it lasts about 60 days, then needs renewing).
   Find your Instagram user id in the Graph API Explorer (`me/accounts` then `instagram_business_account`).
3. Instagram downloads the video from the internet, so this computer needs a temporary public address. Install Cloudflare's
   free tunnel and run it while you post:
       cloudflared tunnel --url http://localhost:3002
   It prints an https address. Use it as PUBLIC_BASE_URL below. Only finished video files are served through it. The studio,
   your details and everything else answer "forbidden" to anyone who is not on this computer.

Put these in the `.env` file (same file as YouTube):
    IG_USER_ID=...
    IG_ACCESS_TOKEN=...
    PUBLIC_BASE_URL=https://something.trycloudflare.com
The tunnel address changes each time you start it, so update PUBLIC_BASE_URL and restart `node server.js`.
The video must be an MP4 (Chrome records MP4). The button asks "Post now?" before anything goes live.

## Turn on AI voice and AI images (Gemini)
Run this once in PowerShell, then open a new terminal:
    setx GEMINI_API_KEY "your-key"
With photos uploaded, the videos use your real photos and Gemini only does the script and voice.
Without photos, Gemini makes atmosphere images and the video says "AI-generated visuals" on screen.
Do not use AI images as if they were your real property.

## Turn on YouTube upload
1. In Google Cloud, create a project, enable "YouTube Data API v3" and make an OAuth client (Desktop app).
2. Sign in once with the YouTube channel account to get a refresh token (OAuth Playground works).
3. Create a file called `.env` in this folder:
       YT_CLIENT_ID=...
       YT_CLIENT_SECRET=...
       YT_REFRESH_TOKEN=...
4. Restart `node server.js`. The badge at the top turns to "YouTube: connected".
Videos upload as **private**. Open them in YouTube Studio and make them public after checking.
A new Google project that has not passed Google's audit can only upload private videos.

Never share the `.env` file or put it in a shared folder.
