import { END, START, StateGraph, StateSchema } from "@langchain/langgraph"
import * as z from "zod"

const InputSchema = z.object({
  resource: z.enum(["icu", "blood", "oxygen"]),
  city: z.string(),
  bloodGroup: z.string(),
  urgency: z.enum(["critical", "urgent", "soon"]),
  units: z.number().int().min(1).max(6),
  note: z.string(),
})

const FacilitySchema = z.object({
  id: z.string(),
  name: z.string(),
  area: z.string(),
  status: z.enum(["confirmed", "unavailable", "no_response"]),
  distanceKm: z.number(),
  travelMinutes: z.number().int(),
  resourceLabel: z.string(),
  bloodGroup: z.string(),
  rank: z.number().int().optional(),
})

const EventSchema = z.object({
  agent: z.string(),
  status: z.string(),
  detail: z.string(),
  completedAt: z.string(),
})

const LifeLineState = new StateSchema({
  runId: z.string(),
  input: InputSchema,
  events: z.array(EventSchema).default([]),
  summary: z.string().optional(),
  aiMode: z.enum(["local", "fallback", "gemini"]).optional(),
  facilities: z.array(FacilitySchema).default([]),
  transferState: z.enum(["awaiting_selection"]).optional(),
})

function eventFor(state, agent, detail) {
  return {
    events: [...state.events, {
      agent,
      status: "complete",
      detail,
      completedAt: new Date().toISOString(),
    }],
  }
}

function seededNumber(seed, modulo) {
  let value = 0
  for (let index = 0; index < seed.length; index += 1) {
    value = (value * 31 + seed.charCodeAt(index)) >>> 0
  }
  return value % modulo
}

function localSummary(input) {
  const resourceText = input.resource === "icu" ? "an ICU bed" : input.resource === "blood"
    ? input.units + " unit" + (input.units === 1 ? "" : "s") + " of " + input.bloodGroup + " blood"
    : "oxygen"
  return "Looking for " + resourceText + " near " + input.city + ". Availability and travel estimates are simulated for this demo."
}

function outputText(data) {
  if (typeof data.output_text === "string") return data.output_text
  for (const step of data.steps || []) {
    if (step.type !== "model_output") continue
    for (const item of step.content || []) {
      if (item.type === "text" && typeof item.text === "string") return item.text
    }
  }
  return ""
}

async function summarizeWithGemini(input) {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim()
  const model = (process.env.GEMINI_MODEL || "gemini-3.8-flash").trim()
  if (!apiKey) return { summary: localSummary(input), aiMode: "local" }

  const schema = {
    type: "object",
    properties: { summary: { type: "string", description: "A short administrative request summary." } },
    required: ["summary"],
  }
  const requestDetails = JSON.stringify({
    resource: input.resource,
    city: input.city,
    bloodGroup: input.bloodGroup || undefined,
    units: input.units,
    urgency: input.urgency,
    note: input.note || undefined,
  })

  try {
    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(8_000),
      body: JSON.stringify({
        model,
        input: requestDetails,
        system_instruction: "Write one short, neutral administrative summary of this emergency resource request. Do not give medical advice, diagnose, change urgency, or claim any facility has availability. Return only the requested JSON.",
        response_format: { type: "text", mime_type: "application/json", schema },
        store: false,
      }),
    })
    if (!response.ok) throw new Error("Gemini request failed with status " + response.status)
    const data = await response.json()
    const parsed = JSON.parse(outputText(data))
    if (typeof parsed.summary !== "string" || !parsed.summary.trim()) throw new Error("Gemini returned no summary.")
    return { summary: parsed.summary.trim().slice(0, 240), aiMode: "gemini" }
  } catch {
    return { summary: localSummary(input), aiMode: "fallback" }
  }
}

async function voiceAgent(state) {
  const input = InputSchema.parse(state.input)
  const result = await summarizeWithGemini(input)
  return {
    input,
    summary: result.summary,
    aiMode: result.aiMode,
    ...eventFor(state, "Voice Agent", "Resource, location and urgency captured; request summary prepared."),
  }
}

async function callingAgent(state) {
  const statuses = [
    "confirmed", "confirmed", "confirmed", "confirmed",
    "unavailable", "unavailable", "unavailable", "unavailable", "unavailable", "unavailable", "unavailable", "unavailable",
    "no_response", "no_response", "no_response", "no_response", "no_response", "no_response", "no_response", "no_response",
  ]
  const offset = seededNumber(state.runId, statuses.length)
  const areas = ["North zone", "East zone", "Central zone", "South zone", "West zone"]
  const facilities = await Promise.all(statuses.map(async (_, index) => {
    const status = statuses[(index + offset) % statuses.length]
    const distanceKm = Number((1.4 + ((index * 11 + offset * 3) % 38) / 4).toFixed(1))
    const resourceLabel = state.input.resource === "icu" ? "1 demo bed" : state.input.resource === "oxygen"
      ? "1 demo cylinder"
      : state.input.units + " demo unit" + (state.input.units === 1 ? "" : "s")
    return {
      id: "receiver-" + String(index + 1).padStart(2, "0"),
      name: "Demo receiver " + String(index + 1).padStart(2, "0"),
      area: areas[(index + offset) % areas.length] + ", " + state.input.city,
      status,
      distanceKm,
      travelMinutes: Math.max(6, Math.round(distanceKm * 3.1 + 4)),
      resourceLabel: status === "confirmed" ? resourceLabel : "",
      bloodGroup: state.input.resource === "blood" ? state.input.bloodGroup : "",
    }
  }))
  return {
    facilities,
    ...eventFor(state, "Calling Agent", "20 simulated receivers assessed concurrently; no phone calls placed."),
  }
}

async function rankingAgent(state) {
  const ranked = state.facilities.slice().sort((left, right) => {
    if (left.status !== right.status) return left.status === "confirmed" ? -1 : right.status === "confirmed" ? 1 : 0
    return left.distanceKm - right.distanceKm || left.travelMinutes - right.travelMinutes
  }).map((facility, index) => ({ ...facility, rank: index + 1 }))
  return {
    facilities: ranked,
    ...eventFor(state, "Ranking Agent", "Confirmed options ranked by estimated distance and travel time."),
  }
}

async function coordinationAgent(state) {
  return {
    transferState: "awaiting_selection",
    ...eventFor(state, "Coordination Agent", "Request is ready for the family to choose a demo receiver."),
  }
}

const pipeline = new StateGraph(LifeLineState)
  .addNode("voice", voiceAgent)
  .addNode("calling", callingAgent)
  .addNode("ranking", rankingAgent)
  .addNode("coordination", coordinationAgent)
  .addEdge(START, "voice")
  .addEdge("voice", "calling")
  .addEdge("calling", "ranking")
  .addEdge("ranking", "coordination")
  .addEdge("coordination", END)
  .compile()

export async function runLifeLinePipeline(input, runId) {
  return pipeline.invoke({ input, runId, events: [], facilities: [] })
}
