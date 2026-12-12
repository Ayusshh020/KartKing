/**
 * KartKing – Customer Review Insight and Reply Assistant
 * Google Apps Script Server-Side Backend (Code.gs)
 *
 * Reads GEMINI_API_KEY from Script Properties, analyses customer reviews via
 * Gemini (server-side only), generates the next sequential Review_ID (R101+),
 * and appends structured results to the "Review_Data" sheet.
 */

const SHEET_NAME = 'Review_Data';
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

const ALLOWED_CATEGORIES = [
  'Electronics',
  'Fashion',
  'Home & Kitchen'
];

const ALLOWED_COMPLAINT_TYPES = [
  'defective_product',
  'damaged_product',
  'late_delivery',
  'wrong_product',
  'refund_delay',
  'missing_item',
  'poor_quality',
  'size_issue',
  'battery_issue',
  'packaging_issue',
  'none'
];

const ALLOWED_SENTIMENTS = [
  'Positive',
  'Negative',
  'Neutral',
  'Mixed'
];

/**
 * Serves the single-page web application UI.
 *
 * @return {HtmlOutput} Rendered Index.html page.
 */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('KartKing AI Review Assistant')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * Analyses a customer review using Gemini and appends the structured result
 * as a new row in the "Review_Data" sheet without modifying existing rows.
 *
 * @param {string} reviewText Raw customer review entered in the web app.
 * @return {Object} Structured analysis payload and save metadata for the UI.
 */
