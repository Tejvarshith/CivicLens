
import { useState, useEffect, useRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import CivicMemoryMap from "./CivicMemoryMap.jsx";
import "./App.css";

const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const ALLOWED_IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];
const SAFE_UPLOAD_PATH_RE = /^\/uploads\/[0-9a-f]{32}\.(jpg|png|webp)$/;

function resolveImageUrl(imageUrl) {
  if (typeof imageUrl !== "string" || !SAFE_UPLOAD_PATH_RE.test(imageUrl)) {
    return null;
  }
  return `${API_BASE_URL}${imageUrl}`;
}

function validateImageFile(file) {
  if (!file) return "";

  const lowerName = (file.name || "").toLowerCase();
  const hasValidExt = ALLOWED_IMAGE_EXTENSIONS.some((ext) =>
    lowerName.endsWith(ext)
  );
  const hasValidMime = ALLOWED_IMAGE_TYPES.includes(
    (file.type || "").toLowerCase()
  );

  if (!hasValidExt || !hasValidMime) {
    return "Unsupported file type. Please choose a JPG, JPEG, PNG, or WEBP image.";
  }

  if (file.size === 0) {
    return "The selected image file is empty. Please choose a valid photograph.";
  }

  if (file.size > MAX_IMAGE_SIZE) {
    return "Image file size must not exceed 5 MB. Please choose a smaller photograph.";
  }

  return "";
}

function formatFileSize(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const KNOWN_AI_SECTIONS = [
  "1. Complaint Summary",
  "2. Relevant Hindsight Memories",
  "3. Recurring Issue Analysis",
  "4. What We Know and Don't Know",
  "5. Suggested Next Steps",
];

const MEMORY_STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
  "has", "have", "had", "been", "not", "but", "near", "into", "over", "after",
  "before", "about", "there", "their", "they", "which", "when", "where", "what",
  "who", "how", "why", "can", "could", "should", "would", "will", "just",
  "very", "more", "some", "any", "all", "yet", "onto", "also", "other",
  "one", "two", "three", "four", "five", "several", "many", "days", "day",
  "nights", "night", "hours", "hour", "week", "weeks", "last", "past",
  "since", "during", "until", "between", "same", "area", "areas", "place",
  "causing", "caused", "creating", "created", "making", "due", "currently",
  "regarding", "related", "involving", "involved", "developed", "occurred",
  "citizen", "citizens", "complaint", "complaints", "location", "category",
  "status", "newly", "reported", "report", "reports", "reporting",
  "independently", "verified", "unverified", "issue", "issues", "problem",
  "problems", "summary",
  "garbage", "waste", "trash", "rubbish", "collection", "collected",
  "uncollected", "accumulation", "accumulated", "sanitation", "hygiene",
  "unhygienic", "hygienic", "conditions", "condition", "cleanliness",
  "residential", "building", "buildings", "resident", "residents",
  "inconvenience", "difficulty", "difficult", "safety", "concern", "concerns",
  "hazard", "hazards", "pothole", "potholes", "road", "roads", "street",
  "streets", "streetlight", "streetlights", "light", "lights", "lighting",
  "working", "functional", "non", "water", "supply", "pipeline", "pipe",
  "leak", "leaking", "leakage", "power", "electricity", "outage",
  "hyderabad", "telangana", "india",
]);

const MONTH_MAP = {
  january: "01", february: "02", march: "03", april: "04",
  may: "05", june: "06", july: "07", august: "08",
  september: "09", october: "10", november: "11", december: "12",
  jan: "01", feb: "02", mar: "03", apr: "04",
  jun: "06", jul: "07", aug: "08", sep: "09", sept: "09",
  oct: "10", nov: "11", dec: "12",
};

function normalizeAiMarkdown(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) {
    return { body: "", disclaimer: "" };
  }

  let text = rawText.replace(/\r\n?/g, "\n").trim();

  let disclaimer = "";
  const disclaimerMatch = text.match(
    /(?:^|\n)(?:---+\s*\n+)?(?:\*\*|__)?Disclaimer\s*:(?:\*\*|__)?\s*([\s\S]+)$/i
  );

  if (disclaimerMatch) {
    disclaimer = disclaimerMatch[1]
      .replace(/\\+[ \t]*$/gm, "")
      .replace(/\s+/g, " ")
      .trim();
    text = text.slice(0, disclaimerMatch.index).trim();
  }

  const rawLines = text.split("\n");
  const processedLines = [];
  let inListItem = false;

  for (let i = 0; i < rawLines.length; i++) {
    let line = rawLines[i].replace(/\\+[ \t]*$/, "");
    const trimmed = line.trim();

    if (!trimmed) {
      inListItem = false;
      processedLines.push("");
      continue;
    }

    const isTableLine =
      trimmed.startsWith("|") ||
      (trimmed.includes("|") &&
        /^\s*\|?[\s:-]+\|[\s|:-]+\|?\s*$/.test(trimmed));

    if (isTableLine) {
      inListItem = false;
      line = trimmed
        .replace(/\\\|/g, "|")
        .replace(/\\?<br\s*\/?>/gi, "; ");
      processedLines.push(line);
      continue;
    }

    line = line.replace(/\\?<br\s*\/?>/gi, "\n");
    line = line.replace(/\\\|/g, "|");

    const cleanedHeadingCandidate = trimmed
      .replace(/^#{1,6}\s*/, "")
      .replace(/^(?:\*\*|__)\s*/, "")
      .replace(/\s*(?:\*\*|__)$/, "")
      .replace(/\\+$/, "")
      .replace(/:$/, "")
      .trim();

    const matchedSection = KNOWN_AI_SECTIONS.find(
      (section) =>
        section.toLowerCase() === cleanedHeadingCandidate.toLowerCase()
    );

    if (matchedSection) {
      inListItem = false;
      if (
        processedLines.length > 0 &&
        processedLines[processedLines.length - 1] !== ""
      ) {
        processedLines.push("");
      }
      processedLines.push(`### ${matchedSection}`);
      processedLines.push("");
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      inListItem = false;
      if (
        processedLines.length > 0 &&
        processedLines[processedLines.length - 1] !== ""
      ) {
        processedLines.push("");
      }
      processedLines.push(
        `${headingMatch[1]} ${headingMatch[2].replace(/\\+$/, "").trim()}`
      );
      processedLines.push("");
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      inListItem = false;
      processedLines.push("");
      processedLines.push("---");
      processedLines.push("");
      continue;
    }

    const bulletMatch = line.match(/^[ ]{0,4}([-*•])\s+(.*)$/);
    if (bulletMatch) {
      inListItem = true;
      processedLines.push(`- ${bulletMatch[2]}`);
      continue;
    }

    const orderedMatch = line.match(/^[ ]{0,4}(\d+)\.\s+(.*)$/);
    if (orderedMatch) {
      inListItem = true;
      processedLines.push(`${orderedMatch[1]}. ${orderedMatch[2]}`);
      continue;
    }

    if (inListItem && /^[ ]{2,}\S/.test(line)) {
      processedLines.push(`  ${trimmed}`);
      continue;
    }

    if (/^[ ]{4,}\S/.test(line)) {
      processedLines.push(trimmed);
      continue;
    }

    inListItem = false;
    processedLines.push(line);
  }

  const finalLines = [];

  for (let i = 0; i < processedLines.length; i++) {
    const curr = processedLines[i];
    const prev = finalLines[finalLines.length - 1] ?? "";
    const currIsTable = curr.trim().startsWith("|");
    const prevIsTable = prev.trim().startsWith("|");

    if (currIsTable && prev !== "" && !prevIsTable) {
      finalLines.push("");
    }
    if (!currIsTable && curr !== "" && prevIsTable) {
      finalLines.push("");
    }

    finalLines.push(curr);
  }

  const body = finalLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { body, disclaimer };
}

