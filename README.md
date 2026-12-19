# CivicLens – Smart City Assistant

CivicLens is an AI-powered civic complaint analysis platform that helps citizens document local infrastructure issues, compare them against stored historical reports using Hindsight memory, and review structured, cautious AI-generated analysis powered by Groq.

> **Important:** CivicLens is an informational analysis assistant. It does **not** independently verify incidents, submit official municipal complaints, contact authorities, or confirm issue resolution.

---

## Features

- **Dashboard:** Live overview of Hindsight memory statistics (total entries, sanitation, roads, locations tracked) and recent analysed complaints from browser history.
- **Report a Problem:** Submit a civic issue description and location with an **optional photograph attachment** (JPG, JPEG, PNG, or WEBP, max 5 MB).
- **AI Complaint Analysis:** Generates structured five-section Markdown analysis using Groq, with safe trailing-backslash/table normalization, dedicated disclaimer callout, and backend-enforced safe next steps.
- **Hindsight Memory Retrieval & Retention:** Retrieves relevant past reports filtered by category and location, displays exact duplicate counts separately from conservative close-wording matches, preserves raw entries verbatim, and retains new reports in Hindsight.
- **Complaint History:** Stores submitted complaint records locally in browser `localStorage`, including safe image attachment URLs, thumbnails, and a full-size native modal lightbox (`View Larger`).
- **AI Insights & Memory Insights:** Live category and location distributions fetched from Hindsight alongside session memory retrieval details.
- **Image Upload Security:** Validates extension, MIME type, binary image signatures/headers (`JPEG`, `PNG`, `WEBP`), and the 5 MB limit server-side; stores images with UUID4 filenames outside the frontend public folder; serves images with strict path validation and security headers (`nosniff`, `default-src 'none'`).

---

## Technology Stack

- **Frontend:** React 19, Vite, `react-markdown`, `remark-gfm`, CSS
- **Backend:** Python, FastAPI, Uvicorn, Pydantic, `python-dotenv`, `python-multipart`
- **AI Analysis:** Groq (`AsyncGroq`, model `openai/gpt-oss-120b`)
- **Memory Layer:** Hindsight (`hindsight-client`)
- **Persistence:** Browser `localStorage` (complaint history), local filesystem `backend/uploads/` (attached photos, excluded from Git)

---

## Project Structure

```text
CivicLens/
├── backend/
│   ├── app/
│   │   ├── __init__.py
│   │   ├── agent.py           # Groq AI analysis, Hindsight recall/retain, categorization, safe next steps
│   │   └── main.py            # FastAPI routes, CORS config, multipart/JSON handling, safe image serving
│   ├── uploads/               # Runtime image storage (ignored by Git)
│   ├── .env.example           # Environment variable template (safe to commit)
│   ├── requirements.txt       # Direct Python runtime dependencies
│   ├── test_agent.py          # Manual interactive CLI test (calls live APIs)
│   ├── test_groq.py           # Manual Groq smoke test (calls live API)
│   └── test_hindsight.py      # Manual Hindsight smoke test (writes TEST-001 to live bank)
├── frontend/
│   ├── public/
│   ├── src/
│   │   ├── App.jsx            # Main CivicLens React application
│   │   ├── App.css            # Application styling & responsive layout
│   │   ├── index.css
│   │   └── main.jsx
│   ├── .env.example           # Optional frontend API URL template
│   ├── .gitignore
│   ├── eslint.config.js
│   ├── index.html
│   ├── package.json
│   └── vite.config.js
├── .gitignore
└── README.md
```

---

## Installation & Setup

### Prerequisites

- **Python** 3.10+ (tested on Python 3.13)
- **Node.js** 18+ and `npm`
- Valid **Groq** API key
- Valid **Hindsight** API key, base URL, and bank ID

### 1. Backend Setup

```bash
cd backend
python3 -m venv venv
source venv/bin/activate      # On Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env
```

Edit `backend/.env` with your real credentials (never commit `backend/.env`). On macOS/Linux, restrict permissions:

```bash
chmod 600 .env
```

### 2. Frontend Setup

```bash
cd frontend
npm install
```

Optionally copy `frontend/.env.example` to `frontend/.env` if your backend runs at a URL other than `http://127.0.0.1:8000`.

---

## Running CivicLens

### Start the Backend

