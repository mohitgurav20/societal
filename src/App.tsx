import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  Activity,
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Building2,
  Check,
  Circle,
  Droplets,
  HeartPulse,
  Menu,
  Mic,
  Navigation,
  PhoneCall,
  ShieldCheck,
  Wind,
  X,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"

type Resource = "icu" | "blood" | "oxygen"
type Urgency = "critical" | "urgent" | "soon"
type ReceiverStatus = "confirmed" | "unavailable" | "no_response"
type RequestStatus = "search_complete" | "selected" | "connected" | "in_transit" | "received" | "closed"
type Filter = "all" | ReceiverStatus
type AppPage = "landing" | "login" | "dashboard" | "agents" | "whatsapp"
type UserRole = "family" | "hospital" | "donor" | "partner"

interface Inventory {
  icuBeds: number
  bloodUnits: number
  oxygenCylinders: number
}

const roles: { id: UserRole; title: string; description: string; icon: typeof HeartPulse }[] = [
  { id: "family", title: "Patient / family", description: "Find care and follow a request", icon: HeartPulse },
  { id: "hospital", title: "Hospital / provider", description: "Respond to requests and manage resources", icon: Building2 },
  { id: "donor", title: "Donor", description: "Set availability and match with needs", icon: Droplets },
  { id: "partner", title: "Community partner", description: "Coordinate local support and services", icon: ShieldCheck },
]

function storedRole(): UserRole {
  const pathRole = window.location.pathname.replace(/\/+$/, "").split("/")[2]
  if (pathRole === "family" || pathRole === "hospital" || pathRole === "donor" || pathRole === "partner") return pathRole
  try {
    const value = window.localStorage.getItem("lifeline-demo-role")
    if (value === "family" || value === "hospital" || value === "donor" || value === "partner") return value
  } catch { /* Use the family workspace when local storage is unavailable. */ }
  return "family"
}

function dashboardPath(role: UserRole) {
  return "/dashboard/" + role
}

function roleName(role: UserRole) {
  return roles.find((item) => item.id === role)?.title || "Patient / family"
}

interface RequestInput {
  resource: Resource
  city: string
  bloodGroup: string
  urgency: Urgency
  units: number
  note: string
}

interface Facility {
  id: string
  name: string
  area: string
  status: ReceiverStatus
  distanceKm: number
  travelMinutes: number
  resourceLabel: string
  bloodGroup: string
}

interface AgentEvent {
  agent: string
  status: string
  detail: string
  completedAt: string
}

interface DemoRequest {
  id: string
  createdAt: string
  input: RequestInput
  summary: string
  aiMode: "local" | "fallback" | "gemini"
  status: RequestStatus
  selectedFacilityId: string
  facilities: Facility[]
  agentTrace: AgentEvent[]
  pipelineState: string
}

interface HealthResponse {
  mode: string
  geminiConfigured: boolean
}

interface WhatsAppStatusResponse {
  configured: boolean
  credentialsPresent: boolean
  textReady: boolean
  voiceReady: boolean
  webhookPath: string
  webhookUrl: string
  missing: string[]
  localTestAvailable: boolean
}

const statusLabels: Record<ReceiverStatus, string> = {
  confirmed: "Confirmed · demo",
  unavailable: "Unavailable · demo",
  no_response: "No response · demo",
}

function resourceLabel(resource: Resource) {
  if (resource === "icu") return "ICU bed"
  if (resource === "blood") return "Blood"
  return "Oxygen"
}

function urgencyLabel(urgency: Urgency) {
  if (urgency === "critical") return "Right now"
  if (urgency === "soon") return "Planning ahead"
  return "As soon as possible"
}

function makeLocalRequest(input: RequestInput): DemoRequest {
  const id = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "demo-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
  const statuses: ReceiverStatus[] = [
    "confirmed", "confirmed", "confirmed", "confirmed",
    "unavailable", "unavailable", "unavailable", "unavailable", "unavailable", "unavailable", "unavailable", "unavailable",
    "no_response", "no_response", "no_response", "no_response", "no_response", "no_response", "no_response", "no_response",
  ]
  const offset = [...id].reduce((sum, character) => (sum * 31 + character.charCodeAt(0)) >>> 0, 0) % statuses.length
  const areas = ["North zone", "East zone", "Central zone", "South zone", "West zone"]
  const facilities = statuses.map((_, index) => {
    const status = statuses[(index + offset) % statuses.length]
    const distanceKm = Number((1.4 + ((index * 11 + offset * 3) % 38) / 4).toFixed(1))
    const resource = input.resource === "icu" ? "1 demo bed" : input.resource === "oxygen"
      ? "1 demo cylinder"
      : input.units + " demo unit" + (input.units === 1 ? "" : "s")
    return {
      id: "receiver-" + String(index + 1).padStart(2, "0"),
      name: "Demo receiver " + String(index + 1).padStart(2, "0"),
      area: areas[(index + offset) % areas.length] + ", " + input.city,
      status,
      distanceKm,
      travelMinutes: Math.max(6, Math.round(distanceKm * 3.1 + 4)),
      resourceLabel: status === "confirmed" ? resource : "",
      bloodGroup: input.resource === "blood" ? input.bloodGroup : "",
    }
  })
  const resourceText = input.resource === "icu" ? "an ICU bed" : input.resource === "blood"
    ? input.units + " unit" + (input.units === 1 ? "" : "s") + " of " + input.bloodGroup + " blood"
    : "oxygen"
  return {
    id,
    createdAt: new Date().toISOString(),
    input,
    summary: "Looking for " + resourceText + " near " + input.city + ". Availability and travel estimates are simulated for this demo.",
    aiMode: "local",
    status: "search_complete",
    selectedFacilityId: "",
    facilities,
    pipelineState: "awaiting_selection",
    agentTrace: [
      { agent: "Voice Agent", status: "complete", detail: "Resource, location and urgency captured; request summary prepared.", completedAt: new Date().toISOString() },
      { agent: "Calling Agent", status: "complete", detail: "20 simulated receivers assessed concurrently; no phone calls placed.", completedAt: new Date().toISOString() },
      { agent: "Ranking Agent", status: "complete", detail: "Confirmed options ranked by estimated distance and travel time.", completedAt: new Date().toISOString() },
      { agent: "Coordination Agent", status: "complete", detail: "Request is ready for the family to choose a demo receiver.", completedAt: new Date().toISOString() },
    ],
  }
}

function updateLocalRequest(request: DemoRequest, action: string, facilityId?: string): DemoRequest {
  if (action === "select") {
    const chosen = request.facilities.find((facility) => facility.id === facilityId && facility.status === "confirmed")
    if (!chosen) throw new Error("Choose a confirmed demo receiver.")
    return { ...request, selectedFacilityId: chosen.id, status: "selected" }
  }
  const nextState: Partial<Record<string, RequestStatus>> = {
    connect: request.status === "selected" ? "connected" : undefined,
    dispatch: request.status === "connected" ? "in_transit" : undefined,
    received: request.status === "in_transit" ? "received" : undefined,
    close: ["received", "selected", "connected", "in_transit"].includes(request.status) ? "closed" : undefined,
  }
  const status = nextState[action]
  if (!status) throw new Error("Complete the previous demo step first.")
  return { ...request, status }
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || "The request could not be completed.")
  return data as T
}

function pageFromPathname(): AppPage {
  const path = window.location.pathname.replace(/\/+$/, "") || "/"
  if (path === "/login") return "login"
  if (path === "/dashboard" || path.startsWith("/dashboard/")) return "dashboard"
  if (path === "/agents") return "agents"
  if (path === "/whatsapp") return "whatsapp"
  return "landing"
}

