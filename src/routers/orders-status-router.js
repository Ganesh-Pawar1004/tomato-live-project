import { Router } from "express";
import { auth } from "../auth.js";
import { controller } from "../controllers/post-orders-status-controller.js";
const router = Router();
router.post("/orders/:id/status", auth, controller);
export default router;
