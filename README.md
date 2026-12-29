# Allhours

A responsive music streaming web app that matches the music to the time of day. Built with plain HTML, CSS and JavaScript, a small Node backend and an SQLite-compatible database.

![The Allhours home page](public/screenshot.webp)

The artists and songs are fictional. There are no audio files: the browser composes every track live with the Web Audio API.

## Features

- Sign up, log in, change password, download your data, delete your account
- Six mixes covering 24 hours, with the current one on the home page
- Player with seek, volume, shuffle, repeat and automatic next song
- Search, liked songs and playlists, saved to your account
- Layouts for desktop, tablet and phone, usable by keyboard

## Run it

You need [Node.js](https://nodejs.org) 24.

```
npm install
npm start
```

Open http://localhost:3000. Data is kept in `data/allhours.db`. Run the backend tests with `npm test`.

## Deploy to Vercel

1. Create a database at [Turso](https://turso.tech) and make an access token for it.
2. Import the GitHub repository in Vercel.
3. Add `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` under Settings, Environment Variables.
4. Deploy, then open `/api/health`. It should answer `{"ok":true}`.

Tables are created on the first request. The legal pages are written for a demo. Before running a real service, add the operator's details to them.

## Security

| Risk | What the app does |
|---|---|
| Stolen database | Passwords are hashed with scrypt and a random salt. Only a hash of each session token is stored. |
| Password guessing | Login attempts are limited by address and by account, across all servers. Unknown emails and wrong passwords get the same reply. |
| Cookie theft | Session cookies are `HttpOnly` and `SameSite=Lax`, plus `Secure` in production. They expire after 7 days, and logging out ends the session on the server. |
| Requests from other sites | Every write must come from the app's own origin. |
| Script injection | A strict Content Security Policy, and user text is never inserted as HTML. |
| SQL injection | Every query uses bound parameters. |
| Reading someone else's data | Playlist and like queries are limited to the signed-in user. |

### Known limits

- Emails are not verified, so there is no password reset.
- Signing up with a registered email reveals that it is taken.

## Files

```
handler.js     routes, validation, sessions
security.js    password hashing and tokens
db.js          database and migrations
catalog.js     mixes and songs
server.js      local server
api/index.js   Vercel entry point
pages/         login, app and legal pages
public/        styles, scripts, fonts
test/          backend tests
```

Fonts: Bricolage Grotesque and Figtree, under the SIL Open Font License (`public/fonts/LICENSE.txt`).
