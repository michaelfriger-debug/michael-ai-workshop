// All mock data lives here. Replace these exports with real API calls later.
// Shapes follow docs/MIGRATION_REPORT.md.

export type AgentStatus = "online" | "offline" | "busy";

export interface Agent {
  id: "hermes" | "openclaw";
  name: string;
  short: string;
  status: AgentStatus;
  defaultModel: string;
}

export interface Model {
  id: string;
  label: string;
  provider: "Hermes" | "OpenRouter" | "OpenClaw";
}

export interface Attachment {
  id: string;
  name: string;
  size?: string | number;
  type?: string;
}

export interface Message {
  role: "user" | "assistant";
  content: string;
  author?: string;
  model?: string;
  attachments?: Attachment[] | undefined;
  error?: string;
  createdAt?: number;
}

export interface Chat {
  id: string;
  title: string;
  agentId?: Agent["id"];
  workspaceId?: string;
  model: string;
  meta: string;
  messages: Message[];
  createdAt: number;
}

export interface WorkspaceFile {
  id: string;
  name: string;
  size: string;
  kind: "sql" | "pdf" | "image" | "doc";
}

export interface ScheduledTask {
  id: string;
  name: string;
  instructions: string;
  schedule: string;
  nextRunAt: string;
  enabled: boolean;
}

export interface Prompt {
  id: string;
  title: string;
  body: string;
}

export interface ResultItem {
  id: string;
  title: string;
  summary: string;
  at: string;
}

export interface ActivityItem {
  id: string;
  text: string;
  at: string;
}

export interface ContentPost {
  id: string;
  publicId: string;
  text: string;
  labels: string[];
  status: "draft" | "scheduled" | "published";
  timing: "immediate" | "scheduled";
  scheduledAt?: string;
  raw?: Record<string, unknown>;
}

export interface DiscoveredGroup {
  id: string;
  name: string;
  members: string;
  status: "pending" | "approved" | "rejected";
}

export interface WorkspaceAgent {
  id: string;
  name: string;
  description: string;
  model: string;
  instructions: string;
  connections: { id: string; name: string; type: string; status?: string }[];
  contentQueue: ContentPost[];
  schedule: { days: number[]; time: string; enabled: boolean; frequency?: string; timezone?: string };
  tools: { id: string; name: string; enabled: boolean }[];
  discoveredGroups: DiscoveredGroup[];
  lastRun: string;
}

export interface Workspace {
  id: string;
  name: string;
  subtitle: string;
  instructions: string;
  defaultAgent: Agent["id"];
  files: WorkspaceFile[];
  agents: WorkspaceAgent[];
  tasks: ScheduledTask[];
  prompts: Prompt[];
  results: ResultItem[];
  activity: ActivityItem[];
  memory: string[];
}

export const agents: Agent[] = [
  { id: "hermes", name: "Hermes Agent", short: "Hermes", status: "online", defaultModel: "hermes-agent" },
  { id: "openclaw", name: "OpenClaw Agent", short: "OpenClaw", status: "online", defaultModel: "openclaw:openrouter/openai/gpt-5.6-luna" },
];

export const models: Model[] = [
  { id: "hermes-agent", label: "Hermes Agent", provider: "Hermes" },
  { id: "anthropic/claude-sonnet", label: "Claude Sonnet", provider: "OpenRouter" },
  { id: "openai/gpt-5", label: "GPT-5", provider: "OpenRouter" },
  { id: "google/gemini-3.6-flash", label: "Gemini Flash", provider: "OpenRouter" },
  { id: "openclaw:main", label: "OpenClaw", provider: "OpenClaw" },
  { id: "openclaw:openrouter/openai/gpt-5.6-luna", label: "OpenClaw · GPT-5.6 Luna", provider: "OpenClaw" },
];

export const defaultModel = "anthropic/claude-sonnet";

const servicesAnswer =
  "שלושה שירותים פעילים:\n\n```text\nmichael-ai.service    active\nhermes-gateway        active\nopenclaw-gateway      active\n```";

