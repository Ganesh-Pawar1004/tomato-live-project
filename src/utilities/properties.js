import { readFileSync } from "node:fs";
const file = new URL("../../properties/application.properties", import.meta.url);
const values = Object.fromEntries(
  readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith("#"))
    .map((s) => {
      const i = s.indexOf("=");
      if (i < 1) throw Error("Invalid property");
      return [s.slice(0, i).trim(), s.slice(i + 1).trim()];
    })
);
export function readProperty(key) {
  if (!(key in values)) throw Error(`Missing property ${key}`);
  return values[key];
}
