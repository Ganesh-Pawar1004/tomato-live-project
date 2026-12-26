import { buildErrorObj, rrLogger } from "./logger.js";
import { currentCorrelationId } from "./request-context.js";

export async function httpCall({ url, method = "GET", headers = {}, body, timeoutMs = 5000, correlationId, retryCount = 0 }) {
  const corr = correlationId || currentCorrelationId();
  rrLogger("TRACE", corr, `BEFORE_REQUEST HTTP ${method}`, "BEFORE_REQUEST", "External HTTP call", { method, url, timeoutMs, retryCount });
  try {
    const response = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) throw Error(`Upstream returned ${response.status}`);
    rrLogger("TRACE", corr, `AFTER_REQUEST HTTP ${method}`, "AFTER_REQUEST", "External HTTP call", { method, url, status: response.status, retryCount });
    return { status: response.status, headers: response.headers, payload: await response.json() };
  } catch (error) {
    rrLogger(
      "ERROR",
      corr,
      `ERROR HTTP ${method}`,
      "ERROR",
      "External HTTP call",
      { method, url, retryCount },
      buildErrorObj(error, { severity: "HIGH", raiseIncident: "TRUE", errorType: "UpstreamHttpError" })
    );
    throw error;
  }
}
