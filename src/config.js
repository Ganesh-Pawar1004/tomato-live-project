import "node:process";
const required = (name) => {
  if (!process.env[name]) throw Error(`Missing ${name}`);
  return process.env[name];
};
export const config = {
  db: required("DATABASE_URL"),
  webhook: required("WEBHOOK_SECRET"),
  eval: process.env.ENABLE_EVAL === "true",
  evalSecret: process.env.JWT_SECRET,
  supabaseUrl: process.env.SUPABASE_URL,
  redis: process.env.REDIS_URL,
  radius: Number(process.env.DISPATCH_RADIUS_KM || 5),
  port: Number(process.env.PORT || 8000),
  openai: process.env.OPENAI_API_KEY,
  model: process.env.OPENAI_MODEL || "gpt-4o-mini",
};
if (config.eval && (!config.evalSecret || config.evalSecret.length < 32)) throw Error("JWT_SECRET must be at least 32 characters for eval");
if (!config.eval && !config.supabaseUrl) throw Error("Set SUPABASE_URL for production authentication");
if (!Number.isFinite(config.radius) || config.radius <= 0) throw Error("Invalid radius");
