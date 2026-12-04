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
6. Deploy. The server listens on `0.0.0.0` and Render's assigned `PORT`.

## Features

- Acid-green square brand mark (`#C6FF00`) and corrosion-blue interface accent (`#087F9F`).
- Groq API key stays on the server; it is never sent to browser code.
- Chat, new thread, delete thread, and per-browser conversation history.
- Settings for model, system instructions, app name, sidebar position/width, spacing, colors, and wallpaper URL.
- API status verifies the key with Groq's models endpoint and shows useful connection errors.
- Responsive browser layout for Windows and Chromebook when deployed.

## Troubleshooting

- If the status says API key missing, check that the file is named exactly `.env` and is beside `server.js`, then stop the server with Ctrl+C and run `npm start` again.
- If Groq rejects the key, create a new key at https://console.groq.com/keys and replace the value after `GROQ_API_KEY=`. Do not add quotes or share the key.
- If the model is unavailable, try a currently supported model ID from https://console.groq.com/docs/models and set it in `.env` as `GROQ_MODEL=...`; restart the server.
- Do not upload `.env` to GitHub or place the API key in `public/index.html`.
- History is stored in each browser and does not automatically sync between devices.
