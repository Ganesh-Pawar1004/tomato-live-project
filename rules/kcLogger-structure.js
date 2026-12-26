const levelArray = ["INFO", "ERROR", "TRACE", "WARN", "DEBUG"];
const tpArray = ["START", "BEFORE_REQUEST", "AFTER_REQUEST", "BEFORE_TRANSFORM", "AFTER_TRANSFORM", "ERROR", "RETRY", "END", "AUDIT_START", "AUDIT_END"];

const isEmptyOrNull = (node) => {
  if (!node) return true;
  if (node.type === "Literal") return node.value === "" || node.value === null;
  if (node.type === "TemplateLiteral") return node.quasis.length === 1 && node.quasis[0].value.raw === "";
  return false;
};

const isStringExpression = (node) => {
  if (!node) return false;
  if (node.type === "Literal") return typeof node.value === "string";
  if (node.type === "TemplateLiteral") return true;
  if (node.type === "CallExpression") return node.callee?.property?.name === "toString" || node.callee?.type === "Identifier";
  if (node.type === "MemberExpression" || node.type === "ChainExpression") return true;
  if (node.type === "Identifier") return true;
  return false;
};

const validateArgumentCount = (context, node, args, logLevel) => {
  if (logLevel === "INFO" && !(args.length === 5 || args.length === 6)) {
    context.report({ node, message: "kcLogger INFO calls must have 5 or 6 arguments." });
    return false;
  }
  if (logLevel === "ERROR" && args.length !== 7) {
    context.report({ node, message: `kcLogger ERROR must be called with exactly 7 arguments, but got ${args.length}.` });
    return false;
  }
  return true;
};

const validateLevel = (context, level) => {
  if (level?.type !== "Literal" || !levelArray.includes(String(level.value || "").toUpperCase())) {
    context.report({ node: level, message: `kcLogger first argument must be one of: ${levelArray.join(", ")}` });
  }
};

const validateCorrelationId = (context, correlationId) => {
  if (!isStringExpression(correlationId) || isEmptyOrNull(correlationId)) {
    context.report({ node: correlationId, message: "kcLogger second argument must be a non-empty, non-null string or string expression." });
  }
};

const validateMessage = (context, message) => {
  if (!isStringExpression(message) || isEmptyOrNull(message)) {
    context.report({ node: message, message: "kcLogger third argument must be a non-empty, non-null string, string expression, or template literal." });
  }
};

const validateTp = (context, tp) => {
  if (tp?.type !== "Literal" || !tpArray.includes(String(tp.value || "").toUpperCase())) {
    context.report({ node: tp, message: `kcLogger fourth argument must be one of: ${tpArray.join(", ")}` });
  }
};

const validateTpDesc = (context, tpDesc) => {
  if (tpDesc?.type !== "Literal" && tpDesc?.type !== "TemplateLiteral") {
    context.report({ node: tpDesc, message: "kcLogger fifth argument must be a string literal or template literal description." });
  }
};

const validateErrorObject = (context, args, level) => {
  if (level?.type === "Literal" && String(level.value || "").toUpperCase() === "ERROR") {
    const errorObj = args[6];
    if (!errorObj || (errorObj.type !== "ObjectExpression" && errorObj.type !== "Identifier" && errorObj.type !== "CallExpression")) {
      context.report({ node: errorObj, message: "kcLogger ERROR object must be an object literal, identifier, or buildErrorObj call as the 7th argument." });
    }
  }
};

export default {
  meta: {
    type: "problem",
    docs: { description: "Ensure kcLogger and rrLogger calls follow the required structure", recommended: true },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!["kcLogger", "rrLogger"].includes(node.callee.name)) return;

        const args = node.arguments;
        if (!args.length) {
          context.report({ node, message: "Logger call requires arguments." });
          return;
        }

        const level = args[0];
        const logLevel = level?.type === "Literal" ? String(level.value || "").toUpperCase() : "";

        if (!validateArgumentCount(context, node, args, logLevel)) return;

        if (args.length >= 5) {
          const [, correlationId, message, tp, tpDesc] = args;
          validateLevel(context, level);
          validateCorrelationId(context, correlationId);
          validateMessage(context, message);
          validateTp(context, tp);
          validateTpDesc(context, tpDesc);
          validateErrorObject(context, args, level);
        }
      },
    };
  },
};
