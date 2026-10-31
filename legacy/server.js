const http = require("http");
const fs = require("fs");
const { execFile } = require("child_process");
const path = require("path");
const { PDFParse } = require("pdf-parse");
const mammoth = require("mammoth");
const XLSX = require("xlsx");

const HOST = "172.17.0.1";
const PORT = 3001;

const HERMES_URL = "http://127.0.0.1:8642/v1/chat/completions";
const API_KEY = process.env.HERMES_API_KEY;

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;

const DATA_DIR = path.join(__dirname, "data");
const PROMPTS_FILE = path.join(DATA_DIR, "prompts.json");
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
const CHAT_UPLOADS_DIR = path.join(DATA_DIR, "chat-uploads");

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(CHAT_UPLOADS_DIR, { recursive: true });

async function extractFileText(filePath, contentType, originalName) {
  const ext = path.extname(originalName || filePath).toLowerCase();

  // Plain text formats
  if (
    ["text/plain", "text/markdown", "text/csv", "application/json"].includes(contentType) ||
    [".txt", ".md", ".csv", ".json"].includes(ext)
  ) {
    return fs.readFileSync(filePath, "utf8");
  }

  // PDF
  if (contentType === "application/pdf" || ext === ".pdf") {
    const buffer = fs.readFileSync(filePath);

    const parser = new PDFParse({
      data: buffer
    });

    try {
      const result = await parser.getText();
      return String(result?.text || "").trim();
    } finally {
      await parser.destroy();
    }
  }

  // DOCX
  if (
    contentType ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    ext === ".docx"
  ) {
    const result = await mammoth.extractRawText({
      path: filePath
    });

    return String(result?.value || "").trim();
  }

  // XLSX / XLS
  if (
    contentType ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    contentType === "application/vnd.ms-excel" ||
    ext === ".xlsx" ||
    ext === ".xls"
  ) {
    const workbook = XLSX.readFile(filePath);

    const parts = [];

    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];

      const csv = XLSX.utils.sheet_to_csv(sheet);

      parts.push(
        "=== Sheet: " + sheetName + " ===\n" + csv
      );
    }

    return parts.join("\n\n").trim();
  }

  throw new Error(
    "Unsupported document type: " +
    (contentType || ext || "unknown")
  );
}

function readPromptLibrary() {
  try {
    const data = JSON.parse(
      fs.readFileSync(PROMPTS_FILE, "utf8")
    );

    const cutoff = Date.now() - (24 * 60 * 60 * 1000);
    let changed = false;

    if (Array.isArray(data.workspaces)) {
      data.workspaces.forEach(workspace => {
        if (!Array.isArray(workspace.results)) {
          return;
        }

        const before = workspace.results.length;

        workspace.results = workspace.results.filter(result => {
          const createdAt = Number(result.createdAt);

          if (!Number.isFinite(createdAt)) {
            return true;
          }

          return createdAt >= cutoff;
        });

        if (workspace.results.length !== before) {
          changed = true;
        }
      });
    }

    if (changed) {
      writePromptLibrary(data);
      console.log("Expired Results older than 24 hours removed");
    }

    return data;

  } catch (err) {
    console.error("Failed to read prompt library:", err);
    return { workspaces: [] };
  }
}

function writePromptLibrary(data) {
  fs.writeFileSync(
    PROMPTS_FILE,
    JSON.stringify(data, null, 2),
    "utf8"
  );
}




function buildCurrentTimeMessage() {
  const now = new Date();

  const formatted = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZoneName: "short"
  }).format(now);

  return {
    role: "system",
    content:
      "Current date and time in Israel (Asia/Jerusalem): " +
      formatted +
      ". Use this value for questions involving the current time, today, tonight, tomorrow, yesterday, relative dates, or whether something has already happened. Do not guess the current time."
  };
}

function buildSmartContext(messages, options = {}) {
  const list = Array.isArray(messages) ? messages : [];

  const maxMessages = Number(options.maxMessages || 12);
  const maxChars = Number(options.maxChars || 18000);

  const normalized = list
    .filter(message =>
      message &&
      ["system", "user", "assistant"].includes(message.role) &&
      typeof message.content === "string"
    )
    .map(message => ({
      role: message.role,
      content: message.content
    }));

  const systemMessages = normalized.filter(
    message => message.role === "system"
  );

  const conversationMessages = normalized.filter(
    message => message.role !== "system"
  );

  const selected = [];
  let totalChars = 0;

  for (
    let i = conversationMessages.length - 1;
    i >= 0 && selected.length < maxMessages;
    i--
  ) {
    const message = conversationMessages[i];
    const size = message.content.length;

    if (
      selected.length > 0 &&
      totalChars + size > maxChars
    ) {
      break;
    }

    selected.unshift(message);
    totalChars += size;
  }

  const result = [
    ...systemMessages,
    ...selected
  ];

  console.log("SMART CONTEXT:", {
    originalMessages: normalized.length,
    selectedMessages: result.length,
    selectedChars: result.reduce(
      (sum, message) => sum + message.content.length,
      0
    )
  });

  return result;
}

function buildWorkspaceMemoryMessage(workspace) {
  if (!workspace || !workspace.memory) {
    return null;
  }

  const memory = workspace.memory;
  const sections = [];

  if (typeof memory.summary === "string" && memory.summary.trim()) {
    sections.push("Project summary:\n" + memory.summary.trim());
  }

  if (Array.isArray(memory.facts) && memory.facts.length) {
    sections.push(
      "Known facts:\n" +
      memory.facts.map(item => "- " + String(item)).join("\n")
    );
  }

  if (Array.isArray(memory.decisions) && memory.decisions.length) {
    sections.push(
      "Previous decisions:\n" +
      memory.decisions.map(item => "- " + String(item)).join("\n")
    );
  }

  if (Array.isArray(memory.todos) && memory.todos.length) {
    sections.push(
      "Open tasks:\n" +
      memory.todos.map(item => "- " + String(item)).join("\n")
    );
  }

  if (!sections.length) {
    return null;
  }

  return {
    role: "system",
    content:
      "The following is persistent memory for the current Michael AI workspace. " +
      "Use it as background context when relevant. Do not claim that the user said " +
      "something in the current conversation merely because it appears in memory. " +
      "Do not mix this information with other workspaces.\n\n" +
      sections.join("\n\n")
  };
}



function searchWorkspaceContext(workspace, query, limit = 12) {
  if (!workspace) {
    return [];
  }

  const text = String(query || "").toLocaleLowerCase();

  let terms = text
    .replace(/@[^\s]+/g, " ")
    .split(/\s+/)
    .map(term =>
      term
        .trim()
        .toLocaleLowerCase()
        .replace(/^[^a-zA-Z0-9א-ת]+|[^a-zA-Z0-9א-ת]+$/g, "")
    )
    .filter(term => term.length >= 2);

  const synonymMap = {
    "פייסבוק": ["facebook"],
    "facebook": ["פייסבוק"],
    "פרסום": ["publish", "publishing", "post"],
    "פוסט": ["post", "publish"],
    "קבוצה": ["group"],
    "קבוצות": ["group", "groups"],
    "משימה": ["task"],
    "משימות": ["task", "tasks"],
    "סוכן": ["agent"],
    "סוכנים": ["agent", "agents"]
  };

  const expandedTerms = new Set(terms);

  for (const term of terms) {
    const variants = new Set([term]);

    if (/^[א-ת]+$/.test(term) && term.length >= 5) {
      if ("בלמהו".includes(term[0])) {
        variants.add(term.slice(1));
      }
    }

    for (const variant of variants) {
      expandedTerms.add(variant);

      for (const synonym of synonymMap[variant] || []) {
        expandedTerms.add(synonym);
      }
    }
  }

  terms = [...expandedTerms];

  console.log("WORKSPACE SEARCH TERMS:", terms);

  const candidates = [];

  function addCandidate(section, value, metadata = {}) {
    if (value === null || value === undefined) {
      return;
    }

    const content =
      typeof value === "string"
        ? value
        : JSON.stringify(value);

    if (!content.trim()) {
      return;
    }

    const lower = content.toLocaleLowerCase();

    let score = 0;

    for (const term of terms) {
      if (lower.includes(term)) {
        score += 1;
      }
    }

    candidates.push({
      section,
      content,
      score,
      ...metadata
    });
  }

  const memory = workspace.memory || {};

  addCandidate("memory.summary", memory.summary);

  for (const fact of memory.facts || []) {
    addCandidate("memory.facts", fact);
  }

  for (const decision of memory.decisions || []) {
    addCandidate("memory.decisions", decision);
  }

  for (const todo of memory.todos || []) {
    addCandidate("memory.todos", todo);
  }

  for (const task of workspace.tasks || []) {
    addCandidate("tasks", task, {
      id: task.id,
      name: task.name
    });
  }

  for (const result of workspace.results || []) {
    addCandidate("results", result, {
      id: result.id,
      name: result.agentName || result.publicId
    });
  }

  for (const activity of workspace.activity || []) {
    addCandidate("activity", activity, {
      id: activity.id,
      name: activity.name
    });
  }

  for (const chat of workspace.chats || []) {
    for (const message of chat.messages || []) {
      addCandidate("chats", message.content, {
        id: chat.id,
        name: chat.title,
        role: message.role
      });
    }
  }

  return candidates
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}


function buildMentionSearchMessage(workspaces, query) {
  if (!Array.isArray(workspaces) || !workspaces.length) {
    return null;
  }

  const sections = [];

  for (const workspace of workspaces) {
    const results = searchWorkspaceContext(workspace, query, 8);

    if (!results.length) {
      continue;
    }

    const items = results.map((item, index) => {
      let content = String(item.content || "");

      if (content.length > 2500) {
        content = content.slice(0, 2500) + "...";
      }

      return [
        "[" + (index + 1) + "]",
        "Source: " + item.section,
        item.name ? "Name: " + item.name : null,
        "Content: " + content
      ].filter(Boolean).join("\n");
    });

    sections.push(
      "WORKSPACE: " + workspace.name + "\n" +
      items.join("\n\n")
    );
  }

  if (!sections.length) {
    return null;
  }

  return {
    role: "system",
    content:
      "The user explicitly referenced the following Michael AI workspaces using @mentions. " +
      "The information below was retrieved from those workspaces for the current question. " +
      "Use it when relevant. Keep information from each workspace separate. " +
      "Prefer this retrieved project information over assumptions or unrelated external information. " +
      "If the retrieved information does not answer the question, say that the project data does not contain enough information. " +
      "Do not claim that workspace data came from the current conversation.\n\n" +
      sections.join("\n\n---\n\n")
  };
}

function findMentionedWorkspaces(messages) {
  if (!Array.isArray(messages)) {
    return [];
  }

  const lastUserMessage = [...messages]
    .reverse()
    .find(message => message && message.role === "user");

  if (!lastUserMessage) {
    return [];
  }

  const text = String(lastUserMessage.content || "");

  if (!text.includes("@")) {
    return [];
  }

  const library = readPromptLibrary();
  const workspaces = Array.isArray(library.workspaces)
    ? library.workspaces
    : [];

  const lowerText = text.toLocaleLowerCase();

  return workspaces.filter(workspace => {
    const name = String(workspace.name || "").trim();

    if (!name) {
      return false;
    }

    return lowerText.includes(
      ("@" + name).toLocaleLowerCase()
    );
  });
}

function sendCriticalTelegramAlert(workspace, agent, finalRun) {
  const output = String(finalRun.output || "");
  const lower = output.toLowerCase();

  let icon = "";
  let event = "";

  if (
    lower.includes("captcha") ||
    lower.includes("checkpoint") ||
    lower.includes("restriction") ||
    lower.includes("restricted") ||
    lower.includes("blocked")
  ) {
    icon = "⚠️";
    event = "Facebook דורש התערבות";
  } else if (
    lower.includes("login request") ||
    lower.includes("logged out") ||
    lower.includes("not logged in") ||
    lower.includes("disconnected")
  ) {
    icon = "🔑";
    event = "החיבור ל-Facebook דורש בדיקה";
  } else if (
    lower.includes("ממתין לאישור") ||
    lower.includes("pending approval")
  ) {
    icon = "🟡";
    event = "הפוסט נשלח וממתין לאישור מנהלים";
  } else if (
    finalRun.status === "failed" ||
    lower.includes("failed") ||
    lower.includes("נכשל")
  ) {
    icon = "🔴";
    event = "הריצה נכשלה";
  } else if (
    lower.includes("נשלח בהצלחה") ||
    lower.includes("פורסם בהצלחה") ||
    lower.includes("published successfully") ||
    lower.includes("posted successfully")
  ) {
    icon = "🟢";
    event = "הפרסום בוצע בהצלחה";
  } else {
    return;
  }

  const now = new Intl.DateTimeFormat("he-IL", {
    timeZone: "Asia/Jerusalem",
    dateStyle: "short",
    timeStyle: "medium"
  }).format(new Date());

  const message = [
    icon + " Michael AI",
    "",
    "Project: " + (workspace.name || "-"),
    "Agent: " + (agent.name || "-"),
    "Status: " + event,
    "Time: " + now,
    "",
    output.slice(0, 1200)
  ].join("\n");

  execFile(
    "hermes",
    ["send", "--to", "telegram", message],
    { timeout: 15000 },
    (err, stdout, stderr) => {
      if (err) {
        console.error(
          "Telegram critical alert failed:",
          err.message,
          stderr || ""
        );
        return;
      }

      console.log("Telegram critical alert sent");
    }
  );
}


function runDirectXSearch(query) {
  return new Promise((resolve) => {
    const script = `
import json
import sys
from tools.x_search_tool import x_search_tool

base_query = sys.argv[1]

official_query = (
    base_query +
    " latest news official company executives journalists breaking developments"
)

community_query = (
    base_query +
    " analyst investor trader community sentiment opinions bull bear risks concerns "
    "valuation expectations discussion -official-only"
)

official = x_search_tool(query=official_query)
community = x_search_tool(query=community_query)

print(json.dumps({
    "official": json.loads(official),
    "community": json.loads(community)
}))
`;

    execFile(
      "/usr/bin/python3",
      ["-c", script, String(query || "")],
      {
        cwd: "/usr/local/lib/hermes-agent",
        timeout: 180000,
        maxBuffer: 4 * 1024 * 1024
      },
      (err, stdout, stderr) => {
        if (err) {
          console.error(
            "DIRECT X SEARCH FAILED:",
            err.message,
            stderr || ""
          );
          resolve(null);
          return;
        }

        try {
          const combined = JSON.parse(String(stdout || "").trim());

          const official = combined.official || {};
          const community = combined.community || {};

          if (
            (!official.success || !official.answer) &&
            (!community.success || !community.answer)
          ) {
            console.error("DIRECT X SEARCH INVALID RESPONSE");
            resolve(null);
            return;
          }

          const collectUrls = data =>
            Array.isArray(data?.inline_citations)
              ? data.inline_citations
                  .map(item => item && item.url)
                  .filter(Boolean)
                  .slice(0, 10)
              : [];

          const officialUrls = collectUrls(official);
          const communityUrls = collectUrls(community);

          console.log(
            "DIRECT X SEARCH SUCCESS:",
            officialUrls.length,
            "official/news sources,",
            communityUrls.length,
            "community sources"
          );

          resolve({
            role: "system",
            content:
              "ADDITIONAL REAL-TIME X/TWITTER CONTEXT:\n\n" +

              "=== X NEWS / OFFICIAL / JOURNALIST SIGNALS ===\n" +
              String(official.answer || "").slice(0, 9000) +
              (officialUrls.length
                ? "\n\nX news source URLs:\n" + officialUrls.join("\n")
                : "") +

              "\n\n=== X COMMUNITY / ANALYST / INVESTOR SENTIMENT ===\n" +
              String(community.answer || "").slice(0, 9000) +
              (communityUrls.length
                ? "\n\nX community source URLs:\n" + communityUrls.join("\n")
                : "") +

              "\n\nUse X as an additional real-time signal, not as the sole source of truth. " +
              "When useful, include a separate section summarizing what analysts, investors, traders, and the broader X community are discussing. " +
              "Distinguish clearly between confirmed facts, analyst opinions, investor sentiment, speculation, and rumors. " +
              "Do not present popularity or repeated posts as proof. " +
              "Cross-check important factual claims with web_search, official sources, filings, or reputable news organizations."
          });

        } catch (parseErr) {
          console.error(
            "DIRECT X SEARCH PARSE FAILED:",
            parseErr.message
          );
          resolve(null);
        }
      }
    );
  });
}


