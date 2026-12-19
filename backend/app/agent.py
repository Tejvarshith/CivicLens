
import os
import logging
import re

from dotenv import load_dotenv
from groq import AsyncGroq
from hindsight_client import Hindsight

load_dotenv()

logger = logging.getLogger("civiclens")

# --------------------------------------------------
# CLIENT CONFIGURATION
# --------------------------------------------------

REQUIRED_ENV_VARS = (
    "GROQ_API_KEY",
    "HINDSIGHT_BASE_URL",
    "HINDSIGHT_API_KEY",
    "HINDSIGHT_BANK_ID",
)

missing_env_vars = [
    name for name in REQUIRED_ENV_VARS
    if not (os.getenv(name) or "").strip()
]

if missing_env_vars:
    raise RuntimeError(
        "Missing required CivicLens environment variable(s): "
        + ", ".join(missing_env_vars)
        + ". Copy backend/.env.example to backend/.env and configure them."
    )

groq_client = AsyncGroq(
    api_key=os.getenv("GROQ_API_KEY")
)

memory_client = Hindsight(
    base_url=os.getenv("HINDSIGHT_BASE_URL"),
    api_key=os.getenv("HINDSIGHT_API_KEY")
)

BANK_ID = os.getenv("HINDSIGHT_BANK_ID")


# --------------------------------------------------
# CIVIC ISSUE CATEGORIES
# --------------------------------------------------
# Specific keywords have higher weights than
# generic words such as "road" or "street".
#
# This prevents a water pipeline complaint that
# mentions a road from being classified as Roads.

ISSUE_CATEGORIES = {
    "water": {
        "water supply": 5,
        "drinking water": 5,
        "pipeline": 5,
        "pipe burst": 5,
        "water leak": 5,
        "water leakage": 5,
        "leaking": 4,
        "leakage": 4,
        "leak": 4,
        "water": 3,
        "supply": 2,
    },

    "electricity": {
        "streetlights": 5,
        "streetlight": 5,
        "street lights": 5,
        "street light": 5,
        "power outage": 5,
        "power failure": 5,
        "electricity": 4,
        "lighting": 3,
        "lights not working": 4,
        "lamp": 2,
        "power": 2,
    },

    "sanitation": {
        "garbage": 5,
        "waste collection": 5,
        "rubbish": 5,
        "trash": 5,
        "drainage": 4,
        "sewage": 5,
        "dump": 3,
        "waste": 3,
        "collection": 2,
    },

    "roads": {
        "pothole": 5,
        "footpath": 4,
        "road damage": 5,
        "road": 1,
        "street": 1,
        "crack": 2,
        "traffic": 2,
    }
}


def keyword_matches(text, keyword):
    """Check for a complete keyword or phrase."""

    pattern = (
        r"(?<!\w)"
        + re.escape(keyword)
        + r"(?!\w)"
    )

    return bool(
        re.search(pattern, text)
    )


def get_category(text):
    """
    Classify a civic complaint using weighted keywords.

    Specific issue descriptions receive higher scores
    than generic location words.
    """

    text = (text or "").lower()

    category_scores = {}

    for category, keywords in ISSUE_CATEGORIES.items():

        score = 0

        for keyword, weight in keywords.items():

            if keyword_matches(text, keyword):
                score += weight

        category_scores[category] = score

    best_category = max(
        category_scores,
        key=category_scores.get
    )

    if category_scores[best_category] == 0:
        return "other"

    logger.info(
        "Category scores: %s",
        category_scores
    )

    logger.info(
        "Selected complaint category: %s",
        best_category
    )

    return best_category


# --------------------------------------------------
# LOCATION MATCHING
# --------------------------------------------------

def location_matches(memory_text, location):

    memory_text = (memory_text or "").lower()
    location = (location or "").lower()

    location_words = [
        word.strip(" ,.-")
        for word in location.split()
        if word.lower().strip(" ,.-")
        not in ["hyderabad", "telangana", "india"]
    ]

    if not location_words:
        return True

    return all(
        word in memory_text
        for word in location_words
    )


# --------------------------------------------------
# BACKEND SAFEGUARD FOR AI NEXT STEPS
# --------------------------------------------------

