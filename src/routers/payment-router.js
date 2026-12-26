import { Router, raw } from "express";
import { controller } from "../controllers/post-payments-webhook-controller.js";

const router = Router();
router.post(
  "/payments/webhook",
  raw({
    type: (req) => /^application\/([a-z0-9.-]+\+)?json$/i.test(req.headers["content-type"]?.split(";")[0] || ""),
    limit: "32kb",
  }),
  controller
);
export default router;
