import { Router } from "express";
import { controller } from "../controllers/post-eval-actors-controller.js";
const router = Router();
router.post("/eval/actors", controller);
export default router;
