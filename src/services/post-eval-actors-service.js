import { randomUUID } from "node:crypto";
import { evalToken } from "../auth.js";
import { config } from "../config.js";
import { fail, tx } from "../utilities/database.js";
import { logService } from "../utilities/logger.js";
import * as v from "../validation.js";

export async function execute(req) {
  if (!config.eval) fail(404, "Not found");
  const b = v.actorsInput.parse(req.body);
  const out = { riders: [], restaurants: [], customers: [] };
  logService(req.correlationId, "post-eval-actors-service", "START", { riders: b.riders, restaurants: b.restaurants, customers: b.customers });
  await tx(async (c) => {
    for (const [plural, role] of [
      ["riders", "rider"],
      ["restaurants", "restaurant"],
      ["customers", "customer"],
    ]) {
      const count = b[plural];
      if (!count) continue;
      const ids = Array.from({ length: count }, () => randomUUID());
      const capacity = role === "rider" ? b.rider_capacity : 0;
      const values = ids.map((_, i) => `($${i * 5 + 1},$${i * 5 + 2},$${i * 5 + 3},$${i * 5 + 4},$${i * 5 + 5},clock_timestamp())`).join(",");
      const params = ids.flatMap((id) => [id, role, capacity, b.near.lat, b.near.lng]);
      await c.query(`INSERT INTO actors(id,role,capacity,lat,lng,last_seen) VALUES ${values.replaceAll("clock_timestamp()", "clock_timestamp()")}`, [...params]);
      for (const id of ids) {
        out[plural].push({ id, token: await evalToken(id), ...(role === "rider" ? { capacity } : {}) });
      }
    }
  }, req.correlationId);
  logService(req.correlationId, "post-eval-actors-service", "COMPLETE", { riders: b.riders, restaurants: b.restaurants, customers: b.customers });
  return { status: 200, body: out };
}