function processReview(reviewText) {
  if (typeof reviewText !== 'string' || !reviewText.trim()) {
    throw new Error('Please enter a customer review before analysing.');
  }

  const originalReview = reviewText.trim();
  const scriptProps = PropertiesService.getScriptProperties();
  const apiKey = (scriptProps.getProperty('GEMINI_API_KEY') || '').trim();

  if (!apiKey) {
    throw new Error(
      'Missing GEMINI_API_KEY. Open Apps Script -> Project Settings -> Script Properties and add GEMINI_API_KEY.'
    );
  }

  const modelName =
    (scriptProps.getProperty('GEMINI_MODEL') || '').trim() || DEFAULT_GEMINI_MODEL;

  const sheet = getReviewDataSheet_();

  // Acquire script lock so concurrent submissions cannot generate duplicate Review_IDs.
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (lockErr) {
    throw new Error('The server is busy processing another review. Please try again in a moment.');
  }

  try {
    const nextReviewId = generateNextReviewId_(sheet);
    const geminiResult = callGeminiForAnalysis_(originalReview, nextReviewId, apiKey, modelName);

    // Server-side PII sanitization safety check and detection flag.
    const piiCheck = enforcePiiSanitization_(originalReview, geminiResult.clean_review);
    geminiResult.clean_review = piiCheck.cleanReview;

    // Build structured JSON payloads for columns I, J, and L.
    const cleaningJson = {
      review_id: geminiResult.review_id,
      clean_review: geminiResult.clean_review,
      pii_removed: piiCheck.piiRemoved
    };

    const classificationJson = {
      review_id: geminiResult.review_id,
      product_category: geminiResult.product_category,
      is_complaint: geminiResult.is_complaint,
      complaint_type: geminiResult.complaint_type,
      sentiment: geminiResult.sentiment,
      confidence: geminiResult.confidence
    };

    const replyJson = {
      review_id: geminiResult.review_id,
      complaint_type: geminiResult.complaint_type,
      reply: geminiResult.reply,
      human_review_required: geminiResult.human_review_required
    };

    const rowValues = [
      geminiResult.review_id,                                                       // A: Review_ID
      originalReview,                                                               // B: Original_Review
      geminiResult.clean_review,                                                    // C: Clean_Review
      geminiResult.product_category === null ? 'null' : geminiResult.product_category, // D: Product_Category
      geminiResult.is_complaint,                                                    // E: Is_Complaint
      geminiResult.complaint_type,                                                  // F: Complaint_Type
      geminiResult.sentiment,                                                       // G: Sentiment
      geminiResult.confidence,                                                      // H: Confidence
      JSON.stringify(cleaningJson),                                                 // I: Cleaning_JSON
      JSON.stringify(classificationJson),                                           // J: Classification_JSON
      geminiResult.reply,                                                           // K: AI_Reply
      JSON.stringify(replyJson),                                                    // L: Reply_JSON
      geminiResult.human_review_required,                                           // M: Human_Review_Required
      'Pending Review',                                                             // N: Human_Edit_Status
      true,                                                                         // O: JSON_Valid
      'Pending'                                                                     // P: Validation_Status
    ];

    const appendedRowNumber = appendReviewRowSafely_(sheet, rowValues);

    return {
      success: true,
      review_id: geminiResult.review_id,
      original_review: originalReview,
      clean_review: geminiResult.clean_review,
      product_category: geminiResult.product_category,
      is_complaint: geminiResult.is_complaint,
      complaint_type: geminiResult.complaint_type,
      sentiment: geminiResult.sentiment,
      confidence: geminiResult.confidence,
      reply: geminiResult.reply,
      human_review_required: geminiResult.human_review_required,
      pii_removed: piiCheck.piiRemoved,
      raw_json: geminiResult,
      cleaning_json: cleaningJson,
      classification_json: classificationJson,
      reply_json: replyJson,
      saved_row: appendedRowNumber,
      sheet_name: SHEET_NAME
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Resolves the target "Review_Data" sheet from the bound spreadsheet
 * (or optional SPREADSHEET_ID script property if standalone).
 *
 * @return {Sheet} The Review_Data worksheet.
 */
function getReviewDataSheet_() {
  let spreadsheet = SpreadsheetApp.getActiveSpreadsheet();

  if (!spreadsheet) {
    const spreadsheetId = (
      PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID') || ''
    ).trim();

    if (spreadsheetId) {
      try {
        spreadsheet = SpreadsheetApp.openById(spreadsheetId);
      } catch (openErr) {
        throw new Error(
          'Unable to open the spreadsheet using SPREADSHEET_ID. Verify the ID and permissions.'
        );
      }
    }
  }

  if (!spreadsheet) {
    throw new Error(
      'Google Sheet not found. Open your "KartKing – Customer Review Insight and Reply Assistant" Google Sheet and attach this script via Extensions -> Apps Script (or set SPREADSHEET_ID in Script Properties).'
    );
  }

  const sheet = spreadsheet.getSheetByName(SHEET_NAME);
  if (!sheet) {
    throw new Error(
      'Required sheet "' +
        SHEET_NAME +
        '" was not found in "' +
        spreadsheet.getName() +
        '". Ensure a tab named "' +
        SHEET_NAME +
        '" exists.'
    );
  }

  return sheet;
}

/**
 * Scans existing Review_IDs in column A of Review_Data and returns the next
 * sequential ID (e.g., if R100 is the highest, returns R101).
 *
 * @param {Sheet} sheet The Review_Data worksheet.
 * @return {string} Next Review_ID.
 */
function generateNextReviewId_(sheet) {
  const lastRow = sheet.getLastRow();
  let maxNumber = 0;

  if (lastRow >= 1) {
    const idValues = sheet.getRange(1, 1, lastRow, 1).getValues();
    for (let i = 0; i < idValues.length; i++) {
      const cell = String(idValues[i][0] || '').trim();
      const match = /^R(\d+)$/i.exec(cell);
      if (match) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > maxNumber) {
          maxNumber = num;
        }
      }
    }
  }

  const nextNumber = maxNumber + 1;
  return 'R' + String(nextNumber).padStart(3, '0');
}

/**
 * Appends a new row strictly after the last non-empty data row (checking columns A and B)
 * so existing R001-R100 rows are never modified or overwritten.
 *
 * @param {Sheet} sheet The Review_Data worksheet.
 * @param {Array} rowValues 16-element array matching columns A through P.
 * @return {number} 1-based row index where the new row was written.
 */
function appendReviewRowSafely_(sheet, rowValues) {
  try {
    const lastRow = sheet.getLastRow();
    let lastOccupiedRow = 1;

    if (lastRow >= 2) {
      const keyColumns = sheet.getRange(1, 1, lastRow, 2).getValues();

      for (let i = keyColumns.length - 1; i >= 0; i--) {
        const colA = String(keyColumns[i][0] || '').trim();
        const colB = String(keyColumns[i][1] || '').trim();

        if (colA !== '' || colB !== '') {
          lastOccupiedRow = i + 1;
          break;
        }
      }
    }

    const targetRow = lastOccupiedRow + 1;

    sheet.getRange(targetRow - 1, 1, 1, 16)
      .copyTo(
        sheet.getRange(targetRow, 1, 1, 16),
        SpreadsheetApp.CopyPasteType.PASTE_FORMAT,
        false
      );

    sheet.getRange(targetRow, 1, 1, rowValues.length)
      .setValues([rowValues]);

    sheet.getRange(targetRow, 1, 1, 16)
      .setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);

    sheet.setRowHeight(targetRow, 21);

    SpreadsheetApp.flush();

    return targetRow;

  } catch (err) {
    throw new Error(
      'Failed to append new row to "' +
      SHEET_NAME +
      '": ' +
      err.message
    );
  }
}