function runDirectWebGrounding(query) {
  return new Promise((resolve) => {
    const script = `
import asyncio
import json
import sys

from tools.web_tools import web_search_tool, web_extract_tool

query = sys.argv[1]

search_raw = web_search_tool(query=query, limit=5)
search_data = json.loads(search_raw)

results = (
    search_data.get("data", {}).get("web", [])
    if isinstance(search_data, dict)
    else []
)

urls = []
search_items = []

for item in results:
    if not isinstance(item, dict):
        continue

    url = str(item.get("url") or "").strip()

    if not url:
        continue

    urls.append(url)

    search_items.append({
        "title": str(item.get("title") or ""),
        "url": url,
        "description": str(item.get("description") or "")
    })

urls = urls[:5]
search_items = search_items[:5]

extract_data = {}

if urls:
    extract_raw = asyncio.run(
        web_extract_tool(
            urls,
            format="markdown",
            char_limit=12000
        )
    )

    extract_data = json.loads(extract_raw)

print(json.dumps({
    "search": search_items,
    "extract": extract_data
}, ensure_ascii=False))
`;

    execFile(
      "/usr/bin/python3",
      ["-c", script, String(query || "")],
      {
        cwd: "/usr/local/lib/hermes-agent",
        timeout: 180000,
        maxBuffer: 8 * 1024 * 1024
      },
      (err, stdout, stderr) => {
        if (err) {
          console.error(
            "DIRECT WEB GROUNDING FAILED:",
            err.message,
            stderr || ""
          );
          resolve(null);
          return;
        }

        try {
          const data = JSON.parse(String(stdout || "").trim());

          const search = Array.isArray(data.search)
            ? data.search
            : [];

          const extractedResults =
            Array.isArray(data?.extract?.results)
              ? data.extract.results
              : [];

          const groundedSources = extractedResults
            .filter(item =>
              item &&
              item.url &&
              item.content &&
              !item.error
            )
            .slice(0, 5);

          if (!groundedSources.length) {
            console.error(
              "DIRECT WEB GROUNDING: no extracted sources"
            );
            resolve(null);
            return;
          }

          const sourceBlocks = groundedSources.map(
            (item, index) =>
              "=== SOURCE " + (index + 1) + " ===\n" +
              "TITLE: " + String(item.title || "") + "\n" +
              "URL: " + String(item.url || "") + "\n\n" +
              String(item.content || "").slice(0, 12000)
          );

          console.log(
            "DIRECT WEB GROUNDING SUCCESS:",
            groundedSources.length,
            "sources"
          );

          resolve({
            role: "system",
            content:
              "VERIFIED WEB SOURCE MATERIAL FOR THE CURRENT REQUEST:\n\n" +
              sourceBlocks.join("\n\n") +
              "\n\nSTRICT GROUNDING RULES:\n" +
              "- Treat the source material above as the factual basis for current claims.\n" +
              "- Do not add current facts that are absent from these sources.\n" +
              "- For every major factual claim, cite the exact URL from the matching SOURCE block.\n" +
              "- Never invent or reconstruct URLs.\n" +
              "- If the supplied sources do not establish something, say 'לא הצלחתי לאמת את זה'.\n" +
              "- If sources conflict, describe the conflict instead of silently choosing one.\n"
          });

        } catch (parseErr) {
          console.error(
            "DIRECT WEB GROUNDING PARSE FAILED:",
            parseErr.message
          );
          resolve(null);
        }
      }
    );
  });
}