export const chats: Chat[] = [
  {
    id: "c1",
    title: "בדיקת שרת Caddy",
    agentId: "openclaw",
    model: "anthropic/claude-sonnet",
    meta: "היום · OpenClaw",
    createdAt: Date.now(),
    messages: [
      { role: "user", content: "תבדוק איזה שירותים רצים על ה־VPS" },
      { role: "assistant", author: "Henry", content: servicesAnswer },
      { role: "user", content: "ומה מצב הזיכרון?", attachments: [{ id: "a1", name: "logs.txt", size: "4KB" }] },
      { role: "assistant", content: "", error: "ה־Gateway לא הגיב תוך 60 שניות" },
    ],
  },
  {
    id: "c2",
    title: "רעיונות לדירה 404",
    model: "openai/gpt-5",
    meta: "אתמול · GPT-5",
    createdAt: Date.now() - 864e5,
    messages: [
      { role: "user", content: "תן לי 3 רעיונות לעיצוב סלון קטן" },
      {
        role: "assistant",
        content:
          "**שלושה רעיונות:**\n\n1. מראה גדולה מול החלון\n2. ספה בצבע בהיר עם רגליים חשופות\n3. מדפים צפים במקום ספרייה\n\n> טיפ: תאורה חמה עושה הבדל גדול.",
      },
    ],
  },
  {
    id: "c3",
    title: "סקריפט סורק מניות",
    agentId: "hermes",
    model: "hermes-agent",
    meta: "לפני 4 ימים · Hermes",
    createdAt: Date.now() - 4 * 864e5,
    messages: [
      { role: "user", content: "תכתוב סקריפט פייתון שמושך מחיר BTC" },
      {
        role: "assistant",
        author: "Hermes",
        content:
          "הנה סקריפט קצר:\n\n```python\nimport requests\n\nr = requests.get(\"https://api.binance.com/api/v3/ticker/price\", params={\"symbol\": \"BTCUSDT\"})\nprint(r.json()[\"price\"])\n```\n\nמריצים עם `python btc.py`.",
      },
    ],
  },
];

const wsChats: Chat[] = [
  { id: "w1c1", title: "תיקון מסך נהגים", workspaceId: "droppy", model: "openclaw:main", meta: "היום · OpenClaw", createdAt: Date.now(), messages: [{ role: "user", content: "המסך של הנהגים לא נטען" }, { role: "assistant", author: "OpenClaw", content: "בדקתי — חסר `driver_id` בשאילתה. תיקנתי ב־`DriversPage.tsx`." }] },
  { id: "w1c2", title: "מבנה טבלת הזמנות", workspaceId: "droppy", model: "anthropic/claude-sonnet", meta: "אתמול · Claude Sonnet", createdAt: Date.now() - 864e5, messages: [{ role: "user", content: "תציע מבנה לטבלת orders" }, { role: "assistant", content: "```sql\ncreate table orders (\n  id uuid primary key,\n  customer_id uuid not null,\n  status text default 'new',\n  created_at timestamptz default now()\n);\n```" }] },
  { id: "w1c3", title: "חיבור WhatsApp", workspaceId: "droppy", model: "hermes-agent", meta: "לפני 3 ימים · Hermes", createdAt: Date.now() - 3 * 864e5, messages: [{ role: "user", content: "איך מחברים WhatsApp?" }, { role: "assistant", author: "Hermes", content: "דרך WhatsApp Business API. צריך מספר מאומת ו־token." }] },
];

export const workspaceChats = wsChats;