def enforce_safe_next_steps(ai_response):

    safe_section = """
5. Suggested Next Steps

   - Record the date, time and exact location
     of the observed issue.

   - Keep a written record of any changes
     in the situation.

   - If safe, document visible conditions
     using photographs.

---

Disclaimer: CivicLens provides AI-generated
analysis using citizen-provided information
and stored Hindsight memories.

It does not independently verify incidents,
submit official municipal complaints,
contact authorities or confirm resolution.
"""

    # Replace the AI-generated fifth section
    # and everything after it with fixed content.

    pattern = (
        r"(?:\*\*|__)?\s*"
        r"5\.\s*Suggested\s+Next\s+Steps"
        r"\s*(?:\*\*|__)?[\s\S]*$"
    )

    updated_response, replacements = re.subn(
        pattern,
        safe_section,
        ai_response,
        count=1,
        flags=re.IGNORECASE
    )

    # Fallback if the AI does not generate
    # the expected fifth section.

    if replacements == 0:

        logger.warning(
            "Suggested Next Steps heading not found. "
            "Appending fixed safe section."
        )

        updated_response = (
            ai_response.rstrip()
            + "\n\n"
            + safe_section
        )

    return updated_response


# --------------------------------------------------
# MAIN CIVICLENS AI AGENT
# --------------------------------------------------