function extractHttpUrls(text) {
  const matches = String(text || "").match(/https?:\/\/[^\s<>"')\]]+/g) || [];

  return [...new Set(
    matches.map(url =>
      url.replace(/[.,;:!?]+$/g, "")
    )
  )];
}

async function verifyUrl(url) {
  const script = String.raw`
import asyncio
import json
import sys
from playwright.async_api import async_playwright

url = sys.argv[1]

SOFT_ERRORS = [
    "404 not found",
    "page not found",
    "page doesn't exist",
    "page does not exist",
    "the page you requested was not found",
    "הדף לא נמצא",
    "העמוד לא נמצא",
    "העמוד שחיפשת לא נמצא",
    "מצטערים, העמוד שחיפשת לא נמצא",
    "לא ניתן למצוא את הדף",
    "הדף שהגעת אליו אינו קיים",
    "מצטערים, משהו השתבש"
]

BLOCKED_ERRORS = [
    "sorry, you have been blocked",
    "you are unable to access",
    "attention required",
    "access denied",
    "verify you are human",
    "captcha",
    "cloudflare"
]

async def main():
    result = {
        "url": url,
        "finalUrl": url,
        "status": 0,
        "ok": False,
        "blocked": False,
        "hasSoftError": False,
        "title": "",
        "preview": ""
    }

    try:
        async with async_playwright() as p:
            browser = await p.chromium.connect_over_cdp(
                "http://127.0.0.1:9222"
            )

            if not browser.contexts:
                result["error"] = "no-browser-context"
                print(json.dumps(result, ensure_ascii=False))
                return

            context = browser.contexts[0]
            page = await context.new_page()

            try:
                response = await page.goto(
                    url,
                    wait_until="domcontentloaded",
                    timeout=20000
                )

                await page.wait_for_timeout(2200)

                status = response.status if response else 0
                final_url = page.url
                title = await page.title()

                try:
                    body = await page.locator("body").inner_text(timeout=5000)
                except Exception:
                    body = ""

                body = body[:80000]
                combined = (title + "\n" + body).lower()

                soft_error = any(
                    pattern.lower() in combined
                    for pattern in SOFT_ERRORS
                )

                blocked = any(
                    pattern.lower() in combined
                    for pattern in BLOCKED_ERRORS
                )

                ok_status = 200 <= status < 400

                result.update({
                    "finalUrl": final_url,
                    "status": status,
                    "title": title,
                    "ok": bool(ok_status and not soft_error and not blocked),
                    "blocked": blocked,
                    "hasSoftError": soft_error,
                    "preview": " ".join(body.split())[:500]
                })

            finally:
                await page.close()

    except Exception as e:
        result["error"] = str(e)[:500]

    print(json.dumps(result, ensure_ascii=False))

asyncio.run(main())
`;

  return await new Promise(resolve => {
    execFile(
      "/usr/bin/python3",
      ["-c", script, url],
      {
        cwd: "/usr/local/lib/hermes-agent",
        timeout: 30000,
        maxBuffer: 1024 * 1024
      },
      (err, stdout, stderr) => {
        if (err) {
          console.error(
            "BROWSER LINK VERIFICATION FAILED:",
            url,
            err.message
          );

          return resolve({
            url,
            finalUrl: url,
            status: 0,
            ok: false,
            blocked: false,
            hasSoftError: false,
            error: err.message
          });
        }

        try {
          const parsed = JSON.parse(
            String(stdout || "").trim()
          );

          resolve(parsed);

        } catch (parseErr) {
          console.error(
            "BROWSER LINK VERIFICATION PARSE ERROR:",
            url,
            parseErr.message,
            String(stdout || "").slice(0, 500),
            String(stderr || "").slice(0, 500)
          );

          resolve({
            url,
            finalUrl: url,
            status: 0,
            ok: false,
            blocked: false,
            hasSoftError: false,
            error: "browser-verifier-parse-error"
          });
        }
      }
    );
  });
}

async function verifyAnswerLinks(answer) {
  const urls = extractHttpUrls(answer);

  if (!urls.length) {
    return {
      answer,
      results: []
    };
  }

  const results = [];

  for (const url of urls.slice(0, 12)) {
    const result = await verifyUrl(url);
    results.push(result);
  }

  console.log(
    "LINK VERIFICATION:",
    results.map(item => ({
      url: item.url,
      finalUrl: item.finalUrl,
      status: item.status,
      ok: item.ok,
      blocked: item.blocked,
      soft404: item.hasSoftError
    }))
  );

  let verifiedAnswer = String(answer || "");

  for (const item of results) {
    if (item.ok) {
      continue;
    }

    verifiedAnswer = verifiedAnswer.replaceAll(
      item.url,
      item.url + " [לא הצלחתי לאמת שהקישור תקין]"
    );
  }

  const seenUrls = new Set();

  verifiedAnswer = verifiedAnswer.replace(
    /https?:\/\/[^\s<>"')\]]+/g,
    url => {
      const cleanUrl = url.replace(/[.,;:!?]+$/g, "");

      if (seenUrls.has(cleanUrl)) {
        return "";
      }

      seenUrls.add(cleanUrl);
      return url;
    }
  );

  verifiedAnswer = verifiedAnswer
    .replace(/^מקור:\\s*$/gim, "")
    .replace(/\\n{3,}/g, "\\n\\n");

  return {
    answer: verifiedAnswer.trim(),
    results
  };
}

const UTILITY_MODEL = "google/gemini-3.6-flash";

const MODELS = [
  { id: "hermes-agent", name: "Hermes Agent", icon: "✦" },
  {
    id: "openai/gpt-5.6-luna",
    name: "GPT-5.6 Luna",
    icon: "⭐"
  },
  {
    id: "openai/gpt-5.6-luna-pro",
    name: "GPT-5.6 Luna Pro",
    icon: "🚀"
  },
  {
    id: "anthropic/claude-opus-5",
    name: "Claude Opus 5",
    icon: "🧠"
  },
  {
    id: "anthropic/claude-sonnet-5",
    name: "Claude Sonnet 5",
    icon: "⚡"
  },
  {
    id: "x-ai/grok-4.20",
    name: "Grok 4.20",
    icon: "🐦"
  },
  {
    id: "google/gemini-3.6-flash",
    name: "Gemini 3.6 Flash",
    icon: "✨"
  },
  {
    id: "deepseek/deepseek-v4-pro",
    name: "DeepSeek V4 Pro",
    icon: "🔥"
  },
  {
    id: "anthropic/claude-fable-5",
    name: "Claude Fable 5",
    icon: "🎭"
  }
];


// MICHAEL_AI_OPENCLAW_BRIDGE_V2
// Gateway-backed execution avoids racing the already running OpenClaw gateway.
const OPENCLAW_MODELS = [
  { id: "openclaw:openrouter/openai/gpt-5.6-luna", name: "OpenClaw - GPT-5.6 Luna", icon: "◈" },
  { id: "openclaw:openrouter/moonshotai/kimi-k2.5", name: "OpenClaw - Kimi K2.5", icon: "◈" },
  { id: "openclaw:openrouter/moonshotai/kimi-k2.6", name: "OpenClaw - Kimi K2.6", icon: "◈" },
  { id: "openclaw:openrouter/auto", name: "OpenClaw - Auto", icon: "◈" }
];
MODELS.push(...OPENCLAW_MODELS);

function runOpenClaw(model, sessionId, message, signal) {
  // No --local: use the active Gateway to coordinate runs sharing a session.
  const command = 'set -eu; set -a; . /home/node/.openclaw/.env; set +a; exec node openclaw.mjs agent --agent main --model "$1" --session-id "$2" --message "$3" --json --timeout 110';
  return new Promise((resolve, reject) => {
    execFile('docker', [
      'exec', 'openclaw-openclaw-gateway-1', 'sh', '-c',
      command, 'sh', model, sessionId, message
    ], { timeout: 125000, maxBuffer: 4 * 1024 * 1024, signal }, (err, stdout, stderr) => {
      if (err) {
        console.error('OpenClaw gateway command failed:', {
          message: err.message, code: err.code, signal: err.signal,
          killed: err.killed, stdoutLength: String(stdout || '').length,
          stderrTail: String(stderr || '').slice(-700)
        });
        return reject(new Error('OpenClaw gateway request failed'));
      }
      try {
        const envelope = JSON.parse(stdout);
        if (envelope.ok === false || envelope.status === 'error') {
          throw new Error('OpenClaw reported a failed run');
        }
        const packet = envelope.result || envelope;
        const payloads = packet.payloads || envelope.payloads || [];
        const answer = payloads.map(p => p.text || '').filter(Boolean).join('\n');
        if (!answer) throw new Error('OpenClaw sent no text');
        resolve(answer);
      } catch (parseError) {
        console.error('OpenClaw gateway reply failed:', {
          error: parseError.message, stdoutLength: String(stdout || '').length,
          stdoutTail: String(stdout || '').slice(-250),
          stderrTail: String(stderr || '').slice(-500)
        });
        reject(new Error('OpenClaw returned an unusable reply'));
      }
    });
  });
}
// END MICHAEL_AI_OPENCLAW_BRIDGE_V2

const SETTINGS_FILE = path.join(__dirname, "data", "settings.json");

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
  } catch {
    return {
      defaultModel: "hermes-agent"
    };
  }
}

function getDefaultModel() {
  const settings = readSettings();

  return getAllowedModel(settings.defaultModel)
    ? settings.defaultModel
    : "hermes-agent";
}

if (!API_KEY) {
  console.error("Missing HERMES_API_KEY");
  process.exit(1);
}

const publicDir = path.join(__dirname, "public");

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function getAllowedModel(model) {
  return MODELS.find(m => m.id === model) || null;
}

const server = http.createServer(async (req, res) => {

  // Main page
  if (req.method === "GET" && req.url === "/") {
    const html = fs.readFileSync(path.join(publicDir, "index.html"));
    return send(res, 200, html, "text/html; charset=utf-8");
  }

  // Agent image upload
  if (req.method === "POST" && req.url === "/api/uploads/image") {
    const contentType = String(req.headers["content-type"] || "")
      .split(";")[0]
      .trim()
      .toLowerCase();

    const allowedTypes = {
      "image/jpeg": ".jpg",
      "image/png": ".png",
      "image/webp": ".webp"
    };

    const extension = allowedTypes[contentType];

    if (!extension) {
      return send(res, 415, JSON.stringify({
        error: "Only JPG, PNG and WebP images are allowed"
      }));
    }

    const maxSize = 10 * 1024 * 1024;
    const chunks = [];
    let totalSize = 0;
    let tooLarge = false;

    req.on("data", chunk => {
      if (tooLarge) return;

      totalSize += chunk.length;

      if (totalSize > maxSize) {
        tooLarge = true;
        return;
      }

      chunks.push(chunk);
    });

    req.on("end", () => {
      if (tooLarge) {
        return send(res, 413, JSON.stringify({
          error: "Image is larger than 10 MB"
        }));
      }

      if (!totalSize) {
        return send(res, 400, JSON.stringify({
          error: "Empty image"
        }));
      }

      const filename =
        Date.now().toString() +
        "-" +
        Math.random().toString(36).slice(2, 12) +
        extension;

      const filePath = path.join(UPLOADS_DIR, filename);

      try {
        fs.writeFileSync(filePath, Buffer.concat(chunks));

        return send(res, 201, JSON.stringify({
          success: true,
          filename,
          path: filePath,
          size: totalSize,
          type: contentType
        }));
      } catch (err) {
        console.error("Image upload failed:", err);

        return send(res, 500, JSON.stringify({
          error: "Image upload failed"
        }));
      }
    });

    return;
  }

  // Workspaces
  if (req.method === "GET" && req.url === "/api/workspaces") {
    const library = readPromptLibrary();
    return send(res, 200, JSON.stringify(library));
  }

  // Legacy Prompt Library endpoint
  if (req.method === "GET" && req.url === "/api/prompts") {
    const library = readPromptLibrary();
    return send(res, 200, JSON.stringify(library));
  }

  // Create Workspace
  if (req.method === "POST" && req.url === "/api/workspaces") {
    let body = "";

    req.on("data", chunk => {
      body += chunk;
      if (body.length > 100000) req.destroy();
    });

    req.on("end", () => {
      try {
        const data = JSON.parse(body);
        const name = String(data.name || "").trim();

        if (!name) {
          return send(res, 400, JSON.stringify({
            error: "Folder name is required"
          }));
        }

        const library = readPromptLibrary();

        const folder = {
          id: Date.now().toString(),
          name,
          order: library.workspaces.length,
          chats: [],
          agents: [],
          tasks: [],
          prompts: [],
          files: [],
          results: [],
          activity: [],
          memory: {
            summary: "",
            facts: [],
            decisions: [],
            todos: [],
            updatedAt: null
          }
        };

        library.workspaces.push(folder);
        writePromptLibrary(library);

        return send(res, 201, JSON.stringify(folder));
      } catch (err) {
        console.error("Create folder failed:", err);
        return send(res, 400, JSON.stringify({
          error: "Invalid request"
        }));
      }
    });

    return;
  }

  // Reorder Workspaces
if (req.method === "POST" && req.url === "/api/workspaces/reorder") {
  let body = "";

  req.on("data", chunk => {
    body += chunk;
    if (body.length > 100000) req.destroy();
  });

  req.on("end", () => {
    try {
      const data = JSON.parse(body);

      if (!Array.isArray(data.ids)) {
        return send(res, 400, JSON.stringify({
          error: "Invalid workspace order"
        }));
      }

      const library = readPromptLibrary();
      const byId = new Map(
        library.workspaces.map(w => [String(w.id), w])
      );

      const reordered = [];

      for (const id of data.ids) {
        const workspace = byId.get(String(id));

        if (workspace) {
          reordered.push(workspace);
          byId.delete(String(id));
        }
      }

      for (const workspace of byId.values()) {
        reordered.push(workspace);
      }

      reordered.forEach((workspace, index) => {
        workspace.order = index;
      });

      library.workspaces = reordered;
      writePromptLibrary(library);

      return send(res, 200, JSON.stringify({
        success: true
      }));

    } catch (err) {
      console.error("Workspace reorder failed:", err);

      return send(res, 400, JSON.stringify({
        error: "Invalid request"
      }));
    }
  });

  return;
}

// Delete Workspace
const deleteWorkspaceMatch = req.url
  .split("?")[0]
  .match(/^\/api\/workspaces\/([^/]+)$/);

if (req.method === "DELETE" && deleteWorkspaceMatch) {
  const workspaceId = decodeURIComponent(deleteWorkspaceMatch[1]);
  const library = readPromptLibrary();

  const index = library.workspaces.findIndex(
    w => String(w.id) === String(workspaceId)
  );

  if (index === -1) {
    return send(res, 404, JSON.stringify({
      error: "Workspace not found"
    }));
  }

  const deleted = library.workspaces.splice(index, 1)[0];
  writePromptLibrary(library);

  return send(res, 200, JSON.stringify({
    deleted: true,
    workspace: {
      id: deleted.id,
      name: deleted.name
    }
  }));
}


// Upload a real file to a Workspace
const workspaceFileUploadMatch = req.url
  .split("?")[0]
  .match(/^\/api\/workspaces\/([^/]+)\/files\/upload$/);

if (req.method === "POST" && workspaceFileUploadMatch) {
  const workspaceId = decodeURIComponent(workspaceFileUploadMatch[1]);

  const originalName = decodeURIComponent(
    String(req.headers["x-file-name"] || "").trim()
  );

  const contentType = String(
    req.headers["content-type"] || "application/octet-stream"
  ).split(";")[0].trim().toLowerCase();

  if (!originalName) {
    return send(res, 400, JSON.stringify({
      error: "File name is required"
    }));
  }

  const allowedTypes = new Set([
    "text/plain",
    "text/markdown",
    "text/csv",
    "application/pdf",
    "application/json",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ]);

  if (!allowedTypes.has(contentType)) {
    return send(res, 415, JSON.stringify({
      error: "Unsupported file type"
    }));
  }

  const maxSize = 20 * 1024 * 1024;
  const chunks = [];
  let totalSize = 0;
  let tooLarge = false;

  req.on("data", chunk => {
    if (tooLarge) return;

    totalSize += chunk.length;

    if (totalSize > maxSize) {
      tooLarge = true;
      return;
    }

    chunks.push(chunk);
  });

  req.on("end", async () => {
    if (tooLarge) {
      return send(res, 413, JSON.stringify({
        error: "File is larger than 20 MB"
      }));
    }

    if (!totalSize) {
      return send(res, 400, JSON.stringify({
        error: "Empty file"
      }));
    }

    try {
      const library = readPromptLibrary();

      const workspace = (library.workspaces || []).find(
        w => String(w.id) === String(workspaceId)
      );

      if (!workspace) {
        return send(res, 404, JSON.stringify({
          error: "Workspace not found"
        }));
      }

      const safeExtension = path.extname(originalName)
        .toLowerCase()
        .replace(/[^a-z0-9.]/g, "");

      const storedName =
        "workspace-" +
        workspaceId.replace(/[^a-zA-Z0-9_-]/g, "_") +
        "-" +
        Date.now() +
        "-" +
        Math.random().toString(36).slice(2, 10) +
        safeExtension;

      const filePath = path.join(UPLOADS_DIR, storedName);

      fs.writeFileSync(filePath, Buffer.concat(chunks));

      let extractedText = "";

      try {
        extractedText = await extractFileText(
          filePath,
          contentType,
          originalName
        );
      } catch (extractErr) {
        console.error(
          "Workspace file text extraction failed:",
          originalName,
          extractErr
        );
      }

      const item = {
        id: Date.now().toString(),
        name: originalName,
        storedName,
        path: filePath,
        size: totalSize,
        type: contentType,
        extractedText,
        extractionStatus: extractedText ? "ready" : "empty",
        createdAt: Date.now()
      };

      workspace.files = workspace.files || [];
      workspace.files.unshift(item);

      workspace.activity = workspace.activity || [];
      workspace.activity.unshift({
        id: (Date.now() + 1).toString(),
        type: "file_uploaded",
        resource: "files",
        resourceId: item.id,
        name: item.name,
        createdAt: Date.now()
      });

      writePromptLibrary(library);

      return send(res, 201, JSON.stringify({
        success: true,
        item
      }));

    } catch (err) {
      console.error("Workspace file upload failed:", err);

      return send(res, 500, JSON.stringify({
        error: "File upload failed"
      }));
    }
  });

  return;
}


// Workspace resources: agents, tasks, prompts, files
const resourcePath = req.url.split("?")[0].split("/").filter(Boolean);
const allowedResources = ["agents", "tasks", "prompts", "files"];

// Get workspace resources
if (
  req.method === "GET" &&
  resourcePath.length === 4 &&
  resourcePath[0] === "api" &&
  resourcePath[1] === "workspaces" &&
  allowedResources.includes(resourcePath[3])
) {
  const workspaceId = decodeURIComponent(resourcePath[2]);
  const resourceType = resourcePath[3];

  const library = readPromptLibrary();
  const workspace = library.workspaces.find(
    w => String(w.id) === String(workspaceId)
  );

  if (!workspace) {
    return send(res, 404, JSON.stringify({
      error: "Workspace not found"
    }));
  }

  return send(res, 200, JSON.stringify({
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    type: resourceType,
    items:
      resourceType === "tasks"
        ? (workspace.tasks || []).map(task => ({
            ...task,
            nextRunAt: getNextScheduledTaskRun(task)
          }))
        : (workspace[resourceType] || [])
  }));
}



// Delete workspace Task
if (
  req.method === "DELETE" &&
  resourcePath.length === 5 &&
  resourcePath[0] === "api" &&
  resourcePath[1] === "workspaces" &&
  resourcePath[3] === "tasks"
) {
  const workspaceId =
    decodeURIComponent(resourcePath[2]);

  const taskId =
    decodeURIComponent(resourcePath[4]);

  const library = readPromptLibrary();

  const workspace = (library.workspaces || []).find(
    w => String(w.id) === String(workspaceId)
  );

  if (!workspace) {
    return send(res, 404, JSON.stringify({
      error: "Workspace not found"
    }));
  }

  workspace.tasks = workspace.tasks || [];

  const index = workspace.tasks.findIndex(
    task => String(task.id) === String(taskId)
  );

  if (index === -1) {
    return send(res, 404, JSON.stringify({
      error: "Task not found"
    }));
  }

  const deleted = workspace.tasks.splice(index, 1)[0];

  workspace.activity = workspace.activity || [];

  workspace.activity.unshift({
    id: Date.now().toString(),
    type: "task_deleted",
    resource: "tasks",
    resourceId: deleted.id,
    name: deleted.name,
    createdAt: Date.now()
  });

  writePromptLibrary(library);

  return send(res, 200, JSON.stringify({
    success: true,
    deleted: true,
    taskId: deleted.id
  }));
}


// Create workspace resource
if (
  req.method === "POST" &&
  resourcePath.length === 4 &&
  resourcePath[0] === "api" &&
  resourcePath[1] === "workspaces" &&
  allowedResources.includes(resourcePath[3])
) {
  const workspaceId = decodeURIComponent(resourcePath[2]);
  const resourceType = resourcePath[3];

  let body = "";

  req.on("data", chunk => {
    body += chunk;

    if (body.length > 1000000) {
      req.destroy();
    }
  });

  req.on("end", () => {
    try {
      const data = JSON.parse(body);

      const library = readPromptLibrary();
      const workspace = library.workspaces.find(
        w => String(w.id) === String(workspaceId)
      );

      if (!workspace) {
        return send(res, 404, JSON.stringify({
          error: "Workspace not found"
        }));
      }

      let item;

      if (resourceType === "agents") {
        const name = String(data.name || "").trim();
        const instructions = String(data.instructions || "").trim();

        if (!name || !instructions) {
          return send(res, 400, JSON.stringify({
            error: "Agent name and instructions are required"
          }));
        }

        item = {
          id: Date.now().toString(),
          name,
          instructions,
          status: "active",
          createdAt: Date.now()
        };
      }

      if (resourceType === "tasks") {
        const name = String(data.name || "").trim();
        const instructions = String(data.instructions || "").trim();

        if (!name || !instructions) {
          return send(res, 400, JSON.stringify({
            error: "Task name and instructions are required"
          }));
        }

        const schedule =
          data.schedule &&
          typeof data.schedule === "object"
            ? {
                enabled: data.schedule.enabled !== false,
                type: String(data.schedule.type || "once"),
                date: data.schedule.date
                  ? String(data.schedule.date)
                  : null,
                time: data.schedule.time
                  ? String(data.schedule.time)
                  : null,
                weekday:
                  data.schedule.weekday !== undefined &&
                  data.schedule.weekday !== null
                    ? Number(data.schedule.weekday)
                    : null,
                timezone: "Asia/Jerusalem"
              }
            : null;

        item = {
          id: Date.now().toString(),
          name,
          instructions,
          status: schedule ? "scheduled" : "pending",
          schedule,
          nextRunAt: null,
          lastRunAt: null,
          lastRunId: null,
          createdAt: Date.now()
        };
      }

      if (resourceType === "prompts") {
        const name = String(data.name || "").trim();
        const content = String(data.content || "").trim();

        if (!name || !content) {
          return send(res, 400, JSON.stringify({
            error: "Prompt name and content are required"
          }));
        }

        item = {
          id: Date.now().toString(),
          name,
          content,
          createdAt: Date.now()
        };
      }

      if (resourceType === "files") {
        const name = String(data.name || "").trim();

        if (!name) {
          return send(res, 400, JSON.stringify({
            error: "File name is required"
          }));
        }

        item = {
          id: Date.now().toString(),
          name,
          createdAt: Date.now()
        };
      }

      workspace[resourceType] = workspace[resourceType] || [];
      workspace[resourceType].unshift(item);

      // Automatic activity record
      workspace.activity = workspace.activity || [];

      workspace.activity.unshift({
        id: (Date.now() + 1).toString(),
        type: "created",
        resource: resourceType,
        resourceId: item.id,
        name: item.name,
        createdAt: Date.now()
      });

      writePromptLibrary(library);

      return send(res, 201, JSON.stringify({
        success: true,
        item
      }));

    } catch (err) {
      console.error("Create workspace resource failed:", err);

      return send(res, 400, JSON.stringify({
        error: "Invalid request"
      }));
    }
  });

  return;
}



// Update workspace Task
if (
  req.method === "PATCH" &&
  resourcePath.length === 5 &&
  resourcePath[0] === "api" &&
  resourcePath[1] === "workspaces" &&
  resourcePath[3] === "tasks"
) {
  const workspaceId =
    decodeURIComponent(resourcePath[2]);

  const taskId =
    decodeURIComponent(resourcePath[4]);

  let body = "";

  req.on("data", chunk => {
    body += chunk;

    if (body.length > 1000000) {
      req.destroy();
    }
  });

  req.on("end", () => {
    try {
      const data = JSON.parse(body || "{}");

      const library = readPromptLibrary();

      const workspace =
        (library.workspaces || []).find(
          w =>
            String(w.id) ===
            String(workspaceId)
        );

      if (!workspace) {
        return send(res, 404, JSON.stringify({
          error: "Workspace not found"
        }));
      }

      const task =
        (workspace.tasks || []).find(
          t =>
            String(t.id) ===
            String(taskId)
        );

      if (!task) {
        return send(res, 404, JSON.stringify({
          error: "Task not found"
        }));
      }

      if (
        Object.prototype.hasOwnProperty.call(
          data,
          "scheduleEnabled"
        )
      ) {
        if (!task.schedule) {
          return send(res, 400, JSON.stringify({
            error: "Task has no schedule"
          }));
        }

        const enable =
          data.scheduleEnabled === true;

        if (
          enable &&
          task.schedule.type === "once" &&
          task.lastRunAt
        ) {
          return send(res, 400, JSON.stringify({
            error:
              "Completed one-time Task cannot be resumed"
          }));
        }

        task.schedule.enabled = enable;

        task.status = enable
          ? "scheduled"
          : "paused";
      }

      workspace.activity =
        workspace.activity || [];

      workspace.activity.unshift({
        id: Date.now().toString(),
        type:
          task.schedule &&
          task.schedule.enabled
            ? "task_resumed"
            : "task_paused",
        resource: "tasks",
        resourceId: task.id,
        name: task.name,
        createdAt: Date.now()
      });

      writePromptLibrary(library);

      return send(res, 200, JSON.stringify({
        success: true,
        task
      }));

    } catch (err) {
      console.error(
        "Update workspace Task failed:",
        err
      );

      return send(res, 400, JSON.stringify({
        error: "Invalid request"
      }));
    }
  });

  return;
}


// Update workspace Agent
if (
  req.method === "PATCH" &&
  resourcePath.length === 5 &&
  resourcePath[0] === "api" &&
  resourcePath[1] === "workspaces" &&
  resourcePath[3] === "agents"
) {
  const workspaceId = decodeURIComponent(resourcePath[2]);
  const agentId = decodeURIComponent(resourcePath[4]);

  let body = "";

  req.on("data", chunk => {
    body += chunk;
    if (body.length > 1000000) req.destroy();
  });

  req.on("end", () => {
    try {
      const data = JSON.parse(body);

      const library = readPromptLibrary();

      const workspace = library.workspaces.find(
        w => String(w.id) === String(workspaceId)
      );

      if (!workspace) {
        return send(res, 404, JSON.stringify({
          error: "Workspace not found"
        }));
      }

      const agent = (workspace.agents || []).find(
        a => String(a.id) === String(agentId)
      );

      if (!agent) {
        return send(res, 404, JSON.stringify({
          error: "Agent not found"
        }));
      }

      // Only fields managed by the Agent UI may be updated.
      const allowedFields = [
        "name",
        "instructions",
        "model",
        "tools",
        "connections",
        "schedule",
        "contentQueue",
        "memory",
        "status"
      ];

      // Server-side permanent Facebook Post IDs.
      if (
        Object.prototype.hasOwnProperty.call(data, "contentQueue") &&
        Array.isArray(data.contentQueue)
      ) {
        let nextNumber = Number(workspace.nextFacebookPostNumber);

        if (!Number.isInteger(nextNumber) || nextNumber < 1) {
          let highestExisting = 0;

          for (const workspaceAgent of (workspace.agents || [])) {
            for (const post of (workspaceAgent.contentQueue || [])) {
              const match = String(post.publicId || "")
                .match(/^FB-(\\d+)$/);

              if (match) {
                highestExisting = Math.max(
                  highestExisting,
                  Number(match[1])
                );
              }
            }
          }

          nextNumber = highestExisting + 1;
        }

        data.contentQueue = data.contentQueue.map(post => {
          if (post.publicId) {
            return post;
          }

          const publicId =
            "FB-" + String(nextNumber).padStart(4, "0");

          nextNumber += 1;

          return {
            ...post,
            publicId
          };
        });

        workspace.nextFacebookPostNumber = nextNumber;
      }

      for (const field of allowedFields) {
        if (Object.prototype.hasOwnProperty.call(data, field)) {
          agent[field] = data[field];
        }
      }

      agent.updatedAt = Date.now();

      workspace.activity = workspace.activity || [];

      workspace.activity.unshift({
        id: (Date.now() + 1).toString(),
        type: "updated",
        resource: "agents",
        resourceId: agent.id,
        name: agent.name,
        createdAt: Date.now()
      });

      writePromptLibrary(library);

      return send(res, 200, JSON.stringify({
        success: true,
        agent
      }));

    } catch (err) {
      console.error("Update Agent failed:", err);

      return send(res, 400, JSON.stringify({
        error: "Invalid request"
      }));
    }
  });

  return;
}

// Workspace chats
  const workspacePath = req.url.split("?")[0].split("/").filter(Boolean);

  if (
    req.method === "GET" &&
    workspacePath.length === 4 &&
    workspacePath[0] === "api" &&
    workspacePath[1] === "workspaces" &&
    workspacePath[3] === "chats"
  ) {
    const id = decodeURIComponent(workspacePath[2]);
    const library = readPromptLibrary();
    const workspace = library.workspaces.find(
      w => String(w.id) === String(id)
    );

    if (!workspace) {
      return send(res, 404, JSON.stringify({
        error: "Workspace not found"
      }));
    }

    return send(res, 200, JSON.stringify({
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      chats: workspace.chats || []
    }));
  }

  // Workspace results
  if (
    req.method === "GET" &&
    workspacePath.length === 4 &&
    workspacePath[0] === "api" &&
    workspacePath[1] === "workspaces" &&
    workspacePath[3] === "results"
  ) {
    const id = decodeURIComponent(workspacePath[2]);
    const library = readPromptLibrary();

    const workspace = library.workspaces.find(
      w => String(w.id) === String(id)
    );

    if (!workspace) {
      return send(res, 404, JSON.stringify({
        error: "Workspace not found"
      }));
    }

    return send(res, 200, JSON.stringify({
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      results: workspace.results || []
    }));
  }

  // Get Facebook post by public ID
  if (
    req.method === "GET" &&
    workspacePath.length === 4 &&
    workspacePath[0] === "api" &&
    workspacePath[1] === "facebook" &&
    workspacePath[2] === "posts"
  ) {
    const publicId = decodeURIComponent(workspacePath[3]).toUpperCase();
    const library = readPromptLibrary();

    let found = null;

    for (const workspace of library.workspaces || []) {
      for (const agent of workspace.agents || []) {
        const post = (agent.contentQueue || []).find(
          p => String(p.publicId || "").toUpperCase() === publicId
        );

        if (post) {
          found = {
            workspaceId: workspace.id,
            workspaceName: workspace.name,
            agentId: agent.id,
            agentName: agent.name,
            post
          };
          break;
        }
      }

      if (found) break;
    }

    if (!found) {
      return send(
        res,
        404,
        JSON.stringify({
          error: "Facebook post not found",
          publicId
        })
      );
    }

    return send(res, 200, JSON.stringify(found));
  }

  // Create workspace chat
  if (
    req.method === "POST" &&
    workspacePath.length === 4 &&
    workspacePath[0] === "api" &&
    workspacePath[1] === "workspaces" &&
    workspacePath[3] === "chats"
  ) {
    const id = decodeURIComponent(workspacePath[2]);
    const library = readPromptLibrary();
    const workspace = library.workspaces.find(
      w => String(w.id) === String(id)
    );

    if (!workspace) {
      return send(res, 404, JSON.stringify({ error: "Workspace not found" }));
    }

    const chat = {
      id: Date.now().toString(),
      title: "שיחה חדשה",
      messages: [],
      createdAt: Date.now()
    };

    workspace.chats = workspace.chats || [];
    workspace.chats.unshift(chat);
    writePromptLibrary(library);

    return send(res, 201, JSON.stringify(chat));
  }

  // Save workspace chat message
  if (
    req.method === "POST" &&
    workspacePath.length === 6 &&
    workspacePath[0] === "api" &&
    workspacePath[1] === "workspaces" &&
    workspacePath[3] === "chats" &&
    workspacePath[5] === "messages"
  ) {
    const workspaceId = decodeURIComponent(workspacePath[2]);
    const chatId = decodeURIComponent(workspacePath[4]);
    let body = "";

    req.on("data", chunk => body += chunk);

    req.on("end", () => {
      try {
        const data = JSON.parse(body);
        const content = String(data.content || "").trim();
        const role = data.role === "assistant" ? "assistant" : "user";

        if (!content) {
          return send(res, 400, JSON.stringify({ error: "Message is required" }));
        }

        const library = readPromptLibrary();
        const workspace = library.workspaces.find(
          w => String(w.id) === String(workspaceId)
        );

        if (!workspace) {
          return send(res, 404, JSON.stringify({ error: "Workspace not found" }));
        }

        const chat = (workspace.chats || []).find(
          c => String(c.id) === String(chatId)
        );

        if (!chat) {
          return send(res, 404, JSON.stringify({ error: "Chat not found" }));
        }

        const message = {
          role,
          content,
          createdAt: Date.now()
        };

        chat.messages = chat.messages || [];
        chat.messages.push(message);
        writePromptLibrary(library);

        return send(res, 201, JSON.stringify(message));
      } catch (err) {
        return send(res, 400, JSON.stringify({ error: "Invalid request" }));
      }
    });

    return;
  }

  // Edit existing Workspace user message without generating a new AI reply
  if (
    req.method === "POST" &&
    workspacePath.length === 8 &&
    workspacePath[0] === "api" &&
    workspacePath[1] === "workspaces" &&
    workspacePath[3] === "chats" &&
    workspacePath[5] === "messages" &&
    workspacePath[7] === "edit"
  ) {
    const workspaceId = decodeURIComponent(workspacePath[2]);
    const chatId = decodeURIComponent(workspacePath[4]);
    const messageIndex = Number(workspacePath[6]);
    let body = "";

    req.on("data", chunk => body += chunk);

    req.on("end", () => {
      try {
        const data = JSON.parse(body || "{}");
        const content = String(data.content || "").trim();

        if (!content) {
          return send(res, 400, JSON.stringify({
            error: "Message is required"
          }));
        }

        const library = readPromptLibrary();

        const workspace = (library.workspaces || []).find(
          w => String(w.id) === String(workspaceId)
        );

        if (!workspace) {
          return send(res, 404, JSON.stringify({
            error: "Workspace not found"
          }));
        }

        const chat = (workspace.chats || []).find(
          c => String(c.id) === String(chatId)
        );

        if (!chat) {
          return send(res, 404, JSON.stringify({
            error: "Chat not found"
          }));
        }

        chat.messages = chat.messages || [];

        if (
          !Number.isInteger(messageIndex) ||
          messageIndex < 0 ||
          messageIndex >= chat.messages.length ||
          chat.messages[messageIndex]?.role !== "user"
        ) {
          return send(res, 400, JSON.stringify({
            error: "Invalid user message index"
          }));
        }

        chat.messages[messageIndex] = {
          ...chat.messages[messageIndex],
          content,
          editedAt: Date.now()
        };

        writePromptLibrary(library);

        return send(res, 200, JSON.stringify({
          success: true,
          message: chat.messages[messageIndex]
        }));

      } catch (err) {
        console.error("Workspace message edit failed:", err);

        return send(res, 500, JSON.stringify({
          error: "Workspace message edit failed"
        }));
      }
    });

    return;
  }

  // Workspace chat reply
  if (
    req.method === "POST" &&
    workspacePath.length === 6 &&
    workspacePath[0] === "api" &&
    workspacePath[1] === "workspaces" &&
    workspacePath[3] === "chats" &&
    workspacePath[5] === "reply"
  ) {
    const workspaceId = decodeURIComponent(workspacePath[2]);
    const chatId = decodeURIComponent(workspacePath[4]);
    let body = "";

    req.on("data", chunk => body += chunk);

    req.on("end", async () => {
      try {
        const data = JSON.parse(body);
        const content = String(data.content || "").trim();
        const selectedModel = getAllowedModel(data.model || getDefaultModel());

        const attachmentIds = Array.isArray(data.attachmentIds)
          ? data.attachmentIds.map(String)
          : [];

        if (!content) {
          return send(res, 400, JSON.stringify({ error: "Message is required" }));
        }

        if (!selectedModel) {
          return send(res, 400, JSON.stringify({ error: "Unsupported model" }));
        }

        const library = readPromptLibrary();
        const workspace = library.workspaces.find(
          w => String(w.id) === String(workspaceId)
        );

        if (!workspace) {
          return send(res, 404, JSON.stringify({ error: "Workspace not found" }));
        }

        const chat = (workspace.chats || []).find(
          c => String(c.id) === String(chatId)
        );

        if (!chat) {
          return send(res, 404, JSON.stringify({ error: "Chat not found" }));
        }

        chat.messages = chat.messages || [];
        chat.messages.push({
          role: "user",
          content,
          createdAt: Date.now()
        });

        const attachmentParts = [];

        for (const attachmentId of attachmentIds) {
          if (!/^[a-zA-Z0-9_-]+$/.test(attachmentId)) {
            continue;
          }

          const metadataPath = path.join(
            CHAT_UPLOADS_DIR,
            attachmentId + ".json"
          );

          if (!fs.existsSync(metadataPath)) {
            continue;
          }

          try {
            const metadata = JSON.parse(
              fs.readFileSync(metadataPath, "utf8")
            );

            const extractedText = String(
              metadata.extractedText || ""
            ).trim();

            if (!extractedText) {
              continue;
            }

            attachmentParts.push(
              "=== ATTACHED FILE: " +
              String(metadata.name || attachmentId) +
              " ===\n" +
              extractedText
            );

          } catch (attachmentErr) {
            console.error(
              "Unable to load Workspace chat attachment:",
              attachmentId,
              attachmentErr
            );
          }
        }

        const attachmentContextMessage =
          attachmentParts.length
            ? {
                role: "system",
                content:
                  "The user attached the following documents to the current message. " +
                  "When the current request concerns the attached documents, use their actual supplied contents as the primary source. " +
                  "Distinguish carefully between files by filename. " +
                  "Do not infer document contents from filenames when the contents are available. " +
                  "Do not claim information is present unless it appears in the supplied document text.\n\n" +
                  attachmentParts.join("\n\n")
              }
            : null;

        console.log(
          "WORKSPACE CHAT ATTACHMENTS:",
          attachmentIds.length,
          "requested,",
          attachmentParts.length,
          "loaded"
        );

        const hermesResponse = await fetch(HERMES_URL, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${API_KEY}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            model: selectedModel.id,
            messages: [
              buildCurrentTimeMessage(),
              ...(
                buildWorkspaceMemoryMessage(workspace)
                  ? [buildWorkspaceMemoryMessage(workspace)]
                  : []
              ),
              ...(
                attachmentContextMessage
                  ? [attachmentContextMessage]
                  : []
              ),
              ...buildSmartContext(
                chat.messages.map(m => ({
                  role: m.role,
                  content: m.content
                })),
                {
                  maxMessages: 12,
                  maxChars: 18000
                }
              )
            ],
            stream: false
          })
        });

        if (!hermesResponse.ok) {
          return send(res, hermesResponse.status, await hermesResponse.text());
        }

        const result = await hermesResponse.json();
        const answer = result?.choices?.[0]?.message?.content || "";

        chat.messages.push({
          role: "assistant",
          content: answer,
          createdAt: Date.now()
        });

        writePromptLibrary(library);

        return send(res, 200, JSON.stringify({
          answer,
          model: selectedModel.id
        }));

      } catch (err) {
        console.error(err);
        return send(res, 500, JSON.stringify({ error: "Server error" }));
      }
    });

    return;
  }

  // Regenerate Workspace chat assistant reply
  if (
    req.method === "POST" &&
    workspacePath.length === 6 &&
    workspacePath[0] === "api" &&
    workspacePath[1] === "workspaces" &&
    workspacePath[3] === "chats" &&
    workspacePath[5] === "regenerate"
  ) {
    const workspaceId = decodeURIComponent(workspacePath[2]);
    const chatId = decodeURIComponent(workspacePath[4]);
    let body = "";

    req.on("data", chunk => body += chunk);

    req.on("end", async () => {
      try {
        const data = JSON.parse(body || "{}");
        const selectedModel = getAllowedModel(data.model || getDefaultModel());
        const assistantIndex = Number(data.assistantIndex);

        if (!selectedModel) {
          return send(res, 400, JSON.stringify({ error: "Unsupported model" }));
        }

        const library = readPromptLibrary();
        const workspace = library.workspaces.find(
          w => String(w.id) === String(workspaceId)
        );

        if (!workspace) {
          return send(res, 404, JSON.stringify({ error: "Workspace not found" }));
        }

        const chat = (workspace.chats || []).find(
          c => String(c.id) === String(chatId)
        );

        if (!chat) {
          return send(res, 404, JSON.stringify({ error: "Chat not found" }));
        }

        chat.messages = chat.messages || [];

        if (
          !Number.isInteger(assistantIndex) ||
          assistantIndex < 0 ||
          assistantIndex >= chat.messages.length ||
          chat.messages[assistantIndex]?.role !== "assistant"
        ) {
          return send(res, 400, JSON.stringify({
            error: "Invalid assistant message index"
          }));
        }

        let userIndex = assistantIndex - 1;

        while (
          userIndex >= 0 &&
          chat.messages[userIndex]?.role !== "user"
        ) {
          userIndex--;
        }

        if (userIndex < 0) {
          return send(res, 400, JSON.stringify({
            error: "User message not found"
          }));
        }

        const contextMessages = chat.messages
          .slice(0, assistantIndex)
          .map(message => ({
            role: message.role,
            content: message.content
          }));

        const hermesResponse = await fetch(HERMES_URL, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${API_KEY}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            model: selectedModel.id,
            messages: [
              buildCurrentTimeMessage(),
              ...(
                buildWorkspaceMemoryMessage(workspace)
                  ? [buildWorkspaceMemoryMessage(workspace)]
                  : []
              ),
              ...contextMessages
            ],
            stream: false
          })
        });

        if (!hermesResponse.ok) {
          return send(
            res,
            hermesResponse.status,
            await hermesResponse.text()
          );
        }

        const result = await hermesResponse.json();
        const answer = result?.choices?.[0]?.message?.content || "";

        chat.messages[assistantIndex] = {
          ...chat.messages[assistantIndex],
          role: "assistant",
          content: answer,
          createdAt: Date.now()
        };

        writePromptLibrary(library);

        return send(res, 200, JSON.stringify({
          answer,
          model: selectedModel.id,
          assistantIndex
        }));

      } catch (err) {
        console.error("Workspace regenerate failed:", err);

        return send(res, 500, JSON.stringify({
          error: "Workspace regenerate failed"
        }));
      }
    });

    return;
  }

  // Zero-token Facebook browser health check
  if (
    req.method === "GET" &&
    req.url === "/api/facebook/browser-health"
  ) {
    try {
      const response = await fetch(
        "http://127.0.0.1:9222/json/version"
      );

      if (!response.ok) {
        return send(res, 503, JSON.stringify({
          ok: false,
          status: "BROWSER_UNAVAILABLE"
        }));
      }

      const data = await response.json();

      return send(res, 200, JSON.stringify({
        ok: true,
        status: "BROWSER_READY",
        browser: data.Browser || null,
        cdp: Boolean(data.webSocketDebuggerUrl)
      }));

    } catch (err) {
      return send(res, 503, JSON.stringify({
        ok: false,
        status: "BROWSER_UNAVAILABLE"
      }));
    }
  }

  // Cheap Facebook session check using Utility Model
  if (
    req.method === "POST" &&
    req.url === "/api/facebook/session-check"
  ) {
    try {
      const runResponse = await fetch(
        "http://127.0.0.1:8642/v1/runs",
        {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${API_KEY}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            model: UTILITY_MODEL,
            input:
              "Open Facebook using the existing browser session only. " +
              "Do not post, comment, like, react, share, join groups, or change anything. " +
              "Check whether the Facebook account is already logged in. " +
              "If CAPTCHA, checkpoint, restriction, warning, or login is required, stop immediately. " +
              "Return only one of: LOGGED_IN, LOGIN_REQUIRED, CHECKPOINT, UNKNOWN.",
            session_id: "facebook-session-check-" + Date.now()
          })
        }
      );

      const text = await runResponse.text();

      if (!runResponse.ok) {
        return send(res, runResponse.status, text);
      }

      return send(res, 202, text);

    } catch (err) {
      console.error("Facebook session check failed:", err);

      return send(res, 500, JSON.stringify({
        error: "Facebook session check failed"
      }));
    }
  }

  // Models available to the frontend
  if (req.method === "GET" && req.url === "/api/models") {
    return send(res, 200, JSON.stringify({
      models: MODELS,
      defaultModel: getDefaultModel()
    }));
  }

  // Attach an existing Workspace File to Chat without re-uploading it
  if (
    req.method === "POST" &&
    workspacePath.length === 7 &&
    workspacePath[0] === "api" &&
    workspacePath[1] === "workspaces" &&
    workspacePath[3] === "files" &&
    workspacePath[5] === "attach" &&
    workspacePath[6]
  ) {
    const workspaceId = decodeURIComponent(workspacePath[2]);
    const fileId = decodeURIComponent(workspacePath[4]);

    try {
      const library = readPromptLibrary();

      const workspace = (library.workspaces || []).find(
        w => String(w.id) === String(workspaceId)
      );

      if (!workspace) {
        return send(res, 404, JSON.stringify({
          error: "Workspace not found"
        }));
      }

      const file = (workspace.files || []).find(
        item => String(item.id) === String(fileId)
      );

      if (!file) {
        return send(res, 404, JSON.stringify({
          error: "Workspace file not found"
        }));
      }

      const extractedText = String(file.extractedText || "").trim();

      if (!extractedText) {
        return send(res, 400, JSON.stringify({
          error: "Workspace file has no extracted text"
        }));
      }

      const attachmentId =
        "ws-" +
        Date.now().toString() +
        "-" +
        Math.random().toString(36).slice(2, 10);

      const metadata = {
        id: attachmentId,
        name: file.name,
        storedName: file.storedName || null,
        path: file.path || null,
        size: Number(file.size || 0),
        type: file.type || "application/octet-stream",
        extractedText,
        workspaceId,
        workspaceFileId: file.id,
        source: "workspace",
        createdAt: Date.now()
      };

      fs.writeFileSync(
        path.join(CHAT_UPLOADS_DIR, attachmentId + ".json"),
        JSON.stringify(metadata, null, 2),
        "utf8"
      );

      return send(res, 201, JSON.stringify({
        success: true,
        attachment: {
          id: metadata.id,
          name: metadata.name,
          size: metadata.size,
          type: metadata.type,
          textLength: metadata.extractedText.length,
          source: "workspace"
        }
      }));

    } catch (err) {
      console.error("Workspace file attach failed:", err);

      return send(res, 500, JSON.stringify({
        error: "Workspace file attach failed"
      }));
    }
  }

  // Chat attachment upload
  if (req.method === "POST" && req.url === "/api/chat/attachments") {
    const originalName = decodeURIComponent(
      String(req.headers["x-file-name"] || "").trim()
    );

    const contentType = String(
      req.headers["content-type"] || "application/octet-stream"
    ).split(";")[0].trim().toLowerCase();

    if (!originalName) {
      return send(res, 400, JSON.stringify({
        error: "File name is required"
      }));
    }

    const allowedExtensions = new Set([
      ".pdf", ".txt", ".md", ".csv", ".json",
      ".docx", ".xlsx", ".xls"
    ]);

    const extension = path.extname(originalName).toLowerCase();

    if (!allowedExtensions.has(extension)) {
      return send(res, 415, JSON.stringify({
        error: "Unsupported file type"
      }));
    }

    const maxSize = 20 * 1024 * 1024;
    const chunks = [];
    let totalSize = 0;
    let tooLarge = false;

    req.on("data", chunk => {
      if (tooLarge) return;

      totalSize += chunk.length;

      if (totalSize > maxSize) {
        tooLarge = true;
        return;
      }

      chunks.push(chunk);
    });

    req.on("end", async () => {
      if (tooLarge) {
        return send(res, 413, JSON.stringify({
          error: "File is larger than 20 MB"
        }));
      }

      if (!totalSize) {
        return send(res, 400, JSON.stringify({
          error: "Empty file"
        }));
      }

      const attachmentId =
        Date.now().toString() +
        "-" +
        Math.random().toString(36).slice(2, 12);

      const storedName = attachmentId + extension;
      const filePath = path.join(CHAT_UPLOADS_DIR, storedName);

      try {
        fs.writeFileSync(filePath, Buffer.concat(chunks));

        const extractedText = await extractFileText(
          filePath,
          contentType,
          originalName
        );

        const metadata = {
          id: attachmentId,
          name: originalName,
          storedName,
          path: filePath,
          size: totalSize,
          type: contentType,
          extractedText: String(extractedText || ""),
          createdAt: Date.now()
        };

        fs.writeFileSync(
          path.join(CHAT_UPLOADS_DIR, attachmentId + ".json"),
          JSON.stringify(metadata, null, 2),
          "utf8"
        );

        return send(res, 201, JSON.stringify({
          success: true,
          attachment: {
            id: metadata.id,
            name: metadata.name,
            size: metadata.size,
            type: metadata.type,
            textLength: metadata.extractedText.length
          }
        }));

      } catch (err) {
        console.error("Chat attachment upload failed:", err);

        try {
          if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
          }
        } catch {}

        return send(res, 500, JSON.stringify({
          error: "Unable to process attachment"
        }));
      }
    });

    return;
  }


  // Chat streaming endpoint
  if (req.method === "POST" && req.url === "/api/chat") {
    let body = "";

    req.on("data", chunk => {
      body += chunk;

      if (body.length > 1024 * 1024) {
        req.destroy();
      }
    });

    req.on("end", async () => {
      try {
        const data = JSON.parse(body);

        let workspace = null;
        let workspaceChat = null;
        console.log("MEMORY DEBUG INPUT:", {
          workspaceId: data.workspaceId,
          chatId: data.chatId,
          messageCount: Array.isArray(data.messages) ? data.messages.length : null
        });

        if (data.workspaceId && data.chatId) {
          const library = readPromptLibrary();

          workspace = library.workspaces.find(
            w => String(w.id) === String(data.workspaceId)
          );

          if (!workspace) {
            return send(res, 404, JSON.stringify({ error: "Workspace not found" }));
          }

          workspaceChat = (workspace.chats || []).find(
            c => String(c.id) === String(data.chatId)
          );

          if (!workspaceChat) {
            return send(res, 404, JSON.stringify({ error: "Chat not found" }));
          }
        }

        if (!Array.isArray(data.messages)) {
          return send(
            res,
            400,
            JSON.stringify({ error: "Invalid messages" })
          );
        }

        const lastUserMessage = [...data.messages]
          .reverse()
          .find(message => message && message.role === "user");

        const currentUserText = String(
          lastUserMessage?.content || ""
        ).trim();

        const normalizedCurrentUserText = currentUserText
          .toLowerCase()
          .replace(/[?!.,]+$/g, "")
          .trim();

        const isDirectTimeQuestion = [
          "מה השעה",
          "מה השעה עכשיו",
          "מה השעה בישראל",
          "איזו שעה",
          "איזה שעה"
        ].includes(normalizedCurrentUserText);

        const isDirectDateQuestion = [
          "מה התאריך",
          "מה התאריך היום",
          "איזה תאריך היום",
          "איזה יום היום",
          "מה היום"
        ].includes(normalizedCurrentUserText);

        if (isDirectTimeQuestion || isDirectDateQuestion) {
          const now = new Date();

          const israelTime = new Intl.DateTimeFormat("he-IL", {
            timeZone: "Asia/Jerusalem",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false
          }).format(now);

          const israelDate = new Intl.DateTimeFormat("he-IL", {
            timeZone: "Asia/Jerusalem",
            day: "2-digit",
            month: "2-digit",
            year: "numeric"
          }).format(now);

          const directAnswer = isDirectTimeQuestion
            ? "השעה בישראל כרגע " + israelTime + "."
            : "התאריך בישראל היום הוא " + israelDate + ".";

          console.log(
            "INTENT ROUTER: direct local time/date response - no model"
          );

          res.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive"
          });

          res.write(
            "data: " +
            JSON.stringify({
              choices: [
                {
                  delta: {
                    content: directAnswer
                  }
                }
              ]
            }) +
            "\n\n"
          );

          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }

        const cryptoPriceMatch =
          currentUserText.match(
            /(ביטקוין|bitcoin|btc|אתריום|ethereum|eth).*(מחיר|שער|עכשיו|כרגע|price|current|now)/i
          ) ||
          currentUserText.match(
            /(מחיר|שער|price).*(ביטקוין|bitcoin|btc|אתריום|ethereum|eth)/i
          );

        if (cryptoPriceMatch) {
          const lowerText = currentUserText.toLowerCase();

          const coinId =
            /אתריום|ethereum|\beth\b/i.test(lowerText)
              ? "ethereum"
              : "bitcoin";

          const coinName =
            coinId === "ethereum"
              ? "Ethereum"
              : "Bitcoin";

          const symbol =
            coinId === "ethereum"
              ? "ETHUSDT"
              : "BTCUSDT";

          try {
            const cryptoResponse = await fetch(
              "https://api.binance.com/api/v3/ticker/price?symbol=" +
              encodeURIComponent(symbol),
              {
                headers: {
                  "Accept": "application/json"
                }
              }
            );

            if (!cryptoResponse.ok) {
              throw new Error(
                "Binance HTTP " + cryptoResponse.status
              );
            }

            const cryptoData = await cryptoResponse.json();
            const price = Number(cryptoData.price);

            if (!Number.isFinite(price) || price <= 0) {
              throw new Error("Invalid Binance response");
            }

            const usd = new Intl.NumberFormat("en-US", {
              style: "currency",
              currency: "USD",
              maximumFractionDigits: 2
            }).format(price);

            const directAnswer =
              "מחיר " +
              coinName +
              " כרגע ב-Binance Spot הוא " +
              usd +
              ".";

            console.log(
              "INTENT ROUTER: DIRECT_CRYPTO_BINANCE",
              symbol,
              price
            );

            res.writeHead(200, {
              "Content-Type": "text/event-stream; charset=utf-8",
              "Cache-Control": "no-cache, no-transform",
              "Connection": "keep-alive"
            });

            res.write(
              "data: " +
              JSON.stringify({
                choices: [
                  {
                    delta: {
                      content: directAnswer
                    }
                  }
                ]
              }) +
              "\n\n"
            );

            res.write("data: [DONE]\n\n");
            res.end();
            return;

          } catch (cryptoErr) {
            console.error(
              "DIRECT CRYPTO BINANCE FAILED - falling back to web:",
              cryptoErr.message
            );
          }
        }

        const liveWebPatterns = [
          /תבדוק.*באינטרנט/i,
          /תחפש.*באינטרנט/i,
          /חפש.*באינטרנט/i,
          /בדוק.*באינטרנט/i,
          /תחפש.*ברשת/i,
          /חפש.*ברשת/i,

          /תמצא.*קישור/i,
          /מצא.*קישור/i,
          /קישור.*רשמי/i,
          /קישור.*עובד/i,
          /בדוק.*קישור/i,
          /תבדוק.*קישור/i,
          /הקישור.*עובד/i,
          /כתובת.*אתר/i,
          /אתר.*רשמי/i,
          /\burl\b/i,
          /\blink\b/i,

          /מה.*המחיר.*עכשיו/i,
          /כמה.*עולה.*עכשיו/i,
          /מחיר.*כרגע/i,
          /מחיר.*נוכחי/i,
          /שער.*עכשיו/i,

          /מה.*קרה.*היום/i,
          /מה.*חדש.*היום/i,
          /חדשות/i,
          /עדכונים.*אחרונים/i,
          /מידע.*עדכני/i,
          /מידע.*עדכנית/i,

          /מזג.*אוויר/i,
          /תחזית.*מזג/i,
          /טמפרטורה.*עכשיו/i,

          /מי.*כרגע.*(נשיא|ראש ממשלה|מנכ.?ל|שר|יו.?ר)/i,
          /מי.*היום.*(נשיא|ראש ממשלה|מנכ.?ל|שר|יו.?ר)/i,

          /ביטקוין.*(מחיר|שער|עכשיו|כרגע)/i,
          /bitcoin.*(price|current|now)/i,
          /ethereum.*(price|current|now)/i,

          /אתר.*רשמי/i,

          /latest/i,
          /current price/i,
          /today.*news/i,
          /news/i,
          /weather/i,
          /search.*web/i,
          /search.*internet/i
        ];

        const needsLiveWeb = liveWebPatterns.some(
          pattern => pattern.test(currentUserText)
        );

        const marketNewsPatterns = [
          /חדשות/i,
          /שוק.*ההון/i,
          /בורסה/i,
          /מניות/i,
          /מניה/i,
          /כלכלה/i,
          /פד/i,
          /ריבית/i,
          /אינפלציה/i,
          /דוח.*רבעוני/i,
          /תוצאות.*רבעון/i,
          /earnings/i,
          /guidance/i,
          /stock/i,
          /stocks/i,
          /market/i,
          /economy/i,
          /economic/i,
          /fed/i,
          /powell/i,
          /inflation/i,
          /nvda/i,
          /nvidia/i,
          /tsla/i,
          /tesla/i,
          /pltr/i,
          /palantir/i
        ];

        const needsMarketX =
          needsLiveWeb &&
          marketNewsPatterns.some(
            pattern => pattern.test(currentUserText)
          );

        const webGroundingMessage = needsLiveWeb
          ? await runDirectWebGrounding(currentUserText)
          : null;

        console.log(
          "WEB GROUNDING ROUTER:",
          webGroundingMessage ? "DIRECT_WEB_READY" : needsLiveWeb ? "DIRECT_WEB_FAILED" : "NONE"
        );

        const xSearchContextMessage = needsMarketX
          ? await runDirectXSearch(currentUserText)
          : null;

        console.log(
          "X CONTEXT ROUTER:",
          xSearchContextMessage ? "DIRECT_X_READY" : needsMarketX ? "DIRECT_X_FAILED" : "NONE"
        );

        const liveWebMessage = needsLiveWeb
          ? {
              role: "system",
              content: needsMarketX
                ? (
                    "LIVE MARKET/ECONOMIC INFORMATION REQUIRED. " +
                    "Direct X/Twitter search context has already been collected and supplied to you in this request. " +
                    "Do NOT claim that X access or an X tool is unavailable. " +
                    "You MUST use web_search for reliable news outlets, official company sources, filings, and authoritative information, and combine those results with the supplied X context. " +
                    "Use the supplied X context as an additional real-time signal source for recent posts and discussion on X. " +
                    "X must supplement the web, never replace reliable web or official sources. " +
                    "Clearly distinguish confirmed facts from reports, rumors, opinions, or market sentiment found only on X. " +
                    "VERIFIED NEWS MODE IS ACTIVE. " +
                    "Every current factual claim in your answer must be supported by information returned by web_search or by the supplied X context in THIS request. " +
                    "Do not add current facts from model memory, prior knowledge, assumptions, or plausible-sounding details. " +
                    "If you cannot verify a claim from the current sources, explicitly say 'לא הצלחתי לאמת את זה' instead of filling the gap. " +
                    "For every major news item or important factual claim, include a 'מקור:' line with the direct source URL used for that claim. " +
                    "For X-derived claims, include the direct X post URL and clearly label the item as confirmed fact, analyst opinion, investor sentiment, speculation, or rumor as appropriate. " +
                    "If an important X claim is not independently confirmed by a reliable web or official source, do not present it as confirmed. " +
                    "If reliable sources disagree, state that they disagree and explain what each source reports. " +
                    "Do not invent URLs, publication names, numbers, dates, military deployments, prices, quotes, or statistics. " +
                    "Prefer primary and authoritative sources, then reputable news organizations. " +
                    "For market, stock, company, earnings, macroeconomic, or investing-news questions, organize the answer using these sections when relevant: " +
                    "1) 'חדשות מאומתות' - confirmed developments from official sources and reputable news organizations; " +
                    "2) 'מה אומרים ב-X' - analyst, investor, trader, and community discussion, clearly marked as opinion, sentiment, speculation, or rumor where appropriate; " +
                    "3) 'מה זה אומר למשקיע' - a concise interpretation of potential bullish factors, risks, catalysts, and what to watch next. " +
                    "Do not force a section if there is no meaningful information for it. " +
                    "Keep facts and interpretation separate."
                  )
                : (
                    "LIVE INFORMATION REQUIRED. VERIFIED NEWS MODE IS ACTIVE. " +
                    "You MUST use web_search before answering. " +
                    "Every current factual claim in the answer must be supported by information returned by web_search in THIS request. " +
                    "Do not add current facts from model memory, prior knowledge, assumptions, or plausible-sounding details. " +
                    "If you cannot verify something from the current search results, explicitly say 'לא הצלחתי לאמת את זה'. " +
                    "For every major development or important factual claim, include a 'מקור:' line with the direct URL used for that claim. " +
                    "Do not invent URLs, publication names, dates, numbers, prices, quotes, military deployments, statistics, or events. " +
                    "If reliable sources disagree, say so and describe the disagreement. " +
                    "Prefer primary or official sources and reputable news organizations. " +
                    "Use the freshest reliable information available and answer the user's actual question directly."
                  )
            }
          : null;

        console.log(
          "NEWS SOURCE ROUTER:",
          needsMarketX ? "WEB_PLUS_X" : needsLiveWeb ? "WEB_ONLY" : "NONE"
        );

        console.log(
          "INTENT ROUTER:",
          needsLiveWeb ? "LIVE_WEB" : "NORMAL_CHAT"
        );

        const mentionedWorkspaces = findMentionedWorkspaces(data.messages);

        console.log(
          "PROJECT MENTIONS:",
          mentionedWorkspaces.map(workspace => workspace.name)
        );

        const mentionSearchQuery = String(
          lastUserMessage?.content || ""
        );

        for (const mentionedWorkspace of mentionedWorkspaces) {
          const searchResults = searchWorkspaceContext(
            mentionedWorkspace,
            mentionSearchQuery
          );

          console.log(
            "WORKSPACE SEARCH:",
            mentionedWorkspace.name,
            searchResults.map(item => ({
              section: item.section,
              score: item.score,
              name: item.name || null,
              preview: item.content.slice(0, 120)
            }))
          );
        }

        // Only allow models from our approved list.
        console.log("Michael AI requested model:", data.model);
        const selectedModel = getAllowedModel(data.model || getDefaultModel());
        console.log("Michael AI selected model:", selectedModel?.id);

        if (!selectedModel) {
          return send(res, 400, JSON.stringify({ error: "Unsupported model" }));
        }

        const mentionSearchMessage = buildMentionSearchMessage(
          mentionedWorkspaces,
          mentionSearchQuery
        );

        const attachmentIds = Array.isArray(data.attachmentIds)
          ? data.attachmentIds.map(String)
          : [];

        const attachmentParts = [];

        for (const attachmentId of attachmentIds) {
          if (!/^[a-zA-Z0-9_-]+$/.test(attachmentId)) {
            continue;
          }

          const metadataPath = path.join(
            CHAT_UPLOADS_DIR,
            attachmentId + ".json"
          );

          if (!fs.existsSync(metadataPath)) {
            continue;
          }

          try {
            const metadata = JSON.parse(
              fs.readFileSync(metadataPath, "utf8")
            );

            const extractedText = String(
              metadata.extractedText || ""
            ).trim();

            if (!extractedText) {
              continue;
            }

            attachmentParts.push(
              "=== ATTACHED FILE: " +
              String(metadata.name || attachmentId) +
              " ===\n" +
              extractedText
            );

          } catch (attachmentErr) {
            console.error(
              "Unable to load chat attachment:",
              attachmentId,
              attachmentErr
            );
          }
        }

        const attachmentContextMessage =
          attachmentParts.length
            ? {
                role: "system",
                content:
                  "The user attached the following documents to the current message. " +
                  "When the user's current request asks about, refers to, summarizes, analyzes, or extracts information from an attached document, treat the attached document as the primary source for that request. " +
                  "Answer the current request directly from the attachment and do not introduce unrelated topics from earlier chat history, workspace memory, web results, or previous conversations unless the user explicitly asks for them. " +
                  "If the requested information is not present in the attachment, say that it is not present instead of filling the gap from unrelated context. " +
                  "Distinguish between documents by filename. " +
                  "Do not claim information is in a document unless it appears in the supplied content.\n\n" +
                  attachmentParts.join("\n\n")
              }
            : null;

        console.log(
          "CHAT ATTACHMENTS SENT TO MODEL:",
          attachmentIds.length,
          "requested,",
          attachmentParts.length,
          "loaded"
        );

        console.log(
          "MENTION CONTEXT SENT TO MODEL:",
          mentionSearchMessage
            ? mentionSearchMessage.content
            : "NONE"
        );

        // OpenClaw uses a separately owned session and preserves the model chosen in UI.
        if (selectedModel.id.startsWith("openclaw:")) {
          if (attachmentIds.length) {
            return send(res, 400, JSON.stringify({ error: "OpenClaw file attachments are not supported yet" }));
          }
          const chosenModel = selectedModel.id.slice("openclaw:".length);
          const rawId = String(data.chatId || "");
          const validId = /^[a-zA-Z0-9_-]{1,80}$/.test(rawId)
            ? rawId : require('crypto').randomUUID();
          const sessionId = 'michael-ai-' + validId;
          const prompt = currentUserText.slice(0, 16000);
          if (!prompt) return send(res, 400, JSON.stringify({ error: "Empty message" }));

          // Open SSE immediately; lightweight comments keep proxies connected.
          res.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-store",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no"
          });
          res.flushHeaders?.();
          res.write(': openclaw-started\n\n');
          let disconnected = false;
          const abort = new AbortController();
          res.once('close', () => { disconnected = true; abort.abort(); });
          const heartbeat = setInterval(() => {
            if (!disconnected && !res.writableEnded) res.write(': openclaw-working\n\n');
          }, 10000);
          const sendContent = (content) => {
            if (!disconnected && !res.writableEnded) {
              res.write('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n');
            }
          };
          try {
            const reply = await runOpenClaw(chosenModel, sessionId, prompt, abort.signal);
            sendContent(reply);
          } catch (error) {
            console.error('OpenClaw request error:', error.message);
            sendContent('OpenClaw לא הצליח להשלים את הבקשה. נסה שיחה חדשה או מודל אחר.');
          } finally {
            clearInterval(heartbeat);
            if (!disconnected && !res.writableEnded) res.end('data: [DONE]\n\n');
          }
          return;
        }

        const useHermes = selectedModel.id === "hermes-agent" || needsLiveWeb;

        if (!useHermes && !OPENROUTER_API_KEY) {
          return send(
            res,
            500,
            JSON.stringify({ error: "Missing OPENROUTER_API_KEY" })
          );
        }

        const targetUrl = useHermes
          ? HERMES_URL
          : OPENROUTER_URL;

        const targetApiKey = useHermes
          ? API_KEY
          : OPENROUTER_API_KEY;

        const apiModelId = selectedModel.id === "hermes-agent" ? "hermes-agent" : selectedModel.id;

        console.log(
          "CHAT ROUTE:",
          useHermes ? "HERMES_WEB" : "OPENROUTER_FAST",
          selectedModel.id
        );

        const response = await fetch(targetUrl, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${targetApiKey}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            model: apiModelId,
            messages: [
              ...(
                buildWorkspaceMemoryMessage(workspace)
                  ? [buildWorkspaceMemoryMessage(workspace)]
                  : []
              ),
              ...mentionedWorkspaces
                .filter(mentioned => !workspace || String(mentioned.id) !== String(workspace.id))
                .map(mentioned => buildWorkspaceMemoryMessage(mentioned))
                .filter(Boolean),
              ...(
                buildMentionSearchMessage(
                  mentionedWorkspaces,
                  mentionSearchQuery
                )
                  ? [
                      buildMentionSearchMessage(
                        mentionedWorkspaces,
                        mentionSearchQuery
                      )
                    ]
                  : []
              ),
              ...(
                attachmentContextMessage
                  ? [attachmentContextMessage]
                  : []
              ),
              ...(
                webGroundingMessage
                  ? [webGroundingMessage]
                  : []
              ),
              ...(
                xSearchContextMessage
                  ? [xSearchContextMessage]
                  : []
              ),
              ...(
                liveWebMessage
                  ? [liveWebMessage]
                  : []
              ),
              ...buildSmartContext(data.messages, {
                maxMessages: 12,
                maxChars: 18000
              })
            ],
            stream: true
          })
        });

        if (!response.ok) {
          const errorText = await response.text();

          res.writeHead(response.status, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store"
          });

          return res.end(errorText);
        }

        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-store",
          "Connection": "keep-alive",
          "X-Accel-Buffering": "no"
        });

        if (!response.body) {
          return res.end();
        }

        if (needsLiveWeb) {
          let rawLiveStream = "";

          for await (const chunk of response.body) {
            const debugChunk = Buffer.from(chunk).toString("utf8");

            console.log(
              "HERMES RAW STREAM:",
              debugChunk
            );

            rawLiveStream += debugChunk;
          }

          let liveAnswer = "";

          for (const line of rawLiveStream.split("\n")) {
            const trimmed = line.trim();

            if (!trimmed.startsWith("data:")) {
              continue;
            }

            const payload = trimmed.slice(5).trim();

            if (!payload || payload === "[DONE]") {
              continue;
            }

            try {
              const event = JSON.parse(payload);
              const delta =
                event?.choices?.[0]?.delta?.content;

              if (typeof delta === "string") {
                liveAnswer += delta;
              }
            } catch {
              // Ignore non-JSON or incomplete SSE events.
            }
          }

          console.log(
            "LIVE WEB ANSWER BUFFERED:",
            liveAnswer.length,
            "chars - verifying links before delivery"
          );

          const verification =
            await verifyAnswerLinks(liveAnswer);

          const verifiedAnswer =
            verification.answer || liveAnswer;

          console.log(
            "LIVE WEB LINK VERIFICATION COMPLETE:",
            verification.results.length,
            "URLs checked,",
            verification.results.filter(item => item.ok).length,
            "verified"
          );

          res.write(
            "data: " +
            JSON.stringify({
              choices: [
                {
                  delta: {
                    content: verifiedAnswer
                  }
                }
              ]
            }) +
            "\n\n"
          );

          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }

        for await (const chunk of response.body) {
          const debugChunk = Buffer.from(chunk).toString("utf8");

          console.log(
            "OPENROUTER RAW STREAM:",
            debugChunk
          );

          res.write(chunk);
        }

        res.end();

      } catch (err) {
        console.error(err);

        if (!res.headersSent) {
          return send(
            res,
            500,
            JSON.stringify({ error: "Server error" })
          );
        }

        res.end();
      }
    });

    return;
  }

  

