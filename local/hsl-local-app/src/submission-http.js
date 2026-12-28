function normalizeWebBaseUrl(webBaseUrl) {
  return String(webBaseUrl || "").replace(/\/+$/, "");
}

function parseResponseText(text) {

  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch {
    return {
      rawText: text,
    };
  }
}

module.exports={normalizeWebBaseUrl,parseResponseText};