export const workspaces: Workspace[] = [
  {
    id: "droppy",
    name: "Droppy",
    subtitle: "מערכת ניהול משלוחים · droppy.co.il",
    instructions: "ענה בעברית. הפרויקט בנוי ב־React ו־Supabase. תן קבצים מלאים עם נתיב.",
    defaultAgent: "openclaw",
    files: [
      { id: "f1", name: "schema.sql", size: "12KB", kind: "sql" },
      { id: "f2", name: "אפיון.pdf", size: "340KB", kind: "pdf" },
      { id: "f3", name: "logo.png", size: "48KB", kind: "image" },
    ],
    agents: [
      {
        id: "ag1",
        name: "מפרסם קבוצות פייסבוק",
        description: "מפרסם פוסטים על Droppy בקבוצות שאושרו",
        model: "hermes-agent",
        instructions: "פרסם בטון ידידותי, לא יותר מפוסט אחד לקבוצה ביום.",
        connections: [{ id: "cn1", name: "Facebook (דפדפן מחובר)", type: "facebook" }, { id: "cn2", name: "Telegram התראות", type: "telegram" }],
        contentQueue: [
          { id: "p1", publicId: "drp-001", text: "מחפשים שליחויות מהירות בתל אביב? 🚚", labels: ["תל אביב", "שיווק"], status: "scheduled", timing: "scheduled", scheduledAt: "2026-11-01 09:00" },
          { id: "p2", publicId: "drp-002", text: "Droppy — משלוח עד הבית תוך שעתיים.", labels: ["כללי"], status: "draft", timing: "immediate" },
        ],
        schedule: { days: [0, 2, 4], time: "09:00", enabled: true },
        tools: [{ id: "t1", name: "חיפוש ברשת", enabled: true }, { id: "t2", name: "חיפוש X", enabled: false }, { id: "t3", name: "אימות קישורים", enabled: true }],
        discoveredGroups: [
          { id: "g1", name: "שליחויות ומשלוחים בישראל", members: "12K", status: "pending" },
          { id: "g2", name: "עסקים קטנים תל אביב", members: "38K", status: "approved" },
          { id: "g3", name: "יד שנייה מרכז", members: "90K", status: "rejected" },
        ],
        lastRun: "היום 09:02",
      },
    ],
    tasks: [
      { id: "t1", name: "דוח הזמנות יומי", instructions: "סכם את ההזמנות של אתמול", schedule: "יומי · 08:00", nextRunAt: "מחר 08:00", enabled: true },
      { id: "t2", name: "בדיקת גיבוי", instructions: "וודא שהגיבוי רץ", schedule: "שבועי · ראשון 03:00", nextRunAt: "ראשון 03:00", enabled: false },
    ],
    prompts: [
      { id: "pr1", title: "סקירת קוד", body: "עבור על הקוד ומצא באגים, החזר רשימה ממוספרת." },
      { id: "pr2", title: "כתיבת פוסט", body: "כתוב פוסט שיווקי קצר על Droppy." },
    ],
    results: [{ id: "r1", title: "דוח הזמנות 30/10", summary: "142 הזמנות, 3 בוטלו", at: "היום 08:01" }],
    activity: [
      { id: "ac1", text: "הסוכן 'מפרסם קבוצות' פרסם ב־2 קבוצות", at: "היום 09:02" },
      { id: "ac2", text: "הועלה קובץ schema.sql", at: "אתמול" },
    ],
    memory: ["המשתמש מעדיף תשובות בעברית", "הפרויקט על Supabase"],
  },
  {
    id: "nightly",
    name: "Nightly",
    subtitle: "משימות לילה אוטומטיות",
    instructions: "הרץ בדיקות לילה ודווח רק על כשלונות.",
    defaultAgent: "hermes",
    files: [],
    agents: [],
    tasks: [{ id: "t3", name: "סריקת לוגים", instructions: "חפש שגיאות בלוגים", schedule: "יומי · 02:00", nextRunAt: "הלילה 02:00", enabled: true }],
    prompts: [],
    results: [],
    activity: [],
    memory: [],
  },
  {
    id: "ivrit4ru",
    name: "ivrit4ru",
    subtitle: "אתר ללימוד עברית לדוברי רוסית",
    instructions: "ענה ברוסית ובעברית.",
    defaultAgent: "openclaw",
    files: [],
    agents: [],
    tasks: [],
    prompts: [],
    results: [],
    activity: [],
    memory: [],
  },
];

export const settings = {
  defaultModel: "hermes-agent",
  browserHealth: { ok: true, version: "Chrome/131.0 (CDP 127.0.0.1:9222)" },
  facebookSession: "LOGGED_IN" as "LOGGED_IN" | "LOGIN_REQUIRED" | "CHECKPOINT" | "UNKNOWN",
};

export function findChat(id: string): Chat | undefined {
  return [...chats, ...wsChats].find((c) => c.id === id);
}
export function findWorkspace(id: string) {
  return workspaces.find((w) => w.id === id);
}
export function modelLabel(id: string) {
  const m = models.find((x) => x.id === id);
  return m ? `${m.label} · ${m.provider}` : id;
}

// Simulated reply for the mock composer (no network).
export function mockReply(text: string): Message {
  if (text.includes("שגיאה")) return { role: "assistant", content: "", error: "אין תגובה מהשרת" };
  return { role: "assistant", content: `קיבלתי: **${text}**\n\nזו תשובת דמו — עוד אין חיבור לשרת.` };
}