function hasDemoSession() {
  try { return window.localStorage.getItem("lifeline-demo-session") === "active" }
  catch { return false }
}

function initialPage(): AppPage {
  const requestedPage = pageFromPathname()
  if (requestedPage === "dashboard" && !hasDemoSession()) {
    window.history.replaceState({}, "", "/login")
    return "login"
  }
  return requestedPage
}

interface PortalActions {
  accepted: string[]
  onAccept: (id: string) => void
  onOpenAgents: () => void
}

function PortalHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action: () => void }) {
  return <div className="portal-heading"><div><div className="eyebrow"><span className="eyebrow-dot" /> {eyebrow}</div><h1>{title}</h1><p>{description}</p></div><Button variant="outline" className="button button-secondary" onClick={action}><Activity /> Agentic system <ArrowRight /></Button></div>
}

function HospitalDashboard({ inventory, setInventory, accepted, onAccept, onOpenAgents }: PortalActions & { inventory: Inventory; setInventory: (value: Inventory) => void }) {
  const requests = [
    { id: "hospital-icu", title: "ICU bed request", detail: "Central zone · Critical · 12 min ago", resource: "1 adult ICU bed", priority: "Critical" },
    { id: "hospital-blood", title: "Blood component request", detail: "North zone · Urgent · 24 min ago", resource: "3 units · O−", priority: "Urgent" },
    { id: "hospital-oxygen", title: "Oxygen support request", detail: "East zone · Urgent · 39 min ago", resource: "4 cylinders", priority: "Urgent" },
  ]
  const respondedCount = accepted.filter((id) => id.startsWith("hospital-")).length
  function adjust(key: keyof Inventory, difference: number) {
    setInventory({ ...inventory, [key]: Math.max(0, inventory[key] + difference) })
  }
  return <section className="portal-page" aria-labelledby="hospital-title">
    <PortalHeading eyebrow="HOSPITAL WORKSPACE · DEMO DATA" title="Facility operations" description="Review incoming resource requests and keep your demo inventory up to date." action={onOpenAgents} />
    <div className="portal-metrics"><Card className="portal-metric"><span className="portal-metric-icon"><Activity /></span><div><small>Open requests</small><strong>{Math.max(0, requests.length - respondedCount)}</strong><span>Across your service area</span></div></Card><Card className="portal-metric"><span className="portal-metric-icon"><Building2 /></span><div><small>ICU beds listed</small><strong>{inventory.icuBeds}</strong><span>Demo inventory</span></div></Card><Card className="portal-metric"><span className="portal-metric-icon"><Droplets /></span><div><small>Blood units listed</small><strong>{inventory.bloodUnits}</strong><span>Demo inventory</span></div></Card><Card className="portal-metric"><span className="portal-metric-icon"><Wind /></span><div><small>Oxygen cylinders</small><strong>{inventory.oxygenCylinders}</strong><span>Demo inventory</span></div></Card></div>
    <div className="portal-columns"><Card className="portal-panel"><div className="portal-panel-heading"><div><div className="section-kicker">COORDINATION QUEUE</div><h2>Incoming requests</h2></div><Badge variant="outline" className="demo-chip"><span /> SIMULATED</Badge></div><div className="portal-request-list">{requests.map((item) => <article className="portal-request" key={item.id}><div className="portal-request-top"><div><h3>{item.title}</h3><p>{item.detail}</p></div><Badge variant="outline" className={item.priority === "Critical" ? "portal-priority priority-critical" : "portal-priority"}>{item.priority}</Badge></div><div className="portal-request-bottom"><span>{item.resource}</span><Button variant={accepted.includes(item.id) ? "outline" : "default"} className={accepted.includes(item.id) ? "button button-secondary" : "button button-primary"} disabled={accepted.includes(item.id)} onClick={() => onAccept(item.id)}>{accepted.includes(item.id) ? <><Check /> Responded · demo</> : <>Respond to request <ArrowRight /></>}</Button></div></article>)}</div><p className="portal-footnote">Requests are generated for this prototype. Responses are not sent to patients.</p></Card>
      <Card className="portal-panel inventory-panel"><div className="portal-panel-heading"><div><div className="section-kicker">FACILITY CAPACITY</div><h2>Demo inventory</h2></div><Badge variant="outline" className="demo-chip">LOCAL ONLY</Badge></div><p className="panel-intro">Adjust counts to preview how a provider availability panel could work.</p>{([ ["icuBeds", "ICU beds", Building2], ["bloodUnits", "Blood units", Droplets], ["oxygenCylinders", "Oxygen cylinders", Wind] ] as const).map(([key, label, Icon]) => <div className="inventory-row" key={key}><span className="inventory-icon"><Icon /></span><strong>{label}</strong><div className="inventory-controls"><Button variant="outline" size="icon" aria-label={`Decrease ${label}`} onClick={() => adjust(key, -1)}>−</Button><output>{inventory[key]}</output><Button variant="outline" size="icon" aria-label={`Increase ${label}`} onClick={() => adjust(key, 1)}>+</Button></div></div>)}<p className="portal-footnote">Inventory changes stay in this browser session and are not shared with real facilities.</p></Card></div>
  </section>
}