// Discovered Group approve/reject
{
  const discoveredActionPath = req.url
    .split("?")[0]
    .split("/")
    .filter(Boolean);

  if (
    req.method === "POST" &&
    discoveredActionPath.length === 8 &&
    discoveredActionPath[0] === "api" &&
    discoveredActionPath[1] === "workspaces" &&
    discoveredActionPath[3] === "agents" &&
    discoveredActionPath[5] === "discovered-groups" &&
    ["approve", "reject"].includes(discoveredActionPath[7])
  ) {
    console.log(
      "Discovered Group API request:",
      req.method,
      req.url
    );

    const workspaceId =
      decodeURIComponent(discoveredActionPath[2]);

    const finderId =
      decodeURIComponent(discoveredActionPath[4]);

    const groupId =
      decodeURIComponent(discoveredActionPath[6]);

    const action = discoveredActionPath[7];

    try {
      const library = readPromptLibrary();

      const workspace =
        (library.workspaces || []).find(
          w => String(w.id) === String(workspaceId)
        );

      if (!workspace) {
        return send(res, 404, JSON.stringify({
          error: "Workspace not found"
        }));
      }

      const finder =
        (workspace.agents || []).find(
          a => String(a.id) === String(finderId)
        );

      if (!finder) {
        return send(res, 404, JSON.stringify({
          error: "Finder Agent not found"
        }));
      }

      const group =
        (finder.discoveredGroups || []).find(
          g => String(g.id) === String(groupId)
        );

      if (!group) {
        return send(res, 404, JSON.stringify({
          error: "Discovered group not found"
        }));
      }

      if (action === "approve") {
        const publisher =
          (workspace.agents || []).find(
            a => a.name === "Facebook Publisher"
          );

        if (!publisher) {
          return send(res, 404, JSON.stringify({
            error: "Facebook Publisher not found"
          }));
        }

        publisher.connections =
          Array.isArray(publisher.connections)
            ? publisher.connections
            : [];

        let facebookConnection =
          publisher.connections.find(
            connection =>
              connection.type === "facebook"
          );

        if (!facebookConnection) {
          facebookConnection = {
            type: "facebook",
            groups: []
          };

          publisher.connections.push(
            facebookConnection
          );
        }

        facebookConnection.groups =
          Array.isArray(facebookConnection.groups)
            ? facebookConnection.groups
            : [];

        const normalizeUrl = value =>
          String(value || "")
            .trim()
            .replace(/\/+$/, "");

        const groupUrl = normalizeUrl(group.url);

        const alreadyExists =
          facebookConnection.groups.some(
            url =>
              normalizeUrl(url) === groupUrl
          );

        if (!alreadyExists && groupUrl) {
          facebookConnection.groups.push(groupUrl);
        }

        group.status = "approved";
        group.approvedAt = Date.now();
        group.rejectedAt = null;
      }

      if (action === "reject") {
        group.status = "rejected";
        group.rejectedAt = Date.now();
        group.approvedAt = null;
      }

      workspace.activity =
        workspace.activity || [];

      workspace.activity.unshift({
        id: Date.now().toString(),
        type:
          action === "approve"
            ? "facebook_group_approved"
            : "facebook_group_rejected",
        resource: "agents",
        resourceId: finder.id,
        name: group.name,
        groupId: group.id,
        groupUrl: group.url,
        createdAt: Date.now()
      });

      writePromptLibrary(library);

      return send(res, 200, JSON.stringify({
        success: true,
        action,
        group
      }));

    } catch (err) {
      console.error(
        "Discovered Group action failed:",
        err
      );

      return send(res, 500, JSON.stringify({
        error: "Discovered Group action failed"
      }));
    }
  }
}