function extractNormalizedDateKey(text) {
  const source = (text || "").toLowerCase();
  const dates = new Set();

  for (const match of source.matchAll(/\b(20\d{2}-\d{2}-\d{2})\b/g)) {
    dates.add(match[1]);
  }

  for (const match of source.matchAll(
    /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\s+(\d{1,2}),?\s+(20\d{2})\b/g
  )) {
    const month = MONTH_MAP[match[1]];
    const day = match[2].padStart(2, "0");
    if (month) dates.add(`${match[3]}-${month}-${day}`);
  }

  if (dates.size === 0) return "";
  return [...dates].sort().join("..");
}

function normalizeLocationText(rawLocation) {
  return (rawLocation || "")
    .toLowerCase()
    .replace(/\b(hyderabad|telangana|india)\b/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractLocationKey(text) {
  const whereMatch = (text || "").match(/\|\s*Where:\s*([^|]+)/i);
  if (whereMatch) return normalizeLocationText(whereMatch[1]);

  const inlineMatch = (text || "").match(
    /\b(?:in|at)\s+([a-z][a-z\s,.-]{2,40}?)(?=\s+(?:on|from|for|which|has|have|is|are|was|were)\b|[.|]|$)/i
  );

  if (inlineMatch) return normalizeLocationText(inlineMatch[1]);
  return "";
}

function parseMemoryFeatures(rawText) {
  const text = (rawText || "").trim();
  const description = text.split("|")[0].trim();
  const dateKey = extractNormalizedDateKey(text);
  const locationKey = extractLocationKey(text);
  const locationTokens = new Set(locationKey ? locationKey.split(" ") : []);

  let cleanedDescription = description
    .toLowerCase()
    .replace(/\bfrom\s+20\d{2}-\d{2}-\d{2}\s+to\s+20\d{2}-\d{2}-\d{2}\b/g, " ")
    .replace(/\bon\s+20\d{2}-\d{2}-\d{2}\b/g, " ")
    .replace(/\b20\d{2}-\d{2}-\d{2}\b/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (locationKey) {
    cleanedDescription = cleanedDescription
      .replace(
        new RegExp(`\\b${locationKey.replace(/\s+/g, "\\s+")}\\b`, "g"),
        " "
      )
      .replace(/\s+/g, " ")
      .trim();
  }

  const words = cleanedDescription
    .split(" ")
    .filter((word) => word.length >= 2);

  const phraseFiller = new Set([
    "a", "an", "the", "is", "are", "was", "were", "has", "have", "had",
    "been", "in", "at", "on", "to", "of", "for", "by", "from", "with",
    "and", "or", "that", "this", "which", "currently", "yet", "not",
  ]);

  const phraseWords = words.filter(
    (word) => !phraseFiller.has(word) && !locationTokens.has(word)
  );

  const bigrams = new Set();
  for (let i = 0; i < phraseWords.length - 1; i++) {
    bigrams.add(`${phraseWords[i]} ${phraseWords[i + 1]}`);
  }

  const distinctiveTokens = new Set(
    phraseWords.filter(
      (word) => word.length >= 3 && !MEMORY_STOPWORDS.has(word)
    )
  );

  return {
    dateKey,
    locationKey,
    phraseWordSet: new Set(phraseWords),
    bigrams,
    distinctiveTokens,
  };
}

function jaccardSimilarity(setA, setB) {
  if (setA.size === 0 || setB.size === 0) {
    return { score: 0, shared: 0 };
  }

  let shared = 0;
  for (const item of setA) {
    if (setB.has(item)) shared++;
  }

  const union = setA.size + setB.size - shared;

  return {
    score: union > 0 ? shared / union : 0,
    shared,
  };
}

function computeCloseWordingScore(featA, featB) {
  if (!featA.dateKey || !featB.dateKey || featA.dateKey !== featB.dateKey) {
    return 0;
  }

  if (
    featA.locationKey &&
    featB.locationKey &&
    featA.locationKey !== featB.locationKey
  ) {
    return 0;
  }

  const bigram = jaccardSimilarity(featA.bigrams, featB.bigrams);
  const phraseWords = jaccardSimilarity(
    featA.phraseWordSet,
    featB.phraseWordSet
  );
  const distinctive = jaccardSimilarity(
    featA.distinctiveTokens,
    featB.distinctiveTokens
  );

  const strongPhraseMatch =
    bigram.shared >= 3 && bigram.score >= 0.55;

  const strongParaphraseMatch =
    phraseWords.shared >= 4 &&
    phraseWords.score >= 0.72 &&
    (distinctive.shared >= 1 || phraseWords.score >= 0.78);

  if (!strongPhraseMatch && !strongParaphraseMatch) return 0;

  return Math.max(bigram.score, phraseWords.score);
}

function analyzeRetrievedMemories(rawMemories) {
  const rawEntries = (Array.isArray(rawMemories) ? rawMemories : [])
    .filter((memory) => typeof memory === "string" && memory.trim())
    .map((memory) => memory.trim());

  const groupedMap = new Map();

  rawEntries.forEach((entry, idx) => {
    const key = entry.toLowerCase().replace(/\s+/g, " ");
    const position = idx + 1;

    if (groupedMap.has(key)) {
      const existing = groupedMap.get(key);
      existing.occurrences++;
      existing.duplicatePositions.push(position);
    } else {
      groupedMap.set(key, {
        id: groupedMap.size + 1,
        text: entry,
        occurrences: 1,
        duplicatePositions: [position],
        features: parseMemoryFeatures(entry),
        matches: [],
      });
    }
  });

  const entries = [...groupedMap.values()];

  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const score = computeCloseWordingScore(
        entries[i].features,
        entries[j].features
      );

      if (score > 0) {
        entries[i].matches.push({ id: entries[j].id, score });
        entries[j].matches.push({ id: entries[i].id, score });
      }
    }
  }

  const processedEntries = entries.map((entry) => {
    const sortedMatches = [...entry.matches].sort(
      (a, b) => b.score - a.score
    );

    return {
      id: entry.id,
      text: entry.text,
      occurrences: entry.occurrences,
      duplicatePositions: entry.duplicatePositions,
      similarTo: sortedMatches.map((m) => m.id),
      dateKey: entry.features.dateKey,
    };
  });

  const relatedEntryCount = processedEntries.filter(
    (entry) => entry.similarTo.length > 0
  ).length;

  return {
    rawEntries,
    retrievedCount: rawEntries.length,
    uniqueCount: processedEntries.length,
    exactDuplicateCount: rawEntries.length - processedEntries.length,
    relatedEntryCount,
    entries: processedEntries,
  };
}

const MARKDOWN_COMPONENTS = {
  table: ({ children }) => (
    <div
      className="markdown-table-wrap"
      tabIndex={0}
      role="region"
      aria-label="Analysis table"
    >
      <table>{children}</table>
    </div>
  ),
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
};

function MemoryAnalysisPanel({ analysis, showRaw, onToggleRaw }) {
  return (
    <div className="memory-panel">
      <div className="memory-summary">
        <div className="memory-stat">
          <strong>{analysis.retrievedCount}</strong>
          <span>Retrieved Entries</span>
        </div>

        <div className="memory-stat">
          <strong>{analysis.uniqueCount}</strong>
          <span>Unique Text Entries</span>
        </div>

        <div className="memory-stat">
          <strong>{analysis.exactDuplicateCount}</strong>
          <span>Exact Text Duplicates</span>
        </div>

        <div className="memory-stat">
          <strong>{analysis.relatedEntryCount}</strong>
          <span>Close Wording Matches</span>
        </div>
      </div>

      <p className="memory-explainer">
        <strong>How to read these entries:</strong> Exact duplicates have
        identical text. Entries marked <em>close wording</em> share strong
        phrasing along with matching recorded location and date context—they
        are not proof of the same incident or separate incidents. Reports with
        different dates or wording are left unflagged. All memory entries are
        stored citizen reports, not independently verified evidence.
      </p>

      {analysis.entries.length > 0 ? (
        <>
          <div className="memory-list">
            {analysis.entries.map((entry) => (
              <div className="memory-item" key={entry.id}>
                <div className="memory-item-header">
                  <strong>Memory {entry.id}</strong>

                  <div className="memory-badges">
                    {entry.occurrences > 1 && (
                      <span className="memory-badge duplicate">
                        Exact text duplicate ×{entry.occurrences}
                      </span>
                    )}

                    {entry.similarTo.length > 0 && (
                      <span
                        className="memory-badge similar"
                        title={`Closest wording matches: ${entry.similarTo
                          .map((id) => `Memory ${id}`)
                          .join(", ")}`}
                      >
                        Close wording:{" "}
                        {entry.similarTo
                          .slice(0, 2)
                          .map((id) => `Memory ${id}`)
                          .join(", ")}
                        {entry.similarTo.length > 2
                          ? ` (+${entry.similarTo.length - 2} more)`
                          : ""}
                      </span>
                    )}

                    {entry.occurrences === 1 &&
                      entry.similarTo.length === 0 && (
                        <span className="memory-badge unique">
                          No close wording match
                        </span>
                      )}
                  </div>
                </div>

                <p>{entry.text}</p>
              </div>
            ))}
          </div>

          {analysis.exactDuplicateCount > 0 && (
            <div className="memory-raw-toggle">
              <button
                type="button"
                className="text-btn"
                onClick={onToggleRaw}
                aria-expanded={showRaw}
              >
                {showRaw
                  ? "Hide all raw retrieved entries"
                  : `Show all ${analysis.retrievedCount} raw retrieved entries`}
              </button>

              {showRaw && (
                <ol className="memory-raw-list">
                  {analysis.rawEntries.map((entry, idx) => (
                    <li key={idx}>{entry}</li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </>
      ) : (
        <p className="memory-empty">
          No relevant previous memory entries were found for this complaint
          and location.
        </p>
      )}
    </div>
  );
}

async function apiRequest(endpoint, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();

  const timeoutId = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      ...options,
      signal: controller.signal,
    });

    const responseText = await response.text();
    let data;

    try {
      data = responseText ? JSON.parse(responseText) : null;
    } catch {
      throw new Error(
        "The backend returned an invalid response. Please try again."
      );
    }

    if (!response.ok) {
      const detail =
        typeof data?.detail === "string"
          ? data.detail
          : `Request failed with status ${response.status}.`;

      throw new Error(detail);
    }

    if (!data || typeof data !== "object") {
      throw new Error("The backend returned an empty or invalid response.");
    }

    return data;
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error(
        "The request timed out. Please check whether the backend is running.",
        { cause: err }
      );
    }

    if (err instanceof TypeError) {
      throw new Error(
        "Unable to connect to CivicLens. Please check whether the backend is running.",
        { cause: err }
      );
    }

    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

// Convert backend SQLite complaint records into frontend history records.
function mergeBackendComplaints(backendComplaints, localHistory) {
  const existingHistory = Array.isArray(localHistory)
    ? localHistory
    : [];

  const existingByComplaintId = new Map();

  existingHistory.forEach((item) => {
    const complaintId = item.complaintId || item.complaint_id;

    if (complaintId) {
      existingByComplaintId.set(String(complaintId), item);
    }
  });

  const mergedBackendHistory = (Array.isArray(backendComplaints)
    ? backendComplaints
    : []
  ).map((item) => {
    const complaintId = String(item.complaint_id || "");

    const existing = existingByComplaintId.get(complaintId) || {};

    const backendImageUrl =
      typeof item.image_url === "string" &&
      SAFE_UPLOAD_PATH_RE.test(item.image_url)
        ? item.image_url
        : null;

    const imageId =
      typeof item.image_id === "string" &&
      /^[0-9a-f]{32}\.(jpg|png|webp)$/i.test(item.image_id)
        ? `/uploads/${item.image_id}`
        : null;

    const latitude =
      item.latitude ?? existing.latitude ?? null;

    const longitude =
      item.longitude ?? existing.longitude ?? null;

    return {
      ...existing,

      id:
        existing.id ||
        `CL-${complaintId.slice(0, 12)}`,

      complaintId,

      issue:
        item.complaint ||
        existing.issue ||
        "Complaint details unavailable",

      location:
        item.location ||
        existing.location ||
        "Location unavailable",

      category:
        item.category ||
        existing.category ||
        "other",

      status:
        existing.status ||
        "Analysis Complete",

      createdAt:
        existing.createdAt ||
        item.created_at ||
        new Date().toISOString(),

      imageUrl:
        existing.imageUrl ||
        backendImageUrl ||
        imageId ||
        null,

      // Blockchain fingerprint: accepts both backend naming formats.
      fingerprint:
        item.fingerprint ??
        item.blockchain_fingerprint ??
        existing.fingerprint ??
        null,

      blockchainStatus:
        item.blockchain_status ??
        item.blockchainStatus ??
        existing.blockchainStatus ??
        null,

      transactionHash:
        item.blockchain_tx_hash ??
        item.transaction_hash ??
        item.transactionHash ??
        existing.transactionHash ??
        null,

      blockNumber:
        item.blockchain_block_number ??
        item.block_number ??
        item.blockNumber ??
        existing.blockNumber ??
        null,

      walletAddress:
        item.blockchain_wallet_address ??
        item.wallet_address ??
        item.walletAddress ??
        existing.walletAddress ??
        null,

      latitude,
      longitude,

      mapped_location:
        existing.mapped_location || null,

      map_status:
        latitude != null && longitude != null
          ? "mapped"
          : existing.map_status || "location_not_found",
    };
  });

  const backendIds = new Set(
    mergedBackendHistory.map((item) => String(item.complaintId))
  );

  const localOnlyHistory = existingHistory.filter((item) => {
    const complaintId = item.complaintId || item.complaint_id;

    return !complaintId || !backendIds.has(String(complaintId));
  });

  return [
    ...mergedBackendHistory,
    ...localOnlyHistory,
  ];
}

function App() {
  const [activePage, setActivePage] = useState("Dashboard");

  const [complaintText, setComplaintText] = useState("");
  const [locationText, setLocationText] = useState("");
  const [selectedImage, setSelectedImage] = useState(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState("");
  const [imageError, setImageError] = useState("");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const fileInputRef = useRef(null);

  const [verificationResults, setVerificationResults] = useState({});
  const [verificationLoading, setVerificationLoading] = useState({});
  const [verificationErrors, setVerificationErrors] = useState({});

  const [lightboxImage, setLightboxImage] = useState(null);
  const [brokenImages, setBrokenImages] = useState({});
  const [showRawMemories, setShowRawMemories] = useState(false);
  const lightboxRef = useRef(null);

  const [insights, setInsights] = useState(null);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insightsError, setInsightsError] = useState("");

  const [history, setHistory] = useState(() => {
    try {
      const saved = localStorage.getItem("civiclens_history");
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    if (!imagePreviewUrl) return;

    return () => {
      URL.revokeObjectURL(imagePreviewUrl);
    };
  }, [imagePreviewUrl]);

  useEffect(() => {
    const dialog = lightboxRef.current;
    if (!dialog) return;

    if (lightboxImage) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [lightboxImage]);

  useEffect(() => {
    const dialog = lightboxRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;

    let pressedOutside = false;

    const isOutside = (event) => {
      const rect = dialog.getBoundingClientRect();

      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    const onPointerDown = (event) => {
      pressedOutside = isOutside(event);
    };

    const onPointerUp = (event) => {
      if (pressedOutside && isOutside(event)) dialog.close();
      pressedOutside = false;
    };

    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointerup", onPointerUp);

    return () => {
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointerup", onPointerUp);
    };
  }, []);

  const menuItems = [
    "Dashboard",
    "Report a Problem",
    "Complaint History",
    "Civic Memory Map",
    "AI Insights",
    "Memory Insights",
  ];

  useEffect(() => {
    try {
      localStorage.setItem("civiclens_history", JSON.stringify(history));
    } catch (err) {
      console.error("Unable to save complaint history:", err);
    }
  }, [history]);

  // Automatically synchronize complaint history with the backend.
  useEffect(() => {
    let cancelled = false;

    const syncComplaintHistory = async () => {
      try {
        const response = await apiRequest("/complaints");

        if (
          !response.success ||
          !Array.isArray(response.data)
        ) {
          throw new Error(
            "Invalid complaint history response from backend."
          );
        }

        if (cancelled) return;

        setHistory((previousHistory) =>
          mergeBackendComplaints(
            response.data,
            previousHistory
          )
        );

        console.log(
          `CivicLens: ${response.data.length} backend complaints synchronized.`
        );
      } catch (err) {
        if (!cancelled) {
          console.error(
            "Complaint history synchronization failed:",
            err.message
          );
        }
      }
    };

    syncComplaintHistory();

    const syncInterval = setInterval(() => {
      syncComplaintHistory();
    }, 30000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        syncComplaintHistory();
      }
    };

    document.addEventListener(
      "visibilitychange",
      handleVisibilityChange
    );

    return () => {
      cancelled = true;
      clearInterval(syncInterval);

      document.removeEventListener(
        "visibilitychange",
        handleVisibilityChange
      );
    };
  }, []);

  const memoryAnalysis = analyzeRetrievedMemories(result?.previous_memories);
  const formattedAiResponse = normalizeAiMarkdown(result?.ai_response || "");

  useEffect(() => {
    if (
      activePage !== "Dashboard" &&
      activePage !== "Civic Memory Map" &&
      activePage !== "AI Insights" &&
      activePage !== "Memory Insights"
    ) {
      return;
    }

    let cancelled = false;

    const fetchInsights = async () => {
      setInsightsLoading(true);
      setInsightsError("");

      try {
        const data = await apiRequest("/insights");
        if (!cancelled) setInsights(data);
      } catch (err) {
        if (!cancelled) {
          setInsightsError(
            err.message || "Unable to load Hindsight insights."
          );
        }
      } finally {
        if (!cancelled) setInsightsLoading(false);
      }
    };

    fetchInsights();

    return () => {
      cancelled = true;
    };
  }, [activePage]);

  const handleImageChange = (event) => {
    const file = event.target.files?.[0] || null;
    event.target.value = "";

    if (!file) return;

    const validationMessage = validateImageFile(file);

    if (validationMessage) {
      setImageError(validationMessage);
      return;
    }

    setImageError("");
    setSelectedImage(file);
    setImagePreviewUrl(URL.createObjectURL(file));
  };

  const triggerImagePicker = () => {
    fileInputRef.current?.click();
  };

  const removeSelectedImage = () => {
    setSelectedImage(null);
    setImagePreviewUrl("");
    setImageError("");

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const openImageLightbox = (item, resolvedUrl) => {
    setLightboxImage({
      url: resolvedUrl,
      alt: `Attached photograph for complaint: ${item.issue}`,
      issue: item.issue,
      location: item.location,
      id: item.id,
    });
  };

  const handleImageLoadError = (url) => {
    setBrokenImages((previous) => ({
      ...previous,
      [url]: true,
    }));
  };

  const verifyComplaint = async (complaintId) => {
    if (!complaintId) return;

    setVerificationLoading((previous) => ({
      ...previous,
      [complaintId]: true,
    }));

    setVerificationErrors((previous) => ({
      ...previous,
      [complaintId]: "",
    }));

    try {
      const response = await apiRequest(
        `/complaints/${encodeURIComponent(complaintId)}/verify`
      );

      setVerificationResults((previous) => ({
        ...previous,
        [complaintId]: response,
      }));
    } catch (err) {
      setVerificationErrors((previous) => ({
        ...previous,
        [complaintId]: err.message || "Verification failed.",
      }));
    } finally {
      setVerificationLoading((previous) => ({
        ...previous,
        [complaintId]: false,
      }));
    }
  };

  // Submit complaint and save backend-geocoded coordinates.
  const submitComplaint = async (e) => {
    e.preventDefault();

    if (!complaintText.trim() || !locationText.trim()) {
      setError("Please enter both complaint details and location.");
      return;
    }

    if (selectedImage) {
      const validationMessage = validateImageFile(selectedImage);

      if (validationMessage) {
        setImageError(validationMessage);
        return;
      }
    }

    setLoading(true);
    setError("");
    setResult(null);

    try {
      let data;

      if (selectedImage) {
        const formData = new FormData();
        formData.append("complaint", complaintText.trim());
        formData.append("location", locationText.trim());
        formData.append("image", selectedImage);

        data = await apiRequest(
          "/complaints",
          {
            method: "POST",
            body: formData,
          },
          30000
        );
      } else {
        data = await apiRequest(
          "/complaints",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              complaint: complaintText.trim(),
              location: locationText.trim(),
            }),
          },
          30000
        );
      }

      if (
        !data.data ||
        typeof data.data !== "object" ||
        typeof data.data.ai_response !== "string" ||
        !data.data.complaint ||
        !data.data.location ||
        !data.data.category
      ) {
        throw new Error(
          "The backend returned incomplete complaint analysis."
        );
      }

      const complaintResult = {
        ...data.data,
        latitude: data.data.latitude ?? data.latitude ?? null,
        longitude: data.data.longitude ?? data.longitude ?? null,
        mapped_location:
          data.data.mapped_location ?? data.mapped_location ?? null,
        map_status:
          data.data.map_status ?? data.map_status ?? "location_not_found",
      };

      const safeImageUrl =
        typeof complaintResult.image_url === "string" &&
        SAFE_UPLOAD_PATH_RE.test(complaintResult.image_url)
          ? complaintResult.image_url
          : null;

      setResult({
        ...complaintResult,
        image_url: safeImageUrl,
      });

      setShowRawMemories(false);

      const newComplaint = {
        id: `CL-${Date.now()}`,
        complaintId: complaintResult.complaint_id,
        issue: complaintResult.complaint,
        location: complaintResult.location,
        category: complaintResult.category,
        status: "Analysis Complete",
        createdAt: new Date().toISOString(),
        imageUrl: safeImageUrl,

        fingerprint:
          complaintResult.fingerprint ??
          complaintResult.blockchain_fingerprint ??
          null,

        blockchainStatus: complaintResult.blockchain_status ?? null,

        transactionHash:
          complaintResult.transaction_hash ??
          complaintResult.blockchain_tx_hash ??
          null,

        blockNumber:
          complaintResult.block_number ??
          complaintResult.blockchain_block_number ??
          null,

        walletAddress:
          complaintResult.wallet_address ??
          complaintResult.blockchain_wallet_address ??
          null,

        latitude: complaintResult.latitude,
        longitude: complaintResult.longitude,
        mapped_location: complaintResult.mapped_location,
        map_status: complaintResult.map_status,
      };

      setHistory((previous) => [
        newComplaint,
        ...previous,
      ]);

      setComplaintText("");
      setLocationText("");
      setSelectedImage(null);
      setImagePreviewUrl("");
      setImageError("");

      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }

      try {
        const insightsData = await apiRequest("/insights");
        setInsights(insightsData);
        setInsightsError("");
      } catch (refreshError) {
        console.error("Insights refresh failed:", refreshError);

        setInsightsError(
          `Complaint analysis succeeded, but statistics could not refresh: ${refreshError.message}`
        );
      }

      // Refresh backend history after a successful submission.
      try {
        const historyResponse = await apiRequest("/complaints");

        if (historyResponse.success && Array.isArray(historyResponse.data)) {
          setHistory((previous) =>
            mergeBackendComplaints(historyResponse.data, previous)
          );
        }
      } catch (historyError) {
        console.error(
          "Unable to refresh complaint history:",
          historyError.message
        );
      }
    } catch (err) {
      setError(
        err.message || "Unable to connect to CivicLens backend."
      );
    } finally {
      setLoading(false);
    }
  };

  const formatCategory = (category) => {
    if (!category) return "Other";

    return category.charAt(0).toUpperCase() + category.slice(1);
  };

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">C</div>
          <div>
            <h2>CivicLens</h2>
            <span>SMART CITY ASSISTANT</span>
          </div>
        </div>

        <div className="menu-label">WORKSPACE</div>

        <nav aria-label="Primary navigation">
          {menuItems.map((item) => (
            <button
              key={item}
              type="button"
              className={`nav-item ${activePage === item ? "active" : ""}`}
              aria-current={activePage === item ? "page" : undefined}
              onClick={() => setActivePage(item)}
            >
              <span aria-hidden="true">
                {item === "Dashboard"
                  ? "▦"
                  : item === "Report a Problem"
                  ? "+"
                  : item === "Complaint History"
                  ? "◷"
                  : item === "Civic Memory Map"
                  ? "⌖"
                  : item === "AI Insights"
                  ? "✧"
                  : "◉"}
              </span>
              <span className="nav-label">{item}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="memory-status">
            <span className="status-dot"></span>
            Hindsight Memory Connected
          </div>
          <p>Powered by AI · Built for citizens</p>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <span className="breadcrumb">CivicLens / </span>
            <strong>{activePage}</strong>
          </div>

          <div className="profile">
            <span className="profile-avatar">CT</span>
            <span>Citizen Portal</span>
          </div>
        </header>

        <section className="content">
          <div className="welcome">
            <div>
              <p className="eyebrow">CIVIC INTELLIGENCE PLATFORM</p>
              <h1>
                {activePage === "Dashboard"
                  ? "Good evening, Citizen!"
                  : activePage}
              </h1>
              <p className="subtitle">
                {activePage === "Dashboard"
                  ? "A smarter way to report, track and understand civic issues."
                  : activePage === "Civic Memory Map"
                  ? "Explore the geographical distribution of recorded civic issues."
                  : "Explore your civic reports and AI-powered insights."}
              </p>
            </div>

            <button
              className="primary-btn"
              onClick={() => setActivePage("Report a Problem")}
            >
              + Report an Issue
            </button>
          </div>

          {activePage === "Dashboard" && (
            <>
              <div className="stats-grid">
                <div className="stat-card">
                  <span className="stat-icon blue">▤</span>
                  <p>Total Memory Entries</p>
                  <h2>
                    {insightsLoading && !insights
                      ? "..."
                      : insights?.total_memory_entries ?? "--"}
                  </h2>
                  <span className="stat-note">Stored in Hindsight</span>
                </div>

                <div className="stat-card">
                  <span className="stat-icon orange">◉</span>
                  <p>Sanitation Entries</p>
                  <h2>
                    {insights?.category_distribution?.sanitation ?? "--"}
                  </h2>
                  <span className="stat-note">Garbage and waste reports</span>
                </div>

                <div className="stat-card">
                  <span className="stat-icon green">⌁</span>
                  <p>Road Entries</p>
                  <h2>{insights?.category_distribution?.roads ?? "--"}</h2>
                  <span className="stat-note">Road-related reports</span>
                </div>

                <div className="stat-card">
                  <span className="stat-icon purple">⌖</span>
                  <p>Locations Tracked</p>
                  <h2>
                    {insights
                      ? Object.keys(insights.location_distribution || {}).length
                      : "--"}
                  </h2>
                  <span className="stat-note">Locations in memory</span>
                </div>
              </div>

              {insightsError && (
                <p className="error-message">
                  Unable to refresh dashboard statistics: {insightsError}
                </p>
              )}

              <div className="section-heading">
                <div>
                  <h2>Recent Complaints</h2>
                  <p>Your recently analysed civic complaints</p>
                </div>

                <button
                  className="text-btn"
                  onClick={() => setActivePage("Complaint History")}
                >
                  View all →
                </button>
              </div>

              <div className="table-card">
                <div className="table-row table-header">
                  <span>COMPLAINT</span>
                  <span>LOCATION</span>
                  <span>CATEGORY</span>
                  <span>STATUS</span>
                </div>

                {history.length > 0 ? (
                  history.slice(0, 3).map((item) => (
                    <div className="table-row" key={item.id}>
                      <div>
                        <strong>{item.issue}</strong>
                        <small>{item.id}</small>
                      </div>
                      <span>{item.location}</span>
                      <span>{formatCategory(item.category)}</span>
                      <span className="status">{item.status}</span>
                    </div>
                  ))
                ) : (
                  <p className="table-empty-state">
                    No complaints submitted yet. Submit your first complaint
                    to see it here.
                  </p>
                )}
              </div>

              <div className="bottom-grid">
                <div className="info-card ai-card">
                  <span className="card-icon">✧</span>
                  <h3>AI Complaint Intelligence</h3>
                  <p>
                    Groq analyses citizen complaints and generates
                    context-aware suggestions using relevant memories.
                  </p>
                  <button onClick={() => setActivePage("AI Insights")}>
                    Explore AI Insights →
                  </button>
                </div>

                <div className="info-card memory-card">
                  <span className="card-icon">◉</span>
                  <h3>Hindsight Memory</h3>
                  <p>
                    CivicLens remembers previous reports to identify recurring
                    civic problems and useful local context.
                  </p>
                  <button onClick={() => setActivePage("Memory Insights")}>
                    Explore Memory →
                  </button>
                </div>
              </div>
            </>
          )}

          {activePage === "Report a Problem" && (
            <div className="placeholder-card report-card">
              <div className="placeholder-icon">＋</div>
              <h2>Report a Civic Issue</h2>
              <p>
                Describe the problem and its location. Our AI assistant will
                analyse your complaint.
              </p>

              <form className="complaint-form" onSubmit={submitComplaint}>
                <label htmlFor="complaint-input">
                  Describe your complaint
                </label>
                <textarea
                  id="complaint-input"
                  value={complaintText}
                  onChange={(e) => setComplaintText(e.target.value)}
                  placeholder="Example: Garbage has not been collected for three days..."
                  disabled={loading}
                  required
                />

                <label htmlFor="location-input">Location</label>
                <input
                  id="location-input"
                  value={locationText}
                  onChange={(e) => setLocationText(e.target.value)}
                  placeholder="Example: Kukatpally, Hyderabad, Telangana, India"
                  disabled={loading}
                  required
                />

                <div className="image-upload-section">
                  <label htmlFor="complaint-image-input">
                    Attach a photograph{" "}
                    <span className="optional-tag">(optional)</span>
                  </label>

                  <input
                    ref={fileInputRef}
                    id="complaint-image-input"
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                    className="visually-hidden-input"
                    onChange={handleImageChange}
                    disabled={loading}
                  />

                  {!selectedImage ? (
                    <div className="image-upload-box">
                      <button
                        type="button"
                        className="secondary-btn image-upload-btn"
                        onClick={triggerImagePicker}
                        disabled={loading}
                      >
                        Choose Photograph
                      </button>
                      <p className="image-upload-hint">
                        Supports JPG, JPEG, PNG or WEBP · Max 5 MB
                      </p>
                    </div>
                  ) : (
                    <div className="image-preview-card">
                      {imagePreviewUrl && (
                        <img
                          src={imagePreviewUrl}
                          alt={`Selected preview: ${selectedImage.name}`}
                          className="image-preview-thumb"
                        />
                      )}

                      <div className="image-preview-meta">
                        <strong title={selectedImage.name}>
                          {selectedImage.name}
                        </strong>
                        <span>{formatFileSize(selectedImage.size)}</span>

                        <div className="image-preview-actions">
                          <button
                            type="button"
                            className="secondary-btn"
                            onClick={triggerImagePicker}
                            disabled={loading}
                          >
                            Replace Image
                          </button>
                          <button
                            type="button"
                            className="danger-btn"
                            onClick={removeSelectedImage}
                            disabled={loading}
                          >
                            Remove Image
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {imageError && (
                    <p className="error-message upload-error" role="alert">
                      {imageError}
                    </p>
                  )}

                  <p className="image-disclaimer-note">
                    Attached photos are saved for reference only. CivicLens
                    does not currently inspect, recognize, or analyze image
                    contents.
                  </p>
                </div>

                <button className="primary-btn" type="submit" disabled={loading}>
                  {loading
                    ? selectedImage
                      ? "Uploading photo & analysing complaint..."
                      : "Analysing complaint..."
                    : "Analyse Complaint"}
                </button>
              </form>

              {error && <p className="error-message">{error}</p>}

              {result && (
                <div className="ai-result">
                  <div className="ai-result-header">
                    <h3>✧ CivicLens AI Analysis</h3>
                    <span className="category-pill">
                      {formatCategory(result.category)}
                    </span>
                  </div>

                  <div className="ai-result-meta">
                    <div className="meta-item">
                      <span className="meta-label">Complaint</span>
                      <p>{result.complaint}</p>
                    </div>
                    <div className="meta-item">
                      <span className="meta-label">Location</span>
                      <p>{result.location}</p>
                    </div>
                  </div>

                  <div className="blockchain-card">
                    <h4>⛓ Blockchain Registration</h4>
                    <p>
                      <strong>Complaint ID:</strong>
                      <span>{result.complaint_id || "Unavailable"}</span>
                    </p>
                    <p>
                      <strong>Registration Status:</strong>
                      <span>
                        {result.blockchain_status === "registered"
                          ? "Registered successfully"
                          : result.blockchain_status || "Unavailable"}
                      </span>
                    </p>
                    <p>
                      <strong>Fingerprint:</strong>
                      <code>{result.fingerprint || "Unavailable"}</code>
                    </p>
                    <p>
                      <strong>Transaction Hash:</strong>
                      <code>{result.transaction_hash || "Unavailable"}</code>
                    </p>
                    <p>
                      <strong>Block Number:</strong>
                      <span>{result.block_number ?? "Unavailable"}</span>
                    </p>
                    <p>
                      <strong>Wallet Address:</strong>
                      <code>{result.wallet_address || "Unavailable"}</code>
                    </p>

                    <button
                      type="button"
                      className="primary-btn"
                      disabled={
                        !result.complaint_id ||
                        verificationLoading[result.complaint_id]
                      }
                      onClick={() => verifyComplaint(result.complaint_id)}
                    >
                      {verificationLoading[result.complaint_id]
                        ? "Verifying..."
                        : "Verify Integrity"}
                    </button>

                    {verificationErrors[result.complaint_id] && (
                      <p className="error-message">
                        {verificationErrors[result.complaint_id]}
                      </p>
                    )}

                    {verificationResults[result.complaint_id] && (
                      <div className="verification-result">
                        <h4>
                          {verificationResults[result.complaint_id]
                            .overall_verified
                            ? "✓ Complaint Integrity Verified"
                            : "⚠ Verification Failed"}
                        </h4>
                        <p>
                          Database Integrity:{" "}
                          {verificationResults[result.complaint_id]
                            .database_integrity
                            ? "✓ Valid"
                            : "✗ Invalid"}
                        </p>
                        <p>
                          Blockchain Integrity:{" "}
                          {verificationResults[result.complaint_id]
                            .blockchain_integrity
                            ? "✓ Valid"
                            : "✗ Invalid"}
                        </p>
                        <p>
                          Blockchain Status:{" "}
                          {verificationResults[result.complaint_id]
                            .blockchain_status || "Unavailable"}
                        </p>
                      </div>
                    )}
                  </div>

                  {result.image_url && (() => {
                    const resolvedUrl = resolveImageUrl(result.image_url);
                    if (!resolvedUrl) return null;

                    return (
                      <div className="result-attachment">
                        <strong>
                          Attached Photograph (reference only)
                        </strong>
                        {brokenImages[resolvedUrl] ? (
                          <span className="no-image-label">
                            Image unavailable
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="history-thumb-btn"
                            onClick={() =>
                              openImageLightbox(
                                {
                                  id: result.complaint_id || "Current complaint",
                                  issue: result.complaint,
                                  location: result.location,
                                },
                                resolvedUrl
                              )
                            }
                            aria-label="View attached photograph at full size"
                          >
                            <img
                              src={resolvedUrl}
                              alt={`Attached photograph for complaint: ${result.complaint}`}
                              className="history-thumb"
                              onError={() =>
                                handleImageLoadError(resolvedUrl)
                              }
                            />
                            <span className="thumb-caption">View larger</span>
                          </button>
                        )}
                      </div>
                    );
                  })()}

                  <div className="ai-section-block">
                    <h4>Relevant Hindsight Memories</h4>
                    <MemoryAnalysisPanel
                      analysis={memoryAnalysis}
                      showRaw={showRawMemories}
                      onToggleRaw={() =>
                        setShowRawMemories((previous) => !previous)
                      }
                    />
                  </div>

                  <div className="ai-section-block">
                    <h4>Detailed AI Analysis</h4>
                    <div className="ai-response">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={MARKDOWN_COMPONENTS}
                      >
                        {formattedAiResponse.body}
                      </ReactMarkdown>
                    </div>
                  </div>

                  <div className="ai-disclaimer-box" role="note">
                    <strong>Disclaimer:</strong>{" "}
                    {formattedAiResponse.disclaimer ||
                      "CivicLens provides AI-generated analysis using citizen-provided information and stored Hindsight memories. It does not independently verify incidents, submit official municipal complaints, contact authorities or confirm resolution."}
                  </div>
                </div>
              )}
            </div>
          )}

          {activePage === "Complaint History" && (
            <div className="placeholder-card history-page">
              <div className="placeholder-icon">◷</div>
              <h2>Complaint History</h2>
              <p>View complaints analysed through CivicLens.</p>

              {history.length === 0 ? (
                <p>
                  No complaint history available. Submit a complaint to get
                  started.
                </p>
              ) : (
                <div className="table-card history-table-card">
                  <div className="table-row history-table-row table-header">
                    <span>COMPLAINT</span>
                    <span>LOCATION</span>
                    <span>CATEGORY</span>
                    <span>PHOTO</span>
                    <span>STATUS & BLOCKCHAIN</span>
                  </div>

                  {history.map((item) => {
                    const resolvedUrl = resolveImageUrl(item.imageUrl);
                    const isBroken = resolvedUrl
                      ? Boolean(brokenImages[resolvedUrl])
                      : false;

                    const complaintId = item.complaintId;
                    const verification = complaintId
                      ? verificationResults[complaintId]
                      : null;
                    const isVerifying = complaintId
                      ? verificationLoading[complaintId]
                      : false;
                    const verificationError = complaintId
                      ? verificationErrors[complaintId]
                      : "";

                    return (
                      <div
                        className="table-row history-table-row"
                        key={item.id}
                      >
                        <div>
                          <strong>{item.issue}</strong>
                          <small>{item.id}</small>
                          <small>
                            {new Date(item.createdAt).toLocaleString()}
                          </small>
                        </div>

                        <span>{item.location}</span>

                        <span>{formatCategory(item.category)}</span>

                        <div className="history-photo-cell">
                          {resolvedUrl && !isBroken ? (
                            <button
                              type="button"
                              className="history-thumb-btn"
                              onClick={() =>
                                openImageLightbox(item, resolvedUrl)
                              }
                              aria-label={`View full-size photograph for ${item.issue}`}
                            >
                              <img
                                src={resolvedUrl}
                                alt={`Attached photograph for ${item.issue}`}
                                className="history-thumb"
                                loading="lazy"
                                onError={() =>
                                  handleImageLoadError(resolvedUrl)
                                }
                              />
                              <span className="thumb-caption">View</span>
                            </button>
                          ) : resolvedUrl && isBroken ? (
                            <span className="no-image-label">Unavailable</span>
                          ) : (
                            <span className="no-image-label">No photo</span>
                          )}
                        </div>

                        {/* Complete blockchain details in complaint history */}
                        <div className="history-blockchain-cell">
                          <span className="status">{item.status}</span>

                          <div className="blockchain-details">
                            <h4>⛓ Blockchain Registration</h4>

                            <p>
                              <strong>Registration Status:</strong>
                              <span
                                className={`blockchain-status ${
                                  item.blockchainStatus === "registered"
                                    ? "registered"
                                    : item.blockchainStatus === "pending"
                                    ? "pending"
                                    : "failed"
                                }`}
                              >
                                {item.blockchainStatus || "Unavailable"}
                              </span>
                            </p>

                            <p>
                              <strong>Fingerprint:</strong>
                              <code>
                                {item.fingerprint || "Unavailable"}
                              </code>
                            </p>

                            <p>
                              <strong>Transaction Hash:</strong>
                              <code>
                                {item.transactionHash || "Unavailable"}
                              </code>
                            </p>

                            <p>
                              <strong>Block Number:</strong>
                              <span>
                                {item.blockNumber ?? "Unavailable"}
                              </span>
                            </p>

                            <p>
                              <strong>Wallet Address:</strong>
                              <code>
                                {item.walletAddress || "Unavailable"}
                              </code>
                            </p>
                          </div>

                          {complaintId &&
                            item.blockchainStatus === "registered" && (
                              <button
                                type="button"
                                className="secondary-btn"
                                disabled={isVerifying}
                                onClick={() =>
                                  verifyComplaint(complaintId)
                                }
                              >
                                {isVerifying
                                  ? "Verifying..."
                                  : "Verify Integrity"}
                              </button>
                            )}

                          {verification && (
                            <div
                              className={`verification-result ${
                                verification.overall_verified
                                  ? "verification-success"
                                  : "verification-failed"
                              }`}
                            >
                              <h4>
                                {verification.overall_verified
                                  ? "✓ Integrity Verified"
                                  : "⚠ Verification Failed"}
                              </h4>

                              <p>
                                Database Integrity:{" "}
                                {verification.database_integrity
                                  ? "✓ Valid"
                                  : "✗ Invalid"}
                              </p>

                              <p>
                                Blockchain Integrity:{" "}
                                {verification.blockchain_integrity
                                  ? "✓ Valid"
                                  : "✗ Invalid"}
                              </p>

                              <p>
                                Blockchain Status:{" "}
                                {verification.blockchain_status ||
                                  "Unavailable"}
                              </p>
                            </div>
                          )}

                          {verificationError && (
                            <p className="error-message">
                              {verificationError}
                            </p>
                          )}

                          {!complaintId && (
                            <small>
                              Complaint ID unavailable; verification cannot
                              be requested.
                            </small>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <p className="stat-note">
                Complaint records are synchronized with the backend and
                cached locally in this browser. Blockchain verification
                checks record integrity; it does not establish whether a
                reported civic incident is factually true or resolved.
                These records are not official municipal submissions.
              </p>

              <button
                className="primary-btn"
                onClick={() => setActivePage("Report a Problem")}
              >
                Report Another Issue
              </button>
            </div>
          )}

          {activePage === "Civic Memory Map" && (
            <CivicMemoryMap
              history={history}
              insights={insights}
              insightsLoading={insightsLoading}
              insightsError={insightsError}
              resolveImageUrl={resolveImageUrl}
              brokenImages={brokenImages}
              onImageError={handleImageLoadError}
              onOpenLightbox={openImageLightbox}
              formatCategory={formatCategory}
              onNavigateReport={() =>
                setActivePage("Report a Problem")
              }
            />
          )}

          {activePage === "AI Insights" && (
            <div className="placeholder-card insights-page">
              <h2>✧ CivicLens AI Insights</h2>
              <p>
                Live analysis of civic complaint memories stored in Hindsight.
              </p>

              {insightsLoading && <p>Loading live insights...</p>}
              {insightsError && (
                <p className="error-message">{insightsError}</p>
              )}

              {insights && (
                <>
                  <div className="stats-grid stats-grid-two">
                    <div className="stat-card">
                      <p>Total Memory Entries</p>
                      <h2>{insights.total_memory_entries}</h2>
                      <span className="stat-note">Stored in Hindsight</span>
                    </div>

                    <div className="stat-card">
                      <p>Valid Memory Entries</p>
                      <h2>{insights.valid_memory_entries}</h2>
                      <span className="stat-note">Currently valid</span>
                    </div>
                  </div>

                  <div className="section-heading">
                    <div>
                      <h2>Complaint Categories</h2>
                      <p>Distribution of stored memory entries</p>
                    </div>
                  </div>

                  <div className="table-card">
                    {Object.entries(
                      insights.category_distribution || {}
                    ).map(([category, count]) => (
                      <div
                        className="table-row kv-table-row"
                        key={category}
                      >
                        <strong>{category.toUpperCase()}</strong>
                        <span>{count} entries</span>
                      </div>
                    ))}
                  </div>

                  <div className="section-heading">
                    <div>
                      <h2>Location Distribution</h2>
                      <p>Stored memory entries by location</p>
                    </div>
                  </div>

                  <div className="table-card">
                    {Object.entries(
                      insights.location_distribution || {}
                    ).map(([location, count]) => (
                      <div
                        className="table-row kv-table-row"
                        key={location}
                      >
                        <strong>{location}</strong>
                        <span>{count} entries</span>
                      </div>
                    ))}
                  </div>

                  <p className="stat-note insights-note">
                    {insights.note}
                  </p>
                </>
              )}

              <button
                className="primary-btn page-action-btn"
                onClick={() => setActivePage("Dashboard")}
              >
                Back to Dashboard
              </button>
            </div>
          )}

          {activePage === "Memory Insights" && (
            <div className="placeholder-card memory-page">
              <div className="placeholder-icon">◉</div>
              <h2>Hindsight Memory Intelligence</h2>
              <p>
                Explore stored civic memories and the context retrieved during
                complaint analysis.
              </p>

              {insightsLoading && <p>Loading Hindsight statistics...</p>}
              {insightsError && (
                <p className="error-message">{insightsError}</p>
              )}

              {insights && (
                <>
                  <h3>Global Memory Statistics</h3>

                  <div className="stats-grid">
                    <div className="stat-card">
                      <p>Total Memory Entries</p>
                      <h2>{insights.total_memory_entries}</h2>
                    </div>

                    <div className="stat-card">
                      <p>Valid Memory Entries</p>
                      <h2>{insights.valid_memory_entries}</h2>
                    </div>

                    <div className="stat-card">
                      <p>Categories</p>
                      <h2>
                        {Object.keys(
                          insights.category_distribution || {}
                        ).length}
                      </h2>
                    </div>

                    <div className="stat-card">
                      <p>Locations</p>
                      <h2>
                        {Object.keys(
                          insights.location_distribution || {}
                        ).length}
                      </h2>
                    </div>
                  </div>

                  <h3>Memory by Category</h3>
                  <div className="table-card">
                    {Object.entries(
                      insights.category_distribution || {}
                    ).map(([category, count]) => (
                      <div
                        className="table-row kv-table-row"
                        key={category}
                      >
                        <strong>{category.toUpperCase()}</strong>
                        <span>{count} entries</span>
                      </div>
                    ))}
                  </div>

                  <h3>Memory by Location</h3>
                  <div className="table-card">
                    {Object.entries(
                      insights.location_distribution || {}
                    ).map(([location, count]) => (
                      <div
                        className="table-row kv-table-row"
                        key={location}
                      >
                        <strong>{location}</strong>
                        <span>{count} entries</span>
                      </div>
                    ))}
                  </div>

                  <p className="stat-note insights-note">
                    {insights.note}
                  </p>
                </>
              )}

              <h3>Latest Complaint Memory Retrieval</h3>

              {!result ? (
                <p>
                  Submit a complaint to see the relevant memories retrieved by
                  Hindsight during this session.
                </p>
              ) : (
                <>
                  <p className="memory-context-line">
                    <strong>Complaint:</strong> {result.complaint}
                    <br />
                    <strong>Location:</strong> {result.location}
                  </p>

                  <MemoryAnalysisPanel
                    analysis={memoryAnalysis}
                    showRaw={showRawMemories}
                    onToggleRaw={() =>
                      setShowRawMemories((previous) => !previous)
                    }
                  />
                </>
              )}

              <button
                className="primary-btn page-action-btn"
                onClick={() => setActivePage("Report a Problem")}
              >
                Report Another Issue
              </button>
            </div>
          )}

          <footer>
            CivicLens © 2026 · AI-powered civic problem solving
            <span>Groq + Hindsight + FastAPI</span>
          </footer>
        </section>
      </main>

      <dialog
        ref={lightboxRef}
        className="image-lightbox"
        closedby="any"
        aria-labelledby="lightbox-title"
        onClose={() => setLightboxImage(null)}
      >
        {lightboxImage && (
          <div className="lightbox-content">
            <div className="lightbox-header">
              <div>
                <h1 id="lightbox-title" className="lightbox-title">
                  Attached Photograph
                </h1>
                <p className="lightbox-meta">
                  {lightboxImage.id} · {lightboxImage.location}
                </p>
              </div>

              <form method="dialog">
                <button
                  type="submit"
                  className="secondary-btn lightbox-close-btn"
                  autoFocus
                >
                  Close
                </button>
              </form>
            </div>

            <div className="lightbox-image-frame">
              <img
                src={lightboxImage.url}
                alt={lightboxImage.alt}
                className="lightbox-image"
              />
            </div>

            <p className="lightbox-description">
              {lightboxImage.issue}
            </p>

            <p className="lightbox-note">
              Saved as a reference attachment only. CivicLens does not analyze
              image contents.
            </p>
          </div>
        )}
      </dialog>
    </div>
  );
}

export default App;
