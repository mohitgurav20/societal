# LifeLine AI

LifeLine AI is a simulation-first student prototype based on the project brief's four-agent workflow. The interface uses React, Vite, TypeScript, Tailwind CSS 4, and shadcn/ui components. The backend runs the agent pipeline with LangGraph.

## Run locally

Requirements: Node.js 22 or newer.

1. Open this folder in a terminal.
2. Run `npm install` if dependencies are not installed.
3. Run `npm run dev`.
4. Open http://127.0.0.1:5173.

Vite serves the interface on port 5173 and proxies API calls to the Node server on port 3001. The UI also falls back to a browser-only simulation if the API server is unreachable.

## Separate screens

- `/` is the public landing page and project overview.
- `/login` is the demo entry screen. Select Patient / family, Hospital / provider, Donor, or Community partner, then use demo sign-in or continue as a guest. Email and password are not sent to a server.
- `/dashboard/family`, `/dashboard/hospital`, `/dashboard/donor`, and `/dashboard/partner` are separate role-specific workspaces. Patient / family users get the resource search and transfer tracker; hospitals get a request queue and editable demo inventory; donors get availability and matching requests; community partners get a coordination queue and sample directory.
- `/agents` contains the LangGraph pipeline, agent descriptions, and the latest run trace.
- `/whatsapp` reports Cloud API setup, explains the webhook prerequisites, and offers a local conversation preview.

The landing-page demo button leads to role selection and sign-in before opening the dashboard. Shared navigation lets users move between the dashboard and agent system or switch workspaces. The production server falls back to the app shell for these client routes.

For a production build, run `npm run build`, then `npm start`. The production server serves the built app and API on port 3001.

## Agent pipeline

LangGraph runs a complete, linear graph for each search:

`START → Voice Agent → Calling Agent → Ranking Agent → Coordination Agent → END`

- **Voice Agent** validates the request and prepares a short summary. If a Gemini key exists, Gemini writes the administrative summary only.
- **Calling Agent** creates 20 simulated receiver responses concurrently. It does not place phone calls.
- **Ranking Agent** orders confirmed demo options by generated distance and travel time.
- **Coordination Agent** records the family’s selection and the demo transfer steps.

Each graph node adds an event to the request trace. Transfer actions update the same in-memory request state.

## Gemini configuration

The `.env` file is intentionally present with an empty `GEMINI_API_KEY`. When a key is supplied, add it to `.env` and restart the server. `GEMINI_MODEL` defaults to `gemini-3.8-flash` and can be changed there.

Gemini can produce a short administrative summary. It does not give medical advice, determine urgency, confirm availability, or rank real facilities. The key stays server-side. If the Gemini request fails, the local summary keeps the demo working. The app warns that configured Gemini receives request details; avoid names and personal identifiers.

The integration uses Google's server-side Interactions API with storage disabled. Check the [Gemini API documentation](https://ai.google.dev/gemini-api/docs) before enabling a key in a deployment.

## WhatsApp bot

The `/whatsapp` screen reports connection readiness and includes a local conversation preview. The development-only `POST /api/whatsapp/local-message` endpoint runs the same text handler without contacting Meta. Reply `YES` in that preview to create a request in the same LangGraph pipeline; the request is tagged with `channel: "whatsapp"`.

For live WhatsApp messages, configure `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, and `PUBLIC_APP_URL` in `.env`. `PUBLIC_APP_URL` must be a public HTTPS origin. Configure Meta's webhook callback as `{PUBLIC_APP_URL}/api/whatsapp/webhook` and subscribe the WhatsApp Business Account to the `messages` field. The server verifies the webhook challenge and checks each event's `X-Hub-Signature-256` HMAC before processing. Meta requires a public HTTPS callback and a successful challenge response; see its [WhatsApp Business Platform overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview) and [webhook setup guide](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/).

Text messages ask the sender to confirm parsed resource details before the request is created. Voice notes are downloaded from Meta and transcribed with Gemini before the same confirmation step; this requires `GEMINI_API_KEY`. Audio bytes and sender phone numbers are not stored in the request record. Keep in mind that this prototype keeps request state in memory. A production deployment still needs persistent storage, user authentication, access control for sensitive requests, and a reliable job queue.

## Demo boundaries

- Receiver status, distance, travel time, and transfer state are generated for the demo. They do not represent actual providers or availability.
- No phone calls, SMS, map service, ambulance dispatch, or live facility connection occurs.
- Requests and transfer state live in server memory and reset when the process stops.
- The app does not offer medical advice. During an active emergency, contact local emergency services or a nearby hospital directly.

## UI components

The UI imports shadcn/ui `Button`, `Badge`, `Card`, `Input`, `Select`, `Tabs`, and `Textarea` components from `src/components/ui`. The theme uses a white and green palette.

## API

- `GET /api/health` reports simulation mode, LangGraph agents, and Gemini configuration state.
- `POST /api/requests` validates a request, executes the LangGraph pipeline, and returns the trace and 20 generated receiver responses.
- `GET /api/requests/:id` returns an in-memory demo request.
- `POST /api/requests/:id/step` advances selection, simulated connection, transfer, receipt, or closure.
- `GET /api/whatsapp/status` reports readiness without exposing secrets; `GET /api/whatsapp/inbox` returns only an aggregate count.
- `GET` and `POST /api/whatsapp/webhook` implement Meta's verification challenge, signature validation, and incoming message handling.
- `POST /api/whatsapp/local-message` exercises the same conversation and LangGraph flow in development only; it is disabled in production.
