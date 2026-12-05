# OXIDE AI — Acid Green / Corrosion Blue (v3.1)

## Run locally on Windows

1. Install Node.js 20 or newer (LTS): https://nodejs.org/
2. Extract this folder.
3. Copy `.env.example` and rename the copy to `.env` (make sure it is not `.env.txt`).
4. Open `.env` in Notepad and replace the example value with your Groq key:

   ```env
   GROQ_API_KEY=gsk_your_real_key_here
   GROQ_MODEL=openai/gpt-oss-120b
   PORT=3000
   DATABASE_URL=postgresql://your-user:your-password@your-host/your-database?sslmode=require
   ```

5. Save the file. It must be in the same folder as `server.js`.
6. Open PowerShell in this folder and run:

   ```powershell
   npm install
   npm start
   ```

7. Open http://localhost:3000.

The server now loads `.env` using the folder containing `server.js`, rather than the current PowerShell folder. The status indicator checks whether Groq accepts the key and displays the reason if it cannot connect.

## Deploy to Render

1. Upload the project contents to a private GitHub repository. Do NOT upload `.env`.
2. Create a Render Web Service connected to the repository.
3. Build command: `npm install`
4. Start command: `npm start`
5. Add `GROQ_API_KEY` as a Render secret environment variable. Optionally add `GROQ_MODEL`.
6. Add `DATABASE_URL` as a secret environment variable in Render. Create a PostgreSQL database with Neon, then copy its pooled connection string from the **Connect** panel. Keep `sslmode=require` in the URL.
7. Deploy. The server listens on `0.0.0.0` and Render's assigned `PORT`.

## Features

- Acid-green square brand mark (`#C6FF00`) and corrosion-blue interface accent (`#087F9F`).
- Groq API key stays on the server; it is never sent to browser code.
- Chat, new thread, delete thread, and per-browser conversation history.
- Settings for model, system instructions, app name, sidebar position/width, spacing, colors, and wallpaper URL.
- API status verifies the key with Groq's models endpoint and shows useful connection errors.
- Responsive browser layout for Windows and Chromebook when deployed.
- Secret menu (Customize → enter `6769420`) includes private direct messages, group chats, YouTube video/playlist embeds, a TikTok video queue, local MP3 playback, a web viewer, Arcade, and Code Lab.
- OXIDE accounts sync chat threads, appearance/settings, media links, Code Lab drafts, and saved Code Lab games through PostgreSQL. Code Lab drafts autosave while typing.
- The built-in MP3 player reads files selected from the current device; audio files themselves are not uploaded to cloud storage.
- Group creators can rename their groups. The reserved OXIDE owner account is `geekbar_99_owner`; the reserved admin accounts are `gayroman` and `beam`.
- Messaging accounts use usernames and passwords; passwords are salted and hashed on the server. Conversations and messages are stored in PostgreSQL, not just in one browser.
- The messaging tables are created automatically the first time the server connects to the database. Only conversation members can read or send messages in that conversation.\n- Multiplayer Arcade includes invite-code rooms for up to 6 signed-in players, turn-based multiplayer Blackjack, and 5-card draw Poker with fake chips only. Room state and chip totals are stored in PostgreSQL.\n- The Community Game Engine lets signed-in users publish HTML games from Code Lab and browse/play published games in a sandboxed iframe. Community games are limited to 100 KB of HTML.

## Troubleshooting

- If the status says API key missing, check that the file is named exactly `.env` and is beside `server.js`, then stop the server with Ctrl+C and run `npm start` again.
- If Groq rejects the key, create a new key at https://console.groq.com/keys and replace the value after `GROQ_API_KEY=`. Do not add quotes or share the key.
- If the model is unavailable, try a currently supported model ID from https://console.groq.com/docs/models and set it in `.env` as `GROQ_MODEL=...`; restart the server.
- Do not upload `.env` to GitHub or place the API key in `public/index.html`.
- Without signing in, AI chat history and saved Code Lab games stay in the current browser. Sign in to sync supported OXIDE data across devices. Uploaded MP3 file bytes are not cloud-synced.
- Messaging will show a database setup notice until `DATABASE_URL` is configured. Never commit `.env` or paste your database URL into browser code or a public chat.
- Use a unique password and a username that does not reveal your real name. The secret menu code only hides the interface; it is not a security boundary.