function DonorDashboard({ accepted, onAccept, onOpenAgents, available, setAvailable, bloodGroup, setBloodGroup }: PortalActions & { available: boolean; setAvailable: (value: boolean) => void; bloodGroup: string; setBloodGroup: (value: string) => void }) {
  const matches = [
    { id: "donor-match-1", group: "O+", need: "1 unit of O+ blood", area: "South zone · 3.2 km", note: "Hospital request · 18 min ago" },
    { id: "donor-match-2", group: "O+", need: "2 units of O+ blood", area: "Central zone · 6.8 km", note: "Community request · 42 min ago" },
    { id: "donor-match-3", group: "A+", need: "1 unit of A+ blood", area: "West zone · 8.1 km", note: "Hospital request · 1 hr ago" },
  ].filter((item) => item.group === bloodGroup)
  return <section className="portal-page" aria-labelledby="donor-title">
    <PortalHeading eyebrow="DONOR WORKSPACE · DEMO DATA" title="Your donor dashboard" description="Set your availability and review nearby requests that match your donation profile." action={onOpenAgents} />
    <Card className="donor-status-card"><span className="donor-status-icon"><Droplets /></span><div className="donor-status-copy"><small>YOUR AVAILABILITY</small><strong>{available ? "Available for matching" : "Not available right now"}</strong><span>{available ? "You can review matching demo requests." : "Switch on availability when you are ready."}</span></div><Button className={available ? "button button-primary" : "button button-secondary"} variant={available ? "default" : "outline"} onClick={() => setAvailable(!available)}>{available ? "Pause availability" : "Set as available"}</Button></Card>
    <div className="portal-metrics donor-metrics"><Card className="portal-metric"><span className="portal-metric-icon"><Droplets /></span><div><small>Donation group</small><Select value={bloodGroup} onValueChange={setBloodGroup}><SelectTrigger className="donor-group-select" aria-label="Donation blood group"><SelectValue /></SelectTrigger><SelectContent>{["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((group) => <SelectItem key={group} value={group}>{group}</SelectItem>)}</SelectContent></Select><span>Demo donor profile</span></div></Card><Card className="portal-metric"><span className="portal-metric-icon"><HeartPulse /></span><div><small>Nearby matches</small><strong>{available ? matches.length : 0}</strong><span>{available ? "Based on your selected group" : "Availability paused"}</span></div></Card><Card className="portal-metric"><span className="portal-metric-icon"><Check /></span><div><small>Past contributions</small><strong>3</strong><span>Sample history · demo</span></div></Card></div>
    <Card className="portal-panel donor-match-panel"><div className="portal-panel-heading"><div><div className="section-kicker">NEARBY NEEDS</div><h2>Matching requests</h2></div><Badge variant="outline" className="demo-chip"><span /> DEMO MATCHES</Badge></div>{!available ? <div className="portal-empty">Your profile is paused. Set your availability to review matches.</div> : matches.length === 0 ? <div className="portal-empty">No demo requests match {bloodGroup} right now. Try another blood group.</div> : <div className="portal-request-list">{matches.map((item) => <article className="portal-request" key={item.id}><div className="portal-request-top"><div><h3>{item.need}</h3><p>{item.area} · {item.note}</p></div><span className="donor-match-icon"><Droplets /></span></div><div className="portal-request-bottom"><span>Matching request · demo</span><Button className={accepted.includes(item.id) ? "button button-secondary" : "button button-primary"} variant={accepted.includes(item.id) ? "outline" : "default"} disabled={accepted.includes(item.id)} onClick={() => onAccept(item.id)}>{accepted.includes(item.id) ? <><Check /> Interest recorded</> : <>I’m interested <ArrowRight /></>}</Button></div></article>)}</div>}<p className="portal-footnote">This prototype does not verify donor eligibility, contact recipients, or schedule donations.</p></Card>
  </section>
}

function PartnerDashboard({ accepted, onAccept, onOpenAgents }: PortalActions) {
  const tasks = [
    { id: "partner-transport", title: "Coordinate non-emergency transport", detail: "Central zone · Family support · 22 min ago", label: "Transport" },
    { id: "partner-supply", title: "Connect a patient with supply support", detail: "East zone · Oxygen supplies · 48 min ago", label: "Supplies" },
    { id: "partner-followup", title: "Arrange a follow-up check-in", detail: "North zone · Community care · 1 hr ago", label: "Follow-up" },
  ]
  return <section className="portal-page" aria-labelledby="partner-title">
    <PortalHeading eyebrow="COMMUNITY PARTNER WORKSPACE · DEMO DATA" title="Community coordination" description="See where local organizations and volunteers could support families around a resource search." action={onOpenAgents} />
    <div className="portal-metrics"><Card className="portal-metric"><span className="portal-metric-icon"><HeartPulse /></span><div><small>Support requests</small><strong>{tasks.length - accepted.filter((id) => id.startsWith("partner-")).length}</strong><span>Generated for this demo</span></div></Card><Card className="portal-metric"><span className="portal-metric-icon"><Building2 /></span><div><small>Partner services</small><strong>6</strong><span>Sample local directory</span></div></Card><Card className="portal-metric"><span className="portal-metric-icon"><Check /></span><div><small>Coordinated today</small><strong>{accepted.filter((id) => id.startsWith("partner-")).length}</strong><span>Demo actions recorded</span></div></Card></div>
    <div className="portal-columns partner-columns"><Card className="portal-panel"><div className="portal-panel-heading"><div><div className="section-kicker">COMMUNITY SUPPORT QUEUE</div><h2>Requests to coordinate</h2></div><Badge variant="outline" className="demo-chip"><span /> SIMULATED</Badge></div><div className="portal-request-list">{tasks.map((item) => <article className="portal-request" key={item.id}><div className="portal-request-top"><div><h3>{item.title}</h3><p>{item.detail}</p></div><Badge variant="outline" className="partner-tag">{item.label}</Badge></div><div className="portal-request-bottom"><span>Community coordination · demo</span><Button className={accepted.includes(item.id) ? "button button-secondary" : "button button-primary"} variant={accepted.includes(item.id) ? "outline" : "default"} disabled={accepted.includes(item.id)} onClick={() => onAccept(item.id)}>{accepted.includes(item.id) ? <><Check /> Assigned · demo</> : <>Take this request <ArrowRight /></>}</Button></div></article>)}</div></Card><Card className="portal-panel partner-directory"><div className="section-kicker">SERVICE DIRECTORY</div><h2>Partner network</h2><p className="panel-intro">A sample space for organizations to coordinate support alongside hospitals and donors.</p><div className="partner-service"><span><HeartPulse /></span><div><strong>Patient navigation</strong><small>Guidance through next steps</small></div><Badge variant="outline">3 groups</Badge></div><div className="partner-service"><span><Navigation /></span><div><strong>Transport support</strong><small>Local mobility coordination</small></div><Badge variant="outline">2 groups</Badge></div><div className="partner-service"><span><ShieldCheck /></span><div><strong>Community follow-up</strong><small>Check-ins and family support</small></div><Badge variant="outline">1 group</Badge></div><p className="portal-footnote">Directory entries and support requests are examples, not real organizations or referrals.</p></Card></div>
  </section>
}

function AgenticSystemPage({ request, openDashboard }: { request: DemoRequest | null; openDashboard: () => void }) {
  const stages = [
    { name: "Voice Agent", label: "Understand the request", detail: "Extract resource, location, urgency and any optional note.", icon: Mic },
    { name: "Calling Agent", label: "Check receivers", detail: "Request availability from candidate facilities in parallel.", icon: PhoneCall },
    { name: "Ranking Agent", label: "Order useful options", detail: "Rank confirmed responses by distance and estimated travel time.", icon: Navigation },
    { name: "Coordination Agent", label: "Coordinate next steps", detail: "Let the family choose, then track connection and transfer status.", icon: Activity },
  ]
  return <section className="page-shell agent-system-page" aria-labelledby="agents-title">
    <div className="page-heading-row">
      <div><div className="section-kicker">LANGGRAPH PIPELINE</div><h1 id="agents-title">Agentic system</h1><p>A closed, step-by-step workflow keeps the request traceable from intake to coordination.</p></div>
      <Badge variant="outline" className="pipeline-badge"><span /> LangGraph · 4 agents</Badge>
    </div>
    <Card className="pipeline-overview">
      <div className="pipeline-caption"><span>PIPELINE STATE</span><strong>{request ? "Completed · awaiting family selection" : "Ready · waiting for a dashboard request"}</strong></div>
      <div className="pipeline-rail"><span>START</span>{stages.map((stage, index) => <div className="pipeline-node-wrap" key={stage.name}><article className="pipeline-node"><span className="pipeline-node-icon"><stage.icon /></span><small>AGENT 0{index + 1}</small><strong>{stage.name}</strong><span>{stage.label}</span></article><ArrowRight className="pipeline-arrow" aria-hidden="true" /></div>)}<span>END</span></div>
      <p className="pipeline-note">Agent execution stops at the selection handoff. Transfer tracking then continues in the dashboard.</p>
    </Card>
    <div className="agent-details-grid">
      <Card className="agent-detail-card"><div className="section-kicker">WHAT EACH AGENT DOES</div><div className="agent-details-list">{stages.map((stage, index) => { const Icon = stage.icon; return <article className="agent-detail-row" key={stage.name}><span className="agent-count">0{index + 1}</span><span className="agent-detail-icon"><Icon /></span><div><strong>{stage.name}</strong><p>{stage.detail}</p></div></article> })}</div></Card>
      <Card className="trace-card"><div className="trace-header"><div><div className="section-kicker">LATEST RUN</div><h2>Execution trace</h2></div><Badge variant="outline" className={request ? "status-label status-confirmed" : "demo-chip"}>{request ? "Demo run" : "No run yet"}</Badge></div>{request ? <><p className="trace-summary">{request.summary}</p><ol className="trace-list">{request.agentTrace.slice(0, 4).map((event, index) => <li key={event.agent + index}><span className="trace-check"><Check size={13} /></span><div><strong>{event.agent}</strong><p>{event.detail}</p></div></li>)}</ol><p className="trace-footnote">Receiver responses and timestamps are generated for this prototype.</p></> : <div className="trace-empty"><span className="trace-empty-icon"><Activity /></span><p>Run a search from the dashboard to see its agent trace here.</p><Button className="button button-primary" onClick={openDashboard}>Open dashboard <ArrowRight /></Button></div>}</Card>
    </div>
    <div className="safety-banner agent-safety"><span className="safety-symbol">i</span><p><strong>Simulation mode.</strong> The Calling Agent does not place phone calls, and no facility availability is verified.</p></div>
  </section>
}

function App() {
  const [page, setPage] = useState<AppPage>(initialPage)
  const [demoSession, setDemoSession] = useState(hasDemoSession)
  const [role, setRole] = useState<UserRole>(storedRole)
  const [inventory, setInventory] = useState<Inventory>({ icuBeds: 4, bloodUnits: 12, oxygenCylinders: 8 })
  const [donorAvailable, setDonorAvailable] = useState(true)
  const [donorBloodGroup, setDonorBloodGroup] = useState("O+")
  const [portalAccepted, setPortalAccepted] = useState<string[]>([])
  const [resource, setResource] = useState<Resource>("icu")
  const [city, setCity] = useState("")
  const [bloodGroup, setBloodGroup] = useState("")
  const [urgency, setUrgency] = useState<Urgency>("urgent")
  const [units, setUnits] = useState("1")
  const [note, setNote] = useState("")
  const [request, setRequest] = useState<DemoRequest | null>(null)
  const [filter, setFilter] = useState<Filter>("all")
  const [sort, setSort] = useState<"distance" | "time">("distance")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [voiceMessage, setVoiceMessage] = useState("")
  const [listening, setListening] = useState(false)
  const [localMode, setLocalMode] = useState(false)
  const [geminiConfigured, setGeminiConfigured] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [whatsappStatus, setWhatsAppStatus] = useState<WhatsAppStatusResponse | null>(null)
  const [whatsappRequestCount, setWhatsAppRequestCount] = useState(0)
  const [whatsappTestText, setWhatsAppTestText] = useState("ICU in Bengaluru")
  const [whatsappTestReply, setWhatsAppTestReply] = useState("")
  const [whatsappTestError, setWhatsAppTestError] = useState("")
  const [whatsappTestBusy, setWhatsAppTestBusy] = useState(false)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [loginError, setLoginError] = useState("")

  function acceptPortalRequest(id: string) {
    setPortalAccepted((current) => current.includes(id) ? current : [...current, id])
  }

  function continueAsGuest() {
    try {
      window.localStorage.setItem("lifeline-demo-session", "active")
      window.localStorage.setItem("lifeline-demo-role", role)
    } catch { /* The selected role remains active for this session. */ }
    navigate(dashboardPath(role), true)
  }

  function navigate(path: string, allowDemo = false) {
    const needsDemoSession = path === "/dashboard" || path.startsWith("/dashboard/")
    const destination = needsDemoSession && !demoSession && !hasDemoSession() && !allowDemo ? "/login" : path
    if (window.location.pathname !== destination) window.history.pushState({}, "", destination)
    if (allowDemo) setDemoSession(true)
    setPage(pageFromPathname())
    setRole(storedRole())
    setMenuOpen(false)
    window.scrollTo({ top: 0, behavior: "auto" })
  }

  useEffect(() => {
    const syncPage = () => {
      let nextPage = pageFromPathname()
      if (nextPage === "dashboard" && !hasDemoSession()) {
        window.history.replaceState({}, "", "/login")
        nextPage = "login"
      }
      setPage(nextPage)
      setDemoSession(hasDemoSession())
      setRole(storedRole())
    }
    window.addEventListener("popstate", syncPage)
    return () => window.removeEventListener("popstate", syncPage)
  }, [])

  useEffect(() => {
    const titles: Record<AppPage, string> = {
      landing: "LifeLine AI · Emergency resource coordination",
      login: "Sign in · LifeLine AI",
      dashboard: "Dashboard · LifeLine AI",
      agents: "Agentic system · LifeLine AI",
      whatsapp: "WhatsApp bot · LifeLine AI",
    }
    document.title = titles[page]
  }, [page])

  useEffect(() => {
    fetch("/api/health")
      .then((response) => response.json() as Promise<HealthResponse>)
      .then((health) => {
        setGeminiConfigured(Boolean(health.geminiConfigured))
        setLocalMode(health.mode !== "simulation")
      })
      .catch(() => setLocalMode(true))
  }, [])

  useEffect(() => {
    fetch("/api/whatsapp/status")
      .then((response) => response.json() as Promise<WhatsAppStatusResponse>)
      .then(setWhatsAppStatus)
      .catch(() => setWhatsAppStatus(null))
    fetch("/api/whatsapp/inbox")
      .then((response) => response.json() as Promise<{ count: number }>)
      .then((result) => setWhatsAppRequestCount(Number(result.count) || 0))
      .catch(() => setWhatsAppRequestCount(0))
  }, [])

  const sortedFacilities = useMemo(() => {
    if (!request) return []
    const rows = request.facilities.filter((facility) => filter === "all" || facility.status === filter)
    return rows.sort((left, right) => {
      const primary = sort === "time" ? left.travelMinutes - right.travelMinutes : left.distanceKm - right.distanceKm
      return primary || left.name.localeCompare(right.name)
    })
  }, [request, filter, sort])

  const counts = useMemo(() => {
    const rows = request?.facilities || []
    return {
      all: rows.length,
      confirmed: rows.filter((facility) => facility.status === "confirmed").length,
      unavailable: rows.filter((facility) => facility.status === "unavailable").length,
      no_response: rows.filter((facility) => facility.status === "no_response").length,
    }
  }, [request])

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError("")
    setVoiceMessage("")
    const normalizedCity = city.trim()
    if (!normalizedCity) { setError("Add a city or town to start your demo search."); return }
    if (resource === "blood" && !bloodGroup) { setError("Choose the blood group for this demo request."); return }
    const input: RequestInput = { resource, city: normalizedCity, bloodGroup: resource === "blood" ? bloodGroup : "", urgency, units: Number(units), note: note.trim().slice(0, 180) }
    setBusy(true)
    try {
      const result = await postJson<{ request: DemoRequest }>("/api/requests", input)
      setRequest(result.request)
      setLocalMode(result.request.aiMode === "local")
    } catch {
      setRequest(makeLocalRequest(input))
      setLocalMode(true)
    } finally {
      setFilter("all")
      setSort("distance")
      setBusy(false)
      window.setTimeout(() => document.getElementById("workspace")?.scrollIntoView({ behavior: "smooth", block: "start" }), 40)
    }
  }

  async function advance(action: string, facilityId?: string) {
    if (!request || busy) return
    setBusy(true)
    setError("")
    try {
      const result = await postJson<{ request: DemoRequest }>("/api/requests/" + encodeURIComponent(request.id) + "/step", { action, facilityId })
      setRequest(result.request)
    } catch {
      try { setRequest(updateLocalRequest(request, action, facilityId)); setLocalMode(true) }
      catch (stepError) { setError(stepError instanceof Error ? stepError.message : "The demo step could not be completed.") }
    } finally { setBusy(false) }
  }

  function resetSearch() {
    setRequest(null)
    setFilter("all")
    setSort("distance")
    setError("")
    document.getElementById("request-panel")?.scrollIntoView({ behavior: "smooth", block: "center" })
  }

  function startVoiceInput() {
    type SpeechResult = { transcript: string }
    type SpeechResults = ArrayLike<ArrayLike<SpeechResult>>
    type Recognition = { lang: string; interimResults: boolean; continuous: boolean; onresult: ((event: { resultIndex: number; results: SpeechResults }) => void) | null; onerror: ((event: { error: string }) => void) | null; onend: (() => void) | null; start: () => void }
    const speech = window as typeof window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }
    const SpeechRecognition = speech.SpeechRecognition || speech.webkitSpeechRecognition
    if (!SpeechRecognition) { setVoiceMessage("Voice input is not available here. You can type a short note instead."); return }
    if (listening) return
    const recognition = new SpeechRecognition()
    recognition.lang = "en-IN"
    recognition.interimResults = true
    recognition.continuous = false
    recognition.onresult = (event) => { let transcript = ""; for (let index = event.resultIndex; index < event.results.length; index += 1) transcript += event.results[index][0].transcript; if (transcript.trim()) setNote(transcript.trim().slice(0, 180)) }
    recognition.onerror = (event) => setVoiceMessage(event.error === "not-allowed" ? "Microphone access was not granted. You can type a note instead." : "Voice input stopped. You can type a note instead.")
    recognition.onend = () => { setListening(false); setVoiceMessage((current) => current.startsWith("Listening") ? "Voice note ready to review." : current) }
    setListening(true)
    setVoiceMessage("Listening… You can stop at any time.")
    try { recognition.start() } catch { setListening(false); setVoiceMessage("Voice input could not start. You can type a note instead.") }
  }

  function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setLoginError("")
    if (!email.trim() || !password) { setLoginError("Enter an email and password to continue in the demo."); return }
    try {
      window.localStorage.setItem("lifeline-demo-session", "active")
      window.localStorage.setItem("lifeline-demo-role", role)
    } catch { /* A local demo session still works without storage. */ }
    setPassword("")
    navigate(dashboardPath(role), true)
  }

  async function sendWhatsAppLocalTest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setWhatsAppTestError("")
    setWhatsAppTestBusy(true)
    try {
      const result = await postJson<{ replyText: string }>("/api/whatsapp/local-message", { text: whatsappTestText })
      setWhatsAppTestReply(result.replyText)
      const inbox = await fetch("/api/whatsapp/inbox").then((response) => response.json() as Promise<{ count: number }>)
      setWhatsAppRequestCount(Number(inbox.count) || 0)
    } catch (testError) {
      setWhatsAppTestError(testError instanceof Error ? testError.message : "The local WhatsApp test could not be completed.")
    } finally {
      setWhatsAppTestBusy(false)
    }
  }

  const selectedFacility = request?.facilities.find((facility) => facility.id === request.selectedFacilityId)
  const selected = Boolean(selectedFacility)
  const connected = request ? ["connected", "in_transit", "received", "closed"].includes(request.status) : false
  const moving = request ? ["in_transit", "received", "closed"].includes(request.status) : false
  const received = request ? ["received", "closed"].includes(request.status) : false
  const isClosed = request?.status === "closed"
  const timeline = [
    { title: "Request captured", detail: "Resource and location recorded", complete: true, current: true },
    { title: "Availability checked", detail: "Receiver statuses generated for demo", complete: true, current: true },
    { title: "Option selected", detail: selectedFacility ? selectedFacility.name + " · demo receiver" : "Choose a confirmed option above", complete: selected, current: selected },
    { title: "Family connected", detail: connected ? "Demo connection completed" : "Ready after selection", complete: connected, current: selected && !connected },
    { title: "Transfer in progress", detail: moving ? "Demo transfer status updated" : "Ready after connection", complete: moving, current: connected && !moving },
    { title: "Patient received", detail: received ? "Marked received in demo" : "Update when ready", complete: received, current: moving && !received },
  ]

  return <>
    <a className="skip-link" href="#main">Skip to content</a>
    <header className="site-header">
      <a className="brand" href="/" onClick={(event) => { event.preventDefault(); navigate("/") }} aria-label="LifeLine AI home"><span className="brand-mark"><HeartPulse aria-hidden="true" /></span><span className="brand-name">LifeLine<span>AI</span></span></a>
      <nav className={"main-nav " + (menuOpen ? "is-open" : "")} aria-label="Main navigation">
        <a href="/" aria-current={page === "landing" ? "page" : undefined} onClick={(event) => { event.preventDefault(); navigate("/") }}>Home</a>
        <a href={dashboardPath(role)} aria-current={page === "dashboard" ? "page" : undefined} onClick={(event) => { event.preventDefault(); navigate(dashboardPath(role)) }}>Dashboard</a>
        <a href="/agents" aria-current={page === "agents" ? "page" : undefined} onClick={(event) => { event.preventDefault(); navigate("/agents") }}>Agentic system</a>
        <a href="/whatsapp" aria-current={page === "whatsapp" ? "page" : undefined} onClick={(event) => { event.preventDefault(); navigate("/whatsapp") }}>WhatsApp bot</a>
        <a className="nav-cta" href="/login" aria-current={page === "login" ? "page" : undefined} onClick={(event) => { event.preventDefault(); navigate("/login") }}>{page === "dashboard" || page === "agents" ? "Switch workspace" : "Sign in"} <ArrowUpRight size={16} /></a>
      </nav>
      <Button className="menu-toggle" variant="outline" size="icon" onClick={() => setMenuOpen((open) => !open)} aria-expanded={menuOpen} aria-label={menuOpen ? "Close menu" : "Open menu"}>{menuOpen ? <X /> : <Menu />}</Button>
    </header>

    <main id="main">
      {page === "landing" && <>
        <section className="hero landing-hero" id="top" aria-labelledby="hero-title">
                    <div className="hero-copy">
            <div className="eyebrow"><span className="eyebrow-dot" /> A SOCIETAL PROJECT PROTOTYPE</div>
            <h1 id="hero-title">Find the help<br />you need, <em>faster.</em></h1>
            <p className="hero-lede">One simple request. A coordinated search for an ICU bed, blood or oxygen. Built to take some of the pressure off families in an emergency.</p>
            <div className="hero-actions">
              <a className="button button-primary" href="/login" onClick={(event) => { event.preventDefault(); navigate("/login") }}>Try the demo <ArrowRight size={16} /></a>
              <a className="text-link" href="#how-it-works">See how it works <ArrowDown size={15} /></a>
            </div>
            <div className="hero-proof">
              <span className="proof-icon"><ShieldCheck size={16} /></span>
              <span>Designed around clear status, family choice and simulated data.</span>
            </div>
            <div className="hero-metrics" aria-label="Prototype overview">
              <div><strong>4</strong><span>cooperating agents</span></div><i />
              <div><strong>20</strong><span>simulated receivers</span></div><i />
              <div><strong>≤5 min</strong><span>shortlist project target</span></div>
            </div>
          </div>
          <Card className="landing-preview-card"><div className="landing-preview-header"><div><div className="card-kicker">AGENTIC SYSTEM</div><h2>One request, four coordinated steps</h2></div><Badge variant="outline" className="demo-chip"><span /> DEMO</Badge></div><div className="preview-request"><span className="preview-resource-icon"><HeartPulse /></span><span><strong>Emergency resource search</strong><small>ICU bed · location · urgency</small></span><Badge variant="outline" className="status-label status-confirmed">Ready</Badge></div><div className="preview-agent-list"><div><span>01</span><strong>Voice agent</strong><Check /></div><div><span>02</span><strong>Calling agent</strong><Check /></div><div><span>03</span><strong>Ranking agent</strong><Check /></div><div><span>04</span><strong>Coordination agent</strong><Activity /></div></div><Button variant="outline" className="preview-link" onClick={() => navigate("/agents")}>Explore the agent system <ArrowRight /></Button></Card>
        </section>
                <section className="workflow-section" id="how-it-works" aria-labelledby="workflow-title">
          <div className="section-heading"><div className="section-kicker">A CLEARER PATH FORWARD</div><h2 id="workflow-title">Four agents. One coordinated search.</h2><p>LifeLine AI brings the steps of an emergency resource search into one simple flow.</p></div>
          <div className="workflow-grid">
            <article className="workflow-step"><span className="step-index">01</span><span className="step-icon"><Mic /></span><h3>Voice agent</h3><p>Captures the resource, location and urgency in a short request.</p></article>
            <article className="workflow-step"><span className="step-index">02</span><span className="step-icon"><PhoneCall /></span><h3>Calling agent</h3><p>Checks receiver responses in parallel in the proposed system.</p></article>
            <article className="workflow-step"><span className="step-index">03</span><span className="step-icon"><Navigation /></span><h3>Ranking agent</h3><p>Orders confirmed options by the estimated distance or travel time.</p></article>
            <article className="workflow-step"><span className="step-index">04</span><span className="step-icon"><Activity /></span><h3>Coordination agent</h3><p>Connects the family with their selected option and tracks next steps.</p></article>
          </div>
        </section>

        <section className="about-section" id="about-demo">
          <div className="about-copy"><div className="section-kicker">BUILT FOR INCLUSION</div><h2>Less searching alone.<br /><em>More clarity at each step.</em></h2><p>Families can lose time contacting facilities one by one while availability details change. LifeLine AI explores a more coordinated approach to emergency resource discovery, with family choice at the center.</p>
            <div className="sdg-list" aria-label="Project alignment with Sustainable Development Goals">
              <div><strong>SDG 3.8</strong><span>Access to essential health services</span></div>
              <div><strong>SDG 9.5</strong><span>Build technology capacity</span></div>
              <div><strong>SDG 10.2</strong><span>Make access more inclusive</span></div>
            </div>
          </div>
          <div className="about-visual" aria-label="Coordinated network of demo receivers">
            <div className="orbit orbit-one" /><div className="orbit orbit-two" />
            <div className="network-line line-one" /><div className="network-line line-two" /><div className="network-line line-three" />
            <div className="network-center"><span className="brand-mark"><HeartPulse /></span></div>
            <div className="network-node node-top"><span>ICU</span><small>DEMO RECEIVER</small></div>
            <div className="network-node node-right"><span>Blood</span><small>DEMO RECEIVER</small></div>
            <div className="network-node node-bottom"><span>Oxygen</span><small>DEMO RECEIVER</small></div>
            <div className="network-label">One coordinated search</div>
          </div>
        </section>
      </>}

      {page === "login" && <section className="auth-page" aria-labelledby="login-title">
        <div className="auth-copy">
          <div className="eyebrow"><span className="eyebrow-dot" /> LIFEline AI DEMO</div>
          <h1>One platform.<br />The right tools for <em>you.</em></h1>
          <p>Choose your role to open a dashboard designed for the work you do. The demo button brings you here first, then your workspace opens after sign-in.</p>
          <div className="auth-points"><span><ShieldCheck /> Role-based workspace</span><span><Activity /> Traceable agent pipeline</span></div>
        </div>
        <Card className="auth-card role-auth-card">
          <div className="auth-card-mark"><HeartPulse /></div>
          <div className="card-kicker">STEP 1 · CHOOSE A ROLE</div>
          <h2 id="login-title">Your workspace</h2>
          <p className="auth-intro">Select how you’re using LifeLine AI. You can switch roles later.</p>
          <div className="role-grid" role="radiogroup" aria-label="Choose a demo workspace">
            {roles.map((item) => { const Icon = item.icon; return <Button key={item.id} type="button" variant="outline" role="radio" aria-checked={role === item.id} className={"role-option " + (role === item.id ? "is-selected" : "")} onClick={() => { setRole(item.id); setLoginError("") }}><span className="role-option-icon"><Icon /></span><span className="role-option-copy"><strong>{item.title}</strong><small>{item.description}</small></span><span className="role-radio"><span /></span></Button> })}
          </div>
          <div className="card-kicker auth-step-two">STEP 2 · DEMO SIGN-IN</div>
          <form onSubmit={signIn} noValidate>
            <div className="auth-fields"><label className="field-label" htmlFor="login-email">Email address<Input id="login-email" className="form-control" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" /></label>
              <label className="field-label" htmlFor="login-password">Password<Input id="login-password" className="form-control" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Any demo password" /></label></div>
            {loginError && <p className="form-error" role="alert">{loginError}</p>}
            <Button type="submit" className="button button-primary button-submit">Continue to {roleName(role)} dashboard <ArrowRight /></Button>
          </form>
          <div className="auth-divider"><span>OR</span></div>
          <Button type="button" variant="outline" className="button button-secondary guest-button" onClick={continueAsGuest}>Continue as guest</Button>
          <p className="auth-demo-note">Demo access only. Email and password are not sent or verified. Your selected role is saved on this device.</p>
        </Card>
      </section>}
      {page === "dashboard" && role === "hospital" && <HospitalDashboard inventory={inventory} setInventory={setInventory} accepted={portalAccepted} onAccept={acceptPortalRequest} onOpenAgents={() => navigate("/agents")} />}
      {page === "dashboard" && role === "donor" && <DonorDashboard accepted={portalAccepted} onAccept={acceptPortalRequest} onOpenAgents={() => navigate("/agents")} available={donorAvailable} setAvailable={setDonorAvailable} bloodGroup={donorBloodGroup} setBloodGroup={setDonorBloodGroup} />}
      {page === "dashboard" && role === "partner" && <PartnerDashboard accepted={portalAccepted} onAccept={acceptPortalRequest} onOpenAgents={() => navigate("/agents")} />}
      {page === "dashboard" && role === "family" && <>
        <section className="hero dashboard-hero" aria-labelledby="dashboard-title"><div className="dashboard-intro"><div className="eyebrow"><span className="eyebrow-dot" /> FAMILY WORKSPACE · DEMO DATA</div><h1 id="dashboard-title">A clearer next step, <em>together.</em></h1><p className="hero-lede">Start a resource search and keep responses, your selection and the transfer tracker together here.</p><div className="dashboard-shortcuts"><button type="button" onClick={() => navigate("/agents")}><Activity /><span><strong>Agentic system</strong><small>Inspect the four-step pipeline</small></span><ArrowRight /></button><div><ShieldCheck /><span><strong>Private demo flow</strong><small>Inputs stay in this local prototype</small></span></div></div></div>
          <Card className="request-card dashboard-request-card" id="request-panel">
            <div className="request-card-top">
              <div><div className="card-kicker">START HERE</div><h2>What do you need?</h2></div>
              <Badge variant="outline" className="demo-chip"><span /> DEMO</Badge>
            </div>
            <p className="request-intro">Share the basics. We’ll show you how a coordinated search could work.</p>
            <form onSubmit={submitRequest} noValidate>
              <fieldset className="resource-fieldset">
                <legend>Emergency resource</legend>
                <div className="resource-options" role="radiogroup" aria-label="Emergency resource">
                  <Button type="button" variant="outline" role="radio" aria-checked={resource === "icu"} className={"resource-option " + (resource === "icu" ? "is-selected" : "")} onClick={() => setResource("icu")}>
                    <span className="resource-icon"><Building2 /></span><span>ICU bed</span>
                  </Button>
                  <Button type="button" variant="outline" role="radio" aria-checked={resource === "blood"} className={"resource-option " + (resource === "blood" ? "is-selected" : "")} onClick={() => setResource("blood")}>
                    <span className="resource-icon"><Droplets /></span><span>Blood</span>
                  </Button>
                  <Button type="button" variant="outline" role="radio" aria-checked={resource === "oxygen"} className={"resource-option " + (resource === "oxygen" ? "is-selected" : "")} onClick={() => setResource("oxygen")}>
                    <span className="resource-icon"><Wind /></span><span>Oxygen</span>
                  </Button>
                </div>
              </fieldset>

              {resource === "blood" && <div className="form-row two-cols">
                <label className="field-label">Blood group
                  <Select value={bloodGroup} onValueChange={setBloodGroup}>
                    <SelectTrigger className="form-control" aria-label="Blood group"><SelectValue placeholder="Choose group" /></SelectTrigger>
                    <SelectContent>{["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((group) => <SelectItem key={group} value={group}>{group}</SelectItem>)}</SelectContent>
                  </Select>
                </label>
                <label className="field-label">Units needed
                  <Select value={units} onValueChange={setUnits}>
                    <SelectTrigger className="form-control" aria-label="Units needed"><SelectValue /></SelectTrigger>
                    <SelectContent>{[1, 2, 3, 4, 5, 6].map((unit) => <SelectItem key={unit} value={String(unit)}>{unit} {unit === 1 ? "unit" : "units"}</SelectItem>)}</SelectContent>
                  </Select>
                </label>
              </div>}

              <div className="form-row two-cols">
                <label className="field-label" htmlFor="city">City or town
                  <Input className="form-control" id="city" value={city} onChange={(event) => setCity(event.target.value)} maxLength={80} autoComplete="address-level2" placeholder="e.g. Bengaluru" />
                </label>
                <label className="field-label">When is it needed?
                  <Select value={urgency} onValueChange={(value) => setUrgency(value as Urgency)}>
                    <SelectTrigger className="form-control" aria-label="When is it needed?"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="critical">Right now</SelectItem>
                      <SelectItem value="urgent">As soon as possible</SelectItem>
                      <SelectItem value="soon">Planning ahead</SelectItem>
                    </SelectContent>
                  </Select>
                </label>
              </div>

              <label className="field-label form-row" htmlFor="note">Short note <span className="label-optional">OPTIONAL</span>
                <span className="note-wrap">
                  <Textarea className="form-control note-control" id="note" value={note} onChange={(event) => setNote(event.target.value.slice(0, 180))} maxLength={180} rows={2} placeholder="Anything else the search should know?" />
                  <Button className={"voice-button " + (listening ? "is-listening" : "")} type="button" variant="ghost" size="icon" aria-label="Dictate a short note" title="Dictate a short note" onClick={startVoiceInput}><Mic /></Button>
                </span>
              </label>
              {voiceMessage && <p className="voice-status" aria-live="polite">{voiceMessage}</p>}
              <p className="privacy-note">Avoid names or personal identifiers. A configured Gemini key sends request details for a short summary.<span>{geminiConfigured ? "Gemini summary enabled" : localMode ? "Local demo mode" : "Gemini key not set"}</span></p>
              {error && <p className="form-error" role="alert">{error}</p>}
              <Button type="submit" disabled={busy} className="button button-primary button-submit">
                <span>{busy ? "Running demo search…" : "Find demo resources"}</span>
                {busy ? <Activity className="animate-pulse" /> : <ArrowRight />}
              </Button>
            </form>
          </Card>
        </section>
        <section className="safety-banner" aria-label="Important prototype notice"><span className="safety-symbol">i</span><p><strong>Prototype only.</strong> No real facility is contacted. Availability, distances and transfer updates are simulated. For an active emergency, contact your local emergency service or a nearby hospital directly.</p><span className="safety-tag">STUDENT PROJECT</span></section>
                {request && <section className="workspace-section" id="workspace" aria-live="polite">
          <div className="workspace-heading">
            <div><div className="section-kicker">YOUR SEARCH</div><h2>{resourceLabel(request.input.resource)} search · {request.input.city}</h2>
              <p>{resourceLabel(request.input.resource)}{request.input.resource === "blood" ? " · " + request.input.units + " unit" + (request.input.units === 1 ? "" : "s") + " · " + request.input.bloodGroup : ""} · {urgencyLabel(request.input.urgency)} · {request.summary}</p>
            </div>
            <Button variant="outline" className="button button-secondary" onClick={resetSearch}>Start another search</Button>
          </div>
          {localMode && <p className="local-mode-note" role="status">The server is unavailable, so this search is running in browser-only demo mode.</p>}



          <div className="results-layout">
            <Card className="results-main">
              <div className="results-toolbar">
                <div><h3>Facility responses</h3><p>{request.facilities.length} simulated receivers · no real calls placed</p></div>
                <label className="sort-control">Sort by
                  <Select value={sort} onValueChange={(value) => setSort(value as "distance" | "time")}>
                    <SelectTrigger className="form-control compact-control" aria-label="Sort facility responses"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="distance">Distance</SelectItem><SelectItem value="time">Travel time</SelectItem></SelectContent>
                  </Select>
                </label>
              </div>
              <Tabs value={filter} onValueChange={(value) => setFilter(value as Filter)}>
                <TabsList variant="line" className="result-tabs" aria-label="Filter facility responses">
                  <TabsTrigger className={"result-tab " + (filter === "all" ? "is-active" : "")} value="all">All <span>{counts.all}</span></TabsTrigger>
                  <TabsTrigger className={"result-tab " + (filter === "confirmed" ? "is-active" : "")} value="confirmed">Confirmed <span>{counts.confirmed}</span></TabsTrigger>
                  <TabsTrigger className={"result-tab " + (filter === "unavailable" ? "is-active" : "")} value="unavailable">Unavailable <span>{counts.unavailable}</span></TabsTrigger>
                  <TabsTrigger className={"result-tab " + (filter === "no_response" ? "is-active" : "")} value="no_response">No response <span>{counts.no_response}</span></TabsTrigger>
                </TabsList>
              </Tabs>
              <div className="facility-list">
                {sortedFacilities.length === 0 && <div className="empty-results">No demo receivers match this filter.</div>}
                {sortedFacilities.map((facility) => {
                  const chosen = facility.id === request.selectedFacilityId
                  return <article className="facility-row" key={facility.id}>
                    <div className="facility-info">
                      <span className="facility-avatar"><Building2 /></span>
                      <div><h4>{facility.name}</h4><p>{facility.area}</p>
                        <p>{facility.status === "confirmed" ? facility.resourceLabel + " · " + (facility.bloodGroup || "availability confirmed in demo") : "Generated receiver status for this prototype"}</p>
                      </div>
                    </div>
                    <div className="facility-meta">
                      <div className="facility-distance"><span><strong>{facility.distanceKm.toFixed(1)} km</strong><br />demo distance</span><span><strong>{facility.travelMinutes} min</strong><br />demo estimate</span></div>
                      <Badge variant="outline" className={"status-label status-" + facility.status}>{statusLabels[facility.status]}</Badge>
                      {facility.status === "confirmed" && <Button type="button" variant="outline" className="choose-button" disabled={chosen || busy} onClick={() => advance("select", facility.id)}>{chosen ? "Selected" : "Choose option"}</Button>}
                    </div>
                  </article>
                })}
              </div>
            </Card>

            <Card className="tracking-card" id="tracking-card">
              <div className="tracking-heading">
                <div className="tracking-icon"><Activity /></div>
                <div><h3>Transfer tracker</h3><span>{request.status === "search_complete" ? "Waiting for your choice" : request.status === "selected" ? "Demo receiver selected" : request.status === "connected" ? "Connection simulated" : request.status === "in_transit" ? "Transfer in progress · demo" : request.status === "received" ? "Marked received · demo" : "Demo request closed"}</span></div>
              </div>
              <div className="tracking-steps">
                {timeline.map((step) => <div className={"tracking-step " + (step.complete ? "is-done" : step.current ? "is-current" : "")} key={step.title}>
                  <span className="tracking-dot" aria-hidden="true">{step.complete ? <Check size={10} /> : <Circle size={10} />}</span>
                  <span><strong>{step.title}</strong><small>{step.detail}</small></span>
                </div>)}
              </div>
              <div className="transfer-actions">
                {request.status === "selected" && <Button className="button button-primary" disabled={busy} onClick={() => advance("connect")}>Simulate family connection</Button>}
                {request.status === "connected" && <><Button className="button button-primary" disabled={busy} onClick={() => advance("dispatch")}>Mark transfer in progress</Button><Button variant="outline" className="button button-secondary" disabled={busy} onClick={() => advance("close")}>Close demo request</Button></>}
                {request.status === "in_transit" && <><Button className="button button-primary" disabled={busy} onClick={() => advance("received")}>Mark patient received</Button><Button variant="outline" className="button button-secondary" disabled={busy} onClick={() => advance("close")}>Close demo request</Button></>}
                {request.status === "received" && <Button variant="outline" className="button button-secondary" disabled={busy} onClick={() => advance("close")}>Close demo request</Button>}
                {isClosed && <p className="closed-note">This demo flow is complete.</p>}
                {!selected && !isClosed && <p className="tracking-hint">Choose a confirmed demo option to continue the tracker.</p>}
              </div>
              {error && <p className="form-error" role="alert">{error}</p>}
              <p className="tracking-disclaimer">This tracker demonstrates the proposed workflow. It does not contact a facility or ambulance service.</p>
            </Card>
          </div>
          <p className="results-footnote"><span>ⓘ</span> Demo estimates use generated values and do not represent real-world availability or travel time.</p>
        </section>}
      </>}

      {page === "agents" && <AgenticSystemPage request={request} openDashboard={() => navigate(dashboardPath(role))} />}

      {page === "whatsapp" && <section className="page-shell whatsapp-page" aria-labelledby="whatsapp-title">
        <div className="page-heading-row"><div><div className="section-kicker">MESSAGING INTEGRATION</div><h1 id="whatsapp-title">WhatsApp assistant</h1><p>Incoming messages enter the same request pipeline as dashboard searches. Voice notes are transcribed, confirmed by the sender, and then routed through LangGraph.</p></div><Badge variant="outline" className={whatsappStatus?.configured ? "status-label status-confirmed" : "status-label status-unavailable"}>{whatsappStatus?.configured ? "Connected" : "Setup required"}</Badge></div>
        <div className="whatsapp-overview-grid"><Card className="whatsapp-status-card"><div className="portal-panel-heading"><div><div className="section-kicker">CONNECTION STATUS</div><h2>{whatsappStatus?.configured ? "WhatsApp Cloud API is ready" : "Connect a Meta WhatsApp number"}</h2></div><span className={"whatsapp-status-dot " + (whatsappStatus?.configured ? "is-ready" : "")} /></div><p className="panel-intro">{whatsappStatus?.configured ? "Text messaging is ready for the configured public webhook." : "The webhook and message handler are in place. Add Meta credentials and a public HTTPS URL to receive live WhatsApp messages."}</p><div className="whatsapp-readiness"><div><span className={whatsappStatus?.textReady ? "readiness-check is-ready" : "readiness-check"}>{whatsappStatus?.textReady ? <Check /> : "1"}</span><span><strong>Text chat</strong><small>{whatsappStatus?.textReady ? "Ready" : "Waiting for Meta setup"}</small></span></div><div><span className={whatsappStatus?.voiceReady ? "readiness-check is-ready" : "readiness-check"}>{whatsappStatus?.voiceReady ? <Check /> : "2"}</span><span><strong>Voice notes</strong><small>{whatsappStatus?.voiceReady ? "Transcription enabled" : "Needs WhatsApp setup and Gemini key"}</small></span></div><div><span className={whatsappRequestCount > 0 ? "readiness-check is-ready" : "readiness-check"}>{whatsappRequestCount > 0 ? <Check /> : "3"}</span><span><strong>Requests in LifeLine</strong><small>{whatsappRequestCount} WhatsApp request{whatsappRequestCount === 1 ? "" : "s"} in this server session</small></span></div></div></Card>
          <Card className="whatsapp-setup-card"><div className="section-kicker">SERVER CONFIGURATION</div><h2>Connect your business number</h2><p className="panel-intro">Keep secrets on the server. Never paste access tokens into the browser or chat.</p>{whatsappStatus?.missing.length ? <div className="missing-credentials"><strong>Still needed in local .env</strong>{whatsappStatus.missing.map((item) => <code key={item}>{item}</code>)}</div> : <div className="whatsapp-connected-note"><Check /> All required WhatsApp settings are present.</div>}<div className="webhook-address"><small>WEBHOOK CALLBACK</small><code>{whatsappStatus?.webhookUrl || "https://your-public-domain/api/whatsapp/webhook"}</code><span>Meta requires a public HTTPS endpoint. Set PUBLIC_APP_URL to the domain that forwards to this server.</span></div><div className="webhook-address"><small>VERIFY PATH</small><code>{whatsappStatus?.webhookPath || "/api/whatsapp/webhook"}</code><span>Subscribe the WhatsApp Business Account to the <strong>messages</strong> webhook field.</span></div><div className="whatsapp-prerequisite"><ShieldCheck /><span><strong>Voice transcription</strong><small>Gemini stays optional for text. Add GEMINI_API_KEY on the server to transcribe incoming voice notes.</small></span></div></Card></div>
        {whatsappStatus?.localTestAvailable && <Card className="whatsapp-test-card"><div className="whatsapp-test-heading"><div><div className="section-kicker">LOCAL TEST · NO PHONE NUMBER NEEDED</div><h2>Try the conversation flow</h2><p>This uses the same WhatsApp message handler and LangGraph request pipeline without contacting Meta.</p></div><Badge variant="outline" className="demo-chip"><span /> LOCAL</Badge></div><form className="whatsapp-test-form" onSubmit={sendWhatsAppLocalTest}><Input aria-label="Test message" className="form-control" value={whatsappTestText} onChange={(event) => setWhatsAppTestText(event.target.value)} placeholder="ICU in Bengaluru" maxLength={1000} /><Button type="submit" className="button button-primary" disabled={whatsappTestBusy || !whatsappTestText.trim()}>{whatsappTestBusy ? "Sending…" : "Send test message"} <ArrowRight /></Button></form>{whatsappTestReply && <div className="whatsapp-test-reply" role="status"><span>BOT REPLY</span><p>{whatsappTestReply}</p></div>}{whatsappTestError && <p className="form-error" role="alert">{whatsappTestError}</p>}<p className="portal-footnote">Try “ICU in Bengaluru”, then send “YES” to create a demo request and confirm the request count above.</p></Card>}
      </section>}
    </main>

    <footer className="site-footer"><a className="brand brand-footer" href="/" onClick={(event) => { event.preventDefault(); navigate("/") }}><span className="brand-mark"><HeartPulse /></span><span className="brand-name">LifeLine<span>AI</span></span></a><p>A societal project prototype by the CSE team at BMSIT&amp;M.</p><a className="footer-top" href="/" onClick={(event) => { event.preventDefault(); navigate("/") }}>Back to home ↑</a></footer>
  </>
}

export default App
