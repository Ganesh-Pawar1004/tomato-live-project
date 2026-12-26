import { Router } from "express";
import { auth } from "../auth.js";
import { controller } from "../controllers/post-riders-location-controller.js";
const router = Router();
router.post("/riders/:id/location", auth, controller);
export default router;