// Create post draft for discovered Facebook group
{
  const createPostPath = req.url
    .split("?")[0]
    .split("/")
    .filter(Boolean);

  if (
    req.method === "POST" &&
    createPostPath.length === 8 &&
    createPostPath[0] === "api" &&
    createPostPath[1] === "workspaces" &&
    createPostPath[3] === "agents" &&
    createPostPath[5] === "discovered-groups" &&
    createPostPath[7] === "create-post"
  ) {
    const workspaceId =
      decodeURIComponent(createPostPath[2]);

    const agentId =
      decodeURIComponent(createPostPath[4]);

    const groupId =
      decodeURIComponent(createPostPath[6]);

    try {
      const library = readPromptLibrary();

      const workspace =
        (library.workspaces || []).find(
          w => String(w.id) === String(workspaceId)
        );

      if (!workspace) {
        return send(res, 404, JSON.stringify({
          error: "Workspace not found"
        }));
      }

      const agent =
        (workspace.agents || []).find(
          a => String(a.id) === String(agentId)
        );

      if (!agent) {
        return send(res, 404, JSON.stringify({
          error: "Agent not found"
        }));
      }

      const group =
        (agent.discoveredGroups || []).find(
          g => String(g.id) === String(groupId)
        );

      if (!group) {
        return send(res, 404, JSON.stringify({
          error: "Discovered group not found"
        }));
      }

      const input = [
        "Create ONE Facebook post draft for ivrit4ru.app.",
        "",
        "IMPORTANT:",
        "- Draft only.",
        "- Do NOT publish anything.",
        "- Do NOT join the group.",
        "- Do NOT interact with Facebook or users.",
        "",
        "Target Facebook group:",
        "Name: " + (group.name || ""),
        "URL: " + (group.url || ""),
        "Relevance score: " +
          (group.score !== null &&
           group.score !== undefined
            ? group.score + "/100"
            : "Unknown"),
        "Why relevant: " + (group.reason || "Unknown"),
        "Activity: " + (group.active || "Unknown"),
        "Promotion policy: " +
          (group.promotion || "Unknown"),
        "Restrictions: " +
          (group.restrictions || "Unknown"),
        "",
        "Website:",
        "https://ivrit4ru.app/",
        "",
        "Write a short Russian-language Facebook post specifically suited to this group's audience.",
        "",
        "Requirements:",
        "- Natural Russian.",
        "- Helpful, friendly and non-spammy.",
        "- Explain that ivrit4ru.app is a free Hebrew-learning website for Russian speakers.",
        "- Mention practical Hebrew learning.",
        "- Include https://ivrit4ru.app/",
        "- Do not claim anything about the group that was not verified.",
        "- Do not pretend to be a group member.",
        "- Avoid exaggerated marketing language.",
        "",
        "Return exactly this structure:",
        "POST_ANGLE:",
        "<one short sentence explaining the angle>",
        "",
        "POST_DRAFT:",
        "<the finished Russian Facebook post>"
      ].join("\n");

      const runResponse = await fetch(
        "http://127.0.0.1:8642/v1/runs",
        {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${API_KEY}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            input,
            session_id:
              "michael-ai-create-post-" +
              workspaceId +
              "-" +
              groupId
          })
        }
      );

      const responseText =
        await runResponse.text();

      if (!runResponse.ok) {
        return send(
          res,
          runResponse.status,
          JSON.stringify({
            error: "Hermes draft run failed",
            details: responseText
          })
        );
      }

      let runData;

      try {
        runData = JSON.parse(responseText);
      } catch {
        return send(res, 502, JSON.stringify({
          error: "Invalid Hermes response"
        }));
      }

      const runId = runData.run_id || null;

      group.postDraftRunId = runId;
      group.postDraftStatus =
        runData.status || "started";

      writePromptLibrary(library);

      if (runId) {
        (async () => {
          try {
            let finalRun = null;

            for (
              let attempt = 0;
              attempt < 60;
              attempt++
            ) {
              await new Promise(
                resolve =>
                  setTimeout(resolve, 2000)
              );

              const statusResponse =
                await fetch(
                  "http://127.0.0.1:8642/v1/runs/" +
                  encodeURIComponent(runId),
                  {
                    headers: {
                      "Authorization":
                        `Bearer ${API_KEY}`
                    }
                  }
                );

              if (!statusResponse.ok) {
                continue;
              }

              finalRun =
                await statusResponse.json();

              if (
                finalRun.status === "completed" ||
                finalRun.status === "failed" ||
                finalRun.status === "cancelled"
              ) {
                break;
              }
            }

            if (!finalRun) {
              return;
            }

            const latestLibrary =
              readPromptLibrary();

            const latestWorkspace =
              (latestLibrary.workspaces || [])
                .find(
                  w =>
                    String(w.id) ===
                    String(workspaceId)
                );

            if (!latestWorkspace) {
              return;
            }

            const latestAgent =
              (latestWorkspace.agents || [])
                .find(
                  a =>
                    String(a.id) ===
                    String(agentId)
                );

            if (!latestAgent) {
              return;
            }

            const latestGroup =
              (latestAgent.discoveredGroups || [])
                .find(
                  g =>
                    String(g.id) ===
                    String(groupId)
                );

            if (!latestGroup) {
              return;
            }

            const output =
              String(finalRun.output || "");

            const angleMatch = output.match(
              /POST_ANGLE:\s*([\s\S]*?)(?=\n\s*POST_DRAFT:)/i
            );

            const draftMatch = output.match(
              /POST_DRAFT:\s*([\s\S]*)$/i
            );

            latestGroup.postAngle =
              angleMatch
                ? angleMatch[1].trim()
                : "";

            latestGroup.postDraft =
              draftMatch
                ? draftMatch[1].trim()
                : output.trim();

            latestGroup.postDraftStatus =
              finalRun.status;

            latestGroup.postDraftRunId =
              runId;

            latestGroup.postDraftCreatedAt =
              Date.now();

            latestWorkspace.activity =
              latestWorkspace.activity || [];

            latestWorkspace.activity.unshift({
              id: Date.now().toString(),
              type: "facebook_group_post_draft_created",
              resource: "agents",
              resourceId: latestAgent.id,
              name: latestGroup.name,
              groupId: latestGroup.id,
              runId,
              createdAt: Date.now()
            });

            writePromptLibrary(
              latestLibrary
            );

            console.log(
              "Group post draft saved:",
              latestGroup.name,
              runId,
              finalRun.status
            );

          } catch (err) {
            console.error(
              "Group post draft polling failed:",
              err
            );
          }
        })();
      }

      return send(res, 202, JSON.stringify({
        success: true,
        groupId: group.id,
        runId,
        status: runData.status
      }));

    } catch (err) {
      console.error(
        "Create Group Post error:",
        err
      );

      return send(res, 500, JSON.stringify({
        error: "Create post draft failed"
      }));
    }
  }
}


