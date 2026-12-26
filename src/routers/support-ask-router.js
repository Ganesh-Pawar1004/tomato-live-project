import { Router } from "express";
import { auth } from "../auth.js";
import { controller } from "../controllers/post-support-ask-controller.js";
const router = Router();
router.post("/support/ask", auth, controller);
export default router;
