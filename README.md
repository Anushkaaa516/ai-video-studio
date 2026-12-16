# AI video studio

One command in, one short video out. Script, voice, visuals, captions, then upload.

- `farmhouse-studio/` – web app for a farmhouse owner: add details and photos, generate a booking video, post to Instagram or YouTube. Start with `node server.js` and open http://localhost:3002. Setup steps are in its README.
- `realestate-reels/` – Bangalore home buying tips as 30 second reels. Run `node make.js`.
- `bangalore-bites/` – Bangalore food in 30 seconds. Run `node make.js`.

Needs Node.js and Windows (the fallback voice uses the built-in Windows speech). For AI voice and images set `GEMINI_API_KEY`.
Keys go in environment variables or a `.env` file, never in the code.