// Run Workspace Agent through Hermes
if (
  req.method === "POST" &&
  workspacePath.length === 6 &&
  workspacePath[0] === "api" &&
  workspacePath[1] === "workspaces" &&
  workspacePath[3] === "agents" &&
  workspacePath[5] === "run"
) {
  const workspaceId = decodeURIComponent(workspacePath[2]);
  const agentId = decodeURIComponent(workspacePath[4]);

  try {
    const library = readPromptLibrary();

    const workspace = library.workspaces.find(
      w => String(w.id) === String(workspaceId)
    );

    if (!workspace) {
      return send(res, 404, JSON.stringify({
        error: "Workspace not found"
      }));
    }

    const agent = (workspace.agents || []).find(
      a => String(a.id) === String(agentId)
    );

    if (!agent) {
      return send(res, 404, JSON.stringify({
        error: "Agent not found"
      }));
    }

    if (
      agent.rateLimitCooldownUntil &&
      Date.now() < Number(agent.rateLimitCooldownUntil)
    ) {
      const secondsLeft = Math.ceil(
        (Number(agent.rateLimitCooldownUntil) - Date.now()) / 1000
      );

      return send(res, 429, JSON.stringify({
        error: "Agent is in rate-limit cooldown",
        secondsLeft
      }));
    }

    const facebookConnection = (agent.connections || []).find(
      connection => connection.type === "facebook"
    );

    const allowedFacebookGroups =
      facebookConnection && Array.isArray(facebookConnection.groups)
        ? facebookConnection.groups.filter(Boolean)
        : [];

    // Pick a specific retry post when requested, otherwise the next eligible post.
    const contentQueue = Array.isArray(agent.contentQueue)
      ? agent.contentQueue
      : [];

    const retryPostId = String(
      req.headers["x-retry-post-id"] || ""
    ).trim();

    const statusCheckPostId = String(
      req.headers["x-status-check-post-id"] || ""
    ).trim();

    const now = Date.now();

    let queuedPost = null;
    let isStatusCheck = false;

    if (statusCheckPostId) {
      queuedPost = contentQueue.find(
        post => post && String(post.id) === statusCheckPostId
      ) || null;

      if (!queuedPost) {
        return send(res, 404, JSON.stringify({
          error: "Status check post not found"
        }));
      }

      isStatusCheck = true;

    } else if (retryPostId) {
      queuedPost = contentQueue.find(
        post => post && String(post.id) === retryPostId
      ) || null;

      if (!queuedPost) {
        return send(res, 404, JSON.stringify({
          error: "Retry post not found"
        }));
      }

      if (queuedPost.status === "published") {
        return send(res, 400, JSON.stringify({
          error: "Post is already published"
        }));
      }
    } else {
      const isEligible = post => {
        if (!post || post.status !== "scheduled") {
          return false;
        }

        if (
          post.timing === "now" ||
          post.timing === "next"
        ) {
          return true;
        }

        if (post.timing === "scheduled" && post.scheduledAt) {
          const raw = String(post.scheduledAt);

          const israelOffset =
            new Intl.DateTimeFormat("en-US", {
              timeZone: "Asia/Jerusalem",
              timeZoneName: "longOffset"
            })
            .formatToParts(new Date())
            .find(part => part.type === "timeZoneName")
            ?.value
            ?.replace("GMT", "") || "+03:00";

          const scheduledTime = Date.parse(
            raw + israelOffset
          );

          return Number.isFinite(scheduledTime) &&
            scheduledTime <= now;
        }

        return false;
      };

      queuedPost =
        contentQueue.find(
          post => isEligible(post) && post.timing === "now"
        ) ||
        contentQueue.find(isEligible) ||
        null;
    }

    // A queued post may target only an allowed Facebook group.
    if (
      queuedPost &&
      queuedPost.targetGroup &&
      !allowedFacebookGroups.includes(queuedPost.targetGroup)
    ) {
      return send(res, 400, JSON.stringify({
        error: "Queued post targets a Facebook group that is not allowed"
      }));
    }

    const queuedImages =
      queuedPost && Array.isArray(queuedPost.images)
        ? queuedPost.images
        : [];

    const queuedPostInstructions = queuedPost
      ? (
          isStatusCheck
            ? [
                "",
                "IMPORTANT - This is a READ-ONLY FACEBOOK STATUS CHECK.",
                "Do not publish, create, submit, edit, delete, like, react, comment, share, or resubmit anything.",
                "Do not click any Publish/Post/Submit button.",
                "Queue Post ID: " + queuedPost.id,
                "Public Post ID: " + (queuedPost.publicId || "Unavailable"),
                "Target Facebook Group: " +
                  (queuedPost.targetGroup || "Unknown"),
                "",
                "Original queued content:",
                queuedPost.text || "",
                "",
                "Use the existing Facebook browser session only to inspect the current state of this exact post.",
                "Determine whether it is:",
                "- Pending approval",
                "- Published",
                "- Rejected or removed",
                "- Unknown if you cannot verify",
                "",
                "If Facebook shows CAPTCHA, checkpoint, restriction, warning, or login request, stop immediately.",
                "Report the Queue Post ID, status, verification method, and direct Post URL/Post ID if actually available.",
                "Never invent a URL, ID, status, or verification evidence."
              ].join("\n")
            : [
                "",
                "IMPORTANT - A Content Queue post is assigned to this run.",
                "Do not create a different post.",
                "Queue Post ID: " + queuedPost.id,
                "Content mode: " + queuedPost.mode,
                "Target Facebook Group: " +
                  (queuedPost.targetGroup || "Choose one allowed group"),
                "",
                "Queued content:",
                queuedPost.text || "",
                "",
                "Attached image files:",
                queuedImages.length
                  ? queuedImages.map(image => image.path).join("\n")
                  : "None",
                "",
                queuedPost.mode === "exact"
                  ? "Publish the queued text exactly as provided. Do not rewrite it."
                  : queuedPost.mode === "rewrite"
                    ? "You may improve the wording naturally, while preserving the meaning, website and purpose."
                    : "Use the queued content as the idea/instructions and create the final Facebook post.",
                "",
                queuedImages.length
                  ? "Attach the listed image file(s) to the Facebook post. Do not substitute other images."
                  : "No image attachment is required.",
                "",
                "This run is a PUBLISH action, not a follow-up check.",
                "After the attempt, clearly report the Queue Post ID and publication status."
              ].join("\n")
        )
      : [
          "",
          "NO PUBLISH ACTION.",
          "No eligible Content Queue post is assigned to this run.",
          "Do not create, compose, publish, submit, or schedule any Facebook post.",
          "Do not choose a Facebook group.",
          "Do not interact with Facebook for publishing purposes.",
          "Report clearly: No eligible Content Queue post."
        ].join("\n");

    const input = [
      "You are running as the following Michael AI Agent.",
      "",
      "Agent name: " + agent.name,
      "",
      "Instructions:",
      agent.instructions || "",
      "",
      "Allowed Facebook Groups:",
      allowedFacebookGroups.length
        ? allowedFacebookGroups.map((url, index) =>
            (index + 1) + ". " + url
          ).join("\n")
        : "None configured.",
      "",
      "Facebook safety rules:",
      "- Use only Facebook groups listed under Allowed Facebook Groups.",
      "- Never post to any other Facebook group.",
      "- Use at most one Facebook group per run.",
      "- If Facebook shows a CAPTCHA, checkpoint, restriction, warning, or login request, stop immediately.",
      "- Do not attempt to bypass Facebook security or group restrictions.",
      queuedPostInstructions,
      "",
      "Execute the task according to these instructions.",
      "Use available tools when required."
    ].join("\n");

    const runResponse = await fetch(
      "http://127.0.0.1:8642/v1/runs",
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${API_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          input,
          session_id: "michael-ai-" + workspaceId + "-" + agentId
        })
      }
    );

    const responseText = await runResponse.text();

    if (!runResponse.ok) {
      console.error("Hermes Agent Run failed:", responseText);

      if (runResponse.status === 429) {
        agent.rateLimitCooldownUntil = Date.now() + (5 * 60 * 1000);
        agent.rateLimitLastError = responseText;
        writePromptLibrary(library);

        return send(res, 429, JSON.stringify({
          error: "Hermes rate limit reached",
          cooldownMinutes: 5,
          retryAfter: agent.rateLimitCooldownUntil,
          details: responseText
        }));
      }

      return send(res, runResponse.status, JSON.stringify({
        error: "Hermes run failed",
        details: responseText
      }));
    }

    let runData;

    try {
      runData = JSON.parse(responseText);
    } catch {
      return send(res, 502, JSON.stringify({
        error: "Invalid Hermes response"
      }));
    }

    agent.lastRunId = runData.run_id || null;
    agent.lastRunStatus = runData.status || "started";
    agent.lastRunAt = Date.now();

    if (queuedPost && runData.run_id) {
      if (isStatusCheck) {
        queuedPost.followUp = queuedPost.followUp || {};
        queuedPost.followUp.lastCheckRunId = runData.run_id;
        queuedPost.followUp.lastCheckedAt = Date.now();
      } else {
        queuedPost.status = "running";
        queuedPost.runId = runData.run_id;
        queuedPost.startedAt = Date.now();
      }
    }

    workspace.activity = workspace.activity || [];

    workspace.activity.unshift({
      id: Date.now().toString(),
      type: "agent_run_started",
      resource: "agents",
      resourceId: agent.id,
      name: agent.name,
      runId: runData.run_id || null,
      createdAt: Date.now()
    });

    writePromptLibrary(library);

    // Poll Hermes in the background and save the final result
    const runId = runData.run_id;

    if (runId) {
      (async () => {
        try {
          let finalRun = null;

          for (let attempt = 0; attempt < 60; attempt++) {
            await new Promise(resolve => setTimeout(resolve, 2000));

            const statusResponse = await fetch(
              "http://127.0.0.1:8642/v1/runs/" + encodeURIComponent(runId),
              {
                headers: {
                  "Authorization": `Bearer ${API_KEY}`
                }
              }
            );

            if (!statusResponse.ok) {
              console.error(
                "Hermes run status failed:",
                runId,
                statusResponse.status
              );
              continue;
            }

            finalRun = await statusResponse.json();

            if (
              finalRun.status === "completed" ||
              finalRun.status === "failed" ||
              finalRun.status === "cancelled"
            ) {
              break;
            }
          }

          if (!finalRun) return;

          const latestLibrary = readPromptLibrary();

          const latestWorkspace = latestLibrary.workspaces.find(
            w => String(w.id) === String(workspaceId)
          );

          if (!latestWorkspace) return;

          const latestAgent = (latestWorkspace.agents || []).find(
            a => String(a.id) === String(agentId)
          );

          if (latestAgent) {
            latestAgent.lastRunId = runId;
            latestAgent.lastRunStatus = finalRun.status;
            latestAgent.lastRunAt = Date.now();

            // Update the Content Queue post assigned to this run.
            const queue = Array.isArray(latestAgent.contentQueue)
              ? latestAgent.contentQueue
              : [];

            const queuePost = queue.find(post => {
              if (!post) return false;

              if (String(post.runId || "") === String(runId)) {
                return true;
              }

              if (
                post.followUp &&
                String(post.followUp.lastCheckRunId || "") === String(runId)
              ) {
                return true;
              }

              return false;
            });

            if (queuePost) {
              const output = String(finalRun.output || "");
              const lower = output.toLowerCase();

              let postStatus = "unknown";

              if (
                finalRun.status === "failed" ||
                finalRun.status === "cancelled" ||
                lower.includes("failed") ||
                lower.includes("נכשל")
              ) {
                postStatus = "failed";
              } else if (
                lower.includes("rejected") ||
                lower.includes("removed") ||
                lower.includes("נדחה") ||
                lower.includes("הוסר")
              ) {
                postStatus = "rejected";
              } else if (
                lower.includes("pending approval") ||
                lower.includes("ממתין לאישור")
              ) {
                postStatus = "pending";
              } else if (
                lower.includes("published successfully") ||
                lower.includes("posted successfully") ||
                lower.includes("פורסם בהצלחה") ||
                lower.includes("נשלח בהצלחה")
              ) {
                postStatus = "published";
              }

              if (isStatusCheck) {
                queuePost.followUp = queuePost.followUp || {};
                queuePost.followUp.enabled = true;
                queuePost.followUp.lastCheckedAt = Date.now();
                queuePost.followUp.status = postStatus;
                queuePost.followUp.lastOutput = output.slice(0, 4000);

                if (
                  postStatus === "published" ||
                  postStatus === "pending" ||
                  postStatus === "rejected" ||
                  postStatus === "failed"
                ) {
                  queuePost.status = postStatus;
                }
              } else {
                queuePost.status = postStatus;
                queuePost.completedAt = Date.now();
                queuePost.lastOutput = output.slice(0, 4000);
              }

              // Save a direct Facebook post URL when Hermes reports one.
              const facebookUrlMatch = output.match(
                /https?:\/\/(?:www\.)?facebook\.com\/[^\s<>"']+/i
              );

              if (facebookUrlMatch) {
                queuePost.postUrl = facebookUrlMatch[0]
                  .replace(/[),.;]+$/, "");
              }

              // Prepare follow-up metadata.
              if (
                postStatus === "published" ||
                postStatus === "pending"
              ) {
                queuePost.followUp = queuePost.followUp || {};
                queuePost.followUp.enabled = true;
                queuePost.followUp.lastCheckedAt = null;
                queuePost.followUp.status = postStatus;
              }
            }
          }

          if (
            latestAgent &&
            latestAgent.name === "Facebook Group Finder"
          ) {
            const output = String(finalRun.output || "");

            const normalizeGroupUrl = value => {
              const match = String(value || "").match(
                /facebook\.com\/groups\/([^/?#\s]+)/i
              );

              if (!match) {
                return null;
              }

              return (
                "https://www.facebook.com/groups/" +
                match[1].replace(/\/+$/, "")
              );
            };

            const publisher =
              (latestWorkspace.agents || []).find(
                a => a.name === "Facebook Publisher"
              );

            const publisherFacebook =
              publisher &&
              Array.isArray(publisher.connections)
                ? publisher.connections.find(
                    connection =>
                      connection.type === "facebook"
                  )
                : null;

            const approvedUrls = new Set(
              (
                publisherFacebook &&
                Array.isArray(publisherFacebook.groups)
                  ? publisherFacebook.groups
                  : []
              )
                .map(normalizeGroupUrl)
                .filter(Boolean)
            );

            latestAgent.discoveredGroups =
              Array.isArray(latestAgent.discoveredGroups)
                ? latestAgent.discoveredGroups
                : [];

            const existingUrls = new Set(
              latestAgent.discoveredGroups
                .map(group =>
                  normalizeGroupUrl(group.url)
                )
                .filter(Boolean)
            );

            const blocks = output.split(
              /\n(?=\d+\.\s+)/
            );

            let added = 0;
            let skippedApproved = 0;
            let skippedExisting = 0;

            for (const block of blocks) {
              const nameMatch = block.match(
                /^\d+\.\s+(.+)$/m
              );

              const urlMatch = block.match(
                /^URL:\s*(https?:\/\/\S+)/m
              );

              if (!nameMatch || !urlMatch) {
                continue;
              }

              const normalizedUrl =
                normalizeGroupUrl(urlMatch[1]);

              if (!normalizedUrl) {
                continue;
              }

              if (approvedUrls.has(normalizedUrl)) {
                skippedApproved++;
                continue;
              }

              if (existingUrls.has(normalizedUrl)) {
                skippedExisting++;
                continue;
              }

              const scoreMatch = block.match(
                /^Relevance:\s*(\d{1,3})\/100/m
              );

              const reasonMatch = block.match(
                /^Why relevant:\s*(.+)$/m
              );

              const activeMatch = block.match(
                /^Appears active:\s*(.+)$/m
              );

              const promotionMatch = block.match(
                /^Promotional or educational posts allowed:\s*(.+)$/m
              );

              const restrictionsMatch = block.match(
                /^Posting restrictions or approval:\s*(.+)$/m
              );

              const score = scoreMatch
                ? Math.max(
                    0,
                    Math.min(
                      100,
                      Number(scoreMatch[1])
                    )
                  )
                : null;

              latestAgent.discoveredGroups.push({
                id:
                  Date.now().toString() +
                  "-" +
                  String(added + 1),
                name: nameMatch[1].trim(),
                url: normalizedUrl,
                reason: reasonMatch
                  ? reasonMatch[1].trim()
                  : "",
                score,
                active: activeMatch
                  ? activeMatch[1].trim()
                  : "Unknown",
                promotion: promotionMatch
                  ? promotionMatch[1].trim()
                  : "Unknown",
                restrictions: restrictionsMatch
                  ? restrictionsMatch[1].trim()
                  : "Unknown",
                status: "pending",
                sourceRunId: runId,
                discoveredAt: Date.now()
              });

              existingUrls.add(normalizedUrl);
              added++;
            }

            console.log(
              "Group Finder structured report saved:",
              added,
              "new;",
              skippedApproved,
              "already approved;",
              skippedExisting,
              "already discovered"
            );
          }

          latestWorkspace.results = latestWorkspace.results || [];
          latestWorkspace.activity = latestWorkspace.activity || [];

          latestWorkspace.results.unshift({
            id: Date.now().toString(),
            type: "agent_run",
            agentId,
            agentName: agent.name,
            runId,
            status: finalRun.status,
            output: finalRun.output || "",
            postId: queuedPost ? queuedPost.id : null,
            publicId: queuedPost ? queuedPost.publicId || null : null,
            action: isStatusCheck ? "status_check" : "run",
            createdAt: Date.now()
          });

          latestWorkspace.activity.unshift({
            id: (Date.now() + 1).toString(),
            type: "agent_run_" + finalRun.status,
            resource: "agents",
            resourceId: agentId,
            name: agent.name,
            runId,
            createdAt: Date.now()
          });

          writePromptLibrary(latestLibrary);

          console.log(
            "Agent result saved:",
            agent.name,
            runId,
            finalRun.status
          );

          sendCriticalTelegramAlert(
            latestWorkspace,
            agent,
            finalRun
          );

        } catch (err) {
          console.error("Agent result polling failed:", err);
        }
      })();
    }

    return send(res, 202, JSON.stringify({
      success: true,
      agentId: agent.id,
      agentName: agent.name,
      runId: runData.run_id,
      status: runData.status
    }));

  } catch (err) {
    console.error("Agent Run error:", err);

    return send(res, 500, JSON.stringify({
      error: "Agent run failed"
    }));
  }
}


