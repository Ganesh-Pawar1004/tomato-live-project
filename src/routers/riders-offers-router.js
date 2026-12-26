import { Router } from "express";
import { auth } from "../auth.js";
import { controller } from "../controllers/get-riders-offers-controller.js";
const router = Router();
router.get("/riders/:id/offers", auth, controller);
export default router;