/**
 * Calls the Gemini API server-side with strict JSON instructions and validates
 * the returned JSON schema and allowed enum values.
 *
 * @param {string} originalReview Raw customer review text.
 * @param {string} reviewId Generated Review_ID (e.g. R101).
 * @param {string} apiKey Gemini API key from Script Properties.
 * @param {string} modelName Gemini model ID.
 * @return {Object} Validated 9-field analysis object.
 */
function callGeminiForAnalysis_(originalReview, reviewId, apiKey, modelName) {
  const endpoint =
    'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(modelName) +
    ':generateContent';

  const systemInstruction = [
    'You are the AI Review Analyst & Support Reply Assistant for KartKing, an Indian e-commerce platform.',
    'Analyse the customer review and return ONLY a single valid JSON object with NO markdown fences, NO extra keys, and NO commentary.',
    '',
    'The JSON object MUST contain EXACTLY these 9 keys:',
    '{',
    '  "review_id": "",',
    '  "clean_review": "",',
    '  "product_category": "",',
    '  "is_complaint": true,',
    '  "complaint_type": "",',
    '  "sentiment": "",',
    '  "confidence": 0.00,',
    '  "reply": "",',
    '  "human_review_required": false',
    '}',
    '',
    'Strict Rules:',
    '1. "review_id": MUST be "' + reviewId + '".',
    '2. "clean_review": Preserve the exact English/Hinglish meaning and tone without translating Hinglish into formal English. Remove any names, phone numbers, email addresses, order IDs, tracking IDs, UPI IDs, home/street addresses, PIN codes, and any other PII.',
    '3. "product_category": MUST be ONLY one of: "Electronics", "Fashion", "Home & Kitchen", or null (JSON null if unclear or outside these three).',
    '4. "is_complaint": boolean (true if the customer reports a problem, defect, delay, or dissatisfaction; false otherwise).',
    '5. "complaint_type": Classify ONLY ONE primary complaint type from this exact list:',
    '   "defective_product", "damaged_product", "late_delivery", "wrong_product", "refund_delay", "missing_item", "poor_quality", "size_issue", "battery_issue", "packaging_issue", "none".',
    '   Use "none" whenever is_complaint is false.',
    '6. "sentiment": MUST be one of "Positive", "Negative", "Neutral", or "Mixed".',
    '7. "confidence": Number between 0.00 and 1.00 (rounded to 2 decimal places).',
    '8. "reply": Polite, empathetic, and concise customer support response (2-3 sentences).',
    '   NEVER invent or promise refunds, replacements, compensation, discounts, or delivery confirmations.',
    '9. "human_review_required": Set true whenever ANY of the following apply:',
    '   - Refund, money-back, or compensation is involved',
    '   - Legal threats, consumer court, fraud accusations, safety hazards, or sensitive content is present',
    '   - The review is ambiguous, unclear, or sarcastic',
    '   - confidence is below 0.80',
    '   - An unsupported customer claim requires manual verification'
  ].join('\n');

  const userPrompt =
    'Assigned review_id: ' + reviewId + '\nCustomer Review:\n"""\n' + originalReview + '\n"""';

  const payload = {
    systemInstruction: {
      parts: [{ text: systemInstruction }]
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: userPrompt }]
      }
    ],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json'
    }
  };

  let response;
  try {
    response = UrlFetchApp.fetch(endpoint, {
      method: 'post',
      contentType: 'application/json',
      headers: {
        'x-goog-api-key': apiKey
      },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });
  } catch (networkErr) {
    throw new Error('Failed to reach Gemini API: ' + networkErr.message);
  }

  const statusCode = response.getResponseCode();
  const responseBody = response.getContentText();

  if (statusCode !== 200) {
    let apiErrorMsg = 'HTTP ' + statusCode;
    try {
      const errObj = JSON.parse(responseBody);
      if (errObj && errObj.error && errObj.error.message) {
        apiErrorMsg += ' - ' + errObj.error.message;
      }
    } catch (ignored) {
      if (responseBody) {
        apiErrorMsg += ' - ' + responseBody.slice(0, 200);
      }
    }
    throw new Error('Gemini API request failed (' + apiErrorMsg + ').');
  }

  let rawModelText = '';
  try {
    const apiResponse = JSON.parse(responseBody);
    const candidate = apiResponse && apiResponse.candidates && apiResponse.candidates[0];
    const parts = candidate && candidate.content && candidate.content.parts;
    if (!parts || !parts.length || typeof parts[0].text !== 'string') {
      const finishReason = candidate && candidate.finishReason ? candidate.finishReason : 'unknown';
      throw new Error('Gemini returned no text output (finishReason: ' + finishReason + ').');
    }
    rawModelText = parts[0].text;
  } catch (extractErr) {
    throw new Error('Unexpected Gemini API response structure: ' + extractErr.message);
  }

  return parseAndValidateGeminiJson_(rawModelText, reviewId);
}