// Run Workspace Task through Hermes
if (
req.method === "POST" &&
workspacePath.length === 6 &&
workspacePath[0] === "api" &&
workspacePath[1] === "workspaces" &&
workspacePath[3] === "tasks" &&
workspacePath[5] === "run"
) {
const workspaceId = decodeURIComponent(workspacePath[2]);
const taskId = decodeURIComponent(workspacePath[4]);

try {
  const library = readPromptLibrary();

  const workspace = library.workspaces.find(
    w => String(w.id) === String(workspaceId)
  );

  if (!workspace) {
    return send(res, 404, JSON.stringify({
      error: "Workspace not found"
    }));
  }

  const task = (workspace.tasks || []).find(
    t => String(t.id) === String(taskId)
  );

  if (!task) {
    return send(res, 404, JSON.stringify({
      error: "Task not found"
    }));
  }

  const instructions = String(
    task.instructions || ""
  ).trim();

  if (!instructions) {
    return send(res, 400, JSON.stringify({
      error: "Task instructions are required"
    }));
  }

  const input = [
    "You are running a scheduled Michael AI Task.",
    "",
    "Task name: " + task.name,
    "",
    "Instructions:",
    instructions,
    "",
    "Execute the task according to these instructions.",
    "Use available tools when required.",
    "",
    "Return a clear final report of what you did and found."
  ].join("\n");

  const runResponse = await fetch(
    "http://127.0.0.1:8642/v1/runs",
    {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        input,
        session_id:
          "michael-ai-task-" +
          workspaceId +
          "-" +
          taskId
      })
    }
  );

  const responseText = await runResponse.text();

  if (!runResponse.ok) {
    console.error(
      "Hermes Task Run failed:",
      responseText
    );

    return send(
      res,
      runResponse.status,
      JSON.stringify({
        error: "Hermes task run failed",
        details: responseText
      })
    );
  }

  let runData;

  try {
    runData = JSON.parse(responseText);
  } catch {
    return send(res, 502, JSON.stringify({
      error: "Invalid Hermes response"
    }));
  }

  const runId = runData.run_id || null;

  task.lastRunId = runId;
  task.lastRunAt = Date.now();
  task.lastRunStatus =
    runData.status || "started";

  workspace.activity =
    workspace.activity || [];

  workspace.activity.unshift({
    id: Date.now().toString(),
    type: "task_run_started",
    resource: "tasks",
    resourceId: task.id,
    name: task.name,
    runId,
    createdAt: Date.now()
  });

  writePromptLibrary(library);

  if (runId) {
    (async () => {
      try {
        let finalRun = null;

        for (
          let attempt = 0;
          attempt < 60;
          attempt++
        ) {
          await new Promise(
            resolve => setTimeout(resolve, 2000)
          );

          const statusResponse = await fetch(
            "http://127.0.0.1:8642/v1/runs/" +
            encodeURIComponent(runId),
            {
              headers: {
                "Authorization":
                  `Bearer ${API_KEY}`
              }
            }
          );

          if (!statusResponse.ok) {
            console.error(
              "Hermes task status failed:",
              runId,
              statusResponse.status
            );
            continue;
          }

          finalRun =
            await statusResponse.json();

          if (
            finalRun.status === "completed" ||
            finalRun.status === "failed" ||
            finalRun.status === "cancelled"
          ) {
            break;
          }
        }

        if (!finalRun) {
          return;
        }

        const latestLibrary =
          readPromptLibrary();

        const latestWorkspace =
          latestLibrary.workspaces.find(
            w =>
              String(w.id) ===
              String(workspaceId)
          );

        if (!latestWorkspace) {
          return;
        }

        const latestTask =
          (latestWorkspace.tasks || []).find(
            t =>
              String(t.id) ===
              String(taskId)
          );

        if (!latestTask) {
          return;
        }

        latestTask.lastRunId = runId;
        latestTask.lastRunStatus =
          finalRun.status;
        latestTask.lastRunAt = Date.now();

        latestWorkspace.results =
          latestWorkspace.results || [];

        latestWorkspace.activity =
          latestWorkspace.activity || [];

        latestWorkspace.results.unshift({
          id: Date.now().toString(),
          type: "task_run",
          taskId,
          taskName: latestTask.name,
          runId,
          status: finalRun.status,
          output: finalRun.output || "",
          createdAt: Date.now()
        });

        latestWorkspace.activity.unshift({
          id: (Date.now() + 1).toString(),
          type:
            "task_run_" +
            finalRun.status,
          resource: "tasks",
          resourceId: taskId,
          name: latestTask.name,
          runId,
          createdAt: Date.now()
        });

        writePromptLibrary(
          latestLibrary
        );

        console.log(
          "Task result saved:",
          latestTask.name,
          runId,
          finalRun.status
        );

      } catch (err) {
        console.error(
          "Task result polling failed:",
          err
        );
      }
    })();
  }

  return send(res, 202, JSON.stringify({
    success: true,
    taskId: task.id,
    taskName: task.name,
    runId,
    status: runData.status
  }));

} catch (err) {
  console.error("Task Run error:", err);

  return send(res, 500, JSON.stringify({
    error: "Task run failed"
  }));
}
}

