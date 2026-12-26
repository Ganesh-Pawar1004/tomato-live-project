import { readProperty } from "./properties.js";
import { currentCorrelationId } from "./request-context.js";

const levelArray = ["INFO", "ERROR", "TRACE", "WARN", "DEBUG"];
const tpArray = ["START", "BEFORE_REQUEST", "AFTER_REQUEST", "BEFORE_TRANSFORM", "AFTER_TRANSFORM", "ERROR", "RETRY", "END", "AUDIT_START", "AUDIT_END"];
const severityArray = ["HIGH", "MEDIUM", "LOW"];
const raiseIncidentArray = ["TRUE", "FALSE"];
const incidentWindowArray = ["none", "every", "day", "week"];
const SENSITIVE_KEY_RE = /^(authorization|cookie|x-signature|token|password|secret|apikey|api_key)$/i;

const readSafeProperty = (key, fallback) => {
  try {
    return readProperty(key);
  } catch {
    return fallback;
  }
};
const maxLogLength = Number(process.env.MAX_LOG_LENGTH || readSafeProperty("log.max.length", 1000));
const trimLog = String(process.env.LOG_TRIM_FLAG || "TRUE");

function redactSensitive(value, seen = new WeakSet()) {
  if (value === null || value === undefined || typeof value !== "object") return value;
  if (value instanceof Error) return { name: value.name, code: value.code, message: value.message };
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => redactSensitive(item, seen));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SENSITIVE_KEY_RE.test(k) ? "[REDACTED]" : redactSensitive(v, seen);
  }
  return out;
}

export function buildErrorObj(err = {}, overrides = {}) {
  const severity = String(overrides.severity || (err?.status >= 500 ? "HIGH" : "MEDIUM")).toUpperCase();
  const raiseIncident = String(overrides.raiseIncident ?? (severity === "HIGH" ? "TRUE" : "FALSE")).toUpperCase();
  const incidentWindow = overrides.incidentWindow ?? "none";
  return {
    severity: severityArray.includes(severity) ? severity : "MEDIUM",
    exception: overrides.exception ?? (err?.name || "Error"),
    raiseIncident: raiseIncidentArray.includes(raiseIncident) ? raiseIncident : "FALSE",
    errorType: overrides.errorType ?? (err?.name || "ApplicationError"),
    errorMessage: String(overrides.errorMessage ?? err?.message ?? "Unexpected error").slice(0, maxLogLength),
    errorCode: String(overrides.errorCode ?? err?.code ?? err?.status ?? "INTERNAL_ERROR"),
    incidentSupportGroup: overrides.incidentSupportGroup ?? (process.env.INCIDENT_SUPPORT_GROUP || "tomato-backend-ops"),
    incidentWindow: incidentWindowArray.includes(String(incidentWindow).toLowerCase()) ? String(incidentWindow).toLowerCase() : "none",
  };
}

export function validateInput(args) {
  const invalidFieldArray = [];
  const levelValid = typeof args[0] === "string" && levelArray.includes(args[0].toUpperCase());
  const tpValid = typeof args[3] === "string" && tpArray.includes(args[3].toUpperCase());
  if (!levelValid) invalidFieldArray.push("Invalid level");
  if (!tpValid) invalidFieldArray.push("Invalid trace point");
  if (typeof args[0] === "string" && args[0].toUpperCase() === "ERROR") {
    const errorObj = args[6];
    if (errorObj === undefined || errorObj === null) invalidFieldArray.push("Error object unavailable");
    else {
      const severity = typeof errorObj.severity === "string" && severityArray.includes(errorObj.severity.toUpperCase());
      const raiseIncident = typeof errorObj.raiseIncident === "string" && raiseIncidentArray.includes(errorObj.raiseIncident.toUpperCase());
      if (errorObj.incidentWindow !== undefined && errorObj.incidentWindow !== null && errorObj.incidentWindow !== "") {
        if (!incidentWindowArray.includes(String(errorObj.incidentWindow).toLowerCase())) invalidFieldArray.push("Invalid incidentWindow");
      }
      if (!severity) invalidFieldArray.push("Invalid severity");
      if (!raiseIncident) invalidFieldArray.push("Invalid raiseIncident flag");
    }
  }
  if (typeof args[2] !== "string") invalidFieldArray.push("Invalid logMessage format");
  return invalidFieldArray.length === 0 ? true : `RR_LOGGER:INVALID_INPUT:${invalidFieldArray.toString()}`;
}

export function trimBusinessFields(businessFields) {
  try {
    const safeFields = redactSensitive(businessFields);
    if (trimLog.toLowerCase() !== "false") {
      const jsonString = JSON.stringify(safeFields);
      if (jsonString.length > maxLogLength) {
        const truncateMessage = `... [TRUNCATED, displaying ${maxLogLength} of ${jsonString.length} chars]`;
        return jsonString.substring(0, maxLogLength) + truncateMessage;
      }
    }
    return safeFields;
  } catch {
    return "[UNSERIALIZABLE_BUSINESS_FIELDS]";
  }
}
export function trimTpDesc(tpDesc) {
  try {
    if (trimLog.toLowerCase() !== "false") {
      const jsonString = JSON.stringify(tpDesc);
      if (jsonString.length > maxLogLength) {
        const truncateMessage = `... [TRUNCATED, displaying ${maxLogLength} of ${jsonString.length} chars]`;
        return jsonString.substring(0, maxLogLength) + truncateMessage;
      }
    }
    return tpDesc;
  } catch {
    return String(tpDesc);
  }
}