/**
 * Parses Gemini's JSON text and strictly validates every required field and enum.
 *
 * @param {string} rawText Text returned by Gemini.
 * @param {string} expectedReviewId Expected Review_ID (e.g. R101).
 * @return {Object} Normalized and validated 9-field object.
 */
function parseAndValidateGeminiJson_(rawText, expectedReviewId) {
  let cleanedText = String(rawText || '').trim();

  // Strip optional markdown code fences if present.
  cleanedText = cleanedText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed;
  try {
    parsed = JSON.parse(cleanedText);
  } catch (jsonErr) {
    throw new Error('Gemini returned invalid JSON: ' + jsonErr.message);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Gemini JSON response must be a JSON object.');
  }

  const requiredKeys = [
    'review_id',
    'clean_review',
    'product_category',
    'is_complaint',
    'complaint_type',
    'sentiment',
    'confidence',
    'reply',
    'human_review_required'
  ];

  for (let i = 0; i < requiredKeys.length; i++) {
    if (!(requiredKeys[i] in parsed)) {
      throw new Error('Gemini JSON response is missing required field: "' + requiredKeys[i] + '".');
    }
  }

  const cleanReview = String(parsed.clean_review || '').trim();
  if (!cleanReview) {
    throw new Error('Gemini JSON response returned an empty "clean_review".');
  }

  // Validate product_category.
  let productCategory = parsed.product_category;
  if (productCategory === '' || productCategory === 'null' || productCategory === undefined) {
    productCategory = null;
  }
  if (productCategory !== null && ALLOWED_CATEGORIES.indexOf(productCategory) === -1) {
    throw new Error('Invalid product_category returned by Gemini: "' + productCategory + '".');
  }

  // Validate booleans.
  if (typeof parsed.is_complaint !== 'boolean') {
    throw new Error('Invalid "is_complaint" value returned by Gemini; expected boolean.');
  }
  if (typeof parsed.human_review_required !== 'boolean') {
    throw new Error('Invalid "human_review_required" value returned by Gemini; expected boolean.');
  }

  // Validate complaint_type.
  let complaintType = String(parsed.complaint_type || '').trim();
  if (ALLOWED_COMPLAINT_TYPES.indexOf(complaintType) === -1) {
    throw new Error('Invalid complaint_type returned by Gemini: "' + complaintType + '".');
  }
  if (!parsed.is_complaint) {
    complaintType = 'none';
  }

  // Validate sentiment.
  let sentiment = String(parsed.sentiment || '').trim();
  const normalizedSentiment = sentiment.charAt(0).toUpperCase() + sentiment.slice(1).toLowerCase();
  if (ALLOWED_SENTIMENTS.indexOf(normalizedSentiment) !== -1) {
    sentiment = normalizedSentiment;
  } else {
    throw new Error('Invalid sentiment returned by Gemini: "' + sentiment + '".');
  }

  // Validate confidence (0.00 - 1.00).
  const confidenceNum = Number(parsed.confidence);
  if (isNaN(confidenceNum) || confidenceNum < 0 || confidenceNum > 1) {
    throw new Error('Invalid confidence score returned by Gemini: "' + parsed.confidence + '".');
  }
  const confidence = Math.round(confidenceNum * 100) / 100;

  const reply = String(parsed.reply || '').trim();
  if (!reply) {
    throw new Error('Gemini JSON response returned an empty "reply".');
  }

  // Enforce deterministic human-review rule for low confidence or refund delays.
  let humanReviewRequired = parsed.human_review_required;
  if (confidence < 0.80 || complaintType === 'refund_delay') {
    humanReviewRequired = true;
  }

  return {
    review_id: expectedReviewId,
    clean_review: cleanReview,
    product_category: productCategory,
    is_complaint: parsed.is_complaint,
    complaint_type: complaintType,
    sentiment: sentiment,
    confidence: confidence,
    reply: reply,
    human_review_required: humanReviewRequired
  };
}