async def civic_lens_agent(complaint, location):

    logger.info("Processing a new civic complaint")

    try:

        # ------------------------------------------
        # STEP 1: CLASSIFY COMPLAINT
        # ------------------------------------------

        complaint_category = get_category(
            complaint
        )

        logger.info(
            "Complaint category identified: %s",
            complaint_category
        )

        # ------------------------------------------
        # STEP 2: RETRIEVE HINDSIGHT MEMORIES
        # ------------------------------------------

        logger.info("Searching Hindsight memories")

        memories = await memory_client.arecall(
            bank_id=BANK_ID,
            query=f"{complaint} Location: {location}"
        )

        previous_complaints = []
        seen_memories = set()

        if memories.results:

            for memory in memories.results:

                memory_text = memory.text or ""

                memory_category = get_category(
                    memory_text
                )

                location_match = location_matches(
                    memory_text,
                    location
                )

                category_match = (
                    complaint_category == "other"
                    or memory_category == complaint_category
                )

                memory_key = (
                    memory_text.lower().strip()
                )

                if (
                    location_match
                    and category_match
                    and memory_key not in seen_memories
                ):

                    previous_complaints.append(
                        memory_text
                    )

                    seen_memories.add(
                        memory_key
                    )

        logger.info(
            "Retrieved %s unique relevant memories",
            len(previous_complaints)
        )

        # ------------------------------------------
        # STEP 3: PREPARE MEMORY CONTEXT
        # ------------------------------------------

        if previous_complaints:

            memory_context = "\n".join(
                f"- {memory}"
                for memory in previous_complaints
            )

        else:

            memory_context = (
                "No relevant previous complaints were found."
            )

        # ------------------------------------------
        # STEP 4: GENERATE AI ANALYSIS USING GROQ
        # ------------------------------------------

        logger.info(
            "Generating CivicLens AI analysis"
        )

        response = await groq_client.chat.completions.create(

            model="openai/gpt-oss-120b",

            temperature=0.2,

            messages=[

                {
                    "role": "system",

                    "content": """
You are CivicLens, an evidence-based civic
complaint analysis assistant.

Your job is to analyse a citizen's current
complaint using relevant information retrieved
from Hindsight.

Use EXACTLY these five sections:

1. Complaint Summary
2. Relevant Hindsight Memories
3. Recurring Issue Analysis
4. What We Know and Don't Know
5. Suggested Next Steps

GENERAL RULES:

- Be concise, professional and factual.
- Use simple language understandable by citizens.
- Do not invent facts or statistics.
- Do not assume information that is not provided.
- Clearly separate current complaint information
  from historical memory information.

EVIDENCE AND MEMORY RULES:

- Hindsight memories are stored reports,
  not verified real-world events.
- Retrieved entries are not necessarily
  independent complaints.
- Never assume different entries came from
  different citizens.
- Similar wording does not prove that entries
  describe the same incident.
- Similar wording also does not prove
  separate incidents.
- Do NOT state that entries "likely represent
  multiple recordings of the same underlying
  incident", "are probably the same incident",
  or assume one explanation is more likely
  unless concrete corroborating evidence is
  explicitly provided in the memory text.
- Never interpret the number of retrieved
  memories as the number of citizens.
- Never interpret the number of memories
  as the number of confirmed incidents.
- Distinguish exact duplicate text from
  similar but different reports.
- Preserve dates and locations as recorded.
- Never merge different date ranges into
  one confirmed period.
- Overlapping dates do not prove continuous
  service disruption.
- Do not claim an issue is resolved or ongoing
  without supporting evidence.

RECURRING ISSUE ANALYSIS:

- Explain whether previous reports show
  similarities in category, location or dates.
- Use cautious wording such as "possible
  recurring pattern" or "may reflect" when
  evidence is limited.
- Present alternative possibilities evenly
  without declaring one as "likely":
  repeated recording of the same report,
  related reports, or separate complaints
  with similar descriptions.
- Explicitly note that available memory
  entries cannot confirm whether they refer
  to the same incident or separate incidents.
- If no relevant memories exist, state that clearly.
- Never exaggerate the significance of
  retrieved memories.

OFFICIAL INFORMATION RULES:

- Do not suggest visiting, contacting, calling
  or emailing government departments,
  municipal corporations, ward offices
  or other authorities.
- Do not recommend websites, portals,
  phone numbers or helplines.
- Do not provide unverified complaint procedures.
- Do not instruct citizens to file, submit,
  escalate or follow up on official complaints.
- Never invent government websites,
  officials, contacts or response timelines.
- Do not claim CivicLens has contacted authorities.
- Do not claim an authority has received,
  investigated or resolved a complaint.
- Never present AI-generated conclusions
  as verified government findings.

SUGGESTED NEXT STEPS:

Provide 2-3 practical actions focused on
documenting and understanding the issue.

Examples:
- Record the date, time and location.
- Keep a written record of changes.
- If safe, document visible conditions
  using photographs.

Do not recommend official reporting channels,
government websites, offices or contact details.

Do not imply that CivicLens submits
an official complaint.

FINAL DISCLAIMER:

CivicLens provides AI-generated analysis
using citizen-provided information and
stored Hindsight memories.

It does not independently verify incidents,
submit official municipal complaints,
contact authorities or confirm resolution.
"""
                },

                {
                    "role": "user",

                    "content": f"""
CURRENT COMPLAINT:
{complaint}

LOCATION:
{location}

COMPLAINT CATEGORY:
{complaint_category}

RELEVANT HINDSIGHT MEMORIES:

{memory_context}

Analyse the current complaint using the
five required sections.

Explain any possible recurring pattern,
but do not overstate the evidence.

Distinguish known information from
uncertainty and provide practical next steps.
"""
                }

            ]
        )

        ai_response = (
            response.choices[0].message.content
        )

        if not ai_response:

            raise ValueError(
                "Groq returned an empty AI response."
            )

        # ------------------------------------------
        # STEP 5: APPLY BACKEND OUTPUT SAFEGUARD
        # ------------------------------------------

        ai_response = enforce_safe_next_steps(
            ai_response
        )

        logger.info(
            "Safe next steps applied to AI response"
        )

        # ------------------------------------------
        # STEP 6: STORE COMPLAINT IN HINDSIGHT
        # ------------------------------------------

        logger.info(
            "Storing complaint in Hindsight"
        )

        await memory_client.aretain(

            bank_id=BANK_ID,

            content=(
                f"Citizen complaint: {complaint}. "
                f"Location: {location}. "
                f"Category: {complaint_category}. "
                "Status: Newly reported, "
                "not independently verified."
            )
        )

        logger.info(
            "Complaint processed successfully"
        )

        # ------------------------------------------
        # STEP 7: RETURN RESULT TO FRONTEND
        # ------------------------------------------

        return {
            "complaint": complaint,
            "location": location,
            "category": complaint_category,
            "previous_memories": previous_complaints,
            "ai_response": ai_response
        }

    except Exception:

        logger.exception(
            "Error while processing CivicLens complaint"
        )

        raise