export function rrLogger(level, correlationId, logMessage, tp, tpDesc, businessFields, errorObj) {
  try {
    const upperLevel = String(level || "").toUpperCase();
    const normalizedError = upperLevel === "ERROR" ? (errorObj?.severity && errorObj?.raiseIncident ? errorObj : buildErrorObj(errorObj || {}, {})) : undefined;
    const fieldValidation = validateInput([level, correlationId, logMessage, tp, tpDesc, businessFields, normalizedError]);
    const sanitizedFields = businessFields !== undefined && businessFields !== null ? trimBusinessFields(businessFields) : businessFields;
    let sanitizedTpDesc = tpDesc;
    if (tpDesc !== undefined && tpDesc !== null) {
      const tpDescString = JSON.stringify(tpDesc);
      if (tpDescString.length > maxLogLength) sanitizedTpDesc = trimTpDesc(tpDesc);
    }
    if (fieldValidation === true) {
      const resolvedCorrelationId = !correlationId || correlationId === "N/A" ? currentCorrelationId() : correlationId;
      const upperTp = tp.toUpperCase();
      const logJson = {
        timestamp: new Date().toISOString(),
        level: upperLevel,
        environment: process.env.APP_ENV || readSafeProperty("appEnv", "development"),
        appName: readSafeProperty("appName", readSafeProperty("app.name", "tomato-live")),
        appVersion: readSafeProperty("appVersion", readSafeProperty("app.version", "1.0.0")),
        correlationId: resolvedCorrelationId,
        tracepoint: upperTp,
        tracepointDesc: sanitizedTpDesc,
        sourcePlatform: process.env.SOURCE_PLATFORM || readSafeProperty("source", "tomato-live-node"),
        logMessage,
        content: { businessFields: sanitizedFields },
      };
      if (upperTp === "ERROR") {
        const incidentWindow = normalizedError?.incidentWindow;
        const normalizedIncidentWindow = incidentWindow === null || incidentWindow === "" || incidentWindow === undefined ? "none" : String(incidentWindow).toLowerCase();
        logJson.incidentWindow = incidentWindowArray.includes(normalizedIncidentWindow) ? normalizedIncidentWindow : "none";
      }
      if (upperLevel === "ERROR") {
        const errorDetails = {
          severity: normalizedError.severity.toUpperCase(),
          exception: normalizedError.exception,
          raiseIncident: String(normalizedError.raiseIncident).toLowerCase(),
          errorType: normalizedError.errorType,
          errorMessage: normalizedError.errorMessage,
          errorCode: normalizedError.errorCode,
          incidentSupportGroup: normalizedError.incidentSupportGroup,
        };
        process.stderr.write(`${JSON.stringify({ ...logJson, error: errorDetails })}\n`);
      } else {
        process.stdout.write(`${JSON.stringify(logJson)}\n`);
      }
    } else process.stdout.write(`${fieldValidation}\n`);
  } catch (error) {
    process.stderr.write(`${JSON.stringify({ loggerFailure: error.message })}\n`);
  }
}

export function logController(req, controllerName, tracepoint, businessFields = {}) {
  const fields = { method: req?.method, path: req?.originalUrl || req?.path, ...businessFields };
  if (tracepoint === "ERROR") {
    rrLogger("INFO", req?.correlationId, `${tracepoint} ${controllerName}`, "ERROR", `Controller ${controllerName}`, fields);
  } else if (tracepoint === "COMPLETE" || tracepoint === "END") {
    rrLogger("INFO", req?.correlationId, `${tracepoint} ${controllerName}`, "END", `Controller ${controllerName}`, fields);
  } else {
    rrLogger("INFO", req?.correlationId, `${tracepoint} ${controllerName}`, "START", `Controller ${controllerName}`, fields);
  }
}

export function logService(correlationId, serviceName, tracepoint, businessFields = {}, errorObj) {
  if (errorObj) {
    rrLogger("ERROR", correlationId, `${tracepoint} ${serviceName}`, "ERROR", `Service ${serviceName}`, businessFields, errorObj);
  } else if (tracepoint === "COMPLETE") {
    rrLogger("INFO", correlationId, `${tracepoint} ${serviceName}`, "AFTER_REQUEST", `Service ${serviceName}`, businessFields);
  } else if (tracepoint === "START") {
    rrLogger("INFO", correlationId, `${tracepoint} ${serviceName}`, "BEFORE_REQUEST", `Service ${serviceName}`, businessFields);
  } else {
    rrLogger("INFO", correlationId, `${tracepoint} ${serviceName}`, "START", `Service ${serviceName}`, businessFields);
  }
}