/**
 * Checks whether PII existed in the original review or was redacted, and scrubs
 * any residual email, phone number, or order ID if missed by the model.
 *
 * @param {string} originalReview Raw input text.
 * @param {string} modelCleanReview Cleaned review returned by Gemini.
 * @return {{cleanReview: string, piiRemoved: boolean}}
 */
function enforcePiiSanitization_(originalReview, modelCleanReview) {
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const phoneRegex = /(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{3,5}\)?[\s-]?)?\d{6,10}\b/g;
  const orderIdRegex = /\b(?:order\s*(?:id|no|number|#)\s*[:#-]?\s*[A-Z0-9-]{4,}|(?:OD|KK)[-\s]?\d{4,}|#\d{5,})\b/gi;
  const upiRegex = /\b[a-zA-Z0-9._-]{2,}@[a-zA-Z]{2,}\b/g;

  const hadPiiInOriginal =
    emailRegex.test(originalReview) ||
    /(?:\+91[\s-]?)?[6-9]\d{9}\b/.test(originalReview) ||
    orderIdRegex.test(originalReview) ||
    upiRegex.test(originalReview);

  let cleanReview = modelCleanReview;
  let scrubbedByServer = false;

  const replaceAndTrack = function (text, regex, replacement) {
    regex.lastIndex = 0;
    if (regex.test(text)) {
      scrubbedByServer = true;
      regex.lastIndex = 0;
      return text.replace(regex, replacement);
    }
    return text;
  };

  cleanReview = replaceAndTrack(cleanReview, emailRegex, '[REDACTED_EMAIL]');
  cleanReview = replaceAndTrack(cleanReview, upiRegex, '[REDACTED_ID]');
  cleanReview = replaceAndTrack(cleanReview, orderIdRegex, '[REDACTED_ORDER_ID]');
  cleanReview = replaceAndTrack(cleanReview, /(?:\+91[\s-]?)?[6-9]\d{9}\b/g, '[REDACTED_PHONE]');
  cleanReview = replaceAndTrack(cleanReview, phoneRegex, function (match) {
    // Avoid redacting short product quantities/hours like "1" or "2025".
    const digitsOnly = match.replace(/\D/g, '');
    return digitsOnly.length >= 8 ? '[REDACTED_PHONE]' : match;
  });

  const hasRedactionToken = /\[(?:REDACTED|NAME|PHONE|EMAIL|ADDRESS|ORDER_ID|PII)[^\]]*\]/i.test(
    cleanReview
  );
  const hasIntroOrAddressCue = /\b(?:my name is|mera naam|naam hai|address|pin\s*code|pincode|mob(?:ile)?|contact|phone)\b/i.test(
    originalReview
  );

  // Detect whether whole words/tokens were dropped (ignoring punctuation/whitespace edits).
  const normalizeTokens = function (str) {
    return str
      .toLowerCase()
      .replace(/[^\w\s]/g, '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  };
  const origTokens = normalizeTokens(originalReview);
  const cleanTokens = normalizeTokens(cleanReview);
  const tokensRemoved = origTokens.length > cleanTokens.length && hasIntroOrAddressCue;

  const piiRemoved = Boolean(
    hadPiiInOriginal || scrubbedByServer || hasRedactionToken || tokensRemoved
  );

  return {
    cleanReview: cleanReview,
    piiRemoved: piiRemoved
  };
}
