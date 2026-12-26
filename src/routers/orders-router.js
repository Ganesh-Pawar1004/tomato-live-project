import { Router } from "express";
import { auth } from "../auth.js";
import { controller } from "../controllers/post-orders-controller.js";
const router = Router();
router.post("/orders", auth, controller);
export default router;
