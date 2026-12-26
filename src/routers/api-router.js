import { Router } from "express";
import * as v from "../validation.js";
import evalActors from "./eval-actors-router.js";
import byId from "./orders-by-id-router.js";
import orders from "./orders-router.js";
import status from "./orders-status-router.js";
import track from "./orders-track-router.js";
import location from "./riders-location-router.js";
import accept from "./riders-offers-accept-router.js";
import offers from "./riders-offers-router.js";
import support from "./support-ask-router.js";
export function apiRouter() {
  const router = Router();
  for (const name of ["id", "offerId"])
    router.param(name, (req, res, next, value) => {
      try {
        v.uuid.parse(value);
        next();
      } catch (e) {
        next(e);
      }
    });
  for (const r of [orders, status, byId, track, location, offers, accept, evalActors, support]) router.use(r);
  return router;
}
