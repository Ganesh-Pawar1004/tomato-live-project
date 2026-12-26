import { Router } from "express";
import { auth } from "../auth.js";
import { controller } from "../controllers/post-riders-offers-accept-controller.js";
const router = Router();
router.post("/riders/:id/offers/:offerId/accept", auth, controller);
export default router;
