# KartKing – Customer Review Insight and Reply Assistant

An academic case-study prototype developed for **ITM Skills University (School of Future Tech, B.Tech CSE 2025–29)** that demonstrates AI-assisted customer review cleaning, PII redaction, complaint classification, analytics, and support reply drafting using Google Apps Script, the Gemini API, and Google Sheets.

> **Academic Prototype Notice:** This repository is a college case-study prototype built on a fictional e-commerce marketplace scenario (**KartKing**). It is designed for academic evaluation and human-in-the-loop demonstration, not as a commercial production system.

---

## Live Demo

- **Live Academic Demo:** [Launch KartKing AI Review Assistant](https://script.google.com/macros/s/AKfycbz067ZoBhleXuEtiruFzBL6SScDZ3gczjFRJ_XpPMBgku4MW30XGapOUsWNLUyHsvbl/exec)

In this live academic prototype:

- users can enter English or Hinglish customer reviews,
- Gemini analyses the review,
- structured JSON is generated,
- PII cleaning is applied,
- human-review status is returned, and
- the result is saved to Google Sheets (`Review_Data`, starting from `R101` onward).

---

## Project Overview

In high-volume e-commerce support operations, customer reviews often mix English and Hinglish, include sensitive personal information, and span multiple complaint categories. Manually reading, anonymising, categorising, and drafting replies for every review is time-consuming and inconsistent.

**KartKing – Customer Review Insight and Reply Assistant** pairs a lightweight Google Apps Script web interface with structured Gemini API JSON output, server-side validation and PII sanitisation, spreadsheet-based analytics, and mandatory human-review flags for sensitive or uncertain cases.

---

## Problem Statement

KartKing is a simulated e-commerce marketplace scenario in which customer reviews were previously analysed manually across scattered spreadsheets. Manual processing made it slow to:

- strip personally identifiable information (PII) before review handling,
- classify complaint types consistently across English and Hinglish reviews,
- track recurring category-level issues (especially in Electronics),
- draft safe, empathetic support replies without unverified promises, and
- escalate high-risk cases for human verification.

---

## Objectives

The system was designed to:

1. Clean and anonymise customer reviews by removing PII while preserving original meaning and tone.
2. Classify product categories, complaint status, complaint types, and sentiment.
3. Calculate complaint frequencies across the review dataset.
4. Rank the most common complaint types in Electronics.
5. Generate concise, policy-safe customer-support reply drafts.
6. Flag ambiguous, low-confidence, or high-risk cases for human review.

---

## Solution Workflow

```text
Customer Review
↓
Cleaning & PII Removal
↓
Classification & Sentiment
↓
Complaint Analysis
↓
Reply Generation
↓
Validation / Human Review
↓
Google Sheets
```

![KartKing End-to-End Workflow](assets/workflow.jpg)

---

## Prompt Engineering

The conceptual workflow was designed as a five-stage prompt chain:

| Stage | Prompt | Responsibility |
| :--- | :--- | :--- |
| **Prompt A** | Cleaning & Anonymization | Remove names, phone numbers, emails, order IDs, addresses, and other PII while preserving English/Hinglish meaning. |
| **Prompt B** | Classification & Extraction | Extract `product_category`, `is_complaint`, `complaint_type`, `sentiment`, and `confidence`. |
| **Prompt C** | Complaint Counting | Aggregate complaint counts across categories and complaint types. |
| **Prompt D** | Complaint Ranking | Rank top recurring complaint types (e.g., Top 5 Electronics complaints). |
| **Prompt E** | Reply Generation | Draft a polite 2–3 sentence reply and evaluate whether human review is required. |

### Prompt Design Principles

Each prompt template in [02_Prompt_Library.pdf](Documents%20/02_Prompt_Library.pdf) follows a structured six-part specification:

- **Role**
- **Context**
- **Task**
- **Constraints**
- **Examples**
- **Output Format** (JSON-compatible / machine-readable)

### Negative Constraints

To prevent hallucinations and unsafe support commitments, prompts explicitly forbid the model from:

- inventing facts or order details not present in the review,
- promising unsupported refunds,
- promising replacements,
- promising compensation or discounts, and
- inventing delivery confirmations.

### Conceptual Chain vs. Live Implementation

The solution was designed using a staged prompt-chain architecture (`Prompt A` through `Prompt E`). In the live prototype (`Code.gs`), review-level stages were consolidated into a single structured Gemini call (`callGeminiForAnalysis_()`) for simpler integration and lower latency—the live web app does **not** make five separate Gemini API calls per review. Complaint counting and ranking (`Prompt C` and `Prompt D`) are handled deterministically using Google Sheets formulas across `Complaint_Analysis`, `Dashboard`, and `Live_Analytics`.

![Prompt Chaining and Validation Gate Diagram](assets/prompt-chaining-validation.jpg)

---

## Tool Selection

Both ChatGPT and Gemini produced semantically acceptable outputs on the same sample reviews (documented in [05_Tool_Comparison.pdf](Documents%20/05_Tool_Comparison.pdf)). Gemini was selected for the final prototype because it was slightly faster in the project test and integrated conveniently with the Google Sheets / Apps Script workflow.

Observed sample-test turnaround times in this project:

- **ChatGPT:** ≈ 2.90 seconds
- **Gemini:** ≈ 2.50 seconds

*Note: These timings and observations apply only to this project's sample test and workflow fit, not as universal benchmarks.*

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | HTML, CSS, JavaScript |
| **Backend** | Google Apps Script |
| **AI / LLM** | Gemini API |
| **Data Layer** | Google Sheets |
| **Output Format** | JSON |
| **Deployment** | Google Apps Script Web App |
| **Version Control** | Git / GitHub |

---

## Project Architecture

```text
Index.html  ──▶  Code.gs (processReview)  ──▶  Gemini API (Structured JSON)
                     │                                 │
                     ▼                                 ▼
              Google Sheets  ◀──  JSON Validation + PII Sanitisation + Human-Review Gate
              (Review_Data)
```

### End-to-End Request Flow

1. **Web UI (`Index.html`):** The user submits an English or Hinglish customer review (or loads a demo review) via `google.script.run.processReview(reviewText)`.
2. **Backend Orchestration (`Code.gs`):**
   - Acquires a script lock (`LockService.getScriptLock()`) to prevent duplicate `Review_ID`s on concurrent requests.
   - Reads `GEMINI_API_KEY` securely from Google Apps Script Script Properties (`PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY')`). No API key is stored in source files or this repository.
   - Scans column A of `Review_Data` to assign the next sequential ID (`R101+`).
3. **Structured Gemini Analysis:** Sends the review to the Gemini API with `responseMimeType: 'application/json'` requesting a strict 9-field JSON schema.
4. **Validation & Guardrails:**
   - `parseAndValidateGeminiJson_()` verifies all 9 required keys, validates allowed enum values for `product_category`, `complaint_type`, and `sentiment`, checks `confidence` bounds (`0.00`–`1.00`), and sets `human_review_required = true` when `confidence < 0.80` or `complaint_type === 'refund_delay'`.
   - `enforcePiiSanitization_()` performs a server-side regex safety pass to redact any residual email addresses, UPI IDs, order IDs, or phone numbers and sets `piiRemoved`.
5. **Google Sheets Persistence (`Review_Data`):** `appendReviewRowSafely_()` appends a 16-column row (columns `A`–`P`, including `Cleaning_JSON`, `Classification_JSON`, and `Reply_JSON`) strictly after the last non-empty row so existing benchmark rows remain untouched.

---

## Dataset

The submitted benchmark is frozen at `R001`–`R100`. Live demo submissions from `R101` onward are tracked separately so the original evaluation metrics remain unchanged.

- **Benchmark Dataset (`R001`–`R100`):** 100 synthetic English and Hinglish e-commerce reviews across Electronics, Fashion, and Home & Kitchen.
- **Live Demo Submissions (`R101` onward):** Reviews submitted through the live academic demo are written sequentially starting at `R101` and summarised separately in the `Live_Analytics` sheet.

---

## Results

Measured performance across the frozen 100-review benchmark dataset (`R001`–`R100`):

### Benchmark Summary

| Metric | Value |
| :--- | :--- |
| **Benchmark Dataset** | 100 synthetic reviews |
| **Total Complaints** | 86 |
| **Electronics Reviews** | 54 |
| **Electronics Complaints** | 49 |

### Top 5 Electronics Complaint Types

| Rank | Complaint Type | Count |
| :---: | :--- | :---: |
| 1 | `battery_issue` | 12 |
| 2 | `defective_product` | 10 |
| 3 | `damaged_product` | 8 |
| 4 | `late_delivery` | 6 |
| 5 | `missing_item` | 5 |
| **Total** | **Top 5 Electronics Complaints** | **41** |

### Reply Quality (86 Complaint Reviews)

| Edit Status | Count | Share |
| :--- | :---: | :---: |
| **No Edit** | 73 / 86 | 84.9% |
| **Minor Edit** | 8 / 86 | 9.3% |
| **Major Edit** | 5 / 86 | 5.8% |

---

## Validation & Reliability

The prototype underwent multi-part verification (see [04_Validation_Evidence.pdf](Documents%20/04_Validation_Evidence.pdf)):

### 100-Review Validation (`R001`–`R100`)

| Validation Outcome | Count |
| :--- | :---: |
| **Correct** | 89 |
| **Partly Correct** | 6 |
| **Wrong** | 3 |
| **Unverifiable** | 2 |
| **Validation Accuracy** | **89.0%** |

> **Accuracy Calculation Note:** Validation Accuracy is strictly `89 / 100 = 89.0%`. *Partly Correct* outputs are not included in the accuracy calculation.

### 10-Run Reliability Testing

10-run reliability testing showed strong semantic consistency across repeated runs. Complaint status and sentiment remained consistent, while minor variation appeared in exact complaint-label formatting and product-category wording. This motivated the use of fixed complaint taxonomies and fixed category lists.

- `is_complaint`: consistent across all 10 runs
- `sentiment`: consistent across all 10 runs
- `confidence`: consistent across all 10 runs
- Exact complaint label: approximately 80% exact-format consistency
- Product category wording: showed minor variation prior to strict enum enforcement

### 30-Case Failure & Hallucination Stress Testing

30 failure/hallucination stress cases covering:

- multi-issue reviews
- missing information
- unsupported or unverified claims
- mixed sentiment
- unverifiable cases
- ambiguous cases
- no-issue inputs

Hallucination-risk flags raised during stress testing (`H02`, `H06`, `H07`, `H12–H24`, `H28`) represent **potential risk flags requiring human verification, not confirmed hallucinations**.

---

## Productivity Improvement

Handling time was benchmarked by comparing manual spreadsheet review against end-to-end AI-assisted processing (paste → submit → response → read/check):

| Workflow Mode | Average Handling Time |
| :--- | :---: |
| **Manual Processing** | 117.4 seconds / review |
| **AI-Assisted (End-to-End)** | 26.2 seconds / review |
| **Measured Handling-Time Reduction** | **77.7%** |

---

## Responsible AI

Responsible AI safeguards are documented in [06_Responsible_AI_Review.pdf](Documents%20/06_Responsible_AI_Review.pdf):

- **PII Removal:** Names, phone numbers, email addresses, order IDs, UPI IDs, addresses, and other PII are removed/redacted before or during processing.
- **English / Hinglish Fairness:** English and Hinglish reviews receive equivalent treatment; spelling mistakes or informal phrasing are not penalised.
- **No Unsupported Promises:** Strict negative constraints prevent the system from inventing refunds, replacements, compensation, discounts, or delivery confirmations.
- **Ambiguity & Low-Confidence Escalation:** Ambiguous reviews, sarcastic inputs, and outputs with `confidence < 0.80` are escalated for human review.
- **Legal / Sensitive-Case Human Review:** Refund/compensation disputes, legal threats, safety hazards, and unsupported claims trigger mandatory human oversight.
- **Human Oversight:** The system acts only as a human-assisted workflow, not as a fully autonomous agent.

**Final Responsible AI Recommendation:** **GO WITH CONDITIONS**

![Responsible AI Governance Flow](assets/responsible-ai.jpg)

---

## Repository Structure

```text
KartKing/
├── .gitignore
├── Code.gs
├── Index.html
├── README.md
├── Documents /
│   ├── 01_Problem_Canvas_and_Workflow_Map.pdf
│   ├── 02_Prompt_Library.pdf
│   ├── 03_Working_Solution_FINAL.pdf
│   ├── 04_Validation_Evidence.pdf
│   ├── 05_Tool_Comparison.pdf
│   ├── 06_Responsible_AI_Review.pdf
│   ├── 07_Final_Report_FINAL.pdf
│   └── KartKing – Customer Review Insight and Reply Assistant.xlsx
├── assets/
│   ├── prompt-chaining-validation.jpg
│   ├── responsible-ai.jpg
│   └── workflow.jpg
└── screenshots/
    ├── dashboard.png
    ├── live-analytics.png
    └── web-app-demo.png
```

---

## Screenshots

### Web App Live Demo
![KartKing Web App Demo](screenshots/web-app-demo.png)

### Benchmark Analytics Dashboard (`R001`–`R100`)
![KartKing Benchmark Dashboard](screenshots/dashboard.png)

### Live Demo Analytics (`R101` Onward)
![KartKing Live Analytics](screenshots/live-analytics.png)

---

## Documents

All project deliverables and the exported Excel workbook are stored in `Documents /`:

- [01_Problem_Canvas_and_Workflow_Map.pdf](Documents%20/01_Problem_Canvas_and_Workflow_Map.pdf)
- [02_Prompt_Library.pdf](Documents%20/02_Prompt_Library.pdf)
- [03_Working_Solution_FINAL.pdf](Documents%20/03_Working_Solution_FINAL.pdf)
- [04_Validation_Evidence.pdf](Documents%20/04_Validation_Evidence.pdf)
- [05_Tool_Comparison.pdf](Documents%20/05_Tool_Comparison.pdf)
- [06_Responsible_AI_Review.pdf](Documents%20/06_Responsible_AI_Review.pdf)
- [07_Final_Report_FINAL.pdf](Documents%20/07_Final_Report_FINAL.pdf)
- [KartKing – Customer Review Insight and Reply Assistant.xlsx](Documents%20/KartKing%20%E2%80%93%20Customer%20Review%20Insight%20and%20Reply%20Assistant.xlsx)

---

## Running / Setup

This public repository does **not** contain a Gemini API key or any private credentials. To reproduce the academic demo in your own Google account:

1. Create or open a Google Sheet containing a `Review_Data` tab (matching columns `A`–`P`: `Review_ID`, `Original_Review`, `Clean_Review`, `Product_Category`, `Is_Complaint`, `Complaint_Type`, `Sentiment`, `Confidence`, `Cleaning_JSON`, `Classification_JSON`, `AI_Reply`, `Reply_JSON`, `Human_Review_Required`, `Human_Edit_Status`, `JSON_Valid`, `Validation_Status`), or import the structure from the included `.xlsx` workbook.
2. Open **Extensions → Apps Script** from the Google Sheet.
3. Add `Code.gs` and `Index.html` from this repository.
4. In Apps Script, go to **Project Settings → Script Properties** and add:
   - Property name: `GEMINI_API_KEY`
   - Property value: your own Gemini API key *(never paste an API key into source code)*
   - *(Optional)* `GEMINI_MODEL` (defaults to `gemini-3.5-flash-lite`) and `SPREADSHEET_ID` (if running as a standalone script).
5. Click **Deploy → New deployment → Web app** and choose the appropriate access settings.
6. Open the deployed Web App URL to analyse English or Hinglish reviews and log results to `Review_Data`.

---

## Academic Note

- All customer reviews in the evaluation dataset are **synthetic** and created solely for academic testing.
- This project is an **academic prototype** and not a commercial production system.
- The submitted benchmark is frozen at `R001`–`R100`.
- Live demo submissions (`R101` onward) are tracked separately in `Live_Analytics` so the original evaluation metrics remain unchanged.

---

## Author

**Ayush Mishra**  
B.Tech CSE (2025–29)  
School of Future Tech  
ITM Skills University