send(res, 404, JSON.stringify({ error: "Not found" }));
});

const scheduledRunsInFlight = new Set();

function getScheduledIsraelTime(post) {
  if (
    !post ||
    post.timing !== "scheduled" ||
    !post.scheduledAt
  ) {
    return null;
  }

  const raw = String(post.scheduledAt);

  const israelOffset =
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Jerusalem",
      timeZoneName: "longOffset"
    })
    .formatToParts(new Date())
    .find(part => part.type === "timeZoneName")
    ?.value
    ?.replace("GMT", "") || "+03:00";

  const value = Date.parse(raw + israelOffset);

  return Number.isFinite(value) ? value : null;
}

async function runScheduledFacebookPosts() {
  try {
    const library = readPromptLibrary();
    const now = Date.now();

    for (const workspace of library.workspaces || []) {
      for (const agent of workspace.agents || []) {
        const queue = Array.isArray(agent.contentQueue)
          ? agent.contentQueue
          : [];

        for (const post of queue) {
          if (
            !post ||
            post.status !== "scheduled" ||
            post.timing !== "scheduled"
          ) {
            continue;
          }

          const scheduledTime = getScheduledIsraelTime(post);

          if (
            scheduledTime === null ||
            scheduledTime > now
          ) {
            continue;
          }

          const key =
            workspace.id + ":" +
            agent.id + ":" +
            post.id;

          if (scheduledRunsInFlight.has(key)) {
            continue;
          }

          scheduledRunsInFlight.add(key);

          console.log(
            "Scheduled post due:",
            post.publicId || post.id,
            workspace.name,
            agent.name
          );

          try {
            const response = await fetch(
              "http://" +
              HOST +
              ":" +
              PORT +
              "/api/workspaces/" +
              encodeURIComponent(workspace.id) +
              "/agents/" +
              encodeURIComponent(agent.id) +
              "/run",
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "X-Retry-Post-Id": String(post.id)
                }
              }
            );

            const responseText = await response.text();

            if (!response.ok) {
              console.error(
                "Scheduled post publish failed:",
                post.publicId || post.id,
                response.status,
                responseText
              );
            } else {
              console.log(
                "Scheduled post publish started:",
                post.publicId || post.id,
                "group=" + (post.targetGroup || "-"),
                responseText
              );
            }

          } catch (err) {
            console.error(
              "Scheduled post publish request failed:",
              post.publicId || post.id,
              err
            );
          } finally {
            scheduledRunsInFlight.delete(key);
          }
        }
      }
    }
  } catch (err) {
    console.error(
      "Scheduled posts scan failed:",
      err
    );
  }
}


const scheduledTasksInFlight = new Set();

function getIsraelDateParts(timestamp = Date.now()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date(timestamp));

  const get = type =>
    parts.find(part => part.type === type)?.value || "";

  const year = Number(get("year"));
  const month = Number(get("month"));
  const day = Number(get("day"));

  return {
    year,
    month,
    day,
    hour: Number(get("hour")),
    minute: Number(get("minute")),
    date:
      String(year).padStart(4, "0") + "-" +
      String(month).padStart(2, "0") + "-" +
      String(day).padStart(2, "0"),
    weekday: new Date(
      Date.UTC(year, month - 1, day)
    ).getUTCDay()
  };
}

function taskWasRunToday(task, today) {
  if (!task.lastRunAt) {
    return false;
  }

  return (
    getIsraelDateParts(task.lastRunAt).date === today
  );
}


function israelLocalToTimestamp(dateString, timeString) {
  const dateMatch = String(dateString || "").match(
    /^(\d{4})-(\d{2})-(\d{2})$/
  );

  const timeMatch = String(timeString || "").match(
    /^(\d{2}):(\d{2})$/
  );

  if (!dateMatch || !timeMatch) {
    return null;
  }

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);

  const targetPseudo = Date.UTC(
    year,
    month - 1,
    day,
    hour,
    minute
  );

  let guess = targetPseudo;

  for (let i = 0; i < 4; i++) {
    const parts = getIsraelDateParts(guess);

    const actualPseudo = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute
    );

    guess += targetPseudo - actualPseudo;
  }

  return guess;
}

function addDaysToIsraelDate(dateString, days) {
  const match = String(dateString || "").match(
    /^(\d{4})-(\d{2})-(\d{2})$/
  );

  if (!match) {
    return null;
  }

  const d = new Date(Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]) + Number(days || 0)
  ));

  return (
    String(d.getUTCFullYear()).padStart(4, "0") + "-" +
    String(d.getUTCMonth() + 1).padStart(2, "0") + "-" +
    String(d.getUTCDate()).padStart(2, "0")
  );
}

function getNextScheduledTaskRun(task, now = Date.now()) {
  if (
    !task ||
    !task.schedule ||
    task.schedule.enabled === false
  ) {
    return null;
  }

  const schedule = task.schedule;
  const type = String(schedule.type || "");
  const time = String(schedule.time || "");

  if (
    !["once", "daily", "weekly"].includes(type) ||
    !time
  ) {
    return null;
  }

  const israel = getIsraelDateParts(now);

  if (type === "once") {
    if (!schedule.date || task.lastRunAt) {
      return null;
    }

    const candidate = israelLocalToTimestamp(
      String(schedule.date),
      time
    );

    return candidate && candidate > now
      ? candidate
      : null;
  }

  if (type === "daily") {
    let date = israel.date;

    let candidate = israelLocalToTimestamp(
      date,
      time
    );

    if (
      !candidate ||
      candidate <= now ||
      taskWasRunToday(task, israel.date)
    ) {
      date = addDaysToIsraelDate(israel.date, 1);

      candidate = israelLocalToTimestamp(
        date,
        time
      );
    }

    return candidate || null;
  }

  if (type === "weekly") {
    const targetWeekday = Number(schedule.weekday);

    if (
      !Number.isInteger(targetWeekday) ||
      targetWeekday < 0 ||
      targetWeekday > 6
    ) {
      return null;
    }

    let daysAhead =
      (targetWeekday - israel.weekday + 7) % 7;

    let date = addDaysToIsraelDate(
      israel.date,
      daysAhead
    );

    let candidate = israelLocalToTimestamp(
      date,
      time
    );

    if (
      daysAhead === 0 &&
      (
        !candidate ||
        candidate <= now ||
        taskWasRunToday(task, israel.date)
      )
    ) {
      date = addDaysToIsraelDate(
        israel.date,
        7
      );

      candidate = israelLocalToTimestamp(
        date,
        time
      );
    }

    return candidate || null;
  }

  return null;
}

function isScheduledTaskDue(task, now = Date.now()) {
  if (
    !task ||
    !task.schedule ||
    task.schedule.enabled === false
  ) {
    return false;
  }

  const schedule = task.schedule;
  const type = String(schedule.type || "");
  const time = String(schedule.time || "");

  if (
    !["once", "daily", "weekly"].includes(type) ||
    !time
  ) {
    return false;
  }

  const match = time.match(/^(\d{2}):(\d{2})$/);

  if (!match) {
    return false;
  }

  const scheduledMinutes =
    Number(match[1]) * 60 +
    Number(match[2]);

  const israel = getIsraelDateParts(now);

  const currentMinutes =
    israel.hour * 60 +
    israel.minute;

  if (currentMinutes < scheduledMinutes) {
    return false;
  }

  if (type === "once") {
    return (
      String(schedule.date || "") === israel.date &&
      !task.lastRunAt
    );
  }

  if (taskWasRunToday(task, israel.date)) {
    return false;
  }

  if (type === "daily") {
    return true;
  }

  if (type === "weekly") {
    return (
      Number(schedule.weekday) === israel.weekday
    );
  }

  return false;
}

async function runScheduledTasks() {
  try {
    const library = readPromptLibrary();
    const now = Date.now();

    for (const workspace of library.workspaces || []) {
      for (const task of workspace.tasks || []) {
        if (!isScheduledTaskDue(task, now)) {
          continue;
        }

        const key =
          String(workspace.id) +
          ":" +
          String(task.id);

        if (scheduledTasksInFlight.has(key)) {
          continue;
        }

        scheduledTasksInFlight.add(key);

        console.log(
          "Scheduled Task due:",
          task.name,
          workspace.name
        );

        try {
          const response = await fetch(
            "http://" +
            HOST +
            ":" +
            PORT +
            "/api/workspaces/" +
            encodeURIComponent(workspace.id) +
            "/tasks/" +
            encodeURIComponent(task.id) +
            "/run",
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json"
              }
            }
          );

          const text = await response.text();

          if (!response.ok) {
            console.error(
              "Scheduled Task run failed:",
              task.name,
              response.status,
              text
            );
            continue;
          }

          console.log(
            "Scheduled Task started:",
            task.name
          );

          if (
            task.schedule &&
            task.schedule.type === "once"
          ) {
            const latestLibrary =
              readPromptLibrary();

            const latestWorkspace =
              (latestLibrary.workspaces || []).find(
                w =>
                  String(w.id) ===
                  String(workspace.id)
              );

            const latestTask =
              latestWorkspace &&
              (latestWorkspace.tasks || []).find(
                t =>
                  String(t.id) ===
                  String(task.id)
              );

            if (
              latestTask &&
              latestTask.schedule
            ) {
              latestTask.schedule.enabled = false;

              writePromptLibrary(
                latestLibrary
              );
            }
          }

        } catch (err) {
          console.error(
            "Scheduled Task request failed:",
            task.name,
            err
          );
        } finally {
          scheduledTasksInFlight.delete(key);
        }
      }
    }
  } catch (err) {
    console.error(
      "Scheduled Tasks scan failed:",
      err
    );
  }
}

server.listen(PORT, HOST, () => {
  console.log(`Michael AI running on http://${HOST}:${PORT}`);

  setTimeout(() => {
    runScheduledFacebookPosts();
  }, 5000);

  setInterval(() => {
    runScheduledFacebookPosts();
  }, 60000);

  setTimeout(() => {
runScheduledTasks();
}, 7000);

setInterval(() => {
runScheduledTasks();
}, 60000);

console.log("Scheduled Tasks scanner enabled: every 60 seconds");

console.log("Scheduled Posts scanner enabled: every 60 seconds");
});
