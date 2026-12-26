import { Router } from "express";
import { auth } from "../auth.js";
import { controller } from "../controllers/get-orders-track-controller.js";
const router = Router();
router.get("/orders/:id/track", auth, controller);
export default router;