```bash
cd backend
source venv/bin/activate
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

- API root: `http://127.0.0.1:8000/`
- Insights: `http://127.0.0.1:8000/insights`
- Complaints endpoint: `POST http://127.0.0.1:8000/complaints` (accepts both `application/json` and `multipart/form-data`)

### Start the Frontend

In a second terminal:

```bash
cd frontend
npm run dev
```

Open `http://localhost:5173` in your browser. (Keep the origin aligned with `CORS_ORIGINS`.)

---

## Environment Variables

### Backend (`backend/.env`)

| Variable | Required | Description |
| :--- | :---: | :--- |
| `GROQ_API_KEY` | Yes | Groq API key used by `AsyncGroq` for complaint analysis |
| `HINDSIGHT_API_KEY` | Yes | API key for authenticating with Hindsight |
| `HINDSIGHT_BASE_URL` | Yes | Base URL of your Hindsight instance |
| `HINDSIGHT_BANK_ID` | Yes | Identifier of the Hindsight memory bank |
| `CORS_ORIGINS` | No | Comma-separated allowed frontend origins (default: `http://localhost:5173`) |

The backend validates that all required variables are present at startup and exits with a clear error message if any are missing (without printing secret values).

### Frontend (`frontend/.env`, optional)

| Variable | Required | Description |
| :--- | :---: | :--- |
| `VITE_API_BASE_URL` | No | Backend API base URL (default: `http://127.0.0.1:8000`) |

> Never place backend API keys or secrets in any `VITE_*` variable—Vite embeds `VITE_*` values into the public browser bundle.

---

## How Groq & Hindsight Work Together

1. **Category Detection:** `agent.py` classifies the complaint using weighted keyword scoring (`water`, `electricity`, `sanitation`, `roads`, or `other`).
2. **Hindsight Recall:** Queries the configured Hindsight bank and filters returned memories by matching location and category.
3. **Groq Analysis:** Sends the current complaint, category, location, and retrieved memories to Groq to generate a structured five-section analysis using cautious, evidence-based wording.
4. **Safe Next Steps Safeguard:** `enforce_safe_next_steps` replaces section 5 and the disclaimer with fixed, safe documentation guidance and legal disclaimer text.
5. **Hindsight Retention:** Stores the newly reported complaint text, location, and category in Hindsight marked as newly reported and not independently verified.

> **Manual test script caution:** `backend/test_agent.py`, `test_groq.py`, and `test_hindsight.py` connect directly to live APIs (`test_hindsight.py` writes a `TEST-001` record into your Hindsight bank). Run them only if you intend to hit live services.

---

## Image Upload Restrictions

- **Optional:** Complaints can still be submitted without a photograph (via JSON or multipart form).
- **Allowed Formats:** `JPG`, `JPEG`, `PNG`, and `WEBP` only.
- **Maximum File Size:** `5 MB` (enforced on both frontend and backend; oversized uploads return HTTP `413`).
- **Content Verification:** Backend validates extension, MIME type, format consistency, and real binary image headers/structure (`JPEG`, `PNG`, `WEBP`). Renamed executables or corrupted files are rejected with HTTP `400`.
- **Safe Storage & Serving:** Files are saved under random UUID4 hex filenames in `backend/uploads/` (never trusting user filenames) and served from `GET /uploads/{filename}` with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'`.
- **Reference Only:** Attached photographs are saved for citizen reference only. CivicLens does **not** currently inspect, recognize, or analyze image contents.

---

## Privacy, AI Limitations & Disclaimer

CivicLens provides AI-generated analysis using citizen-provided information and stored Hindsight memories. It does **not** independently verify incidents, submit official municipal complaints, contact authorities, or confirm resolution.

- Stored memory entries are historical reports, **not** independently verified facts or confirmed incident counts.
- Similar wording does **not** prove two entries describe the same incident or separate incidents.
- **Current limitations:**
  - No user authentication or role-based access control on API endpoints or `/uploads/{filename}`.
  - No rate limiting on Groq/Hindsight-backed routes.
  - Complaint history is stored only in browser `localStorage` and is cleared if browser data is wiped.
  - Uploaded images are stored on local disk (`backend/uploads/`) without automatic retention cleanup or EXIF metadata stripping (smartphone photos may contain GPS/device metadata).
  - Do not deploy directly to the public internet without adding authentication, rate limiting, HTTPS, EXIF stripping, and managed object storage.
