# Sentinel Crowd Management

Responsive crowd operations dashboard built as a zero-build static frontend. The app uses the API URLs listed in the supplied problem statement and a browser Socket.IO client for live changes.

## Run locally

Serve this directory with any static HTTP server (opening `index.html` directly will not work because browser API requests need an origin):

```sh
python -m http.server 8080
```

Then open `http://localhost:8080`.

## Configuration

Edit `config.js` before hosting:

- `apiBaseUrl`: API root (defaults to the hiring API host).
- `socketUrl`, `socketPath`, `socketTransports`: Socket.IO server and transport settings.
- `events.alert`, `events.occupancy`: comma-separated event names. Defaults are `alert` and `liveOccupancy`.
- `siteId`: optional site identifier passed to APIs and Socket.IO authentication.

The document supplied with the task names these endpoints:

- `POST /auth/login`
- `POST /analytics/dwell`
- `POST /analytics/footfall`
- `POST /analytics/occupancy`
- `POST /analytics/demographics`
- `POST /analytics/entry-exit`

Analytics calls send the selected `siteId` plus `fromUtc` and `toUtc` as epoch milliseconds, and entry history uses `pageSize` / `pageNumber`. The frontend gets available sites from `GET /sites` after login; if that is unavailable, set the site ID in `config.js`. The login request sends `email` and `password` and expects a JWT token in the response. Analytics requests attach it as a Bearer token.

The Swagger excerpt supplied for the task defines these analytics shapes and UTC requirements. It does not show the occupancy/demographics response bucket properties or Socket.IO namespace, event names, and payload definitions. The frontend accepts common response field names; confirm those remaining details against the complete Swagger/Figma comments if the live charts or socket stay empty. Configure event names in `config.js` if needed. The server must allow the deployed site's origin through CORS.

## Hosting

This is a static site and can be hosted by Netlify, Vercel, Render Static Sites, or any static web server. For Netlify, publish the repository/directory with no build command and the site root as the publish directory. Configure `config.js` with reachable API and Socket.IO URLs first. The API hostname in the task is an internal `hiring-dev` host; a public deployment can connect only if that service is reachable from the browser and allows the site's origin.

No credentials or authentication tokens are written to logs. The session token is held in `sessionStorage` for the active browser tab and attached as a Bearer token when returned by the login API.
